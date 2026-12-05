// Everything the planner needs that comes from the game's own static data files.
// New content (locations, monsters, quests, items) flows in automatically because these are fetched live.

import { createGeo } from './geo.js';
import { createTaskModel } from './tasks.js';
import { optimize, routeCost } from './routeOptimizer.js';
import { createSkillingModel } from './skilling.js';

export function createModel({ nodes, paths, encounters, quests, items, raidTrees, activitiesData }) {
  const geo = createGeo(nodes, paths);
  const tasks = createTaskModel(geo, encounters, quests);
  const skilling = createSkillingModel({ items: items || {}, raidTrees: raidTrees || {}, nodesById: geo.nodesById, activitiesData: activitiesData || null });
  return {
    ...geo,
    ...tasks,
    skilling,
    optimize: (start, slots, currentPick) => optimize(geo.dist, start, slots, currentPick),
    routeCost: (start, slots, order, pick) => routeCost(geo.dist, start, slots, order, pick),
  };
}

/** Fetch the game's data files (same files the game client loads). */
export async function loadModel(fetchJson) {
  const [nodes, paths, mobs, quests, items, raidTrees] = await Promise.all([
    fetchJson('/shared/data/nodes.json'), fetchJson('/shared/data/paths.json'),
    fetchJson('/shared/data/mobs.json'), fetchJson('/shared/data/quests.json'),
    fetchJson('/shared/data/items.json'), fetchJson('/shared/data/raid-trees.json')]);
  return createModel({
    nodes: nodes.nodes || nodes,
    paths,
    encounters: mobs.encounters || [],
    quests: quests.quests || [],
    items: items.items || items,
    raidTrees,
  });
}
