'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import {
  Bell, RefreshCw, Flame, UserRound, X, ChevronRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { api } from '@/lib/api';
import { useSocket } from '@/hooks/useSocket';
import { notificationHref, useNotifications, useNotificationStore, type AppNotification } from '@/hooks/useNotifications';
import { NotificationAvatar } from './NotificationBanner';
import { OPEN_INBOX_EVENT } from '@/components/providers/NotificationProvider';
import { useOverlay, useOutsidePress } from '@/lib/overlay';
import { formatAgo } from '@/lib/format';

const SCORE_COLOR = (s: number) =>
  s >= 80 ? '#ef4444' : s >= 65 ? '#f59e0b' : '#25D366';

const timeAgo = (iso: string) => formatAgo(iso);

interface HotLead {
  id: string;
  status: string;
  score: number;
  contactId: string;
  conversationId: string | null;
  contact: { name: string | null; phone: string } | null;
}

/**
 * `rail`: the collapsed sidebar (a pill under search). `nav`: the expanded
 * sidebar, beside its search bar. `bar`: the phone app bar. `neon`: the Neon
 * sidebar header (a 38px glass circle with a green dot for unread). `neonBar`:
 * the phone dashboard's own header.
 */
export default function NotificationBell({ placement = 'bar' }: { placement?: 'rail' | 'nav' | 'bar' | 'neon' | 'neonBar' }) {
  const router = useRouter();
  const { t, i18n } = useTranslation('leads');
  const { t: tCommon } = useTranslation('common');
  const isAr = i18n.language.startsWith('ar');
  const { items, unread, markRead } = useNotifications();

  const [open, setOpen]           = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // null until the first load. Reopening shows what was there and refreshes it
  // quietly, instead of a skeleton that swaps out mid-animation every time.
  const [hotLeads, setHotLeads]   = useState<HotLead[] | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onPhoneHome = placement === 'neonBar';
  const inSidebar = placement !== 'bar' && !onPhoneHome;
  // In the sidebar the panel opens beside it, level with the bell. It is
  // portalled to <body> everywhere: inside the phone app bar (which blurs what
  // is behind it) its own blur had nothing to work with and the page showed
  // through sharp.
  const [anchor, setAnchor] = useState<{ top: number; side?: number } | null>(null);
  useEffect(() => {
    if (!open || placement === 'bar' || !ref.current) { setAnchor(null); return; }
    const r = ref.current.getBoundingClientRect();
    // This header sits in the page and scrolls with it, so follow the bell.
    if (onPhoneHome) { setAnchor({ top: r.bottom + 8 }); return; }
    const edge = ref.current.closest('aside')?.getBoundingClientRect() ?? r;
    const top = Math.max(12, Math.min(r.top - 4, window.innerHeight - 600));
    setAnchor({ top, side: isAr ? window.innerWidth - edge.left + 10 : edge.right + 10 });
  }, [open, placement, onPhoneHome, isAr]);

  const fetchHotLeads = useCallback(async () => {
    try {
      const data = await api.get('/api/leads?status=HOT,QUALIFIED&limit=6');
      setHotLeads(Array.isArray(data) ? data : []);
    } catch { setHotLeads((prev) => prev ?? []); }
  }, []);

  useEffect(() => { if (open) fetchHotLeads(); }, [open, fetchHotLeads]);

  // Opening the inbox is seeing it: the badge clears at once, as on any phone.
  // What was new stays marked for as long as the panel is open, so the person
  // can still tell which ones just arrived.
  const [freshIds, setFreshIds] = useState<Set<string>>(new Set());
  useEffect(() => {
    useNotificationStore.getState().setInboxOpen(open);
    return () => { if (open) useNotificationStore.getState().setInboxOpen(false); };
  }, [open]);
  useEffect(() => {
    if (!open) { setFreshIds(new Set()); return; }
    const s = useNotificationStore.getState();
    const fresh = s.items.filter((n) => !n.isRead).map((n) => n.id);
    setFreshIds(new Set(fresh));
    if (s.unread > 0 || fresh.length > 0) void s.markAllRead();
  }, [open]);
  // One that lands while the panel is open is seen too.
  useEffect(() => {
    if (!open) return;
    const unseen = useNotificationStore.getState().items.filter((n) => !n.isRead);
    if (unseen.length === 0) return;
    setFreshIds((prev) => new Set([...prev, ...unseen.map((n) => n.id)]));
    unseen.forEach((n) => void markRead(n.id));
  }, [open, items, markRead]);

  // "N more notifications" pushes land here with the inbox open. Only the
  // visible bell answers (there is one in the sidebar and one in the mobile bar).
  useEffect(() => {
    const onOpen = () => { if (ref.current?.offsetParent) setOpen(true); };
    window.addEventListener(OPEN_INBOX_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_INBOX_EVENT, onOpen);
  }, []);

  useSocket('lead:updated', useCallback(() => {
    if (open) fetchHotLeads();
  }, [open, fetchHotLeads]));

  // One overlay stack app-wide: Escape closes only the top-most thing open.
  useOverlay(open, () => setOpen(false), { lockScroll: false });
  useOutsidePress(open, [ref, panelRef], () => setOpen(false));

  // Refresh reloads what the panel shows. It used to fire a fresh alert for
  // every unhandled lead, which cascaded banner after banner across the screen.
  const refreshPanel = async () => {
    setRefreshing(true);
    try {
      await Promise.all([useNotificationStore.getState().refetch(), fetchHotLeads()]);
      // The reload brought back anything unread: it is on screen, so it is seen.
      const s = useNotificationStore.getState();
      const unseen = s.items.filter((n) => !n.isRead).map((n) => n.id);
      if (unseen.length > 0) {
        setFreshIds((prev) => new Set([...prev, ...unseen]));
        void s.markAllRead();
      }
    } finally {
      // Long enough for the spin to register as "done", never a stall.
      setTimeout(() => setRefreshing(false), 350);
    }
  };

  const pick = (pair: { en: string; ar: string } | null | undefined) =>
    pair ? (isAr ? pair.ar || pair.en : pair.en || pair.ar) : '';

  const handleNotifClick = (n: AppNotification) => {
    if (!n.isRead) void markRead(n.id);
    setOpen(false);
    router.push(notificationHref(n));
  };

  const openLead = (lead: HotLead) => {
    setOpen(false);
    if (lead.conversationId)    router.push(`/conversations?conversationId=${encodeURIComponent(lead.conversationId)}`);
    else if (lead.contact?.phone) router.push(`/conversations?phone=${encodeURIComponent(lead.contact.phone)}`);
    else                         router.push('/leads');
  };

  const loadingLeads = hotLeads === null;
  const leads = hotLeads ?? [];
  const hasContent = loadingLeads || leads.length > 0 || items.length > 0;

  return (
    <div className="relative" ref={ref}>

      {/* ── Bell trigger ──────────────────────────────── */}
      {placement === 'neon' || onPhoneHome ? (
        <button
          type="button"
          aria-label={tCommon('header.notifications')}
          title={tCommon('header.notifications')}
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-haspopup="dialog"
          className="neo-thm"
          style={{ flex: 'none', position: 'relative', width: onPhoneHome ? 44 : 38, height: onPhoneHome ? 44 : 38, borderRadius: '50%', border: `1px solid var(${onPhoneHome ? '--line2' : '--line'})`, background: onPhoneHome ? 'var(--card)' : 'var(--card2)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
        >
          <span className="neo-ms" aria-hidden="true" style={{ fontSize: onPhoneHome ? 22 : 20, fontVariationSettings: "'FILL' 0, 'wght' 400" }}>notifications</span>
          {unread > 0 && (
            <span style={{ position: 'absolute', top: onPhoneHome ? 10 : 8, right: onPhoneHome ? 11 : 9, width: 8, height: 8, borderRadius: '50%', background: '#3DF5A6', boxShadow: '0 0 0 2px var(--card2)' }} />
          )}
        </button>
      ) : (
      <button
        type="button"
        aria-label={tCommon('header.notifications')}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        className={cn(
          'press-icon relative flex items-center justify-center rounded-full outline-none transition-colors duration-fast focus-visible:ring-2',
          inSidebar
            // Matches the search field it sits with: a pill in the rail, a circle beside the full search bar.
            ? cn('h-9 shrink-0 border focus-visible:ring-brand-400/60', placement === 'rail' ? 'w-12' : 'w-9', open ? 'border-white/15 bg-nav-hover text-nav-ink' : 'border-nav-line bg-white/[0.03] text-nav-muted hover:border-white/15 hover:text-nav-ink')
            : cn('h-10 w-10 focus-visible:ring-brand/40', open ? 'bg-ink/[0.07] text-ink' : 'text-ink-2 active:bg-ink/[0.06]'),
        )}
      >
        <Bell className={inSidebar ? 'h-4 w-4' : 'h-[19px] w-[19px]'} aria-hidden="true" />
        {unread > 0 && (
          <span className={cn('absolute flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold tabular-nums text-white ring-2', inSidebar ? '-end-1 -top-1 ring-nav' : 'end-0.5 top-0.5 ring-canvas')}>
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      )}

      {/* ── Panel ─────────────────────────────────────── */}
      {open && (placement === 'bar' || anchor) && typeof document !== 'undefined' && createPortal(
        <div
          ref={panelRef}
          style={anchor ? { top: anchor.top, ...(anchor.side !== undefined && { [isAr ? 'right' : 'left']: anchor.side }) } : undefined}
          role="dialog"
          aria-label={t('notifications.title')}
          className={cn(
            'float-panel menu-enter fixed z-[9999] flex w-[min(380px,calc(100vw-24px))] flex-col',
            inSidebar
              ? '[--menu-origin:left_top] rtl:[--menu-origin:right_top]'
              // Phone: a card under the app bar, end-aligned.
              : cn('top-[calc(var(--app-top,0px)+env(safe-area-inset-top)+60px)]', isAr ? 'left-3 [--menu-origin:left_top]' : 'right-3 [--menu-origin:right_top]'),
          )}
        >
          {/* ── Header ────────────────────────────────── */}
          <div className="relative flex items-center justify-between px-4 py-3">
            <div className="flex items-center gap-2">
              <Bell className="h-3.5 w-3.5 text-brand" />
              <p className="text-[13px] font-bold tracking-tight text-ink">
                {t('notifications.title')}
              </p>
              {freshIds.size > 0 && (
                <span className="rounded-full bg-brand/15 px-1.5 py-0.5 text-[10px] font-bold text-brand">
                  {t('notifications.newCount', { count: freshIds.size, defaultValue: '{{count}} new' })}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={refreshPanel}
                disabled={refreshing}
                title={tCommon('actions.refresh')}
                aria-label={tCommon('actions.refresh')}
                className="press-icon flex h-7 w-7 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-ink/[0.07] hover:text-ink disabled:opacity-60"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', refreshing && 'animate-spin')} />
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={tCommon('actions.close')}
                className="press-icon flex h-7 w-7 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-ink/[0.07] hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* ── Scrollable body ───────────────────────── */}
          <div className="max-h-[min(60vh,480px)] overflow-y-auto overscroll-contain divide-y divide-ink/[0.06]">

            {/* Hot / Qualified leads */}
            {(loadingLeads || leads.length > 0) && (
              <div className="px-3 py-2.5">
                <div className="mb-2 flex items-center gap-1.5 px-1">
                  <Flame className="h-3 w-3 text-red-400" />
                  <p className="text-[10px] font-bold uppercase tracking-widest text-ink-4">
                    {t('tabs.hot')}
                  </p>
                </div>

                {loadingLeads ? (
                  <div className="space-y-1.5">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="flex items-center gap-2.5 rounded-xl p-2">
                        <div className="skeleton h-8 w-8 shrink-0 rounded-full" />
                        <div className="flex-1 space-y-1.5">
                          <div className="skeleton h-2.5 w-2/5 rounded" />
                          <div className="skeleton h-2 w-1/4 rounded" />
                        </div>
                        <div className="skeleton h-6 w-8 shrink-0 rounded-lg" />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-0.5">
                    {leads.map((lead) => {
                      const name = lead.contact?.name || lead.contact?.phone || '—';
                      const isPhone = !lead.contact?.name && (lead.contact?.phone ?? '').startsWith('+');
                      const isHot = lead.status === 'HOT';
                      const statusLabel = isAr
                        ? (isHot ? 'عميل ساخن' : 'مؤهل')
                        : (isHot ? 'Hot Lead'  : 'Qualified');
                      const color = SCORE_COLOR(lead.score);

                      return (
                        <button
                          key={lead.id}
                          type="button"
                          onClick={() => openLead(lead)}
                          className="group flex w-full items-center gap-2.5 rounded-xl px-2 py-2 text-start transition-colors hover:bg-ink/[0.05] active:bg-ink/[0.08]"
                        >
                          {/* Avatar with score ring */}
                          <div className="relative shrink-0">
                            <div
                              className="flex h-8 w-8 items-center justify-center rounded-full text-[11px] font-black"
                              style={{ background: `${color}18`, color }}
                            >
                              {isPhone
                                ? <UserRound className="h-4 w-4" />
                                : name.charAt(0).toUpperCase()}
                            </div>
                            <span
                              className="absolute -bottom-0.5 -end-0.5 flex h-3.5 w-3.5 items-center justify-center rounded-full text-[7px] font-black text-white ring-[1.5px] ring-white dark:ring-surface"
                              style={{ background: color }}
                            >
                              {isHot ? '🔥' : '✓'}
                            </span>
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="truncate text-[12.5px] font-semibold text-ink">
                              {isPhone
                                ? <span dir="ltr">{'‎'}{name}</span>
                                : <bdi>{name}</bdi>}
                            </p>
                            <p className="text-[10px] font-medium" style={{ color }}>
                              {statusLabel}
                            </p>
                          </div>

                          {/* Score badge */}
                          <span
                            className="shrink-0 rounded-lg px-1.5 py-0.5 text-[11px] font-black tabular-nums"
                            style={{ background: `${color}18`, color }}
                          >
                            {lead.score}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Notification events */}
            {items.length > 0 && (
              <div className="py-1.5">
                {leads.length > 0 && (
                  <p className="px-4 pb-1.5 pt-2 text-[10px] font-bold uppercase tracking-widest text-ink-4">
                    {t('notifications.title')}
                  </p>
                )}
                {items.map((n) => {
                  return (
                    <button
                      key={n.id}
                      type="button"
                      onClick={() => handleNotifClick(n)}
                      className={cn(
                        'flex w-full items-start gap-3 px-4 py-2.5 text-start transition-colors hover:bg-ink/[0.05] active:bg-ink/[0.08]',
                        freshIds.has(n.id) && 'bg-brand/[0.05]',
                      )}
                    >
                      <span className="mt-0.5"><NotificationAvatar n={n} size={32} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[12.5px] font-semibold text-ink">
                          {pick(n.title)}
                        </p>
                        {n.body && (
                          <p className="mt-0.5 line-clamp-2 text-[11px] leading-relaxed text-ink-3">
                            {pick(n.body)}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5 pt-0.5">
                        <span className="text-[10px] tabular-nums text-ink-4">{timeAgo(n.createdAt)}</span>
                        {freshIds.has(n.id) && <span className="h-2 w-2 rounded-full bg-brand" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Empty state */}
            {!hasContent && (
              <div className="px-4 py-10 text-center">
                <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-raised">
                  <Bell className="h-5 w-5 text-ink-4" />
                </div>
                <p className="text-sm font-semibold text-ink-2">{t('notifications.empty')}</p>
                <p className="mt-1 text-xs text-ink-3">{t('notifications.emptyHint')}</p>
              </div>
            )}
          </div>

          {/* ── Footer ────────────────────────────────── */}
          <button
            type="button"
            onClick={() => { setOpen(false); router.push('/leads'); }}
            className="flex w-full items-center justify-center gap-1.5 border-t border-ink/[0.06] px-4 py-3 text-[12px] font-semibold text-brand transition-colors hover:bg-brand/5"
          >
            {t('notifications.viewAll')}
            <ChevronRight className={cn('h-3.5 w-3.5', isAr && 'rotate-180')} />
          </button>
        </div>,
        document.body,
      )}
    </div>
  );
}
