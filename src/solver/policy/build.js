// A chain built step by step. A whole route is a long chain of steps with the grind last (chain.js), and the order
// among the steps matters little beside having them before the grind: so the chain is grown one candidate at a
// time, each time by the one that brings the chain's own hours down the most for every hour it takes, as the
// account then is. The fall is measured, not read off: the hours of the candidate's steps and of the plan of the
// rest behind them (chain.js), against the plan of the rest as it stands. (What an entry saves against what it
// costs, milestones.js, is no measure to pick by: XP earned rung by rung is far cheaper than the plan of the rest
// takes it to be, so a level, which by that reading saves nothing, brings the chain down by hundreds of hours.)
//
// Candidates: every entry not owned that unlocks something and saves `worth` hours or more by milestones.js'
// reading (nearly every entry unlocks something, since the game's rates rise with the number of entries owned; the
// many that save only that mark are left to the rest), and for every skill the next rung of its level: the level
// that opens its next activity, every tenth level for a skill that has none.
//
// Gates (gatesOf). A quest's reward is behind the levels the quest asks, a mob's drop behind the strength to beat
// the mob (strength.js). A step's XP opens nothing inside the step (chain.js), so one step from level 1 to 80
// would be costed on the first activities alone: the levels are taken as rungs, a step each, and the entry comes
// after them. Such a candidate is measured and taken as a whole.
// Not gates yet: the level that opens an entry's activity, gear for a mob too strong for any level in what the
// account wears, a master, a dungeon, the Fortress: an entry behind one of those cannot be had and is passed over
// until the account has grown past it.
//
// Every candidate is measured once (about 2 s each: one plan of the rest). After that only the one about to be
// taken is measured again, and taken if it is still the best; every `refresh` steps all are measured anew.
import { planOf, currentRates } from './plan.js';
import { strengthFor } from './strength.js';
import { milestones } from './milestones.js';
import { chainPlan } from './chain.js';
import { PLAN } from '../sim/readings.js';

// the levels that open a skill's activities (every tenth level for a skill that has none): where its rungs are
const marks = (sim, skill) => {
  const opens = new Set([...sim.log.world.activities.values()].filter(a => a.skill === skill).map(a => a.level));
  return opens.size ? [...opens].sort((a, b) => a - b) : [10, 20, 30, 40, 50, 60, 70, 80, 90];
};
/** The rungs of `skill` from the account's level up to `level`: [{ skill, level }], the last one `level` itself. */
const rungs = (sim, skill, level) => {
  const now = sim.account.skills[skill].level;
  return level > now ? [...marks(sim, skill).filter(l => l > now && l < level), level].map(l => ({ skill, level: l })) : [];
};

/**
 * The steps that have to come before entry `id` for the account of `sim` as it is: the levels its quest asks, and
 * for a mob's drop the strength to beat the mob (strength.js: the levels of the least fight damage that does it,
 * and the Slay level the mob and its master ask), each skill's levels as rungs. [] where nothing stands before it
 * that this reads; a mob that no training within strength.js' reach beats gives no gate either (the entry cannot
 * be had then, and its cost says so).
 */
export function gatesOf(game, data, sim, id, { readings = PLAN } = {}) {
  const skills = sim.account.skills, asks = new Map(), entry = sim.log.entries.find(e => e.id === id);
  const ask = (skill, level) => { if (level > skills[skill].level && level > (asks.get(skill) || 0)) asks.set(skill, level); };
  let beaten = null;
  for (const w of entry.need.ways || []) {
    if (w.from.of === 'quest') {
      const quest = data.quests.find(q => q.id === w.from.quest);
      for (const [skill, level] of Object.entries((quest && quest.levelRequirements) || {})) ask(skill, level);
    } else if (w.from.of === 'lootRoll') {
      beaten = beaten || currentRates(game, data, sim, readings).mobs;
      if (beaten[w.from.encounter]) continue;
      const need = strengthFor(game, data, sim, w.from.encounter, { readings });
      for (const s of (need && need.steps) || []) ask(s.skill, s.level);
    }
  }
  return [...asks].flatMap(([skill, level]) => rungs(sim, skill, level));
}

/**
 * first: steps to begin with, as given. only: the entry ids to choose among (all otherwise). skills: the skills
 * whose rungs to choose among (all otherwise). worth: the hours an entry has to save, by milestones.js' reading, to
 * be a candidate. most: the most steps. least: the hours the chain has to fall for each hour a candidate takes (0:
 * any fall). refresh: after this many steps every candidate is measured anew.
 * Returns chain.js chainPlan's result for the chain built, each candidate taken with `gain` (the hours the chain
 * fell by) and `rate` (the gain for each hour of the candidate, its gate included) as they stood when it was taken,
 * each step of a gate with `gate`, the entry it is the gate of. A gate is taken whole, also past `most`.
 */
export function chainBuild(game, data, sim, { first = [], only = null, skills: asked = null, worth = 10, most = Infinity, least = 0, refresh = 25, readings = PLAN } = {}) {
  const notes = [], pending = [], skills = sim.account.skills;
  const gates = id => gatesOf(game, data, sim, id, { readings });
  // a rung the XP of the steps before it has already passed is left out when its turn comes
  const passed = step => typeof step !== 'string' && step.level !== undefined && step.level <= skills[step.skill].level;
  // the next rung of a skill above the account's level, or null at the top
  const rung = skill => rungs(sim, skill, game.G.MAX_LEVEL)[0] || null;
  let table = null, age = 0;
  const pick = (i, done) => {
    if (i < first.length) { notes.push({}); return first[i]; }
    while (pending.length) { const next = pending.shift(); if (!passed(next.step)) { notes.push(next.note); return next.step; } }
    if (i >= most) return null;
    const plan = planOf(game, data, sim, { readings, inputs: true });
    if (!table || ++age >= refresh) {
      age = 0; table = [];
      for (const m of milestones(game, data, sim, plan, { only, readings })) if (m.saved >= worth) table.push({ step: m.id });
    }
    // the rungs as the account stands: one for each skill, above its level (a rung passed gives way to the next)
    table = table.filter(c => typeof c.step === 'string' || !passed(c.step));
    for (const skill of asked || Object.keys(skills)) { const step = rung(skill); if (step && !table.some(c => c.step.skill === skill)) table.push({ step }); }
    // a candidate measured: the fall of the chain's hours with its steps taken next, and that fall for each hour of them
    const measure = c => {
      c.gates = typeof c.step === 'string' ? gates(c.step) : [];
      try {
        const left = [...c.gates, c.step], next = () => { while (left.length && passed(left[0])) left.shift(); return left.shift(); };
        const r = chainPlan(game, data, sim, next, { readings });
        c.gain = plan.hours - r.hours; c.hours = r.hours - r.rest;
        c.rate = c.hours > 0 ? c.gain / c.hours : c.gain > 0 ? Infinity : 0;
      } catch (e) { c.gain = 0; c.rate = -Infinity; } // not to be had as the account is
    };
    for (const c of table) { c.looked = c.rate === undefined; if (c.looked) measure(c); }
    for (;;) {
      // the best by what is known of each; measured afresh, it is taken if it is still the best
      table.sort((a, b) => b.rate - a.rate);
      const c = table[0];
      if (!c || !(c.gain > 0) || c.rate < least) return null;
      if (c.looked) {
        table.shift();
        // its gate first, a step each, then the candidate itself
        for (const step of c.gates) pending.push({ step, note: { gate: c.step } });
        pending.push({ step: c.step, note: { gain: c.gain, rate: c.rate } });
        const next = pending.shift(); // (the first rung of a gate is above the account's level, the entry is not owned)
        notes.push(next.note);
        return next.step;
      }
      measure(c);
      c.looked = true;
    }
  };
  const chain = chainPlan(game, data, sim, pick, { readings });
  chain.steps = chain.steps.map((s, i) => ({ ...s, ...notes[i] }));
  return chain;
}
