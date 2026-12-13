'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion, type Transition } from 'motion/react';
import { Search, PanelLeftClose, ChevronsRight, Sparkles, MoreHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useLiveCounts } from '../../hooks/useLiveCounts';
import { useLeadAlerts } from '../../hooks/useLeadAlerts';
import { buildDate, useAppVersion } from '../../hooks/useAppVersion';
import { useOperatorAccess } from '../../hooks/useOperatorAccess';
import { isManager } from '../../lib/roles';
import SidebarConnect from '../whatsapp/SidebarConnect';
import NotificationBell from '../notifications/NotificationBell';
import AccountMenu from './AccountMenu';
import { visibleGroups, isActive, type LiveKey } from './nav-config';
import { openCommandPalette } from './CommandPalette';
import { Tip } from '../ui/tooltip';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { useOverlay, useOutsidePress } from '../../lib/overlay';

const WIDE_KEY = 'nx-sidebar-wide';
const badge = (n: number) => (n > 99 ? '99+' : String(n));
const ring = 'outline-none focus-visible:ring-2 focus-visible:ring-brand-400/60';

type ItemProps = {
  name: string;
  icon: LucideIcon;
  href?: string;
  onClick?: () => void;
  active?: boolean;
  accent?: boolean;
  count?: number | null;
  spring: Transition;
};

const railCls = cn(
  'group relative flex w-full flex-col items-center gap-0.5 rounded-2xl px-0.5 py-1 transition-transform duration-fast active:scale-[0.96]',
  ring,
);

function RailBody({ name, icon: Icon, active, accent, count, spring }: Omit<ItemProps, 'href' | 'onClick'>) {
  return (
    <>
      <span className={cn('relative flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-fast', !active && 'group-hover:bg-nav-hover')}>
        {active && (
          <motion.span
            layoutId="nav-rail-active"
            aria-hidden="true"
            className="absolute inset-0 rounded-full bg-brand-400/[0.16] ring-1 ring-inset ring-brand-400/25"
            transition={spring}
          />
        )}
        <Icon
          className={cn('relative h-[18px] w-[18px]', active || accent ? 'text-brand-400' : 'text-nav-muted group-hover:text-nav-ink')}
          strokeWidth={active ? 2.2 : 1.9}
          aria-hidden="true"
        />
        {!!count && count > 0 && (
          <span className="absolute -top-1.5 end-0 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand-500 px-1 text-[9px] font-bold tabular-nums text-white ring-2 ring-nav">
            {badge(count)}
          </span>
        )}
      </span>
      <span className={cn(
        'line-clamp-2 w-full break-words text-center text-[10.5px] leading-[1.2]',
        active ? 'font-semibold text-nav-ink' : 'font-medium text-nav-muted group-hover:text-nav-ink',
      )}>
        {name}
      </span>
    </>
  );
}

/** A rail destination: the icon in a pill, its name underneath. */
function RailItem(props: ItemProps) {
  const { href, onClick, active, name } = props;
  return (
    <li data-rail-item="">
      {href ? (
        <Link href={href} aria-current={active ? 'page' : undefined} className={railCls}><RailBody {...props} /></Link>
      ) : (
        <button type="button" onClick={onClick} aria-label={name} className={railCls}><RailBody {...props} /></button>
      )}
    </li>
  );
}

type Entry = ItemProps & { id: string; group: number };

const Rule = () => <li aria-hidden="true" className="py-1.5"><div className="mx-auto h-px w-8 bg-nav-line" /></li>;

/**
 * Whatever doesn't fit the rail: one "More" destination at the bottom that
 * opens the rest beside the rail (as Teams does), so labels never have to go
 * and the rail never scrolls. It lights up when the current page is in it.
 */
function RailMore({ entries, label, spring }: { entries: Entry[]; label: string; spring: Transition }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<React.CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const close = useCallback(() => setOpen(false), []);
  useOverlay(open, close, { lockScroll: false });
  useOutsidePress(open, [btn, menu], close);
  const active = entries.some((e) => e.active);
  const count = entries.reduce((n, e) => n + (e.count ?? 0), 0);

  const toggle = () => {
    const r = btn.current?.getBoundingClientRect();
    if (r) {
      const rtl = document.documentElement.dir === 'rtl';
      setPos({
        bottom: Math.max(8, window.innerHeight - r.bottom),
        maxHeight: r.bottom - 8,
        ...(rtl ? { right: window.innerWidth - r.left + 12 } : { left: r.right + 12 }),
      });
    }
    setOpen((o) => !o);
  };

  return (
    <li data-rail-more="">
      <button ref={btn} type="button" onClick={toggle} aria-haspopup="menu" aria-expanded={open} className={railCls}>
        <RailBody name={label} icon={MoreHorizontal} active={active || open} count={count} spring={spring} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={menu}
            role="menu"
            aria-label={label}
            style={{ position: 'fixed', ...pos }}
            initial={{ opacity: 0, y: 6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 4, scale: 0.98, transition: { duration: 0.12 } }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="menu z-50 w-56 overflow-y-auto [transform-origin:left_bottom] rtl:[transform-origin:right_bottom]"
          >
            {entries.map((e) => {
              const inner = (
                <>
                  <e.icon className={cn(e.active || e.accent ? '!text-brand' : '')} aria-hidden="true" />
                  <span className="flex-1 truncate">{e.name}</span>
                  {!!e.count && e.count > 0 && (
                    <span className="min-w-[20px] rounded-full bg-brand-500 px-1.5 py-px text-center text-2xs font-semibold tabular-nums text-white">{badge(e.count)}</span>
                  )}
                </>
              );
              return e.href ? (
                <Link
                  key={e.id}
                  href={e.href}
                  role="menuitem"
                  onClick={close}
                  aria-current={e.active ? 'page' : undefined}
                  className={cn('menu-item', e.active && 'bg-brand/10 font-semibold text-ink')}
                >
                  {inner}
                </Link>
              ) : (
                <button key={e.id} type="button" role="menuitem" onClick={() => { close(); e.onClick?.(); }} className="menu-item">
                  {inner}
                </button>
              );
            })}
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
}

/** A row of the expanded sidebar: icon and name side by side. */
function WideItem({ name, icon: Icon, href, onClick, active, accent, count, spring }: ItemProps) {
  const cls = cn(
    'group relative flex h-9 w-full items-center gap-3 rounded-full px-3 text-start text-[13px] font-medium transition-colors duration-fast active:scale-[0.98]',
    ring,
    active ? 'text-nav-ink' : 'text-nav-muted hover:bg-nav-hover hover:text-nav-ink',
  );
  const body = (
    <>
      {active && (
        <motion.span
          layoutId="nav-active"
          aria-hidden="true"
          className="absolute inset-0 rounded-full bg-brand-400/[0.14] ring-1 ring-inset ring-brand-400/20"
          transition={spring}
        />
      )}
      <Icon
        className={cn('relative h-[18px] w-[18px] shrink-0', active || accent ? 'text-brand-400' : 'text-nav-muted group-hover:text-nav-ink')}
        strokeWidth={active ? 2.2 : 1.9}
        aria-hidden="true"
      />
      <span className="relative flex-1 truncate">{name}</span>
      {!!count && count > 0 && (
        <span className="relative min-w-[20px] rounded-full bg-brand-500 px-1.5 py-px text-center text-2xs font-semibold tabular-nums text-white">
          {badge(count)}
        </span>
      )}
    </>
  );
  return (
    <li>
      {href ? (
        <Link href={href} aria-current={active ? 'page' : undefined} className={cls}>{body}</Link>
      ) : (
        <button type="button" onClick={onClick} className={cls}>{body}</button>
      )}
    </li>
  );
}

const SEP = 13; // a rule between groups: py-1.5 around 1px

/**
 * How many rail entries fit, labels and all. Every entry is measured once per
 * item set (heights differ when a name wraps to two lines); after that a
 * resize only re-does the sum. The nav's own height doesn't depend on its
 * content (it fills the space between header and footer), so this can't loop.
 */
function useRailFit(enabled: boolean, groupOf: number[], resetKey: string) {
  const ref = useRef<HTMLElement>(null);
  const heights = useRef<number[]>([]);
  const measuredFor = useRef('');
  const [avail, setAvail] = useState(0);
  const [fit, setFit] = useState(Infinity);
  const groupsKey = groupOf.join(',');

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const sync = () => setAvail(el.clientHeight);
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !enabled || !avail) return;
    const key = `${resetKey}|${groupsKey}`;
    if (measuredFor.current !== key) {
      if (fit !== Infinity) { setFit(Infinity); return; } // show everything, then measure
      heights.current = Array.from(el.querySelectorAll<HTMLElement>('[data-rail-item]'), (li) => li.offsetHeight);
      measuredFor.current = key;
    }
    const h = heights.current;
    const groups = groupsKey.split(',');
    const sepBefore = (i: number) => (i > 0 && groups[i] !== groups[i - 1] ? SEP : 0);
    const total = h.reduce((sum, x, i) => sum + x + sepBefore(i), 0);
    if (total <= avail) { setFit(h.length); return; }
    const budget = avail - (Math.min(...h) + SEP); // room left once "More" is in
    let used = 0;
    let n = 0;
    for (let i = 0; i < h.length; i++) {
      const cost = h[i] + sepBefore(i);
      if (used + cost > budget) break;
      used += cost;
      n++;
    }
    setFit(n);
  }, [enabled, avail, fit, resetKey, groupsKey]);

  return [ref, fit] as const;
}

/**
 * The sidebar is the product's signature surface: dark in both themes, a
 * rounded panel floating on the desk beside the workspace. By default it is a
 * rail — each destination an icon with its name underneath; on large screens
 * it expands to a full sidebar for anyone who prefers names beside icons.
 */
export default function Sidebar() {
  const pathname = usePathname();
  const { data: session } = useSession();
  const { t, i18n } = useTranslation('sidebar');
  const version = useAppVersion();
  const versionTitle =
    version === 'stale' ? t('version.stale') : t('version.latest', { date: buildDate(i18n.language) });
  const reduceMotion = useReducedMotion();
  const { isOperator } = useOperatorAccess();
  const { unreadChats } = useLiveCounts();
  const { needsAttention } = useLeadAlerts();
  const [expanded, setExpanded] = useState(false);
  const large = useMediaQuery('(min-width: 1024px)');
  const wide = expanded && large;

  useEffect(() => {
    try { setExpanded(localStorage.getItem(WIDE_KEY) === '1'); } catch { /* storage blocked */ }
  }, []);

  const toggleWide = () => {
    setExpanded((e) => {
      try { localStorage.setItem(WIDE_KEY, e ? '0' : '1'); } catch { /* storage blocked */ }
      return !e;
    });
  };

  const role = (session?.user as { role?: string } | undefined)?.role;
  const groups = visibleGroups({ manager: isManager(role), operator: isOperator });
  const counts: Record<LiveKey, number | null> = {
    unreadChats,
    leadsNeedsAttention: needsAttention,
  };
  const spring: Transition = reduceMotion ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 40 };
  const askAi = () => document.dispatchEvent(new CustomEvent('toggle-crm-assistant'));

  // The rail's entries in order; Ask AI closes the list as its own group.
  const entries: Entry[] = [
    ...groups.flatMap((g, gi) => g.items.map((item) => ({
      id: item.key,
      group: gi,
      name: t(`nav.${item.key}`),
      icon: item.icon,
      href: item.href,
      active: isActive(pathname, item),
      count: item.liveKey ? counts[item.liveKey] : null,
      spring,
    }))),
    { id: 'askAi', group: groups.length, name: t('askAi'), icon: Sparkles, onClick: askAi, accent: true, spring },
  ];
  const [navRef, fit] = useRailFit(!wide, entries.map((e) => e.group), i18n.language);
  const shown = entries.slice(0, fit);
  const overflow = entries.slice(fit);

  const logo = (size: string) => (
    <span className="relative shrink-0" title={versionTitle}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/icons/logo-tight.png" alt="" className={size} />
      <span
        aria-hidden="true"
        className={cn(
          'absolute -bottom-0.5 -end-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-nav transition-colors duration-base',
          version === 'stale' ? 'bg-warning-500 animate-pulse' : 'bg-success-500',
          version === 'updated' && 'version-glow',
        )}
      />
    </span>
  );

  const frame = 'relative hidden shrink-0 flex-col rounded-[var(--r-frame)] border border-nav-line bg-nav shadow-[0_1px_2px_rgb(0_0_0/0.08)] sm:flex';

  if (!wide) {
    return (
      <aside className={cn(frame, 'w-[84px]')}>
        {/* Brand + search */}
        <div className="flex flex-col items-center gap-2.5 px-2 pt-3.5">
          <Link href="/dashboard" aria-label={t('appName')} className={cn('rounded-xl', ring)}>
            {logo('h-8 w-8')}
          </Link>
          <Tip label={t('search')}>
            <button
              type="button"
              onClick={openCommandPalette}
              aria-label={t('search')}
              className={cn(
                'flex h-9 w-12 items-center justify-center rounded-full border border-nav-line bg-white/[0.03] text-nav-muted transition-colors hover:border-white/15 hover:text-nav-ink',
                ring,
              )}
            >
              <Search className="h-4 w-4" aria-hidden="true" />
            </button>
          </Tip>
          <div aria-hidden="true" className="h-px w-8 bg-nav-line" />
        </div>

        {/* Navigation: a short rule between groups, as the rail has no titles */}
        <nav ref={navRef} className="min-h-0 flex-1 overflow-hidden px-1.5 pt-1.5" aria-label="Main">
          <ul className="flex flex-col">
            {shown.map((e, i) => (
              <Fragment key={e.id}>
                {i > 0 && e.group !== shown[i - 1].group && <Rule />}
                <RailItem {...e} />
              </Fragment>
            ))}
            {overflow.length > 0 && (
              <>
                <Rule />
                <RailMore entries={overflow} label={t('nav.more')} spring={spring} />
              </>
            )}
          </ul>
        </nav>

        {/* Footer: connection and notifications, then account and expand */}
        <div className="grid grid-cols-2 place-items-center gap-y-1 border-t border-nav-line px-1.5 py-2">
          <SidebarConnect compact />
          <NotificationBell placement="nav" />
          <AccountMenu variant="nav" compact />
          {large && (
            <Tip label={t('expand')}>
              <button
                type="button"
                onClick={toggleWide}
                aria-label={t('expand')}
                className={cn('flex h-8 w-8 items-center justify-center rounded-full text-nav-muted transition-colors hover:bg-nav-hover hover:text-nav-ink', ring)}
              >
                <ChevronsRight className="h-4 w-4 icon-mirror" aria-hidden="true" />
              </button>
            </Tip>
          )}
        </div>
      </aside>
    );
  }

  return (
    <aside className={cn(frame, 'w-60')}>
      {/* Brand + notifications + collapse */}
      <div className="flex h-14 items-center gap-2.5 px-4">
        <Link href="/dashboard" className={cn('flex min-w-0 items-center gap-2.5 rounded-lg', ring)} aria-label={t('appName')}>
          {logo('h-7 w-7')}
          <span className="min-w-0 leading-none">
            <span className="block text-[15px] font-semibold tracking-[-0.01em] text-nav-ink">{t('appName')}</span>
            <span key={version} className={cn('mt-1 block truncate text-2xs', version === 'latest' ? 'text-nav-muted' : 'enter', version === 'updated' && 'font-medium text-success-500', version === 'stale' && 'font-medium text-warning-500')}>
              {version === 'updated' ? t('version.updated') : version === 'stale' ? t('version.stale') : t('appSubtitle')}
            </span>
          </span>
        </Link>
        <div className="ms-auto flex items-center gap-0.5">
          <NotificationBell placement="nav" />
          <Tip label={t('collapse')}>
            <button
              type="button"
              onClick={toggleWide}
              aria-label={t('collapse')}
              className={cn('flex h-8 w-8 items-center justify-center rounded-full text-nav-muted transition-colors hover:bg-nav-hover hover:text-nav-ink', ring)}
            >
              <PanelLeftClose className="h-4 w-4 icon-mirror" aria-hidden="true" />
            </button>
          </Tip>
        </div>
      </div>

      {/* Search / command palette */}
      <div className="px-3 pb-2">
        <button
          type="button"
          onClick={openCommandPalette}
          aria-label={t('search')}
          className={cn(
            'flex h-9 w-full items-center gap-2.5 rounded-full border border-nav-line bg-white/[0.03] px-3 text-[13px] text-nav-muted transition-colors hover:border-white/15 hover:text-nav-ink',
            ring,
          )}
        >
          <Search className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="flex-1 truncate text-start">{t('search')}</span>
          <kbd className="rounded-md border border-nav-line px-1 font-mono text-[10px] text-nav-muted">⌘K</kbd>
        </button>
      </div>

      {/* Navigation */}
      <nav className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-3 pb-3 scrollbar-none" aria-label="Main">
        {groups.map((group, gi) => (
          <div key={group.key} className={cn(gi > 0 && 'mt-5')}>
            {gi > 0 && (
              <p className="mb-1.5 px-3 text-2xs font-medium uppercase tracking-[0.08em] text-nav-muted/80">
                {t(`groups.${group.key}`)}
              </p>
            )}
            <ul className="space-y-0.5">
              {group.items.map((item) => (
                <WideItem
                  key={item.key}
                  name={t(`nav.${item.key}`)}
                  icon={item.icon}
                  href={item.href}
                  active={isActive(pathname, item)}
                  count={item.liveKey ? counts[item.liveKey] : null}
                  spring={spring}
                />
              ))}
            </ul>
          </div>
        ))}
        <ul className="mt-5">
          <WideItem name={t('askAi')} icon={Sparkles} onClick={askAi} accent spring={spring} />
        </ul>
      </nav>

      {/* Footer: connection, account */}
      <div className="space-y-1 border-t border-nav-line p-3">
        <SidebarConnect />
        <AccountMenu variant="nav" />
      </div>
    </aside>
  );
}
