'use client';

import { useCallback, useEffect, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { api } from '@/lib/api';
import { formatPhone } from '@/lib/phone';
import { billingAccountsUrl, paymentMethodsUrl, type SendingStatus } from '@/lib/meta-billing';
import { useWhatsAppConnection } from '@/components/whatsapp/WhatsAppConnectProvider';
import { BRAND } from '@/components/neon/primitives';
import { useScreenState } from '@/hooks/useScreenState';
import { useRefreshNonce } from './data';
import { WhatsAppFees, NumberHealth, type FeeLine, type HealthCheck, type Quality } from './NeonWidgets';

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
const COLORS = ['#3DF5A6', '#7FB8FF', '#FFB547', '#C8FF8A'];

/** "EUR" → "€" (falls back to the code). */
function symbolOf(currency: string | null): string {
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' })
      .formatToParts(0).find((p) => p.type === 'currency')?.value ?? '$';
  } catch {
    return currency ? `${currency} ` : '$';
  }
}

const toChecks = (r: Report, t: TFunction): HealthCheck[] =>
  r.checks.map((c) => ({
    key: c.id,
    title: t(`health.rows.${c.id}`, { defaultValue: c.id }),
    desc: t(`health.codes.${c.code}`, { detail: c.detail ?? '', defaultValue: c.code }),
    ok: c.status === 'ok',
  }));

/** The fees and number-health panels as separate nodes, so a layout can place them apart. Null until a number is linked. */
export function useBillingPanels({ phone = false, enabled = true }: { phone?: boolean; enabled?: boolean } = {}): { fees: ReactNode; health: ReactNode } | null {
  const { t } = useTranslation('whatsapp');
  const { configured, connectedPhone, verifiedName, health } = useWhatsAppConnection();
  const [status, setStatus] = useScreenState<SendingStatus>('dash:sending');
  const [usage, setUsage] = useScreenState<Usage>('dash:usage');
  const [report, setReport] = useScreenState<Report>('dash:health');

  const load = useCallback(async (fresh = false) => {
    const q = fresh ? '?fresh=1' : '';
    await Promise.all([
      api.get<SendingStatus>(`/api/channel/sending-status${q}`).then(setStatus).catch(() => {}),
      api.get<Usage>(`/api/channel/usage?days=${DAYS}`).then(setUsage).catch(() => {}),
      api.get<Report>(`/api/channel/health${q}`).then(setReport).catch(() => {}),
    ]);
  }, [setStatus, setUsage, setReport]);
  const nonce = useRefreshNonce();
  useEffect(() => { if (configured && enabled) void load(); }, [configured, enabled, load, nonce]);

  const checks = useMemo(() => (report ? toChecks(report, t) : []), [report, t]);
  // The panel re-runs this every 30s; the server answers from its short cache.
  const runChecks = useCallback(async () => toChecks(await api.get<Report>('/api/channel/health'), t), [t]);

  if (!enabled || !configured || !status?.connected) return null;

  const cats = [...(usage?.categories ?? [])].sort((a, b) => b.cost - a.cost);
  if (!cats.some((c) => c.category === 'MARKETING')) cats.push({ category: 'MARKETING', volume: 0, cost: 0 });
  if (cats.length < 2) cats.push({ category: 'SERVICE', volume: 0, cost: 0 });
  const lines: FeeLine[] = cats.slice(0, 4).map((c, i) => ({
    label: t(`usage.cat.${c.category}`, { defaultValue: c.category }),
    amount: c.cost,
    messages: c.volume,
    color: COLORS[i % COLORS.length],
  }));

  const quality = (['GREEN', 'YELLOW', 'RED'] as const).includes(health?.qualityRating as Quality)
    ? (health!.qualityRating as Quality)
    : 'GREEN';
  const limit = health?.messagingLimit ? health.messagingLimit.replace('TIER_', '').replace('UNLIMITED', t('panel.unlimited')) : '—';
  const open = (url: string) => window.open(url, '_blank', 'noopener,noreferrer');

  return {
    fees: (
      <WhatsAppFees
        accountId={status.wabaId ?? ''}
        holderName={`${BRAND} · ${verifiedName ?? ''}`.toUpperCase()}
        sendingActive={!status.blocked}
        currency={symbolOf(usage?.currency ?? null)}
        lines={lines}
        onPay={() => open(billingAccountsUrl(status.businessId))}
        onPaymentMethods={() => open(paymentMethodsUrl(status.businessId))}
        onCheck={() => void load(true)}
        helpHref="/settings"
        style={phone ? { flex: 'none', padding: 16 } : undefined}
      />
    ),
    health: (
      <NumberHealth
        phone={connectedPhone ? formatPhone(connectedPhone) : '—'}
        verifiedName={verifiedName ?? undefined}
        quality={quality}
        dailyLimit={limit}
        checks={checks}
        runChecks={runChecks}
        style={phone ? { flex: 'none', alignSelf: 'stretch' } : undefined}
      />
    ),
  };
}

/** Phone dashboard: fees and number health stacked. */
export default function WhatsAppBilling() {
  const panels = useBillingPanels({ phone: true });
  if (!panels) return null;
  return (
    <section style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {panels.fees}
      {panels.health}
    </section>
  );
}
