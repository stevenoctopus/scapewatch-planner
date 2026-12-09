// The best-ever account (src/solver/bound/best.js): the figures the lower bound uses as "the fastest the game can
// ever be", checked against what the game's constants and the Atlas publish. Needs the game's files; skips without.
import test from 'node:test';
import assert from 'node:assert/strict';
import { game, logMissing, logData } from './solver/game.js';
import { maxedAccount, bestEver, gifts, specialAtBest } from '../src/solver/bound/best.js';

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
  // nothing published says whether a skill's XP bonuses apply to quest XP (rule xp.bonusScope): the bound's side
  // takes each quest's XP with the bonus it is given, unrounded (rule xp.rounding: the server carries the fraction)
  const boosted = gifts(game(), data, { xpBonus: skill => (skill === 'fish' ? 0.5 : 0) });
  assert.ok(boosted.xp.fish >= questFish * (1 + G.QUEST_XP_BONUS_MAX) * 1.5 + lampFish && boosted.xp.fish < questFish * (1 + G.QUEST_XP_BONUS_MAX) * 1.5 + lampFish + data.quests.length);
  near(boosted.xp.cook, g.xp.cook);
  // combat lamps pay a flat amount to one of six combat skills, and nothing to a skilling skill
  assert.ok(g.xp.strike > g.xp.dodge);
  // 180 quests pay 20 reroll credits and 20 pay 100 to 200 (quests.json; the Atlas says 20 for every quest)
  assert.equal(g.rerollCredits, 200 + 180 * 20 + 100 + 125 + 16 * 150 + 175 + 200);
});
test('gifts to an account under way: its XP, credits, lamps, chests and scrolls are at hand, and a quest it has done gives nothing more', { skip }, () => {
  const { G } = game(), data = logData(), fresh = gifts(game(), data);
  // a quest that pays Fish XP and no lamp or chest
  const q = data.quests.find(x => (x.rewards.xp || {}).fish && !(x.rewards.items || []).some(r => /lamp$/.test((data.items[r.itemId] || {}).consumableType || '') || G.isChestItem(r.itemId)));
  const held = { xp: { fish: 500 }, credits: 7, questsDone: [q.id], items: { small_lamp: 1, treasure_chest_t1: 3, raw_shrimp: 50 }, scrolls: [{ tier: 2 }, { tier: 2 }] };
  const g = gifts(game(), data, { held }), lamp = data.items.small_lamp;
  near(g.xp.fish, fresh.xp.fish - q.rewards.xp.fish * (1 + G.QUEST_XP_BONUS_MAX) + 500 + Math.max(lamp.xpMultiplier, lamp.allSkillBonus || 0) * G.maxLevelFor('fish'));
  assert.equal(g.rerollCredits, 7 + fresh.rerollCredits - G.STARTING_REROLL_CREDITS - (q.rewards.rerollCredits || 0));
  assert.deepEqual([g.chests[1], g.chests[2]], [(fresh.chests[1] || 0) + 3, (fresh.chests[2] || 0) + 2]);
  assert.equal(g.lamps.get('small_lamp'), fresh.lamps.get('small_lamp') + 1);
  // with nothing counted that is still to come (a plan's cautious side): only what is held
  const now = gifts(game(), data, { held, future: false });
  near(now.xp.fish, 500 + Math.max(lamp.xpMultiplier, lamp.allSkillBonus || 0) * G.maxLevelFor('fish'));
  assert.deepEqual([now.rerollCredits, now.chests], [7, { 1: 3, 2: 2 }]);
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
  // each point of walking XP with the best bonus, not rounded (rule xp.rounding)
  near(best.walkXpPerHour, w.pixelsPerSecond * 3600 / G.VIGOR_XP_PER_PIXELS * (1 + best.skilling.vigor.xpBonus));
  // tiny beside an hour of Vigor actions, but it is a source, so it is counted
  assert.ok(best.walkXpPerHour > 300 && best.walkXpPerHour < 5000, 'walk XP an hour ' + best.walkXpPerHour);
});

test('the Barter panel at its best: top level, every Trader\'s Notes tier and the talent', { skip }, () => {
  const { G } = game(), best = bestEver(game(), logData()), p = best.panel;
  assert.equal(p.steps >= 7, true); // seven tiers of Trader's Notes, and Broker's Favor on top
  near(p.xp, G.barterPanelXp(G.maxLevelFor('barter'), p.steps) * (1 + best.skilling.barter.xpBonus)); // not rounded (rule xp.rounding)
  assert.deepEqual([p.cost, p.creditsPerTask, p.creditsPerSlayTask], [10, 3, 1]); // 2 a Barter task and 1 more with a Potion of Discovery; 1 a slay task with the Penny
});

test('a gear special is read at the most damage its published text allows', () => {
  // a blow worth 100 every 2 s with a max hit of 80, against a mob of at most 1,000 HP and 100 spirit that hits for
  // at most 360; with more crit the blow would be worth 100 + 1,000 x chance + 100 x damage
  const base = { blow: 100, maxHit: 80, interval: 2, mobHp: 1000, mobSpirit: 100, mobBlow: 360, withCrit: (chance, damage) => 100 + 1000 * chance + 100 * damage };
  const at = (effect, params) => specialAtBest({ effect, params }, base);
  // a 70% chance of a second strike at full damage, which can strike once more: 1 + 0.7 + 0.49
  near(at('extra_strike', { chance: 0.7, dmgMult: 1, chain: 1 }).blow, 219);
  near(at('double_shot', { chance: 0.5, dmgMult: 0.45, chain: 0 }).blow, 122.5);
  near(at('arc', { chance: 0.8, dmgMult: 1.1, chain: 1 }).blow, 100 * (1 + 0.88 + 0.88 ** 2));
  // a burst that hits the target too adds its share; one that only hits the others adds nothing against one mob
  near(at('cleave', { chance: 0.7, splash: 0.4, primaryToo: true }).blow, 128);
  near(at('cleave', { chance: 0.4, splash: 0.2, primaryToo: false }).blow, 100);
  near(at('steady_aim', { dmgPerStack: 0.8, maxStacks: 3 }).blow, 340); // always at full stacks
  near(at('pct_hp_damage', { dmgPct: 0.07, capMaxHit: 2 }).blow, 170); // 7% of 1,000 HP
  near(at('pct_hp_damage', { dmgPct: 0.5, capMaxHit: 2 }).blow, 260); // capped at 2 x the max hit
  near(at('full_hp_strike', { dmgPct: 0.2 }).blow, 300); // as if every blow met a mob at full health
  near(at('execute', { hpThreshold: 0.2 }).blow, 125); // a kill needs only 80% of the HP
  near(at('missing_hp_crit', { critDmgPerMissing: 1, critChancePerMissing: 0.5 }).blow, 100 + 500 + 100); // as if the mob had no health left
  near(at('soul_siphon', { spiritPct: 0.55, dmgMult: 1.5 }).blow, 182.5); // as if every blow drained a full spirit bar
  assert.deepEqual(at('momentum', { hitReduction: 0.17, missReduction: 0.5 }), { blow: 100, interval: 1 });
  // a reflected killing blow, at most once per cooldown
  assert.deepEqual(at('vengeance', { cooldownMs: 180000, healPct: 0.2 }), { blow: 100, interval: 2, perSecond: 2 });
  for (const effect of ['pin', 'taunt', 'sunder', 'force_hit', 'damage_reduction', 'slay_skip', 'slay_double']) assert.deepEqual(at(effect, {}), { blow: 100, interval: 2 }, effect);
  // a special the model has no reading for must not pass unseen
  assert.throws(() => at('time_stop', {}), /time_stop/);
});

test('the top damage rate: the game\'s own attack code on the best gear, levels, potion and crit of each weapon style', { skip }, () => {
  const g = game(), { G, modules } = g, data = logData(), best = bestEver(g, data), c = best.combat;
  const d = maxedAccount(g, data), talent = d.getTalentCombat();
  assert.deepEqual(Object.keys(c.styles).sort(), Object.keys(G.COMBAT_STYLE_MAP).sort());
  const dagger = c.styles.stab;
  // the fastest dagger at the Vigor cap and with the attack speed talents
  near(dagger.interval, 2.1 * (1 - G.VIGOR_REDUCTION_CAP) * (1 - talent.attackSpeedPct / 100));
  assert.equal(talent.attackSpeedPct, 5);
  // strength score: Heft 99 with the best potion and every cape, pet, tool and talent, the Slay bonus the server may
  // add in full (rule combat.serverBonuses), at the top spirit modifier, plus the best strength gear of every slot
  assert.equal(G.SLAY_BONUS_MAX, 4);
  const levels = 99 + 22 + d.getCombatBonus('heft') + G.SLAY_BONUS_MAX;
  const gear = slot => Math.max(...Object.values(data.items).filter(it => it.type === 'equipment' && it.slot === slot && (slot !== 'mainhand' || it.attackStyle === 'stab')).map(it => it.meleeStrength || 0));
  const equip = G.EQUIPMENT_SLOTS.reduce((t, slot) => t + gear(slot), 0);
  assert.equal(dagger.maxHit, G.MAX_HIT_BASE + Math.floor((Math.floor(2 * levels * (1 + G.SPIRIT_FACTOR_CAP)) + equip) / 5) + talent.maxHitBonus);
  // crit: every source, the slates, the Collector, the Specials Armory and the talents
  assert.ok(d.getShardSetCritChancePct() > 0 && d.getSpecialsArmoryCrit().owned === d.getSpecialsArmoryCrit().total, 'the maxed account owns the slates and every special');
  near(dagger.critChance, Math.min(1, G.critChance(d.getCritSources()) + talent.critChanceBonus));
  assert.equal(dagger.critMaxHit, G.critDamage(dagger.maxHit, G.critDamageMult(d.getCritSources()) + talent.critDamageMultBonus * 100));
  // a blow at its best: it always hits for the max hit, crits at the crit chance, and the gauntlets add half the crit chance
  near(dagger.blow, (dagger.maxHit + dagger.critChance * (dagger.critMaxHit - dagger.maxHit)) * (1 + 0.5 * dagger.critChance));
  // each style with its best special; the top rate is the best of them
  for (const [style, s] of Object.entries(c.styles)) {
    assert.ok(s.perSecond >= s.blow / s.interval, style + ' is no slower with its special');
    assert.ok(s.perSecond <= c.damagePerSecond, style);
  }
  assert.equal(c.damagePerSecond, Math.max(...Object.values(c.styles).map(s => s.perSecond)));
  // the most strikes a second: the fastest weapon with the special that speeds it up
  // most, and every extra strike a special can add to one attack
  const fastest = Math.min(...Object.values(c.styles).map(s => s.interval));
  assert.ok(c.strikesPerSecond >= 2 / fastest && c.strikesPerSecond < 20 / fastest, 'strikes a second ' + c.strikesPerSecond);
  assert.ok(c.damagePerSecond > 300 && c.damagePerSecond < 3000, 'top damage a second ' + c.damagePerSecond);
  // the most HP and spirit a slay mob has (HP is LIFE_HP_MULT x its life), as its corrupted self with +25% stats
  assert.equal(c.mobHp, 1250);
  assert.equal(c.mobSpirit, 1.25 * Math.max(...data.encounters.map(e => data.mobTypes[e.mobs[0].mobType].spirit)));
});
