// Game rule constants and small formulas, copied from the game's shared rules module
// (client build 1ee9461a1122, `Constants`). Keep names identical to the game's to make updates easy:
// search the game bundle for the same name and compare.

export const R = {
  MAX_LEVEL: 99,
  XP_AT_MAX_LEVEL: 5e7,
  EXTENDED_MAX_LEVEL: 120,
  EXTENDED_LEVEL_SKILLS: ['slay', 'delve', 'fortify', 'luck', 'alms'],
  TIER_LEVELS: [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 99, 99],
  BLUEPRINT_ALMS_REQUIREMENTS: [15, 35, 55, 70, 85],

  SUCCESS_BASE: 70,
  SUCCESS_PER_LEVEL_OVER: 1,
  SUCCESS_PER_SOURCE: 1,
  SUCCESS_OVERFLOW_SPEED_PER_PCT: 0.05,
  DURATION_REDUCTION_PER_SOURCE: 0.1,
  MAX_DURATION_REDUCTION_SOURCES: 8,
  TOOL_DURATION_REDUCTIONS: [0.1, 0.1, 0.2, 0.3, 0.4],
  CHAOS_TOOL_DURATION_REDUCTION: 0.6,
  MIN_ACTION_DURATION: 2,
  VIGOR_ACTION_REDUCTION_PER_LEVEL: 0.005,
  DOUBLE_GATHER_PER_SOURCE: 0.01,
  MAX_DOUBLE_GATHER: 0.85,
  MATERIAL_SAVE_PER_SOURCE: 0.005,
  MAX_MATERIAL_SAVE: 0.55,
  DURATION_OVERFLOW_DOUBLE_PER_SEC: 0.03,
  DURATION_OVERFLOW_SAVE_PER_SEC: 0.015,

  COLLECTOR_MAX_XP: 0.1,
  COLLECTOR_MAX_MOVE_SPEED: 0.1,
  COLLECTOR_MAX_ACTION_SEC: 1,
  COLLECTOR_MAX_SUCCESS_PCT: 10,
  COLLECTOR_MAX_DOUBLE_GATHER: 0.1,
  COLLECTOR_MAX_MATERIAL_SAVE: 0.1,

  TOOL_TIER_BONUSES: [0.005, 0.01, 0.015, 0.02, 0.025],
  COMBAT_TOOL_TIER_BONUSES: [0.01, 0.02, 0.03, 0.04, 0.05],
  LANTERN_XP_BONUSES: [0.005, 0.01, 0.015, 0.02, 0.025],
  COMBAT_TOOL_SKILLS: ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'],
  DOUBLED_TOOL_SKILLS: ['fortify'],
  MEDALLION_XP_BONUSES: [0.0025, 0.005, 0.0075, 0.01, 0.0125],
  CAPE_PET_XP_BASE: 0.0025,
  CAPE_PET_XP_UPGRADED: 0.005,
  ALMS_LUCK_PERK_XP_TIERS: [{ level: 25, bonus: 0.01 }, { level: 50, bonus: 0.02 }, { level: 75, bonus: 0.03 }, { level: 100, bonus: 0.04 }, { level: 120, bonus: 0.05 }],
  MILESTONE_COMBAT_XP_PER_TIER: 0.0025,
  COMPASS_ALL_XP_BONUS_PER: 0.0025,
  TELESCOPE_XP_BONUS_PER: 0.0025,
  TELESCOPE_SHINY_XP_BONUS_PER: 0.005,
  GAUNTLET_MILESTONE_XP_PER_TIER: 0.0025,
  GAUNTLET_MILESTONE_DURATION_REDUCTION: 0.1,
  BEACON_XP_BONUS: 0.0025,
  HASTE_BEACON_DURATION_PER_TIER: 0.05,

  GATHER_SKILLS: ['fish', 'mine', 'forage', 'invoke', 'farm', 'plunder', 'bard', 'vigor'],
  PROCESS_SKILLS: ['cook', 'smith', 'craft', 'imbue', 'brew', 'barter'],
  SCRAP_XP_DIVISOR: 2,
  LUCK_TASK_XP_MULT: 2,
  // Thank You reward (game client constants): claimable every 12 h, a flat 1,000 Alms XP, 1,000 gold, 10 reroll credits
  THANKS_REWARD_COOLDOWN_MS: 720 * 60 * 1e3,
  THANKS_REWARD_ALMS_XP: 1e3,
  THANKS_REWARD_GOLD: 1e3,
  THANKS_REWARD_REROLL_CREDITS: 10,

  // unlock effects (game Constants / unlock tooltips)
  SHARD_SETS: [
    { bucket: 'ancientShards', prefix: 'ancient_shard_', slate: 'ancient_slate' },
    { bucket: 'chaosShards', prefix: 'chaos_shard_', slate: 'chaos_slate' },
  ],
  SHARD_MOVE_SPEED_PER: 0.01, SHARD_COMBAT_XP_PER: 0.01,
  SLATE: { moveSpeed: 0.05, allXP: 0.05, combatXP: 0.05, slayXP: 0.05, respawnReduction: 1, corruptionChance: 0.01, critChancePct: 1, critDamagePct: 2 },
  COMPASS_MOVE_SPEED_BONUS_PER: 0.005,
  TELESCOPE_MOVE_SPEED_BONUS_PER: 0.005, TELESCOPE_SHINY_MOVE_SPEED_BONUS_PER: 0.01,
  GAUNTLET_MILESTONE_MOVE_PER_TIER: 0.0025,
  SWIFT_BEACON_MOVE_PER_TIER: 0.005,
  QUEST_CAPE_MOVE_SPEED_PCT: 10,
  // Movement potions (Constants.MOVEMENT_POTION_LOOKUP): speedMultiplier is added to the other move bonuses in
  // totalMovementSpeed (its potionMult term); duration is the charges, one used per step walked (the client's
  // getDisplayedMovementYards drains yardsRemaining by path.speed × seconds moving). One potion is active at a time
  // (activePotions.movement[0]; the rest wait in a queue). Brewed at T3 / T6 / T9 from (Unf) Swift / Fleet / Haste
  // Potion + Jar of Sweat (FINISHING_RECIPES).
  MOVEMENT_POTION_LOOKUP: { swift_potion: { speedMultiplier: 0.15, duration: 5e3 }, fleet_potion: { speedMultiplier: 0.3, duration: 3e3 }, haste_potion: { speedMultiplier: 0.5, duration: 1500 } },
  // In the client only as a constant, never read there (the server drains the potion in the Fortress and sends the
  // charges). Its name says: no drain before wave 6. Unproven: sim/rates.js FORTRESS_POTION_DRAIN_NOTE.
  GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE: 6,
  // FINISHING_RECIPES' movement rows: 1 (Unf) potion + 1 Jar of Sweat → the potion, at Brew TIER_LEVELS[tier], paying
  // xp Brew XP. Finishing is instant (Steven, 7 Dec 2026; the server does it, the client can't show it).
  MOVEMENT_POTION_FINISH: { swift_potion: { unf: 'unf_swift_potion', raw: 'jar_of_sweat', tier: 3, xp: 46 }, fleet_potion: { unf: 'unf_fleet_potion', raw: 'jar_of_sweat', tier: 6, xp: 130 }, haste_potion: { unf: 'unf_haste_potion', raw: 'jar_of_sweat', tier: 9, xp: 369 } },
  // Potion Efficiency (Alms perk, Constants.POTION_EFFICIENCY_TIERS; client _computePotionEfficiency): 1 + min(Σ bonus of
  // the tiers whose Alms level is reached, MAX). Every potion tooltip shows its duration as ⌊base × that⌋ (movement
  // "charges", combat "attacks", spirit "charges", discovery "tasks"); the server applies it when a potion is drunk
  // (recorded: a queue of Skirmish T1 potions at 480 attacks = 4 × ⌊100 × 1.2⌋ at Alms 28).
  POTION_EFFICIENCY_TIERS: [{ almsLevel: 20, bonus: 0.2 }, { almsLevel: 40, bonus: 0.2 }, { almsLevel: 65, bonus: 0.2 }, { almsLevel: 95, bonus: 0.2 }, { almsLevel: 105, bonus: 0.2 }, { almsLevel: 115, bonus: 0.2 }],
  POTION_EFFICIENCY_MAX_BONUS: 1.2,
  // Combat potions (Constants.COMBAT_POTION_BOOSTS): <family>_potion_t<tier> adds acc/str (dodge/defend for defensive)
  // effective levels, 2 (tier + 1) each, to the style's two skills (EffectiveLevel.POTION_FOR_SKILL: melee strike/heft,
  // ranged sight/draw, magic focus/surge, defensive dodge/defend). Families: T0–3 skirmish/hawk/mystic/shell, T4–7
  // battle/eagle/arcane/barrier, T8–10 war/condor/cosmic/fortress. Only activePotions[style][0] counts; one style's
  // potion stacks with another style's. Duration: combatPotionAttacks(tier) attacks (COMBAT_POTION_ATTACK_BANDS).
  COMBAT_POTION_BOOSTS: (() => {
    const fams = { melee: ['skirmish', 'battle', 'war'], ranged: ['hawk', 'eagle', 'condor'], magic: ['mystic', 'arcane', 'cosmic'], defensive: ['shell', 'barrier', 'fortress'] };
    const o = {};
    for (const style of Object.keys(fams)) for (let tier = 0; tier <= 10; tier++) {
      const v = 2 * (tier + 1), fam = fams[style][tier <= 3 ? 0 : tier <= 7 ? 1 : 2];
      o[fam + '_potion_t' + tier] = style === 'defensive' ? { tier, style, dodge: v, defend: v } : { tier, style, acc: v, str: v };
    }
    return o;
  })(),
  COMBAT_POTION_ATTACK_BANDS: [{ maxTier: 3, attacks: 100 }, { maxTier: 7, attacks: 50 }, { maxTier: 10, attacks: 25 }],
  combatPotionAttacks(tier) {
    for (const b of this.COMBAT_POTION_ATTACK_BANDS) if (tier <= b.maxTier) return b.attacks;
    return this.COMBAT_POTION_ATTACK_BANDS[this.COMBAT_POTION_ATTACK_BANDS.length - 1].attacks;
  },
  // Spirit potions (Constants.SPIRIT_POTION_LOOKUP / _CHARGES / _AUTO_THRESHOLD, spiritPotionRestore): made directly by
  // the Brew activities calm_potion (T2), serene_potion (T5), tranquil_potion (T8); 10 charges; a charge restores
  // max(restoreFlat, ⌊maxSpirit × restoreMultiplier⌋) Spirit and is "used below 10% Spirit in combat" (tooltip).
  SPIRIT_POTION_LOOKUP: { calm_potion: { tier: 2, restoreMultiplier: 0.1, restoreFlat: 5 }, serene_potion: { tier: 5, restoreMultiplier: 0.3, restoreFlat: 15 }, tranquil_potion: { tier: 8, restoreMultiplier: 0.5, restoreFlat: 25 } },
  SPIRIT_POTION_CHARGES: { calm_potion: 10, serene_potion: 10, tranquil_potion: 10 },
  SPIRIT_POTION_AUTO_THRESHOLD: 0.1,
  spiritPotionRestore(mult, maxSpirit, flat) { return Math.max(flat || 1, Math.floor(maxSpirit * mult)); },
  // Potions of Discovery (Constants.DISCOVERY_POTION_LOOKUP, DISCOVERY_TASK_BONUS; tooltip): for `charges` tasks, +1 to
  // task-completion rewards ("+1 reroll credit, skill credit and bloodcoin per task", "+1 barter reroll credit on Barter
  // tasks", "+1 Task Automater and Telescope roll per task") and +chestBonusRolls treasure chest rolls. Brewed from
  // Barding Notes + Jar of Dirt at Brew TIER_LEVELS[tier] (FINISHING_RECIPES: 8/24/66 Brew XP, plus 4/12/33 Bard and
  // 4/12/33 Discover XP).
  DISCOVERY_POTION_LOOKUP: { potion_of_discovery_t2: { tier: 2, charges: 1, chestBonusRolls: 0 }, potion_of_discovery_t5: { tier: 5, charges: 2, chestBonusRolls: 1 }, potion_of_discovery_t8: { tier: 8, charges: 3, chestBonusRolls: 2 } },
  DISCOVERY_TASK_BONUS: 1,
  GLOBE_OF_SKILLS: { globe_of_skills_t1: { moveSpeedPct: 5, autoProcessPct: 5, autoBankPct: 5, minHit: 1, maxHit: 0, critDamagePct: 5 }, globe_of_skills_t2: { moveSpeedPct: 10, autoProcessPct: 10, autoBankPct: 10, minHit: 0, maxHit: 1, critDamagePct: 10 } },
  GLOBE_AUTO_PROCESS_XP_SHARE: 0.5,
  COIN_PURSE_GOLD_BONUS_PER: 0.01,
  LOOTERS_SACK_CHEST_QTY_PER: 0.1,
  SPICE_FOOD_HEAL_BONUS: 0.2,
  HOT_SAUCE_EAT_COOLDOWN_REDUCTION_S: 0.25,
  FEATHER_SAVE: 0.1, SHARD_SAVE: 0.1, SWEET_SAVE: 0.05,
  SLAY_CORRUPTION_CHANCE: 0.01, CORRUPTORS_IDOL_CHANCE_PER: 0.01, CORRUPTED_EXTRA_LOOT_ROLLS: 2,
  FOURTH_OPTION_CHANCE: 0.2,
  BOUNTY_SEAL_MULT: 2,
  ALMANAC_LEVER_MULT_PER: 1,
  TRADER_NOTES_MARGIN_BONUS: 0.02,
};

const countIn = (p, bucket, test) => Object.keys((p.unlocks && p.unlocks[bucket]) || {}).filter(k => p.unlocks[bucket][k] && (!test || test(k))).length;
export const ownsUnlock = (p, bucket, id) => !!(p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);
export const unlockCount = countIn;

/** Shards and slates (ancient, chaos): { move, combatXP, allXP, slayXP, respawn, corruption, critChance, critDamage }. */
export function shardEffects(p) {
  const e = { move: 0, combatXP: 0, allXP: 0, slayXP: 0, respawn: 0, corruption: 0, critChance: 0, critDamage: 0 };
  for (const set of R.SHARD_SETS) {
    const n = countIn(p, set.bucket, k => k.indexOf(set.prefix) === 0);
    e.move += n * R.SHARD_MOVE_SPEED_PER; e.combatXP += n * R.SHARD_COMBAT_XP_PER;
    if (ownsUnlock(p, set.bucket, set.slate)) {
      e.move += R.SLATE.moveSpeed; e.allXP += R.SLATE.allXP; e.combatXP += R.SLATE.combatXP; e.slayXP += R.SLATE.slayXP;
      e.respawn += R.SLATE.respawnReduction; e.corruption += R.SLATE.corruptionChance; e.critChance += R.SLATE.critChancePct; e.critDamage += R.SLATE.critDamagePct;
    }
  }
  return e;
}

/** Globes of Skills owned, summed: { moveSpeedPct, autoProcessPct, autoBankPct, minHit, maxHit, critDamagePct }. */
export function globeBonuses(p) {
  const e = { moveSpeedPct: 0, autoProcessPct: 0, autoBankPct: 0, minHit: 0, maxHit: 0, critDamagePct: 0 };
  for (const [id, g] of Object.entries(R.GLOBE_OF_SKILLS)) if (ownsUnlock(p, 'globes', id)) for (const k in e) e[k] += g[k] || 0;
  return e;
}

/** Chance a slain slay mob is corrupted (2 extra loot rolls). */
export const corruptionChance = p => R.SLAY_CORRUPTION_CHANCE + countIn(p, 'corruptions') * R.CORRUPTORS_IDOL_CHANCE_PER + shardEffects(p).corruption;

export const actionDuration = level => 10 - (level - 1) * 0.01;
export const vigorActionReduction = vigor => ((vigor || 0) + 1) * R.VIGOR_ACTION_REDUCTION_PER_LEVEL;

export function successRate(level, req, sources) {
  const over = Math.max(0, (level || 1) - (req || 1));
  return Math.min(100, R.SUCCESS_BASE + over * R.SUCCESS_PER_LEVEL_OVER + (sources || 0) * R.SUCCESS_PER_SOURCE);
}

export function successSpeedReduction(level, req, sources) {
  const over = Math.max(0, (level || 1) - (req || 1));
  const raw = R.SUCCESS_BASE + over * R.SUCCESS_PER_LEVEL_OVER + (sources || 0) * R.SUCCESS_PER_SOURCE;
  return Math.max(0, raw - 100) * R.SUCCESS_OVERFLOW_SPEED_PER_PCT;
}

export function actionDurationFinal(base, sources, toolRed, flat) {
  return Math.max(R.MIN_ACTION_DURATION, base - sources * R.DURATION_REDUCTION_PER_SOURCE - (toolRed || 0) - (flat || 0));
}

export function durationOverflowExcess(base, sources, toolRed, flat) {
  const total = sources * R.DURATION_REDUCTION_PER_SOURCE + (toolRed || 0) + (flat || 0);
  return Math.max(0, total - Math.max(0, base - R.MIN_ACTION_DURATION));
}

export function toolDurationReduction(item) {
  if (!item) return 0;
  if (item.ctool) return R.CHAOS_TOOL_DURATION_REDUCTION;
  if (item.dtool === 2 || (item.lucky && item.shiny)) return R.TOOL_DURATION_REDUCTIONS[1];
  if (item.dtool || item.lucky || item.qtool) return R.TOOL_DURATION_REDUCTIONS[0];
  return R.TOOL_DURATION_REDUCTIONS[item.tier] || 0;
}

export function toolXPTable(skill) {
  if (skill === 'all_skills') return R.LANTERN_XP_BONUSES;
  if (R.COMBAT_TOOL_SKILLS.includes(skill) || R.DOUBLED_TOOL_SKILLS.includes(skill)) return R.COMBAT_TOOL_TIER_BONUSES;
  return R.TOOL_TIER_BONUSES;
}

export function toolXPBonus(item) {
  if (!item) return 0;
  const t = toolXPTable(item.unlockSkill);
  if (item.ctool) return Math.round((t[t.length - 1] + (t[1] - t[0])) * 1e4) / 1e4;
  if (item.dtool === 2 || (item.lucky && item.shiny)) return t[1];
  if (item.dtool || item.lucky || item.qtool) return t[0];
  return t[item.tier] || 0;
}


/**
 * Things that each add +0.05% to the lucky-task chance (inside the cap), as the game counts them: every Lucky Charm
 * and Enchanted Lantern tier and dungeon/quest version, their lucky and shiny-lucky versions (counted twice), the
 * Luck pet and the all-skills pet (and their shinies), the Luck cape and trimmed cape, the max cape and its trim.
 */
export function luckUnlockCount(p) {
  const t = (p.unlocks && p.unlocks.tools) || {};
  let n = 0;
  for (const base of ['lucky_charm', 'enchanted_lantern']) {
    for (let i = 1; i <= 5; i++) if (t[base + '_t' + i]) n++;
    for (const v of ['_d1', '_d2', '_q1']) if (t[base + v]) n++;
    for (const v of ['_lucky', '_shiny_lucky']) if (t[base + v]) n += 2;
  }
  for (const k of ['luck', 'allSkills']) { const pet = p.pets && p.pets[k]; if (pet) { if (pet.normal >= 1) n++; if (pet.shiny >= 1) n++; } }
  const c = p.capes || {};
  if (c.luck) { if (c.luck.skillCape) n++; if (c.luck.trimmedCape) n++; }
  if (c.maxCape) n++;
  if (c.trimmedMaxCape) n++;
  return n;
}
export const LUCK_UNLOCKS_MAX = 32;
const NO_TOOL_LUCK = ['luck', 'all_skills', 'life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];
/** +0.5% lucky-task chance per lucky (or shiny lucky) tool you own for that skill; none for combat skills. */
export function luckyToolBonus(p, skill, items) {
  if (!skill || !items || NO_TOOL_LUCK.includes(skill)) return 0;
  const t = (p.unlocks && p.unlocks.tools) || {};
  let b = 0;
  for (const id of Object.keys(t)) { const it = t[id] && items[id]; if (it && it.unlockType === 'tool' && it.lucky && it.unlockSkill === skill) b += 0.005; }
  return b;
}
/**
 * Lucky-task chance, as the game works it out: 0.5% + 0.2% per Luck point + 0.05% per luck unlock + 0.01% per Luck
 * level (+0.01% at 99), capped at 5% (3% for slay, which ignores the lever); on top of the cap: +0.1% for the novice
 * and for the expert Lucky Protractor when enabled, +0.05% per telescope, +0.5% per lucky tool of the task's skill.
 */
export function luckChanceFor(p, lever, slay, skill, items) {
  const L = (p.skills && p.skills.luck && p.skills.luck.level) || 1;
  let c = 0.005 + (slay ? 0 : (lever || 0)) * 0.002 + luckUnlockCount(p) * 0.0005 + L * 0.0001 + (L >= 99 ? 0.0001 : 0);
  c = Math.max(0, Math.min(slay ? 0.03 : 0.05, c));
  return c + luckExtra(p, slay ? 'slay' : skill, items);
}
/** The part of the lucky-task chance that sits on top of the cap. */
export function luckExtra(p, skill, items) {
  let c = 0;
  const toggles = p.relicToggles || {};
  if (toggles.lucky_protractor !== false) for (const v of ['novice', 'expert']) if (ownsUnlock(p, 'relics', v + '_lucky_protractor')) c += 0.001;
  for (let t = 0; t <= 10; t++) { if (ownsUnlock(p, 'relics', 'telescope_t' + t)) c += 0.0005; if (ownsUnlock(p, 'relics', 'shiny_telescope_t' + t)) c += 0.0005; }
  return c + luckyToolBonus(p, skill, items);
}
/** The chance once everything is collected (Luck 120, all luck unlocks, protractors, 22 telescopes, both lucky tools). */
export const luckChanceEnd = (lever, skilling = true) => Math.min(0.05, 0.005 + (lever || 0) * 0.002 + LUCK_UNLOCKS_MAX * 0.0005 + 0.0121) + 0.002 + 22 * 0.0005 + (skilling ? 0.01 : 0);
/** Luck XP from each new collection-log entry: 10 × your Luck level. */
export const collectionLuckXp = luckLevel => Math.floor(Math.max(1, luckLevel)) * 10;
