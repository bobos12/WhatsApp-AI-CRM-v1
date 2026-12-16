'use client';

import { useState, useEffect, useCallback, useRef, forwardRef, useImperativeHandle, startTransition } from 'react';
import {
  Bot, Pin, PinOff, Clock, BellOff, Bookmark, X as XIcon, MoreHorizontal, ChevronDown, Inbox, SearchX, Trash2, Phone, CheckCheck, Loader2, Check, ListChecks,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { useSession } from 'next-auth/react';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api';
import { cn } from '../../lib/utils';
import { needsBotReview } from '../../lib/bot-review';
import { formatPhone } from '../../lib/phone';
import { formatListTime, localeFor } from '../../lib/format';
import { useSocket } from '../../hooks/useSocket';
import { useTags } from '../../hooks/useTags';
import { useMessagingStore, type ConversationSummary } from '../../stores/messaging-store';
import { useToast } from '../../hooks/useToast';
import Avatar from '../ui/Avatar';
import { SearchField, EmptyState } from '../ui/page';
import { ConversationListSkeleton } from '../ui/Skeleton';
import { telHref } from '../../lib/phone';
import SwipeRow from './SwipeRow';
import DeleteChatSheet, { useCanDeleteChats, type DeleteChatTarget } from './DeleteChatSheet';
import { useChatOpen } from '../../stores/chat-open-store';

type InboxView = 'all' | 'mine' | 'unassigned';
type Chip = InboxView | 'unread';

const STATUS_OPTIONS = ['', 'OPEN', 'RESOLVED'];

interface ConversationListProps {
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** A chat left the list (deleted here or by a teammate). */
  onRemoved?: (id: string) => void;
}

export interface ConversationListHandle {
  refetch: () => void;
}

/** Click-outside + Escape for a small popover. */
function useDismiss(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key); };
  }, [open, onClose]);
  return ref;
}

/** Sent / delivered / read ticks ahead of the last-message preview. */
function ListTick({ status }: { status?: string }) {
  const { t } = useTranslation('chat');
  if (!status || status === 'RECEIVED' || status === 'PROCESSED') return null;
  if (status === 'FAILED') return <span className="me-1 text-red-500" aria-label={t('message.failed')}>!</span>;
  const double = status === 'DELIVERED' || status === 'READ';
  return (
    <svg viewBox={double ? '0 0 20 11' : '0 0 16 11'} className={cn('me-1 inline-block h-[11px] w-auto align-[-1px]', status === 'READ' ? 'text-[rgb(var(--wa-tick))]' : 'text-ink-3')} fill="currentColor" aria-hidden="true">
      {double && <path d="M15.071.653a.75.75 0 0 1 .025 1.06L9.196 8.1 7.12 6.079a.75.75 0 1 0-1.06 1.072L8.67 9.76a.75.75 0 0 0 1.072-.012l6.389-6.889a.75.75 0 0 0-1.061-1.206z" />}
      <path d="M11.071.653a.75.75 0 0 1 .025 1.06L5.196 8.1 3.12 6.079a.75.75 0 1 0-1.06 1.072L4.67 9.76a.75.75 0 0 0 1.072-.012l6.389-6.889a.75.75 0 0 0-1.061-1.206z" />
    </svg>
  );
}

/**
 * The chat list, shaped like WhatsApp's because that is the list everyone
 * already knows: avatar, name, time, last message, unread count. CRM context
 * (stage, owner, status) sits on a quiet third line only when it exists, and
 * filtering collapses into chips plus one popover — it used to be four stacked
 * rows of pills above the first conversation.
 */
const ConversationList = forwardRef<ConversationListHandle, ConversationListProps>(
  ({ selectedId, onSelect, onRemoved }, ref) => {
    const { t, i18n } = useTranslation(['chat', 'common']);
    const rtl = i18n.language?.startsWith('ar') ?? false;
    const canDelete = useCanDeleteChats();
    const [swipeOpen, setSwipeOpen] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<DeleteChatTarget | null>(null);
    const locale = localeFor(i18n.language);
    const { data: session } = useSession();

    const SNOOZE_OPTIONS = [
      { label: t('snooze.30min'), minutes: 30 },
      { label: t('snooze.1hr'), minutes: 60 },
      { label: t('snooze.3hrs'), minutes: 180 },
      { label: t('snooze.tomorrowMorning'), minutes: null, tomorrowMorning: true },
    ];

    const [search, setSearch] = useState('');
    // Skeleton only on a true first load; the shared store already holds the
    // list when the inbox is reopened, so that shows immediately instead.
    const [loading, setLoading] = useState(() => useMessagingStore.getState().conversationOrder.length === 0);
    const [activeView, setActiveView] = useState<InboxView>('all');
    const [unreadOnly, setUnreadOnly] = useState(false);
    const [statusFilter, setStatusFilter] = useState('');
    const [tagFilter, setTagFilter] = useState('');   // tag id, '' = all
    const toast = useToast();
    const [rowMenu, setRowMenu] = useState<string | null>(null); // conversationId
    const [filtersOpen, setFiltersOpen] = useState(false);
    const allTags = useTags();

    // ── Zustand store ─────────────────────────────────────────────────────────
    const storeConversations = useMessagingStore(s => s.conversations);
    const storeOrder = useMessagingStore(s => s.conversationOrder);
    const seedConversations = useMessagingStore(s => s.seedConversations);
    const patchConversation = useMessagingStore(s => s.patchConversation);
    const removeConversation = useMessagingStore(s => s.removeConversation);
    const clearAllUnread = useMessagingStore(s => s.clearAllUnread);
    const [readingAll, setReadingAll] = useState(false);

    // ── Multi-select (WhatsApp's "Select chats") ────────────────────────────
    const [selecting, setSelecting] = useState(false);
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [bulkBusy, setBulkBusy] = useState(false);
    const [snoozeOpen, setSnoozeOpen] = useState(false);
    const setNavSelecting = useChatOpen((s) => s.setSelecting);
    useEffect(() => { setNavSelecting(selecting); }, [selecting, setNavSelecting]);
    useEffect(() => () => setNavSelecting(false), [setNavSelecting]);
    // Chats that vanished (deleted elsewhere) drop out of the selection.
    const selectedIds = [...picked].filter((id) => storeConversations.has(id));
    // Selection is a step the phone's Back gesture undoes, as on WhatsApp: it
    // owns a history entry, so Back leaves selection instead of the inbox.
    const selectEntryRef = useRef(false);
    const startSelecting = (first?: string) => {
      setRowMenu(null); setFiltersOpen(false); setSwipeOpen(null); setSnoozeOpen(false);
      setPicked(new Set(first ? [first] : []));
      setSelecting(true);
      if (!selectEntryRef.current) {
        selectEntryRef.current = true;
        window.history.pushState(window.history.state, '', window.location.href);
      }
      try { navigator.vibrate?.(12); } catch { /* unsupported */ }
    };
    const stopSelecting = useCallback(() => {
      setSelecting(false); setPicked(new Set()); setSnoozeOpen(false);
      if (selectEntryRef.current) { selectEntryRef.current = false; window.history.back(); }
    }, []);
    useEffect(() => {
      const onPop = () => {
        if (!selectEntryRef.current) return;
        selectEntryRef.current = false;
        setSelecting(false); setPicked(new Set()); setSnoozeOpen(false);
      };
      window.addEventListener('popstate', onPop);
      return () => window.removeEventListener('popstate', onPop);
    }, []);
    const pickedConvs = selectedIds.map((id) => storeConversations.get(id)).filter((c): c is ConversationSummary => !!c);
    const allPinned = pickedConvs.length > 0 && pickedConvs.every((c) => c.isPinned);
    const allSnoozed = pickedConvs.length > 0 && pickedConvs.every((c) => !!c.snoozedUntil);

    async function pinSelected() {
      const isPinned = !allPinned;
      setBulkBusy(true);
      try {
        await Promise.all(pickedConvs.map(async (c) => {
          if (!!c.isPinned === isPinned) return;
          await api.put(`/api/conversations/${c.id}/pin`, { isPinned });
          patchConversation(c.id, { isPinned });
        }));
        stopSelecting();
      } catch { void fetchRef.current(); }
      finally { setBulkBusy(false); }
    }

    async function snoozeSelected(option: typeof SNOOZE_OPTIONS[0] | null) {
      setSnoozeOpen(false);
      setBulkBusy(true);
      const snoozedUntil = option ? snoozeTime(option) : null;
      try {
        await Promise.all(pickedConvs.map(async (c) => {
          await api.put(`/api/conversations/${c.id}/snooze`, { snoozedUntil });
          patchConversation(c.id, { snoozedUntil, status: snoozedUntil ? 'ON_HOLD' : 'OPEN' });
        }));
        stopSelecting();
      } catch { void fetchRef.current(); }
      finally { setBulkBusy(false); }
    }
    const togglePick = (id: string) => setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    useEffect(() => {
      if (!selecting) return;
      const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') stopSelecting(); };
      document.addEventListener('keydown', onKey);
      return () => document.removeEventListener('keydown', onKey);
    }, [selecting, stopSelecting]);

    async function readSelected() {
      if (selectedIds.length === 0) return;
      setBulkBusy(true);
      for (const id of selectedIds) patchConversation(id, { unreadCount: 0 });
      try { await api.put('/api/conversations/bulk-read', { ids: selectedIds }); stopSelecting(); }
      catch { void fetchRef.current(); }
      finally { setBulkBusy(false); }
    }

    function deleteSelected() {
      if (selectedIds.length === 0) return;
      if (selectedIds.length === 1) {
        const conv = storeConversations.get(selectedIds[0]);
        if (conv) askDelete(conv);
        return;
      }
      setDeleteTarget({ conversationId: selectedIds[0], conversationIds: selectedIds, name: '' });
    }
    const anyUnread = storeOrder.some((id) => (storeConversations.get(id)?.unreadCount ?? 0) > 0);

    async function markAllRead() {
      setReadingAll(true);
      clearAllUnread();
      try {
        await api.put('/api/conversations/read-all', {});
        setFiltersOpen(false);
      } catch {
        void fetchRef.current();
      } finally {
        setReadingAll(false);
      }
    }
    const typingStore = useMessagingStore(s => s.typing);
    const typingStart = useMessagingStore(s => s.typingStart);
    const typingStop = useMessagingStore(s => s.typingStop);

    // ── Saved views (localStorage) ────────────────────────────────────────────
    interface SavedView { id: string; name: string; view: InboxView; status: string }
    const [savedViews, setSavedViews] = useState<SavedView[]>([]);
    const [newViewName, setNewViewName] = useState('');

    useEffect(() => {
      try {
        const stored = JSON.parse(localStorage.getItem('inbox_saved_views') || '[]');
        setSavedViews(stored);
      } catch {}
    }, []);

    function persistViews(views: SavedView[]) {
      setSavedViews(views);
      localStorage.setItem('inbox_saved_views', JSON.stringify(views));
    }
    function addSavedView() {
      const name = newViewName.trim();
      if (!name) return;
      persistViews([...savedViews, { id: Date.now().toString(), name, view: activeView, status: statusFilter }]);
      setNewViewName('');
    }
    function removeSavedView(id: string) {
      persistViews(savedViews.filter((v) => v.id !== id));
    }
    function applySavedView(v: SavedView) {
      setActiveView(v.view);
      setStatusFilter(v.status);
      setUnreadOnly(false);
      setFiltersOpen(false);
    }

    // ── Fetch ────────────────────────────────────────────────────────────────
    const fetchConversations = useCallback(async () => {
      try {
        const params = new URLSearchParams();
        if (search) params.append('search', search);
        if (statusFilter) params.append('status', statusFilter);
        params.append('view', activeView);
        const data = await api.get(`/api/conversations?${params}`);
        const list = Array.isArray(data) ? data : [];
        seedConversations(list);
      } catch {
        // Keep what's on screen: a dropped request on a weak connection used to
        // wipe the whole inbox.
      } finally {
        setLoading(false);
      }
    }, [search, activeView, statusFilter, seedConversations]);

    useEffect(() => { fetchConversations(); }, [fetchConversations]);
    useImperativeHandle(ref, () => ({ refetch: fetchConversations }), [fetchConversations]);

    // Global event: allow other components to request a refetch (e.g. after sending a message)
    useEffect(() => {
      const handler = () => { fetchConversations(); };
      window.addEventListener('conversations:refetch', handler);
      return () => window.removeEventListener('conversations:refetch', handler);
    }, [fetchConversations]);

    // Lightweight in-place updates from other components (optimistic sends)
    useEffect(() => {
      const handler = (e: Event) => {
        try {
          const detail = (e as CustomEvent)?.detail;
          const cid = detail?.conversationId;
          const msg = detail?.message;
          if (!cid || !msg) return;
          const existing = useMessagingStore.getState().conversations.get(cid);
          if (!existing) return;
          const isInbound = !msg.fromMe;
          patchConversation(cid, {
            lastMessage: msg.body ?? existing.lastMessage,
            lastMessageAt: msg.timestamp ?? existing.lastMessageAt,
            unreadCount: isInbound ? ((existing.unreadCount ?? 0) + 1) : (existing.unreadCount ?? 0),
          });
        } catch {}
      };
      window.addEventListener('conversation:message', handler as EventListener);
      return () => window.removeEventListener('conversation:message', handler as EventListener);
    }, [patchConversation]);

    // A message for a chat not in the list needs a full reload. A broadcast sends
    // one per recipient, so reloads are capped at one per 5 s — reloading per
    // message was what spent the database's monthly egress.
    const fetchRef = useRef(fetchConversations);
    fetchRef.current = fetchConversations;
    const unknownCooldownRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const unknownPendingRef = useRef(false);
    useEffect(() => () => { if (unknownCooldownRef.current) clearTimeout(unknownCooldownRef.current); }, []);
    const refetchForUnknown = useCallback(() => {
      // First one reloads at once; any more during the cooldown share one trailing reload.
      if (unknownCooldownRef.current) { unknownPendingRef.current = true; return; }
      void fetchRef.current();
      const cool = () => {
        unknownCooldownRef.current = setTimeout(() => {
          unknownCooldownRef.current = null;
          if (!unknownPendingRef.current) return;
          unknownPendingRef.current = false;
          void fetchRef.current();
          cool();
        }, 5000);
      };
      cool();
    }, []);

    // ── Socket: new message (legacy) → patch store ───────────────────────────
    useSocket('message:new', useCallback((data: any) => {
      const cid = data.conversationId;
      if (!cid) return;
      const existing = useMessagingStore.getState().conversations.get(cid);
      if (!existing) { refetchForUnknown(); return; }
      const isInbound = data.message?.direction === 'INBOUND';
      patchConversation(cid, {
        lastMessage: data.message?.body ?? existing.lastMessage,
        lastMessageAt: data.message?.timestamp ?? existing.lastMessageAt,
        unreadCount: isInbound ? ((existing.unreadCount ?? 0) + 1) : (existing.unreadCount ?? 0),
      });
    }, [refetchForUnknown, patchConversation]));

    // ── Socket: conversation updated (legacy) → patch store ──────────────────
    useSocket('conversation:updated', useCallback((data: any) => {
      const cid = data.conversationId;
      if (!cid) return;
      const patch: Partial<ConversationSummary> = {};
      if (data.status !== undefined) patch.status = data.status;
      if (data.assignedTo !== undefined) patch.assignedTo = data.assignedTo;
      if (data.assignedTeamId !== undefined) patch.assignedTeamId = data.assignedTeamId;
      if (data.pipeline !== undefined) patch.pipeline = data.pipeline;
      if (data.unreadCount !== undefined) patch.unreadCount = data.unreadCount;
      if (data.lastMessagePreview !== undefined) patch.lastMessage = data.lastMessagePreview;
      if (data.lastMessage !== undefined) patch.lastMessage = data.lastMessage;
      if (data.lastMessageAt !== undefined) patch.lastMessageAt = data.lastMessageAt;
      if (data.isPinned !== undefined) patch.isPinned = data.isPinned;
      if (data.snoozedUntil !== undefined) patch.snoozedUntil = data.snoozedUntil;
      if (data.botReplyCount !== undefined) patch.botReplyCount = data.botReplyCount;
      if (data.lastHumanReplyAt !== undefined) patch.lastHumanReplyAt = data.lastHumanReplyAt;
      if (data.botReviewedAt !== undefined) patch.botReviewedAt = data.botReviewedAt;
      patchConversation(cid, patch);
    }, [patchConversation]));

    // ── Socket: a teammate deleted a chat → drop it here too ─────────────────
    useSocket('conversation:deleted', useCallback((data: { conversationId?: string }) => {
      if (!data?.conversationId) return;
      removeConversation(data.conversationId);
      onRemoved?.(data.conversationId);
    }, [removeConversation, onRemoved]));

    // ── Socket: someone marked every chat read ──────────────────────────────
    useSocket('conversations:read-all', useCallback(() => { clearAllUnread(); }, [clearAllUnread]));

    // ── Socket: typing indicators → store ───────────────────────────────────
    useSocket('typing:start', useCallback((data: { conversationId: string; userId: string }) => {
      typingStart(data.conversationId, data.userId);
    }, [typingStart]));

    useSocket('typing:stop', useCallback((data: { conversationId: string; userId: string }) => {
      typingStop(data.conversationId, data.userId);
    }, [typingStop]));

    // ── Actions ───────────────────────────────────────────────────────────────
    function askDelete(conv: ConversationSummary) {
      setRowMenu(null);
      const contact = (conv as any).contact ?? {};
      setDeleteTarget({
        conversationId: conv.id,
        name: contact.name || formatPhone(contact.phone || ''),
        avatarUrl: contact.customFields?.avatarUrl ?? null,
        contactId: contact.id ?? null,
      });
    }

    async function markReviewed(conv: ConversationSummary) {
      setRowMenu(null);
      try {
        patchConversation(conv.id, await api.put(`/api/conversations/${conv.id}/bot/reviewed`, {}));
      } catch {
        toast.error(t('list.reviewError'));
      }
    }

    async function togglePin(conv: ConversationSummary) {
      setRowMenu(null);
      setSwipeOpen(null);
      try {
        await api.put(`/api/conversations/${conv.id}/pin`, { isPinned: !conv.isPinned });
        patchConversation(conv.id, { isPinned: !conv.isPinned });
      } catch { /* ignore */ }
    }

    function snoozeTime(option: typeof SNOOZE_OPTIONS[0]): string {
      if (option.tomorrowMorning) {
        const d = new Date();
        d.setDate(d.getDate() + 1);
        d.setHours(9, 0, 0, 0);
        return d.toISOString();
      }
      return new Date(Date.now() + option.minutes! * 60_000).toISOString();
    }

    async function snooze(conv: ConversationSummary, option: typeof SNOOZE_OPTIONS[0]) {
      setRowMenu(null);
      const snoozedUntil = snoozeTime(option);
      try {
        await api.put(`/api/conversations/${conv.id}/snooze`, { snoozedUntil });
        patchConversation(conv.id, { snoozedUntil, status: 'ON_HOLD' });
      } catch { /* ignore */ }
    }

    async function unsnooze(conv: ConversationSummary) {
      setRowMenu(null);
      try {
        await api.put(`/api/conversations/${conv.id}/snooze`, { snoozedUntil: null });
        patchConversation(conv.id, { snoozedUntil: null, status: 'OPEN' });
      } catch { /* ignore */ }
    }

    const currentUserId = (session?.user as { id?: string } | undefined)?.id;

    // Read from store, apply search + tag + unread filters client-side
    const sorted = storeOrder
      .map(id => storeConversations.get(id))
      .filter((c): c is ConversationSummary => {
        if (!c) return false;
        if (search) {
          const name = String((c as any).contact?.name ?? '').toLowerCase();
          const phone = String((c as any).contact?.phone ?? '').toLowerCase();
          const q = search.toLowerCase();
          if (!name.includes(q) && !phone.includes(q)) return false;
        }
        if (tagFilter) {
          const ctags: any[] = (c as any).contact?.contactTags ?? [];
          if (!ctags.some((ct: any) => ct.tag?.id === tagFilter)) return false;
        }
        if (unreadOnly && !((c.unreadCount ?? 0) > 0)) return false;
        return true;
      });

    // The first screenful paints at once; the rest of the list follows right after.
    const [firstRows, setFirstRows] = useState(() => (typeof window === 'undefined' ? 20 : Math.ceil(window.innerHeight / 72) + 2));
    useEffect(() => {
      const timer = setTimeout(() => startTransition(() => setFirstRows(Infinity)), 250);
      return () => clearTimeout(timer);
    }, []);

    const activeChip: Chip = unreadOnly ? 'unread' : activeView;
    const chips: { key: Chip; label: string }[] = [
      { key: 'all', label: t('list.all') },
      { key: 'unread', label: t('list.unread') },
      { key: 'mine', label: t('list.mine') },
      { key: 'unassigned', label: t('list.unassigned') },
    ];
    const selectChip = (k: Chip) => {
      if (k === 'unread') { setUnreadOnly(true); setActiveView('all'); }
      else { setUnreadOnly(false); setActiveView(k); }
    };

    const tagName = allTags.find((tg) => tg.id === tagFilter)?.name;
    const filterCount = (statusFilter ? 1 : 0) + (tagFilter ? 1 : 0);
    const closeFilters = useCallback(() => setFiltersOpen(false), []);
    const filtersRef = useDismiss(filtersOpen, closeFilters);
    const closeRowMenu = useCallback(() => setRowMenu(null), []);
    const rowMenuRef = useDismiss(rowMenu !== null, closeRowMenu);
    const holdRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; fired: boolean; x: number; y: number; touch: boolean }>({ timer: null, fired: false, x: 0, y: 0, touch: false });

    const menuItem = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-start text-[13px] text-ink-2 hover:bg-raised hover:text-ink';

    return (
      <div className="flex h-full flex-col bg-surface">
        {selecting ? (
          <div className="flex shrink-0 items-center justify-between gap-2 px-2 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] md:pt-4">
            <button type="button" onClick={stopSelecting} className="press h-10 rounded-full px-3 text-[16px] font-medium text-[rgb(var(--wa-badge))] hover:bg-raised">
              {t('common:actions.cancel')}
            </button>
            <p className="min-w-0 truncate text-[17px] font-semibold text-ink" aria-live="polite">
              {selectedIds.length > 0 ? t('list.selectedCount', { count: selectedIds.length }) : t('list.selectChats')}
            </p>
            <button
              type="button"
              onClick={() => {
                const visible = sorted.map((c) => c.id);
                const all = visible.length > 0 && visible.every((id) => picked.has(id));
                setPicked(all ? new Set() : new Set(visible));
              }}
              className="press h-10 rounded-full px-3 text-[16px] font-medium text-[rgb(var(--wa-badge))] hover:bg-raised"
            >
              {sorted.length > 0 && sorted.every((c) => picked.has(c.id)) ? t('list.deselectAll') : t('list.selectAll')}
            </button>
          </div>
        ) : (
        <>
        {/* ── Header: WhatsApp's large "Chats" title ── */}
        <div className="flex shrink-0 items-end justify-between gap-2 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] md:pt-4">
          <h1 className="text-[32px] font-bold leading-tight tracking-[-0.02em] text-ink md:text-[22px]">
            {t('list.inbox')}
          </h1>
          <div className="relative mb-1" ref={filtersRef}>
            <button
              type="button"
              onClick={() => setFiltersOpen((v) => !v)}
              aria-expanded={filtersOpen}
              aria-label={t('list.filters')}
              title={t('list.filters')}
              className="press relative flex h-9 w-9 items-center justify-center rounded-full bg-[rgb(var(--wa-glass))] text-ink transition-opacity hover:opacity-80"
            >
              <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
              {filterCount > 0 && <span className="absolute end-0 top-0 h-2.5 w-2.5 rounded-full bg-[rgb(var(--wa-badge))] ring-2 ring-surface" aria-hidden="true" />}
            </button>
            <AnimatePresence>
              {filtersOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -4, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.1 } }}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute end-0 top-[calc(100%+6px)] z-40 w-72 rounded-xl bg-surface p-3 shadow-pop"
                >
                  <button
                    type="button"
                    onClick={() => startSelecting()}
                    className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-start text-[14px] font-medium text-ink transition-colors hover:bg-raised"
                  >
                    <ListChecks className="h-[18px] w-[18px] text-[rgb(var(--wa-badge))]" aria-hidden="true" />
                    <span className="flex-1">{t('list.selectChats')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={markAllRead}
                    disabled={readingAll}
                    className="-mx-1 mb-3 flex w-[calc(100%+0.5rem)] items-center gap-2.5 rounded-lg px-2.5 py-2.5 text-start text-[14px] font-medium text-ink transition-colors hover:bg-raised disabled:opacity-60"
                  >
                    {readingAll
                      ? <Loader2 className="h-[18px] w-[18px] animate-spin text-[rgb(var(--wa-badge))]" aria-hidden="true" />
                      : <CheckCheck className="h-[18px] w-[18px] text-[rgb(var(--wa-badge))]" aria-hidden="true" />}
                    <span className="flex-1">{t('list.readAll')}</span>
                    {!anyUnread && !readingAll && <span className="text-[12px] text-ink-4">{t('list.allRead')}</span>}
                  </button>
                  <div className="-mx-3 mb-3 h-px bg-line" />
                  <p className="eyebrow mb-2">{t('list.status')}</p>
                  <div className="seg w-full">
                    {STATUS_OPTIONS.map((s) => (
                      <button key={s || 'any'} type="button" data-active={statusFilter === s} onClick={() => setStatusFilter(s)} className="seg-item flex-1">
                        {s ? t(`details.statusOptions.${s}`) : t('list.anyStatus')}
                      </button>
                    ))}
                  </div>

                  {allTags.length > 0 && (
                    <>
                      <p className="eyebrow mb-2 mt-4">{t('list.tags')}</p>
                      <div className="flex flex-wrap gap-1.5">
                        {allTags.map((tag) => {
                          const on = tagFilter === tag.id;
                          return (
                            <button
                              key={tag.id}
                              type="button"
                              onClick={() => setTagFilter(on ? '' : tag.id)}
                              className={cn(
                                'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors',
                                on ? 'border-transparent bg-ink text-surface' : 'border-line text-ink-2 hover:border-line-strong hover:text-ink',
                              )}
                            >
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: tag.color }} aria-hidden="true" />
                              {tag.name}
                            </button>
                          );
                        })}
                      </div>
                    </>
                  )}

                  <p className="eyebrow mb-2 mt-4">{t('list.savedViews')}</p>
                  {savedViews.length > 0 && (
                    <ul className="mb-2 space-y-0.5">
                      {savedViews.map((v) => (
                        <li key={v.id} className="group flex items-center gap-1 rounded-md hover:bg-raised">
                          <button type="button" onClick={() => applySavedView(v)} className="flex flex-1 items-center gap-2 px-2 py-1.5 text-start text-[13px] text-ink-2">
                            <Bookmark className="h-3.5 w-3.5 text-ink-4" aria-hidden="true" />
                            <span className="truncate">{v.name}</span>
                          </button>
                          <button type="button" onClick={() => removeSavedView(v.id)} className="me-1 rounded p-1 text-ink-4 opacity-0 hover:text-red-500 group-hover:opacity-100" aria-label={t('common:actions.remove')}>
                            <XIcon className="h-3.5 w-3.5" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="flex gap-1.5">
                    <input
                      value={newViewName}
                      onChange={(e) => setNewViewName(e.target.value)}
                      onKeyDown={(e) => { if (e.key === 'Enter') addSavedView(); }}
                      placeholder={t('list.viewName')}
                      className="field field-sm flex-1"
                    />
                    <button type="button" onClick={addSavedView} disabled={!newViewName.trim()} className="btn btn-secondary btn-sm">
                      {t('common:actions.save')}
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
        </>
        )}

        {/* ── Search + quick chips ── */}
        <div className="shrink-0 space-y-3 px-4 pb-2">
          <SearchField
            value={search}
            onChange={setSearch}
            placeholder={t('list.search')}
            className="[&>svg]:start-3 [&>svg]:h-[18px] [&>svg]:w-[18px] [&>svg]:text-ink-3"
            inputClassName="h-10 rounded-full border-transparent bg-raised ps-10 text-[16px] text-ink placeholder:text-ink-3 hover:border-transparent focus:border-transparent focus:shadow-none focus:ring-0 md:h-9 md:text-[15px]"
          />
          <div className="-mx-4 flex gap-2 overflow-x-auto px-4 scrollbar-none">
            {chips.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => selectChip(c.key)}
                className={cn(
                  'press h-8 shrink-0 rounded-full px-3.5 text-[15px] font-medium transition-colors duration-fast md:text-[14px]',
                  activeChip === c.key
                    ? 'bg-[rgb(var(--wa-chip-on))] text-[rgb(var(--wa-chip-on-ink))]'
                    : 'bg-[rgb(var(--wa-chip))] text-[rgb(var(--wa-chip-ink))] hover:text-ink',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
          {(statusFilter || tagFilter) && (
            <div className="flex flex-wrap items-center gap-1.5">
              {statusFilter && (
                <button type="button" onClick={() => setStatusFilter('')} className="chip chip-neutral h-6 gap-1 px-2">
                  {t(`details.statusOptions.${statusFilter}`)} <XIcon className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
              {tagFilter && tagName && (
                <button type="button" onClick={() => setTagFilter('')} className="chip chip-neutral h-6 gap-1 px-2">
                  {tagName} <XIcon className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* ── Rows ── own scroll; reserves the phone tab bar's footprint (0 on sm+). */}
        <div className={cn('flex-1 overflow-y-auto', !selecting && 'pb-[var(--bottom-nav-space)]')}>
          {loading && sorted.length === 0 && <ConversationListSkeleton />}

          {!loading && sorted.length === 0 && (
            search || filterCount || unreadOnly || activeView !== 'all'
              ? <EmptyState compact icon={SearchX} title={t('list.noMatch')} description={t('list.noMatchSub')} />
              : <EmptyState compact icon={Inbox} title={t('noConversations')} description={t('noConversationsSubtitle')} />
          )}

          <ul>
            {sorted.slice(0, firstRows).map((conv) => {
              const contact = (conv as any).contact ?? {};
              const displayName = contact.name || formatPhone(contact.phone || '');
              const isAssignedToMe = conv.assignedTo === currentUserId;
              const unread = conv.unreadCount ?? 0;
              const isSnoozed = Boolean(conv.snoozedUntil);
              const isTyping = (typingStore.get(conv.id)?.activeUserIds.size ?? 0) > 0;
              const selected = selectedId === conv.id;
              const isPicked = picked.has(conv.id);
              const assigneeName = (conv as any).assignedUser
                ? (isAssignedToMe ? t('list.mine') : ((conv as any).assignedUser.name || (conv as any).assignedUser.email))
                : null;
              const meta = [
                conv.pipeline ? t(`details.pipeline.${conv.pipeline}`, { defaultValue: conv.pipeline }) : null,
                assigneeName,
              ].filter(Boolean).join(' · ');
              const showUnread = unread > 0 && !selected;
              // Ticks before the preview when we sent the last message, as in
              // WhatsApp — only while the included message is still the latest.
              const lastMsg = (conv as any).messages?.[0] as { fromMe?: boolean; status?: string; timestamp?: string } | undefined;
              const lastIsOurs = !!lastMsg?.fromMe && (!conv.lastMessageAt || !lastMsg.timestamp
                || Math.abs(new Date(lastMsg.timestamp).getTime() - new Date(conv.lastMessageAt).getTime()) < 3000);

              return (
                <li key={conv.id} className="relative">
                  <SwipeRow
                    rtl={rtl}
                    fullSwipe={canDelete && !selecting}
                    open={!selecting && swipeOpen === conv.id}
                    onOpenChange={(o) => setSwipeOpen(o ? conv.id : null)}
                    actions={selecting ? [] : [
                      {
                        key: 'pin',
                        label: conv.isPinned ? t('list.unpinShort') : t('list.pinShort'),
                        icon: conv.isPinned ? <PinOff className="h-5 w-5" aria-hidden="true" /> : <Pin className="h-5 w-5" aria-hidden="true" />,
                        tone: 'bg-[#8e8e93] text-white',
                        onAction: () => togglePin(conv),
                      },
                      ...(contact.phone ? [{
                        key: 'call',
                        label: t('list.call'),
                        icon: <Phone className="h-5 w-5" aria-hidden="true" />,
                        tone: 'bg-[#25a35a] text-white',
                        onAction: () => { setSwipeOpen(null); window.location.href = telHref(contact.phone); },
                      }] : []),
                      ...(canDelete ? [{
                        key: 'delete',
                        label: t('list.deleteShort'),
                        icon: <Trash2 className="h-5 w-5" aria-hidden="true" />,
                        tone: 'bg-red-600 text-white',
                        onAction: () => { setSwipeOpen(null); askDelete(conv); },
                      }] : []),
                    ]}
                  >
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => {
                      if (holdRef.current.fired) { holdRef.current.fired = false; return; }
                      if (selecting) togglePick(conv.id); else onSelect(conv.id);
                    }}
                    onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (selecting) togglePick(conv.id); else onSelect(conv.id); } }}
                    aria-pressed={selecting ? isPicked : undefined}
                    // On a phone, press-and-hold selects (as on WhatsApp). With a mouse,
                    // right-click opens the chat's menu. Android also fires a
                    // contextmenu on a long touch; the hold timer owns that case.
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (holdRef.current.touch) return;
                      if (selecting) { togglePick(conv.id); return; }
                      setSwipeOpen(null); setRowMenu(conv.id);
                    }}
                    onPointerDown={(e) => {
                      holdRef.current.touch = e.pointerType !== 'mouse';
                      if (e.pointerType === 'mouse') return;
                      const h = holdRef.current;
                      h.fired = false; h.x = e.clientX; h.y = e.clientY;
                      if (h.timer) clearTimeout(h.timer);
                      h.timer = setTimeout(() => {
                        h.timer = null; h.fired = true;
                        try { navigator.vibrate?.(12); } catch { /* unsupported */ }
                        if (selecting) togglePick(conv.id); else startSelecting(conv.id);
                      }, 420);
                    }}
                    onPointerMove={(e) => {
                      const h = holdRef.current;
                      if (h.timer && Math.hypot(e.clientX - h.x, e.clientY - h.y) > 10) { clearTimeout(h.timer); h.timer = null; }
                    }}
                    onPointerUp={() => { const h = holdRef.current; if (h.timer) { clearTimeout(h.timer); h.timer = null; } }}
                    onPointerCancel={() => { const h = holdRef.current; if (h.timer) { clearTimeout(h.timer); h.timer = null; } }}
                    aria-current={selected ? 'true' : undefined}
                    className={cn(
                      'group flex w-full cursor-pointer select-none items-center gap-3 ps-4 text-start outline-none transition-colors duration-fast [-webkit-tap-highlight-color:transparent] [-webkit-touch-callout:none] focus-visible:bg-raised active:bg-raised',
                      selecting && isPicked ? 'bg-[rgb(var(--wa-badge)/0.08)]' : selected && !selecting ? 'bg-raised' : 'md:hover:bg-raised/60',
                    )}
                  >
                    <AnimatePresence initial={false}>
                      {selecting && (
                        <motion.span
                          initial={{ width: 0, opacity: 0 }}
                          animate={{ width: 24, opacity: 1 }}
                          exit={{ width: 0, opacity: 0 }}
                          transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
                          className="flex shrink-0 items-center overflow-hidden"
                          aria-hidden="true"
                        >
                          <span className={cn(
                            'flex h-6 w-6 items-center justify-center rounded-full border-2 transition-colors duration-fast',
                            isPicked ? 'border-transparent bg-[rgb(var(--wa-badge))] text-white' : 'border-line-strong',
                          )}>
                            {isPicked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                          </span>
                        </motion.span>
                      )}
                    </AnimatePresence>
                    <div className="relative shrink-0 py-2.5">
                      <Avatar src={contact.customFields?.avatarUrl} name={displayName} contactId={contact.id} size={52} silhouette />
                      {isSnoozed && (
                        <span className="absolute bottom-2 -end-0.5 flex h-[18px] w-[18px] items-center justify-center rounded-full bg-amber-500 ring-2 ring-surface">
                          <BellOff className="h-2.5 w-2.5 text-white" aria-hidden="true" />
                        </span>
                      )}
                    </div>

                    <div className="min-w-0 flex-1 self-stretch border-b border-line py-2.5 pe-4">
                      <div className="flex items-baseline gap-2">
                        <span className="min-w-0 flex-1 truncate text-[17px] font-semibold leading-6 text-ink md:text-[16px]">
                          {displayName.startsWith('+') ? <span dir="ltr">{displayName}</span> : <bdi>{displayName}</bdi>}
                        </span>
                        {conv.lastMessageAt && (
                          <span className={cn('shrink-0 text-[14px] tabular-nums md:text-[12.5px]', showUnread ? 'text-[rgb(var(--wa-badge))]' : 'text-ink-3')}>
                            {formatListTime(conv.lastMessageAt, locale, t('window.yesterday'))}
                          </span>
                        )}
                      </div>

                      <div className="flex items-start gap-2">
                        {isTyping ? (
                          <span className="min-w-0 flex-1 truncate text-[15px] leading-5 text-[rgb(var(--wa-badge))] md:text-[14px]">
                            {t('window.typing')}
                          </span>
                        ) : (
                          <span className="line-clamp-2 min-w-0 flex-1 text-[15px] leading-5 text-ink-3 md:line-clamp-1 md:text-[14px]">
                            {lastIsOurs && <ListTick status={lastMsg?.status} />}
                            <bdi>{(conv.lastMessagePreview ?? conv.lastMessage) || t('window.noMessages')}</bdi>
                          </span>
                        )}
                        <span className="flex shrink-0 items-center gap-1.5 pt-0.5">
                          {needsBotReview(conv) && (
                            <span role="img" title={t('list.botOnly')} aria-label={t('list.botOnly')} className="flex">
                              <Bot className="h-4 w-4 text-[rgb(var(--wa-badge))]" aria-hidden="true" />
                            </span>
                          )}
                          {isSnoozed && <BellOff className="h-4 w-4 text-ink-4" aria-hidden="true" />}
                          {conv.isPinned && <Pin className="h-4 w-4 rotate-45 fill-current text-ink-4" aria-hidden="true" />}
                          {showUnread && (
                            <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[rgb(var(--wa-badge))] px-1.5 text-[12px] font-semibold tabular-nums text-[rgb(var(--wa-badge-ink))]">
                              {unread > 99 ? '99+' : unread}
                            </span>
                          )}
                          {/* Row menu trigger — slides in on hover, like WhatsApp Web; always present on touch. */}
                          <button
                            type="button"
                            aria-label={t('list.chatOptions')}
                            onClick={(e) => { e.stopPropagation(); setRowMenu(rowMenu === conv.id ? null : conv.id); }}
                            className={cn(
                              'flex h-5 w-5 items-center justify-center overflow-hidden rounded text-ink-3 transition-all duration-fast hover:text-ink',
                              'w-0 opacity-0 group-hover:w-5 group-hover:opacity-100 [@media(hover:none)]:hidden',
                              rowMenu === conv.id && '!w-5 !opacity-100',
                              selecting && '!hidden',
                            )}
                          >
                            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                          </button>
                        </span>
                      </div>

                      {(meta || conv.status !== 'OPEN' || isSnoozed) && (
                        <div className="mt-1 flex min-w-0 items-center gap-1.5 text-[11px] text-ink-4">
                          {conv.status !== 'OPEN' && !isSnoozed && (
                            <span className={cn('chip h-[18px]', conv.status === 'PENDING' ? 'chip-warn' : 'chip-neutral')}>
                              {t(`details.statusOptions.${conv.status}`, { defaultValue: conv.status })}
                            </span>
                          )}
                          {isSnoozed && (
                            <span className="text-amber-700 dark:text-amber-400">
                              {t('list.snoozedUntil', { time: new Date(conv.snoozedUntil!).toLocaleString(locale, { weekday: 'short', hour: 'numeric', minute: '2-digit' }) })}
                            </span>
                          )}
                          {meta && <span className="truncate">{meta}</span>}
                        </div>
                      )}
                    </div>
                  </div>
                  </SwipeRow>

                  {rowMenu === conv.id && (
                    <div ref={rowMenuRef} className="pop-enter absolute end-3 top-12 z-30 w-48 rounded-lg bg-surface p-1 shadow-pop">
                      <button type="button" onClick={() => startSelecting(conv.id)} className={menuItem}>
                        <ListChecks className="h-4 w-4 text-ink-3" />
                        {t('list.select')}
                      </button>
                      <div className="my-1 h-px bg-line" />
                      {needsBotReview(conv) && (
                        <button type="button" onClick={() => markReviewed(conv)} className={menuItem}>
                          <Bot className="h-4 w-4 text-ink-3" />
                          {t('list.markReviewed')}
                        </button>
                      )}
                      <button type="button" onClick={() => togglePin(conv)} className={menuItem}>
                        {conv.isPinned ? <PinOff className="h-4 w-4 text-ink-3" /> : <Pin className="h-4 w-4 text-ink-3" />}
                        {conv.isPinned ? t('list.unpin') : t('list.pin')}
                      </button>
                      <div className="my-1 h-px bg-line" />
                      {isSnoozed ? (
                        <button type="button" onClick={() => unsnooze(conv)} className={menuItem}>
                          <BellOff className="h-4 w-4 text-ink-3" />
                          {t('list.unsnooze')}
                        </button>
                      ) : (
                        <>
                          <p className="px-2.5 pb-1 pt-1.5 text-2xs font-medium text-ink-4">{t('list.snoozeFor')}</p>
                          {SNOOZE_OPTIONS.map((opt) => (
                            <button key={opt.label} type="button" onClick={() => snooze(conv, opt)} className={cn(menuItem, 'py-1.5')}>
                              <Clock className="h-3.5 w-3.5 text-ink-4" />
                              {opt.label}
                            </button>
                          ))}
                        </>
                      )}
                      {contact.phone && (
                        <>
                          <div className="my-1 h-px bg-line" />
                          <a href={telHref(contact.phone)} onClick={() => setRowMenu(null)} className={menuItem}>
                            <Phone className="h-4 w-4 text-ink-3" />
                            {t('list.call')}
                          </a>
                        </>
                      )}
                      {canDelete && (
                        <>
                          <div className="my-1 h-px bg-line" />
                          <button type="button" onClick={() => askDelete(conv)} className={cn(menuItem, 'text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400')}>
                            <Trash2 className="h-4 w-4" />
                            {t('list.delete')}
                          </button>
                        </>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        <AnimatePresence>
          {selecting && (
            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ type: 'spring', stiffness: 520, damping: 44 }}
              className="relative shrink-0 border-t border-line bg-surface/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 backdrop-blur"
            >
              <AnimatePresence>
                {snoozeOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 8, transition: { duration: 0.12 } }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className="absolute inset-x-3 bottom-[calc(100%+8px)] z-10 overflow-hidden rounded-2xl bg-surface p-1 shadow-pop"
                  >
                    <p className="px-3 pb-1 pt-2 text-[12px] font-medium text-ink-3">{t('list.snoozeFor')}</p>
                    {SNOOZE_OPTIONS.map((opt) => (
                      <button key={opt.label} type="button" onClick={() => snoozeSelected(opt)} className="flex h-12 w-full items-center gap-3 rounded-xl px-3 text-start text-[15px] text-ink active:bg-raised md:h-10 md:hover:bg-raised">
                        <Clock className="h-4 w-4 text-ink-3" aria-hidden="true" />
                        {opt.label}
                      </button>
                    ))}
                  </motion.div>
                )}
              </AnimatePresence>
              <div className="flex items-stretch">
                {([
                  { key: 'pin', label: allPinned ? t('list.unpinShort') : t('list.pinShort'), icon: allPinned ? PinOff : Pin, onClick: pinSelected, tone: 'text-ink' },
                  {
                    key: 'snooze',
                    label: allSnoozed ? t('list.unsnooze') : t('list.snoozeFor'),
                    icon: BellOff,
                    onClick: () => (allSnoozed ? snoozeSelected(null) : setSnoozeOpen((v) => !v)),
                    tone: snoozeOpen ? 'text-[rgb(var(--wa-badge))]' : 'text-ink',
                  },
                  { key: 'read', label: t('list.markRead'), icon: CheckCheck, onClick: readSelected, tone: 'text-ink' },
                  ...(canDelete ? [{ key: 'delete', label: t('list.deleteShort'), icon: Trash2, onClick: deleteSelected, tone: 'text-red-600 dark:text-red-400' }] : []),
                ]).map((a) => {
                  const Icon = a.icon;
                  return (
                    <button
                      key={a.key}
                      type="button"
                      onClick={a.onClick}
                      disabled={selectedIds.length === 0 || bulkBusy}
                      className={cn('press flex min-h-[52px] flex-1 flex-col items-center justify-center gap-1 rounded-xl text-[11.5px] font-medium transition-[opacity,background-color] active:bg-raised disabled:opacity-35 md:hover:bg-raised', a.tone)}
                    >
                      {bulkBusy && a.key !== 'delete' ? <Loader2 className="h-[22px] w-[22px] animate-spin opacity-60" aria-hidden="true" /> : <Icon className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden="true" />}
                      {a.label}
                    </button>
                  );
                })}
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <DeleteChatSheet
          target={deleteTarget}
          onClose={() => setDeleteTarget(null)}
          onDeleted={(id) => {
            onRemoved?.(id);
            setPicked((prev) => { if (!prev.has(id)) return prev; const next = new Set(prev); next.delete(id); return next; });
            if (selecting) stopSelecting();
          }}
        />
      </div>
    );
  },
);

ConversationList.displayName = 'ConversationList';
export default ConversationList;
