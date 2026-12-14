'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '@/lib/api';
import { formatPhone } from '@/lib/phone';
import { billingAccountsUrl, paymentMethodsUrl, type SendingStatus } from '@/lib/meta-billing';
import { useWhatsAppConnection } from '@/components/whatsapp/WhatsAppConnectProvider';
import { Glass } from '@/components/neon/glass';
import { Icon, fmt } from '@/components/neon/primitives';
import { CHIP } from './shared';

interface Usage {
  days: number;
  currency: string | null;
  totalCost: number;
  totalVolume: number;
  categories: { category: string; volume: number; cost: number }[];
}
interface Check { id: string; status: 'ok' | 'warn' | 'fail' | 'skip'; code: string; detail?: string }
interface Report { checks: Check[]; ready: boolean; checkedAt: string }

const DAYS = 30;
const CARD: CSSProperties = { position: 'relative', borderRadius: 22, background: 'var(--card)', border: '1px solid var(--line)', boxSizing: 'border-box', minWidth: 0 };
const BTN: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 40, padding: '0 16px', borderRadius: 999, fontSize: 13, textDecoration: 'none', whiteSpace: 'nowrap', cursor: 'pointer', font: 'inherit', boxSizing: 'border-box' };

/** Sending status, 30-day spend and Meta's health checks for the number. */
function useBilling(enabled: boolean) {
  const [status, setStatus] = useState<SendingStatus | null>(null);
  const [usage, setUsage] = useState<Usage | null | 'error'>(null);
  const [report, setReport] = useState<Report | null>(null);
  const load = useCallback(async (fresh = false) => {
    const q = fresh ? '?fresh=1' : '';
    await Promise.all([
      api.get<SendingStatus>(`/api/channel/sending-status${q}`).then(setStatus).catch(() => {}),
      api.get<Usage>(`/api/channel/usage?days=${DAYS}`).then(setUsage).catch(() => setUsage('error')),
      api.get<Report>(`/api/channel/health${q}`).then(setReport).catch(() => {}),
    ]);
  }, []);
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);
  return { status, usage, report, reload: load };
}

function money(n: number, currency: string | null) {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency ?? ''}`.trim();
  }
}

/** The WhatsApp account ID, in groups of four like a card number. */
const grouped = (id: string) => id.replace(/\s+/g, '').match(/.{1,4}/g)?.join(' ') ?? id;

/** Fees, payment and number health: managers only, once a number is linked. */
export default function WhatsAppBilling({ phone = false }: { phone?: boolean }) {
  const { configured, status: wa } = useWhatsAppConnection();
  const { status, usage, report, reload } = useBilling(configured);
  if (!configured || !status?.connected) return null;
  return (
    <section style={{ display: 'flex', flexWrap: 'wrap', gap: 14, flexDirection: phone ? 'column' : 'row' }}>
      <FeesCard status={status} usage={usage} reload={reload} phone={phone} />
      <HealthCard report={report} live={wa === 'connected'} phone={phone} />
    </section>
  );
}

function FeesCard({ status, usage, reload, phone }: { status: SendingStatus; usage: Usage | null | 'error'; reload: (fresh?: boolean) => Promise<void>; phone: boolean }) {
  const { t } = useTranslation('whatsapp');
  const { t: tn } = useTranslation('dashboard');
  const { verifiedName } = useWhatsAppConnection();
  const [checking, setChecking] = useState(false);
  const [copied, setCopied] = useState(false);
  const blocked = status.blocked;
  const u = usage && usage !== 'error' ? usage : null;
  const cats = u ? [...u.categories].sort((a, b) => b.cost - a.cost) : [];
  const top = cats.slice(0, 2);
  while (top.length < 2) top.push({ category: top.length ? 'UTILITY' : 'MARKETING', volume: 0, cost: 0 });
  const totalVol = Math.max(1, u?.totalVolume ?? 0);

  const copy = async () => {
    if (!status.wabaId) return;
    try {
      await navigator.clipboard.writeText(status.wabaId);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch { /* clipboard blocked — the ID is visible on the card */ }
  };
  const recheck = async () => {
    setChecking(true);
    await reload(true);
    setChecking(false);
  };

  return (
    <Glass
      as="article"
      glass="fees"
      className="neo-card neo-rise"
      style={{ ...CARD, animationDelay: '.48s', flex: phone ? 'none' : '2 1 600px', padding: phone ? 16 : '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}
    >
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{tn('neon.fees.title')}</h2>
          <span style={{ fontSize: 12, color: blocked ? CHIP.R[1] : 'var(--muted)' }}>{blocked ? t('billing.blockedBody') : t('billing.okBody')}</span>
        </div>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, padding: '3px 10px', borderRadius: 999, background: blocked ? CHIP.R[0] : 'rgba(61,245,166,.12)', color: blocked ? CHIP.R[1] : 'var(--accT)' }}>
          <span className={blocked ? 'neo-blink' : 'neo-live'} style={{ width: 6, height: 6, borderRadius: '50%', background: blocked ? CHIP.R[1] : '#3DF5A6', color: 'var(--accT)' }} />
          {blocked ? t('billing.blocked') : t('billing.ok')}
        </span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 18 }}>
        {/* The account as a payment card: the ID to look for on Meta's list. */}
        <div
          aria-label={t('billing.accountId')}
          style={{
            position: 'relative', flex: phone ? '1 1 100%' : '0 1 300px', minWidth: 240, aspectRatio: '1.6', boxSizing: 'border-box', padding: 18, borderRadius: 18, overflow: 'hidden',
            background: blocked ? 'linear-gradient(135deg, #3A1512 0%, #1A0B0A 100%)' : 'linear-gradient(135deg, #0F3D2A 0%, #0A2219 55%, #06130E 100%)',
            border: `1px solid ${blocked ? 'rgba(255,122,107,.35)' : 'rgba(61,245,166,.35)'}`, color: '#EFFFF7',
            boxShadow: blocked ? '0 18px 40px -18px rgba(255,122,107,.45)' : '0 18px 40px -18px rgba(61,245,166,.5)',
            display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
          }}
        >
          <span aria-hidden="true" style={{ position: 'absolute', width: 220, height: 220, borderRadius: '50%', insetInlineEnd: -80, top: -90, background: 'radial-gradient(circle, rgba(61,245,166,.25), transparent 65%)' }} />
          <div style={{ position: 'relative', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 13, fontWeight: 600, fontFamily: 'var(--neo-font-num), sans-serif' }}>WhatsApp Business</span>
            <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 999, background: 'rgba(61,245,166,.18)', color: '#7DFFC7' }}>{blocked ? t('panel.notSending') : t('panel.connected')}</span>
          </div>
          <span aria-hidden="true" style={{ position: 'relative', width: 38, height: 28, borderRadius: 6, background: 'linear-gradient(135deg, #E9D9A6, #B89A52)', boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.25)' }} />
          <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <bdi dir="ltr" className="neo-num" style={{ fontSize: 19, fontWeight: 500, letterSpacing: '.06em', textAlign: 'left' }}>{status.wabaId ? grouped(status.wabaId) : '—'}</bdi>
            <div dir="ltr" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 8, fontSize: 10, opacity: 0.85 }}>
              <span style={{ textTransform: 'uppercase', letterSpacing: '.08em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>WABA · {verifiedName || '—'}</span>
              <span style={{ fontSize: 13, fontWeight: 600, fontFamily: 'var(--neo-font-num), sans-serif' }}>Meta</span>
            </div>
          </div>
        </div>

        {/* This month's spend, split by message category. */}
        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('usage.total')}</span>
          {usage === 'error' ? (
            <span style={{ fontSize: 13, color: 'var(--muted)' }}>{t('usage.error')}</span>
          ) : (
            <>
              <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
                <span className="neo-num" style={{ fontSize: 34, fontWeight: 500 }}>{u ? money(u.totalCost, u.currency) : '—'}</span>
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>{tn('neon.fees.period', { n: fmt(u?.totalVolume ?? 0), days: DAYS })}</span>
              </div>
              <div aria-hidden="true" style={{ display: 'flex', gap: 3, height: 8, borderRadius: 999, overflow: 'hidden', background: 'var(--line)' }}>
                {cats.map((c, i) => c.volume > 0 && (
                  <span key={c.category} className="neo-barx" style={{ height: '100%', width: `${(c.volume / totalVol) * 100}%`, background: i === 0 ? '#3DF5A6' : 'rgba(61,245,166,.45)' }} />
                ))}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                {top.map((c, i) => {
                  const pct = u && u.totalVolume > 0 ? Math.round((c.volume / u.totalVolume) * 100) : 0;
                  return (
                    <div key={c.category} style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--card2)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                        <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: 3, background: i === 0 ? '#3DF5A6' : 'rgba(61,245,166,.45)' }} />
                        {t(`usage.cat.${c.category}`, { defaultValue: c.category })}
                      </span>
                      <span className="neo-num" style={{ fontSize: 18, fontWeight: 500 }}>{money(c.cost, u?.currency ?? null)}</span>
                      <span className="neo-num" style={{ fontSize: 11, color: 'var(--muted)', letterSpacing: 0 }}>{tn('neon.fees.share', { n: fmt(c.volume), pct })}</span>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          <span style={{ fontSize: 11, color: 'var(--dim)' }}>{t('usage.note')}</span>
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <a href={billingAccountsUrl(status.businessId)} target="_blank" rel="noopener noreferrer" className="neo-pill" style={{ ...BTN, border: 0, fontWeight: 600, background: blocked ? '#FF7A6B' : '#3DF5A6', color: blocked ? '#2A0906' : '#062417' }}>
          <Icon name="credit_card" size={18} fv="'wght' 500" />
          {t('billing.payNow')}
        </a>
        <a href={paymentMethodsUrl(status.businessId)} target="_blank" rel="noopener noreferrer" className="neo-pill" style={{ ...BTN, border: '1px solid var(--line2)', color: 'var(--text)' }}>
          <Icon name="wallet" size={18} fv="'wght' 400" />
          {t('billing.cards')}
        </a>
        <button type="button" onClick={recheck} disabled={checking} className="neo-pill" style={{ ...BTN, border: '1px solid var(--line2)', background: 'transparent', color: 'var(--text)', opacity: checking ? 0.6 : 1 }}>
          <Icon name="refresh" size={18} fv="'wght' 400" style={checking ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
          {t('billing.recheck')}
        </button>
        {status.wabaId && (
          <button type="button" onClick={copy} className="neo-pill" style={{ ...BTN, border: '1px solid var(--line2)', background: 'transparent', color: copied ? 'var(--accT)' : 'var(--text)' }}>
            <Icon name={copied ? 'check' : 'content_copy'} size={18} fv="'wght' 400" />
            {copied ? t('billing.copied') : tn('neon.fees.copyId')}
          </button>
        )}
      </div>
    </Glass>
  );
}

const DOT: Record<Check['status'], string> = { ok: '#3DF5A6', warn: '#FFB547', fail: '#FF7A6B', skip: 'var(--dim)' };

function HealthCard({ report, live, phone }: { report: Report | null; live: boolean; phone: boolean }) {
  const { t, i18n } = useTranslation('whatsapp');
  const { t: tn } = useTranslation('dashboard');
  const { connectedPhone, verifiedName, health } = useWhatsAppConnection();
  const quality = health?.qualityRating ?? 'UNKNOWN';
  const limit = health?.messagingLimit ? health.messagingLimit.replace('TIER_', '').replace('UNLIMITED', t('panel.unlimited')) : '—';
  const qc = quality === 'GREEN' ? ['rgba(61,245,166,.12)', 'var(--accT)'] : quality === 'YELLOW' ? CHIP.Y : quality === 'RED' ? CHIP.R : CHIP.B;
  const rows = (report?.checks ?? []).filter((c) => c.id === 'number' || c.id === 'account' || c.id === 'sending');
  const checked = report?.checkedAt ? new Date(report.checkedAt).toLocaleTimeString(i18n.language.startsWith('ar') ? 'ar' : 'en', { hour: '2-digit', minute: '2-digit' }) : null;

  return (
    <Glass
      as="article"
      glass="numhealth"
      className="neo-card neo-rise"
      style={{ ...CARD, animationDelay: '.52s', flex: phone ? 'none' : '1 1 260px', padding: phone ? 16 : '20px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 400 }}>{tn('neon.fees.health')}</h2>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 11, padding: '3px 10px', borderRadius: 999, background: live ? 'rgba(61,245,166,.12)' : CHIP.R[0], color: live ? 'var(--accT)' : CHIP.R[1] }}>
          {live ? t('panel.live') : t('panel.offline')}
        </span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        <bdi dir="ltr" className="neo-num" style={{ fontSize: 18, fontWeight: 500, letterSpacing: 0, textAlign: 'start' }}>{connectedPhone ? formatPhone(connectedPhone) : '—'}</bdi>
        {verifiedName && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('panel.verifiedAs', { name: verifiedName })}</span>}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
        <div style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--card2)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t('panel.quality')}</span>
          <span style={{ alignSelf: 'flex-start', fontSize: 12, fontWeight: 600, padding: '2px 10px', borderRadius: 999, background: qc[0], color: qc[1] }}>{quality === 'UNKNOWN' ? t('panel.notRated') : quality}</span>
        </div>
        <div style={{ padding: '10px 12px', borderRadius: 14, background: 'var(--card2)', border: '1px solid var(--line)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t('panel.limit')}</span>
          <span className="neo-num" style={{ fontSize: 18, fontWeight: 500, letterSpacing: 0 }}>{limit}</span>
        </div>
      </div>
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {rows.map((c) => (
          <li key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: DOT[c.status], boxShadow: c.status === 'ok' ? '0 0 8px rgba(61,245,166,.7)' : 'none' }} />
            <span style={{ flex: 1, minWidth: 0 }}>{t(`health.rows.${c.id}`)}</span>
            <span style={{ fontSize: 11, color: c.status === 'ok' ? 'var(--accT)' : c.status === 'skip' ? 'var(--dim)' : DOT[c.status] }}>
              {c.status === 'ok' ? tn('neon.fees.ok') : t(`health.codes.${c.code}`, { detail: c.detail ?? '', defaultValue: c.code })}
            </span>
          </li>
        ))}
        {!report && <li style={{ fontSize: 12, color: 'var(--muted)' }}>{t('health.checking')}</li>}
      </ul>
      {checked && <span style={{ marginTop: 'auto', fontSize: 11, color: 'var(--dim)' }}>{t('health.checkedAt', { time: checked })}</span>}
    </Glass>
  );
}
