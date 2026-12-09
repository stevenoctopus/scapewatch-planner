// Bank diaries in the simulator (src/solver/sim/diaries.js and play.js): a bank's steps, the tier they earn, the
// node lever pips a tier frees and the credits it gives back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newDiary, diaryStep, diaryTier } from '../src/solver/sim/diaries.js';
import { newSim } from '../src/solver/sim/play.js';
import { PLAN } from '../src/solver/sim/readings.js';
import { G as FIGHT, SKILLS, client, scripted } from './solver/fights.js';

const act = (skill, activityId) => ({ skill, tier: 0, activityId, levelRequired: 1 });
// two banks: five steps at the home bank (four activities and a mob), one at the far bank
const nodes = [
  { id: 'home_bank', type: 'bank', activities: [] },
  { id: 'pond', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100, activities: [act('fish', 'shrimp'), act('fish', 'crab')] },
  { id: 'pier', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100, activities: [act('fish', 'shrimp'), act('fish', 'eel')] },
  { id: 'hearth', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100, activities: [act('cook', 'shrimp')] },
  { id: 'den', type: 'combat', nearestBankId: 'home_bank', nearestBankDistance: 100, activities: [] },
  { id: 'far_bank', type: 'bank', activities: [] },
  { id: 'lake', type: 'skill', nearestBankId: 'far_bank', nearestBankDistance: 100, activities: [act('fish', 'shrimp')] },
  { id: 'arena', type: 'raid', activities: [] },
];
const encounters = [{ taskId: 'slime', nodeId: 'den', slayRequired: 1, mobs: [{ mobType: 'slime' }], rareDrops: [], lootTable: [{ itemId: null, weight: 1 }] }];

test('a bank\'s diary has one step for each activity and each mob at the nodes that bank to it', () => {
  const diary = newDiary(nodes, encounters);
  assert.equal(diary.loaded, true);
  assert.deepEqual(Object.keys(diary.byBank), ['home_bank', 'far_bank']);
  const home = diary.byBank.home_bank;
  assert.deepEqual(Object.keys(home.stepKeys), ['skill:fish:shrimp', 'skill:fish:crab', 'skill:fish:eel', 'skill:cook:shrimp', 'combat:slime']);
  assert.deepEqual([home.total, home.completed, home.tier], [5, 0, 0]);
  assert.deepEqual(Object.keys(diary.byBank.far_bank.stepKeys), ['skill:fish:shrimp']);
});

test('a tier for every fifth of the steps done', () => {
  assert.deepEqual([0, 6, 7, 13, 14, 21, 27, 28, 34, 35].map(n => diaryTier(n, 35)), [0, 0, 1, 1, 2, 3, 3, 4, 4, 5]);
  assert.equal(diaryTier(0, 0), 0);
});

test('a step is done once; one that is no step of the bank is none', () => {
  const diary = newDiary(nodes, encounters);
  assert.deepEqual(diaryStep(diary, 'home_bank', 'skill:fish:crab'), { bankId: 'home_bank', key: 'skill:fish:crab', completed: 1, total: 5, tier: 1, was: 0 });
  assert.equal(diaryStep(diary, 'home_bank', 'skill:fish:crab'), null);
  assert.equal(diaryStep(diary, 'far_bank', 'skill:fish:crab'), null);
  assert.equal(diaryStep(diary, 'no_bank', 'skill:fish:crab'), null);
  assert.equal(diary.byBank.home_bank.completedKeys['skill:fish:crab'], true);
});

// --- in play ---
const G = { ...FIGHT, RESPAWN_NODE_ID: 'home_bank', VIGOR_XP_PER_PIXELS: 500, INVENTORY_SLOTS: 28, SATCHEL_SLOTS_PER: 4,
  LEVER_MIN: -5, LEVER_MAX: 5, PROCESSING_LEVER_MIN: -3, STARTING_INDIVIDUAL_SKILL_CREDITS: 100, INDIVIDUAL_CREDIT_PER_TASK_COMPLETE: 0,
  individualCreditCostToPosition: p => 5 * (Math.pow(2, Math.abs(p)) - 1), totalCreditCostToPosition: p => 25 * (Math.pow(2, Math.abs(p)) - 1) };
const slime = { life: 5, attackStyle: 'crush', attackSpeed: 10, slayLevel: 1, spiritXPOnKill: 3, slayXPOnKill: 4 };
const fishing = (id, at) => [('fish/' + id), { skill: 'fish', id, tier: 0, level: 1, kind: 'gathering', xp: 5, nodes: at, loot: [{ itemId: null, weight: 1 }] }];
const make = ({ readings } = {}) => newSim({
  G, d: client({ nodesData: nodes, pathsData: { bankPaths: {} }, getPathDistance: (a, b) => (a === b ? 0 : 100) }),
  skills: SKILLS, xpTable: { 1: 0, 2: 3000, 3: 10000, 4: 30000, 5: 90000 }, entries: [], uniform: () => 0.5, readings,
  activities: new Map([fishing('shrimp', ['pond', 'pier', 'lake']), fishing('crab', ['pond']), fishing('eel', ['pier'])]),
  modules: scripted([10, 10, 10], []), encounters, mobTypes: { slime }, speed: () => ({ base: 10, bonus: 0 }),
  tooltips: { _computeHealBonus: () => 1, _computeFoodHealMult: () => 1.5, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 },
});
const task = (activity, node) => ({ kind: 'skilling', activity: 'fish/' + activity, node, quantity: 2 });

test('a finished task does the diary step of its activity at its node\'s bank; actions alone do none', () => {
  const sim = make();
  sim.walk('pond');
  sim.act('fish/crab');
  assert.equal(sim.d.diary.byBank.home_bank.completed, 0);
  sim.runTask(task('crab', 'pond'));
  assert.deepEqual([sim.d.diary.byBank.home_bank.completed, sim.d.diary.byBank.home_bank.tier], [1, 1]);
  assert.deepEqual(sim.diaryLog, [{ bank: 'home_bank', key: 'skill:fish:crab', tier: 1, at: sim.clock }]);
  // the same activity again, at this node or another of the bank, is the same step; at another bank's node it is that bank's
  sim.runTask(task('shrimp', 'pond'));
  sim.runTask(task('shrimp', 'pier'));
  assert.equal(sim.d.diary.byBank.home_bank.completed, 2);
  sim.runTask(task('shrimp', 'lake'));
  assert.deepEqual([sim.d.diary.byBank.far_bank.completed, sim.d.diary.byBank.far_bank.tier], [1, 5]);
});

test('a finished slay task does its mob\'s step', () => {
  const sim = make();
  sim.runTask({ kind: 'slay', taskId: 'slime', quantity: 2 });
  assert.equal(sim.d.diary.byBank.home_bank.completedKeys['combat:slime'], true);
  assert.equal(sim.diaryLog[0].key, 'combat:slime');
});

test('each tier frees one more pip of the node levers at the bank\'s nodes, and gives back the credits spent on pips it frees', () => {
  const sim = make();
  // two pips on the pond for Fish and one on the far lake, all paid: 15 and 5 credits
  assert.equal(sim.setLever({ lever: 'node', skill: 'fish', id: 'pond', to: 2 }).cost, 15);
  assert.equal(sim.setLever({ lever: 'node', skill: 'fish', id: 'lake', to: -1 }).cost, 5);
  assert.equal(sim.skillCredits.own.fish, 80);
  sim.runTask(task('crab', 'pond')); // tier 1 at the home bank: the pond's first pip comes back
  assert.equal(sim.skillCredits.own.fish, 85);
  sim.runTask(task('shrimp', 'pond')); // tier 2: the second pip too
  assert.equal(sim.skillCredits.own.fish, 95);
  sim.runTask(task('eel', 'pier')); // tier 3: nothing more was paid there
  assert.equal(sim.skillCredits.own.fish, 95);
  // a third pip is free now, a fourth is paid at its own price: 5 x (2^4 - 2^3)
  assert.equal(sim.setLever({ lever: 'node', skill: 'fish', id: 'pond', to: 3 }).cost, 0);
  assert.equal(sim.setLever({ lever: 'node', skill: 'fish', id: 'pond', to: 4 }).cost, 40);
});

test('the open rule read other ways: a step by its first action, or no steps at all', () => {
  const quick = make({ readings: { ...PLAN, 'diary.steps': 'action' } });
  quick.walk('pond');
  quick.act('fish/crab');
  assert.equal(quick.d.diary.byBank.home_bank.completed, 1);
  quick.kill('slime');
  assert.equal(quick.d.diary.byBank.home_bank.completedKeys['combat:slime'], true);
  const never = make({ readings: { ...PLAN, 'diary.steps': 'never' } });
  never.runTask(task('crab', 'pond'));
  assert.equal(never.d.diary.byBank.home_bank.completed, 0);
});
