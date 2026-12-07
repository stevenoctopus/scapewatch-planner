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
// nowPrices(m, p, policy, ctx, opts) -> snapshot | { error }
//   The first LP split of simulate from the account (simulate.js "First split": opts.firstSplit), with the plan's
//   levers and quest times (policy.levers, policy.questAt) and no detours (a detour is the plan saying "this track
//   only": it has no prices). It does not run the game to its end. The snapshot is plain data (it crosses a worker):
//   { t (sim hours at the split: the quest segments due first), finish (the split's own finish from t), prices, walk:
//     { v: move speed px/s, B: bag slots } | null, time: { term: hours of worth per hour of anything }, stock (the
//     bank's pools at the split), acts, mobs, rent, queue }
//   acts['<skill>:<activityId>'] = { skill, activityId, tier, range: { min, max } | null, chance (lucky), succ,
//     real?: { n, l }, scrap?: { n, l } }, mobs['<taskId>'] = { chance, n, l }: a normal (n) and a lucky (l) task's
//   priced figures { hoursPerUnit (per unit of progress / per kill), hour: { term: hours of worth per hour of its
//   actions }, task: { term: hours of worth per completed task }, uses: { pool: units per unit of progress } }.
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
// The task queue's own rows ('q:rows', 'q:cut<k>', 'q:n:<id>', 'q:nl:<id>': which task types the queue can offer how
// often) are NOT in the worth. A row that is on the table has been offered: taking one of its options uses the row
// whichever is taken, so those rows price nothing between its options. What they charge a type per task is reported
// as `rent` (≥ 0 for a scarce type): on a track of the split, net of an average task = rent. The per-hour queue rows
// (the daily tools' caps, the Thank You credits in the credit pool) are in the worth: an hour of any task earns them.
//
// optionWorth(m, p, ctx, option, snap, o) -> { hours, worth, net, rent, parts, terms, notes, variant } | { unpriced }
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
//   A draw with no priced net (a quest visit, a type no track runs, a monster `usable` rejects: one you can't finish)
//   counts as no better than the kept option (`rest`: its probability), so gain is a lower bound in that respect.
//   null without the queue model (no ctx.taskQueue) or when the kept option has no net.

import { simulate } from './simulate.js';
import { taskProbes, walkEnv, TIME_PROBE } from './rates.js';
import { toPlayer } from './state.js';
import { activityNodes, bagKind, taskWalkPx, walkVigorXp } from './walking.js';
import { QUEUE } from './taskQueue.js';

/** The task queue's structural rows (taskQueue.queueAux): not part of an offered option's worth (see the header). */
export const QUEUE_ROW = /^q:(rows$|cut\d+$|n:|nl:)/;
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
    (fig[g] || (fig[g] = {}))[pr.mult] = { src: t.src, col: pricedColumn(call, id, prices) };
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
      if (h) hour[k] = h;
      if (tk) task[k] = tk;
    }
    const hoursPerUnit = 1 / (rho * pr.size), uses = {};
    if (src.uses) for (const pl in src.uses) if (src.uses[pl] > 0) uses[pl] = src.uses[pl] * hoursPerUnit;
    const f = { hoursPerUnit, hour, task, uses };
    const L = pr.lucky ? 'l' : 'n';
    if (src.kind === 'fight') (mobs[src.taskId] || (mobs[src.taskId] = { chance: pr.chance, range: pr.range }))[L] = f;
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
  return { t: fs.t, finish: fs.finish, prices, walk, time, stock: fs.stock || {}, rerollCredits: fs.rerollCredits || 0, acts, mobs, rent, queue: q ? { p: q.p, q: q.q, deadSkill: q.deadSkill } : null };
}

/** The plan's prices at the account's state now, and every task's priced figures (see the header). */
export function nowPrices(m, p, policy = {}, ctx = {}, opts = {}) {
  let walk = null;
  const pol = { ...(policy && policy.levers ? { levers: policy.levers } : {}), ...(policy && policy.questAt ? { questAt: policy.questAt } : {}) };
  const res = simulate(m, p, pol, ctx, {
    expected: false, ...(opts.maxSteps ? { maxSteps: opts.maxSteps } : {}),
    firstSplit: {
      tracks: (st, p2, m2, rctx) => {
        const w = walkEnv(m2, toPlayer(st, p2, true), rctx, null);
        walk = w ? { v: w.v, B: w.B } : null;
        return taskProbes(st, p2, m2, rctx);
      },
    },
  });
  const snap = snapshotOf(res.firstSplit, walk);
  if (snap.error && !res.firstSplit && res.blocking && res.blocking.length) snap.error += ' (' + res.blocking[0] + ')';
  return snap;
}

const LABEL = { xp: 'XP ', log: 'Log ', pool: 'Pool ', row: 'Row ' };
const labelOf = k => { const i = k.indexOf(':'); return i < 0 ? (k === 'luck' ? 'Luck XP' : k === 'gold' ? 'Gold' : k) : (LABEL[k.slice(0, i)] || '') + k.slice(i + 1); };
function result(hours, terms, rent, notes, variant, time) {
  for (const k in time) terms[k] = (terms[k] || 0) + hours * time[k];
  let worth = 0;
  for (const k in terms) worth += terms[k];
  const parts = Object.keys(terms).sort((a, b) => Math.abs(terms[b]) - Math.abs(terms[a])).map(k => ({ label: labelOf(k), hours: terms[k] }));
  parts.push({ label: 'Time', hours: -hours });
  return { hours, worth, net: worth - hours, rent: rent == null ? null : rent, parts, terms, notes, ...(variant ? { variant } : {}) };
}
const addFig = (terms, f, units, share) => {
  const h = units * f.hoursPerUnit;
  for (const k in f.hour) terms[k] = (terms[k] || 0) + h * f.hour[k];
  if (share > 0) for (const k in f.task) terms[k] = (terms[k] || 0) + share * f.task[k];
  return h;
};
export const OPTION_NOTES = Object.freeze({
  slay: 'not in the plan\'s model: a slay task\'s food, potions and ammo, and bank trips for its loot',
  loot: 'not in the plan\'s model: bank trips of Barter, Plunder and Bard tasks',
  node: 'the task\'s node is not on the map: no bank trips counted',
  noWalk: 'the plan has no map: no walking counted',
});

/** A task option's worth under the snapshot's prices (see the header). */
export function optionWorth(m, p, ctx, option, snap, o = {}) {
  if (!snap || snap.error || !snap.prices) return { unpriced: (snap && snap.error) || 'no plan prices yet' };
  const t = (option && option.task) || {}, lucky = t.lucky ? 'l' : 'n';
  const terms = {}, notes = [], stock = o.stock || snap.stock;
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
    const hours = walkOf(travel, addFig(terms, f, kills, 1));
    notes.push(OPTION_NOTES.slay);
    return result(hours, terms, snap.rent['mob:' + t.taskId], notes, null, snap.time);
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
  if (fed > 0) hours += addFig(terms, real, fed, fed / units);
  if (fed < units) hours += addFig(terms, scrap, units - fed, 1 - fed / units);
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
  return result(hours, terms, snap.rent['act:' + t.skill + ':' + t.activityId], notes, fed >= units ? (real && Object.keys(real.uses).length ? 'real' : null) : fed > 0 ? 'part-fed' : 'scrap', snap.time);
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

// The priced outcomes of one rolled option of a lane: [{ net, pr, type }] and the mass with no priced net, per
// snapshot and lane (the snapshot is immutable).
const atomMemo = new WeakMap();
export function rollAtoms(m, p, ctx, snap, lane) {
  let byLane = atomMemo.get(snap);
  if (!byLane) atomMemo.set(snap, byLane = {});
  if (byLane[lane]) return byLane[lane];
  const draw = lane === 'slay' ? snap.queue.q : snap.queue.p;
  const atoms = [];
  let rest = 1;
  const put = (type, pr, opt, o) => {
    const r = optionWorth(m, p, ctx, opt, snap, o);
    if (r.unpriced) return;
    atoms.push({ net: r.net, pr, type });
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
  return (byLane[lane] = { atoms, rest: Math.max(0, rest) });
}

/** Whether rerolling a row pays under the plan's prices (see the header). */
export function rerollGain(m, p, ctx, snap, { lane = 'skills', kept, best = kept, usable = null } = {}) {
  if (!snap || snap.error || !snap.queue || !(kept > -Infinity) || !(best > -Infinity)) return null;
  const { atoms, rest } = rollAtoms(m, p, ctx, snap, lane);
  // F: the chance one draw is no better than x; E[max(kept, X1, X2)] = kept F(kept)² + Σ_{x > kept} x (F(x)² − F(x⁻)²)
  let F = rest, expected = 0, out = rest;
  const above = [];
  for (const a of atoms) {
    if (usable && !usable(a.type)) { F += a.pr; out += a.pr; } else if (a.net <= kept) F += a.pr; else above.push(a);
  }
  expected = kept * F * F;
  for (const a of above) { const G = F + a.pr; expected += a.net * (G * G - F * F); F = G; }
  const credits = lane === 'slay' ? QUEUE.SLAY_REROLL_COST : QUEUE.REROLL_COST;
  const creditHours = (snap.prices.pool && snap.prices.pool['q:credits']) || 0;
  const gain = expected - best;
  return { expected, gain, credits, creditHours, pays: gain > credits * creditHours, rest: out };
}
