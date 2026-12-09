import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimApp, simContext, accountSnapshot } from '../src/app/simApp.js';
import { createAutoMode } from '../src/app/autoMode.js';
import { leverCost } from '../src/core/points.js';
import { realisticAccount } from './realistic-account.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

function fakeConn(p, customState) {
  const ls = [];
  return {
    state: { initialized: true, player: p, customState },
    onMessage(fn) { ls.push(fn); return () => { const i = ls.indexOf(fn); if (i >= 0) ls.splice(i, 1); }; },
    emit(type, d) { for (const fn of ls.slice()) fn(type, d); },
  };
}
const fakeKnowledge = (yields = {}, scrollSteps = {}) => ({ data: () => ({ yields }), fortress: () => ({ runs: [], odds: {}, curve: {} }), scrollSteps: () => scrollSteps });

// (panels: false puts Barter below 10, so a first solve is not made a second time for its panels' prices: the tests
// that count solves)
function setup({ panels = true, ...opts } = {}) {
  const R = realisticAccount();
  if (!panels) R.p.skills.barter = { level: 9, xp: 0 };
  const conn = fakeConn(R.p, { weights: { skills: { luck: 3, fish: 1 } }, totalSkillCredits: 40 });
  const knowledge = fakeKnowledge({ 'plunder:plunder10': { n: 40, items: { gold: 2000 } } });
  const rewards = { status: () => ({ thanksReady: false, thanksIn: 5 }) };
  const app = createSimApp({ conn, getModel: () => Promise.resolve(R.m), knowledge, rewards, pollMs: 0, ...opts });
  return { R, conn, knowledge, app };
}

test('simContext: levers, lever budget, no recorded gold, Thank You timing; no Fortify override, no goals', () => {
  const R = realisticAccount();
  const conn = fakeConn(R.p, { weights: { skills: { luck: 3, fish: -2, cook: 0 } }, totalSkillCredits: 40 });
  const sst = { 3: { travelPerHeldHour: 0.5, discoverSteps: 4, n: 6, heldHours: 4 } };
  const knowledge = fakeKnowledge({ 'plunder:plunder10': { n: 40, items: { gold: 2000 } }, 'plunder:plunder3': { n: 2, items: { gold: 10 } }, 'fish:fish1': { n: 50, items: { fish: 50 } } }, sst);
  const ctx = simContext({ m: R.m, conn, knowledge, rewards: { status: () => ({ thanksReady: false, thanksIn: 5 }) } });
  assert.deepEqual(ctx.levers, { luck: 3, fish: -2, cook: 0 });
  assert.equal(ctx.leverBudget, leverCost(3) + leverCost(-2) + leverCost(0) + 40);
  assert.equal(ctx.measured.goldPerAction, undefined); // gold is never read from the recordings (rates.js: published figures)
  assert.equal(ctx.measured.fortify, undefined);
  assert.deepEqual(ctx.measured.scrollSteps, sst); // passed through for a later task (the simulator ignores it today)
  assert.equal(ctx.fortressCal, null); // no lobby recorded
  assert.equal(ctx.thanksInHours, 5);
  assert.equal(ctx.goals, undefined);
  assert.equal(ctx.ad, R.m.skilling.getActivitiesData());
  // ready now: 0; unknown: left out (simulate's default)
  assert.equal(simContext({ m: R.m, conn, knowledge, rewards: { status: () => ({ thanksReady: true, thanksIn: 0 }) } }).thanksInHours, 0);
  assert.equal('thanksInHours' in simContext({ m: R.m, conn, knowledge, rewards: { status: () => ({ thanksReady: false, thanksIn: 0 }) } }), false);
  // no point settings yet: no lever budget (no lever moves), no levers
  const c2 = simContext({ m: R.m, conn: fakeConn(R.p, null), knowledge });
  assert.equal(c2.leverBudget, undefined);
  assert.deepEqual(c2.levers, {});
  // Task 7i: the recorded task inputs and outputs, so the bank's raws count as stock; none recorded: left out
  assert.equal(ctx.measured.recipes, undefined);
  const recipes = { 'smith:smith2': { input: 'tin_ore', output: 'tin_bar', type: 'processing' } };
  const kr = { ...knowledge, data: () => ({ yields: {}, recipes }) };
  assert.equal(simContext({ m: R.m, conn, knowledge: kr }).measured.recipes, recipes);
  // Task 7i fix 1 (Ruling AL): the processing inputs used per action; none recorded: left out
  assert.equal(ctx.measured.inputUse, undefined);
  const iu = { 'smith:2': { perSuccess: 0.9, perFail: 0.4, n: 120, nSuccess: 80, nFail: 40 } };
  assert.deepEqual(simContext({ m: R.m, conn, knowledge: { ...knowledge, inputUse: () => iu } }).measured.inputUse, iu);
  assert.equal(simContext({ m: R.m, conn, knowledge: { ...knowledge, inputUse: () => ({}) } }).measured.inputUse, undefined);
});

test('simContext: a recorded Fortress lobby gives the measured run model', () => {
  const R = realisticAccount();
  const conn = fakeConn(R.p, null);
  const knowledge = { data: () => ({ yields: {} }), fortress: () => ({ runs: [], odds: {}, curve: {}, lobby: { you: 10, clone: 9, bag: 28 } }) };
  const ctx = simContext({ m: R.m, conn, knowledge });
  assert.ok(ctx.fortressCal && ctx.fortressCal.measured);
});

test('the account snapshot carries the gold held in the bank and bag', async () => {
  const R = realisticAccount();
  const p = { ...R.p, bank: [{ itemId: 'gold', qty: 1000 }, { itemId: 'x', qty: 3 }], inventory: [{ itemId: 'gold', qty: 234 }, null] };
  assert.equal(accountSnapshot(p).gold, 1234);
  assert.notEqual(accountSnapshot(p), p);
  assert.equal(p.gold, undefined, 'the live player is not changed');
});

test('autoMode: a failed step whose label is a function logs the label, not its source', async () => {
  const intervals = [];
  const win = { setInterval: (f) => { intervals.push(f); return 1; }, clearInterval: () => {} };
  const cfg = { autoRun: true, mode: 'value', locks: {} };
  const planner = { isRunning: () => false, filledSlots: () => [], buildPlan: () => ({ same: true }), execute: async () => {} };
  const levers = { isBusy: () => true, suggest: () => null };
  const talents = { apply: async () => { throw new Error('boom'); }, unconfirmed: 0 };
  const auto = createAutoMode({ win, conn: { state: { initialized: true }, onMessage: () => {} }, cfg, planner, levers, talents, getModel: async () => ({ slotSig: () => '' }), status: () => {} });
  await sleep(50); // sync() ran the first tick
  const line = auto.log().find(l => /failed/.test(l));
  assert.ok(line, 'failure logged');
  assert.doesNotMatch(line, /=>/);
  assert.match(line, /Talents.*failed: boom/);
});

// --- Task LP: the plan's prices now ---------------------------------------------------------------------------------
test('live prices: off unless asked for; on the Automator\'s triggers, one request for a burst; cached by the state', async () => {
  const jobs = [];
  const snap = { t: 0, finish: 12, prices: { xp: { fish: 0.001 }, luck: 0, gold: 0, log: {}, pool: {}, row: {} }, walk: { v: 10, B: 28 }, time: {}, stock: {}, acts: {}, mobs: {}, rent: {}, queue: null };
  const engine = { stop() {}, now: async job => { jobs.push(job); return snap; } };
  let on = false;
  const { app, conn } = setup({ engine, livePrices: () => on, nowDebounceMs: 20, panels: false });
  try {
    conn.emit('task_complete');
    await sleep(60);
    assert.equal(jobs.length, 0, 'off: nothing is asked of the worker');
    assert.equal(app.getNowPrices(), null);
    assert.equal(app.pricer(), null);
    on = true;
    for (let i = 0; i < 5; i++) conn.emit(i % 2 ? 'bank_update' : 'task_complete');
    await sleep(80);
    assert.equal(jobs.length, 1, 'a burst is one request');
    assert.ok(jobs[0].p && jobs[0].ctx && typeof jobs[0].p.gold === 'number');
    const np = app.getNowPrices();
    assert.equal(np.source, 'plan'); assert.equal(np.finishHours, 12); assert.equal(np.prices, snap.prices); assert.ok(np.at instanceof Date);
    assert.ok(app.pricer() && app.pricer().snap === snap);
    // the same state: the trigger costs a signature, not a simulation
    conn.emit('task_complete');
    await sleep(80);
    assert.equal(jobs.length, 1);
    // a message the Automator does not update on is not a trigger
    conn.state.player.collectionsCount = (conn.state.player.collectionsCount || 0) + 1;
    conn.emit('action_result');
    await sleep(60);
    assert.equal(jobs.length, 1);
    // the state moved (a log entry): the next trigger asks again
    conn.emit('collection_unlocked');
    await sleep(80);
    assert.equal(jobs.length, 2);
    // the goals and the task queue's weights are part of the state (review I4): a Task Weights change asks again
    conn.state.customState = { ...(conn.state.customState || {}), weights: { skills: { fish: 3 } }, slayData: { tierEncounters: {} } };
    conn.emit('task_complete');
    await sleep(80);
    assert.equal(jobs.length, 3);
    assert.ok(jobs[2].ctx.taskQueue);
    conn.state.customState = { ...conn.state.customState, weights: { skills: { fish: 4 } } };
    conn.emit('task_complete');
    await sleep(80);
    assert.equal(jobs.length, 4, 'another weight, another state');
    // a failure leaves no prices (the last ones were another state's) and says why; listeners are told
    let told = 'unset';
    app.onNowPrices(x => { told = x; });
    let fails = 0;
    engine.now = async () => { fails++; throw new Error('worker gone'); };
    conn.state.player.collectionsCount++;
    await app.refreshNow();
    assert.match(app.nowError(), /worker gone/);
    assert.equal(app.getNowPrices(), null);
    assert.equal(app.pricer(), null);
    assert.equal(told, null);
    // the same failed state is not asked again on a trigger; an explicit refresh, or a new state, asks
    conn.emit('task_complete');
    await sleep(80);
    assert.equal(fails, 1);
    engine.now = async () => ({ error: 'the plan has no split from here' });
    await app.refreshNow();
    assert.match(app.nowError(), /no split/);
    assert.equal(app.pricer(), null);
    engine.now = async job => { jobs.push(job); return snap; };
    conn.state.player.collectionsCount++;
    conn.emit('task_complete');
    await sleep(80);
    assert.equal(app.nowError(), null);
    assert.ok(app.pricer() && app.pricer().snap === snap);
    assert.equal(typeof app.pricer().stock, 'function');
    // switched off again: no pricer (the planner goes back to the old estimate)
    on = false;
    assert.equal(app.pricer(), null);
  } finally { app.stop(); }
});

test('live prices: a solve hands its prices to the next one for its Barter panels; the first is made once more with its own', async () => {
  const jobs = [];
  const snap = { t: 0, finish: 12, prices: { xp: { fish: 0.001, barter: 0.002, mine: 0.5 }, luck: 0, gold: 0, log: {}, pool: { 'raw:fish:t0': 0.01 }, row: {} }, stage: { next: { priced: ['mine'], pools: { 'raw:fish:t0': 0.5, 'raw:farm:t0': 0.003 }, need: { 'raw:fish:t0': 5, 'raw:forage:t1': 7 } } }, need: { 'raw:fish:t0': 40 }, walk: { v: 10, B: 28 }, time: {}, stock: {}, acts: {}, mobs: {}, rent: {}, queue: null };
  const engine = { stop() {}, now: async job => { jobs.push(job); return snap; } };
  const { app, conn } = setup({ engine, livePrices: () => true, nowDebounceMs: 10 });
  try {
    // panels not open (Barter below 10): one solve, nothing to price
    conn.state.player.skills.barter = { level: 9, xp: 1000 };
    await app.refreshNow();
    await sleep(60);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].ctx.panelPrices, undefined);
    // the next state's solve gets the last solve's prices: today's own (the XP price the stage after lent is left out)
    conn.state.player.collectionsCount = (conn.state.player.collectionsCount || 0) + 1;
    await app.refreshNow();
    await sleep(60);
    assert.equal(jobs.length, 2);
    // and for the pools today's stage puts no price on, the stage after's price; its draw is kept too
    assert.deepEqual(jobs[1].ctx.panelPrices, { prices: { ...snap.prices, xp: { fish: 0.001, barter: 0.002 }, pool: { 'raw:fish:t0': 0.01, 'raw:farm:t0': 0.003 } }, finish: 12, need: { 'raw:fish:t0': 45, 'raw:forage:t1': 7 }, later: { gold: null } });
  } finally { app.stop(); }
  // panels open and no solve before: the first solve has no prices for them, so it is made once more with its own
  const jobs2 = [];
  const engine2 = { stop() {}, now: async job => { jobs2.push(job); return snap; } };
  const s2 = setup({ engine: engine2, livePrices: () => true, nowDebounceMs: 10 });
  try {
    s2.conn.state.player.skills.barter = { level: 10, xp: 2000 };
    await s2.app.refreshNow();
    await sleep(80);
    assert.equal(jobs2.length, 2);
    assert.equal(jobs2[0].ctx.panelPrices, undefined);
    assert.equal(jobs2[1].ctx.panelPrices.finish, 12);
    // and then the state is cached as before
    s2.conn.emit('task_complete');
    await sleep(60);
    assert.equal(jobs2.length, 2);
  } finally { s2.app.stop(); }
  // the boosts pass brings the most a gold can be worth late in the game: the windows count their buys at it
  // (barter.js LATE_GOLD_NOTE), so the solve is made once more with it, and not again while it stays the same
  const jobs3 = [];
  const engine3 = { stop() {}, now: async job => { jobs3.push(job); return snap; }, boosts: async () => { await sleep(60); return { base: null, list: [], later: null, bounds: { gold: 0.00003, luck: 0.001 } }; } };
  const s3 = setup({ engine: engine3, livePrices: () => true, nowDebounceMs: 10 });
  try {
    s3.conn.state.player.skills.barter = { level: 10, xp: 2000 };
    await s3.app.refreshNow();
    await sleep(250);
    assert.deepEqual(jobs3.map(j => j.ctx.panelPrices && j.ctx.panelPrices.later), [undefined, { gold: null }, { gold: 0.00003 }]);
    s3.conn.emit('task_complete');
    await sleep(80);
    assert.equal(jobs3.length, 3);
  } finally { s3.app.stop(); }
});

test('live prices need the solve\'s worker: without one nothing is worked out on this thread', async () => {
  const { app, conn } = setup({ livePrices: () => true, nowDebounceMs: 5 });
  try {
    conn.emit('task_complete');
    await sleep(40);
    assert.equal(app.getNowPrices(), null);
    assert.equal(app.pricer(), null);
  } finally { app.stop(); }
});

// --- Boost values: the missing unlock drops' worth, worked out after the solve of today's state ------------------------
test('boosts: valued once per state after the live prices, on the snapshot the picks read, and gone once collected', async () => {
  const R = realisticAccount();
  const m2 = Object.assign(Object.create(R.m), {
    items: { ...R.m.items, test_lantern: { name: 'Test Lantern', type: 'unlock', unlockType: 'tool', unlockSkill: 'all_skills' } },
    encounters: [{ taskId: 'test_slime', rareDrops: [{ itemId: 'test_lantern', oneInChance: 500 }] }],
  });
  const fig = { hoursPerUnit: 0.005, hour: {}, task: {}, uses: {}, pools: { hour: {}, task: {} } };
  const mk = () => ({ t: 0, finish: 100, prices: { xp: {}, luck: 0, gold: 0, log: {}, pool: {}, row: {} }, walk: null, time: {}, stock: {}, acts: {}, mobs: { test_slime: { chance: 0, range: { min: 20, max: 60 }, rollsPerKill: 1, n: fig, l: fig } }, rolls: { test_slime: 40 }, rent: {}, queue: null });
  const nows = [], jobs = [];
  const engine = {
    stop() {},
    now: async job => { nows.push(job); return mk(); },
    boosts: async job => { jobs.push(job); return { base: 100, list: [{ key: 'log:test_slime:test_lantern', taskId: 'test_slime', itemId: 'test_lantern', oneIn: 500, bucket: 'tools', name: 'Test Lantern', worth: 40, rollsPerKill: 1, hoursToGet: 2.5, lossPerHour: 0.4, hazard: 0.08, hoursUntil: 12.5, dropWorth: 5 }] }; },
  };
  const { app, conn } = setup({ engine, livePrices: () => true, nowDebounceMs: 5, getModel: () => Promise.resolve(m2), panels: false });
  try {
    let told = 0;
    app.onBoosts(() => { told++; });
    assert.equal(app.getBoosts(), null);
    conn.emit('task_complete');
    await sleep(60);
    assert.equal(nows.length, 1); assert.equal(jobs.length, 1); assert.equal(told, 1);
    // the job is the account, the context and the solve's fights
    assert.ok(jobs[0].p && jobs[0].ctx && jobs[0].snap.mobs.test_slime && jobs[0].snap.rolls);
    const b = app.getBoosts();
    assert.equal(b.list.length, 1); assert.equal(b.list[0].worth, 40); assert.equal(b.base, 100); assert.equal(b.busy, false);
    // the picks read it: a slime task's worth counts the chance of the drop times what a drop now saves
    const w = app.pricer().worth({ kind: 'slay', task: { taskId: 'test_slime', killTarget: 50 } });
    assert.ok(Math.abs(w.terms['boost:test_lantern'] - (1 - Math.pow(499 / 500, 50)) * 5) < 1e-12);
    // a new solve of a state the boosts do not depend on (the bank) keeps them: no second pass
    conn.state.player.rerollCredits = (conn.state.player.rerollCredits || 0) + 1000;
    conn.emit('task_complete');
    await sleep(60);
    assert.equal(nows.length, 2); assert.equal(jobs.length, 1);
    assert.equal(app.pricer().snap.boosts.list.length, 1);
    // collected: it leaves the snapshot at once, and nothing is left to value
    const p = conn.state.player;
    p.collections = { ...(p.collections || {}), test_slime: { test_lantern: 1 } };
    p.unlocks = { ...(p.unlocks || {}), tools: { ...((p.unlocks || {}).tools || {}), test_lantern: true } };
    p.collectionsCount = (p.collectionsCount || 0) + 1;
    conn.emit('collection_unlocked');
    await sleep(60);
    // (the worker is still asked with no candidate left: its answer carries the late-game price bounds)
    assert.equal(nows.length, 3); assert.equal(jobs.length, 2);
    assert.deepEqual(app.getBoosts().list, []);
    assert.equal(app.pricer().worth({ kind: 'slay', task: { taskId: 'test_slime', killTarget: 50 } }).terms['boost:test_lantern'], undefined);
  } finally { app.stop(); }
});

// --- Talents: the plan asked of the solve's worker, kept per trees, levels and the re-specs to weigh ----------------
test('talents: asked of the worker once per state, with the solve\'s price of a credit; pending until it answers', async () => {
  const R = realisticAccount();
  const mk = () => ({ t: 0, finish: 100, prices: { xp: {}, luck: 0, gold: 0, log: {}, pool: { 'q:credits': 0.25 }, row: {} }, walk: null, time: {}, stock: {}, acts: {}, mobs: {}, rolls: {}, rent: {}, queue: null });
  const jobs = [];
  const engine = {
    stop() {}, boosts: async () => ({ base: null, list: [] }),
    now: async () => mk(),
    talents: async job => { jobs.push(job); await sleep(5); return { base: 100, solves: 1, trees: { fortify: { refunds: [], allocations: ['n1'] } } }; },
  };
  const { app, conn } = setup({ engine, livePrices: () => true, nowDebounceMs: 5, getModel: () => Promise.resolve(R.m) });
  try {
    let told = 0;
    app.onTalents(() => { told++; });
    assert.equal(app.talents({ fortify: true }), null, 'no solve of today\'s state yet');
    conn.emit('task_complete');
    await sleep(60);
    assert.deepEqual(app.talents({ fortify: true }), { state: 'pending' });
    assert.deepEqual(app.talents({ fortify: true }), { state: 'pending' });
    await sleep(30);
    assert.equal(jobs.length, 1); assert.equal(told, 1);
    assert.equal(jobs[0].creditHours, 0.25);
    assert.deepEqual(jobs[0].respec, { delve: false, fortify: true });
    assert.ok(jobs[0].p && jobs[0].ctx);
    const r = app.talents({ fortify: true });
    assert.equal(r.state, 'ready'); assert.equal(r.creditHours, 0.25);
    assert.deepEqual(r.plan.trees.fortify.allocations, ['n1']);
    // another question (no re-spec weighed), or other trees: asked again
    assert.deepEqual(app.talents({}), { state: 'pending' });
    await sleep(30);
    assert.equal(jobs.length, 2);
    conn.state.player.raidTrees = { fortify: { allocated: ['n1'] } };
    assert.deepEqual(app.talents({}), { state: 'pending' });
    await sleep(30);
    assert.equal(jobs.length, 3); assert.equal(app.talents({}).state, 'ready');
  } finally { app.stop(); }
});
