'use client';

import type { CSSProperties } from 'react';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { Glass } from '@/components/neon/glass';
import { fmt, initialOf } from '@/components/neon/primitives';
import { contactName, type QueueRow } from './data';
import { CHIP, PAL, waitLabel } from './shared';

const ROWS = 6;
const TABS = ['all', 'unread', 'unassigned'] as const;
type Tab = (typeof TABS)[number];

const STATUS: Record<string, readonly [string, string]> = {
  OPEN: ['rgba(61,245,166,.1)', 'var(--accT)'],
  PENDING: CHIP.Y,
  ON_HOLD: CHIP.B,
  RESOLVED: CHIP.P,
  ARCHIVED: CHIP.B,
  SPAM: CHIP.R,
};

const hrefOf = (r: QueueRow) => `/conversations?conversationId=${encodeURIComponent(r.id)}`;
const previewOf = (r: QueueRow) => (r.lastMessagePreview ?? r.lastMessage ?? '').trim() || '—';
const ownerOf = (r: QueueRow) => (r.assignedUser ? (r.assignedUser.name || r.assignedUser.email).split(/\s+/)[0] : null);
const ours = (r: QueueRow) => {
  const m = r.messages?.[0];
  return !!m && (m.fromMe === true || m.direction?.toUpperCase() === 'OUTBOUND');
};

/** Desktop: the latest chats of any status, filterable, each row opening the chat. */
export default function RecentTable({ rows, now, style }: { rows: QueueRow[] | null; now: number; style?: CSSProperties }) {
  const { t } = useTranslation('dashboard');
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('all');

  const all = (rows ?? [])
    .filter((r) => r.lastMessageAt)
    .sort((a, b) => new Date(b.lastMessageAt!).getTime() - new Date(a.lastMessageAt!).getTime());
  const counts: Record<Tab, number> = {
    all: all.length,
    unread: all.filter((r) => (r.unreadCount ?? 0) > 0).length,
    unassigned: all.filter((r) => !r.assignedUser).length,
  };
  const list = all
    .filter((r) => tab === 'all' || (tab === 'unread' ? (r.unreadCount ?? 0) > 0 : !r.assignedUser))
    .slice(0, ROWS);
  const th = { fontSize: 12, fontWeight: 400, color: 'var(--dim)' } as const;

  return (
    <Glass
      as="section"
      glass="recent"
      className="neo-card neo-rise"
      style={{ position: 'relative', animationDelay: '.46s', padding: '20px 24px 8px', borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 8, ...style }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{t('neon.recent.title')}</h2>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <div role="group" style={{ display: 'flex', gap: 2, padding: 3, borderRadius: 999, border: '1px solid var(--line)' }}>
            {TABS.map((k) => (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                aria-pressed={tab === k}
                className="neo-pill"
                style={{ display: 'flex', alignItems: 'center', gap: 6, height: 30, padding: '0 12px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 12, cursor: 'pointer', background: tab === k ? 'var(--text)' : 'transparent', color: tab === k ? 'var(--bg)' : 'var(--muted)' }}
              >
                {t(`neon.recent.tabs.${k}`)}
                {rows !== null && k !== 'all' && counts[k] > 0 && <span className="neo-num" style={{ fontSize: 11, letterSpacing: 0, opacity: 0.8 }}>{fmt(counts[k])}</span>}
              </button>
            ))}
          </div>
          <Link href="/conversations" className="neo-link" style={{ display: 'flex', alignItems: 'center', height: 38, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', fontSize: 13, boxSizing: 'border-box', whiteSpace: 'nowrap' }}>
            {t('neon.recent.all')}
          </Link>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="neo-t">
          <thead>
            <tr>
              <th scope="col" style={{ width: '24%', ...th }}>{t('neon.waiting.customer')}</th>
              <th scope="col" style={{ width: '38%', ...th }}>{t('neon.waiting.last')}</th>
              <th scope="col" style={{ width: '12%', ...th }}>{t('neon.waiting.owner')}</th>
              <th scope="col" style={{ width: '12%', ...th }}>{t('neon.recent.when')}</th>
              <th scope="col" style={{ width: '14%', ...th }}>{t('neon.waiting.status')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r, n) => {
              const name = contactName(r.contact);
              const unread = r.unreadCount ?? 0;
              const owner = ownerOf(r);
              const status = r.status ?? 'OPEN';
              const chip = STATUS[status] ?? CHIP.B;
              const [bg, fg] = PAL[(n + 2) % PAL.length];
              return (
                <tr key={r.id} onClick={() => router.push(hrefOf(r))} style={{ cursor: 'pointer' }}>
                  <th scope="row" style={{ fontWeight: unread ? 600 : 500 }}>
                    <Link href={hrefOf(r)} onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: 'inherit', textDecoration: 'none', maxWidth: '100%' }}>
                      <span style={{ flex: 'none', width: 30, height: 30, borderRadius: '50%', background: bg, color: fg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>{initialOf(name)}</span>
                      <bdi style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</bdi>
                      {unread > 0 && (
                        <span className="neo-num" style={{ flex: 'none', minWidth: 18, height: 18, padding: '0 5px', boxSizing: 'border-box', borderRadius: 999, background: '#3DF5A6', color: '#062417', fontSize: 10, fontWeight: 600, letterSpacing: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                          {unread > 99 ? '+99' : fmt(unread)}
                        </span>
                      )}
                    </Link>
                  </th>
                  <td style={{ color: unread ? 'var(--text)' : 'var(--muted)', fontSize: 13, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {ours(r) && <span style={{ color: 'var(--dim)' }}>{t('neon.recent.you')} </span>}
                    <bdi>{previewOf(r)}</bdi>
                  </td>
                  <td style={{ color: owner ? 'var(--muted)' : 'var(--dim)', fontSize: 13 }}><bdi>{owner ?? t('neon.recent.nobody')}</bdi></td>
                  <td className="neo-num" style={{ fontSize: 13, letterSpacing: 0, color: 'var(--muted)' }}>{waitLabel(now - new Date(r.lastMessageAt!).getTime(), t)}</td>
                  <td>
                    <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 999, background: chip[0], color: chip[1], whiteSpace: 'nowrap' }}>
                      {t(`neon.recent.status.${status}`, { defaultValue: status })}
                    </span>
                  </td>
                </tr>
              );
            })}
            {rows !== null && list.length === 0 && (
              <tr>
                <td colSpan={5} style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '22px 12px' }}>{t('neon.recent.empty')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Glass>
  );
}
