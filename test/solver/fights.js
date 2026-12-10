// A small hand-made game for fight tests: constants, a client copy, and attack code whose blows are scripted.

export const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
export const G = {
  COIN_PURSE_GOLD_BONUS_PER: 0.01, BARTER_PENNY_SLAY_CREDIT: 1,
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
export const SKILLS = ['fish', 'life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'dodge', 'defend', 'vigor', 'slay', 'alms', 'luck'];
export const client = (over = {}) => ({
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
export const scripted = (blows, mobBlows = []) => ({
  CombatMath: {
    computeAttack: a => ({ attackInterval: a.weaponSpeed }),
    resolveAttack: (a, b) => { // records what each attack was made with
      if (a.weaponSpeed === 3) { (blows.ammo ||= []).push(a.hasAmmo); (blows.potion ||= []).push(a.acc.potion || 0); (blows.spirit ||= []).push(a.spirit); }
      else { (mobBlows.potion ||= []).push(b.dodge.potion || 0); (mobBlows.sure ||= []).push(a.crit.chanceBonus >= 1); (mobBlows.speed ||= []).push(a.weaponSpeed); }
      return { finalDamage: (a.weaponSpeed === 3 ? blows.shift() : mobBlows.shift()) || 0 };
    },
  },
  SpecialEffects: {
    attackerPassives: () => ({}), defenderPassives: () => ({}),
    getEquippedSpecials: (worn, items) => Object.values(worn || {}).filter(id => items[id] && items[id].special).map(id => ({ itemId: id, special: items[id].special })),
  },
});
