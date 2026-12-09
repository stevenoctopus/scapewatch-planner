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
//   that moves the task is lucky.progress;
//   a processing action (Cook, Smith, Craft, Imbue, Brew) turns one input into one output. The input is used
//   whether the action succeeds or fails, unless the material save roll keeps it (process.failInput). With no
//   input left the action works on scraps: half the XP and nothing made (process.scraps). On a Lucky task the
//   second action needs an input of its own (lucky.lastInput).
// Open rules are read as readings.js says.

import { PLAN } from './readings.js';
import { xpBonus } from './xp.js';

/** The skills whose spare roll is a double gather (the client's own list); the others save materials instead. */
const GATHER = ['fish', 'mine', 'forage', 'invoke', 'farm', 'plunder', 'bard', 'vigor'];

/**
 * The rates of activity `act` ({ skill, level, xp }, world.js) on the client copy `d`:
 * { seconds, success, double, save, scrapDivisor, xp: { success, fail, lucky } }. xp.lucky is the XP of one Lucky
 * cooldown's two actions together, before double gathers. save is the material save chance of an activity that
 * uses an input.
 */
export function skillingRates(d, G, act, readings = PLAN) {
  const bonus = xpBonus(d, G, act.skill, readings);
  const success = act.xp * (1 + bonus); // not rounded: the server carries a gain's fraction (xp.rounding)
  return {
    seconds: d.actionDurationFor(act.skill, act.level),
    success: d.successChanceFor(act.skill, act.level),
    double: GATHER.includes(act.skill) ? d.doubleGatherOrSaveFor(act.skill, act.level) : 0,
    save: act.input ? d.doubleGatherOrSaveFor(act.skill, act.level) : 0,
    scrapDivisor: G.SCRAP_XP_DIVISOR,
    xp: {
      success,
      fail: G.activityFailXP(act.xp) * (1 + bonus),
      lucky: readings['lucky.xpOrder'] === 'mult' ? G.LUCK_TASK_XP_MULT * success : act.xp * (G.LUCK_TASK_XP_MULT + bonus),
    },
  };
}

/**
 * One row of the loot table by weight: its item id, null for a row of nothing, 'scroll_t<k>' for Bard's k-th scroll
 * row, 'gold_jackpot' for the lighter gold row of a table that has two (Plunder's jackpot).
 */
function drawRow(act, uniform) {
  const loot = act.loot;
  if (!loot || !loot.length) return act.id;
  let pick = loot.length - 1;
  if (loot.length > 1) {
    let at = uniform() * loot.reduce((t, r) => t + r.weight, 0);
    for (let i = 0; i < loot.length; i++) { at -= loot[i].weight; if (at < 0) { pick = i; break; } }
  }
  const id = loot[pick].itemId;
  if (id === 'gold' && loot.some(r => r.itemId === 'gold' && r.weight > loot[pick].weight)) return 'gold_jackpot';
  return id === 'scroll_drop' ? 'scroll_t' + loot.slice(0, pick).filter(r => r.itemId === 'scroll_drop').length : id;
}

/**
 * One cooldown of `act` at `rates`. Returns { seconds, failed, rows, xp, progress }: rows holds one drawn loot row
 * per item made (see drawRow), progress is how far the task moved. For an activity with an input, `stock` is how
 * many inputs are at hand, and the result also says how many were `used` and how many actions ran on `scrap`.
 */
export function cooldown(act, rates, { lucky = false, stock = 0, uniform, readings = PLAN } = {}) {
  if (act.input) return processing(act, rates, { lucky, stock, uniform, readings });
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

/** One cooldown of an activity that turns its input into its output. */
function processing(act, rates, { lucky, stock, uniform, readings }) {
  const out = { seconds: rates.seconds, failed: false, rows: [], xp: 0, progress: 0, used: 0, scrap: 0 };
  const kept = () => rates.save > 0 && uniform() < rates.save;
  if (!lucky) {
    const real = stock > 0, share = real ? 1 : 1 / rates.scrapDivisor;
    out.failed = !(uniform() < rates.success);
    out.xp = (out.failed ? rates.xp.fail : rates.xp.success) * share;
    if (!real) out.scrap = 1; else if (!kept()) out.used = 1;
    if (!out.failed) { out.progress = 1; if (real) out.rows.push(act.id); }
    return out;
  }
  // Lucky: two actions that cannot fail. On scraps both run; with inputs, the second runs only on an input of its own
  const actions = stock > 0 ? Math.min(2, stock) : 2;
  for (let a = 0; a < actions; a++) {
    const real = stock > 0;
    out.xp += rates.xp.lucky / 2 * (real ? 1 : 1 / rates.scrapDivisor);
    out.progress += readings['lucky.progress'] / 2;
    if (!real) out.scrap++; else { out.rows.push(act.id); if (!kept()) out.used++; }
  }
  return out;
}

/**
 * What one raw gathered in the overworld ends up as (the game's Constants; Atlas systems/god-chaos-raws): a raw with
 * a God version becomes it at 1 in GOD_RESOURCE_ONE_IN; failing that, one with a Chaos version becomes that at 1 in
 * CHAOS_RESOURCE_ONE_IN. A whale also rolls for the ribs, on their own. Returns { item, extra: [item ids] }.
 */
export function gatheredAs(G, raw, uniform) {
  let item = raw;
  const god = G.GOD_RESOURCE_CONVERSION[raw], chaos = G.CHAOS_RESOURCE_CONVERSION[raw];
  if (god && uniform() < 1 / G.GOD_RESOURCE_ONE_IN) item = god;
  else if (chaos && uniform() < 1 / G.CHAOS_RESOURCE_ONE_IN) item = chaos;
  const extra = raw === G.WHALE_RIBS_SOURCE_RAW && uniform() < 1 / G.WHALE_RIBS_ONE_IN ? [G.WHALE_RIBS_ID] : [];
  return { item, extra };
}
