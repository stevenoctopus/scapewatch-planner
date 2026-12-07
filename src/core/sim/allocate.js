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
// the primal hours are read off the slack columns' reduced costs at the optimum. Bland's rule keeps it from cycling.
// Every requirement has some track with a positive rate (checked first), so the dual is bounded.
//
// Requirements with need ≤ 0 are dropped, unknown tracks are ignored, and tracks may overshoot any goal (a skill past
// its goal still gets time when its track is the best source of Luck XP or gold).

const MAX_PIVOTS = 10000;

function rateOf(t, k) {
  const v = k.kind === 'luck' ? t.luckXp : k.kind === 'gold' ? t.gold : t.xp && t.xp[k.skill];
  return Number.isFinite(v) && v > 0 ? v : 0;
}

function requirements(need) {
  const out = [];
  const xp = (need && need.xp) || {};
  for (const skill in xp) if (xp[skill] > 0) out.push({ name: skill, kind: 'xp', skill, need: xp[skill] });
  if (need && need.luck > 0) out.push({ name: 'luck', kind: 'luck', need: need.luck });
  if (need && need.gold > 0) out.push({ name: 'gold', kind: 'gold', need: need.gold });
  return out;
}

export function allocate(tracks, need) {
  const ids = Object.keys(tracks || {}).filter(id => tracks[id] && tracks[id].known);
  const reqs = requirements(need);
  const m = reqs.length, n = ids.length;

  // Rates, and each requirement's best rate (used to scale its dual variable to hours).
  const A = ids.map(id => reqs.map(k => rateOf(tracks[id], k)));
  const best = reqs.map((_, k) => A.reduce((mx, row) => Math.max(mx, row[k]), 0));
  const infeasible = reqs.filter((_, k) => !(best[k] > 0)).map(k => k.name);
  if (infeasible.length) return { shares: {}, finish: null, infeasible };
  if (m === 0) return { shares: {}, finish: 0 };

  // Dual tableau with y_k = z_k / best[k], so every entry is in [0, 1] and the objective is in hours.
  // Columns 0..m-1 are z, m..m+n-1 are the slacks; rhs is kept apart. rc holds the reduced costs (maximising).
  const W = m + n;
  const T = A.map((row, i) => {
    const r = new Float64Array(W);
    for (let k = 0; k < m; k++) r[k] = row[k] / best[k];
    r[m + i] = 1;
    return r;
  });
  const rhs = new Float64Array(n).fill(1);
  const basis = Array.from({ length: n }, (_, i) => m + i);
  const rc = new Float64Array(W);
  for (let k = 0; k < m; k++) rc[k] = reqs[k].need / best[k];
  const eps = 1e-12 * Math.max(...rc);
  const pivTol = 1e-12;

  for (let it = 0; ; it++) {
    if (it > MAX_PIVOTS) throw new Error('allocate: simplex did not converge');
    // Bland: the lowest-index column that improves the objective enters.
    let e = -1;
    for (let j = 0; j < W; j++) if (rc[j] > eps) { e = j; break; }
    if (e < 0) break;
    // Ratio test; ties go to the lowest-index basic variable.
    let minRatio = Infinity;
    for (let i = 0; i < n; i++) if (T[i][e] > pivTol) minRatio = Math.min(minRatio, rhs[i] / T[i][e]);
    let l = -1;
    const tieTol = 1e-12 * Math.max(1, minRatio);
    for (let i = 0; i < n; i++) {
      if (!(T[i][e] > pivTol) || rhs[i] / T[i][e] > minRatio + tieTol) continue;
      if (l < 0 || basis[i] < basis[l]) l = i;
    }
    if (l < 0) throw new Error('allocate: unbounded dual (a requirement has no supplying track)');
    // Pivot on (l, e).
    const P = T[l], p = P[e];
    for (let j = 0; j < W; j++) P[j] /= p;
    rhs[l] /= p;
    P[e] = 1;
    for (let i = 0; i < n; i++) {
      if (i === l) continue;
      const f = T[i][e];
      if (f === 0) continue;
      const R = T[i];
      for (let j = 0; j < W; j++) R[j] -= f * P[j];
      R[e] = 0;
      rhs[i] -= f * rhs[l];
      if (rhs[i] < 0) rhs[i] = 0; // round-off; the ratio test keeps rhs ≥ 0
    }
    const f = rc[e];
    for (let j = 0; j < W; j++) rc[j] -= f * P[j];
    rc[e] = 0;
    basis[l] = e;
  }

  // Primal hours: the shadow price of each track's dual constraint, i.e. minus its slack's reduced cost.
  const hours = ids.map((_, i) => Math.max(0, -rc[m + i]));
  const finish = hours.reduce((s, h) => s + h, 0);
  const shares = {};
  ids.forEach((id, i) => { shares[id] = hours[i] / finish; });
  return { shares, finish };
}
