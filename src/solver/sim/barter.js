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
 * The value a panel row's price starts from (rules barter.panelPrice, barter.panelGear): the item's own value; for a piece of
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
const CELLS = 400; // the worths of a best row that Trader's Charm is worked out at, for each type of row (panelTrades)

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

/**
 * What one panel pays, on average, when all its charges go to the row worth the most a unit at prices given, and
 * to none where no row is worth more than `least` a unit (rules barter.panelOdds and barter.panelPrice as read;
 * exact but for the modifier, taken at STEPS points of its range). gold: what a coin is worth (earn: a coin of a
 * sale, where that is more: the Coin Purses add to a sale's gold); give(item): what a
 * unit costs to give (null: never sold); take(item): what a unit is worth to have (null: never bought), all in one
 * measure (a plan's hours). A sale at modifier m is worth value x m x gold - give, a buy take - value x m x gold
 * (the choice goes by the price before rounding; the gold counted is the rounded price). Rows of equal worth: the
 * higher sale, the cheaper buy. rows: 'any', or one type of row alone.
 * charm: Trader's Charm is owned, and used on every panel where it promises anything: of the rows that are not
 * the best, the one is flipped whose other side is worth the most beyond the best row on average (its price
 * drawn anew over that side's range), and all charges go to the better of the two. The best row itself is never
 * flipped (on sampled panels at a plan's prices that was the better flip in none of 200,000). The gold of a
 * flipped row is the exact mean of its rounded price; which row is flipped is worked out at CELLS worths of the
 * best row for each type of row (at every point of every class it took 15 s for one panel at level 99, and gave
 * the same to four digits).
 * Returns { charges, traded (the share of panels traded: those are used up), earned and paid (gold), sold and
 * bought: { item: units } }, the means of one panel.
 */
export function panelTrades({ G, world, levelOf, notes, readings, gold, earn = gold, give, take, least = 0, rows = 'any', charm = false }) {
  const level = levelOf('barter'), items = panelItems(world, levelOf);
  const types = new Map();
  G.BARTER_PANEL_SLOT_TYPES.forEach((type, index) => {
    if (level < G.BARTER_PANEL_UNLOCK_LEVELS[index] || !items[type].length || (rows !== 'any' && type !== rows)) return;
    (types.get(type) || types.set(type, { open: 0, size: items[type].length, classes: [] }).get(type)).open++;
  });
  const out = { charges: types.size ? G.barterPanelCharges(level) : 0, traded: 0, earned: 0, paid: 0, sold: {}, bought: {} };
  if (!types.size) return out;
  // a class: an item on a side, worth a + b x m a unit over its side's range of m
  const sides = { sell: range(G, 'sell', notes), buy: range(G, 'buy', notes) };
  let scale = 0;
  for (const [type, t] of types) {
    for (const id of items[type]) {
      const v = panelValue(world, id, readings);
      if (!(v > 0)) continue;
      const cost = give(id), worth = take(id);
      if (cost !== null && cost !== undefined) t.classes.push({ id, side: 'sell', a: -cost, b: v * earn, lo: sides.sell[0], hi: sides.sell[1] });
      if (worth !== null && worth !== undefined) t.classes.push({ id, side: 'buy', a: worth, b: -v * gold, lo: sides.buy[0], hi: sides.buy[1] });
    }
    for (const c of t.classes) scale = Math.max(scale, Math.abs(c.a + c.b * c.lo), Math.abs(c.a + c.b * c.hi));
  }
  if (!(scale > 0)) return out;
  // (a class whose worth hardly moves with its price, as where gold is worth nothing, is given the slightest
  // slope the right way: rows of equal worth are then told apart, and none is counted twice or not at all)
  const slight = 1e-9 * scale;
  for (const t of types.values()) {
    for (const c of t.classes) {
      c.real = c.b; // (what it is worth goes by its own line: the slope given tells rows apart and no more)
      if (Math.abs(c.b) * (c.hi - c.lo) < slight) c.b = (c.side === 'sell' ? 1 : -1) * slight / (c.hi - c.lo);
      const ends = [c.a + c.b * c.lo, c.a + c.b * c.hi], real = [c.a + c.real * c.lo, c.a + c.real * c.hi];
      c.min = Math.min(...ends); c.max = Math.max(...ends);
      c.rlo = Math.min(...real); c.rhi = Math.max(...real);
    }
    // above(s): how many of the type's classes are worth s or more, each by the share of its range that is. A
    // class is all above s (below its least worth), not at all (above its most), or in between by a line in s:
    // sums kept over the classes in the order of their least and of their most worth. Narrow classes (a line too
    // steep to sum up without losing its digits) are looked at one by one where s falls inside them.
    const wide = t.classes.filter(c => c.max - c.min >= 1e-6 * scale), narrow = t.classes.filter(c => c.max - c.min < 1e-6 * scale).sort((x, y) => x.min - y.min);
    const sums = (list, key) => { const sorted = [...list].sort((x, y) => x[key] - y[key]), at = sorted.map(c => c[key]), top = [0], inv = [0]; for (const c of sorted) { const w = c.max - c.min; top.push(top.at(-1) + c.max / w); inv.push(inv.at(-1) + 1 / w); } return { at, top, inv }; };
    const byMin = sums(wide, 'min'), byMax = sums(wide, 'max'), narrowMin = narrow.map(c => c.min);
    // (count(list, s, strict): how many of the sorted numbers are below s; with `strict` false, at s or below)
    const count = (list, s, strict) => { let lo = 0, hi = list.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (strict ? list[mid] < s : list[mid] <= s) lo = mid + 1; else hi = mid; } return lo; };
    t.above = s => {
      const i = count(byMin.at, s, true), j = count(byMax.at, s, false);
      let n = (wide.length - i) + (byMin.top[i] - s * byMin.inv[i]) - (byMax.top[j] - s * byMax.inv[j]);
      const k = count(narrowMin, s, true);
      n += narrow.length - k;
      for (let q = k - 1; q >= 0 && narrow[q].min > s - 1e-6 * scale; q--) if (narrow[q].max > s) n += (narrow[q].max - s) / (narrow[q].max - narrow[q].min);
      return n;
    };
  }
  // below(t, s): the chance that one row of type t is worth less than s (either side of each item alike)
  const below = (t, s) => 1 - t.above(s) / (2 * t.size);
  // Trader's Charm. A kind of row: an item on a side (`cur`, its class there, null where that side is never
  // traded), with the class of its other side (`flip`): only kinds with one can be flipped to any use.
  const kinds = [];
  if (charm) {
    for (const [type, t] of types) {
      const of = new Map(t.classes.map(c => [c.id + ' ' + c.side, c]));
      for (const id of items[type]) for (const side of ['sell', 'buy']) { const flip = of.get(id + ' ' + (side === 'sell' ? 'buy' : 'sell')); if (flip) kinds.push({ t, cur: of.get(id + ' ' + side) || null, flip, i: kinds.length }); }
    }
    kinds.sort((x, y) => y.flip.rhi - x.flip.rhi); // (by the most the other side can be worth, highest first)
  }
  // (the share of a kind's rows worth less than s as they stand)
  const under = (k, s) => (!k.cur || s >= k.cur.max ? 1 : s <= k.cur.min ? 0 : (s - k.cur.min) / (k.cur.max - k.cur.min));
  // (what a class is worth beyond q on average, its price even over its range)
  const promise = (c, q) => (q >= c.rhi ? 0 : q <= c.rlo ? (c.rlo + c.rhi) / 2 - q : (c.rhi - q) ** 2 / (2 * (c.rhi - c.rlo)));
  // (the mean rounded price of class c over the modifiers m0 to m1: the mean of floor(x) over x0..x1 is exact by
  // the integral of floor, n(n - 1)/2 + n(x - n) with n = floor(x); a price rounded up is one more but on whole x)
  const how = readings['barter.panelPrice'];
  const whole = x => { const n = Math.floor(x); return n * (n - 1) / 2 + n * (x - n); };
  const meanPrice = (c, m0, m1) => {
    const v = panelValue(world, c.id, readings), x0 = v * m0, x1 = v * m1;
    if (!(x1 - x0 > 1e-9)) return priced(world, c.id, c.side, m0, readings);
    return (whole(x1) - whole(x0)) / (x1 - x0) + (how[c.side] === 'up' ? 1 : 0);
  };
  /**
   * The Charm on the panels whose rows beside the best one (count(type) of each type) are all worth less than s
   * (q by the classes' own lines): the kind flipped is the one of those rows that promises the most beyond q. The
   * chance that it is kind j: all those rows below s and of a kind no higher than j, less the same for the kind
   * before j. What a flipped row trades above q is added to `out` (x mult); returns the share of the weight
   * (the chance that all those rows are below s) that goes to a flipped row and not to the best.
   */
  const flipped = (s, q, count, mult) => {
    const list = [];
    for (const k of kinds) { if (!(k.flip.rhi > q)) break; if (count(k.t) > 0) list.push(k); }
    if (!list.length) return 0;
    for (const k of list) k.h = promise(k.flip, q);
    list.sort((x, y) => x.h - y.h || x.i - y.i);
    const chance = new Map();
    for (const t of types.values()) if (count(t) > 0) chance.set(t, below(t, s));
    for (const k of list) { k.w = under(k, s) / (2 * k.t.size); chance.set(k.t, chance.get(k.t) - k.w); }
    const all = () => { let p = 1; for (const [t, a] of chance) p *= Math.max(0, a) ** count(t); return p; };
    let before = all(), share = 0;
    for (const k of list) {
      if (!(k.w > 0)) continue;
      chance.set(k.t, chance.get(k.t) + k.w);
      const now = all(), p = now - before;
      before = now;
      if (!(p > 0)) continue;
      // the part of the other side's range where the flipped row is worth more than q
      const c = k.flip, at = c.real !== 0 ? (q - c.a) / c.real : null;
      const m0 = c.real > 0 ? Math.max(c.lo, at) : c.lo, m1 = c.real < 0 ? Math.min(c.hi, at) : c.real === 0 && !(c.a > q) ? c.lo : c.hi;
      const part = (m1 - m0) / (c.hi - c.lo);
      if (!(part > 0)) continue;
      share += p * part;
      const units = c.side === 'sell' ? out.sold : out.bought;
      units[c.id] = (units[c.id] || 0) + out.charges * mult * p * part;
      out[c.side === 'sell' ? 'earned' : 'paid'] += out.charges * mult * p * part * meanPrice(c, m0, m1);
    }
    return share;
  };
  for (const t of types.values()) {
    const others = u => (u === t ? u.open - 1 : u.open);
    // With the Charm, a share of the panels whose best row is of this type and worth q trades on a row flipped
    // that beats it. That share is worked out at CELLS worths of the best row (each cell holds as many of the
    // type's best rows as the next: its bounds by halving on above(), its worth the middle one's), which is where
    // the flipped rows' trades are added; a point of a class takes the share between the two cells about it.
    const centres = [], shares = [];
    if (charm && kinds.length) {
      const top = t.classes.reduce((m, c) => Math.max(m, c.max), -Infinity), all = top > least ? t.above(least) : 0;
      // (the worth above which `n` of the type's classes lie, each by the share of its range)
      const worthAt = n => { let lo = least, hi = top; for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (t.above(mid) > n) lo = mid; else hi = mid; } return (lo + hi) / 2; };
      for (let g = 0; g < CELLS && all > 0; g++) {
        const q0 = g === 0 ? least : worthAt(all * (1 - g / CELLS)), q1 = g === CELLS - 1 ? top : worthAt(all * (1 - (g + 1) / CELLS)), q = worthAt(all * (1 - (g + 0.5) / CELLS));
        const mass = t.open / (2 * t.size) * (t.above(q0) - t.above(q1));
        let w = 1;
        for (const u of types.values()) w *= below(u, q) ** others(u);
        centres.push(q); shares.push(w > 1e-13 && mass > 0 ? flipped(q, q, others, mass) / w : 0);
      }
    }
    const shareAt = q => {
      if (!centres.length) return 0;
      let lo = 0, hi = centres.length - 1;
      if (q <= centres[0]) return shares[0];
      if (q >= centres[hi]) return shares[hi];
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (centres[mid] <= q) lo = mid; else hi = mid; }
      const span = centres[hi] - centres[lo];
      return span > 0 ? shares[lo] + (shares[hi] - shares[lo]) * (q - centres[lo]) / span : shares[hi];
    };
    for (const c of t.classes) {
      const each = t.open / (2 * t.size) / STEPS; // (this item on this side, on one of the type's rows)
      let wins = 0, coins = 0, traded = 0;
      for (let k = 0; k < STEPS; k++) {
        const m = c.lo + (k + 0.5) / STEPS * (c.hi - c.lo), s = c.a + c.b * m, q = c.a + c.real * m;
        if (!(q > least)) continue;
        let w = 1;
        for (const u of types.values()) w *= below(u, s) ** others(u);
        traded += w;
        w *= 1 - shareAt(s);
        wins += w; coins += w * priced(world, c.id, c.side, m, readings);
      }
      if (!(traded > 0)) continue;
      const units = c.side === 'sell' ? out.sold : out.bought;
      if (wins > 0) units[c.id] = (units[c.id] || 0) + out.charges * each * wins;
      out[c.side === 'sell' ? 'earned' : 'paid'] += out.charges * each * coins;
      out.traded += each * traded;
    }
  }
  // the panels with no row worth trading: with the Charm, the row that promises the most is flipped all the same
  if (charm) out.traded += flipped(least, least, u => u.open, 1);
  out.traded = Math.min(1, out.traded); // (the mean over the modifiers is taken at points: a share of 1 can come out a hair above)
  return out;
}
