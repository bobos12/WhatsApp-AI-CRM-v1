import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isOpen, nextOpening } from './bot-hours';
import { findTrigger } from '../lib/arabic';

// 2026-12-16 is a Wednesday. Riyadh is UTC+3.
const team = { start: '09:00', end: '18:00', days: [0, 1, 2, 3, 4], timezone: 'Asia/Riyadh' };
const at = (iso: string) => new Date(iso);

test('hours are read in the configured timezone, not the server one', () => {
  assert.equal(isOpen(team, at('2026-12-16T06:00:00Z')), true); // 9:00 in Riyadh
  assert.equal(isOpen(team, at('2026-12-16T05:59:00Z')), false);
  assert.equal(isOpen(team, at('2026-12-16T15:00:00Z')), false); // 18:00
  assert.equal(isOpen(team, at('2026-12-18T09:00:00Z')), false); // Friday
});

test('hours that run past midnight', () => {
  const late = { start: '20:00', end: '02:00', days: [3], timezone: 'Asia/Riyadh' };
  assert.equal(isOpen(late, at('2026-12-16T18:00:00Z')), true);
  assert.equal(isOpen(late, at('2026-12-16T22:30:00Z')), true); // 01:30 Thursday, Wednesday's shift
  assert.equal(isOpen(late, at('2026-12-15T22:30:00Z')), false);
});

test('when the team is back, in words', () => {
  const when = (h: typeof team, iso: string, lang: 'ar' | 'en') => nextOpening(h, at(iso), lang)?.when ?? null;
  assert.equal(when(team, '2026-12-16T19:00:00Z', 'ar'), 'بكرة من الساعة 9 الصبح');
  assert.equal(when(team, '2026-12-16T03:00:00Z', 'ar'), 'اليوم من الساعة 9 الصبح');
  assert.equal(when(team, '2026-12-17T19:00:00Z', 'ar'), 'الأحد من الساعة 9 الصبح');
  assert.equal(when(team, '2026-12-17T19:00:00Z', 'en'), 'on Sunday from 9 AM');
  assert.equal(when({ ...team, days: [] }, '2026-12-17T19:00:00Z', 'en'), null);
});

test('trigger words match whatever the spelling', () => {
  for (const said of ['كم الأسعار؟', 'الاسعار لو سمحت', 'الأَسْعَار', 'الأســعار']) assert.ok(findTrigger(said, ['الاسعار']), said);
  assert.ok(findTrigger('ابغى شكوي', ['شكوى']));
  assert.ok(findTrigger('خدمه العملاء', ['خدمة العملاء']));
  assert.ok(findTrigger('I want a HUMAN', [' human ']));
  assert.equal(findTrigger('مرحبا', ['', '  ', 'الأسعار']), null);
});
