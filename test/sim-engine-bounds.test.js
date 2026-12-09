// The late-game bounds (stages.js laterBounds, stageLater) run on a worker of their own (app/simEngine.js bounds):
// seen live on 8 Dec 2026 (v0.51.37), the boosts pass ran them on the solve's worker as one uninterrupted
// calculation, and a solve requested meanwhile was not started for over 9 minutes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSimEngine } from '../src/app/simEngine.js';

const fake = () => { const w = { sent: [], dead: false, postMessage: d => w.sent.push(d), terminate() { w.dead = true; } }; return w; };
// a timer the test fires by hand
const timers = () => { const t = { list: [], set: (fn, ms) => { const h = { fn, ms, off: false }; t.list.push(h); return h; }, clear: h => { if (h) h.off = true; }, fire: () => { for (const h of t.list.splice(0)) if (!h.off) h.fn(); } }; return t; };
const settled = async pr => { let s = 'pending'; pr.then(() => { s = 'resolved'; }, () => { s = 'rejected'; }); await new Promise(r => setTimeout(r, 0)); return s; };

test('bounds are asked of their own worker; the solve and the boosts stay on the solve\'s worker', async () => {
  const solver = fake(), made = [];
  const eng = createSimEngine(solver, 'https://game.example', { boundsWorker: () => { const w = fake(); made.push(w); return w; } });
  const b = eng.bounds({ p: { a: 1 }, ctx: {} });
  eng.now({ p: {}, ctx: {} }).catch(() => {});
  eng.boosts({ p: {}, ctx: {}, snap: {} }).catch(() => {});
  assert.deepEqual(solver.sent.map(d => d.t), ['init', 'now', 'boosts']);
  assert.equal(made.length, 1);
  assert.deepEqual(made[0].sent.map(d => d.t), ['init', 'bounds']);
  assert.equal(made[0].sent[0].origin, 'https://game.example');
  const gid = made[0].sent[1].gid;
  made[0].onmessage({ data: { t: 'bounds', gid, val: { bounds: { gold: 0.00003, luck: 0.001 }, later: null } } });
  assert.deepEqual(await b, { bounds: { gold: 0.00003, luck: 0.001 }, later: null });
});

test('one bounds calculation at a time: a second request while one runs joins it, and starts nothing', async () => {
  const solver = fake(), made = [];
  const eng = createSimEngine(solver, 'o', { boundsWorker: () => { const w = fake(); made.push(w); return w; } });
  const a = eng.bounds({ p: { n: 1 }, ctx: {} }), b = eng.bounds({ p: { n: 2 }, ctx: {} });
  assert.equal(made.length, 1);
  assert.equal(made[0].sent.filter(d => d.t === 'bounds').length, 1);
  assert.equal(made[0].dead, false);
  made[0].onmessage({ data: { t: 'bounds', gid: made[0].sent[1].gid, val: { bounds: null, later: null } } });
  assert.deepEqual([await a, await b], [{ bounds: null, later: null }, { bounds: null, later: null }]);
  // once it has answered, the next request is a new calculation
  eng.bounds({ p: { n: 3 }, ctx: {} }).catch(() => {});
  assert.equal(made.reduce((s, w) => s + w.sent.filter(d => d.t === 'bounds').length, 0), 2);
  eng.stop(); // (the third calculation is never answered here: nothing of it may outlive the test)
});

test('a bounds calculation over its time budget is ended with its worker; a solve in flight is untouched', async () => {
  const solver = fake(), made = [], T = timers();
  const eng = createSimEngine(solver, 'o', { boundsWorker: () => { const w = fake(); made.push(w); return w; }, boundsBudgetMs: 120000, setTimer: T.set, clearTimer: T.clear });
  const n = eng.now({ p: {}, ctx: {} });
  const b = eng.bounds({ p: {}, ctx: {} });
  assert.equal(T.list.length, 1);
  assert.equal(T.list[0].ms, 120000);
  T.fire();
  await assert.rejects(b, /late-game bounds.*120 s/);
  assert.equal(made[0].dead, true);
  assert.equal(solver.dead, false);
  assert.equal(await settled(n), 'pending');
  solver.onmessage({ data: { t: 'now', nid: solver.sent.find(d => d.t === 'now').nid, val: { finish: 3 } } });
  assert.deepEqual(await n, { finish: 3 });
  // an answer in time clears the budget's timer
  const T2 = timers(), made2 = [];
  const eng2 = createSimEngine(fake(), 'o', { boundsWorker: () => { const w = fake(); made2.push(w); return w; }, setTimer: T2.set, clearTimer: T2.clear });
  const ok = eng2.bounds({ p: {}, ctx: {} });
  made2[0].onmessage({ data: { t: 'bounds', gid: made2[0].sent[1].gid, val: { bounds: { gold: 1, luck: 1 }, later: null } } });
  await ok;
  assert.equal(T2.list[0].off, true);
  assert.equal(made2[0].dead, false);
});

test('with no worker for them the bounds are refused, never run on the solve\'s worker; stop ends both workers', async () => {
  const solver = fake();
  const eng = createSimEngine(solver, 'o');
  await assert.rejects(eng.bounds({ p: {}, ctx: {} }), /no worker/);
  assert.deepEqual(solver.sent.map(d => d.t), ['init']);
  const s2 = fake(), made = [];
  const eng2 = createSimEngine(s2, 'o', { boundsWorker: () => { const w = fake(); made.push(w); return w; } });
  const left = eng2.bounds({ p: {}, ctx: {} });
  eng2.stop();
  assert.deepEqual([s2.dead, made[0].dead], [true, true]);
  // a request still running when the engine stops is answered (rejected), not left pending with its timer armed
  await assert.rejects(left, /stopped/);
});
