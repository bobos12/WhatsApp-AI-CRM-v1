'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';
import { useTheme } from '@/components/providers/ThemeProvider';
import StormBackground from './StormBackground';
import { neonNum, neonText } from './fonts';
import './neon.css';

const PHONE = '(max-width: 639.98px)';
const watchPhone = (onChange: () => void) => {
  const mq = window.matchMedia(PHONE);
  mq.addEventListener('change', onChange);
  return () => mq.removeEventListener('change', onChange);
};

/**
 * Phone layout (below `sm`). Null only while the server HTML hydrates; a page
 * opened later knows its size on the first render, so it never paints blank.
 */
export function usePhone(): boolean | null {
  return useSyncExternalStore<boolean | null>(watchPhone, () => window.matchMedia(PHONE).matches, () => null);
}

/**
 * The app frame: Neon theme tokens (.nd / .nl), the type, and the storm sky
 * behind everything. Pinned to the viewport; only panes inside it scroll.
 */
export default function NeonShell({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  const phone = usePhone();
  const dark = theme === 'dark';
  return (
    <div
      className={cn(
        dark ? 'nd' : 'nl', 'neo-shell', neonText.variable, neonNum.variable,
        'fixed inset-x-0 top-[var(--app-top,0px)] flex h-[var(--app-h,100dvh)] overflow-hidden overscroll-none sm:gap-4 sm:p-4',
      )}
      style={{ background: 'var(--bg)', color: 'var(--text)', fontSize: 14 }}
    >
      {phone !== null && <StormBackground variant={phone ? 'mobile' : 'desktop'} dark={dark} />}
      {children}
    </div>
  );
}

/** Pages that sit straight on the sky (no workspace panel). */
export const BARE_ROUTES = ['/dashboard'];
/** List pages built on the same sky; only the list itself, not its sub-pages. */
export const BARE_PAGES = ['/contacts', '/leads', '/broadcasts', '/templates', '/integrations', '/automations'];
export const isBare = (pathname: string | null | undefined) =>
  BARE_ROUTES.some((p) => pathname === p || pathname?.startsWith(`${p}/`)) || BARE_PAGES.includes(pathname ?? '');

/**
 * The workspace beside the sidebar. Every page sits in a rounded panel on the
 * sky, except the dashboard, which is laid out directly on it.
 */
export function Workspace({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const bare = isBare(pathname);
  return (
    <div
      data-workspace={bare ? 'bare' : 'panel'}
      className={cn(
        'relative z-[1] flex min-w-0 flex-col',
        bare ? '' : 'bg-canvas text-ink sm:overflow-hidden sm:rounded-[32px] sm:border',
      )}
      style={{ flex: '999 1 560px', ...(bare ? {} : { borderColor: 'var(--line)' }) }}
    >
      {children}
    </div>
  );
}
