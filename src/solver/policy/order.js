// The hours of an order of milestones for an account, on the real game: the phase programme (phases.js) with each
// phase at the account's own rates (plan.js) as they stand once the milestones before it are owned.
//
// An ESTIMATE for the search over orders to compare orders by, never a proof. Rough on purpose, beside what the
// plan and the phase programme leave rough:
//   - a phase before the last is played with what the account has as it is NOW (the activities reached, the mobs
//     beaten, the dungeons cleared) at the rates of what is owned by then: the levels gained on the way open
//     nothing before the last phase, so a milestone that asks for a level not reached yet cannot come first;
//   - the last phase is the plan of all the rest (plan.js planOf's own model) with every milestone of the order
//     owned: what is not reached then is taken as on the day it is reached, as in the plan.
import { boundModel } from '../bound/model.js';
import { solveEconomy } from '../bound/economy.js';
import { withOwned } from '../entries/index.js';
import { PLAN } from '../sim/readings.js';
import { planInput } from './plan.js';
import { phased } from './phases.js';

/**
 * The hours of what is left to the account of `sim` when the milestones of `order` are won first, in that order.
 * order: [[entry id, …], …]: each group is won in a phase of its own, at the rates of the account with the groups
 * before it owned; after the last group comes the rest of the log.
 * Returns { hours, phases: [{ hours, due: [entry id] }] (the last one: the rest), x: Map(column → amount; a column
 * of phase k before the last is `id@pk`) }. Throws when a group cannot be had in its phase as the account is now.
 * The account is left as it was.
 */
export function orderPlan(game, data, sim, order, { readings = PLAN } = {}) {
  const d = sim.d, sets = game.G.SHARD_SETS, byId = new Map(sim.log.entries.map(e => [e.id, e]));
  for (const id of order.flat()) {
    if (!byId.has(id)) throw new Error('order: no entry ' + id);
    if (sim.book.owned.has(id)) throw new Error('order: ' + id + ' is owned already');
  }
  // the model of each phase, built with the groups before it owned (the client copy is put back as it was)
  const models = [];
  const build = k => {
    const { input } = planInput(game, data, sim, { readings, now: k < order.length });
    models.push(boundModel(input));
    if (k < order.length) order[k].reduce((next, id) => () => withOwned(d, byId.get(id), sets, next), () => build(k + 1))();
  };
  build(0);
  const rest = models[models.length - 1];
  const phases = models.map((m, k) => ({ columns: m.columns, due: k < order.length ? order[k].flatMap(id => rest.entryNeeds.get(id) || []) : [] }));
  let r;
  try { r = solveEconomy(phased({ resources: rest.resources, needs: rest.needs }, phases)); }
  catch (e) { throw new Error('order: ' + order.flat().join(', ') + ' cannot be had in that order as the account is now (' + e.message + ')'); }
  const out = phases.map((p, k) => ({ hours: 0, due: k < order.length ? order[k] : [] }));
  const hoursOf = phases.map(p => new Map(p.columns.map(c => [c.id, c.hours])));
  for (const [id, n] of r.x) {
    const m = /^(.*)@p(\d+)$/.exec(id), k = m ? Number(m[2]) : phases.length - 1;
    out[k].hours += n * hoursOf[k].get(m ? m[1] : id);
  }
  return { hours: r.hours, phases: out, x: r.x };
}
