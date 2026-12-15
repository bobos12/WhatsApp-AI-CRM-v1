import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'test-gemini';
process.env.GROQ_API_KEY = 'test-groq';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { routeChat } = require('./model-router') as typeof import('./model-router');

type Reply = { content: string; finish: string } | 'hang';
let script: Record<string, Reply> = {};
let calls: string[] = [];

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  calls = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    if (String(url).includes('/models?')) {
      return json({ models: ['gemini-3.8-flash', 'gemini-3.5-flash-lite', 'gemma-4-31b-it'].map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ['generateContent'] })) });
    }
    const model = JSON.parse(String(init?.body)).model as string;
    calls.push(model);
    const r = script[model] ?? { content: `answer from ${model}`, finish: 'stop' };
    if (r === 'hang') {
      return new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)));
    }
    return json({ choices: [{ message: { content: r.content }, finish_reason: r.finish }] });
  }) as typeof fetch;
});

const opts = { systemPrompt: 'sys', messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 400, temperature: 0.5 };

test('bot: reasoning-only reply cut off by max tokens falls through to the next model', async () => {
  script = { 'gemini-3.8-flash': { content: '<thought>* Customer Name: Abdullah. *Draft 1*', finish: 'length' } };
  const r = await routeChat('bot', opts);
  assert.equal(r.model, 'gemini-3.5-flash-lite');
  assert.equal(r.content, 'answer from gemini-3.5-flash-lite');
});

test('bot: thoughts are stripped from an otherwise good reply', async () => {
  script = { 'gemini-3.8-flash': { content: '<thought>plan</thought>أهلاً بك', finish: 'stop' } };
  const r = await routeChat('bot', opts);
  assert.equal(r.content, 'أهلاً بك');
});

test('bot: two unusable replies in a row → throws (caller sends the fallback)', async () => {
  script = {
    'gemini-3.8-flash': { content: '<thought>a', finish: 'length' },
    'gemini-3.5-flash-lite': { content: '<think>b</think>', finish: 'stop' },
  };
  await assert.rejects(routeChat('bot', opts));
  assert.deepEqual(calls, ['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
});

test('bot: a model that hangs is abandoned and the next one answers', { timeout: 30_000 }, async () => {
  script = { 'gemini-3.8-flash': 'hang' };
  const t0 = Date.now();
  const keepAlive = setInterval(() => {}, 1000); // AbortSignal.timeout is unref'd; a server keeps the loop alive
  const r = await routeChat('bot', opts).finally(() => clearInterval(keepAlive));
  assert.equal(r.model, 'gemini-3.5-flash-lite');
  assert.ok(Date.now() - t0 < 20_000);
});
