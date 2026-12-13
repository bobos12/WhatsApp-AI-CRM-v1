'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { AnimatePresence, motion, useDragControls, useReducedMotion } from 'motion/react';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { ChevronRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOverlay, useTapShield } from '@/lib/overlay';
import { useLiveCounts } from '@/hooks/useLiveCounts';
import { useLeadAlerts } from '@/hooks/useLeadAlerts';
import { useOperatorAccess } from '@/hooks/useOperatorAccess';
import { isManager } from '@/lib/roles';
import AccountMenu from './AccountMenu';
import { visibleGroups, isActive, SETTINGS_ITEM, type LiveKey } from './nav-config';

// The four bottom-bar tabs aren't repeated here; this sheet is "everything else".
const ON_TAB_BAR = new Set(['dashboard', 'conversations', 'contacts', 'broadcasts']);

/**
 * "More": everything that isn't a tab, as a glass bottom sheet. It closes on
 * a swipe down (from the grip or the title), a tap on the scrim, Escape, the
 * phone's Back gesture, and by itself when a link is followed.
 */
export default function MobileDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const dragControls = useDragControls();
  const reduceMotion = useReducedMotion();
  const { data: session } = useSession();
  const { t } = useTranslation('sidebar');
  const { isOperator } = useOperatorAccess();
  const { unreadChats } = useLiveCounts();
  const { needsAttention } = useLeadAlerts();

  useOverlay(open, onClose, { history: true });
  const shield = useTapShield(open);

  const role = (session?.user as { role?: string } | undefined)?.role;
  const counts: Record<LiveKey, number | null> = { unreadChats, leadsNeedsAttention: needsAttention };
  const groups = visibleGroups({ manager: isManager(role), operator: isOperator })
    .map((g) => ({ ...g, items: g.items.filter((i) => !ON_TAB_BAR.has(i.key)) }))
    .filter((g) => g.items.length > 0);
  groups.push({ key: 'workspace', items: [SETTINGS_ITEM] } as (typeof groups)[number]);

  // Close when the route changes (a link was followed). Skip the first run, so
  // opening the sheet doesn't immediately close it.
  const firstPath = useRef(pathname);
  useEffect(() => {
    if (firstPath.current === pathname) return;
    firstPath.current = pathname;
    onClose();
  }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

  const startDrag = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button, a')) return;
    dragControls.start(e);
  };

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            key="drawer-backdrop"
            className="scrim fixed inset-0 z-40"
            onClickCapture={shield}
            aria-hidden
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduceMotion ? 0 : 0.22 }}
          />

          <motion.div
            key="drawer-sheet"
            role="dialog"
            aria-modal="true"
            aria-label={t('menu')}
            onClickCapture={shield}
            className="lg lg-strong fixed inset-x-2 bottom-2 z-50 flex max-h-[calc(var(--app-h,100dvh)-env(safe-area-inset-top)-1.5rem)] flex-col rounded-[28px] pb-[max(0.25rem,env(safe-area-inset-bottom))]"
            initial={{ y: '110%' }}
            animate={{ y: 0 }}
            exit={{ y: '110%' }}
            transition={reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 40, mass: 0.9 }}
            drag={reduceMotion ? false : 'y'}
            dragControls={dragControls}
            dragListener={false}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0.04, bottom: 0.6 }}
            onDragEnd={(_, info) => { if (info.offset.y > 100 || info.velocity.y > 600) onClose(); }}
          >
            <div className="shrink-0 touch-none" onPointerDown={startDrag}>
              <div className="flex cursor-grab justify-center pb-1 pt-2">
                <div className="h-[5px] w-9 rounded-full bg-ink/15" />
              </div>
              <div className="flex items-center justify-between px-4 pb-1">
                <p className="text-[17px] font-semibold tracking-[-0.01em] text-ink">{t('menu')}</p>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={t('closeSidebar')}
                  className="press-icon flex h-9 w-9 items-center justify-center rounded-full bg-ink/[0.06] text-ink-2 transition-colors hover:bg-ink/10 hover:text-ink"
                >
                  <X className="h-[18px] w-[18px]" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto overscroll-contain px-2.5 pb-2">
              {groups.map((group, gi) => (
                <div key={`${group.key}-${gi}`} className="mt-3 first:mt-1">
                  {group.items[0]?.key !== 'settings' && gi > 0 && (
                    <p className="eyebrow px-3 pb-1.5">{t(`groups.${group.key}`)}</p>
                  )}
                  <ul className="overflow-hidden rounded-[18px] bg-surface/70 ring-1 ring-inset ring-line dark:bg-white/[0.04]">
                    {group.items.map((item) => {
                      const active = isActive(pathname, item);
                      const count = item.liveKey ? counts[item.liveKey] : null;
                      return (
                        <li key={item.key} className="border-b border-line/80 last:border-0">
                          <Link
                            href={item.href}
                            aria-current={active ? 'page' : undefined}
                            className={cn('flex h-[52px] items-center gap-3 px-3.5 transition-colors active:bg-ink/[0.06]', active && 'bg-brand/[0.07]')}
                          >
                            <span className={cn(
                              'flex h-8 w-8 shrink-0 items-center justify-center rounded-[9px]',
                              active ? 'bg-brand text-brand-fg' : 'bg-raised text-ink-2 dark:bg-white/[0.07]',
                            )}>
                              <item.icon className="h-[17px] w-[17px]" aria-hidden="true" />
                            </span>
                            <span className={cn('flex-1 text-[15px]', active ? 'font-semibold text-ink' : 'font-medium text-ink')}>
                              {t(`nav.${item.key}`)}
                            </span>
                            {typeof count === 'number' && count > 0 && (
                              <span className="chip chip-brand tabular-nums">{count > 99 ? '99+' : count}</span>
                            )}
                            <ChevronRight className="h-4 w-4 shrink-0 text-ink-4 icon-mirror" aria-hidden="true" />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>

            <div className="mx-2.5 shrink-0 border-t border-line/80 pt-1.5">
              <AccountMenu variant="bar" />
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
