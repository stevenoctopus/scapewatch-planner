// What a queue task is worth to an account, and how long it takes: the measure the policy picks by.
//
// The worth is in hours of a plan (plan.js planOf: the floor's programme at the account's own rates): what the
// task's actions and its end make, at the plan's row prices. The time is the walk to the task's node from where the
// account will be, the task's cooldowns and its bank trips. Both are ESTIMATES in expected amounts (the simulator
// plays the task exactly): no teleport or movement potion is counted, every item made takes a bag slot, a
// processing task without all its inputs runs the rest on scraps (and where the plan counts inputs, the inputs used
// up are taken off its worth), and a task's place in the plan is its column's
// (`do:<activity>`, or `lucky:<activity>` for a task that is Lucky already, whose slot is not paid again: picking
// another task of its row would lose it).
import { PLAN } from '../sim/readings.js';
import { hpAsked } from './plan.js';

const HOUR = 3600;
/** The share of lives an account has to win against a mob for its task to be taken: all (plan.js BEATEN, the same). */
const BEATEN = 1;
const columnsOf = new WeakMap(), nodesOf = new WeakMap();
const column = (plan, id) => (columnsOf.get(plan.model) || columnsOf.set(plan.model, new Map(plan.model.columns.map(c => [c.id, c]))).get(plan.model)).get(id);
const node = (d, id) => (nodesOf.get(d.nodesData) || nodesOf.set(d.nodesData, new Map(d.nodesData.map(n => [n.id, n]))).get(d.nodesData)).get(id);

/**
 * The value of queue task `task` ({ kind: 'skilling', activity, node, quantity (left), lucky }) to the account of
 * `sim` by `plan` (plan.js planOf), started from node `from`. Returns { hours (its worth), bonus (the part of it that
 * is toward milestones), seconds (walk + work + bank trips), walk, work, trips (their number), cooldowns, rate (worth
 * in hours per hour of its time) }, or null
 * for a slay task the account would not live through (slayValue).
 */
export function taskValue(plan, sim, task, { from = sim.place, readings = PLAN } = {}) {
  if (task.kind === 'slay') return slayValue(plan, sim, task, from);
  if (task.kind !== 'skilling') return null;
  // (an activity the plan can only play on scraps, a stall whose prices are not known: its scrap column, Lucky or not)
  const r = plan.rates.activity[task.activity], paid = column(plan, (task.lucky ? 'lucky:' : 'do:') + task.activity), col = paid || column(plan, 'scrap:' + task.activity);
  if (!r || !col) throw new Error('value: the plan has no activity ' + task.activity);
  // cooldowns to the task's end: a Lucky cooldown cannot fail and counts its two actions (lucky.progress); a double gather counts twice
  const step = !paid ? r.yield * (1 + r.double) : task.lucky ? 2 * (1 + r.double) : r.yield * (1 + r.double);
  const cooldowns = task.quantity / step, work = cooldowns * r.seconds;
  // the share of the actions that have an input of their own (the rest run on scraps: XP at 1 / scrapDivisor, nothing made)
  const whole = r.input ? Math.min(1, (sim.items.get(r.input) || 0) / task.quantity) : 1, onXp = whole + (1 - whole) / (r.scrapDivisor || 1);
  const makes = {};
  for (const [res, n] of Object.entries(col.makes)) {
    const byTask = col.task && col.task.makes[res] !== undefined ? col.task.per * col.task.makes[res] : 0;
    makes[res] = cooldowns * (n - byTask - walked(col, res)) * (res.startsWith('xp:') ? onXp : whole);
  }
  // the HP its actions give back is worth something only while HP is missing: what is given at full HP is lost
  // (Steven, 2026-12-11: "We can't overheal"). No more than the account is expected to be short of when the task starts
  if (makes.rest > 0) makes.rest = Math.min(makes.rest, hpMissing(plan, sim));
  // one whole task ends, whatever the plan counts a task's size as
  for (const [res, n] of Object.entries(col.task ? col.task.makes : {})) makes[res] = (makes[res] || 0) + n;
  // what the task makes toward the milestones (plan.bonus, milestones.js milestoneBonus), where the plan carries them
  // a plan that counts inputs (plan.js `inputs`: a column uses `item:` things): the inputs the whole actions use up
  // are things at hand with a price of their own
  const uses = {};
  for (const [res, n] of Object.entries(col.uses || {})) if (res.startsWith('item:')) uses[res] = cooldowns * n * whole;
  const d = sim.d, at = node(d, task.node), speed = plan.rates.walk.pixelsPerSecond;
  const walk = task.node === from ? 0 : d.getPathDistance(from, task.node) / speed;
  // the bag fills by the item gathered, or by the cooldown where an input is carried; it is banked each time it is full before the end
  const slots = r.input ? cooldowns : task.quantity;
  const trips = at && at.type !== 'bank' ? Math.max(0, Math.ceil(slots / plan.rates.bag - 1e-9) - 1) : 0;
  const seconds = walk + work + trips * 2 * ((at && at.nearestBankDistance) || 0) / speed;
  ownWalk(col, seconds - work, makes);
  const bonus = bonusOf(plan, makes), hours = plan.worth({ makes, uses }) + bonus;
  return { hours, bonus, seconds, walk, work, trips, cooldowns, rate: seconds > 0 ? hours / (seconds / HOUR) : Infinity };
}

/**
 * The HP the account of `sim` is expected to be short of full when its next task starts: what it is short of now;
 * after a slay task under way, no less than that task leaves missing by the plan (rates.mobs' `restTask`); after a
 * skilling task under way, less the HP its actions still give back (rates.rest an action, taken as all working).
 */
export function hpMissing(plan, sim) {
  if (!sim.vitals) return 0;
  const full = sim.d.getEffectiveMaxHP(), under = sim.task, r = plan.rates;
  let hp = sim.vitals.hp;
  if (under && under.kind === 'slay') {
    const m = r.mobs && r.mobs[under.taskId], left = m ? Math.max(0, ...[m, ...(m.ways || [])].map(w => w.restTask || 0)) : 0;
    hp = Math.min(hp, full - left);
  } else if (under && under.kind === 'skilling') hp = Math.min(full, hp + (under.quantity || 0) * (r.rest || 0));
  return Math.max(0, full - hp);
}

// A column of a plan that counts the walk to its tasks carries the mean walk of a unit (col.walk: { seconds, makes },
// bound/model.js): what that walk pays is no part of a cooldown, and a task pays by the seconds it is itself walked for.
const walked = (col, res) => (col.walk && col.walk.makes[res]) || 0;
const ownWalk = (col, seconds, makes) => {
  if (col.walk && col.walk.seconds > 0) for (const [res, n] of Object.entries(col.walk.makes)) makes[res] = (makes[res] || 0) + n * seconds / col.walk.seconds;
};

/**
 * What the plan carries toward the milestones (plan.bonus; no more of a thing than plan.caps still asks, where it
 * has a cap: milestones.js capsOf) and its goals (plan.goals) for `makes`, in hours.
 */
const bonusOf = (plan, makes) => {
  let bonus = 0;
  if (plan.bonus) for (const [res, n] of Object.entries(makes)) bonus += (plan.caps && plan.caps.has(res) ? Math.min(n, plan.caps.get(res)) : n) * (plan.bonus.get(res) || 0);
  // and toward a goal (gear.js goalBonus), up to what the goal still asks
  for (const g of plan.goals || []) bonus += g.perUnit * Math.min(makes[g.resource] || 0, g.upTo);
  return bonus;
};

/** The plan's resource for food `id`: the item itself where the plan counts what things take, else the food made. */
export const foodKey = (plan, id) => ((plan.model.resources || {})['item:' + id] ? 'item:' + id : 'food:' + id);

/**
 * A slay task ({ kind: 'slay', taskId, quantity (kills left), lucky }) by the account's own odds against its mob
 * (plan.rates.fights, plan.js currentRates): the walk to the mob, a fight a kill and the wait for the mob to come
 * back between kills; worth its kills and its end, less the food they eat at the plan's price (the HP lost, where the plan names no food). No value (null) for a
 * task the account would not live through: a mob it does not beat or cannot be sent to, or more HP lost over the
 * task, and a quarter more (plan.js hpAsked), than is at hand (its own and its food's: HP does not come back between
 * kills). A kill that counts twice or
 * not at all, the corrupted mob and its loot's bank trips are left out.
 */
function slayValue(plan, sim, task, from) {
  const odds = plan.rates.fights && plan.rates.fights[task.taskId], col = column(plan, (task.lucky ? 'luckykill:' : 'kill:') + task.taskId);
  if (!odds || !col || !(odds.killed >= BEATEN)) return null;
  const kills = task.quantity, lost = kills * odds.taken / odds.killed;
  if (hpAsked(lost) > plan.rates.hp + 1e-9) return null;
  const makes = {};
  for (const [res, n] of Object.entries(col.makes)) makes[res] = kills * (n - (col.task && col.task.makes[res] !== undefined ? col.task.per * col.task.makes[res] : 0) - walked(col, res));
  for (const [res, n] of Object.entries(col.task ? col.task.makes : {})) makes[res] = (makes[res] || 0) + n;
  const walk = odds.node && odds.node !== from ? sim.d.getPathDistance(from, odds.node) / plan.rates.walk.pixelsPerSecond : 0;
  ownWalk(col, walk, makes);
  // the food its kills eat, of the kind the plan feeds this fight (rates.mobs' `food`: the thing the plan makes for it)
  // (or, where the plan chooses among the ways the fight is fed: the meals of its kills, at what the plan pays for one)
  const meal = 'meal:' + task.taskId, fed = (plan.rates.mobs && plan.rates.mobs[task.taskId] && plan.rates.mobs[task.taskId].food) || null;
  const mealed = !!(plan.model.resources || {})[meal], uses = mealed ? { [meal]: kills } : fed ? {} : { hp: lost };
  if (!mealed) for (const [id, n] of Object.entries(fed || {})) uses[foodKey(plan, id)] = kills * n;
  const bonus = bonusOf(plan, makes), hours = plan.worth({ makes, uses }) + bonus;
  const work = kills * odds.seconds / odds.killed + Math.max(0, kills - 1) * plan.rates.slay.respawnSeconds, seconds = walk + work;
  return { hours, bonus, seconds, walk, work, trips: 0, cooldowns: kills, rate: seconds > 0 ? hours / (seconds / HOUR) : Infinity };
}

/** Where the next walk starts: the node of the task under way (its mob's for a slay task), or where the account stands. */
export function startOf(plan, sim) {
  const under = sim.task, fight = under && under.kind === 'slay' && plan.rates.fights && plan.rates.fights[under.taskId];
  return (under && under.node) || (fight && fight.node) || sim.place;
}

/** The task worth most per hour of all the rows: { row, option, rate } (indexes), or null when none has a value. */
export function bestOf(plan, sim, { from = startOf(plan, sim), readings = PLAN } = {}) {
  let best = null;
  sim.queue.rows.forEach((row, i) => row.options.forEach((o, j) => {
    const v = taskValue(plan, sim, o, { from, readings });
    if (v && (!best || v.rate > best.rate)) best = { row: i, option: j, rate: v.rate };
  }));
  return best;
}

/**
 * The policy that picks by worth: of every task in the rows, the one worth most per hour of its time goes to the
 * top, picked. `planOf(sim)` gives the plan of the account as it is (plan.js planner); the walk is counted from
 * where the task under way ends. No reroll, no lever, no tool, no lane change; a slay task the account would not
 * live through is done only when the top row has nothing else.
 */
export function byWorth(planOf, { readings = PLAN } = {}) {
  return {
    choose(sim) {
      const plan = planOf(sim), best = bestOf(plan, sim, { readings });
      if (!best) return;
      sim.queue.pick(best.row, best.option);
      if (best.row > 0) sim.queue.move(best.row, 0);
    },
  };
}
