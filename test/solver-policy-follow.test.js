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

test('real game: levers and rerolls by the step\'s answer: the skill levers are set for the skill the step\'s rows are rolled for, within the shared pool, and a row that holds nothing of the answer is rerolled where the answer rerolls', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 3 });
  const policy = chainPolicy(g, data, [{ skill: 'fish', level: 8 }], { levers: 'answer', reroll: 'answer' });
  const pool = sim.skillCredits.shared, credits = sim.credits;
  const answer = new Map(policy.plans(sim).x), wanted = key => ['do:', 'lucky:', 'scrap:'].reduce((t, k) => t + (answer.get(k + key) || 0), 0);
  const out = play(sim, policy, { tasks: 1 });
  const set = sim.levers.skills;
  assert.ok(set.fish >= 2, JSON.stringify(set));
  assert.ok(Object.entries(set).every(([skill, n]) => skill === 'fish' || n <= 0), JSON.stringify(set));
  assert.ok(policy.moves > 0 && sim.skillCredits.shared >= 0 && sim.skillCredits.shared < pool);
  // the first task is of the answer: a fishing task, or one of the small tasks the answer does where it rolls them
  // (a credit is worth more to the rest of the log than a small task's time); or rerolls brought one
  assert.ok(out.steps[0].task.activity.startsWith('fish/') || wanted(out.steps[0].task.activity) > 1e-9 || policy.rerolls > 0, JSON.stringify(out.steps[0].task));
  assert.equal(sim.credits <= credits + 1, true);
  // the level comes sooner than with the levers left alone and no reroll (one seed; three seeds read 5 to 13 h
  // against 25 to 39 h for Fish 12)
  const run = opts => { const s = gameSim(g, data, { seed: 3 }), p = chainPolicy(g, data, [{ skill: 'fish', level: 8 }], opts); return play(s, p, { tasks: 200, until: x => p.left(x).length === 0 }).seconds; };
  const bent = run({ levers: 'answer', reroll: 'answer' }), plain = run({});
  assert.ok(bent < 0.8 * plain, bent + ' against ' + plain);
});

test('real game: as a slay task starts, auto-eat is set to the setting its fight is planned at: as late as is safe, not the game\'s 75%', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 3 });
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  sim.items.set('shrimp', 400);
  const policy = chainPolicy(g, data, [{ skill: 'slay', level: 3 }]);
  assert.equal(sim.autoEat.hpThreshold, g.G.FOOD_AUTO_EAT_HP_THRESHOLD);
  const mobs = policy.plans(sim).rates.mobs, taskId = Object.keys(mobs)[0];
  assert.ok(taskId && mobs[taskId].eat.threshold < g.G.FOOD_AUTO_EAT_HP_THRESHOLD, JSON.stringify(mobs[taskId] && mobs[taskId].eat));
  sim.task = { kind: 'slay', taskId, quantity: 3, lucky: false };
  policy.choose(sim);
  assert.deepEqual([sim.autoEat.hpThreshold, sim.autoEat.maxWaste], [mobs[taskId].eat.threshold, mobs[taskId].eat.maxWaste]);
  // a skilling task leaves the setting as it stands
  sim.task = null;
  const was = { ...sim.autoEat };
  policy.choose(sim);
  assert.deepEqual(sim.autoEat, was);
});
