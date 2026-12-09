// Treasure scrolls and chests in the simulator (src/solver/sim/scrolls.js and play.js): a scroll rolled by Bard, its
// steps done by walking past their spots or by Discover, the chest it becomes, and what an opened chest gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverTools, newScroll, passes, stepsPassed, stepByDiscover, chestRow, chestQuantity } from '../src/solver/sim/scrolls.js';
import { newSim } from '../src/solver/sim/play.js';
import { PLAN } from '../src/solver/sim/readings.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const G = {
  XP_HARD_CAP: 1e6, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0, REROLL_CREDIT_PER_TASK_COMPLETE: 1,
  GOD_RESOURCE_CONVERSION: {}, CHAOS_RESOURCE_CONVERSION: {}, maxLevelFor: () => 5, collectionUnlockLuckXp: () => 0, activityFailXP: () => 1,
  VIGOR_XP_PER_PIXELS: 500, INVENTORY_SLOTS: 28, SATCHEL_SLOTS_PER: 4, RESPAWN_NODE_ID: 'home_bank',
  MOVEMENT_POTION_LOOKUP: {}, COMBAT_POTION_BOOSTS: {}, SPIRIT_POTION_LOOKUP: {},
  DISCOVERY_POTION_LOOKUP: { finder: { tier: 5, charges: 2, chestBonusRolls: 1 } }, DISCOVERY_TASK_BONUS: 1,
  scrollSteps: tier => Math.ceil((tier + 1) / 2), SCROLL_PROXIMITY_RADIUS: 20, scrollStepChance: level => level / 10,
  scrollBankLimit: tools => 1 + (tools || 0), chestCompletionXP: tier => (tier + 1) * 250, MAX_CHESTS_PER_OPEN: 3,
  TELEPORT_TIER_THRESHOLDS: { 3: 50 }, TELEPORT_DISTANCE_THRESHOLD: 50, INDIVIDUAL_CREDIT_PER_TASK_COMPLETE: 0,
  COIN_PURSE_GOLD_BONUS_PER: 0.5, LOOTERS_SACK_CHEST_QTY_PER: 0.1, CHEST_LOOT_QTY_MIN: 5, CHEST_LOOT_QTY_MAX: 20,
};
const items = {
  lens_t1: { unlockType: 'tool', unlockSkill: 'discover' }, lens_d1: { unlockType: 'tool', unlockSkill: 'discover' },
  rod_t1: { unlockType: 'tool', unlockSkill: 'fish' }, gold: { stackable: true }, ore: { stackable: true },
  sword: { type: 'equipment', slot: 'mainhand' }, wayfarer_wrap_t1: { type: 'equipment', slot: 'belt' }, bolt: { type: 'equipment', slot: 'ammo', stackable: true },
};

test('the scroll limit counts the Discover tools owned, and no other skill\'s', () => {
  assert.equal(discoverTools({ unlocks: {}, itemsData: items }), 0);
  assert.equal(discoverTools({ unlocks: { tools: { lens_t1: true, lens_d1: true, rod_t1: true } }, itemsData: items }), 2);
});

test('a new scroll has scrollSteps(tier) steps, one per target, none done', () => {
  assert.deepEqual(newScroll(G, 2, ['pond', 'mine']), {
    tier: 2, steps: [{ targetNodeId: 'pond', completed: false }, { targetNodeId: 'mine', completed: false }], completedSteps: 0, totalSteps: 2,
  });
  assert.throws(() => newScroll(G, 2, ['pond']), /a tier 2 scroll has 2 steps, 1 targets given/);
});

test('a walk passes a spot when any stretch of it comes within the radius, not only its corners', () => {
  const walk = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }];
  assert.equal(passes(walk, { x: 50, y: 20 }, 20), true);   // beside the middle of the first stretch
  assert.equal(passes(walk, { x: 50, y: 21 }, 20), false);
  assert.equal(passes(walk, { x: 100, y: 120 }, 20), true); // past the end, within reach of the last point
  assert.equal(passes(walk, { x: -30, y: 0 }, 20), false);
  assert.equal(passes([{ x: 5, y: 5 }], { x: 5, y: 20 }, 20), true); // standing still
});

test('a walk does every step whose spot it passes; a scroll with all steps done is finished and leaves the scrolls held', () => {
  const d = { scrolls: { a: newScroll(G, 2, ['pond', 'mine']), b: newScroll(G, 0, ['mine']), c: newScroll(G, 1, ['far']) } };
  const spots = { pond: { x: 50, y: 10 }, mine: { x: 100, y: 0 }, far: { x: 900, y: 900 } };
  const done = stepsPassed(d, G, [{ x: 0, y: 0 }, { x: 60, y: 0 }], id => spots[id]);
  assert.deepEqual(done, { steps: 1, finished: [] });
  assert.equal(d.scrolls.a.completedSteps, 1);
  assert.equal(d.scrolls.a.steps[0].completed, true);
  assert.deepEqual(stepsPassed(d, G, [{ x: 60, y: 0 }, { x: 100, y: 0 }], id => spots[id]), { steps: 2, finished: [{ id: 'a', tier: 2 }, { id: 'b', tier: 0 }] });
  assert.deepEqual(Object.keys(d.scrolls), ['c']);
  // a spot the map does not know is never passed
  assert.deepEqual(stepsPassed(d, G, [{ x: 900, y: 900 }], () => null), { steps: 0, finished: [] });
});

test('a Discover action does one step, picked alike among the open steps of scrolls up to one tier above the activity', () => {
  const d = { scrolls: { a: newScroll(G, 2, ['pond', 'mine']), b: newScroll(G, 0, ['mine']), c: newScroll(G, 4, ['x', 'y', 'z']) } };
  // level 3: a chance of 0.3; the first number is the chance roll, the second picks the step
  assert.deepEqual(stepByDiscover(d, G, { tier: 1, level: 3, uniform: seq(0.3) }), { steps: 0, finished: [] });
  // three open steps are in reach of a tier 1 activity (a's two and b's one; c is tier 4): 0.67 picks the third
  assert.deepEqual(stepByDiscover(d, G, { tier: 1, level: 3, uniform: seq(0.29, 0.67) }), { steps: 1, finished: [{ id: 'b', tier: 0 }] });
  assert.deepEqual(stepByDiscover(d, G, { tier: 1, level: 3, uniform: seq(0.29, 0.5) }), { steps: 1, finished: [] });
  assert.equal(d.scrolls.a.steps[1].completed, true);
  // a tier 0 activity reaches tier 1 scrolls at most: none is held
  assert.deepEqual(stepByDiscover(d, G, { tier: 0, level: 3, uniform: seq(0) }), { steps: 0, finished: [] });
  assert.equal(d.scrolls.a.completedSteps, 1);
});

test('a chest roll lands on a row of the table by its weight', () => {
  const table = [{ itemId: 'ore', weight: 20 }, { itemId: 'gold', weight: 40 }, { itemId: 'sword', weight: 1 }];
  assert.equal(chestRow(table, seq(0)).itemId, 'ore');
  assert.equal(chestRow(table, seq(20 / 61)).itemId, 'gold');
  assert.equal(chestRow(table, seq(60.5 / 61)).itemId, 'sword');
});

test('a chest roll gives 5 to 20 of its item, each amount alike, and a tenth more for every Looter\'s Sack, rounded down', () => {
  const d = { unlocks: {} };
  assert.equal(chestQuantity(G, d, seq(0)), 5);
  assert.equal(chestQuantity(G, d, seq(0.999)), 20);
  assert.equal(chestQuantity(G, d, seq(1 / 16)), 6);
  d.unlocks.lootersSacks = { looters_sack_t0: true, looters_sack_t3: true, looters_sack_t5: false };
  assert.equal(chestQuantity(G, d, seq(0)), 6);      // 5 x 1.2
  assert.equal(chestQuantity(G, d, seq(4 / 16)), 10); // 9 x 1.2 = 10.8
});

// --- in play: a map on a cross, the bank in the middle ---
const nodes = [
  { id: 'home_bank', type: 'bank', position: { x: 0, y: 0 } },
  { id: 'pond', type: 'skill', position: { x: 100, y: 0 }, nearestBankId: 'home_bank', nearestBankDistance: 100 },
  { id: 'mine', type: 'skill', position: { x: 1000, y: 0 }, nearestBankId: 'home_bank', nearestBankDistance: 1000 },
  { id: 'hill', type: 'skill', position: { x: 0, y: 500 }, nearestBankId: 'home_bank', nearestBankDistance: 500 },
  { id: 'inn', type: 'skill', position: { x: 0, y: 200 }, nearestBankId: 'home_bank', nearestBankDistance: 200 },
  { id: 'survey', type: 'skill', position: { x: -300, y: 0 }, nearestBankId: 'home_bank', nearestBankDistance: 300 },
  { id: 'gate', type: 'skill', position: { x: 0, y: 100 }, nearestBankId: 'home_bank', nearestBankDistance: 100 },
  { id: 'den', type: 'combat', position: { x: -900, y: 0 }, nearestBankId: 'home_bank', nearestBankDistance: 900 },
];
const at = id => nodes.find(n => n.id === id).position;
const client = () => ({
  skills: null, unlocks: {}, collections: {}, collectionsCount: 0, nodesData: nodes, pathsData: { bankPaths: {} }, itemsData: items,
  activePotions: { movement: [] },
  // every route goes by the bank, as the game's do
  computeWaypoints: (a, b) => [...new Set([a, 'home_bank', b])].map(at),
  getPathDistance(a, b) { const p = this.computeWaypoints(a, b); let t = 0; for (let i = 1; i < p.length; i++) t += Math.hypot(p[i].x - p[i - 1].x, p[i].y - p[i - 1].y); return a === b ? 0 : t; },
  actionDurationFor: () => 5, successChanceFor: () => 0.5, doubleGatherOrSaveFor: () => 0, getSkillXpBonus: () => 0,
});
const tune = { skill: 'bard', id: 'tune', tier: 0, level: 1, kind: 'gathering', xp: 5, nodes: ['inn'], loot: [{ itemId: 'scroll_drop', weight: 1 }, { itemId: 'scroll_drop', weight: 1 }] };
const rocks = { skill: 'discover', id: 'rocks', tier: 0, level: 1, kind: 'processing', xp: 5, nodes: ['survey'], loot: [{ itemId: null, weight: 1 }, { itemId: null, weight: 19 }] };
const hum = { skill: 'bard', id: 'hum', tier: 0, level: 1, kind: 'gathering', xp: 5, nodes: ['inn'], loot: [{ itemId: 'note', weight: 1 }] };
const chestEntry = tier => ({ id: 'chest/t' + tier, section: 'skilling_gather', group: 'discover', itemId: 'treasure_chest_t' + tier, need: { ways: [{ from: { of: 'scroll', tier }, chance: 1 }] } });
const table = [{ itemId: 'ore', weight: 20 }, { itemId: 'gold', weight: 40 }, { itemId: 'sword', weight: 1 }, { itemId: 'wayfarer_wrap_t1', weight: 1 }];
const make = (uniform, { d = client(), entries = [chestEntry(0), chestEntry(1), chestEntry(2)], chests = { 1: table }, readings, game = G } = {}) => newSim({
  G: game, d, skills: ['bard', 'discover', 'vigor', 'life', 'luck'], xpTable: { 1: 0, 2: 3000, 3: 10000, 4: 30000, 5: 90000 },
  activities: new Map([['bard/tune', tune], ['bard/hum', hum], ['discover/rocks', rocks]]), entries, uniform, chests, readings,
  speed: () => ({ base: 10, bonus: 0 }), tooltips: { _computePotionEfficiency: () => 1 },
});

test('a Bard scroll row puts a scroll on the client copy, each step at a skill node drawn alike; it takes no room in the bag', () => {
  // per action: the success roll, the loot row, then one number per step for its spot (six skill nodes on this map)
  const sim = make(seq(0.1, 0.9, 0.2, 0.1, 0.1, 0.99));
  sim.walk('inn');
  sim.act('bard/tune'); // the second scroll row: tier 1, one step, 0.2 of six nodes: the mine
  sim.act('bard/tune'); // the first row: tier 0, one step, 0.99: the gate, the last of them
  const held = Object.values(sim.d.scrolls);
  assert.deepEqual(held, [
    { tier: 1, steps: [{ targetNodeId: 'mine', completed: false }], completedSteps: 0, totalSteps: 1 },
    { tier: 0, steps: [{ targetNodeId: 'gate', completed: false }], completedSteps: 0, totalSteps: 1 },
  ]);
  assert.equal(sim.scrolls, sim.d.scrolls);
  assert.equal(sim.items.get('scroll_t1'), undefined);
});

test('a scroll rolled while its tier is full is lost; each Discover tool owned makes room for one more a tier', () => {
  const sim = make(() => 0.4); // every action: a tier 0 scroll
  sim.walk('inn');
  sim.act('bard/tune'); sim.act('bard/tune');
  assert.equal(Object.keys(sim.scrolls).length, 1);
  sim.d.unlocks.tools = { lens_t1: true, rod_t1: true };
  sim.act('bard/tune'); sim.act('bard/tune');
  assert.equal(Object.keys(sim.scrolls).length, 2);
  // the rule read the other way: the scroll over the limit is kept
  const kept = make(() => 0.4, { readings: { ...PLAN, 'scroll.overLimit': 'kept' } });
  kept.walk('inn');
  kept.act('bard/tune'); kept.act('bard/tune');
  assert.equal(Object.keys(kept.scrolls).length, 2);
});

test('a walk does the steps it passes; the scroll with its last step done becomes a chest of its tier, which stamps the chest\'s entry', () => {
  const sim = make(() => 0.4);
  sim.scrolls.a = newScroll(G, 2, ['pond', 'hill']);
  sim.scrolls.b = newScroll(G, 0, ['den']);
  const out = sim.walk('mine'); // along the line from the bank to the mine, past the pond
  assert.equal(sim.scrolls.a.completedSteps, 1);
  assert.deepEqual(out.entries, []);
  const back = sim.walk('hill'); // by the bank to the hill: the scroll's last step
  assert.equal(sim.scrolls.a, undefined);
  assert.equal(sim.items.get('treasure_chest_t2'), 1);
  assert.deepEqual(back.entries, ['chest/t2']);
  assert.deepEqual(sim.scrollLog, [{ tier: 2, at: sim.clock, by: 'walk' }]);
  assert.equal(sim.scrolls.b.completedSteps, 0);
});

test('a teleport passes nothing on the way: only the spot it lands at counts', () => {
  const sim = make(() => 0.4);
  sim.d.activePotions.teleport = [{ potionId: 'perfect', tier: 3, chargesRemaining: 1 }];
  sim.scrolls.a = newScroll(G, 2, ['pond', 'mine']);
  sim.walk('mine', { task: true });
  assert.deepEqual(sim.scrolls.a.steps.map(s => s.completed), [false, true]);
});

test('a task\'s bank trip is a walk too: it does the steps between the task and its bank', () => {
  const sim = make(() => 0.4, { game: { ...G, INVENTORY_SLOTS: 2 } });
  sim.walk('inn');
  sim.scrolls.a = newScroll(G, 0, ['gate']); // rolled at the inn: the gate lies on the way to the bank
  const out = sim.runTask({ kind: 'skilling', activity: 'bard/hum', quantity: 3, node: 'inn' });
  assert.equal(out.trips, 1);
  assert.deepEqual(out.entries, ['chest/t0']);
  assert.equal(sim.items.get('treasure_chest_t0'), 1);
});

test('a successful Discover action rolls for a step at the chance of the Discover level; a failed one does not roll', () => {
  // per action: the success roll, the loot row, then the step's chance roll (0.1 at level 1 here) and its pick
  const sim = make(seq(0.1, 0.5, 0.05, 0));
  sim.walk('survey');
  sim.scrolls.a = newScroll(G, 1, ['mine']);
  const out = sim.act('discover/rocks');
  assert.deepEqual(out.entries, ['chest/t1']);
  assert.equal(sim.items.get('treasure_chest_t1'), 1);
  assert.deepEqual(sim.scrollLog, [{ tier: 1, at: sim.clock, by: 'discover' }]);
  const failed = make(seq(0.9, 0.05, 0));
  failed.walk('survey');
  failed.scrolls.a = newScroll(G, 1, ['mine']);
  assert.equal(failed.act('discover/rocks').failed, true);
  assert.equal(failed.scrolls.a.completedSteps, 0);
});

test('an opened chest pays its Discover XP and makes its loot rolls on the tier\'s table; no time passes', () => {
  // a tier 1 chest makes one loot roll: the row (ore, the first 20 of 62), then the amount (5 + 8)
  const sim = make(seq(0, 0.5));
  sim.items.set('treasure_chest_t1', 2);
  assert.deepEqual(sim.openChest(1), { xp: 500, rolls: 1, loot: [{ itemId: 'ore', quantity: 13 }], entries: [] });
  assert.equal(sim.items.get('treasure_chest_t1'), 1);
  assert.equal(sim.items.get('ore'), 13);
  assert.equal(sim.account.skills.discover.xp, 500);
  assert.equal(sim.d.chestRolls[1], 1); // the game's own count of chest rolls per tier
  assert.equal(sim.clock, 0);
});

test('several chests open at once, up to the game\'s limit; a chest not held or without a table is refused', () => {
  const sim = make(seq(0, 0.5));
  sim.items.set('treasure_chest_t1', 5);
  sim.items.set('treasure_chest_t0', 1);
  const out = sim.openChest(1, { quantity: 3 });
  assert.deepEqual([out.xp, out.rolls, out.loot.length, sim.items.get('ore'), sim.d.chestRolls[1]], [1500, 3, 3, 39, 3]);
  assert.throws(() => sim.openChest(1, { quantity: 4 }), /at most 3 chests open at once/);
  assert.throws(() => sim.openChest(1, { quantity: 3 }), /3 treasure_chest_t1 asked, 2 held/);
  assert.throws(() => sim.openChest(0), /no loot table for a tier 0 chest/);
  assert.equal(sim.items.get('treasure_chest_t0'), 1);
});

test('a chest\'s gold grows with the Coin Purses; its gear rows give nothing a plan may count on', () => {
  const d = client();
  d.unlocks.coinPurses = { coin_purse_t0: true };
  const sim = make(seq(20 / 62, 0.5, 60.5 / 62, 61.5 / 62), { d });
  sim.items.set('treasure_chest_t1', 3);
  assert.deepEqual(sim.openChest(1).loot, [{ itemId: 'gold', quantity: 19 }]); // 13 x 1.5, rounded down
  assert.deepEqual(sim.openChest(1).loot, []); // the sword's row
  assert.deepEqual(sim.openChest(1).loot, []); // the wrap's row
  assert.equal(sim.items.get('sword'), undefined);
  // the table read as written: the row gives its piece
  const written = make(seq(60.5 / 62, 61.5 / 62), { readings: { ...PLAN, 'chest.gear': 'piece' } });
  written.items.set('treasure_chest_t1', 2);
  assert.deepEqual(written.openChest(1).loot, [{ itemId: 'sword', quantity: 1 }]);
  assert.deepEqual(written.openChest(1).loot, []); // the wrap is the log's to give (chest.rolls)
  // ammo is no gear row: it comes in its 5 to 20
  const ammo = make(seq(0, 0.5), { chests: { 1: [{ itemId: 'bolt', weight: 30 }] } });
  ammo.items.set('treasure_chest_t1', 1);
  assert.deepEqual(ammo.openChest(1).loot, [{ itemId: 'bolt', quantity: 13 }]);
});

test('a Potion of Discovery in effect adds its chest rolls and keeps its charges', () => {
  const d = client();
  d.activePotions.discovery = [{ potionId: 'finder', tier: 5, chargesRemaining: 2 }];
  const sim = make(seq(0, 0.5), { d });
  sim.items.set('treasure_chest_t1', 1);
  const out = sim.openChest(1);
  assert.equal(out.rolls, 2);
  assert.equal(sim.items.get('ore'), 26);
  assert.equal(d.activePotions.discovery[0].chargesRemaining, 2);
});

test('every loot roll of a chest also rolls the log\'s chest entries of its tier', () => {
  const sack = { id: 'chest_t1/sack', section: 'chest_t1', itemId: 'sack', need: { ways: [{ from: { of: 'chestRoll', tier: 1 }, chance: 1 }] } };
  const sim = make(seq(0, 0.5), { entries: [sack] });
  sim.items.set('treasure_chest_t1', 1);
  assert.deepEqual(sim.openChest(1).entries, ['chest_t1/sack']);
});
