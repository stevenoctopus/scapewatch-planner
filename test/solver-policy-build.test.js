// A chain built by payback (src/solver/policy/build.js): at each state the step that saves the most hours of the
// plan for every hour it takes comes next. Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chainBuild } from '../src/solver/policy/build.js';
import { chainPlan } from '../src/solver/policy/chain.js';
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
