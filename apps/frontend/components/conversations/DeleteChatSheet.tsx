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
}

/** Deleting chats is a manager's call: it removes the history for the whole team. */
export function useCanDeleteChats(): boolean {
  const { data: session } = useSession();
  return isManager((session?.user as { role?: string } | undefined)?.role);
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
  /** Called once the chat is gone from the list (e.g. close it if it was open). */
  onDeleted?: (conversationId: string) => void;
}) {
  const { t } = useTranslation(['chat', 'common']);
  const toast = useToast();
  const [alsoContact, setAlsoContact] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => { if (target) { setAlsoContact(false); setBusy(false); } }, [target]);

  const confirm = useCallback(async () => {
    if (!target || busy) return;
    setBusy(true);
    const store = useMessagingStore.getState();
    const snapshot = store.conversations.get(target.conversationId);
    try { navigator.vibrate?.(10); } catch { /* unsupported */ }
    // Optimistic: gone from the list at once.
    store.removeConversation(target.conversationId);
    onDeleted?.(target.conversationId);
    onClose();
    try {
      await api.delete(`/api/conversations/${target.conversationId}${alsoContact ? '?contact=true' : ''}`);
      toast.success(alsoContact ? t('list.deletedWithContact') : t('list.deleted'));
    } catch (err) {
      if (snapshot) {
        const s = useMessagingStore.getState();
        const list = [...s.conversations.values(), snapshot];
        s.seedConversations(list as never);
      }
      toast.error(err instanceof Error && err.message ? err.message : t('list.deleteFailed'));
    }
  }, [target, busy, alsoContact, onClose, onDeleted, toast, t]);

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
          className="w-full overflow-hidden rounded-t-[22px] bg-surface pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-pop sm:w-[400px] sm:rounded-2xl sm:pb-0"
        >
          <div className="mx-auto mt-2 h-1 w-9 rounded-full bg-line-strong sm:hidden" aria-hidden="true" />
          <div className="flex flex-col items-center px-6 pb-2 pt-5 text-center">
            <Avatar src={target.avatarUrl ?? undefined} name={target.name} contactId={target.contactId ?? undefined} size={56} silhouette />
            <h2 id="delete-chat-title" className="mt-3 text-[17px] font-semibold text-ink">
              {t('list.deleteTitle')}
            </h2>
            <p className="mt-0.5 text-[14px] font-medium text-ink-2">
              {target.name.startsWith('+') ? <span dir="ltr">{target.name}</span> : <bdi>{target.name}</bdi>}
            </p>
            <p className="mt-2 text-[13px] leading-5 text-ink-3">{t('list.deleteBody')}</p>
          </div>

          {target.contactId && (
            <label className="mx-4 mt-2 flex cursor-pointer items-start gap-3 rounded-xl bg-raised px-3.5 py-3 text-start">
              <input
                type="checkbox"
                checked={alsoContact}
                onChange={(e) => setAlsoContact(e.target.checked)}
                className="mt-0.5 h-5 w-5 shrink-0 cursor-pointer rounded accent-red-600"
              />
              <span className="min-w-0">
                <span className="block text-[14px] font-medium text-ink">{t('list.deleteAlsoContact')}</span>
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
              {alsoContact ? t('list.deleteChatAndContact') : t('list.delete')}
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
