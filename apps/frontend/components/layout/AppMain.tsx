'use client';

import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { isBare } from '@/components/neon/NeonShell';

// Screens that own the full workspace edge to edge (their own panes, their own
// scroll). Everything else gets the standard page gutter and reading width.
const FULL_BLEED = ['/conversations'];

/**
 * The workspace scroller. On a phone the app bar floats over it (TopChrome
 * publishes its height as --chrome-h), so pages start below the bar but scroll
 * up beneath it; when the bar is hidden the notch inset takes its place.
 */
export default function AppMain({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const bleed = FULL_BLEED.some((p) => pathname?.startsWith(p));

  // The dashboard lays itself out on the sky with the design's own padding.
  if (isBare(pathname)) {
    return (
      <main id="main" className="relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto overscroll-y-contain">
        {children}
      </main>
    );
  }

  return (
    <main
      id="main"
      className={cn(
        'relative flex min-h-0 flex-1 flex-col overflow-x-hidden',
        bleed ? 'overflow-hidden max-sm:pt-[var(--chrome-h,0px)]' : 'overflow-y-auto overscroll-y-contain',
      )}
    >
      {bleed ? children : (
        <div className={cn(
          'mx-auto w-full max-w-[1480px] px-4 pb-[calc(var(--bottom-nav-space)+1.5rem)] sm:px-6 sm:pb-10 sm:pt-6 lg:px-8',
          'pt-[calc(max(var(--chrome-h,0px),env(safe-area-inset-top))+1rem)]',
        )}>
          {children}
        </div>
      )}
    </main>
  );
}
