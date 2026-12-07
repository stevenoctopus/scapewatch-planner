// Expected exposure to chance log entries (Task AR, Ruling AR: chance entries are priced by their expected time, the
// mean, not their median). Exposure is counted in each source's own units (kills of one monster, XP of one skill,
// chests of one tier, tasks of one tier…); an entry with chance p per unit arrives after an Exp(p) exposure (the
// rolls are Poisson: P(arrived by λ) = 1 − e^{−pλ}, as simulate.js has always counted it).
//
// The exact forms:
//  - one entry: E = 1/p;
//  - N hits of one rate (a count need; a missing-only group, where a hit gives an item you lack, so every hit is a
//    new item): N/p (expectedCount, expectedGroup). The classic coupon collector (a hit gives any item of the set,
//    owned or not) is not the game's rule for any group the model prices (Fortress bands, almanac lines, D-tools);
//  - a staged family (the next stage opens when the last lands): the sum of the stages' expectations, exact because
//    the stages are sequential (expectedStaged);
//  - entries rolled in parallel on one exposure (a monster's rares, a skill's pet, shiny pet and lucky tools): the
//    k-th arrival is expected at E[T_(k)] = ∫₀^∞ P(fewer than k have arrived by λ) dλ, and the whole set at
//    E_max = E[T_(n)] = ∫₀^∞ (1 − Π_i (1 − e^{−p_i λ})) dλ (expectedOrderStats, expectedMax);
//  - the same next to a goal on that exposure (an XP goal G on the skill whose XP rolls them): the exposure that
//    finishes both is max(G, T_(n)), expected at G + ∫_G^∞ (1 − Π_i (1 − e^{−p_i λ})) dλ (expectedMaxWithGoal; one
//    entry: G + e^{−pG}/p).
//
// The integrals are computed by Gauss-Legendre quadrature with a proven truncation bound (arrivalIntegrals):
//  - the range is cut at L past the start, L = ln(n Σp / (p_min · 1e-15)) / p_min. P(fewer than k arrived by λ) ≤
//    Σ_i e^{−p_i λ} ≤ n e^{−p_min λ}, so the part left out is at most n e^{−p_min L} / p_min = 1e-15 / Σp, that is
//    1e-15 of the smallest value there is (E[T_(1)] = 1/Σp);
//  - [start, start + L] is split into panels [0, a₀] and then doubling ones ([a, 2a], a₀ = 1/Σp), each integrated with
//    N nodes. The integrand is entire in λ. For f analytic and bounded by M inside the Bernstein ellipse E_ρ of a
//    panel of half-width h, N-point Gauss quadrature errs by at most (64/15) M ρ^{−2N} / (1 − ρ^{−2}) · h (Trefethen,
//    Approximation Theory and Approximation Practice, Thm 19.3). With ρ = 2 + √3 the ellipse reaches 2h either side of
//    the panel's centre, so Re λ ≥ x_L = centre − 2h on it, and there |e^{−p_i λ}| ≤ w_i = e^{−p_i x_L} and
//    |P(fewer than k)| ≤ Σ_S Π_{i∈S} (1 + w_i) Π_{i∉S} w_i = Π_i (1 + 2 w_i) = M;
//  - N is the first of 40, 64, 96, 128, 192, 256 whose summed bound is under 1e-13 / Σp (or 256).
// `err` is that proven bound (truncation + quadrature, absolute, the same for every k). Round-off is on top of it and
// is not proven: every term summed is positive (no cancellation), so it is a few ulps per panel, ~1e-14 relative; the
// tests check the values against closed forms in exact rational arithmetic to 1e-12.

const glMemo = new Map();
/** The n-point Gauss-Legendre rule on [−1, 1]: { x, w } (Newton on P_n from the Chebyshev guess, to the last bit). */
export function gaussLegendre(n) {
  let r = glMemo.get(n);
  if (r) return r;
  const x = new Float64Array(n), w = new Float64Array(n);
  for (let i = 0; i < (n + 1) >> 1; i++) {
    let z = Math.cos(Math.PI * (i + 0.75) / (n + 0.5)), dp = 1;
    for (let it = 0; it < 100; it++) {
      let p0 = 1, p1 = z;
      for (let k = 2; k <= n; k++) { const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p2; }
      dp = n * (z * p1 - p0) / (z * z - 1);
      const dz = p1 / dp;
      z -= dz;
      if (Math.abs(dz) <= 1e-16 * Math.abs(z)) {
        // the derivative at the converged node
        p0 = 1; p1 = z;
        for (let k = 2; k <= n; k++) { const p2 = ((2 * k - 1) * z * p1 - (k - 1) * p0) / k; p0 = p1; p1 = p2; }
        dp = n * (z * p1 - p0) / (z * z - 1);
        break;
      }
    }
    x[i] = -z; x[n - 1 - i] = z;
    w[i] = w[n - 1 - i] = 2 / ((1 - z * z) * dp * dp);
  }
  if (n % 2) x[n >> 1] = 0;
  glMemo.set(n, r = { x, w });
  return r;
}

const RHO = 2 + Math.sqrt(3);
const NODES = [40, 64, 96, 128, 192, 256];
const GL_CONST = 64 / 15 / (1 - 1 / (RHO * RHO));

/**
 * v[k − 1] = ∫_from^∞ P(fewer than k of the entries have arrived by exposure λ) dλ for k = 1..n (opts.last: only
 * k = n, v = [that]), for independent entries with chances `ps` per unit of exposure (each > 0). { v, err, nodes }:
 * err is the proven absolute bound on the truncation and quadrature error of every v[k] (the header), nodes the N
 * used. from = 0 gives the expected order statistics.
 */
export function arrivalIntegrals(ps, from = 0, opts = {}) {
  const n = ps.length;
  if (!n) return { v: [], err: 0, nodes: 0 };
  let sum = 0, pmin = Infinity;
  for (const p of ps) {
    if (!(p > 0) || p === Infinity) throw new Error('arrivalIntegrals: every chance must be positive and finite');
    sum += p; if (p < pmin) pmin = p;
  }
  from = from > 0 ? from : 0;
  const L = Math.log(n * sum / (pmin * 1e-15)) / pmin, tailErr = 1e-15 / sum, a0 = 1 / sum;
  // the panels, and the bound's M on each
  const panels = [];
  for (let a = 0, b = Math.min(a0, L); a < L; a = b, b = Math.min(2 * b, L)) {
    const h = (b - a) / 2, xL = from + (a + b) / 2 - 2 * h;
    let logM = 0;
    for (const p of ps) logM += Math.log1p(2 * Math.exp(-p * xL));
    panels.push({ c: from + (a + b) / 2, h, logM });
  }
  const bound = N => { let e = 0; for (const q of panels) e += GL_CONST * Math.exp(q.logM - 2 * N * Math.log(RHO)) * q.h; return e; };
  let N = NODES[NODES.length - 1], quadErr = Infinity;
  for (const c of NODES) { const e = bound(c); if (e <= 1e-13 / sum || c === N) { N = c; quadErr = e; break; } }
  const { x, w } = gaussLegendre(N);
  const last = !!opts.last, v = new Float64Array(last ? 1 : n), dist = new Float64Array(n + 1);
  for (const q of panels) {
    for (let i = 0; i < N; i++) {
      const lam = q.c + q.h * x[i], wt = q.h * w[i];
      if (last) {
        // 1 − Π (1 − e^{−pλ}) without cancellation
        let s = 0;
        for (let j = 0; j < n; j++) s += Math.log(-Math.expm1(-ps[j] * lam));
        v[0] += wt * -Math.expm1(s);
        continue;
      }
      // the distribution of the number arrived (every term positive), then its running sum
      dist.fill(0); dist[0] = 1;
      for (let j = 0; j < n; j++) {
        const miss = Math.exp(-ps[j] * lam), hit = -Math.expm1(-ps[j] * lam);
        for (let k = j + 1; k > 0; k--) dist[k] = dist[k] * miss + dist[k - 1] * hit;
        dist[0] *= miss;
      }
      let below = 0;
      for (let k = 0; k < n; k++) { below += dist[k]; v[k] += wt * below; }
    }
  }
  return { v: Array.from(v), err: tailErr + quadErr, nodes: N };
}

const statMemo = new Map();
/**
 * The expected order statistics of independent entries rolled in parallel on one exposure, chances `ps` per unit:
 * { e: [E[T_(1)], …, E[T_(n)]], err } (e[0] = 1/Σp in closed form; err: arrivalIntegrals' proven bound). Memoised by
 * the chances (in the order given: the result does not depend on it, the key does).
 */
export function expectedOrderStats(ps) {
  const key = ps.join(',');
  let r = statMemo.get(key);
  if (r) return r;
  if (ps.length === 1) r = { e: [1 / ps[0]], err: 0 };
  else {
    const a = arrivalIntegrals(ps, 0);
    let sum = 0;
    for (const p of ps) sum += p;
    a.v[0] = 1 / sum;
    r = { e: a.v, err: a.err };
  }
  if (statMemo.size > 4096) statMemo.clear();
  statMemo.set(key, r);
  return r;
}
/** The expected exposure to have every entry of a set rolled in parallel: E[max] = ∫₀^∞ (1 − Π (1 − e^{−p_i λ})) dλ. */
export const expectedMax = ps => (ps.length ? (ps.length === 1 ? 1 / ps[0] : expectedOrderStats(ps).e[ps.length - 1]) : 0);

const goalMemo = new Map();
/**
 * E[max(G, T_(n))]: the expected exposure that finishes both a goal of G on the exposure and every entry of the set
 * rolled on it. { value: G + ∫_G^∞ (1 − Π (1 − e^{−p_i λ})) dλ, err } (err: the proven bound, absolute).
 */
export function expectedMaxWithGoal(ps, G) {
  G = G > 0 ? G : 0;
  if (!ps.length) return { value: G, err: 0 };
  if (ps.length === 1) return { value: G + Math.exp(-ps[0] * G) / ps[0], err: 0 };
  const key = G + '|' + ps.join(',');
  let r = goalMemo.get(key);
  if (r) return r;
  const a = arrivalIntegrals(ps, G, { last: true });
  r = { value: G + a.v[0], err: a.err };
  if (goalMemo.size > 4096) goalMemo.clear();
  goalMemo.set(key, r);
  return r;
}
/** N hits of one rate p: N/p. */
export const expectedCount = (N, p) => N / p;
/** The j-th item of a missing-only group (a hit gives an item you lack) with p hits per unit: j hits, j/p. */
export const expectedGroup = (j, p) => j / p;
/** A staged family (each stage opens when the one before lands), chances ps per unit: Σ 1/p. */
export const expectedStaged = ps => ps.reduce((a, p) => a + 1 / p, 0);
