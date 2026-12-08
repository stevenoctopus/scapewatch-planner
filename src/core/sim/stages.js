// Stages: what the solve of today's state plans to, and what it leaves for later.
//
// The solve (optionValue.nowPrices) is one programme at today's rates. Asked for everything the goal needs (every
// skill's goal XP, Luck 120, Alms 120, the whole log), it prices all of it at today's rates, as if the account never got
// faster. On an early account that is wrong by orders of magnitude: Steven's account (8 Dec 2026: levels 1 to 29, 128
// of 2,368 log entries) makes 84 Luck XP an hour today, so 400M Luck XP priced at that rate is 4.77M hours and 94% of
// every hour's value, and the solve says to fight feeble monsters for Luck XP. The finished account makes Luck XP
// about a thousand times faster, so nearly all of it is made late, whatever is played today.
//
// A stage is the stretch over which today's rates are the account's rates: a skill's rates step up at its tiers
// (rules.js R.TIER_LEVELS: levels 10, 20, …, 90, 99), so today's stage ends when every skill is at its next tier.
//   stage 1 (today):  from the account as it is to S1 = every staged skill at its next tier, at today's rates;
//   stage 2:          from S1 to S2 = every staged skill one tier further, at the rates of S1; and so on.
// The hours of the stages add up to a plan the account can play (its rates never fall as it levels), so their sum is
// an upper bound on the hours to the last stage's state, and each stage's programme is exact for its own stretch.
// The solve of today's state is stage 1's programme: its requirements are the XP to each skill's next tier and
// nothing else.
//
// What a unit made today is worth (the gradient of that plan's hours):
//  - XP of a skill stage 1 is short of: stage 1's own price (it shortens stage 1; the later stages start from S1 as
//    before);
//  - XP of a skill stage 1 makes more of than its next tier needs (its price there is 0): the XP is not lost, it is
//    XP stage 2 no longer has to make, so it is worth stage 2's price for that skill (stagePrices);
//  - Luck XP, gold for Alms, collection log entries: nothing in stage 1 or 2 needs them, so they count for 0 here.
//    That is the conservative side (a plan that throws them away is still a plan): their true worth today is what
//    they cost late in the game, which is small for Luck XP and gold and is not priced yet for log entries
//    (STAGE_NOTES.later).
//
// Not staged (STAGE_LATER): Luck (its XP is a by-product of every task, never trained for itself) and Alms (gold
// donated; a sink, not a rate). A skill at tier 99 or above has no next tier: with every staged skill there, there is
// no stage and the solve is the whole goal at today's rates, which are then the last rates.

import { R } from '../rules.js';
import { simulate } from './simulate.js';

/** The skills no stage trains (see the header). */
export const STAGE_LATER = Object.freeze(['luck', 'alms']);

export const STAGE_NOTES = Object.freeze({
  later: 'today\'s solve plans every skill to its next tier at today\'s rates; Luck XP, gold for Alms and collection log entries are left for later stages and count for nothing in today\'s values (their late-game cost is not priced yet)',
  bound: 'the stages\' hours are an upper bound: each stage is solved at the rates of its start, and the account only gets faster inside it',
});

const TIERS = [...new Set(R.TIER_LEVELS)].sort((a, b) => a - b);

/** The next tier level above `level` (rules.js TIER_LEVELS), or null at the last tier. */
export const nextTier = level => { for (const t of TIERS) if (t > level) return t; return null; };

/**
 * The stage from account p: every staged skill below its next tier's XP, with that tier.
 * -> { goals: { skill: target XP }, levels: { skill: tier level } }, or null when no skill has a next tier.
 */
export function stageOf(m, p) {
  const X = m && m.xpTable && m.xpTable.xpForLevel;
  if (!X || !p || !p.skills) return null;
  const goals = {}, levels = {};
  for (const s of Object.keys(p.skills).sort()) {
    if (STAGE_LATER.includes(s)) continue;
    const v = p.skills[s] || {}, t = nextTier(v.level || 1);
    if (t == null || !(X[t] > (v.xp || 0))) continue;
    goals[s] = X[t]; levels[s] = t;
  }
  return Object.keys(goals).length ? { goals, levels } : null;
}

/** Account p at the end of `stage`: each of its skills at its tier, but for those in `left` (no track trains them). */
export function stageEnd(p, stage, left = []) {
  const skills = { ...p.skills };
  for (const s in stage.goals) if (!left.includes(s)) skills[s] = { ...skills[s], xp: stage.goals[s], level: stage.levels[s] };
  return { ...p, skills };
}

/**
 * The stage after `stage`, solved at the rates of its start (one programme, no probes): what a unit of each skill's
 * XP is worth there. -> { hours, prices: { skill: hours per XP }, levels } or null (no further stage, or no split).
 */
export function stagePrices(m, p, ctx, stage, left = []) {
  const q = stageEnd(p, stage, left), next = stageOf(m, q);
  if (!next) return null;
  // (a skill no track trained in the stage before stays out of this one's requirements too: its rung is not reached)
  const goals = {};
  for (const s in next.goals) if (!left.includes(s)) goals[s] = next.goals[s];
  if (!Object.keys(goals).length) return null;
  const res = simulate(m, q, {}, { ...ctx, goals, log: false }, { expected: false, firstSplit: {} });
  const fs = res.firstSplit;
  if (!fs || !(fs.finish > 0)) return null;
  return { hours: fs.finish, prices: { ...((fs.prices && fs.prices.xp) || {}) }, levels: next.levels };
}
