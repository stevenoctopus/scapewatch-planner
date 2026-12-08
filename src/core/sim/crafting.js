// Crafting, as the game's client code does it: equipment crafts (Smith / Craft / Imbue, `craft_equipment`) and potion
// finishes (Brew, `potion_finish`). Everything here is read off the client build (the recipe book comes out of the game
// script: gameScript.recipeBookFrom); what the client can't tell is said, never filled in.
//
// Equipment (client: the crafting panel's update / _toggleRecipeInfo / _tierUnlocked / _canCraftWhetstone):
//  - recipes: EQUIPMENT_RECIPES[itemId] = { skill, skills?, materials, materialsBySkill?, xpPerCraft, requiresTrimmedCape? }.
//    A recipe with `skills` can be made under each of them; its materials under skill s are recipeMaterialsFor(r, s)
//    (the game's Constants.recipeMaterialsFor: materialsBySkill[s] spliced into materials at start / after / end).
//  - level: the crafting skill at TIER_LEVELS[item.tier] ("Requires <skill> level <n>"), and the panel's tier row
//    (_tierUnlocked) also needs the trimmed cape of the skill from tier 12 (God) on.
//  - requiresTrimmedCape: the trimmed cape of the crafting skill ("not consumed").
//  - whetstones (_WHETSTONE_BP_LEVEL[itemId] = b > 0): blueprints whetstone_blueprint_1..b (unlocks.blueprints) and Alms
//    at BLUEPRINT_ALMS_REQUIREMENTS[b − 1].
//  - one craft gives 1 item, or item.batchSize (arrows, missiles: 15) when the item has one; it pays xpPerCraft XP of
//    the crafting skill (gem upgrades, Chaos / God pieces and whetstones pay 0).
//  - a recipe with more than one material, and a whetstone, crafts one at a time (the amount is capped at 1).
// Potions (client: the Brew finishing panel, _updateCards / _finishOne): FINISHING_RECIPES = [{ unfPotionId, rawId,
// procId?, resultId, style, tier, xp, rawCount? }]: one finish uses 1 unfinished potion, rawCount (1 by default) of the
// raw and 1 of the processed item when procId is set, at Brew level TIER_LEVELS[tier], and pays xp Brew XP.
//
// A craft takes no time (the owner, 8 Dec 2026: "Smith/Craft/Imbue/Brew crafting is all instant speed"): craftOnce's
// seconds is 0. Not in the client (the server pays it) nor on the Atlas: whether XP bonuses (pets, capes, the
// collector share, Alms×Luck) apply to crafting XP; the panel shows the recipe's base "+n XP per craft" and the plan
// pays that base (a bonus could only add to it). craftOnce says so in `notes`.

import { R } from '../rules.js';
import { poolOfItems, PROCESS_PAIRS, rawPool, madePool } from './rates.js';

export const CRAFT_XP_BONUS_NOTE = 'unknown: whether XP bonuses apply to crafting XP (the server pays it; the base XP is counted, which a bonus could only add to)';
const GOD_TIER = 12;

/** The game's Constants.recipeMaterialsFor: recipe r's materials when crafted under skill s. */
export function recipeMaterialsFor(r, s) {
  if (!r) return [];
  const a = (r.materials || []).slice(), n = r.materialsBySkill && r.materialsBySkill[s];
  if (!n) return a;
  const list = typeof n === 'string' ? [{ itemId: n, qty: 1, at: 'start' }] : Array.isArray(n) ? n : [n];
  for (const x of list) {
    const e = { itemId: x.itemId, qty: x.qty || 1 };
    if (x.at === 'start') { a.unshift(e); continue; }
    let o = -1;
    if (x.after) for (let c = 0; c < a.length; c++) if (a[c].itemId === x.after) { o = c; break; }
    if (o >= 0) a.splice(o + 1, 0, e); else a.push(e);
  }
  return a;
}

const level = (p, s) => (p && p.skills && p.skills[s] && p.skills[s].level) || 1;
const trimmed = (p, s) => !!(p && p.capes && p.capes[s] && p.capes[s].trimmedCape);
const blueprint = (p, i) => !!(p && p.unlocks && p.unlocks.blueprints && p.unlocks.blueprints['whetstone_blueprint_' + i]);

/**
 * The ways to make `itemId` once: [{ kind: 'equipment' | 'potion', skill, uses: [{ itemId, qty }], makes, xp, level,
 * trimmedCape, blueprints, alms, oneAtATime }] (one entry per skill a recipe can be made under; [] when nothing makes
 * it). book = gameScript.recipeBookFrom's.
 */
export function craftWays(book, items, itemId) {
  const out = [], it = items[itemId];
  const r = book && book.equipment && book.equipment[itemId];
  if (r && it && (it.type === 'equipment' || it.type === 'processed')) {
    const tier = it.tier || 0, bp = (book.whetstoneBp && book.whetstoneBp[itemId]) || 0;
    const almsReq = book.blueprintAlms || R.BLUEPRINT_ALMS_REQUIREMENTS;
    for (const skill of r.skills || [r.skill]) {
      const uses = recipeMaterialsFor(r, skill);
      out.push({
        kind: 'equipment', skill, uses, makes: it.batchSize || 1, xp: r.xpPerCraft || 0,
        level: R.TIER_LEVELS[tier] || 1,
        trimmedCape: !!r.requiresTrimmedCape || tier >= GOD_TIER,
        blueprints: bp, alms: bp > 0 ? almsReq[bp - 1] : 0,
        oneAtATime: uses.length > 1 || bp > 0,
      });
    }
  }
  for (const f of (book && book.finishing) || []) {
    if (f.resultId !== itemId) continue;
    const uses = [{ itemId: f.unfPotionId, qty: 1 }, { itemId: f.rawId, qty: f.rawCount || 1 }];
    if (f.procId) uses.push({ itemId: f.procId, qty: 1 });
    out.push({ kind: 'potion', skill: 'brew', uses, makes: 1, xp: f.xp || 0, level: R.TIER_LEVELS[f.tier] || 1, trimmedCape: false, blueprints: 0, alms: 0, oneAtATime: false });
  }
  return out;
}

/** What player p lacks to make one way `w` (craftWays): [] when p may craft it; else reasons such as 'smith 40'. */
export function craftGateMissing(w, p) {
  const miss = [];
  if (level(p, w.skill) < w.level) miss.push(w.skill + ' ' + w.level);
  if (w.trimmedCape && !trimmed(p, w.skill)) miss.push('trimmed ' + w.skill + ' cape');
  for (let i = 1; i <= w.blueprints; i++) if (!blueprint(p, i)) miss.push('whetstone_blueprint_' + i);
  if (w.alms && level(p, 'alms') < w.alms) miss.push('alms ' + w.alms);
  return miss;
}

/**
 * One craft of `itemId` by player p: { known: true, ways: [{ ...craftWays entry, ok, missing (gates), pools: { pool:
 * qty }, items: { itemId: qty } }], seconds: 0, notes } — `pools` is the part of the materials that are a material
 * pool's (poolOf: itemId → 'raw:…' / 'made:…', rates.poolOfItems), `items` the rest (gems, Chaos parts, gold, other
 * gear) — or { known: false, missing } when nothing makes it.
 */
export function craftOnce(book, items, p, itemId, poolOf) {
  const ways = craftWays(book, items, itemId);
  if (!ways.length) return { known: false, missing: 'no recipe makes ' + itemId };
  return {
    known: true,
    seconds: 0,
    notes: [CRAFT_XP_BONUS_NOTE],
    ways: ways.map(w => {
      const pools = {}, rest = {};
      for (const u of w.uses) {
        const pool = poolOf && poolOf[u.itemId];
        if (pool) pools[pool] = (pools[pool] || 0) + u.qty; else rest[u.itemId] = (rest[u.itemId] || 0) + u.qty;
      }
      const missing = craftGateMissing(w, p);
      return { ...w, ok: missing.length === 0, missing, pools, items: rest };
    }),
  };
}

export const POOL_BY_ID_NOTE = 'inferred: an activity of a paired skill with no recorded recipe is taken to make the item named by its activity id (every recorded recipe of the paired skills does)';
// (worked out when first asked for: rates.js imports this module too, and may still be loading when this one runs)
let GATHER_OF = null;
const gatherOf = () => GATHER_OF || (GATHER_OF = Object.fromEntries(Object.entries(PROCESS_PAIRS).map(([p, g]) => [g, p])));
/**
 * { poolOf: { itemId: pool }, inferred: Set of itemIds } for crafting materials: the recorded recipes
 * (rates.poolOfItems), and for an activity of a paired skill with no recorded recipe, the item its activity id names
 * (ctx.ad's activities; POOL_BY_ID_NOTE): a gathering skill's to its raw pool, a processing skill's to its product
 * pool, at the activity's tier.
 */
export function craftPools(ctx, items) {
  const poolOf = { ...poolOfItems(ctx) }, inferred = new Set(), ad = (ctx && ctx.ad) || {};
  for (const skill of Object.keys(ad).sort()) {
    const pool = PROCESS_PAIRS[skill] ? madePool : gatherOf()[skill] ? rawPool : null;
    if (!pool) continue;
    for (const a of ad[skill].activities || []) {
      if (!a || !items[a.id] || poolOf[a.id]) continue;
      poolOf[a.id] = pool(skill, a.tier || 0);
      inferred.add(a.id);
    }
  }
  return { poolOf, inferred };
}
