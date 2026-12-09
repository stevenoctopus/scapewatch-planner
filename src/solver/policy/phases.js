// The phase programme: play split into phases by unlocks, as one economy (bound/economy.js).
//
// What an account owns sets its rates, so a route is a row of phases: each lasts until an unlock is won and has the
// rates that hold while it lasts. Within a phase the order of play is left free, as in the economy; between phases
// it is kept:
//   - what a phase makes is there in every later phase, and in no earlier one;
//   - a need can be due by the end of a phase (the unlock that ends it); the others are met by the end of the last.
// Its value is the hours of the whole row of phases: the figure by which one order of unlocks is told from another.
//
// With rates that are an account's own (plan.js) it is an ESTIMATE, as the plan is. Rough on purpose: a phase's
// rates are the same from its first hour to its last (the levels gained inside it are not foreseen), and a need is
// counted in the mean, as everywhere in the economy.

/**
 * model: { resources, needs } of an economy; phases: [{ columns, due?: [need id] }] in the order of play, each with
 * the columns (the rates) of its own. Returns the economy of the whole row: { resources, columns, needs } for
 * economy.js solveEconomy. A column of the last phase keeps its id, one of phase k (from 0) is `id@pk`; a resource
 * as it stands at the end of phase k is `res@pk`, at the end of the last phase `res`. One phase gives the model as
 * it is.
 */
export function phased({ resources, needs }, phases) {
  const last = phases.length - 1;
  if (last < 0) throw new Error('phases: no phase');
  if (last === 0) return { resources, columns: phases[0].columns, needs };
  const at = (id, k) => (k === last ? id : id + '@p' + k);
  const dueIn = new Map();
  phases.forEach((p, k) => { for (const id of p.due || []) dueIn.set(id, k); });
  const known = new Set(needs.map(n => n.id));
  for (const id of dueIn.keys()) if (!known.has(id)) throw new Error('phases: no need ' + id);
  // A resource has a row of its own at the end of a phase before the last only where that phase can run short of
  // it: a column of the phase uses it, or a need on it is due there. Where the phase only makes it, having enough
  // through the phase before says it all (what is free is there from the start), and the row is left out.
  const rows = phases.map(() => new Set());
  phases.forEach((p, k) => {
    for (const c of p.columns) {
      for (const [res, v] of Object.entries(c.uses || {})) if (v > 0) rows[k].add(res);
      for (const [res, v] of Object.entries(c.makes || {})) if (v < 0) rows[k].add(res);
    }
  });
  for (const n of needs) if (dueIn.has(n.id)) for (const [res] of n.terms) rows[dueIn.get(n.id)].add(res);
  const has = (res, k) => k === last || rows[k].has(res);
  const all = {};
  for (const [res, r] of Object.entries(resources)) for (let k = 0; k <= last; k++) if (has(res, k)) all[at(res, k)] = r;
  // a column of phase j makes and uses its things in phase j: they count through the end of j and of every later phase
  const through = (amounts, j) => {
    const out = {};
    for (const [res, v] of Object.entries(amounts || {})) for (let k = j; k <= last; k++) if (has(res, k)) out[at(res, k)] = v;
    return out;
  };
  const columns = [];
  phases.forEach((p, j) => {
    for (const c of p.columns) {
      const col = { ...c, id: at(c.id, j), makes: through(c.makes, j) };
      if (c.uses) col.uses = through(c.uses, j);
      columns.push(col);
    }
  });
  const placed = needs.map(n => (dueIn.has(n.id) && dueIn.get(n.id) < last ? { ...n, terms: n.terms.map(([res, coef]) => [at(res, dueIn.get(n.id)), coef]) } : n));
  return { resources: all, columns, needs: placed };
}
