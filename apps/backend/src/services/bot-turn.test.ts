import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'test-gemini';
process.env.GROQ_API_KEY = 'test-groq';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { decideBotReply, runBotTurn, detectScript, isGreetingOnly, salamReturn } = require('./bot-turn') as typeof import('./bot-turn');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DEFAULT_AI_CONFIG, mergeAiConfig } = require('./ai-config.service') as typeof import('./ai-config.service');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { botTiming } = require('./model-router') as typeof import('./model-router');

const AR_WELCOME = 'أهلاً بك في بين النخيل 🌴 كيف نقدر نخدمك؟';
const EN_WELCOME = 'Welcome to Between the Palms! How can we help?';

type Sent = { system: string; messages: Array<{ role: string; content: string }> };
let sent: Sent[] = [];
let answer = 'MODEL ANSWER';

beforeEach(() => {
  sent = [];
  answer = 'MODEL ANSWER';
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(url).includes('/models?')) {
      return ok({ models: [{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] }] });
    }
    const body = JSON.parse(String(init?.body));
    const [system, ...messages] = body.messages;
    sent.push({ system: system.content, messages });
    return ok({ choices: [{ message: { content: answer }, finish_reason: 'stop' }] });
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
  assert.match(sent[0].system, /\nReply in Arabic\.$/);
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

// ── decideBotReply ───────────────────────────────────────────────────────────

const decideCfg = (over: Record<string, unknown> = {}) => mergeAiConfig(DEFAULT_AI_CONFIG, {
  enabled: true,
  conversation: { welcomeMessage: AR_WELCOME } as never,
  handoff: { ...DEFAULT_AI_CONFIG.handoff, enabled: true, customTriggers: ['الأسعار'], transferMessage: 'بحوّلك لفريقنا الآن، بيردون عليك بعد شوي', ...(over.handoff as object) } as never,
  gating: { ...DEFAULT_AI_CONFIG.gating, ...(over.gating as object) } as never,
});
const ask = (inboundText: string, extra: Record<string, unknown> = {}) =>
  decideBotReply({ cfg: decideCfg(), history: [], inboundText, isFirstReply: false, ...extra });

test('after a handoff the bot stays silent', async () => {
  const d = await ask('وينكم؟', { paused: true });
  assert.deepEqual([d.action, d.reason, sent.length], ['silent', 'handed_off', 0]);
});

test('a trigger word hands off once, whatever its spelling, with no model call', async () => {
  const d = await ask('السلام عليكم كم الاسعار');
  assert.equal(d.action, 'handoff');
  assert.equal(d.text, 'وعليكم السلام ورحمة الله وبركاته\n\nبحوّلك لفريقنا الآن، بيردون عليك بعد شوي');
  assert.equal(sent.length, 0);
});

test('the model asks for a human: its marker never reaches the customer', async () => {
  answer = 'أكيد [[HANDOFF]]';
  const d = await ask('أبغى أبدأ معكم');
  assert.equal(d.action, 'handoff');
  assert.equal(d.text, 'بحوّلك لفريقنا الآن، بيردون عليك بعد شوي');
});

test('the model writes the transfer message itself: a real handoff, sent once', async () => {
  answer = 'بحولك لفريقنا الان، بيردون عليك بعد شوي';
  const d = await ask('أبغى أبدأ معكم');
  assert.equal(d.action, 'handoff');
  assert.equal(d.text, 'بحوّلك لفريقنا الآن، بيردون عليك بعد شوي');
});

test('handoff outside team hours says when the team replies', async () => {
  const cfg = decideCfg({ handoff: { teamHoursEnabled: true, teamHoursStart: '09:00', teamHoursEnd: '18:00', teamDays: [0, 1, 2, 3, 4] } });
  const night = await ask('الأسعار', { cfg, now: new Date('2026-12-16T19:00:00Z') });
  assert.equal(night.text, 'وصلتنا رسالتك، وفريقنا يرد عليك بكرة من الساعة 9 الصبح.');
  const day = await ask('الأسعار', { cfg, now: new Date('2026-12-16T09:00:00Z') });
  assert.match(day.text!, /بعد شوي/);
});

test('no usable AI reply → fallback message and a handoff', async () => {
  answer = '';
  botTiming.retryDelayMs = 1;
  const cfg = decideCfg({ gating: { fallbackMessage: 'لحظات ونرجع لك' } });
  const d = await ask('كم مدة المشروع؟', { cfg });
  assert.equal(d.action, 'handoff');
  assert.equal(d.text, 'لحظات ونرجع لك');
  assert.match(d.reason, /^ai_failed/);
});

test('a voice note nobody could transcribe gets a polite request for text', async () => {
  const d = await ask('[voice message, could not be transcribed]', { unheardVoice: true });
  assert.equal(d.action, 'reply');
  assert.match(d.text!, /تكتب لي/);
  assert.equal(sent.length, 0);
});

test('links are text only, and pictures are sent to the model', async () => {
  await ask('هذا متجري https://example.com\n[image]', { images: [{ mimetype: 'image/jpeg', base64: 'AAAA' }] });
  assert.match(sent[0].system, /cannot open links/);
  assert.match(JSON.stringify(sent[0].messages), /data:image\/jpeg;base64,AAAA/);
});
