// Task 7h: the Treasure Scroll queue (Ruling AE). Discover's steps land on a random held scroll, travel completes steps
// on every held scroll, at most B = 1 + Discover tools scrolls are held per tier: the chests of each tier follow from the
// split, the LP can't direct steps (scrolls.scrollQueue; allocate.js rows; simulate.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scrollQueue, scrollSteps, TIERS, chestCompletionXP, queueKey } from '../src/core/sim/scrolls.js';
import { allocate } from '../src/core/sim/allocate.js';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { trackRates } from '../src/core/sim/rates.js';
import { initState } from '../src/core/sim/state.js';
import { realisticAccount, SK } from './realistic-account.js';
import { slow } from './slow.js';

const near = (a, b, msg, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const arr = o => TIERS.map(t => o[t] || 0);

// --- scrollQueue: hand-computed cases ---
test('scrollQueue: every tier full (steps scarce): λ = D / (B × tiers held), c = Bλ/s', () => {
  // tiers 1, 3, 9 (1, 2, 5 steps), 3 scrolls/h each, B = 2, D = 1.2: H = 6 held, λ = 0.2 steps per scroll-hour
  const q = scrollQueue({ a: arr({ 1: 3, 3: 3, 9: 3 }), D: 1.2, r: 0, B: 2 });
  near(q.lambda, 0.2);
  near(q.c[1], 0.4); near(q.c[3], 0.2); near(q.c[9], 0.08);
  for (const t of [1, 3, 9]) { assert.equal(q.full[t], true); near(q.h[t], 2); }
  for (const t of [0, 2, 10]) { assert.equal(q.c[t], 0); assert.equal(q.h[t], 0); assert.equal(q.full[t], false); }
});

test('scrollQueue: every tier arrival-limited: c = a (steps to spare: none held; or travel keeps λ finite)', () => {
  // D ≥ Σ a s: every scroll is finished as it comes, nothing is held, λ unbounded
  const q = scrollQueue({ a: arr({ 0: 0.1, 2: 0.1 }), D: 1, r: 0, B: 1 });
  assert.equal(q.lambda, Infinity);
  near(q.c[0], 0.1); near(q.c[2], 0.1); assert.equal(q.h[0], 0); assert.equal(q.h[2], 0);
  assert.ok(!q.full.some(Boolean));
  // r = 1, D = 0.2 < Σ a s = 0.3: λ = r S / (S − D) = 3, h_t = s a / λ, H = 0.1, and λ = r + D/H
  const q2 = scrollQueue({ a: arr({ 0: 0.1, 2: 0.1 }), D: 0.2, r: 1, B: 1 });
  near(q2.lambda, 3); near(q2.c[0], 0.1); near(q2.c[2], 0.1); near(q2.h[0], 0.1 / 3); near(q2.h[2], 0.2 / 3);
  assert.ok(!q2.full.some(Boolean));
});

test('scrollQueue: mixed (the high tier full, the low one arrival-limited), with and without travel', () => {
  // r = 0, B = 1, a0 = a9 = 1 (1 and 5 steps), D = 3: tier 9 full (Bλ = 2 < 5), tier 0 limited (1 ≤ 2): λ = (D − 1)/1 = 2
  const q = scrollQueue({ a: arr({ 0: 1, 9: 1 }), D: 3, r: 0, B: 1 });
  near(q.lambda, 2); near(q.c[0], 1); near(q.c[9], 0.4); near(q.h[0], 0.5); near(q.h[9], 1);
  assert.deepEqual([q.full[0], q.full[9]], [false, true]);
  // r = 0.5: λ² − 2.5 λ − 0.5 = 0 (B|F| λ² + (A_L − r B |F| − D) λ − r A_L = 0)
  const q2 = scrollQueue({ a: arr({ 0: 1, 9: 1 }), D: 3, r: 0.5, B: 1 });
  const lam = (2.5 + Math.sqrt(2.5 * 2.5 + 2)) / 2;
  near(q2.lambda, lam); near(q2.c[0], 1); near(q2.c[9], lam / 5); near(q2.h[0], 1 / lam); near(q2.h[9], 1);
  near(q2.lambda, 0.5 + 3 / (q2.h[0] + q2.h[9]), 'fixed point');
});

test('scrollQueue: travel only (D = 0): λ = r; a tier is full when its scrolls come faster than B r / s', () => {
  const q = scrollQueue({ a: arr({ 1: 2, 5: 0.1 }), D: 0, r: 0.5, B: 2 });
  near(q.lambda, 0.5);
  near(q.c[1], 1); near(q.h[1], 2); assert.equal(q.full[1], true);
  near(q.c[5], 0.1); near(q.h[5], 0.6); assert.equal(q.full[5], false);
});

test('scrollQueue: Discover only, and nothing to finish', () => {
  // D only, one tier: λ = D / B when full
  const q = scrollQueue({ a: arr({ 4: 5 }), D: 0.3, r: 0, B: 3 });
  near(q.lambda, 0.1); near(q.c[4], 0.1); near(q.h[4], 3); assert.equal(q.full[4], true);
  // no scrolls made: nothing is held or finished
  const q0 = scrollQueue({ a: arr({}), D: 2, r: 0.1, B: 1 });
  assert.deepEqual(q0.c, arr({})); assert.deepEqual(q0.h, arr({})); assert.ok(!q0.full.some(Boolean));
  // scrolls but no steps at all: every tier sits full, no chest
  const q1 = scrollQueue({ a: arr({ 0: 1, 3: 1 }), D: 0, r: 0, B: 2 });
  assert.equal(q1.lambda, 0); assert.deepEqual(q1.c, arr({})); assert.deepEqual([q1.h[0], q1.h[3]], [2, 2]); assert.ok(q1.full[0] && q1.full[3]);
});

test('scrollQueue: random instances satisfy the fixed point and the per-tier limits', () => {
  let seed = 7;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < 500; k++) {
    const a = TIERS.map(() => (rnd() < 0.5 ? rnd() * 2 : 0));
    const D = rnd() < 0.2 ? 0 : rnd() * 5, r = rnd() < 0.4 ? 0 : rnd() * 2, B = 1 + Math.floor(rnd() * 4);
    const q = scrollQueue({ a, D, r, B });
    const H = q.h.reduce((x, y) => x + y, 0);
    for (const t of TIERS) {
      assert.ok(q.h[t] >= 0 && q.h[t] <= B * (1 + 1e-12), 'h ≤ B');
      if (q.lambda === Infinity) { near(q.c[t], a[t]); continue; }
      near(q.c[t], Math.min(a[t], B * q.lambda / scrollSteps(t)), 'c = min(a, Bλ/s)');
      if (q.lambda > 0) near(q.h[t], q.c[t] * scrollSteps(t) / q.lambda, 'Little');
    }
    if (H > 0 && q.lambda > 0 && q.lambda < Infinity) near(q.lambda, r + D / H, 'λ = r + D/H');
    if (q.lambda === Infinity) assert.ok(D >= a.reduce((x, v, t) => x + v * scrollSteps(t), 0) * (1 - 1e-12));
  }
});

// --- allocate: signed and equality rows (aux.rows) ---
const tr = (xp, extra = {}) => ({ known: true, xp, luckXp: 0, gold: 0, ...extra });
test('allocate rows: an equality pins a column to a track\'s hours; a signed ≥ row; warm equals cold', () => {
  // x gives 1 'a' per hour; column c gives q; c = 2 h_x (equality), and c ≤ 3 h_y (y makes what c draws)
  const tracks = { x: tr({ a: 1 }), y: tr({ b: 1 }) };
  const aux = { cols: { c: { xp: { q: 1 } } }, rows: {
    e: { tracks: { x: -2 }, cols: { c: 1 }, eq: true },
    s: { tracks: { y: 3 }, cols: { c: -1 } },
  } };
  const need = { xp: { a: 0, b: 0, q: 6 }, luck: 0, gold: 0 };
  const r = allocate(tracks, need, undefined, undefined, aux);
  // c = 6 → h_x = 3, h_y = 2
  near(r.finish, 5); near(r.shares.x, 0.6); near(r.production.c, 6 / 5);
  const w = allocate(tracks, { ...need, xp: { ...need.xp, q: 9 } }, r.basis, undefined, aux);
  const c = allocate(tracks, { ...need, xp: { ...need.xp, q: 9 } }, undefined, undefined, aux);
  assert.deepEqual(w.shares, c.shares); assert.deepEqual(w.production, c.production);
  near(c.finish, 7.5);
  // the equality binds both ways: a need for 'a' larger than c needs makes more c, not less
  const r2 = allocate(tracks, { ...need, xp: { a: 10, b: 0, q: 6 } }, undefined, undefined, aux);
  near(r2.production.c * r2.finish, 20); near(r2.shares.y * r2.finish, 20 / 3);
});

// --- the simulator: chests follow the queue at the split the LP returns ---
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const one = (name, tier, level) => ({ type: 'gathering', activities: [{ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) }] });
const owned = { normal: 1, shiny: 1 };
const playerBD = (extra = {}) => ({ pets: { bard: owned, discover: owned, allSkills: owned }, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368,
  skills: { bard: { xp: X(99) }, discover: { xp: X(99) } }, ...extra });
const pol = { detours: [], levers: [] };

test('hand LP: Bard T0 makes T0 and T1 scrolls alike, so a T0 coin purse costs the T1 chests\' steps too', () => {
  // Bard tier 0 drops scroll tiers 0 and 1 at the same rate σ (1 step each). Steps land on a random held scroll, so the
  // two tiers get equal steps: C purse chests (C = 100, the purse's expected chests, Ruling AR) take C/σ Bard hours and 2C/δ Discover hours (the relaxation
  // took C/δ: it sent every step to tier 0).
  const ad = { bard: one('bard', 0, 1), discover: one('discover', 10, 99) };
  const ctx = { ad, levers: {}, measured: { goldPerAction: {} } };
  const mC = createModel({ nodes: [], paths: [], encounters: [], items: { coin_purse_t0: { unlockType: 'coin_purse' } }, xpTable, activitiesData: ad });
  const p = playerBD();
  const tr0 = trackRates(initState(p, mC), p, mC, ctx);
  const sig = tr0['skill:bard:t0'].src.scrollsPerHour[0], del = tr0['skill:discover:t10'].src.stepsPerHour;
  near(tr0['skill:bard:t0'].src.scrollsPerHour[1], sig);
  const C = 100;
  const splits = [];
  const r = simulate(mC, p, pol, { ...ctx, goals: {}, log: true }, { onSplit: (t, sh, pr, info) => splits.push({ t, sh, pr, info }) });
  near(r.partialFinishHours, C / sig + 2 * C / del, 'finish');
  near(splits[0].pr.t00, C / (C / sig + 2 * C / del)); near(splits[0].pr.t01, splits[0].pr.t00);
  assert.equal(splits[0].info.converged, true);
  assert.ok(r.unknown.includes('unmodelled: scroll steps completed in passing by ordinary travel (r_pass = 0: chests come a bit sooner in the game)'), JSON.stringify(r.unknown));
  assert.ok(r.unknown.some(u => /holding limit.*lost/.test(u)));
  assert.ok(r.unknown.some(u => /^unmodelled: Discover steps land uniformly on held scrolls/.test(u)), JSON.stringify(r.unknown));
});

test('passive steps only (r_pass set, no Discover, no trips): B = 1 + D tools owned; chests = min(a, B r / s); the measured travel is not read', () => {
  // Task 7h2 (Ruling AP): r is r_pass, 0 in the model; ctx.scrollTrip.pass (tests only) sets it. ctx.measured.scrollSteps
  // (knowledge.scrollSteps) is a check in the app only: it no longer feeds r.
  const ad = { bard: one('bard', 0, 1) };
  const items = { coin_purse_t0: { unlockType: 'coin_purse' }, enchanted_pickaxe_d1: { unlockType: 'tool', unlockSkill: 'mine', dtool: 1 } };
  const mC = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const scrollSteps_ = { 0: { travelPerHeldHour: 0.5, discoverSteps: 0, n: 1, heldHours: 10 } };
  const rr = 0.0025;
  const ctx = { ad, levers: {}, measured: { goldPerAction: {}, scrollSteps: scrollSteps_ }, scrollTrip: { pass: rr } };
  const p = playerBD({ skills: { bard: { xp: X(99) } }, pets: { bard: owned, allSkills: owned }, collections: { chest_d1: { enchanted_pickaxe_d1: true } } });
  const sig = trackRates(initState(p, mC), p, mC, ctx)['skill:bard:t0'].src.scrollsPerHour[0];
  const B = 2;
  assert.ok(sig > B * rr, 'tier 0 is full');
  const splits = [];
  const r = simulate(mC, p, pol, { ...ctx, goals: {}, log: true }, { onSplit: (t, sh, pr, info) => splits.push({ t, sh, pr, info }) });
  near(splits[0].sh['skill:bard:t0'], 1);
  near(splits[0].pr.t00, B * rr); near(splits[0].pr.t01, B * rr);
  assert.equal(splits[0].info.queue.B, B); near(splits[0].info.queue.r, rr);
  assert.equal(splits[0].info.queue.tau, null, 'no map: no trips');
  near(r.partialFinishHours, 100 / (B * rr), 'the purse at Λ = chests/100 = 1');
  // without ctx.scrollTrip the measured travel changes nothing: no step at all, the purse is unreachable
  const r0 = simulate(mC, p, pol, { ...ctx, scrollTrip: undefined, goals: {}, log: true });
  assert.equal(r0.finishHours, null);
  assert.ok(r0.blocking.some(u => /coin_purse_t0: no known track drops it/.test(u)), JSON.stringify(r0.blocking));
});

test('accrual: Discover XP from chests is the queue\'s chests at the split run', () => {
  const ad = { bard: one('bard', 10, 99), discover: one('discover', 10, 99) };
  const ctx = { ad, levers: {}, measured: { goldPerAction: {} } };
  const mC = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
  const p = playerBD();
  const tr0 = trackRates(initState(p, mC), p, mC, ctx);
  const G = 2e6;
  const splits = [];
  const r = simulate(mC, p, pol, { ...ctx, goals: { discover: X(99) + G } }, { onSplit: (t, sh, pr, info) => splits.push({ t, sh, pr, info }) });
  assert.equal(splits.length, 1);
  const s = splits[0];
  const xpPerHour = (s.sh['skill:discover:t10'] || 0) * tr0['skill:discover:t10'].xp.discover + Object.entries(s.pr).reduce((a, [col, v]) => a + v * chestCompletionXP(+col.slice(1)), 0);
  near(r.finishHours, G / xpPerHour);
  // the production is the queue at this split
  const sh = s.sh, a = TIERS.map(t => (sh['skill:bard:t10'] || 0) * tr0['skill:bard:t10'].src.scrollsPerHour[t]);
  const q = scrollQueue({ a, D: (sh['skill:discover:t10'] || 0) * tr0['skill:discover:t10'].src.stepsPerHour, r: 0, B: 1 });
  for (const t of TIERS) near(s.pr['t' + String(t).padStart(2, '0')] || 0, q.c[t], 'tier ' + t, 1e-9);
});

// the realistic account with the chest section's items (from the collection-log catalog)
function chestCatalogItems() {
  const cat = JSON.parse(readFileSync(new URL('../docs/collection-log/collection-log-catalog.json', import.meta.url)));
  const items = {};
  for (const e of cat.entries) {
    const s = e.section, id = e.item_id;
    if (/^chest_t\d+$/.test(s)) {
      const ut = /^coin_purse/.test(id) ? 'coin_purse' : /^looters_sack/.test(id) ? 'looters_sack' : /^enchanted_compass/.test(id) ? 'compass' : undefined;
      items[id] = ut ? { unlockType: ut } : {};
    } else if (s === 'chest_d1' || s === 'chest_d2') items[id] = { unlockType: 'tool', unlockSkill: 'none', dtool: s === 'chest_d1' ? 1 : 2 };
    else if (s === 'skilling_gather' && /^(scroll_t|treasure_chest_t|barding_notes)/.test(id)) items[id] = {};
  }
  return items;
}

test('realistic account with the chest items: every split\'s planned chests equal scrollQueue at that split (no trips; passive steps; directed trips)', slow, () => {
  const R = realisticAccount({ extraItems: chestCatalogItems() });
  const goals = Object.fromEntries(SK.map(s => [s, X(99)]));
  const base = { ...R.ctx, goals: { ...goals, luck: X(99) }, log: true };
  const travel = { ...base, scrollTrip: { pass: 0.5 } };
  // Task 7h2: directed trips at 1,000 map units of extra travel per step (the fixture has no map: nodes []; at 5,000
  // no split takes a trip, Discover's steps are cheaper)
  const trips = { ...base, scrollTrip: { px: 1000 } };
  for (const ctx of [base, travel, trips]) {
  let n = 0, planned = 0, converged = 0, maxErr = 0, tripHours = 0;
  // the travel run goes to the end: the D tools it finds raise B to 6, where travel alone outpaces Bard's scrolls
  const r = simulate(R.m, { ...R.p }, pol, ctx, { maxSteps: ctx === base ? 400 : 20000, onSplit: (t, sh, pr, info) => {
    n++;
    if (!info || !info.queue) return;
    const { tracks, B, r: rr, tau } = info.queue;
    const a = TIERS.map(() => 0), x = TIERS.map(() => 0);
    let D = 0;
    for (const id in sh) {
      if (!(sh[id] > 0)) continue;
      const m = /^trip:t(\d+)$/.exec(id);
      if (m) { x[+m[1]] += sh[id] / tau; tripHours++; continue; }
      const src = tracks[id] && tracks[id].src;
      if (!src) continue;
      if (src.scrollsPerHour) src.scrollsPerHour.forEach((v, j) => { a[j] += sh[id] * v; });
      if (src.stepsPerHour) D += sh[id] * src.stepsPerHour;
    }
    const q = scrollQueue({ a, D, r: rr, B, x });
    const scale = Math.max(1e-300, ...a);
    for (const tt of TIERS) {
      const col = 't' + String(tt).padStart(2, '0');
      // what the accrual uses
      assert.ok(Math.abs((pr[col] || 0) - q.c[tt]) <= 1e-9 * scale, 'production ' + col + ' at ' + t);
    }
    if (info.planned) {
      planned++;
      if (info.converged) {
        converged++;
        for (const tt of TIERS) {
          const col = 't' + String(tt).padStart(2, '0');
          const e = Math.abs((info.planned[col] || 0) - q.c[tt]) / scale;
          if (e > maxErr) maxErr = e;
        }
      }
    }
  } });
  assert.ok(r.steps > 0 && n > 0);
  assert.ok(planned > 0, 'the LP planned chests');
  assert.ok(maxErr <= 1e-9, 'planned == queue: ' + maxErr);
  assert.equal(converged, planned, converged + ' of ' + planned + ' splits converged');
  assert.equal(tripHours > 0, ctx === trips, 'trips are taken only when they are costed');
  }
});

// --- Task 7h fix 1 ---
test('queueKey: the classification, and with travel λ to 9 significant digits (round-off is the same key)', () => {
  const spec = { tiers: [0, 1, 4], r: 0 }, full = new Set([4]);
  assert.equal(queueKey(spec, { full, lambda: 2 }), 'LLF');
  assert.equal(queueKey(spec, { full, lambda: 2 }), queueKey(spec, { full, lambda: 3 }), 'r = 0: λ is not in the key');
  assert.equal(queueKey(spec, { full, lambda: 2, validity: true }), 'LLFv');
  const tr = { ...spec, r: 0.5 }, l = 1.2345678912345;
  assert.equal(queueKey(tr, { full, lambda: l }), queueKey(tr, { full, lambda: l * (1 + 3e-14) }), 'round-off');
  assert.notEqual(queueKey(tr, { full, lambda: l }), queueKey(tr, { full, lambda: l * (1 + 1e-6) }));
  assert.notEqual(queueKey(tr, { full, lambda: l }), queueKey(tr, { full: new Set([1, 4]), lambda: l }));
  assert.equal(queueKey(tr, { full, lambda: Infinity }), 'LLF:Infinity');
});

test('one Bard track: the cuts are enumerated and the global optimum is found where the 7h iteration stopped at a kink', () => {
  // Bard T0 makes tiers 0 and 1 (1 step each, one θ group), Discover T3 makes steps; the only goal is Discover XP.
  // Task 7h started from "every tier full", where every Discover step must land on a held scroll, so Bard had to keep
  // up: 94% Bard, 320 h. That split is consistent (C = A exactly), and the queue reads it as λ = ∞, so the local
  // search did not see the cut next to it. Hand optimum: Discover alone, G / x_D. A Bard hour adds at most its scrolls'
  // chest XP (σ (250 + 500) per hour, with Discover hours to finish them, which pay x_D anyway), far below x_D.
  const ad = { bard: one('bard', 0, 1), discover: one('discover', 3, 30) };
  const ctx = { ad, levers: {}, measured: { goldPerAction: {} } };
  const mC = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
  const p = playerBD();
  const tr0 = trackRates(initState(p, mC), p, mC, ctx);
  const bard = tr0['skill:bard:t0'], disc = tr0['skill:discover:t3'];
  const sig = bard.src.scrollsPerHour[0], del = disc.src.stepsPerHour, xD = disc.xp.discover;
  assert.ok(750 * sig < xD, 'a Bard hour is worth less than a Discover hour');
  const G = 1e6;
  // the hand optimum against every split on a grid: the queue's Discover XP per hour at Bard share u
  let bestGrid = Infinity;
  for (let k = 0; k <= 1000; k++) {
    const u = k / 1000, a = TIERS.map(t => u * bard.src.scrollsPerHour[t]);
    const q = scrollQueue({ a, D: (1 - u) * del, r: 0, B: 1 });
    const xp = (1 - u) * xD + q.c.reduce((x, c, t) => x + c * chestCompletionXP(t), 0);
    bestGrid = Math.min(bestGrid, G / xp);
  }
  near(bestGrid, G / xD, 'the grid optimum is Discover alone');
  for (const o of [{}, { queueLocal: true }]) {
    const splits = [];
    const r = simulate(mC, p, pol, { ...ctx, goals: { discover: X(99) + G } }, { ...o, onSplit: (t, sh, pr, info) => splits.push({ sh, info }) });
    near(splits[0].info.finish, G / xD, JSON.stringify(o) + ' LP finish');
    near(r.finishHours, G / xD, JSON.stringify(o) + ' finish');
    assert.equal(splits[0].sh['skill:discover:t3'], 1);
    assert.equal(splits[0].info.converged, true);
  }
});

test('one Bard track with passive steps or directed trips: the enumeration is never worse than the local search, and its splits are the queue\'s', () => {
  const items = { coin_purse_t1: { unlockType: 'coin_purse' }, looters_sack_t2: { unlockType: 'looters_sack' } };
  const ad = { bard: one('bard', 1, 10), discover: { type: 'gathering', activities: [1, 2].map(t => ({ id: 'discover' + t, tier: t, level: 10 * t, successXP: Math.round(10 * Math.pow(2, t / 2)) })) } };
  const mC = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const p = playerBD();
  // r_pass 0.01 and 0.3; directed trips (Task 7h2) at τ = 0.02, 0.2 and 2 hours a step
  for (const trip of [{ pass: 0.01 }, { pass: 0.3 }, { hours: 0.02 }, { hours: 0.2 }, { hours: 2 }]) {
    const rr = trip.pass || 0;
    for (const goals of [{ bard: X(99) + 1e7 }, { discover: X(99) + 1e6 }, {}]) {
      const ctx = { ad, levers: {}, measured: { goldPerAction: {} }, scrollTrip: trip, goals, log: true };
      const first = o => {
        let f = null;
        simulate(mC, p, pol, ctx, { ...o, maxSteps: 1, onSplit: (t, sh, pr, info) => {
          if (f) return;
          f = info;
          const a = TIERS.map(() => 0), x = TIERS.map(() => 0);
          let D = 0;
          for (const id in sh) {
            const mt = /^trip:t(\d+)$/.exec(id);
            if (mt) { x[+mt[1]] += sh[id] / info.queue.tau; continue; }
            const src = info.queue.tracks[id].src;
            if (src.scrollsPerHour) src.scrollsPerHour.forEach((v, j) => { a[j] += sh[id] * v; });
            if (src.stepsPerHour) D += sh[id] * src.stepsPerHour;
          }
          const q = scrollQueue({ a, D, r: rr, B: 1, x });
          for (const tt of TIERS) near(pr['t' + String(tt).padStart(2, '0')] || 0, q.c[tt], 'production', 1e-9);
        } });
        return f;
      };
      const g = first({}), l = first({ queueLocal: true }), tag = JSON.stringify(trip) + ' ' + JSON.stringify(goals);
      assert.equal(g.converged, true, tag);
      assert.ok(g.finish <= l.finish * (1 + 1e-12), tag + ': ' + g.finish + ' vs local ' + l.finish);
    }
  }
});

test('with passive steps (r_pass > 0), pruning changes nothing (realistic account with the chest items, first 400 events)', slow, () => {
  // with r > 0 every track pays −r B |F| per hour into the steps row, so the 7g2 argument gives the same finish but
  // not the same canonical split: pruning is off there, and pruned == unpruned bit for bit
  const R = realisticAccount({ extraItems: chestCatalogItems() });
  const goals = Object.fromEntries(SK.map(s => [s, X(99)]));
  const ctx = { ...R.ctx, goals: { ...goals, luck: X(99) }, log: true, scrollTrip: { pass: 0.5 } };
  const run = o => { const sp = []; const r = simulate(R.m, R.p, pol, ctx, { maxSteps: 400, onSplit: (t, sh, pr) => sp.push([t, sh, pr]), ...o }); return { r, sp }; };
  const a = run({}), b = run({ noPrune: true });
  assert.deepStrictEqual(a.r, b.r);
  assert.deepStrictEqual(a.sp, b.sp);
});
