'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { Glass } from '@/components/neon/glass';
import { Icon, fmt, initialOf } from '@/components/neon/primitives';
import { contactName, type QueueRow } from './data';
import { CHIP, PAL, waitLabel, waitState } from './shared';

const ROWS = 5;
const hrefOf = (r: QueueRow) => `/conversations?conversationId=${encodeURIComponent(r.id)}`;
const previewOf = (r: QueueRow) => (r.lastMessagePreview ?? r.lastMessage ?? '').trim() || '—';
const ownerOf = (r: QueueRow) => (r.assignedUser ? (r.assignedUser.name || r.assignedUser.email).split(/\s+/)[0] : '—');

/** Desktop: who is waiting on us, the longest wait first. */
export default function WaitingTable({ rows, now }: { rows: QueueRow[] | null; now: number }) {
  const { t } = useTranslation('dashboard');
  const router = useRouter();
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const list = (rows ?? [])
    .filter((r) => !needle || contactName(r.contact).toLowerCase().includes(needle) || previewOf(r).toLowerCase().includes(needle))
    .slice(0, ROWS);
  const th = { fontSize: 12, fontWeight: 400, color: 'var(--dim)' } as const;
  // Only shown while someone is actually waiting.
  if (!rows?.length) return null;

  return (
    <Glass
      as="section"
      glass="table"
      className="neo-card neo-rise"
      style={{ position: 'relative', animationDelay: '.4s', padding: '20px 24px 8px', borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 8 }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{t('neon.waiting.title')}</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, height: 38, width: 220, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', color: 'var(--muted)', boxSizing: 'border-box' }}>
            <Icon name="search" size={19} fv="'wght' 400" />
            <input
              aria-label={t('neon.waiting.searchLabel')}
              placeholder={t('neon.waiting.search')}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && list[0]) router.push(hrefOf(list[0])); }}
              style={{ flex: 1, minWidth: 0, border: 0, outline: 'none', background: 'transparent', font: 'inherit', fontSize: 13, color: 'var(--text)', padding: 0, boxShadow: 'none' }}
            />
          </label>
          <Link href="/conversations" className="neo-link" style={{ display: 'flex', alignItems: 'center', height: 38, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', fontSize: 13, boxSizing: 'border-box', whiteSpace: 'nowrap' }}>
            {t('neon.waiting.inbox')}
          </Link>
        </div>
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="neo-t">
          <thead>
            <tr>
              <th scope="col" style={{ width: '22%', ...th }}>{t('neon.waiting.customer')}</th>
              <th scope="col" style={{ width: '38%', ...th }}>{t('neon.waiting.last')}</th>
              <th scope="col" style={{ width: '12%', ...th }}>{t('neon.waiting.owner')}</th>
              <th scope="col" style={{ width: '14%', ...th }}>{t('neon.waiting.wait')}</th>
              <th scope="col" style={{ width: '14%', ...th }}>{t('neon.waiting.status')}</th>
            </tr>
          </thead>
          <tbody>
            {list.map((r, n) => {
              const name = contactName(r.contact);
              const ms = now - new Date(r.lastMessageAt!).getTime();
              const state = waitState(ms);
              const [bg, fg] = PAL[n % PAL.length];
              const chip = state === 'late' ? CHIP.R : state === 'pending' ? CHIP.Y : ['rgba(61,245,166,.1)', 'var(--accT)'];
              return (
                <tr key={r.id} className="neo-rise" onClick={() => router.push(hrefOf(r))} style={{ cursor: 'pointer' }}>
                  <th scope="row" style={{ fontWeight: 500 }}>
                    <Link href={hrefOf(r)} onClick={(e) => e.stopPropagation()} style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: 'inherit', textDecoration: 'none' }}>
                      <span style={{ width: 30, height: 30, borderRadius: '50%', background: bg, color: fg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>{initialOf(name)}</span>
                      <bdi>{name}</bdi>
                    </Link>
                  </th>
                  <td style={{ color: 'var(--muted)', fontSize: 13, maxWidth: 320, overflow: 'hidden', textOverflow: 'ellipsis' }}><bdi>{previewOf(r)}</bdi></td>
                  <td style={{ color: 'var(--muted)', fontSize: 13 }}><bdi>{ownerOf(r)}</bdi></td>
                  <td className="neo-num" style={{ fontSize: 13, letterSpacing: 0 }}>{waitLabel(ms, t)}</td>
                  <td>
                    <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 999, background: chip[0], color: chip[1] }}>
                      {state === 'late' && <><span className="neo-blink">●</span> </>}
                      {t(`neon.waiting.${state === 'late' ? 'late' : state === 'pending' ? 'pending' : 'new'}`)}
                    </span>
                  </td>
                </tr>
              );
            })}
            {rows !== null && list.length === 0 && (
              <tr>
                <td colSpan={5} style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '22px 12px' }}>
                  {needle ? t('neon.waiting.noMatch') : t('neon.waiting.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Glass>
  );
}

/** Phone: the same queue as a list, each row opening the chat. */
export function WaitingList({ rows, now, count }: { rows: QueueRow[] | null; now: number; count: number }) {
  const { t } = useTranslation('dashboard');
  const list = (rows ?? []).slice(0, ROWS);
  if (!list.length) return null;
  return (
    <Glass
      as="article"
      glass="wait"
      className="neo-rise"
      style={{ position: 'relative', animationDelay: '.34s', padding: '14px 8px 6px', borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0 8px 6px' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 400 }}>{t('neon.waiting.title')}</h2>
        <span className="neo-num" style={{ fontSize: 12, color: 'var(--muted)', letterSpacing: 0 }}>{fmt(count)}</span>
      </div>
      {list.map((r, n) => {
        const name = contactName(r.contact);
        const ms = now - new Date(r.lastMessageAt!).getTime();
        const late = waitState(ms) === 'late';
        const [bg, fg] = PAL[n % PAL.length];
        const chip = late ? CHIP.R : CHIP.G;
        return (
          <Link
            key={r.id}
            href={hrefOf(r)}
            className="neo-rise"
            style={{ animationDelay: `${(0.4 + n * 0.08).toFixed(2)}s`, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 8px', borderTop: '1px solid var(--line)', color: 'inherit', textDecoration: 'none' }}
          >
            <span style={{ flex: 'none', width: 38, height: 38, borderRadius: '50%', background: bg, color: fg, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 600 }}>{initialOf(name)}</span>
            <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
              <bdi style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</bdi>
              <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><bdi>{previewOf(r)}</bdi></span>
            </div>
            <span style={{ flex: 'none', fontSize: 10, padding: '3px 8px', borderRadius: 999, background: chip[0], color: chip[1] }}>
              <span className="neo-blink">●</span> {waitLabel(ms, t)}
            </span>
          </Link>
        );
      })}
      {rows !== null && list.length === 0 && (
        <div style={{ padding: '14px 8px', borderTop: '1px solid var(--line)', fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>{t('neon.waiting.empty')}</div>
      )}
    </Glass>
  );
}
