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
 * Barter reroll credits per hour: 2 per Barter task, 0 per other skill task, +1 per slay task with Barter's Penny.
 * rates: { barterTasks, skillTasks, slayTasks } per hour.
 */
export function creditsPerHour(rates, penny) {
  const r = rates || {};
  return BARTER.CREDIT_PER_BARTER_TASK * (r.barterTasks || 0) + BARTER.CREDIT_PER_TASK * (r.skillTasks || 0) + (penny ? BARTER.PENNY_SLAY_CREDIT : 0) * (r.slayTasks || 0);
}
/** Panels per hour the credits pay for (every credit has no other use: a used-up panel is always rerolled). */
export const panelsPerHour = (rates, penny) => creditsPerHour(rates, penny) / BARTER.REROLL_COST;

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
  goldDonated: um('with gold donated as it is earned (Alms a goal, or the log), none is kept for Barter: it runs on Scrap coins (half XP); spending some earned gold on Barter instead needs a donation column in the split'),
  luckyCost: um('a lucky Barter action buys 2 items (2x rewards) and is taken to pay for both'),
  stallLog: um('items bought at a Barter stall are taken not to log their first-action entries (the client names only the activity)'),
  panel: um('Barter panel XP: what finishing a panel costs (rows, sides and prices are rolled by the server) needs recorded panels with buy rows'),
  panelBound: um('Barter panel XP is paid for with the cheapest buy row of the recorded panels (sell rows not used: an upper bound on the gold)'),
  panelGear: um('gear bought at the Barter panel: its equipment rows are rolled by the server; the recorded panels give the odds (panelStats), not yet applied to gear upgrades'),
  luckyCredit: um('a lucky Barter task is taken to pay 2 barter reroll credits, as a normal one (the client does not say 2x rewards double them)'),
  charm: um("Trader's Charm (flip one row per panel) changes which trades a panel offers; it has no value while the panel's rows are unmeasured"),
  startCredits: um('barter reroll credits held at the start are not spent (they would pay a few panels of XP)'),
});
