// The steps an order search works on (search.js orderSearch), and an order to start it from.
//
// What an account could go for next is: the first weapon it can make (gear.js weaponGoal); the milestones it can
// win as it is now, by what they return (milestones.js byReturn: the hours each saves for an hour it takes); and,
// for a milestone that is the drop of a mob it does not beat yet, the levels that mob asks (strength.js), cut into
// steps of a few levels, with the milestone behind them.
// A choice, not a proof, and a first one: the milestones are valued each by itself against the account as it is;
// only the nearest mobs it does not beat are looked at; the weapon is the first one, the levels are those of the
// gear worn (or of that first weapon); a milestone behind a level of a skill (a higher tier's telescope), behind a
// dungeon or behind the Fortress is no step yet.
import { boundModel } from '../bound/model.js';
import { PLAN } from '../sim/readings.js';
import { planOf, planInput } from './plan.js';
import { milestones, byReturn } from './milestones.js';
import { wear } from '../sim/gear.js';
import { weaponGoal } from './gear.js';
import { strengthFor } from './strength.js';

/**
 * The steps for the account of `sim`, in an order to start a search from: { steps: [step, …] (order.js's: an entry
 * id, { skill, level }, { craft: item }), now: [{ id, saved, cost, ratio }] (the milestones it can win now, by
 * return), behind: [{ id, mob, damage, levels }] (the milestones behind a mob, and what the mob asks) }.
 * top: how many milestones that can be won now; mobs: how many of the nearest mobs it does not beat; stride: the
 * most levels of a skill in one step; only: the entry ids to choose among (all otherwise).
 */
export function stepsFor(game, data, sim, options = {}) {
  const { readings = PLAN } = options, d = sim.d;
  // the first weapon comes first, and what follows it is chosen and costed with that weapon worn
  const goal = weaponGoal(game, data, sim, null, { readings });
  if (!goal) return chosen(game, data, sim, options, []);
  const worn = d.equipmentLoadouts;
  try {
    d.equipmentLoadouts = structuredClone(worn);
    wear(d, game.G, () => 1, sim.loadout, goal.item, readings);
    return chosen(game, data, sim, options, [{ craft: goal.item }]);
  } finally { d.equipmentLoadouts = worn; }
}

function chosen(game, data, sim, { top = 6, mobs = 1, stride = 5, only = null, readings = PLAN }, steps) {
  const plan = planOf(game, data, sim, { readings, inputs: true, queue: false }), list = milestones(game, data, sim, plan, { only, readings });
  const skills = sim.account.skills, byId = new Map(sim.log.entries.map(e => [e.id, e]));
  // what can be won as the account is now: every need of the entry has a column that makes something toward it
  // in the model of the play it has reached (a first sieve; the cost of the entry alone says the rest)
  const model = boundModel(planInput(game, data, sim, { readings, now: true, inputs: true, queue: false }).input);
  const made = new Set(model.columns.flatMap(c => Object.keys(c.makes))), needOf = new Map(model.needs.map(n => [n.id, n]));
  const within = m => { const ids = model.entryNeeds.get(m.id) || []; return ids.length > 0 && ids.every(id => needOf.get(id).terms.some(([res, coef]) => coef > 0 && made.has(res))); };
  const now = byReturn(game, data, sim, list.filter(within).slice(0, 2 * top), { readings }).filter(m => m.cost < Infinity).slice(0, top);
  steps.push(...now.map(m => m.id));
  // behind a mob it does not beat: the drops of the nearest such mobs, the one that saves the most of each
  const mobOf = m => {
    const ways = byId.get(m.id).need.ways || [], from = ways.map(w => w.from && w.from.of === 'lootRoll' && w.from.encounter);
    return from.length && from.every(x => x && x === from[0]) && !plan.rates.mobs[from[0]] ? from[0] : null;
  };
  const drops = new Map();
  for (const m of list) { const mob = mobOf(m); if (mob && !drops.has(mob)) drops.set(mob, m); }
  const slayOf = mob => data.encounters.find(e => e.taskId === mob).slayRequired || 1;
  const behind = [];
  for (const mob of [...drops.keys()].sort((a, b) => slayOf(a) - slayOf(b)).slice(0, mobs)) {
    const need = strengthFor(game, data, sim, mob, { readings });
    if (!need) continue;
    // a climb of many levels in steps of `stride`, the skills in turn, so that its later kills are at better rates
    const climbs = need.steps.filter(s => s.skill !== 'slay').map(s => {
      const rungs = [];
      for (let l = skills[s.skill].level + stride; l < s.level; l += stride) rungs.push({ skill: s.skill, level: l });
      return [...rungs, s];
    });
    for (let i = 0; climbs.some(c => i < c.length); i++) for (const c of climbs) if (i < c.length) steps.push(c[i]);
    steps.push(...need.steps.filter(s => s.skill === 'slay'), drops.get(mob).id);
    behind.push({ id: drops.get(mob).id, mob, damage: need.damage, levels: need.levels });
  }
  // a level that an earlier mob's climb reaches already is no step twice
  const seen = new Set(), unique = steps.filter(s => { const key = JSON.stringify(s); if (seen.has(key)) return false; seen.add(key); return true; });
  return { steps: unique, now, behind };
}
