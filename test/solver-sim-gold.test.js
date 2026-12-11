// Gold in the simulator: what a Plunder gold row pays (src/solver/sim/gold.js), Coin Purses, scrap coins, and the
// gold given to Alms. Hand-made game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { plunderGold, coinPurses, almsXp } from '../src/solver/sim/gold.js';
import { PLAN } from '../src/solver/sim/readings.js';
import { registered } from '../src/solver/rules/register.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const G = {
  XP_HARD_CAP: 1e9, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0, REROLL_CREDIT_PER_TASK_COMPLETE: 1, GOD_RESOURCE_CONVERSION: {}, CHAOS_RESOURCE_CONVERSION: {},
  COIN_PURSE_GOLD_BONUS_PER: 0.01, ALMS_XP_PER_GOLD: 1,
  maxLevelFor: () => 5, collectionUnlockLuckXp: () => 0, activityFailXP: xp => Math.max(1, Math.floor(xp * 0.1)),
};
const client = (bonus = 0) => ({
  skills: null, unlocks: {}, collections: {}, collectionsCount: 0, itemsData: { gold: { stackable: true }, scrap_coins: { stackable: true } },
  actionDurationFor: () => 10, successChanceFor: () => 1, doubleGatherOrSaveFor: () => 0, getSkillXpBonus: skill => (skill === 'alms' ? bonus : 0),
});
const loot = [{ itemId: 'gold', weight: 50 }, { itemId: 'raw_shrimp', weight: 40 }, { itemId: 'gold', weight: 1 }, { itemId: 'scrap_coins', weight: 10 }];
const rob = tier => ({ skill: 'plunder', id: 'rob' + tier, tier, level: 1, kind: 'gathering', xp: 9, loot });
const firstGold = { id: 'skilling_gather/plunder/gold', section: 'skilling_gather', group: 'plunder', itemId: 'gold',
  need: { ways: [{ from: { of: 'action', skill: 'plunder', activity: 'rob10' }, chance: 51 / 101, row: 'gold' }] } };
const make = (uniform, { d = client(), entries = [] } = {}) => newSim({
  G, d, skills: ['plunder', 'bard', 'alms', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
  activities: new Map([['plunder/rob0', rob(0)], ['plunder/rob5', rob(5)], ['plunder/rob10', rob(10)],
    ['bard/sing', { skill: 'bard', id: 'sing', tier: 0, level: 1, kind: 'gathering', xp: 9, loot: [{ itemId: 'gold', weight: 1 }] }]]), entries, uniform,
});

test('what a Plunder gold row pays: the published amounts of the first and the last tier, the plan\'s side of what is open', () => {
  const rule = registered('plunder.gold');
  assert.equal(rule.status, 'unknown');
  // patch notes: Highwaymen 5 to 25 and 500, Syndicate Bosses 155 to 425 and 8,000, then all of it halved
  assert.deepEqual(rule.value, { 0: { common: [2.5, 12.5], jackpot: 250 }, 10: { common: [77.5, 212.5], jackpot: 4000 } });
  // the first estimate (Steven 2026-12-10): the middle of the range (a roll spread evenly over it), rounded down;
  // the tiers between by the two ends spread evenly over the tiers: tier 5 is 40 to 112.5, and its jackpot 2,125
  const line = { 'plunder.gold': { common: 'middle', between: 'linear' } };
  assert.deepEqual([0, 1, 5, 9, 10].map(t => plunderGold(t, 'common', line)), [7, 21, 76, 131, 145]);
  assert.deepEqual([0, 1, 5, 10].map(t => plunderGold(t, 'jackpot', line)), [250, 625, 2125, 4000]);
  // the plan (Steven 2026-12-11, still an estimate): tiers 1 to 3 pay the ranges the planner's recorder saw on
  // one account (5 to 16, 7 to 22, 10 to 31: well under the line), and tiers 4 to 9 run in a straight line from
  // tier 3 to the published tier 10: tier 5 is 29.3 to 82.9. The jackpot stays on the line from the first tier to
  // the last (the one jackpot amount recorded, 1,000 on tier 2, is on it)
  assert.deepEqual(rule.recorded, { 1: { common: [5, 16] }, 2: { common: [7, 22] }, 3: { common: [10, 31] } });
  assert.deepEqual(PLAN['plunder.gold'], { common: 'middle', between: 'recorded' });
  assert.deepEqual([0, 1, 2, 3, 4, 5, 9, 10].map(t => plunderGold(t, 'common', PLAN)), [7, 10, 14, 20, 38, 56, 127, 145]);
  assert.deepEqual([0, 1, 2, 5, 10].map(t => plunderGold(t, 'jackpot', PLAN)), [250, 625, 1000, 2125, 4000]);
  assert.deepEqual([1, 5].map(t => plunderGold(t, 'common', { 'plunder.gold': { common: 'low', between: 'recorded' } })), [5, 29]);
  assert.deepEqual([1, 5].map(t => plunderGold(t, 'common', { 'plunder.gold': { common: 'high', between: 'recorded' } })), [16, 83]);
  assert.deepEqual([5].map(t => plunderGold(t, 'common', { 'plunder.gold': { common: 'low', between: 'linear' } })), [40]);
  assert.deepEqual([5].map(t => plunderGold(t, 'common', { 'plunder.gold': { common: 'high', between: 'linear' } })), [113]);
  // the low side: the low end of the range, rounded down
  assert.deepEqual([0, 5, 10].map(t => plunderGold(t, 'common', { 'plunder.gold': { common: 'low', between: 0 } })), [2, 2, 77]);
  assert.deepEqual([0, 5, 10].map(t => plunderGold(t, 'jackpot', { 'plunder.gold': { common: 'low', between: 0 } })), [250, 250, 4000]);
  // the other side, for the bound: the high end rounded up, a tier between as the last tier
  const best = { 'plunder.gold': { common: 'high', between: 10 } };
  assert.deepEqual([0, 5, 10].map(t => plunderGold(t, 'common', best)), [13, 213, 213]);
  assert.deepEqual([0, 5, 10].map(t => plunderGold(t, 'jackpot', best)), [250, 4000, 4000]);
});

test('a Plunder action that draws a gold row adds its gold; the lighter gold row is the jackpot; scrap coins are not kept', () => {
  const sim = make(seq(0, 0.1, 0, 0.895, 0, 0.95, 0, 0.6), { entries: [firstGold] }); // each action: its success draw, then its row
  const a = sim.act('plunder/rob10');           // 0.1 of 101: the common gold row
  assert.equal(sim.items.get('gold'), 145);
  assert.deepEqual(a.entries, ['skilling_gather/plunder/gold']); // the first gold stamps the log
  sim.act('plunder/rob10');                      // 0.895 x 101 = 90.4: the jackpot row
  assert.equal(sim.items.get('gold'), 145 + 4000);
  sim.act('plunder/rob10');                      // 0.95: scrap coins, which are not kept
  assert.equal(sim.items.has('scrap_coins'), false);
  sim.act('plunder/rob10');                      // 0.6: a shrimp
  assert.deepEqual([sim.items.get('gold'), sim.items.get('raw_shrimp'), sim.items.has('gold_jackpot')], [4145, 1, false]);
});

test('each Coin Purse owned adds a hundredth to the gold, rounded down', () => {
  const d = client();
  d.unlocks.coinPurses = { coin_purse_t0: true, coin_purse_t3: true, coin_purse_t9: true };
  assert.equal(coinPurses(d), 3);
  const sim = make(seq(0.1), { d });
  sim.act('plunder/rob10');
  assert.equal(sim.items.get('gold'), Math.floor(145 * 1.03)); // 149
});

test('Bard gold pays what the plan reads, which is nothing while its amount is unpublished', () => {
  const sim = make(seq(0.5));
  sim.act('bard/sing');
  assert.equal(PLAN['bard.gold'], 0);
  assert.equal(sim.items.get('gold') || 0, 0);
});

test('gold given to Alms: the game\'s XP per gold with the skill\'s XP bonus, not rounded; no time passes', () => {
  assert.equal(almsXp(G, 1000, 0), 1000);
  assert.ok(Math.abs(almsXp(G, 1001, 0.255) - 1256.255) < 1e-9); // 1001 x 1.255: the server carries the fraction
  const sim = make(seq(0.5), { d: client(0.5) });
  sim.items.set('gold', 500);
  assert.throws(() => sim.donate(501), /501 gold asked, 500 held/);
  assert.throws(() => sim.donate(0), /a whole amount of gold/);
  const r = sim.donate(201);
  assert.deepEqual([r.xp, sim.items.get('gold'), sim.account.skills.alms.xp, sim.clock], [301.5, 299, 301.5, 0]); // 201 x 1.5, not rounded
  assert.equal(sim.account.skills.alms.level, 4);
});
