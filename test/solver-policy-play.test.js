// Playing a simulation with a policy (src/solver/policy/play.js): the loop around the queue, and the plain policy
// every other one is held against. Hand-made game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { newQueue } from '../src/solver/sim/queue.js';
import { play, firstOfLane } from '../src/solver/policy/play.js';
import { seq, G as FG, SKILLS, client, scripted } from './solver/fights.js';
import { gameSim, sinceOf } from '../src/solver/sim/game.js';
import { game, logData, logMissing, exportFile, exportData } from './solver/game.js';

const G = {
  ...FG, TASK_QUEUE_BASE_SLOTS: 5, TASK_QUEUE_LEVEL_STEP: 500, TASK_QUEUE_LEVEL_CAP: 3000, TASK_QUEUE_SLOTS: 12, QUEUE_OPTIONS_PER_SLOT: 3, FOURTH_OPTION_CHANCE: 0.2,
  DEFAULT_GATHER_QUANTITY: 60, DEFAULT_PROCESS_QUANTITY: 40, DEFAULT_SLAY_QUANTITY: 4, QUANTITY_MILESTONE_INTERVAL: 100,
  QUANTITY_BONUS_GATHER: 6, QUANTITY_BONUS_PROCESS: 6, QUANTITY_BONUS_SLAY: 3,
  effectiveWeight: e => 10 * Math.pow(1.25, e), adjustedBaseQuantity: (base, lever) => Math.max(2, base + lever * 10),
  quantityRange: b => ({ min: Math.round(b * 0.5), max: Math.round(b * 1.5) }), encounterRequirementFailure: () => null,
  LEVER_MIN: -5, LEVER_MAX: 5, PROCESSING_LEVER_MIN: -3, LUCKY_STAMP_DAY_MS: 86400000, luckyStampDay(ms) { return Math.floor(ms / this.LUCKY_STAMP_DAY_MS); },
};
const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20, nodes: ['pond'] };
const slime = { life: 5, attackStyle: 'crush', attackSpeed: 10, slayLevel: 1 };
const encounter = { taskId: 'feeble_slime', isSlay: true, slayRequired: 1, mobs: [{ mobType: 'slime' }], rareDrops: [], lootTable: [{ itemId: null, weight: 1 }] };
const first = { id: 'skilling_gather/fish/raw_crab', section: 'skilling_gather', group: 'fish', itemId: 'raw_crab',
  need: { ways: [{ from: { of: 'action', skill: 'fish', activity: 'raw_crab' }, chance: 1 }] } };
const far = { id: 'pets/fish/whale', section: 'pets', group: 'fish', itemId: 'whale', need: { ways: [{ from: { of: 'action', skill: 'fish', activity: 'raw_whale' }, chance: 1 }] } };
// fish and fights; the fishing action takes 5 s and never fails, a task is 60 actions at the middle of its range
const make = ({ uniform = seq(0.5), blows = [], mobBlows = [], entries = [first, far] } = {}) => {
  const sim = newSim({
    G, d: client(), skills: SKILLS, xpTable: { 1: 0, 2: 1e6, 3: 2e6, 4: 3e6, 5: 4e6 }, activities: new Map([['fish/raw_crab', crab]]), entries, uniform,
    modules: scripted(blows, mobBlows), encounters: [encounter], mobTypes: { slime },
    tooltips: { _computeHealBonus: () => 1, _computeFoodHealMult: () => 1.5, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 },
  });
  sim.queue = newQueue({
    G, activities: new Map([['fish/raw_crab', crab]]), encounters: [encounter], slayTiers: [{ id: 'tier1', prefix: 'Feeble', levelMin: 1 }], rollable: ['fish'], uniform, purse: sim,
    level: s => sim.account.skills[s].level, totalLevel: () => sim.d.getTotalLevel(), owns: () => false, luckyChance: () => 0, weights: () => sim.levers, almanacMult: () => 1,
  });
  sim.task = null;
  return sim;
};

test('the plain policy plays the queue: each task is the top row\'s first task of the lane\'s kind, a new row comes in, and the time is the tasks\'', () => {
  const sim = make(), r = play(sim, firstOfLane(), { tasks: 3 });
  assert.equal(r.tasks, 3);
  assert.deepEqual(r.steps.map(s => [s.task.kind, s.task.activity, s.task.quantity, s.seconds, s.died]), [['skilling', 'fish/raw_crab', 60, 300, false], ['skilling', 'fish/raw_crab', 60, 300, false], ['skilling', 'fish/raw_crab', 60, 300, false]]);
  assert.deepEqual(r.steps.map(s => s.at), [0, 300, 600]);
  assert.deepEqual([r.seconds, sim.clock, r.deaths, r.full], [900, 900, 0, false]);
  assert.deepEqual(r.steps[0].entries, ['skilling_gather/fish/raw_crab']);
  assert.deepEqual([sim.queue.rows.length, sim.credits, sim.tasksDone.fish], [5, G.STARTING_REROLL_CREDITS + 3, 3]);
  // the next task is already taken off the queue, as in the game: play can go on from here
  assert.deepEqual([sim.task.kind, play(sim, firstOfLane(), { tasks: 1 }).steps[0].at], ['skilling', 900]);
});

test('play stops at the time given (looked at between tasks), at the caller\'s own end, or when the log is full', () => {
  assert.equal(play(make(), firstOfLane(), { seconds: 400 }).tasks, 2); // 300 s is short of it, 600 s is past it
  assert.equal(play(make(), firstOfLane(), { until: sim => sim.account.skills.fish.xp >= 20 * 60 * 4 }).tasks, 4);
  const r = play(make({ entries: [first] }), firstOfLane());
  assert.deepEqual([r.tasks, r.full], [1, true]);
  // a full log needs no play at all
  const done = make({ entries: [first] });
  done.act('fish/raw_crab');
  assert.deepEqual([play(done, firstOfLane()).tasks, done.queue.rows.length], [0, 0]);
});

test('a task the account came with is done first; the top row\'s task is next', () => {
  const sim = make();
  sim.task = { kind: 'skilling', skill: 'fish', activity: 'fish/raw_crab', node: 'pond', quantity: 2, lucky: false, done: 58 };
  const r = play(sim, firstOfLane(), { tasks: 1 });
  assert.deepEqual([r.steps[0].task.quantity, r.steps[0].seconds, sim.task.quantity, sim.queue.rows.length], [2, 10, 60, 5]);
});

test('the policy chooses as each task starts, with the queue full: the task after it is the top row\'s as picked then', () => {
  const seen = [];
  const policy = { choose(sim) { seen.push([sim.queue.rows.length, sim.task && sim.task.quantity]); sim.queue.rows[0].options[1].quantity = 7 + seen.length; sim.queue.pick(0, 1); } };
  const r = play(make(), policy, { tasks: 2 });
  // asked once to start (no task yet), then as each of the two tasks starts: the task being done is set and cannot be changed
  assert.deepEqual(seen, [[5, null], [5, 8], [5, 9]]);
  assert.deepEqual(r.steps.map(s => [s.task.quantity, s.seconds]), [[8, 40], [9, 45]]);
});

test('a death ends the task: the toggle is back on Skilling, the death\'s row comes in and play goes on', () => {
  // the first choice is the row's fight: the slime's blow at 10 s takes all 20 HP before a blow of the account lands
  let asked = 0;
  const fishing = sim => sim.queue.rows.forEach((r, i) => sim.queue.pick(i, r.options.findIndex(o => o.kind === 'skilling')));
  const policy = { choose(sim) { if (asked++ === 0) sim.queue.pick(0, 0); else { if (asked === 2) sim.queue.setLane('slay'); fishing(sim); } } };
  const sim = make({ mobBlows: [20] }), r = play(sim, policy, { tasks: 2 });
  assert.deepEqual(r.steps.map(s => [s.task.kind, s.died]), [['slay', true], ['skilling', false]]);
  assert.deepEqual([r.deaths, sim.deaths, sim.queue.lane, sim.queue.rows.length], [1, 1, 'skills', 5]);
  // the death's row came in at the bottom, and the row of the task after it under it
  assert.deepEqual(sim.queue.rows.map(r => r.options.every(o => o.kind === 'skilling' && !o.lucky)), [false, false, false, true, false]);
  assert.equal(sim.credits, G.STARTING_REROLL_CREDITS - G.SLAY_REROLL_COST + 1);
});

test('on the real game the plain policy plays a new account\'s queue: skilling tasks, walked to, with their first entries', { skip: logMissing() || false }, () => {
  const sim = gameSim(game(), logData(), { seed: 5 }), r = play(sim, firstOfLane(), { tasks: 4 });
  assert.deepEqual([r.tasks, r.deaths, r.steps.every(s => s.task.kind === 'skilling')], [4, 0, true]);
  assert.ok(r.seconds > 0 && Math.abs(r.seconds - r.steps.reduce((t, s) => t + s.seconds, 0)) < 1e-6);
  assert.ok(sim.walked.seconds > 0 && sim.walked.seconds < r.seconds);
  assert.ok(sim.book.owned.size >= 1 && sim.queue.rows.length === sim.queue.rowCount());
  // the same luck, the same play
  const again = play(gameSim(game(), logData(), { seed: 5 }), firstOfLane(), { tasks: 4 });
  assert.deepEqual(again.steps.map(s => [s.task.activity, s.task.node, s.seconds]), r.steps.map(s => [s.task.activity, s.task.node, s.seconds]));
});

test('on the real game play goes on from an export\'s account: the task it was doing first, then its own rows', { skip: logMissing() || (exportFile() ? false : 'no export found (set SW_EXPORT)') }, () => {
  const exp = exportData(), { gameInit: init, customState: custom } = exp, since = sinceOf(exp);
  const sim = gameSim(game(), logData(), { seed: 5, init, custom, since }), doing = sim.task, rows = sim.queue.rows.map(r => r.options.map(o => o.activity || o.taskId));
  const r = play(sim, { choose() {} }, { tasks: 3 }); // the picks stay as the account had them
  const played = r.steps.map(s => s.task.activity || s.task.taskId), from = doing ? 1 : 0;
  if (doing) assert.equal(r.steps[0].task, doing);
  assert.ok(rows[0].includes(played[from]) && rows[1].includes(played[from + 1]), played.join(', '));
});
