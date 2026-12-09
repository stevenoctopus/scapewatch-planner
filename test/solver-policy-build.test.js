// A chain built by payback (src/solver/policy/build.js): at each state the step that saves the most hours of the
// plan for every hour it takes comes next. Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chainBuild } from '../src/solver/policy/build.js';
import { chainPlan, stepCost } from '../src/solver/policy/chain.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1', chest = 'chest_d1/enchanted_lantern_d1';

test('real game: a chain built by payback: the steps given first, then at each state the entry that saves the most hours for each hour it takes, until none returns its hours', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), dagger = { craft: 'copper_dagger' };
  const before = JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]);
  const built = chainBuild(g, data, sim, { first: [dagger], only: [lantern, chest] });
  // the dagger as told, then the two lanterns: the Rage Slime's first (13 hours of kills against 40 of scrolls for about the same saving)
  assert.deepEqual(built.steps.map(s => s.step), [dagger, lantern, chest]);
  for (const s of built.steps.slice(1)) { assert.ok(s.saved > 500 && s.hours > 5 && s.ratio >= 1, JSON.stringify(s)); near(s.ratio, s.saved / s.hours); }
  assert.ok(built.steps[1].ratio > built.steps[2].ratio);
  // it is the chain of those steps, and far under the chain of the dagger alone
  const same = chainPlan(g, data, sim, built.steps.map(s => s.step));
  near(built.hours, same.hours); near(built.rest, same.rest);
  assert.ok(built.hours < chainPlan(g, data, sim, [dagger]).hours - 1000);
  assert.equal(JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
  // `most` ends the chain, and so does `least`: asked for a return no step has, the chain stops at the dagger
  assert.deepEqual(chainBuild(g, data, sim, { first: [dagger], only: [lantern, chest], most: 2 }).steps.map(s => s.step), [dagger, lantern]);
  assert.equal(chainBuild(g, data, sim, { first: [dagger], only: [lantern], least: 1e6 }).steps.length, 1);
});

test('real game: an entry behind a gate comes with its gate: a quest reward after rungs up to the levels its quest asks, at the levels that open the skill\'s activities', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), reward = 'quest_unlocks/enchanted_instrument_q1'; // quest mastery_bard_discover: Bard 80 and Discover 80
  const built = chainBuild(g, data, sim, { only: [reward], least: 0 });
  const rungs = skill => [10, 20, 30, 40, 50, 60, 70, 80].map(level => ({ skill, level }));
  // (a rung of Discover that the XP of the Bard rungs has passed by its turn is left out)
  const taken = built.steps.map(s => JSON.stringify(s.step)), all = [...rungs('bard'), ...rungs('discover'), reward].map(s => JSON.stringify(s));
  assert.deepEqual(taken, all.filter(s => taken.includes(s)));
  assert.deepEqual(taken.slice(0, 8), rungs('bard').map(s => JSON.stringify(s)));
  assert.ok(taken.includes(JSON.stringify({ skill: 'discover', level: 80 })) && taken.at(-1) === JSON.stringify(reward), taken.join(' '));
  // the rungs are marked as the reward's gate; the reward carries what it saves against the hours of all of them
  for (const s of built.steps.slice(0, -1)) assert.equal(s.gate, reward);
  const last = built.steps.at(-1), hours = built.steps.reduce((t, s) => t + s.hours, 0);
  assert.ok(last.saved > 0 && last.hours < 0.01, JSON.stringify(last));
  near(last.ratio, last.saved / hours);
  // rung by rung, each at the rates of what the rungs before it opened: far under the same levels on the first activities alone
  assert.ok(hours < 0.5 * stepCost(g, data, sim, reward).hours, hours + ' against ' + stepCost(g, data, sim, reward).hours);
  // by return it has to wait: its gate takes more hours than the reward saves today
  assert.deepEqual(chainBuild(g, data, sim, { only: [reward] }).steps, []);
});
