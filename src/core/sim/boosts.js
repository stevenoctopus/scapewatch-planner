// Boost values at today's state: what a monster's unlock drop (an enchanted tool, the Enchanted Lantern, a Lucky
// Charm, a Spirit Conduit, a shard) is worth while it is still missing, so the picks can go for it at its true value.
//
// The solve of today's state (optionValue.nowPrices) is one programme at today's rates: it knows every entry of the
// log has to be collected, not that an unlock collected sooner makes everything after it faster. That is priced here,
// from two exact finishes of the same solve per boost B:
//
//   F  = finish(the account)
//   F' = finish(the account with B's effect on, its log entry still missing)     (y' its prices, below)
//   worth W = F − F'      the hours B's effect saves when it is on from now to the end.
//
// W is not what a drop now is worth: without the drop the boost is not lost, it comes later, when the monster's kills
// the plan makes anyway drop it. What a drop now saves is the loss until then:
//
//   loss per hour  ρ = W / F     an hour played without B, then on with B, finishes later than B from the start by
//                                1 − y'·(what the hour made); with the plan's own mix that is at most 1 − F'/F = W/F,
//                                and exactly that when the same requirements bind with and without B (weak duality
//                                of the two programmes; first order in the hours until the drop over F)
//   hazard         λ             B's drops per hour under the solve's own shares (Σ share × kills × loot rolls / N),
//                                so it drops after 1 / λ hours of that play on average
//   drop worth     μ = ρ / λ     (never above W; W when the plan never fights the monster)
//
// μ is the exact first-order value of a drop under the plan "play the solve's mix until it drops": V(missing) −
// V(held) = ρ × 1/λ. Valuing each option by it is one step of policy improvement on that plan (an option is taken
// when it beats the plan's own value), so the picks it makes are no worse than the plan's.
//
// The loss runs with the clock: an option of h hours also loses ρ × h while B is missing, whatever it is (the term
// 'later:boosts' of an option's worth). ρ is the loss of the plan's own mix; one option's own loss differs from it with
// what the option makes (a fish task loses more to a missing fishing rod than a mining task), which is not resolved
// (BOOST_NOTES.loss).
//
// Game rules used (game.js; drops.js):
//  - a monster rare drops at 1 / oneInChance per loot roll; a kill rolls the loot once, a corrupted kill 3 times
//    (rates.js rollsPerKill = 1 + 2 × the fight's corrupted share);
//  - the drop is the log entry and the unlock at once (state.js unlockKeyOf).
// So a task of n kills drops it with chance 1 − ((1 − c)(1 − q) + c (1 − q)³)^n, q = 1 / oneInChance, c the corrupted
// share: dropChance. The expected kills to the first drop are 1 / (1 − (1 − c)(1 − q) − c (1 − q)³).
//
// Not covered (BOOST_NOTES): boosts that are no monster's drop (pets, lucky tools, capes, quest and chest unlocks);
// a monster the account cannot fight yet; the solve's weight points, which do not chase a boost yet.

import { unlockKeyOf } from './state.js';

export const BOOST_NOTES = Object.freeze({
  scope: 'unmodelled: only a monster\'s unlock drops of the monsters the account can fight now are valued as boosts (pets, lucky tools, capes, quest and chest unlocks are not)',
  levers: 'unmodelled: the solve\'s weight points do not chase a boost yet; the boost is in the worth of each task offered and of each reroll',
  points: 'a boost\'s worth is solved at the account\'s points as they are, not at the points the solve would set',
  stage: 'with a staged solve (stages.js) a boost\'s worth is what it saves over the stages compared (optionValue.BOOST_STAGES, today\'s first): what it saves after them is not counted, so the worth is a lower bound',
  loss: 'a missing boost\'s loss per hour is its worth over the finish: exact for the solve\'s own mix when the same requirements bind with and without it, an upper bound otherwise; every option is charged that rate per hour, whatever it makes',
});

/** The account's unlock buckets hold `id` under `bucket` (p.unlocks[bucket][id]). */
const hasUnlock = (p, bucket, id) => !!(p && p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);
const hasEntry = (p, taskId, id) => !!(p && p.collections && p.collections[taskId] && p.collections[taskId][id]);

/**
 * The boosts to value: the unlock drops (state.unlockKeyOf) of the monsters the solve has a fight for (snap.mobs)
 * whose log entry and unlock the account both lacks. Sorted by key.
 * [{ key: 'log:<taskId>:<itemId>', taskId, itemId, oneIn, bucket, name }]
 */
export function boostCandidates(m, p, snap) {
  const out = [], items = (m && m.items) || {};
  const mobs = (snap && snap.mobs) || {};
  for (const e of (m && m.encounters) || []) {
    if (!mobs[e.taskId] || e.isSlay === false) continue;
    for (const d of e.rareDrops || []) {
      if (!(d.oneInChance > 0)) continue;
      const key = 'log:' + e.taskId + ':' + d.itemId, u = unlockKeyOf(key, items);
      if (!u) continue;
      const bucket = u.slice(0, u.indexOf(':'));
      if (hasEntry(p, e.taskId, d.itemId) || hasUnlock(p, bucket, d.itemId)) continue;
      out.push({ key, taskId: e.taskId, itemId: d.itemId, oneIn: d.oneInChance, bucket, name: (items[d.itemId] && items[d.itemId].name) || d.itemId });
    }
  }
  return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The account with the candidate's effect on and its log entry still missing (a copy; p is not changed). */
export function withEffect(p, c) {
  const unlocks = { ...(p.unlocks || {}) };
  unlocks[c.bucket] = { ...(unlocks[c.bucket] || {}), [c.itemId]: true };
  return { ...p, unlocks };
}

/** The chance per kill of at least one drop: q = 1 / oneIn per loot roll, 1 roll, or 3 on the corrupted share. */
export function killChance(oneIn, rollsPerKill = 1) {
  const q = 1 / oneIn, c = Math.max(0, Math.min(1, ((rollsPerKill || 1) - 1) / 2));
  return 1 - ((1 - c) * (1 - q) + c * Math.pow(1 - q, 3));
}
/** The chance that `kills` kills drop it at least once. */
export const dropChance = (kills, oneIn, rollsPerKill = 1) => 1 - Math.pow(1 - killChance(oneIn, rollsPerKill), Math.max(0, kills));

/**
 * A valued boost. `base` is the account's finish F, `boosted` = { finish: F' } the solve with the effect on, `snap`
 * the solve's snapshot (its monsters, and rolls: each monster's loot rolls per hour under its shares). The candidate
 * with, over the stretches both solves cover (one: the solve's finish; or the first stages of a chain, stages.js):
 *   worth        W = Σ (F_k − F'_k) (each never below 0)
 *   lossPerHour  ρ = W_1 / F_1 (today's stretch), hazard λ = rolls / oneIn there
 *   hoursUntil   the hours of play to the stretch that first fights the monster, plus 1 / λ there (null: none does)
 *   dropWorth    μ = Σ ρ_k × P(still missing at the start of k) × ∫ e^(−λ_k t) dt over stretch k: the loss until the
 *                drop comes anyway. With one stretch that is ρ (1 − e^(−λF)) / λ: ρ / λ when it drops well inside it,
 *                W when the plan never fights the monster.
 *   hoursToGet   the expected hours of kills to its first drop at the solve's fight (hours per kill ÷ chance per kill)
 *   stages       how many stretches were compared
 */
export function boostEntry(c, base, boosted, snap) {
  const mob = snap && snap.mobs && snap.mobs[c.taskId];
  const f = mob && (mob.n || mob.l), rolls = (mob && mob.rollsPerKill) || 1;
  const hoursToGet = f && f.hoursPerUnit > 0 ? f.hoursPerUnit / killChance(c.oneIn, rolls) : null;
  // the stretches the two solves cover: one (the solve's finish) or the stages of a chain (stages.js)
  const b0 = typeof base === 'number' ? { finish: base } : base || {};
  const r0 = b0.rolls || (snap && snap.rolls) || {};
  const s0 = b0.stages && b0.stages.length ? b0.stages : [{ hours: b0.finish, rolls: r0 }];
  const s1 = boosted && boosted.stages && boosted.stages.length ? boosted.stages : boosted ? [{ hours: boosted.finish }] : [];
  const K = Math.min(s0.length, s1.length);
  let worth = 0, dropWorth = 0, lossPerHour = 0, hazard = 0, hoursUntil = null, alive = 1, before = 0;
  for (let k = 0; k < K; k++) {
    const F = s0[k].hours, F2 = s1[k].hours;
    const w = F > 0 && F2 > 0 ? Math.max(0, F - F2) : 0, rho = F > 0 ? w / F : 0;
    const lam = (((s0[k].rolls || {})[c.taskId]) || 0) / c.oneIn;
    worth += w;
    // the loss of this stretch while the drop is still missing: ρ ∫ e^(−λt) dt over it, from the chance it is still
    // missing at its start
    if (F > 0) dropWorth += rho * alive * (lam > 0 ? -Math.expm1(-lam * F) / lam : F);
    if (k === 0) { lossPerHour = rho; hazard = lam; }
    if (hoursUntil == null && lam > 0) hoursUntil = before + 1 / lam;
    if (F > 0) { alive *= Math.exp(-lam * F); before += F; }
  }
  return { ...c, worth, rollsPerKill: rolls, hoursToGet, lossPerHour, hazard, hoursUntil, dropWorth, stages: K };
}

/**
 * The boosts as optionWorth reads them: { byMob: { taskId: [entry] } (the drop terms), lossPerHour (Σ ρ: what every
 * hour loses while they are missing), list (the largest drop worth first) }. Boosts worth nothing are left out.
 */
export function boostTable(list) {
  const byMob = {};
  let lossPerHour = 0;
  const live = (list || []).filter(b => b && b.worth > 0);
  for (const b of live) { (byMob[b.taskId] = byMob[b.taskId] || []).push(b); lossPerHour += b.lossPerHour || 0; }
  const sorted = live.slice().sort((a, b) => (b.dropWorth || 0) - (a.dropWorth || 0) || (a.key < b.key ? -1 : 1));
  return { byMob, lossPerHour, list: sorted };
}

/**
 * Values every candidate: solve(q) is the solve of today's state for an account, { finish, rolls, stages? } or null
 * (optionValue.nowBoosted, or nowBoostedStages for a chain of stages; it may be async). `each` (optional) is called after each one with (entry, index, total); `pause` (optional,
 * async) between two solves. Resolves to { base, list: [entry] } (every candidate, worth 0 included), or { error }.
 */
export async function boostWorths(m, p, snap, solve, { each = null, pause = null } = {}) {
  const cands = boostCandidates(m, p, snap);
  if (!cands.length) return { base: null, list: [] };
  const b0 = await solve(p), base = b0 && b0.finish;
  if (!(base > 0)) return { error: 'the solve of today\'s state gave no finish' };
  // (the hazard is the solve's made here, at the account's points as they are, as every boosted solve is)
  const at = { ...snap, rolls: b0.rolls || snap.rolls || {} };
  const list = [];
  for (let i = 0; i < cands.length; i++) {
    if (pause) await pause();
    const c = cands[i];
    const e = boostEntry(c, { ...b0, rolls: at.rolls }, await solve(withEffect(p, c)), at);
    list.push(e);
    if (each) each(e, i, cands.length);
  }
  return { base, list, stages: (b0.stages && b0.stages.length) || 1 };
}
