'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { formatPhone } from '@/lib/phone';
import { useSocket } from '@/hooks/useSocket';
import { useScreenState } from '@/hooks/useScreenState';
import { isLite } from '@/lib/lite-motion';
import { useMessagingStore, type ConversationSummary } from '@/stores/messaging-store';
import type { MessagePoint } from '@/stores/stats-store';

/**
 * Dashboard data that isn't in the shared stats store: the waiting queue, hot
 * leads, the live message strip, WhatsApp templates and the broadcast audience.
 * All read-only, from the endpoints the rest of the app already uses.
 */

export interface QueueRow {
  id: string;
  contact: { id?: string; name: string | null; phone: string } | null;
  lastMessage?: string | null;
  lastMessagePreview?: string | null;
  lastMessageAt: string | null;
  unreadCount?: number;
  assignedUser?: { name: string | null; email: string } | null;
  status?: string;
  messages?: { fromMe?: boolean; direction?: string }[];
}

const REFRESH = 'neon:dashboard-refresh';

/** Ask every dashboard section to load its data again. */
export function refreshDashboard() {
  window.dispatchEvent(new Event(REFRESH));
}

/** Bumps each time the dashboard's refresh button is pressed. */
export function useRefreshNonce() {
  const [n, setN] = useState(0);
  useEffect(() => {
    const bump = () => setN((x) => x + 1);
    window.addEventListener(REFRESH, bump);
    return () => window.removeEventListener(REFRESH, bump);
  }, []);
  return n;
}

export const contactName = (c: QueueRow['contact']) => c?.name || formatPhone(c?.phone || '');

/** Open conversations, refreshed (debounced) on any message or chat change. */
export function useOpenConversations() {
  return useConversations('status=OPEN&limit=100');
}

/** The most recent chats of any status, pinned ones first as in the inbox. */
export function useRecentConversations() {
  const rows = useConversations('limit=40');
  // The same rows the inbox shows, so it opens already filled.
  useEffect(() => { if (rows?.length) useMessagingStore.getState().primeConversations(rows as unknown as ConversationSummary[]); }, [rows]);
  return rows;
}

function useConversations(query: string) {
  const [rows, setRows, fallbackRows] = useScreenState<QueueRow[]>(`dash:conversations:${query}`);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const load = useCallback(async () => {
    try {
      const data = await api.get(`/api/conversations?${query}`);
      setRows(Array.isArray(data) ? data : []);
    } catch {
      fallbackRows([]);
    }
  }, [query, setRows, fallbackRows]);
  const nonce = useRefreshNonce();
  useEffect(() => { void load(); }, [load, nonce]);
  const soon = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { void load(); }, 700);
  }, [load]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useSocket('message:new', soon);
  useSocket('conversation:updated', soon);
  return rows;
}

/** Customers waiting on us: unread chats, the longest wait first. */
export function waitingRows(rows: QueueRow[] | null): QueueRow[] {
  return (rows ?? [])
    .filter((r) => (r.unreadCount ?? 0) > 0 && r.lastMessageAt)
    .sort((a, b) => new Date(a.lastMessageAt!).getTime() - new Date(b.lastMessageAt!).getTime());
}

export interface HotLead {
  id: string;
  status: string;
  score: number;
  conversationId: string | null;
  summaryEn?: string | null;
  summaryAr?: string | null;
  contact: { id: string; name: string | null; phone: string } | null;
}

/**
 * HOT leads only, so the list matches the hot-lead count: the first `limit`
 * in the leads page's own order (priority, score, latest), plus the average
 * score of all of them.
 */
export function useHotLeads(limit = 3) {
  const [leads, setLeads, fallbackLeads] = useScreenState<{ top: HotLead[]; avg: number }>(`dash:hot:${limit}`);
  const load = useCallback(async () => {
    try {
      const data = await api.get('/api/leads?status=HOT');
      const list: HotLead[] = (Array.isArray(data) ? data : []).filter((l: HotLead) => l.contact);
      const avg = list.length ? Math.round(list.reduce((n, l) => n + (l.score || 0), 0) / list.length) : 0;
      setLeads({ top: list.slice(0, limit), avg });
    } catch {
      fallbackLeads({ top: [], avg: 0 });
    }
  }, [limit, setLeads, fallbackLeads]);
  const nonce = useRefreshNonce();
  useEffect(() => { void load(); }, [load, nonce]);
  useSocket('lead:updated', load);
  return leads;
}

export const leadHref = (l: HotLead) =>
  l.conversationId
    ? `/conversations?conversationId=${encodeURIComponent(l.conversationId)}`
    : `/conversations?phone=${encodeURIComponent(l.contact?.phone ?? '')}`;

export interface TickerItem { key: string; name: string; msg: string; href: string }

interface NewMessageEvent {
  conversationId: string;
  contactName?: string | null;
  message?: { id?: string; fromMe?: boolean; direction?: string; body?: string | null; type?: string; phone?: string; contactName?: string | null; senderName?: string | null };
}

/**
 * The latest incoming messages: seeded from the newest unread chats, then fed
 * live by `message:new`. Newest first, five at most.
 */
export function useLiveTicker(rows: QueueRow[] | null, typeLabel: (type: string) => string) {
  const [live, setLive] = useState<TickerItem[]>([]);
  const seeded = (rows ?? [])
    .filter((r) => r.lastMessageAt && (r.lastMessagePreview || r.lastMessage))
    .sort((a, b) => (b.unreadCount ? 1 : 0) - (a.unreadCount ? 1 : 0) || new Date(b.lastMessageAt!).getTime() - new Date(a.lastMessageAt!).getTime())
    .slice(0, 5)
    .map((r) => ({
      key: r.id,
      name: contactName(r.contact),
      msg: (r.lastMessagePreview ?? r.lastMessage ?? '').trim(),
      href: `/conversations?conversationId=${encodeURIComponent(r.id)}`,
    }));

  const labelRef = useRef(typeLabel);
  useEffect(() => { labelRef.current = typeLabel; });
  useSocket('message:new', (data: NewMessageEvent) => {
    const m = data?.message;
    if (!m || m.fromMe || (m.direction && m.direction.toUpperCase() === 'OUTBOUND')) return;
    const type = (m.type || 'text').toLowerCase();
    const body = (m.body || '').trim();
    const item: TickerItem = {
      key: m.id || `${data.conversationId}-${Date.now()}`,
      name: data.contactName || m.contactName || m.senderName || formatPhone(m.phone || ''),
      msg: body && type === 'text' ? body : body || labelRef.current(type),
      href: `/conversations?conversationId=${encodeURIComponent(data.conversationId)}`,
    };
    setLive((prev) => [item, ...prev.filter((p) => p.key !== item.key)].slice(0, 5));
  });

  const seen = new Set(live.map((l) => l.key));
  return [...live, ...seeded.filter((s) => !seen.has(s.key))].slice(0, 5);
}

export type MetaStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PAUSED' | 'DISABLED' | null | undefined;
export interface TemplateRow { id: string; name: string; category?: string | null; metaStatus?: MetaStatus; createdAt: string }

/** WhatsApp templates, newest first. */
export function useTemplates(enabled: boolean) {
  const [list, setList, fallbackList] = useScreenState<TemplateRow[]>('dash:templates');
  const nonce = useRefreshNonce();
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api.get('/api/templates')
      .then((data) => {
        if (!alive) return;
        const rows: TemplateRow[] = Array.isArray(data) ? data : [];
        setList(rows.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()));
      })
      .catch(() => { if (alive) fallbackList([]); });
    return () => { alive = false; };
  }, [enabled, nonce, setList, fallbackList]);
  return list;
}

/** How many contacts a campaign can reach: everyone who hasn't opted out. */
export function useAudience(enabled: boolean) {
  const [count, setCount] = useScreenState<number>('dash:audience');
  const nonce = useRefreshNonce();
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    api.get('/api/contacts')
      .then((data) => {
        if (!alive) return;
        const rows: { marketingOptOut?: boolean }[] = Array.isArray(data) ? data : [];
        setCount(rows.filter((c) => !c.marketingOptOut).length);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, [enabled, nonce, setCount]);
  return count;
}

/** The viewer's zone, as the stats store sends it. */
function tz(): string {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

/** A longer message series for the month / 3-month chart views. */
export function useSeries(days: number | null) {
  const [series, setSeries] = useState<Record<number, MessagePoint[]>>({});
  useEffect(() => {
    if (!days || series[days]) return;
    let alive = true;
    api.get(`/api/analytics/messages?tz=${encodeURIComponent(tz())}&days=${days}`)
      .then((data) => { if (alive) setSeries((s) => ({ ...s, [days]: Array.isArray(data) ? data : [] })); })
      .catch(() => { if (alive) setSeries((s) => ({ ...s, [days]: [] })); });
    return () => { alive = false; };
  }, [days, series]);
  return days ? series[days] ?? null : null;
}

/** "2026-12-14" → a local Date. */
export function dayOf(date: string): Date {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

/** Eases 0 → 1 over 1.5s (ease-out cubic), starting when `ready` turns true. Phones start at 1: each step re-renders the page. */
export function useCountUp(ready: boolean) {
  const [t, setT] = useState(() => (isLite() ? 1 : 0));
  const startedAt = useRef<number | null>(null);
  useEffect(() => {
    if (!ready || isLite()) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setT(1); return; }
    if (startedAt.current === null) startedAt.current = Date.now();
    const s = startedAt.current;
    let raf = 0;
    const tick = () => {
      const v = Math.min(1, (Date.now() - s) / 1500);
      setT(v);
      if (v < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [ready]);
  return 1 - Math.pow(1 - t, 3);
}

/** A ticking clock in seconds (drives "updated N s ago" and rotations). */
export function useSeconds() {
  const [sec, setSec] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);
  return sec;
}

/** A round axis top with four equal steps (40 when there's no traffic). */
export function niceMax(max: number): number {
  if (max <= 0) return 40;
  const raw = max / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? 10 * mag;
  return Math.max(4, Math.ceil(step) * 4);
}
