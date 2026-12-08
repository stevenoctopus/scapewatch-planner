import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, allocateStats } from '../src/core/sim/allocate.js';
import { allocate as oracle } from './allocate-663cc9a.js';
import { simulate } from '../src/core/sim/simulate.js';
import { realisticAccount, SK } from './realistic-account.js';
import { standInAccount } from './standin-account.js';
import { slow } from './slow.js';

// Task S1 c (Ruling AQ): the presolve (a single-supplier row is a lower bound on its track; rows that are multiples of
// one another are one row) and the hinted cold start must give the split the solver gave before them. The oracle is
// that solver itself: allocate.js at the parent commit, kept verbatim in test/allocate-663cc9a.js.
const tr = (xp, luckXp = 0, gold = 0) => ({ known: true, hours: 1, xp, luckXp, gold, drops: [] });
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }
const close = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));

// got (the solver under test) against want (the oracle's answer to the same call): the same kind of answer, the same
// finish to 1e-9 relative, the same hours on every track and the same production (the canonical split is unique)
function same(got, want, msg) {
  if (want.error) { assert.ok(got.error, msg + ': oracle error "' + want.error + '", got ' + JSON.stringify({ ...got, basis: undefined })); return; }
  if (want.infeasible) {
    assert.deepEqual(got.infeasible, want.infeasible, msg + ' infeasible');
    assert.deepEqual(got.stockShort, want.stockShort, msg + ' stockShort');
    assert.equal(got.finish, null, msg);
    return;
  }
  assert.ok(!got.error && !got.infeasible, msg + ': ' + (got.error || got.infeasible));
  if (want.finish === 0) { assert.equal(got.finish, 0, msg); return; }
  assert.ok(close(got.finish, want.finish), msg + ' finish ' + got.finish + ' vs ' + want.finish);
  const ids = new Set([...Object.keys(want.shares), ...Object.keys(got.shares)]);
  for (const id of ids) assert.ok(Math.abs((got.shares[id] || 0) - (want.shares[id] || 0)) <= 1e-9, msg + ' share of ' + id + ': ' + got.shares[id] + ' vs ' + want.shares[id]);
  for (const j of new Set([...Object.keys(want.production || {}), ...Object.keys(got.production || {})])) {
    const a = (got.production || {})[j] || 0, b = (want.production || {})[j] || 0;
    assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), msg + ' production of ' + j + ': ' + a + ' vs ' + b);
  }
}

test('presolve: a requirement only one track supplies is that track\'s lower bound', () => {
  // only F drops the rare (ln 2 at 0.01/h: 69.3 h); F also pays 100 x/h, so x = 10,000 needs 3,068.5 more, from A at
  // 200/h (A is the faster XP, so F gets its bound and no more)
  const tracks = { A: tr({ x: 200 }), F: tr({ x: 100 }) }, need = { xp: { x: 10000 }, log: { rare: Math.LN2 } }, lr = { F: { rare: 0.01 } };
  const before = allocateStats.presolved;
  const r = allocate(tracks, need, undefined, lr);
  assert.ok(allocateStats.presolved > before, 'the rare\'s row was presolved away');
  const hF = Math.LN2 / 0.01, hA = (10000 - 100 * hF) / 200;
  assert.ok(close(r.finish, hF + hA), r.finish + ' vs ' + (hF + hA));
  assert.ok(close(r.shares.F * r.finish, hF) && close(r.shares.A * r.finish, hA));
  same(r, oracle(tracks, need, undefined, lr), 'hand case');
  same(allocate(tracks, need, undefined, lr, undefined, { noPresolve: true }), oracle(tracks, need, undefined, lr), 'hand case, no presolve');
  // the bound alone covers x: nothing else gets time
  const r2 = allocate(tracks, { xp: { x: 1000 }, log: { rare: Math.LN2 } }, undefined, lr);
  assert.ok(close(r2.finish, hF) && r2.shares.A === 0 && r2.shares.F === 1, JSON.stringify(r2.shares));
});

test('presolve: rows that are multiples of one another are one row, the largest need of them', () => {
  // the pet (x XP / 1e7) and the tool (x XP / 1e6) follow x's XP row: tool needs 693,147 XP, more than x's 500,000
  const tracks = { A: tr({ x: 700 }, 3), B: tr({ x: 400, y: 100 }, 1) };
  const lr = { A: { pet: 700 / 1e7, tool: 700 / 1e6 }, B: { pet: 400 / 1e7, tool: 400 / 1e6 } };
  const need = { xp: { x: 500000, y: 1000 }, luck: 0, log: { pet: Math.LN2 * 0.05, tool: Math.LN2 } };
  const before = allocateStats.presolved;
  const r = allocate(tracks, need, undefined, lr);
  assert.equal(allocateStats.presolved - before, 3, 'pet and tool merged into x; y is B\'s bound');
  same(r, oracle(tracks, need, undefined, lr), 'merged rows');
  // y: only B, 10 h, giving 4,000 x; the rest of the tool's 693,147 XP on A
  assert.ok(close(r.finish, 10 + (Math.LN2 * 1e6 - 4000) / 700), String(r.finish));
});

// Random programmes with the shapes the simulator makes: tracks paying XP in a few skills, pets and tools that follow
// a skill's XP, rares only one track drops (some shared by two), production columns with pools and rows, material
// pools with stock, needs already met.
function instance(R) {
  const skills = ['a', 'b', 'c', 'd', 'e'].slice(0, 2 + Math.floor(R() * 4));
  const nt = 2 + Math.floor(R() * 8), tracks = {}, lr = {}, need = { xp: {}, log: {}, luck: R() < 0.5 ? Math.round(R() * 3000) : 0, gold: R() < 0.2 ? Math.round(R() * 1e4) : 0 };
  for (let t = 0; t < nt; t++) {
    const xp = {};
    for (const s of skills) if (R() < 0.35) xp[s] = Math.round(1 + R() * 900);
    tracks['t' + t] = R() < 0.05 ? { known: false, missing: 'x' } : tr(xp, R() < 0.5 ? Math.round(R() * 40) : 0, R() < 0.25 ? Math.round(R() * 500) : 0);
  }
  const ids = Object.keys(tracks).filter(id => tracks[id].known);
  for (const s of skills) if (R() < 0.8) need.xp[s] = Math.round(R() * 2e5) - 2e4;
  const row = (id, key, v) => { (lr[id] || (lr[id] = {}))[key] = v; };
  // pets and tools: a skill's XP ÷ a constant on every track that pays it
  for (const s of skills) for (const [name, div] of [['pet', 1e7], ['shiny', 5e7], ['tool', 1e6]]) if (R() < 0.6) {
    for (const id of ids) if (tracks[id].xp[s] > 0) row(id, name + ':' + s, tracks[id].xp[s] / div);
    need.log[name + ':' + s] = R() < 0.2 ? -0.1 : Math.LN2 * R();
  }
  // rares: a monster's several rares on one track (multiples of one another), now and then on a second track too
  for (let q = 0; q < 1 + Math.floor(R() * 5); q++) {
    const id = ids[Math.floor(R() * ids.length)], other = R() < 0.3 ? ids[Math.floor(R() * ids.length)] : null;
    const kills = 20 + R() * 200, kills2 = 20 + R() * 200;
    for (let d = 0; d < 1 + Math.floor(R() * 4); d++) {
      const oneIn = 50 * (1 + Math.floor(R() * 40)), key = 'rare:' + q + ':' + d;
      if (id) row(id, key, kills / oneIn);
      if (other && other !== id) row(other, key, kills2 / oneIn);
      need.log[key] = R() < 0.15 ? 0 : Math.LN2 - R() * 0.5;
    }
  }
  if (!ids.length) return { tracks, need, lr, aux: undefined };
  // production columns, their pools and rows; material pools with stock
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
// the same programme a little later: every rate a touch higher (as a log entry moves the collector share), needs lower
function later(R, I) {
  const f = 1 + R() * 1e-3, tracks = {}, lr = {};
  for (const id in I.tracks) { const t = I.tracks[id]; tracks[id] = t.known ? tr(Object.fromEntries(Object.entries(t.xp).map(([s, v]) => [s, v * f])), t.luckXp * f, t.gold * f) : t; }
  for (const id in I.lr) lr[id] = Object.fromEntries(Object.entries(I.lr[id]).map(([k, v]) => [k, v * f]));
  const need = { xp: Object.fromEntries(Object.entries(I.need.xp).map(([s, v]) => [s, v * (0.5 + R() * 0.5)])), luck: I.need.luck * R(), gold: I.need.gold,
    log: Object.fromEntries(Object.entries(I.need.log).map(([k, v]) => [k, R() < 0.2 ? 0 : v * (0.6 + 0.4 * R())])) };
  return { tracks, need, lr, aux: I.aux };
}

test('presolve: 1,500 random programmes give the parent solver\'s split, finish and production', () => {
  const R = rng(20261207);
  let solved = 0, infeasible = 0, errors = 0;
  const before = allocateStats.presolved;
  for (let iter = 0; iter < 1500; iter++) {
    const I = instance(R);
    const want = oracle(I.tracks, I.need, undefined, I.lr, I.aux), got = allocate(I.tracks, I.need, undefined, I.lr, I.aux);
    same(got, want, 'iter ' + iter);
    same(allocate(I.tracks, I.need, undefined, I.lr, I.aux, { noPresolve: true }), want, 'iter ' + iter + ' (no presolve)');
    if (want.error) errors++; else if (want.infeasible) infeasible++; else if (want.finish > 0) solved++;
  }
  assert.ok(solved > 700 && infeasible > 20, solved + ' solved, ' + infeasible + ' infeasible, ' + errors + ' errors');
  assert.ok(allocateStats.presolved - before > 5000, 'rows presolved: ' + (allocateStats.presolved - before));
});

test('hinted start: a programme whose rates all moved a little is solved from the last optimum\'s columns, to the same split', () => {
  const R = rng(99);
  let hinted = 0, checked = 0;
  for (let iter = 0; iter < 600; iter++) {
    const I = instance(R);
    const first = allocate(I.tracks, I.need, undefined, I.lr, I.aux);
    const J = later(R, I);
    const want = oracle(J.tracks, J.need, undefined, J.lr, J.aux);
    const cold = allocate(J.tracks, J.need, undefined, J.lr, J.aux);
    const h0 = allocateStats.hinted;
    const warm = allocate(J.tracks, J.need, first.basis, J.lr, J.aux);
    same(cold, want, 'iter ' + iter + ' cold');
    same(warm, want, 'iter ' + iter + ' hinted');
    if (allocateStats.hinted > h0) hinted++;
    if (want.finish > 0) checked++;
    // and the basis it leaves is good for an unchanged programme (the ordinary warm start)
    if (warm.basis) same(allocate(J.tracks, J.need, warm.basis, J.lr, J.aux), want, 'iter ' + iter + ' warm again');
  }
  // (the hints are for speed only and are measured on whole runs, not here: on the stand-in they save one pivot in ten)
  assert.ok(checked > 250 && hinted > 150, checked + ' checked, ' + hinted + ' hinted');
});

// The presolve's structure is kept on the warm basis and reused while the coefficients are the same (the warm path:
// the needs and the stock move, the rates don't). Chains of warm calls, each against the oracle's cold answer: the
// needs move (some cross 0, some come back), the stock moves, and now and then one coefficient does (a rate, a log
// rate, a pool's or a row's entry, a column's), which must not be answered from the kept structure.
test('kept structure: chains of warm calls with moving needs, stock and single coefficients give the parent solver\'s answers', () => {
  const R = rng(4711), clone = o => JSON.parse(JSON.stringify(o));
  let calls = 0, reused = 0, moved = 0;
  for (let iter = 0; iter < 250; iter++) {
    let I = instance(R), basis;
    for (let step = 0; step < 12; step++) {
      const J = { tracks: I.tracks, lr: I.lr, need: clone(I.need), aux: I.aux && clone(I.aux) };
      for (const s in J.need.xp) J.need.xp[s] = R() < 0.1 ? -5 : Math.abs(J.need.xp[s]) * (0.7 + 0.5 * R()) + (R() < 0.1 ? 500 : 0);
      for (const k in J.need.log) J.need.log[k] = R() < 0.1 ? 0 : (J.need.log[k] > 0 ? J.need.log[k] : 0.3) * (0.7 + 0.5 * R());
      J.need.luck *= 0.9 + 0.2 * R();
      if (J.aux && J.aux.stock) for (const p in J.aux.stock) J.aux.stock[p] = Math.round(J.aux.stock[p] * (0.5 + R()));
      let structural = false;
      if (R() < 0.25) {
        structural = true;
        const ids = Object.keys(J.tracks).filter(id => J.tracks[id].known), id = ids[Math.floor(R() * ids.length)], u = R();
        const bump = (o, k) => { if (o && k !== undefined && typeof o[k] === 'number' && o[k]) { o[k] *= 1.03; return true; } return false; };
        const pick = o => { const ks = Object.keys(o || {}); return ks[Math.floor(R() * ks.length)]; };
        if (u < 0.3 && id) { J.tracks = clone(J.tracks); structural = bump(J.tracks[id].xp, pick(J.tracks[id].xp)) || bump(J.tracks[id], 'luckXp'); }
        else if (u < 0.5 && id && J.lr[id]) { J.lr = clone(J.lr); structural = bump(J.lr[id], pick(J.lr[id])); }
        else if (u < 0.7 && J.aux && J.aux.pools) { const p = pick(J.aux.pools); structural = bump(J.aux.pools[p], pick(J.aux.pools[p])); }
        else if (u < 0.85 && J.aux && J.aux.cols) { const j = pick(J.aux.cols); structural = bump(J.aux.cols[j].log, pick(J.aux.cols[j].log)) || bump(J.aux.cols[j].uses, pick(J.aux.cols[j].uses)); }
        else if (J.aux && J.aux.rows && J.aux.rows.q) structural = bump(J.aux.rows.q.cols, 'c1') || bump(J.aux.rows.q.tracks, pick(J.aux.rows.q.tracks));
        else structural = false;
      }
      const want = oracle(J.tracks, J.need, undefined, J.lr, J.aux);
      const cold0 = allocateStats.cold;
      const got = allocate(J.tracks, J.need, basis, J.lr, J.aux);
      same(got, want, 'iter ' + iter + ' step ' + step + (structural ? ' (a coefficient moved)' : ''));
      calls++;
      if (basis && got.basis === basis && allocateStats.cold === cold0) reused++;
      if (structural) moved++;
      if (got.basis) basis = got.basis;
      I = J;
    }
  }
  assert.ok(calls === 3000 && reused > 800 && moved > 300, calls + ' calls, ' + reused + ' on the kept basis, ' + moved + ' with a coefficient moved');
});

// Every programme of whole simulations, solved by both: the solver under test drives the run, the oracle answers the
// same call (cold: it can't take the other's basis).
function runBoth(name, m, p, ctx, maxSteps) {
  let calls = 0;
  const both = (tracks, need, warm, lr, aux) => {
    const got = allocate(tracks, need, warm, lr, aux);
    same(got, oracle(tracks, need, undefined, lr, aux), name + ', solve ' + (++calls));
    return got;
  };
  const r = simulate(m, p, {}, ctx, { allocate: both, maxSteps, replanAlways: true });
  assert.ok(calls > 100, name + ': ' + calls + ' solves');
  return { calls, steps: r.steps };
}
test('presolve: every split of the realistic fixture (chest items, trips) is the parent solver\'s', slow, t => {
  const A = realisticAccount({ extraItems: standInAccount({ monsters: 1 }).m.items });
  const X99 = A.xpTable.xpForLevel[99];
  const ctx = { ...A.ctx, goals: { ...Object.fromEntries(SK.map(s => [s, X99])), luck: X99 }, log: true, scrollTrip: { px: 1000 } };
  const r = runBoth('realistic', A.m, A.p, ctx);
  t.diagnostic(r.calls + ' solves in ' + r.steps + ' steps');
});
test('presolve: every split of the stand-in\'s first 500 steps (74 monsters, 819 rares) is the parent solver\'s', slow, t => {
  const A = standInAccount({ loadouts: 2 });
  const r = runBoth('stand-in', A.m, A.p, { ...A.ctx }, 500);
  t.diagnostic(r.calls + ' solves in ' + r.steps + ' steps');
});

test('presolve: rows whose spans differ are never merged, past 1,024 columns too (review S1, Important 1)', () => {
  // 1,030 tracks. a: tracks 0, 1, 5, 6-1027 and 1029 (span 0-1029, 1,026 nonzeros); b: tracks 1 and 5 only (span 1-5,
  // 2 nonzeros). The old bucket key first*1048576 + last*1024 + (nnz & 1023) is 1,053,698 for both, and over b's span
  // the two rows have the same scaled coefficients, so b was merged into a: all time on t0000, which pays no b.
  const tracks = {}, id = i => 't' + String(i).padStart(4, '0');
  for (let i = 0; i < 1030; i++) {
    const xp = {};
    if (i === 0 || i === 1) xp.a = 100;
    else if (i === 5) xp.a = 50;
    else if ((i >= 6 && i <= 1027) || i === 1029) xp.a = 1;
    if (i === 1) xp.b = 100;
    if (i === 5) xp.b = 50;
    tracks[id(i)] = tr(xp);
  }
  const need = { xp: { a: 1000, b: 5000 } };
  const r = allocate(tracks, need);
  same(r, oracle(tracks, need), '1,030 tracks');
  same(r, allocate(tracks, need, undefined, undefined, undefined, { noPresolve: true }), '1,030 tracks, no presolve');
  assert.ok(close(r.finish, 50) && close(r.shares.t0001, 1), JSON.stringify({ finish: r.finish, t0000: r.shares.t0000, t0001: r.shares.t0001 }));
});
