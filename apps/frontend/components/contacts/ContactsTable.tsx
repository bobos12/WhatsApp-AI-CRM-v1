'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Edit, MessageSquare, Phone, Trash2, Copy, ArrowUpDown, ArrowUp, ArrowDown, MoreHorizontal, Eye, CheckSquare, BriefcaseBusiness,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatPhone, telHref } from '../../lib/phone';
import { useOverlay, useOutsidePress, useTapShield } from '../../lib/overlay';
import { Copyable, useCopy } from '../ui/copy';
import { localeFor } from '../../lib/format';
import { cn } from '../../lib/utils';
import Avatar from '../ui/Avatar';
import { formatFieldValue, type CustomFieldDefinition, type CustomFieldValues } from '../../lib/custom-fields';

interface ContactTag {
  tag: { id: string; name: string; color: string };
}

interface Contact {
  id: string;
  phone: string;
  name: string | null;
  notes: string | null;
  createdAt: string;
  contactTags?: ContactTag[];
  customFields?: (CustomFieldValues & { avatarUrl?: string | null }) | null;
}

export type ContactSortKey = 'name' | 'phone' | 'createdAt';

interface ContactsTableProps {
  contacts: Contact[];
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleAll: () => void;
  sortKey: ContactSortKey | null;
  sortDir: 'asc' | 'desc';
  onSort: (key: ContactSortKey) => void;
  onEdit: (contact: Contact) => void;
  onDelete: (id: string) => void;
  onOpenDetails: (contact: Contact) => void;
  confirmDeleteId: string | null;
  onConfirmDelete: (id: string | null) => void;
  /** Every active custom field, rendered as its own column/row wherever a contact has a value. */
  customFieldDefs?: CustomFieldDefinition[];
}

function SortIcon({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return <ArrowUpDown className="h-3 w-3 opacity-40" />;
  return dir === 'asc'
    ? <ArrowUp className="h-3 w-3 text-brand" />
    : <ArrowDown className="h-3 w-3 text-brand" />;
}

/** A tag as a quiet chip — its colour is a dot, so a row of tags isn't a row of loud pills. */
export function TagChip({ name, color }: { name: string; color: string }) {
  return (
    <span className="inline-flex h-5 items-center gap-1.5 rounded-md bg-raised px-1.5 text-2xs font-medium text-ink-2 ring-1 ring-inset ring-line">
      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" />
      {name}
    </span>
  );
}

/**
 * Secondary row actions, one menu instead of five icons on every line.
 *
 * Rendered in a portal so no scrolling or clipped container can cut it off: a
 * bottom sheet on phones (thumb-reachable, like WhatsApp's own menus), and a
 * dropdown on larger screens that opens upward when there is no room below.
 */
function RowMenu({ contact, onOpenDetails, onEdit, onConfirmDelete }: {
  contact: Contact;
  onOpenDetails: (c: Contact) => void;
  onEdit: (c: Contact) => void;
  onConfirmDelete: (id: string | null) => void;
}) {
  const { t } = useTranslation('contacts');
  const { t: tChat } = useTranslation('chat');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; up: boolean } | null>(null);
  const [sheet, setSheet] = useState(false);
  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const router = useRouter();

  const toggle = () => {
    if (open) { setOpen(false); return; }
    const phone = window.matchMedia('(max-width: 767px)').matches;
    setSheet(phone);
    const r = btnRef.current?.getBoundingClientRect();
    if (r && !phone) {
      const W = 208; // w-52
      const up = window.innerHeight - r.bottom < 240;
      const rtl = document.documentElement.dir === 'rtl';
      setPos({ top: up ? r.top - 4 : r.bottom + 4, left: rtl ? r.left : r.right - W, up });
    }
    setOpen(true);
  };

  // Escape and (for the phone sheet) Back close it; so does any press outside.
  const detach = useOverlay(open, () => setOpen(false), { history: sheet, lockScroll: sheet });
  const shield = useTapShield(open && sheet);
  useOutsidePress(open && !sheet, [menuRef, btnRef], () => setOpen(false));
  useEffect(() => {
    if (!open || sheet) return;
    // A dropdown pinned to a row must not float away from it.
    const close = () => setOpen(false);
    window.addEventListener('resize', close);
    window.addEventListener('scroll', close, true);
    return () => {
      window.removeEventListener('resize', close);
      window.removeEventListener('scroll', close, true);
    };
  }, [open, sheet]);
  const { copy } = useCopy();

  const item = cn('menu-item', sheet && 'min-h-[48px] gap-3.5 rounded-[12px] text-[15px] text-ink');
  const icon = sheet ? 'h-5 w-5' : undefined;
  const run = (fn: () => void) => () => { setOpen(false); fn(); };
  // Leaving the page from the sheet: hand its history entry to the new page.
  const go = (href: string) => (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    const reuse = detach();
    setOpen(false);
    if (reuse) router.replace(href); else router.push(href);
  };

  const items = (
    <>
      <button type="button" className={item} onClick={run(() => onEdit(contact))}>
        <Edit className={icon} /> {t('edit', { defaultValue: 'Edit' })}
      </button>
      <button type="button" className={item} onClick={run(() => onOpenDetails(contact))}>
        <Eye className={icon} /> {t('tabs.overview')}
      </button>
      <button type="button" className={item} onClick={run(() => { void copy(contact.phone, t('table.phone')); })}>
        <Copy className={icon} /> {t('table.phone')}
      </button>
      <Link href={`/tasks?contactId=${encodeURIComponent(contact.id)}`} className={item} onClick={go(`/tasks?contactId=${encodeURIComponent(contact.id)}`)}>
        <CheckSquare className={icon} /> {tChat('details.createTask')}
      </Link>
      <Link href={`/deals?contactId=${encodeURIComponent(contact.id)}`} className={item} onClick={go(`/deals?contactId=${encodeURIComponent(contact.id)}`)}>
        <BriefcaseBusiness className={icon} /> {tChat('details.createDeal')}
      </Link>
      <div className="menu-sep" />
      <button
        type="button"
        className={cn(item, 'menu-item-danger')}
        onClick={run(() => onConfirmDelete(contact.id))}
      >
        <Trash2 className={icon} /> {t('deleteConfirm.title')}
      </button>
    </>
  );

  return (
    <>
      <button ref={btnRef} type="button" onClick={toggle} aria-expanded={open} aria-haspopup="menu" aria-label={t('table.actions')} className="btn btn-ghost btn-icon">
        <MoreHorizontal aria-hidden="true" />
      </button>
      {open && typeof document !== 'undefined' && createPortal(
        sheet ? (
          <div className="fixed inset-0 z-[70]" role="presentation" onClickCapture={shield}>
            <div className="scrim absolute inset-0 animate-fade-in" onClick={() => setOpen(false)} aria-hidden="true" />
            <div
              ref={menuRef}
              role="menu"
              className="lg lg-strong absolute inset-x-2 bottom-2 rounded-[26px] px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 animate-slide-up"
            >
              <div className="mx-auto mb-2 h-[5px] w-9 rounded-full bg-ink/15" aria-hidden="true" />
              <p dir="auto" className="truncate px-3 pb-2 text-sm font-semibold text-ink">{contact.name || formatPhone(contact.phone)}</p>
              {items}
            </div>
          </div>
        ) : pos && (
          <div
            ref={menuRef}
            role="menu"
            className="menu menu-enter fixed z-[70] w-56"
            style={{ left: pos.left, ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
          >
            {items}
          </div>
        ),
        document.body,
      )}
    </>
  );
}

export default function ContactsTable({
  contacts,
  selectedIds,
  onToggleSelect,
  onToggleAll,
  sortKey,
  sortDir,
  onSort,
  onEdit,
  onDelete,
  onOpenDetails,
  confirmDeleteId,
  onConfirmDelete,
  customFieldDefs = [],
}: ContactsTableProps) {
  const { t, i18n } = useTranslation('contacts');
  const router = useRouter();
  const locale = localeFor(i18n.language);
  const allSelected = contacts.length > 0 && contacts.every((c) => selectedIds.has(c.id));
  const someSelected = !allSelected && contacts.some((c) => selectedIds.has(c.id));
  const chat = (c: Contact) => router.push(`/conversations?phone=${encodeURIComponent(c.phone)}`);

  const SortTh = ({ k, label }: { k: ContactSortKey; label: string }) => (
    <th scope="col" aria-sort={sortKey === k ? (sortDir === 'asc' ? 'ascending' : 'descending') : 'none'} className="px-3 py-2.5">
      <button
        type="button"
        onClick={() => onSort(k)}
        className={cn('inline-flex select-none items-center gap-1.5 text-2xs font-medium transition-colors', sortKey === k ? 'text-ink' : 'text-ink-3 hover:text-ink')}
      >
        {label}
        <SortIcon active={sortKey === k} dir={sortDir} />
      </button>
    </th>
  );

  const deleteConfirm = (contact: Contact) => (
    <div className="flex items-center gap-1.5">
      <span className="text-xs font-medium text-red-600 dark:text-red-400">{t('deleteConfirm.title')}?</span>
      <button type="button" onClick={() => onDelete(contact.id)} className="btn btn-sm h-7 bg-red-600 px-2.5 text-white hover:bg-red-700">
        {t('yesDelete')}
      </button>
      <button type="button" onClick={() => onConfirmDelete(null)} className="btn btn-secondary btn-sm h-7 px-2.5">
        {t('deleteConfirm.cancel')}
      </button>
    </div>
  );

  return (
    <div className="border-t border-line">
      {/* ── Phone: a list, no horizontal scroll ── */}
      <ul className="divide-y divide-line md:hidden">
        {contacts.map((contact) => {
          const selected = selectedIds.has(contact.id);
          return (
            <li key={contact.id} className={cn('px-3 py-3', selected && 'bg-brand/[0.05]')}>
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={selected}
                  onChange={() => onToggleSelect(contact.id)}
                  aria-label={contact.name || contact.phone}
                  className="h-4 w-4 shrink-0 cursor-pointer rounded border-line-strong accent-brand"
                />
                <Link href={`/contacts/${contact.id}`} className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Avatar src={contact.customFields?.avatarUrl} name={contact.name || contact.phone} size={40} />
                  <div className="min-w-0">
                    <p dir={contact.name ? undefined : 'ltr'} className="truncate text-sm font-medium text-ink">
                      {contact.name || <>{'‎'}{formatPhone(contact.phone)}</>}
                    </p>
                    <p dir="ltr" className="truncate text-start text-xs tabular-nums text-ink-3">{'‎'}{formatPhone(contact.phone)}</p>
                  </div>
                </Link>
                {confirmDeleteId !== contact.id && (
                  <>
                    <a href={telHref(contact.phone)} className="btn btn-ghost btn-icon text-brand" aria-label={t('call', { defaultValue: 'Call' })} title={t('call', { defaultValue: 'Call' })}>
                      <Phone aria-hidden="true" />
                    </a>
                    <button type="button" onClick={() => chat(contact)} className="btn btn-ghost btn-icon" aria-label={t('common:a11y.chat')}>
                      <MessageSquare aria-hidden="true" />
                    </button>
                    <RowMenu contact={contact} onOpenDetails={onOpenDetails} onEdit={onEdit} onConfirmDelete={onConfirmDelete} />
                  </>
                )}
              </div>
              {(contact.contactTags ?? []).length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1 ps-[3.25rem]">
                  {(contact.contactTags ?? []).map(({ tag }) => <TagChip key={tag.id} name={tag.name} color={tag.color} />)}
                </div>
              )}
              {confirmDeleteId === contact.id && <div className="mt-2 ps-[3.25rem]">{deleteConfirm(contact)}</div>}
            </li>
          );
        })}
      </ul>

      {/* ── Desktop table ── */}
      <div className="hidden overflow-x-auto md:block">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="border-b border-line">
              <th scope="col" className="w-10 ps-4">
                <span className="sr-only">{t('common:a11y.select')}</span>
                <input
                  type="checkbox"
                  checked={allSelected}
                  ref={(el) => { if (el) el.indeterminate = someSelected; }}
                  onChange={onToggleAll}
                  className="h-4 w-4 cursor-pointer rounded border-line-strong accent-brand"
                />
              </th>
              <SortTh k="name" label={t('table.name')} />
              <SortTh k="phone" label={t('table.phone')} />
              <th className="px-3 py-2.5 text-2xs font-medium text-ink-3">{t('table.tags')}</th>
              <th className="px-3 py-2.5 text-2xs font-medium text-ink-3">{t('form.notes')}</th>
              {customFieldDefs.map((definition) => (
                <th key={definition.id} className="whitespace-nowrap px-3 py-2.5 text-2xs font-medium text-ink-3">{definition.label}</th>
              ))}
              <SortTh k="createdAt" label={t('table.createdAt')} />
              <th className="w-px px-3 py-2.5"><span className="sr-only">{t('table.actions')}</span></th>
            </tr>
          </thead>
          <tbody className="stagger divide-y divide-line">
            {contacts.map((contact) => {
              const selected = selectedIds.has(contact.id);
              return (
                <tr key={contact.id} className={cn('group transition-colors hover:bg-raised/60', selected && 'bg-brand/[0.05]')}>
                  <td className="w-10 ps-4">
                    <input
                      type="checkbox"
                      checked={selected}
                      onChange={() => onToggleSelect(contact.id)}
                      aria-label={contact.name || contact.phone}
                      className="h-4 w-4 cursor-pointer rounded border-line-strong accent-brand"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <Link href={`/contacts/${contact.id}`} className="inline-flex items-center gap-2.5 font-medium text-ink hover:text-brand">
                      <Avatar src={contact.customFields?.avatarUrl} name={contact.name || contact.phone} size={30} />
                      <span dir={contact.name ? undefined : 'ltr'}>{contact.name || <>{'‎'}{formatPhone(contact.phone)}</>}</span>
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-ink-2">
                    <span className="inline-flex items-center gap-1.5">
                      <a
                        href={telHref(contact.phone)}
                        className="flex h-7 w-7 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-brand/10 hover:text-brand"
                        aria-label={t('call', { defaultValue: 'Call' })}
                        title={t('call', { defaultValue: 'Call' })}
                      >
                        <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                      </a>
                      <Copyable value={contact.phone} label={t('table.phone')} mono>{'‎'}{formatPhone(contact.phone)}</Copyable>
                    </span>
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {(contact.contactTags ?? []).length > 0
                        ? (contact.contactTags ?? []).map(({ tag }) => <TagChip key={tag.id} name={tag.name} color={tag.color} />)
                        : <span className="text-ink-4">—</span>}
                    </div>
                  </td>
                  <td className="max-w-[16rem] truncate px-3 py-2 text-ink-3">{contact.notes || <span className="text-ink-4">—</span>}</td>
                  {customFieldDefs.map((definition) => (
                    <td key={definition.id} className="max-w-xs truncate px-3 py-2 text-ink-3">
                      {formatFieldValue(definition, contact.customFields?.[definition.key])}
                    </td>
                  ))}
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-ink-3">
                    {new Date(contact.createdAt).toLocaleDateString(locale, { day: 'numeric', month: 'short', year: 'numeric' })}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {confirmDeleteId === contact.id ? deleteConfirm(contact) : (
                      <div className="flex items-center justify-end gap-0.5 transition-opacity [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 group-focus-within:opacity-100">
                        <button type="button" onClick={() => chat(contact)} className="btn btn-ghost btn-icon btn-sm" title={t('common:a11y.chat')} aria-label={t('common:a11y.chat')}>
                          <MessageSquare aria-hidden="true" />
                        </button>
                        <button type="button" onClick={() => onEdit(contact)} className="btn btn-ghost btn-icon btn-sm" title={t('edit', { defaultValue: 'Edit' })} aria-label={t('edit', { defaultValue: 'Edit' })}>
                          <Edit aria-hidden="true" />
                        </button>
                        <RowMenu contact={contact} onOpenDetails={onOpenDetails} onEdit={onEdit} onConfirmDelete={onConfirmDelete} />
                      </div>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
