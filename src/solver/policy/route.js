// The route policy: the parts of policy/ put together. At each choice the account's plan at its own rates (plan.js),
// the milestone values on it (milestones.js) and the first weapon as a goal (gear.js) give every task in the rows a
// worth per hour (value.js); the weapon is made and worn when it can be, the lane follows what the account can live
// through, and the task worth most is picked. Still without rerolls, levers, daily tools and the master's choice.
import { planOf, planner, hpAtHand } from './plan.js';
import { byWorth } from './value.js';
import { milestones, milestoneBonus } from './milestones.js';
import { weaponGoal, goalBonus, geared } from './gear.js';
import { PLAN } from '../sim/readings.js';

/**
 * The route policy for the real game. every: the plan is solved again after this many tasks (and when an activity
 * is newly reached or the gear worn changes); table: the milestone table is worked out again after this many tasks
 * (and when the gear changes); only: the milestone entry ids to look at (all otherwise). Returns the policy, with
 * `plans` (sim → its plan, carrying bonus, goal and goals) and `made` (weapons made).
 */
export function routePolicy(game, data, { every = 1, table = 25, only = null, readings = PLAN } = {}) {
  let list = null, at = -Infinity, worn = '';
  const done = sim => Object.values(sim.tasksDone).reduce((t, n) => t + n, 0);
  const gear = sim => JSON.stringify(sim.d.equipmentLoadouts && sim.d.equipmentLoadouts[sim.loadout] || {});
  const solve = sim => {
    const plan = planOf(game, data, sim, { readings });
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
  const kept = planner(solve, { every, stamp: gear });
  // the HP at hand is read anew at every look: a slay task just done has eaten into it, whenever the plan was solved
  // and less what a slay task under way is expected to cost, since the next task is chosen as this one starts
  const plans = sim => {
    const plan = kept(sim), under = sim.task, odds = under && under.kind === 'slay' && plan.rates.fights[under.taskId];
    plan.rates.hp = Math.max(0, hpAtHand(game, sim) - (odds ? under.quantity * odds.taken / Math.max(odds.killed, 0.05) : 0));
    return plan;
  };
  Object.defineProperty(plans, 'failed', { get: () => kept.failed });
  const policy = geared(byWorth(plans, { readings }), { goalOf: sim => plans(sim).goal, planOf: plans });
  policy.plans = plans;
  return policy;
}
