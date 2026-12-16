import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messageText, selectTurn, type StoredMessage } from './bot-context';
import { cleanSummary } from './handoff.service';

const H = 3_600_000;
const T0 = Date.parse('2026-12-10T09:00:00Z');
const msg = (seq: number, fromMe: boolean, body: string, atHours = seq / 60, extra: Partial<StoredMessage> = {}): StoredMessage => ({
  id: `m${seq}`, externalId: `x${seq}`, seq, fromMe, body, type: 'TEXT', mediaUrl: null, mediaMimeType: null, mediaFileName: null, metadata: null,
  timestamp: new Date(T0 + atHours * H), ...extra,
});
const opts = { handledSeq: null, sessionGapHours: 24, contextLength: 10 };
const bodies = (ms: StoredMessage[]) => ms.map((m) => m.body);

test('several quick messages are answered together, question included', () => {
  const t = selectTurn([msg(1, false, 'كم سعر السيو؟'), msg(2, false, 'مرحبا')], opts);
  assert.deepEqual(bodies(t.batch), ['كم سعر السيو؟', 'مرحبا']);
  assert.equal(t.isFirstReply, true);
});

test('messages the bot already dealt with are history, not asked again', () => {
  const all = [msg(1, false, 'a'), msg(2, true, 'b'), msg(3, false, 'c')];
  const t = selectTurn(all, { ...opts, handledSeq: 1 });
  assert.deepEqual([bodies(t.history), bodies(t.batch), t.isFirstReply], [['a', 'b'], ['c'], false]);
  assert.equal(selectTurn(all, { ...opts, handledSeq: 3 }).batch.length, 0);
});

test('a message that arrived while the previous reply was being written still gets a turn', () => {
  // seq 2 arrived after the bot read seq 1, and before its reply (seq 3) went out.
  const t = selectTurn([msg(1, false, 'a'), msg(2, false, 'b'), msg(3, true, 'reply to a')], { ...opts, handledSeq: 1 });
  assert.deepEqual(bodies(t.batch), ['b']);
});

test('back after 24 hours: new session, greeted again, short context', () => {
  const old = Array.from({ length: 12 }, (_, i) => msg(i + 1, i % 2 === 1, `old${i + 1}`));
  const t = selectTurn([...old, msg(20, false, 'رجعت', 30)], { ...opts, handledSeq: 11 });
  assert.equal(t.isFirstReply, true);
  assert.deepEqual(bodies(t.batch), ['رجعت']);
  assert.equal(t.history.length, 4);
  const same = selectTurn([...old, msg(20, false, 'رجعت', 10)], { ...opts, handledSeq: 11 });
  assert.equal(same.isFirstReply, false);
  assert.equal(same.history.length, 10);
});

test('taking a chat back from a person: no new welcome, and their conversation is read', () => {
  const old = Array.from({ length: 12 }, (_, i) => msg(i + 1, i % 2 === 1, `old${i + 1}`));
  const all = [...old, msg(20, false, 'رجعت', 30)];
  const t = selectTurn(all, { ...opts, handledSeq: 11, teamMessageIds: new Set(['m10', 'm12']) });
  assert.deepEqual([t.afterTeam, t.isFirstReply, t.history.length], [true, false, 12]);
  // The bot wrote last: an ordinary new session.
  const bot = selectTurn(all, { ...opts, handledSeq: 11, teamMessageIds: new Set(['m10']) });
  assert.deepEqual([bot.afterTeam, bot.isFirstReply, bot.history.length], [false, true, 4]);
});

test('what a person already answered is left alone', () => {
  const t = selectTurn([msg(1, false, 'a', 0), msg(2, true, 'human', 1), msg(3, false, 'b', 2)], { ...opts, handledSeq: 0, humanRepliedAt: new Date(T0 + H) });
  assert.deepEqual(bodies(t.batch), ['b']);
});

test('media always becomes readable text', () => {
  assert.equal(messageText(msg(1, false, '', 0, { type: 'AUDIO', metadata: { transcript: 'أبغى متجر' } })), 'أبغى متجر');
  assert.match(messageText(msg(1, false, '', 0, { type: 'AUDIO' })), /could not be transcribed/);
  assert.equal(messageText(msg(1, false, 'شعاري', 0, { type: 'IMAGE', mediaMimeType: 'image/jpeg' })), '[image] شعاري');
  assert.notEqual(messageText(msg(1, false, '', 0, { type: 'LOCATION' })), '');
});

test('lead summary keeps only what the customer said', () => {
  assert.deepEqual(
    cleanSummary({ name: 'سارة', business: '', service: 'SEO', city: 'unknown', goal: null, timeline: 'غير محدد', extra: 'x', mood: 'لا يوجد' }),
    { name: 'سارة', service: 'SEO' },
  );
});
