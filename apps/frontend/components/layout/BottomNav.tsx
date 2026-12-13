'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { motion, useReducedMotion } from 'motion/react';
import { Home, MessageSquare, Users, Send, LayoutGrid, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn } from '@/lib/utils';
import { haptic } from '@/lib/haptics';
import { useLiveCounts } from '@/hooks/useLiveCounts';
import { useChatOpen } from '@/stores/chat-open-store';
import { LiquidGlass } from '@/components/ui/liquid-glass';
import MobileDrawer from './MobileDrawer';

type Tab = { key: string; href: string; icon: LucideIcon; live?: boolean };

// Reading order: Home first. The bar follows the document direction, so in
// Arabic Home sits at the right edge — where an Arabic reader starts — exactly
// as the platform tab bars on iOS and Android mirror.
const TABS: readonly Tab[] = [
  { key: 'dashboard',     href: '/dashboard',     icon: Home },
  { key: 'conversations', href: '/conversations', icon: MessageSquare, live: true },
  { key: 'contacts',      href: '/contacts',      icon: Users },
  { key: 'broadcasts',    href: '/broadcasts',    icon: Send },
];

function useTabSpring() {
  const reduce = useReducedMotion();
  return { reduce, spring: reduce ? { duration: 0 } : { type: 'spring' as const, stiffness: 500, damping: 36, mass: 0.8 } };
}

/** The glass droplet behind the selected tab; glides between tabs via layoutId. */
function Droplet({ active }: { active: boolean }) {
  const { spring } = useTabSpring();
  if (!active) return null;
  return (
    <motion.span
      layoutId="tab-droplet"
      className="tab-droplet absolute inset-0 rounded-full"
      transition={spring}
      aria-hidden="true"
    />
  );
}

function Glyph({ Icon, active, badge }: { Icon: LucideIcon; active: boolean; badge?: number }) {
  const { reduce, spring } = useTabSpring();
  return (
    <span className="relative flex h-6 items-center justify-center">
      <Icon
        className={cn('relative h-[22px] w-[22px] transition-colors duration-base', active ? 'text-brand' : 'text-ink-2')}
        strokeWidth={active ? 2.2 : 1.8}
        aria-hidden="true"
      />
      {!!badge && badge > 0 && (
        <motion.span
          key={badge > 99 ? '99+' : badge}
          initial={reduce ? false : { scale: 0.6 }}
          animate={{ scale: 1 }}
          transition={spring}
          className="absolute -top-1.5 start-[58%] flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-[#25D366] px-1 text-[11px] font-bold tabular-nums text-white ring-2 ring-[rgb(var(--glass-tint))] dark:bg-[#21C063] dark:text-[#0A0A0A]"
        >
          {badge > 99 ? '99+' : badge}
        </motion.span>
      )}
    </span>
  );
}

/**
 * The phone tab bar: a floating Liquid Glass island. Content scrolls beneath
 * it and is refracted at its rim (Chromium) or blurred through it (Safari);
 * the selected tab sits in a glass droplet that glides between tabs.
 */
export default function BottomNav() {
  const pathname = usePathname();
  const { unreadChats } = useLiveCounts();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const { t } = useTranslation('sidebar');
  const chatWindowOpen = useChatOpen((s) => s.isOpen);
  const selectingChats = useChatOpen((s) => s.selecting);

  // A chat owns the whole screen on a phone — its composer sits where this bar
  // would. Selection mode puts its own action bar here.
  if (chatWindowOpen || selectingChats) return null;

  // Any screen that isn't one of the four tabs lives under "More".
  const onMore = drawerOpen || !TABS.some((tab) => pathname?.startsWith(tab.href));
  const cell =
    'relative flex h-[54px] min-w-0 flex-1 select-none flex-col items-center justify-center gap-[3px] rounded-full outline-none ' +
    'transition-transform duration-base ease-spring active:scale-[0.9] active:duration-75 focus-visible:ring-2 focus-visible:ring-brand/40';

  const label = (active: boolean) =>
    cn('relative max-w-full truncate px-1 text-[10.5px] leading-none transition-colors duration-base', active ? 'font-semibold text-brand' : 'font-medium text-ink-2');

  return (
    <>
      <LiquidGlass
        as="nav"
        aria-label={t('common:a11y.primaryNav')}
        strength="regular"
        radius="pill"
        bezel={24}
        depth={30}
        chroma={4}
        interactive
        className="tab-island fixed inset-x-4 bottom-[var(--island-bottom)] z-30 rounded-full p-1 sm:hidden"
      >
        <div className="flex items-stretch gap-0.5">
          {TABS.map(({ key, href, icon, live }) => {
            const active = !drawerOpen && !!pathname?.startsWith(href);
            return (
              <Link
                key={key}
                href={href}
                onClick={() => { if (!active) haptic('selection'); }}
                aria-current={active ? 'page' : undefined}
                className={cell}
              >
                <Droplet active={active} />
                <Glyph Icon={icon} active={active} badge={live ? unreadChats ?? 0 : 0} />
                <span className={label(active)}>{t(`nav.${key}`)}</span>
              </Link>
            );
          })}

          <button
            type="button"
            onClick={() => { haptic('selection'); setDrawerOpen(true); }}
            aria-label={t('nav.more')}
            aria-expanded={drawerOpen}
            aria-haspopup="dialog"
            className={cell}
          >
            <Droplet active={onMore} />
            <Glyph Icon={LayoutGrid} active={onMore} />
            <span className={label(onMore)}>{t('nav.more')}</span>
          </button>
        </div>
      </LiquidGlass>

      <MobileDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} />
    </>
  );
}
