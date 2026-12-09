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
// the number of entries owned) and that can be had as the account then is. An entry behind a gate (a level that
// opens its activity, the strength for its mob, a quest, a dungeon) is passed over until the gate is behind the
// account: gates are not steps the builder adds yet. Levels are no candidates in themselves: by the plan a level
// saves nothing (what is not reached is costed as on the day it is reached), it only opens what is behind it.
import { planOf } from './plan.js';
import { milestones } from './milestones.js';
import { chainPlan, stepCost } from './chain.js';
import { PLAN } from '../sim/readings.js';

/**
 * first: steps to begin with, as given. only: the entry ids to choose among (all otherwise). most: the most steps.
 * least: the hours a step has to save for each hour it takes. refresh: after this many steps every candidate's
 * saving is read anew and those that could not be had are tried again (in between, only the one about to be taken
 * is looked at afresh).
 * Returns chain.js chainPlan's result for the chain built, each picked step with `saved` and `ratio` as they stood
 * when it was picked.
 */
export function chainBuild(game, data, sim, { first = [], only = null, most = Infinity, least = 1, refresh = 10, readings = PLAN } = {}) {
  const notes = [];
  const ratio = c => (c.hours === undefined ? Infinity : c.hours < Infinity && c.hours > 0 && c.saved > 0 ? c.saved / c.hours : 0);
  let table = null, age = 0;
  const pick = (i, done) => {
    if (i < first.length) { notes.push({}); return first[i]; }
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
      if (!c || ratio(c) < least) return null;
      if (c.looked) {
        table.shift();
        notes.push({ saved: c.saved, ratio: ratio(c) });
        return c.step;
      }
      c.saved = (milestones(game, data, sim, plan, { only: [c.step], readings })[0] || {}).saved || 0;
      try { c.hours = stepCost(game, data, sim, c.step, { readings }).hours; } catch (e) { c.hours = Infinity; }
      c.looked = true;
    }
  };
  const chain = chainPlan(game, data, sim, pick, { readings });
  chain.steps = chain.steps.map((s, i) => ({ ...s, ...notes[i] }));
  return chain;
}
