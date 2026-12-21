import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callGeminiSingle, isGeminiAvailable } from '../lib/gemini-provider';
import { getModelStatus, groqChatWithFallback } from '../lib/groq-fallback';
import { chatbotSettingsService, readStoredSettings } from './chatbot-settings.service';

// No database in unit tests.
Object.assign(chatbotSettingsService as object, { loaded: true, saveToDb: async () => {} });

const MODEL = 'gemini-3.8-flash';
const GROQ = 'openai/gpt-oss-20b';
const base = { systemPrompt: 's', messages: [{ role: 'user' as const, content: 'hi' }], maxTokens: 10, temperature: 0 };
const gemini = (apiKey: string) => callGeminiSingle({ ...base, apiKey, model: MODEL });
const limited = () => new Response('Quota exceeded: requests per day', { status: 429 });

test('a new Gemini key clears the old cooldown; saving the same key does not', async () => {
  globalThis.fetch = (async () => limited()) as typeof fetch;
  await chatbotSettingsService.update({ geminiApiKey: 'old' });
  await assert.rejects(gemini('old'));
  assert.equal(isGeminiAvailable(MODEL), false);

  await chatbotSettingsService.update({ geminiApiKey: 'old', temperature: 0.5 });
  assert.equal(isGeminiAvailable(MODEL), false);

  await chatbotSettingsService.update({ geminiApiKey: 'new' });
  assert.equal(isGeminiAvailable(MODEL), true);
});

test('a late 429 from the old Gemini key does not block the new key', async () => {
  let respond!: (r: Response) => void;
  globalThis.fetch = (() => new Promise<Response>((r) => { respond = r; })) as typeof fetch;
  const pending = gemini('new');
  await chatbotSettingsService.update({ geminiApiKey: 'newer' });
  respond(limited());
  await assert.rejects(pending);
  assert.equal(isGeminiAvailable(MODEL), true);
});

test('a new Groq key clears the old cooldown', async () => {
  globalThis.fetch = (async () => limited()) as typeof fetch;
  await assert.rejects(groqChatWithFallback({ ...base, apiKey: 'old', model: GROQ, singleModel: true }));
  const available = () => getModelStatus().find((m) => m.model === GROQ)!.available;
  assert.equal(available(), false);
  await chatbotSettingsService.update({ apiKey: 'new' });
  assert.equal(available(), true);
});

test('retired Groq names in a saved record move to current models, once', () => {
  const s = readStoredSettings({ botPrimaryModel: 'gemini-3.8-flash', botFallbackModels: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'] });
  assert.equal(s.botPrimaryModel, 'gemini-3.8-flash');
  assert.deepEqual(s.botFallbackModels, ['openai/gpt-oss-120b', 'openai/gpt-oss-20b']);
  // Named by the admin since then: kept.
  assert.equal(readStoredSettings({ groqMainModel: 'llama-3.3-70b-versatile', botPrimaryModel: 'llama-3.3-70b-versatile' }).botPrimaryModel, 'llama-3.3-70b-versatile');
});

test('changing a Groq name in settings updates where it was chosen', async () => {
  await chatbotSettingsService.update({ botPrimaryModel: 'openai/gpt-oss-120b', botFallbackModels: ['openai/gpt-oss-20b'] });
  const s = await chatbotSettingsService.update({ groqMainModel: 'qwen/qwen3.8-27b' });
  assert.deepEqual([s.botPrimaryModel, s.botFallbackModels], ['qwen/qwen3.8-27b', ['openai/gpt-oss-20b']]);
});

test('Groq reasoning models get room to think, and their thinking stays out of the reply', async () => {
  let body: Record<string, unknown> = {};
  globalThis.fetch = (async (_u: string, init?: RequestInit) => {
    body = JSON.parse(String(init?.body));
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' }, finish_reason: 'stop' }] }), { status: 200 });
  }) as typeof fetch;
  await groqChatWithFallback({ ...base, apiKey: 'k', model: 'openai/gpt-oss-120b', singleModel: true });
  assert.deepEqual([body.max_tokens, body.reasoning_effort, body.include_reasoning], [1034, 'low', false]);
  await groqChatWithFallback({ ...base, apiKey: 'k', model: 'some/other-model', singleModel: true });
  assert.deepEqual([body.max_tokens, 'reasoning_effort' in body], [10, false]);
});
