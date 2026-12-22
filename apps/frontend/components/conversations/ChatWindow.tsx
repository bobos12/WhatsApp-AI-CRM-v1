'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Send,
  Paperclip,
  Smile,
  X,
  Loader2,
  Mic,
  Camera,
  Square,
  Image as ImageIcon,
  FileText,
  Video,
  Music2,
  StickyNote,
  MessageSquare,
  ChevronRight,
  ChevronLeft,
  ArrowLeft,
  Info,
  Users,
  User,
  GitBranch,
  ChevronDown,
  Phone,
  VideoIcon,
  MoreVertical,
  Zap,
  Bot,
  Tag,
  Plus,
  CheckCheck,
  RotateCcw,
  PanelRight,
  UserPlus,
  UserRound,
  CheckSquare,
  BriefcaseBusiness,
  FlaskConical,
  Trash2,
  Copy,
  Download,
  Reply,
  Forward,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { Skeleton } from '../ui/Skeleton';
import { localeFor } from '../../lib/format';
import MessageBubble, { describeQuoted, mediaFileName } from '../messages/MessageRenderer';
import QuoteCard, { type QuotedInfo } from '../messages/QuoteCard';
import { downloadFile } from '@/lib/download-file';
import InteractiveComposer from '../chat/InteractiveComposer';
import InteractiveSidebar, { type SidebarMessage } from '../chat/InteractiveSidebar';
import SaveContactModal from './SaveContactModal';
import InternalNotes from './InternalNotes';
import AssignmentHistory from './AssignmentHistory';
import EmojiPicker from '../ui/EmojiPicker';
import Avatar from '../ui/Avatar';
import ForwardModal from './ForwardModal';
import { Modal } from '../ui/modal';
import VoiceComposer from './VoiceComposer';
import DeleteChatSheet, { useCanDeleteChats, type DeleteChatTarget } from './DeleteChatSheet';
import ContactTagSelector from '../contacts/ContactTagSelector';
import QualificationPanel from '../leads/QualificationPanel';
import { useTranslation } from 'react-i18next';
import { api, apiForm } from '../../lib/api';
import { needsBotReview } from '../../lib/bot-review';
import { peek, remember } from '../../lib/api-cache';
import { useSocket } from '../../hooks/useSocket';
import { useToast } from '../../hooks/useToast';
import { useNotificationStore } from '../../hooks/useNotifications';
import { getSocket } from '../../lib/socket';
import { formatPhone, telHref } from '../../lib/phone';
import { useSession } from 'next-auth/react';
import { useDirection } from '../../hooks/useDirection';
import { useGlobalBot } from '../../hooks/useGlobalBot';
import { isManager } from '../../lib/roles';
import { modelLabel } from '../../lib/model-label';
import { prepareUpload } from '../../lib/prepare-upload';

/** Where a chat's last-seen state is kept between opens (lib/api-cache). */
const chatCacheKey = (id: string) => `chat:${id}`;

interface Message {
  id: string;
  externalId?: string;
  fromMe: boolean;
  senderType?: 'agent' | 'user' | string;
  direction?: 'INBOUND' | 'OUTBOUND';
  body: string;
  type?: 'TEXT' | 'IMAGE' | 'DOCUMENT' | 'AUDIO' | 'VIDEO';
  mediaUrl?: string | null;
  mediaMimeType?: string | null;
  mediaFileName?: string | null;
  mediaCaption?: string | null;
  mediaDuration?: number | null;
  timestamp: string;
  status?: 'SENT' | 'RECEIVED' | 'PROCESSED' | 'DELIVERED' | 'READ' | 'FAILED';
  replyToId?: string | null;
  replyToBody?: string | null;
  /** The replied-to message, sent by the server when it is older than this page. */
  quoted?: Message | null;
  /** Who WhatsApp says wrote the replied-to message, when we don't have it. */
  quotedFrom?: string | null;
  reactions?: Array<{ id: string; emoji: string; userId?: string | null; contactPhone?: string | null; user?: { id: string; name: string } | null }>;
}

interface Agent {
  id: string;
  name: string | null;
  email: string;
  role: string;
}

interface Team {
  id: string;
  name: string;
}

interface Conversation {
  id: string;
  contact?: {
    id?: string;
    name: string | null;
    phone: string;
    customFields?: { avatarUrl?: string | null } | null;
  };
  messages?: Message[];
  status: string;
  pipeline?: string | null;
  assignedTo: string | null;
  assignedUser?: { id: string; name: string | null; email: string } | null;
  assignedTeamId?: string | null;
  assignedTeam?: { id: string; name: string } | null;
  // AI Bot fields
  botEnabled?: boolean;
  /** Tri-state per-chat override: true = force ON, false = force OFF, null/undefined = Auto (follow global rules). */
  botOverride?: boolean | null;
  botPausedUntil?: string | null;
  botReplyCount?: number;
  lastHumanReplyAt?: string | null;
  botReviewedAt?: string | null;
}

interface ChatWindowProps {
  conversationId: string | null;
  recipientContacts?: Array<{ id: string; name: string | null; phone: string }>;
  onContactSaved?: () => void;
  onConversationNotFound?: () => void;
  /** Mobile only: return to the conversation list. */
  onBack?: () => void;
  /** This chat was deleted (here or by a teammate). */
  onDeleted?: (id: string) => void;
}

const ATTACHMENT_OPTIONS = [
  { labelKey: 'composer.attachPhoto',    accept: 'image/*',                                    icon: ImageIcon, tone: 'bg-sky-500/12 text-sky-600 dark:text-sky-300' },
  { labelKey: 'message.videoMessage',    accept: 'video/*',                                    icon: Video,     tone: 'bg-rose-500/12 text-rose-600 dark:text-rose-300' },
  { labelKey: 'composer.attachAudio',    accept: 'audio/*',                                    icon: Music2,    tone: 'bg-amber-500/12 text-amber-700 dark:text-amber-300' },
  { labelKey: 'composer.attachDocument', accept: '.pdf,.doc,.docx,.txt,.xls,.xlsx,.ppt,.pptx', icon: FileText,  tone: 'bg-violet-500/12 text-violet-600 dark:text-violet-300' },
];

const PIPELINE_STAGES = ['', 'LEAD', 'QUALIFIED', 'NEGOTIATION', 'WON', 'LOST'] as const;

function blocksToText(blocks: Array<{ type: string; [key: string]: unknown }>): string {
  return blocks.map((b) => {
    if (b.type === 'text') return (b.content as string) || '';
    if (b.type === 'media') return (b.caption as string) || '';
    if (b.type === 'promo') {
      const lines = [b.title as string, b.description as string].filter(Boolean);
      if (b.ctaLabel) lines.push(`\n→ ${b.ctaLabel}`);
      return lines.join('\n');
    }
    if (b.type === 'product') return `🛍️ ${b.name}\n💰 ${b.price}\n\n→ ${b.buttonLabel}`;
    if (b.type === 'reminder') return `📅 *${b.title}*\n${b.datetime}\n\n✓ ${b.confirmLabel}   ↺ ${b.rescheduleLabel}`;
    if (b.type === 'support') {
      const faqs = (b.faqs as string[]).map((f, i) => `${i + 1}. ${f}`).join('\n');
      return `${b.greeting}\n\n${faqs}`;
    }
    if (b.type === 'buttons') {
      const lines = (b.buttons as Array<{ label: string; action?: string; url?: string }>).map((btn) => {
        if (btn.action === 'call') return `📞 ${btn.label}`;
        if (btn.action === 'url' && btn.url) return `🔗 ${btn.label}: ${btn.url}`;
        return `↩ Reply: ${btn.label}`;
      });
      return lines.join('\n');
    }
    return '';
  }).filter(Boolean).join('\n\n');
}

function formatDuration(seconds?: number | null) {
  if (seconds === null || seconds === undefined) return '';
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function getPreferredAudioMimeType() {
  if (typeof MediaRecorder === 'undefined') return 'audio/webm';
  // The server re-encodes every note, so take what each browser records most reliably: webm (Chrome, Firefox), mp4 (Safari).
  const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
  return candidates.find((type) => MediaRecorder.isTypeSupported(type)) || 'audio/webm';
}

type RightPanelTab = 'details' | 'notes' | 'history';

// ── MessageDTO → legacy Message adapter ───────────────────────────────────────
/** Older history in front of what's loaded, without repeating a page two loads both fetched. */
function prependOlder(older: Message[], loaded: Message[] = []): Message[] {
  const have = new Set(loaded.map((m) => m.id));
  return [...older.filter((m) => !have.has(m.id)), ...loaded];
}

/** The saved copy of a message we just sent, keeping what it replied to. */
function settle<T extends { replyToId?: string | null }>(sent: T, optimistic: { replyToId?: string | null }): T {
  return sent.replyToId || !optimistic.replyToId ? sent : { ...sent, replyToId: optimistic.replyToId };
}

// Used so the modern crm:event path (via useRealtimeSync / Zustand store) can
// also update ChatWindow's local state without a full re-fetch.
function dtoToMsg(dto: any): Message & { clientId?: string; schemaVersion?: number; renderable?: any } {
  const isOutbound = dto.direction === 'outbound';
  const content = dto.content ?? {};

  let body = '';
  let type: Message['type'] = undefined;
  let mediaUrl: string | null = null;
  let mediaMimeType: string | null = null;
  let mediaFileName: string | null = null;
  let mediaCaption: string | null = null;
  let mediaDuration: number | null = null;

  if (content.kind === 'text') {
    body = content.body ?? '';
  } else if (content.kind === 'media') {
    const m = content.media ?? {};
    body = content.caption ?? '';
    mediaCaption = content.caption ?? null;
    mediaUrl = m.url ?? null;
    mediaMimeType = m.mime ?? null;
    mediaFileName = m.fileName ?? null;
    mediaDuration = m.durationSec != null ? Math.round(m.durationSec) : null;
    const mt = (m.mediaType ?? '').toLowerCase();
    type = mt === 'image' || mt === 'sticker' ? 'IMAGE'
      : mt === 'video' ? 'VIDEO'
      : mt === 'audio' || mt === 'voice' ? 'AUDIO'
      : 'DOCUMENT';
  } else if (content.kind === 'template') {
    body = content.templateDisplayName || content.templateName || '';
  } else if (content.kind) {
    body = content.body ?? content.text ?? '';
  }

  const statusMap: Record<string, Message['status']> = {
    queued: 'PROCESSED', sending: 'SENT', provider_accepted: 'SENT',
    server_confirmed: 'SENT', delivered: 'DELIVERED', read: 'READ',
    received: 'RECEIVED', processed: 'PROCESSED', failed: 'FAILED', expired: 'FAILED',
  };

  return {
    id: dto.id,
    clientId: dto.clientId,
    fromMe: isOutbound,
    direction: isOutbound ? 'OUTBOUND' : 'INBOUND',
    body,
    type,
    mediaUrl,
    mediaMimeType,
    mediaFileName,
    mediaCaption,
    mediaDuration,
    timestamp: dto.timestamp,
    status: statusMap[(dto.status ?? '').toLowerCase()] ?? 'PROCESSED',
    replyToId: dto.reply?.messageId ?? null,
    replyToBody: dto.reply?.preview ?? null,
    // Carry normalized fields so MessageRenderer uses the rich renderable
    ...(dto.schemaVersion === 1 ? { schemaVersion: 1, renderable: dto.renderable } : {}),
  } as any;
}

function BotTestPanel({ conversationId }: { conversationId: string }) {
  const { t } = useTranslation('chat');
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState(false);

  const runSimulate = async () => {
    if (!input.trim() || loading) return;
    setLoading(true);
    setError('');
    setSent(false);
    try {
      await api.post(`/api/conversations/${conversationId}/bot/simulate`, { message: input.trim() });
      setInput('');
      setSent(true);
      setTimeout(() => setSent(false), 2000);
    } catch {
      setError(t('details.aiBotTestFailed'));
    } finally {
      setLoading(false);
    }
  };

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex items-center gap-1.5 text-2xs font-medium text-ink-3 transition-colors hover:text-ink">
        <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
        {t('details.aiBotTest')}
      </button>
    );
  }

  return (
    <div className="pop-enter rounded-lg border border-dashed border-line-strong p-2.5">
      <p className="mb-2 text-2xs font-medium text-ink-3">{t('details.aiBotTest')}</p>
      <div className="flex gap-1.5">
        <input
          type="text"
          value={input}
          autoFocus
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && runSimulate()}
          placeholder={t('details.aiBotTestPlaceholder')}
          className="field field-sm flex-1"
        />
        <button
          type="button"
          onClick={runSimulate}
          disabled={loading || !input.trim()}
          className="btn btn-primary btn-icon btn-sm"
          aria-label={t('composer.sendMessage')}
        >
          {loading ? <Loader2 className="animate-spin" /> : <Send className="icon-mirror" />}
        </button>
      </div>
      {sent && <p className="mt-1.5 text-2xs text-brand">{t('details.aiBotSimulated')}</p>}
      {error && <p className="mt-1.5 text-2xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

const PANEL_KEY = 'chat-details-width';
const PANEL_DEFAULT = 360;
const clampPanel = (w: number) => Math.round(Math.min(560, Math.max(300, w)));
const PANEL_EASE = [0.16, 1, 0.3, 1] as const;

/** phone: full screen · overlay: floats over the chat · docked: sits beside it (1440px+). */
function usePanelMode(): 'phone' | 'overlay' | 'docked' {
  const [mode, setMode] = useState<'phone' | 'overlay' | 'docked'>('overlay');
  useEffect(() => {
    const dock = window.matchMedia('(min-width: 1440px)'), wide = window.matchMedia('(min-width: 640px)');
    const read = () => setMode(dock.matches ? 'docked' : wide.matches ? 'overlay' : 'phone');
    read();
    dock.addEventListener('change', read); wide.addEventListener('change', read);
    return () => { dock.removeEventListener('change', read); wide.removeEventListener('change', read); };
  }, []);
  return mode;
}

/** The drag edge on the panel's chat side. Drag to resize, double-click to reset, arrows for keyboard. */
function PanelResizer({ width, isRTL, onResize, onResizing, label }: {
  width: number; isRTL: boolean; onResize: (w: number, save?: boolean) => void; onResizing: (on: boolean) => void; label: string;
}) {
  const [active, setActive] = useState(false);
  const start = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const x0 = e.clientX, w0 = width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    setActive(true); onResizing(true);
    const at = (x: number) => clampPanel(w0 + (isRTL ? x - x0 : x0 - x));
    const move = (ev: PointerEvent) => onResize(at(ev.clientX));
    const up = (ev: PointerEvent) => {
      onResize(at(ev.clientX), true);
      setActive(false); onResizing(false);
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  };
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={300}
      aria-valuemax={560}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={start}
      onDoubleClick={() => onResize(PANEL_DEFAULT, true)}
      onKeyDown={(e) => {
        const grow = isRTL ? 'ArrowRight' : 'ArrowLeft', shrink = isRTL ? 'ArrowLeft' : 'ArrowRight';
        if (e.key === grow || e.key === shrink) { e.preventDefault(); onResize(clampPanel(width + (e.key === grow ? 24 : -24)), true); }
      }}
      className="group absolute inset-y-0 start-0 z-20 hidden w-3 cursor-col-resize touch-none select-none outline-none sm:block"
    >
      <span
        aria-hidden="true"
        className={`absolute start-1 top-1/2 h-12 w-1 -translate-y-1/2 rounded-full transition-all duration-200 group-hover:h-16 group-hover:bg-brand/70 group-focus-visible:bg-brand ${active ? 'h-20 bg-brand' : 'bg-line'}`}
      />
    </div>
  );
}

export default function ChatWindow({ conversationId, recipientContacts = [], onContactSaved, onConversationNotFound, onBack, onDeleted }: ChatWindowProps) {
  const { t, i18n } = useTranslation(['chat', 'common', 'templates']);
  const chatLocale = localeFor(i18n.language);
  const router = useRouter();
  const { data: session } = useSession();
  const { dir, isRTL } = useDirection();
  const toast = useToast();

  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [teams, setTeams] = useState<Team[]>([]);
  const [message, setMessage] = useState('');
  const [sendError, setSendError] = useState<string | null>(null);
  const [recipientPhone, setRecipientPhone] = useState('');
  const [attachment, setAttachment] = useState<File | null>(null);
  const [showEmojiBar, setShowEmojiBar] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [showAttachmentMenu, setShowAttachmentMenu] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [recordingError, setRecordingError] = useState<string | null>(null);
  const [recordedAudio, setRecordedAudio] = useState<File | null>(null);
  const [typingHint, setTypingHint] = useState('');
  const [isScrolledToBottom, setIsScrolledToBottom] = useState(true);
  const [unreadWhileScrolled, setUnreadWhileScrolled] = useState(0);
  const [savedReplies, setSavedReplies] = useState<Array<{ shortcut: string; message: string }>>([]);
  const [templates, setTemplates] = useState<Array<{
    id: string; name: string; content: string; type?: string;
    payload?: {
      // Legacy blocks format
      blocks?: Array<{ type: string; url?: string; caption?: string; mediaType?: string; [key: string]: unknown }>;
      category?: string;
      // Canonical format (new builder)
      body?: { text: string };
      header?: { type: string; url?: string; text?: string; filename?: string };
      footer?: { text: string };
      buttons?: Array<{ type: string; text: string; url?: string; phone_number?: string }>;
    };
  }>>([]);
  const [templateFollowUp, setTemplateFollowUp] = useState('');
  const [showTemplatePicker, setShowTemplatePicker] = useState(false);
  const [showSaveContactModal, setShowSaveContactModal] = useState(false);
  const [rightTab, setRightTab] = useState<RightPanelTab>('details');
  // Default the details panel open only where it docks inline (2xl+). On smaller
  // screens it overlays the chat, so start closed to avoid covering it on load.
  const [showRightPanel, setShowRightPanel] = useState(false);
  const panelMode = usePanelMode();
  const [panelW, setPanelW] = useState(PANEL_DEFAULT);
  const [resizing, setResizing] = useState(false);
  useEffect(() => {
    const saved = Number(localStorage.getItem(PANEL_KEY));
    if (saved) setPanelW(clampPanel(saved));
  }, []);
  const [isAssigning, setIsAssigning] = useState(false);
  const [peerTyping, setPeerTyping] = useState(false);
  const [replyTo, setReplyTo] = useState<{ id: string; body: string; quoted: QuotedInfo } | null>(null);
  const startReply = useCallback((m: Message) => {
    setReplyTo({ id: m.id, body: m.body || m.mediaCaption || '', quoted: describeQuoted(m as any) });
    textareaRef.current?.focus();
  }, []);
  const [forwardMessage, setForwardMessage] = useState<any | null>(null);
  // ── Message selection (WhatsApp: hold a message, tap more, act on them) ──
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set());
  const [msgReactOpen, setMsgReactOpen] = useState(false);
  const [confirmDeleteIds, setConfirmDeleteIds] = useState<string[] | null>(null);
  const selectingMsgs = selectedMsgIds.size > 0;
  // Selection owns a history entry, so the phone's Back gesture clears it
  // instead of leaving the chat.
  const msgSelectEntryRef = useRef(false);
  const clearMsgSelection = useCallback((viaHistory = true) => {
    setSelectedMsgIds(new Set());
    setMsgReactOpen(false);
    if (msgSelectEntryRef.current) {
      msgSelectEntryRef.current = false;
      if (viaHistory) window.history.back();
    }
  }, []);
  const startMsgSelection = useCallback((id: string) => {
    setSelectedMsgIds(new Set([id]));
    setMsgReactOpen(false);
    if (!msgSelectEntryRef.current) {
      msgSelectEntryRef.current = true;
      window.history.pushState(window.history.state, '', window.location.href);
    }
  }, []);
  const toggleMsgSelected = useCallback((id: string) => {
    setMsgReactOpen(false);
    setSelectedMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      if (next.size === 0 && msgSelectEntryRef.current) {
        msgSelectEntryRef.current = false;
        window.history.back();
      }
      return next;
    });
  }, []);
  useEffect(() => {
    const onPop = () => {
      if (!msgSelectEntryRef.current) return;
      msgSelectEntryRef.current = false;
      setSelectedMsgIds(new Set());
      setMsgReactOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && msgSelectEntryRef.current) clearMsgSelection(); };
    window.addEventListener('popstate', onPop);
    window.addEventListener('keydown', onKey);
    return () => { window.removeEventListener('popstate', onPop); window.removeEventListener('keydown', onKey); };
  }, [clearMsgSelection]);
  // A different chat starts with nothing selected.
  useEffect(() => () => clearMsgSelection(), [conversationId, clearMsgSelection]);
  const [showInteractiveComposer, setShowInteractiveComposer] = useState(false);
  const [showInteractiveSidebar, setShowInteractiveSidebar] = useState(false);
  const [paginationCursor, setPaginationCursor] = useState<string | null>(null);
  const [hasOlderMessages, setHasOlderMessages] = useState(false);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [isBotToggling, setIsBotToggling] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [slashIndex, setSlashIndex] = useState(0);

  // Global AI-bot master switch (synced live with the AI settings page).
  const { enabled: globalBotEnabled, saving: globalBotSaving, toggle: toggleGlobalBot } = useGlobalBot();
  const canToggleGlobalBot = isManager((session?.user as any)?.role);

  // Which model wrote each bot message, by WhatsApp message id (managers only).
  const [botModels, setBotModels] = useState<Record<string, string>>({});
  const botReplyCount = conversation?.botReplyCount ?? 0;
  useEffect(() => {
    if (!conversationId || !canToggleGlobalBot || !botReplyCount) return;
    let live = true;
    // The log row is saved just after the message goes out.
    const timer = setTimeout(() => {
      api.get(`/api/conversations/${conversationId}/bot/log`)
        .then((rows: Array<{ messageExternalId: string | null; model: string | null }>) => {
          if (live && Array.isArray(rows)) setBotModels(Object.fromEntries(rows.flatMap((r) => (r.messageExternalId && r.model ? [[r.messageExternalId, r.model]] : []))));
        })
        .catch(() => { /* a missing label is not worth an error */ });
    }, 800);
    return () => { live = false; clearTimeout(timer); };
  }, [conversationId, canToggleGlobalBot, botReplyCount]);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const emojiBarRef = useRef<HTMLDivElement>(null);
  const emojiButtonRef = useRef<HTMLButtonElement>(null);
  const attachmentMenuRef = useRef<HTMLDivElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<BlobPart[]>([]);
  const recordingStreamRef = useRef<MediaStream | null>(null);
  const recordingTimerRef = useRef<number | null>(null);
  /** What to do with the recording once the recorder has flushed it. */
  const afterStopRef = useRef<'preview' | 'send' | 'discard'>('preview');
  const sendMessageRef = useRef<(media?: File) => Promise<void>>(async () => {});
  const [recordingStream, setRecordingStream] = useState<MediaStream | null>(null);
  const canDeleteChat = useCanDeleteChats();
  const [deleteTarget, setDeleteTarget] = useState<DeleteChatTarget | null>(null);

  // Keep the last-seen state of this chat for the next time it opens. Messages
  // still being sent are left out so a reopen never shows a stale "sending".
  useEffect(() => {
    if (!conversationId || !conversation || conversation.id !== conversationId) return;
    remember(chatCacheKey(conversationId), {
      ...conversation,
      messages: (conversation.messages ?? []).filter((m) => !String(m.id).startsWith('optimistic-')),
    });
  }, [conversation, conversationId]);

  const isLoadingOlderRef = useRef(false);
  const isAtBottomRef = useRef(true);

  const fetchConversation = useCallback(async () => {
    if (!conversationId) return;
    try {
      const [convData, msgsData] = await Promise.all([
        api.get(`/api/conversations/${conversationId}`),
        api.get(`/api/conversations/${conversationId}/messages?limit=50`),
      ]);
      if (convData) {
        const { messages: _strippedMsgs, ...conversationMeta } = convData;
        setConversation({ ...conversationMeta, messages: msgsData?.messages ?? [] });
        setPaginationCursor(msgsData?.nextCursor ?? null);
        setHasOlderMessages(Boolean(msgsData?.hasMore));
      } else {
        setConversation(null);
        onConversationNotFound?.();
      }
    } catch {
      setConversation(null);
    }
  }, [conversationId, onConversationNotFound]);

  const loadOlderMessages = useCallback(async () => {
    if (!conversationId || !hasOlderMessages || isLoadingOlderRef.current || !paginationCursor) return;
    isLoadingOlderRef.current = true;
    setIsLoadingOlder(true);
    const el = scrollContainerRef.current;
    const prevScrollHeight = el?.scrollHeight ?? 0;
    try {
      const data = await api.get(`/api/conversations/${conversationId}/messages?limit=50&cursor=${encodeURIComponent(paginationCursor)}`);
      if (data?.messages?.length) {
        setConversation((prev) => prev ? { ...prev, messages: prependOlder(data.messages, prev.messages) } : prev);
        setPaginationCursor(data.nextCursor ?? null);
        setHasOlderMessages(Boolean(data.hasMore));
        requestAnimationFrame(() => {
          const container = scrollContainerRef.current;
          if (container) container.scrollTop = container.scrollHeight - prevScrollHeight;
        });
      }
    } catch {
      // silent — user can scroll up again to retry
    } finally {
      isLoadingOlderRef.current = false;
      setIsLoadingOlder(false);
    }
  }, [conversationId, hasOlderMessages, paginationCursor]);

  const activeChatRef = useRef(conversationId);
  activeChatRef.current = conversationId;

  /** Go to a message and flash it, loading older history if it isn't here yet. */
  const jumpToMessage = useCallback(async (id: string) => {
    const find = () => scrollContainerRef.current?.querySelector<HTMLElement>(`[data-mid="${CSS.escape(id)}"]`) ?? null;
    let row = find();
    if (!row && conversationId && paginationCursor && !isLoadingOlderRef.current) {
      isLoadingOlderRef.current = true;
      setIsLoadingOlder(true);
      try {
        let cursor: string | null = paginationCursor;
        let older: Message[] = [];
        let found = false;
        for (let page = 0; cursor && !found && page < 10; page++) {
          const data: any = await api.get(`/api/conversations/${conversationId}/messages?limit=100&cursor=${encodeURIComponent(cursor)}`);
          if (activeChatRef.current !== conversationId) return;
          older = [...(data?.messages ?? []), ...older];
          cursor = data?.nextCursor ?? null;
          found = older.some((m) => m.id === id);
        }
        if (found) {
          isAtBottomRef.current = false;
          setConversation((prev) => (prev ? { ...prev, messages: prependOlder(older, prev.messages) } : prev));
          setPaginationCursor(cursor);
          setHasOlderMessages(Boolean(cursor));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          row = find();
        }
      } catch { /* falls through to the notice below */ } finally {
        isLoadingOlderRef.current = false;
        setIsLoadingOlder(false);
      }
    }
    const pane = scrollContainerRef.current;
    if (!row || !pane) { toast.info(t('message.quoteNotFound')); return; }
    const top = pane.scrollTop + row.getBoundingClientRect().top - pane.getBoundingClientRect().top;
    const far = Math.abs(top - pane.scrollTop) > pane.clientHeight * 4;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    pane.scrollTo({ top: top - Math.max(16, (pane.clientHeight - row.offsetHeight) / 2), behavior: far || calm ? 'auto' : 'smooth' });
    row.classList.remove('msg-flash');
    void row.offsetWidth;
    row.classList.add('msg-flash');
    const flashed = row;
    setTimeout(() => flashed.classList.remove('msg-flash'), 1800);
  }, [conversationId, paginationCursor, toast, t]);

  const markAsRead = useCallback(() => {
    if (!conversationId) return;
    useNotificationStore.getState().clearConversation(conversationId);
    api.put(`/api/conversations/${conversationId}/read`, {}).catch(() => {});
  }, [conversationId]);

  // While this chat is on screen, anything that arrives for it is already seen.
  // Coming back to the tab counts as opening it again.
  useEffect(() => {
    if (!conversationId) return;
    const store = useNotificationStore.getState();
    store.setActiveConversation(conversationId);
    const onVisible = () => { if (document.visibilityState === 'visible') markAsRead(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      if (useNotificationStore.getState().activeConversationId === conversationId) store.setActiveConversation(null);
    };
  }, [conversationId, markAsRead]);

  const fetchAgents = useCallback(async () => {
    try {
      const data = await api.getCached('/api/teams/agents');
      setAgents(Array.isArray(data) ? data : []);
    } catch {
      setAgents([]);
    }
  }, []);

  const fetchTeams = useCallback(async () => {
    const role = (session?.user as any)?.role ?? '';
    const isAdmin = isManager(role);
    try {
      if (isAdmin) {
        const data = await api.getCached('/api/teams/all');
        setTeams(Array.isArray(data) ? data : []);
      } else {
        const data = await api.getCached('/api/teams');
        if (data?.team) setTeams([data.team]);
      }
    } catch {
      setTeams([]);
    }
  }, [session]);

  const fetchSavedReplies = useCallback(async () => {
    try {
      const data = await api.getCached('/api/saved-replies');
      setSavedReplies(Array.isArray(data) ? data : []);
    } catch {
      setSavedReplies([]);
    }
  }, []);

  const fetchTemplates = useCallback(async () => {
    try {
      const data = await api.getCached('/api/templates');
      setTemplates(Array.isArray(data) ? data : []);
    } catch {
      setTemplates([]);
    }
  }, []);

  useEffect(() => {
    if (conversationId) {
      // Show what we had for this chat straight away; fetchConversation then
      // replaces it with the latest. A blank screen on every open is what made
      // the inbox feel like a website.
      setConversation(peek<Conversation>(chatCacheKey(conversationId)) ?? null);
      // Every chat opens at its newest message, as WhatsApp does. The flag is a
      // ref, so without this reset a chat inherited "scrolled up" from the last
      // one and opened at the top of its history.
      isAtBottomRef.current = true;
      setIsScrolledToBottom(true);
      setUnreadWhileScrolled(0);
      setPaginationCursor(null);
      setHasOlderMessages(false);
      fetchConversation();
      markAsRead();
    }
    fetchAgents();
    fetchTeams();
    fetchSavedReplies();
    fetchTemplates();
  }, [conversationId, fetchConversation, fetchSavedReplies, fetchTemplates, fetchAgents, fetchTeams, markAsRead]);

  useEffect(() => {
    if (conversation?.contact?.phone) setRecipientPhone(conversation.contact.phone);
  }, [conversation?.contact?.phone]);

  // Notify conversation list to refetch when contact details change
  useEffect(() => {
    if (!conversation?.contact) return;
    try {
      window.dispatchEvent(new Event('conversations:refetch'));
    } catch {}
  }, [conversation?.contact?.id, conversation?.contact?.name]);

  useEffect(() => {
    // Scroll the pane itself — scrollIntoView also scrolls the page on iOS.
    const el = scrollContainerRef.current;
    if (isAtBottomRef.current && el) el.scrollTop = el.scrollHeight;
    // isScrolledToBottom intentionally excluded: we only auto-scroll when messages
    // arrive, not when the user manually scrolls to the bottom.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [conversation?.messages?.length]);

  // Photos and videos finish loading after the text and push the chat taller,
  // which left a just-opened chat parked mid-history. While the reader is at the
  // newest message, keep them there as media arrives. (`load` doesn't bubble, so
  // listen in the capture phase.)
  const hasConversation = conversation != null;
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const keepPinned = () => {
      if (isAtBottomRef.current) el.scrollTop = el.scrollHeight;
    };
    el.addEventListener('load', keepPinned, true);
    el.addEventListener('loadedmetadata', keepPinned, true);
    // The keyboard shrinks the pane: stay on the newest message, as WhatsApp does.
    const ro = new ResizeObserver(keepPinned);
    ro.observe(el);
    return () => {
      el.removeEventListener('load', keepPinned, true);
      el.removeEventListener('loadedmetadata', keepPinned, true);
      ro.disconnect();
    };
    // Re-attach once the message list exists (it isn't rendered while loading).
  }, [conversationId, hasConversation]);

  const scrollToBottom = useCallback(() => {
    isAtBottomRef.current = true;
    const el = scrollContainerRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    setIsScrolledToBottom(true);
    setUnreadWhileScrolled(0);
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (attachmentMenuRef.current && !attachmentMenuRef.current.contains(e.target as Node))
        setShowAttachmentMenu(false);
    };
    if (showAttachmentMenu) {
      document.addEventListener('mousedown', handleClickOutside);
      return () => document.removeEventListener('mousedown', handleClickOutside);
    }
  }, [showAttachmentMenu]);

  useEffect(() => {
    if (!showTemplatePicker) return;
    const handler = (e: MouseEvent) => {
      const el = document.getElementById('template-picker-container');
      if (el && !el.contains(e.target as Node)) setShowTemplatePicker(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showTemplatePicker]);

  useEffect(() => {
    return () => {
      if (recordingTimerRef.current) window.clearInterval(recordingTimerRef.current);
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 140)}px`;
  }, [message]);

  // Open the details panel by default only where it docks inline (2xl+),
  // so it never overlays the chat on load on smaller screens.
  useEffect(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(min-width: 1536px)').matches) {
      setShowRightPanel(true);
    }
  }, []);

  useSocket('message:new', useCallback((data: any) => {
    if (data.conversationId !== conversationId) return;
    if (data.message) {
      setConversation((prev) => {
        if (!prev) return prev;
        const msgs = prev.messages ?? [];
        // If the server message already exists, ignore
        if (msgs.some((m) => m.id === data.message.id)) return prev;

        // Try to find an optimistic placeholder to replace:
        const optimisticIdx = msgs.findIndex((m: any) => {
          // Precise: match by clientId (best — avoids all false positives)
          if (data.message.clientId && (m as any).clientId === data.message.clientId) return true;
          if (!m.id?.toString().startsWith?.('optimistic-')) return false;
          // Fallback: exact body text match for optimistic placeholders
          if (m.body && data.message.body && m.body === data.message.body) return true;
          // Fallback: attachment placeholder like "[filename.ext]"
          if (m.body && m.body.startsWith('[') && m.body.endsWith(']')) {
            const inner = m.body.slice(1, -1);
            if (data.message.mediaFileName && data.message.mediaFileName === inner) return true;
          }
          return false;
        });
        let next: any[];
        if (optimisticIdx !== -1) {
          // replace optimistic with real message
          next = [...msgs];
          next[optimisticIdx] = settle(data.message, msgs[optimisticIdx]);
        } else {
          next = [...msgs, data.message];
        }
        next.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        return { ...prev, messages: next };
      });
      setIsScrolledToBottom((atBottom) => {
        if (!atBottom && data.message.direction === 'INBOUND') {
          setUnreadWhileScrolled((n) => n + 1);
        }
        return atBottom;
      });
      // Notify conversation list about the new/updated message so sidebar updates in-place
      try {
        window.dispatchEvent(new CustomEvent('conversation:message', {
          detail: {
            conversationId,
            message: data.message,
          },
        }));
      } catch {}
    }
    markAsRead();
  }, [conversationId, markAsRead]));

  useSocket('conversation:updated', useCallback((data: any) => {
    if (data.conversationId !== conversationId) return;
    setConversation((prev) => {
      if (!prev) return prev;
      const { conversationId: _id, ...fields } = data;
      return { ...prev, ...fields };
    });
  }, [conversationId]));

  useSocket('message:deleted', useCallback((data: { conversationId: string; messageIds: string[] }) => {
    if (data.conversationId !== conversationId || !Array.isArray(data.messageIds)) return;
    const gone = new Set(data.messageIds);
    setConversation((prev) => (prev ? { ...prev, messages: (prev.messages ?? []).filter((m) => !gone.has(m.id)) } : prev));
    setSelectedMsgIds((prev) => {
      if (![...prev].some((id) => gone.has(id))) return prev;
      return new Set([...prev].filter((id) => !gone.has(id)));
    });
  }, [conversationId]));

  useSocket('message:reaction', useCallback((data: { conversationId: string; messageId: string; reactions: any[] }) => {
    if (data.conversationId !== conversationId) return;
    setConversation((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        messages: prev.messages?.map((m) =>
          m.id === data.messageId ? { ...m, reactions: data.reactions } : m
        ),
      };
    });
  }, [conversationId]));

  useSocket('message:status', useCallback((data: { conversationId: string; messageId: string; status: string; error?: string }) => {
    if (data.conversationId !== conversationId) return;
    setConversation((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        messages: prev.messages?.map((m) =>
          m.id === data.messageId ? { ...m, status: data.status as any, ...(data.error ? { errorReason: data.error } : {}) } : m
        ),
      };
    });
  }, [conversationId]));

  // Peer typing indicator (other agents typing in this conversation)
  useSocket('typing:start', useCallback((data: { conversationId: string }) => {
    if (data.conversationId === conversationId) setPeerTyping(true);
  }, [conversationId]));

  useSocket('typing:stop', useCallback((data: { conversationId: string }) => {
    if (data.conversationId === conversationId) setPeerTyping(false);
  }, [conversationId]));

  // ── Modern real-time path: crm:event (message.created) ────────────────────
  // This is the reliable backup path. useRealtimeSync already handles these
  // events to update the Zustand store; we duplicate the handling here so
  // ChatWindow's local state is also updated immediately without a re-fetch.
  useSocket('crm:event', useCallback((event: any) => {
    if (event.type !== 'message.created') return;
    const dto = event.payload?.message;
    if (!dto || dto.conversationId !== conversationId) return;

    const newMsg = dtoToMsg(dto);

    setConversation((prev) => {
      if (!prev) return prev;
      const msgs = prev.messages ?? [];
      if (msgs.some((m) => m.id === newMsg.id)) return prev;

      // Reconcile against an optimistic placeholder by clientId
      const optimisticIdx = msgs.findIndex((m: any) =>
        newMsg.clientId && m.clientId === newMsg.clientId,
      );
      let next: any[];
      if (optimisticIdx !== -1) {
        next = [...msgs];
        next[optimisticIdx] = settle(newMsg, msgs[optimisticIdx]);
      } else {
        next = [...msgs, newMsg];
      }
      next.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      return { ...prev, messages: next };
    });

    setIsScrolledToBottom((atBottom) => {
      if (!atBottom && dto.direction === 'inbound') {
        setUnreadWhileScrolled((n) => n + 1);
      }
      return atBottom;
    });

    // Notify conversation list sidebar
    try {
      window.dispatchEvent(new CustomEvent('conversation:message', {
        detail: { conversationId, message: newMsg },
      }));
    } catch {}

    markAsRead();
  }, [conversationId, markAsRead]));

  // ── Socket reconnect: refetch to catch messages missed while disconnected ──
  useEffect(() => {
    if (!conversationId) return;
    const s = getSocket();
    let connectedOnce = s.connected;

    function handleConnect() {
      if (connectedOnce) {
        // This is a RE-connect (not the initial connect); refetch to fill the gap.
        fetchConversation();
      }
      connectedOnce = true;
    }

    s.on('connect', handleConnect);
    return () => { s.off('connect', handleConnect); };
  }, [conversationId, fetchConversation]);

  // Polling fallback — ensures messages appear even when the socket isn't delivering events.
  // Runs every 5 s while the tab is visible; merges new messages without discarding older
  // loaded pages or pending optimistic placeholders.
  const pollForNewMessages = useCallback(async () => {
    if (!conversationId) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    try {
      const data = await api.get(`/api/conversations/${conversationId}/messages?limit=30`);
      if (!data?.messages?.length) return;
      setConversation((prev) => {
        if (!prev) return prev;
        let msgs = [...(prev.messages ?? [])];
        let changed = false;
        for (const newMsg of data.messages) {
          if (msgs.some((m) => m.id === newMsg.id)) continue;
          // Replace optimistic placeholder if present (same logic as the socket handler)
          const optIdx = msgs.findIndex((m: any) => {
            if (!m.id?.toString().startsWith('optimistic-')) return false;
            if (newMsg.clientId && m.clientId === newMsg.clientId) return true;
            if (m.body && newMsg.body && m.body === newMsg.body) return true;
            return false;
          });
          if (optIdx !== -1) {
            msgs = [...msgs];
            msgs[optIdx] = settle(newMsg, msgs[optIdx]);
          } else {
            msgs = [...msgs, newMsg];
          }
          changed = true;
        }
        if (!changed) return prev;
        msgs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
        return { ...prev, messages: msgs };
      });
    } catch {}
  }, [conversationId]);

  // Poll fast only while the socket is down; when it is up, events deliver new
  // messages and the reconnect handler fills gaps, so a slow safety net is enough.
  // A 5 s poll in every open chat was the bulk of the database's egress.
  useEffect(() => {
    if (!conversationId) return;
    let lastPoll = Date.now();
    const id = setInterval(() => {
      const interval = getSocket().connected ? 60_000 : 5000;
      if (Date.now() - lastPoll < interval) return;
      lastPoll = Date.now();
      void pollForNewMessages();
    }, 5000);
    return () => clearInterval(id);
  }, [conversationId, pollForNewMessages]);

  const contactName = useMemo(
    () => conversation?.contact?.name || formatPhone(conversation?.contact?.phone) || t('window.unknownContact'),
    [conversation?.contact?.name, conversation?.contact?.phone],
  );
  const contactPhone = useMemo(
    () => formatPhone(conversation?.contact?.phone),
    [conversation?.contact?.phone],
  );
  const contactId = conversation?.contact?.id;
  const contactAvatar = conversation?.contact?.customFields?.avatarUrl;
  const messages = conversation?.messages ?? [];
  const messageIndex = useMemo(() => {
    const byId = new Map<string, Message>();
    for (const m of conversation?.messages ?? []) byId.set(m.id, m);
    return byId;
  }, [conversation?.messages]);

  /** What a reply points at: the loaded message, else the server's copy, else what WhatsApp told us. */
  const quotedFor = (msg: Message): QuotedInfo | null => {
    const original = (msg.replyToId && messageIndex.get(msg.replyToId)) || msg.quoted;
    if (original) return describeQuoted(original as any);
    if (!msg.replyToId && !msg.quotedFrom) return null;
    const phone = (conversation?.contact?.phone ?? '').replace(/\D/g, '');
    return {
      id: msg.replyToId ?? null,
      fromMe: msg.quotedFrom && phone ? msg.quotedFrom !== phone : null,
      kind: 'text',
      text: msg.replyToBody ?? '',
    };
  };
  const isOpen = conversation?.status === 'OPEN';
  const statusLabel = conversation?.status?.toLowerCase() || 'unknown';
  const recordingLabel = formatDuration(recordingSeconds || 0) || '0:00';

  const handleAssignAgent = async (agentId: string) => {
    if (!conversationId) return;
    setIsAssigning(true);
    try {
      await api.put(`/api/conversations/${conversationId}/assign`, { agentId: agentId || null });
      // socket conversation:updated handles state update
    } finally {
      setIsAssigning(false);
    }
  };

  const handleAssignTeam = async (teamId: string) => {
    if (!conversationId) return;
    setIsAssigning(true);
    try {
      await api.put(`/api/conversations/${conversationId}/assign-team`, { teamId: teamId || null });
      // socket conversation:updated handles state update
    } finally {
      setIsAssigning(false);
    }
  };

  const handlePipelineChange = async (pipeline: string) => {
    if (!conversationId) return;
    await api.put(`/api/conversations/${conversationId}/pipeline`, { pipeline: pipeline || null });
    // socket conversation:updated handles state update
  };

  const handleStatusChange = async (status: string) => {
    if (!conversationId) return;
    await api.put(`/api/conversations/${conversationId}/status`, { status });
    // socket conversation:updated handles state update
  };

  const setBotOverride = async (botOverride: boolean | null) => {
    if (!conversationId || !conversation || isBotToggling) return;
    setIsBotToggling(true);
    try {
      const result = await api.put(`/api/conversations/${conversationId}/bot`, { botOverride });
      if (result) setConversation((prev) => prev ? { ...prev, botEnabled: result.botEnabled, botOverride: result.botOverride, botPausedUntil: result.botPausedUntil } : prev);
    } finally {
      setIsBotToggling(false);
    }
  };

  const markBotReviewed = async () => {
    if (!conversationId || isReviewing) return;
    setIsReviewing(true);
    try {
      const result = await api.put(`/api/conversations/${conversationId}/bot/reviewed`, {});
      setConversation((prev) => prev && prev.id === conversationId ? { ...prev, ...result } : prev);
    } catch {
      toast.error(t('list.reviewError'));
    } finally {
      setIsReviewing(false);
    }
  };

  const handleBotResume = async () => {
    if (!conversationId || isBotToggling) return;
    setIsBotToggling(true);
    try {
      const result = await api.put(`/api/conversations/${conversationId}/bot/resume`, {});
      if (result) setConversation((prev) => prev ? { ...prev, botPausedUntil: result.botPausedUntil } : prev);
    } finally {
      setIsBotToggling(false);
    }
  };

  const emitTyping = useCallback((isTyping: boolean) => {
    if (!conversationId) return;
    try {
      const socket = getSocket();
      socket.emit(isTyping ? 'typing:start' : 'typing:stop', { conversationId });
    } catch { /* socket might not be ready */ }
  }, [conversationId]);

  const handleMessageChange = useCallback((e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setMessage(e.target.value);
    // Emit typing start; auto-stop after 3 seconds of inactivity
    emitTyping(true);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => emitTyping(false), 3000);
  }, [emitTyping]);

  const insertEmoji = (emoji: string) => {
    const cursorPos = textareaRef.current?.selectionStart || message.length;
    const nextValue = message.slice(0, cursorPos) + emoji + message.slice(cursorPos);
    setMessage(nextValue);
    window.setTimeout(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(cursorPos + emoji.length, cursorPos + emoji.length);
    }, 0);
  };

  const openAttachmentPicker = (accept: string) => {
    if (!fileInputRef.current) return;
    fileInputRef.current.accept = accept;
    fileInputRef.current.click();
  };

  /**
   * Stop the recorder. `preview` keeps the note to listen to first, `send`
   * sends it straight away (WhatsApp's send-while-recording), `discard` drops it.
   */
  const stopRecording = useCallback((then: 'preview' | 'send' | 'discard' = 'preview') => {
    if (recordingTimerRef.current) {
      window.clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    afterStopRef.current = then;
    setIsRecording(false);
    const recorder = mediaRecorderRef.current;
    // The mic is released in onstop, after the recorder has flushed its last chunk.
    if (recorder && recorder.state !== 'inactive') recorder.stop();
    else {
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
    }
    setRecordingStream(null);
  }, []);

  // ── Hold to record (WhatsApp on a phone) ───────────────────────────────────
  // Press and hold the mic: it records while held and sends on release; slide
  // toward the start to cancel. A quick tap instead leaves it recording
  // hands-free, with stop / preview / send on screen.
  const [holdRec, setHoldRec] = useState<{ slide: number } | null>(null);
  const holdRecRef = useRef<{ mode: 'idle' | 'pending' | 'hold'; x: number; timer: number | null; cleanup: (() => void) | null }>({ mode: 'idle', x: 0, timer: null, cleanup: null });
  useEffect(() => () => { holdRecRef.current.cleanup?.(); }, []);
  const CANCEL_SLIDE = 110;

  const onMicPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const h = holdRecRef.current;
    h.cleanup?.();
    h.mode = 'pending';
    h.x = e.clientX;
    void startRecording();
    h.timer = window.setTimeout(() => {
      if (h.mode !== 'pending') return;
      h.mode = 'hold';
      setHoldRec({ slide: 0 });
    }, 260);
    const towardStart = (x: number) => (isRTL ? x - h.x : h.x - x);
    const onMove = (ev: PointerEvent) => {
      if (h.mode !== 'hold') return;
      const slide = Math.max(0, towardStart(ev.clientX));
      if (slide > CANCEL_SLIDE) {
        try { navigator.vibrate?.([8, 40, 8]); } catch { /* unsupported */ }
        finish();
        stopRecording('discard');
        setRecordedAudio(null);
        setRecordingSeconds(0);
        return;
      }
      setHoldRec({ slide });
    };
    const onUp = () => {
      const held = h.mode === 'hold';
      finish();
      if (held) stopRecording('send');
      // A tap: keep recording hands-free.
    };
    const finish = () => {
      if (h.timer) { window.clearTimeout(h.timer); h.timer = null; }
      h.mode = 'idle';
      setHoldRec(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      h.cleanup = null;
    };
    h.cleanup = finish;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const discardVoice = useCallback(() => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') stopRecording('discard');
    setRecordedAudio(null);
    setRecordingSeconds(0);
  }, [stopRecording]);

  const startRecording = useCallback(async () => {
    setRecordingError(null);
    setSendError(null);
    setRecordedAudio(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setRecordingError(t('window.audioNotSupported'));
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const mimeType = getPreferredAudioMimeType();
      const recorder = MediaRecorder.isTypeSupported?.(mimeType) ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recordingChunksRef.current = [];
      mediaRecorderRef.current = recorder;
      recordingStreamRef.current = stream;
      afterStopRef.current = 'preview';
      setRecordingStream(stream);
      setRecordingSeconds(0);
      setIsRecording(true);
      try { navigator.vibrate?.(15); } catch { /* unsupported */ }
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((track) => track.stop());
        if (recordingStreamRef.current === stream) recordingStreamRef.current = null;
        const then = afterStopRef.current;
        afterStopRef.current = 'preview';
        const chunks = recordingChunksRef.current;
        recordingChunksRef.current = [];
        mediaRecorderRef.current = null;
        if (then === 'discard' || chunks.length === 0) return;
        const mt = (recorder.mimeType || mimeType || 'audio/webm').split(';')[0];
        const blob = new Blob(chunks, { type: mt });
        const extension = mt.includes('ogg') ? 'ogg' : mt.includes('mp4') || mt.includes('aac') ? 'm4a' : 'webm';
        const file = new File([blob], `voice-note-${Date.now()}.${extension}`, { type: mt });
        if (then === 'send') void sendMessageRef.current(file);
        else setRecordedAudio(file);
      };
      recordingTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((current) => current + 1);
      }, 1000);
      // Chunks every second, so a recording is never lost to one missing flush.
      recorder.start(1000);
    } catch (error) {
      console.error('Recording failed:', error);
      recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
      recordingStreamRef.current = null;
      setRecordingStream(null);
      setRecordingError(t('window.micPermissionError'));
      setIsRecording(false);
    }
  }, [t]);

  // Leaving the chat drops an unfinished recording, as WhatsApp does.
  useEffect(() => () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      afterStopRef.current = 'discard';
      try { mediaRecorderRef.current.stop(); } catch { /* already stopped */ }
    }
    if (recordingTimerRef.current) { window.clearInterval(recordingTimerRef.current); recordingTimerRef.current = null; }
    recordingStreamRef.current?.getTracks().forEach((track) => track.stop());
    recordingStreamRef.current = null;
    setIsRecording(false);
    setRecordingStream(null);
    setRecordedAudio(null);
    setRecordingSeconds(0);
  }, [conversationId]);

  const sendMessage = async (override?: File) => {
    const targetPhone = recipientPhone || conversation?.contact?.phone;
    if (!targetPhone) return;
    const media: File | null = override ?? attachment ?? recordedAudio ?? null;
    // WhatsApp audio carries no caption: typed text stays in the box for its own message.
    const audioOnly = !!media && media.type.startsWith('audio/');
    if (!message.trim() && !media) return;
    const clientId = crypto.randomUUID();
    const optimisticId = `optimistic-${clientId}`;
    try {
      setSendError(null);
      setIsSending(true);
      let finalMessage = audioOnly ? '' : message.trim();
      if (finalMessage.startsWith('/')) {
        const shortcut = finalMessage.split(/\s+/)[0];
        const match = savedReplies.find((reply) => reply.shortcut === shortcut);
        if (match) {
          const contactName = conversation?.contact?.name ?? '';
          const contactPhone = conversation?.contact?.phone ?? '';
          finalMessage = match.message.replace(/\{\{(\w+)\}\}/g, (_: string, k: string) => {
            if (k === 'name') return contactName;
            if (k === 'phone') return contactPhone;
            return '';
          });
          setTypingHint(`Expanded ${shortcut}`);
        }
      }
      // Optimistic: show message immediately
      const attachMime = media?.type ?? '';
      const optimisticMediaType: Message['type'] = attachMime.startsWith('image/')
        ? 'IMAGE' : attachMime.startsWith('video/')
        ? 'VIDEO' : attachMime.startsWith('audio/')
        ? 'AUDIO' : media
        ? 'DOCUMENT' : undefined;
      const optimisticBlobUrl = media &&
        (optimisticMediaType === 'IMAGE' || optimisticMediaType === 'VIDEO' || optimisticMediaType === 'AUDIO')
          ? URL.createObjectURL(media)
          : null;
      const optimisticMsg: Message & { clientId?: string } = {
        id: optimisticId,
        clientId,
        fromMe: true,
        direction: 'OUTBOUND',
        body: optimisticMediaType ? (finalMessage ?? '') : finalMessage,
        type: optimisticMediaType,
        mediaUrl: optimisticBlobUrl,
        mediaMimeType: attachMime || null,
        mediaFileName: media?.name ?? null,
        mediaCaption: optimisticMediaType ? (finalMessage ?? '') : undefined,
        status: 'PROCESSED',
        timestamp: new Date().toISOString(),
        replyToId: replyTo?.id ?? null,
        replyToBody: replyTo?.body ?? null,
      };
      setConversation((prev) => {
        if (!prev) return prev;
        return { ...prev, messages: [...(prev.messages ?? []), optimisticMsg] };
      });
      try {
        window.dispatchEvent(new CustomEvent('conversation:message', {
          detail: {
            conversationId,
            message: {
              id: optimisticMsg.id,
              body: optimisticMsg.body,
              fromMe: optimisticMsg.fromMe,
              timestamp: optimisticMsg.timestamp,
              status: optimisticMsg.status,
            },
          },
        }));
      } catch {}
      const pendingFollowUp = templateFollowUp;
      if (!audioOnly) setMessage('');
      if (media && media === attachment) setAttachment(null);
      setRecordedAudio(null);
      setRecordingSeconds(0);
      setReplyTo(null);
      setTemplateFollowUp('');
      setShowEmojiBar(false);
      setShowAttachmentMenu(false);
      setTypingHint('');
      emitTyping(false);
      if (typingTimerRef.current) { clearTimeout(typingTimerRef.current); typingTimerRef.current = null; }
      if (media) {
        const caption = finalMessage;
        const formData = new FormData();
        formData.append('phone', targetPhone);
        formData.append('message', caption);
        formData.append('mediaCaption', caption);
        formData.append('media', media);
        formData.append('clientId', clientId);
        if (replyTo) {
          formData.append('replyToId', replyTo.id);
          formData.append('replyToBody', replyTo.body);
        }
        await apiForm(`/api/conversations/${conversationId}/reply`, formData);
        if (pendingFollowUp.trim()) {
          await api.post(`/api/conversations/${conversationId}/reply`, {
            phone: targetPhone,
            message: pendingFollowUp.trim(),
          });
        }
      } else {
        await api.post(`/api/conversations/${conversationId}/reply`, {
          phone: targetPhone,
          message: finalMessage,
          clientId,
          ...(replyTo ? { replyToId: replyTo.id, replyToBody: replyTo.body } : {}),
        });
      }
      // Keep optimistic message in place — socket 'message:new' will replace it smoothly.
    } catch (error: any) {
      // Remove optimistic message on failure
      setConversation((prev) => {
        if (!prev) return prev;
        return { ...prev, messages: (prev.messages ?? []).filter((m) => m.id !== optimisticId) };
      });

      // Handle warm-up daily limit errors (HTTP 429)
      if (error?.status === 429 && error?.data?.code === 'WARMUP_DAILY_LIMIT') {
        const { sent, limit, dayNumber, fullyUnlockedAt } = error.data;
        const unlockDate = fullyUnlockedAt ? new Date(fullyUnlockedAt).toLocaleDateString() : 'N/A';
        const errorMsg = `Daily limit reached: ${sent}/${limit} messages sent today. Resets at midnight. (Day ${dayNumber} of 15 warm-up — full capacity on ${unlockDate})`;
        toast.warning(errorMsg);
        setSendError(errorMsg);
      } else {
        const errorMsg = error instanceof Error ? error.message : t('window.failedToSend');
        setSendError(errorMsg);
      }
    } finally {
      setIsSending(false);
    }
  };

  sendMessageRef.current = sendMessage;

  const sendSidebarMessage = useCallback(async (msg: SidebarMessage) => {
    if (!conversationId) return;
    const targetPhone = recipientPhone || conversation?.contact?.phone || '';
    if (!targetPhone) return;
    const optimisticId = `optimistic-${Date.now()}`;
    const clientId = `client-${Date.now()}`;
    setConversation((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        messages: [...(prev.messages ?? []), {
          id: optimisticId,
          clientId,
          fromMe: true,
          direction: 'OUTBOUND' as const,
          body: msg.text,
          status: 'PROCESSED',
          timestamp: new Date().toISOString(),
        }],
      };
    });
    try {
      await api.post(`/api/conversations/${conversationId}/reply`, {
        phone: targetPhone,
        message: msg.text,
        clientId,
      });
    } catch {
      setConversation((prev) => {
        if (!prev) return prev;
        return { ...prev, messages: (prev.messages ?? []).filter((m) => m.id !== optimisticId) };
      });
    }
  }, [conversationId, recipientPhone, conversation?.contact?.phone]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const handleAttachmentChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const picked = input.files?.[0] || null;
    setRecordedAudio(null);
    setShowAttachmentMenu(false);
    if (!picked) { setAttachment(null); return; }
    try {
      // Photos are shrunk to WhatsApp quality and every file is checked against
      // WhatsApp's limits here, before anything is uploaded.
      const file = await prepareUpload(picked);
      setSendError(null);
      setAttachment(file);
      if (file.type.startsWith('audio/')) setTypingHint(t('window.audioAttachmentReady'));
    } catch (err) {
      setAttachment(null);
      setSendError(err instanceof Error ? err.message : String(err));
    } finally {
      input.value = ''; // picking the same file again should still fire
    }
  };

  // Asks first (see the dialog near the end), then removes from the CRM.
  const handleDeleteMessage = (messageId: string) => setConfirmDeleteIds([messageId]);

  const deleteMessages = async (ids: string[]) => {
    if (!conversationId || ids.length === 0) return;
    const gone = new Set(ids);
    const backup = conversation?.messages ?? [];
    const remaining = backup.filter((m) => !gone.has(m.id));
    setConversation((prev) => (prev ? { ...prev, messages: (prev.messages ?? []).filter((m) => !gone.has(m.id)) } : prev));
    clearMsgSelection();

    const serverIds = ids.filter((id) => !id.startsWith('optimistic-'));
    try {
      if (serverIds.length === 1) await api.delete(`/api/conversations/${conversationId}/messages/${serverIds[0]}`);
      else if (serverIds.length > 1) await api.post(`/api/conversations/${conversationId}/messages/bulk-delete`, { ids: serverIds });
      const last = remaining.slice(-1)[0] ?? null;
      try {
        if (last) window.dispatchEvent(new CustomEvent('conversation:message', { detail: { conversationId, message: last } }));
        else window.dispatchEvent(new Event('conversations:refetch'));
      } catch { /* list refreshes on its own */ }
      toast.success(t('window.messagesDeleted', { count: ids.length }));
    } catch {
      setConversation((prev) => (prev ? { ...prev, messages: backup } : prev));
      toast.error(t('window.failedToDelete'));
    }
  };

  const reactToMessage = async (messageId: string, emoji: string) => {
    if (!conversationId) return;
    clearMsgSelection();
    try {
      const reactions = await api.post<any[]>(`/api/conversations/${conversationId}/messages/${messageId}/reactions`, { emoji });
      if (Array.isArray(reactions)) {
        setConversation((prev) => (prev ? { ...prev, messages: prev.messages?.map((m) => (m.id === messageId ? { ...m, reactions } : m)) } : prev));
      }
    } catch { /* the reaction socket event or next load will catch up */ }
  };

  // ── Saved replies as slash commands ──────────────────────────────────────
  // "/" opens the matching saved replies above the composer, so a shortcut no
  // longer has to be remembered exactly to be useful.
  const slashQuery = message.startsWith('/') && !/\s/.test(message) ? message.slice(1).toLowerCase() : null;
  const slashMatches = slashQuery === null ? [] : savedReplies
    .filter((r) => r.shortcut.toLowerCase().replace(/^\//, '').includes(slashQuery))
    .slice(0, 6);
  const expandReply = (text: string) => text.replace(/\{\{(\w+)\}\}/g, (_: string, k: string) => {
    if (k === 'name') return conversation?.contact?.name ?? '';
    if (k === 'phone') return conversation?.contact?.phone ?? '';
    return '';
  });
  const pickSlash = (r: { shortcut: string; message: string }) => {
    setMessage(expandReply(r.message));
    setSlashIndex(0);
    requestAnimationFrame(() => textareaRef.current?.focus());
  };
  const onComposerKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (slashMatches.length > 0) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setSlashIndex((i) => (i + 1) % slashMatches.length); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); setSlashIndex((i) => (i - 1 + slashMatches.length) % slashMatches.length); return; }
      if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); pickSlash(slashMatches[Math.min(slashIndex, slashMatches.length - 1)]); return; }
      if (e.key === 'Escape') { e.preventDefault(); setMessage(''); return; }
    }
    handleKeyDown(e);
  };

  if (!conversationId) {
    return (
      <div dir={dir} className="relative flex h-full w-full min-w-0 items-center justify-center overflow-hidden bg-chat">
        <div className="chat-doodle pointer-events-none absolute inset-0" aria-hidden="true" />
        <div className="enter relative max-w-sm px-8 text-center">
          <span className="mx-auto mb-5 flex h-14 w-14 items-center justify-center rounded-xl border border-line bg-surface shadow-soft">
            <MessageSquare className="h-6 w-6 text-brand" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <h2 className="text-lg font-semibold tracking-[-0.01em] text-ink">{t('window.emptyTitle')}</h2>
          <p className="mt-1.5 text-[13px] leading-6 text-ink-3">{t('window.emptySubtitle')}</p>
          <p className="mt-6 inline-flex items-center gap-1.5 text-2xs text-ink-4">
            <span className="kbd">⌘</span><span className="kbd">K</span>
            <span className="ms-1">{t('common:palette.placeholder')}</span>
          </p>
        </div>
      </div>
    );
  }

  if (!conversation) {
    return (
      <div dir={dir} className="relative flex h-full w-full min-w-0 flex-col bg-chat">
        <div className="flex h-[60px] shrink-0 items-center gap-3 bg-[rgb(var(--wa-header))] px-4">
          <Skeleton className="h-10 w-10 rounded-full" />
          <div className="space-y-2"><Skeleton className="h-3 w-36 rounded" /><Skeleton className="h-2.5 w-24 rounded" /></div>
        </div>
        <div className="flex-1 space-y-3 px-[6%] py-6" aria-hidden="true">
          {[52, 38, 64, 30, 46].map((w, i) => (
            <div key={i} className={`flex ${i % 2 ? 'justify-end' : 'justify-start'}`}>
              <Skeleton className="h-10 rounded-lg" style={{ width: `${w}%` } as React.CSSProperties} />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const assignee = conversation.assignedUser ? (conversation.assignedUser.name || conversation.assignedUser.email) : null;
  const resolved = conversation.status === 'RESOLVED' || conversation.status === 'ARCHIVED';

  // ── AI control, shared by the header pill and the details panel ──────────
  const botOverride: boolean | null = conversation.botOverride ?? (conversation.botEnabled ? true : null);
  const botPaused = botOverride !== false && !!conversation.botPausedUntil && new Date(conversation.botPausedUntil) > new Date();
  const headerBot = (() => {
    if (globalBotEnabled === null) return null;
    if (canToggleGlobalBot) {
      const on = globalBotEnabled === true;
      return {
        on, busy: globalBotSaving,
        label: on ? t('header.aiGlobalOn') : t('header.aiGlobalOff'),
        title: t('details.headerBotTitle'),
        toggle: () => toggleGlobalBot(!on).catch(() => toast.error(t('details.headerBotError', { defaultValue: 'Failed to update the AI bot' }))),
      };
    }
    const forcedOff = conversation.botOverride === false;
    const on = !forcedOff && globalBotEnabled === true;
    return {
      on, busy: isBotToggling,
      label: on ? t('header.aiOn') : t('header.aiOff'),
      title: forcedOff
        ? t('details.headerBotEnableChat', { defaultValue: 'Enable bot for this conversation' })
        : t('details.headerBotDisableChat', { defaultValue: 'Disable bot for this conversation' }),
      toggle: () => setBotOverride(forcedOff ? null : false),
    };
  })();

  const selectCls = 'field field-sm appearance-none bg-no-repeat pe-8';
  const selectStyle: React.CSSProperties = {
    backgroundImage: `url("data:image/svg+xml;charset=US-ASCII,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 12 12'%3E%3Cpath fill='%2389938E' d='M3 5l3 3 3-3z'/%3E%3C/svg%3E")`,
    backgroundPosition: isRTL ? 'left 10px center' : 'right 10px center',
  };

  const iconBtn = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:bg-raised hover:text-ink';
  const glassBtn = 'press flex shrink-0 items-center justify-center rounded-full bg-[rgb(var(--wa-glass))] text-ink transition-opacity hover:opacity-80';
  const pillBtn = 'press flex h-9 w-10 items-center justify-center rounded-full text-ink transition-colors hover:bg-black/5 disabled:opacity-60 dark:hover:bg-white/5';
  // WhatsApp composer icons: plain glyphs in the ink colour, no chrome.
  const barBtn = 'press flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink transition-colors hover:bg-black/5 dark:hover:bg-white/5';

  const selectedMsgs = selectingMsgs ? (conversation?.messages ?? []).filter((m) => selectedMsgIds.has(m.id)) : [];
  const singleMsg = selectedMsgs.length === 1 ? selectedMsgs[0] : null;
  const selectedText = selectedMsgs.map((m) => (m.body || m.mediaCaption || '').trim()).filter(Boolean).join('\n\n');
  const copySelected = () => {
    if (!selectedText) return;
    const done = () => { toast.success(t('window.copied', { count: selectedMsgs.length })); clearMsgSelection(); };
    if (navigator.clipboard) navigator.clipboard.writeText(selectedText).then(done).catch(() => clearMsgSelection());
    else clearMsgSelection();
  };

  return (
    <div dir={dir} className="relative flex h-full w-full min-w-0 overflow-hidden bg-chat">
      {/* ===== MAIN CHAT AREA ===== */}
      <div className="relative flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <header className="relative z-20 box-content flex h-[60px] shrink-0 items-center gap-2 border-b border-black/[0.06] bg-[rgb(var(--wa-header))] px-2 pt-safe dark:border-transparent sm:px-3">
          {onBack && (
            <button type="button" onClick={onBack} className={`${glassBtn} h-10 w-10 md:hidden`} aria-label={t('common:actions.back', 'Back')}>
              <ChevronLeft className="h-6 w-6 icon-mirror" strokeWidth={2.25} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowRightPanel((v) => !v)}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg py-1 text-start"
            title={t('header.details')}
          >
            <Avatar src={contactAvatar} name={contactName} contactId={contactId} size={38} silhouette />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h3 className="truncate text-[16px] font-semibold leading-5 text-ink"><bdi>{contactName}</bdi></h3>
                {!isOpen && conversation.status && <span className="chip chip-neutral shrink-0">{t(`details.statusOptions.${conversation.status}`, { defaultValue: conversation.status })}</span>}
              </div>
              {peerTyping ? (
                <p className="truncate text-[13px] leading-4 text-[rgb(var(--wa-badge))]">{t('window.typing')}</p>
              ) : (
                <>
                  <p className="truncate text-[13px] leading-4 text-ink-3 md:hidden">{t('header.tapForInfo')}</p>
                  {/* The number is its own left-to-right run: in one mixed string the
                      Arabic layout reorders "+20 111…" into "…111 20+". */}
                  <p className="hidden truncate text-[13px] leading-4 text-ink-3 md:block">
                    {contactPhone && <span dir="ltr">{contactPhone}</span>}
                    {contactPhone && assignee && ' · '}
                    {assignee && <bdi>{t('header.assignedTo', { name: assignee })}</bdi>}
                  </p>
                </>
              )}
            </div>
          </button>

          {/* CRM actions in one glass pill, where WhatsApp keeps video/voice call. */}
          <div className="flex h-10 shrink-0 items-center rounded-full bg-[rgb(var(--wa-glass))] px-1">
            {headerBot && (
              <button
                type="button"
                disabled={headerBot.busy}
                onClick={headerBot.toggle}
                title={`${headerBot.label} — ${headerBot.title}`}
                aria-label={headerBot.label}
                aria-pressed={headerBot.on}
                className={`${pillBtn} relative ${headerBot.on ? 'text-[rgb(var(--wa-badge))]' : 'text-ink-3'}`}
              >
                <Bot className="h-[21px] w-[21px]" aria-hidden="true" />
                <span className={`absolute end-2 top-1.5 h-2 w-2 rounded-full ring-2 ring-[rgb(var(--wa-glass))] transition-colors ${headerBot.on ? 'bg-[rgb(var(--wa-badge))]' : 'bg-ink-4'}`} aria-hidden="true" />
              </button>
            )}
            {!conversation?.contact?.name && (
              <button type="button" onClick={() => setShowSaveContactModal(true)} className={`${pillBtn} hidden sm:flex`} title={t('details.saveContactBtn')} aria-label={t('details.saveContactBtn')}>
                <UserPlus className="h-[21px] w-[21px]" aria-hidden="true" />
              </button>
            )}
            {conversation?.contact?.phone && (
              <a
                href={telHref(conversation.contact.phone)}
                className={pillBtn}
                title={t('header.call', { phone: contactPhone })}
                aria-label={t('header.call', { phone: contactPhone })}
              >
                <Phone className="h-[20px] w-[20px]" aria-hidden="true" />
              </a>
            )}
            {/* One-click resolve: the most common way a conversation ends. */}
            <button
              type="button"
              onClick={() => handleStatusChange(resolved ? 'OPEN' : 'RESOLVED')}
              className={pillBtn}
              title={resolved ? t('header.reopen') : t('header.resolve')}
              aria-label={resolved ? t('header.reopen') : t('header.resolve')}
            >
              {resolved ? <RotateCcw className="h-[20px] w-[20px]" aria-hidden="true" /> : <CheckCheck className="h-[21px] w-[21px]" aria-hidden="true" />}
            </button>
            <button
              type="button"
              onClick={() => setShowRightPanel((v) => !v)}
              className={`${pillBtn} hidden md:flex ${showRightPanel ? 'text-[rgb(var(--wa-badge))]' : ''}`}
              aria-label={t('header.details')}
              aria-pressed={showRightPanel}
              title={t('header.details')}
            >
              <PanelRight className="h-[20px] w-[20px] icon-mirror" />
            </button>
          </div>

          {/* Selection bar: replaces the header while messages are selected. */}
          <AnimatePresence>
            {selectingMsgs && (
              <motion.div
                key="msg-select"
                initial={{ opacity: 0, y: -8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -8 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className="absolute inset-0 z-30 box-content flex items-center gap-1 bg-[rgb(var(--wa-header))] px-2 pt-safe sm:px-3"
              >
                <button type="button" onClick={() => clearMsgSelection()} className={barBtn} aria-label={t('common:actions.cancel', 'Cancel')}>
                  <X className="h-[22px] w-[22px]" />
                </button>
                <span className="min-w-0 flex-1 truncate ps-1 text-[17px] font-semibold tabular-nums text-ink" aria-live="polite">
                  {selectedMsgs.length}
                </span>
                {singleMsg && conversationId && (
                  <button type="button" onClick={() => setMsgReactOpen((v) => !v)} className={`${barBtn} ${msgReactOpen ? 'text-[rgb(var(--wa-badge))]' : ''}`} aria-label={t('message.reactMessage')} aria-expanded={msgReactOpen}>
                    <Smile className="h-[21px] w-[21px]" />
                  </button>
                )}
                {singleMsg && (
                  <button
                    type="button"
                    onClick={() => {
                      startReply(singleMsg);
                      clearMsgSelection();
                    }}
                    className={barBtn}
                    aria-label={t('message.replyMessage')}
                  >
                    <Reply className="h-[21px] w-[21px] icon-mirror" />
                  </button>
                )}
                {selectedText && (
                  <button type="button" onClick={copySelected} className={barBtn} aria-label={t('message.copyMessage')}>
                    <Copy className="h-[20px] w-[20px]" />
                  </button>
                )}
                {singleMsg?.mediaUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const url = describeQuoted(singleMsg as any).url;
                      if (url) void downloadFile(url, mediaFileName({ fileName: singleMsg.mediaFileName ?? null, mime: singleMsg.mediaMimeType ?? '', url }, singleMsg.timestamp));
                      clearMsgSelection();
                    }}
                    className={barBtn}
                    aria-label={t('message.downloadFile')}
                  >
                    <Download className="h-[20px] w-[20px]" />
                  </button>
                )}
                {singleMsg && (
                  <button type="button" onClick={() => { setForwardMessage(singleMsg); clearMsgSelection(); }} className={barBtn} aria-label={t('message.forwardMessage')}>
                    <Forward className="h-[21px] w-[21px] icon-mirror" />
                  </button>
                )}
                <button type="button" onClick={() => setConfirmDeleteIds(selectedMsgs.map((m) => m.id))} className={`${barBtn} text-red-600 dark:text-red-400`} aria-label={t('message.deleteMessage')}>
                  <Trash2 className="h-[20px] w-[20px]" />
                </button>

              </motion.div>
            )}
          </AnimatePresence>
        </header>

        {needsBotReview(conversation) && (
          <div className="relative z-10 flex min-h-[44px] shrink-0 items-center gap-2 border-b border-line bg-[rgb(var(--wa-header))] px-3 text-[13px] text-ink-2">
            <Bot className="h-4 w-4 shrink-0 text-[rgb(var(--wa-badge))]" aria-hidden="true" />
            <span className="min-w-0 flex-1">{t('list.botOnly')}</span>
            <button type="button" onClick={markBotReviewed} disabled={isReviewing} className="press min-h-[44px] shrink-0 px-2 font-semibold text-[rgb(var(--wa-badge))] disabled:opacity-60">
              {t('list.markReviewed')}
            </button>
          </div>
        )}

        {/* Messages */}
        <div className="relative flex-1 overflow-hidden">
          <div className="chat-doodle pointer-events-none absolute inset-0" aria-hidden="true" />
          <div
            ref={scrollContainerRef}
            className="relative h-full overflow-y-auto overflow-x-hidden px-[14px] pb-2 pt-2 sm:px-[5%] xl:px-[7%]"
            onScroll={() => {
              const el = scrollContainerRef.current;
              if (!el) return;
              const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
              const atBottom = distanceFromBottom < 40;
              isAtBottomRef.current = atBottom;
              setIsScrolledToBottom(atBottom);
              if (atBottom) setUnreadWhileScrolled(0);
              if (el.scrollTop < 80) loadOlderMessages();
            }}
          >
            {messages.length === 0 ? (
              <div className="flex h-full min-h-[300px] items-center justify-center">
                <div className="pop-enter max-w-xs rounded-xl bg-surface/90 px-6 py-5 text-center shadow-soft ring-1 ring-line">
                  <p className="text-[13px] font-semibold text-ink">{t('window.noMessages')}</p>
                  <p className="mt-1 text-xs text-ink-3">{t('window.noMessagesSubtitle')}</p>
                </div>
              </div>
            ) : (
              <>
                {isLoadingOlder && (
                  <div className="flex justify-center py-2">
                    <span className="inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1.5 text-2xs text-ink-3 shadow-soft">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      {t('window.loadingOlder')}
                    </span>
                  </div>
                )}
                {messages.map((msg, idx) => {
                  const prev = messages[idx - 1];
                  const msgDate = new Date(msg.timestamp);
                  const prevDate = prev ? new Date(prev.timestamp) : null;
                  const sameSender = prev?.fromMe === msg.fromMe;
                  const showDateSeparator = !prev || (prevDate && msgDate.toDateString() !== prevDate.toDateString());
                  // Runs from one sender within 2 minutes stack tightly; only the first gets the tail.
                  const isGrouped = !!prev && sameSender && !showDateSeparator &&
                    (msgDate.getTime() - new Date(prev.timestamp).getTime() < 120000);
                  // WhatsApp (iOS) draws the tail on the LAST bubble of a run.
                  const next = messages[idx + 1];
                  const nextDate = next ? new Date(next.timestamp) : null;
                  const isLastOfRun = !next || next.fromMe !== msg.fromMe || !nextDate
                    || nextDate.toDateString() !== msgDate.toDateString()
                    || nextDate.getTime() - msgDate.getTime() >= 120000;

                  const dateLabel = (() => {
                    const today = new Date();
                    const yesterday = new Date(today);
                    yesterday.setDate(yesterday.getDate() - 1);
                    if (msgDate.toDateString() === today.toDateString()) return t('window.today');
                    if (msgDate.toDateString() === yesterday.toDateString()) return t('window.yesterday');
                    return msgDate.toLocaleDateString(chatLocale, { weekday: 'long', month: 'long', day: 'numeric' });
                  })();

                  return (
                    <div key={msg.id} data-mid={msg.id}>
                      {showDateSeparator && (
                        <div className="sticky top-2 z-[5] my-3 flex justify-center">
                          <span className="rounded-lg bg-[rgb(var(--wa-date))] px-3 py-1 text-[12.5px] font-medium text-ink-3 shadow-[0_1px_0.5px_rgb(11_20_26/0.13)] dark:shadow-none">
                            {dateLabel}
                          </span>
                        </div>
                      )}
                      <div className={`${String(msg.id).startsWith('optimistic-') ? 'pop-enter' : ''} w-full ${isGrouped ? 'mt-1 md:mt-[2px]' : 'mt-[14px] md:mt-2.5'}`}>
                        <MessageBubble
                          message={msg as any}
                          conversationId={conversationId ?? undefined}
                          first={!isGrouped}
                          last={isLastOfRun}
                          onReactionUpdate={(messageId, reactions) => {
                            setConversation((prev) => {
                              if (!prev) return prev;
                              return {
                                ...prev,
                                messages: prev.messages?.map((m) =>
                                  m.id === messageId ? { ...m, reactions } : m
                                ),
                              };
                            });
                          }}
                          onReply={(m: any) => startReply(m)}
                          quoted={quotedFor(msg)}
                          onQuoteClick={jumpToMessage}
                          contact={{ name: contactName, avatarUrl: contactAvatar, id: contactId }}
                          onDelete={handleDeleteMessage}
                          onForward={(m: any) => setForwardMessage(m)}
                          onLongPress={(opts) => {
                            try { navigator.vibrate?.(12); } catch { /* unsupported */ }
                            startMsgSelection(msg.id);
                            // A press-and-hold also offers the emoji row, as in WhatsApp.
                            if (opts?.react && conversationId && !String(msg.id).startsWith('optimistic-')) setMsgReactOpen(true);
                          }}
                          reactBar={msgReactOpen && singleMsg?.id === msg.id}
                          onReact={(e) => reactToMessage(msg.id, e)}
                          selecting={selectingMsgs}
                          selected={selectedMsgIds.has(msg.id)}
                          onToggleSelect={() => toggleMsgSelected(msg.id)}
                        />
                        {msg.externalId && botModels[msg.externalId] && (
                          <p dir="ltr" className={`px-2 pt-0.5 text-2xs text-ink-3 ${isRTL ? 'text-left' : 'text-right'}`}>{modelLabel(botModels[msg.externalId])}</p>
                        )}
                      </div>
                    </div>
                  );
                })}
              </>
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Scroll-to-bottom */}
          {!isScrolledToBottom && (
            <button
              type="button"
              onClick={scrollToBottom}
              className="pop-enter absolute bottom-4 end-4 z-10 flex h-10 w-10 items-center justify-center rounded-full bg-[rgb(var(--wa-date))] text-ink-3 shadow-[0_1px_3px_rgb(11_20_26/0.25)] transition-colors hover:text-ink"
              aria-label={t('window.scrollToBottom')}
            >
              {unreadWhileScrolled > 0 && (
                <span className="absolute -top-1.5 -end-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-[rgb(var(--wa-badge))] px-1.5 text-[11px] font-semibold tabular-nums text-[rgb(var(--wa-badge-ink))]">
                  {unreadWhileScrolled > 99 ? '99+' : unreadWhileScrolled}
                </span>
              )}
              <ChevronDown className="h-5 w-5" />
            </button>
          )}
        </div>

        {/* Composer */}
        <footer className="kb-tight relative z-10 shrink-0 border-t border-black/[0.06] bg-[rgb(var(--wa-bar))] px-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 dark:border-transparent sm:px-3">
          {(peerTyping || sendError || recordingError || replyTo || attachment || slashMatches.length > 0) && (
            <div className="mb-2 space-y-2">
              {peerTyping && (
                <p className="flex items-center gap-2 px-1 text-xs text-ink-3">
                  <span className="inline-flex gap-0.5" aria-hidden="true">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand [animation-delay:0ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand [animation-delay:150ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-brand [animation-delay:300ms]" />
                  </span>
                  {t('window.anotherAgentTyping')}
                </p>
              )}
              {sendError && (
                <div className="pop-enter flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700 dark:border-red-500/25 dark:bg-red-500/10 dark:text-red-300">
                  <X className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <p className="flex-1">{sendError}</p>
                </div>
              )}
              {recordingError && (
                <div className="pop-enter rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-500/25 dark:bg-amber-500/10 dark:text-amber-200">
                  {recordingError}
                </div>
              )}
              {slashMatches.length > 0 && (
                <div className="pop-enter overflow-hidden rounded-lg border border-line bg-surface shadow-soft" role="listbox" aria-label={t('composer.savedReplies')}>
                  <p className="eyebrow border-b border-line px-3 py-1.5">{t('composer.savedReplies')}</p>
                  {slashMatches.map((r, i) => (
                    <button
                      key={r.shortcut}
                      type="button"
                      role="option"
                      aria-selected={i === slashIndex}
                      onMouseEnter={() => setSlashIndex(i)}
                      onClick={() => pickSlash(r)}
                      className={`flex w-full items-baseline gap-3 px-3 py-2 text-start transition-colors ${i === slashIndex ? 'bg-raised' : ''}`}
                    >
                      <span className="shrink-0 font-mono text-xs font-medium text-brand">{r.shortcut}</span>
                      <span className="truncate text-[13px] text-ink-2"><bdi>{expandReply(r.message)}</bdi></span>
                    </button>
                  ))}
                </div>
              )}
              {replyTo && (
                <div className="pop-enter flex items-center gap-1.5">
                  <QuoteCard quoted={replyTo.quoted} name={contactName} className="min-w-0 flex-1 bg-black/[0.05] dark:bg-white/[0.07]" />
                  <button type="button" onClick={() => setReplyTo(null)} className="btn btn-ghost btn-icon" aria-label={t('composer.cancelReply')}>
                    <X aria-hidden="true" />
                  </button>
                </div>
              )}
              {attachment && (
                <div className="pop-enter flex items-center gap-3 rounded-lg border border-line bg-raised px-3 py-2">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand/10 text-brand">
                    {recordedAudio ? <Mic className="h-4 w-4" /> : attachment?.type?.startsWith('image/') ? <ImageIcon className="h-4 w-4" /> : attachment?.type?.startsWith('video/') ? <Video className="h-4 w-4" /> : <FileText className="h-4 w-4" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-2xs font-medium text-ink-3">{recordedAudio ? t('window.voiceNoteReady') : t('window.attachmentReady')}</p>
                    <p className="truncate text-[13px] font-medium text-ink">{recordedAudio?.name || attachment?.name}</p>
                  </div>
                  <button type="button" onClick={() => { setAttachment(null); setRecordedAudio(null); setRecordingSeconds(0); }} className="btn btn-ghost btn-icon btn-sm" aria-label={t('composer.cancelRecording')}>
                    <X aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          )}

          {isRecording || recordedAudio ? (
            <VoiceComposer
              recording={isRecording}
              seconds={recordingSeconds}
              audio={recordedAudio}
              stream={recordingStream}
              sending={isSending}
              holdSlide={holdRec ? holdRec.slide : null}
              cancelAt={CANCEL_SLIDE}
              onDiscard={discardVoice}
              onStop={() => stopRecording('preview')}
              onSend={() => { if (isRecording) stopRecording('send'); else void sendMessage(); }}
            />
          ) : (
          <div className="flex items-end gap-0.5 sm:gap-1">
            <div className="relative" ref={attachmentMenuRef}>
              <button
                onClick={() => setShowAttachmentMenu((v) => !v)}
                className={barBtn}
                type="button"
                aria-label={t('composer.attachFile')}
                aria-expanded={showAttachmentMenu}
              >
                <Plus className={`h-[26px] w-[26px] transition-transform duration-base ease-out ${showAttachmentMenu ? 'rotate-45' : ''}`} strokeWidth={1.75} />
              </button>
              <input ref={fileInputRef} type="file" onChange={handleAttachmentChange} className="hidden" />
              {showAttachmentMenu && (
                <div className="pop-enter absolute bottom-full start-0 z-50 mb-2 w-56 rounded-xl bg-surface p-1.5 shadow-pop">
                  {ATTACHMENT_OPTIONS.map((option) => {
                    const Icon = option.icon;
                    return (
                      <button
                        key={option.labelKey}
                        type="button"
                        onClick={() => openAttachmentPicker(option.accept)}
                        className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-start text-[13px] font-medium text-ink-2 transition-colors hover:bg-raised hover:text-ink"
                      >
                        <span className={`flex h-8 w-8 items-center justify-center rounded-full ${option.tone}`}>
                          <Icon className="h-4 w-4" />
                        </span>
                        {t(option.labelKey)}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {templates.length > 0 && (
              <div id="template-picker-container" className="relative hidden sm:block">
                <button
                  type="button"
                  onClick={() => setShowTemplatePicker((v) => !v)}
                  className={barBtn}
                  title={t('composer.insertTemplate')}
                  aria-label={t('composer.insertTemplate')}
                >
                  <FileText className="h-5 w-5" />
                </button>
                {showTemplatePicker && (
                  <div className="pop-enter absolute bottom-full start-0 z-50 mb-2 w-80 overflow-hidden rounded-xl bg-surface shadow-pop">
                    <div className="flex items-center justify-between border-b border-line px-3 py-2">
                      <span className="eyebrow">{t('templates:title')} · {templates.length}</span>
                      <button type="button" onClick={() => setShowTemplatePicker(false)} className="btn btn-ghost btn-icon btn-sm" aria-label={t('common:actions.close', 'Close')}>
                        <X aria-hidden="true" />
                      </button>
                    </div>
                    <div className="max-h-72 space-y-0.5 overflow-y-auto p-1.5">
                      {templates.map((tpl) => {
                        const contactNameV = conversation?.contact?.name ?? '';
                        const contactPhoneV = conversation?.contact?.phone ?? '';
                        const subst = (s: string) => s.replace(/\{\{(\w+)\}\}/g, (_: string, k: string) => {
                          if (k === 'name') return contactNameV;
                          if (k === 'phone') return contactPhoneV;
                          return '';
                        });

                        // Detect canonical vs legacy payload
                        const isCanonical = typeof tpl.payload?.body?.text === 'string';
                        const canonicalHeader = isCanonical ? tpl.payload?.header : undefined;
                        const canonicalMediaUrl = (
                          canonicalHeader &&
                          (canonicalHeader.type === 'IMAGE' || canonicalHeader.type === 'VIDEO' || canonicalHeader.type === 'DOCUMENT') &&
                          canonicalHeader.url
                        ) ? canonicalHeader.url : undefined;

                        // Legacy blocks
                        const blocks = (!isCanonical && tpl.payload?.blocks) ? tpl.payload.blocks : [];
                        const legacyMediaBlock = blocks.find((b) => b.type === 'media' && b.url);

                        // Resolved media URL (canonical takes priority)
                        const mediaUrl = canonicalMediaUrl ?? (legacyMediaBlock?.url as string | undefined);
                        const hasMedia = Boolean(mediaUrl);
                        const hasButtons = isCanonical
                          ? (tpl.payload?.buttons?.length ?? 0) > 0
                          : blocks.some((b) => b.type === 'buttons' || b.type === 'reminder' || b.type === 'support');

                        // Body text for the message input
                        let bodyText: string;
                        if (isCanonical && tpl.payload?.body) {
                          bodyText = subst(tpl.payload.body.text);
                          if (tpl.payload.footer?.text) bodyText += `\n\n_${tpl.payload.footer.text}_`;
                          if (tpl.payload.buttons?.length) {
                            bodyText += '\n\n' + tpl.payload.buttons.map((b, i) => {
                              if (b.type === 'URL' && b.url) return `🔗 ${b.text}: ${subst(b.url)}`;
                              if (b.type === 'PHONE_NUMBER' && b.phone_number) return `📞 ${b.text}: ${b.phone_number}`;
                              return `${i + 1}. ${b.text}`;
                            }).join('\n');
                          }
                        } else {
                          bodyText = blocks.length > 0
                            ? subst((legacyMediaBlock?.caption as string) || '')
                            : subst(tpl.content);
                        }

                        const previewText = isCanonical
                          ? subst(tpl.payload?.body?.text ?? tpl.content)
                          : (blocks.length > 0 ? subst(blocksToText(blocks)) : subst(tpl.content));

                        return (
                          <button
                            key={tpl.id}
                            type="button"
                            onClick={async () => {
                              setMessage(bodyText);

                              // Legacy: set follow-up text for non-media blocks
                              if (!isCanonical) {
                                const nonMediaBlocks = blocks.filter((b) => b.type !== 'media');
                                const followUpText = nonMediaBlocks.length > 0 ? subst(blocksToText(nonMediaBlocks)) : '';
                                setTemplateFollowUp(legacyMediaBlock ? followUpText : '');
                              } else {
                                setTemplateFollowUp('');
                              }

                              // Fetch and attach media (both canonical and legacy)
                              if (mediaUrl) {
                                try {
                                  const resp = await fetch(mediaUrl);
                                  const blob = await resp.blob();
                                  const urlParts = mediaUrl.split('/');
                                  const rawFileName = urlParts[urlParts.length - 1] || 'media';
                                  const fileName = canonicalHeader?.filename ?? rawFileName;
                                  const file = new File([blob], fileName, { type: blob.type });
                                  setAttachment(file);
                                } catch {
                                  // media fetch failed — text still applied
                                }
                              }
                              setShowTemplatePicker(false);
                              textareaRef.current?.focus();
                            }}
                            className="w-full rounded-lg px-2.5 py-2 text-start transition-colors hover:bg-raised"
                          >
                            <div className="flex items-center gap-1.5">
                              <p className="flex-1 truncate text-[13px] font-semibold text-ink">{tpl.name}</p>
                              {hasMedia && <span className="chip chip-violet">{t('common:a11y.media')}</span>}
                              {hasButtons && <span className="chip chip-info">{t('common:a11y.buttons')}</span>}
                            </div>
                            <p className="mt-0.5 line-clamp-2 text-xs leading-relaxed text-ink-3"><bdi>{previewText}</bdi></p>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="relative min-w-0 flex-1">
              <textarea
                ref={textareaRef}
                value={message}
                onChange={(e) => { handleMessageChange(e); setSlashIndex(0); }}
                onKeyDown={onComposerKeyDown}
                placeholder={t('composer.placeholder')}
                dir="auto"
                className="block max-h-[140px] min-h-[40px] w-full resize-none rounded-[20px] border border-black/[0.08] bg-[rgb(var(--wa-input))] py-[9px] pe-11 ps-4 text-[16px] leading-5 text-ink outline-none placeholder:text-ink-3 dark:border-transparent md:text-[15px]"
                rows={1}
              />
              {/* Emoji sits inside the field, where WhatsApp keeps its sticker button. */}
              <div className="absolute bottom-0 end-0" ref={emojiBarRef}>
                <button
                  ref={emojiButtonRef}
                  onClick={() => setShowEmojiBar((v) => !v)}
                  className={`flex h-10 w-11 items-center justify-center rounded-full transition-colors ${showEmojiBar ? 'text-[rgb(var(--wa-badge))]' : 'text-ink-3 hover:text-ink'}`}
                  type="button"
                  aria-label={t('composer.pickEmoji')}
                >
                  <Smile className="h-[22px] w-[22px]" strokeWidth={1.75} />
                </button>
                {showEmojiBar && (
                  <EmojiPicker
                    anchorRef={emojiButtonRef}
                    onSelect={(emoji) => { insertEmoji(emoji); }}
                    onClose={() => setShowEmojiBar(false)}
                  />
                )}
              </div>
              {typingHint && (
                <span className="pointer-events-none absolute bottom-2.5 end-11 rounded-full bg-brand/10 px-2 py-0.5 text-[10px] font-semibold text-brand">
                  {typingHint}
                </span>
              )}
            </div>

            {message.trim() || attachment ? (
              <button
                onClick={() => void sendMessage()}
                disabled={isSending}
                className="press ms-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand text-brand-fg transition-colors hover:bg-brand-strong disabled:opacity-70"
                type="button"
                aria-label={t('composer.sendMessage')}
              >
                {isSending ? <Loader2 className="h-[18px] w-[18px] animate-spin" /> : <Send className="h-[19px] w-[19px] icon-mirror" fill="currentColor" />}
              </button>
            ) : (
              <>
                {(
                  <button
                    type="button"
                    onClick={() => openAttachmentPicker('image/*,video/*')}
                    className={barBtn}
                    aria-label={t('composer.attachPhoto')}
                    title={t('composer.attachPhoto')}
                  >
                    <Camera className="h-[24px] w-[24px]" strokeWidth={1.75} />
                  </button>
                )}
                <button
                  onPointerDown={onMicPointerDown}
                  onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void startRecording(); } }}
                  onContextMenu={(e) => e.preventDefault()}
                  style={{ touchAction: 'none' }}
                  className="press ms-0.5 flex h-10 w-10 shrink-0 select-none items-center justify-center rounded-full bg-[rgb(var(--wa-mic))] text-[rgb(var(--wa-mic-ink))] transition-colors [-webkit-touch-callout:none] hover:opacity-90"
                  type="button"
                  aria-label={t('composer.recordVoice')}
                  title={t('composer.recordVoice')}
                >
                  <Mic className="h-[21px] w-[21px]" strokeWidth={2} />
                </button>
              </>
            )}
          </div>
          )}
        </footer>
      </div>

      {/* ===== DETAILS PANEL ===== */}
      <AnimatePresence initial={false}>
        {showRightPanel && (
          <>
            {/* Overlay below the width where the panel can dock beside the chat */}
            <motion.div
              key="details-backdrop"
              className="absolute inset-0 z-40 bg-[rgb(8_12_10/0.3)] backdrop-blur-[2px] min-[1440px]:hidden"
              initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.3 }}
              onClick={() => setShowRightPanel(false)}
              aria-hidden="true"
            />
            <motion.aside
              key="details-panel"
              initial={panelMode === 'docked' ? { width: 0, opacity: 0 } : { x: isRTL ? '-104%' : '104%', opacity: 0.4 }}
              animate={panelMode === 'docked' ? { width: panelW + 16, opacity: 1 } : { x: 0, opacity: 1 }}
              exit={panelMode === 'docked' ? { width: 0, opacity: 0 } : { x: isRTL ? '-104%' : '104%', opacity: 0.4 }}
              transition={resizing ? { duration: 0 } : { duration: 0.42, ease: PANEL_EASE }}
              style={panelMode === 'overlay' ? { width: `min(92vw, ${panelW}px)` } : undefined}
              className="absolute inset-y-0 end-0 z-50 flex w-full flex-col pb-safe pt-safe max-sm:bg-surface sm:inset-y-2 sm:end-2 sm:pb-0 sm:pt-0 min-[1440px]:relative min-[1440px]:inset-auto min-[1440px]:end-auto min-[1440px]:z-0 min-[1440px]:shrink-0 min-[1440px]:overflow-hidden min-[1440px]:p-2"
            >
              <div
                className="relative flex h-full min-h-0 flex-col sm:overflow-hidden sm:rounded-[22px] sm:border sm:border-line sm:bg-surface sm:shadow-pop min-[1440px]:shadow-[0_18px_40px_-24px_rgb(0_0_0/0.55)]"
                style={panelMode === 'docked' ? { width: panelW } : undefined}
              >
              {panelMode !== 'phone' && (
                <PanelResizer
                  width={panelW}
                  isRTL={isRTL}
                  label={t('details.conversationDetails')}
                  onResizing={setResizing}
                  onResize={(w, save) => { setPanelW(w); if (save) localStorage.setItem(PANEL_KEY, String(w)); }}
                />
              )}
              {showInteractiveSidebar ? (
                <div className="flex h-full flex-col overflow-hidden">
                  <InteractiveSidebar
                    onSend={(msg) => { sendSidebarMessage(msg); }}
                    onClose={() => setShowInteractiveSidebar(false)}
                    contactName={conversation?.contact?.name ?? undefined}
                  />
                </div>
              ) : (
                <>
                  {/* Phones: one back arrow, where the chat's was. Larger screens: a close X. */}
                  <div className="flex h-[60px] shrink-0 items-center gap-1 border-b border-line pe-2 ps-1 sm:justify-between sm:ps-4">
                    <button
                      type="button"
                      onClick={() => setShowRightPanel(false)}
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-raised active:bg-raised sm:hidden"
                      aria-label={t('common:actions.back', 'Back')}
                    >
                      <ArrowLeft className="h-5 w-5 icon-mirror" />
                    </button>
                    <p className="truncate text-[15px] font-semibold text-ink sm:text-[13px]">{t('details.conversationDetails')}</p>
                    <button type="button" onClick={() => setShowRightPanel(false)} className="btn btn-ghost btn-icon btn-sm hidden sm:inline-flex" aria-label={t('common:actions.close', 'Close')}>
                      <X aria-hidden="true" />
                    </button>
                  </div>

                  {/* Tabs — the underline glides between them */}
                  <div className="flex shrink-0 gap-1 border-b border-line px-3" role="tablist">
                    {([
                      { id: 'details' as const, labelKey: 'details.tabDetails' },
                      { id: 'notes' as const, labelKey: 'details.tabNotes' },
                      { id: 'history' as const, labelKey: 'details.tabHistory' },
                    ]).map((tab) => {
                      const active = rightTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setRightTab(tab.id)}
                          className={`relative px-2 py-2.5 text-xs font-medium transition-colors ${active ? 'text-ink' : 'text-ink-3 hover:text-ink'}`}
                        >
                          {t(tab.labelKey)}
                          {active && <motion.span layoutId="details-tab" className="absolute inset-x-1 -bottom-px h-0.5 rounded-full bg-brand" transition={{ type: 'spring', stiffness: 520, damping: 40 }} />}
                        </button>
                      );
                    })}
                  </div>

                  {rightTab === 'details' && (
                    <div className="flex-1 overflow-y-auto">
                      {/* Contact */}
                      {conversation.contact && (
                        <section className="border-b border-line p-4">
                          <div className="flex items-center gap-3">
                            <Avatar src={contactAvatar} name={contactName} contactId={contactId} size={48} />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-[15px] font-semibold text-ink"><bdi>{contactName}</bdi></p>
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(`+${(conversation.contact?.phone ?? '').replace(/[^\d]/g, '')}`)
                                    .then(() => toast.success(t('details.numberCopied')))
                                    .catch(() => {});
                                }}
                                className="group mt-0.5 inline-flex max-w-full items-center gap-1.5 rounded text-xs tabular-nums text-ink-3 hover:text-ink"
                                title={t('details.copyNumber')}
                              >
                                <span dir="ltr" className="truncate">{contactPhone}</span>
                                <Copy className="h-3 w-3 shrink-0 opacity-60 group-hover:opacity-100" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                          {conversation.contact.phone && (
                            <a
                              href={telHref(conversation.contact.phone)}
                              className="press mt-3 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-brand text-[14px] font-semibold text-brand-fg transition-colors hover:bg-brand-strong"
                            >
                              <Phone className="h-4 w-4" aria-hidden="true" />
                              {t('details.callNumber')}
                            </a>
                          )}
                          <div className="mt-2 grid grid-cols-3 gap-1.5">
                            {contactId ? (
                              <button type="button" onClick={() => router.push(`/contacts/${contactId}`)} className="btn btn-secondary btn-sm px-2">
                                <UserRound aria-hidden="true" />
                                <span className="truncate">{t('panel.contact')}</span>
                              </button>
                            ) : (
                              <button type="button" onClick={() => setShowSaveContactModal(true)} className="btn btn-secondary btn-sm px-2">
                                <UserPlus aria-hidden="true" />
                                <span className="truncate">{t('details.saveContactBtn')}</span>
                              </button>
                            )}
                            <button type="button" disabled={!contactId} onClick={() => router.push(`/tasks?contactId=${contactId}`)} className="btn btn-secondary btn-sm px-2">
                              <CheckSquare aria-hidden="true" />
                              <span className="truncate">{t('details.task')}</span>
                            </button>
                            <button type="button" disabled={!contactId} onClick={() => router.push(`/deals?contactId=${contactId}`)} className="btn btn-secondary btn-sm px-2">
                              <BriefcaseBusiness aria-hidden="true" />
                              <span className="truncate">{t('details.deal')}</span>
                            </button>
                          </div>
                        </section>
                      )}

                      {/* Conversation fields */}
                      <section className="space-y-3 border-b border-line p-4">
                        <p className="eyebrow">{t('panel.conversation')}</p>
                        <label className="grid grid-cols-[96px_1fr] items-center gap-3">
                          <span className="text-xs text-ink-3">{t('details.status')}</span>
                          <select value={conversation.status} onChange={(e) => handleStatusChange(e.target.value)} className={selectCls} style={selectStyle}>
                            {['OPEN', 'PENDING', 'ON_HOLD', 'RESOLVED', 'ARCHIVED', 'SPAM'].map((s) => (
                              <option key={s} value={s}>{t(`details.statusOptions.${s}`)}</option>
                            ))}
                          </select>
                        </label>
                        <label className="grid grid-cols-[96px_1fr] items-center gap-3">
                          <span className="flex items-center gap-1.5 text-xs text-ink-3">
                            {t('details.assignedAgent')}
                            {isAssigning && <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />}
                          </span>
                          <select value={conversation.assignedTo || ''} onChange={(e) => handleAssignAgent(e.target.value)} className={selectCls} style={selectStyle}>
                            <option value="">{t('details.unassigned')}</option>
                            {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name || agent.email}</option>)}
                          </select>
                        </label>
                        <label className="grid grid-cols-[96px_1fr] items-center gap-3">
                          <span className="text-xs text-ink-3">{t('details.assignedTeam')}</span>
                          <select value={conversation.assignedTeamId || ''} onChange={(e) => handleAssignTeam(e.target.value)} className={selectCls} style={selectStyle}>
                            <option value="">{t('details.noTeam')}</option>
                            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
                          </select>
                        </label>
                        <label className="grid grid-cols-[96px_1fr] items-center gap-3">
                          <span className="text-xs text-ink-3">{t('details.pipelineStage')}</span>
                          <select value={conversation.pipeline || ''} onChange={(e) => handlePipelineChange(e.target.value)} className={selectCls} style={selectStyle}>
                            {PIPELINE_STAGES.map((stage) => (
                              <option key={stage} value={stage}>{stage === '' ? t('details.pipeline.none') : t(`details.pipeline.${stage}`)}</option>
                            ))}
                          </select>
                        </label>
                      </section>

                      {/* AI agent for this chat */}
                      <section className="space-y-2.5 border-b border-line p-4">
                        <div className="flex items-center justify-between">
                          <p className="eyebrow">{t('panel.ai')}</p>
                          {isBotToggling && <Loader2 className="h-3.5 w-3.5 animate-spin text-ink-4" aria-hidden="true" />}
                        </div>
                        <div className="seg w-full">
                          {([
                            { value: null, label: t('details.aiBotModeAuto') },
                            { value: true, label: t('details.aiBotModeOn') },
                            { value: false, label: t('details.aiBotModeOff') },
                          ] as Array<{ value: boolean | null; label: string }>).map((m) => (
                            <button
                              key={String(m.value)}
                              type="button"
                              disabled={isBotToggling}
                              data-active={botOverride === m.value}
                              onClick={() => setBotOverride(m.value)}
                              className="seg-item flex-1 disabled:opacity-60"
                            >
                              {m.label}
                            </button>
                          ))}
                        </div>
                        <p className="text-2xs leading-4 text-ink-3">
                          {botOverride === null ? t('details.aiBotAutoHint') : botOverride ? t('details.aiBotOnHint') : t('details.aiBotOffHint')}
                        </p>
                        {botPaused && (
                          <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-500/10 px-2.5 py-2">
                            <p className="text-2xs font-medium text-amber-800 dark:text-amber-300">
                              {t('details.aiBotPaused', { time: new Date(conversation.botPausedUntil!).toLocaleString(chatLocale, { weekday: 'long', hour: 'numeric', minute: '2-digit' }) })}
                            </p>
                            <button type="button" onClick={handleBotResume} disabled={isBotToggling} className="btn btn-secondary btn-sm h-7 shrink-0">
                              {t('details.aiBotResumeNow')}
                            </button>
                          </div>
                        )}
                        <BotTestPanel conversationId={conversationId!} />
                      </section>

                      {contactId && (
                        <section className="space-y-2.5 border-b border-line p-4">
                          <p className="eyebrow">{t('details.tags')}</p>
                          <ContactTagSelector contactId={contactId} />
                        </section>
                      )}

                      {contactId && (
                        <section className="p-4">
                          <QualificationPanel contactId={contactId} />
                        </section>
                      )}

                      {canDeleteChat && conversationId && (
                        <section className="border-t border-line p-2">
                          <button
                            type="button"
                            onClick={() => setDeleteTarget({
                              conversationId,
                              name: contactName,
                              avatarUrl: contactAvatar ?? null,
                              contactId: contactId ?? null,
                            })}
                            className="flex w-full items-center gap-3 rounded-lg px-3 py-3 text-start text-[14px] font-medium text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400"
                          >
                            <Trash2 className="h-[18px] w-[18px]" aria-hidden="true" />
                            {t('list.delete')}
                          </button>
                        </section>
                      )}
                    </div>
                  )}

                  {rightTab === 'notes' && conversationId && (
                    <div className="flex-1 overflow-hidden">
                      <InternalNotes conversationId={conversationId} />
                    </div>
                  )}

                  {rightTab === 'history' && conversationId && (
                    <AssignmentHistory conversationId={conversationId} />
                  )}
                </>
              )}
              </div>
            </motion.aside>
          </>
        )}
      </AnimatePresence>

      <DeleteChatSheet
        target={deleteTarget}
        onClose={() => setDeleteTarget(null)}
        onDeleted={(id) => { setShowRightPanel(false); onDeleted?.(id); }}
      />

      <Modal
        open={!!confirmDeleteIds}
        onClose={() => setConfirmDeleteIds(null)}
        aria-label={t('window.deleteMessagesTitle', { count: confirmDeleteIds?.length ?? 1 })}
        overlayClassName="bg-black/40 backdrop-blur-0"
        className="pop-enter w-full max-w-[340px] rounded-2xl bg-surface p-5 shadow-pop"
      >
        <h2 className="text-[17px] font-semibold text-ink">{t('window.deleteMessagesTitle', { count: confirmDeleteIds?.length ?? 1 })}</h2>
        <p className="mt-1.5 text-[14px] leading-5 text-ink-3">{t('window.deleteMessagesBody')}</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" onClick={() => setConfirmDeleteIds(null)} className="press h-11 rounded-full px-5 text-[15px] font-medium text-ink hover:bg-raised">
            {t('common:actions.cancel', 'Cancel')}
          </button>
          <button
            type="button"
            onClick={() => { const ids = confirmDeleteIds ?? []; setConfirmDeleteIds(null); void deleteMessages(ids); }}
            className="press h-11 rounded-full bg-red-600 px-5 text-[15px] font-semibold text-white hover:bg-red-700"
          >
            {t('window.deleteForMe')}
          </button>
        </div>
      </Modal>

      {forwardMessage !== null && (
        <ForwardModal
          message={forwardMessage}
          onClose={() => setForwardMessage(null)}
        />
      )}

      {showInteractiveComposer && conversationId && (
        <InteractiveComposer
          conversationId={conversationId}
          phone={recipientPhone || conversation?.contact?.phone || ''}
          provider="meta"
          onClose={() => setShowInteractiveComposer(false)}
          onSent={() => {
            fetchConversation();
            try { window.dispatchEvent(new Event('conversations:refetch')); } catch {}
          }}
        />
      )}

      <SaveContactModal
        isOpen={showSaveContactModal}
        onClose={() => setShowSaveContactModal(false)}
        phone={conversation?.contact?.phone || ''}
        name={conversation?.contact?.name}
        onSuccess={() => {
          fetchConversation();
          try { window.dispatchEvent(new Event('conversations:refetch')); } catch {}
          onContactSaved?.();
        }}
      />
    </div>
  );
}
