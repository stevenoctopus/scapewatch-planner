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
// Production columns (Task 7f; rows Task 7h; material pools Task 7i): the fifth argument `aux` = { cols: { colId: { xp:
// {skill: XP per unit}, luck: Luck XP per unit (the Lucky Stamp, taskQueue.js), log: {key: Λ per unit}, uses: {pool: units drawn per unit} } }, pools: { pool: { trackId: units
// per hour, made − used (a track that consumes the pool has a negative entry) } }, stock: { pool: units held }, rows: {
// rowId: { tracks: { trackId: coef }, cols: { colId: coef }, eq?: true } } } (every part optional) adds a variable c_j ≥
// 0 per column (units made in the stretch, primal cost 0), a balance row per pool, and a general linear row per aux.rows
// entry:
//   minimise Σ h_i  subject to  Σ_i h_i rate_i[k] + Σ_j c_j G_j[k] ≥ need[k]   (every requirement k)
//                               Σ_i h_i S_i[p]   − Σ_j c_j U_j[p] ≥ −stock_p  (every pool p: no more used than made + held)
//                               Σ_i h_i R_i[q]   + Σ_j c_j V_j[q] ≥ 0 (or = 0) (every row q; R, V of any sign)
//                               h ≥ 0, c ≥ 0,
// with S_i[p] = made_i[p] − used_i[p] of any sign (Task 7i: a gathering track makes raws, a processing track on real
// input uses them; simulate.js materialAux, rates.js PROCESS_PAIRS). A pool is a row when a usable column or a track
// draws on it (a pool nothing draws on can't bind). An equality row is two rows (itself and its negation). Inside the
// solver a pool is a row like any other (S, −U); each row is scaled by its largest |coefficient| (a pool by its largest
// |track coefficient|, which is its best supply when no track draws, as before; by its columns' when no track has one).
// A track that draws on a pool with no stock and no other live track supplying it can only be 0 (its row admits
// nothing else), so it is left out before the solve (liveTracks; repeated, since it supplies nothing either): a
// requirement only such tracks give is `infeasible`, not an unbounded dual.
// Treasure chests (simulate.js, scrolls.js) use cols and rows: a chest of tier t is one column giving its loot's Λ and
// its Discover XP, and the rows (scrolls.queueRows) hold the columns to the Treasure Scroll queue's chests for the
// split (Task 7h, Ruling AE: the LP cannot send Discover's steps to a tier; the game lands them on a random held
// scroll). Directed scroll trips (Task 7h2, Ruling AP) are tracks ('trip:t<k>') with no rate of their own and a
// coefficient in those rows only: hours of the split like any track's (they count toward the finish and sort after the
// skill ids in the canonical tie-break), so nothing here changes for them. The pools carry the material flow (Task 7i: raws made by gathering and used by processing, stock the bank's;
// simulate.js materialAux) next to them, and simulate's last-resort chest relaxation.
// G, U ≥ 0. A column is used only when every pool it draws on has stock or a live supplying track (otherwise it is 0 and
// is dropped); a column in aux.rows only is always used. A general row with a live track's coefficient is kept even when
// no column is usable (food.js: a fight with nothing to eat is held at 0 by its row; an unbounded dual that prices a
// 'food:' row names the requirement as `infeasible` with `foodShort`). A requirement is supplied when a track or a usable column gives
// it some (a row that pins a column to 0 can then leave the LP infeasible: `error`). `production` in the result is c_j
// per hour of the split (c_j / T): chests of tier t per hour.
//
// It solves the dual instead:  maximise Σ need[k] · y_k − Σ_p stock_p · z_p  subject to
//   Σ_k rate_i[k] · y_k + Σ_p S_i[p] · z_p ≤ 1   for every track i,
//   Σ_k G_j[k] · y_k   − Σ_p U_j[p] · z_p ≤ 0   for every column j,      y, z ≥ 0
// (a general row q is one more z_q, with R_i[q] in the track rows and V_j[q] in the column rows, objective 0).
// The origin is feasible there (every right-hand side is 1 or 0, whatever the signs of S), so one simplex phase from
// the slack basis is still enough: a column's row starts degenerate (right-hand side 0), which the lexicographic ratio
// test handles like any tie. The stock (Task 7i) is only in the objective: a pool's z_p has objective −stock_p ≤ 0 (0
// for a pool with no stock and for every general row), so the constraints, the feasible origin and the perturbation
// below are exactly as without it; z_p enters the basis only once the requirements' prices make it pay (a pool whose
// raws bind). The primal hours and units are the final basis's shadow prices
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
// Warm start: the dual's constraints depend only on the rates, and `need` and the stock are only its objective. So an
// optimal basis from an earlier call with the same tracks, rates, requirement keys and production columns, pools and
// rows (with the same coefficients) is still feasible, whatever the stock (as long as the same tracks are live: a pool
// running out of stock with no supplier drops its drawing tracks, a new shape and a cold start); the solver recomputes the
// reduced costs for the new objective and carries on from there (often with no pivots at all). Pass the previous
// result's `basis` as the third argument. The basis object is opaque and is reused in place (its buffers are
// overwritten), and it is ignored, with a cold start, when it does not fit the call.
//
// Hinted cold start (Task S1, Ruling AQ): in a simulation almost every cold start is the previous programme with its
// rates moved a little (a collection-log entry raises the collector share, which is in every rate) or with a row or a
// track more or less; keeping a crossed requirement's row at need 0 would keep the keys but not the coefficients, so
// the tableau can't be carried over either way. What does carry over is which columns were basic: the basis keeps the
// keys of the last optimum's basic columns (`hint`), and a cold start brings those in first, while any of them still
// prices out, before it goes back to Dantzig's rule. Every pivot is an ordinary one (an entering column with a
// positive reduced cost, the lexicographic ratio test), so the solve ends on the same perturbed optimum, the unique
// canonical split, whatever the hint: it changes the number of pivots, never the answer.
//
// Presolve (Task S1): before the solve, a requirement only one track supplies becomes a lower bound on that track's
// hours, and requirements whose rows are multiples of one another become one row (see presolve below). Both are
// exact, and the answer is read from the full programme at the vertex found (canonical: it depends only on the
// vertex's support and tight rows), so it has the bits of the solve without the presolve: pruning tracks, which can
// turn a two-supplier row into a single-supplier one, still changes nothing. allocate(…, { noPresolve: true }) (sixth
// argument, tests) solves the full programme.
//
// Prices (Task DP): the result's `prices` = { xp: { skill: h per XP }, luck: h per Luck XP, gold: h per gold, log: {
// key: h per unit of Λ }, pool: { name: h per unit of stock }, row: { rowId: h per unit } } are this split's dual
// values, unscaled: hours of the remaining plan per unit, at the margin, in this stretch's split. Three sign
// conventions, by kind (T the finish):
//   xp, luck, gold, log:  +dT/d(need)   ≥ 0: the hours one more unit still to earn costs (one unit less saves them);
//   pool:                 −dT/d(stock)  ≥ 0: the hours one more unit held in the bank saves;
//   row:                  +dT/d(rhs):   the hours raising the row's right-hand side by one costs, for Σ ≥ rhs (≥ 0) or
//                         Σ = rhs (either sign: negative when a larger right-hand side saves hours), at rhs = 0 with
//                         the row as written in aux.rows (Σ = tracks' and columns' coefficients times hours and units).
// They are the optimum of the dual above, so Σ need⁺ · price − Σ stock · price = finish and no track's
// hour is worth more than an hour (Σ rate · price ≤ 1, with equality on every track that gets time). A requirement
// with no need left is priced 0, and zero entries are left out of the maps. With the presolve on they are still the
// full programme's duals: the rows it took out get theirs back (fullDuals, with the proof), with no second solve.
// Where the dual optimum is not unique (a degenerate split: more tight requirements than tracks with time) the
// vector returned is one valid optimum; a price is then exact for a small change in one direction only (the finish
// is piecewise linear in the needs, and such a point is a kink). A general row and a pool with no stock are the
// usual place for it: their right-hand side is 0, so the row is tight with nothing behind it whenever what it joins
// gets no hours or units (a degenerate split), and the objective does not see their dual (coefficient 0), so nothing
// in the solve tells two such optima apart. Their price can then be one-sided, and which optimum comes back depends
// on the basis the solve ended on, so on the warm start's history too: a warm and a cold solve of the same call can
// return different prices for them (and with them for the requirements they trade against), both valid, with the
// same finish and shares. A consumer must not take such a price as two-sided or as stable from step to step without
// checking. `poolPrices` is the older reading of the pool and
// row columns alone (rows under their 'r:' keys), kept for its callers; `prices.pool` has the same values.
//
// Round-off and the ratio test (Task SB): the pivots are floating point, so a tableau entry that is exactly 0 carries
// round-off, and the ratio test reads an entry as positive when it is above 1e-12 (pivTol). Round-off above that in a
// row whose right-hand side is 0 wins the ratio test at ratio 0, and a pivot on it divides the row by noise: the basis
// it leaves is singular ('singular basis'), or the solve runs on to a point that is not the optimum, or to a ray that
// is not one. Such rows are the rule, not the exception, when tracks come in variants that draw on a stock-only pool
// in proportion to what they gain (a ':tpK' track is its base track × f with (f − 1) · k charges per hour, the same k
// for a tier): the pool's price at which a variant and its base are worth the same is 1 / k for every pair at once,
// so every pair's dual rows tie there, each tie leaves a row at right-hand side 0 with exact zeros in it, and a small
// pivot or a column scaled up (a pool only columns draw on) multiplies their round-off past 1e-12. So a pivot element
// below DOUBT (1e-7) of its column's largest entry is never taken from a tableau that has been pivoted: the tableau
// is first rebuilt from the scaled rates and the current basis (refactor: B⁻¹ [A I] and B⁻¹ b by one elimination),
// the reduced costs are recomputed, and the iteration is made again on it. Exact: the rebuilt tableau is the same
// mathematical tableau of the same basis (in exact arithmetic it is equal to the pivoted one entry for entry), so
// the rule changes no pivot the exact method would make and adds none; DOUBT decides only when the arithmetic is
// redone, never what the answer is, and any value of it gives the same perturbed optimum. What it buys is that the
// 1e-12 reading is made on entries one elimination from the data (round-off near 1e-15) wherever it can matter: a
// pivot element born of round-off is small against its column, so it is doubted, and after the rebuild it reads as
// the 0 it is. A warm basis's tableau counts as pivoted until it is rebuilt (cleanAt).
//
// A rebuilt tableau has round-off of its own, and it is not always near 1e-15: where B⁻¹ has entries of 1e4 and more
// (a programme with some hundreds of the task queue's cut rows, a real account at levels 40 to 60) a true 0 reads
// 2e-12 straight after the rebuild, is taken, and the solve ends on a basis that is singular or on a point that is
// not the optimum with no error (measured: 73 of that account's 251 solves failed the optimality certificate of
// test/sim-allocate-roundoff.test.js). So a doubted element of a tableau just rebuilt is compared with a bound on
// its own round-off, proved from the rebuild's residual (entryBound): an element the bound reaches cannot be told
// from 0 by this arithmetic and is read as 0, and the ratio test is made again. An element above its bound is
// positive in exact arithmetic too and is taken as before. The cold start's tableau is the rates themselves (no
// round-off, no bound needed).
//
// Requirement keys are every skill named in need.xp, every key of need.log, plus luck and gold, whatever their values,
// so a skill reaching its goal (need ≤ 0, objective 0) does not change the key; such a requirement is always met and
// cannot change the optimum (its coefficients are ≥ 0). A pool's right-hand side −stock is kept as it is (its
// coefficients have both signs). Unknown tracks are ignored, and tracks may overshoot any goal (a skill past its goal still gets time when
// its track is the best source of Luck XP or gold).
//
// It never throws on numeric trouble: a non-finite need, a pivot cap or an unbounded dual comes back as
// { shares: {}, finish: null, error: '<reason>' }. An unbounded dual is an infeasible primal; when the ray that shows
// it prices a material pool with stock (a finite stock too small for what only it can feed: Task 7i fix 1, M4), it
// comes back as { shares: {}, finish: null, infeasible: [the requirements the ray prices], stockShort: [those pools] }
// instead (unbounded).

const MAX_PIVOTS = 10000;
/** Counters for benchmarks (never read by the solver): solves, cold starts, pivots and tableau rebuilds since the last reset. */
export const allocateStats = { solves: 0, cold: 0, pivots: 0, presolved: 0, hinted: 0, refactors: 0, grown: 0, careful: 0, noise: 0 };
const SINGULAR = /^singular basis/;
// (Measured 8 Dec 2026 on the real account's fourth stage, skills at 40 to 60, 463 rows: the first solve took a
// pivot of 1.8e-12 from a tableau just rebuilt, in a column whose largest entry is 4e4: the rebuild's own round-off,
// read as positive by the fixed 1e-12. The round-off bound on a rebuilt tableau's doubted elements (header) now stops
// that pivot, and that stage solves without this second solve; it stays as the answer to a singular basis reached
// some other way.)
const CAREFUL_EVERY = 256; // pivots between rebuilds, at most, on the careful second solve (allocate)
const CAREFUL_DOUBT = 1e-4; // its doubt: a pivot element below this of its column's largest is re-derived first, and the tableau rebuilt after it
let careful = 0; // > 0 while that solve runs
const DOUBT = 1e-7; // a pivot element below this, of its column's largest entry, is re-derived first (header: round-off)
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
    this.cleanAt = 0; // this.pivots when the tableau was last built from the rates (cold start or refactor)
    this.inv = null; // the last rebuild's inverse block and its round-off bound (refactor, entryBound)
    this.invAt = -1; // this.pivots at that rebuild: the tableau is the rebuilt one while they are equal
    this.hint = null; // keys of the columns basic at the last optimum (solveLP)
    this.hintAt = -1; // this.pivots when `hint` was last written (the basis has not moved since: the hint stands)
    this.struct = null; // the presolved programme's structure the tableau was built from (presolve), or null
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

// Later credit (stages.js): what a unit made in this programme and not needed by it is worth afterwards, in hours.
//   { luck: hours per Luck XP, gold: hours per gold, goldPool: the gold pool's name }
// While it is set (withLater), every programme solved is the same programme with two more ways to meet two more needs:
//   Luck XP:  need.luck is raised by N and a track LATER_LUCK makes 1 / luck Luck XP an hour (nothing else), so Luck
//             XP made by the real tracks replaces that track's hours at `luck` hours each;
//   gold:     a need LATER_GOLD of H is met by the track LATER_HOURS (1 an hour) or by the column LATER_GOLD, which
//             turns 1 gold of the pool into `gold` of it, so gold left in the pool replaces hours at `gold` each.
// The optimum then minimises (real hours − luck · Luck XP made − gold · gold left), exactly, as long as both tracks
// get hours (N and H are larger than what the real tracks can cover: checked on the result, and raised 16-fold and
// solved again when not). The result is given for the real tracks alone: finish is their hours, shares and
// production are per hour of them, the two tracks and the need are taken out, and `net` is the objective less the
// constants (real hours − the credits: what to compare between two programmes).
export const LATER_LUCK = 'later:luck', LATER_HOURS = 'later:hours', LATER_GOLD = 'later:gold';
let later = null;
/** Runs fn with the later credit set (null: none). */
export function withLater(credit, fn) {
  const was = later;
  later = credit && (credit.luck > 0 || credit.gold > 0) ? credit : null;
  try { return fn(); } finally { later = was; }
}

export function allocate(tracks, need, warm, logRates, aux, opts) {
  if (!later) return allocateOne(tracks, need, warm, logRates, aux, opts);
  const L = later.luck > 0 ? later.luck : 0, G = later.gold > 0 && later.goldPool ? later.gold : 0;
  for (let size = later.size || 1e4; ; size *= 16) {
    // N and H: `size` hours of each track
    const t2 = { ...tracks }, n2 = { ...need, xp: { ...((need && need.xp) || {}) } };
    let a2 = aux;
    if (L) { t2[LATER_LUCK] = { known: true, hours: 1, xp: {}, luckXp: 1 / L, gold: 0, drops: [] }; n2.luck = (need && need.luck > 0 ? need.luck : 0) + size / L; }
    if (G) {
      t2[LATER_HOURS] = { known: true, hours: 1, xp: { [LATER_GOLD]: 1 }, luckXp: 0, gold: 0, drops: [] };
      n2.xp[LATER_GOLD] = size;
      a2 = { ...(aux || {}), cols: { ...((aux && aux.cols) || {}), [LATER_GOLD]: { xp: { [LATER_GOLD]: G }, uses: { [later.goldPool]: 1 } } } };
    }
    const r = allocateOne(t2, n2, warm, logRates, a2, opts);
    if (!r || typeof r.finish !== 'number' || !(r.finish > 0)) return r;
    const sL = L ? r.shares[LATER_LUCK] || 0 : 0, sG = G ? r.shares[LATER_HOURS] || 0 : 0;
    if (((L && !(sL > 0)) || (G && !(sG > 0))) && size < 1e12) { warm = r.basis || warm; continue; }
    const real = 1 - sL - sG, F = r.finish * real;
    const shares = {}, production = {};
    for (const id in r.shares) if (id !== LATER_LUCK && id !== LATER_HOURS) shares[id] = real > 0 ? r.shares[id] / real : 0;
    for (const j in r.production) if (j !== LATER_GOLD) production[j] = real > 0 ? r.production[j] / real : 0;
    const prices = { ...r.prices, xp: { ...r.prices.xp } };
    delete prices.xp[LATER_GOLD];
    return { ...r, shares, production, prices, finish: F, net: r.finish - (L ? size : 0) - (G ? size : 0), later: { luckHours: sL * r.finish, goldHours: sG * r.finish, size } };
  }
}

function allocateOne(tracks, need, warm, logRates, aux, opts) {
  const ids = liveTracks(Object.keys(tracks || {}).filter(id => tracks[id] && tracks[id].known).sort(), aux);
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

  // The warm basis's presolve structure, when this call's tracks, keys and coefficients are exactly the ones it was
  // read from (see presolve): what depends on the coefficients alone is then taken from it.
  const usePre = !(opts && opts.noPresolve);
  const kept = usePre && warm instanceof Basis && warm.struct && sameStruct(warm.struct, ids, n, a, c, raw, X, cand) ? warm.struct : null;

  // Each candidate's best rate (tracks and usable columns); drop the ones nobody supplies (infeasible if needed).
  let reqs = [], best = [], from = [];
  const infeasible = [];
  let anyNeed = false;
  if (kept) {
    best = kept.best; from = kept.from;
    for (let q = 0; q < from.length; q++) { const r = cand[from[q]]; reqs.push(r); if (r.need > 0) anyNeed = true; }
    for (const k of kept.unsupplied) if (cand[k].need > 0) infeasible.push(cand[k].name);
  } else for (let k = 0; k < c; k++) {
    let mx = 0;
    for (let i = 0; i < n; i++) if (raw[i * c + k] > mx) mx = raw[i * c + k];
    for (let j = 0; j < a; j++) if (X.G[j * c + k] > mx) mx = X.G[j * c + k];
    if (mx > 0) { reqs.push(cand[k]); best.push(mx); from.push(k); if (cand[k].need > 0) anyNeed = true; }
    else if (cand[k].need > 0) infeasible.push(cand[k].name);
  }
  if (infeasible.length) return { shares: {}, finish: null, infeasible };
  if (!anyNeed) return { shares: {}, finish: 0, production: {}, prices: { xp: {}, luck: 0, gold: 0, log: {}, pool: {}, row: {} } };
  const lp = { ids, n, a, c, raw, X, reqs, best, from, mReq: reqs.length };
  // Presolved first (exact: see presolve). When the presolved programme has no optimum (an unbounded dual: some
  // requirement can't be met) the full one is solved instead, so the answer (which requirements, which pools) is the
  // one it always was.
  if (usePre) {
    const pre = presolve(lp, cand, kept);
    if (pre) {
      const r = solveLP(lp, warm, pre);
      if (r.finish !== null) return r;
    }
  }
  const r = solveLP(lp, warm, null);
  if (!r.error || !SINGULAR.test(r.error)) return r;
  // Round-off made a basis singular (header: round-off and the ratio test). The same programme again from the slack
  // basis, with the tableau rebuilt from the rates around every pivot on an element small against its column (the pivots
  // whose multipliers magnify round-off) and every CAREFUL_EVERY pivots at most: the same method (a rebuild changes no
  // pivot the exact method would make), with far less round-off carried.
  allocateStats.careful++;
  careful = CAREFUL_EVERY;
  try { return solveLP(lp, null, null); } finally { careful = 0; }
}

// Presolve (Task S1, Ruling AQ): two reductions of the requirement rows, both exact, so the split, the finish and the
// production are the full programme's (to round-off; tested against it as the oracle).
//  - A requirement only one track supplies (one nonzero among the tracks, none among the production columns) is a
//    lower bound on that track's hours: rate · h_i ≥ need ⟺ h_i ≥ need / rate. The track's bound L_i is the largest of
//    them (a need ≤ 0 gives none). With h_i = L_i + h'_i, h' ≥ 0, every other row keeps its coefficients and its
//    right-hand side loses what the bound hours already give: need_k − Σ_i L_i rate_i[k] for a requirement (≤ 0: met
//    by the bounds alone, and then it holds for every h' ≥ 0 as before), and −stock_p − Σ_i L_i S_i[p] for a pool or
//    row (of either sign: the bound hours of a track that draws on a pool must be fed by the others). The objective
//    is Σ L + Σ h'. The map h ↔ h' shifts the feasible set, so the optimal face and its lexicographic maximum
//    (the canonical split) are the same.
//  - Requirements whose coefficients are multiples of one another over every track and column (a pet's or tool's Λ is
//    its skill's XP ÷ a constant; a monster's rares are its kills ÷ their odds) are one row: Σ a_i h_i ≥ need_k / c_k
//    for each k, so the largest right-hand side is the row and the rest follow from it. Scaled by its best rate each
//    such row has the same coefficients, and the merged row's (scaled) need is the largest of theirs. "The same" is to
//    PARALLEL_TOL relative on every entry: a rate divided by a constant and scaled back differs from the rate in its
//    last bits, which is the round-off the rates carry anyway. The first row of a class (in the requirement order)
//    gives the merged row its coefficients and its key.
//
// The reductions themselves (which rows are single-supplier, which are one class) depend only on the coefficients, not
// on the needs or the stock; the bounds, the right-hand sides and the merged rows' needs depend on those too. So the
// work is in two parts: the structure (presolveStruct: read from the rates alone, kept on the warm basis as
// `struct` with the rates it was read from), and the needs' part, done on every call. A call whose tracks,
// requirement keys and coefficients are exactly the kept structure's (sameStruct: every number compared, no
// tolerance) reuses it, which is what a warm start is: the same rates, new needs. A reused structure is the one this
// call would have built (same inputs, same arithmetic), so nothing in the answer can tell the two apart. allocate
// makes the comparison (before it works out which requirements are supplied, which the structure also holds) and
// passes the structure as `kept` when it fits.
// Returns { st (the structure), hit (it was the warm basis's), L (n), obj (the merged rows' scaled needs, one per
// st.rep), stock (P, adjusted), bind (n) and pick (one per st.rep): the rows the bounds and the merged needs come
// from, for the prices (fullDuals) }, or null when there is nothing to reduce.
const PARALLEL_TOL = 1e-13;
const DUST = 1e-15; // of the largest track's hours: below what a solve resolves (solveLP)
function presolveStruct({ ids, n, a, c, raw, X, reqs, best, from, mReq }, cand) {
  const single = new Uint8Array(mReq), first = new Int32Array(mReq), last = new Int32Array(mReq), nnz = new Int32Array(mReq);
  const singleK = [], singleTrack = [];
  let removed = 0;
  for (let k = 0; k < mReq; k++) {
    const col = from[k];
    let cnt = 0, f = -1, l = -1;
    for (let i = 0; i < n; i++) if (raw[i * c + col] > 0) { cnt++; if (f < 0) f = i; l = i; }
    let cols = 0;
    for (let j = 0; j < a; j++) if (X.G[j * c + col] > 0) { cols++; if (f < 0) f = n + j; l = n + j; }
    first[k] = f; last[k] = l; nnz[k] = cnt + cols;
    if (cnt === 1 && !cols) { single[k] = 1; removed++; singleK.push(k); singleTrack.push(f); }
  }
  // the classes of rows with the same scaled coefficients
  const classes = [], buckets = new Map();
  const same = (k, r) => {
    // the bucket key is a hash (it collides once a span ends at column 1,024 or later), so the spans and counts are
    // compared here: rows with different spans or counts are never one class
    if (first[k] !== first[r] || last[k] !== last[r] || nnz[k] !== nnz[r]) return false;
    const ck = from[k], cr = from[r], bk = best[k], br = best[r];
    for (let i = first[k]; i <= last[k]; i++) {
      const x = i < n ? raw[i * c + ck] / bk : X.G[(i - n) * c + ck] / bk, y = i < n ? raw[i * c + cr] / br : X.G[(i - n) * c + cr] / br;
      if (x !== y && !(Math.abs(x - y) <= PARALLEL_TOL * Math.max(x, y))) return false;
    }
    return true;
  };
  for (let k = 0; k < mReq; k++) {
    if (single[k]) continue;
    const sig = first[k] * 1048576 + last[k] * 1024 + (nnz[k] & 1023);
    let list = buckets.get(sig), hit = null;
    if (!list) buckets.set(sig, list = []);
    for (const e of list) if (same(k, e[0])) { hit = e; break; }
    if (hit) { removed++; hit.push(k); }
    else { const e = [k]; list.push(e); classes.push(e); }
  }
  if (!removed) return null;
  const P = X.pools.length;
  return {
    // what it was read from (sameStruct). raw is allocate's scratch, so a copy; X's arrays are made per call (or are
    // NO_AUX's, never written), so they are kept as they are.
    n, a, c, P, mReq, ids: ids.slice(), keys: cand.map(r => r.key), raw: raw.slice(0, n * c), X,
    // allocate's supplied requirements (their candidate columns and best rates; its own arrays, made per call) and
    // the candidates nobody supplies
    from, best, unsupplied: cand.map((r, k) => k).filter(k => !from.includes(k)),
    // the reductions
    removed, single, singleK: Int32Array.from(singleK), singleTrack: Int32Array.from(singleTrack),
    rep: Int32Array.from(classes, e => e[0]), classes: classes.map(e => Int32Array.from(e)),
    members: classes.map(e => e.map(k => reqs[k].key)),
    full: null, // the full programme's scaled rows (fullSystem), built at the first canonical read
  };
}
// Whether the structure `st` was read from exactly this call's programme: the same live tracks, candidate
// requirements, rates and production columns, pools and rows, every coefficient bit for bit (the needs and the stock
// are not part of it).
function sameStruct(st, ids, n, a, c, raw, X, cand) {
  const P = X.pools.length;
  if (st.n !== n || st.a !== a || st.c !== c || st.P !== P) return false;
  for (let i = 0; i < n; i++) if (st.ids[i] !== ids[i]) return false;
  for (let k = 0; k < c; k++) if (st.keys[k] !== cand[k].key) return false;
  const r0 = st.raw;
  for (let q = 0, e = n * c; q < e; q++) if (r0[q] !== raw[q]) return false;
  const Y = st.X;
  if (Y === X) return true;
  for (let j = 0; j < a; j++) if (Y.cols[j] !== X.cols[j]) return false;
  for (let p = 0; p < P; p++) if (Y.pools[p] !== X.pools[p] || Y.bestS[p] !== X.bestS[p]) return false;
  for (let q = 0, e = a * c; q < e; q++) if (Y.G[q] !== X.G[q]) return false;
  for (let q = 0, e = a * P; q < e; q++) if (Y.U[q] !== X.U[q]) return false;
  for (let q = 0, e = n * P; q < e; q++) if (Y.S[q] !== X.S[q]) return false;
  return true;
}
function presolve(lp, cand, kept) {
  const hit = !!kept;
  const st = kept || presolveStruct(lp, cand);
  if (!st) return null;
  const { n, c, raw, X, reqs, best, from, mReq } = lp;
  const L = new Float64Array(n), { single, singleK, singleTrack, classes } = st;
  // bind[i]: the requirement that gives track i its bound (the first of the largest, in requirement order), or −1
  const bind = new Int32Array(n).fill(-1);
  let anyL = false;
  for (let q = 0; q < singleK.length; q++) {
    const k = singleK[q], f = singleTrack[q];
    if (reqs[k].need > 0) { const b = reqs[k].need / raw[f * c + from[k]]; if (b > L[f]) { L[f] = b; bind[f] = k; anyL = true; } }
  }
  // what the bound hours already give
  const P = X.pools.length, stock = X.stock.slice();
  let given = null;
  if (anyL) {
    given = new Float64Array(mReq);
    for (let i = 0; i < n; i++) {
      const h = L[i];
      if (!(h > 0)) continue;
      for (let k = 0; k < mReq; k++) if (!single[k]) { const v = raw[i * c + from[k]]; if (v > 0) given[k] += h * v; }
      for (let p = 0; p < P; p++) { const v = X.S[i * P + p]; if (v) stock[p] += h * v; }
    }
  }
  // a merged row's scaled need: the largest of its members'
  // pick[q]: the member whose need it is (the first of the largest, in requirement order), or −1 when none is left
  // (every member met by the bound hours or already met)
  const obj = new Float64Array(classes.length), pick = new Int32Array(classes.length);
  for (let q = 0; q < classes.length; q++) {
    const cl = classes[q];
    let o = 0, pk = -1;
    for (let w = 0; w < cl.length; w++) {
      const k = cl[w], left = given ? reqs[k].need - given[k] : reqs[k].need, v = left > 0 ? left / best[k] : 0;
      if (v > o) { o = v; pk = k; }
    }
    obj[q] = o; pick[q] = pk;
  }
  allocateStats.presolved += st.removed;
  return { st, hit, L, obj, stock, bind, pick };
}

// The programme `lp` (allocate's rates, requirements and production columns), presolved by `pre` or in full (pre
// null), solved from the warm basis when it fits.
function solveLP(lp, warm, pre) {
  const { ids, n, a, c, raw, X, from } = lp;
  const P = X.pools.length;
  // the requirement columns of this solve: the presolved classes, or every supplied requirement
  let reqs, best, src, objReq, members = null;
  if (pre) {
    const rep = pre.st.rep, q = rep.length;
    reqs = new Array(q); best = new Array(q); src = new Array(q); objReq = pre.obj; members = pre.st.members;
    for (let w = 0; w < q; w++) { const k = rep[w]; reqs[w] = lp.reqs[k]; best[w] = lp.best[k]; src[w] = from[k]; }
  } else {
    reqs = lp.reqs.slice(); best = lp.best.slice(); src = from; objReq = reqs.map((r, k) => (r.need > 0 ? r.need / best[k] : 0));
  }
  const L = pre ? pre.L : null, stock = pre ? pre.stock : X.stock;
  const mReq = reqs.length;
  // the pools are dual columns after the requirements, objective 0, scaled by their best supply
  for (let p = 0; p < P; p++) { reqs.push({ name: X.pools[p], key: 'p:' + X.pools[p], kind: 'pool', need: -stock[p] }); best.push(X.bestS[p]); }
  const m = reqs.length, N = n + a, W = m + N;
  // the dual objective per column (scaled): a requirement's need (≤ 0 counts as 0: its row then holds for every h ≥ 0),
  // a row's right-hand side as it is (−stock on a material pool, 0 otherwise)
  const obj = new Float64Array(m);
  for (let k = 0; k < m; k++) obj[k] = k < mReq ? objReq[k] : reqs[k].need ? reqs[k].need / best[k] : 0;

  // Scaled dual rows: y_k = z_k / best[k], so every track entry is in [0, 1] and the objective is in hours. Rows are
  // the tracks, then the aux columns (right-hand side 0: their primal cost is 0); pool entries are a track's supply
  // and minus a column's use.
  // When the presolve reused the warm basis's own structure (pre.hit: this call's tracks, keys and coefficients are
  // bit for bit the ones its tableau was built from), the rows are the basis's S.A already: they are not built or
  // compared again.
  let S = warm instanceof Basis ? warm : null;
  const kept = !!pre && pre.hit && S.struct === pre.st && S.n === N && S.m === m && S.tracks === n && S.pivots < REFRESH_PIVOTS;
  let hot = kept;
  let A = null;
  if (!kept) {
    if (scratchA.length < N * m) scratchA = new Float64Array(2 * N * m);
    A = scratchA;
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < mReq; k++) A[i * m + k] = raw[i * c + src[k]] / best[k];
      for (let p = 0; p < P; p++) A[i * m + mReq + p] = X.S[i * P + p] / best[mReq + p];
    }
    for (let j = 0; j < a; j++) {
      const r = (n + j) * m;
      for (let k = 0; k < mReq; k++) A[r + k] = X.G[j * c + src[k]] / best[k];
      for (let p = 0; p < P; p++) A[r + mReq + p] = X.U[j * P + p] / best[mReq + p];
    }

    // Reuse the warm basis when it was built from the same ids, keys and scaled rates.
    hot = !!S && S.n === N && S.m === m && S.tracks === n && S.pivots < REFRESH_PIVOTS;
    if (hot) {
      for (let i = 0; i < n && hot; i++) if (S.ids[i] !== ids[i]) hot = false;
      for (let j = 0; j < a && hot; j++) if (S.ids[n + j] !== AUX + X.cols[j]) hot = false;
      for (let k = 0; k < m && hot; k++) if (S.keys[k] !== reqs[k].key) hot = false;
      for (let q = 0; q < N * m && hot; q++) if (S.A[q] !== A[q]) hot = false;
    }
    // Grown (Task S2): the warm basis's programme with dual columns added or taken out (requirements or rows came or
    // went: the task queue's cuts, taskQueue.allocateQueued) and nothing else changed: the same tracks and production
    // columns in the same order, every column the two share with bit for bit the same scaled entries, and no column
    // that left basic in the warm basis. Its tableau is then carried over: a shared column as it stands, the slack
    // block (B⁻¹) as it stands, a new column as B⁻¹ times its scaled entries (what the pivots would have made of it),
    // the basis and right-hand side as they are. That is the tableau of the same basis for the new programme (the
    // dual's rows are the same rows with other columns), still feasible (the right-hand side has not moved) with its
    // rows still lexicographically positive (they start with the right-hand side and the slack block, both kept), so
    // the method goes on from it as from any of its own tableaus: the optimum it reaches is the programme's, and the
    // split is read from the final basis afresh (canonical), as after a cold start.
    if (!hot && S && S.n === N && S.tracks === n && S.m !== undefined && S.pivots < REFRESH_PIVOTS) {
      let ok = true;
      for (let i = 0; i < n && ok; i++) if (S.ids[i] !== ids[i]) ok = false;
      for (let j = 0; j < a && ok; j++) if (S.ids[n + j] !== AUX + X.cols[j]) ok = false;
      if (ok) {
        const om = S.m, oW = om + N, at = new Map();
        for (let k = 0; k < om; k++) at.set(S.keys[k], k);
        const map = new Int32Array(m), back = new Int32Array(om).fill(-1);
        let shared = 0;
        for (let k = 0; k < m && ok; k++) {
          const o = at.get(reqs[k].key);
          map[k] = o === undefined ? -1 : o;
          if (o === undefined) continue;
          back[o] = k; shared++;
          for (let i = 0; i < N; i++) if (S.A[i * om + o] !== A[i * m + k]) { ok = false; break; }
        }
        for (let i = 0; i < N && ok; i++) { const b = S.basic[i]; if (b < om && back[b] < 0) ok = false; }
        if (ok && shared) {
          const G = new Basis(N, m), oT = S.T, T2 = G.T;
          G.tracks = n;
          for (let i = 0; i < N; i++) G.ids[i] = S.ids[i];
          for (let k = 0; k < m; k++) G.keys[k] = reqs[k].key;
          G.A.set(A.subarray(0, N * m));
          // (a new column is B⁻¹ times its rates: summed over its nonzero rates alone, the terms left out are exact zeros)
          const newK = [], nzAt = [0], nzR = [];
          for (let k = 0; k < m; k++) if (map[k] < 0) { newK.push(k); for (let r = 0; r < N; r++) if (A[r * m + k] !== 0) nzR.push(r); nzAt.push(nzR.length); }
          for (let i = 0; i < N; i++) {
            const row = i * W, orow = i * oW;
            for (let k = 0; k < m; k++) if (map[k] >= 0) T2[row + k] = oT[orow + map[k]];
            for (let z = 0; z < newK.length; z++) {
              const k = newK[z];
              let v = 0;
              for (let y = nzAt[z]; y < nzAt[z + 1]; y++) { const r = nzR[y], inv = oT[orow + om + r]; if (inv !== 0) v += inv * A[r * m + k]; }
              T2[row + k] = v;
            }
            for (let r = 0; r < N; r++) T2[row + m + r] = oT[orow + om + r];
            const b = S.basic[i];
            G.basic[i] = b < om ? back[b] : m + (b - om);
            G.rhs[i] = S.rhs[i];
          }
          // the tableau has been pivoted (S.pivots of them) and is not one just built: cleanAt stays behind unless the
          // warm one was clean and unpivoted since
          G.pivots = S.pivots; G.cleanAt = S.cleanAt; G.hint = S.hint ? new Set(S.hint) : null; G.hintAt = -1;
          S = G; hot = true;
          allocateStats.grown++;
        }
      }
    }
  }
  allocateStats.solves++;
  // The columns that were basic at the warm basis's optimum, by key, when that basis can't be reused as it is (a
  // rate moved, or a track or requirement came or went): the cold start below brings those in first.
  let hint = null;
  if (!hot) {
    allocateStats.cold++;
    if (S && S.hint && S.hint.size) {
      hint = [];
      for (let k = 0; k < m; k++) {
        if (k < mReq && members) { for (const key of members[k]) if (S.hint.has(key)) { hint.push(k); break; } }
        else if (S.hint.has(reqs[k].key)) hint.push(k);
      }
      if (hint.length) allocateStats.hinted++; else hint = null;
    }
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
    S.cleanAt = 0;
    S.invAt = -1;
    S.hintAt = -1;
  }
  // the structure the tableau's rows were built from (here, or the same rows on an earlier call)
  S.struct = pre ? pre.st : null;
  const T = S.T, rhs = S.rhs, basic = S.basic, rc = S.rc;

  // Reduced costs for this objective: rc_j = c_j − Σ_i c_basic(i) · T[i][j]; c is 0 on slacks and pools.
  let cmax = 0;
  for (let j = 0; j < m; j++) if (obj[j] > cmax) cmax = obj[j];
  const cB = new Float64Array(N);
  const price = () => {
    for (let j = 0; j < W; j++) rc[j] = j < m ? obj[j] : 0;
    for (let i = 0; i < N; i++) cB[i] = basic[i] < m ? rc[basic[i]] : 0;
    for (let i = 0; i < N; i++) {
      const c = cB[i];
      if (c === 0) continue;
      const row = i * W;
      for (let j = 0; j < W; j++) rc[j] -= c * T[row + j];
    }
    for (let i = 0; i < N; i++) rc[basic[i]] = 0;
  };
  price();

  const eps = 1e-12 * cmax;
  const pivTol = 1e-12;
  const tied = [];
  let redo = false;
  for (let it = 0; ; it++) {
    if (it > MAX_PIVOTS) return fail('simplex did not converge in ' + MAX_PIVOTS + ' pivots');
    // (the careful second solve, allocate: the tableau is rebuilt after `careful` pivots at most, and straight after
    // a pivot on an element small against its column, whose multipliers are what magnify round-off)
    if (careful && (redo || S.pivots - S.cleanAt >= careful)) {
      if (!refactor(S, N, m, n)) return fail('singular basis (numerical trouble)');
      allocateStats.refactors++;
      price();
      redo = false;
    }
    // Entering column: Dantzig (largest reduced cost); the lexicographic ratio test alone prevents cycling. While
    // hinted columns still price out, the largest of those first (any column with a positive reduced cost is a valid
    // entering column, so this is still the simplex method, on a path that starts toward the last optimum).
    let e = -1;
    if (hint) {
      let bv = eps;
      for (let q = 0; q < hint.length; q++) { const j = hint[q]; if (rc[j] > bv) { bv = rc[j]; e = j; } }
      if (e < 0) hint = null;
    }
    if (e < 0) { let bv = eps; for (let j = 0; j < W; j++) if (rc[j] > bv) { bv = rc[j]; e = j; } }
    if (e < 0) break;
    // Ratio test on rhs; among the tied rows, lexicographically on the perturbation columns (slack 0, 1, …).
    let minRatio = Infinity, colMax = 0;
    for (let i = 0; i < N; i++) {
      const v = T[i * W + e];
      if (v > pivTol) { const r = rhs[i] / v; if (r < minRatio) minRatio = r; }
      if (v > colMax) colMax = v; else if (-v > colMax) colMax = -v;
    }
    if (minRatio === Infinity) return unbounded(S, reqs, m, N, W, e, pivTol);
    const tieTol = 1e-12 * Math.max(1, minRatio);
    tied.length = 0;
    for (let i = 0; i < N; i++) { const v = T[i * W + e]; if (v > pivTol && rhs[i] / v <= minRatio + tieTol) tied.push(i); }
    const l = tied.length > 1 ? lexMin(T, W, m, N, n, e, tied) : tied[0];
    // Pivot on (l, e).
    const pr = l * W, p = T[pr + e];
    // A doubtful pivot element on a pivoted tableau: rebuild the tableau from the rates and make the iteration again
    // (header: round-off and the ratio test). On a tableau just built the element is taken as it reads.
    if (p < (careful ? CAREFUL_DOUBT : DOUBT) * colMax && S.pivots > 0) {
      if (S.invAt !== S.pivots) {
        if (!refactor(S, N, m, n)) return fail('singular basis (numerical trouble)');
        allocateStats.refactors++;
        price();
        continue;
      }
      // On the tableau just built: an element its own round-off bound reaches cannot be told from 0, and is 0 here.
      if (p <= entryBound(S, N, m, l, e)) { T[pr + e] = 0; allocateStats.noise++; continue; }
    }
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
    if (careful && p < CAREFUL_DOUBT * colMax) redo = true;
    allocateStats.pivots++;
  }

  // Primal hours and production: the final basis's shadow prices, read afresh from the scaled rates.
  const h0 = shadowPrices(S, obj, N, m);
  if (!h0) return fail('singular basis (numerical trouble)');
  let x, F = null;
  if (!pre) x = canonical(h0, S.A, obj, N, m);
  else {
    // With the presolve's bound hours back on their tracks this is the full programme's vertex up to round-off; the
    // canonical read is then made on the full programme (every requirement row, the stock as given), where it depends
    // only on the vertex's support and tight rows: the same bits as the solve without the presolve.
    for (let i = 0; i < n; i++) h0[i] += L[i];
    F = fullSystem(lp, pre.st);
    x = canonical(h0, F.A, F.obj, N, F.m);
  }
  // Hours below the solve's own round-off are none (Task S1): when the canonical read falls back to the basis
  // solution, a track at 0 can come out at 1e-20 h, and such a track drawing on an empty pool would overdraw it by
  // that much (simulate.js stockAfter reports any draw with nothing behind it).
  let hmax = 0;
  for (let i = 0; i < n; i++) if (x[i] > hmax) hmax = x[i];
  for (let i = 0; i < n; i++) if (x[i] < DUST * hmax) x[i] = 0;
  let finish = 0;
  for (let i = 0; i < n; i++) finish += x[i];
  if (!(finish > 0) || !Number.isFinite(finish)) return fail('no positive finish (numerical trouble)');
  const shares = {}, production = {};
  for (let i = 0; i < n; i++) shares[ids[i]] = x[i] / finish;
  for (let j = 0; j < a; j++) production[X.cols[j]] = x[n + j] / finish;
  // the optimum's basic columns by key (every key of a merged class), for the next solve's hint
  // (written when the basis has moved since it was last written: an unmoved basis has the same basic columns)
  if (S.hintAt !== S.pivots) {
    const hs = S.hint || (S.hint = new Set());
    hs.clear();
    for (let i = 0; i < N; i++) {
      const b = basic[i];
      if (b >= m) continue;
      if (b < mReq && members) for (const key of members[b]) hs.add(key); else hs.add(reqs[b].key);
    }
    S.hintAt = S.pivots;
  }
  // The pools' shadow prices (hours of the finish one more unit of stock saves: the dual's pool columns at this
  // optimum, unscaled; a pool not in the basis is 0 and left out). Where the dual optimum is not unique (degenerate)
  // this is one of the valid prices, so it is exact only at the margin.
  const poolPrices = {};
  for (let i = 0; i < N; i++) {
    const b = basic[i];
    if (b >= mReq && b < m && reqs[b].kind === 'pool') { const v = rhs[i] / best[b]; if (v > 0) poolPrices[reqs[b].name] = v; }
  }
  // Every requirement's and row's price (fullDuals): the solve's dual values (a basic dual column's value is its
  // tableau row's right-hand side; a nonbasic one is 0), carried back to the full programme when it was presolved.
  const z = new Float64Array(m);
  for (let i = 0; i < N; i++) { const b = basic[i]; if (b < m) z[b] = rhs[i]; }
  // free[i]: track i's presolved dual row may have slack (fullDuals: only then can its bound's row have a price)
  let free = null;
  if (pre) {
    free = new Uint8Array(n);
    for (let i = 0; i < N; i++) { const b = basic[i]; if (b >= m && b - m < n) free[b - m] = 1; }
    for (let q = 0; q < mReq; q++) if (pre.pick[q] < 0 && z[q] !== 0) for (let i = 0; i < n; i++) if (S.A[i * m + q] !== 0) free[i] = 1;
  }
  const prices = readPrices(lp, fullDuals(lp, pre, F, z, mReq, free));
  return { shares, finish, production, basis: S, poolPrices, prices };
}

// The full programme's dual optimum (scaled as its rows are: one value per supplied requirement, in requirement
// order, then one per pool or row), from the dual values `z` of the solve just made (its mReq requirement columns,
// then the pools). With (y, z) the unscaled duals, the full dual is
//   maximise Σ_k need⁺_k y_k − Σ_p stock_p z_p   subject to   Σ_k rate_i[k] y_k + Σ_p S_i[p] z_p ≤ 1 (track i),
//   Σ_k G_j[k] y_k + Σ_p U_j[p] z_p ≤ 0 (column j),   y, z ≥ 0,   need⁺ = max(need, 0).
//
// A requirement with no need left (need ≤ 0; in a presolved solve, a merged row whose every member is met by the
// bound hours) has objective 0 and coefficients ≥ 0 in every dual row, so setting its dual to 0 keeps the vector
// feasible and its objective the same: still an optimum. It is set to 0 (a met requirement has no price: its true
// marginal value is 0 for every need < 0), which is the only value complementary slackness allows when the row is
// slack.
//
// Without the presolve that is all. With it (presolve above), let (w, z) be the presolved dual's optimum after that
// step: w_C per merged class C, in its scaled units, z per pool; it satisfies Σ_C ā_i[C] w_C + Σ_p S_i[p] z_p ≤ 1 on
// every track and the column rows, where ā_i[C] is the class's scaled coefficient (rate_i[k] / best_k, the same for
// every member k of C), and its value is  Σ_i L_i + Σ_C o_C w_C − Σ_p (stock_p + Σ_i L_i S_i[p]) z_p  = the finish T,
// with o_C = max over the members of (need_k − given_k)⁺ / best_k and given_k = Σ_i L_i rate_i[k]. The full dual
// (y, z) built from it:
//  - z is kept (the presolve leaves the pool and row columns alone).
//  - Merged class C: y_k = w_C / best_k on one member k = pick(C) with (need_k − given_k)⁺ / best_k = o_C (the binding
//    one; when several tie, the first in requirement order: any split of w_C over the tied members with the same total
//    is a valid dual, this is the deterministic one), y = 0 on the others. Then Σ_{k∈C} rate_i[k] y_k = ā_i[C] w_C on
//    every track and column: those rows read as in the presolved dual.
//  - Single-supplier rows of track i (coefficient rate_i[k] on track i's dual row only, none on a column): with
//    ρ_i = 1 − Σ_{k merged} rate_i[k] y_k − Σ_p S_i[p] z_p ≥ 0 the presolved row's slack (track i's reduced cost), the
//    row that gives the bound, b = bind(i) with L_i = need_b / rate_i[b] (the first of the largest), gets
//    y_b = ρ_i / rate_i[b] and the track's other single-supplier rows 0. A track with no bound (L_i = 0: none of its
//    single-supplier rows has a need) gets none.
// Feasible: y ≥ 0; track i's row is now exactly tight when L_i > 0 and unchanged otherwise; the column rows are
// unchanged. Optimal: its value is
//   Σ_C need_pick y_pick + Σ_i L_i ρ_i − Σ_p stock_p z_p
//   = Σ_C (need_pick / best_pick) w_C + Σ_i L_i − Σ_C (given_pick / best_pick) w_C − Σ_p (Σ_i L_i S_i[p]) z_p − Σ_p stock_p z_p
//   = Σ_i L_i + Σ_C o_C w_C − Σ_p (stock_p + Σ_i L_i S_i[p]) z_p = T
// (Σ_i L_i ā_i[C] = given_k / best_k for every member; w_C > 0 only where o_C > 0, by the first step, and there
// (need_pick − given_pick) / best_pick = o_C), the full programme's optimum (the presolve is exact), so by weak duality
// it is a dual optimum of the full programme. Where that optimum is unique it is therefore the one the solve without
// the presolve finds. Where the bound is not tight (track i has hours beyond L_i) complementary slackness in the
// presolved programme makes ρ_i = 0, so the bound's row is priced 0, as it must be. In floating point that 0 must not
// be recomputed (1 − Σ … lands on ±1e-16, a round-off price where the full solve has none), and the final basis says
// when it is exact: track i's presolved row is Σ ā w + Σ S z + s_i = 1 with s_i its slack column, and a nonbasic
// column is 0 in the basic solution, so with s_i nonbasic the row is tight and ρ_i = 0 with nothing to compute. ρ_i
// is therefore computed only for the tracks in `free`: those whose slack column is basic, and those on which a class
// dual set to 0 by the first step (pick < 0, w_C ≠ 0) has a coefficient, since taking w_C out opens slack ā_i[C] w_C
// in a row that was tight; every other bound's row is exactly 0. (A slack basic at 0 still gives ρ_i = round-off,
// as any dual column basic at 0 does in the full solve too: that is a degenerate basis, not a slack bound.) Where the
// dual optimum is not unique (a degenerate primal: more tight rows than tracks with hours, tied members, a bound that
// exactly covers another row) this is one optimal dual and the full solve may return another; both are exact prices
// at the margin of some direction, neither for every direction. "The same coefficients" is to PARALLEL_TOL (1e-13
// relative), so a track's row is met to that, far inside any use of the prices.
function fullDuals(lp, pre, F, z, mSolve, free) {
  const mReq = lp.mReq, P = lp.X.pools.length, y = new Float64Array(mReq + P);
  for (let p = 0; p < P; p++) y[mReq + p] = z[mSolve + p];
  if (!pre) {
    for (let k = 0; k < mReq; k++) if (lp.reqs[k].need > 0) y[k] = z[k];
    return y;
  }
  const { pick, bind, L } = pre, A = F.A, m = F.m, n = lp.n;
  for (let q = 0; q < pick.length; q++) if (pick[q] >= 0) y[pick[q]] = z[q];
  for (let i = 0; i < n; i++) {
    const b = bind[i];
    if (b < 0 || !(L[i] > 0) || !free[i]) continue;
    let rho = 1;
    const row = i * m;
    for (let k = 0; k < m; k++) if (y[k] !== 0) rho -= A[row + k] * y[k];
    if (rho > 0) y[b] = rho / A[row + b];
  }
  return y;
}

// `prices` of the result from the full programme's scaled duals `y` (fullDuals): each divided by its row's scale, by
// kind. Zero entries are left out of the maps. A general row's price is by its aux.rows id: an equality's is its two
// rows' difference (of either sign: hours per unit of Σ = b at b = 0), an inequality's is ≥ 0 (per unit of Σ ≥ b).
function readPrices(lp, y) {
  const { reqs, best, mReq, X } = lp, prices = { xp: {}, luck: 0, gold: 0, log: {}, pool: {}, row: {} };
  for (let k = 0; k < mReq; k++) {
    if (!(y[k] > 0)) continue;
    const r = reqs[k], v = y[k] / best[k];
    if (r.kind === 'xp') prices.xp[r.skill] = v; else if (r.kind === 'log') prices.log[r.entry] = v; else prices[r.kind] = v;
  }
  for (let p = 0; p < X.pools.length; p++) {
    if (!(y[mReq + p] > 0)) continue;
    const v = y[mReq + p] / X.bestS[p], id = X.rowId[p];
    if (id == null) prices.pool[X.pools[p]] = v;
    else prices.row[id] = (prices.row[id] || 0) + X.rowSign[p] * v;
  }
  return prices;
}

// The full programme's scaled rows and objective (as solveLP builds them without a presolve), for the canonical read
// of a presolved solve. The rows depend on the coefficients only, so they are kept with the presolve's structure
// `st` (built once per structure); the objective (the needs, the stock) is this call's.
function fullSystem({ n, a, c, raw, X, reqs, best, from }, st) {
  const P = X.pools.length, mReq = reqs.length, m = mReq + P, N = n + a;
  const obj = new Float64Array(m);
  for (let k = 0; k < mReq; k++) obj[k] = reqs[k].need > 0 ? reqs[k].need / best[k] : 0;
  for (let p = 0; p < P; p++) { const need = -X.stock[p]; obj[mReq + p] = need ? need / X.bestS[p] : 0; }
  let A = st.full;
  if (!A) {
    A = st.full = new Float64Array(N * m);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < mReq; k++) A[i * m + k] = raw[i * c + from[k]] / best[k];
      for (let p = 0; p < P; p++) A[i * m + mReq + p] = X.S[i * P + p] / X.bestS[p];
    }
    for (let j = 0; j < a; j++) {
      const r = (n + j) * m;
      for (let k = 0; k < mReq; k++) A[r + k] = X.G[j * c + from[k]] / best[k];
      for (let p = 0; p < P; p++) A[r + mReq + p] = X.U[j * P + p] / X.bestS[p];
    }
  }
  return { A, obj, m };
}

// The dual is unbounded along the ray of entering column e (no row limits it): the primal is infeasible, and the ray's
// dual values (e itself 1, each basic dual variable −T[i][e] ≥ 0) are a Farkas certificate: they price the rows that
// can't all hold. When it prices a material pool with stock (Task 7i fix 1, M4), the stock is too small for the
// requirements it prices: { infeasible: [those requirements with need > 0], stockShort: [those pools] }. Anything
// else (the chest queue's rows) stays an error.
function unbounded(S, reqs, m, N, W, e, pivTol) {
  const ray = new Float64Array(m);
  if (e < m) ray[e] = 1;
  for (let i = 0; i < N; i++) { const b = S.basic[i]; if (b < m) { const v = -S.T[i * W + e]; if (v > pivTol) ray[b] = v; } }
  const names = [], short = [];
  let food = false;
  for (let k = 0; k < m; k++) {
    if (!(ray[k] > 0)) continue;
    const r = reqs[k];
    if (r.kind === 'pool') { if (r.need < 0 && r.key.startsWith('p:')) short.push(r.name); else if (r.name.startsWith('r:food:')) food = true; } else if (r.need > 0) names.push(r.name);
  }
  // (the food rows, food.js: a requirement only fights give, with nothing to eat and no refill, is one that cannot be
  // met, like a pool too small; `foodShort` says so)
  if ((!short.length && !food) || !names.length) return fail('unbounded dual (the requirements cannot all be met)');
  return { shares: {}, finish: null, infeasible: names, stockShort: short, ...(food ? { foodShort: true } : {}) };
}

// Ids of the aux rows in a basis (never a track id: track ids have no NUL).
const AUX = '\0aux:';

// The usable aux columns of `aux` over the tracks `ids`: { cols: [id] sorted, pools: [row key] (one per dual pool
// column, sorted: the pools, then the rows, an equality twice: as itself and negated), G (a × c: XP and Λ per unit, on
// the candidate columns), U (a × P: a column's coefficient on each row, so −use on a pool), S (n × P: a track's, signed:
// made − used on a pool), stock (P: a pool's stock, 0 on every other row), bestS (P: the row's scale, its largest
// |track coefficient|, or its largest |column coefficient| when no track has one), rowId and rowSign (P: an aux.rows
// row's id and ±1 (−1: an equality's negated twin); null and 0 on a pool) }. A pool is a row when a usable
// column or a track draws on it (a pool nothing draws on can't bind). A column is usable when each pool it draws on
// (use > 0) has stock or a track supplying it (`ids` are the live tracks: liveTracks); an unusable one could only be 0.
// aux.rows' columns are always usable.
const NO_AUX = { cols: [], pools: [], G: new Float64Array(0), U: new Float64Array(0), S: new Float64Array(0), bestS: [], stock: [], rowId: [], rowSign: [] };
const sgn = v => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
const stockOf = (aux, p) => rate(aux.stock && aux.stock[p]);
function auxColumns(aux, ids, col, logCol, c) {
  if (!aux || (!aux.cols && !aux.pools && !aux.rows)) return NO_AUX;
  const auxCols = aux.cols || {}, pools = aux.pools || {}, rows = aux.rows || {}, n = ids.length;
  const index = new Map();
  for (let i = 0; i < n; i++) index.set(ids[i], i);
  const supplied = p => { if (stockOf(aux, p) > 0) return true; const s = pools[p]; if (!s) return false; for (const id in s) if (index.has(id) && sgn(s[id]) > 0) return true; return false; };
  const cols = [], used = new Set();
  for (const j of Object.keys(auxCols).sort()) {
    const u = auxCols[j].uses || {};
    let ok = true;
    for (const p in u) if (rate(u[p]) > 0 && !supplied(p)) { ok = false; break; }
    if (!ok) continue;
    cols.push(j);
    for (const p in u) if (rate(u[p]) > 0) used.add(p);
  }
  for (const p in pools) for (const id in pools[p]) if (index.has(id) && sgn(pools[p][id]) < 0) { used.add(p); break; }
  // (a general row binds its tracks even when no column is usable: the food rows hold a fight with nothing to eat at 0)
  let trackRows = false;
  for (const k in rows) { for (const id in rows[k].tracks || {}) if (index.has(id) && sgn(rows[k].tracks[id])) { trackRows = true; break; } if (trackRows) break; }
  if (!used.size && !cols.length && !trackRows) return NO_AUX;
  // the rows: pools (Σ h (made − used) − Σ c use ≥ −stock), then aux.rows (Σ h coef + Σ c coef ≥ 0, or = 0: two rows,
  // ± itself)
  const spec = [];
  for (const p of [...used].sort()) {
    const tr = {}, cl = {};
    for (const id in pools[p] || {}) { const v = sgn(pools[p][id]); if (v && index.has(id)) tr[id] = v; }
    for (const j of cols) { const v = rate((auxCols[j].uses || {})[p]); if (v) cl[j] = -v; }
    spec.push({ key: p, tr, cl, pool: true, stock: stockOf(aux, p) });
  }
  const colSet = new Set(cols);
  if (cols.length || trackRows) for (const k of Object.keys(rows).sort()) {
    const r = rows[k], tr = {}, cl = {};
    for (const id in r.tracks || {}) { const v = sgn(r.tracks[id]); if (v && index.has(id)) tr[id] = v; }
    for (const j in r.cols || {}) { const v = sgn(r.cols[j]); if (v && colSet.has(j)) cl[j] = v; }
    spec.push({ key: 'r:' + k, tr, cl, stock: 0, row: k, sign: 1 });
    if (r.eq) {
      const ntr = {}, ncl = {};
      for (const id in tr) ntr[id] = -tr[id];
      for (const j in cl) ncl[j] = -cl[j];
      spec.push({ key: 'r:' + k + ':-', tr: ntr, cl: ncl, stock: 0, row: k, sign: -1 });
    }
  }
  const pl = [], a = cols.length;
  const keep = spec.filter(r => { for (const id in r.tr) if (r.tr[id]) return true; for (const j in r.cl) if (r.cl[j]) return true; return false; });
  const P = keep.length;
  const G = new Float64Array(a * c), U = new Float64Array(a * P), S = new Float64Array(n * P), bestS = new Array(P).fill(0), stock = new Array(P).fill(0);
  const rowId = new Array(P).fill(null), rowSign = new Array(P).fill(0);
  for (let j = 0; j < a; j++) {
    const cj = auxCols[cols[j]];
    if (cj.xp) for (const s in cj.xp) { const k = col.get(s); if (k !== undefined) G[j * c + k] = rate(cj.xp[s]); }
    if (cj.luck) G[j * c + c - 2] = rate(cj.luck); // the luck candidate is always second to last (candidates)
    if (cj.log) for (const key in cj.log) { const k = logCol.get(key); if (k !== undefined) G[j * c + k] = rate(cj.log[key]); }
  }
  for (let p = 0; p < P; p++) {
    const r = keep[p];
    pl.push(r.key);
    stock[p] = r.stock;
    if (!r.pool) { rowId[p] = r.row; rowSign[p] = r.sign; }
    let colMax = 0;
    for (const id in r.tr) { const v = r.tr[id]; S[index.get(id) * P + p] = v; if (Math.abs(v) > bestS[p]) bestS[p] = Math.abs(v); }
    for (let j = 0; j < a; j++) { const v = r.cl[cols[j]] || 0; U[j * P + p] = v; if (Math.abs(v) > colMax) colMax = Math.abs(v); }
    if (!r.pool || !(bestS[p] > 0)) bestS[p] = Math.max(bestS[p], colMax);
  }
  return { cols, pools: pl, G, U, S, bestS, stock, rowId, rowSign };
}

// The known tracks `ids` (sorted) less the ones that can't run: a track that draws on a material pool (a negative
// coefficient in aux.pools) with no stock and no other live track supplying it is held at 0 by that pool's row, so it
// is left out (exact: the row admits only h = 0 for it). Repeated until nothing more drops (a track left out supplies
// nothing). Keeps the warm basis's ids stable while the stock lasts.
function liveTracks(ids, aux) {
  const pools = aux && aux.pools;
  if (!pools) return ids;
  let live = ids;
  for (;;) {
    const set = new Set(live);
    const supplied = p => { if (stockOf(aux, p) > 0) return true; for (const id in pools[p]) if (set.has(id) && sgn(pools[p][id]) > 0) return true; return false; };
    const dead = new Set();
    for (const p in pools) {
      if (supplied(p)) continue;
      for (const id in pools[p]) if (set.has(id) && sgn(pools[p][id]) < 0) dead.add(id);
    }
    if (!dead.size) return live;
    live = live.filter(id => !dead.has(id));
  }
}

// The tied row whose perturbation vector −(B⁻¹e_0, B⁻¹e_1, …)[row] / pivot element is lexicographically smallest. Two
// rows of B⁻¹ are never equal, so in exact arithmetic one row wins; a tie under round-off keeps the lowest row.
// The perturbation's sign is − on a track row (right-hand side 1 − δ^(i+1)) and + on an aux row (0 + δ^(i+1)).
const LEX_TOL = 1e-12;
function lexMin(T, W, m, N, n, e, tied) {
  // filtered in place (no allocation): the first k entries of `tied` are the candidates still in
  let k = tied.length;
  for (let j = 0; j < N && k > 1; j++) {
    const sg = j < n ? -1 : 1, col = m + j;
    let mn = Infinity;
    for (let q = 0; q < k; q++) { const i = tied[q], v = sg * T[i * W + col] / T[i * W + e]; if (v < mn) mn = v; }
    const t = LEX_TOL * Math.max(1, Math.abs(mn));
    let w = 0;
    for (let q = 0; q < k; q++) { const i = tied[q]; if (sg * T[i * W + col] / T[i * W + e] <= mn + t) tied[w++] = i; }
    k = w;
  }
  return tied[0];
}

// The tableau of the basis S.basic rebuilt from the scaled rates S.A: row i is (B⁻¹ [A I])_i and its right-hand side
// (B⁻¹ b)_i, with B's column i the column of row i's basic variable (A's column, or the slack's unit vector) and b = 1
// on a track row, 0 on an aux row. The same tableau the pivots carry, less their accumulated round-off. Returns false
// when B is singular.
//
// B's slack columns are unit vectors, so only its k structural columns need an elimination (k ≤ m, the requirement
// columns; N can be several times that). With P the rows whose basic variable is structural (column b_j of A), Q the
// rows whose basic variable is a slack (of row s_i), and U the k rows of A no basic slack sits on:
//   C = A[U, b_P] (k × k),   x_P = C⁻¹ y_U,   x_i = y_{s_i} − A[s_i, b_P] · x_P for i in Q,
// so row j of P is (B⁻¹)_j = C⁻¹_j on the columns U, and row i of Q is e_{s_i} − (A[s_i, b_P] C⁻¹) on U. C⁻¹ by
// Gauss-Jordan with partial pivoting: 2k³ operations, then N k² for the rows of Q and N k m for the tableau, where
// the dense elimination of all of B (refactorDense, kept as the reference the tests compare this one to) takes 2N³.
function refactor(S, N, m, n) {
  const W = m + N, A = S.A, T = S.T, rhs = S.rhs, basic = S.basic;
  const P = [], onSlack = new Uint8Array(N);
  for (let i = 0; i < N; i++) { const b = basic[i]; if (b < m) P.push(i); else onSlack[b - m] = 1; }
  const k = P.length, U = [];
  for (let r = 0; r < N; r++) if (!onSlack[r]) U.push(r);
  if (U.length !== k) return false;
  // [C | I] -> [I | C⁻¹]: after it, row j holds C⁻¹_j (x_j's row), its columns in U's order
  const k2 = 2 * k, M = new Float64Array(k * k2);
  for (let a = 0; a < k; a++) {
    const ur = U[a] * m, row = a * k2;
    for (let j = 0; j < k; j++) M[row + j] = A[ur + basic[P[j]]];
    M[row + k + a] = 1;
  }
  for (let c = 0; c < k; c++) {
    let pr = -1, pv = 0;
    for (let r = c; r < k; r++) { const v = Math.abs(M[r * k2 + c]); if (v > pv) { pv = v; pr = r; } }
    if (!(pv > 0)) return false;
    if (pr !== c) for (let j = 0; j < k2; j++) { const t = M[c * k2 + j]; M[c * k2 + j] = M[pr * k2 + j]; M[pr * k2 + j] = t; }
    const d = M[c * k2 + c];
    for (let j = c; j < k2; j++) M[c * k2 + j] /= d;
    for (let r = 0; r < k; r++) {
      if (r === c) continue;
      const f = M[r * k2 + c];
      if (f === 0) continue;
      for (let j = c; j < k2; j++) M[r * k2 + j] -= f * M[c * k2 + j];
    }
  }
  // a row of the tableau from its row of B⁻¹: `g` on the columns U (times `sign`), plus e_s when s ≥ 0
  // (the nonzero columns of each row of U, in column order: the terms left out are exact zeros)
  const g = new Float64Array(k), nzAt = new Int32Array(k + 1), nz = new Int32Array(k * m);
  for (let a = 0, z = 0; a < k; a++) { const ur = U[a] * m; for (let c = 0; c < m; c++) if (A[ur + c] !== 0) nz[z++] = c; nzAt[a + 1] = z; }
  const put = (i, off, sign, s) => {
    const row = i * W;
    let b = s >= 0 && s < n ? 1 : 0;
    for (let c = 0; c < W; c++) T[row + c] = 0;
    if (s >= 0) { const sr = s * m; for (let c = 0; c < m; c++) T[row + c] = A[sr + c]; T[row + m + s] = 1; }
    for (let a = 0; a < k; a++) {
      const v = sign * (off < 0 ? g[a] : M[off + a]);
      if (v === 0) continue;
      const u = U[a], ur = u * m;
      T[row + m + u] = v;
      if (u < n) b += v;
      for (let z = nzAt[a]; z < nzAt[a + 1]; z++) { const c = nz[z]; T[row + c] += v * A[ur + c]; }
    }
    rhs[i] = b > 0 ? b : 0;
  };
  for (let j = 0; j < k; j++) put(P[j], j * k2 + k, 1, -1);
  for (let i = 0; i < N; i++) {
    const bi = basic[i];
    if (bi < m) continue;
    const s = bi - m, sr = s * m;
    g.fill(0);
    for (let j = 0; j < k; j++) {
      const d = A[sr + basic[P[j]]];
      if (d === 0) continue;
      const off = j * k2 + k;
      for (let a = 0; a < k; a++) g[a] += d * M[off + a];
    }
    put(i, -1, -1, s);
  }
  for (let i = 0; i < N; i++) { const b = basic[i]; for (let r = 0; r < N; r++) T[r * W + b] = r === i ? 1 : 0; }
  S.cleanAt = S.pivots;
  S.inv = { k, P, U, M, B: null };
  S.invAt = S.pivots;
  return true;
}

// A bound on the round-off in entry (l, e) of the tableau refactor has just built (S.invAt === S.pivots): the true
// entry is within it of the one stored. Proved from the rebuild's own residual, not estimated:
//   X̂ is the computed C⁻¹ and R = I − C X̂ its residual, so C⁻¹ = X̂ (I − R)⁻¹ and C⁻¹ − X̂ = X̂ R (I − R)⁻¹. With
//   R⁺ ≥ |R| entry for entry (the computed |I − C X̂| plus γ |C| |X̂| for the round-off of computing it, γ = (k + 2) u
//   over 1 − (k + 2) u, u = 2⁻⁵³) and ρ = its largest row sum < 1:  |(R⁺)ⁿ|_ba ≤ ρⁿ⁻¹ · max_c R⁺_ca, so
//   |C⁻¹ − X̂|_ja ≤ E_ja = (|X̂| R⁺)_ja + rowsum_j(|X̂| R⁺) · colmax_a(R⁺) / (1 − ρ).
//   A row of B⁻¹ is a row of C⁻¹ (a requirement's row), or e_s − Σ_j A[s][b_j] C⁻¹_j (a slack's): its error is E's
//   row, or Σ_j |A[s][b_j]| E_j plus γ times the sum's absolute terms. The entry is that row of B⁻¹ times column e of
//   [A I]: its error is the row's error times |column e|, plus γ times the product's absolute terms (a slack column
//   reads the row's entry itself).
// When ρ ≥ 1 the inverse is not known to any accuracy and the bound is Infinity (every doubted element is then 0;
// the solve ends on 'singular basis' or the ray, as it would have). O(k³) once per rebuilt tableau that is asked,
// O(k²) per entry.
const U53 = 2 ** -53;
function entryBound(S, N, m, l, e) {
  const I = S.inv, k = I.k, k2 = 2 * k, M = I.M, U = I.U, P = I.P, A = S.A, basic = S.basic;
  if (!k) return 0;
  const g = (k + 2) * U53 / (1 - (k + 2) * U53);
  if (!I.B) {
    // R⁺ = |I − C X̂| + γ |C| |X̂| (k×k), then XR = |X̂| R⁺, its row sums, R⁺'s column maxima and ρ
    const R = new Float64Array(k * k), XR = new Float64Array(k * k), rs = new Float64Array(k), cm = new Float64Array(k);
    let rho = 0;
    for (let a = 0; a < k; a++) {
      const ur = U[a] * m;
      let sum = 0;
      for (let c = 0; c < k; c++) {
        let v = a === c ? 1 : 0, w = a === c ? 1 : 0;
        for (let j = 0; j < k; j++) { const t = A[ur + basic[P[j]]] * M[j * k2 + k + c]; v -= t; w += Math.abs(t); }
        const r = Math.abs(v) + g * w;
        R[a * k + c] = r; sum += r;
        if (r > cm[c]) cm[c] = r;
      }
      if (sum > rho) rho = sum;
    }
    if (rho < 1) for (let j = 0; j < k; j++) {
      let sum = 0;
      for (let b = 0; b < k; b++) {
        const x = Math.abs(M[j * k2 + k + b]);
        if (x === 0) continue;
        for (let c = 0; c < k; c++) XR[j * k + c] += x * R[b * k + c];
      }
      for (let c = 0; c < k; c++) sum += XR[j * k + c];
      rs[j] = sum;
    }
    I.B = { XR, rs, cm, rho, pos: null };
    const pos = I.B.pos = new Int32Array(N).fill(-1);
    for (let j = 0; j < k; j++) pos[P[j]] = j;
  }
  const B = I.B;
  if (!(B.rho < 1)) return Infinity;
  const f = 1 / (1 - B.rho), val = new Float64Array(k), err = new Float64Array(k);
  const add = (j, d) => {
    const off = j * k2 + k, d1 = Math.abs(d);
    for (let a = 0; a < k; a++) { val[a] += d1 * Math.abs(M[off + a]); err[a] += d1 * (B.XR[j * k + a] + B.rs[j] * B.cm[a] * f); }
  };
  const bl = basic[l];
  let s = -1;
  if (bl < m) add(B.pos[l], 1);
  else {
    s = bl - m;
    for (let j = 0; j < k; j++) { const d = A[s * m + basic[P[j]]]; if (d !== 0) add(j, d); }
    for (let a = 0; a < k; a++) err[a] += g * val[a];
  }
  if (e >= m) { const a = U.indexOf(e - m); return a < 0 ? 0 : err[a]; }
  let bound = 0, mag = s >= 0 ? Math.abs(A[s * m + e]) : 0;
  for (let a = 0; a < k; a++) { const c = Math.abs(A[U[a] * m + e]); if (c !== 0) { bound += err[a] * c; mag += val[a] * c; } }
  return bound + g * mag;
}

// The same rebuild by one dense Gauss-Jordan elimination of all of B (the first implementation): the reference
// refactor is tested against.
function refactorDense(S, N, m, n) {
  const W = m + N, A = S.A, T = S.T, rhs = S.rhs, basic = S.basic, N2 = 2 * N;
  const M = new Float64Array(N * N2);
  for (let i = 0; i < N; i++) {
    const b = basic[i];
    if (b < m) for (let r = 0; r < N; r++) M[r * N2 + i] = A[r * m + b]; else M[(b - m) * N2 + i] = 1;
    M[i * N2 + N + i] = 1;
  }
  for (let c = 0; c < N; c++) {
    let pr = -1, pv = 0;
    for (let r = c; r < N; r++) { const v = Math.abs(M[r * N2 + c]); if (v > pv) { pv = v; pr = r; } }
    if (!(pv > 0)) return false;
    if (pr !== c) for (let j = 0; j < N2; j++) { const t = M[c * N2 + j]; M[c * N2 + j] = M[pr * N2 + j]; M[pr * N2 + j] = t; }
    const d = M[c * N2 + c];
    for (let j = c; j < N2; j++) M[c * N2 + j] /= d;
    for (let r = 0; r < N; r++) {
      if (r === c) continue;
      const f = M[r * N2 + c];
      if (f === 0) continue;
      for (let j = c; j < N2; j++) M[r * N2 + j] -= f * M[c * N2 + j];
    }
  }
  for (let i = 0; i < N; i++) {
    const row = i * W, inv = i * N2 + N;
    let b = 0;
    for (let k = 0; k < m; k++) T[row + k] = 0;
    for (let r = 0; r < N; r++) {
      const v = M[inv + r];
      T[row + m + r] = v;
      if (v === 0) continue;
      if (r < n) b += v;
      const ar = r * m;
      for (let k = 0; k < m; k++) T[row + k] += v * A[ar + k];
    }
    rhs[i] = b > 0 ? b : 0;
  }
  for (let i = 0; i < N; i++) { const b = basic[i]; for (let r = 0; r < N; r++) T[r * W + b] = r === i ? 1 : 0; }
  S.cleanAt = S.pivots;
  return true;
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
function shadowPrices(S, obj, n, m) {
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
    v[r] = obj[k];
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
function canonical(h0, A, obj, n, m) {
  let hmax = 0;
  for (let i = 0; i < n; i++) if (h0[i] > hmax) hmax = h0[i];
  const P = [];
  for (let i = 0; i < n; i++) if (h0[i] > SET_TOL * hmax) P.push(i);
  const K = [];
  for (let k = 0; k < m; k++) {
    const c = obj[k];
    let got = 0;
    for (const i of P) got += A[i * m + k] * h0[i];
    if (Math.abs(got - c) <= SET_TOL * Math.max(Math.abs(c), hmax)) K.push(k);
  }
  const p = P.length, q = K.length;
  if (q < p) return h0;
  const M = new Float64Array(q * p), v = new Float64Array(q);
  for (let r = 0; r < q; r++) {
    const k = K[r];
    for (let c = 0; c < p; c++) M[r * p + c] = A[P[c] * m + k];
    v[r] = obj[k];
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

/** For the tests only: both rebuilds on a made-up basis. A: N × m row-major, basic: N entries (a column < m, or m + row for a slack). -> { T, rhs, ok } each. */
export function _rebuildBoth(A, N, m, n, basic) {
  const run = fn => { const S = { A: Float64Array.from(A), T: new Float64Array(N * (m + N)), rhs: new Float64Array(N), basic: Int32Array.from(basic), pivots: 1, cleanAt: 0 }; const ok = fn(S, N, m, n); return { ok, T: S.T, rhs: S.rhs }; };
  return { fast: run(refactor), dense: run(refactorDense) };
}
