// The solve's progress, from the solve app to the line in the bar at the top of the panel (app/simApp.js nowProgress,
// app/simEngine.js, ui/shell.js solveLine).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solveLine } from '../src/ui/shell.js';
import { createSimEngine } from '../src/app/simEngine.js';
import { createSimApp } from '../src/app/simApp.js';
import { simulate } from '../src/core/sim/simulate.js';
import { createModel } from '../src/core/model.js';
import { readFileSync } from 'node:fs';
import { realisticAccount } from './realistic-account.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('solveLine: the part being solved, its steps and the time; then when it was solved, or why not', () => {
  assert.equal(solveLine(null), null);
  assert.deepEqual(solveLine({ state: 'solving', phase: 'start', solves: 0 }, 300), { busy: true, err: false, text: 'Solving the plan: waiting for the solver · 0.3 s' });
  assert.equal(solveLine({ state: 'solving', phase: 'stage', solves: 12 }, 2340).text, 'Solving the plan: today\'s stage, step 12 · 2.3 s');
  assert.equal(solveLine({ state: 'solving', phase: 'next', solves: 3 }, 12400).text, 'Solving the plan: the stage after, step 3 · 12 s');
  assert.equal(solveLine({ state: 'solving', phase: 'plan', solves: 1, again: true }, 1000).text, 'Solving the plan again with its own Barter prices: the whole plan, step 1 · 1.0 s');
  assert.deepEqual(solveLine({ state: 'done', ms: 4210, at: '7:25:10 PM' }), { busy: false, err: false, text: 'Plan solved in 4.2 s at 7:25:10 PM.' });
  const bad = solveLine({ state: 'failed', error: 'no split', at: '7:26:00 PM' });
  assert.equal(bad.err, true);
  assert.equal(bad.text, 'Plan not solved at 7:26:00 PM: no split.');
});

test('the engine hands a solve\'s progress messages to that solve\'s listener only', async () => {
  const sent = [];
  const worker = { postMessage: d => sent.push(d), terminate() {} };
  const eng = createSimEngine(worker, 'https://game.example');
  const got = [];
  const pr = eng.now({ p: {}, ctx: {} }, x => got.push(x));
  const nid = sent.find(d => d.t === 'now').nid;
  worker.onmessage({ data: { t: 'progress', nid, phase: 'stage', solves: 4 } });
  worker.onmessage({ data: { t: 'progress', nid: nid + 99, phase: 'next', solves: 1 } });
  worker.onmessage({ data: { t: 'now', nid, val: { finish: 1 } } });
  assert.deepEqual(await pr, { finish: 1 });
  worker.onmessage({ data: { t: 'progress', nid, phase: 'next', solves: 9 } }); // after the answer: no one to tell
  assert.deepEqual(got, [{ phase: 'stage', solves: 4 }]);
});

test('the solve app: solving (with the worker\'s parts), then done with its time; a failure says why', async () => {
  const R = realisticAccount();
  R.p.skills.barter = { level: 9, xp: 0 }; // no Barter panel: one solve
  const ls = [];
  const conn = { state: { initialized: true, player: R.p, customState: { weights: { skills: {} }, totalSkillCredits: 0 } }, onMessage(fn) { ls.push(fn); return () => {}; } };
  const snap = { t: 0, finish: 12, prices: { xp: {}, luck: 0, gold: 0, log: {}, pool: {}, row: {} }, walk: { v: 10, B: 28 }, time: {}, stock: {}, acts: {}, mobs: {}, rent: {}, queue: null };
  let fail = false;
  const engine = { stop() {}, now: async (job, onProg) => { onProg({ phase: 'stage', solves: 2 }); onProg({ phase: 'next', solves: 1 }); if (fail) throw new Error('no split'); return snap; } };
  const app = createSimApp({ conn, getModel: () => Promise.resolve(R.m), knowledge: { data: () => ({ yields: {} }), fortress: () => ({ runs: [], odds: {}, curve: {} }), scrollSteps: () => ({}) }, pollMs: 0, engine, livePrices: () => true, nowDebounceMs: 5 });
  try {
    assert.equal(app.nowProgress(), null);
    const seen = [];
    app.onNowProgress(pr => seen.push(pr));
    await app.refreshNow();
    assert.deepEqual(seen.map(x => [x.state, x.phase, x.solves]), [['solving', 'start', 0], ['solving', 'stage', 2], ['solving', 'next', 1], ['done', undefined, undefined]]);
    const done = app.nowProgress();
    assert.ok(done.ms >= 0 && done.at instanceof Date);
    // another state, and the worker fails on it
    fail = true; seen.length = 0;
    R.p.collectionsCount = (R.p.collectionsCount || 0) + 1;
    await app.refreshNow();
    assert.equal(seen[seen.length - 1].state, 'failed');
    assert.match(seen[seen.length - 1].error, /no split/);
  } finally { app.stop(); await sleep(10); }
});

test('simulate tells ctx.onProgress after each programme it solves, and the run is the same with it', () => {
  const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  const ad = { fish: { type: 'gathering', activities: TL.map((level, tier) => ({ id: 'fish' + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) } };
  const m = createModel({ nodes: [], paths: { bankPaths: {} }, encounters: [], mobTypes: {}, quests: [], items: {}, raidTrees: {}, xpTable, raids: null, activitiesData: ad });
  const p = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368, skills: { fish: { xp: xpTable.xpForLevel[45] + 10 } } };
  const ctx = { ad, levers: {}, measured: { goldPerAction: {} }, goals: { fish: xpTable.xpForLevel[47] } };
  const plain = simulate(m, p, {}, ctx, { expected: false });
  const seen = [];
  const told = simulate(m, p, {}, { ...ctx, onProgress: x => seen.push(x.solves) }, { expected: false });
  assert.ok(seen.length >= 1);
  assert.deepEqual(seen, seen.map((_, i) => i + 1));
  assert.equal(told.hours, plain.hours);
});
