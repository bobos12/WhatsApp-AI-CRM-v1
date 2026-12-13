'use client';

import { useId } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';

export interface SegmentOption<T extends string> {
  value: T;
  label: React.ReactNode;
  /** Small trailing count. */
  count?: number | null;
  icon?: React.ComponentType<{ className?: string }>;
}

/**
 * Segmented control: switches a view in place. The selected thumb glides to
 * the new segment rather than jumping, so the eye follows the change.
 */
export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
  size = 'md',
  'aria-label': ariaLabel,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<SegmentOption<T>>;
  className?: string;
  size?: 'sm' | 'md';
  'aria-label'?: string;
}) {
  const id = useId();
  const reduce = useReducedMotion();
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn('seg max-w-full overflow-x-auto scrollbar-none', className)}
    >
      {options.map((o) => {
        const active = o.value === value;
        const Icon = o.icon;
        return (
          <button
            key={o.value}
            type="button"
            role="tab"
            aria-selected={active}
            data-no-guard
            onClick={() => onChange(o.value)}
            className={cn(
              'relative inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-[8px] font-medium outline-none transition-colors duration-fast',
              'focus-visible:ring-2 focus-visible:ring-brand/30',
              size === 'sm' ? 'h-7 px-2.5 text-xs' : 'h-8 px-3 text-[13px]',
              active ? 'text-ink' : 'text-ink-3 hover:text-ink',
            )}
          >
            {active && (
              <motion.span
                layoutId={`seg-${id}`}
                className="absolute inset-0 rounded-[8px] bg-surface shadow-elev-2 ring-1 ring-line dark:bg-overlay dark:ring-white/[0.06]"
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 500, damping: 38 }}
                aria-hidden="true"
              />
            )}
            {Icon && <Icon className="relative h-3.5 w-3.5" />}
            <span className="relative">{o.label}</span>
            {typeof o.count === 'number' && (
              <span className={cn('relative tabular-nums text-2xs', active ? 'text-ink-3' : 'text-ink-4')}>{o.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
