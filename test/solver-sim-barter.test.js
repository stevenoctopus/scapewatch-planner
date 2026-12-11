// Barter stalls in the simulator (src/solver/sim/barter.js and play.js): gold in, an item and Barter XP out.
// Hand-made game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { stallAction, stallItems, panelItems, rollPanel, charmRow, panelSales, panelTrades } from '../src/solver/sim/barter.js';
import { PLAN } from '../src/solver/sim/readings.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const G = {
  XP_HARD_CAP: 1e9, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0, REROLL_CREDIT_PER_TASK_COMPLETE: 1, GOD_RESOURCE_CONVERSION: {}, CHAOS_RESOURCE_CONVERSION: {},
  SCRAP_XP_DIVISOR: 2, BARTER_MIN_GOLD_RESERVE: 1, WITHDRAW_COINS_AMOUNT_PER_BARTER_LEVEL: 20, BARTER_REROLL_CREDIT_PER_BARTER_TASK: 2, STARTING_BARTER_REROLL_CREDITS: 0, COIN_PURSE_GOLD_BONUS_PER: 0.01,
  barterCost: (value, level) => Math.max(1, Math.floor(value * (0.8 - (level - 1) * 0.1))),
  maxLevelFor: () => 5, collectionUnlockLuckXp: () => 0, activityFailXP: xp => Math.max(1, Math.floor(xp * 0.1)),
  // the panel: rows at hand-made levels, the game's own margins
  BARTER_PANEL_UNLOCK_LEVELS: [1, 3, 5, 2, 4, 5], BARTER_PANEL_SLOT_TYPES: ['resource', 'resource', 'resource', 'equipment', 'equipment', 'equipment'],
  BARTER_PRICE_MOD_BUY_MIN: 0.9, BARTER_PRICE_MOD_BUY_MAX: 1.5, BARTER_PRICE_MOD_SELL_MIN: 0.5, BARTER_PRICE_MOD_SELL_MAX: 1.1, TRADER_NOTES_MARGIN_BONUS: 0.02,
  BARTER_REROLL_COST: 10, barterPanelCharges: level => 5 * level, barterPanelXp: (level, steps) => Math.floor(level * (10 + 10 * steps)),
};
const rates = { seconds: 10, success: 0.7, save: 0, scrapDivisor: 2, xp: { success: 9, fail: 1, lucky: 18 } };
const buys = [{ itemId: 'raw_shrimp', weight: 1 }, { itemId: 'shrimp', weight: 1 }];
const value = id => ({ raw_shrimp: 10, shrimp: 15 })[id];
const stall = (over = {}) => stallAction({ G, buys, rates, level: 1, gold: 100, value, uniform: seq(0.5, 0.6), readings: PLAN, ...over });

test('a stall action that succeeds buys one of the stall\'s items for the game\'s price at the Barter level', () => {
  // 0.5 succeeds; 0.6 of two items is the second, worth 15: floor(15 x 0.8) = 12 gold
  assert.deepEqual(stall(), { seconds: 10, failed: false, xp: 9, progress: 1, bought: ['shrimp'], spent: 12, scrap: 0 });
  assert.equal(stall({ level: 3 }).spent, 9); // floor(15 x 0.6)
});

test('a failed stall action pays the fail XP and buys nothing; the plan has it spend the gold all the same', () => {
  assert.deepEqual(stall({ uniform: seq(0.9, 0.6) }), { seconds: 10, failed: true, xp: 1, progress: 0, bought: [], spent: 12, scrap: 0 });
  assert.equal(stall({ uniform: seq(0.9, 0.6), readings: { ...PLAN, 'barter.stall': { ...PLAN['barter.stall'], failSpends: false } } }).spent, 0);
});

test('with too little gold for the item beside the one coin that stays, the action runs on scrap coins: half the XP, nothing bought', () => {
  assert.deepEqual(stall({ gold: 12 }), { seconds: 10, failed: false, xp: 4.5, progress: 1, bought: [], spent: 0, scrap: 1 });
  assert.equal(stall({ gold: 13 }).spent, 12);
});

test('an item with no published value has no known price: the plan plays it on scrap coins and says so', () => {
  // 0.6 of two items is the second, which has no value in the item data (the game's own barterCost gives no number for it)
  const r = stall({ value: id => ({ raw_shrimp: 10 })[id] });
  assert.deepEqual(r, { seconds: 10, failed: false, xp: 4.5, progress: 1, bought: [], spent: 0, scrap: 1, unpriced: 1 });
  assert.equal(stall().unpriced, undefined); // a priced item says nothing
  assert.throws(() => stall({ value: () => undefined, readings: { ...PLAN, 'barter.stall': { ...PLAN['barter.stall'], unpriced: null } } }), /price of shrimp is not known/);
});

test('a Lucky stall action is two that cannot fail: two items, each paid for, each at the Lucky XP of an action', () => {
  // items: 0.9 the second (12 gold), 0.2 the first (8 gold)
  assert.deepEqual(stall({ lucky: true, uniform: seq(0.9, 0.2) }), { seconds: 10, failed: false, xp: 36, progress: 2, bought: ['shrimp', 'raw_shrimp'], spent: 20, scrap: 0 });
  // gold for the first only: the second runs on scrap coins
  assert.deepEqual(stall({ lucky: true, gold: 14, uniform: seq(0.9, 0.2) }), { seconds: 10, failed: false, xp: 18 + 9, progress: 2, bought: ['shrimp'], spent: 12, scrap: 1 });
});

test('what a stall sells, as rule barter.stallItems is read: every raw and processed item of its skills up to one tier above it, all alike', () => {
  const act = (skill, id, tier) => [skill + '/' + id, { skill, id, tier }];
  const world = { activities: new Map([act('fish', 'raw_shrimp', 0), act('fish', 'raw_perch', 1), act('fish', 'raw_crab', 2), act('cook', 'shrimp', 0), act('cook', 'perch', 1),
    act('mine', 'copper_ore', 0)]), items: { raw_shrimp: {}, raw_perch: {}, raw_crab: {}, shrimp: {}, perch: {}, copper_ore: {} } };
  assert.deepEqual(stallItems(world, { id: 'fish_stall', tier: 0 }).map(r => r.itemId).sort(), ['perch', 'raw_perch', 'raw_shrimp', 'shrimp']);
  assert.ok(stallItems(world, { id: 'fish_stall', tier: 0 }).every(r => r.weight === 1));
  assert.equal(stallItems(world, { id: 'general_stall', tier: 4 }), null); // nothing is known of the general stalls
});

// --- in play ---
const client = () => ({
  skills: null, unlocks: {}, collections: {}, collectionsCount: 0, itemsData: { gold: { stackable: true, value: 1 }, raw_shrimp: { value: 10 }, shrimp: { value: 15 } },
  actionDurationFor: () => 10, successChanceFor: () => 1, doubleGatherOrSaveFor: () => 0, getSkillXpBonus: () => 0,
});
const almanac = { id: 'almanac', section: 'almanacs', itemId: 'almanac', need: { ways: [{ from: { of: 'action', skill: 'barter', tier: 0 }, chance: 1 }] } };
const make = (uniform, entries = []) => newSim({
  G, d: client(), skills: ['barter', 'plunder', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
  activities: new Map([['barter/fish_stall', { skill: 'barter', id: 'fish_stall', tier: 0, level: 1, kind: 'processing', xp: 9, buys }],
    ['barter/general_stall', { skill: 'barter', id: 'general_stall', tier: 0, level: 1, kind: 'processing', xp: 9 }],
    ['plunder/rob', { skill: 'plunder', id: 'rob', tier: 0, level: 1, kind: 'gathering', xp: 9, loot: [{ itemId: 'scrap_coins', weight: 1 }] }]]), entries, uniform,
});

test('a stall action in play: the gold goes, the item and the Barter XP come, a bought item rolls what a Barter action rolls', () => {
  const sim = make(seq(0.5, 0.6), [almanac]);
  sim.items.set('gold', 50);
  const r = sim.act('barter/fish_stall');
  assert.deepEqual([sim.items.get('gold'), sim.items.get('shrimp'), sim.account.skills.barter.xp, sim.clock, r.entries], [38, 1, 9, 10, ['almanac']]);
  const poor = make(seq(0.5, 0.6), [almanac]);
  const p = poor.act('barter/fish_stall'); // no gold: scrap coins
  assert.deepEqual([poor.account.skills.barter.xp, poor.items.get('shrimp'), p.entries], [4.5, undefined, []]);
  assert.throws(() => make(seq(0.5)).act('barter/general_stall'), /what general_stall sells is not known/);
});

test('scrap coins are not kept: a Plunder scrap-coin row leaves nothing', () => {
  const sim = make(seq(0.5));
  sim.act('plunder/rob');
  assert.equal(sim.items.has('scrap_coins'), false);
});

test('a Barter task carries gold by the Barter level, runs on scrap coins once it is spent, and pays its barter credits', () => {
  const sim = make(seq(0.5, 0.6));
  sim.items.set('gold', 500);
  // level 1 carries 20 gold: one shrimp at 12, then 8 are too few; three more actions on scrap coins
  const r = sim.runTask({ kind: 'skilling', activity: 'barter/fish_stall', quantity: 4 });
  assert.deepEqual([r.cooldowns, sim.items.get('gold'), sim.items.get('shrimp'), sim.account.skills.barter.xp], [4, 488, 1, 9 + 3 * 4.5]);
  assert.equal(sim.barterCredits, 2);
  assert.equal(sim.credits, 1);
});

test('at a stall two slots of the bag hold no bought item, as rule bank.barterBag is read: a trip to the bank after every bagful less two', () => {
  const nodes = [{ id: 'home_bank', type: 'bank' }, { id: 'market', type: 'skill', nearestBankId: 'home_bank', nearestBankDistance: 100 }];
  const mapped = readings => newSim({
    G: { ...G, WITHDRAW_COINS_AMOUNT_PER_BARTER_LEVEL: 1e6, INVENTORY_SLOTS: 6, SATCHEL_SLOTS_PER: 4, VIGOR_XP_PER_PIXELS: 500, RESPAWN_NODE_ID: 'home_bank', MOVEMENT_POTION_LOOKUP: {} },
    d: { ...client(), nodesData: nodes, pathsData: { bankPaths: {} }, activePotions: { movement: [] }, getPathDistance: (a, b) => (a === b ? 0 : 100) },
    skills: ['barter', 'vigor', 'life', 'luck'], xpTable: { 1: 0, 2: 3000 }, entries: [], uniform: seq(0.5, 0.6), speed: () => ({ base: 10, bonus: 0 }), readings,
    activities: new Map([['barter/fish_stall', { skill: 'barter', id: 'fish_stall', tier: 0, level: 1, kind: 'processing', xp: 9, nodes: ['market'], buys: [{ itemId: 'raw_shrimp', weight: 1 }] }]]),
  });
  assert.equal(PLAN['bank.barterBag'], 2);
  const run = sim => { sim.items.set('gold', 1e6); return sim.runTask({ kind: 'skilling', activity: 'barter/fish_stall', node: 'market', quantity: 10 }); };
  // a bag of 6 with 2 slots taken: a trip of 2 x 100 px after the 4th and the 8th buy; 10 s to the market, 10 actions of 10 s
  const plan = run(mapped(PLAN));
  assert.deepEqual([plan.trips, plan.seconds], [2, 10 + 100 + 2 * 20]);
  // read with every slot free, the one trip comes after the 6th buy
  const free = run(mapped({ ...PLAN, 'bank.barterBag': 0 }));
  assert.deepEqual([free.trips, free.seconds], [1, 10 + 100 + 20]);
});

// --- the panel ---
const world = {
  items: {
    raw_shrimp: { type: 'raw', skill: 'fish', tier: 0, value: 10 }, raw_perch: { type: 'raw', skill: 'fish', tier: 1, value: 20 }, raw_crab: { type: 'raw', skill: 'fish', tier: 2, value: 40 },
    shrimp: { type: 'processed', skill: 'cook', tier: 0, value: 15 }, perch: { type: 'processed', skill: 'cook', tier: 1, value: 30 },
    copper_ore: { type: 'raw', skill: 'mine', tier: 0, value: 4 }, copper_bar: { type: 'processed', skill: 'smith', tier: 0, value: 5 },
    copper_dagger: { type: 'equipment', tier: 0 }, tin_dagger: { type: 'equipment', tier: 1 }, feeble_copper_dagger: { type: 'equipment', tier: 0, gemTier: 0 },
    skirmish_potion_t0: { type: 'potion', skill: 'brew', tier: 0 }, life_soup_t0: { type: 'processed', skill: 'brew', tier: 0, value: 9 }, gold: { type: 'currency', value: 1 },
  },
  recipes: {
    copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 20 }, tin_dagger: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 30 }], xpPerCraft: 40 },
    feeble_copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_dagger', qty: 1 }], xpPerCraft: 0 },
  },
};
const levels = l => skill => l[skill] || 1;

test('what a panel row can hold: each pool of the game\'s tooltip up to the tier its lowest skill and Barter reach', () => {
  // Raw Fish: min(25, 30) -> T2. Cooked Fish: min(25, 30, 12) -> T1. Raw Ore: mine 5 -> T0. Bars: T0.
  // Smith Equip: mine 5 -> T0, base recipes only. Potions: farm and brew 1 -> T0. Soups are in no pool.
  const got = panelItems(world, levels({ barter: 25, fish: 30, cook: 12, mine: 5, smith: 40 }));
  assert.deepEqual(got, { resource: ['raw_shrimp', 'raw_perch', 'raw_crab', 'shrimp', 'perch', 'copper_ore', 'copper_bar'], equipment: ['copper_dagger', 'skirmish_potion_t0'] });
  // the Barter level caps every pool; at 99 a pool reaches T10
  assert.deepEqual(panelItems(world, levels({ barter: 9, fish: 99, cook: 99 })).resource, ['raw_shrimp', 'shrimp', 'copper_ore', 'copper_bar']);
  assert.deepEqual(panelItems(world, levels({ barter: 99, mine: 99, smith: 99 })).equipment, ['copper_dagger', 'tin_dagger', 'skirmish_potion_t0']);
});

test('a panel roll: each unlocked row draws its item, its side and its modifier; charges by the Barter level', () => {
  // Barter 2 opens rows 0 (resource) and 3 (equipment). Row 0: 0.3 of 4 items is shrimp, 0.2 a buy row, 0.4 of
  // 0.9..1.5 is 1.14: 15 x 1.14 = 17.1, a buy rounds up. Row 3: 0.1 of 2 is the dagger, 0.7 a sell row, 0.25 of
  // 0.5..1.1 is 0.65: its value is 0.75 x 10 bars x 5 = 37.5, x 0.65 = 24.375, a sale rounds down.
  const p = rollPanel({ G, world, levelOf: levels({ barter: 2 }), notes: 0, uniform: seq(0.3, 0.2, 0.4, 0.1, 0.7, 0.25), readings: PLAN });
  assert.deepEqual([p.level, p.charges, p.slots.length], [2, 10, 2]);
  assert.deepEqual(p.slots.map(s => [s.index, s.type, s.itemId, s.side, s.price]), [[0, 'resource', 'shrimp', 'buy', 18], [3, 'equipment', 'copper_dagger', 'sell', 24]]);
  assert.ok(Math.abs(p.slots[0].modifier - 1.14) < 1e-9 && Math.abs(p.slots[1].modifier - 0.65) < 1e-9);
  // each Trader's Notes tier widens the good end of both ranges by 0.02: a buy from 0.86, a sale up to 1.14
  const n = rollPanel({ G, world, levelOf: levels({ barter: 2 }), notes: 2, uniform: seq(0.3, 0.2, 0, 0.1, 0.7, 0.999999), readings: PLAN });
  assert.ok(Math.abs(n.slots[0].modifier - 0.86) < 1e-9 && Math.abs(n.slots[1].modifier - 1.14) < 1e-5);
  // a potion has no published value: its row has no price
  const q = rollPanel({ G, world, levelOf: levels({ barter: 2 }), notes: 0, uniform: seq(0.3, 0.2, 0.4, 0.6, 0.7, 0.25), readings: PLAN });
  assert.deepEqual([q.slots[1].itemId, q.slots[1].price], ['skirmish_potion_t0', null]);
});

test('Trader\'s Charm flips a row to the other side and draws its modifier again from that side\'s range', () => {
  const p = rollPanel({ G, world, levelOf: levels({ barter: 2 }), notes: 0, uniform: seq(0.3, 0.2, 0.4, 0.1, 0.7, 0.25), readings: PLAN });
  // the buy row of shrimp becomes a sell row: 0.55 of 0.5..1.1 is 0.83, 15 x 0.83 = 12.45, rounded down
  const s = charmRow({ G, world, slot: p.slots[0], notes: 0, uniform: seq(0.55), readings: PLAN });
  assert.deepEqual([s.index, s.itemId, s.side, s.price, s.charmed], [0, 'shrimp', 'sell', 12, true]);
  assert.ok(Math.abs(s.modifier - 0.83) < 1e-9);
  assert.equal(charmRow({ G, world, slot: p.slots[1], notes: 0, uniform: seq(0.4), readings: PLAN }).side, 'buy');
});

// --- the panel in play ---
const panelSim = (uniform, over = {}) => {
  const sim = newSim({ G, d: { ...client(), _getTalentEffects: () => ({}), ...over }, skills: ['barter', 'fish', 'cook', 'mine', 'smith', 'farm', 'brew', 'life', 'luck'],
    xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map(), entries: [], uniform, world });
  sim.account.addXp('barter', 30); // Barter 2: rows 0 and 3
  return sim;
};
const rolled = [0.3, 0.2, 0.4, 0.1, 0.7, 0.25]; // shrimp to buy at 18, a copper dagger to sell at 24

test('rolling the panel takes 10 barter credits and the first row\'s Barter level; a new roll drops the old panel', () => {
  const sim = panelSim(seq(...rolled));
  assert.throws(() => sim.rollPanel(), /10 barter credits/);
  sim.barterCredits = 25;
  const p = sim.rollPanel();
  assert.deepEqual([sim.barterCredits, p.charges, p.slots.map(s => s.itemId), sim.panel === p], [15, 10, ['shrimp', 'copper_dagger'], true]);
  sim.rollPanel();
  assert.deepEqual([sim.barterCredits, sim.panel.charges, sim.account.skills.barter.xp], [5, 10, 30]); // no XP for the dropped charges
  const low = newSim({ G: { ...G, BARTER_PANEL_UNLOCK_LEVELS: [2, 3, 5, 2, 4, 5] }, d: client(), skills: ['barter', 'life', 'luck'], xpTable: { 1: 0, 2: 30 }, activities: new Map(), entries: [], uniform: seq(0.5), world });
  low.barterCredits = 10;
  assert.throws(() => low.rollPanel(), /opens at Barter 2/);
});

test('buying on a panel row: the gold goes, the items come, each unit spends a charge', () => {
  const sim = panelSim(seq(...rolled));
  sim.barterCredits = 10;
  sim.items.set('gold', 60);
  sim.rollPanel();
  const r = sim.trade(0, 3);
  assert.deepEqual([r.gold, sim.items.get('gold'), sim.items.get('shrimp'), sim.panel.charges, sim.clock], [-54, 6, 3, 7, 0]);
  assert.throws(() => sim.trade(0, 1), /18 gold asked, 6 held/);
  assert.throws(() => sim.trade(1, 1), /no row 1/);
  assert.throws(() => sim.trade(0, 8), /8 asked, 7 charges left/);
  assert.throws(() => sim.trade(0, 0.5), /whole number/);
});

test('selling on a panel row: all but one of the items held, for the row\'s price with the Coin Purses', () => {
  const sim = panelSim(seq(...rolled), { unlocks: { coinPurses: { a: true, b: true, c: true, d: true, e: true } } });
  sim.barterCredits = 10;
  sim.items.set('copper_dagger', 4);
  sim.rollPanel();
  assert.throws(() => sim.trade(3, 4), /4 asked, 3 can be sold/);
  const r = sim.trade(3, 3);
  // 3 x 24 = 72 gold, +5% with five purses, rounded down
  assert.deepEqual([r.gold, sim.items.get('gold'), sim.items.get('copper_dagger'), sim.panel.charges], [75, 75, 1, 7]);
});

test('the last charge pays the panel\'s XP at the Barter level then, a step for each Trader\'s Notes tier, with no XP bonus', () => {
  const sim = panelSim(seq(...rolled), { unlocks: { notes: { notes_t1: true } }, getSkillXpBonus: () => 0.5 });
  sim.barterCredits = 10;
  sim.items.set('gold', 1000);
  sim.rollPanel();
  assert.equal(sim.trade(0, 9).xp, 0);
  sim.account.addXp('barter', 70); // Barter 3 before the last charge
  const r = sim.trade(0, 1);
  assert.deepEqual([r.xp, sim.account.skills.barter.xp, sim.panel.charges], [3 * 20, 100 + 60, 0]);
  assert.throws(() => sim.trade(0, 1), /1 asked, 0 charges left/);
});

test('a row whose item has no known price cannot be traded', () => {
  const sim = panelSim(seq(0.3, 0.2, 0.4, 0.6, 0.7, 0.25));
  sim.barterCredits = 10;
  sim.items.set('skirmish_potion_t0', 5);
  sim.rollPanel();
  assert.throws(() => sim.trade(3, 1), /the price of skirmish_potion_t0 is not known \(rule barter.panelPrice\)/);
});

test('Trader\'s Charm in play: owned, and one row a roll', () => {
  const none = panelSim(seq(...rolled));
  none.barterCredits = 10;
  none.rollPanel();
  assert.throws(() => none.charm(0), /Trader's Charm is not owned/);
  const sim = panelSim(seq(...rolled, 0.55), { unlocks: { barterCharms: { traders_charm: true } } });
  sim.barterCredits = 10;
  sim.items.set('shrimp', 3);
  sim.rollPanel();
  assert.deepEqual([sim.charm(0).side, sim.panel.slots[0].price], ['sell', 12]);
  assert.throws(() => sim.charm(3), /already used on this panel/);
  assert.equal(sim.trade(0, 2).gold, 24);
});

test('what a panel pays when all its charges go to the sell row with the highest price a unit (panelSales): the mean units of each item sold, the mean gold, and how often there is a sell row at all', () => {
  // one item a resource row can hold (worth 100), and one piece an equipment row can (20 gems of 50: 0.75 x 1,000 = 750)
  const world = { items: { raw_a: { type: 'raw', skill: 'fish', tier: 0, value: 100 }, gem: { type: 'gem', tier: 0, value: 50 }, sword: { type: 'equipment', tier: 0 } },
    recipes: { sword: { skill: 'smith', materials: [{ itemId: 'gem', qty: 20 }], xpPerCraft: 40 } } };
  const near = (a, b, eps = 0.005) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
  const sales = (level, over = {}) => panelSales({ G, world, levelOf: () => level, notes: 0, readings: PLAN, ...over });
  // Barter 2: a resource row and an equipment row, 10 charges. A sell row of the sword (half the panels, 375 to
  // 825 gold a unit, 599.5 on average rounded down) beats any of raw_a (50 to 110, 79.5), which sells when its own
  // row is a sell row and the sword's is not (a quarter)
  const two = sales(2);
  assert.equal(two.charges, 10);
  near(two.traded, 0.75);
  near(two.sold.sword, 5); near(two.sold.raw_a, 2.5);
  near(two.gold, 5 * 599.5 + 2.5 * 79.5);
  // the resource rows alone: raw_a in half the panels
  const res = sales(2, { rows: 'resource' });
  near(res.traded, 0.5); near(res.sold.raw_a, 5); near(res.gold, 5 * 79.5);
  assert.equal(res.sold.sword, undefined);
  // Barter 3: two resource rows, 15 charges. One sell row of the two (half the panels) at 79.5; both (a quarter):
  // the higher of two prices, 89.497 on average
  const twin = sales(3, { rows: 'resource' });
  near(twin.traded, 0.75); near(twin.sold.raw_a, 15 * 0.75); near(twin.gold, 15 * (0.5 * 79.5 + 0.25 * 89.497));
  // a potion beside the sword (no known price: such a row is never sold on): the sword in a quarter of the panels
  const brewed = panelSales({ G, world: { ...world, items: { ...world.items, tonic: { type: 'potion', skill: 'brew', tier: 0 } } }, levelOf: () => 2, notes: 0, readings: PLAN });
  near(brewed.sold.sword, 2.5); near(brewed.sold.raw_a, 10 * 0.5 * 0.75); near(brewed.traded, 1 - 0.5 * 0.75);
  // every Trader's Notes tier widens the sale's top end by 0.02: 50 to 120 with five of them (84.5 on average)
  near(sales(1, { notes: 5 }).gold, 5 * 0.5 * 84.5);
  // below the level of the first row there is no panel
  assert.deepEqual(sales(0), { charges: 0, traded: 0, gold: 0, sold: {} });
});

test('what a panel pays when all its charges go to the row worth the most a unit at prices given (panelTrades): a sale is worth its gold less what the item costs to give, a buy what the item is worth less its gold; no trade that is worth nothing', () => {
  const world = { items: { raw_a: { type: 'raw', skill: 'fish', tier: 0, value: 100 }, gem: { type: 'gem', tier: 0, value: 50 }, sword: { type: 'equipment', tier: 0 } },
    recipes: { sword: { skill: 'smith', materials: [{ itemId: 'gem', qty: 20 }], xpPerCraft: 40 } } };
  const near = (a, b, eps = 0.005) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
  const trades = (level, over = {}) => panelTrades({ G, world, levelOf: () => level, notes: 0, readings: PLAN, gold: 1, give: () => 0, take: () => null, ...over });
  // gold alone, nothing bought: the sell row with the highest price, as panelSales has it
  const plain = trades(2), sales = panelSales({ G, world, levelOf: () => 2, notes: 0, readings: PLAN });
  assert.equal(plain.charges, 10);
  near(plain.traded, sales.traded, 1e-9); near(plain.earned, sales.gold, 1e-9); near(plain.sold.sword, sales.sold.sword, 1e-9); near(plain.sold.raw_a, sales.sold.raw_a, 1e-9);
  assert.deepEqual([plain.paid, plain.bought], [0, {}]);
  // (a potion beside the sword has no known price: its rows are never traded, either side)
  const brewed = trades(2, { world: { ...world, items: { ...world.items, tonic: { type: 'potion', skill: 'brew', tier: 0 } } }, take: () => 1e6 });
  near(brewed.sold.sword, 2.5 * 0.5, 0.02); assert.deepEqual([brewed.sold.tonic, brewed.bought.tonic], [undefined, undefined]);
  // a sword that costs 700 to give is worth selling above 700 gold only (m > 0.9333: 27.8% of its sell rows, a
  // margin of 0 to 125), and then beats raw_a (a margin of 50 to 110) in 36% of the panels that sell both
  const dear = trades(2, { give: id => (id === 'sword' ? 700 : 0) });
  near(dear.traded, 0.475 + 0.0944444);
  near(dear.sold.raw_a, 4.75); near(dear.sold.sword, 0.944444);
  near(dear.earned, 5 * (0.861111 * 79.5 + 0.138889 * 53.28) + 1.388889 * (0.5 * 762.0 + 0.5 * 287.52));
  // an item that cannot be given (null) is never sold
  assert.equal(trades(2, { give: id => (id === 'sword' ? null : 0) }).sold.sword, undefined);
  // buying: raw_a worth 200 to have is bought on every buy row (90 to 150 gold, rounded up: 120.5 on average);
  // worth 130, on the two thirds of them that ask less
  const buy = trades(1, { give: () => null, take: () => 200 });
  near(buy.traded, 0.5); near(buy.bought.raw_a, 2.5); near(buy.paid, 2.5 * 120.5);
  assert.deepEqual([buy.earned, buy.sold], [0, {}]);
  const some = trades(1, { give: () => null, take: () => 130 });
  near(some.traded, 1 / 3); near(some.bought.raw_a, 5 / 3); near(some.paid, 5 / 3 * 110.5);
  // two resource rows, raw_a free to give and worth 200 to have: a sale (50 to 110) and a buy (200 less 90 to
  // 150) are worth the same, so the better of two such rows: 90 on average, half the time a sale
  const both = trades(3, { rows: 'resource', take: () => 200 });
  near(both.traded, 1); near(both.sold.raw_a, 7.5); near(both.bought.raw_a, 7.5);
  near(both.earned, 7.5 * 89.5); near(both.paid, 7.5 * 110.5);
  // `least`: the worth of a unit below which nothing is traded. raw_a costs 100 to give: sold above 100 gold (a
  // sixth of its sell rows); with a panel worth using up at a loss of 50 a unit, on every sell row
  near(trades(1, { give: () => 100 }).traded, 0.5 / 6);
  near(trades(1, { give: () => 100, least: -50 }).traded, 0.5);
  // gold worth nothing: a buy is worth what the item is, whatever it costs; nothing is sold
  const free = trades(3, { rows: 'resource', gold: 0, take: () => 3 });
  near(free.traded, 0.75); near(free.bought.raw_a, 15 * 0.75); assert.deepEqual(free.sold, {});
  // below the level of the first row there is no panel
  assert.deepEqual(trades(0), { charges: 0, traded: 0, earned: 0, paid: 0, sold: {}, bought: {} });
});

test('Trader\'s Charm in panelTrades (`charm`): of the rows that are not the best, the one whose other side promises the most is flipped (never the best row); all charges then go to the better of the two', () => {
  const tw = { items: { raw_a: { type: 'raw', skill: 'fish', tier: 0, value: 100 }, gem: { type: 'gem', tier: 0, value: 50 }, sword: { type: 'equipment', tier: 0 } },
    recipes: { sword: { skill: 'smith', materials: [{ itemId: 'gem', qty: 20 }], xpPerCraft: 40 } } };
  const near = (a, b, eps = 0.005) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
  const trades = (level, over = {}) => panelTrades({ G, world: tw, levelOf: () => level, notes: 0, readings: PLAN, gold: 1, give: () => 0, take: () => null, charm: true, ...over });
  // one resource row, raw_a sold for gold alone: a sell row is sold on (79.5 a unit); a buy row is flipped, and
  // sells at a price drawn anew (79.5): every panel is traded
  const one = trades(1);
  near(one.traded, 1); near(one.sold.raw_a, 5); near(one.earned, 5 * 79.5);
  // the best row is never flipped: a sale (50 to 110) and a buy (200 less 90 to 150) worth the same, one row: as without
  const same = trades(1, { take: () => 200 }), plain = trades(1, { take: () => 200, charm: false });
  for (const k of ['traded', 'earned', 'paid']) near(same[k], plain[k], 1e-9);
  near(same.sold.raw_a, 2.5, 1e-9); near(same.bought.raw_a, 2.5, 1e-9);
  // two resource rows: two sell rows, the higher (89.497); one of each, the buy row flipped: the higher of two
  // again; two buy rows, one flipped (79.5)
  const two = trades(3, { rows: 'resource' });
  near(two.traded, 1); near(two.sold.raw_a, 15); near(two.earned, 15 * (0.75 * 89.497 + 0.25 * 79.5));
  // a resource row and an equipment row: the sword (375 to 825) sells on every panel: where its row is a buy
  // row it is the one flipped (it promises more than raw_a's row, and raw_a's best never beats a sword)
  const sword = trades(2);
  near(sword.traded, 1); near(sword.sold.sword, 10); assert.equal(sword.sold.raw_a, undefined); near(sword.earned, 10 * 599.5);
  // a sword that costs 700 to give (worth -325 to 125 a unit sold) beside raw_a (50 to 110): the sword's sale beats
  // raw_a's in a tenth of the panels where both can be had, which with the Charm is three in four (two sell
  // rows, or one of each: the buy row flipped); two buy rows: raw_a's is flipped (80 on average against 17)
  const dear = trades(2, { give: id => (id === 'sword' ? 700 : 0) });
  near(dear.traded, 1); near(dear.sold.sword, 0.75); near(dear.sold.raw_a, 9.25);
  // without the Charm owned nothing is flipped
  near(trades(2, { charm: false }).sold.sword, 5);
});

test('Trader\'s Charm in panelTrades against sampled panels played by the same rule (rollPanel, charmRow): units, gold and the share traded agree', () => {
  // three resources and two pieces, sales and buys both worth something, a floor below nothing
  const tw = { items: { raw_a: { type: 'raw', skill: 'fish', tier: 0, value: 100 }, raw_b: { type: 'raw', skill: 'fish', tier: 0, value: 260 }, ore: { type: 'raw', skill: 'mine', tier: 0, value: 40 }, gem: { type: 'gem', tier: 0, value: 50 },
    sword: { type: 'equipment', tier: 0 }, axe: { type: 'equipment', tier: 0 } },
    recipes: { sword: { skill: 'smith', materials: [{ itemId: 'gem', qty: 20 }], xpPerCraft: 40 }, axe: { skill: 'smith', materials: [{ itemId: 'gem', qty: 6 }], xpPerCraft: 10 } } };
  const give = { raw_a: 60, raw_b: 150, ore: 0, sword: 500, axe: 180 }, take = { raw_a: 110, raw_b: 290, ore: 70 };
  const prices = { gold: 1, earn: 1.03, give: id => give[id], take: id => take[id], least: -5 };
  for (const level of [2, 5]) {
    const got = panelTrades({ G, world: tw, levelOf: () => level, notes: 1, readings: PLAN, ...prices, charm: true });
    // the same rule, played on sampled panels
    let a = 0x9e3779b9 + level; const uniform = () => { a |= 0; a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const sides = { sell: [0.5, 1.1 + 0.02], buy: [0.9 - 0.02, 1.5] }, valueOf = id => (tw.items[id].value !== undefined ? tw.items[id].value : 0.75 * tw.recipes[id].materials.reduce((t, m) => t + m.qty * tw.items[m.itemId].value, 0));
    const line = (id, side) => (side === 'sell' ? (give[id] === undefined ? null : { a: -give[id], b: valueOf(id) * prices.earn }) : (take[id] === undefined ? null : { a: take[id], b: -valueOf(id) * prices.gold }));
    const score = s => { const l = line(s.itemId, s.side); return l ? l.a + l.b * s.modifier : -Infinity; };
    // (the mean of what a + b m is above q, m even over the side's range)
    const promise = (q, l, [lo, hi]) => { if (!l) return 0; const lo2 = Math.min(l.a + l.b * lo, l.a + l.b * hi), hi2 = Math.max(l.a + l.b * lo, l.a + l.b * hi); return q >= hi2 ? 0 : q <= lo2 ? (lo2 + hi2) / 2 - q : (hi2 - q) ** 2 / (2 * (hi2 - lo2)); };
    const N = 400000, mean = { traded: 0, earned: 0, paid: 0, sold: {}, bought: {} };
    for (let n = 0; n < N; n++) {
      const p = rollPanel({ G, world: tw, levelOf: () => level, notes: 1, uniform, readings: PLAN }), s = p.slots.map(score);
      let best = -1, q = prices.least;
      s.forEach((v, i) => { if (v > q) { q = v; best = i; } });
      let flip = -1, most = 0;
      p.slots.forEach((slot, i) => { if (i === best) return; const other = slot.side === 'sell' ? 'buy' : 'sell', h = promise(q, line(slot.itemId, other), sides[other]); if (h > most) { most = h; flip = i; } });
      let row = best < 0 ? null : p.slots[best];
      if (flip >= 0) { const f = charmRow({ G, world: tw, slot: p.slots[flip], notes: 1, uniform, readings: PLAN }); if (score(f) > q) row = f; }
      if (!row) continue;
      mean.traded += 1 / N;
      const units = row.side === 'sell' ? mean.sold : mean.bought;
      units[row.itemId] = (units[row.itemId] || 0) + p.charges / N;
      mean[row.side === 'sell' ? 'earned' : 'paid'] += p.charges * row.price / N;
    }
    // (within a hundredth; what is rare is sampled less closely: a hundredth of a tenth of the charges, or of a
    // twentieth of the gold, is let pass. 4,000,000 panels agreed within 0.03% on the sword, 0.8% on the rarest buy)
    const near = (x, y, what, least) => assert.ok(Math.abs(x - y) <= 0.01 * Math.max(Math.abs(y), least), 'level ' + level + ' ' + what + ': ' + x + ' is not ' + y);
    const coins = 0.05 * (got.earned + got.paid), some = 0.1 * got.charges;
    near(got.traded, mean.traded, 'traded', 1); near(got.earned, mean.earned, 'earned', coins); near(got.paid, mean.paid, 'paid', coins);
    for (const id of new Set([...Object.keys(mean.sold), ...Object.keys(got.sold)])) near(got.sold[id] || 0, mean.sold[id] || 0, 'sold ' + id, some);
    for (const id of new Set([...Object.keys(mean.bought), ...Object.keys(got.bought)])) near(got.bought[id] || 0, mean.bought[id] || 0, 'bought ' + id, some);
    // and the Charm is worth having: more gold's worth a panel than without
    const without = panelTrades({ G, world: tw, levelOf: () => level, notes: 1, readings: PLAN, ...prices });
    assert.ok(got.traded > without.traded);
  }
});
