'use client';

import { useSyncExternalStore } from 'react';

/** Live media-query match. Server render (and first paint) assumes `false`. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    () => window.matchMedia(query).matches,
    () => false,
  );
}

/** Phone layout: below Tailwind's `sm` breakpoint. */
export function useIsMobile(): boolean {
  return useMediaQuery('(max-width: 639.98px)');
}
