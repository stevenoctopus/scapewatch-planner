// Crafting in the simulator (src/solver/sim/craft.js and play.js craft): recipes of the Smith, Craft and Imbue panels.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

// a small game under the game's own names
const G = {
  XP_HARD_CAP: 1e6, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0,
  TIER_LEVELS: [1, 3], BLUEPRINT_ALMS_REQUIREMENTS: [2, 4],
  maxLevelFor: () => 5, collectionUnlockLuckXp: level => level * 10,
  recipeMaterialsFor: (r, s) => (r.materialsBySkill && r.materialsBySkill[s] ? [...r.materials, { itemId: r.materialsBySkill[s], qty: 1 }] : r.materials),
};
const world = () => ({
  G,
  items: {
    copper_dagger: { tier: 0, slot: 'mainhand' }, tin_dagger: { tier: 1, slot: 'mainhand' }, leather_arrow: { tier: 0, slot: 'ammo', batchSize: 15 },
    god_dagger: { tier: 0, slot: 'mainhand' }, tin_whetstone: { tier: 0, slot: 'ammo' }, ring: { tier: 0, slot: 'ring1' },
  },
  recipes: {
    copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 20 },
    tin_dagger: { skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 10 }], xpPerCraft: 30 },
    leather_arrow: { skill: 'craft', materials: [{ itemId: 'leather_strips', qty: 1 }], xpPerCraft: 2 },
    god_dagger: { skill: 'smith', materials: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'god_gem', qty: 1 }], xpPerCraft: 0, requiresTrimmedCape: true },
    tin_whetstone: { skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 10 }], xpPerCraft: 0 },
    ring: { skill: 'smith', skills: ['smith', 'craft'], materials: [{ itemId: 'gem', qty: 1 }], materialsBySkill: { smith: 'copper_bar', craft: 'leather_strips' }, xpPerCraft: 5 },
  },
  whetstones: { tin_whetstone: 2 },
});
const client = () => ({ skills: null, unlocks: {}, capes: {}, collections: {}, collectionsCount: 0, getSkillXpBonus: () => 0.5 });
const firstDagger = { id: 'skilling_create/smith/copper_dagger', section: 'skilling_create', group: 'smith', itemId: 'copper_dagger',
  need: { ways: [{ from: { of: 'craft', item: 'copper_dagger' }, chance: 1 }] } };
const make = (d = client()) => newSim({
  G, d, skills: ['smith', 'craft', 'alms', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
  activities: new Map(), entries: [firstDagger], uniform: () => 0.5, world: world(),
});
const held = sim => Object.fromEntries([...sim.items].filter(([, n]) => n > 0));

test('a craft uses its materials, stores what it makes, pays the recipe\'s XP once without a bonus, takes no time and stamps its entry', () => {
  const sim = make();
  sim.items.set('copper_bar', 25);
  const r = sim.craft('copper_dagger', { quantity: 2 });
  assert.deepEqual(held(sim), { copper_bar: 5, copper_dagger: 2 });
  assert.equal(sim.account.skills.smith.xp, 40); // rule craft.xp: the XP bonus is not counted
  assert.equal(sim.clock, 0);
  assert.deepEqual(r, { made: 2, xp: 40, entries: ['skilling_create/smith/copper_dagger'] });
  assert.equal(sim.account.skills.luck.xp, 10);
});

test('ammo is made a batch at a time', () => {
  const sim = make();
  sim.items.set('leather_strips', 3);
  assert.equal(sim.craft('leather_arrow', { quantity: 3 }).made, 45);
  assert.deepEqual(held(sim), { leather_arrow: 45 });
});

test('a recipe two skills can make takes the materials and pays the XP of the skill it is made with', () => {
  const sim = make();
  sim.items.set('gem', 2); sim.items.set('leather_strips', 1); sim.items.set('copper_bar', 1);
  sim.craft('ring', { skill: 'craft' });
  assert.deepEqual(held(sim), { gem: 1, copper_bar: 1, ring: 1 });
  assert.equal(sim.account.skills.craft.xp, 5);
  sim.craft('ring');
  assert.deepEqual(held(sim), { ring: 2 });
  assert.equal(sim.account.skills.smith.xp, 5);
  assert.throws(() => sim.craft('ring', { skill: 'alms' }), /alms does not make ring/);
});

test('a craft the account may not make is refused and changes nothing', () => {
  const sim = make();
  assert.throws(() => sim.craft('copper_dagger'), /copper_dagger needs 10 copper_bar, 0 held/);
  sim.items.set('copper_bar', 19);
  assert.throws(() => sim.craft('copper_dagger', { quantity: 2 }), /needs 20 copper_bar, 19 held/);
  sim.items.set('tin_bar', 10);
  assert.throws(() => sim.craft('tin_dagger'), /tin_dagger needs smith level 3/);
  assert.throws(() => sim.craft('sword'), /no recipe makes sword/);
  assert.throws(() => sim.craft('copper_dagger', { quantity: 0 }), /quantity/);
  assert.deepEqual(held(sim), { copper_bar: 19, tin_bar: 10 });
  assert.equal(sim.account.skills.smith.xp, 0);
});

test('a God-tier recipe needs the trimmed cape of its skill; a whetstone its blueprints and the Alms level', () => {
  const d = client(), sim = make(d);
  sim.items.set('copper_dagger', 1); sim.items.set('god_gem', 1); sim.items.set('tin_bar', 20);
  assert.throws(() => sim.craft('god_dagger'), /god_dagger needs the trimmed smith cape/);
  d.capes.smith = { trimmedCape: true };
  sim.craft('god_dagger');
  assert.deepEqual(held(sim), { god_dagger: 1, tin_bar: 20 });
  d.unlocks.blueprints = { whetstone_blueprint_1: true };
  d.skills.alms.level = 4;
  assert.throws(() => sim.craft('tin_whetstone'), /tin_whetstone needs whetstone_blueprint_2/);
  d.unlocks.blueprints.whetstone_blueprint_2 = true;
  d.skills.alms.level = 3;
  assert.throws(() => sim.craft('tin_whetstone'), /tin_whetstone needs alms level 4/);
  d.skills.alms.level = 4;
  sim.craft('tin_whetstone');
  assert.equal(sim.items.get('tin_whetstone'), 1);
});

test('on the real game: ten copper bars make a fresh account its first dagger', { skip: logMissing() || false }, () => {
  const sim = gameSim(game(), logData(), { seed: 1 });
  sim.items.set('copper_bar', 10);
  const r = sim.craft('copper_dagger');
  assert.ok(r.entries.includes('skilling_create/smith/copper_dagger'));
  assert.equal(sim.account.skills.smith.xp, 20);
  assert.equal(sim.items.get('copper_dagger'), 1);
  assert.throws(() => sim.craft('copper_whetstone'), /needs whetstone_blueprint_1|needs alms level/);
});
