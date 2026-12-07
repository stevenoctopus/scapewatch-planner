// Plan search over the simulator (simulate.js): which detours to take and when, and the lever schedule.
//
// It is an iterated local search. From the current plan it tries its neighbours in a seeded random order and moves to
// the first one that is better (ruling N, `better`; on a tie, the one with fewer detours and phases); when no neighbour is better it restarts from the best plan with a
// random kick (two random moves), a fixed number of times (opts.restarts), and then it is done. Every candidate is one
// simulation; results are cached by policy, so a policy is never simulated twice.
//
// Moves (one at a time):
//  - shift a detour or lever phase earlier or later by 1, 8 or 64 events of the current plan's timeline (±1 event, plus
//    two longer jumps so a far-off detour doesn't take hundreds of steps to arrive);
//  - add a 'farm' detour, at t = 0 or at a random event time, for a missing own key that some known track drops (from
//    dropRates at the starting state) or that the current plan collects later. Raid grinding is a farm detour on a
//    dungeon drop (ruling M). 'quest' detours are never proposed: quest times are not in the game data, so they block;
//  - drop a detour or lever phase;
//  - change one lever by ±1 in one phase, or open a new phase (t = 0 or a random event time) with one lever ±1. A phase
//    holds ctx.levers merged with its own levers (as simulate applies it); it must stay in the game's range
//    (points.js LEVER_MIN..LEVER_MAX) and cost (leverCost summed over the
//    phase's levers) at most ctx.leverBudget, the shared-pool credits: what the current levers cost plus unspent
//    credits, as points.js counts its budget. With no ctx.leverBudget no lever move is proposed. Only the levers the
//    simulation reads are tuned (SIM_LEVERS: rates.js reads ctx.levers.luck alone); the other levers change no
//    simulated rate.
//
// searchPlan(m, p, ctx, { seed, budgetMs, start, restarts, batch, maxCandidates })
//   -> { policy, result, tried, done, ms, perSecond }
// searchPlan.init(m, p, ctx, opts) -> state;  searchPlan.step(state) -> state (one batch of `batch` candidates, for a
// worker that slices the work). state.best = { policy, result }, state.tried, state.done.
// Same seed ⇒ the same sequence of candidates, so a search that ends by converging (done) or by maxCandidates gives
// the same policy; one cut off by budgetMs depends on how fast the machine is.

import { simulate } from './simulate.js';
import { initState } from './state.js';
import { trackRates } from './rates.js';
import { dropRates } from './drops.js';
import { leverCost, LEVER_MIN, LEVER_MAX } from '../points.js';

/** Levers the simulation reads (rates.js: ctx.levers.luck). */
export const SIM_LEVERS = Object.freeze(['luck']);
const JUMPS = [1, 8, 64];
const NOT_FARMABLE = 'log:alms_rewards:'; // Alms Path rewards come from levels, not drops

const finishOf = r => (r.finishHours != null ? r.finishHours : r.partialFinishHours != null ? r.partialFinishHours : Infinity);

/**
 * Ruling N: is result `a` strictly better than `b`? Fewer blocking entries first (the excluded log sections are the
 * same for every plan of one account), then a known finish over an unknown one, then the earlier finish
 * (finishHours, else partialFinishHours).
 */
export function better(a, b) {
  const ba = a.blocking.length, bb = b.blocking.length;
  if (ba !== bb) return ba < bb;
  const ka = a.finishHours != null, kb = b.finishHours != null;
  if (ka !== kb) return ka;
  const fa = finishOf(a), fb = finishOf(b);
  if (fb === Infinity) return fa < Infinity;
  return fa < fb - 1e-9 * Math.max(1, fb);
}

// mulberry32: a small seeded RNG (uint32 state)
function rand(state) {
  let t = (state.rng = (state.rng + 0x6D2B79F5) >>> 0);
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const pick = (state, arr) => arr[Math.floor(rand(state) * arr.length)];
function shuffle(state, arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand(state) * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}

function normalize(policy) {
  const sortKeys = o => Object.fromEntries(Object.keys(o).sort().map(k => [k, o[k]]));
  const detours = (policy.detours || []).map(d => sortKeys(d)).sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const levers = (policy.levers || []).map(ph => ({ at: ph.at, levers: sortKeys(ph.levers) })).sort((a, b) => a.at - b.at);
  return { detours, levers };
}
const keyOf = policy => JSON.stringify(policy);

const slim = r => ({ finishHours: r.finishHours, partialFinishHours: r.partialFinishHours, blocking: r.blocking });

/** Ruling N ties: same blocking count, same known/unknown finish, the same finish to 1e-9. */
function tie(a, b) {
  if (a.blocking.length !== b.blocking.length || (a.finishHours != null) !== (b.finishHours != null)) return false;
  const fa = finishOf(a), fb = finishOf(b);
  return fa === fb || Math.abs(fa - fb) <= 1e-9 * Math.max(1, fb);
}
const size = pol => pol.detours.length + pol.levers.length;
// a move is kept when the finish improves, or when it holds the finish with fewer detours and phases (a detour that
// changes nothing is dropped)
const improves = (c, cur) => better(c.result, cur.result) || (tie(c.result, cur.result) && size(c.policy) < size(cur.policy));

function evaluate(state, policy) {
  const key = keyOf(policy);
  const hit = state.cache.get(key);
  if (hit) return { policy, result: hit, key, cached: true };
  const result = simulate(state.m, state.p, policy, state.ctx);
  state.tried++;
  state.cache.set(key, slim(result));
  return { policy, result, key, cached: false };
}
// a cached result is only the score; the full result (timeline) is needed for a plan that becomes current
const full = (state, c) => {
  if (!c.cached) return c;
  state.tried++; // a re-simulation is work too
  return { ...c, result: simulate(state.m, state.p, c.policy, state.ctx), cached: false };
};

// Shared-pool skill levers run LEVER_MIN..LEVER_MAX (points.js); PROCESSING_LEVER_MIN only limits activity-weight
// levers inside a skill's own pool, which are not tuned here. Only the key being moved is range-checked (the others
// are as the caller set them); the credit cost covers every key.
function leversOk(state, phLevers, key) {
  const eff = { ...(state.ctx.levers || {}), ...phLevers };
  const v0 = eff[key];
  if (!Number.isInteger(v0) || v0 < LEVER_MIN || v0 > LEVER_MAX) return false;
  let cost = 0;
  for (const k in eff) cost += leverCost(eff[k]);
  return cost <= state.budget;
}

/** Event times of a result's timeline (sorted, unique, t = 0 included). */
function anchorsOf(result) {
  const s = new Set([0]);
  for (const e of result.timeline || []) if (Number.isFinite(e.t)) s.add(e.t);
  return [...s].sort((a, b) => a - b);
}
function shifted(anchors, at) {
  let i = 0;
  while (i + 1 < anchors.length && anchors[i + 1] <= at) i++;
  const out = [];
  for (const k of JUMPS) for (const j of [i - k, i + k]) {
    const a = anchors[Math.max(0, Math.min(anchors.length - 1, j))];
    if (a !== at && !out.includes(a)) out.push(a);
  }
  return out;
}

/** Every neighbour of `cur` (policies, normalized), in a seeded random order. */
function neighbours(state, cur) {
  const P = cur.policy, anchors = anchorsOf(cur.result);
  const out = [];
  const add = pol => out.push(normalize(pol));
  const others = (arr, i) => arr.filter((_, j) => j !== i);

  P.detours.forEach((d, i) => {
    add({ detours: others(P.detours, i), levers: P.levers });
    if (d.kind === 'farm') for (const at of shifted(anchors, d.at)) add({ detours: P.detours.map((x, j) => (j === i ? { ...x, at } : x)), levers: P.levers });
  });
  const targeted = new Set(P.detours.map(d => d.target));
  const later = [];
  for (const e of cur.result.timeline || []) {
    const k = e.kind === 'own' && e.detail && e.detail.key;
    if (k && !k.startsWith(NOT_FARMABLE) && !state.ownedAtStart.has(k) && !state.farmKeys.includes(k) && !later.includes(k)) later.push(k);
  }
  for (const target of [...state.farmKeys, ...later]) {
    if (targeted.has(target)) continue;
    for (const at of [0, pick(state, anchors)]) add({ detours: [...P.detours, { id: 'farm:' + target, kind: 'farm', target, at }], levers: P.levers });
  }

  if (state.leverKeys.length) {
    P.levers.forEach((ph, i) => {
      add({ detours: P.detours, levers: others(P.levers, i) });
      for (const at of shifted(anchors, ph.at)) if (!P.levers.some(x => x.at === at)) add({ detours: P.detours, levers: P.levers.map((x, j) => (j === i ? { ...x, at } : x)) });
      for (const k of state.leverKeys) for (const dv of [1, -1]) {
        const eff = { ...(state.ctx.levers || {}), ...ph.levers };
        const lv = { ...ph.levers, [k]: (eff[k] || 0) + dv };
        if (leversOk(state, lv, k)) add({ detours: P.detours, levers: P.levers.map((x, j) => (j === i ? { at: x.at, levers: lv } : x)) });
      }
    });
    for (const at of [0, pick(state, anchors)]) {
      if (P.levers.some(x => x.at === at)) continue;
      // the phase in force at `at` (simulate merges each phase over ctx.levers alone)
      let active = null;
      for (const ph of P.levers) if (ph.at <= at) active = ph;
      const cur0 = active ? active.levers : {};
      const eff = { ...(state.ctx.levers || {}), ...cur0 };
      for (const k of state.leverKeys) for (const dv of [1, -1]) {
        const lv = { ...cur0, [k]: (eff[k] || 0) + dv };
        if (leversOk(state, lv, k)) add({ detours: P.detours, levers: [...P.levers, { at, levers: lv }] });
      }
    }
  }

  const seen = new Set([cur.key]), uniq = [];
  for (const pol of out) { const k = keyOf(pol); if (!seen.has(k)) { seen.add(k); uniq.push(pol); } }
  return shuffle(state, uniq);
}

function init(m, p, ctx = {}, opts = {}) {
  const seed = opts.seed == null ? 1 : opts.seed;
  const state = {
    m, p, ctx, opts,
    rng: (Number(seed) >>> 0) ^ 0x9E3779B9,
    cache: new Map(), tried: 0, done: false,
    restartsLeft: opts.restarts == null ? 4 : opts.restarts,
    budget: Number.isFinite(ctx.leverBudget) ? ctx.leverBudget : null,
  };
  state.leverKeys = state.budget == null ? [] : SIM_LEVERS.slice();

  // farm candidates: missing own keys some known track drops at the starting state
  const st = initState(p, m);
  state.ownedAtStart = new Set(Object.keys(st.own).filter(k => st.own[k] >= 0.5));
  const rctx = { ad: ctx.ad, levers: { ...(ctx.levers || {}) }, measured: ctx.measured }; // rates.js writes notes on its ctx
  const tracks = trackRates(st, p, m, rctx);
  const keys = new Set();
  for (const id of Object.keys(tracks)) {
    if (!tracks[id].known) continue;
    for (const d of dropRates(st, p, m, { [id]: 1 }, tracks)) if (d.perHour > 0) keys.add(d.key);
  }
  state.farmKeys = [...keys].sort();

  const s0 = normalize(opts.start || {});
  state.best = state.cur = full(state, evaluate(state, s0));
  state.queue = neighbours(state, state.cur);
  if (opts.maxCandidates != null && state.tried >= opts.maxCandidates) state.done = true;
  return state;
}

function adopt(state, c) {
  state.cur = full(state, c);
  if (improves(state.cur, state.best)) state.best = state.cur;
  state.queue = neighbours(state, state.cur);
}

function step(state) {
  const batch = Math.max(1, state.opts.batch || 1);
  for (let n = 0; n < batch && !state.done; n++) {
    if (!state.queue.length) {
      // local optimum: restart from the best plan with a kick of two random moves
      if (state.restartsLeft <= 0) { state.done = true; break; }
      state.restartsLeft--;
      let c = state.best;
      for (let i = 0; i < 2; i++) {
        const nb = neighbours(state, c);
        if (!nb.length) break;
        c = full(state, evaluate(state, nb[0]));
      }
      if (c === state.best) { state.done = true; break; }
      adopt(state, c);
    } else {
      const c = evaluate(state, state.queue.shift());
      if (improves(c, state.cur)) adopt(state, c);
    }
    if (state.opts.maxCandidates != null && state.tried >= state.opts.maxCandidates) state.done = true;
  }
  return state;
}

export function searchPlan(m, p, ctx = {}, opts = {}) {
  const t0 = performance.now();
  const budgetMs = opts.budgetMs == null ? 1000 : opts.budgetMs;
  const state = init(m, p, ctx, opts);
  while (!state.done && performance.now() - t0 < budgetMs) step(state);
  const ms = performance.now() - t0;
  return { policy: state.best.policy, result: state.best.result, tried: state.tried, done: state.done, ms, perSecond: ms > 0 ? state.tried / (ms / 1000) : null };
}
searchPlan.init = init;
searchPlan.step = step;
