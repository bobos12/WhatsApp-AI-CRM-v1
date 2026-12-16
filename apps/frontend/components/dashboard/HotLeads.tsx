'use client';

import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { Glass } from '@/components/neon/glass';
import { Icon, initialOf } from '@/components/neon/primitives';
import { formatPhone } from '@/lib/phone';
import { leadHref, type HotLead } from './data';

/** The score ring: a dotted orbit, a track and the score arc drawing in once. */
function Ring({ size, score }: { size: number; score: number }) {
  const off = 302 - (302 * Math.max(0, Math.min(100, score))) / 100;
  return (
    <span aria-hidden="true" style={{ position: 'relative', display: 'block', width: size, height: size }}>
      {/* The orbit spins as its own layer, so the arc is never redrawn with it. */}
      <span className="neo-orbit" style={{ position: 'absolute', inset: 0 }}>
        <svg width={size} height={size} viewBox="0 0 120 120" style={{ display: 'block', overflow: 'visible' }}>
          <circle cx="60" cy="60" r="58" fill="none" stroke="rgba(61,245,166,.35)" strokeWidth="1" strokeDasharray="2 7" />
        </svg>
      </span>
      <svg width={size} height={size} viewBox="0 0 120 120" style={{ position: 'absolute', inset: 0, overflow: 'visible' }}>
        <circle cx="60" cy="60" r="48" fill="none" style={{ stroke: 'var(--card3)' }} strokeWidth="14" />
        {score > 0 && (
          <circle className="neo-ring" cx="60" cy="60" r="48" fill="none" stroke="#3DF5A6" strokeWidth="14" strokeLinecap="round" strokeDashoffset={off.toFixed(1)} transform="rotate(-90 60 60)" style={{ filter: 'drop-shadow(0 0 6px rgba(61,245,166,.6))' }} />
        )}
      </svg>
    </span>
  );
}

/** The saved name, unless it has no letters or digits (".", emoji only). */
export const nameOf = (l: HotLead) => {
  const n = (l.contact?.name || '').trim();
  return /[\p{L}\p{N}]/u.test(n) ? n : formatPhone(l.contact?.phone || '');
};

/** One hot lead: who, why, and the score. Opens the chat. */
function LeadLink({ lead: l, isAr }: { lead: HotLead; isAr: boolean }) {
  const name = nameOf(l);
  const note = (isAr ? l.summaryAr || l.summaryEn : l.summaryEn || l.summaryAr) || '';
  return (
    <Link href={leadHref(l)} style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'inherit', textDecoration: 'none' }}>
      <span style={{ flex: 'none', width: 34, height: 34, borderRadius: '50%', background: 'var(--accBg)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 600, fontSize: 13 }}>{initialOf(name)}</span>
      <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        <bdi style={{ fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</bdi>
        {note && <span style={{ fontSize: 12, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}><bdi>{note}</bdi></span>}
      </div>
      <span className="neo-num" style={{ fontSize: 12, color: 'var(--accT)', letterSpacing: 0 }}>{l.score}</span>
    </Link>
  );
}

/** Desktop: the hot-lead count in a score ring, then the top three. */
export default function HotLeads({ count, leads, avg }: { count: string; leads: HotLead[] | null; avg: number }) {
  const { t, i18n } = useTranslation('dashboard');
  const isAr = i18n.language.startsWith('ar');
  const top = avg;
  return (
    <Glass
      as="article"
      glass="leads"
      className="neo-card neo-rise"
      style={{ position: 'relative', animationDelay: '.32s', flex: '1 1 280px', minWidth: 0, boxSizing: 'border-box', padding: '22px 24px', borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{t('neon.leads.title')}</h2>
        <Link href="/leads" className="neo-link" aria-label={t('neon.leads.all')} title={t('neon.leads.all')}>
          <Icon name={isAr ? 'chevron_left' : 'chevron_right'} size={22} fv="'wght' 400" />
        </Link>
      </div>
      <div style={{ position: 'relative', display: 'flex', justifyContent: 'center' }}>
        <Ring size={150} score={top} />
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
          <span className="neo-num" style={{ fontSize: 30, fontWeight: 500 }}>{count}</span>
          <span style={{ fontSize: 11, color: 'var(--text)', lineHeight: 1.2 }}>{t('neon.leads.unit')}</span>
          {top > 0 && <span style={{ fontSize: 10, color: 'var(--muted)', whiteSpace: 'nowrap' }}>{t('neon.leads.score', { score: top })}</span>}
        </div>
      </div>
      {leads && leads.length === 0 && (
        <span style={{ fontSize: 12, color: 'var(--muted)', textAlign: 'center' }}>{t('neon.leads.empty')}</span>
      )}
      {(leads ?? []).map((l) => <LeadLink key={l.id} lead={l} isAr={isAr} />)}
    </Glass>
  );
}

/** Phone: the ring beside one line and a link to the list, then the top three. */
export function HotCard({ count, top, leads }: { count: string; top: number; leads: HotLead[] | null }) {
  const { t, i18n } = useTranslation('dashboard');
  const isAr = i18n.language.startsWith('ar');
  return (
    <Glass
      as="article"
      glass="hot"
      className="neo-rise"
      style={{ position: 'relative', animationDelay: '.16s', display: 'flex', flexDirection: 'column', gap: 14, padding: 16, borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)' }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
        <div style={{ position: 'relative', flex: 'none' }}>
          <Ring size={96} score={top} />
          <span className="neo-num" style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 500 }}>{count}</span>
        </div>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h2 style={{ margin: 0, fontSize: 15, fontWeight: 400 }}>{t('neon.leads.mobileTitle')}</h2>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{top > 0 ? t('neon.leads.mobileSub', { score: top }) : t('neon.leads.empty')}</span>
          <Link href="/leads" style={{ marginTop: 4, alignSelf: 'flex-start', fontSize: 12, color: 'var(--accT)', textDecoration: 'none' }}>{t('neon.leads.viewList')}</Link>
        </div>
      </div>
      {(leads ?? []).map((l) => <LeadLink key={l.id} lead={l} isAr={isAr} />)}
    </Glass>
  );
}
