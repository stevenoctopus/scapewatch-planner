// Boost values at today's state: what a monster's unlock drop (an enchanted tool, the Enchanted Lantern, a Lucky
// Charm, a Spirit Conduit, a shard) is worth while it is still missing, so the picks can go for it first.
//
// The solve of today's state (optionValue.nowPrices) is one programme at today's rates: it knows every entry of the
// log has to be collected, not that an unlock collected sooner makes everything after it faster. That is priced here:
//
//   worth(B) = finish(the account) − finish(the account with B's effect on, its log entry still missing)
//
// both the exact finish of the same solve (two solves, no estimate). It is the hours B's effect saves when it is on
// from now. The entry is left missing in both, so the kills that collect it are in both finishes: what the kills
// themselves are worth to the log is already in the solve's own prices, and the boost is on top of that.
//
// Game rules used (game.js; drops.js):
//  - a monster rare drops at 1 / oneInChance per loot roll; a kill rolls the loot once, a corrupted kill 3 times
//    (rates.js rollsPerKill = 1 + 2 × the fight's corrupted share);
//  - the drop is the log entry and the unlock at once (state.js unlockKeyOf).
// So a task of n kills drops it with chance 1 − ((1 − c)(1 − q) + c (1 − q)³)^n, q = 1 / oneInChance, c the corrupted
// share: dropChance. The expected kills to the first drop are 1 / (1 − (1 − c)(1 − q) − c (1 − q)³).
//
// Not covered (BOOST_NOTES): boosts that are no monster's drop (pets, lucky tools, capes, quest and chest unlocks);
// a monster the account cannot fight yet; the solve's weight points and rerolls, which do not chase a boost yet.

import { unlockKeyOf } from './state.js';

export const BOOST_NOTES = Object.freeze({
  scope: 'unmodelled: only a monster\'s unlock drops of the monsters the account can fight now are valued as boosts (pets, lucky tools, capes, quest and chest unlocks are not)',
  levers: 'unmodelled: the solve\'s weight points and rerolls do not chase a boost yet; the boost is in the worth of each slay task offered',
  points: 'a boost\'s worth is solved at the account\'s points as they are, not at the points the solve would set',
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
 * A valued boost: the candidate with worth (hours its effect saves from now: base − withFinish, never below 0),
 * hoursToGet (the expected hours of kills to its first drop at the solve's fight: hours per kill ÷ chance per kill)
 * and perHour (worth ÷ hoursToGet: hours saved per hour of those kills). `mob` is snap.mobs[taskId].
 */
export function boostEntry(c, base, withFinish, mob) {
  const worth = base > 0 && withFinish > 0 ? Math.max(0, base - withFinish) : 0;
  const f = mob && (mob.n || mob.l), rolls = (mob && mob.rollsPerKill) || 1;
  const hoursToGet = f && f.hoursPerUnit > 0 ? f.hoursPerUnit / killChance(c.oneIn, rolls) : null;
  return { ...c, worth, rollsPerKill: rolls, hoursToGet, perHour: hoursToGet > 0 ? worth / hoursToGet : null };
}

/** The boosts by monster, as optionWorth reads them: { byMob: { taskId: [entry] }, list (best per hour first) }. */
export function boostTable(list) {
  const byMob = {};
  for (const b of list || []) if (b && b.worth > 0) (byMob[b.taskId] = byMob[b.taskId] || []).push(b);
  const sorted = (list || []).filter(b => b && b.worth > 0).sort((a, b) => (b.perHour || 0) - (a.perHour || 0) || (a.key < b.key ? -1 : 1));
  return { byMob, list: sorted };
}

/**
 * Values every candidate: finish(q) is the solve's finish for an account (optionValue.nowFinish). `each` (optional)
 * is called after each one with (entry, index, total); `pause` (optional, async) between two solves.
 * Resolves to { base, list: [entry] } (every candidate, worth 0 included), or { error }.
 */
export async function boostWorths(m, p, snap, finish, { each = null, pause = null } = {}) {
  const cands = boostCandidates(m, p, snap);
  if (!cands.length) return { base: null, list: [] };
  const base = finish(p);
  if (!(base > 0)) return { error: 'the solve of today\'s state gave no finish' };
  const list = [];
  for (let i = 0; i < cands.length; i++) {
    if (pause) await pause();
    const c = cands[i];
    const e = boostEntry(c, base, finish(withEffect(p, c)), snap.mobs[c.taskId]);
    list.push(e);
    if (each) each(e, i, cands.length);
  }
  return { base, list };
}
