// Barter: the game client's rules (play.scapewatch.com bundle in /mnt/project-files/data/game-data, read 7 Dec 2026),
// what the server decides and has to be measured, and the measurements.
//
// Two parts of the game:
//  1. Barter tasks (the skill's activities, "Spend gold at stalls and shops"): a processing skill whose input is gold.
//     Client: Constants.barterDiscount(L) = 0.8 − (L − 1) × 0.4 / 98 and barterCost(value, L) = max(1, ⌊value ×
//     barterDiscount(L)⌋); the task's material line names "scrap_coins" as Barter's Scrap (other processing skills use
//     RAW_SCRAP_MAP), so a Barter action with no gold runs on Scrap coins (virtual Scrap) at half XP
//     (SCRAP_XP_DIVISOR 2) and buys nothing. Which item a stall action buys is decided by the server.
//     Checked on Steven's recorded Barter actions (export of 7 Dec 2026): the gold spent equals the sum over the items
//     bought of barterCost(item value, Barter level) — Fish Stall: 180 actions, 158 items, 526 gold recorded, 526 by
//     the rule at the recorded levels 16–18; Forage Stall: 1,093 actions, 689 items, 3,349 gold recorded; the rule
//     gives 3,475 at levels 10–13, 3,351 at 14–17 and 3,273 at 18–22, 3,361 weighted by the recorded actions' levels
//     (the export keeps the items per activity, not per level, so this is as close as it can be checked: 0.4%).
//     Scrap actions (152 scrap coins, half XP: 6 instead of 13) spent none. So the gold of an action is the price of
//     what it buys, and the item mix of a stall is measured (stallMix): the server rolls it. Recorded stalls so far
//     sell their skill pair's raws and products of tiers 0 … stall tier + 1 (Fish Stall T0: T0–T1 fish and cooked
//     fish; Forage Stall T1: T0–T2 forage raws and craft products), not in equal shares (silk 133, silk thread 78).
//  2. The Barter panel (BarterPanel in the client), from Barter BARTER_PANEL_UNLOCK_LEVELS[0] = 10:
//     - six rows, BARTER_PANEL_SLOT_TYPES resource ×3 then equipment ×3, unlocked at Barter 10, 40, 70 (resource) and
//       20, 50, 80 (equipment) (BARTER_PANEL_UNLOCK_LEVELS [10, 40, 70, 20, 50, 80]);
//     - each row is either a buy row (slot.xpOnBuy: only Buy shows) or a sell row (only Sell), at price = the item's
//       value × a modifier: buy BARTER_PRICE_MOD_BUY_MIN 0.9 − 2% per Trader's Notes … 1.5, sell 0.5 … 1.1 + 2% per
//       Trader's Notes (TRADER_NOTES_MARGIN_BONUS 0.02; the panel's Price Modifiers tooltip);
//     - a sell needs the item in the bank and always keeps one (max(0, bank − 1)); a buy needs the gold;
//     - charges: barterPanelCharges(L) = max(1, 5 L); each unit bought or sold spends one; spending the last pays
//       barterPanelXp(L, n) = max(0, ⌊L × (10 + 10 n)⌋) Barter XP, n = Trader's Notes owned + the talent effect
//       barterPanelXp ("+10 × Barter level to the full-panel XP payout ... each");
//     - a new panel costs BARTER_REROLL_COST 10 barter reroll credits (STARTING_BARTER_REROLL_CREDITS 0); credits come
//       BARTER_REROLL_CREDIT_PER_BARTER_TASK 2 per Barter task completed, BARTER_REROLL_CREDIT_PER_TASK 0 per other
//       skill task, and BARTER_PENNY_SLAY_CREDIT 1 per slay task with Barter's Penny;
//     - Trader's Charm (barter_charm unlock): "Flip one barter panel row from buy to sell (or back), once per panel
//       roll, rerolling its price" (the price modifier is rolled again from the other side's range);
//     - pool access (the gold tooltip, _buildPoolAccessTooltip): a category's items are tiers 0 … ⌊min(Barter, the
//       category's skills) / 10⌋ (10 at 99): Raw Fish (fish), Cooked Fish (fish, cook), Raw Ore (mine), Bars (mine,
//       smith), Raw Forage (forage), Craft Mats (forage, craft), Raw Essences (invoke), Imbued Mats (invoke, imbue),
//       Raw Herbs (farm); equipment: Smith Equip (mine, smith), Craft Equip (forage, craft), Imbue Equip (invoke,
//       imbue), Potions (farm, brew).
//     Server-side (unknown until measured): which category and item each row rolls, whether it is a buy or a sell
//     row, and how the modifier is spread in its range. The app records every panel it sees (app/knowledge.js
//     barterPanels) and panelStats measures them here, with 95% intervals.
// Quest rewards: Trader's Charm from "Reefrun Short Change" (Barter 20), Barter's Penny from "Riverwatch Market Audit"
// (Barter 40) (quests.json). Both are quest unlocks (log section quest_unlocks), bucket barterCharms.

import { R } from '../rules.js';

export const BARTER = Object.freeze({
  PANEL_UNLOCK_LEVELS: Object.freeze([10, 40, 70, 20, 50, 80]),
  SLOT_TYPES: Object.freeze(['resource', 'resource', 'resource', 'equipment', 'equipment', 'equipment']),
  BUY_MIN: 0.9, BUY_MAX: 1.5, SELL_MIN: 0.5, SELL_MAX: 1.1,
  CHARGES_PER_LEVEL: 5,
  PANEL_XP_PER_LEVEL: 10, PANEL_XP_STEP_PER_LEVEL: 10,
  REROLL_COST: 10, STARTING_CREDITS: 0,
  CREDIT_PER_TASK: 0, CREDIT_PER_BARTER_TASK: 2, PENNY_SLAY_CREDIT: 1,
  NOTES_MARGIN: 0.02,
  SCRAP_ITEM: 'scrap_coins',
});
export const TRADERS_CHARM = 'traders_charm', BARTERS_PENNY = 'barters_penny';
/** st.own keys of the two charms (quests.unlockKey: bucket barterCharms). */
export const CHARM_KEY = 'barterCharms:' + TRADERS_CHARM, PENNY_KEY = 'barterCharms:' + BARTERS_PENNY;

/** Constants.barterDiscount: the share of an item's value a Barter action pays for it at Barter level L. */
export const barterDiscount = L => 0.8 - ((L || 1) - 1) * (0.4 / 98);
/** Constants.barterCost: the gold one Barter action pays for an item of value `value` at Barter level L. */
export const barterCost = (value, L) => Math.max(1, Math.floor((value || 0) * barterDiscount(L)));
/** Constants.barterPanelCharges: charges on a panel at Barter level L. */
export const panelCharges = L => Math.max(1, (L || 1) * BARTER.CHARGES_PER_LEVEL);
/** Constants.barterPanelXp: Barter XP for spending a panel's last charge, n = Trader's Notes + talent barterPanelXp. */
export const panelXp = (L, n = 0) => Math.max(0, Math.floor((L || 1) * (BARTER.PANEL_XP_PER_LEVEL + BARTER.PANEL_XP_STEP_PER_LEVEL * (n || 0))));
/** Whether the panel is open at Barter level L (reroll and rows need BARTER_PANEL_UNLOCK_LEVELS[0]). */
export const panelOpen = L => (L || 1) >= BARTER.PANEL_UNLOCK_LEVELS[0];
/** The unlocked rows at Barter level L: { resource: count, equipment: count, slots: [row index] }. */
export function panelRows(L) {
  const slots = [];
  BARTER.PANEL_UNLOCK_LEVELS.forEach((u, i) => { if ((L || 1) >= u) slots.push(i); });
  return { resource: slots.filter(i => BARTER.SLOT_TYPES[i] === 'resource').length, equipment: slots.filter(i => BARTER.SLOT_TYPES[i] === 'equipment').length, slots };
}
/** The price modifier range of a buy or sell row with n Trader's Notes: [lo, hi]. */
export function priceRange(side, n = 0) {
  const a = (n || 0) * BARTER.NOTES_MARGIN;
  return side === 'buy' ? [BARTER.BUY_MIN - a, BARTER.BUY_MAX] : [BARTER.SELL_MIN, BARTER.SELL_MAX + a];
}
/** The client's pool tier of a level: ⌊L / 10⌋, 10 at 99. */
export const poolTier = L => ((L || 1) >= 99 ? 10 : Math.floor((L || 1) / 10));
/** The panel's pool categories (the client's _buildPoolAccessTooltip), resources then equipment. */
export const POOLS = Object.freeze([
  ['raw_fish', 'resource', ['fish']], ['cooked_fish', 'resource', ['fish', 'cook']], ['raw_ore', 'resource', ['mine']],
  ['bars', 'resource', ['mine', 'smith']], ['raw_forage', 'resource', ['forage']], ['craft_mats', 'resource', ['forage', 'craft']],
  ['raw_essences', 'resource', ['invoke']], ['imbued_mats', 'resource', ['invoke', 'imbue']], ['raw_herbs', 'resource', ['farm']],
  ['smith_equip', 'equipment', ['mine', 'smith']], ['craft_equip', 'equipment', ['forage', 'craft']],
  ['imbue_equip', 'equipment', ['invoke', 'imbue']], ['potions', 'equipment', ['farm', 'brew']],
].map(([id, type, skills]) => Object.freeze({ id, type, skills: Object.freeze(skills) })));
/** The highest tier each pool category offers at levels `lv` ({ skill: level }): { category: tier }. */
export function poolAccess(lv) {
  const L = s => (lv && lv[s]) || 1, out = {};
  for (const c of POOLS) out[c.id] = poolTier(Math.min(L('barter'), ...c.skills.map(L)));
  return out;
}

/**
 * Barter reroll credits per hour: 2 per Barter task, 0 per other skill task, +1 per slay task with Barter's Penny, and
 * +DISCOVERY_TASK_BONUS per Barter task on a Potion of Discovery ("+1 barter reroll credit on Barter tasks").
 * rates: { barterTasks, skillTasks, slayTasks, discoveryBarterTasks } per hour.
 */
export function creditsPerHour(rates, penny) {
  const r = rates || {};
  return BARTER.CREDIT_PER_BARTER_TASK * (r.barterTasks || 0) + BARTER.CREDIT_PER_TASK * (r.skillTasks || 0) + (penny ? BARTER.PENNY_SLAY_CREDIT : 0) * (r.slayTasks || 0)
    + R.DISCOVERY_TASK_BONUS * (r.discoveryBarterTasks || 0);
}
/** Panels per hour the credits pay for (every credit has no other use: a used-up panel is always rerolled). */
export const panelsPerHour = (rates, penny) => creditsPerHour(rates, penny) / BARTER.REROLL_COST;

// ---------------------------------------------------------------------------------------------------------------
// The panel's odds (Steven, 7 Dec 2026: one player's rolls will never make a proper sample, so take every item equally
// likely). Which items a row rolls, its side and its modifier are server-side; the client names the pool categories
// and their tiers (POOLS, poolAccess). Read here: a resource row rolls one item, equally likely among every resource
// item of the categories at tiers 0..poolAccess (the tooltip's "T0–T1"); an equipment row likewise among the
// equipment; a side is buy or sell with equal chance; the modifier is uniform in its range; the rows of a panel are
// independent. Category membership is read from items.json (type and skill) and the recipe book (an equipment
// piece's crafting skill); gem-upgraded pieces are left out (Steven's recorded rows are all base pieces).
export const UNIFORM_NOTE = "assumed (Steven, 7 Dec 2026): a Barter panel row's item is equally likely among all items of its type at the tiers its category offers, its side buy or sell with equal chance, its price modifier uniform in the range, rows independent (rolled by the server; one player's panels can't test it)";
export const EQUIP_VALUE_NOTE = "inferred: an equipment row's base value is 0.75 × its recipe materials' value (fits Steven's 4 recorded rows; his recorded copper axe row's baseValue is 75 = 0.75 × 20 copper bars × 5)";
export const EQUIP_VALUE_SHARE = 0.75;
const RES_CATS = Object.freeze({ raw_fish: ['raw', 'fish'], cooked_fish: ['processed', 'cook'], raw_ore: ['raw', 'mine'], bars: ['processed', 'smith'], raw_forage: ['raw', 'forage'], craft_mats: ['processed', 'craft'], raw_essences: ['raw', 'invoke'], imbued_mats: ['processed', 'imbue'], raw_herbs: ['raw', 'farm'] });
const EQUIP_CATS = Object.freeze({ smith: 'smith_equip', craft: 'craft_equip', imbue: 'imbue_equip' });
/** The pool category of item id (POOLS ids), or null. book = gameScript.recipeBookFrom's. */
export function panelCategory(id, items, book) {
  const it = items && items[id];
  if (!it || typeof it.tier !== 'number') return null;
  for (const c in RES_CATS) if (it.type === RES_CATS[c][0] && it.skill === RES_CATS[c][1]) return c;
  if (it.type === 'equipment' && !it.gemTier) { const r = book && book.equipment && book.equipment[id]; return (r && EQUIP_CATS[r.skill]) || null; }
  if (it.type === 'potion') return 'potions';
  return null;
}
/** An equipment piece's inferred base value (EQUIP_VALUE_NOTE), or null when a material has no value. */
export function equipValue(id, items, book) {
  const r = book && book.equipment && book.equipment[id];
  if (!r || !r.materials || !r.materials.length) return null;
  let v = 0;
  for (const mt of r.materials) { const x = items[mt.itemId] && items[mt.itemId].value; if (typeof x !== 'number') return null; v += x * mt.qty; }
  return v * EQUIP_VALUE_SHARE;
}
/** Every panel item by category: { category: [{ id, tier, value }] } (value: items.json, equipValue, or null). */
export function panelCatalog(items, book) {
  const out = {};
  for (const c of POOLS) out[c.id] = [];
  for (const id of Object.keys(items || {}).sort()) {
    const c = panelCategory(id, items, book);
    if (!c) continue;
    const it = items[id];
    const value = typeof it.value === 'number' ? it.value : it.type === 'equipment' ? equipValue(id, items, book) : null;
    out[c].push({ id, tier: it.tier, value });
  }
  return out;
}
/** The items a row of each type can roll at pool access `access` (poolAccess): { resource: [entry], equipment: [entry] }. */
export function panelOffers(catalog, access) {
  const out = { resource: [], equipment: [] };
  for (const c of POOLS) for (const e of catalog[c.id] || []) if (e.tier <= (access[c.id] || 0)) out[c.type].push({ ...e, category: c.id });
  return out;
}
/** E[max(1, ⌊base × m⌋)] for m uniform on [lo, hi]: a row's expected price (exact). */
export function expectedPrice(base, lo, hi) {
  if (!(base > 0)) return 1;
  if (!(hi > lo)) return Math.max(1, Math.floor(base * lo));
  let s = 0;
  for (let k = Math.floor(base * lo); k <= Math.floor(base * hi); k++) {
    const a = Math.max(lo, k / base), b = Math.min(hi, (k + 1) / base);
    if (b > a) s += Math.max(1, k) * (b - a);
  }
  return s / (hi - lo);
}
/**
 * One panel under the trading policy, rows taken in slot order: a sell row sells an item you can spare; a buy row buys
 * an item the plan wants (up to the units wanted); with Trader's Charm (charm: true) the first row that is useful only
 * flipped is flipped (a buy row of a spare item to sell, a sell row of a wanted item to buy: its price rerolled on the
 * new side, client "flips one barter row per panel roll"); every trade spends a charge, and the panel pays its XP when
 * they are all spent. spare: { itemId: units } (bank less the 1 a sell keeps, less what the plan still needs); want:
 * { itemId: units }; an item rolled on several rows of a type has its units split evenly among them (no unit counted
 * twice). Exact expectation over the rows (independent, UNIFORM_NOTE) by dynamic programming on (charges left, charm
 * used). Returns per panel { pFinish, xp, gold (sold less bought), sold: { id: units }, bought: { id: units },
 * charges }.
 */
export function panelTradeValue({ L, notes = 0, offers, spare = {}, want = {}, values = null, charm = false }) {
  const C = panelCharges(L), rows = panelRows(L);
  const sellP = v => expectedPrice(v, ...priceRange('sell', notes)), buyP = v => expectedPrice(v, ...priceRange('buy', notes));
  const types = BARTER.SLOT_TYPES, nType = { resource: rows.resource, equipment: rows.equipment };
  // per row: { p, id, side, units, price } outcomes that trade (direct), and those that trade only flipped
  const rowsOut = rows.slots.map(i => {
    const list = offers[types[i]] || [], n = list.length, k = Math.max(1, nType[types[i]]), out = [];
    for (const e of list) {
      const v = values && values[e.id] != null ? values[e.id] : e.value;
      if (!(v > 0)) continue;
      const sp = Math.floor((spare[e.id] || 0) / k), wa = Math.floor((want[e.id] || 0) / k);
      if (!(sp > 0) && !(wa > 0)) continue;
      // rolled sell: sells if spare, else (charm) flips to buy; rolled buy: buys if wanted, else (charm) flips to sell
      out.push({ p: 0.5 / n, id: e.id, act: sp > 0 ? { side: 'sell', units: sp, price: sellP(v) } : null, flip: wa > 0 ? { side: 'buy', units: wa, price: buyP(v) } : null });
      out.push({ p: 0.5 / n, id: e.id, act: wa > 0 ? { side: 'buy', units: wa, price: buyP(v) } : null, flip: sp > 0 ? { side: 'sell', units: sp, price: sellP(v) } : null });
    }
    return out;
  });
  // dist: key c * 2 + used → probability
  let dist = new Map([[C * 2, 1]]);
  let gold = 0;
  const sold = {}, bought = {};
  for (const outs of rowsOut) {
    const next = new Map();
    const add = (k, p) => next.set(k, (next.get(k) || 0) + p);
    for (const [key, p] of dist) {
      const c = key >> 1, used = key & 1;
      let rest = 1;
      for (const o of outs) {
        rest -= o.p;
        let t = o.act, u = used;
        if (!t && charm && !used && o.flip) { t = o.flip; u = 1; }
        const q = t && c > 0 ? Math.min(c, t.units) : 0;
        if (q > 0) {
          const w = p * o.p * q;
          if (t.side === 'sell') { gold += w * t.price; sold[o.id] = (sold[o.id] || 0) + w; } else { gold -= w * t.price; bought[o.id] = (bought[o.id] || 0) + w; }
        }
        add((c - q) * 2 + (q > 0 ? u : used), p * o.p);
      }
      add(key, p * rest);
    }
    dist = next;
  }
  const pFinish = (dist.get(0) || 0) + (dist.get(1) || 0);
  return { pFinish, xp: pFinish * panelXp(L, notes), gold, sold, bought, charges: C };
}
// ---------------------------------------------------------------------------------------------------------------
// The panel played optimally (coordinator for Steven, 7 Dec 2026: choices optimal under the plan's per-unit values).
// Every unit traded is worth, in hours of the finish (the split's shadow prices): selling an item, π · goldP less the
// item's own price if the plan still needs it; buying, the item's price if the plan needs it (up to what it lacks), a
// gear piece to wear (gear: taken to be worth its gold, GEAR_BUY_NOTE), and otherwise nothing (−π · goldP: a buy only to
// spend charges). Spending the last charge pays panelXp, worth xpP hours per XP. Seeing the panel, the best trades are:
// all units of positive worth up to the charges, or the C best units whatever their sign plus the XP, whichever is
// worth more. Units are capped by kind (an item's spare and needed bank units, its lacking units) and the kinds nest
// in the charge limit (a laminar family), so taking units by worth, best first, is optimal (bestTrades). With Trader's
// Charm the row to flip (or none) is the one whose flip is worth most in expectation over the rerolled price (its
// modifier uniform on the new side: midpoint rule, FLIP_POINTS points), then the realized price is traded. The
// expectation over panels is a Monte Carlo average over PANEL_SAMPLES panels drawn as UNIFORM_NOTE says, from a fixed
// seed (the same panels every call, so it is reproducible and smooth in its inputs); its 95% half-width is reported.
export const PANEL_SAMPLES = 4000, FLIP_POINTS = 3, PANEL_SEED = 0x5eed;
export const BANK_NOTE = "Barter reroll credits are held for the last level before the Barter goal: the programme that holds them (each held window counted for its XP alone, at what windows rolled one after another from the XP now to the goal pay, and for no trade) is shorter than the one that rolls them as they come. They are rolled together once their XP covers what Barter still needs, each window at the level the account then has. Not weighed: holding only some of the credits, or for a level in between";
/** A gold a window's buy pays is counted at this: no buy is worth it (a window that only sells). */
export const NO_BUY = 1e9;
export const LATE_GOLD_NOTE = "a Barter window's buys count a gold at the most it can be worth late in the game (stages.js laterBounds: an account with every skill at 99 making gold for Alms) when that is more than the stage's own price of gold, and its sales count a gold at the stage's own price: a trade the plan makes is worth making at every price of gold between the two. Not weighed: trades that only pay with sales and buys netted against each other";
export const LATE_GOLD_WAIT_NOTE = "the most a gold can be worth late in the game is not known yet (it comes with the boosts pass): until then the plan's Barter windows make no buy, as the Automator makes none";
export const SELL_ONLY_NOTE = "the plan's Barter windows only sell: with their buys in it (each window's, paid from the gold held and earned, on every track that earns credits) the programme could not be met. Not weighed: buying on some windows only";
/** The window open in the game (the owner, 8 Dec 2026: "the tool needs to respect the current window"). */
export const OPEN_WINDOW_NOTE = "the Barter window open in the game is traded first, as it was rolled (its rows, its charges left), by the plan's own panel solver at the split's prices; unmodelled: no row of it is flipped with Trader's Charm (the Automator does not flip a row yet)";
export const OPEN_STUCK_NOTE = "the open Barter window has charges left that the plan has no trade for while its buys wait for the late-game price of gold: no new window is counted and no held credit is rolled until that price is known";
export const OPEN_DROP_NOTE = "the open Barter window has charges left that the plan has no trade for (using them up would cost more hours than the window's XP is worth at the split's prices): it is dropped for a new window when the plan next rolls a credit. The game takes a reroll at any number of charges left (the owner, 8 Dec 2026: \"you can reroll when charges are left\"; the client's button checks the Barter level and the credits only). Not weighed: keeping the window for stock that arrives later or for prices that change";
export const PAYOUT_LEVEL_NOTE = "assumed (Steven, 7 Dec 2026; open): panel XP is paid at the Barter level when the last charge is spent, as the client tooltip computes it (the server rule is not in the client); the run rolls and finishes each panel at one level, so a panel held with one charge left while Barter levels (a few hundred XP once) is not used";
export const GEAR_BUY_NOTE = 'a gear piece offered at a panel is worth the hours it saves the split: its finish with the fights the split runs re-rated wearing it (a piece on no Pareto front of the owned gear saves none); a fight the split does not run yet is not re-rated, so the worth is a lower bound';
export const PANEL_MC_NOTE = (n, hw) => 'estimated: Barter panel outcomes are a Monte Carlo average over ' + n + ' panels drawn by the equal-chance odds (fixed seed); panel XP per panel ±' + hw.toFixed(1) + ' (95%)';
/** A seeded uniform generator on [0, 1) (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
/**
 * The best trades of a seen panel. segs: [{ v (worth per unit, hours), k (cap kind), row, id, side, price }]; caps:
 * { kind: units } (absent: unlimited); C charges; B: the panel XP's worth. Returns { worth, finish, take: [units per seg] }.
 */
export function bestTrades(segs, caps, C, B) {
  const order = segs.map((_, i) => i).sort((a, b) => segs[b].v - segs[a].v || a - b);
  const run = all => {
    const left = { ...caps }, take = new Array(segs.length).fill(0);
    let c = C, w = 0;
    for (const i of order) {
      if (c <= 0) break;
      const sg = segs[i];
      if (!all && !(sg.v > 0)) break;
      const cap = left[sg.k] === undefined ? Infinity : left[sg.k];
      const q = Math.min(c, cap);
      if (!(q > 0)) continue;
      take[i] = q; c -= q; w += q * sg.v;
      if (left[sg.k] !== undefined) left[sg.k] -= q;
    }
    return { worth: w, left: c, take };
  };
  const a = run(false), f = run(true);
  if (f.left === 0 && f.worth + B > a.worth + (a.left === 0 ? B : 0)) return { worth: f.worth + B, finish: true, take: f.take };
  return { worth: a.worth + (a.left === 0 ? B : 0), finish: a.left === 0, take: a.take };
}
/**
 * The optimal panel's expectation. info: { itemId: { held, need, price, craft? } } (bank units, units the plan still
 * needs, hours per unit; craft: { cost, pools: { pool: units per craft }, keep } when the item can be crafted now from
 * material pools: cost the hours a craft costs (its materials at their prices less its XP at the XP prices; negative
 * when the XP is worth more), keep 1 when the bank holds none (a sell keeps one: one more craft, CRAFT_SELL_NOTE));
 * mats: { pool: units held } (the crafts' materials, shared by the rows: the dearest sale is supplied first); gear: { piece: hours its wearing saves } (or a Set: worth any price) for pieces not held; goldP, xpP: hours per gold and per XP; notes: Trader's
 * Notes (margins), xpN: notes + the barterPanelXp talent (XP). Returns per panel { pFinish, xp, worth (hours), gold, sold, bought,
 * gear: { id: chance bought }, crafted: { id: crafts made (the sold ones and the kept one) }, xpHalfWidth, samples }.
 */
export const CRAFT_SELL_NOTE = 'a Barter panel\'s sell row for a piece you can craft is supplied by crafting it then (a craft is instant): each unit sold is worth its price in gold plus the craft\'s XP less its materials at the plan\'s prices; rows share the materials held, the dearest sale first, and a sale keeps one piece in the bank (one more craft when none is held)';
/**
 * The solver of one panel as rolled, for panelOptimal's inputs: C charges, B the panel XP's worth, goldP the hours
 * a gold got from a sale is worth and goldBuyP the hours a gold paid for a buy is worth (the same price unless the
 * caller holds two: seenPanel). fill false: no buy is made only to use up a charge. Returns solve(drawn), drawn:
 * [{ e: { id }, side, price } | null] by row -> { worth, finish, take: [units per seg], segs, kept: [cap kinds of
 * the crafted sales that keep one more piece] }.
 */
export function panelSolver({ C, B, info = {}, mats = {}, gear = new Set(), goldP = 0, goldBuyP = goldP, fill = true }) {
  // the units a row (item e, side, price) offers, as segments and caps
  const segsOf = (row, e, side, pr, segs, caps) => {
    const x = info[e.id] || null, h = x ? x.held || 0 : 0, nd = x ? Math.max(0, x.need || 0) : 0, ip = x ? x.price || 0 : 0;
    if (side === 'sell') {
      const sellable = Math.max(0, Math.floor(h) - 1), spare = Math.max(0, Math.min(sellable, Math.floor(h - nd)));
      if (spare > 0) { segs.push({ v: pr * goldP, k: 'spare:' + e.id, row, id: e.id, side, price: pr }); caps['spare:' + e.id] = spare; }
      // (a needed unit with no price is not sold: its pool had slack when it was priced, and what a unit beyond
      // the slack costs is not known from that price)
      if (sellable - spare > 0 && ip > 0) { segs.push({ v: pr * goldP - ip, k: 'held:' + e.id, row, id: e.id, side, price: pr }); caps['held:' + e.id] = sellable - spare; }
      // crafted to sell (the cap is set by solve: the rows share the materials)
      if (x && x.craft) segs.push({ v: pr * goldP - x.craft.cost, k: 'craft:' + e.id, row, id: e.id, side, price: pr, craft: x.craft });
    } else {
      const want = Math.max(0, Math.floor(nd - h));
      if (want > 0 && ip > 0) { segs.push({ v: ip - pr * goldBuyP, k: 'want:' + e.id, row, id: e.id, side, price: pr }); caps['want:' + e.id] = want; }
      const gw = gear instanceof Set ? (gear.has(e.id) ? 1e12 : null) : gear[e.id];
      if (gw > 0) { segs.push({ v: gw - pr * goldBuyP, k: 'gear:' + e.id, row, id: e.id, side, price: pr }); caps['gear:' + e.id] = 1; }
      if (fill) segs.push({ v: -pr * goldBuyP, k: 'fill:' + row, row, id: e.id, side, price: pr });
    }
  };
  return drawn => {
    for (let skip = null; ;) {
      const segs = [], caps = {};
      drawn.forEach((d, i) => { if (d) segsOf(i, d.e, d.side, d.price, segs, caps); });
      // the crafted sales: each kind's cap from the materials left, the dearest sale first (an item on two rows is
      // one kind, at its better price first); a kind dropped below (skip) sells nothing
      const kinds = segs.filter(sg => sg.craft).sort((a, b) => b.v - a.v || a.row - b.row);
      let left = null;
      for (const sg of kinds) {
        if (caps[sg.k] !== undefined) continue;
        const cr = sg.craft, keep = cr.keep ? 1 : 0;
        let n = skip && skip.has(sg.k) ? 0 : C + keep;
        for (const pl in cr.pools) n = Math.min(n, Math.floor(((left && left[pl] !== undefined ? left[pl] : mats[pl]) || 0) / cr.pools[pl] + 1e-9));
        const sell = Math.max(0, n - keep);
        caps[sg.k] = sell;
        if (sell > 0) for (const pl in cr.pools) (left || (left = {}))[pl] = ((left[pl] !== undefined ? left[pl] : mats[pl]) || 0) - (sell + keep) * cr.pools[pl];
      }
      const res = bestTrades(segs, caps, C, B);
      // the piece a sale keeps in the bank is one more craft, charged once per kind sold; a kind whose sales don't
      // cover it is dropped and the panel solved again
      let fixed = 0, drop = null;
      const sold = {};
      segs.forEach((sg, i) => { if (sg.craft && sg.craft.keep && res.take[i] > 0) { const e = sold[sg.k] || (sold[sg.k] = { w: 0, cost: sg.craft.cost }); e.w += res.take[i] * sg.v; } });
      for (const k in sold) { if (sold[k].w - sold[k].cost < 0 && !drop) drop = k; fixed += sold[k].cost; }
      if (drop) { (skip || (skip = new Set())).add(drop); continue; }
      return { ...res, worth: res.worth - fixed, segs, kept: Object.keys(sold) };
    }
  };
}
/**
 * The best trades of a panel as it stands in the game (the Automator's panel step). rows: [{ id, side: 'buy' |
 * 'sell', price } | null] by slot; charges: those left; xp: the Barter XP its last charge pays; xpP, info, mats,
 * gear, goldP, goldBuyP: as panelSolver (the plan's: a split's `panel`); gold: the gold held (Infinity: not
 * limiting). Buys are paid from the gold held and what the panel's own sells bring; when that does not cover the
 * best trades, no buy is made only to use up a charge and the other buys are cut to the gold, dearest worth first.
 * -> { worth (hours), finish (every charge used: the XP is paid), short (the gold did not cover the best trades),
 *      trades: [{ row, id, side, price, qty, crafted (units to craft first; a sell), keep (1: one more craft, kept) }]
 *      (sells first) }.
 */
export function seenPanel({ rows, charges, xp = 0, xpP = 0, info = {}, mats = {}, gear = {}, goldP = 0, goldBuyP = goldP, gold = Infinity }) {
  const C = Math.max(0, Math.floor(charges || 0)), B = xpP * xp;
  if (!(C > 0)) return { worth: 0, finish: false, short: false, trades: [] };
  const drawn = (rows || []).map(r => (r && r.id && r.price > 0 ? { e: { id: r.id }, side: r.side, price: r.price } : null));
  const paid = res => { let g = 0; res.segs.forEach((sg, i) => { g += (sg.side === 'sell' ? 1 : -1) * res.take[i] * sg.price; }); return g; };
  let res = panelSolver({ C, B, info, mats, gear, goldP, goldBuyP })(drawn), short = false;
  if (gold + paid(res) < 0) {
    short = true;
    res = panelSolver({ C, B, info, mats, gear, goldP, goldBuyP, fill: false })(drawn);
    let left = gold;
    res.segs.forEach((sg, i) => { if (sg.side === 'sell') left += res.take[i] * sg.price; });
    const take = res.take.slice();
    let worth = res.worth, used = 0;
    for (const i of res.segs.map((_, j) => j).filter(j => res.segs[j].side === 'buy' && take[j] > 0).sort((a, b) => res.segs[b].v - res.segs[a].v || a - b)) {
      const sg = res.segs[i], q = Math.min(take[i], Math.max(0, Math.floor(left / sg.price)));
      worth -= (take[i] - q) * sg.v; left -= q * sg.price; take[i] = q;
    }
    for (const q of take) used += q;
    const finish = used >= C && C > 0;
    if (res.finish && !finish) worth -= B;
    res = { ...res, take, worth, finish };
  }
  const by = new Map();
  res.segs.forEach((sg, i) => {
    const q = res.take[i];
    if (!(q > 0)) return;
    const key = sg.row + ':' + sg.side;
    const t = by.get(key) || { row: sg.row, id: sg.id, side: sg.side, price: sg.price, qty: 0, crafted: 0, keep: 0 };
    t.qty += q;
    if (sg.craft) { t.crafted += q; if (res.kept.includes(sg.k)) t.keep = 1; }
    by.set(key, t);
  });
  // (an item on two sell rows keeps its one more craft once)
  const keptSeen = new Set();
  const trades = [...by.values()].sort((a, b) => (a.side === b.side ? a.row - b.row : a.side === 'sell' ? -1 : 1));
  for (const t of trades) if (t.keep) { if (keptSeen.has(t.id)) t.keep = 0; else keptSeen.add(t.id); }
  return { worth: res.worth, finish: !!res.finish && C > 0, short, trades };
}
export function panelOptimal({ L, notes = 0, xpN = notes, offers, info = {}, mats = {}, gear = new Set(), goldP = 0, goldBuyP = goldP, xpP = 0, charm = false, samples = PANEL_SAMPLES, seed = PANEL_SEED }) {
  const C = panelCharges(L), rows = panelRows(L), XP = panelXp(L, xpN), B = xpP * XP;
  const R = { buy: priceRange('buy', notes), sell: priceRange('sell', notes) };
  const types = BARTER.SLOT_TYPES, r = rng(seed);
  const price = (e, side, u) => { const [lo, hi] = R[side]; return Math.max(1, Math.floor((e.value || 0) * (lo + (hi - lo) * u))); };
  const solve = panelSolver({ C, B, info, mats, gear, goldP, goldBuyP });
  const acc = { fin: 0, gold: 0, sold: {}, bought: {}, gear: {}, crafted: {}, worth: 0 };
  for (let n = 0; n < samples; n++) {
    const drawn = rows.slots.map(i => {
      const list = offers[types[i]] || [];
      const u1 = r(), u2 = r(), u3 = r();
      if (!list.length) return null;
      const e = list[Math.min(list.length - 1, Math.floor(u1 * list.length))], side = u2 < 0.5 ? 'buy' : 'sell';
      return { e, side, price: price(e, side, u3) };
    });
    let best = solve(drawn);
    if (charm) {
      const u = r();
      let pick = -1, pickW = best.worth;
      drawn.forEach((d, i) => {
        if (!d) return;
        const side = d.side === 'buy' ? 'sell' : 'buy';
        let w = 0;
        for (let q = 0; q < FLIP_POINTS; q++) { const alt = drawn.slice(); alt[i] = { e: d.e, side, price: price(d.e, side, (q + 0.5) / FLIP_POINTS) }; w += solve(alt).worth; }
        w /= FLIP_POINTS;
        if (w > pickW + 1e-12) { pickW = w; pick = i; }
      });
      if (pick >= 0) { const d = drawn[pick], side = d.side === 'buy' ? 'sell' : 'buy'; const alt = drawn.slice(); alt[pick] = { e: d.e, side, price: price(d.e, side, u) }; best = solve(alt); }
    }
    if (best.finish) acc.fin++;
    acc.worth += Math.min(best.worth, 1e9); // (a gear piece worth any price counts as 1e9 hours)
    best.segs.forEach((sg, i) => {
      const q = best.take[i];
      if (!(q > 0)) return;
      if (sg.side === 'sell') { acc.gold += q * sg.price; acc.sold[sg.id] = (acc.sold[sg.id] || 0) + q; if (sg.craft) acc.crafted[sg.id] = (acc.crafted[sg.id] || 0) + q; }
      else { acc.gold -= q * sg.price; acc.bought[sg.id] = (acc.bought[sg.id] || 0) + q; if (sg.k.startsWith('gear:')) acc.gear[sg.id] = (acc.gear[sg.id] || 0) + 1; }
    });
    for (const k of best.kept) { const id = k.slice(6); acc.crafted[id] = (acc.crafted[id] || 0) + 1; }
  }
  const N = samples, per = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v / N]));
  const pFinish = acc.fin / N;
  return { pFinish, xp: pFinish * XP, worth: acc.worth / N, gold: acc.gold / N, sold: per(acc.sold), bought: per(acc.bought), gear: per(acc.gear), crafted: per(acc.crafted), xpHalfWidth: 1.959963984540054 * XP * Math.sqrt(pFinish * (1 - pFinish) / N), samples: N, charges: C };
}

/** panelTradeValue selling only (no wants, no charm). */
export const panelSellValue = o => panelTradeValue({ ...o, want: {}, charm: false });
/** Trader's Notes held: the unlocks of bucket `notes` (client _notesCount; st.own keys 'notes:…'). */
export const notesCount = own => Object.keys(own || {}).filter(k => k.startsWith('notes:') && own[k] >= 0.5).length;

// ---------------------------------------------------------------------------------------------------------------
// Measurements.

const Z95 = 1.959963984540054;
/** Wilson 95% interval of k successes in n. */
export function wilson(k, n) {
  if (!(n > 0)) return [0, 1];
  const z = Z95, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
/** Items bought before a stall's measured mix is used. */
export const MIN_STALL_ITEMS = 50;
/**
 * The measured item mix of Barter activity `activityId` from knowledge yields ({ 'barter:<activityId>': { n, items:
 * { itemId: count }, goldConsumed } }): { n: actions, items: bought items counted, mix: { itemId: { k, p, ci } }, gold }
 * (scrap coins are Scrap actions, not purchases: left out), or null with fewer than MIN_STALL_ITEMS items.
 */
export function stallMix(yields, activityId) {
  const y = yields && yields['barter:' + activityId];
  if (!y || !y.items) return null;
  let total = 0;
  for (const [id, q] of Object.entries(y.items)) if (id !== BARTER.SCRAP_ITEM && id !== 'gold' && q > 0) total += q;
  if (total < MIN_STALL_ITEMS) return null;
  const mix = {};
  for (const id of Object.keys(y.items).sort()) {
    const k = y.items[id];
    if (id === BARTER.SCRAP_ITEM || id === 'gold' || !(k > 0)) continue;
    mix[id] = { k, p: k / total, ci: wilson(k, total) };
  }
  return { n: y.n || 0, items: total, mix, gold: y.goldConsumed || 0 };
}
/** Every measured stall in knowledge yields: { activityId: stallMix } (stalls under MIN_STALL_ITEMS left out). */
export function stallMixes(yields) {
  const out = {};
  for (const k of Object.keys(yields || {}).sort()) {
    if (!k.startsWith('barter:')) continue;
    const id = k.slice(7), mx = stallMix(yields, id);
    if (mx) out[id] = mx;
  }
  return out;
}
/**
 * Gold per item bought at Barter level L under a measured mix (stallMix): { mean, lo, hi }. mean is exact for the mix
 * as measured: Σ p_i barterCost(value_i, L). lo / hi: a 95% interval for the true mean (the sample mean of the cost
 * of the items bought, normal approximation: mean ∓ 1.96 sd / √items), the mix being the server's unknown odds.
 */
export function stallGoldPerItem(mix, items, L) {
  if (!mix || !mix.items) return null;
  let m = 0, m2 = 0;
  for (const [id, r] of Object.entries(mix.mix)) {
    const v = items && items[id] && items[id].value;
    if (!(v >= 0)) return null; // an item with no value: can't price it
    const c = barterCost(v, L);
    m += r.p * c; m2 += r.p * c * c;
  }
  const sd = Math.sqrt(Math.max(0, m2 - m * m)), h = Z95 * sd / Math.sqrt(mix.items);
  return { mean: m, lo: Math.max(0, m - h), hi: m + h };
}
/** The materials a measured stall puts in the bank per item bought: { itemId: share } (mix.p). */
export const stallItems = mix => Object.fromEntries(Object.entries((mix && mix.mix) || {}).map(([id, r]) => [id, r.p]));

// A recorded row as the server rolled it: { side, price, modifier } (a row first seen after a Trader's Charm flip,
// charmed with no `flip`, shows the flipped side: its rolled side is the other one and its rolled price is unknown).
function rolled(r) {
  if (r.charmed && !r.flip) return { side: r.side === 'buy' ? 'sell' : 'buy', price: null, modifier: null };
  return { side: r.side, price: typeof r.price === 'number' ? r.price : null, modifier: typeof r.modifier === 'number' ? r.modifier : null };
}
// The rows of a recorded panel: `all` (every row, with its type) where recorded, else the older equipment rows.
const rowsOf = pn => (pn.all ? pn.all : (pn.rows || []).map(r => ({ ...r, type: 'equipment' })));

/**
 * Statistics of the recorded panels (app/knowledge.js barterPanels: [{ at, level, slots, rows, all?, lv?, notes? }]).
 * Returns { panels, equipmentRows, buyShare: { k, n, p, ci }, offers: { itemId: { panels, buy, any, pBuy, ciBuy, pAny,
 * ciAny, price } }, modifiers: { buy: { n, min, max, mean }, sell: … } }:
 *  - offers.pBuy: the share of recorded panels with an equipment row whose equipment rows offered itemId to buy as
 *    rolled (the gear a panel lets you buy); pAny: on either side (with Trader's Charm one sell row a panel can be
 *    flipped to buy); Wilson 95% intervals over those panels.
 *  - buyShare: the share of equipment rows rolled as buy rows.
 *  - modifiers: the rolled price modifiers by side (rows recorded with their modifier), across all row types.
 * These are rates of the recorded panels as they came: the odds depend on the levels (pool access), so they apply to
 * accounts at the recorded levels; panelStats does not extrapolate them.
 */
export function panelStats(panels) {
  const out = { panels: 0, equipmentRows: 0, buyShare: null, offers: {}, modifiers: { buy: null, sell: null } };
  let buy = 0;
  const mods = { buy: [], sell: [] }, prices = {};
  for (const pn of panels || []) {
    const rows = rowsOf(pn).filter(Boolean);
    for (const r of rows) { const x = rolled(r); if (x.modifier !== null) mods[x.side].push(x.modifier); }
    const eq = rows.filter(r => r.type === 'equipment' && r.equip !== false);
    if (!eq.length) continue;
    out.panels++;
    const seenBuy = new Set(), seenAny = new Set();
    for (const r of eq) {
      out.equipmentRows++;
      const x = rolled(r);
      if (x.side === 'buy') { buy++; seenBuy.add(r.itemId); if (x.price !== null) (prices[r.itemId] || (prices[r.itemId] = [])).push(x.price); }
      seenAny.add(r.itemId);
    }
    for (const id of seenAny) {
      const o = out.offers[id] || (out.offers[id] = { buy: 0, any: 0 });
      o.any++;
      if (seenBuy.has(id)) o.buy++;
    }
  }
  const n = out.panels;
  out.buyShare = out.equipmentRows ? { k: buy, n: out.equipmentRows, p: buy / out.equipmentRows, ci: wilson(buy, out.equipmentRows) } : null;
  for (const id of Object.keys(out.offers).sort()) {
    const o = out.offers[id], ps = prices[id] || [];
    Object.assign(o, { panels: n, pBuy: o.buy / n, ciBuy: wilson(o.buy, n), pAny: o.any / n, ciAny: wilson(o.any, n), price: ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : null });
  }
  for (const side of ['buy', 'sell']) {
    const xs = mods[side];
    if (xs.length) out.modifiers[side] = { n: xs.length, min: Math.min(...xs), max: Math.max(...xs), mean: xs.reduce((a, b) => a + b, 0) / xs.length };
  }
  return out;
}
/**
 * Gold per charge of the cheapest way to spend a panel's charges on buy rows alone, per recorded panel (with `all`)
 * that rolled a buy row: [{ level, perCharge }] (its lowest rolled buy price; finishing the panel takes
 * panelCharges(level) of them). Sell rows and charm flips are left out (a sell needs the item in the bank, which the
 * simulator does not track item by item), so this is an upper bound on what finishing a panel costs.
 */
export function panelBuyCosts(panels) {
  const out = [];
  for (const pn of panels || []) {
    if (!pn.all || !pn.level) continue;
    let best = Infinity;
    for (const r of pn.all) { const x = r && rolled(r); if (x && x.side === 'buy' && x.price > 0) best = Math.min(best, x.price); }
    if (best < Infinity) out.push({ level: pn.level, perCharge: best });
  }
  return out;
}

// Notes for the simulator's `unknown` list.
const um = x => 'unmodelled: ' + x;
export const NOTES = Object.freeze({
  stallMix: activityId => um('Barter ' + activityId + ': which items its actions buy is rolled by the server; record ' + MIN_STALL_ITEMS + '+ purchases to price its gold (its track runs on Scrap coins until then)'),
  stallMeasured: (activityId, mix, g) => 'measured: Barter ' + activityId + ' buys ' + mix.items + ' items recorded; gold per item ' + g.mean.toFixed(2) + ' (95% interval ' + g.lo.toFixed(2) + '–' + g.hi.toFixed(2) + ') = Σ share × barterCost(value, level), the client rule checked on the recorded gold',
  scrapAlmanac: um('a Barter action on Scrap coins is taken to roll the almanacs like any successful Barter action (the client does not say)'),
  luckyCost: um('a lucky Barter action buys 2 items (2x rewards) and is taken to pay for both'),
  stallLog: um('items bought at a Barter stall are taken not to log their first-action entries (the client names only the activity)'),
  panel: um('Barter panel XP: what finishing a panel costs (rows, sides and prices are rolled by the server) needs recorded panels with buy rows'),
  panelBound: um('Barter panel XP is paid for with the cheapest buy row of the recorded panels (sell rows not used: an upper bound on the gold)'),
  panelGear: um('gear bought at the Barter panel: its equipment rows are rolled by the server; the recorded panels give the odds (panelStats), not yet applied to gear upgrades'),
  luckyCredit: um('a lucky Barter task is taken to pay 2 barter reroll credits, as a normal one (the client does not say 2x rewards double them)'),
  charm: um("Trader's Charm (flip one row per panel) changes which trades a panel offers; it has no value while the panel's rows are unmeasured"),
  panelNotes: um('the talent barterPanelXp (raid talents) is taken as 0 for panel XP (Trader\'s Notes are counted)'),
  panelSplit: um('a panel is priced at the state and prices of the last split (its worth moves the split only at the next replan)'),
  panelGearCombat: um('gear bought at a panel is used only as the piece a gear upgrade draws on, not worn for combat before it is crafted'),
  startCredits: um('barter reroll credits held at the start are not spent (they would pay a few panels of XP)'),
});
