// Task AR (Ruling AR): chance log entries are priced by expectation. The exact forms of expect.js, hand-computed, and
// checked against a seeded Monte Carlo. Every Monte Carlo check is |mean − exact| ≤ 4.5 standard errors (the sample's
// own), which a correct value fails with probability under 7e-6 (normal tail; the samples are 200,000 or more).
import test from 'node:test';
import assert from 'node:assert/strict';
import { gaussLegendre, arrivalIntegrals, expectedOrderStats, expectedMax, expectedMaxWithGoal, expectedCount, expectedStaged, expectedGroup } from '../src/core/sim/expect.js';

const near = (a, b, rel = 1e-12) => assert.ok(Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b)), a + ' vs ' + b);
// mulberry32: a seeded generator, so the Monte Carlo is the same on every run
function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const expo = (u, p) => -Math.log(1 - u()) / p;
// mean and standard error of n samples of draw()
function mc(n, draw) {
  let s = 0, s2 = 0;
  for (let i = 0; i < n; i++) { const x = draw(); s += x; s2 += x * x; }
  const mean = s / n;
  return { mean, se: Math.sqrt((s2 / n - mean * mean) / n) };
}
const within = (m, exact) => assert.ok(Math.abs(m.mean - exact) <= 4.5 * m.se, `Monte Carlo ${m.mean} ± ${m.se} vs exact ${exact}`);
// exact rationals (BigInt) for the inclusion-exclusion closed form of E[max]: Σ over non-empty S of (−1)^(|S|+1) / Σ_S p_i,
// with p_i = 1 / n_i (so 1 / Σ_S p_i = Π_S n_i / Σ_S Π_{S \ i} n_j)
const gcd = (a, b) => { a = a < 0n ? -a : a; b = b < 0n ? -b : b; while (b) [a, b] = [b, a % b]; return a; };
function exactMax(oneIns) {
  let num = 0n, den = 1n;
  const n = oneIns.length;
  for (let mask = 1; mask < 1 << n; mask++) {
    const S = []; for (let i = 0; i < n; i++) if (mask >> i & 1) S.push(BigInt(oneIns[i]));
    const prod = S.reduce((a, b) => a * b, 1n), sum = S.reduce((a, x) => a + prod / x, 0n);
    const sign = S.length % 2 ? 1n : -1n;
    num = num * sum + sign * prod * den; den *= sum;
    const g = gcd(num, den); num /= g; den /= g;
  }
  // to a double: integer part and 18 more decimal digits
  const q = num / den, r = num % den;
  return Number(q) + Number(r * 10n ** 18n / den) / 1e18;
}

test('Gauss-Legendre nodes: weights sum to 2 and integrate polynomials of degree 2n − 1 exactly', () => {
  for (const n of [4, 40, 64]) {
    const { x, w } = gaussLegendre(n);
    let s = 0, s2 = 0, sk = 0;
    for (let i = 0; i < n; i++) { s += w[i]; s2 += w[i] * x[i] * x[i]; sk += w[i] * Math.pow(x[i], 2 * n - 2); }
    near(s, 2, 1e-14); near(s2, 2 / 3, 1e-14); near(sk, 2 / (2 * n - 1), 1e-12);
  }
});

test('one entry: E = 1/p; N hits of one rate: N/p (not ln 2 / p, not the Poisson median)', () => {
  near(expectedMax([1 / 500]), 500);
  near(expectedOrderStats([0.25]).e[0], 4);
  assert.equal(expectedCount(7, 1 / 300), 2100);
  const u = rng(1);
  within(mc(200000, () => expo(u, 1 / 500)), 500);
  within(mc(200000, () => { let t = 0; for (let i = 0; i < 7; i++) t += expo(u, 1 / 300); return t; }), 2100);
});

test('two entries rolled in parallel: E[max] = 1/a + 1/b − 1/(a + b), E[min] = 1/(a + b)', () => {
  const a = 1 / 100, b = 1 / 400, r = expectedOrderStats([a, b]);
  near(r.e[0], 1 / (a + b));
  near(r.e[1], 1 / a + 1 / b - 1 / (a + b)); // 100 + 400 − 80 = 420
  near(r.e[1], 420);
  near(expectedMax([a, b]), 420);
  assert.ok(r.err <= 1e-9 * r.e[0], 'the stated bound is under 1e-9 of the smallest value');
});

test('n equal rates: the k-th arrival is (H_n − H_{n−k}) / p', () => {
  const H = n => { let s = 0; for (let i = 1; i <= n; i++) s += 1 / i; return s; };
  for (const n of [3, 10, 26, 60]) {
    const p = 1 / 128, r = expectedOrderStats(new Array(n).fill(p));
    for (let k = 1; k <= n; k++) near(r.e[k - 1], (H(n) - H(n - k)) / p, 1e-11);
    assert.ok(r.err <= 1e-9 * r.e[0], n + ' entries: bound ' + r.err);
  }
});

test('mixed rates: E[max] is the inclusion-exclusion closed form, in exact rationals', () => {
  for (const oneIns of [[2, 3, 7], [100, 100, 500, 2500], [64, 128, 128, 256, 512, 512, 1024, 4096, 16384, 65536], [5, 5, 5, 1000000], [1, 1000000]]) {
    const r = expectedOrderStats(oneIns.map(n => 1 / n)), exact = exactMax(oneIns);
    near(r.e[oneIns.length - 1], exact, 1e-12);
    near(expectedMax(oneIns.map(n => 1 / n)), exact, 1e-12);
    assert.ok(r.err <= 1e-9 * r.e[0]);
  }
  // hand-computed: one-in 2, 3, 7 -> 2 + 3 + 7 − 6/5 − 14/9 − 21/10 + 42/41
  near(expectedMax([1 / 2, 1 / 3, 1 / 7]), 12 - 6 / 5 - 14 / 9 - 21 / 10 + 42 / 41);
});

test('order statistics: they rise, sum to Σ 1/p, and match Monte Carlo', () => {
  const ps = [1 / 50, 1 / 200, 1 / 200, 1 / 1000, 1 / 5000], r = expectedOrderStats(ps);
  for (let k = 1; k < ps.length; k++) assert.ok(r.e[k] > r.e[k - 1]);
  near(r.e.reduce((a, b) => a + b, 0), 50 + 200 + 200 + 1000 + 5000, 1e-12); // Σ_k T_(k) = Σ_i T_i
  const u = rng(7), N = 200000, acc = ps.map(() => ({ s: 0, s2: 0 }));
  for (let i = 0; i < N; i++) {
    const t = ps.map(p => expo(u, p)).sort((a, b) => a - b);
    t.forEach((x, k) => { acc[k].s += x; acc[k].s2 += x * x; });
  }
  acc.forEach((a, k) => { const mean = a.s / N; within({ mean, se: Math.sqrt((a.s2 / N - mean * mean) / N) }, r.e[k]); });
});

test('a real-size family (26 rares, 8 distinct rates): bound under 1e-9, Monte Carlo agrees', () => {
  const oneIns = [64, 64, 64, 128, 128, 128, 128, 256, 256, 256, 512, 512, 512, 512, 1024, 1024, 2048, 2048, 2048, 4096, 4096, 8192, 8192, 8192, 16384, 16384];
  const ps = oneIns.map(n => 1 / n), r = expectedOrderStats(ps);
  assert.ok(r.err <= 1e-9 * r.e[0], 'bound ' + r.err + ' vs ' + r.e[0]);
  near(r.e[0], 1 / ps.reduce((a, b) => a + b, 0));
  near(r.e.reduce((a, b) => a + b, 0), oneIns.reduce((a, b) => a + b, 0), 1e-11);
  const u = rng(11);
  within(mc(200000, () => { let mx = 0; for (const p of ps) mx = Math.max(mx, expo(u, p)); return mx; }), r.e[25]);
  // the 0.5 rule charged ln 2 × the slowest one: far less
  assert.ok(r.e[25] > 2 * Math.LN2 * 16384);
});

test('arrivalIntegrals from a point: ∫_G^∞ P(fewer than k arrived)', () => {
  // one entry: e^{−pG} / p
  const p = 1 / 300, G = 450;
  near(arrivalIntegrals([p], G).v[0], Math.exp(-p * G) / p);
  // two: ∫_G^∞ (e^{−aλ} + e^{−bλ} − e^{−(a+b)λ}) dλ
  const a = 1 / 100, b = 1 / 400;
  near(arrivalIntegrals([a, b], G).v[1], Math.exp(-a * G) / a + Math.exp(-b * G) / b - Math.exp(-(a + b) * G) / (a + b));
});

test('an entry rolled by XP next to an XP goal: E[max(G, T)] = G + e^{−pG} / p', () => {
  const p = 1 / 5e7, G = 1e8; // a shiny pet against 100M XP still to go
  near(expectedMaxWithGoal([p], G).value, G + Math.exp(-2) * 5e7);
  // never below either: the goal, the plain expected maximum
  const ps = [1 / 1e7, 1 / 5e7, 1 / 1e6, 1 / 5e6], em = expectedMax(ps);
  for (const g of [0, 1e6, 3e7, 1e8, 4e8]) {
    const v = expectedMaxWithGoal(ps, g).value;
    assert.ok(v >= g && v >= em * (1 - 1e-12), g + ': ' + v);
  }
  near(expectedMaxWithGoal(ps, 0).value, em);
  // closed form for two: G + Σ e^{−p_i G}/p_i − e^{−(a+b)G}/(a+b)
  const a = 1 / 1e7, b = 1 / 5e7, g = 2e7;
  near(expectedMaxWithGoal([a, b], g).value, g + Math.exp(-a * g) / a + Math.exp(-b * g) / b - Math.exp(-(a + b) * g) / (a + b));
  const u = rng(3);
  within(mc(300000, () => Math.max(g, expo(u, a), expo(u, b))), expectedMaxWithGoal([a, b], g).value);
  assert.ok(expectedMaxWithGoal(ps, 1e8).err <= 1e-9 * 1e8);
});

test('a missing-only group (a hit gives one you lack): the j-th item after j hits, j / p', () => {
  assert.equal(expectedGroup(3, 1 / 2000), 6000);
  // the game's rule, simulated: hits arrive at rate p, each gives one of the items still missing
  const u = rng(5), p = 1 / 2000;
  within(mc(200000, () => { let t = 0, missing = 3; while (missing > 0) { t += expo(u, p); missing--; } return t; }), 6000);
  // against the classic coupon collector (a hit gives any of the 3, owned or not), which the game's rule is not: 3 (1 + 1/2 + 1/3) / p
  assert.ok(expectedGroup(3, p) < 3 * (1 + 1 / 2 + 1 / 3) / p);
});

test('a staged family (the next stage opens when the last lands): the sum of the stages', () => {
  assert.equal(expectedStaged([1 / 100, 1 / 500, 1 / 1000]), 1600);
  const u = rng(9);
  within(mc(200000, () => expo(u, 1 / 100) + expo(u, 1 / 500) + expo(u, 1 / 1000)), 1600);
});

// --- what the row time is a bound of (review AR, I1 and I4; simulate.js "Two finishes") ---
import { allocate } from '../src/core/sim/allocate.js';

test('the row time is below the optimum when a chance entry shares its hours with a certain goal (not attained: claim b)', () => {
  // One fight track pays Slay XP at x an hour toward a goal G and rolls a rare at r an hour. No two chance
  // requirements share hours. The split's LP gives max(G/x, 1/r); every policy has to stay on the track until both
  // are done, so the optimum is E[max(G/x, τ)] = G/x + e^{−rG/x}/r, strictly more.
  const row = (x, r, G) => allocate({ f: { known: true, hours: 1, xp: { slay: x }, luckXp: 0, gold: 0, drops: [] } }, { xp: { slay: G }, luck: 0, gold: 0, log: { rare: 1 } }, undefined, { f: { rare: r } }).finish;
  for (const [x, r, G] of [[1000, 1 / 50, 20000], [1000, 1 / 50, 50000], [1000, 1 / 50, 200000], [250, 1 / 7, 100]]) {
    const lp = row(x, r, G), exact = G / x + Math.exp(-r * G / x) / r;
    near(lp, Math.max(G / x, 1 / r), 1e-9);
    // the same number from the module's own form, with the goal in the rare's exposure units (hours × r)
    near(expectedMaxWithGoal([1], r * G / x).value / r, exact, 1e-12);
    assert.ok(lp < exact, lp + ' < ' + exact);
    // the gap is e^{−rG/x}/r when the goal is the longer of the two, G/x − 1/r + e^{−rG/x}/r otherwise: never zero
    near(exact - lp, G / x >= 1 / r ? Math.exp(-r * G / x) / r : G / x - 1 / r + Math.exp(-r * G / x) / r, 1e-9);
  }
  // it stays a lower bound (claim a: one LP with linear rows), and it is attained when the entry has its hours to
  // itself: a second track for the goal, the rare alone on the first
  const two = allocate({ f: { known: true, hours: 1, xp: {}, luckXp: 0, gold: 0, drops: [] }, g: { known: true, hours: 1, xp: { slay: 1000 }, luckXp: 0, gold: 0, drops: [] } }, { xp: { slay: 20000 }, luck: 0, gold: 0, log: { rare: 1 } }, undefined, { f: { rare: 1 / 50 } });
  near(two.finish, 20 + 50, 1e-9); // E[G/x + τ] = G/x + 1/r: the policy "each until it lands" costs exactly this
});

// --- the expected finish of a fixed plan (ArrivalPaths): E[max over the entries' arrival times] = ∫ (1 − Π F_i(t)) dt
// on the plan's exposure paths, continued past the plan's end at each entry's average rate over the plan.
import { ArrivalPaths } from '../src/core/sim/expect.js';

test('ArrivalPaths: one entry at a constant rate is expected at 1/r, whatever the plan length', () => {
  for (const T of [1, 10, 250]) {
    const P = new ArrivalPaths(), i = P.source('a'), r = 1 / 10;
    P.add(i, r * T); P.close(0, T);
    const e = P.expected({ singles: [i], T });
    near(e.hours, 10, 1e-10);
    near(e.pAllByEnd, 1 - Math.exp(-r * T), 1e-12);
    assert.ok(e.err <= 1e-9 * e.hours, 'estimate ' + e.err);
  }
});

test('ArrivalPaths: n entries each at Λ = 1 when the plan ends at T: T × H_n (the maximum of n exponentials of mean T)', () => {
  const P = new ArrivalPaths(), T = 40, ids = ['a', 'b', 'c', 'd', 'e'].map(k => P.source(k));
  // rolled in different stretches of the plan: a and b all along, c in the first half, d and e in the second
  P.add(ids[0], 0.5); P.add(ids[1], 0.5); P.add(ids[2], 1); P.close(0, 20);
  P.add(ids[0], 0.5); P.add(ids[1], 0.5); P.add(ids[3], 1); P.add(ids[4], 1); P.close(20, 40);
  const e = P.expected({ singles: ids, T });
  // by T: P(all) = (1 − 1/e)^5. Past T every entry runs at 1/T, so the tail is T ∫₁^∞ (1 − (1 − e^{−s})^5) ds.
  near(e.pAllByEnd, Math.pow(1 - Math.exp(-1), 5), 1e-12);
  const q = Math.exp(-1);
  let tail = 0; // ∫₁^∞ Σ_k (−1)^(k+1) C(5,k) e^{−ks} ds
  [5, 10, 10, 5, 1].forEach((c, k) => { tail += (k % 2 ? -1 : 1) * c * Math.pow(q, k + 1) / (k + 1); });
  near(e.tail, T * tail, 1e-10);
  // the body by hand: ∫₀^20 1 dt (d and e not rolled yet) + ∫_20^40 (1 − (1 − e^{−t/40})² (1 − e^{−1}) (1 − e^{−(t−20)/20})²) dt
  const { x, w } = gaussLegendre(40);
  let body = 20;
  for (let j = 0; j < 40; j++) { const t = 30 + 10 * x[j]; body += 10 * w[j] * (1 - Math.pow(1 - Math.exp(-t / 40), 2) * (1 - q) * Math.pow(1 - Math.exp(-(t - 20) / 20), 2)); }
  near(e.body, body, 1e-10);
  near(e.hours, e.body + e.tail, 1e-14);
  assert.ok(e.hours > T && e.err <= 1e-9 * e.hours);
  // all five at constant rates over the whole plan: exactly T × H_5
  const Q = new ArrivalPaths(), js = [0, 1, 2, 3, 4].map(k => Q.source('k' + k));
  for (const j of js) Q.add(j, 1);
  Q.close(0, T);
  near(Q.expected({ singles: js, T }).hours, T * (1 + 1 / 2 + 1 / 3 + 1 / 4 + 1 / 5), 1e-10);
});

test('ArrivalPaths: a group needing N hits at a constant rate is expected at N/r; a jump (an XP lump) counts at its time', () => {
  const P = new ArrivalPaths(), g = P.source('group:x');
  P.add(g, 3); P.close(0, 60);
  near(P.expected({ groups: [[g, 3]], T: 60 }).hours, 60, 1e-10); // Gamma(3, 1/20): mean 60
  // one entry: Λ = 0.2 t on [0, 5], a lump of 1 at t = 5, then 0.2 t again to T = 10 (Λ(T) = 3, 0.3 per hour after)
  const Q = new ArrivalPaths(), i = Q.source('a');
  Q.add(i, 1); Q.close(0, 5);
  Q.add(i, 1); Q.close(5, 5);
  Q.add(i, 1); Q.close(5, 10);
  const want = (1 - Math.exp(-1)) / 0.2 + Math.exp(-2) * (1 - Math.exp(-1)) / 0.2 + Math.exp(-3) / 0.3;
  near(Q.expected({ singles: [i], T: 10 }).hours, want, 1e-10);
});

test('ArrivalPaths: a staged family is the sum of its stages; nothing counts before the last certain requirement', () => {
  // two stages at constant chances per hour 1/4 and 1/12 (the second as if open all along): mean 4 + 12
  const P = new ArrivalPaths(), c = P.chain(['s1', 's2']), s1 = P.source('s1'), s2 = P.source('s2');
  P.add(s1, 16 / 4); P.add(s2, 16 / 12); P.close(0, 16);
  const e = P.expected({ chains: [c], T: 16 });
  near(e.hours, 16, 1e-9);
  // P(both by 16) for rates a = 1/4, b = 1/12: 1 − (b e^{−aT} − a e^{−bT}) / (b − a)
  near(e.pAllByEnd, 1 - (Math.exp(-4) / 12 - Math.exp(-16 / 12) / 4) / (1 / 12 - 1 / 4), 1e-10);
  // one entry at 1/10 per hour next to a goal met at 25 h for certain: E[max(25, X)] = 25 + 10 e^{−2.5}
  const Q = new ArrivalPaths(), i = Q.source('a');
  Q.add(i, 3); Q.close(0, 30);
  near(Q.expected({ singles: [i], T: 30, tDet: 25 }).hours, 25 + 10 * Math.exp(-2.5), 1e-10);
  // nothing to wait for: the plan's end
  assert.equal(new ArrivalPaths().expected({ T: 12, tDet: 12 }).hours, 12);
  // an entry the plan never rolled: no finite expectation
  const Z = new ArrivalPaths(), z = Z.source('z');
  assert.equal(Z.expected({ singles: [z], T: 5 }).hours, Infinity);
});

test('ArrivalPaths against Monte Carlo: piecewise rates, a group, a staged family and a certain requirement together', () => {
  // the plan: [0, 10] and [10, 30]; rates per hour by stretch
  const R = { a: [0.30, 0.02], b: [0, 0.10], g: [0.25, 0.05], s1: [0.2, 0.05], s2: [0, 0.15] }, T = 30, tDet = 12;
  const P = new ArrivalPaths(), c = P.chain(['s1', 's2']);
  const id = Object.fromEntries(Object.keys(R).map(k => [k, P.source(k)]));
  for (const k in R) P.add(id[k], R[k][0] * 10);
  P.close(0, 10);
  for (const k in R) P.add(id[k], R[k][1] * 20);
  P.close(10, 30);
  const e = P.expected({ singles: [id.a, id.b], groups: [[id.g, 2]], chains: [c], T, tDet });
  assert.ok(e.err <= 1e-9 * e.hours);
  // the same process, sampled: cumulative intensity Λ_k(t), linear past T at Λ_k(T)/T; an arrival is the time Λ_k reaches
  // an Exp(1) draw (from `from` on, for a stage that opens when the one before lands)
  const cum = k => t => (t <= 10 ? R[k][0] * t : t <= 30 ? R[k][0] * 10 + R[k][1] * (t - 10) : (R[k][0] * 10 + R[k][1] * 20) * t / 30);
  const inv = (k, target) => { // the t at which Λ_k(t) = target
    const L = cum(k), l10 = L(10), l30 = L(30);
    if (target <= l10 && R[k][0] > 0) return target / R[k][0];
    if (target <= l30) return 10 + (target - l10) / R[k][1];
    return target * 30 / l30;
  };
  const u = rng(21), draw = () => -Math.log(1 - u());
  const m = mc(400000, () => {
    const ta = inv('a', draw()), tb = inv('b', draw()), tg = inv('g', draw() + draw());
    const t1 = inv('s1', draw()), t2 = inv('s2', cum('s2')(t1) + draw());
    return Math.max(tDet, ta, tb, tg, t2);
  });
  within(m, e.hours);
});

test('ArrivalPaths: a family on one source (sets) is the expected maximum on its exposure path', () => {
  // exposure 3 units an hour for 50 h; two entries with chances a and b per unit: E[max] = (1/a + 1/b − 1/(a + b)) / 3
  const a = 1 / 40, b = 1 / 200, P = new ArrivalPaths(), i = P.source('kill:x');
  P.add(i, 150); P.close(0, 50);
  const e = P.expected({ sets: [[i, [a, b]]], T: 50 });
  near(e.hours, (1 / a + 1 / b - 1 / (a + b)) / 3, 1e-10);
  near(e.pAllByEnd, (1 - Math.exp(-150 * a)) * (1 - Math.exp(-150 * b)), 1e-12);
  // the same family as the code's own E[max]
  near(e.hours, expectedMax([a, b]) / 3, 1e-10);
});

test('ArrivalPaths: the proven bracket holds the exact value, and is narrow', () => {
  // five entries at Λ = 1 by T = 40: T × H_5
  const Q = new ArrivalPaths(), js = [0, 1, 2, 3, 4].map(k => Q.source('k' + k)), T = 40, exact = T * (1 + 1 / 2 + 1 / 3 + 1 / 4 + 1 / 5);
  for (const j of js) Q.add(j, 1);
  Q.close(0, T);
  for (const sub of [8, 32, 256]) {
    const e = Q.expected({ singles: js, T, sub });
    assert.ok(e.lo <= exact && exact <= e.hi, `sub ${sub}: ${e.lo} ≤ ${exact} ≤ ${e.hi}`);
    assert.ok(e.lo <= e.hours && e.hours <= e.hi);
    assert.ok(e.hi - e.lo <= 3 * T / sub, 'width ' + (e.hi - e.lo)); // a falling integrand: at most (panel / sub) × its fall
  }
  // a group, a staged family and a certain requirement
  const P = new ArrivalPaths(), c = P.chain(['s1', 's2']), s1 = P.source('s1'), s2 = P.source('s2'), g = P.source('g');
  P.add(s1, 4); P.add(s2, 16 / 12); P.add(g, 2); P.close(0, 16);
  const one = P.expected({ chains: [c], T: 16 });
  assert.ok(one.lo <= 16 && 16 <= one.hi && one.hi - one.lo < 0.5, `${one.lo} ≤ 16 ≤ ${one.hi}`);
  const all = P.expected({ chains: [c], groups: [[g, 2]], T: 16, tDet: 9 });
  assert.ok(all.lo <= all.hours && all.hours <= all.hi && all.hours > one.hours);
});

test('ArrivalPaths: exposure marked once does not come again past the plan\'s end', () => {
  // a lump of Λ = 1 at t = 0 that does not recur, then 0.1 an hour to T = 10: past T the entry goes on at 0.1 an hour
  const P = new ArrivalPaths(), i = P.source('a');
  P.add(i, 1, true); P.close(0, 0);
  P.add(i, 1); P.close(0, 10);
  const e = P.expected({ singles: [i], T: 10 });
  near(e.hours, 10 * Math.exp(-1), 1e-10); // ∫₀^∞ e^{−1 − 0.1 t} dt
  assert.ok(e.lo <= 10 * Math.exp(-1) && 10 * Math.exp(-1) <= e.hi);
  // counted as recurring, the tail would run at 0.2 an hour
  const Q = new ArrivalPaths(), j = Q.source('a');
  Q.add(j, 1); Q.close(0, 0);
  Q.add(j, 1); Q.close(0, 10);
  near(Q.expected({ singles: [j], T: 10 }).hours, Math.exp(-1) * (1 - Math.exp(-1)) / 0.1 + Math.exp(-2) / 0.2, 1e-10);
  // an entry only a lump that does not recur rolled: no finite expectation
  const Z = new ArrivalPaths(), z = Z.source('z');
  Z.add(z, 1, true); Z.close(0, 0);
  assert.equal(Z.expected({ singles: [z], T: 5 }).hours, Infinity);
});
