'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api, errorMessage } from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useLiveData } from '@/hooks/useLiveData';
import { Icon } from '@/components/neon/primitives';
import { relativeTime } from '@/components/pages';
import { LogoTile, integrationError, markFor, speedLabel, type Source } from './catalog';
import { OptionCard, SidePanel } from './SidePanel';
import { Notice } from './SheetsConnect';

interface Activity {
  counts: Record<string, number>;
  events: Array<{
    id: string;
    status: 'PENDING' | 'PROCESSING' | 'PROCESSED' | 'SKIPPED' | 'FAILED';
    reason: string | null;
    reasonDetail: string | null;
    isNewContact: boolean;
    receivedAt: string;
    contact: { id: string; name: string | null; phone: string } | null;
  }>;
  logs: Array<{ id: string; level: string; code: string; message: string | null; at: string }>;
}

const OUTCOME_TONE: Record<string, { fg: string; bg: string; icon: string }> = {
  PROCESSED: { fg: 'var(--accT)', bg: 'rgba(61,245,166,.12)', icon: 'check' },
  SKIPPED: { fg: 'var(--ambT)', bg: 'rgba(255,181,71,.12)', icon: 'block' },
  FAILED: { fg: 'var(--redT)', bg: 'rgba(255,122,107,.12)', icon: 'error' },
  PENDING: { fg: 'var(--muted)', bg: 'var(--card2)', icon: 'schedule' },
  PROCESSING: { fg: 'var(--muted)', bg: 'var(--card2)', icon: 'progress_activity' },
};

const SHEETS = ['GOOGLE_SHEETS', 'GOOGLE_FORMS'];

export function SourceDetails({ sourceId, manager, onClose, onChanged, onReconnectGoogle }: {
  sourceId: string | null;
  manager: boolean;
  onClose: () => void;
  onChanged: () => void;
  onReconnectGoogle: () => void;
}) {
  const { t, i18n } = useTranslation('integrations');
  const { success, error: toastError } = useToast();
  const lang = i18n.language === 'ar' ? 'ar' : 'en';
  const [source, setSource] = useState<Source | null>(null);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [script, setScript] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const load = useCallback(async () => {
    if (!sourceId) return;
    try {
      const [s, a] = await Promise.all([
        api.get<Source>(`/api/integrations/${sourceId}?lang=${lang}`),
        api.get<Activity>(`/api/integrations/${sourceId}/activity?lang=${lang}&limit=40`),
      ]);
      setSource(s);
      setActivity(a);
    } catch (err) {
      toastError(errorMessage(err));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, lang]);

  useEffect(() => {
    setSource(null);
    setActivity(null);
    setScript(null);
    setConfirming(false);
    void load();
  }, [load]);
  useLiveData(['integrations', 'contacts'], () => void load());

  const isSheet = source ? SHEETS.includes(source.type) : false;

  const syncNow = async () => {
    if (!source) return;
    setSyncing(true);
    try {
      const r = await api.post<{ recorded: number }>(`/api/integrations/${source.id}/sync`, {});
      success(t('details.synced', { count: r.recorded }));
      await load();
      onChanged();
    } catch (err) {
      toastError(integrationError(t, err, errorMessage));
    } finally {
      setSyncing(false);
    }
  };

  const patch = async (data: Record<string, unknown>) => {
    if (!source) return;
    try {
      const s = await api.patch<Source>(`/api/integrations/${source.id}`, data);
      setSource((prev) => ({ ...(prev as Source), ...s }));
      success(t('details.saved'));
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  const setWriteBack = async (enabled: boolean) => {
    if (!source) return;
    try {
      await api.post(`/api/integrations/${source.id}/write-back`, { enabled });
      setSource((prev) => prev && { ...prev, config: { ...(prev.config ?? {}), writeBack: { ...(prev.config?.writeBack ?? {}), enabled } } });
      success(t('details.saved'));
    } catch (err) {
      toastError(integrationError(t, err, errorMessage));
    }
  };

  const copyScript = async () => {
    if (!source) return;
    try {
      const text = script ?? (await api.get<{ script: string }>(`/api/integrations/${source.id}/apps-script`)).script;
      setScript(text);
      await navigator.clipboard.writeText(text);
      success(t('details.copied'));
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  const retry = async (eventId: string) => {
    if (!source) return;
    try {
      await api.post(`/api/integrations/${source.id}/events/${eventId}/retry`, {});
      await load();
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  const disconnect = async () => {
    if (!source) return;
    try {
      await api.post(`/api/integrations/${source.id}/disconnect`, {});
      success(t('details.disconnected'));
      onChanged();
      onClose();
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  const attention = source?.status === 'NEEDS_ATTENTION';
  const tokenProblem = source?.lastError?.code === 'TOKEN_EXPIRED';

  return (
    <SidePanel
      open={Boolean(sourceId)}
      onClose={onClose}
      label={source?.name ?? t('sourceSettings')}
      logo={<LogoTile mark={markFor(source?.type ?? 'WEBHOOK')} size={40} />}
      title={source?.name ?? '…'}
      subtitle={source ? `${t(`catalog.${source.type}.name`)} · ${t(`status.${source.status}`)}` : undefined}
    >
      {!source ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {[0, 1, 2].map((i) => <span key={i} className="skeleton" style={{ height: 56, borderRadius: 14 }} />)}
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {attention && source.lastError && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Notice tone="warn" text={source.lastError.message ?? t('status.NEEDS_ATTENTION')} />
              {manager && (
                <button
                  type="button"
                  onClick={tokenProblem ? onReconnectGoogle : syncNow}
                  className="neo-pill"
                  style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 8, height: 38, padding: '0 16px', borderRadius: 999, border: 0, background: '#3DF5A6', color: '#062417', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}
                >
                  <Icon name={tokenProblem ? 'link' : 'refresh'} size={17} fv="'FILL' 0, 'wght' 600" />
                  {tokenProblem ? t('reconnect') : t('details.syncNow')}
                </button>
              )}
            </div>
          )}

          {/* Compact facts row, not three cards */}
          <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', borderRadius: 16, border: '1px solid var(--line)', background: 'var(--card)', overflow: 'hidden' }}>
            {[
              [t('details.speed'), speedLabel(t, source.speed, source.pollIntervalSec)],
              [t('details.leads'), source.leadCount.toLocaleString('en-US')],
              [t('details.lastSync'), source.lastSyncAt ? relativeTime(new Date(source.lastSyncAt), i18n.language) : '—'],
            ].map(([label, value], i) => (
              <div key={label} style={{ padding: '12px 14px', borderInlineStart: i ? '1px solid var(--line)' : undefined, minWidth: 0 }}>
                <dt style={{ fontSize: 11, color: 'var(--dim)' }}>{label}</dt>
                <dd className="neo-num" style={{ margin: '4px 0 0', fontSize: 14, fontWeight: 600, letterSpacing: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{value}</dd>
              </div>
            ))}
          </dl>

          {isSheet && manager && source.status !== 'DISCONNECTED' && !(attention && source.lastError) && (
            <button
              type="button"
              onClick={syncNow}
              disabled={syncing}
              className="neo-pill"
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 8, height: 40, borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 13, fontWeight: 500, cursor: 'pointer' }}
            >
              <Icon name="sync" size={18} fv="'FILL' 0, 'wght' 500" style={syncing ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
              {t('details.syncNow')}
            </button>
          )}

          <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <span style={{ fontSize: 11, fontWeight: 600, letterSpacing: '.08em', color: 'var(--dim)' }}>{t('details.activity')}</span>
            {!activity?.events.length ? (
              <span style={{ fontSize: 12, color: 'var(--muted)', padding: '10px 0' }}>{t('details.noActivity')}</span>
            ) : (
              <ol style={{ listStyle: 'none', margin: 0, padding: 0, borderRadius: 16, border: '1px solid var(--line)', background: 'var(--card)', overflow: 'hidden' }}>
                {activity.events.map((e, i) => {
                  const tone = OUTCOME_TONE[e.status] ?? OUTCOME_TONE.PENDING;
                  const who = e.contact ? e.contact.name || e.contact.phone : null;
                  return (
                    <li key={e.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderTop: i ? '1px solid var(--line)' : undefined }}>
                      <span style={{ flex: 'none', width: 28, height: 28, borderRadius: '50%', background: tone.bg, color: tone.fg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        <Icon name={tone.icon} size={16} fv="'FILL' 0, 'wght' 600" />
                      </span>
                      <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                        <span dir="auto" style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {who ?? t(`details.outcome.${e.status}`)}
                        </span>
                        <span style={{ fontSize: 11, color: e.status === 'PROCESSED' ? 'var(--dim)' : tone.fg }}>
                          {e.status === 'PROCESSED'
                            ? (e.isNewContact ? t('details.newContact') : t('details.merged'))
                            : e.reason ?? t(`details.outcome.${e.status}`)}
                        </span>
                      </span>
                      {manager && (e.status === 'FAILED' || e.status === 'SKIPPED') ? (
                        <button type="button" onClick={() => retry(e.id)} className="neo-pill" style={{ height: 28, padding: '0 10px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 11, cursor: 'pointer' }}>
                          {t('details.retry')}
                        </button>
                      ) : (
                        <span className="neo-num" style={{ fontSize: 11, color: 'var(--dim)', letterSpacing: 0, whiteSpace: 'nowrap' }}>{relativeTime(new Date(e.receivedAt), i18n.language)}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          {isSheet && manager && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 14, borderRadius: 16, border: '1px solid var(--line)', background: 'var(--card)' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600 }}>
                <Icon name="bolt" size={17} fv="'FILL' 1, 'wght' 500" style={{ color: 'var(--ambT)' }} />
                {t('details.instant')}
              </span>
              <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>{t('details.instantSub')}</span>
              <button type="button" onClick={copyScript} className="neo-pill" style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>
                <Icon name="content_copy" size={15} fv="'FILL' 0, 'wght' 400" />
                {t('details.copyScript')}
              </button>
            </section>
          )}

          {manager && (
            <section style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {isSheet && (
                <OptionCard icon="sync_alt" title={t('details.writeBack')} sub={t('sheets.actions.syncSub')} checked={Boolean(source.config?.writeBack?.enabled)} onChange={setWriteBack} />
              )}
              {source.mapping && Object.values(source.mapping).includes('consent') && (
                <OptionCard icon="verified_user" title={t('details.consent')} sub={t('sheets.actions.consentSub')} checked={source.consentRequired} onChange={(v) => patch({ consentRequired: v })} />
              )}
            </section>
          )}

          {manager && source.status !== 'DISCONNECTED' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 6, borderTop: '1px solid var(--line)' }}>
              {confirming ? (
                <>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('details.disconnectConfirm')}</span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button type="button" onClick={disconnect} className="neo-pill" style={{ height: 36, padding: '0 14px', borderRadius: 999, border: 0, background: '#E5484D', color: '#FFFFFF', font: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>{t('details.disconnect')}</button>
                    <button type="button" onClick={() => setConfirming(false)} className="neo-pill" style={{ height: 36, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>{t('sheets.back')}</button>
                  </div>
                </>
              ) : (
                <button type="button" onClick={() => setConfirming(true)} className="neo-pill" style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 12px', borderRadius: 999, border: 0, background: 'transparent', color: 'var(--redT)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>
                  <Icon name="link_off" size={16} fv="'FILL' 0, 'wght' 400" />
                  {t('details.disconnect')}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </SidePanel>
  );
}
