'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import { PageHeader } from '@/components/ui/page';
import { useRouter } from 'next/navigation';
import {
  Building2, Plus, Trash2, Search, Users, Smartphone, CheckCircle2, PauseCircle,
  Play, Pause, LogIn, Copy, ShieldCheck, RefreshCw, X, Circle, Pencil,
} from 'lucide-react';
import { api, startImpersonation, errorMessage } from '../../../lib/api';
import { useTranslation } from 'react-i18next';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '../../../components/ui/modal';
import { Copyable } from '../../../components/ui/copy';
import { cn } from '../../../lib/utils';
import { useToast } from '../../../hooks/useToast';
import { useOperatorAccess } from '../../../hooks/useOperatorAccess';

type WaStatus = 'connected' | 'connecting' | 'disconnected';

type Tenant = {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  /** The operator's own business — "Open" enters it without impersonation. */
  isHome?: boolean;
  /** Home of the platform owner — cannot be suspended or deleted. */
  protected?: boolean;
  users: number;
  contacts: number;
  whatsapp: { hasSession: boolean; status: WaStatus; connectedNumber: string | null };
};

const emptyForm = { name: '', ownerName: '', ownerEmail: '', ownerPassword: '' };

function StatCard({ icon: Icon, label, value, tint }: { icon: React.ElementType; label: string; value: number | string; tint: string }) {
  return (
    <div className="rounded-xl border border-line bg-surface p-5">
      <div className="flex items-center gap-3">
        <div className={cn('flex h-10 w-10 items-center justify-center rounded-xl', tint)}>
          <Icon className="h-5 w-5" />
        </div>
        <div>
          <p className="text-2xl font-semibold text-ink leading-none">{value}</p>
          <p className="mt-1 text-xs text-ink-3">{label}</p>
        </div>
      </div>
    </div>
  );
}

function WaBadge({ s, hasSession }: { s: WaStatus; hasSession: boolean }) {
  const { t: tp } = useTranslation('admin');
  if (!hasSession) {
    return <span className="inline-flex items-center gap-1.5 text-xs text-ink-4"><Circle className="h-2 w-2 fill-current" /> {tp('platform.wa.notLinked')}</span>;
  }
  const map: Record<WaStatus, { c: string; t: string }> = {
    connected:    { c: 'text-brand', t: tp('platform.wa.connected') },
    connecting:   { c: 'text-amber-500 dark:text-amber-400', t: tp('platform.wa.connecting') },
    disconnected: { c: 'text-ink-4', t: tp('platform.wa.offline') },
  };
  const m = map[s];
  return <span className={cn('inline-flex items-center gap-1.5 text-xs font-medium', m.c)}><Circle className="h-2 w-2 fill-current" /> {m.t}</span>;
}

export default function PlatformPage() {
  const router = useRouter();
  const { t: tp } = useTranslation('admin');
  const { success, error: toastError } = useToast();
  const { isOperator, loading: accessLoading } = useOperatorAccess();

  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // create modal
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null);

  // edit modal
  const [editing, setEditing] = useState<Tenant | null>(null);
  const [editForm, setEditForm] = useState({ name: '', slug: '' });
  const [editError, setEditError] = useState('');
  const [editSaving, setEditSaving] = useState(false);

  // per-row busy + delete confirm
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // ── Guard ──
  useEffect(() => {
    if (accessLoading) return;
    if (!isOperator) router.replace('/dashboard');
  }, [isOperator, accessLoading, router]);

  // ── Load ──
  const loadTenants = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoading(true);
      const data = await api.get<{ tenants: Tenant[] }>('/api/platform/tenants');
      setTenants(data.tenants ?? []);
    } catch (err) {
      if (!silent) toastError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (isOperator) loadTenants(); }, [isOperator, loadTenants]);

  // Poll WhatsApp/connection status live while the page is open.
  useEffect(() => {
    if (!isOperator) return;
    const id = setInterval(() => loadTenants(true), 15_000);
    return () => clearInterval(id);
  }, [isOperator, loadTenants]);

  // ── Derived ──
  const filtered = useMemo(() => {
    if (!search) return tenants;
    const q = search.toLowerCase();
    return tenants.filter((t) => t.name.toLowerCase().includes(q) || t.slug.toLowerCase().includes(q));
  }, [tenants, search]);

  const stats = useMemo(() => ({
    total: tenants.length,
    active: tenants.filter((t) => t.status === 'ACTIVE').length,
    suspended: tenants.filter((t) => t.status === 'SUSPENDED').length,
    online: tenants.filter((t) => t.whatsapp.status === 'connected').length,
    contacts: tenants.reduce((s, t) => s + (t.contacts || 0), 0),
  }), [tenants]);

  // ── Actions ──
  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    if (!form.name.trim()) { setFormError(tp('platform.errName')); return; }
    if (form.ownerEmail && !form.ownerPassword) { setFormError(tp('platform.errPassword')); return; }
    setSaving(true);
    try {
      await api.post('/api/platform/tenants', {
        name: form.name.trim(),
        ownerName: form.ownerName.trim() || undefined,
        ownerEmail: form.ownerEmail.trim() || undefined,
        ownerPassword: form.ownerPassword || undefined,
      });
      // Keep the credentials on screen so the operator can hand them over.
      if (form.ownerEmail) setCreated({ email: form.ownerEmail.trim(), password: form.ownerPassword });
      else setCreated(null);
      success(tp('platform.created'));
      setForm(emptyForm);
      if (!form.ownerEmail) setShowForm(false);
      await loadTenants(true);
    } catch (err) {
      setFormError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const toggleStatus = async (t: Tenant) => {
    setBusyId(t.id);
    const action = t.status === 'ACTIVE' ? 'suspend' : 'activate';
    try {
      await api.post(`/api/platform/tenants/${t.id}/${action}`, {});
      success(action === 'suspend' ? tp('platform.suspended', { name: t.name }) : tp('platform.reactivated', { name: t.name }));
      await loadTenants(true);
    } catch (err) {
      toastError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (t: Tenant) => {
    setBusyId(t.id);
    setConfirmDeleteId(null);
    const snapshot = tenants;
    setTenants((prev) => prev.filter((x) => x.id !== t.id));
    try {
      await api.delete(`/api/platform/tenants/${t.id}`);
      success(tp('platform.deleted', { name: t.name }));
    } catch (err) {
      setTenants(snapshot);
      toastError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  };

  const openEdit = (t: Tenant) => {
    setEditing(t);
    setEditForm({ name: t.name, slug: t.slug });
    setEditError('');
  };

  const handleEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setEditError('');
    const name = editForm.name.trim();
    const slug = editForm.slug.trim().toLowerCase();
    if (!name) { setEditError(tp('platform.errName')); return; }
    setEditSaving(true);
    try {
      await api.patch(`/api/platform/tenants/${editing.id}`, { name, slug });
      success(tp('platform.updated'));
      setEditing(null);
      await loadTenants(true);
    } catch (err) {
      setEditError(errorMessage(err));
    } finally {
      setEditSaving(false);
    }
  };

  const impersonate = async (t: Tenant) => {
    // Your own business: just go in.
    if (t.isHome) { router.push('/dashboard'); return; }
    setBusyId(t.id);
    try {
      const { token } = await api.post<{ token: string }>(`/api/platform/tenants/${t.id}/impersonate`, {});
      if (!token) throw new Error('No token returned');
      startImpersonation(token, t.name);
      // Full reload so every provider re-initialises under the tenant token.
      window.location.href = '/dashboard';
    } catch (err) {
      toastError(errorMessage(err));
      setBusyId(null);
    }
  };

  const copy = (text: string) => {
    navigator.clipboard?.writeText(text).then(() => success(tp('common:copy.copied'))).catch(() => {});
  };

  if (accessLoading || !isOperator) return null;

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        title={tp('platform.title')}
        meta={<span className="chip chip-brand gap-1"><ShieldCheck className="h-3 w-3" aria-hidden="true" />{tp('platform.badge')}</span>}
        description={tp('platform.description')}
        actions={
          <>
            <button type="button" onClick={() => loadTenants()} className="btn btn-secondary inline-flex">
              <RefreshCw className={cn('h-4 w-4', loading && 'animate-spin')} /> {tp('common:actions.refresh')}
            </button>
            <button
              type="button"
              onClick={() => { setCreated(null); setForm(emptyForm); setFormError(''); setShowForm(true); }}
              className="btn btn-primary inline-flex"
            >
              <Plus className="h-4 w-4" /> {tp('platform.new')}
            </button>
          </>
        }
      />

      {/* ── Stats ── */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
        <StatCard icon={Building2}    label={tp('platform.stats.total')} value={stats.total}     tint="bg-brand/15 text-brand dark:text-brand" />
        <StatCard icon={CheckCircle2} label={tp('platform.stats.active')} value={stats.active}    tint="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400" />
        <StatCard icon={PauseCircle}  label={tp('platform.stats.suspended')} value={stats.suspended} tint="bg-amber-500/15 text-amber-600 dark:text-amber-400" />
        <StatCard icon={Smartphone}   label={tp('platform.stats.online')} value={stats.online}   tint="bg-sky-500/15 text-sky-600 dark:text-sky-400" />
        <StatCard icon={Users}        label={tp('platform.stats.contacts')} value={stats.contacts}  tint="bg-violet-500/15 text-violet-600 dark:text-violet-400" />
      </div>

      {/* ── Table ── */}
      <div className="rounded-xl border border-line bg-surface overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b border-line bg-raised px-5 py-3.5">
          <div className="relative flex-1 min-w-[180px]">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-4" />
            <input
              type="text"
              placeholder={tp('platform.search')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="field w-full pl-10 pr-4"
            />
          </div>
          <span className="ml-auto text-xs text-ink-3">
            {tp('platform.count', { count: filtered.length })}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-line bg-raised">
                <th className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-ink-3">{tp('platform.cols.business')}</th>
                <th className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-ink-3">{tp('platform.cols.status')}</th>
                <th className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-ink-3">{tp('platform.cols.whatsapp')}</th>
                <th className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-ink-3">{tp('platform.cols.members')}</th>
                <th className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-ink-3">{tp('platform.cols.contacts')}</th>
                <th className="px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-ink-3">{tp('platform.cols.created')}</th>
                <th className="px-5 py-3.5"><span className="sr-only">{tp('platform.cols.actions')}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                [...Array(4)].map((_, i) => (
                  <tr key={i} className="animate-pulse">
                    {[...Array(7)].map((_, j) => (
                      <td key={j} className="px-5 py-4"><div className="h-4 w-24 rounded bg-line" /></td>
                    ))}
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-16 text-center">
                    <Building2 className="mx-auto mb-3 h-8 w-8 text-ink-4" />
                    <p className="text-sm text-ink-3">{search ? tp('platform.noMatch') : tp('platform.empty')}</p>
                  </td>
                </tr>
              ) : (
                filtered.map((t) => (
                  <tr key={t.id} className="group transition-colors hover:bg-raised/60">
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand text-sm font-bold text-white">
                          {t.name.charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-ink">{t.name}</p>
                          <p className="truncate text-xs text-ink-4">/{t.slug}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5">
                      <span className={cn(
                        'rounded-full px-2.5 py-1 text-xs font-semibold',
                        t.status === 'ACTIVE'
                          ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300',
                      )}>
                        {t.status === 'ACTIVE' ? tp('platform.stats.active') : tp('platform.stats.suspended')}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      <WaBadge s={t.whatsapp.status} hasSession={t.whatsapp.hasSession} />
                      {t.whatsapp.connectedNumber && (
                        <p className="mt-0.5 text-[11px] text-ink-4">{t.whatsapp.connectedNumber}</p>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-sm text-ink-3">{t.users}</td>
                    <td className="px-5 py-3.5 text-sm text-ink-3">{t.contacts}</td>
                    <td className="px-5 py-3.5 text-sm text-ink-3">{new Date(t.createdAt).toLocaleDateString()}</td>
                    <td className="px-5 py-3.5">
                      {confirmDeleteId === t.id ? (
                        <div className="flex items-center justify-end gap-2">
                          <span className="text-xs text-red-500 dark:text-red-300">{tp('platform.confirmDelete')}</span>
                          <button type="button" onClick={() => handleDelete(t)} className="btn btn-sm bg-red-600 text-white hover:bg-red-700">{tp('platform.yesDelete')}</button>
                          <button type="button" onClick={() => setConfirmDeleteId(null)} className="btn btn-secondary btn-sm">{tp('common:actions.cancel')}</button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => impersonate(t)}
                            disabled={busyId === t.id || t.status === 'SUSPENDED'}
                            title={t.status === 'SUSPENDED' ? tp('platform.reactivateToOpen') : tp('platform.openTitle')}
                            className="btn btn-secondary btn-sm inline-flex disabled:opacity-40"
                          >
                            <LogIn className="h-3 w-3" /> {tp('platform.open')}
                          </button>
                          <button
                            type="button"
                            onClick={() => openEdit(t)}
                            disabled={busyId === t.id}
                            className="btn btn-secondary btn-sm inline-flex disabled:opacity-40"
                          >
                            <Pencil className="h-3 w-3" /> {tp('common:actions.edit')}
                          </button>
                          {!t.protected && (<>
                          <button
                            type="button"
                            onClick={() => toggleStatus(t)}
                            disabled={busyId === t.id}
                            className={cn(
                              'inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium disabled:opacity-40 transition-colors',
                              t.status === 'ACTIVE'
                                ? 'border-amber-200 dark:border-amber-500/20 bg-amber-50 dark:bg-amber-500/10 text-amber-600 dark:text-amber-400 hover:bg-amber-100 dark:hover:bg-amber-500/20'
                                : 'border-emerald-200 dark:border-emerald-500/20 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-100 dark:hover:bg-emerald-500/20',
                            )}
                          >
                            {t.status === 'ACTIVE' ? <><Pause className="h-3 w-3" /> {tp('platform.suspend')}</> : <><Play className="h-3 w-3" /> {tp('platform.activate')}</>}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(t.id)}
                            disabled={busyId === t.id}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 dark:border-red-500/20 bg-red-50 dark:bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-100 dark:hover:bg-red-500/20 disabled:opacity-40 transition-colors"
                          >
                            <Trash2 className="h-3 w-3" /> {tp('common:actions.delete')}
                          </button>
                          </>)}
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ── Edit client modal ── */}
      <Modal open={editing !== null} onClose={() => setEditing(null)} size="md">
        <form onSubmit={handleEdit} className="flex min-h-0 flex-1 flex-col">
          <ModalHeader icon={Pencil} tone="brand" title={tp('platform.editTitle')} />
          <ModalBody className="space-y-4">
            <div>
              <label htmlFor="client-name" className="label">{tp('platform.name')}</label>
              <input id="client-name" required data-autofocus value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} className="field" />
            </div>
            <div>
              <label htmlFor="client-slug" className="label">{tp('platform.handle')}</label>
              <input id="client-slug" value={editForm.slug} onChange={(e) => setEditForm({ ...editForm, slug: e.target.value })} placeholder="acme-dental" dir="ltr" className="field" />
              <p className="hint">{tp('platform.handleHint')}</p>
            </div>
            {editError && <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">{editError}</p>}
          </ModalBody>
          <ModalFooter>
            <button type="button" onClick={() => setEditing(null)} className="btn btn-secondary">{tp('common:actions.cancel')}</button>
            <button type="submit" disabled={editSaving} className="btn btn-primary">{editSaving ? tp('platform.saving') : tp('common:actions.save')}</button>
          </ModalFooter>
        </form>
      </Modal>

      {/* ── Create client modal ── */}
      <Modal open={showForm} onClose={() => { setShowForm(false); setCreated(null); }} size="md">
        {created ? (
          <>
            <ModalHeader
              icon={CheckCircle2}
              tone="brand"
              title={tp('platform.readyTitle')}
              description={tp('platform.readyBody')}
            />
            <ModalBody>
              <dl className="divide-y divide-line overflow-hidden rounded-[12px] border border-line bg-raised/60">
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-xs text-ink-3">{tp('common:labels.email')}</dt>
                  <dd className="min-w-0 text-sm font-medium text-ink"><Copyable value={created.email} label={tp('common:labels.email')} mono /></dd>
                </div>
                <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                  <dt className="text-xs text-ink-3">{tp('platform.password')}</dt>
                  <dd className="min-w-0 font-mono text-sm font-medium text-ink"><Copyable value={created.password} label={tp('platform.password')} mono /></dd>
                </div>
              </dl>
            </ModalBody>
            <ModalFooter>
              <button type="button" onClick={() => copy(`${created.email}\n${created.password}`)} className="btn btn-secondary">
                <Copy aria-hidden="true" /> {tp('platform.copyBoth')}
              </button>
              <button type="button" onClick={() => { setShowForm(false); setCreated(null); }} className="btn btn-primary">{tp('platform.done')}</button>
            </ModalFooter>
          </>
        ) : (
          <form onSubmit={handleCreate} className="flex min-h-0 flex-1 flex-col">
            <ModalHeader icon={Building2} tone="brand" title={tp('platform.new')} />
            <ModalBody className="space-y-4">
              <div>
                <label htmlFor="new-client-name" className="label">{tp('platform.name')}</label>
                <input id="new-client-name" required data-autofocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={tp('platform.namePlaceholder')} className="field" />
              </div>
              <fieldset className="rounded-[12px] border border-line bg-raised/50 p-3.5">
                <legend className="px-1 text-xs font-medium text-ink-2">{tp('platform.owner')} <span className="font-normal text-ink-3">{tp('platform.ownerHint')}</span></legend>
                <div className="space-y-2.5">
                  <input value={form.ownerName} onChange={(e) => setForm({ ...form, ownerName: e.target.value })} placeholder={tp('platform.ownerName')} autoComplete="off" className="field" />
                  <input type="email" dir="ltr" value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} placeholder="owner@business.com" autoComplete="off" className="field" />
                  <input type="text" dir="ltr" value={form.ownerPassword} onChange={(e) => setForm({ ...form, ownerPassword: e.target.value })} placeholder={tp('platform.tempPassword')} autoComplete="off" className="field" />
                </div>
              </fieldset>
              {formError && <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">{formError}</p>}
            </ModalBody>
            <ModalFooter>
              <button type="button" onClick={() => setShowForm(false)} className="btn btn-secondary">{tp('common:actions.cancel')}</button>
              <button type="submit" disabled={saving} className="btn btn-primary">{saving ? tp('platform.creating') : tp('platform.create')}</button>
            </ModalFooter>
          </form>
        )}
      </Modal>

    </div>
  );
}
