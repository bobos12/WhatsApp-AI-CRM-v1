'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useSearchParams, useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { useSession } from 'next-auth/react';
import { AnimatePresence, motion } from 'motion/react';
import ContactForm from '../../../components/contacts/ContactForm';
import ContactDrawer, { type ContactDetails } from '../../../components/contacts/ContactDrawer';
import ImportWizard from '../../../components/contacts/import/ImportWizard';
import AudienceFilterBuilder from '../../../components/contacts/AudienceFilterBuilder';
import { Modal, ModalHeader, ModalBody, ModalFooter } from '../../../components/ui/modal';
import { api, errorMessage } from '../../../lib/api';
import { useSocket } from '../../../hooks/useSocket';
import { useTags } from '../../../hooks/useTags';
import { useToast } from '../../../hooks/useToast';
import { useCustomFields } from '../../../hooks/useCustomFields';
import { useLiveData } from '../../../hooks/useLiveData';
import { useCopy } from '../../../components/ui/copy';
import { exportContacts, type ExportableContact } from '../../../lib/exportContacts';
import { isManager } from '../../../lib/roles';
import { formatPhone } from '../../../lib/phone';
import { peek, remember } from '@/lib/api-cache';
import {
  activeConditionCount, filterQueryParam, filterableFields, EMPTY_FILTER, type AudienceFilter,
} from '../../../lib/audience-filter';
import { Icon } from '../../../components/neon/primitives';
import {
  PageFrame, PageHeader, TableScroll, PillButton, RoundButton, StatCards, Panel, SegmentedTabs, SearchField, FilterChips, FilterButton,
  DensityToggle, useDensity, SortHeader, DateCell, Avatar, BulkBar, BulkConfirm, Pager, Empty, RowMenu, useSelection, SelectAll,
  type SortDir,
} from '../../../components/pages';
import { CAMPAIGN_RECIPIENTS_KEY } from '../../../components/pages/campaign-handoff';
import { usePhone } from '../../../components/neon/NeonShell';

interface ContactTagRef { tag: { id: string; name: string; color: string } }

interface Contact {
  id: string;
  phone: string;
  name: string | null;
  email?: string | null;
  company?: string | null;
  notes: string | null;
  createdAt: string;
  contactTags?: ContactTagRef[];
  customFields?: Record<string, unknown> & { avatarUrl?: string | null } | null;
}

type Segment = 'all' | 'saved' | 'unsaved';
type SortKey = 'name' | 'createdAt';

/** A contact is "saved" when it carries a real name — vs. an unknown WhatsApp number. */
const isSaved = (c: Contact) => !!(c.name && c.name.trim());
const DAY = 86_400_000;

export default function ContactsPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status, data: session } = useSession();
  const canExport = isManager((session?.user as { role?: string } | undefined)?.role);
  const { t } = useTranslation('contacts');
  const { t: tc } = useTranslation('common');
  const { success, error: toastError } = useToast();
  const { copy } = useCopy();
  const phone = usePhone();

  // — data —
  const [contacts, setContacts] = useState<Contact[]>(() => peek<Contact[]>('contacts') ?? []);
  const [loaded, setLoaded] = useState(() => peek('contacts') !== undefined);
  const allTags = useTags();
  const { definitions: customFieldDefs } = useCustomFields();

  // — filters —
  const [search, setSearch] = useState(() => searchParams.get('search') || '');
  const [tagFilter, setTagFilter] = useState('');
  const [segment, setSegment] = useState<Segment>('all');
  const [showFilters, setShowFilters] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [hasTags, setHasTags] = useState(false);
  const [hasNotes, setHasNotes] = useState(false);
  const [advancedFilter, setAdvancedFilter] = useState<AudienceFilter>(EMPTY_FILTER);

  // — table —
  const [sortKey, setSortKey] = useState<SortKey>('createdAt');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [dense, setDense] = useDensity('contacts');
  const sel = useSelection();

  // — dialogs —
  const [bulkConfirm, setBulkConfirm] = useState(false);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Contact | null>(null);
  const [tagTargets, setTagTargets] = useState<string[] | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [details, setDetails] = useState<ContactDetails | null>(null);
  const [loadingDetails, setLoadingDetails] = useState(false);

  // Deep links from ⌘K and the dashboard: /contacts?new=1, /contacts?import=1.
  useEffect(() => {
    if (searchParams.get('new') === '1') setShowForm(true);
    if (searchParams.get('import') === '1') setShowImport(true);
  }, [searchParams]);

  const filterQuery = useMemo(
    () => filterQueryParam(advancedFilter, filterableFields(customFieldDefs)),
    [advancedFilter, customFieldDefs],
  );

  const fetchContacts = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      if (search) params.append('search', search);
      if (tagFilter) params.append('tag', tagFilter);
      if (filterQuery) params.append('filter', filterQuery);
      const query = params.toString();
      const data = query ? await api.get(`/api/contacts?${query}`) : await api.getCached('/api/contacts', 2 * 60_000);
      const list = Array.isArray(data) ? data : [];
      setContacts(list);
      if (!query) remember('contacts', list);
      setPage(1);
    } catch {
      // Keep what's on screen rather than blanking the list on a dropped request.
    } finally {
      setLoaded(true);
    }
  }, [search, tagFilter, filterQuery]);
  useLiveData(['contacts', 'tags'], fetchContacts);

  useEffect(() => {
    if (status !== 'authenticated') return;
    fetchContacts();
  }, [fetchContacts, status]);

  const onConversationUpdated = useCallback(
    (data: { isNewContact?: boolean }) => { if (status === 'authenticated' && data?.isNewContact) fetchContacts(); },
    [status, fetchContacts],
  );
  useSocket('conversation:updated', onConversationUpdated);

  // ─── Derived ──────────────────────────────────────────────────────────────

  const counts = useMemo(() => {
    let saved = 0, today = 0;
    const since = Date.now() - DAY;
    for (const c of contacts) {
      if (isSaved(c)) saved++;
      if (new Date(c.createdAt).getTime() >= since) today++;
    }
    return { all: contacts.length, saved, unsaved: contacts.length - saved, today };
  }, [contacts]);

  const processed = useMemo(() => {
    let data = [...contacts];
    if (segment === 'saved') data = data.filter(isSaved);
    else if (segment === 'unsaved') data = data.filter((c) => !isSaved(c));
    if (hasTags) data = data.filter((c) => (c.contactTags?.length ?? 0) > 0);
    if (hasNotes) data = data.filter((c) => !!c.notes?.trim());
    if (dateFrom) data = data.filter((c) => new Date(c.createdAt) >= new Date(dateFrom));
    if (dateTo) data = data.filter((c) => new Date(c.createdAt) <= new Date(dateTo + 'T23:59:59'));
    data.sort((a, b) => {
      const cmp = sortKey === 'createdAt'
        ? new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
        : (a.name || a.phone).localeCompare(b.name || b.phone);
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return data;
  }, [contacts, segment, hasTags, hasNotes, dateFrom, dateTo, sortKey, sortDir]);

  const total = processed.length;
  const rows = useMemo(() => processed.slice((page - 1) * pageSize, page * pageSize), [processed, page, pageSize]);
  const rowIds = rows.map((c) => c.id);

  const onSort = (k: SortKey) => {
    if (sortKey === k) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else { setSortKey(k); setSortDir(k === 'createdAt' ? 'desc' : 'asc'); }
    setPage(1);
  };

  const filterCount = (dateFrom ? 1 : 0) + (dateTo ? 1 : 0) + (hasTags ? 1 : 0) + (hasNotes ? 1 : 0) + activeConditionCount(advancedFilter, filterableFields(customFieldDefs));
  const clearFilters = () => {
    setDateFrom(''); setDateTo(''); setHasTags(false); setHasNotes(false); setAdvancedFilter(EMPTY_FILTER); setSegment('all'); setTagFilter(''); setSearch(''); setPage(1);
  };

  // ─── Actions ──────────────────────────────────────────────────────────────

  const chat = (c: Contact) => router.push(`/conversations?phone=${encodeURIComponent(c.phone)}`);
  const edit = (c: Contact) => { setEditingContact(c); setShowForm(true); };

  const handleSave = async (contact: Partial<Contact> & { tagIds?: string[] }) => {
    if (editingContact) {
      const { tagIds: _ignored, ...contactData } = contact;
      await api.put(`/api/contacts/${editingContact.id}`, contactData);
    } else {
      await api.post('/api/contacts', contact);
    }
    setShowForm(false);
    setEditingContact(null);
    fetchContacts();
  };

  const deleteOne = async (c: Contact) => {
    setConfirmDelete(null);
    try {
      await api.delete(`/api/contacts/${c.id}`);
      sel.setIds((p) => { const n = new Set(p); n.delete(c.id); return n; });
      success(t('neon.deleted'));
      fetchContacts();
    } catch (err) {
      const s = (err as { status?: number })?.status;
      toastError(s === 409 ? t('messages.hasConversations') : errorMessage(err));
    }
  };

  const deleteSelected = async () => {
    setBulkBusy(true);
    const ids = Array.from(sel.ids);
    const results = await Promise.allSettled(ids.map((id) => api.delete(`/api/contacts/${id}`)));
    const failed = results.filter((r) => r.status === 'rejected').length;
    sel.clear();
    setBulkConfirm(false);
    setBulkBusy(false);
    await fetchContacts();
    if (failed > 0) toastError(t('messages.bulkDeletePartialFail', { count: failed }));
    else success(t('neon.deleted'));
  };

  const exportSelected = () => {
    const picked = contacts.filter((c) => sel.ids.has(c.id));
    exportContacts(picked as unknown as ExportableContact[], customFieldDefs, t);
  };

  const sendCampaign = () => {
    const phones = contacts.filter((c) => sel.ids.has(c.id)).map((c) => c.phone);
    try { sessionStorage.setItem(CAMPAIGN_RECIPIENTS_KEY, JSON.stringify(phones)); } catch { /* storage blocked */ }
    router.push('/broadcasts/new');
  };

  const applyTag = async (tagId: string) => {
    if (!tagTargets) return;
    setTagBusy(true);
    const results = await Promise.allSettled(tagTargets.map((id) => api.post(`/api/tags/contacts/${id}/tags/${tagId}`, {})));
    const done = results.filter((r) => r.status === 'fulfilled').length;
    setTagBusy(false);
    setTagTargets(null);
    success(t('neon.tagApplied', { count: done }));
    fetchContacts();
  };

  const openDetails = async (contact: Contact) => {
    setSelectedContact(contact);
    setLoadingDetails(true);
    try {
      setDetails(await api.get(`/api/contacts/${contact.id}/details`));
    } catch (err) {
      toastError(errorMessage(err));
      setDetails(null);
    } finally {
      setLoadingDetails(false);
    }
  };

  const menu = (c: Contact) => [
    { icon: 'visibility', label: t('neon.details'), onClick: () => openDetails(c) },
    { icon: 'person', label: t('neon.openProfile'), href: `/contacts/${c.id}` },
    { icon: 'task_alt', label: t('newTask'), href: `/tasks?contactId=${encodeURIComponent(c.id)}` },
    { icon: 'handshake', label: t('newDeal'), href: `/deals?contactId=${encodeURIComponent(c.id)}` },
    { icon: 'delete', label: t('neon.delete'), onClick: () => setConfirmDelete(c), danger: true },
  ];

  const displayName = (c: Contact) => c.name?.trim() || formatPhone(c.phone);

  // ─── Render ───────────────────────────────────────────────────────────────

  const pick = (seg: Segment) => () => { setSegment(seg); setDateFrom(''); setPage(1); };
  const todayIso = new Date().toLocaleDateString('en-CA');
  const stats = [
    { label: t('neon.stats.total'), value: counts.all, sub: t('neon.stats.totalSub'), icon: 'group', color: 'var(--text)', ibg: 'var(--card2)', onClick: pick('all'), active: segment === 'all' && !dateFrom },
    { label: t('neon.stats.saved'), value: counts.saved, sub: t('neon.stats.savedSub'), icon: 'bookmark_added', color: 'var(--accT)', ibg: 'rgba(61,245,166,.12)', onClick: pick('saved'), active: segment === 'saved' && !dateFrom },
    { label: t('neon.stats.unsaved'), value: counts.unsaved, sub: t('neon.stats.unsavedSub'), icon: 'contact_support', color: 'var(--ambT)', ibg: 'rgba(255,181,71,.14)', onClick: pick('unsaved'), active: segment === 'unsaved' && !dateFrom },
    { label: t('neon.stats.today'), value: counts.today, sub: t('neon.stats.todaySub'), icon: 'today', color: 'var(--text)', ibg: 'var(--card2)', onClick: () => { setSegment('all'); setDateFrom(todayIso); setPage(1); }, active: dateFrom === todayIso },
  ];

  const tagChips = [
    { key: '', label: tc('pages.all') },
    ...allTags.map((tag) => ({ key: tag.name, label: tag.name, count: tag._count?.contacts ?? null, dot: tag.color })),
  ];

  const tagCell = (c: Contact) => {
    const tags = c.contactTags ?? [];
    if (tags.length === 0) {
      return (
        <button
          type="button"
          className="ghost neo-pill"
          onClick={() => setTagTargets([c.id])}
          style={{ display: 'inline-flex', alignItems: 'center', gap: 4, height: 26, padding: '0 10px', borderRadius: 999, border: '1px dashed var(--line2)', background: 'transparent', color: 'var(--muted)', font: 'inherit', fontSize: 11, cursor: 'pointer' }}
        >
          <Icon name="add" size={14} fv="'FILL' 0, 'wght' 400" />{t('neon.addTag')}
        </button>
      );
    }
    return (
      <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 4, maxWidth: 240 }}>
        {tags.slice(0, 2).map(({ tag }) => (
          <span key={tag.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, height: 22, padding: '0 9px', borderRadius: 999, background: 'var(--card2)', border: '1px solid var(--line)', fontSize: 11, color: 'var(--text)', whiteSpace: 'nowrap' }}>
            <span style={{ width: 6, height: 6, borderRadius: '50%', background: tag.color }} />{tag.name}
          </span>
        ))}
        {tags.length > 2 && <span className="neo-num" style={{ fontSize: 11, color: 'var(--muted)', alignSelf: 'center', letterSpacing: 0 }}>+{tags.length - 2}</span>}
      </span>
    );
  };

  const phoneCell = (c: Contact) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <span className="neo-num" dir="ltr" style={{ fontSize: 13, letterSpacing: 0 }}>{formatPhone(c.phone)}</span>
      <span className="ghost">
        <button
          type="button"
          className="neo-pill"
          onClick={() => void copy(c.phone, t('table.phone'))}
          aria-label={tc('pages.copyPhone')}
          title={tc('pages.copyPhone')}
          style={{ width: 26, height: 26, borderRadius: '50%', border: 0, background: 'transparent', color: 'var(--muted)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
        >
          <Icon name="content_copy" size={15} fv="'FILL' 0, 'wght' 400" />
        </button>
      </span>
    </span>
  );

  return (
    <PageFrame>
      <PageHeader
        title={t('title')}
        subtitle={phone ? undefined : t('subtitle')}
        actions={
          <>
            {!phone && <PillButton icon="view_column" label={t('neon.fields')} href="/settings/custom-fields" />}
            {canExport && !phone && (
              <PillButton
                icon="download"
                label={t('neon.export', { count: processed.length })}
                disabled={processed.length === 0}
                onClick={() => exportContacts(processed as unknown as ExportableContact[], customFieldDefs, t)}
              />
            )}
            <PillButton icon="upload" label={t('neon.importCsv')} onClick={() => setShowImport(true)} />
            <PillButton icon="person_add" label={t('addContact')} primary onClick={() => setShowForm(true)} />
          </>
        }
      />

      <StatCards items={stats} ready={loaded} />

      <Panel>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, padding: phone ? '14px 14px 10px' : '18px 20px 12px' }}>
          <SegmentedTabs<Segment>
            value={segment}
            onChange={(v) => { setSegment(v); setPage(1); }}
            items={[
              { key: 'all', label: t('segments.all'), count: counts.all },
              { key: 'saved', label: t('segments.saved'), count: counts.saved },
              { key: 'unsaved', label: t('segments.unsaved'), count: counts.unsaved },
            ]}
          />
          <div style={{ flex: phone ? '1 1 100%' : '1 1 400px', maxWidth: phone ? undefined : 550, display: 'flex', alignItems: 'center', gap: phone ? 8 : 12, minWidth: 0 }}>
            <SearchField value={search} onChange={setSearch} placeholder={t('searchPlaceholder')} />
            <FilterButton onClick={() => setShowFilters((f) => !f)} open={showFilters} active={showFilters || filterCount > 0} count={filterCount} />
          </div>
          {!phone && <DensityToggle dense={dense} onChange={setDense} />}
        </div>

        {allTags.length > 0 && (
          <div style={{ padding: phone ? '0 14px 12px' : '0 20px 14px' }}>
            <FilterChips
              items={tagChips}
              value={tagFilter}
              onChange={(k) => { setTagFilter(k); setPage(1); }}
              lead={
                <span style={{ flex: 'none', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                  <Icon name="sell" size={16} fv="'FILL' 0, 'wght' 400" />{t('neon.tags')}
                </span>
              }
            />
          </div>
        )}

        <AnimatePresence initial={false}>
          {showFilters && (
            <motion.div
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
              style={{ overflow: 'hidden', borderTop: '1px solid var(--line)' }}
            >
              <div style={{ padding: phone ? 14 : '16px 20px', display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-end', gap: 12 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                    {t('createdFrom')}
                    <input type="date" value={dateFrom} onChange={(e) => { setDateFrom(e.target.value); setPage(1); }} className="field w-auto" />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, color: 'var(--muted)' }}>
                    {t('createdTo')}
                    <input type="date" value={dateTo} onChange={(e) => { setDateTo(e.target.value); setPage(1); }} className="field w-auto" />
                  </label>
                  <FilterChips
                    items={[{ key: 'tags', label: t('filters.hasTags') }, { key: 'notes', label: t('filters.hasNotes') }]}
                    value={[hasTags && 'tags', hasNotes && 'notes'].filter(Boolean).join(',')}
                    onChange={(k) => { if (k === 'tags') setHasTags((v) => !v); else setHasNotes((v) => !v); setPage(1); }}
                    multi={{ tags: hasTags, notes: hasNotes }}
                  />
                  {filterCount > 0 && <PillButton icon="close" label={t('clearFilters')} height={38} onClick={clearFilters} />}
                </div>
                <AudienceFilterBuilder value={advancedFilter} onChange={setAdvancedFilter} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {total === 0 ? (
          loaded && (
            <Empty
              icon="group"
              title={contacts.length === 0 ? t('noContacts') : t('emptyFiltered')}
              sub={contacts.length === 0 ? t('noContactsSubtitle') : t('emptyFilteredSubtitle')}
              action={contacts.length > 0 ? <PillButton icon="close" label={t('clearFilters')} height={38} onClick={clearFilters} /> : undefined}
            />
          )
        ) : phone ? (
          <ul style={{ listStyle: 'none', margin: 0, padding: 0, borderTop: '1px solid var(--line)' }}>
            {rows.map((c) => (
              <li key={c.id} className="lrow" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
                <input type="checkbox" checked={sel.ids.has(c.id)} onChange={() => sel.toggle(c.id)} aria-label={tc('pages.select', { name: displayName(c) })} />
                <Link href={`/contacts/${c.id}`} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 10, color: 'inherit', textDecoration: 'none' }}>
                  <Avatar name={c.name || '#'} seed={c.id} size={38} />
                  <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2 }}>
                    <span dir="auto" style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{displayName(c)}</span>
                    <span className="neo-num" dir="ltr" style={{ fontSize: 12, color: 'var(--muted)', letterSpacing: 0, textAlign: 'start' }}>{formatPhone(c.phone)}</span>
                  </span>
                </Link>
                <RoundButton icon="forum" label={t('neon.openChat')} onClick={() => chat(c)} />
                <RowMenu items={[{ icon: 'edit', label: tc('actions.edit'), onClick: () => edit(c) }, { icon: 'sell', label: t('neon.addTag'), onClick: () => setTagTargets([c.id]) }, ...menu(c)]} />
              </li>
            ))}
          </ul>
        ) : (
          <TableScroll className={dense ? 'dense' : ''}>
            <table className="t2">
              <thead>
                <tr>
                  <th scope="col" style={{ width: '5%' }}>
                    <SelectAll visible={rowIds} selected={sel.ids} onToggle={() => sel.toggleAll(rowIds)} label={tc('pages.selectAll')} />
                  </th>
                  <SortHeader k="name" label={t('table.name')} sortKey={sortKey} sortDir={sortDir} onSort={onSort} width="30%" />
                  <th scope="col" style={{ width: '20%' }}>{t('table.phone')}</th>
                  <th scope="col" style={{ width: '15%' }}>{t('table.tags')}</th>
                  <SortHeader k="createdAt" label={t('table.createdAt')} sortKey={sortKey} sortDir={sortDir} onSort={onSort} width="16%" />
                  <th scope="col" style={{ width: '14%' }}><span className="sr-only">{tc('pages.actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td><input type="checkbox" checked={sel.ids.has(c.id)} onChange={() => sel.toggle(c.id)} aria-label={tc('pages.select', { name: displayName(c) })} /></td>
                    <th scope="row" style={{ fontWeight: 500, fontSize: 14 }}>
                      <Link href={`/contacts/${c.id}`} style={{ display: 'inline-flex', alignItems: 'center', gap: 10, color: 'inherit', textDecoration: 'none' }}>
                        <Avatar name={c.name || '#'} seed={c.id} />
                        <span dir="auto">{displayName(c)}</span>
                      </Link>
                    </th>
                    <td>{phoneCell(c)}</td>
                    <td>{tagCell(c)}</td>
                    <td><DateCell iso={c.createdAt} /></td>
                    <td>
                      <span className="ra" style={{ display: 'inline-flex', gap: 6 }}>
                        <RoundButton icon="forum" label={t('neon.openChat')} onClick={() => chat(c)} />
                        <RoundButton icon="edit" label={tc('actions.edit')} onClick={() => edit(c)} />
                        <RowMenu items={menu(c)} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableScroll>
        )}

        <BulkBar
          count={sel.ids.size}
          label={t('neon.selected')}
          onClear={() => { sel.clear(); setBulkConfirm(false); }}
          confirm={bulkConfirm ? (
            <BulkConfirm question={t('neon.deleteQ', { count: sel.ids.size })} yes={t('neon.delete')} busy={bulkBusy} onYes={deleteSelected} onNo={() => setBulkConfirm(false)} />
          ) : undefined}
          actions={[
            { icon: 'sell', label: t('neon.addTag'), onClick: () => setTagTargets(Array.from(sel.ids)) },
            { icon: 'campaign', label: t('neon.sendCampaign'), onClick: sendCampaign },
            ...(canExport ? [{ icon: 'download', label: t('neon.exportSel'), onClick: exportSelected }] : []),
            { icon: 'delete', label: t('neon.delete'), onClick: () => setBulkConfirm(true), danger: true },
          ]}
        />

        {total > 0 && (
          <Pager
            page={page}
            pageSize={pageSize}
            total={total}
            onPage={setPage}
            onPageSize={(s) => { setPageSize(s); setPage(1); }}
            noun={t('neon.noun')}
          />
        )}
      </Panel>

      {/* ── Add a tag to one contact or a selection ── */}
      <Modal open={tagTargets !== null} onClose={() => setTagTargets(null)} size="sm">
        <ModalHeader title={t('neon.pickTag')} description={t('neon.pickTagSub', { count: tagTargets?.length ?? 0 })} />
        <ModalBody>
          {allTags.length === 0 ? (
            <p className="text-[13px] text-ink-3">{t('neon.noTags')}</p>
          ) : (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {allTags.map((tag) => (
                <button
                  key={tag.id}
                  type="button"
                  disabled={tagBusy}
                  onClick={() => applyTag(tag.id)}
                  className="neo-pill"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 8, height: 34, padding: '0 14px', borderRadius: 999, border: '1px solid var(--line)', background: 'var(--card2)', color: 'var(--text)', font: 'inherit', fontSize: 12, cursor: 'pointer' }}
                >
                  <span style={{ width: 7, height: 7, borderRadius: '50%', background: tag.color }} />{tag.name}
                </button>
              ))}
            </div>
          )}
        </ModalBody>
        <ModalFooter>
          <Link href="/tags" className="btn btn-ghost">{t('neon.manageTags')}</Link>
          <button type="button" className="btn btn-secondary" onClick={() => setTagTargets(null)}>{tc('actions.cancel')}</button>
        </ModalFooter>
      </Modal>

      {/* ── Delete one contact ── */}
      <Modal open={confirmDelete !== null} onClose={() => setConfirmDelete(null)} size="sm">
        <ModalHeader title={t('deleteConfirm.title')} description={confirmDelete ? t('deleteConfirm.message', { name: displayName(confirmDelete) }) : undefined} tone="danger" />
        <ModalFooter>
          <button type="button" className="btn btn-secondary" onClick={() => setConfirmDelete(null)}>{t('deleteConfirm.cancel')}</button>
          <button type="button" className="btn btn-danger" onClick={() => confirmDelete && deleteOne(confirmDelete)}>{t('deleteConfirm.confirm')}</button>
        </ModalFooter>
      </Modal>

      {showForm && (
        <ContactForm
          contact={editingContact}
          onSave={handleSave}
          onCancel={() => { setShowForm(false); setEditingContact(null); }}
        />
      )}

      {showImport && <ImportWizard onClose={() => setShowImport(false)} onImported={fetchContacts} />}

      <ContactDrawer
        selectedContact={selectedContact}
        details={details}
        loadingDetails={loadingDetails}
        customFieldDefs={customFieldDefs}
        onClose={() => { setSelectedContact(null); setDetails(null); }}
        onEdit={(c) => edit(c as Contact)}
      />
    </PageFrame>
  );
}
