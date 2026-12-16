import { test } from 'node:test';
import assert from 'node:assert/strict';
import { callGeminiSingle, isGeminiAvailable } from '../lib/gemini-provider';
import { getModelStatus, groqChatWithFallback } from '../lib/groq-fallback';
import { chatbotSettingsService } from './chatbot-settings.service';

// No database in unit tests.
(chatbotSettingsService as unknown as { saveToDb: () => Promise<void> }).saveToDb = async () => {};

const MODEL = 'gemini-3.8-flash';
const GROQ = 'llama-3.1-8b-instant';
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
