// The XP bonus of a skill on the account as it stands.
import { PLAN } from './readings.js';

/**
 * The XP bonus fraction of `skill` on the client copy `d`: the client's own sum (its tooltip's: tools, pets, capes,
 * perks, medallions, compasses, telescopes, Fortress milestones, beacons, the Collector, talents) plus what its sum
 * leaves out and the game's constants give (rule xp.slates): each owned slate's all-skills share, its Slay share
 * for Slay, and for a combat skill its combat share and each owned shard's. Capped as rule xp.bonusCap is read.
 */
export function xpBonus(d, G, skill, readings = PLAN) {
  const has = (set, id) => !!(d.unlocks && d.unlocks[set.bucket] && d.unlocks[set.bucket][id]);
  const combat = (G.COMBAT_TOOL_SKILLS || []).includes(skill);
  let bonus = d.getSkillXpBonus(skill);
  for (const set of G.SHARD_SETS) {
    if (has(set, set.slateId)) bonus += set.slate.allXP + (skill === 'slay' ? set.slate.slayXP : 0) + (combat ? set.slate.combatXP : 0);
    if (combat) bonus += set.shardIds.filter(id => has(set, id)).length * set.perShardCombatXP;
  }
  return readings['xp.bonusCap'] != null ? Math.min(bonus, readings['xp.bonusCap']) : bonus;
}
