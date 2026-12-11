// Barter stalls in the simulator: an action that spends gold on one of the stall's items.
//
// What the game publishes: a stall or shop is a Barter activity whose input is gold (the wiki's pages); the price
// of an item is barterCost(its value, the Barter level) (Constants); Barter always leaves BARTER_MIN_GOLD_RESERVE
// gold; with no gold it works on scrap coins, which are virtual and never run out, at 1 / SCRAP_XP_DIVISOR of the
// XP (the scrap coins' tooltip, VIRTUAL_SCRAP_IDS); a Barter task takes up to WITHDRAW_COINS_AMOUNT_PER_BARTER_LEVEL
// gold per Barter level out of the bank. What a stall sells is the server's (rule barter.stallItems), and so is
// what a failed action costs and what happens when the gold carried runs out (rule barter.stall).

/** The skills whose raws and processed items each kind of stall sells (rule barter.stallItems). */
const STALL_SKILLS = { fish: ['fish', 'cook'], forage: ['forage', 'craft'], ore: ['mine', 'smith'], invoke: ['invoke', 'imbue'], farm: ['farm', 'brew'] };

/**
 * What the stall `act` ({ id, tier }) sells, as rule barter.stallItems is read: every item an activity of its two
 * skills is named after, up to one tier above the stall, each alike: [{ itemId, weight }]. null for a stall the
 * reading says nothing about (the general stalls and the Grand Market).
 */
export function stallItems(world, act) {
  const skills = STALL_SKILLS[act.id.replace(/_(stall|shop)$/, '')];
  if (!skills) return null;
  const out = [];
  for (const a of world.activities.values()) if (skills.includes(a.skill) && a.tier <= act.tier + 1 && world.items[a.id]) out.push({ itemId: a.id, weight: 1 });
  return out;
}

/**
 * One cooldown at a stall. buys: [{ itemId, weight }]. rates: skillingRates(). level: the Barter level. gold: the
 * gold at hand. value(itemId): the item's value. A Lucky cooldown is two actions that cannot fail. An action whose
 * item costs more than the gold at hand less the reserve runs on scrap coins, and so does one whose item has no
 * published value (rule barter.stall, `unpriced`; counted in the result's `unpriced`). A draw is taken for the success of
 * an action that can fail, then for its item where the stall has more than one.
 * Returns { seconds, failed, xp, progress, bought: [item ids], spent (gold), scrap (actions on scrap coins) }.
 */
export function stallAction({ G, buys, rates, level, gold, value, uniform, readings, lucky = false }) {
  const out = { seconds: rates.seconds, failed: false, xp: 0, progress: 0, bought: [], spent: 0, scrap: 0 };
  const total = buys.reduce((t, r) => t + r.weight, 0), how = readings['barter.stall'];
  const pick = () => {
    if (buys.length === 1) return buys[0].itemId;
    let at = uniform() * total;
    for (const r of buys) { at -= r.weight; if (at < 0) return r.itemId; }
    return buys[buys.length - 1].itemId;
  };
  for (let a = 0; a < (lucky ? 2 : 1); a++) {
    const failed = !lucky && !(rates.success >= 1 || uniform() < rates.success);
    const item = pick(), worth = value(item), priced = typeof worth === 'number';
    if (!priced && how.unpriced !== 'scrap') throw new Error('sim: the price of ' + item + ' is not known (rule barter.stall)');
    const cost = priced ? G.barterCost(worth, level) : 0, paid = priced && gold - out.spent - G.BARTER_MIN_GOLD_RESERVE >= cost;
    if (!priced) out.unpriced = (out.unpriced || 0) + 1;
    out.xp += (failed ? rates.xp.fail : lucky ? rates.xp.lucky : rates.xp.success) / (paid ? 1 : rates.scrapDivisor);
    if (failed) out.failed = true; else out.progress += 1;
    if (!paid) { out.scrap++; continue; }
    if (!failed) out.bought.push(item);
    if (!failed || how.failSpends) out.spent += cost;
  }
  return out;
}

// --- The Barter panel ---
//
// What the game publishes (the client's Barter panel and its tooltips, Constants; rule barter.panel): six rows,
// BARTER_PANEL_SLOT_TYPES, each open from its Barter level (BARTER_PANEL_UNLOCK_LEVELS); a row buys or sells one
// item at its value times a modifier, a buy between BUY_MIN - 0.02 a Trader's Notes tier and BUY_MAX, a sale
// between SELL_MIN and SELL_MAX + 0.02 a tier; a roll has barterPanelCharges(Barter level) charges for all its rows,
// one a unit bought or sold; the pools a row draws from reach the tier of the lowest of Barter and the pool's
// skills (the "Barter Pool Access" tooltip). Which item, side and modifier a row gets is the server's (rule
// barter.panelOdds, Steven's decision: all alike), and so are the rounding of a price and the value of an item
// that items.json gives none (rule barter.panelPrice).

/** The pools of the client's "Barter Pool Access" tooltip: the skills that cap each, and what it holds as rule barter.panelOdds is read. */
export const PANEL_POOLS = [
  { label: 'Raw Fish', slot: 'resource', caps: ['fish'], type: 'raw', skill: 'fish' },
  { label: 'Cooked Fish', slot: 'resource', caps: ['fish', 'cook'], type: 'processed', skill: 'cook' },
  { label: 'Raw Ore', slot: 'resource', caps: ['mine'], type: 'raw', skill: 'mine' },
  { label: 'Bars', slot: 'resource', caps: ['mine', 'smith'], type: 'processed', skill: 'smith' },
  { label: 'Raw Forage', slot: 'resource', caps: ['forage'], type: 'raw', skill: 'forage' },
  { label: 'Craft Mats', slot: 'resource', caps: ['forage', 'craft'], type: 'processed', skill: 'craft' },
  { label: 'Raw Essences', slot: 'resource', caps: ['invoke'], type: 'raw', skill: 'invoke' },
  { label: 'Imbued Mats', slot: 'resource', caps: ['invoke', 'imbue'], type: 'processed', skill: 'imbue' },
  { label: 'Raw Herbs', slot: 'resource', caps: ['farm'], type: 'raw', skill: 'farm' },
  { label: 'Smith Equip', slot: 'equipment', caps: ['mine', 'smith'], recipe: 'smith' },
  { label: 'Craft Equip', slot: 'equipment', caps: ['forage', 'craft'], recipe: 'craft' },
  { label: 'Imbue Equip', slot: 'equipment', caps: ['invoke', 'imbue'], recipe: 'imbue' },
  { label: 'Potions', slot: 'equipment', caps: ['farm', 'brew'], type: 'potion', skill: 'brew' },
];

/** The highest tier a pool reaches at `level`, the lowest of Barter and the pool's skills (the tooltip's own sum). */
export const panelTierCap = level => (level >= 99 ? 10 : Math.floor(level / 10));

/**
 * The items a row of each type can hold at the account's levels (levelOf(skill)), as rule barter.panelOdds is
 * read: a resource pool holds the raw or processed items of its skill, an equipment pool the pieces of its skill's
 * recipes that pay crafting XP (no gem upgrade, whetstone, chaos or god piece), the Potions pool the potions; each
 * up to the pool's tier. Returns { resource: [item ids], equipment: [item ids] }, pools in the tooltip's order.
 */
export function panelItems(world, levelOf) {
  const out = { resource: [], equipment: [] };
  for (const pool of PANEL_POOLS) {
    const cap = panelTierCap(Math.min(levelOf('barter'), ...pool.caps.map(levelOf)));
    for (const [id, it] of Object.entries(world.items)) {
      if (!(it.tier <= cap)) continue;
      const r = pool.recipe && world.recipes[id];
      if (pool.recipe ? r && r.skill === pool.recipe && r.xpPerCraft > 0 && it.type === 'equipment' : it.type === pool.type && it.skill === pool.skill) out[pool.slot].push(id);
    }
  }
  return out;
}

/**
 * The value a panel row's price starts from (rule barter.panelPrice): the item's own value; for a piece of
 * equipment, which has none, the reading's share of the value of its recipe's materials; null where neither is
 * known (the potions).
 */
export function panelValue(world, itemId, readings) {
  const it = world.items[itemId], r = world.recipes[itemId];
  if (typeof it.value === 'number') return it.value;
  if (it.type !== 'equipment' || !r) return null;
  let sum = 0;
  for (const m of r.materials) { const v = world.items[m.itemId] && world.items[m.itemId].value; if (typeof v !== 'number') return null; sum += v * m.qty; }
  return sum * readings['barter.panelPrice'].gearShare;
}

// a row's modifier range by its side: each Trader's Notes tier widens the end that favours the player
const range = (G, side, notes) => (side === 'buy'
  ? [G.BARTER_PRICE_MOD_BUY_MIN - notes * G.TRADER_NOTES_MARGIN_BONUS, G.BARTER_PRICE_MOD_BUY_MAX]
  : [G.BARTER_PRICE_MOD_SELL_MIN, G.BARTER_PRICE_MOD_SELL_MAX + notes * G.TRADER_NOTES_MARGIN_BONUS]);
// the gold of one unit: a buy and a sale are rounded as rule barter.panelPrice is read
const priced = (world, itemId, side, modifier, readings) => {
  const value = panelValue(world, itemId, readings);
  if (value === null) return null;
  const how = readings['barter.panelPrice'][side], raw = value * modifier;
  return how === 'up' ? Math.ceil(raw - 1e-9) : Math.floor(raw + 1e-9);
};
const sided = ({ G, world, slot, side, notes, uniform, readings }) => {
  const [low, high] = range(G, side, notes), modifier = low + uniform() * (high - low);
  return { ...slot, side, modifier, price: priced(world, slot.itemId, side, modifier, readings) };
};

/**
 * A panel roll at the account's levels (rule barter.panelOdds): each row open at the Barter level draws, in the
 * rows' order, its item (every item its type can hold alike), its side (buy or sell alike) and its modifier (even
 * over its side's range). notes: the Trader's Notes tiers owned.
 * Returns { level, charges, slots: [{ index, type, itemId, side, modifier, price (gold a unit; null: not known) }] }.
 */
export function rollPanel({ G, world, levelOf, notes, uniform, readings }) {
  const level = levelOf('barter'), items = panelItems(world, levelOf), slots = [];
  G.BARTER_PANEL_SLOT_TYPES.forEach((type, index) => {
    if (level < G.BARTER_PANEL_UNLOCK_LEVELS[index] || !items[type].length) return;
    const itemId = items[type][Math.min(items[type].length - 1, Math.floor(uniform() * items[type].length))];
    slots.push(sided({ G, world, slot: { index, type, itemId }, side: uniform() < 0.5 ? 'buy' : 'sell', notes, uniform, readings }));
  });
  return { level, charges: G.barterPanelCharges(level), slots };
}

/** Trader's Charm on a row: the other side, with a modifier drawn again from that side's range. Returns the new row. */
export function charmRow({ G, world, slot, notes, uniform, readings }) {
  return { ...sided({ G, world, slot, side: slot.side === 'buy' ? 'sell' : 'buy', notes, uniform, readings }), charmed: true };
}

const STEPS = 240; // the points of a modifier's range a mean over it is taken at (panelSales)

/**
 * What a panel rolled at the account's levels pays on average when all its charges go to the sell row whose
 * price a unit (value x modifier) is the highest: a way of using a panel up that can be played as it stands,
 * whatever is rolled. `rows`: 'any', or 'resource' for the resource rows alone (nothing crafted to be sold).
 * A panel with no sell row of a known price is left as it is. By rule barter.panelOdds as it is read (the rows
 * drawn apart; every item a row's type can hold, either side and every modifier of the side's range alike) and
 * rule barter.panelPrice; the mean over a modifier's range is taken at STEPS points of it.
 * Returns { charges, traded (the share of panels sold out), gold (the mean gold of a panel, Coin Purses not
 * counted), sold: { itemId: the mean units of it a panel sells } }.
 */
export function panelSales({ G, world, levelOf, notes, readings, rows = 'any' }) {
  const level = levelOf('barter'), items = panelItems(world, levelOf), [low, high] = range(G, 'sell', notes);
  // the rows open of each type, and for each type its items by their value (null: no known price)
  const types = new Map();
  G.BARTER_PANEL_SLOT_TYPES.forEach((type, index) => {
    if (level < G.BARTER_PANEL_UNLOCK_LEVELS[index] || !items[type].length || (rows !== 'any' && type !== rows)) return;
    const t = types.get(type) || types.set(type, { open: 0, size: items[type].length, values: new Map() }).get(type);
    t.open++;
  });
  const out = { charges: types.size ? G.barterPanelCharges(level) : 0, traded: 0, gold: 0, sold: {} };
  if (!types.size) return out;
  for (const [type, t] of types) for (const id of items[type]) { const v = panelValue(world, id, readings); if (v > 0) (t.values.get(v) || t.values.set(v, []).get(v)).push(id); }
  // below(t, p): the chance that one row of type t is no sell row with a price of p or more
  const below = (t, p) => {
    let short = 0;
    for (const [v, ids] of t.values) short += ids.length * (1 - Math.min(1, Math.max(0, (p / v - low) / (high - low))));
    return 1 - short / (2 * t.size);
  };
  const how = readings['barter.panelPrice'].sell;
  for (const t of types.values()) {
    for (const [v, ids] of t.values) {
      // a row of type t that sells an item worth v at modifier m is the highest when every other row is below it
      let wins = 0, gold = 0;
      for (let k = 0; k < STEPS; k++) {
        const m = low + (k + 0.5) / STEPS * (high - low), p = v * m;
        let w = 1;
        for (const u of types.values()) w *= below(u, p) ** (u === t ? u.open - 1 : u.open);
        wins += w; gold += w * (how === 'up' ? Math.ceil(p - 1e-9) : Math.floor(p + 1e-9));
      }
      const each = out.charges * t.open / (2 * t.size) / STEPS; // (one item of this value, on one of the type's rows, as a sell row)
      for (const id of ids) out.sold[id] = each * wins;
      out.gold += each * gold * ids.length;
      out.traded += t.open / (2 * t.size) / STEPS * wins * ids.length;
    }
  }
  return out;
}
