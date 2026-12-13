'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import {
  Plus, Upload, Search, Users2, Filter, X, BriefcaseBusiness,
  CheckSquare, MessageSquare, PlusCircle, SlidersHorizontal,
  Trash2, CalendarRange, UserCheck, Tag as TagIcon, StickyNote, Check, Download, Pencil, Loader2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import ContactsTable, { type ContactSortKey } from '../../../components/contacts/ContactsTable';
import ContactForm from '../../../components/contacts/ContactForm';
import ContactTimeline from '../../../components/contacts/ContactTimeline';
import ContactTagSelector from '../../../components/contacts/ContactTagSelector';
import ImportWizard from '../../../components/contacts/import/ImportWizard';
import { TablePagination } from '../../../components/ui/TablePagination';
import { api } from '../../../lib/api';
import { useSession } from 'next-auth/react';
import { useSocket } from '../../../hooks/useSocket';
import { useTags } from '../../../hooks/useTags';
import { useCustomFields } from '../../../hooks/useCustomFields';
import { exportContacts, type ExportableContact } from '../../../lib/exportContacts';
import { isManager } from '../../../lib/roles';
import { formatFieldValue, type CustomFieldValues } from '../../../lib/custom-fields';
import AudienceFilterBuilder from '../../../components/contacts/AudienceFilterBuilder';
import {
  activeConditionCount,
  filterQueryParam,
  filterableFields,
  EMPTY_FILTER,
  type AudienceFilter,
} from '../../../lib/audience-filter';
import { Modal, ModalHeader, ModalBody } from '../../../components/ui/modal';
import { Copyable } from '../../../components/ui/copy';
import { Segmented } from '../../../components/ui/segmented';
import { cn } from '../../../lib/utils';
import { AnimatePresence, motion } from 'motion/react';
import { PageHeader, SearchField } from '../../../components/ui/page';
import { peek, remember } from '@/lib/api-cache';
import { useLiveData } from '../../../hooks/useLiveData';
import { BulkBar } from '../../../components/ui/bulk-bar';

interface ContactTagRef {
  tag: { id: string; name: string; color: string };
}

interface Contact {
  id: string;
  phone: string;
  name: string | null;
  email?: string | null;
  company?: string | null;
  notes: string | null;
  createdAt: string;
  contactTags?: ContactTagRef[];
  /** Holds both user-defined field values and the reserved `avatarUrl` cache. */
  customFields?: (CustomFieldValues & { avatarUrl?: string | null }) | null;
}

/** One label/value line in the contact drawer. */
function DetailRow({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 px-3.5 py-2.5">
      <dt className="shrink-0 pt-px text-xs text-ink-3">{label}</dt>
      <dd className="min-w-0 break-words text-end text-[13px] text-ink">{children}</dd>
    </div>
  );
}

/** A contact is "saved" when it carries a real name — vs. an unknown WhatsApp number. */
const isSavedContact = (c: Contact) => !!(c.name && c.name.trim());

type ContactSegment = 'all' | 'saved' | 'unsaved';

/** A pill-style on/off filter toggle used in the advanced filter panel. */
function FilterToggle({
  active, onClick, icon, label,
}: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-control border px-3 text-[13px] font-medium transition-colors active:scale-[0.98]',
        active
          ? 'border-brand/40 bg-brand/10 text-brand'
          : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:bg-raised hover:text-ink',
      )}
    >
      {active ? <Check className="h-3.5 w-3.5" /> : icon}
      {label}
    </button>
  );
}

interface ContactDetails {
  contact: Contact;
  deals: Array<{ id: string; title: string; stage: string; value: number }>;
  tasks: Array<{ id: string; title: string; status: string; dueDate: string | null }>;
  conversations: Array<{ id: string; status: string; lastMessage: string | null; lastMessageAt: string | null }>;
}

export default function ContactsPage() {
  const router = useRouter();
  const { status, data: session } = useSession();
  const canExport = isManager((session?.user as { role?: string } | undefined)?.role);
  const { t } = useTranslation('contacts');
  const { t: tc } = useTranslation('common');
  const searchParams = useSearchParams();

  // — data —
  // The unfiltered list from the last visit shows immediately; the fetch below refreshes it.
  const [contacts, setContacts] = useState<Contact[]>(() => peek<Contact[]>('contacts') ?? []);
  const allTags = useTags();   // live tag list — auto-updates via socket

  // — search & server-side filters —
  const [search, setSearch] = useState(() => searchParams.get('search') || '');
  const [tagFilter, setTagFilter] = useState('');   // tag name string

  // — saved/unsaved segment (primary quick filter) —
  const [segment, setSegment] = useState<ContactSegment>('all');

  // — advanced client-side filters —
  const [showFilters, setShowFilters] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [hasTags, setHasTags] = useState(false);
  const [hasNotes, setHasNotes] = useState(false);

  // — condition filters (notes, company, any custom field) — evaluated server-side —
  const [advancedFilter, setAdvancedFilter] = useState<AudienceFilter>(EMPTY_FILTER);

  // — sort —
  const [sortKey, setSortKey] = useState<ContactSortKey | null>(null);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // — pagination —
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // — selection —
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [showBulkConfirm, setShowBulkConfirm] = useState(false);
  const [bulkDeleting, setBulkDeleting] = useState(false);

  // — row-level confirm delete —
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // — UI state —
  const [showForm, setShowForm] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [details, setDetails] = useState<ContactDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);
  const [detailTab, setDetailTab] = useState<'overview' | 'timeline' | 'tags'>('overview');
  const [showImport, setShowImport] = useState(false);

  // Deep links from ⌘K and the dashboard: /contacts?new=1, /contacts?import=1.
  useEffect(() => {
    if (searchParams.get('new') === '1') setShowForm(true);
    if (searchParams.get('import') === '1') setShowImport(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // Custom-field definitions drive the extra rows in the detail drawer *and* the
  // set of fields the condition builder can filter on.
  const { definitions: customFieldDefs } = useCustomFields();

  // ─── Data fetching ────────────────────────────────────────────────────────

  // A serialized filter, or null while none is set. Held as a string so the fetch
  // below re-runs on a *changed* filter rather than on every render of an
  // equivalent object.
  const filterQuery = useMemo(
    () => filterQueryParam(advancedFilter, filterableFields(customFieldDefs)),
    [advancedFilter, customFieldDefs],
  );

  const fetchContacts = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search) params.append('search', search);
      if (tagFilter) params.append('tag', tagFilter);
      // Conditions are evaluated by the server — the same evaluator the broadcast
      // audience uses, so both surfaces agree on who matches.
      if (filterQuery) params.append('filter', filterQuery);
      // The unfiltered list is reused across visits until a contact or tag changes.
      const query = params.toString();
      const data = query ? await api.get(`/api/contacts?${query}`) : await api.getCached('/api/contacts', 2 * 60_000);
      const list = Array.isArray(data) ? data : [];
      setContacts(list);
      if (!search && !tagFilter && !filterQuery) remember('contacts', list);
      setPage(1);
    } catch {
      // Keep what's on screen rather than blanking the list on a dropped request.
    }
  }, [search, tagFilter, filterQuery]);
  useLiveData(['contacts', 'tags'], fetchContacts);

  useEffect(() => {
    if (status !== 'authenticated') return;
    fetchContacts();
  }, [fetchContacts, status]);

  const onMessageNew = useCallback(
    (data: any) => {
      if (status === 'authenticated' && data?.isNewContact) fetchContacts();
    },
    [status, fetchContacts],
  );
  // The server flags a first-time customer on conversation:updated, not message:new.
  useSocket('conversation:updated', onMessageNew);

  // ─── Derived / processed data ─────────────────────────────────────────────

  // Counts per segment — drawn from the full fetched list so the tabs stay stable.
  const segmentCounts = useMemo(() => {
    let saved = 0;
    for (const c of contacts) if (isSavedContact(c)) saved++;
    return { all: contacts.length, saved, unsaved: contacts.length - saved };
  }, [contacts]);

  const processedContacts = useMemo(() => {
    let data = [...contacts];
    if (segment === 'saved') data = data.filter(isSavedContact);
    else if (segment === 'unsaved') data = data.filter((c) => !isSavedContact(c));
    if (hasTags) data = data.filter((c) => (c.contactTags?.length ?? 0) > 0);
    if (hasNotes) data = data.filter((c) => !!(c.notes && c.notes.trim()));
    if (dateFrom) data = data.filter((c) => new Date(c.createdAt) >= new Date(dateFrom));
    if (dateTo) data = data.filter((c) => new Date(c.createdAt) <= new Date(dateTo + 'T23:59:59'));
    if (sortKey) {
      data.sort((a, b) => {
        const av = String(a[sortKey] ?? '');
        const bv = String(b[sortKey] ?? '');
        return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av);
      });
    }
    return data;
  }, [contacts, segment, hasTags, hasNotes, dateFrom, dateTo, sortKey, sortDir]);

  const totalCount = processedContacts.length;

  const paginatedContacts = useMemo(() => {
    const start = (page - 1) * pageSize;
    return processedContacts.slice(start, start + pageSize);
  }, [processedContacts, page, pageSize]);

  // ─── Sort ─────────────────────────────────────────────────────────────────

  const handleSort = (key: ContactSortKey) => {
    if (sortKey === key) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(key); setSortDir('asc'); }
    setPage(1);
  };

  // ─── Selection ────────────────────────────────────────────────────────────

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const toggleAll = () => {
    const pageIds = paginatedContacts.map((c) => c.id);
    const allSel = pageIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSel) pageIds.forEach((id) => next.delete(id));
      else pageIds.forEach((id) => next.add(id));
      return next;
    });
  };

  // ─── CRUD ─────────────────────────────────────────────────────────────────

  const handleSave = async (contact: Partial<Contact> & { tagIds?: string[] }) => {
    if (editingContact) {
      const { tagIds: _ignored, ...contactData } = contact;
      // Tags are handled live by ContactTagSelector in the form — nothing to do here
      await api.put(`/api/contacts/${editingContact.id}`, contactData);
    } else {
      // The create endpoint attaches tags in the same request, so a failure there
      // can't leave a contact behind with none of its tags.
      await api.post('/api/contacts', contact);
    }
    setShowForm(false);
    setEditingContact(null);
    fetchContacts();
  };

  const handleDelete = async (id: string) => {
    try {
      setError(null);
      await api.delete(`/api/contacts/${id}`);
      setConfirmDeleteId(null);
      setSelectedIds((prev) => { const n = new Set(prev); n.delete(id); return n; });
      fetchContacts();
    } catch (err) {
      const s = err && typeof err === 'object' && 'status' in err ? (err as { status?: number }).status : undefined;
      const message = err instanceof Error ? err.message : 'Failed to delete contact';
      setConfirmDeleteId(null);
      if (s === 409 || message === 'Contact has conversations and cannot be deleted') {
        setError('This contact has conversations and cannot be deleted.');
      } else {
        setError(message);
      }
    }
  };

  const handleBulkDelete = async () => {
    setBulkDeleting(true);
    const ids = Array.from(selectedIds);
    let failCount = 0;
    await Promise.allSettled(
      ids.map(async (id) => {
        try { await api.delete(`/api/contacts/${id}`); }
        catch { failCount++; }
      }),
    );
    setSelectedIds(new Set());
    setShowBulkConfirm(false);
    setBulkDeleting(false);
    await fetchContacts();
    if (failCount > 0) {
      setError(`${failCount} contact(s) could not be deleted — they may have active conversations.`);
    }
  };

  const openDetails = async (contact: Contact) => {
    try {
      setSelectedContact(contact);
      setLoadingDetails(true);
      const data = await api.get(`/api/contacts/${contact.id}/details`);
      setDetails(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load contact details');
      setSelectedContact(contact);
      setDetails(null);
    } finally {
      setLoadingDetails(false);
    }
  };

  const closeDetails = () => { setSelectedContact(null); setDetails(null); };

  // ─── Derived helpers ──────────────────────────────────────────────────────

  const activeFilterCount =
    (dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + (hasTags ? 1 : 0) + (hasNotes ? 1 : 0) +
    activeConditionCount(advancedFilter, filterableFields(customFieldDefs));

  const clearAdvancedFilters = () => {
    setDateFrom('');
    setDateTo('');
    setHasTags(false);
    setHasNotes(false);
    setAdvancedFilter(EMPTY_FILTER);
    setPage(1);
  };

  // Tab label lookup
  const TAB_LABELS: Record<'overview' | 'timeline' | 'tags', string> = {
    overview: t('tabs.overview'),
    timeline: t('tabs.timeline'),
    tags: t('tabs.tags'),
  };

  // ─── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="space-y-5">
      {error && (
        <div className="rounded-md border border-amber-200 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          {error}
        </div>
      )}

      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          <>
            <Link href="/settings/custom-fields" className="btn btn-ghost">
              <SlidersHorizontal aria-hidden="true" />
              {t('customFields', { defaultValue: 'Fields' })}
            </Link>
            {/* Exactly what the list shows (all contacts when nothing is filtered). */}
            {canExport && (
              <button
                type="button"
                onClick={() => exportContacts(processedContacts as unknown as ExportableContact[], customFieldDefs, t)}
                disabled={processedContacts.length === 0}
                className="btn btn-secondary"
              >
                <Download aria-hidden="true" />
                {t('export.button', { count: processedContacts.length })}
              </button>
            )}
            <button type="button" onClick={() => setShowImport(true)} className="btn btn-secondary">
              <Upload aria-hidden="true" />
              {t('importContacts')}
            </button>
            <button type="button" onClick={() => setShowForm(true)} className="btn btn-primary">
              <Plus aria-hidden="true" />
              {t('addContact')}
            </button>
          </>
        }
      />

      {/* ── Toolbar + table, one surface ── */}
      <div className="panel overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line p-3">
          {/* Saved / unsaved — the quick filter people reach for first */}
          <Segmented
            aria-label={t('segments.all')}
            value={segment}
            onChange={(v) => { setSegment(v); setPage(1); }}
            options={[
              { value: 'all', label: t('segments.all'), count: segmentCounts.all },
              { value: 'saved', label: t('segments.saved'), count: segmentCounts.saved },
              { value: 'unsaved', label: t('segments.unsaved'), count: segmentCounts.unsaved },
            ]}
          />
          <SearchField value={search} onChange={setSearch} placeholder={t('searchPlaceholder')} className="min-w-[200px] flex-1" />
          <button
            type="button"
            onClick={() => setShowFilters((f) => !f)}
            aria-expanded={showFilters}
            className={cn('btn btn-secondary', (showFilters || activeFilterCount > 0) && 'border-brand/40 text-brand')}
          >
            <SlidersHorizontal aria-hidden="true" />
            {tc('actions.filter')}
            {activeFilterCount > 0 && (
              <span className="flex h-4 min-w-[16px] items-center justify-center rounded-full bg-brand px-1 text-[10px] font-bold text-brand-fg">
                {activeFilterCount}
              </span>
            )}
          </button>
        </div>

        {/* Tag chips */}
        {allTags.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto border-b border-line px-3 py-2 scrollbar-none">
            <span className="me-1 inline-flex shrink-0 items-center gap-1.5 text-2xs font-medium text-ink-3">
              <Filter className="h-3.5 w-3.5" aria-hidden="true" />
              {tc('labels.tags')}
            </span>
            <button
              type="button"
              onClick={() => setTagFilter('')}
              className={cn('h-7 shrink-0 rounded-full px-3 text-xs font-medium transition-colors', !tagFilter ? 'bg-ink text-surface' : 'text-ink-2 hover:bg-raised')}
            >
              {tc('all')}
            </button>
            {allTags.map((tag) => {
              const active = tagFilter === tag.name;
              return (
                <button
                  key={tag.id}
                  type="button"
                  onClick={() => setTagFilter(active ? '' : tag.name)}
                  aria-pressed={active}
                  className={cn(
                    'inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
                    active ? 'border-ink bg-ink text-surface' : 'border-line text-ink-2 hover:border-line-strong hover:text-ink',
                  )}
                >
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden="true" />
                  {tag.name}
                  {tag._count !== undefined && <span className={cn('tabular-nums', active ? 'text-surface/70' : 'text-ink-4')}>{tag._count.contacts}</span>}
                  {active && <X className="h-3 w-3 opacity-70" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        )}

        {/* Advanced filter panel */}
        <AnimatePresence initial={false}>
          {showFilters && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              className="overflow-hidden border-b border-line bg-raised/40"
            >
              <div className="px-4 py-4">
                <div className="flex flex-wrap items-end gap-4">
                  <div>
                    <label className="label flex items-center gap-1.5"><CalendarRange className="h-3.5 w-3.5" /> {t('createdFrom')}</label>
                    <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="field w-auto" />
                  </div>
                  <div>
                    <label className="label">{t('createdTo')}</label>
                    <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="field w-auto" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <FilterToggle active={hasTags} onClick={() => { setHasTags((v) => !v); setPage(1); }} icon={<TagIcon className="h-3.5 w-3.5" />} label={t('filters.hasTags')} />
                    <FilterToggle active={hasNotes} onClick={() => { setHasNotes((v) => !v); setPage(1); }} icon={<StickyNote className="h-3.5 w-3.5" />} label={t('filters.hasNotes')} />
                  </div>
                  {activeFilterCount > 0 && (
                    <button type="button" onClick={clearAdvancedFilters} className="btn btn-ghost">
                      <X aria-hidden="true" />
                      {t('clearFilters')}
                    </button>
                  )}
                </div>
                {/* Field conditions — notes, company, status, and every custom field
                    the business has defined. Same builder the broadcast audience uses. */}
                <div className="mt-4">
                  <AudienceFilterBuilder value={advancedFilter} onChange={setAdvancedFilter} />
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Results info row */}
        <div className="flex items-center justify-between px-4 py-2">
          <p className="text-xs text-ink-3">
            <span className="tabular-nums">{t('totalContacts', { count: totalCount })}</span>
            {selectedIds.size > 0 && (
              <span className="ms-2 font-medium text-brand">· {t('bulkActions.selected', { count: selectedIds.size })}</span>
            )}
          </p>
          {selectedIds.size > 0 && (
            <button type="button" onClick={() => setSelectedIds(new Set())} className="text-xs text-ink-3 transition-colors hover:text-ink">
              {t('clearSelection')}
            </button>
          )}
        </div>

        {/* Table */}
        <div className="px-0">
          <ContactsTable
            contacts={paginatedContacts}
            selectedIds={selectedIds}
            onToggleSelect={toggleSelect}
            onToggleAll={toggleAll}
            sortKey={sortKey}
            sortDir={sortDir}
            onSort={handleSort}
            onEdit={(contact) => { setEditingContact(contact); setShowForm(true); }}
            onOpenDetails={openDetails}
            onDelete={handleDelete}
            confirmDeleteId={confirmDeleteId}
            onConfirmDelete={setConfirmDeleteId}
            customFieldDefs={customFieldDefs}
          />

          {/* Empty state */}
          {totalCount === 0 && (
            <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-full bg-raised">
                <Users2 className="h-6 w-6 text-ink-4" />
              </div>
              {contacts.length === 0 ? (
                <>
                  <p className="text-sm font-medium text-ink">{t('noContacts')}</p>
                  <p className="text-xs text-ink-3">{t('noContactsSubtitle')}</p>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium text-ink">{t('emptyFiltered')}</p>
                  <p className="text-xs text-ink-3">{t('emptyFilteredSubtitle')}</p>
                  <button
                    type="button"
                    onClick={() => { setSegment('all'); setTagFilter(''); clearAdvancedFilters(); setSearch(''); }}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-1.5 text-xs font-medium text-ink-3 hover:bg-raised transition-colors"
                  >
                    <X className="h-3.5 w-3.5" />
                    {t('clearFilters')}
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        {/* Pagination */}
        {totalCount > 0 && (
          <TablePagination
            page={page}
            pageSize={pageSize}
            total={totalCount}
            onPageChange={setPage}
            onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
          />
        )}
      </div>

      {/* ── Bulk action bar: floats over the list until the selection is cleared ── */}
      <BulkBar
        count={selectedIds.size}
        label={t('bulkActions.selected', { count: selectedIds.size })}
        onClear={() => { setSelectedIds(new Set()); setShowBulkConfirm(false); }}
      >
        {showBulkConfirm ? (
          <>
            <button type="button" onClick={() => setShowBulkConfirm(false)} className="btn btn-ghost btn-sm rounded-full">
              {tc('actions.cancel')}
            </button>
            <button type="button" onClick={handleBulkDelete} disabled={bulkDeleting} className="btn btn-destructive btn-sm rounded-full">
              {bulkDeleting ? <Loader2 className="animate-spin" aria-hidden="true" /> : <Trash2 aria-hidden="true" />}
              {t('yesDelete')}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setSelectedIds(new Set())} className="btn btn-ghost btn-sm rounded-full" aria-label={tc('actions.deselectAll')}>
              <X aria-hidden="true" />
              <span className="hidden sm:inline">{tc('actions.deselectAll')}</span>
            </button>
            <button type="button" onClick={() => setShowBulkConfirm(true)} className="btn btn-destructive btn-sm rounded-full">
              <Trash2 aria-hidden="true" />
              {t('bulkActions.delete')}
            </button>
          </>
        )}
      </BulkBar>


      {/* ── Create / Edit modal (ContactForm renders its own accessible Modal) ── */}
      {showForm && (
        <ContactForm
          contact={editingContact}
          onSave={handleSave}
          onCancel={() => {
            setShowForm(false);
            setEditingContact(null);
          }}
        />
      )}

      {showImport && (
        <ImportWizard onClose={() => setShowImport(false)} onImported={fetchContacts} />
      )}

      {/* ── Contact detail drawer ── */}
      <Modal open={!!selectedContact} onClose={closeDetails} variant="drawer" size="lg">
        {selectedContact && (
          <>
            <ModalHeader
              title={selectedContact.name
                ? <bdi>{selectedContact.name}</bdi>
                : <span dir="ltr">{'\u200E'}{selectedContact.phone}</span>}
              description={<Copyable value={selectedContact.phone} label={tc('labels.phone')} mono>{'\u200E'}{selectedContact.phone}</Copyable>}
            />

            {/* The things people open a contact to do, one tap each. */}
            <div className="flex shrink-0 gap-2 overflow-x-auto px-5 pb-3 scrollbar-none sm:px-6">
              <button
                type="button"
                onClick={() => { router.push(`/conversations?phone=${encodeURIComponent(selectedContact.phone)}`); }}
                className="btn btn-primary"
              >
                <MessageSquare aria-hidden="true" />
                {t('openConversation')}
              </button>
              <button
                type="button"
                onClick={() => { const c = selectedContact; closeDetails(); setEditingContact(c); setShowForm(true); }}
                className="btn btn-secondary"
              >
                <Pencil aria-hidden="true" />
                {tc('actions.edit')}
              </button>
              <Link href={`/deals?contactId=${encodeURIComponent(selectedContact.id)}`} className="btn btn-secondary">
                <BriefcaseBusiness aria-hidden="true" />
                {t('newDeal')}
              </Link>
              <Link href={`/tasks?contactId=${encodeURIComponent(selectedContact.id)}`} className="btn btn-secondary">
                <CheckSquare aria-hidden="true" />
                {t('newTask')}
              </Link>
            </div>

            <div className="shrink-0 border-b border-line px-5 pb-3 sm:px-6">
              <Segmented
                size="sm"
                value={detailTab}
                onChange={setDetailTab}
                options={(['overview', 'timeline', 'tags'] as const).map((tab) => ({ value: tab, label: TAB_LABELS[tab] }))}
              />
            </div>

            <ModalBody className="pt-4">
              {detailTab === 'tags' && <ContactTagSelector contactId={selectedContact.id} />}

              {detailTab === 'timeline' && <ContactTimeline contactId={selectedContact.id} />}

              {detailTab === 'overview' && (
                loadingDetails ? (
                  <div className="space-y-3" aria-busy="true">
                    {[0, 1, 2, 3].map((i) => <div key={i} className="skeleton h-9 rounded-[10px]" />)}
                  </div>
                ) : (
                  <div className="space-y-6">
                    {/* Built-in profile fields plus every custom field the business defined. */}
                    <section>
                      <h3 className="eyebrow mb-2 flex items-center gap-1.5"><UserCheck className="h-3.5 w-3.5" aria-hidden="true" />{t('profileSection', { defaultValue: 'Profile' })}</h3>
                      <dl className="divide-y divide-line overflow-hidden rounded-[12px] border border-line">
                        <DetailRow label={tc('labels.phone')}>
                          <Copyable value={selectedContact.phone} label={tc('labels.phone')} mono>{'\u200E'}{selectedContact.phone}</Copyable>
                        </DetailRow>
                        <DetailRow label={t('form.email', { defaultValue: 'Email' })}>
                          <Copyable value={details?.contact.email} label={t('form.email', { defaultValue: 'Email' })} mono />
                        </DetailRow>
                        <DetailRow label={t('form.company', { defaultValue: 'Company' })}>{details?.contact.company || <span className="text-ink-4">—</span>}</DetailRow>
                        <DetailRow label={t('form.notes')}>
                          {details?.contact.notes ? <span className="whitespace-pre-wrap">{details.contact.notes}</span> : <span className="text-ink-4">—</span>}
                        </DetailRow>
                        {customFieldDefs.map((definition) => (
                          <DetailRow key={definition.id} label={definition.label}>
                            {formatFieldValue(definition, details?.contact.customFields?.[definition.key]) || <span className="text-ink-4">—</span>}
                          </DetailRow>
                        ))}
                      </dl>
                      {customFieldDefs.length === 0 && (
                        <Link href="/settings/custom-fields" className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-brand hover:underline">
                          <SlidersHorizontal className="h-3 w-3" aria-hidden="true" />
                          {t('addCustomFields', { defaultValue: 'Add custom fields' })}
                        </Link>
                      )}
                    </section>

                    <section>
                      <h3 className="eyebrow mb-2 flex items-center gap-1.5"><BriefcaseBusiness className="h-3.5 w-3.5" aria-hidden="true" />{t('dealsSection')}</h3>
                      {details?.deals?.length ? (
                        <ul className="divide-y divide-line overflow-hidden rounded-[12px] border border-line">
                          {details.deals.map((deal) => (
                            <li key={deal.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-ink">{deal.title}</p>
                                <p className="text-2xs text-ink-3">{deal.stage}</p>
                              </div>
                              <span className="shrink-0 text-[13px] font-semibold tabular-nums text-ink">${Number(deal.value || 0).toLocaleString()}</span>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="text-[13px] text-ink-3">{t('noDeals')}</p>}
                    </section>

                    <section>
                      <h3 className="eyebrow mb-2 flex items-center gap-1.5"><CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />{t('tasksSection')}</h3>
                      {details?.tasks?.length ? (
                        <ul className="divide-y divide-line overflow-hidden rounded-[12px] border border-line">
                          {details.tasks.map((task) => (
                            <li key={task.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5">
                              <p className="min-w-0 truncate text-[13px] font-medium text-ink">{task.title}</p>
                              <span className="shrink-0 text-2xs text-ink-3">
                                {task.status}{task.dueDate ? ` · ${new Date(task.dueDate).toLocaleDateString()}` : ''}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="text-[13px] text-ink-3">{t('noTasks')}</p>}
                    </section>

                    <section>
                      <h3 className="eyebrow mb-2 flex items-center gap-1.5"><MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />{t('conversationsSection')}</h3>
                      {details?.conversations?.length ? (
                        <ul className="divide-y divide-line overflow-hidden rounded-[12px] border border-line">
                          {details.conversations.map((conversation) => (
                            <li key={conversation.id}>
                              <Link
                                href={`/conversations?conversationId=${encodeURIComponent(conversation.id)}`}
                                className="flex items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-raised"
                              >
                                <p className="min-w-0 truncate text-[13px] text-ink-2">{conversation.lastMessage || '—'}</p>
                                <span className="chip chip-neutral">{conversation.status}</span>
                              </Link>
                            </li>
                          ))}
                        </ul>
                      ) : <p className="text-[13px] text-ink-3">{t('noLinkedConversations')}</p>}
                    </section>
                  </div>
                )
              )}
            </ModalBody>
          </>
        )}
      </Modal>
    </div>
  );
}
