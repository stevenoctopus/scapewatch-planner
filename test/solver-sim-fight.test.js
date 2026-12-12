// Slay fights in the simulator (src/solver/sim/fight.js): one mob's life, and the two sides' attacks as the game's
// own attack code is asked for them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fightOdds, mobLife, fightSheet, combatXp } from '../src/solver/sim/fight.js';
import { PLAN } from '../src/solver/sim/readings.js';
import { game, logData, logMissing } from './solver/game.js';
import { emptyAccount } from '../src/solver/entries/index.js';
import { gameSim } from '../src/solver/sim/game.js';

const G = { SPIRIT_DRAIN_PER_ATTACK: 2, SPIRIT_DRAIN_PER_HIT_TAKEN: 1 };
const side = (interval, damage, more = {}) => ({ interval, strike: () => damage, ...more });

test('each side attacks once per interval of its own, the first a full interval after the mob appears; the mob dies when its HP is used up', () => {
  const state = { hp: 20, spirit: 0 };
  const r = mobLife({ G, player: side(3, 4), mob: side(5, 1, { hp: 10 }), state });
  assert.equal(r.killed, true);
  assert.equal(r.died, false);
  assert.equal(r.seconds, 9); // the player's attacks at 3, 6 and 9
  assert.deepEqual(r.hits, [4, 4, 2]); // the last blow counts for the HP that was left
  assert.equal(r.taken, 1); // the mob's one attack, at 5
  assert.equal(state.hp, 19);
  assert.deepEqual(r.attacks, { player: 3, mob: 1 });
});

test('when both attacks fall on the same moment the mob\'s comes first, and a player out of HP deals no blow', () => {
  const state = { hp: 1, spirit: 0 };
  const r = mobLife({ G, player: side(2, 5), mob: side(2, 1, { hp: 1 }), state });
  assert.equal(r.died, true);
  assert.equal(r.killed, false);
  assert.equal(r.seconds, 2);
  assert.deepEqual(r.hits, []);
  assert.equal(state.hp, 0);
});

test('an attack spends its spirit first and has the spirit modifier only if some is left; a damaging hit taken spends one', () => {
  const asked = [];
  const player = { interval: 2, strike: spirit => { asked.push(spirit); return 1; } };
  const defended = [];
  const mob = { interval: 3, hp: 3, strike: spirit => { defended.push(spirit); return 1; } };
  const state = { hp: 9, spirit: 5 };
  mobLife({ G, player, mob, state });
  // 2 s: attack, spirit 5 → 3. 3 s: hit taken with spirit, 3 → 2. 4 s: attack, 2 → 0, no modifier. 6 s: the mob's
  // attack comes first, taken without spirit; then the player's third attack ends it.
  assert.deepEqual(asked, [true, false, false]);
  assert.deepEqual(defended, [true, false]);
  assert.equal(state.spirit, 0);
});

test('a mob\'s miss spends no spirit and a player\'s miss is a blow of nothing', () => {
  const state = { hp: 9, spirit: 1 };
  const blows = [0, 3];
  const r = mobLife({ G: { ...G, SPIRIT_DRAIN_PER_ATTACK: 0 }, player: { interval: 2, strike: () => blows.shift() }, mob: side(3, 0, { hp: 3 }), state });
  assert.deepEqual(r.hits, [0, 3]);
  assert.equal(r.taken, 0);
  assert.equal(state.spirit, 1);
});

test('a hit\'s XP: half to the trained skill, a fifth to Life and a fifth to Dodge or Defend, no share rounded (the server carries a gain\'s fraction)', () => {
  const C = { COMBAT_XP_CHOSEN_MULTIPLIER: 0.5, COMBAT_XP_LIFE_MULTIPLIER: 0.2, COMBAT_XP_SECONDARY_MULTIPLIER: 0.2, LUCK_TASK_XP_MULT: 2 };
  const bonus = { heft: 0.1, life: 0, defend: 0.5, strike: 0, dodge: 0 };
  const xp = (damage, opts) => combatXp(C, damage, { skills: { acc: 'strike', str: 'heft' }, train: 'str', bonus: s => bonus[s], ...opts });
  const close = (got, want) => { assert.deepEqual(Object.keys(got), Object.keys(want)); for (const k in want) assert.ok(Math.abs(got[k] - want[k]) < 1e-9, k + ' ' + got[k] + ' is not ' + want[k]); };
  close(xp(10), { heft: 5.5, life: 2, defend: 3 });
  close(xp(1), { heft: 0.55, life: 0.2, defend: 0.3 });
  close(xp(10, { train: 'acc' }), { strike: 5, life: 2, dodge: 2 });
  // a Lucky slay task doubles the trained skill's share and nothing else (the plan's reading of combat.luckyShares)
  // and that doubling is +100% beside the other bonuses (lucky.xpOrder): 0.5 x 10 x (1 + 0.1 + 1)
  close(xp(10, { lucky: true }), { heft: 10.5, life: 2, defend: 3 });
});

// a client copy and rules just large enough to build the two sides from
const rules = {
  LIFE_HP_MULT: 2, UNARMED_STYLE: 'crush', CRIT_BASE: 0.05,
  COMBAT_STYLE_MAP: {
    crush: { accSkill: 'strike', strSkill: 'heft', accBonus: 'crushAttack', defBonus: 'crushDefense', strBonus: 'meleeStrength' },
    range: { accSkill: 'sight', strSkill: 'draw', accBonus: 'rangeAttack', defBonus: 'rangeDefense', strBonus: 'rangeStrength', ammoType: 'arrow' },
  },
  resolveCombatStyle: style => style,
  critChance: () => 0.05, critDamageMult: () => 120, mobCritChance: slay => 0.05 + slay / 1000, mobCritDamageMult: slay => 120 + slay / 4,
};
const copy = (over = {}) => ({
  skills: { strike: { level: 11 }, heft: { level: 12 }, sight: { level: 13 }, draw: { level: 14 }, dodge: { level: 15 }, defend: { level: 16 }, vigor: { level: 17 }, life: { level: 18 }, spirit: { level: 19 } },
  equipmentLoadouts: { melee_1: { mainhand: 'club' }, range_1: { mainhand: 'bow', ammo: 'arrow_1' } },
  itemsData: { arrow_1: { ammoType: 'arrow' } },
  computeLoadoutStats: l => (l === 'range_1' ? { attackStyle: 'range', attackSpeed: 2.2, rangeAttack: 7, rangeStrength: 8, crushDefense: 1 } : { attackStyle: 'crush', attackSpeed: 3, crushAttack: 5, meleeStrength: 6, crushDefense: 4, rangeDefense: 9 }),
  getPotionBoosts: () => ({ heft: 2, dodge: 3 }),
  getCombatBonus: skill => ({ strike: 1, heft: 2, dodge: 3, defend: 4, vigor: 5 })[skill] || 0,
  getTalentCombat: () => ({ maxHitBonus: 1, minHitBonus: 2, critChanceBonus: 0.03, critDamageMultBonus: 0.04, attackSpeedPct: 10 }),
  getCritSources: () => 6,
  getEffectiveMaxHP: () => 40, getEffectiveMaxSpirit: () => 21,
  ...over,
});
const slime = { life: 10, spirit: 1, strike: 3, heft: 4, sight: 1, draw: 1, dodge: 5, defend: 6, vigor: 7, slayLevel: 8, attackStyle: 'crush', attackSpeed: 4.5, crushAttack: 9, crushDefense: 2, rangeDefense: 3, meleeStrength: 10 };
const recording = () => {
  const calls = [];
  return { calls, modules: {
    CombatMath: {
      computeAttack: (a, b) => ({ attackInterval: a.weaponSpeed }),
      resolveAttack: (a, b) => { calls.push([a, b]); return { finalDamage: 7 }; },
    },
    SpecialEffects: { attackerPassives: () => ({ penetration: 0.1, critChanceDamagePct: 0.2, critFloorPct: 0.3 }), defenderPassives: () => ({ postReduction: 0.4, reductionMult: 0.5, critTakenReduction: 0.6 }) },
  } };
};

test('the player\'s attack is asked of the game\'s attack code as the game\'s own dashboard asks it, with the gear\'s passives', () => {
  const rec = recording();
  const sheet = fightSheet(copy(), rules, rec.modules, slime, { loadout: 'melee_1' });
  assert.equal(sheet.player.strike(true), 7);
  const [a, b] = rec.calls[0];
  assert.deepEqual(a, {
    spirit: true, spiritCapePetBonus: 0, usesAmmo: false, hasAmmo: true, maxHitBonus: 1, minHitBonus: 2, weaponSpeed: 3,
    acc: { level: 11, equipBonus: 5, potion: 0, cape: 1 }, str: { level: 12, equipBonus: 6, potion: 2, cape: 2 },
    vigor: { level: 17, bonuses: 5 }, crit: { sources: 6, chanceBonus: 0.03, damageMultBonus: 0.04 },
    penetration: 0.1, critChanceDamagePct: 0.2, critFloorPct: 0.3,
  });
  // the mob keeps its spirit through the fight (the plan's reading of combat.spirit)
  assert.deepEqual(b, { spirit: true, dodge: { level: 5, equipBonus: 2 }, defend: { level: 6 } });
  assert.equal(sheet.player.strike(false), 7);
  assert.equal(rec.calls[1][0].spirit, false);
  assert.ok(Math.abs(sheet.player.interval - 2.7) < 1e-12); // the weapon's interval less the talents' 10%
  assert.deepEqual(sheet.skills, { acc: 'strike', str: 'heft' });
  assert.equal(sheet.maxHp, 40);
  assert.equal(sheet.maxSpirit, 21);
});

test('the mob\'s attack: its skills and bonuses of its own style, its crits by its Slay level, against the player\'s Dodge and Defend', () => {
  const rec = recording();
  const sheet = fightSheet(copy(), rules, rec.modules, slime, { loadout: 'melee_1' });
  assert.equal(sheet.mob.hp, 20);
  assert.equal(sheet.mob.interval, 4.5); // as the attack code gives it for the mob's speed and Vigor
  sheet.mob.strike(false);
  const [a, b] = rec.calls[0];
  assert.deepEqual(a.acc, { level: 3, equipBonus: 9 });
  assert.deepEqual(a.str, { level: 4, equipBonus: 10 });
  assert.deepEqual(a.vigor, { level: 7 });
  assert.equal(a.spirit, true);
  assert.ok(Math.abs(a.crit.chanceBonus - 0.008) < 1e-12);
  assert.ok(Math.abs(a.crit.damageMultBonus - 0.02) < 1e-12);
  assert.deepEqual(b, { spirit: false, spiritCapePetBonus: 0,
    dodge: { level: 15, equipBonus: 4, potion: 3, cape: 3 }, defend: { level: 16, potion: 0, cape: 4 },
    postReduction: 0.4, reductionMult: 0.5, critTakenReduction: 0.6 });
});

test('a ranged loadout uses ammo: without any held the attack is asked for with none', () => {
  const rec = recording();
  const held = { arrow_1: 0 };
  const sheet = fightSheet(copy(), rules, rec.modules, slime, { loadout: 'range_1', held: id => held[id] || 0 });
  sheet.player.strike(true);
  assert.equal(rec.calls[0][0].usesAmmo, true);
  assert.equal(rec.calls[0][0].hasAmmo, false);
  assert.equal(sheet.ammo, 'arrow_1');
  held.arrow_1 = 3;
  sheet.player.strike(true);
  assert.equal(rec.calls[1][0].hasAmmo, true);
  assert.deepEqual(rec.calls[1][1].dodge, { level: 5, equipBonus: 3 }); // the mob's defence against this style
});

test('a corrupted mob has every stat a quarter higher, rounded up', () => {
  const rec = recording();
  const sheet = fightSheet(copy(), rules, rec.modules, slime, { loadout: 'melee_1', corrupted: 1.25 });
  assert.equal(sheet.mob.hp, 26); // life 10 → 13
  sheet.mob.strike(true);
  assert.deepEqual(rec.calls[0][0].str, { level: 5, equipBonus: 13 });
  sheet.player.strike(true);
  assert.deepEqual(rec.calls[1][1].dodge, { level: 7, equipBonus: 3 });
});

test('on the real game: a fresh account fights the Feeble Acid Slime unarmed, and the rolls are the simulation\'s', { skip: logMissing() || false }, () => {
  const g = game(), data = logData();
  const d = emptyAccount(g, data);
  d.skills = Object.fromEntries(data.skills.map(s => [s.id, { level: s.id === 'life' ? 10 : 1, xp: 0 }]));
  const sheet = fightSheet(d, g.G, g.modules, data.mobTypes.feeble_acid_slime, { loadout: 'melee_1' });
  assert.equal(sheet.mob.hp, 20);
  assert.equal(sheet.maxHp, 20);
  assert.ok(Math.abs(sheet.player.interval - 10 * (1 - 2 * 0.0025)) < 1e-9); // unarmed 10 s, Vigor level 1
  assert.ok(Math.abs(sheet.mob.interval - 4.5 * (1 - 2 * 0.0025)) < 1e-9);
  assert.deepEqual(sheet.skills, { acc: 'strike', str: 'heft' });
  // a roll of 0.99 misses; rolls of 0 hit for the least, with a crit (5%) on top
  g.rollWith(() => 0.99);
  assert.equal(sheet.player.strike(false), 0);
  g.rollWith(() => 0);
  assert.equal(sheet.player.strike(false), 2); // least hit 1, a crit makes it 2 (at least one more)
  g.rollWith(null);
  assert.ok(Object.keys(PLAN).includes('combat.spirit'));
});

// ---- food ----
const eater = (over = {}) => ({ clock: 0, cooldown: 5, wants: s => s.hp <= 15, take: s => { s.hp += 4; return 4; }, ...over });

test('auto-eat: a bite once HP is at or below the threshold, and not again before the cooldown has passed', () => {
  const state = { hp: 20, spirit: 0 };
  const r = mobLife({ G, player: side(11, 100), mob: side(2, 3, { hp: 50 }), state, food: eater() });
  // 4 s: HP 14, bite → 18. 6 s: 15, the next bite waits until 9 s. 8 s: 12. 9 s: bite → 16. 10 s: 13. 11 s: the kill.
  assert.equal(r.bites, 2);
  assert.equal(state.hp, 13);
  assert.equal(state.biteReady, 14);
});

test('auto-eat: on the same moment as the mob\'s attack the attack comes first', () => {
  const state = { hp: 20, spirit: 0 };
  const r = mobLife({ G, player: side(11, 100), mob: side(5, 10, { hp: 50 }), state, food: eater({ take: s => { s.hp += 6; return 6; } }) });
  // 5 s: HP 10, bite → 16, ready at 10 s. 10 s: the attack lands first (6), then the bite (12).
  assert.equal(r.bites, 2);
  assert.equal(state.hp, 12);
});

test('auto-eat: with nothing fit to eat the fight goes on, and the cooldown of an earlier fight still counts', () => {
  const none = { hp: 20, spirit: 0 };
  const r = mobLife({ G, player: side(11, 100), mob: side(2, 3, { hp: 50 }), state: none, food: eater({ take: () => 0 }) });
  assert.equal(r.bites, 0);
  assert.equal(none.hp, 5);
  // the last bite was at 98 s on the clock, this mob appeared at 100 s: no bite before 103 s
  const state = { hp: 10, spirit: 0, biteReady: 103 };
  const times = [];
  mobLife({ G, player: side(4, 100), mob: side(50, 0, { hp: 50 }), state, food: eater({ clock: 100, take: s => { times.push(s.hp); s.hp += 4; return 4; } }) });
  assert.deepEqual(times, [10]); // one bite, at 3 s; the next would be at 8 s, after the kill at 4 s
  assert.equal(state.biteReady, 108);
});

test('which food: the one that heals most without wasting more than the set share of its heal', async () => {
  const { pickFood } = await import('../src/solver/sim/food.js');
  const foods = [{ id: 'shrimp', heal: 6, held: 3 }, { id: 'crab', heal: 18, held: 1 }, { id: 'whale', heal: 52, held: 0 }];
  assert.equal(pickFood(foods, 5, 0.25), 'shrimp'); // 1 of 6 wasted
  assert.equal(pickFood(foods, 4, 0.25), null); // shrimp would waste a third
  assert.equal(pickFood(foods, 14, 0.25), 'crab'); // 4 of 18 wasted: within a quarter
  assert.equal(pickFood(foods, 13, 0.25), 'shrimp');
  assert.equal(pickFood(foods, 60, 0.25), 'crab'); // none held of the whale
  assert.equal(pickFood(foods, 4, 1), 'crab');
});

test('fightOdds(): the mean of many lives of a mob, rolled from a source of its own, with the game\'s rolls given back to whoever had them', () => {
  // a game whose rolls come from one source; a player who hits 2 on a roll under 0.5 every 4 s, a mob of 6 HP that hits 1 every 3 s
  let source = () => 0.99;
  const g = { G: { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 }, rollWith(f) { const was = source; source = f; return was; } };
  const sheet = { player: { interval: 4, strike: () => (source() < 0.5 ? 2 : 0) }, mob: { interval: 3, hp: 6, strike: () => 1 }, maxHp: 1000, maxSpirit: 5 };
  const mine = source, odds = fightOdds(g, sheet, { lives: 4000, seed: 7 });
  assert.equal(source, mine);
  // three hits at one in two: 6 attacks on average, 24 s; the mob attacks every 3 s until then
  assert.ok(Math.abs(odds.seconds - 24) < 0.6, 'seconds ' + odds.seconds);
  assert.ok(Math.abs(odds.taken - 24 / 3) < 0.6, 'taken ' + odds.taken);
  assert.deepEqual([odds.killed, odds.lives], [1, 4000]);
  // the attacks of a life on either side (what a combat potion's charges are spent by): 6 of the player's, and the mob's until then
  assert.ok(Math.abs(odds.attacks.player - 6) < 0.15 && Math.abs(odds.attacks.mob - odds.taken) < 1e-9, JSON.stringify(odds.attacks));
  // the same seed gives the same odds; an account with too little HP dies in some of the lives
  assert.deepEqual(fightOdds(g, sheet, { lives: 4000, seed: 7 }), odds);
  const weak = fightOdds(g, { ...sheet, maxHp: 6 }, { lives: 4000, seed: 7 });
  assert.ok(weak.killed > 0.1 && weak.killed < 0.9, 'killed ' + weak.killed);
});

test('fightOdds(): every strike is rolled on luck of its own, by its life, its side and its number: a player whose strike takes one roll more meets the same luck at every strike, and so does the mob', () => {
  let source = () => 0.99;
  const g = { G: { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 }, rollWith(f) { const was = source; source = f; return was; } };
  // the first roll of each strike, as each side meets it; `extra`: the player's strike rolls once more (as a special's extra strike does)
  const sheet = (log, extra) => ({ player: { interval: 4, strike: () => { const u = source(); log.player.push(u); if (extra) source(); return u < 0.5 ? 2 : 0; } },
    mob: { interval: 3, hp: 6, strike: () => { log.mob.push(source()); return 1; } }, maxHp: 1000, maxSpirit: 5 });
  const plain = { player: [], mob: [] }, twice = { player: [], mob: [] };
  const a = fightOdds(g, sheet(plain, false), { lives: 50, seed: 3 }), b = fightOdds(g, sheet(twice, true), { lives: 50, seed: 3 });
  assert.deepEqual(twice, plain);
  assert.deepEqual(b, a);
  assert.ok(new Set(plain.player).size > 0.9 * plain.player.length && new Set([...plain.player, ...plain.mob]).size > 0.9 * (plain.player.length + plain.mob.length)); // (each strike its own luck)
  // another seed, other luck
  const other = { player: [], mob: [] };
  fightOdds(g, sheet(other, false), { lives: 50, seed: 4 });
  assert.notDeepEqual(other.player.slice(0, 5), plain.player.slice(0, 5));
});

test('fightOdds() with food: the lives follow one another as on a slay task, HP is carried from one to the next and eaten back by auto-eat, and a death starts again at full HP', () => {
  let source = () => 0.99;
  const g = { G: { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 }, rollWith(f) { const was = source; source = f; return was; } };
  // a player who hits 5 every second, a mob of 20 HP that hits 3 every second: a life is 4 s and costs 12 HP of 40
  const sheet = { player: { interval: 1, strike: () => 5 }, mob: { interval: 1, hp: 20, strike: () => 3 }, maxHp: 40, maxSpirit: 0 };
  // without food every life starts at full HP: it never dies, and nothing is eaten
  const none = fightOdds(g, sheet, { lives: 100 });
  assert.deepEqual([none.killed, none.taken, none.seconds, none.eaten], [1, 12, 4, 0]);
  // food that keeps up (10 HP a bite, a bite every 2 s, eaten at 75% HP or less): never dies, and eats back what the mob takes
  const auto = { threshold: 0.75, maxWaste: 0.25 };
  const fed = fightOdds(g, sheet, { lives: 100, food: { ...auto, cooldown: 2, foods: [{ id: 'crab', heal: 10 }] } });
  assert.deepEqual([fed.killed, fed.taken, fed.seconds], [1, 12, 4]);
  assert.ok(fed.eaten > 11 && fed.eaten <= 12, 'eaten ' + fed.eaten);
  // the bites are counted by the food (`bites`: { id: a life's mean }): what they heal in all is the HP given back
  // and the HP that went to waste; nothing eaten, no bites
  assert.deepEqual(none.bites, {});
  // `short`: the HP the last life ended below full, spread over the lives: food still owed for what was lost (with
  // no death, all that was taken and not eaten back); none where every life starts full
  assert.equal(none.short, 0);
  assert.ok(Math.abs(fed.short - (fed.taken - fed.eaten)) < 1e-9, 'short ' + fed.short);
  assert.ok(fed.short >= 0 && fed.short <= 40 / 100, 'short ' + fed.short);
  assert.deepEqual(Object.keys(fed.bites), ['crab']);
  assert.ok(fed.bites.crab * 10 >= fed.eaten - 1e-9 && fed.bites.crab > 1.1 && fed.bites.crab <= 1.3, 'bites ' + fed.bites.crab);
  // food that does not keep up (4 HP every 5 s against 12 HP a life): HP sinks from life to life until it dies, about every fifth life
  const thin = fightOdds(g, sheet, { lives: 100, food: { ...auto, cooldown: 5, foods: [{ id: 'shrimp', heal: 4 }] } });
  assert.ok(thin.killed > 0.7 && thin.killed < 0.9, 'killed ' + thin.killed);
  assert.ok(thin.eaten > 2 && thin.eaten < 5, 'eaten ' + thin.eaten);
  // of two foods auto-eat takes the one the game's rule picks: the larger wastes too much until enough HP is lost
  const two = fightOdds(g, sheet, { lives: 100, food: { ...auto, cooldown: 2, foods: [{ id: 'shrimp', heal: 4 }, { id: 'whale', heal: 30 }] } });
  assert.equal(two.killed, 1);
  assert.ok(two.short >= 0 && Math.abs(two.short - (two.taken - two.eaten)) < 1e-9, 'short ' + two.short);
  assert.ok(two.bites.shrimp > 0 && two.bites.whale > 0 && two.bites.shrimp * 4 + two.bites.whale * 30 >= two.eaten - 1e-9, JSON.stringify(two.bites));
  // a mob that kills from full HP in one life is not beaten by any food
  const hard = fightOdds(g, { ...sheet, maxHp: 9 }, { lives: 50, food: { ...auto, cooldown: 5, foods: [{ id: 'shrimp', heal: 4 }] } });
  assert.equal(hard.killed, 0);
});

test('fightOdds() with tasks: the lives are the kills of slay tasks, each entered at full HP; what a task ends below full is told as `rest` and is not owed in food; the hardest blow of the mob is told', () => {
  let source = () => 0.99;
  const g = { G: { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 }, rollWith(f) { const was = source; source = f; return was; } };
  // (the fight of the test above: a life is 4 s and costs 12 HP of 40) fed late: a bite of 10 HP at 10 HP or less
  const sheet = { player: { interval: 1, strike: () => 5 }, mob: { interval: 1, hp: 20, strike: () => 3 }, maxHp: 40, maxSpirit: 0 };
  const food = { threshold: 0.25, maxWaste: 0.25, cooldown: 2, foods: [{ id: 'crab', heal: 10 }] };
  // one task of two kills: 24 HP lost and none eaten back, 16 HP left is above the setting: all of it is had back after the task
  const two = fightOdds(g, sheet, { tasks: [2], food });
  assert.deepEqual([two.lives, two.killed, two.taken, two.eaten, two.bites, two.rest, two.short, two.worst], [2, 1, 12, 0, {}, 12, 0, 3]);
  // tasks of 2, 3 and 5 kills: each starts at full HP whatever the one before left, and ends below full by what it
  // lost and did not eat back: nothing else is owed
  const t = fightOdds(g, sheet, { tasks: [2, 3, 5], food });
  assert.deepEqual([t.lives, t.killed, t.taken, t.short, t.worst], [10, 1, 12, 0, 3]);
  assert.ok(t.bites.crab > 0 && Math.abs(t.taken - (t.eaten + t.rest)) < 1e-9, JSON.stringify([t.eaten, t.rest]));
  // (a task ends no lower than the setting less a blow, and no higher than full less its last life)
  assert.ok(t.rest * 10 <= 3 * (40 - 10 + 3) && t.rest * 10 >= 24 + 2 * 12, 'rest ' + t.rest);
  // the same kills as one run of lives, HP carried all the way, eat more: all but the HP the last life ended short by
  const run = fightOdds(g, sheet, { lives: 10, food });
  assert.ok(run.eaten > t.eaten && run.rest === undefined && Math.abs(run.taken - (run.eaten + run.short)) < 1e-9, JSON.stringify([run.eaten, run.short]));
  // tasks are told with food: without it every life starts at full HP anyway
  assert.throws(() => fightOdds(g, sheet, { tasks: [2] }), /tasks are told with food/);
});

test('Dual Wield as its text says (an extra strike): a hit has its chance to strike again for its share of a strike\'s damage; the extra strike rolls to hit and can strike again as often as its chain says', () => {
  const twin = { special: { id: 'dual_wield', trigger: 'onHit', requiresStyle: ['crush'], requiresWeapon: 'club', effect: 'extra_strike', params: { chance: 0.7, dmgMult: 0.5, chain: 1 } } };
  const fight = (blows, rolls, worn = { mainhand: 'club', special: 'twin' }) => {
    const asked = [], left = [...blows], us = [...rolls];
    const modules = { rollNow: () => us.shift(),
      CombatMath: { computeAttack: a => ({ attackInterval: a.weaponSpeed }), resolveAttack: () => left.shift() },
      SpecialEffects: { attackerPassives: () => ({}), defenderPassives: () => ({}),
        getTriggered: (slots, items, ctx) => { asked.push(ctx); return Object.values(slots).filter(id => items[id] && items[id].special && items[id].special.trigger === ctx.trigger && ctx.weaponId.includes(items[id].special.requiresWeapon)).map(id => ({ itemId: id, special: items[id].special })); } } };
    const sheet = fightSheet(copy({ equipmentLoadouts: { melee_1: worn }, itemsData: { twin } }), rules, modules, slime, { loadout: 'melee_1' });
    return { damage: sheet.player.strike(true), blows: blows.length - left.length, rolls: rolls.length - us.length, asked };
  };
  const hit = finalDamage => ({ outcome: 'hit', finalDamage }), miss = { outcome: 'miss', finalDamage: 0 };
  // a hit of 10, the 70% comes up: a second strike of 8 pays half, 4; it hit, and its own 70% comes up: a third of 7
  // pays 3 (rounded down); the chain of one is used up, so no roll is asked after it
  const all = fight([hit(10), hit(8), hit(7), hit(99)], [0.69, 0.1, 0.1]);
  assert.deepEqual([all.damage, all.blows, all.rolls], [17, 3, 2]);
  assert.deepEqual(all.asked.find(x => x.trigger === 'onHit'), { trigger: 'onHit', weaponStyle: 'crush', weaponId: 'club' });
  // the chance does not come up: the hit alone
  assert.deepEqual(Object.values(fight([hit(10), hit(8)], [0.7])).slice(0, 3), [10, 1, 1]);
  // a miss strikes no second time, and an extra strike that misses ends the chain
  assert.deepEqual(Object.values(fight([miss, hit(8)], [0.1])).slice(0, 3), [0, 1, 0]);
  assert.deepEqual(Object.values(fight([hit(10), miss, hit(8)], [0.1, 0.1])).slice(0, 3), [10, 2, 1]);
  // without the weapon it asks for, nothing of it
  assert.deepEqual(Object.values(fight([hit(10), hit(8)], [0.1], { mainhand: 'fist', special: 'twin' })).slice(0, 3), [10, 1, 0]);
});

test('real game: a Chaos Dual Wield on a dagger deals what its text says of a strike more: 70% of the hits strike again, and 70% of those that hit once more', { skip: logMissing() || false }, () => {
  const g = game(), data = logData();
  // the item adds to the worn stats too (+10 strength), so both sides wear it: one as published, one with its special taken off
  const dealt = (weapon, special) => {
    const sim = gameSim(g, data, { seed: 1 });
    for (const k of ['strike', 'heft']) sim.account.addXp(k, data.xpTable[60] - sim.account.skills[k].xp);
    for (const id of [weapon, 'dual_wield_c']) { sim.items.set(id, 1); sim.equip(sim.loadout, id); }
    if (!special) sim.d.itemsData = { ...sim.d.itemsData, dual_wield_c: { ...sim.d.itemsData.dual_wield_c, special: undefined } };
    const sheet = fightSheet(sim.d, g.G, g.modules, data.mobTypes.feeble_acid_slime, { loadout: sim.loadout });
    let a = 7; const own = () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
    const was = g.rollWith(own); let total = 0, hits = 0; const n = 40000;
    try { for (let i = 0; i < n; i++) { const x = sheet.player.strike(true); total += x; if (x > 0) hits++; } } finally { g.rollWith(was); }
    return { mean: total / n, hit: hits / n };
  };
  const plain = dealt('copper_dagger', false), twin = dealt('copper_dagger', true);
  const want = 1 + 0.7 * plain.hit + 0.49 * plain.hit * plain.hit;
  assert.ok(plain.hit > 0.3 && Math.abs(twin.mean / plain.mean - want) < 0.03 * want, twin.mean / plain.mean + ' against ' + want);
  // on a mace it does nothing: it asks for a dagger
  assert.equal(dealt('copper_mace', true).mean, dealt('copper_mace', false).mean);
});

test('real game: the mace, crossbow and wand specials are found by the game for their weapons and do what their texts say on a real mob', { skip: logMissing() || false }, () => {
  const g = game(), data = logData(), mob = data.mobTypes.dire_skeleton; // Spirit 42
  // an account of level 60 in a style's two skills, wearing a weapon, its ammo and a special; 'plain' as the last of
  // them: the special item's own stats are worn, its special is taken off (what the special itself adds is the difference)
  const wear = (loadout, skills, ...worn) => {
    const sim = gameSim(g, data, { seed: 1 }), off = worn.at(-1) === 'plain' && worn.pop();
    for (const k of skills) sim.account.addXp(k, data.xpTable[60] - sim.account.skills[k].xp);
    sim.loadout = loadout;
    for (const id of worn) { sim.items.set(id, 100000); sim.equip(loadout, id); }
    if (off) sim.d.itemsData = { ...sim.d.itemsData, [worn.at(-1)]: { ...sim.d.itemsData[worn.at(-1)], special: undefined } };
    return fightSheet(sim.d, g.G, g.modules, mob, { loadout, held: id => sim.items.get(id) || 0 });
  };
  const rolled = (sheet, n, each) => { let a = 7; const own = () => { a = (a * 1103515245 + 12345) % 2147483648; return a / 2147483648; };
    const was = g.rollWith(own); try { for (let i = 0; i < n; i++) each(sheet, i); } finally { g.rollWith(was); } };
  // Vengeance and Sunder ask for a mace
  assert.deepEqual(wear('melee_1', ['strike', 'heft'], 'copper_mace', 'vengeance_c').venge, { seconds: 180, healPct: 0.2 });
  assert.equal(wear('melee_1', ['strike', 'heft'], 'copper_dagger', 'vengeance_c').venge, null);
  const mace = wear('melee_1', ['strike', 'heft'], 'copper_mace', 'sunder_c');
  assert.equal(mace.aim, 'lowest_crush_def');
  let marked = 0, hitsWhole = 0, hitsLess = 0;
  rolled(mace, 20000, sheet => {
    const whole = { hp: 1e6, maxHp: 1e6, others: 0, foe: {} }, less = { hp: 1e6, maxHp: 1e6, others: 0, foe: { sundered: 0.35 } };
    if (sheet.player.strike(true, whole) > 0) hitsWhole++;
    if (whole.sunder === 0.35) marked++;
    if (sheet.player.strike(true, less) > 0) hitsLess++;
  });
  assert.ok(marked > 0 && hitsLess > hitsWhole * 1.05, marked + ' marked, ' + hitsLess + ' against ' + hitsWhole);
  // a crossbow: Steady Aim on one target deals well over a plain bolt once its stacks are up, Pinning Bolt delays by a quarter or a half
  const steady = wear('range_1', ['sight', 'draw'], 'leather_crossbow', 'leather_arrow', 'steady_aim_c'), bare = wear('range_1', ['sight', 'draw'], 'leather_crossbow', 'leather_arrow', 'steady_aim_c', 'plain');
  assert.equal(steady.aim, 'lowest_stab_def');
  const sum = { steady: 0, bare: 0 }, one = { memo: {}, foe: {} };
  rolled(steady, 20000, sheet => { sum.steady += sheet.player.strike(true, { hp: 1e6, maxHp: 1e6, ...one }); });
  rolled(bare, 20000, sheet => { sum.bare += sheet.player.strike(true, { hp: 1e6, maxHp: 1e6, ...one }); });
  assert.ok(sum.bare > 0 && sum.steady > 2 * sum.bare && sum.steady < 3.4 * sum.bare, sum.steady / sum.bare + ' times a plain bolt');
  const delays = new Set();
  rolled(wear('range_1', ['sight', 'draw'], 'leather_crossbow', 'leather_arrow', 'pinning_bolt_c'), 5000, sheet => { const t = { hp: 1e6, maxHp: 1e6 }; if (sheet.player.strike(true, t) > 0) delays.add(t.delay); });
  assert.deepEqual([...delays].sort(), [0.25, 0.5]);
  // a wand: Arc arcs on four hits in five where another enemy stands, Soul Siphon drains 55% of the skeleton's 42 Spirit with its first hit
  let hits = 0, arced = 0, twice = 0;
  rolled(wear('magic_1', ['focus', 'surge'], 'dim_wand', 'dim_missile', 'arc_c'), 20000, sheet => { const t = { hp: 1e6, maxHp: 1e6, others: 2 }; if (sheet.player.strike(true, t) > 0) { hits++; if (t.arcs) { arced++; if (t.arcs.length === 2) twice++; } } });
  assert.ok(hits > 1000 && Math.abs(arced / hits - 0.8) < 0.03 && Math.abs(twice / arced - 0.8) < 0.03, arced / hits + ', ' + twice / arced);
  const siphon = wear('magic_1', ['focus', 'surge'], 'dim_wand', 'dim_missile', 'soul_siphon_c'), plain = wear('magic_1', ['focus', 'surge'], 'dim_wand', 'dim_missile', 'soul_siphon_c', 'plain');
  const first = { with: 0, without: 0, hits: 0 }, left = new Set();
  rolled(siphon, 5000, sheet => { const foe = {}, x = sheet.player.strike(true, { hp: 1e6, maxHp: 1e6, foe }); if (x > 0) { first.with += x; first.hits++; left.add(foe.spirit); } });
  rolled(plain, 5000, sheet => { first.without += sheet.player.strike(true, { hp: 1e6, maxHp: 1e6, foe: {} }); });
  // 23 of 42 drained (rounded down), 34 more damage (1.5 times, rounded down) on every first hit
  assert.deepEqual([...left], [19]);
  assert.ok(Math.abs((first.with - first.without) / first.hits - 34) < 0.01, (first.with - first.without) / first.hits + ' more a hit');
});

// A sheet of the hand-made account wearing `special`; the game's resolveAttack answers from `blows` and what it was
// asked is kept (a: the attacker, def: the defender), the special's own rolls come from `rolls`.
const wearing = (special, blows, rolls = [], more = {}, mob = slime) => {
  const left = [...blows], us = [...rolls], asked = [];
  const modules = { rollNow: () => us.shift(),
    CombatMath: { computeAttack: a => ({ attackInterval: a.weaponSpeed }), resolveAttack: (a, def) => { asked.push({ a, def }); return left.shift(); } },
    SpecialEffects: { ...more, attackerPassives: () => ({}), defenderPassives: () => ({}),
      getTriggered: (slots, items, ctx) => Object.values(slots).filter(id => items[id] && items[id].special && items[id].special.trigger === ctx.trigger).map(id => ({ itemId: id, special: items[id].special })) } };
  const sheet = fightSheet(copy({ equipmentLoadouts: { melee_1: { mainhand: 'club', special: 'worn' } }, itemsData: { worn: { special } } }), rules, modules, mob, { loadout: 'melee_1' });
  return { sheet, asked, blows: () => blows.length - left.length, rolls: () => rolls.length - us.length };
};
const hit = (finalDamage, more = {}) => ({ outcome: 'hit', finalDamage, maxHit: 20, ...more }), miss = { outcome: 'miss', finalDamage: 0, maxHit: 20 };

test('Sure Strike as its text says: every third attack is one the game is told cannot miss', () => {
  const { sheet, asked } = wearing({ trigger: 'onAttack', effect: 'force_hit', params: { every: 3 } }, Array(6).fill(hit(5)));
  for (let i = 0; i < 6; i++) sheet.player.strike(true);
  assert.deepEqual(asked.map(x => !!x.a._forceHit), [false, false, true, false, false, true]);
});

test('Bloodscent as its text says: crits gain crit damage by the share of HP the target has lost and crit chance by half of it', () => {
  const { sheet, asked } = wearing({ trigger: 'onAttack', effect: 'missing_hp_crit', params: { critDmgPerMissing: 1, critChancePerMissing: 0.5 } }, [hit(5), hit(5), hit(5)]);
  sheet.player.strike(true, { hp: 12, maxHp: 20 }); // 40% lost
  sheet.player.strike(true, { hp: 20, maxHp: 20 });
  sheet.player.strike(true);
  const crit = x => [x.a.crit.chanceBonus, x.a.crit.damageMultBonus].map(v => Math.round(v * 1e6) / 1e6);
  assert.deepEqual(asked.map(crit), [[0.03 + 0.2, 0.04 + 0.4], [0.03, 0.04], [0.03, 0.04]]);
});

test('Ambush as its text says: the first hit to damage an enemy at full HP deals a share of its max HP more and heals the same share of the player\'s', () => {
  const { sheet } = wearing({ trigger: 'onHit', effect: 'full_hp_strike', params: { dmgPct: 0.2, healPct: 0.2 } }, [hit(5), hit(5), miss, hit(0)]);
  const full = { hp: 23, maxHp: 23 }, hurt = { hp: 22, maxHp: 23 }, missed = { hp: 23, maxHp: 23 }, nothing = { hp: 23, maxHp: 23 };
  // 20% of 23 is 4 (rounded down); the player's max HP is 40, so 8 back
  assert.deepEqual([sheet.player.strike(true, full), full.heal], [9, 8]);
  assert.deepEqual([sheet.player.strike(true, hurt), hurt.heal], [5, undefined]);
  assert.deepEqual([sheet.player.strike(true, missed), missed.heal], [0, undefined]);
  assert.deepEqual([sheet.player.strike(true, nothing), nothing.heal], [0, undefined]); // a hit that deals nothing is no hit to damage
});

test('Execute as its text says: a hit that leaves the enemy under the share of its HP finishes it', () => {
  const { sheet } = wearing({ trigger: 'onHit', effect: 'execute', params: { hpThreshold: 0.2 } }, [hit(11), hit(10), miss]);
  assert.equal(sheet.player.strike(true, { hp: 30, maxHp: 100 }), 30); // 19 left is under 20: all 30 go
  assert.equal(sheet.player.strike(true, { hp: 30, maxHp: 100 }), 10); // 20 left is not under 20
  assert.equal(sheet.player.strike(true, { hp: 10, maxHp: 100 }), 0); // a miss finishes nothing
});

test('Piercing Shot as its text says: each hit deals a share of the target\'s max HP more, up to its multiple of the max hit', () => {
  const { sheet } = wearing({ trigger: 'onHit', effect: 'pct_hp_damage', params: { dmgPct: 0.07, capMaxHit: 2 } }, [hit(5), hit(5), miss]);
  assert.equal(sheet.player.strike(true, { hp: 90, maxHp: 100 }), 12); // 7% of 100
  assert.equal(sheet.player.strike(true, { hp: 900, maxHp: 1000 }), 45); // 70 is over twice the max hit of 20: 40
  assert.equal(sheet.player.strike(true, { hp: 90, maxHp: 100 }), 0);
});

test('Double Shot strikes again like Dual Wield, and Cleave or Nova on its chance deals its share of the damage to every enemy, the target too', () => {
  const twice = wearing({ trigger: 'onHit', effect: 'double_shot', params: { chance: 0.8, dmgMult: 1, chain: 1 } }, [hit(5), hit(4), hit(3), hit(9)], [0.1, 0.1, 0.1]);
  assert.deepEqual([twice.sheet.player.strike(true, { hp: 50, maxHp: 50 }), twice.blows(), twice.rolls()], [12, 3, 2]);
  const cleave = wearing({ trigger: 'onHit', effect: 'cleave', params: { chance: 0.7, splash: 0.4, primaryToo: true } }, [hit(11), hit(11), miss], [0.69, 0.7]);
  const a = { hp: 50, maxHp: 50 }, b = { hp: 50, maxHp: 50 }, c = { hp: 50, maxHp: 50 };
  assert.deepEqual([cleave.sheet.player.strike(true, a), a.splash], [15, 4]); // 40% of 11 is 4: the target takes it too, the others take `splash`
  assert.deepEqual([cleave.sheet.player.strike(true, b), b.splash], [11, undefined]);
  assert.deepEqual([cleave.sheet.player.strike(true, c), c.splash, cleave.rolls()], [0, undefined, 2]);
});

test('Momentum as its text says: after a hit or a miss the next attack comes sooner by its share, and mobLife() waits that much less', () => {
  const { sheet } = wearing({ trigger: 'onAttack', effect: 'momentum', params: { hitReduction: 0.5, missReduction: 0.25 } }, [hit(5), miss]);
  const a = {}, b = {};
  sheet.player.strike(true, a); sheet.player.strike(true, b);
  assert.deepEqual([a.next, b.next], [0.5, 0.75]);
  // a player who attacks every 4 s, each attack halving the wait to the next: attacks at 4, 6, 8 against a mob of 6 HP
  const g = { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 };
  const life = mobLife({ G: g, player: { interval: 4, strike: (spirit, target) => { target.next = 0.5; return 2; } }, mob: { interval: 100, hp: 6, strike: () => 0 }, state: { hp: 10, spirit: 5 } });
  assert.deepEqual([life.seconds, life.attacks.player, life.killed], [8, 3, true]);
});

test('Bulwark as its text says: what a mob deals is cut by its share after the normal reduction (the game\'s own postReduction)', () => {
  const { sheet, asked } = wearing({ trigger: 'onDefend', effect: 'damage_reduction', params: { reduction: 0.25 } }, [hit(5)]);
  sheet.mob.strike(true);
  assert.equal(asked[0].def.postReduction, 0.25);
});

test('Taunt as its text says: a crit strikes every other enemy for its share and draws their next attacks, which meet half again the dodge and defence', () => {
  const { sheet, asked } = wearing({ trigger: 'onCrit', effect: 'taunt', params: { aoe: 0.25, dodgeDefend: 0.5 } }, [hit(9), hit(9, { outcome: 'crit', crit: true }), hit(3), hit(3)]);
  const a = { hp: 50, maxHp: 50 }, b = { hp: 50, maxHp: 50 };
  assert.deepEqual([sheet.player.strike(true, a), a.taunt, a.splash], [9, undefined, undefined]);
  assert.deepEqual([sheet.player.strike(true, b), b.taunt, b.splash], [9, true, 2]);
  sheet.mob.strike(true); sheet.mob.strike(true, { taunted: true });
  const def = x => [x.def.dodge.level, x.def.dodge.equipBonus, x.def.defend.level];
  assert.deepEqual(def(asked[3]), def(asked[2]).map(v => Math.floor(v * 1.5)));
  assert.ok(asked[2].def.dodge.level > 1);
});

test('Sunder as its text says: a crit\'s damage is split evenly over every enemy standing and each loses its share of dodge and defence, once', () => {
  const { sheet, asked } = wearing({ trigger: 'onCrit', effect: 'sunder', params: { defReduction: 0.2 } }, [hit(9, { crit: true }), hit(9), hit(10, { crit: true }), hit(4), miss]);
  const a = { hp: 50, maxHp: 50, others: 2, foe: {} }, b = { hp: 50, maxHp: 50, others: 2, foe: {} }, alone = { hp: 50, maxHp: 50, foe: {} };
  // a crit of 9 with two others standing: 3 each; every enemy is to be marked
  assert.deepEqual([sheet.player.strike(true, a), a.splash, a.sunder], [3, 3, 0.2]);
  assert.deepEqual([sheet.player.strike(true, b), b.splash, b.sunder], [9, undefined, undefined]);
  assert.deepEqual([sheet.player.strike(true, alone), alone.splash, alone.sunder], [10, undefined, 0.2]);
  // an enemy that carries the mark defends with a fifth less dodge, defence and gear, rounded up as a mob's stats are
  sheet.player.strike(true, { hp: 50, maxHp: 50, foe: { sundered: 0.2 } });
  const def = x => [x.def.dodge.level, x.def.dodge.equipBonus, x.def.defend.level];
  assert.deepEqual([def(asked[0]), def(asked[3])], [[5, 2, 6], [4, 2, 5]]);
  const missed = { hp: 50, maxHp: 50, foe: {} };
  assert.deepEqual([sheet.player.strike(true, missed), missed.sunder], [0, undefined]);
});

test('Pinning Bolt as its text says: a bolt that hits delays the target\'s next attack by its share of the mob\'s interval, a crit by more; mobLife() makes the mob wait', () => {
  const { sheet } = wearing({ trigger: 'onHit', effect: 'pin', params: { delayHit: 0.25, delayCrit: 0.5 } }, [hit(5), hit(5, { crit: true }), miss]);
  const a = {}, b = {}, c = {};
  sheet.player.strike(true, a); sheet.player.strike(true, b); sheet.player.strike(true, c);
  assert.deepEqual([a.delay, b.delay, c.delay], [0.25, 0.5, undefined]);
  // the player attacks at 3, 6, 9, 12, each delaying a mob that attacks every 4 s by half an interval: its one attack comes at 6 (the next is
  // pushed from 10 to 14) instead of at 4, 8, 12
  const g = { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 };
  const life = mobLife({ G: g, player: { interval: 3, strike: (spirit, target) => { target.delay = 0.5; return 2; } }, mob: { interval: 4, hp: 8, strike: () => 1 }, state: { hp: 10, spirit: 5 } });
  assert.deepEqual([life.seconds, life.attacks.mob, life.taken, life.killed], [12, 1, 1, true]);
});

test('Steady Aim as its text says: each hit in a row on one target adds its share of damage to the next, up to its stacks; a miss ends the row, another target takes the stacks or leaves half', () => {
  const steady = more => wearing({ trigger: 'onAttack', effect: 'steady_aim', params: { dmgPerStack: 0.5, maxStacks: 3, persistHalf: false, ...more } }, [hit(10), hit(10), hit(10), hit(10), hit(10), miss, hit(10), hit(10), hit(10), hit(10)]);
  const one = { memo: {} }, x = {}, y = {};
  const on = (sheet, foe) => sheet.player.strike(true, { hp: 90, maxHp: 90, memo: one.memo, foe });
  const plain = steady({}).sheet;
  // 10, then +50% a stack up to three; a miss ends the row; a hit after it starts again
  assert.deepEqual([on(plain, x), on(plain, x), on(plain, x), on(plain, x), on(plain, x), on(plain, x), on(plain, x), on(plain, x)], [10, 15, 20, 25, 25, 0, 10, 15]);
  // another target: the stacks are gone
  assert.deepEqual([on(plain, y), on(plain, y)], [10, 15]);
  // where half are kept (rounded down): three stacks on one target leave one on the next
  one.memo = {};
  const half = steady({ persistHalf: true }).sheet;
  assert.deepEqual([on(half, x), on(half, x), on(half, x), on(half, y), on(half, y)], [10, 15, 20, 15, 20]);
});

test('Arc as its text says: a cast that hits has its chance to arc to another enemy for its share of the damage, and the arc to arc again as often as its chain says', () => {
  const arc = wearing({ trigger: 'onHit', effect: 'arc', params: { chance: 0.8, dmgMult: 1.1, chain: 1 } }, [hit(10), hit(10), hit(10), miss, hit(10)], [0.79, 0.1, 0.79, 0.8, 0.8]);
  const a = { others: 4 }, b = { others: 4 }, c = { others: 4 }, d = { others: 4 }, alone = { others: 0 };
  assert.deepEqual([arc.sheet.player.strike(true, a), a.arcs, arc.rolls()], [10, [11, 11], 2]); // both come up; the chain of one is used up
  assert.deepEqual([arc.sheet.player.strike(true, b), b.arcs, arc.rolls()], [10, [11], 4]); // the second does not
  assert.deepEqual([arc.sheet.player.strike(true, c), c.arcs, arc.rolls()], [10, undefined, 5]);
  assert.deepEqual([arc.sheet.player.strike(true, d), d.arcs, arc.rolls()], [0, undefined, 5]); // a miss arcs nowhere
  assert.deepEqual([arc.sheet.player.strike(true, alone), alone.arcs, arc.rolls()], [10, undefined, 5]); // no other enemy: nothing is rolled
});

test('Soul Siphon as its text says: each hit drains its share of the spirit the target has left and deals its multiple of the spirit drained more', () => {
  const { sheet } = wearing({ trigger: 'onHit', effect: 'soul_siphon', params: { spiritPct: 0.5, dmgMult: 1.5 } }, [hit(10)]);
  // a mob with Spirit 9 (the hand-made mob below): 4 drained (half of 9, rounded down) deal 6 more; then 2 of the 5 left deal 3
  const ghost = { ...slime, spirit: 9 }, foe = {};
  const s = wearing({ trigger: 'onHit', effect: 'soul_siphon', params: { spiritPct: 0.5, dmgMult: 1.5 } }, [hit(10), hit(10), miss, hit(10), hit(10)], [], {}, ghost).sheet;
  const on = bag => s.player.strike(true, { hp: 90, maxHp: 90, foe: bag });
  assert.deepEqual([on(foe), foe.spirit, on(foe), foe.spirit, on(foe), foe.spirit, on(foe), foe.spirit], [16, 5, 13, 3, 0, 3, 11, 2]);
  // another mob has its own spirit
  assert.equal(on({}), 16);
  // the slime's Spirit of 1 leaves nothing to drain
  assert.equal(sheet.player.strike(true, { hp: 9, maxHp: 9, foe: {} }), 10);
});

test('Vengeance as its text says: a sheet tells it, and mobLife() lets a blow that would kill be survived at 1 HP and its heal, the blow dealt back, once a cooldown', () => {
  const { sheet } = wearing({ trigger: 'onLethal', effect: 'vengeance', params: { cooldownMs: 180000, healPct: 0.2 } }, []);
  assert.deepEqual(sheet.venge, { seconds: 180, healPct: 0.2 });
  assert.equal(wearing({ trigger: 'onAttack', effect: 'momentum', params: {} }, []).sheet.venge, null);
  const g = { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 };
  const fight = (venge, more = {}) => { const state = { hp: 10, spirit: 5, ...more }; return [mobLife({ G: g, clock: 100, player: { interval: 100, maxHp: 30, venge, strike: () => 0 }, mob: { interval: 2, hp: 50, strike: () => 8 }, state }), state]; };
  // 8 a blow from 10 HP: out at 4 s. With Vengeance the second blow is survived at 1 + 20% of 30 = 7 HP and the mob
  // takes its 8 (the player lost the 1 HP it had over 1); the third comes inside the cooldown and kills
  const [bare] = fight(null), [saved, state] = fight({ seconds: 10, healPct: 0.2 });
  assert.deepEqual([bare.seconds, bare.died], [4, true]);
  assert.deepEqual([saved.seconds, saved.died, saved.hits, saved.taken, state.vengeReady], [6, true, [8], 17, 114]);
  // one that is not ready yet on the fight's clock does nothing
  assert.deepEqual(fight({ seconds: 10, healPct: 0.2 }, { vengeReady: 105 })[0].seconds, 4);
  // the blow dealt back can be the mob's end
  const state2 = { hp: 3, spirit: 5 };
  const end = mobLife({ G: g, player: { interval: 100, maxHp: 30, venge: { seconds: 10, healPct: 0 }, strike: () => 0 }, mob: { interval: 2, hp: 8, strike: () => 8 }, state: state2 });
  assert.deepEqual([end.killed, end.died, state2.hp], [true, false, 1]);
});

test('a sheet tells the resurrect worn and the target its special always strikes; Sure Strike counts each member\'s own attacks', () => {
  const special = { trigger: 'onAttack', effect: 'force_hit', params: { every: 2, targeting: 'lowest_hp' } };
  const { sheet, asked } = wearing(special, Array(6).fill(hit(5)), [], { getPassive: (worn, items, effect) => (effect === 'resurrect' ? { itemId: 'belt', params: { hpPct: 0.5, allyHealPct: 0.25 } } : null) });
  assert.deepEqual(sheet.rise, { hpPct: 0.5, allyHealPct: 0.25 });
  assert.equal(sheet.aim, 'lowest_hp');
  const one = { memo: {} }, two = { memo: {} };
  sheet.player.strike(true, one); sheet.player.strike(true, two); sheet.player.strike(true, one); sheet.player.strike(true, two);
  assert.deepEqual(asked.map(x => !!x.a._forceHit), [false, false, true, true]);
  const plain = wearing({ trigger: 'onAttack', effect: 'momentum', params: {} }, []).sheet;
  assert.deepEqual([plain.rise, plain.aim], [null, null]);
});

test('mobLife(): a player with a resurrect survives one killing blow of the fight at its share of max HP', () => {
  const g = { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 };
  const fight = rise => { const state = { hp: 10, spirit: 5 }; return [mobLife({ G: g, player: { interval: 100, maxHp: 30, rise, strike: () => 0 }, mob: { interval: 2, hp: 50, strike: () => 8 }, state }), state]; };
  // 8 a blow from 10 HP: out at 4 s; with the resurrect it stands at 15 after the second blow and is out at 8 s
  const [bare] = fight(null), [risen, state] = fight({ hpPct: 0.5, allyHealPct: 0.25 });
  assert.deepEqual([bare.seconds, bare.killed], [4, false]);
  assert.deepEqual([risen.seconds, risen.killed, risen.risen, state.hp], [8, false, true, 0]);
});

test('mobLife() tells a strike the mob\'s HP and takes what the strike gives back: HP healed, up to the player\'s max HP', () => {
  const g = { SPIRIT_DRAIN_PER_HIT_TAKEN: 0, SPIRIT_DRAIN_PER_ATTACK: 0 }, seen = [];
  const player = { interval: 2, maxHp: 12, strike: (spirit, target) => { seen.push([target.hp, target.maxHp]); if (target.hp === target.maxHp) target.heal = 5; return 4; } };
  const state = { hp: 9, spirit: 5 };
  const life = mobLife({ G: g, player, mob: { interval: 100, hp: 10, strike: () => 0 }, state });
  assert.deepEqual(seen, [[10, 10], [6, 10], [2, 10]]);
  assert.deepEqual([state.hp, life.killed], [12, true]); // 9 + 5 is over the 12 it can hold
});
