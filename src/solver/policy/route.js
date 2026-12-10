// The route policy: the parts of policy/ put together. At each choice the account's plan at its own rates (plan.js),
// the milestone values on it (milestones.js) and the first weapon as a goal (gear.js) give every task in the rows a
// worth per hour (value.js); the weapon is made and worn when it can be, the lane follows what the account can live
// through, and the task worth most is picked; with a price for a credit, rows are rerolled while a credit gains
// more than it (reroll.js), and on request the Slay pool's levers are set (levers.js); the XP toggle of a fight is
// put on the skill the plan pays its damage to (train.js). Still without the other levers, the daily tools and the
// master's choice.
import { planOf, planner, hpAtHand } from './plan.js';
import { byWorth } from './value.js';
import { milestones, milestoneBonus, capsOf } from './milestones.js';
import { weaponGoal, goalBonus, geared } from './gear.js';
import { rerolling } from './reroll.js';
import { levered } from './levers.js';
import { trained } from './train.js';
import { orderPlan } from './order.js';
import { crafting } from '../sim/craft.js';
import { PLAN } from '../sim/readings.js';

/**
 * The route policy for the real game. every: the plan is solved again after this many tasks (and when an activity
 * is newly reached or the gear worn changes); table: the milestone table is worked out again after this many tasks
 * (and when the gear changes); only: the milestone entry ids to look at (all otherwise); reroll: the seconds of
 * play a reroll has to gain for each credit it costs (reroll.js; no rerolls without it); levers: whether
 * the Slay pool's levers are set (levers.js). order: [step, …] (order.js's steps) to follow: tasks are then valued
 * by the order's plan for now instead of the plan with milestone bonuses, each step left a phase of its own, and
 * the order's items are made and worn when they can be. Returns the policy, with `plans` (sim → its plan, carrying
 * bonus, goal and goals), `left` (sim → the steps of the order it does not have yet), `made` (weapons made),
 * `rerolls` (rerolls made) and `moves` (lever moves made).
 */
export function routePolicy(game, data, { every = 1, table = 25, only = null, reroll = null, levers = false, order = null, readings = PLAN } = {}) {
  let list = null, at = -Infinity, worn = '';
  const done = sim => Object.values(sim.tasksDone).reduce((t, n) => t + n, 0);
  const gear = sim => JSON.stringify(sim.d.equipmentLoadouts && sim.d.equipmentLoadouts[sim.loadout] || {});
  // following an order: the steps the account does not have yet (an entry owned, a level reached, an item held)
  const has = (sim, step) => (typeof step === 'string' ? sim.book.owned.has(step) : step.craft !== undefined ? (sim.items.get(step.craft) || 0) > 0 : sim.account.skills[step.skill].level >= step.level);
  const left = sim => (order || []).filter(step => !has(sim, step));
  // the order's plan for now (order.js): tasks are valued at the prices of the whole order, each step a phase of its
  // own; the goal is the first item of the order the account's levels allow, made the moment its materials are held
  const follow = sim => {
    const steps = left(sim), plan = orderPlan(game, data, sim, steps.map(step => [step]), { readings }).now;
    plan.bonus = null; plan.goals = []; plan.goal = null;
    for (const step of steps) {
      if (step.craft === undefined) continue;
      let recipe;
      try { recipe = crafting(sim.log.world, sim.d, () => Infinity, step.craft, { readings }); } catch (e) { continue; } // not at these levels yet
      plan.goal = { item: step.craft, uses: recipe.uses.map(u => ({ itemId: u.itemId, qty: u.qty })) };
      break;
    }
    return plan;
  };
  const solve = order ? follow : sim => {
    const plan = planOf(game, data, sim, { readings, queue: false }); // (as the order's phases: no queue in this plan yet)
    if (!list || done(sim) - at >= table || gear(sim) !== worn) { list = milestones(game, data, sim, plan, { only, readings }); at = done(sim); worn = gear(sim); }
    const open = list.filter(m => !sim.book.owned.has(m.id));
    plan.bonus = milestoneBonus(plan, open);
    plan.goal = weaponGoal(game, data, sim, plan.rates, { readings });
    plan.goals = [];
    if (plan.goal) {
      // the weapon is worth the milestones behind the mobs it beats: those won from their loot rolls
      const behind = new Set(plan.goal.beats.map(t => 'lootRoll:' + t)), ids = new Set();
      for (const n of plan.model.needs) if (n.terms.some(([res]) => behind.has(res))) ids.add(n.id);
      const value = open.reduce((t, m) => t + (ids.has(m.id) ? m.saved : 0), 0);
      plan.goals = goalBonus(plan.goal, value, { activities: sim.log.world.activities, held: id => sim.items.get(id) || 0 });
    }
    return plan;
  };
  // a plan that counts what is held (an order's) is stale when what is held of a processing input has changed
  const inputs = sim => (order ? JSON.stringify([...sim.log.world.activities.values()].filter(a => a.input).map(a => sim.items.get(a.input) || 0)) + left(sim).length : '');
  const kept = planner(solve, { every, stamp: sim => gear(sim) + inputs(sim) });
  // the HP at hand is read anew at every look: a slay task just done has eaten into it, whenever the plan was solved
  // and less what a slay task under way is expected to cost, since the next task is chosen as this one starts
  const plans = sim => {
    const plan = kept(sim), under = sim.task, odds = under && under.kind === 'slay' && plan.rates.fights[under.taskId];
    plan.rates.hp = Math.max(0, hpAtHand(game, sim) - (odds ? under.quantity * odds.taken / Math.max(odds.killed, 0.05) : 0));
    // what is used up on the way to a milestone is worth making only up to what is still asked: less the HP and the raws at hand
    plan.caps = plan.bonus ? capsOf(plan.bonus, res => (res === 'hp' ? plan.rates.hp : res.startsWith('gathered:') ? sim.items.get(res.slice(9)) || 0 : /^(food|item):/.test(res) ? sim.items.get(res.slice(5)) || 0 : 0)) : null;
    return plan;
  };
  Object.defineProperty(plans, 'failed', { get: () => kept.failed });
  const picks = byWorth(plans, { readings }), rolls = reroll ? rerolling(picks, { planOf: plans, price: reroll, readings }) : null;
  const tuned = levers ? levered(rolls || picks, { planOf: plans, readings }) : null;
  // the XP toggle is put where the plan pays its damage (train.js) before the task is chosen
  const policy = geared(trained(tuned || rolls || picks, { planOf: plans }), { goalOf: sim => plans(sim).goal, planOf: plans });
  policy.plans = plans;
  policy.left = left;
  Object.defineProperty(policy, 'rerolls', { get: () => (rolls ? rolls.rerolls : 0) });
  Object.defineProperty(policy, 'moves', { get: () => (tuned ? tuned.moves : 0) });
  return policy;
}
