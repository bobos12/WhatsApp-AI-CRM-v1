'use client';

import { useCallback, useEffect, useRef } from 'react';
import { cn } from '../../lib/utils';

export interface SwipeAction {
  key: string;
  label: string;
  icon: React.ReactNode;
  /** Tailwind classes for the action's background/ink. */
  tone: string;
  onAction: () => void;
}

const ACTION_W = 78;
const EASE = 'transform 320ms cubic-bezier(0.16, 1, 0.3, 1)';

/**
 * A list row that slides sideways to reveal actions, as WhatsApp's chat list
 * does on a phone: swipe toward the start to show them, tap one, or keep going
 * past the threshold to run the last (destructive) one in one motion.
 * Touch only — a mouse never drags rows; desktop keeps its hover menu.
 * Vertical scrolling stays native (`touch-action: pan-y`); a swipe only takes
 * over once the finger has clearly moved sideways.
 */
export default function SwipeRow({
  open,
  onOpenChange,
  actions,
  rtl,
  fullSwipe = false,
  children,
}: {
  /** Swiping all the way runs the last action. Only for a destructive one that asks to confirm. */
  fullSwipe?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: SwipeAction[];
  rtl: boolean;
  children: React.ReactNode;
}) {
  const rowRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<HTMLDivElement>(null);
  const drag = useRef({
    id: -1, x0: 0, y0: 0, base: 0, reveal: 0, mode: 'idle' as 'idle' | 'pending' | 'swipe' | 'scroll', armed: false, swiped: false,
  });
  const width = actions.length * ACTION_W;
  // In LTR the content moves left (negative x); RTL mirrors it.
  const sign = rtl ? 1 : -1;

  const paint = useCallback((reveal: number, animate: boolean) => {
    const el = contentRef.current;
    if (!el) return;
    el.style.transition = animate ? EASE : 'none';
    el.style.transform = reveal ? `translate3d(${sign * reveal}px,0,0)` : '';
    const a = actionsRef.current;
    if (a) {
      a.style.transition = animate ? 'opacity 200ms ease-out' : 'none';
      a.style.opacity = reveal > 0 ? '1' : '0';
      // Past the full-swipe threshold the destructive action stretches to fill.
      const last = a.lastElementChild as HTMLElement | null;
      if (last) {
        last.style.transition = animate ? 'flex-basis 200ms ease-out' : 'flex-basis 160ms ease-out';
        last.style.flexBasis = drag.current.armed ? '100%' : `${ACTION_W}px`;
      }
      a.style.width = `${Math.max(reveal, 0)}px`;
    }
  }, [sign]);

  // Follow the controlled state (another row opened, an action ran, …).
  useEffect(() => {
    if (drag.current.mode === 'swipe') return;
    // A closed row is already drawn closed: nothing to write when a list mounts.
    if (!open && drag.current.reveal === 0) return;
    drag.current.armed = false;
    drag.current.reveal = open ? width : 0;
    paint(drag.current.reveal, true);
  }, [open, width, paint]);

  const fullAt = () => Math.max(width + 60, (rowRef.current?.offsetWidth ?? 360) * 0.62);

  const onPointerDown = (e: React.PointerEvent) => {
    if (e.pointerType === 'mouse' || actions.length === 0) return;
    const d = drag.current;
    d.id = e.pointerId; d.x0 = e.clientX; d.y0 = e.clientY;
    d.base = open ? width : 0; d.reveal = d.base; d.mode = 'pending'; d.armed = false; d.swiped = false;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (e.pointerId !== d.id || d.mode === 'idle' || d.mode === 'scroll') return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (d.mode === 'pending') {
      if (Math.abs(dy) > 8 && Math.abs(dy) > Math.abs(dx)) { d.mode = 'scroll'; return; }
      if (Math.abs(dx) < 8) return;
      d.mode = 'swipe';
      d.swiped = true;
      try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* fine */ }
    }
    let reveal = d.base + dx * sign;
    if (reveal < 0) reveal = 0;
    const full = fullAt();
    const armed = fullSwipe && reveal >= full;
    if (armed !== d.armed) {
      d.armed = armed;
      try { navigator.vibrate?.(8); } catch { /* unsupported */ }
    }
    // Rubber band past the full width of the row.
    const max = rowRef.current?.offsetWidth ?? 400;
    if (reveal > max) reveal = max + (reveal - max) * 0.2;
    d.reveal = reveal;
    paint(reveal, false);
  };

  const end = (e: React.PointerEvent) => {
    const d = drag.current;
    if (e.pointerId !== d.id) return;
    const wasSwipe = d.mode === 'swipe';
    d.mode = 'idle';
    d.id = -1;
    if (!wasSwipe) return;
    if (d.armed) {
      d.armed = false;
      d.reveal = width;
      paint(width, true);
      actions[actions.length - 1]?.onAction();
      return;
    }
    const shouldOpen = d.reveal > width * 0.45;
    d.reveal = shouldOpen ? width : 0;
    paint(d.reveal, true);
    if (shouldOpen !== open) onOpenChange(shouldOpen);
  };

  return (
    <div ref={rowRef} className="relative overflow-hidden">
      <div
        ref={actionsRef}
        className={cn('absolute inset-y-0 end-0 flex justify-end overflow-hidden opacity-0')}
        style={{ width: 0 }}
        aria-hidden={!open}
      >
        {actions.map((a) => (
          <button
            key={a.key}
            type="button"
            tabIndex={open ? 0 : -1}
            onClick={(e) => { e.stopPropagation(); a.onAction(); }}
            className={cn('flex h-full shrink-0 flex-col items-center justify-center gap-1 text-[12px] font-medium', a.tone)}
            style={{ flexBasis: ACTION_W, minWidth: ACTION_W }}
          >
            {a.icon}
            {a.label}
          </button>
        ))}
      </div>
      <div
        ref={contentRef}
        className="relative isolate bg-surface"
        style={{ touchAction: 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={end}
        onPointerCancel={end}
        // A swipe (or a tap on an open row) must not also open the chat.
        onClickCapture={(e) => {
          if (drag.current.swiped) { drag.current.swiped = false; e.stopPropagation(); e.preventDefault(); return; }
          if (open) { e.stopPropagation(); e.preventDefault(); onOpenChange(false); }
        }}
      >
        {children}
      </div>
    </div>
  );
}
