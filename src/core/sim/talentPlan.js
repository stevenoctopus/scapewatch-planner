// Delve / Fortify talents by the plan's own solve: where new points go, and whether a re-spec pays.
//
// The model reads the trees through skilling.talents(p): every rate, fight and walk of the solve already has the
// allocated nodes' effects in it. So what a tree is worth is two finishes of the same solve, as a boost's worth is
// (boosts.js): F(the account) − F(the account with the other tree). Nothing here estimates an effect.
//
// Game rules used (raid-trees.json; game.js RaidTreeEffects; core/talents.js):
//  - points in a tree = that skill's level; a node needs its `requires` nodes and its `requiresLevel`;
//  - allocating is free; refunding a node costs 3 reroll credits and is only allowed when no held node depends on it;
//  - the effects add up per effect (per skill for effective levels): two nodes of one effect are worth the same per
//    unit of their value to first order.
//
// What is solved (talentPlan), per tree with points to place or a re-spec to weigh:
//  1. units: for each effect of the tree, the hours one more node of it saves, per unit of its value (one solve per
//     effect; a node not held is added, or a held one taken off when every node of the effect is held).
//  2. two trees by greedy growth on those values (core/talents.js planTree): keep (what is held, the free points on
//     top) and re-spec (a held node counts its value and its own refund at the credit price, so only the swaps that
//     beat their refund are in it).
//  3. the decision, by two more exact solves: F(keep) and F(re-spec). The re-spec is made only when
//       F(keep) − F(re-spec) > refunds × 3 credits × the credit price,       and the gain is above the solver's noise.
//     The units only pick the two trees; the hours compared are the solve's own.
//
// The credit price is the caller's: the plan's price of a reroll credit (the solve's price of its credit pool, hours
// per credit; 0 when the plan has credits to spare), see TALENT_NOTES.credits.
//
// When a re-spec is weighed is the caller's too (opts.respec per tree): app/talentApp.js weighs one each time the
// tree's skill reaches a new tier, and on the owner's press of the button; in between the tree only grows.

import { planTree, REFUND_CREDITS } from '../talents.js';

export const TALENT_TREES = Object.freeze(['delve', 'fortify']);

export const TALENT_NOTES = Object.freeze({
  search: 'unmodelled: the two trees compared (what is held with the free points added, and the re-spec) are grown greedily on each effect\'s solved hours per unit; their hours are exact solves, but a better tree than either may exist',
  stage: 'a tree\'s gain is what it saves in the solve of today\'s state (today\'s stage): what it saves after it is not counted, so the gain is a lower bound',
  credits: 'unknown: what a reroll credit is worth after today\'s stage. A refund is charged the plan\'s price of a credit today (0 when the plan has credits to spare)',
});

/** The effect a node adds to: its effect, per skill for effective levels (skilling.talents sums by these). */
export const effectKey = n => n.effect + (n.effect === 'effLevel' && n.skill ? ':' + n.skill : '');

const heldOf = (p, t) => ((p && p.raidTrees && p.raidTrees[t] && p.raidTrees[t].allocated) || []).slice();
const levelOf = (p, t) => (p && p.skills && p.skills[t] && p.skills[t].level) || 1;

/** Account p holding exactly `ids` in tree `t` (the account untouched). */
export function withTree(p, t, ids) {
  const rt = (p && p.raidTrees) || {};
  return { ...p, raidTrees: { ...rt, [t]: { ...(rt[t] || {}), allocated: ids.slice() } } };
}

/**
 * The hours a unit of each effect of tree `t` saves at account p: { key: hours per unit (0 at least) }, one solve
 * each. `F` is the finish of p itself; `solve(q)` the finish of account q (a number, or null with no split; it may be
 * async). An effect whose solve fails counts 0.
 */
export async function talentUnits(m, p, t, F, solve, { pause = null } = {}) {
  const tree = m && m.raidTrees && m.raidTrees[t];
  const out = {};
  if (!tree || !(F > 0)) return out;
  const held = heldOf(p, t), has = new Set(held);
  const byKey = {};
  for (const n of tree.nodes) if (n.effect && n.value > 0) (byKey[effectKey(n)] = byKey[effectKey(n)] || []).push(n);
  for (const key of Object.keys(byKey).sort()) {
    // one more node of the effect: the smallest not held; with all of them held, the smallest held taken off
    const small = (a, b) => a.value - b.value || (a.id < b.id ? -1 : 1);
    const free = byKey[key].filter(n => !has.has(n.id)).sort(small)[0];
    const n = free || byKey[key].slice().sort(small)[0];
    if (pause) await pause();
    const f = await solve(withTree(p, t, free ? held.concat(n.id) : held.filter(id => id !== n.id)));
    out[key] = f > 0 ? Math.max(0, (free ? F - f : f - F) / n.value) : 0;
  }
  return out;
}

// The solver's noise on a finish: two solves of one programme agree to about 1e-9 of it; a gain below this is none.
const NOISE = 1e-7;
// Sampled rates in the solve (stages.js splitSampling: the dungeon runs): the difference of two finishes carries both
// their sampling errors, so a gain counts only above 3 standard errors of that difference, 3 × √2 of the larger one.
export const SAMPLING_SIGMAS = 3 * Math.SQRT2;

/**
 * Where the free points go and whether a re-spec pays, for both trees.
 *  solve(q): the finish (hours) of account q, or { finish, sampling (its sampling error, hours) }, or null (it may
 *  be async).
 *  opts.creditHours: the plan's price of a reroll credit (hours); opts.respec: { tree: weigh a re-spec of it now };
 *  opts.pause (optional, async) between two solves.
 * -> { base (finish of p), solves, trees: { [tree]: {
 *        level, held, units: { key: hours per unit } | null (nothing to decide: no solve was made),
 *        refunds: [ids, leaf first], allocations: [ids, prerequisites first], respec: bool,
 *        weighed: bool (a re-spec was compared by two solves), keepHours, respecHours (their finishes), gain (hours
 *        the re-spec saves; 0 when not weighed), credits (its refunds × 3), cost (hours at creditHours), noise (hours
 *        a gain must pass to count: the solver's and SAMPLING_SIGMAS × the solves' sampling error),
 *        grown: [ids] (what the tree without a refund adds) } } } or { error }.
 */
export async function talentPlan(m, p, solve, { creditHours = 0, respec = {}, pause = null } = {}) {
  let solves = 0, sampling = 0;
  const run = async q => {
    solves++;
    const s = await solve(q), f = s && typeof s === 'object' ? s.finish : s;
    if (s && typeof s === 'object' && s.sampling > sampling) sampling = s.sampling;
    return f > 0 ? f : null;
  };
  const base = await run(p);
  if (!(base > 0)) return { error: 'the solve of today\'s state gave no finish' };
  const out = { base, solves: 0, trees: {} };
  let q = p, F = base;
  for (const t of TALENT_TREES) {
    const tree = m && m.raidTrees && m.raidTrees[t];
    if (!tree) continue;
    const held = heldOf(q, t).filter(id => tree.nodes.some(n => n.id === id)), level = levelOf(q, t);
    const weigh = !!respec[t] && held.length > 0;
    const r = out.trees[t] = { level, held: held.length, units: null, refunds: [], allocations: [], respec: false, weighed: false, keepHours: F, respecHours: null, gain: 0, credits: 0, cost: 0, noise: 0, grown: [] };
    if (!(level > held.length) && !weigh) continue; // no point to place and no re-spec due: the tree stays as it is
    const units = r.units = await talentUnits(m, q, t, F, run, { pause });
    const nodeValue = n => (units[effectKey(n)] || 0) * (n.value || 0);
    const keep = planTree({ tree, allocated: held, level, nodeValue, creditHours: Infinity });
    r.grown = keep.allocations;
    let pick = keep, Fk = F;
    if (keep.allocations.length) { if (pause) await pause(); Fk = (await run(withTree(q, t, held.concat(keep.allocations)))) || F; }
    r.keepHours = Fk;
    if (weigh) {
      const re = planTree({ tree, allocated: held, level, nodeValue, creditHours });
      if (re.respec) {
        const ids = held.filter(id => !re.refunds.includes(id)).concat(re.allocations);
        if (pause) await pause();
        const Fr = await run(withTree(q, t, ids));
        r.weighed = true; r.respecHours = Fr;
        r.credits = re.refunds.length * REFUND_CREDITS; r.cost = r.credits * creditHours;
        r.gain = Fr > 0 ? Fk - Fr : 0;
        r.noise = Math.max(NOISE * Fk, SAMPLING_SIGMAS * sampling);
        if (Fr > 0 && r.gain > r.cost && r.gain > r.noise) { pick = re; r.respec = true; }
      }
    }
    r.refunds = r.respec ? pick.refunds : [];
    r.allocations = pick.allocations;
    const now = held.filter(id => !r.refunds.includes(id)).concat(r.allocations);
    q = withTree(q, t, now);
    F = r.respec ? r.respecHours : Fk;
  }
  out.solves = solves;
  return out;
}
