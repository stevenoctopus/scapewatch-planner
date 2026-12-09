// Rerolls in the policy (src/solver/policy/reroll.js): what a fresh option of a lane can be and what it is worth,
// what a reroll is expected to gain over the best task in the rows, and the policy that rerolls while a credit buys
// more than its price (seconds of play at the rate of the rows' best task). Hand-made plan, map and queue (test/solver/handPlan.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { freshOptions, rerollGain, rerolling } from '../src/solver/policy/reroll.js';
import { byWorth } from '../src/solver/policy/value.js';
import { near, plan, fighting, queued, at } from './solver/handPlan.js';

const feebleSlime = { taskId: 'feeble_slime', isSlay: true, slayRequired: 1, mobs: [{ mobType: 'slime' }] };
// the slime as the queue's master sends to it: the plan knows it by its task id
const withSlime = (over = {}) => {
  const p = fighting(over);
  p.rates.fights.feeble_slime = p.rates.fights.slime;
  for (const c of p.model.columns.filter(c => c.id.endsWith(':slime'))) p.model.columns.push({ ...c, id: c.id.replace(':slime', ':feeble_slime') });
  return p;
};
// a roll source that gives these numbers in turn
const dealt = (...numbers) => () => { if (!numbers.length) throw new Error('no more numbers'); return numbers.shift(); };

test('what a reroll is expected to gain: the best of its fresh options where it beats the best task in the rows, by the hours it is ahead over its own time', () => {
  // a fresh option is a task worth 10 an hour for an hour, or one worth 2 an hour for half an hour
  const fresh = [{ p: 0.5, rate: 10, seconds: 3600 }, { p: 0.5, rate: 2, seconds: 1800 }];
  near(rerollGain(fresh, 4, 1), 0.5 * (10 - 4) * 1); // one fresh option: half the time 6 hours ahead
  near(rerollGain(fresh, 4, 2), 0.75 * 6); // two: at least one of them three times in four
  near(rerollGain(fresh, 1, 2), 0.75 * 9 + 0.25 * (2 - 1) * 0.5); // both beat the rows: the better of the two counts
  assert.equal(rerollGain(fresh, 12, 2), 0); // nothing beats what the rows hold
  // options with no value (the chances do not add up to 1) are the worst draw
  near(rerollGain([{ p: 0.25, rate: 10, seconds: 3600 }], 4, 2), (1 - 0.75 * 0.75) * 6);
});

test('the fresh options of a lane: each task the queue can roll with its chance, valued from where the next walk starts', () => {
  const sim = queued([{ options: [at('mine'), at('mine')], picked: 0 }], { encounters: [feebleSlime] });
  // skills lane: fishing at the pond or the mine a quarter each, cooking at the mine a half; tasks of 10
  const skills = freshOptions(withSlime(), sim, 'skills', { from: 'home_bank' });
  assert.deepEqual(skills.map(o => o.p).sort(), [0.25, 0.25, 0.5]);
  const pond = skills.find(o => Math.abs(o.rate - 7.2) < 1e-9); // 0.3 h in 10 s of walk, 100 s of fishing and two bank trips of 20 s
  near(pond.seconds, 150);
  // slay lane: the master's one mob, a task of 4 kills: 0.368 h in 226 s
  const slay = freshOptions(withSlime(), sim, 'slay', { from: 'home_bank' });
  assert.equal(slay.length, 1);
  near(slay[0].p, 1); near(slay[0].seconds, 226); near(slay[0].rate, 0.368 / (226 / 3600));
  // a slay task the account would not live through is no option at all
  assert.deepEqual(freshOptions(withSlime({ hp: 19 }), sim, 'slay', { from: 'home_bank' }), []);
});

// rows of fishing at the mine: 0.18 h in 140 s from the bank, 4.63 an hour
const rows = () => [{ options: [at('mine'), at('mine')], picked: 0 }, { options: [at('mine'), at('mine', { quantity: 3 })], picked: 0 }];

test('the policy rerolls while a credit buys more than its price: the row with the least to lose, its best option kept, then chooses again', () => {
  // a skills reroll finds fishing at the pond a quarter of the time: 0.25 x (7.2 - 4.63) x 150 s = 0.0268 h, which is
  // 20.8 s of play at the rows' best rate, 4.17 s for each of its 5 credits
  const fish = dealt(0.1, 0.1, 0.5), sim = queued(rows(), { uniform: fish, credits: 7 });
  const policy = rerolling(byWorth(() => plan()), { planOf: () => plan(), price: 4 });
  policy.choose(sim);
  assert.equal(policy.rerolls, 1);
  assert.equal(sim.credits, 2); // one reroll of 5, and no credits for a second
  // the second row had the least to lose (its other task was the smaller one); the fresh task at the pond is now the pick, on top
  const top = sim.queue.rows[0];
  assert.deepEqual([top.options[top.picked].node, top.options[top.picked].quantity, top.options.length], ['pond', 10, 2]);
  assert.deepEqual(top.options.map(o => o.quantity).sort((a, b) => b - a), [10, 4]); // the row's best was kept, the task of 3 is gone
  assert.deepEqual(sim.queue.rows[1].options.map(o => o.quantity), [4, 4]);
});

test('the policy does not reroll at a higher price, without the credits, or when the rows already hold the best there is', () => {
  const dear = queued(rows(), { uniform: dealt(), credits: 100 });
  const high = rerolling(byWorth(() => plan()), { planOf: () => plan(), price: 4.5 });
  high.choose(dear);
  assert.deepEqual([high.rerolls, dear.credits], [0, 100]);
  const cheap = rerolling(byWorth(() => plan()), { planOf: () => plan(), price: 4 });
  const poor = queued(rows(), { uniform: dealt(), credits: 4 });
  cheap.choose(poor);
  assert.deepEqual([cheap.rerolls, poor.credits], [0, 4]);
  // a task at the pond of 10 in the rows: no fresh option beats it
  const best = queued([{ options: [at('pond', { quantity: 10 }), at('mine')], picked: 1 }], { uniform: dealt(), credits: 100 });
  cheap.choose(best);
  assert.deepEqual([cheap.rerolls, best.credits, best.queue.rows[0].picked], [0, 100, 0]);
});

test('the policy rerolls on the lane where a credit buys most, and goes on until nothing more is worth its price', () => {
  // the slay lane always finds the slime's task: (5.86 - 4.63) x 226 s = 0.0774 h, 60 s of play for 10 credits: more a credit than the skills lane's 20.8 s for 5
  const p = () => withSlime(), sim = queued(rows(), { uniform: dealt(0.5), credits: 30, encounters: [feebleSlime] });
  const policy = rerolling(byWorth(p), { planOf: p, price: 2 });
  policy.choose(sim);
  assert.equal(sim.queue.rows[0].options[sim.queue.rows[0].picked].kind, 'slay');
  // after it only the pond beats the slime's task (7.2 against 5.86), a quarter of the time: 0.25 x 1.34 x 150 s = 0.014 h, 8.6 s of play for 5 credits, under this price
  assert.deepEqual([policy.rerolls, sim.credits], [1, 20]);
  // at a lower price the skills lane is rerolled for the pond: first cooking comes (worth less), then the pond, and then nothing is left to gain
  const more = queued(rows(), { uniform: dealt(0.5, 0.9, 0.5, 0.1, 0.1, 0.5), credits: 30, encounters: [feebleSlime] });
  const low = rerolling(byWorth(p), { planOf: p, price: 1 });
  low.choose(more);
  const top = more.queue.rows[0];
  assert.deepEqual([low.rerolls, more.credits, top.options[top.picked].node, top.options[top.picked].quantity], [3, 10, 'pond', 10]);
  assert.equal(more.queue.rows[1].options[1].kind, 'slay'); // the slime's task is still in the rows
});

// the real game (skips where its files are missing)
const { game, logData, logMissing } = await import('./solver/game.js');
const skip = logMissing() || false;

test('real game: the route policy of an armed new account with all the food the lantern asks rerolls on the slay lane until a Rage Slime task is on top; without a price it never rerolls', { skip }, async () => {
  const { gameSim } = await import('../src/solver/sim/game.js');
  const { routePolicy } = await import('../src/solver/policy/route.js');
  const g = game(), data = logData(), only = ['feeble/feeble_rage_slime/enchanted_lantern_t1'];
  const start = () => { const sim = gameSim(g, data, { seed: 3 }); sim.items.set('copper_bar', 10); sim.items.set('shrimp', 1000); sim.queue.fill(); return sim; };
  const plain = start(), none = routePolicy(g, data, { only });
  none.choose(plain);
  assert.deepEqual([none.rerolls, plain.credits], [0, g.G.STARTING_REROLL_CREDITS]);
  const sim = start(), policy = routePolicy(g, data, { only, reroll: 5 });
  // a first choice makes the weapon; the plan of the armed account is used from the next one
  policy.choose(sim); policy.choose(sim);
  const top = sim.queue.rows[0], pick = top.options[top.picked];
  assert.deepEqual([pick.kind, pick.taskId], ['slay', 'feeble_rage_slime']);
  assert.equal(sim.credits, g.G.STARTING_REROLL_CREDITS - policy.rerolls * g.G.SLAY_REROLL_COST);
});
