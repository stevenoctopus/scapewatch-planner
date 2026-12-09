// Walking in the simulator: how fast the account walks, how long a route takes, and how much the bag holds.
//
// The game's rules (Constants; the client's Movement Speed panel, whose sum walkSpeed follows; rule vigor.walkXp):
//   speed = movementSpeed(effective Vigor level) x (1 + potion + telescopes + Fortress milestones + Swift Beacons +
//     compasses + the Fleet Foot talent + Collector + shard sets + globes + the Quest Cape), in px a second;
//   a movement potion adds its share for as many px as it has left (one charge per px walked);
//   the route between two nodes is the client's own (getPathDistance: node, its nearest bank, the bank-to-bank
//     path, the other node's nearest bank, the node);
//   the bag holds INVENTORY_SLOTS and SATCHEL_SLOTS_PER more per satchel owned.

/** The account's walking speed without a potion: { base (px a second at its effective Vigor level), bonus (the sum of its move bonuses) }. */
export function walkSpeed(d, G, modules) {
  const unlocks = d.unlocks || {}, level = d.skills.vigor ? d.skills.vigor.level : 1;
  const vigor = modules.EffectiveLevel.compute({ level, pets: d.pets, capes: d.capes, tools: unlocks.tools, itemsData: d.itemsData }, 'vigor').effective;
  const relics = unlocks.relics || {}, beacons = unlocks.beacons || {}, compasses = unlocks.compasses || {}, banners = unlocks.banners || {}, ledgers = unlocks.ledgers || {};
  let bonus = 0;
  for (let t = 0; t <= 10; t++) {
    if (relics['telescope_t' + t]) bonus += G.TELESCOPE_MOVE_SPEED_BONUS_PER;
    if (relics['shiny_telescope_t' + t]) bonus += G.TELESCOPE_SHINY_MOVE_SPEED_BONUS_PER;
    if (compasses['enchanted_compass_t' + t]) bonus += G.COMPASS_MOVE_SPEED_BONUS_PER;
  }
  G.GAUNTLET_RARE_TIER_KEYS.forEach((band, i) => {
    if (beacons['beacon_swift_' + band]) bonus += G.swiftBeaconMoveBonus(i);
    if (banners['gauntlet_banner_' + band]) bonus += G.gauntletMilestoneMoveBonus(i);
    if (ledgers['gauntlet_ledger_' + band]) bonus += G.gauntletMilestoneMoveBonus(i);
  });
  if (modules.RaidTreeEffects && d.raidTrees) bonus += (modules.RaidTreeEffects.sumEffects({ delve: [], fortify: d.raidTrees.fortify && d.raidTrees.fortify.allocated || [] }).moveSpeedPct || 0) / 100;
  bonus += d.getCollectorProgress() * G.COLLECTOR_MAX_MOVE_SPEED + d.getShardSetMoveSpeedBonus() + d.getGlobeBonuses().moveSpeedPct / 100;
  if (d.hasQuestCape()) bonus += G.QUEST_CAPE_MOVE_SPEED_PCT / 100;
  return { base: G.movementSpeed(vigor), bonus };
}

/**
 * The seconds `pixels` of walking take at `speed` ({ base, bonus }), with the movement potions of d.activePotions
 * draining as they are walked on: one charge per px, the first of the queue in effect. drain: false is for where
 * the potion in effect loses no charge (the first waves of a Fortress run): it lasts the whole way.
 */
export function walkSeconds(d, G, pixels, speed, { drain = true } = {}) {
  const queue = d.activePotions && d.activePotions.movement || [];
  if (!drain) return pixels / (speed.base * (1 + speed.bonus + (queue.length ? G.MOVEMENT_POTION_LOOKUP[queue[0].potionId].speedMultiplier : 0)));
  let seconds = 0, left = pixels;
  while (left > 0 && queue.length) {
    const head = queue[0], part = Math.min(left, head.yardsRemaining);
    seconds += part / (speed.base * (1 + speed.bonus + G.MOVEMENT_POTION_LOOKUP[head.potionId].speedMultiplier));
    left -= part; head.yardsRemaining -= part;
    if (!(head.yardsRemaining > 0)) queue.shift();
  }
  return seconds + left / (speed.base * (1 + speed.bonus));
}

/** The px walked in `seconds` at `speed`, the movement potions draining as in walkSeconds. */
export function walkPixels(d, G, seconds, speed) {
  const queue = d.activePotions && d.activePotions.movement || [];
  let pixels = 0, left = seconds;
  while (left > 0 && queue.length) {
    const head = queue[0], pace = speed.base * (1 + speed.bonus + G.MOVEMENT_POTION_LOOKUP[head.potionId].speedMultiplier);
    const part = Math.min(left * pace, head.yardsRemaining);
    pixels += part; left -= part / pace; head.yardsRemaining -= part;
    if (!(head.yardsRemaining > 0)) queue.shift(); else break;
  }
  return pixels + Math.max(0, left) * speed.base * (1 + speed.bonus);
}

/** How many items the bag holds. */
export function bagSlots(d, G) {
  return G.INVENTORY_SLOTS + G.SATCHEL_SLOTS_PER * Object.values(d.unlocks && d.unlocks.satchels || {}).filter(Boolean).length;
}
