import test from 'node:test';
import assert from 'node:assert/strict';
import { expectedBest, slayOkShare } from '../src/app/slayLane.js';

// slay options remembered as better than skilling ones (half worth 3, half 0; skilling half 2, half 0)
const skill = Array.from({ length: 20 }, (_, i) => (i % 2) * 2), slay = Array.from({ length: 20 }, (_, i) => (i % 2) * 3);

test('lane: 2 slay options win when you can finish them', () => {
  assert.ok(expectedBest(skill, slay, 1, 2, 1) > expectedBest(skill, slay, 2, 1, 1));
});

test('lane: slay options you would die on do not count, so 2 skilling options win', () => {
  assert.ok(expectedBest(skill, slay, 2, 1, 0) > expectedBest(skill, slay, 1, 2, 0) + 0.3);
});

test('share of slay options with enough food', () => {
  const o = (kind, noFood) => ({ opt: { kind }, value: { hours: 1, noFood } });
  const rows = [{ opts: [o('slay', true), o('slay', false), o('skill')] }, { opts: [o('slay', true), o('slay', true), o('skill')] }];
  assert.equal(slayOkShare(rows), 0.25);
  assert.equal(slayOkShare(rows.slice(0, 1)), null);
});
