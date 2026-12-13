'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { syncThemeColor } from '@/components/providers/ThemeProvider';

/**
 * The top of the workspace: the phone app bar plus any app-wide banners.
 *
 * On a phone it floats over the page (absolute), so content scrolls *beneath*
 * the glass app bar the way it does under a native navigation bar; its live
 * height is published as --chrome-h for the page to pad itself by. From `sm`
 * up it sits in normal flow (the app bar is hidden there; banners stay pinned).
 */
export default function TopChrome({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  // The app bar is see-through over the canvas, so the status bar takes the
  // canvas colour too. The inbox keeps its own header colour (unchanged).
  useEffect(() => {
    const root = document.documentElement;
    if (pathname?.startsWith('/conversations')) delete root.dataset.chrome;
    else root.dataset.chrome = 'canvas';
    syncThemeColor();
    return () => { delete root.dataset.chrome; syncThemeColor(); };
  }, [pathname]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const root = document.documentElement;
    const mq = window.matchMedia('(max-width: 639.98px)');
    const sync = () => root.style.setProperty('--chrome-h', mq.matches ? `${el.offsetHeight}px` : '0px');
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    mq.addEventListener('change', sync);
    return () => {
      ro.disconnect();
      mq.removeEventListener('change', sync);
      root.style.removeProperty('--chrome-h');
    };
  }, []);

  return (
    <div ref={ref} className="z-40 shrink-0 max-sm:absolute max-sm:inset-x-0 max-sm:top-0">
      {children}
    </div>
  );
}
