// A chain built by payback. A whole route is a long chain of steps with the grind last (chain.js), and the order
// among the steps matters little beside having them before the grind: so the chain is grown one step at a time,
// each time by the step that saves the most hours of the plan for every hour it takes, as the account then is.
//
// What a step saves is read off the plan of that state without solving again (milestones.js: the hours of each
// skill's activities times what the step speeds them up by, and the walking): a milestone by being owned, a level
// by being reached. What it costs is the step alone at that state (chain.js stepCost). Both are estimates of that
// day, and the ranking is a rule of thumb: the chain's own hours (chain.js) are what a chain is judged by.
//
// Candidates: every entry not owned that unlocks something (nearly every entry does: the game's rates rise with
// the number of entries owned). Levels are no candidates in themselves: by the plan a level saves nothing (what is
// not reached is costed as on the day it is reached), it only opens what is behind it.
//
// Gates. A quest's reward is behind the levels the quest asks. A step's XP opens nothing inside the step (chain.js),
// so one step from level 1 to 80 would be costed on the first activities alone: the levels are taken as rungs, a
// step each, at the levels that open the skill's activities (every tenth level for a skill that has none), and
// the reward comes after them. Such a candidate is costed and taken as a whole: what the reward saves against the
// hours of all its steps. That count is hard on it, since the XP of the rungs is needed in the end anyway.
// Not gates yet: the level that opens an entry's activity, the strength for a mob, a master, a dungeon, the
// Fortress: an entry behind one of those is passed over until the account has grown past it.
import { planOf } from './plan.js';
import { milestones } from './milestones.js';
import { chainPlan, stepCost } from './chain.js';
import { PLAN } from '../sim/readings.js';

/**
 * first: steps to begin with, as given. only: the entry ids to choose among (all otherwise). most: the most steps.
 * least: the hours a step has to save for each hour it takes. refresh: after this many steps every candidate's
 * saving is read anew and those that could not be had are tried again (in between, only the one about to be taken
 * is looked at afresh).
 * Returns chain.js chainPlan's result for the chain built, each picked entry with `saved` and `ratio` as they stood
 * when it was picked (the ratio against the hours of the entry and its gate together), each step of a gate with
 * `gate`, the entry it is the gate of. A gate is taken whole, also past `most`.
 */
export function chainBuild(game, data, sim, { first = [], only = null, most = Infinity, least = 1, refresh = 10, readings = PLAN } = {}) {
  const notes = [], pending = [], skills = sim.account.skills, byId = new Map(sim.log.entries.map(e => [e.id, e]));
  const opens = new Map();
  for (const a of sim.log.world.activities.values()) (opens.get(a.skill) || opens.set(a.skill, new Set()).get(a.skill)).add(a.level);
  // the rungs from the account's level up to `level`
  const rungs = (skill, level) => {
    const marks = opens.has(skill) ? [...opens.get(skill)].sort((a, b) => a - b) : Array.from({ length: Math.floor(level / 10) }, (_, i) => 10 * (i + 1));
    return [...marks.filter(l => l > skills[skill].level && l < level), level].map(l => ({ skill, level: l }));
  };
  // the steps that have to come before an entry: the levels its quests ask and the account has not got
  const gatesOf = id => {
    const out = [];
    for (const w of byId.get(id).need.ways || []) {
      if (w.from.of !== 'quest') continue;
      const quest = data.quests.find(q => q.id === w.from.quest);
      for (const [skill, level] of Object.entries((quest && quest.levelRequirements) || {})) if (level > skills[skill].level && !out.some(s => s.skill === skill && s.level >= level)) out.push(...rungs(skill, level));
    }
    return out;
  };
  // a rung the XP of the steps before it has already passed is left out when its turn comes
  const passed = step => typeof step !== 'string' && step.level !== undefined && step.level <= skills[step.skill].level;
  const ratio = c => (c.hours === undefined ? Infinity : c.hours < Infinity && c.hours > 0 && c.saved > 0 ? c.saved / c.hours : 0);
  let table = null, age = 0;
  const pick = (i, done) => {
    if (i < first.length) { notes.push({}); return first[i]; }
    while (pending.length) { const next = pending.shift(); if (!passed(next.step)) { notes.push(next.note); return next.step; } }
    if (i >= most) return null;
    const plan = planOf(game, data, sim, { readings, inputs: true });
    if (!table || ++age >= refresh) {
      // every candidate's saving anew; a cost known is kept until the candidate is looked at again, one that could not be had is tried again
      const known = new Map((table || []).filter(c => c.hours < Infinity).map(c => [c.step, c.hours]));
      age = 0; table = [];
      for (const m of milestones(game, data, sim, plan, { only, readings })) if (m.saved > 0) table.push({ step: m.id, saved: m.saved, hours: known.get(m.id) });
    }
    for (const c of table) c.looked = false;
    for (;;) {
      // the best by what is known of each; looked at afresh, it is taken if it is still the best
      table.sort((a, b) => ratio(b) - ratio(a));
      const c = table[0];
      if (!c || ratio(c) < least || !(ratio(c) > 0)) return null;
      if (c.looked) {
        table.shift();
        // its gate first, a step each, then the entry itself
        for (const step of c.gates) pending.push({ step, note: { gate: c.step } });
        pending.push({ step: c.step, note: { saved: c.saved, ratio: ratio(c) } });
        const next = pending.shift(); // (the first rung of a gate is above the account's level, the entry is not owned)
        notes.push(next.note);
        return next.step;
      }
      c.saved = (milestones(game, data, sim, plan, { only: [c.step], readings })[0] || {}).saved || 0;
      c.gates = gatesOf(c.step);
      try {
        const left = [...c.gates, c.step], next = () => { while (left.length && passed(left[0])) left.shift(); return left.shift(); };
        c.hours = c.gates.length ? chainPlan(game, data, sim, next, { readings, rest: false }).hours : stepCost(game, data, sim, c.step, { readings }).hours;
      } catch (e) { c.hours = Infinity; }
      c.looked = true;
    }
  };
  const chain = chainPlan(game, data, sim, pick, { readings });
  chain.steps = chain.steps.map((s, i) => ({ ...s, ...notes[i] }));
  return chain;
}
