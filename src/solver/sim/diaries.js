// Bank diaries: every bank's list of steps, which are done, and the tier that frees pips of the node levers.
//
// What is published (the client's diary panel and Task Weights window; Atlas systems/diaries; rule diary.tiers): a
// bank's diary has one step for each skilling activity and each mob at the nodes whose nearest bank it is, keyed
// 'skill:<skill>:<activity>' and 'combat:<taskId>' as the client keys them; a tier is reached with every fifth of
// the steps done; each tier makes one more pip of the node levers at those nodes free, and the credits already
// spent on pips it frees come back. What completes a step is the server's (rule diary.steps): the readings say
// how the simulator takes it.
//
// The state is kept as the game's client keeps it: diary.byBank[bankId] = { total, completed, tier, stepKeys,
// completedKeys }, so the client copy's own diaryTierForNode reads it.

/** The tier of a diary with `completed` of `total` steps done: one for every fifth, 5 at most. */
export function diaryTier(completed, total) {
  return total > 0 ? Math.min(5, Math.floor(completed * 5 / total)) : 0;
}

/** Every bank's diary, nothing done: nodes as nodes.json has them, encounters as mobs.json's. */
export function newDiary(nodes, encounters = []) {
  const byBank = {}, bankOf = new Map(nodes.map(n => [n.id, n.nearestBankId]));
  const step = (bank, key) => {
    if (!bank) return;
    const b = byBank[bank] || (byBank[bank] = { total: 0, completed: 0, tier: 0, stepKeys: {}, completedKeys: {} });
    if (!b.stepKeys[key]) { b.stepKeys[key] = true; b.total++; }
  };
  for (const n of nodes) for (const a of n.activities || []) if (a.skill && a.activityId) step(n.nearestBankId, 'skill:' + a.skill + ':' + a.activityId);
  for (const e of encounters) step(bankOf.get(e.nodeId), 'combat:' + e.taskId);
  return { byBank, loaded: true };
}

/**
 * Mark step `key` of the diary of `bankId` done. Returns null when it is no step there or was done before, else
 * { bankId, key, completed, total, tier, was (the tier before) }.
 */
export function diaryStep(diary, bankId, key) {
  const b = diary.byBank[bankId];
  if (!b || !b.stepKeys[key] || b.completedKeys[key]) return null;
  const was = b.tier;
  b.completedKeys[key] = true;
  b.completed++;
  b.tier = diaryTier(b.completed, b.total);
  return { bankId, key, completed: b.completed, total: b.total, tier: b.tier, was };
}
