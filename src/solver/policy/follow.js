// A policy that plays a chain (chain.js, build.js) step by step: the route as a list of things to do, done.
//
// At each choice the first step the account does not have yet is the one being played. Its own plan (chain.js
// stepPlan: the least hours that win the step alone, as the account is) says what is worth doing now: a task in the
// rows is worth what it makes at that plan's prices, and the one worth most for its time is picked. Where no task
// in the rows is worth anything to the step, the pick is by the plan of all the rest (plan.js planOf): work that is
// owed anyway. What is done beside the queue is done here too: a talent point is spent the moment the game allows
// its node, an item of the chain is made and worn the moment its materials are held, gold is given to Alms and the
// Fortress is run where the step's plan asks for them.
//
// An ESTIMATE of good play, judged by the simulator. Rerolls (reroll.js) and levers (levers.js) go by the plan for
// now, on request. Not done yet: dungeon runs, potions, the master, the daily tools.
import { planOf, planner, hpAtHand, hpAsked } from './plan.js';
import { taskValue, startOf } from './value.js';
import { stepPlan, craftsOf } from './chain.js';
import { rerolling } from './reroll.js';
import { levered } from './levers.js';
import { PLAN } from '../sim/readings.js';

/**
 * steps: a chain's steps in order (chain.js: an entry id, { skill, level }, { craft }, { talent, tree }, and
 * { pool, got } for a pool's member as the chain had it). every: the step's plan is solved again after this many
 * tasks (and when the step or the gear changes). rest: the same for the plan of the rest. reroll: the seconds of
 * play a reroll has to gain for each credit it costs (reroll.js; none without it). levers: whether the levers are
 * set by the plan for now (levers.js).
 * Returns the policy ({ choose(sim) }) with `left(sim)` (the steps not had yet), `plans(sim)` (the plan tasks are
 * valued by now), `runs` (Fortress runs made), `given` (gold given to Alms), `rerolls` and `moves` (of levers).
 */
export function chainPolicy(game, data, steps, { every = 2, rest = 25, reroll = null, levers = false, readings = PLAN } = {}) {
  const R = game.modules && game.modules.RaidTreeEffects;
  const wearing = sim => Object.values((sim.d.equipmentLoadouts || {})[sim.loadout] || {});
  const held = (sim, s) => ((sim.d.raidTrees && sim.d.raidTrees[s.tree] && sim.d.raidTrees[s.tree].allocated) || []).includes(s.talent);
  const has = (sim, s) => (typeof s === 'string' ? sim.book.owned.has(s)
    : s.craft !== undefined ? craftsOf(s).every(item => wearing(sim).includes(item) || (sim.items.get(item) || 0) > 0)
      : s.talent !== undefined ? held(sim, s)
        : s.pool !== undefined ? !!s.got && sim.book.owned.has(s.got)
          : sim.account.skills[s.skill].level >= s.level);
  const left = sim => steps.filter(s => !has(sim, s));
  // the step being played: the first not had that takes play (a talent takes none: it waits for its point)
  const playing = sim => left(sim).find(s => s.talent === undefined) || null;
  const name = s => (s === null ? '' : JSON.stringify(s));
  const stepOf = planner(sim => {
    const s = playing(sim);
    if (!s) return null;
    try { return { ...stepPlan(game, data, sim, s, { readings }), step: s }; } catch (e) { return null; } // not to be had as the account is: the rest's plan decides
  }, { every, stamp: sim => name(playing(sim)) + JSON.stringify(wearing(sim)) });
  const restOf = planner(sim => planOf(game, data, sim, { readings, inputs: true }), { every: rest, stamp: sim => JSON.stringify(wearing(sim)) });
  // The pick by a plan's prices (the plan of the rest), and the pick by a step's answer. A step's plan asks for
  // little, so most rows of its programme hold nothing up and their prices are whatever the solver left there (a
  // shrimp came out worth as much as the ore of the dagger): a task is worth, to a step, the part of the step's
  // answer it carries out: its cooldowns, up to what the answer still has of its activity or mob (Lucky or not:
  // the answer leans on Lucky tasks the rows may not have), at the answer's own time for each.
  const best = (plan, sim, worthOf) => {
    let out = null;
    const from = startOf(plan, sim);
    sim.queue.rows.forEach((row, i) => row.options.forEach((o, j) => {
      let v = null;
      try { v = taskValue(plan, sim, o, { from, readings }); } catch (e) { v = null; } // a task the plan has no column for
      const rate = v && worthOf ? worthOf(o, v) / (v.seconds / 3600) : v ? v.rate : 0;
      if (v && rate > 1e-9 && (!out || rate > out.rate)) out = { row: i, option: j, rate };
    }));
    return out;
  };
  const asked = plan => (o, v) => {
    const ids = o.kind === 'slay' ? ['kill:' + o.taskId, 'luckykill:' + o.taskId] : ['do:' + o.activity, 'lucky:' + o.activity, 'scrap:' + o.activity];
    const wanted = ids.reduce((t, id) => t + (plan.x.get(id) || 0), 0), col = plan.model.columns.find(c => c.id === ids[0]) || plan.model.columns.find(c => ids.includes(c.id));
    return col && wanted > 1e-9 ? Math.min(v.cooldowns, wanted) * col.hours : 0;
  };
  const withHp = (plan, sim) => {
    const under = sim.task, odds = under && under.kind === 'slay' && plan.rates.fights && plan.rates.fights[under.taskId];
    plan.rates.hp = Math.max(0, hpAtHand(game, sim) - (odds ? under.quantity * odds.taken / Math.max(odds.killed, 0.05) : 0));
    return plan;
  };
  // the plan a task is valued by now: the step's, or the plan of the rest where the step has none to play
  const plans = sim => { const step = stepOf(sim); return withHp(step && step.model ? step : restOf(sim), sim); };
  const picks = {
    choose(sim) {
      const step = stepOf(sim), plan = step && step.model ? withHp(step, sim) : null, other = withHp(restOf(sim), sim);
      // the lane: fights while the step's answer has kills the account lives through, skills otherwise
      const r = (plan || other).rates, beaten = Object.values(r.mobs || {}), most = Math.max(0, ...beaten.map(m => m.taken));
      const kills = plan ? [...plan.x].some(([id, n]) => /^(lucky)?kill:/.test(id) && n > 1e-9) : true;
      const lane = kills && beaten.length && hpAsked(r.slaySize.max * most) <= r.hp + 1e-9 ? 'slay' : 'skills';
      if (sim.queue.lane !== lane) sim.queue.setLane(lane);
      const style = Object.values(r.fights || {}).map(f => f.skills).find(Boolean), x = (plan || other).x;
      if (style && x) { const paid = side => x.get('train:' + style[side]) || 0; if (paid('acc') > 0 || paid('str') > 0) sim.train = paid('acc') > paid('str') ? 'acc' : 'str'; }
      const pick = (plan && best(plan, sim, asked(plan))) || best(other, sim);
      if (!pick) return;
      sim.queue.pick(pick.row, pick.option);
      if (pick.row > 0) sim.queue.move(pick.row, 0);
    },
  };
  const rolls = reroll ? rerolling(picks, { planOf: plans, price: reroll, readings }) : null;
  const tuned = levers ? levered(rolls || picks, { planOf: plans, readings }) : null;
  const policy = {
    runs: 0, given: 0, left, plans,
    get rerolls() { return rolls ? rolls.rerolls : 0; },
    get moves() { return tuned ? tuned.moves : 0; },
    choose(sim) {
      // beside the queue: the talents whose points are there, and the chain's item once it can be made
      for (const s of left(sim)) {
        if (s.talent !== undefined && R && R.validateAllocate(s.tree, s.talent, (sim.d.raidTrees[s.tree] || {}).allocated || [], sim.account.skills[s.tree] ? sim.account.skills[s.tree].level : 1).ok) sim.talent(s.tree, s.talent);
      }
      for (let s = playing(sim); s && s.craft !== undefined; s = playing(sim)) {
        let made = 0; // (a set: each piece as soon as it can be made)
        for (const item of craftsOf(s)) if (!wearing(sim).includes(item) && !((sim.items.get(item) || 0) > 0)) { try { sim.craft(item); sim.equip(sim.loadout, item); made++; } catch (e) { /* its materials or levels are not there yet */ } }
        if (!made) break;
      }
      const step = stepOf(sim);
      if (step && step.x) {
        // gold to Alms and a Fortress run, where the step's answer has them
        const gold = (sim.items.get('gold') || 0) - 1;
        if (step.x.get('donate') > 0 && gold >= 1) { sim.donate(Math.floor(gold)); policy.given += Math.floor(gold); }
        const fort = step.rates.fortress;
        if (fort && [...step.x].some(([id, n]) => id.startsWith('run:') && n > 0.5 && step.model.columns.some(c => c.id === id && c.makes && c.makes['xp:fortify']))) { sim.fortress(fort.party); policy.runs++; }
      }
      (tuned || rolls || picks).choose(sim);
    },
  };
  return policy;
}
