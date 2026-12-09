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
 * item costs more than the gold at hand less the reserve runs on scrap coins. A draw is taken for the success of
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
    const item = pick(), cost = G.barterCost(value(item), level), paid = gold - out.spent - G.BARTER_MIN_GOLD_RESERVE >= cost;
    out.xp += (failed ? rates.xp.fail : lucky ? rates.xp.lucky / 2 : rates.xp.success) / (paid ? 1 : rates.scrapDivisor);
    if (failed) out.failed = true; else out.progress += lucky ? readings['lucky.progress'] / 2 : 1;
    if (!paid) { out.scrap++; continue; }
    if (!failed) out.bought.push(item);
    if (!failed || how.failSpends) out.spent += cost;
  }
  return out;
}
