// ─────────────────────────────────────────────────────────────────────────────
// Groq model failover with auto-recovery.
//
// Groq's free-tier rate limits (incl. tokens-per-day) are PER MODEL, so when the
// configured model is exhausted we can transparently fall back to another free
// model that still has budget. On a 429 we record a per-model cooldown parsed
// from Groq's "try again in …" hint; subsequent calls route around that model
// until its window resets, then use it again automatically.
// ─────────────────────────────────────────────────────────────────────────────

import { logger } from './logger';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

/** Defaults of the Groq model settings (chatbot-settings: groqMainModel, groqFastModel). */
export const DEFAULT_GROQ_MAIN = 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_FAST = 'openai/gpt-oss-20b';

/**
 * Models that think before answering. Their thinking counts against max_tokens,
 * so it is kept short, left out of the reply, and given room of its own.
 */
const REASONING_ROOM = 1024;
function reasoningParams(model: string): { extraTokens: number; params: Record<string, unknown> } {
  if (/gpt-oss/i.test(model)) return { extraTokens: REASONING_ROOM, params: { reasoning_effort: 'low', include_reasoning: false } };
  if (/qwen3/i.test(model)) return { extraTokens: 0, params: { reasoning_effort: 'none' } };
  return { extraTokens: 0, params: {} };
}

/** Chat models the key can use right now, straight from Groq. */
export async function listGroqModels(apiKey: string): Promise<string[]> {
  const r = await fetch('https://api.groq.com/openai/v1/models', {
    headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(8_000),
  });
  if (!r.ok) throw new Error(`groq ${r.status}`);
  const { data = [] } = (await r.json()) as { data?: Array<{ id: string; active?: boolean }> };
  return data.filter((m) => m.active !== false && !/whisper|guard|orpheus|tts/i.test(m.id)).map((m) => m.id).sort();
}

// Models permanently skipped due to decommission / hard errors (not rate limits).
const permanentlyBanned = new Set<string>();

// model → epoch ms until which it is considered rate-limited. Auto-recovers once
// the clock passes the value (the primary is used again after its window resets).
const cooldownUntil = new Map<string, number>();

// model → last-seen real quota, parsed from Groq's rate-limit response headers.
// Groq reports the remaining requests/tokens for the current window on every
// response, so we capture them on each call to show real, live usage in the UI.
export interface ModelQuota {
  remainingRequests: number | null;
  limitRequests: number | null;
  remainingTokens: number | null;
  limitTokens: number | null;
  /** Raw reset hints from Groq, e.g. "7.66s" / "2m59.56s". */
  resetRequests: string | null;
  resetTokens: string | null;
  /** When these numbers were last observed (epoch ms). */
  updatedAt: number;
}
const quota = new Map<string, ModelQuota>();

/** Forget cooldowns and quota. Call when the API key changes: both belong to the old key. */
export function resetGroqLimits(): void {
  cooldownUntil.clear();
  quota.clear();
  permanentlyBanned.clear();
}

function headerNum(h: Headers, key: string): number | null {
  const v = h.get(key);
  if (v == null || v.trim() === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** Record the rate-limit headers Groq returns so the UI can show real quota. */
function captureQuota(model: string, h: Headers): void {
  const remainingRequests = headerNum(h, 'x-ratelimit-remaining-requests');
  const limitRequests     = headerNum(h, 'x-ratelimit-limit-requests');
  const remainingTokens   = headerNum(h, 'x-ratelimit-remaining-tokens');
  const limitTokens       = headerNum(h, 'x-ratelimit-limit-tokens');
  // Nothing useful in the headers (e.g. a network proxy stripped them) → skip.
  if (remainingRequests == null && limitRequests == null && remainingTokens == null && limitTokens == null) return;
  quota.set(model, {
    remainingRequests,
    limitRequests,
    remainingTokens,
    limitTokens,
    resetRequests: h.get('x-ratelimit-reset-requests') || null,
    resetTokens: h.get('x-ratelimit-reset-tokens') || null,
    updatedAt: Date.now(),
  });
}

function isAvailable(model: string): boolean {
  if (permanentlyBanned.has(model)) return false;
  const until = cooldownUntil.get(model);
  return !until || Date.now() >= until;
}

/**
 * Live failover state for the UI: each given model, with whether it's currently
 * rate-limited and for how long.
 */
export function getModelStatus(models: string[] = [DEFAULT_GROQ_MAIN, DEFAULT_GROQ_FAST]): Array<{
  model: string;
  available: boolean;
  secondsLeft: number;
  primary: boolean;
  quota: ModelQuota | null;
}> {
  const chain = [...new Set(models)];
  const now = Date.now();
  return chain.map((model, i) => {
    const until = cooldownUntil.get(model) ?? 0;
    const secondsLeft = until > now ? Math.ceil((until - now) / 1000) : 0;
    return { model, available: secondsLeft === 0, secondsLeft, primary: i === 0, quota: quota.get(model) ?? null };
  });
}

function setCooldown(model: string, ms: number): void {
  cooldownUntil.set(model, Date.now() + Math.max(1000, ms));
  logger.warn('groq.model_cooldown', { model, seconds: Math.round(ms / 1000) });
}

/** Parse Groq's "Please try again in 1m14.304s" / "in 53.568s" hint → ms. */
export function parseRetryAfterMs(text: string): number {
  const m = text.match(/try again in\s+(?:(\d+)m)?\s*([\d.]+)s/i);
  if (m) {
    const mins = m[1] ? parseInt(m[1], 10) : 0;
    const secs = m[2] ? parseFloat(m[2]) : 0;
    const ms = Math.ceil((mins * 60 + secs) * 1000);
    if (ms > 0) return ms;
  }
  return 60_000; // sensible default when no hint is present
}

export interface GroqChatOptions {
  apiKey: string;
  /** Primary/configured model — always tried first. */
  model: string;
  systemPrompt: string;
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  maxTokens: number;
  temperature: number;
  /** Request strict JSON output (Groq json_object mode). */
  jsonMode?: boolean;
  /** Abort each request after this many ms. */
  timeoutMs?: number;
  /** Try only `model` (no internal failover) — the caller runs its own chain. */
  singleModel?: boolean;
  /** Models to try after `model`, in order. */
  fallbacks?: string[];
}

export interface GroqChatResult {
  content: string | null;
  /** Which model actually answered (may differ from the requested one). */
  model: string;
  /** OpenAI-style finish reason: 'stop', 'length' (cut off by max tokens), … */
  finishReason: string | null;
}

/**
 * Call Groq with automatic model failover. Tries the configured model first,
 * then the free fallback chain, skipping any model currently in cooldown after a
 * 429. Returns the first successful reply (and which model produced it). Throws
 * only if every candidate fails.
 */
export async function groqChatWithFallback(opts: GroqChatOptions): Promise<GroqChatResult> {
  // Configured model first, then the rest of the chain (de-duplicated).
  const ordered = opts.singleModel
    ? [opts.model]
    : [...new Set([opts.model, ...(opts.fallbacks ?? [DEFAULT_GROQ_MAIN, DEFAULT_GROQ_FAST])])];
  const available = ordered.filter(isAvailable);
  // If everything is cooling down, still attempt them in order (least-bad effort).
  const candidates = available.length ? available : ordered;

  let lastErr = '';
  for (const model of candidates) {
    try {
      const { extraTokens, params } = reasoningParams(model);
      const resp = await fetch(GROQ_URL, {
        method: 'POST',
        signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${opts.apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [{ role: 'system', content: opts.systemPrompt }, ...opts.messages],
          max_tokens: opts.maxTokens + extraTokens,
          temperature: opts.temperature,
          ...params,
          ...(opts.jsonMode ? { response_format: { type: 'json_object' } } : {}),
        }),
      });

      // Capture live quota from the rate-limit headers on every response.
      captureQuota(model, resp.headers);

      if (resp.status === 429) {
        const body = await resp.text().catch(() => '');
        setCooldown(model, parseRetryAfterMs(body));
        lastErr = `groq 429 on ${model}`;
        continue; // route to the next model
      }
      if (!resp.ok) {
        const errBody = await resp.text().catch(() => resp.statusText);
        // Retired or unknown models return 400/404 — skip them until the key changes
        // or the process restarts, and fall through to live models.
        if ((resp.status === 400 && errBody.includes('decommissioned')) || (resp.status === 404 && errBody.includes('model'))) {
          permanentlyBanned.add(model);
          logger.warn('groq.model_decommissioned', { model, hint: 'removed from fallback chain' });
        } else {
          logger.warn('groq.model_error', { model, status: resp.status, body: errBody.slice(0, 300) });
        }
        lastErr = `groq ${resp.status} on ${model}: ${errBody}`;
        continue;
      }

      const data = (await resp.json()) as {
        choices?: Array<{ message: { content: string }; finish_reason?: string }>;
        error?: { message: string };
      };
      if (data.error) { lastErr = data.error.message; continue; }
      const choice = data.choices?.[0];

      if (model !== opts.model) {
        logger.info('groq.fallback_used', { requested: opts.model, used: model });
      }
      return { content: choice?.message?.content?.trim() ?? null, model, finishReason: choice?.finish_reason ?? null };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : String(err);
      logger.warn('groq.model_exception', { model, error: lastErr });
    }
  }

  throw new Error(lastErr || 'groq: all models exhausted');
}
