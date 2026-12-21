import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'test-gemini';
process.env.GROQ_API_KEY = 'test-groq';

import { botModelOptions, botTiming, NoBotReplyError, routeBot } from './model-router';
import { resetGeminiLimits } from '../lib/gemini-provider';
import { chatbotSettingsService } from './chatbot-settings.service';

type Reply = { content: string; finish: string } | 'hang' | 429 | 'daily' | 400 | 503;
/** Replies per model, one per call; the last one repeats. */
let script: Record<string, Reply[]> = {};
let calls: string[] = [];
let limits: number[] = [];

const MAIN = 'gemini-3.8-flash';
const SECOND = 'gemini-3.5-flash';
const PRO = 'gemini-3.1-pro';
const LITE = 'gemini-3.5-flash-lite';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

Object.assign(chatbotSettingsService as object, { cache: { ...chatbotSettingsService.get() } });

beforeEach(() => {
  calls = []; limits = []; script = {};
  resetGeminiLimits();
  Object.assign(botTiming, { attemptMs: 200, budgetMs: 45_000, retryDelayMs: 1 });
  Object.assign((chatbotSettingsService as unknown as { cache: object }).cache, { botPrimaryModel: '', botFallbackModels: null });
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('/models?')) {
      return json({ models: [MAIN, SECOND, PRO, LITE, 'gemma-4-31b-it'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
    }
    const body = JSON.parse(String(init?.body));
    const model = body.model as string;
    calls.push(model);
    limits.push(body.max_tokens);
    const queue = script[model] ?? [{ content: `جواب من ${model}`, finish: 'stop' }];
    const r = queue.length > 1 ? queue.shift()! : queue[0];
    if (r === 'hang') {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    }
    if (r === 'daily') return new Response('Quota exceeded: requests per day', { status: 429 });
    if (typeof r === 'number') return new Response('error', { status: r });
    return json({ choices: [{ message: { content: r.content }, finish_reason: r.finish }] });
  }) as typeof fetch;
});

const opts = { systemPrompt: 'sys', messages: [{ role: 'user' as const, content: 'مرحبا' }], maxTokens: 400, temperature: 0.5, expectArabic: true };
const good = { content: 'أهلاً بك', finish: 'stop' };

test('the main model is retried once before anything else answers', async () => {
  script = { [MAIN]: [503, good] };
  const r = await routeBot(opts);
  assert.deepEqual(calls, [MAIN, MAIN]);
  assert.deepEqual([r.model, r.retries, r.usedFallback], [MAIN, 1, false]);
});

test('main model down → next strong model, marked as a fallback', async () => {
  script = { [MAIN]: [503] };
  const r = await routeBot(opts);
  assert.deepEqual(calls, [MAIN, MAIN, SECOND]);
  assert.equal(r.usedFallback, true);
});

test('daily quota gone: main is not asked again, next strong model answers', async () => {
  script = { [MAIN]: ['daily'] };
  await routeBot(opts);
  assert.deepEqual(calls, [MAIN, SECOND]);
  calls = [];
  await routeBot(opts);
  assert.deepEqual(calls, [SECOND]);
});

test('every strong model down → throws, and no weak model is ever asked', async () => {
  script = { [MAIN]: [503], [SECOND]: [503], [PRO]: [503] };
  await assert.rejects(routeBot(opts), NoBotReplyError);
  assert.deepEqual(calls, [MAIN, MAIN, SECOND, PRO]);
});

test('cut off by max tokens: not sent, retried with more room', async () => {
  script = { [MAIN]: [{ content: 'أهلاً، خدماتنا هي', finish: 'length' }, good] };
  const r = await routeBot(opts);
  assert.equal(r.content, 'أهلاً بك');
  assert.ok(limits[1] > limits[0]);
});

test('empty replies and untagged English reasoning are not sent', async () => {
  script = { [MAIN]: [{ content: '<thought>plan</thought>', finish: 'stop' }, { content: 'The user is asking about prices. I should reply in Arabic.', finish: 'stop' }] };
  const r = await routeBot(opts);
  assert.equal(r.model, SECOND);
});

test('thoughts are stripped from an otherwise good reply', async () => {
  script = { [MAIN]: [{ content: '<thought>plan</thought>أهلاً بك', finish: 'stop' }] };
  assert.equal((await routeBot(opts)).content, 'أهلاً بك');
});

test('a bad request is not repeated on the same model', async () => {
  script = { [MAIN]: [400] };
  await routeBot(opts);
  assert.deepEqual(calls, [MAIN, SECOND]);
});

test('a model that hangs is abandoned', async () => {
  script = { [MAIN]: ['hang'] };
  const keepAlive = setInterval(() => {}, 50); // AbortSignal.timeout is unref'd; a server keeps the loop alive
  const r = await routeBot(opts).finally(() => clearInterval(keepAlive));
  assert.equal(r.model, SECOND);
});

test('the admin chooses the main model and the fallbacks', async () => {
  Object.assign((chatbotSettingsService as unknown as { cache: object }).cache, { botPrimaryModel: PRO, botFallbackModels: [LITE] });
  script = { [PRO]: [503] };
  assert.equal((await routeBot(opts)).model, LITE);
  assert.deepEqual(calls, [PRO, PRO, LITE]);

  Object.assign((chatbotSettingsService as unknown as { cache: object }).cache, { botFallbackModels: [] });
  await assert.rejects(routeBot(opts));
});

test('weak models are labelled for the settings page', () => {
  const weak = botModelOptions().filter((m) => m.weak).map((m) => m.model);
  assert.ok(weak.includes(LITE) && weak.includes('gemma-4-31b-it') && weak.includes('openai/gpt-oss-20b'));
  assert.ok(!weak.includes(MAIN) && !weak.includes(PRO) && !weak.includes('openai/gpt-oss-120b'));
});
