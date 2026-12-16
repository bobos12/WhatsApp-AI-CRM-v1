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

/** The customary return greeting when the customer opened with a salam, else ''. */
export function salamReturn(text: string): string {
  if (SALAM_AR.test(normalizeArabic(text))) return 'وعليكم السلام ورحمة الله وبركاته';
  if (SALAM_LATIN.test(text)) return 'Wa alaikum assalam';
  return '';
}

const GREETING_WORDS = [
  'السلام عليكم ورحمة الله وبركاته', 'السلام عليكم ورحمة الله', 'السلام عليكم', 'سلام عليكم',
  'صباح الخير', 'مساء الخير', 'مرحباً', 'مرحبا', 'أهلاً', 'اهلاً', 'أهلا', 'اهلا', 'هلا والله', 'هلا', 'هاي',
  'assalamu alaikum', 'assalam alaikum', 'salam alaikum', 'salam',
  'good morning', 'good evening', 'good afternoon', 'hello', 'hey', 'hi there', 'hi',
];

/** True when the message is nothing but a greeting (no question to answer). */
export function isGreetingOnly(text: string): boolean {
  let rest = ` ${normalizeArabic(text)} `;
  for (const w of GREETING_WORDS) rest = rest.split(normalizeArabic(w)).join(' ');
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
  if (lang === 'ar') return 'Reply in Arabic.';
  if (lang === 'en') return 'Reply in English.';
  if (script === 'ar') return "The customer's last message is in Arabic. Reply in Arabic.";
  if (script === 'latin') {
    return "The customer's last message is NOT in Arabic. Reply in the language of that message (usually English) — do not reply in Arabic, even though some instructions, company information, or earlier messages are in Arabic.";
  }
  return "Reply in the language of the customer's last message.";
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

export async function runBotTurn(input: BotTurnInput): Promise<BotTurnResult> {
  const { cfg, inboundText } = input;
  const script = customerScript(inboundText, input.history);
  const vars = { customerName: input.customerName, companyName: cfg.company.name || undefined };
  const salam = salamReturn(inboundText);

  const welcome = input.isFirstReply ? welcomeFor(cfg, script) : null;
  const welcomeText = welcome ? substituteVariables(welcome.text, cfg, vars) : '';
  const exact = Boolean(cfg.conversation.welcomeMessageExact);
  const join = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join('\n\n');

  // Turn-specific instructions, appended LAST so they win over the generic prompt.
  const turn: string[] = [];
  if (welcome && welcome.verbatim) {
    turn.push(`The customer has just received this welcome, which opens the same message your reply is appended to:\n"${welcomeText}"\nDo not greet again and do not repeat or paraphrase the welcome. Go straight to answering what the customer wrote.`);
  } else if (welcome) {
    turn.push(exact
      ? `This is the customer's first message. Reply with ONLY this welcome, translated naturally into the customer's language — nothing else:\n"${welcomeText}"`
      : `This is the customer's first message. Open your reply with this welcome, translated naturally into the customer's language, then answer what they wrote:\n"${welcomeText}"`);
  }
  if (salam) {
    turn.push(`The customer greeted you with a salam; "${salam}" has already been written at the very start of this message — do not repeat it.`);
  }
  const canHandOff = cfg.handoff.enabled || cfg.safety.humanEscalation;
  if (canHandOff) {
    const questions = cfg.sales.mode !== 'off' && cfg.sales.leadQualificationQuestions.some((q) => q.trim());
    turn.push(`To hand this chat to a human, reply with exactly ${HANDOFF_MARK} and nothing else. Do that when a rule above says to hand off${questions ? ", or when the customer has answered the qualification questions and is ready for the team's next step" : ''}. Never tell the customer they are being transferred without it.`);
  }
  if (/https?:\/\/|www\./i.test(inboundText)) {
    turn.push('You cannot open links. Use the URL only as text and do not claim to have seen the page.');
  }
  turn.push(languageDirective(cfg, script));

  const base = buildSystemPrompt(cfg, { customerName: input.customerName, isFirstMessage: input.isFirstReply && !welcome });
  const goal = input.goal?.trim().slice(0, 600);
  const team = input.teamMessages?.length
    ? `## A team member already talked with this customer\nTheir latest messages, which are also in the chat below:\n${input.teamMessages.map((m) => `- ${m.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n')}\nContinue from where that conversation stopped. Do not start over, do not repeat the qualification questions, and do not ask for anything the customer already said. Never contradict what the team member told them.${canHandOff ? ' If only the team can answer or confirm, hand off.' : ''}`
    : '';
  const systemPrompt = [
    base,
    input.leadInfo ? `## What we already know about this customer\nRecorded earlier. Do not ask for it again.\n${input.leadInfo}` : '',
    team,
    goal ? `## Goal for this conversation\nWork toward this goal while following every rule above. If a rule conflicts with it, the rule wins.\n${goal}` : '',
    `## This reply\n${turn.join('\n')}`,
  ].filter(Boolean).join('\n\n');

  // Welcome needs no model: toggle ON, or the customer only said hello.
  if (welcome?.verbatim && (exact || (isGreetingOnly(inboundText) && !input.images?.length))) {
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
    });
    const answer = content.split(HANDOFF_MARK).join('').trim();
    // Some prompts still make the model write the transfer message itself. That
    // promises a human, so it has to be a real handoff.
    const said = comparable(answer);
    const promised = [cfg.handoff.transferMessage, cfg.handoff.offHoursTransferMessage, cfg.handoff.dayOffTransferMessage]
      .flatMap((m) => (m ?? '').split(NEXT_TIME))
      .map(comparable)
      .some((part) => part.length >= 15 && said.includes(part));
    if (content.includes(HANDOFF_MARK) || promised) return { text: prefix || null, handoff: true, route, systemPrompt };
    return { text: join(prefix, answer) || null, route, systemPrompt };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    logger.warn('bot_turn.no_reply', { error });
    const spent = err instanceof NoBotReplyError ? { retries: err.retries, latencyMs: err.latencyMs } : {};
    return { text: prefix || null, failed: true, error, ...spent, systemPrompt };
  }
}

// ── The whole decision ───────────────────────────────────────────────────────

const HANDOFF_KEYWORDS: Record<keyof AiConfig['handoff']['triggers'], string[]> = {
  complaint: ['complaint', 'complain', 'شكوى', 'اشتكي'],
  refund: ['refund', 'money back', 'استرداد', 'استرجاع', 'ارجاع المبلغ'],
  manager: ['manager', 'supervisor', 'مدير', 'مسؤول'],
  humanAgent: ['human', 'agent', 'real person', 'representative', 'موظف', 'شخص حقيقي', 'خدمة العملاء'],
  technicalSupport: ['technical support', 'tech support', 'not working', 'broken', 'دعم فني', 'مشكلة تقنية', 'لا يعمل'],
};

const SAY = {
  transfer: {
    ar: 'تمام، بحوّلك لأحد أعضاء فريقنا وبيرد عليك هنا بعد شوي.',
    en: "Sure, I'm passing you to a member of our team. They'll reply to you here shortly.",
  },
  offHours: {
    ar: 'وصلتنا رسالتك، وفريقنا يرد عليك {next_time}.',
    en: 'We got your message. Our team will reply {next_time}.',
  },
  unheardVoice: {
    ar: 'اعذرني، ما قدرت أسمع الرسالة الصوتية بوضوح. ممكن تكتب لي طلبك؟',
    en: "Sorry, I couldn't make out the voice message. Could you type your request for me?",
  },
};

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

const SOON = { ar: 'بعد شوي', en: 'shortly' };

/** What the customer is told on a handoff, including when the team is back if it is closed now. */
export function transferText(cfg: AiConfig, lang: 'ar' | 'en', now: Date): string {
  const h = cfg.handoff;
  const next = isOpen(teamHours(cfg), now) ? null : nextOpening(teamHours(cfg), now, lang);
  if (!next) return say(h.transferMessage, SAY.transfer, lang, SOON[lang]);
  const own = (next.daysAhead > 1 && h.dayOffTransferMessage?.trim()) || h.offHoursTransferMessage;
  return say(own, SAY.offHours, lang, next.when);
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
    const text = say(g.offHoursMessage, SAY.offHours, lang, nextOpening(teamHours(cfg), now, lang)?.when ?? SOON[lang]);
    return { action: 'reply', text, reason: 'outside_business_hours' };
  }

  if (cfg.handoff.enabled) {
    const words = [
      ...Object.entries(HANDOFF_KEYWORDS).flatMap(([k, v]) => (cfg.handoff.triggers[k as keyof typeof HANDOFF_KEYWORDS] ? v : [])),
      ...cfg.handoff.customTriggers,
    ];
    const hit = findTrigger(spokenText(inboundText), words);
    if (hit) {
      const salam = salamReturn(inboundText);
      return { action: 'handoff', text: [salam, transferText(cfg, lang, now)].filter(Boolean).join('\n\n'), reason: `trigger: ${hit}` };
    }
  }

  if (g.ignoreFirstMessage && input.isFirstInbound) return silent('ignore_first_message');
  if (g.maxResponsesPerHour > 0 && (input.repliesLastHour ?? 0) >= g.maxResponsesPerHour) return silent('hourly_limit');
  if (input.unheardVoice) return { action: 'reply', text: SAY.unheardVoice[lang], reason: 'voice_not_transcribed' };

  const r = await runBotTurn(input);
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
