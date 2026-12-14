'use client';

import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import type { AgentStat, PipelineStats } from '@/stores/stats-store';
import { Glass } from '@/components/neon/glass';
import { fmt, initialsOf } from '@/components/neon/primitives';
import { formatMoney } from '@/lib/format';
import { CHIP, PAL } from './shared';

const CARD = { position: 'relative', borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', boxSizing: 'border-box', minWidth: 0 } as const;
const th = { fontSize: 12, fontWeight: 400, color: 'var(--dim)' } as const;
const money = (n: number) => formatMoney(n, 'en-US', true);

/** Who is carrying what, and how fast they answer. */
export function TeamTable({ agents, manager, phone = false }: { agents: AgentStat[] | null; manager: boolean; phone?: boolean }) {
  const { t } = useTranslation('dashboard');
  const rows = [...(agents ?? [])].sort((a, b) => b.openConversations - a.openConversations).slice(0, 8);

  return (
    <Glass
      as="section"
      glass="team"
      className="neo-card neo-rise"
      style={{ ...CARD, animationDelay: '.5s', flex: phone ? 'none' : '2 1 520px', padding: phone ? '16px 16px 6px' : '20px 24px 8px', display: 'flex', flexDirection: 'column', gap: 8 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{t('today.team.title')}</h2>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('today.team.sub')}</span>
        </div>
        {manager && (
          <Link href="/admin/users" className="neo-link" style={{ display: 'flex', alignItems: 'center', height: 38, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', fontSize: 13, boxSizing: 'border-box', whiteSpace: 'nowrap' }}>
            {t('today.team.manage')}
          </Link>
        )}
      </div>
      <div style={{ overflowX: 'auto' }}>
        <table className="neo-t" style={phone ? { minWidth: 0 } : undefined}>
          <thead>
            <tr>
              <th scope="col" style={{ width: '30%', ...th }}>{t('today.team.agent')}</th>
              <th scope="col" style={{ width: '13%', ...th }}>{t('today.team.open')}</th>
              {!phone && <th scope="col" style={{ width: '13%', ...th }}>{t('today.team.resolved')}</th>}
              {!phone && <th scope="col" style={{ width: '28%', ...th }}>{t('today.team.resolution')}</th>}
              <th scope="col" style={{ width: '16%', ...th }}>{t('today.team.firstResponse')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a, n) => {
              const total = a.openConversations + a.resolvedConversations;
              const rate = total > 0 ? Math.round((a.resolvedConversations / total) * 100) : 0;
              const slow = a.avgFirstResponseMin != null && a.avgFirstResponseMin > 10;
              const [bg, fg] = PAL[n % PAL.length];
              return (
                <tr key={a.agentId}>
                  <th scope="row" style={{ fontWeight: 500 }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, maxWidth: '100%' }}>
                      <span style={{ flex: 'none', width: 30, height: 30, borderRadius: '50%', background: bg, color: fg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontFamily: 'var(--neo-font-num), sans-serif', fontWeight: 600 }}>{initialsOf(a.name || a.email)}</span>
                      <bdi style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name || a.email}</bdi>
                    </span>
                  </th>
                  <td className="neo-num" style={{ fontSize: 14, letterSpacing: 0 }}>{fmt(a.openConversations)}</td>
                  {!phone && <td className="neo-num" style={{ fontSize: 13, letterSpacing: 0, color: 'var(--muted)' }}>{fmt(a.resolvedConversations)}</td>}
                  {!phone && <td>
                    <span style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ flex: 1, height: 6, borderRadius: 999, background: 'var(--line)', overflow: 'hidden' }}>
                        <span className="neo-barx" style={{ display: 'block', height: '100%', width: `${rate}%`, borderRadius: 999, background: 'linear-gradient(90deg, rgba(61,245,166,.45), #3DF5A6)' }} />
                      </span>
                      <span className="neo-num" style={{ width: 36, fontSize: 11, letterSpacing: 0, color: 'var(--muted)' }}>{rate}%</span>
                    </span>
                  </td>}
                  <td>
                    {a.avgFirstResponseMin == null ? (
                      <span style={{ color: 'var(--dim)' }}>—</span>
                    ) : (
                      <span className="neo-num" style={{ fontSize: 11, letterSpacing: 0, padding: '3px 10px', borderRadius: 999, background: slow ? CHIP.Y[0] : 'rgba(61,245,166,.1)', color: slow ? CHIP.Y[1] : 'var(--accT)', whiteSpace: 'nowrap' }}>
                        {t('today.team.min', { n: a.avgFirstResponseMin.toFixed(a.avgFirstResponseMin < 10 ? 1 : 0) })}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
            {agents !== null && rows.length === 0 && (
              <tr>
                <td colSpan={phone ? 3 : 5} style={{ color: 'var(--muted)', fontSize: 13, textAlign: 'center', padding: '22px 12px' }}>{t('today.team.empty')}</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Glass>
  );
}

const STAGE_FILL: Record<string, string> = {
  NEW: 'rgba(61,245,166,.22)',
  INTERESTED: 'rgba(61,245,166,.45)',
  NEGOTIATION: 'rgba(61,245,166,.7)',
  CLOSED: '#3DF5A6',
};

/** Deals by stage: open value, win rate and one bar split by stage. */
export function PipelineCard({ stats, phone = false }: { stats: PipelineStats | null; phone?: boolean }) {
  const { t } = useTranslation('dashboard');
  const { t: td } = useTranslation('deals');
  const stages = stats?.stages ?? [];
  const total = Math.max(1, stages.reduce((s, x) => s + x.count, 0));
  const empty = stats !== null && stats.totalDeals === 0;

  return (
    <Glass
      as="article"
      glass="pipeline"
      className="neo-card neo-rise"
      style={{ ...CARD, animationDelay: '.55s', flex: phone ? 'none' : '1 1 280px', padding: phone ? 16 : '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{t('today.pipeline.title')}</h2>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('today.pipeline.sub')}</span>
        </div>
        <Link href="/deals" className="neo-link" style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{t('today.pipeline.cta')}</Link>
      </div>

      {empty ? (
        <span style={{ fontSize: 13, color: 'var(--muted)', textAlign: 'center', padding: '20px 0' }}>{t('today.pipeline.empty')}</span>
      ) : (
        <>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('today.pipeline.openValue')}</span>
              <span className="neo-num" style={{ fontSize: 26, fontWeight: 500 }}>{stats ? money(stats.openValue) : '—'}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-end' }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('today.pipeline.winRate')}</span>
              <span className="neo-num" style={{ fontSize: 26, fontWeight: 500, color: 'var(--accT)' }}>{stats ? `${stats.conversionRate}%` : '—'}</span>
            </div>
          </div>
          <div aria-hidden="true" style={{ display: 'flex', gap: 3, height: 10, borderRadius: 999, overflow: 'hidden', background: 'var(--line)' }}>
            {stages.map(({ stage, count }) => count > 0 && (
              <span key={stage} className="neo-barx" style={{ height: '100%', width: `${(count / total) * 100}%`, background: STAGE_FILL[stage] ?? 'var(--line2)' }} />
            ))}
          </div>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
            {stages.map(({ stage, count, value }) => (
              <li key={stage} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 3, background: STAGE_FILL[stage] ?? 'var(--line2)' }} />
                <span style={{ flex: 1, minWidth: 0, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{td(`stages.${stage}`, { defaultValue: stage })}</span>
                <span className="neo-num" style={{ width: 32, letterSpacing: 0 }}>{fmt(count)}</span>
                <span className="neo-num" style={{ width: 72, letterSpacing: 0, color: 'var(--muted)', textAlign: 'end' }}>{money(value)}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </Glass>
  );
}
