// The best-ever account (src/solver/bound/best.js): the figures the lower bound uses as "the fastest the game can
// ever be", checked against what the game's constants and the Atlas publish. Needs the game's files; skips without.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, logMissing, logData } from './solver/game.js';
import { maxedAccount, bestEver, gifts } from '../src/solver/bound/best.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const GATHER = ['fish', 'mine', 'forage', 'invoke', 'farm', 'plunder', 'bard', 'vigor'];
const PROCESS = ['cook', 'smith', 'craft', 'imbue', 'brew', 'barter'];

test('the best-ever account acts at the game\'s floor, never fails, and doubles at the cap', { skip }, () => {
  const { G } = game(), best = bestEver(game(), logData());
  for (const skill of [...GATHER, ...PROCESS, 'discover']) {
    const b = best.skilling[skill];
    assert.equal(b.seconds, G.MIN_ACTION_DURATION, skill + ' action time');
    assert.equal(b.success, 1, skill + ' success');
    assert.equal(b.double, GATHER.includes(skill) ? G.MAX_DOUBLE_GATHER : 0, skill + ' double gather');
  }
});

test('its XP bonus is every published part added up, the two slates included', { skip }, () => {
  const { G, items } = game(), best = bestEver(game(), logData());
  let tools = 0, medallions = 0, compasses = 0;
  for (const it of Object.values(items)) {
    if (it.unlockType === 'tool' && (it.unlockSkill === 'mine' || it.unlockSkill === 'all_skills')) tools += G.toolXPBonus(it);
    if (it.unlockType === 'medallion') medallions += G.MEDALLION_XP_BONUSES[it.tier];
    if (it.unlockType === 'compass') compasses += G.COMPASS_ALL_XP_BONUS_PER;
  }
  assert.ok(tools > 0.13 && medallions > 0 && compasses > 0);
  const published = tools + medallions + compasses
    + 4 * G.CAPE_PET_XP_BASE + 4 * G.CAPE_PET_XP_UPGRADED // skill pet and cape, all-skills pet, max cape, each in two grades
    + 0.15      // Alms and Luck perks (Atlas: +15% in all)
    + 0.0825    // 22 telescopes (Atlas)
    + 0.14      // 14 Fortress Banners and Ledgers (Atlas)
    + 35 * G.BEACON_XP_BONUS
    + G.COLLECTOR_MAX_XP
    + 0.2325 + 0.05 // talents: all XP from both trees, and skilling XP (Atlas: +13.25%, +10%, +5%)
    + G.ANCIENT_SLATE_ALL_XP + G.CHAOS_SLATE_ALL_XP;
  near(best.skilling.mine.xpBonus, published);
  // the slates are not in the game's own tooltip sum, so they are added here: the account's own figure is lower
  near(maxedAccount(game(), logData()).getSkillXpBonus('mine'), published - 0.10);
});

test('the Lucky chance of an offered task is the game\'s cap plus what sits on top of it', { skip }, () => {
  const best = bestEver(game(), logData());
  near(best.skilling.mine.lucky, 0.05 + 3 * 0.001 + 22 * 0.0005 + 2 * 0.005); // cap, protractors, telescopes, lucky tools
  near(best.slay.lucky, 0.03 + 3 * 0.001 + 22 * 0.0005 + best.slay.luckyTools);
  assert.ok(best.skilling.mine.lucky > 0.07 && best.skilling.mine.lucky < 0.08);
});

test('task sizes: the smallest and the largest a task of each kind can ever be', { skip }, () => {
  const best = bestEver(game(), logData());
  // gathering: base 60 + 6 per 100 total levels (0 to 30 hundreds), lever -5 to +5 at 10 each, rolled 50% to 150%
  assert.deepEqual(best.taskSize.gathering, { min: 5, max: Math.round(1.5 * (60 + 6 * 30 + 50)) });
  assert.deepEqual(best.taskSize.processing, { min: 5, max: Math.round(1.5 * (40 + 6 * 30 + 50)) });
  assert.deepEqual(best.taskSize.slay, { min: 5, max: Math.round(1.5 * (40 + 3 * 30 + 50)) });
});

test('gifts: quest XP at the full Alms bonus, and every lamp spent on the one skill at its top level', { skip }, () => {
  const { G } = game(), data = logData(), g = gifts(game(), data);
  let questFish = 0, lampFish = 0;
  const lamp = (itemId, n) => { const it = data.items[itemId]; if (it && it.consumableType === 'lamp') lampFish += n * it.xpMultiplier * G.maxLevelFor('fish'); };
  for (const q of data.quests) {
    questFish += (q.rewards.xp || {}).fish || 0;
    for (const r of q.rewards.items || []) lamp(r.itemId, r.quantity);
  }
  for (const r of G.ALMS_PATH_REWARDS) lamp(r.itemId, r.qty);
  assert.ok(questFish > 2e6 && lampFish > 1e6);
  near(g.xp.fish, questFish * (1 + G.QUEST_XP_BONUS_MAX) + lampFish);
  // combat lamps pay a flat amount to one of six combat skills, and nothing to a skilling skill
  assert.ok(g.xp.strike > g.xp.dodge);
  // 180 quests pay 20 reroll credits and 20 pay 100 to 200 (quests.json; the Atlas says 20 for every quest)
  assert.equal(g.rerollCredits, 200 + 180 * 20 + 100 + 125 + 16 * 150 + 175 + 200);
});
test('gifts: the treasure chests the quests and the Alms path hand out', { skip }, () => {
  const g = gifts(game(), logData());
  // quests: 9 of tier 6, 1 of tier 7, 18 of tier 8; the Alms path: 2 each of tiers 1 to 8
  assert.deepEqual(g.chests, { 1: 2, 2: 2, 3: 2, 4: 2, 5: 2, 6: 11, 7: 3, 8: 20 });
});

test('walking: the client\'s speed formula with every source owned, and 1 Vigor XP per 500 px', { skip }, () => {
  const { G } = game(), best = bestEver(game(), logData()), w = best.walk;
  // telescopes 11 x 0.5% and 11 shiny x 1%, compasses 11 x 0.5%, Banners and Ledgers 2 x 0.25% x (1 + ... + 7),
  // Swift Beacons 0.5% x (1 + ... + 7), Collector 10%, quest cape 10%, Haste Potion 50%; shards, slates, the
  // Fleet Foot talent and the Globes come on top
  const listed = 0.055 + 0.11 + 0.055 + 0.14 + 0.14 + 0.1 + 0.1 + 0.5;
  assert.ok(w.bonus > listed + 0.1 && w.bonus < listed + 1, 'bonus ' + w.bonus);
  assert.ok(w.vigorLevel >= 99 && w.vigorLevel < 140, 'effective Vigor ' + w.vigorLevel);
  near(w.pixelsPerSecond, G.movementSpeed(w.vigorLevel) * (1 + w.bonus));
  near(best.walkXpPerHour, w.pixelsPerSecond * 3600 / G.VIGOR_XP_PER_PIXELS * (1 + best.skilling.vigor.xpBonus));
  // tiny beside an hour of Vigor actions, but it is a source, so it is counted
  assert.ok(best.walkXpPerHour > 300 && best.walkXpPerHour < 5000, 'walk XP an hour ' + best.walkXpPerHour);
});

test('the Barter panel at its best: top level, every Trader\'s Notes tier and the talent', { skip }, () => {
  const { G } = game(), best = bestEver(game(), logData()), p = best.panel;
  assert.equal(p.steps >= 7, true); // seven tiers of Trader's Notes, and Broker's Favor on top
  near(p.xp, G.barterPanelXp(G.maxLevelFor('barter'), p.steps) * (1 + best.skilling.barter.xpBonus));
  assert.deepEqual([p.cost, p.creditsPerTask, p.creditsPerSlayTask], [10, 3, 1]); // 2 a Barter task and 1 more with a Potion of Discovery; 1 a slay task with the Penny
});
