// The relaxed economy: the linear programme whose value is a lower bound on the hours any way of playing needs.
//
//   resources   things that are counted: XP in a skill, an item, a kind of roll, Lucky slots, …
//   columns     things the player can do, in any amount: each costs `hours` per unit (0 for an instant step), makes
//               some resources and uses some
//   needs       what the log requires: Σ coef × (amount of a resource ever made) >= atLeast
//
// It is a bound because of what it leaves out, and only as long as it leaves nothing IN the player's favour out:
//   - every column's `makes` per hour must be at least what the game can ever give (best-ever rates), and
//   - a resource may only hold a need up, or hold a conversion back, when EVERY way the game makes it is a column
//     here. Such a resource is `closed`. One that still has a source outside the model is open: it is treated as
//     free, so a need on it is dropped (and reported in `omitted`), and a column that uses it is not held back.
// Dropping a need or a limit can only lower the answer, so the answer stays a valid floor while the model is
// still being filled in; it rises as resources are closed.
//
// `free` on a resource is a one-off amount that costs no time (quest rewards, a starting balance).
// The answer `hours` is the bound checkBound() proves from the row prices, not the solver's own optimum.
import { solveLP, checkBound } from '../lp/lp.js';

/**
 * model: { resources: { id: { closed, free?, sources?, missing? } },
 *          columns: [{ id, hours, makes?: { res: n }, uses?: { res: n } }],
 *          needs: [{ id, terms: [[res, coef], …], atLeast }] }
 * Returns { status, hours, value, x: Map(column id → amount), covered: [need id], omitted: [{ id, open: [res] }],
 *           price: Map(need id → hours of the floor this need holds up), merged: Map(need id → { resource, amount,
 *           ids }) for the needs on one resource, which share a row held by the largest, rows, columns,
 *           rowPrices: Map(row key → the row's price) }.
 * With { prices } (an earlier result's rowPrices) nothing is solved: `hours` is what those prices prove for this
 * model, a valid floor for it that is never above the solved one (status 'priced').
 * With { active } (a Set of resource ids, kept by the caller from solve to solve) the balance of a resource marked
 * `lazy` (one that seldom holds anything up: most of a queue's keys) is left out unless the set has it; the rows an
 * answer breaks are added to the set and it is solved again (`solves`: how often), until none is broken. The answer
 * is that of the whole programme, from fewer rows; a row left out has no price (0, which is its price).
 * With { tie } (column → the hours it is worth to something else, per unit; Steven, 12 December 2026: of a step's
 * answers of the same hours "take the tied answer worth most to the rest") the answer is one of the cheapest that
 * is worth the most by it: the programme is solved once more with the hours held to the least found (a row more:
 * Σ hours × amount <= that, a part in 1e9 above) for the least of Σ max(0, hours − worth) × amount, each column's time beyond what it
 * is worth, never below nothing. `hours`, the prices and the proof stay those of the first solve; `x` is the
 * second's, and `tied` says so. Where the second solve does not come through, the first answer stands (`tied`
 * false): it is as cheap, and only not chosen among its equals.
 */
export function solveEconomy({ resources, columns, needs }, { prices, active = null, every, warm = null, tie = null } = {}) {
  const known = res => { if (!resources[res]) throw new Error('economy: resource ' + res + ' is not declared'); return resources[res]; };
  const makers = new Map(), users = new Map();
  const push = (map, res, j, v) => { if (v) (map.get(res) || map.set(res, []).get(res)).push([j, v]); };
  columns.forEach((c, j) => {
    if (!(c.hours >= 0)) throw new Error('economy: column ' + c.id + ' has no hours');
    for (const [res, v] of Object.entries(c.makes || {})) { known(res); if (!(v >= 0)) throw new Error('economy: column ' + c.id + ' makes a negative amount of ' + res); push(makers, res, j, v); }
    for (const [res, v] of Object.entries(c.uses || {})) { known(res); if (!(v >= 0)) throw new Error('economy: column ' + c.id + ' uses a negative amount of ' + res); push(users, res, j, v); }
  });
  const free = res => resources[res].free || 0;

  // needs: covered when every resource they count is closed
  const covered = [], omitted = [], rows = [], rowNeeds = [], rowKeys = [];
  const single = new Map(); // resource → { amount, ids, top }: one-resource needs merge into the largest
  for (const n of needs) {
    const open = [...new Set(n.terms.map(([res]) => res).filter(res => !known(res).closed))];
    if (open.length) { omitted.push({ id: n.id, open }); continue; }
    covered.push(n.id);
    const terms = n.terms.filter(([, coef]) => coef > 0);
    if (terms.length === 1) {
      const [res, coef] = terms[0], amount = n.atLeast / coef;
      const s = single.get(res) || single.set(res, { amount: -Infinity, ids: [], top: null }).get(res);
      s.ids.push(n.id);
      if (amount > s.amount) { s.amount = amount; s.top = n.id; }
      continue;
    }
    const a = new Map();
    let b = n.atLeast;
    for (const [res, coef] of terms) {
      b -= coef * free(res);
      for (const [j, v] of makers.get(res) || []) a.set(j, (a.get(j) || 0) + coef * v);
    }
    addNeedRow(n.id, a, b, 'need:' + n.id);
  }
  const merged = new Map(); // the need that stands for a merged row → { resource, amount, ids }
  for (const [res, s] of single) {
    const a = new Map((makers.get(res) || []).map(([j, v]) => [j, v]));
    merged.set(s.top, { resource: res, amount: s.amount, ids: s.ids });
    addNeedRow(s.top, a, s.amount - free(res), 'res:' + res);
  }
  function addNeedRow(id, a, b, key) {
    if (b <= 0) return; // met by what is free
    if (!a.size) throw new Error('economy: need ' + id + ' counts only things no column makes');
    rows.push({ a: [...a], op: '>=', b }); rowNeeds.push(id); rowKeys.push(key);
  }
  // balances: a closed resource cannot be used more than is made or given (one marked `exact` is used exactly as
  // much as is made or given: what its makers make beside it is then not to be had without its users. One row with
  // '=': two rows, "no more" and "no fewer", are each pushed a little by the solver and cannot both hold)
  const lazy = []; // (rows that may be left out: see `active`)
  for (const [res, list] of users) {
    if (!resources[res].closed) continue;
    const a = new Map();
    for (const [j, v] of makers.get(res) || []) a.set(j, (a.get(j) || 0) + v);
    for (const [j, v] of list) a.set(j, (a.get(j) || 0) - v);
    const row = { a: [...a].filter(([, v]) => v !== 0), op: resources[res].exact ? '=' : '>=', b: -free(res) };
    if (active && !prices && resources[res].lazy && !active.has(res)) { lazy.push({ res, row }); continue; }
    rows.push(row); rowNeeds.push(null); rowKeys.push('bal:' + res);
  }

  const price = new Map(covered.map(id => [id, 0]));
  const x = new Map();
  if (!rows.length && !lazy.length) return { status: 'optimal', hours: 0, value: 0, x, covered, omitted, price, merged, rows: 0, columns: columns.length };
  const problem = { cost: columns.map(c => c.hours), rows };
  if (prices) { // no solve: what these row prices prove for this programme (weak duality, checkBound)
    const proof = checkBound(problem, rowKeys.map(k => prices.get(k) || 0));
    rows.forEach((r, i) => { if (rowNeeds[i] !== null) price.set(rowNeeds[i], proof.y[i] * r.b); });
    return { status: 'priced', hours: Math.max(0, proof.bound), x, covered, omitted, price, merged, rows: rows.length, columns: columns.length };
  }
  // `warm`: an object the caller keeps from solve to solve; its `basis` is the answer before by the names of its
  // columns ('c:' + id) and rows ('s:' + key the surplus or slack, 'u:' + key the unit column), `keys` the row keys
  // of that programme. A solve begins from the names this programme has too, each row the programme before did not
  // have on its own unit column (lp.js `warm`: what is then no basis here is mended there), and leaves its own
  // answer's names there. With no such object the rounds of this solve (see `active`) still begin each from the
  // round before: the answers are kept for the length of the solve.
  const kept = warm || {};
  const named = () => {
    if (!kept.basis) return null;
    const n = columns.length, m = rows.length, col = new Map(columns.map((c, j) => [c.id, j])), rowAt = new Map(rowKeys.map((k, i) => [k, i]));
    const out = [], stood = new Uint8Array(m);
    for (const name of kept.basis) {
      const kind = name[0], id = name.slice(2);
      if (kind === 'c') { if (col.has(id)) out.push(col.get(id)); continue; }
      const i = rowAt.get(id);
      if (i !== undefined) { out.push(kind === 's' ? n + i : n + m + i); stood[i] = 1; }
    }
    // (a row the programme before did not have stands on its own unit column; where that still does not make one
    // column a row, lp.js mends it)
    if (kept.keys) for (let i = 0; i < m; i++) if (!stood[i] && !kept.keys.has(rowKeys[i])) out.push(n + m + i);
    return out.length ? out : null;
  };
  const names = basis => { const n = columns.length, m = rows.length; return basis.map(j => (j < n ? 'c:' + columns[j].id : j < n + m ? 's:' + rowKeys[j - n] : 'u:' + rowKeys[j - n - m])); };
  let lp, solves = 0, pivots = 0;
  // (a fault of the solver carries the programme it faulted on, `programme`, with the basis it was begun from and
  // the names of its columns and rows: scripts/route-build.mjs writes it out to be solved again and looked into)
  const solve = options => { try { return solveLP(problem, options); } catch (e) { if (e && e.fault && !e.programme) e.programme = { ...problem, warm: options.warm || null, columns: columns.map(c => c.id), rowKeys }; throw e; } };
  for (;;) {
    lp = solve({ ...(every ? { every } : {}), warm: named() }); solves++; pivots += lp.pivots || 0;
    if (lp.status === 'optimal') { kept.basis = names(lp.basis); kept.keys = new Set(rowKeys); }
    if (lp.status !== 'optimal') throw new Error('economy: the programme is ' + lp.status + ' (a need that the columns cannot meet, or a column that makes time)');
    // the answer and its proof go together: `hours` is what the prices prove. Where they prove far less than the
    // answer costs (the prices came out wrong, or the answer is not the cheapest), it is solved once more from
    // nothing, and what is still not proven is a fault of the solver, not an answer (lp.js orElse)
    // (no answer takes less than no time: every column's hours are nothing or more, so nothing is a floor the prices
    // need not prove. A step the account all but has costs 5.6e-9 hours on columns that take no time, and of such
    // columns the prices prove nothing at all: 2026-12-12, the Fortress ledger of a real account)
    const unproven = a => a.value - Math.max(0, a.bound) > 1e-4 * Math.max(1, Math.abs(a.value));
    if (unproven(lp)) {
      lp = solve(every ? { every } : {}); solves++; pivots += lp.pivots || 0;
      // (the error carries the programme as it was solved, `programme`, to look into it: lp.js faulted hands it on)
      // (the prices of a programme with rows left out can prove nothing where a column that takes no time draws only on
      // such rows: its overrun has no row to go to. The rows left out all come in, and it is solved as the whole
      // programme before anything is called a fault. 2026-12-12: a set crafted by a real account, 0.196 hours)
      const out = lazy.filter(({ res }) => !active.has(res));
      if ((lp.status !== 'optimal' || unproven(lp)) && out.length) { for (const { res, row } of out) { active.add(res); rows.push(row); rowNeeds.push(null); rowKeys.push('bal:' + res); } continue; }
      if (lp.status !== 'optimal' || unproven(lp)) throw Object.assign(new Error('economy: the answer is not proven (it costs ' + lp.value + ', the prices prove ' + lp.bound + ')'), { fault: true, programme: { cost: problem.cost, rows: problem.rows, ids: columns.map(c => c.id), keys: rowKeys } });
      kept.basis = names(lp.basis); kept.keys = new Set(rowKeys);
    }
    // the rows left out that this answer breaks come in, and it is solved again; an answer that breaks none of
    // them is the answer of the whole programme (it is allowed there, and no answer of the whole is cheaper)
    const broken = lazy.filter(({ res, row }) => {
      if (active.has(res)) return false;
      let left = -row.b, size = Math.abs(row.b);
      for (const [j, v] of row.a) { left += v * lp.x[j]; size += Math.abs(v * lp.x[j]); }
      return left < -1e-7 * (1 + size);
    });
    if (!broken.length) break;
    for (const { res, row } of broken) { active.add(res); rows.push(row); rowNeeds.push(null); rowKeys.push('bal:' + res); }
  }
  // (`tie`: among the answers as cheap, the one worth most. A row left out that the new answer breaks comes in, and
  // the second solve is made again: the first answer did not break it, and is still the cheapest with it)
  let xs = lp.x, tied = false;
  if (tie) {
    const cost = columns.map(c => Math.max(0, c.hours - (tie(c) || 0)));
    const budget = { a: columns.map((c, j) => [j, c.hours]).filter(([, v]) => v > 0), op: '<=', b: lp.value * (1 + 1e-9) + 1e-12 };
    try {
      for (let from = lp.basis, was = rows.length; ;) {
        // (the first answer's basis, the new rows on their own unit columns: the rows are one more now)
        const n = columns.length, m = rows.length + 1, begin = [...from.map(j => (j < n + was ? j : j + (m - was))), ...Array.from({ length: m - was }, (_, k) => n + m + was + k)];
        const second = solveLP({ cost, rows: [...rows, budget] }, { ...(every ? { every } : {}), warm: begin });
        if (second.status !== 'optimal') break;
        const broken = lazy.filter(({ res, row }) => {
          if (active.has(res)) return false;
          let left = -row.b, size = Math.abs(row.b);
          for (const [j, v] of row.a) { left += v * second.x[j]; size += Math.abs(v * second.x[j]); }
          return left < -1e-7 * (1 + size);
        });
        if (!broken.length) { xs = second.x; tied = true; break; }
        // (the budget row was the last: the basis is told as if the new rows came after the old ones and before it)
        from = second.basis.map(j => (j === n + m - 1 ? -1 : j >= n + m ? (j === n + 2 * m - 1 ? -1 : j - 1) : j)).filter(j => j >= 0); was = rows.length;
        for (const { res, row } of broken) { active.add(res); rows.push(row); rowNeeds.push(null); rowKeys.push('bal:' + res); }
      }
    } catch (e) { tied = false; xs = lp.x; }
  }
  columns.forEach((c, j) => { if (xs[j] > 0) x.set(c.id, xs[j]); });
  rows.forEach((r, i) => { if (rowNeeds[i] !== null) price.set(rowNeeds[i], lp.y[i] * r.b); });
  const rowPrices = new Map(rowKeys.map((k, i) => [k, lp.y[i]]));
  return { status: lp.status, hours: Math.max(0, lp.bound), value: lp.value, x, covered, omitted, price, merged, rowPrices, rows: rows.length, columns: columns.length, solves, pivots, warmed: !!lp.warmed, ...(tie ? { tied } : {}) };
}

/**
 * What things made and used are worth in hours of the floor, by the row prices of a solve of `model` (its
 * rowPrices). Returns worth({ makes?: { res: n }, uses?: { res: n } }): the hours by which that much, made and
 * used once more, lowers the floor at those prices. Every column of the model is worth at most its own time (the
 * prices are a proof of the floor), and a column in the answer is worth exactly its time. A resource that is open
 * or whose rows hold nothing up is worth nothing.
 */
export function worth({ resources, needs }, rowPrices) {
  const y = key => rowPrices.get(key) || 0;
  const made = new Map(); // resource → hours per unit made
  const add = (res, v) => { if (v) made.set(res, (made.get(res) || 0) + v); };
  for (const res of Object.keys(resources)) add(res, y('res:' + res) + y('bal:' + res));
  for (const n of needs) {
    const terms = n.terms.filter(([, coef]) => coef > 0);
    if (terms.length > 1) for (const [res, coef] of terms) add(res, coef * y('need:' + n.id));
  }
  const known = res => { if (!resources[res]) throw new Error('economy: resource ' + res + ' is not declared'); return res; };
  return ({ makes = {}, uses = {} }) => {
    let hours = 0;
    for (const [res, n] of Object.entries(makes)) hours += n * (made.get(known(res)) || 0);
    for (const [res, n] of Object.entries(uses)) hours -= n * y('bal:' + known(res));
    return hours;
  };
}
