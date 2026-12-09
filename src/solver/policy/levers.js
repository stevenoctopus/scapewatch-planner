// The Slay pool's levers: each mob of the slay master has a weight lever (its share of the tasks rolled) and a size
// lever (the kills of its tasks), paid from the Slay skill's own credits and given back when a lever is lowered
// (sim/levers.js, rule lever.credits).
//
// The measure is an ESTIMATE on the task values of value.js: what a fresh slay task is worth an hour, each mob's
// task by its chance and every size of its range, a task without a value (one the account would not live through)
// counting nothing. The levers are moved one position at a time, each time the move that lifts the measure most
// for a credit (a move that gives credits back and lifts it comes first), until none lifts it or the credits are
// short: a climb by single steps, which can stop short of the best setting. Levers set earlier are moved back when
// that lifts the measure. The levers of the skilling activities, the skills and the nodes are not set here.
import { PLAN } from '../sim/readings.js';
import { taskValue, startOf } from './value.js';

/**
 * What a fresh slay task of `master` is worth an hour to the account of `sim` by `plan`: the mean of its tasks'
 * rates (value.js taskValue) by the queue's chances and sizes as the levers stand. `seen`: values already worked
 * out, by mob and size.
 */
export function slayRate(plan, sim, { from = startOf(plan, sim), readings = PLAN, master = sim.queue.master, seen = new Map() } = {}) {
  let rate = 0;
  for (const [taskId, p] of sim.queue.slayOdds(master)) {
    const { min, max } = sim.queue.sizeRange('mob:' + taskId);
    for (let n = min; n <= max; n++) {
      const key = taskId + '#' + n;
      if (!seen.has(key)) seen.set(key, taskValue(plan, sim, { kind: 'slay', taskId, master, quantity: n, lucky: false }, { from, readings }));
      const v = seen.get(key);
      if (v) rate += p / (max - min + 1) * v.rate;
    }
  }
  return rate;
}

/**
 * Set the Slay pool's levers for the account of `sim` by `plan` (see the head of this file). Returns the moves
 * made, in turn: [{ id (the mob's task id), lever ('weight' or 'quantity'), to, cost }].
 */
export function tuneSlay(plan, sim, { from = startOf(plan, sim), readings = PLAN, master = sim.queue.master, most = 200 } = {}) {
  const seen = new Map(), measure = () => slayRate(plan, sim, { from, readings, master, seen }), made = [];
  const at = (id, lever) => { const l = sim.levers.activities && sim.levers.activities.slay && sim.levers.activities.slay[id]; return (l && l[lever]) || 0; };
  for (let n = 0; n < most; n++) {
    const now = measure();
    let best = null;
    for (const taskId of sim.queue.slayOdds(master).keys()) for (const lever of ['weight', 'quantity']) for (const step of [1, -1]) {
      const was = at(taskId, lever);
      let move;
      try { move = sim.setLever({ lever, skill: 'slay', id: taskId, to: was + step }); } catch { continue; } // out of range, or the credits are short
      const gain = measure() - now;
      sim.setLever({ lever, skill: 'slay', id: taskId, to: was });
      if (!(gain > 1e-12 * Math.max(1, now))) continue;
      const per = move.cost > 0 ? gain / move.cost : Infinity;
      if (!best || per > best.per * (1 + 1e-9) || (per === Infinity && best.per === Infinity && gain > best.gain * (1 + 1e-9))) best = { id: taskId, lever, to: was + step, per, gain };
    }
    if (!best) break;
    const { cost } = sim.setLever({ lever: best.lever, skill: 'slay', id: best.id, to: best.to });
    made.push({ id: best.id, lever: best.lever, to: best.to, cost });
  }
  return made;
}

/**
 * `policy` with the Slay pool's levers: they are set by the plan of the account as it is (`planOf(sim)`) before
 * `policy` chooses. Returns the policy, with `moves` (lever moves made).
 */
export function levered(policy, { planOf, readings = PLAN }) {
  const out = { moves: 0, choose(sim) {
    out.moves += tuneSlay(planOf(sim), sim, { readings }).length;
    policy.choose(sim);
  } };
  return out;
}
