// Food in the simulator: what a bite heals, which food auto-eat takes, and how often a bite is free.
//
// The game's rules (Constants FOOD_*, the item tooltips' own code, the auto-eat settings panel's text):
//   a food heals floor((its healHP + the flat bonus) x the Chef's Spice multiplier);
//   auto-eat takes one food when HP is at or below a share of max HP (0.75 unless set otherwise), and picks "the
//   food that heals closest to full without wasting more than" a set share of its heal (0.25 unless set);
//   bites are FOOD_AUTO_EAT_COOLDOWN_MS apart, less a quarter second per Hot Sauce;
//   a bite is free at the Food Saver chance: 2% per Alms tier reached and 5% per Enchanted Sweet owned.
// When exactly the server takes a bite is not published (rule food.autoEat): the simulator eats only while a mob
// stands, and after the mob's attack when both fall on the same moment (fight.js).

/**
 * The food auto-eat takes: foods [{ id, heal, held }], `missing` HP to full, `maxWaste` the share of a food's heal
 * that may go to waste. Returns its id, or null when none fits. Of two that heal as much, the larger is taken.
 */
export function pickFood(foods, missing, maxWaste) {
  let best = null;
  for (const f of foods) {
    if (!(f.held > 0) || !(f.heal > 0)) continue;
    if (Math.max(0, f.heal - missing) > maxWaste * f.heal + 1e-9) continue;
    const gain = Math.min(f.heal, missing);
    if (!best || gain > best.gain || (gain === best.gain && f.heal > best.heal)) best = { id: f.id, gain, heal: f.heal };
  }
  return best ? best.id : null;
}

/** The chance that a bite does not use up its food. perSweet: the share each Enchanted Sweet adds (rule food.saver). */
export function foodSaver(d, G, perSweet) {
  const alms = d.skills.alms ? d.skills.alms.level : 1, sweets = d.unlocks && d.unlocks.sweets || {};
  return G.FOOD_SAVER_ALMS_TIERS.filter(t => alms >= t.almsLevel).reduce((t, x) => t + x.bonus, 0)
    + G.SWEET_SAVER_ITEMS.filter(id => sweets[id]).length * perSweet;
}
