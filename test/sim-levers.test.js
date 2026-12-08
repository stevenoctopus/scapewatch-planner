// Lever planning (src/core/sim/levers.js, taskQueue.allocateLevered): the game's lever prices, the budget a setting
// must fit, and the LP over a mix of settings checked against brute force on small cases.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../src/core/sim/allocate.js';
import { allocateQueued, allocateLevered, rowPolicies, coverage, bestMix } from '../src/core/sim/taskQueue.js';
import { totalCost, individualCost, drawsFor, affordable, settingCost, rowValue, searchSetting, weightsWith, settingOf, LEVERS } from '../src/core/sim/levers.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' vs ' + b);
const trk = xp => ({ known: true, hours: 1, xp, luckXp: 0, gold: 0, drops: [] });

test('lever prices are the game\'s: 25 (2^|p| − 1) shared, 5 (2^|p| − 1) per skill; range −5..5', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map(totalCost), [0, 25, 75, 175, 375, 775]);
  assert.equal(totalCost(-3), 175);
  assert.deepEqual([0, 1, 2, 5].map(individualCost), [0, 5, 15, 155]);
  assert.equal(LEVERS.LEVER_MIN, -5); assert.equal(LEVERS.LEVER_MAX, 5); assert.equal(LEVERS.PROCESSING_LEVER_MIN, -3);
  const s = { skills: { a: 2, b: -1 }, acts: { a: { x: 1, y: -2 }, slay: { m: 3 } } };
  assert.deepEqual(settingCost(s), { total: 100, individual: { a: 20, slay: 35 } });
  assert.ok(affordable(s, { total: 100, individual: { a: 20, slay: 35 } }));
  assert.ok(!affordable(s, { total: 99, individual: { a: 20, slay: 35 } }));
  assert.ok(!affordable(s, { total: 100, individual: { a: 19, slay: 35 } }));
});

test('settingOf / weightsWith keep the held levers (quests, luck, quantities) and swap the weights', () => {
  const w = { skills: { a: 1, quests: 2, luck: 4 }, activities: { a: { x: { weight: 1, quantity: -2 } } }, nodes: { a: { n: 1 } } };
  const s = settingOf(w);
  assert.deepEqual(s, { skills: { a: 1 }, acts: { a: { x: 1 } } });
  const w2 = weightsWith(w, { skills: { a: -2 }, acts: { a: { x: 3 } } });
  assert.deepEqual(w2.skills, { a: -2, quests: 2, luck: 4 });
  assert.deepEqual(w2.activities.a.x, { weight: 3, quantity: -2 });
  assert.deepEqual(w2.nodes, w.nodes);
});

const ad = { s1: { activities: [{ id: 'a', level: 1, baseQty: 1 }] }, s2: { activities: [{ id: 'b', level: 1, baseQty: 1 }] }, s3: { activities: [{ id: 'c', level: 1, baseQty: 1 }] } };
const dctx = { ad, levels: {}, weights: { skills: { s1: 0, s2: 0, s3: 0 } }, mobs: [] };
const tracks = { A: trk({ x: 100 }), B: trk({ y: 1 }), C: trk({ z: 1 }) };
const policies = rowPolicies({ maxS: 3, maxC: 0, slayLane: false });
const base = { typeOf: { A: 'act:s1:a', B: 'act:s2:b', C: 'act:s3:c' }, rowsPerHour: { A: 10, B: 10, C: 10 }, combat: new Set(), policies, creditStock: 0, thanksPerHour: 0 };
const s0 = { skills: { s1: 0, s2: 0, s3: 0 }, acts: {} };
const need = { xp: { x: 1000 } };
const fixed = st => { const d = drawsFor(dctx, st); return allocateQueued(allocate, tracks, need, undefined, undefined, undefined, undefined, { ...base, p: d.p, q: d.q }); };
const levered = B => { const d = drawsFor(dctx, s0); return allocateLevered(allocate, tracks, need, undefined, undefined, undefined, undefined, { ...base, p: d.p, q: d.q, levers: { ctx: dctx, budget: { total: B, individual: {} }, settings: [s0] } }); };

test('allocateLevered with no credits is allocateQueued', () => {
  const r0 = fixed(s0), r1 = levered(0);
  close(r1.finish, r0.finish, 1e-9);
  assert.equal(r1.taskQueue.levers.settings.length, 1);
});

test('allocateLevered finds the best affordable setting (brute force over every setting of 3 skill levers)', () => {
  for (const B of [25, 100, 400]) {
    let bf = Infinity;
    for (let a = -5; a <= 5; a++) for (let b = -5; b <= 5; b++) for (let c = -5; c <= 5; c++) {
      if (totalCost(a) + totalCost(b) + totalCost(c) > B) continue;
      bf = Math.min(bf, fixed({ skills: { s1: a, s2: b, s3: c }, acts: {} }).finish);
    }
    const r = levered(B);
    assert.ok(r.taskQueue.converged);
    assert.ok(r.finish <= bf * (1 + 1e-7), B + ': ' + r.finish + ' vs best single ' + bf);
    // and every setting it plays fits the budget
    for (const s of r.taskQueue.levers.settings) assert.ok(affordable(s.setting, { total: B, individual: {} }));
  }
});

test('rowValue: the greedy value over the base polytope equals the LP over the polytope (brute force over orders)', () => {
  const p = { t1: 0.2, t2: 0.3, t3: 0.5 }, v = { t1: 3, t2: 1, t3: -0.5 };
  const pol = policies.find(x => x.rS === 1);
  // the value of a priority order = Σ v_t × P(row ends on t), with all 3! orders: the best is the greedy's
  const perms = [['t1', 't2', 't3'], ['t1', 't3', 't2'], ['t2', 't1', 't3'], ['t2', 't3', 't1'], ['t3', 't1', 't2'], ['t3', 't2', 't1']];
  let best = -Infinity;
  for (const o of perms) {
    let val = 0, prev = 0, mass = 0;
    for (const t of o) { mass += p[t]; const f = coverage(pol, mass, 0); val += v[t] * (f - prev); prev = f; }
    best = Math.max(best, val);
  }
  close(rowValue(p, {}, v, 0, [pol], coverage).value, best, 1e-12);
  // the credit price is charged per reroll credit
  close(rowValue(p, {}, v, 0.1, [pol], coverage).value, best - 0.1 * pol.cost, 1e-12);
});

test('a mix of settings: two rare wanted tasks under a tight budget beat any one setting', () => {
  const ad2 = { s1: { activities: [{ id: 'a', level: 1, baseQty: 1 }] }, s2: { activities: [{ id: 'b', level: 1, baseQty: 1 }] }, s3: { activities: [{ id: 'c', level: 1, baseQty: 1 }] } };
  const c2 = { ad: ad2, levels: {}, weights: { skills: { s1: 0, s2: 0, s3: 0 } }, mobs: [] };
  const tr = { A: trk({ x: 100 }), B: trk({ y: 100 }), C: trk({ z: 1 }) };
  const pol = rowPolicies({ maxS: 0, maxC: 0, slayLane: false });
  const sp = { ...base, policies: pol };
  const nd = { xp: { x: 1000, y: 1000 } };
  const B = 75;
  const d0 = drawsFor(c2, s0);
  const r = allocateLevered(allocate, tr, nd, undefined, undefined, undefined, undefined, { ...sp, p: d0.p, q: d0.q, levers: { ctx: c2, budget: { total: B, individual: {} }, settings: [s0] } });
  let bf = Infinity;
  for (let a = -5; a <= 5; a++) for (let b = -5; b <= 5; b++) for (let c = -5; c <= 5; c++) {
    if (totalCost(a) + totalCost(b) + totalCost(c) > B) continue;
    const d = drawsFor(c2, { skills: { s1: a, s2: b, s3: c }, acts: {} });
    bf = Math.min(bf, allocateQueued(allocate, tr, nd, undefined, undefined, undefined, undefined, { ...sp, p: d.p, q: d.q }).finish);
  }
  assert.ok(r.finish <= bf * (1 + 1e-7));
});

test('activity and mob levers spend their own pools', () => {
  const ad3 = { s1: { activities: [{ id: 'a', level: 1, baseQty: 1 }, { id: 'a2', level: 1, baseQty: 3 }] } };
  const c3 = { ad: ad3, levels: {}, weights: { skills: { s1: 0 } }, mobs: ['m1', 'm2'] };
  const tr = { A: trk({ x: 100 }), A2: trk({ w: 1 }), M1: trk({ k: 50 }), M2: trk({ z: 1 }) };
  const sp = { typeOf: { A: 'act:s1:a', A2: 'act:s1:a2', M1: 'mob:m1', M2: 'mob:m2' }, rowsPerHour: { A: 10, A2: 10, M1: 10, M2: 10 }, combat: new Set(['M1', 'M2']), policies: rowPolicies({ maxS: 2, maxC: 1 }), creditStock: 0, thanksPerHour: 0 };
  const nd = { xp: { x: 1000, k: 300 } };
  const st = { skills: { s1: 0 }, acts: {} }, d = drawsFor(c3, st);
  const r0 = allocateQueued(allocate, tr, nd, undefined, undefined, undefined, undefined, { ...sp, p: d.p, q: d.q });
  const run = budget => allocateLevered(allocate, tr, nd, undefined, undefined, undefined, undefined, { ...sp, p: d.p, q: d.q, levers: { ctx: c3, budget, settings: [st] } });
  const rS = run({ total: 0, individual: { s1: 15 } }), rM = run({ total: 0, individual: { slay: 15 } });
  assert.ok(rS.finish < r0.finish - 1e-6 && rM.finish < r0.finish - 1e-6);
  for (const x of rS.taskQueue.levers.settings) assert.ok(!x.setting.acts.slay || Object.values(x.setting.acts.slay).every(v => !v));
  for (const x of rM.taskQueue.levers.settings) assert.ok(!x.setting.acts.s1 || Object.values(x.setting.acts.s1).every(v => !v));
});

// --- through the simulator and the live prices (opts.planLevers) ---
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { taskProbes } from '../src/core/sim/rates.js';
import { nowPrices, pricedColumn, snapshotOf } from '../src/core/sim/optionValue.js';
import { leverPlanHtml } from '../src/ui/panel.js';

test('the first split with lever planning: no later finish, an affordable setting, and each track of the split is worth its hour less its type\'s rent', () => {
  const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
  const X = l => xpTable.xpForLevel[l];
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
  const ad2 = { fish: acts('fish', 'gathering'), mine: acts('mine', 'gathering') };
  const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad2 });
  const p = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368, skills: { fish: { xp: X(45) + 10 }, mine: { xp: X(33) + 7 } }, rerollCredits: 0 };
  const ctx = { ad: ad2, levers: {}, measured: { goldPerAction: {} }, goals: { fish: X(46), mine: X(40) }, taskQueue: { weights: { skills: { fish: 0, mine: 0 } }, slayData: {}, master: 'tier1' }, leverBudget: 200, skillCredits: { fish: 30, mine: 30 } };
  const probe = { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) };
  const plain = simulate(m, p, {}, ctx, { expected: false, firstSplit: probe }).firstSplit;
  const fs = simulate(m, p, {}, ctx, { expected: false, firstSplit: probe, planLevers: true }).firstSplit;
  assert.equal(plain.levers, null);
  assert.ok(fs.finish <= plain.finish * (1 + 1e-9), fs.finish + ' vs ' + plain.finish);
  // (here the tiers no track runs are spill rows, which take no time, so the queue is not scarce and no setting helps:
  // the gain itself is checked against brute force above)
  assert.ok(fs.levers && fs.levers.settings.length >= 1);
  near1(fs.levers.settings.reduce((a, x) => a + x.share, 0), 1);
  for (const x of fs.levers.settings) assert.ok(affordable(x.setting, fs.levers.budget));
  const snap = snapshotOf(fs, null);
  assert.equal(snap.error, undefined);
  let n = 0;
  for (const id in fs.shares) {
    if (!(fs.shares[id] > 0)) continue;
    const col = pricedColumn(fs.lp, id, fs.prices);
    near1(Object.values(col.terms).reduce((a, b) => a + b, 0) - col.rent, 1, id + ' dual');
    n++;
  }
  assert.ok(n >= 2);
  // nowPrices carries the settings to the app, and only when asked
  assert.equal(nowPrices(m, p, ctx).levers, undefined);
  const lv = nowPrices(m, p, ctx, { planLevers: true }).levers;
  assert.deepEqual(lv.settings.map(x => x.setting), fs.levers.settings.map(x => x.setting));
  assert.match(leverPlanHtml(lv), /Weight points by today's solve/);
});
const near1 = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);

test('leverPlanHtml lists only the points that change, and says so when none does', () => {
  const cur = { skills: { fish: 0, mine: 1 }, acts: { fish: { fish_a: 0 }, slay: { rat: 0 } } };
  const h = leverPlanHtml({ current: cur, settings: [{ setting: { skills: { fish: 2, mine: 1 }, acts: { fish: { fish_a: -1 }, slay: { rat: 0 } } }, share: 1 }], budget: { total: 100, individual: {} } });
  assert.match(h, /<td>fish<\/td><td>skill<\/td><td class="r">0<\/td><td class="r chg">2<\/td>/);
  assert.match(h, /<td>fish a<\/td><td>fish task<\/td><td class="r">0<\/td><td class="r chg">-1<\/td>/);
  assert.ok(!/<td>mine<\/td>/.test(h) && !/<td>rat<\/td>/.test(h));
  assert.match(leverPlanHtml({ current: cur, settings: [{ setting: cur, share: 1 }], budget: {} }), /already match/);
  assert.equal(leverPlanHtml(null), '');
});

test('allocateLevered reports the finish with the starting setting alone beside its own', () => {
  const r = levered(400), lv = r.taskQueue.levers;
  close(lv.baseFinish, fixed(s0).finish, 1e-9);
  close(lv.finish, r.finish, 0);
  assert.ok(lv.finish < lv.baseFinish);
  // with no credits there is nothing to gain: both are the same finish
  const r0 = levered(0).taskQueue.levers;
  close(r0.finish, r0.baseFinish, 1e-12);
});

test('a locked lever stays at its value through the search and the solve', () => {
  const run = locks => { const d = drawsFor(dctx, s0); return allocateLevered(allocate, tracks, need, undefined, undefined, undefined, undefined, { ...base, p: d.p, q: d.q, levers: { ctx: { ...dctx, locks }, budget: { total: 400, individual: {} }, settings: [s0] } }); };
  const free = run(null), held = run({ skills: { s1: true } });
  // free: the skill with the track that pays (s1) is raised
  assert.ok(free.taskQueue.levers.settings.some(x => x.share > 1e-9 && x.setting.skills.s1 > 0));
  // locked: s1 never moves, the others still do, and the finish is no better than the free one
  for (const x of held.taskQueue.levers.settings) assert.equal(x.setting.skills.s1, 0);
  assert.ok(held.taskQueue.levers.settings.some(x => x.setting.skills.s2 !== 0 || x.setting.skills.s3 !== 0));
  assert.ok(held.finish >= free.finish * (1 - 1e-9));
  assert.ok(held.finish < fixed(s0).finish);
  // every lever locked: the starting setting is all there is
  const all = run({ skills: { s1: true, s2: true, s3: true }, inner: { s1: true, s2: true, s3: true } });
  assert.equal(all.taskQueue.levers.settings.length, 1);
  close(all.finish, fixed(s0).finish, 1e-9);
});
