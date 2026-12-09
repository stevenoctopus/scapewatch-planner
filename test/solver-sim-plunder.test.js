// Plunder's danger in the simulator (src/solver/sim/play.js act and runTask): a failed attempt hurts, auto-eat
// answers it, and a death there loses what the bag holds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { G as FIGHT, SKILLS, client, scripted } from './solver/fights.js';

const G = { ...FIGHT, RESPAWN_NODE_ID: 'home_bank', plunderFailDamage: tier => tier + 1, DEATH_THIEVING_LOSE_INVENTORY: true,
  VIGOR_XP_PER_PIXELS: 500, INVENTORY_SLOTS: 28, SATCHEL_SLOTS_PER: 4 };
const nodes = [{ id: 'home_bank', type: 'bank' }, { id: 'alley', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100 }];
// tier 2: a failed attempt deals 3; tier 9: 10. The account has 20 HP (Life 1).
const pockets = tier => ({ skill: 'plunder', id: 'pockets', tier, level: 1, kind: 'gathering', xp: 10, nodes: ['alley'], loot: [{ itemId: 'trinket', weight: 1 }] });
const make = ({ tier = 2, seconds = 5 } = {}) => {
  const luck = { fail: true };
  const d = client({ nodesData: nodes, pathsData: { bankPaths: {} }, getPathDistance: (a, b) => (a === b ? 0 : 100),
    actionDurationFor: () => seconds, successChanceFor: () => 0.5 });
  const sim = newSim({
    G, d, skills: [...SKILLS, 'plunder'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map([['plunder/pockets', pockets(tier)]]), entries: [],
    uniform: () => (luck.fail ? 0.99 : 0.01), modules: scripted([], []), speed: () => ({ base: 10, bonus: 0 }),
    tooltips: { _computeHealBonus: () => 1, _computeFoodHealMult: () => 1.5, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 },
  });
  sim.walk('alley');
  return { sim, luck };
};

test('a failed Plunder attempt deals its tier + 1 in damage; a success gives one HP back; a Lucky attempt cannot fail', () => {
  const { sim, luck } = make();
  assert.equal(sim.vitals.hp, 20);
  const c = sim.act('plunder/pockets');
  assert.equal(c.failed, true);
  assert.equal(c.died, false);
  assert.equal(sim.vitals.hp, 17);
  sim.act('plunder/pockets', { lucky: true });
  assert.equal(sim.vitals.hp, 18);
  luck.fail = false;
  sim.act('plunder/pockets');
  assert.equal(sim.vitals.hp, 19);
});

test('auto-eat answers a failed attempt: a bite once HP is at the threshold and a food fits', () => {
  const { sim } = make();
  sim.items.set('shrimp', 2); // heals floor((6 + 1) x 1.5) = 10
  sim.act('plunder/pockets'); // 17: above three quarters of 20
  sim.act('plunder/pockets'); // 14: 6 missing, a shrimp would waste 4 of its 10
  assert.deepEqual([sim.vitals.hp, sim.items.get('shrimp')], [14, 2]);
  sim.act('plunder/pockets'); // 11: 9 missing, the shrimp fits
  assert.deepEqual([sim.vitals.hp, sim.items.get('shrimp'), sim.eaten], [20, 1, 1]);
});

test('no second bite before the eating cooldown has passed; out of HP is a death', () => {
  const { sim } = make({ tier: 9, seconds: 2 });
  sim.items.set('shrimp', 5);
  const at = sim.clock;
  sim.act('plunder/pockets'); // 10 HP at 2 s: a bite, back to 20; the next from 7 s
  assert.deepEqual([sim.vitals.hp, sim.eaten], [20, 1]);
  sim.act('plunder/pockets'); // 10 HP at 4 s: too soon
  assert.deepEqual([sim.vitals.hp, sim.eaten, sim.clock - at], [10, 1, 4]);
  const c = sim.act('plunder/pockets'); // 0 HP at 6 s
  assert.equal(c.died, true);
  assert.equal(sim.vitals.hp, 0);
});

test('dying on a Plunder task: the task ends unpaid, at a skilling skip\'s price and the gold, and what the bag held is lost', () => {
  const { sim, luck } = make({ tier: 9 });
  sim.items.set('gold', 500);
  sim.items.set('trinket', 3); // in the bank
  luck.fail = false;
  sim.act('plunder/pockets');
  sim.act('plunder/pockets'); // two trinkets in the bag
  assert.equal(sim.items.get('trinket'), 5);
  luck.fail = true;
  const r = sim.runTask({ kind: 'skilling', activity: 'plunder/pockets', quantity: 5, node: 'alley' });
  assert.equal(r.died, true);
  assert.equal(r.cooldowns, 2);
  assert.equal(sim.items.get('trinket'), 3);
  assert.deepEqual([sim.deaths, sim.credits, sim.items.get('gold')], [1, 25 - 5, 500 - 10 * 14]);
  assert.deepEqual([sim.place, sim.vitals.hp, sim.tasksDone.plunder], ['home_bank', 20, 0]);
  // the bag is empty again: the next items are counted from nothing
  luck.fail = false;
  sim.walk('alley');
  sim.act('plunder/pockets');
  assert.equal(sim.items.get('trinket'), 4);
});

test('a death anywhere else keeps the bag', () => {
  const { sim, luck } = make();
  luck.fail = false;
  sim.act('plunder/pockets');
  sim.die('slay');
  assert.equal(sim.items.get('trinket'), 1);
});
