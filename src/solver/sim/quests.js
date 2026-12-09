// Quests in the simulator: when one may begin, what completes a step, and the Alms tiers' bonus on its XP.
//
// The game's rules (quests.json; the client's quest window and Constants; rules quest.steps, quest.rewards):
//   a quest begins when its levels, total level, earlier quests, count of quests done and unlocks are met, and at
//   most MAX_ACTIVE_QUESTS are active at once; its steps are done in order: visit a node, kill a named mob (its
//   encounter; one kill, rule quest.killStep), clear a dungeon, or hold the Fortress to a wave; a finished quest
//   is claimed for its XP, items, reroll credits and unlocks. Quest XP is raised by QUEST_XP_BONUS_TIERS, a part
//   for each Alms level reached, up to QUEST_XP_BONUS_MAX.
// What completes a visit step is the server's (rule quest.visitStep): the plan asks for a finished task at the
// node, and for a bank a finished task at a node whose nearest bank it is; read as 'arrival', standing there is
// enough. Whether a Fortress step asks for its wave cleared or reached is open too (rule quest.raidStep).
import { gatesOf } from '../entries/world.js';

/** The quest XP bonus of the Alms tiers reached at `almsLevel`. */
export function questXpBonus(G, almsLevel) {
  const sum = G.QUEST_XP_BONUS_TIERS.reduce((t, tier) => t + (almsLevel >= tier.almsLevel ? tier.bonus : 0), 0);
  return Math.min(G.QUEST_XP_BONUS_MAX, sum);
}

/**
 * Why the game would not let quest `questId` begin, or null. d: the client copy (its quests, unlocks and items).
 * levelOf(skill), totalLevel(): the account.
 */
export function questRefusal(G, world, d, questId, { levelOf, totalLevel }) {
  const q = world.quests.get(questId);
  if (!q) return 'no quest ' + questId;
  if (d.quests.active[questId]) return questId + ' is already begun';
  if (d.quests.completed.includes(questId)) return questId + ' is already done';
  const gates = gatesOf(world, { of: 'quest', quest: questId });
  for (const [skill, n] of Object.entries(gates.levels)) if (levelOf(skill) < n) return questId + ' needs ' + skill + ' level ' + n;
  if (gates.totalLevel && totalLevel() < gates.totalLevel) return questId + ' needs total level ' + gates.totalLevel;
  for (const id of gates.quests || []) if (!d.quests.completed.includes(id)) return questId + ' needs quest ' + id;
  if (gates.questCount && d.quests.completed.length < gates.questCount) return questId + ' needs ' + gates.questCount + ' quests done';
  const unmet = gates.unlocks ? G.unmetQuestUnlockRequirements(q, d.unlocks, d.itemsData) : [];
  if (unmet.length) return questId + ' needs ' + unmet.join(', ');
  const active = Object.keys(d.quests.active).length;
  if (active >= G.MAX_ACTIVE_QUESTS) return active + ' quests are active, the most the game allows';
  return null;
}

/**
 * Whether `event` completes `step`. Events: { type: 'task', nodeId } (a task finished there), { type: 'arrive',
 * nodeId }, { type: 'kill', taskId }, { type: 'raid', raidId, completed, waves (cleared) }. bankOf(nodeId): the
 * node's nearest bank.
 */
export function stepDone(step, event, { bankOf, readings }) {
  if (step.type === 'visit') {
    if (event.type !== 'task' && !(event.type === 'arrive' && readings['quest.visitStep'] === 'arrival')) return false;
    return event.nodeId === step.nodeId || (event.type === 'task' && bankOf(event.nodeId) === step.nodeId);
  }
  if (step.type === 'kill') return event.type === 'kill' && event.taskId === step.mobId;
  if (step.type === 'raid') return event.type === 'raid' && event.raidId === step.raidId && (step.wave ? event.waves >= step.wave : !!event.completed);
  throw new Error('quests: unknown step type ' + step.type);
}

/**
 * The visit steps the task roll can serve, as the client's Task Weights window tells them (_hasViableQuestSteps):
 * the current step of an active quest when it is a visit to a node that offers activities, or to a bank with
 * nodes that offer activities and have it as their nearest bank. Returns [{ quest, nodes: [node ids] }].
 */
export function viableSteps(world, d) {
  const out = [], byId = new Map(d.nodesData.map(n => [n.id, n])), busy = n => n.activities && n.activities.length > 0;
  for (const [id, state] of Object.entries(d.quests.active)) {
    const q = world.quests.get(id), step = q && q.steps[state.currentStep], node = step && step.type === 'visit' && byId.get(step.nodeId);
    if (!node) continue;
    const nodes = node.type === 'bank' ? d.nodesData.filter(n => n.id !== node.id && n.nearestBankId === node.id && busy(n)).map(n => n.id) : busy(node) ? [node.id] : [];
    if (nodes.length) out.push({ quest: id, nodes });
  }
  return out;
}
