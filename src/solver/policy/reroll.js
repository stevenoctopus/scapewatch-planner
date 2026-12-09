// Rerolls: when the rows hold nothing good, a reroll trades credits for fresh options (queue.js reroll: the row's
// picked option stays, its others are rolled again in the lane's kind, 5 credits or 10 on the slay lane).
//
// What a reroll is expected to gain is an ESTIMATE on the task values of value.js: the queue's own chances of each
// task a fresh option can be (queue.js skillingOdds, slayOdds), each valued from where the next walk starts, and the
// best of the fresh options counted by the hours it is ahead of the best task the rows hold now, over its own time
// ((its rate - the rows' best rate) x its time). A fresh skilling task is valued at the middle of its size range and
// a slay task at every size of its range; that a fresh option can come up Lucky is left out. The gain is counted
// in seconds of play: the time the rows' best task would take to make as much (gain / its rate). The policy rerolls
// while a credit gains at least `price` seconds, which is the policy's to set: what a credit is worth later is not
// worked out here.
import { PLAN } from '../sim/readings.js';
import { taskValue, startOf, bestOf } from './value.js';

const HOUR = 3600;

/**
 * What one fresh option rolled on `lane` ('skills' or 'slay') can be: [{ p, rate, seconds }], a task's chance, its
 * worth per hour and its time (value.js taskValue), walked to from node `from`. Tasks without a value (a slay task
 * the account would not live through) are left out, so the chances may add up to less than 1.
 */
export function freshOptions(plan, sim, lane, { from = startOf(plan, sim), readings = PLAN, master = sim.queue.master } = {}) {
  const out = [], q = sim.queue;
  const add = (p, task) => { const v = taskValue(plan, sim, task, { from, readings }); if (v) out.push({ p, rate: v.rate, seconds: v.seconds }); };
  if (lane === 'slay') {
    for (const [taskId, p] of q.slayOdds(master)) {
      const { min, max } = q.sizeRange('mob:' + taskId);
      for (let n = min; n <= max; n++) add(p / (max - min + 1), { kind: 'slay', taskId, master, quantity: n, lucky: false });
    }
  } else {
    for (const [key, p] of q.skillingOdds()) {
      const cut = key.lastIndexOf('@'), activity = key.slice(0, cut), { min, max } = q.sizeRange(activity);
      add(p, { kind: 'skilling', activity, node: key.slice(cut + 1), quantity: (min + max) / 2, lucky: false });
    }
  }
  return out;
}

/**
 * The hours a reroll is expected to gain: of `count` fresh options, each one of `fresh` ([{ p, rate, seconds }];
 * what is missing to 1 has no value), the one worth most per hour is taken where it beats `best`, the rate of the
 * best task in the rows, and counts (its rate - best) x its time.
 */
export function rerollGain(fresh, best, count) {
  const sorted = [...fresh].sort((a, b) => a.rate - b.rate);
  let below = 1 - sorted.reduce((t, o) => t + o.p, 0), gain = 0;
  for (const o of sorted) {
    const upTo = below + o.p;
    if (o.rate > best) gain += (upTo ** count - below ** count) * (o.rate - best) * o.seconds / HOUR;
    below = upTo;
  }
  return gain;
}

/**
 * `policy` with rerolls: after it has chosen, while a reroll's expected gain per credit is at least `price` (seconds
 * of play at the rate of the rows' best task; any gain where no task has a value) on some lane and the credits are held, the row with the least to lose (the lowest
 * second-best task; the lowest row among equals) is rerolled on the lane where a credit gains most, its best task
 * kept, and `policy` chooses again. `planOf(sim)`: the plan of the account as it is. Returns the policy, with
 * `rerolls` (how many it has made).
 */
export function rerolling(policy, { planOf, price, readings = PLAN, most = 100 }) {
  if (!(price > 0)) throw new Error('reroll: a price of a credit in seconds of play is needed');
  const out = { rerolls: 0, choose(sim) {
    policy.choose(sim);
    const q = sim.queue, plan = planOf(sim), from = startOf(plan, sim), fresh = {};
    for (let n = 0; n < most; n++) {
      const best = bestOf(plan, sim, { from, readings }), rate = best ? best.rate : 0;
      // the row with the least to lose: each row's best stays, its second-best is what a reroll gives up
      let at = -1, keep = 0, least = Infinity;
      q.rows.forEach((row, i) => {
        const rates = row.options.map(o => { const v = taskValue(plan, sim, o, { from, readings }); return v ? v.rate : -Infinity; });
        const top = rates.some(r => r > -Infinity) ? rates.indexOf(Math.max(...rates)) : row.picked;
        const second = Math.max(-Infinity, ...rates.filter((r, j) => j !== top));
        if (second <= least) { at = i; keep = top; least = second; }
      });
      if (at < 0) return;
      let take = null;
      for (const lane of ['skills', 'slay']) {
        const cost = q.rerollCost(lane);
        if (q.credits < cost) continue;
        fresh[lane] = fresh[lane] || freshOptions(plan, sim, lane, { from, readings });
        const gain = rerollGain(fresh[lane], rate, q.rows[at].options.length - 1), per = (rate > 0 ? gain / rate * HOUR : gain > 0 ? Infinity : 0) / cost;
        if (per > 0 && per >= price && (!take || per > take.per)) take = { lane, per };
      }
      if (!take) return;
      q.pick(at, keep);
      q.reroll(q.rows[at], take.lane, q.master);
      out.rerolls++;
      policy.choose(sim);
    }
  } };
  return out;
}
