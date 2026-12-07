// Quests in the simulation: requirements, how long each quest takes, what it pays. Game data only (quests.json,
// items.json, nodes.json / paths.json through the model's map) and client constants; simulate.js runs them.
//
// Client rules (play.scapewatch.com bundle, the build in /mnt/project-files/data/game-data, read 7 Dec 2026):
//  - A quest is a list of steps done in order ("Unlike quests, the steps [of a treasure scroll] can be done in any
//    order"): 'visit' a node, 'kill' a monster (mobId = an encounter's taskId), 'raid' a dungeon (raidId; the
//    Fortress, raidId 'gauntlet', with a wave: "Hold the Fortress for N waves").
//  - Requirements (the quest panel's _requirementsMet): every levelRequirements level, every questRequirements quest
//    completed, totalLevelRequirement (the sum of the skill levels), questCountRequirement (quests completed) and every
//    unlockRequirements item owned (unmetQuestUnlockRequirements: the item's unlockType bucket in p.unlocks).
//  - MAX_ACTIVE_QUESTS 5. Begin and claim are messages sent from anywhere (quest_begin, quest_claim_reward).
//  - Rewards (quest_reward_claimed): rewards.xp per skill, rewards.items (gold and other items), rewards.unlocks (each
//    an unlock item, bucket by its unlockType: endState.BUCKETS) and rewards.rerollCredits. Alms perk
//    QUEST_XP_BONUS_TIERS: +25% quest XP at Alms 25, 50, 75 and 100 (QUEST_XP_BONUS_MAX 100%).
//  - The collection log: "Completed the quest: …" is an entry of the quests section (200), and each quest unlock one of
//    the quest_unlocks section (41). The Quest Cape (unlocks.questCape.quest_cape, +QUEST_CAPE_MOVE_SPEED_PCT 10% move
//    speed) is "Earned by completing every quest"; it is not a log entry.
//  - VIGOR_XP_PER_PIXELS 500: walking pays 1 Vigor XP per 500 map units.
//
// The model (the owner, 7 Dec: a quest step completes by travelling to its location, like a treasure scroll step):
//  - A quest is run as its own trip, from work and back to it, one quest at a time: walk to each step's place in order
//    (a visit: its node; a kill: the encounter's node; a dungeon or the Fortress: the raid's node), take one kill on
//    the monster's own fight track (rates.fightTrack: 1 / kills per hour, so the respawn of one kill cycle is in it),
//    one run on the dungeon's delve track (1 / runs per hour) or one Fortress run that reaches the wave (the fortify
//    track's run: its seconds; a run that ends sooner can't do the step).
//  - The walk is the extra travel of the trip, as a directed scroll trip's (scrolls.tripExtraPx, Ruling AP): with a and
//    b, where you leave work and where you go back to it, uniform over the work nodes,
//      E_a d(a, n_1) + Σ d(n_i, n_{i+1}) + E_b d(n_k, b) − E_{a,b} d(a, b)
//    map units (d: geo.dist, the game's walking path; teleport charges are not credited; ≥ 0 by the triangle
//    inequality), at the simulated player's move speed when the quest starts. No proximity radius is credited (only
//    treasure scrolls have one in the client).
//  - The rewards land when the last step is done (the app claims at once): the quest XP × (1 + the Alms quest bonus),
//    the gold, the unlocks, the log entries.
//  - What the game data leaves open (each an `unmodelled:` note in simulate's unknown): see NOTES below.

import { BUCKETS } from '../endState.js';

/** Alms perk: +25% quest XP at each of these Alms levels (client QUEST_XP_BONUS_TIERS), at most +100%. */
export const QUEST_XP_BONUS_TIERS = Object.freeze([25, 50, 75, 100]);
export const QUEST_XP_BONUS_PER = 0.25;
export const QUEST_XP_BONUS_MAX = 1;
/** Client MAX_ACTIVE_QUESTS. */
export const MAX_ACTIVE_QUESTS = 5;
/** Client VIGOR_XP_PER_PIXELS: walking pays 1 Vigor XP per this many map units. */
export const VIGOR_XP_PER_PIXELS = 500;
/** The quest cape's own key (unlocks.questCape.quest_cape). */
export const QUEST_CAPE_KEY = 'questCape:quest_cape';
/** The track id of a quest's walking (simulate.js gives it the time while the quest walks). */
export const QUEST_WALK = 'quest:walk';

const um = x => 'unmodelled: ' + x;
/** What the game data leaves open; simulate.js adds these to `unknown` when it runs a quest. */
export const NOTES = Object.freeze({
  kill: um('a quest kill step is one kill on the monster\'s fight track (the owner, 7 Dec; decided by the server, not provable from the client)'),
  bonus: um('quest reward XP gets the Alms quest bonus only (the owner, 7 Dec; decided by the server, not provable from the client)'),
  items: um('quest reward items (not valued yet)'),
  passing: um('quest steps done in passing by tasks at the step\'s node (the Quests lever routes tasks there); each quest is walked as its own trip, which costs at least as much'),
  scrapCoins: um('scrap coins from quests have no value in the model: they are virtual Scrap (client VIRTUAL_SCRAP_IDS), which the model already treats as unlimited'),
  raidWalk: um('a quest\'s dungeon or Fortress step walks to the raid\'s node first (whether a raid is entered from anywhere is not in the game data)'),
});

/** The Alms quest XP bonus at Alms level `alms` (0 … 1). */
export function questXpBonus(alms) {
  let b = 0;
  for (const l of QUEST_XP_BONUS_TIERS) if ((alms || 0) >= l) b += QUEST_XP_BONUS_PER;
  return Math.min(b, QUEST_XP_BONUS_MAX);
}

/** The own key of a quest's log entry. */
export const questKey = id => 'quest:' + id;
/** The own key of an unlock item (its unlockType's bucket), or null when the item has no bucket. */
export function unlockKey(m, itemId) {
  const it = m.items && m.items[itemId], b = it && BUCKETS[it.unlockType];
  return b ? b + ':' + itemId : null;
}

/**
 * The account's quest state from p.quests ({ active: { id: { currentStep } }, completed: [id] }): { done: Set,
 * step: { id: the next step to do } } for the quests in m.quests.
 */
export function questStateOf(m, p) {
  const known = new Set((m.quests || []).map(q => q.id));
  const qs = (p && p.quests) || {};
  const done = new Set((qs.completed || []).filter(id => known.has(id)));
  const step = {};
  for (const [id, a] of Object.entries(qs.active || {})) if (known.has(id) && !done.has(id)) step[id] = (a && a.currentStep) || 0;
  return { done, step };
}

/**
 * The requirements of quest q not met at state st (simulate's state: st.skills levels, st.own) with `done` the quests
 * completed: [text], empty when the quest can be started (the client's _requirementsMet).
 */
export function questMissing(m, q, st, done) {
  const out = [];
  const lv = s => (st.skills[s] && st.skills[s].level) || 1;
  for (const [s, l] of Object.entries(q.levelRequirements || {})) if (lv(s) < l) out.push(s + ' ' + l);
  for (const id of q.questRequirements || []) if (!done.has(id)) out.push('quest ' + id);
  if (q.totalLevelRequirement) {
    let tot = 0;
    for (const s in st.skills) tot += st.skills[s].level || 1;
    if (tot < q.totalLevelRequirement) out.push('total level ' + q.totalLevelRequirement);
  }
  if (q.questCountRequirement && done.size < q.questCountRequirement) out.push(q.questCountRequirement + ' quests done');
  for (const id of q.unlockRequirements || []) {
    const k = unlockKey(m, id);
    if (!k || !(st.own[k] >= 0.5)) out.push(id);
  }
  return out;
}

/**
 * Where each step of q from step `from` on takes place: [{ type, node, mobId?, raidId?, wave? }], or { missing }
 * when a step's place is not on the map.
 */
export function questLegs(m, q, from = 0) {
  const legs = [];
  const raids = (m.raids && m.raids.list) || [];
  for (const s of q.steps.slice(from)) {
    let node = null;
    if (s.type === 'visit') node = s.nodeId;
    else if (s.type === 'kill') { const e = (m.encounters || []).find(x => x.taskId === s.mobId); node = e && e.nodeId; }
    else if (s.type === 'raid') { const r = raids.find(x => x.id === s.raidId); node = r && r.nodeId; }
    else return { missing: 'quest ' + q.id + ': unknown step type ' + s.type };
    if (!node || !(m.nodesById && m.nodesById[node])) return { missing: 'quest ' + q.id + ': the place of a ' + s.type + ' step is not on the map' };
    legs.push({ type: s.type, node, mobId: s.mobId, raidId: s.raidId, wave: s.wave });
  }
  return legs;
}

// E_a d(a, n) over the work nodes W, both directions, cached per map and node set
const meanMemo = new WeakMap();
function meanTo(m, W, key, n, out) {
  let M = meanMemo.get(m.nodesById);
  if (!M) meanMemo.set(m.nodesById, M = new Map());
  const k = key + '\u0001' + n + (out ? '>' : '<');
  let v = M.get(k);
  if (v === undefined) {
    let s = 0;
    for (const a of W) s += out ? m.dist(n, a) : m.dist(a, n);
    M.set(k, v = s / W.length);
  }
  return v;
}
function meanWork(m, W, key) {
  let M = meanMemo.get(m.nodesById);
  if (!M) meanMemo.set(m.nodesById, M = new Map());
  const k = key + '\u0001*';
  let v = M.get(k);
  if (v === undefined) {
    let s = 0;
    for (const a of W) for (const b of W) s += m.dist(a, b);
    M.set(k, v = s / (W.length * W.length));
  }
  return v;
}

/**
 * The extra walk (map units) of a quest trip through `nodes` in order, leaving work and going back to it, with a and b
 * uniform over `workIds` (the header): E_a d(a, n_1) + Σ d(n_i, n_{i+1}) + E_b d(n_k, b) − E_{a,b} d(a, b), floored at
 * 0 (it is ≥ 0 by the triangle inequality; the floor is for round-off). null when no work node is on the map.
 */
export function questWalkPx(m, nodes, workIds) {
  const byId = m && m.nodesById;
  if (!byId || typeof m.dist !== 'function' || !nodes.length) return null;
  const W = [...new Set(workIds || [])].filter(id => byId[id]).sort();
  if (!W.length) return null;
  const key = W.join('\0');
  let px = meanTo(m, W, key, nodes[0], false) + meanTo(m, W, key, nodes[nodes.length - 1], true) - meanWork(m, W, key);
  for (let i = 1; i < nodes.length; i++) px += m.dist(nodes[i - 1], nodes[i]);
  return Math.max(0, px);
}

/**
 * The parts of the quest's time (simulate.js runs them in order, each its own stretch): the walk first ({ id:
 * QUEST_WALK, hours, px }), then each kill, dungeon or Fortress step in order ({ id: its track, hours, step }). The
 * walk is the whole trip's (questWalkPx); putting it first changes when within the quest a kill's XP lands, not the
 * quest's length. `env` = { work: [node ids], speed: map units per second, track: id => the track at this state (the
 * fight, delve and fortify tracks) }. Returns { segs, hours, px } or { missing: why it can't be done now }.
 */
export function questSegments(m, q, from, env) {
  const legs = questLegs(m, q, from);
  if (legs.missing) return legs;
  const segs = [];
  for (const l of legs) {
    if (l.type === 'visit') continue;
    let id, hours;
    if (l.type === 'kill') {
      id = 'fight:' + l.mobId;
      const t = env.track(id);
      if (!t || !t.known || !(t.src && t.src.killsPerHour > 0)) return { missing: 'quest ' + q.id + ': kill ' + l.mobId + (t && t.missing ? ' (' + t.missing + ')' : '') };
      hours = 1 / t.src.killsPerHour;
    } else if (l.raidId === 'gauntlet') {
      id = 'fortify';
      const t = env.track(id), r = t && t.known && t.src && t.src.kind === 'fortress' ? t.src : null;
      if (!r) return { missing: 'quest ' + q.id + ': Fortress ' + (l.wave || 0) + ' waves' + (t && t.missing ? ' (' + t.missing + ')' : ' (no Fortress run model)') };
      if (!(r.waves >= (l.wave || 0))) return { missing: 'quest ' + q.id + ': Fortress ' + l.wave + ' waves (the best run reaches ' + r.waves + ')' };
      hours = r.seconds / 3600;
    } else {
      id = 'delve:' + l.raidId;
      const t = env.track(id);
      if (!t || !t.known || !(t.src && t.src.runsPerHour > 0)) return { missing: 'quest ' + q.id + ': clear ' + l.raidId + ' dungeon' + (t && t.missing ? ' (' + t.missing + ')' : ' (no safe run)') };
      hours = 1 / t.src.runsPerHour;
    }
    segs.push({ id, hours, step: l.type === 'kill' ? 'kill ' + l.mobId : 'raid ' + l.raidId });
  }
  const px = questWalkPx(m, legs.map(l => l.node), env.work);
  if (px == null) return { missing: 'quest ' + q.id + ': no map node where the tracks work to cost the walk' };
  if (!(env.speed > 0)) return { missing: 'quest ' + q.id + ': no move speed' };
  const walkH = px / env.speed / 3600;
  if (walkH > 0) segs.unshift({ id: QUEST_WALK, hours: walkH, px });
  return { segs, hours: segs.reduce((a, s) => a + s.hours, 0), px };
}

/**
 * The walking track over a walk of `px` map units in `hours`: Vigor XP at 1 per VIGOR_XP_PER_PIXELS map units, no
 * drops (no src).
 */
export function walkTrack(px, hours) {
  const v = hours > 0 ? px / VIGOR_XP_PER_PIXELS / hours : 0;
  return { known: true, hours: 1, xp: v > 0 ? { vigor: v } : {}, luckXp: 0, gold: 0, drops: [] };
}

/**
 * What quest q pays at Alms level `alms`: { xp: { skill: XP with the Alms quest bonus }, gold, rerollCredits, items:
 * [{ itemId, quantity }] other than gold, unlocks: [itemId] }.
 */
export function questRewards(q, alms) {
  const rw = q.rewards || {}, b = 1 + questXpBonus(alms);
  const xp = {};
  for (const [s, x] of Object.entries(rw.xp || {})) if (x > 0) xp[s] = x * b;
  let gold = 0;
  const items = [];
  for (const it of rw.items || []) {
    if (it.itemId === 'gold') gold += it.quantity || 0;
    else items.push({ itemId: it.itemId, quantity: it.quantity || 1 });
  }
  return { xp, gold, rerollCredits: rw.rerollCredits || 0, items, unlocks: (rw.unlocks || []).slice() };
}
