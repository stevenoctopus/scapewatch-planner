// What a queue task is worth and how long it takes (src/solver/policy/value.js), and the policy that picks by it.
// Hand-made plan and map: the bank, a pond 100 px from it, a mine 1,000 px from it; 10 px a second; a bag of 4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { taskValue, byWorth } from '../src/solver/policy/value.js';
import { newQueue } from '../src/solver/sim/queue.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const nodes = [
  { id: 'home_bank', type: 'bank' },
  { id: 'pond', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100 },
  { id: 'mine', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 1000 },
];
const d = { nodesData: nodes, getPathDistance: (a, b) => (a === b ? 0 : (nodes.find(n => n.id === a).nearestBankDistance || 0) + (nodes.find(n => n.id === b).nearestBankDistance || 0)) };
// prices in hours: a point of Fish XP a thousandth, of Cook XP a hundredth, of Luck XP nothing, a finished task a tenth, a crab cooked a twentieth
const price = { 'xp:fish': 1e-3, 'xp:cook': 1e-2, 'xp:luck': 0, 'task:skilling': 0.1, 'action:cook/crab': 0.05, 'slot:lucky': 1 };
const worth = ({ makes = {}, uses = {} }) => Object.entries(makes).reduce((t, [k, n]) => t + n * price[k], 0) - Object.entries(uses).reduce((t, [k, n]) => t + n * price[k], 0);
// the crab is fished in 5 s and half the tries fail; tasks are counted as 20 crabs in the plan
const plan = () => ({
  worth,
  rates: { bag: 4, walk: { pixelsPerSecond: 10 }, activity: {
    'fish/raw_crab': { seconds: 5, yield: 0.5, double: 0, input: null },
    'cook/crab': { seconds: 4, yield: 1, double: 0, input: 'raw_crab', scrapDivisor: 10 },
  } },
  model: { columns: [
    { id: 'do:fish/raw_crab', hours: 5 / 3600, makes: { 'xp:fish': 10, 'task:skilling': 0.025 }, task: { per: 0.025, makes: { 'task:skilling': 1 } } },
    { id: 'lucky:fish/raw_crab', hours: 5 / 3600, makes: { 'xp:fish': 80, 'xp:luck': 80, 'task:skilling': 0.1 }, uses: { 'slot:lucky': 0.05 }, task: { per: 0.1, makes: { 'task:skilling': 1 } } },
    { id: 'do:cook/crab', hours: 4 / 3600, makes: { 'xp:cook': 10, 'action:cook/crab': 1, 'task:skilling': 0.05 }, task: { per: 0.05, makes: { 'task:skilling': 1 } } },
  ] },
});
const account = (over = {}) => ({ d, place: 'home_bank', items: new Map(), task: null, ...over });
const fishing = (over = {}) => ({ kind: 'skilling', skill: 'fish', activity: 'fish/raw_crab', node: 'pond', quantity: 10, lucky: false, ...over });

test('a task takes its walk, its cooldowns and its bank trips, and is worth what its actions and its end make', () => {
  // 10 crabs at one in two tries: 20 cooldowns of 5 s; 100 px there; the bag of 4 is full twice before the end: 2 trips of 200 px
  const v = taskValue(plan(), account(), fishing());
  assert.deepEqual([v.cooldowns, v.walk, v.work, v.trips], [20, 10, 100, 2]);
  near(v.seconds, 10 + 100 + 40);
  // 20 cooldowns of 10 XP, and one whole task (the plan counts a cooldown as a 40th of one: the half that is missing is added)
  near(v.hours, 200 * 1e-3 + 0.1);
  near(v.rate, v.hours / (150 / 3600));
  // from where the account stands: no walk from the pond itself, a long one from the mine
  assert.equal(taskValue(plan(), account({ place: 'pond' }), fishing()).walk, 0);
  assert.equal(taskValue(plan(), account(), fishing(), { from: 'mine' }).walk, 110);
});

test('a Lucky task: two actions a cooldown that cannot fail, valued by the Lucky column with no slot to pay', () => {
  const v = taskValue(plan(), account(), fishing({ lucky: true }));
  assert.deepEqual([v.cooldowns, v.work, v.trips], [5, 25, 2]);
  near(v.hours, 5 * 80 * 1e-3 + 0.1);
});

test('a processing task is worth its whole actions for the inputs at hand and scrap XP for the rest; the bag fills by the cooldown', () => {
  // 10 crabs to cook with 4 at hand: 4 whole actions, 6 on scraps at a tenth of the XP; the cooked crab comes from whole actions only
  const cook = { kind: 'skilling', skill: 'cook', activity: 'cook/crab', node: 'mine', quantity: 10, lucky: false };
  const v = taskValue(plan(), account({ items: new Map([['raw_crab', 4]]) }), cook);
  assert.deepEqual([v.cooldowns, v.walk, v.work, v.trips], [10, 100, 40, 2]);
  near(v.seconds, 100 + 40 + 2 * 200);
  near(v.hours, (4 + 0.6) * 10 * 1e-2 + 4 * 0.05 + 0.1);
  // with every input at hand it is the column's own worth
  near(taskValue(plan(), account({ items: new Map([['raw_crab', 50]]) }), cook).hours, 10 * 10 * 1e-2 + 10 * 0.05 + 0.1);
});

test('a plan that carries milestone bonuses: what the task makes toward them is added to its worth', () => {
  const with_ = { ...plan(), bonus: new Map([['task:skilling', 0.5], ['xp:fish', 1e-3]]) };
  const v = taskValue(with_, account(), fishing()), plainV = taskValue(plan(), account(), fishing());
  near(v.hours, plainV.hours + 0.5 + 200 * 1e-3);
  near(v.bonus, 0.5 + 200 * 1e-3);
  assert.equal(plainV.bonus, 0);
});

test('an activity the plan does not know is an error', () => {
  assert.throws(() => taskValue(plan(), account(), fishing({ activity: 'fish/raw_whale' })), /value: the plan has no activity fish\/raw_whale/);
});

// fights: the slime at the mine dies in 30 s for 4 HP lost, and comes back 2 s after a kill; the rat is not beaten
const fighting = (over = {}) => {
  const p = plan();
  p.rates.fights = { slime: { seconds: 30, taken: 4, killed: 1, node: 'mine' }, rat: { seconds: 90, taken: 20, killed: 0.2, node: 'pond' } };
  p.rates.slay = { respawnSeconds: 2 }; p.rates.hp = 50;
  p.model.columns.push({ id: 'kill:slime', hours: 32 / 3600, makes: { 'xp:slay': 5, 'task:slay': 0.1 }, uses: { hp: 4 }, task: { per: 0.1, makes: { 'task:slay': 1 } } },
    { id: 'luckykill:slime', hours: 32 / 3600, makes: { 'xp:slay': 10, 'xp:luck': 10, 'task:slay': 0.1 }, uses: { hp: 4, 'slot:lucky': 0.1 }, task: { per: 0.1, makes: { 'task:slay': 1 } } },
    { id: 'kill:rat', hours: 1, makes: {}, task: { per: 0.1, makes: { 'task:slay': 1 } } });
  Object.assign(p.rates, over);
  return p;
};
Object.assign(price, { 'xp:slay': 0.01, 'task:slay': 0.2, hp: 0.002 });

test('a slay task takes the walk to its mob, its fights and the waits for the mob to come back, and is worth its kills and its end less the HP it costs', () => {
  const v = taskValue(fighting(), account(), { kind: 'slay', taskId: 'slime', quantity: 10, lucky: false });
  // 1,000 px to the mine at 10 px a second; 10 fights of 30 s, 9 waits of 2 s
  assert.deepEqual([v.walk, v.work, v.trips, v.cooldowns], [100, 318, 0, 10]);
  near(v.hours, 10 * 5 * 0.01 + 0.2 - 40 * 0.002);
  // a Lucky task: the Lucky column, with no slot to pay
  near(taskValue(fighting(), account(), { kind: 'slay', taskId: 'slime', quantity: 10, lucky: true }).hours, 10 * 10 * 0.01 + 0.2 - 40 * 0.002);
});

test('a slay task the account would not live through has no value: a mob it does not beat, one it cannot be sent to, or more HP lost than is at hand', () => {
  assert.equal(taskValue(fighting(), account(), { kind: 'slay', taskId: 'rat', quantity: 4 }), null);
  assert.equal(taskValue(fighting(), account(), { kind: 'slay', taskId: 'wolf', quantity: 4 }), null);
  // a margin is kept over the mean HP lost (a quarter more): 10 kills of 4 HP ask for 50 HP at hand
  assert.equal(taskValue(fighting({ hp: 49 }), account(), { kind: 'slay', taskId: 'slime', quantity: 10 }), null);
  assert.ok(taskValue(fighting({ hp: 50 }), account(), { kind: 'slay', taskId: 'slime', quantity: 10 }));
  // a plan with no fights of the account's own values no slay task
  assert.equal(taskValue(plan(), account(), { kind: 'slay', taskId: 'slime', quantity: 4 }), null);
});

const G = {
  TASK_QUEUE_BASE_SLOTS: 3, TASK_QUEUE_LEVEL_STEP: 500, TASK_QUEUE_LEVEL_CAP: 3000, TASK_QUEUE_SLOTS: 12, QUEUE_OPTIONS_PER_SLOT: 2, FOURTH_OPTION_CHANCE: 0,
  DEFAULT_GATHER_QUANTITY: 10, DEFAULT_PROCESS_QUANTITY: 10, DEFAULT_SLAY_QUANTITY: 4, QUANTITY_MILESTONE_INTERVAL: 100,
  QUANTITY_BONUS_GATHER: 0, QUANTITY_BONUS_PROCESS: 0, QUANTITY_BONUS_SLAY: 0, STARTING_REROLL_CREDITS: 0, REROLL_COST: 5, SLAY_REROLL_COST: 10,
  effectiveWeight: () => 10, adjustedBaseQuantity: base => base, quantityRange: b => ({ min: b, max: b }), encounterRequirementFailure: () => null,
  LEVER_MIN: -5, LEVER_MAX: 5, PROCESSING_LEVER_MIN: -3, LUCKY_STAMP_DAY_MS: 86400000, luckyStampDay(ms) { return Math.floor(ms / this.LUCKY_STAMP_DAY_MS); },
};
const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20, nodes: ['pond', 'mine'] };
const cooked = { skill: 'cook', id: 'crab', tier: 0, level: 1, kind: 'processing', xp: 10, nodes: ['mine'], input: 'raw_crab' };
const slimeEncounter = { taskId: 'slime', isSlay: true, slayRequired: 1, mobs: [{ mobType: 'slime' }] };
const queued = rows => {
  const sim = account({ credits: 0, levers: { skills: {}, activities: {}, nodes: {} } });
  sim.queue = newQueue({ G, activities: new Map([['fish/raw_crab', crab], ['cook/crab', cooked]]), encounters: [slimeEncounter], slayTiers: [{ id: 'tier1', prefix: 'Feeble', levelMin: 1 }], rollable: ['fish', 'cook'], uniform: () => 0.5, purse: sim,
    level: () => 1, totalLevel: () => 2, owns: () => false, luckyChance: () => 0, weights: () => sim.levers, almanacMult: () => 1 });
  sim.queue.take({ rows, lane: 'skills', bar: rows.length });
  return sim;
};
// tasks of 4 crabs: 8 cooldowns, 40 s, no bank trip
const at = (node, over = {}) => fishing({ node, quantity: 4, ...over });

test('the policy by worth: the task worth most per hour of all the rows goes to the top, picked; walking is counted from where the task under way ends', () => {
  // from the bank the pond is near: the second row's second task (fishing at the pond) beats the mine's
  const rows = () => [{ options: [at('mine'), at('mine')], picked: 0 }, { options: [at('mine'), at('pond')], picked: 0 }, { options: [at('mine'), at('mine')], picked: 0 }];
  const sim = queued(rows()), policy = byWorth(() => plan());
  policy.choose(sim);
  assert.deepEqual([sim.queue.rows[0].options[sim.queue.rows[0].picked].node, sim.queue.rows[0].picked, sim.queue.rows.length], ['pond', 1, 3]);
  assert.deepEqual(sim.queue.rows.slice(1).map(r => r.options.map(o => o.node)), [['mine', 'mine'], ['mine', 'mine']]);
  // while a task at the mine is under way the next walk starts there: a task at the mine itself is nearest
  const there = queued(rows());
  there.task = at('mine');
  policy.choose(there);
  assert.equal(there.queue.rows[0].options[there.queue.rows[0].picked].node, 'mine');
  // a Lucky task beats a plain one at the same place
  const lucky = queued([{ options: [at('pond'), at('pond')], picked: 0 }, { options: [at('pond'), at('pond', { lucky: true })], picked: 0 }]);
  policy.choose(lucky);
  assert.deepEqual([lucky.queue.rows[0].options[lucky.queue.rows[0].picked].lucky, lucky.queue.rows[0].picked], [true, 1]);
});

test('the policy by worth asks for the plan of the account as it is at each choice', () => {
  const asked = [], sim = queued([{ options: [at('pond'), at('mine')], picked: 1 }]);
  byWorth(s => { asked.push(s); return plan(); }).choose(sim);
  assert.deepEqual([asked.length, asked[0] === sim, sim.queue.rows[0].picked], [1, true, 0]);
});

test('the policy by worth weighs slay tasks with the others, and counts the next walk from the mob of a slay task under way', () => {
  const slay = { kind: 'slay', taskId: 'slime', quantity: 10, lucky: false };
  // from the mine itself the slime's task (0.62 h in 318 s) beats fishing at the mine (0.18 h in 40 s)? no: fishing is 16 an hour, the slime 7
  const sim = queued([{ options: [at('mine'), slay], picked: 1 }]);
  sim.task = { kind: 'slay', taskId: 'slime', quantity: 3 };
  byWorth(() => fighting()).choose(sim);
  assert.equal(sim.queue.rows[0].picked, 0);
  // with slay XP worth ten times as much the slime's task is picked
  const rich = queued([{ options: [at('mine'), slay], picked: 0 }]);
  const p = fighting(); p.worth = ({ makes = {}, uses = {} }) => worth({ makes: { ...makes, 'xp:slay': (makes['xp:slay'] || 0) * 10 }, uses });
  byWorth(() => p).choose(rich);
  assert.equal(rich.queue.rows[0].picked, 1);
});
