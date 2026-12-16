'use client';

import { useCallback, useState } from 'react';
import { peek, remember } from '@/lib/api-cache';

/**
 * `useState` for a screen's own server data that starts from the last value it
 * had, so returning to a tab shows it at once and refreshes in the background.
 */
export function useScreenState<T>(key: string) {
  const [value, setValue] = useState<T | null>(() => peek<T>(key) ?? null);
  const set = useCallback((next: T) => { remember(key, next); setValue(next); }, [key]);
  /** For a failed load: only fills in when there is nothing to show yet. */
  const fallback = useCallback((next: T) => setValue((prev) => prev ?? next), []);
  return [value, set, fallback] as const;
}
