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

// --- The expected finish of a fixed plan (Task AR, part 3) ---
// A plan gives every chance entry a path of chance intensity over time, Λ_i(t): piecewise linear between the plan's
// events, with jumps where XP lumps land. Holding the plan fixed (the same hours on the same tracks whatever lands),
// entry i has arrived by t with probability F_i(t) = 1 − e^{−Λ_i(t)}, independently of the others given the paths
// (members of one family share the exposure, not the rolls), and the time the last one arrives is expected at
//   E[max_i τ_i] = ∫₀^∞ (1 − Π_i F_i(t)) dt.
// Units that are not single entries:
//  - a family rolled in parallel on one source (`sets`): the source's path is the family's exposure λ(t), and each
//    member with chance p per unit has F = 1 − e^{−p λ(t)};
//  - a missing-only group needing n hits: F = P(Poisson(Λ_group(t)) ≥ n);
//  - a staged family (stage k opens when stage k − 1 lands): a pure-birth chain over the stages landed, stage k's
//    chance per hour being the one it would have if open (the recorder is told every stage's Λ in every stretch):
//    F = P(every stage landed by t), carried from stretch to stretch by uniformisation (birth);
//  - requirements that are certain in the plan (XP goals, entries certain once a track has time) are met by tDet: the
//    integrand is 1 before it.
// Past the plan's end T the plan has no hours, so the paths are continued at each source's average rate over the plan,
// Λ(t) = Λ(T) + (Λ(T) − once) · (t − T) / T (the plan run again and again, time-shared; `once` is the part of Λ marked
// as not coming again): a rule of this module, stated wherever the number is reported. A source with nothing that
// comes again, or never rolled, has no finite expectation (hours: Infinity).
// Three numbers come back, and they are different things:
//  - `hours`: Gauss-Legendre per stretch (the integrand is analytic inside one) and per doubling panel of the tail,
//    until the integrand is under 1e-15, each cut so that no entry's Λ moves by more than 2 in a panel. `err` is the
//    difference between the n-point and the 2n-point rule: an ESTIMATE of the quadrature error, not a proven bound;
//  - `lo` and `hi`: a PROVEN bracket of the integral (round-off aside, which is not bounded here). The integrand only
//    falls with t (every F only rises), so on every piece the lower and the upper sum hold it between them (`sub`
//    pieces a panel). The stretches before the product is over 1e-17 count in full (`lo` takes 1e-17 of their length
//    off). The tail cut off past s is at most the sum of the units' own expected waits past s (1 − Π F ≤ Σ (1 − F)),
//    each in closed form: e^{−Λ}/rate for an entry, Σ_{k<n} P(Poisson(Λ) ≤ k)/rate for a group, Σ_j P(in stage j) ×
//    Σ_{k≥j} 1/rate_k for a staged family; `hi` adds it. The bracket's width is about (the integrand's fall) × (panel
//    / sub), far wider than `err`: it is what is proven, `hours` is the best value.

/**
 * A pure-birth chain: state k moves to k + 1 at rate r[k] (k < r.length). The distribution after time tau from pi.
 * By uniformisation, e^{Qτ} = Σ_n Poisson(n; uτ) Pⁿ with P = I + Q/u and u the largest rate (every term positive, no
 * cancellation), on a step of uτ / 2^m ≤ 1 cut after the terms under 1e-18, the step's matrix then squared m times
 * (products of non-negative numbers).
 */
export function birth(pi, r, tau) {
  const K = r.length, n = K + 1;
  let u = 0;
  for (const x of r) if (x > u) u = x;
  if (!(u * tau > 0)) return pi.slice();
  let m = 0, x = u * tau;
  while (x > 1) { x /= 2; m++; }
  // M[i][j] = P(in j after the step | in i at its start), upper triangular
  let M = [];
  for (let i = 0; i < n; i++) {
    const row = new Array(n).fill(0);
    let v = new Array(n).fill(0), w = Math.exp(-x);
    v[i] = 1;
    for (let t = 0; t < 60; t++) {
      for (let k = i; k < n; k++) row[k] += w * v[k];
      w *= x / (t + 1);
      if (w < 1e-18) break;
      const nv = new Array(n).fill(0);
      for (let k = i; k < n; k++) nv[k] = v[k] * (1 - (k < K ? r[k] / u : 0)) + (k > i ? v[k - 1] * r[k - 1] / u : 0);
      v = nv;
    }
    M.push(row);
  }
  for (; m > 0; m--) {
    const S = [];
    for (let i = 0; i < n; i++) {
      const row = new Array(n).fill(0);
      for (let k = i; k < n; k++) { const a = M[i][k]; if (a > 0) for (let j = k; j < n; j++) row[j] += a * M[k][j]; }
      S.push(row);
    }
    M = S;
  }
  const out = new Array(n).fill(0);
  for (let i = 0; i < n; i++) if (pi[i] > 0) for (let j = i; j < n; j++) out[j] += pi[i] * M[i][j];
  return out;
}
/** P(Poisson(lam) ≥ n). */
function poissonTail(n, lam) {
  if (n <= 0) return 1;
  if (!(lam > 0)) return 0;
  let term = Math.exp(-lam), below = term;
  for (let i = 1; i < n; i++) { term *= lam / i; below += term; }
  // for a small Λ the sum of the upper terms has no cancellation
  if (below > 0.9) { let up = 0, t = term * lam / n; for (let i = n; i < n + 60 && t > 0; i++) { up += t; t *= lam / (i + 1); } return up; }
  return Math.max(0, 1 - below);
}

export class ArrivalPaths {
  constructor() {
    this.index = new Map(); // source key -> index
    this.cur = []; // Λ of each source now
    this.mark = []; // the stretch that last touched each source
    this.once = []; // the part of each source's Λ that does not come again past the plan's end (add's `once`)
    this.chainOf = []; // source -> its chain, or −1
    this.chains = []; // { src: [stage sources], pi: [P(k stages landed)], hist: [{ rec, pi, rates }] }
    this.stamp = 1;
    this.open = 0; // entries of the open stretch
    this.n = 0; // entries written
    this.eIdx = new Int32Array(1024); this.eStart = new Float64Array(1024); // per entry: source, its Λ before the stretch
    this.rec = []; // closed stretches: t0, t1, first entry, entries (flat, 4 numbers each)
  }
  /** The index of the source `key` (a single entry's own key, a group's key, a stage's key). */
  source(key) {
    let i = this.index.get(key);
    if (i === undefined) { i = this.cur.length; this.index.set(key, i); this.cur.push(0); this.mark.push(0); this.once.push(0); this.chainOf.push(-1); }
    return i;
  }
  /** The key of source i. */
  keyOf(i) { for (const [k, v] of this.index) if (v === i) return k; return undefined; }
  /** A staged family over the stage keys, in order. Returns its id. Register it before its stages are rolled. */
  chain(keys) {
    const src = keys.map(k => this.source(k)), id = this.chains.length, pi = new Array(keys.length + 1).fill(0);
    pi[0] = 1;
    for (const i of src) this.chainOf[i] = id;
    this.chains.push({ src, pi, hist: [] });
    return id;
  }
  /** Source i gains d of Λ in the open stretch (once: a gain the plan would not make again, left out of the tail). */
  add(i, d, once = false) {
    if (!(d > 0)) return;
    if (once) this.once[i] += d;
    if (this.mark[i] !== this.stamp) {
      this.mark[i] = this.stamp;
      if (this.n === this.eIdx.length) {
        const a = new Int32Array(2 * this.n), b = new Float64Array(2 * this.n);
        a.set(this.eIdx); b.set(this.eStart); this.eIdx = a; this.eStart = b;
      }
      this.eIdx[this.n] = i; this.eStart[this.n] = this.cur[i]; this.n++; this.open++;
    }
    this.cur[i] += d;
  }
  /** Close the open stretch, which ran from t0 to t1 (t0 = t1: a jump at that time). */
  close(t0, t1) {
    if (!this.open) return;
    const first = this.n - this.open, r = this.rec.length / 4;
    this.rec.push(t0, t1, first, this.open);
    // the staged families rolled in it move on
    let seen = null;
    for (let e = first; e < this.n; e++) {
      const c = this.chainOf[this.eIdx[e]];
      if (c < 0 || (seen && seen.includes(c))) continue;
      (seen || (seen = [])).push(c);
      const ch = this.chains[c], dt = t1 - t0;
      if (!(dt > 0)) continue; // (a jump on a stage: no XP lump rolls one)
      const rates = ch.src.map(i => { for (let q = first; q < this.n; q++) if (this.eIdx[q] === i) return (this.cur[i] - this.eStart[q]) / dt; return 0; });
      ch.hist.push({ rec: r, pi: ch.pi, rates });
      ch.pi = birth(ch.pi, rates, dt);
    }
    this.open = 0; this.stamp++;
  }
  /**
   * E[the time the last of the units arrives] for the paths recorded up to the plan's end T: { hours, body (the part up
   * to T), tail (past T), pAllByEnd: P(all arrived by T), err (the quadrature estimate), lo, hi (the proven bracket of
   * the header) }. sets: [[source, [scales]]]: one entry per scale, arrived by exposure λ with chance 1 − e^{−scale λ}
   * (a family rolled in parallel on that source); singles: [source] (scale 1); groups: [[source, hits needed]];
   * chains: [chain id]; tDet: the time by which the plan's certain requirements are met (default 0); sub: the pieces
   * a panel is cut in for the bracket (default 32). Leaves the recorder as it was.
   */
  expected({ sets = [], singles = [], groups = [], chains = [], T, tDet = 0, sub = 32 }) {
    const units = [], unitOf = new Int32Array(this.cur.length).fill(-1);
    const setOf = (i, sc) => {
      let k = unitOf[i];
      if (k < 0) { k = unitOf[i] = units.length; units.push({ kind: 0, src: i, n: 1, sc: [], lo: Infinity, hi: 0 }); }
      const u = units[k];
      for (const x of sc) { u.sc.push(x); if (x < u.lo) u.lo = x; if (x > u.hi) u.hi = x; }
    };
    for (const i of singles) setOf(i, [1]);
    for (const [i, sc] of sets) setOf(i, sc);
    for (const [i, n] of groups) { unitOf[i] = units.length; units.push({ kind: 1, src: i, n }); }
    const chainUnit = new Map();
    for (const c of chains) { chainUnit.set(c, units.length); units.push({ kind: 2, chain: this.chains[c], at: this.chains[c].hist.length }); }
    if (!units.length) { const h = Math.max(T, tDet); return { hours: h, body: h, tail: 0, pAllByEnd: 1, err: 0, lo: h, hi: h }; }
    const NEVER = { hours: Infinity, body: T, tail: Infinity, pAllByEnd: 0, err: 0, lo: Infinity, hi: Infinity };
    const cur = Float64Array.from(this.cur), pis = units.map(u => (u.kind === 2 ? u.chain.pi : null));
    const logFOf = (u, lam) => {
      if (u.kind === 1) return Math.log(poissonTail(u.n, lam));
      let L = 0;
      for (const x of u.sc) L += Math.log(-Math.expm1(-x * lam));
      return L;
    };
    const logF = units.map((u, k) => (u.kind === 2 ? Math.log(pis[k][u.chain.src.length]) : logFOf(u, cur[u.src])));
    if (logF.some(v => v === -Infinity) || !(T > 0)) return NEVER;
    let S = 0;
    for (const v of logF) S += v;
    const pAllByEnd = Math.exp(S);
    // how many panels a unit asks of a stretch that takes its exposure from a to b: none of its entries' Λ moves by
    // more than 2 in a panel while that entry still matters (its Λ under 40; a group's under 40 + hits)
    const panels = (u, a, b) => {
      if (u.kind === 1) return (Math.min(b, 40 + u.n) - Math.min(a, 40 + u.n)) / 2;
      let d = 0;
      for (const x of u.sc) { const v = Math.min(x * b, 40) - Math.min(x * a, 40); if (v > d) d = v; }
      return d / 2;
    };
    // ∫ f over [lo, hi] in `parts` equal panels: by the n-point and the 2n-point Gauss rule (out[0], out[1]), and
    // between the lower and upper sums of a falling f on `sub` pieces a panel (out[2], out[3])
    const quad = (f, lo, hi, parts, n, out) => {
      const h = (hi - lo) / parts / 2;
      [n, 2 * n].forEach((N, which) => {
        const { x, w } = gaussLegendre(N);
        let sum = 0;
        for (let q = 0; q < parts; q++) { const mid = lo + (2 * q + 1) * h; for (let j = 0; j < N; j++) sum += w[j] * f(mid + h * x[j]); }
        out[which] += h * sum;
      });
      const m = parts * sub, d = (hi - lo) / m;
      let inner = 0;
      for (let q = 1; q < m; q++) inner += f(lo + q * d);
      out[2] += d * (inner + f(hi)); out[3] += d * (inner + f(lo));
    };

    // the tail: s = t / T over [1, 2], [2, 4], …; every source goes on at its average rate over the plan, the
    // exposure marked `once` (lumps that do not come again) left out
    const base = i => (cur[i] - this.once[i] > 0 ? cur[i] - this.once[i] : 0);
    const tailRates = units.map(u => (u.kind === 2 ? u.chain.src.map(i => base(i) / T) : null));
    for (let k = 0; k < units.length; k++) {
      const u = units[k];
      if (logF[k] === 0) continue;
      if (u.kind === 2 ? tailRates[k].some((r, j) => !(r > 0) && pis[k].slice(0, j + 1).some(v => v > 0)) : !(base(u.src) > 0)) return NEVER;
    }
    const lamAt = (u, s) => cur[u.src] + base(u.src) * (s - 1);
    const tailSum = tailRates.map(r => (r ? r.reduce((x, y) => x + y, 0) : 0));
    const prodAt = s => {
      let L = 0;
      units.forEach((u, k) => { L += u.kind === 2 ? Math.log(birth(pis[k], tailRates[k], (s - 1) * T)[u.chain.src.length]) : logFOf(u, lamAt(u, s)); });
      return L;
    };
    const tail = [0, 0, 0, 0];
    let a = 1;
    for (; a < 1e12; a *= 2) {
      if (-Math.expm1(prodAt(a)) < 1e-15) break;
      let d = 1;
      units.forEach((u, k) => { d = Math.max(d, u.kind === 2 ? panels({ kind: 1, n: u.chain.src.length }, tailSum[k] * (a - 1) * T, tailSum[k] * (2 * a - 1) * T) : panels(u, lamAt(u, a), lamAt(u, 2 * a))); });
      quad(sv => T * -Math.expm1(prodAt(sv)), a, 2 * a, Math.ceil(d), 16, tail);
    }
    // what is left past a: at most the sum of the units' own expected waits past it, each exact
    let rest = 0;
    units.forEach((u, k) => {
      if (u.kind === 0) { const b = base(u.src); if (b > 0) for (const x of u.sc) rest += Math.exp(-x * lamAt(u, a)) / (x * b); }
      else if (u.kind === 1) {
        const b = base(u.src), L = lamAt(u, a);
        if (!(b > 0)) return;
        let term = Math.exp(-L), cum = 0, sum = 0;
        for (let i = 0; i < u.n; i++) { cum += term; sum += cum; term *= L / (i + 1); }
        rest += sum / b;
      } else {
        const pi = birth(pis[k], tailRates[k], (a - 1) * T), K = u.chain.src.length;
        let wait = 0;
        for (let j = K - 1; j >= 0; j--) { if (tailRates[k][j] > 0) wait += 1 / tailRates[k][j]; else if (pi[j] > 0) wait = Infinity; rest += pi[j] > 0 ? pi[j] * wait / T : 0; }
      }
    });
    tail[3] += T * rest;

    // the body, backwards from T: the product only falls, and once it is under 1e-17 the rest counts in full
    const body = [0, 0, 0, 0], DEAD = Math.log(1e-17);
    const flat = (a0, b0) => { // nothing moves on [a0, b0]
      if (!(b0 > a0)) return;
      const lo = Math.max(a0, tDet), v = (b0 > lo ? (b0 - lo) * -Math.expm1(S) : 0) + (lo > a0 ? Math.min(b0, lo) - a0 : 0);
      for (let q = 0; q < 4; q++) body[q] += v;
    };
    let tHi = T, dead = false;
    for (let r = this.rec.length / 4 - 1; r >= 0 && !dead; r--) {
      const t0 = this.rec[4 * r], t1 = this.rec[4 * r + 1], first = this.rec[4 * r + 2], cnt = this.rec[4 * r + 3];
      flat(t1, tHi);
      // the units this stretch moves, and the chains' states at its start
      const act = [];
      for (let e = first; e < first + cnt; e++) {
        const i = this.eIdx[e], k = unitOf[i];
        if (k >= 0) act.push({ k, i, s: this.eStart[e], kind: units[k].kind });
        else if (this.chainOf[i] >= 0 && chainUnit.has(this.chainOf[i])) {
          const kc = chainUnit.get(this.chainOf[i]);
          if (!act.some(x => x.k === kc)) {
            const u = units[kc], h = u.at > 0 && u.chain.hist[u.at - 1].rec === r ? u.chain.hist[u.at - 1] : null;
            if (h) act.push({ k: kc, kind: 2, h });
          }
        }
      }
      if (act.length && t1 > t0 && t1 > tDet) {
        let Sst = S;
        for (const x of act) Sst -= logF[x.k];
        const lo = Math.max(t0, tDet);
        let d = 1;
        for (const x of act) d = Math.max(d, x.kind === 2 ? panels({ kind: 1, n: x.h.rates.length }, 0, x.h.rates.reduce((p, q) => p + q, 0) * (t1 - t0)) : panels(units[x.k], x.s, cur[x.i]));
        quad(t => {
          const f = (t - t0) / (t1 - t0);
          let L = Sst;
          for (const x of act) {
            if (x.kind === 2) L += Math.log(birth(x.h.pi, x.h.rates, t - t0)[x.h.rates.length]);
            else L += logFOf(units[x.k], x.s + (cur[x.i] - x.s) * f);
          }
          return -Math.expm1(L);
        }, lo, t1, Math.ceil(d), 8, body);
        if (lo > t0) for (let q = 0; q < 4; q++) body[q] += lo - t0;
      } else flat(t0, t1);
      // back to the stretch's start
      for (const x of act) {
        if (x.kind === 2) { pis[x.k] = x.h.pi; units[x.k].at--; S -= logF[x.k]; logF[x.k] = Math.log(pis[x.k][x.h.rates.length]); }
        else { cur[x.i] = x.s; S -= logF[x.k]; logF[x.k] = logFOf(units[x.k], x.s); }
        if (logF[x.k] === -Infinity) dead = true; else S += logF[x.k];
      }
      tHi = t0;
      if (S < DEAD || tHi <= tDet) dead = true;
    }
    let deadCut = 0;
    if (dead) { for (let q = 0; q < 4; q++) body[q] += tHi; if (tHi > tDet) deadCut = 1e-17 * (tHi - tDet); } else flat(0, tHi);
    const hours = body[1] + tail[1];
    return {
      hours, body: body[1], tail: tail[1], pAllByEnd, err: Math.abs(body[1] - body[0]) + Math.abs(tail[1] - tail[0]),
      lo: body[2] - deadCut + tail[2], hi: body[3] + tail[3],
    };
  }
}
