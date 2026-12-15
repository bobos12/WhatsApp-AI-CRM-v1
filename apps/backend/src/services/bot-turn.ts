// ─────────────────────────────────────────────────────────────────────────────
// One customer-bot turn: decides what a customer receives for an inbound
// message. The live WhatsApp path (via GroqBotProvider) and the "Test your bot"
// panel both call runBotTurn, so they always behave the same.
//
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
// ─────────────────────────────────────────────────────────────────────────────

import { logger } from '../lib/logger';
import type { AiConfig } from './ai-config.service';
import { buildSystemPrompt, substituteVariables } from './ai-prompt-builder';
import { routeChat } from './model-router';

export type Script = 'ar' | 'latin';
type Msg = { role: 'user' | 'assistant'; content: string };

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
  if (SALAM_AR.test(text)) return 'وعليكم السلام ورحمة الله وبركاته';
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
  let rest = ` ${text.toLowerCase()} `;
  for (const w of GREETING_WORDS) rest = rest.split(w).join(' ');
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
}

export interface BotTurnResult {
  /** The single message to send, or null when nothing usable was produced (caller sends the fallback or stays silent). */
  text: string | null;
  provider?: string;
  model?: string;
  systemPrompt: string;
}

export async function runBotTurn(input: BotTurnInput): Promise<BotTurnResult> {
  const { cfg, inboundText } = input;
  const script = detectScript(inboundText);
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
  turn.push(languageDirective(cfg, script));

  const base = buildSystemPrompt(cfg, { customerName: input.customerName, isFirstMessage: input.isFirstReply && !welcome });
  const goal = input.goal?.trim().slice(0, 600);
  const systemPrompt = [
    base,
    goal ? `## Goal for this conversation\nWork toward this goal while following every rule above. If a rule conflicts with it, the rule wins.\n${goal}` : '',
    `## This reply\n${turn.join('\n')}`,
  ].filter(Boolean).join('\n\n');

  // Welcome needs no model: toggle ON, or the customer only said hello.
  if (welcome?.verbatim && (exact || isGreetingOnly(inboundText))) {
    return { text: join(salam, welcomeText), systemPrompt };
  }

  const history = [...input.history];
  const last = history[history.length - 1];
  if (last?.role === 'user' && last.content.trim() === inboundText.trim()) history.pop();

  try {
    const r = await routeChat('bot', {
      systemPrompt,
      messages: [...history, { role: 'user', content: inboundText }],
      maxTokens: cfg.general.maxTokens,
      temperature: cfg.general.temperature,
    });
    const answer = r.content ?? '';
    const text = welcome?.verbatim ? join(salam, welcomeText, answer) : join(salam, answer);
    return { text: text || null, provider: r.provider, model: r.model, systemPrompt };
  } catch (err) {
    logger.warn('bot_turn.no_reply', { error: err instanceof Error ? err.message : String(err) });
    // The welcome is still owed on a first reply; add the fallback after it if one is set.
    if (welcome) {
      return { text: join(salam, welcomeText, cfg.gating.fallbackMessage ?? ''), systemPrompt };
    }
    return { text: null, systemPrompt };
  }
}
