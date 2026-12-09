// The simulator on the real game: a fresh account, the whole log, the queue, all on the game's own code.
import { newSim } from './play.js';
import { newQueue } from './queue.js';
import { collectionLog, emptyAccount } from '../entries/index.js';
import { seeded } from '../bound/sampled.js';

/**
 * game: loadGame()'s result. data: the game's data files and the wiki tables (entries/world.js). seed: the run's luck.
 * Returns the simulation (play.js) with `queue` (queue.js), `weights` (the lever settings the queue rolls by, as the
 * game's Task Weights screen holds them: set weights.weights) and `log`.
 */
export function gameSim(game, data, { seed = 1, total } = {}) {
  const { G } = game, log = collectionLog(game, data, { total });
  const d = emptyAccount(game, data), uniform = seeded(seed);
  d.nodesData = data.nodes; d.skillsData = { skills: data.skills };
  const sim = newSim({ G, d, skills: data.skills.map(s => s.id), xpTable: data.xpTable, activities: log.world.activities,
    entries: log.entries, total: log.total, uniform });
  const weights = game.newWeights(d);
  const itemOf = new Map(log.entries.map(e => [e.id, e.itemId]));
  const ownsItem = id => { for (const e of sim.book.owned) if (itemOf.get(e) === id) return true; return false; };
  sim.weights = weights;
  sim.log = log;
  sim.queue = newQueue({
    G, activities: log.world.activities, encounters: data.encounters, slayTiers: game.slayTiers,
    rollable: data.skills.filter(s => s.rollable).map(s => s.id), uniform, purse: sim,
    level: skill => sim.account.skills[skill].level, totalLevel: () => d.getTotalLevel(), owns: ownsItem,
    luckyChance: (skill, slay) => weights._calcLuckChance(null, skill, slay),
    weights: () => weights.weights || {}, almanacMult: skill => weights._activityLeverMult(skill),
  });
  return sim;
}
