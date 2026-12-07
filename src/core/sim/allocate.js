// Time split within a stretch: how to share the next stretch of play between tracks so the last requirement is met as
// early as possible.
//
// With shares s_i (Σ s = 1, s ≥ 0) and finish T, each requirement k (a skill's XP, Luck XP, gold) needs
// T · Σ_i s_i · rate_i[k] ≥ need[k]. Writing h_i = s_i · T (hours on track i) makes it the linear programme
//   minimise Σ h_i   subject to   Σ_i h_i · rate_i[k] ≥ need[k] for every k,   h ≥ 0,
// and then T = Σ h and s_i = h_i / T. A track's XP map can hold several skills (combat gives Slay, the style's skill
// and Life at once), so no per-skill shortcut is exact; this solves the LP.
//
// It solves the dual instead:  maximise Σ need[k] · y_k  subject to  Σ_k rate_i[k] · y_k ≤ 1 for every track i, y ≥ 0.
// The origin is feasible there (all right-hand sides are 1), so one simplex phase from the slack basis is enough, and
// the primal hours are read off the slack columns' reduced costs at the optimum. Pricing is Dantzig (largest reduced
// cost), switching to Bland's rule after a run of degenerate pivots so it cannot cycle.
//
// Warm start: the dual's constraints depend only on the rates, and `need` is only its objective. So an optimal basis
// from an earlier call with the same tracks, rates and requirement keys is still feasible; the solver recomputes the
// reduced costs for the new objective and carries on from there (often with no pivots at all). Pass the previous
// result's `basis` as the third argument. The basis object is opaque and is reused in place (its buffers are
// overwritten), and it is ignored, with a cold start, when it does not fit the call.
//
// Requirement keys are every skill named in need.xp plus luck and gold, whatever their values, so a skill reaching its
// goal (need ≤ 0, objective 0) does not change the key; such a requirement is always met and cannot change the
// optimum. Unknown tracks are ignored, and tracks may overshoot any goal (a skill past its goal still gets time when
// its track is the best source of Luck XP or gold).
//
// It never throws on numeric trouble: a non-finite need, a pivot cap or an unbounded dual comes back as
// { shares: {}, finish: null, error: '<reason>' }.

const MAX_PIVOTS = 10000;
const DEGENERATE_RUN = 8; // consecutive degenerate pivots before switching to Bland's rule
const REFRESH_PIVOTS = 2000; // a reused tableau is rebuilt after this many pivots, to shed round-off

class Basis {
  constructor(n, m) {
    this.n = n; this.m = m; this.W = m + n;
    this.ids = new Array(n);
    this.keys = new Array(m);
    this.A = new Float64Array(n * m); // scaled rates the tableau was built from
    this.T = new Float64Array(n * this.W); // tableau rows, flat
    this.rhs = new Float64Array(n);
    this.basic = new Int32Array(n);
    this.rc = new Float64Array(this.W);
    this.pivots = 0;
  }
}

let scratchRaw = new Float64Array(64);
let scratchA = new Float64Array(64);

const rate = v => (typeof v === 'number' && v > 0 && v < Infinity ? v : 0);

// Candidate requirements: every need.xp key, then luck, then gold. Returns an error string for a non-finite need.
function candidates(need, out) {
  const xp = (need && need.xp) || {};
  for (const skill in xp) {
    const v = xp[skill];
    if (v == null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'need ' + skill + ' is not finite';
    out.push({ name: skill, key: 'x:' + skill, kind: 'xp', skill, need: v });
  }
  for (const kind of ['luck', 'gold']) {
    const v = need ? need[kind] : undefined;
    if (v != null && (typeof v !== 'number' || !Number.isFinite(v))) return 'need ' + kind + ' is not finite';
    out.push({ name: kind, key: kind, kind, need: v == null ? 0 : v });
  }
  return null;
}

function fail(error) { return { shares: {}, finish: null, error }; }

export function allocate(tracks, need, warm) {
  const ids = Object.keys(tracks || {}).filter(id => tracks[id] && tracks[id].known);
  const cand = [];
  const bad = candidates(need, cand);
  if (bad) return fail(bad);
  const n = ids.length;

  // Raw rates, row per track, column per candidate (xp skills, then luck, then gold). Walks each track's own XP map
  // rather than looking every candidate skill up in it.
  const c = cand.length, iLuck = c - 2, iGold = c - 1;
  const col = new Map();
  for (let k = 0; k < iLuck; k++) col.set(cand[k].skill, k);
  if (scratchRaw.length < n * c) scratchRaw = new Float64Array(2 * n * c);
  const raw = scratchRaw;
  raw.fill(0, 0, n * c);
  for (let i = 0; i < n; i++) {
    const t = tracks[ids[i]], row = i * c, xp = t.xp;
    if (xp) for (const skill in xp) { const k = col.get(skill); if (k !== undefined) raw[row + k] = rate(xp[skill]); }
    raw[row + iLuck] = rate(t.luckXp);
    raw[row + iGold] = rate(t.gold);
  }

  // Each candidate's best rate; drop the ones nobody supplies (infeasible if actually needed).
  const reqs = [], best = [], from = [], infeasible = [];
  let anyNeed = false;
  for (let k = 0; k < c; k++) {
    let mx = 0;
    for (let i = 0; i < n; i++) if (raw[i * c + k] > mx) mx = raw[i * c + k];
    if (mx > 0) { reqs.push(cand[k]); best.push(mx); from.push(k); if (cand[k].need > 0) anyNeed = true; }
    else if (cand[k].need > 0) infeasible.push(cand[k].name);
  }
  if (infeasible.length) return { shares: {}, finish: null, infeasible };
  if (!anyNeed) return { shares: {}, finish: 0 };
  const m = reqs.length, W = m + n;

  // Scaled rates: y_k = z_k / best[k], so every entry is in [0, 1] and the objective is in hours.
  if (scratchA.length < n * m) scratchA = new Float64Array(2 * n * m);
  const A = scratchA;
  for (let i = 0; i < n; i++) for (let k = 0; k < m; k++) A[i * m + k] = raw[i * c + from[k]] / best[k];

  // Reuse the warm basis when it was built from the same ids, keys and scaled rates.
  let S = warm instanceof Basis ? warm : null;
  let hot = !!S && S.n === n && S.m === m && S.pivots < REFRESH_PIVOTS;
  if (hot) {
    for (let i = 0; i < n && hot; i++) if (S.ids[i] !== ids[i]) hot = false;
    for (let k = 0; k < m && hot; k++) if (S.keys[k] !== reqs[k].key) hot = false;
    for (let q = 0; q < n * m && hot; q++) if (S.A[q] !== A[q]) hot = false;
  }
  if (!hot) {
    if (!S || S.n !== n || S.m !== m) S = new Basis(n, m);
    for (let i = 0; i < n; i++) S.ids[i] = ids[i];
    for (let k = 0; k < m; k++) S.keys[k] = reqs[k].key;
    S.A.set(A.subarray(0, n * m));
    const T = S.T;
    T.fill(0);
    for (let i = 0; i < n; i++) {
      const row = i * W;
      for (let k = 0; k < m; k++) T[row + k] = A[i * m + k];
      T[row + m + i] = 1;
      S.basic[i] = m + i;
      S.rhs[i] = 1;
    }
    S.pivots = 0;
  }
  const T = S.T, rhs = S.rhs, basic = S.basic, rc = S.rc;

  // Reduced costs for this objective: rc_j = c_j − Σ_i c_basic(i) · T[i][j]; c is 0 on slacks.
  let cmax = 0;
  for (let j = 0; j < W; j++) rc[j] = j < m && reqs[j].need > 0 ? reqs[j].need / best[j] : 0;
  for (let j = 0; j < m; j++) if (rc[j] > cmax) cmax = rc[j];
  const cB = new Float64Array(n);
  for (let i = 0; i < n; i++) cB[i] = basic[i] < m ? rc[basic[i]] : 0;
  for (let i = 0; i < n; i++) {
    const c = cB[i];
    if (c === 0) continue;
    const row = i * W;
    for (let j = 0; j < W; j++) rc[j] -= c * T[row + j];
  }
  for (let i = 0; i < n; i++) rc[basic[i]] = 0;

  const eps = 1e-12 * cmax;
  const pivTol = 1e-12;
  let degenerate = 0;
  for (let it = 0; ; it++) {
    if (it > MAX_PIVOTS) return fail('simplex did not converge in ' + MAX_PIVOTS + ' pivots');
    const bland = degenerate >= DEGENERATE_RUN;
    // Entering column: Dantzig (largest reduced cost), or Bland (lowest improving index) during a degenerate run.
    let e = -1;
    if (bland) { for (let j = 0; j < W; j++) if (rc[j] > eps) { e = j; break; } }
    else { let bv = eps; for (let j = 0; j < W; j++) if (rc[j] > bv) { bv = rc[j]; e = j; } }
    if (e < 0) break;
    // Ratio test. Ties: lowest basic index under Bland, largest pivot element otherwise.
    let minRatio = Infinity;
    for (let i = 0; i < n; i++) { const a = T[i * W + e]; if (a > pivTol) { const r = rhs[i] / a; if (r < minRatio) minRatio = r; } }
    if (minRatio === Infinity) return fail('unbounded dual (a requirement has no supplying track)');
    const tieTol = 1e-12 * Math.max(1, minRatio);
    let l = -1;
    for (let i = 0; i < n; i++) {
      const a = T[i * W + e];
      if (!(a > pivTol) || rhs[i] / a > minRatio + tieTol) continue;
      if (l < 0) l = i;
      else if (bland ? basic[i] < basic[l] : a > T[l * W + e]) l = i;
    }
    degenerate = minRatio <= tieTol ? degenerate + 1 : 0;
    // Pivot on (l, e).
    const pr = l * W, p = T[pr + e];
    for (let j = 0; j < W; j++) T[pr + j] /= p;
    rhs[l] /= p;
    T[pr + e] = 1;
    for (let i = 0; i < n; i++) {
      if (i === l) continue;
      const row = i * W, f = T[row + e];
      if (f === 0) continue;
      for (let j = 0; j < W; j++) T[row + j] -= f * T[pr + j];
      T[row + e] = 0;
      rhs[i] -= f * rhs[l];
      if (rhs[i] < 0) rhs[i] = 0; // round-off; the ratio test keeps rhs ≥ 0
    }
    const f = rc[e];
    for (let j = 0; j < W; j++) rc[j] -= f * T[pr + j];
    rc[e] = 0;
    basic[l] = e;
    S.pivots++;
  }

  // Primal hours: the shadow price of each track's dual constraint, i.e. minus its slack's reduced cost.
  let finish = 0;
  const hours = new Float64Array(n);
  for (let i = 0; i < n; i++) { hours[i] = Math.max(0, -rc[m + i]); finish += hours[i]; }
  if (!(finish > 0) || !Number.isFinite(finish)) return fail('no positive finish (numerical trouble)');
  const shares = {};
  for (let i = 0; i < n; i++) shares[ids[i]] = hours[i] / finish;
  return { shares, finish, basis: S };
}
