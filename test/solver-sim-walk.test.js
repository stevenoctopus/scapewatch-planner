// Walking in the simulator (src/solver/sim/walk.js and play.js walk): speed, routes, movement potions, Vigor XP,
// the walk to a task's node and the bank trips of a task.
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkSpeed, walkSeconds, bagSlots } from '../src/solver/sim/walk.js';
import { newSim } from '../src/solver/sim/play.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, a + ' is not ' + b);
const G = {
  XP_HARD_CAP: 1e6, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0, REROLL_CREDIT_PER_TASK_COMPLETE: 1,
  GOD_RESOURCE_CONVERSION: {}, CHAOS_RESOURCE_CONVERSION: {}, maxLevelFor: () => 5, collectionUnlockLuckXp: () => 0, activityFailXP: () => 1,
  VIGOR_XP_PER_PIXELS: 500, INVENTORY_SLOTS: 4, SATCHEL_SLOTS_PER: 2, RESPAWN_NODE_ID: 'home_bank',
  MOVEMENT_POTION_LOOKUP: { swift: { speedMultiplier: 0.5, duration: 300 } }, COMBAT_POTION_BOOSTS: {}, SPIRIT_POTION_LOOKUP: {}, DISCOVERY_POTION_LOOKUP: {},
};
// a map of three places on a line: the bank at 0, the pond 100 px from it, the mine 1,000 px from it
const nodes = [
  { id: 'home_bank', type: 'bank' },
  { id: 'pond', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100 },
  { id: 'mine', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 1000 },
];
const client = () => ({
  skills: null, unlocks: {}, collections: {}, collectionsCount: 0, nodesData: nodes, pathsData: { bankPaths: {} },
  activePotions: { movement: [] },
  getPathDistance: (a, b) => (a === b ? 0 : nodes.find(n => n.id === a).nearestBankDistance || 0) + (a === b ? 0 : nodes.find(n => n.id === b).nearestBankDistance || 0),
  actionDurationFor: () => 5, successChanceFor: () => 1, doubleGatherOrSaveFor: () => 0, getSkillXpBonus: () => 0,
});
const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20, nodes: ['pond'], loot: [{ itemId: 'raw_crab', weight: 1 }] };
const cooked = { skill: 'cook', id: 'crab', tier: 0, level: 1, kind: 'processing', xp: 10, nodes: ['mine'], input: 'raw_crab' };
const make = (d = client()) => newSim({
  G, d, skills: ['fish', 'cook', 'vigor', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
  activities: new Map([['fish/raw_crab', crab], ['cook/crab', cooked]]), entries: [], uniform: () => 0.5,
  speed: () => ({ base: 10, bonus: 0 }), tooltips: { _computePotionEfficiency: () => 1 },
});

test('a walk takes its pixels at the speed of now; a movement potion speeds it up for as many pixels as it has left', () => {
  const d = client();
  near(walkSeconds(d, G, 1000, { base: 10, bonus: 0.1 }), 1000 / 11);
  d.activePotions.movement = [{ potionId: 'swift', yardsRemaining: 300 }];
  near(walkSeconds(d, G, 1000, { base: 10, bonus: 0 }), 300 / 15 + 700 / 10);
  assert.deepEqual(d.activePotions.movement, []);
  d.activePotions.movement = [{ potionId: 'swift', yardsRemaining: 300 }];
  near(walkSeconds(d, G, 100, { base: 10, bonus: 0 }), 100 / 15);
  assert.equal(d.activePotions.movement[0].yardsRemaining, 200);
});

test('the bag holds INVENTORY_SLOTS and SATCHEL_SLOTS_PER more for every satchel owned', () => {
  assert.equal(bagSlots({ unlocks: {} }, G), 4);
  assert.equal(bagSlots({ unlocks: { satchels: { satchel_t1: true, satchel_t2: true } } }, G), 8);
});

test('the account starts at the respawn bank; a walk moves it, takes the route\'s time and pays Vigor XP per 500 px, the rest carried over', () => {
  const sim = make();
  assert.equal(sim.place, 'home_bank');
  assert.deepEqual(sim.walk('mine'), { seconds: 100, pixels: 1000, entries: [] });
  assert.equal(sim.place, 'mine');
  assert.equal(sim.clock, 100);
  assert.equal(sim.account.skills.vigor.xp, 2);
  sim.walk('pond'); // 1,100 px: 2 XP, 100 px carried
  sim.walk('mine'); // 1,100 px with the 100 carried: 2 XP, 200 px carried
  assert.equal(sim.account.skills.vigor.xp, 6);
  sim.walk('pond'); sim.walk('mine'); // 2,200 more with 200 carried: 4 XP, 400 carried
  assert.equal(sim.account.skills.vigor.xp, 10);
  assert.deepEqual(sim.walk('mine'), { seconds: 0, pixels: 0, entries: [] });
  assert.throws(() => sim.walk('moon'), /no node moon/);
});

test('an activity is done at a node that offers it', () => {
  const sim = make();
  assert.throws(() => sim.act('fish/raw_crab'), /raw_crab is not offered at home_bank/);
  sim.walk('pond');
  sim.act('fish/raw_crab');
  assert.equal(sim.items.get('raw_crab'), 1);
});

test('a task walks to its node first; gathering goes to the bank and back each time the bag is full', () => {
  const sim = make();
  const r = sim.runTask({ kind: 'skilling', skill: 'fish', activity: 'fish/raw_crab', node: 'pond', quantity: 9 });
  // 10 s to the pond, 9 actions of 5 s, a trip of 2 x 100 px after the 4th and the 8th item
  assert.equal(r.seconds, 10 + 45 + 2 * 20);
  assert.equal(r.trips, 2);
  assert.equal(sim.place, 'pond');
  assert.equal(sim.items.get('raw_crab'), 9);
});

test('processing carries a bag of inputs at a time: a trip after every bagful of actions, and none left over at the task\'s end', () => {
  const sim = make();
  sim.items.set('raw_crab', 20);
  const r = sim.runTask({ kind: 'skilling', skill: 'cook', activity: 'cook/crab', node: 'mine', quantity: 8 });
  assert.equal(r.trips, 1); // after the 4th action; the 8th ends the task
  assert.equal(r.seconds, 100 + 40 + 200);
});

test('the next task at the same node keeps what is in the bag; a walk elsewhere passes a bank and empties it', () => {
  const sim = make();
  sim.runTask({ kind: 'skilling', skill: 'fish', activity: 'fish/raw_crab', node: 'pond', quantity: 3 });
  const again = sim.runTask({ kind: 'skilling', skill: 'fish', activity: 'fish/raw_crab', node: 'pond', quantity: 3 });
  assert.equal(again.trips, 1); // the 4th item of the two tasks fills the bag
  sim.walk('mine'); sim.walk('pond');
  assert.equal(sim.runTask({ kind: 'skilling', skill: 'fish', activity: 'fish/raw_crab', node: 'pond', quantity: 3 }).trips, 0);
});

test('on the real game: a fresh account walks at the game\'s own speed along the game\'s own route', { skip: logMissing() || false }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 1 });
  near(walkSpeed(sim.d, g.G, g.modules).base, 10.201);
  assert.equal(sim.place, g.G.RESPAWN_NODE_ID);
  const pixels = sim.d.getPathDistance(sim.place, 'cropshore_seaside');
  assert.ok(pixels > 300);
  const r = sim.walk('cropshore_seaside');
  near(r.seconds, pixels / 10.201, 1e-6);
  assert.equal(sim.account.skills.vigor.xp, Math.floor(pixels / 500));
  sim.d.unlocks.relics = { telescope_t0: true };
  near(walkSpeed(sim.d, g.G, g.modules).bonus, g.G.TELESCOPE_MOVE_SPEED_BONUS_PER);
});
