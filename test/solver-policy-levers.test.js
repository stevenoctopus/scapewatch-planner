// The Slay pool's levers in the policy (src/solver/policy/levers.js): a mob's weight and the size of its tasks are
// moved, one position at a time, while a fresh slay task is worth more per hour for it and the credits are held.
// Hand-made plan, map and queue (test/solver/handPlan.js): a slime the account beats and a rat it does not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { slayRate, tuneSlay, skillRate, tuneSkills, levered } from '../src/solver/policy/levers.js';
import { near, plan as skilling, fighting, queued, at } from './solver/handPlan.js';

const slime = { taskId: 'feeble_slime', isSlay: true, slayRequired: 1, mobs: [{ mobType: 'slime' }] };
const rat = { taskId: 'feeble_rat', isSlay: true, slayRequired: 1, mobs: [{ mobType: 'rat' }] };
const plan = (over = {}) => {
  const p = fighting(over);
  p.rates.fights = { feeble_slime: p.rates.fights.slime, feeble_rat: p.rates.fights.rat };
  for (const c of p.model.columns) c.id = c.id.replace(/:(slime|rat)$/, ':feeble_$1');
  return p;
};
const account = own => queued([{ options: [at('mine'), at('mine')], picked: 0 }], { encounters: [slime, rat], own: { slay: own } });
const set = sim => Object.fromEntries(Object.entries(sim.levers.activities.slay || {}).filter(([, l]) => l.weight || l.quantity).map(([id, l]) => [id, [l.weight, l.quantity]]));

test('what a fresh slay task is worth an hour: each mob by its chance, a task that has no value counting nothing', () => {
  // the slime's task of 4 kills: 0.368 h in 226 s from the bank; the rat is not beaten; half the tasks are each mob's
  near(slayRate(plan(), account(0), { from: 'home_bank' }), 0.5 * 0.368 / (226 / 3600));
  assert.equal(slayRate(plan({ hp: 19 }), account(0), { from: 'home_bank' }), 0); // a task of 4 kills asks 20 HP
});

test('the levers of the Slay pool go where a credit lifts a fresh task\'s worth most: the weight of the mob worth most up, of the one worth nothing down', () => {
  // 10 credits: the slime's weight one up (5), then the rat's one down (5): the slime's share goes from 1/2 to 12.5/20.5
  const sim = account(10), moves = tuneSlay(plan(), sim, { from: 'home_bank' });
  assert.deepEqual(set(sim), { feeble_slime: [1, 0], feeble_rat: [-1, 0] });
  assert.deepEqual(moves.map(m => [m.id, m.lever, m.to]), [['feeble_slime', 'weight', 1], ['feeble_rat', 'weight', -1]]);
  assert.equal(sim.skillCredits.own.slay, 0);
  near(slayRate(plan(), sim, { from: 'home_bank' }), 12.5 / 20.5 * 0.368 / (226 / 3600));
  // nothing more to do without credits, and nothing at all for an account that beats no mob
  assert.deepEqual(tuneSlay(plan(), sim, { from: 'home_bank' }), []);
  const weak = account(10), none = plan(); none.rates.fights.feeble_slime = { ...none.rates.fights.feeble_slime, killed: 0.2 };
  assert.deepEqual(tuneSlay(none, weak, { from: 'home_bank' }), []);
  assert.equal(weak.skillCredits.own.slay, 10);
});

test('the size lever of a mob goes down when its tasks are too long to live through, and back when they are not', () => {
  // 19 HP at hand: 4 kills ask 20, 3 kills ask 15. The first credits make the tasks one kill shorter
  const sim = account(5);
  tuneSlay(plan({ hp: 19 }), sim, { from: 'home_bank' });
  assert.deepEqual(set(sim), { feeble_slime: [0, -1] });
  // with the HP back, shorter tasks are still worth more an hour here (the walk is short, a task's end is worth 0.2 h): it stays;
  // a plan where the end of a task is worth nothing and the walk is long brings the size back for its credits, which go to the weight
  tuneSlay(plan(), sim, { from: 'home_bank' });
  assert.deepEqual(set(sim), { feeble_slime: [0, -1] });
  const p = plan(), worth = p.worth; p.worth = ({ makes = {}, uses = {} }) => worth({ makes: { ...makes, 'task:slay': 0 }, uses });
  tuneSlay(p, sim, { from: 'home_bank' });
  assert.deepEqual(set(sim), { feeble_slime: [1, 0] });
});

test('what a fresh skilling task is worth an hour, and the skilling levers: a skill\'s share from the shared pool, an activity\'s size from the skill\'s own', () => {
  const start = (shared, own) => queued([{ options: [at('mine'), at('mine')], picked: 0 }], { shared, own });
  // from the bank: fishing 10 at the pond is worth 7.2 an hour, at the mine 1.8, cooking 10 with no crab at hand 1.33; a
  // fresh task is fishing half the time (each place a quarter) and cooking the other half
  near(skillRate(skilling(), start(0, {}), { from: 'home_bank' }), 0.25 * 7.2 + 0.25 * 1.8 + 0.5 * 0.2 / (540 / 3600));
  // 25 shared credits: Fish one up (its share from 1/2 to 12.5/22.5). 5 credits of each skill's own: tasks one longer,
  // which lose less of their time to the walk and the bank trips
  const sim = start(25, { fish: 5, cook: 5 }), moves = tuneSkills(skilling(), sim, { from: 'home_bank' });
  assert.deepEqual(Object.entries(sim.levers.skills).filter(([, at]) => at), [['fish', 1]]);
  assert.deepEqual([sim.levers.activities.fish.raw_crab, sim.levers.activities.cook.crab], [{ weight: 0, quantity: 1 }, { weight: 0, quantity: 1 }]);
  assert.deepEqual(sim.skillCredits, { shared: 0, own: { fish: 0, cook: 0 } });
  assert.deepEqual(moves[0], { lever: 'skill', skill: 'fish', id: undefined, to: 1, cost: 25 });
  near(skillRate(skilling(), sim, { from: 'home_bank' }), 12.5 / 22.5 * (0.5 * 7.2 + 0.5 * 0.32 / (610 / 3600)) + 10 / 22.5 * 0.21 / (544 / 3600));
  // no credits: no move
  const poor = start(0, {});
  assert.deepEqual(tuneSkills(skilling(), poor, { from: 'home_bank' }), []);
});

test('the policy with levers tunes the Slay pool before the policy under it chooses, and counts its moves', () => {
  const log = [], sim = account(10), policy = levered({ choose() { log.push(JSON.stringify(set(sim))); } }, { planOf: () => plan() });
  policy.choose(sim);
  assert.deepEqual(log, ['{"feeble_slime":[1,0],"feeble_rat":[-1,0]}']);
  assert.equal(policy.moves, 2);
  policy.choose(sim);
  assert.equal(policy.moves, 2);
});

// the real game (skips where its files are missing)
const { game, logData, logMissing } = await import('./solver/game.js');
const skip = logMissing() || false;

test('real game: the route policy of an armed, fed new account spends the Slay pool\'s credits, the Rage Slime\'s weight going up; without the option no lever moves', { skip }, async () => {
  const { gameSim } = await import('../src/solver/sim/game.js');
  const { routePolicy } = await import('../src/solver/policy/route.js');
  const g = game(), data = logData(), only = ['feeble/feeble_rage_slime/enchanted_lantern_t1'];
  const start = () => { const sim = gameSim(g, data, { seed: 3 }); sim.items.set('copper_bar', 10); sim.items.set('shrimp', 300); sim.queue.fill(); return sim; };
  const plain = start(), none = routePolicy(g, data, { only });
  none.choose(plain); none.choose(plain);
  assert.deepEqual([none.moves, plain.skillCredits.own.slay], [0, g.G.STARTING_INDIVIDUAL_SKILL_CREDITS]);
  const sim = start(), policy = routePolicy(g, data, { only, levers: true });
  policy.choose(sim); policy.choose(sim);
  assert.ok(policy.moves > 0 && sim.skillCredits.own.slay < 5);
  assert.ok(sim.levers.activities.slay.feeble_rage_slime.weight >= 1);
});
