'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../../../lib/api';
import { useSocket } from '../../../hooks/useSocket';
import { useToast } from '../../../hooks/useToast';
import { useLiveData } from '../../../hooks/useLiveData';
import { useRemembered } from '@/hooks/useRemembered';
import { classifyError } from '../../../lib/friendly-error';
import { formatSchedule } from '../../../lib/schedule';
import { downloadCsv } from '../../../lib/exportCsv';
import {
  ALL_STATUSES, EDITABLE_STATUSES, useCountdownLabel, type BroadcastSummary as Broadcast,
} from '../../../components/broadcasts/shared';
import ConfirmRiskDialog from '../../../components/broadcasts/ConfirmRiskDialog';
import { Modal, ModalHeader, ModalFooter } from '../../../components/ui/modal';
import { Glass } from '../../../components/neon/glass';
import { Icon, fmt } from '../../../components/neon/primitives';
import { usePhone } from '../../../components/neon/NeonShell';
import {
  PageFrame, PageHeader, PillButton, RoundButton, StatCards, Panel, SegmentedTabs, SearchField, FilterButton,
  DensityToggle, useDensity, SortHeader, DateCell, BulkBar, BulkConfirm, Pager, Empty, RowMenu, useSelection, SelectAll,
  StatusChip, type SortDir, type MenuItem,
} from '../../../components/pages';

type SortKey = 'name' | 'recipientCount' | 'progress' | 'createdAt';
type Seg = 'all' | 'sent' | 'scheduled' | 'drafts';

const SEG_STATUSES: Record<Seg, string[] | null> = {
  all: null,
  sent: ['SENT', 'SENDING', 'PAUSED', 'COMPLETED', 'RUNNING'],
  scheduled: ['SCHEDULED'],
  drafts: ['DRAFT'],
};

// Status chips: green for done or going, amber for waiting, neutral otherwise.
// Never red: the client can't act on delivery failures, so they aren't shown.
const STATUS_TONE: Record<string, { bg: string; fg: string; icon: string }> = {
  SENT:      { bg: 'rgba(61,245,166,.12)', fg: 'var(--accT)', icon: 'check_circle' },
  COMPLETED: { bg: 'rgba(61,245,166,.12)', fg: 'var(--accT)', icon: 'check_circle' },
  SENDING:   { bg: 'rgba(61,245,166,.12)', fg: 'var(--accT)', icon: 'send' },
  RUNNING:   { bg: 'rgba(61,245,166,.12)', fg: 'var(--accT)', icon: 'send' },
  SCHEDULED: { bg: 'rgba(255,181,71,.12)', fg: 'var(--ambT)', icon: 'schedule' },
  PAUSED:    { bg: 'rgba(255,181,71,.12)', fg: 'var(--ambT)', icon: 'pause' },
  DRAFT:     { bg: 'var(--card2)', fg: 'var(--muted)', icon: 'edit' },
};
const NEUTRAL = { bg: 'var(--card2)', fg: 'var(--muted)', icon: 'block' };

const progressOf = (b: Broadcast) => (b.recipientCount ? b.totalSent / b.recipientCount : 0);

function WhenCell({ b, now }: { b: Broadcast; now: number }) {
  const scheduled = b.status === 'SCHEDULED' && b.scheduledAtLocal;
  const countdown = useCountdownLabel(scheduled ? b.scheduledAt : null, now);
  if (!scheduled) return <DateCell iso={b.createdAt} />;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }} title={`${b.scheduledAtLocal} · ${b.timezone}`}>
      <span style={{ fontSize: 13, color: 'var(--ambT)', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <Icon name="schedule" size={14} fv="'FILL' 0, 'wght' 400" />{formatSchedule(b.scheduledAtLocal, b.timezone)}
      </span>
      {countdown && <span style={{ fontSize: 11, color: 'var(--dim)' }}>{countdown.label}</span>}
    </div>
  );
}

function Delivery({ b }: { b: Broadcast }) {
  const { t } = useTranslation('broadcasts');
  const total = b.recipientCount || 0;
  if (!total) return <span style={{ color: 'var(--dim)' }}>—</span>;
  if (b.status === 'DRAFT' || b.status === 'SCHEDULED') {
    return <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('delivery.queued', { count: total })}</span>;
  }
  const pct = Math.min(100, Math.round((b.totalSent / total) * 100));
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 190 }}>
      <div role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={b.totalSent} style={{ flex: 1, height: 6, borderRadius: 6, background: 'var(--card3)', overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pct}%`, borderRadius: 6, background: '#3DF5A6', transition: 'width .6s cubic-bezier(.16,1,.3,1)' }} />
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: 64 }}>
        <span className="neo-num" style={{ fontSize: 13, fontWeight: 600, letterSpacing: 0 }}>{pct}%</span>
        <span className="neo-num" style={{ fontSize: 11, color: 'var(--dim)', letterSpacing: 0 }}>{t('neon.ofAudience', { sent: fmt(b.totalSent), total: fmt(total) })}</span>
      </div>
    </div>
  );
}

interface DailyUsage { limit: number | null; used: number; remaining: number | null; scheduledSoon: number }

const GA = 150, GS = 240; // speedometer arc: starts bottom-left, sweeps 240° clockwise
const gp = (deg: number, r: number) => {
  const a = (deg * Math.PI) / 180;
  return `${(60 + r * Math.cos(a)).toFixed(2)} ${(60 + r * Math.sin(a)).toFixed(2)}`;
};
const ARC = `M ${gp(GA, 46)} A 46 46 0 1 1 ${gp(GA + GS, 46)}`;

/** Phone: the daily limit as a small speedometer whose needle sweeps to today's usage. */
function LimitGauge({ limit, used, remaining, scheduledSoon, excess }: { limit: number; used: number; remaining: number; scheduledSoon: number; excess: number }) {
  const { t } = useTranslation('broadcasts');
  const target = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const soon = limit > 0 ? Math.min(100 - target, (Math.min(scheduledSoon, remaining) / limit) * 100) : 0;
  // Mount at zero, then sweep: the needle settles like a car's at ignition.
  const [pct, setPct] = useState(0);
  useEffect(() => { const id = requestAnimationFrame(() => setPct(target)); return () => cancelAnimationFrame(id); }, [target]);
  const tone = target >= 90 ? '#FF7A66' : target >= 70 ? '#FFB547' : '#3DF5A6';
  const ease = 'cubic-bezier(.34,1.45,.64,1)';
  return (
    <Glass
      as="section"
      glass="limit"
      className="neo-card neo-rise"
      style={{ position: 'relative', background: 'var(--card)', border: '1px solid var(--line)', animationDelay: '.2s', borderRadius: 22, padding: '14px 16px', display: 'flex', alignItems: 'center', gap: 14 }}
    >
      <svg role="meter" aria-label={t('dailyLimit.title')} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} viewBox="0 0 120 104" width={124} height={108} style={{ flex: 'none', overflow: 'visible' }}>
        <path d={ARC} fill="none" stroke="var(--card3)" strokeWidth={8} strokeLinecap="round" />
        {soon > 0 && (
          <path d={ARC} pathLength={100} fill="none" stroke="rgba(255,181,71,.75)" strokeWidth={8} strokeLinecap="round"
            strokeDasharray={`0 ${pct} ${soon} 200`} style={{ transition: `stroke-dasharray 1.2s ${ease}` }} />
        )}
        <path d={ARC} pathLength={100} fill="none" stroke={tone} strokeWidth={8} strokeLinecap="round"
          strokeDasharray={`${pct} 200`} style={{ transition: `stroke-dasharray 1.2s ${ease}, stroke .4s`, filter: `drop-shadow(0 0 6px ${tone}66)` }} />
        {Array.from({ length: 11 }, (_, i) => {
          const d = GA + (GS * i) / 10;
          const [x1, y1] = gp(d, 34).split(' '), [x2, y2] = gp(d, i % 5 === 0 ? 28 : 31).split(' ');
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke="var(--dim)" strokeWidth={i % 5 === 0 ? 1.6 : 1} strokeLinecap="round" opacity={0.7} />;
        })}
        <g style={{ transformOrigin: '60px 60px', transformBox: 'view-box', transform: `rotate(${GA + (GS * pct) / 100}deg)`, transition: `transform 1.2s ${ease}` }}>
          <path d="M 60 57.6 L 96 60 L 60 62.4 Z" fill="var(--text)" opacity={0.9} />
        </g>
        <circle cx={60} cy={60} r={5} fill="var(--card2)" stroke={tone} strokeWidth={2} />
        <text x={60} y={88} textAnchor="middle" className="neo-num" style={{ fill: 'var(--text)', fontSize: 16, fontWeight: 600, letterSpacing: 0 }}>{fmt(used)}</text>
        <text x={60} y={101} textAnchor="middle" style={{ fill: 'var(--muted)', fontSize: 9 }}>{t('dailyLimit.of')} {fmt(limit)}</text>
      </svg>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 14, fontWeight: 500 }}>
          <Icon name="speed" size={18} fv="'FILL' 0, 'wght' 400" />{t('dailyLimit.title')}
        </span>
        {[
          { c: tone, label: t('dailyLimit.used'), v: used },
          ...(scheduledSoon > 0 ? [{ c: '#FFB547', label: t('dailyLimit.scheduled'), v: scheduledSoon }] : []),
          { c: 'var(--card3)', label: t('dailyLimit.remaining'), v: remaining },
        ].map((r) => (
          <span key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: r.c, flex: 'none' }} />
            <span style={{ flex: 1, minWidth: 0 }}>{r.label}</span>
            <span className="neo-num" style={{ color: 'var(--text)', letterSpacing: 0 }}>{fmt(r.v)}</span>
          </span>
        ))}
        {excess > 0 && <span style={{ fontSize: 11, color: 'var(--ambT)' }}>{t('dailyLimit.over', { excess: fmt(excess) })}</span>}
      </div>
    </Glass>
  );
}

/** Meta's rolling-24h limit on new conversations, as a glass card. */
function DailyLimitCard({ refreshKey }: { refreshKey: unknown }) {
  const { t } = useTranslation('broadcasts');
  const [daily, setDaily] = useState<DailyUsage | null>(null);
  const phone = usePhone();
  useEffect(() => {
    api.get<{ daily?: DailyUsage }>('/api/broadcasts/health').then((h) => setDaily(h?.daily ?? null)).catch(() => {});
  }, [refreshKey]);
  if (!daily) return null;
  const { limit, used, scheduledSoon } = daily;
  const remaining = daily.remaining ?? 0;
  const excess = limit === null ? 0 : scheduledSoon - remaining;
  if (phone && limit !== null) return <LimitGauge limit={limit} used={used} remaining={remaining} scheduledSoon={scheduledSoon} excess={excess} />;
  return (
    <Glass
      as="section"
      glass="limit"
      className="neo-card neo-rise"
      style={{ position: 'relative', background: 'var(--card)', border: '1px solid var(--line)', animationDelay: '.2s', borderRadius: 22, padding: '18px 22px', display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 500 }}>
          <Icon name="speed" size={20} fv="'FILL' 0, 'wght' 400" />
          {t('dailyLimit.title')}
          {limit !== null && <span className="neo-num" style={{ fontSize: 13, color: 'var(--muted)', fontWeight: 400, letterSpacing: 0 }}>{fmt(used)} {t('dailyLimit.of')} {fmt(limit)}</span>}
        </span>
        {limit !== null && (
          <span style={{ display: 'flex', flexWrap: 'wrap', gap: 16, fontSize: 12, color: 'var(--muted)' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: '#3DF5A6' }} />{t('dailyLimit.used')} <span className="neo-num" style={{ letterSpacing: 0 }}>{fmt(used)}</span></span>
            {scheduledSoon > 0 && <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: '#FFB547' }} />{t('dailyLimit.scheduled')} <span className="neo-num" style={{ letterSpacing: 0 }}>{fmt(scheduledSoon)}</span></span>}
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--card3)' }} />{t('dailyLimit.remaining')} <span className="neo-num" style={{ letterSpacing: 0 }}>{fmt(remaining)}</span></span>
          </span>
        )}
      </div>
      {limit !== null && (
        <div role="meter" aria-valuemin={0} aria-valuemax={limit} aria-valuenow={used} style={{ height: 8, borderRadius: 8, background: 'var(--card3)', overflow: 'hidden', display: 'flex' }}>
          <div style={{ height: '100%', width: `${Math.min(100, (used / limit) * 100)}%`, background: '#3DF5A6', transition: 'width .6s' }} />
          {scheduledSoon > 0 && <div style={{ height: '100%', width: `${Math.min(100, (Math.min(scheduledSoon, remaining) / limit) * 100)}%`, background: 'rgba(255,181,71,.8)' }} />}
        </div>
      )}
      <span style={{ fontSize: 12, color: excess > 0 ? 'var(--ambT)' : 'var(--dim)' }}>
        {limit === null ? t('dailyLimit.unknown') : excess > 0 ? t('dailyLimit.over', { excess: fmt(excess) }) : t('dailyLimit.hint', { limit: fmt(limit) })}
      </span>
    </Glass>
  );
}

export default function BroadcastsPage() {
  const router = useRouter();
  const { t } = useTranslation('broadcasts');
  const { t: tc } = useTranslation('common');
  const { t: tErr } = useTranslation('errors');
  const { success, error: toastError } = useToast();
  const phone = usePhone();
  const explain = (err: unknown) => toastError(tErr(`friendly.${classifyError(err).code}.title`));

  const [broadcasts, setBroadcasts, first] = useRemembered<Broadcast[]>('broadcasts', []);
  const [loading, setLoading] = useState(first);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [riskConfirm, setRiskConfirm] = useState<{ id: string; reason: string | null } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<Broadcast | null>(null);

  const [seg, setSeg] = useState<Seg>('all');
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [filterStatus, setFilterStatus] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const [sortKey, setSortKey] = useState<SortKey>('createdAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [dense, setDense] = useDensity('campaigns');
  const sel = useSelection();
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);

  const fetchBroadcasts = useCallback(async () => {
    try {
      const data = await api.get('/api/broadcasts');
      setBroadcasts(Array.isArray(data) ? data : []);
    } catch {
      // Keep what is on screen; a live refresh that fails must not blank the list.
    } finally {
      setLoading(false);
    }
  }, [setBroadcasts]);
  useLiveData('broadcasts', fetchBroadcasts);
  useEffect(() => { fetchBroadcasts(); }, [fetchBroadcasts]);

  const onProgress = useCallback(({ broadcastId, sent, failed }: { broadcastId: string; sent: number; failed: number }) => {
    setBroadcasts((prev) => prev.map((b) => (b.id === broadcastId ? { ...b, totalSent: sent, totalFailed: failed, status: 'SENDING' } : b)));
  }, [setBroadcasts]);
  const onComplete = useCallback(({ broadcastId, sent, failed, status }: { broadcastId: string; sent: number; failed: number; status: string }) => {
    setBroadcasts((prev) => prev.map((b) => (b.id === broadcastId ? { ...b, totalSent: sent, totalFailed: failed, status } : b)));
  }, [setBroadcasts]);
  useSocket('broadcast:progress', onProgress);
  useSocket('broadcast:complete', onComplete);

  // One clock for every countdown; a minute is precise enough.
  const [now, setNow] = useState(() => Date.now());
  const hasScheduled = broadcasts.some((b) => b.status === 'SCHEDULED');
  useEffect(() => {
    if (!hasScheduled) return;
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, [hasScheduled]);

  // ─── Derived ──────────────────────────────────────────────────────────────

  const inSeg = (b: Broadcast, s: Seg) => !SEG_STATUSES[s] || SEG_STATUSES[s]!.includes(b.status);
  const segCount = (s: Seg) => broadcasts.filter((b) => inSeg(b, s)).length;

  const processed = useMemo(() => {
    const q = search.trim().toLowerCase();
    const data = broadcasts.filter((b) =>
      inSeg(b, seg)
      && (!q || b.name.toLowerCase().includes(q))
      && (!filterStatus || b.status === filterStatus)
      && (!dateFrom || new Date(b.createdAt) >= new Date(dateFrom))
      && (!dateTo || new Date(b.createdAt) <= new Date(dateTo + 'T23:59:59')));
    data.sort((a, b) => {
      const cmp = sortKey === 'name' ? a.name.localeCompare(b.name)
        : sortKey === 'recipientCount' ? a.recipientCount - b.recipientCount
        : sortKey === 'progress' ? progressOf(a) - progressOf(b)
        : new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return data;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [broadcasts, seg, search, filterStatus, dateFrom, dateTo, sortKey, sortDir]);

  const total = processed.length;
  const rows = useMemo(() => processed.slice((page - 1) * pageSize, page * pageSize), [processed, page, pageSize]);
  const rowIds = rows.map((b) => b.id);

  const totals = broadcasts.reduce(
    (acc, b) => {
      acc.sent += b.totalSent;
      if (b.status === 'SCHEDULED' || b.status === 'SENDING' || b.status === 'DRAFT') acc.inFlight += 1;
      return acc;
    },
    { sent: 0, inFlight: 0 },
  );

  const onSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(k); setSortDir(k === 'name' ? 'asc' : 'desc'); }
    setPage(1);
  };

  const filterCount = (filterStatus ? 1 : 0) + (dateFrom ? 1 : 0) + (dateTo ? 1 : 0);
  const clearFilters = () => { setFilterStatus(''); setDateFrom(''); setDateTo(''); setSearch(''); setSeg('all'); setPage(1); };

  // ─── Actions ──────────────────────────────────────────────────────────────

  const run = async (id: string, fn: () => Promise<unknown>, ok?: string) => {
    setBusyId(id);
    try {
      await fn();
      if (ok) success(ok);
      await fetchBroadcasts();
    } catch (err) {
      explain(err);
    } finally {
      setBusyId(null);
    }
  };

  /** 428 = critical risk: the server wants an explicit acknowledgement first. */
  const send = async (id: string, acknowledged = false) => {
    setBusyId(id);
    try {
      await api.post(`/api/broadcasts/${id}/send`, acknowledged ? { acknowledged: true } : {});
      setRiskConfirm(null);
      await fetchBroadcasts();
    } catch (err) {
      if ((err as { status?: number })?.status === 428) {
        setRiskConfirm({ id, reason: err instanceof Error ? err.message : null });
        return;
      }
      explain(err);
    } finally {
      setBusyId(null);
    }
  };

  const duplicate = async (id: string) => {
    setBusyId(id);
    try {
      const copy = await api.post<Broadcast>(`/api/broadcasts/${id}/duplicate`, {});
      setBroadcasts((prev) => [copy, ...prev]);
      success(t('toasts.duplicated'));
    } catch (err) {
      explain(err);
    } finally {
      setBusyId(null);
    }
  };

  const deleteOne = async (b: Broadcast) => {
    setConfirmDelete(null);
    const snapshot = broadcasts;
    setBroadcasts((prev) => prev.filter((x) => x.id !== b.id));
    sel.setIds((p) => { const n = new Set(p); n.delete(b.id); return n; });
    try {
      await api.delete(`/api/broadcasts/${b.id}`);
      success(t('neon.deleted'));
    } catch (err) {
      setBroadcasts(snapshot);
      explain(err);
    }
  };

  const deleteSelected = async () => {
    setBulkBusy(true);
    const ids = Array.from(sel.ids);
    await Promise.allSettled(ids.map((id) => api.delete(`/api/broadcasts/${id}`)));
    sel.clear();
    setBulkConfirm(false);
    setBulkBusy(false);
    success(t('neon.deleted'));
    fetchBroadcasts();
  };

  const duplicateSelected = async () => {
    setBulkBusy(true);
    const ids = Array.from(sel.ids);
    const results = await Promise.allSettled(ids.map((id) => api.post(`/api/broadcasts/${id}/duplicate`, {})));
    setBulkBusy(false);
    sel.clear();
    success(t('neon.duplicatedMany', { count: results.filter((r) => r.status === 'fulfilled').length }));
    fetchBroadcasts();
  };

  const exportReports = () => {
    const picked = broadcasts.filter((b) => sel.ids.has(b.id));
    downloadCsv(
      `campaigns-${new Date().toISOString().slice(0, 10)}.csv`,
      [t('neon.cols.name'), t('neon.cols.status'), t('neon.cols.audience'), t('neon.cols.sent'), t('neon.cols.date')],
      picked.map((b) => [b.name, t(`status.${b.status}`, { defaultValue: b.status }), String(b.recipientCount), String(b.totalSent), new Date(b.createdAt).toISOString().slice(0, 10)]),
    );
  };

  const menu = (b: Broadcast): MenuItem[] => [
    { icon: 'send', label: t('actions.sendNow'), onClick: () => send(b.id), hidden: b.status !== 'DRAFT' },
    { icon: 'pause', label: t('actions.pause'), onClick: () => run(b.id, () => api.post(`/api/broadcasts/${b.id}/pause`, {})), hidden: b.status !== 'SENDING' },
    { icon: 'play_arrow', label: t('actions.resume'), onClick: () => run(b.id, () => api.post(`/api/broadcasts/${b.id}/resume`, {})), hidden: b.status !== 'PAUSED' },
    { icon: 'event_busy', label: t('actions.unschedule'), onClick: () => run(b.id, () => api.post(`/api/broadcasts/${b.id}/unschedule`, {}), t('toasts.unscheduled')), hidden: b.status !== 'SCHEDULED' },
    { icon: 'edit', label: t('neon.edit'), href: `/broadcasts/${b.id}/edit`, hidden: !EDITABLE_STATUSES.includes(b.status) },
    { icon: 'delete', label: t('neon.delete'), onClick: () => setConfirmDelete(b), danger: true },
  ];

  const chip = (b: Broadcast) => {
    const tone = STATUS_TONE[b.status] ?? NEUTRAL;
    return <StatusChip icon={tone.icon} label={t(`status.${b.status}`, { defaultValue: b.status })} bg={tone.bg} fg={tone.fg} />;
  };

  const stats = [
    { label: t('stats.totalBroadcasts'), value: broadcasts.length, sub: t('stats.allCampaigns'), icon: 'campaign', color: 'var(--text)', ibg: 'var(--card2)' },
    { label: t('stats.messagesSent'), value: totals.sent, sub: t('stats.cumulativeDeliveries'), icon: 'done_all', color: 'var(--accT)', ibg: 'rgba(61,245,166,.12)' },
    ...(totals.inFlight > 0 ? [{ label: t('stats.inFlight'), value: totals.inFlight, sub: t('stats.inFlightSub'), icon: 'schedule_send', color: 'var(--text)', ibg: 'var(--card2)' }] : []),
  ];

  return (
    <PageFrame>
      <PageHeader
        title={t('title')}
        subtitle={phone ? undefined : t('subtitle')}
        actions={<PillButton icon="add" label={t('newBroadcast')} primary href="/broadcasts/new" />}
      />

      <StatCards items={stats} ready={!loading} />

      <DailyLimitCard refreshKey={broadcasts} />

      <Panel delay={0.3}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: phone ? 14 : '18px 20px' }}>
          <SegmentedTabs<Seg>
            value={seg}
            onChange={(v) => { setSeg(v); setPage(1); }}
            items={(['all', 'sent', 'scheduled', 'drafts'] as Seg[]).map((k) => ({ key: k, label: t(`neon.segs.${k}`), count: segCount(k) }))}
          />
          <SearchField value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t('searchPlaceholder')} />
          <FilterButton onClick={() => setShowFilters((f) => !f)} open={showFilters} active={showFilters || filterCount > 0} count={filterCount} />
          {!phone && <DensityToggle dense={dense} onChange={setDense} />}
        </div>

        <AnimatePresence initial={false}>
          {showFilters && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              style={{ overflow: 'hidden', borderTop: '1px solid var(--line)' }}
            >
              <div style={{ padding: phone ? 14 : '16px 20px', display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                  {t('neon.statusLabel')}
                  <select value={filterStatus} onChange={(e) => { setFilterStatus(e.target.value); setPage(1); }} className="field w-auto">
                    <option value="">{t('neon.allStatuses')}</option>
                    {ALL_STATUSES.map((s) => <option key={s} value={s}>{t(`status.${s}`)}</option>)}
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                  {t('createdFrom')}
                  <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="field w-auto" />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                  {t('createdTo')}
                  <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="field w-auto" />
                </label>
                {filterCount > 0 && <PillButton icon="close" label={t('clearFilters')} height={38} onClick={clearFilters} />}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {total === 0 ? (
          !loading && (
            <Empty
              icon="campaign"
              title={broadcasts.length === 0 ? t('noBroadcasts') : t('noResults')}
              action={broadcasts.length === 0
                ? <PillButton icon="add" label={t('newBroadcast')} primary height={38} href="/broadcasts/new" />
                : <PillButton icon="close" label={t('clearFilters')} height={38} onClick={clearFilters} />}
            />
          )
        ) : phone ? (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '1px solid var(--line)' }}>
            {rows.map((b) => (
              <li key={b.id} className="lrow" style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '12px 14px', borderBottom: '1px solid var(--line)' }}>
                <input type="checkbox" checked={sel.ids.has(b.id)} onChange={() => sel.toggle(b.id)} aria-label={tc('pages.select', { name: b.name })} style={{ marginTop: 3 }} />
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <Link href={`/broadcasts/${b.id}`} dir="auto" style={{ fontSize: 14, fontWeight: 500, color: 'var(--text)', textDecoration: 'none' }}>{b.name}</Link>
                    {chip(b)}
                  </div>
                  <Delivery b={b} />
                  <WhenCell b={b} now={now} />
                </div>
                <RowMenu items={[{ icon: 'visibility', label: t('neon.viewReport'), href: `/broadcasts/${b.id}` }, { icon: 'content_copy', label: t('neon.duplicateOne'), onClick: () => duplicate(b.id) }, ...menu(b)]} />
              </li>
            ))}
          </ul>
        ) : (
          <div className={`tw${dense ? ' dense' : ''}`}>
            <table className="t2">
              <thead>
                <tr>
                  <th scope="col" style={{ width: '5%' }}>
                    <SelectAll visible={rowIds} selected={sel.ids} onToggle={() => sel.toggleAll(rowIds)} label={tc('pages.selectAll')} />
                  </th>
                  <SortHeader k="name" label={t('table.campaign')} sortKey={sortKey} sortDir={sortDir} onSort={onSort} width="30%" />
                  <th scope="col" style={{ width: '10%' }}>{t('table.status')}</th>
                  <SortHeader k="recipientCount" label={t('table.audience')} sortKey={sortKey} sortDir={sortDir} onSort={onSort} width="9%" />
                  <SortHeader k="progress" label={t('table.delivery')} sortKey={sortKey} sortDir={sortDir} onSort={onSort} width="20%" />
                  <SortHeader k="createdAt" label={t('neon.date')} sortKey={sortKey} sortDir={sortDir} onSort={onSort} width="13%" />
                  <th scope="col" style={{ width: '13%' }}><span className="sr-only">{tc('pages.actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((b) => (
                  <tr key={b.id}>
                    <td><input type="checkbox" checked={sel.ids.has(b.id)} onChange={() => sel.toggle(b.id)} aria-label={tc('pages.select', { name: b.name })} /></td>
                    <th scope="row" style={{ fontWeight: 500, fontSize: 14, whiteSpace: 'normal', minWidth: 220 }}>
                      <Link href={`/broadcasts/${b.id}`} dir="auto" style={{ color: 'inherit', textDecoration: 'none' }}>{b.name}</Link>
                    </th>
                    <td>{chip(b)}</td>
                    <td><span className="neo-num" style={{ fontSize: 13, letterSpacing: 0 }}>{fmt(b.recipientCount)}</span></td>
                    <td><Delivery b={b} /></td>
                    <td><WhenCell b={b} now={now} /></td>
                    <td>
                      <span className="ra" style={{ display: 'inline-flex', gap: 6 }}>
                        <RoundButton icon="visibility" label={t('neon.viewReport')} onClick={() => router.push(`/broadcasts/${b.id}`)} />
                        <RoundButton icon="content_copy" label={t('neon.duplicateOne')} onClick={() => duplicate(b.id)} disabled={busyId === b.id} />
                        <RowMenu items={menu(b)} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <BulkBar
          count={sel.ids.size}
          label={t('neon.selected')}
          onClear={() => { sel.clear(); setBulkConfirm(false); }}
          confirm={bulkConfirm ? (
            <BulkConfirm question={t('neon.deleteQ', { count: sel.ids.size })} yes={t('neon.delete')} busy={bulkBusy} onYes={deleteSelected} onNo={() => setBulkConfirm(false)} />
          ) : undefined}
          actions={[
            { icon: 'content_copy', label: t('neon.duplicate'), onClick: duplicateSelected, busy: bulkBusy },
            { icon: 'download', label: t('neon.exportReports'), onClick: exportReports },
            { icon: 'delete', label: t('neon.delete'), onClick: () => setBulkConfirm(true), danger: true },
          ]}
        />

        {total > 0 && (
          <Pager page={page} pageSize={pageSize} total={total} onPage={setPage} onPageSize={(s) => { setPageSize(s); setPage(1); }} noun={t('neon.noun')} />
        )}
      </Panel>

      <Modal open={confirmDelete !== null} onClose={() => setConfirmDelete(null)} size="sm">
        <ModalHeader
          title={confirmDelete && ['SENDING', 'PAUSED'].includes(confirmDelete.status) ? t('deleteConfirm.liveTitle') : t('deleteConfirm.title')}
          description={t('deleteConfirm.message')}
          tone="danger"
        />
        <ModalFooter>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>{t('deleteConfirm.cancel')}</button>
          <button type="button" className="btn btn-danger" onClick={() => confirmDelete && deleteOne(confirmDelete)}>
            {confirmDelete && ['SENDING', 'PAUSED'].includes(confirmDelete.status) ? t('deleteConfirm.liveConfirm') : t('deleteConfirm.confirm')}
          </button>
        </ModalFooter>
      </Modal>

      <ConfirmRiskDialog
        open={riskConfirm !== null}
        reason={riskConfirm?.reason ?? null}
        busy={busyId === riskConfirm?.id}
        onConfirm={() => riskConfirm && send(riskConfirm.id, true)}
        onCancel={() => {
          const target = riskConfirm?.id;
          setRiskConfirm(null);
          if (target) router.push(`/broadcasts/${target}`);
        }}
      />
    </PageFrame>
  );
}
