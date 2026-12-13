'use client';

import { Tooltip as T } from 'radix-ui';
import { cn } from '@/lib/utils';

/**
 * Tooltip for icon-only controls. Portalled, so it escapes scrolling and
 * clipped containers (the sidebar rail); keyboard focus shows it too. Touch
 * screens never see it — there, the control's own label or aria-label applies.
 */
export function Tip({
  label,
  side = 'right',
  disabled,
  children,
}: {
  label: React.ReactNode;
  side?: 'top' | 'right' | 'bottom' | 'left';
  disabled?: boolean;
  children: React.ReactElement;
}) {
  if (disabled) return children;
  return (
    <T.Provider delayDuration={250} skipDelayDuration={150}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content
            side={side}
            sideOffset={10}
            collisionPadding={8}
            className={cn(
              'tooltip z-[90] rounded-lg bg-ink px-2.5 py-1.5 text-xs font-semibold text-canvas shadow-elev-3',
            )}
          >
            {label}
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
