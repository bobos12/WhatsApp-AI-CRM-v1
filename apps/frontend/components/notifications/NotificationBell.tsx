'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { Bell } from 'lucide-react';
import { cn } from '@/lib/utils';
import { notificationHref, useNotifications, useNotificationStore, type AppNotification } from '@/hooks/useNotifications';
import NotificationPanel from './NotificationPanel';
import { OPEN_INBOX_EVENT } from '@/components/providers/NotificationProvider';
import { useOverlay, useOutsidePress } from '@/lib/overlay';

const PANEL_H = 620;
const SURFACE: CSSProperties = {
  display: 'flex', flexDirection: 'column', overflow: 'hidden', boxSizing: 'border-box', lineHeight: 'normal', color: 'var(--text)',
  background: 'var(--card2)', border: '1px solid var(--line2)', boxShadow: '0 24px 56px -20px rgba(0,0,0,.45)',
};

/**
 * `neon`: the sidebar header (a 38px glass circle with a green dot for unread);
 * the panel opens beside the sidebar. `bar` (the phone app bar) and `neonBar`
 * (the phone dashboard's own header) open it as a bottom sheet.
 */
export default function NotificationBell({ placement = 'bar' }: { placement?: 'bar' | 'neon' | 'neonBar' }) {
  const router = useRouter();
  const { t, i18n } = useTranslation('leads');
  const { t: tCommon } = useTranslation('common');
  const isAr = i18n.language.startsWith('ar');
  const { items, unread, markRead } = useNotifications();

  const [open, setOpen]           = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const onPhoneHome = placement === 'neonBar';
  const sheet = placement !== 'neon';
  // Beside the sidebar, level with the bell.
  const [anchor, setAnchor] = useState<{ top: number; side: number } | null>(null);
  useEffect(() => {
    if (!open || sheet || !ref.current) { setAnchor(null); return; }
    const r = ref.current.getBoundingClientRect();
    const edge = ref.current.closest('aside')?.getBoundingClientRect() ?? r;
    const top = Math.max(16, Math.min(edge.top, window.innerHeight - PANEL_H - 16));
    setAnchor({ top, side: isAr ? window.innerWidth - edge.left + 12 : edge.right + 12 });
  }, [open, sheet, isAr]);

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

  // One overlay stack app-wide: Escape closes only the top-most thing open.
  useOverlay(open, () => setOpen(false), { lockScroll: sheet });
  useOutsidePress(open && !sheet, [ref, panelRef], () => setOpen(false));

  // Refresh reloads what the panel shows. It used to fire a fresh alert for
  // every unhandled lead, which cascaded banner after banner across the screen.
  const refreshPanel = async () => {
    setRefreshing(true);
    try {
      await useNotificationStore.getState().refetch();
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

  const handleNotifClick = (n: AppNotification) => {
    if (!n.isRead) void markRead(n.id);
    setOpen(false);
    router.push(notificationHref(n));
  };

  const panel = (
    <NotificationPanel items={items} freshIds={freshIds} refreshing={refreshing} onRefresh={refreshPanel} onOpen={handleNotifClick} onClose={() => setOpen(false)} />
  );
  // Into the shell, not <body>: the theme's colour variables live on .neo-shell.
  const host = typeof document !== 'undefined' ? document.querySelector('.neo-shell') : null;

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
          'press-icon relative flex h-10 w-10 items-center justify-center rounded-full outline-none transition-colors duration-fast focus-visible:ring-2 focus-visible:ring-brand/40',
          open ? 'bg-ink/[0.07] text-ink' : 'text-ink-2 active:bg-ink/[0.06]',
        )}
      >
        <Bell className="h-[19px] w-[19px]" aria-hidden="true" />
        {unread > 0 && (
          <span className="absolute end-0.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-bold tabular-nums text-white ring-2 ring-canvas">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      )}

      {/* ── Panel ─────────────────────────────────────── */}
      {open && host && (sheet ? createPortal(
        <div role="dialog" aria-modal="true" aria-label={t('notifications.title')} style={{ position: 'fixed', inset: 0, zIndex: 60 }}>
          <button type="button" onClick={() => setOpen(false)} aria-label={tCommon('actions.close')} className="neo-fade" style={{ position: 'absolute', inset: 0, border: 0, background: 'rgba(0,0,0,.6)' }} />
          <div
            className="neo-sheetup"
            style={{ ...SURFACE, position: 'absolute', insetInline: 0, bottom: 0, top: 'max(calc(env(safe-area-inset-top) + 12px), 9dvh)', borderRadius: '26px 26px 0 0', paddingBottom: 'env(safe-area-inset-bottom)' }}
          >
            {panel}
          </div>
        </div>,
        host,
      ) : anchor && createPortal(
        <div
          ref={panelRef}
          role="dialog"
          aria-label={t('notifications.title')}
          className="menu-enter [--menu-origin:left_top] rtl:[--menu-origin:right_top]"
          style={{ ...SURFACE, position: 'fixed', zIndex: 60, top: anchor.top, [isAr ? 'right' : 'left']: anchor.side, width: 400, maxWidth: 'calc(100vw - 120px)', height: PANEL_H, maxHeight: 'calc(100dvh - 32px)', borderRadius: 26, transformOrigin: 'var(--menu-origin)' }}
        >
          {panel}
        </div>,
        host,
      ))}
    </div>
  );
}
