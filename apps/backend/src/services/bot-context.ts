import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { loadMedia } from '../lib/media';
import { transcribeAudio, type InlineMedia } from '../lib/gemini-provider';
import { getGeminiFamilies } from '../lib/gemini-models';
import { chatbotSettingsService } from './chatbot-settings.service';
import type { Msg } from './bot-turn';

// Turns stored messages into what the model reads: text, voice transcripts,
// pictures, and which messages belong to the current session and turn.

export interface StoredMessage {
  id: string;
  externalId: string;
  fromMe: boolean;
  body: string;
  type: string;
  mediaUrl: string | null;
  mediaMimeType: string | null;
  mediaFileName: string | null;
  metadata: unknown;
  timestamp: Date;
  seq: number;
}

const LOOKBACK = 60;
/** Messages carried over from before a long silence, so "as you said yesterday" still makes sense. */
const CARRY_OVER = 4;
/** When the bot takes a chat back from a person it reads at least this much of it. */
const TAKEOVER_CONTEXT = 20;
const MAX_IMAGES = 3;
const MAX_INLINE_BYTES = 14 * 1024 * 1024;

export async function recentMessages(conversationId: string): Promise<StoredMessage[]> {
  const rows = await prisma.message.findMany({
    where: { conversationId },
    orderBy: { sequenceNumber: 'desc' },
    take: LOOKBACK,
    select: {
      id: true, externalId: true, fromMe: true, body: true, type: true, mediaUrl: true, mediaMimeType: true,
      mediaFileName: true, metadata: true, timestamp: true, sequenceNumber: true,
    },
  });
  return rows.reverse().map(({ sequenceNumber, ...m }) => ({ ...m, seq: Number(sequenceNumber) }));
}

const isAudio = (m: StoredMessage) => m.type === 'AUDIO';
const isPhoto = (m: StoredMessage) => m.type === 'IMAGE' && m.mediaMimeType !== 'image/webp';
const transcriptOf = (m: StoredMessage) => (m.metadata as { transcript?: string } | null)?.transcript?.trim() || '';

/** The message as text. Never empty: models reject a turn with no content. */
export function messageText(m: StoredMessage): string {
  const body = m.body?.trim() ?? '';
  if (isAudio(m)) return transcriptOf(m) || '[voice message, could not be transcribed]';
  if (m.type === 'IMAGE') return [isPhoto(m) ? '[image]' : '[sticker]', body].filter(Boolean).join(' ');
  if (m.type === 'VIDEO') return ['[video you cannot watch]', body].filter(Boolean).join(' ');
  if (m.type === 'DOCUMENT') return [`[file you cannot open: ${m.mediaFileName ?? 'document'}]`, body].filter(Boolean).join(' ');
  return body || '[message type not supported]';
}

export interface TurnMessages {
  /** Customer messages this turn answers. */
  batch: StoredMessage[];
  history: StoredMessage[];
  /** No one has written to the customer in this session yet. */
  isFirstReply: boolean;
  /** Our side's last message came from a person: the bot is taking the chat back, not starting it. */
  afterTeam: boolean;
}

/**
 * Split a chat into the messages to answer now and the context before them.
 * `handledSeq` is the last message the bot dealt with; without it (chats from
 * before it was recorded) everything since our last message counts as unanswered.
 */
export function selectTurn(
  messages: StoredMessage[],
  opts: { handledSeq: number | null; humanRepliedAt?: Date | null; sessionGapHours: number; contextLength: number; teamMessageIds?: ReadonlySet<string> },
): TurnMessages {
  const gapMs = opts.sessionGapHours * 3_600_000;
  let sessionStart = 0;
  if (gapMs > 0) {
    for (let i = messages.length - 1; i > 0; i -= 1) {
      if (messages[i].timestamp.getTime() - messages[i - 1].timestamp.getTime() >= gapMs) { sessionStart = messages[i].seq; break; }
    }
  }
  const lastOut = [...messages].reverse().find((m) => m.fromMe);
  const afterTeam = Boolean(lastOut && opts.teamMessageIds?.has(lastOut.id));
  const after = opts.handledSeq ?? lastOut?.seq ?? -1;
  // WhatsApp times are whole seconds, so one message can look up to a second older than it is.
  const batch = messages.filter((m) => !m.fromMe && m.seq > after && m.seq >= sessionStart && !(opts.humanRepliedAt && m.timestamp.getTime() + 1000 <= opts.humanRepliedAt.getTime()));
  const ids = new Set(batch.map((m) => m.id));
  const before = messages.filter((m) => !ids.has(m.id));

  const session = before.filter((m) => m.seq >= sessionStart);
  const older = before.filter((m) => m.seq < sessionStart);
  return {
    batch,
    history: afterTeam
      ? before.slice(-Math.max(opts.contextLength, TAKEOVER_CONTEXT))
      : [...older.slice(-CARRY_OVER), ...session].slice(-Math.max(opts.contextLength, 1)),
    isFirstReply: !afterTeam && !session.some((m) => m.fromMe),
    afterTeam,
  };
}

/** Which of our messages a person wrote: not in the bot's log, and no later than the last human reply. */
export async function teamMessageIds(conversationId: string, messages: StoredMessage[], humanRepliedAt: Date | null): Promise<Set<string>> {
  // The reply is recorded just after WhatsApp accepts the message.
  const ours = humanRepliedAt ? messages.filter((m) => m.fromMe && m.timestamp <= humanRepliedAt) : [];
  if (ours.length === 0) return new Set();
  const logged = await prisma.botReplyLog.findMany({
    where: { conversationId, messageExternalId: { in: ours.map((m) => m.externalId) } },
    select: { messageExternalId: true },
  });
  const byBot = new Set(logged.map((r) => r.messageExternalId));
  return new Set(ours.filter((m) => !byBot.has(m.externalId)).map((m) => m.id));
}

export const toHistory = (messages: StoredMessage[]): Msg[] =>
  messages.map((m) => ({ role: m.fromMe ? 'assistant' : 'user', content: messageText(m) }));

async function inline(m: StoredMessage): Promise<InlineMedia | null> {
  const file = await loadMedia(m.mediaUrl, m.type);
  if (!file || file.buffer.length === 0 || file.buffer.length > MAX_INLINE_BYTES) return null;
  return { mimetype: (m.mediaMimeType ?? file.mimetype).split(';')[0].trim(), base64: file.buffer.toString('base64') };
}

/** Fill in `metadata.transcript` for voice notes that have none, and keep it for later turns. */
export async function transcribeVoiceNotes(messages: StoredMessage[]): Promise<void> {
  const key = chatbotSettingsService.get().geminiApiKey || process.env.GEMINI_API_KEY || '';
  for (const m of messages) {
    if (!isAudio(m) || transcriptOf(m)) continue;
    const audio = key ? await inline(m) : null;
    if (!audio) {
      logger.warn('bot.transcribe_skipped', { messageId: m.id, reason: key ? 'audio_unavailable' : 'no_gemini_key' });
      continue;
    }
    const f = await getGeminiFamilies(key);
    for (const model of [f.flash[0], f.flash[1], f.flashLite[0]].filter(Boolean)) {
      try {
        const transcript = await transcribeAudio({ apiKey: key, model, audio });
        if (transcript) {
          m.metadata = { ...((m.metadata as object | null) ?? {}), transcript };
          await prisma.message.update({ where: { id: m.id }, data: { metadata: m.metadata as object } });
        }
        break; // '' = nobody spoke; another model won't hear more
      } catch (err) {
        logger.warn('bot.transcribe_failed', { messageId: m.id, model, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }
}

/** Text, pictures and voice for the messages being answered. */
export async function readBatch(batch: StoredMessage[]): Promise<{ inboundText: string; images: InlineMedia[]; unheardVoice: boolean }> {
  await transcribeVoiceNotes(batch);
  const images: InlineMedia[] = [];
  const lines: string[] = [];
  for (const m of batch) {
    let text = messageText(m);
    if (isPhoto(m)) {
      const picture = images.length < MAX_IMAGES ? await inline(m) : null;
      if (picture) images.push(picture);
      else text = text.replace('[image]', '[image you cannot see: acknowledge it and ask what they need]');
    }
    lines.push(text);
  }
  return {
    inboundText: lines.join('\n'),
    images,
    unheardVoice: batch.length > 0 && batch.every((m) => isAudio(m) && !transcriptOf(m)),
  };
}
