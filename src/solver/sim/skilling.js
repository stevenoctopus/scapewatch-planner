// Skilling in the simulator: what one cooldown of an activity gives, on the game's own rates.
//
// skillingRates() asks the game's client code (rules/gameRules.js) for the action time, success chance and double
// gather of the account as it stands, and takes the activity's XP from the wiki (rule activity.xp) with the
// client's own bonus sum and rounding (its activity tooltip: round(XP x (1 + bonus))), plus the slates' share the
// client's sum leaves out (rule xp.slates).
//
// cooldown() plays one cooldown. The game's rules for it:
//   a normal action succeeds at the success chance; a failure pays the fail XP and nothing else (activity.failLoot);
//   a success gives one item, drawn from the activity's loot table by weight (activity.loot), and on a gathering
//   skill a second one at the double gather chance, which pays full XP and counts toward the task (double.loot);
//   a Lucky task never fails and resolves two actions per cooldown at twice the XP in all (lucky.effect); how far
//   that moves the task is lucky.progress.
// Open rules are read as readings.js says.

import { PLAN } from './readings.js';

/** The skills whose spare roll is a double gather (the client's own list); the others save materials instead. */
const GATHER = ['fish', 'mine', 'forage', 'invoke', 'farm', 'plunder', 'bard', 'vigor'];

/**
 * The rates of activity `act` ({ skill, level, xp }, world.js) on the client copy `d`:
 * { seconds, success, double, xp: { success, fail, lucky } }. xp.lucky is the XP of one Lucky cooldown's two actions
 * together, before double gathers.
 */
export function skillingRates(d, G, act, readings = PLAN) {
  const slates = G.SHARD_SETS.filter(s => d.unlocks && d.unlocks[s.bucket] && d.unlocks[s.bucket][s.slateId]);
  let bonus = d.getSkillXpBonus(act.skill) + slates.reduce((t, s) => t + s.slate.allXP, 0);
  if (readings['xp.bonusCap'] != null) bonus = Math.min(bonus, readings['xp.bonusCap']);
  const success = Math.round(act.xp * (1 + bonus));
  return {
    seconds: d.actionDurationFor(act.skill, act.level),
    success: d.successChanceFor(act.skill, act.level),
    double: GATHER.includes(act.skill) ? d.doubleGatherOrSaveFor(act.skill, act.level) : 0,
    xp: {
      success,
      fail: Math.round(G.activityFailXP(act.xp) * (1 + bonus)),
      lucky: readings['lucky.xpOrder'] === 'mult' ? G.LUCK_TASK_XP_MULT * success : Math.round(act.xp * (G.LUCK_TASK_XP_MULT + bonus)),
    },
  };
}

/** One row of the loot table by weight: its item id, null for a row of nothing, 'scroll_t<k>' for Bard's k-th scroll row. */
function drawRow(act, uniform) {
  const loot = act.loot;
  if (!loot || !loot.length) return act.id;
  let pick = loot.length - 1;
  if (loot.length > 1) {
    let at = uniform() * loot.reduce((t, r) => t + r.weight, 0);
    for (let i = 0; i < loot.length; i++) { at -= loot[i].weight; if (at < 0) { pick = i; break; } }
  }
  const id = loot[pick].itemId;
  return id === 'scroll_drop' ? 'scroll_t' + loot.slice(0, pick).filter(r => r.itemId === 'scroll_drop').length : id;
}

/**
 * One cooldown of `act` at `rates`. Returns { seconds, failed, rows, xp, progress }: rows holds one drawn loot row
 * per item made (see drawRow), progress is how far the task moved.
 */
export function cooldown(act, rates, { lucky = false, uniform, readings = PLAN } = {}) {
  const out = { seconds: rates.seconds, failed: false, rows: [], xp: 0, progress: 0 };
  if (!lucky && !(uniform() < rates.success)) return { ...out, failed: true, xp: rates.xp.fail };
  const actions = lucky ? 2 : 1, each = lucky ? rates.xp.lucky / 2 : rates.xp.success;
  for (let a = 0; a < actions; a++) {
    const items = 1 + (rates.double > 0 && uniform() < rates.double ? 1 : 0);
    for (let i = 0; i < items; i++) out.rows.push(drawRow(act, uniform));
    out.xp += items * each;
    out.progress += lucky ? items * readings['lucky.progress'] / 2 : items;
  }
  return out;
}
