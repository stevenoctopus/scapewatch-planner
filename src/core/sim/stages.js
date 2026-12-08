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

/** Each monster's loot rolls per hour under a split's shares (its fight tracks' kills × rolls per kill). */
export function splitRolls(fs) {
  const rolls = {}, tracks = (fs && fs.lp && fs.lp.tracks) || {};
  for (const id in tracks) {
    const t = tracks[id], sh = (fs.shares || {})[id], src = t && t.known && t.src;
    if (sh > 0 && src && src.kind === 'fight' && src.taskId && src.killsPerHour > 0) rolls[src.taskId] = (rolls[src.taskId] || 0) + sh * src.killsPerHour * (src.rollsPerKill || 1);
  }
  return rolls;
}

/**
 * The stage from account q, solved at q's rates (one programme, no probes).
 * -> null when q has no stage (every staged skill at its last tier);
 *    { error } when the stage has no split (nothing trains any of its skills, or the programme failed);
 *    { levels, goals, hours, left: [skills nothing trains], prices: { skill: hours per XP }, rolls: { monster: loot
 *      rolls per hour } } otherwise.
 */
export function solveStage(m, q, ctx) {
  const stage = stageOf(m, q);
  if (!stage) return null;
  const res = simulate(m, q, {}, { ...ctx, goals: stage.goals, log: false }, { expected: false, firstSplit: {} });
  const fs = res.firstSplit;
  if (!fs || !(fs.finish > 0)) return { error: (res.blocking && res.blocking.find(b => b.startsWith('error:'))) || 'no split' };
  const left = Object.keys(stage.goals).filter(s => (fs.infeasible || []).includes(s));
  return { levels: stage.levels, goals: stage.goals, hours: fs.finish, left, prices: { ...((fs.prices && fs.prices.xp) || {}) }, rolls: splitRolls(fs) };
}

/**
 * The stage after `stage` (stage 2 when `stage` is today's): what a unit of each skill's XP is worth there.
 * -> { hours, prices, levels, left } or null (no further stage, or it has no split).
 */
export function stagePrices(m, p, ctx, stage, left = []) {
  const r = solveStage(m, stageEnd(p, stage, left), ctx);
  return r && !r.error ? r : null;
}

/**
 * The stages from account p on, each solved at the rates of its start, until every staged skill is at its last tier
 * (or `max` stages, or a stage with no split: the chain then stops there and says why).
 * -> { stages: [solveStage results], hours (their sum), complete: bool, stopped: reason | null }.
 * opts.pause (optional, async) is awaited between stages so a caller can yield.
 */
export async function stageChain(m, p, ctx, opts = {}) {
  const max = opts.max || 16, stages = [];
  let q = p, hours = 0, stopped = null, complete = false;
  for (let k = 0; k < max; k++) {
    const r = solveStage(m, q, ctx);
    if (!r) { complete = true; break; }
    if (r.error) { stopped = r.error; break; }
    stages.push(r); hours += r.hours;
    q = stageEnd(q, r, r.left);
    if (opts.pause) await opts.pause();
  }
  if (!complete && !stopped) stopped = 'more than ' + max + ' stages';
  return { stages, hours, complete, stopped };
}

/**
 * The first `n` stages from account p as boosts.js reads a solve: { finish (today's stage), rolls (today's),
 * stages: [{ hours, rolls }] }, or null when the account has no stage or its first has no split.
 */
export async function chainFinish(m, p, ctx, n, pause = null) {
  const c = await stageChain(m, p, ctx, { max: n, pause });
  if (!c.stages.length) return null;
  return { finish: c.stages[0].hours, rolls: c.stages[0].rolls, stages: c.stages.map(x => ({ hours: x.hours, rolls: x.rolls })) };
}
