// A chain built by payback (src/solver/policy/build.js): at each state the step that saves the most hours of the
// plan for every hour it takes comes next. Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chainBuild, gatesOf } from '../src/solver/policy/build.js';
import { strengthFor } from '../src/solver/policy/strength.js';
import { chainPlan, stepCost } from '../src/solver/policy/chain.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1', chest = 'chest_d1/enchanted_lantern_d1';

test('real game: a chain built step by step: the steps given first, then at each state the candidate that brings the chain\'s own hours down the most for each hour it takes', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), dagger = { craft: 'copper_dagger' };
  const before = JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]);
  const built = chainBuild(g, data, sim, { first: [dagger], only: [lantern, chest], skills: [] });
  // the dagger as told, then the two lanterns: the Rage Slime's first (13 hours of kills against 40 of scrolls for about the same gain)
  assert.deepEqual(built.steps.map(s => s.step), [dagger, lantern, chest]);
  for (const s of built.steps.slice(1)) { assert.ok(s.gain > 500 && s.hours > 5, JSON.stringify(s)); near(s.rate, s.gain / s.hours); }
  assert.ok(built.steps[1].rate > built.steps[2].rate);
  // a gain is the fall of the chain's hours: together they are what the chain is under the chain of the dagger alone
  const same = chainPlan(g, data, sim, built.steps.map(s => s.step)), alone = chainPlan(g, data, sim, [dagger]);
  near(built.hours, same.hours); near(built.rest, same.rest);
  near(built.steps[1].gain + built.steps[2].gain, alone.hours - built.hours);
  assert.equal(JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
  // `most` ends the chain, and so does `least`: asked for a gain an hour no step has, the chain stops at the dagger
  assert.deepEqual(chainBuild(g, data, sim, { first: [dagger], only: [lantern, chest], skills: [], most: 2 }).steps.map(s => s.step), [dagger, lantern]);
  assert.equal(chainBuild(g, data, sim, { first: [dagger], only: [lantern], skills: [], least: 1e6 }).steps.length, 1);
});

test('real game: levels are candidates too: the next rung of a skill, at the level that opens its next activity', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const built = chainBuild(g, data, sim, { only: [], skills: ['fish'], most: 2 });
  assert.deepEqual(built.steps.map(s => s.step), [{ skill: 'fish', level: 10 }, { skill: 'fish', level: 20 }]);
  for (const s of built.steps) assert.ok(s.gain > 50 && s.rate > 10, JSON.stringify(s));
  near(built.steps[0].gain + built.steps[1].gain, chainPlan(g, data, sim, []).hours - built.hours);
});

test('real game: an entry behind a gate comes with its gate: a quest reward after rungs up to the levels its quest asks, at the levels that open the skill\'s activities', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), reward = 'quest_unlocks/enchanted_instrument_q1'; // quest mastery_bard_discover: Bard 80 and Discover 80
  const built = chainBuild(g, data, sim, { only: [reward], skills: [] });
  const rungs = skill => [10, 20, 30, 40, 50, 60, 70, 80].map(level => ({ skill, level }));
  // (a rung of Discover that the XP of the Bard rungs has passed by its turn is left out)
  const taken = built.steps.map(s => JSON.stringify(s.step)), all = [...rungs('bard'), ...rungs('discover'), reward].map(s => JSON.stringify(s));
  assert.deepEqual(taken, all.filter(s => taken.includes(s)));
  assert.deepEqual(taken.slice(0, 8), rungs('bard').map(s => JSON.stringify(s)));
  assert.ok(taken.includes(JSON.stringify({ skill: 'discover', level: 80 })) && taken.at(-1) === JSON.stringify(reward), taken.join(' '));
  // the rungs are marked as the reward's gate; the reward carries the gain of the whole and its rate against the hours of all of them
  for (const s of built.steps.slice(0, -1)) assert.equal(s.gate, reward);
  const last = built.steps.at(-1), hours = built.steps.reduce((t, s) => t + s.hours, 0);
  assert.ok(last.gain > 1000 && last.hours < 0.01, JSON.stringify(last));
  near(last.rate, last.gain / hours);
  near(last.gain, chainPlan(g, data, sim, []).hours - built.hours);
  // rung by rung, each at the rates of what the rungs before it opened: far under the same levels on the first activities alone
  assert.ok(hours < 0.5 * stepCost(g, data, sim, reward).hours, hours + ' against ' + stepCost(g, data, sim, reward).hours);
  // asked for more hours gained an hour than it brings, it is not taken
  assert.deepEqual(chainBuild(g, data, sim, { only: [reward], skills: [], least: 100 }).steps, []);
});

test('real game: the gate of a mob\'s drop is the strength to beat the mob: the levels strength.js finds, as rungs, and the Slay level the mob asks', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), trowel = 'feeble/feeble_mushroom/enchanted_trowel_t1';
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const need = strengthFor(g, data, sim, 'feeble_mushroom'), steps = gatesOf(g, data, sim, trowel);
  // every level strength.js asks is the last rung of its skill, with the tenths below it first
  for (const s of need.steps) {
    const mine = steps.filter(x => x.skill === s.skill).map(x => x.level);
    assert.equal(mine.at(-1), s.level, s.skill + ' ' + mine.join(','));
    assert.deepEqual(mine.slice(0, -1), [10, 20, 30, 40, 50, 60, 70, 80, 90].filter(l => l > sim.account.skills[s.skill].level && l < s.level));
  }
  assert.ok(steps.some(s => s.skill === 'slay' && s.level === 9) && steps.length >= need.steps.length, JSON.stringify(steps));
  // a mob the account beats has no gate, nor has an entry that is no mob's drop and no quest's reward
  assert.deepEqual(gatesOf(g, data, sim, lantern), []);
  assert.deepEqual(gatesOf(g, data, sim, chest), []);
});
