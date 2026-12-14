'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useSession } from 'next-auth/react';
import { api, errorMessage } from '../../../lib/api';
import PRESETS from '../../../lib/template-engine/presets';
import type { CanonicalTemplate } from '../../../lib/template-engine/schema';
import { isCanonicalPayload, TEMPLATE_CATEGORIES } from '../../../lib/template-engine/schema';
import SendTemplateDialog from '../../../components/templates/SendTemplateDialog';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '../../../components/ui/modal';
import { describeApproval, type MetaStatus } from '../../../components/templates/ApprovalStatus';
import { templateErrorText } from '../../../lib/template-error-text';
import { useRemembered } from '@/hooks/useRemembered';
import { useLiveData } from '../../../hooks/useLiveData';
import { useToast } from '../../../hooks/useToast';
import { Glass } from '../../../components/neon/glass';
import { Icon } from '../../../components/neon/primitives';
import {
  PageFrame, PageHeader, PillButton, RoundButton, SegmentedTabs, SearchField, FilterChips, Empty, StatusChip,
} from '../../../components/pages';

interface MessageTemplate {
  id: string;
  name: string;
  content: string;
  type?: 'TEXT' | 'MEDIA';
  status?: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  category?: string | null;
  language?: string;
  payload?: any;
  variables?: string[];
  createdAt: string;
  // WhatsApp's verdict — the field that actually decides deliverability.
  metaStatus?: MetaStatus;
  metaRejectedReason?: string | null;
  metaSubmittedAt?: string | null;
  metaQualityScore?: string | null;
  hasPendingEdits?: boolean;
  metaEditError?: string | null;
}

type Tab = 'library' | 'presets';

/** "Needs approval" leads: it collects every template a campaign can't use yet. */
const CATEGORY_FILTERS = ['All', 'Needs approval', 'Approved', ...TEMPLATE_CATEGORIES.map((c) => c.value)];

/** The body as WhatsApp shows it: *bold* marks dropped. */
const plain = (text: string) => (text ?? '').replace(/\*([^*]+)\*/g, '$1');

const GRID = { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(min(300px, 100%), 1fr))', gap: 16 } as const;

function Bubble({ text, vars }: { text: string; vars: string[] }) {
  return (
    <div style={{ flex: 1, position: 'relative', padding: '12px 14px', borderRadius: '16px 4px 16px 16px', background: 'var(--accBg2)', border: '1px solid var(--line)' }}>
      <p dir="auto" className="neo-clamp3" style={{ margin: 0, fontSize: 13, lineHeight: 1.8, color: 'var(--text)', whiteSpace: 'pre-line' }}>{plain(text) || '—'}</p>
      {vars.length > 0 && (
        <span style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
          {vars.slice(0, 4).map((v) => (
            <span key={v} dir="ltr" className="neo-num" style={{ fontSize: 11, padding: '2px 8px', borderRadius: 6, background: 'rgba(61,245,166,.12)', color: 'var(--accT)', letterSpacing: 0 }}>{`{{${v}}}`}</span>
          ))}
          {vars.length > 4 && <span className="neo-num" style={{ fontSize: 11, color: 'var(--muted)', letterSpacing: 0, alignSelf: 'center' }}>+{vars.length - 4}</span>}
        </span>
      )}
    </div>
  );
}

function TemplateCard({ tpl, index, onSend, onEdit, onDuplicate, onDelete, onSubmit, deleting, submitting }: {
  tpl: MessageTemplate; index: number;
  onSend: () => void; onEdit: () => void; onDuplicate: () => void; onDelete: () => void; onSubmit: () => void;
  deleting: boolean; submitting: boolean;
}) {
  const { t } = useTranslation('templates');
  const { t: tc } = useTranslation('common');
  const canonical = isCanonicalPayload(tpl.payload) ? (tpl.payload as CanonicalTemplate) : null;
  const vars: string[] = canonical?._meta?.variableNames ?? (Array.isArray(tpl.variables) ? tpl.variables : []);
  const approved = tpl.metaStatus === 'APPROVED';
  const approval = describeApproval(tpl, t as any);
  const category = tpl.category
    ? t(`categories.${tpl.category}`, { defaultValue: TEMPLATE_CATEGORIES.find((c) => c.value === tpl.category)?.label ?? tpl.category })
    : null;

  return (
    <Glass
      as="article"
      glass={`tp${index}`}
      className="neo-card neo-rise"
      style={{ position: 'relative', background: 'var(--card)', border: '1px solid var(--line)', animationDelay: `${Math.min(0.6, 0.2 + index * 0.05).toFixed(2)}s`, borderRadius: 22, padding: 18, display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
        <span className="neo-num" style={{ fontSize: 14, fontWeight: 600, letterSpacing: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><bdi>{tpl.name}</bdi></span>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          <StatusChip
            icon={approved ? 'verified' : 'schedule'}
            label={approved ? t('approval.filterApproved') : t('approval.filterNeedsApproval')}
            bg={approved ? 'rgba(61,245,166,.12)' : 'rgba(255,181,71,.12)'}
            fg={approved ? 'var(--accT)' : 'var(--ambT)'}
          />
          <StatusChip label={t(`kind.${tpl.type ?? 'TEXT'}`)} bg="var(--card2)" fg="var(--muted)" />
          {category && <StatusChip label={category} bg="var(--card2)" fg="var(--muted)" />}
        </div>
      </div>

      <Bubble text={tpl.content} vars={vars} />

      {/* Meta's own wording: the only thing that says what to edit. */}
      {tpl.metaStatus === 'REJECTED' && tpl.metaRejectedReason && !tpl.hasPendingEdits && (
        <p style={{ margin: 0, fontSize: 11, lineHeight: 1.6, padding: '6px 10px', borderRadius: 10, background: 'rgba(255,181,71,.10)', color: 'var(--ambT)' }}>{templateErrorText(tpl.metaRejectedReason)}</p>
      )}
      {tpl.hasPendingEdits && tpl.metaStatus !== 'REJECTED' && (
        <p style={{ margin: 0, fontSize: 11, lineHeight: 1.6, padding: '6px 10px', borderRadius: 10, background: 'rgba(255,181,71,.10)', color: 'var(--ambT)' }}>{approval.detail}</p>
      )}

      {approval.canSubmit && (
        <button
          type="button"
          onClick={onSubmit}
          disabled={submitting}
          className="neo-pill"
          style={{ height: 38, borderRadius: 999, border: '1px dashed rgba(61,245,166,.45)', background: 'rgba(61,245,166,.06)', color: 'var(--accT)', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}
        >
          <Icon name={submitting ? 'progress_activity' : 'verified'} size={17} fv="'FILL' 0, 'wght' 400" style={submitting ? { animation: 'neo-spin 1s linear infinite' } : undefined} />
          {submitting ? t('approval.submitting')
            : tpl.hasPendingEdits ? t('approval.submitEditsShort')
            : tpl.metaStatus === 'REJECTED' ? t('approval.resubmitShort')
            : t('approval.submitShort')}
        </button>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <PillButton icon="send" label={t('send.action')} primary height={40} onClick={onSend} style={{ flex: 1 }} />
        <PillButton icon="edit" label={tc('actions.edit')} height={40} onClick={onEdit} style={{ padding: '0 14px' }} />
        <RoundButton icon="content_copy" label={t('duplicateAction')} onClick={onDuplicate} />
        <RoundButton icon="delete" label={tc('actions.delete')} onClick={onDelete} tone="danger" disabled={deleting} />
      </div>
    </Glass>
  );
}

export default function TemplatesPage() {
  const router = useRouter();
  const { status } = useSession();
  const { t } = useTranslation('templates');
  const { t: tc } = useTranslation('common');
  const { success, error: toastError } = useToast();

  const [templates, setTemplates, firstTemplates] = useRemembered<MessageTemplate[]>('templates', []);
  const [loading, setLoading] = useState(firstTemplates);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('All');
  const [tab, setTab] = useState<Tab>('library');
  const [addingPreset, setAddingPreset] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MessageTemplate | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [sendTarget, setSendTarget] = useState<MessageTemplate | null>(null);

  const fetchTemplates = useCallback(async () => {
    try {
      const data = await api.get('/api/templates');
      setTemplates(Array.isArray(data) ? data : []);
    } catch {
      // Keep what is on screen; a live refresh that fails must not blank the list.
    } finally {
      setLoading(false);
    }
  }, [setTemplates]);
  useLiveData('templates', fetchTemplates);

  useEffect(() => {
    if (status === 'authenticated') fetchTemplates();
  }, [fetchTemplates, status]);

  // Quietly re-read Meta on open (at most every 10 minutes per tab).
  useEffect(() => {
    if (status !== 'authenticated') return;
    const KEY = 'nx-templates-synced-at';
    let last = 0;
    try { last = Number(sessionStorage.getItem(KEY)) || 0; } catch { /* storage blocked */ }
    if (Date.now() - last < 10 * 60_000) return;
    try { sessionStorage.setItem(KEY, String(Date.now())); } catch { /* storage blocked */ }
    api.post('/api/channel/templates/sync', {}).then(() => fetchTemplates()).catch(() => {});
  }, [fetchTemplates, status]);

  // ── Actions ──────────────────────────────────────────────────────────────

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await api.delete(`/api/templates/${id}`);
      setTemplates((prev) => prev.filter((x) => x.id !== id));
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      setDeletingId(null);
    }
  };

  const handleDuplicate = async (tpl: MessageTemplate) => {
    try {
      await api.post('/api/templates', {
        name: `${tpl.name} (copy)`, content: tpl.content, type: tpl.type, payload: tpl.payload, variables: tpl.variables,
        category: tpl.category, language: tpl.language, status: 'PUBLISHED',
      });
      await fetchTemplates();
      success(t('duplicated'));
    } catch (err) {
      toastError(errorMessage(err));
    }
  };

  /** Push to WhatsApp for review; the card takes Meta's immediate verdict. */
  const handleSubmit = async (tpl: MessageTemplate) => {
    setSubmittingId(tpl.id);
    try {
      const result = await api.post(`/api/templates/${tpl.id}/submit`, {});
      setTemplates((prev) => prev.map((item) => (item.id === tpl.id
        ? {
            ...item,
            metaStatus: (result?.metaStatus ?? 'PENDING') as MetaStatus,
            metaRejectedReason: result?.metaRejectedReason ?? null,
            metaSubmittedAt: result?.metaSubmittedAt ?? new Date().toISOString(),
            hasPendingEdits: false,
            metaEditError: null,
          }
        : item)));
      success(result?.metaStatus === 'APPROVED' ? t('approval.approvedToast', { name: tpl.name }) : t('approval.submitted', { name: tpl.name }));
    } catch (err) {
      // A rejection is persisted before the error: re-read so the card shows it.
      await fetchTemplates();
      toastError(err instanceof Error ? err.message : t('approval.submitFailed'));
    } finally {
      setSubmittingId(null);
    }
  };

  /** Re-read approval state from Meta (repairs a missed webhook). */
  const handleSync = async () => {
    setSyncing(true);
    try {
      const result = await api.post('/api/channel/templates/sync', {});
      await fetchTemplates();
      const count = typeof result?.synced === 'number' ? result.synced : null;
      success(count === null ? t('approval.syncedGeneric') : t('approval.syncedCount', { count }));
    } catch (err) {
      toastError(err instanceof Error ? err.message : t('approval.syncFailed'));
    } finally {
      setSyncing(false);
    }
  };

  const handleUsePreset = async (preset: CanonicalTemplate) => {
    setAddingPreset(preset.name);
    try {
      await api.post('/api/templates', {
        name: preset.name, content: preset.body.text, type: preset.media ? 'MEDIA' : 'TEXT', payload: preset,
        variables: preset._meta?.variableNames ?? [], category: preset.category, language: preset.language, status: 'PUBLISHED',
      });
      await fetchTemplates();
      setTab('library');
      success(t('inLibrary'));
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      setAddingPreset(null);
    }
  };

  // ── Filtering ─────────────────────────────────────────────────────────────

  const q = search.trim().toLowerCase();
  const matchCat = (tpl: MessageTemplate, cat: string) =>
    cat === 'All' ? true
      : cat === 'Needs approval' ? tpl.metaStatus !== 'APPROVED'
      : cat === 'Approved' ? tpl.metaStatus === 'APPROVED'
      : tpl.category === cat;
  const searched = templates.filter((tpl) => !q || tpl.name.toLowerCase().includes(q) || tpl.content?.toLowerCase().includes(q));
  const filtered = searched.filter((tpl) => matchCat(tpl, categoryFilter));

  const chips = CATEGORY_FILTERS
    .map((cat) => ({
      key: cat,
      label: cat === 'All' ? tc('pages.all')
        : cat === 'Needs approval' ? t('approval.filterNeedsApproval')
        : cat === 'Approved' ? t('approval.filterApproved')
        : t(`categories.${cat}`, { defaultValue: TEMPLATE_CATEGORIES.find((c) => c.value === cat)?.label ?? cat }),
      count: cat === 'All' ? null : searched.filter((tpl) => matchCat(tpl, cat)).length,
    }))
    // Categories nobody uses would only be noise.
    .filter((c, i) => i < 3 || (c.count ?? 0) > 0 || c.key === categoryFilter);

  const presetQ = (p: CanonicalTemplate) => !q || p.name.toLowerCase().includes(q) || p.body.text.toLowerCase().includes(q);

  return (
    <PageFrame>
      <PageHeader
        title={t('title')}
        count={templates.length || null}
        subtitle={t('mergedSubtitle')}
        actions={
          <>
            <PillButton icon="sync" label={syncing ? t('approval.syncing') : t('approval.sync')} onClick={handleSync} disabled={syncing} spin={syncing} title={t('approval.syncTitle')} />
            <PillButton icon="add" label={t('newTemplate')} primary onClick={() => router.push('/templates/builder')} />
          </>
        }
      />

      <div className="neo-rise" style={{ animationDelay: '.1s', display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
        <SegmentedTabs<Tab>
          value={tab}
          onChange={setTab}
          items={[{ key: 'library', label: t('tabs.library'), count: templates.length }, { key: 'presets', label: t('tabs.presets') }]}
        />
        <SearchField value={search} onChange={setSearch} placeholder={t('searchPlaceholder')} />
      </div>

      {tab === 'library' && (
        <>
          <div className="neo-rise" style={{ animationDelay: '.15s', display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <FilterChips items={chips} value={categoryFilter} onChange={setCategoryFilter} />
            </div>
            <span className="neo-num" style={{ flex: 'none', fontSize: 12, color: 'var(--muted)', letterSpacing: 0 }}>{t('count', { count: filtered.length })}</span>
          </div>

          {loading ? (
            <section style={GRID}>
              {[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 260, borderRadius: 22 }} />)}
            </section>
          ) : filtered.length === 0 ? (
            <Glass as="section" glass="empty" style={{ background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 24, overflow: 'hidden' }}>
              <Empty
                icon="article"
                title={t('noTemplates')}
                sub={search || categoryFilter !== 'All' ? undefined : t('noTemplatesSubtitle')}
                action={
                  <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
                    <PillButton icon="add" label={t('newTemplate')} primary height={38} onClick={() => router.push('/templates/builder')} />
                    <PillButton icon="auto_awesome" label={t('presets.title')} height={38} onClick={() => setTab('presets')} />
                  </div>
                }
              />
            </Glass>
          ) : (
            <section style={GRID}>
              {filtered.map((tpl, i) => (
                <TemplateCard
                  key={tpl.id}
                  tpl={tpl}
                  index={i}
                  onSend={() => setSendTarget(tpl)}
                  onEdit={() => router.push(`/templates/builder?id=${tpl.id}`)}
                  onDuplicate={() => handleDuplicate(tpl)}
                  onDelete={() => setConfirmDelete(tpl)}
                  onSubmit={() => handleSubmit(tpl)}
                  deleting={deletingId === tpl.id}
                  submitting={submittingId === tpl.id}
                />
              ))}
            </section>
          )}
        </>
      )}

      {tab === 'presets' && (
        <>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>{t('approval.presetsIntro')}</p>
          {PRESETS.map((group) => {
            const list = group.templates.filter(presetQ);
            if (!list.length) return null;
            return (
              <div key={group.category} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <span style={{ fontSize: 15, fontWeight: 500 }}>{t(`categories.${group.templates[0]?.category ?? ''}`, { defaultValue: group.category })}</span>
                <section style={GRID}>
                  {list.map((preset, i) => {
                    const vars = preset._meta?.variableNames ?? [];
                    const inLibrary = templates.some((tpl) => tpl.name === preset.name);
                    return (
                      <Glass
                        as="article"
                        key={preset.name}
                        glass={`ps-${preset.name}`}
                        className="neo-card neo-rise"
                        style={{ position: 'relative', background: 'var(--card)', border: '1px solid var(--line)', animationDelay: `${Math.min(0.5, i * 0.05).toFixed(2)}s`, borderRadius: 22, padding: 18, display: 'flex', flexDirection: 'column', gap: 14, minWidth: 0 }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <span className="neo-num" style={{ fontSize: 14, fontWeight: 600, letterSpacing: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}><bdi>{preset.name}</bdi></span>
                          {preset._meta?.description && (
                            <span style={{ fontSize: 12, color: 'var(--muted)' }}>{t(`presets.desc.${preset.name}`, { defaultValue: preset._meta.description })}</span>
                          )}
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            <StatusChip label={t(`kind.${preset.media ? 'MEDIA' : 'TEXT'}`)} bg="var(--card2)" fg="var(--muted)" />
                            <StatusChip label={t('approval.presetsBadge')} bg="rgba(255,181,71,.12)" fg="var(--ambT)" />
                          </div>
                        </div>
                        <Bubble text={preset.body.text} vars={vars} />
                        <PillButton
                          icon={inLibrary ? 'check_circle' : addingPreset === preset.name ? 'progress_activity' : 'add'}
                          spin={addingPreset === preset.name}
                          label={inLibrary ? t('inLibrary') : addingPreset === preset.name ? t('adding') : t('presets.use')}
                          primary={!inLibrary}
                          height={40}
                          disabled={inLibrary || addingPreset === preset.name}
                          onClick={() => handleUsePreset(preset)}
                        />
                      </Glass>
                    );
                  })}
                </section>
              </div>
            );
          })}
        </>
      )}

      <Modal open={confirmDelete !== null} onClose={() => setConfirmDelete(null)} size="sm">
        <ModalHeader title={t('deleteConfirm.title')} description={t('deleteConfirm.message')} tone="danger" />
        {confirmDelete && (
          <ModalBody>
            <p dir="auto" className="truncate rounded-[var(--r-control)] bg-raised px-3 py-2 text-[13px] font-medium text-ink">{confirmDelete.name}</p>
          </ModalBody>
        )}
        <ModalFooter>
          <button type="button" onClick={() => setConfirmDelete(null)} className="btn btn-secondary">{t('deleteConfirm.cancel')}</button>
          <button
            type="button"
            onClick={() => { if (confirmDelete) void handleDelete(confirmDelete.id); setConfirmDelete(null); }}
            className="btn btn-danger"
          >
            {t('deleteConfirm.confirm')}
          </button>
        </ModalFooter>
      </Modal>

      {sendTarget && (
        <SendTemplateDialog
          template={sendTarget}
          onClose={() => setSendTarget(null)}
          onSent={({ sent, failed }) => {
            if (failed > 0) {
              const msg = t('send.resultPartial', { sent, failed });
              if (sent > 0) success(msg); else toastError(msg);
            } else {
              success(t('send.resultOk', { sent }));
            }
          }}
        />
      )}
    </PageFrame>
  );
}
