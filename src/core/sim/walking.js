// Walking and banking on tasks: the time a task spends walking, from the game's rules and its map.
//
// Rules (client game.js constants and path code; checked against the owner's recorded actions, export of 7 Dec 2026,
// 8,166 timed actions: every gap below matched to about 1%):
//  - Walking speed is valuation.moveSpeed (the client's totalMovementSpeed: Vigor base 10 + (v + 1)(0.1 + 0.0005 v),
//    × (1 + move bonus)). Recorded: 12.27 px/s at Vigor 19 with a 0.75% move bonus (formula 12.28).
//  - A walk between two nodes goes node → its nearest bank → the bank-to-bank path → the other node's bank → node
//    (geo.js dist, the client's computeWaypoints). Recorded task-to-task gaps are dist / speed.
//  - BANKING_DEPOSIT_DURATION and BANKING_WITHDRAW_DURATION are 0: a bank visit costs only its walk.
//  - The bag holds INVENTORY_SLOTS (28) + SATCHEL_SLOTS_PER (4) per satchel. Raw and processed items are not
//    stackable (items.json), so each takes a slot.
//  - Gathering (a paired gathering skill: fish, mine, forage, invoke, farm): the bag fills one slot per item made;
//    when it is full the player walks to the node's nearest bank and back (2 × nearestBankDistance). Recorded: every
//    mid-task bank trip came after exactly 28 items (28 successes; fails make nothing). A task of quantity q makes q
//    items (progress is items: skilling.taskRatesKit), so it makes ceil(q / B) − 1 trips: the last bagful goes to the
//    bank on the walk to the next task, which passes a bank anyway.
//  - Processing with real input (cook, smith, craft, imbue, brew): the bag is filled with B raws at the bank, and
//    every action uses one, a failed one too. Recorded: every mid-task trip came after exactly 28 actions, whatever
//    the successes. A task of quantity q (progress = successes) takes A actions, A negative binomial (q successes at
//    chance s), so it makes ceil(A / B) − 1 trips; E[ceil(A / B)] = Σ_{k ≥ 0} P(A > kB), P(A > n) = P(Bin(n, s) < q).
//  - Scrap processing and Discover make and use no item that takes a slot: no trips (none recorded).
//  - Vigor XP: walking pays 1 Vigor XP per VIGOR_XP_PER_PIXELS (500) map units (quests.js), bank trips too.
// Which node a task is at (client display odds, server roll unproven: task-queue.md): among the nodes with the
// activity, node ∝ 1.25^lever (ctx.nodeLevers[skill][nodeId], 0 when not set).
//
// What is not modelled (the notes below say so where it applies):
//  - Bag use of Barter, Plunder and Bard: their loot mixes stackable and non-stackable items. Recorded Barter trips
//    came after 26 successes, Plunder's after 55 to 60: not derivable from the client. They get no trips (a lower
//    bound on their time).
//  - Monster loot in the bag on slay tasks: no bank trips on fights.
//  - A lucky task's 2x rewards: a lucky gathering action fills 2 slots per item of progress (the sim's makes count
//    them twice); a lucky processing action is taken to use one raw, as a normal one (unrecorded).
//  - The processing material-save chance: a saved raw is taken to change nothing in the bag (recorded at save 0 only).
//  - Back-to-back tasks at the same node keep the bag (changelog: "no longer waste a trip to the bank"); each task is
//    taken to start with an empty bag.
//  - Teleport crystals: no charges are spent on task walks yet.
//  - Task order: the walk to a task starts at the previous task's node. Until the queue model gives the order, the
//    previous task is taken to be another task of the same track (its node drawn from the same odds).

import { VIGOR_XP_PER_PIXELS } from './quests.js';

export const INVENTORY_SLOTS = 28, SATCHEL_SLOTS_PER = 4;
export const NODE_LEVER_BASE = 1.25;
const GATHER_BAG = new Set(['fish', 'mine', 'forage', 'invoke', 'farm']);
const PROCESS_BAG = new Set(['cook', 'smith', 'craft', 'imbue', 'brew']);
const LOOT_BAG = new Set(['barter', 'plunder', 'bard']);

export const WALK_NOTES = Object.freeze({
  loot: 'unmodelled: bank trips of Barter, Plunder and Bard tasks (their loot\'s bag use is not in the client; recorded Barter trips came every 26 successes): none counted',
  fightLoot: 'unmodelled: bank trips for monster loot on slay tasks: none counted',
  lucky: 'unmodelled: a lucky task\'s 2x rewards in the bag (gathering: 2 slots per item of progress; processing: one raw per action, as a normal task)',
  save: 'unmodelled: a saved processing raw is taken to leave the bag as a used one does (recorded at save chance 0 only)',
  sameNode: 'unmodelled: back-to-back tasks at the same node keep the bag; every task is taken to start with an empty bag',
  teleport: 'unmodelled: teleport crystal charges on task walks (none spent)',
  order: 'unmodelled: task order: the walk to a task starts at another task of the same track (until the queue model gives the order)',
  rollOrder: 'unmodelled: task order: tasks are done in the order the queue rolls them (no reordering by place): the walk is an upper bound on the best order\'s; the previous task is a draw from the last split\'s task mix',
  nodeOdds: 'unmodelled: a task\'s node ∝ 1.25^node lever (client display odds; the server roll is unproven)',
  unknownNode: 'unmodelled: a task whose activity is at no map node walks 0',
});

/** Bag slots with `satchels` satchels: INVENTORY_SLOTS + SATCHEL_SLOTS_PER each. */
export const bagSlots = satchels => INVENTORY_SLOTS + SATCHEL_SLOTS_PER * Math.max(0, satchels || 0);

/** How a skill's task uses the bag: 'gather', 'process' (real input), 'loot' (unknown) or null (no item in the bag). */
export function bagKind(skill, scrap) {
  if (GATHER_BAG.has(skill)) return 'gather';
  if (PROCESS_BAG.has(skill)) return scrap ? null : 'process';
  if (LOOT_BAG.has(skill)) return 'loot';
  return null;
}

/** Mid-task bank trips of a gathering task that puts `items` items in a bag of B slots: ceil(items / B) − 1. */
export function gatherTrips(items, B) {
  if (!(items > 0) || !(B > 0)) return 0;
  return Math.max(0, Math.ceil(items / B - 1e-9) - 1);
}

/**
 * Expected mid-task bank trips of a processing task of q successes at success chance s, a bag of B raws, every
 * action using one: E[ceil(A / B)] − 1, A the actions to the q-th success. E[ceil(A / B)] = Σ_{k ≥ 0} P(A > kB) and
 * P(A > n) = P(Bin(n, s) ≤ q − 1). Summed until the tail is below 1e-12 (it falls geometrically past n = q / s).
 */
export function processTrips(q, s, B) {
  q = Math.round(q);
  if (!(q > 0) || !(B > 0)) return 0;
  if (!(s > 0)) return Infinity;
  if (s >= 1) return gatherTrips(q, B);
  // P(Bin(n, s) ≤ q − 1) for n = B, 2B, …: the pmf of Bin(n, s) at 0..q−1, rebuilt per n in log space
  const lq = Math.log(1 - s), ls = Math.log(s);
  let sum = 1; // k = 0: P(A > 0) = 1
  for (let k = 1; ; k++) {
    const n = k * B;
    let tail;
    if (n < q) tail = 1;
    else {
      // Σ_{j<q} C(n, j) s^j (1−s)^{n−j}
      let acc = 0, lc = 0; // log C(n, j), built up from j = 0
      for (let j = 0; j < q; j++) {
        if (j > 0) lc += Math.log(n - j + 1) - Math.log(j);
        acc += Math.exp(lc + j * ls + (n - j) * lq);
      }
      tail = Math.min(1, acc);
    }
    sum += tail;
    if (n > q / s && tail < 1e-12) break;
    if (k > 1e6) break;
  }
  return Math.max(0, sum - 1);
}

// node index per model: activityId → [nodeId] (sorted), taskId → encounter node
const nodeIndex = new WeakMap();
function indexOf(m) {
  let ix = m.nodesById && nodeIndex.get(m.nodesById);
  if (ix) return ix;
  ix = { act: new Map(), enc: new Map() };
  const by = m.nodesById || {};
  for (const id of Object.keys(by).sort()) for (const a of by[id].activities || []) {
    const k = typeof a === 'string' ? a : a && (a.activityId || a.id);
    if (k) { const l = ix.act.get(k); if (l) l.push(id); else ix.act.set(k, [id]); }
  }
  for (const e of m.encounters || []) if (e.nodeId && !ix.enc.has(e.taskId)) ix.enc.set(e.taskId, e.nodeId);
  if (m.nodesById) nodeIndex.set(m.nodesById, ix);
  return ix;
}

/**
 * The nodes a skilling task of `activityId` can be at, with their odds: node ∝ NODE_LEVER_BASE^lever (levers:
 * { nodeId: lever } of the skill). → [{ id, p, bankPx }] (bankPx: the node's nearestBankDistance; a bank node 0), or [].
 */
export function activityNodes(m, activityId, levers) {
  const ids = indexOf(m).act.get(activityId) || [];
  const out = [];
  let z = 0;
  for (const id of ids) {
    const w = Math.pow(NODE_LEVER_BASE, (levers && levers[id]) || 0);
    const n = m.nodesById[id];
    out.push({ id, p: w, bankPx: n.type === 'bank' ? 0 : n.nearestBankDistance || 0 });
    z += w;
  }
  for (const o of out) o.p /= z;
  return out;
}

/** The node of a monster's slay task (its encounter's), as a one-node distribution, or []. */
export function encounterNodes(m, taskId) {
  const id = indexOf(m).enc.get(taskId), n = id && m.nodesById && m.nodesById[id];
  return n ? [{ id, p: 1, bankPx: n.type === 'bank' ? 0 : n.nearestBankDistance || 0 }] : [];
}

/** Expected walk (map units) from a node drawn from `from` to one drawn from `to` (independent draws; m.dist). */
export function expectedTravel(m, from, to) {
  let px = 0;
  for (const a of from) for (const b of to) if (a.id !== b.id) px += a.p * b.p * m.dist(a.id, b.id);
  return px;
}

/**
 * The walk of one task, in map units: { travel, bank, trips } (travel: from the previous task's node; bank: the
 * mid-task bank trips, 2 × the node's bank distance each, averaged over the node odds; trips: their expected count).
 * t = { m, nodes (activityNodes / encounterNodes), prev (the previous task's node distribution; default `nodes`),
 *       kind: bagKind, q (task quantity), qRange ([min, max]: the size's uniform roll, averaged over; else q), s (success
 *       chance), itemsPerProgress (1, or 2 on a lucky gathering task), B }.
 */
export function taskWalkPx(t) {
  const nodes = t.nodes || [];
  if (!nodes.length) return { travel: 0, bank: 0, trips: 0 };
  const travel = expectedTravel(t.m, t.prev || nodes, nodes);
  // the trips of a task of size q; with t.qRange = [min, max] (the game's roll, uniform over the integers) their mean
  const tripsAt = q => (t.kind === 'gather' ? gatherTrips(q * (t.itemsPerProgress || 1), t.B) : t.kind === 'process' ? processTrips(q, t.s, t.B) : 0);
  let trips = 0;
  if (t.kind === 'gather' || t.kind === 'process') {
    if (t.qRange && t.qRange[1] >= t.qRange[0]) {
      const [lo, hi] = t.qRange;
      for (let q = lo; q <= hi; q++) trips += tripsAt(q);
      trips /= hi - lo + 1;
    } else trips = tripsAt(t.q);
  }
  let bankPx = 0;
  for (const n of nodes) bankPx += n.p * n.bankPx;
  return { travel, bank: trips * 2 * bankPx, trips };
}

/** Vigor XP of a walk of px map units (1 per VIGOR_XP_PER_PIXELS). */
export const walkVigorXp = px => (px > 0 ? px / VIGOR_XP_PER_PIXELS : 0);

// Teleport crystals (items.json consumableType 'teleport', 5 charges each; client tooltip and R constants): with a
// charge of tier k active, a walk to the next task longer than TELEPORT_TIER_THRESHOLDS[k] (15,000 / 12,000 / 10,000
// map units, "the distance shown beside each task in your queue": geo.dist) spends one charge, highest tier first,
// and lands you at a random bank (T1), the destination's nearest bank (T2) or the destination (T3); you walk the rest.
// Recorded (export of 7 Dec): two T2-shaped teleports took the walk from the nearest bank plus 5.5 and 6.3 s; what
// the server spends on a teleport is not in the client (its animation is ~2.8 s: TELEPORT_IDLE_CYCLES), so the delay
// is a parameter (TELEPORT_DELAY_NOTE). Which bank T1 picks is not in the client: uniform over every bank is taken.
export const TELEPORT_THRESHOLD = Object.freeze({ 1: 15000, 2: 12000, 3: 10000 });
export const TELEPORT_DELAY_NOTE = 'unmodelled: the time a teleport takes on the server: TELEPORT_DELAY_SEC, the mean of the two recorded (5.54 and 6.27 s more than the walk from the landing bank)';
/** Seconds a teleport takes besides the walk after it: the mean of the two recorded (TELEPORT_DELAY_NOTE). */
export const TELEPORT_DELAY_SEC = (5.54 + 6.27) / 2;
/** The charge pool of teleport tier k: 'teleport:t<k>' (charges). */
export const teleportPool = k => 'teleport:t' + k;
export const TELEPORT_RANDOM_BANK_NOTE = 'unmodelled: a T1 crystal\'s random bank is taken to be uniform over every bank';
const bankMeans = new WeakMap();
function meanFromBanks(m, to) {
  let c = bankMeans.get(m.nodesById);
  if (!c) bankMeans.set(m.nodesById, c = { banks: Object.keys(m.nodesById).filter(id => m.nodesById[id].type === 'bank').sort(), by: new Map() });
  let v = c.by.get(to);
  if (v === undefined) { v = 0; for (const b of c.banks) v += m.dist(b, to); v = c.banks.length ? v / c.banks.length : 0; c.by.set(to, v); }
  return v;
}
/**
 * The expected walk from a node drawn from `from` to one drawn from `to` with a tier-`tier` charge active:
 * { px: map units walked, charges: charges spent per trip, teleports: the same (one charge a teleport) }.
 */
export function expectedTravelTeleport(m, from, to, tier) {
  const thr = TELEPORT_THRESHOLD[tier];
  let px = 0, charges = 0;
  for (const a of from) for (const b of to) {
    if (a.id === b.id) continue;
    const d = m.dist(a.id, b.id), w = a.p * b.p;
    if (!thr || d <= thr) { px += w * d; continue; }
    charges += w;
    px += w * (tier === 3 ? 0 : tier === 2 ? b.bankPx : meanFromBanks(m, b.id));
  }
  return { px, charges, teleports: charges };
}

// Movement potions on task walks (R.MOVEMENT_POTION_LOOKUP; movePotions.js): a potion adds its speedMultiplier to the
// move bonus while it has charges, one charge per map unit walked. A skilling track walks a share w of its time
// (src.walk.share) at speed v0; on the potion it walks at v, so an hour of the plain track's work takes
// (1 − w) + w · v0 / v hours and every per-hour figure is the plain one × k = 1 / ((1 − w) + w · v0 / v). The potion
// is drawn at (map units walked per hour) / duration from each of its pools (a banked potion, or an (Unf) potion and
// a Jar of Sweat finished on the spot: Steven, instant).
/**
 * The potion variant of a skilling track t (src.walk) at plain speed v0: pot = { potion, brewed, pools, v, duration }
 * (movePotions.potionForRate). → a new track, its src.potionWalk = { potion, brewed }, or null when t doesn't walk.
 */
export function walkPotionTrack(t, v0, pot) {
  const w = t && t.known && t.src && t.src.walk;
  if (!w || !(w.pxPerHour > 0) || !(v0 > 0) || !(pot && pot.v > 0 && pot.duration > 0)) return null;
  const k = 1 / ((1 - w.share) + w.share * v0 / pot.v);
  const out = scaleTrack(t, k), src = out.src;
  const px = w.pxPerHour * k, use = px / pot.duration;
  src.uses = src.uses ? { ...src.uses } : {};
  for (const pl of pot.pools) src.uses[pl] = (src.uses[pl] || 0) + use;
  src.walk = { ...w, pxPerHour: px, share: w.share * (v0 / pot.v) * k, v: pot.v };
  src.potionWalk = { potion: pot.potion, brewed: !!pot.brewed };
  return out;
}

/**
 * Track t with every per-hour figure × k (the same work, a task taking 1 / k of the time): xp, luckXp, gold, drops'
 * perHour, and in src every field named '…PerHour' (a number, an array or a { key: number } map), makes and uses, and
 * src.walk.pxPerHour. Per-task and per-kill figures (taskLuckXp, taskSize, rollsPerKill…) are kept. src.stamp is left
 * as it is (it has its own time).
 */
export function scaleTrack(t, k) {
  const sc = o => { const r = {}; for (const x in o) r[x] = o[x] * k; return r; };
  const src = { ...t.src };
  for (const f of Object.keys(src)) {
    if (!(f.endsWith('PerHour') || f === 'makes' || f === 'uses' || f === 'drain')) continue;
    const v = src[f];
    if (typeof v === 'number') src[f] = v * k;
    else if (Array.isArray(v)) src[f] = v.map(x => x * k);
    else if (v && typeof v === 'object') src[f] = sc(v);
  }
  if (src.walk) src.walk = { ...src.walk, pxPerHour: src.walk.pxPerHour * k };
  return { ...t, xp: sc(t.xp || {}), luckXp: (t.luckXp || 0) * k, gold: (t.gold || 0) * k, drops: (t.drops || []).map(d => ({ ...d, perHour: d.perHour * k })), src };
}

/** Tasks per hour of a task track: a skilling track's tasksPerHour, a fight's slayTasksPerHour; else null. */
export const tasksPerHourOf = t => (t && t.src ? (t.src.kind === 'skill' ? t.src.tasksPerHour : t.src.kind === 'fight' ? t.src.slayTasksPerHour : null) : null);

/**
 * Track t with the walk to each task `travelPx` map units (in place of src.walk.travelPx; a fight, which rates.js gives
 * no walk, gets one at speed v): a task's time grows by the difference at the walk's speed, so every per-hour figure is
 * × k = T / (T + Δ), T the hours of a task now; the walk's Vigor XP is the new walk's; src.stamp (the same tasks, all
 * lucky) gets the same walk. null when t has no tasks per hour.
 */
export function retravelTrack(t, travelPx, v, extraSec = 0, bankTripDelta = 0) {
  const tph = tasksPerHourOf(t);
  if (!(tph > 0) || !(travelPx >= 0)) return null;
  const w0 = t.src.walk || { pxPerHour: 0, share: 0, tripsPerTask: 0, travelPx: 0, v };
  if (!(w0.v > 0)) return null;
  // bankTripDelta: map units a bank trip walks more (or less) than the track's own mean over its nodes (a node group's)
  const trips = w0.tripsPerTask || 0, dPx = travelPx - (w0.travelPx || 0) + trips * (bankTripDelta - (w0.bankTripDelta || 0));
  const T = 1 / tph, dT = dPx / w0.v / 3600 + (extraSec - (w0.extraSec || 0)) / 3600, k = T / (T + dT);
  const out = scaleTrack(t, k), src = out.src;
  const pxTask = w0.pxPerHour / tph + dPx, px = pxTask * tph * k;
  out.xp = { ...out.xp };
  const vig = (out.xp.vigor || 0) - walkVigorXp(w0.pxPerHour) * k + walkVigorXp(px);
  if (Math.abs(vig) > 1e-12) out.xp.vigor = vig; else delete out.xp.vigor;
  src.walk = { ...w0, pxPerHour: px, share: (pxTask / w0.v / 3600) / (T + dT), travelPx, extraSec, bankTripDelta };
  if (t.src.stamp) { const s2 = retravelTrack(t.src.stamp, travelPx, v, extraSec, bankTripDelta); if (s2) src.stamp = s2; }
  return out;
}

// Picks that see the node (Steven, 7 Dec: "picking tasks by value and distance"): the game shows each option's place,
// so a row's pick can turn down a far one. An activity's nodes are split into groups by the time a task there takes
// in walking (the walk in from the queue order and its bank trips), each group a draw type of its own (its mass: the
// node odds' sum) with its own walk, so the queue's LP prices near and far options apart. Telling only the groups
// apart, not every node, is a restriction of the picks (a sound inner set: every plan can be played); NODE_GROUP_NOTE.
export const NODE_GROUP_NOTE = 'unmodelled: a pick tells an activity\'s nodes apart only by group (near / far by walk time), not node by node';
/**
 * Split nodes [{ id, p, bankPx }] into at most K groups of about equal mass by cost(node) (ascending) →
 * [{ key: 'g<j>', mass, nodes (p renormalised within the group) }]; one group when K ≤ 1 or a single node.
 */
export function nodeGroups(ns, cost, K) {
  if (!(K > 1) || ns.length < 2) return [{ key: 'g0', mass: 1, nodes: ns.map(n => ({ ...n })) }];
  const xs = ns.map(n => ({ n, c: cost(n) })).sort((a, b) => a.c - b.c || (a.n.id < b.n.id ? -1 : 1));
  const tot = xs.reduce((z, x) => z + x.n.p, 0), groups = [];
  let cum = 0;
  for (const x of xs) {
    const j = Math.min(K - 1, Math.floor(((cum + x.n.p / 2) / tot) * K));
    cum += x.n.p;
    (groups[j] || (groups[j] = [])).push(x.n);
  }
  return groups.filter(Boolean).map((g, j) => {
    const mass = g.reduce((z, n) => z + n.p, 0);
    return { key: 'g' + j, mass: mass / tot, nodes: g.map(n => ({ ...n, p: n.p / mass })) };
  });
}

/**
 * The previous task's node distribution when tasks are done in the order the queue rolled them (no reordering): the
 * split's tasks mixed by how many of each it does. shares { id: hours share }, tracks { id: track }, nodesOf(track) →
 * [{ id, p, bankPx }] → [{ id, p, bankPx }] (summed per node), or [] with no task.
 */
export function taskMixNodes(shares, tracks, nodesOf) {
  const acc = new Map();
  let z = 0;
  for (const id of Object.keys(shares || {}).sort()) {
    const s = shares[id], t = tracks[id], n = s > 0 && t && t.known ? s * (tasksPerHourOf(t) || 0) : 0;
    if (!(n > 0)) continue;
    const ns = nodesOf(t);
    if (!ns || !ns.length) continue;
    for (const x of ns) { const e = acc.get(x.id); if (e) e.p += n * x.p; else acc.set(x.id, { id: x.id, p: n * x.p, bankPx: x.bankPx }); }
    z += n;
  }
  if (!(z > 0)) return [];
  const out = [...acc.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const x of out) x.p /= z;
  return out;
}

/** Mean walk from a node drawn from `from` to each node id: a function id → map units (memoised per call). */
export function meanFrom(m, from) {
  const memo = new Map();
  return id => {
    let v = memo.get(id);
    if (v === undefined) { v = 0; for (const a of from) if (a.id !== id) v += a.p * m.dist(a.id, id); memo.set(id, v); }
    return v;
  };
}

/** The id of track id's variant on a movement potion: '<id>:walk:<potion>' (':brew' when finished on the spot). */
export const walkPotionId = (id, pot) => id + ':walk:' + pot.potion + (pot.brewed ? ':brew' : '');

// Queue order by place (Steven: the player, or the tool, is always there and can reorder the queue's rows freely;
// taskQueue.js task_queue_reorder). Every task the queue rolls is still done, so only the order changes the walk.
// Batched tour order, a policy the player can always follow, and whose expected walk is exact:
//  - the H ≤ R oldest rows (R: queue rows, taskQueue.queueRowCount) form a batch; their nodes are H independent draws
//    from the split's task mix (taskMixNodes: rows are rolled and picked independently of one another);
//  - a batch is walked in a fixed tour order of the map's nodes (nodeTour), the next batch (the rows rolled meanwhile,
//    held below it) after it; with `zigzag` every second batch is walked backwards (it starts where the last ended).
// With the mix in tour order, p_i its odds, P_i = Σ_{k<i} p_k, a batch walks i → j (i before j) exactly when it holds
// i and j and nothing strictly between: (1−q)^H − (1−q−p_i)^H − (1−q−p_j)^H + (1−q−p_i−p_j)^H, q = P_j − P_{i+1}
// (repeats of a node are walked 0). Its first node is j with P(min = j) = (1−P_j)^H − (1−P_j−p_j)^H, its last i with
// P(max = i) = (P_i+p_i)^H − P_i^H, and batches are independent, so the walk into a batch's first node is exact too.
// H = 1 is the rolled order (expectedTravel from the mix); H and zigzag are chosen for the least expected time a task.
// Any tour gives an exact, feasible bound; a better tour (or a smarter policy, e.g. choosing each next row by place)
// can only lower it: QUEUE_ORDER_NOTE.
export const QUEUE_ORDER_NOTE = 'unmodelled: queue rows are walked in batches in a fixed tour order of the map (an upper bound on the best reordering: a row-by-row choice by place can walk less)';

/** An open tour over node ids: nearest neighbour from the node farthest from the rest, then 2-opt (m.dist). */
export function nodeTour(m, ids) {
  const n = ids.length;
  if (n <= 2) return ids.slice();
  const d = (a, b) => m.dist(a, b);
  let start = ids[0], far = -1;
  for (const a of ids) { let s = 0; for (const b of ids) s += d(a, b); if (s > far) { far = s; start = a; } }
  const left = new Set(ids), t = [start];
  left.delete(start);
  while (left.size) {
    const a = t[t.length - 1];
    let best = null, bd = Infinity;
    for (const b of left) { const v = d(a, b); if (v < bd || (v === bd && b < best)) { bd = v; best = b; } }
    t.push(best); left.delete(best);
  }
  // 2-opt on the open path: reverse t[i..j] when d(t[i−1], t[j]) + d(t[i], t[j+1]) is shorter
  for (let pass = 0, better = true; better && pass < 50; pass++) {
    better = false;
    for (let i = 1; i < n - 1; i++) for (let j = i + 1; j < n; j++) {
      const before = d(t[i - 1], t[i]) + (j + 1 < n ? d(t[j], t[j + 1]) : 0);
      const after = d(t[i - 1], t[j]) + (j + 1 < n ? d(t[i], t[j + 1]) : 0);
      if (after < before - 1e-9) { for (let a = i, b = j; a < b; a++, b--) { const x = t[a]; t[a] = t[b]; t[b] = x; } better = true; }
    }
  }
  return t;
}

/**
 * The batched tour order's walk (see above): mix [{ id, p }] (the split's task mix), R (queue rows), pair(a, b) →
 * [px, charges] (the walk a → b), score(px, charges) → the cost a task's walk is chosen by (seconds), tour (node ids:
 * the mix's order; default nodeTour), extra (node ids outside the mix to price too). → { H, zigzag, px, charges (per task), at: Map id → [px, charges] (the expected
 * walk into a task at that node) }. fix { H, zigzag } (tests): only that policy.
 */
export function batchOrderTravel(m, mix, R, pair, score, tour, extra, fix) {
  const pos = new Map((tour || nodeTour(m, [...new Set([...mix.map(x => x.id), ...(extra || [])])].sort())).map((id, i) => [id, i]));
  const xs = mix.filter(x => x.p > 0 && pos.has(x.id)).sort((a, b) => pos.get(a.id) - pos.get(b.id));
  const N = xs.length, p = xs.map(x => x.p), P = new Float64Array(N + 1);
  for (let i = 0; i < N; i++) P[i + 1] = P[i] + p[i];
  const tot = P[N];
  for (let i = 0; i < N; i++) p[i] /= tot;
  for (let i = 0; i <= N; i++) P[i] /= tot;
  const C = [];
  for (let i = 0; i < N; i++) { C.push([]); for (let j = 0; j < N; j++) C[i].push(i === j ? [0, 0] : pair(xs[i].id, xs[j].id)); }
  let best = null;
  for (let H = 1; H <= Math.max(1, R); H++) {
    if (fix && fix.H !== H) continue;
    const pw = x => (x > 0 ? Math.pow(x, H) : 0);
    const minP = new Float64Array(N), maxP = new Float64Array(N);
    for (let j = 0; j < N; j++) { minP[j] = pw(1 - P[j]) - pw(1 - P[j] - p[j]); maxP[j] = pw(P[j] + p[j]) - pw(P[j]); }
    // within a batch: into j walking forwards (asc), into i walking backwards (desc)
    const asc = xs.map(() => [0, 0]), desc = xs.map(() => [0, 0]);
    for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) {
      const q = P[j] - P[i + 1], pc = pw(1 - q) - pw(1 - q - p[i]) - pw(1 - q - p[j]) + pw(1 - q - p[i] - p[j]);
      if (!(pc > 0)) continue;
      asc[j][0] += pc * C[i][j][0]; asc[j][1] += pc * C[i][j][1];
      desc[i][0] += pc * C[j][i][0]; desc[i][1] += pc * C[j][i][1];
    }
    const link = (wFrom, wTo) => xs.map((_, j) => { let a = 0, b = 0; for (let i = 0; i < N; i++) if (wFrom[i] > 0) { a += wFrom[i] * C[i][j][0]; b += wFrom[i] * C[i][j][1]; } return [wTo[j] * a, wTo[j] * b]; });
    const fwd = link(maxP, minP); // last (max) of a forward batch → first (min) of the next
    const zA = link(minP, minP), zD = link(maxP, maxP); // backwards batch ends at its min; forwards at its max
    const opts = [
      { zigzag: false, inc: xs.map((_, j) => [asc[j][0] + fwd[j][0], asc[j][1] + fwd[j][1]]), per: H },
      { zigzag: true, inc: xs.map((_, j) => [asc[j][0] + zA[j][0] + desc[j][0] + zD[j][0], asc[j][1] + zA[j][1] + desc[j][1] + zD[j][1]]), per: 2 * H },
    ];
    for (const o of opts) {
      if (fix && fix.zigzag !== undefined && fix.zigzag !== o.zigzag) continue;
      let px = 0, ch = 0;
      for (const v of o.inc) { px += v[0]; ch += v[1]; }
      px /= o.per; ch /= o.per;
      const s = score(px, ch);
      if (!best || s < best.s - 1e-9) best = { s, H, zigzag: o.zigzag, px, charges: ch, inc: o.inc, per: o.per };
    }
  }
  const at = new Map();
  xs.forEach((x, j) => { const w = best.per * p[j]; at.set(x.id, w > 0 ? [best.inc[j][0] / w, best.inc[j][1] / w] : [0, 0]); });
  // A node the mix doesn't hold (a track with no time yet): the walk into a task there as its share → 0 (the limit of
  // the formula above). With it in a batch, the other H − 1 rows are draws from the mix: walking forwards its
  // predecessor is the last of them before it, i with (1 − (P_x − P_{i+1}))^{H−1} − (1 − (P_x − P_i))^{H−1}, or, with
  // none before it ((1 − P_x)^{H−1}), the previous batch's last; backwards the same from the other end.
  const H = best.H, pw = (x, k) => (k === 0 ? 1 : x > 0 ? Math.pow(x, k) : 0);
  const minP = xs.map((_, j) => pw(1 - P[j], H) - pw(1 - P[j] - p[j], H)), maxP = xs.map((_, j) => pw(P[j] + p[j], H) - pw(P[j], H));
  for (const id of extra || []) {
    if (at.has(id) || !pos.has(id)) continue;
    const k = pos.get(id);
    let b = 0; // mix entries before the node in the tour: xs[0..b)
    while (b < N && pos.get(xs[b].id) < k) b++;
    const Px = P[b], c = i => pair(xs[i].id, id);
    const fromLast = w => { let a = 0, z = 0; for (let i = 0; i < N; i++) if (w[i] > 0) { const v = c(i); a += w[i] * v[0]; z += w[i] * v[1]; } return [a, z]; };
    // forwards: predecessor before it, else the previous batch's end (its max, or with zigzag the backwards batch's min)
    let fa = 0, fz = 0;
    for (let i = 0; i < b; i++) { const w = pw(1 - (Px - P[i + 1]), H - 1) - pw(1 - (Px - P[i]), H - 1); if (w > 0) { const v = c(i); fa += w * v[0]; fz += w * v[1]; } }
    const none = pw(1 - Px, H - 1), lf = fromLast(best.zigzag ? minP : maxP);
    fa += none * lf[0]; fz += none * lf[1];
    if (!best.zigzag) { at.set(id, [fa, fz]); continue; }
    // backwards: predecessor the first of them after it, else the forwards batch's end (its max)
    let ba = 0, bz = 0;
    const after = 1 - Px;
    for (let i = b; i < N; i++) { const w = pw(1 - (P[i] - Px), H - 1) - pw(1 - (P[i] + p[i] - Px), H - 1); if (w > 0) { const v = c(i); ba += w * v[0]; bz += w * v[1]; } }
    const nb = pw(1 - after, H - 1), lb = fromLast(maxP);
    ba += nb * lb[0]; bz += nb * lb[1];
    at.set(id, [(fa + ba) / 2, (fz + bz) / 2]);
  }
  return { H: best.H, zigzag: best.zigzag, px: best.px, charges: best.charges, at };
}

// Which charge fires when several tiers are held: the lowest tier whose threshold the walk passes (T3 past 10,000,
// T2 past 12,000, T1 past 15,000), each tier with its own charges. The client's getTeleportPlan shows only the head
// stack, so the choice is the server's; Steven (7 Dec) and the recorded walks agree: the two T2-shaped trips were
// 12,186 and 13,609 map units (T1 also held, not fired), the two teleported trips past 15,000 fit a bank other than
// the destination's (T1). TELEPORT_TIER_NOTE.
export const TELEPORT_TIER_NOTE = 'unmodelled: with several teleport tiers held, the lowest tier whose threshold a walk passes fires (Steven and the recorded walks; the client only shows the head stack)';
/** The tier that fires on a walk of d map units with the tiers `held` (a set of 1..3): the lowest that d passes, or 0. */
export function firingTier(d, held) {
  for (const k of [1, 2, 3]) if (held.has(k) && d > TELEPORT_THRESHOLD[k]) return k;
  return 0;
}
/**
 * The walk a → b as [px, charges] with the teleport tiers `held` (a Set; empty: none), as expectedTravelTeleport;
 * with `only` = k, [1, 0] when tier k fires on it and [0, 0] otherwise (to count each tier's charges).
 */
export function pairTravel(m, held, only) {
  const h = held instanceof Set ? held : new Set(held ? [held] : []);
  return (a, b) => {
    if (a === b) return [0, 0];
    const d = m.dist(a, b), k = firingTier(d, h);
    if (only) return [k === only ? 1 : 0, 0];
    if (!k) return [d, 0];
    const n = m.nodesById[b];
    return [k === 3 ? 0 : k === 2 ? (n.type === 'bank' ? 0 : n.nearestBankDistance || 0) : meanFromBanks(m, b), 1];
  };
}
