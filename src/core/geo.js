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
  function dist(a, b) {
    if (!a || !b || a === b) return 0;
    const k = a + '|' + b;
    let v = cache.get(k);
    if (v !== undefined) return v;
    const w = waypoints(a, b);
    v = 0;
    if (w) for (let s = 1; s < w.length; s++) v += Math.hypot(w[s].x - w[s - 1].x, w[s].y - w[s - 1].y);
    cache.set(k, v);
    return v;
  }

  function nearestBank(nodeId) {
    const n = nodesById[nodeId];
    return n && n.nearestBankId && n.nearestBankId !== nodeId ? n.nearestBankId : null;
  }

  return { nodesById, waypoints, dist, nearestBank };
}
