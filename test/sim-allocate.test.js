import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate } from '../src/core/sim/allocate.js';

const tr = (xpMap, luckXp = 0, gold = 0) => ({ known: true, hours: 1, xp: xpMap, luckXp, gold, drops: [] });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);

// --- brief tests (verbatim) ---
test('independent skills: finish is the sum of hours, shares in proportion', () => {
  const r = allocate({ a: tr({ a: 10 }), b: tr({ b: 10 }) }, { xp: { a: 100, b: 300 }, luck: 0, gold: 0 });
  assert.equal(r.finish, 40); assert.equal(r.shares.a, 0.25);
});
test('luck shortfall is covered by the best luck track, even past its goal', () => {
  const r = allocate({ a: tr({ a: 10 }, 1), b: tr({ b: 10 }, 3) }, { xp: { a: 0, b: 0 }, luck: 30, gold: 0 });
  assert.equal(r.finish, 10); assert.equal(r.shares.b, 1);
});
test('unknown tracks are ignored', () => {
  const r = allocate({ a: tr({ a: 10 }), f: { known: false, missing: 'x' } }, { xp: { a: 10 }, luck: 0, gold: 0 });
  assert.equal(r.finish, 1);
});

// --- multi-skill tracks (the problem is a real LP) ---
test('a track feeding two skills beats two single-skill tracks', () => {
  // combat alone: 100/15 h covers both; the singles would need 5 + 5 = 10 h.
  const tracks = { combat: tr({ slay: 15, att: 15 }), s: tr({ slay: 20 }), a: tr({ att: 20 }) };
  const r = allocate(tracks, { xp: { slay: 100, att: 100 }, luck: 0, gold: 0 });
  near(r.finish, 100 / 15); near(r.shares.combat, 1); near(r.shares.s, 0); near(r.shares.a, 0);
});
test('two single-skill tracks beat a weak two-skill track', () => {
  const tracks = { combat: tr({ slay: 9, att: 9 }), s: tr({ slay: 20 }), a: tr({ att: 20 }) };
  const r = allocate(tracks, { xp: { slay: 100, att: 100 }, luck: 0, gold: 0 });
  near(r.finish, 10); near(r.shares.combat, 0); near(r.shares.s, 0.5);
});
test('mixing a two-skill track with a single-skill top-up', () => {
  // 10 h of combat gives slay 100 and att 50; 5 h more of att covers the rest: 15 h.
  const tracks = { combat: tr({ slay: 10, att: 5 }), a: tr({ att: 10 }) };
  const r = allocate(tracks, { xp: { slay: 100, att: 100 }, luck: 0, gold: 0 });
  near(r.finish, 15); near(r.shares.combat, 10 / 15); near(r.shares.a, 5 / 15);
});
test('three tracks in the optimum (x, y, luck all bind)', () => {
  // Every pair leaves one requirement short, so the optimum needs all three tracks.
  const tracks = { p: tr({ x: 10, y: 2 }, 1), q: tr({ y: 10 }, 2), r: tr({ x: 2 }, 10) };
  const need = { xp: { x: 100, y: 100 }, luck: 100, gold: 0 };
  const r = allocate(tracks, need);
  checkFeasible(tracks, need, r);
  assert.ok(Object.values(r.shares).filter(s => s > 1e-9).length === 3);
  near(r.finish, bruteForce(tracks, need));
});

// --- edge cases ---
test('a skill at or past its goal keeps its track if that track is the best Luck source', () => {
  const r = allocate({ a: tr({ a: 10 }, 5), b: tr({ b: 10 }, 1) }, { xp: { a: -50, b: 10 }, luck: 50, gold: 0 });
  // b needs 1 h on b; luck 50 at 5/h on a = 10 h, b's 1 h gives luck 1 → a needs 9.8 h. Total 10.8 h.
  near(r.finish, 10.8); assert.ok(r.shares.a > 0.9);
});
test('gold requirement uses gold per hour', () => {
  const r = allocate({ a: tr({ a: 10 }, 0, 100), g: tr({}, 0, 1000) }, { xp: { a: 10 }, luck: 0, gold: 2000 });
  // 1 h of a gives 100 gold; 1.9 h on g gives the rest: 2.9 h. (All-g would leave a short; all-a takes 20 h.)
  near(r.finish, 2.9);
});
test('nothing needed: finish 0, no shares used', () => {
  const r = allocate({ a: tr({ a: 10 }) }, { xp: { a: 0 }, luck: 0, gold: -5 });
  assert.equal(r.finish, 0); assert.equal(r.infeasible, undefined);
});
test('a requirement no known track supplies is reported infeasible', () => {
  const r = allocate({ a: tr({ a: 10 }), f: { known: false, missing: 'fortify: measure a run' } },
    { xp: { a: 10, fortify: 5 }, luck: 1, gold: 0 });
  assert.deepEqual(r, { shares: {}, finish: null, infeasible: ['fortify', 'luck'] });
});
test('missing need fields are treated as zero', () => {
  const r = allocate({ a: tr({ a: 10 }) }, { xp: { a: 20 } });
  assert.equal(r.finish, 2);
});
test('shares sum to 1 and cover only known tracks', () => {
  const r = allocate({ a: tr({ a: 10 }), b: tr({ b: 5 }), f: { known: false, missing: 'x' } }, { xp: { a: 10, b: 10 }, luck: 0, gold: 0 });
  near(Object.values(r.shares).reduce((s, v) => s + v, 0), 1);
  assert.equal('f' in r.shares, false);
});

// --- randomized check against brute-force vertex enumeration ---
function checkFeasible(tracks, need, r) {
  const reqs = reqList(need);
  for (const [k, b] of reqs) {
    let got = 0;
    for (const id in r.shares) got += r.shares[id] * r.finish * rate(tracks[id], k);
    assert.ok(got >= b * (1 - 1e-9) - 1e-9, k + ': ' + got + ' < ' + b);
  }
  for (const id in r.shares) assert.ok(r.shares[id] >= 0);
}
function reqList(need) {
  const out = [];
  for (const s in (need.xp || {})) if (need.xp[s] > 0) out.push(['xp:' + s, need.xp[s]]);
  if (need.luck > 0) out.push(['luck', need.luck]);
  if (need.gold > 0) out.push(['gold', need.gold]);
  return out;
}
function rate(t, k) {
  if (k === 'luck') return t.luckXp || 0;
  if (k === 'gold') return t.gold || 0;
  return t.xp[k.slice(3)] || 0;
}
// min Σh s.t. A h ≥ b, h ≥ 0: an optimal vertex is a basic solution of [A | −I] with m basic columns.
function bruteForce(tracks, need) {
  const reqs = reqList(need), ids = Object.keys(tracks).filter(i => tracks[i].known);
  const m = reqs.length;
  const cols = [];
  for (const id of ids) cols.push({ id, v: reqs.map(([k]) => rate(tracks[id], k)) });
  for (let i = 0; i < m; i++) cols.push({ id: null, v: reqs.map((_, j) => (i === j ? -1 : 0)) });
  let best = Infinity;
  const pick = (start, chosen) => {
    if (chosen.length === m) {
      const x = solve(chosen.map(c => c.v), reqs.map(([, b]) => b));
      if (!x || x.some(v => v < -1e-9)) return;
      let T = 0; chosen.forEach((c, i) => { if (c.id) T += x[i]; });
      best = Math.min(best, T);
      return;
    }
    for (let j = start; j < cols.length; j++) pick(j + 1, [...chosen, cols[j]]);
  };
  pick(0, []);
  return best;
}
// Solve Σ_i x_i·col_i = b (columns given), Gaussian elimination with partial pivoting; null if singular.
function solve(columns, b) {
  const m = b.length;
  const M = b.map((bi, r) => [...columns.map(c => c[r]), bi]);
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < m; r++) if (r !== c) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, r) => row[m] / row[r]);
}
function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32); }

function randomInstance(R, skills) {
  const tracks = {};
  const nt = 2 + Math.floor(R() * 5);
  for (let t = 0; t < nt; t++) {
    const xp = {};
    for (const s of skills) if (R() < 0.5) xp[s] = Math.round(R() * 1000);
    tracks['t' + t] = tr(xp, R() < 0.5 ? Math.round(R() * 100) : 0, R() < 0.3 ? Math.round(R() * 5000) : 0);
  }
  return tracks;
}
function randomNeed(R, skills) {
  const need = { xp: {}, luck: R() < 0.6 ? Math.round(R() * 1e4) : 0, gold: R() < 0.3 ? Math.round(R() * 1e5) : 0 };
  for (const s of skills) if (R() < 0.7) need.xp[s] = Math.round(R() * 1e5) - 1e4;
  return need;
}
// Warm results must match the cold one: same finish, and (being optimal) feasible.
function sameAsCold(tracks, need, cold, warm, msg) {
  if (!cold.finish) { assert.deepEqual({ ...warm, basis: undefined }, { ...cold, basis: undefined }, msg); return; }
  assert.ok(warm.finish !== null, msg + ' warm failed: ' + (warm.error || warm.infeasible));
  near(warm.finish, cold.finish, msg);
  checkFeasible(tracks, need, warm);
  near(Object.values(warm.shares).reduce((s, v) => s + v, 0), 1, msg);
}

test('random instances: matches brute-force optimum, cold and warm-started', () => {
  const R = rng(42), skills = ['x', 'y', 'z'];
  let unrelated = null, warmHits = 0;
  for (let iter = 0; iter < 300; iter++) {
    const tracks = randomInstance(R, skills);
    const need = randomNeed(R, skills);
    const r = allocate(tracks, need);
    const bf = bruteForce(tracks, need);
    if (bf === Infinity) {
      assert.equal(r.finish, null, 'iter ' + iter); assert.ok(r.infeasible.length > 0);
    } else {
      assert.ok(r.finish !== null, 'iter ' + iter + ' unexpectedly infeasible: ' + r.infeasible);
      near(r.finish, bf, 'iter ' + iter);
      checkFeasible(tracks, need, r);
    }
    // Same tracks, changed needs, warm-started from the previous instance's basis.
    const need2 = randomNeed(R, skills);
    need2.xp = Object.fromEntries(Object.keys(need.xp).map(s => [s, need.xp[s] * (0.2 + R())]));
    const cold2 = allocate(tracks, need2);
    if (r.basis) {
      const w = allocate(tracks, need2, r.basis);
      if (w.basis === r.basis) warmHits++;
      sameAsCold(tracks, need2, cold2, w, 'iter ' + iter + ' warm');
    }
    // From an unrelated basis (another instance's): must fall back cleanly.
    sameAsCold(tracks, need2, cold2, allocate(tracks, need2, unrelated), 'iter ' + iter + ' unrelated');
    // Garbage in the third argument is ignored too.
    sameAsCold(tracks, need2, cold2, allocate(tracks, need2, { T: [1] }), 'iter ' + iter + ' garbage');
    if (cold2.basis) unrelated = cold2.basis;
  }
  assert.ok(warmHits > 50, 'warm basis reused only ' + warmHits + ' times');
});
test('non-finite needs are rejected, never finish 0', () => {
  const tracks = { a: tr({ a: 10 }, 1, 1) };
  for (const need of [{ xp: { a: NaN } }, { xp: { a: Infinity } }, { xp: { a: -Infinity } }, { xp: { a: 10 }, luck: NaN },
    { xp: { a: 10 }, gold: Infinity }, { xp: { a: '5' } }]) {
    const r = allocate(tracks, need);
    assert.equal(r.finish, null, JSON.stringify(need));
    assert.deepEqual(r.shares, {});
    assert.match(r.error, /^need (a|luck|gold) is not finite$/);
  }
});
function bigInstance() {
  const R = rng(7), skills = Array.from({ length: 30 }, (_, i) => 's' + i);
  const tracks = {};
  for (let t = 0; t < 40; t++) {
    const xp = {};
    xp[skills[t % 30]] = 1e4 + R() * 1e5;
    if (t >= 30) for (let k = 0; k < 3; k++) xp[skills[Math.floor(R() * 30)]] = R() * 5e4;
    tracks['t' + t] = tr(xp, R() * 3e3, t % 7 === 0 ? R() * 1e6 : 0);
  }
  const need = { xp: Object.fromEntries(skills.map(s => [s, R() * 1e8])), luck: 4e8, gold: 1e9 };
  return { tracks, need, skills };
}
test('scale: 40 tracks × 32 requirements is feasible', () => {
  const { tracks, need } = bigInstance();
  const r = allocate(tracks, need);
  checkFeasible(tracks, need, r);
  near(Object.values(r.shares).reduce((s, v) => s + v, 0), 1);
});
test('benchmark: 3000 warm calls on 40×30 with slowly falling needs take < 300 ms', () => {
  const { tracks, need, skills } = bigInstance();
  for (let i = 0; i < 50; i++) allocate(tracks, need); // JIT warm-up
  let basis, last;
  const cur = { xp: { ...need.xp }, luck: need.luck, gold: need.gold };
  const t0 = performance.now();
  for (let i = 0; i < 3000; i++) {
    for (const s of skills) cur.xp[s] *= 0.999;
    cur.luck *= 0.999; cur.gold *= 0.9995;
    last = allocate(tracks, cur, basis);
    basis = last.basis;
  }
  const ms = performance.now() - t0;
  console.log('# benchmark: 3000 warm calls ' + ms.toFixed(1) + ' ms (' + (ms / 3).toFixed(1) + ' µs/call)');
  assert.ok(ms < 300, 'took ' + ms.toFixed(1) + ' ms');
  const cold = allocate(tracks, cur);
  near(last.finish, cold.finish);
  checkFeasible(tracks, cur, last);
});
