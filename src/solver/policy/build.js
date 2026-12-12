// A chain built step by step. A whole route is a long chain of steps with the grind last (chain.js), and the order
// among the steps matters little beside having them before the grind: so the chain is grown one candidate at a
// time, each time by the one that brings the chain's own hours down the most for every hour it takes, as the
// account then is. The fall is measured, not read off: the hours of the candidate's steps and of the plan of the
// rest behind them (chain.js), against the plan of the rest as it stands. (What an entry saves against what it
// costs, milestones.js, is no measure to pick by: XP earned rung by rung is far cheaper than the plan of the rest
// takes it to be, so a level, which by that reading saves nothing, brings the chain down by hundreds of hours.)
//
// Candidates: every entry not owned that unlocks something and saves `worth` hours or more by milestones.js'
// reading (nearly every entry unlocks something, since the game's rates rise with the number of entries owned; the
// many that save only that mark are left to the rest), and for every skill the next rung of its level: the level
// that opens its next activity, every tenth level for a skill that has none.
//
// A member of a pool (the tools of a chest, the rares of a Fortress band) cannot be chosen: a hit gives the member
// luck has. So the pool is the candidate, for its next new member (chain.js { pool }): its gain is the mean over
// the members left by their weights, the member it then gives is the chain's own luck's (`luck`).
//
// Gates (gatesOf). A quest's reward is behind the levels the quest asks, a mob's drop behind the strength to beat
// the mob (strength.js), and where no training does it in what the account wears, behind a smithed set of gear. A step's XP opens nothing inside the step (chain.js), so one step from level 1 to 80
// would be costed on the first activities alone: the levels are taken as rungs, a step each, and the entry comes
// after them. Such a candidate is measured and taken as a whole.
// Not gates yet: the level that opens an entry's activity, a master, a dungeon, the Fortress: an entry behind one
// of those cannot be had and is passed over until the account has grown past it.
//
// Every candidate is measured once (about 2 s each: one plan of the rest). After that only the one about to be
// taken is measured again, and taken if it is still the best; every `refresh` steps all are measured anew.
import { planOf, currentRates, heldReach, hadReach, farHours, masterLevel, fortressOf, drinkAlways, styleLoadouts } from './plan.js';
import { strengthFor, clearFor, CLEARED, bandFor, fortressFor, fortressTarget, fortressDoes } from './strength.js';
import { milestones } from './milestones.js';
import { chainPlan, poolDraw, craftsOf, chainCan, loadoutOf } from './chain.js';
import { orElse } from '../lp/lp.js';
import { suits } from '../sim/gear.js';
import { fightSheet } from '../sim/fight.js';
import { finishing } from '../sim/craft.js';
import { PLAN } from '../sim/readings.js';
import { registered } from '../rules/register.js';
import { fortressBandChance } from '../entries/index.js';

// the levels that open a skill's activities (every tenth level for a skill that has none): where its rungs are
const marks = (sim, skill) => {
  const opens = new Set([...sim.log.world.activities.values()].filter(a => a.skill === skill).map(a => a.level));
  return opens.size ? [...opens].sort((a, b) => a - b) : [10, 20, 30, 40, 50, 60, 70, 80, 90];
};
/** The rungs of `skill` from the account's level up to `level`: [{ skill, level }], the last one `level` itself. */
const rungs = (sim, skill, level) => {
  const now = sim.account.skills[skill].level;
  return level > now ? [...marks(sim, skill).filter(l => l > now && l < level), level].map(l => ({ skill, level: l })) : [];
};

/**
 * The pieces above what is worn that take `gem` ('chaos_gem', 'god_gem'): the ids of the game's recipes that ask for
 * a piece of `worn` ({ slot: item }) and that gem as the last of their gems (a God piece takes a Chaos gem too, before
 * its God gem) and make a piece for the same slot (a Chaos weapon is the weapon
 * with all its dungeon gems, a Chaos gem, a Chaos bar, a Chaos Dungeon component and 2,500 of its material).
 */
export function upgradesOf(world, data, worn, gem) {
  const on = new Set(Object.values(worn || {}).filter(id => typeof id === 'string')), out = [];
  for (const [id, r] of Object.entries(world.recipes)) {
    const from = (r.materials || []).find(m => on.has(m.itemId));
    const gems = (r.materials || []).filter(m => /_gem$/.test(m.itemId));
    if (from && gems.length && gems[gems.length - 1].itemId === gem && data.items[id] && data.items[from.itemId] && data.items[id].slot === data.items[from.itemId].slot) out.push(id);
  }
  return out;
}

/** Weapon `base` with the gems of dungeon tiers 1 to `gems` set in it (its id), or null where the game has none. */
const gemmedOf = (sim, base, gems) => {
  const gem = sim.log.world.G.GEM_IDS_BY_TIER[gems - 1], id = gem && gem.replace(/_gem$/, '') + '_' + base;
  return id && sim.log.world.recipes[id] ? id : null;
};

// the skills that make a style's gear (what gathers its material, what makes the pieces) and the kind of weapon a
// set has where the style's loadout holds none (the quickest of the style: a rule of thumb, kinds are not compared)
const MADE = { melee: ['mine', 'smith'], range: ['forage', 'craft'], magic: ['invoke', 'imbue'] };
const KIND = { melee: 'dagger', range: 'bow', magic: 'wand' };
/** The loadout a style's gear is worn on: the account's own for its own style, else the one that holds a weapon of the style (the style's first where none does). */
const setLoadout = (sim, family) => {
  const G = sim.log.world.G;
  if ((G.loadoutFamily(sim.loadout) || 'melee') === family) return sim.loadout;
  return (styleLoadouts({ G }, sim).find(x => x.family === family) || { loadout: G.LOADOUT_FAMILY_MAP[family].loadouts[0] }).loadout;
};
/** The styles other than the account's own that a builder looks at: all of them (`styles` true) or the ones named. */
const otherStyles = (sim, styles) => { const own = sim.log.world.G.loadoutFamily(sim.loadout) || 'melee'; return Object.keys(MADE).filter(f => f !== own && (styles === true || (Array.isArray(styles) && styles.includes(f)))); };
/**
 * The set of `tier` for style `family` ('melee', 'range', 'magic'; the style the account fights in where none is
 * named), on that style's loadout: the weapon of the kind it holds there (a dagger, a bow or a wand where it holds
 * none), offhand (none beside a two-handed weapon), head, body, legs, hands and belt, each made of the style's
 * material alone by the style's skill (Smith, Craft, Imbue), and for a style that shoots the tier's arrows or
 * missiles; the weapon with the gems of the weapon worn, where that has some (they are moved over: the worn one is
 * scrapped for them). [item id, …], without what the loadout already wears.
 */
export const madeSet = (data, sim, tier, family = null) => {
  const G = sim.log.world.G, style = family || G.loadoutFamily(sim.loadout) || 'melee', skill = MADE[style][1];
  const recipes = sim.log.world.recipes, worn = Object.values((sim.d.equipmentLoadouts || {})[setLoadout(sim, style)] || {});
  const held = worn.find(id => data.items[id] && data.items[id].slot === 'mainhand'), kind = held ? held.split('_').at(-1) : KIND[style];
  const gems = held ? data.items[held].gemTier || 0 : 0, ammoType = G.COMBAT_STYLE_MAP[G.LOADOUT_FAMILY_MAP[style].defaultStyle].ammoType || null;
  const set = [], slots = new Set();
  for (const [id, it] of Object.entries(data.items)) {
    const r = recipes[id];
    if (it.tier !== tier || !it.slot || !r || r.skill !== skill || slots.has(it.slot)) continue;
    if (it.slot === 'ammo' && !(ammoType && it.ammoType === ammoType)) continue; // (a whetstone is a candidate of its own)
    if (r.materials.some(m => data.items[m.itemId] && data.items[m.itemId].slot)) continue; // an upgrade of another item
    if (it.slot === 'mainhand' && id.split('_').at(-1) !== kind) continue;
    slots.add(it.slot);
    set.push((it.slot === 'mainhand' && gems && gemmedOf(sim, id, gems)) || id);
  }
  const weapon = set.find(id => data.items[id].slot === 'mainhand') || held;
  const twoHanded = !!weapon && !!data.items[weapon].twoHanded;
  return set.filter(id => !(twoHanded && data.items[id].slot === 'offhand') && !worn.includes(id));
};
/** The smithed set of `tier` for the loadout the account fights with (madeSet for the melee style). */
const smithedSet = (data, sim, tier) => madeSet(data, sim, tier, 'melee');

const FOOD = ['fish', 'cook'];
// a step that is behind the account of `sim` already: a rung its level has passed, an item of a gate it wears by
// then, a pool hit asked until a member it owns ({ pool, until: entry id }), a potion it drinks
const wornBy = sim => (sim.d.equipmentLoadouts || {})[sim.loadout] || {};
const passedBy = sim => step => typeof step !== 'string' && step.talent === undefined && (step.pool !== undefined ? step.until !== undefined && sim.book.owned.has(step.until)
  : step.drink !== undefined ? Object.values(sim.drinks || {}).includes(step.drink)
  : step.wear !== undefined ? Object.values(wornBy(sim)).includes(step.wear)
    : step.craft !== undefined ? craftsOf(step).every(item => Object.values((sim.d.equipmentLoadouts || {})[loadoutOf({ G: sim.log.world.G }, sim, step)] || {}).includes(item)) : step.level <= sim.account.skills[step.skill].level);
/**
 * A list of steps as a chain takes them (chain.js chainPlan's function of steps): a step that is behind the
 * account when its turn comes is left out, and { pool, until } is a hit of the pool for as long as the account
 * does not own the member `until` (each hit gives the member luck has next, which the account keeps).
 */
const walker = (sim, steps) => {
  const left = [...steps], passed = passedBy(sim);
  return () => { while (left.length && passed(left[0])) left.shift(); return left.length && left[0].until !== undefined ? { pool: left[0].pool } : left.shift(); };
};
// the Fortress rares that make a bite heal more and come sooner (the game's unlock types)
const BITE = ['spice', 'hotsauce'];
const tiered = (data, raidId) => (data.raids || []).some(r => r.id === raidId && !r.endless && r.bossWave);
const chaotic = (data, raidId) => (data.raids || []).some(r => r.id === raidId && r.endless && r.kind !== 'skilling');
const fortified = (data, raidId) => (data.raids || []).some(r => r.id === raidId && r.endless && r.kind === 'skilling');
const clearsKept = new WeakMap(); // sim → { stamp of the account, found: Map(dungeon → gatesOf's search for it) }

/**
 * The steps that have to come before entry `id` for the account of `sim` as it is: the levels its quest asks, and
 * for a mob's drop the strength to beat the mob (strength.js: the levels of the least fight damage that does it,
 * and the Slay level the mob and its master ask), each skill's levels as rungs. Where no training of up to `reach`
 * damage beats the mob in what the account wears on the food it can make, two things can come first, and the gate
 * is the one whose steps take the fewest hours (a chain of them at the account's own rates): better food (the
 * same strength asked with Fish and Cook at the level of each of the next `foods` foods above what the account
 * makes; 0: none read), or gear: the lowest tier of plain smithed set
 * (smithedSet) in which such training does, as { craft } steps after the Mine and Smith levels of that tier, and
 * then the strength in that set; where the set alone does not do it, with the food of that tier (Fish and Cook at
 * the tier's level, before the set). (The lowest tier is a rule of thumb: a higher one asks less training and more
 * smithing. The chain's own hours say whether the whole is worth taking, not whether another tier was better.)
 * A tiered dungeon's entry (a run of it) is read the same way where the account does not clear the dungeon
 * (strength.js clearFor: the damage whose levels give one clear in the plan's dry runs, with the Slay and Delve
 * levels the dungeon asks; the search is kept for the account as it stands, a dungeon has many entries), and its
 * food is weighed also where training alone does it: a bite is the only healing in a run and bites are five
 * seconds apart, so what a bite heals decides more runs than a few levels do.
 * An entry of a Chaos Dungeon band that is not the account's own: the Tablet that opens the dungeon where it is
 * not owned (an entry, the last step of the gate, behind what stands before the Tablet itself) and the strength
 * for the wave before the band (strength.js bandFor, with Slay 20 and Delve 20).
 * [] where nothing stands before the entry that this reads; a mob or dungeon no set makes beatable within `reach`
 * gives no gate either (the entry cannot be had then, and its cost says so).
 */
export function gatesOf(game, data, sim, id, { reach = 1e6, readings = PLAN, had = null, foods = 2, rares = true, potions = true, luck = 1 } = {}) {
  const skills = sim.account.skills, entry = sim.log.entries.find(e => e.id === id);
  const before = new Map(), after = new Map(), crafts = [], hits = [], sips = [];
  const ask = (map, skill, level) => { if (level > skills[skill].level && level > (map.get(skill) || 0)) map.set(skill, level); };
  // fn() with Fish and Cook at `level` or above: strength.js fights and runs on the food those levels reach
  const fed = (level, fn) => {
    const was = FOOD.map(skill => ({ ...skills[skill] }));
    for (const skill of FOOD) { skills[skill].level = Math.max(skills[skill].level, level); skills[skill].xp = Math.max(skills[skill].xp, data.xpTable[level]); }
    try { return fn(); } finally { FOOD.forEach((skill, i) => Object.assign(skills[skill], was[i])); }
  };
  // the levels at which the next foods above what the account's Fish and Cook reach open: `foods` of them
  const foodLevels = () => {
    const d = sim.d, has = Math.min(...FOOD.map(skill => skills[skill].level)), out = new Set();
    for (const a of sim.log.world.activities.values()) if (d.itemsData && d.itemsData[a.id] && d.itemsData[a.id].healHP > 0 && a.level > has) out.add(a.level);
    return [...out].sort((a, b) => a - b).slice(0, foods);
  };
  // the Chef's Spices and Hot Sauces the account does not own, of the Fortress bands its runs clear waves of
  // (plan.js fortressOf): [{ id, pool, kind }], the spices first, each kind from the lowest band up
  const biteRares = () => {
    const f = rares ? fortressOf(game, data, sim) : null, out = [];
    if (!f) return out;
    const min = game.G.GAUNTLET_LOOT_MIN_CONTRIB || 0, reached = band => f.odds.runs.some(r => r.clears.some(c => c.share > min && fortressBandChance(game.G, band, c.wave) > 0));
    for (const e of sim.log.entries) {
      const item = sim.d.itemsData && sim.d.itemsData[e.itemId], way = (e.need.ways || []).find(w => w.pool && w.from.of === 'wave');
      if (item && BITE.includes(item.unlockType) && way && !sim.book.owned.has(e.id) && reached(way.from.band)) out.push({ id: e.id, item: e.itemId, pool: way.pool.id, kind: item.unlockType, band: way.from.band });
    }
    const bands = game.G.GAUNTLET_RARE_TIER_KEYS || [];
    return out.sort((a, b) => BITE.indexOf(a.kind) - BITE.indexOf(b.kind) || bands.indexOf(a.band) - bands.indexOf(b.band));
  };
  // fn() with those rares owned (as the client keeps them: what a bite heals and how often are read from there)
  const having = (list, fn) => {
    const u = sim.d.unlocks, bucket = r => (r.kind === 'spice' ? 'spices' : 'hotsauces'), was = { spices: u.spices, hotsauces: u.hotsauces };
    u.spices = { ...(u.spices || {}) }; u.hotsauces = { ...(u.hotsauces || {}) };
    for (const r of list) u[bucket(r)][r.item] = true;
    sim.touch();
    try { return fn(); } finally { for (const k of Object.keys(was)) { if (was[k] === undefined) delete u[k]; else u[k] = was[k]; } sim.touch(); }
  };
  // the potions to try on a dungeon no training clears: the defensive one alone, then with the potion of the style
  // fought with, each the highest tier the Brew level finishes now; none where the account drinks already
  const sipsOf = () => {
    if (!potions || Object.keys(sim.drinks || {}).length) return [];
    const G = game.G, d = sim.d, mob = Object.values(data.mobTypes)[0];
    const style = fightSheet(d, G, game.modules, mob, { loadout: sim.loadout, held: item => sim.items.get(item) || 0, readings }).potionStyle;
    const top = queue => Object.entries(G.COMBAT_POTION_BOOSTS).filter(([, b]) => b.style === queue).sort((a, b) => b[1].tier - a[1].tier).map(([item]) => item)
      .find(item => { try { finishing(sim.log.world, d, () => Infinity, item); return true; } catch { return false; } });
    const shell = top('defensive'), blade = style ? top(style) : null;
    return [shell ? [shell] : null, shell && blade ? [shell, blade] : null].filter(Boolean);
  };
  // fn() with those potions drunk as needed (plan.js drinkAlways' `needed`: in dungeons alone)
  const drinking = (list, fn) => {
    const d = sim.d, was = { drinks: sim.drinks, potions: d.activePotions, use: d.combatPotionUse, needed: sim.drinksNeeded };
    try { for (const item of list) drinkAlways(game, sim, item, { needed: true }); return fn(); }
    finally {
      if (was.drinks === undefined) delete sim.drinks; else sim.drinks = was.drinks;
      d.activePotions = was.potions;
      if (was.use === undefined) delete d.combatPotionUse; else d.combatPotionUse = was.use;
      if (was.needed === undefined) delete sim.drinksNeeded; else sim.drinksNeeded = was.needed;
      sim.touch();
    }
  };
  // the steps of one answer of the search alone, and the hours a chain of them takes (a rung that the XP of the
  // steps before it has passed is left out); Infinity where they cannot be had
  const stepsOf = found => [...['mine', 'smith'].flatMap(skill => (found.set.length ? rungs(sim, skill, found.level) : [])), ...FOOD.flatMap(skill => (found.fed ? rungs(sim, skill, found.fed) : [])),
    ...found.set.map(craft => ({ craft })), ...(found.rares || []).map(r => ({ pool: r.pool, until: r.id })), ...(found.drinks || []).map(drink => ({ drink, needed: true })), ...found.need.steps.flatMap(s => rungs(sim, s.skill, s.level))];
  const hoursOf = found => {
    return orElse(() => chainPlan(game, data, sim, walker(sim, stepsOf(found)), { readings, luck, had, rest: false }).hours, () => Infinity);
  };
  const cheapest = options => options.map(found => ({ found, hours: hoursOf(found) })).reduce((best, o) => (o.hours < best.hours ? o : best)).found;
  // what stands before a mob or a dungeon: find(wearing) is strength.js' answer in what the account wears (null) or
  // in a set. { need, set: the pieces to make first, level: their tier's, fed: the Fish and Cook level to reach first
  // (0: on the food the account can make) }. The food is a choice: where the account as it is does not do it, or
  // where the answer is weighed (`weigh`: a dungeon, a band, whose search is kept), the same is asked on each of the
  // next foods, and of the answers the one whose steps take the fewest hours is the gate (chain.js; training,
  // fishing and cooking at the account's own rates). Where the account as it is does not do it, the lowest tier
  // of set that does (on the food it can make, else on that tier's food) is one of the answers weighed, and so is
  // the same asked with the fewest of the Chef's Spices of the Fortress bands its runs reach, lowest band first,
  // and then of their Hot Sauces, that do it (`rares`): each a hit of its band's pool until luck gives it, the
  // other members won on the way kept.
  const search = (find, sets = true, weigh = false, sip = false) => {
    const plain = find(null), options = plain ? [{ need: plain, set: [], level: 0, fed: 0 }] : [];
    if (!plain || (weigh && plain.damage > 0)) for (const level of foodLevels()) { const need = fed(level, () => find(null)); if (need) options.push({ need, set: [], level: 0, fed: level }); }
    if (!plain) {
      // (the fewest by halving: more of them never make a dungeon harder)
      const bites = biteRares();
      let best = bites.length ? having(bites, () => find(null)) : null, lo = 0, hi = bites.length;
      while (best && hi - lo > 1) {
        const mid = (lo + hi) >> 1, need = having(bites.slice(0, mid), () => find(null));
        if (need) { hi = mid; best = need; } else lo = mid;
      }
      if (best) options.push({ need: best, set: [], level: 0, fed: 0, rares: bites.slice(0, hi) });
      // (a dungeon, `sip`: the fewest potions that do it, drunk as needed)
      for (const drinks of sip ? sipsOf() : []) {
        const need = drinking(drinks, () => find(null));
        if (need) { options.push({ need, set: [], level: 0, fed: 0, drinks }); break; }
      }
    }
    for (let tier = 0, found = false; !plain && sets && !found && tier < game.G.TIER_LEVELS.length; tier++) {
      const set = smithedSet(data, sim, tier), level = game.G.TIER_LEVELS[tier];
      if (!set.length) continue;
      for (const at of [0, level]) {
        const need = found ? null : at ? fed(at, () => find(set)) : find(set);
        if (need) { options.push({ need, set, level, fed: at }); found = true; }
      }
    }
    return options.length > 1 ? cheapest(options) : options[0] || { need: null, set: [], level: 0, fed: 0 };
  };
  const take = found => {
    // (one set for the entry: a second mob or dungeon that asks for gear is read in what the account wears)
    if (found.set.length && !crafts.length) { crafts.push(...found.set); for (const skill of ['mine', 'smith']) ask(before, skill, found.level); }
    const own = !found.set.length || crafts[0] === found.set[0];
    if (found.fed && own) for (const skill of FOOD) ask(before, skill, found.fed);
    if (own) for (const r of found.rares || []) if (!hits.some(h => h.until === r.id)) hits.push({ pool: r.pool, until: r.id });
    if (own) for (const item of found.drinks || []) if (!sips.includes(item)) sips.push(item);
    for (const s of (found.need && own && found.need.steps) || []) ask(after, s.skill, s.level);
  };
  let rates = null;
  // (a dungeon has many entries: its search is kept while the levels, the gear and what the account owns stay)
  const keptAs = (key, make) => {
    const d = sim.d, stamp = JSON.stringify([reach, foods, rares, potions, sim.loadout, (d.equipmentLoadouts || {})[sim.loadout], Object.values(skills).map(x => x.level), d.collectionsCount || 0, d.raidTrees || null, d.activePotions || null, sim.drinks || null, !!sim.drinksNeeded]);
    let kept = clearsKept.get(sim);
    if (!kept || kept.stamp !== stamp) clearsKept.set(sim, kept = { stamp, found: new Map() });
    if (!kept.found.has(key)) kept.found.set(key, make());
    return kept.found.get(key);
  };
  const keptSearch = (key, find, sip = false) => keptAs(key, () => search(find, true, true, sip));
  const entries = [];
  const read = ways => {
    for (const w of ways || []) {
      if (w.from.of === 'quest') {
        const quest = data.quests.find(q => q.id === w.from.quest);
        for (const [skill, level] of Object.entries((quest && quest.levelRequirements) || {})) ask(after, skill, level);
      } else if (w.from.of === 'lootRoll') {
        rates = rates || currentRates(game, data, sim, readings);
        if (rates.mobs[w.from.encounter] || (had && had.mobs[w.from.encounter])) continue; // (`had`: a mob the account once beat is its own still: plan.js planInput)
        take(search(wearing => strengthFor(game, data, sim, w.from.encounter, { wearing, most: reach, readings }), !crafts.length));
      } else if (w.from.of === 'run' && tiered(data, w.from.raid)) {
        // a dungeon it clears in fewer than half its dry runs (strength.js CLEARED; a plan counts a dungeon as the
        // account's own from one clear, at twenty runs a clear: what stands behind it is better had after the
        // training that clears half). A dungeon it cannot enter yet is one a plan before it cleared or not (`had`)
        rates = rates || currentRates(game, data, sim, readings);
        const odds = rates.raidOdds && rates.raidOdds[w.from.raid];
        if (odds ? odds.cleared >= CLEARED : rates.raids[w.from.raid] || (had && had.raids[w.from.raid])) continue;
        take(keptSearch(w.from.raid, wearing => clearFor(game, data, sim, w.from.raid, { wearing, most: reach, readings }), true));
      } else if (w.from.of === 'kill' && w.from.band && chaotic(data, w.from.raid)) {
        // a Chaos Dungeon band that is not its own (plan.js: nearly all dry runs clear the wave before it): the
        // Tablet that opens the dungeon, behind what stands before the Tablet, and the strength for that wave
        if (had && (had.bands || []).includes(w.from.band)) continue;
        if (sim.chaosKey && !sim.book.owned.has(sim.chaosKey) && !entries.includes(sim.chaosKey)) { read(sim.log.entries.find(e => e.id === sim.chaosKey).need.ways); entries.push(sim.chaosKey); }
        take(keptSearch(w.from.raid + '/' + w.from.band, wearing => bandFor(game, data, sim, w.from.band, { wearing, most: reach, readings })));
      } else if (fortified(data, w.from.raid) && fortressTarget(w)) {
        // a Banner's wave, a Ledger's deposits or a band of rares that its Fortress runs do not reach (plan.js: what
        // one of its dry runs does is made by its own runs): the levels that deepen them (strength.js fortressFor;
        // nothing where the top levels do not reach it: it waits for what else the account will own)
        const target = fortressTarget(w), need = keptAs('fortress/' + JSON.stringify(target), () => fortressFor(game, data, sim, target));
        for (const s of (need && need.steps) || []) ask(after, s.skill, s.level);
      }
    }
  };
  read(entry.need.ways);
  const levels = map => [...map].flatMap(([skill, level]) => rungs(sim, skill, level));
  return [...levels(before), ...crafts.map(craft => ({ craft })), ...hits, ...sips.map(drink => ({ drink, needed: true })), ...levels(after), ...entries];
}

/**
 * The end of a route: what `plan` (plan.js planOf with `inputs`) of the account of `sim` still counts at the floor's
 * figures, { all: [the columns], near: [{ key, entry: an entry behind it }] of the few nearest }: the mobs not
 * beaten that the account wins the most lives against (then by their master's level), the lowest dungeon not
 * cleared, the next Chaos band, and of the Fortress the lowest Banner, the lowest Ledger and a rare of the lowest
 * band that no run of the account's own party reaches. had: what the account once had as its own (hadReach).
 */
export function farOf(game, data, sim, plan, { had = null, styles = false } = {}) {
  const tieredIds = (data.raids || []).filter(r => !r.endless && r.bossWave).map(r => r.id), chaosIds = (data.raids || []).filter(r => r.endless && r.kind !== 'skilling').map(r => r.id);
  const fort = (data.raids || []).find(r => r.endless && r.kind === 'skilling');
  const behindOf = test => { const e = sim.log.entries.find(x => (x.need.ways || []).some(test)); return e ? e.id : null; };
  const by = farHours(plan.model.columns, plan.x, plan.rates).by, mobs = new Set(), raids = new Set();
  let deep = false, walls = false;
  for (const id of Object.keys(by)) {
    const kill = /^(?:lucky)?kill:([^@]+)/.exec(id), run = /^(?:run|more):([^@]+)/.exec(id);
    if (kill && !plan.rates.mobs[kill[1]] && !(had && had.mobs[kill[1]])) mobs.add(kill[1]);
    else if (run && tieredIds.includes(run[1]) && !plan.rates.raids[run[1]] && !(had && had.raids[run[1]])) raids.add(run[1]);
    else if (run && chaosIds.includes(run[1])) deep = true;
    else if (run && fort && run[1] === fort.id) walls = true;
  }
  const fights = plan.rates.fights || {}, level = id => { const e = data.encounters.find(x => x.taskId === id); return e ? Math.max(e.slayRequired || 1, masterLevel(game, e)) : Infinity; };
  const near = [...mobs].sort((a, b) => ((fights[b] ? fights[b].killed : -1) - (fights[a] ? fights[a].killed : -1)) || level(a) - level(b)).slice(0, 2);
  const out = near.map(mob => ({ key: 'kill:' + mob, entry: behindOf(w => w.from.of === 'lootRoll' && w.from.encounter === mob) }));
  const raid = tieredIds.find(id => raids.has(id));
  if (raid) out.push({ key: 'run:' + raid, entry: behindOf(w => w.from.of === 'run' && w.from.raid === raid) });
  const own = [...(plan.rates.chaosSole || []), ...((had && had.bands) || [])], up = deep && Object.keys(registered('chaos.specialCurve').value.start).find(b => !own.includes(b));
  if (up) out.push({ key: 'band:' + up, entry: behindOf(w => w.from.of === 'kill' && w.from.band === up && chaosIds.includes(w.from.raid)) });
  // (the Fortress: of each kind the least that is not owned and that none of the plan's own runs does)
  const runs = walls && plan.rates.fortress ? plan.rates.fortress.odds.runs : null;
  if (runs) {
    const least = {}, starts = game.G.GAUNTLET_RARE_TIER_START || {};
    for (const e of sim.log.entries) {
      if (sim.book.owned.has(e.id)) continue;
      for (const w of e.need.ways || []) {
        const t = w.from.raid === fort.id ? fortressTarget(w) : null;
        if (!t || runs.some(fortressDoes(game, t))) continue;
        const kind = Object.keys(t)[0], size = kind === 'band' ? starts[t.band] : t[kind];
        if (!least[kind] || size < least[kind].size) least[kind] = { size, key: 'fortress:' + kind + ' ' + t[kind], entry: e.id };
      }
    }
    for (const kind of ['wave', 'deposits', 'band']) if (least[kind]) out.push({ key: least[kind].key, entry: least[kind].entry });
  }
  // (`styles`: a style the account has no loadout of, whose skills the plan still pays out of any damage: its gate
  // is the first weapon of the style with its ammo, made and worn on the style's first loadout, `steps`)
  const paid = [];
  for (const family of otherStyles(sim, styles)) {
    if ((plan.rates.styles || []).some(x => x.family === family)) continue;
    const f = game.G.LOADOUT_FAMILY_MAP[family], used = [f.accSkill, f.strSkill].filter(skill => plan.x.get('train:' + skill) > 1e-9);
    if (!used.length) continue;
    paid.push(...[f.accSkill, f.strSkill].map(skill => 'train:' + skill));
    // (named by the entry that asks the fewest skills beside the style's: its own cape before the cape of all skills)
    const e = sim.log.entries.filter(x => !sim.book.owned.has(x.id) && (x.need.at || []).some(a => used.includes(a.skill)))
      .reduce((m, x) => (!m || x.need.at.length < m.need.at.length ? x : m), null);
    const pieces = madeSet(data, sim, 0, family).filter(id => ['mainhand', 'ammo'].includes(data.items[id].slot));
    if (e && pieces.length) out.push({ key: 'style:' + family, entry: e.id, steps: [...MADE[family].flatMap(skill => rungs(sim, skill, game.G.TIER_LEVELS[0])), { craft: pieces, on: setLoadout(sim, family) }] });
  }
  return { all: [...Object.keys(by), ...paid], near: out.filter(x => x.entry) };
}

/**
 * first: steps to begin with, in their order (one that cannot be had as the account then is, is left out and told
 * to the log as { i, skipped, why }; one taken is told with `first`). only: the entry ids to choose among (all otherwise). skills: the skills
 * whose rungs to choose among (all otherwise). worth: the hours an entry has to save, by milestones.js' reading, to
 * be a candidate. gear: the next smithed sets are candidates too (on where `only` is not given): of the two lowest
 * tiers that have a piece better than what the account wears in its slot, the pieces as one step ({ craft: [items] }),
 * after the Mine and Smith levels of the tier. drops: so is the jewellery of the mobs the account beats (an amulet,
 * cape or ring that suits its loadout better than what it wears there: gear.js suits; on where `only` is not
 * given). whetstones: so are the whetstones of the two lowest tiers above what the ammo slot of a melee loadout
 * holds, each as a step ({ craft: [item] }) after its gate: the blueprints its recipe asks for that are not owned
 * (rule recipe.whetstone: each a dungeon's rare, behind its own gate), the Alms level, and the Mine and Smith levels
 * of its tier (on where `only` is not given). gems: so is the next gem of the weapon worn ({ craft: [the weapon with
 * one dungeon tier's gem more] }), once a mob the account beats drops that gem; a set made later has its weapon in
 * the gems of the one worn (on where `only` is not given). specials: so is what goes on the special slot, which no rule of thumb chooses: a special the account owns
 * and does not wear is a candidate to put on ({ wear }: no hours, so it is taken wherever the chain falls for it),
 * and each Chaos Dungeon band the account has as its own (plan.js: nearly all its runs play in it) is one for its
 * next special, with the members worth wearing measured worn (an array: only those pools; on where `only` is not
 * given). Worth a look: a special the weapon held can trigger, unless the same family is worn at that tier or a
 * higher one. chaos: so are the Chaos pieces above what is worn (upgradesOf: { craft: [the piece] }, each a step
 * of its own), once a mob the account beats drops the Chaos gem, and the God pieces above Chaos pieces once the
 * band that gives the God gem is the account's own (on where `only` is not given); what a recipe asks for beyond
 * the account's reach (a Chaos Dungeon component of a band not its own, the trimmed cape) leaves the piece not to
 * be had. talents: the talent points at hand are
 * spent first, each on the open node of the kind that gains the most (on where `only` is not given). reach: the
 * end of a route. A plan counts what the account has not reached at the floor's figures (plan.js farHours: the
 * kills of mobs it does not beat, the runs of dungeons it does not clear, the Chaos bands above its own), and the
 * measure of a candidate holds what a step newly reaches out, so nothing is ever taken for reaching it. With
 * `reach`, once no candidate gains, the builder looks at what the plan still counts so (farOf: the two mobs nearest to
 * beaten, the lowest dungeon not cleared, the next Chaos band, the lowest Banner, Ledger and band of rares the
 * Fortress runs do not reach), reads the gate of each (gatesOf) and takes the one
 * whose steps take the fewest hours, each step told with `reach` (an entry behind it); the candidates are then
 * looked at again as after any step. The chain ends when nothing of it has a gate that can be had: told to the
 * log as { i, stuck: [the columns still at the floor's figures] } (what of the Fortress no level reaches waits for what the rest of the log gives: Fortress rares, pets, capes, talents). styles (true: all, or the styles named): the styles other than the account's own are looked at: the sets of a style it has a loadout of are candidates (madeSet, worn on that loadout), and at the end of a route a style it has no loadout of is something not reached, whose gate is its first weapon and ammo (farOf). most: the most steps. least: the hours the chain has to fall for each hour a candidate takes (0:
 * any fall). refresh: after this many steps every candidate is measured anew. luck: the luck that says which member
 * a pool gives (chain.js poolDraw). log: told each step as it is taken, ({ i, step, gain?, rate?, gate?, plan?: the
 * hours of the plan of the account before it }), and ({ i, again: [step] }) (progress: each candidate as it is measured, see there) the candidates looked at again because
 * the account has reached something new (a long build shows where it is).
 * Returns chain.js chainPlan's result for the chain built, each candidate taken with `gain` (the hours the chain
 * fell by) and `rate` (the gain for each hour of the candidate, its gate included) as they stood when it was taken,
 * each step of a gate with `gate`, the entry it is the gate of. A gate is taken whole, also past `most`.
 */
export function chainBuild(game, data, sim, { first = [], only = null, skills: asked = null, worth = 10, most = Infinity, least = 0, refresh = 25, luck = 1, log = null, progress = null, crew = null, kept = null, keep = null, gear = !only, drops = !only, talents = !only, specials = !only, whetstones = !only, gems = !only, chaos = !only, styles = !only, reach: ending = false, readings = PLAN } = {}) {
  const notes = [], pending = [], skills = sim.account.skills;
  // What every member of a crew must hold alike to the last digit: worked out by the host alone and handed to the
  // others (`shared`). A step's answer is such a thing: it is often one of several of the same hours that pay other
  // XP by the way, and two members that stood on different ones would go on with different accounts (2026-12-12: a
  // crew of eight parted at its fiftieth step). So are the gains the talent points are chosen by, where two kinds
  // of node can gain the same. What the host could not have is told the others as its error.
  const shared = (id, make) => {
    if (!crew) return make();
    if (crew.k !== 0) { const r = crew.exchange(id, []).find(x => x.shared); if (r.error) throw Object.assign(new Error(r.error.message), r.error.fault ? { fault: true } : {}); return r.value; }
    let value, error = null;
    try { value = make(); } catch (e) { error = e; }
    crew.exchange(id, [{ shared: true, value, error: error ? { message: error.message, fault: !!error.fault } : null }]);
    if (error) throw error;
    return value;
  };
  const slim = full => ({ hours: full.hours, xp: full.xp, tasks: full.tasks, took: full.took, crafted: full.crafted, made: full.made, rates: full.rates ? { mobs: full.rates.mobs, raids: full.rates.raids, chaosSole: full.rates.chaosSole } : null });
  // what the account has had as its own up to the step being chosen (plan.js planInput's `had`): what the chain's
  // steps beat and cleared (chain.js tells it), the bands of the plans made here; every plan and measure is held to it
  let had = null;
  const havingHad = got => ({ ...got, bands: [...new Set([...got.bands, ...(had ? had.bands : [])])] });
  // what a candidate's chain is measured against: the plan of the account as it is, or, where the account can do
  // quests at once with what that plan beats and clears (chain.js: done before a chain's first step), the chain of
  // no steps: those quests are had with any step and with none, and are no gain of the candidate
  const baseOf = (plan, held, had) => (chainPlan(game, data, sim, [], { readings, reach: held, had, rest: false }).begun ? chainPlan(game, data, sim, [], { readings, reach: held, had }).hours : plan.hours);
  const gates = id => gatesOf(game, data, sim, id, { readings, had, luck });
  // a rung the XP of the steps before it has already passed is left out when its turn comes
  // (and an item of a gate that the account wears by then is not made again)
  const wornNow = () => wornBy(sim);
  const passed = passedBy(sim);
  // the special slot. A special is worth a look where the weapon held can trigger it (the game's own match: its
  // styles and the weapon its text names) and the family is not worn already at that tier or a higher one. The
  // ones owned and not worn are candidates to put on; a band's pool is one for its next special.
  const specialOf = id => { const item = data.items[id]; return item && item.slot === 'special' && item.special ? item.special : null; };
  const rank = id => { const m = /_(t[1-5]|c)$/.exec(id); return m ? (m[1] === 'c' ? 6 : +m[1][1]) : 0; };
  const worthWearing = id => {
    const special = specialOf(id), worn = wornNow(), weapon = worn.mainhand && data.items[worn.mainhand];
    if (!special || worn.special === id) return false;
    if ((special.requiresStyle || []).length && !(weapon && special.requiresStyle.includes(weapon.attackStyle))) return false;
    if (special.requiresWeapon && !(worn.mainhand || '').toLowerCase().includes(special.requiresWeapon.toLowerCase())) return false;
    const on = worn.special && specialOf(worn.special);
    return !(on && on.id === special.id && rank(worn.special) >= rank(id));
  };
  const specialEntries = sim.log.entries.filter(e => specialOf(e.id.split('/').at(-1))).map(e => ({ id: e.id, item: e.id.split('/').at(-1) }));
  const nextWears = () => [...new Set(specialEntries.filter(e => sim.book.owned.has(e.id) && worthWearing(e.item)).map(e => e.item))].map(item => ({ step: { wear: item }, wearing: item, key: 'wear:' + item }));
  // the smithed sets worth a look: of the two lowest tiers that have one, the pieces of a higher tier than what the
  // account wears in their slots (smithedSet: the weapon of the kind it holds, shield, helmet, body, legs, gloves, belt)
  // (and, with `styles`, the same for each other style the account has a loadout of: the pieces of the style's
  // skill, with its arrows or missiles, worn on that loadout (the step's `on`); madeSet)
  const ownStyle = game.G.loadoutFamily(sim.loadout) || 'melee';
  const setsOf = family => {
    const mine = family === ownStyle, loadout = setLoadout(sim, family), tierIn = {}, out = [];
    for (const id of Object.values((sim.d.equipmentLoadouts || {})[loadout] || {})) if (data.items[id] && data.items[id].slot) tierIn[data.items[id].slot] = data.items[id].tier;
    for (let tier = 0; tier < game.G.TIER_LEVELS.length && out.length < 2; tier++) {
      const pieces = (mine ? smithedSet(data, sim, tier) : madeSet(data, sim, tier, family)).filter(id => !(tierIn[data.items[id].slot] >= tier));
      if (pieces.length) out.push({ step: mine ? { craft: pieces } : { craft: pieces, on: loadout }, set: tier, pieces, ...(mine ? {} : { family }), key: (mine ? '' : family + ':') + tier + ':' + pieces.join() });
    }
    return out;
  };
  const nextSets = () => [...(gear ? setsOf(ownStyle) : []), ...otherStyles(sim, styles).filter(family => styleLoadouts(game, sim).some(x => x.family === family)).flatMap(setsOf)];
  const setGates = c => (c.family ? MADE[c.family] : ['mine', 'smith']).flatMap(skill => rungs(sim, skill, game.G.TIER_LEVELS[c.set]));
  // the whetstones worth a look (a melee weapon's, on the ammo slot): of the two lowest tiers above what the slot holds
  const bpLevel = sim.log.world.whetstones || {};
  const nextWhetstones = () => {
    const worn = wornNow(), weapon = worn.mainhand && data.items[worn.mainhand], on = worn.ammo && bpLevel[worn.ammo] ? data.items[worn.ammo].tier : -1;
    if (!weapon) return [];
    return Object.keys(bpLevel).filter(id => data.items[id] && data.items[id].tier > on && (data.items[id].allowedStyles || []).includes(weapon.attackStyle))
      .sort((a, b) => data.items[a].tier - data.items[b].tier).slice(0, 2).map(id => ({ step: { craft: [id] }, whet: id, key: 'whet:' + id }));
  };
  const whetGates = c => {
    const bp = bpLevel[c.whet], prints = Array.from({ length: bp }, (_, i) => sim.log.entries.find(e => e.id.endsWith('/whetstone_blueprint_' + (i + 1)))).filter(e => e && !sim.book.owned.has(e.id));
    return [...['mine', 'smith'].flatMap(skill => rungs(sim, skill, game.G.TIER_LEVELS[data.items[c.whet].tier])), ...prints.flatMap(e => [...gates(e.id), e.id]), ...rungs(sim, 'alms', game.G.BLUEPRINT_ALMS_REQUIREMENTS[bp - 1])];
  };
  // the next gem of the weapon worn (the game's recipes: a dungeon tier's gem set in the weapon that holds the gems of
  // the tiers below), once a mob the account beats drops that gem
  const gemMobs = {};
  for (const e of sim.log.entries) for (const w of e.need.ways || []) if (w.from.of === 'lootRoll' && game.G.GEM_IDS_BY_TIER.includes(e.itemId)) (gemMobs[e.itemId] ||= []).push(w.from.encounter);
  const nextGems = beaten => {
    const weapon = wornNow().mainhand, item = weapon && data.items[weapon], has = item ? item.gemTier || 0 : 0;
    const gem = item && game.G.GEM_IDS_BY_TIER[has], base = gem && (has ? weapon.slice(game.G.GEM_IDS_BY_TIER[has - 1].replace(/_gem$/, '').length + 1) : weapon);
    const next = gem && gemmedOf(sim, base, has + 1);
    return next && (gemMobs[gem] || []).some(mob => beaten[mob]) ? [{ step: { craft: [next] }, gem: next, key: 'gem:' + next }] : [];
  };
  // the Chaos pieces above what is worn (upgradesOf), once a mob the account beats drops the Chaos gem; the God ones
  // above Chaos pieces, once the band that gives the God gem is the account's own
  const topGem = { chaos_gem: [], god_gem: [] };
  for (const e of sim.log.entries) if (topGem[e.itemId]) for (const w of e.need.ways || []) topGem[e.itemId].push(w.from);
  const nextUps = (beaten, bands) => Object.keys(topGem).filter(gem => topGem[gem].some(f => (f.of === 'lootRoll' ? beaten[f.encounter] : f.of === 'kill' && bands.includes(f.band))))
    .flatMap(gem => upgradesOf(sim.log.world, data, wornNow(), gem)).map(id => ({ step: { craft: [id] }, up: id, key: 'up:' + id }));
  // the jewellery worth a look: the amulets, capes and rings dropped by the mobs the account beats now (`beaten`)
  // that suit its loadout better than what their slots wear (gear.js suits; chain.js puts such a drop on)
  const JEWELS = ['neck', 'cape', 'ring1', 'ring2'];
  const jewels = sim.log.entries.map(e => { const way = (e.need.ways || []).find(w => w.from.of === 'lootRoll'), item = e.id.split('/').at(-1);
    return way && data.items[item] && JEWELS.includes(data.items[item].slot) ? { id: e.id, item, mob: way.from.encounter } : null; }).filter(Boolean);
  const nextDrops = beaten => jewels.filter(j => beaten[j.mob] && !sim.book.owned.has(j.id) && suits(sim.d, game.G, sim.loadout, j.item)).map(j => ({ step: j.id, drop: j.item, key: 'drop:' + j.id }));
  // the next rung of a skill above the account's level, or null at the top
  const rung = skill => rungs(sim, skill, game.G.MAX_LEVEL)[0] || null;
  const mobDrop = new Set(sim.log.entries.filter(e => (e.need.ways || []).some(w => w.from.of === 'lootRoll')).map(e => e.id));
  // the pools: each member's pool, and every pool's members with their weights
  const poolOf = new Map(), weights = new Map();
  for (const e of sim.log.entries) { const w = (e.need.ways || []).find(x => x.pool); if (w) { poolOf.set(e.id, w.pool.id); (weights.get(w.pool.id) || weights.set(w.pool.id, []).get(w.pool.id)).push({ id: e.id, weight: w.pool.weight }); } }
  // what the account has reached, as far as it decides what can be had: the activities its levels open, the mobs
  // it beats, the dungeons it clears, the Fortress bands, Banners and Ledgers its runs get to
  // (in parts, so that a candidate is looked at again only when the part it hangs on has changed)
  const reachOf = plan => {
    const r = plan.rates, f = r.fortress, runs = f ? f.odds.runs : [];
    return { tasks: String([...sim.log.world.activities.values()].filter(a => a.level <= skills[a.skill].level).length), mobs: Object.keys(r.mobs).join(), raids: heldReach(plan).raids.join() + '|' + heldReach(plan).bands.join(),
      waves: runs.length ? Math.floor(Math.min(...runs.map(x => x.waves)) / 20) + ',' + Math.floor(Math.max(...runs.map(x => x.waves)) / 20) : '',
      deposits: runs.length ? String(Math.floor(Math.log2(1 + Math.max(...runs.map(x => x.deposits))) * 4)) : '', styles: (r.styles || []).map(x => x.family).join() };
  };
  // the parts of the reach an entry hangs on: by what its ways count (a quest's steps: the dungeons, the Fortress
  // waves and the mobs; anything else: every part)
  const fortress = (data.raids || []).filter(r => r.endless && r.kind === 'skilling').map(r => r.id);
  const hangs = step => {
    const e = typeof step === 'string' && sim.log.entries.find(x => x.id === step), parts = new Set();
    for (const w of (e && e.need.ways) || []) {
      const of = w.from.of;
      if (of === 'task') parts.add('tasks');
      else if (of === 'quest') { parts.add('raids'); parts.add('waves'); parts.add('mobs'); } // (its levels are its gate's)
      else if (of === 'deposits') parts.add('deposits');
      else if (w.from.raid && fortress.includes(w.from.raid)) parts.add('waves');
      else if (w.from.raid) parts.add('raids');
      else return ['tasks', 'mobs', 'raids', 'waves', 'deposits', 'styles'];
    }
    return parts.size ? [...parts] : ['tasks', 'mobs', 'raids', 'waves', 'deposits', 'styles'];
  };
  // Talent points (sim/talents.js): one a level of Delve and of Fortify, spent at no hours, so a point at hand is
  // spent before anything else is looked at: on the open node whose kind (the tree, what it adds and how much)
  // makes the chain fall the most. A kind is measured once, with the plan after it held to the reach of the plan
  // before, and that stands for `stale` steps: the nodes of a kind add the same, and what one adds changes
  // little from one step to the next. Nothing is weighed of what a node opens behind it: all the inner nodes
  // are held by level 99 whatever the order, so the order only moves when each begins to count.
  const R = game.modules && game.modules.RaidTreeEffects, kinds = new Map(), stale = 10;
  const talentPick = (i, got) => {
    const open = [];
    for (const tree of ['fortify', 'delve']) for (const id of sim.talents(tree).open) { const n = R.getNode(id); open.push({ tree, id, key: [tree, n.effect, n.value, n.skill || ''].join(':') }); }
    if (!open.length) return null;
    const fresh = open.filter((c, k) => !(kinds.has(c.key) && i - kinds.get(c.key).at < stale) && open.findIndex(x => x.key === c.key) === k);
    if (fresh.length) {
      const plan = planOf(game, data, sim, { readings, inputs: true, had: havingHad(got) }), held = heldReach(plan);
      had = hadReach(plan);
      const gains = shared('talents:' + i + ':' + fresh.map(c => c.key).join(), () => { const base = baseOf(plan, held, had); return fresh.map(c => base - chainPlan(game, data, sim, [{ talent: c.id, tree: c.tree }], { readings, reach: held, had }).hours); });
      fresh.forEach((c, k) => kinds.set(c.key, { at: i, gain: gains[k] }));
    }
    const best = open.reduce((a, c) => (kinds.get(c.key).gain > kinds.get(a.key).gain ? c : a));
    return { step: { talent: best.id, tree: best.tree }, note: { gain: kinds.get(best.key).gain } };
  };
  // the points a level of a tree's skill would bring, spent as talentPick would by what is known of each kind (a
  // kind not measured yet counts as gaining nothing): the steps that follow the level when its gain is measured
  const talentRun = (tree, level) => {
    const held = [...sim.d.raidTrees[tree].allocated], nodes = R.getTree(tree).nodes, out = [];
    const gainOf = n => { const k = kinds.get([tree, n.effect, n.value, n.skill || ''].join(':')); return k ? k.gain : 0; };
    while (held.length < R.pointsAvailable(level)) {
      const open = nodes.filter(n => R.validateAllocate(tree, n.id, held, level).ok);
      if (!open.length) break;
      const best = open.reduce((a, n) => (gainOf(n) > gainOf(a) ? n : a));
      held.push(best.id); out.push({ talent: best.id, tree });
    }
    return out;
  };
  const told = (i, step, note, plan) => { if (log) log({ i, step, ...note, ...(plan ? { plan: plan.hours } : {}) }); return step; };
  // the gate to take next at the end of a route: of the nearest things not reached, the gate whose steps take the
  // fewest hours ({ entry, steps }), or null where none has a gate that can be had. (A mob's gate of one rung, the
  // Slay level of a mob the account would beat, is taken without a look at the dungeon and the band: their
  // searches are the long part, and are made anew after every level; a style's gate carries its own steps and is
  // costed beside it.)
  const reachNext = plan => {
    let best = null;
    for (const x of farOf(game, data, sim, plan, { had, styles }).near) {
      if (best && best.steps.length === 1 && !x.key.startsWith('kill:') && !x.steps) continue;
      const steps = (x.steps || gates(x.entry)).filter(step => !passed(step));
      if (!steps.length) continue;
      const hours = orElse(() => chainPlan(game, data, sim, walker(sim, steps), { readings, luck, had, rest: false }).hours, () => null);
      if (hours === null) continue;
      if (!best || hours < best.hours) best = { entry: x.entry, steps, hours };
    }
    return best;
  };
  let table = null, age = 0, reach = null;
  const opening = [...first];
  // (a step to begin with is told once the chain has planned it: `opened` is the one the chain is planning)
  let opened = null;
  const refused = (i, step, e) => { if (!opened) throw e; opened = null; notes.pop(); if (log) log({ i, skipped: step, why: e.message }); };
  // the next of the steps waiting (a gate's, then its candidate): one behind the account by now is left out, and a
  // pool hit asked until a member ({ pool, until }) stays waiting until the account owns the member
  const nextPending = (i, plan) => {
    while (pending.length) {
      const next = pending[0];
      if (passed(next.step)) { pending.shift(); continue; }
      const step = next.step.until !== undefined ? { pool: next.step.pool } : pending.shift().step;
      notes.push(next.note);
      return told(i, step, next.note, plan);
    }
    return null;
  };
  // the table kept from a run to the next (`keep`, `kept`): the candidates as last measured, with the steps waiting,
  // told at the head of every step and once a table measured anew is whole ({ i, table, age, reach, pending }, plain
  // values: tableText and tableOf write and read it). A run given what an earlier one kept goes on with it where its
  // first step to choose is that same step: it does not measure the whole table again.
  const keeping = i => { if (keep && table) keep({ i, table, age, reach, pending }); };
  let batches = 0; // (the batches of candidates measured so far: the same count in every member of a crew)
  const pick = (i, done, got) => {
    // the steps to begin with, in their order; one that cannot be had as the account then is, is left out and told
    // (the chain says so: chain.js chainPlan's `refused`)
    if (opened) { if (log) log({ i: i - 1, step: opened, first: true }); opened = null; }
    if (opening.length) { notes.push({}); return (opened = opening.shift()); }
    if (kept) { if (kept.i === i && !table) { table = kept.table; age = kept.age; reach = kept.reach; pending.push(...kept.pending); } kept = null; }
    keeping(i);
    const waiting = nextPending(i);
    if (waiting) return waiting;
    if (i >= most) return null;
    if (talents) { const t = talentPick(i, got); if (t) { notes.push(t.note); return told(i, t.step, t.note); } }
    const plan = planOf(game, data, sim, { readings, inputs: true, had: havingHad(got) });
    had = hadReach(plan);
    if (!table || ++age >= refresh) {
      age = 0; table = [];
      // (a member of a pool is no candidate: its pool is, for the next new member, with the members worth looking at)
      const pools = new Map();
      for (const m of milestones(game, data, sim, plan, { only, readings })) {
        if (m.saved < worth) continue;
        const pool = poolOf.get(m.id);
        if (!pool) table.push({ step: m.id });
        else (pools.get(pool) || pools.set(pool, { step: { pool }, members: [] }).get(pool)).members.push({ id: m.id });
      }
      table.push(...pools.values());
    }
    // a candidate that could not be had is looked at again once the account has reached something new (a mob's
    // drop only when all are measured anew: looking for its gate is the long part)
    const now = reachOf(plan);
    const moved = reach === null ? [] : Object.keys(now).filter(k => now[k] !== reach[k]);
    if (moved.length) {
      const again = table.filter(c => c.rate === -Infinity && !(typeof c.step === 'string' && mobDrop.has(c.step)) && hangs(c.step).some(k => moved.includes(k)));
      for (const c of again) c.rate = undefined;
      if (log && again.length) log({ i, again: again.map(c => c.step) });
    }
    reach = now;
    // the rungs as the account stands: one for each skill, above its level (a rung passed gives way to the next)
    table = table.filter(c => typeof c.step === 'string' || !passed(c.step));
    // the smithed sets as the account stands: a set measured stays while its pieces are the same
    if (gear || styles) {
      const sets = nextSets();
      table = table.filter(c => c.set === undefined || sets.some(x => x.key === c.key));
      for (const x of sets) if (!table.some(c => c.key === x.key)) table.push(x);
    }
    // the jewellery as the account stands: one measured stays while it still suits and its mob is still beaten
    if (drops) {
      const list = nextDrops(plan.rates.mobs);
      table = table.filter(c => c.drop === undefined || list.some(x => x.key === c.key));
      for (const x of list) if (!table.some(c => c.step === x.step)) table.push(x);
    }
    // the whetstones as the account stands
    if (whetstones) {
      const list = nextWhetstones();
      table = table.filter(c => c.whet === undefined || list.some(x => x.key === c.key));
      for (const x of list) if (!table.some(c => c.key === x.key)) table.push(x);
    }
    // the weapon's next gem as the account stands
    if (gems) {
      const list = nextGems(plan.rates.mobs);
      table = table.filter(c => c.gem === undefined || list.some(x => x.key === c.key));
      for (const x of list) if (!table.some(c => c.key === x.key)) table.push(x);
    }
    // the Chaos and God pieces as the account stands
    if (chaos) {
      const list = nextUps(plan.rates.mobs, plan.rates.chaosSole || []);
      table = table.filter(c => c.up === undefined || list.some(x => x.key === c.key));
      for (const x of list) if (!table.some(c => c.key === x.key)) table.push(x);
    }
    // the special slot as the account stands: what it owns and could put on, and the bands it plays in
    if (specials) {
      const wears = nextWears();
      table = table.filter(c => c.wearing === undefined || wears.some(x => x.key === c.key));
      for (const x of wears) if (!table.some(c => c.key === x.key)) table.push(x);
      // (and the next band up, the first where the dungeon is not open yet: behind its gate, gatesOf)
      const all = Object.keys(registered('chaos.specialCurve').value.start), own = plan.rates.chaosSole || [], up = all.find(b => !own.includes(b));
      const bands = [...own, ...(up ? [up] : [])].map(b => 'chaos_' + b).filter(pool => (specials === true || specials.includes(pool)) && (weights.get(pool) || []).some(m => !sim.book.owned.has(m.id) && worthWearing(m.id.split('/').at(-1))));
      table = table.filter(c => c.band === undefined || bands.includes(c.band));
      for (const pool of bands) if (!table.some(c => c.step.pool === pool)) table.push({ step: { pool }, band: pool, members: weights.get(pool).filter(m => !sim.book.owned.has(m.id) && worthWearing(m.id.split('/').at(-1))).map(m => ({ id: m.id })) });
    }
    for (const skill of asked || Object.keys(skills)) { const step = rung(skill); if (step && !table.some(c => c.step.skill === skill)) table.push({ step }); }
    // a candidate measured: the fall of the chain's hours with its steps taken next, and that fall for each hour of them.
    // (The plan after it is held to the mobs and dungeons of the plan before: what an account cannot do yet is at the
    // floor's figures, so the plan grows on the day it first beats a mob, by the food and the time of fights that
    // were not counted before; those hours are no loss of the step that brings the day.)
    // (candidates behind the same gate plan it once: chain.js chainPlan's `memo`, for the account and `had` of this step)
    const held = heldReach(plan), memo = new Map(), probes = new Map();
    let base; // (baseOf, found when the first candidate is measured: a step with none to measure asks no plan for it)
    const from = () => (base === undefined ? (base = baseOf(plan, held, had)) : base);
    // (progress: told each candidate as it is measured, ({ i, measured: step, gain, rate, hours, seconds, left: the
    // candidates of the table }): a long step shows that it moves, and what takes its time)
    // Candidates are measured a batch at a time: each is measured with the candidate left as it was, and what was
    // found (`found`) is written on it when the build comes to it (`apply`). With a crew (crew.js) the batch is
    // shared out, each member taking the next that nobody has taken, and the members exchange what they found: the build goes on as if
    // one had measured them all. A solver fault in any member stops them all.
    const found = (c, j, seconds) => ({ j, seconds, by: crew ? crew.k : undefined, gates: c.gates, gain: c.gain, hours: c.hours, rate: c.rate, members: c.members ? c.members.map(m => ({ id: m.id, gain: m.gain, hours: m.hours })) : null });
    const apply = (c, r) => {
      c.gates = r.gates; c.gain = r.gain; c.hours = r.hours; c.rate = r.rate; c.seconds = r.seconds;
      if (r.members) { c.members = c.members.filter(m => r.members.some(x => x.id === m.id)); for (const m of c.members) { const x = r.members.find(y => y.id === m.id); m.gain = x.gain; m.hours = x.hours; } }
    };
    const heard = (c, r, by) => { if (progress) progress({ i, measured: c.step, gain: r.gain, rate: r.rate, hours: r.hours, seconds: r.seconds, left: table.length, by }); };
    const batch = list => {
      const out = new Array(list.length), mine = [], turn = crew ? ++batches : 0;
      for (let at = 0; ;) {
        const j = crew ? crew.claim(turn) : at++;
        if (j >= list.length) break;
        const c = list[j];
        const was = { gates: c.gates, gain: c.gain, hours: c.hours, rate: c.rate, members: c.members, each: c.members ? c.members.map(m => [m, m.gain, m.hours]) : null }, began = Date.now();
        let r;
        try { measureOne(c); r = found(c, j, (Date.now() - began) / 1000); }
        catch (e) { if (!crew) throw e; r = { j, error: { message: e.message, programme: e.programme || null } }; }
        c.gates = was.gates; c.gain = was.gain; c.hours = was.hours; c.rate = was.rate;
        if (was.members) { c.members = was.members; for (const [m, gain, hours] of was.each) { m.gain = gain; m.hours = hours; } }
        out[j] = r; mine.push(r);
        if (!r.error) heard(c, r, crew ? crew.k : undefined);
      }
      if (crew) {
        let h = 5381; for (const c of list) for (const ch of c.key || JSON.stringify(c.step)) h = (Math.imul(h, 33) ^ ch.charCodeAt(0)) >>> 0;
        const all = crew.exchange(i + ':' + list.length + ':' + h, mine), bad = all.find(r => r.error);
        if (bad) throw Object.assign(new Error(bad.error.message), { fault: true }, bad.error.programme ? { programme: bad.error.programme } : {});
        for (const r of all) { if (out[r.j] === undefined) heard(list[r.j], r, r.by); out[r.j] = r; } // (heard: what the others measured, told once all is exchanged)
      }
      return out;
    };
    const measureOne = c => {
      if (c.members) return measurePool(c);
      c.gates = typeof c.step === 'string' ? gates(c.step) : c.set !== undefined ? setGates(c) : c.whet !== undefined ? whetGates(c) : [];
      try {
        // (a level of Delve or Fortify with the talent points it brings: without them its XP is only owed sooner)
        const points = talents && c.step.skill && R.getTree(c.step.skill) ? talentRun(c.step.skill, c.step.level) : [];
        const left = [...c.gates, c.step, ...points], next = walker(sim, left);
        // (behind a gate: first whether it can be had at all, the gate's levels taken as reached. The plans of a long
        // gate are the slow part, and a candidate looked at again mostly still cannot be had)
        if (c.gates.length && !chainCan(game, data, sim, left.filter(s => !passed(s)), { readings, had, memo: probes })) throw new Error('not to be had behind its gate');
        const r = chainPlan(game, data, sim, next, { readings, reach: held, had, memo });
        c.gain = from() - r.hours; c.hours = r.hours - r.rest;
        c.rate = c.hours > 0 ? c.gain / c.hours : c.gain > 0 ? Infinity : 0;
      } catch (e) { if (e.fault) throw e; c.gain = 0; c.rate = -Infinity; } // not to be had as the account is (a fault of the solver is no such answer: lp.js orElse)
    };
    // a pool: the next new member is luck's, so its gain is the mean over the members left, each by its share of
    // their weight: the fall of the chain with that member taken (measured for the members worth looking at, once,
    // and afresh for the one luck gives now; the others are taken to gain nothing)
    const measurePool = c => {
      const left = (weights.get(c.step.pool) || []).filter(m => !sim.book.owned.has(m.id)), total = left.reduce((t, m) => t + m.weight, 0);
      c.members = c.members.filter(m => !sim.book.owned.has(m.id));
      const next = poolDraw(sim, c.step.pool, { luck });
      c.gates = c.members.length ? gates(c.members[0].id) : [];
      let gain = 0, hours = 0, n = 0;
      for (const m of c.members) {
        if (m.gain === undefined || m.id === next) {
          try {
            // (a band's special is measured worn: owned alone it changes nothing; one that is no gain worn would not be put on, and gains nothing)
            const next = walker(sim, [...c.gates, { pool: c.step.pool, got: m.id }, ...(c.band ? [{ wear: m.id.split('/').at(-1) }] : [])]);
            const r = chainPlan(game, data, sim, next, { readings, luck, reach: held, had, memo });
            m.gain = from() - r.hours; m.hours = r.hours - r.rest;
            if (c.band) m.gain = Math.max(0, m.gain);
          } catch (e) { if (e.fault) throw e; m.gain = 0; m.hours = Infinity; }
        }
        gain += m.gain * left.find(x => x.id === m.id).weight / total;
        if (m.hours < Infinity) { hours += m.hours; n++; }
      }
      c.gain = gain; c.hours = n ? hours / n : Infinity;
      c.rate = n && c.hours > 0 ? c.gain / c.hours : n && c.gain > 0 ? Infinity : -Infinity;
    };
    const fresh = table.filter(c => (c.looked = c.rate === undefined));
    if (fresh.length) { batch(fresh).forEach((r, j) => apply(fresh[j], r)); keeping(i); }
    // (measured ahead: with a crew, when the best is to be measured afresh the ones next in line are measured with it,
    // by the other members. What they found is used only if the build comes to them while the account is as it is,
    // in the order it would have measured them alone. One that took much longer to measure last time than the best
    // did is not measured ahead: the batch ends with its slowest, and the best alone is mostly the step taken)
    const ahead = new Map();
    for (;;) {
      // the best by what is known of each; measured afresh, it is taken if it is still the best
      table.sort((a, b) => b.rate - a.rate);
      const c = table[0];
      if (!c || !(c.gain > 0) || c.rate < least) {
        // the end of the route: the cheapest gate of what the plan still counts at the floor's figures
        const reached = ending ? reachNext(plan) : null;
        if (!reached) { if (ending && log) log({ i, stuck: farOf(game, data, sim, plan, { had, styles }).all }); return null; }
        for (const step of reached.steps) pending.push({ step, note: { reach: reached.entry } });
        return nextPending(i, plan);
      }
      if (c.looked) {
        // (a pool stays a candidate while it has members worth looking at beyond the one luck gives now)
        if (c.members) { const got = poolDraw(sim, c.step.pool, { luck }); c.members = c.members.filter(m => m.id !== got); c.looked = false; }
        if (!c.members || !c.members.length) table.shift();
        // its gate first, a step each, then the candidate itself
        for (const step of c.gates) pending.push({ step, note: { gate: c.step } });
        pending.push({ step: c.step, note: { gain: c.gain, rate: c.rate } });
        return nextPending(i, plan);
      }
      if (!ahead.has(c)) {
        const quick = Math.max(30, 2 * (c.seconds || 0));
        const next = crew ? table.filter(x => x !== c && !x.looked && !ahead.has(x) && x.gain > 0 && x.rate >= least && !(x.seconds > quick)).slice(0, crew.n - 1) : [], list = [c, ...next];
        batch(list).forEach((r, j) => ahead.set(list[j], r));
      }
      apply(c, ahead.get(c)); ahead.delete(c);
      c.looked = true;
    }
  };
  const chain = chainPlan(game, data, sim, pick, { readings, luck, refused, settle: crew ? (i, taken, make) => shared('step:' + i + ':' + JSON.stringify(taken), () => slim(make())) : null });
  chain.steps = chain.steps.map((s, i) => ({ ...s, ...notes[i] }));
  return chain;
}

/** What a build keeps of its table (chainBuild's `keep`) as text, and read back (`kept`): the figures that are no JSON (Infinity) are written as words. */
export const tableText = state => JSON.stringify(state, (k, v) => (v === Infinity ? '+inf' : v === -Infinity ? '-inf' : v));
export const tableOf = text => JSON.parse(text, (k, v) => (v === '+inf' ? Infinity : v === '-inf' ? -Infinity : v));
