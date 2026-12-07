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
//    dropRates at the starting state; a monster rare on its own monster's fight track, rates.fightTrack, Ruling Z) or
//    that the current plan collects later. Raid grinding is a farm detour on a
//    dungeon drop (ruling M). With the log required, the priced entries (drops.pricedLogKeys, ruling U) are
//    requirements of simulate's time split next to the skill goals (Ruling AA), its candidates including each
//    missing monster rare's fight track, so a farm detour is mostly redundant now: it is kept as a cheap candidate
//    (all time on one entry can still win when, say, it levels a skill that speeds everything; the split is myopic
//    about rates that rise with levels). Entries arrive on the plan's timeline like any other, so the search can still
//    move each one earlier as a farm detour of its own (not chest loot, Task 7f: chests are the split's production from
//    Bard's scrolls and Discover's steps, no single track drops them). 'quest' detours are never proposed: quest times are not in
//    the game data, so they block;
//  - add a 'train' detour (all time on one skill until it reaches a level; simulate.js), at t = 0 or at a random event
//    time, for a skill not yet in a train detour, to its first candidate level or to its last (its goal or cap);
//    change a train detour's level to the next or previous candidate level (and ±8, ±64 candidates, as for times);
//    swap the skills (and levels) of two train detours, which keeps their times and reverses their order;
//  - drop a detour or lever phase;
//  - change one lever by ±1 in one phase, or open a new phase (t = 0 or a random event time) with one lever ±1. A phase
//    holds ctx.levers merged with its own levers (as simulate applies it); it must stay in the game's range
//    (points.js LEVER_MIN..LEVER_MAX) and cost (leverCost summed over the
//    phase's levers) at most ctx.leverBudget, the shared-pool credits: what the current levers cost plus unspent
//    credits, as points.js counts its budget. With no ctx.leverBudget no lever move is proposed. Only the levers the
//    simulation reads are tuned (SIM_LEVERS: rates.js reads ctx.levers.luck alone); the other levers change no
//    simulated rate.
//
// Train candidate levels (trainLevels): the levels at which a skill's level changes what ANOTHER track gives, read off
// the code that reads each level, plus the skill's last level (its goal, else its cap). Only levels above the starting
// level count; the list per skill is finite (at most 120 levels):
//  - vigor: every level (rules.vigorActionReduction cuts every skilling action per level; combat.js vigorScore cuts
//    the attack interval per level);
//  - luck: every level (rules.luckChanceFor adds 0.01% lucky chance per level to every track, plus 0.01% at 99;
//    rules.collectionLuckXp pays 10 × level per log entry; the Alms×Luck XP perk tiers are among them);
//  - alms: the Alms×Luck XP perk tiers (rules.R.ALMS_LUCK_PERK_XP_TIERS, read by skilling.xpBonus with Luck's level)
//    and the respawn steps (combat.RESPAWN_REDUCTION_ALMS);
//  - combat skills but Spirit (rates.js FIGHT_LEVELS): every level (combat.fight reads each in its accuracy, damage,
//    HP and defence formulas, so every level changes the best fight's kill rate, shared by the combat ('combat:
//    <family>:<toggle>'), fight and delve tracks); Spirit: none (fight never reads it);
//  - slay: the distinct slayRequired of the encounters (rates.js slayOk) and the raids' slayLevelRequired;
//  - delve: the raids' delveLevelRequired (raids.js availability);
//  - a skill with activity data: its activities' unlock levels (a new tier track opens there, rates.js Ruling AC: its
//    XP, Luck XP, gold and tier-matched drops);
//  - the ten Fortress role skills (fortress.js ROLE_SKILLS), when the Fortress run model is on (rates.js
//    fortressModelled): their activities' unlock levels as above, plus the role tier levels (fortress.js TIER_LEVELS:
//    a role's tier, and so its deposit per item, steps up there), plus the levels where the best party (your role and
//    the clones') changes as that skill alone rises from the starting state (partyChanges: the party is checked at the
//    starting level, each tier level and the last level, and between two checks that differ the first change is found
//    by bisection and the search goes on from it; a party that changes and changes back between two checks that
//    agree is not looked for). Every level moves the fortify rate a little (durationFor / successChance read each),
//    but those are the levels where the run itself changes shape. At most 120 levels, as for any skill;
//  - anything else (fortify: no other track reads its level): only its last level.
//
// searchPlan(m, p, ctx, { seed, budgetMs, start, restarts, batch, maxCandidates })
//   -> { policy, result, tried, done, ms, perSecond }
// searchPlan.init(m, p, ctx, opts) -> state;  searchPlan.step(state) -> state (one batch of `batch` candidates, for a
// worker that slices the work). state.best = { policy, result }, state.tried, state.done.
// Same seed ⇒ the same sequence of candidates, so a search that ends by converging (done) or by maxCandidates gives
// the same policy; one cut off by budgetMs depends on how fast the machine is.

import { simulate, donatesGold } from './simulate.js';
import { initState, levelFor } from './state.js';
import { R as RULES } from '../rules.js';
import { COMBAT_SKILLS, RESPAWN_REDUCTION_ALMS } from '../combat.js';
import { trackRates, fightTrack, fortressModelled, fortressCalFor } from './rates.js';
import { ROLE_SKILLS, TIER_LEVELS } from '../fortress.js';
import { toPlayer } from './state.js';
import { dropRates, chestKeySet } from './drops.js';
import { leverCost, LEVER_MIN, LEVER_MAX } from '../points.js';

/** Levers the simulation reads (rates.js: ctx.levers.luck). */
export const SIM_LEVERS = Object.freeze(['luck']);
const JUMPS = [1, 8, 64];
const NOT_FARMABLE = 'log:alms_rewards:'; // Alms Path rewards come from levels, not drops
const EXT = new Set(['slay', 'delve', 'fortify', 'luck', 'alms']);
const levelCap = s => (EXT.has(s) ? 120 : 99);
const ROLE_SET = new Set(ROLE_SKILLS);
const range = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

/**
 * The levels in (cur, last] where the best Fortress party changes as role skill s alone rises from state st (base
 * player p), checked at cur, each tier level and last, with bisection between checks that differ (see the header).
 */
function partyChanges(m, st, p, ctx, s, cur, last) {
  const pp0 = toPlayer(st, p || {});
  const memo = new Map();
  const party = L => {
    let k = memo.get(L);
    if (k === undefined) {
      const pp = { ...pp0, skills: { ...pp0.skills, [s]: { ...(pp0.skills[s] || {}), level: L } } };
      const r = m.fortress.bestParty(pp, fortressCalFor(m, pp, ctx.fortressCal, m.skilling.xpBonus(pp, 'fortify')), 'waves');
      memo.set(L, k = r ? r.role + '|' + r.clones.join(',') : '');
    }
    return k;
  };
  const checks = [...new Set([cur, ...TIER_LEVELS.filter(l => l > cur && l < last), last])].sort((a, b) => a - b);
  const out = [];
  for (let i = 1; i < checks.length; i++) {
    let a = checks[i - 1];
    const b = checks[i];
    while (party(a) !== party(b)) {
      // the first level in (a, b] whose party differs from a's
      let lo = a, hi = b;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (party(mid) === party(a)) lo = mid; else hi = mid; }
      out.push(hi);
      a = hi;
    }
  }
  return out;
}

/**
 * Candidate levels for a 'train' detour of each skill on the account (see the header): { [skill]: number[] }, sorted,
 * above the starting level, ending with the skill's last level. Skills with nothing to train are left out. p (the base
 * player) is read only for the Fortress role skills' party changes; without it the state alone is used.
 */
export function trainLevels(m, st, ctx = {}, goals, p) {
  const out = {};
  const xpTable = (m && m.xpTable) || null;
  const slayGates = [...(m.encounters || []).map(e => e.slayRequired || 1), ...((m.raids && m.raids.list) || []).map(r => r.slayLevelRequired || 1)];
  const delveGates = ((m.raids && m.raids.list) || []).map(r => r.delveLevelRequired || 1);
  const fort = fortressModelled(m, ctx);
  for (const s of Object.keys(st.skills).sort()) {
    const cur = st.skills[s].level, cap = levelCap(s);
    let last = cap;
    const g = goals && goals[s];
    if (g != null && xpTable) {
      const L = levelFor(g, xpTable);
      last = Math.min(cap, g > xpTable.xpForLevel[L] ? L + 1 : L); // train ends at the goal itself
    }
    if (st.skills[s].xp >= 500e6 || (g != null && st.skills[s].xp >= g)) continue;
    let lv;
    if (s === 'vigor' || s === 'luck' || (COMBAT_SKILLS.includes(s) && s !== 'spirit')) lv = range(1, cap);
    else if (s === 'alms') lv = [...RULES.ALMS_LUCK_PERK_XP_TIERS.map(t => t.level), ...RESPAWN_REDUCTION_ALMS];
    else if (s === 'slay') lv = slayGates;
    else if (s === 'delve') lv = delveGates;
    else lv = ((ctx.ad && ctx.ad[s] && ctx.ad[s].activities) || []).map(a => a.level || 1);
    if (fort && ROLE_SET.has(s) && last > cur) lv = [...lv, ...TIER_LEVELS, ...partyChanges(m, st, p, ctx, s, cur, last)];
    const set = new Set(lv.filter(l => Number.isInteger(l) && l > cur && l < last));
    if (last > cur) set.add(last);
    if (set.size) out[s] = [...set].sort((a, b) => a - b);
  }
  return out;
}

/** Ruling N's finish: finishHours when known, else partialFinishHours, else Infinity. */
export const finishOf = r => (r.finishHours != null ? r.finishHours : r.partialFinishHours != null ? r.partialFinishHours : Infinity);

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

// The search scores a plan by its row time (finishOf) and never reads simulate's expected finish, so its runs skip
// the recording and the integral (review AR M1). A result of the search has expected: null; simulate the chosen
// policy to get it.
const NO_EXPECTED = { expected: false };
function evaluate(state, policy) {
  const key = keyOf(policy);
  const hit = state.cache.get(key);
  if (hit) return { policy, result: hit, key, cached: true };
  const result = simulate(state.m, state.p, policy, state.ctx, NO_EXPECTED);
  state.tried++;
  state.cache.set(key, slim(result));
  return { policy, result, key, cached: false };
}
// a cached result is only the score; the full result (timeline) is needed for a plan that becomes current
const full = (state, c) => {
  if (!c.cached) return c;
  state.tried++; // a re-simulation is work too
  return { ...c, result: simulate(state.m, state.p, c.policy, state.ctx, NO_EXPECTED), cached: false };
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
    if (d.kind === 'farm' || d.kind === 'train') for (const at of shifted(anchors, d.at)) add({ detours: P.detours.map((x, j) => (j === i ? { ...x, at } : x)), levers: P.levers });
    const lv = d.kind === 'train' && state.trainLevels[d.target];
    if (lv) {
      let k = lv.indexOf(d.level);
      if (k < 0) k = lv.findIndex(l => l > d.level);
      if (k < 0) k = lv.length - 1;
      for (const j of JUMPS) for (const kk of [k - j, k + j]) {
        const level = lv[Math.max(0, Math.min(lv.length - 1, kk))];
        if (level !== d.level) add({ detours: P.detours.map((x, jj) => (jj === i ? { ...x, level } : x)), levers: P.levers });
      }
    }
  });
  // swap the order of two train detours: each takes the other's time
  P.detours.forEach((a, i) => P.detours.forEach((b, j) => {
    if (j <= i || a.kind !== 'train' || b.kind !== 'train') return;
    add({ detours: P.detours.map((x, k) => (k === i ? { ...b, at: a.at } : k === j ? { ...a, at: b.at } : x)), levers: P.levers });
  }));
  const training = new Set(P.detours.filter(d => d.kind === 'train').map(d => d.target));
  for (const s of Object.keys(state.trainLevels)) {
    if (training.has(s)) continue;
    const lv = state.trainLevels[s];
    for (const level of new Set([lv[0], lv[lv.length - 1]])) for (const at of [0, pick(state, anchors)]) {
      add({ detours: [...P.detours, { id: 'train:' + s, kind: 'train', target: s, level, at }], levers: P.levers });
    }
  }
  const targeted = new Set(P.detours.filter(d => d.kind !== 'train').map(d => d.target));
  const later = [];
  for (const e of cur.result.timeline || []) {
    const k = e.kind === 'own' && e.detail && e.detail.key;
    // chest loot (Task 7f) comes from the split's chest production, never from one track: no farm detour serves it
    if (k && !k.startsWith(NOT_FARMABLE) && !state.chestKeys.has(k) && !state.ownedAtStart.has(k) && !state.farmKeys.includes(k) && !later.includes(k)) later.push(k);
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
  state.chestKeys = chestKeySet(m);
  const rctx = { ad: ctx.ad, levers: { ...(ctx.levers || {}) }, measured: ctx.measured, fortressCal: ctx.fortressCal, nodeLevers: ctx.nodeLevers, noWalk: ctx.noWalk }; // rates.js writes notes on its ctx
  const tracks = trackRates(st, p, m, rctx);
  const keys = new Set();
  for (const id of Object.keys(tracks)) {
    if (!tracks[id].known) continue;
    // a missing-only group (a Fortress band) offers each of its items
    for (const d of dropRates(st, p, m, { [id]: 1 }, tracks)) if (d.perHour > 0) for (const k of d.group ? d.keys : [d.key]) keys.add(k);
  }
  // monster rares on their own monster's fight (Ruling Z: a farm detour on one may fight that monster, simulate.js)
  for (const e of m.encounters || []) {
    if (e.isSlay === false) continue;
    const rares = (e.rareDrops || []).filter(d => d.oneInChance > 0).map(d => 'log:' + e.taskId + ':' + d.itemId).filter(k => !(st.own[k] >= 0.5));
    if (rares.length && fightTrack(st, p, m, rctx, e.taskId).known) for (const k of rares) keys.add(k);
  }
  state.farmKeys = [...keys].sort();
  // train candidates: every skill on the account (and every goal skill), at the levels where it changes other tracks
  const goals = {};
  if (ctx.goals) Object.assign(goals, ctx.goals);
  else for (const s of Object.keys(st.skills)) goals[s] = m.valuation.targetXp(s);
  for (const s in goals) if (!st.skills[s]) st.skills[s] = { xp: 0, level: 1 };
  state.trainLevels = trainLevels(m, st, ctx, goals, p);
  // Alms gains XP only from gold donated (and Thank You claims), and simulate donates, and allows `train alms`, only
  // when Alms is a goal or the log is required (simulate.donatesGold)
  if (!donatesGold(goals, ctx)) delete state.trainLevels.alms;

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
