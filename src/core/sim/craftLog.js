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
// or the God tier asks it, and for whetstones blueprints 1..b and Alms at BLUEPRINT_ALMS_REQUIREMENTS[b − 1]. A
// blueprint is an item, not an Alms reward: the client's Alms Path lists it with gate 'item' (_perkState: at the Alms
// level without the item the perk reads "needs"), _canCraftWhetstone asks unlocks.blueprints for each of 1..b, and
// whetstone_blueprint_i is a rare of the tier-i dungeon (raids.json; changelog v0.9.27: "Whetstone Blueprints now drop
// only from raids"). So a whetstone is open only with its blueprints owned and the Alms level reached (openWay).
// XP: one craft pays the way's xp to its skill (gem upgrades, Chaos/God pieces and whetstones pay 0); a finishing
// recipe's cookXP, bardXP and discoverXP fields are read as XP to Cook, Bard and Discover (FINISH_XP_NOTE). Whether
// XP bonuses apply is not in the client (crafting.CRAFT_XP_BONUS_NOTE): the base XP is paid. A craft's chance to save
// a material (craft_result savedMatId) is not counted (SAVE_NOTE: the chance is not in the client).

import { craftWays, craftPools, CRAFT_XP_BONUS_NOTE } from './crafting.js';
import { createEntries, firstsLog } from './firsts.js';
import { JAR_POOL, itemPool, isFightMaterial, fightMaterialSources } from './rates.js';

/** The unlock key of whetstone blueprint i (state.js own keys: '<bucket>:<item>'; drops.js gives a dungeon's blueprint under it). */
export const blueprintKey = i => 'blueprints:whetstone_blueprint_' + i;
export const FINISH_XP_NOTE = 'inferred: a finishing recipe\'s cookXP / bardXP / discoverXP is XP to Cook / Bard / Discover on each finish';
export const SAVE_NOTE = 'unmodelled: a craft\'s chance to save a material (craft_result savedMatId; the chance is not in the client)';
export { CRAFT_XP_BONUS_NOTE };

/** The pool of crafted gear piece `id` used as an upgrade's material: 'piece:<id>'. */
export const piecePool = id => 'piece:' + id;

const EXTRA_XP = { cookXP: 'cook', bardXP: 'bard', discoverXP: 'discover' };

/**
 * The crafted log entries of the game data and the recipe book: { priced: [{ id, keys, ways }], unpriced: [{ id, keys }] }.
 * keys as firsts.js (keys[0] the own key; keyOf is drops.js's). Each priced way: { skill, pools: { pool: qty }, xp: {
 * skill: XP per craft }, level, trimmedCape, alms, makes? { 'piece:<id>': n } for a piece some upgrade uses } (a recipe made under several skills has a way each, in the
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
  // gems are fight materials (rates.js fightItemsOf: monsters' loot and rare drops), pool 'item:<id>', when some slay
  // task drops them (the God gem comes only from the Chaos Dungeon, whose odds are unknown)
  // or that scrapping a held weapon returns (SCRAP_GEM_IDS)
  for (const id in items) if (isFightMaterial(items, id) && !poolOf[id] && (fightMaterialSources(m, id).length || SCRAP_GEM_IDS.includes(id))) poolOf[id] = itemPool(id);
  const F = firstsLog(m, keyOf);
  const list = [];
  for (const id of createEntries(items, (book && book.equipment) || {})) list.push({ id, section: 'skilling_create' });
  for (const e of F.unpriced) list.push({ id: e.id, section: 'skilling_gather' });
  // Gear upgrades (Task FA part 3): a recipe whose material is another crafted gear piece (a gem upgrade, a Chaos or God
  // piece) draws that piece from pool 'piece:<itemId>' (piecePool): a piece is made by its own craft (way.makes) and
  // held in the bank or a loadout (simulate.js pieceStock). A piece counts as a material only once its own craft is
  // priced (repeated until nothing changes), so an upgrade is never priced on a piece the model can't make.
  const ways0 = new Map();
  for (const { id } of list) ways0.set(id, craftWays(book, items, id));
  const pieceOf = id => { const ws = ways0.get(id); return ws && ws.some(w => w.kind === 'equipment') ? piecePool(id) : null; };
  const isPiece = new Set();
  for (const ws of ways0.values()) for (const w of ws) for (const u of w.uses) if (!poolOf[u.itemId] && pieceOf(u.itemId)) isPiece.add(u.itemId);
  const pricedIds = new Set();
  let res;
  for (let changed = true; changed;) {
    changed = false;
    res = list.map(({ id, section }) => {
      const keys = [...new Set([keyOf(m, id, section), 'log:' + section + ':' + id])];
      const ways = [];
      for (const w of ways0.get(id)) {
        const pools = {};
        let ok = w.uses.length > 0;
        for (const u of w.uses) {
          const pl = poolOf[u.itemId] || (isPiece.has(u.itemId) && pricedIds.has(u.itemId) ? piecePool(u.itemId) : null);
          if (!pl) { ok = false; break; }
          pools[pl] = (pools[pl] || 0) + u.qty;
        }
        if (!ok) continue;
        const xp = {};
        if (w.xp > 0) xp[w.skill] = w.xp;
        if (w.kind === 'potion') {
          const f = (book.finishing || []).find(x => x.resultId === id && x.unfPotionId === w.uses[0].itemId);
          for (const k in EXTRA_XP) if (f && f[k] > 0) xp[EXTRA_XP[k]] = (xp[EXTRA_XP[k]] || 0) + f[k];
        }
        const way = { skill: w.skill, pools, xp, level: w.level, trimmedCape: w.trimmedCape, alms: w.alms, blueprints: w.blueprints || 0, kind: w.kind };
        if (isPiece.has(id) && w.kind === 'equipment') way.makes = { [piecePool(id)]: w.makes || 1 };
        ways.push(way);
      }
      if (ways.length && !pricedIds.has(id)) { pricedIds.add(id); changed = true; }
      return { id, keys, ways };
    });
  }
  const priced = [], unpriced = [];
  for (const { id, keys, ways } of res) if (ways.length) priced.push({ id, keys, ways }); else unpriced.push({ id, keys });
  L = { priced, unpriced };
  byCtx.set(ck, L);
  return L;
}
const NO_CTX = {};

/**
 * The first way of crafted entry `c` whose gates are met: `lv(skill)` the level, `trim(skill)` whether the trimmed cape
 * of the skill is held, `bp(i)` whether whetstone blueprint i is owned (a way that needs blueprints is closed when no
 * `bp` is given). Null when none is.
 */
export function openWay(c, lv, trim, bp = null) {
  next: for (const w of c.ways) {
    if (lv(w.skill) < w.level) continue;
    if (w.trimmedCape && !trim(w.skill)) continue;
    if (w.alms && lv('alms') < w.alms) continue;
    for (let i = 1; i <= (w.blueprints || 0); i++) if (!bp || !bp(i)) continue next;
    return w;
  }
  return null;
}

export const PIECE_HELD_NOTE = 'inferred: a gear piece is held as its bank quantity, or once when only a loadout names it (as gear.js ownedEquipment)';
/**
 * The held count of each piece pool the priced crafts draw on or make, { 'piece:<id>': n }: the bank's quantity, or 1
 * when only a loadout (p.equipmentLoadouts) names the piece (PIECE_HELD_NOTE).
 */
export function pieceStock(L, p) {
  const out = {}, ids = new Set();
  for (const c of (L && L.priced) || []) for (const w of c.ways) for (const pl of [...Object.keys(w.pools), ...Object.keys(w.makes || {})]) if (pl.startsWith('piece:')) ids.add(pl.slice(6));
  if (!ids.size) return out;
  const worn = new Set();
  for (const lo of Object.values((p && p.equipmentLoadouts) || {})) for (const v of Object.values(lo || {})) if (typeof v === 'string') worn.add(v);
  for (const id of ids) {
    let q = 0;
    for (const b of (p && Array.isArray(p.bank) ? p.bank : [])) if (b && b.itemId === id) q += b.qty || b.count || 0;
    if (worn.has(id) && !(q > 0)) q = 1; // a worn item shows in the bank (gear.js ownedEquipment)
    out[piecePool(id)] = q;
  }
  return out;
}

// Scrapping for gems (client _showScrapGemsConfirm, scrap_gems): a weapon whose recipe uses gems can be scrapped; it is
// destroyed and the gems of its upgrade chain come back to the bank (the recipe's gems, then its base's while the base
// has a gemTier, at most 16 steps), for SCRAP_GEM_COST_BY_TIER[gemTier] gold (the item's gemTier, else its highest
// gem's tier + 1). Steven (2026-12-07): scrap a weapon only to upgrade something better. Here a held gem weapon is
// scrapped only when a craft needs its gems (the crafts priced are the Creating section's top-tier upgrades), and
// never one that a priced upgrade uses as its piece.
export const SCRAP_GEM_IDS = ['feeble_gem', 'dire_gem', 'savage_gem', 'fell_gem', 'ancient_gem'];
export const SCRAP_GEM_COST_BY_TIER = [0, 100, 250, 500, 1e3, 5e3];
export const SCRAP_RESERVE_NOTE = 'inferred: the gold to scrap every held gem weapon is kept back from the first donation (at most the gold held), so an upgrade can scrap one later; its Alms XP is not paid for it';
export const SCRAP_GEAR_NOTE = 'unmodelled: a scrapped weapon still counts as worn gear for the fights after it (gear.js)';
/** The gems scrapping `id` returns, { gemId: qty }, and its gold cost: { gems, cost }, or null when it has no gems. */
export function scrapGemsOf(book, items, id) {
  const eq = (book && book.equipment) || {}, n = {};
  let l = id;
  for (let o = 0; o++ < 16;) {
    const c = eq[l];
    if (!c) break;
    let u = null;
    for (const x of c.materials || []) if (SCRAP_GEM_IDS.includes(x.itemId)) n[x.itemId] = (n[x.itemId] || 0) + x.qty; else u = x.itemId;
    if (!u) break;
    const it = items[u];
    if (!it || !it.gemTier) break;
    l = u;
  }
  if (!Object.keys(n).length) return null;
  let f = (items[id] && items[id].gemTier) || 0;
  if (!f) for (let v = SCRAP_GEM_IDS.length - 1; v >= 0; v--) if ((n[SCRAP_GEM_IDS[v]] || 0) > 0) { f = v + 1; break; }
  return { gems: n, cost: SCRAP_GEM_COST_BY_TIER[f] || 0 };
}
/**
 * The held weapons that can be scrapped for gems, one entry per unit: [{ id, gems: { 'item:<gem>': qty }, cost }], the
 * cheapest first (then by id): the bank's quantity, or one for a weapon only a loadout names (PIECE_HELD_NOTE), less the pieces a
 * priced craft draws on (L's piece pools).
 */
export function scrapStock(L, p, book, items) {
  const pieces = new Set();
  for (const c of (L && L.priced) || []) for (const w of c.ways) for (const pl in w.pools) if (pl.startsWith('piece:')) pieces.add(pl.slice(6));
  const held = {};
  for (const b of (p && Array.isArray(p.bank) ? p.bank : [])) if (b && b.itemId) held[b.itemId] = (held[b.itemId] || 0) + (b.qty || b.count || 0);
  const worn = new Set();
  for (const lo of Object.values((p && p.equipmentLoadouts) || {})) for (const v of Object.values(lo || {})) if (typeof v === 'string') worn.add(v);
  for (const id of worn) if (!(held[id] > 0)) held[id] = 1; // a worn item shows in the bank (gear.js ownedEquipment)
  const out = [];
  for (const id of Object.keys(held).sort()) {
    if (pieces.has(id) || !(held[id] > 0)) continue;
    const s = scrapGemsOf(book, items, id);
    if (!s) continue;
    const gems = {};
    for (const g in s.gems) gems[itemPool(g)] = s.gems[g];
    for (let i = 0; i < held[id]; i++) out.push({ id, gems, cost: s.cost });
  }
  out.sort((a, b) => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return out;
}
