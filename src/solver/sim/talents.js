// Talent points in the simulator: the Delve and Fortify trees.
//
// What the game publishes (the client's RaidTreeEffects module and its tree window; raid-trees.json): each tree
// belongs to a raid skill and has a point for every level of that skill; a node takes one point, needs a node it
// is joined to (the starter is always there) and, for the outer nodes, a level of the skill; the client checks all
// of that with validateAllocate before it asks the server (allocate_talent). What the nodes held add up to is read
// by the game's own code wherever a rate is worked out (the client copy's raidTrees), so nothing of their effects
// is restated here. A node can be given back for TALENT_REFUND_CREDIT_COST reroll credits when no other hangs on
// it (not played yet).

const heldOf = (d, tree) => (d.raidTrees && d.raidTrees[tree] && d.raidTrees[tree].allocated) || [];

/**
 * The points of `tree` ('delve' or 'fortify') for the client copy `d` at `level` of the tree's skill:
 * { have, spent, open: [ids of the nodes the game's check would allocate now] }. R: the game's RaidTreeEffects.
 */
export function talentState(R, d, level, tree) {
  const held = heldOf(d, tree);
  return { have: R.pointsAvailable(level), spent: R.pointsSpent(held), open: R.getTree(tree).nodes.filter(n => R.validateAllocate(tree, n.id, held, level).ok).map(n => n.id) };
}

/** Allocate node `id` of `tree` on the client copy `d`. Throws, with the game's reason, where its check refuses. */
export function allocateTalent(R, d, level, tree, id) {
  const held = heldOf(d, tree), check = R.validateAllocate(tree, id, held, level);
  if (!check.ok) throw new Error('sim: talent ' + id + ' cannot be allocated (' + check.reason + ')');
  d.raidTrees = { ...(d.raidTrees || {}), [tree]: { ...((d.raidTrees || {})[tree] || {}), allocated: [...held, id] } };
}
