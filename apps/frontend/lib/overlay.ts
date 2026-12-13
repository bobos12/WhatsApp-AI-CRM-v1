'use client';

import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/**
 * One stack for every dialog, sheet, drawer and menu in the app.
 *
 * Before this, each overlay wired its own Escape listener and its own scroll
 * lock. With two open (a confirm over a form, a menu over a sheet) the first
 * listener registered won, so Escape closed the overlay *underneath*; and each
 * saved/restored `overflow` on its own, so closing them out of order could leave
 * the page locked. Here:
 *
 * - Escape closes only the top-most overlay.
 * - Back (Android button, iOS edge swipe in the browser, desktop Back) closes
 *   the top-most overlay that asked for it, instead of leaving the page — the
 *   overlay owns a history entry while it is open, the same pattern the inbox
 *   already uses for selection mode.
 * - The scroll lock is reference-counted, so it releases exactly once, when the
 *   last overlay closes.
 */

type Entry = {
  id: number;
  close: () => void;
  escape: boolean;
  history: boolean;
  /** True while our history entry is the current one. */
  pushed: boolean;
};

const stack: Entry[] = [];
let seq = 0;
let locks = 0;
let listening = false;
/** Pops we caused ourselves (closing by button), which must not close anything. */
let selfPops = 0;

function top(): Entry | undefined {
  return stack[stack.length - 1];
}

function onKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const t = top();
  if (!t || !t.escape) return;
  // An open IME composition owns Escape (cancelling a candidate list).
  if (e.isComposing) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  t.close();
}

function onPopState() {
  if (selfPops > 0) { selfPops--; return; }
  // Back pops the newest entry: close the top-most overlay that owns one.
  for (let i = stack.length - 1; i >= 0; i--) {
    const en = stack[i];
    if (en.history && en.pushed) {
      en.pushed = false;
      en.close();
      return;
    }
  }
}

function ensureListeners() {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  // Capture phase, so a component-level Escape handler can't fire first and
  // close something below the top overlay.
  document.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('popstate', onPopState);
}

function setLock(delta: 1 | -1) {
  locks = Math.max(0, locks + delta);
  const html = document.documentElement;
  if (locks > 0) html.setAttribute('data-overlay', '');
  else html.removeAttribute('data-overlay');
}

export function overlayCount(): number {
  return stack.length;
}

export interface OverlayOptions {
  /** Escape closes it (default true). */
  escape?: boolean;
  /** Back closes it, via a history entry (default false). */
  history?: boolean;
  /** Lock page scroll while open (default true). */
  lockScroll?: boolean;
}

/**
 * Register an overlay while `open` is true. `onClose` should set the state that
 * hides it; it is called from Escape, from Back, and never twice for one open.
 *
 * Returns `detach()`, for an overlay that closes *because it navigates*: it
 * hands the overlay's history entry over instead of popping it, and reports
 * whether it did. Navigate with `router.replace` when it returns true, so the
 * entry becomes the new page and Back still returns to the page underneath.
 */
export function useOverlay(open: boolean, onClose: () => void, opts: OverlayOptions = {}): () => boolean {
  const { escape = true, history = false, lockScroll = true } = opts;
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  const entryRef = useRef<Entry | null>(null);

  useEffect(() => {
    if (!open) return;
    ensureListeners();
    const id = ++seq;
    const entry: Entry = { id, close: () => closeRef.current(), escape, history, pushed: false };
    stack.push(entry);
    entryRef.current = entry;
    if (lockScroll) setLock(1);

    if (history) {
      try {
        window.history.pushState({ ...(window.history.state ?? {}), __overlay: id }, '', window.location.href);
        entry.pushed = true;
      } catch { /* history unavailable (sandboxed frame) — Escape still works */ }
    }

    return () => {
      if (entryRef.current === entry) entryRef.current = null;
      const i = stack.indexOf(entry);
      if (i >= 0) stack.splice(i, 1);
      if (lockScroll) setLock(-1);
      // Closed by a button rather than Back: drop the entry we added, so Back
      // later isn't a dead press. Only if it is still the current entry — if a
      // navigation already replaced it, going back would undo that navigation.
      // Deferred one tick so a router.push() fired in the same handler that
      // closed us lands first and is detected.
      if (entry.pushed) {
        entry.pushed = false;
        window.setTimeout(() => {
          const st = window.history.state as { __overlay?: number } | null;
          if (st?.__overlay === id) { selfPops++; window.history.back(); }
        }, 0);
      }
    };
  }, [open, escape, history, lockScroll]);

  return useCallback(() => {
    const en = entryRef.current;
    if (!en?.pushed) return false;
    const st = window.history.state as { __overlay?: number } | null;
    if (st?.__overlay !== en.id) return false;
    en.pushed = false;
    return true;
  }, []);
}

/**
 * Swallows taps that land on an overlay in its first moments. A quick second
 * tap on the button that opened a bottom sheet otherwise lands on whatever row
 * the sheet just slid under the finger — navigating, or picking "Delete".
 * Spread the returned handler as `onClickCapture` on the scrim and the panel.
 */
export function useTapShield(open: boolean, ms = 380) {
  const openedAt = useRef(0);
  // Layout effect: stamped before the browser can deliver the next tap.
  useLayoutEffect(() => { if (open) openedAt.current = performance.now(); }, [open]);
  return useCallback((e: { preventDefault(): void; stopPropagation(): void }) => {
    if (performance.now() - openedAt.current < ms) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, [ms]);
}

/**
 * Close-on-outside-press for menus and popovers. Uses `pointerdown` (not
 * `mousedown`, which arrives ~300ms late on touch and after scroll gestures)
 * and ignores presses inside any of `refs`.
 */
export function useOutsidePress(
  open: boolean,
  refs: Array<React.RefObject<HTMLElement | null>>,
  onOutside: () => void,
) {
  const cb = useRef(onOutside);
  useEffect(() => { cb.current = onOutside; });
  useEffect(() => {
    if (!open) return;
    const handler = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (refs.some((r) => r.current?.contains(target))) return;
      cb.current();
    };
    // Registered on the next frame so the press that opened the menu doesn't
    // immediately close it.
    const raf = requestAnimationFrame(() => document.addEventListener('pointerdown', handler, true));
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('pointerdown', handler, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
}
