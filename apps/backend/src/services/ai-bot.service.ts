import { prisma } from '../lib/prisma';
import { logger } from '../lib/logger';
import { runWithTenant, runAsPlatform } from '../lib/tenant-context';
import { emitRealtime } from '../realtime/socket';
import { aiConfigService, type AiConfig } from './ai-config.service';
import { markBotReplied } from '../conversations/reply-tracking';
import { messageText, readBatch, recentMessages, selectTurn, teamMessageIds, toHistory } from './bot-context';
import { decideBotReply, type BotDecision } from './bot-turn';
import { leadInfoText, prepareForHuman, removeNeedsHumanTag } from './handoff.service';

// The live WhatsApp side of the customer bot: when to answer, sending, handoff
// state and logging. WHAT to answer is decided in bot-turn.ts, shared with the
// test panel.

// ── Burst window: how long to wait after the customer's LAST message before
//    the bot answers. Customers usually send a single question across several
//    quick messages, so a real agent waits until they've clearly finished, then
//    replies once covering everything. Configurable via gating.batchWindowSeconds.
const MIN_BATCH_WINDOW_MS = 1_000;
const MAX_BATCH_WINDOW_MS = 30_000;
// Extra grace added when the last message looks unfinished (no sentence-ending
// punctuation) — a strong hint the customer is still mid-thought.
const UNFINISHED_GRACE_MS = 4_000;

/** A pending reply this old has lost its in-memory timer: longer than any wait plus a reply. */
const STALE_PENDING_MS = 150_000;
/** Past this, answering out of the blue is worse than leaving it to the team. */
const TOO_LATE_MS = 60 * 60_000;
const SWEEP_EVERY_MS = 60_000;

interface InboundCtx { phone: string; teamId: string | null }

/** Per-conversation state for coalescing a burst of messages into one reply. */
interface InboundState {
  timer: NodeJS.Timeout | null;
  ctx: InboundCtx;
  latestText: string;
  /** True while a reply is being generated/sent for this conversation. */
  generating: boolean;
  /** True when new messages arrived while a reply was in flight. */
  pending: boolean;
}

interface LogExtra {
  provider?: string;
  model?: string;
  finishReason?: string | null;
  usedFallback?: boolean;
  latencyMs?: number;
  retries?: number;
}

export type BotGate = { active: true } | { active: false; reason: string };

export interface TurnOutcome { action: BotDecision['action']; text: string | null; reason: string; sent: boolean }

const pauseEnd = (cfg: AiConfig) => new Date(Date.now() + (cfg.gating.pauseDurationHours || 24) * 3_600_000);

class AiBotService {
  // Per-conversation burst-coalescing state (debounce timer + in-flight guard).
  private readonly inbound = new Map<string, InboundState>();

  /**
   * Debounced entry point for inbound messages. Like a human agent, the bot
   * waits until the customer has clearly finished sending before it answers, so
   * a burst of consecutive messages (one question split across several bubbles)
   * gets ONE complete reply covering everything — not a reply per message.
   *
   * Each new message resets the quiet-period timer. If the customer keeps typing
   * while a reply is already being generated, that reply is NOT interrupted; the
   * new messages get their own turn afterwards.
   */
  async scheduleInboundReply(conversationId: string, inboundText: string, ctx: InboundCtx): Promise<void> {
    let st = this.inbound.get(conversationId);
    if (!st) {
      st = { timer: null, ctx, latestText: inboundText, generating: false, pending: false };
      this.inbound.set(conversationId, st);
    }
    st.ctx = ctx;
    st.latestText = inboundText;
    if (st.generating) {
      st.pending = true;
    } else {
      if (st.timer) clearTimeout(st.timer);
      st.timer = this.armFlushTimer(conversationId, inboundText);
    }
    // The timer lives in memory; this is what lets the sweeper recover it after a restart.
    await prisma.conversation.update({ where: { id: conversationId }, data: { botPendingAt: new Date() } })
      .catch((err) => logger.warn('ai_bot.pending_mark_failed', { conversationId, error: String(err) }));
  }

  /** Create the quiet-period timer that flushes a conversation's pending reply. */
  private armFlushTimer(conversationId: string, latestText: string): NodeJS.Timeout {
    const timer = setTimeout(() => {
      void this.flushInbound(conversationId);
    }, this.resolveBatchWindowMs(latestText));
    if (typeof timer.unref === 'function') timer.unref();
    return timer;
  }

  /** Quiet period (ms) to wait before replying, based on config + message shape. */
  private resolveBatchWindowMs(latestText: string): number {
    const configured = (aiConfigService.get().gating.batchWindowSeconds ?? 8) * 1000;
    const base = Math.min(Math.max(configured, MIN_BATCH_WINDOW_MS), MAX_BATCH_WINDOW_MS);
    // Still mid-thought? Give them a little longer to finish.
    const looksUnfinished = !/[.!?…؟。]['"”’)\]]?\s*$/u.test(latestText.trim());
    return looksUnfinished ? Math.min(base + UNFINISHED_GRACE_MS, MAX_BATCH_WINDOW_MS) : base;
  }

  /**
   * Fire the actual reply for a conversation once its quiet period elapses,
   * guarding against overlapping generations.
   */
  private async flushInbound(conversationId: string): Promise<void> {
    const st = this.inbound.get(conversationId);
    if (!st) return;
    st.timer = null;
    if (st.generating) return; // safety: never run two generations at once
    st.generating = true;
    try {
      await this.answer(conversationId, st.ctx);
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      logger.error('ai_bot.turn_failed', { conversationId, error });
      // botPendingAt is still set, so the sweeper tries this turn again.
      await this.log(conversationId, { outcome: 'silent', reason: `error: ${error}`.slice(0, 300) });
    } finally {
      st.generating = false;
      if (st.pending) {
        // Messages arrived while we were replying — wait again, then answer them.
        st.pending = false;
        st.timer = this.armFlushTimer(conversationId, st.latestText);
      } else {
        this.inbound.delete(conversationId);
      }
    }
  }

  // ── Recovery ───────────────────────────────────────────────────────────────

  /** Pick up customer messages whose timer was lost to a restart or a failed turn. */
  startRecovery(): void {
    const tick = () => void this.recoverPending().catch((err) => logger.warn('ai_bot.recovery_failed', { error: String(err) }));
    tick();
    setInterval(tick, SWEEP_EVERY_MS).unref();
  }

  async recoverPending(now = new Date()): Promise<void> {
    const stale = await runAsPlatform(async () => prisma.conversation.findMany({
      where: { botPendingAt: { lt: new Date(now.getTime() - STALE_PENDING_MS) } },
      select: { id: true, tenantId: true, teamId: true, botPendingAt: true, lastInboundAt: true, contact: { select: { phone: true } } },
      take: 50,
    }));
    for (const c of stale) {
      if (!c.tenantId || this.inbound.has(c.id)) continue;
      await runWithTenant(c.tenantId, async () => {
        const tooLate = !c.lastInboundAt || now.getTime() - c.lastInboundAt.getTime() > TOO_LATE_MS;
        // Claiming by the exact old value means two processes never both answer.
        const { count } = await prisma.conversation.updateMany({
          where: { id: c.id, botPendingAt: c.botPendingAt },
          data: { botPendingAt: tooLate ? null : now },
        });
        if (count === 0) return;
        if (tooLate) {
          logger.error('ai_bot.reply_missed', { conversationId: c.id });
          await this.log(c.id, { outcome: 'silent', reason: 'missed: found too late to answer' });
          return;
        }
        logger.warn('ai_bot.recovered', { conversationId: c.id });
        this.inbound.set(c.id, { timer: null, ctx: { phone: c.contact.phone, teamId: c.teamId }, latestText: '', generating: false, pending: false });
        await this.flushInbound(c.id);
      });
    }
  }

  // ── Gate ───────────────────────────────────────────────────────────────────

  /**
   * Whether the bot may answer in this conversation.
   *
   * Precedence (highest first):
   *   1. With a human (botPausedUntil) → silent, even when the chat is set
   *      to always-on: otherwise the bot talks over the person it just promised.
   *      Turning the bot on again by hand clears the pause.
   *   2. Per-chat override, when targeting respects it → on or off for this chat.
   *   3. Master switch off → silent.
   *   4. Targeting: everyone, or only contacts matching the rules.
   */
  async gate(conversationId: string): Promise<BotGate> {
    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: {
        botEnabled: true,
        botOverride: true,
        botPausedUntil: true,
        contact: {
          select: {
            lifecycleStage: true,
            contactTags: { select: { tag: { select: { name: true } } } },
          },
        },
      },
    });
    if (!conv) return { active: false, reason: 'conversation_gone' };

    if (conv.botPausedUntil) {
      if (conv.botPausedUntil > new Date()) return { active: false, reason: 'handed_off' };
      await this.resumeBot(conversationId);
    }

    const cfg = await aiConfigService.load();
    if (cfg.targeting.respectPerChatOverride) {
      const override = conv.botOverride ?? (conv.botEnabled ? true : null);
      if (override === true) return { active: true };
      if (override === false) return { active: false, reason: 'off_for_this_chat' };
    }
    if (!cfg.enabled) return { active: false, reason: 'bot_off' };
    if (cfg.targeting.mode === 'all') return { active: true };

    const matches = await this.matchesTargeting(conversationId, cfg, {
      lifecycleStage: conv.contact?.lifecycleStage ?? null,
      tagNames: (conv.contact?.contactTags ?? []).map((ct) => ct.tag.name),
    });
    return matches ? { active: true } : { active: false, reason: 'not_in_audience' };
  }

  /**
   * Evaluate the rule-based audience filter for a conversation. Returns true
   * when the contact passes every active rule (tags, lifecycle stage, and
   * new-vs-returning). Empty/`all` rules are treated as "no constraint".
   */
  private async matchesTargeting(
    conversationId: string,
    cfg: AiConfig,
    contact: { lifecycleStage: string | null; tagNames: string[] },
  ): Promise<boolean> {
    const t = cfg.targeting;
    const tagSet = new Set(contact.tagNames.map((n) => n.toLowerCase()));

    // Exclude tags take precedence over everything else.
    if (t.excludeTags.some((tag) => tagSet.has(tag.toLowerCase()))) return false;

    // Include tags: contact must carry at least one when the list is non-empty.
    const include = t.includeTags.filter((tag) => tag.trim());
    if (include.length > 0 && !include.some((tag) => tagSet.has(tag.toLowerCase()))) return false;

    // Lifecycle stage filter.
    const stages = t.lifecycleStages.filter((s) => s.trim());
    if (stages.length > 0) {
      const stage = (contact.lifecycleStage ?? '').toUpperCase();
      if (!stages.some((s) => s.toUpperCase() === stage)) return false;
    }

    // New vs returning: "new" = this is the customer's first inbound message.
    if (t.audience !== 'all') {
      const inboundCount = await prisma.message.count({
        where: { conversationId, fromMe: false },
      });
      const isNew = inboundCount <= 1;
      if (t.audience === 'new_only' && !isNew) return false;
      if (t.audience === 'returning_only' && isNew) return false;
    }

    return true;
  }

  /** Let the bot answer again: clears the pause and the handoff it belonged to. */
  async resumeBot(conversationId: string): Promise<void> {
    const conv = await prisma.conversation.update({
      where: { id: conversationId },
      data: { botPausedUntil: null, handoffAt: null },
      select: { teamId: true, contactId: true },
    });
    emitRealtime('conversation:updated', { conversationId, botPausedUntil: null }, conv.teamId);
    await removeNeedsHumanTag(conv.contactId).catch(() => {});
    logger.info('ai_bot.resumed', { conversationId });
  }

  /**
   * A team member replied from the CRM. Depending on the settings the bot either
   * picks the chat up again, or stays out of it until the person goes quiet.
   */
  async onHumanReply(conversationId: string): Promise<void> {
    const conv = await prisma.conversation.findUnique({
      where: { id: conversationId },
      select: { handoffAt: true, botPausedUntil: true, botOverride: true, contactId: true, teamId: true },
    });
    if (!conv) return;
    const cfg = await aiConfigService.load();
    const paused = Boolean(conv.botPausedUntil && conv.botPausedUntil > new Date());
    if (cfg.handoff.resumeOnHumanReply) {
      if (conv.handoffAt || paused) await this.resumeBot(conversationId);
      return;
    }
    if (conv.handoffAt) await removeNeedsHumanTag(conv.contactId);
    const botRuns = conv.botOverride ?? cfg.enabled;
    if (!paused && !botRuns) return;
    if (paused && !cfg.handoff.resetPauseOnHumanMessage) return;
    const until = pauseEnd(cfg);
    await prisma.conversation.update({ where: { id: conversationId }, data: { botPausedUntil: until } });
    emitRealtime('conversation:updated', { conversationId, botPausedUntil: until.toISOString() }, conv.teamId);
  }

  // ── Answering ──────────────────────────────────────────────────────────────

  /**
   * Answer everything the customer sent since the bot last dealt with this chat.
   * Every call ends in one BotReplyLog row: a reply, a handoff, or why not.
   * `force` (the in-chat simulator) skips the on/off checks, nothing else.
   */
  async answer(conversationId: string, ctx: InboundCtx, opts: { force?: boolean } = {}): Promise<TurnOutcome> {
    const startedAt = new Date();
    const messages = await recentMessages(conversationId);
    const newest = messages[messages.length - 1]?.seq ?? 0;

    const silent = async (reason: string, extra: LogExtra = {}): Promise<TurnOutcome> => {
      await this.settle(conversationId, newest, startedAt);
      await this.log(conversationId, { outcome: 'silent', reason, ...extra });
      return { action: 'silent', text: null, reason, sent: false };
    };
    const blockedBy = async (): Promise<string | null> => {
      const gate = await this.gate(conversationId);
      if (gate.active || (opts.force && gate.reason !== 'handed_off')) return null;
      return gate.reason;
    };

    const blocked = await blockedBy();
    if (blocked) return silent(blocked);

    const cfg = await aiConfigService.load();
    const conv = await prisma.conversation.findUniqueOrThrow({
      where: { id: conversationId },
      select: { botGoal: true, botHandledSeq: true, lastHumanReplyAt: true, contact: { select: { name: true, customFields: true, contactTags: { select: { tag: { select: { name: true } } } } } } },
    });
    const byTeam = await teamMessageIds(conversationId, messages, conv.lastHumanReplyAt);
    const turn = selectTurn(messages, {
      teamMessageIds: byTeam,
      handledSeq: conv.botHandledSeq,
      humanRepliedAt: conv.lastHumanReplyAt,
      sessionGapHours: cfg.memory.sessionGapHours,
      contextLength: cfg.memory.contextLength || cfg.platform.limits.defaultContextLength,
    });
    if (turn.batch.length === 0) return silent('already_answered');

    const { inboundText, images, unheardVoice } = await readBatch(turn.batch);

    const decision = await decideBotReply({
      cfg,
      history: toHistory(turn.history),
      inboundText,
      images,
      unheardVoice,
      isFirstReply: turn.isFirstReply,
      isFirstInbound: cfg.gating.ignoreFirstMessage
        ? (await prisma.message.count({ where: { conversationId, fromMe: false } })) <= 1
        : false,
      repliesLastHour: cfg.gating.maxResponsesPerHour > 0
        ? await prisma.message.count({ where: { conversationId, fromMe: true, timestamp: { gte: new Date(Date.now() - 3_600_000) } } })
        : 0,
      customerName: cfg.memory.rememberName ? conv.contact?.name ?? undefined : undefined,
      leadInfo: leadInfoText(conv.contact?.customFields, { includeName: cfg.memory.rememberName }),
      goal: conv.botGoal ?? undefined,
      teamMessages: turn.history.filter((m) => byTeam.has(m.id)).slice(-cfg.platform.limits.teamMessagesShown).map(messageText),
      tags: conv.contact?.contactTags.map((t) => t.tag.name) ?? [],
    });
    const meta: LogExtra = {
      provider: decision.route?.provider,
      model: decision.route?.model,
      finishReason: decision.route?.finishReason,
      usedFallback: decision.route?.usedFallback,
      latencyMs: decision.latencyMs,
      retries: decision.retries,
    };
    if (decision.action === 'silent' || !decision.text) return silent(decision.reason, meta);

    if (cfg.gating.typingDelayMs > 0) {
      await new Promise<void>((r) => setTimeout(r, Math.min(cfg.gating.typingDelayMs, cfg.platform.limits.typingDelayMaxMs)));
    }

    // The model took seconds. A person may have answered or switched the bot off meanwhile.
    const blockedNow = await blockedBy();
    if (blockedNow) return silent(blockedNow, meta);
    const now = await prisma.conversation.findUnique({ where: { id: conversationId }, select: { lastHumanReplyAt: true } });
    if (now?.lastHumanReplyAt && now.lastHumanReplyAt > startedAt) return silent('human_replied_first', meta);

    const handoff = decision.action === 'handoff';
    if (handoff && !(await this.claimHandoff(conversationId, cfg, ctx.teamId))) return silent('already_handed_off', meta);

    // Settled before sending: if the process dies mid-send, the customer must not get the reply twice.
    await this.settle(conversationId, newest, startedAt);

    let messageExternalId: string | undefined;
    let sendError = '';
    try {
      // Lazy import breaks the circular dep: ai-bot → sender → getOrCreate → ...
      const { providerManager } = await import('../providers/manager');
      messageExternalId = (await providerManager.sendMessage({ phone: ctx.phone, text: decision.text, conversationId })).messageId;
      await markBotReplied(conversationId);
    } catch (err) {
      sendError = err instanceof Error ? err.message : String(err);
      logger.error('ai_bot.send_failed', { conversationId, error: sendError });
    }
    await this.log(conversationId, {
      ...meta,
      outcome: sendError ? 'send_failed' : decision.action,
      reason: (sendError ? `${decision.reason}; ${sendError}` : decision.reason).slice(0, 300),
      messageExternalId,
      handoff,
    });
    // Still hand over when the message failed to send: the customer needs the human even more.
    if (handoff) await prepareForHuman(conversationId, cfg, decision.reason);
    return { action: decision.action, text: decision.text, reason: decision.reason, sent: !sendError };
  }

  /** Start a handoff exactly once: whoever flips handoffAt from null sends the transfer message. */
  private async claimHandoff(conversationId: string, cfg: AiConfig, teamId: string | null): Promise<boolean> {
    const until = pauseEnd(cfg);
    const { count } = await prisma.conversation.updateMany({
      where: { id: conversationId, handoffAt: null },
      data: { handoffAt: new Date(), botPausedUntil: until },
    });
    if (count === 1) emitRealtime('conversation:updated', { conversationId, botPausedUntil: until.toISOString() }, teamId);
    return count === 1;
  }

  /** Record that messages up to `seq` are dealt with. Anything that arrived since stays pending. */
  private async settle(conversationId: string, seq: number, startedAt: Date): Promise<void> {
    await prisma.conversation.updateMany({ where: { id: conversationId }, data: { botHandledSeq: seq } });
    await prisma.conversation.updateMany({ where: { id: conversationId, botPendingAt: { lte: startedAt } }, data: { botPendingAt: null } });
  }

  private async log(
    conversationId: string,
    row: LogExtra & { outcome: string; reason: string; messageExternalId?: string; handoff?: boolean },
  ): Promise<void> {
    logger.info('ai_bot.turn', { conversationId, ...row });
    await prisma.botReplyLog.create({ data: { conversationId, ...row } })
      .catch((err) => logger.warn('ai_bot.log_failed', { conversationId, error: String(err) }));
  }
}

export const aiBotService = new AiBotService();
