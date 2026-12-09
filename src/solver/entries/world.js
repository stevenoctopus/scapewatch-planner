// The things in the game that a collection log entry can come from, indexed from the game's data files, and the
// units that name them.
//
// A unit is one opportunity to earn something, the thing a rate is "per":
//   { of: 'action', skill, activity }   one successful action of that activity (at any node that offers it)
//   { of: 'action', skill, tier }       one successful action of any activity of that skill and tier
//   { of: 'gathered', item }            one of this raw gathered in the overworld (from any activity that yields it)
//   { of: 'craft', item }               one craft of this Smith, Craft or Imbue recipe
//   { of: 'finish', item }              one potion or soup finished in the Brew panel
//   { of: 'lootRoll', encounter }       one loot roll of a kill on this slay task
//   { of: 'chestRoll', tier }           one loot roll of an opened treasure chest of this tier
//   { of: 'scroll', tier }              one completed treasure scroll of this tier
//   { of: 'task', kinds, tier? }        one completed queue task of one of these kinds ('skilling', 'slay')
//   { of: 'run', raid }                 one run of this raid (a completed run, for a tiered dungeon)
//   { of: 'wave', raid, band }          one cleared Fortress wave inside this rare band
//   { of: 'kill', raid, band }          one Chaos Dungeon kill inside this drop band
//   { of: 'quest', quest }              completing this quest
//   { of: 'xp', skill }                 one point of XP gained in this skill ('any' for every skill)
// unitFault() says whether a unit names something that exists in the data; gatesOf() what it takes to be allowed to
// do it, read from the data and the game's own rules, never restated.

/**
 * `data`: { items, encounters, quests, raids, nodes, skills } from the game's json files, and loot: the wiki's loot
 * table per activity ({ 'skill/activity': { loot: [{ itemId, weight }] } }), without which the entries that depend
 * on a loot table have no rate.
 */
export function buildWorld(game, data) {
  const { G } = game;
  const activities = new Map();
  for (const n of data.nodes) {
    if (n.type === 'gauntlet') continue; // the Fortress spots list their roles' activities, but no task is ever there
    for (const a of n.activities || []) {
      const key = a.skill + '/' + a.activityId;
      let act = activities.get(key);
      if (!act) activities.set(key, act = { skill: a.skill, id: a.activityId, tier: a.tier, level: a.levelRequired, nodes: [], loot: null, xp: null, kind: null });
      if (act.tier !== a.tier || act.level !== a.levelRequired) throw new Error('world: activity ' + key + ' differs between nodes');
      act.nodes.push(n.id);
    }
  }
  const byName = new Map(Object.entries(data.items).map(([id, it]) => [it.name, id]));
  // the wiki's loot table of each gathering activity: [{ itemId | null, weight }]
  for (const [key, page] of Object.entries(data.loot || {})) {
    const act = activities.get(key);
    if (act && page.loot && page.loot.length) act.loot = page.loot.map(r => ({ itemId: r.itemId, weight: r.weight }));
    // the wiki's XP of one successful action, and whether it gathers or processes (rule activity.xp)
    if (act && page.info) { act.xp = Number(page.info['XP (Success)']) || null; act.kind = (page.info.Type || '').toLowerCase() || null; }
    // a processing activity that turns one item into the item it is named after: its input, by the wiki's name for it
    if (act && page.info && data.items[act.id] && byName.get(page.info.Output) === act.id && byName.has(page.info.Input)) act.input = byName.get(page.info.Input);
  }
  const nodeIds = new Set(data.nodes.map(n => n.id));
  const finishing = new Map();
  for (const r of G.FINISHING_RECIPES) (finishing.get(r.resultId) || finishing.set(r.resultId, []).get(r.resultId)).push(r);
  return {
    G, items: data.items, activities, nodeIds, finishing,
    recipes: G.EQUIPMENT_RECIPES,
    whetstones: game.whetstones || {},
    encounters: new Map(data.encounters.map(e => [e.taskId, e])),
    raids: new Map(data.raids.map(r => [r.id, r])),
    quests: new Map(data.quests.map(q => [q.id, q])),
    skillIds: data.skills.map(s => s.id),
    hasLoot: !!data.loot,
  };
}

/** The activities of `skill` (all of them, or those of one tier). */
export function activitiesOf(world, skill, tier) {
  return [...world.activities.values()].filter(a => a.skill === skill && (tier === undefined || a.tier === tier));
}

/** The share of `itemId` in an activity's loot table (0 when absent), or null when the table is not known. */
export function lootShare(act, itemId) {
  if (!act.loot) return null;
  const total = act.loot.reduce((s, r) => s + r.weight, 0);
  return act.loot.filter(r => r.itemId === itemId).reduce((s, r) => s + r.weight, 0) / total;
}

/** Why `unit` names nothing in the game's data, or null when it does. */
export function unitFault(world, unit) {
  const { G } = world;
  const tierOk = t => Number.isInteger(t) && t >= 0 && t <= 10;
  switch (unit.of) {
    case 'action':
      if (unit.activity !== undefined) return world.activities.has(unit.skill + '/' + unit.activity) ? null : 'no node offers ' + unit.skill + '/' + unit.activity;
      return activitiesOf(world, unit.skill, unit.tier).length ? null : 'no ' + unit.skill + ' activity of tier ' + unit.tier;
    case 'gathered':
      return world.activities.has(gatherSkillOf(world, unit.item) + '/' + unit.item) ? null : 'no activity gathers ' + unit.item;
    case 'craft': return world.recipes[unit.item] ? null : 'no recipe makes ' + unit.item;
    case 'finish': return world.finishing.has(unit.item) ? null : 'no finishing recipe makes ' + unit.item;
    case 'lootRoll': {
      const e = world.encounters.get(unit.encounter);
      return !e ? 'no encounter ' + unit.encounter : world.nodeIds.has(e.nodeId) ? null : 'encounter ' + unit.encounter + ' has no node';
    }
    case 'chestRoll': case 'scroll':
      return tierOk(unit.tier) && world.items['treasure_chest_t' + unit.tier] ? null : 'no treasure chest of tier ' + unit.tier;
    case 'task':
      if (!unit.kinds || !unit.kinds.length || unit.kinds.some(k => k !== 'skilling' && k !== 'slay')) return 'task kinds ' + unit.kinds;
      return unit.tier === undefined || tierOk(unit.tier) ? null : 'task tier ' + unit.tier;
    case 'run': case 'wave': case 'kill': {
      const r = world.raids.get(unit.raid);
      if (!r) return 'no raid ' + unit.raid;
      if (!world.nodeIds.has(r.nodeId)) return 'raid ' + unit.raid + ' has no node';
      if (unit.of === 'wave' && !(unit.band in G.GAUNTLET_RARE_TIER_START)) return 'no Fortress band ' + unit.band;
      if (unit.of === 'kill' && !CHAOS_BANDS.includes(unit.band)) return 'no Chaos band ' + unit.band;
      return null;
    }
    case 'quest': return world.quests.has(unit.quest) ? null : 'no quest ' + unit.quest;
    case 'xp': return unit.skill === 'any' || world.skillIds.includes(unit.skill) ? null : 'no skill ' + unit.skill;
    default: return 'unknown unit ' + JSON.stringify(unit);
  }
}

/** The Chaos Dungeon's drop bands in order: 20 waves each (raids.json's comment), c from wave 101 and c7 from 121. */
export const CHAOS_BANDS = ['t1', 't2', 't3', 't4', 't5', 'c', 'c7'];

/** The gathering skill whose activity is named after this raw. */
function gatherSkillOf(world, item) {
  for (const a of world.activities.values()) if (a.id === item) return a.skill;
  return undefined;
}

/**
 * What it takes to be allowed to do `unit`, from the data:
 *   levels { skill: n }      every one of these levels (the game's own fields: levelRequired, slayRequired,
 *                            skillRequired, slayLevelRequired, levelRequirements)
 *   anyLevel [{ skill: n }]  one of these (a recipe several skills can make: TIER_LEVELS[item tier] in the one used)
 *   totalLevel, quests [ids], questCount, unlocks {…}   a quest's or a Chaos mob's other requirements
 *   trimmedCapeOf [skills]   the trimmed cape of the skill used (not consumed)
 *   blueprints [item ids]    whetstone blueprints that must be owned (not consumed)
 *   uses [{ itemId, qty }]   what one unit consumes; usesBySkill / usesAny where that depends on the skill or recipe
 *   after [entry ids], open  entries that must be owned first under the cautious reading of the open rule named
 */
export function gatesOf(world, unit) {
  const { G } = world;
  switch (unit.of) {
    case 'action': {
      if (unit.activity !== undefined) return { levels: { [unit.skill]: world.activities.get(unit.skill + '/' + unit.activity).level } };
      const level = Math.min(...activitiesOf(world, unit.skill, unit.tier).map(a => a.level));
      return { levels: { [unit.skill]: level } };
    }
    case 'gathered': {
      const skill = gatherSkillOf(world, unit.item);
      return { levels: { [skill]: world.activities.get(skill + '/' + unit.item).level } };
    }
    case 'craft': {
      const r = world.recipes[unit.item], level = G.TIER_LEVELS[world.items[unit.item].tier] || 1;
      const skills = r.skills || [r.skill];
      const g = { anyLevel: skills.map(s => ({ [s]: level })), uses: skills.length > 1 ? undefined : G.recipeMaterialsFor(r, r.skill) };
      if (skills.length > 1) g.usesBySkill = Object.fromEntries(skills.map(s => [s, G.recipeMaterialsFor(r, s)]));
      if (r.requiresTrimmedCape) g.trimmedCapeOf = skills;
      const bp = world.whetstones && world.whetstones[unit.item]; // rule recipe.whetstone
      if (bp) {
        g.blueprints = Array.from({ length: bp }, (_, i) => 'whetstone_blueprint_' + (i + 1));
        g.levels = { alms: G.BLUEPRINT_ALMS_REQUIREMENTS[bp - 1] };
      }
      return g;
    }
    case 'finish': {
      const rs = world.finishing.get(unit.item);
      return {
        levels: { brew: G.TIER_LEVELS[rs[0].tier] || 1 },
        usesAny: rs.map(r => [r.unfPotionId, r.rawId, r.procId].filter(Boolean).map(itemId => ({ itemId, qty: 1 }))),
      };
    }
    case 'lootRoll': {
      const e = world.encounters.get(unit.encounter);
      const g = { levels: { slay: e.slayRequired, ...(e.skillRequired || {}) } };
      if (e.totalLevelRequired) g.totalLevel = e.totalLevelRequired;
      return g;
    }
    case 'run': case 'wave': case 'kill': {
      const r = world.raids.get(unit.raid), levels = {};
      if (r.slayLevelRequired) levels.slay = r.slayLevelRequired;
      if (r.delveLevelRequired) levels.delve = r.delveLevelRequired;
      // the Chaos Dungeon also needs the Feeble Dungeon Tablet, which raids.json does not hold (rule chaos.unlock)
      if (unit.raid === 'chaos') return { levels, after: ['raid_feeble/dungeon_tablet_t1'] };
      return { levels };
    }
    case 'quest': {
      const q = world.quests.get(unit.quest);
      const g = { levels: { ...(q.levelRequirements || {}) } };
      if (q.questRequirements && q.questRequirements.length) g.quests = q.questRequirements.slice();
      if (q.totalLevelRequirement) g.totalLevel = q.totalLevelRequirement;
      if (q.questCountRequirement) g.questCount = q.questCountRequirement;
      if (q.unlockRequirements) g.unlocks = q.unlockRequirements;
      return g;
    }
    default: return { levels: {} };
  }
}
