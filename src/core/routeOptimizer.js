// Picks one option per row and an order for the rows that minimises total cost.
// Exact (dynamic programming over subsets) for up to 13 rows; local search beyond that.
//
// slots: [{ allowed: [{ optIndex, node, extra? }], pinnedAt: number|null, preds: [slotIndex...] }]
//   extra — optional cost of choosing this option (same units as cost(); may be negative for valuable options)
//   pinnedAt — row must stay at this position; preds — rows that must come before this one.
// cost(fromNode, toNode) — travel cost between nodes.
// Returns { cost, order: [slotIndex], pick: { slotIndex: optIndex } } or null if constraints conflict.
//
// A budget the picks share (opts.budget, with each option's `need`, 0 when absent; app/routePlanner.js: the food the
// slay tasks picked eat from): the picks' needs sum to at most the budget, as a hard rule and not a price on each
// option. Solved by branching on the plain optimum: when its picks need more than the budget, one of its needy picks
// has to go, so the i-th branch drops the i-th of them and keeps those before it; a branch whose plain optimum is no
// better than the best plan within the budget is left (taking options away never lowers the optimum). Exact wherever
// the plain optimizer is (up to EXACT_LIMIT rows). When even the least needy option of every row together needs more
// than the budget (rows locked to needy options), the least total need stands in for the budget, so nothing is added
// to what cannot be avoided. Then the result also has { need (the picks' total), short (need over the budget, or 0) }.

export const EXACT_LIMIT = 13;
const CHANGE_EPS = 0.001; // prefer keeping the current option on exact ties

export function routeCost(cost, startNode, slots, order, pick) {
  let c = 0, prev = startNode;
  for (const s of order) {
    const a = slots[s].allowed.find(x => x.optIndex === pick[s]);
    const nd = a ? a.node : null;
    c += cost(prev, nd) + ((a && a.extra) || 0);
    prev = nd;
  }
  return c;
}

export function optimize(cost, startNode, slots, currentPick, opts = null) {
  const budget = opts && typeof opts.budget === 'number' && !isNaN(opts.budget) ? opts.budget : null;
  if (budget === null) return optimizeFree(cost, startNode, slots, currentPick);
  return optimizeWithin(cost, startNode, slots, currentPick, budget);
}

function optimizeWithin(cost, startNode, slots, currentPick, budget) {
  const TOL = 1e-9;
  const needOf = a => (a && a.need > 0 ? a.need : 0);
  const floorOf = sl => sl.reduce((t, s) => t + Math.min(...s.allowed.map(needOf)), 0);
  const B = Math.max(budget, floorOf(slots));
  // the optimizer's own measure: the route's cost and the tie-breaker for changed picks
  const score = r => r.cost + CHANGE_EPS * r.order.filter(s => currentPick && currentPick[s] !== r.pick[s]).length;
  let best = null;
  const go = sl => {
    if (floorOf(sl) > B + TOL) return; // what this branch keeps already needs too much
    const r = optimizeFree(cost, startNode, sl, currentPick);
    if (!r) return;
    const sc = score(r);
    if (best && sc >= best.score) return;
    const used = [];
    let need = 0;
    for (const s of r.order) { const a = sl[s].allowed.find(x => x.optIndex === r.pick[s]); if (needOf(a) > 0) { used.push([s, a]); need += a.need; } }
    if (need <= B + TOL) { best = { cost: r.cost, order: r.order, pick: r.pick, need, short: Math.max(0, need - budget), score: sc }; return; }
    for (let i = 0; i < used.length; i++) {
      const [s, a] = used[i];
      const rest = sl[s].allowed.filter(x => x !== a);
      if (!rest.length) continue;
      const next = sl.slice();
      next[s] = { ...sl[s], allowed: rest };
      for (let j = 0; j < i; j++) next[used[j][0]] = { ...sl[used[j][0]], allowed: [used[j][1]] };
      go(next);
    }
  };
  go(slots);
  if (!best) return null;
  delete best.score;
  return best;
}

function optimizeFree(cost, startNode, slots, currentPick) {
  const n = slots.length;
  if (n === 0) return { cost: 0, order: [], pick: {} };
  const optCost = (s, a) => (a.extra || 0) + (currentPick && currentPick[s] !== a.optIndex ? CHANGE_EPS : 0);
  const predMask = slots.map(s => (s.preds || []).reduce((m, p) => m | (1 << p), 0));
  const pinAt = new Array(n).fill(-1);
  slots.forEach((s, i) => { if (s.pinnedAt != null) pinAt[s.pinnedAt] = i; });
  if (n > EXACT_LIMIT) return localSearch(cost, startNode, slots, currentPick, pinAt, predMask);

  const K = Math.max(...slots.map(s => s.allowed.length));
  const size = (1 << n) * n * K;
  const dp = new Float64Array(size).fill(Infinity);
  const par = new Int32Array(size).fill(-1);
  const idx = (mask, s, k) => (mask * n + s) * K + k;
  const popc = m => { let c = 0; while (m) { m &= m - 1; c++; } return c; };
  const canPlace = (s, mask) => {
    const pos = popc(mask);
    if (pinAt[pos] !== -1 && pinAt[pos] !== s) return false;
    if (slots[s].pinnedAt != null && slots[s].pinnedAt !== pos) return false;
    return (predMask[s] & mask) === predMask[s];
  };
  for (let s = 0; s < n; s++) {
    if (!canPlace(s, 0)) continue;
    slots[s].allowed.forEach((a, k) => { dp[idx(1 << s, s, k)] = cost(startNode, a.node) + optCost(s, a); });
  }
  for (let mask = 1; mask < (1 << n); mask++) {
    for (let s = 0; s < n; s++) {
      if (!(mask & (1 << s))) continue;
      for (let k = 0; k < slots[s].allowed.length; k++) {
        const cur = dp[idx(mask, s, k)];
        if (cur === Infinity) continue;
        const from = slots[s].allowed[k].node;
        for (let t = 0; t < n; t++) {
          if (mask & (1 << t) || !canPlace(t, mask)) continue;
          const nm = mask | (1 << t);
          slots[t].allowed.forEach((a, k2) => {
            const v = cur + cost(from, a.node) + optCost(t, a);
            const j = idx(nm, t, k2);
            if (v < dp[j]) { dp[j] = v; par[j] = idx(mask, s, k); }
          });
        }
      }
    }
  }
  const full = (1 << n) - 1;
  let best = Infinity, bj = -1;
  for (let s = 0; s < n; s++) for (let k = 0; k < slots[s].allowed.length; k++) {
    const v = dp[idx(full, s, k)];
    if (v < best) { best = v; bj = idx(full, s, k); }
  }
  if (bj < 0) return null;
  const order = [], pick = {};
  for (let j = bj; j >= 0; j = par[j]) {
    const k = j % K, s = Math.floor(j / K) % n;
    order.unshift(s); pick[s] = slots[s].allowed[k].optIndex;
  }
  return { cost: routeCost(cost, startNode, slots, order, pick), order, pick };
}

function valid(order, pinAt, predMask) {
  let mask = 0;
  for (let p = 0; p < order.length; p++) {
    const s = order[p];
    if (pinAt[p] !== -1 && pinAt[p] !== s) return false;
    if ((predMask[s] & mask) !== predMask[s]) return false;
    mask |= 1 << s;
  }
  return true;
}

// Topological order that respects preds and pins (used as a valid starting point).
function seedOrder(slots, pinAt, predMask) {
  const n = slots.length, out = [];
  let mask = 0;
  for (let p = 0; p < n; p++) {
    let pick = pinAt[p];
    if (pick === -1) pick = [...Array(n).keys()].find(s => !(mask & (1 << s)) && slots[s].pinnedAt == null && (predMask[s] & mask) === predMask[s]);
    if (pick === undefined || pick === -1) return null;
    out.push(pick); mask |= 1 << pick;
  }
  return out;
}

function localSearch(cost, startNode, slots, currentPick, pinAt, predMask) {
  const n = slots.length;
  const seed = seedOrder(slots, pinAt, predMask);
  if (!seed) return null;
  let best = null;
  for (let restart = 0; restart < 60; restart++) {
    let order = seed.slice();
    if (restart > 0) {
      for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
      if (!valid(order, pinAt, predMask)) order = seed.slice();
    }
    const pick = {};
    slots.forEach((s, i) => { pick[i] = (s.allowed.find(a => a.optIndex === (currentPick || {})[i]) || s.allowed[0]).optIndex; });
    let c = routeCost(cost, startNode, slots, order, pick), improved = true;
    while (improved) {
      improved = false;
      for (const s of [...order]) {
        if (slots[s].pinnedAt != null) continue;
        const base = order.filter(x => x !== s);
        for (let p = 0; p <= base.length; p++) {
          const cand = [...base.slice(0, p), s, ...base.slice(p)];
          if (!valid(cand, pinAt, predMask)) continue;
          for (const a of slots[s].allowed) {
            const pk = { ...pick, [s]: a.optIndex };
            const v = routeCost(cost, startNode, slots, cand, pk);
            if (v < c - 1e-6) { c = v; order = cand; pick[s] = a.optIndex; improved = true; }
          }
        }
      }
    }
    if (!best || c < best.cost) best = { cost: c, order: [...order], pick: { ...pick } };
  }
  return best;
}
