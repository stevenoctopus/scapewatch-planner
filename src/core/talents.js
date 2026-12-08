// Delve / Fortify talent trees (raid-trees.json). Points = that skill's level. A node needs its `requires` nodes
// (the starter counts as owned) and its `requiresLevel`. Refunding a node costs 3 reroll credits and is only allowed
// when no allocated node depends on it (game rules from RaidTreeEffects).
//
// planTree picks nodes to maximise total value (hours saved), greedily by value per point including the
// prerequisite path, and decides whether a re-spec (refunds) is worth its credits versus just adding new points.
//
// The two trees compared:
//   keep    what is held, with the free points added on top (no refund);
//   re-spec the tree grown from nothing where a held node counts its value plus its own refund (3 credits at
//           creditHours): keeping it saves that refund. Its total is Σ value − refund cost, up to a constant, so the
//           growth weighs each swap of a held node for a better one against that node's refund, and a re-spec
//           refunds only the nodes whose swap beats it (at creditHours 0 it is the best tree from scratch; with
//           creditHours not finite nothing is refunded).
// The growth is greedy (value per point of a node and its missing prerequisites): not a proof of the best tree.

export const REFUND_CREDITS = 3;

export function planTree({ tree, allocated = [], level = 1, nodeValue, creditHours = 0 }) {
  if (!tree || !tree.nodes) return null;
  const byId = {};
  for (const n of tree.nodes) byId[n.id] = n;
  const starter = tree.starter && tree.starter.id;
  const points = Math.max(0, level || 1);
  const val = {};
  const plain = id => (id in val ? val[id] : (val[id] = Math.max(0, nodeValue(byId[id]) || 0)));
  const v = plain;
  const can = (n, have) => (!n.requiresLevel || level >= n.requiresLevel) && (n.requires || []).every(r => r === starter || have.has(r));

  function grow(start, v = plain) {
    const have = new Set(start);
    while (have.size < points) {
      // best path: node + its missing prerequisites (one level deep chains handled by repeated growth)
      let best = null;
      for (const n of tree.nodes) {
        if (have.has(n.id) || n.id === starter) continue;
        if (n.requiresLevel && level < n.requiresLevel) continue;
        const path = [];
        const need = id => { if (id === starter || have.has(id) || path.includes(id)) return true; const x = byId[id]; if (!x || (x.requiresLevel && level < x.requiresLevel)) return false; for (const r of x.requires || []) if (!need(r)) return false; path.push(id); return true; };
        if (!need(n.id)) continue;
        if (have.size + path.length > points) continue;
        const gain = path.reduce((a, id) => a + v(id), 0);
        const score = gain / path.length;
        if (!best || score > best.score) best = { path, score, gain };
      }
      if (!best || best.gain <= 0) break;
      for (const id of best.path) have.add(id);
    }
    return have;
  }
  const total = set => [...set].reduce((a, id) => a + v(id), 0);
  const cur = new Set(allocated.filter(id => byId[id]));
  const keep = grow(cur);                 // add points to what you have
  // from scratch, a held node worth its value and its refund; no refund at all when a credit has no finite price
  const bonus = REFUND_CREDITS * creditHours;
  const fresh = isFinite(bonus) ? grow(new Set(), bonus > 0 ? id => plain(id) + (cur.has(id) ? bonus : 0) : plain) : keep;
  const refunds = [...cur].filter(id => !fresh.has(id));
  const respecGain = total(fresh) - total(keep);
  const respecCost = refunds.length * REFUND_CREDITS * creditHours;
  const respec = refunds.length > 0 && respecGain > respecCost;
  const target = respec ? fresh : keep;
  // order: refunds leaf-first; allocations prerequisites-first
  const refundOrder = [];
  if (respec) {
    const left = new Set(cur);
    let progress = true;
    const toGo = new Set(refunds);
    while (toGo.size && progress) {
      progress = false;
      for (const id of [...toGo]) {
        const dependents = [...left].some(o => o !== id && (byId[o].requires || []).includes(id));
        if (!dependents) { refundOrder.push(id); toGo.delete(id); left.delete(id); progress = true; }
      }
    }
  }
  const base = new Set(respec ? [...cur].filter(id => fresh.has(id)) : cur);
  const allocOrder = [];
  const todo = new Set([...target].filter(id => !base.has(id)));
  let progress = true;
  while (todo.size && progress) {
    progress = false;
    for (const id of [...todo]) if (can(byId[id], base)) { allocOrder.push(id); base.add(id); todo.delete(id); progress = true; }
  }
  return { points, spent: cur.size, value: total(target), valueNow: total(cur), keepValue: total(keep), freshValue: total(fresh),
    respec, respecGain, respecCost, refunds: refundOrder, allocations: allocOrder, values: val };
}
