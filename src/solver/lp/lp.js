// A linear programme solver whose answer can be checked without trusting the solver.
//
//   minimise cost · x   subject to   each row: Σ_j a_j x_j  (>= | <= | =)  b,   x >= 0
//
// solveLP returns the optimal x and, with it, the row prices y (the dual solution). The prices are what makes the
// answer a proof: for ANY prices y that are dual feasible (y_i >= 0 on a >= row, <= 0 on a <= row, any sign on an =
// row, and Σ_i y_i a_ij <= cost_j for every column j), every feasible x costs at least b · y. That needs no trust in
// the pivoting: checkBound() recomputes it from the original numbers. Where round-off leaves a column a hair over its
// cost, the excess is charged at the column's stated upper limit, so the reported bound stays valid (the safe bound
// of Neumaier and Shcherbina). The lower bound on the finish time is reported from checkBound, never from x.
//
// The method is the two-phase tableau simplex on the scaled problem, Dantzig's rule with Bland's rule when it
// stalls. It is small and dense on purpose: the programmes here have a few hundred columns and rows after the
// requirements are merged, and a plain method is easier to check than a fast one.
//
// Every pivot adds a little round-off to the whole table, and over some thousands of pivots that can grow until an
// entry that should be zero is taken for a pivot, which wrecks the table. So the table is built again from the
// programme's own numbers every so many pivots and at the end of each phase: the inverse of the basis by
// elimination with partial pivoting, times the first table. The round-off of the pivots before is gone then. A
// basis that turns out singular or not feasible when it is built afresh was reached through a table that had gone
// wrong: the solve goes back to the last basis that stood the rebuild and rebuilds more often from there.

const EPS = 1e-9;      // a reduced cost or pivot smaller than this is zero
const STALL = 40;      // degenerate pivots in a row before Bland's rule takes over
const PIVOT = 1e-7;    // a pivot should be at least this share of the largest entry of its column
const NUDGE = 1e-9;    // the push on a scaled right-hand side that breaks ties between bases (see below)
const TIE = 1e-12;     // rows that stop an entering column are a tie when either leaves the other this little below nothing
const SMALL = 1e-10;   // an entry this share of the largest of its row or column, or less, does not count for their scale
const AGAIN = 12;      // how often a solve that lost its accuracy is taken up again from the corner it reached
const EVERY = 200;     // pivots between two rebuilds of the table

/**
 * problem: { cost: number[], rows: [{ a: [[col, value], …], op: '>=' | '<=' | '=', b }], upper?: number[] }
 * Returns { status: 'optimal' | 'infeasible' | 'unbounded', x, value, y, bound, slack, rebuilt } where value = cost · x,
 * y holds one price per row, bound is checkBound's proven lower bound on the value of any feasible x, and rebuilt
 * is how often the table was built again. `every`: the pivots between two rebuilds. `pivots`: how many were made.
 * `basis`: the columns the answer stands on, one for each row: j < n a column of the programme, n + i the surplus
 * or slack of row i, n + m + i the unit column of row i (the slack of a <= row, the stand-in of a >= or = row).
 * `warm`: such a basis to begin from (of a solve of this programme or of one like it, in this programme's own
 * numbering): where it is a basis here, the solve goes on from it (`warmed`), which is short when little has
 * changed. A corner that is not feasible here is mended first (see `twins` below). So is a list that is no basis
 * here (too short or too long for this programme's rows, a column twice, columns that hang on one another: see
 * `mend` below; `mended` says so): what of it can stand does, and the rows left over stand on their unit columns.
 * Where it names a column that is not there, or the solve from it does not come through, the solve is from
 * nothing as without it (`warmed` false). The answer is proven the same way either way.
 * A solve whose table can no longer be built to stand (round-off: "lost its accuracy") is taken up again from the
 * corner it had reached, as from a basis given; `again` says how often. Only when that leads nowhere either is the
 * error thrown.
 */
export function solveLP(problem, { every = EVERY, warm = null } = {}) {
  const given = !!(warm && warm.length > 0 && problem.rows.length > 0);
  let from = given ? warm : null, again = 0, cold = false, lost = null;
  for (;;) {
    if (!from) cold = true;
    let r = null;
    try { r = attempt(problem, every, from); }
    catch (e) {
      // a solve that lost its accuracy: taken up again from the corner it had reached, which is mended as a basis
      // given is (the rows that stand below nothing there give their place to their twins)
      if (e.basis && again < AGAIN) { again++; lost = e; from = e.basis; continue; }
      if (cold) throw e;
    }
    if (r) { r.again = again; r.warmed = given && !cold; return r; }
    if (cold) throw lost || Object.assign(new Error('lp: the simplex lost its accuracy'), { fault: true }); // (taken up again, it led nowhere)
    from = null; // the basis given cannot be used or leads nowhere: from nothing
  }
}

/**
 * fn's value, or otherwise(error) where it throws: for a search that asks many plans and takes "cannot be had" for
 * an answer. An error that is a fault of the solver (`fault`: it lost its accuracy and could not take the solve up
 * again, or did not finish) is no answer about the plan, and is thrown on.
 */
export const orElse = (fn, otherwise) => { try { return fn(); } catch (e) { if (e && e.fault) throw e; return otherwise(e); } };
/** `error`, a fault where `cause` (the error it is made of) was one (with the programme it carries, where it does). */
export const faulted = (error, cause) => (cause && cause.fault ? Object.assign(error, { fault: true }, cause.programme ? { programme: cause.programme } : {}) : error);

/** One solve: from the unit columns, or from the basis `warm` (null where that basis cannot be used or leads nowhere). */
function attempt(problem, every, warm) {
  const n = problem.cost.length, m = problem.rows.length;
  // scale: rows and columns in turn by the geometric mean of their largest and smallest |coefficient|, a few times
  // over, so that the entries a pivot may land on are all of the order of 1 (the right-hand sides are not: an XP
  // need of 400M against a few thousand XP an action stays a large number, which the simplex does not mind)
  // An entry far below the largest of its row or column (SMALL: round-off, as a way that trades 1e-15 of a thing)
  // is no measure of either: counted as the smallest, it blew its row up until a price of the order of the costs
  // was "zero" in the scaled table and the solve stopped at a corner that was not the cheapest.
  const rowScale = new Float64Array(m).fill(1), colScale = new Float64Array(n).fill(1);
  for (let pass = 0; pass < 4; pass++) {
    problem.rows.forEach((r, i) => {
      let lo = Infinity, hi = 0;
      for (const [j, v] of r.a) hi = Math.max(hi, Math.abs(v) * colScale[j]);
      for (const [j, v] of r.a) { const a = Math.abs(v) * colScale[j]; if (a >= SMALL * hi && a > 0) lo = Math.min(lo, a); }
      if (hi > 0) rowScale[i] = 1 / Math.sqrt(lo * hi);
    });
    const lo = new Float64Array(n).fill(Infinity), hi = new Float64Array(n).fill(0);
    problem.rows.forEach((r, i) => { for (const [j, v] of r.a) hi[j] = Math.max(hi[j], Math.abs(v) * rowScale[i]); });
    problem.rows.forEach((r, i) => { for (const [j, v] of r.a) { const a = Math.abs(v) * rowScale[i]; if (a >= SMALL * hi[j] && a > 0) lo[j] = Math.min(lo[j], a); } });
    for (let j = 0; j < n; j++) if (hi[j] > 0) colScale[j] = 1 / Math.sqrt(lo[j] * hi[j]);
  }
  // tableau columns: n structural, m surplus/slack (one per inequality row; unused for =), m unit columns (the
  // slack of a <= row, or the artificial of a >= or = row), then the right-hand side
  // From a basis given there are m more, the `twins`: the twin of the basis's k-th column is that column with
  // its sign turned, so a column that stands below nothing in the corner given has its twin standing as far above
  // it. A twin has the cost of a stand-in in phase 1, which drives it to nothing, and never enters again.
  const TWIN = n + 2 * m, W = TWIN + (warm ? m : 0) + 1, RHS = W - 1;
  const T = Array.from({ length: m }, () => new Float64Array(W));
  const sign = new Int8Array(m), basis = new Int32Array(m), artificial = new Uint8Array(m), nudge = new Float64Array(m);
  problem.rows.forEach((r, i) => {
    let b = r.b * rowScale[i], op = r.op;
    sign[i] = b < 0 ? -1 : 1; // keep right-hand sides non-negative
    if (sign[i] < 0) { b = -b; op = op === '>=' ? '<=' : op === '<=' ? '>=' : '='; }
    for (const [j, v] of r.a) T[i][j] += sign[i] * v * rowScale[i] * colScale[j];
    // Many rows here have a right-hand side of zero, and with them the simplex can circle among bases of the same
    // value for ever. A tiny, different push on every right-hand side takes the ties away. It moves x by about as
    // little, and the proven bound not at all: checkBound() prices the problem's own numbers.
    nudge[i] = NUDGE * (1 + i / m) * Math.max(1, b);
    T[i][RHS] = b + nudge[i];
    T[i][n + m + i] = 1; basis[i] = n + m + i;
    if (op === '>=') { T[i][n + i] = -1; artificial[i] = 1; }
    else if (op === '=') artificial[i] = 1;
  });
  const blocked = j => j >= TWIN || (j >= n + m && artificial[j - n - m]); // an artificial never re-enters, nor a twin
  const asked = Float64Array.from(T, row => row[RHS]); // each row's own right-hand side, to judge what is left of it

  // the first table, kept: by rows as lists (to multiply by) and whole (to read a basis's columns from)
  const T0 = T.map(row => Float64Array.from(row));
  // (a row's list: the columns where it is not zero and what stands there, the right-hand side apart, which is
  // read from the kept table itself: it alone is moved after the lists are made, by settle)
  const listed = () => T0.map(row => {
    let count = 0;
    for (let j = 0; j < RHS; j++) if (row[j] !== 0) count++;
    const at = new Int32Array(count), of = new Float64Array(count);
    count = 0;
    for (let j = 0; j < RHS; j++) if (row[j] !== 0) { at[count] = j; of[count++] = row[j]; }
    return { at, of };
  });
  let rows0 = listed();
  const feasTol = 1e-8 * (1 + asked.reduce((t, v) => Math.max(t, v), 0));
  let rebuilt = 0, step = Math.max(1, every), fails = 0;
  const good = Int32Array.from(basis); // the last basis that stood a rebuild (the first one is the unit columns)
  const twinOf = new Int32Array(m); // the column each twin stands for
  /** The solve cannot go on: the error says so, with the corner reached (a twin as its column) to take it up from. */
  const lost = () => Object.assign(new Error('lp: the simplex lost its accuracy'), { fault: true, basis: Array.from(basis, j => (j >= TWIN ? twinOf[j - TWIN] : j)) });
  /** Build the table again for the basis as it is: B⁻¹ × the first table. False when the basis is singular. */
  const table = () => {
    const M = Array.from({ length: m }, (_, i) => { const r = new Float64Array(2 * m); for (let k = 0; k < m; k++) r[k] = T0[i][basis[k]]; r[m + i] = 1; return r; });
    const at = new Int32Array(2 * m);
    for (let k = 0; k < m; k++) {
      let p = -1, big = 1e-11;
      for (let i = k; i < m; i++) if (Math.abs(M[i][k]) > big) { big = Math.abs(M[i][k]); p = i; }
      if (p < 0) return false;
      if (p !== k) { const t = M[p]; M[p] = M[k]; M[k] = t; }
      const row = M[k], piv = row[k];
      let count = 0; // only where the pivot's row is not zero is anything taken off another row
      for (let j = k; j < 2 * m; j++) if (row[j] !== 0) { row[j] /= piv; at[count++] = j; }
      for (let i = 0; i < m; i++) {
        if (i === k) continue;
        const f = M[i][k];
        if (f !== 0) { const Mi = M[i]; for (let q = 0; q < count; q++) { const j = at[q]; Mi[j] -= f * row[j]; } }
      }
    }
    for (let k = 0; k < m; k++) {
      const out = T[k], inv = M[k];
      out.fill(0);
      for (let i = 0; i < m; i++) {
        const f = inv[m + i];
        if (f === 0) continue;
        const { at: js, of: vs } = rows0[i], count = js.length, b = T0[i][RHS];
        for (let q = 0; q < count; q++) out[js[q]] += f * vs[q];
        if (b !== 0) out[RHS] += f * b;
      }
    }
    for (let k = 0; k < m; k++) { const c = basis[k]; for (let i = 0; i < m; i++) T[i][c] = i === k ? 1 : 0; }
    return true;
  };
  /**
   * Row k of a table just built stands a hair below nothing (within feasTol): it is set to nothing, and the
   * right-hand sides the table is built from are moved by as much (the basis's column of the row, times what was
   * missing), so the next table built has it at nothing too. Set to nothing in the working table alone it came
   * back with every rebuild, and a column entered on such a row came out below what a rebuild lets pass: the
   * solve went back, and at last left that column out, though the answer needed it. The push is of the size of
   * the one every right-hand side has from the start, and like it moves x by as little and the proof not at all.
   */
  const settle = k => {
    const short = -T[k][RHS], c = basis[k];
    T[k][RHS] = 0;
    for (let i = 0; i < m; i++) {
      const v = T0[i][c];
      if (v === 0) continue;
      T0[i][RHS] += short * v;
    }
  };
  /** The table built again, and whether it stands: false when the basis is singular or its solution is not feasible. */
  const rebuild = () => {
    if (!table()) return false;
    for (let k = 0; k < m; k++) if (!(T[k][RHS] >= -feasTol)) return false;
    for (let k = 0; k < m; k++) if (T[k][RHS] < 0) settle(k);
    return true;
  };

  /** Reduced costs for `cost` (over tableau columns) given the current basis: d_j = c_j - Σ_i c_basis(i) T[i][j]. */
  const reduced = cost => {
    const d = Float64Array.from(cost);
    for (let i = 0; i < m; i++) { const cb = cost[basis[i]]; if (cb !== 0) { const row = T[i]; for (let j = 0; j < W; j++) d[j] -= cb * row[j]; } }
    return d;
  };
  // a pivot touches only the columns where its row is not zero (the others would have nothing taken off them):
  // the table of a programme in phases is mostly zeros, and the same numbers come out
  const filled = new Int32Array(W);
  let pivots = 0;
  const pivot = (d, r, c) => {
    pivots++;
    const row = T[r], p = row[c];
    let count = 0;
    for (let j = 0; j < W; j++) if (row[j] !== 0) { row[j] /= p; filled[count++] = j; }
    row[c] = 1;
    for (let i = 0; i < m; i++) {
      if (i === r) continue;
      const f = T[i][c];
      if (f !== 0) { const Ti = T[i]; for (let q = 0; q < count; q++) { const j = filled[q]; Ti[j] -= f * row[j]; } Ti[c] = 0; }
    }
    const f = d[c];
    if (f !== 0) { for (let q = 0; q < count; q++) { const j = filled[q]; d[j] -= f * row[j]; } d[c] = 0; }
    basis[r] = c;
  };
  /**
   * Run the simplex on reduced costs d. Returns 'optimal' or 'unbounded'.
   * A pivot far smaller than its column's largest entry multiplies round-off by its inverse. So a column whose
   * leaving row would be such a pivot is set aside for the moment and another column enters; only when every
   * column that could enter is like that does the best of them go ahead.
   */
  const banned = new Uint8Array(RHS); // columns whose entry wrecked a fresh table: left out for the rest of the solve
  /**
   * The table built afresh for the basis reached, and the reduced costs of `cost` with it. A basis that does not
   * stand the rebuild: back to the last one that did, and rebuilds come twice as often from here (a column that
   * does it straight from a fresh table is left out). Returns whether the basis stood.
   */
  const refresh = (cost, d, entered) => {
    let stood = rebuild();
    if (stood) good.set(basis);
    else {
      if (++fails > 60) throw lost();
      if (step === 1 && entered >= 0) banned[entered] = 1;
      step = Math.max(1, step >> 1);
      basis.set(good);
      if (!rebuild()) throw lost();
    }
    rebuilt++;
    d.set(reduced(cost));
    return stood;
  };
  const run = (d, allow, cost) => {
    let stalled = 0, since = 0;
    const shy = new Uint8Array(RHS);
    let shyCount = 0, fallback = null;
    for (let iter = 0; iter < 50 * (n + 2 * m) + 1000; iter++) {
      let c = -1, best = -EPS;
      const bland = stalled > STALL;
      for (let j = 0; j < RHS; j++) {
        if (shy[j] || banned[j] || !allow(j) || d[j] >= -EPS) continue;
        if (bland) { c = j; break; }
        if (d[j] < best) { best = d[j]; c = j; }
      }
      let r = -1, ratio = Infinity;
      if (c < 0) {
        if (!fallback) {
          // nothing more to enter: so says the table as it is. Built afresh, it has the last word
          if (since === 0) return 'optimal';
          since = 0;
          refresh(cost, d, -1);
          if (shyCount) { shy.fill(0); shyCount = 0; }
          stalled = 0;
          continue;
        }
        ({ c, r, ratio } = fallback); // every column that could enter has a small pivot: the least bad one goes
      } else {
        // The row to leave on, in two passes. First how far the column can go before some row stands more than
        // TIE below nothing; then, of the rows that stop it by then, the one with the largest entry (the steadiest
        // pivot; by Bland's rule the lowest column). Whichever of them is taken, no row is left more than TIE
        // below nothing, however large the column's entries are. (Rows were once a tie when what they let through
        // differed by 1e-12 or less: on a column with entries of 1e7 the row passed over came out 2.5e-7 short.)
        let top = 0, far = Infinity;
        for (let i = 0; i < m; i++) {
          const p = T[i][c];
          if (p > top) top = p;
          if (p <= EPS) continue;
          const q = (T[i][RHS] + TIE) / p;
          if (q < far) far = q;
        }
        for (let i = 0; i < m; i++) {
          const p = T[i][c];
          if (p <= EPS) continue;
          const q = T[i][RHS] / p;
          if (q > far) continue;
          if (r < 0 || (bland ? basis[i] < basis[r] : p > T[r][c])) { ratio = q; r = i; }
        }
        if (r < 0) {
          if (since === 0) return 'unbounded';
          since = 0; // so says the table as it is: built afresh, it has the last word
          refresh(cost, d, -1);
          if (shyCount) { shy.fill(0); shyCount = 0; }
          fallback = null; stalled = 0;
          continue;
        }
        if (T[r][c] < PIVOT * top) {
          if (!fallback || T[r][c] / top > fallback.share) fallback = { c, r, ratio, share: T[r][c] / top };
          shy[c] = 1; shyCount++;
          continue;
        }
      }
      stalled = ratio <= 1e-12 ? stalled + 1 : 0;
      pivot(d, r, c);
      if (shyCount) { shy.fill(0); shyCount = 0; }
      fallback = null;
      if (++since >= step) { since = 0; if (!refresh(cost, d, c)) stalled = 0; }
    }
    throw Object.assign(new Error('lp: the simplex did not finish (' + (50 * (n + 2 * m) + 1000) + ' pivots on ' + m + ' rows by ' + n + ' columns, ' + rebuilt + ' rebuilds, ' + stalled + ' pivots in a row that moved nothing at the end)'), { fault: true });
  };

  /**
   * A basis out of the different columns `given` (any number of them): the surplus and unit columns among them
   * each on their own row; then, of the programme's columns, each that does not hang on those kept before it
   * (found by elimination over the rows still without a column, each column on the row where it is largest); and
   * for every row then left without a column, its unit column. m columns that stand, whatever was given.
   */
  const mend = given => {
    const taken = new Uint8Array(m), out = [], cols = [];
    for (const j of given) {
      if (j < n) { cols.push(j); continue; }
      const i = j < n + m ? j - n : j - n - m;
      if (!taken[i] && T0[i][j] !== 0) { taken[i] = 1; out.push(j); }
    }
    const open = [];
    for (let i = 0; i < m; i++) if (!taken[i]) open.push(i);
    const A = open.map(i => Float64Array.from(cols, j => T0[i][j])), used = new Uint8Array(open.length);
    for (let k = 0; k < cols.length; k++) {
      let p = -1, big = 1e-7;
      for (let r = 0; r < open.length; r++) if (!used[r] && Math.abs(A[r][k]) > big) { big = Math.abs(A[r][k]); p = r; }
      if (p < 0) continue; // it hangs on the columns kept
      used[p] = 1; out.push(cols[k]);
      const row = A[p], piv = row[k];
      for (let r = 0; r < open.length; r++) {
        if (used[r] || A[r][k] === 0) continue;
        const Ar = A[r], f = Ar[k] / piv;
        for (let q = k + 1; q < cols.length; q++) if (row[q] !== 0) Ar[q] -= f * row[q];
      }
    }
    for (let r = 0; r < open.length; r++) if (!used[r]) out.push(n + m + open[r]);
    return out;
  };

  // a basis to begin from (`warm`): the table built for it. Where what is given is no basis of this programme (not
  // m columns, or columns that hang on one another), it is mended first. A column that stands below nothing in
  // its corner gives its place to its twin (the row with its sign turned), so the corner begun from is feasible in
  // the programme with the twins.
  const c1 = new Float64Array(W);
  for (let i = 0; i < m; i++) if (artificial[i]) c1[n + m + i] = 1;
  let mended = false;
  if (warm) {
    const seen = new Uint8Array(TWIN), given = [];
    for (const j of warm) { if (!(Number.isInteger(j) && j >= 0 && j < TWIN)) return null; if (!seen[j]) { seen[j] = 1; given.push(j); } }
    let stands = given.length === m;
    if (stands) { basis.set(given); stands = table(); }
    if (!stands) { basis.set(mend(given)); if (!table()) return null; mended = true; }
    let twins = 0;
    for (let k = 0; k < m; k++) {
      if (T[k][RHS] >= -feasTol) { if (T[k][RHS] < 0) settle(k); continue; }
      const row = T[k], c = basis[k], twin = TWIN + k;
      twinOf[k] = c;
      for (let j = 0; j < W; j++) if (row[j] !== 0) row[j] = -row[j];
      row[twin] = 1; basis[k] = twin; c1[twin] = 1; twins++;
      for (let i = 0; i < m; i++) T0[i][twin] = -T0[i][c];
    }
    if (twins) rows0 = listed();
    good.set(basis);
  }
  // phase 1: drive the artificials (and the twins) to zero
  let d = reduced(c1);
  let open = !warm;
  if (warm) for (let i = 0; i < m && !open; i++) if (blocked(basis[i])) open = true;
  if (open) run(d, j => !blocked(j), c1);
  let infeasibility = 0;
  // what is left of a row counts only beyond the row's own push: a row that asks for nothing and that no column can
  // help is left short by exactly its push, and many of those must not add up to an impossible programme. So the
  // measure is the row left shortest, not the sum over the rows: a row that hangs on other pushed rows is short by
  // a few pushes more, and a sum of such grows with the programme (seen 2026-12-11: 294 rows asking nothing, each
  // short by 3.6e-9 at most, summed to 1.19e-7 on 2,233 rows by 3,137 columns and called impossible at 1e-7)
  for (let i = 0; i < m; i++) {
    if (!blocked(basis[i])) continue;
    if (basis[i] >= TWIN) { infeasibility = Math.max(infeasibility, T[i][RHS] - 1e-9); continue; }
    const k = basis[i] - n - m; infeasibility = Math.max(infeasibility, (T[i][RHS] - nudge[k]) / Math.max(1, asked[k]));
  }
  // (from a basis given, "nothing satisfies it" is left to the solve from nothing to say)
  if (infeasibility > 1e-7) return warm ? null : { status: 'infeasible' };
  // an artificial still basic sits at zero: pivot it out where a real column can take its place
  let swapped = false;
  for (let i = 0; i < m; i++) {
    if (!blocked(basis[i])) continue;
    let c = -1, big = 1e-7;
    for (let j = 0; j < n + m; j++) if (Math.abs(T[i][j]) > big) { big = Math.abs(T[i][j]); c = j; }
    if (c >= 0) { pivot(d, i, c); swapped = true; }
  }
  if (swapped) refresh(c1, d, -1);
  if (warm) for (let i = 0; i < m; i++) if (basis[i] >= TWIN) return null; // (a twin can always leave for its column: not reached)
  // phase 2: the real cost (scaled columns)
  const c2 = new Float64Array(W);
  for (let j = 0; j < n; j++) c2[j] = problem.cost[j] * colScale[j];
  d = reduced(c2);
  if (run(d, j => !blocked(j), c2) === 'unbounded') return warm ? null : { status: 'unbounded' };

  const x = new Float64Array(n);
  for (let i = 0; i < m; i++) if (basis[i] < n) x[basis[i]] = Math.max(0, T[i][RHS]) * colScale[basis[i]];
  // the price of row i is minus the reduced cost of its unit column, undone for the sign flip and the row scale
  const y = new Float64Array(m);
  for (let i = 0; i < m; i++) y[i] = -d[n + m + i] * sign[i] * rowScale[i];
  let value = 0;
  for (let j = 0; j < n; j++) value += problem.cost[j] * x[j];
  const slack = problem.rows.map(r => r.a.reduce((s, [j, v]) => s + v * x[j], 0) - r.b);
  const proof = checkBound(problem, y);
  return { status: 'optimal', x: Array.from(x), value, y: proof.y, bound: proof.bound, slack, rebuilt, pivots, basis: Array.from(basis), warmed: !!warm, mended };
}

/**
 * The lower bound that row prices `y` prove on cost · x over every feasible x, computed from the problem's own
 * numbers: { bound, y, excess }. Weak duality: with y_i >= 0 on >= rows, <= 0 on <= rows and any sign on = rows,
 *   cost · x  >=  y · b  -  Σ_j max(0, Σ_i y_i a_ij - cost_j) · x_j     for every feasible x.
 * Prices of the wrong sign for their row are set to zero first (that keeps them valid). A column whose priced value
 * exceeds its cost is charged at its upper limit problem.upper[j] (a number no feasible x_j of interest can pass).
 * Columns without a limit must fit outright. A zero-cost column (an instant conversion) cannot be scaled to fit, so
 * its overrun is first moved onto the price of a row it draws on (raising the price of a >= row where the column's
 * coefficient is negative lowers the column's priced value, and any such price is still a valid one); the columns
 * that feed that row then have to fit in turn, so a row that no zero-cost column feeds is taken where there is one. If a zero-cost column has no such row, nothing is proven (-Infinity).
 * Then the prices are scaled down by one factor until every column with a positive cost fits, which keeps the
 * zero-cost ones fitting. `excess` is the largest overrun found before any of this (0 for exact prices); the
 * returned y is the final one, and `bound` is computed from it.
 */
export function checkBound(problem, yIn) {
  const n = problem.cost.length;
  const y = Array.from(yIn, (v, i) => {
    const op = problem.rows[i].op;
    return !Number.isFinite(v) ? 0 : op === '>=' ? Math.max(0, v) : op === '<=' ? Math.min(0, v) : v;
  });
  const priced = new Float64Array(n);
  let by = 0;
  problem.rows.forEach((r, i) => {
    if (y[i] === 0) return;
    by += y[i] * r.b;
    for (const [j, v] of r.a) priced[j] += y[i] * v;
  });
  const limit = j => (problem.upper && Number.isFinite(problem.upper[j]) ? problem.upper[j] : null);
  let excess = 0, shrink = 1;
  for (let j = 0; j < n; j++) excess = Math.max(excess, priced[j] - problem.cost[j]);

  // zero-cost columns without a limit: move the overrun onto the price of the row the column draws on most
  const free = [];
  for (let j = 0; j < n; j++) if (!(problem.cost[j] > 0) && limit(j) === null) free.push(j);
  if (free.some(j => priced[j] > problem.cost[j])) {
    const draws = new Map(free.map(j => [j, []]));
    // (fed[i]: whether a move of row i's price up, and down, raises the priced value of some zero-cost column)
    const fed = problem.rows.map(() => [false, false]);
    problem.rows.forEach((r, i) => { for (const [j, v] of r.a) if (draws.has(j)) { if (v < 0 ? r.op !== '<=' : v > 0 && r.op !== '>=') draws.get(j).push([i, v]); if (v !== 0) fed[i][v > 0 ? 0 : 1] = true; } });
    // the row a column's overrun goes to: one whose move puts no other zero-cost column over where there is one
    // (columns that take no time can feed one another in a ring, a buy and a sale of the same thing: an overrun
    // passed round such a ring grows each time), and of those the one the column draws on most
    const calm = ([i, v]) => !fed[i][v < 0 ? 0 : 1];
    const better = (a, b) => (calm(b) !== calm(a) ? calm(b) : Math.abs(b[1]) > Math.abs(a[1]));
    for (let pass = 0, moved = true; moved; pass++) {
      if (pass > 1000) return { bound: -Infinity, y, excess };
      moved = false;
      for (const j of free) {
        const over = priced[j] - problem.cost[j];
        if (over <= 0) continue;
        const rows = draws.get(j);
        if (!rows.length) return { bound: -Infinity, y, excess };
        const [i, v] = rows.reduce((a, b) => (better(a, b) ? b : a));
        const step = -(over / v) * (1 + 1e-9) - Math.sign(v) * Number.MIN_VALUE;
        y[i] += step; by += step * problem.rows[i].b;
        for (const [k, a] of problem.rows[i].a) priced[k] += step * a;
        moved = true;
      }
    }
  }
  for (let j = 0; j < n; j++) {
    const over = priced[j] - problem.cost[j];
    if (over <= 0 || limit(j) !== null) continue;
    if (!(problem.cost[j] > 0)) return { bound: -Infinity, y, excess };
    shrink = Math.min(shrink, problem.cost[j] / priced[j]);
  }
  let charge = 0;
  for (let j = 0; j < n; j++) {
    const over = shrink * priced[j] - problem.cost[j];
    if (over > 0 && limit(j) !== null) charge += over * limit(j);
  }
  return { bound: shrink * by - charge, y: y.map(v => v * shrink), excess };
}
