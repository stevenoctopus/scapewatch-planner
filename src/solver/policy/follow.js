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
import { planOf, planner, hpAtHand, hpAsked, leverFocus } from './plan.js';
import { taskValue, startOf } from './value.js';
import { stepPlan, craftsOf } from './chain.js';
import { rerolling } from './reroll.js';
import { levered } from './levers.js';
import { leverCost, leverRange } from '../sim/levers.js';
import { PLAN } from '../sim/readings.js';

/**
 * steps: a chain's steps in order (chain.js: an entry id, { skill, level }, { craft }, { talent, tree }, and
 * { pool, got } for a pool's member as the chain had it). every: the step's plan is solved again after this many
 * tasks (and when the step or the gear changes). rest: the same for the plan of the rest. reroll: the seconds of
 * play a reroll has to gain for each credit it costs (reroll.js; none without it), or 'answer': a row is rerolled
 * where the rows hold nothing of the step's answer and the answer itself rerolls (it counts the credits at hand,
 * each at what the plan of the rest says a credit is worth later).
 * levers: whether the levers are set by the plan's prices (levers.js), or 'answer': set as the step's answer rolls
 * its rows (plan.js queueOf): the skill levers for the skill most of its rows are rolled for, each skill's weight
 * levers for the activity of the answer with the most tasks, the Slay pool's for its mob, and the lane the answer
 * rolls more rows on.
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
  // what a reroll credit is worth later: its price in the plan of the rest (hours a credit)
  const creditOf = sim => { const r = restOf(sim); return r && r.worth ? Math.max(0, r.worth({ makes: { 'credit:reroll': 1 } })) : 0; };
  const stepOf = planner(sim => {
    const s = playing(sim);
    if (!s) return null;
    try { return { ...stepPlan(game, data, sim, s, { readings, spent: false, credit: reroll === 'answer' ? creditOf(sim) : 0 }), step: s }; } catch (e) { if (e.fault) throw e; return null; } // not to be had as the account is: the rest's plan decides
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
  // What of the answer is the step's own: the columns it plays that make what the step asks, and what those use,
  // and so on down (the ore of the bars of the dagger). A task the answer plays only because its row was rolled
  // (a credit kept for later is worth more to it than the task's time) carries out nothing of the step: it is no
  // pick while a row holds something of the step. The queue's own things (rows, options, slots, credits) pass
  // nothing down: every task makes them.
  const QUEUE = /^(queue:|row|lane|slot:|credit:|room:)/, owns = new WeakMap();
  const ownOf = plan => {
    if (owns.has(plan.x)) return owns.get(plan.x);
    const want = new Set((plan.model.needs || []).flatMap(n => n.terms.map(([res]) => res))), own = new Set();
    for (let moved = true; moved;) {
      moved = false;
      for (const c of plan.model.columns) {
        if (own.has(c.id) || !((plan.x.get(c.id) || 0) > 1e-9) || !Object.entries(c.makes || {}).some(([res, n]) => n > 0 && want.has(res))) continue;
        own.add(c.id); moved = true;
        for (const [res, n] of Object.entries(c.uses || {})) if (n > 0 && !QUEUE.test(res)) want.add(res);
      }
    }
    owns.set(plan.x, own);
    return own;
  };
  // With nothing of the step in the rows, the task the answer plays to clear a row: of the options whose activity
  // or mob the answer plays at all, the one soonest done.
  const filler = (plan, sim) => {
    let out = null;
    const from = startOf(plan, sim), own = ownOf(plan);
    sim.queue.rows.forEach((row, i) => row.options.forEach((o, j) => {
      const ids = o.kind === 'slay' ? ['kill:' + o.taskId, 'luckykill:' + o.taskId] : ['do:' + o.activity, 'lucky:' + o.activity, 'scrap:' + o.activity];
      if (!ids.some(id => !own.has(id) && (plan.x.get(id) || 0) > 1e-9)) return;
      let v = null;
      try { v = taskValue(plan, sim, o, { from, readings }); } catch (e) { v = null; }
      if (v && (!out || v.seconds < out.seconds)) out = { row: i, option: j, seconds: v.seconds };
    }));
    return out;
  };
  const asked = plan => (o, v) => {
    const own = ownOf(plan), ids = (o.kind === 'slay' ? ['kill:' + o.taskId, 'luckykill:' + o.taskId] : ['do:' + o.activity, 'lucky:' + o.activity, 'scrap:' + o.activity]).filter(id => own.has(id));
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
  // The levers by a step's answer (`levers` 'answer'). The answer rolls its rows by lever settings (plan.js
  // queueOf: `row:<lane>:<skill>`, the skill levers set for the skill; `row:<lane>`, as they are) and plays tasks
  // of activities and mobs: the skill levers are set for the skill most of its rows are rolled for (left alone
  // where most are rolled as they are), each skill's weight levers for the activity of the answer with the most
  // tasks among those the account can be given, and the Slay pool's for the mob of the master with the most.
  // The levers that come down are moved first: their credits pay for the ones that go up.
  const own = { rerolls: 0, moves: 0 }, G = game.G;
  const setTo = (sim, lever, skill, at, to) => {
    const moves = [...to].filter(([id, n]) => n !== at.get(id)).map(([id, n]) => ({ id, n, cost: leverCost(G, lever, n) - leverCost(G, lever, at.get(id)) })).sort((a, b) => a.cost - b.cost);
    for (const m of moves) { try { sim.setLever(lever === 'skill' ? { lever, skill: m.id, to: m.n } : { lever, skill, id: m.id, to: m.n }); own.moves++; } catch (e) { /* the pool is short: the lever stays */ } }
  };
  const tune = (sim, plan) => {
    const q = sim.queue, roll = q.rollWeights(), pools = sim.skillCredits, level = skill => sim.account.skills[skill].level;
    const rows = new Map(), tasks = new Map();
    for (const [id, n] of plan.x) { const m = /^row:(?:skills|slay)(?::(.+))?$/.exec(id); if (m && n > 1e-9) rows.set(m[1] || '', (rows.get(m[1] || '') || 0) + n); }
    for (const c of plan.model.columns) { const n = plan.x.get(c.id) || 0, m = c.task && n > 1e-9 && /^(?:do|lucky|scrap|kill|luckykill):(.+)$/.exec(c.id); if (m) tasks.set(m[1], (tasks.get(m[1]) || 0) + n * c.task.per); }
    const most = list => list.reduce((a, b) => (!a || b[1] > a[1] ? b : a), null);
    const skill = most([...rows]);
    if (skill && skill[0] && roll.positions[skill[0]] !== undefined) {
      const at = new Map(roll.skills.map(([id]) => [id, roll.positions[id] || 0])), [lo, hi] = leverRange(G, 'skill');
      setTo(sim, 'skill', null, at, leverFocus({ positions: at, target: skill[0], budget: pools.shared, cost: n => leverCost(G, 'skill', n), weight: n => G.effectiveWeight(n), min: lo, max: hi }));
    }
    const [lo, hi] = leverRange(G, 'weight');
    const within = (pool, list, idOf, keyOf) => {
      const target = most(list.map(y => [y, tasks.get(keyOf(y)) || 0]).filter(([, n]) => n > 0));
      if (!target || list.length < 2) return;
      const at = new Map(list.map(y => [idOf(y), y.position]));
      setTo(sim, 'weight', pool, at, leverFocus({ positions: at, target: idOf(target[0]), budget: pools.own[pool] || 0, cost: n => leverCost(G, 'weight', n), weight: n => G.effectiveWeight(n * target[0].mult), min: lo, max: hi }));
    };
    for (const [s, acts] of roll.activities) within(s, acts.filter(a => a.level <= level(s)), a => a.key.slice(s.length + 1), a => a.key);
    within('slay', q.mobWeights(q.master).filter(m => m.level <= level('slay')), m => m.taskId, m => m.taskId);
  };
  const picks = {
    choose(sim) {
      const step = stepOf(sim), plan = step && step.model ? withHp(step, sim) : null, other = withHp(restOf(sim), sim);
      // the lane: fights while the step's answer has kills the account lives through, skills otherwise
      const r = (plan || other).rates, beaten = Object.values(r.mobs || {}), most = Math.max(0, ...beaten.map(m => m.taken));
      const kills = plan ? [...plan.x].some(([id, n]) => /^(lucky)?kill:/.test(id) && n > 1e-9) : true;
      const rolled = id => (plan && plan.x.get(id)) || 0, slayRows = levers !== 'answer' || !plan || rolled('lane:slay') > rolled('lane:skills');
      const lane = kills && slayRows && beaten.length && hpAsked(r.slaySize.max * most) <= r.hp + 1e-9 ? 'slay' : 'skills';
      if (sim.queue.lane !== lane) sim.queue.setLane(lane);
      // auto-eat for the slay task that starts: the setting its fight is planned at, as late as is safe (plan.js
      // fightOptions; the tool sets it before the fight. It was left at the game's 75% until 2026-12-11)
      const under = sim.task && sim.task.kind === 'slay' && r.mobs ? r.mobs[sim.task.taskId] : null;
      if (under && under.eat && sim.autoEat) sim.autoEat = { ...sim.autoEat, hpThreshold: under.eat.threshold, maxWaste: under.eat.maxWaste };
      if (plan && levers === 'answer') tune(sim, plan);
      const style = Object.values(r.fights || {}).map(f => f.skills).find(Boolean), x = (plan || other).x;
      if (style && x) { const paid = side => x.get('train:' + style[side]) || 0; if (paid('acc') > 0 || paid('str') > 0) sim.train = paid('acc') > paid('str') ? 'acc' : 'str'; }
      let pick = (plan && (best(plan, sim, asked(plan)) || filler(plan, sim))) || best(other, sim);
      if (pick) { sim.queue.pick(pick.row, pick.option); if (pick.row > 0) sim.queue.move(pick.row, 0); }
      // rerolls by the step's answer: the rows hold nothing of it and it rerolls: the top row's other options are
      // rolled again, on the lane the answer rerolls more on, as often as the answer does and the credits allow
      if (plan && reroll === 'answer' && sim.queue.rows.length) {
        const q = sim.queue, planned = { skills: 0, slay: 0 };
        for (const [id, n] of plan.x) if (id.startsWith('reroll:')) planned[id.startsWith('reroll:slay') ? 'slay' : 'skills'] += n;
        const on = planned.slay > planned.skills ? 'slay' : 'skills';
        for (let n = 0; n < Math.ceil(planned[on] - 1e-6) && !best(plan, sim, asked(plan)) && q.credits >= q.rerollCost(on); n++) {
          q.reroll(q.rows[0], on, q.master);
          own.rerolls++;
          pick = best(plan, sim, asked(plan));
          if (pick) { q.pick(pick.row, pick.option); if (pick.row > 0) q.move(pick.row, 0); }
        }
      }
    },
  };
  const rolls = reroll && reroll !== 'answer' ? rerolling(picks, { planOf: plans, price: reroll, readings }) : null;
  const tuned = levers && levers !== 'answer' ? levered(rolls || picks, { planOf: plans, readings }) : null;
  const policy = {
    runs: 0, given: 0, left, plans,
    get rerolls() { return (rolls ? rolls.rerolls : 0) + own.rerolls; },
    get moves() { return (tuned ? tuned.moves : 0) + own.moves; },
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
