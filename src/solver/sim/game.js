// The simulator on the real game: a fresh account, the whole log, the queue, all on the game's own code.
import { newSim } from './play.js';
import { newQueue } from './queue.js';
import { stallItems } from './barter.js';
import { viableSteps } from './quests.js';
import { collectionLog, emptyAccount, fortressBandChance } from '../entries/index.js';
import { seeded } from '../bound/sampled.js';

/**
 * game: loadGame()'s result. data: the game's data files and the wiki tables (entries/world.js), with `chests` the
 * wiki's loot table per chest tier ({ tier: [{ itemId, weight }] }; without it no chest can be opened). seed: the run's luck.
 * Returns the simulation (play.js) with `queue` (queue.js), `weights` (the lever settings the queue rolls by, as the
 * game's Task Weights screen holds them: set weights.weights) and `log`. The game's shared modules roll with this
 * simulation's numbers from here on (one simulation at a time per loaded game).
 */
export function gameSim(game, data, { seed = 1, total, startMs = 0 } = {}) {
  const { G } = game, log = collectionLog(game, data, { total });
  const d = emptyAccount(game, data), uniform = seeded(seed);
  d.nodesData = data.nodes; d.skillsData = { skills: data.skills };
  if (data.paths) d.pathsData = data.paths;
  // a chance the game gives as a curve: the Fortress bands at their registered ramp (the Chaos Dungeon is not played yet)
  const curve = (way, ctx) => {
    if (way.curve === 'fortress.rareCurve') return fortressBandChance(G, way.from.band, ctx.wave);
    throw new Error('sim: nothing rolls on ' + way.curve + ' yet');
  };
  // what each Barter stall sells, as rule barter.stallItems is read (none for the stalls it says nothing about)
  for (const act of log.world.activities.values()) if (act.skill === 'barter') { const buys = stallItems(log.world, act); if (buys && buys.length) act.buys = buys; }
  // the lever settings live where the game's Task Weights screen keeps them, so its own sums read them
  const weights = game.newWeights(d);
  weights.weights = weights.weights || { skills: {}, activities: {}, nodes: {} };
  const sim = newSim({ G, d, skills: data.skills.map(s => s.id), xpTable: data.xpTable, activities: log.world.activities,
    entries: log.entries, total: log.total, uniform, curve, modules: game.modules, tooltips: game.newTooltips(d), world: log.world, encounters: data.encounters, mobTypes: data.mobTypes, raids: data.raids,
    levers: weights.weights, startMs, chests: data.chests });
  game.rollWith(uniform); // the game's attack code rolls with this run's luck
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
    questSteps: () => viableSteps(log.world, d), questBonus: () => weights._getQuestSextantBonus(),
    now: () => sim.now(), discovered: node => sim.seen.has(node), daily: d,
  });
  return sim;
}
