// Task 7h2 (Ruling AP): a scroll step's target is a random location; you complete it by going there. Directed trips are
// a choice of the split (a trip column per tier held, τ hours per step, costed from the map and the move speed), and
// the queue gives every held tier λ_t = r_pass + D/H + x_t/h_t (scrolls.scrollQueue's x; scrolls.tripExtraPx).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scrollQueue, scrollSteps, TIERS, tripExtraPx, SCROLL_PROXIMITY_RADIUS, tripId } from '../src/core/sim/scrolls.js';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { trackRates } from '../src/core/sim/rates.js';
import { initState } from '../src/core/sim/state.js';
import { slow } from './slow.js';

const near = (a, b, msg, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const arr = o => TIERS.map(t => o[t] || 0);

// --- τ: the expected extra travel of one directed step, on a small hand-made map ---
// Four banks on a line, x = 0 (A), 10 (D), 100 (B), 300 (C), a bank path between every pair: d = |Δx|.
const P = x => ({ x, y: 0 });
const XS = { A: 0, D: 10, B: 100, C: 300 };
function lineMap(acts = {}) {
  const nodes = Object.entries(XS).map(([id, x]) => ({ id, type: 'bank', position: P(x), ...(acts[id] ? { activities: acts[id].map(a => ({ activityId: a, levelRequired: 1 })) } : {}) }));
  const bankPaths = {};
  const ids = Object.keys(XS);
  for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) bankPaths[ids[i] + ':' + ids[j]] = [P(XS[ids[i]]), P(XS[ids[j]])];
  return { nodes, paths: { bankPaths } };
}

test('tripExtraPx: E[(d(a,g) − R)⁺ + (d(g,b) − R)⁺ − d(a,b)], g uniform over every node, a and b over the work nodes', () => {
  assert.equal(SCROLL_PROXIMITY_RADIUS, 20);
  const { nodes, paths } = lineMap();
  const m = createModel({ nodes, paths, encounters: [], items: {} });
  near(m.dist('A', 'C'), 300); near(m.dist('C', 'D'), 290);
  // W = {A}: legs from A to A, D, B, C are 0, 10, 100, 300 → credited 0, 0 (at most the leg), 80, 280: mean 90, twice
  near(tripExtraPx(m, ['A']), 180);
  // W = {A, C}: from A 90; from C (300, 290, 200, 0 → 280, 270, 180, 0) 182.5; out and back 2 × 136.25, less
  // E d(a, b) = (0 + 300 + 300 + 0) / 4 = 150
  near(tripExtraPx(m, ['A', 'C']), 122.5);
  near(tripExtraPx(m, ['C', 'A']), 122.5, 'a set: order-free');
  // cached per model and node set: the same number again
  assert.equal(tripExtraPx(m, ['A', 'C']), tripExtraPx(m, ['C', 'A']));
  // no work node on the map, or no map: null
  assert.equal(tripExtraPx(m, []), null);
  assert.equal(tripExtraPx(m, ['nowhere']), null);
  const m0 = createModel({ nodes: [], paths: [], encounters: [], items: {} });
  assert.equal(tripExtraPx(m0, ['A']), null);
});

// --- scrollQueue with directed steps x_t ---
test('scrollQueue with directed steps: a full tier gains x/s chests; an arrival-limited one frees its slots', () => {
  // one tier 9 (5 steps), B = 1, D = 1, x = 1: w = 5 − 1 = 4 > Bμ, μ = D / H = 1, c = (Bμ + x) / s = 0.4
  const q = scrollQueue({ a: arr({ 9: 1 }), D: 1, B: 1, x: arr({ 9: 1 }) });
  near(q.lambda, 1); near(q.c[9], 0.4); near(q.h[9], 1); assert.equal(q.full[9], true);
  // tiers 0 and 9, D = 3, B = 1: without trips λ = 2, c9 = 0.4 (the 7h case). x0 = 0.5 on the arrival-limited tier 0:
  // w0 = 0.5, h0 = w0 / μ, μ (1 + 0.5 / μ) = 3 → μ = 2.5; tier 0 still finishes a0 = 1, tier 9 gets (Bμ) / 5 = 0.5
  const q2 = scrollQueue({ a: arr({ 0: 1, 9: 1 }), D: 3, B: 1, x: arr({ 0: 0.5 }) });
  near(q2.lambda, 2.5); near(q2.c[0], 1); near(q2.c[9], 0.5); near(q2.h[0], 0.2); near(q2.h[9], 1);
  assert.deepEqual([q2.full[0], q2.full[9]], [false, true]);
  // more directed steps than tier 0's work (x0 = 2 > a0 s0 = 1): none of its scrolls is held, the excess is wasted
  const q3 = scrollQueue({ a: arr({ 0: 1, 9: 1 }), D: 3, B: 1, x: arr({ 0: 2 }) });
  near(q3.lambda, 3); near(q3.c[0], 1); assert.equal(q3.h[0], 0); near(q3.c[9], 0.6);
  // no Discover: μ = 0, a tier with scrolls left to do sits full and finishes x/s; tier 0 gets nothing
  const q4 = scrollQueue({ a: arr({ 0: 1, 3: 1 }), D: 0, B: 2, x: arr({ 3: 0.5 }) });
  assert.equal(q4.lambda, 0); assert.equal(q4.c[0], 0); near(q4.c[3], 0.25); near(q4.h[3], 2); assert.ok(q4.full[3]);
  // directed steps to a tier with no arrivals do nothing
  const q5 = scrollQueue({ a: arr({ 9: 1 }), D: 1, B: 1, x: arr({ 4: 7 }) });
  near(q5.c[9], 0.2); assert.equal(q5.c[4], 0);
  // the steps cover all the work (D ≥ Σ (a s − x)⁺): every scroll is finished as it comes
  const q6 = scrollQueue({ a: arr({ 0: 1, 9: 1 }), D: 1, B: 1, x: arr({ 9: 5 }) });
  assert.equal(q6.lambda, Infinity); near(q6.c[0], 1); near(q6.c[9], 1);
  // trips only, every scroll finished by trips: c = a, nothing held
  const q7 = scrollQueue({ a: arr({ 2: 1 }), D: 0, B: 1, x: arr({ 2: 2 }) });
  near(q7.c[2], 1); assert.equal(q7.h[2], 0);
});

test('scrollQueue with directed steps: random instances satisfy the fixed point', () => {
  let seed = 11;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 500; k++) {
    const a = TIERS.map(() => (rnd() < 0.5 ? rnd() * 2 : 0));
    const x = TIERS.map(() => (rnd() < 0.4 ? rnd() * 3 : 0));
    const D = rnd() < 0.2 ? 0 : rnd() * 5, r = rnd() < 0.6 ? 0 : rnd() * 2, B = 1 + Math.floor(rnd() * 4);
    const q = scrollQueue({ a, D, r, B, x });
    const H = q.h.reduce((s, v) => s + v, 0);
    for (const t of TIERS) {
      const s = scrollSteps(t), w = Math.max(0, a[t] * s - x[t]);
      assert.ok(q.h[t] >= 0 && q.h[t] <= B * (1 + 1e-12), 'h ≤ B');
      assert.ok(q.c[t] <= a[t] * (1 + 1e-12) + 1e-300, 'c ≤ a');
      if (!(a[t] > 0)) { assert.equal(q.c[t], 0); continue; }
      if (q.lambda === Infinity) { near(q.c[t], a[t]); continue; }
      near(q.c[t], Math.min(a[t], (B * q.lambda + x[t]) / s), 'c = min(a, (Bμ + x)/s)');
      // steps in = steps out: c s = h μ + x on a full tier, a s = h μ + min(x, a s) on an arrival-limited one
      if (q.full[t]) near(q.c[t] * s, q.h[t] * q.lambda + x[t], 'full: c s = Bμ + x');
      else if (q.lambda > 0) near(q.h[t], w / q.lambda, 'limited: h = (a s − x)⁺ / μ');
    }
    if (H > 0 && q.lambda > 0 && q.lambda < Infinity) near(q.lambda, r + D / H, 'μ = r + D/H');
  }
});

// --- the split's LP: trips against Discover ---
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const one = (name, tier, level) => ({ type: 'gathering', activities: [{ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) }] });
const owned = { normal: 1, shiny: 1 };
const playerBD = (extra = {}) => ({ pets: { bard: owned, discover: owned, allSkills: owned }, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368,
  skills: { bard: { xp: X(99) }, discover: { xp: X(99) } }, ...extra });
const pol = { detours: [], levers: [] };
const C = 100; // tier-0 chests for a T0 coin purse at Λ = chests / 100 = 1 (its expected arrival, Ruling AR)

// the best finish over a grid of splits (Bard u_b, Discover u_d, trips to tier 0 u_x = 1 − u_b − u_d), by scrollQueue
function gridBest(sig, del, tau, n = 400) {
  let best = Infinity;
  for (let i = 1; i < n; i++) for (let j = 0; i + j <= n; j++) {
    const ub = i / n, ud = j / n, ux = 1 - ub - ud;
    const q = scrollQueue({ a: arr({ 0: ub * sig, 1: ub * sig }), D: ud * del, B: 1, x: arr({ 0: ux / tau }) });
    if (q.c[0] > 0) best = Math.min(best, C / q.c[0]);
  }
  return best;
}

function bardT0(adExtra = {}) {
  const ad = { bard: one('bard', 0, 1), ...adExtra };
  const mC = createModel({ nodes: [], paths: [], encounters: [], items: { coin_purse_t0: { unlockType: 'coin_purse' } }, xpTable, activitiesData: ad });
  return { ad, mC };
}

test('LP: trips beat Discover (τ < 1/δ): no Discover, finish C (1/σ + τ), and the split is the queue\'s', () => {
  const { ad, mC } = bardT0({ discover: one('discover', 0, 1) });
  const p = playerBD();
  const ctx0 = { ad, levers: {}, measured: { goldPerAction: {} } };
  const tr0 = trackRates(initState(p, mC), p, mC, ctx0);
  const sig = tr0['skill:bard:t0'].src.scrollsPerHour[0], del = tr0['skill:discover:t0'].src.stepsPerHour;
  const tau = 0.5 / del;
  const splits = [];
  const r = simulate(mC, p, pol, { ...ctx0, scrollTrip: { hours: tau }, goals: {}, log: true }, { onSplit: (t, sh, pr, info) => splits.push({ sh, pr, info }) });
  const T = C / sig + C * tau;
  near(splits[0].info.finish, T, 'LP finish');
  near(r.partialFinishHours, T, 'finish');
  assert.ok(!(splits[0].sh['skill:discover:t0'] > 0), 'no Discover');
  near(splits[0].sh[tripId(0)], C * tau / T, 'trip share');
  assert.equal(splits[0].info.converged, true);
  near(splits[0].info.queue.tau, tau);
  near(splits[0].pr.t00, C / T);
  // the hand optimum against a grid over every split (Bard, Discover, trips to tier 0)
  assert.ok(gridBest(sig, del, tau) >= T * (1 - 1e-9), 'nothing on the grid beats it');
});

test('LP: Discover beats trips (τ > 2/δ): no trips, finish C/σ + 2C/δ as without trips', () => {
  const { ad, mC } = bardT0({ discover: one('discover', 10, 99) });
  const p = playerBD();
  const ctx0 = { ad, levers: {}, measured: { goldPerAction: {} } };
  const tr0 = trackRates(initState(p, mC), p, mC, ctx0);
  const sig = tr0['skill:bard:t0'].src.scrollsPerHour[0], del = tr0['skill:discover:t10'].src.stepsPerHour;
  const tau = 4 / del;
  const splits = [];
  const r = simulate(mC, p, pol, { ...ctx0, scrollTrip: { hours: tau }, goals: {}, log: true }, { onSplit: (t, sh, pr, info) => splits.push({ sh, pr, info }) });
  const T = C / sig + 2 * C / del;
  near(splits[0].info.finish, T, 'LP finish');
  near(r.partialFinishHours, T, 'finish');
  assert.ok(!(splits[0].sh[tripId(0)] > 0) && !(splits[0].sh[tripId(1)] > 0), 'no trips');
  assert.equal(splits[0].info.converged, true);
  assert.ok(gridBest(sig, del, tau) >= T * (1 - 1e-9), 'nothing on the grid beats it');
});

test('LP: Discover lands half its steps on the T1 scrolls, so trips win up to τ = 2/δ (τ = 1.9/δ), matching the grid', () => {
  const { ad, mC } = bardT0({ discover: one('discover', 10, 99) });
  const p = playerBD();
  const ctx0 = { ad, levers: {}, measured: { goldPerAction: {} } };
  const tr0 = trackRates(initState(p, mC), p, mC, ctx0);
  const sig = tr0['skill:bard:t0'].src.scrollsPerHour[0], del = tr0['skill:discover:t10'].src.stepsPerHour;
  const tau = 1.9 / del;
  const splits = [];
  simulate(mC, p, pol, { ...ctx0, scrollTrip: { hours: tau }, goals: {}, log: true }, { maxSteps: 1, onSplit: (t, sh, pr, info) => splits.push({ sh, pr, info }) });
  const f = splits[0].info.finish, g = gridBest(sig, del, tau, 600);
  // a Discover step costs 1/δ but only half of them land on a tier-0 scroll (tiers 0 and 1 both held): 2/δ per useful
  // step, more than a trip's τ; trips on tier 0 only make that worse (its scrolls are finished sooner, so fewer held)
  near(f, C / sig + C * tau, 'trips only');
  assert.ok(f < C / sig + 2 * C / del, 'better than Discover only');
  assert.ok(!(splits[0].sh['skill:discover:t10'] > 0));
  assert.ok(g >= f * (1 - 1e-9) && g <= f * (1 + 1e-3), 'grid ' + g + ' vs LP ' + f);
  assert.equal(splits[0].info.converged, true);
});

test('trips only (no Discover): Bard + trips make chests; without a map or τ the chest is unreachable', () => {
  const { ad, mC } = bardT0();
  const p = playerBD({ skills: { bard: { xp: X(99) } }, pets: { bard: owned, allSkills: owned } });
  const ctx0 = { ad, levers: {}, measured: { goldPerAction: {} } };
  const sig = trackRates(initState(p, mC), p, mC, ctx0)['skill:bard:t0'].src.scrollsPerHour[0];
  const tau = 0.25;
  const r = simulate(mC, p, pol, { ...ctx0, scrollTrip: { hours: tau }, goals: {}, log: true });
  near(r.partialFinishHours, C / sig + C * tau);
  assert.ok(r.unknown.some(u => /^unmodelled: scroll steps completed in passing/.test(u)), JSON.stringify(r.unknown));
  assert.ok(!r.unknown.some(u => /travel not measured/.test(u)), 'the 7h note is gone');
  const r0 = simulate(mC, p, pol, { ...ctx0, goals: {}, log: true });
  assert.equal(r0.finishHours, null);
  assert.ok(r0.blocking.some(u => /coin_purse_t0: no known track drops it/.test(u)), JSON.stringify(r0.blocking));
  assert.ok(r0.unknown.some(u => /^unmodelled: directed scroll trips/.test(u)), JSON.stringify(r0.unknown));
});

test('τ from the map: the extra travel of the work nodes over the simulated player\'s move speed', () => {
  // Bard works at A; τ = tripExtraPx(m, [A]) / moveSpeed / 3600 (180 px), moveSpeed from the simulated player
  const { nodes, paths } = lineMap({ A: ['bard0'] });
  const ad = { bard: one('bard', 0, 1) };
  const items = { coin_purse_t0: { unlockType: 'coin_purse' }, coin_purse_t1: { unlockType: 'coin_purse' } };
  const mC = createModel({ nodes, paths, encounters: [], items, xpTable, activitiesData: ad });
  const p = playerBD({ skills: { bard: { xp: X(99) } }, pets: { bard: owned, allSkills: owned } });
  const splits = [];
  const r = simulate(mC, p, pol, { ad, levers: {}, measured: { goldPerAction: {} }, goals: {}, log: true }, { onSplit: (t, sh, pr, info) => splits.push({ t, sh, info }) });
  near(splits[0].info.queue.tau, 180 / mC.valuation.moveSpeed(p) / 3600, 'first split');
  assert.ok(r.partialFinishHours > 0);
  // a faster player (a larger collector share) gets a shorter τ, as the run's unlocks give it
  const p2 = { ...p, collectionsCount: 1500 }, s1 = [];
  simulate(mC, p2, pol, { ad, levers: {}, measured: { goldPerAction: {} }, goals: {}, log: true }, { maxSteps: 1, onSplit: (t, sh, pr, info) => s1.push(info) });
  assert.ok(mC.valuation.moveSpeed(p2) > mC.valuation.moveSpeed(p));
  near(s1[0].queue.tau, 180 / mC.valuation.moveSpeed(p2) / 3600);
  // the first plan, with the player standing at C: its node is the plan's main work node (2 × 182.5 map units)
  const s3 = [];
  simulate(mC, { ...p, currentNodeId: 'C' }, pol, { ad, levers: {}, measured: { goldPerAction: {} }, goals: {}, log: true }, { maxSteps: 1, onSplit: (t, sh, pr, info) => s3.push(info) });
  near(s3[0].queue.tau, 365 / mC.valuation.moveSpeed(p) / 3600);
  // ctx.scrollTrip.px fixes the distance (the benchmark's synthetic map), the speed still comes from the player
  const s2 = [];
  simulate(mC, p, pol, { ad, levers: {}, measured: { goldPerAction: {} }, goals: {}, log: true, scrollTrip: { px: 5000 } }, { maxSteps: 1, onSplit: (t, sh, pr, info) => s2.push(info) });
  near(s2[0].queue.tau, 5000 / mC.valuation.moveSpeed(p) / 3600);
});

test('with directed trips, pruning changes nothing (realistic account with the chest items, τ from 1,000 map units, 700 events: trips from the 602nd split)', slow, async () => {
  // the trip tracks join after the pruning and have no XP, Λ or pool row: a pruned tier has no coefficient in the queue
  // rows (r_pass = 0), so the 7g2 argument holds and the splits agree on every track with time
  const { realisticAccount, SK } = await import('./realistic-account.js');
  const cat = JSON.parse(readFileSync(new URL('../docs/collection-log/collection-log-catalog.json', import.meta.url)));
  const items = {};
  for (const e of cat.entries) {
    const s = e.section, id = e.item_id;
    if (/^chest_t\d+$/.test(s)) items[id] = /^coin_purse/.test(id) ? { unlockType: 'coin_purse' } : /^looters_sack/.test(id) ? { unlockType: 'looters_sack' } : /^enchanted_compass/.test(id) ? { unlockType: 'compass' } : {};
    else if (s === 'chest_d1' || s === 'chest_d2') items[id] = { unlockType: 'tool', unlockSkill: 'none', dtool: s === 'chest_d1' ? 1 : 2 };
    else if (s === 'skilling_gather' && /^(scroll_t|treasure_chest_t|barding_notes)/.test(id)) items[id] = {};
  }
  const R = realisticAccount({ extraItems: items });
  const goals = Object.fromEntries(SK.map(s => [s, X(99)]));
  const ctx = { ...R.ctx, goals: { ...goals, luck: X(99) }, log: true, scrollTrip: { px: 1000 } };
  const nz = o => Object.fromEntries(Object.entries(o).filter(([, v]) => v > 0));
  const run = o => { const sp = []; const r = simulate(R.m, R.p, pol, ctx, { maxSteps: 700, onSplit: (t, sh, pr) => sp.push([t, nz(sh), pr]), ...o }); return { r, sp }; };
  const a = run({}), b = run({ noPrune: true });
  assert.ok(a.sp.some(s => Object.keys(s[1]).some(id => id.startsWith('trip:'))), 'trips are taken');
  assert.deepStrictEqual(a.r, b.r);
  assert.deepStrictEqual(a.sp, b.sp);
});

test('movement potions on directed trips: a trip track on the potion next to the plain one, limited by the stock', () => {
  const { ad, mC } = bardT0();
  const p = playerBD({ skills: { bard: { xp: X(99) } }, pets: { bard: owned, allSkills: owned }, bank: [{ itemId: 'haste_potion', qty: 30 }] });
  const ctx0 = { ad, levers: {}, measured: { goldPerAction: {} }, goals: {}, log: true, scrollTrip: { px: 5000 } };
  const splits = [];
  const r = simulate(mC, p, pol, ctx0, { onSplit: (t, sh, pr, info) => splits.push({ t, sh, info }) });
  const v0 = mC.valuation.moveSpeed(p), vH = mC.valuation.moveSpeed(p, 0.5);
  // the plain trips and the trips on Haste side by side; the split spends all 30 potions (nothing else uses them)
  near(splits[0].info.queue.tau, 5000 / v0 / 3600, 'plain τ');
  near(splits[0].info.queue.potTau, 5000 / vH / 3600, 'τ on Haste');
  assert.deepEqual(splits[0].info.queue.potion, { potion: 'haste_potion', brewed: false });
  const sh = splits[0].sh, T = splits[0].info.finish, perH = 5000 / 1500 / (5000 / vH / 3600);
  assert.ok(sh['trip:t0:potion'] > 0 && sh['trip:t0'] > 0, JSON.stringify(sh));
  near(sh['trip:t0:potion'] * T * perH, 30, 'all 30 potions');
  // the split spreads them over the stretch: they are gone when it ends
  assert.ok(Math.abs(r.stock['potion:haste_potion'] || 0) < 1e-6, JSON.stringify(r.stock));
  // and the run ends sooner than with no potions
  const r0 = simulate(mC, { ...p, bank: [] }, pol, ctx0);
  assert.ok(r.partialFinishHours < r0.partialFinishHours, r.partialFinishHours + ' vs ' + r0.partialFinishHours);
});
