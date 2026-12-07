import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, allocateStats } from '../src/core/sim/allocate.js';

// Task DP: allocate's `prices` are the split's dual values, unscaled: hours of the finish per unit of each requirement
// (XP of a skill, Luck XP, gold, a log entry's Λ), per unit of a pool's stock and per unit of a general row's
// right-hand side. With the presolve on they must be the full programme's duals (recovered for the rows the presolve
// took out), not the presolved programme's.
const tr = (xp, luckXp = 0, gold = 0) => ({ known: true, hours: 1, xp, luckXp, gold, drops: [] });
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b));
const FULL = { noPresolve: true };

// every price by a flat name, zeros left out
function flat(p) {
  const out = {};
  for (const s in p.xp) if (p.xp[s]) out['xp:' + s] = p.xp[s];
  for (const k in p.log) if (p.log[k]) out['log:' + k] = p.log[k];
  for (const k in p.pool) if (p.pool[k]) out['pool:' + k] = p.pool[k];
  for (const k in p.row) if (p.row[k]) out['row:' + k] = p.row[k];
  if (p.luck) out.luck = p.luck;
  if (p.gold) out.gold = p.gold;
  return out;
}
// The same prices to `tol` relative. `hours` (optional: flat name → the need or stock the price multiplies, over the
// finish) lets a price that is 0 in one and round-off in the other pass: a dual column basic at 0 comes out of the
// tableau as 1e-16 or so, which is 0 hours of the finish (below 1e-12 of it).
function samePrices(got, want, msg, tol = 1e-9, hours = null) {
  const a = flat(got), b = flat(want);
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[k] || 0, y = b[k] || 0;
    if (hours && Math.abs(x - y) * Math.abs(hours(k)) <= 1e-12) continue;
    assert.ok(Math.abs(x - y) <= tol * Math.max(Math.abs(x), Math.abs(y)), msg + ': price of ' + k + ' ' + x + ' vs ' + y);
  }
}
// flat name → (the need or stock behind the price) / finish, for samePrices
const hoursOf = (need, aux, finish) => k => {
  const [kind, ...rest] = k.split(':'), id = rest.join(':');
  const v = kind === 'xp' ? need.xp[id] : kind === 'log' ? need.log[id] : kind === 'pool' ? ((aux && aux.stock) || {})[id] : kind === 'row' ? 0 : need[kind];
  return (v || 0) / finish;
};
function shape(p, msg) {
  assert.ok(p && typeof p === 'object', msg + ': prices present');
  for (const part of ['xp', 'log', 'pool', 'row']) assert.ok(p[part] && typeof p[part] === 'object', msg + ': prices.' + part);
  assert.equal(typeof p.luck, 'number', msg + ': prices.luck');
  assert.equal(typeof p.gold, 'number', msg + ': prices.gold');
}

// The programme's dual, rebuilt here from the call's own arguments (nothing of allocate's internals): `prices` is a
// valid dual optimum when every requirement and inequality-row price is ≥ 0, every track's reduced cost
// 1 − Σ rate·y − Σ (made − used)·z − Σ coef·w is ≥ 0, every production column's Σ G·y − Σ use·z + Σ coef·w is ≤ 0, and
// Σ need⁺·y − Σ stock·z = finish. Tracks with no share and columns with no production are not part of the solve
// (allocate leaves out what can only be 0).
function checkDual(tracks, need, lr, aux, r, msg, tol = 1e-9) {
  const p = r.prices;
  shape(p, msg);
  const y = (skillOrKey, map) => map[skillOrKey] || 0;
  const pools = (aux && aux.pools) || {}, cols = (aux && aux.cols) || {}, rows = (aux && aux.rows) || {}, stock = (aux && aux.stock) || {};
  for (const k in p.xp) assert.ok(p.xp[k] >= 0, msg + ': xp price ' + k);
  for (const k in p.log) assert.ok(p.log[k] >= 0, msg + ': log price ' + k);
  for (const k in p.pool) assert.ok(p.pool[k] >= 0, msg + ': pool price ' + k);
  for (const k in p.row) assert.ok(p.row[k] >= 0 || rows[k].eq, msg + ': row price ' + k);
  assert.ok(p.luck >= 0 && p.gold >= 0, msg);
  for (const id in r.shares) {
    const t = tracks[id];
    let lhs = (t.luckXp > 0 ? t.luckXp : 0) * p.luck + (t.gold > 0 ? t.gold : 0) * p.gold;
    for (const s in t.xp) if (t.xp[s] > 0) lhs += t.xp[s] * y(s, p.xp);
    for (const k in (lr && lr[id]) || {}) if (lr[id][k] > 0) lhs += lr[id][k] * y(k, p.log);
    for (const q in pools) if (pools[q][id]) lhs += pools[q][id] * y(q, p.pool);
    for (const q in rows) if (rows[q].tracks && rows[q].tracks[id]) lhs += rows[q].tracks[id] * y(q, p.row);
    assert.ok(lhs <= 1 + tol, msg + ': track ' + id + ' reduced cost ' + (1 - lhs));
    // complementary slackness: a track with hours is priced at exactly its hour
    if (r.shares[id] > 1e-6) assert.ok(Math.abs(lhs - 1) <= 1e-7, msg + ': track ' + id + ' has hours, reduced cost ' + (1 - lhs));
  }
  for (const j in r.production || {}) {
    const cj = cols[j];
    let lhs = 0, scale = 0;
    for (const s in cj.xp || {}) if (cj.xp[s] > 0) { lhs += cj.xp[s] * y(s, p.xp); scale = Math.max(scale, cj.xp[s] * y(s, p.xp)); }
    for (const k in cj.log || {}) if (cj.log[k] > 0) { lhs += cj.log[k] * y(k, p.log); scale = Math.max(scale, cj.log[k] * y(k, p.log)); }
    for (const q in cj.uses || {}) if (cj.uses[q] > 0) lhs -= cj.uses[q] * y(q, p.pool);
    for (const q in rows) if (rows[q].cols && rows[q].cols[j]) lhs += rows[q].cols[j] * y(q, p.row);
    assert.ok(lhs <= tol * Math.max(1, scale), msg + ': column ' + j + ' dual row ' + lhs);
  }
  let obj = 0;
  for (const s in p.xp) obj += Math.max(0, need.xp[s]) * p.xp[s];
  for (const k in p.log) obj += Math.max(0, need.log[k]) * p.log[k];
  obj += Math.max(0, need.luck || 0) * p.luck + Math.max(0, need.gold || 0) * p.gold;
  for (const q in p.pool) obj -= (stock[q] > 0 ? stock[q] : 0) * p.pool[q];
  assert.ok(Math.abs(obj - r.finish) <= tol * Math.max(1, r.finish), msg + ': strong duality ' + obj + ' vs finish ' + r.finish);
}

test('prices: a hand LP with a unique dual (2 tracks, 2 skills)', () => {
  // 100a + 10b = 1000, 20a + 50b = 1000: a = 25/3, b = 50/3, T = 25. Dual: 100 y_x + 20 y_y = 1, 10 y_x + 50 y_y = 1:
  // y_x = 1/160, y_y = 3/160, and 1000 (y_x + y_y) = 25.
  const tracks = { A: tr({ x: 100, y: 20 }), B: tr({ x: 10, y: 50 }) }, need = { xp: { x: 1000, y: 1000 } };
  for (const opts of [undefined, FULL]) {
    const r = allocate(tracks, need, undefined, undefined, undefined, opts);
    assert.ok(close(r.finish, 25, 1e-12));
    shape(r.prices, 'hand');
    assert.ok(close(r.prices.xp.x, 1 / 160, 1e-12), String(r.prices.xp.x));
    assert.ok(close(r.prices.xp.y, 3 / 160, 1e-12), String(r.prices.xp.y));
    assert.equal(r.prices.luck, 0);
    assert.equal(r.prices.gold, 0);
    assert.deepEqual(r.prices.log, {});
    assert.deepEqual(r.prices.pool, {});
    assert.deepEqual(r.prices.row, {});
    checkDual(tracks, need, undefined, undefined, r, 'hand');
  }
});

test('prices: a requirement the presolve made a track bound gets its dual from that track\'s reduced cost', () => {
  // only F drops the rare (ln 2 at 0.01/h); x from A at 200/h (F pays 100/h in its bound hours). y_x = 1/200; F's hour
  // is worth 100/200 in x, so the rare carries the other half: y_rare = 0.5 / 0.01 = 50.
  const tracks = { A: tr({ x: 200 }), F: tr({ x: 100 }) }, need = { xp: { x: 10000 }, log: { rare: Math.LN2 } }, lr = { F: { rare: 0.01 } };
  const before = allocateStats.presolved;
  const r = allocate(tracks, need, undefined, lr), full = allocate(tracks, need, undefined, lr, undefined, FULL);
  assert.ok(allocateStats.presolved > before, 'presolved');
  assert.ok(close(r.prices.xp.x, 1 / 200, 1e-12), String(r.prices.xp.x));
  assert.ok(close(r.prices.log.rare, 50, 1e-12), String(r.prices.log.rare));
  samePrices(r.prices, full.prices, 'single supplier');
  checkDual(tracks, need, lr, undefined, r, 'single supplier');
  // the bound not tight: x small enough that F's bound hours cover it, so x is free and the rare carries F's whole hour
  const need2 = { xp: { x: 1000 }, log: { rare: Math.LN2 } };
  const r2 = allocate(tracks, need2, undefined, lr), full2 = allocate(tracks, need2, undefined, lr, undefined, FULL);
  assert.ok(!r2.prices.xp.x, 'x is met by the bound hours: price 0');
  assert.ok(close(r2.prices.log.rare, 100, 1e-12), String(r2.prices.log.rare));
  samePrices(r2.prices, full2.prices, 'single supplier, x slack');
  checkDual(tracks, need2, lr, undefined, r2, 'single supplier, x slack');
  // two single-supplier rows on one track: the larger bound carries the dual, the other is 0
  const lr3 = { F: { rare: 0.01, rarer: 0.001 } }, need3 = { xp: { x: 300000 }, log: { rare: Math.LN2, rarer: Math.LN2 } };
  const r3 = allocate(tracks, need3, undefined, lr3), full3 = allocate(tracks, need3, undefined, lr3, undefined, FULL);
  assert.ok(!r3.prices.log.rare, 'the smaller bound is slack: 0');
  assert.ok(close(r3.prices.log.rarer, 500, 1e-12), String(r3.prices.log.rarer));
  samePrices(r3.prices, full3.prices, 'two bounds on one track');
  checkDual(tracks, need3, lr3, undefined, r3, 'two bounds on one track');
});

test('prices: a merged class\'s dual goes to its binding member, unscaled by that member\'s own rate', () => {
  // pet (x / 1e7) and tool (x / 1e6) follow x's XP row; the tool's ln 2 is 693,147 XP, more than x's 500,000 and the
  // pet's, so the tool binds: y_tool = 1e6 / 700 (A's hour), x and the pet 0. y is B's bound: B's hour gives
  // 400/1e6 × y_tool = 4/7 in the tool, so y_y = (3/7) / 100.
  const tracks = { A: tr({ x: 700 }, 3), B: tr({ x: 400, y: 100 }, 1) };
  const lr = { A: { pet: 700 / 1e7, tool: 700 / 1e6 }, B: { pet: 400 / 1e7, tool: 400 / 1e6 } };
  const need = { xp: { x: 500000, y: 1000 }, luck: 0, log: { pet: Math.LN2 * 0.05, tool: Math.LN2 } };
  const before = allocateStats.presolved;
  const r = allocate(tracks, need, undefined, lr), full = allocate(tracks, need, undefined, lr, undefined, FULL);
  assert.equal(allocateStats.presolved - before, 3);
  assert.ok(close(r.prices.log.tool, 1e6 / 700, 1e-12), String(r.prices.log.tool));
  assert.ok(close(r.prices.xp.y, 3 / 700, 1e-12), String(r.prices.xp.y));
  assert.ok(!r.prices.xp.x && !r.prices.log.pet, 'slack members: 0');
  samePrices(r.prices, full.prices, 'merged class');
  checkDual(tracks, need, lr, undefined, r, 'merged class');
  // x binding instead (the class's representative)
  const need2 = { ...need, xp: { x: 900000, y: 1000 } };
  const r2 = allocate(tracks, need2, undefined, lr), full2 = allocate(tracks, need2, undefined, lr, undefined, FULL);
  assert.ok(close(r2.prices.xp.x, 1 / 700, 1e-12), String(r2.prices.xp.x));
  assert.ok(!r2.prices.log.tool && !r2.prices.log.pet);
  samePrices(r2.prices, full2.prices, 'merged class, x binds');
});

test('prices: pools with stock, next to presolved rows', () => {
  // G gathers 10 raw/h (50 g XP/h), Pr turns 5 raw/h into 300 p XP/h; 100 raw held. p = 30,000 is 100 h of Pr (its
  // bound), 500 raw: 400 from G = 40 h (g = 1,000 is met on the way). T = 140. Duals: G's hour is 10 raw: z = 1/10;
  // Pr's hour costs 1 + 5 z = 1.5 h: y_p = 1.5 / 300; y_g = 0; 30,000 × 0.005 − 100 × 0.1 = 140.
  const tracks = { G: tr({ g: 50 }), Pr: tr({ p: 300 }) }, need = { xp: { g: 1000, p: 30000 } };
  const aux = { pools: { raw: { G: 10, Pr: -5 } }, stock: { raw: 100 } };
  const before = allocateStats.presolved;
  const r = allocate(tracks, need, undefined, undefined, aux), full = allocate(tracks, need, undefined, undefined, aux, FULL);
  assert.ok(allocateStats.presolved > before, 'presolved');
  assert.ok(close(r.finish, 140, 1e-12), String(r.finish));
  assert.ok(close(r.prices.pool.raw, 0.1, 1e-12), String(r.prices.pool.raw));
  assert.ok(close(r.prices.xp.p, 0.005, 1e-12), String(r.prices.xp.p));
  assert.ok(!r.prices.xp.g);
  assert.deepEqual(r.poolPrices, full.poolPrices);
  assert.ok(close(r.poolPrices.raw, r.prices.pool.raw, 1e-15), 'poolPrices is the pool part');
  samePrices(r.prices, full.prices, 'pool');
  checkDual(tracks, need, undefined, aux, r, 'pool');
  checkDual(tracks, need, undefined, aux, full, 'pool (full)');
});

test('prices: a general row (aux.rows) is priced by id, an equality with its sign', () => {
  // chests: column c gives Λ 0.05 of `chest` per unit; the row holds c to 2 per hour of D (c − 2 h_D = 0, an
  // equality). D pays 100 d XP/h. need d = 1,000 (10 h of D gives 20 chests: Λ 1 ≥ ln 2: chest is slack).
  const tracks = { D: tr({ d: 100 }), E: tr({ e: 10 }) }, need = { xp: { d: 1000, e: 50 }, log: { chest: Math.LN2 } };
  const aux = { cols: { c: { log: { chest: 0.05 } } }, rows: { q: { tracks: { D: 2 }, cols: { c: -1 }, eq: true } } };
  for (const nd of [need, { xp: { d: 100, e: 50 }, log: { chest: Math.LN2 } }]) {
    const r = allocate(tracks, nd, undefined, undefined, aux), full = allocate(tracks, nd, undefined, undefined, aux, FULL);
    assert.ok(r.finish > 0, JSON.stringify({ ...r, basis: undefined }));
    samePrices(r.prices, full.prices, 'row');
    checkDual(tracks, nd, undefined, aux, r, 'row');
    checkDual(tracks, nd, undefined, aux, full, 'row (full)');
  }
  // chest binding: D's hours are set by the chests (ln 2 / 0.05 = 13.86 chests = 6.93 h of D), the row carries it
  const r = allocate(tracks, { xp: { d: 100, e: 50 }, log: { chest: Math.LN2 } }, undefined, undefined, aux);
  assert.ok(close(r.prices.log.chest, 1 / (2 * 0.05), 1e-12), String(r.prices.log.chest));
  assert.ok(close(Math.abs(r.prices.row.q), 0.5, 1e-12), JSON.stringify(r.prices.row));
});

test('prices: the marginal check (one more unit of a need costs its price in hours)', () => {
  const cases = [
    { tracks: { A: tr({ x: 100, y: 20 }), B: tr({ x: 10, y: 50 }) }, need: { xp: { x: 1000, y: 1000 } } },
    { tracks: { A: tr({ x: 200 }), F: tr({ x: 100 }) }, need: { xp: { x: 10000 }, log: { rare: Math.LN2 } }, lr: { F: { rare: 0.01 } } },
    { tracks: { A: tr({ x: 700 }, 3), B: tr({ x: 400, y: 100 }, 1) }, lr: { A: { pet: 700 / 1e7, tool: 700 / 1e6 }, B: { pet: 400 / 1e7, tool: 400 / 1e6 } },
      need: { xp: { x: 500000, y: 1000 }, luck: 0, log: { pet: Math.LN2 * 0.05, tool: Math.LN2 } } },
    { tracks: { G: tr({ g: 50 }), Pr: tr({ p: 300 }) }, need: { xp: { g: 1000, p: 30000 } }, aux: { pools: { raw: { G: 10, Pr: -5 } }, stock: { raw: 100 } } },
    { tracks: { A: tr({ x: 300 }, 2, 40), B: tr({ y: 200 }, 6, 10), C: tr({ x: 50, y: 60 }, 1, 400) }, need: { xp: { x: 40000, y: 30000 }, luck: 1500, gold: 90000 } },
  ];
  let checked = 0;
  for (const [ci, C] of cases.entries()) for (const opts of [undefined, FULL]) {
    const r = allocate(C.tracks, C.need, undefined, C.lr, C.aux, opts);
    checkDual(C.tracks, C.need, C.lr, C.aux, r, 'case ' + ci);
    const bump = (label, price, mk) => {
      const eps = 1e-4;
      const up = allocate(C.tracks, mk(eps).need, undefined, C.lr, mk(eps).aux, opts);
      const d = (up.finish - r.finish) / eps;
      assert.ok(Math.abs(d - price) <= 1e-6 * Math.max(Math.abs(price), 1e-3), 'case ' + ci + ' ' + label + ': Δfinish/ε ' + d + ' vs price ' + price);
      checked++;
    };
    // relative bumps: the price times the need
    for (const s in C.need.xp) bump('xp ' + s, (r.prices.xp[s] || 0) * C.need.xp[s], e => ({ need: { ...C.need, xp: { ...C.need.xp, [s]: C.need.xp[s] * (1 + e) } }, aux: C.aux }));
    for (const k in C.need.log || {}) bump('log ' + k, (r.prices.log[k] || 0) * C.need.log[k], e => ({ need: { ...C.need, log: { ...C.need.log, [k]: C.need.log[k] * (1 + e) } }, aux: C.aux }));
    if (C.need.luck > 0) bump('luck', r.prices.luck * C.need.luck, e => ({ need: { ...C.need, luck: C.need.luck * (1 + e) }, aux: C.aux }));
    if (C.need.gold > 0) bump('gold', r.prices.gold * C.need.gold, e => ({ need: { ...C.need, gold: C.need.gold * (1 + e) }, aux: C.aux }));
    for (const q in (C.aux && C.aux.stock) || {}) bump('stock ' + q, -(r.prices.pool[q] || 0) * C.aux.stock[q], e => ({ need: C.need, aux: { ...C.aux, stock: { ...C.aux.stock, [q]: C.aux.stock[q] * (1 + e) } } }));
  }
  assert.ok(checked >= 20, String(checked));
});
test('prices: the marginal check, absolute (xp)', () => {
  const tracks = { A: tr({ x: 300 }, 2, 40), B: tr({ y: 200 }, 6, 10), C: tr({ x: 50, y: 60 }, 1, 400) }, need = { xp: { x: 40000, y: 30000 }, luck: 1500, gold: 90000 };
  const r = allocate(tracks, need);
  for (const s of ['x', 'y']) {
    const eps = 1;
    const up = allocate(tracks, { ...need, xp: { ...need.xp, [s]: need.xp[s] + eps } });
    const d = (up.finish - r.finish) / eps, p = r.prices.xp[s] || 0;
    assert.ok(Math.abs(d - p) <= 1e-6 * Math.max(p, 1e-6), s + ': ' + d + ' vs ' + p);
  }
});

test('prices: degenerate optima still return a valid dual', () => {
  // A alone meets x and y at once (both rows tight at one vertex, B unused): the dual optimum is a segment
  const tracks = { A: tr({ x: 100, y: 100 }), B: tr({ x: 50, y: 10 }) }, need = { xp: { x: 1000, y: 1000 } };
  for (const opts of [undefined, FULL]) checkDual(tracks, need, undefined, undefined, allocate(tracks, need, undefined, undefined, undefined, opts), 'two tight rows');
  // a merged class whose members tie (x's 693,147.18… XP is exactly the tool's ln 2): the first in requirement order
  // carries the dual (log entries come after xp skills, so x)
  const t2 = { A: tr({ x: 700 }, 3), B: tr({ x: 400, y: 100 }, 1) }, lr2 = { A: { tool: 700 / 1e6 }, B: { tool: 400 / 1e6 } };
  const n2 = { xp: { x: Math.LN2 * 1e6, y: 1000 }, log: { tool: Math.LN2 } };
  const r2 = allocate(t2, n2, undefined, lr2), f2 = allocate(t2, n2, undefined, lr2, undefined, FULL);
  checkDual(t2, n2, lr2, undefined, r2, 'tied members');
  checkDual(t2, n2, lr2, undefined, f2, 'tied members (full)');
  assert.ok(r2.prices.xp.x > 0 && !r2.prices.log.tool, 'the tie goes to the first member: ' + JSON.stringify(r2.prices));
  // a bound that exactly covers another row (x = 100 × F's bound hours): tight with no hours behind it
  const t3 = { A: tr({ x: 200 }), F: tr({ x: 100 }) }, lr3 = { F: { rare: 0.01 } }, n3 = { xp: { x: 100 * (0.5 / 0.01) }, log: { rare: 0.5 } };
  for (const opts of [undefined, FULL]) checkDual(t3, n3, lr3, undefined, allocate(t3, n3, undefined, lr3, undefined, opts), 'bound covers x exactly');
  // a need already met has no price
  const t4 = { A: tr({ x: 100, y: 100 }), B: tr({ x: 50, y: 10 }) }, n4 = { xp: { x: 1000, y: -5 } };
  for (const opts of [undefined, FULL]) {
    const r4 = allocate(t4, n4, undefined, undefined, undefined, opts);
    assert.ok(!r4.prices.xp.y, 'met: 0');
    checkDual(t4, n4, undefined, undefined, r4, 'met need');
  }
});

// Random programmes with the shapes the simulator makes (as test/sim-allocate-presolve.test.js): pets and tools that
// follow a skill's XP, rares one track drops, production columns with pools and rows, material pools with stock.
function instance(R) {
  const skills = ['a', 'b', 'c', 'd', 'e'].slice(0, 2 + Math.floor(R() * 4));
  const nt = 2 + Math.floor(R() * 8), tracks = {}, lr = {}, need = { xp: {}, log: {}, luck: R() < 0.5 ? Math.round(R() * 3000) : 0, gold: R() < 0.2 ? Math.round(R() * 1e4) : 0 };
  for (let t = 0; t < nt; t++) {
    const xp = {};
    for (const s of skills) if (R() < 0.35) xp[s] = Math.round(1 + R() * 900);
    tracks['t' + t] = tr(xp, R() < 0.5 ? Math.round(R() * 40) : 0, R() < 0.25 ? Math.round(R() * 500) : 0);
  }
  const ids = Object.keys(tracks);
  for (const s of skills) if (R() < 0.8) need.xp[s] = Math.round(R() * 2e5) - 2e4;
  const row = (id, key, v) => { (lr[id] || (lr[id] = {}))[key] = v; };
  for (const s of skills) for (const [name, div] of [['pet', 1e7], ['shiny', 5e7], ['tool', 1e6]]) if (R() < 0.6) {
    for (const id of ids) if (tracks[id].xp[s] > 0) row(id, name + ':' + s, tracks[id].xp[s] / div);
    need.log[name + ':' + s] = R() < 0.2 ? -0.1 : Math.LN2 * R();
  }
  for (let q = 0; q < 1 + Math.floor(R() * 5); q++) {
    const id = ids[Math.floor(R() * ids.length)], other = R() < 0.3 ? ids[Math.floor(R() * ids.length)] : null;
    const kills = 20 + R() * 200, kills2 = 20 + R() * 200;
    for (let d = 0; d < 1 + Math.floor(R() * 4); d++) {
      const oneIn = 50 * (1 + Math.floor(R() * 40)), key = 'rare:' + q + ':' + d;
      row(id, key, kills / oneIn);
      if (other && other !== id) row(other, key, kills2 / oneIn);
      need.log[key] = R() < 0.15 ? 0 : Math.LN2 - R() * 0.5;
    }
  }
  let aux;
  const u = R();
  if (u < 0.35) {
    const pools = { s0: {}, st: {} }, cols = {}, rows = {};
    for (const id of ids) for (const p in pools) if (R() < 0.4) pools[p][id] = 1 + Math.round(R() * 5);
    for (let j = 0; j < 2; j++) cols['c' + j] = { log: { ['chest' + j]: 0.02 + R() * 0.1, ...(R() < 0.5 ? { 'pet:a': 1e-5 } : {}) }, xp: R() < 0.5 ? { a: 250 * (j + 1) } : {}, uses: j === 0 ? { s0: 1, st: 1 } : {} };
    need.log.chest0 = Math.LN2; need.log.chest1 = R() < 0.5 ? Math.LN2 : 0;
    if (R() < 0.6) rows.q = { tracks: { [ids[0]]: 2 + R() * 3 }, cols: { c1: -1 }, eq: R() < 0.5 };
    aux = { cols, pools, rows };
  } else if (u < 0.7) {
    const pools = { m0: {}, m1: {} }, stock = {};
    for (const id of ids) for (const p in pools) { const v = R(); if (v < 0.25) pools[p][id] = 1 + Math.round(R() * 5); else if (v < 0.5) pools[p][id] = -(1 + Math.round(R() * 5)); }
    for (const p in pools) if (R() < 0.6) stock[p] = Math.round(R() * 400);
    aux = { pools, stock };
  }
  return { tracks, need, lr, aux };
}

test('prices: 1,500 random programmes: a valid dual with and without the presolve, the same where they can be compared', () => {
  const R = rng(20261207);
  let solved = 0, equal = 0, presolved = 0;
  for (let iter = 0; iter < 1500; iter++) {
    const I = instance(R);
    const before = allocateStats.presolved;
    const r = allocate(I.tracks, I.need, undefined, I.lr, I.aux);
    const hit = allocateStats.presolved > before;
    const full = allocate(I.tracks, I.need, undefined, I.lr, I.aux, FULL);
    if (!(r.finish > 0)) continue;
    solved++;
    if (hit) presolved++;
    checkDual(I.tracks, I.need, I.lr, I.aux, r, 'iter ' + iter);
    checkDual(I.tracks, I.need, I.lr, I.aux, full, 'iter ' + iter + ' (full)');
    // the pool part is the solve's own (the presolve leaves the pool rows alone)
    const a = flat(r.prices), b = flat(full.prices);
    let eq = true;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!close(a[k] || 0, b[k] || 0)) eq = false;
    if (eq) equal++;
  }
  assert.ok(solved > 600, 'solved ' + solved);
  assert.ok(presolved > 400, 'presolved ' + presolved);
  // most random programmes have a unique dual: there the two must agree (the rest are degenerate: both valid above)
  assert.ok(equal > 0.9 * solved, equal + ' of ' + solved + ' agree');
});

test('prices: a warm start gives the cold start\'s prices', () => {
  const R = rng(77);
  let n = 0;
  for (let iter = 0; iter < 300; iter++) {
    const I = instance(R);
    const first = allocate(I.tracks, I.need, undefined, I.lr, I.aux);
    if (!(first.finish > 0)) continue;
    // the same rates, the needs lower (a warm start is exactly this)
    const need = { xp: Object.fromEntries(Object.entries(I.need.xp).map(([s, v]) => [s, v * (0.5 + R() * 0.5)])), luck: I.need.luck * R(), gold: I.need.gold,
      log: Object.fromEntries(Object.entries(I.need.log).map(([k, v]) => [k, v * (0.6 + 0.4 * R())])) };
    const cold = allocate(I.tracks, need, undefined, I.lr, I.aux);
    const warm = allocate(I.tracks, need, first.basis, I.lr, I.aux);
    if (!(cold.finish > 0)) continue;
    assert.ok(close(warm.finish, cold.finish), 'iter ' + iter);
    checkDual(I.tracks, need, I.lr, I.aux, warm, 'iter ' + iter + ' (warm)');
    // same shares (the canonical split) but possibly another optimal basis when the dual is not unique: compare where
    // the cold dual is the full programme's too (unique in practice), else validity (above) is the claim
    const full = allocate(I.tracks, need, undefined, I.lr, I.aux, FULL);
    const a = flat(cold.prices), b = flat(full.prices);
    let unique = true;
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!close(a[k] || 0, b[k] || 0)) unique = false;
    if (unique) { samePrices(warm.prices, cold.prices, 'iter ' + iter + ' warm vs cold', 1e-9, hoursOf(need, I.aux, cold.finish)); n++; }
  }
  assert.ok(n > 80, 'compared ' + n);
  // and the hand cases, warm from a different need
  const tracks = { A: tr({ x: 700 }, 3), B: tr({ x: 400, y: 100 }, 1) };
  const lr = { A: { pet: 700 / 1e7, tool: 700 / 1e6 }, B: { pet: 400 / 1e7, tool: 400 / 1e6 } };
  const need = { xp: { x: 500000, y: 1000 }, luck: 0, log: { pet: Math.LN2 * 0.05, tool: Math.LN2 } };
  const w0 = allocate(tracks, { ...need, xp: { x: 900000, y: 3000 } }, undefined, lr);
  samePrices(allocate(tracks, need, w0.basis, lr).prices, allocate(tracks, need, undefined, lr).prices, 'hand warm', 1e-12);
});

test('prices: nothing left to do has no prices', () => {
  const r = allocate({ A: tr({ x: 100 }) }, { xp: { x: 0 } });
  assert.equal(r.finish, 0);
  shape(r.prices, 'done');
  assert.deepEqual(flat(r.prices), {});
});
