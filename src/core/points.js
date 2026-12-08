// Point planners.
//  - planSkillLevers: the shared pool (skill levers, Quests, Luck). Minimises estimated hours to finish.
//  - planSkillInternals: one skill's own pool (activity weight / quantity, location weight). Minimises seconds per XP,
//    counting task time, walking between tasks and bank trips.
// Lever weight = 1.25^points. Shared pool cost 25*(2^|p|-1), skill pool 5*(2^|p|-1). Lowering refunds, so the budget
// is what the current levers cost plus the unspent credits.

import { R } from './rules.js';

export const LEVER_MIN = -5, LEVER_MAX = 5, PROCESSING_LEVER_MIN = -3;
export const leverCost = p => 25 * (Math.pow(2, Math.abs(p)) - 1);
export const innerCost = p => 5 * (Math.pow(2, Math.abs(p)) - 1);
const W = p => Math.pow(1.25, p);

export const LUCK = { base: 0.005, perLever: 0.002, perLevel: 0.0001, max: 0.05 };
// Luck XP per hour from lucky tasks ÷ (lucky chance × XP per hour trained): a lucky task's Luck XP is its doubled XP
// (rules R.LUCK_TASK_XP_MULT) over about a normal task's time.
const LUCKY_LUCK = R.LUCK_TASK_XP_MULT;
export const luckChance = (lever, luckLevel = 1) => Math.min(LUCK.max, LUCK.base + LUCK.perLever * lever + LUCK.perLevel * luckLevel + (luckLevel >= 99 ? 0.0001 : 0));

/**
 * current: { skill|'quests'|'luck': points }
 * hoursLeft: { skill: hours }  (skills not listed / not finite are kept as they are)
 * free: unspent shared credits; locked: { key: true }
 * quests: { remainingSteps, tasksPerHour, skillOptionsPerRow, unlockValue } — unlockValue = hours saved per hour
 *         that quests finish sooner (their XP, lamps and unlocks arrive earlier)
 * luckLevel: Luck skill level
 */
// gold (optional): { left: gold still needed for Alms 99, perHour: { skill: gold/h while doing that skill's tasks },
//   base: gold/h from everything else (kills, quests), skillShare: share of play spent on skill tasks }.
// Alms rises in parallel from that gold, so the finish time is the later of skills and Alms.
export function planSkillLevers({ current, hoursLeft, free, locked = {}, quests = null, luckLevel = 1, mismatchWeight = 0.5, gold = null, luck = null }) {
  const keys = Object.keys(current);
  const budget = keys.reduce((s, k) => s + leverCost(current[k] || 0), 0) + (free || 0);
  const isSkill = k => k !== 'quests' && k !== 'luck';
  const tunableSkill = k => isSkill(k) && !locked[k] && k in hoursLeft && isFinite(hoursLeft[k]);
  const skillKeys = keys.filter(k => isSkill(k) && k in hoursLeft && isFinite(hoursLeft[k]));
  const tune = keys.filter(k => !locked[k] && (tunableSkill(k) || (k === 'luck') || (k === 'quests' && quests && quests.remainingSteps > 0)));
  const Htot = skillKeys.reduce((s, k) => s + Math.max(0, hoursLeft[k]), 0);
  const want = {};
  for (const k of skillKeys) want[k] = Htot > 0 ? Math.max(0, hoursLeft[k]) / Htot : 0;

  const parts = t => {
    const zs = skillKeys.reduce((s, k) => s + W(t[k] || 0), 0);
    let chi = 0;
    for (const k of skillKeys) { const sh = W(t[k] || 0) / zs; chi += (sh - want[k]) * (sh - want[k]) / Math.max(want[k], 0.01); }
    const c = luckChance(t.luck || 0, luckLevel);
    const skillHours = Htot * (1 + mismatchWeight * chi) / (1 + c);
    let questHours = 0, qShare = 0, stepsPerHour = 0;
    if (quests && quests.remainingSteps > 0 && 'quests' in t) {
      const zAll = keys.filter(isSkill).reduce((s, k) => s + W(t[k] || 0), 0) + W(t.quests);
      qShare = W(t.quests) / zAll;
      stepsPerHour = (quests.tasksPerHour || 2) * (1 - Math.pow(1 - qShare, quests.skillOptionsPerRow || 2));
      questHours = (quests.unlockValue || 0) * quests.remainingSteps / Math.max(stepsPerHour, 1e-6);
    }
    let almsHours = 0, goldPerHour = 0;
    if (gold && gold.left > 0) {
      const zr = keys.filter(isSkill).reduce((s2, k) => s2 + W(t[k] || 0), 0);
      for (const [k, g] of Object.entries(gold.perHour || {})) if (k in t) goldPerHour += (gold.skillShare || 0.8) * W(t[k] || 0) / zr * g;
      goldPerHour += gold.base || 0;
      // gold arrives alongside the rest of the game; what Alms still lacks then is farmed at the end-game gold rate
      const during = goldPerHour * (gold.gameHours || 0);
      almsHours = gold.endRate > 0 && gold.gameHours > 0 && during < gold.left ? gold.gameHours + (gold.left - during) / gold.endRate : (goldPerHour > 0 ? gold.left / goldPerHour : Infinity);
    }
    // Luck levels from lucky tasks: a lucky task pays Luck its full doubled XP (tips.json "XP from a Lucky task also
    // grants Luck XP"; 2x XP) and takes about a normal task's time (changelog v0.9.87: no double speed), so Luck gets
    // 2 × chance × the XP per hour you're training (LUCKY_LUCK). The chance grows over the game (Luck
    // level, luck unlocks, telescopes, lucky tools), so the game's own training is counted at the average of now and
    // the end; whatever Luck is still missing after that is trained at the end-game chance and rate.
    // luck: { left, xpPerHour, extra, inCap, gameHours, endExtra, endRate }
    let luckHours = 0;
    if (luck && luck.left > 0) {
      const cNow = Math.min(LUCK.max, LUCK.base + LUCK.perLever * (t.luck || 0) + LUCK.perLevel * luckLevel + (luck.inCap || 0)) + (luck.extra || 0);
      if (luck.endRate > 0 && luck.gameHours > 0) {
        const cEnd = Math.min(LUCK.max, LUCK.base + LUCK.perLever * (t.luck || 0) + 0.0121 + 0.016) + (luck.endExtra || 0);
        const cAvg = (cNow + cEnd) / 2;
        const during = LUCKY_LUCK * cAvg * luck.xpPerHour * luck.gameHours;
        luckHours = during >= luck.left ? luck.left / Math.max(1e-9, LUCKY_LUCK * cAvg * luck.xpPerHour) : luck.gameHours + (luck.left - during) / (LUCKY_LUCK * cEnd * luck.endRate);
      } else luckHours = luck.left / Math.max(1e-9, LUCKY_LUCK * cNow * luck.xpPerHour);
    }
    const finish = Math.max(skillHours + questHours, almsHours, luckHours);
    // tiny tie-break so improvements on the non-binding side still count a little
    return { J: finish + 0.01 * (skillHours + questHours + almsHours + luckHours - finish), skillHours, questHours, almsHours, luckHours, goldPerHour, luck: c, qShare, stepsPerHour, chi };
  };
  const spent = t => keys.reduce((s, k) => s + leverCost(t[k] || 0), 0);

  const target = { ...current };
  // No quest you can do right now leads to an unlock (or none can be done at all): finishing them sooner saves nothing
  // (XP and items are the same whenever they arrive), so quest points
  // go back to 0 and their credits are spent on skills instead. They come back once a quest opens up.
  if ('quests' in target && !locked.quests && !(quests && quests.remainingSteps > 0 && (quests.unlockValue ?? 1) > 0)) target.quests = 0; // 0 is free; going negative costs credits too
  let cur = parts(target);
  for (let iter = 0; iter < 400; iter++) {
    let best = null;
    const base = spent(target);
    for (const k of tune) for (const d of [1, -1]) {
      const v = (target[k] || 0) + d;
      if (v < LEVER_MIN || v > LEVER_MAX) continue;
      const t2 = { ...target, [k]: v };
      const c = spent(t2);
      if (c > budget) continue;
      const r = parts(t2);
      const gain = cur.J - r.J;
      if (gain <= 1e-9) continue;
      const dc = c - base;
      const score = dc <= 0 ? Infinity : gain / dc;
      if (!best || score > best.score || (score === best.score && gain > best.gain)) best = { k, v, r, score, gain };
    }
    if (!best) break;
    target[best.k] = best.v; cur = best.r;
  }
  return { target, budget, used: spent(target), want, now: parts(current), plan: cur };
}

/**
 * One skill's own levers.
 * sd: activitiesData[skill]; acts: { activityId: { weight, quantity } }; nodeW: { nodeId: points }
 * nodes: [{ id, nearestBankDistance, activities: [ids] }]
 * rate(activity) → { secPerProgress, xpPerProgress } or null when not unlocked
 * travel(nodeId) → average px walked to reach this node from the previous task
 * speed: px/s; invSize: items per bank trip; free: unspent credits of this skill; locked: { 'a:id:weight'|'a:id:quantity'|'n:id': true }
 */
// perTaskXp: value every finished task brings regardless of size (reroll + skill credit, another queue row that may
// hold a quest step), in this skill's XP. It is what makes huge task quantities not automatically best.
export function planSkillInternals({ sd, acts = {}, nodeW = {}, nodes = [], rate, travel, speed, invSize = 28, free = 0, locked = {}, perTaskXp = 0, nodeFree = () => 0 }) {
  // Bank diaries: a bank's diary tier makes that many points on each nearby location's lever free.
  const nodeCost = (id, v) => { const a = Math.abs(v || 0), f = Math.min(a, Math.max(0, nodeFree(id) || 0)); return innerCost(a) - innerCost(f); };
  const processing = sd.type === 'processing';
  const min = processing ? PROCESSING_LEVER_MIN : LEVER_MIN;
  const eligible = (sd.activities || []).map(a => ({ a, r: rate(a) })).filter(x => x.r);
  if (!eligible.length) return null;
  const nodesFor = {};
  for (const x of eligible) nodesFor[x.a.id] = nodes.filter(n => (n.activities || []).includes(x.a.id));
  const levers = [];
  for (const x of eligible) {
    levers.push({ key: 'a:' + x.a.id + ':weight', type: 'activity', id: x.a.id, leverType: 'weight', cur: (acts[x.a.id] && acts[x.a.id].weight) || 0 });
    levers.push({ key: 'a:' + x.a.id + ':quantity', type: 'activity', id: x.a.id, leverType: 'quantity', cur: (acts[x.a.id] && acts[x.a.id].quantity) || 0 });
  }
  const usedNodes = new Set();
  for (const x of eligible) for (const n of nodesFor[x.a.id]) usedNodes.add(n.id);
  for (const id of usedNodes) levers.push({ key: 'n:' + id, type: 'node', id, cur: nodeW[id] || 0 });
  // Levers we don't touch (locked activities, not-yet-unlocked ones) still cost credits.
  const otherCost = Object.entries(acts).filter(([id]) => !eligible.some(x => x.a.id === id)).reduce((s, [, v]) => s + innerCost(v.weight || 0) + innerCost(v.quantity || 0), 0)
    + Object.entries(nodeW).filter(([id]) => !usedNodes.has(id)).reduce((s, [id, v]) => s + nodeCost(id, v || 0), 0);
  const lcost = (l, v) => (l.type === 'node' ? nodeCost(l.id, v) : innerCost(v));
  const budget = levers.reduce((s, l) => s + lcost(l, l.cur), 0) + otherCost + free;
  const nodeById = {};
  for (const n of nodes) nodeById[n.id] = n;
  const travelPx = {};
  for (const id of usedNodes) travelPx[id] = travel(id);

  const val = v => {
    let zA = 0;
    for (const x of eligible) zA += W(v['a:' + x.a.id + ':weight']);
    let ET = 0, EX = 0, EA = 0;
    for (const x of eligible) {
      const pa = W(v['a:' + x.a.id + ':weight']) / zA;
      const q = Math.max(10, (x.a.baseQty || sd.baseQuantity || 50) + 10 * v['a:' + x.a.id + ':quantity']);
      const ns = nodesFor[x.a.id];
      let walk = 0;
      if (ns.length) {
        let zN = 0;
        for (const n of ns) zN += W(v['n:' + n.id]);
        for (const n of ns) walk += W(v['n:' + n.id]) / zN * (travelPx[n.id] + 2 * (n.nearestBankDistance || 0) * Math.ceil(q / invSize)) / speed;
      }
      const act = q * x.r.secPerProgress;
      ET += pa * (act + walk); EA += pa * act; EX += pa * (q * x.r.xpPerProgress + perTaskXp);
    }
    return { secPerXp: ET / EX, overhead: EA > 0 ? ET / EA : 1, xpPerHour: 3600 * EX / ET };
  };
  const spent = v => levers.reduce((s, l) => s + lcost(l, v[l.key]), 0) + otherCost;
  const v = {};
  for (const l of levers) v[l.key] = l.cur;
  const now = val(v);
  let cur = now;
  for (let iter = 0; iter < 300; iter++) {
    let best = null;
    const base = spent(v);
    for (const l of levers) {
      if (locked[l.key]) continue;
      for (const d of [1, -1]) {
        const nv = v[l.key] + d;
        if (nv > LEVER_MAX || nv < (l.leverType === 'quantity' ? min : LEVER_MIN)) continue; // game.js: only a processing skill's quantity lever stops at PROCESSING_LEVER_MIN
        const v2 = { ...v, [l.key]: nv };
        const c = spent(v2);
        if (c > budget) continue;
        const r = val(v2);
        const gain = cur.secPerXp - r.secPerXp;
        if (gain <= 1e-12) continue;
        const dc = c - base;
        const score = dc <= 0 ? Infinity : gain / dc;
        if (!best || score > best.score) best = { key: l.key, nv, r, score };
      }
    }
    if (!best) break;
    v[best.key] = best.nv; cur = best.r;
  }
  const moves = levers.filter(l => v[l.key] !== l.cur).map(l => ({ ...l, from: l.cur, to: v[l.key] }))
    .sort((a, b) => (innerCost(b.from) - innerCost(b.to)) - (innerCost(a.from) - innerCost(a.to)));
  return { now, plan: cur, moves, budget, used: spent(v), target: v };
}

/** Lever changes to send, refunds (lowering) first so credits are available for the raises. */
export function leverMoves(current, target) {
  const moves = Object.keys(target).filter(k => (current[k] || 0) !== target[k]).map(k => ({ skillId: k, from: current[k] || 0, to: target[k] }));
  return moves.sort((a, b) => (leverCost(b.from) - leverCost(b.to)) - (leverCost(a.from) - leverCost(a.to)));
}
