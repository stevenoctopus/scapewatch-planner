// Everything the planner needs that comes from the game's own static data files.
// New content (locations, monsters, quests, items) flows in automatically because these are fetched live.

import { createGeo } from './geo.js';
import { createTaskModel } from './tasks.js';
import { optimize, routeCost } from './routeOptimizer.js';

export function createModel({ nodes, paths, encounters, quests }) {
  const geo = createGeo(nodes, paths);
  const tasks = createTaskModel(geo, encounters, quests);
  return {
    ...geo,
    ...tasks,
    optimize: (start, slots, currentPick) => optimize(geo.dist, start, slots, currentPick),
    routeCost: (start, slots, order, pick) => routeCost(geo.dist, start, slots, order, pick),
  };
}

/** Fetch the game's data files (same files the game client loads). */
export async function loadModel(fetchJson) {
  const [nodes, paths, mobs, quests] = await Promise.all([
    fetchJson('/shared/data/nodes.json'), fetchJson('/shared/data/paths.json'),
    fetchJson('/shared/data/mobs.json'), fetchJson('/shared/data/quests.json')]);
  return createModel({
    nodes: nodes.nodes || nodes,
    paths,
    encounters: mobs.encounters || [],
    quests: quests.quests || [],
  });
}
