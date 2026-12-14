'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslation } from 'react-i18next';
import { BriefcaseBusiness, CheckSquare, MessageSquare, Pencil, SlidersHorizontal, UserCheck } from 'lucide-react';
import ContactTagSelector from './ContactTagSelector';
import ContactTimeline from './ContactTimeline';
import { Modal, ModalHeader, ModalBody } from '../ui/modal';
import { Copyable } from '../ui/copy';
import { Segmented } from '../ui/segmented';
import { formatFieldValue, type CustomFieldDefinition, type CustomFieldValues } from '../../lib/custom-fields';

export interface DrawerContact {
  id: string;
  phone: string;
  name: string | null;
  email?: string | null;
  company?: string | null;
  notes: string | null;
  customFields?: (CustomFieldValues & { avatarUrl?: string | null }) | null;
}

export interface ContactDetails {
  contact: DrawerContact;
  deals: Array<{ id: string; title: string; stage: string; value: number }>;
  tasks: Array<{ id: string; title: string; status: string; dueDate: string | null }>;
  conversations: Array<{ id: string; status: string; lastMessage: string | null; lastMessageAt: string | null }>;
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

/** The contact drawer: quick actions, profile, deals, tasks, conversations, timeline and tags. */
export default function ContactDrawer({ selectedContact, details, loadingDetails, customFieldDefs, onClose, onEdit }: {
  selectedContact: DrawerContact | null;
  details: ContactDetails | null;
  loadingDetails: boolean;
  customFieldDefs: CustomFieldDefinition[];
  onClose: () => void;
  onEdit: (c: DrawerContact) => void;
}) {
  const router = useRouter();
  const { t } = useTranslation('contacts');
  const { t: tc } = useTranslation('common');
  const [detailTab, setDetailTab] = useState<'overview' | 'timeline' | 'tags'>('overview');
  const closeDetails = onClose;
  const TAB_LABELS: Record<'overview' | 'timeline' | 'tags', string> = {
    overview: t('tabs.overview'),
    timeline: t('tabs.timeline'),
    tags: t('tabs.tags'),
  };
  return (
    <>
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
                onClick={() => { const c = selectedContact; closeDetails(); onEdit(c); }}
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
    </>
  );
}
