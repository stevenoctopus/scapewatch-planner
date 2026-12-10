// The simulator on the real game: a fresh account, the whole log, the queue, all on the game's own code.
import { newSim } from './play.js';
import { newQueue, taskFrom, rowsFrom } from './queue.js';
import { stallItems } from './barter.js';
import { viableSteps } from './quests.js';
import { collectionLog, emptyAccount, accountFrom, own, owns, fortressBandChance } from '../entries/index.js';
import { seeded } from '../bound/sampled.js';
import { chaosBandChance } from './chaos.js';

/**
 * game: loadGame()'s result. data: the game's data files and the wiki tables (entries/world.js), with `chests` the
 * wiki's loot table per chest tier ({ tier: [{ itemId, weight }] }; without it no chest can be opened). seed: the run's luck.
 * Returns the simulation (play.js) with `queue` (queue.js), `weights` (the lever settings the queue rolls by, as the
 * game's Task Weights screen holds them: set weights.weights) and `log`. The game's shared modules roll with this
 * simulation's numbers from here on (one simulation at a time per loaded game).
 * init: an account under way instead of a fresh one: the server's own login message, as the planner's export keeps
 * it (gameInit). Taken from it: XP, the log entries owned (checked against the server's count), bank and bag,
 * reroll and barter credits, the place, HP and spirit, the loadout worn, auto-eat, the dungeon clears counted
 * toward each Tablet, the queue (the task being done
 * as `task`, the rows with their picks, the lane, the master, the bar; the server's row count has to be the
 * rule's), and all the client copy reads from the message itself (gear, potions, quests, scrolls, unlocks, daily
 * tools). custom: the server's Task Weights message for that account (the export's customState): its lever
 * settings, the skill credits left in the shared pool and in each skill's own, the finished tasks per skill.
 * Not taken yet: the Barter panel as rolled, bank diary progress (the server sends that apart).
 * since: the server's messages after that login message, as a list (sinceOf(export): every message that carried the
 * log's count) or the last one of each kind (an older export's messageExamples). An export taken hours after the
 * login is behind the server: its stored message keeps the login's count, pets and drops. A later message that
 * carries the log's count names the entry it unlocked, as the game's client reads it; those are owned too. sim.behind: how many entries of the server's latest count the export does not name (they are not owned
 * in the simulation: nothing says which they are).
 */
/**
 * What an export says the server sent after its login message, for gameSim's `since`: every message that carried the
 * log's count (logMessages, kept by the planner's recorder from 2026-12-10 on), or for an older export the last
 * message of each kind (messageExamples), which names the latest such entry only.
 */
export const sinceOf = exp => (exp.logMessages ? exp.logMessages.map(m => m.data) : Object.values(exp.messageExamples || {}));

export function gameSim(game, data, { seed = 1, total, startMs = 0, init = null, custom = null, since = null } = {}) {
  const { G } = game, log = collectionLog(game, data, { total });
  const d = init ? accountFrom(game, data, init) : emptyAccount(game, data), uniform = seeded(seed);
  let held = null, behind = 0;
  const byId = new Map(log.entries.map(e => [e.id, e]));
  if (init) {
    // the entries the account owns, read off the client copy; the server's own count has to agree
    const owned = log.entries.filter(e => owns(d, e)).map(e => e.id);
    // what the server's later messages name: an entry the stored message already shows (the game's client keeps its
    // quest list up to date inside it) is not one of the login count; one it does not show is owned from here on
    const later = (Array.isArray(since) ? since : Object.values(since || {})).filter(m => m && m.count > init.collectionsCount && m.total !== undefined);
    // each message names its entry the way the game's client takes it: a quest by its id, a pet by its skill, an Alms
    // reward by its slot, and any other by the key the client files it under (a mob's task or the section) and the item
    const filed = new Map(log.entries.filter(e => !['pets', 'capes', 'lucky_tools', 'quests'].includes(e.section)).map(e => [(e.mob ? e.group : e.section) + '/' + e.itemId, e.id]));
    const nameOf = m => {
      if (m.questId) return 'quests/' + m.questId;
      if (m.skillId && m.isShiny !== undefined) return 'pets/' + (m.skillId === 'allSkills' ? 'all_skills' : m.skillId) + '/' + (m.isShiny ? 'shiny' : 'normal');
      if (m.taskId) return filed.get(m.taskId + '/' + (m.kind === 'alms' ? m.slotKey : m.itemId)) || null;
      return null;
    };
    const named = [...new Set(later.map(nameOf).filter(id => id && byId.has(id)))];
    const late = owned.filter(id => named.includes(id));
    if (owned.length - late.length !== init.collectionsCount) throw new Error('sim: the server counts ' + init.collectionsCount + ' log entries on this account, the list finds ' + (owned.length - late.length));
    for (const id of named) if (!owned.includes(id)) { own(d, byId.get(id), G.SHARD_SETS); owned.push(id); }
    behind = Math.max(0, Math.max(init.collectionsCount, ...later.map(m => m.count)) - owned.length);
    d.collectionsCount = owned.length;
    const items = {};
    for (const row of [...(init.bank || []), ...(init.inventory || [])]) if (row && row.qty > 0) items[row.itemId] = (items[row.itemId] || 0) + row.qty;
    held = { xp: Object.fromEntries(Object.entries(init.skills).map(([id, s]) => [id, s.xp])), owned, items, credits: init.rerollCredits, barterCredits: init.barterRerollCredits };
    if (init.slayTask && init.slayTask.tasksCompleted !== undefined) held.tasksDone = { slay: init.slayTask.tasksCompleted };
  }
  if (custom) {
    held = held || {};
    held.skillCredits = { shared: custom.totalSkillCredits, own: { ...custom.individualSkillCredits } };
    held.tasksDone = { ...custom.tasksCompleted, ...held.tasksDone };
  }
  d.nodesData = data.nodes; d.skillsData = { skills: data.skills };
  if (data.paths) d.pathsData = data.paths;
  // a chance the game gives as a curve: the Fortress bands and the Chaos Dungeon's at their registered ramps
  const curve = (way, ctx) => {
    if (way.curve === 'fortress.rareCurve') return fortressBandChance(G, way.from.band, ctx.wave);
    if (way.curve === 'chaos.specialCurve') return chaosBandChance(way.from.band, ctx.wave);
    throw new Error('sim: nothing rolls on ' + way.curve + ' yet');
  };
  // what each Barter stall sells, as rule barter.stallItems is read (none for the stalls it says nothing about)
  for (const act of log.world.activities.values()) if (act.skill === 'barter') { const buys = stallItems(log.world, act); if (buys && buys.length) act.buys = buys; }
  // the lever settings live where the game's Task Weights screen keeps them, so its own sums read them
  const weights = game.newWeights(d);
  weights.weights = custom && custom.weights ? structuredClone(custom.weights) : weights.weights || { skills: {}, activities: {}, nodes: {} };
  const sim = newSim({ G, d, skills: data.skills.map(s => s.id), xpTable: data.xpTable, activities: log.world.activities,
    entries: log.entries, total: log.total, uniform, curve, modules: game.modules, tooltips: game.newTooltips(d), world: log.world, encounters: data.encounters, mobTypes: data.mobTypes, raids: data.raids,
    levers: weights.weights, startMs, chests: data.chests, held });
  if (init) {
    // where and how the account stands: at a node of the map (else its respawn bank), with the HP, the spirit, the loadout and the auto-eat settings it has
    sim.place = data.nodes.some(n => n.id === init.currentNodeId) ? init.currentNodeId : init.respawnNodeId;
    sim.seen.add(sim.place);
    sim.loadout = init.equippedLoadout;
    sim.vitals = { hp: init.currentHP, spirit: init.spiritPoints };
    if (init.autoEatSettings) sim.autoEat = { ...init.autoEatSettings };
    // the dungeon clears it has count toward each Tablet (the server's own count per raid)
    for (const e of log.entries) {
      const way = (e.need.ways || []).find(w => w.count && w.from.of === 'run');
      const kc = way && init.raidStats && init.raidStats[way.from.raid] && init.raidStats[way.from.raid].kc;
      if (kc && !sim.book.owned.has(e.id)) sim.book.counted(e.id, kc);
    }
  }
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
  sim.task = null; // the task being done, where the account came with one
  if (init) {
    // the queue as the account has it; the rows the server gives the account have to be as many as the rule gives
    if (init.queueSlots !== sim.queue.rowCount()) throw new Error('sim: the server gives this account ' + init.queueSlots + ' queue rows, the rule gives ' + sim.queue.rowCount());
    const rows = rowsFrom(init.taskQueue);
    sim.queue.take({ rows, lane: init.queueLane === 'slay' ? 'slay' : 'skills', master: init.queueMaster || undefined, bar: typeof init.queueInsertAt === 'number' ? Math.min(init.queueInsertAt, rows.length) : undefined });
    const doing = init.slayTask && init.slayTask.active ? init.slayTask.active : init.currentTask;
    if (doing) sim.task = taskFrom(doing);
  }
  sim.behind = behind;
  return sim;
}
