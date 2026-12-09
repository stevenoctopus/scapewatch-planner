// Potions in the simulator: the queues of the client copy (d.activePotions[queue], the first one in effect and the
// rest waiting behind it), so the game's own code (getPotionBoosts) reads what is drunk.
//
// The game's rules (Constants and the client's potion panel):
//   combat potions (queues melee, ranged, magic, defensive): + 2 x (tier + 1) effective levels to the style's two
//     skills, for combatPotionAttacks(tier) attacks (100, 50 or 25 by tier band);
//   spirit potions (queue spirit): SPIRIT_POTION_CHARGES charges; a charge fires when spirit drops below
//     SPIRIT_POTION_AUTO_THRESHOLD of the most and restores max(flat, floor(most x share)); higher tiers drain first;
//   movement potions (queue movement): a speed bonus for `duration` map units walked;
//   Potions of Discovery (queue discovery): + 1 to a finished task's rewards for `charges` tasks;
//   every potion lasts floor(base x Potion Efficiency), by the Alms level when it is drunk.
// Which attacks use a combat potion up and when exactly a spirit charge fires is the server's (rules potion.drain,
// spirit.potion): play.js says how the simulator reads them.

/** What potion `id` is: { queue, lasts (before Potion Efficiency), field (how the queue counts it), tier? }, or null. */
export function potionOf(G, id) {
  const combat = G.COMBAT_POTION_BOOSTS[id];
  if (combat) return { queue: combat.style, lasts: G.combatPotionAttacks(combat.tier), field: 'attacksRemaining' };
  const spirit = G.SPIRIT_POTION_LOOKUP[id];
  if (spirit) return { queue: 'spirit', lasts: G.SPIRIT_POTION_CHARGES[id], field: 'chargesRemaining', tier: spirit.tier };
  const move = G.MOVEMENT_POTION_LOOKUP[id];
  if (move) return { queue: 'movement', lasts: move.duration, field: 'yardsRemaining' };
  const discovery = G.DISCOVERY_POTION_LOOKUP[id];
  if (discovery) return { queue: 'discovery', lasts: discovery.charges, field: 'chargesRemaining', tier: discovery.tier };
  return null;
}

/** Drink one potion `id` at Potion Efficiency `efficiency` (1 with none): it joins its queue. Returns its entry. */
export function drink(d, G, id, efficiency) {
  const p = potionOf(G, id);
  if (!p) throw new Error('potions: ' + id + ' is no potion');
  const entry = { potionId: id, ...(p.tier !== undefined ? { tier: p.tier } : {}), [p.field]: Math.floor(p.lasts * efficiency + 1e-9) };
  const queue = (d.activePotions[p.queue] ||= []);
  // spirit potions: the higher tier drains first; every other queue in the order drunk
  const at = p.queue === 'spirit' ? queue.findIndex(q => q.tier < p.tier) : -1;
  if (at >= 0) queue.splice(at, 0, entry); else queue.push(entry);
  return entry;
}

/** Take `n` off the head of `queue`. Returns whether the head ran out (the next potion, if any, is now in effect). */
export function spend(d, queue, n = 1) {
  const q = d.activePotions[queue], head = q && q[0];
  if (!head) return false;
  const field = head.attacksRemaining !== undefined ? 'attacksRemaining' : head.yardsRemaining !== undefined ? 'yardsRemaining' : 'chargesRemaining';
  head[field] -= n;
  if (head[field] > 0) return false;
  q.shift();
  return true;
}

/** Fire one spirit charge when state.spirit is below the threshold of `maxSpirit`. Returns the spirit restored. */
export function spiritCharge(d, G, state, maxSpirit) {
  const head = d.activePotions.spirit && d.activePotions.spirit[0];
  if (!head || !(state.spirit < G.SPIRIT_POTION_AUTO_THRESHOLD * maxSpirit)) return 0;
  const p = G.SPIRIT_POTION_LOOKUP[head.potionId], before = state.spirit;
  state.spirit = Math.min(maxSpirit, state.spirit + G.spiritPotionRestore(p.restoreMultiplier, maxSpirit, p.restoreFlat));
  spend(d, 'spirit');
  return state.spirit - before;
}
