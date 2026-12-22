'use client';

import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useTranslation } from 'react-i18next';
import { Glass } from '@/components/neon/glass';
import { Icon, FILL_ON, fmt } from '@/components/neon/primitives';
import { usePhone } from '@/components/neon/NeonShell';
import { useCountUp } from '@/components/dashboard/data';
import { useOverlay, useOutsidePress } from '@/lib/overlay';
import './pages.css';

const FV0 = "'FILL' 0, 'wght' 400";
const FV0M = "'FILL' 0, 'wght' 500";
const FV1M = "'FILL' 1, 'wght' 500";

/* ─── Page frame ─────────────────────────────────────────────────────────── */

/** Lays a list page on the sky with the dashboard's own padding. */
export function PageFrame({ children }: { children: ReactNode }) {
  const phone = usePhone();
  if (phone === null) return null;
  return (
    <div
      className="neo-page"
      style={phone
        ? { gap: 14, padding: 'calc(max(var(--chrome-h, 0px), env(safe-area-inset-top)) + 20px) 16px calc(var(--bottom-nav-space) + 16px)' }
        : { gap: 18, padding: '10px 8px 20px' }}
    >
      {children}
    </div>
  );
}

/* ─── Buttons ────────────────────────────────────────────────────────────── */

const PILL_BASE: CSSProperties = {
  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 42, padding: '0 18px', borderRadius: 999,
  font: 'inherit', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', textDecoration: 'none', boxSizing: 'border-box',
};
const PRIMARY: CSSProperties = { background: '#3DF5A6', color: '#062417', border: 0, fontWeight: 600, boxShadow: '0 8px 24px -10px rgba(61,245,166,.7)' };
const SECONDARY: CSSProperties = {
  background: 'var(--card)', color: 'var(--text)', border: '1px solid var(--line2)', fontWeight: 500,
  backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)',
};

type PillProps = {
  icon?: string;
  label: ReactNode;
  primary?: boolean;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  spin?: boolean;
  height?: number;
  style?: CSSProperties;
  title?: string;
};

/** The design's 42px pill: green when primary, glass otherwise. */
export function PillButton({ icon, label, primary, href, onClick, disabled, spin, height = 42, style, title }: PillProps) {
  const s: CSSProperties = { ...PILL_BASE, height, ...(primary ? PRIMARY : SECONDARY), ...(disabled ? { opacity: 0.55, cursor: 'default' } : {}), ...style };
  const body = (
    <>
      {icon && <Icon name={icon} size={18} fv={primary ? FV1M : FV0M} style={spin ? { animation: 'neo-spin 1s linear infinite' } : undefined} />}
      {label}
    </>
  );
  if (href) return <Link href={href} className="neo-pill" style={s} title={title}>{body}</Link>;
  return <button type="button" className="neo-pill" style={s} onClick={onClick} disabled={disabled} title={title}>{body}</button>;
}

/** The 34px round icon button used in rows and the pager. */
export function RoundButton({ icon, label, onClick, href, disabled, tone, size = 34, active, spin }: {
  icon: string; label: string; onClick?: () => void; href?: string; disabled?: boolean;
  tone?: 'danger'; size?: number; active?: boolean; spin?: boolean;
}) {
  const s: CSSProperties = {
    width: size, height: size, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flex: 'none',
    cursor: disabled ? 'default' : 'pointer', boxSizing: 'border-box', textDecoration: 'none', opacity: disabled ? 0.45 : 1,
    ...(tone === 'danger'
      ? { background: 'rgba(255,122,107,.10)', color: 'var(--redT)', border: '1px solid rgba(255,122,107,.22)' }
      : active
        ? { background: '#3DF5A6', color: '#062417', border: 0 }
        : { background: 'var(--card2)', color: 'var(--text)', border: '1px solid var(--line)' }),
  };
  const glyph = <Icon name={icon} size={17} fv={FV0} style={spin ? { animation: 'neo-spin 1s linear infinite' } : undefined} />;
  if (href) return <Link href={href} className="neo-pill" aria-label={label} title={label} style={s}>{glyph}</Link>;
  return <button type="button" className="neo-pill" aria-label={label} title={label} style={s} onClick={onClick} disabled={disabled}>{glyph}</button>;
}

/* ─── Header ─────────────────────────────────────────────────────────────── */

export function PageHeader({ title, count, subtitle, actions }: { title: string; count?: number | null; subtitle?: string; actions?: ReactNode }) {
  const phone = usePhone();
  return (
    <header className="neo-rise" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', justifyContent: 'space-between', gap: phone ? 12 : 16 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
        <h1 style={{ margin: 0, fontSize: phone ? 24 : 30, fontWeight: phone ? 400 : 500, letterSpacing: '-.01em', display: 'flex', alignItems: 'center', gap: 12 }}>
          {title}
          {count != null && (
            <span className="neo-num" style={{ fontSize: 12, padding: '3px 10px', borderRadius: 999, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', letterSpacing: 0, fontWeight: 600 }}>{fmt(count)}</span>
          )}
        </h1>
        {subtitle && <span style={{ fontSize: 13, color: 'var(--muted)' }}>{subtitle}</span>}
      </div>
      {actions && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>{actions}</div>}
    </header>
  );
}

/* ─── Stat cards ─────────────────────────────────────────────────────────── */

export type Stat = { label: string; value: number; sub: string; icon: string; color: string; ibg: string; onClick?: () => void; active?: boolean };

/** Glass cards with a label, a tinted icon, a number that counts up once, and a sub-label. */
export function StatCards({ items, ready }: { items: Stat[]; ready: boolean }) {
  const e = useCountUp(ready);
  const phone = usePhone();
  return (
    <section style={{ display: 'grid', gridTemplateColumns: phone ? 'repeat(2, minmax(0, 1fr))' : 'repeat(auto-fit, minmax(170px, 1fr))', gap: phone ? 10 : 12 }}>
      {items.map((k, n) => (
        <Glass
          as="article"
          key={k.label}
          glass={`pk${n}`}
          className={`neo-card neo-rise${k.onClick ? ' neo-hit' : ''}`}
          {...(k.onClick ? {
            role: 'button', tabIndex: 0, 'aria-pressed': k.active, onClick: k.onClick,
            onKeyDown: (ev: React.KeyboardEvent) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); k.onClick!(); } },
          } : {})}
          style={{
            position: 'relative', background: 'var(--card)', border: `1px solid ${k.active ? 'rgba(61,245,166,.45)' : 'var(--line)'}`, animationDelay: `${(0.05 + n * 0.06).toFixed(2)}s`,
            padding: phone ? '14px 16px' : '18px 20px', borderRadius: 20, gridColumn: phone && items.length % 2 === 1 && n === items.length - 1 ? '1 / -1' : undefined, display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--muted)', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{k.label}</span>
            <span style={{ flex: 'none', width: 34, height: 34, borderRadius: '50%', background: k.ibg, color: k.color, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={k.icon} size={19} fv={FV1M} />
            </span>
          </div>
          <span className="neo-num" style={{ fontSize: phone ? 26 : 32, fontWeight: 500, lineHeight: 1.1, color: k.color }}>{fmt(k.value * e)}</span>
          <span style={{ fontSize: 11, color: 'var(--dim)' }}>{k.sub}</span>
        </Glass>
      ))}
    </section>
  );
}

/* ─── TableScroll ────────────────────────────────────────────────────────── */

const scrollParent = (el: HTMLElement | null): HTMLElement | null => {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
};

/** The table's scroll box, sized so its panel ends where the sidebar does (desktop). Phones scroll the page. */
export function TableScroll({ className = '', children }: { className?: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const phone = usePhone();
  useEffect(() => {
    const el = ref.current;
    if (!el || phone) return;
    const panel = el.closest('[data-glass]') as HTMLElement | null;
    const fit = () => {
      const r = el.getBoundingClientRect();
      const top = r.top + (scrollParent(el)?.scrollTop ?? window.scrollY);
      const below = panel ? panel.getBoundingClientRect().bottom - r.bottom : 0;
      const h = Math.max(360, Math.floor(window.innerHeight - 20 - top - below));
      if (el.style.maxHeight !== `${h}px`) el.style.maxHeight = `${h}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (panel) ro.observe(panel);
    window.addEventListener('resize', fit);
    return () => { ro.disconnect(); window.removeEventListener('resize', fit); };
  }, [phone]);
  return <div ref={ref} className={`tw ${className}`.trim()}>{children}</div>;
}

/* ─── Panel ──────────────────────────────────────────────────────────────── */

export function Panel({ children, delay = 0.25, glass = 'panel', style }: { children: ReactNode; delay?: number; glass?: string; style?: CSSProperties }) {
  return (
    <Glass
      as="section"
      glass={glass}
      className="neo-card"
      style={{ position: 'relative', background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 24, display: 'flex', flexDirection: 'column', overflow: 'clip', ...style }}
    >
      <div className="neo-rise" style={{ display: 'flex', flexDirection: 'column', animationDelay: `${delay}s`, minWidth: 0 }}>{children}</div>
    </Glass>
  );
}

/* ─── Toolbar pieces ─────────────────────────────────────────────────────── */

export type Seg<K extends string> = { key: K; label: string; count?: number | null };

export function SegmentedTabs<K extends string>({ items, value, onChange, label }: { items: Seg<K>[]; value: K; onChange: (k: K) => void; label?: string }) {
  return (
    <div role="tablist" aria-label={label} className="neo-noscroll" style={{ display: 'flex', gap: 2, padding: 4, borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)', overflowX: 'auto', maxWidth: '100%', boxSizing: 'border-box' }}>
      {items.map((s) => {
        const on = s.key === value;
        return (
          <button
            key={s.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(s.key)}
            className="neo-pill"
            style={{
              flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 8, height: 36, padding: '0 14px', borderRadius: 999, border: 0,
              font: 'inherit', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap',
              background: on ? 'var(--card)' : 'transparent', color: on ? 'var(--text)' : 'var(--muted)', fontWeight: on ? 600 : 400,
              boxShadow: on ? '0 1px 2px rgba(0,0,0,.12)' : 'none',
            }}
          >
            {s.label}
            {s.count != null && <span className="neo-num" style={{ fontSize: 11, letterSpacing: 0, opacity: 0.75 }}>{fmt(s.count)}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function SearchField({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label style={{ flex: '1 1 280px', maxWidth: 420, display: 'flex', alignItems: 'center', gap: 8, height: 44, padding: '0 16px', borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)', color: 'var(--muted)', boxSizing: 'border-box', minWidth: 0 }}>
      <Icon name="search" size={19} fv={FV0} />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={placeholder}
        placeholder={placeholder}
        style={{ flex: 1, minWidth: 0, border: 0, outline: 'none', background: 'transparent', font: 'inherit', fontSize: 13, color: 'var(--text)' }}
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label="×" style={{ border: 0, background: 'none', color: 'var(--muted)', cursor: 'pointer', display: 'flex', padding: 0 }}>
          <Icon name="close" size={17} fv={FV0} />
        </button>
      )}
    </label>
  );
}

export type Chip = { key: string; label: string; count?: number | null; dot?: string | null };

/** A scrollable row of pill chips; the selected one is solid green. */
export function FilterChips({ items, value, onChange, lead, multi }: { items: Chip[]; value: string; onChange: (k: string) => void; lead?: ReactNode; multi?: Record<string, boolean> }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
      {lead}
      <div className="neo-noscroll" style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2, minWidth: 0 }}>
        {items.map((c) => {
          const on = multi ? !!multi[c.key] : c.key === value;
          return (
            <button
              key={c.key}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(c.key)}
              className="neo-pill"
              style={{
                flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 8, height: 34, padding: '0 14px', borderRadius: 999,
                font: 'inherit', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap',
                border: `1px solid ${on ? '#3DF5A6' : 'var(--line)'}`, background: on ? '#3DF5A6' : 'var(--card2)', color: on ? '#062417' : 'var(--text)',
              }}
            >
              {c.dot && <span style={{ width: 7, height: 7, borderRadius: '50%', background: c.dot }} />}
              {c.label}
              {c.count != null && <span className="neo-num" style={{ fontSize: 11, letterSpacing: 0, opacity: 0.7 }}>{fmt(c.count)}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Comfortable / compact, persisted per table. */
export function useDensity(key: string) {
  const storageKey = `neon:density:${key}`;
  const [dense, setDense] = useState(false);
  useEffect(() => {
    try { setDense(localStorage.getItem(storageKey) === 'dense'); } catch { /* storage blocked */ }
  }, [storageKey]);
  const set = (v: boolean) => {
    setDense(v);
    try { localStorage.setItem(storageKey, v ? 'dense' : 'comfy'); } catch { /* storage blocked */ }
  };
  return [dense, set] as const;
}

export function DensityToggle({ dense, onChange }: { dense: boolean; onChange: (dense: boolean) => void }) {
  const { t } = useTranslation('common');
  const btn = (on: boolean, icon: string, label: string, v: boolean) => (
    <button
      type="button"
      onClick={() => onChange(v)}
      aria-pressed={on}
      className="neo-pill"
      aria-label={label}
      title={label}
      style={{ width: 36, height: 36, borderRadius: '50%', border: 0, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', background: on ? 'var(--card)' : 'transparent', color: on ? 'var(--text)' : 'var(--muted)' }}
    >
      <Icon name={icon} size={18} fv={FV0} />
    </button>
  );
  return (
    <div role="group" aria-label={t('pages.density')} style={{ display: 'flex', gap: 2, padding: 4, borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)' }}>
      {btn(!dense, 'density_medium', t('pages.comfortable'), false)}
      {btn(dense, 'density_small', t('pages.compact'), true)}
    </div>
  );
}

/** "تصفية" with a count of active filters. */
export function FilterButton({ active, count, onClick, open }: { active?: boolean; count?: number; onClick: () => void; open?: boolean }) {
  const { t } = useTranslation('common');
  return (
    <button
      type="button"
      onClick={onClick}
      aria-expanded={open}
      className="neo-pill"
      style={{ ...PILL_BASE, ...SECONDARY, ...(active ? { borderColor: 'rgba(61,245,166,.5)', color: 'var(--accT)' } : {}) }}
    >
      <Icon name="tune" size={18} fv={FV0M} />
      {t('pages.filter')}
      {!!count && (
        <span className="neo-num" style={{ minWidth: 18, height: 18, padding: '0 5px', borderRadius: 999, background: '#3DF5A6', color: '#062417', fontSize: 10, fontWeight: 600, letterSpacing: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' }}>{count}</span>
      )}
    </button>
  );
}

/* ─── Table bits ─────────────────────────────────────────────────────────── */

export type SortDir = 'asc' | 'desc';

export function SortHeader<K extends string>({ k, label, sortKey, sortDir, onSort, width }: {
  k: K; label: string; sortKey: K | null; sortDir: SortDir; onSort: (k: K) => void; width?: string;
}) {
  const on = sortKey === k;
  return (
    <th scope="col" aria-sort={on ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} style={{ width, color: on ? 'var(--accT)' : undefined }}>
      <button type="button" className="sortb" onClick={() => onSort(k)}>
        {label}
        <Icon name={on ? (sortDir === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more'} size={15} fv={on ? "'FILL' 0, 'wght' 600" : FV0} />
      </button>
    </th>
  );
}

/** "14 ديسمبر 2026" over "منذ يومين". */
export function DateCell({ iso }: { iso: string }) {
  const { i18n } = useTranslation();
  const locale = i18n.language.startsWith('ar') ? 'ar-u-nu-latn' : 'en-US';
  const d = new Date(iso);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span style={{ fontSize: 13, color: 'var(--text)' }}>{d.toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' })}</span>
      <span style={{ fontSize: 11, color: 'var(--dim)' }}>{relativeTime(d, locale)}</span>
    </div>
  );
}

export function relativeTime(d: Date, locale: string): string {
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const startOf = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((startOf(d) - startOf(new Date())) / 86_400_000);
  const a = Math.abs(days);
  if (a < 7) return rtf.format(days, 'day');
  if (a < 30) return rtf.format(Math.round(days / 7), 'week');
  if (a < 365) return rtf.format(Math.round(days / 30), 'month');
  return rtf.format(Math.round(days / 365), 'year');
}

export function Avatar({ name, size = 34, seed }: { name: string; size?: number; seed?: string }) {
  const tones = [['var(--accBg)', 'var(--accT)'], ['var(--ambBg)', 'var(--ambT)'], ['var(--card3)', 'var(--text)'], ['var(--accBg2)', 'var(--mintT)']];
  const key = seed ?? name;
  let h = 0;
  for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) >>> 0;
  const [bg, fg] = tones[h % tones.length];
  const ch = (name.trim().match(/[\p{L}\p{N}]/u)?.[0] ?? '?').toUpperCase();
  return (
    <span style={{ flex: 'none', width: size, height: size, borderRadius: '50%', background: bg, color: fg, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 13, fontWeight: 600 }}>
      {ch}
    </span>
  );
}

export function StatusChip({ icon, label, bg, fg, solid }: { icon?: string; label: string; bg: string; fg: string; solid?: boolean }) {
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 22, padding: '0 9px', borderRadius: 999, fontSize: 11, fontWeight: 500, whiteSpace: 'nowrap', background: bg, color: fg, boxSizing: 'border-box', ...(solid ? {} : {}) }}>
      {icon && <Icon name={icon} size={13} fv={FV0M} />}
      {label}
    </span>
  );
}

/* ─── Bulk bar ───────────────────────────────────────────────────────────── */

export type BulkAction = { icon: string; label: string; onClick: () => void; danger?: boolean; busy?: boolean };

/** Floats at the bottom of the panel while rows are selected. */
export function BulkBar({ count, label, actions, onClear, confirm }: { count: number; label: string; actions: BulkAction[]; onClear: () => void; confirm?: ReactNode }) {
  const { t } = useTranslation('common');
  if (count === 0) return null;
  const btn = (a: BulkAction) => (
    <button
      key={a.label}
      type="button"
      onClick={a.onClick}
      disabled={a.busy}
      className="neo-pill"
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 12px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 12, cursor: 'pointer',
        background: a.danger ? 'rgba(255,122,107,.14)' : 'rgba(255,255,255,.08)', color: a.danger ? '#FF9A8D' : '#F2F5F4',
      }}
    >
      <Icon name={a.busy ? 'progress_activity' : a.icon} size={16} fv={FV0} style={a.busy ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
      {a.label}
    </button>
  );
  return (
    <div
      role="region"
      aria-label={t('pages.bulk')}
      className="neo-fade"
      style={{
        position: 'sticky', bottom: 'calc(var(--bottom-nav-space, 0px) + 12px)', zIndex: 35, margin: '12px auto 0', width: 'fit-content', maxWidth: 'calc(100% - 32px)', display: 'flex', alignItems: 'center', gap: 8,
        padding: 6, paddingInlineEnd: 8, borderRadius: 24, background: '#121514', border: '1px solid rgba(255,255,255,.1)', boxShadow: '0 18px 40px -12px rgba(0,0,0,.6)', flexWrap: 'wrap',
      }}
    >
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 14px', borderRadius: 999, background: '#3DF5A6', color: '#062417', fontSize: 12, fontWeight: 600 }}>
        <span className="neo-num" style={{ letterSpacing: 0 }}>{fmt(count)}</span> {label}
      </span>
      {confirm ?? actions.map(btn)}
      <button type="button" onClick={onClear} className="neo-pill" aria-label={t('pages.clearSelection')} title={t('pages.clearSelection')} style={{ width: 34, height: 34, borderRadius: '50%', border: 0, background: 'transparent', color: '#949E99', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}>
        <Icon name="close" size={18} fv={FV0} />
      </button>
    </div>
  );
}

/** Two quiet buttons the bulk bar swaps in for "are you sure?". */
export function BulkConfirm({ question, yes, onYes, onNo, busy }: { question: string; yes: string; onYes: () => void; onNo: () => void; busy?: boolean }) {
  const { t } = useTranslation('common');
  const b: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 12px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 12, cursor: 'pointer' };
  return (
    <>
      <span style={{ fontSize: 12, color: '#F2F5F4', paddingInline: 6 }}>{question}</span>
      <button type="button" className="neo-pill" onClick={onNo} style={{ ...b, background: 'rgba(255,255,255,.08)', color: '#F2F5F4' }}>{t('actions.cancel')}</button>
      <button type="button" className="neo-pill" onClick={onYes} disabled={busy} style={{ ...b, background: '#E5484D', color: '#fff', fontWeight: 600 }}>
        <Icon name={busy ? 'progress_activity' : 'delete'} size={16} fv={FV0} style={busy ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
        {yes}
      </button>
    </>
  );
}

/* ─── Pager ──────────────────────────────────────────────────────────────── */

export function Pager({ page, pageSize, total, onPage, onPageSize, noun }: {
  page: number; pageSize: number; total: number; onPage: (p: number) => void; onPageSize?: (s: number) => void; noun: string;
}) {
  const { t } = useTranslation('common');
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const to = Math.min(total, page * pageSize);
  // The current page, its neighbours, and the ends.
  const list: (number | '…')[] = [];
  for (let p = 1; p <= pages; p++) {
    if (p === 1 || p === pages || Math.abs(p - page) <= 1) list.push(p);
    else if (list[list.length - 1] !== '…') list.push('…');
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '14px 20px', borderTop: '1px solid var(--line)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, fontSize: 12, color: 'var(--muted)' }}>
        <span>{t('pages.showing', { from: fmt(from), to: fmt(to), total: fmt(total), noun })}</span>
        {onPageSize && (
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            {t('pages.rowsPerPage')}
            <select
              value={pageSize}
              onChange={(e) => onPageSize(Number(e.target.value))}
              style={{ height: 30, padding: '0 8px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 12 }}
            >
              {[25, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        )}
      </div>
      {pages > 1 && (
        <nav aria-label={t('pages.pagination')} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <RoundButton icon="chevron_right" label={t('pages.prev')} onClick={() => onPage(page - 1)} disabled={page <= 1} />
          {list.map((p, i) => p === '…'
            ? <span key={`e${i}`} style={{ color: 'var(--dim)' }}>…</span>
            : (
              <button
                key={p}
                type="button"
                onClick={() => onPage(p)}
                aria-current={p === page ? 'page' : undefined}
                className="neo-num neo-pill"
                style={{
                  minWidth: 34, height: 34, borderRadius: '50%', border: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                  fontSize: 13, letterSpacing: 0, font: 'inherit', fontFamily: 'var(--neo-font-num), sans-serif',
                  background: p === page ? '#3DF5A6' : 'transparent', color: p === page ? '#062417' : 'var(--muted)', fontWeight: p === page ? 600 : 400,
                }}
              >
                {p}
              </button>
            ))}
          <RoundButton icon="chevron_left" label={t('pages.next')} onClick={() => onPage(page + 1)} disabled={page >= pages} />
        </nav>
      )}
    </div>
  );
}

/* ─── Empty state ────────────────────────────────────────────────────────── */

export function Empty({ icon, title, sub, action }: { icon: string; title: string; sub?: string; action?: ReactNode }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, padding: '56px 24px', textAlign: 'center', borderTop: '1px solid var(--line)' }}>
      <span style={{ width: 52, height: 52, borderRadius: '50%', background: 'var(--card2)', color: 'var(--muted)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <Icon name={icon} size={26} fv={FV0} />
      </span>
      <span style={{ fontSize: 14, fontWeight: 500 }}>{title}</span>
      {sub && <span style={{ fontSize: 12, color: 'var(--muted)', maxWidth: 360 }}>{sub}</span>}
      {action}
    </div>
  );
}

/* ─── Row menu (⋯) ───────────────────────────────────────────────────────── */

export type MenuItem = { icon: string; label: string; onClick?: () => void; href?: string; danger?: boolean; hidden?: boolean };

/** A dropdown pinned to its button, in a portal so no scroller clips it. */
export function RowMenu({ items, label }: { items: MenuItem[]; label?: string }) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useOverlay(open, () => setOpen(false), { lockScroll: false });
  useOutsidePress(open, [menu, btn], () => setOpen(false));
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => { window.removeEventListener('resize', close); window.removeEventListener('scroll', close, true); };
  }, [open]);
  const toggle = () => {
    if (open) { setOpen(false); return; }
    const r = btn.current?.getBoundingClientRect();
    if (!r) return;
    const W = 220;
    const rtl = document.documentElement.dir === 'rtl';
    const up = window.innerHeight - r.bottom < 260;
    setPos({ top: up ? r.top - 6 : r.bottom + 6, left: Math.max(8, Math.min(window.innerWidth - W - 8, rtl ? r.left : r.right - W)), up });
    setOpen(true);
  };
  const shown = items.filter((i) => !i.hidden);
  const shell = typeof document !== 'undefined' ? document.querySelector('.neo-shell') : null;
  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label ?? t('pages.more')}
        title={label ?? t('pages.more')}
        className="neo-pill"
        style={{ width: 34, height: 34, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'var(--card2)', color: 'var(--text)', border: '1px solid var(--line)', flex: 'none' }}
      >
        <Icon name="more_horiz" size={17} fv={FV0} />
      </button>
      {open && pos && shell && createPortal(
        <div
          ref={menu}
          role="menu"
          className="neo-fade"
          style={{
            position: 'fixed', zIndex: 80, left: pos.left, width: 220, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }),
            padding: 6, borderRadius: 16, background: 'var(--card2)', border: '1px solid var(--line2)', boxShadow: '0 18px 40px -12px rgba(0,0,0,.45)',
            display: 'flex', flexDirection: 'column', gap: 2, boxSizing: 'border-box', lineHeight: 'normal',
          }}
        >
          {shown.map((it) => {
            const s: CSSProperties = {
              display: 'flex', alignItems: 'center', gap: 10, height: 38, padding: '0 10px', borderRadius: 10, border: 0, background: 'transparent',
              color: it.danger ? 'var(--redT)' : 'var(--text)', font: 'inherit', fontSize: 13, cursor: 'pointer', textDecoration: 'none', textAlign: 'start', width: '100%',
            };
            const inner = <><Icon name={it.icon} size={18} fv={FV0} />{it.label}</>;
            return it.href
              ? <Link key={it.label} role="menuitem" href={it.href} className="neo-nav" style={s} onClick={() => setOpen(false)}>{inner}</Link>
              : <button key={it.label} role="menuitem" type="button" className="neo-nav" style={s} onClick={() => { setOpen(false); it.onClick?.(); }}>{inner}</button>;
          })}
        </div>,
        shell,
      )}
    </>
  );
}

/* ─── Small helpers ──────────────────────────────────────────────────────── */

/** Selection over ids, with "toggle all of these". */
export function useSelection() {
  const [ids, setIds] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setIds((p) => { const n = new Set(p); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = (visible: string[]) => setIds((p) => {
    const all = visible.length > 0 && visible.every((id) => p.has(id));
    const n = new Set(p);
    visible.forEach((id) => (all ? n.delete(id) : n.add(id)));
    return n;
  });
  const clear = () => setIds(new Set());
  return { ids, toggle, toggleAll, clear, setIds };
}

/** Header checkbox: checked when every visible row is, indeterminate when some are. */
export function SelectAll({ visible, selected, onToggle, label }: { visible: string[]; selected: Set<string>; onToggle: () => void; label: string }) {
  const all = visible.length > 0 && visible.every((id) => selected.has(id));
  const some = !all && visible.some((id) => selected.has(id));
  return (
    <input
      type="checkbox"
      aria-label={label}
      checked={all}
      ref={(el) => { if (el) el.indeterminate = some; }}
      onChange={onToggle}
    />
  );
}

export { FILL_ON };
