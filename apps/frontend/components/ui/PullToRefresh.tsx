'use client';

import { useEffect, useRef } from 'react';
import { Icon } from '@/components/neon/primitives';
import { haptic } from '@/lib/haptics';

const TRIGGER = 64; // pull distance (after resistance) that refreshes on release
const MAX = 92;

/** True when the touch began inside a nested list that is itself scrolled down. */
function insideScrolled(target: EventTarget | null, main: HTMLElement) {
  for (let el = target as HTMLElement | null; el && el !== main; el = el.parentElement) {
    if (el.scrollTop > 0) return true;
  }
  return false;
}

/**
 * Pull down at the top of the page to refresh, as in a native app. Listens on
 * the workspace scroller (#main); the spinner is moved directly through its
 * style so a drag never re-renders the page.
 */
export default function PullToRefresh({ busy, onRefresh, label }: { busy: boolean; onRefresh: () => void; label: string }) {
  const badge = useRef<HTMLDivElement>(null);
  const live = useRef({ busy, onRefresh });
  live.current = { busy, onRefresh };

  const place = (y: number, animate: boolean) => {
    const el = badge.current;
    if (!el) return;
    el.style.transition = animate ? 'transform .28s cubic-bezier(.16,1,.3,1), opacity .2s' : 'none';
    el.style.transform = `translate(-50%, ${y - 48}px) rotate(${y * 3}deg)`;
    el.style.opacity = String(Math.min(1, y / 40));
  };

  useEffect(() => { place(busy ? TRIGGER : 0, true); }, [busy]);

  useEffect(() => {
    const main = document.getElementById('main');
    if (!main) return;
    let start: { x: number; y: number } | null = null;
    let pulling = false;
    let dist = 0;

    const onStart = (e: TouchEvent) => {
      start = null;
      pulling = false;
      dist = 0;
      if (live.current.busy || e.touches.length !== 1 || main.scrollTop > 0 || insideScrolled(e.target, main)) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    };
    const onMove = (e: TouchEvent) => {
      if (!start) return;
      const dx = e.touches[0].clientX - start.x;
      const dy = e.touches[0].clientY - start.y;
      if (!pulling) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        // A sideways swipe or an ordinary scroll is not ours.
        if (dy <= Math.abs(dx) || e.touches.length !== 1) { start = null; return; }
        pulling = true;
      }
      if (e.cancelable) e.preventDefault();
      const next = Math.min(MAX, Math.max(0, dy) * 0.5);
      if (dist < TRIGGER && next >= TRIGGER) haptic('light');
      dist = next;
      place(dist, false);
    };
    const onEnd = (e: TouchEvent) => {
      if (!pulling) { start = null; return; }
      const go = e.type === 'touchend' && dist >= TRIGGER;
      start = null;
      pulling = false;
      place(go ? TRIGGER : 0, true);
      if (go) live.current.onRefresh();
    };

    main.addEventListener('touchstart', onStart, { passive: true });
    main.addEventListener('touchmove', onMove, { passive: false });
    main.addEventListener('touchend', onEnd);
    main.addEventListener('touchcancel', onEnd);
    return () => {
      main.removeEventListener('touchstart', onStart);
      main.removeEventListener('touchmove', onMove);
      main.removeEventListener('touchend', onEnd);
      main.removeEventListener('touchcancel', onEnd);
    };
  }, []);

  return (
    <>
      <div
        ref={badge}
        data-pull-refresh
        aria-hidden="true"
        style={{
          position: 'absolute', zIndex: 5, left: '50%', top: 'max(var(--chrome-h, 0px), env(safe-area-inset-top))',
          width: 40, height: 40, borderRadius: '50%', border: '1px solid var(--line2)', background: 'var(--bg, var(--card))', color: 'var(--accT)',
          boxShadow: '0 4px 16px rgba(0,0,0,.25)', display: 'flex', alignItems: 'center', justifyContent: 'center',
          opacity: 0, transform: 'translate(-50%, -48px)', pointerEvents: 'none',
        }}
      >
        <Icon name="refresh" size={21} fv="'wght' 500" style={busy ? { animation: 'neo-spin .8s linear infinite' } : undefined} />
      </div>
      <span role="status" className="sr-only">{busy ? label : ''}</span>
    </>
  );
}
