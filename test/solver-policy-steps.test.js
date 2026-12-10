// The steps an order search works on (src/solver/policy/steps.js): the milestones an account can win now by what
// they return, its first weapon, and for a milestone behind a mob it does not beat yet the levels that mob asks.
// Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { stepsFor } from '../src/solver/policy/steps.js';
import { orderPlan } from '../src/solver/policy/order.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1', scope = 'task_completion_unlocks/telescope_t0', chest = 'chest_d1/enchanted_lantern_d1';
const trowel = 'feeble/feeble_mushroom/enchanted_trowel_t1', banner = 'raid_gauntlet/gauntlet_banner_t1';

test('real game: the steps of an armed new account: the milestones it can win now by return, then the levels the mushroom asks and a milestone behind them', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const r = stepsFor(g, data, sim, { only: [lantern, scope, chest, trowel, banner] });
  const entries = r.steps.filter(s => typeof s === 'string');
  // what can be won now comes first, the most hours saved an hour spent first: the Rage Slime's lantern leads
  assert.deepEqual(entries.slice(0, 3).slice().sort(), [chest, lantern, scope].sort());
  assert.equal(entries[0], lantern);
  // a Fortress banner cannot be had as the account is, and is no mob's drop: no step
  assert.ok(!entries.includes(banner));
  // the trowel is behind the mushroom, which the account does not beat: the levels it asks come before it, each skill's in rising order
  assert.equal(entries[3], trowel);
  const levels = r.steps.slice(3, r.steps.indexOf(trowel));
  assert.ok(levels.length >= 3 && levels.every(s => s.skill && s.level > sim.account.skills[s.skill].level), JSON.stringify(levels));
  assert.ok(levels.some(s => s.skill === 'slay' && s.level === 9));
  for (const skill of new Set(levels.map(s => s.skill))) { const ls = levels.filter(s => s.skill === skill).map(s => s.level); assert.deepEqual(ls, [...ls].sort((a, b) => a - b), skill); }
  // a long climb is cut into steps of a few levels, so that the kills of its later part are at the rates of its earlier part
  const gaps = levels.filter(s => s.skill !== 'slay').map((s, i, all) => s.level - Math.max(sim.account.skills[s.skill].level, ...all.slice(0, i).filter(x => x.skill === s.skill).map(x => x.level)));
  assert.ok(Math.max(...gaps) <= 5, JSON.stringify(levels));
  // no weapon to make: it has one
  assert.ok(!r.steps.some(s => s.craft));
  // the steps, in the order given, are an order that can be had
  const plan = orderPlan(g, data, sim, r.steps.map(s => [s]));
  assert.ok(plan.hours > 0 && plan.phases.length === r.steps.length + 1);
});

test('real game: the steps of an unarmed new account begin with the weapon it can make', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const r = stepsFor(g, data, sim, { only: [lantern, scope] });
  assert.deepEqual(r.steps[0], { craft: 'copper_dagger' });
  assert.deepEqual(r.steps.slice(1).slice().sort(), [lantern, scope].sort());
  // and what comes after it is costed with the weapon worn: the lantern's kills at a dagger's pace, not at bare hands'
  const first = r.now.find(m => m.id === lantern);
  // (with the walks to its tasks, and no Lucky task from a daily tool the account does not own)
  assert.ok(first.cost > 10 && first.cost < 50, first.cost + ' h for the lantern');
  assert.equal(JSON.stringify(sim.d.equipmentLoadouts[sim.loadout] || {}), '{}');
});
