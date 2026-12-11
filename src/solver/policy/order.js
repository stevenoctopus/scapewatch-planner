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
//     behind it: what is not reached then is taken as on the day it is reached, as in the plan;
//   - an item to make and wear is a step too ({ craft: item }): the recipe is made in its phase, of things gathered
//     and processed (every processing action takes its input, or runs on scraps: plan.js planInput's `inputs`,
//     which every order is costed with), by the levels the account has when that phase starts; the phases after it fight with the item
//     worn on the loadout the account fights with. No other gear is taken off or chosen.
import { boundModel } from '../bound/model.js';
import { solveEconomy, worth } from '../bound/economy.js';
import { faulted } from '../lp/lp.js';
import { withOwned } from '../entries/index.js';
import { crafting } from '../sim/craft.js';
import { wear } from '../sim/gear.js';
import { PLAN } from '../sim/readings.js';
import { planInput } from './plan.js';
import { phased } from './phases.js';

/**
 * The hours of what is left to the account of `sim` when the steps of `order` come first, in that order.
 * order: [[step, …], …]: a step is a log entry's id (a milestone to win), { skill, level } (a level to reach) or
 * { craft: item id } (an item to make and wear).
 * Each group is done in a phase of its own, at the rates of the account with the groups before it behind it;
 * after the last group comes the rest of the log.
 * Returns { hours, phases: [{ hours, due: [step] }] (the last one: the rest), x: Map(column → amount; a column
 * of phase k before the last is `id@pk`), size: { rows, columns } of the programme solved, now: { hours, model
 * (the first phase's: its columns under their own ids), rates (the account's, plan.js currentRates), x (the answer's
 * amounts of the first phase), worth({ makes, uses }) (the hours of the whole order that so much, made or used now,
 * is worth), due (the XP resources of the levels the first group asks: what its phase has to pay) } }: the plan to pick the next task by. Throws when a group
 * cannot be had in its phase. cache: a Map of the caller's, to cost many orders for the same account (its phase
 * models are kept there; to be thrown away when the account changes). The account is left as it was.
 */
export function orderPlan(game, data, sim, order, { readings = PLAN, cache = null } = {}) {
  const d = sim.d, sets = game.G.SHARD_SETS, byId = new Map(sim.log.entries.map(e => [e.id, e])), skills = sim.account.skills, world = sim.log.world;
  const kind = step => (typeof step === 'string' ? 'entry' : step.craft !== undefined ? 'craft' : 'level');
  const name = step => ({ entry: () => step, craft: () => step.craft, level: () => step.skill + ' ' + step.level })[kind(step)]();
  for (const step of order.flat()) {
    if (kind(step) === 'level') {
      if (!skills[step.skill] || !(data.xpTable[step.level] >= 0)) throw new Error('order: no level ' + name(step));
      if (step.level <= skills[step.skill].level) throw new Error('order: ' + name(step) + ' is reached already');
    } else if (kind(step) === 'craft') {
      if (!world.recipes[step.craft]) throw new Error('order: no recipe makes ' + step.craft);
    } else {
      if (!byId.has(step)) throw new Error('order: no entry ' + step);
      if (sim.book.owned.has(step)) throw new Error('order: ' + step + ' is owned already');
    }
  }
  // what processing takes is counted in every order, whether or not it makes an item: orders are compared with one another
  const crafts = [...new Set(order.flat().filter(s => kind(s) === 'craft').map(s => s.craft))], inputs = true;
  // a step behind the account while `fn` runs: an entry owned, a level reached, an item worn (all put back afterwards)
  const behind = (step, fn) => {
    if (kind(step) === 'entry') return withOwned(d, byId.get(step), sets, fn);
    if (kind(step) === 'craft') {
      const worn = d.equipmentLoadouts;
      try { d.equipmentLoadouts = structuredClone(worn); wear(d, game.G, () => 1, sim.loadout, step.craft, readings); return fn(); } finally { d.equipmentLoadouts = worn; }
    }
    const s = skills[step.skill], was = { level: s.level, xp: s.xp };
    s.level = Math.max(s.level, step.level); s.xp = Math.max(s.xp, data.xpTable[step.level]);
    try { return fn(); } finally { s.level = was.level; s.xp = was.xp; }
  };
  // A model is the same whenever the same steps are behind the account, whatever their order (but for the items
  // worn, where the last one put on a slot stays): `cache`, the caller's for as long as the account does not change,
  // keeps them from one order to the next.
  const made = (key, build) => { if (!cache) return build(); if (!cache.has(key)) cache.set(key, build()); return cache.get(key); };
  const stateOf = steps => JSON.stringify([steps.filter(s => kind(s) !== 'craft').map(s => JSON.stringify(s)).sort(), steps.filter(s => kind(s) === 'craft').map(s => s.craft), crafts]);
  // what is left and what is at hand: the plan's own model for the account as it is
  // (the phase programme has no queue: its plans play any task at any time, plan.js `queue` false; the route as a
  // chain, chain.js, is what counts the queue)
  const modelOf = options => { const { rates, input } = planInput(game, data, sim, { readings, inputs, queue: false, ...options }); return { model: boundModel(input), rates }; };
  const whole = made('base|' + JSON.stringify(crafts), () => modelOf({ crafts })), base = whole.model;
  if (!order.length) {
    const r = solveEconomy(base);
    return { hours: r.hours, phases: [{ hours: r.hours, due: [] }], x: r.x, size: { rows: r.rows, columns: r.columns },
      now: { hours: r.hours, model: base, rates: whole.rates, x: r.x, worth: worth(base, r.rowPrices) } };
  }
  // the columns of each phase, built with the groups before it behind the account; an item is made by the levels
  // the account has when its phase starts
  const built = order.concat([[]]).map((group, k) => {
    const before = order.slice(0, k).flat(), rest = k === order.length;
    const phase = made((rest ? 'rest|' : 'now|') + stateOf(before), () => before.reduceRight((next, step) => () => behind(step, next), () => {
      const refused = {};
      for (const id of rest ? [] : crafts) { try { crafting(world, d, () => Infinity, id, { readings }); } catch (e) { refused[id] = e.message.replace(/^craft: /, ''); } }
      return { ...modelOf({ now: !rest, crafts: rest ? [] : crafts }), refused };
    })());
    for (const step of group) if (kind(step) === 'craft' && phase.refused[step.craft]) throw new Error('order: ' + phase.refused[step.craft] + ' when its phase starts');
    return phase;
  }), models = built.map(p => p.model);
  // a level's step is its XP, all of it by the end of its phase (the XP at hand counts: it is free in the model);
  // an item's step is one craft of its recipe
  const levelNeed = step => ({ id: 'level:' + step.skill + ':' + step.level, terms: [['xp:' + step.skill, 1]], atLeast: data.xpTable[step.level] });
  const craftNeed = step => ({ id: 'craft:' + step.craft, terms: [['crafted:' + step.craft, 1]], atLeast: 1 });
  const stepNeeds = [...new Map(order.flat().filter(s => kind(s) !== 'entry').map(s => (kind(s) === 'level' ? levelNeed(s) : craftNeed(s))).map(n => [n.id, n])).values()];
  // the things of every phase (a later phase has what the first has not reached); what is at hand is the account's as it is
  const resources = Object.assign({}, ...models.map(m => m.resources), base.resources);
  for (const step of order.flat()) if (kind(step) === 'level' && !resources['xp:' + step.skill]) throw new Error('order: nothing in the plan pays ' + step.skill + ' XP');
  const needs = [...base.needs, ...stepNeeds];
  const dueOf = step => (kind(step) === 'level' ? [levelNeed(step).id] : kind(step) === 'craft' ? [craftNeed(step).id] : base.entryNeeds.get(step) || []);
  const phases = models.map((m, k) => ({ columns: m.columns, due: k < order.length ? order[k].flatMap(dueOf) : [] }));
  const economy = phased({ resources, needs }, phases);
  let r;
  try { r = solveEconomy(economy); }
  catch (e) { throw faulted(new Error('order: ' + order.flat().map(name).join(', ') + ' cannot be had in that order as the account is now (' + e.message + ')'), e); }
  const out = phases.map((p, k) => ({ hours: 0, due: k < order.length ? order[k] : [] }));
  const columnOf = phases.map(p => new Map(p.columns.map(c => [c.id, c]))), last = phases.length - 1;
  // what each phase makes of each thing in the answer, and the answer's amounts of the first phase under their own names
  const makes = phases.map(() => new Map()), first = new Map();
  for (const [id, n] of r.x) {
    const m = /^(.*)@p(\d+)$/.exec(id), k = m ? Number(m[2]) : last, c = columnOf[k].get(m ? m[1] : id);
    out[k].hours += n * c.hours;
    for (const [res, v] of Object.entries(c.makes)) makes[k].set(res, (makes[k].get(res) || 0) + n * v);
    if (k === 0) first.set(c.id, n);
  }
  // The plan for now: the first phase's columns and the account's rates, with what a thing made or used NOW is
  // worth at the prices of the whole order. A thing made in the first phase is there in every phase after it, so
  // it is worth the price of each phase's own row of it; a row's price holds only while the row is short, so it is
  // paid for no more of the thing than the answer makes of it through that phase (what is made beyond the ten
  // bars the dagger waits for is worth what bars are worth later).
  const price = worth(economy, r.rowPrices), at = (res, k) => (k === last ? res : res + '@p' + k), kept = new Map();
  const rowOf = (res, k) => {
    const key = at(res, k);
    if (!kept.has(key)) kept.set(key, economy.resources[key] ? { made: price({ makes: { [key]: 1 } }), used: -price({ uses: { [key]: 1 } }) } : null);
    return kept.get(key);
  };
  const through = (res, k) => { let total = 0; for (let j = 0; j <= k; j++) total += makes[j].get(res) || 0; return total; };
  const worthNow = ({ makes: made = {}, uses = {} }) => {
    let hours = 0;
    for (const [res, n] of Object.entries(made)) {
      if (!resources[res]) throw new Error('order: resource ' + res + ' is not declared');
      for (let k = 0; k <= last; k++) { const row = rowOf(res, k); if (row && row.made) hours += row.made * (k === last ? n : Math.min(n, through(res, k))); }
    }
    for (const [res, n] of Object.entries(uses)) {
      if (!resources[res]) throw new Error('order: resource ' + res + ' is not declared');
      for (let k = 0; k <= last; k++) { const row = rowOf(res, k); if (row && row.used) hours -= row.used * n; }
    }
    return hours;
  };
  return { hours: r.hours, phases: out, x: r.x, size: { rows: r.rows, columns: r.columns },
    now: { hours: r.hours, model: models[0], rates: built[0].rates, x: first, worth: worthNow, due: order.length ? order[0].filter(s => kind(s) === 'level').map(s => 'xp:' + s.skill) : [] } };
}
