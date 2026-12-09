// The search over orders of steps (src/solver/policy/search.js): an order is improved by moving one step at a time
// while its hours fall. Hand-made hours here; the real game's are order.js orderPlan's.
import test from 'node:test';
import assert from 'node:assert/strict';
import { improveOrder, orderSearch } from '../src/solver/policy/search.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

// jobs that each take `cost` hours at full speed and make everything after them faster by `gain`; `rest` hours of
// other work come last. The best order is by gain / cost, the highest first (when the gains are small).
const jobs = { a: { cost: 10, gain: 0.02 }, b: { cost: 40, gain: 0.3 }, c: { cost: 5, gain: 0.2 }, d: { cost: 100, gain: 0.05 }, e: { cost: 1, gain: 0.01 } };
const hoursOf = (rest, after = {}) => order => {
  let speed = 1, hours = 0;
  const done = new Set();
  for (const id of order) {
    if ((after[id] || []).some(x => !done.has(x))) return Infinity; // a step that needs another before it
    hours += jobs[id].cost / speed; speed *= 1 + jobs[id].gain; done.add(id);
  }
  return hours + rest / speed;
};
const permutations = list => (list.length <= 1 ? [list] : list.flatMap((x, i) => permutations([...list.slice(0, i), ...list.slice(i + 1)]).map(p => [x, ...p])));
const best = (of, ids) => permutations(ids).map(o => ({ order: o, hours: of(o) })).sort((x, y) => x.hours - y.hours)[0];

test('an order is improved by moving steps while its hours fall, to the best order there is', () => {
  const of = hoursOf(1000), ids = Object.keys(jobs), start = ['a', 'd', 'e', 'b', 'c'];
  const r = improveOrder(start, of);
  const top = best(of, ids);
  assert.deepEqual(r.order, top.order);
  assert.equal(r.hours, top.hours);
  assert.ok(r.hours < of(start));
  assert.deepEqual(start, ['a', 'd', 'e', 'b', 'c']); // the order given is not changed
  // every order is asked for once at most, and far fewer than all 120 are
  assert.ok(r.tried > 5 && r.tried < 60, r.tried + ' orders tried');
});

test('a step that does not pay is left out of the order, and one left out is put back where it pays', () => {
  // with 30 hours of other work the 100 hour job never pays for itself; with 1,000,000 it does
  const few = improveOrder(['a', 'b', 'c', 'd', 'e'], hoursOf(30), { drop: true });
  assert.ok(!few.order.includes('d') && !few.order.includes('b'), few.order.join(' '));
  assert.deepEqual(few.left.slice().sort(), ['a', 'b', 'c', 'd', 'e'].filter(x => !few.order.includes(x)));
  const top = permutations(['a', 'b', 'c', 'd', 'e']).flatMap(p => p.map((_, i) => p.slice(0, i + 1))).map(o => hoursOf(30)(o)).reduce((x, y) => Math.min(x, y), hoursOf(30)([]));
  assert.equal(few.hours, top);
  const many = improveOrder(['c'], hoursOf(1e6), { drop: true, left: ['a', 'b', 'd', 'e'] });
  assert.deepEqual(many.order.slice().sort(), ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual(many.left, []);
});

test('an order that cannot be had is never taken: a step stays behind the step it needs', () => {
  const of = hoursOf(1000, { b: ['d'], c: ['a'] });
  const r = improveOrder(['a', 'd', 'e', 'b', 'c'], of);
  assert.ok(r.order.indexOf('d') < r.order.indexOf('b') && r.order.indexOf('a') < r.order.indexOf('c'), r.order.join(' '));
  const allowed = permutations(Object.keys(jobs)).map(o => of(o)).filter(Number.isFinite).reduce((x, y) => Math.min(x, y));
  assert.ok(r.hours <= allowed * 1.01, r.hours + ' against the best allowed ' + allowed);
  // a start that cannot be had is said so
  assert.throws(() => improveOrder(['b', 'd'], of), /cannot be had/);
});

test('the search stops at its budget of orders tried and gives the best it has', () => {
  const of = hoursOf(1000), start = ['a', 'd', 'e', 'b', 'c'];
  const r = improveOrder(start, of, { budget: 4 });
  assert.equal(r.tried, 4);
  assert.ok(r.hours <= of(start));
  assert.equal(r.done, false);
  assert.equal(improveOrder(start, of).done, true);
});

test('real game: the search puts an unarmed account\'s Copper Dagger before the lantern its kills are for', { skip: logMissing() || false }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';
  const r = orderSearch(g, data, sim, [lantern, { craft: 'copper_dagger' }]);
  assert.deepEqual(r.order, [{ craft: 'copper_dagger' }, lantern]);
  assert.equal(r.tried, 2);
  assert.equal(r.done, true);
  // a step that cannot be where it is put is an order without hours, not an error: Tin needs Smith 10 first
  const tin = orderSearch(g, data, sim, [{ skill: 'smith', level: 10 }, { skill: 'mine', level: 10 }, { craft: 'tin_dagger' }], { budget: 3 });
  assert.deepEqual(tin.order.at(-1), { craft: 'tin_dagger' });
  // an order to start from that cannot be had is said so
  assert.throws(() => orderSearch(g, data, sim, [{ craft: 'tin_dagger' }]), /cannot be had/);
});
