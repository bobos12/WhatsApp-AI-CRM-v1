import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'test-gemini';
process.env.GROQ_API_KEY = 'test-groq';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { runBotTurn, detectScript, isGreetingOnly, salamReturn } = require('./bot-turn') as typeof import('./bot-turn');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DEFAULT_AI_CONFIG, mergeAiConfig } = require('./ai-config.service') as typeof import('./ai-config.service');

const AR_WELCOME = 'أهلاً بك في بين النخيل 🌴 كيف نقدر نخدمك؟';
const EN_WELCOME = 'Welcome to Between the Palms! How can we help?';

type Sent = { system: string; messages: Array<{ role: string; content: string }> };
let sent: Sent[] = [];

beforeEach(() => {
  sent = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url).includes('/models?')) {
      return ok({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] });
    }
    const body = JSON.parse(String(init?.body));
    const [system, ...messages] = body.messages;
    sent.push({ system: system.content, messages });
    return ok({ choices: [{ message: { content: 'MODEL ANSWER' }, finish_reason: 'stop' }] });
  }) as typeof fetch;
});

const cfgWith = (conversation: Record<string, unknown>, language: 'auto' | 'ar' | 'en' = 'auto') =>
  mergeAiConfig(DEFAULT_AI_CONFIG, { enabled: true, conversation: conversation as never, personality: { ...DEFAULT_AI_CONFIG.personality, language } });

test('toggle OFF: first message gets the welcome AND an answer to the question', async () => {
  const q = 'مرحبا، كم سعر السيو التقني عندكم؟';
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME, welcomeMessageExact: false }), history: [{ role: 'user', content: q }], inboundText: q, isFirstReply: true });
  assert.equal(r.text, `${AR_WELCOME}\n\nMODEL ANSWER`);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].messages, [{ role: 'user', content: q }]); // de-duplicated, the model sees the question
});

test('toggle ON: first message gets only the welcome, no model call', async () => {
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME, welcomeMessageExact: true }), history: [], inboundText: 'كم السعر؟', isFirstReply: true });
  assert.equal(r.text, AR_WELCOME);
  assert.equal(sent.length, 0);
});

test('salam is returned first, then the welcome', async () => {
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME, welcomeMessageExact: false }), history: [], inboundText: 'السلام عليكم', isFirstReply: true });
  assert.equal(r.text, `وعليكم السلام ورحمة الله وبركاته\n\n${AR_WELCOME}`);
});

test('salam + question: salam, welcome, answer — model told not to repeat the salam', async () => {
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME }), history: [], inboundText: 'السلام عليكم، عندكم تصميم مواقع؟', isFirstReply: true });
  assert.equal(r.text, `وعليكم السلام ورحمة الله وبركاته\n\n${AR_WELCOME}\n\nMODEL ANSWER`);
  assert.match(sent[0].system, /already been written/);
});

test('English customer, only an Arabic welcome: model writes a translated welcome + answer in English', async () => {
  const q = 'I need a landing page for my real estate company, how long does it take?';
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME }), history: [], inboundText: q, isFirstReply: true });
  assert.equal(r.text, 'MODEL ANSWER'); // the Arabic welcome is NOT sent verbatim
  assert.match(sent[0].system, /translated naturally into the customer's language/);
  assert.match(sent[0].system, /NOT in Arabic[\s\S]*do not reply in Arabic\.?[^\n]*$/);
});

test('English customer with an English welcome set: that welcome is sent verbatim', async () => {
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME, welcomeMessageEn: EN_WELCOME, welcomeMessageExact: true }), history: [], inboundText: 'Hi', isFirstReply: true });
  assert.equal(r.text, EN_WELCOME);
});

test('later English message: reply-language instruction follows the LAST message', async () => {
  const history = [{ role: 'user' as const, content: 'مرحبا' }, { role: 'assistant' as const, content: AR_WELCOME }];
  await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME }), history, inboundText: 'How long does it take?', isFirstReply: false });
  assert.match(sent[0].system, /last message is NOT in Arabic/);
  assert.doesNotMatch(sent[0].system, new RegExp(AR_WELCOME));
});

test('Language = Arabic forces Arabic even for an English message', async () => {
  await runBotTurn({ cfg: cfgWith({}, 'ar'), history: [], inboundText: 'How much?', isFirstReply: false });
  assert.match(sent[0].system, /## This reply\nReply in Arabic\.$/);
});

test('helpers', () => {
  assert.equal(detectScript('Hi there'), 'latin');
  assert.equal(detectScript('مرحبا'), 'ar');
  assert.equal(detectScript('👍'), null);
  assert.ok(isGreetingOnly('السلام عليكم ورحمة الله وبركاته 🌹'));
  assert.ok(isGreetingOnly('Hi!'));
  assert.ok(!isGreetingOnly('مرحبا، كم سعر السيو؟'));
  assert.ok(!isGreetingOnly('this is my question'));
  assert.equal(salamReturn('سلام عليكم'), 'وعليكم السلام ورحمة الله وبركاته');
  assert.equal(salamReturn('مرحبا'), '');
});
