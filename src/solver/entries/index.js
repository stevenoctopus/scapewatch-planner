// The collection log as the solver sees it: every entry of the game with what it requires.
import { gameEntries } from './gameEntries.js';
import { buildWorld } from './world.js';
import { withNeeds, needFaults } from './needs.js';

export { gameEntries, sectionKeys, emptyAccount, accountFrom, own, owns, unlocks, withOwned } from './gameEntries.js';
export { buildWorld, unitFault, gatesOf, activitiesOf, lootShare, CHAOS_BANDS } from './world.js';
export { needOf, withNeeds, needFaults, fortressBandChance, chaosBandChance } from './needs.js';

/**
 * The whole log: { entries, sections, total, world }. Each entry is gameEntries()'s with `need` attached (needs.js).
 *   game: loadGame()'s result. data: { items, encounters, quests, raids, nodes, skills, loot } (world.js).
 *   total: the server's collectionsTotal, when known; the list must have exactly that many entries.
 * Throws when the list disagrees with the game's own count or with `total`, or when any entry has no sound source.
 */
export function collectionLog(game, data, { total } = {}) {
  const listed = gameEntries(game, data, { total });
  const world = buildWorld(game, data);
  const entries = withNeeds(listed.entries, world);
  const faults = needFaults(entries, world);
  if (faults.length) throw new Error('collection log: ' + faults.length + ' entries have no sound source, e.g. ' + faults.slice(0, 5).join('; '));
  return { entries, sections: listed.sections, total: listed.total, world };
}
