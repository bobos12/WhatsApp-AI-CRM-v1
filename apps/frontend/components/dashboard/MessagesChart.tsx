'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MessagePoint } from '@/stores/stats-store';
import { Glass } from '@/components/neon/glass';
import { fmt } from '@/components/neon/primitives';
import { useSeries, niceMax } from './data';
import { dailyBars, weeklyBars, type Bar } from './shared';

const PERIOD_DAYS = [null, 28, 84] as const;
const SENT_BG = 'linear-gradient(180deg, #8FFFD0 0%, #3DF5A6 100%)';
const RECV_BG = 'rgba(61,245,166,.28)';

function Legend() {
  const { t } = useTranslation('dashboard');
  return (
    <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--muted)' }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: '#3DF5A6' }} />{t('neon.chart.legendSent')}</span>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><i style={{ width: 8, height: 8, borderRadius: 2, background: RECV_BG }} />{t('neon.chart.legendRecv')}</span>
    </div>
  );
}

/**
 * Gridlines, axis and stacked bars, newest first (today at the reading start).
 * With `tooltip`, the active bar shows its numbers above it.
 */
function Plot({ bars, plot, barW, short, active, pinned, setHover, setPinned, tooltip }: {
  bars: Bar[]; plot: number; barW: number; short: boolean; active: number | null; pinned: number | null;
  setHover: (i: number | null) => void; setPinned: (i: number | null) => void; tooltip: boolean;
}) {
  const { t } = useTranslation('dashboard');
  const top = niceMax(Math.max(1, ...bars.map((b) => b.total)));
  const ticks = [4, 3, 2, 1, 0].map((k) => (top / 4) * k);
  const h = (n: number) => (n / top) * plot;
  const gap = barW < 24 ? 4 : 6;
  return (
    <div style={{ display: 'flex', gap: 8 }}>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ position: 'relative', height: plot }} onMouseLeave={() => setHover(null)}>
          {ticks.map((v) => (
            <div key={v} aria-hidden="true" style={{ position: 'absolute', insetInline: 0, bottom: h(v), borderTop: v === 0 ? '1px solid var(--line2)' : '1px dashed var(--line)' }} />
          ))}
          <div style={{ position: 'absolute', inset: 0, display: 'flex', gap }}>
            {bars.map((b, i) => {
              const on = active === i;
              const dim = active !== null && !on;
              const edge = i === 0 ? { insetInlineStart: 0 } : i === bars.length - 1 ? { insetInlineEnd: 0 } : { left: '50%', transform: 'translateX(-50%)' };
              return (
                <button
                  key={b.key}
                  type="button"
                  onMouseEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  onClick={() => setPinned(pinned === i ? null : i)}
                  aria-label={t('neon.chart.bar', { day: b.day, n: fmt(b.total) })}
                  aria-pressed={pinned === i}
                  style={{ position: 'relative', flex: 1, minWidth: 0, height: '100%', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', border: 0, borderRadius: 10, background: on ? 'var(--line)' : 'transparent', padding: 0, cursor: 'pointer', font: 'inherit', transition: 'background .2s' }}
                >
                  <span className="neo-grow" style={{ width: barW, maxWidth: '62%', display: 'flex', flexDirection: 'column', opacity: dim ? 0.4 : 1, transition: 'opacity .2s', animationDelay: `${(0.35 + i * 0.06).toFixed(2)}s` }}>
                    {b.total === 0 ? (
                      <span style={{ height: 2, borderRadius: 2, background: 'var(--line2)' }} />
                    ) : (
                      <>
                        <span style={{ height: Math.max(b.sent ? 2 : 0, h(b.sent)), background: SENT_BG, borderRadius: '6px 6px 0 0', boxShadow: on ? '0 0 22px rgba(61,245,166,.45)' : 'none', transition: 'height .5s, box-shadow .3s' }} />
                        <span style={{ height: Math.max(b.recv ? 2 : 0, h(b.recv)), background: RECV_BG, borderRadius: b.sent ? 0 : '6px 6px 0 0', transition: 'height .5s' }} />
                      </>
                    )}
                  </span>
                  {tooltip && on && (
                    <span style={{ position: 'absolute', bottom: Math.min(plot - 56, h(b.total) + 10), ...edge, zIndex: 2, display: 'flex', flexDirection: 'column', gap: 3, padding: '8px 12px', borderRadius: 12, background: 'var(--card2)', border: '1px solid var(--line2)', boxShadow: '0 12px 30px rgba(0,0,0,.45)', whiteSpace: 'nowrap', color: 'var(--text)', fontSize: 12, textAlign: 'start', pointerEvents: 'none' }}>
                      <span style={{ color: 'var(--muted)', fontSize: 11 }}>{b.day}</span>
                      <span><span className="neo-num" style={{ fontSize: 15, letterSpacing: 0 }}>{fmt(b.total)}</span> {t('neon.chart.messages')}</span>
                      <span style={{ color: 'var(--muted)', fontSize: 11 }}>{t('neon.chart.sent', { n: fmt(b.sent) })} · {t('neon.chart.recv', { n: fmt(b.recv) })}</span>
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
        <div style={{ display: 'flex', gap, marginTop: 8 }}>
          {bars.map((b, i) => (
            <span key={b.key} style={{ flex: 1, minWidth: 0, textAlign: 'center', fontSize: short ? 10 : 12, color: active === i ? 'var(--text)' : 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{short ? b.short : b.day}</span>
          ))}
        </div>
      </div>
      <div className="neo-num" aria-hidden="true" style={{ position: 'relative', width: short ? 22 : 28, height: plot, flexShrink: 0, fontSize: short ? 10 : 11, color: 'var(--dim)', letterSpacing: 0 }}>
        {ticks.map((v) => (
          <span key={v} style={{ position: 'absolute', insetInlineStart: 0, bottom: h(v), transform: 'translateY(50%)' }}>{fmt(v)}</span>
        ))}
      </div>
    </div>
  );
}

/** Desktop: sent and received stacked per day (or week); hover or tap a bar for its numbers. */
export default function MessagesChart({ week }: { week: MessagePoint[] | null }) {
  const { t, i18n } = useTranslation('dashboard');
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [period, setPeriod] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const longer = useSeries(PERIOD_DAYS[period]);

  const bars = useMemo(() => {
    const list = period === 0 ? (week ? dailyBars(week, lang, t('neon.chart.today')) : []) : longer ? weeklyBars(longer, lang, t) : [];
    return [...list].reverse();
  }, [period, week, longer, lang, t]);
  useEffect(() => { setPinned(null); setHover(null); }, [period]);

  const total = bars.reduce((n, b) => n + b.total, 0);
  const periods = [t('neon.chart.periods.week'), t('neon.chart.periods.month'), t('neon.chart.periods.quarter')];

  return (
    <Glass
      as="article"
      glass="chart"
      className="neo-card neo-rise neo-glow-b"
      style={{ position: 'relative', animationDelay: '.25s', flex: '2 1 520px', minWidth: 0, boxSizing: 'border-box', padding: '22px 24px', borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 18 }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{t('neon.chart.title')}</h2>
          <span className="neo-num" style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', letterSpacing: 0 }}>{t('neon.chart.total', { n: fmt(total) })}</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <Legend />
          <div role="group" style={{ display: 'flex', gap: 2, padding: 3, borderRadius: 999, border: '1px solid var(--line)' }}>
            {periods.map((label, i) => (
              <button
                key={label}
                type="button"
                onClick={() => setPeriod(i)}
                aria-pressed={period === i}
                className="neo-pill"
                style={{ height: 30, padding: '0 12px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 12, cursor: 'pointer', background: period === i ? 'var(--text)' : 'transparent', color: period === i ? 'var(--bg)' : 'var(--muted)' }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>
      <Plot key={period} bars={bars} plot={200} barW={28} short={period !== 0} active={hover ?? pinned} pinned={pinned} setHover={setHover} setPinned={setPinned} tooltip />
    </Glass>
  );
}

/** Phone: the same chart, slimmer; the selected day's numbers sit in a row underneath. */
export function MobileChart({ week }: { week: MessagePoint[] | null }) {
  const { t, i18n } = useTranslation('dashboard');
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const bars = useMemo(() => (week ? [...dailyBars(week, lang, t('neon.chart.today'))].reverse() : []), [week, lang, t]);
  const [pinned, setPinned] = useState(0);
  const total = bars.reduce((n, b) => n + b.total, 0);
  const sel = bars[pinned];

  return (
    <Glass
      as="article"
      glass="chart"
      className="neo-rise neo-glow-b"
      style={{ position: 'relative', animationDelay: '.2s', padding: 16, borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 12 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 400 }}>{t('neon.chart.title')}</h2>
        <span className="neo-num" style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', letterSpacing: 0 }}>{t('neon.chart.total', { n: fmt(total) })}</span>
      </div>
      <Legend />
      <Plot bars={bars} plot={140} barW={18} short active={pinned} pinned={pinned} setHover={() => {}} setPinned={(i) => setPinned(i ?? pinned)} tooltip={false} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 14, background: 'var(--card2)', fontSize: 12 }}>
        <span>{sel?.day ?? '—'}</span>
        <span>
          <span className="neo-num" style={{ color: 'var(--accT)', fontSize: 14, letterSpacing: 0 }}>{fmt(sel?.total ?? 0)}</span> {t('neon.chart.messages')} · <span style={{ color: 'var(--muted)' }}>{t('neon.chart.sent', { n: fmt(sel?.sent ?? 0) })} · {t('neon.chart.recv', { n: fmt(sel?.recv ?? 0) })}</span>
        </span>
      </div>
    </Glass>
  );
}
