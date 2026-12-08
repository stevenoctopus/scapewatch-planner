// Skilling rate model: action time, success, double gather / material save, XP per action.
// Mirrors the game client's own estimates (ClientState actionDurationFor / successChanceFor /
// doubleGatherOrSaveFor / getSkillXpBonus), which use the same shared rules as the server.
//
// player: the game's player fields { skills, pets, capes, unlocks, raidTrees, collectionsCount, collectionsTotal }.

import {
  R, actionDuration, vigorActionReduction, successRate, successSpeedReduction, actionDurationFinal,
  durationOverflowExcess, toolDurationReduction, toolXPBonus,
  shardEffects,
} from './rules.js';

export function createSkillingModel({ items, raidTrees, nodesById, activitiesData }) {
  const itemsById = items || {};
  const toolItems = Object.entries(itemsById).filter(([, it]) => it && it.unlockType === 'tool');
  const treeNodes = {};
  for (const tree of ['delve', 'fortify']) for (const n of (raidTrees && raidTrees[tree] && raidTrees[tree].nodes) || []) treeNodes[n.id] = n;

  const level = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const collector = p => (p.collectionsTotal > 0 ? Math.max(0, Math.min(1, (p.collectionsCount || 0) / p.collectionsTotal)) : 0);
  const owned = (bucket, id, p) => !!(p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);
  const countBucket = (p, bucket, prefix) => Object.keys((p.unlocks && p.unlocks[bucket]) || {}).filter(k => p.unlocks[bucket][k] && (!prefix || k.indexOf(prefix) === 0)).length;

  function talents(p) {
    const e = { effLevel: {}, globalXpPct: 0, skillingXpPct: 0, combatXpPct: 0, slayXpPct: 0, delveXpPct: 0, fortifyXpPct: 0,
      successPct: 0, saveMaterialPct: 0, doubleGatherPct: 0, actionTimeSec: 0, moveSpeedPct: 0 };
    for (const tree of ['delve', 'fortify']) {
      for (const id of (p.raidTrees && p.raidTrees[tree] && p.raidTrees[tree].allocated) || []) {
        const n = treeNodes[id];
        if (!n) continue;
        if (n.effect === 'effLevel') { if (n.skill) e.effLevel[n.skill] = (e.effLevel[n.skill] || 0) + (n.value || 0); }
        else e[n.effect] = (e[n.effect] || 0) + (n.value || 0);
      }
    }
    return e;
  }

  function petCapeSources(p, skill) {
    let t = 0;
    const pet = p.pets && p.pets[skill], cape = p.capes && p.capes[skill], all = p.pets && p.pets.allSkills;
    if (pet) { if (pet.normal >= 1) t++; if (pet.shiny >= 1) t++; }
    if (cape) { if (cape.skillCape) t++; if (cape.trimmedCape) t++; }
    if (all) { if (all.normal >= 1) t++; if (all.shiny >= 1) t++; }
    if (p.capes && p.capes.maxCape) t++;
    if (p.capes && p.capes.trimmedMaxCape) t++;
    return t;
  }

  function ownedTools(p, skill) {
    return toolItems.filter(([id, it]) => (it.unlockSkill === skill || it.unlockSkill === 'all_skills') && owned('tools', id, p)).map(([, it]) => it);
  }

  function milestoneCount(p) { return countBucket(p, 'banners') + countBucket(p, 'ledgers'); }

  // A skill's "kit": everything the rate functions below read from player p for that skill, except the collector
  // share (p.collectionsCount / collectionsTotal), which they take as an argument. durationFor, successChance,
  // doubleOrSave and taskRates are the kit functions on a fresh kit at the player's own share, and every sum is made
  // in the order it always was (the collector term sits in the middle of each), so the numbers are the same. The
  // simulator keeps the kit while only the log count moves (sim/rates.js, Task S1).
  function skillKit(p, skill) {
    const lv = level(p, skill), pcs = petCapeSources(p, skill), tools = ownedTools(p, skill), ms = milestoneCount(p), t = talents(p);
    let haste = 0;
    for (const id of Object.keys((p.unlocks && p.unlocks.beacons) || {})) {
      if (p.unlocks.beacons[id] && id.indexOf('beacon_haste_') === 0) haste += (((itemsById[id] && itemsById[id].tier) || 0) + 1) * R.HASTE_BEACON_DURATION_PER_TIER;
    }
    const gather = R.GATHER_SKILLS.includes(skill), proc = R.PROCESS_SKILLS.includes(skill);
    const src = pcs + tools.length + ms;
    let xp = null;
    return {
      skill, lv, gather, proc,
      durSources: Math.min(pcs, R.MAX_DURATION_REDUCTION_SOURCES),
      toolRed: tools.reduce((s, it) => s + toolDurationReduction(it), 0),
      // flat reduction = flatPre + share × COLLECTOR_MAX_ACTION_SEC + flatVigor + flatTalent
      flatPre: countBucket(p, 'ledgers') * R.GAUNTLET_MILESTONE_DURATION_REDUCTION + haste,
      flatVigor: vigorActionReduction(level(p, 'vigor')), flatTalent: t.actionTimeSec || 0,
      // success sources = srcPre + share × COLLECTOR_MAX_SUCCESS_PCT + srcTalent
      srcPre: src + countBucket(p, 'beacons', 'beacon_sure_'), srcTalent: t.successPct || 0,
      // double gather / material save, before its cap and overflow = dblPre + share × COLLECTOR_MAX_…
      dblPre: !gather && !proc ? 0 : gather
        ? (src + countBucket(p, 'beacons', 'beacon_bounty_')) * R.DOUBLE_GATHER_PER_SOURCE + (t.doubleGatherPct || 0) / 100
        : (src + countBucket(p, 'beacons', 'beacon_thrift_')) * R.MATERIAL_SAVE_PER_SOURCE + (t.saveMaterialPct || 0) / 100,
      // the XP bonus without its collector term (xpBonusParts), worked out when first asked for
      xpParts: () => xp || (xp = xpBonusParts(p, skill)),
    };
  }
  const kitFlat = (k, share) => k.flatPre + share * R.COLLECTOR_MAX_ACTION_SEC + k.flatVigor + k.flatTalent;
  const kitSources = (k, share) => k.srcPre + share * R.COLLECTOR_MAX_SUCCESS_PCT + k.srcTalent;
  /** Seconds per action, from a kit at a collector share. */
  function kitDuration(k, share, req) {
    return actionDurationFinal(actionDuration(k.lv, req), k.durSources, k.toolRed, kitFlat(k, share) + successSpeedReduction(k.lv, req, kitSources(k, share)));
  }
  /** Chance (0..1) an action succeeds, from a kit at a collector share. */
  function kitSuccess(k, share, req) { return successRate(k.lv, req, kitSources(k, share)) / 100; }
  /** Double-gather or material-save chance, from a kit at a collector share. */
  function kitDoubleOrSave(k, share, req) {
    if (!k.gather && !k.proc) return 0;
    let v = k.gather
      ? Math.min(R.MAX_DOUBLE_GATHER, k.dblPre + share * R.COLLECTOR_MAX_DOUBLE_GATHER)
      : Math.min(R.MAX_MATERIAL_SAVE, k.dblPre + share * R.COLLECTOR_MAX_MATERIAL_SAVE);
    if (v <= 0 || req == null) return v;
    const excess = durationOverflowExcess(actionDuration(k.lv, req), k.durSources, k.toolRed, kitFlat(k, share) + successSpeedReduction(k.lv, req, kitSources(k, share)));
    v += excess * (k.gather ? R.DURATION_OVERFLOW_DOUBLE_PER_SEC : R.DURATION_OVERFLOW_SAVE_PER_SEC);
    return Math.min(k.gather ? R.MAX_DOUBLE_GATHER : R.MAX_MATERIAL_SAVE, v);
  }
  /** The XP bonus of the kit's skill at a collector share (xpBonus's number). */
  const kitXpBonus = (k, share) => xpBonusFrom(k.xpParts(), share);

  /** Seconds per action. */
  function durationFor(p, skill, req) { return kitDuration(skillKit(p, skill), collector(p), req); }

  /** Chance (0..1) an action succeeds. */
  function successChance(p, skill, req) { return kitSuccess(skillKit(p, skill), collector(p), req); }

  /** Double-gather chance (gather skills) or material-save chance (process skills). */
  function doubleOrSave(p, skill, req) { return kitDoubleOrSave(skillKit(p, skill), collector(p), req); }

  // XP bonus only changes with unlocks, pets, capes and a few levels, so it is cached per unlocks object.
  const medalItems = Object.entries(itemsById).filter(([, it]) => it && (it.unlockType === 'medallion' || it.unlockType === 'compass'));
  const EMPTY = {};
  const bonusCache = new WeakMap();
  function xpBonus(p, skill) {
    const u = p.unlocks || EMPTY;
    let mp = bonusCache.get(u);
    if (!mp) { mp = new Map(); bonusCache.set(u, mp); }
    const key = skill + '|' + level(p, 'luck') + '|' + level(p, 'alms') + '|' + (p.collectionsCount || 0) + '|' + JSON.stringify([p.pets && p.pets[skill], p.capes && p.capes[skill], p.pets && p.pets.allSkills, p.capes && p.capes.maxCape, p.capes && p.capes.trimmedMaxCape]);
    let v = mp.get(key);
    if (v === undefined) { v = xpBonusRaw(p, skill); mp.set(key, v); }
    return v;
  }

  /** Total XP multiplier bonus for a skill (0.05 = +5%). */
  function xpBonusRaw(p, skill) { return xpBonusFrom(xpBonusParts(p, skill), collector(p)); }
  /**
   * The XP bonus of a skill without its collector term: { pre, post } with bonus = pre + share × COLLECTOR_MAX_XP, then
   * + each of post in turn (xpBonusFrom). The sum is the one xpBonusRaw always made, term for term in the same order
   * (the collector term sits in the middle of it), so the result is the same number. For the simulator, which keeps
   * the parts while only the log count moves (sim/rates.js).
   */
  function xpBonusParts(p, skill) {
    let a = 0;
    for (const it of ownedTools(p, skill)) a += toolXPBonus(it);
    const pet = p.pets && p.pets[skill], cape = p.capes && p.capes[skill], all = p.pets && p.pets.allSkills;
    if (pet) { if (pet.normal >= 1) a += R.CAPE_PET_XP_BASE; if (pet.shiny >= 1) a += R.CAPE_PET_XP_UPGRADED; }
    if (cape) { if (cape.skillCape) a += R.CAPE_PET_XP_BASE; if (cape.trimmedCape) a += R.CAPE_PET_XP_UPGRADED; }
    if (all) { if (all.normal >= 1) a += R.CAPE_PET_XP_BASE; if (all.shiny >= 1) a += R.CAPE_PET_XP_UPGRADED; }
    if (p.capes && p.capes.maxCape) a += R.CAPE_PET_XP_BASE;
    if (p.capes && p.capes.trimmedMaxCape) a += R.CAPE_PET_XP_UPGRADED;
    const luck = level(p, 'luck'), alms = level(p, 'alms');
    for (const t of R.ALMS_LUCK_PERK_XP_TIERS) if (luck >= t.level && alms >= t.level) a += t.bonus;
    for (const [id, it] of medalItems) {
      if (it.unlockType === 'medallion' && owned('medallions', id, p)) a += R.MEDALLION_XP_BONUSES[it.tier] || 0;
      else if (it.unlockType === 'compass' && owned('compasses', id, p)) a += R.COMPASS_ALL_XP_BONUS_PER;
    }
    for (let t = 0; t <= 10; t++) {
      if (owned('relics', 'telescope_t' + t, p)) a += R.TELESCOPE_XP_BONUS_PER;
      if (owned('relics', 'shiny_telescope_t' + t, p)) a += R.TELESCOPE_SHINY_XP_BONUS_PER;
    }
    for (const bucket of ['banners', 'ledgers']) for (const id of Object.keys((p.unlocks && p.unlocks[bucket]) || {})) {
      if (p.unlocks[bucket][id]) a += (((itemsById[id] && itemsById[id].tier) || 0) + 1) * R.GAUNTLET_MILESTONE_XP_PER_TIER;
    }
    a += countBucket(p, 'beacons') * R.BEACON_XP_BONUS;
    // here the collector term is added (xpBonusFrom); the rest follows it, one addend at a time
    const post = [];
    const combat = R.COMBAT_TOOL_SKILLS.includes(skill);
    if (combat) for (const bucket of ['glyphs', 'tablets']) for (const id of Object.keys((p.unlocks && p.unlocks[bucket]) || {})) {
      if (p.unlocks[bucket][id]) post.push((((itemsById[id] && itemsById[id].tier) || 0) + 1) * R.MILESTONE_COMBAT_XP_PER_TIER);
    }
    const sh = shardEffects(p);
    post.push(sh.allXP + (combat ? sh.combatXP : 0) + (skill === 'slay' ? sh.slayXP : 0));
    const t = talents(p);
    let pct = t.globalXpPct || 0;
    pct += combat ? (t.combatXpPct || 0) : skill === 'slay' ? (t.slayXpPct || 0) : skill === 'delve' ? (t.delveXpPct || 0) : skill === 'fortify' ? (t.fortifyXpPct || 0) : (t.skillingXpPct || 0);
    post.push(pct / 100);
    return { pre: a, post };
  }
  /** The XP bonus from its parts (xpBonusParts) at collector share `share` (collector(p): 0..1). */
  function xpBonusFrom(parts, share) {
    let a = parts.pre + share * R.COLLECTOR_MAX_XP;
    const post = parts.post;
    for (let i = 0; i < post.length; i++) a += post[i];
    return a;
  }

  /** Level required for an activity at a node (from nodes.json). */
  function levelRequired(nodeId, activityId) {
    const n = nodesById && nodesById[nodeId];
    const a = n && (n.activities || []).find(x => x.activityId === activityId);
    return a ? (a.levelRequired || 1) : null;
  }

  /** Base success XP for an activity (from the point-settings data the game sends). */
  function baseXp(skill, activityId) {
    const s = activitiesData && activitiesData[skill];
    const a = s && (s.activities || []).find(x => x.id === activityId);
    return a ? a.successXP : null;
  }

  /**
   * Expected numbers for a skilling task as the game would run it.
   * Returns per-action and whole-task figures (walking and banking not included).
   * req / successXP (optional): the activity's level requirement and success XP when the caller has the activity
   * itself (the simulator: no node to look the level up on); default the node's level and activitiesData's XP.
   */
  function taskRates(p, task, opts) { return taskRatesKit(skillKit(p, task.skill), collector(p), xpBonus(p, task.skill), task, opts); }
  /** taskRates from a kit (skillKit) at a collector share, with the skill's XP bonus `bonus` at that share. */
  function taskRatesKit(k, share, bonus, task, { haveInputs = Infinity, req: reqIn, successXP } = {}) {
    const skill = task.skill;
    const req = reqIn != null ? reqIn : (levelRequired(task.nodeId, task.activityId) || 1);
    const dur = kitDuration(k, share, req);
    const succ = task.lucky ? 1 : kitSuccess(k, share, req);
    const dbl = kitDoubleOrSave(k, share, req);
    const gather = k.gather;
    // Lucky task (Ruling V, pending the owner's confirmation): changelog v0.9.87 (Sep 14 2026) "Lucky tasks no longer
    // run at double speed. They still give 2x XP, 2x rewards and no failed actions". A lucky action never fails (succ
    // 1 above) and makes the progress of a successful normal action (gather 1 + double, process 1); 2x XP below. The
    // client's ETA display (_estimateProgressPerCooldown, _projectTask) still counts 2 × (1 + double): stale display
    // code, not the rule.
    const progressPerAction = gather ? succ * (1 + dbl) : succ;
    const remaining = Math.max(0, (task.quantity || 0) - (task.progress || 0));
    const actions = progressPerAction > 0 ? remaining / progressPerAction : Infinity;
    const bxp = successXP != null ? successXP : baseXp(skill, task.activityId);
    const mult = (1 + bonus) * (task.lucky ? R.LUCK_TASK_XP_MULT : 1);
    // Double gather pays the success XP for the second item too (the owner, 8 Dec 2026: "double gather gives double xp
    // too. atlas is correct"; the Atlas measured 1.0x extra success XP per double). Material save pays nothing extra.
    let xpPerAction = bxp == null ? null : (succ * bxp * (gather ? 1 + dbl : 1) + (1 - succ) * Math.max(1, Math.floor(bxp * 0.1))) * mult;
    // Processing without enough real input uses Scrap (half XP, scrap product).
    let scrapShare = 0;
    if (!gather && task.type === 'processing' && remaining > 0 && isFinite(haveInputs)) scrapShare = Math.max(0, Math.min(1, (remaining - haveInputs) / remaining));
    if (xpPerAction != null && scrapShare > 0) xpPerAction *= (1 - scrapShare) + scrapShare / R.SCRAP_XP_DIVISOR;
    return {
      skill, req, duration: dur, success: succ, doubleOrSave: dbl, progressPerAction,
      actions, seconds: actions * dur, xpPerAction, xp: xpPerAction == null ? null : xpPerAction * actions,
      xpPerHour: xpPerAction == null ? null : xpPerAction * 3600 / dur, scrapShare,
    };
  }

  /** Per unit of task progress for an activity (from activitiesData), at your level. null if not unlocked. */
  function activityRate(p, skill, a, bonusCache) {
    if ((a.level || 1) > level(p, skill)) return null;
    const req = a.level || 1;
    const dur = durationFor(p, skill, req), succ = successChance(p, skill, req), dbl = doubleOrSave(p, skill, req);
    const gather = R.GATHER_SKILLS.includes(skill);
    const prog = gather ? succ * (1 + dbl) : succ;
    const bonus = bonusCache != null ? bonusCache : xpBonus(p, skill);
    const xpa = (succ * a.successXP * (gather ? 1 + dbl : 1) + (1 - succ) * Math.max(1, Math.floor(a.successXP * 0.1))) * (1 + bonus);
    return prog > 0 ? { secPerProgress: dur / prog, xpPerProgress: xpa / prog } : null;
  }

  return { activityRate, talents, durationFor, successChance, doubleOrSave, xpBonus, xpBonusParts, xpBonusFrom, skillKit, kitDuration, kitSuccess, kitXpBonus, taskRatesKit, levelRequired, baseXp, taskRates, collector, setActivitiesData: a => { activitiesData = a; }, getActivitiesData: () => activitiesData };
}
