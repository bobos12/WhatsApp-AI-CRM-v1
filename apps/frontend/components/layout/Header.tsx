'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import Link from 'next/link';
import { Search, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useChatOpen } from '@/stores/chat-open-store';
import { useHeaderHidden } from '@/stores/header-hidden-store';
import { cn } from '@/lib/utils';
import { useSyncStatus } from '@/hooks/useSyncStatus';
import NotificationBell from '@/components/notifications/NotificationBell';
import AccountMenu from './AccountMenu';
import { NAV_GROUPS, SETTINGS_ITEM, isActive } from './nav-config';
import { openCommandPalette } from './CommandPalette';
import { isBare } from '@/components/neon/NeonShell';

/**
 * Phone-only app bar. On tablet and desktop the sidebar carries everything this
 * holds, so the workspace gets the full height of the window.
 *
 * It floats (see TopChrome): at the top of a page it is clear and blends into
 * the canvas; once content scrolls under it, it turns to glass with a hairline,
 * like a native navigation bar. It names the screen — the bottom bar shows
 * five places, and the other ten need an answer to "where am I?".
 */
export default function Header() {
  const pathname = usePathname();
  const chatWindowOpen = useChatOpen((s) => s.isOpen);
  const headerHidden = useHeaderHidden((s) => s.hidden);
  const { t } = useTranslation('sidebar');
  const { t: tCommon } = useTranslation('common');
  const { connection } = useSyncStatus();
  const [scrolled, setScrolled] = useState(false);

  // The inbox and the dashboard carry their own headers on a phone.
  const hidden = headerHidden || chatWindowOpen || !!pathname?.startsWith('/conversations') || isBare(pathname);

  useEffect(() => {
    if (hidden) return;
    const main = document.getElementById('main');
    if (!main) return;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => { raf = 0; setScrolled(main.scrollTop > 2); });
    };
    onScroll();
    main.addEventListener('scroll', onScroll, { passive: true });
    return () => { main.removeEventListener('scroll', onScroll); if (raf) cancelAnimationFrame(raf); };
  }, [hidden, pathname]);

  const current = [...NAV_GROUPS.flatMap((g) => g.items), SETTINGS_ITEM].find((i) => isActive(pathname, i));
  const title = current ? t(`nav.${current.key}`) : t('appName');

  // The inbox list carries its own header on a phone, as WhatsApp's does.
  if (hidden) return null;

  const iconBtn = 'press-icon flex h-10 w-10 items-center justify-center rounded-full text-ink-2 transition-colors active:bg-ink/[0.06]';

  return (
    <header data-scrolled={scrolled} className="app-bar pt-safe sm:hidden">
      <div className="flex h-14 items-center gap-0.5 pe-1.5 ps-3.5">
        <Link href="/dashboard" className="flex min-w-0 flex-1 items-center gap-2.5" aria-label={t('appName')}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/icons/logo-tight.png" alt="" className="h-7 w-7 shrink-0" />
          <span className="truncate text-[17px] font-semibold tracking-[-0.015em] text-ink">{title}</span>
          <span
            className={cn(
              'h-1.5 w-1.5 shrink-0 rounded-full',
              connection === 'connected' ? 'bg-brand' : connection === 'connecting' ? 'bg-amber-400' : 'bg-red-500',
            )}
            title={tCommon(`status.${connection === 'connected' ? 'connected' : connection === 'connecting' ? 'connecting' : 'disconnected'}`)}
            aria-hidden="true"
          />
        </Link>

        <button type="button" onClick={openCommandPalette} aria-label={tCommon('palette.placeholder')} className={iconBtn}>
          <Search className="h-[19px] w-[19px]" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => document.dispatchEvent(new CustomEvent('toggle-crm-assistant'))}
          aria-label={t('askAi')}
          className={iconBtn}
        >
          <Sparkles className="h-[19px] w-[19px] text-brand" aria-hidden="true" />
        </button>
        <NotificationBell placement="bar" />
        <AccountMenu variant="bar" compact />
      </div>
    </header>
  );
}
