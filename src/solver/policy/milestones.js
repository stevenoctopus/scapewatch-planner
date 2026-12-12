// Milestone values: for each log entry the account does not own and whose ownership changes its rates (a tool, a
// pet, a cape, a lantern, a ledger, a satchel…), the hours of the account's plan (plan.js planOf) it would save if
// it were owned now. The order in which such entries are won is what a route turns on: an account's levels change
// its rates little, what it owns changes them many times over.
//
// An ESTIMATE for the policy to steer by, never a proof, and rough on purpose:
//   - first order: each entry by itself against the account as it is (two entries together save less than their sum);
//   - by the plan's own answer: the hours it spends on each skill's activities, scaled by how much faster the same
//     output comes; the skill's activity that holds most of its hours stands for the skill;
//   - skilling only: fights, raids and the Barter panel are not at the account's own rates in the plan yet, and a
//     change of the Lucky chance is not valued;
//   - walking is not in the plan: a walking speed gain is valued on the walking still to come if the share of the
//     time walked stays what it has been (half, before an hour is played); bag slots are named and not valued.
import { unlocks, withOwned } from '../entries/index.js';
import { walkSpeed, bagSlots } from '../sim/walk.js';
import { PLAN } from '../sim/readings.js';
import { activityRates, planOf } from './plan.js';

/** The hours `plan` spends on each skill's activities: Map(skill → { hours, lead (the activity key holding most of them) }); skills with none are left out. */
export function skillHours(plan) {
  const byKey = new Map(), out = new Map();
  for (const c of plan.model.columns) {
    const m = /^(?:do|lucky):(.+)$/.exec(c.id), h = m ? (plan.x.get(c.id) || 0) * c.hours : 0;
    if (h > 0) byKey.set(m[1], (byKey.get(m[1]) || 0) + h);
  }
  for (const [key, h] of byKey) {
    const skill = key.split('/')[0], s = out.get(skill) || out.set(skill, { hours: 0, lead: key, most: 0 }).get(skill);
    s.hours += h;
    if (h > s.most) { s.most = h; s.lead = key; }
  }
  for (const s of out.values()) delete s.most;
  return out;
}

/** The share of an activity's hours that rates `b` save over rates `a` ({ seconds, yield, double, xpBonus }): the same XP in less time. */
export function speedUp(a, b) {
  const out = r => (1 + r.xpBonus) * (1 + r.double) * r.yield;
  return 1 - (b.seconds / a.seconds) / (out(b) / out(a));
}

const trial = (game, sim, plan, hours, base, e, readings) => {
  const { G, modules } = game, d = sim.d, byKey = sim.log.world.activities;
  return withOwned(d, e, G.SHARD_SETS, () => {
    let skilling = 0;
    for (const s of hours.values()) skilling += s.hours * speedUp(plan.rates.activity[s.lead], activityRates(game, sim, byKey.get(s.lead), readings));
    return { skilling, walk: speedOf(d, G, modules) / base.walk, bag: bagSlots(d, G) - base.bag };
  });
};
const speedOf = (d, G, modules) => { const s = walkSpeed(d, G, modules); return s.base * (1 + s.bonus); };

/**
 * The hours of `plan` that one more entry in the log saves by being counted, whatever it is (the game's rates rise
 * with the number of entries owned): every entry not owned is worth this much, a milestone is worth it too.
 */
export function markValue(game, data, sim, plan, { readings = PLAN } = {}) {
  const d = sim.d, e = sim.log.entries.find(x => !sim.book.owned.has(x.id) && !unlocks(d, x));
  return e ? trial(game, sim, plan, skillHours(plan), { walk: speedOf(d, game.G, game.modules), bag: bagSlots(d, game.G) }, e, readings).skilling : 0;
}

/**
 * The milestones of the account of `sim` by its `plan`: every entry not owned that unlocks something (more than its
 * mark in the log), as [{ id, saved (hours of the plan, the mark's own value in it), skilling, walking (the two
 * parts of saved), walk (the walking speed's factor), bag (slots more) }], the most hours saved first. `only`: the
 * entry ids to look at (all the entries otherwise).
 */
export function milestones(game, data, sim, plan, { only = null, readings = PLAN } = {}) {
  const { G, modules } = game, d = sim.d, hours = skillHours(plan);
  const base = { walk: speedOf(d, G, modules), bag: bagSlots(d, G) };
  const walked = sim.clock >= 3600 ? sim.walked.seconds / sim.clock : 0.5, walking = plan.hours * walked / (1 - walked);
  const out = [];
  for (const e of sim.log.entries) {
    if ((only && !only.includes(e.id)) || sim.book.owned.has(e.id) || !unlocks(d, e)) continue;
    const m = trial(game, sim, plan, hours, base, e, readings);
    m.walking = walking * (1 - 1 / m.walk);
    out.push({ id: e.id, saved: m.skilling + m.walking, ...m });
  }
  return out.sort((a, b) => b.saved - a.saved);
}

/**
 * The milestones of `list` (milestones()) by what they return: each with `cost`, the hours it takes to get now at
 * the account's own rates (plan.js planOf for that entry alone: no walking, nothing the account has not reached;
 * Infinity where it cannot be had as the account is now), and `ratio`, the hours it saves for every hour it takes
 * (0 where it cannot be had); the highest ratio first. Both sides are estimates of today: the hours saved are a
 * share of a plan at today's rates, the cost falls as the account grows.
 */
export function byReturn(game, data, sim, list, { readings = PLAN } = {}) {
  const out = list.map(m => {
    let cost = Infinity;
    try { cost = planOf(game, data, sim, { readings, only: [m.id] }).hours; } catch (e) { if (e.fault) throw e; /* not as the account is now */ }
    return { ...m, cost, ratio: cost < Infinity && cost > 0 ? m.saved / cost : 0 };
  });
  return out.sort((a, b) => b.ratio - a.ratio);
}

/**
 * What a unit of each thing made is worth toward the milestones in `list` (milestones()), by the needs of `plan`'s
 * model: Map(resource → hours). A milestone won at a chance per unit: its hours saved times the chance. One reached
 * at a threshold: the unit's share of the threshold. One that asks for several things: the value split evenly over
 * them. A thing that is used up on the way (HP, the food that gives it, the food's raw) is worth what its best use
 * brings. It is the value of winning the milestone NOW and not at the end of the plan, an estimate like the list's.
 * The Map also carries what capsOf() reads: `wants` (how much of a thing its largest milestone is expected to ask:
 * the threshold, or one over the chance) and `links` (for a thing used up: what its best use makes and how much of
 * the thing a unit of that takes).
 */
export function milestoneBonus(plan, list) {
  const saved = new Map(list.map(m => [m.id, m.saved])), rows = new Map(), out = new Map(), lead = new Map();
  for (const n of plan.model.needs) if (saved.has(n.id)) (rows.get(n.id) || rows.set(n.id, []).get(n.id)).push(n);
  for (const [id, needs] of rows) for (const n of needs) for (const [res, coef] of n.terms) {
    if (!(coef > 0 && n.atLeast > 0)) continue;
    const share = saved.get(id) / needs.length * coef / n.atLeast;
    out.set(res, (out.get(res) || 0) + share);
    if (!lead.has(res) || share > lead.get(res).share) lead.set(res, { share, want: n.atLeast / coef });
  }
  out.wants = new Map([...lead].map(([res, l]) => [res, l.want]));
  out.links = new Map();
  // what is used up on the way: a unit of a thing a column uses is worth what the column brings toward the
  // milestones, by its best use (the HP a kill costs, then the food that gives the HP, then the food's raw)
  for (let round = 0; round < 4; round++) {
    let moved = false;
    for (const c of plan.model.columns || []) {
      let brings = 0, most = 0, from = null;
      for (const [res, n] of Object.entries(c.makes || {})) {
        const b = n * (out.get(res) || 0);
        brings += b;
        if (b > most) { most = b; from = res; }
      }
      if (!(brings > 0)) continue;
      for (const [res, n] of Object.entries(c.uses || {})) {
        if (!(n > 0) || NOT_PASSED.test(res)) continue;
        if (brings / n > (out.get(res) || 0) + 1e-12) { out.set(res, brings / n); out.links.set(res, { from, per: n / c.makes[from] }); moved = true; }
      }
    }
    if (!moved) break;
  }
  return out;
}

/**
 * How much more of each thing that is used up is worth making, by `bonus` (milestoneBonus()): Map(resource →
 * units). The milestone behind a thing is expected to ask so much of what the thing's best use makes (bonus.wants;
 * for a thing made of another that is used up: what is still asked of that one), which takes so much of the thing,
 * less what is at hand of it (`stock(resource)`). Beyond it more of the thing is worth nothing toward the milestones.
 */
export function capsOf(bonus, stock = () => 0) {
  const caps = new Map(), open = new Set();
  const asked = res => {
    if (!bonus.links.has(res)) return bonus.wants.has(res) ? bonus.wants.get(res) : Infinity;
    if (caps.has(res)) return caps.get(res);
    if (open.has(res)) return Infinity; // a ring of uses: no cap to be had this way
    open.add(res);
    const l = bonus.links.get(res), cap = Math.max(0, asked(l.from) * l.per - (stock(res) || 0));
    open.delete(res);
    caps.set(res, cap);
    return cap;
  };
  for (const res of bonus.links.keys()) asked(res);
  return caps;
}
/** Things used whose worth is not passed back this way: Lucky slots and credits come with play, not from work chosen for them. */
const NOT_PASSED = /^(slot|credit):|^rest$/; // (nor the HP skilling gives back: it comes with whatever is done)
