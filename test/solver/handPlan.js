// A hand-made plan, map and queue for the policy tests: the bank, a pond 100 px from it, a mine 1,000 px from it;
// 10 px a second; a bag of 4; crabs fished at the pond or the mine and cooked at the mine; a slime fought at the mine.
import assert from 'node:assert/strict';
import { newQueue } from '../../src/solver/sim/queue.js';
import { leverCost } from '../../src/solver/sim/levers.js';

export const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
export const nodes = [
  { id: 'home_bank', type: 'bank' },
  { id: 'pond', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100 },
  { id: 'mine', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 1000 },
];
export const d = { nodesData: nodes, getPathDistance: (a, b) => (a === b ? 0 : (nodes.find(n => n.id === a).nearestBankDistance || 0) + (nodes.find(n => n.id === b).nearestBankDistance || 0)) };
// prices in hours: a point of Fish XP a thousandth, of Cook XP a hundredth, of Luck XP nothing, a finished task a tenth, a crab cooked a twentieth
export const price = { 'xp:fish': 1e-3, 'xp:cook': 1e-2, 'xp:luck': 0, 'task:skilling': 0.1, 'action:cook/crab': 0.05, 'slot:lucky': 1 };
export const worth = ({ makes = {}, uses = {} }) => Object.entries(makes).reduce((t, [k, n]) => t + n * price[k], 0) - Object.entries(uses).reduce((t, [k, n]) => t + n * price[k], 0);
// the crab is fished in 5 s and half the tries fail; tasks are counted as 20 crabs in the plan
export const plan = () => ({
  worth,
  rates: { bag: 4, walk: { pixelsPerSecond: 10 }, activity: {
    'fish/raw_crab': { seconds: 5, yield: 0.5, double: 0, input: null },
    'cook/crab': { seconds: 4, yield: 1, double: 0, input: 'raw_crab', scrapDivisor: 10 },
  } },
  model: { columns: [
    { id: 'do:fish/raw_crab', hours: 5 / 3600, makes: { 'xp:fish': 10, 'task:skilling': 0.025 }, task: { per: 0.025, makes: { 'task:skilling': 1 } } },
    { id: 'lucky:fish/raw_crab', hours: 5 / 3600, makes: { 'xp:fish': 80, 'xp:luck': 80, 'task:skilling': 0.1 }, uses: { 'slot:lucky': 0.05 }, task: { per: 0.1, makes: { 'task:skilling': 1 } } },
    { id: 'do:cook/crab', hours: 4 / 3600, makes: { 'xp:cook': 10, 'action:cook/crab': 1, 'task:skilling': 0.05 }, task: { per: 0.05, makes: { 'task:skilling': 1 } } },
  ] },
});
export const account = (over = {}) => ({ d, place: 'home_bank', items: new Map(), task: null, ...over });
export const fishing = (over = {}) => ({ kind: 'skilling', skill: 'fish', activity: 'fish/raw_crab', node: 'pond', quantity: 10, lucky: false, ...over });

// fights: the slime at the mine dies in 30 s for 4 HP lost, and comes back 2 s after a kill; the rat is not beaten
export const fighting = (over = {}) => {
  const p = plan();
  p.rates.fights = { slime: { seconds: 30, taken: 4, killed: 1, node: 'mine' }, rat: { seconds: 90, taken: 20, killed: 0.2, node: 'pond' } };
  p.rates.slay = { respawnSeconds: 2 }; p.rates.hp = 50;
  p.model.columns.push({ id: 'kill:slime', hours: 32 / 3600, makes: { 'xp:slay': 5, 'task:slay': 0.1 }, uses: { hp: 4 }, task: { per: 0.1, makes: { 'task:slay': 1 } } },
    { id: 'luckykill:slime', hours: 32 / 3600, makes: { 'xp:slay': 10, 'xp:luck': 10, 'task:slay': 0.1 }, uses: { hp: 4, 'slot:lucky': 0.1 }, task: { per: 0.1, makes: { 'task:slay': 1 } } },
    { id: 'kill:rat', hours: 1, makes: {}, task: { per: 0.1, makes: { 'task:slay': 1 } } });
  Object.assign(p.rates, over);
  return p;
};
Object.assign(price, { 'xp:slay': 0.01, 'task:slay': 0.2, hp: 0.002 });

export const G = {
  TASK_QUEUE_BASE_SLOTS: 3, TASK_QUEUE_LEVEL_STEP: 500, TASK_QUEUE_LEVEL_CAP: 3000, TASK_QUEUE_SLOTS: 12, QUEUE_OPTIONS_PER_SLOT: 2, FOURTH_OPTION_CHANCE: 0,
  DEFAULT_GATHER_QUANTITY: 10, DEFAULT_PROCESS_QUANTITY: 10, DEFAULT_SLAY_QUANTITY: 4, QUANTITY_MILESTONE_INTERVAL: 100,
  QUANTITY_BONUS_GATHER: 0, QUANTITY_BONUS_PROCESS: 0, QUANTITY_BONUS_SLAY: 0, STARTING_REROLL_CREDITS: 0, REROLL_COST: 5, SLAY_REROLL_COST: 10,
  // a lever position multiplies a weight by 1.25 and adds one to a task's size; a position of a mob's or an activity's lever costs 5 x (2^position - 1) credits
  effectiveWeight: position => 10 * 1.25 ** (position || 0), adjustedBaseQuantity: (base, lever) => base + (lever || 0), quantityRange: b => ({ min: b, max: b }), encounterRequirementFailure: () => null,
  individualCreditCostToPosition: n => 5 * (2 ** n - 1), totalCreditCostToPosition: n => 25 * (2 ** Math.abs(n) - 1), // a skill's lever: 25 x (2^position - 1) shared credits
  LEVER_MIN: -5, LEVER_MAX: 5, PROCESSING_LEVER_MIN: -3, LUCKY_STAMP_DAY_MS: 86400000, luckyStampDay(ms) { return Math.floor(ms / this.LUCKY_STAMP_DAY_MS); },
};
export const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20, nodes: ['pond', 'mine'] };
export const cooked = { skill: 'cook', id: 'crab', tier: 0, level: 1, kind: 'processing', xp: 10, nodes: ['mine'], input: 'raw_crab' };
export const slimeEncounter = { taskId: 'slime', isSlay: true, slayRequired: 1, mobs: [{ mobType: 'slime' }] };
/**
 * An account with these queue rows. uniform: the queue's roll source; credits: its reroll credits; encounters: the
 * mobs its slay master (tier1, 'Feeble') can send it to; own: the credits of each skill's own lever pool, shared:
 * the credits of the shared pool (levers are moved with setLever, as the simulation's: a skill's from the shared
 * pool, an activity's or a mob's weight and quantity from the skill's own).
 */
export const queued = (rows, { uniform = () => 0.5, credits = 0, encounters = [slimeEncounter], lane = 'skills', own = {}, shared = 0 } = {}) => {
  const sim = account({ credits, levers: { skills: {}, activities: {}, nodes: {} }, skillCredits: { shared, own: { ...own } } });
  sim.setLever = ({ lever, skill, id, to }) => {
    if (!(to >= G.LEVER_MIN && to <= G.LEVER_MAX)) throw new Error('sim: the ' + lever + ' lever moves between ' + G.LEVER_MIN + ' and ' + G.LEVER_MAX);
    if (lever === 'skill') {
      const was = sim.levers.skills[skill] || 0, price = leverCost(G, lever, to) - leverCost(G, lever, was);
      if (price > sim.skillCredits.shared) throw new Error('sim: ' + price + ' shared credits asked');
      sim.skillCredits.shared -= price; sim.levers.skills[skill] = to;
      return { from: was, to, cost: price };
    }
    const slot = ((sim.levers.activities[skill] ||= {})[id] ||= { weight: 0, quantity: 0 }), from = slot[lever], cost = leverCost(G, lever, to) - leverCost(G, lever, from);
    if (!(to >= G.LEVER_MIN && to <= G.LEVER_MAX)) throw new Error('sim: the ' + lever + ' lever moves between ' + G.LEVER_MIN + ' and ' + G.LEVER_MAX);
    if (cost > (sim.skillCredits.own[skill] || 0)) throw new Error('sim: ' + cost + ' ' + skill + ' credits asked');
    sim.skillCredits.own[skill] -= cost; slot[lever] = to;
    return { from, to, cost };
  };
  sim.queue = newQueue({ G, activities: new Map([['fish/raw_crab', crab], ['cook/crab', cooked]]), encounters, slayTiers: [{ id: 'tier1', prefix: 'Feeble', levelMin: 1 }], rollable: ['fish', 'cook'], uniform, purse: sim,
    level: () => 1, totalLevel: () => 2, owns: () => false, luckyChance: () => 0, weights: () => sim.levers, almanacMult: () => 1 });
  sim.queue.take({ rows, lane, bar: rows.length });
  return sim;
};
// tasks of 4 crabs: 8 cooldowns, 40 s, no bank trip
export const at = (node, over = {}) => fishing({ node, quantity: 4, ...over });
