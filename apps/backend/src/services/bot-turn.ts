// ─────────────────────────────────────────────────────────────────────────────
// One customer-bot turn: decides what a customer receives. The live WhatsApp
// path (ai-bot.service.ts) and the "Test your bot" panel both call
// decideBotReply, so they always behave the same. Nothing here touches the
// database or sends anything; the live path acts on the decision.
//
//   • Order: paused → team hours (if the bot keeps them) → handoff
//     trigger → ignore-first → rate limit → unreadable voice note → AI reply.
//   • First reply + welcome set:
//       toggle ON  → the welcome only.
//       toggle OFF → one message: welcome, then the AI's answer to what the
//                    customer actually wrote.
//     A salam ("السلام عليكم") is always returned first, deterministically.
//     The welcome is sent verbatim when it is in the customer's language (the
//     Arabic or the English/other welcome field); otherwise the model writes it
//     in the customer's language.
//   • Language = Auto: the reply follows the language of the customer's LAST
//     message, stated as the final instruction of the prompt.
//   • No usable AI reply → the fallback message and a handoff to a human.
// ─────────────────────────────────────────────────────────────────────────────

import { logger } from '../lib/logger';
import type { AiConfig } from './ai-config.service';
import { buildSystemPrompt, substituteVariables } from './ai-prompt-builder';
import { NoBotReplyError, routeBot, type BotRouteResult } from './model-router';
import { findTrigger, normalizeArabic } from '../lib/arabic';
import { isOpen, nextOpening, type Hours } from './bot-hours';
import type { InlineMedia } from '../lib/gemini-provider';
import { stripLeadingGreeting } from '../lib/strip-greeting';
import { DEFAULT_PLATFORM, pt, st } from './bot-platform';

export type Script = 'ar' | 'latin';
export type Msg = { role: 'user' | 'assistant'; content: string };

/** Which script a message is written in: Arabic, Latin (English etc.), or unknown (emoji/numbers only). */
export function detectScript(text: string): Script | null {
  const ar = (text.match(/[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/g) ?? []).length;
  const latin = (text.match(/[A-Za-zÀ-ɏ]/g) ?? []).length;
  if (!ar && !latin) return null;
  return ar >= latin ? 'ar' : 'latin';
}

const SALAM_AR = /(^|\s)(ال)?سلام\s+عليكم/;
const SALAM_LATIN = /\b(as+alam+u?|as-salamu|salam)\s*(o|u|a)?\s*alaikum\b/i;

/** The return greeting (from settings) when the customer opened with a salam, else ''. */
export function salamReturn(text: string, cfg?: AiConfig): string {
  const sent = cfg?.platform?.sent ?? DEFAULT_PLATFORM.sent;
  if (SALAM_AR.test(normalizeArabic(text))) return sent.salamReplyAr.trim();
  if (SALAM_LATIN.test(text)) return sent.salamReplyEn.trim();
  return '';
}

/** True when the message is nothing but a greeting (no question to answer). Words come from settings. */
export function isGreetingOnly(text: string, words: string[] = DEFAULT_PLATFORM.greetingWords): boolean {
  let rest = ` ${normalizeArabic(text)} `;
  // Longest first, so "السلام عليكم ورحمة الله" goes before "السلام عليكم".
  for (const w of [...words].sort((a, b) => b.length - a.length)) {
    const n = normalizeArabic(w);
    if (n) rest = rest.split(n).join(' ');
  }
  return rest.replace(/[\p{P}\p{S}\p{Emoji_Presentation}\s\d]/gu, '') === '';
}

/** The configured welcome in the customer's script, or null if none matches. */
function welcomeFor(cfg: AiConfig, script: Script | null): { text: string; verbatim: boolean } | null {
  const fields = [cfg.conversation.welcomeMessage, cfg.conversation.welcomeMessageEn]
    .map((w) => w?.trim() ?? '')
    .filter(Boolean);
  if (!fields.length) return null;
  const match = fields.find((w) => !script || detectScript(w) === script);
  return match ? { text: match, verbatim: true } : { text: fields[0], verbatim: false };
}

function languageDirective(cfg: AiConfig, script: Script | null): string {
  const lang = cfg.personality.language;
  if (lang === 'ar') return pt(cfg, 'replyArabic');
  if (lang === 'en') return pt(cfg, 'replyEnglish');
  if (script === 'ar') return pt(cfg, 'lastMessageArabic');
  if (script === 'latin') return pt(cfg, 'lastMessageLatin');
  return pt(cfg, 'lastMessageAny');
}

export interface BotTurnInput {
  cfg: AiConfig;
  /** Earlier messages, oldest first. May end with the current inbound message (it is de-duplicated). */
  history: Msg[];
  inboundText: string;
  /** True when the bot has not replied in this conversation yet. */
  isFirstReply: boolean;
  customerName?: string;
  goal?: string;
  /** Pictures sent with this turn. */
  images?: InlineMedia[];
  /** What the CRM already knows about this customer. */
  leadInfo?: string;
  /** A person from the team spoke with this customer: their latest messages, oldest first. */
  teamMessages?: string[];
  /** The contact's tag names. */
  tags?: string[];
  /** Set by decideBotReply: the message is about a topic the bot may price and close itself. */
  priceException?: boolean;
}

/** The model writes this alone to hand the chat to a human. Never reaches a customer. */
export const HANDOFF_MARK = '[[HANDOFF]]';

/** Placeholders for media are in English and in brackets; they say nothing about the customer's language. */
const spokenText = (text: string) => text.replace(/\[[^\]]*\]/g, ' ');

function customerScript(inboundText: string, history: Msg[]): Script | null {
  const own = detectScript(spokenText(inboundText));
  if (own) return own;
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const script = history[i].role === 'user' ? detectScript(spokenText(history[i].content)) : null;
    if (script) return script;
  }
  return null;
}

/** {next_time} in the admin's messages. {{reply_time}} is its earlier name. */
const NEXT_TIME = /\{\{?\s*(?:next_time|reply_time)\s*\}?\}/g;
const comparable = (text: string) => normalizeArabic(text).replace(/\p{Extended_Pictographic}/gu, '').trim();

export interface BotTurnResult {
  /** The single message to send, or null when nothing usable was produced (caller sends the fallback or stays silent). */
  text: string | null;
  /** The model asked to hand the chat to a human. */
  handoff?: boolean;
  /** No usable AI reply; `text` then holds only the welcome, if one was owed. */
  failed?: boolean;
  route?: Omit<BotRouteResult, 'content'>;
  error?: string;
  retries?: number;
  latencyMs?: number;
  systemPrompt: string;
}

/**
 * The model wrote one of the admin's handoff messages itself: that promises a
 * human, so it becomes a real handoff. How strict is a setting (platform.replyHandoffDetection).
 */
function promisesHuman(cfg: AiConfig, answer: string): boolean {
  const p = cfg.platform ?? DEFAULT_PLATFORM;
  if (p.replyHandoffDetection === 'off') return false;
  const said = comparable(answer);
  const messages = [cfg.handoff.transferMessage, cfg.handoff.offHoursTransferMessage, cfg.handoff.dayOffTransferMessage]
    .filter((m) => m?.trim());
  if (p.replyHandoffDetection === 'exact') {
    // The whole message, with {next_time} matching anything.
    return messages.some((m) => {
      const parts = (m ?? '').split(NEXT_TIME).map(comparable);
      let at = 0;
      for (const part of parts) {
        const i = said.indexOf(part, at);
        if (i < 0) return false;
        at = i + part.length;
      }
      return parts.join('').length > 0;
    });
  }
  const min = Math.max(1, p.replyHandoffMinChars || 15);
  return messages
    .flatMap((m) => (m ?? '').split(NEXT_TIME))
    .map(comparable)
    .some((part) => part.length >= min && said.includes(part));
}

/** The exact system prompt one turn sends to the model, and what decides it. No model call. */
export function buildTurnPrompt(input: BotTurnInput) {
  const { cfg, inboundText } = input;
  const script = customerScript(inboundText, input.history);
  const vars = { customerName: input.customerName, companyName: cfg.company.name || undefined };
  const salam = salamReturn(inboundText, cfg);

  const welcome = input.isFirstReply ? welcomeFor(cfg, script) : null;
  const welcomeText = welcome ? substituteVariables(welcome.text, cfg, vars) : '';
  const exact = Boolean(cfg.conversation.welcomeMessageExact);

  // Turn-specific instructions, appended LAST so they win over the generic prompt.
  const turn: string[] = [];
  if (welcome && welcome.verbatim) {
    turn.push(pt(cfg, 'welcomeAlreadySent', { welcome: welcomeText }));
  } else if (welcome) {
    turn.push(pt(cfg, exact ? 'welcomeOnlyTranslated' : 'welcomeOpenTranslated', { welcome: welcomeText }));
  }
  if (salam) turn.push(pt(cfg, 'salamAlreadySent', { salam }));
  const canHandOff = cfg.handoff.enabled || cfg.safety.humanEscalation;
  if (canHandOff) {
    const questions = cfg.sales.mode !== 'off' && cfg.sales.leadQualificationQuestions.some((q) => q.trim());
    turn.push(pt(cfg, 'handoffMark', { mark: HANDOFF_MARK, qualified: questions ? pt(cfg, 'handoffMarkQualified') : '' }));
  }
  if (input.priceException) turn.push(pt(cfg, 'priceException'));
  if (/https?:\/\/|www\./i.test(inboundText)) turn.push(pt(cfg, 'noLinks'));
  turn.push(languageDirective(cfg, script));

  const limits = cfg.platform?.limits ?? DEFAULT_PLATFORM.limits;
  const base = buildSystemPrompt(cfg, { customerName: input.customerName, isFirstMessage: input.isFirstReply && !welcome });
  const goal = input.goal?.trim().slice(0, limits.goalMaxChars);
  const team = input.teamMessages?.length
    ? pt(cfg, 'teamTalked', {
      messages: input.teamMessages.map((m) => `- ${m.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n'),
      handoff: canHandOff ? pt(cfg, 'teamTalkedHandoff') : '',
    })
    : '';
  const turnText = turn.filter((l) => l.trim()).join('\n');
  const systemPrompt = [
    base,
    input.leadInfo ? pt(cfg, 'leadInfo', { info: input.leadInfo }) : '',
    team,
    goal ? pt(cfg, 'goal', { goal }) : '',
    turnText ? [pt(cfg, 'turnHeader'), turnText].filter(Boolean).join('\n') : '',
  ].filter((p) => p.trim()).join('\n\n');

  return { script, salam, welcome, welcomeText, exact, systemPrompt };
}

export async function runBotTurn(input: BotTurnInput): Promise<BotTurnResult> {
  const { cfg, inboundText } = input;
  const { script, salam, welcome, welcomeText, exact, systemPrompt } = buildTurnPrompt(input);
  const join = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join('\n\n');

  // Welcome needs no model: toggle ON, or the customer only said hello.
  if (welcome?.verbatim && (exact || (isGreetingOnly(inboundText, cfg.platform?.greetingWords) && !input.images?.length))) {
    return { text: join(salam, welcomeText), systemPrompt };
  }

  const history = [...input.history];
  const last = history[history.length - 1];
  if (last?.role === 'user' && last.content.trim() === inboundText.trim()) history.pop();

  const prefix = welcome?.verbatim ? join(salam, welcomeText) : salam;
  try {
    const { content, ...route } = await routeBot({
      systemPrompt,
      messages: [...history, { role: 'user', content: inboundText }],
      images: input.images,
      maxTokens: cfg.general.maxTokens,
      temperature: cfg.general.temperature,
      expectArabic: cfg.personality.language === 'ar' || (cfg.personality.language === 'auto' && script === 'ar'),
      blindImageNote: pt(cfg, 'cannotSeeImage'),
    });
    const answer = content.split(HANDOFF_MARK).join('').trim();
    const promised = promisesHuman(cfg, answer);
    if (content.includes(HANDOFF_MARK) || promised) return { text: prefix || null, handoff: true, route, systemPrompt };
    const p = cfg.platform ?? DEFAULT_PLATFORM;
    const body = prefix && p.stripRepeatedGreeting
      ? stripLeadingGreeting(answer, {
        phrases: [...p.replyGreetings, ...p.greetingWords, p.sent.salamReplyAr, p.sent.salamReplyEn],
        welcome: welcomeText,
        customerName: input.customerName,
        // The welcome is not in the customer's language, so the model was asked to write it.
        salamOnly: Boolean(welcome && !welcome.verbatim),
      })
      : answer;
    return { text: join(prefix, body) || null, route, systemPrompt };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logger.warn('bot_turn.no_reply', { error });
    const spent = err instanceof NoBotReplyError ? { retries: err.retries, latencyMs: err.latencyMs } : {};
    return { text: prefix || null, failed: true, error, ...spent, systemPrompt };
  }
}

// ── The whole decision ───────────────────────────────────────────────────────

/** A built-in message from settings, in the customer's language. */
const builtIn = (cfg: AiConfig, base: 'transfer' | 'offHours' | 'unheardVoice' | 'soon'): Record<'ar' | 'en', string> => ({
  ar: st(cfg, `${base}Ar`),
  en: st(cfg, `${base}En`),
});

function replyLanguage(cfg: AiConfig, script: Script | null): 'ar' | 'en' {
  if (cfg.personality.language !== 'auto') return cfg.personality.language;
  return script === 'latin' ? 'en' : 'ar';
}

const teamHours = (cfg: AiConfig): Hours => {
  const h = cfg.handoff;
  return { start: h.teamHoursStart, end: h.teamHoursEnd, days: h.teamDays?.length ? h.teamDays : undefined, timezone: cfg.gating.timezone };
};

/** The admin's wording with {next_time} filled, or the built-in one when it is blank or Arabic for a customer who isn't. */
function say(custom: string | undefined, builtIn: Record<'ar' | 'en', string>, lang: 'ar' | 'en', when: string): string {
  const own = custom?.trim() ?? '';
  const usable = own && !(lang === 'en' && detectScript(own.replace(NEXT_TIME, '')) === 'ar');
  return (usable ? own : builtIn[lang]).replace(NEXT_TIME, when);
}


/** What the customer is told on a handoff, including when the team is back if it is closed now. */
export function transferText(cfg: AiConfig, lang: 'ar' | 'en', now: Date): string {
  const h = cfg.handoff;
  const next = isOpen(teamHours(cfg), now) ? null : nextOpening(teamHours(cfg), now, lang);
  if (!next) return say(h.transferMessage, builtIn(cfg, 'transfer'), lang, builtIn(cfg, 'soon')[lang]);
  const own = (next.daysAhead > 1 && h.dayOffTransferMessage?.trim()) || h.offHoursTransferMessage;
  return say(own, builtIn(cfg, 'offHours'), lang, next.when);
}

export interface BotDecisionInput extends BotTurnInput {
  /** The chat is already with a human. */
  paused?: boolean;
  /** Every message in this turn was a voice note that could not be transcribed. */
  unheardVoice?: boolean;
  /** True when the customer's very first message is the one being answered. */
  isFirstInbound?: boolean;
  repliesLastHour?: number;
  now?: Date;
}

export interface BotDecision {
  action: 'reply' | 'handoff' | 'silent';
  text: string | null;
  /** Why: logged for every turn, and shown in the test panel when nothing is sent. */
  reason: string;
  route?: BotTurnResult['route'];
  retries?: number;
  latencyMs?: number;
  systemPrompt?: string;
}

export async function decideBotReply(input: BotDecisionInput): Promise<BotDecision> {
  const { cfg, inboundText } = input;
  const now = input.now ?? new Date();
  const lang = replyLanguage(cfg, customerScript(inboundText, input.history));
  const silent = (reason: string): BotDecision => ({ action: 'silent', text: null, reason });

  if (input.paused) return silent('handed_off');
  if (!inboundText.trim() && !input.images?.length && !input.unheardVoice) return silent('empty_message');

  const g = cfg.gating;
  const closed = !isOpen(teamHours(cfg), now);
  if (g.replySchedule === 'team_hours' && closed) {
    if (!g.offHoursMessage?.trim()) return silent('outside_business_hours');
    const text = say(g.offHoursMessage, builtIn(cfg, 'offHours'), lang, nextOpening(teamHours(cfg), now, lang)?.when ?? builtIn(cfg, 'soon')[lang]);
    return { action: 'reply', text, reason: 'outside_business_hours' };
  }

  const platform = cfg.platform ?? DEFAULT_PLATFORM;
  const spoken = spokenText(inboundText);
  const handOffNow = (reason: string): BotDecision => {
    const salam = salamReturn(inboundText, cfg);
    return { action: 'handoff', text: [salam, transferText(cfg, lang, now)].filter(Boolean).join('\n\n'), reason };
  };
  if (cfg.handoff.enabled) {
    const words = [
      ...(Object.keys(cfg.handoff.triggers) as Array<keyof AiConfig['handoff']['triggers']>)
        .flatMap((k) => (cfg.handoff.triggers[k] ? platform.intentWords[k] ?? [] : [])),
      ...cfg.handoff.customTriggers,
    ];
    const hit = findTrigger(spoken, words);
    if (hit) return handOffNow(`trigger: ${hit}`);
  }

  // Price questions go to the team, except for topics the bot may price and close itself.
  const ph = platform.priceHandoff;
  const lastBotReply = [...input.history].reverse().find((m) => m.role === 'assistant')?.content ?? '';
  const tagged = (input.tags ?? []).some((t) => ph.exceptionTags.some((x) => normalizeArabic(x) === normalizeArabic(t)));
  const priceException = Boolean(
    tagged || findTrigger(spoken, ph.exceptions) || findTrigger(spokenText(lastBotReply), ph.exceptions),
  );
  if (cfg.handoff.enabled && ph.enabled && !priceException) {
    const hit = findTrigger(spoken, ph.words);
    if (hit) return handOffNow(`price_question: ${hit}`);
  }

  if (g.ignoreFirstMessage && input.isFirstInbound) return silent('ignore_first_message');
  if (g.maxResponsesPerHour > 0 && (input.repliesLastHour ?? 0) >= g.maxResponsesPerHour) return silent('hourly_limit');
  if (input.unheardVoice) return { action: 'reply', text: builtIn(cfg, 'unheardVoice')[lang], reason: 'voice_not_transcribed' };

  const r = await runBotTurn({ ...input, priceException });
  const meta = { route: r.route, retries: r.retries ?? r.route?.retries, latencyMs: r.latencyMs ?? r.route?.latencyMs, systemPrompt: r.systemPrompt };
  if (r.handoff) {
    return { action: 'handoff', text: [r.text, transferText(cfg, lang, now)].filter(Boolean).join('\n\n'), reason: 'model_handoff', ...meta };
  }
  if (r.failed || !r.text) {
    const tail = (!closed && g.fallbackMessage?.trim()) || transferText(cfg, lang, now);
    return { action: 'handoff', text: [r.text, tail].filter(Boolean).join('\n\n'), reason: `ai_failed: ${r.error ?? 'empty reply'}`.slice(0, 300), ...meta };
  }
  return { action: 'reply', text: r.text, reason: r.route ? 'answered' : 'welcome', ...meta };
}
