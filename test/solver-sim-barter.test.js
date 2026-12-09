// Barter stalls in the simulator (src/solver/sim/barter.js and play.js): gold in, an item and Barter XP out.
// Hand-made game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { stallAction, stallItems } from '../src/solver/sim/barter.js';
import { PLAN } from '../src/solver/sim/readings.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const G = {
  XP_HARD_CAP: 1e9, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0, REROLL_CREDIT_PER_TASK_COMPLETE: 1, GOD_RESOURCE_CONVERSION: {}, CHAOS_RESOURCE_CONVERSION: {},
  SCRAP_XP_DIVISOR: 2, BARTER_MIN_GOLD_RESERVE: 1, WITHDRAW_COINS_AMOUNT_PER_BARTER_LEVEL: 20, BARTER_REROLL_CREDIT_PER_BARTER_TASK: 2, STARTING_BARTER_REROLL_CREDITS: 0, COIN_PURSE_GOLD_BONUS_PER: 0.01,
  barterCost: (value, level) => Math.max(1, Math.floor(value * (0.8 - (level - 1) * 0.1))),
  maxLevelFor: () => 5, collectionUnlockLuckXp: () => 0, activityFailXP: xp => Math.max(1, Math.floor(xp * 0.1)),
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

test('a Lucky stall action is two that cannot fail: two items, each paid for', () => {
  // items: 0.9 the second (12 gold), 0.2 the first (8 gold)
  assert.deepEqual(stall({ lucky: true, uniform: seq(0.9, 0.2) }), { seconds: 10, failed: false, xp: 18, progress: PLAN['lucky.progress'], bought: ['shrimp', 'raw_shrimp'], spent: 20, scrap: 0 });
  // gold for the first only: the second runs on scrap coins
  assert.deepEqual(stall({ lucky: true, gold: 14, uniform: seq(0.9, 0.2) }), { seconds: 10, failed: false, xp: 9 + 4.5, progress: PLAN['lucky.progress'], bought: ['shrimp'], spent: 12, scrap: 1 });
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
