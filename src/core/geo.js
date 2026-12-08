// Walking distances, computed exactly the way the game does it:
// node -> its nearest bank (nearestBankPath) -> bank-to-bank path (paths.json) -> other bank -> node.
// Mirrors the client's computeWaypoints/getPathDistance (game build 1ee9461a1122).

export function createGeo(nodesList, pathsData) {
  const nodesById = {};
  for (const n of nodesList) nodesById[n.id] = n;
  const bankPaths = (pathsData && pathsData.bankPaths) || {};
  const cache = new Map();

  function waypoints(fromId, toId) {
    const n = nodesById[fromId], i = nodesById[toId];
    if (!n || !i) return null;
    if (n.id === i.id) return [{ x: n.position.x, y: n.position.y }];
    const r = [];
    if (n.type !== 'bank' && n.nearestBankPath) for (const p of n.nearestBankPath) r.push(p);
    else r.push(n.position);
    const a = n.type === 'bank' ? n.id : n.nearestBankId;
    const b = i.type === 'bank' ? i.id : i.nearestBankId;
    if (a !== b) {
      let u = bankPaths[a + ':' + b], rev = false;
      if (!u) { u = bankPaths[b + ':' + a]; rev = true; }
      if (u) {
        if (rev) for (let m = u.length - 2; m >= 0; m--) r.push(u[m]);
        else for (let p = 1; p < u.length; p++) r.push(u[p]);
      }
    }
    if (i.type !== 'bank' && i.nearestBankPath) for (let f = i.nearestBankPath.length - 2; f >= 0; f--) r.push(i.nearestBankPath[f]);
    return r;
  }

  /** Walking distance in map pixels between two node ids (0 if unknown or the same). */
  // (kept in a flat table by node number: the simulator asks for millions of pairs a step; a pair with an id the map
  // doesn't hold goes by the keyed cache, as before)
  const numOf = new Map(nodesList.map((n, i) => [n.id, i])), NN = nodesList.length;
  const table = NN * NN <= 4e6 ? new Float64Array(NN * NN).fill(-1) : null;
  function dist(a, b) {
    if (!a || !b || a === b) return 0;
    const ia = table ? numOf.get(a) : undefined, ib = ia === undefined ? undefined : numOf.get(b);
    if (ib !== undefined) { const t = table[ia * NN + ib]; if (t >= 0) return t; }
    const k = ib === undefined ? a + '|' + b : null;
    let v = k === null ? undefined : cache.get(k);
    if (v !== undefined) return v;
    const w = waypoints(a, b);
    v = 0;
    if (w) for (let s = 1; s < w.length; s++) v += Math.hypot(w[s].x - w[s - 1].x, w[s].y - w[s - 1].y);
    if (k === null) table[ia * NN + ib] = v; else cache.set(k, v);
    return v;
  }

  function nearestBank(nodeId) {
    const n = nodesById[nodeId];
    return n && n.nearestBankId && n.nearestBankId !== nodeId ? n.nearestBankId : null;
  }

  // Teleport charges (from crystals) fire on their own when the next task is far: T1 over 15,000 px → a random bank,
  // T2 over 12,000 → the destination's nearest bank, T3 over 10,000 → the destination. Highest tier first.
  const TELE_THRESHOLD = { 1: 15000, 2: 12000, 3: 10000 };
  let teleTier = 0;
  const banks = nodesList.filter(n => n.type === 'bank').map(n => n.id);
  const avgFromBanks = new Map();
  function bankToNode(b) {
    const n = nodesById[b];
    if (!n) return 0;
    return n.type === 'bank' ? 0 : (n.nearestBankDistance != null ? n.nearestBankDistance : dist(n.nearestBankId, b));
  }
  function randomBankTo(b) {
    if (avgFromBanks.has(b)) return avgFromBanks.get(b);
    let s = 0;
    for (const k of banks) s += dist(k, b);
    const v = banks.length ? s / banks.length : 0;
    avgFromBanks.set(b, v);
    return v;
  }
  /** Travel cost in walking pixels, with a teleport where you have charges. */
  function travelTier(a, b, tier) {
    const d = dist(a, b);
    if (!tier || d <= TELE_THRESHOLD[tier]) return d;
    if (tier === 3) return 0;
    if (tier === 2) return Math.min(d, bankToNode(b));
    return randomBankTo(b); // a random bank, then walk: the game teleports even when that ends up longer
  }
  // A charge is finite and the game spends one on every trip past the threshold, so a teleport now takes one away
  // from a later far trip. What that later teleport would have saved is the charge's price: the average saving over
  // all far trips on the map (chargeWorth). A trip only just past the threshold saves less than that, so it costs
  // more than walking would and the planner avoids it; a really long trip saves more and is worth the charge.
  let chargeFactor = 1;
  const worth = {};
  function chargeWorth(tier) {
    if (worth[tier] != null) return worth[tier];
    const ids = nodesList.filter(n => n.type !== 'bank').map(n => n.id);
    const step = Math.max(1, Math.floor(ids.length / 150));
    const sample = ids.filter((_, i) => i % step === 0);
    let sum = 0, n = 0;
    for (const x of sample) for (const y of sample) {
      if (x === y) continue;
      const d = dist(x, y);
      if (d <= TELE_THRESHOLD[tier]) continue;
      sum += d - travelTier(x, y, tier); n++;
    }
    worth[tier] = n ? Math.max(0, sum / n) : TELE_THRESHOLD[tier];
    return worth[tier];
  }
  function travel(a, b) {
    const d = dist(a, b);
    if (!teleTier || d <= TELE_THRESHOLD[teleTier]) return d;
    return travelTier(a, b, teleTier) + chargeFactor * chargeWorth(teleTier);
  }
  /** activePotions.teleport from the game: the highest tier with charges left counts. */
  function setTeleport(list, factor) {
    teleTier = 0;
    if (factor != null && isFinite(factor)) chargeFactor = factor;
    const tierOf = { faulty_crystal: 1, stable_crystal: 2, perfect_crystal: 3 };
    for (const x of [].concat(list || [])) {
      if (!x) continue;
      const t = x.tier || tierOf[x.potionId] || tierOf[x.crystalId] || 0;
      const left = x.chargesRemaining != null ? x.chargesRemaining : x.charges != null ? x.charges : x.attacksRemaining != null ? x.attacksRemaining : 1;
      if (left > 0) teleTier = Math.max(teleTier, t);
    }
    return teleTier;
  }

  return { nodesById, waypoints, dist, nearestBank, travel, travelTier, chargeWorth, setTeleport, teleportTier: () => teleTier, TELE_THRESHOLD };
}
