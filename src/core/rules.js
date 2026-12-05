// Game rule constants and small formulas, copied from the game's shared rules module
// (client build 1ee9461a1122, `Constants`). Keep names identical to the game's to make updates easy:
// search the game bundle for the same name and compare.

export const R = {
  MAX_LEVEL: 99,
  XP_AT_MAX_LEVEL: 5e7,
  EXTENDED_MAX_LEVEL: 120,
  EXTENDED_LEVEL_SKILLS: ['slay', 'delve', 'fortify', 'luck', 'alms'],
  TIER_LEVELS: [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 99, 99],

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
};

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
