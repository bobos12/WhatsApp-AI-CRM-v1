// The live inbound path against a real database, with WhatsApp and the AI
// models stubbed. Skipped unless BOT_TEST_DATABASE_URL points at a disposable,
// migrated database (its data is wiped).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const url = process.env.BOT_TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
process.env.AUTO_ASSIGN_ENABLED = 'false';
process.env.GEMINI_API_KEY = 'test-gemini';
process.env.GROQ_API_KEY = '';

import { MessageType } from '@prisma/client';
import { prisma } from '../lib/prisma';
import { runAsPlatform, runWithTenant } from '../lib/tenant-context';
import { providerManager } from '../providers/manager';
import { processIncomingMessage } from '../workflow/inbound-workflow';
import { markHumanReplied } from '../conversations/reply-tracking';
import { aiBotService } from './ai-bot.service';
import { aiConfigService, DEFAULT_AI_CONFIG, mergeAiConfig, type AiConfig } from './ai-config.service';
import { chatbotSettingsService } from './chatbot-settings.service';
import { botTiming } from './model-router';
import { NEEDS_HUMAN_TAG } from './handoff.service';

const TENANT = 'bot-test-tenant';
const PHONE = '+966500000001';
const WELCOME = 'أهلاً بك في متجرنا، كيف نقدر نخدمك؟';
const TRANSFER = 'بحوّلك لفريقنا الآن، بيردون عليك بعد شوي';
const SUMMARY = { name: 'سارة', service: 'سيو', city: '' };

type ChatCall = { model: string; messages: Array<{ role: string; content: unknown }> };
let chats: ChatCall[] = [];
let sentTexts: string[] = [];
let modelReply: () => string | Promise<string> = () => 'السيو يبدأ من 1000 ريال.';
let modelDown = false;
let n = 0;

const inTenant = <T>(fn: () => Promise<T>) => runWithTenant(TENANT, fn);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, check: () => Promise<T | null | undefined | false>): Promise<T> {
  for (let i = 0; i < 150; i += 1) {
    const v = await check();
    if (v) return v;
    await sleep(100);
  }
  throw new Error(`timed out waiting for ${what}`);
}

const receive = (content: string, extra: Record<string, unknown> = {}) => inTenant(() => processIncomingMessage(
  { externalId: `in-${Date.now()}-${n += 1}`, phone: PHONE, type: MessageType.TEXT, content, timestamp: Math.floor(Date.now() / 1000), ...extra },
  { sessionId: 'test-channel' },
));
const conversation = () => inTenant(async () => prisma.conversation.findFirstOrThrow({ include: { contact: { include: { contactTags: { include: { tag: true } } } } } }));
const logs = () => inTenant(async () => prisma.botReplyLog.findMany({ orderBy: { createdAt: 'asc' } }));
const waitForLogs = (count: number) => until(`${count} bot log rows`, async () => { const l = await logs(); return l.length >= count && l; });
const configure = (over: Partial<Record<keyof AiConfig, object>> = {}) => {
  const base = mergeAiConfig(DEFAULT_AI_CONFIG, { enabled: true } as Partial<AiConfig>);
  const cfg = mergeAiConfig(base, {
    conversation: { ...base.conversation, welcomeMessage: WELCOME, welcomeMessageExact: false, ...over.conversation },
    gating: { ...base.gating, batchWindowSeconds: 1, typingDelayMs: 0, pauseDurationHours: 8, ...over.gating },
    handoff: { ...base.handoff, enabled: true, customTriggers: ['الأسعار'], transferMessage: TRANSFER, teamHoursStart: '00:00', teamHoursEnd: '00:00', teamDays: [0, 1, 2, 3, 4, 5, 6], ...over.handoff },
  } as Partial<AiConfig>);
  (aiConfigService as unknown as { cache: Map<string, AiConfig> }).cache.set(TENANT, cfg);
};

async function wipe() {
  await runAsPlatform(async () => {
    const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} CASCADE`);
    await prisma.tenant.create({ data: { id: TENANT, name: 'Bot test', slug: 'bot-test' } });
    await prisma.user.create({ data: { id: 'agent-1', tenantId: TENANT, name: 'Agent', email: 'agent@example.test', password: 'x', role: 'AGENT' } });
  });
}

before(() => {
  if (!url) return;
  Object.assign(chatbotSettingsService as object, { cache: { ...chatbotSettingsService.get(), geminiApiKey: 'test-gemini' }, loaded: true });
  botTiming.retryDelayMs = 1;
  providerManager.sendMessage = async ({ phone, text, conversationId }) => {
    const messageId = `out-${n += 1}`;
    sentTexts.push(text!);
    await prisma.message.create({ data: { externalId: messageId, sessionId: 'test-channel', direction: 'OUTBOUND', from: 'x', to: phone, phone, conversationId: conversationId!, fromMe: true, body: text!, timestamp: new Date() } });
    return { messageId };
  };
  globalThis.fetch = (async (u: string, init?: RequestInit) => {
    const ok = (b: unknown) => new Response(JSON.stringify(b), { status: 200, headers: { 'content-type': 'application/json' } });
    if (String(u).includes('/models?')) return ok({ models: ['gemini-3.8-flash', 'gemini-3.5-flash'].map((m) => ({ name: `models/${m}`, supportedGenerationMethods: ['generateContent'] })) });
    if (!String(u).includes('chat/completions')) throw new Error(`unexpected request: ${u}`);
    const body = JSON.parse(String(init?.body)) as ChatCall;
    const system = String(body.messages[0].content);
    const reply = (content: string) => ok({ choices: [{ message: { content }, finish_reason: 'stop' }] });
    if (system.startsWith('You extract lead details')) return reply(JSON.stringify(SUMMARY));
    if (!system.includes('## This reply')) return reply('{}'); // lead scoring
    if (modelDown) return new Response('down', { status: 503 });
    chats.push(body);
    return reply(await modelReply());
  }) as typeof fetch;
});
beforeEach(async () => {
  if (!url) return;
  await wipe();
  chats = []; sentTexts = []; modelDown = false;
  modelReply = () => 'السيو يبدأ من 1000 ريال.';
  configure();
});
// The imported app keeps queue connections open, which would hold the test run forever.
after(async () => { await prisma.$disconnect(); setTimeout(() => process.exit(), 500); });

const live = (name: string, fn: () => Promise<void>) => test(name, { skip: !url, timeout: 60_000 }, fn);

live('first message: one message holding the welcome and a real answer', async () => {
  await receive('السلام عليكم، كم سعر السيو؟');
  const [row] = await waitForLogs(1);
  assert.deepEqual(sentTexts, [`وعليكم السلام ورحمة الله وبركاته\n\n${WELCOME}\n\nالسيو يبدأ من 1000 ريال.`]);
  assert.match(String(chats[0].messages.at(-1)!.content), /كم سعر السيو/);
  assert.deepEqual([row.outcome, row.model, row.finishReason, row.retries, row.handoff], ['reply', 'gemini-3.8-flash', 'stop', 0, false]);
  assert.ok(row.messageExternalId);
  assert.equal((await conversation()).botPendingAt, null);
});

live('quick messages get one reply that covers all of them', async () => {
  await receive('كم سعر السيو؟');
  await sleep(300);
  await receive('وكم المدة؟');
  await sleep(300);
  await receive('مرحبا.');
  await waitForLogs(1);
  await sleep(2_000);
  assert.equal(sentTexts.length, 1);
  assert.equal(chats.length, 1);
  assert.match(String(chats[0].messages.at(-1)!.content), /كم سعر السيو؟[\s\S]*وكم المدة؟[\s\S]*مرحبا/);
});

live('a message sent while the bot is writing gets its own reply', async () => {
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  modelReply = async () => { await gate; return 'الجواب الأول.'; };
  await receive('كم سعر السيو؟');
  await until('the model call', async () => chats.length === 1);
  await receive('عندكم فرع في جدة؟');
  modelReply = () => 'الجواب الثاني.';
  release();
  await waitForLogs(2);
  assert.equal(sentTexts.length, 2);
  assert.match(String(chats[1].messages.at(-1)!.content), /جدة/);
});

live('handoff: one transfer message, then silence, and the lead is ready for the team', async () => {
  configure({ handoff: { resumeOnHumanReply: true } });
  await receive('مرحبا كم الاسعار؟');
  await waitForLogs(1);
  const note = await until('the summary note', () => inTenant(async () => prisma.internalNote.findFirst()));
  let conv = await conversation();
  assert.equal(sentTexts.filter((t) => t.includes(TRANSFER)).length, 1);
  assert.ok(conv.handoffAt && conv.botPausedUntil! > new Date(Date.now() + 7.9 * 3_600_000));
  assert.equal(conv.assignedTo, 'agent-1');
  assert.deepEqual(conv.contact.contactTags.map((t) => t.tag.name), [NEEDS_HUMAN_TAG]);
  assert.deepEqual([note.isPinned, note.authorId], [true, null]);
  assert.match(note.body, /سارة[\s\S]*سيو/);
  assert.doesNotMatch(note.body, /المدينة/);
  assert.deepEqual(conv.contact.customFields, { lead_name: 'سارة', lead_service: 'سيو' });
  assert.ok(await inTenant(async () => prisma.notification.findFirst({ where: { type: 'NEEDS_ATTENTION', conversationId: conv.id } })));

  // Even with the chat set to always-on, the bot must not talk over the person it promised.
  await inTenant(async () => prisma.conversation.update({ where: { id: conv.id }, data: { botOverride: true } }));
  await receive('وينكم؟ أبغى الأسعار.');
  const after1 = await waitForLogs(2);
  assert.deepEqual([after1[1].outcome, after1[1].reason], ['silent', 'handed_off']);
  assert.equal(sentTexts.length, 1);

  // A person replies: the bot may answer the next message, and the tag is gone.
  await inTenant(() => markHumanReplied(conv.id));
  conv = await conversation();
  assert.deepEqual([conv.handoffAt, conv.botPausedUntil, conv.contact.contactTags.length], [null, null, 0]);
  await receive('عندكم تصميم مواقع؟');
  assert.equal((await waitForLogs(3))[2].outcome, 'reply');
});

live('two turns racing to hand off send one transfer message', async () => {
  await receive('مرحبا كم الأسعار؟');
  await waitForLogs(1);
  const conv = await conversation();
  await until('the summary note', () => inTenant(async () => prisma.internalNote.findFirst()));
  await inTenant(async () => prisma.conversation.update({ where: { id: conv.id }, data: { botPausedUntil: null, handoffAt: null, botHandledSeq: 0 } }));
  sentTexts = [];
  await inTenant(() => Promise.all([1, 2, 3].map(() => aiBotService.answer(conv.id, { phone: PHONE, teamId: null }))));
  assert.equal(sentTexts.length, 1);
});

const setConversation = (id: string, data: object) => inTenant(async () => prisma.conversation.update({ where: { id }, data }));
const humanSays = async (id: string, body: string) => {
  await inTenant(async () => prisma.message.create({ data: { externalId: `human-${n += 1}`, sessionId: 'test-channel', direction: 'OUTBOUND', from: 'x', to: PHONE, phone: PHONE, conversationId: id, fromMe: true, body, timestamp: new Date() } }));
  await inTenant(() => markHumanReplied(id));
};
const hoursLeft = async () => ((await conversation()).botPausedUntil!.getTime() - Date.now()) / 3_600_000;

live('a person replies: the bot waits for their silence, then continues and hands back to them', async () => {
  configure({ gating: { pauseDurationHours: 24 } });
  await inTenant(async () => prisma.user.create({ data: { id: 'agent-2', tenantId: TENANT, name: 'B', email: 'b@example.test', password: 'x', role: 'AGENT' } }));
  await receive('مرحبا، كم الأسعار؟');
  await waitForLogs(1);
  await until('the summary note', () => inTenant(async () => prisma.internalNote.findFirst()));
  const conv = await conversation();
  await setConversation(conv.id, { assignedTo: 'agent-2', botPausedUntil: new Date(Date.now() + 3_600_000) });

  await humanSays(conv.id, 'السعر لك 900 ريال');
  assert.ok(await hoursLeft() > 23.9, 'every team message restarts the pause');
  assert.equal((await conversation()).contact.contactTags.length, 0);
  await receive('تمام، أفكر وأرجع لك.');
  assert.deepEqual((await waitForLogs(2)).map((l) => l.reason).slice(1), ['handed_off']);

  // The pause runs out two days later, past the new-session gap.
  await inTenant(async () => prisma.$executeRaw`UPDATE "Message" SET "timestamp" = "timestamp" - interval '2 days'`);
  await setConversation(conv.id, { botPausedUntil: new Date(Date.now() - 1000), lastHumanReplyAt: new Date(Date.now() - 47 * 3_600_000) });
  sentTexts = [];
  await receive('طيب كيف نبدأ؟');
  assert.equal((await waitForLogs(3))[2].outcome, 'reply');
  assert.deepEqual(sentTexts, ['السيو يبدأ من 1000 ريال.']); // no second welcome
  const system = String(chats.at(-1)!.messages[0].content);
  assert.match(system, /already talked with this customer[\s\S]*- السعر لك 900 ريال/);
  assert.doesNotMatch(system.split('already talked')[1].split('Continue from')[0], /بحوّلك/); // the bot's own words are not the team's
  assert.match(system, /service: سيو/);
  assert.match(JSON.stringify(chats.at(-1)!.messages), /أفكر وأرجع لك/);

  await receive('أبغى الأسعار كاملة.');
  assert.equal((await waitForLogs(4))[3].outcome, 'handoff');
  assert.equal((await conversation()).assignedTo, 'agent-2');
});

live('the pause settings do what they say', async () => {
  // Counted from the first team message only.
  configure({ handoff: { resetPauseOnHumanMessage: false }, gating: { pauseDurationHours: 5 } });
  await receive('كم مدة المشروع؟');
  await waitForLogs(1);
  const { id } = await conversation();
  await humanSays(id, 'أهلا، أنا معك');
  assert.ok(Math.abs(await hoursLeft() - 5) < 0.1, 'a team member stepping in pauses the bot');
  await setConversation(id, { botPausedUntil: new Date(Date.now() + 3_600_000) });
  await humanSays(id, 'دقيقة');
  assert.ok(await hoursLeft() < 1.1);
  // Back at once.
  configure({ handoff: { resumeOnHumanReply: true } });
  await humanSays(id, 'تفضل');
  assert.equal((await conversation()).botPausedUntil, null);
});

live('lead details: only the chosen ones, and the team\'s own values stay unless overwriting is on', async () => {
  const handOff = async (over: object, notes: number) => {
    configure({ handoff: over });
    await receive('كم الأسعار؟');
    await until('the summary note', async () => (await inTenant(async () => prisma.internalNote.count())) === notes);
    const c = await conversation();
    await inTenant(() => aiBotService.resumeBot(c.id));
    return c;
  };
  let c = await handOff({ leadFields: ['service'] }, 1);
  assert.deepEqual([c.contact.customFields, c.contact.name === 'سارة'], [{ lead_service: 'سيو' }, false]);
  await inTenant(async () => prisma.contact.update({ where: { id: c.contactId }, data: { name: 'أم خالد', customFields: { lead_service: 'كتبها الفريق' } } }));
  c = await handOff({}, 2);
  assert.deepEqual([c.contact.name, c.contact.customFields], ['أم خالد', { lead_service: 'كتبها الفريق', lead_name: 'سارة' }]);
  c = await handOff({ overwriteLeadFields: true }, 3);
  assert.deepEqual([c.contact.name, c.contact.customFields], ['سارة', { lead_service: 'سيو', lead_name: 'سارة' }]);
  c = await handOff({ leadFields: [] }, 4);
  assert.doesNotMatch((await inTenant(async () => prisma.internalNote.findFirstOrThrow({ where: { isPinned: true } }))).body, /تعذّر/);
});

live('deploying over settings saved by the previous version keeps them, and a copy', async () => {
  const cache = (aiConfigService as unknown as { cache: Map<string, AiConfig> }).cache;
  const before = { enabled: true, businessRules: ['لا تخترع أسعار'], company: { name: 'متجري' }, handoff: { transferMessage: 'نصي', resumeOnHumanReply: true }, gating: { pauseDurationHours: 8, batchWindowSeconds: 6 } };
  await runAsPlatform(async () => prisma.setting.create({ data: { key: 'ai_config', tenantId: TENANT, value: before } }));
  for (let boot = 1; boot <= 2; boot += 1) { cache.clear(); await aiConfigService.init(); }
  assert.deepEqual([aiConfigService.storage.state, aiConfigService.storage.intact], ['ok', true]);
  const rows = await runAsPlatform(async () => prisma.setting.findMany({ where: { tenantId: TENANT }, orderBy: { key: 'asc' } }));
  assert.deepEqual(rows.map((r) => r.key), ['ai_config', 'ai_config_before_rev1']);
  const now = rows[0].value as unknown as AiConfig;
  assert.deepEqual([now.enabled, now.businessRules, now.company.name, now.handoff.transferMessage, now.gating.batchWindowSeconds], [true, ['لا تخترع أسعار'], 'متجري', 'نصي', 6]);
  assert.deepEqual([now.gating.replySchedule, now.gating.pauseDurationHours, now.handoff.resetPauseOnHumanMessage, now.handoff.leadFields.length], ['always', 24, true, 9]);
  assert.deepEqual(rows[1].value, before);
});

live('every strong model down: fallback message once and a handoff', async () => {
  modelDown = true;
  configure({ gating: { fallbackMessage: 'لحظات ونرجع لك' } });
  await receive('كم مدة المشروع؟');
  const [row] = await waitForLogs(1);
  assert.equal(row.outcome, 'handoff');
  assert.match(row.reason!, /^ai_failed/);
  assert.equal(sentTexts.length, 1);
  assert.match(sentTexts[0], /لحظات ونرجع لك$/);
});

live('a message whose timer died with the server is answered after the restart', async () => {
  await receive('كم سعر السيو؟');
  const conv = await conversation();
  // Simulate the restart: the timer is gone, the database mark stays.
  const inbound = (aiBotService as unknown as { inbound: Map<string, { timer: NodeJS.Timeout }> }).inbound;
  clearTimeout(inbound.get(conv.id)!.timer);
  inbound.delete(conv.id);
  await sleep(1_500);
  assert.equal(sentTexts.length, 0);
  assert.ok(conv.botPendingAt);

  await aiBotService.recoverPending(new Date(Date.now() + 200_000));
  assert.equal(sentTexts.length, 1);
  await aiBotService.recoverPending(new Date(Date.now() + 400_000));
  assert.equal(sentTexts.length, 1);
});

live('the same webhook delivered twice is answered once; a switched-off bot logs why', async () => {
  await receive('كم سعر السيو؟', { externalId: 'same' });
  assert.equal((await receive('كم سعر السيو؟', { externalId: 'same' })).status, 'duplicate');
  await waitForLogs(1);
  await sleep(1_500);
  assert.equal(sentTexts.length, 1);

  const conv = await conversation();
  await inTenant(async () => prisma.conversation.update({ where: { id: conv.id }, data: { botOverride: false } }));
  await receive('هلا؟');
  assert.equal((await waitForLogs(2))[1].reason, 'off_for_this_chat');
});

live('saved bot settings survive a restart, and defaults never replace them', async () => {
  const cache = (aiConfigService as unknown as { cache: Map<string, AiConfig> }).cache;
  await inTenant(() => aiConfigService.update({ handoff: { ...aiConfigService.get().handoff, transferMessage: 'نصي الخاص' } }));
  cache.clear();
  await aiConfigService.init();
  assert.equal((await inTenant(async () => aiConfigService.get())).handoff.transferMessage, 'نصي الخاص');
  const created = await (aiConfigService as unknown as { createIfMissing(t: string, c: AiConfig): Promise<boolean> }).createIfMissing(TENANT, DEFAULT_AI_CONFIG);
  assert.equal(created, false);

  // A tenant that never saved anything gets defaults in memory only.
  cache.clear();
  await runWithTenant('other', () => aiConfigService.load());
  assert.equal(await runAsPlatform(async () => prisma.setting.count({ where: { key: 'ai_config' } })), 1);
});
