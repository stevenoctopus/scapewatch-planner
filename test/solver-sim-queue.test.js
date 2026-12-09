// The simulator's task queue (src/solver/sim/queue.js): what the game rolls into a row, and what a reroll does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newQueue } from '../src/solver/sim/queue.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' is not ' + b);
// the game's own names and formulas (Constants), small numbers where the size does not matter
const G = {
  TASK_QUEUE_BASE_SLOTS: 5, TASK_QUEUE_LEVEL_STEP: 500, TASK_QUEUE_LEVEL_CAP: 3000, TASK_QUEUE_SLOTS: 12, QUEUE_OPTIONS_PER_SLOT: 3,
  FOURTH_OPTION_CHANCE: 0.2, REROLL_COST: 5, SLAY_REROLL_COST: 10, STARTING_REROLL_CREDITS: 12, REROLL_CREDIT_PER_TASK_COMPLETE: 1,
  DEFAULT_GATHER_QUANTITY: 60, DEFAULT_PROCESS_QUANTITY: 40, DEFAULT_SLAY_QUANTITY: 40, QUANTITY_MILESTONE_INTERVAL: 100,
  QUANTITY_BONUS_GATHER: 6, QUANTITY_BONUS_PROCESS: 6, QUANTITY_BONUS_SLAY: 3, CHAOS_LEVER_MULT: 2,
  effectiveWeight: e => 10 * Math.pow(1.25, e),
  adjustedBaseQuantity: (base, lever) => Math.max(10, base + lever * 10),
  quantityRange: b => ({ min: Math.round(b * 0.5), max: Math.round(b * 1.5) }),
  encounterRequirementFailure: () => null,
};
const activities = new Map([
  ['fish/shrimp', { skill: 'fish', id: 'shrimp', tier: 0, level: 1, kind: 'gathering', nodes: ['pond', 'pier'] }],
  ['fish/crab', { skill: 'fish', id: 'crab', tier: 2, level: 20, kind: 'gathering', nodes: ['pier'] }],
  ['cook/shrimp', { skill: 'cook', id: 'shrimp', tier: 0, level: 1, kind: 'processing', nodes: ['hearth'] }],
]);
const encounters = [
  { taskId: 'feeble_slime', isSlay: true, slayRequired: 1 }, { taskId: 'feeble_rat', isSlay: true, slayRequired: 5 },
  { taskId: 'dire_wolf', isSlay: true, slayRequired: 30 }, { taskId: 'chaos_imp', isSlay: true, slayRequired: 100 },
];
const slayTiers = [{ id: 'tier1', prefix: 'Feeble', levelMin: 1 }, { id: 'tier2', prefix: 'Dire', levelMin: 30 }, { id: 'tier6', prefix: 'Chaos', levelMin: 75 }];
const make = (over = {}) => {
  const state = { levels: { fish: 1, cook: 1, slay: 1 }, totalLevel: 3, owned: new Set(), lucky: { skilling: 0, slay: 0 }, weights: {}, ...over.state };
  return newQueue({
    G, activities, encounters, slayTiers, rollable: ['cook', 'fish'], uniform: over.uniform || seq(0.5),
    level: s => state.levels[s] || 1, totalLevel: () => state.totalLevel, owns: id => state.owned.has(id),
    luckyChance: (skill, slay) => slay ? state.lucky.slay : state.lucky.skilling, weights: () => state.weights, almanacMult: () => 1,
    ...(over.quests ? { questSteps: () => over.quests, questBonus: () => over.questBonus || 0 } : {}),
  });
};

test('rows: 5, one more per 500 total levels up to 3,000, one more with the Auditor\'s Docket', () => {
  assert.equal(make().rowCount(), 5);
  assert.equal(make({ state: { totalLevel: 1499 } }).rowCount(), 7);
  assert.equal(make({ state: { totalLevel: 3075 } }).rowCount(), 11);
  assert.equal(make({ state: { totalLevel: 3075, owned: new Set(['auditors_docket']) } }).rowCount(), 12);
});

test('a skilling roll: skill, activity and node by lever weight; only activities at the skill\'s level', () => {
  // cook and fish at equal weight: a draw under 0.5 is cook. Fish level 1 has only shrimp, at two nodes
  const q = make({ uniform: seq(0.6, 0.7, 0.5) }); // skill fish; (one activity: no draw); node 0.7 → pier; quantity 0.5
  assert.deepEqual(q.rollSkilling(), { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 60, lucky: false });
  // levers: fish +5 against cook 0 is 1.25^5 to 1; the crab at level 20 with weight -5 against shrimp
  const w = { skills: { fish: 5 }, activities: { fish: { crab: { weight: -5, quantity: 2 } } }, nodes: { fish: { pond: 5 } } };
  const odds = make({ state: { levels: { fish: 20 }, weights: w } }).skillingOdds();
  const f = Math.pow(1.25, 5), fish = f / (1 + f), crab = Math.pow(1.25, -5) / (1 + Math.pow(1.25, -5));
  near(odds.get('cook/shrimp@hearth'), 1 - fish);
  near(odds.get('fish/crab@pier'), fish * crab);
  near(odds.get('fish/shrimp@pond'), fish * (1 - crab) * f / (1 + f));
  near([...odds.values()].reduce((a, b) => a + b, 0), 1);
});

test('task size: the kind\'s base, more per 100 total levels, shifted by the quantity lever, uniform over half to one and a half', () => {
  const w = { activities: { fish: { shrimp: { weight: 0, quantity: 2 } } } };
  const q = make({ state: { totalLevel: 250, weights: w } });
  assert.deepEqual(q.sizeRange('fish/shrimp'), { min: 46, max: 138 }); // 60 + 2 x 6 + 2 x 10 = 92
  assert.deepEqual(q.sizeRange('cook/shrimp'), { min: 26, max: 78 }); // 40 + 12
  assert.deepEqual(q.sizeRange('mob:feeble_slime'), { min: 23, max: 69 }); // 40 + 2 x 3
  // uniform over the whole numbers of the range
  const small = make({ uniform: seq(0.6, 0.7, 0), state: {} }).rollSkilling().quantity, big = make({ uniform: seq(0.6, 0.7, 0.9999) }).rollSkilling().quantity;
  assert.deepEqual([small, big], [30, 90]);
});

test('a slay roll: a mob of the chosen master the account may fight, by lever weight, doubled per pip on the Chaos master', () => {
  const q = make({ state: { levels: { slay: 10 } } });
  near(q.slayOdds('tier1').get('feeble_slime'), 0.5);
  assert.equal(make().slayOdds('tier1').size, 1); // Slay 1: the rat needs 5
  assert.throws(() => make().slayOdds('tier2'), /Slay 30/);
  // the Chaos master rolls every mob the Slay level allows, each lever pip counted twice
  const w = { activities: { slay: { feeble_rat: { weight: 1 } } } };
  const chaos = make({ state: { levels: { slay: 80 }, weights: w } }).slayOdds('tier6');
  assert.deepEqual([...chaos.keys()].sort(), ['dire_wolf', 'feeble_rat', 'feeble_slime']);
  near(chaos.get('feeble_rat'), 1.5625 / 3.5625);
});

test('a new row: two of the lane\'s kind and one of the other, the odd one first; each option rolls Lucky on its own', () => {
  const q = make({ state: { lucky: { skilling: 0.3, slay: 0 } }, uniform: seq(0.2, 0.5, 0.5, 0.5) });
  const row = q.newRow('skills', 'tier1');
  assert.deepEqual(row.options.map(o => o.kind), ['slay', 'skilling', 'skilling']);
  assert.equal(row.picked, 0);
  assert.equal(q.newRow('slay', 'tier1').options.map(o => o.kind).join(), 'skilling,slay,slay');
  // Lucky: every skilling draw is the 4th of its option (skill, node/quantity…); here just count over many rows
  const many = make({ state: { lucky: { skilling: 0.3, slay: 0.1 } }, uniform: mulberry(5) });
  let lucky = 0, slayLucky = 0, n = 4000;
  for (let i = 0; i < n; i++) { const r = many.newRow('skills', 'tier1'); lucky += r.options.filter(o => o.kind === 'skilling' && o.lucky).length; slayLucky += r.options[0].lucky ? 1 : 0; }
  assert.ok(Math.abs(lucky / (2 * n) - 0.3) < 0.02 && Math.abs(slayLucky / n - 0.1) < 0.02, lucky / (2 * n) + ' and ' + slayLucky / n);
});

test('the Fourth Option: one row in five has a fourth option, of the lane\'s kind', () => {
  const q = make({ state: { owned: new Set(['fourth_option']) }, uniform: mulberry(9) });
  let four = 0;
  for (let i = 0; i < 3000; i++) { const r = q.newRow('slay', 'tier1'); if (r.options.length === 4) { four++; assert.equal(r.options[3].kind, 'slay'); } }
  assert.ok(Math.abs(four / 3000 - 0.2) < 0.03, 'share ' + four / 3000);
  assert.equal(make({ uniform: mulberry(9) }).newRow('slay', 'tier1').options.length, 3);
});

test('a reroll keeps the picked option and rolls two new ones of the lane\'s kind, for the lane\'s price', () => {
  const q = make();
  assert.equal(q.credits, 12);
  const row = q.newRow('skills', 'tier1');
  row.picked = 1;
  const kept = row.options[1];
  q.reroll(row, 'slay', 'tier1');
  assert.equal(q.credits, 2);
  assert.equal(row.options[0], kept);
  assert.equal(row.picked, 0);
  assert.deepEqual(row.options.map(o => o.kind), ['skilling', 'slay', 'slay']);
  assert.throws(() => q.reroll(row, 'skills', 'tier1'), /credits/);
});

function mulberry(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296; };
}

// --- the Quests share of a skilling roll ---
test('with a quest step to visit, a skilling option is a Quests task at the share the game shows: the Quests lever\'s weight among the skills\', plus the tools\' points', () => {
  // cook, fish and Quests weigh 10 each: a third, and 5 points from the tools
  const quests = [{ quest: 'errand', nodes: ['pier'] }];
  const q = make({ quests, questBonus: 0.05, uniform: seq(0.38, 0.5) });
  near(q.questShare(), 1 / 3 + 0.05);
  // 0.38 is under the share: the task is the one the account can do at the step's node (the crab asks for Fish 20)
  assert.deepEqual(q.rollSkilling(), { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 60, lucky: false, quest: 'errand' });
  // 0.39 is over it: an ordinary roll follows (0.6: fish, 0.2: the pond)
  const o = make({ quests, questBonus: 0.05, uniform: seq(0.39, 0.6, 0.2, 0.5) }).rollSkilling();
  assert.deepEqual([o.activity, o.node, o.quest], ['fish/shrimp', 'pond', undefined]);
  // the Quests lever counts like a skill's; the share stops at 100%
  near(make({ quests, state: { weights: { skills: { quests: 4 } } } }).questShare(), 10 * 1.25 ** 4 / (20 + 10 * 1.25 ** 4));
  assert.equal(make({ quests, questBonus: 0.9 }).questShare(), 1);
});

test('no Quests share without a step the account can do a task for; then no draw is spent on it', () => {
  assert.equal(make().questShare(), 0);
  assert.equal(make({ quests: [{ quest: 'errand', nodes: ['nowhere'] }] }).questShare(), 0);
  const o = make({ quests: [{ quest: 'errand', nodes: ['nowhere'] }], uniform: seq(0.6, 0.2, 0.5) }).rollSkilling();
  assert.deepEqual([o.activity, o.node], ['fish/shrimp', 'pond']);
});

test('a Quests task is any task the account can do at a viable step\'s nodes, each alike; the odds of a skilling option count it', () => {
  // two steps: the pier (the shrimp) and the hearth (cooking): 0.7 of two tasks is the second
  const quests = [{ quest: 'errand', nodes: ['pier'] }, { quest: 'supper', nodes: ['hearth'] }];
  const o = make({ quests, uniform: seq(0.1, 0.7, 0.5) }).rollSkilling();
  assert.deepEqual([o.activity, o.node, o.quest], ['cook/shrimp', 'hearth', 'supper']);
  const odds = make({ quests: [{ quest: 'errand', nodes: ['pier'] }], questBonus: 0.05 }).skillingOdds(), share = 1 / 3 + 0.05;
  near(odds.get('fish/shrimp@pier'), (1 - share) * 0.25 + share);
  near(odds.get('cook/shrimp@hearth'), (1 - share) * 0.5);
  near([...odds.values()].reduce((t, p) => t + p, 0), 1);
});
