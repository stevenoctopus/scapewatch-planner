// Slay in the simulator (src/solver/sim/play.js kill and runTask, src/solver/sim/slay.js): kills, what they pay,
// respawns, corruption, death, and a slay task run to its end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { xpBonus } from '../src/solver/sim/xp.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const G = {
  XP_HARD_CAP: 1e9, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 25, REROLL_CREDIT_PER_TASK_COMPLETE: 1,
  GOD_RESOURCE_CONVERSION: {}, CHAOS_RESOURCE_CONVERSION: {}, REROLL_COST: 5, SLAY_REROLL_COST: 10, DEATH_GOLD_PER_TOTAL_LEVEL: 10,
  maxLevelFor: () => 5, collectionUnlockLuckXp: () => 0, activityFailXP: xp => Math.floor(xp * 0.1),
  SPIRIT_DRAIN_PER_ATTACK: 2, SPIRIT_DRAIN_PER_HIT_TAKEN: 1, PASSIVE_HP_REGEN: 1, PASSIVE_SPIRIT_REGEN: 1,
  COMBAT_XP_CHOSEN_MULTIPLIER: 0.5, COMBAT_XP_LIFE_MULTIPLIER: 0.2, COMBAT_XP_SECONDARY_MULTIPLIER: 0.2, LIFE_HP_MULT: 2,
  COMBAT_BASE_RESPAWN_TIME: 8, COMBAT_OFF_SLAY_RESPAWN_MULT: 2, RESPAWN_REDUCTION_TIERS: [{ almsLevel: 2, reduction: 1 }, { almsLevel: 4, reduction: 1 }],
  SLAY_CORRUPTION_CHANCE: 0.01, CORRUPTORS_IDOL_CHANCE_PER: 0.01, CHAOS_CORRUPTION_MULT: 2,
  SPIRIT_CONDUIT_ALMS_REQUIREMENTS: { spirit_conduit_1: 3 }, SPIRIT_CONDUIT_BONUSES: [0.1], SPIRIT_CONDUIT_MIN_BONUSES: [3],
  spiritRegenOnKill: (max, pct, min) => Math.max(3 + (min || 0), Math.floor(max * (0.1 + (pct || 0)))),
  COMBAT_TOOL_SKILLS: ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend'],
  COMBAT_STYLE_MAP: { crush: { accSkill: 'strike', strSkill: 'heft', accBonus: 'crushAttack', defBonus: 'crushDefense', strBonus: 'meleeStrength', potionStyle: 'melee' },
    range: { accSkill: 'sight', strSkill: 'draw', accBonus: 'rangeAttack', defBonus: 'rangeDefense', strBonus: 'rangeStrength', ammoType: 'arrow' } },
  FOOD_AUTO_EAT_HP_THRESHOLD: 0.75, FOOD_AUTO_EAT_MAX_WASTE_FRACTION: 0.25, FOOD_SAVER_ALMS_TIERS: [{ almsLevel: 2, bonus: 0.02 }], SWEET_SAVER_ITEMS: ['sweet_1'],
  ARROW_SAVER_ALMS_TIERS: [{ almsLevel: 2, bonus: 0.05 }], MISSILE_SAVER_ALMS_TIERS: [{ almsLevel: 3, bonus: 0.05 }], FEATHER_SAVER_ITEMS: ['feather_1'], SHARD_SAVER_ITEMS: ['shard_1'],
  COMBAT_POTION_BOOSTS: { skirmish_t0: { tier: 0, style: 'melee', acc: 2, str: 2 }, shell_t0: { tier: 0, style: 'defensive', dodge: 2, defend: 2 } }, combatPotionAttacks: () => 2,
  SPIRIT_POTION_LOOKUP: { calm: { tier: 2, restoreMultiplier: 0.1, restoreFlat: 5 } }, SPIRIT_POTION_CHARGES: { calm: 10 }, SPIRIT_POTION_AUTO_THRESHOLD: 0.1,
  spiritPotionRestore: (mult, max, flat) => Math.max(flat || 1, Math.floor(max * mult)), MOVEMENT_POTION_LOOKUP: {}, DISCOVERY_POTION_LOOKUP: {},
  EQUIPMENT_SWAP_COOLDOWN_MULTIPLIER: 3, EQUIPMENT_SLOTS: ['head', 'ammo', 'mainhand', 'offhand'], LOADOUT_DEFS: { melee_1: { family: 'melee' }, range_1: { family: 'range' } }, canEquipOnLoadout: () => true,
  resolveCombatStyle: style => style, critChance: () => 0.05, critDamageMult: () => 120, mobCritChance: () => 0.05, mobCritDamageMult: () => 120,
};
const SKILLS = ['fish', 'life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'dodge', 'defend', 'vigor', 'slay', 'alms', 'luck'];
const client = (over = {}) => ({
  skills: null, unlocks: {}, collections: {}, collectionsCount: 0, itemsData: { shrimp: { healHP: 6 }, crab: { healHP: 18 }, helmet: { slot: 'head' }, arrow: { slot: 'ammo', ammoType: 'arrow', stackable: true }, reducer_t1: { slot: 'special', special: { effect: 'slay_double', params: { doubleChance: 0.3 } } }, rod_t1: { unlockType: 'tool' } },
  equipmentLoadouts: {},
  actionDurationFor: () => 5, successChanceFor: () => 1, doubleGatherOrSaveFor: () => 0,
  getSkillXpBonus: () => 0, getTotalLevel() { return Object.values(this.skills).reduce((t, s) => t + s.level, 0); },
  computeLoadoutStats: () => ({ attackStyle: 'crush', attackSpeed: 3 }),
  activePotions: { melee: [], ranged: [], magic: [], defensive: [], movement: [] }, combatPotionUse: { combat: true, raid: true },
  getPotionBoosts() { // as the game's: the first potion of each queue counts
    const out = {}, melee = this.activePotions.melee[0], shell = this.activePotions.defensive[0];
    if (melee) { out.strike = G.COMBAT_POTION_BOOSTS[melee.potionId].acc; out.heft = G.COMBAT_POTION_BOOSTS[melee.potionId].str; }
    if (shell) { out.dodge = G.COMBAT_POTION_BOOSTS[shell.potionId].dodge; out.defend = G.COMBAT_POTION_BOOSTS[shell.potionId].defend; }
    return out;
  },
  getCombatBonus: () => 0, getTalentCombat: () => ({}), getCritSources: () => 0, _getTalentEffects: () => ({}),
  getEffectiveMaxHP() { return 2 * (this.skills.life.level + 9); }, getEffectiveMaxSpirit() { return this.skills.spirit.level + 9; },
  ...over,
});
// the attack code, scripted: the player's blows and the mob's come from the lists (a missing blow is 0 damage)
const scripted = (blows, mobBlows = []) => ({
  CombatMath: {
    computeAttack: a => ({ attackInterval: a.weaponSpeed }),
    resolveAttack: (a, b) => { // records what each attack was made with
      if (a.weaponSpeed === 3) { (blows.ammo ||= []).push(a.hasAmmo); (blows.potion ||= []).push(a.acc.potion || 0); (blows.spirit ||= []).push(a.spirit); } else (mobBlows.potion ||= []).push(b.dodge.potion || 0);
      return { finalDamage: (a.weaponSpeed === 3 ? blows.shift() : mobBlows.shift()) || 0 };
    },
  },
  SpecialEffects: {
    attackerPassives: () => ({}), defenderPassives: () => ({}),
    getEquippedSpecials: (worn, items) => Object.values(worn || {}).filter(id => items[id] && items[id].special).map(id => ({ itemId: id, special: items[id].special })),
  },
});
const slime = { life: 5, attackStyle: 'crush', attackSpeed: 10, slayLevel: 1, spiritXPOnKill: 3, slayXPOnKill: 4 };
const encounter = { taskId: 'slime', slayRequired: 1, mobs: [{ mobType: 'slime' }],
  rareDrops: [{ itemId: 'feeble_gem', oneInChance: 500 }, { itemId: 'rod_t1', oneInChance: 100 }, { itemId: 'copper_ore', oneInChance: 500, quantity: 100 }],
  lootTable: [{ itemId: 'gold', weight: 3, quantity: [1, 3] }, { itemId: 'leather', weight: 1 }, { itemId: null, weight: 4 }] };
const rare = itemId => ({ id: 'mobs/slime/' + itemId, section: 'mobs', group: 'slime', itemId, mob: true,
  need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 0.01, drop: itemId }] } });
const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20 };
const make = ({ uniform = seq(0.999), blows = [], mobBlows = [], d = client(), entries = [rare('feeble_gem'), rare('rod_t1')] } = {}) => newSim({
  G, d, skills: SKILLS, xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map([['fish/raw_crab', crab]]), entries, uniform,
  modules: scripted(blows, mobBlows), encounters: [encounter], mobTypes: { slime },
  tooltips: { _computeHealBonus: () => 1, _computeFoodHealMult: () => 1.5, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 },
});

test('a kill takes the fight\'s time and pays damage XP blow by blow, then the mob\'s Slay and Spirit XP', () => {
  const sim = make({ blows: [4, 6] });
  const r = sim.kill('slime');
  assert.equal(r.killed, true);
  assert.equal(sim.clock, 6); // blows at 3 s and 6 s; the mob (10 s) never got to attack
  const xp = Object.fromEntries(SKILLS.map(s => [s, sim.account.skills[s].xp]));
  // trained: Heft (0.5), with Life and Defend at 0.2, each share rounded down: 4 → 2, 0, 0; 6 → 3, 1, 1
  assert.deepEqual({ heft: xp.heft, life: xp.life, defend: xp.defend, strike: xp.strike, dodge: xp.dodge }, { heft: 5, life: 1, defend: 1, strike: 0, dodge: 0 });
  assert.equal(xp.slay, 4);
  assert.equal(xp.spirit, 3);
  assert.equal(r.counts, 1);
});

test('the accuracy skill can be trained instead, with Dodge beside it', () => {
  const sim = make({ blows: [10] });
  sim.train = 'acc';
  sim.kill('slime');
  assert.equal(sim.account.skills.strike.xp, 5);
  assert.equal(sim.account.skills.dodge.xp, 2);
  assert.equal(sim.account.skills.heft.xp, 0);
});

test('spirit and HP: attacks and hits taken spend them, the kill gives spirit back, and a skilling success restores one of each', () => {
  const sim = make({ blows: [1, 1, 1, 10], mobBlows: [2] });
  assert.deepEqual(sim.vitals, { hp: 20, spirit: 10 });
  sim.kill('slime'); // four attacks (8 spirit), one hit taken at 10 s (1 spirit, 2 HP), then the kill: +max(3, 10% of 10)
  assert.deepEqual(sim.vitals, { hp: 18, spirit: 4 });
  sim.act('fish/raw_crab');
  assert.deepEqual(sim.vitals, { hp: 19, spirit: 5 });
  sim.vitals.hp = 20; sim.vitals.spirit = 10;
  sim.act('fish/raw_crab');
  assert.deepEqual(sim.vitals, { hp: 20, spirit: 10 }); // never over the most
});

test('loot: a common row by weight with its quantity, and on the slay task every rare rolled on its own, once for a tool already owned', () => {
  // row draw 0.1 → gold, quantity draw 0.5 → 2; rares: gem 0.5 no, rod 0.001 yes, ore 0.0001 yes; corruption 0.9 no
  const sim = make({ blows: [10, 10], uniform: seq(0.1, 0.5, 0.5, 0.001, 0.0001, 0.9, /* second kill */ 0.4, 0.0001, 0.9, 0.9) });
  const r = sim.kill('slime');
  assert.deepEqual([...sim.items], [['gold', 2], ['rod_t1', 1], ['copper_ore', 100]]);
  assert.deepEqual(r.entries, ['mobs/slime/rod_t1']);
  assert.equal(sim.d.unlocks.tools.rod_t1, true);
  // second kill: row 0.4 → leather (one); gem 0.0001 yes; the rod is owned and is not rolled again; ore 0.9 no
  const again = sim.kill('slime');
  assert.deepEqual(again.entries, ['mobs/slime/feeble_gem']);
  assert.equal(sim.items.get('leather'), 1);
  assert.equal(sim.items.get('feeble_gem'), 1);
  assert.equal(sim.items.get('rod_t1'), 1);
});

test('off the slay task a kill pays no Slay XP and rolls no rares; its Spirit XP and common loot stay', () => {
  const sim = make({ blows: [10], uniform: seq(0.1, 0.5, 0.0001) });
  const r = sim.kill('slime', { onTask: false });
  assert.equal(sim.account.skills.slay.xp, 0);
  assert.equal(sim.account.skills.spirit.xp, 3);
  assert.deepEqual([...sim.items], [['gold', 2]]);
  assert.deepEqual(r.entries, []);
});

test('a Lucky slay task doubles Slay XP and the trained skill\'s share, and mirrors both into Luck', () => {
  const sim = make({ blows: [10] });
  sim.kill('slime', { lucky: true });
  assert.equal(sim.account.skills.heft.xp, 10);
  assert.equal(sim.account.skills.life.xp, 2);
  assert.equal(sim.account.skills.slay.xp, 8);
  assert.equal(sim.account.skills.spirit.xp, 3); // not doubled (the plan's reading of spirit.luckyXp)
  assert.equal(sim.account.skills.luck.xp, 18);
});

test('the respawn: 8 s on the task less a second per Alms tier reached; doubled off the task before the reductions', () => {
  const sim = make({ blows: [10, 10, 10] });
  sim.kill('slime');
  assert.equal(sim.clock, 3);
  sim.kill('slime', { wait: true });
  assert.equal(sim.clock, 3 + 8 + 3);
  sim.account.skills.alms.level = 2;
  sim.kill('slime', { wait: true, onTask: false });
  assert.equal(sim.clock, 14 + 15 + 3);
});

test('a slay task: its count of kills with a respawn between them, no reroll credit, and what a finished task rolls', () => {
  const task = { id: 'tasks/slay', section: 'tasks', itemId: 'x', need: { ways: [{ from: { of: 'task', kinds: ['slay'] }, chance: 1 }] } };
  const sim = make({ blows: [10, 10, 10], entries: [task] });
  const r = sim.runTask({ kind: 'slay', taskId: 'slime', quantity: 3 });
  assert.equal(r.kills, 3);
  assert.equal(sim.clock, 3 + 11 + 11); // the first mob is already there
  assert.equal(sim.credits, 25);
  assert.equal(sim.tasksDone.slay, 1);
  assert.deepEqual(r.entries, ['tasks/slay']);
  assert.equal(r.died, false);
});

test('corruption: a task kill may bring the mob back corrupted; that re-kill pays 5x Slay and Spirit XP and two loot rolls, and does not count', () => {
  // kill 1: row 0.9 (nothing), three rares no, corruption 0.005 yes. Re-kill: two loot rolls, no corruption roll.
  const sim = make({ blows: [10, 13, 10, 10], uniform: seq(0.9, 0.9, 0.9, 0.9, 0.005, /* re-kill */ 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, /* kill 2 */ 0.9, 0.9, 0.9, 0.9, 0.9) });
  const r = sim.runTask({ kind: 'slay', taskId: 'slime', quantity: 2 });
  assert.equal(r.kills, 3);
  assert.equal(sim.account.skills.slay.xp, 4 + 20 + 4);
  assert.equal(sim.account.skills.spirit.xp, 3 + 15 + 3);
  // the corrupted mob has 14 HP (life 5 → 7): the blow of 13 leaves it standing, so the third blow goes to it too
  assert.equal(sim.clock, 3 + 8 + 6 + 8 + 3);
});

test('corruption chance: the base, a point per idol, the talents, doubled on a Chaos master task', () => {
  const d = client({ _getTalentEffects: () => ({ corruptChancePct: 5 }) });
  d.unlocks.corruptions = { idol_1: true, idol_2: true };
  const sim = make({ d });
  assert.ok(Math.abs(sim.corruption(false) - 0.08) < 1e-12);
  assert.ok(Math.abs(sim.corruption(true) - 0.16) < 1e-12);
});

test('the Reducer makes a kill count twice at its chance', () => {
  const d = client();
  d.equipmentLoadouts = { melee_1: { special: 'reducer_t1' } };
  // per kill: row nothing, three rares no, corruption no, then the Reducer's roll: 0.2 yes, 0.9 no
  const sim = make({ d, blows: [10, 10], uniform: seq(0.9, 0.9, 0.9, 0.9, 0.9, 0.2, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9) });
  const r = sim.runTask({ kind: 'slay', taskId: 'slime', quantity: 3 });
  assert.equal(r.kills, 2);
});

test('death: the task is cancelled at a skip\'s price in reroll credits and 10 gold per total level, or what is left of each', () => {
  const sim = make({ blows: [1, 1, 1, 1, 1, 1, 1, 1], mobBlows: [15, 5] });
  sim.items.set('gold', 50);
  const r = sim.runTask({ kind: 'slay', taskId: 'slime', quantity: 3 });
  assert.equal(r.died, true);
  assert.equal(r.kills, 0);
  assert.equal(sim.clock, 20); // the mob's second attack
  assert.equal(sim.credits, 15);
  assert.equal(sim.items.get('gold'), 0); // 11 skills at level 1 would cost 110
  assert.equal(sim.tasksDone.slay, 0);
  assert.equal(sim.vitals.hp, 1); // the plan's reading of death.hp
  assert.equal(sim.deaths, 1);
});

test('auto-eat in a fight: the food comes out of the items and heals by the game\'s own bonus code, never over the most HP', () => {
  const sim = make({ blows: [1, 1, 1, 10], mobBlows: [8] });
  sim.items.set('shrimp', 3);
  assert.deepEqual(sim.autoEat, { hpThreshold: 0.75, maxWaste: 0.25 });
  const r = sim.kill('slime'); // 10 s: HP 12 of 20, a shrimp heals floor((6 + 1) x 1.5) = 10, of which 2 go to waste
  assert.equal(sim.vitals.hp, 20);
  assert.equal(sim.items.get('shrimp'), 2);
  assert.equal(r.bites, 1);
  assert.equal(sim.eaten, 1);
});

test('auto-eat: with the threshold set lower no bite is taken, and the Food Saver keeps a food at its chance', () => {
  const low = make({ blows: [1, 1, 1, 10], mobBlows: [8] });
  low.items.set('shrimp', 3);
  low.autoEat.hpThreshold = 0.5;
  low.kill('slime');
  assert.equal(low.vitals.hp, 12);
  assert.equal(low.items.get('shrimp'), 3);
  // Alms 2 (2%) and one Enchanted Sweet (5%): a roll of 0.05 keeps the food
  const d = client();
  d.unlocks.sweets = { sweet_1: true };
  const sim = make({ d, blows: [1, 1, 1, 10], mobBlows: [8], uniform: seq(0.05, 0.999, 0.999, 0.999, 0.999, 0.999, 0.999) });
  sim.account.skills.alms.level = 2;
  sim.items.set('shrimp', 3);
  sim.kill('slime');
  assert.equal(sim.vitals.hp, 20);
  assert.equal(sim.items.get('shrimp'), 3);
});

test('XP bonus: the client\'s sum, the slates\' shares for the kind of skill, and the cap', () => {
  const sets = [{ bucket: 'ancientShards', slateId: 'slate', shardIds: ['s1', 's2'], perShardCombatXP: 0.01, slate: { allXP: 0.05, combatXP: 0.05, slayXP: 0.05 } }];
  const d = { unlocks: { ancientShards: { slate: true, s1: true } }, getSkillXpBonus: skill => (skill === 'fish' ? 0.9 : 0.1) };
  const rules = { SHARD_SETS: sets, COMBAT_TOOL_SKILLS: ['heft'] };
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + ' is not ' + b);
  near(xpBonus(d, rules, 'mine', {}), 0.15);
  near(xpBonus(d, rules, 'slay', {}), 0.2);
  near(xpBonus(d, rules, 'heft', {}), 0.21);
  near(xpBonus(d, rules, 'fish', { 'xp.bonusCap': 0.75 }), 0.75);
});

test('on the real game: with shrimp at hand the same account lives through fights it dies in without', { skip: logMissing() || false }, () => {
  const g = game(), data = logData();
  let fed = 0, unfed = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const bare = gameSim(g, data, { seed });
    if (bare.slayTask({ kind: 'slay', taskId: 'feeble_acid_slime', quantity: 1 }).died) unfed++;
    const sim = gameSim(g, data, { seed });
    sim.items.set('shrimp', 200);
    const r = sim.slayTask({ kind: 'slay', taskId: 'feeble_acid_slime', quantity: 1 });
    if (r.died) fed++;
    else assert.ok(sim.items.get('shrimp') < 200, 'it ate');
  }
  assert.ok(fed < unfed, fed + ' deaths with food against ' + unfed + ' without');
});

test('on the real game: a fresh account kills Feeble Acid Slimes unarmed until the task is done or it dies', { skip: logMissing() || false }, () => {
  const sim = gameSim(game(), logData(), { seed: 7 });
  const before = sim.clock;
  const r = sim.runTask({ kind: 'slay', taskId: 'feeble_acid_slime', quantity: 5 });
  assert.ok(r.kills === 5 || r.died);
  assert.ok(sim.clock - before > 4.4, 'at least one attack was made');
  if (r.died) { assert.equal(sim.vitals.hp, 1); assert.equal(sim.deaths, 1); assert.ok(sim.credits < 200); }
  else { assert.equal(sim.account.skills.slay.xp, 5 * 4); assert.ok(sim.vitals.hp >= 1 && sim.vitals.hp <= 20); }
});

const archer = () => client({ equipmentLoadouts: { range_1: { ammo: 'arrow' } }, computeLoadoutStats: () => ({ attackStyle: 'range', attackSpeed: 3 }) });

test('a ranged attack uses one arrow, hit or miss, and the attacks after the last arrow go without', () => {
  const blows = [1, 0, 1, 8], sim = make({ blows, d: archer() });
  sim.loadout = 'range_1';
  sim.items.set('arrow', 2);
  const r = sim.kill('slime');
  assert.equal(r.killed, true);
  assert.deepEqual(blows.ammo, [true, true, false, false]);
  assert.equal(sim.items.get('arrow'), 0);
  assert.equal(r.ammo, 2);
});

test('the Arrow Saver keeps an arrow at its chance: the Alms tiers reached and a tenth per Enchanted Feather', () => {
  const d = archer();
  d.unlocks.feathers = { feather_1: true };
  // the saver roll comes after each attack: 0.14 is under 0.15 and keeps the arrow, 0.2 is not
  const sim = make({ blows: [5, 5], d, uniform: seq(0.14, 0.2, 0.999) });
  sim.account.skills.alms.level = 2;
  sim.loadout = 'range_1';
  sim.items.set('arrow', 10);
  const r = sim.kill('slime');
  assert.equal(sim.items.get('arrow'), 9);
  assert.equal(r.ammo, 1);
});

test('a melee attack uses nothing from the ammo slot', () => {
  const sim = make({ blows: [5, 5], d: client({ equipmentLoadouts: { melee_1: { ammo: 'arrow' } } }) });
  sim.items.set('arrow', 10);
  assert.equal(sim.kill('slime').ammo, 0);
  assert.equal(sim.items.get('arrow'), 10);
});

test('after a change of gear, or of the loadout fought with, the first attack waits three intervals', () => {
  const sim = make({ blows: [4, 6, 10, 10, 10] });
  sim.items.set('helmet', 1);
  sim.equip('melee_1', 'helmet');
  sim.kill('slime');
  assert.equal(sim.clock, 12); // attacks at 9 s and 12 s
  sim.kill('slime');
  assert.equal(sim.clock, 15); // the swap is paid once
  sim.loadout = 'range_1';
  sim.kill('slime');
  assert.equal(sim.clock, 24);
  sim.equip('melee_1', 'helmet'); // gear changed on a loadout that is not fought with costs nothing here
  sim.kill('slime');
  assert.equal(sim.clock, 27);
});

test('a combat potion drunk boosts its style until its attacks are used up, one per own attack', () => {
  const blows = [1, 1, 1, 10], sim = make({ blows });
  sim.items.set('skirmish_t0', 2);
  sim.drink('skirmish_t0');
  assert.equal(sim.items.get('skirmish_t0'), 1);
  sim.kill('slime');
  assert.deepEqual(blows.potion, [2, 2, 0, 0]);
  assert.deepEqual(sim.d.activePotions.melee, []);
  assert.throws(() => sim.drink('skirmish_t0', { quantity: 2 }), /2 skirmish_t0 asked, 1 held/);
});

test('a defensive potion is used up by the mob\'s attacks, hit or miss', () => {
  const blows = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 10], mobBlows = [0, 1, 0], sim = make({ blows, mobBlows });
  sim.items.set('shell_t0', 1);
  sim.drink('shell_t0');
  sim.kill('slime'); // the mob attacks at 10, 20 and 30 s; the kill is at 33 s
  assert.deepEqual(mobBlows.potion, [2, 2, 0]);
});

test('with combat potions switched off nothing is boosted and nothing is used up', () => {
  const blows = [5, 5], sim = make({ blows });
  sim.items.set('skirmish_t0', 1);
  sim.drink('skirmish_t0');
  sim.d.combatPotionUse.combat = false;
  sim.kill('slime');
  assert.deepEqual(blows.potion, [0, 0]);
  assert.equal(sim.d.activePotions.melee[0].attacksRemaining, 2);
});

test('a spirit potion charge fires once spirit has fallen below a tenth, after the attack that emptied it', () => {
  const blows = [1, 1, 1, 1, 1, 5], sim = make({ blows });
  sim.items.set('calm', 1);
  sim.drink('calm');
  sim.kill('slime'); // 10 spirit, 2 an attack: the fifth attack is made with none left, then a charge gives 5
  assert.deepEqual(blows.spirit, [true, true, true, true, false, true]);
  assert.equal(sim.d.activePotions.spirit[0].chargesRemaining, 9);
  assert.equal(sim.vitals.spirit, 3 + 3); // 5 - 2 for the sixth attack, + 3 for the kill
});

test('on the real game: a Skirmish Potion drunk is read by the game\'s own boost code and drains with the attacks', { skip: logMissing() || false }, () => {
  const sim = gameSim(game(), logData(), { seed: 2 });
  for (const id of ['unf_skirmish_potion', 'copper_ore', 'copper_bar']) sim.items.set(id, 1);
  sim.items.set('shrimp', 50);
  const made = sim.finish('skirmish_potion_t0'); // finished at the Brew panel: its first-finish entry is stamped
  assert.deepEqual(made.xp, { brew: 16 });
  assert.equal(made.entries.filter(id => id.endsWith('/skirmish_potion_t0')).length, 1);
  sim.drink('skirmish_potion_t0');
  assert.deepEqual(sim.d.getPotionBoosts(), { strike: 2, heft: 2 });
  assert.equal(sim.d.activePotions.melee[0].attacksRemaining, 100);
  sim.kill('feeble_acid_slime');
  assert.ok(sim.d.activePotions.melee[0].attacksRemaining < 100);
});
