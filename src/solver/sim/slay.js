// Slay kills in the simulator: what surrounds the fight (fight.js). The game's rules for it:
//   the mob of a new task is already there; after a kill it is back COMBAT_BASE_RESPAWN_TIME later, twice that off
//   the slay task, less a second per Alms tier reached and per slate owned (slay.respawn);
//   a kill pays the mob's Spirit XP and, on its slay task, its Slay XP (spirit.killXp; off the task spirit.offTask);
//   on a Lucky slay task Slay XP and the trained skill's share of damage XP are doubled and mirrored into Luck
//   (slay.luckyLoot, combat.luckyShares, lucky.mirror);
//   a kill gives spirit back (Constants spiritRegenOnKill, more per Spirit Conduit owned at its Alms level);
//   a kill is one loot roll: one row of the common table by weight, and on the slay task every rare on its own at
//   1 in its number (mob.rares, mob.rareIndependent); an item that unlocks something, an amulet, a ring or a cape
//   drops once per mob; a Chaos master task doubles the loot rolls (slay.corruptionRolls);
//   a task kill may corrupt the mob (base chance, a point per Corruptor's Idol, the talents; doubled on a Chaos
//   master task; a point per slate): it comes back with its stats raised, and killing it again pays
//   reKillXp times the Slay and Spirit XP and reKillRolls loot rolls (slay.corruptionRolls, slay.corruptedStats);
//   the Reducer makes a kill count twice toward the task at its chance, the Extender makes it not count.
// Open rules are read as readings.js says: the corrupted mob comes after a respawn wait and its re-kill does not
// count toward the task (slay.corruptedReKill).

/** Seconds until the mob is back after a kill. */
/** The seconds the Alms tiers reached take off a respawn. */
export function almsRespawnCut(d, G) {
  const alms = d.skills.alms ? d.skills.alms.level : 1;
  return G.RESPAWN_REDUCTION_TIERS.filter(t => alms >= t.almsLevel).reduce((t, x) => t + x.reduction, 0);
}

export function respawnSeconds(d, G, onTask) {
  let cut = almsRespawnCut(d, G);
  for (const set of G.SHARD_SETS) if (d.unlocks && d.unlocks[set.bucket] && d.unlocks[set.bucket][set.slateId]) cut += set.slate.respawnReduction;
  return Math.max(0, G.COMBAT_BASE_RESPAWN_TIME * (onTask ? 1 : G.COMBAT_OFF_SLAY_RESPAWN_MULT) - cut);
}

/** The chance that a kill on its slay task corrupts the mob. */
export function corruptionChance(d, G, chaosTask, readings) {
  const idols = Object.values(d.unlocks && d.unlocks.corruptions || {}).filter(Boolean).length;
  const talents = d._getTalentEffects().corruptChancePct || 0;
  const slates = G.SHARD_SETS.filter(set => d.unlocks && d.unlocks[set.bucket] && d.unlocks[set.bucket][set.slateId]).reduce((t, set) => t + set.slate.corruptionChance, 0);
  const inside = readings['slay.corruptionSlates'] === 'inside';
  const base = G.SLAY_CORRUPTION_CHANCE + idols * G.CORRUPTORS_IDOL_CHANCE_PER + talents / 100 + (inside ? slates : 0);
  return base * (chaosTask ? G.CHAOS_CORRUPTION_MULT : 1) + (inside ? 0 : slates);
}

/** The spirit a kill gives back to an account whose most spirit is `max`. */
export function spiritRegen(d, G, max) {
  const alms = d.skills.alms ? d.skills.alms.level : 1, held = d.unlocks && d.unlocks.conduits || {};
  let pct = 0, least = 0;
  Object.keys(G.SPIRIT_CONDUIT_ALMS_REQUIREMENTS).forEach((id, i) => {
    if (held[id] && alms >= G.SPIRIT_CONDUIT_ALMS_REQUIREMENTS[id]) { pct += G.SPIRIT_CONDUIT_BONUSES[i]; least += G.SPIRIT_CONDUIT_MIN_BONUSES[i]; }
  });
  return G.spiritRegenOnKill(max, pct, least);
}

const ONCE_SLOTS = ['neck', 'ring', 'ring1', 'ring2', 'cape'];

/**
 * One loot roll of encounter `enc`: { items: [[itemId, quantity]], drops: Set of the rares' item ids that dropped }.
 * rares: whether the rares roll (on the slay task). once(itemId): true for a once-only rare the account already has.
 */
export function lootRoll(enc, items, { rares, once, uniform }) {
  const out = { items: [], drops: new Set() };
  const table = enc.lootTable || [];
  if (table.length) {
    let pick = table.length - 1;
    if (table.length > 1) {
      let at = uniform() * table.reduce((t, r) => t + r.weight, 0);
      for (let i = 0; i < table.length; i++) { at -= table[i].weight; if (at < 0) { pick = i; break; } }
    }
    const row = table[pick];
    if (row.itemId !== null) {
      const q = row.quantity;
      out.items.push([row.itemId, Array.isArray(q) ? q[0] + Math.floor(uniform() * (q[1] - q[0] + 1)) : q || 1]);
    }
  }
  if (rares) for (const r of enc.rareDrops || []) {
    const it = items[r.itemId];
    if (it && (it.unlockType || ONCE_SLOTS.includes(it.slot)) && once(r.itemId)) continue;
    if (uniform() < 1 / r.oneInChance) { out.items.push([r.itemId, r.quantity || 1]); out.drops.add(r.itemId); }
  }
  return out;
}
