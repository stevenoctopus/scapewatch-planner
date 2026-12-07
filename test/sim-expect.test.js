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
