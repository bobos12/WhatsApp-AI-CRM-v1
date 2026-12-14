'use client';

import type { CSSProperties } from 'react';
import { Icon } from '@/components/neon/primitives';
import { BRANDS, type BrandKey } from './brands';

export type SourceType =
  | 'GOOGLE_SHEETS' | 'GOOGLE_FORMS' | 'META_LEAD_ADS' | 'GOOGLE_ADS' | 'WEBSITE_FORM'
  | 'ZAPIER' | 'MAKE' | 'TIKTOK' | 'WEBHOOK' | 'CRM_API';

export type SourceStatus = 'CONNECTED' | 'NEEDS_ATTENTION' | 'DISCONNECTED';

export interface Source {
  id: string;
  type: SourceType;
  typeLabel: string;
  name: string;
  status: SourceStatus;
  isActive: boolean;
  speed: 'instant' | 'polling';
  pollIntervalSec: number;
  account: { label: string } | null;
  config: Record<string, any> | null;
  mapping: Record<string, string> | null;
  importExisting: boolean;
  consentRequired: boolean;
  leadCount: number;
  lastSyncAt: string | null;
  lastLeadAt: string | null;
  lastError: { code: string; message: string | null; at: string | null } | null;
  createdAt: string;
  progress?: { total: number; done: number } | null;
  hookUrl?: string | null;
}

/** A logo: the brand's own mark, or a Material glyph for generic sources. */
export type Mark = { brand: BrandKey } | { glyph: string };

export interface CatalogEntry {
  type: SourceType;
  mark: Mark;
  /** Connect flow built in this release. Others say "next update". */
  ready: boolean;
}

/** Order follows the design: Meta and Google first, generic pipes last. */
export const CATALOG: CatalogEntry[] = [
  { type: 'META_LEAD_ADS', mark: { brand: 'meta' }, ready: false },
  { type: 'GOOGLE_SHEETS', mark: { brand: 'googleSheets' }, ready: true },
  { type: 'GOOGLE_FORMS', mark: { brand: 'googleForms' }, ready: true },
  { type: 'GOOGLE_ADS', mark: { brand: 'googleAds' }, ready: false },
  { type: 'WEBSITE_FORM', mark: { glyph: 'language' }, ready: false },
  { type: 'TIKTOK', mark: { brand: 'tiktok' }, ready: false },
  { type: 'ZAPIER', mark: { brand: 'zapier' }, ready: false },
  { type: 'MAKE', mark: { brand: 'make' }, ready: false },
  { type: 'CRM_API', mark: { glyph: 'sync_alt' }, ready: false },
  { type: 'WEBHOOK', mark: { glyph: 'webhook' }, ready: false },
];

export const SOON = [
  { key: 'email', glyph: 'mail' },
  { key: 'salla', glyph: 'storefront' },
  { key: 'zid', glyph: 'shopping_bag' },
] as const;

export function markFor(type: SourceType): Mark {
  return CATALOG.find((c) => c.type === type)?.mark ?? { glyph: 'hub' };
}

/**
 * Brand marks sit on a neutral white tile in their official colour (brand
 * guidelines: no recolouring). Generic sources use a neutral glass tile.
 */
export function LogoTile({ mark, size = 44, radius = 14 }: { mark: Mark; size?: number; radius?: number }) {
  const base: CSSProperties = {
    flex: 'none', width: size, height: size, borderRadius: radius, display: 'flex', alignItems: 'center', justifyContent: 'center',
  };
  if ('brand' in mark) {
    const b = BRANDS[mark.brand];
    return (
      <span style={{ ...base, background: '#FFFFFF', boxShadow: '0 1px 0 rgba(255,255,255,.4) inset, 0 4px 14px -6px rgba(0,0,0,.45)' }} title={b.title}>
        <svg role="img" aria-label={b.title} viewBox="0 0 24 24" width={Math.round(size * 0.52)} height={Math.round(size * 0.52)}>
          <path d={b.path} fill={b.hex} />
        </svg>
      </span>
    );
  }
  return (
    <span style={{ ...base, background: 'var(--card2)', border: '1px solid var(--line2)', color: 'var(--text)' }}>
      <Icon name={mark.glyph} size={Math.round(size * 0.5)} fv="'FILL' 0, 'wght' 500" />
    </span>
  );
}

export function speedLabel(t: (k: string, o?: Record<string, unknown>) => string, speed: 'instant' | 'polling', seconds = 300) {
  if (speed === 'instant') return t('speed.instant');
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes === 1 ? t('speed.everyOne') : t('speed.every', { count: minutes });
}

/** Google/integration problems by code, in the person's language; anything else as the app shows it. */
export function integrationError(t: (k: string) => string, err: unknown, fallback: (e: unknown) => string): string {
  const code = (err as { code?: string } | null)?.code;
  if (code) {
    const key = `errors.${code}`;
    const text = t(key);
    if (text !== key) return text;
  }
  return fallback(err);
}
