'use client';

import type { ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useOverlay } from '@/lib/overlay';

/**
 * Floating selection toolbar. Sits above the phone tab bar, slides in while
 * anything is selected, and Escape (or Back on Android, via the overlay
 * stack) clears the selection so the page never gets stuck in select mode.
 */
export function BulkBar({
  count,
  label,
  onClear,
  children,
}: {
  count: number;
  label: ReactNode;
  onClear: () => void;
  children: ReactNode;
}) {
  const open = count > 0;
  const reduce = useReducedMotion();
  useOverlay(open, onClear, { lockScroll: false });

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={reduce ? { opacity: 0 } : { y: 24, opacity: 0, scale: 0.97 }}
          animate={{ y: 0, opacity: 1, scale: 1 }}
          exit={reduce ? { opacity: 0 } : { y: 16, opacity: 0, scale: 0.97, transition: { duration: 0.15 } }}
          transition={{ type: 'spring', stiffness: 460, damping: 36 }}
          role="toolbar"
          className="lg lg-strong fixed inset-x-3 bottom-[calc(var(--bottom-nav-space)+0.25rem)] z-40 mx-auto flex max-w-2xl items-center gap-1.5 rounded-full p-1.5 ps-4 sm:bottom-6"
        >
          <span className="min-w-0 flex-1 truncate text-[13px] font-semibold tabular-nums text-ink" aria-live="polite">
            {label}
          </span>
          {children}
        </motion.div>
      )}
    </AnimatePresence>
  );
}
