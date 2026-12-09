// The plan at an account's own rates (src/solver/policy/plan.js): the floor's programme with the rates the account
// has today in place of the best the game ever allows. An estimate for the policy to steer by, not a proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { currentRates, planOf } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { gameLowerBound } from '../src/solver/bound/game.js';
import { skillingRates } from '../src/solver/sim/skilling.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);

test('real game: the rates of an account today: each activity at its own time, success and XP; one not reached yet as on the day it is reached', { skip }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 1 }), rates = currentRates(g, logData(), sim);
  const shrimp = sim.log.world.activities.get('fish/raw_shrimp'), own = skillingRates(sim.d, g.G, shrimp);
  const r = rates.activity['fish/raw_shrimp'];
  assert.deepEqual([r.seconds, r.yield, r.double], [own.seconds, own.success, own.double]);
  near(shrimp.xp * (1 + r.xpBonus), own.xp.success);
  near(r.failXp, (1 - own.success) * own.xp.fail);
  // the perch needs Fish 10: its rates are those of a level 10 account, and the account is left at level 1
  const perch = rates.activity['fish/raw_perch'];
  assert.ok(perch.seconds < r.seconds && perch.yield > 0 && perch.yield <= r.yield);
  assert.equal(sim.account.skills.fish.level, 1);
  // tasks at the size the queue rolls now (the middle of its range), the Lucky chance the game shows now
  const range = sim.queue.sizeRange('fish/raw_shrimp');
  assert.deepEqual(rates.taskSize.gathering, { min: (range.min + range.max) / 2, max: (range.min + range.max) / 2 });
  assert.equal(rates.skilling.fish.lucky, sim.weights._calcLuckChance(null, 'fish', false));
  // what is not yet taken from the account is named
  assert.deepEqual(rates.optimistic, ['combat', 'raids', 'panel']);
});

test('real game: the plan at a new account\'s rates is far above the floor, covers the processing skills too, and prices the work that is needed at its own time', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), plan = planOf(g, data, sim), floor = gameLowerBound(g, data);
  assert.ok(plan.hours > 3 * floor.hours, plan.hours + ' against the floor\'s ' + floor.hours);
  for (const id of ['capes/cook/trimmed', 'capes/smith/trimmed', 'capes/fish/trimmed']) assert.ok(plan.entries.covered.includes(id), id);
  // no column is worth more than its time, and the first tier of a skill, which the gate to the second needs, is worth nearly all of its time
  for (const c of plan.model.columns) assert.ok(plan.worth(c) <= c.hours + 1e-7, c.id);
  const shrimp = plan.model.columns.find(c => c.id === 'do:fish/raw_shrimp');
  assert.ok(plan.worth(shrimp) > 0.9 * shrimp.hours, plan.worth(shrimp) + ' of ' + shrimp.hours);
  // nothing still to come as a gift is counted: no quest XP lifts a skill past its first tiers
  near(plan.model.resources['xp:fish'].free, 0);
  assert.ok(plan.worth({ makes: { 'xp:fish<10': 1 } }) > 0);
});
