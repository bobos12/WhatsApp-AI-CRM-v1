'use client';

import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { Glass } from '@/components/neon/glass';
import { Icon, Badge, TINT, FILL_ON, fmt, type Tint } from '@/components/neon/primitives';
import type { TemplateRow } from './data';

/** Phone home: the workspace pages that aren't bottom-nav tabs. */
export function QuickLinks({ leadsBadge }: { leadsBadge: string | false }) {
  const { t } = useTranslation('sidebar');
  const items: { key: string; label: string; href: string; d: string; c: Tint; badge?: string | false }[] = [
    { key: 'contacts', label: t('nav.contacts'), href: '/contacts', d: 'group', c: 'b' },
    { key: 'leads', label: t('neon.mobile.leads'), href: '/leads', d: 'person_search', c: 'y', badge: leadsBadge },
    { key: 'deals', label: t('nav.deals'), href: '/deals', d: 'handshake', c: 't' },
    { key: 'tasks', label: t('nav.tasks'), href: '/tasks', d: 'task_alt', c: 'r' },
  ];
  return (
    <Glass
      as="section"
      glass="quick"
      className="neo-rise"
      style={{ position: 'relative', animationDelay: '.12s', padding: '14px 10px', borderRadius: 24, background: 'var(--card)', border: '1px solid var(--line)', display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 4 }}
    >
      {items.map((q) => (
        <Link
          key={q.key}
          href={q.href}
          className="neo-tile"
          style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, padding: '10px 2px', borderRadius: 16, color: 'var(--text)', textDecoration: 'none', fontSize: 11, textAlign: 'center' }}
        >
          <span style={{ width: 46, height: 46, borderRadius: '50%', background: TINT[q.c][0], color: TINT[q.c][1], display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name={q.d} size={24} fv={FILL_ON} />
          </span>
          {q.label}
          {q.badge && <Badge value={q.badge} />}
        </Link>
      ))}
    </Glass>
  );
}

const STEP_BADGE = { width: 18, height: 18, borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, letterSpacing: 0 } as const;
const STEP = { flex: 1, display: 'flex', alignItems: 'center', gap: 6, padding: '8px 10px', borderRadius: 12, background: 'var(--card2)' } as const;

/** Phone home: who a campaign can reach, its three steps, and the way in. */
export function BroadcastCard({ audience }: { audience: number | null }) {
  const { t } = useTranslation('dashboard');
  return (
    <Glass
      as="article"
      glass="cast"
      className="neo-rise"
      style={{ position: 'relative', animationDelay: '.24s', padding: 16, borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 14 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(61,245,166,.12)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="campaign" size={22} fv="'FILL' 1, 'wght' 500" />
          </span>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <h2 style={{ margin: 0, fontSize: 16, fontWeight: 400 }}>{t('neon.broadcast.title')}</h2>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {t('neon.broadcast.audience')} <span className="neo-num" style={{ color: 'var(--text)', letterSpacing: 0 }}>{audience === null ? '—' : fmt(audience)}</span> {t('neon.broadcast.contacts')}
            </span>
          </div>
        </div>
        <Link href="/broadcasts" style={{ fontSize: 12, color: 'var(--muted)', textDecoration: 'none' }}>{t('neon.broadcast.history')}</Link>
      </div>
      <div aria-hidden="true" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--muted)' }}>
        <span style={STEP}><span className="neo-num" style={{ ...STEP_BADGE, background: '#3DF5A6', color: '#062417' }}>1</span>{t('neon.broadcast.template')}</span>
        <span style={STEP}><span className="neo-num" style={{ ...STEP_BADGE, background: 'var(--card3)', color: 'var(--text)' }}>2</span>{t('neon.broadcast.audienceStep')}</span>
        <span style={STEP}><span className="neo-num" style={{ ...STEP_BADGE, background: 'var(--card3)', color: 'var(--text)' }}>3</span>{t('neon.broadcast.send')}</span>
      </div>
      <Link href="/broadcasts/new" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 48, borderRadius: 999, background: '#3DF5A6', color: '#062417', fontWeight: 600, textDecoration: 'none' }}>
        <Icon name="campaign" size={20} fv="'FILL' 1, 'wght' 500" />
        {t('neon.broadcast.start')}
      </Link>
    </Glass>
  );
}

/** Approval state → label key and tint. */
function approval(s: TemplateRow['metaStatus']): { key: string; c: Tint | 'red' } {
  switch (s) {
    case 'APPROVED': return { key: 'approved', c: 'g' };
    case 'PENDING': return { key: 'pending', c: 'y' };
    case 'REJECTED': case 'DISABLED': return { key: 'rejected', c: 'red' };
    case 'PAUSED': return { key: 'paused', c: 'y' };
    default: return { key: 'draft', c: 'b' };
  }
}

/** Phone home: the newest WhatsApp templates and their approval state. */
export function TemplatesCard({ templates }: { templates: TemplateRow[] | null }) {
  const { t } = useTranslation('dashboard');
  const { t: tTpl } = useTranslation('templates');
  const list = (templates ?? []).slice(0, 3);
  return (
    <Glass
      as="article"
      glass="tpl"
      className="neo-rise"
      style={{ position: 'relative', animationDelay: '.26s', paddingBlock: 16, paddingInlineStart: 16, paddingInlineEnd: 0, borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingInlineEnd: 16 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(200,255,138,.10)', color: 'var(--limeT)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="article" size={22} fv="'FILL' 1, 'wght' 500" />
          </span>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 400 }}>{t('neon.templates.title')}</h2>
        </div>
        <Link href="/templates" style={{ fontSize: 12, color: 'var(--muted)', textDecoration: 'none' }}>{t('neon.templates.all')}</Link>
      </div>
      <div className="neo-noscroll" style={{ display: 'flex', gap: 10, overflowX: 'auto' }}>
        {list.map((tp) => {
          const a = approval(tp.metaStatus);
          const [bg, fg] = a.c === 'red' ? ['rgba(255,122,107,.12)', 'var(--redT)'] : TINT[a.c];
          const kind = tp.category ? tTpl(`categories.${tp.category}`, { defaultValue: tp.category }) : '';
          return (
            <Link key={tp.id} href="/templates" className="neo-tile" style={{ flex: 'none', width: 168, padding: 12, borderRadius: 18, background: 'var(--card2)', display: 'flex', flexDirection: 'column', gap: 8, color: 'var(--text)', textDecoration: 'none', boxSizing: 'border-box' }}>
              <span style={{ alignSelf: 'flex-start', display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, padding: '2px 8px', borderRadius: 999, background: bg, color: fg }}>
                <span className="neo-live" style={{ width: 5, height: 5, borderRadius: '50%', background: fg, color: fg }} />
                {t(`neon.templates.${a.key}`)}
              </span>
              <bdi style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{tp.name}</bdi>
              {kind && <span style={{ fontSize: 11, color: 'var(--muted)' }}>{kind}</span>}
            </Link>
          );
        })}
        <Link href="/templates/builder" className="neo-tile" style={{ flex: 'none', width: 110, minHeight: 92, marginInlineEnd: 16, borderRadius: 18, border: '1px dashed var(--line2)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 6, color: 'var(--muted)', fontSize: 12, textDecoration: 'none' }}>
          <Icon name="add" size={22} fv="'wght' 500" />
          {t('neon.templates.new')}
        </Link>
      </div>
    </Glass>
  );
}
