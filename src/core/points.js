// Skill-lever planner: spends your skill credits so the skills with the most hours left come up most often.
// Weight of a skill = 1.25^points. Cost of a lever at position p = 25*(2^|p|-1) total credits; lowering refunds,
// so the budget is (credits spent on current levers) + (unspent credits).

export const LEVER_MIN = -5, LEVER_MAX = 5;
export const leverCost = p => 25 * (Math.pow(2, Math.abs(p)) - 1);

/**
 * current: { skill: points } (from customState.weights.skills)
 * hoursLeft: { skill: hours at best rate } (Infinity/undefined = unknown → keep as is)
 * free: unspent total credits; locked: { skill: true } levers to keep
 * Returns { target: {skill: points}, budget, used, share, wantShare }
 */
export function planSkillLevers({ current, hoursLeft, free, locked = {} }) {
  const skills = Object.keys(current);
  const budget = skills.reduce((s, k) => s + leverCost(current[k] || 0), 0) + (free || 0);
  const fixed = k => locked[k] || k === 'quests' || k === 'luck' || !(k in hoursLeft) || !isFinite(hoursLeft[k]);
  const tunable = skills.filter(k => !fixed(k));
  const target = {};
  for (const k of skills) target[k] = fixed(k) ? (current[k] || 0) : 0;
  const totalH = tunable.reduce((s, k) => s + Math.max(0, hoursLeft[k]), 0);
  if (!tunable.length || totalH <= 0) return { target: { ...current }, budget, used: budget - (free || 0), unchanged: true };
  const want = {};
  for (const k of tunable) want[k] = Math.max(0, hoursLeft[k]) / totalH;

  // Loss over the tunable skills only (fixed ones just scale everything equally).
  const loss = t => {
    const z = tunable.reduce((s, k) => s + Math.pow(1.25, t[k]), 0);
    let L = 0;
    for (const k of tunable) {
      const sh = Math.pow(1.25, t[k]) / z;
      // Squared error in share, with skills that are done (want 0) pushed down too.
      L += (sh - want[k]) * (sh - want[k]);
    }
    return L;
  };
  const spent = t => skills.reduce((s, k) => s + leverCost(t[k] || 0), 0);
  let L = loss(target);
  for (let iter = 0; iter < 200; iter++) {
    let best = null;
    for (const k of tunable) for (const d of [1, -1]) {
      const v = target[k] + d;
      if (v < LEVER_MIN || v > LEVER_MAX) continue;
      const t2 = { ...target, [k]: v };
      const c = spent(t2);
      if (c > budget) continue;
      const L2 = loss(t2);
      const gain = L - L2;
      if (gain <= 1e-9) continue;
      const dc = Math.max(1, c - spent(target));
      const score = gain / dc;
      if (!best || score > best.score) best = { k, v, L2, score };
    }
    if (!best) break;
    target[best.k] = best.v; L = best.L2;
  }
  const z = t => tunable.reduce((s, k) => s + Math.pow(1.25, t[k]), 0);
  const share = {}; const zt = z(target);
  for (const k of tunable) share[k] = Math.pow(1.25, target[k]) / zt;
  return { target, budget, used: spent(target), share, wantShare: want };
}

/** Lever changes to send, refunds (lowering) first so credits are available for the raises. */
export function leverMoves(current, target) {
  const moves = Object.keys(target).filter(k => (current[k] || 0) !== target[k]).map(k => ({ skillId: k, from: current[k] || 0, to: target[k] }));
  return moves.sort((a, b) => (leverCost(b.from) - leverCost(b.to)) - (leverCost(a.from) - leverCost(a.to)));
}
