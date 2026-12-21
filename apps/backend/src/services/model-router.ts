// ─────────────────────────────────────────────────────────────────────────────
// Model routing for the CRM's AI features, across Gemini + Groq.
//
//   • Customer bot (routeBot): strong models only. The main model is tried twice,
//     then the allowed fallbacks once each. If none gives a usable reply it
//     throws, and the caller hands the chat to a human. A weak model never
//     answers a customer unless an admin explicitly allowed it.
//   • Lead qualification / CRM assistant (routeChat): internal features on cheap
//     models, so they don't use up the customer bot's quota.
//
// Gemini ids are discovered at runtime (see lib/gemini-models.ts), so new Google
// releases are picked up automatically and retired ones never 404.
// ─────────────────────────────────────────────────────────────────────────────

import { logger } from '../lib/logger';
import { chatbotSettingsService } from './chatbot-settings.service';
import { DEFAULT_GROQ_FAST, DEFAULT_GROQ_MAIN, groqChatWithFallback } from '../lib/groq-fallback';
import { callGeminiSingle, geminiCooldownMs, isGeminiAvailable, ModelHttpError, type InlineMedia } from '../lib/gemini-provider';
import { looksLikeReasoning, stripThoughts } from '../lib/sanitize-reply';
import { getGeminiFamilies, peekGeminiFamilies, type GeminiFamilies } from '../lib/gemini-models';

export type RouterFeature = 'bot' | 'qualification' | 'assistant';

interface Candidate { provider: 'gemini' | 'groq'; model: string }

/** The Groq models from settings: strong one first. */
export function groqModels(): [main: string, fast: string] {
  const s = chatbotSettingsService.get();
  return [s.groqMainModel || DEFAULT_GROQ_MAIN, s.groqFastModel || DEFAULT_GROQ_FAST];
}

const providerOf = (model: string): Candidate['provider'] => (/^(gemini|gemma)-/.test(model) ? 'gemini' : 'groq');

/** Models whose Arabic is not good enough to send to customers by default. */
export function isWeakModel(model: string): boolean {
  return /-lite\b|^gemma|8b|gpt-oss-20b/i.test(model);
}

/** The customer bot's models, main one first. */
function botChain(f: GeminiFamilies): Candidate[] {
  const s = chatbotSettingsService.get();
  const hasGemini = Boolean(s.geminiApiKey || process.env.GEMINI_API_KEY);
  const primary = s.botPrimaryModel || (hasGemini ? f.flash[0] : groqModels()[0]);
  const fallbacks = s.botFallbackModels ?? (hasGemini ? [f.flash[1], f.pro[0]] : []);
  return [...new Set([primary, ...fallbacks])]
    .filter((m): m is string => Boolean(m))
    .map((model) => ({ provider: providerOf(model), model }));
}

/** Everything an admin can pick from for the customer bot. */
export function botModelOptions(): Array<{ model: string; provider: Candidate['provider']; weak: boolean }> {
  const f = peekGeminiFamilies();
  return [...new Set([...f.flash, ...f.pro, ...f.flashLite, ...f.gemma, ...groqModels()])]
    .map((model) => ({ model, provider: providerOf(model), weak: isWeakModel(model) }));
}

function buildChains(f: GeminiFamilies): Record<RouterFeature, Candidate[]> {
  const g = (model: string | undefined): Candidate[] => (model ? [{ provider: 'gemini', model }] : []);
  const fast: Candidate = { provider: 'groq', model: groqModels()[1] };
  return {
    bot: botChain(f),
    qualification: [...g(f.flashLite[1] ?? f.flashLite[0]), ...g(f.gemma[1] ?? f.gemma[0]), fast],
    assistant: [fast, ...g(f.gemma[1] ?? f.gemma[0])],
  };
}

export interface RouteOpts {
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  maxTokens: number;
  temperature: number;
  jsonMode?: boolean;
}

export interface RouteResult { content: string | null; provider: string; model: string }

/** Per-model request timeout: a slow model is abandoned and the next one tried. */
const PER_MODEL_TIMEOUT_MS = 15_000;
/** Customer bot timing. Mutable so tests don't wait for real timeouts. */
export const botTiming = {
  /** Give up on one attempt after this long. */
  attemptMs: PER_MODEL_TIMEOUT_MS,
  /** Start no new attempt after this long. */
  budgetMs: 45_000,
  /** Pause before retrying a model that answered with an error. */
  retryDelayMs: 1_500,
};

export function routerChains(): Record<RouterFeature, Candidate[]> { return buildChains(peekGeminiFamilies()); }

/** Every Gemini model the router may use (for the usage meter). */
export function routerGeminiModels(): string[] {
  const chains = routerChains();
  return [...new Set(Object.values(chains).flat().filter((c) => c.provider === 'gemini').map((c) => c.model))];
}

/**
 * Route one chat completion for a feature across its free-bucket chain.
 * Tries each candidate in order, skipping ones without a key or in cooldown,
 * and falls back on error/timeout/rate-limit. Leaked model reasoning
 * (<thought>/<think>) is always stripped from the text.
 * Internal features only; customers are answered through routeBot.
 * Throws when no candidate produced a usable reply.
 */
export async function routeChat(feature: Exclude<RouterFeature, 'bot'>, opts: RouteOpts): Promise<RouteResult> {
  const s = chatbotSettingsService.get();
  const groqKey = s.apiKey || process.env.GROQ_API_KEY || '';
  const geminiKey = (s as { geminiApiKey?: string }).geminiApiKey || process.env.GEMINI_API_KEY || '';

  const chain = buildChains(geminiKey ? await getGeminiFamilies(geminiKey) : peekGeminiFamilies())[feature];
  const startedAt = Date.now();

  let lastErr = '';
  for (const cand of chain) {
    if (cand.provider === 'gemini' && (!geminiKey || !isGeminiAvailable(cand.model))) continue;
    if (cand.provider === 'groq' && !groqKey) continue;

    const t0 = Date.now();
    try {
      let raw: string | null;
      let finishReason: string | null;
      let model = cand.model;
      if (cand.provider === 'gemini') {
        ({ content: raw, finishReason } = await callGeminiSingle({
          apiKey: geminiKey, model: cand.model,
          systemPrompt: opts.systemPrompt, messages: opts.messages,
          maxTokens: opts.maxTokens, temperature: opts.temperature, jsonMode: opts.jsonMode,
          timeoutMs: PER_MODEL_TIMEOUT_MS,
        }));
      } else {
        const r = await groqChatWithFallback({
          apiKey: groqKey, model: cand.model,
          systemPrompt: opts.systemPrompt, messages: opts.messages,
          maxTokens: opts.maxTokens, temperature: opts.temperature, jsonMode: opts.jsonMode,
          timeoutMs: PER_MODEL_TIMEOUT_MS, fallbacks: groqModels(),
        });
        raw = r.content; finishReason = r.finishReason; model = r.model;
      }
      const latencyMs = Date.now() - t0;
      const content = stripThoughts(raw);
      const leakedThoughts = (raw ?? '').length !== content.length && /<\/?(thought|think|thinking)\b/i.test(raw ?? '');

      if (content) {
        logger.info('router.used', { feature, provider: cand.provider, model, latencyMs, finishReason, leakedThoughts });
        return { content, provider: cand.provider, model };
      }

      lastErr = `${model} returned nothing after removing reasoning`;
      logger.warn('router.unusable_reply', {
        feature, provider: cand.provider, model, latencyMs, finishReason, leakedThoughts,
        rawChars: (raw ?? '').length, keptChars: content.length,
      });
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      const timedOut = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError');
      logger.warn('router.candidate_failed', {
        feature, provider: cand.provider, model: cand.model,
        status: err instanceof ModelHttpError ? err.status : timedOut ? 'timeout' : undefined,
        latencyMs: Date.now() - t0,
        error: lastErr.slice(0, 300),
      });
    }
  }
  logger.error('router.all_failed', { feature, elapsedMs: Date.now() - startedAt, lastError: lastErr.slice(0, 300) });
  throw new Error(lastErr || `router: no provider available for ${feature}`);
}

export interface BotRouteOpts {
  systemPrompt: string;
  messages: Array<{ role: 'user' | 'assistant'; content: string }>;
  images?: InlineMedia[];
  maxTokens: number;
  temperature: number;
  /** The reply should be in Arabic, so a stretch of English prose is leaked reasoning. */
  expectArabic?: boolean;
  /** Added to the prompt when the model cannot see the customer's picture (from settings). */
  blindImageNote?: string;
}

export interface BotRouteResult {
  content: string;
  provider: string;
  model: string;
  finishReason: string | null;
  latencyMs: number;
  /** Failed attempts before this reply. */
  retries: number;
  /** True when a model other than the main one answered. */
  usedFallback: boolean;
}

export class NoBotReplyError extends Error {
  constructor(message: string, readonly retries: number, readonly latencyMs: number) { super(message); }
}

/** A daily quota or a missing model won't recover by asking again. */
const LONG_COOLDOWN_MS = 2 * 60_000;

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** One reply for a customer, from the allowed models only. Throws NoBotReplyError when none is usable. */
export async function routeBot(opts: BotRouteOpts): Promise<BotRouteResult> {
  const s = chatbotSettingsService.get();
  const groqKey = s.apiKey || process.env.GROQ_API_KEY || '';
  const geminiKey = s.geminiApiKey || process.env.GEMINI_API_KEY || '';
  const chain = botChain(geminiKey ? await getGeminiFamilies(geminiKey) : peekGeminiFamilies());

  const startedAt = Date.now();
  let failed = 0;
  let lastErr = 'no model available';

  for (const [index, cand] of chain.entries()) {
    const key = cand.provider === 'gemini' ? geminiKey : groqKey;
    if (!key) { lastErr = `no ${cand.provider} key`; continue; }
    const seesImages = cand.provider === 'gemini' && !cand.model.startsWith('gemma-');
    const tries = index === 0 ? 2 : 1;

    for (let attempt = 1; attempt <= tries; attempt += 1) {
      if (cand.provider === 'gemini' && geminiCooldownMs(cand.model) > LONG_COOLDOWN_MS) {
        lastErr = `${cand.model} is out of quota or unavailable`;
        logger.warn('router.bot_skipped', { model: cand.model, reason: lastErr });
        break;
      }
      if (Date.now() - startedAt > botTiming.budgetMs) {
        throw new NoBotReplyError(`time budget spent; ${lastErr}`, failed, Date.now() - startedAt);
      }

      const t0 = Date.now();
      let retryable = true;
      try {
        const base = {
          apiKey: key, model: cand.model,
          systemPrompt: opts.images?.length && !seesImages
            ? [opts.systemPrompt, opts.blindImageNote ?? 'You cannot see the image the customer sent. Acknowledge it and ask what they need.'].filter((x) => x.trim()).join('\n')
            : opts.systemPrompt,
          temperature: opts.temperature, timeoutMs: botTiming.attemptMs,
          // A reply cut off by the limit needs more room, not the same limit again.
          maxTokens: attempt === 1 ? opts.maxTokens : opts.maxTokens * 2,
        };
        const r = cand.provider === 'gemini'
          ? await callGeminiSingle({ ...base, messages: opts.messages, images: seesImages ? opts.images : undefined })
          : await groqChatWithFallback({ ...base, messages: opts.messages, singleModel: true });

        const content = stripThoughts(r.content);
        const problem = !content ? 'empty'
          : r.finishReason === 'length' ? 'cut off by max tokens'
          : looksLikeReasoning(content, Boolean(opts.expectArabic)) ? 'contains model reasoning'
          : null;
        if (!problem) {
          logger.info('router.used', { feature: 'bot', provider: cand.provider, model: cand.model, latencyMs: Date.now() - t0, finishReason: r.finishReason, retries: failed });
          return {
            content, provider: cand.provider, model: cand.model, finishReason: r.finishReason,
            latencyMs: Date.now() - startedAt, retries: failed, usedFallback: index > 0,
          };
        }
        lastErr = `${cand.model} returned an unusable reply (${problem})`;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
        // A bad key or request fails the same way twice; a timeout, 429 or 5xx may not.
        const status = err instanceof ModelHttpError ? err.status : Number(/^groq (\d{3})/.exec(lastErr)?.[1] ?? 0);
        retryable = !status || status === 408 || status === 429 || status >= 500;
      }
      failed += 1;
      logger.warn('router.candidate_failed', { feature: 'bot', provider: cand.provider, model: cand.model, attempt, latencyMs: Date.now() - t0, error: lastErr.slice(0, 300) });
      if (!retryable) break;
      if (attempt < tries) await sleep(botTiming.retryDelayMs);
    }
  }
  logger.error('router.all_failed', { feature: 'bot', elapsedMs: Date.now() - startedAt, lastError: lastErr.slice(0, 300) });
  throw new NoBotReplyError(lastErr, failed, Date.now() - startedAt);
}
