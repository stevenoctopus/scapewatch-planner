// Holding materials inside a level (core/craftHold.js): crafts for XP alone are made only as far as they reach a level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { craftsToMake, plannedCrafts, plannedAmmo, plannedFinishes, plannedGear } from '../src/core/craftHold.js';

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

test('plannedAmmo: the plan\'s made pieces in whole crafts, as far as the materials go, never held back', () => {
  const recipes = { dim_missile: { skill: 'imbue', materials: [{ itemId: 'dim_essence', qty: 1 }], xpPerCraft: 6 }, linen_arrow: { skill: 'craft', materials: [{ itemId: 'linen', qty: 2 }], xpPerCraft: 4 } };
  const bank = { dim_essence: 5, linen: 100 }, batch = { dim_missile: 12, linen_arrow: 10 };
  const run = made => { const left = { ...bank }; return { out: plannedAmmo(made, id => recipes[id] || null, id => batch[id], id => left[id] || 0, (id, n) => { left[id] -= n; }), left }; };
  // 30 missiles are 3 crafts of 12 (a craft makes a whole batch); 95 arrows are 10 crafts of 10
  const a = run([{ id: 'dim_missile', pieces: 30 }, { id: 'linen_arrow', pieces: 95 }]);
  assert.deepEqual(a.out, [
    { id: 'dim_missile', skill: 'imbue', count: 3, xp: 18, materials: recipes.dim_missile.materials, hold: false },
    { id: 'linen_arrow', skill: 'craft', count: 10, xp: 40, materials: recipes.linen_arrow.materials, hold: false },
  ]);
  assert.deepEqual(a.left, { dim_essence: 2, linen: 80 });
  // more than the bank covers: what it covers; an exact number of batches is not rounded up
  assert.equal(run([{ id: 'dim_missile', pieces: 500 }]).out[0].count, 5);
  assert.equal(run([{ id: 'dim_missile', pieces: 24 }]).out[0].count, 2);
  // no open recipe, nothing to make, no materials: no craft
  assert.deepEqual(run([{ id: 'air_missile', pieces: 50 }, { id: 'dim_missile', pieces: 0 }]).out, []);
  assert.deepEqual(plannedAmmo([{ id: 'dim_missile', pieces: 30 }], id => recipes[id], id => 12, () => 0, () => {}), []);
  assert.deepEqual(plannedAmmo(null, () => null, () => 1, () => 0, () => {}), []);
});

test('plannedFinishes: each potion as often as asked, as far as the ingredients go, across the recipes that make it', () => {
  const R = {
    hawk: [{ unfPotionId: 'unf_hawk', rawId: 'tin_ore', procId: 'tin_bar', resultId: 'hawk', xp: 30 }],
    soup: [{ unfPotionId: 'unf_hawk', rawId: 'raw_perch', procId: null, resultId: 'soup', xp: 12 }, { unfPotionId: 'unf_shell', rawId: 'raw_perch', procId: null, resultId: 'soup', xp: 12 }],
  };
  const bank = { unf_hawk: 10, unf_shell: 4, tin_ore: 50, tin_bar: 6, raw_perch: 100 };
  const run = list => { const left = { ...bank }; return { out: plannedFinishes(list, id => R[id] || [], id => left[id] || 0, (id, n) => { left[id] -= n; }), left }; };
  // 8 hawk potions: the bars cover 6; then 7 soups: 4 from the unfinished hawk potions left, 3 from the shell ones
  const a = run([{ id: 'hawk', count: 8 }, { id: 'soup', count: 7.999999999 }]);
  assert.deepEqual(a.out.map(x => [x.recipe.unfPotionId, x.recipe.resultId, x.count, x.xp]), [['unf_hawk', 'hawk', 6, 180], ['unf_hawk', 'soup', 4, 48], ['unf_shell', 'soup', 4, 48]]);
  assert.deepEqual(a.left, { unf_hawk: 0, unf_shell: 0, tin_ore: 44, tin_bar: 0, raw_perch: 92 });
  // fractions are whole finishes rounded down; nothing asked or no recipe: nothing
  assert.equal(run([{ id: 'soup', count: 2.7 }]).out[0].count, 2);
  assert.deepEqual(run([{ id: 'soup', count: 0.4 }, { id: 'other', count: 5 }]).out, []);
  assert.deepEqual(plannedFinishes(null, () => [], () => 0, () => {}), []);
});

test('plannedGear: one of each piece the plan makes at once, not owned, while the materials go, in the plan\'s order', () => {
  const R = { tin_shield: { skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 4 }] }, tin_platebody: { skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 5 }] }, faint_hat: { skills: ['craft'], materials: [{ itemId: 'silk', qty: 2 }] } };
  const run = (now, bank, owned = []) => { const left = { ...bank }; return plannedGear(now, id => R[id] || null, id => owned.includes(id), id => left[id] || 0, (id, n) => { left[id] -= n; }); };
  // 8 bars: the shield (4) leaves 4, not enough for the platebody (5); the hat has its silk
  assert.deepEqual(run(['tin_shield', 'tin_platebody', 'faint_hat'], { tin_bar: 8, silk: 2 }), [
    { id: 'tin_shield', skill: 'smith', materials: R.tin_shield.materials }, { id: 'faint_hat', skill: 'craft', materials: R.faint_hat.materials }]);
  // the plan's order decides who gets the bars; an owned piece and one with no open recipe are left out
  assert.deepEqual(run(['tin_platebody', 'tin_shield'], { tin_bar: 8 }).map(c => c.id), ['tin_platebody']);
  assert.deepEqual(run(['tin_shield', 'tin_platebody', 'iron_sword'], { tin_bar: 9 }, ['tin_shield']).map(c => c.id), ['tin_platebody']);
  assert.deepEqual(plannedGear(null, () => null, () => false, () => 0, () => {}), []);
});
