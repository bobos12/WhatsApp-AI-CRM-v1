'use client';

import { usePathname } from 'next/navigation';

/**
 * Page transition. A Next.js `template` re-mounts on every navigation (unlike
 * `layout`), so each screen settles in with one short CSS animation
 * (.page-enter in neon.css). It leaves no transform behind when it ends, which
 * would otherwise capture any `position: fixed` dialog inside the page.
 *
 * The wrapper must stay the same element throughout: swapping it once the
 * entrance finished made React build every page, and fetch its data, twice.
 *
 * The inbox is skipped and manages its own motion.
 */
export default function DashboardTemplate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const fullBleed = !!pathname?.startsWith('/conversations');
  return <div className={fullBleed ? 'flex h-full min-h-0 flex-col' : 'page-enter min-h-full'}>{children}</div>;
}
