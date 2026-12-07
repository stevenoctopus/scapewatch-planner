import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModel } from '../src/core/model.js';
import { createRoutePlanner } from '../src/app/routePlanner.js';
import { DEFAULTS } from '../src/app/settings.js';

// A small straight-line world: banks b0..b3 at x = 0, 1000, 2000, 3000; skill nodes next to them.
const P = x => ({ x, y: 0 });
const banks = [0, 1, 2, 3].map(i => ({ id: 'b' + i, type: 'bank', position: P(i * 1000) }));
const node = (id, b, x) => ({ id, type: 'skill', position: P(x), nearestBankId: 'b' + b, nearestBankPath: [P(x), P(b * 1000)] });
const nodes = [...banks, node('a', 0, 50), node('b', 1, 1050), node('c', 2, 2050), node('d', 3, 3050), node('e', 0, 60), node('f', 3, 3060), node('g', 2, 2060)];
const bankPaths = {};
for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) bankPaths['b' + i + ':b' + j] = [P(i * 1000), P(j * 1000)];
const quests = [
  { id: 'q1', name: 'Quest One', steps: [{ type: 'visit', nodeId: 'a' }, { type: 'visit', nodeId: 'd' }, { type: 'visit', nodeId: 'b' }] },
  { id: 'q2', name: 'Gap Quest', steps: [{ type: 'visit', nodeId: 'g' }, { type: 'visit', nodeId: 'f' }] },
];
const model = createModel({ nodes, paths: { bankPaths }, encounters: [], quests });

const opt = n => ({ kind: 'skill', task: { skill: 'forage', quantity: 1, activityName: n, activityId: 'act_' + n, nodeId: n } });
const slot = (...ns) => ({ options: ns.map(opt), selectedIndex: 0 });

function makePlanner(stateOverrides, cfgOverrides = {}) {
  const state = { initialized: true, currentTask: opt('a').task, slayTask: null, scrolls: {}, ...stateOverrides };
  const cfg = { ...DEFAULTS, locks: {}, pins: {}, ...cfgOverrides, save() {} };
  return createRoutePlanner({ conn: { state }, cfg, getModel: async () => model, status() {} });
}

test('quest chain: later steps lock only when earlier ones are covered, and keep step order', () => {
  const planner = makePlanner({
    taskQueue: [slot('c', 'b'), slot('e', 'd'), slot('f', 'c'), slot('c', 'e')],
    quests: { active: { q1: { currentStep: 0 }, q2: { currentStep: 0 } }, completed: [] },
    scrolls: { s1: { tier: 2, steps: [{ targetNodeId: 'e', completed: true }, { targetNodeId: 'g', completed: false }, { targetNodeId: 'c', completed: false }] } },
  });
  const plan = planner.buildPlan(model);
  const rows = plan.rows;
  // q1 step 1 is the current task; step 2 'd' locks row 3; step 3 'b' locks row 2 and must come after row 3.
  assert.deepEqual(rows[1].allowed.map(o => o.node), ['d']);
  assert.deepEqual(rows[0].allowed.map(o => o.node), ['b']);
  assert.deepEqual(rows[0].preds, [1]);
  // q2 step 1 ('g') and scroll step 2 ('g') are missing → nothing after them is locked.
  assert.equal(rows[2].allowed.length, 2);
  assert.equal(rows[3].allowed.length, 2);
  assert.ok(plan.order.indexOf(1) < plan.order.indexOf(0));
});

test('user lock and slay setting are respected', () => {
  const slayOpt = { kind: 'slay', task: { taskId: 'nope', killTarget: 5 } };
  const planner = makePlanner({
    taskQueue: [{ options: [opt('d'), opt('b')], selectedIndex: 1 }, { options: [slayOpt, opt('c')], selectedIndex: 0 }],
    quests: { active: {}, completed: [] },
  }, { allowSlay: false });
  const m = model;
  const sig0 = m.slotSig(planner.filledSlots()[0]);
  const plannerLocked = makePlanner({
    taskQueue: [{ options: [opt('d'), opt('b')], selectedIndex: 1 }, { options: [slayOpt, opt('c')], selectedIndex: 0 }],
    quests: { active: {}, completed: [] },
  }, { allowSlay: false, locks: { [sig0]: m.optKey(opt('d')) } });
  const plan = plannerLocked.buildPlan(m);
  assert.equal(plan.pick[0], 0); // locked to 'd' even though 'b' is closer
  assert.equal(plan.pick[1], 1); // slay option not allowed
  assert.equal(planner.buildPlan(m).pick[0], 1); // without the lock it keeps the closer 'b'
});

// --- Task LP: value mode by the whole-game plan's prices -------------------------------------------------------------
import { readFileSync } from 'node:fs';
import { createSimApp } from '../src/app/simApp.js';
import { walkVigorXp } from '../src/core/sim/walking.js';

// A pricer as app/simApp.js gives it (pricer()), with the nets written in by hand.
const stubPricer = (nets, { vigor = 0, time = {}, v = 10, queue = null, reroll = () => null } = {}) => ({
  at: new Date(0), snap: { walk: { v, B: 28 }, time, prices: { xp: vigor ? { vigor } : {}, pool: {} }, mobs: {}, queue },
  worth: option => {
    const n = nets[option.task.nodeId];
    return n == null ? { unpriced: 'no track for it' } : { hours: 0.5, worth: n + 0.5, net: n, rent: 0, parts: [{ label: 'XP forage', hours: n + 0.5 }, { label: 'Time', hours: -0.5 }], terms: {}, notes: [] };
  },
  reroll,
});
function planPlanner(stateOverrides, pricer, cfgOverrides = {}) {
  const state = { initialized: true, currentTask: opt('a').task, slayTask: null, scrolls: {}, quests: { active: {}, completed: [] }, player: { skills: {} }, ...stateOverrides };
  const cfg = { ...DEFAULTS, locks: {}, pins: {}, mode: 'value', ...cfgOverrides, save() {} };
  return createRoutePlanner({ conn: { state }, cfg, getModel: async () => model, status() {}, planPrices: () => pricer });
}

test('value mode, plan prices: each row takes the option with the largest net, and the plan says where its values came from', () => {
  // row 1: 'b' is nearer but 'd' saves 2 h of the plan; row 2: 'c' against a worse 'e'
  const planner = planPlanner({ taskQueue: [slot('b', 'd'), slot('e', 'c')] }, stubPricer({ b: -0.3, d: 2, e: -1, c: 0.1 }));
  const plan = planner.buildPlan(model);
  assert.equal(plan.mode, 'value');
  assert.equal(plan.source, 'plan');
  assert.equal(plan.pricedByPlan, 4); assert.equal(plan.pricedByEstimate, 0);
  assert.equal(plan.rows[0].opts[plan.pick[0]].node, 'd');
  assert.equal(plan.rows[1].opts[plan.pick[1]].node, 'c');
  const v = plan.rows[0].opts[1].value;
  assert.equal(v.plan, true); assert.equal(v.hours, 2); assert.equal(v.spend, 0.5);
  assert.ok(Math.abs(plan.valueHours - 2.1) < 1e-12);
  // a pixel costs its time at the plan's move speed: 10 px/s, so an hour is 36,000 px
  assert.ok(Math.abs(plan.speed - 10) < 1e-12);
  assert.ok(Math.abs(plan.rows[0].opts[1].extra + 2 * 36000) < 1e-6);
});

test('value mode, plan prices: walking is cheaper by what its time and Vigor XP are worth; a small gain does not buy a long walk', () => {
  const vigor = 0.01, time = { 'pool:q:credits': 0.05 };
  const planner = planPlanner({ taskQueue: [slot('a', 'd')] }, stubPricer({ a: 0, d: 0.01 }, { vigor, time }));
  const plan = planner.buildPlan(model);
  const hoursPerPx = (1 - 0.05) / 36000 - walkVigorXp(1) * vigor;
  assert.ok(Math.abs(plan.speed * 3600 - 1 / hoursPerPx) < 1e-6);
  // 'd' is 3,000 px away (its 0.01 h of net is worth less than that walk at these prices): stay at 'a'
  assert.ok(3000 * hoursPerPx > 0.01);
  assert.equal(plan.rows[0].opts[plan.pick[0]].node, 'a');
  // a price of Vigor XP that pays for the walk outright: pixels can't be the unit, so the old estimate is used
  const free = planPlanner({ taskQueue: [slot('a', 'd')] }, stubPricer({ a: 0, d: 0.05 }, { vigor: 1 })).buildPlan(model);
  assert.notEqual(free.source, 'plan');
});

test('value mode without plan prices: the old valuation (here: none, so distance), and the plan says so', () => {
  const none = planPlanner({ taskQueue: [slot('b', 'd')] }, null).buildPlan(model);
  assert.equal(none.source, 'distance'); // this model has no valuation data: value mode falls back to distance, as before
  assert.equal(none.valueFallback, true);
  assert.equal(none.rows[0].opts[none.pick[0]].node, 'b');
  // a planner made without planPrices is the planner as it was
  const old = makePlanner({ taskQueue: [slot('b', 'd')], quests: { active: {}, completed: [] } }, { mode: 'value' }).buildPlan(model);
  assert.equal(old.source, 'distance');
  assert.deepEqual(old.pick, none.pick);
  // an option the plan can't price has no value of its own here (no old estimate either): it is not preferred
  const part = planPlanner({ taskQueue: [slot('b', 'd')] }, stubPricer({ d: 1 })).buildPlan(model);
  assert.equal(part.source, 'plan');
  assert.equal(part.pricedByPlan, 1);
  assert.equal(part.rows[0].opts[0].value, null);
  assert.equal(part.rows[0].opts[part.pick[0]].node, 'd');
});

test('rerolls by the plan: a row is rerolled when the expected best net of a new roll beats its best by more than the credits cost', () => {
  const calls = [];
  const reroll = a => { calls.push(a); return { expected: a.kept + 1, gain: a.kept + 1 - a.best, credits: 5, creditHours: 0.1, pays: a.kept + 1 - a.best > 0.5 }; };
  const queue = { p: {}, q: {} };
  // row 1: the picked option 'b' is the best (gain 1 > 0.5): rerolled. row 2: the picked 'e' is 0.8 under the best
  // 'c' (gain 0.2): not. row 3 has a user lock: never.
  const mk = (credits, extra = {}) => planPlanner({ taskQueue: [slot('b', 'd'), slot('e', 'c'), slot('f', 'g')], player: { skills: {}, rerollCredits: credits, queueLane: 'skills' } },
    stubPricer({ b: 0.2, d: -1, e: -0.5, c: 0.3, f: 0, g: 0 }, { queue, reroll }), { allowRerolls: true, rerollReserve: 10, maxRerolls: 3, ...extra });
  const planner = mk(15);
  const m = model;
  const rows = planner.analyse(m);
  const locked = mk(15, { locks: { [m.slotSig(planner.filledSlots()[2])]: m.optKey(opt('f')) } });
  const rc = locked.rerollCandidates(m, locked.analyse(m));
  assert.deepEqual(rc.map(c => c.index), [0]);
  assert.equal(rc[0].plan, true);
  assert.ok(Math.abs(rc[0].gain - 1) < 1e-12 && Math.abs(rc[0].cost - 0.5) < 1e-12);
  assert.deepEqual(calls.filter(a => a.best === 0.2)[0], { lane: 'skills', kept: 0.2, best: 0.2, usable: calls[0].usable });
  assert.ok(calls.some(a => a.kept === -0.5 && a.best === 0.3));
  // credits: 5 above the reserve buys one reroll, 4 buys none; without the queue model in the plan there is no rule
  assert.equal(mk(15).rerollCandidates(m, rows).length >= 1, true);
  assert.equal(mk(14).rerollCandidates(m, mk(14).analyse(m)).length, 0);
  const noQueue = planPlanner({ taskQueue: [slot('b', 'd')], player: { skills: {}, rerollCredits: 99 } }, stubPricer({ b: 0.2, d: -1 }, { reroll }), { allowRerolls: true });
  assert.deepEqual(noQueue.rerollCandidates(m, noQueue.analyse(m)), []);
});

// The whole chain on a small account: simApp's live prices (the simulator's first split) price the queue's options.
test('the live pick follows the plan: simApp\'s prices choose the tier the split gives its time', async () => {
  const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  const ad = { fish: { type: 'gathering', activities: TL.map((level, tier) => ({ id: 'fish' + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) } };
  const P = (x, y = 0) => ({ x, y });
  const spot = (id, x) => ({ id, type: 'skill', position: P(x), nearestBankId: 'bank', nearestBankDistance: x, nearestBankPath: [P(x), P(0)], activities: ad.fish.activities.map(a => a.id) });
  const mm = createModel({ nodes: [{ id: 'bank', type: 'bank', position: P(0) }, spot('near', 300), spot('far', 900)], paths: { bankPaths: {} }, encounters: [], items: {}, xpTable, activitiesData: ad });
  const fish = (tier, nodeId, quantity = 60) => ({ kind: 'skill', task: { skill: 'fish', activityId: 'fish' + tier, activityName: 'Fish ' + tier, quantity, nodeId, tier } });
  const state = {
    initialized: true, scrolls: {}, quests: { active: {}, completed: [] }, slayTask: null, currentTask: fish(0, 'near').task,
    player: { skills: { fish: { xp: xpTable.xpForLevel[45] + 10, level: 45 } }, pets: {}, capes: {}, unlocks: {}, bank: [], inventory: [], collectionsCount: 0, collectionsTotal: 100 },
    customState: { weights: { skills: {} } },
    taskQueue: [{ options: [fish(1, 'near'), fish(4, 'far')], selectedIndex: 0 }, { options: [fish(4, 'near'), fish(3, 'near')], selectedIndex: 1 }],
  };
  const conn = { state, onMessage: () => () => {} };
  const sim = createSimApp({ conn, getModel: async () => mm, knowledge: null, pollMs: 0, livePrices: () => true, nowInline: true });
  assert.equal(sim.getNowPrices(), null);
  assert.equal(sim.pricer(), null);
  const cfg = { ...DEFAULTS, locks: {}, pins: {}, mode: 'value', save() {} };
  const planner = createRoutePlanner({ conn, cfg, getModel: async () => mm, status() {}, planPrices: () => sim.pricer() });
  const before = planner.buildPlan(mm);
  assert.notEqual(before.source, 'plan'); // no prices yet: the old way, and it says so
  await sim.refreshNow();
  const np = sim.getNowPrices();
  assert.ok(np && np.source === 'plan' && np.prices && np.finishHours > 0 && np.at instanceof Date, sim.nowError());
  const plan = planner.buildPlan(mm);
  assert.equal(plan.source, 'plan');
  assert.equal(plan.pricedByPlan, 4);
  // (the default goals: the whole log, so here it is the pets every XP rolls that the plan's hours go to)
  // tier 4 is the tier the split trains Fish on: both rows take it, the far one too (its walk costs less than the
  // tier-1 task loses against the plan)
  assert.deepEqual(plan.order.map(i => plan.rows[i].opts[plan.pick[i]].opt.task.activityId), ['fish4', 'fish4']);
  const nets = plan.rows[0].opts.map(o => o.value.hours);
  assert.ok(nets[1] > nets[0]);
  // the same state again: the cached prices (nothing is worked out twice)
  const at = np.at;
  await sim.refreshNow();
  assert.equal(sim.getNowPrices().at, at);
  // a level later: new prices
  state.player.skills.fish.level = 46;
  await sim.refreshNow();
  assert.notEqual(sim.getNowPrices().at, at);
  sim.stop();
});
