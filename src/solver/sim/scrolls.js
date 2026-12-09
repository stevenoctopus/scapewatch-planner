// Treasure scrolls and chests: the state of a scroll as the game keeps it, which of its steps a walk or a Discover
// action does, and what one loot roll of an opened chest gives.
//
// What is published: a scroll of tier T has Constants.scrollSteps(T) steps, each a spot on the map; a step is done
// when the account passes within SCROLL_PROXIMITY_RADIUS px of its spot, and each Discover action has
// scrollStepChance(Discover level) to do one step of a scroll no more than one tier above the activity (rules
// scroll.step, scroll.discover); an account holds scrollBankLimit(Discover tools owned) scrolls a tier; the scroll
// with its last step done becomes a chest of its tier (scroll.chest). An opened chest makes its loot rolls
// (chest.rolls), each on the wiki's table for the tier, 5 to 20 of the item, a tenth more per Looter's Sack
// (chest.loot). What is open is read as the readings say: where the server puts a scroll's steps (scroll.targets),
// which Discover actions roll and how the step is picked (scroll.discover), the table's gear rows (chest.gear).
//
// The scrolls live on the client copy as the game keeps them: d.scrolls[id] = { tier, steps: [{ targetNodeId,
// completed }], completedSteps, totalSteps }.

/** How many Discover tools the account owns: each lets it hold one more scroll a tier. */
export function discoverTools(d) {
  const owned = d.unlocks && d.unlocks.tools || {}, items = d.itemsData || {};
  return Object.keys(owned).filter(id => owned[id] && items[id] && items[id].unlockType === 'tool' && items[id].unlockSkill === 'discover').length;
}

/** A scroll of `tier` with a step at each of `targets` (node ids), as the game keeps it. */
export function newScroll(G, tier, targets) {
  const steps = G.scrollSteps(tier);
  if (targets.length !== steps) throw new Error('scrolls: a tier ' + tier + ' scroll has ' + steps + ' steps, ' + targets.length + ' targets given');
  return { tier, steps: targets.map(t => ({ targetNodeId: t, completed: false })), completedSteps: 0, totalSteps: steps };
}

/** Whether the walk along `points` ([{ x, y }], one point for standing still) comes within `radius` of `spot`. */
export function passes(points, spot, radius) {
  const reach = radius * radius + 1e-9;
  for (let i = 0; i < points.length; i++) {
    const a = points[i], b = points[Math.min(i + 1, points.length - 1)];
    const dx = b.x - a.x, dy = b.y - a.y, len = dx * dx + dy * dy;
    const t = len > 0 ? Math.max(0, Math.min(1, ((spot.x - a.x) * dx + (spot.y - a.y) * dy) / len)) : 0;
    const px = a.x + dx * t - spot.x, py = a.y + dy * t - spot.y;
    if (px * px + py * py <= reach) return true;
  }
  return false;
}

// mark one step done; the scroll with its last step done leaves the scrolls held and is named in `out.finished`
function finish(d, id, step, out) {
  const scroll = d.scrolls[id];
  step.completed = true;
  scroll.completedSteps++;
  out.steps++;
  if (scroll.completedSteps >= scroll.totalSteps) { delete d.scrolls[id]; out.finished.push({ id, tier: scroll.tier }); }
}

/**
 * Do every open step whose spot the walk along `points` passes (rule scroll.step). spotOf(nodeId): the spot's
 * { x, y }, or null where the map does not know it. Returns { steps (done now), finished: [{ id, tier }] }.
 */
export function stepsPassed(d, G, points, spotOf) {
  const out = { steps: 0, finished: [] };
  for (const [id, scroll] of Object.entries(d.scrolls || {})) {
    for (const step of scroll.steps) {
      const spot = !step.completed && spotOf(step.targetNodeId);
      if (spot && passes(points, spot, G.SCROLL_PROXIMITY_RADIUS)) finish(d, id, step, out);
    }
  }
  return out;
}

/**
 * One Discover action of an activity of `tier` at Discover `level` (rule scroll.discover): with
 * scrollStepChance(level) it does one open step of the scrolls of tier up to `tier` + 1, each such step alike.
 * Returns { steps, finished } as stepsPassed does.
 */
export function stepByDiscover(d, G, { tier, level, uniform }) {
  const out = { steps: 0, finished: [] }, open = [];
  for (const [id, scroll] of Object.entries(d.scrolls || {})) {
    if (scroll.tier <= tier + 1) for (const step of scroll.steps) if (!step.completed) open.push([id, step]);
  }
  if (!open.length || !(uniform() < G.scrollStepChance(level))) return out;
  const [id, step] = open[Math.min(open.length - 1, Math.floor(uniform() * open.length))];
  finish(d, id, step, out);
  return out;
}

/** The row of a chest's loot `table` ([{ itemId, weight }]) one loot roll lands on. */
export function chestRow(table, uniform) {
  let at = uniform() * table.reduce((t, r) => t + r.weight, 0);
  for (const row of table) { at -= row.weight; if (at < 0) return row; }
  return table[table.length - 1];
}

/** How many Looter's Sacks the account owns. */
export function lootersSacks(d) {
  return Object.values(d.unlocks && d.unlocks.lootersSacks || {}).filter(Boolean).length;
}

/** How much of its item one loot roll gives: CHEST_LOOT_QTY_MIN to _MAX, each alike, more by the Looter's Sacks, rounded down. */
export function chestQuantity(G, d, uniform) {
  const span = G.CHEST_LOOT_QTY_MAX - G.CHEST_LOOT_QTY_MIN + 1;
  const base = G.CHEST_LOOT_QTY_MIN + Math.min(span - 1, Math.floor(uniform() * span));
  return Math.floor(base * (1 + G.LOOTERS_SACK_CHEST_QTY_PER * lootersSacks(d)) + 1e-9);
}
