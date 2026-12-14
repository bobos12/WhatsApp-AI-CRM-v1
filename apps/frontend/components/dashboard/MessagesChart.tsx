'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MessagePoint } from '@/stores/stats-store';
import { Glass } from '@/components/neon/glass';
import { fmt } from '@/components/neon/primitives';
import { useSeries, niceMax } from './data';
import { dailyBars, weeklyBars, firstBusy, nextBusy, type Bar } from './shared';

const ON_BG = 'linear-gradient(180deg, #B6FFDF 0%, #3DF5A6 60%, rgba(61,245,166,.35) 100%)';
const OFF_BG = 'linear-gradient(180deg, rgba(61,245,166,.42) 0%, rgba(61,245,166,.06) 100%)';

/**
 * Which bar is highlighted: it moves to the next busy day every 3 seconds
 * until the person picks one.
 */
function useActiveBar(bars: Bar[]) {
  const [active, setActive] = useState(-1);
  const [user, setUser] = useState(false);
  const sig = bars.map((b) => b.key).join(',');
  useEffect(() => { setActive(firstBusy(bars)); }, [sig]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (user || bars.length < 2) return;
    const id = setInterval(() => setActive((i) => nextBusy(bars, i)), 3000);
    return () => clearInterval(id);
  }, [user, bars]);
  return [active, (i: number) => { setActive(i); setUser(true); }] as const;
}

const PERIOD_DAYS = [null, 28, 84] as const;

/** Desktop: seven days (or weeks), a tooltip on the selected bar, three ranges. */
export default function MessagesChart({ week }: { week: MessagePoint[] | null }) {
  const { t, i18n } = useTranslation('dashboard');
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const [period, setPeriod] = useState(0);
  const longer = useSeries(PERIOD_DAYS[period]);

  const bars = useMemo(() => {
    if (period === 0) return week ? dailyBars(week, lang, t('neon.chart.today')) : [];
    return longer ? weeklyBars(longer, lang, t) : [];
  }, [period, week, longer, lang, t]);
  const [active, pick] = useActiveBar(bars);
  const top = niceMax(Math.max(0, ...bars.map((b) => b.total)));
  const ticks = [4, 3, 2, 1, 0].map((k) => fmt((top / 4) * k));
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
      <div style={{ display: 'flex', gap: 12 }}>
        <div className="neo-num" aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: 220, paddingBottom: 28, fontSize: 11, color: 'var(--dim)', letterSpacing: 0 }}>
          {ticks.map((v, i) => <span key={i}>{v}</span>)}
        </div>
        <div style={{ flex: 1, display: 'flex', gap: 6, height: 248, minWidth: 0 }}>
          {bars.map((b, i) => {
            const on = active === i;
            const pct = Math.max(4, (b.total / top) * 100);
            return (
              <button
                key={`${period}-${b.key}`}
                type="button"
                onClick={() => pick(i)}
                aria-label={t('neon.chart.bar', { day: b.day, n: fmt(b.total) })}
                aria-pressed={on}
                style={{ position: 'relative', flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 10, border: 0, background: 'transparent', padding: 0, cursor: 'pointer', font: 'inherit' }}
              >
                {on && (
                  <span style={{ position: 'absolute', top: `${Math.max(0, 220 - pct * 2.2 - 62).toFixed(0)}px`, zIndex: 2, display: 'flex', flexDirection: 'column', gap: 2, padding: '8px 12px', borderRadius: 12, background: 'var(--card2)', border: '1px solid var(--line2)', boxShadow: '0 12px 30px rgba(0,0,0,.5)', whiteSpace: 'nowrap', color: 'var(--text)', fontSize: 12 }}>
                    <span><span style={{ color: 'var(--accT)' }}>●</span> <span className="neo-num" style={{ fontSize: 14, letterSpacing: 0 }}>{fmt(b.total)}</span> {t('neon.chart.messages')}</span>
                    <span style={{ color: 'var(--muted)', fontSize: 11 }}>{t('neon.chart.sent', { n: fmt(b.sent) })} · {t('neon.chart.recv', { n: fmt(b.recv) })}</span>
                  </span>
                )}
                <span
                  className="neo-grow neo-barx"
                  style={{ width: 30, maxWidth: '70%', height: `${(pct * 2.2).toFixed(0)}px`, borderRadius: 999, background: on ? ON_BG : OFF_BG, boxShadow: on ? '0 0 28px rgba(61,245,166,.55)' : 'none', animationDelay: `${(0.35 + i * 0.07).toFixed(2)}s` }}
                />
                <span style={{ fontSize: 12, color: on ? 'var(--text)' : 'var(--muted)', whiteSpace: 'nowrap' }}>{period === 0 ? b.day : b.short}</span>
              </button>
            );
          })}
        </div>
      </div>
    </Glass>
  );
}

/** Phone: seven slim bars and a summary row for the selected day. */
export function MobileChart({ week }: { week: MessagePoint[] | null }) {
  const { t, i18n } = useTranslation('dashboard');
  const lang = i18n.language.startsWith('ar') ? 'ar' : 'en';
  const bars = useMemo(() => (week ? dailyBars(week, lang, t('neon.chart.today')) : []), [week, lang, t]);
  const [active, pick] = useActiveBar(bars);
  const top = niceMax(Math.max(0, ...bars.map((b) => b.total)));
  const total = bars.reduce((n, b) => n + b.total, 0);
  const sel = bars[active];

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
      <div style={{ position: 'relative', display: 'flex', gap: 4, height: 170 }}>
        {bars.map((b, i) => {
          const on = active === i;
          return (
            <button
              key={b.key}
              type="button"
              onClick={() => pick(i)}
              aria-label={t('neon.chart.bar', { day: b.day, n: fmt(b.total) })}
              aria-pressed={on}
              style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', gap: 8, border: 0, background: 'transparent', padding: 0, font: 'inherit', cursor: 'pointer' }}
            >
              <span
                className="neo-growm"
                style={{ width: 22, height: `${Math.max(6, (b.total / top) * 140).toFixed(0)}px`, borderRadius: 999, background: on ? 'linear-gradient(180deg, #B6FFDF, #3DF5A6 60%, rgba(61,245,166,.35))' : 'linear-gradient(180deg, rgba(61,245,166,.42), rgba(61,245,166,.06))', boxShadow: on ? '0 0 24px rgba(61,245,166,.55)' : 'none', animationDelay: `${(0.3 + i * 0.07).toFixed(2)}s` }}
              />
              <span style={{ fontSize: 10, color: on ? 'var(--text)' : 'var(--muted)', whiteSpace: 'nowrap' }}>{b.short}</span>
            </button>
          );
        })}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '10px 12px', borderRadius: 14, background: 'var(--card2)', fontSize: 12 }}>
        <span>{sel?.day ?? '—'}</span>
        <span>
          <span className="neo-num" style={{ color: 'var(--accT)', fontSize: 14, letterSpacing: 0 }}>{fmt(sel?.total ?? 0)}</span> {t('neon.chart.messages')} · <span style={{ color: 'var(--muted)' }}>{t('neon.chart.sent', { n: fmt(sel?.sent ?? 0) })} · {t('neon.chart.recv', { n: fmt(sel?.recv ?? 0) })}</span>
        </span>
      </div>
    </Glass>
  );
}
