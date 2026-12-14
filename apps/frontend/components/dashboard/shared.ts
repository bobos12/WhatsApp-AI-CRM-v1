import type { TFunction } from 'i18next';
import type { MessagePoint } from '@/stores/stats-store';
import { dayOf } from './data';

/** Avatar palettes, in the order the design rotates them. */
export const PAL: [string, string][] = [
  ['var(--card2)', 'var(--text)'],
  ['var(--ambBg)', 'var(--ambT)'],
  ['var(--accBg2)', 'var(--mintT)'],
  ['var(--ambBg)', 'var(--ambT)'],
  ['var(--accBg)', 'var(--accT)'],
];

/** Chip colours: background, text. */
export const CHIP = {
  G: ['rgba(61,245,166,.14)', 'var(--accT)'],
  Y: ['rgba(255,181,71,.12)', 'var(--ambT)'],
  P: ['rgba(200,255,138,.10)', 'var(--limeT)'],
  B: ['var(--line)', 'var(--text)'],
  R: ['rgba(255,122,107,.12)', 'var(--redT)'],
} as const;

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Late after three days without a reply; waiting after one; new before that. */
export type WaitState = 'late' | 'pending' | 'new';
export function waitState(ms: number): WaitState {
  return ms > 3 * DAY ? 'late' : ms > DAY ? 'pending' : 'new';
}

/** "4 أيام", "يوم", "3 ساعات"… */
export function waitLabel(ms: number, t: TFunction): string {
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return t('neon.dur.now');
  if (mins < 60) return t('neon.dur.m', { count: mins });
  const hours = Math.floor(mins / 60);
  if (hours < 24) return t('neon.dur.h', { count: hours });
  return t('neon.dur.d', { count: Math.floor(hours / 24) });
}

export interface Bar { key: string; day: string; short: string; sent: number; recv: number; total: number }

/** One bar per day; the last one is "today". */
export function dailyBars(series: MessagePoint[], lang: string, today: string): Bar[] {
  const long = new Intl.DateTimeFormat(lang, { weekday: 'long' });
  const narrow = new Intl.DateTimeFormat(lang, { weekday: lang.startsWith('ar') ? 'narrow' : 'short' });
  return series.map((p, i) => {
    const d = dayOf(p.date);
    const last = i === series.length - 1;
    return {
      key: p.date,
      day: last ? today : long.format(d),
      short: last ? today : narrow.format(d),
      sent: p.outgoing, recv: p.incoming, total: p.outgoing + p.incoming,
    };
  });
}

/** Seven-day buckets ending today, for the month and three-month views. */
export function weeklyBars(series: MessagePoint[], lang: string, t: TFunction): Bar[] {
  const out: Bar[] = [];
  const f = new Intl.DateTimeFormat(lang === 'ar' ? 'ar-u-nu-latn' : 'en-US', { day: 'numeric', month: 'numeric' });
  for (let end = series.length; end > 0; end -= 7) {
    const chunk = series.slice(Math.max(0, end - 7), end);
    const from = f.format(dayOf(chunk[0].date));
    const to = f.format(dayOf(chunk[chunk.length - 1].date));
    const sent = chunk.reduce((n, p) => n + p.outgoing, 0);
    const recv = chunk.reduce((n, p) => n + p.incoming, 0);
    out.unshift({ key: chunk[0].date, day: t('neon.chart.range', { from, to }), short: from, sent, recv, total: sent + recv });
  }
  return out;
}

/** Index of the first bar with traffic, else the last. */
export function firstBusy(bars: Bar[]): number {
  const i = bars.findIndex((b) => b.total > 0);
  return i >= 0 ? i : Math.max(0, bars.length - 1);
}

/** The next bar with traffic after `i` (wrapping), for the auto-cycle. */
export function nextBusy(bars: Bar[], i: number): number {
  const busy = bars.map((b, n) => (b.total > 0 ? n : -1)).filter((n) => n >= 0);
  const pool = busy.length ? busy : bars.map((_, n) => n);
  const after = pool.find((n) => n > i);
  return after ?? pool[0] ?? 0;
}
