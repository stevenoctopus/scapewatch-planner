import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  QUEUE, queueRowCount, baseTaskQuantity, taskQuantity, skillDraw, combatDraw, rowPolicies, coverage, mostViolated,
  massOf, solveLP, bestMix, reachable,
} from '../src/core/sim/taskQueue.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' vs ' + b);

test('queue rows: 5 + 1 per 500 total level to 3000, + docket, max 12', () => {
  assert.equal(queueRowCount(0), 5);
  assert.equal(queueRowCount(499), 5);
  assert.equal(queueRowCount(500), 6);
  assert.equal(queueRowCount(3075), 11);
  assert.equal(queueRowCount(3075, true), 12);
  assert.equal(queueRowCount(1000, true), 8);
});

test('task size: milestones every 100 total level, lever ±10, range ½..1½', () => {
  assert.equal(baseTaskQuantity('gather', 378), 78);
  assert.equal(baseTaskQuantity('process', 378), 58);
  assert.equal(baseTaskQuantity('slay', 378), 49);
  assert.equal(baseTaskQuantity('gather', 3075), 240);
  assert.deepEqual(taskQuantity(58, -2), { base: 38, min: 19, max: 57, mean: 38 });
  assert.equal(taskQuantity(40, -5).base, 10); // floor of 10
});

test('skill draw: lever odds, level-gated activities, almanac multiplier, quests share', () => {
  const ad = {
    mine: { activities: [{ id: 'copper', tier: 0, level: 1, baseQty: 78 }, { id: 'tin', tier: 1, level: 10, baseQty: 78 }] },
    farm: { activities: [{ id: 'a', tier: 0, level: 1, baseQty: 78 }, { id: 'b', tier: 0, level: 1, baseQty: 78 }] },
  };
  const weights = { skills: { mine: 1, farm: 0, quests: 0 }, activities: { farm: { a: { weight: 1 } } } };
  const { p, dead } = skillDraw({ ad, levels: { mine: 5, farm: 1 }, weights, almanacs: { farm: 1 } });
  assert.equal(dead, 0);
  const sm = 1.25 / 2.25, sf = 1 / 2.25;
  close(p['act:mine:copper'], sm); // tin locked at level 5
  assert.equal(p['act:mine:tin'], undefined);
  close(p['act:farm:a'], sf * Math.pow(1.25, 2) / (Math.pow(1.25, 2) + 1)); // almanac: weight pip counts twice
  const withQ = skillDraw({ ad, levels: { mine: 10, farm: 1 }, weights, questViable: true, questBonus: 0.05 });
  const tot = Object.values(withQ.p).reduce((s, v) => s + v, 0);
  close(tot, 1);
  close(withQ.p.quests, 1 / 3.25 + 0.05);
});

test('combat draw: Chaos master doubles lever pips; unfightable mobs drop out', () => {
  const weights = { activities: { slay: { m1: { weight: 1 } } } };
  const { q } = combatDraw({ mobs: ['m1', 'm2', 'm3'], chaos: true, canFight: id => id !== 'm3', weights });
  close(q['mob:m1'], 1.5625 / 2.5625);
  close(q['mob:m2'], 1 / 2.5625);
  assert.equal(q['mob:m3'], undefined);
});

test('policies: lanes and reroll costs', () => {
  const pols = rowPolicies({ maxS: 2, maxC: 1 });
  const s0 = pols.find(p => p.id === 'skills:s0:c0');
  assert.deepEqual([s0.A, s0.B, s0.cost], [2, 1, 0]);
  const l0 = pols.find(p => p.id === 'slay:s0:c0');
  assert.deepEqual([l0.A, l0.B, l0.cost], [1, 2, 0]);
  const s2 = pols.find(p => p.id === 'skills:s2:c1');
  assert.deepEqual([s2.A, s2.B, s2.cost], [6, 3, 20]);
  // slay:s1:c0 (3 skill, 2 combat, 5) is not dominated by anything with the same draws
  assert.ok(pols.find(p => p.id === 'slay:s1:c0'));
});

// --- exactness checks against brute force ---

// All menus of a row: A skilling draws from p and B combat draws from q (independent), as multisets with probability.
function menus(p, q, A, B) {
  let out = [{ items: [], pr: 1 }];
  const add = (d, n) => { for (let i = 0; i < n; i++) { const nx = []; for (const m of out) for (const [k, v] of Object.entries(d)) if (v > 0) nx.push({ items: [...m.items, k], pr: m.pr * v }); out = nx; } };
  add(p, A); add(q, B);
  return out;
}
// Largest θ such that θ·x can be met by assigning each menu (prob mass) to one of its items, the rest spill: LP.
function bruteTheta(x, p, q, A, B) {
  const ms = menus(p, q, A, B), keys = Object.keys(x);
  // variables: a[m][k] for k in menu ∩ keys, then θ. max θ: Σ_m a[m][k] ≥ θ x_k ; Σ_k a[m][k] ≤ pr_m
  const vars = [];
  ms.forEach((m, i) => { for (const k of new Set(m.items)) if (keys.includes(k)) vars.push({ i, k }); });
  const n = vars.length + 1, rows = [];
  for (const k of keys) rows.push({ a: [...vars.map(v => (v.k === k ? 1 : 0)), -x[k]], b: 0 });
  ms.forEach((m, i) => rows.push({ a: [...vars.map(v => (v.i === i ? -1 : 0)), 0], b: -m.pr }));
  rows.push({ a: [...new Array(vars.length).fill(0), -1], b: -1 });
  const c = new Array(n).fill(0); c[n - 1] = -1;
  const r = solveLP(c, rows);
  return r.v[n - 1];
}

test('coverage rule is exact: θ from the polytope = θ from assigning every menu (brute force)', () => {
  const p = { s1: 0.5, s2: 0.3, s3: 0.2 }, q = { c1: 0.6, c2: 0.4 };
  const cases = [
    [{ s1: 0.2, s2: 0.5, c2: 0.3 }, 2, 1],
    [{ s3: 0.7, c2: 0.3 }, 2, 1],
    [{ s2: 0.4, s3: 0.4, c1: 0.2 }, 1, 2],
    [{ s3: 1 }, 4, 1],
    [{ s1: 0.1, s2: 0.1, s3: 0.1, c1: 0.35, c2: 0.35 }, 2, 1],
  ];
  for (const [x, A, B] of cases) {
    const pol = { id: 'p', A, B, cost: 0 };
    const got = bestMix(x, p, q, [pol]).theta;
    close(got, bruteTheta(x, p, q, A, B), 1e-7);
  }
});

test('most violated set: matches brute force over every subset', () => {
  const p = { s1: 0.4, s2: 0.35, s3: 0.25 }, q = { c1: 0.7, c2: 0.3 };
  const pols = rowPolicies({ maxS: 2, maxC: 1 });
  const w = { 'skills:s0:c0': 0.5, 'slay:s1:c0': 0.3, 'skills:s2:c1': 0.2 };
  const x = { s1: 0.1, s2: 0.3, s3: 0.35, c1: 0.05, c2: 0.2 };
  const keys = Object.keys(x);
  let best = -Infinity;
  for (let mask = 1; mask < 1 << keys.length; mask++) {
    const S = keys.filter((_, i) => mask & (1 << i));
    const { PS, QS } = massOf(S, p, q);
    const g = S.reduce((s, k) => s + x[k], 0) - pols.reduce((s, pl) => s + (w[pl.id] || 0) * coverage(pl, PS, QS), 0);
    best = Math.max(best, g);
  }
  close(mostViolated(x, w, p, q, pols).gap, best, 1e-12);
});

test('rerolls: more credits buy a rarer mix; θ is monotone in the budget', () => {
  const p = { s1: 0.9, s2: 0.1 }, q = { c1: 1 };
  const x = { s2: 1 }; // only the rare task
  const pols = rowPolicies({ maxS: 10, maxC: 0, slayLane: false });
  const t0 = bestMix(x, p, q, pols, { budget: 0 }).theta;
  close(t0, 1 - 0.81); // two draws
  const t1 = bestMix(x, p, q, pols, { budget: 5 }).theta;
  close(t1, 1 - Math.pow(0.9, 4)); // one reroll each row: 4 draws
  const t2 = bestMix(x, p, q, pols, { budget: 7.5 });
  // between 1 and 2 rerolls: half the rows each (coverage is concave in draws, so mixing the two neighbours is best)
  close(t2.theta, 0.5 * (1 - Math.pow(0.9, 4)) + 0.5 * (1 - Math.pow(0.9, 6)), 1e-9);
  close(t2.creditsPerRow, 7.5, 1e-9);
});

test('reachable: a split the free-choice model allows can be out of the queue\'s reach', () => {
  const p = { 'act:mine:tin': 0.05, 'act:mine:copper': 0.95 }, q = { 'mob:rat': 1 };
  const state = {
    tasksPerHour: { 'skill:mine:t1': 20, 'skill:mine:t0': 20 },
    types: { 'skill:mine:t1': ['act:mine:tin'], 'skill:mine:t0': ['act:mine:copper'] },
    p, q, policies: rowPolicies({ maxS: 12, maxC: 0, slayLane: false }),
  };
  const r = reachable({ 'skill:mine:t1': 1 }, state); // budget = 1 credit per row earned
  assert.ok(r.theta < 1);
  // 1 credit per row = a fifth of a reroll per row: θ = 0.8·(1 − 0.95²) + 0.2·(1 − 0.95⁴)
  close(r.theta, 0.8 * (1 - 0.95 ** 2) + 0.2 * (1 - 0.95 ** 4), 1e-9);
  close(r.rerollCreditsPerHour, 20, 1e-6);
  const r2 = reachable({ 'skill:mine:t1': 0.05, 'skill:mine:t0': 0.95 }, { ...state, budget: 0 });
  close(r2.theta, 1, 1e-9);
});

// The owner's export (7 Dec): every queued option's size lies in its lever-adjusted range. Skips without the file.
const EXPORT = process.env.SW_EXPORT || '/mnt/project-files/data/scapewatch-data-2026-12-07.json';
test('real export: every queued option lies in its quantity range', { skip: !fs.existsSync(EXPORT) }, () => {
  const d = JSON.parse(fs.readFileSync(EXPORT, 'utf8'));
  const c = d.customState, ad = c.activitiesData, w = c.weights.activities;
  const total = Object.values(d.gameInit.skills).reduce((s, v) => s + v.level, 0);
  let n = 0;
  for (const src of ['gameInit', 'latest']) for (const r of d[src].taskQueue || []) for (const o of r.options) {
    const t = o.task, slay = o.kind === 'slay';
    const base = slay ? baseTaskQuantity('slay', total) : baseTaskQuantity(ad[t.skill].type === 'gathering' ? 'gather' : 'process', total);
    assert.equal(base, slay ? c.slayData.baseQuantity : ad[t.skill].baseQuantity);
    const lv = slay ? w.slay[t.taskId].quantity : w[t.skill][t.activityId].quantity;
    const rg = taskQuantity(base, lv), got = slay ? t.killTarget : t.quantity;
    assert.ok(got >= rg.min && got <= rg.max, JSON.stringify({ t, rg }));
    n++;
  }
  assert.ok(n >= 10);
});

test('constants match the rules module names', () => {
  assert.equal(QUEUE.QUEUE_OPTIONS_PER_SLOT, 3);
  assert.equal(QUEUE.FOURTH_OPTION_CHANCE, 0.2);
});

// --- the LP hook (allocate.js aux) ---
import { allocate } from '../src/core/sim/allocate.js';
import { allocateQueued } from '../src/core/sim/taskQueue.js';

const trk = xp => ({ known: true, hours: 1, xp, luckXp: 0, gold: 0, drops: [] });

test('allocateQueued: the split runs the rare task only as often as the queue offers it (filler track)', () => {
  const tracks = { A: trk({ x: 100 }), B: trk({ y: 1 }) };
  const spec = {
    typeOf: { A: 'a', B: 'b' }, rowsPerHour: { A: 10, B: 10 }, p: { a: 0.1, b: 0.9 }, q: {}, combat: new Set(),
    policies: rowPolicies({ maxS: 12, maxC: 0, slayLane: false }), creditStock: 0, thanksPerHour: 0,
  };
  const free = allocate(tracks, { xp: { x: 1000 } });
  close(free.finish, 10);
  const r = allocateQueued(allocate, tracks, { xp: { x: 1000 } }, undefined, undefined, undefined, undefined, spec);
  assert.ok(r.taskQueue.converged);
  const th = bestMix({ a: 1 }, { a: 0.1 }, { b: 0 }, spec.policies, { budget: 1 }).theta;
  close(r.finish, 10 / th, 1e-6);
  close(r.taskQueue.rerollCreditsPerHour, r.taskQueue.rowsPerHour * 1, 1e-6); // every credit earned is spent
});

test('allocateQueued: the cuts a solve ended on are kept for the next one with these draws, which needs fewer solves for the same split', () => {
  const tracks = { A: trk({ x: 100 }), B: trk({ y: 1 }) };
  const spec = {
    typeOf: { A: 'a', B: 'b' }, rowsPerHour: { A: 10, B: 10 }, p: { a: 0.1, b: 0.9 }, q: {}, combat: new Set(),
    policies: rowPolicies({ maxS: 12, maxC: 0, slayLane: false }), creditStock: 0, thanksPerHour: 0, cutPool: new Map(),
  };
  let solves = 0;
  const alloc = (...a) => { solves++; return allocate(...a); };
  const run = need => { solves = 0; const r = allocateQueued(alloc, tracks, need, undefined, undefined, undefined, undefined, spec); return { r, solves }; };
  const first = run({ xp: { x: 1000 } });
  assert.ok(first.r.taskQueue.converged && first.solves > 1, first.solves + ' solves the first time');
  assert.equal(spec.cutPool.size, 1);
  const pool = [...spec.cutPool.values()][0], kept = pool.length;
  assert.ok(kept > 0, 'the tight cuts are in the pool');
  const again = run({ xp: { x: 1000 } });
  assert.equal(again.solves, 1, 'the same programme again: one solve');
  assert.equal(again.r.finish, first.r.finish);
  assert.deepEqual(again.r.shares, first.r.shares);
  // another programme with these draws (B's XP is needed too): its own tight cuts go first, the older ones stay
  const other = run({ xp: { x: 1000, y: 200 } });
  assert.ok(other.r.taskQueue.converged);
  assert.ok(pool.length >= kept, 'the pool still holds the first programme\'s cuts');
  assert.equal(run({ xp: { x: 1000 } }).r.finish, first.r.finish, 'and the first programme\'s split is the same from the larger pool');
});

test('allocateQueued: credits held let the split reroll harder; spill when no track runs the other draws', () => {
  const tracks = { A: trk({ x: 100 }) };
  const base = { typeOf: { A: 'a' }, rowsPerHour: { A: 10 }, p: { a: 0.1, b: 0.9 }, q: {}, combat: new Set(), policies: rowPolicies({ maxS: 12, maxC: 0, slayLane: false }), thanksPerHour: 0 };
  const r0 = allocateQueued(allocate, tracks, { xp: { x: 1000 } }, undefined, undefined, undefined, undefined, { ...base, creditStock: 0 });
  // spill rows take no time (SPILL_NOTE): 10 h on A, and the spill is what the queue forces
  close(r0.finish, 10, 1e-9);
  // spill rows earn no credit (conservative), so the budget per row is θ itself: θ = bestMix(budget θ)
  const rows = r0.taskQueue.rowsPerHour, th = (10 / r0.finish) * 10 / rows;
  close(bestMix({ a: 1 }, { a: 0.1 }, {}, base.policies, { budget: th }).theta, th, 1e-6);
  assert.ok(th < bestMix({ a: 1 }, { a: 0.1 }, {}, base.policies, { budget: 1 }).theta);
  const r1 = allocateQueued(allocate, tracks, { xp: { x: 1000 } }, undefined, undefined, undefined, undefined, { ...base, creditStock: 1e6 });
  assert.ok(r1.taskQueue.spill.skill < r0.taskQueue.spill.skill);
});

// --- Fourth Option and the daily tools ---

test('fourth option: θ from the polytope = brute force over the mixed menus (assumed: one more draw of the lane kind)', () => {
  const p = { s1: 0.5, s2: 0.3, s3: 0.2 }, q = { c1: 0.6, c2: 0.4 };
  const pols = rowPolicies({ maxS: 0, maxC: 0, fourth: 0.2 });
  const sk = pols.find(pl => pl.id === 'skills:s0:c0'), sl = pols.find(pl => pl.id === 'slay:s0:c0');
  assert.deepEqual([sk.fourth.A, sk.fourth.B, sl.fourth.A, sl.fourth.B], [3, 1, 1, 3]);
  // brute force: menus of the 3-option row with prob 0.8, of the 4-option row with 0.2
  const mixTheta = (x, A, B, A4, B4) => {
    const ms = [...menus(p, q, A, B).map(m => ({ ...m, pr: 0.8 * m.pr })), ...menus(p, q, A4, B4).map(m => ({ ...m, pr: 0.2 * m.pr }))];
    const keys = Object.keys(x), vars = [];
    ms.forEach((m, i) => { for (const k of new Set(m.items)) if (keys.includes(k)) vars.push({ i, k }); });
    const n = vars.length + 1, rows = [];
    for (const k of keys) rows.push({ a: [...vars.map(v => (v.k === k ? 1 : 0)), -x[k]], b: 0 });
    ms.forEach((m, i) => rows.push({ a: [...vars.map(v => (v.i === i ? -1 : 0)), 0], b: -m.pr }));
    rows.push({ a: [...new Array(vars.length).fill(0), -1], b: -1 });
    const c = new Array(n).fill(0); c[n - 1] = -1;
    return solveLP(c, rows).v[n - 1];
  };
  for (const x of [{ s1: 0.2, s2: 0.5, c2: 0.3 }, { s3: 0.7, c2: 0.3 }, { s1: 0.1, s2: 0.1, s3: 0.1, c1: 0.35, c2: 0.35 }]) {
    close(bestMix(x, p, q, [sk]).theta, mixTheta(x, 2, 1, 3, 1), 1e-7);
    close(bestMix(x, p, q, [sl]).theta, mixTheta(x, 1, 2, 1, 3), 1e-7);
  }
});

// A rare track A (type a, 1% of skilling draws, no rerolls) and a filler B: every row that doesn't offer a runs B.
// Without daily tools: n_A = f·W rows with f = 1 − 0.99², so T = h_A + (n_A/f − n_A)/ρ_B.
const dailySetup = (rhoA, rhoB, xpA) => ({
  tracks: { A: trk({ x: xpA }), B: trk({ y: 1 }) },
  spec: { typeOf: { A: 'a', B: 'b' }, rowsPerHour: { A: rhoA, B: rhoB }, p: { a: 0.01, b: 0.99 }, q: {}, combat: new Set(), policies: rowPolicies({ maxS: 0, maxC: 0, slayLane: false }), creditStock: 0, thanksPerHour: 0 },
});
const F1 = 1 - 0.99 ** 2;

test("master's writ: one written task a day, r task-equivalents each, saves the rows the queue would need", () => {
  const { tracks, spec } = dailySetup(10, 10, 100);
  const need = { xp: { x: 1000 } }; // h_A = 10, ρ_A h_A = 100 task-equivalents
  const k = (1 / F1 - 1) / 10;
  const r0 = allocateQueued(allocate, tracks, need, undefined, undefined, undefined, undefined, spec);
  close(r0.finish, 10 + 100 * k, 1e-6);
  // writ at r = 2: n_A = 100 − 2T/24 rows, T = 10 + k n_A
  const r1 = allocateQueued(allocate, tracks, need, undefined, undefined, undefined, undefined, { ...spec, writ: { ratio: { A: 2 } } });
  close(r1.finish, (10 + 100 * k) / (1 + 2 * k / 24), 1e-6);
  close(r1.taskQueue.writ.A, r1.finish / 24 / r1.finish, 1e-6); // per hour of the split: one a day
  close(r1.taskQueue.dailyCredits, r1.taskQueue.writ.A * 1, 1e-9); // 2 equivalents for 1 task: 1 credit fewer each
});

test('bounty seal: one doubled task a day, only on a task the queue offered (v ≤ n)', () => {
  const { tracks, spec } = dailySetup(10, 10, 100);
  const need = { xp: { x: 1000 } };
  const k = (1 / F1 - 1) / 10;
  const r1 = allocateQueued(allocate, tracks, need, undefined, undefined, undefined, undefined, { ...spec, seal: true });
  close(r1.finish, (10 + 100 * k) / (1 + k / 24), 1e-6);
  // a small need: the day's seal is more than the rows of A, so v = n = ρ_A h_A / 2
  const small = dailySetup(1, 0.1, 100);
  const nd = { xp: { x: 10 } }; // h_A = 0.1, 0.1 task-equivalents
  const r2 = allocateQueued(allocate, small.tracks, nd, undefined, undefined, undefined, undefined, { ...small.spec, seal: true });
  close(r2.finish, 0.1 + (0.05 / F1 - 0.05) / 0.1, 1e-6);
  close(r2.taskQueue.seal.A * r2.finish, 0.05, 1e-6);
});

test('lucky stamp: a stamp track runs one lucky task a day, on a normal task the queue offered (s ≤ (1 − c) n)', () => {
  // base track A (Luck ℓ = 2/h from its own lucky tasks, c = ℓ / (taskLuckXp ρ)) and its all-lucky stamp track S (Luck
  // 100 per task, ρ_S tasks per hour, same type)
  const mk = (rho, rhoS) => ({
    tracks: {
      A: { known: true, hours: 1, xp: { x: 1 }, luckXp: 2, gold: 0, drops: [], src: { taskLuckXp: 100 } },
      'stamp:A': { known: true, hours: 1, xp: { x: 2 }, luckXp: 100 * rhoS, gold: 0, drops: [], src: { taskLuckXp: 100, stampOf: 'A' } },
    },
    spec: { typeOf: { A: 'a', 'stamp:A': 'a' }, rowsPerHour: { A: rho, 'stamp:A': rhoS }, p: { a: 1 }, q: {}, combat: new Set(), policies: rowPolicies({ maxS: 0, maxC: 0, slayLane: false }), creditStock: 0, thanksPerHour: 0, stampOf: { 'stamp:A': 'A' } },
  });
  const need = { xp: {}, luck: 1000 };
  const a = mk(10, 12);
  const r0 = allocateQueued(allocate, { A: a.tracks.A }, need, undefined, undefined, undefined, undefined, { ...a.spec, stampOf: {} });
  close(r0.finish, 500, 1e-9);
  // T = h_A + h_S, ρ_S h_S = T/24 stamps: Luck 2 h_A + 100 ρ_S h_S = 1000
  const r1 = allocateQueued(allocate, a.tracks, need, undefined, undefined, undefined, undefined, a.spec);
  const hS = r1.finish / 24 / 12, hA = r1.finish - hS;
  close(2 * hA + 100 * 12 * hS, 1000, 1e-6);
  close(r1.taskQueue.stamp.A, r1.finish / 24 / r1.finish, 1e-6);
  // a slow base track: fewer normal tasks than a stamp a day, so ρ_S h_S = (1 − c)(ρ_A h_A + ρ_S h_S)
  const b = mk(0.03, 0.04), c = 2 / (100 * 0.03);
  const r2 = allocateQueued(allocate, b.tracks, need, undefined, undefined, undefined, undefined, b.spec);
  const sh = r2.shares;
  const s = 0.04 * sh['stamp:A'], n = 0.03 * sh.A + s;
  close(s, (1 - c) * n, 1e-6);
  assert.ok(s <= r2.finish / 24 * 1 / r2.finish + 1e-9);
});
