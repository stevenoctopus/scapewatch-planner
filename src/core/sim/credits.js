// Skill credits and what the levers cost (game.js Constants, read 7 Dec 2026):
//  - the shared pool ("Skill Credits" on the All Skills page) pays the skill levers, the Quests lever and the Luck
//    lever at totalCreditCostToPosition(p) = 25 (2^|p| − 1); it starts at STARTING_TOTAL_SKILL_CREDITS 200 and gains
//    TOTAL_CREDIT_PER_LEVEL_UP 1 per level gained. Steven's export (7 Dec) fits exactly: 575 spent + 3 unspent = 200 +
//    total level 378;
//  - each skill's own pool pays its activity weight and quantity levers and its node levers at
//    individualCreditCostToPosition(p) = 5 (2^|p| − 1) (a node lever is free up to the node's diary tier:
//    _paidNodeCost); it starts at STARTING_INDIVIDUAL_SKILL_CREDITS 10 and gains INDIVIDUAL_CREDIT_PER_TASK_COMPLETE 1
//    per task of that skill completed, and a Potion of Discovery's "+1 skill credit per task";
//  - moving a lever back refunds its cost in full (the lever tooltips: "Refund: n Skill Credits"), so credits are never
//    lost: a set of levers can be held whenever its cost is at most the credits the pool has earned so far.
// So the simulator keeps, per pool, the credits earned (spent + unspent): the shared pool's from the levels gained, each
// skill's from its tasks completed. A lever phase of the plan starts once its pools can pay for it (simulate.js).
import { leverCost, innerCost } from '../points.js';

export const SKILL_CREDITS = Object.freeze({
  STARTING_TOTAL: 200, STARTING_INDIVIDUAL: 10, PER_LEVEL_UP: 1, PER_TASK: 1,
});
export const SKILL_POOL_NOTE = 'unknown: whether slay tasks fill the Slay pool (mob levers) one credit each, and how diary tiers free node levers; read as one credit per slay task, node levers at full cost';

/** The shared pool's cost of a set of shared levers ({ skill | 'quests' | 'luck': p }). */
export function sharedCost(levers) {
  let c = 0;
  for (const k in levers || {}) c += leverCost(levers[k] || 0);
  return c;
}

/**
 * The shared credits the export has earned: what its shared levers cost plus the unspent credits (customState
 * weights.skills, totalSkillCredits), or null without them.
 */
export function sharedEarned(cs) {
  if (!cs || !cs.weights || !cs.weights.skills) return null;
  return sharedCost(cs.weights.skills) + (cs.totalSkillCredits || 0);
}

/** One skill's pool cost of its levers: activity weight and quantity, and nodes (at full cost: SKILL_POOL_NOTE). */
export function skillCost(weights, skill) {
  let c = 0;
  const a = (weights && weights.activities && weights.activities[skill]) || {};
  for (const id in a) c += innerCost((a[id] && a[id].weight) || 0) + innerCost((a[id] && a[id].quantity) || 0);
  const n = (weights && weights.nodes && weights.nodes[skill]) || {};
  for (const id in n) c += innerCost(n[id] || 0);
  return c;
}

/** Each skill's credits earned in the export: its levers' cost plus its unspent credits ({ skill: credits }). */
export function skillEarned(cs) {
  if (!cs || !cs.individualSkillCredits) return null;
  const out = {};
  const skills = new Set([...Object.keys(cs.individualSkillCredits), ...Object.keys((cs.weights && cs.weights.activities) || {})]);
  for (const s of skills) out[s] = skillCost(cs.weights, s) + (cs.individualSkillCredits[s] || 0);
  return out;
}
