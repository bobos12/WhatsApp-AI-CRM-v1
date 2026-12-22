'use client';

import { useCallback, useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { api, errorMessage } from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useLiveData } from '@/hooks/useLiveData';
import { Icon } from '@/components/neon/primitives';
import { relativeTime } from '@/components/pages';
import { NextButton, PanelSelect, SidePanel } from '../SidePanel';
import { Notice } from '../SheetsConnect';
import { ACTION_ICON, TRIGGER_ICON, conditionSentence, suggestName } from './describe';
import {
  ACTION_TYPES, CONDITION_TYPES, LEAD_STATUSES, SHEET_SOURCE_TYPES, TRIGGER_TYPES, UNIT_MINUTES,
  blankAction, blankCondition, blankTrigger, draftProblem, isApproved, splitMinutes,
  type Action, type ActionType, type Automation, type Condition, type ConditionType, type Draft, type LeadStatus, type Options, type Run, type TriggerType,
} from './model';

const INPUT: CSSProperties = {
  width: '100%', height: 36, padding: '0 10px', borderRadius: 10, border: '1px solid var(--line2)', background: 'var(--card2)',
  color: 'var(--text)', font: 'inherit', fontSize: 12, boxSizing: 'border-box', outline: 'none',
};
const LABEL: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)', minWidth: 0 };
const SECTION: CSSProperties = { fontSize: 11, fontWeight: 600, letterSpacing: '.08em', color: 'var(--dim)' };
const CARD: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 10, padding: 12, borderRadius: 16, background: 'var(--card)', border: '1px solid var(--line)' };
const GHOST: CSSProperties = {
  alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 14px', borderRadius: 999,
  border: '1px dashed var(--line2)', background: 'transparent', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer',
};
const EASE = [0.16, 1, 0.3, 1] as const;

const RUN_TONE: Record<string, { fg: string; bg: string; icon: string }> = {
  COMPLETED: { fg: 'var(--accT)', bg: 'rgba(61,245,166,.12)', icon: 'check' },
  FAILED: { fg: 'var(--redT)', bg: 'rgba(255,122,107,.12)', icon: 'error' },
  SKIPPED: { fg: 'var(--ambT)', bg: 'rgba(255,181,71,.12)', icon: 'block' },
  CANCELLED: { fg: 'var(--muted)', bg: 'var(--card2)', icon: 'do_not_disturb_on' },
  WAITING: { fg: 'var(--ambT)', bg: 'rgba(255,181,71,.12)', icon: 'hourglass_top' },
  PENDING: { fg: 'var(--muted)', bg: 'var(--card2)', icon: 'schedule' },
  RUNNING: { fg: 'var(--muted)', bg: 'var(--card2)', icon: 'progress_activity' },
};
const STEP_TONE: Record<string, string> = { ok: 'var(--accT)', skipped: 'var(--ambT)', failed: 'var(--redT)', deferred: 'var(--ambT)', waiting: 'var(--ambT)', sending: 'var(--muted)', uncertain: 'var(--ambT)' };

export function AutomationBuilder({ open, initial, options, manager, onClose, onSaved, onDeleted }: {
  open: boolean;
  initial: Draft | null;
  options: Options | null;
  manager: boolean;
  onClose: () => void;
  onSaved: (a: Automation, created: boolean) => void;
  onDeleted: (id: string) => void;
}) {
  const { t, i18n } = useTranslation(['integrations', 'leads']);
  const { success, error: toastError } = useToast();
  const reduce = useReducedMotion();
  const [d, setD] = useState<Draft | null>(initial);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addingCond, setAddingCond] = useState(false);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [openRun, setOpenRun] = useState<string | null>(null);

  useEffect(() => {
    setD(initial);
    setConfirmDelete(false);
    setAdding(false);
    setAddingCond(false);
    setRuns(null);
    setOpenRun(null);
  }, [initial]);

  const id = initial?.id ?? null;
  const loadRuns = useCallback(async () => {
    if (!id) return;
    try {
      setRuns(await api.get<Run[]>(`/api/integrations/automations/${id}/runs?limit=30`));
    } catch {
      setRuns((r) => r ?? []);
    }
  }, [id]);
  useEffect(() => { if (open) void loadRuns(); }, [open, loadRuns]);
  useLiveData(['automations'], () => { if (open) void loadRuns(); }, { id });

  if (!d) return <SidePanel open={false} onClose={onClose} label="" logo={null} title=""><span /></SidePanel>;

  const set = (patch: Partial<Draft>) => setD((prev) => (prev ? { ...prev, ...patch } : prev));
  const setAction = (i: number, a: Action) => set({ actions: d.actions.map((x, n) => (n === i ? a : x)) });
  const moveAction = (i: number, by: -1 | 1) => {
    const next = d.actions.slice();
    const [a] = next.splice(i, 1);
    next.splice(i + by, 0, a);
    set({ actions: next });
  };
  const setCond = (i: number, c: Condition) => set({ conditions: d.conditions.map((x, n) => (n === i ? c : x)) });
  const hasWait = d.actions.some((a) => a.type === 'wait');

  const save = async () => {
    const problem = draftProblem(d);
    if (problem) return toastError(t(`auto.problems.${problem}`));
    setSaving(true);
    const body = { ...d, name: d.name.trim() || suggestName(t, d, options) };
    delete (body as { id?: string }).id;
    try {
      const saved = d.id
        ? await api.put<Automation>(`/api/integrations/automations/${d.id}`, body)
        : await api.post<Automation>('/api/integrations/automations', body);
      success(d.id ? t('auto.builder.saved') : t('auto.builder.created'));
      onSaved(saved, !d.id);
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!d.id) return;
    try {
      await api.delete(`/api/integrations/automations/${d.id}`);
      success(t('auto.builder.deleted'));
      onDeleted(d.id);
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  const retry = async (runId: string) => {
    if (!d.id) return;
    try {
      await api.post(`/api/integrations/automations/${d.id}/runs/${runId}/retry`, {});
      await loadRuns();
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  const appear = reduce
    ? {}
    : { initial: { opacity: 0, y: -6 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -6 }, transition: { duration: 0.25, ease: EASE } };

  return (
    <SidePanel
      open={open}
      onClose={onClose}
      label={d.id ? t('auto.builder.titleEdit') : t('auto.builder.titleNew')}
      logo={
        <span style={{ flex: 'none', width: 40, height: 40, borderRadius: 14, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <Icon name="smart_toy" size={21} fv="'FILL' 1, 'wght' 500" />
        </span>
      }
      title={d.id ? t('auto.builder.titleEdit') : t('auto.builder.titleNew')}
      subtitle={t('auto.builder.sub')}
      footer={manager ? <NextButton label={d.id ? t('auto.builder.save') : t('auto.builder.create')} onClick={save} busy={saving} /> : undefined}
    >
      <fieldset disabled={!manager} style={{ margin: 0, padding: 0, border: 0, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
        <label style={LABEL}>
          {t('auto.builder.name')}
          <input
            value={d.name}
            onChange={(e) => set({ name: e.target.value })}
            placeholder={suggestName(t, d, options)}
            maxLength={120}
            dir="auto"
            style={{ ...INPUT, height: 40, fontSize: 13 }}
          />
        </label>

        {/* ── When ── */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ ...SECTION, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ambT)' }}>
            <Icon name="bolt" size={15} fv="'FILL' 1" />
            {t('auto.builder.when')}
          </span>
          <div style={{ ...CARD, borderColor: 'rgba(255,181,71,.28)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <StepGlyph icon={TRIGGER_ICON[d.trigger.type]} tone="amber" />
              <PanelSelect value={d.trigger.type} onChange={(v) => set({ trigger: blankTrigger(v as TriggerType) })} ariaLabel={t('auto.builder.when')}>
                {TRIGGER_TYPES.map((ty) => <option key={ty} value={ty}>{t(`auto.trigger.${ty}.label`)}</option>)}
              </PanelSelect>
            </div>
            <TriggerFields d={d} set={set} options={options} />
          </div>
        </section>

        {/* ── Only if (optional) ── */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {(d.conditions.length > 0 || addingCond) && <span style={SECTION}>{t('auto.builder.onlyIf')}</span>}
          <AnimatePresence initial={false}>
            {d.conditions.map((c, i) => (
              <motion.div key={`${i}-${c.type}`} layout={!reduce} {...appear} style={{ ...CARD, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <span style={{ fontSize: 12, fontWeight: 600 }}>{t(`auto.cond.${c.type}.label`)}</span>
                  <ConditionFields c={c} onChange={(nc) => setCond(i, nc)} options={options} />
                </div>
                <IconBtn icon="close" label={t('auto.builder.remove')} onClick={() => set({ conditions: d.conditions.filter((_, n) => n !== i) })} />
              </motion.div>
            ))}
          </AnimatePresence>
          {addingCond ? (
            <Picker
              items={CONDITION_TYPES.map((ty) => ({ key: ty, icon: 'filter_alt', label: t(`auto.cond.${ty}.label`) }))}
              onPick={(ty) => { set({ conditions: [...d.conditions, blankCondition(ty as ConditionType)] }); setAddingCond(false); }}
              onCancel={() => setAddingCond(false)}
              cancelLabel={t('sheets.back')}
            />
          ) : manager && d.conditions.length < 10 && (
            <button type="button" onClick={() => setAddingCond(true)} className="neo-pill" style={{ ...GHOST, border: 0, color: 'var(--muted)', padding: '0 4px' }}>
              <Icon name="filter_alt" size={16} fv="'FILL' 0, 'wght' 400" />
              {t('auto.builder.addCondition')}
            </button>
          )}
        </section>

        {/* ── Do ── */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <span style={{ ...SECTION, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--accT)' }}>
            <Icon name="play_arrow" size={15} fv="'FILL' 1" />
            {t('auto.builder.then')}
          </span>
          <AnimatePresence initial={false}>
            {d.actions.map((a, i) => (
              <motion.div key={`${i}-${a.type}`} layout={!reduce} {...appear} style={CARD}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <StepGlyph icon={ACTION_ICON[a.type]} n={i + 1} />
                  <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {t(`auto.action.${a.type}.label`)}
                  </span>
                  {manager && (
                    <span style={{ display: 'flex', gap: 4 }}>
                      <IconBtn icon="arrow_upward" label={t('auto.builder.moveUp')} onClick={() => moveAction(i, -1)} disabled={i === 0} />
                      <IconBtn icon="arrow_downward" label={t('auto.builder.moveDown')} onClick={() => moveAction(i, 1)} disabled={i === d.actions.length - 1} />
                      <IconBtn icon="delete" label={t('auto.builder.remove')} onClick={() => set({ actions: d.actions.filter((_, n) => n !== i) })} />
                    </span>
                  )}
                </div>
                <ActionFields a={a} onChange={(na) => setAction(i, na)} options={options} />
              </motion.div>
            ))}
          </AnimatePresence>
          {!d.actions.length && !adding && <Notice tone="info" text={t('auto.problems.needStep')} />}
          {adding ? (
            <Picker
              items={ACTION_TYPES.map((ty) => ({ key: ty, icon: ACTION_ICON[ty], label: t(`auto.action.${ty}.label`) }))}
              onPick={(ty) => { set({ actions: [...d.actions, blankAction(ty as ActionType, options)] }); setAdding(false); }}
              onCancel={() => setAdding(false)}
              cancelLabel={t('sheets.back')}
            />
          ) : manager && d.actions.length < 12 && (
            <button type="button" onClick={() => setAdding(true)} className="neo-pill" style={GHOST}>
              <Icon name="add" size={16} fv="'FILL' 0, 'wght' 500" />
              {t('auto.builder.addStep')}
            </button>
          )}
        </section>

        {(hasWait || d.trigger.type === 'conversation.no_reply') && (
          <label style={{ display: 'flex', alignItems: 'flex-start', gap: 12, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={d.stopOnReply} onChange={(e) => set({ stopOnReply: e.target.checked })} style={{ width: 18, height: 18, marginTop: 1, accentColor: '#3DF5A6', flex: 'none' }} />
            <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontWeight: 600 }}>{t('auto.builder.stopOnReply')}</span>
              <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>{t('auto.builder.stopOnReplySub')}</span>
            </span>
          </label>
        )}
      </fieldset>

      {/* ── Run history (existing automations) ── */}
      {d.id && (
        <section style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 22 }}>
          <span style={SECTION}>{t('auto.builder.history')}</span>
          {runs === null ? (
            <span className="skeleton" style={{ height: 52, borderRadius: 14 }} />
          ) : !runs.length ? (
            <span style={{ fontSize: 12, color: 'var(--muted)', padding: '6px 0' }}>{t('auto.builder.noRuns')}</span>
          ) : (
            <ol style={{ listStyle: 'none', margin: 0, padding: 0, borderRadius: 16, border: '1px solid var(--line)', background: 'var(--card)', overflow: 'hidden' }}>
              {runs.map((r, i) => {
                const tone = RUN_TONE[r.status] ?? RUN_TONE.PENDING;
                const expanded = openRun === r.id;
                const why = r.errorCode
                  ? codeText(t, r.errorCode)
                  : r.status === 'WAITING' && r.nextRunAt
                    ? t('auto.builder.waitingUntil', { time: new Date(r.nextRunAt).toLocaleString(i18n.language === 'ar' ? 'ar-SA-u-nu-latn' : 'en-GB', { dateStyle: 'short', timeStyle: 'short' }) })
                    : t(`auto.runStatus.${r.status}`);
                return (
                  <li key={r.id} style={{ borderTop: i ? '1px solid var(--line)' : undefined }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px' }}>
                      <button
                        type="button"
                        onClick={() => setOpenRun(expanded ? null : r.id)}
                        aria-expanded={expanded}
                        style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, padding: 0, border: 0, background: 'transparent', color: 'inherit', font: 'inherit', textAlign: 'start', cursor: 'pointer' }}
                      >
                        <span style={{ flex: 'none', width: 28, height: 28, borderRadius: '50%', background: tone.bg, color: tone.fg, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          <Icon name={tone.icon} size={16} fv="'FILL' 0, 'wght' 600" style={r.status === 'RUNNING' ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
                        </span>
                        <span style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <span dir="auto" style={{ fontSize: 13, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {r.contact ? r.contact.name || r.contact.phone : '—'}
                          </span>
                          <span style={{ fontSize: 11, color: r.status === 'COMPLETED' ? 'var(--dim)' : tone.fg, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{why}</span>
                        </span>
                        <span className="neo-num" style={{ fontSize: 11, color: 'var(--dim)', letterSpacing: 0, whiteSpace: 'nowrap' }}>{relativeTime(new Date(r.startedAt), i18n.language)}</span>
                        <Icon name="expand_more" size={18} style={{ color: 'var(--dim)', transition: 'transform .25s cubic-bezier(.16,1,.3,1)', transform: expanded ? 'rotate(180deg)' : undefined }} />
                      </button>
                      {manager && r.status === 'FAILED' && (
                        <button type="button" onClick={() => retry(r.id)} className="neo-pill" style={{ height: 28, padding: '0 10px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 11, cursor: 'pointer' }}>
                          {t('details.retry')}
                        </button>
                      )}
                    </div>
                    <AnimatePresence initial={false}>
                      {expanded && (
                        <motion.ol
                          initial={reduce ? false : { height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={reduce ? { opacity: 0 } : { height: 0, opacity: 0 }}
                          transition={{ duration: 0.25, ease: EASE }}
                          style={{ listStyle: 'none', margin: 0, padding: '0 12px 10px 50px', paddingInlineStart: 50, paddingInlineEnd: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: 6 }}
                        >
                          {!r.log.length && <li style={{ fontSize: 11, color: 'var(--dim)' }}>{t('auto.runStatus.PENDING')}</li>}
                          {r.log.filter((e) => e.status !== 'sending').map((e, n) => (
                            <li key={n} style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 11 }}>
                              <Icon name={ACTION_ICON[e.type] ?? 'circle'} size={14} style={{ color: STEP_TONE[e.status] ?? 'var(--muted)', marginTop: 1 }} />
                              <span style={{ flex: 1, minWidth: 0, color: 'var(--muted)', lineHeight: 1.5 }}>
                                <span style={{ color: 'var(--text)' }}>{t(`auto.action.${e.type}.label`)}</span>
                                {' · '}
                                <span style={{ color: STEP_TONE[e.status] }}>{t(`auto.stepStatus.${e.status}`)}</span>
                                {e.code && <> — {codeText(t, e.code)}</>}
                              </span>
                            </li>
                          ))}
                        </motion.ol>
                      )}
                    </AnimatePresence>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      )}

      {manager && d.id && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 18, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
          {confirmDelete ? (
            <>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t('auto.builder.deleteConfirm')}</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button type="button" onClick={remove} className="neo-pill" style={{ height: 36, padding: '0 14px', borderRadius: 999, border: 0, background: '#E5484D', color: '#FFFFFF', font: 'inherit', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>{t('auto.builder.delete')}</button>
                <button type="button" onClick={() => setConfirmDelete(false)} className="neo-pill" style={{ height: 36, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line2)', background: 'var(--card)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>{t('sheets.back')}</button>
              </div>
            </>
          ) : (
            <button type="button" onClick={() => setConfirmDelete(true)} className="neo-pill" style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6, height: 34, padding: '0 12px', borderRadius: 999, border: 0, background: 'transparent', color: 'var(--redT)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>
              <Icon name="delete" size={16} fv="'FILL' 0, 'wght' 400" />
              {t('auto.builder.delete')}
            </button>
          )}
        </div>
      )}
    </SidePanel>
  );
}

type T = (k: string, o?: Record<string, unknown>) => string;

function codeText(t: T, code: string) {
  const key = `auto.codes.${code}`;
  const text = t(key);
  return text === key ? code : text;
}

/* ─── Trigger / condition / action fields ───────────────────────────────── */

function TriggerFields({ d, set, options }: { d: Draft; set: (p: Partial<Draft>) => void; options: Options | null }) {
  const { t } = useTranslation(['integrations', 'leads']);
  const tr = d.trigger;
  switch (tr.type) {
    case 'lead.created': {
      const value = tr.sourceIds.length === 1 ? `id:${tr.sourceIds[0]}` : tr.sourceTypes.length ? `types:${tr.sourceTypes.join(',')}` : '';
      const typeOption = tr.sourceTypes.length ? tr.sourceTypes : null;
      return (
        <Row>
          <label style={LABEL}>
            {t('auto.builder.source')}
            <PanelSelect
              value={value}
              onChange={(v) => {
                if (!v) set({ trigger: { ...tr, sourceIds: [], sourceTypes: [] } });
                else if (v.startsWith('id:')) set({ trigger: { ...tr, sourceIds: [v.slice(3)], sourceTypes: [] } });
                else set({ trigger: { ...tr, sourceIds: [], sourceTypes: v.slice(6).split(',') } });
              }}
            >
              <option value="">{t('auto.builder.anySource')}</option>
              {typeOption && <option value={`types:${typeOption.join(',')}`}>{t('auto.builder.anyOf', { what: typeOption.map((ty) => t(`catalog.${ty}.name`)).join(' / ') })}</option>}
              {options?.sources.map((s) => <option key={s.id} value={`id:${s.id}`}>{s.name}</option>)}
            </PanelSelect>
          </label>
          <Check label={t('auto.builder.newOnly')} checked={tr.newOnly !== false} onChange={(newOnly) => set({ trigger: { ...tr, newOnly } })} />
        </Row>
      );
    }
    case 'lead.status_changed':
      return (
        <Row>
          <label style={LABEL}>
            {t('auto.builder.becomes')}
            <StatusSelect value={tr.to} onChange={(to) => set({ trigger: { ...tr, to } })} allowAny />
          </label>
        </Row>
      );
    case 'lead.score_reached':
      return (
        <Row>
          <label style={LABEL}>
            {t('auto.builder.minScore')}
            <NumberInput value={tr.min} min={1} max={100} onChange={(min) => set({ trigger: { ...tr, min } })} />
          </label>
        </Row>
      );
    case 'conversation.no_reply':
      return (
        <Row>
          <label style={LABEL}>
            {t('auto.builder.silentHours')}
            <NumberInput value={tr.hours} min={1} max={336} onChange={(hours) => set({ trigger: { ...tr, hours } })} />
          </label>
        </Row>
      );
    case 'tag.added':
      return (
        <Row>
          <label style={LABEL}>
            {t('auto.builder.tag')}
            <TagInput value={tr.tag} onChange={(tag) => set({ trigger: { ...tr, tag } })} options={options} />
          </label>
        </Row>
      );
    case 'message.received':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={LABEL}>
            {t('auto.builder.keyword')}
            <input value={tr.keyword ?? ''} onChange={(e) => set({ trigger: { ...tr, keyword: e.target.value || undefined } })} maxLength={120} dir="auto" placeholder={t('auto.builder.keywordPh')} style={INPUT} />
          </label>
          <Check label={t('auto.builder.firstOnly')} checked={tr.firstOnly} onChange={(firstOnly) => set({ trigger: { ...tr, firstOnly } })} />
        </div>
      );
  }
}

function ConditionFields({ c, onChange, options }: { c: Condition; onChange: (c: Condition) => void; options: Options | null }) {
  const { t } = useTranslation(['integrations', 'leads']);
  switch (c.type) {
    case 'has_tag': case 'not_tag':
      return <TagInput value={c.tag} onChange={(tag) => onChange({ ...c, tag })} options={options} />;
    case 'status_is':
      return <StatusSelect value={c.statuses} onChange={(statuses) => onChange({ ...c, statuses: statuses.length ? statuses : ['NEW_LEAD'] })} />;
    case 'score_gte':
      return <NumberInput value={c.min} min={0} max={100} onChange={(min) => onChange({ ...c, min })} />;
    case 'source_is':
      return (
        <PanelSelect value={c.sourceIds[0] ?? ''} onChange={(v) => onChange({ ...c, sourceIds: v ? [v] : [] })}>
          <option value="" disabled>{t('auto.builder.pickSource')}</option>
          {options?.sources.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </PanelSelect>
      );
    case 'has_consent':
      return <span style={{ fontSize: 11, color: 'var(--muted)' }}>{t('auto.cond.has_consent.sub')}</span>;
    case 'field':
      return <span style={{ fontSize: 12, color: 'var(--muted)' }}>{conditionSentence(t, c, options)}</span>;
  }
}

function ActionFields({ a, onChange, options }: { a: Action; onChange: (a: Action) => void; options: Options | null }) {
  const { t } = useTranslation(['integrations', 'leads']);

  switch (a.type) {
    case 'send_template': {
      const tpl = options?.templates.find((x) => x.id === a.templateId);
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {options && !options.whatsappReady && <Notice tone="warn" text={t('auto.builder.whatsappOff')} />}
          {options && !options.templates.length ? (
            <Notice tone="warn" text={t('auto.builder.noTemplates')} />
          ) : (
            <label style={LABEL}>
              {t('auto.builder.template')}
              <PanelSelect value={a.templateId} onChange={(templateId) => onChange({ ...a, templateId, variables: {} })}>
                <option value="" disabled>{t('auto.builder.pickTemplate')}</option>
                {options?.templates.map((x) => (
                  <option key={x.id} value={x.id}>{x.name}{isApproved(x) ? '' : ` · ${t('auto.builder.notApproved')}`}</option>
                ))}
              </PanelSelect>
            </label>
          )}
          {tpl && !isApproved(tpl) && (
            <Notice
              tone="warn"
              text={(tpl.metaStatus ?? '').toUpperCase() === 'REJECTED' ? t('auto.builder.templateRejected', { reason: tpl.metaRejectedReason ?? '—' }) : t('auto.builder.templatePending')}
            />
          )}
          {tpl && (
            <span dir="auto" style={{ fontSize: 12, lineHeight: 1.7, color: 'var(--muted)', padding: '10px 12px', borderRadius: 12, background: 'var(--card2)', border: '1px solid var(--line)', whiteSpace: 'pre-wrap', display: '-webkit-box', WebkitLineClamp: 4, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
              {tpl.content}
            </span>
          )}
          {tpl?.variables.map((slot) => (
            <label key={slot} style={LABEL}>
              <span>{t('auto.builder.slot', { slot: `\u2066{{${slot}}}\u2069` })}</span>
              <input
                value={a.variables[slot] ?? ''}
                onChange={(e) => onChange({ ...a, variables: { ...a.variables, [slot]: e.target.value } })}
                placeholder={/^\d+$/.test(slot) ? `{{first_name|${t('auto.builder.fallbackName')}}}` : `{{${slot}}}`}
                dir="auto"
                maxLength={300}
                style={INPUT}
              />
            </label>
          ))}
          {tpl && tpl.variables.length > 0 && (
            <span style={{ fontSize: 11, color: 'var(--dim)', lineHeight: 1.6 }}>{t('auto.builder.tokensHint', { example: `\u2066{{first_name|${t('auto.builder.fallbackName')}}}\u2069` })}</span>
          )}
          <Check label={t('auto.builder.requireConsent')} checked={a.requireConsent} onChange={(requireConsent) => onChange({ ...a, requireConsent })} />
        </div>
      );
    }
    case 'hand_to_ai':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {options && !options.aiEnabled && <Notice tone="warn" text={t('auto.builder.aiOff')} />}
          <label style={LABEL}>
            {t('auto.builder.goal')}
            <textarea
              value={a.goal ?? ''}
              onChange={(e) => onChange({ ...a, goal: e.target.value || undefined })}
              maxLength={600}
              rows={3}
              dir="auto"
              placeholder={t('auto.builder.goalPh')}
              style={{ ...INPUT, height: 'auto', padding: '8px 10px', lineHeight: 1.6, resize: 'vertical' }}
            />
          </label>
        </div>
      );
    case 'assign':
      return (
        <Row>
          <label style={LABEL}>
            {t('auto.builder.assignHow')}
            <PanelSelect value={a.mode} onChange={(mode) => onChange({ type: 'assign', mode: mode as typeof a.mode })}>
              {(['round_robin', 'user', 'team'] as const).map((m) => <option key={m} value={m}>{t(`auto.builder.assignMode.${m}`)}</option>)}
            </PanelSelect>
          </label>
          {a.mode === 'user' && (
            <label style={LABEL}>{t('auto.builder.person')}<PersonSelect options={options} value={a.userId} set={(userId) => onChange({ ...a, userId })} /></label>
          )}
          {a.mode === 'team' && (
            <label style={LABEL}>
              {t('auto.builder.team')}
              <PanelSelect value={a.teamId ?? ''} onChange={(teamId) => onChange({ ...a, teamId })}>
                <option value="" disabled>{t('auto.builder.pickTeam')}</option>
                {options?.teams.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
              </PanelSelect>
            </label>
          )}
        </Row>
      );
    case 'add_tag':
      return <TagInput value={a.tag} onChange={(tag) => onChange({ ...a, tag })} options={options} />;
    case 'set_status':
      return (
        <PanelSelect value={a.status} onChange={(status) => onChange({ ...a, status: status as LeadStatus })} ariaLabel={t('auto.action.set_status.label')}>
          {LEAD_STATUSES.map((s) => <option key={s} value={s}>{t(`leads:status.${s}`)}</option>)}
        </PanelSelect>
      );
    case 'create_task':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <label style={LABEL}>
            {t('auto.builder.taskTitle')}
            <input value={a.title} onChange={(e) => onChange({ ...a, title: e.target.value })} maxLength={200} dir="auto" style={INPUT} />
          </label>
          <Row>
            <label style={LABEL}>
              {t('auto.builder.due')}
              <NumberInput value={a.dueInHours ?? 0} min={0} max={1440} onChange={(dueInHours) => onChange({ ...a, dueInHours })} />
            </label>
            <label style={LABEL}>
              {t('auto.builder.taskFor')}
              <PanelSelect value={a.assignTo} onChange={(v) => onChange({ ...a, assignTo: v as 'owner' | 'user' })}>
                <option value="owner">{t('auto.builder.who.owner')}</option>
                <option value="user">{t('auto.builder.who.user')}</option>
              </PanelSelect>
            </label>
          </Row>
          {a.assignTo === 'user' && <PersonSelect options={options} value={a.userId} set={(userId) => onChange({ ...a, userId })} />}
        </div>
      );
    case 'notify':
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Row>
            <label style={LABEL}>
              {t('auto.builder.notifyWho')}
              <PanelSelect value={a.to} onChange={(v) => onChange({ ...a, to: v as typeof a.to })}>
                {(['owner', 'managers', 'user'] as const).map((w) => <option key={w} value={w}>{t(`auto.builder.who.${w}`)}</option>)}
              </PanelSelect>
            </label>
            {a.to === 'user' && <label style={LABEL}>{t('auto.builder.person')}<PersonSelect options={options} value={a.userId} set={(userId) => onChange({ ...a, userId })} /></label>}
          </Row>
          <label style={LABEL}>
            {t('auto.builder.message')}
            <input value={a.message ?? ''} onChange={(e) => onChange({ ...a, message: e.target.value || undefined })} maxLength={300} dir="auto" style={INPUT} />
          </label>
        </div>
      );
    case 'update_sheet_row':
      return <span style={{ fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>{t('auto.builder.updateSheetNote')}</span>;
    case 'append_sheet_row': {
      const sheets = options?.sources.filter((s) => SHEET_SOURCE_TYPES.includes(s.type)) ?? [];
      return sheets.length ? (
        <PanelSelect value={a.sourceId} onChange={(sourceId) => onChange({ ...a, sourceId })} ariaLabel={t('auto.builder.sheet')}>
          <option value="" disabled>{t('auto.builder.pickSheet')}</option>
          {sheets.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </PanelSelect>
      ) : (
        <Notice tone="warn" text={t('auto.builder.noSheets')} />
      );
    }
    case 'wait': {
      const { n, unit } = splitMinutes(a.minutes);
      return (
        <Row>
          <label style={LABEL}>
            {t('auto.builder.waitFor')}
            <NumberInput value={n} min={1} max={unit === 'days' ? 30 : unit === 'hours' ? 720 : 43200} onChange={(v) => onChange({ ...a, minutes: v * UNIT_MINUTES[unit] })} />
          </label>
          <label style={LABEL}>
            {t('auto.builder.unit')}
            <PanelSelect value={unit} onChange={(u) => onChange({ ...a, minutes: Math.min(43200, n * UNIT_MINUTES[u as keyof typeof UNIT_MINUTES]) })}>
              {(['minutes', 'hours', 'days'] as const).map((u) => <option key={u} value={u}>{t(`auto.builder.units.${u}`)}</option>)}
            </PanelSelect>
          </label>
        </Row>
      );
    }
  }
}

/* ─── Small parts ───────────────────────────────────────────────────────── */

function PersonSelect({ value, set, options }: { value?: string; set: (id: string) => void; options: Options | null }) {
  const { t } = useTranslation('integrations');
  return (
    <PanelSelect value={value ?? ''} onChange={set} ariaLabel={t('auto.builder.person')}>
      <option value="" disabled>{t('auto.builder.pickPerson')}</option>
      {options?.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
    </PanelSelect>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>{children}</div>;
}

function StepGlyph({ icon, tone, n }: { icon: string; tone?: 'amber'; n?: number }) {
  const amber = tone === 'amber';
  return (
    <span style={{ position: 'relative', flex: 'none', width: 32, height: 32, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', background: amber ? 'rgba(255,181,71,.12)' : 'var(--card2)', color: amber ? 'var(--ambT)' : 'var(--accT)', border: amber ? 0 : '1px solid var(--line)' }}>
      <Icon name={icon} size={18} fv={amber ? "'FILL' 1" : "'FILL' 0, 'wght' 500"} />
      {n != null && (
        <span className="neo-num" style={{ position: 'absolute', top: -5, insetInlineEnd: -5, minWidth: 16, height: 16, padding: '0 4px', boxSizing: 'border-box', borderRadius: 999, background: 'var(--card3)', color: 'var(--text)', fontSize: 10, fontWeight: 600, letterSpacing: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{n}</span>
      )}
    </span>
  );
}

function IconBtn({ icon, label, onClick, disabled }: { icon: string; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={label}
      className="neo-pill"
      style={{ flex: 'none', width: 30, height: 30, borderRadius: '50%', border: '1px solid var(--line)', background: 'var(--card2)', color: 'var(--text)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.35 : 1 }}
    >
      <Icon name={icon} size={16} fv="'FILL' 0, 'wght' 400" />
    </button>
  );
}

function Picker({ items, onPick, onCancel, cancelLabel }: { items: Array<{ key: string; icon: string; label: string }>; onPick: (k: string) => void; onCancel: () => void; cancelLabel: string }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      initial={reduce ? false : { opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2, ease: EASE }}
      style={{ display: 'flex', flexDirection: 'column', gap: 8, padding: 10, borderRadius: 16, border: '1px solid var(--line2)', background: 'var(--card)' }}
    >
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(190px, 1fr))', gap: 6 }}>
        {items.map((it) => (
          <button
            key={it.key}
            type="button"
            onClick={() => onPick(it.key)}
            className="neo-pill"
            style={{ display: 'flex', alignItems: 'center', gap: 8, minHeight: 40, padding: '6px 10px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 12, textAlign: 'start', cursor: 'pointer' }}
          >
            <Icon name={it.icon} size={17} fv="'FILL' 0, 'wght' 400" style={{ color: 'var(--accT)' }} />
            {it.label}
          </button>
        ))}
      </div>
      <button type="button" onClick={onCancel} className="neo-pill" style={{ alignSelf: 'flex-start', height: 30, padding: '0 10px', borderRadius: 999, border: 0, background: 'transparent', color: 'var(--muted)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}>
        {cancelLabel}
      </button>
    </motion.div>
  );
}

function NumberInput({ value, onChange, min, max }: { value: number; onChange: (n: number) => void; min: number; max: number }) {
  return (
    <input
      type="number"
      inputMode="numeric"
      value={Number.isFinite(value) ? value : ''}
      min={min}
      max={max}
      onChange={(e) => {
        const n = Math.round(Number(e.target.value));
        if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n)));
      }}
      className="neo-num"
      style={{ ...INPUT, letterSpacing: 0 }}
    />
  );
}

function TagInput({ value, onChange, options }: { value: string; onChange: (v: string) => void; options: Options | null }) {
  const { t } = useTranslation('integrations');
  const listId = 'auto-tags';
  return (
    <>
      <input value={value} onChange={(e) => onChange(e.target.value)} list={listId} maxLength={80} dir="auto" placeholder={t('auto.builder.tagPh')} style={INPUT} />
      <datalist id={listId}>{options?.tags.map((x) => <option key={x.id} value={x.name} />)}</datalist>
    </>
  );
}

function StatusSelect({ value, onChange, allowAny }: { value: LeadStatus[]; onChange: (v: LeadStatus[]) => void; allowAny?: boolean }) {
  const { t } = useTranslation(['integrations', 'leads']);
  const joined = value.join(',');
  return (
    <PanelSelect value={joined} onChange={(v) => onChange(v ? (v.split(',') as LeadStatus[]) : [])}>
      {allowAny && <option value="">{t('auto.builder.anyStatus')}</option>}
      {value.length > 1 && <option value={joined}>{value.map((s) => t(`leads:status.${s}`)).join(' / ')}</option>}
      {LEAD_STATUSES.map((s) => <option key={s} value={s}>{t(`leads:status.${s}`)}</option>)}
    </PanelSelect>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--text)', cursor: 'pointer' }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 16, height: 16, accentColor: '#3DF5A6', flex: 'none' }} />
      {label}
    </label>
  );
}

