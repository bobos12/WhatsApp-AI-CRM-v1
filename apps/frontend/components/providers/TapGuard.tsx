'use client';

import { useEffect } from 'react';

/**
 * Swallows accidental repeat activations app-wide.
 *
 * A second tap on "Save", "Send" or "Delete" a few hundred milliseconds after
 * the first is almost never intended — it's a bounce, an impatient double tap,
 * or a tap during the frame before the button disabled itself — and it creates
 * duplicate records or fires a destructive action twice. Rather than trusting
 * every form to disable its button in time, this guards the ones that commit:
 * submit buttons, primary and danger buttons, and anything marked `data-guard`.
 *
 * Opt out with `data-no-guard` (steppers, toggles that are meant to be tapped
 * fast). The inbox is left alone; its composer has its own send logic.
 */
const CLICK_WINDOW = 650;
const SUBMIT_WINDOW = 900;

export default function TapGuard() {
  useEffect(() => {
    const lastClick = new WeakMap<Element, number>();
    const lastSubmit = new WeakMap<Element, number>();

    const onClick = (e: MouseEvent) => {
      const el = (e.target as Element | null)?.closest?.(
        'button[type="submit"], .btn-primary, .btn-danger, .btn-destructive, [data-guard]',
      );
      if (!el || el.closest('[data-no-guard], .wa')) return;
      const now = performance.now();
      const prev = lastClick.get(el) ?? -Infinity;
      if (now - prev < CLICK_WINDOW) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      lastClick.set(el, now);
    };

    const onSubmit = (e: SubmitEvent) => {
      const form = e.target as HTMLFormElement | null;
      if (!form || form.closest('[data-no-guard], .wa')) return;
      const now = performance.now();
      const prev = lastSubmit.get(form) ?? -Infinity;
      if (now - prev < SUBMIT_WINDOW) {
        e.preventDefault();
        e.stopImmediatePropagation();
        return;
      }
      lastSubmit.set(form, now);
    };

    // Capture on the document runs before React's root listeners.
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
    };
  }, []);

  return null;
}
