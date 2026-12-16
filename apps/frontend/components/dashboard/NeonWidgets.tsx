'use client';
/**
 * Neon dashboard widgets: <WhatsAppFees> (with <AccountCard>) and <NumberHealth>.
 * Single file. Needs React 18+, Inter + IBM Plex Sans Arabic + Material Symbols Rounded fonts,
 * the dashboard theme variables (--card --card2 --card3 --line --line2 --text --muted --dim --accT --ambT --redT)
 * and dir="rtl" on the page.
 */
import React, { CSSProperties, useCallback, useEffect, useRef, useState } from 'react';
import { Glass } from '@/components/neon/glass';
import { useTranslation } from 'react-i18next';

// ---------- shared ----------
// Neon logo mark (24×24 viewBox), traced from the brand icon.
export const NEON_LOGO_PATH =
  'M12.92 2.00L12.66 2.09L5.87 8.83L5.35 9.57L5.02 10.27L4.84 10.84L4.71 11.74L4.74 12.61L5.02 13.90L5.52 14.93L6.38 15.96L7.23 16.62L7.93 16.97L9.24 17.30L10.49 17.34L10.77 17.25L10.84 16.90L10.84 13.95L10.77 13.75L10.58 13.64L6.81 13.64L6.62 13.49L6.60 13.31L13.12 6.86L13.18 6.90L13.16 10.10L13.29 10.36L17.19 10.40L17.36 10.51L17.40 10.71L17.23 10.95L10.91 17.12L10.88 21.80L11.06 22.00L11.32 21.93L18.06 15.26L18.63 14.47L18.96 13.79L19.16 13.18L19.29 12.31L19.26 11.39L18.98 10.12L18.46 9.07L17.75 8.19L16.75 7.40L15.54 6.88L14.54 6.70L13.18 6.70L13.18 2.39L13.14 2.20Z';

/** Injects the shared styles once. Rendered by both components. */
const NW_CSS = `/* Shared styles for <WhatsAppFees> and <NumberHealth>.
   Uses the dashboard theme variables (.nd dark / .nl light):
   --card --card2 --card3 --line --line2 --text --muted --dim --accT */

.nw-panel {
  position: relative;
  isolation: isolate;
  background: var(--card);
  border: 1px solid var(--line);
  border-radius: 22px;
  backdrop-filter: blur(22px) saturate(1.8) brightness(1.05);
  -webkit-backdrop-filter: blur(22px) saturate(1.8) brightness(1.05);
  box-sizing: border-box;
  min-width: 0;
}

.nw-num {
  font-family: var(--neo-font-num), Inter, sans-serif;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.03em;
}

.nw-ms {
  font-family: 'Material Symbols Rounded';
  font-weight: normal;
  font-style: normal;
  line-height: 1;
  letter-spacing: normal;
  text-transform: none;
  display: inline-block;
  white-space: nowrap;
  direction: ltr;
  font-feature-settings: 'liga';
  -webkit-font-smoothing: antialiased;
  flex: none;
  user-select: none;
}

/* pulsing status dot */
.nw-live { position: relative; }
.nw-live::after {
  content: '';
  position: absolute;
  inset: -3px;
  border-radius: 50%;
  border: 2px solid currentColor;
  animation: nw-ping 2s ease-out infinite;
}
@keyframes nw-ping { to { transform: scale(2.4); opacity: 0; } }

/* spinner used while a check runs */
.nw-spin { display: inline-block; animation: nw-spin 0.9s linear infinite; }
@keyframes nw-spin { to { rotate: 360deg; } }

/* heartbeat signal line: a window slides over the lit line while the line
   slides back by the same amount, so only transforms move */
.nw-ekg { position: relative; direction: ltr; height: 22px; overflow: hidden; }
.nw-ekg svg { display: block; width: 100%; height: 22px; }
.nw-ekg-win { position: absolute; top: 0; left: 0; width: 25%; height: 100%; overflow: hidden; will-change: transform; animation: nw-ekg-win 2.6s linear infinite; }
.nw-ekg-win > span { display: block; width: 400%; will-change: transform; animation: nw-ekg-line 2.6s linear infinite; }
@keyframes nw-ekg-win { from { transform: translateX(-100%); } to { transform: translateX(400%); } }
@keyframes nw-ekg-line { from { transform: translateX(25%); } to { transform: translateX(-100%); } }

/* shine on the green quality segment */
.nw-qshim {
  position: absolute;
  inset: 0;
  background: linear-gradient(90deg, transparent, rgba(255, 255, 255, 0.85), transparent);
  animation: nw-qshim 2.4s ease-in-out infinite;
}
@keyframes nw-qshim { from { transform: translateX(100%); } to { transform: translateX(-100%); } }

/* buttons: no movement on hover, only color */
.nw-btn { transition: filter 0.2s, background 0.2s; }
.nw-btn:hover { filter: brightness(1.08); }

@media (prefers-reduced-motion: reduce) {
  .nw-live::after, .nw-spin, .nw-ekg-win, .nw-ekg-win > span, .nw-qshim { animation: none !important; }
}
`;
const NeonWidgetStyles = () => <style dangerouslySetInnerHTML={{ __html: NW_CSS }} />;

const Icon = ({ name, size = 18, fill = 0, weight = 400, className = '', style }: { name: string; size?: number; fill?: 0 | 1; weight?: number; className?: string; style?: CSSProperties }) => (
  <span aria-hidden className={`nw-ms ${className}`} style={{ fontSize: size, fontVariationSettings: `'FILL' ${fill}, 'wght' ${weight}`, ...style }}>{name}</span>
);

// ---------- WhatsApp fees & payment ----------
export type FeeLine = {
  label: string;        // e.g. 'تسويق'
  amount: number;       // in the account currency
  messages: number;     // messages in the period
  color: string;        // bar/tile color, e.g. '#3DF5A6'
};

export type WhatsAppFeesProps = {
  accountId: string;          // WABA id, e.g. '1627353694993365'
  holderName: string;         // shown on the card, e.g. 'NEON · AHMED SHARAF'
  sendingActive: boolean;     // Meta allows sending from the number
  currency?: string;          // default '€'
  periodLabel?: string;       // default 'آخر 30 يوماً'
  lines: FeeLine[];           // marketing, service, …
  onPay?: () => void;            // open Meta billing
  onPaymentMethods?: () => void; // open cards & payment methods
  onCheck?: () => void;          // refresh billing status
  helpHref?: string;
  style?: CSSProperties;
};


const fmt = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const groupId = (id: string) => id.replace(/\D/g, '').replace(/(.{4})/g, '$1 ').trim();

/** The account shown as a real ID-1 bank card (85.60 × 53.98 mm, 3.18 mm corners). */
export function AccountCard({ accountId, holderName, sendingActive, width = 340 }: { accountId: string; holderName: string; sendingActive: boolean; width?: number | string }) {
  const { t } = useTranslation('dashboard');
  return (
    <div
      role="img"
      aria-label={t('neon.billing.cardLabel')}
      style={{
        position: 'relative', flex: 'none', width, maxWidth: '100%', aspectRatio: '85.6 / 53.98', height: 'auto', alignSelf: 'flex-start',
        boxSizing: 'border-box', padding: '18px 20px', borderRadius: 13, overflow: 'hidden', color: '#F2F5F4',
        background: 'linear-gradient(135deg, #0F4430 0%, #0A1C15 48%, #050908 100%)',
        border: '1px solid rgba(61,245,166,.28)',
        boxShadow: '0 24px 48px -20px rgba(0,0,0,.7), inset 0 1px 0 rgba(255,255,255,.12)',
        display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
      }}
    >
      <svg aria-hidden viewBox="0 0 24 24" style={{ position: 'absolute', left: -30, bottom: -40, width: 220, height: 220, opacity: 0.08 }}>
        <path d={NEON_LOGO_PATH} fill="#3DF5A6" />
      </svg>
      <span aria-hidden style={{ position: 'absolute', inset: 0, background: 'radial-gradient(120% 80% at 100% 0%, rgba(61,245,166,.22), transparent 55%)' }} />

      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600 }}>
          <svg aria-hidden width="22" height="22" viewBox="0 0 24 24"><path d={NEON_LOGO_PATH} fill="#3DF5A6" /></svg>
          WhatsApp Business
        </span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 24, padding: '0 10px', borderRadius: 999, background: sendingActive ? 'rgba(61,245,166,.16)' : 'rgba(255,181,71,.16)', color: sendingActive ? '#3DF5A6' : '#FFC46B', fontSize: 11, fontWeight: 600 }}>
          <span className="nw-live" style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor', color: 'inherit' }} />
          {sendingActive ? t('neon.billing.sendingOn') : t('neon.billing.sendingOff')}
        </span>
      </div>

      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 10 }}>
        <span aria-hidden style={{ position: 'relative', width: 48, height: 36, borderRadius: 7, overflow: 'hidden', background: 'linear-gradient(135deg, #E9D9A6, #B8975A)', boxShadow: 'inset 0 0 0 1px rgba(0,0,0,.18)' }}>
          <span style={{ position: 'absolute', inset: '11px 0', borderTop: '1px solid rgba(0,0,0,.25)', borderBottom: '1px solid rgba(0,0,0,.25)' }} />
          <span style={{ position: 'absolute', inset: '0 16px', borderLeft: '1px solid rgba(0,0,0,.25)', borderRight: '1px solid rgba(0,0,0,.25)' }} />
        </span>
        <Icon name="contactless" size={22} style={{ color: 'rgba(242,245,244,.7)' }} />
      </div>

      <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', gap: 4 }}>
        <span style={{ fontSize: 10, color: 'rgba(242,245,244,.6)' }}>{t('neon.billing.accountNumber')}</span>
        <span className="nw-num" dir="ltr" style={{ fontSize: 19, fontWeight: 500, letterSpacing: '.08em', textAlign: 'start' }}>{groupId(accountId)}</span>
      </div>

      <div style={{ position: 'relative', display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', fontSize: 11 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span style={{ color: 'rgba(242,245,244,.55)', fontSize: 10 }}>{t('neon.billing.holder')}</span>
          <span style={{ fontWeight: 600, letterSpacing: '.04em' }}>{holderName}</span>
        </div>
        <span style={{ fontFamily: 'var(--neo-font-num), Inter, sans-serif', fontWeight: 700, fontSize: 15, letterSpacing: '-.02em', color: 'rgba(242,245,244,.85)' }}>Meta</span>
      </div>
    </div>
  );
}

const Button = ({ label, icon, primary, onClick }: { label: string; icon: string; primary?: boolean; onClick?: () => void }) => (
  <button
    type="button"
    onClick={onClick}
    className="nw-btn"
    style={{
      display: 'inline-flex', alignItems: 'center', gap: 8, height: 42, padding: '0 18px', borderRadius: 999,
      font: 'inherit', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap',
      ...(primary
        ? { background: '#3DF5A6', color: '#062417', border: 0, fontWeight: 600, boxShadow: '0 8px 24px -10px rgba(61,245,166,.7)' }
        : { background: 'var(--card)', color: 'var(--text)', border: '1px solid var(--line2)', fontWeight: 500 }),
    }}
  >
    <Icon name={icon} fill={primary ? 1 : 0} weight={500} />
    {label}
  </button>
);

/** WhatsApp fees & payment: account card + spend breakdown + billing actions. */
export function WhatsAppFees({
  accountId, holderName, sendingActive, currency = '€', periodLabel, lines,
  onPay, onPaymentMethods, onCheck, helpHref = '#', style,
}: WhatsAppFeesProps) {
  const { t } = useTranslation('dashboard');
  const period = periodLabel ?? t('neon.billing.period', { n: 30 });
  const total = lines.reduce((s, l) => s + l.amount, 0);
  const messages = lines.reduce((s, l) => s + l.messages, 0);
  const share = (l: FeeLine) => (total > 0 ? Math.round((l.amount / total) * 100) : 0);
  const copy = () => navigator.clipboard?.writeText(accountId);

  return (
    <Glass as="section" glass="fees" className="nw-panel" style={{ flex: '1 1 680px', maxWidth: 860, padding: '22px 24px', display: 'flex', flexDirection: 'column', gap: 20, ...style }}>
      <NeonWidgetStyles />
      {/* header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ width: 36, height: 36, borderRadius: '50%', background: 'rgba(61,245,166,.12)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="receipt_long" size={20} fill={1} weight={500} />
          </span>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span style={{ fontSize: 20, fontWeight: 400 }}>{t('neon.billing.title')}</span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('neon.billing.subtitle')}</span>
          </div>
        </div>
        <a href={helpHref} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13, color: 'var(--muted)', textDecoration: 'none' }}>
          {t('neon.billing.howToPay')}<Icon name="chevron_right" className="icon-mirror" />
        </a>
      </div>

      {/* card + spend */}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'stretch', gap: 22 }}>
        <AccountCard accountId={accountId} holderName={holderName} sendingActive={sendingActive} />

        <div style={{ flex: '1 1 260px', maxWidth: 440, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('neon.billing.total')}</span>
            <span style={{ height: 24, padding: '0 10px', borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)', fontSize: 11, color: 'var(--muted)', display: 'inline-flex', alignItems: 'center' }}>{period}</span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <span className="nw-num" style={{ fontSize: 38, fontWeight: 500, lineHeight: 1.05 }}>{currency}{fmt(total)}</span>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              <span className="nw-num" style={{ letterSpacing: 0, color: 'var(--text)' }}>{messages.toLocaleString('en-US')}</span> {t('neon.billing.messagesInPeriod')}
            </span>
          </div>

          {/* split bar */}
          <div aria-hidden style={{ display: 'flex', gap: 3, height: 8 }}>
            {lines.map((l) => (
              <span key={l.label} style={{ flex: `${Math.max(share(l), 0)} 1 6px`, borderRadius: 8, background: l.color, opacity: share(l) ? 1 : 0.35 }} />
            ))}
          </div>

          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--dim)' }}>
            <Icon name="info" size={14} />{t('neon.billing.estimateNote')}
          </span>
        </div>
      </div>

      {/* actions */}
      <div style={{ paddingTop: 16, borderTop: '1px solid var(--line)', display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        <Button label={t('neon.billing.payNow')} icon="credit_card" primary onClick={onPay} />
        <Button label={t('neon.billing.paymentMethods')} icon="wallet" onClick={onPaymentMethods} />
        <Button label={t('neon.billing.checkNow')} icon="sync" onClick={onCheck} />
        <Button label={t('neon.billing.copyId')} icon="content_copy" onClick={copy} />
      </div>
    </Glass>
  );
}

// ---------- Number health ----------
export type HealthCheck = {
  key: string;
  title: string;   // e.g. 'رمز الوصول'
  desc: string;    // shown as tooltip, e.g. 'صالح ولا تنتهي صلاحيته'
  ok: boolean;
};

export type Quality = 'GREEN' | 'YELLOW' | 'RED';

export type NumberHealthProps = {
  phone: string;            // e.g. '+966 59 883 8695'
  verifiedName?: string;    // e.g. 'مؤسسة فطين للتسويق الإلكتروني'
  quality: Quality;
  dailyLimit: string;       // e.g. '10K'
  checks: HealthCheck[];
  /** Runs the real checks. Called automatically every `intervalSec`. Display only: no buttons. */
  runChecks?: () => Promise<HealthCheck[]>;
  intervalSec?: number;     // default 30
  style?: CSSProperties;
};


const QUALITY_INDEX: Record<Quality, number> = { RED: 0, YELLOW: 1, GREEN: 2 };
const QUALITY_COLOR = ['#FF7A6B', '#FFB547', '#3DF5A6'];
const RING = 56.5; // circumference of r=9
const EKG = 'M0 11H70L78 5L86 17L94 2L102 20L110 11H240';

/** Read-only, self-refreshing WhatsApp number health panel. */
export function NumberHealth({ phone, verifiedName, quality, dailyLimit, checks: initial, runChecks, intervalSec = 30, style }: NumberHealthProps) {
  const { t } = useTranslation('dashboard');
  const [checks, setChecks] = useState(initial);
  const [elapsed, setElapsed] = useState(0);        // seconds since last completed check
  const [running, setRunning] = useState<number>(-1); // index of the check being animated, -1 = idle
  const busy = useRef(false);

  useEffect(() => setChecks(initial), [initial]);

  const cycle = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    const result = runChecks ? runChecks() : Promise.resolve(checks);
    // walk the spinner over each item (~1s each) while the real request runs
    for (let i = 0; i < checks.length; i++) {
      setRunning(i);
      await new Promise((r) => setTimeout(r, 900));
    }
    try { setChecks(await result); } catch { /* keep last known state */ }
    setRunning(-1);
    setElapsed(0);
    busy.current = false;
  }, [runChecks, checks]);

  useEffect(() => {
    const id = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    if (elapsed >= intervalSec && !busy.current) cycle();
  }, [elapsed, intervalSec, cycle]);

  const allOk = checks.every((c) => c.ok);
  const qi = QUALITY_INDEX[quality];
  const status = running >= 0 ? t('neon.billing.checking') : `${allOk ? t('neon.billing.allGood') : t('neon.billing.alert')} · ${t('neon.billing.lastCheck', { n: elapsed })}`;
  const ringOffset = (RING * (1 - Math.min(elapsed, intervalSec) / intervalSec)).toFixed(1);

  return (
    <Glass as="section" glass="health" className="nw-panel" style={{ flex: '1 1 240px', alignSelf: 'stretch', padding: 18, display: 'flex', flexDirection: 'column', gap: 12, ...style }}>
      <NeonWidgetStyles />
      {/* title + state */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <span style={{ fontSize: 16 }}>{t('neon.billing.health')}</span>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 24, padding: '0 10px', borderRadius: 999, background: allOk ? 'rgba(61,245,166,.12)' : 'rgba(255,181,71,.14)', color: allOk ? 'var(--accT)' : 'var(--ambT)', fontSize: 11, fontWeight: 600 }}>
          <span className="nw-live" style={{ width: 6, height: 6, borderRadius: '50%', background: 'currentColor', color: 'inherit' }} />
          {allOk ? t('neon.billing.ok') : t('neon.billing.warn')}
        </span>
      </div>

      {/* number */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <span style={{ flex: 'none', width: 36, height: 36, borderRadius: '50%', background: 'rgba(61,245,166,.12)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="call" size={18} fill={1} weight={500} />
        </span>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 1, minWidth: 0 }}>
          <span className="nw-num" dir="ltr" style={{ fontSize: 14, fontWeight: 600, textAlign: 'start', letterSpacing: 0 }}>{phone}</span>
          {verifiedName && (
            <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
              <Icon name="verified" size={12} fill={1} weight={500} style={{ color: 'var(--accT)' }} /> {verifiedName}
            </span>
          )}
        </div>
      </div>

      {/* live signal */}
      <div aria-hidden className="nw-ekg">
        <svg viewBox="0 0 240 22" preserveAspectRatio="none"><path d={EKG} fill="none" style={{ stroke: 'var(--line2)' }} strokeWidth={1.5} /></svg>
        <div className="nw-ekg-win">
          <span>
            <svg viewBox="0 0 240 22" preserveAspectRatio="none">
              <path d={EKG} fill="none" stroke="#3DF5A6" strokeOpacity={0.25} strokeWidth={6} strokeLinejoin="round" />
              <path d={EKG} fill="none" stroke="#3DF5A6" strokeWidth={2} strokeLinejoin="round" />
            </svg>
          </span>
        </div>
      </div>

      {/* quality + limit */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderRadius: 12, background: 'var(--card2)', fontSize: 12 }}>
        <span style={{ color: 'var(--muted)' }}>{t('neon.billing.quality')}</span>
        <span style={{ fontFamily: 'var(--neo-font-num), Inter, sans-serif', fontWeight: 700, color: QUALITY_COLOR[qi] }}>{quality}</span>
        <span aria-hidden style={{ flex: 1, display: 'flex', gap: 2, minWidth: 30 }}>
          {QUALITY_COLOR.map((c, i) => (
            <span key={c} style={{ flex: 1, height: 4, borderRadius: 4, position: 'relative', overflow: 'hidden', background: i === qi ? c : `${c}40` }}>
              {i === qi && <span className="nw-qshim" />}
            </span>
          ))}
        </span>
        <span style={{ width: 1, height: 16, background: 'var(--line2)' }} />
        <span style={{ color: 'var(--muted)' }}>{t('neon.billing.limit')}</span>
        <span className="nw-num" style={{ fontWeight: 700, letterSpacing: 0 }}>{dailyLimit}</span>
      </div>

      {/* checks */}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px 10px' }}>
        {checks.map((c, i) => {
          const spinning = running === i;
          return (
            <li key={c.key} title={c.desc} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, minWidth: 0 }}>
              <Icon
                name={spinning ? 'progress_activity' : c.ok ? 'check_circle' : 'error'}
                size={16}
                fill={1}
                weight={500}
                className={spinning ? 'nw-spin' : ''}
                style={{ color: spinning ? 'var(--muted)' : c.ok ? 'var(--accT)' : 'var(--redT)' }}
              />
              <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{c.title}</span>
            </li>
          );
        })}
      </ul>

      {/* auto-check status */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, paddingTop: 10, borderTop: '1px solid var(--line)' }}>
        <svg aria-hidden width="18" height="18" viewBox="0 0 22 22" style={{ flex: 'none', transform: 'rotate(-90deg)' }}>
          <circle cx="11" cy="11" r="9" fill="none" style={{ stroke: 'var(--card3)' }} strokeWidth={3} />
          <circle className="nw-tick" cx="11" cy="11" r="9" fill="none" stroke="#3DF5A6" strokeWidth={3} strokeLinecap="round" strokeDasharray={RING} style={{ strokeDashoffset: ringOffset as unknown as number, transition: 'stroke-dashoffset 1s linear' }} />
        </svg>
        <span style={{ fontSize: 11, color: 'var(--muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} aria-live="polite">{status}</span>
      </div>
    </Glass>
  );
}
