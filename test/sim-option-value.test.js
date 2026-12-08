// Task LP: a rolled task's worth under the plan's prices (core/sim/optionValue.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, taskProbes, probeId, gameTaskRange, plunderGoldPerSuccess } from '../src/core/sim/rates.js';
import { simulate } from '../src/core/sim/simulate.js';
import { nowPrices, optionWorth, rollWorth, pricedColumn, snapshotOf, rerollGain, rollAtoms, oneSidedTerms } from '../src/core/sim/optionValue.js';
import { allocate } from '../src/core/sim/allocate.js';
import { realisticAccount } from './realistic-account.js';
import { luckChanceFor } from '../src/core/rules.js';
import { taskWalkPx, walkVigorXp } from '../src/core/sim/walking.js';
import { realAccount, realDataMissing } from './real-account.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TIER_LEVELS.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { brew: acts('brew', 'processing'), fish: acts('fish', 'gathering') };
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
const base = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368 };
const ctx0 = { ad, levers: {}, measured: { goldPerAction: {} } };
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const fishOpt = (tier, quantity, extra = {}) => ({ kind: 'skill', task: { skill: 'fish', activityId: 'fish' + tier, quantity, ...extra } });

// One requirement, one track: minimise h subject to h · r ≥ need has the dual y = 1 / r, r the top tier's XP per hour
// (the lucky-mixed rate of rates.js). So by hand: a normal task of q fish at the top tier is worth its XP ÷ r hours.
test('one goal, one track: the dual is 1 / (the track\'s XP per hour), and a task is worth its XP at it', () => {
  const p = { ...base, skills: { fish: { xp: 50e6 + 5 } } };
  const ctx = { ...ctx0, goals: { fish: 50e6 + 5 + 4000 } };
  const snap = nowPrices(m, p, ctx);
  assert.equal(snap.error, undefined);
  const st = initState(p, m), pp = toPlayer(st, p);
  const r = trackRates(st, p, m, ctx)['skill:fish:t10'].xp.fish;
  near(snap.prices.xp.fish, 1 / r, 1e-12, 'dual');
  near(snap.finish, 4000 / r, 1e-12, 'finish');
  assert.equal(snap.walk, null); // this model has no map
  for (const [q, lucky] of [[60, false], [17, false], [60, true]]) {
    const task = { skill: 'fish', activityId: 'fish10', quantity: q, lucky };
    const tr = m.skilling.taskRates(pp, task, { req: 99, successXP: ad.fish.activities[10].successXP });
    const w = optionWorth(m, p, ctx, { kind: 'skill', task }, snap);
    near(w.hours, tr.seconds / 3600, 1e-12, 'hours');
    near(w.worth, tr.xp / r, 1e-12, 'worth');
    near(w.net, tr.xp / r - tr.seconds / 3600, 1e-9, 'net');
    assert.deepEqual(Object.keys(w.terms), ['xp:fish']);
  }
  // progress already made is not paid again
  near(optionWorth(m, p, ctx, fishOpt(10, 60, { progress: 20 }), snap).worth, optionWorth(m, p, ctx, fishOpt(10, 40), snap).worth, 1e-12);
});

test('a rolled task on an optimal track has expected net 0 (normal and lucky by the lucky chance), to 1e-9', () => {
  const p = { ...base, skills: { fish: { xp: X(42) + 10 }, brew: { xp: X(33) + 7 }, luck: { xp: X(20) } } };
  const ctx = { ...ctx0, goals: { fish: X(43), brew: X(34), luck: X(20) + 50 } };
  const r = simulate(m, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const fs = r.firstSplit, snap = snapshotOf(fs, null);
  assert.equal(snap.error, undefined);
  const used = Object.keys(fs.shares).filter(id => fs.shares[id] > 0);
  assert.ok(used.length >= 2, used.join());
  for (const id of used) {
    // LP duality on the split's own column: an hour on a track with time is worth exactly an hour
    const col = pricedColumn(fs.lp, id, fs.prices);
    near(Object.values(col.terms).reduce((a, b) => a + b, 0) - col.rent, 1, 1e-9, id);
    const src = fs.lp.tracks[id].src, e = snap.acts[src.skill + ':' + src.activityId];
    const net = lucky => optionWorth(m, p, ctx, { kind: 'skill', task: { skill: src.skill, activityId: src.activityId, quantity: 53, lucky } }, snap).net;
    assert.ok(e.chance > 0 && e.chance < 1);
    near((1 - e.chance) * net(false) + e.chance * net(true), 0, 1e-9, id + ' expected net');
    assert.ok(net(true) > 0 && net(false) < 0, 'a lucky task beats the plan\'s average hour, a normal one is under it');
    near(rollWorth(m, p, ctx, snap, src.skill + ':' + src.activityId).net, 0, 1e-9, id + ' rollWorth');
  }
});

test('the plan-priced pick is the option the LP prefers: the tier with time over a tier it gives none', () => {
  const p = { ...base, skills: { fish: { xp: X(45) + 10 }, brew: { xp: X(5) } } };
  const ctx = { ...ctx0, goals: { fish: X(46) } };
  const r = simulate(m, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const snap = snapshotOf(r.firstSplit, null);
  const used = Object.keys(r.firstSplit.shares).filter(id => r.firstSplit.shares[id] > 0);
  assert.deepEqual(used, ['skill:fish:t4']); // level 45: tier 4 is the best it can do
  const nets = [0, 1, 2, 3, 4].map(t => optionWorth(m, p, ctx, fishOpt(t, 60), snap).net);
  for (let t = 0; t < 4; t++) assert.ok(nets[t] < nets[4] - 1e-6, 'tier ' + t + ': ' + nets[t] + ' vs ' + nets[4]);
  assert.ok(nets.every(v => v < 0)); // a normal task is under the lucky-mixed hour
  // every tier's column was priced though only the undominated one was a candidate of the split
  assert.deepEqual(Object.keys(r.firstSplit.lp.tracks).filter(id => id.startsWith('skill:fish')), ['skill:fish:t4']);
  // not unlocked: no track, said so
  assert.match(optionWorth(m, p, ctx, fishOpt(5, 60), snap).unpriced, /no track/);
  // a skill that is no goal is worth nothing under these prices: it only costs its time
  const b = optionWorth(m, p, ctx, { kind: 'skill', task: { skill: 'brew', activityId: 'brew0', quantity: 40 } }, snap);
  near(b.worth, 0, 1e-12); assert.ok(b.net < 0); assert.equal(b.variant, 'scrap');
});

test('the probes: two sizes separate an hour of actions from a completed task; the split is not changed by them', () => {
  const p = { ...base, skills: { fish: { xp: X(42) + 10 }, brew: { xp: X(33) + 7 } } };
  const ctx = { ...ctx0, goals: { fish: X(43), brew: X(34) } };
  const st = initState(p, m);
  const pr = taskProbes(st, p, m, ctx);
  const a = pr[probeId('skill', 'fish', 'fish4', 0, 1, false)], b = pr[probeId('skill', 'fish', 'fish4', 0, 2, false)];
  near(a.xp.fish, b.xp.fish, 1e-12, 'XP per hour does not depend on the size');
  near(a.src.tasksPerHour, 2 * b.src.tasksPerHour, 1e-12, 'tasks per hour ∝ 1 / size');
  assert.equal(a.src.probe.size * 2, b.src.probe.size);
  assert.equal(a.src.walk, undefined); assert.equal(a.src.stamp, undefined);
  // Brew has no Farm here: its real-input probe and its Scrap one (half the XP)
  near(pr[probeId('skill', 'brew', 'brew3', 0, 1, true)].xp.brew * 2, pr[probeId('skill', 'brew', 'brew3', 0, 1, false)].xp.brew, 1e-12);
  const plain = simulate(m, p, {}, ctx, { expected: false, firstSplit: {} }).firstSplit;
  const probed = simulate(m, p, {}, ctx, { expected: false, firstSplit: { tracks: () => pr } }).firstSplit;
  assert.deepEqual(probed.shares, plain.shares);
  assert.deepEqual(probed.prices, plain.prices);
  assert.equal(probed.finish, plain.finish);
  assert.equal(plain.probes, null);
  // and the run without the option is the run as ever
  const full = simulate(m, p, {}, ctx, { expected: false });
  assert.ok(full.finishHours > 0 && full.firstSplit === undefined);
  near(plain.finish, full.finishHours, 1e-6, 'two goals at constant rates until the first level');
});

test('no split, no prices: said, not guessed', () => {
  const p = { ...base, skills: { fish: { xp: X(50) } } };
  const snap = nowPrices(m, p, { ...ctx0, goals: { fish: X(40) } });
  assert.match(snap.error, /no split/);
  assert.match(optionWorth(m, p, ctx0, fishOpt(0, 60), snap).unpriced, /no split/);
  assert.match(optionWorth(m, p, ctx0, fishOpt(0, 60), null).unpriced, /no plan prices/);
  const ok = nowPrices(m, { ...base, skills: { fish: { xp: X(45) } } }, { ...ctx0, goals: { fish: X(46) } });
  assert.match(optionWorth(m, p, ctx0, { kind: 'quest', task: {} }, ok).unpriced, /not a skilling or slay task/);
  assert.match(optionWorth(m, p, ctx0, fishOpt(4, 60, { progress: 60 }), ok).unpriced, /nothing left/);
});

// A map: fishing at two nodes 300 and 900 from their bank, so a task walks to its node and makes bank trips.
test('walking: bank trips at the task\'s own node and the travel to it, as rates.js costs a task; E[net] = 0 on the track', () => {
  const P = (x, y = 0) => ({ x, y });
  const nodes = [
    { id: 'bank', type: 'bank', position: P(0) },
    { id: 'near', type: 'skill', position: P(300), nearestBankId: 'bank', nearestBankDistance: 300, nearestBankPath: [P(300), P(0)], activities: ad.fish.activities.map(a => a.id) },
    { id: 'far', type: 'skill', position: P(0, 900), nearestBankId: 'bank', nearestBankDistance: 900, nearestBankPath: [P(0, 900), P(0)], activities: ad.fish.activities.map(a => a.id) },
  ];
  const mw = createModel({ nodes, paths: { bankPaths: {} }, encounters: [], items: {}, xpTable, activitiesData: ad });
  const p = { ...base, skills: { fish: { xp: X(45) + 10 }, vigor: { xp: X(10) } } };
  const ctx = { ...ctx0, goals: { fish: X(46) }, nodeLevers: { fish: { far: 2 } } };
  const snap = nowPrices(mw, p, ctx);
  assert.equal(snap.error, undefined);
  assert.ok(snap.walk && snap.walk.v > 0 && snap.walk.B === 28);
  const q = 60, e = snap.acts['fish:fish4'];
  const at = (node, from) => optionWorth(mw, p, ctx, fishOpt(4, q), snap, { node, from });
  const none = optionWorth(mw, p, ctx, fishOpt(4, 20), snap, { node: 'near' }); // 20 fish fit the bag: no trip
  near(none.hours, 20 * e.real.n.hoursPerUnit, 1e-12);
  const trips = Math.ceil(q / 28) - 1;
  near(at('near').hours - q * e.real.n.hoursPerUnit, trips * 2 * 300 / snap.walk.v / 3600, 1e-9, 'bank trips at the near node');
  near(at('far').hours - at('near').hours, trips * 2 * 600 / snap.walk.v / 3600, 1e-9, 'the far node\'s trips are longer');
  near(at('far', 'near').hours - at('far').hours, mw.dist('near', 'far') / snap.walk.v / 3600, 1e-9, 'travel from the last node');
  assert.equal(at('far', 'far').hours, at('far').hours);
  // the option's node read from the task when the caller names none
  assert.equal(optionWorth(mw, p, ctx, fishOpt(4, q, { nodeId: 'far' }), snap).hours, at('far').hours);
  // the track of the split is the average rolled task (lucky chance, size range, node odds, the walk from another
  // task of the track): its expected net is 0
  near(rollWorth(mw, p, ctx, snap, 'fish:fish4').net, 0, 1e-9, 'E[net]');
  // Vigor is no goal here, so the walk's Vigor XP is worth nothing; with a Vigor goal it is priced at its dual
  const ctx2 = { ...ctx, goals: { fish: X(46), vigor: X(11) } };
  const s2 = nowPrices(mw, p, ctx2);
  const w2 = optionWorth(mw, p, ctx2, fishOpt(4, q), s2, { node: 'far' });
  if (s2.prices.xp.vigor > 0) near(w2.terms['xp:vigor'], walkVigorXp(trips * 2 * 900) * s2.prices.xp.vigor, 1e-9);
  assert.ok(taskWalkPx({ m: mw, nodes: [{ id: 'far', p: 1, bankPx: 900 }], kind: 'gather', q, s: 1, itemsPerProgress: 1, B: 28 }).bank === trips * 1800);
});

// The task queue (ctx.taskQueue): the split is one the queue can play, a scarce type is charged a rent per task, and a
// reroll is weighed at the plan's price of a credit.
test('task queue: E[net] = rent on the split\'s tracks; a reroll\'s expected best net against the credits it costs', () => {
  const ad2 = { fish: ad.fish, mine: acts('mine', 'gathering') };
  const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad2 });
  const p = { ...base, skills: { fish: { xp: X(45) + 10 }, mine: { xp: X(33) + 7 } }, rerollCredits: 40 };
  const ctx = { ...ctx0, ad: ad2, goals: { fish: X(46), mine: X(34) }, taskQueue: { weights: { skills: {} }, slayData: {}, master: 'tier1' } };
  const r = simulate(m, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const fs = r.firstSplit, snap = snapshotOf(fs, null);
  assert.equal(snap.error, undefined);
  assert.ok(snap.queue && Math.abs(Object.values(snap.queue.p).reduce((a, b) => a + b, 0) - 1) < 1e-12);
  let n = 0;
  for (const id in fs.shares) {
    if (!(fs.shares[id] > 0)) continue;
    const col = pricedColumn(fs.lp, id, fs.prices);
    near(Object.values(col.terms).reduce((a, b) => a + b, 0) - col.rent, 1, 1e-9, id + ' dual');
    const src = fs.lp.tracks[id].src;
    if (src.stampOf) continue;
    const w = rollWorth(m, p, ctx, snap, src.skill + ':' + src.activityId);
    near(w.net, w.rent, 1e-9, id + ' E[net] = rent');
    n++;
  }
  assert.ok(n >= 2);
  // the reroll: two independent draws from the lane, by brute force over every pair of outcomes
  const { atoms, rest } = rollAtoms(m, p, ctx, snap, 'skills');
  near(atoms.reduce((a, x) => a + x.pr, 0) + rest, 1, 1e-12, 'the outcomes are a distribution');
  assert.ok(atoms.length > 100);
  const worst = atoms[0].net, top = atoms[atoms.length - 1].net;
  for (const kept of [worst - 1, (worst + top) / 2, top + 1]) {
    let e = 0;
    const all = [...atoms, { net: -Infinity, pr: rest }];
    for (const a of all) for (const b of all) e += a.pr * b.pr * Math.max(kept, a.net, b.net);
    const g = rerollGain(m, p, ctx, snap, { lane: 'skills', kept });
    near(g.expected, e, 1e-9, 'E[max] at kept ' + kept);
    near(g.gain, e - kept, 1e-9);
    assert.equal(g.credits, 5);
    assert.equal(g.creditHours, snap.prices.pool['q:credits'] || 0);
    assert.equal(g.pays, g.gain > 5 * g.creditHours);
  }
  // nothing can beat an option better than every outcome: no gain, never pays
  const none = rerollGain(m, p, ctx, snap, { lane: 'skills', kept: top + 1 });
  near(none.gain, 0, 1e-12); assert.equal(none.pays, false);
  // a worse kept option gains more; outcomes the caller rules out count as no better than the kept one
  assert.ok(rerollGain(m, p, ctx, snap, { kept: worst - 1 }).gain > rerollGain(m, p, ctx, snap, { kept: (worst + top) / 2 }).gain);
  const few = rerollGain(m, p, ctx, snap, { kept: worst - 1, usable: t => !t.startsWith('act:fish') });
  assert.ok(few.gain < rerollGain(m, p, ctx, snap, { kept: worst - 1 }).gain && few.rest > rest);
  // the slay lane rolls mobs and costs 10; no queue model, no rule
  assert.equal(rerollGain(m, p, ctx, snap, { lane: 'slay', kept: 0 }).credits, 10);
  assert.equal(rerollGain(m, p, ctx, { ...snap, queue: null }, { kept: 0 }), null);
});

// --- hand fixtures with known duals (review I2): nothing below needs the private game data ---

// allocate.js itself on programmes small enough to solve by hand; pricedColumn must give every track with time an
// hour's worth, term by term, with the signs of the header.
test('pricedColumn on hand LPs: XP, gold, Λ, a pool (made − used) and a general row, each with its sign', () => {
  const trk = (xp, more = {}) => ({ known: true, hours: 1, xp, luckXp: 0, gold: 0, drops: [], ...more });
  const sum = c => Object.values(c.terms).reduce((a, b) => a + b, 0);
  // a pool: G makes 5 P an hour, U earns 10 x an hour and uses 5 P. 100 x: 10 h each. One P more in the bank saves
  // 1/5 h of G (pool price 0.2); one x more costs 1/10 h of U and 1/10 h of G (0.2).
  {
    const call = { tracks: { G: trk({}), U: trk({ x: 10 }) }, aux: { pools: { P: { G: 5, U: -5 } }, stock: { P: 0 } } };
    const r = allocate(call.tracks, { xp: { x: 100 } }, undefined, undefined, call.aux);
    near(r.finish, 20, 1e-12); near(r.prices.xp.x, 0.2, 1e-12); near(r.prices.pool.P, 0.2, 1e-12);
    assert.deepEqual(pricedColumn(call, 'U', r.prices), { terms: { 'xp:x': 10 * r.prices.xp.x, 'pool:P': -5 * r.prices.pool.P }, rent: 0 });
    assert.deepEqual(pricedColumn(call, 'G', r.prices), { terms: { 'pool:P': 5 * r.prices.pool.P }, rent: 0 });
    near(sum(pricedColumn(call, 'U', r.prices)), 1, 1e-12); near(sum(pricedColumn(call, 'G', r.prices)), 1, 1e-12);
    assert.ok(pricedColumn(call, 'U', r.prices).terms['pool:P'] < 0, 'a track that uses a pool pays for it');
  }
  // a general row with a column: A earns 10 x an hour; an hour of B makes 4 units of column c (row R: 4 h_B − c = 0)
  // and a unit of c gives 1 y. 100 x and 40 y: 10 h each. One y more costs 1/4 h of B (0.25); raising R's right-hand
  // side by one takes a unit of c away, 1/4 h of B again (row price +0.25).
  {
    const call = { tracks: { A: trk({ x: 10 }), B: trk({}) }, aux: { cols: { c: { xp: { y: 1 } } }, rows: { R: { tracks: { B: 4 }, cols: { c: -1 }, eq: true } } } };
    const r = allocate(call.tracks, { xp: { x: 100, y: 40 } }, undefined, undefined, call.aux);
    near(r.finish, 20, 1e-12); near(r.prices.row.R, 0.25, 1e-12); near(r.prices.xp.y, 0.25, 1e-12); near(r.prices.xp.x, 0.1, 1e-12);
    const a = pricedColumn(call, 'A', r.prices), b = pricedColumn(call, 'B', r.prices);
    assert.deepEqual(Object.keys(b.terms), ['row:R']);
    near(b.terms['row:R'], 4 * r.prices.row.R, 1e-12); assert.ok(b.terms['row:R'] > 0);
    near(sum(a), 1, 1e-12); near(sum(b), 1, 1e-12);
    // the same row as one of the queue's own (q:rows): not in the worth, it is the rent (charged, so the other sign)
    const q = { tracks: call.tracks, aux: { rows: { 'q:rows': call.aux.rows.R } } };
    const qb = pricedColumn(q, 'B', { ...r.prices, row: { 'q:rows': r.prices.row.R } });
    assert.deepEqual(qb.terms, {}); near(qb.rent, -1, 1e-12);
  }
  // gold and Λ: 40 gold at 4 an hour and 0.5 Λ at 0.1 an hour on two tracks: prices 1/4 and 10
  {
    const call = { tracks: { G: trk({}, { gold: 4 }), L: trk({}) }, logRates: { L: { k: 0.1 } } };
    const r = allocate(call.tracks, { xp: {}, gold: 40, log: { k: 0.5 } }, undefined, call.logRates);
    near(r.finish, 15, 1e-12); near(r.prices.gold, 0.25, 1e-12); near(r.prices.log.k, 10, 1e-12);
    assert.deepEqual(pricedColumn(call, 'G', r.prices), { terms: { gold: 4 * r.prices.gold }, rent: 0 });
    assert.deepEqual(pricedColumn(call, 'L', r.prices), { terms: { 'log:k': 0.1 * r.prices.log.k }, rent: 0 });
  }
});

const adS = { mine: acts('mine', 'gathering'), smith: acts('smith', 'processing') };
const mS = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adS });
const smithOpt = (q, extra = {}) => ({ kind: 'skill', task: { skill: 'smith', activityId: 'smith4', quantity: q, ...extra } });

// Mining and smithing, both goals, Mine's small: the ore mined on the way to the Mine goal feeds real smithing, the
// rest of Smith is on Scrap (half XP). Both smith tracks have time, so by hand: Smith XP is priced at 1 / (the Scrap
// track's XP per hour), and an ore at what it saves, 1 / (the real track's ore per hour) (real pays twice Scrap's XP
// for the same hour).
test('a binding raw pool: the ore\'s dual by hand; a real-input task pays units × use × dual, a mining task earns it', () => {
  const p = { ...base, skills: { mine: { xp: X(45) }, smith: { xp: X(45) + 3 } } };
  const ctx = { ...ctx0, ad: adS, goals: { smith: X(46), mine: X(45) + 2000 } };
  const r = simulate(mS, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const fs = r.firstSplit, snap = snapshotOf(fs, null);
  assert.equal(snap.error, undefined);
  const ORE = 'raw:mine:t4', real = fs.lp.tracks['skill:smith:t4'], scrap = fs.lp.tracks['skill:smith:t4:scrap'];
  for (const id of ['skill:smith:t4', 'skill:smith:t4:scrap', 'skill:mine:t4']) assert.ok(fs.shares[id] > 0, id + ' has time');
  near(snap.prices.xp.smith, 1 / scrap.xp.smith, 1e-9, 'Smith XP dual');
  near(snap.prices.pool[ORE], 1 / real.src.uses[ORE], 1e-9, 'ore dual');
  assert.ok(!snap.oneSided.includes('pool:' + ORE), 'ore flows through the pool: its price is two-sided');
  // a normal task of q bars on real ore: its actions use (1 − save) ore each (Ruling AL: a failed action too)
  const st = initState(p, mS), pp = toPlayer(st, p);
  const q = 40, tr = mS.skilling.taskRates(pp, smithOpt(q).task, { req: 40, successXP: adS.smith.activities[4].successXP });
  const use = tr.actions * (1 - tr.doubleOrSave);
  const w = optionWorth(mS, p, ctx, smithOpt(q), snap, { stock: { [ORE]: 1e6 } });
  assert.equal(w.variant, 'real');
  near(w.terms['pool:' + ORE], -use * snap.prices.pool[ORE], 1e-9, 'ore paid');
  assert.ok(w.terms['pool:' + ORE] < 0);
  near(w.terms['xp:smith'], tr.xp * snap.prices.xp.smith, 1e-9, 'XP earned');
  near(w.hours, tr.seconds / 3600, 1e-12);
  near(w.delta[ORE], -use, 1e-9, 'ore out of the bank');
  // the real track is the average real task: expected net 0 (lucky by its chance)
  const e = snap.acts['smith:smith4'];
  const net = lucky => optionWorth(mS, p, ctx, smithOpt(q, { lucky }), snap, { stock: { [ORE]: 1e6 } }).net;
  near((1 - e.chance) * net(false) + e.chance * net(true), 0, 1e-9, 'E[net] on real ore');
  // the same task with no ore is the Scrap one: half the XP, nothing used
  const sc = optionWorth(mS, p, ctx, smithOpt(q), snap, { stock: {} });
  assert.equal(sc.variant, 'scrap');
  near(sc.terms['xp:smith'], tr.xp / 2 * snap.prices.xp.smith, 1e-9);
  assert.equal(sc.terms['pool:' + ORE], undefined); assert.deepEqual(sc.delta, {});
  // a mining task earns its ore at the same price, next to its XP
  const mt = { skill: 'mine', activityId: 'mine4', quantity: 30 };
  const mr = mS.skilling.taskRates(pp, mt, { req: 40, successXP: adS.mine.activities[4].successXP });
  const mw = optionWorth(mS, p, ctx, { kind: 'skill', task: mt }, snap);
  near(mw.delta[ORE], 30, 1e-9); near(mw.terms['pool:' + ORE], 30 * snap.prices.pool[ORE], 1e-9);
  near(mw.terms['xp:mine'], mr.xp * snap.prices.xp.mine, 1e-9);
});

test('a part-fed task: the units the stock feeds on real input, the rest on Scrap, said in parts', () => {
  const p = { ...base, skills: { mine: { xp: X(45) }, smith: { xp: X(45) + 3 } } };
  const ctx = { ...ctx0, ad: adS, goals: { smith: X(46), mine: X(45) + 2000 } };
  const snap = nowPrices(mS, p, ctx);
  const ORE = 'raw:mine:t4', q = 40, f = snap.acts['smith:smith4'].real.n, y = snap.prices.xp.smith, z = snap.prices.pool[ORE];
  const pp = toPlayer(initState(p, mS), p);
  const tr = mS.skilling.taskRates(pp, smithOpt(q).task, { req: 40, successXP: adS.smith.activities[4].successXP });
  const perUnit = tr.actions * (1 - tr.doubleOrSave) / q;
  near(f.uses[ORE], perUnit, 1e-9, 'ore per unit of progress');
  // ore for 9.5 units: 9 are fed
  const w = optionWorth(mS, p, ctx, smithOpt(q), snap, { stock: { [ORE]: 9.5 * perUnit } });
  assert.equal(w.variant, 'part-fed');
  near(w.terms['pool:' + ORE], -9 * perUnit * z, 1e-9);
  near(w.terms['xp:smith'], (9 + (q - 9) / 2) * (tr.xp / q) * y, 1e-9, '9 units at full XP, 31 at half');
  near(w.hours, tr.seconds / 3600, 1e-12, 'Scrap takes the same time');
  near(w.delta[ORE], -9 * perUnit, 1e-9);
  const note = w.parts.find(x => x.note);
  assert.match(note.label, /^part-fed: 9 of 40 on real input/); assert.equal(note.hours, 0);
  near(w.parts.reduce((a, x) => a + x.hours, 0), w.net, 1e-12, 'the parts still sum to the net');
  // exactly enough for 10, and one grain short of it
  assert.equal(optionWorth(mS, p, ctx, smithOpt(10), snap, { stock: { [ORE]: 10 * f.uses[ORE] } }).variant, 'real');
  assert.equal(optionWorth(mS, p, ctx, smithOpt(10), snap, { stock: { [ORE]: 10 * f.uses[ORE] * (1 - 1e-9) } }).variant, 'part-fed');
});

// Smith the only goal: nothing is mined (Scrap beats an hour of mining and an hour of real smithing), so the ore
// pools have no stock and nothing moves them; allocate still returns a price for them, at the kink.
test('one-sided prices: a zero-stock pool nothing moves is listed, noted on the option, and left out of firm', () => {
  const p = { ...base, skills: { mine: { xp: X(45) }, smith: { xp: X(45) + 3 } } };
  const ctx = { ...ctx0, ad: adS, goals: { smith: X(46) } };
  const r = simulate(mS, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const fs = r.firstSplit, snap = snapshotOf(fs, null);
  assert.deepEqual(Object.keys(fs.shares).filter(id => fs.shares[id] > 0), ['skill:smith:t4:scrap']);
  const ORE = 'pool:raw:mine:t4';
  assert.ok(snap.prices.pool['raw:mine:t4'] > 0 && snap.oneSided.includes(ORE), snap.oneSided.join());
  assert.deepEqual(oneSidedTerms(fs), snap.oneSided);
  const mine = optionWorth(mS, p, ctx, { kind: 'skill', task: { skill: 'mine', activityId: 'mine4', quantity: 30 } }, snap);
  assert.deepEqual(mine.oneSided, [ORE]);
  near(mine.firm, mine.net - mine.terms[ORE], 1e-12); assert.ok(mine.firm < mine.net);
  assert.ok(mine.notes.some(n => /^one-sided price \(exact in one direction only/.test(n) && n.includes('raw:mine:t4')));
  assert.ok(mine.parts.some(x => x.label === 'Pool raw:mine:t4 (one-sided price)'));
  // an option with no such term: firm is the net
  const sc = optionWorth(mS, p, ctx, smithOpt(40), snap, { stock: {} });
  assert.deepEqual(sc.oneSided, []); assert.equal(sc.firm, sc.net);
  // with stock, or with something moving the pool, it is not listed
  const lp = fs.lp, moved = { ...fs, shares: { ...fs.shares, 'skill:mine:t4': 0.1 } };
  assert.ok(!oneSidedTerms(moved).includes(ORE));
  assert.ok(!oneSidedTerms({ ...fs, lp: { ...lp, aux: { ...lp.aux, stock: { ...lp.aux.stock, 'raw:mine:t4': 3 } } } }).includes(ORE));
  // a general row nothing moves, and one a column with units moves
  const row = { prices: { pool: {}, row: { R: 0.5, 'q:rows': 1 } }, shares: { A: 1 }, lp: { aux: { rows: { R: { tracks: { B: 1 }, cols: { c: 1 } }, 'q:rows': { tracks: {} } } }, production: {} } };
  assert.deepEqual(oneSidedTerms(row), ['row:R']);
  assert.deepEqual(oneSidedTerms({ ...row, lp: { ...row.lp, production: { c: 2 } } }), []);
});

test('a gold goal: gold priced at 1 / (gold per hour); the split is the account\'s now (gold held not donated, t = 0)', () => {
  const adG = { plunder: acts('plunder', 'gathering'), fish: ad.fish };
  const mG = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adG });
  const p = { ...base, skills: { plunder: { xp: X(5) }, fish: { xp: X(5) }, alms: { xp: 100 } }, gold: 700 };
  const ctx = { ad: adG, levers: {}, measured: { goldPerAction: { 'plunder:0': 40 } }, goals: { alms: 5000 } };
  const r = simulate(mG, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const fs = r.firstSplit, snap = snapshotOf(fs, null);
  assert.equal(snap.error, undefined);
  const tr = fs.lp.tracks['skill:plunder:t0'];
  assert.ok(tr.gold > 0 && fs.shares['skill:plunder:t0'] === 1);
  near(snap.prices.gold, 1 / tr.gold, 1e-12, 'gold dual');
  // the gold held is not donated before the split: it is counted against the requirement (Alms pays 1 XP a gold here)
  assert.equal(snap.t, 0); assert.deepEqual(snap.before, []);
  assert.ok(!r.timeline.some(e => e.kind === 'donate'));
  const st = initState(p, mG), pp = toPlayer(st, p);
  near(snap.finish, ((5000 - 100) / (1 + mG.skilling.xpBonus(pp, 'alms')) - 700) / tr.gold, 1e-9, 'finish');
  // a task's gold: the published gold of a successful action, by hand from the task's own figures
  const task = { skill: 'plunder', activityId: 'plunder0', quantity: 40 };
  const k = mG.skilling.taskRates(pp, task, { req: 1, successXP: adG.plunder.activities[0].successXP });
  const w = optionWorth(mG, p, ctx, { kind: 'skill', task }, snap);
  assert.deepEqual(Object.keys(w.terms), ['gold']);
  assert.ok(w.terms.gold > 0);
  near(w.hours, k.seconds / 3600, 1e-12);
  near(w.terms.gold, plunderGoldPerSuccess(0) * k.success * k.actions * snap.prices.gold, 1e-9, "Plunder's published gold per successful action at the dual");
  // a fishing task earns nothing the plan wants
  near(optionWorth(mG, p, ctx, fishOpt(0, 40), snap).worth, 0, 1e-12);
});

// Two gathering skills, both goals, no credits held: the queue cannot offer the two tasks in the plan's mix without
// rerolls, so a credit has a price. A skilling task pays 1 credit (K), every hour pays the Thank You credits (time).
test('reroll credits that bind: a task\'s credit and an hour\'s Thank You credits at the credit\'s dual; a reroll pays past 5 (10) credits\' worth', () => {
  const ad2 = { fish: ad.fish, mine: acts('mine', 'gathering') };
  const mQ = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad2 });
  const p = { ...base, skills: { fish: { xp: X(45) + 10 }, mine: { xp: X(33) + 7 } }, rerollCredits: 0 };
  const ctx = { ...ctx0, ad: ad2, goals: { fish: X(46), mine: X(33) + 300 }, taskQueue: { weights: { skills: {} }, slayData: {}, master: 'tier1' } };
  const r = simulate(mQ, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const fs = r.firstSplit, snap = snapshotOf(fs, null);
  assert.equal(snap.error, undefined);
  const c = snap.prices.pool['q:credits'];
  assert.ok(c > 0, 'credits bind');
  // per task: one credit, whatever the size and the luck; per hour: 10 credits a 12 h claim
  for (const L of ['n', 'l']) assert.deepEqual(snap.acts['fish:fish4'].real[L].task, { 'pool:q:credits': snap.acts['fish:fish4'].real[L].task['pool:q:credits'] });
  for (const L of ['n', 'l']) near(snap.acts['fish:fish4'].real[L].task['pool:q:credits'], c, 1e-9, 'one credit a task');
  assert.deepEqual(Object.keys(snap.time), ['pool:q:credits']);
  near(snap.time['pool:q:credits'], c * 10 / 12, 1e-9, 'Thank You credits an hour');
  const a = optionWorth(mQ, p, ctx, fishOpt(4, 30), snap), b = optionWorth(mQ, p, ctx, fishOpt(4, 60), snap);
  near(a.terms['pool:q:credits'], c * (1 + a.hours * 10 / 12), 1e-9);
  near(b.terms['pool:q:credits'] - a.terms['pool:q:credits'], c * (b.hours - a.hours) * 10 / 12, 1e-9, 'twice the size, still one credit');
  near(b.terms['xp:fish'], 2 * a.terms['xp:fish'], 1e-9);
  // the split's tracks: an hour is worth an hour, and the average rolled task nets the rent (not 0 here)
  let rents = 0;
  for (const id in fs.shares) {
    if (!(fs.shares[id] > 0)) continue;
    const col = pricedColumn(fs.lp, id, fs.prices);
    near(Object.values(col.terms).reduce((x, y) => x + y, 0) - col.rent, 1, 1e-9, id + ' dual');
    const src = fs.lp.tracks[id].src, w = rollWorth(mQ, p, ctx, snap, src.skill + ':' + src.activityId);
    near(w.net, w.rent, 1e-9, id + ' E[net] = rent');
    if (Math.abs(w.rent) > 1e-6) rents++;
  }
  assert.ok(rents >= 1, 'a rent that is not 0');
  // the reroll: it pays exactly when the gain is past 5 credits' worth on the skills lane
  assert.deepEqual(snap.oneSided, []);
  const { atoms } = rollAtoms(mQ, p, ctx, snap, 'skills');
  const worst = atoms[0].net, top = atoms[atoms.length - 1].net;
  const gainAt = kept => rerollGain(mQ, p, ctx, snap, { lane: 'skills', kept }).gain;
  assert.ok(gainAt(worst - 1) > 5 * c && Math.abs(gainAt(top)) < 1e-12);
  let lo = worst - 1, hi = top; // gain falls as the kept option gets better: bisect to gain = 5 c
  for (let i = 0; i < 200 && hi - lo > 1e-13; i++) { const mid = (lo + hi) / 2; if (gainAt(mid) > 5 * c) lo = mid; else hi = mid; }
  const gl = rerollGain(mQ, p, ctx, snap, { lane: 'skills', kept: lo }), gh = rerollGain(mQ, p, ctx, snap, { lane: 'skills', kept: hi });
  assert.equal(gl.pays, true); assert.equal(gh.pays, false);
  near(gl.gain, 5 * c, 1e-9, 'the flip is at 5 credits\' worth'); near(gh.gain, 5 * c, 1e-9);
  assert.equal(gl.credits, 5); assert.equal(gl.creditHours, c);
  // the slay lane's is 10 credits: the same gain pays there only past 10 c
  for (const [gain, pays] of [[10 * c * (1 + 1e-9), true], [10 * c * (1 - 1e-9), false], [7 * c, false]]) {
    const g = rerollGain(mQ, p, ctx, { ...snap, queue: { ...snap.queue, q: {} } }, { lane: 'slay', kept: 0, best: -gain });
    assert.equal(g.credits, 10); near(g.gain, gain, 1e-12); assert.equal(g.pays, pays, 'slay lane at ' + gain / c + ' credits\' worth');
  }
  for (const [gain, pays] of [[5 * c * (1 + 1e-9), true], [5 * c * (1 - 1e-9), false]]) {
    const g = rerollGain(mQ, p, ctx, { ...snap, queue: { ...snap.queue, p: {} } }, { lane: 'skills', kept: 0, best: -gain });
    assert.equal(g.pays, pays);
  }
  // one-sided terms: a reroll that pays only with them, or only without them, is not made
  const soft = { ...snap, oneSided: ['xp:fish'] };
  const sg = rerollGain(mQ, p, ctx, soft, { lane: 'skills', kept: lo, keptFirm: top + 1 });
  assert.equal(sg.paysFull, true); assert.equal(sg.firm.pays, false); assert.equal(sg.pays, false);
  const sg2 = rerollGain(mQ, p, ctx, soft, { lane: 'skills', kept: top + 1, keptFirm: -10 });
  assert.equal(sg2.paysFull, false); assert.equal(sg2.firm.pays, true); assert.equal(sg2.pays, false);
  assert.equal(rerollGain(mQ, p, ctx, { ...snap, oneSided: ['pool:q:credits'] }, { lane: 'skills', kept: worst - 1 }).pays, false, 'a one-sided credit price decides no reroll');
});

test('a fight on the split: a rolled slay task of its monster nets the rent; the reroll draws price the same stock as the kept option', () => {
  const { m: mr, p: p0, ctx: c0 } = realisticAccount();
  const mobs = mr.encounters.filter(e => e.taskId).map(e => e.taskId);
  const p = { ...p0, rerollCredits: 0 };
  const ctx = { ...c0, log: false, goals: { slay: X(11), fish: p.skills.fish.xp + 5000 }, taskQueue: { weights: { skills: {} }, slayData: { tierEncounters: { tier1: mobs } }, master: 'tier1' } };
  const r = simulate(mr, p, {}, ctx, { expected: false, firstSplit: { tracks: (st, p2, m2, c) => taskProbes(st, p2, m2, c) } });
  const fs = r.firstSplit, snap = snapshotOf(fs, null);
  assert.equal(snap.error, undefined);
  let n = 0;
  for (const id in fs.shares) {
    const src = fs.lp.tracks[id] && fs.lp.tracks[id].src;
    if (!(fs.shares[id] > 0) || !src || src.kind !== 'fight') continue;
    const col = pricedColumn(fs.lp, id, fs.prices);
    near(Object.values(col.terms).reduce((a, b) => a + b, 0) - col.rent, 1, 1e-9, id + ' dual');
    // M1: the rent of a monster is the solved programme's (its fight track is in the queue's spec)
    assert.equal(typeof snap.rent['mob:' + src.taskId], 'number', 'rent of ' + src.taskId);
    near(col.rent / src.slayTasksPerHour, snap.rent['mob:' + src.taskId], 1e-12);
    const w = rollWorth(mr, p, ctx, snap, src.taskId, { mob: true, kills: src.taskSize });
    near(w.net, w.rent, 1e-9, id + ' E[net] = rent');
    // by hand: the kills' Slay XP (and whatever else the fight pays) at the duals; a lucky task pays twice
    const e = snap.mobs[src.taskId];
    const one = lucky => optionWorth(mr, p, ctx, { kind: 'slay', task: { taskId: src.taskId, killTarget: 30, lucky } }, snap);
    near(one(false).hours, 30 / src.killsPerHour, 1e-9, 'hours of 30 kills');
    near(one(true).worth, 2 * one(false).worth, 1e-9); assert.ok(e.chance > 0);
    near(optionWorth(mr, p, ctx, { kind: 'slay', task: { taskId: src.taskId, killTarget: 40, killCount: 10 } }, snap).worth, one(false).worth, 1e-12, 'kills made are not paid again');
    n++;
  }
  assert.ok(n >= 1, 'a fight has time');
  // M2: the draws of a fresh roll are priced on the stock handed in, per stock (a different bank, different atoms)
  const a0 = rollAtoms(mr, p, ctx, snap, 'skills'), a1 = rollAtoms(mr, p, ctx, snap, 'skills', snap.stock);
  assert.equal(rollAtoms(mr, p, ctx, snap, 'skills'), a0, 'memoised');
  const real = Object.keys(snap.acts).find(k => snap.acts[k].real && Object.keys(snap.acts[k].real.n.uses).length);
  const pool = Object.keys(snap.acts[real].real.n.uses)[0];
  const rich = rollAtoms(mr, p, ctx, snap, 'skills', { ...snap.stock, [pool]: 1e9 });
  assert.notEqual(rich, a1);
  assert.equal(rollAtoms(mr, p, ctx, snap, 'skills', { ...snap.stock, [pool]: 1e9 }), rich);
  near(rich.atoms.reduce((s, x) => s + x.pr, 0) + rich.rest, 1, 1e-12);
});

test('real account: the first split\'s prices and every task\'s figures (timing), E[net] = rent on the split\'s tracks', t => {
  const why = realDataMissing();
  if (why) return t.skip(why);
  const { m: rm, p, ctx } = realAccount();
  const t0 = performance.now();
  const r0 = simulate(rm, p, {}, ctx, { expected: false, firstSplit: {} });
  const t1 = performance.now();
  const snap = nowPrices(rm, p, ctx);
  const t2 = performance.now();
  assert.equal(snap.error, undefined);
  const fs = r0.firstSplit;
  t.diagnostic('first split only: ' + (t1 - t0).toFixed(0) + ' ms; with the task probes priced: ' + (t2 - t1).toFixed(0) + ' ms; split at t = ' + fs.t.toFixed(3) + ' h, ' + Object.keys(fs.lp.tracks).length + ' tracks, ' + Object.keys(snap.acts).length + ' activities and ' + Object.keys(snap.mobs).length + ' monsters priced, snapshot ' + JSON.stringify(snap).length + ' bytes');
  near(snap.finish, fs.finish, 1e-12);
  let n = 0, fights = 0;
  for (const id in fs.shares) {
    if (!(fs.shares[id] > 0)) continue;
    const col = pricedColumn(fs.lp, id, fs.prices);
    near(Object.values(col.terms).reduce((a, b) => a + b, 0) - col.rent, 1, 1e-9, id + ' dual');
    const src = fs.lp.tracks[id].src;
    // a fight track: the average rolled slay task of its monster (review: fights were not covered)
    if (src && src.kind === 'fight' && id.startsWith('fight:') && !src.stampOf && !src.potion && !src.discovery && snap.mobs[src.taskId]) {
      const w = rollWorth(rm, p, ctx, snap, src.taskId, { mob: true, kills: src.taskSize });
      // a task is priced at the way of fighting that nets the most, chosen apart for a lucky task and a normal one
      // (ammunition: rates.js taskProbes); the track fights both one way. So E[net] = rent when both are the
      // track's way, and E[net] > rent when a task of either kind does better another way.
      const wayOf = a => (a ? a.id + (a.made ? ':make' : '') : ''), mob = snap.mobs[src.taskId], mine = wayOf(src.ammo);
      if (wayOf(mob.n && mob.n.ammo) === mine && wayOf(mob.l && mob.l.ammo) === mine) near(w.net, w.rent, 1e-9, id + ' E[net] = rent');
      else assert.ok(w.net > w.rent - 1e-9 * Math.abs(w.rent), id + ' E[net] ≥ rent: ' + w.net + ' vs ' + w.rent);
      fights++;
      continue;
    }
    // a plain skilling track (no material draw, no Scrap twin, no stamp or potion variant): the average rolled task
    if (!src || src.kind !== 'skill' || src.stampOf || src.potionWalk || src.uses || src.scrap || !snap.acts[src.skill + ':' + src.activityId] || snap.acts[src.skill + ':' + src.activityId].scrap) continue;
    const w = rollWorth(rm, p, ctx, snap, src.skill + ':' + src.activityId);
    near(w.net, w.rent, 1e-9, id + ' E[net] = rent');
    n++;
  }
  assert.ok(n >= 5, n + ' plain tracks checked');
  assert.ok(fights >= 1, fights + ' fight tracks checked');
  // the split is the account's now: no time has passed, no quest was walked and no gold donated first; what the
  // start still does at once (crafts the bank can make, capes due) is listed
  assert.equal(snap.t, 0);
  assert.ok(!r0.timeline.some(e => /quest|donate|thanks/.test(e.kind)), r0.timeline.map(e => e.kind).join());
  assert.deepEqual(snap.before.map(e => e.kind), r0.timeline.map(e => e.kind));
  t.diagnostic('before the split: ' + (snap.before.map(e => e.kind + (e.key ? ' ' + e.key : '')).join(', ') || 'nothing') + '; one-sided prices: ' + (snap.oneSided.join(', ') || 'none') + '; ' + fights + ' fight tracks');
});
