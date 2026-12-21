import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'test-gemini';
process.env.GROQ_API_KEY = 'test-groq';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { decideBotReply, runBotTurn, detectScript, isGreetingOnly, salamReturn } = require('./bot-turn') as typeof import('./bot-turn');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { DEFAULT_AI_CONFIG, mergeAiConfig, upgradeStoredConfig } = require('./ai-config.service') as typeof import('./ai-config.service');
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
  decideBotReply({ cfg: decideCfg(), history: [], inboundText, isFirstReply: false, now: new Date('2026-12-16T09:00:00Z'), ...extra });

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
  const cfg = decideCfg({ handoff: { dayOffTransferMessage: 'إجازة، نرجع {next_time}' } });
  const at = async (iso: string, text = 'الأسعار') => (await ask(text, { cfg, now: new Date(iso) })).text;
  assert.equal(await at('2026-12-16T09:00:00Z'), 'بحوّلك لفريقنا الآن، بيردون عليك بعد شوي'); // Wednesday noon
  assert.equal(await at('2026-12-16T19:00:00Z'), 'أبشر، فريقنا يرد عليك بكرة من الساعة 9 الصبح 🙏');
  assert.equal(await at('2026-12-17T19:00:00Z'), 'إجازة، نرجع السبت من الساعة 9 الصبح'); // Thursday night, Friday off
  assert.equal(await at('2026-12-18T09:00:00Z'), 'أبشر، فريقنا يرد عليك بكرة من الساعة 9 الصبح 🙏'); // Friday
  // An Arabic message is no use to someone writing in English.
  assert.equal(await at('2026-12-17T19:00:00Z', 'I want a refund'), 'We got your message. Our team will reply on Saturday from 9 AM.');
});

test('the bot answers day and night unless it is set to team hours', async () => {
  const friday = new Date('2026-12-18T22:00:00Z');
  assert.equal((await ask('كم المدة؟', { now: friday })).action, 'reply');
  const keeps = (offHoursMessage: string) => decideCfg({ gating: { replySchedule: 'team_hours', offHoursMessage } });
  assert.deepEqual([(await ask('كم المدة؟', { now: friday, cfg: keeps('') })).action, sent.length], ['silent', 1]);
  assert.equal((await ask('كم المدة؟', { now: friday, cfg: keeps('نرجع {next_time}') })).text, 'نرجع اليوم من الساعة 9 الصبح');
});

test('after a person, the bot is told to continue and not to qualify again', async () => {
  await ask('تمام', { teamMessages: ['السعر 900 ريال'] });
  assert.match(sent[0].system, /already talked with this customer[\s\S]*السعر 900 ريال[\s\S]*do not repeat the qualification questions/);
});

test('upgrading saved settings adds the new ones and keeps everything else', () => {
  const stored = {
    enabled: true,
    businessRules: ['قاعدة'],
    personality: { persona: 'سارة' },
    handoff: { customTriggers: ['الأسعار'], transferMessage: 'نصي', offHoursTransferMessage: '', teamDays: [0, 1, 2, 3, 4], resumeOnHumanReply: true },
    gating: { batchWindowSeconds: 6, pauseDurationHours: 8 },
  } as never;
  const { config, upgraded, adjusted } = upgradeStoredConfig(stored);
  assert.ok(upgraded);
  assert.deepEqual(adjusted.sort(), ['gating.pauseDurationHours', 'handoff.offHoursTransferMessage', 'handoff.resumeOnHumanReply', 'handoff.teamDays']);
  assert.deepEqual([config.enabled, config.businessRules, config.personality.persona, config.handoff.transferMessage, config.gating.batchWindowSeconds], [true, ['قاعدة'], 'سارة', 'نصي', 6]);
  assert.deepEqual([config.handoff.teamDays, config.handoff.resumeOnHumanReply, config.gating.pauseDurationHours, config.gating.replySchedule, config.handoff.overwriteLeadFields], [[0, 1, 2, 3, 4, 6], false, 24, 'always', false]);
  // Once only: what the admin chooses from here on is never touched.
  const chosen = { ...config, handoff: { ...config.handoff, resumeOnHumanReply: true }, gating: { ...config.gating, pauseDurationHours: 8 } };
  assert.deepEqual(upgradeStoredConfig(chosen), { config: chosen, upgraded: false, adjusted: [] });
  // A bot that kept its own hours keeps them.
  const hours = upgradeStoredConfig({ gating: { businessHoursEnabled: true, businessHoursStart: '10:00', businessHoursEnd: '22:00' } } as never).config;
  assert.deepEqual([hours.gating.replySchedule, hours.handoff.teamHoursStart, hours.handoff.teamHoursEnd, hours.handoff.teamDays.length], ['team_hours', '10:00', '22:00', 7]);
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

// ── Price questions and settings-driven rules ────────────────────────────────

const priceCfg = (platform: Record<string, unknown> = {}) => mergeAiConfig(decideCfg({ handoff: { customTriggers: ['حولت', 'تم التحويل'] } }), { platform: platform as never });
const askPrice = (inboundText: string, extra: Record<string, unknown> = {}) =>
  decideBotReply({ cfg: priceCfg(), history: [], inboundText, isFirstReply: false, now: new Date('2026-12-16T09:00:00Z'), ...extra });

test('a service price question hands off before the model', async () => {
  const d = await askPrice('كم سعر إدارة الإعلانات؟');
  assert.equal(d.action, 'handoff');
  assert.match(d.reason, /^price_question/);
  assert.equal(sent.length, 0);
});

test('a course price question goes to the model, told it may price and close', async () => {
  const d = await askPrice('كم سعر دورة تيك توك؟');
  assert.equal(d.action, 'reply');
  assert.match(sent[0].system, /may price and close yourself/);
});

test('a course registration after the bot talked about the course stays with the bot', async () => {
  const history = [{ role: 'assistant' as const, content: 'سعر الدورة 374 ريال بدل 490. تحب تسجل؟' }];
  const d = await askPrice('أكيد، أبي أسجل', { history });
  assert.equal(d.action, 'reply');
  assert.match(sent[0].system, /may price and close yourself/);
});

test('a course-lead tag makes any price question an exception', async () => {
  const d = await askPrice('كم السعر؟', { tags: ['course-lead'] });
  assert.equal(d.action, 'reply');
});

test('explicit handoff phrases still hand off, course or not', async () => {
  const d = await askPrice('حولت المبلغ للدورة');
  assert.deepEqual([d.action, d.reason], ['handoff', 'trigger: حولت']);
});

test('a bank transfer is not a refund request', async () => {
  const cfg = decideCfg();
  const d = await decideBotReply({ cfg, history: [], inboundText: 'تم التحويل على الحساب', isFirstReply: false, now: new Date('2026-12-16T09:00:00Z') });
  assert.equal(d.action, 'reply');
});

test('price handoff can be switched off in settings', async () => {
  const cfg = priceCfg({ priceHandoff: { ...DEFAULT_AI_CONFIG.platform.priceHandoff, enabled: false } });
  const d = await decideBotReply({ cfg, history: [], inboundText: 'كم سعر إدارة الإعلانات؟', isFirstReply: false, now: new Date('2026-12-16T09:00:00Z') });
  assert.equal(d.action, 'reply');
});

test('intent words and platform sentences come from settings', async () => {
  const cfg = mergeAiConfig(decideCfg(), { platform: {
    intentWords: { ...DEFAULT_AI_CONFIG.platform.intentWords, refund: ['فلوسي'] },
    prompt: { ...DEFAULT_AI_CONFIG.platform.prompt, noLinks: '', replyArabic: 'CUSTOM ARABIC LINE' },
  } as never, personality: { ...DEFAULT_AI_CONFIG.personality, language: 'ar' } });
  const d = await decideBotReply({ cfg, history: [], inboundText: 'أبي فلوسي', isFirstReply: false, now: new Date('2026-12-16T09:00:00Z') });
  assert.equal(d.reason, 'trigger: فلوسي');
  await decideBotReply({ cfg, history: [], inboundText: 'شوف www.x.com', isFirstReply: false, now: new Date('2026-12-16T09:00:00Z') });
  assert.match(sent[0].system, /CUSTOM ARABIC LINE$/);
  assert.doesNotMatch(sent[0].system, /cannot open links/);
});

test('reply-to-handoff detection: exact needs the whole message, off never fires', async () => {
  const handoff = { transferMessage: 'أبشر {next_time} بيتواصل معك أحد فريقنا مباشرة' };
  const parts = decideCfg({ handoff });
  const exact = mergeAiConfig(parts, { platform: { replyHandoffDetection: 'exact' } as never });
  const off = mergeAiConfig(parts, { platform: { replyHandoffDetection: 'off' } as never });
  const at = async (cfg: typeof exact) => (await decideBotReply({ cfg, history: [], inboundText: 'أبغى أبدأ', isFirstReply: false, now: new Date('2026-12-16T09:00:00Z') })).action;
  answer = 'تمام، بيتواصل معك أحد فريقنا مباشرة';
  assert.equal(await at(parts), 'handoff');
  assert.equal(await at(exact), 'reply');
  answer = 'أبشر قريب بيتواصل معك أحد فريقنا مباشرة';
  assert.equal(await at(exact), 'handoff');
  assert.equal(await at(off), 'reply');
});

// ── Repeated greeting ────────────────────────────────────────────────────────

const SALAM = 'وعليكم السلام ورحمة الله وبركاته';
const greet = async (reply: string, inboundText = 'السلام عليكم، كم مدة الدورة؟', extra: Record<string, unknown> = {}) => {
  answer = reply;
  return (await runBotTurn({ cfg: cfgWith({}), history: [], inboundText, isFirstReply: false, ...extra })).text;
};

test('a greeting the model repeats after the salam is removed', async () => {
  const body = 'مدة الدورة أسبوعان.';
  for (const start of [
    'وعليكم السلام ورحمة الله وبركاته، ', 'وعليكم السّلام 🌹\n\n', 'وعليكم السلام ', 'وعليكم السلام، أهلاً وسهلاً! ',
    '👋 أهلًا بك في فتين! ', 'أهلاً أستاذ محمد، ', '*حياك الله* ', 'هلا والله، ',
  ]) assert.equal(await greet(start + body), `${SALAM}\n\n${body}`, start);
  assert.equal(await greet('Hello Omar, it takes two weeks.', 'Assalamu alaikum, how long?', { customerName: 'Omar Ali' }), 'Wa alaikum assalam\n\nit takes two weeks.');
});

test('the rest of the reply is left alone', async () => {
  for (const reply of [
    '*السعر*: 374 ريال', 'سلامتك أهم شيء، المدة أسبوعان.', 'هلال رمضان يحدد الموعد.', 'المدة أسبوعان. حياك الله!', 'مرحبا بك في أي وقت تناسبك؟',
  ]) assert.equal(await greet(reply), `${SALAM}\n\n${reply}`);
  assert.equal(await greet('وعليكم السلام\n\n*السعر*: 374'), `${SALAM}\n\n*السعر*: 374`);
  assert.equal(await greet('أهلاً! المدة أسبوعان.', 'كم المدة؟'), 'أهلاً! المدة أسبوعان.'); // nothing was prepended
});

test('the welcome repeated word for word is removed', async () => {
  answer = `${AR_WELCOME}\nالمدة أسبوعان.`;
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME }), history: [], inboundText: 'كم المدة؟', isFirstReply: true });
  assert.equal(r.text, `${AR_WELCOME}\n\nالمدة أسبوعان.`);
});

test('a welcome the model was asked to translate is kept', async () => {
  answer = 'Wa alaikum assalam! Welcome to Between the Palms! It takes two weeks.';
  const r = await runBotTurn({ cfg: cfgWith({ welcomeMessage: AR_WELCOME }), history: [], inboundText: 'Assalamu alaikum, how long?', isFirstReply: true });
  assert.equal(r.text, 'Wa alaikum assalam\n\nWelcome to Between the Palms! It takes two weeks.');
});

test('removing a repeated greeting can be switched off', async () => {
  const cfg = mergeAiConfig(cfgWith({}), { platform: { stripRepeatedGreeting: false } as never });
  assert.equal(await greet('وعليكم السلام، المدة أسبوعان.', undefined, { cfg }), `${SALAM}\n\nوعليكم السلام، المدة أسبوعان.`);
});
