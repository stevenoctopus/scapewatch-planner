// Crafted first-action log entries (Task FA part 2): the Creating section (skilling_create: every gear piece made in the
// Smith, Craft and Imbue modals and every finished potion made in the Brew modal, firsts.createEntries) and the crafted
// items of "Gathering and Processing" (the Life Soups and the Chaos/God bars, weaves and charged essences, firsts.js).
// An item is logged the first time it is made. A craft is instant (the client sends craft_equipment / potion_finish and
// the server answers at once: no timer, no task; the planner's own crafting runs while a task goes on) and is made from
// the bank, wherever you are. So one craft costs its materials and nothing else, and it is made the moment its gates
// are met and its materials are in the bank (crafting sooner is never worse: an entry pays its Luck XP and the
// collector share at once).
//
// Priced here: the items with a way (crafting.craftWays) whose every material is a material pool (crafting.craftPools:
// raws 'raw:<gathering skill>:t<k>', products 'made:<processing skill>:t<k>'). The rest stay in the unpriced
// first-action section (drops.UNPRICED.firsts): gem upgrades (gems are monster drops the model does not price), the
// Chaos and God pieces (Chaos Dungeon parts, gold, chests, gauntlets), the discovery potions (Jars of Dirt, Barding
// Notes), the Chaos/God processed items (gold and Chaos/God raws).
// Gates (crafting.craftWays, the client's crafting panel): the crafting skill's level, the trimmed cape where the recipe
// or the God tier asks it, and for whetstones blueprints 1..b and Alms at BLUEPRINT_ALMS_REQUIREMENTS[b − 1]. The Alms
// Path gives whetstone_blueprint_i at Alms BLUEPRINT_ALMS_REQUIREMENTS[i − 1] (the client's _almsPathCache: kind
// 'blueprint', tier i), and those levels rise with i, so the Alms gate alone stands for the blueprints (BLUEPRINT_NOTE).
// XP: one craft pays the way's xp to its skill (gem upgrades, Chaos/God pieces and whetstones pay 0); a finishing
// recipe's cookXP, bardXP and discoverXP fields are read as XP to Cook, Bard and Discover (FINISH_XP_NOTE). Whether
// XP bonuses apply is not in the client (crafting.CRAFT_XP_BONUS_NOTE): the base XP is paid. A craft's chance to save
// a material (craft_result savedMatId) is not counted (SAVE_NOTE: the chance is not in the client).

import { craftWays, craftPools, CRAFT_XP_BONUS_NOTE } from './crafting.js';
import { createEntries, firstsLog } from './firsts.js';
import { JAR_POOL } from './rates.js';

export const BLUEPRINT_NOTE = 'inferred: the Alms Path gives whetstone_blueprint_i at its Alms level (client _almsPathCache), so a whetstone needs only that Alms level';
export const FINISH_XP_NOTE = 'inferred: a finishing recipe\'s cookXP / bardXP / discoverXP is XP to Cook / Bard / Discover on each finish';
export const SAVE_NOTE = 'unmodelled: a craft\'s chance to save a material (craft_result savedMatId; the chance is not in the client)';
export { CRAFT_XP_BONUS_NOTE };

const EXTRA_XP = { cookXP: 'cook', bardXP: 'bard', discoverXP: 'discover' };

/**
 * The crafted log entries of the game data and the recipe book: { priced: [{ id, keys, ways }], unpriced: [{ id, keys }] }.
 * keys as firsts.js (keys[0] the own key; keyOf is drops.js's). Each priced way: { skill, pools: { pool: qty }, xp: {
 * skill: XP per craft }, level, trimmedCape, alms } (a recipe made under several skills has a way each, in the
 * recipe's order). Memoised per book, items and ctx.
 */
const memo = new WeakMap();
export function craftLog(m, book, ctx, keyOf) {
  const items = m.items || {};
  let byItems = memo.get(book);
  if (!byItems) memo.set(book, byItems = new WeakMap());
  let byCtx = byItems.get(items);
  if (!byCtx) byItems.set(items, byCtx = new WeakMap());
  const ck = ctx || NO_CTX;
  let L = byCtx.get(ck);
  if (L) return L;
  // Jars of Sweat are their own pool (rates.js JAR_POOL: bank stock, and the fights that drop them), so the movement
  // potions (unf + jar, the unf its Brew tier's product pool) are priced too.
  const poolOf = { ...craftPools(ctx, items).poolOf, jar_of_sweat: JAR_POOL };
  const F = firstsLog(m, keyOf);
  const list = [];
  for (const id of createEntries(items, (book && book.equipment) || {})) list.push({ id, section: 'skilling_create' });
  for (const e of F.unpriced) list.push({ id: e.id, section: 'skilling_gather' });
  const priced = [], unpriced = [];
  for (const { id, section } of list) {
    const keys = [...new Set([keyOf(m, id, section), 'log:' + section + ':' + id])];
    const ways = [];
    for (const w of craftWays(book, items, id)) {
      const pools = {};
      let ok = w.uses.length > 0;
      for (const u of w.uses) { const pl = poolOf[u.itemId]; if (!pl) { ok = false; break; } pools[pl] = (pools[pl] || 0) + u.qty; }
      if (!ok) continue;
      const xp = {};
      if (w.xp > 0) xp[w.skill] = w.xp;
      if (w.kind === 'potion') {
        const f = (book.finishing || []).find(x => x.resultId === id && x.unfPotionId === w.uses[0].itemId);
        for (const k in EXTRA_XP) if (f && f[k] > 0) xp[EXTRA_XP[k]] = (xp[EXTRA_XP[k]] || 0) + f[k];
      }
      ways.push({ skill: w.skill, pools, xp, level: w.level, trimmedCape: w.trimmedCape, alms: w.alms, kind: w.kind });
    }
    if (ways.length) priced.push({ id, keys, ways }); else unpriced.push({ id, keys });
  }
  L = { priced, unpriced };
  byCtx.set(ck, L);
  return L;
}
const NO_CTX = {};

/**
 * The first way of crafted entry `c` whose gates are met: `lv(skill)` the level, `trim(skill)` whether the trimmed cape
 * of the skill is held. Null when none is.
 */
export function openWay(c, lv, trim) {
  for (const w of c.ways) {
    if (lv(w.skill) < w.level) continue;
    if (w.trimmedCape && !trim(w.skill)) continue;
    if (w.alms && lv('alms') < w.alms) continue;
    return w;
  }
  return null;
}
