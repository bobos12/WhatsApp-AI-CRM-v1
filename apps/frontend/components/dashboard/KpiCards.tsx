'use client';

import { useTranslation } from 'react-i18next';
import { useRouter } from 'next/navigation';
import type { OverviewData } from '@/stores/stats-store';
import { Glass } from '@/components/neon/glass';
import { fmt } from '@/components/neon/primitives';
import { CHIP } from './shared';

type Kpi = { key: string; label: string; value: string; chip: string; c: readonly [string, string]; href: string };

/** The four numbers, counting up once on load. */
export function useKpis(o: OverviewData | null, e: number, weekTotal: number): Record<'open' | 'today' | 'hot' | 'contacts', Kpi> {
  const { t } = useTranslation('dashboard');
  const v = (n: number | undefined) => (o ? fmt((n ?? 0) * e) : '—');
  const open = o?.openConversations ?? 0;
  const waiting = Math.min(o?.unansweredConversations ?? 0, open);
  const pct = open > 0 ? Math.round(((open - waiting) / open) * 100) : 100;
  return {
    open: { key: 'open', label: t('neon.kpi.open'), value: v(o?.openConversations), chip: t('neon.kpi.replied', { pct }), c: CHIP.G, href: '/conversations' },
    today: { key: 'today', label: t('neon.kpi.today'), value: v(o?.todayMessages), chip: t('neon.kpi.week', { n: fmt(weekTotal) }), c: CHIP.B, href: '/conversations' },
    hot: { key: 'hot', label: t('neon.kpi.hot'), value: v(o?.hotLeads), chip: t('neon.kpi.ready'), c: CHIP.Y, href: '/leads' },
    contacts: { key: 'contacts', label: t('neon.kpi.contacts'), value: v(o?.totalContacts), chip: t('neon.kpi.newToday', { n: fmt(o?.newContactsToday ?? 0) }), c: CHIP.P, href: '/contacts' },
  };
}

const DELAYS = ['.05s', '.1s', '.15s', '.2s'];

/** Makes a KPI card open its page, by click or keyboard. */
function useGo() {
  const router = useRouter();
  return (href: string) => ({
    role: 'link' as const, tabIndex: 0, onClick: () => router.push(href),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter') router.push(href); },
  });
}

/** Desktop: a responsive row of glass cards. */
export function KpiCards({ kpis }: { kpis: Kpi[] }) {
  const go = useGo();
  return (
    <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
      {kpis.map((k, n) => (
        <Glass
          key={k.key}
          as="article"
          glass={`kpi${n}`}
          {...go(k.href)}
          className="neo-card neo-rise neo-sweep neo-hit"
          style={{ position: 'relative', animationDelay: DELAYS[n], padding: '18px 20px', borderRadius: 18, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{k.label}</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="neo-num" style={{ fontSize: 28, fontWeight: 500 }}>{k.value}</span>
            <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, background: k.c[0], color: k.c[1] }}>{k.chip}</span>
          </div>
        </Glass>
      ))}
    </section>
  );
}

/** Phone: a two-by-two grid, all four visible at once. */
export function KpiStrip({ kpis }: { kpis: Kpi[] }) {
  const go = useGo();
  return (
    <section style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
      {kpis.map((k, n) => (
        <Glass
          key={k.key}
          as="article"
          glass={`kpi${n}`}
          {...go(k.href)}
          className="neo-rise neo-sweep neo-hit"
          style={{ position: 'relative', animationDelay: DELAYS[n], minWidth: 0, padding: 14, borderRadius: 18, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 6 }}
        >
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{k.label}</span>
          <span className="neo-num" style={{ fontSize: 26, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis' }}>{k.value}</span>
          <span style={{ alignSelf: 'flex-start', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 10, padding: '2px 8px', borderRadius: 999, background: k.c[0], color: k.c[1] }}>{k.chip}</span>
        </Glass>
      ))}
    </section>
  );
}
