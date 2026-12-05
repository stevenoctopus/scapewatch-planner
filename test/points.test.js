import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSkillLevers, leverMoves, leverCost } from '../src/core/points.js';
import { optimize } from '../src/core/routeOptimizer.js';

test('lever costs match the game', () => {
  assert.deepEqual([0, 1, 2, 3, -2].map(leverCost), [0, 25, 75, 175, 75]);
});

test('skills with more hours left get more points, within budget, locks kept', () => {
  const r = planSkillLevers({ current: { a: 0, b: 0, c: 2, quests: 1 }, hoursLeft: { a: 100, b: 10, c: 10 }, free: 100, locked: { c: true } });
  assert.ok(r.target.a > r.target.b);
  assert.equal(r.target.c, 2);
  assert.equal(r.target.quests, 1);
  assert.ok(r.used <= r.budget);
});

test('lever moves lower first (refunds) then raise', () => {
  const mv = leverMoves({ a: 3, b: 0 }, { a: 0, b: 2 });
  assert.deepEqual(mv.map(m => m.skillId), ['a', 'b']);
});

test('optimizer weighs option value against walking', () => {
  const pos = { s: 0, near: 1, far: 50 };
  const cost = (a, b) => Math.abs(pos[a] - pos[b]);
  const slots = [{ allowed: [{ optIndex: 0, node: 'near', extra: 0 }, { optIndex: 1, node: 'far', extra: -100 }], pinnedAt: null, preds: [] }];
  assert.equal(optimize(cost, 's', slots, { 0: 0 }).pick[0], 1);
  slots[0].allowed[1].extra = -10;
  assert.equal(optimize(cost, 's', slots, { 0: 0 }).pick[0], 0);
});
