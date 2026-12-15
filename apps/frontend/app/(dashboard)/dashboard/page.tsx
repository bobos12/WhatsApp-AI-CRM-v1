'use client';

import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react';
import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { useLiveStats } from '@/hooks/useLiveStats';
import { useLeadAlerts } from '@/hooks/useLeadAlerts';
import { useStatsStore, type StatsSection } from '@/stores/stats-store';
import { useTheme } from '@/components/providers/ThemeProvider';
import { usePhone } from '@/components/neon/NeonShell';
import { Icon, LogoTile, BRAND, initialsOf } from '@/components/neon/primitives';
import { navBadge } from '@/components/layout/Sidebar';
import { useKpis, KpiCards, KpiStrip } from '@/components/dashboard/KpiCards';
import LiveStrip from '@/components/dashboard/LiveStrip';
import MessagesChart, { MobileChart } from '@/components/dashboard/MessagesChart';
import HotLeads, { HotCard } from '@/components/dashboard/HotLeads';
import WaitingTable, { WaitingList } from '@/components/dashboard/Waiting';
import RecentTable from '@/components/dashboard/Recent';
import WhatsAppBilling, { useBillingPanels } from '@/components/dashboard/WhatsAppBilling';
import CampaignsLive from '@/components/dashboard/CampaignsLive';
import { TeamTable, PipelineCard } from '@/components/dashboard/Team';
import { isManager } from '@/lib/roles';
import { QuickLinks, BroadcastCard, TemplatesCard } from '@/components/dashboard/MobileCards';
import NotificationBell from '@/components/notifications/NotificationBell';
import PullToRefresh from '@/components/ui/PullToRefresh';
import { CHIP } from '@/components/dashboard/shared';
import {
  useOpenConversations, useRecentConversations, waitingRows, useHotLeads, useLiveTicker,
  useTemplates, useAudience, useCountUp, refreshDashboard,
} from '@/components/dashboard/data';

const SECTIONS: StatsSection[] = ['overview', 'series', 'agents', 'pipeline'];

// The charts only change with the series, not with the count-up or the clock.
const Chart = memo(MessagesChart);
const PhoneChart = memo(MobileChart);

/** Wall clock for wait times and the greeting, every 30s; 0 until mounted. */
function useNow() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);
  return now;
}

/** "updated N s ago", back to 0 whenever the numbers refresh. */
function Updated() {
  const { t } = useTranslation('dashboard');
  const overview = useStatsStore((s) => s.overview);
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const id = setInterval(() => setN((x) => x + 1), 1000);
    return () => clearInterval(id);
  }, [overview]);
  return (
    <>
      {t('neon.updatedPre')} <span className="neo-num" style={{ letterSpacing: 0 }}>{n}</span> {t('neon.updatedPost')}
    </>
  );
}

/**
 * Home. Desktop: the greeting, the live strip, four numbers, the week beside
 * the hot leads, then who is waiting. Phone: the same story stacked, with the
 * campaign and template shortcuts in between.
 */
export default function DashboardPage() {
  const { t } = useTranslation('dashboard');
  const { t: ts } = useTranslation('sidebar');
  const { data: session } = useSession();
  const phone = usePhone();
  const billing = useBillingPanels({ enabled: isManager((session?.user as { role?: string } | undefined)?.role) && phone === false });

  useLiveStats(SECTIONS);
  const overview = useStatsStore((s) => s.overview);
  const series = useStatsStore((s) => s.series);
  const agents = useStatsStore((s) => s.agents);
  const pipeline = useStatsStore((s) => s.pipeline);
  const error = useStatsStore((s) => s.error);
  const refresh = useStatsStore((s) => s.refresh);

  const open = useOpenConversations();
  const waiting = useMemo(() => waitingRows(open), [open]);
  const recent = useRecentConversations();
  const leads = useHotLeads(3);
  const ticker = useLiveTicker(open, (type) => t(`neon.media.${type}`, { defaultValue: t('neon.media.media') }));
  const templates = useTemplates(phone === true);
  const audience = useAudience(phone === true);
  const { needsAttention } = useLeadAlerts();

  const reload = useReload();
  const now = useNow();
  const e = useCountUp(!!overview);
  const weekTotal = (series ?? []).reduce((n, p) => n + p.incoming + p.outgoing, 0);
  const k = useKpis(overview, e, weekTotal);

  if (phone === null) return null;

  const user = session?.user as { name?: string | null; email?: string | null; role?: string } | undefined;
  const manager = isManager(user?.role);
  const fullName = user?.name || user?.email || '';
  const firstName = (user?.name || '').split(/\s+/)[0];
  const unanswered = overview?.unansweredConversations ?? 0;
  const avgScore = leads?.avg ?? 0;

  const errorPill = error && !overview && (
    <div role="alert" style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 12, height: 40, paddingInlineStart: 16, paddingInlineEnd: 4, borderRadius: 999, background: CHIP.R[0], color: CHIP.R[1], fontSize: 13 }}>
      {t('neon.error')}
      <button
        type="button"
        onClick={() => void refresh(SECTIONS, { force: true })}
        className="neo-pill"
        style={{ height: 32, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}
      >
        {t('neon.retry')}
      </button>
    </div>
  );

  if (phone) {
    return (
      <div
        style={{
          position: 'relative', zIndex: 1, lineHeight: 'normal', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', gap: 14,
          padding: 'calc(max(var(--chrome-h, 0px), env(safe-area-inset-top)) + 20px) 16px calc(var(--bottom-nav-space) + 16px)',
        }}
      >
        <PullToRefresh busy={reload.busy} onRefresh={reload.run} label={t('neon.refresh')} />
        <header className="neo-rise" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <LogoTile tile={42} glyph={32} radius={13} label={ts('neon.logoLabel', { brand: BRAND })} />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
            <h1 style={{ margin: 0, fontSize: 24, fontWeight: 400 }}>{t('neon.title')}</h1>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
              <span className="neo-live" style={{ width: 6, height: 6, borderRadius: '50%', background: '#3DF5A6', color: 'var(--accT)' }} />
              <span><Updated /></span>
            </span>
          </div>
          <NotificationBell placement="neonBar" />
          <ThemeButton label={ts('neon.toggleTheme')} />
          <Link
            href="/broadcasts/new"
            aria-label={t('neon.newCampaign')}
            title={t('neon.newCampaign')}
            style={{ flex: 'none', width: 44, height: 44, borderRadius: '50%', background: '#3DF5A6', color: '#062417', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 24px rgba(61,245,166,.45)' }}
          >
            <Icon name="add" size={22} fv="'wght' 600" />
          </Link>
        </header>

        {errorPill}
        <KpiStrip kpis={[k.open, k.hot, k.today, k.contacts]} />
        <QuickLinks leadsBadge={navBadge(needsAttention)} />
        <HotCard count={k.hot.value} top={avgScore} leads={leads?.top ?? null} />
        <PhoneChart week={series} />
        <BroadcastCard audience={audience} />
        <TemplatesCard templates={templates} />
        <WaitingList rows={open === null ? null : waiting} now={now} count={overview ? unanswered : waiting.length} />
        {manager && <WhatsAppBilling />}
        <PipelineCard stats={pipeline} phone />
        <TeamTable agents={agents} manager={manager} phone />
      </div>
    );
  }

  const hour = now ? new Date(now).getHours() : null;
  const greeting = hour === null ? '' : t(hour < 12 ? 'neon.morning' : 'neon.evening', { name: firstName }).replace(/[\s,،]+$/, '');
  const status = overview ? (unanswered > 0 ? t('neon.waiting', { count: unanswered }) : t('neon.allGood')) : '';

  return (
    <div style={{ position: 'relative', zIndex: 1, lineHeight: 'normal', minWidth: 0, boxSizing: 'border-box', padding: '10px 8px 32px', display: 'flex', flexDirection: 'column', gap: 18 }}>
      <header className="neo-rise" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h1 style={{ margin: 0, fontSize: 30, fontWeight: 400, letterSpacing: '-.01em' }}>{t('neon.title')}</h1>
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>
            {[greeting, status].filter(Boolean).join(' — ')}
            {(greeting || status) && ' · '}
            <Updated />
          </span>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <RefreshButton size={42} {...reload} />
          <Link href="/contacts?import=1" className="neo-pill" style={{ ...PILL, padding: '0 16px', border: '1px solid var(--line2)', background: 'transparent', color: 'var(--text)' }}>
            {t('neon.importContacts')}
          </Link>
          <Link href="/broadcasts/new" className="neo-pill" style={{ ...PILL, padding: '0 18px', background: '#3DF5A6', color: '#062417', fontWeight: 600 }}>
            <Icon name="add" size={22} fv="'wght' 600" />
            {t('neon.newCampaign')}
          </Link>
          {fullName && (
            <Link
              href="/settings"
              title={t('neon.account')}
              className="neo-pill"
              style={{ ...PILL, gap: 8, paddingInlineStart: 6, paddingInlineEnd: 14, border: '1px solid var(--line2)', color: 'var(--text)' }}
            >
              <span style={{ width: 30, height: 30, borderRadius: '50%', background: 'var(--accBg)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'var(--neo-font-num), sans-serif', fontSize: 11, fontWeight: 600 }}>
                {initialsOf(fullName)}
              </span>
              <bdi>{fullName}</bdi>
            </Link>
          )}
        </div>
      </header>

      {errorPill}
      <LiveStrip items={ticker} />
      <KpiCards kpis={[k.open, k.today, k.hot, k.contacts]} />
      <section style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
        <Chart week={series} />
        <HotLeads count={k.hot.value} leads={leads?.top ?? null} avg={avgScore} />
      </section>
      <WaitingTable rows={open === null ? null : waiting} now={now} />
      {billing ? (
        <>
          <section style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 14 }}>
            <RecentTable rows={recent} now={now} style={{ flex: '1 1 400px', minWidth: 0 }} />
            {billing.fees}
          </section>
          <section style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 14 }}>
            {billing.health}
            <CampaignsLive />
            <PipelineCard stats={pipeline} />
          </section>
          <TeamTable agents={agents} manager={manager} />
        </>
      ) : (
        <>
          <RecentTable rows={recent} now={now} />
          <section style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <TeamTable agents={agents} manager={manager} />
            <PipelineCard stats={pipeline} />
          </section>
        </>
      )}
    </div>
  );
}

const PILL: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', gap: 8, height: 42, boxSizing: 'border-box', borderRadius: 999,
  fontSize: 13, textDecoration: 'none', whiteSpace: 'nowrap',
};

function ThemeButton({ label }: { label: string }) {
  const { theme, toggle } = useTheme();
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={label}
      title={label}
      className="neo-thm"
      style={{ flex: 'none', width: 44, height: 44, borderRadius: '50%', border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
    >
      <Icon name={theme === 'light' ? 'dark_mode' : 'light_mode'} size={22} fv="'FILL' 1" />
    </button>
  );
}

/** Reloads every number and list on the page. */
function useReload() {
  const refresh = useStatsStore((s) => s.refresh);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    if (busy) return;
    setBusy(true);
    refreshDashboard();
    try {
      await Promise.all([refresh(SECTIONS, { force: true }), new Promise((r) => setTimeout(r, 700))]);
    } finally {
      setBusy(false);
    }
  };
  return { busy, run };
}

/** Desktop only; a phone pulls the page down instead. */
function RefreshButton({ size, busy, run }: { size: number; busy: boolean; run: () => Promise<void> }) {
  const { t } = useTranslation('dashboard');
  return (
    <button
      type="button"
      onClick={() => void run()}
      aria-label={t('neon.refresh')}
      title={t('neon.refresh')}
      aria-busy={busy}
      className="neo-thm"
      style={{ flex: 'none', width: size, height: size, borderRadius: '50%', border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
    >
      <Icon name="refresh" size={21} fv="'wght' 500" style={busy ? { animation: 'neo-spin .8s linear infinite' } : undefined} />
    </button>
  );
}
