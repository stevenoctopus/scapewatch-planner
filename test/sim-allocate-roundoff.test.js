import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { allocate, allocateStats, _rebuildBoth } from '../src/core/sim/allocate.js';

// Task SB: a pivot must never be taken on a tableau entry that is round-off. The programmes here have the structure
// that showed it on a real account: a pool with stock and no supplier (teleport charges) that only variant tracks
// draw on, each variant its base track × f and drawing k · (f − 1) charges per hour. At the pool price 1 / k every
// variant is worth exactly its base, so their dual rows tie there: rows at right-hand side 0 with exact zeros in
// them, whose round-off the ratio test read as a positive pivot element (above 1e-12) once a small pivot and a column
// scaled up (a pool only a column draws on) had multiplied it. The solve then ended on 'singular basis', on a false
// 'infeasible', or on a finish worse than the one without the variants.

const FULL = { noPresolve: true };
const pos = v => (typeof v === 'number' && v > 0 ? v : 0);

// An optimality certificate from the call's own arguments (nothing of allocate's internals): the split is primal
// feasible (every need met, no pool overdrawn, every row held), the prices are dual feasible (no track's hour worth
// more than an hour, no column worth more than it uses), and the two objectives are equal (the finish). By weak
// duality that is the optimum. All to `tol` relative.
function certify(tracks, need, lr, aux, r, msg, tol = 1e-9) {
  assert.equal(typeof r.finish, 'number', msg + ': solved (' + (r.error || JSON.stringify(r.infeasible)) + ')');
  const T = r.finish, p = r.prices;
  const pools = (aux && aux.pools) || {}, cols = (aux && aux.cols) || {}, rows = (aux && aux.rows) || {}, stock = (aux && aux.stock) || {};
  const h = {}, c = {};
  for (const id in r.shares) { assert.ok(r.shares[id] >= 0, msg + ': share of ' + id); h[id] = r.shares[id] * T; }
  for (const j in r.production) { assert.ok(r.production[j] >= 0, msg + ': production of ' + j); c[j] = r.production[j] * T; }
  // primal: Σ h rate + Σ c G ≥ need
  const got = { luck: 0, gold: 0 }, xp = {}, log = {};
  for (const id in h) {
    const t = tracks[id];
    got.luck += h[id] * pos(t.luckXp); got.gold += h[id] * pos(t.gold);
    for (const s in t.xp || {}) xp[s] = (xp[s] || 0) + h[id] * pos(t.xp[s]);
    for (const k in (lr && lr[id]) || {}) log[k] = (log[k] || 0) + h[id] * pos(lr[id][k]);
  }
  for (const j in c) {
    const cj = cols[j];
    got.luck += c[j] * pos(cj.luck);
    for (const s in cj.xp || {}) xp[s] = (xp[s] || 0) + c[j] * pos(cj.xp[s]);
    for (const k in cj.log || {}) log[k] = (log[k] || 0) + c[j] * pos(cj.log[k]);
  }
  const met = (have, want, what) => assert.ok(!(want > 0) || have >= want * (1 - tol), msg + ': ' + what + ' has ' + have + ' of ' + want);
  for (const s in need.xp || {}) met(xp[s] || 0, need.xp[s], 'xp ' + s);
  for (const k in need.log || {}) met(log[k] || 0, need.log[k], 'log ' + k);
  met(got.luck, need.luck, 'luck'); met(got.gold, need.gold, 'gold');
  // primal: pools (made − used + stock ≥ 0) and rows (Σ ≥ 0, or = 0), against the size of what flows through them
  const flow = (tr, cl, sign) => {
    let sum = 0, size = 0;
    for (const id in tr || {}) if (h[id]) { sum += h[id] * tr[id]; size += Math.abs(h[id] * tr[id]); }
    for (const j in cl || {}) if (c[j]) { sum += sign * c[j] * cl[j]; size += Math.abs(c[j] * cl[j]); }
    return [sum, size];
  };
  const uses = q => { const u = {}; for (const j in cols) if (pos((cols[j].uses || {})[q])) u[j] = cols[j].uses[q]; return u; };
  for (const q of new Set([...Object.keys(pools), ...Object.keys(stock)])) {
    const [sum, size] = flow(pools[q], uses(q), -1);
    assert.ok(sum + pos(stock[q]) >= -tol * (size + pos(stock[q])), msg + ': pool ' + q + ' overdrawn by ' + -(sum + pos(stock[q])));
  }
  for (const q in rows) {
    const [sum, size] = flow(rows[q].tracks, rows[q].cols, 1);
    assert.ok(sum >= -tol * size && (!rows[q].eq || sum <= tol * size), msg + ': row ' + q + ' is ' + sum);
  }
  // dual: prices ≥ 0 (an equality row's of either sign), every track's row ≤ 1, every column's ≤ 0
  for (const part of ['xp', 'log', 'pool']) for (const k in p[part]) assert.ok(p[part][k] >= 0, msg + ': ' + part + ' price ' + k);
  for (const k in p.row) assert.ok(p.row[k] >= 0 || rows[k].eq, msg + ': row price ' + k);
  assert.ok(p.luck >= 0 && p.gold >= 0, msg + ': luck and gold prices');
  for (const id in h) {
    const t = tracks[id];
    let lhs = pos(t.luckXp) * p.luck + pos(t.gold) * p.gold;
    for (const s in t.xp || {}) lhs += pos(t.xp[s]) * (p.xp[s] || 0);
    for (const k in (lr && lr[id]) || {}) lhs += pos(lr[id][k]) * (p.log[k] || 0);
    for (const q in pools) if (pools[q][id]) lhs += pools[q][id] * (p.pool[q] || 0);
    for (const q in rows) if (rows[q].tracks && rows[q].tracks[id]) lhs += rows[q].tracks[id] * (p.row[q] || 0);
    assert.ok(lhs <= 1 + tol, msg + ': an hour of ' + id + ' is priced ' + lhs);
  }
  for (const j in c) {
    const cj = cols[j];
    let lhs = pos(cj.luck) * p.luck, size = 1;
    for (const s in cj.xp || {}) { const v = pos(cj.xp[s]) * (p.xp[s] || 0); lhs += v; size += v; }
    for (const k in cj.log || {}) { const v = pos(cj.log[k]) * (p.log[k] || 0); lhs += v; size += v; }
    for (const q in cj.uses || {}) lhs -= pos(cj.uses[q]) * (p.pool[q] || 0);
    for (const q in rows) if (rows[q].cols && rows[q].cols[j]) lhs += rows[q].cols[j] * (p.row[q] || 0);
    assert.ok(lhs <= tol * size, msg + ': a unit of ' + j + ' is priced ' + lhs);
  }
  // strong duality
  let obj = pos(need.luck) * p.luck + pos(need.gold) * p.gold;
  for (const s in p.xp) obj += pos(need.xp[s]) * p.xp[s];
  for (const k in p.log) obj += pos(need.log[k]) * p.log[k];
  for (const q in p.pool) obj -= pos(stock[q]) * p.pool[q];
  assert.ok(Math.abs(obj - T) <= tol * T, msg + ': strong duality ' + obj + ' vs finish ' + T);
}

const withoutVariants = tracks => { const out = {}; for (const id in tracks) if (!/:tp\d$/.test(id)) out[id] = tracks[id]; return out; };

// A hand-built programme of that structure, in round numbers. Two base tracks (haul:a, haul:b) with a ':tp2' variant
// each, f1 and f2 times the base in everything it gives, drawing k · (f − 1) charges per hour on the stock-only pool
// 'teleport:t2'; haul:a also supplies gold (its variant f1 times as much), which one track spends and a 'donate'
// column turns into alms XP. A queue in the shape of the task queue's rows: an inequality row every scroll-earning
// track feeds and the columns 'q:pol' and 'q:spill' balance, and three cuts over subsets of the tracks. And a 'forge'
// column on 'made:bar', a pool nothing but that column draws on (stock 1e-6), so its dual column is scaled by the
// column's use.
function variants({ f1, f2, k, stock }) {
  const t = (luckXp, xp = {}) => ({ known: true, hours: 1, xp, luckXp, gold: 0, drops: [] });
  const La = 60, Ra = 2.2, Ga = 65, Lb = 81, Rb = 2.07;
  const tracks = {
    'skill:fish': t(50), 'skill:smith': t(39.1, { smith: 1000 }), 'skill:spend': t(53.78), 'skill:scrap': t(35.3), 'skill:haul:c:tp1': t(50),
    'skill:haul:a': t(La), 'skill:haul:a:tp2': t(La * f1),
    'skill:haul:b': t(Lb), 'skill:haul:b:tp2': t(Lb * f2),
  };
  const need = { xp: { smith: 1e8, alms: 4e8 }, luck: 4e8, gold: 0 };
  const aux = {
    cols: { forge: { xp: { smith: 40 }, uses: { 'made:bar': 20 } }, donate: { xp: { alms: 1 }, uses: { 'item:gold': 1 } }, 'q:pol': {}, 'q:spill': {} },
    pools: {
      'item:gold': { 'skill:spend': -628, 'skill:haul:a': Ga, 'skill:haul:c:tp1': 80, 'skill:haul:a:tp2': Ga * f1 },
      'teleport:t2': { 'skill:haul:a:tp2': -k * (f1 - 1), 'skill:haul:b:tp2': -k * (f2 - 1) },
    },
    rows: {
      'q:rows': { tracks: { 'skill:fish': 1.74, 'skill:smith': 2.342, 'skill:scrap': 3, 'skill:haul:a': Ra, 'skill:haul:b': Rb, 'skill:haul:a:tp2': Ra * f1, 'skill:haul:b:tp2': Rb * f2 }, cols: { 'q:pol': -1, 'q:spill': 1 } },
      'q:cut0': { tracks: { 'skill:haul:b': -Rb, 'skill:haul:b:tp2': -Rb * f2 }, cols: { 'q:pol': 0.08 } },
      'q:cut1': { tracks: { 'skill:haul:a': -Ra, 'skill:haul:b': -Rb, 'skill:haul:a:tp2': -Ra * f1, 'skill:haul:b:tp2': -Rb * f2 }, cols: { 'q:pol': 0.33, 'q:spill': -1 } },
      'q:cut2': { tracks: { 'skill:fish': -2, 'skill:haul:a': -Ra, 'skill:haul:c:tp1': -2.45, 'skill:haul:a:tp2': -Ra * f1 }, cols: { 'q:pol': 0.57, 'q:spill': -1 } },
    },
    stock: { 'teleport:t2': stock, 'made:bar': 0.000001 },
  };
  return { tracks, need, aux };
}

// The variants only add options: the finish with them is never later than without them.
function solves({ tracks, need, aux }, msg) {
  const bound = allocate(withoutVariants(tracks), need, undefined, undefined, aux, FULL);
  assert.equal(typeof bound.finish, 'number', msg + ': solves without the variants');
  for (const opts of [undefined, FULL]) {
    const m = msg + (opts ? ' (full)' : ' (presolved)');
    const r = allocate(tracks, need, undefined, undefined, aux, opts);
    certify(tracks, need, undefined, aux, r, m);
    assert.ok(r.finish <= bound.finish * (1 + 1e-9), m + ': finish ' + r.finish + ' is later than ' + bound.finish + ' without the variants');
  }
}

test('round-off: variants on a stock-only pool tie at one price; the solve does not pivot on the zeros that leaves (was: singular basis)', () => {
  solves(variants({ f1: 1.25, f2: 1.35, k: 2, stock: 40 }), 'f 1.25, 1.35');
});

test('round-off: the same programme at other factors (was: a false infeasible with stockShort)', () => {
  solves(variants({ f1: 1.25, f2: 1.4, k: 2, stock: 40 }), 'f 1.25, 1.4');
  solves(variants({ f1: 1.5, f2: 1.6, k: 2, stock: 10 }), 'f 1.5, 1.6');
});

test('round-off: a grid of variant factors, charge rates and stocks: every solve is certified optimal, and rebuilds are rare', () => {
  const before = allocateStats.refactors, solvesBefore = allocateStats.solves;
  let n = 0;
  for (const k of [2, 3, 4]) for (let a = 105; a <= 160; a += 5) for (let b = 105; b <= 160; b += 5) for (const stock of [10, 40]) {
    solves(variants({ f1: a / 100, f2: b / 100, k, stock }), 'k ' + k + ' f ' + a / 100 + ', ' + b / 100 + ' stock ' + stock);
    n++;
  }
  assert.equal(n, 864);
  // the rebuild is for the doubtful pivot, not a habit: far fewer rebuilds than solves, and some (the grid has the
  // programmes above in it)
  const rebuilt = allocateStats.refactors - before, solved = allocateStats.solves - solvesBefore;
  assert.ok(rebuilt > 0, 'some solve rebuilt its tableau');
  assert.ok(rebuilt < solved / 4, rebuilt + ' rebuilds in ' + solved + ' solves');
});

test('round-off: a chain of warm starts over that programme (needs and stock moved) stays certified and agrees with the cold start', () => {
  // the same rates (so the basis fits), the needs moved: the warm solve carries on from the first one's tableau
  const { tracks, need, aux } = variants({ f1: 1.25, f2: 1.35, k: 2, stock: 40 });
  let warm;
  for (const scale of [1, 0.5, 2, 0.1, 5]) {
    const nd = { xp: { smith: need.xp.smith * scale, alms: need.xp.alms / scale }, luck: need.luck * scale, gold: 0 };
    // (stocks whose hours stay above the canonical read's 1e-9 of the largest track's: below that a track reads as 0)
    for (const stock of [40, 10, 400]) {
      const ax = { ...aux, stock: { ...aux.stock, 'teleport:t2': stock } };
      const r = allocate(tracks, nd, warm, undefined, ax, FULL);
      certify(tracks, nd, undefined, ax, r, 'warm, needs × ' + scale + ', stock ' + stock);
      const cold = allocate(tracks, nd, undefined, undefined, ax, FULL);
      assert.ok(Math.abs(r.finish - cold.finish) <= 1e-9 * cold.finish, 'warm finish ' + r.finish + ' vs cold ' + cold.finish);
      warm = r.basis;
    }
  }
});

// The programme the bug was found on, dumped from a real account (not in the repository: the test runs where the dump
// is). Two stock-only teleport pools, some 126 ':tpK' variant tracks drawing on them.
const DUMP = process.env.LP_TELEPORT_DUMP || '/mnt/project-files/debug/lp-teleport-singular.json';
test('round-off: the dumped real-account programme solves, certified, no later than without its variants', { skip: !fs.existsSync(DUMP) && 'no dump at ' + DUMP }, () => {
  const d = JSON.parse(fs.readFileSync(DUMP, 'utf8'));
  const run = (tracks, aux, opts) => allocate(tracks, d.need, undefined, d.logRates, aux, opts);
  for (const factor of [1, 0.01, 0.1, 10, 100]) {
    const aux = { ...d.aux, stock: { ...d.aux.stock, 'teleport:t1': d.aux.stock['teleport:t1'] * factor, 'teleport:t2': d.aux.stock['teleport:t2'] * factor } };
    const bound = run(withoutVariants(d.tracks), aux, d.opts);
    assert.equal(typeof bound.finish, 'number', 'stock × ' + factor + ': solves without the variants');
    for (const opts of [d.opts, FULL]) {
      const m = 'stock × ' + factor + (opts === FULL ? ' (full)' : '');
      const r = run(d.tracks, aux, opts);
      certify(d.tracks, d.need, d.logRates, aux, r, m);
      assert.ok(r.finish <= bound.finish * (1 + 1e-9), m + ': finish ' + r.finish + ' is later than ' + bound.finish + ' without the variants');
    }
  }
});

// The rebuild of the tableau from a basis (refactor) eliminates only the block of the basis's requirement columns.
// Against the plain elimination of the whole basis matrix it replaced, on random bases: the same tableau to round-off
// wherever the plain one's is sound, and 'singular' on every basis whose block has no transversal (an exactly
// singular basis, which the plain elimination could get through on round-off pivots, leaving entries of 1e16).
test('round-off: the block rebuild of a basis gives the plain elimination\'s tableau, and refuses exactly singular bases', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  let same = 0, refused = 0;
  for (let trial = 0; trial < 300; trial++) {
    const N = 3 + Math.floor(rnd() * 40), m = 2 + Math.floor(rnd() * 15), n = 1 + Math.floor(rnd() * N);
    const A = new Float64Array(N * m);
    for (let q = 0; q < N * m; q++) A[q] = rnd() < 0.5 ? 0 : (rnd() < 0.2 ? -rnd() : rnd());
    const k = Math.min(m, N, Math.floor(rnd() * (Math.min(m, N) + 1)));
    const cols = [...Array(m).keys()].sort(() => rnd() - 0.5).slice(0, k), slacks = [...Array(N).keys()].sort(() => rnd() - 0.5).slice(0, N - k);
    const basic = [...cols, ...slacks.map(r => m + r)].sort(() => rnd() - 0.5);
    // the block's structural rank: a matching of its rows (no basic slack) to its columns on the nonzeros
    const on = new Set(slacks), U = [...Array(N).keys()].filter(r => !on.has(r)), match = new Array(k).fill(-1);
    const place = (a, seen) => { for (let j = 0; j < k; j++) { if (A[U[a] * m + cols[j]] === 0 || seen[j]) continue; seen[j] = 1; if (match[j] < 0 || place(match[j], seen)) { match[j] = a; return true; } } return false; };
    let rank = 0;
    for (let a = 0; a < k; a++) if (place(a, new Array(k).fill(0))) rank++;
    const { fast, dense } = _rebuildBoth(A, N, m, n, basic);
    if (rank < k) { assert.equal(fast.ok, false, 'trial ' + trial + ': an exactly singular basis is refused'); refused++; continue; }
    assert.equal(fast.ok, true, 'trial ' + trial + ': a basis of full structural rank is rebuilt');
    assert.equal(dense.ok, true, 'trial ' + trial);
    let scale = 1, d = 0;
    for (let q = 0; q < fast.T.length; q++) { scale = Math.max(scale, Math.abs(dense.T[q])); d = Math.max(d, Math.abs(fast.T[q] - dense.T[q])); }
    for (let q = 0; q < N; q++) d = Math.max(d, Math.abs(fast.rhs[q] - dense.rhs[q]));
    assert.ok(d <= 1e-9 * scale, 'trial ' + trial + ': tableaux differ by ' + d + ' of ' + scale);
    same++;
  }
  assert.ok(same > 150 && refused > 50, same + ' compared, ' + refused + ' refused');
});

// A programme of the real account's fourth stage (skills at 40 to 60, some 200 task queue cut rows), dumped where the
// solver before the round-off bound returned a finish 1.6% late with no error (873.09 h, an hour of a track priced
// above an hour). Not in the repository: the test runs where the dump is.
const DUMP4 = process.env.LP_STAGE4_DUMP || '/mnt/project-files/debug/lp-stage4-roundoff.json';
test('round-off: the dumped fourth-stage programme solves to a certified optimum without the careful second solve', { skip: !fs.existsSync(DUMP4) && 'no dump at ' + DUMP4 }, () => {
  const d = JSON.parse(fs.readFileSync(DUMP4, 'utf8'));
  const careful = allocateStats.careful;
  const r = allocate(d.tracks, d.need, undefined, d.logRates, d.aux, d.opts);
  certify(d.tracks, d.need, d.logRates, d.aux, r, 'fourth stage', 1e-7);
  assert.equal(allocateStats.careful, careful, 'no second solve');
});
