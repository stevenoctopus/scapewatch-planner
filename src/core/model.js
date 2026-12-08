// Everything the planner needs that comes from the game's own static data files.
// New content (locations, monsters, quests, items) flows in automatically because these are fetched live.

import { createGeo } from './geo.js';
import { createTaskModel } from './tasks.js';
import { optimize, routeCost } from './routeOptimizer.js';
import { createSkillingModel } from './skilling.js';
import { createCombatModel } from './combat.js';
import { createValuation } from './valuation.js';
import { createCombatCurve } from './combatCurve.js';
import { createEconomy } from './economy.js';
import { createRaidModel } from './raids.js';
import { createFortressModel } from './fortress.js';

export function createModel({ nodes, paths, encounters, mobTypes, quests, items, raidTrees, activitiesData, xpTable, raids }) {
  const geo = createGeo(nodes, paths);
  const tasks = createTaskModel(geo, encounters, quests);
  const skilling = createSkillingModel({ items: items || {}, raidTrees: raidTrees || {}, nodesById: geo.nodesById, activitiesData: activitiesData || null });
  const combat = createCombatModel({ items: items || {}, mobTypes: mobTypes || {}, encounters, skilling });
  const combatCurve = createCombatCurve({ items: items || {}, combat, encounters });
  const valuation = createValuation({ skilling, combat, encounters, xpTable, items, combatCurve });
  const economy = createEconomy({ items: items || {}, skilling });
  const raidModel = createRaidModel({ raids, combat, mobTypes: mobTypes || {} });
  return {
    ...geo,
    valuation,
    combatCurve,
    economy,
    raids: raidModel,
    fortress: createFortressModel({ skilling }),
    raidTrees: raidTrees || {},
    xpTable: xpTable || null,
    ...tasks,
    skilling,
    combat,
    items: items || {},
    encounters: encounters || [],
    mobTypes: mobTypes || {},
    quests: quests || [],
    optimize: (start, slots, currentPick, opts = null) => optimize(geo.travel, start, slots, currentPick, opts),
    routeCost: (start, slots, order, pick) => routeCost(geo.travel, start, slots, order, pick),
  };
}

/** Fetch the game's data files (same files the game client loads). */
export async function loadModel(fetchJson) {
  const [nodes, paths, mobs, quests, items, raidTrees] = await Promise.all([
    fetchJson('/shared/data/nodes.json'), fetchJson('/shared/data/paths.json'),
    fetchJson('/shared/data/mobs.json'), fetchJson('/shared/data/quests.json'),
    fetchJson('/shared/data/items.json'), fetchJson('/shared/data/raid-trees.json')]);
  const xpTable = await fetchJson('/shared/data/xp-table.json').catch(() => null);
  const raids = await fetchJson('/shared/data/raids.json').catch(() => null);
  return createModel({
    nodes: nodes.nodes || nodes,
    paths,
    encounters: mobs.encounters || [],
    mobTypes: mobs.mobTypes || {},
    quests: quests.quests || [],
    items: items.items || items,
    raidTrees,
    xpTable,
    raids,
  });
}
