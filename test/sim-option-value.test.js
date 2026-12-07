// Task LP: a rolled task's worth under the plan's prices (core/sim/optionValue.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, taskProbes, probeId, gameTaskRange } from '../src/core/sim/rates.js';
import { simulate } from '../src/core/sim/simulate.js';
import { nowPrices, optionWorth, rollWorth, pricedColumn, snapshotOf, rerollGain, rollAtoms } from '../src/core/sim/optionValue.js';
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
  const snap = nowPrices(m, p, {}, ctx);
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
  const snap = nowPrices(m, p, {}, { ...ctx0, goals: { fish: X(40) } });
  assert.match(snap.error, /no split/);
  assert.match(optionWorth(m, p, ctx0, fishOpt(0, 60), snap).unpriced, /no split/);
  assert.match(optionWorth(m, p, ctx0, fishOpt(0, 60), null).unpriced, /no plan prices/);
  const ok = nowPrices(m, { ...base, skills: { fish: { xp: X(45) } } }, {}, { ...ctx0, goals: { fish: X(46) } });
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
  const snap = nowPrices(mw, p, {}, ctx);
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
  const s2 = nowPrices(mw, p, {}, ctx2);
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

test('real account: the first split\'s prices and every task\'s figures (timing), E[net] = rent on the split\'s tracks', t => {
  const why = realDataMissing();
  if (why) return t.skip(why);
  const { m: rm, p, ctx } = realAccount();
  const t0 = performance.now();
  const r0 = simulate(rm, p, {}, ctx, { expected: false, firstSplit: {} });
  const t1 = performance.now();
  const snap = nowPrices(rm, p, {}, ctx);
  const t2 = performance.now();
  assert.equal(snap.error, undefined);
  const fs = r0.firstSplit;
  t.diagnostic('first split only: ' + (t1 - t0).toFixed(0) + ' ms; with the task probes priced: ' + (t2 - t1).toFixed(0) + ' ms; split at t = ' + fs.t.toFixed(3) + ' h, ' + Object.keys(fs.lp.tracks).length + ' tracks, ' + Object.keys(snap.acts).length + ' activities and ' + Object.keys(snap.mobs).length + ' monsters priced, snapshot ' + JSON.stringify(snap).length + ' bytes');
  near(snap.finish, fs.finish, 1e-12);
  let n = 0;
  for (const id in fs.shares) {
    if (!(fs.shares[id] > 0)) continue;
    const col = pricedColumn(fs.lp, id, fs.prices);
    near(Object.values(col.terms).reduce((a, b) => a + b, 0) - col.rent, 1, 1e-9, id + ' dual');
    const src = fs.lp.tracks[id].src;
    // a plain skilling track (no material draw, no Scrap twin, no stamp or potion variant): the average rolled task
    if (!src || src.kind !== 'skill' || src.stampOf || src.potionWalk || src.uses || src.scrap || !snap.acts[src.skill + ':' + src.activityId] || snap.acts[src.skill + ':' + src.activityId].scrap) continue;
    const w = rollWorth(rm, p, ctx, snap, src.skill + ':' + src.activityId);
    near(w.net, w.rent, 1e-9, id + ' E[net] = rent');
    n++;
  }
  assert.ok(n >= 5, n + ' plain tracks checked');
});
