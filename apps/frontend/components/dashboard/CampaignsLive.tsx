'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { useSocket } from '@/hooks/useSocket';
import { useLiveData } from '@/hooks/useLiveData';
import { Glass } from '@/components/neon/glass';
import { Icon, fmt } from '@/components/neon/primitives';
import { SpeedGauge, gaugeTone } from '@/components/broadcasts/SpeedGauge';
import { useCountdownLabel, type BroadcastSummary } from '@/components/broadcasts/shared';
import { useRefreshNonce } from './data';

interface DailyUsage { limit: number | null; used: number; remaining: number | null; scheduledSoon: number }

const ACTIVE = ['SENDING', 'PAUSED', 'SCHEDULED'];
const ORDER: Record<string, number> = { SENDING: 0, PAUSED: 1, SCHEDULED: 2 };
const CSS = `.cl-bar{position:relative;overflow:hidden}.cl-bar.cl-on::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.45),transparent);transform:translateX(-100%);animation:cl-shim 1.6s ease-in-out infinite}@keyframes cl-shim{to{transform:translateX(100%)}}`;

function Row({ b, now, delay }: { b: BroadcastSummary; now: number; delay: number }) {
  const { t } = useTranslation('broadcasts');
  const countdown = useCountdownLabel(b.status === 'SCHEDULED' ? b.scheduledAt : null, now);
  const pct = b.recipientCount > 0 ? Math.min(100, ((b.totalSent + b.totalFailed) / b.recipientCount) * 100) : 0;
  const sending = b.status === 'SENDING';
  const color = sending ? '#3DF5A6' : b.status === 'PAUSED' ? '#FFB547' : '#7FB8FF';
  // Bars grow from zero on mount, then follow live progress.
  const [w, setW] = useState(0);
  useEffect(() => { const id = requestAnimationFrame(() => setW(pct)); return () => cancelAnimationFrame(id); }, [pct]);
  return (
    <Link href={`/broadcasts/${b.id}`} className="neo-rise" style={{ animationDelay: `${delay}s`, display: 'flex', flexDirection: 'column', gap: 6, color: 'inherit', textDecoration: 'none' }}>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
        <span className={sending ? 'neo-live' : undefined} style={{ width: 7, height: 7, borderRadius: '50%', background: color, color, flex: 'none' }} />
        <bdi style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{b.name}</bdi>
        <span className="neo-num" style={{ fontSize: 11, color: 'var(--muted)', letterSpacing: 0, flex: 'none' }}>
          {b.status === 'SCHEDULED' ? (countdown?.label ?? t('status.SCHEDULED')) : `${fmt(b.totalSent)}/${fmt(b.recipientCount)}`}
        </span>
      </span>
      <span className={`cl-bar${sending ? ' cl-on' : ''}`} style={{ height: 4, borderRadius: 4, background: 'var(--card3)' }}>
        <span style={{ display: 'block', height: '100%', width: `${w}%`, borderRadius: 4, background: color, transition: 'width 1s cubic-bezier(.16,1,.3,1)' }} />
      </span>
    </Link>
  );
}

/** Dashboard: today's sending limit as a live speedometer, plus the campaigns running or due. */
export default function CampaignsLive({ style }: { style?: React.CSSProperties }) {
  const { t } = useTranslation('dashboard');
  const { t: tb } = useTranslation('broadcasts');
  const [list, setList] = useState<BroadcastSummary[] | null>(null);
  const [daily, setDaily] = useState<DailyUsage | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const load = useCallback(() => {
    api.get<BroadcastSummary[]>('/api/broadcasts').then((d) => setList(Array.isArray(d) ? d : [])).catch(() => {});
    api.get<{ daily?: DailyUsage }>('/api/broadcasts/health').then((h) => setDaily(h?.daily ?? null)).catch(() => {});
  }, []);
  const nonce = useRefreshNonce();
  useEffect(() => { load(); }, [load, nonce]);
  useLiveData('broadcasts', load);
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(id); }, []);

  const onProgress = useCallback(({ broadcastId, sent, failed }: { broadcastId: string; sent: number; failed: number }) => {
    setList((p) => p && p.map((b) => (b.id === broadcastId ? { ...b, totalSent: sent, totalFailed: failed, status: 'SENDING' } : b)));
  }, []);
  const onComplete = useCallback(() => load(), [load]);
  useSocket('broadcast:progress', onProgress);
  useSocket('broadcast:complete', onComplete);

  const active = (list ?? []).filter((b) => ACTIVE.includes(b.status))
    .sort((a, b) => (ORDER[a.status] - ORDER[b.status]) || ((a.scheduledAt ?? '') < (b.scheduledAt ?? '') ? -1 : 1));
  const live = active.some((b) => b.status === 'SENDING');
  const limit = daily?.limit ?? null;
  const used = daily?.used ?? 0;
  const remaining = daily?.remaining ?? 0;
  const tone = gaugeTone(limit ? (used / limit) * 100 : 0);

  return (
    <Glass
      as="section"
      glass="campaigns"
      className="nw-panel neo-rise"
      style={{ flex: '1 1 240px', alignSelf: 'stretch', padding: 18, display: 'flex', flexDirection: 'column', gap: 14, background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 22, ...style }}
    >
      <style>{CSS}</style>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16 }}>
          {t('neon.campaigns.title')}
          {live && <span className="neo-live" style={{ width: 7, height: 7, borderRadius: '50%', background: '#3DF5A6', color: '#3DF5A6' }} />}
        </span>
        <Link href="/broadcasts" style={{ fontSize: 12, color: 'var(--muted)', textDecoration: 'none' }}>{t('neon.campaigns.all')}</Link>
      </div>

      <div style={{ flex: 1, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '14px 28px' }}>
      {limit !== null && (
        <div style={{ flex: '0 1 280px', display: 'flex', alignItems: 'center', gap: 12 }}>
          <SpeedGauge size={108} label={tb('dailyLimit.title')} limit={limit} used={used} remaining={remaining} scheduledSoon={daily?.scheduledSoon ?? 0} caption={`${tb('dailyLimit.of')} ${fmt(limit)}`} />
          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 7 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{tb('dailyLimit.title')}</span>
            {[
              { c: tone, label: tb('dailyLimit.used'), v: used },
              { c: 'var(--card3)', label: tb('dailyLimit.remaining'), v: remaining },
            ].map((r) => (
              <span key={r.label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: r.c, flex: 'none' }} />
                <span style={{ flex: 1, minWidth: 0 }}>{r.label}</span>
                <span className="neo-num" style={{ color: 'var(--text)', letterSpacing: 0 }}>{fmt(r.v)}</span>
              </span>
            ))}
          </div>
        </div>
      )}

      <div style={{ flex: '1 1 260px', minWidth: 0, alignSelf: 'stretch', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: 12 }}>
        {list === null ? null : active.length === 0 ? (
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'flex-start', justifyContent: 'center', gap: 10 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('neon.campaigns.none')}</span>
            <Link href="/broadcasts/new" className="nw-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 14px', borderRadius: 999, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>
              <Icon name="add" size={16} />{t('neon.campaigns.new')}
            </Link>
          </div>
        ) : (
          active.slice(0, 3).map((b, i) => <Row key={b.id} b={b} now={now} delay={0.1 + i * 0.06} />)
        )}
      </div>
      </div>
    </Glass>
  );
}
