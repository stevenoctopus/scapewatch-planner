// Slay fights in the simulator: the two sides of a fight as the game's own attack code is asked for them, and one
// mob's life played attack by attack.
//
// What the game publishes: the attack itself. CombatMath.computeAttack gives the hit chance, max hit, crits and
// attack interval from the two sides' levels and gear, and CombatMath.resolveAttack rolls one attack (rule
// combat.damageRoll); the simulator calls both and the rolls come from its own source (gameRules.js rollWith).
// The player's side is put together the way the game's own dashboard does it (its kill-time estimate), plus the
// gear's passives through the game's SpecialEffects module.
//
// What runs on the server and is read the cautious way (readings.js):
//   the fight's clocks: each side attacks once per interval of its own, the first a full interval after the mob
//     appears (combat.firstAttack, combat.mob); on the same moment the mob's attack comes first;
//   the mob's side: its skills and bonuses of its own attack style, its Vigor on its interval, its crits by its
//     Slay level (the published constants), its spirit never used up (combat.mob);
//   spirit: an attack spends SPIRIT_DRAIN_PER_ATTACK first and has the modifier only if some is left; a damaging
//     hit taken spends SPIRIT_DRAIN_PER_HIT_TAKEN (combat.spirit);
//   what only the server adds to the player's levels (the Slay bonus, spirit sources) is left out
//     (combat.serverBonuses);
//   a blow counts, for XP, for the HP it removed (combat.overkill), and every XP share of a hit is rounded down
//     (xp.rounding).

import { PLAN } from './readings.js';

/**
 * One life of a mob, from the moment it appears until it or the player is out of HP.
 * player: { interval, strike(spirit) }, mob: { interval, hp, strike(spirit) }: strike gives the final damage of one
 * attack (0 for a miss), told whether the PLAYER has spirit. state: { hp, spirit }, changed in place.
 * Returns { seconds, hits (the damage each player attack counted for), taken, attacks: { player, mob }, killed, died }.
 */
export function mobLife({ G, player, mob, state, readings = PLAN }) {
  const out = { seconds: 0, hits: [], taken: 0, attacks: { player: 0, mob: 0 }, killed: false, died: false };
  const overkill = readings['combat.overkill'];
  let hp = mob.hp, nextPlayer = player.interval, nextMob = mob.interval;
  for (;;) {
    if (nextMob <= nextPlayer) {
      out.seconds = nextMob; nextMob += mob.interval; out.attacks.mob++;
      const damage = mob.strike(state.spirit > 0);
      if (damage > 0) {
        state.spirit = Math.max(0, state.spirit - G.SPIRIT_DRAIN_PER_HIT_TAKEN);
        out.taken += damage;
        state.hp = Math.max(0, state.hp - damage);
        if (state.hp <= 0) { out.died = true; return out; }
      }
      continue;
    }
    out.seconds = nextPlayer; nextPlayer += player.interval; out.attacks.player++;
    state.spirit = Math.max(0, state.spirit - G.SPIRIT_DRAIN_PER_ATTACK);
    const damage = player.strike(state.spirit > 0);
    out.hits.push(overkill ? damage : Math.min(damage, hp));
    hp -= damage;
    if (hp <= 0) { out.killed = true; return out; }
  }
}

/**
 * The XP of one blow of `damage`: { skill: XP }. skills: { acc, str } of the style fought with; train: 'acc' or
 * 'str', the XP toggle; bonus(skill): the skill's XP bonus; lucky: on a Lucky slay task.
 */
export function combatXp(G, damage, { skills, train, bonus, lucky = false, readings = PLAN }) {
  const chosen = skills[train], second = train === 'acc' ? 'dodge' : 'defend';
  const down = x => Math.floor(x + 1e-9);
  const luck = lucky ? G.LUCK_TASK_XP_MULT - 1 : 0;
  const share = (skill, mult, doubled) => {
    const b = bonus(skill);
    if (!doubled) return down(mult * damage * (1 + b));
    return readings['lucky.xpOrder'] === 'mult' ? down(mult * damage * (1 + b) * (1 + luck)) : down(mult * damage * (1 + b + luck));
  };
  const all = lucky && readings['combat.luckyShares'] === 'all';
  return {
    [chosen]: share(chosen, G.COMBAT_XP_CHOSEN_MULTIPLIER, lucky),
    life: share('life', G.COMBAT_XP_LIFE_MULTIPLIER, all),
    [second]: share(second, G.COMBAT_XP_SECONDARY_MULTIPLIER, all),
  };
}

/**
 * The two sides of a fight between the account on the client copy `d` and `mob` (a mobs.json stat block).
 * loadout: the equipment loadout fought with. held(itemId): how many of an item the account has (for ammo).
 * corrupted: the stat multiplier of a corrupted mob (rule slay.corruptedStats), or nothing.
 * Returns { player: { interval, strike(spirit) }, mob: { interval, hp, strike(spirit) }, skills: { acc, str }, ammo
 * (the ammo item an attack uses, or null), maxHp, maxSpirit }. `spirit` is whether the player has spirit left.
 */
export function fightSheet(d, G, modules, mob, { loadout, held = () => 0, corrupted = 0, readings = PLAN } = {}) {
  const { CombatMath, SpecialEffects } = modules;
  const stats = d.computeLoadoutStats(loadout);
  const style = G.resolveCombatStyle(stats.attackStyle, loadout), map = G.COMBAT_STYLE_MAP[style];
  if (!map) throw new Error('fight: no combat style ' + style);
  const worn = d.equipmentLoadouts && d.equipmentLoadouts[loadout] || null;
  const level = skill => (d.skills[skill] ? d.skills[skill].level : 1);
  const potions = d.getPotionBoosts(), talents = d.getTalentCombat();
  const ammoItem = worn && worn.ammo && d.itemsData && d.itemsData[worn.ammo] && d.itemsData[worn.ammo].ammoType === map.ammoType ? worn.ammo : null;
  const usesAmmo = !!map.ammoType;
  const extra = readings['combat.serverBonuses'] || 0; // spirit sources only the server counts
  // the mob, with a corrupted one's stats raised
  const grown = x => (corrupted ? Math.ceil((x || 0) * corrupted - 1e-9) : x || 0);
  const mobSpirit = !!readings['combat.mob'].spirit;
  const own = G.COMBAT_STYLE_MAP[mob.attackStyle];
  if (!own) throw new Error('fight: no combat style ' + mob.attackStyle + ' for a mob');

  const attacker = spirit => ({
    spirit, spiritCapePetBonus: extra, usesAmmo, hasAmmo: !usesAmmo || (!!ammoItem && held(ammoItem) > 0),
    maxHitBonus: talents.maxHitBonus || 0, minHitBonus: talents.minHitBonus || 0, weaponSpeed: stats.attackSpeed,
    acc: { level: level(map.accSkill), equipBonus: stats[map.accBonus] || 0, potion: potions[map.accSkill] || 0, cape: d.getCombatBonus(map.accSkill) },
    str: { level: level(map.strSkill), equipBonus: stats[map.strBonus] || 0, potion: potions[map.strSkill] || 0, cape: d.getCombatBonus(map.strSkill) },
    vigor: { level: level('vigor'), bonuses: d.getCombatBonus('vigor') },
    crit: { sources: d.getCritSources(), chanceBonus: talents.critChanceBonus || 0, damageMultBonus: talents.critDamageMultBonus || 0 },
    ...SpecialEffects.attackerPassives(worn, d.itemsData),
  });
  const mobDefence = { spirit: mobSpirit, dodge: { level: grown(mob.dodge), equipBonus: grown(mob[map.defBonus]) }, defend: { level: grown(mob.defend) } };
  const mobAttack = {
    spirit: mobSpirit, usesAmmo: false, hasAmmo: true, weaponSpeed: mob.attackSpeed,
    acc: { level: grown(mob[own.accSkill]), equipBonus: grown(mob[own.accBonus]) },
    str: { level: grown(mob[own.strSkill]), equipBonus: grown(mob[own.strBonus]) },
    vigor: { level: grown(mob.vigor) },
    crit: { sources: 0, chanceBonus: G.mobCritChance(mob.slayLevel) - G.critChance(0), damageMultBonus: (G.mobCritDamageMult(mob.slayLevel) - G.critDamageMult(0)) / 100 },
  };
  const defender = spirit => ({
    spirit, spiritCapePetBonus: extra,
    dodge: { level: level('dodge'), equipBonus: stats[own.defBonus] || 0, potion: potions.dodge || 0, cape: d.getCombatBonus('dodge') },
    defend: { level: level('defend'), potion: potions.defend || 0, cape: d.getCombatBonus('defend') },
    ...SpecialEffects.defenderPassives(worn, d.itemsData),
  });
  return {
    player: {
      interval: CombatMath.computeAttack(attacker(true), mobDefence).attackInterval * (1 - (talents.attackSpeedPct || 0) / 100),
      strike: spirit => CombatMath.resolveAttack(attacker(spirit), mobDefence).finalDamage,
    },
    mob: {
      interval: CombatMath.computeAttack(mobAttack).attackInterval,
      hp: grown(mob.life) * G.LIFE_HP_MULT,
      strike: spirit => CombatMath.resolveAttack(mobAttack, defender(spirit)).finalDamage,
    },
    skills: { acc: map.accSkill, str: map.strSkill },
    ammo: usesAmmo ? ammoItem : null,
    maxHp: d.getEffectiveMaxHP(), maxSpirit: d.getEffectiveMaxSpirit(),
  };
}
