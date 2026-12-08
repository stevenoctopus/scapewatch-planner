// Which pools hold food (rates.js foodPools, materialStock) and the queue's priority chain (taskQueue.js chainSets).
import test from 'node:test';
import assert from 'node:assert/strict';
import { foodPools, materialStock } from '../src/core/sim/rates.js';
import { chainSets } from '../src/core/sim/taskQueue.js';

const items = {
  shrimp: { type: 'processed', skill: 'cook', tier: 0, healHP: 6 },
  crab: { type: 'processed', skill: 'cook', tier: 2, healHP: 18 },
  life_soup_t1: { type: 'processed', skill: 'brew', tier: 1, healHP: 6 },
  copper_bar: { type: 'processed', skill: 'smith', tier: 0 },
};
const ctx = {
  ad: { cook: { activities: [{ id: 'shrimp', tier: 0 }, { id: 'crab', tier: 2 }] } },
  measured: { recipes: { 'cook:shrimp': { input: 'raw_shrimp', output: 'shrimp', type: 'processing' } } },
};

test('foodPools: a cooked fish is its Cook tier\'s product (recorded or by the activity of its id), a soup its own pool', () => {
  assert.deepEqual(foodPools({}, ctx, items), [
    { pool: 'item:life_soup_t1', healHP: 6 },
    { pool: 'made:cook:t0', healHP: 6 },
    { pool: 'made:cook:t2', healHP: 18 },
  ]);
  // a food switched off in the game's food list is not eaten
  assert.deepEqual(foodPools({ disabledFoods: { crab: true } }, ctx, items).map(f => f.pool), ['item:life_soup_t1', 'made:cook:t0']);
  // a cook item with no Cook activity of its id is its own pool
  assert.deepEqual(foodPools({}, { ...ctx, ad: { cook: { activities: [{ id: 'shrimp', tier: 0 }] } } }, items).map(f => f.pool), ['item:crab', 'item:life_soup_t1', 'made:cook:t0']);
});

test('materialStock: banked food is in the pool it is eaten from', () => {
  const p = { bank: [{ itemId: 'crab', qty: 3 }, { itemId: 'shrimp', qty: 2 }, { itemId: 'life_soup_t1', qty: 5 }, { itemId: 'copper_bar', qty: 9 }] };
  assert.deepEqual(materialStock(p, ctx, items), { 'made:cook:t2': 3, 'made:cook:t0': 2, 'item:life_soup_t1': 5 });
});

test('chainSets: the prefixes of every type by the hours a row of it loses, with their draw masses', () => {
  const p = { a: 0.3, b: 0.2, '~untracked:skill': 0.5 }, q = { m1: 1 };
  const sets = chainSets({ a: -1, b: 0.5, '~untracked:skill': 0, m1: 0.2 }, p, q);
  assert.deepEqual(sets.map(s => s.S), [['a'], ['a', '~untracked:skill'], ['a', '~untracked:skill', 'm1']]);
  assert.deepEqual(sets.map(s => [s.PS, s.QS]), [[0.3, 0], [0.8, 0], [0.8, 1]]);
  assert.deepEqual(chainSets({ a: 0 }, p, q), [], 'one type: only the full set, which is the queue\'s own row');
});
