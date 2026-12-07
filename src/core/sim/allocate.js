// Time split within a stretch: how to share the next stretch of play between tracks so the last requirement is met as
// early as possible.
//
// With shares s_i (Σ s = 1, s ≥ 0) and finish T, each requirement k (a skill's XP, Luck XP, gold) needs
// T · Σ_i s_i · rate_i[k] ≥ need[k]. Writing h_i = s_i · T (hours on track i) makes it the linear programme
//   minimise Σ h_i   subject to   Σ_i h_i · rate_i[k] ≥ need[k] for every k,   h ≥ 0,
// and then T = Σ h and s_i = h_i / T. A track's XP map can hold several skills (combat gives Slay, the style's skill
// and Life at once), so no per-skill shortcut is exact; this solves the LP.
//
// Priced collection-log entries are requirements of the same kind (Task 7e, Ruling AA): `need.log` maps each entry's
// key to the chance intensity Λ it still needs (simulate.js: ln 2 − Λ for a single item, poissonMedian(j_max) − Λ for a
// missing-only group), and the fourth argument `logRates` ({ trackId: { key: Λ per hour on that track full time } })
// gives the rates. Λ is linear in hours exactly as XP is, so Σ_i h_i · rate_i[key] ≥ need[key] is one more row of the
// same LP. Track ids without a logRates entry supply none.
//
// Production columns (Task 7f; rows Task 7h): the fifth argument `aux` = { cols: { colId: { xp: {skill: XP per
// unit}, log: {key: Λ per unit}, uses: {pool: units drawn per unit} } }, pools: { pool: { trackId: units per hour } },
// rows: { rowId: { tracks: { trackId: coef }, cols: { colId: coef }, eq?: true } } } adds a variable c_j ≥ 0 per column
// (units made in the stretch, primal cost 0), a supply row per pool, and a general linear row per aux.rows entry:
//   minimise Σ h_i  subject to  Σ_i h_i rate_i[k] + Σ_j c_j G_j[k] ≥ need[k]   (every requirement k)
//                               Σ_i h_i S_i[p]   − Σ_j c_j U_j[p] ≥ 0         (every pool p: no more used than made)
//                               Σ_i h_i R_i[q]   + Σ_j c_j V_j[q] ≥ 0 (or = 0) (every row q; R, V of any sign)
//                               h ≥ 0, c ≥ 0.
// An equality row is two rows (itself and its negation). Inside the solver a pool is a row like any other (S, −U); each
// row is scaled by its largest |coefficient| (a pool by its best supply, as before).
// Treasure chests (simulate.js, scrolls.js) use cols and rows: a chest of tier t is one column giving its loot's Λ and
// its Discover XP, and the rows (scrolls.queueRows) hold the columns to the Treasure Scroll queue's chests for the
// split (Task 7h, Ruling AE: the LP cannot send Discover's steps to a tier; the game lands them on a random held
// scroll). The pools are kept for the general case (and simulate's last-resort relaxation).
// G, U, S ≥ 0. A column is used only when every pool it draws on has a known supplying track (otherwise it is 0 and is
// dropped); a column in aux.rows only is always used. A requirement is supplied when a track or a usable column gives
// it some (a row that pins a column to 0 can then leave the LP infeasible: `error`). `production` in the result is c_j
// per hour of the split (c_j / T): chests of tier t per hour.
//
// It solves the dual instead:  maximise Σ need[k] · y_k  subject to
//   Σ_k rate_i[k] · y_k + Σ_p S_i[p] · z_p ≤ 1   for every track i,
//   Σ_k G_j[k] · y_k   − Σ_p U_j[p] · z_p ≤ 0   for every column j,      y, z ≥ 0
// (a general row q is one more z_q, with R_i[q] in the track rows and V_j[q] in the column rows).
// The origin is feasible there (every right-hand side is 1 or 0), so one simplex phase from the slack basis is still
// enough: a column's row starts degenerate (right-hand side 0), which the lexicographic ratio test handles like any
// tie. The pools' dual variables z_p have objective 0. The primal hours and units are the final basis's shadow prices
// (minus the slack columns' reduced costs). Pricing is Dantzig (largest reduced cost) with a lexicographic ratio test,
// which cannot cycle (below). Without `aux` the LP and every result are exactly the track-only ones.
//
// Ties (canonical split): when several splits reach the same optimal finish (e.g. Luck binds and every skilling track
// pays the same Luck XP per hour, so the spare hours can go to any of them), the one returned is the lexicographic
// maximum of the hours vector over the optimal face, in sorted track-id order: as many hours as possible on the first
// id, then on the second, and so on (spare hours go to the first ids). It is exact, not a tolerance: it is the
// optimum of the primal with costs 1 − δ^(i+1) on track i for an infinitesimal δ > 0, which in the dual is the
// right-hand side 1 − δ^(i+1) on track i's row. That perturbation is carried symbolically: every tableau row's
// right-hand side is the vector (rhs, −B⁻¹e_0, −B⁻¹e_1, …) (B⁻¹e_j is slack j's column), lexicographically positive
// from the slack basis on, and the ratio test breaks ties lexicographically on it (the classic lexicographic rule).
// Every basis it visits is then feasible for the perturbed dual, so the final one is optimal for it, and its shadow
// prices are the perturbed primal's optimum: the unique lex-max point, whatever pivots led there. The perturbation is
// never added to any number, so the finish is the unperturbed optimum (T changes by exactly 0). Production columns come
// after the tracks in that order with cost +δ^(n+j+1) (dual right-hand side 0 + δ^(n+j+1), still ≥ 0, so the origin
// stays feasible for the perturbed dual and its perturbation vector starts lexicographically positive): after the
// hours, the fewest units of the first column, then of the second… So production is exactly what the requirements
// need (a chest that serves no row is not made), never more; extra chests could only add Λ and XP, so this changes
// nothing about the finish T, and it is the conservative reading of what the split earns. (With the queue's equality
// rows the chest columns are fixed by the hours: there is nothing left to choose.) Track ids and
// requirement keys are sorted, so object key order changes nothing. The hours are read from the final basis afresh (a
// small dense solve over its columns of the scaled rates, in sorted order), not from the pivoted tableau, so a warm and
// a cold solve that end on the same basis return bit-identical shares. (Two optimal bases with the same hours can
// still exist when the dual optimum is not unique, e.g. a met requirement whose price can be 0 or not; then the
// shares agree to round-off, not bit for bit.)
//
// Warm start: the dual's constraints depend only on the rates, and `need` is only its objective. So an optimal basis
// from an earlier call with the same tracks, rates, requirement keys and production columns, pools and rows (with the
// same coefficients) is still feasible; the solver recomputes the
// reduced costs for the new objective and carries on from there (often with no pivots at all). Pass the previous
// result's `basis` as the third argument. The basis object is opaque and is reused in place (its buffers are
// overwritten), and it is ignored, with a cold start, when it does not fit the call.
//
// Requirement keys are every skill named in need.xp, every key of need.log, plus luck and gold, whatever their values,
// so a skill reaching its goal (need ≤ 0, objective 0) does not change the key; such a requirement is always met and
// cannot change the optimum. Unknown tracks are ignored, and tracks may overshoot any goal (a skill past its goal still gets time when
// its track is the best source of Luck XP or gold).
//
// It never throws on numeric trouble: a non-finite need, a pivot cap or an unbounded dual comes back as
// { shares: {}, finish: null, error: '<reason>' }.

const MAX_PIVOTS = 10000;
/** Counters for benchmarks (never read by the solver): solves, cold starts and pivots since the last reset. */
export const allocateStats = { solves: 0, cold: 0, pivots: 0 };
const REFRESH_PIVOTS = 2000; // a reused tableau is rebuilt after this many pivots, to shed round-off

class Basis {
  constructor(n, m) {
    this.n = n; this.m = m; this.W = m + n; this.tracks = n;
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

// Candidate requirements: every need.xp key, then every need.log key, then luck, then gold. Returns an error string
// for a non-finite need.
function candidates(need, out) {
  const xp = (need && need.xp) || {};
  for (const skill of Object.keys(xp).sort()) {
    const v = xp[skill];
    if (v == null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'need ' + skill + ' is not finite';
    out.push({ name: skill, key: 'x:' + skill, kind: 'xp', skill, need: v });
  }
  const log = (need && need.log) || {};
  for (const k of Object.keys(log).sort()) {
    const v = log[k];
    if (v == null) continue;
    if (typeof v !== 'number' || !Number.isFinite(v)) return 'need ' + k + ' is not finite';
    out.push({ name: k, key: 'l:' + k, kind: 'log', entry: k, need: v });
  }
  for (const kind of ['luck', 'gold']) {
    const v = need ? need[kind] : undefined;
    if (v != null && (typeof v !== 'number' || !Number.isFinite(v))) return 'need ' + kind + ' is not finite';
    out.push({ name: kind, key: kind, kind, need: v == null ? 0 : v });
  }
  return null;
}

function fail(error) { return { shares: {}, finish: null, error }; }

export function allocate(tracks, need, warm, logRates, aux) {
  const ids = Object.keys(tracks || {}).filter(id => tracks[id] && tracks[id].known).sort();
  const cand = [];
  const bad = candidates(need, cand);
  if (bad) return fail(bad);
  const n = ids.length;

  // Raw rates, row per track, column per candidate (xp skills, then luck, then gold). Walks each track's own XP map
  // rather than looking every candidate skill up in it.
  const c = cand.length, iLuck = c - 2, iGold = c - 1;
  const col = new Map(), logCol = new Map();
  for (let k = 0; k < iLuck; k++) if (cand[k].kind === 'xp') col.set(cand[k].skill, k); else logCol.set(cand[k].entry, k);
  if (scratchRaw.length < n * c) scratchRaw = new Float64Array(2 * n * c);
  const raw = scratchRaw;
  raw.fill(0, 0, n * c);
  for (let i = 0; i < n; i++) {
    const t = tracks[ids[i]], row = i * c, xp = t.xp;
    if (xp) for (const skill in xp) { const k = col.get(skill); if (k !== undefined) raw[row + k] = rate(xp[skill]); }
    raw[row + iLuck] = rate(t.luckXp);
    raw[row + iGold] = rate(t.gold);
    const lr = logCol.size && logRates ? logRates[ids[i]] : null;
    if (lr) for (const k in lr) { const j = logCol.get(k); if (j !== undefined) raw[row + j] = rate(lr[k]); }
  }

  // Auxiliary production columns (Task 7f): the usable ones (every pool they draw on has a supplying track), with
  // their requirement coefficients G (a × c), and the rows (pools and aux.rows): the columns' coefficients U and the
  // tracks' S.
  const X = auxColumns(aux, ids, col, logCol, c);
  const a = X.cols.length, P = X.pools.length;

  // Each candidate's best rate (tracks and usable columns); drop the ones nobody supplies (infeasible if needed).
  const reqs = [], best = [], from = [], infeasible = [];
  let anyNeed = false;
  for (let k = 0; k < c; k++) {
    let mx = 0;
    for (let i = 0; i < n; i++) if (raw[i * c + k] > mx) mx = raw[i * c + k];
    for (let j = 0; j < a; j++) if (X.G[j * c + k] > mx) mx = X.G[j * c + k];
    if (mx > 0) { reqs.push(cand[k]); best.push(mx); from.push(k); if (cand[k].need > 0) anyNeed = true; }
    else if (cand[k].need > 0) infeasible.push(cand[k].name);
  }
  if (infeasible.length) return { shares: {}, finish: null, infeasible };
  if (!anyNeed) return { shares: {}, finish: 0, production: {} };
  const mReq = reqs.length;
  // the pools are dual columns after the requirements, objective 0, scaled by their best supply
  for (let p = 0; p < P; p++) { reqs.push({ name: X.pools[p], key: 'p:' + X.pools[p], kind: 'pool', need: 0 }); best.push(X.bestS[p]); }
  const m = reqs.length, N = n + a, W = m + N;

  // Scaled dual rows: y_k = z_k / best[k], so every track entry is in [0, 1] and the objective is in hours. Rows are
  // the tracks, then the aux columns (right-hand side 0: their primal cost is 0); pool entries are a track's supply
  // and minus a column's use.
  if (scratchA.length < N * m) scratchA = new Float64Array(2 * N * m);
  const A = scratchA;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < mReq; k++) A[i * m + k] = raw[i * c + from[k]] / best[k];
    for (let p = 0; p < P; p++) A[i * m + mReq + p] = X.S[i * P + p] / best[mReq + p];
  }
  for (let j = 0; j < a; j++) {
    const r = (n + j) * m;
    for (let k = 0; k < mReq; k++) A[r + k] = X.G[j * c + from[k]] / best[k];
    for (let p = 0; p < P; p++) A[r + mReq + p] = X.U[j * P + p] / best[mReq + p];
  }

  // Reuse the warm basis when it was built from the same ids, keys and scaled rates.
  let S = warm instanceof Basis ? warm : null;
  let hot = !!S && S.n === N && S.m === m && S.tracks === n && S.pivots < REFRESH_PIVOTS;
  if (hot) {
    for (let i = 0; i < n && hot; i++) if (S.ids[i] !== ids[i]) hot = false;
    for (let j = 0; j < a && hot; j++) if (S.ids[n + j] !== AUX + X.cols[j]) hot = false;
    for (let k = 0; k < m && hot; k++) if (S.keys[k] !== reqs[k].key) hot = false;
    for (let q = 0; q < N * m && hot; q++) if (S.A[q] !== A[q]) hot = false;
  }
  allocateStats.solves++;
  if (!hot) {
    allocateStats.cold++;
    if (!S || S.n !== N || S.m !== m) S = new Basis(N, m);
    S.tracks = n;
    for (let i = 0; i < n; i++) S.ids[i] = ids[i];
    for (let j = 0; j < a; j++) S.ids[n + j] = AUX + X.cols[j];
    for (let k = 0; k < m; k++) S.keys[k] = reqs[k].key;
    S.A.set(A.subarray(0, N * m));
    const T = S.T;
    T.fill(0);
    for (let i = 0; i < N; i++) {
      const row = i * W;
      for (let k = 0; k < m; k++) T[row + k] = A[i * m + k];
      T[row + m + i] = 1;
      S.basic[i] = m + i;
      S.rhs[i] = i < n ? 1 : 0;
    }
    S.pivots = 0;
  }
  const T = S.T, rhs = S.rhs, basic = S.basic, rc = S.rc;

  // Reduced costs for this objective: rc_j = c_j − Σ_i c_basic(i) · T[i][j]; c is 0 on slacks and pools.
  let cmax = 0;
  for (let j = 0; j < W; j++) rc[j] = j < m && reqs[j].need > 0 ? reqs[j].need / best[j] : 0;
  for (let j = 0; j < m; j++) if (rc[j] > cmax) cmax = rc[j];
  const cB = new Float64Array(N);
  for (let i = 0; i < N; i++) cB[i] = basic[i] < m ? rc[basic[i]] : 0;
  for (let i = 0; i < N; i++) {
    const c = cB[i];
    if (c === 0) continue;
    const row = i * W;
    for (let j = 0; j < W; j++) rc[j] -= c * T[row + j];
  }
  for (let i = 0; i < N; i++) rc[basic[i]] = 0;

  const eps = 1e-12 * cmax;
  const pivTol = 1e-12;
  const tied = [];
  for (let it = 0; ; it++) {
    if (it > MAX_PIVOTS) return fail('simplex did not converge in ' + MAX_PIVOTS + ' pivots');
    // Entering column: Dantzig (largest reduced cost); the lexicographic ratio test alone prevents cycling.
    let e = -1;
    { let bv = eps; for (let j = 0; j < W; j++) if (rc[j] > bv) { bv = rc[j]; e = j; } }
    if (e < 0) break;
    // Ratio test on rhs; among the tied rows, lexicographically on the perturbation columns (slack 0, 1, …).
    let minRatio = Infinity;
    for (let i = 0; i < N; i++) { const v = T[i * W + e]; if (v > pivTol) { const r = rhs[i] / v; if (r < minRatio) minRatio = r; } }
    if (minRatio === Infinity) return fail('unbounded dual (a requirement has no supplying track)');
    const tieTol = 1e-12 * Math.max(1, minRatio);
    tied.length = 0;
    for (let i = 0; i < N; i++) { const v = T[i * W + e]; if (v > pivTol && rhs[i] / v <= minRatio + tieTol) tied.push(i); }
    const l = tied.length > 1 ? lexMin(T, W, m, N, n, e, tied) : tied[0];
    // Pivot on (l, e).
    const pr = l * W, p = T[pr + e];
    for (let j = 0; j < W; j++) T[pr + j] /= p;
    rhs[l] /= p;
    T[pr + e] = 1;
    for (let i = 0; i < N; i++) {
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
    allocateStats.pivots++;
  }

  // Primal hours and production: the final basis's shadow prices, read afresh from the scaled rates.
  const h0 = shadowPrices(S, reqs, best, N, m);
  if (!h0) return fail('singular basis (numerical trouble)');
  const x = canonical(h0, S.A, reqs, best, N, m);
  let finish = 0;
  for (let i = 0; i < n; i++) finish += x[i];
  if (!(finish > 0) || !Number.isFinite(finish)) return fail('no positive finish (numerical trouble)');
  const shares = {}, production = {};
  for (let i = 0; i < n; i++) shares[ids[i]] = x[i] / finish;
  for (let j = 0; j < a; j++) production[X.cols[j]] = x[n + j] / finish;
  return { shares, finish, production, basis: S };
}

// Ids of the aux rows in a basis (never a track id: track ids have no NUL).
const AUX = '\0aux:';

// The usable aux columns of `aux` over the tracks `ids`: { cols: [id] sorted, pools: [row key] (one per dual pool
// column, sorted: the supply pools, then the rows, an equality twice: as itself and negated), G (a × c: XP and Λ per
// unit, on the candidate columns), U (a × P: a column's coefficient on each row, so −use on a pool), S (n × P: a
// track's), bestS (P: the row's scale, its largest |coefficient|; a pool's, its best supply) }. A column is usable when each pool it draws on
// (use > 0) has a known track supplying it; an unusable one could only be 0. aux.rows' columns are always usable.
const NO_AUX = { cols: [], pools: [], G: new Float64Array(0), U: new Float64Array(0), S: new Float64Array(0), bestS: [] };
const sgn = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
function auxColumns(aux, ids, col, logCol, c) {
  if (!aux || !aux.cols) return NO_AUX;
  const pools = aux.pools || {}, rows = aux.rows || {}, n = ids.length;
  const supplied = p => { const s = pools[p]; if (!s) return false; for (const id of ids) if (rate(s[id]) > 0) return true; return false; };
  const cols = [], used = new Set();
  for (const j of Object.keys(aux.cols).sort()) {
    const u = aux.cols[j].uses || {};
    let ok = true;
    for (const p in u) if (rate(u[p]) > 0 && !supplied(p)) { ok = false; break; }
    if (!ok) continue;
    cols.push(j);
    for (const p in u) if (rate(u[p]) > 0) used.add(p);
  }
  if (!cols.length) return NO_AUX;
  // the rows: pools (Σ h S − Σ c use ≥ 0), then aux.rows (Σ h coef + Σ c coef ≥ 0, or = 0: two rows, ± itself)
  const spec = [];
  for (const p of [...used].sort()) {
    const tr = {}, cl = {};
    for (const id of ids) { const v = rate(pools[p][id]); if (v) tr[id] = v; }
    for (const j of cols) { const v = rate((aux.cols[j].uses || {})[p]); if (v) cl[j] = -v; }
    spec.push({ key: p, tr, cl, pool: true });
  }
  const colSet = new Set(cols);
  for (const k of Object.keys(rows).sort()) {
    const r = rows[k], tr = {}, cl = {};
    for (const id of ids) { const v = sgn((r.tracks || {})[id]); if (v) tr[id] = v; }
    for (const j in r.cols || {}) { const v = sgn(r.cols[j]); if (v && colSet.has(j)) cl[j] = v; }
    spec.push({ key: 'r:' + k, tr, cl });
    if (r.eq) {
      const ntr = {}, ncl = {};
      for (const id in tr) ntr[id] = -tr[id];
      for (const j in cl) ncl[j] = -cl[j];
      spec.push({ key: 'r:' + k + ':-', tr: ntr, cl: ncl });
    }
  }
  const pl = [], a = cols.length;
  const keep = spec.filter(r => { for (const id in r.tr) if (r.tr[id]) return true; for (const j in r.cl) if (r.cl[j]) return true; return false; });
  const P = keep.length;
  const G = new Float64Array(a * c), U = new Float64Array(a * P), S = new Float64Array(n * P), bestS = new Array(P).fill(0);
  for (let j = 0; j < a; j++) {
    const cj = aux.cols[cols[j]];
    if (cj.xp) for (const s in cj.xp) { const k = col.get(s); if (k !== undefined) G[j * c + k] = rate(cj.xp[s]); }
    if (cj.log) for (const key in cj.log) { const k = logCol.get(key); if (k !== undefined) G[j * c + k] = rate(cj.log[key]); }
  }
  for (let p = 0; p < P; p++) {
    const r = keep[p];
    pl.push(r.key);
    for (let i = 0; i < n; i++) { const v = r.tr[ids[i]] || 0; S[i * P + p] = v; if (Math.abs(v) > bestS[p]) bestS[p] = Math.abs(v); }
    for (let j = 0; j < a; j++) { const v = r.cl[cols[j]] || 0; U[j * P + p] = v; if (!r.pool && Math.abs(v) > bestS[p]) bestS[p] = Math.abs(v); }
  }
  return { cols, pools: pl, G, U, S, bestS };
}

// The tied row whose perturbation vector −(B⁻¹e_0, B⁻¹e_1, …)[row] / pivot element is lexicographically smallest. Two
// rows of B⁻¹ are never equal, so in exact arithmetic one row wins; a tie under round-off keeps the lowest row.
// The perturbation's sign is − on a track row (right-hand side 1 − δ^(i+1)) and + on an aux row (0 + δ^(i+1)).
const LEX_TOL = 1e-12;
function lexMin(T, W, m, N, n, e, tied) {
  let cand = tied;
  for (let j = 0; j < N && cand.length > 1; j++) {
    const sg = j < n ? -1 : 1;
    let mn = Infinity;
    for (const i of cand) { const v = sg * T[i * W + m + j] / T[i * W + e]; if (v < mn) mn = v; }
    const t = LEX_TOL * Math.max(1, Math.abs(mn));
    cand = cand.filter(i => sg * T[i * W + m + j] / T[i * W + e] <= mn + t);
  }
  return cand[0];
}

// Solves the q×p system M x = v (row-major M, q ≥ p rows; the first p equations after pivoting determine x) by
// Gaussian elimination with partial (row) pivoting, in place on M and v. Returns x (length p), or null when a pivot's
// magnitude is not above `tol` (rank-deficient). Shared by shadowPrices and canonical, so both give the same bits.
function solveDense(M, v, q, p, tol) {
  for (let c = 0; c < p; c++) {
    let pr = -1, pv = 0;
    for (let r = c; r < q; r++) { const a = Math.abs(M[r * p + c]); if (a > pv) { pv = a; pr = r; } }
    if (!(pv > tol)) return null;
    if (pr !== c) {
      for (let j = 0; j < p; j++) { const t = M[c * p + j]; M[c * p + j] = M[pr * p + j]; M[pr * p + j] = t; }
      const t = v[c]; v[c] = v[pr]; v[pr] = t;
    }
    const d = M[c * p + c];
    for (let r = c + 1; r < q; r++) {
      const f = M[r * p + c] / d;
      if (f === 0) continue;
      for (let j = c; j < p; j++) M[r * p + j] -= f * M[c * p + j];
      v[r] -= f * v[c];
    }
  }
  const x = new Float64Array(p);
  for (let c = p - 1; c >= 0; c--) {
    let y = v[c];
    for (let j = c + 1; j < p; j++) y -= M[c * p + j] * x[j];
    x[c] = y / M[c * p + c];
  }
  return x;
}

// Shadow prices of the final basis (π B = c_B): π_i = 0 where track i's slack is basic, and over the other rows R,
// Σ_{i∈R} A[i][k] π_i = c_k for every basic requirement column k (c_k = need_k / best_k, the scaled objective). A q×q
// dense solve (q ≤ the number of requirements) with partial pivoting over the sorted basic columns and rows, so a
// basis gives the same bits however it was reached. Returns the hours per track (π, clamped at 0), or null when the
// basis is singular.
function shadowPrices(S, reqs, best, n, m) {
  const ks = [], rows = [], slackBasic = new Uint8Array(n);
  for (let i = 0; i < n; i++) { const b = S.basic[i]; if (b < m) ks.push(b); else slackBasic[b - m] = 1; }
  for (let i = 0; i < n; i++) if (!slackBasic[i]) rows.push(i);
  ks.sort((a, b) => a - b);
  const q = ks.length, hours = new Float64Array(n);
  if (q !== rows.length) return null;
  if (!q) return hours;
  // M[r][c] = A[rows[c]][ks[r]], right-hand side c_k
  const M = new Float64Array(q * q), v = new Float64Array(q);
  for (let r = 0; r < q; r++) {
    const k = ks[r];
    for (let c = 0; c < q; c++) M[r * q + c] = S.A[rows[c] * m + k];
    v[r] = reqs[k].need > 0 ? reqs[k].need / best[k] : 0;
  }
  const x = solveDense(M, v, q, q, 1e-14);
  if (!x) return null;
  for (let c = 0; c < q; c++) hours[rows[c]] = x[c];
  for (let i = 0; i < n; i++) if (!(hours[i] > 0)) hours[i] = 0;
  return hours;
}

// The same point solved from what defines it, not from the basis: two optimal bases can describe one vertex (when the
// dual optimum is not unique), and their solves differ in the last bits. The vertex h is fixed by its support P (h_i >
// 0) and its tight requirements K (Σ_i A[i][k] h_i = c_k); at a vertex those equations have rank |P|, so h_P is their
// unique solution. Both sets are read off the basis solution with a relative tolerance far above round-off (1e-9 of
// the largest entry; an exactly zero hour or slack is 0 up to round-off) and the system is solved over sorted rows and
// columns with row pivoting, so the result depends only on (P, K) and the rates. Falls back to `h0` if the equations
// turn out rank-deficient (they cannot at a vertex in exact arithmetic).
const SET_TOL = 1e-9;
function canonical(h0, A, reqs, best, n, m) {
  let hmax = 0;
  for (let i = 0; i < n; i++) if (h0[i] > hmax) hmax = h0[i];
  const P = [];
  for (let i = 0; i < n; i++) if (h0[i] > SET_TOL * hmax) P.push(i);
  const K = [];
  for (let k = 0; k < m; k++) {
    const c = reqs[k].need > 0 ? reqs[k].need / best[k] : 0;
    let got = 0;
    for (const i of P) got += A[i * m + k] * h0[i];
    if (Math.abs(got - c) <= SET_TOL * Math.max(c, hmax)) K.push(k);
  }
  const p = P.length, q = K.length;
  if (q < p) return h0;
  const M = new Float64Array(q * p), v = new Float64Array(q);
  for (let r = 0; r < q; r++) {
    const k = K[r];
    for (let c = 0; c < p; c++) M[r * p + c] = A[P[c] * m + k];
    v[r] = reqs[k].need > 0 ? reqs[k].need / best[k] : 0;
  }
  const x = solveDense(M, v, q, p, 1e-12);
  if (!x) return h0;
  const h = new Float64Array(n);
  for (let c = 0; c < p; c++) h[P[c]] = x[c];
  // the vertex is h0 up to round-off; anything else means the sets were misread
  for (let i = 0; i < n; i++) {
    if (!(h[i] >= 0)) h[i] = 0;
    if (Math.abs(h[i] - h0[i]) > SET_TOL * hmax) return h0;
  }
  return h;
}
