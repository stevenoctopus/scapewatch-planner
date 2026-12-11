// What an account under way has, read off a simulation of it, for the floor of what is left to do (bound/game.js
// gameBoundInput's `held`). Everything that could stand in for future play has to be named here, or the floor
// from that state is no floor: the log entries owned, the XP, the reroll and Barter credits, the quests done and
// the steps done of those under way, what is in the bank (its lamps and chests count), the scrolls held, the
// Lucky tasks waiting in the queue, and the dungeon clears counted toward each Tablet.

/** sim: a simulation with its queue (sim/game.js gameSim). Returns the `held` of gameBoundInput and gifts. */
export function heldOf(sim) {
  const waiting = [...(sim.task ? [sim.task] : []), ...sim.queue.rows.flatMap(r => r.options)];
  const quests = sim.d.quests || { active: {}, completed: [] };
  const counted = {};
  for (const e of sim.log ? sim.log.entries : []) if (!sim.book.owned.has(e.id) && (e.need.ways || []).some(w => w.count)) counted[e.id] = sim.book.counted(e.id);
  return {
    owned: [...sim.book.owned],
    xp: Object.fromEntries(Object.entries(sim.account.skills).map(([skill, s]) => [skill, s.xp])),
    credits: sim.credits, barterCredits: sim.barterCredits,
    questsDone: [...quests.completed],
    questSteps: Object.fromEntries(Object.entries(quests.active).map(([id, q]) => [id, q.currentStep || 0])),
    items: Object.fromEntries(sim.items),
    scrolls: Object.values(sim.scrolls || {}).map(s => ({ tier: s.tier })),
    // every Lucky task in sight is counted, also those that share a row (too many is on the floor's side)
    luckySlots: waiting.filter(t => t.lucky).length,
    counted,
    // what the plans of a chain rolled toward the entries not won yet (chain.js, byway.js; none for an account as it is played)
    toward: Object.fromEntries(sim.toward || []),
  };
}
