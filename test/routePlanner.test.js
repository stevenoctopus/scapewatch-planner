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
// nets: by node, a net, or { net, firm, delta, usesGold, needs: { pool: units } } (needs: priced only when the stock
// handed in holds them, else no better than `short`).
const stubPricer = (nets, { vigor = 0, time = {}, v = 10, queue = null, reroll = () => null, stock = null, snap = {} } = {}) => ({
  at: new Date(0), snap: { walk: { v, B: 28 }, time, prices: { xp: vigor ? { vigor } : {}, pool: {} }, mobs: {}, queue, t: 0, before: [], oneSided: [], stock: {}, ...snap },
  ...(stock ? { stock: () => ({ ...stock }) } : {}),
  worth: (option, o = {}) => {
    const e = nets[option.task.nodeId];
    if (e == null) return { unpriced: 'no track for it' };
    const x = typeof e === 'number' ? { net: e } : e;
    let n = x.net;
    if (x.needs) for (const pl in x.needs) if (!(((o.stock || {})[pl] || 0) >= x.needs[pl])) n = x.short;
    const firm = x.firm == null ? n : x.firm;
    return { hours: 0.5, worth: n + 0.5, net: n, firm, oneSided: firm === n ? [] : ['pool:P'], rent: 0, parts: [{ label: 'XP forage', hours: n + 0.5 }, { label: 'Time', hours: -0.5 }], terms: {}, notes: [], delta: x.delta || {}, ...(x.usesGold ? { usesGold: true } : {}) };
  },
  reroll,
});
function planPlanner(stateOverrides, pricer, cfgOverrides = {}) {
  const state = { initialized: true, currentTask: opt('a').task, slayTask: null, scrolls: {}, quests: { active: {}, completed: [] }, player: { skills: {} }, ...stateOverrides };
  const { goldLeft = null, ...over } = cfgOverrides;
  const cfg = { ...DEFAULTS, locks: {}, pins: {}, mode: 'value', planPrices: true, ...over, save() {} };
  return createRoutePlanner({ conn: { state }, cfg, getModel: async () => model, status() {}, planPrices: () => pricer, goldLeft });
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
    stubPricer({ b: 0.2, d: -1, e: -0.5, c: 0.3, f: 0, g: 0 }, { queue, reroll }), { allowRerolls: true, planRerolls: true, rerollReserve: 10, maxRerolls: 3, ...extra });
  const planner = mk(15);
  const m = model;
  const rows = planner.analyse(m);
  const locked = mk(15, { locks: { [m.slotSig(planner.filledSlots()[2])]: m.optKey(opt('f')) } });
  const rc = locked.rerollCandidates(m, locked.analyse(m));
  assert.deepEqual(rc.map(c => c.index), [0]);
  assert.equal(rc[0].plan, true);
  assert.ok(Math.abs(rc[0].gain - 1) < 1e-12 && Math.abs(rc[0].cost - 0.5) < 1e-12);
  // the kept and the best net, with and without the one-sided terms, and the bank the row finds (the fresh draws are
  // priced on the same one)
  assert.deepEqual(calls.filter(a => a.best === 0.2)[0], { lane: 'skills', kept: 0.2, best: 0.2, keptFirm: 0.2, bestFirm: 0.2, usable: calls[0].usable, stock: {} });
  assert.ok(calls.some(a => a.kept === -0.5 && a.best === 0.3));
  // credits: 5 above the reserve buys one reroll, 4 buys none; without the queue model in the plan there is no rule
  assert.equal(mk(15).rerollCandidates(m, rows).length >= 1, true);
  assert.equal(mk(14).rerollCandidates(m, mk(14).analyse(m)).length, 0);
  const noQueue = planPlanner({ taskQueue: [slot('b', 'd')], player: { skills: {}, rerollCredits: 99 } }, stubPricer({ b: 0.2, d: -1 }, { reroll }), { allowRerolls: true, planRerolls: true });
  assert.deepEqual(noQueue.rerollCandidates(m, noQueue.analyse(m)), []);
  // planRerolls off (the default): the plan's rule is never asked, the old rule decides (here: no row history, none)
  calls.length = 0;
  const off = mk(99, { planRerolls: false });
  assert.deepEqual(off.rerollCandidates(m, off.analyse(m)), []);
  assert.equal(calls.length, 0);
});

test('plan prices off (the default): the plan prices nothing here, and the setting is off out of the box', () => {
  assert.equal(DEFAULTS.planPrices, false); assert.equal(DEFAULTS.planRerolls, false);
  // (this model has no old estimate, so value mode is distance; the pricer is there and is not used for the pick)
  const planner = planPlanner({ taskQueue: [slot('b', 'd')] }, stubPricer({ b: -0.3, d: 2 }), { planPrices: false });
  const plan = planner.buildPlan(model);
  assert.equal(plan.source, 'distance');
  assert.equal(plan.rows[0].opts[plan.pick[0]].node, 'b');
});

test('plan prices: the bank is threaded through the queue (the current task, then each row\'s picked option)', () => {
  // row 1's picked 'b' uses 4 ore; row 2's 'c' needs 5: with 8 in the bank it is short after row 1, fed without it
  const nets = { a: { net: 0, delta: { ore: -1 } }, b: { net: 0.5, delta: { ore: -4 } }, d: { net: 0.1, delta: {} }, c: { net: 1, short: -1, needs: { ore: 5 } }, e: { net: 0 } };
  const q = () => [slot('b', 'd'), slot('c', 'e')];
  const plan = planPlanner({ taskQueue: q() }, stubPricer(nets, { stock: { ore: 8 } })).buildPlan(model);
  assert.deepEqual(plan.rows.map(r => r.stockAt), [{ ore: 7 }, { ore: 3 }]); // the current task 'a' took 1 first
  assert.equal(plan.rows[1].opts[0].value.hours, -1, 'short: the ore went to the row before');
  assert.equal(plan.rows[1].opts[plan.pick[1]].node, 'e');
  const rich = planPlanner({ taskQueue: q() }, stubPricer(nets, { stock: { ore: 10 } })).buildPlan(model);
  assert.equal(rich.rows[1].opts[0].value.hours, 1);
  assert.equal(rich.rows[1].opts[rich.pick[1]].node, 'c');
  // what a row's picked option makes is there for the next: a gathering task before the processing one
  const made = planPlanner({ taskQueue: q() }, stubPricer({ ...nets, b: { net: 0.5, delta: { ore: 6 } } }, { stock: { ore: 0 } })).buildPlan(model);
  assert.deepEqual(made.rows.map(r => r.stockAt), [{ ore: 0 }, { ore: 6 }]);
  assert.equal(made.rows[1].opts[0].value.hours, 1);
  // without a live bank the snapshot's stock is the start
  const snapStock = planPlanner({ taskQueue: q() }, stubPricer(nets, { snap: { stock: { ore: 20 } } })).buildPlan(model);
  assert.deepEqual(snapStock.rows.map(r => r.stockAt), [{ ore: 19 }, { ore: 15 }]);
});

test('plan prices: a task on gold is priced on the gold left after the pending Alms donation, or not by the plan when that is unknown', () => {
  const G = 'item:gold';
  const nets = { b: { net: -5, short: -0.1, usesGold: true, needs: { [G]: 100 } }, d: { net: -0.2 } };
  const mk = goldLeft => planPlanner({ taskQueue: [slot('b', 'd')], currentTask: null }, stubPricer(nets, { stock: { [G]: 3000 } }), { goldLeft }).buildPlan(model);
  // nothing pending (Alms donations off): the gold held, so Barter on real gold (−5 h here)
  const held = mk(() => undefined);
  assert.deepEqual(held.rows[0].stockAt, { [G]: 3000 });
  assert.equal(held.rows[0].opts[0].value.hours, -5);
  // the donation alms.js is about to make leaves 40: the task runs on Scrap coins
  const after = mk(h => h - 2960);
  assert.deepEqual(after.rows[0].stockAt, { [G]: 40 });
  assert.equal(after.rows[0].opts[0].value.hours, -0.1);
  assert.equal(after.rows[0].opts[after.pick[0]].node, 'b');
  // not known: the option is not plan-priced (no old estimate here either: no value), the other is chosen
  const unknown = mk(() => null);
  assert.equal(unknown.rows[0].opts[0].value, null);
  assert.equal(unknown.pricedByPlan, 1);
  assert.equal(unknown.rows[0].opts[unknown.pick[0]].node, 'd');
  // no goldLeft given (a planner made without Alms): the gold held
  assert.equal(planPlanner({ taskQueue: [slot('b', 'd')], currentTask: null }, stubPricer(nets, { stock: { [G]: 3000 } })).buildPlan(model).rows[0].opts[0].value.hours, -5);
});

test('plan prices: a one-sided term alone decides no pick; a later state is said; slay tasks need the safety check', () => {
  // 'd' is ahead only by a term at a one-sided price (net 2, firm −1): the pick goes by firm
  const planner = planPlanner({ taskQueue: [slot('b', 'd')] }, stubPricer({ b: 0, d: { net: 2, firm: -1 } }, { snap: { t: 0, before: [{ kind: 'own', key: 'log:x' }] } }));
  const plan = planner.buildPlan(model);
  const d = plan.rows[0].opts[1].value;
  assert.equal(d.hours, -1); assert.equal(d.net, 2); assert.deepEqual(d.oneSided, ['pool:P']);
  assert.equal(plan.rows[0].opts[plan.pick[0]].node, 'b');
  // the simulator did something before its split: the prices are a later state's, and the plan says so
  assert.deepEqual(plan.pricesLater, { t: 0, before: [{ kind: 'own', key: 'log:x' }] });
  assert.deepEqual(planPlanner({ taskQueue: [slot('b', 'd')] }, stubPricer({ b: 0, d: 1 }, { snap: { t: 0.4 } })).buildPlan(model).pricesLater, { t: 0.4, before: [] });
  assert.equal(planPlanner({ taskQueue: [slot('b', 'd')] }, stubPricer({ b: 0, d: 1 })).buildPlan(model).pricesLater, null);
  // review M4: no old estimate, so the slay safety check could not run: the slay option is not plan-priced
  const slayOpt = { kind: 'slay', task: { taskId: 'nope', killTarget: 5, nodeId: 'd' } };
  const asked = [];
  const pr = stubPricer({ b: 0, d: 5 });
  const worth = pr.worth;
  pr.worth = (o, x) => { asked.push(o.kind); return worth(o, x); };
  const sp = planPlanner({ taskQueue: [{ options: [opt('b'), slayOpt], selectedIndex: 0 }], currentTask: null }, pr).buildPlan(model);
  assert.ok(!asked.includes('slay'));
  assert.equal(sp.rows[0].opts[1].value, null);
  assert.match(sp.rows[0].opts[1].planWorth.unpriced, /safety check/);
  assert.equal(sp.pricedByPlan, 1);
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
  const cfg = { ...DEFAULTS, locks: {}, pins: {}, mode: 'value', planPrices: true, save() {} };
  const planner = createRoutePlanner({ conn, cfg, getModel: async () => mm, status() {}, planPrices: () => sim.pricer() });
  const before = planner.buildPlan(mm);
  assert.equal(before.source, 'heuristic'); // no prices yet: the old way, and it says so
  assert.equal(before.planOff, 'no plan prices yet');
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
  // the prices are the account's now: no time passed, nothing done first
  assert.equal(np.t, 0); assert.deepEqual(np.before, []); assert.equal(plan.pricesLater, null);
  // beside each plan value, the old estimate's
  assert.equal(typeof plan.rows[0].opts[0].value.estimate, 'number');
  assert.equal(plan.rows[0].opts[0].value.estimate, plan.rows[0].opts[0].estimate.hours);

  // --- the default: planPrices off. The old estimate picks; the plan's worth is shown beside it and decides nothing
  cfg.planPrices = false;
  const offPlan = planner.buildPlan(mm);
  assert.equal(offPlan.source, 'heuristic');
  assert.equal(offPlan.pricedByPlan, 0); assert.equal(offPlan.planShown, 4); assert.equal(offPlan.planOff, null);
  assert.deepEqual(offPlan.pick, before.pick, 'the picks of the old estimate, as without any prices');
  assert.equal(offPlan.valueHours, before.valueHours);
  for (const r of offPlan.rows) for (const o of r.opts) {
    assert.equal(o.value.plan, undefined);
    assert.equal(o.value.hours, o.estimate.hours); assert.equal(o.extra, before.rows[r.index].opts[o.k].extra);
    assert.equal(typeof o.value.planNet.net, 'number');
  }
  assert.equal(offPlan.rows[0].opts[1].value.planNet.net, plan.rows[0].opts[1].value.net);
  cfg.planPrices = true;

  // --- an option the plan can't price keeps the old estimate's value as it is (review I1: its time is in it once)
  state.taskQueue.push({ options: [fish(7, 'near')], selectedIndex: 0 }); // tier 7 needs level 70: no track
  const fb = planner.buildPlan(mm).rows[2].opts[0];
  assert.match(fb.value.fallback, /no track/);
  assert.equal(fb.value.plan, undefined);
  assert.equal(fb.value.hours, fb.estimate.hours);
  assert.deepEqual(fb.value.parts, fb.estimate.parts);
  assert.equal(fb.value.parts.filter(x => x.label === 'Time').length, 1);
  assert.ok(Math.abs(fb.value.parts.reduce((a, x) => a + x.hours, 0) - fb.value.hours) < 1e-12, 'its parts are its value');
  // its pixels are the old estimate's own (review M3: each scale at its own price of a pixel)
  cfg.planPrices = false;
  const fbOld = planner.buildPlan(mm).rows[2].opts[0];
  cfg.planPrices = true;
  assert.equal(fb.extra, fbOld.extra);
  // and the totals are kept apart: the plan-priced rows, and the row on the old estimate
  const mixed = planner.buildPlan(mm);
  assert.equal(mixed.pricedByEstimate, 1);
  assert.ok(Math.abs(mixed.valueHours - plan.valueHours) < 1e-12);
  assert.equal(mixed.valueHoursEstimate, fb.estimate.hours);
  state.taskQueue.pop();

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

// --- food: the slay tasks picked share the food held -----------------------------------------------------------------
// The fish world of the test above, with stand-in fights: every kill costs 10 HP, the player has 100 HP (so a task of
// 15 kills needs 15 x 10 - 0.9 x 100 = 60 HP of healing), and the food held heals 100.
function foodWorld(stateOverrides = {}) {
  const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
  const ad = { fish: { type: 'gathering', activities: [{ id: 'fish0', tier: 0, level: 1, successXP: 10 }] } };
  const P = (x, y = 0) => ({ x, y });
  const spot = (id, x) => ({ id, type: 'skill', position: P(x), nearestBankId: 'bank', nearestBankDistance: x, nearestBankPath: [P(x), P(0)], activities: ['fish0'] });
  const base = createModel({ nodes: [{ id: 'bank', type: 'bank', position: P(0) }, spot('near', 300), spot('far', 320), spot('denA', 310), spot('denB', 330)], paths: { bankPaths: {} }, encounters: [], items: {}, xpTable, activitiesData: ad });
  const fight = { dmgPerKill: 10, playerHP: 100, maxKills: 19 };
  const mm = { ...base,
    nodeOfOption: o => (o.kind === 'slay' ? o.task.nodeId : base.nodeOfOption(o)),
    combat: { ...base.combat, foods: () => [{ itemId: 'soup', qty: 10, heal: 10 }], bestFight: () => fight },
    valuation: { ...base.valuation, optionValue: (p, o, x) => (o.kind === 'slay' ? { hours: 1, spend: 1, parts: [] } : base.valuation.optionValue(p, o, x)) } };
  const fish = nodeId => ({ kind: 'skill', task: { skill: 'fish', activityId: 'fish0', activityName: 'Fish', quantity: 60, nodeId, tier: 0 } });
  const kill = (taskId, killTarget, killCount = 0) => ({ kind: 'slay', task: { taskId, killTarget, killCount, nodeId: taskId } });
  const state = {
    initialized: true, scrolls: {}, quests: { active: {}, completed: [] }, slayTask: null, currentTask: fish('near').task,
    player: { skills: { fish: { xp: 0, level: 1 } }, pets: {}, capes: {}, unlocks: {}, bank: [], inventory: [], collectionsCount: 0, collectionsTotal: 100 },
    customState: { weights: { skills: {} } }, ...stateOverrides,
  };
  // the plan's nets: by node for skilling, by task id for slay tasks (their stand-in node)
  const plannerOf = (nets, cfgOver = {}) => createRoutePlanner({ conn: { state }, cfg: { ...DEFAULTS, locks: {}, pins: {}, mode: 'value', planPrices: true, ...cfgOver, save() {} }, getModel: async () => mm, status() {}, planPrices: () => stubPricer(nets) });
  return { mm, state, fish, kill, plannerOf };
}
const picked = plan => plan.order.map(i => plan.rows[i].opts[plan.pick[i]].opt).map(o => (o.kind === 'slay' ? o.task.taskId : 'fish'));

test('food: two slay tasks that each fit the food but not together are not both picked; the better one is', () => {
  const w = foodWorld();
  w.state.taskQueue = [{ options: [w.fish('near'), w.kill('denA', 15)], selectedIndex: 0 }, { options: [w.fish('far'), w.kill('denB', 15)], selectedIndex: 0 }];
  const plan = w.plannerOf({ near: 0, far: 0, denA: 5, denB: 6 }).buildPlan(w.mm);
  assert.equal(plan.source, 'plan');
  assert.deepEqual(picked(plan).sort(), ['denB', 'fish']);
  assert.deepEqual(plan.food, { budget: 100, used: 60, short: 0 });
  // with food for both, both
  w.mm.combat.foods = () => [{ itemId: 'soup', qty: 12, heal: 10 }];
  const both = w.plannerOf({ near: 0, far: 0, denA: 5, denB: 6 }).buildPlan(w.mm);
  assert.deepEqual(picked(both).sort(), ['denA', 'denB']);
  assert.deepEqual(both.food, { budget: 120, used: 120, short: 0 });
});

test('food: a slay task ticked in the game does not shut out a better one (the picks share the food, not the ticks)', () => {
  const w = foodWorld();
  w.state.taskQueue = [{ options: [w.fish('near'), w.kill('denA', 15)], selectedIndex: 1 }, { options: [w.fish('far'), w.kill('denB', 15)], selectedIndex: 0 }];
  const plan = w.plannerOf({ near: 0, far: 0, denA: 1, denB: 6 }).buildPlan(w.mm);
  assert.deepEqual(picked(plan).sort(), ['denB', 'fish']);
  assert.equal(plan.rows[1].opts[1].value.unsafe, undefined);
});

test('food: the slay task running counts first, kill by kill left and without the HP held (it is not known)', () => {
  // 8 kills left of the running task: 80 HP of the 100 held, so 20 are left and no 15-kill task fits
  const w = foodWorld({ currentTask: null, slayTask: { active: { taskId: 'denA', killTarget: 20, killCount: 12, nodeId: 'denA' } } });
  w.state.taskQueue = [{ options: [w.fish('near'), w.kill('denA', 15)], selectedIndex: 0 }, { options: [w.fish('far'), w.kill('denB', 11)], selectedIndex: 0 }];
  const plan = w.plannerOf({ near: 0, far: 0, denA: 5, denB: 6 }).buildPlan(w.mm);
  // 11 kills need 20: that one fits, the 15-kill one is marked
  assert.deepEqual(picked(plan).sort(), ['denB', 'fish']);
  assert.deepEqual(plan.food, { budget: 20, used: 20, short: 0 });
  const out = plan.rows[0].opts[1].value;
  assert.ok(out.unsafe && out.noFood);
  assert.match(out.parts[0].label, /needs ~60 HP of healing, 20 left/);
});

test('food: a row locked to a slay task the food cannot cover is said, and no other slay task is added to it', () => {
  const w = foodWorld();
  w.mm.combat.foods = () => [{ itemId: 'soup', qty: 7, heal: 10 }];
  w.state.taskQueue = [{ options: [w.kill('denA', 17)], selectedIndex: 0 }, { options: [w.fish('far'), w.kill('denB', 10)], selectedIndex: 0 }];
  const plan = w.plannerOf({ near: 0, far: 0, denA: 5, denB: 6 }).buildPlan(w.mm);
  assert.deepEqual(picked(plan).sort(), ['denA', 'fish']);
  assert.deepEqual(plan.food, { budget: 70, used: 80, short: 10 });
});
