// The Slay pool's levers: each mob of the slay master has a weight lever (its share of the tasks rolled) and a size
// lever (the kills of its tasks), paid from the Slay skill's own credits and given back when a lever is lowered
// (sim/levers.js, rule lever.credits).
//
// The measure is an ESTIMATE on the task values of value.js: what a fresh slay task is worth an hour, each mob's
// task by its chance and every size of its range, a task without a value (one the account would not live through)
// counting nothing. The levers are moved one position at a time, each time the move that lifts the measure most
// for a credit (a move that gives credits back and lifts it comes first), until none lifts it or the credits are
// short: a climb by single steps, which can stop short of the best setting. Levers set earlier are moved back when
// that lifts the measure.
//
// The skilling levers are set the same way (tuneSkills): each skill's lever (its share of the skilling tasks, paid
// from the shared pool) and each reached activity's weight and size levers (the skill's own pool), by what a fresh
// skilling task is worth an hour, each task at the middle of its size range and walked to from where the next walk
// starts. The levers of the nodes, of Quests and of Luck are not set here.
import { PLAN } from '../sim/readings.js';
import { taskValue, startOf } from './value.js';

/**
 * What a fresh slay task of `master` is worth an hour to the account of `sim` by `plan`: the mean of its tasks'
 * rates (value.js taskValue) by the queue's chances and sizes as the levers stand. `seen`: values already worked
 * out, by mob and size.
 */
export function slayRate(plan, sim, { from = startOf(plan, sim), readings = PLAN, master = sim.queue.master, seen = new Map() } = {}) {
  let rate = 0;
  for (const [taskId, p] of sim.queue.slayOdds(master)) {
    const { min, max } = sim.queue.sizeRange('mob:' + taskId);
    for (let n = min; n <= max; n++) {
      const key = taskId + '#' + n;
      if (!seen.has(key)) seen.set(key, taskValue(plan, sim, { kind: 'slay', taskId, master, quantity: n, lucky: false }, { from, readings }));
      const v = seen.get(key);
      if (v) rate += p / (max - min + 1) * v.rate;
    }
  }
  return rate;
}

/** Where a lever stands: { lever: 'skill', skill } or { lever: 'weight' | 'quantity', skill, id }. */
const positionOf = (sim, l) => {
  if (l.lever === 'skill') return (sim.levers.skills && sim.levers.skills[l.skill]) || 0;
  const of = sim.levers.activities && sim.levers.activities[l.skill] && sim.levers.activities[l.skill][l.id];
  return (of && of[l.lever]) || 0;
};

/**
 * The climb: of `levers()` ([{ lever, skill, id }]) moved one position up or down, the move that lifts `measure()`
 * most for a credit is made (one that gives credits back and lifts it comes first), until none lifts it or the
 * credits are short. Returns the moves made, in turn: [{ lever, skill, id, to, cost }].
 */
function climb(sim, levers, measure, most) {
  const made = [];
  for (let n = 0; n < most; n++) {
    const now = measure();
    let best = null;
    for (const l of levers()) for (const step of [1, -1]) {
      const was = positionOf(sim, l);
      let move;
      try { move = sim.setLever({ lever: l.lever, skill: l.skill, id: l.id, to: was + step }); } catch { continue; } // out of range, or the credits are short
      const gain = measure() - now;
      sim.setLever({ lever: l.lever, skill: l.skill, id: l.id, to: was });
      if (!(gain > 1e-12 * Math.max(1, now))) continue;
      const per = move.cost > 0 ? gain / move.cost : Infinity;
      if (!best || per > best.per * (1 + 1e-9) || (per === Infinity && best.per === Infinity && gain > best.gain * (1 + 1e-9))) best = { l, to: was + step, per, gain };
    }
    if (!best) break;
    const { cost } = sim.setLever({ lever: best.l.lever, skill: best.l.skill, id: best.l.id, to: best.to });
    made.push({ lever: best.l.lever, skill: best.l.skill, id: best.l.id, to: best.to, cost });
  }
  return made;
}

/**
 * Set the Slay pool's levers for the account of `sim` by `plan` (see the head of this file). Returns the moves
 * made, in turn: [{ lever ('weight' or 'quantity'), skill: 'slay', id (the mob's task id), to, cost }].
 */
export function tuneSlay(plan, sim, { from = startOf(plan, sim), readings = PLAN, master = sim.queue.master, most = 200 } = {}) {
  const seen = new Map(), levers = () => [...sim.queue.slayOdds(master).keys()].flatMap(id => [{ lever: 'weight', skill: 'slay', id }, { lever: 'quantity', skill: 'slay', id }]);
  return climb(sim, levers, () => slayRate(plan, sim, { from, readings, master, seen }), most);
}

/**
 * What a fresh skilling task is worth an hour to the account of `sim` by `plan`: the mean of the rates (value.js
 * taskValue) of the tasks the queue can roll, by its chances as the levers stand, each at the middle of its size
 * range. `seen`: values already worked out, by task and size.
 */
export function skillRate(plan, sim, { from = startOf(plan, sim), readings = PLAN, seen = new Map() } = {}) {
  let rate = 0;
  for (const [key, p] of sim.queue.skillingOdds()) {
    const cut = key.lastIndexOf('@'), activity = key.slice(0, cut), { min, max } = sim.queue.sizeRange(activity), quantity = (min + max) / 2, k = key + '#' + quantity;
    if (!seen.has(k)) seen.set(k, taskValue(plan, sim, { kind: 'skilling', activity, node: key.slice(cut + 1), quantity, lucky: false }, { from, readings }));
    const v = seen.get(k);
    if (v) rate += p * v.rate;
  }
  return rate;
}

/**
 * Set the skilling levers for the account of `sim` by `plan` (see the head of this file): the lever of each skill
 * the queue can roll and the weight and size levers of each activity it can roll. Returns the moves made, in turn:
 * [{ lever ('skill', 'weight' or 'quantity'), skill, id (the activity's, none for a skill's lever), to, cost }].
 */
export function tuneSkills(plan, sim, { from = startOf(plan, sim), readings = PLAN, most = 200 } = {}) {
  const seen = new Map();
  const levers = () => {
    const skills = new Set(), acts = new Set();
    for (const key of sim.queue.skillingOdds().keys()) { const a = key.slice(0, key.lastIndexOf('@')); acts.add(a); skills.add(a.slice(0, a.indexOf('/'))); }
    return [...[...skills].map(skill => ({ lever: 'skill', skill })),
      ...[...acts].flatMap(a => { const cut = a.indexOf('/'), skill = a.slice(0, cut), id = a.slice(cut + 1); return [{ lever: 'weight', skill, id }, { lever: 'quantity', skill, id }]; })];
  };
  return climb(sim, levers, () => skillRate(plan, sim, { from, readings, seen }), most);
}

/**
 * `policy` with levers: the Slay pool's and the skilling levers are set by the plan of the account as it is
 * (`planOf(sim)`) before `policy` chooses. Returns the policy, with `moves` (lever moves made).
 */
export function levered(policy, { planOf, readings = PLAN }) {
  const out = { moves: 0, choose(sim) {
    const plan = planOf(sim);
    out.moves += tuneSlay(plan, sim, { readings }).length + tuneSkills(plan, sim, { readings }).length;
    policy.choose(sim);
  } };
  return out;
}
