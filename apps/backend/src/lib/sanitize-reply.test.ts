import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stripThoughts } from './sanitize-reply';

test('closed tag before the answer is removed', () => {
  assert.equal(
    stripThoughts('<thought>* Customer Name: Abdullah. *Draft 1*: ...</thought>\n\nأهلاً عبدالله، كيف أقدر أخدمك؟'),
    'أهلاً عبدالله، كيف أقدر أخدمك؟',
  );
  assert.equal(stripThoughts('<think>plan the reply</think> Hello!'), 'Hello!');
});

test('unclosed tag strips everything to the end (cut off by max tokens)', () => {
  assert.equal(stripThoughts('<thought>* Draft 3*: ... No greeting line (as per "Keep it short" rule: "Answer in'), '');
  assert.equal(stripThoughts('Sure. <think>wait, the user also asked'), 'Sure.');
});

test('tag in the middle keeps the text around it', () => {
  assert.equal(stripThoughts('Hi Abdullah. <thought>mention prices?</thought> Our rooms start at 300 SAR.'), 'Hi Abdullah.  Our rooms start at 300 SAR.');
  assert.equal(stripThoughts('A <THINK attr="x">b</THINK> C'), 'A  C');
});

test('text with no tag is returned unchanged (trimmed)', () => {
  assert.equal(stripThoughts('  مرحباً، تفضل كيف أقدر أساعدك؟ \n'), 'مرحباً، تفضل كيف أقدر أساعدك؟');
  assert.equal(stripThoughts('I think this works.'), 'I think this works.');
  assert.equal(stripThoughts(''), '');
  assert.equal(stripThoughts(null), '');
});

test('stray closing tag drops the reasoning before it', () => {
  assert.equal(stripThoughts('reasoning here</thought>Final answer'), 'Final answer');
});
