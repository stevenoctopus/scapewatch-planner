// Levers and skill credits in the simulator.
//
// The game's rules (Constants; the client's Task Weights window, whose own sums these follow; rule lever.credits):
//   a lever sits between LEVER_MIN and LEVER_MAX (the quantity lever of a processing activity no lower than
//   PROCESSING_LEVER_MIN). The skill levers, Quests and Luck are paid from the shared pool at
//   totalCreditCostToPosition(position) = 25 x (2^|position| - 1); an activity's weight and quantity levers, a
//   mob's (the Slay pool) and a node's from the skill's own pool at individualCreditCostToPosition = 5 x
//   (2^|position| - 1). Moving a lever pays or gives back the difference between the two positions' costs. A node
//   lever is free up to the diary tier of the node's bank. The shared pool is STARTING_TOTAL_SKILL_CREDITS
//   and TOTAL_CREDIT_PER_LEVEL_UP a level of the total level (the wiki: 239 on a new account); a skill's own starts at STARTING_INDIVIDUAL_SKILL_CREDITS and
//   gains INDIVIDUAL_CREDIT_PER_TASK_COMPLETE a finished task of the skill.

/** The credits a lever costs at `position`: lever 'skill' (shared pool), 'weight', 'quantity' or 'node' (own pool; `floor`: the free pips of a node lever). */
export function leverCost(G, lever, position, floor = 0) {
  if (lever === 'skill') return G.totalCreditCostToPosition(position);
  const at = Math.abs(position), free = lever === 'node' ? Math.min(at, Math.max(0, floor)) : 0;
  return G.individualCreditCostToPosition(at) - G.individualCreditCostToPosition(free);
}

/** The lowest and highest position of a lever. */
export function leverRange(G, lever, { processing = false } = {}) {
  return [lever === 'quantity' && processing ? G.PROCESSING_LEVER_MIN : G.LEVER_MIN, G.LEVER_MAX];
}
