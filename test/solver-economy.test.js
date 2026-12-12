// The relaxed economy behind the lower bound (src/solver/bound/economy.js), on hand-made economies whose answers
// can be worked out on paper.
import test from 'node:test';
import assert from 'node:assert/strict';
import { solveEconomy, worth } from '../src/solver/bound/economy.js';

const near = (a, b, eps = 1e-7) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const closed = { closed: true };

test('one skill: the floor is the XP needed over the best rate', () => {
  // 100M XP at 250k XP an hour is 400 hours
  const r = solveEconomy({
    resources: { 'xp:mine': closed },
    columns: [{ id: 'mine/ore', hours: 1, makes: { 'xp:mine': 250000 } }],
    needs: [{ id: 'cape', terms: [['xp:mine', 1]], atLeast: 100e6 }],
  });
  near(r.hours, 400);
  assert.deepEqual(r.covered, ['cape']);
  assert.deepEqual(r.omitted, []);
  near(r.x.get('mine/ore'), 400);
});

test('one mob: the rarest drop sets the kills, and the kills serve every other need of that mob', () => {
  // a kill takes 1/600 h, gives 40 Slay XP and one loot roll. Needs: a 1 in 5,000 drop and a 1 in 500 drop (expected
  // rolls 5,000 and 500), and 100,000 Slay XP (2,500 kills). 5,000 kills = 8 h 20 min.
  const r = solveEconomy({
    resources: { 'roll:slime': closed, 'xp:slay': closed },
    columns: [{ id: 'kill:slime', hours: 1 / 600, makes: { 'roll:slime': 1, 'xp:slay': 40 } }],
    needs: [
      { id: 'shard', terms: [['roll:slime', 1 / 5000]], atLeast: 1 },
      { id: 'gem', terms: [['roll:slime', 1 / 500]], atLeast: 1 },
      { id: 'slay', terms: [['xp:slay', 1]], atLeast: 100000 },
    ],
  });
  near(r.hours, 5000 / 600);
  assert.deepEqual(r.covered.sort(), ['gem', 'shard', 'slay']);
  near(r.price.get('shard'), 5000 / 600); // an hour count per unit of the need: the shard alone costs all of it
  near(r.price.get('gem'), 0);
  // needs on one resource are one row, held by the largest: the report says which needs it stands for
  assert.deepEqual(r.merged.get('shard'), { resource: 'roll:slime', amount: 5000, ids: ['shard', 'gem'] });
});

test('an entry with two ways is met by the cheaper mix of them', () => {
  // a drop at 1 in 100 from mob A (60 kills an hour) or 1 in 1,000 from mob B (1,200 kills an hour):
  // A gives 0.6 expected drops an hour, B 1.2, so B: 50 minutes
  const r = solveEconomy({
    resources: { 'roll:a': closed, 'roll:b': closed },
    columns: [
      { id: 'kill:a', hours: 1 / 60, makes: { 'roll:a': 1 } },
      { id: 'kill:b', hours: 1 / 1200, makes: { 'roll:b': 1 } },
    ],
    needs: [{ id: 'drop', terms: [['roll:a', 1 / 100], ['roll:b', 1 / 1000]], atLeast: 1 }],
  });
  near(r.hours, 1 / 1.2);
  near(r.x.get('kill:a') || 0, 0);
});

test('an instant conversion is limited by the material that time makes', () => {
  // mining: 10 ore an hour. A craft is instant, uses 2 ore, gives 5 XP. 100 XP = 20 crafts = 40 ore = 4 hours.
  const r = solveEconomy({
    resources: { ore: closed, 'xp:smith': closed },
    columns: [
      { id: 'mine', hours: 1, makes: { ore: 10 } },
      { id: 'craft', hours: 0, uses: { ore: 2 }, makes: { 'xp:smith': 5 } },
    ],
    needs: [{ id: 'smith', terms: [['xp:smith', 1]], atLeast: 100 }],
  });
  near(r.hours, 4);
  near(r.x.get('craft'), 20);
});

test('a one-off supply counts once: toward a need and toward what conversions use', () => {
  // 30 of the 100 XP come from a quest; 10 ore are given at the start: 70 XP = 14 crafts = 28 ore, 18 to mine
  const r = solveEconomy({
    resources: { ore: { closed: true, free: 10 }, 'xp:smith': { closed: true, free: 30 } },
    columns: [
      { id: 'mine', hours: 1, makes: { ore: 10 } },
      { id: 'craft', hours: 0, uses: { ore: 2 }, makes: { 'xp:smith': 5 } },
    ],
    needs: [{ id: 'smith', terms: [['xp:smith', 1]], atLeast: 100 }],
  });
  near(r.hours, 1.8);
});

test('a need on a resource with a source the model lacks is left out, and said so', () => {
  // gold has sources that are not modelled, so the Alms need cannot be bounded and must not add time
  const r = solveEconomy({
    resources: { 'xp:mine': closed, gold: { closed: false, missing: ['monster drops'] } },
    columns: [{ id: 'mine/ore', hours: 1, makes: { 'xp:mine': 100 } }],
    needs: [
      { id: 'cape', terms: [['xp:mine', 1]], atLeast: 1000 },
      { id: 'alms', terms: [['gold', 1]], atLeast: 400e6 },
    ],
  });
  near(r.hours, 10);
  assert.deepEqual(r.covered, ['cape']);
  assert.deepEqual(r.omitted, [{ id: 'alms', open: ['gold'] }]);
});

test('an open material is free: a conversion that uses it is not held back', () => {
  // bars can also be bought (not modelled), so crafting XP is unlimited and the need costs nothing; the need is
  // still counted as covered, because its own resource (the XP) has every source in the model
  const r = solveEconomy({
    resources: { bar: { closed: false, missing: ['Barter'] }, 'xp:smith': closed },
    columns: [
      { id: 'smelt', hours: 1, makes: { bar: 10 } },
      { id: 'craft', hours: 0, uses: { bar: 2 }, makes: { 'xp:smith': 5 } },
    ],
    needs: [{ id: 'smith', terms: [['xp:smith', 1]], atLeast: 100 }],
  });
  near(r.hours, 0);
  assert.deepEqual(r.covered, ['smith']);
});

test('a share limit: Lucky tasks are capped by the tasks that roll them', () => {
  // every finished task gives 0.25 of a Lucky slot; a Lucky task uses one slot and pays double. Tasks take an hour
  // and pay 100 XP (200 Lucky). Need 1,000 XP. With n normal and l Lucky tasks: l <= 0.25 (n + l), so l = n / 3;
  // XP = 100 n + 200 n / 3 = 1,000 gives n = 6, l = 2: 8 hours (10 without Lucky, 5 if every task were Lucky)
  const r = solveEconomy({
    resources: { slot: closed, xp: closed },
    columns: [
      { id: 'task', hours: 1, makes: { xp: 100, slot: 0.25 } },
      { id: 'task:lucky', hours: 1, makes: { xp: 200, slot: 0.25 }, uses: { slot: 1 } },
    ],
    needs: [{ id: 'cape', terms: [['xp', 1]], atLeast: 1000 }],
  });
  near(r.hours, 8);
  near(r.x.get('task:lucky'), 2);
});

test('a covered need that nothing in the model can make is a fault in the model, not a zero', () => {
  assert.throws(() => solveEconomy({
    resources: { 'xp:fish': closed },
    columns: [{ id: 'mine', hours: 1, makes: {} }],
    needs: [{ id: 'cape', terms: [['xp:fish', 1]], atLeast: 10 }],
  }), /cape/);
});

test('names that are not declared are refused', () => {
  assert.throws(() => solveEconomy({
    resources: {},
    columns: [{ id: 'mine', hours: 1, makes: { ore: 1 } }],
    needs: [],
  }), /ore/);
  assert.throws(() => solveEconomy({
    resources: { ore: closed },
    columns: [{ id: 'mine', hours: 1, makes: { ore: 1 } }],
    needs: [{ id: 'n', terms: [['gold', 1]], atLeast: 1 }],
  }), /gold/);
});

test('the floor is the proven bound, and the report says which needs hold it up', () => {
  const r = solveEconomy({
    resources: { a: closed, b: closed },
    columns: [{ id: 'x', hours: 1, makes: { a: 1 } }, { id: 'y', hours: 1, makes: { b: 2 } }],
    needs: [{ id: 'A', terms: [['a', 1]], atLeast: 3 }, { id: 'B', terms: [['b', 1]], atLeast: 8 }],
  });
  near(r.hours, 7);
  near(r.price.get('A'), 3); // hours this need holds up: its price times its amount
  near(r.price.get('B'), 4);
  assert.equal(r.status, 'optimal');
});

test('row prices of one solve prove a floor for other amounts without solving again, never above the true floor', () => {
  const model = amount => ({
    resources: { 'roll:slime': closed, 'xp:slay': closed, 'xp:mine': closed },
    columns: [{ id: 'kill:slime', hours: 1 / 600, makes: { 'roll:slime': 1, 'xp:slay': 40 } }, { id: 'mine/ore', hours: 1, makes: { 'xp:mine': 1000 } }],
    needs: [
      { id: 'gem', terms: [['roll:slime', 1 / 500]], atLeast: amount.gem },
      { id: 'slay', terms: [['xp:slay', 1]], atLeast: amount.slay },
      { id: 'pick', terms: [['xp:mine', 1], ['xp:slay', 1]], atLeast: amount.pick },
    ],
  });
  const first = solveEconomy(model({ gem: 1, slay: 100000, pick: 100000 })); // 2,500 kills hold everything
  near(first.hours, 2500 / 600);
  // twice the Slay XP: the same prices are still the best ones
  const more = model({ gem: 1, slay: 200000, pick: 100000 });
  const priced = solveEconomy(more, { prices: first.rowPrices });
  assert.equal(priced.status, 'priced');
  near(priced.hours, 5000 / 600);
  // a gem that takes 10 times the rolls: the old prices put nothing on it, so they prove less than the true floor
  const unlucky = model({ gem: 10, slay: 100000, pick: 100000 });
  near(solveEconomy(unlucky, { prices: first.rowPrices }).hours, 2500 / 600);
  near(solveEconomy(unlucky).hours, 5000 / 600);
});

test('what a thing made or used is worth, in hours of the floor: a column in the answer is worth its time, and none is worth more', () => {
  // ore is mined in time, bars are smelted from ore at once: bar XP needs ore, ore XP comes with the mining
  const model = {
    resources: { 'xp:mine': closed, 'xp:smith': closed, ore: closed, 'roll:gem': closed },
    columns: [{ id: 'mine', hours: 1, makes: { 'xp:mine': 1000, ore: 100, 'roll:gem': 100 } }, { id: 'slow', hours: 1, makes: { 'xp:mine': 400, ore: 50 } },
      { id: 'smelt', hours: 0, uses: { ore: 1 }, makes: { 'xp:smith': 5 } }],
    needs: [{ id: 'cape', terms: [['xp:mine', 1]], atLeast: 50000 }, { id: 'smith', terms: [['xp:smith', 1]], atLeast: 50000 }, { id: 'gem', terms: [['roll:gem', 0.001], ['xp:mine', 0]], atLeast: 1 }],
  };
  const r = solveEconomy(model), w = worth(model, r.rowPrices);
  // 50,000 Smith XP is 10,000 ore: 100 h of mining, which also covers the Mine XP and the gem
  near(r.hours, 100);
  near(w({ makes: { ore: 100 } }), 1); // an hour's ore is worth the hour
  near(w({ makes: { 'xp:mine': 1e6, 'roll:gem': 1e6 } }), 0); // what is there in plenty is worth nothing more
  near(w({ uses: { ore: 100 } }), -1);
  near(w({ makes: { 'xp:smith': 500 } }), 1);
  for (const c of model.columns) assert.ok(w(c) <= c.hours + 1e-9, c.id + ' is worth ' + w(c) + ' h, more than its ' + c.hours + ' h');
  for (const id of ['mine', 'smelt']) near(w(model.columns.find(c => c.id === id)), model.columns.find(c => c.id === id).hours);
  assert.throws(() => w({ makes: { gold: 1 } }), /economy: resource gold is not declared/);
});

test('rows that seldom hold anything up (a resource with `lazy`) are left out of a solve that carries the set of those found to, and brought in when an answer breaks them: the same answer from fewer rows', () => {
  // 100 XP at 10 an hour with a pass each time, or at 5 an hour; a pass of kind a takes half an hour to get, of
  // kind b a thousand are at hand: fast with bought passes, 15 hours, and only the passes of kind a hold it up
  const model = { resources: { xp: { closed: true }, 'pass:a': { closed: true, lazy: true }, 'pass:b': { closed: true, lazy: true, free: 1000 } },
    columns: [{ id: 'fast', hours: 1, makes: { xp: 10 }, uses: { 'pass:a': 1 } }, { id: 'slow', hours: 2, makes: { xp: 10 }, uses: { 'pass:b': 1 } }, { id: 'buy', hours: 0.5, makes: { 'pass:a': 1 } }],
    needs: [{ id: 'n', terms: [['xp', 1]], atLeast: 100 }] };
  const full = solveEconomy(model);
  near(full.hours, 15);
  assert.equal(full.rows, 3);
  const active = new Set(), first = solveEconomy(model, { active });
  near(first.hours, 15);
  assert.deepEqual([...active], ['pass:a']); // (without its row the fast way would be free of passes: 10 hours)
  assert.deepEqual([first.rows, first.solves], [2, 2]);
  near(first.x.get('buy'), 10);
  // the set carried on: one solve; and the prices of the smaller programme prove the floor of the whole one
  assert.equal(solveEconomy(model, { active }).solves, 1);
  near(solveEconomy(model, { prices: first.rowPrices }).hours, 15);
  // a round begins from the answer of the round before, whether the caller keeps answers (`warm`) or not; a solve
  // in one round with no answer kept begins from nothing
  assert.deepEqual([first.warmed, full.warmed, solveEconomy(model, { active }).warmed], [true, false, false]);
});

test('a solve can begin from the answer of a solve before (`warm`, kept by the caller): by the names of its columns and rows, so a programme with other columns or rows begins from what the two share', () => {
  const model = (rate, more = {}) => ({ resources: { xp: { closed: true }, 'pass:a': { closed: true }, ore: { closed: true }, ...more.resources },
    columns: [{ id: 'fast', hours: 1, makes: { xp: rate }, uses: { 'pass:a': 1 } }, { id: 'slow', hours: 2, makes: { xp: 10 } }, { id: 'buy', hours: 0.5, makes: { 'pass:a': 1 } }, ...(more.columns || [])],
    needs: [{ id: 'n', terms: [['xp', 1]], atLeast: 100 }, ...(more.needs || [])] });
  const warm = {}, first = solveEconomy(model(10), { warm });
  near(first.hours, 15);
  assert.ok(first.pivots > 0 && first.warmed === false && warm.basis.length === first.rows);
  // the same programme again: no pivot
  const again = solveEconomy(model(10), { warm });
  near(again.hours, 15);
  assert.deepEqual([again.pivots, again.warmed], [0, true]);
  // a rate changed (20 XP an hour: 5 hours and 5 passes, 7.5): the same columns carry it
  const faster = solveEconomy(model(20), { warm });
  near(faster.hours, 7.5);
  assert.deepEqual([faster.pivots, faster.warmed], [0, true]);
  // a column and a need more (ore, mined at 4 an hour, 8 wanted): begun from what is shared, the new row on its own stand-in; the same answer as from nothing
  const more = { resources: {}, columns: [{ id: 'mine', hours: 1, makes: { ore: 4 } }], needs: [{ id: 'o', terms: [['ore', 1]], atLeast: 8 }] };
  const grown = solveEconomy(model(20, more), { warm });
  near(grown.hours, 9.5);
  near(grown.hours, solveEconomy(model(20, more)).hours);
  // (the row that came in is the one that stands on its unit column, not a row the answer before left without a slack)
  assert.deepEqual([grown.warmed, grown.pivots <= 2], [true, true]);
  // and back to fewer rows and columns
  near(solveEconomy(model(10), { warm }).hours, 15);
});

test('a resource whose balance is exact (`exact`) is made as much as it is used and no more: what its maker makes beside it cannot be had without its user', () => {
  // a ticket is printed for nothing and gives a point; a ride takes a ticket and an hour. 5 points: with tickets
  // merely "not used more than made", 5 tickets are printed and none ridden (0 h); an exact balance asks 5 rides
  const economy = exact => ({
    resources: { ticket: { closed: true, ...(exact ? { exact: true } : {}) }, point: closed },
    columns: [{ id: 'print', hours: 0, makes: { ticket: 1, point: 1 } }, { id: 'ride', hours: 1, uses: { ticket: 1 } }],
    needs: [{ id: 'prize', terms: [['point', 1]], atLeast: 5 }],
  });
  near(solveEconomy(economy(false)).hours, 0);
  const r = solveEconomy(economy(true));
  near(r.hours, 5);
  near(r.x.get('ride'), 5);
});

test('answers of the same hours (`tie`): the one worth most by the worth given, at the same hours; a row left out that it breaks comes in', () => {
  // 10 ore at an hour each, three ways: with 1 Cook XP, with 1 Barter XP, or with 3 Barter XP and a token (of which
  // only 4 are free, on a row left out at first). An hour less is never traded for worth: the fourth way makes 100
  // Barter XP an ore and takes two hours.
  const model = {
    resources: { ore: closed, 'xp:cook': closed, 'xp:barter': closed, token: { closed: true, free: 4, lazy: true } },
    columns: [
      { id: 'a', hours: 1, makes: { ore: 1, 'xp:cook': 1 } },
      { id: 'b', hours: 1, makes: { ore: 1, 'xp:barter': 1 } },
      { id: 'c', hours: 1, makes: { ore: 1, 'xp:barter': 3 }, uses: { token: 1 } },
      { id: 'slow', hours: 2, makes: { ore: 1, 'xp:barter': 100 } },
    ],
    needs: [{ id: 'ore', terms: [['ore', 1]], atLeast: 10 }],
  };
  const by = prices => c => Object.entries(c.makes || {}).reduce((t, [res, n]) => t + n * (prices[res] || 0), 0);
  const plain = solveEconomy(model, { active: new Set() });
  near(plain.hours, 10);
  assert.equal(plain.tied, undefined);
  const cook = solveEconomy(model, { active: new Set(), tie: by({ 'xp:cook': 0.2, 'xp:barter': 0.01 }) });
  near(cook.hours, 10); assert.equal(cook.tied, true);
  near(cook.x.get('a'), 10); assert.ok(!((cook.x.get('slow') || 0) > 1e-6));
  const barter = solveEconomy(model, { active: new Set(), tie: by({ 'xp:cook': 0.01, 'xp:barter': 0.1 }) });
  near(barter.hours, 10); assert.equal(barter.tied, true);
  near(barter.x.get('c'), 4); near(barter.x.get('b'), 6);
  // (the hours are held to a part in 1e9: no more of the slow way than that buys)
  assert.ok(!((barter.x.get('slow') || 0) > 1e-6) && !((barter.x.get('a') || 0) > 1e-6));
  // (a worth of nothing: any of the cheapest, still 10 hours)
  near(solveEconomy(model, { active: new Set(), tie: () => 0 }).hours, 10);
});
