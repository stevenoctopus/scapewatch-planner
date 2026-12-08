// Food and HP (audit, 8 Dec 2026): what a fight costs in HP, what a bite of food gives back, and the rows that hold a
// split to the food it can eat. Until this module the plan counted food as stock and never ate it (rates.js
// PRODUCT_NOTE), so every fight was free.
//
// The game (client bundle build bb1d2538 and scapewatchatlas.com/systems/food-healing, combat-styles; read 8 Dec 2026):
//  - Max HP is LIFE_HP_MULT (2) × the effective Life level. HP comes back two ways only: PASSIVE_HP_REGEN 1 per
//    successful skilling action ("Each successful skilling action also restores 1 HP"), and food. Nothing in the
//    client or the Atlas refills HP between tasks, and the game's owner of this account confirms it (Steven, 8 Dec
//    2026: "health does not regen between slay tasks").
//  - Auto-eat (the Auto-eat column's own hints): "Eat below: When your HP is at or below this, auto-eat one food.
//    Above it, never eat." (hpThreshold, default FOOD_AUTO_EAT_HP_THRESHOLD 0.75, 5% to 100%) and "Acceptable heal
//    waste: When eating, pick the food that heals closest to full without wasting more than this share of its heal"
//    (maxWaste, default FOOD_AUTO_EAT_MAX_WASTE_FRACTION 0.25). Bites are FOOD_AUTO_EAT_COOLDOWN_MS 5 s apart. Food is
//    eaten from the bank (Atlas, observed).
//  - A bite heals floor((healHP + bonus) × mult) (ItemSlotRenderer; Atlas "rounded down"): bonus = min(
//    FOOD_HEAL_BONUS_MAX 20, 1 each for the Life pet, its shiny, the Life cape, its trim, the max cape, its trim, the
//    all-skills pet, its shiny, plus the talents' foodHeal) (_computeHealBonus); mult = 1 + SPICE_FOOD_HEAL_BONUS 0.2
//    per Chef's Spice owned (_computeFoodHealMult).
//  - Food Saver (the Alms Path's perk row: "levels +2%, items +5%, max 35%"): 2% per FOOD_SAVER_ALMS_TIERS level
//    reached (Alms 10, 35, 45, 55, 80) and 5% per Enchanted Sweet owned: the chance a bite does not use the food up.
//  - Plunder: a failed action deals plunderFailDamage(tier) = tier + 1; you eat during Plunder ('plunder_eat') and can
//    die there ("You died while plundering!").
//
// The model. Write M for max HP, θ for Eat below, w for the waste limit, e for a food's heal per bite.
//  - A bite of food e is taken when HP ≤ floor(θ M) and the waste e − (M − HP) is at most w e, that is when the HP
//    missing is at least trigger(e) = max(M − floor(θ M), ceil(e (1 − w))). It then gives gain(e) = min(e, trigger(e))
//    HP (the rest is wasted; taken at the trigger itself: HP falls a hit at a time, so the true gain is up to one hit
//    more, BITE_NOTE).
//  - A fight that deals D damage in a task and starts at full HP takes bites(D) = 0 when D < trigger, else
//    floor((D − trigger) / gain) + 1: the first bite at the trigger, the next each time `gain` more HP is gone. So it
//    eats gain × bites(D) HP of food and ends missing saving(D) = D − gain × bites(D) HP, which is in [trigger − gain,
//    trigger): what a full HP bar at the start saved against eating every point of damage.
//  - A fight that starts where the last one ended (no skilling in between) eats every point: D / gain bites in the long
//    run. So food per hour is damage per hour, less saving per fight task that starts at full HP. A task starts at full
//    HP when a skilling stretch before it gave back what was missing: `saving` HP, 1 per successful action.
//  - Damage in a task is taken at its mean, kills × damage per kill (MEAN_NOTE); the kills of a task are uniform over
//    its range (taskQueue.QUANTITY_NOTE).
//
// The rows (allocate.js aux.rows / aux.cols; simulate.js foodMat), per hour of the split:
//   food:heal    Σ_fights −damage/h · h_f  +  Σ_foods gain/(1 − saver) · eat_food  +  Σ_fights saving_f · refill_f ≥ 0
//   food:regen   Σ_skilling successes/h · h_s  −  Σ_fights saving_f · refill_f ≥ 0   (a refill is paid in regen)
//   food:tasks   Σ_skilling tasks/h · h_s  −  Σ_fights refill_f ≥ 0                    (one skilling task per refill)
//   food:cap:f   fight tasks/h · h_f − refill_f ≥ 0                                    (a task is refilled once)
// eat_food draws 1 unit of the food's pool; refill_f is the fight tasks of track f per hour that start at full HP.
// A Plunder tier whose failures cost more than its successes give back draws the difference in food:heal; one that
// gains gives the spare to food:regen (its own HP stays full, so nothing more is counted: PLUNDER_NOTE).
// Every row is a necessary condition of play, so the plan never needs less food than the rows say; the order of
// tasks that reaches it is the tool's (a skilling task between two fights). SIZE_NOTE names the one gap.
// The split uses food:heal and the eat columns only (foodRows without opts.refill; NO_SAVING_NOTE): every HP of
// damage is eaten. What that leaves out is the saving of the tasks that start above the eating point, under `trigger`
// HP per fight task, so the plan's food is never too little and at most that much too much.
import { R, unlockCount } from '../rules.js';

export const FOOD = Object.freeze({
  HP_PER_SUCCESS: 1, EAT_BELOW: 0.75, MAX_WASTE: 0.25, HEAL_BONUS_MAX: 20,
  SAVER_ALMS_LEVELS: Object.freeze([10, 35, 45, 55, 80]), SAVER_PER_LEVEL: 0.02, SAVER_MAX: 0.35,
});
// client: plunderFailDamage(e){return e+1}
export const plunderFailDamage = tier => tier + 1;
export const HEAL_ROW = 'food:heal', REGEN_ROW = 'food:regen', TASKS_ROW = 'food:tasks';
export const capRow = id => 'food:cap:' + id;
export const eatCol = pool => 'eat:' + pool;
export const refillCol = id => 'refill:' + id;
const um = x => 'unmodelled: ' + x;
export const BITE_NOTE = um('a bite is taken at exactly the HP its rule names (HP falls a hit at a time, so a bite comes up to one hit later and wastes up to that much less)');
export const MEAN_NOTE = um('the damage of a fight task is its kills × the mean damage per kill (the spread of hits is not counted; no bound)');
export const SIZE_NOTE = um('a refill needs its skilling task to give at least the HP missing (true while tasks are longer than the HP above Eat below)');
export const PLUNDER_NOTE = um('a Plunder tier that loses HP eats the whole difference (the full bar it may start on is not counted: it never needs less food than counted)');
export const EAT_BELOW_NOTE = um('Eat below and the waste limit are taken as set in the game (a lower Eat below eats less food and risks more; choosing it needs the chance of dying, not modelled)');
export const FARM_FOOD_NOTE = um('a fight given all the time on its own (a farm detour, a train) and dungeon runs eat no food');
export const NO_SAVING_NOTE = um('a fight task that starts above the HP it eats at eats that much less; the plan counts none of it (at most that many HP of food too much per fight task, never too little)');
// (the split's notes; SIZE_NOTE goes with opts.refill)
export const FOOD_NOTES = Object.freeze([BITE_NOTE, MEAN_NOTE, NO_SAVING_NOTE, EAT_BELOW_NOTE, FARM_FOOD_NOTE]);

const has = (o, k) => !!(o && o[k]);
const count = (o, k) => (o && o[k] >= 1 ? 1 : 0);
/** The flat heal bonus (_computeHealBonus): pets, capes and the talents' foodHeal, capped at 20. */
export function healBonus(p, talentFoodHeal = 0) {
  const pets = (p && p.pets) || {}, capes = (p && p.capes) || {};
  const n = count(pets.life, 'normal') + count(pets.life, 'shiny') + (has(capes.life, 'skillCape') ? 1 : 0) + (has(capes.life, 'trimmedCape') ? 1 : 0)
    + (capes.maxCape ? 1 : 0) + (capes.trimmedMaxCape ? 1 : 0) + count(pets.allSkills, 'normal') + count(pets.allSkills, 'shiny') + (talentFoodHeal || 0);
  return Math.min(n, FOOD.HEAL_BONUS_MAX);
}
/** HP one bite of a food with base healHP gives: floor((healHP + bonus) × (1 + 0.2 per Chef's Spice)). */
export function healPerBite(healHP, p, talentFoodHeal = 0) {
  return Math.floor((healHP + healBonus(p, talentFoodHeal)) * (1 + unlockCount(p, 'spices') * R.SPICE_FOOD_HEAL_BONUS) + 1e-9);
}
/** Food Saver: the chance a bite does not use the food up. */
export function foodSaver(p) {
  const alms = (p && p.skills && p.skills.alms && p.skills.alms.level) || 1;
  return Math.min(FOOD.SAVER_MAX, FOOD.SAVER_ALMS_LEVELS.filter(l => alms >= l).length * FOOD.SAVER_PER_LEVEL + unlockCount(p, 'sweets') * R.SWEET_SAVE);
}
/** The auto-eat settings in force: { below, waste } (the player's, else the game's defaults). */
export function eatSettings(p) {
  const s = (p && p.autoEatSettings) || {};
  return { below: typeof s.hpThreshold === 'number' ? s.hpThreshold : FOOD.EAT_BELOW, waste: typeof s.maxWaste === 'number' ? s.maxWaste : FOOD.MAX_WASTE };
}
/**
 * How a food of heal `e` is eaten at max HP `M` under { below, waste }: { trigger: the HP missing at which a bite is
 * taken, gain: the HP the bite gives }.
 */
export function biteRule(e, M, { below, waste }) {
  const trigger = Math.max(M - Math.floor(below * M + 1e-9), Math.ceil(e * (1 - waste) - 1e-9), 1);
  return { trigger, gain: Math.min(e, trigger) };
}
/** Bites a task dealing D damage takes from full HP. */
export const bites = (D, { trigger, gain }) => (D < trigger ? 0 : Math.floor((D - trigger) / gain + 1e-9) + 1);
/** What a full HP bar at the start saves a task dealing D damage, in HP of food: D − gain × bites(D). */
export const saving = (D, rule) => D - rule.gain * bites(D, rule);
/**
 * The mean saving of a fight task of track figures { dmgPerKill, min, max } (kills uniform over the whole numbers
 * min..max): Σ saving(k × dmgPerKill) / (max − min + 1).
 */
export function refillSaving(dmgPerKill, min, max, rule) {
  if (!(dmgPerKill > 0) || !(max >= min)) return 0;
  let s = 0;
  for (let k = min; k <= max; k++) s += saving(k * dmgPerKill, rule);
  return s / (max - min + 1);
}
/** A slay task's kill range from its mean size b (taskQueue.taskQuantity: [round(b / 2), round(3 b / 2)]). */
export const killRange = b => ({ min: Math.round(b / 2), max: Math.round(b * 1.5) });

/**
 * The food rows of a split. tracks: { id: track } (rates.js: a fight's src { kind: 'fight', dmgPerKill, killsPerHour,
 * slayTasksPerHour, taskSize, playerHP }, a skilling tier's src { kind: 'skill', successActionsPerHour, tasksPerHour,
 * failDamagePerHour? }); foods: [{ pool, heal (HP per bite) }] the pools that hold something to eat; p: the player
 * (auto-eat settings, Food Saver); maxHP: used when a fight does not carry its own.
 * Returns null when no track takes damage, else { rows, cols, pools: [the pools the eat columns draw on], maxHP }. A
 * refill's saving is the least over the foods (which one is being eaten when the task ends is the game's pick, so the
 * plan never counts more saving than any of them gives).
 * A probe track (src.probe) gets its coefficients and no refill column.
 * opts.refill: the refill columns and their rows (food:regen, food:tasks, food:cap:<id>). Off by default (NO_SAVING_NOTE):
 * the split then eats every HP of damage, at most one eating point of HP per fight task too much. With them the split
 * takes a little of every skilling task type to earn refills, and the task queue's cut loop needs hundreds of solves
 * (real account, third stage: 424 solves and 33 s against 7 and 2.5 s) for a credit of under 3% of the food.
 */
export function foodRows(tracks, foods, p, maxHP = 0, opts = null) {
  const refill = !!(opts && opts.refill);
  const set = eatSettings(p), saver = foodSaver(p);
  const heal = {}, regen = {}, tasks = {}, rows = {}, cols = {};
  let any = false, M = maxHP;
  for (const id in tracks) { const s = tracks[id] && tracks[id].known && tracks[id].src; if (s && s.kind === 'fight' && s.playerHP > 0) { M = s.playerHP; break; } }
  if (!(M > 0)) return null;
  const rules = foods.map(f => ({ ...f, rule: biteRule(f.heal, M, set) })).filter(f => f.heal > 0);
  const biteRules = rules.length ? rules.map(f => f.rule) : [biteRule(1, M, set)];
  for (const id of Object.keys(tracks).sort()) {
    const t = tracks[id], s = t && t.known && t.src;
    if (!s) continue;
    if (s.kind === 'fight' && s.dmgPerKill > 0 && s.killsPerHour > 0) {
      any = true;
      heal[id] = -s.dmgPerKill * s.killsPerHour;
      if (!refill || s.probe || !(s.slayTasksPerHour > 0)) continue;
      const r = killRange(s.taskSize || s.killsPerHour / s.slayTasksPerHour);
      const A = Math.min(...biteRules.map(b => refillSaving(s.dmgPerKill, r.min, r.max, b)));
      if (!(A > 0)) continue;
      cols[refillCol(id)] = {};
      rows[capRow(id)] = { tracks: { [id]: s.slayTasksPerHour }, cols: { [refillCol(id)]: -1 } };
      (heal.cols || (heal.cols = {}))[refillCol(id)] = A;
      (regen.cols || (regen.cols = {}))[refillCol(id)] = -A;
      (tasks.cols || (tasks.cols = {}))[refillCol(id)] = -1;
    } else if (s.kind === 'skill' && s.successActionsPerHour > 0) {
      const net = s.successActionsPerHour * FOOD.HP_PER_SUCCESS - (s.failDamagePerHour || 0);
      if (net < 0) { any = true; heal[id] = net; continue; }
      if (!refill) continue;
      regen[id] = net;
      if (s.tasksPerHour > 0) tasks[id] = s.tasksPerHour;
    }
  }
  if (!any) return null;
  const split = o => { const { cols: c, ...tr } = o; return { tracks: tr, cols: c || {} }; };
  const H = split(heal), G = split(regen), T = split(tasks);
  const pools = [];
  for (const f of rules) {
    cols[eatCol(f.pool)] = { uses: { [f.pool]: 1 } };
    H.cols[eatCol(f.pool)] = f.rule.gain / (1 - saver);
    pools.push(f.pool);
  }
  rows[HEAL_ROW] = H;
  if (Object.keys(G.cols).length) { rows[REGEN_ROW] = G; rows[TASKS_ROW] = T; }
  return { rows, cols, pools, maxHP: M };
}
