// The search over orders of steps: an order is improved by one move at a time while its hours fall.
//
// What an order is of, and what its hours are, is the caller's: on the real game the steps are those of order.js
// (a milestone, a level, an item to make) and the hours are orderPlan's. An order that cannot be had (a step before
// the step it needs) has no hours (Infinity) and is never taken, so nothing has to be said about which step needs
// which.
// A LOCAL search, and an estimate as its hours are: it ends at an order that no single move makes shorter, which
// need not be the best order there is. The moves are tried nearest first, because where steps add up (each saves
// a share of what comes after it) the best order is the one no swap of neighbours improves.
import { orderPlan } from './order.js';

const SLACK = 1e-9;

/**
 * start: [step, …]; hoursOf(order) → the hours of the order (Infinity: it cannot be had), asked once an order.
 * A move takes one step out and puts it in at another place, the nearest places first. With `drop`, a step may
 * also be left out (a step that does not pay for itself) and one of those left out (`left`: the steps to begin
 * with outside the order) be put in at any place. The first move that makes the order shorter is taken, until
 * none does or `budget` orders have been asked for.
 * Returns { order, hours, left (the steps left out), tried (orders asked for), done (false when the budget ended it) }.
 */
export function improveOrder(start, hoursOf, { budget = Infinity, drop = false, left = [] } = {}) {
  const seen = new Map();
  let tried = 0;
  // the hours of an order, kept; null when it is new and the budget is spent
  const ask = order => {
    const key = JSON.stringify(order);
    if (seen.has(key)) return seen.get(key);
    if (tried >= budget) return null;
    tried++;
    const hours = hoursOf(order);
    seen.set(key, hours);
    return hours;
  };
  let order = [...start], out = [...left], hours = ask(order), done = false;
  if (hours === null) throw new Error('search: no budget to ask for the first order');
  if (!(hours < Infinity)) throw new Error('search: the order to start from cannot be had');
  search: for (;;) {
    const moves = [];
    for (let far = 1; far < order.length; far++) for (let i = 0; i < order.length; i++) for (const j of [i - far, i + far]) {
      if (j < 0 || j >= order.length) continue;
      moves.push(() => { const o = [...order], [step] = o.splice(i, 1); o.splice(j, 0, step); return { order: o, left: out }; });
    }
    if (drop) {
      for (let i = 0; i < order.length; i++) moves.push(() => ({ order: order.filter((_, k) => k !== i), left: [...out, order[i]] }));
      out.forEach((step, k) => { for (let j = order.length; j >= 0; j--) moves.push(() => ({ order: [...order.slice(0, j), step, ...order.slice(j)], left: out.filter((_, x) => x !== k) })); });
    }
    for (const move of moves) {
      const next = move(), h = ask(next.order);
      if (h === null) break search;
      if (h < hours - SLACK * Math.max(1, hours)) { order = next.order; out = next.left; hours = h; continue search; }
    }
    done = true;
    break;
  }
  return { order, hours, left: out, tried, done };
}

/**
 * improveOrder on the real game: `steps` are those of order.js orderPlan (a milestone's entry id, { skill, level },
 * { craft: item }), each a phase of its own, and an order's hours are orderPlan's for the account of `sim`. An
 * order orderPlan refuses (a step that cannot be had where it stands) has no hours. Each order asked for is one
 * solve of its phase programme (seconds).
 */
export function orderSearch(game, data, sim, steps, { readings, ...options } = {}) {
  const cache = new Map(); // the phase models, shared by the orders of this search
  const hoursOf = order => {
    try { return orderPlan(game, data, sim, order.map(step => [step]), { cache, ...(readings ? { readings } : {}) }).hours; }
    catch (e) { if (/^order: /.test(e.message) && !e.fault) return Infinity; throw e; }
  };
  return improveOrder(steps, hoursOf, options);
}
