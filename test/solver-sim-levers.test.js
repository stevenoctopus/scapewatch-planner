// Levers and skill credits in the simulator (src/solver/sim/levers.js and play.js). Hand-made game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { leverCost, leverRange } from '../src/solver/sim/levers.js';
import { seq, G as FG, SKILLS, client, scripted } from './solver/fights.js';

const G = { ...FG, LEVER_MIN: -5, LEVER_MAX: 5, PROCESSING_LEVER_MIN: -3, STARTING_TOTAL_SKILL_CREDITS: 200, STARTING_INDIVIDUAL_SKILL_CREDITS: 10,
  TOTAL_CREDIT_PER_LEVEL_UP: 1, INDIVIDUAL_CREDIT_PER_TASK_COMPLETE: 1,
  totalCreditCostToPosition: e => 25 * (2 ** Math.abs(e) - 1), individualCreditCostToPosition: e => 5 * (2 ** Math.abs(e) - 1) };
const slime = { life: 5, attackStyle: 'crush', attackSpeed: 10, slayLevel: 1 };
const encounter = { taskId: 'slime', slayRequired: 1, mobs: [{ mobType: 'slime' }], rareDrops: [], lootTable: [{ itemId: null, weight: 1 }] };
const activities = new Map([['fish/raw_crab', { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20 }],
  ['cook/crab', { skill: 'cook', id: 'crab', tier: 0, level: 1, kind: 'processing', xp: 20 }]]);
const make = (over = {}) => newSim({ G, d: client(), skills: [...SKILLS, 'cook'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities, entries: [], uniform: seq(0.999),
  modules: scripted([10, 10], []), encounters: [encounter], mobTypes: { slime },
  tooltips: { _computeHealBonus: () => 1, _computeFoodHealMult: () => 1.5, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 }, ...over });
const total = sim => Object.values(sim.account.skills).reduce((t, s) => t + s.level, 0);

test('a lever\'s cost to a position: the shared pool\'s levers double from 25, a skill\'s own from 5; a node lever is free up to its bank\'s diary tier', () => {
  assert.deepEqual([0, 1, -1, 2, 5].map(p => leverCost(G, 'skill', p)), [0, 25, 25, 75, 775]);
  assert.deepEqual([0, 1, 2, -3].map(p => leverCost(G, 'weight', p)), [0, 5, 15, 35]);
  assert.equal(leverCost(G, 'quantity', 2), 15);
  assert.deepEqual([1, 2, 3, -3, -1].map(p => leverCost(G, 'node', p, 2)), [0, 0, 20, 20, 0]);
  assert.equal(leverCost(G, 'node', 3), 35);
});

test('a lever moves between -5 and 5; the quantity lever of a processing activity stops at -3', () => {
  assert.deepEqual(leverRange(G, 'skill'), [-5, 5]);
  assert.deepEqual(leverRange(G, 'quantity', { processing: true }), [-3, 5]);
  assert.deepEqual(leverRange(G, 'weight', { processing: true }), [-5, 5]);
});

test('skill, Quests and Luck levers are paid from the shared pool, and lowering one gives its credits back', () => {
  const sim = make(), levels = total(sim);
  // the shared pool is 200 and the total level: the levels an account starts with count too
  assert.ok(levels >= SKILLS.length + 1);
  assert.deepEqual([sim.skillCredits.shared, sim.skillCredits.own.fish], [200 + levels, 10]);
  assert.deepEqual(sim.setLever({ lever: 'skill', skill: 'fish', to: 2 }), { from: 0, to: 2, cost: 75 });
  assert.deepEqual([sim.skillCredits.shared, sim.levers.skills.fish], [125 + levels, 2]);
  assert.equal(sim.setLever({ lever: 'skill', skill: 'fish', to: -1 }).cost, -50);
  sim.setLever({ lever: 'skill', skill: 'quests', to: 1 });
  sim.setLever({ lever: 'skill', skill: 'luck', to: 2 });
  assert.deepEqual([sim.skillCredits.shared, sim.levers.skills], [200 + levels - 25 - 25 - 75, { fish: -1, quests: 1, luck: 2 }]);
  assert.throws(() => sim.setLever({ lever: 'skill', skill: 'cook', to: 5 }), new RegExp('775 skill credits asked, ' + (75 + levels) + ' held'));
  assert.throws(() => sim.setLever({ lever: 'skill', skill: 'cook', to: 6 }), /between -5 and 5/);
  assert.throws(() => sim.setLever({ lever: 'skill', skill: 'nope', to: 1 }), /no skill nope/);
});

test('an activity\'s weight and quantity levers, a mob\'s and a node\'s are paid from the skill\'s own pool', () => {
  const sim = make({ diaryTier: node => (node === 'pond' ? 1 : 0) });
  assert.equal(sim.setLever({ lever: 'weight', skill: 'fish', id: 'raw_crab', to: 1 }).cost, 5);
  assert.equal(sim.setLever({ lever: 'quantity', skill: 'fish', id: 'raw_crab', to: -1 }).cost, 5);
  assert.deepEqual([sim.skillCredits.own.fish, sim.levers.activities.fish.raw_crab], [0, { weight: 1, quantity: -1 }]);
  assert.throws(() => sim.setLever({ lever: 'weight', skill: 'fish', id: 'raw_crab', to: 2 }), /10 fish credits asked, 0 held/);
  assert.throws(() => sim.setLever({ lever: 'quantity', skill: 'cook', id: 'crab', to: -4 }), /between -3 and 5/);
  assert.throws(() => sim.setLever({ lever: 'weight', skill: 'fish', id: 'nope', to: 1 }), /no activity fish\/nope/);
  assert.equal(sim.setLever({ lever: 'weight', skill: 'slay', id: 'slime', to: 1 }).cost, 5); // a mob's lever is the Slay pool's
  // the pond's bank has a diary tier of 1: the first pip is free there
  assert.equal(sim.setLever({ lever: 'node', skill: 'cook', id: 'pond', to: 2 }).cost, 10);
  assert.equal(sim.setLever({ lever: 'node', skill: 'slay', id: 'pier', to: -1 }).cost, 5);
  assert.deepEqual([sim.skillCredits.own.cook, sim.skillCredits.own.slay, sim.levers.nodes], [0, 0, { cook: { pond: 2 }, slay: { pier: -1 } }]);
});

test('credits come in: one shared credit a level gained, one of the skill\'s own a finished task', () => {
  const sim = make(), levels = total(sim);
  sim.account.addXp('fish', 100); // Fish 1 to 3
  assert.equal(sim.skillCredits.shared, 200 + levels + 2);
  sim.runTask({ kind: 'skilling', activity: 'fish/raw_crab', quantity: 1 });
  assert.equal(sim.skillCredits.own.fish, 11);
  sim.slayTask({ kind: 'slay', taskId: 'slime', quantity: 1 });
  assert.equal(sim.skillCredits.own.slay, 11);
});
