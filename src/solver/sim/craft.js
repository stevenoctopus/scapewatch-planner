// Crafting in the simulator: one recipe of the Smith, Craft or Imbue panel (Constants EQUIPMENT_RECIPES).
//
// The game's rules (the client's craft panel and its reject messages; entries/world.js gatesOf):
//   a recipe needs level TIER_LEVELS[item tier] in the skill it is made with, God-tier ones the trimmed cape of that
//   skill, a whetstone its blueprints and their Alms level (rules recipe.level, recipe.whetstone);
//   it uses its materials and makes one item, ammo a batch (the item's batchSize) at a time;
//   it pays xpPerCraft to the skill it is made with.
// The server does the craft and sends back what was made, the XP and any material saved. How it reads the XP bonus
// and the material save for a recipe is not published (rules craft.xp, craft.save): the simulator pays the bare
// xpPerCraft as one gain per request and saves nothing. A craft takes no time (rule craft.instant).
// A gem weapon can be scrapped for its gems (rule gem.scrap).
import { gatesOf } from '../entries/world.js';
import { PLAN } from './readings.js';

/**
 * What making `quantity` of recipe item `itemId` with `skill` (the recipe's own skill when left out) takes and gives
 * on the account of client copy `d`; held(itemId) is how many of an item the account has.
 * Returns { skill, uses [{ itemId, qty }], made, xp }, or throws with the reason the game would refuse it for.
 */
export function crafting(world, d, held, itemId, { skill, quantity = 1, readings = PLAN } = {}) {
  const recipe = world.recipes[itemId];
  if (!recipe) throw new Error('craft: no recipe makes ' + itemId);
  if (!(Number.isInteger(quantity) && quantity > 0)) throw new Error('craft: a quantity is a whole number above 0, not ' + quantity);
  const by = skill || recipe.skill, gates = gatesOf(world, { of: 'craft', item: itemId });
  const level = s => (d.skills[s] ? d.skills[s].level : 1);
  const own = gates.anyLevel.find(g => g[by] !== undefined);
  if (!own) throw new Error('craft: ' + by + ' does not make ' + itemId);
  if (level(by) < own[by]) throw new Error('craft: ' + itemId + ' needs ' + by + ' level ' + own[by]);
  if (gates.trimmedCapeOf && !(d.capes && d.capes[by] && d.capes[by].trimmedCape)) throw new Error('craft: ' + itemId + ' needs the trimmed ' + by + ' cape');
  for (const id of gates.blueprints || []) if (!(d.unlocks && d.unlocks.blueprints && d.unlocks.blueprints[id])) throw new Error('craft: ' + itemId + ' needs ' + id);
  for (const [s, n] of Object.entries(gates.levels || {})) if (level(s) < n) throw new Error('craft: ' + itemId + ' needs ' + s + ' level ' + n);
  const uses = (gates.usesBySkill ? gates.usesBySkill[by] : gates.uses).map(u => ({ itemId: u.itemId, qty: u.qty * quantity }));
  for (const u of uses) if (held(u.itemId) < u.qty) throw new Error('craft: ' + itemId + ' needs ' + u.qty + ' ' + u.itemId + ', ' + held(u.itemId) + ' held');
  const bonus = readings['craft.xp'].bonus ? d.getSkillXpBonus(by) : 0;
  return { skill: by, uses, made: (world.items[itemId].batchSize || 1) * quantity, xp: Math.round(recipe.xpPerCraft * quantity * (1 + bonus)) };
}

/**
 * What scrapping gem weapon `itemId` gives and costs (the client's own scrap dialog): every gem of its chain of
 * upgrades comes back, the weapon is destroyed, and it costs SCRAP_GEM_COST_BY_TIER[its gem tier] gold.
 * Returns { gems { gem id: n }, gold }, or throws with the reason it cannot be scrapped.
 */
export function scrapping(world, held, itemId) {
  const { G, recipes, items } = world, gems = {};
  if (!(held(itemId) > 0)) throw new Error('scrap: no ' + itemId + ' held');
  for (let at = itemId, steps = 0; recipes[at] && steps < 16; steps++) {
    let weapon = null;
    for (const m of recipes[at].materials) {
      if (G.GEM_IDS_BY_TIER.includes(m.itemId)) gems[m.itemId] = (gems[m.itemId] || 0) + m.qty;
      else weapon = m.itemId;
    }
    if (!weapon || !(items[weapon] && items[weapon].gemTier)) break;
    at = weapon;
  }
  if (!Object.keys(gems).length || !(recipes[itemId].materials.some(m => G.GEM_IDS_BY_TIER.includes(m.itemId)))) throw new Error('scrap: ' + itemId + ' holds no gems');
  const tier = items[itemId].gemTier || Math.max(...Object.keys(gems).map(id => G.GEM_IDS_BY_TIER.indexOf(id) + 1));
  const gold = G.SCRAP_GEM_COST_BY_TIER[tier] || 0;
  if (held('gold') < gold) throw new Error('scrap: ' + itemId + ' needs ' + gold + ' gold, ' + held('gold') + ' held');
  return { gems, gold };
}

/**
 * What finishing `quantity` of potion (or soup) `resultId` at the Brew panel takes and gives (Constants
 * FINISHING_RECIPES): each uses one unfinished potion, one raw and, where the row has one, its processed form, and
 * pays the row's Brew XP and its Cook, Bard or Discover XP. rawId picks the row where several make the item;
 * without it the first row that can be made is taken. Returns { uses, made, xp { skill: XP } }, or throws.
 */
export function finishing(world, d, held, resultId, { rawId, quantity = 1 } = {}) {
  const rows = world.finishing.get(resultId);
  if (!rows) throw new Error('finish: no finishing recipe makes ' + resultId);
  if (!(Number.isInteger(quantity) && quantity > 0)) throw new Error('finish: a quantity is a whole number above 0, not ' + quantity);
  const need = world.G.TIER_LEVELS[rows[0].tier] || 1, brew = d.skills.brew ? d.skills.brew.level : 1;
  if (brew < need) throw new Error('finish: ' + resultId + ' needs brew level ' + need);
  const usesOf = r => [r.unfPotionId, r.rawId, r.procId].filter(Boolean).map(itemId => ({ itemId, qty: quantity }));
  const short = r => usesOf(r).find(u => held(u.itemId) < u.qty);
  const asked = rawId !== undefined ? rows.filter(r => r.rawId === rawId) : rows;
  if (!asked.length) throw new Error('finish: no row of ' + resultId + ' takes ' + rawId);
  const row = asked.find(r => !short(r));
  if (!row) { const u = short(asked[0]); throw new Error('finish: ' + resultId + ' needs ' + u.qty + ' ' + u.itemId + ', ' + held(u.itemId) + ' held'); }
  const xp = { brew: row.xp * quantity };
  for (const [field, skill] of [['cookXP', 'cook'], ['bardXP', 'bard'], ['discoverXP', 'discover']]) if (row[field]) xp[skill] = row[field] * quantity;
  return { uses: usesOf(row), made: quantity, xp };
}
