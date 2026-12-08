import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimApp, simContext, groupBlocking, describeStep, trackName, accountSnapshot } from '../src/app/simApp.js';
import { createAutoMode } from '../src/app/autoMode.js';
import { simPlanHtml } from '../src/ui/panel.js';
import { searchPlan } from '../src/core/sim/optimize.js';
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

function setup(opts = {}) {
  const R = realisticAccount();
  const conn = fakeConn(R.p, { weights: { skills: { luck: 3, fish: 1 } }, totalSkillCredits: 40 });
  const knowledge = fakeKnowledge({ 'plunder:plunder10': { n: 40, items: { gold: 2000 } } });
  const rewards = { status: () => ({ thanksReady: false, thanksIn: 5 }) };
  const app = createSimApp({ conn, getModel: () => Promise.resolve(R.m), knowledge, rewards, searchOpts: { maxCandidates: 2, seed: 1 }, pollMs: 0, ...opts });
  return { R, conn, knowledge, app };
}

test('getPlan is null before the first solve; after solveNow it has a finish date or says what is unknown', async () => {
  const { app } = setup();
  try {
    assert.equal(app.getPlan(), null);
    await app.solveNow();
    const plan = app.getPlan();
    assert.ok(plan);
    assert.ok(plan.finishAt instanceof Date || plan.unknown.length > 0);
    // no Fortress lobby recorded: the Fortress log can't be priced, so the finish is null and never Infinity
    assert.equal(plan.finishAt, null);
    assert.ok(plan.blocking.length > 0);
    assert.ok(plan.next.length <= 10);
    assert.ok(plan.next.length > 0);
    for (const e of plan.next) assert.ok(Number.isFinite(e.t));
  } finally { app.stop(); }
});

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

test('poll: the bank materials the plan draws on restart the search when a count halves or doubles (M5, N4); drift and other items do not', async () => {
  const { app, knowledge, conn } = setup({ debounceMs: 0 });
  // the realistic bank holds 318 shrimp: a recorded Cook recipe makes them a raw pool, which the plan draws on
  knowledge.data = () => ({ yields: { 'plunder:plunder10': { n: 40, items: { gold: 2000 } } }, recipes: { 'cook:cook1': { input: 'shrimp', output: 'cooked_shrimp' } } });
  const bank = conn.state.player.bank, shrimp = bank.find(x => x.itemId === 'shrimp');
  try {
    await app.solveNow();
    const n0 = app.getPlan().search;
    // drift within the power-of-2 bucket [256, 512): no restart (300 and 450 crossed a 2-significant-figure boundary)
    for (const q of [321, 300, 450, 256, 511]) {
      shrimp.qty = q;
      app.poll();
      await sleep(20); await app.idle();
      assert.equal(app.getPlan().search, n0, 'shrimp ' + q);
    }
    bank.find(x => x.itemId === 'perch').qty = 5000; // no recipe reads it
    // cooked shrimp is a product pool: no split draws on it, so its count never restarts the search
    bank.push({ itemId: 'cooked_shrimp', qty: 1000 });
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0);
    bank[bank.length - 1].qty = 3;
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0);
    shrimp.qty = 40;
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0 + 1);
    // the inputs per action count once a class is used (50 actions), to 2 significant figures
    knowledge.inputUse = () => ({ 'cook:1': { perSuccess: 0.9, perFail: 1, n: 60, nSuccess: 49, nFail: 11 } });
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0 + 1);
    knowledge.inputUse = () => ({ 'cook:1': { perSuccess: 0.9, perFail: 1, n: 61, nSuccess: 50, nFail: 11 } });
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0 + 2);
  } finally { app.stop(); }
});

test('simContext: a recorded Fortress lobby gives the measured run model', () => {
  const R = realisticAccount();
  const conn = fakeConn(R.p, null);
  const knowledge = { data: () => ({ yields: {} }), fortress: () => ({ runs: [], odds: {}, curve: {}, lobby: { you: 10, clone: 9, bag: 28 } }) };
  const ctx = simContext({ m: R.m, conn, knowledge });
  assert.ok(ctx.fortressCal && ctx.fortressCal.measured);
});

test('a burst of level-ups and log entries restarts the search once, from the last best policy', async () => {
  const { app, conn } = setup({ debounceMs: 30 });
  try {
    await app.solveNow();
    const n0 = app.getPlan().search;
    let changes = 0;
    app.onChange(() => changes++);
    conn.emit('level_up', {});
    conn.emit('collection_unlocked', {});
    conn.emit('level_up', {});
    conn.emit('action', {}); // not a trigger
    await sleep(60);
    await app.idle();
    assert.equal(app.getPlan().search, n0 + 1);
    assert.ok(changes >= 1);
  } finally { app.stop(); }
});

test('a new measurement restarts the search when polled', async () => {
  const { app, knowledge } = setup({ debounceMs: 0 });
  try {
    await app.solveNow();
    const n0 = app.getPlan().search;
    app.poll(); // nothing changed
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0);
    // recorded gold is not a measurement the plan reads (rates.js: the game's published figures)
    knowledge.data = () => ({ yields: { 'plunder:plunder10': { n: 80, items: { gold: 6000 } } } });
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0);
    // a newly learned recipe is
    knowledge.data = () => ({ yields: {}, recipes: { 'cook:shrimp': { input: 'raw_shrimp', output: 'shrimp' } } });
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0 + 1);
  } finally { app.stop(); }
});

test('poll: held-scroll hours and small gold drifts do not restart; a new scroll step does', async () => {
  const { app, knowledge } = setup({ debounceMs: 0 });
  try {
    let sst = { 2: { travelPerHeldHour: 0.25, discoverSteps: 1, n: 2, heldHours: 4 } };
    knowledge.scrollSteps = () => sst;
    await app.solveNow();
    const n0 = app.getPlan().search;
    sst = { 2: { travelPerHeldHour: 0.2, discoverSteps: 1, n: 2, heldHours: 5 } }; // time passes, nothing new
    knowledge.data = () => ({ yields: { 'plunder:plunder10': { n: 41, items: { gold: 2050 } } } }); // same 50 per action
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0);
    sst = { 2: { travelPerHeldHour: 0.4, discoverSteps: 1, n: 3, heldHours: 5 } };
    app.poll();
    await sleep(20); await app.idle();
    assert.equal(app.getPlan().search, n0 + 1);
  } finally { app.stop(); }
});

test('the account snapshot carries the gold held in the bank and bag', async () => {
  const R = realisticAccount();
  const p = { ...R.p, bank: [{ itemId: 'gold', qty: 1000 }, { itemId: 'x', qty: 3 }], inventory: [{ itemId: 'gold', qty: 234 }, null] };
  assert.equal(accountSnapshot(p).gold, 1234);
  assert.notEqual(accountSnapshot(p), p);
  assert.equal(p.gold, undefined, 'the live player is not changed');
});

test('the search runs in slices: control returns to the event loop between steps', async () => {
  const { app } = setup({ searchOpts: { maxCandidates: 4, seed: 1 } });
  try {
    await app.solveNow();
    assert.equal(app.getPlan().done, false, 'solveNow returns after the first plan; the rest runs in slices');
    let ticks = 0;
    const iv = setInterval(() => ticks++, 0);
    await app.idle();
    clearInterval(iv);
    assert.ok(ticks >= 1, 'timer ran while searching');
    assert.equal(app.getPlan().done, true);
  } finally { app.stop(); }
});

test('groupBlocking: log entries with the same reason are one line; others stay as they are', () => {
  const g = groupBlocking([
    'log log:a:x: no known track drops it',
    'log log:b:y: no known track drops it (fight:b: needs Slay 50)',
    'log pet:fish: no known track drops it',
    'chaos dungeon drops: record the odds from a Chaos run',
    'combat:range:strength: no safe fight at your Slay level and gear',
  ]);
  assert.equal(g.length, 3);
  assert.equal(g[0].text, '3 log entries: no known track drops them');
  assert.equal(g[0].items.length, 3);
  assert.equal(g[1].text, 'chaos dungeon drops: record the odds from a Chaos run');
  assert.equal(g[2].text, 'combat:range:strength: no safe fight at your Slay level and gear');
  assert.equal(groupBlocking(['log pet:fish: no known track drops it'])[0].text, 'log pet:fish: no known track drops it');
});

test('describeStep: timeline entries in plain words', () => {
  assert.equal(describeStep({ t: 1, kind: 'level', detail: { skill: 'vigor', level: 18 } }), 'Vigor reaches level 18');
  assert.equal(describeStep({ t: 1, kind: 'goal', detail: { skill: 'fish' } }), 'Fish goal reached');
  assert.equal(describeStep({ t: 1, kind: 'cap', detail: { skill: 'fish' } }), 'Fish hits the 500M XP cap');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'train', target: 'slay', level: 50, track: 'combat:melee:accuracy' } }), 'Train Slay to level 50 (Melee, accuracy XP)');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'train', target: 'fish', level: 40, track: 'skill:fish:t4' } }), 'Train Fish to level 40 (Fish at tier 4)');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'train', target: 'slay', level: 50, end: true } }), 'Stop training Slay');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'farm', target: 'pet:fish', track: 'skill:fish:t0' } }), 'Farm the Fish pet (Fish at tier 0)');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'farm', target: 'pet:alms', track: 'skill:fish:t2', wait: true } }), 'Wait for Thank You claims to give the Alms pet (Fish at tier 2)');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'farm', target: 'log:feeble_acid_slime:x', track: 'fight:feeble_acid_slime' } }, { items: { x: { name: 'Slime Gem' } }, encounters: [{ taskId: 'feeble_acid_slime', name: 'Feeble Acid Slime' }] }), 'Farm Slime Gem (Fight Feeble Acid Slime)');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'farm', target: 'log:raid_feeble:x', track: 'delve:feeble', auto: true } }, { items: {}, raids: { list: [{ id: 'feeble', name: 'Feeble Dungeon' }] } }), 'Farm log:raid_feeble:x (Feeble Dungeon raids)');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'farm', target: 'x', track: 'fortify' } }), 'Farm x (Fortress runs)');
  assert.equal(describeStep({ t: 1, kind: 'own', detail: { key: 'tools:fish_lucky', luckXp: 100 } }), 'New log entry: tools:fish_lucky');
  assert.equal(describeStep({ t: 1, kind: 'own', detail: { key: 'shiny:fish' } }), 'New log entry: the shiny Fish pet');
  assert.equal(describeStep({ t: 1, kind: 'cape', detail: { key: 'fish:skillCape' } }), 'New cape: Fish skill cape');
  assert.equal(describeStep({ t: 1, kind: 'cape', detail: { key: 'fish:trimmedCape' } }), 'New cape: Fish trimmed cape');
  assert.equal(describeStep({ t: 1, kind: 'thanks', detail: { claims: 2, almsXp: 2000, gold: 2000 } }), 'Claim the Thank You reward ×2 (+2,000 Alms XP, +2,000 gold)');
  assert.equal(describeStep({ t: 1, kind: 'finish', detail: {} }), 'Finished');
  assert.equal(describeStep({ t: 1, kind: 'stock', detail: { pool: 'raw:mine:t3', empty: true } }), 'Out of Mine tier 3 raws');
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'train', target: 'smith', level: 40, track: 'skill:smith:t3:scrap' } }), 'Train Smith to level 40 (Smith at tier 3 on Scrap)');
  // Ruling AM: a train on the chain's split
  assert.equal(describeStep({ t: 1, kind: 'detour', detail: { kind: 'train', target: 'smith', level: 40, track: 'chain:smith' } }), 'Train Smith to level 40 (Smith with Mine feeding it)');
  // an item the model names
  assert.equal(describeStep({ t: 1, kind: 'own', detail: { key: 'log:m:x' } }, { items: { x: { name: 'Shiny X' } } }), 'New log entry: Shiny X');
  assert.equal(trackName('skill:fish'), 'Fish');
  assert.equal(trackName('combat:magic:strength'), 'Magic, strength XP');
  assert.equal(trackName('quests'), 'Quests');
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

test('simPlanHtml: finish date, or "Not solvable yet" with the priced finish; blocking grouped; next steps', () => {
  assert.match(simPlanHtml(null, 'searching'), /Working out the whole-game plan/);
  const base = { tried: 12, unknown: ['unmodelled: bounty seal'], blocking: [], next: [{ t: 2, kind: 'level', detail: { skill: 'vigor', level: 18 } }] };
  const solved = simPlanHtml({ ...base, finishHours: 100, partialFinishHours: 100, finishAt: new Date(2027, 0, 5), partialAt: new Date(2027, 0, 5) }, 'done');
  assert.match(solved, /Finish: <b>/);
  assert.match(solved, /2027/);
  assert.match(solved, /in 2\.0 h: Vigor reaches level 18/);
  assert.match(solved, /Left out of the model.*: 1 item/);
  const blocked = ['log a:x: no known track drops it', 'log b:y: no known track drops it', 'chaos dungeon drops: record the odds from a Chaos run'];
  const part = simPlanHtml({ ...base, blocking: blocked, unknown: blocked, finishHours: null, partialFinishHours: 300, finishAt: null, partialAt: new Date(2027, 1, 1) }, 'searching');
  assert.match(part, /Not solvable yet/);
  assert.match(part, /everything priced done by <b>/);
  assert.match(part, /2 log entries: no known track drops them/);
  assert.match(part, /chaos dungeon drops/);
  assert.match(part, /still searching/);
  assert.doesNotMatch(part, /Left out of the model/);
  assert.doesNotMatch(part, /Infinity|NaN/);
});

test('a step that throws stops the search with a warning and a "Search stopped" status the panel shows', async () => {
  const { app } = setup({ searchOpts: { maxCandidates: 4, seed: 1 } });
  const realStep = searchPlan.step, realWarn = console.warn;
  let warned = 0, calls = 0;
  console.warn = () => { warned++; };
  searchPlan.step = st => { if (++calls > 1) throw new Error('boom'); return realStep(st); };
  try {
    await app.solveNow();
    await app.idle();
    assert.ok(warned >= 1);
    assert.equal(app.status(), 'Search stopped: boom');
    assert.ok(app.getPlan());
    assert.match(simPlanHtml(app.getPlan(), app.status()), /Search stopped: boom/);
  } finally { searchPlan.step = realStep; console.warn = realWarn; app.stop(); }
});

test('duty cycle: no second step starts once the slice is past sliceMs, and the next slice waits as long as this one worked', async () => {
  const { app } = setup({ sliceMs: 1, searchOpts: { maxCandidates: 4, seed: 1 } });
  const realStep = searchPlan.step, realST = globalThis.setTimeout;
  let steps = 0;
  const delays = [];
  searchPlan.step = st => { steps++; const t = Date.now(); while (Date.now() - t < 5); return realStep(st); };
  globalThis.setTimeout = (f, ms, ...a) => { delays.push(ms); return realST(f, ms, ...a); };
  try {
    await app.solveNow();
    const before = steps;
    await sleep(60);
    // each slice ran exactly one step (its 5 ms of work is past the 1 ms slice) and the next slice waited about that long
    assert.ok(steps > before);
    assert.ok(delays.some(d => d >= 4), 'a slice waits as long as it worked: ' + delays.join(','));
  } finally { searchPlan.step = realStep; globalThis.setTimeout = realST; app.stop(); }
});

test('simPlanHtml: step times count from now (clamped at now); skipped timeline entries are left out of plan.next', async () => {
  const plan = { tried: 1, unknown: [], blocking: [], at: new Date(Date.now() - 3 * 3.6e6), finishHours: 10, finishAt: new Date(2027, 0, 1),
    next: [{ t: 2, kind: 'level', detail: { skill: 'vigor', level: 18 } }, { t: 5, kind: 'level', detail: { skill: 'fish', level: 9 } }] };
  const html = simPlanHtml(plan, 'done');
  assert.match(html, /now: Vigor reaches level 18/);
  assert.match(html, /in 2\.0 h: Fish reaches level 9/);
  const { app } = setup();
  try {
    await app.solveNow();
    assert.ok(app.getPlan().next.every(e => !(e.detail && e.detail.skipped)));
  } finally { app.stop(); }
});

test('groupBlocking: only the exact "drops it" phrase becomes plural', () => {
  const g = groupBlocking(['log a:x: nothing gives it a home', 'log b:y: nothing gives it a home']);
  assert.equal(g[0].text, '2 log entries: nothing gives it a home');
});

test('manual mode (v0.45.4): nothing starts on its own; solveNow starts, cancel stops, game events restart only while armed', async () => {
  const { conn, app } = setup({ manual: true, debounceMs: 10, searchOpts: { seed: 1 } });
  try {
    assert.equal(app.status(), 'idle');
    conn.emit('level_up'); await sleep(50);
    assert.equal(app.getPlan(), null);
    assert.match(simPlanHtml(null, app.status(), null, true), /sim-go/);
    await app.solveNow();
    assert.ok(app.getPlan());
    app.cancel();
    assert.equal(app.status(), 'stopped');
    assert.match(simPlanHtml(app.getPlan(), app.status(), null, true), /Search again/);
    const before = app.getPlan();
    conn.emit('level_up'); await sleep(50);
    assert.equal(app.getPlan(), before); // not armed after cancel: no restart
  } finally { app.stop(); }
});

// An in-process stand-in for app/simEngine.js + worker/simWorker.js: the same messages, run on setTimeout.
function fakeEngine(m) {
  let id = 0, run = null;
  const eng = {
    started: 0, cancels: 0,
    start(job, onUpdate) {
      const my = ++id; eng.started++;
      const j = structuredClone({ p: job.p, ctx: job.ctx, opts: job.opts }); // what postMessage would do
      setTimeout(() => {
        if (my !== id) return;
        const st = searchPlan.init(m, j.p, j.ctx, j.opts);
        run = { st, ctx: j.ctx };
        let sent = null;
        const send = () => { onUpdate({ best: st.best !== sent ? { policy: st.best.policy, result: st.best.result } : null, tried: st.tried, done: st.done }); sent = st.best; };
        send();
        const loop = () => { if (my !== id) return; searchPlan.step(st); if (st.best !== sent || st.done) send(); if (!st.done) setTimeout(loop, 0); };
        if (!st.done) setTimeout(loop, 0);
      }, 0);
    },
    cancel() { id++; eng.cancels++; },
    prices: (policy, keys) => Promise.resolve(Object.fromEntries(keys.map(k => [k, 1]))),
    stop() { id++; },
  };
  return eng;
}

test('engine: the search runs in the engine (its own worker); plans, restarts, prices and cancel go through it', async () => {
  const R0 = realisticAccount();
  const eng = fakeEngine(R0.m);
  const { conn, app } = setup({ engine: eng, debounceMs: 10, searchOpts: { maxCandidates: 3, seed: 1 } });
  try {
    assert.equal(app.getPlan(), null);
    await app.solveNow();
    assert.equal(eng.started, 1);
    assert.ok(app.getPlan());
    assert.ok(app.getPlan().next.length > 0);
    await app.idle();
    assert.equal(app.status(), 'done');
    // prices: null until the engine answers, then onChange fires and they are there
    let changed = 0;
    app.onChange(() => changed++);
    assert.equal(app.getPrices(['xp:luck']), null);
    await sleep(10);
    assert.ok(changed >= 1);
    assert.deepEqual(app.getPrices(['xp:luck']), { 'xp:luck': 1 });
    // automatic (not manual): a level-up restarts it from the last best policy
    conn.emit('level_up'); await sleep(40);
    assert.equal(eng.started, 2);
    app.cancel();
    assert.ok(eng.cancels >= 1);
    assert.equal(app.status(), 'stopped');
  } finally { app.stop(); }
});

test('engine: a fatal error (the worker could not load the game data) shows as the status', async () => {
  const eng = { start(job, on) { setTimeout(() => on({ fatal: 'Could not load /shared/data/items.json (500)', tried: 0, done: true }), 0); }, cancel() {}, stop() {}, prices: () => Promise.reject(new Error('x')) };
  const { app } = setup({ engine: eng });
  try {
    await app.solveNow();
    assert.match(app.status(), /Whole-game plan failed: Could not load/);
    assert.match(simPlanHtml(app.getPlan(), app.status()), /Could not load/);
  } finally { app.stop(); }
});

// --- Task LP: the plan's prices now ---------------------------------------------------------------------------------
test('live prices: off unless asked for; on the Automator\'s triggers, one request for a burst; cached by the state', async () => {
  const jobs = [];
  const snap = { t: 0, finish: 12, prices: { xp: { fish: 0.001 }, luck: 0, gold: 0, log: {}, pool: {}, row: {} }, walk: { v: 10, B: 28 }, time: {}, stock: {}, acts: {}, mobs: {}, rent: {}, queue: null };
  const engine = { start() {}, cancel() {}, stop() {}, prices: async () => ({}), now: async job => { jobs.push(job); return snap; } };
  let on = false;
  const { app, conn } = setup({ engine, manual: true, livePrices: () => on, nowDebounceMs: 20 });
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
    assert.equal(jobs[0].policy, undefined); // the account as it stands: the search's policy is not applied to it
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

test('live prices need the search\'s worker: without one nothing is worked out on this thread', async () => {
  const { app, conn } = setup({ manual: true, livePrices: () => true, nowDebounceMs: 5 });
  try {
    conn.emit('task_complete');
    await sleep(40);
    assert.equal(app.getNowPrices(), null);
    assert.equal(app.pricer(), null);
  } finally { app.stop(); }
});

// v0.50.8 (Steven, 8 Dec 2026: no finish date in the tool): the tool's app never runs the whole-game search
test('search: false: no whole-game search even when asked, game events start none, and the Plan tab has no block for it', async () => {
  const { app, conn } = setup({ search: false, manual: true, debounceMs: 1 });
  try {
    assert.equal(app.noSearch, true);
    assert.equal(await app.solveNow(), null);
    conn.emit('level_up', {});
    app.poll();
    await new Promise(r => setTimeout(r, 30));
    await app.idle();
    assert.equal(app.getPlan(), null);
    assert.equal(app.status(), 'idle');
  } finally { app.stop(); }
  // the default app still searches (the tests' tool)
  const d = setup();
  try { assert.equal(d.app.noSearch, false); } finally { d.app.stop(); }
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
    start() {}, cancel() {}, stop() {}, prices: async () => ({}),
    now: async job => { nows.push(job); return mk(); },
    boosts: async job => { jobs.push(job); return { base: 100, list: [{ key: 'log:test_slime:test_lantern', taskId: 'test_slime', itemId: 'test_lantern', oneIn: 500, bucket: 'tools', name: 'Test Lantern', worth: 40, rollsPerKill: 1, hoursToGet: 2.5, lossPerHour: 0.4, hazard: 0.08, hoursUntil: 12.5, dropWorth: 5 }] }; },
  };
  const { app, conn } = setup({ engine, manual: true, livePrices: () => true, nowDebounceMs: 5, getModel: () => Promise.resolve(m2) });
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
    assert.equal(nows.length, 3); assert.equal(jobs.length, 1);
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
    start() {}, cancel() {}, stop() {}, prices: async () => ({}), boosts: async () => ({ base: null, list: [] }),
    now: async () => mk(),
    talents: async job => { jobs.push(job); await sleep(5); return { base: 100, solves: 1, trees: { fortify: { refunds: [], allocations: ['n1'] } } }; },
  };
  const { app, conn } = setup({ engine, manual: true, livePrices: () => true, nowDebounceMs: 5, getModel: () => Promise.resolve(R.m) });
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
