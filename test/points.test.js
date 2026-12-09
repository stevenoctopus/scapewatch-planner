import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leverCost, innerCost, luckChance } from '../src/core/points.js';
import { optimize } from '../src/core/routeOptimizer.js';

test('lever costs match the game', () => {
  assert.deepEqual([0, 1, 2, 3, -2].map(leverCost), [0, 25, 75, 175, 75]);
  assert.deepEqual([0, 1, 2, -3].map(innerCost), [0, 5, 15, 35]);
  assert.ok(Math.abs(luckChance(2, 10) - 0.01) < 1e-12);
});

test('optimizer weighs option value against walking', () => {
  const pos = { s: 0, near: 1, far: 50 };
  const cost = (a, b) => Math.abs(pos[a] - pos[b]);
  const slots = [{ allowed: [{ optIndex: 0, node: 'near', extra: 0 }, { optIndex: 1, node: 'far', extra: -100 }], pinnedAt: null, preds: [] }];
  assert.equal(optimize(cost, 's', slots, { 0: 0 }).pick[0], 1);
  slots[0].allowed[1].extra = -10;
  assert.equal(optimize(cost, 's', slots, { 0: 0 }).pick[0], 0);
});
