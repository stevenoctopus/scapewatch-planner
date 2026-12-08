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
//    they cost late in the game, which is not priced yet for log entries (STAGE_NOTES.later). For Luck XP and gold
//    it is bounded, and the bound is checked against the plan (below).
//
// Luck XP and gold made today (laterBounds, stageLater). A Luck XP made today is one the end of the game no longer
// has to make, so it is worth the hours a Luck XP costs there: at most 1 / (the best Luck XP an hour at the last
// state), and at least 0 (the other goals' lucky tasks may make all of it on the way). The last state is not known,
// but it has every skill at 99 or more and everything the account has today, and rates never fall as the account
// grows (the assumption the stages already rest on), so its best rate is at least the best rate of today's account
// with every skill at 99: the price is in [0, luck], luck = that solve's hours per Luck XP. Gold the same, with the
// solve for Alms alone (its price of the gold pool). Measured on Steven's account, 8 Dec 2026: 3,205 Luck XP and
// 32,946 gold an hour there, against 115 and 4,008 at best today.
// The stage's programme with both credited (allocate.js withLater) minimises hours − luck · Luck XP made − gold · gold
// left. Its optimal value V is concave in the two prices (a minimum of functions linear in them) and a plan's own
// cost is linear in them, so a plan that is optimal at the four corners of the box [0, luck] × [0, gold] is optimal
// at every price in it, and in general the most a plan can lose to the optimum over the box is lost at a corner
// (linear − concave is convex). stageLater solves the corners: when the split is the same at all four, today's plan
// is optimal whatever the late prices are; when not, the largest corner loss is the most it can cost.
//
// The slay master (mastersOf, solveStage). Combat is trained on slay tasks, and the task queue hands out only the
// monsters of the slay master chosen (rates.queuePool), so a stage's combat tracks are the best fights in that
// master's pool. The game lets any master be chosen whose levelMin the Slay level has reached (game.js _masterLocked;
// Valthor 1, Seraphine 30, Draven 50, Morwenna 70, Azrathel 90), at no cost and at any time. Today's stage is solved
// on the master the account has (it is the plan the Plan tab shows, and the queue's rows are that master's). Every
// later stage is solved once on each master open at its start and takes the one that leaves the fewest skills
// untrained, then the least hours (a tie keeps the master of the stage before): a plan the account can play, since
// it can switch at the stage's start. Not tried: switching inside a stage, and sharing a stage's time between
// masters (the split under each master is a plan, so would be any mix of them; the best mix can only be faster).
// The Chaos master (levelMin 75: every tier's monsters, 2x loot, 2x corruption chance, 2x task weightings) is not
// offered: its doubled loot and corruption are not modelled.
//
// Gear (stageGear, stageCtx, gearMade). A stage also makes the gear its start opens: every crafted gear piece
// (craftLog.js: a log entry the goal needs anyway) the account lacks, whose crafting level is met at the stage's
// start and whose materials are plain raws and products. The simulator's own crafting does it (ctx.craftOnly): a
// piece the bank already holds the materials of is made at once and worn from the stage's start; each other one is a
// requirement of the stage's programme, which makes its materials (so the stage's hours hold the gear's cost), and
// it is worn from the next stage on (within its own stage a piece made mid-way is not worn: the conservative side).
// Left to the log's end game: upgrades that use up another piece or gems, and pieces behind a trimmed cape.
// A stage after today's starts without the bank's materials and potions (ctx.noStock): the stages before may have
// used them, and leaving stock unused is always playable, so the stages' sum stays a plan the account can play.
// The one stage after today's that today's solve prices (stagePrices, for the snapshot's stage.next) is the
// exception: it starts from what today's stage leaves (ctx.stockAt: the bank and today's programme's net make and
// use over its hours, its Barter panels' trades left out), so that its prices say what a kept unit is worth there.
//
// Materials today's stage has no use for (STAGE_NOTES.kept). A unit today's programme leaves over is stock of the
// stage after, as its spare XP is XP the stage after need not make: it is worth that stage's price of its pool, and
// the units that stage draws down are not spare even when its price is 0 (there are then a few more than it uses,
// and the first ones sold cost nothing, the rest do). So a Barter panel sells a unit only when its gold and Barter
// XP are worth more than that price, and never the units the stage after draws down at price 0 (simApp.js priorOf
// hands both to the next solve's panels). The stage after is one programme, so its hours are convex in the stock it
// starts with: the price at the stock left unsold is the least a sold unit costs it, and each further unit sold
// costs as much or more. What the stages after that would pay is not counted (a unit neither stage uses sells free).
// Making a piece in the stage that opens it is a rule, not a solved choice: a piece could wait for a later stage's
// faster rates. Both are plans the account can play; which is shorter is measured, not proven (STAGE_NOTES.gear).
//
// Not staged (STAGE_LATER): Luck (its XP is a by-product of every task, never trained for itself) and Alms (gold
// donated; a sink, not a rate). A skill at tier 99 or above has no next tier: with every staged skill there, there is
// no stage and the solve is the whole goal at today's rates, which are then the last rates.

import { R } from '../rules.js';
import { simulate } from './simulate.js';
import { withLater } from './allocate.js';
import { GOLD_POOL } from './rates.js';
import { craftLog, openWay, blueprintKey } from './craftLog.js';
import { logKeyOf, ownedEntry } from './drops.js';
import { initState } from './state.js';

/** The skills no stage trains (see the header). */
export const STAGE_LATER = Object.freeze(['luck', 'alms']);

export const STAGE_NOTES = Object.freeze({
  later: 'today\'s solve plans every skill to its next tier at today\'s rates; Luck XP, gold for Alms and collection log entries are left for later stages and count for nothing in today\'s values (Luck XP and gold are checked against their highest possible late-game price: stageLater; the log\'s late-game cost is not priced yet)',
  bound: 'the stages\' hours are an upper bound: each stage is solved at the rates of its start, and the account only gets faster inside it',
  kept: 'a material today\'s stage has no use for is valued at what the stage after would pay for it (its price there, starting from what today\'s stage leaves), and a Barter panel sells it only for more; what the stages after that would pay is not counted, and today\'s programme itself (its crafts for XP) still takes such a material for nothing',
  gear: 'a stage makes the gear pieces its levels open at its start (plain crafts from raws and products) and they are worn from the next stage on, or at once when the bank already holds the materials; whether a piece would better wait for a later stage is not solved (the gear list costs the stage next to nothing: its crafts are crafts the split would make for their XP anyway)',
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

/**
 * Account p at the end of `stage`: each of its skills at its tier, but for those in `left` (no track trains them),
 * and holding the gear the stage made (`gear`: gearMade's; default the stage's own): one of each in the bank, and
 * logged.
 */
export function stageEnd(p, stage, left = [], gear = stage.gear || []) {
  const skills = { ...p.skills };
  for (const s in stage.goals) if (!left.includes(s)) skills[s] = { ...skills[s], xp: stage.goals[s], level: stage.levels[s] };
  if (!gear.length) return { ...p, skills };
  const collections = { ...(p.collections || {}) }, bank = [...(p.bank || [])];
  for (const g of gear) {
    // key: 'log:<source>:<item>'
    const src = g.key.slice(4, g.key.length - g.id.length - 1);
    collections[src] = { ...(collections[src] || {}), [g.id]: 1 };
    if (!bank.some(b => b && b.itemId === g.id && (b.qty || b.count) > 0)) bank.push({ itemId: g.id, qty: 1 });
  }
  return { ...p, skills, collections, bank };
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
 * The sampling error of a split's finish, in hours (one standard error): some tracks carry sampled rates (rates.js
 * dungeonTracks: src.se.xpPerHour), and a rate that is a share r off moves the hours given to its track by that share,
 * so the finish by Σ (the track's share of the time) × r × the finish. 0 when no sampled track has time.
 */
export function splitSampling(fs) {
  const tracks = (fs && fs.lp && fs.lp.tracks) || {};
  let rel = 0;
  for (const id in tracks) {
    const t = tracks[id], sh = (fs.shares || {})[id], se = t && t.known && t.src && t.src.se && t.src.se.xpPerHour;
    if (!(sh > 0) || !(se > 0)) continue;
    let xp = 0;
    for (const s in t.xp) xp += t.xp[s];
    if (xp > 0) rel += sh * se / xp;
  }
  return rel * ((fs && fs.finish) || 0);
}

const PLAIN_POOL = /^(raw|made):/;

/**
 * The gear account q's stage makes (see the header): [{ id, key }] of the crafted gear pieces q lacks whose first
 * way without a trimmed cape is open at q's levels and uses only raws and products. [] without a recipe book.
 */
export function stageGear(m, q, ctx) {
  if (!ctx || !ctx.recipeBook || !m || !m.items) return [];
  const L = craftLog(m, ctx.recipeBook, ctx, logKeyOf), st = initState(q, m);
  const lv = s => (st.skills[s] && st.skills[s].level) || 1;
  const out = [];
  for (const c of L.priced) {
    if (!(m.items[c.id] && m.items[c.id].slot) || ownedEntry(st, c)) continue;
    const w = openWay(c, lv, () => false, i => (st.own[blueprintKey(i)] || 0) >= 0.5);
    if (w && Object.keys(w.pools).every(pl => PLAIN_POOL.test(pl))) out.push({ id: c.id, key: c.keys[0] });
  }
  return out;
}

/**
 * The context a stage of account q is solved in: the stage's goals, no log, its gear to make (stageGear), and for a
 * stage after today's (opts.later) no bank stock and no prices from outside for its panels (ctx.panelPrices are
 * today's state's). `gear` (stageGear's, worked out once) may be handed in.
 */
export function stageCtx(m, q, ctx, stage, opts = null) {
  const gear = (opts && opts.gear) || stageGear(m, q, ctx);
  return { ...ctx, goals: stage.goals, log: false, ...(gear.length ? { craftOnly: gear.map(g => g.id) } : {}), ...(opts && opts.later ? { noStock: true, panelPrices: null } : {}) };
}

/**
 * The pieces of `gear` (stageGear's) a stage's first split has made by its end: the ones made at once before it
 * (fs.before) and the ones its programme makes (its craft columns' production, at least one of each by the end;
 * the programme may make more of a piece for the crafting XP). -> [{ id, key }].
 */
export function gearMade(fs, gear) {
  if (!fs || !gear || !gear.length) return [];
  const at = new Set(((fs.before || [])).filter(b => b && b.kind === 'own').map(b => b.key));
  const prod = (fs.lp && fs.lp.production) || {};
  // (production is per hour of the split, held for fs.finish hours)
  return gear.filter(g => at.has(g.key) || prod['craft:' + g.key] * fs.finish >= 1 - 1e-6);
}

const masterOf = ctx => (ctx && ctx.taskQueue && ctx.taskQueue.master) || 'tier1';
const withMaster = (ctx, k) => (masterOf(ctx) === k ? ctx : { ...ctx, taskQueue: { ...ctx.taskQueue, master: k } });

/**
 * The slay masters account q can choose (see the header): the one ctx has first, then every other one whose levelMin
 * q's Slay level has reached, lowest first, without Chaos. [] when ctx has no task queue or no slay data.
 */
export function mastersOf(ctx, q) {
  const QC = ctx && ctx.taskQueue, cfg = QC && QC.slayData && QC.slayData.tierConfig;
  if (!cfg) return [];
  const now = masterOf(ctx), slay = (q && q.skills && q.skills.slay && q.skills.slay.level) || 1;
  const open = Object.keys(cfg).filter(k => k !== now && !cfg[k].isChaos && (cfg[k].levelMin || 1) <= slay);
  return [now, ...open.sort((x, y) => (cfg[x].levelMin || 1) - (cfg[y].levelMin || 1))];
}

/**
 * The stage from account q, solved at q's rates (one programme, no probes).
 * -> null when q has no stage (every staged skill at its last tier);
 *    { error } when the stage has no split (nothing trains any of its skills, or the programme failed);
 *    { levels, goals, hours, left: [skills nothing trains], prices: { skill: hours per XP }, rolls: { monster: loot
 *      rolls per hour }, gear: [{ id, key }] (the gear pieces it has made by its end), pools: { pool: hours per
 *      unit }, need: { pool: units its programme draws down over its hours }, credit (its price of a reroll
 *      credit, hours; 0 when it has credits to spare) } otherwise, and with a task
 *      queue: master (the slay master it is solved on) and masters ([{ id, hours, left (count) } | { id, error }],
 *      each one tried).
 * opts.later (a stage after today's): solved on every slay master q can choose, the best taken, and without the
 * bank's stock (see the header); without it, on ctx's master and with the bank as it is.
 */
export function solveStage(m, q, ctx, opts = null) {
  const stage = stageOf(m, q);
  if (!stage) return null;
  const gear = stageGear(m, q, ctx), later = !!(opts && opts.later);
  const at = c => {
    const res = simulate(m, q, {}, stageCtx(m, q, c, stage, { gear, later }), { expected: false, firstSplit: {} });
    const fs = res.firstSplit;
    if (!fs || !(fs.finish > 0)) return { error: (res.blocking && res.blocking.find(b => b.startsWith('error:'))) || 'no split' };
    const left = Object.keys(stage.goals).filter(s => (fs.infeasible || []).includes(s));
    return { levels: stage.levels, goals: stage.goals, hours: fs.finish, left, prices: { ...((fs.prices && fs.prices.xp) || {}) }, rolls: splitRolls(fs), gear: gearMade(fs, gear), pools: { ...((fs.prices && fs.prices.pool) || {}) }, need: { ...(fs.need || {}) }, credit: (fs.prices && fs.prices.pool && fs.prices.pool['q:credits']) || 0 };
  };
  const all = mastersOf(ctx, q), list = later ? all : all.slice(0, 1);
  if (!list.length) return at(ctx);
  // each master open: the fewest skills left, then the least hours; the first (the one in use) on a tie
  let best = null;
  const tried = [];
  for (const k of list) {
    const r = at(withMaster(ctx, k));
    tried.push(r.error ? { id: k, error: r.error } : { id: k, hours: r.hours, left: r.left.length });
    if (r.error) { if (!best) best = { ...r, master: k }; continue; }
    if (!best || best.error || r.left.length < best.left.length || (r.left.length === best.left.length && r.hours < best.hours)) best = { ...r, master: k };
  }
  return { ...best, masters: tried };
}

/**
 * The stage after `stage` (stage 2 when `stage` is today's): what a unit of each skill's XP is worth there, and with
 * `stock` ({ pool: units }: what the stage before leaves, simulate.js firstSplit.left; default none, as the stages of
 * the chain) what a unit of each pool is worth there (`pools`) and how much of each it draws down (`need`).
 * -> { hours, prices, pools, need, levels, left } or null (no further stage, or it has no split).
 */
export function stagePrices(m, p, ctx, stage, left = [], gear = [], stock = null) {
  const r = solveStage(m, stageEnd(p, stage, left, gear), stock ? { ...ctx, stockAt: stock } : ctx, { later: true });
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
  let q = p, c = ctx, hours = 0, stopped = null, complete = false;
  for (let k = 0; k < max; k++) {
    // today's stage on the account's slay master, each later one on the best it can choose (see the header)
    const r = solveStage(m, q, c, { later: k > 0 });
    if (!r) { complete = true; break; }
    if (r.error) { stopped = r.error; break; }
    stages.push(r); hours += r.hours;
    q = stageEnd(q, r, r.left, r.gear);
    if (r.master) c = withMaster(c, r.master);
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

const pos = v => (typeof v === 'number' && v > 0 && v < Infinity ? v : 0);

/** Account p with every staged skill at level 99 at least (its other skills and everything else as they are). */
function at99(m, p) {
  const X = m.xpTable.xpForLevel, skills = { ...p.skills };
  for (const s in skills) if (!STAGE_LATER.includes(s) && !((skills[s].xp || 0) >= X[99])) skills[s] = { ...skills[s], xp: X[99], level: 99 };
  return { ...p, skills };
}

/**
 * The most a Luck XP and a gold made today can be worth, in hours (see the header): their price in the solve of
 * today's account with every skill at 99, for Luck alone and for Alms alone.
 * -> { luck, gold (hours per unit; 0 when that goal is met; null when that solve has no split), luckPerHour,
 *      goldPerHour (1 / the prices) }.
 */
export function laterBounds(m, p, ctx) {
  const X = m && m.xpTable && m.xpTable.xpForLevel;
  if (!X || !p || !p.skills) return null;
  const q = at99(m, p), own = {};
  for (const s in q.skills) own[s] = q.skills[s].xp || 0;
  const price = (skill, read) => {
    const goal = m.valuation.targetXp(skill);
    if (!(goal > (own[skill] || 0))) return 0;
    const fs = simulate(m, q, {}, { ...ctx, panelPrices: null, goals: { ...own, [skill]: goal }, log: false }, { expected: false, firstSplit: {} }).firstSplit;
    const v = fs && fs.finish > 0 ? read(fs.prices || {}) : null;
    return v > 0 ? v : null;
  };
  const luck = price('luck', pr => pr.luck), gold = price('alms', pr => (pr.pool || {})[GOLD_POOL]);
  return { luck, gold, luckPerHour: luck > 0 ? 1 / luck : null, goldPerHour: gold > 0 ? 1 / gold : null };
}

/** A split's Luck XP and net gold per hour (tracks and columns; the gold held is not in it). */
export function madeOf(fs) {
  const lp = (fs && fs.lp) || {}, aux = lp.aux || {}, gp = (aux.pools || {})[GOLD_POOL] || {}, cols = aux.cols || {};
  let luck = 0, gold = 0;
  for (const id in fs.shares) {
    const sh = fs.shares[id], t = (lp.tracks || {})[id];
    if (!(sh > 0) || !t) continue;
    luck += sh * pos(t.luckXp);
    gold += sh * (gp[id] || 0);
  }
  for (const j in lp.production || {}) {
    const v = lp.production[j], c = cols[j];
    if (!(v > 0) || !c) continue;
    luck += v * pos(c.luck);
    gold -= v * pos((c.uses || {})[GOLD_POOL]);
  }
  return { luck, gold };
}

/**
 * Does today's stage lose anything by counting Luck XP and gold for nothing (see the header)? The stage's programme
 * at the corners of the price box of `bounds` (laterBounds).
 * -> null when the account has no stage, the stage has no split, or neither bound is known;
 *    { luck: { price, perHour (the stage's own) } | null, gold: the same | null,
 *      moved: the largest share of the stage's hours that sits elsewhere at a corner (0: the same split at all),
 *      cost: hours, the most the stage's split can lose to the optimum at any price in the box (0 when moved is 0) }.
 */
export function stageLater(m, p, ctx, bounds) {
  const stage = stageOf(m, p), b = bounds || {};
  const L = b.luck > 0 ? b.luck : 0, G = b.gold > 0 ? b.gold : 0;
  if (!stage || !(L || G)) return null;
  const sc = stageCtx(m, p, ctx, stage);
  const split = (luck, gold) => withLater({ luck, gold, goldPool: GOLD_POOL }, () => simulate(m, p, {}, sc, { expected: false, firstSplit: {} }).firstSplit);
  const A = split(0, 0);
  if (!A || !(A.finish > 0)) return null;
  const mA = madeOf(A), cost = (fs, md, l, g) => fs.finish * (1 - l * md.luck - g * md.gold);
  let moved = 0, loss = 0;
  for (const [l, g] of [[L, 0], [0, G], [L, G]]) {
    if (!(l || g) || (l && g && !(L && G))) continue;
    const C = split(l, g);
    if (!C || !(C.finish > 0)) return null;
    let d = 0;
    for (const id of new Set([...Object.keys(A.shares), ...Object.keys(C.shares)])) d += Math.abs((A.shares[id] || 0) * A.finish - (C.shares[id] || 0) * C.finish);
    moved = Math.max(moved, d / 2 / A.finish);
    loss = Math.max(loss, cost(A, mA, l, g) - cost(C, madeOf(C), l, g));
  }
  const same = moved <= 1e-9;
  return { luck: L ? { price: L, perHour: mA.luck } : null, gold: G ? { price: G, perHour: mA.gold } : null, moved: same ? 0 : moved, cost: same ? 0 : Math.max(0, loss) };
}
