'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation, Trans } from 'react-i18next';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { api, errorMessage } from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { Icon } from '@/components/neon/primitives';
import { LogoTile, integrationError, type Source } from './catalog';
import { BackButton, NextButton, OptionCard, PanelSelect, SidePanel } from './SidePanel';
import { pickSpreadsheet, type PickedFile } from './google-picker';

export interface GoogleStatus {
  configured: boolean;
  pickerReady: boolean;
  account: { id: string; email: string; status: string; lastError: { code: string; message: string | null } | null } | null;
}

interface Target { id: string; label: string; type: string; required: boolean }
interface Preview {
  headerRow: number;
  headers: string[];
  sample: Array<Record<string, string>>;
  rowCount: number;
  mapping: Record<string, string>;
}
interface Template { id: string; name: string; metaStatus?: string | null; language?: string }

const KNOWN_TARGETS = ['phone', 'name', 'first_name', 'last_name', 'email', 'company', 'notes', 'tags', 'city', 'campaign', 'consent', 'country_code'];

type Kind = 'GOOGLE_SHEETS' | 'GOOGLE_FORMS';

export function SheetsConnect({ open, kind, google, onClose, onConnected, startAt = 0 }: {
  open: boolean;
  kind: Kind;
  google: GoogleStatus | null;
  onClose: () => void;
  onConnected: () => void;
  startAt?: number;
}) {
  const { t, i18n } = useTranslation('integrations');
  const { error: toastError } = useToast();
  const reduce = useReducedMotion();

  const [step, setStep] = useState(startAt);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [tabs, setTabs] = useState<string[]>([]);
  const [sheetName, setSheetName] = useState('');
  const [importExisting, setImportExisting] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [targets, setTargets] = useState<Target[]>([]);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [welcome, setWelcome] = useState(true);
  const [welcomeId, setWelcomeId] = useState('');
  const [assign, setAssign] = useState(true);
  const [writeBack, setWriteBack] = useState(false);
  const [consent, setConsent] = useState(false);
  const [created, setCreated] = useState<Source | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  // Fresh panel each time it opens.
  useEffect(() => {
    if (!open) return;
    setStep(startAt);
    setFile(null);
    setTabs([]);
    setSheetName('');
    setImportExisting(false);
    setPreview(null);
    setMapping({});
    setCreated(null);
    setProblem(null);
    setWriteBack(false);
    setConsent(false);
  }, [open, startAt]);

  useEffect(() => {
    if (!open) return;
    api.get<{ targets: Target[] }>('/api/integrations/targets').then((r) => setTargets(r.targets)).catch(() => setTargets([]));
    api.get<Template[]>('/api/templates')
      .then((list) => {
        const approved = (Array.isArray(list) ? list : []).filter((tpl) => tpl.metaStatus === 'APPROVED');
        setTemplates(approved);
        setWelcomeId((id) => id || approved[0]?.id || '');
        if (!approved.length) setWelcome(false);
      })
      .catch(() => setTemplates([]));
  }, [open]);

  const connected = google?.account && google.account.status === 'CONNECTED';
  const forms = kind === 'GOOGLE_FORMS';

  // ── Step 1: Google account ──
  const signIn = async () => {
    setBusy(true);
    try {
      const returnTo = `/integrations?connect=${kind}`;
      const { url } = await api.get<{ url: string }>(`/api/integrations/google/connect?returnTo=${encodeURIComponent(returnTo)}`);
      window.location.assign(url);
    } catch (err) {
      toastError(integrationError(t, err, errorMessage));
      setBusy(false);
    }
  };

  // ── Step 2: file + sheet ──
  const loadPreview = useCallback(async (spreadsheetId: string, tab: string) => {
    setPreview(null);
    setProblem(null);
    try {
      const p = await api.get<Preview>(`/api/integrations/google/spreadsheets/${encodeURIComponent(spreadsheetId)}/preview?sheet=${encodeURIComponent(tab)}`);
      setPreview(p);
      setMapping(p.mapping);
    } catch (err) {
      setProblem(integrationError(t, err, errorMessage));
    }
  }, [t]);

  const pick = async () => {
    setBusy(true);
    setProblem(null);
    try {
      const creds = await api.get<{ accessToken: string; apiKey: string | null; appId: string | null }>('/api/integrations/google/picker');
      if (!creds.apiKey || !creds.appId) {
        setProblem(t('sheets.file.pickerNotReady'));
        return;
      }
      const picked = await pickSpreadsheet({
        accessToken: creds.accessToken,
        apiKey: creds.apiKey,
        appId: creds.appId,
        locale: i18n.language === 'ar' ? 'ar' : 'en',
        title: forms ? t('sheets.file.titleForms') : t('sheets.file.title'),
      });
      if (!picked) return;
      setFile(picked);
      const info = await api.get<{ sheets: Array<{ title: string }> }>(`/api/integrations/google/spreadsheets/${encodeURIComponent(picked.id)}`);
      const names = info.sheets.map((s) => s.title);
      setTabs(names);
      setSheetName(names[0] ?? '');
      if (names[0]) await loadPreview(picked.id, names[0]);
    } catch (err) {
      setProblem(integrationError(t, err, errorMessage));
    } finally {
      setBusy(false);
    }
  };

  // ── Step 3: columns ──
  const headers = useMemo(() => (preview?.headers ?? []).filter(Boolean), [preview]);
  const phoneMapped = Object.values(mapping).includes('phone');
  const consentMapped = Object.values(mapping).includes('consent');
  const targetLabel = (target: Target) =>
    KNOWN_TARGETS.includes(target.id) ? t(`sheets.columns.targets.${target.id}`) : t('sheets.columns.custom', { label: target.label });

  const setColumn = (header: string, target: string) =>
    setMapping((m) => {
      const next = { ...m };
      // One column per target: picking a target elsewhere frees it here.
      if (target !== 'ignore') for (const key of Object.keys(next)) if (next[key] === target) delete next[key];
      if (target === 'ignore') delete next[header];
      else next[header] = target;
      return next;
    });

  // ── Step 4: connect ──
  const connect = async () => {
    if (!file || !preview) return;
    setBusy(true);
    try {
      const source = await api.post<Source>('/api/integrations/google/sheets', {
        type: kind,
        spreadsheetId: file.id,
        sheetName,
        mapping,
        importExisting,
        consentRequired: consent && consentMapped,
        writeBack,
        onNewLead: { welcomeTemplateId: welcome && welcomeId ? welcomeId : null, autoAssign: assign },
      });
      setCreated(source);
      setStep(4);
      onConnected();
    } catch (err) {
      toastError(integrationError(t, err, errorMessage));
    } finally {
      setBusy(false);
    }
  };

  // ── Step 5: live import progress ──
  const [progress, setProgress] = useState<{ total: number; done: number } | null>(null);
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => {
    if (step !== 4 || !created) return;
    if (!importExisting) return;
    let tries = 0;
    const tick = async () => {
      tries++;
      try {
        const s = await api.get<Source>(`/api/integrations/${created.id}`);
        if (s.progress) setProgress(s.progress);
        if ((s.progress && s.progress.done >= s.progress.total) || tries > 120) {
          if (pollRef.current) clearInterval(pollRef.current);
          onConnected();
        }
      } catch {
        /* keep polling */
      }
    };
    void tick();
    pollRef.current = setInterval(tick, 1500);
    return () => {
      if (pollRef.current) clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, created, importExisting]);

  const canNext =
    step === 0 ? Boolean(connected) : step === 1 ? Boolean(file && sheetName && preview) : step === 2 ? phoneMapped : true;

  const next = () => {
    if (step === 3) return void connect();
    if (step === 4) return onClose();
    setStep((s) => s + 1);
  };
  const nextLabel = step === 3 ? t('sheets.connectSheet') : step === 4 ? t('sheets.finish') : t('sheets.next');

  const stepLabels = [t('sheets.steps.account'), t('sheets.steps.file'), t('sheets.steps.columns'), t('sheets.steps.actions')];
  const minutes = Math.round((created?.pollIntervalSec ?? 300) / 60);

  return (
    <SidePanel
      open={open}
      onClose={onClose}
      label={forms ? t('sheets.titleForms') : t('sheets.title')}
      logo={<LogoTile mark={{ brand: forms ? 'googleForms' : 'googleSheets' }} size={40} />}
      title={forms ? t('sheets.titleForms') : t('sheets.title')}
      subtitle={t('sheets.subtitle')}
      steps={step < 4 ? { labels: stepLabels, current: step } : null}
      footer={
        <>
          {step > 0 && step < 4 && <BackButton label={t('sheets.back')} onClick={() => setStep((s) => s - 1)} />}
          <NextButton label={nextLabel} onClick={next} disabled={!canNext} busy={busy && step === 3} />
        </>
      }
    >
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step}
          initial={reduce ? false : { opacity: 0, x: i18n.dir() === 'rtl' ? -14 : 14 }}
          animate={{ opacity: 1, x: 0 }}
          exit={reduce ? { opacity: 0 } : { opacity: 0, x: i18n.dir() === 'rtl' ? 14 : -14 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        >
          {step === 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <span style={{ fontSize: 18, fontWeight: 600 }}>{t('sheets.account.title')}</span>
              {connected ? (
                <>
                  <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.7 }}>{t('sheets.account.linked')}</span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14, borderRadius: 16, background: 'rgba(61,245,166,.08)', border: '1px solid rgba(61,245,166,.4)' }}>
                    <LogoTile mark={{ brand: 'google' }} size={40} />
                    <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                      <span className="neo-num" dir="ltr" style={{ fontSize: 14, fontWeight: 600, textAlign: 'start', letterSpacing: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>{google!.account!.email}</span>
                      <span style={{ fontSize: 11, color: 'var(--accT)' }}>{t('sheets.account.linkedBadge')}</span>
                    </span>
                    <Icon name="check_circle" size={22} fv="'FILL' 1, 'wght' 600" style={{ color: 'var(--accT)' }} />
                  </div>
                  <button type="button" onClick={signIn} className="neo-pill" style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 12px', borderRadius: 999, border: 0, background: 'transparent', color: 'var(--muted)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>
                    <Icon name="swap_horiz" size={16} fv="'FILL' 0, 'wght' 400" />
                    {t('sheets.account.other')}
                  </button>
                </>
              ) : google && !google.configured ? (
                <Notice tone="warn" text={t('google.notConfigured')} />
              ) : (
                <>
                  <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.7 }}>{google?.account ? t('google.needsReconnect') : t('sheets.account.needed')}</span>
                  <button type="button" onClick={signIn} disabled={busy} className="neo-pill" style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 10, height: 46, borderRadius: 999, border: '1px solid var(--line2)', background: '#FFFFFF', color: '#1F1F1F', font: 'inherit', fontSize: 14, fontWeight: 600, cursor: 'pointer' }}>
                    <LogoTile mark={{ brand: 'google' }} size={22} radius={6} />
                    {google?.account ? t('reconnect') : t('sheets.account.signIn')}
                  </button>
                </>
              )}
            </div>
          )}

          {step === 1 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <span style={{ fontSize: 18, fontWeight: 600 }}>{forms ? t('sheets.file.titleForms') : t('sheets.file.title')}</span>
              {forms && <Notice tone="info" text={t('sheets.file.formsHint')} />}
              {file ? (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 16, background: 'rgba(61,245,166,.08)', border: '1px solid rgba(61,245,166,.45)' }}>
                  <LogoTile mark={{ brand: 'googleSheets' }} size={36} />
                  <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span dir="auto" style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</span>
                    <span style={{ fontSize: 11, color: 'var(--muted)' }}>
                      {preview ? t('sheets.file.rows', { count: preview.rowCount }) : t('sheets.file.fromDrive')}
                    </span>
                  </span>
                  <button type="button" onClick={pick} disabled={busy} className="neo-pill" style={{ height: 32, padding: '0 12px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>
                    {t('sheets.file.change')}
                  </button>
                </div>
              ) : (
                <button type="button" onClick={pick} disabled={busy} className="neo-pill" style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '14px', borderRadius: 16, border: '1px dashed var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer', textAlign: 'start' }}>
                  <LogoTile mark={{ brand: 'googleSheets' }} size={36} />
                  <span style={{ flex: 1 }}>{t('sheets.file.pick')}</span>
                  <Icon name={busy ? 'progress_activity' : 'folder_open'} size={20} fv="'FILL' 0, 'wght' 400" style={busy ? { animation: 'neo-spin 1s linear infinite' } : { color: 'var(--muted)' }} />
                </button>
              )}
              {problem && <Notice tone="warn" text={problem} />}
              {file && (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                    {t('sheets.file.sheet')}
                    <PanelSelect value={sheetName} onChange={(v) => { setSheetName(v); void loadPreview(file.id, v); }}>
                      {tabs.map((tab) => <option key={tab} value={tab}>{tab}</option>)}
                    </PanelSelect>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                    {t('sheets.file.import')}
                    <PanelSelect value={importExisting ? 'all' : 'new'} onChange={(v) => setImportExisting(v === 'all')}>
                      <option value="new">{t('sheets.file.newOnly')}</option>
                      <option value="all">{t('sheets.file.existingAndNew')}</option>
                    </PanelSelect>
                  </label>
                </div>
              )}
              {file && !preview && !problem && (
                <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--muted)' }}>
                  <Icon name="progress_activity" size={16} fv="'FILL' 0, 'wght' 400" style={{ animation: 'neo-spin 1s linear infinite' }} />
                  {t('sheets.file.loading')}
                </span>
              )}
            </div>
          )}

          {step === 2 && preview && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span style={{ fontSize: 18, fontWeight: 600 }}>{t('sheets.columns.title')}</span>
              <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.7 }}>{t('sheets.columns.sub')}</span>
              {headers.map((header) => {
                const value = mapping[header] ?? 'ignore';
                const auto = preview.mapping[header] && preview.mapping[header] === value;
                const example = preview.sample.find((row) => row[header])?.[header] ?? '—';
                return (
                  <div key={header} style={{ display: 'grid', gridTemplateColumns: '1fr 24px 1fr', alignItems: 'center', gap: 8, padding: '10px 12px', borderRadius: 14, background: 'var(--card)', border: `1px solid ${value === 'phone' ? 'rgba(61,245,166,.35)' : 'var(--line)'}` }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                      <span dir="auto" style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{header}</span>
                      <span dir="auto" style={{ fontSize: 11, color: 'var(--dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t('sheets.columns.example', { value: example })}</span>
                    </div>
                    <Icon name={i18n.dir() === 'rtl' ? 'arrow_back' : 'arrow_forward'} size={18} fv="'FILL' 0, 'wght' 400" style={{ color: value === 'ignore' ? 'var(--dim)' : 'var(--accT)' }} />
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
                      <PanelSelect value={value} onChange={(v) => setColumn(header, v)} ariaLabel={header}>
                        {targets.map((target) => <option key={target.id} value={target.id}>{targetLabel(target)}</option>)}
                        <option value="ignore">{t('sheets.columns.ignore')}</option>
                      </PanelSelect>
                      {auto && (
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 10, color: 'var(--accT)' }}>
                          <Icon name="auto_awesome" size={12} fv="'FILL' 1, 'wght' 400" />
                          {t('sheets.columns.auto')}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
              {!phoneMapped && <Notice tone="warn" text={t('sheets.columns.needPhone')} />}
              <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                <Icon name="info" size={15} fv="'FILL' 0, 'wght' 400" />
                {t('sheets.columns.info')}
              </span>
            </div>
          )}

          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span style={{ fontSize: 18, fontWeight: 600 }}>{t('sheets.actions.title')}</span>
              <OptionCard icon="person_add" title={t('sheets.actions.contact')} sub={t('sheets.actions.contactSub', { source: forms ? 'Google Forms' : 'Google Sheets' })} checked disabled />
              <OptionCard icon="chat" title={t('sheets.actions.welcome')} sub={t('sheets.actions.welcomeSub')} checked={welcome} onChange={setWelcome} disabled={!templates?.length}>
                <span style={{ marginTop: 6 }}>
                  {templates && templates.length ? (
                    <PanelSelect value={welcomeId} onChange={setWelcomeId} ariaLabel={t('sheets.actions.welcome')}>
                      {templates.map((tpl) => <option key={tpl.id} value={tpl.id}>{tpl.name}</option>)}
                    </PanelSelect>
                  ) : templates ? (
                    <span style={{ fontSize: 11, color: 'var(--ambT)' }}>{t('sheets.actions.noTemplates')}</span>
                  ) : null}
                </span>
              </OptionCard>
              <OptionCard icon="group" title={t('sheets.actions.assign')} sub={t('sheets.actions.assignSub')} checked={assign} onChange={setAssign} />
              <OptionCard icon="sync_alt" title={t('sheets.actions.sync')} sub={t('sheets.actions.syncSub')} checked={writeBack} onChange={setWriteBack} />
              {consentMapped && (
                <OptionCard icon="verified_user" title={t('sheets.actions.consent')} sub={t('sheets.actions.consentSub')} checked={consent} onChange={setConsent} />
              )}
            </div>
          )}

          {step === 4 && created && (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center', gap: 14, padding: '20px 0' }}>
              <motion.span
                initial={reduce ? false : { scale: 0.6, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                transition={{ type: 'spring', stiffness: 320, damping: 18 }}
                style={{ width: 72, height: 72, borderRadius: '50%', background: 'rgba(61,245,166,.14)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 0 0 10px rgba(61,245,166,.05)' }}
              >
                <Icon name="check" size={40} fv="'FILL' 0, 'wght' 700" />
              </motion.span>
              <span style={{ fontSize: 20, fontWeight: 600 }}>{t('sheets.done.title')}</span>
              <span style={{ fontSize: 13, color: 'var(--muted)', lineHeight: 1.7 }}>
                <Trans t={t} i18nKey="sheets.done.sub" values={{ name: created.name, minutes }} components={{ b: <b dir="auto" style={{ color: 'var(--text)' }} /> }} />
              </span>
              {importExisting && (
                <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 6, padding: 14, borderRadius: 16, background: 'var(--card)', border: '1px solid var(--line)', boxSizing: 'border-box' }}>
                  <span style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <span>{progress && progress.done >= progress.total ? t('sheets.done.imported') : t('sheets.done.importing')}</span>
                    <span className="neo-num" style={{ letterSpacing: 0 }}>{progress?.done ?? 0} / {progress?.total ?? preview?.rowCount ?? 0}</span>
                  </span>
                  <span style={{ height: 6, borderRadius: 6, background: 'var(--card3)', overflow: 'hidden' }}>
                    <span style={{ display: 'block', height: '100%', width: `${progress?.total ? Math.round((progress.done / progress.total) * 100) : 0}%`, background: '#3DF5A6', borderRadius: 6, transition: 'width .4s cubic-bezier(.16,1,.3,1)' }} />
                  </span>
                </div>
              )}
            </div>
          )}
        </motion.div>
      </AnimatePresence>
    </SidePanel>
  );
}

export function Notice({ tone, text }: { tone: 'warn' | 'info'; text: string }) {
  const warn = tone === 'warn';
  return (
    <span role={warn ? 'alert' : undefined} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, padding: '10px 12px', borderRadius: 12, fontSize: 12, lineHeight: 1.6, background: warn ? 'rgba(255,181,71,.10)' : 'var(--card)', color: warn ? 'var(--ambT)' : 'var(--muted)', border: `1px solid ${warn ? 'rgba(255,181,71,.25)' : 'var(--line)'}` }}>
      <Icon name={warn ? 'error' : 'info'} size={16} fv="'FILL' 0, 'wght' 400" style={{ flex: 'none', marginTop: 1 }} />
      <span>{text}</span>
    </span>
  );
}
