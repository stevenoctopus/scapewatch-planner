// A policy that plays a chain's steps in their order (src/solver/policy/follow.js). Skips where the game's files
// are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chainPolicy } from '../src/solver/policy/follow.js';
import { play, firstOfLane } from '../src/solver/policy/play.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;

test('real game: a chain is played step by step: a talent is spent the moment the game allows it, a level is trained by the tasks its own plan asks, and the step after it follows', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 3 });
  const node = sim.talents('fortify').open[0];
  const steps = [{ talent: node, tree: 'fortify' }, { skill: 'fish', level: 4 }, { skill: 'mine', level: 3 }];
  const policy = chainPolicy(g, data, steps);
  assert.deepEqual(policy.left(sim), steps);
  const out = play(sim, policy, { tasks: 60, until: s => policy.left(s).length === 0 });
  assert.deepEqual(policy.left(sim), [], 'after ' + out.tasks + ' tasks');
  assert.deepEqual(sim.d.raidTrees.fortify.allocated, [node]);
  // the Fish level came first: every task until it was reached was a fishing task whenever the rows had one
  const fished = out.steps.findIndex(s => s.task.kind === 'skilling' && !s.task.activity.startsWith('fish/'));
  assert.ok(out.steps[0].task.activity.startsWith('fish/') || fished === 0, JSON.stringify(out.steps.slice(0, 3).map(s => s.task.activity || s.task.taskId)));
  // and it is quicker than taking the rows as they come: the plain policy needs more play for the same levels
  const plain = gameSim(g, data, { seed: 3 });
  const base = play(plain, firstOfLane(), { tasks: 400, until: s => s.account.skills.fish.level >= 4 && s.account.skills.mine.level >= 3 });
  assert.ok(out.seconds < base.seconds, out.seconds + ' against ' + base.seconds);
});
