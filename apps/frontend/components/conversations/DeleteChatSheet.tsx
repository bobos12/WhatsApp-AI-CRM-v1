'use client';

import { useCallback, useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Trash2, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSession } from 'next-auth/react';
import { Modal } from '../ui/modal';
import Avatar from '../ui/Avatar';
import { api } from '../../lib/api';
import { isManager } from '../../lib/roles';
import { useToast } from '../../hooks/useToast';
import { useMessagingStore } from '../../stores/messaging-store';

export interface DeleteChatTarget {
  conversationId: string;
  name: string;
  avatarUrl?: string | null;
  contactId?: string | null;
  /** Multi-select: every chat to delete (conversationId is then the first). */
  conversationIds?: string[];
}

/** Managers and sales (AGENT) may delete chats, matching the server's rule. */
export function useCanDeleteChats(): boolean {
  const { data: session } = useSession();
  const role = (session?.user as { role?: string } | undefined)?.role;
  return isManager(role) || role === 'AGENT';
}

/**
 * "Delete this chat?" — a bottom sheet on phones (thumb-reachable, like
 * WhatsApp's own), a small dialog on desktop. The chat leaves the list the
 * moment it is confirmed; if the server refuses, it comes back.
 */
export default function DeleteChatSheet({
  target,
  onClose,
  onDeleted,
}: {
  target: DeleteChatTarget | null;
  onClose: () => void;
  /** Called for each chat once it is gone from the list (e.g. close it if it was open). */
  onDeleted?: (conversationId: string) => void;
}) {
  const { t } = useTranslation(['chat', 'common']);
  const toast = useToast();
  const [alsoContact, setAlsoContact] = useState(false);
  const [busy, setBusy] = useState(false);
  // On a phone it is a sheet: drag it down to dismiss, as every sheet does.
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const apply = () => setIsPhone(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  useEffect(() => { if (target) { setAlsoContact(false); setBusy(false); } }, [target]);

  const ids = target ? (target.conversationIds?.length ? target.conversationIds : [target.conversationId]) : [];
  const many = ids.length > 1;

  const confirm = useCallback(async () => {
    if (!target || busy) return;
    setBusy(true);
    const store = useMessagingStore.getState();
    const snapshots = ids.map((id) => store.conversations.get(id)).filter(Boolean);
    try { navigator.vibrate?.(10); } catch { /* unsupported */ }
    // Optimistic: gone from the list at once.
    for (const id of ids) { store.removeConversation(id); onDeleted?.(id); }
    onClose();
    try {
      if (many) {
        await api.post('/api/conversations/bulk-delete', { ids, contacts: alsoContact });
        toast.success(alsoContact ? t('list.deletedManyWithContacts', { count: ids.length }) : t('list.deletedMany', { count: ids.length }));
      } else {
        await api.delete(`/api/conversations/${ids[0]}${alsoContact ? '?contact=true' : ''}`);
        toast.success(alsoContact ? t('list.deletedWithContact') : t('list.deleted'));
      }
    } catch (err) {
      if (snapshots.length) {
        const s = useMessagingStore.getState();
        s.seedConversations([...s.conversations.values(), ...snapshots] as never);
      }
      toast.error(err instanceof Error && err.message ? err.message : t('list.deleteFailed'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, busy, alsoContact, onClose, onDeleted, toast, t, many, ids.join(',')]);

  return (
    <Modal
      open={!!target}
      onClose={onClose}
      aria-labelledby="delete-chat-title"
      overlayClassName="items-end bg-black/50 p-0 pb-0 pt-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      className="w-full sm:w-auto"
    >
      {target && (
        <motion.div
          initial={{ y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 520, damping: 42 }}
          drag={isPhone ? 'y' : false}
          dragConstraints={{ top: 0, bottom: 0 }}
          dragElastic={{ top: 0.05, bottom: 0.6 }}
          dragSnapToOrigin
          onDragEnd={(_, info) => { if (info.offset.y > 90 || info.velocity.y > 600) onClose(); }}
          className="w-full touch-none overflow-hidden sm:touch-auto rounded-t-[22px] bg-surface pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-pop sm:w-[400px] sm:rounded-2xl sm:pb-0"
        >
          <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-line-strong sm:hidden" aria-hidden="true" />
          <div className="flex flex-col items-center px-6 pb-2 pt-5 text-center">
            {many ? (
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-red-500/10 text-red-600 dark:text-red-400">
                <Trash2 className="h-6 w-6" aria-hidden="true" />
              </span>
            ) : (
              <Avatar src={target.avatarUrl ?? undefined} name={target.name} contactId={target.contactId ?? undefined} size={56} silhouette />
            )}
            <h2 id="delete-chat-title" className="mt-3 text-[17px] font-semibold text-ink">
              {many ? t('list.deleteManyTitle', { count: ids.length }) : t('list.deleteTitle')}
            </h2>
            {!many && (
              <p className="mt-0.5 text-[14px] font-medium text-ink-2">
                {target.name.startsWith('+') ? <span dir="ltr">{target.name}</span> : <bdi>{target.name}</bdi>}
              </p>
            )}
            <p className="mt-2 text-[13px] leading-5 text-ink-3">{many ? t('list.deleteManyBody') : t('list.deleteBody')}</p>
          </div>

          {(many || target.contactId) && (
            <label className="mx-4 mt-2 flex cursor-pointer items-start gap-3 rounded-xl bg-raised px-3.5 py-3 text-start">
              <input
                type="checkbox"
                checked={alsoContact}
                onChange={(e) => setAlsoContact(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded accent-red-600"
              />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium text-ink">{many ? t('list.deleteAlsoContacts') : t('list.deleteAlsoContact')}</span>
                <span className="mt-0.5 block text-[12px] leading-4 text-ink-3">{t('list.deleteAlsoContactHint')}</span>
              </span>
            </label>
          )}

          <div className="mt-4 flex flex-col gap-2 px-4 pb-2 sm:flex-row-reverse sm:border-t sm:border-line sm:py-3">
            <button
              type="button"
              onClick={confirm}
              disabled={busy}
              className="press flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-red-600 text-[15px] font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-70 sm:h-10 sm:w-auto sm:flex-1"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
              {many
                ? (alsoContact ? t('list.deleteManyAndContacts', { count: ids.length }) : t('list.deleteMany', { count: ids.length }))
                : (alsoContact ? t('list.deleteChatAndContact') : t('list.delete'))}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="press flex h-12 w-full items-center justify-center rounded-xl bg-raised text-[15px] font-semibold text-ink transition-colors hover:bg-line sm:h-10 sm:w-auto sm:flex-1"
            >
              {t('common:actions.cancel')}
            </button>
          </div>
        </motion.div>
      )}
    </Modal>
  );
}
