// ─────────────────────────────────────────────────────────────────────────────
// Multi-provider model router. Each CRM feature gets its OWN ordered chain of
// free buckets across Gemini + Groq, so features never compete for the same
// daily quota until that whole chain is exhausted. The router tries each
// candidate in order and falls back automatically when one is rate-limited.
//
// Gemini ids are discovered at runtime (see lib/gemini-models.ts), so new
// Google releases are picked up automatically and retired ones never 404.
//
// Free-tier allocation (each model has its own independent daily quota):
//   • Customer bot      → newest Flash → newest Flash-Lite → Gemma (largest)
//                         → Groq 70B → Groq 8B
//   • Lead qualification→ 2nd Flash-Lite → Gemma (2nd) → Groq 8B
//   • CRM assistant     → Groq 8B → Gemma (2nd)
// The bot gets the best models; the background features use separate buckets
// so they never eat the customer bot's quota.
// ─────────────────────────────────────────────────────────────────────────────

import { logger } from '../lib/logger';
import { chatbotSettingsService } from './chatbot-settings.service';
import { groqChatWithFallback } from '../lib/groq-fallback';
import { callGeminiSingle, isGeminiAvailable, ModelHttpError } from '../lib/gemini-provider';
import { stripThoughts } from '../lib/sanitize-reply';
import { getGeminiFamilies, peekGeminiFamilies, type GeminiFamilies } from '../lib/gemini-models';

export type RouterFeature = 'bot' | 'qualification' | 'assistant';

interface Candidate { provider: 'gemini' | 'groq'; model: string }

const GROQ_70B: Candidate = { provider: 'groq', model: 'llama-3.3-70b-versatile' };
const GROQ_8B: Candidate = { provider: 'groq', model: 'llama-3.1-8b-instant' };

function buildChains(f: GeminiFamilies): Record<RouterFeature, Candidate[]> {
  const g = (model: string | undefined): Candidate[] => (model ? [{ provider: 'gemini', model }] : []);
  return {
    bot: [...g(f.flash[0]), ...g(f.flashLite[0]), ...g(f.gemma[0]), GROQ_70B, GROQ_8B],
    qualification: [...g(f.flashLite[1] ?? f.flashLite[0]), ...g(f.gemma[1] ?? f.gemma[0]), GROQ_8B],
    assistant: [GROQ_8B, ...g(f.gemma[1] ?? f.gemma[0])],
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
/** Customer bot: stop trying new models after this long, so a reply never hangs. */
const BOT_TOTAL_BUDGET_MS = 40_000;
/** Customer bot: how many unusable replies (all reasoning / cut off) to tolerate before giving up. */
const BOT_MAX_UNUSABLE = 2;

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
 *
 * For the customer bot ('bot') — the live WhatsApp path and the test panel both
 * come through here — a reply that is empty after stripping, or that was cut off
 * by max tokens, is never returned: the next model is tried once, and if that is
 * unusable too this throws, so the caller sends the fallback message (or nothing).
 * Throws when no candidate produced a usable reply.
 */
export async function routeChat(feature: RouterFeature, opts: RouteOpts): Promise<RouteResult> {
  const s = chatbotSettingsService.get();
  const groqKey = s.apiKey || process.env.GROQ_API_KEY || '';
  const geminiKey = (s as { geminiApiKey?: string }).geminiApiKey || process.env.GEMINI_API_KEY || '';

  const chain = buildChains(geminiKey ? await getGeminiFamilies(geminiKey) : peekGeminiFamilies())[feature];
  const strict = feature === 'bot';
  const startedAt = Date.now();

  let lastErr = '';
  let unusable = 0;
  for (const cand of chain) {
    if (cand.provider === 'gemini' && (!geminiKey || !isGeminiAvailable(cand.model))) continue;
    if (cand.provider === 'groq' && !groqKey) continue;
    if (strict && Date.now() - startedAt > BOT_TOTAL_BUDGET_MS) {
      lastErr = lastErr || 'time budget exhausted';
      logger.warn('router.budget_exhausted', { feature, elapsedMs: Date.now() - startedAt });
      break;
    }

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
          timeoutMs: PER_MODEL_TIMEOUT_MS,
          // The bot's chain already lists each Groq model; don't loop through
          // Groq's own fallback list inside one step (keeps latency bounded).
          singleModel: strict,
        });
        raw = r.content; finishReason = r.finishReason; model = r.model;
      }
      const latencyMs = Date.now() - t0;
      const content = stripThoughts(raw);
      const leakedThoughts = (raw ?? '').length !== content.length && /<\/?(thought|think|thinking)\b/i.test(raw ?? '');
      const truncated = finishReason === 'length';

      if (content && !(strict && truncated)) {
        logger.info('router.used', { feature, provider: cand.provider, model, latencyMs, finishReason, leakedThoughts });
        return { content, provider: cand.provider, model };
      }

      // Unusable: nothing left after stripping reasoning, or (bot) cut off mid-reply.
      unusable += 1;
      lastErr = `${model} returned an unusable reply (${!content ? 'empty after removing reasoning' : 'cut off by max tokens'})`;
      logger.warn('router.unusable_reply', {
        feature, provider: cand.provider, model, latencyMs, finishReason, leakedThoughts,
        rawChars: (raw ?? '').length, keptChars: content.length,
      });
      if (strict && unusable >= BOT_MAX_UNUSABLE) break;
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
