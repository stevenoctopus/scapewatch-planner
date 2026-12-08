// Holding materials inside a level (core/craftHold.js): crafts for XP alone are made only as far as they reach a level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { craftsToMake, plannedCrafts } from '../src/core/craftHold.js';

const T = { 1: 0, 2: 100, 3: 250, 4: 500 };

test('crafts for XP alone wait until the materials held reach the next level, then only the crafts that reach it are made', () => {
  const sk = { smith: { level: 1, xp: 40 } };
  // 2 daggers are 40 XP: 80 is short of level 2 (100), so the bars are held
  assert.deepEqual(craftsToMake([{ id: 'dagger', skill: 'smith', count: 2, xp: 40 }], sk, T), []);
  // 5 daggers are 100 XP: level 2 needs 60, three daggers
  assert.deepEqual(craftsToMake([{ id: 'dagger', skill: 'smith', count: 5, xp: 100 }], sk, T), [{ id: 'dagger', skill: 'smith', count: 3, xp: 60 }]);
  // enough for two levels (level 3 at 250 needs 210): 11 daggers of the 12
  assert.deepEqual(craftsToMake([{ id: 'dagger', skill: 'smith', count: 12, xp: 240 }], sk, T), [{ id: 'dagger', skill: 'smith', count: 11, xp: 220 }]);
  // two recipes of a skill are counted together and made in the order given
  const two = [{ id: 'axe', skill: 'smith', count: 1, xp: 55 }, { id: 'dagger', skill: 'smith', count: 2, xp: 40 }];
  assert.deepEqual(craftsToMake(two, sk, T), [{ id: 'axe', skill: 'smith', count: 1, xp: 55 }, { id: 'dagger', skill: 'smith', count: 1, xp: 20 }]);
  // a skill is held on its own: Craft's arrows reach a level while Smith's bars wait
  const mixed = [{ id: 'dagger', skill: 'smith', count: 2, xp: 40 }, { id: 'coif', skill: 'craft', count: 10, xp: 100 }];
  assert.deepEqual(craftsToMake(mixed, { ...sk, craft: { level: 1, xp: 0 } }, T), [{ id: 'coif', skill: 'craft', count: 10, xp: 100 }]);
});

test('a craft wanted for itself is never held, and does not count toward the level of the held ones', () => {
  const sk = { smith: { level: 1, xp: 40 } };
  const list = [{ id: 'helmet', skill: 'smith', count: 1, xp: 16, hold: false }, { id: 'dagger', skill: 'smith', count: 2, xp: 40 }];
  assert.deepEqual(craftsToMake(list, sk, T), [list[0]]);
  // a craft that pays no XP is passed through
  assert.deepEqual(craftsToMake([{ id: 'whetstone', skill: 'smith', count: 1, xp: 0 }], sk, T), [{ id: 'whetstone', skill: 'smith', count: 1, xp: 0 }]);
});

test('with no next level to compare with (no table, the last level, no XP figure) nothing is held', () => {
  const list = [{ id: 'dagger', skill: 'smith', count: 2, xp: 40 }];
  assert.deepEqual(craftsToMake(list, { smith: { level: 1, xp: 40 } }, null), list);
  assert.deepEqual(craftsToMake(list, { smith: { level: 4, xp: 600 } }, T), list);
  assert.deepEqual(craftsToMake(list, { smith: { level: 1 } }, T), list);
});

test('the plan\'s crafts for XP alone: each recipe as often as the split makes it in all, as far as the bank goes', () => {
  const recipes = { tin_axe: { skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 20 }], xpPerCraft: 55 }, linen_coif: { skill: 'craft', materials: [{ itemId: 'linen_thread', qty: 8 }], xpPerCraft: 22 } };
  const open = (id, skill) => (recipes[id] && recipes[id].skill === skill ? recipes[id] : null);
  const run = (planned, bank) => { const left = { ...bank }, used = {}; return { out: plannedCrafts(planned, open, id => left[id] || 0, (id, n) => { left[id] -= n; used[id] = (used[id] || 0) + n; }, { xp: { smith: 0.001, craft: 0.002 }, pool: { 'made:smith:t1': 0.002, 'made:craft:t1': 0.005 } }), used }; };
  const axe = { id: 'tin_axe', skill: 'smith', crafts: 7.6, uses: { 'made:smith:t1': 20 }, xp: { smith: 55 } };
  const coif = { id: 'linen_coif', skill: 'craft', crafts: 3, uses: { 'made:craft:t1': 8 }, xp: { craft: 22 } };
  // 65 bars cover 3 axes; the split makes 7.6 in all, so all 3 are the plan's. A craft is worth 55 × 0.001 − 20 × 0.002
  const a = run([axe, coif], { tin_bar: 65, linen_thread: 100 });
  assert.deepEqual(a.out.map(c => [c.id, c.skill, c.count, c.xp]), [['tin_axe', 'smith', 3, 165], ['linen_coif', 'craft', 3, 66]]);
  assert.ok(Math.abs(a.out[0].each - 0.015) < 1e-12 && Math.abs(a.out[1].each - 0.004) < 1e-12);
  // the coifs stop at the plan's 3 though the thread covers 12: the rest is the plan's for something else
  assert.deepEqual(a.used, { tin_bar: 60, linen_thread: 24 });
  // 200 bars cover 10: the plan's 7 whole crafts are made
  assert.deepEqual(run([axe], { tin_bar: 200 }).out.map(c => c.count), [7]);
  // a recipe the game does not open, no materials, or less than one craft planned: nothing
  assert.deepEqual(run([{ ...axe, skill: 'craft' }], { tin_bar: 200 }).out, []);
  assert.deepEqual(run([axe], { tin_bar: 19 }).out, []);
  assert.deepEqual(run([{ ...axe, crafts: 0.4 }], { tin_bar: 200 }).out, []);
  assert.deepEqual(plannedCrafts(null, open, () => 0, () => {}), []);
});
