// What a rolled task is worth under the plan (Task LP): the plan's prices at the current state, and a task option's
// worth at them.
//
// The plan's split is a linear programme (allocate.js): minimise the hours subject to the requirements. Its duals
// (`prices`: hours of the rest of the plan per unit of XP of each skill, Luck XP, gold, a log entry's chance intensity
// Λ, a pool's unit, a row's unit) price everything an hour of play can give. By LP duality a track's hour is worth
// Σ_k price_k · (what the hour gives in k) ≤ 1 hour, with equality on every track the split gives time. So a task
// that gives the vector X (over the same rows) in h hours has
//   worth = Σ_k price_k · X_k   and   net = worth − h   (hours of the plan saved by doing it, at the margin).
// A task with net < 0 loses time against the plan; among the options of a row the best is the largest net.
//
// nowPrices(m, p, ctx, opts) -> snapshot | { error }
//   The LP split of simulate at the account as it stands (simulate.js "First split": opts.firstSplit): no quest is
//   walked and no gold donated first, and no policy is applied (the context's levers are the live ones; the search's
//   may not have been applied in the game). It does not run the game to its end. The snapshot is plain data (it
//   crosses a worker):
//   { t (0: the split is the state's now), before ([{ kind, key? }]: what the simulator still did at once before the
//     split, e.g. a craft the bank can already make; when it is not empty the prices are that later state's), finish
//     (the split's own finish), prices, oneSided (the priced terms whose price is exact in one direction only:
//     oneSidedTerms), walk: { v: move speed px/s, B: bag slots } | null, time: { term: hours of worth per hour of
//     anything }, stock (the pools the split was given), acts, mobs, rent, queue }
//   acts['<skill>:<activityId>'] = { skill, activityId, tier, range: { min, max } | null, chance (lucky), succ,
//     real?: { n, l }, scrap?: { n, l } }, mobs['<taskId>'] = { chance, n, l }: a normal (n) and a lucky (l) task's
//   priced figures { hoursPerUnit (per unit of progress / per kill), hour: { term: hours of worth per hour of its
//   actions }, task: { term: hours of worth per completed task }, uses: { pool: units per unit of progress, the
//   actions' own draw }, pools: { hour: { pool: units per hour of its actions, made − used }, task: { pool: units per
//   completed task } } }.
//   Terms: 'xp:<skill>', 'luck', 'gold', 'log:<key>', 'pool:<name>', 'row:<id>'.
//
// Where the figures come from: the simulator's own code and nothing else. rates.taskProbes builds, with tierTrack /
// scrapTrack / monsterTrack, a normal and a lucky track of every activity and monster at two task sizes; simulate
// builds the split's programme once more with them next to its candidates (plan: logNeeds / dropRates for the Λ of
// every log row, materialAux for the pools, the chest queue's rows, the task queue's credit pool and daily-tool
// rows, the crafts) and records it without solving. A probe's column in that programme times the prices is its hour's
// worth, term by term. A probe at size q gives A + ρ_q K per hour (A: an hour of its actions; K: one completed task;
// ρ_q ∝ 1/q its tasks per hour; rates.js taskProbes), so the two sizes give A = 2 C₂ − C₁ and K = 2 (C₁ − C₂) / ρ₁
// exactly (no fit). What every hour gives whatever it is spent on (the per-hour queue rows below) is the column of
// an hour that does nothing (rates.js TIME_PROBE): `time`, taken out of A and given to all of a task's hours, its
// walk too. The recorded programme is used only when it is the split's own on the split's tracks (every pool
// and non-queue row coefficient equal: sameProgramme); otherwise nowPrices returns { error }.
//
// The task queue's own rows ('q:rows', 'q:cut:<set>', 'q:n:<id>', 'q:nl:<id>': which task types the queue can offer how
// often) are NOT in the worth. A row that is on the table has been offered: taking one of its options uses the row
// whichever is taken, so those rows price nothing between its options. What they charge a type per task is reported
// as `rent` (≥ 0 for a scarce type): on a track of the split, net of an average task = rent. The per-hour queue rows
// (the daily tools' caps, the Thank You credits in the credit pool) are in the worth: an hour of any task earns them.
//
// optionWorth(m, p, ctx, option, snap, o) -> { hours, worth, net, firm, oneSided, rent, parts, terms, notes, delta,
//   usesGold?, variant } | { unpriced }
//   firm: the net without the terms at a one-sided price (oneSided: those terms; notes name them). Where the dual
//   optimum is not unique the exact marginal value is the minimum of worth − hours over the optimal dual face, one LP
//   per option; it is not computed. net is its value at the vertex allocate returned (an upper bound of it), and a
//   caller must not let a one-sided term alone decide: pick by firm, reroll only when it pays both ways (rerollGain).
//   delta: { pool: units } the task moves in the bank (made − used, expected), for a caller that prices the next
//   task on what this one leaves. usesGold: its real-input variant draws on the gold held.
//   option = { kind: 'skill', task: { skill, activityId, quantity, progress?, lucky?, nodeId? } } or
//            { kind: 'slay', task: { taskId, killTarget | quantity, killCount?, lucky? } } (the game's queue options).
//   hours = units left × hoursPerUnit + walk; worth = units × hoursPerUnit × Σ hour + Σ task + hours × Σ time + the
//   walk's Vigor XP.
//   The walk (walking.js, as rates.js tierWalk costs a task's): the mid-task bank trips at the option's own node
//   (taskWalkPx: gather ceil(q/B) − 1, process E[ceil(A/B)] − 1), and with o.from (a node id) the travel from there
//   (m.dist). Without o.from no travel is counted: the route optimizer prices the legs between the rows itself.
//   A processing task on real input runs on it while the bank lasts and on Scrap after (skilling.taskRates's
//   scrapShare, the game's rule): fed = min(units, floor(stock / uses per unit)) units on the real variant, the rest
//   on the Scrap one; the bank trips are the fed part's (a Scrap action fills no bag). The stock is o.stock (the
//   bank now, by pool: rates.materialStock and the gold held) when given, else the snapshot's.
//   A part-fed task (0 < fed < units) says so in a part of its own (hours 0, note: true): the floor is on the
//   expected use per unit and the per-task part is shared by the fed units; neither has a bound.
//   unpriced (a reason): no snapshot, a kind that is no task of a track (a quest visit), an activity or monster the
//   simulator has no track for at the split's state (not unlocked, no task size, no safe fight), nothing left to do.
//   What the simulator does not model is not in the worth either, and `notes` says so: a slay task's food, potions
//   and ammo, monster loot's bank trips, Barter / Plunder / Bard bank trips, teleports.
//
// rollWorth(m, snap, type, o) -> the same for an average rolled task of a type ('<skill>:<activityId>' or a mob id):
//   the expectation over lucky (chance) and the size's uniform roll, at the type's node odds; used by the tests (a
//   track of the split has E[net] = rent).
//
// rerollGain(m, p, ctx, snap, { lane, kept, best, usable }) -> { expected, gain, credits, creditHours, pays, rest }
//   A reroll keeps the picked option and rolls two new ones from the lane (taskQueue.js: 2 skilling options for
//   QUEUE.REROLL_COST credits on the skills lane, 2 mobs for QUEUE.SLAY_REROLL_COST on the slay lane). With the
//   queue's draw odds of the split (snap.queue: skillDraw / combatDraw, the client's display formula) each new option
//   is a type by its odds, lucky by its chance, its size uniform over its range, its node by the node odds, and its
//   net is optionWorth's (no travel: the legs are the route's). expected = E[max(kept, X₁, X₂)], the two draws
//   independent (the model's reading, taskQueue.DRAWS_NOTE), summed exactly over the atoms; gain = expected − best
//   (best: the row's best net now; kept: the picked option's). It pays when gain > credits × the plan's price of a
//   credit (prices.pool['q:credits'], hours per credit; 0 when the plan has credits to spare).
//   o.stock: the pools a fresh task would find (the same the kept option is priced on); the outcomes are memoised
//   per snapshot, lane and that stock. With one-sided terms in the snapshot the same is worked out on `firm`
//   (keptFirm, bestFirm) and the reroll pays only when it pays both ways (paysFull, firm.pays), never when the
//   credit's own price is one-sided.
//   A draw with no priced net (a quest visit, a type no track runs, a monster `usable` rejects: one you can't finish)
//   counts as no better than the kept option (`rest`: its probability), so gain is a lower bound in that respect.
//   null without the queue model (no ctx.taskQueue) or when the kept option has no net.

import { simulate, XPC } from './simulate.js';
import { taskProbes, walkEnv, TIME_PROBE, GOLD_POOL } from './rates.js';
import { toPlayer } from './state.js';
import { dropChance } from './boosts.js';
import { activityNodes, bagKind, taskWalkPx, walkVigorXp } from './walking.js';
import { QUEUE } from './taskQueue.js';
import { stageOf, stagePrices, splitRolls, splitSampling, chainFinish, stageGear, stageCtx, gearMade } from './stages.js';

/** The task queue's structural rows (taskQueue.queueAux): not part of an offered option's worth (see the header). */
// (with lever planning, taskQueue.allocateLevered: 'q:t:<type>' and each setting's 'q:k<n>:rows' and 'q:k<n>:cut<c>')
export const QUEUE_ROW = /^q:(rows$|cut:|n:|nl:|t:|k\d+:)/;
const isQ = id => id.startsWith('q:');

/** A track's column in a recorded programme times the prices: { terms: { term: hours per hour }, rent }. */
export function pricedColumn(call, id, prices) {
  const t = call.tracks[id], terms = {};
  let rent = 0;
  const put = (k, v) => { if (v) terms[k] = (terms[k] || 0) + v; };
  for (const k in t.xp) if (prices.xp[k]) put('xp:' + k, t.xp[k] * prices.xp[k]);
  if (prices.luck && t.luckXp) put('luck', t.luckXp * prices.luck);
  if (prices.gold && t.gold) put('gold', t.gold * prices.gold);
  const lr = call.logRates && call.logRates[id];
  if (lr) for (const k in lr) if (prices.log[k]) put('log:' + k, lr[k] * prices.log[k]);
  const aux = call.aux || {};
  for (const pl in prices.pool) { const c = aux.pools && aux.pools[pl] && aux.pools[pl][id]; if (c) put('pool:' + pl, c * prices.pool[pl]); }
  for (const q in prices.row) {
    const r = aux.rows && aux.rows[q], c = r && r.tracks && r.tracks[id];
    if (!c) continue;
    if (QUEUE_ROW.test(q)) rent -= c * prices.row[q]; else put('row:' + q, c * prices.row[q]);
  }
  return { terms, rent };
}

// Whether a recorded programme is the split's own on the split's tracks: the same pools and non-queue rows, with the
// same coefficients for every track of the split (the queue's rows are left out: not priced here; its credit pool
// is a pool and is checked).
function sameProgramme(real, call) {
  const ra = real.aux || {}, ca = call.aux || {};
  const ids = Object.keys(real.tracks);
  const rows = o => Object.keys(o.rows || {}).filter(q => !QUEUE_ROW.test(q)).sort();
  const rr = rows(ra), cr = rows(ca);
  if (rr.length !== cr.length || rr.some((q, i) => q !== cr[i])) return false;
  for (const q of rr) {
    const a = ra.rows[q].tracks || {}, b = ca.rows[q].tracks || {};
    for (const id of ids) if ((a[id] || 0) !== (b[id] || 0)) return false;
  }
  for (const pl in ra.pools || {}) {
    const a = ra.pools[pl], b = (ca.pools || {})[pl];
    if (!b) return false;
    for (const id of ids) if ((a[id] || 0) !== (b[id] || 0)) return false;
  }
  for (const id of ids) {
    // the same track: the object, or one built again with the same priced figures (simulate's withPanels builds a
    // Barter or slay track anew at each plan)
    const x = real.tracks[id], y = call.tracks[id];
    if (x !== y) {
      if (!y || !x.known !== !y.known || (x.luckXp || 0) !== (y.luckXp || 0) || (x.gold || 0) !== (y.gold || 0)) return false;
      for (const k of new Set([...Object.keys(x.xp || {}), ...Object.keys(y.xp || {})])) if (((x.xp || {})[k] || 0) !== ((y.xp || {})[k] || 0)) return false;
    }
    const a = (real.logRates || {})[id] || {}, b = (call.logRates || {})[id] || {};
    for (const k in a) if (a[k] !== b[k]) return false;
  }
  return true;
}

const tasksPerHourOf = src => (src.kind === 'fight' ? src.slayTasksPerHour : src.tasksPerHour);

/** The snapshot of a simulate(…, { firstSplit }) result's firstSplit (see the header), or { error }. */
export function snapshotOf(fs, walk = null) {
  if (!fs) return { error: 'the plan has no split from here (nothing left for the time split to plan)' };
  if (!fs.lp) return { error: 'the split\'s programme was not recorded' };
  if (fs.probeError) return { error: 'the option probes could not be priced: ' + fs.probeError };
  const prices = fs.prices, real = fs.lp;
  const call = (fs.probes || []).find(c => sameProgramme(real, c));
  if (!call) return { error: 'no recorded programme matches the split\'s rows' };
  const acts = {}, mobs = {};
  // what every hour gives, whatever it is spent on (rates.js TIME_PROBE): taken out of the action figures below and
  // given to all of a task's hours, its walk included
  const time = call.tracks[TIME_PROBE] ? pricedColumn(call, TIME_PROBE, prices).terms : {};
  const fig = {}; // group -> { 1: { src, col }, 2: … }
  for (const id in call.tracks) {
    const t = call.tracks[id], pr = t && t.known && t.src && t.src.probe;
    if (!pr) continue;
    const g = id.replace(/:([nl])\d+(:scrap)?$/, ':$1$2');
    (fig[g] || (fig[g] = {}))[pr.mult] = { id, src: t.src, col: pricedColumn(call, id, prices) };
  }
  for (const g in fig) {
    const a = fig[g][1], b = fig[g][2];
    if (!a || !b) continue;
    const src = a.src, pr = src.probe, rho = tasksPerHourOf(src);
    if (!(rho > 0) || !(pr.size > 0)) continue;
    const hour = {}, task = {};
    for (const k of new Set([...Object.keys(a.col.terms), ...Object.keys(b.col.terms), ...Object.keys(time)])) {
      const c1 = a.col.terms[k] || 0, c2 = b.col.terms[k] || 0;
      const h = 2 * c2 - c1 - (time[k] || 0), tk = 2 * (c1 - c2) / rho;
      // (a difference that is round-off of its terms, 1e-12 of them, is none)
      const eps = 1e-12 * Math.max(Math.abs(c1), Math.abs(c2), Math.abs(time[k] || 0));
      if (Math.abs(h) > eps) hour[k] = h;
      if (Math.abs(tk) * rho > eps) task[k] = tk;
    }
    const hoursPerUnit = 1 / (rho * pr.size), uses = {};
    // what a unit of progress draws from each pool: the per-hour part of the track's own draw (the two sizes again;
    // what is drawn per task, a Barter panel's sales, is not what feeds the actions). A difference that is round-off
    // of the draws (1e-12 of them) is none.
    const u1 = src.uses || {}, u2 = b.src.uses || {};
    for (const pl in u1) { const u = 2 * (u2[pl] || 0) - u1[pl]; if (u > 1e-12 * u1[pl]) uses[pl] = u * hoursPerUnit; }
    // the pools' units an hour of its actions and a completed task move (made − used), the queue's own pools left out
    const pools = { hour: {}, task: {} }, ap = (call.aux && call.aux.pools) || {};
    for (const pl in ap) {
      if (isQ(pl)) continue;
      const c1 = ap[pl][a.id] || 0, c2 = ap[pl][b.id] || 0;
      if (!c1 && !c2) continue;
      const h = 2 * c2 - c1 - ((ap[pl][TIME_PROBE]) || 0), tk = 2 * (c1 - c2) / rho;
      if (Math.abs(h) > 1e-12 * Math.abs(c1)) pools.hour[pl] = h;
      if (Math.abs(tk) > 1e-12 * Math.abs(c1) / rho) pools.task[pl] = tk;
    }
    const f = { hoursPerUnit, hour, task, uses, pools };
    const L = pr.lucky ? 'l' : 'n';
    // (rollsPerKill: the loot rolls a kill makes, 3 on its corrupted share: boosts.js reads it for a drop's chance)
    // (a monster has a probe per way of fighting it, with no ammunition or with one the plan supplies: the way that
    // nets the most per task at the split's prices is the one a rolled task of it is worth. For a way the split itself
    // plays that is the monster's rent, and no other way nets more: its column's reduced cost is ≤ 0.)
    if (src.kind === 'fight') {
      const e = mobs[src.taskId] || (mobs[src.taskId] = { chance: pr.chance, range: pr.range, rollsPerKill: src.rollsPerKill || 1, net: {} });
      let sum = 0;
      for (const k in a.col.terms) sum += a.col.terms[k];
      const net = (sum - 1) / rho;
      if (!(L in e.net) || net > e.net[L]) { e.net[L] = net; e[L] = src.ammo ? { ...f, ammo: { id: src.ammo.id, made: src.ammo.made } } : f; }
    }
    else {
      const key = src.skill + ':' + src.activityId;
      const e = acts[key] || (acts[key] = { skill: src.skill, activityId: src.activityId, tier: src.tier, range: pr.range, chance: pr.chance, succ: pr.succ });
      const v = src.scrap ? 'scrap' : 'real';
      (e[v] || (e[v] = {}))[L] = f;
    }
  }
  // what the queue's rows charge each type the split has a track for, per task (the header's rent)
  const rent = {};
  const q = fs.queue;
  if (q) for (const id in real.tracks) {
    const type = q.typeOf[id], rho = q.rowsPerHour[id];
    if (!type || !(rho > 0) || !real.tracks[id].known || (real.tracks[id].src && real.tracks[id].src.stampOf)) continue;
    const r = pricedColumn(real, id, prices).rent / rho;
    if (!(type in rent) || r > rent[type]) rent[type] = r;
  }
  // each monster's loot rolls per hour under the split's own shares (its fight tracks' kills × rolls per kill:
  // drops.js counts a rare at rolls / oneInChance): boosts.js reads when a missing unlock would drop anyway
  const rolls = splitRolls(fs);
  // the crafts for XP alone the split makes over its hours (simulate.js XP_CRAFT_NOTE: its XP columns), for the
  // Automator's crafting step: [{ id: the piece, skill, crafts (in all, from what is held and what will be made),
  // uses: { pool: units a craft }, xp: { skill: XP a craft } }]
  const xpCrafts = [];
  for (const j of Object.keys(real.production || {}).sort()) {
    const n = real.production[j] * fs.finish, col = ((real.aux || {}).cols || {})[j];
    if (!j.startsWith(XPC) || !col || !(n > 1e-9)) continue;
    const [id, skill] = j.slice(XPC.length).split(':');
    xpCrafts.push({ id, skill, crafts: n, uses: { ...col.uses }, xp: { ...col.xp } });
  }
  const ammoMade = ammoMadeOf(fs), potionsMade = potionsMadeOf(fs);
  return { t: fs.t, before: fs.before || [], finish: fs.finish, prices, oneSided: oneSidedTerms(fs), walk, time, stock: fs.stock || {}, rerollCredits: fs.rerollCredits || 0, panel: fs.panel || null, need: fs.need || {}, xpCrafts, ammoMade, potionsMade, acts, mobs, rent, rolls, sampling: splitSampling(fs), infeasible: fs.infeasible || [], queue: q ? { p: q.p, q: q.q, deadSkill: q.deadSkill, w: q.w || null } : null };
}

/**
 * The priced terms whose price is exact in one direction only (allocate.js "Prices": where the dual optimum is not
 * unique the vector returned is one valid optimum): a pool with no stock, or a general row (right-hand side 0), that
 * nothing with hours or units in the split moves. Such a row is tight with nothing behind it, the objective does not
 * see its dual, and which value comes back depends on the basis the solve ended on. -> ['pool:<name>', 'row:<id>'],
 * sorted. The queue's structural rows are not listed (they are in no worth). This is the test of that one place, not
 * of every degenerate split: a price that trades against a listed one can move with it.
 */
export function oneSidedTerms(fs) {
  const lp = fs && fs.lp, out = [];
  if (!lp || !fs.prices) return out;
  const aux = lp.aux || {}, sh = fs.shares || {}, prod = lp.production || {}, cols = aux.cols || {};
  for (const pl in fs.prices.pool || {}) {
    if (aux.stock && aux.stock[pl] > 0) continue;
    const row = (aux.pools && aux.pools[pl]) || {};
    let moved = false;
    for (const id in row) if (row[id] && sh[id] > 0) { moved = true; break; }
    if (!moved) for (const j in cols) if (prod[j] > 0 && cols[j].uses && cols[j].uses[pl]) { moved = true; break; }
    if (!moved) out.push('pool:' + pl);
  }
  for (const q in fs.prices.row || {}) {
    if (QUEUE_ROW.test(q)) continue;
    const r = (aux.rows && aux.rows[q]) || {};
    let moved = false;
    for (const id in r.tracks || {}) if (r.tracks[id] && sh[id] > 0) { moved = true; break; }
    if (!moved) for (const j in r.cols || {}) if (r.cols[j] && prod[j] > 0) { moved = true; break; }
    if (!moved) out.push('row:' + q);
  }
  return out.sort();
}

/**
 * The ammunition the split makes as it goes: its fight and dungeon tracks that fire made pieces (src.ammo.made;
 * rates.js fightAmmoChoices), in pieces over the split's hours (the attacks or swings that fire × the pieces one
 * uses), for the Automator's crafting step. -> [{ id, pieces }] by id.
 */
export function ammoMadeOf(fs) {
  const tracks = (fs && fs.lp && fs.lp.tracks) || {}, by = {};
  if (!fs || !(fs.finish > 0)) return [];
  for (const id in fs.shares || {}) {
    const a = tracks[id] && tracks[id].src && tracks[id].src.ammo;
    if (a && a.made && fs.shares[id] > 0) by[a.id] = (by[a.id] || 0) + fs.shares[id] * fs.finish * a.perHour * (a.use == null ? 1 : a.use);
  }
  return Object.keys(by).sort().filter(id => by[id] > 1e-9).map(id => ({ id, pieces: by[id] }));
}

/**
 * The potions the split finishes as it goes and drinks: its fight tracks' brewed potions (src.potions), its task
 * tracks' brewed Potions of Discovery (src.discovery) and the Fortress track's brewed movement potion, in potions
 * over the split's hours, for the Automator's potion step. -> [{ id, potions }] by id.
 */
export function potionsMadeOf(fs) {
  const tracks = (fs && fs.lp && fs.lp.tracks) || {}, by = {};
  if (!fs || !(fs.finish > 0)) return [];
  const add = (id, perHour, h) => { if (id && perHour > 0) by[id] = (by[id] || 0) + perHour * h; };
  for (const id in fs.shares || {}) {
    const src = tracks[id] && tracks[id].src, h = fs.shares[id] * fs.finish;
    if (!src || !(h > 0)) continue;
    for (const q in src.potions || {}) if (src.potions[q].brewed) add(src.potions[q].potion, src.potions[q].perHour, h);
    if (src.discovery && src.discovery.brewed) add(src.discovery.potion, src.discovery.perHour, h);
    if (src.kind === 'fortress' && src.potionBrewed) add(src.potion, src.potionsPerHour, h);
  }
  return Object.keys(by).sort().filter(id => by[id] > 1e-9).map(id => ({ id, potions: by[id] }));
}

/**
 * The dungeon runs the split gives time (the Automator's dungeon runner plays them: app/dungeonRunner.js):
 * [{ id (the track), raidId, loadoutId, set ({ slot: itemId }: the gear set all five wear, rates.js dungeonTracks),
 *    hours (the split's hours on the track), xpPerHour (its Delve XP per hour), attemptsPerHour, clearChance,
 *    ammo ({ id, made, perRun: the pieces a run uses on average }: a set that fires, rates.js DUNGEON_AMMO_NOTE) }],
 * most hours first.
 */
export function raidsOf(fs) {
  const out = [], tracks = (fs && fs.lp && fs.lp.tracks) || {}, sh = (fs && fs.shares) || {};
  if (!fs || !(fs.finish > 0)) return out;
  for (const id in tracks) {
    const t = tracks[id], src = t && t.src;
    if (!src || src.kind !== 'raid' || !(sh[id] > 0)) continue;
    out.push({ id, raidId: src.raidId, loadoutId: src.loadoutId, set: src.set || null, hours: sh[id] * fs.finish, xpPerHour: (t.xp && t.xp.delve) || 0, attemptsPerHour: src.attemptsPerHour, clearChance: src.clearChance,
      ...(src.ammo ? { ammo: { id: src.ammo.id, made: !!src.ammo.made, perRun: src.ammo.perRun * src.ammo.use } } : {}) });
  }
  return out.sort((a, b) => b.hours - a.hours || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
/**
 * raidsOf's runs with the Delve XP at which each is done (untilXp): the account's Delve XP at the solve plus the XP
 * of its hours and of the ones before it. A run's length is random, so the runner plays to the XP, not to the hours.
 */
export function raidTargets(raids, p) {
  let xp = (p && p.skills && p.skills.delve && p.skills.delve.xp) || 0;
  return raids.map(r => { xp += r.hours * r.xpPerHour; return { ...r, untilXp: xp }; });
}

/** The plan's prices at the account's state now, and every task's priced figures (see the header). */
export function nowPrices(m, p, ctx = {}, opts = {}) {
  // opts.food: the food rows (food.js) in this solve and the stage solves it makes (as ctx.food)
  if (opts.food && !ctx.food) ctx = { ...ctx, food: true };
  let walk = null;
  // opts.staged (stages.js): the programme is today's stage (every skill to its next tier, nothing later) when the
  // account has one and the goals are the default ones
  const stage = opts.staged && !ctx.goals ? stageOf(m, p) : null;
  // (stages.js stageCtx: the stage's goals, no log, and the gear the stage makes)
  const gear = stage ? stageGear(m, p, ctx) : [];
  const c = stage ? stageCtx(m, p, ctx, stage, { gear }) : ctx;
  // ctx.onProgress (optional): told which part is being solved ({ phase: 'stage' | 'plan' | 'next' }); simulate adds
  // { solves } as it goes
  const tell = x => { if (typeof ctx.onProgress === 'function') { try { ctx.onProgress(x); } catch (e) { /* the listener's problem */ } } };
  tell({ phase: stage ? 'stage' : 'plan' });
  const res = simulate(m, p, {}, c, {
    expected: false, ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}), ...(opts.planLevers ? { planLevers: true } : {}),
    firstSplit: {
      tracks: (st, p2, m2, rctx) => {
        const w = walkEnv(m2, toPlayer(st, p2, true), rctx, null);
        walk = w ? { v: w.v, B: w.B } : null;
        return taskProbes(st, p2, m2, rctx);
      },
    },
  });
  const snap = snapshotOf(res.firstSplit, walk);
  // the dungeon runs the split plans, for the Automator's runner (raidsOf)
  if (!snap.error) { const raids = raidTargets(raidsOf(res.firstSplit), p); if (raids.length) snap.raids = raids; }
  // the Task Weights levers the split plays (opts.planLevers; levers.js): { current, settings: [{ setting, share }], budget }
  if (!snap.error && res.firstSplit && res.firstSplit.levers) snap.levers = res.firstSplit.levers;
  if (snap.error && !res.firstSplit && res.blocking && res.blocking.length) snap.error += ' (' + res.blocking[0] + ')';
  if (stage && !snap.error) {
    // the stage's skills no track trains today (dropped from the programme): their tier is not reached in it
    const left = Object.keys(stage.goals).filter(s => snap.infeasible.includes(s));
    snap.stage = { levels: stage.levels, hours: snap.finish, left, next: null };
    // XP beyond the stage's needs is XP the next stage does not have to make: its price there (stages.js)
    // the gear the stage makes (stages.js): worn in the stage after
    const made = gearMade(res.firstSplit, gear);
    // { open: the pieces the stage's levels open, made: the ones it has by its end, now: the ones the bank can make at once }
    if (gear.length) {
      const now = new Set(((res.firstSplit && res.firstSplit.before) || []).filter(b => b && b.kind === 'own').map(b => b.key));
      snap.stage.gear = { open: gear.map(g => g.id), made: made.map(g => g.id), now: gear.filter(g => now.has(g.key)).map(g => g.id) };
    }
    // (it starts from what today's split leaves of each pool: stages.js, materials today's stage has no use for)
    if (opts.stageNext !== false) tell({ phase: 'next' });
    const nx = opts.stageNext === false ? null : stagePrices(m, p, ctx, stage, left, made, (res.firstSplit && res.firstSplit.left) || {});
    if (nx) {
      const priced = [];
      for (const s of Object.keys(nx.prices).sort()) if (nx.prices[s] > 0 && !(snap.prices.xp[s] > 0) && !left.includes(s)) { snap.prices.xp[s] = nx.prices[s]; priced.push(s); }
      // what a unit of each pool is worth to the stage after where today's stage puts no price on it, and what
      // that stage draws down of each pool: what today's panels keep (simApp.js priorOf)
      const pools = {}, need = {};
      for (const pl of Object.keys(nx.pools || {}).sort()) if (nx.pools[pl] > 0 && !(snap.prices.pool && snap.prices.pool[pl] > 0)) pools[pl] = nx.pools[pl];
      for (const pl of Object.keys(nx.need || {}).sort()) if (nx.need[pl] > 1e-9) need[pl] = nx.need[pl];
      snap.stage.next = { hours: nx.hours, levels: nx.levels, priced, pools, need };
      // the slay master the stage after is solved on, when it is not the account's (stages.js: the best one open then)
      const QC = ctx.taskQueue, cur = (QC && QC.master) || 'tier1';
      if (nx.master && nx.master !== cur) snap.stage.next.master = { id: nx.master, name: (((QC.slayData || {}).tierConfig || {})[nx.master] || {}).master || nx.master };
    }
  }
  return snap;
}

/**
 * The solve of today's state for an account, at its points as they are: { finish, rolls, sampling (stages.js
 * splitSampling: the finish's sampling error, hours) } (boosts.js); null with none.
 * opts.staged as nowPrices (the same stage's programme, without the next stage's prices: only the finish is read).
 */
export function nowBoosted(m, p, ctx = {}, opts = {}) {
  const s = nowPrices(m, p, ctx, { ...(opts.staged ? { staged: true, stageNext: false } : {}) });
  return s && !s.error && s.finish > 0 ? { finish: s.finish, rolls: s.rolls || {}, sampling: s.sampling || 0 } : null;
}

/** How many stages a boost's two solves are compared over (stages.js chainFinish): today's and the ones after it. */
export const BOOST_STAGES = 3;

/**
 * nowBoosted over the first BOOST_STAGES stages (async; `pause`, optional and async, between two stages):
 * { finish, rolls, stages: [{ hours, rolls }] }; the unstaged solve when the account has no stage; null with none.
 */
export async function nowBoostedStages(m, p, ctx = {}, pause = null) {
  if (!ctx.goals && stageOf(m, p)) return chainFinish(m, p, ctx, BOOST_STAGES, pause);
  return nowBoosted(m, p, ctx);
}

const LABEL = { xp: 'XP ', log: 'Log ', pool: 'Pool ', row: 'Row ', boost: 'Boost ' };
// the loss of an option's hours while boosts are missing (result)
export const BOOST_LATER = 'later:boosts';
const labelOf = k => { if (k === BOOST_LATER) return 'Hours without the missing boosts'; const i = k.indexOf(':'); return i < 0 ? (k === 'luck' ? 'Luck XP' : k === 'gold' ? 'Gold' : k) : (LABEL[k.slice(0, i)] || '') + k.slice(i + 1); };
function result(snap, hours, terms, rent, notes, variant, delta, more) {
  const time = snap.time;
  for (const k in time) terms[k] = (terms[k] || 0) + hours * time[k];
  // while boosts are missing (boosts.js), every hour played without them loses their loss per hour
  const loss = snap.boosts && snap.boosts.lossPerHour;
  if (loss > 0 && hours > 0) terms[BOOST_LATER] = -hours * loss;
  let worth = 0, soft = 0;
  for (const k in terms) worth += terms[k];
  // the terms at a one-sided price (snapshot.oneSided): `firm` is the net without them
  const oneSided = [];
  for (const k of snap.oneSided || []) if (terms[k]) { soft += terms[k]; oneSided.push(k); }
  const parts = Object.keys(terms).sort((a, b) => Math.abs(terms[b]) - Math.abs(terms[a])).map(k => ({ label: labelOf(k) + (oneSided.includes(k) ? ' (one-sided price)' : ''), hours: terms[k] }));
  parts.push({ label: 'Time', hours: -hours });
  if (more && more.partFed) parts.push({ label: OPTION_NOTES.partFed(more.partFed.fed, more.partFed.units), hours: 0, note: true });
  if (oneSided.length) notes.push(OPTION_NOTES.oneSided(oneSided.map(labelOf)));
  const net = worth - hours;
  return { hours, worth, net, firm: oneSided.length ? net - soft : net, oneSided, rent: rent == null ? null : rent, parts, terms, notes, delta, ...(more && more.usesGold ? { usesGold: true } : {}), ...(variant ? { variant } : {}) };
}
// units of progress on a figure: its hours, its terms into `terms` and the pools' units it moves into `delta`; `share`
// of a completed task's part
const addFig = (terms, delta, f, units, share) => {
  const h = units * f.hoursPerUnit;
  for (const k in f.hour) terms[k] = (terms[k] || 0) + h * f.hour[k];
  if (share > 0) for (const k in f.task) terms[k] = (terms[k] || 0) + share * f.task[k];
  const pl = f.pools || {};
  for (const k in pl.hour) delta[k] = (delta[k] || 0) + h * pl.hour[k];
  if (share > 0) for (const k in pl.task) delta[k] = (delta[k] || 0) + share * pl.task[k];
  return h;
};
export const OPTION_NOTES = Object.freeze({
  slay: 'not in the plan\'s model: a slay task\'s food, potions and ammo, and bank trips for its loot',
  loot: 'not in the plan\'s model: bank trips of Barter, Plunder and Bard tasks',
  node: 'the task\'s node is not on the map: no bank trips counted',
  noWalk: 'the plan has no map: no walking counted',
  gold: 'on the gold held when it runs (real gold while it lasts, Scrap coins after)',
  partFed: (fed, units) => 'part-fed: ' + fed + ' of ' + units + ' on real input (the floor of the stock over the expected use per unit), the rest on Scrap; the per-task part is shared by those units. No bound on either',
  oneSided: labels => 'one-sided price' + (labels.length === 1 ? '' : 's') + ' (exact in one direction only; left out of what picks and rerolls go by): ' + labels.join(', '),
});

/** A task option's worth under the snapshot's prices (see the header). */
export function optionWorth(m, p, ctx, option, snap, o = {}) {
  if (!snap || snap.error || !snap.prices) return { unpriced: (snap && snap.error) || 'no plan prices yet' };
  const t = (option && option.task) || {}, lucky = t.lucky ? 'l' : 'n';
  const terms = {}, delta = {}, notes = [], stock = o.stock || snap.stock;
  const vigor = snap.prices.xp.vigor || 0;
  const walkOf = (px, hours) => {
    if (!(px > 0) || !snap.walk) return hours;
    const x = walkVigorXp(px) * vigor;
    if (x) terms['xp:vigor'] = (terms['xp:vigor'] || 0) + x;
    return hours + px / snap.walk.v / 3600;
  };
  const node = o.node || (m.nodeOfOption ? m.nodeOfOption(option) : null) || t.nodeId || null;
  const travel = o.from && node && o.from !== node && snap.walk && typeof m.dist === 'function' ? m.dist(o.from, node) : 0;
  if (!snap.walk) notes.push(OPTION_NOTES.noWalk);
  if (option.kind === 'slay') {
    const e = snap.mobs[t.taskId], f = e && e[lucky];
    if (!f) return { unpriced: 'the plan has no fight for ' + (t.taskId || 'this monster') + ' (Slay level or no safe fight)' };
    const kills = Math.max(0, (t.killTarget || t.quantity || 0) - (t.killCount || 0));
    if (!(kills > 0)) return { unpriced: 'nothing left to do' };
    const hours = walkOf(travel, addFig(terms, delta, f, kills, 1));
    // the monster's unlock drops still missing (boosts.js; snap.boosts is attached by the app when it has valued
    // them): the chance these kills drop one, times what a drop now saves (the loss until it would drop anyway)
    const bs = snap.boosts && snap.boosts.byMob && snap.boosts.byMob[t.taskId];
    if (bs) for (const b of bs) if (b.dropWorth > 0) terms['boost:' + b.itemId] = dropChance(kills, b.oneIn, b.rollsPerKill) * b.dropWorth;
    notes.push(OPTION_NOTES.slay);
    return result(snap, hours, terms, snap.rent['mob:' + t.taskId], notes, null, delta);
  }
  if (option.kind !== 'skill' || !t.skill || !t.activityId) return { unpriced: 'not a skilling or slay task' };
  const e = snap.acts[t.skill + ':' + t.activityId];
  if (!e) return { unpriced: 'the plan has no track for ' + t.skill + ' ' + t.activityId + ' (not unlocked, or no task size in the rules)' };
  const units = Math.max(0, (t.quantity || 0) - (t.progress || 0));
  if (!(units > 0)) return { unpriced: 'nothing left to do' };
  const real = e.real && e.real[lucky], scrap = e.scrap && e.scrap[lucky];
  let fed = real ? units : 0;
  if (real) for (const pl in real.uses) fed = Math.min(fed, Math.max(0, Math.floor((stock[pl] || 0) / real.uses[pl])));
  if (fed < units && !scrap) return { unpriced: real ? 'not enough input for the task and no Scrap variant' : 'the plan has no track for ' + t.skill + ' ' + t.activityId };
  let hours = 0;
  if (fed > 0) hours += addFig(terms, delta, real, fed, fed / units);
  if (fed < units) hours += addFig(terms, delta, scrap, units - fed, 1 - fed / units);
  const usesGold = !!(real && real.uses[GOLD_POOL] > 0);
  if (usesGold) notes.push(OPTION_NOTES.gold);
  // the mid-task bank trips at the option's own node, as rates.js tierWalk costs them (the fed part: Scrap fills no bag)
  let bank = 0;
  const kind = bagKind(t.skill, false);
  if (kind === 'loot') notes.push(OPTION_NOTES.loot);
  if (snap.walk && fed > 0 && (kind === 'gather' || kind === 'process')) {
    const n = node && m.nodesById && m.nodesById[node];
    if (!n) notes.push(OPTION_NOTES.node);
    else bank = taskWalkPx({ m, nodes: [{ id: node, p: 1, bankPx: n.type === 'bank' ? 0 : n.nearestBankDistance || 0 }], kind, q: fed, s: t.lucky ? 1 : e.succ, itemsPerProgress: kind === 'gather' && t.lucky ? 2 : 1, B: snap.walk.B }).bank;
  }
  hours = walkOf(travel + bank, hours);
  const partFed = fed > 0 && fed < units ? { fed, units } : null;
  return result(snap, hours, terms, snap.rent['act:' + t.skill + ':' + t.activityId], notes, fed >= units ? (real && Object.keys(real.uses).length ? 'real' : null) : fed > 0 ? 'part-fed' : 'scrap', delta, { partFed, usesGold });
}

/**
 * The expected worth of a rolled task of a type under the queue's own roll (lucky with the type's chance, the size
 * uniform over its range, the node by the node odds; the walk as rates.js tierWalk has it: from another task of the
 * same type): { hours, worth, net, rent }. type: '<skill>:<activityId>' or, for a slay task, the monster's id
 * (o.mob true). A slay task's size is o.kills (the track's own task size is the caller's: rates.js gameTaskSize).
 */
export function rollWorth(m, p, ctx, snap, type, o = {}) {
  let hours = 0, worth = 0, rent = null;
  const add = (w, r) => { hours += w * r.hours; worth += w * r.worth; rent = r.rent; };
  if (o.mob) {
    const e = snap.mobs[type];
    if (!e) return null;
    for (const [lucky, w] of [[false, 1 - e.chance], [true, e.chance]]) if (w > 0) {
      const r = optionWorth(m, p, ctx, { kind: 'slay', task: { taskId: type, killTarget: o.kills, lucky } }, snap);
      if (r.unpriced) return null;
      add(w, r);
    }
    return { hours, worth, net: worth - hours, rent };
  }
  const e = snap.acts[type];
  if (!e || !e.range) return null;
  const nodes = snap.walk ? activityNodes(m, e.activityId, (ctx.nodeLevers && ctx.nodeLevers[e.skill]) || null) : [];
  const where = nodes.length ? nodes : [{ id: null, p: 1 }];
  const nq = e.range.max - e.range.min + 1;
  for (const [lucky, wl] of [[false, 1 - e.chance], [true, e.chance]]) {
    if (!(wl > 0)) continue;
    for (let q = e.range.min; q <= e.range.max; q++) for (const a of where) for (const b of where) {
      const r = optionWorth(m, p, ctx, { kind: 'skill', task: { skill: e.skill, activityId: e.activityId, quantity: q, lucky } }, snap, { node: b.id || undefined, from: a.id || undefined });
      if (r.unpriced) return null;
      add(wl * a.p * b.p / nq, r);
    }
  }
  return { hours, worth, net: worth - hours, rent };
}

// The priced outcomes of one rolled option of a lane: [{ net, firm, pr, type }] (sorted by net) and the mass with no
// priced net, per snapshot, lane and stock (the snapshot is immutable; `stock` as optionWorth's o.stock: the pools a
// fresh task would find, the same the kept option is priced on).
const atomMemo = new WeakMap();
const stockKey = (snap, stock) => {
  if (!stock) return '';
  const used = new Set();
  for (const k in snap.acts) { const r = snap.acts[k].real; if (r) for (const L of ['n', 'l']) if (r[L]) for (const pl in r[L].uses) used.add(pl); }
  return JSON.stringify([...used].sort().map(pl => [pl, stock[pl] || 0]));
};
export function rollAtoms(m, p, ctx, snap, lane, stock = null) {
  let byLane = atomMemo.get(snap);
  if (!byLane) atomMemo.set(snap, byLane = new Map());
  const key = lane + '|' + stockKey(snap, stock);
  if (byLane.has(key)) return byLane.get(key);
  const draw = lane === 'slay' ? snap.queue.q : snap.queue.p;
  const atoms = [];
  let rest = 1;
  const put = (type, pr, opt, o) => {
    const r = optionWorth(m, p, ctx, opt, snap, stock ? { ...(o || {}), stock } : o);
    if (r.unpriced) return;
    atoms.push({ net: r.net, firm: r.firm, pr, type });
    rest -= pr;
  };
  for (const type of Object.keys(draw).sort()) {
    const pi = draw[type];
    if (!(pi > 0)) continue;
    if (type.startsWith('mob:')) {
      const id = type.slice(4), e = snap.mobs[id];
      if (!e || !e.range) continue;
      const n = e.range.max - e.range.min + 1;
      for (const [lucky, wl] of [[false, 1 - e.chance], [true, e.chance]]) if (wl > 0) for (let q = e.range.min; q <= e.range.max; q++) put(type, pi * wl / n, { kind: 'slay', task: { taskId: id, killTarget: q, lucky } });
    } else if (type.startsWith('act:')) {
      const e = snap.acts[type.slice(4)];
      if (!e || !e.range) continue;
      const nodes = snap.walk ? activityNodes(m, e.activityId, (ctx.nodeLevers && ctx.nodeLevers[e.skill]) || null) : [];
      const where = nodes.length ? nodes : [{ id: null, p: 1 }];
      const n = e.range.max - e.range.min + 1;
      for (const [lucky, wl] of [[false, 1 - e.chance], [true, e.chance]]) if (wl > 0) for (let q = e.range.min; q <= e.range.max; q++) for (const b of where) put(type, pi * wl * b.p / n, { kind: 'skill', task: { skill: e.skill, activityId: e.activityId, quantity: q, lucky } }, { node: b.id || undefined });
    }
  }
  atoms.sort((a, b) => a.net - b.net);
  const out = { atoms, rest: Math.max(0, rest), byFirm: null };
  if (byLane.size >= 8) byLane.delete(byLane.keys().next().value);
  byLane.set(key, out);
  return out;
}

// E[max(kept, X1, X2)] over the atoms (sorted by `f`), the two draws independent, and the mass no better than kept or
// ruled out: F the chance one draw is no better than x; E = kept F(kept)² + Σ_{x > kept} x (F(x)² − F(x⁻)²)
function expectedBest(atoms, rest, f, kept, usable) {
  let F = rest, out = rest;
  const above = [];
  for (const a of atoms) {
    if (usable && !usable(a.type)) { F += a.pr; out += a.pr; } else if (a[f] <= kept) F += a.pr; else above.push(a);
  }
  let expected = kept * F * F;
  for (const a of above) { const G = F + a.pr; expected += a[f] * (G * G - F * F); F = G; }
  return { expected, rest: out };
}

/** Whether rerolling a row pays under the plan's prices (see the header). */
export function rerollGain(m, p, ctx, snap, { lane = 'skills', kept, best = kept, keptFirm = kept, bestFirm = keptFirm, usable = null, stock = null } = {}) {
  if (!snap || snap.error || !snap.queue || !(kept > -Infinity) || !(best > -Infinity)) return null;
  const A = rollAtoms(m, p, ctx, snap, lane, stock);
  const credits = lane === 'slay' ? QUEUE.SLAY_REROLL_COST : QUEUE.REROLL_COST;
  const creditHours = (snap.prices.pool && snap.prices.pool['q:credits']) || 0;
  const cost = credits * creditHours;
  const full = expectedBest(A.atoms, A.rest, 'net', kept, usable);
  const gain = full.expected - best;
  // the same without the one-sided terms (optionWorth's firm): a reroll such a term alone decides is not made. The
  // credit's own price is one of them when the credit pool is listed.
  const soft = (snap.oneSided || []).length > 0;
  let firm = null;
  if (soft && (keptFirm > -Infinity) && (bestFirm > -Infinity)) {
    if (!A.byFirm) A.byFirm = A.atoms.slice().sort((a, b) => a.firm - b.firm);
    const e = expectedBest(A.byFirm, A.rest, 'firm', keptFirm, usable);
    const softCredit = snap.oneSided.includes('pool:q:credits');
    firm = { expected: e.expected, gain: e.expected - bestFirm, pays: e.expected - bestFirm > cost && !softCredit };
  }
  const paysFull = gain > cost;
  return { expected: full.expected, gain, credits, creditHours, pays: paysFull && (!firm || firm.pays), paysFull, firm, rest: full.rest };
}
