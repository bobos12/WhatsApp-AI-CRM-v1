'use client';

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { formatAgo } from '@/lib/format';
import { useSocket } from '@/hooks/useSocket';
import { useNotificationStore, type AppNotification, type NotificationType } from '@/hooks/useNotifications';
import { leadHref, type HotLead } from '@/components/dashboard/data';
import { nameOf } from '@/components/dashboard/HotLeads';
import { Avatar, FilterChips, RoundButton } from '@/components/pages';
import { Icon, TINT, fmt, type Tint } from '@/components/neon/primitives';

type Tab = 'all' | 'messages' | 'alerts' | 'hot';

const MAX_LEADS = 10;
const FV = "'FILL' 0, 'wght' 400";

const ALERT: Record<NotificationType, [icon: string, tint: Tint]> = {
  MESSAGE: ['chat', 'g'],
  ASSIGNMENT: ['person_add', 't'],
  MENTION: ['alternate_email', 'b'],
  NOTE: ['article', 'b'],
  TASK_DUE: ['event_busy', 'y'],
  REMINDER: ['schedule', 'b'],
  TEST: ['notifications', 'b'],
  BUYING_INTENT: ['shopping_cart', 'g'],
  NEEDS_ATTENTION: ['priority_high', 'y'],
  STATUS_UPGRADE: ['trending_up', 'p'],
};

const ROW: CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 12, width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 16, border: 0,
  font: 'inherit', color: 'var(--text)', textAlign: 'start', textDecoration: 'none', cursor: 'pointer',
};
const ELLIPSIS: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

const isMessage = (n: AppNotification) => n.type === 'MESSAGE';

const isPhone = (s: string) => /^\+?[\d\s()-]+$/.test(s);

/** Customer text in its own direction (so a long line is cut at its end), aligned with the interface. */
function Line({ text, isAr, clamp, style }: { text: string; isAr: boolean; clamp?: boolean; style: CSSProperties }) {
  return (
    <span dir={isPhone(text) ? 'ltr' : 'auto'} className={clamp ? 'neo-clamp2' : undefined} style={{ ...(clamp ? {} : { ...ELLIPSIS, display: 'block' }), minWidth: 0, textAlign: isAr ? 'right' : 'left', ...style }}>
      {text}
    </span>
  );
}

function Person({ name, seed }: { name: string; seed?: string }) {
  if (!isPhone(name)) return <Avatar name={name} size={40} seed={seed} />;
  return (
    <span style={{ flex: 'none', width: 40, height: 40, borderRadius: '50%', background: 'var(--card3)', color: 'var(--muted)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <Icon name="person" size={20} fv="'FILL' 1, 'wght' 500" />
    </span>
  );
}

/**
 * The inbox the bell opens. Notifications come first, newest on top and split
 * by day; hot leads have their own tab so they never push messages down.
 */
export default function NotificationPanel({ items, freshIds, refreshing, onRefresh, onOpen, onClose }: {
  items: AppNotification[];
  freshIds: Set<string>;
  refreshing: boolean;
  onRefresh: () => void;
  onOpen: (n: AppNotification) => void;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation('leads');
  const { t: tCommon } = useTranslation('common');
  const isAr = i18n.language.startsWith('ar');
  const loaded = useNotificationStore((s) => s.loaded);
  const loading = useNotificationStore((s) => s.loading);
  const [tab, setTab] = useState<Tab>('all');

  const [leads, setLeads] = useState<HotLead[] | null>(null);
  const loadLeads = useCallback(async () => {
    try {
      const data = await api.get('/api/leads?status=HOT,QUALIFIED');
      setLeads((Array.isArray(data) ? data : []).filter((l: HotLead) => l.contact).slice(0, MAX_LEADS));
    } catch { setLeads((prev) => prev ?? []); }
  }, []);
  useEffect(() => { void loadLeads(); }, [loadLeads]);
  useSocket('lead:updated', loadLeads);

  const fresh = items.filter((n) => freshIds.has(n.id));
  const freshMessages = fresh.filter(isMessage).length;
  const shown = tab === 'messages' ? items.filter(isMessage) : tab === 'alerts' ? items.filter((n) => !isMessage(n)) : items;

  const midnight = new Date().setHours(0, 0, 0, 0);
  const at = (n: AppNotification) => new Date(n.createdAt).getTime();
  const days = [
    { key: 'today', label: tCommon('time.today'), rows: shown.filter((n) => at(n) >= midnight) },
    { key: 'yesterday', label: tCommon('time.yesterday'), rows: shown.filter((n) => at(n) < midnight && at(n) >= midnight - 86_400_000) },
    { key: 'earlier', label: t('notifications.earlier'), rows: shown.filter((n) => at(n) < midnight - 86_400_000) },
  ].filter((d) => d.rows.length > 0);

  const footer = tab === 'hot'
    ? { href: '/leads', label: t('notifications.viewAll') }
    : { href: '/conversations', label: t('notifications.viewChats') };

  let body: ReactNode;
  if (tab === 'hot') {
    body = leads === null ? <Skeleton /> : leads.length === 0 ? <Empty icon="local_fire_department" title={t('notifications.emptyHot')} /> : (
      leads.map((l) => <LeadRow key={l.id} lead={l} isAr={isAr} onClick={onClose} />)
    );
  } else if (!loaded && loading) {
    body = <Skeleton />;
  } else if (shown.length === 0) {
    body = tab === 'messages'
      ? <Empty icon="chat" title={t('notifications.emptyMessages')} />
      : tab === 'alerts'
        ? <Empty icon="notifications" title={t('notifications.emptyAlerts')} />
        : <Empty icon="done_all" title={t('notifications.empty')} hint={t('notifications.emptyHint')} />;
  } else {
    body = days.map((d) => (
      <section key={d.key} aria-label={d.label}>
        <h3 style={{ margin: 0, padding: '12px 12px 6px', fontSize: 12, fontWeight: 500, color: 'var(--dim)' }}>{d.label}</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          {d.rows.map((n) => <NotificationRow key={n.id} n={n} isAr={isAr} fresh={freshIds.has(n.id)} onClick={() => onOpen(n)} />)}
        </div>
      </section>
    ));
  }

  return (
    <>
      <header style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '16px 16px 12px 16px', paddingInlineStart: 20 }}>
        <h2 style={{ margin: 0, flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, fontSize: 18, fontWeight: 500 }}>
          {t('notifications.title')}
          {fresh.length > 0 && (
            <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 10px', borderRadius: 999, background: 'rgba(61,245,166,.12)', color: 'var(--accT)' }}>
              {t('notifications.newCount', { count: fresh.length })}
            </span>
          )}
        </h2>
        <RoundButton icon="refresh" label={tCommon('actions.refresh')} onClick={() => { onRefresh(); void loadLeads(); }} disabled={refreshing} spin={refreshing} size={36} />
        <RoundButton icon="close" label={tCommon('actions.close')} onClick={onClose} size={36} />
      </header>

      <div style={{ padding: '0 16px 12px', borderBottom: '1px solid var(--line)' }}>
        <FilterChips
          value={tab}
          onChange={(k) => setTab(k as Tab)}
          items={[
            { key: 'all', label: t('notifications.tabs.all') },
            { key: 'messages', label: t('notifications.tabs.messages'), count: freshMessages || null },
            { key: 'alerts', label: t('notifications.tabs.alerts'), count: fresh.length - freshMessages || null },
            { key: 'hot', label: t('notifications.tabs.hot') },
          ]}
        />
      </div>

      {/* Keyed by tab, so each one starts at its top. */}
      <div key={tab} className="neo-fade" style={{ flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overscrollBehavior: 'contain', padding: 8, scrollbarWidth: 'thin', scrollbarColor: 'var(--card3) transparent' }}>
        {body}
      </div>

      <Link
        href={footer.href}
        onClick={onClose}
        className="neo-nav"
        style={{ flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4, minHeight: 48, borderTop: '1px solid var(--line)', fontSize: 13, fontWeight: 500, color: 'var(--accT)', textDecoration: 'none' }}
      >
        {footer.label}
        <Icon name={isAr ? 'chevron_left' : 'chevron_right'} size={18} fv={FV} />
      </Link>
    </>
  );
}

function NotificationRow({ n, isAr, fresh, onClick }: { n: AppNotification; isAr: boolean; fresh: boolean; onClick: () => void }) {
  const pick = (p: { en: string; ar: string } | null) => (p ? (isAr ? p.ar || p.en : p.en || p.ar) : '');
  const title = pick(n.title);
  const body = pick(n.body);
  const message = isMessage(n);
  const count = n.groupCount ?? 1;
  const [icon, tint] = ALERT[n.type] ?? ALERT.TEST;
  return (
    <button type="button" onClick={onClick} className="neo-nav" style={{ ...ROW, alignItems: 'flex-start', ...(fresh && { background: 'rgba(61,245,166,.05)' }) }}>
      {message ? <Person name={title} seed={n.contactId ?? title} /> : (
        <span style={{ flex: 'none', width: 40, height: 40, borderRadius: 14, background: TINT[tint][0], color: TINT[tint][1], display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name={icon} size={20} fv="'FILL' 1, 'wght' 500" />
        </span>
      )}
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ display: 'flex', alignItems: 'baseline', gap: 10 }}>
          <Line text={title} isAr={isAr} style={{ flex: 1, fontSize: 13.5, fontWeight: fresh ? 600 : 500 }} />
          <span style={{ flex: 'none', fontSize: 11, color: fresh ? 'var(--accT)' : 'var(--dim)' }}>{formatAgo(n.createdAt)}</span>
        </span>
        {(body || (message && count > 1)) && (
          <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Line text={body} isAr={isAr} clamp={!message} style={{ flex: 1, fontSize: 12, lineHeight: 1.6, color: 'var(--muted)' }} />
            {message && count > 1 && (
              <span className="neo-num" style={{ flex: 'none', minWidth: 18, height: 18, padding: '0 5px', boxSizing: 'border-box', borderRadius: 999, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 600, letterSpacing: 0, background: fresh ? '#3DF5A6' : 'var(--card3)', color: fresh ? '#062417' : 'var(--muted)' }}>{fmt(count)}</span>
            )}
          </span>
        )}
      </span>
    </button>
  );
}

function LeadRow({ lead, isAr, onClick }: { lead: HotLead; isAr: boolean; onClick: () => void }) {
  const { t } = useTranslation('leads');
  const name = nameOf(lead);
  const note = (isAr ? lead.summaryAr || lead.summaryEn : lead.summaryEn || lead.summaryAr) || t(`status.${lead.status}`);
  return (
    <Link href={leadHref(lead)} onClick={onClick} className="neo-nav" style={ROW}>
      <Person name={name} seed={lead.contact?.id} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <Line text={name} isAr={isAr} style={{ fontSize: 13.5, fontWeight: 500 }} />
        <Line text={note} isAr={isAr} style={{ fontSize: 12, lineHeight: 1.6, color: 'var(--muted)' }} />
      </span>
      <span className="neo-num" style={{ flex: 'none', fontSize: 13, fontWeight: 600, letterSpacing: 0, color: 'var(--accT)' }}>{Math.round(lead.score)}</span>
    </Link>
  );
}

function Empty({ icon, title, hint }: { icon: string; title: string; hint?: string }) {
  return (
    <div style={{ height: '100%', minHeight: 200, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '0 32px', textAlign: 'center' }}>
      <span style={{ width: 48, height: 48, marginBottom: 6, borderRadius: '50%', background: 'var(--accBg)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={22} fv={FV} />
      </span>
      <span style={{ fontSize: 14, fontWeight: 500 }}>{title}</span>
      {hint && <span style={{ fontSize: 12, lineHeight: 1.7, color: 'var(--muted)' }}>{hint}</span>}
    </div>
  );
}

function Skeleton() {
  return (
    <div aria-hidden="true">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} style={{ ...ROW, cursor: 'default' }}>
          <span className="skeleton" style={{ flex: 'none', width: 40, height: 40, borderRadius: '50%' }} />
          <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span className="skeleton" style={{ width: '40%', height: 10, borderRadius: 6 }} />
            <span className="skeleton" style={{ width: '70%', height: 8, borderRadius: 6 }} />
          </span>
        </div>
      ))}
    </div>
  );
}
