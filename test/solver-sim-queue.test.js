// The simulator's task queue (src/solver/sim/queue.js): what the game rolls into a row, and what a reroll does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newQueue, taskFrom, rowsFrom } from '../src/solver/sim/queue.js';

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
  LEVER_MIN: -5, LEVER_MAX: 5, PROCESSING_LEVER_MIN: -3, BOUNTY_SEAL_MULT: 2, LUCKY_STAMP_DAY_MS: 86400000,
  luckyStampDay(ms) { return Math.floor(ms / this.LUCKY_STAMP_DAY_MS); },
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
    ...(over.now ? { now: over.now } : {}), ...(over.discovered ? { discovered: over.discovered } : {}), ...(over.daily ? { daily: over.daily } : {}),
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

test('the place of a task: the nodes of an activity by their lever weight, of an activity not reached yet too', () => {
  const q = make({ state: { weights: { nodes: { fish: { pond: 5 } } } } }), f = Math.pow(1.25, 5);
  const shrimp = q.nodeOdds('fish/shrimp');
  near(shrimp.get('pond'), f / (1 + f));
  near(shrimp.get('pier'), 1 / (1 + f));
  assert.deepEqual([...q.nodeOdds('fish/crab')], [['pier', 1]]); // Fish 20, the account is at 1
  assert.throws(() => q.nodeOdds('fish/whale'), /no activity fish\/whale/);
});

test('the weights a roll goes by, for whoever works out its odds: every rollable skill, every activity of it and every mob of a master, reached or not', () => {
  const w = { skills: { fish: 5 }, activities: { fish: { crab: { weight: -5 } }, slay: { feeble_rat: { weight: 2 } } } };
  const q = make({ state: { weights: w } }), f = n => 10 * Math.pow(1.25, n);
  const r = q.rollWeights();
  assert.deepEqual(r.skills, [['cook', f(0)], ['fish', f(5)]]);
  assert.deepEqual(r.activities.get('fish').map(x => [x.key, x.level, x.weight]), [['fish/shrimp', 1, f(0)], ['fish/crab', 20, f(-5)]]);
  // the Feeble master's mobs, the rat (Slay 5) too though the account is at Slay 1; the Chaos master: every mob, a lever pip counted twice
  assert.deepEqual(q.mobWeights('tier1').map(x => [x.taskId, x.level, x.weight]), [['feeble_slime', 1, f(0)], ['feeble_rat', 5, f(2)]]);
  assert.deepEqual(q.mobWeights('tier6').map(x => [x.taskId, x.weight]), [['feeble_slime', f(0)], ['feeble_rat', f(4)], ['dire_wolf', f(0)], ['chaos_imp', f(0)]]);
  // and the levers behind the weights, for whoever would set them otherwise: the position, and how many times a pip counts
  assert.deepEqual(r.positions, { cook: 0, fish: 5 });
  assert.deepEqual(r.activities.get('fish').map(x => [x.position, x.mult]), [[0, 1], [-5, 1]]);
  assert.deepEqual(q.mobWeights('tier1').map(x => [x.position, x.mult]), [[0, 1], [2, 1]]);
  assert.deepEqual(q.mobWeights('tier6').map(x => [x.position, x.mult])[1], [2, 2]);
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
  assert.deepEqual([q.rerollCost('skills'), q.rerollCost('slay')], [5, 10]);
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

test('a reroll keeps the size of a four-option row: the picked option and three new ones', () => {
  const q = make({ state: { owned: new Set(['fourth_option']) }, uniform: seq(0.1) }); // 0.1: under the Fourth Option's chance
  const row = q.newRow('skills', 'tier1');
  assert.equal(row.options.length, 4);
  row.picked = 3;
  const kept = row.options[3];
  q.reroll(row, 'skills', 'tier1');
  assert.equal(row.options[0], kept);
  assert.deepEqual(row.options.map(o => o.kind), ['skilling', 'skilling', 'skilling', 'skilling']);
});

test('the row a death adds: skilling tasks only, none of them Lucky', () => {
  const q = make({ state: { lucky: { skilling: 1, slay: 1 } } });
  const row = q.deathRow();
  assert.deepEqual(row.options.map(o => o.kind), ['skilling', 'skilling', 'skilling']);
  assert.ok(row.options.every(o => !o.lucky));
  assert.equal(row.picked, 0);
  const four = make({ state: { owned: new Set(['fourth_option']), lucky: { skilling: 1, slay: 1 } }, uniform: seq(0.1) }).deathRow();
  assert.equal(four.options.length, 4);
  assert.ok(four.options.every(o => o.kind === 'skilling' && !o.lucky));
});

// --- the daily tools ---
const DAY = 86400000;
const tooled = (over = {}) => {
  const clock = { ms: 5 * DAY + 1000 };
  const q = make({ now: () => clock.ms, ...over, state: { owned: new Set(['lucky_stamp', 'bounty_seal', 'masters_writ']), ...over.state } });
  return { q, clock, row: () => { const r = q.newRow('skills', 'tier1'); r.picked = 1; return r; } };
};

test('a row offers the tools the account owns and has not used today; none without their unlocks', () => {
  const { q, row } = tooled();
  assert.deepEqual(q.tools(row()), ['stamp', 'seal', 'writ']);
  assert.deepEqual(make().tools(make().newRow('skills', 'tier1')), []);
  assert.throws(() => make().stamp(make().newRow('skills', 'tier1')), /Lucky Stamp/);
  assert.deepEqual(tooled({ state: { owned: new Set(['bounty_seal']) } }).q.tools(row()), ['seal']);
});

test('the tools ready now: the ones owned and not used today', () => {
  const { q, clock, row } = tooled();
  assert.deepEqual(q.toolsReady(), ['stamp', 'seal', 'writ']);
  q.stamp(row());
  assert.deepEqual(q.toolsReady(), ['seal', 'writ']);
  clock.ms = 6 * DAY;
  assert.deepEqual(q.toolsReady(), ['stamp', 'seal', 'writ']);
  assert.deepEqual(make().toolsReady(), []);
  assert.deepEqual(tooled({ state: { owned: new Set(['bounty_seal']) } }).q.toolsOwned(), ['seal']);
});

test('the Lucky Stamp makes the picked task Lucky, once a day: a new one at 00:00 UTC', () => {
  const { q, clock, row } = tooled();
  const a = row(), b = row();
  q.stamp(a);
  assert.equal(a.options[1].lucky, true);
  assert.equal(a.options[1].stamped, true);
  assert.equal(a.options[2].lucky, false);
  assert.deepEqual(q.tools(b), ['seal', 'writ']);
  assert.throws(() => q.stamp(b), /today/);
  clock.ms = 6 * DAY - 1;
  assert.throws(() => q.stamp(b), /today/);
  clock.ms = 6 * DAY;
  q.stamp(b);
  assert.equal(b.options[1].lucky, true);
});

test('a task that rolled Lucky cannot be stamped, but it can be sealed and stays Lucky', () => {
  const { q, row } = tooled({ state: { lucky: { skilling: 1, slay: 1 } } });
  const a = row();
  assert.deepEqual(q.tools(a), ['seal', 'writ']);
  assert.throws(() => q.stamp(a), /already Lucky/);
  const size = a.options[1].quantity;
  q.seal(a);
  assert.equal(a.options[1].quantity, 2 * size);
  assert.equal(a.options[1].lucky, true);
  assert.equal(a.options[1].bounty, true);
});

test('the Bounty Seal doubles the picked task, a fight\'s kills too; one daily tool per task', () => {
  const { q, clock, row } = tooled();
  const a = row();
  a.picked = 0; // the slay task of a skilling row
  assert.equal(a.options[0].kind, 'slay');
  const kills = a.options[0].quantity;
  q.seal(a);
  assert.equal(a.options[0].quantity, 2 * kills);
  assert.deepEqual(q.tools(a), []);
  assert.throws(() => q.stamp(a), /one daily tool/);
  assert.throws(() => q.write(a, { activity: 'fish/shrimp', node: 'pond' }), /one daily tool/);
  const b = row();
  q.stamp(b);
  clock.ms += DAY;
  assert.throws(() => q.seal(b), /one daily tool/);
  a.picked = 1; // another task of the sealed row can still take a tool
  assert.deepEqual(q.tools(a), ['stamp', 'seal', 'writ']);
});

test('the Master\'s Writ replaces the picked task with a chosen activity at a discovered place, at the quantity lever asked, never Lucky', () => {
  const { q, row } = tooled({ state: { lucky: { skilling: 1, slay: 1 }, totalLevel: 100 }, uniform: seq(0) });
  const a = row();
  a.picked = 0;
  q.write(a, { activity: 'fish/shrimp', node: 'pier' });
  // gathering base 60 + 6 a hundred levels + 10 a pip at +5 = 116: between 58 and 174, the low end at draw 0
  assert.deepEqual(a.options[0], { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 58, lucky: false, written: true });
  assert.deepEqual(q.tools(a), []);
  assert.throws(() => q.write(row(), { activity: 'fish/shrimp', node: 'pier' }), /today/);
});

test('the writ takes any lever from -5 (-3 for processing) to 5, an activity at the account\'s level, a place that has it and is discovered', () => {
  const fresh = over => tooled({ uniform: seq(0), ...over });
  let t = fresh();
  const a = t.row();
  t.q.write(a, { activity: 'cook/shrimp', node: 'hearth', lever: -3 });
  assert.equal(a.options[1].quantity, 5); // 40 - 30 = 10: between 5 and 15
  t = fresh();
  assert.throws(() => t.q.write(t.row(), { activity: 'cook/shrimp', node: 'hearth', lever: -4 }), /between -3 and 5/);
  assert.throws(() => t.q.write(t.row(), { activity: 'fish/shrimp', node: 'pond', lever: 6 }), /between -5 and 5/);
  assert.throws(() => t.q.write(t.row(), { activity: 'fish/crab', node: 'pier' }), /fish level 20/);
  assert.throws(() => t.q.write(t.row(), { activity: 'fish/shrimp', node: 'hearth' }), /not at hearth/);
  assert.throws(() => t.q.write(t.row(), { activity: 'fish/eel', node: 'pier' }), /no activity/);
  t = fresh({ discovered: n => n === 'pond' });
  assert.throws(() => t.q.write(t.row(), { activity: 'fish/shrimp', node: 'pier' }), /not discovered/);
  const b = t.row();
  t.q.write(b, { activity: 'fish/shrimp', node: 'pond', lever: 0 });
  assert.equal(b.options[1].quantity, 30);
  assert.deepEqual(t.q.writable().map(w => w.activity + '@' + w.nodes), ['cook/shrimp@', 'fish/shrimp@pond']);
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

// --- the rows of the queue and the NEW TASKS bar ---
const tagged = q => { q.fill(); q.rows.forEach((r, i) => { r.tag = 'r' + i; }); return q; };
const tags = q => q.rows.map(r => r.tag || 'new');

test('the queue fills to its row count on the lane the toggle is on; a row gained later enters like any new row', () => {
  const state = { owned: new Set() };
  const q = make({ state });
  assert.deepEqual(q.rows, []);
  assert.equal(q.fill(), 5);
  assert.equal(q.rows.length, 5);
  assert.deepEqual(q.rows[0].options.map(o => o.kind), ['slay', 'skilling', 'skilling']);
  assert.equal(q.fill(), 0);
  q.setLane('slay');
  state.owned.add('auditors_docket');
  assert.equal(q.fill(), 1);
  assert.deepEqual(q.rows[5].options.map(o => o.kind), ['skilling', 'slay', 'slay']);
  assert.throws(() => q.setLane('raids'), /no lane raids/);
});

test('when a task ends the top row\'s picked task is next, the rows move up and a new row enters at the bottom', () => {
  const q = tagged(make());
  q.pick(0, 2);
  const picked = q.rows[0].options[2];
  assert.equal(q.advance(), picked);
  assert.deepEqual(tags(q), ['r1', 'r2', 'r3', 'r4', 'new']);
  assert.throws(() => q.pick(0, 3), /row 0 has no option 3/);
  assert.throws(() => q.pick(7, 0), /no row 7/);
});

test('rows can be dragged up and down', () => {
  const q = tagged(make());
  q.move(3, 0);
  assert.deepEqual(tags(q), ['r3', 'r0', 'r1', 'r2', 'r4']);
  q.move(0, 4);
  assert.deepEqual(tags(q), ['r0', 'r1', 'r2', 'r4', 'r3']);
  assert.throws(() => q.move(0, 5), /no row 5/);
});

test('the NEW TASKS bar sits at the bottom until the Surveyor\'s Mark is owned; then new rows enter just above it and rows below it stay', () => {
  const state = { owned: new Set() };
  const q = tagged(make({ state }));
  assert.equal(q.bar, 5);
  assert.throws(() => q.setBar(2), /the Surveyor's Mark is not owned/);
  state.owned.add('surveyors_mark');
  q.setBar(2);
  assert.equal(q.bar, 2);
  q.advance();
  assert.deepEqual(tags(q), ['r1', 'new', 'r2', 'r3', 'r4']);
  // the bar goes no higher than under the first row, and no lower than the bottom
  assert.throws(() => q.setBar(0), /the bar sits between row 1 and row 5/);
  assert.throws(() => q.setBar(6), /the bar sits between row 1 and row 5/);
  q.setBar(1);
  q.advance();
  assert.deepEqual(tags(q), ['new', 'new', 'r2', 'r3', 'r4']);
  // a bar set while the mark was owned does nothing without it
  state.owned.delete('surveyors_mark');
  assert.equal(q.bar, 5);
});

test('a death puts the toggle back on Skilling and the row it adds holds skilling tasks only, none Lucky', () => {
  const q = tagged(make({ state: { lucky: { skilling: 1, slay: 1 } } }));
  q.setLane('slay');
  const top = q.rows[0].options[q.rows[0].picked];
  assert.equal(q.advance({ death: true }), top); // the next task comes forward as after any task
  assert.equal(q.lane, 'skills');
  assert.deepEqual(q.rows[4].options.map(o => [o.kind, o.lucky]), [['skilling', false], ['skilling', false], ['skilling', false]]);
});

test('the slay master is chosen among those the Slay level reaches', () => {
  const state = { levels: { fish: 1, cook: 1, slay: 1 } };
  const q = make({ state });
  assert.equal(q.master, 'tier1');
  assert.throws(() => q.setMaster('tier2'), /master tier2 needs Slay 30/);
  assert.throws(() => q.setMaster('tier9'), /no slay master tier9/);
  state.levels.slay = 30;
  q.setMaster('tier2');
  q.setLane('slay');
  q.fill();
  assert.equal(q.rows[0].options[1].taskId, 'dire_wolf');
});

test('a task as the server sends it becomes the queue\'s own: a skilling task by activity and node, a fight by mob and master, the tool marks kept', () => {
  assert.deepEqual(taskFrom({ kind: 'skill', task: { skill: 'fish', type: 'gathering', activityId: 'shrimp', tier: 0, quantity: 52, progress: 0, nodeId: 'pier' } }),
    { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 52, lucky: false });
  assert.deepEqual(taskFrom({ kind: 'slay', task: { tierId: 'tier1', taskId: 'feeble_slime', killTarget: 46, killCount: 0, lucky: true, stamped: true } }),
    { kind: 'slay', taskId: 'feeble_slime', master: 'tier1', quantity: 46, lucky: true, stamped: true });
  assert.deepEqual(taskFrom({ kind: 'skill', task: { skill: 'cook', activityId: 'shrimp', quantity: 80, progress: 0, nodeId: 'hearth', bounty: true } }),
    { kind: 'skilling', skill: 'cook', activity: 'cook/shrimp', node: 'hearth', quantity: 80, lucky: false, bounty: true });
  // the task being done comes bare, with what is done of it: what is left is the task
  assert.deepEqual(taskFrom({ skill: 'fish', activityId: 'shrimp', quantity: 52, progress: 12, nodeId: 'pond' }),
    { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pond', quantity: 40, lucky: false, done: 12 });
  assert.deepEqual(taskFrom({ tierId: 'tier1', taskId: 'feeble_rat', killTarget: 30, killCount: 29 }), { kind: 'slay', taskId: 'feeble_rat', master: 'tier1', quantity: 1, lucky: false, done: 29 });
  assert.deepEqual(rowsFrom([{ options: [{ kind: 'slay', task: { tierId: 'tier1', taskId: 'feeble_slime', killTarget: 46 } }, { kind: 'skill', task: { skill: 'fish', activityId: 'shrimp', quantity: 52, nodeId: 'pier' } }], selectedIndex: 1 }]),
    [{ options: [{ kind: 'slay', taskId: 'feeble_slime', master: 'tier1', quantity: 46, lucky: false }, { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 52, lucky: false }], picked: 1 }]);
});

test('a queue under way is taken as it stands: its rows, picks, lane, master and bar; play goes on from them', () => {
  const q = make({ state: { levels: { fish: 1, cook: 1, slay: 30 }, totalLevel: 32 } });
  const rows = [0, 1, 2].map(i => ({ options: [{ kind: 'slay', taskId: 'feeble_slime', master: 'tier1', quantity: 40 + i, lucky: false }, { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 50 + i, lucky: false }], picked: 1 }));
  q.take({ rows, lane: 'slay', master: 'tier2', bar: 3 });
  assert.deepEqual([q.rows.length, q.lane, q.master, q.bar], [3, 'slay', 'tier2', 3]);
  assert.notEqual(q.rows[0], rows[0]); // the queue's own copies
  assert.equal(q.fill(), 2);
  assert.equal(q.rows[4].options.filter(o => o.kind === 'slay').length, 2); // rolled on the slay lane
  assert.deepEqual(q.advance(), { kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 50, lucky: false });
  // what the game could not hold is refused
  const one = (over, row = {}) => ({ rows: [{ options: [{ kind: 'skilling', skill: 'fish', activity: 'fish/shrimp', node: 'pier', quantity: 5, lucky: false, ...over }], picked: 0, ...row }] });
  assert.throws(() => make().take(one({ activity: 'fish/whale' })), /queue: no activity fish\/whale/);
  assert.throws(() => make().take(one({ node: 'hearth' })), /queue: fish\/shrimp is not at hearth/);
  assert.throws(() => make().take({ rows: [{ options: [{ kind: 'slay', taskId: 'feeble_bat', master: 'tier1', quantity: 5 }], picked: 0 }] }), /queue: no mob feeble_bat/);
  assert.throws(() => make().take(one({}, { picked: 1 })), /queue: row 0 has no option 1/);
  assert.throws(() => make().take({ rows: Array.from({ length: 6 }, () => one({}).rows[0]) }), /queue: 6 rows, the account has 5/);
  assert.throws(() => make().take({ rows: [], lane: 'raids' }), /queue: no lane raids/);
  assert.throws(() => make().take({ rows: [], master: 'tier2' }), /queue: master tier2 needs Slay 30/);
});
