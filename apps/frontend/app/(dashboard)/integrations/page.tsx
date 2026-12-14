'use client';

import { useCallback, useEffect, useState, type CSSProperties } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { motion, useReducedMotion } from 'motion/react';
import { api, errorMessage } from '@/lib/api';
import { peek, remember } from '@/lib/api-cache';
import { isManager } from '@/lib/roles';
import { useToast } from '@/hooks/useToast';
import { useLiveData } from '@/hooks/useLiveData';
import { Glass } from '@/components/neon/glass';
import { Icon } from '@/components/neon/primitives';
import { usePhone } from '@/components/neon/NeonShell';
import { PageFrame, PageHeader, relativeTime } from '@/components/pages';
import { CATALOG, LogoTile, SOON, integrationError, markFor, speedLabel, type Source, type SourceType } from '@/components/integrations/catalog';
import { SheetsConnect, type GoogleStatus } from '@/components/integrations/SheetsConnect';
import { SourceDetails } from '@/components/integrations/SourceDetails';
import { AutomationsTab } from '@/components/integrations/automations/AutomationsTab';

const SECTION_LABEL: CSSProperties = { fontSize: 11, fontWeight: 600, letterSpacing: '.08em', color: 'var(--dim)', marginTop: 6 };
const CARD: CSSProperties = { position: 'relative', background: 'var(--card)', border: '1px solid var(--line)' };
const SHEET_TYPES: SourceType[] = ['GOOGLE_SHEETS', 'GOOGLE_FORMS'];

const STATUS_TONE: Record<string, { bg: string; fg: string; dot: string }> = {
  CONNECTED: { bg: 'rgba(61,245,166,.12)', fg: 'var(--accT)', dot: '#3DF5A6' },
  NEEDS_ATTENTION: { bg: 'rgba(255,181,71,.12)', fg: 'var(--ambT)', dot: '#FFB547' },
  DISCONNECTED: { bg: 'var(--card2)', fg: 'var(--muted)', dot: 'var(--dim)' },
};

export default function IntegrationsPage() {
  const { t, i18n } = useTranslation('integrations');
  const { data: session } = useSession();
  const manager = isManager((session?.user as { role?: string } | undefined)?.role);
  const router = useRouter();
  const params = useSearchParams();
  const phone = usePhone();
  const { success, error: toastError, info } = useToast();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';

  const [sources, setSources] = useState<Source[] | null>(() => peek<Source[]>('integrations') ?? null);
  const [google, setGoogle] = useState<GoogleStatus | null>(null);
  const [connectKind, setConnectKind] = useState<'GOOGLE_SHEETS' | 'GOOGLE_FORMS' | null>(null);
  const [connectStart, setConnectStart] = useState(0);
  const [detailsId, setDetailsId] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [confirmGoogleOff, setConfirmGoogleOff] = useState(false);
  const [tab, setTab] = useState<'integrations' | 'automations'>(() => (params.get('tab') === 'automations' ? 'automations' : 'integrations'));
  const pickTab = (next: 'integrations' | 'automations') => {
    setTab(next);
    router.replace(next === 'automations' ? '/integrations?tab=automations' : '/integrations', { scroll: false });
  };

  const load = useCallback(async () => {
    try {
      const [list, g] = await Promise.all([
        api.get<Source[]>(`/api/integrations?lang=${lang}`),
        api.get<GoogleStatus>(`/api/integrations/google/status?lang=${lang}`),
      ]);
      setSources(list);
      remember('integrations', list);
      setGoogle(g);
    } catch (err) {
      toastError(errorMessage(err));
      setSources((s) => s ?? []);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang]);
  useEffect(() => { void load(); }, [load]);
  useLiveData(['integrations'], () => void load());

  // Back from Google sign-in: say how it went, then continue the panel that sent us.
  useEffect(() => {
    const result = params.get('google');
    const resume = params.get('connect') as 'GOOGLE_SHEETS' | 'GOOGLE_FORMS' | null;
    if (!result && !resume) return;
    if (result === 'connected') success(t('google.connected'));
    else if (result === 'cancelled') info(t('google.cancelled'));
    else if (result === 'missing_scope') toastError(t('google.missingScope'));
    else if (result === 'error') toastError(t('google.error'));
    if (resume && SHEET_TYPES.includes(resume) && result === 'connected') {
      setConnectStart(1);
      setConnectKind(resume);
    }
    router.replace('/integrations');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startGoogle = async (returnTo = '/integrations') => {
    try {
      const { url } = await api.get<{ url: string }>(`/api/integrations/google/connect?returnTo=${encodeURIComponent(returnTo)}`);
      window.location.assign(url);
    } catch (err) {
      toastError(integrationError(t, err, errorMessage));
    }
  };

  const checkGoogle = async () => {
    setChecking(true);
    try {
      const r = await api.post<{ ok: boolean; message?: string }>(`/api/integrations/google/check?lang=${lang}`, {});
      if (r.ok) success(t('google.ok'));
      else toastError(r.message ?? t('google.needsReconnect'));
      await load();
    } finally {
      setChecking(false);
    }
  };

  const disconnectGoogle = async () => {
    try {
      await api.post('/api/integrations/google/disconnect', {});
      setConfirmGoogleOff(false);
      await load();
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  const open = (type: SourceType) => {
    if (!manager) return info(t('notManager'));
    if (SHEET_TYPES.includes(type)) {
      setConnectStart(google?.account?.status === 'CONNECTED' ? 1 : 0);
      setConnectKind(type as 'GOOGLE_SHEETS' | 'GOOGLE_FORMS');
      return;
    }
    info(t('nextUpdate'));
  };

  const connectedTypes = new Set((sources ?? []).map((s) => s.type));
  const googleNeedsReconnect = google?.account && google.account.status !== 'CONNECTED';

  const metaLine = (s: Source) => {
    if (s.status === 'NEEDS_ATTENTION' && s.lastError?.message) return s.lastError.message;
    if (s.lastSyncAt) return t('meta.synced', { time: relativeTime(new Date(s.lastSyncAt), i18n.language) });
    return s.leadCount ? t('meta.never') : t('meta.noLeads');
  };

  return (
    <PageFrame>
      <PageHeader title={t('title')} subtitle={t('subtitle')} />
      <Tabs value={tab} onChange={pickTab} items={[
        { key: 'integrations', label: t('tabs.integrations'), icon: 'hub' },
        { key: 'automations', label: t('tabs.automations'), icon: 'smart_toy' },
      ]} />

      {tab === 'automations' ? <AutomationsTab manager={manager} /> : (<>
      {/* ── Connected sources ── */}
      <span className="neo-rise" style={SECTION_LABEL}>{t('sections.connected')}</span>
      <Glass as="section" glass="src" className="neo-card neo-rise" style={{ ...CARD, animationDelay: '.1s', borderRadius: 22, overflow: 'hidden' }}>
        {sources === null ? (
          [0, 1].map((i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '16px 20px', borderTop: i ? '1px solid var(--line)' : undefined }}>
              <span className="skeleton" style={{ width: 44, height: 44, borderRadius: 14 }} />
              <span style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="skeleton" style={{ height: 12, width: '28%', borderRadius: 6 }} />
                <span className="skeleton" style={{ height: 10, width: '45%', borderRadius: 6 }} />
              </span>
            </div>
          ))
        ) : sources.length === 0 ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '18px 20px', color: 'var(--muted)', fontSize: 13 }}>
            <Icon name="hub" size={22} fv="'FILL' 0, 'wght' 400" />
            {t('emptyConnected')}
          </div>
        ) : (
          sources.map((s, i) => {
            const tone = STATUS_TONE[s.status] ?? STATUS_TONE.CONNECTED;
            return (
              <div
                key={s.id}
                className="row"
                style={{ display: 'flex', flexWrap: phone ? 'wrap' : 'nowrap', alignItems: 'center', gap: phone ? 10 : 14, padding: phone ? '14px 14px' : '16px 20px', borderTop: i ? '1px solid var(--line)' : undefined }}
              >
                <LogoTile mark={markFor(s.type)} />
                <button
                  type="button"
                  onClick={() => setDetailsId(s.id)}
                  style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'start', cursor: 'pointer' }}
                >
                  <span dir="auto" style={{ fontSize: 15, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{s.name}</span>
                  <span style={{ fontSize: 12, color: s.status === 'NEEDS_ATTENTION' ? 'var(--ambT)' : 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {t(`catalog.${s.type}.name`)} · {metaLine(s)}
                  </span>
                </button>
                {!phone && (
                  <span style={{ fontSize: 13, color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                    <span className="neo-num" style={{ color: 'var(--text)', fontWeight: 600, letterSpacing: 0 }}>{s.leadCount.toLocaleString('en-US')}</span> {t('leads')}
                  </span>
                )}
                {s.status === 'NEEDS_ATTENTION' && s.lastError?.code === 'TOKEN_EXPIRED' && manager ? (
                  <button type="button" onClick={() => startGoogle()} className="neo-pill" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 30, padding: '0 12px', borderRadius: 999, border: 0, background: '#FFB547', color: '#2A1A00', font: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                    <Icon name="link" size={15} fv="'FILL' 0, 'wght' 600" />
                    {t('reconnect')}
                  </button>
                ) : (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, height: 26, padding: '0 10px', borderRadius: 999, background: tone.bg, color: tone.fg, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}>
                    <span className={s.status === 'CONNECTED' ? 'neo-live' : undefined} style={{ width: 6, height: 6, borderRadius: '50%', background: tone.dot, color: tone.dot }} />
                    {t(`status.${s.status}`)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setDetailsId(s.id)}
                  className="neo-pill"
                  aria-label={t('sourceSettings')}
                  title={t('sourceSettings')}
                  style={{ flex: 'none', width: 34, height: 34, borderRadius: '50%', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', background: 'var(--card2)', color: 'var(--text)', border: '1px solid var(--line)' }}
                >
                  <Icon name="settings" size={17} fv="'FILL' 0, 'wght' 400" />
                </button>
              </div>
            );
          })
        )}
      </Glass>

      {/* ── Google account ── */}
      {(google?.account || connectedTypes.has('GOOGLE_SHEETS') || connectedTypes.has('GOOGLE_FORMS')) && (
        <>
          <span className="neo-rise" style={SECTION_LABEL}>{t('sections.google')}</span>
          <Glass as="section" glass="gconn" className="neo-card neo-rise" style={{ ...CARD, animationDelay: '.15s', borderRadius: 22, padding: phone ? '14px' : '16px 20px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
            <LogoTile mark={{ brand: 'google' }} size={40} />
            <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
              {google?.account ? (
                <>
                  <span className="neo-num" dir="ltr" style={{ fontSize: 14, fontWeight: 600, textAlign: 'start', letterSpacing: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{google.account.email}</span>
                  <span style={{ fontSize: 12, color: googleNeedsReconnect ? 'var(--ambT)' : 'var(--muted)' }}>
                    {googleNeedsReconnect ? t('google.needsReconnect') : t('google.signedIn')}
                  </span>
                </>
              ) : (
                <>
                  <span style={{ fontSize: 14, fontWeight: 600 }}>{t('google.notConnected')}</span>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('google.notConnectedSub')}</span>
                </>
              )}
            </div>
            {manager && (confirmGoogleOff ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 12, color: 'var(--muted)', maxWidth: 320 }}>{t('google.disconnectConfirm')}</span>
                <SmallPill icon="link_off" label={t('google.disconnect')} danger onClick={disconnectGoogle} />
                <SmallPill icon="close" label={t('sheets.back')} onClick={() => setConfirmGoogleOff(false)} />
              </div>
            ) : google?.account && !googleNeedsReconnect ? (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <SmallPill icon="sync" label={checking ? t('google.checking') : t('google.check')} spin={checking} onClick={checkGoogle} />
                <SmallPill icon="link_off" label={t('google.disconnect')} onClick={() => setConfirmGoogleOff(true)} />
              </div>
            ) : (
              <SmallPill icon="link" label={googleNeedsReconnect ? t('reconnect') : t('google.connect')} primary onClick={() => startGoogle()} />
            ))}
          </Glass>
        </>
      )}

      {/* ── Add a lead source ── */}
      <span className="neo-rise" style={SECTION_LABEL}>{t('sections.add')}</span>
      <section style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : 'repeat(auto-fill, minmax(320px, 1fr))', gap: phone ? 10 : 14 }}>
        {CATALOG.map((c, n) => {
          const isOn = connectedTypes.has(c.type);
          const canAddMore = isOn && SHEET_TYPES.includes(c.type);
          return (
            <Glass
              as="article"
              key={c.type}
              glass={`ad${n}`}
              className="neo-card neo-rise"
              style={{ ...CARD, animationDelay: `${(0.18 + n * 0.035).toFixed(3)}s`, borderRadius: 20, padding: phone ? 14 : 18, display: 'flex', alignItems: 'flex-start', gap: 14 }}
            >
              <LogoTile mark={c.mark} />
              <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 15, fontWeight: 600 }}>
                  {t(`catalog.${c.type}.name`)}
                  {isOn && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 20, padding: '0 8px', borderRadius: 999, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', fontSize: 10, fontWeight: 600 }}>
                      <Icon name="check" size={12} fv="'FILL' 0, 'wght' 700" />
                      {t('linked')}
                    </span>
                  )}
                </span>
                <span style={{ fontSize: 12, lineHeight: 1.7, color: 'var(--muted)' }}>{t(`catalog.${c.type}.desc`)}</span>
                <span style={{ fontSize: 11, color: 'var(--dim)', display: 'flex', alignItems: 'center', gap: 4, marginTop: 2 }}>
                  <Icon name={c.type === 'CRM_API' ? 'sync' : SHEET_TYPES.includes(c.type) ? 'schedule' : 'flash_on'} size={14} />
                  {c.type === 'CRM_API' ? t('speed.everyOne') : speedLabel(t, SHEET_TYPES.includes(c.type) ? 'polling' : 'instant')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => open(c.type)}
                className="neo-pill"
                style={{
                  flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 6, height: 36, padding: '0 14px', borderRadius: 999,
                  font: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                  ...(canAddMore
                    ? { background: 'var(--card2)', color: 'var(--text)', border: '1px solid var(--line2)' }
                    : { background: '#3DF5A6', color: '#062417', border: 0, opacity: c.ready ? 1 : 0.55 }),
                }}
              >
                {canAddMore ? t('addFile') : t('connect')}
              </button>
            </Glass>
          );
        })}
      </section>

      {/* ── Coming next ── */}
      <span className="neo-rise" style={SECTION_LABEL}>{t('sections.soon')}</span>
      <section style={{ display: 'grid', gridTemplateColumns: phone ? '1fr' : 'repeat(auto-fill, minmax(260px, 1fr))', gap: phone ? 10 : 14 }}>
        {SOON.map((s) => (
          <div key={s.key} className="neo-rise" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px 16px', borderRadius: 18, border: '1px dashed var(--line2)', color: 'var(--muted)' }}>
            <span style={{ flex: 'none', width: 36, height: 36, borderRadius: 12, background: 'var(--card2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Icon name={s.glyph} size={19} />
            </span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
              <span style={{ fontSize: 13, color: 'var(--text)', fontWeight: 500 }}>{t(`soon.${s.key}.name`)}</span>
              <span style={{ fontSize: 11 }}>{t(`soon.${s.key}.desc`)}</span>
            </div>
          </div>
        ))}
      </section>
      </>)}

      <SheetsConnect
        open={connectKind !== null}
        kind={connectKind ?? 'GOOGLE_SHEETS'}
        google={google}
        startAt={connectStart}
        onClose={() => setConnectKind(null)}
        onConnected={() => void load()}
      />
      <SourceDetails
        sourceId={detailsId}
        manager={manager}
        onClose={() => setDetailsId(null)}
        onChanged={() => void load()}
        onReconnectGoogle={() => startGoogle()}
      />
    </PageFrame>
  );
}

function Tabs<K extends string>({ value, onChange, items }: { value: K; onChange: (k: K) => void; items: Array<{ key: K; label: string; icon: string }> }) {
  const reduce = useReducedMotion();
  return (
    <div role="tablist" className="neo-rise" style={{ animationDelay: '.05s', display: 'flex', gap: 2, padding: 4, borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)', width: 'fit-content', maxWidth: '100%', boxSizing: 'border-box' }}>
      {items.map((it) => {
        const on = it.key === value;
        return (
          <button
            key={it.key}
            type="button"
            role="tab"
            aria-selected={on}
            onClick={() => onChange(it.key)}
            className="neo-pill"
            style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 16px', borderRadius: 999, border: 0, font: 'inherit', fontSize: 13, cursor: 'pointer', background: 'transparent', color: on ? 'var(--text)' : 'var(--muted)', fontWeight: on ? 600 : 400, transition: 'color .2s' }}
          >
            {on && (
              <motion.span
                layoutId="integrations-tab"
                transition={reduce ? { duration: 0 } : { type: 'spring', stiffness: 520, damping: 40 }}
                style={{ position: 'absolute', inset: 0, borderRadius: 999, background: 'var(--card)', boxShadow: '0 1px 2px rgba(0,0,0,.12)', border: '1px solid var(--line)' }}
              />
            )}
            <Icon name={it.icon} size={18} fv={`'FILL' ${on ? 1 : 0}, 'wght' 500`} style={{ position: 'relative' }} />
            <span style={{ position: 'relative' }}>{it.label}</span>
          </button>
        );
      })}
    </div>
  );
}

function SmallPill({ icon, label, onClick, primary, danger, spin }: { icon: string; label: string; onClick: () => void; primary?: boolean; danger?: boolean; spin?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="neo-pill"
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 18px', borderRadius: 999, font: 'inherit', fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', fontWeight: primary ? 600 : 500,
        ...(primary
          ? { background: '#3DF5A6', color: '#062417', border: 0 }
          : danger
            ? { background: 'rgba(255,122,107,.10)', color: 'var(--redT)', border: '1px solid rgba(255,122,107,.22)' }
            : { background: 'var(--card)', color: 'var(--text)', border: '1px solid var(--line2)', backdropFilter: 'blur(16px)', WebkitBackdropFilter: 'blur(16px)' }),
      }}
    >
      <Icon name={icon} size={18} fv="'FILL' 0, 'wght' 500" style={spin ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
      {label}
    </button>
  );
}
