// The first weapon as a goal (src/solver/policy/gear.js): which weapon to make when the account beats no mob it can
// be sent to, what its inputs are worth until it is worn, and the policy that makes and wears it and turns the slay
// lane on when a slay task can be lived through. Hand-made parts, then the real game (skips where files are missing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { weaponGoal, goalBonus, geared } from '../src/solver/policy/gear.js';
import { taskValue } from '../src/solver/policy/value.js';
import { currentRates } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);

test('what a goal\'s inputs are worth: each of the items still missing, the actions that make them and the raws those take, no more than are missing', () => {
  const activities = new Map([['smith/copper_bar', { skill: 'smith', id: 'copper_bar', input: 'copper_ore' }], ['mine/copper_ore', { skill: 'mine', id: 'copper_ore' }]]);
  const goal = { item: 'copper_dagger', uses: [{ itemId: 'copper_bar', qty: 10 }] };
  // 4 bars and 3 ore held: 6 bars to make, 3 ore to mine; the goal is worth 600 hours, 60 a bar
  const held = new Map([['copper_bar', 4], ['copper_ore', 3]]);
  assert.deepEqual(goalBonus(goal, 600, { activities, held: id => held.get(id) || 0 }), [
    { resource: 'action:smith/copper_bar', perUnit: 60, upTo: 6 }, { resource: 'gathered:copper_ore', perUnit: 60, upTo: 3 }]);
  // everything held: nothing more is worth anything toward it
  assert.deepEqual(goalBonus(goal, 600, { activities, held: () => 10 }), []);
});

test('a task\'s worth adds what it makes toward a goal, up to what the goal still asks', () => {
  const plan = { worth: () => 0, goals: [{ resource: 'gathered:copper_ore', perUnit: 60, upTo: 3 }],
    rates: { bag: 100, walk: { pixelsPerSecond: 10 }, activity: { 'mine/copper_ore': { seconds: 5, yield: 1, double: 0, input: null } } },
    model: { columns: [{ id: 'do:mine/copper_ore', hours: 5 / 3600, makes: { 'gathered:copper_ore': 1 } }] } };
  const sim = { d: { nodesData: [{ id: 'mine', type: 'skill', nearestBankDistance: 0 }], getPathDistance: () => 0 }, place: 'mine', items: new Map() };
  const v = taskValue(plan, sim, { kind: 'skilling', activity: 'mine/copper_ore', node: 'mine', quantity: 40, lucky: false });
  near(v.hours, 3 * 60);
  near(v.bonus, 180);
});

test('the geared policy makes and wears the goal\'s weapon as soon as its inputs are held, turns the slay lane on while a slay task can be lived through, and then lets the policy under it choose', () => {
  const log = [], sim = { loadout: 'melee_1', items: new Map([['copper_bar', 9]]), queue: { lane: 'skills', setLane(l) { this.lane = l; log.push('lane ' + l); } },
    craft(id) { log.push('craft ' + id); this.items.set('copper_bar', this.items.get('copper_bar') - 10); this.items.set(id, 1); }, equip(l, id) { log.push('equip ' + l + ' ' + id); } };
  let goal = { item: 'copper_dagger', uses: [{ itemId: 'copper_bar', qty: 10 }] }, plan = { rates: { mobs: {}, hp: 20, slaySize: { min: 5, max: 10 } } };
  const policy = geared({ choose() { log.push('choose'); } }, { goalOf: () => goal, planOf: () => plan });
  policy.choose(sim);
  assert.deepEqual(log, ['choose']); // 9 bars: not yet
  sim.items.set('copper_bar', 10);
  policy.choose(sim);
  assert.deepEqual(log.slice(1), ['craft copper_dagger', 'equip melee_1 copper_dagger', 'choose']);
  assert.equal(policy.made, 1);
  // the slay lane goes on when any task it can roll would be lived through: the largest task (10 kills) of the mob that
  // costs the most HP (4 a kill), and a quarter more; with less HP at hand it is back on skills
  goal = null; plan = { rates: { mobs: { slime: { seconds: 30, taken: 4 }, bat: { seconds: 9, taken: 1 } }, hp: 50, slaySize: { min: 5, max: 10 } } };
  policy.choose(sim);
  assert.equal(sim.queue.lane, 'slay');
  plan = { rates: { mobs: { slime: { seconds: 30, taken: 4 }, bat: { seconds: 9, taken: 1 } }, hp: 49, slaySize: { min: 5, max: 10 } } };
  policy.choose(sim);
  assert.equal(sim.queue.lane, 'skills');
});

test('real game: a new account beats no mob, and its goal is a weapon it can make now that beats the mobs it can be sent to; an armed account has no such goal', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const worn = JSON.stringify(sim.d.equipmentLoadouts), goal = weaponGoal(g, data, sim, currentRates(g, data, sim));
  assert.equal(sim.d.itemsData[goal.item].slot, 'mainhand');
  assert.deepEqual(goal.uses, [{ itemId: 'copper_bar', qty: 10 }]);
  assert.deepEqual(goal.beats.sort(), ['feeble_acid_slime', 'feeble_frost_slime', 'feeble_rage_slime']);
  assert.equal(JSON.stringify(sim.d.equipmentLoadouts), worn); // the account wears what it wore
  sim.items.set(goal.item, 1); sim.equip(sim.loadout, goal.item);
  assert.equal(weaponGoal(g, data, sim, currentRates(g, data, sim)), null);
});
