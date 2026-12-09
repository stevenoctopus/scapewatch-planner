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
  EQUIPMENT_SLOTS: ['mainhand', 'ammo', 'ring1'], LOADOUT_DEFS: { melee_1: { family: 'melee' }, melee_2: { family: 'melee' } }, canEquipOnLoadout: () => true,
  COMBAT_LAMP_SKILLS: ['strike', 'heft'], GEM_COMBAT_XP: { feeble_gem: 1000, dire_gem: 10000 }, GEM_IDS_BY_TIER: ['feeble_gem', 'dire_gem'], SCRAP_GEM_COST_BY_TIER: [0, 100, 250],
  isCombatXpItem(id, it) { return !!it && (it.consumableType === 'combat_lamp' || (it.type === 'gem' && this.GEM_COMBAT_XP[id] !== undefined)); },
  combatXpFlat(id, it) { return !it ? 0 : it.consumableType === 'combat_lamp' ? it.xpFlat || 0 : (it.type === 'gem' && this.GEM_COMBAT_XP[id]) || 0; },
  maxLevelFor: () => 5, collectionUnlockLuckXp: level => level * 10,
  recipeMaterialsFor: (r, s) => (r.materialsBySkill && r.materialsBySkill[s] ? [...r.materials, { itemId: r.materialsBySkill[s], qty: 1 }] : r.materials),
};
const world = () => ({
  G,
  items: {
    copper_dagger: { tier: 0, slot: 'mainhand' }, tin_dagger: { tier: 1, slot: 'mainhand' }, leather_arrow: { tier: 0, slot: 'ammo', batchSize: 15 },
    feeble_copper_dagger: { tier: 0, slot: 'mainhand', gemTier: 1 }, dire_copper_dagger: { tier: 0, slot: 'mainhand', gemTier: 2 },
    feeble_gem: { type: 'gem' }, dire_gem: { type: 'gem' }, god_gem: { type: 'gem' }, war_lamp: { consumableType: 'combat_lamp', xpFlat: 500 }, copper_bar: {},
    god_dagger: { tier: 0, slot: 'mainhand' }, tin_whetstone: { tier: 0, slot: 'ammo' }, ring: { tier: 0, slot: 'ring1' },
  },
  recipes: {
    copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 20 },
    tin_dagger: { skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 10 }], xpPerCraft: 30 },
    leather_arrow: { skill: 'craft', materials: [{ itemId: 'leather_strips', qty: 1 }], xpPerCraft: 2 },
    feeble_copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'feeble_gem', qty: 1 }], xpPerCraft: 0 },
    dire_copper_dagger: { skill: 'smith', materials: [{ itemId: 'feeble_copper_dagger', qty: 1 }, { itemId: 'feeble_gem', qty: 1 }, { itemId: 'dire_gem', qty: 1 }], xpPerCraft: 0 },
    god_dagger: { skill: 'smith', materials: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'god_gem', qty: 1 }], xpPerCraft: 0, requiresTrimmedCape: true },
    tin_whetstone: { skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 10 }], xpPerCraft: 0 },
    ring: { skill: 'smith', skills: ['smith', 'craft'], materials: [{ itemId: 'gem', qty: 1 }], materialsBySkill: { smith: 'copper_bar', craft: 'leather_strips' }, xpPerCraft: 5 },
  },
  whetstones: { tin_whetstone: 2 },
  finishing: new Map([
    ['skirmish_t0', [{ unfPotionId: 'unf_skirmish', rawId: 'copper_ore', procId: 'copper_bar', resultId: 'skirmish_t0', tier: 0, xp: 16 }]],
    ['soup_t1', [{ unfPotionId: 'unf_soup', rawId: 'raw_crab', procId: null, resultId: 'soup_t1', tier: 1, xp: 23, cookXP: 20 },
      { unfPotionId: 'unf_soup', rawId: 'raw_perch', procId: null, resultId: 'soup_t1', tier: 1, xp: 23, cookXP: 20 }]],
  ]),
});
const client = () => ({ skills: null, unlocks: {}, capes: {}, collections: {}, collectionsCount: 0, equipmentLoadouts: {}, itemsData: world().items, getSkillXpBonus: () => 0.5 });
const firstDagger = { id: 'skilling_create/smith/copper_dagger', section: 'skilling_create', group: 'smith', itemId: 'copper_dagger',
  need: { ways: [{ from: { of: 'craft', item: 'copper_dagger' }, chance: 1 }] } };
const make = (d = client()) => newSim({
  G, d, skills: ['smith', 'craft', 'alms', 'life', 'luck', 'strike', 'heft', 'brew', 'cook'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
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

test('a gem upgrade uses the weapon up: a loadout that wore it, with no copy left, has the slot emptied', () => {
  const sim = make();
  sim.items.set('copper_dagger', 2); sim.items.set('feeble_gem', 1);
  sim.equip('melee_1', 'copper_dagger'); sim.equip('melee_2', 'copper_dagger');
  sim.craft('feeble_copper_dagger');
  assert.deepEqual(held(sim), { copper_dagger: 1, feeble_copper_dagger: 1 });
  assert.deepEqual(sim.d.equipmentLoadouts, { melee_1: { mainhand: 'copper_dagger' }, melee_2: {} });
});

test('a gem or a combat lamp used pays its flat XP to one attack skill, as one gain', () => {
  const sim = make();
  sim.items.set('feeble_gem', 3); sim.items.set('war_lamp', 1);
  assert.deepEqual(sim.useLamp('feeble_gem', 'heft', { quantity: 2 }), { xp: 2000, entries: [] });
  sim.useLamp('war_lamp', 'strike');
  assert.equal(sim.account.skills.heft.xp, 2000);
  assert.equal(sim.account.skills.strike.xp, 500);
  assert.deepEqual(held(sim), { feeble_gem: 1 });
  assert.throws(() => sim.useLamp('feeble_gem', 'smith'), /feeble_gem pays strike, heft only/);
  assert.throws(() => sim.useLamp('feeble_gem', 'heft', { quantity: 2 }), /2 feeble_gem asked, 1 held/);
  assert.throws(() => sim.useLamp('copper_bar', 'heft'), /copper_bar pays no XP/);
});

test('scrapping a gem weapon destroys it, returns every gem of its upgrades and costs gold by its gem tier', () => {
  const sim = make();
  sim.items.set('dire_copper_dagger', 1); sim.items.set('gold', 300);
  sim.equip('melee_1', 'dire_copper_dagger');
  assert.deepEqual(sim.scrap('dire_copper_dagger'), { gems: { feeble_gem: 2, dire_gem: 1 }, gold: 250 });
  assert.deepEqual(held(sim), { gold: 50, feeble_gem: 2, dire_gem: 1 });
  assert.deepEqual(sim.d.equipmentLoadouts.melee_1, {});
  sim.items.set('feeble_copper_dagger', 1); sim.items.set('copper_dagger', 1);
  assert.throws(() => sim.scrap('feeble_copper_dagger'), /needs 100 gold, 50 held/);
  assert.throws(() => sim.scrap('copper_dagger'), /copper_dagger holds no gems/);
  assert.throws(() => sim.scrap('dire_copper_dagger'), /no dire_copper_dagger held/);
});

test('finishing a potion uses the unfinished potion, the raw and its processed form, and pays Brew XP without a bonus', () => {
  const sim = make();
  sim.items.set('unf_skirmish', 3); sim.items.set('copper_ore', 2); sim.items.set('copper_bar', 2);
  assert.deepEqual(sim.finish('skirmish_t0', { quantity: 2 }), { made: 2, xp: { brew: 32 }, entries: [] });
  assert.deepEqual(held(sim), { unf_skirmish: 1, skirmish_t0: 2 });
  assert.equal(sim.account.skills.brew.xp, 32);
  assert.equal(sim.clock, 0);
  assert.throws(() => sim.finish('skirmish_t0'), /skirmish_t0 needs 1 copper_ore, 0 held/);
  assert.throws(() => sim.finish('tonic'), /no finishing recipe makes tonic/);
});

test('a finishing recipe with several rows takes the row asked for, or the first one that can be made; its other XP is paid too', () => {
  const sim = make();
  sim.items.set('unf_soup', 2); sim.items.set('raw_perch', 2);
  assert.throws(() => sim.finish('soup_t1'), /soup_t1 needs brew level 3/);
  sim.account.skills.brew.level = 3;
  assert.deepEqual(sim.finish('soup_t1').xp, { brew: 23, cook: 20 }); // no crab held: the perch row
  assert.throws(() => sim.finish('soup_t1', { rawId: 'raw_crab' }), /soup_t1 needs 1 raw_crab, 0 held/);
  assert.throws(() => sim.finish('soup_t1', { rawId: 'raw_eel' }), /no row of soup_t1 takes raw_eel/);
  sim.finish('soup_t1', { rawId: 'raw_perch' });
  assert.deepEqual(held(sim), { soup_t1: 2 });
  assert.equal(sim.account.skills.cook.xp, 40);
});

test('on the real game: ten copper bars make a fresh account its first dagger', { skip: logMissing() || false }, () => {
  const sim = gameSim(game(), logData(), { seed: 1 });
  sim.items.set('copper_bar', 10);
  const r = sim.craft('copper_dagger');
  assert.ok(r.entries.includes('skilling_create/smith/copper_dagger'));
  assert.equal(sim.account.skills.smith.xp, 20);
  assert.equal(sim.items.get('copper_dagger'), 1);
  assert.throws(() => sim.craft('copper_whetstone'), /needs whetstone_blueprint_1|needs alms level/);
  // a Feeble Gem upgrades it; scrapping gives the gem back and the dagger is gone; the gem then pays its XP
  sim.items.set('feeble_gem', 1); sim.items.set('gold', 100);
  sim.equip('melee_1', 'copper_dagger');
  sim.craft('feeble_copper_dagger');
  assert.deepEqual(sim.d.equipmentLoadouts.melee_1, {});
  assert.deepEqual(sim.scrap('feeble_copper_dagger'), { gems: { feeble_gem: 1 }, gold: 100 });
  assert.equal(sim.items.get('feeble_copper_dagger'), 0);
  assert.equal(sim.useLamp('feeble_gem', 'heft').xp, 1000);
  assert.equal(sim.account.skills.heft.xp, 1000);
});
