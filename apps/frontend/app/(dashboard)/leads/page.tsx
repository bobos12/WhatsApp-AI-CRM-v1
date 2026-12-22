'use client';

import { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../../../lib/api';
import { useSocket } from '../../../hooks/useSocket';
import { useToast } from '../../../hooks/useToast';
import { useLiveData } from '../../../hooks/useLiveData';
import { downloadCsv } from '../../../lib/exportCsv';
import { peek, remember } from '@/lib/api-cache';
import { isManager } from '@/lib/roles';
import { Modal, ModalFooter, ModalHeader } from '@/components/ui/modal';
import { type Lead, type LeadStatus, type LeadStatusEvent, SignalChips, localizedText } from '../../../components/leads/lead-ui';
import { Icon } from '../../../components/neon/primitives';
import { usePhone } from '../../../components/neon/NeonShell';
import {
  PageFrame, PageHeader, PillButton, RoundButton, StatCards, Panel, SegmentedTabs, SearchField, Pager, Empty, Avatar, StatusChip, RowMenu,
  BulkBar, BulkConfirm, useSelection, SelectAll,
} from '../../../components/pages';
import { CAMPAIGN_RECIPIENTS_KEY } from '../../../components/pages/campaign-handoff';

// Tab views → underlying canonical statuses (reconciled 9-status set).
const TABS: Array<{ key: string; statuses: LeadStatus[] | null }> = [
  { key: 'all',       statuses: null },
  { key: 'newLeads',  statuses: ['NEW_LEAD'] },
  { key: 'hot',       statuses: ['HOT', 'QUALIFIED'] },
  { key: 'followUp',  statuses: ['WARM', 'COLD'] },
  { key: 'customers', statuses: ['CUSTOMER'] },
  { key: 'lost',      statuses: ['LOST', 'NOT_INTERESTED'] },
  { key: 'spam',      statuses: ['SPAM'] },
];
const PAGE = 25;
const ALL_STATUSES: LeadStatus[] = ['NEW_LEAD', 'QUALIFIED', 'HOT', 'WARM', 'COLD', 'CUSTOMER', 'LOST', 'NOT_INTERESTED', 'SPAM'];

type Stats = { total: number; statusCounts: Record<string, number>; needsAttention: number; buyingIntent: number; noHandoff: number };

const STATUS_TONE: Record<LeadStatus, { bg: string; fg: string; icon?: string }> = {
  HOT:            { bg: 'rgba(255,122,107,.12)', fg: 'var(--redT)', icon: 'local_fire_department' },
  QUALIFIED:      { bg: 'rgba(61,245,166,.12)', fg: 'var(--accT)', icon: 'verified' },
  CUSTOMER:       { bg: 'rgba(61,245,166,.12)', fg: 'var(--accT)', icon: 'check_circle' },
  WARM:           { bg: 'rgba(255,181,71,.12)', fg: 'var(--ambT)' },
  COLD:           { bg: 'var(--card2)', fg: 'var(--muted)' },
  NEW_LEAD:       { bg: 'rgba(200,255,138,.10)', fg: 'var(--limeT)' },
  LOST:           { bg: 'var(--card2)', fg: 'var(--muted)' },
  NOT_INTERESTED: { bg: 'var(--card2)', fg: 'var(--muted)' },
  SPAM:           { bg: 'var(--card2)', fg: 'var(--muted)' },
};

function timeAgo(iso: string | null, t: (k: string, o?: Record<string, unknown>) => string): string {
  if (!iso) return t('neverAnalyzed');
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (min < 1) return t('timeAgo.justNow');
  if (min < 60) return t('timeAgo.minutesAgo', { count: min });
  const h = Math.floor(min / 60);
  if (h < 24) return t('timeAgo.hoursAgo', { count: h });
  return t('timeAgo.daysAgo', { count: Math.floor(h / 24) });
}

export default function LeadsPage() {
  const router = useRouter();
  const { success, error: toastError } = useToast();
  const { t, i18n } = useTranslation('leads');
  const lang = i18n.language;

  const [leads, setLeads] = useState<Lead[]>(() => peek<Lead[]>('leads:all::') ?? []);
  const [stats, setStats] = useState<Stats | null>(() => peek<Stats>('leads:stats') ?? null);
  const [loading, setLoading] = useState(() => peek('leads:all::') === undefined);
  const [tab, setTab] = useState('all');
  // A stat card picked as a filter, on top of the tab.
  const [card, setCard] = useState<null | 'needsAttention' | 'buyingIntent' | 'noHandoff'>(null);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => { const id = setTimeout(() => setQuery(search.trim()), 300); return () => clearTimeout(id); }, [search]);
  const [page, setPage] = useState(1);
  const [analyzing, setAnalyzing] = useState<Set<string>>(new Set());
  const { data: session } = useSession();
  const canDelete = isManager((session?.user as { role?: string } | undefined)?.role);
  const [removal, setRemoval] = useState<{ lead: Lead; kind: 'lead' | 'customer' } | null>(null);
  const [removing, setRemoving] = useState(false);
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const sel = useSelection();
  const [bulkMode, setBulkMode] = useState<null | 'status' | 'remove' | 'delete'>(null);
  const [bulkBusy, setBulkBusy] = useState(false);

  // useToast/i18n return fresh fns each render, so they stay out of the deps.
  // Each tab and search asks the server: filtering a capped list in the
  // browser left tabs empty when their leads weren't among the loaded ones.
  const fetchAll = useCallback(async () => {
    const statuses = TABS.find((x) => x.key === tab)?.statuses;
    const params = new URLSearchParams({ limit: '1000' });
    if (statuses) params.set('status', statuses.join(','));
    if (query) params.set('search', query);
    if (card) params.set(card, 'true');
    const key = `leads:${tab}:${query}:${card ?? ''}`;
    try {
      const [leadData, statData] = await Promise.all([api.get(`/api/leads?${params}`), api.get('/api/leads/stats')]);
      const list = Array.isArray(leadData) ? leadData : [];
      setLeads(list);
      setStats(statData ?? null);
      remember(key, list);
      if (statData) remember('leads:stats', statData);
    } catch (err) {
      toastError(err instanceof Error ? err.message : t('toast.loadFailed'));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, query, card]);
  useEffect(() => {
    const cached = peek<Lead[]>(`leads:${tab}:${query}:${card ?? ''}`);
    if (cached) setLeads(cached); else setLoading(true);
  }, [tab, query, card]);
  useLiveData(['leads', 'contacts', 'conversations'], fetchAll);
  useEffect(() => { fetchAll(); }, [fetchAll]);

  // Realtime: re-qualification anywhere → debounced refresh.
  const onLeadUpdated = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(fetchAll, 1200);
  }, [fetchAll]);
  useSocket('lead:updated', onLeadUpdated);
  useEffect(() => () => { if (refetchTimer.current) clearTimeout(refetchTimer.current); }, []);

  const mark = (id: string, on: boolean) => setAnalyzing((p) => { const n = new Set(p); if (on) n.add(id); else n.delete(id); return n; });

  const analyze = async (lead: Lead) => {
    mark(lead.contactId, true);
    try {
      await api.post(`/api/leads/${lead.contactId}/analyze`, {});
      success(t('toast.analyzed'));
      await fetchAll();
    } catch (err) {
      toastError(err instanceof Error ? err.message : t('toast.analyzeFailed'));
    } finally {
      mark(lead.contactId, false);
    }
  };

  const confirmRemoval = async () => {
    if (!removal || removing) return;
    const { lead, kind } = removal;
    setRemoving(true);
    try {
      await api.delete(kind === 'lead' ? `/api/leads/${lead.contactId}` : `/api/contacts/${lead.contactId}`);
      setLeads((p) => p.filter((l) => l.contactId !== lead.contactId));
      success(t(`remove.${kind}.done`));
      setRemoval(null);
      fetchAll();
    } catch (err) {
      toastError(err instanceof Error ? err.message : t('remove.failed'));
    } finally {
      setRemoving(false);
    }
  };

  const activeTab = TABS.find((x) => x.key === tab) ?? TABS[0];
  const term = search.trim().toLowerCase();
  const visible = useMemo(() => leads.filter((l) => {
    if (activeTab.statuses && !activeTab.statuses.includes(l.status)) return false;
    if (card === 'needsAttention' && !l.needsAttention) return false;
    if (card === 'buyingIntent' && !l.buyingIntent) return false;
    if (card === 'noHandoff' && l.assignedTo) return false;
    if (term && !`${l.contact?.name ?? ''} ${l.contact?.phone ?? ''}`.toLowerCase().includes(term)) return false;
    return true;
  }), [leads, activeTab, term, card]);
  // Removing the last lead of the last page must not leave an empty page.
  const current = Math.min(page, Math.max(1, Math.ceil(visible.length / PAGE)));
  const rows = visible.slice((current - 1) * PAGE, current * PAGE);

  // One at a time, so the AI isn't hit with a burst.
  const rescore = async (pick: Lead[]) => {
    const list = pick.filter((l) => l.contact);
    if (!list.length) return;
    setBulk({ done: 0, total: list.length });
    let ok = 0;
    for (let i = 0; i < list.length; i++) {
      try { await api.post(`/api/leads/${list[i].contactId}/analyze`, {}); ok++; } catch { /* keep going */ }
      setBulk({ done: i + 1, total: list.length });
    }
    setBulk(null);
    success(t('neon.rescored', { count: ok }));
    fetchAll();
  };
  const rescorePage = () => rescore(rows);

  const exportCsv = (pick: Lead[] = visible) => {
    const name = (l: Lead) => l.contact?.name ?? '';
    downloadCsv(
      `leads-${new Date().toISOString().slice(0, 10)}.csv`,
      [t('neon.cols.name'), t('neon.cols.phone'), t('neon.cols.status'), t('neon.cols.score'), t('neon.cols.priority'), t('neon.cols.summary')],
      pick.map((l) => [name(l), l.contact?.phone ?? '', t(`status.${l.status}`), String(l.score), t(`priority.${l.priority}`), localizedText(l, 'summary', lang)]),
    );
  };

  const picked = leads.filter((l) => sel.ids.has(l.contactId));
  const rowIds = rows.map((l) => l.contactId);
  const pageAllSelected = rowIds.length > 0 && rowIds.every((id) => sel.ids.has(id));
  const endBulk = (done?: number) => {
    setBulkBusy(false);
    setBulkMode(null);
    if (done !== undefined) sel.clear();
    fetchAll();
  };

  const setStatusSelected = async (status: LeadStatus) => {
    setBulkBusy(true);
    try {
      const r = await api.post('/api/leads/bulk', { action: 'status', status, contactIds: Array.from(sel.ids) });
      success(t('bulk.statusDone', { count: r?.updated ?? 0, status: t(`status.${status}`) }));
      endBulk(r?.updated ?? 0);
    } catch (err) {
      toastError(err instanceof Error ? err.message : t('bulk.failed'));
      endBulk();
    }
  };

  const removeSelected = async () => {
    setBulkBusy(true);
    try {
      const r = await api.post('/api/leads/bulk', { action: 'remove', contactIds: Array.from(sel.ids) });
      success(t('bulk.removeDone', { count: r?.updated ?? 0 }));
      endBulk(r?.updated ?? 0);
    } catch (err) {
      toastError(err instanceof Error ? err.message : t('bulk.failed'));
      endBulk();
    }
  };

  const deleteSelected = async () => {
    setBulkBusy(true);
    const results = await Promise.allSettled(Array.from(sel.ids).map((id) => api.delete(`/api/contacts/${id}`)));
    const failed = results.filter((r) => r.status === 'rejected').length;
    if (failed) toastError(t('bulk.deletePartial', { count: failed }));
    else success(t('bulk.deleteDone', { count: results.length }));
    endBulk(results.length);
  };

  const campaignSelected = () => {
    const phones = picked.map((l) => l.contact?.phone).filter(Boolean);
    try { sessionStorage.setItem(CAMPAIGN_RECIPIENTS_KEY, JSON.stringify(phones)); } catch { /* storage blocked */ }
    router.push('/broadcasts/new');
  };

  const statusPicker = (
    <>
      <span style={{ fontSize: 12, color: '#F2F5F4', paddingInline: 6 }}>{t('bulk.statusQ')}</span>
      {ALL_STATUSES.map((st) => (
        <button
          key={st}
          type="button"
          className="neo-pill"
          disabled={bulkBusy}
          onClick={() => setStatusSelected(st)}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 30, padding: '0 10px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 12, cursor: bulkBusy ? 'default' : 'pointer', background: STATUS_TONE[st].bg === 'var(--card2)' ? 'rgba(255,255,255,.08)' : STATUS_TONE[st].bg, color: STATUS_TONE[st].fg === 'var(--muted)' ? '#C9D1CD' : STATUS_TONE[st].fg }}
        >
          {STATUS_TONE[st].icon && <Icon name={STATUS_TONE[st].icon!} size={14} />}
          {t(`status.${st}`)}
        </button>
      ))}
      <button type="button" className="neo-pill" onClick={() => setBulkMode(null)} style={{ height: 30, padding: '0 10px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 12, cursor: 'pointer', background: 'transparent', color: '#949E99' }}>{t('remove.cancel')}</button>
    </>
  );

  const tabCount = (key: string): number => {
    if (!stats) return 0;
    const cfg = TABS.find((x) => x.key === key);
    if (!cfg) return 0;
    if (!cfg.statuses) return stats.total;
    return cfg.statuses.reduce((sum, s) => sum + (stats.statusCounts[s] ?? 0), 0);
  };

  const pick = (nextTab: string, nextCard: typeof card) => {
    // Clicking the active card again goes back to everything.
    const same = tab === nextTab && card === nextCard;
    setTab(same ? 'all' : nextTab);
    setCard(same ? null : nextCard);
    setPage(1); sel.clear(); setBulkMode(null);
  };
  const statItems = [
    { label: t('stats.total'), value: stats?.total ?? 0, sub: t('neon.sub.total'), icon: 'groups', color: 'var(--text)', ibg: 'var(--card2)', onClick: () => pick('all', null), active: tab === 'all' && !card },
    { label: t('stats.needsAttention'), value: stats?.needsAttention ?? 0, sub: t('neon.sub.needsAttention'), icon: 'local_fire_department', color: 'var(--redT)', ibg: 'rgba(255,122,107,.14)', onClick: () => pick('all', 'needsAttention'), active: card === 'needsAttention' },
    { label: t('stats.buyingIntent'), value: stats?.buyingIntent ?? 0, sub: t('neon.sub.buyingIntent'), icon: 'shopping_cart', color: 'var(--accT)', ibg: 'rgba(61,245,166,.12)', onClick: () => pick('all', 'buyingIntent'), active: card === 'buyingIntent' },
    { label: t('stats.hot'), value: tabCount('hot'), sub: t('neon.sub.hot'), icon: 'trending_up', color: 'var(--text)', ibg: 'var(--card2)', onClick: () => pick('hot', null), active: tab === 'hot' && !card },
    { label: t('stats.noHandoff'), value: stats?.noHandoff ?? 0, sub: t('neon.sub.noHandoff'), icon: 'person_off', color: 'var(--ambT)', ibg: 'rgba(255,181,71,.14)', onClick: () => pick('all', 'noHandoff'), active: card === 'noHandoff' },
  ];

  return (
    <PageFrame>
      <PageHeader
        title={t('neon.title')}
        subtitle={t('neon.subtitle')}
        actions={
          <>
            <PillButton icon="download" label={t('neon.export')} onClick={() => exportCsv()} disabled={visible.length === 0} />
            <PillButton
              icon={bulk ? 'progress_activity' : 'auto_awesome'}
              spin={!!bulk}
              primary
              label={bulk ? t('neon.rescoring', bulk) : t('neon.rescorePage')}
              onClick={rescorePage}
              disabled={!!bulk || rows.length === 0}
            />
          </>
        }
      />

      <StatCards items={statItems} ready={!!stats} />

      <Panel>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: '18px 20px' }}>
          <SegmentedTabs
            value={tab}
            onChange={(k) => { setTab(k); setCard(null); setPage(1); sel.clear(); setBulkMode(null); }}
            items={TABS.map((x) => ({ key: x.key, label: t(`tabs.${x.key}`), count: tabCount(x.key) }))}
          />
          <SearchField value={search} onChange={(v) => { setSearch(v); setPage(1); }} placeholder={t('search')} />
        </div>

        {loading ? (
          [0, 1, 2, 3].map((i) => (
            <div key={i} style={{ display: 'flex', gap: 14, padding: '18px 20px', borderTop: '1px solid var(--line)' }}>
              <span className="skeleton" style={{ width: 44, height: 44, borderRadius: '50%' }} />
              <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="skeleton" style={{ height: 12, width: '30%', borderRadius: 6 }} />
                <span className="skeleton" style={{ height: 12, width: '70%', borderRadius: 6 }} />
              </span>
            </div>
          ))
        ) : visible.length === 0 ? (
          <Empty icon="person_search" title={leads.length > 0 ? t('empty.filtered') : t('empty.title')} sub={leads.length > 0 ? undefined : t('empty.subtitle')} />
        ) : (
          <>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 10, padding: '8px 20px', borderTop: '1px solid var(--line)', fontSize: 12, color: 'var(--muted)' }}>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 10, minHeight: 32, cursor: 'pointer' }}>
              <SelectAll visible={rowIds} selected={sel.ids} onToggle={() => sel.toggleAll(rowIds)} label={t('bulk.selectPage')} />
              {t('bulk.selectPage')}
            </label>
            {pageAllSelected && visible.length > rows.length && sel.ids.size < visible.length && (
              <button type="button" onClick={() => sel.setIds(new Set(visible.map((l) => l.contactId)))} style={{ padding: 0, border: 0, background: 'none', font: 'inherit', fontSize: 12, fontWeight: 600, color: 'var(--accT)', cursor: 'pointer' }}>
                {t('bulk.selectAllMatching', { count: visible.length })}
              </button>
            )}
            {!query && !card && tabCount(tab) > leads.length && (
              <span style={{ marginInlineStart: 'auto', color: 'var(--dim)' }}>{t('bulk.capped', { shown: leads.length, total: tabCount(tab) })}</span>
            )}
          </div>
          {rows.map((lead) => (
            <LeadRow
              key={lead.id}
              selected={sel.ids.has(lead.contactId)}
              onSelect={() => sel.toggle(lead.contactId)}
              lead={lead}
              lang={lang}
              analyzing={analyzing.has(lead.contactId)}
              onAnalyze={() => analyze(lead)}
              onRemove={canDelete ? (kind) => setRemoval({ lead, kind }) : undefined}
              onOpenChat={() => lead.contact?.phone && router.push(`/conversations?phone=${encodeURIComponent(lead.contact.phone)}`)}
            />
          ))}
          </>
        )}

        <BulkBar
          count={sel.ids.size}
          label={t('bulk.selected')}
          onClear={() => { sel.clear(); setBulkMode(null); }}
          confirm={
            bulkMode === 'status' ? statusPicker
            : bulkMode === 'remove' ? <BulkConfirm question={t('bulk.removeQ', { count: sel.ids.size })} yes={t('bulk.remove')} busy={bulkBusy} onYes={removeSelected} onNo={() => setBulkMode(null)} />
            : bulkMode === 'delete' ? <BulkConfirm question={t('bulk.deleteQ', { count: sel.ids.size })} yes={t('bulk.delete')} busy={bulkBusy} onYes={deleteSelected} onNo={() => setBulkMode(null)} />
            : undefined
          }
          actions={[
            { icon: 'swap_horiz', label: t('bulk.status'), onClick: () => setBulkMode('status') },
            { icon: 'campaign', label: t('bulk.campaign'), onClick: campaignSelected },
            { icon: 'auto_awesome', label: t('bulk.reanalyze'), onClick: () => rescore(picked), busy: !!bulk },
            { icon: 'download', label: t('bulk.export'), onClick: () => exportCsv(picked) },
            ...(canDelete ? [
              { icon: 'person_off', label: t('bulk.remove'), onClick: () => setBulkMode('remove') },
              { icon: 'delete', label: t('bulk.delete'), onClick: () => setBulkMode('delete'), danger: true },
            ] : []),
          ]}
        />

        {visible.length > 0 && <Pager page={current} pageSize={PAGE} total={visible.length} onPage={setPage} noun={t('neon.noun')} />}
      </Panel>

      <Modal open={removal !== null} onClose={() => setRemoval(null)} size="sm" dismissible={!removing}>
        {removal && (
          <>
            <ModalHeader
              title={t(`remove.${removal.kind}.title`)}
              description={t(`remove.${removal.kind}.message`, { name: removal.lead.contact?.name?.trim() || removal.lead.contact?.phone || '—', interpolation: { escapeValue: false } })}
              tone="danger"
            />
            <ModalFooter>
              <button type="button" className="btn btn-secondary" onClick={() => setRemoval(null)} disabled={removing}>{t('remove.cancel')}</button>
              <button type="button" className="btn btn-danger" onClick={confirmRemoval} disabled={removing}>{t(`remove.${removal.kind}.confirm`)}</button>
            </ModalFooter>
          </>
        )}
      </Modal>
    </PageFrame>
  );
}

function ScoreRing({ score, title }: { score: number; title: string }) {
  const s = Math.max(0, Math.min(100, Math.round(score)));
  return (
    <span title={title} style={{ flex: 'none', width: 48, height: 48, borderRadius: '50%', background: `conic-gradient(#FFB547 ${s * 3.6}deg, var(--card3) 0)`, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <span className="neo-num" style={{ width: 40, height: 40, borderRadius: '50%', background: 'var(--card2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, fontWeight: 600, color: 'var(--ambT)', letterSpacing: 0 }}>{s}</span>
    </span>
  );
}

function LeadRow({ lead, lang, analyzing, onAnalyze, onOpenChat, onRemove, selected, onSelect }: {
  lead: Lead; lang: string; analyzing: boolean; onAnalyze: () => void; onOpenChat: () => void;
  selected: boolean; onSelect: () => void;
  /** Absent for people who may not delete. */
  onRemove?: (kind: 'lead' | 'customer') => void;
}) {
  const { t } = useTranslation('leads');
  const phone = usePhone();
  const [expanded, setExpanded] = useState(false);
  const [history, setHistory] = useState<LeadStatusEvent[] | null>(null);
  const [loadingHistory, setLoadingHistory] = useState(false);

  const summary = localizedText(lead, 'summary', lang);
  const recommendation = localizedText(lead, 'recommendation', lang);
  const name = lead.contact?.name?.trim() || lead.contact?.phone || '—';
  const tone = STATUS_TONE[lead.status];
  const idleDays = lead.idleSince ? Math.floor((Date.now() - new Date(lead.idleSince).getTime()) / 86_400_000) : 0;
  const waiting = idleDays >= 2 && (['HOT', 'QUALIFIED', 'WARM'] as LeadStatus[]).includes(lead.status);

  const toggle = async () => {
    const next = !expanded;
    setExpanded(next);
    if (next && history === null) {
      setLoadingHistory(true);
      try {
        const data = await api.get(`/api/leads/${lead.contactId}`);
        setHistory(Array.isArray(data?.history) ? data.history : []);
      } catch {
        setHistory([]);
      } finally {
        setLoadingHistory(false);
      }
    }
  };

  const actions = (
    <div style={{ flex: 'none', display: 'flex', alignItems: 'center', gap: 10 }}>
      {!phone && <ScoreRing score={lead.score} title={t('neon.score')} />}
      <PillButton icon="forum" label={phone ? '' : t('openConversation')} height={38} onClick={onOpenChat} disabled={!lead.contact?.phone} style={phone ? { padding: 0, width: 38 } : undefined} title={t('openConversation')} />
      <RoundButton icon="refresh" label={t('reanalyze')} onClick={onAnalyze} disabled={analyzing} spin={analyzing} />
      <RowMenu
        label={t('actions.more')}
        items={[
          { icon: 'article', label: expanded ? t('actions.hideAnalysis') : t('actions.readAnalysis'), onClick: toggle },
          { icon: 'person', label: t('actions.openProfile'), href: `/contacts/${lead.contactId}` },
          { icon: 'person_off', label: t('remove.lead.action'), onClick: () => onRemove?.('lead'), hidden: !onRemove },
          { icon: 'delete', label: t('remove.customer.action'), onClick: () => onRemove?.('customer'), danger: true, hidden: !onRemove },
        ]}
      />
    </div>
  );

  return (
    <div style={{ borderTop: '1px solid var(--line)', background: selected ? 'rgba(61,245,166,.06)' : expanded ? 'var(--line)' : undefined, transition: 'background .2s' }}>
      <div className="row" style={{ display: 'flex', flexWrap: phone ? 'wrap' : 'nowrap', alignItems: 'flex-start', gap: 14, padding: phone ? '16px 14px' : '18px 20px' }}>
        <label style={{ flex: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', width: 24, height: 44, cursor: 'pointer' }}>
          <input type="checkbox" checked={selected} onChange={onSelect} aria-label={t('bulk.selectOne', { name })} style={{ width: 18, height: 18, accentColor: '#3DF5A6', cursor: 'pointer' }} />
        </label>
        <Avatar name={lead.contact?.name || '#'} seed={lead.contactId} size={44} />
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            <span dir="auto" style={{ fontSize: 15, fontWeight: 600, marginInlineEnd: 4 }}>{name}</span>
            <StatusChip icon={tone.icon} label={t(`status.${lead.status}`)} bg={tone.bg} fg={tone.fg} />
            {lead.priority === 'URGENT' && <StatusChip label={t('priority.URGENT')} bg="#E5484D" fg="#FFFFFF" />}
            {lead.priority === 'HIGH' && <StatusChip label={t('priority.HIGH')} bg="rgba(255,181,71,.12)" fg="var(--ambT)" />}
            {lead.needsAttention && <StatusChip icon="priority_high" label={t('flags.needsAttention')} bg="rgba(255,181,71,.12)" fg="var(--ambT)" />}
            {waiting && <StatusChip icon="hourglass_top" label={t('idle', { count: idleDays })} bg={idleDays >= 7 ? 'rgba(255,122,107,.12)' : 'rgba(255,181,71,.12)'} fg={idleDays >= 7 ? 'var(--redT)' : 'var(--ambT)'} />}
            {lead.buyingIntent && <StatusChip icon="shopping_cart" label={t('flags.buyingIntent')} bg="rgba(61,245,166,.12)" fg="var(--accT)" />}
          </div>
          {summary && <p dir="auto" className={expanded ? undefined : 'neo-clamp2'} style={{ margin: 0, fontSize: 13, lineHeight: 1.8, color: expanded ? 'var(--text)' : 'var(--muted)' }}>{summary}</p>}
          <button
            type="button"
            onClick={toggle}
            aria-expanded={expanded}
            style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 4, minHeight: phone ? 36 : 24, padding: 0, border: 0, background: 'none', font: 'inherit', fontSize: 12, fontWeight: 600, color: 'var(--accT)', cursor: 'pointer' }}
          >
            {expanded ? t('actions.hideAnalysis') : t('actions.readAnalysis')}
            <Icon name="expand_more" size={16} fv="'FILL' 0, 'wght' 400" style={{ transition: 'transform .3s cubic-bezier(.16,1,.3,1)', transform: expanded ? 'rotate(180deg)' : 'none' }} />
          </button>
          <span style={{ fontSize: 12, color: 'var(--dim)', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
            {lead.contact?.name && <><span className="neo-num" dir="ltr" style={{ letterSpacing: 0 }}>{lead.contact.phone}</span>·</>}
            {lead.lastActivityAt && <><span>{t('lastActivity', { time: timeAgo(lead.lastActivityAt, t) })}</span>{!phone && '·'}</>}
            {!(phone && lead.lastActivityAt) && <span>{t('lastAnalyzed', { time: timeAgo(lead.lastAnalyzedAt, t) })}</span>}
            {phone && <>·<span className="neo-num" style={{ color: 'var(--ambT)', fontWeight: 600, letterSpacing: 0 }}>{Math.round(lead.score)}</span></>}
          </span>
        </div>
        {phone ? <div style={{ width: '100%', display: 'flex', justifyContent: 'flex-end' }}>{actions}</div> : actions}
      </div>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            style={{ overflow: 'hidden' }}
          >
            <div style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : 'repeat(3, minmax(0, 1fr))', gap: 20, padding: phone ? '0 14px 16px' : '0 20px 18px', paddingInlineStart: phone ? 14 : 78 }}>
              {recommendation && (
                <Detail label={t('recommendation')}>
                  <p dir="auto" style={{ margin: 0, padding: '8px 12px', borderRadius: 12, borderInlineStart: '3px solid #3DF5A6', background: 'rgba(61,245,166,.06)', fontSize: 13, lineHeight: 1.7, color: 'var(--text)' }}>{recommendation}</p>
                </Detail>
              )}
              <Detail label={t('signals')}><SignalChips signals={lead.signals} /></Detail>
              <Detail label={t('history')}>
                {loadingHistory ? (
                  <span className="skeleton" style={{ display: 'block', height: 14, width: 120, borderRadius: 6 }} />
                ) : !history || history.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--muted)' }}>{t('noHistory')}</p>
                ) : (
                  <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {history.map((h) => (
                      <li key={h.id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                        <Icon name="history" size={15} fv="'FILL' 0, 'wght' 400" style={{ color: 'var(--dim)' }} />
                        <StatusChip label={t(`status.${h.toStatus}`)} bg={STATUS_TONE[h.toStatus].bg} fg={STATUS_TONE[h.toStatus].fg} />
                        {h.fromStatus && <span style={{ fontSize: 11, color: 'var(--dim)' }}>← {t(`status.${h.fromStatus}`)}</span>}
                        <span className="neo-num" style={{ marginInlineStart: 'auto', fontSize: 11, color: 'var(--dim)', letterSpacing: 0 }}>{timeAgo(h.createdAt, t)}</span>
                      </li>
                    ))}
                  </ol>
                )}
              </Detail>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ minWidth: 0 }}>
      <p style={{ margin: '0 0 8px', fontSize: 11, fontWeight: 600, color: 'var(--muted)' }}>{label}</p>
      {children}
    </div>
  );
}
