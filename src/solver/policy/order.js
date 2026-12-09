// The hours of an order of milestones for an account, on the real game: the phase programme (phases.js) with each
// phase at the account's own rates (plan.js) as they stand once the milestones before it are owned.
//
// An ESTIMATE for the search over orders to compare orders by, never a proof. Rough on purpose, beside what the
// plan and the phase programme leave rough:
//   - a phase before the last is played with what the account has when the phase starts (the activities reached,
//     the mobs beaten, the dungeons cleared) at the rates of what is owned by then. The levels gained inside a
//     phase open nothing in it; a level is a step of the order like a milestone ({ skill, level }): its XP is due
//     in its phase, and the phases after it have what that level opens. So a milestone behind a level cannot come
//     before that level's step;
//   - the last phase is the plan of all the rest (plan.js planOf's own model) with every step of the order
//     behind it: what is not reached then is taken as on the day it is reached, as in the plan.
import { boundModel } from '../bound/model.js';
import { solveEconomy } from '../bound/economy.js';
import { withOwned } from '../entries/index.js';
import { PLAN } from '../sim/readings.js';
import { planInput } from './plan.js';
import { phased } from './phases.js';

/**
 * The hours of what is left to the account of `sim` when the steps of `order` come first, in that order.
 * order: [[step, …], …]: a step is a log entry's id (a milestone to win) or { skill, level } (a level to reach).
 * Each group is done in a phase of its own, at the rates of the account with the groups before it behind it;
 * after the last group comes the rest of the log.
 * Returns { hours, phases: [{ hours, due: [step] }] (the last one: the rest), x: Map(column → amount; a column
 * of phase k before the last is `id@pk`) }. Throws when a group cannot be had in its phase.
 * The account is left as it was.
 */
export function orderPlan(game, data, sim, order, { readings = PLAN } = {}) {
  const d = sim.d, sets = game.G.SHARD_SETS, byId = new Map(sim.log.entries.map(e => [e.id, e])), skills = sim.account.skills;
  const isLevel = step => typeof step !== 'string', name = step => (isLevel(step) ? step.skill + ' ' + step.level : step);
  for (const step of order.flat()) {
    if (isLevel(step)) {
      if (!skills[step.skill] || !(data.xpTable[step.level] >= 0)) throw new Error('order: no level ' + name(step));
      if (step.level <= skills[step.skill].level) throw new Error('order: ' + name(step) + ' is reached already');
    } else {
      if (!byId.has(step)) throw new Error('order: no entry ' + step);
      if (sim.book.owned.has(step)) throw new Error('order: ' + step + ' is owned already');
    }
  }
  // a step behind the account while `fn` runs: an entry owned, a level reached (all put back afterwards)
  const behind = (step, fn) => {
    if (!isLevel(step)) return withOwned(d, byId.get(step), sets, fn);
    const s = skills[step.skill], was = { level: s.level, xp: s.xp };
    s.level = Math.max(s.level, step.level); s.xp = Math.max(s.xp, data.xpTable[step.level]);
    try { return fn(); } finally { s.level = was.level; s.xp = was.xp; }
  };
  // what is left and what is at hand: the plan's own model for the account as it is
  const base = boundModel(planInput(game, data, sim, { readings }).input);
  if (!order.length) { const r = solveEconomy(base); return { hours: r.hours, phases: [{ hours: r.hours, due: [] }], x: r.x }; }
  // the columns of each phase, built with the groups before it behind the account
  const models = [];
  const build = k => {
    models.push(boundModel(planInput(game, data, sim, { readings, now: k < order.length }).input));
    if (k < order.length) order[k].reduce((next, step) => () => behind(step, next), () => build(k + 1))();
  };
  build(0);
  // a level's step is its XP, all of it by the end of its phase (the XP at hand counts: it is free in the model)
  const levelNeed = step => ({ id: 'level:' + step.skill + ':' + step.level, terms: [['xp:' + step.skill, 1]], atLeast: data.xpTable[step.level] });
  const levels = order.flat().filter(isLevel);
  for (const step of levels) if (!base.resources['xp:' + step.skill]) throw new Error('order: nothing in the plan pays ' + step.skill + ' XP');
  const needs = [...base.needs, ...levels.map(levelNeed)];
  const dueOf = step => (isLevel(step) ? [levelNeed(step).id] : base.entryNeeds.get(step) || []);
  const phases = models.map((m, k) => ({ columns: m.columns, due: k < order.length ? order[k].flatMap(dueOf) : [] }));
  let r;
  try { r = solveEconomy(phased({ resources: base.resources, needs }, phases)); }
  catch (e) { throw new Error('order: ' + order.flat().map(name).join(', ') + ' cannot be had in that order as the account is now (' + e.message + ')'); }
  const out = phases.map((p, k) => ({ hours: 0, due: k < order.length ? order[k] : [] }));
  const hoursOf = phases.map(p => new Map(p.columns.map(c => [c.id, c.hours])));
  for (const [id, n] of r.x) {
    const m = /^(.*)@p(\d+)$/.exec(id), k = m ? Number(m[2]) : phases.length - 1;
    out[k].hours += n * hoursOf[k].get(m ? m[1] : id);
  }
  return { hours: r.hours, phases: out, x: r.x };
}
