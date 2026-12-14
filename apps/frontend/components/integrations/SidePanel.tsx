'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { Icon } from '@/components/neon/primitives';
import { usePhone } from '@/components/neon/NeonShell';
import { useOverlay } from '@/lib/overlay';

/**
 * The integrations side panel: slides in from the inline-end edge on desktop
 * (the left in Arabic, as in the design), rises as a full sheet on phones.
 * Header (logo, title, close), optional step bar, scrolling body, sticky footer.
 */
export function SidePanel({ open, onClose, logo, title, subtitle, steps, footer, children, label }: {
  open: boolean;
  onClose: () => void;
  logo: ReactNode;
  title: string;
  subtitle?: string;
  steps?: { labels: string[]; current: number } | null;
  footer?: ReactNode;
  children: ReactNode;
  label: string;
}) {
  const { t, i18n } = useTranslation('integrations');
  const phone = usePhone();
  const reduce = useReducedMotion();
  useOverlay(open, onClose, { history: true });
  const rtl = i18n.dir() === 'rtl';
  // Into the shell, not <body>: the theme's colour variables live on .neo-shell.
  const host = typeof document !== 'undefined' ? document.querySelector('.neo-shell') ?? document.body : null;
  if (!host) return null;

  const from = phone ? { y: '100%' } : { x: rtl ? -32 : 32, opacity: 0 };
  const to = phone ? { y: 0 } : { x: 0, opacity: 1 };

  return createPortal(
    <AnimatePresence>
      {open && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 60 }} dir={i18n.dir()}>
          <motion.button
            type="button"
            aria-label={t('sheets.close')}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0 : 0.2 }}
            style={{ position: 'absolute', inset: 0, border: 0, background: 'rgba(0,0,0,.5)', backdropFilter: 'blur(4px)', WebkitBackdropFilter: 'blur(4px)', cursor: 'pointer' }}
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-label={label}
            initial={reduce ? false : from}
            animate={to}
            exit={reduce ? { opacity: 0 } : from}
            transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
            style={{
              position: 'absolute', boxSizing: 'border-box', display: 'flex', flexDirection: 'column', overflow: 'hidden',
              background: 'var(--card2)', border: '1px solid var(--line2)', boxShadow: '0 30px 80px -20px rgba(0,0,0,.7)',
              ...(phone
                ? { left: 0, right: 0, bottom: 0, top: 'max(env(safe-area-inset-top), 24px)', borderRadius: '26px 26px 0 0' }
                : { top: 16, bottom: 16, insetInlineEnd: 16, width: 480, maxWidth: 'calc(100% - 32px)', borderRadius: 26 }),
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '18px 20px', borderBottom: '1px solid var(--line)' }}>
              {logo}
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 16, fontWeight: 600 }}>{title}</span>
                {subtitle && <span style={{ fontSize: 12, color: 'var(--muted)' }}>{subtitle}</span>}
              </div>
              <button
                type="button"
                onClick={onClose}
                className="neo-pill"
                aria-label={t('sheets.close')}
                style={{ width: 36, height: 36, borderRadius: '50%', border: '1px solid var(--line)', background: 'var(--card)', color: 'var(--text)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <Icon name="close" size={18} fv="'FILL' 0, 'wght' 400" />
              </button>
            </div>

            {steps && (
              <div style={{ padding: '16px 20px 0' }}>
                <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', alignItems: 'center', gap: 6 }}>
                  {steps.labels.map((s, i) => {
                    const done = i <= steps.current;
                    return (
                      <li key={s} aria-current={i === steps.current ? 'step' : undefined} style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
                        <span style={{ height: 4, borderRadius: 4, background: done ? '#3DF5A6' : 'var(--card3)', transition: 'background .3s' }} />
                        <span style={{ fontSize: 11, color: done ? 'var(--text)' : 'var(--dim)', fontWeight: i === steps.current ? 600 : 400, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{s}</span>
                      </li>
                    );
                  })}
                </ol>
              </div>
            )}

            <div style={{ flex: 1, overflowY: 'auto', padding: 20, overscrollBehavior: 'contain' }}>{children}</div>

            {footer && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '14px 20px', paddingBottom: phone ? 'max(14px, env(safe-area-inset-bottom))' : 14, borderTop: '1px solid var(--line)' }}>
                {footer}
              </div>
            )}
          </motion.aside>
        </div>
      )}
    </AnimatePresence>,
    host,
  );
}

/** The footer's main button: full-width green pill with the direction arrow. */
export function NextButton({ label, onClick, disabled, busy }: { label: string; onClick: () => void; disabled?: boolean; busy?: boolean }) {
  const { i18n } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      className="neo-pill"
      style={{
        flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 44, borderRadius: 999, border: 0,
        background: '#3DF5A6', color: '#062417', font: 'inherit', fontSize: 14, fontWeight: 600, cursor: disabled || busy ? 'default' : 'pointer',
        boxShadow: '0 8px 24px -10px rgba(61,245,166,.7)', opacity: disabled ? 0.5 : 1,
      }}
    >
      {busy && <Icon name="progress_activity" size={18} fv="'FILL' 0, 'wght' 600" style={{ animation: 'neo-spin 1s linear infinite' }} />}
      {label}
      {!busy && <Icon name={i18n.dir() === 'rtl' ? 'arrow_back' : 'arrow_forward'} size={18} fv="'FILL' 0, 'wght' 600" />}
    </button>
  );
}

export function BackButton({ label, onClick }: { label: string; onClick: () => void }) {
  const { i18n } = useTranslation();
  return (
    <button
      type="button"
      onClick={onClick}
      className="neo-pill"
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 42, padding: '0 16px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 13, cursor: 'pointer' }}
    >
      <Icon name={i18n.dir() === 'rtl' ? 'arrow_forward' : 'arrow_back'} size={17} fv="'FILL' 0, 'wght' 400" />
      {label}
    </button>
  );
}

/** A labelled native select in the panel's style (keeps mobile pickers native). */
export function PanelSelect({ value, onChange, children, ariaLabel }: { value: string; onChange: (v: string) => void; children: ReactNode; ariaLabel?: string }) {
  return (
    <select
      value={value}
      aria-label={ariaLabel}
      onChange={(e) => onChange(e.target.value)}
      style={{ width: '100%', height: 36, padding: '0 10px', borderRadius: 10, border: '1px solid var(--line2)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 12 }}
    >
      {children}
    </select>
  );
}

/** A checkbox card used for "what happens to a new lead". */
export function OptionCard({ icon, title, sub, checked, onChange, disabled, children }: {
  icon: string; title: string; sub: string; checked: boolean; onChange?: (v: boolean) => void; disabled?: boolean; children?: ReactNode;
}) {
  return (
    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 12, padding: 14, borderRadius: 16, background: 'var(--card)', border: `1px solid ${checked ? 'rgba(61,245,166,.35)' : 'var(--line)'}`, cursor: disabled ? 'default' : 'pointer', transition: 'border-color .2s' }}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange?.(e.target.checked)} style={{ width: 18, height: 18, marginTop: 2, accentColor: '#3DF5A6', flex: 'none' }} />
      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 3 }}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
          <Icon name={icon} size={17} fv="'FILL' 0, 'wght' 400" style={{ color: 'var(--accT)' }} />
          {title}
        </span>
        <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>{sub}</span>
        {children}
      </span>
    </label>
  );
}
