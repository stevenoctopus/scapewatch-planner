// Lever planning: which Task Weights levers to set, and when, so the task queue offers what the plan needs.
// Steven, 7 Dec 2026: skill credits and each skill's own credits "should be changed along the way, constantly. That is
// how the task queue is influenced and the main solve of the game".
//
// The game (client bundle of 7 Dec 2026, Constants and the Skill Customization screen; earning happens on the server):
//  - Two kinds of skill credit. The shared pool ("Total Skill Credits", customState.totalSkillCredits) pays the skill
//    levers, the Quests lever and the Luck lever at totalCreditCostToPosition(p) = 25 (2^|p| − 1). Each skill's own pool
//    (individualSkillCredits[skill], Slay's for the mobs) pays its activity weight and quantity levers and its node
//    levers at individualCreditCostToPosition(p) = 5 (2^|p| − 1). A node lever is free up to its bank's Diary tier
//    (_paidNodeCost).
//  - Moving a lever costs or refunds the difference of the two positions' costs (_ctrlTooltipData: "Cost: n" /
//    "Refund: n"), so a lever setting is a claim on its pool that can be moved at any time for nothing.
//  - LEVER_MIN −5, LEVER_MAX 5 for weights; a processing skill's quantity lever stops at PROCESSING_LEVER_MIN −3.
//  - Earning (the ledger is credits.js and simulate.js): STARTING_TOTAL_SKILL_CREDITS 200, TOTAL_CREDIT_PER_LEVEL_UP 1;
//    STARTING_INDIVIDUAL_SKILL_CREDITS 10, INDIVIDUAL_CREDIT_PER_TASK_COMPLETE 1 per completed task of that skill (the
//    ledger counts Slay's from slay tasks); a Potion of Discovery adds "+1 reroll credit, skill credit and bloodcoin
//    per task". The owner's export (7 Dec) fits the shared pool exactly (575 spent + 3 unspent = 200 + total level
//    378). Brew, Barter, Invoke and Plunder hold exactly 10 + tasks; Bard, Cook, Imbue, Forage and Discover hold 5 to 7
//    more, with no Discovery potion in the export and no skill credit in any quest reward (EARN_NOTE). The planner
//    starts from the export's actual balances, so the gap only matters if it is a rate.
//  - A weight lever moves the draw odds (taskQueue.js skillDraw / combatDraw): skill ∝ 1.25^lever, activity ∝ baseQty ×
//    1.25^(lever × almanac mult), mob ∝ 1.25^(lever × (Chaos ? 2 : 1)).
//
// Why the best setting can be chosen afresh at every step: the credits buy nothing else and every move is refunded in
// full, so the levers at any moment can be any setting the pools' value covers (value = unspent + what the current
// setting cost), and the pools only grow. Setting A for some rows and B for others is playable too (you set the levers
// before each row is rolled; always present). So within one step of the simulator the queue can deliver any mix of
// the shares that each affordable setting delivers on its own share of the rows (a Minkowski sum: taskQueue.js
// allocateQueued with spec.levers). The settings are added by column generation: after each LP solve, the type rows'
// prices give what one more row ending on each type is worth, and the best affordable setting is searched for
// (searchSetting); it is added when it would lower the finish (its reduced cost is negative), and the LP is solved again.
//
// What is exact and what is not:
//  - Exact (for the draw model): the pools, the prices, the budget a setting must fit, the queue's reach under any mix
//    of the settings found, and the test that a new setting improves the LP.
//  - The search for the best setting is a local search (single-lever moves and pairwise trades within a pool, from
//    several starts), not a proof of the global optimum over the ~10^40 settings (SEARCH_NOTE). The LP is optimal over
//    every setting it was given.
//  - The budget is the pools' value at the step; credits the plan will earn later are used when they are earned (the
//    simulator re-plans at every event, and level-ups are events), not foreseen (BUDGET_NOTE).
//  - Planned now: skill weight levers (shared pool), activity weight levers (each skill's pool) and mob weight levers
//    (Slay's pool). Held at the export's values, their cost kept aside: the Luck lever (the plan search's lever phases
//    own it), the Quests lever (Quests draws run no track yet: QUESTS_NOTE), quantity levers and node levers (they
//    change the tracks themselves: task size and walks; FIXED_NOTE).

import { skillDraw, combatDraw } from './taskQueue.js';

export const LEVERS = {
  LEVER_MIN: -5, LEVER_MAX: 5, PROCESSING_LEVER_MIN: -3, LEVER_BASE: 1.25,
  STARTING_TOTAL_SKILL_CREDITS: 200, STARTING_INDIVIDUAL_SKILL_CREDITS: 10,
  TOTAL_CREDIT_PER_LEVEL_UP: 1, INDIVIDUAL_CREDIT_PER_TASK_COMPLETE: 1,
};
/** Constants.totalCreditCostToPosition / individualCreditCostToPosition. */
export const totalCost = p => 25 * (Math.pow(2, Math.abs(p || 0)) - 1);
export const individualCost = p => 5 * (Math.pow(2, Math.abs(p || 0)) - 1);

export const EARN_NOTE = 'unknown: five skills\' own pools in the export hold 5 to 7 more credits than 10 + tasks completed (Bard, Cook, Imbue, Forage, Discover; no Discovery potion or quest reward explains it): the planner starts from the actual balances and earns +1 per task, the client rate';
export const SEARCH_NOTE = 'unmodelled: the best lever setting at a step is found by local search over the affordable settings (exact LP over the settings found, not a proof of the global best)';
export const BUDGET_NOTE = 'unmodelled: a step plans its levers with the skill credits held then; credits earned later are spent when they arrive (the plan re-solves at every level-up and event)';
export const QUESTS_NOTE = 'unmodelled: the Quests lever is held at its current value (Quests draws run no track yet, so the split cannot price them)';
export const FIXED_NOTE = 'unmodelled: quantity, node and Luck levers are held at their current values (their credits kept aside); only skill, activity and mob weight levers are planned';
export const REFUND_NOTE = 'unproven: lowering a lever refunds its full cost (client tooltip "Refund"; the server applies it)';
export const NOTES = [EARN_NOTE, SEARCH_NOTE, BUDGET_NOTE, QUESTS_NOTE, FIXED_NOTE, REFUND_NOTE];

const clampW = v => Math.max(LEVERS.LEVER_MIN, Math.min(LEVERS.LEVER_MAX, v));

/**
 * The credits the planned levers can use, from the export (customState): { total, individual: { skill: n } }.
 *  total = unspent shared + Σ cost of the current skill levers (the planned ones; Quests and Luck stay where they are,
 *    so their cost stays spent) + cost(Luck now in the export) − cost(Luck in the plan, `luck`).
 *  individual[s] = unspent own + Σ cost of s's current activity weight levers (quantity and node levers stay, so their
 *    cost, net of Diary free points, stays spent: it is not in the balance and not added back).
 */
export function plannedBudget(cs, { luck } = {}) {
  const w = (cs && cs.weights) || {}, sk = w.skills || {};
  let total = Math.max(0, (cs && cs.totalSkillCredits) || 0);
  for (const k in sk) if (k !== 'quests' && k !== 'luck') total += totalCost(sk[k]);
  if (luck != null) total += totalCost(sk.luck || 0) - totalCost(luck);
  const individual = {};
  const ind = (cs && cs.individualSkillCredits) || {};
  const skills = new Set([...Object.keys(ind), ...Object.keys(w.activities || {})]);
  for (const s of skills) {
    let v = Math.max(0, ind[s] || 0);
    for (const a of Object.values((w.activities || {})[s] || {})) v += individualCost((a && a.weight) || 0);
    individual[s] = v;
  }
  return { total, individual };
}

/** A setting from the export's weights: { skills: { skill: p }, acts: { skill: { id: p } } } (Slay's mobs under acts.slay). */
export function settingOf(weights) {
  const w = weights || {}, skills = {}, acts = {};
  for (const [k, v] of Object.entries(w.skills || {})) if (k !== 'quests' && k !== 'luck') skills[k] = v || 0;
  for (const [s, list] of Object.entries(w.activities || {})) {
    acts[s] = {};
    for (const [id, a] of Object.entries(list || {})) acts[s][id] = (a && a.weight) || 0;
  }
  return { skills, acts };
}

/** The weights object the draws read: the export's, with the setting's weight levers in place. */
export function weightsWith(base, setting) {
  const b = base || {};
  const skills = { ...(b.skills || {}), ...setting.skills };
  const activities = {};
  for (const s of new Set([...Object.keys(b.activities || {}), ...Object.keys(setting.acts)])) {
    const from = (b.activities || {})[s] || {}, to = setting.acts[s] || {};
    activities[s] = {};
    for (const id of new Set([...Object.keys(from), ...Object.keys(to)])) activities[s][id] = { ...(from[id] || {}), weight: id in to ? to[id] : ((from[id] && from[id].weight) || 0) };
  }
  return { ...b, skills, activities };
}

/** What a setting costs from each pool: { total, individual: { skill: n } }. */
export function settingCost(setting) {
  let total = 0;
  for (const v of Object.values(setting.skills)) total += totalCost(v);
  const individual = {};
  for (const [s, list] of Object.entries(setting.acts)) { let c = 0; for (const v of Object.values(list)) c += individualCost(v); individual[s] = c; }
  return { total, individual };
}
export function affordable(setting, budget) {
  const c = settingCost(setting);
  if (c.total > budget.total + 1e-9) return false;
  for (const [s, v] of Object.entries(c.individual)) if (v > ((budget.individual[s]) || 0) + 1e-9) return false;
  return true;
}
export const settingKey = s => JSON.stringify([Object.keys(s.skills).sort().map(k => [k, s.skills[k]]), Object.keys(s.acts).sort().map(k => [k, Object.keys(s.acts[k]).sort().filter(i => s.acts[k][i]).map(i => [i, s.acts[k][i]])])]);
const copy = s => ({ skills: { ...s.skills }, acts: Object.fromEntries(Object.entries(s.acts).map(([k, v]) => [k, { ...v }])) });

/**
 * The draws under a setting: { p, q, dead } (taskQueue.js skillDraw / combatDraw). ctx = { ad, levels, almanacs,
 * questViable, questBonus, weights (the export's), mobs, chaos, canFight }.
 */
export function drawsFor(ctx, setting) {
  const weights = weightsWith(ctx.weights, setting);
  const sd = skillDraw({ ad: ctx.ad, levels: ctx.levels, weights, almanacs: ctx.almanacs, questViable: ctx.questViable, questBonus: ctx.questBonus });
  const { q } = combatDraw({ mobs: ctx.mobs || [], chaos: !!ctx.chaos, canFight: ctx.canFight || (() => true), weights });
  return { p: sd.p, q, dead: sd.dead };
}

/**
 * What one row rolled under draws (p, q) is worth at the LP's prices: max over row policies π of
 *   G_π − λ cost_π,   G_π = max { Σ_t v_t x_t : x in the base polytope of f_π }
 * (greedy: types by v descending, x_t = f_π(prefix through t) − f_π(prefix before t)). v_t = −(price of type t's row):
 * hours the plan saves per row ending on type t; λ = the reroll credit pool's price. Draw types no track runs (spill)
 * are valued at `spillValue`. A positive value means rows rolled under these draws lower the finish (reduced cost
 * −value < 0). Returns { value, policy }.
 */
export function rowValue(p, q, v, lambda, policies, coverage, spillValue = 0) {
  const el = [];
  for (const [k, m] of Object.entries(p)) if (m > 0) el.push({ v: k in v ? v[k] : spillValue, P: m, Q: 0 });
  for (const [k, m] of Object.entries(q)) if (m > 0) el.push({ v: k in v ? v[k] : spillValue, P: 0, Q: m });
  el.sort((a, b) => b.v - a.v);
  // prefix masses; Σ v_k (f(S_k) − f(S_{k−1})) = Σ_k (v_k − v_{k+1}) f(S_k) + v_last f(S_all) with v_{n+1} = 0 folded
  const PS = [], QS = [], dv = [];
  let ps = 0, qs = 0;
  for (let i = 0; i < el.length; i++) {
    ps += el[i].P; qs += el[i].Q;
    PS.push(Math.min(1, ps)); QS.push(Math.min(1, qs));
    dv.push(el[i].v - (i + 1 < el.length ? el[i + 1].v : 0));
  }
  let best = { value: -Infinity, policy: null };
  for (const pl of policies) {
    let g = 0;
    for (let i = 0; i < el.length; i++) if (dv[i]) g += dv[i] * coverage(pl, PS[i], QS[i]);
    const val = g - lambda * pl.cost;
    if (val > best.value) best = { value: val, policy: pl };
  }
  return best;
}

/**
 * The best affordable setting for prices (v, λ): local search from each start. Moves: one lever ±1; one lever +1 and
 * another of the same pool −1 (a trade at a binding budget). Levers searched: every skill lever in the start's
 * skills, the activity levers of each skill's activities in ctx.ad at the skill's level, and the mob levers of
 * ctx.mobs. Returns { setting, value, policy, evals }.
 */
// The pool's levers moved together by the shift c (all kept in range) that costs least; null when no shift is cheaper.
function cheapestShift(s, ls) {
  const xs = ls.map(l => l.get(s));
  const cost = ls[0] && ls[0].pool === 'total' ? totalCost : individualCost;
  let best = 0, bc = xs.reduce((a, x) => a + cost(x), 0);
  const lo = LEVERS.LEVER_MIN - Math.min(...xs), hi = LEVERS.LEVER_MAX - Math.max(...xs);
  for (let c = lo; c <= hi; c++) { if (!c) continue; const v = xs.reduce((a, x) => a + cost(x + c), 0); if (v < bc - 1e-9) { bc = v; best = c; } }
  if (!best) return null;
  const t = copy(s);
  ls.forEach((l, i) => l.set(t, xs[i] + best));
  return t;
}

export function searchSetting(ctx, budget, starts, val, { maxIter = 200 } = {}) {
  const levers = [];
  const skillKeys = Object.keys(starts[0].skills);
  for (const k of skillKeys) levers.push({ pool: 'total', get: s => s.skills[k] || 0, set: (s, x) => { s.skills[k] = x; } });
  for (const [sk, def] of Object.entries(ctx.ad || {})) {
    const L = (ctx.levels && ctx.levels[sk]) || 1;
    for (const a of (def && def.activities) || []) if ((a.level || 1) <= L) levers.push({ pool: sk, get: s => (s.acts[sk] && s.acts[sk][a.id]) || 0, set: (s, x) => { (s.acts[sk] = s.acts[sk] || {})[a.id] = x; } });
  }
  for (const id of ctx.mobs || []) if (!ctx.canFight || ctx.canFight(id)) levers.push({ pool: 'slay', get: s => (s.acts.slay && s.acts.slay[id]) || 0, set: (s, x) => { (s.acts.slay = s.acts.slay || {})[id] = x; } });
  const byPool = {};
  levers.forEach((l, i) => (byPool[l.pool] = byPool[l.pool] || []).push(i));
  let evals = 0;
  const score = s => { evals++; return val(drawsFor(ctx, s)); };
  let best = null;
  const seen = new Set();
  for (const s0 of starts) {
    if (!affordable(s0, budget)) continue;
    const k0 = settingKey(s0);
    if (seen.has(k0)) continue;
    seen.add(k0);
    let cur = copy(s0), cv = score(cur);
    for (let it = 0; it < maxIter; it++) {
      let mv = null;
      const tryS = s => { if (!affordable(s, budget)) return; const r = score(s); if (r.value > (mv ? mv.r.value : cv.value) + 1e-12) mv = { s, r }; };
      for (const l of levers) for (const d of [1, -1]) {
        const x = clampW(l.get(cur) + d);
        if (x === l.get(cur)) continue;
        const s = copy(cur); l.set(s, x); tryS(s);
        // the same relative weights at the cheapest shift of the pool's levers (the draws within a pool depend only on
        // lever differences, but for the fixed Quests lever beside the skill levers; so it is scored, not assumed)
        const sh = cheapestShift(s, byPool[l.pool].map(i => levers[i]));
        if (sh) tryS(sh);
      }
      if (!mv) for (const idx of Object.values(byPool)) for (const i of idx) for (const j of idx) {
        if (i === j) continue;
        const a = levers[i], b = levers[j], xa = clampW(a.get(cur) + 1), xb = clampW(b.get(cur) - 1);
        if (xa === a.get(cur) || xb === b.get(cur)) continue;
        const s = copy(cur); a.set(s, xa); b.set(s, xb); tryS(s);
      }
      if (!mv) break;
      cur = mv.s; cv = mv.r;
    }
    if (!best || cv.value > best.value) best = { setting: cur, value: cv.value, policy: cv.policy };
  }
  return { ...(best || { setting: null, value: -Infinity, policy: null }), evals };
}
