import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planSkillLevers, planSkillInternals, leverMoves, leverCost, innerCost, luckChance } from '../src/core/points.js';
import { optimize } from '../src/core/routeOptimizer.js';

test('lever costs match the game', () => {
  assert.deepEqual([0, 1, 2, 3, -2].map(leverCost), [0, 25, 75, 175, 75]);
  assert.deepEqual([0, 1, 2, -3].map(innerCost), [0, 5, 15, 35]);
  assert.ok(Math.abs(luckChance(2, 10) - 0.01) < 1e-12);
});

test('skills with more hours left get more points, within budget, locks kept', () => {
  const r = planSkillLevers({ current: { a: 0, b: 0, c: 2 }, hoursLeft: { a: 100, b: 10, c: 10 }, free: 100, locked: { c: true } });
  assert.ok(r.target.a > r.target.b);
  assert.equal(r.target.c, 2);
  assert.ok(r.used <= r.budget);
  assert.ok(r.plan.J < r.now.J);
});

test('spare shared credits go to Luck or Quests', () => {
  const base = { current: { a: 0, b: 0, quests: 0, luck: 0 }, hoursLeft: { a: 1000, b: 1000 }, free: 100 };
  const noQ = planSkillLevers({ ...base, quests: { remainingSteps: 0 } });
  assert.ok(noQ.target.luck > 0);
  const bigQ = planSkillLevers({ ...base, quests: { remainingSteps: 500, tasksPerHour: 2, skillOptionsPerRow: 2, unlockValue: 1 } });
  assert.ok(bigQ.target.quests > 0);
});

test('own points favour faster activities and closer locations', () => {
  const sd = { type: 'gathering', activities: [{ id: 'slow', level: 1, baseQty: 50 }, { id: 'fast', level: 1, baseQty: 50 }] };
  const nodes = [{ id: 'near', nearestBankDistance: 10, activities: ['slow', 'fast'] }, { id: 'far', nearestBankDistance: 500, activities: ['slow', 'fast'] }];
  const r = planSkillInternals({ sd, nodes, rate: a => ({ secPerProgress: 5, xpPerProgress: a.id === 'fast' ? 20 : 5 }), travel: () => 1000, speed: 10, free: 30 });
  assert.ok(r.target['a:fast:weight'] > 0 || r.target['a:slow:weight'] < 0);
  assert.ok(r.plan.secPerXp < r.now.secPerXp);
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
