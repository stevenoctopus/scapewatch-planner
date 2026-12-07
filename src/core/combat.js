import { shardEffects, globeBonuses, unlockCount, corruptionChance, R as RULES } from './rules.js';
// Combat model: kill time, XP per kill/hour, damage taken and food needed for one player-vs-mob fight.
// Uses the same per-swing maths as the game (shared CombatMath + Constants), averaged like the
// official gear calculator does (per-roll ceil, crit branch, hit chance).

const C = {
  SKILL_MULT: 2, HIT_BASELINE: 0.6, HIT_SLOPE: 0.003, HIT_FLOOR: 0.1, HIT_CEILING: 1, OVERFLOW_CAP: 0.5,
  MAX_HIT_BASE: 2, MAX_HIT_DIVISOR: 5, REDUCTION_DIVISOR: 10, REDUCTION_CAP: 0.75, LIFE_HP_MULT: 2,
  SPIRIT_BASE_MODIFIER: 1.1, VIGOR_SLOPE: 0.0025, VIGOR_REDUCTION_CAP: 0.5,
  CRIT_BASE_CHANCE_PCT: 5, CRIT_BASE_DAMAGE_MULT_PCT: 120, CRIT_CHANCE_PER_SOURCE_PCT: 0.2, CRIT_DAMAGE_PER_SOURCE_PCT: 0.25,
  MOB_CRIT_CHANCE_PER_SLAY_LEVEL: 0.2, MOB_CRIT_DAMAGE_PER_SLAY_LEVEL: 0.25,
  COMBAT_XP_CHOSEN_MULTIPLIER: 0.5, COMBAT_XP_LIFE_MULTIPLIER: 0.2, COMBAT_XP_SECONDARY_MULTIPLIER: 0.2,
  COMBAT_BASE_RESPAWN_TIME: 8, COMBAT_OFF_SLAY_RESPAWN_MULT: 2, MIN_RESPAWN: 2,
  RESPAWN_REDUCTION_ALMS: [30, 60, 90, 120],
  UNARMED_SPEED: 10, UNARMED_STYLE: 'crush',
  COLLECTOR_MAX_CRIT_CHANCE_PCT: 10, COLLECTOR_MAX_CRIT_DAMAGE_PCT: 10,
  FOOD_AUTO_EAT_COOLDOWN_S: 5,
};

/** Alms levels at which the respawn time drops one step (fight respawn). */
export const RESPAWN_REDUCTION_ALMS = Object.freeze(C.RESPAWN_REDUCTION_ALMS.slice());

export const STYLE_MAP = {
  stab: { acc: 'strike', str: 'heft', accBonus: 'stabAttack', defBonus: 'stabDefense', strBonus: 'meleeStrength', potion: 'melee' },
  slash: { acc: 'strike', str: 'heft', accBonus: 'slashAttack', defBonus: 'slashDefense', strBonus: 'meleeStrength', potion: 'melee' },
  crush: { acc: 'strike', str: 'heft', accBonus: 'crushAttack', defBonus: 'crushDefense', strBonus: 'meleeStrength', potion: 'melee' },
  range: { acc: 'sight', str: 'draw', accBonus: 'rangeAttack', defBonus: 'rangeDefense', strBonus: 'rangeStrength', potion: 'ranged', ammo: 'arrow' },
  magic: { acc: 'focus', str: 'surge', accBonus: 'magicAttack', defBonus: 'magicDefense', strBonus: 'magicStrength', potion: 'magic', ammo: 'missile' },
  crossbow: { acc: 'sight', str: 'draw', accBonus: 'rangeAttack', defBonus: 'stabDefense', strBonus: 'rangeStrength', potion: 'ranged', ammo: 'arrow' },
  wand: { acc: 'focus', str: 'surge', accBonus: 'magicAttack', defBonus: 'slashDefense', strBonus: 'magicStrength', potion: 'magic', ammo: 'missile' },
};
const FAMILY_DEFAULT_STYLE = { melee: 'crush', range: 'range', magic: 'magic' };
const STAT_KEYS = ['stabAttack', 'slashAttack', 'crushAttack', 'rangeAttack', 'magicAttack', 'stabDefense', 'slashDefense', 'crushDefense', 'rangeDefense', 'magicDefense', 'meleeStrength', 'rangeStrength', 'magicStrength'];
const SLOTS = ['head', 'cape', 'neck', 'ammo', 'mainhand', 'body', 'offhand', 'hands', 'belt', 'ring1', 'legs', 'ring2', 'special'];
export const COMBAT_SKILLS = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];

const buildScore = (level, equip, bonuses, spiritMod) => Math.floor(C.SKILL_MULT * ((level || 0) + (bonuses || 0)) * spiritMod) + (equip || 0);
const maxHitFromScore = s => C.MAX_HIT_BASE + Math.floor((s || 0) / C.MAX_HIT_DIVISOR);
const reductionFromScore = s => Math.min(C.REDUCTION_CAP, Math.floor(s / C.REDUCTION_DIVISOR) / 100);
const finalDamage = (d, red) => Math.max(1, Math.ceil(d * (1 - red)));
const critDamage = (dmg, multPct) => Math.max(dmg + 1, Math.floor(dmg * multPct / 100));

/**
 * Expected per-swing numbers for attacker `a` against defender `d`.
 * a: { accLevel, accBonus, strLevel, strBonus, equipAcc, equipStr, spiritMod, speed, vigorScore, swiftPct,
 *      critChance, critMultPct, maxHitBonus, minHitBonus, ammoPenalty }
 * d: { dodgeLevel, dodgeBonus, defendLevel, defendBonus, equipDef, spiritMod }
 */
export function swing(a, d) {
  let A = buildScore(a.accLevel, a.equipAcc, a.accBonus, a.spiritMod);
  let S = buildScore(a.strLevel, a.equipStr, a.strBonus, a.spiritMod);
  if (a.ammoPenalty) { A = Math.floor(A / 2); S = Math.floor(S / 2); }
  const D = buildScore(d.dodgeLevel, d.equipDef, d.dodgeBonus, d.spiritMod);
  const Sd = buildScore(d.defendLevel, d.equipDef, d.defendBonus, d.spiritMod);
  const maxHit = maxHitFromScore(S) + (a.maxHitBonus || 0);
  const red = reductionFromScore(Sd);
  const raw = C.HIT_BASELINE + C.HIT_SLOPE * (A - D);
  const hit = Math.max(C.HIT_FLOOR, Math.min(C.HIT_CEILING, raw));
  const overflow = Math.max(0, Math.min(C.OVERFLOW_CAP, raw - 1));
  let minHit = Math.max(1, Math.floor(overflow * maxHit));
  if (a.minHitBonus) minHit = Math.min(maxHit, minHit + a.minHitBonus);
  let sum = 0, sumCrit = 0;
  const n = Math.max(1, maxHit - minHit + 1);
  for (let k = minHit; k <= maxHit; k++) {
    sum += finalDamage(k, red);
    sumCrit += finalDamage(critDamage(k, a.critMultPct), red);
  }
  const avgHit = sum / n, avgCrit = sumCrit / n;
  const avgLand = (1 - a.critChance) * avgHit + a.critChance * avgCrit;
  const interval = a.speed * (1 - Math.min(C.VIGOR_REDUCTION_CAP, ((a.vigorScore || 0) + 1) * C.VIGOR_SLOPE)) * (1 - (a.swiftPct || 0) / 100);
  return { A, D, maxHit, minHit, hitChance: hit, reduction: red, avgPerLand: avgLand, interval, dps: avgLand * hit / interval };
}

export function createCombatModel({ items, mobTypes, encounters, skilling }) {
  const itemsById = items || {};
  const encById = {};
  for (const e of encounters || []) encById[e.taskId] = e;
  const toolItems = Object.entries(itemsById).filter(([, it]) => it && it.unlockType === 'tool');
  const lvl = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || (s === 'life' ? 10 : 1);
  const owned = (p, bucket, id) => !!(p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);

  const cbCache = new WeakMap(), csCache = new WeakMap(), EMPTY_U = {};
  function combatBonus(p, skill) {
    const u = p.unlocks || EMPTY_U;
    let mp = cbCache.get(u); if (!mp) { mp = new Map(); cbCache.set(u, mp); }
    const key = skill + '|' + JSON.stringify([p.pets, p.capes, p.raidTrees]);
    let v = mp.get(key); if (v === undefined) { v = combatBonusRaw(p, skill); mp.set(key, v); }
    return v;
  }
  /** Bonus levels for a combat skill (pets, capes, tools, Battle Prowess). */
  function combatBonusRaw(p, skill) {
    let t = 0;
    const add = (pet, cape) => {
      if (pet) { if (pet.normal >= 1) t++; if (pet.shiny >= 1) t++; }
      if (cape) { if (cape.skillCape) t++; if (cape.trimmedCape) t++; }
    };
    add(p.pets && p.pets[skill], p.capes && p.capes[skill]);
    add(p.pets && p.pets.allSkills, null);
    if (p.capes && p.capes.maxCape) t++;
    if (p.capes && p.capes.trimmedMaxCape) t++;
    add(p.pets && p.pets.delve, p.capes && p.capes.delve);
    for (const [id, it] of toolItems) if ((it.unlockSkill === skill || it.unlockSkill === 'all_skills') && owned(p, 'tools', id)) t += it.ctool ? 2 : 1;
    const tal = skilling ? skilling.talents(p) : null;
    if (tal && tal.effLevel && tal.effLevel[skill]) t += tal.effLevel[skill];
    return t;
  }

  function critSources(p) {
    const u = p.unlocks || EMPTY_U;
    let mp = csCache.get(u); if (!mp) { mp = new Map(); csCache.set(u, mp); }
    const key = JSON.stringify([p.pets, p.capes]);
    let v = mp.get(key); if (v === undefined) { v = critSourcesRaw(p); mp.set(key, v); }
    return v;
  }
  function critSourcesRaw(p) {
    const skills = COMBAT_SKILLS.concat(['delve']);
    const toolSkills = COMBAT_SKILLS.concat(['delve', 'slay', 'vigor']);
    let f = 0;
    for (const s of skills) {
      const pet = p.pets && p.pets[s], cape = p.capes && p.capes[s];
      if (pet) { if (pet.normal >= 1) f++; if (pet.shiny >= 1) f++; }
      if (cape) { if (cape.skillCape) f++; if (cape.trimmedCape) f++; }
    }
    const all = p.pets && p.pets.allSkills;
    if (all) { if (all.normal >= 1) f++; if (all.shiny >= 1) f++; }
    if (p.capes && p.capes.maxCape) f++;
    if (p.capes && p.capes.trimmedMaxCape) f++;
    for (const [id, it] of toolItems) if (owned(p, 'tools', id) && (it.unlockSkill === 'all_skills' || toolSkills.includes(it.unlockSkill))) f += it.ctool ? 2 : 1;
    for (const b of ['glyphs', 'tablets']) for (const k of Object.keys((p.unlocks && p.unlocks[b]) || {})) if (p.unlocks[b][k]) f++;
    return f;
  }

  function loadoutStats(p, loadoutId) {
    const t = { attackSpeed: C.UNARMED_SPEED, attackStyle: C.UNARMED_STYLE, ammo: null };
    for (const k of STAT_KEYS) t[k] = 0;
    const lo = p.equipmentLoadouts && p.equipmentLoadouts[loadoutId];
    if (!lo) return t;
    for (const slot of SLOTS) {
      const id = lo[slot];
      const it = id && itemsById[id];
      if (!it) continue;
      for (const k of STAT_KEYS) if (it[k]) t[k] += it[k];
      if (slot === 'mainhand') { if (it.attackSpeed != null) t.attackSpeed = it.attackSpeed; if (it.attackStyle) t.attackStyle = it.attackStyle; }
      if (slot === 'ammo') t.ammo = id;
    }
    return t;
  }

  function resolveStyle(weaponStyle, loadoutId) {
    const fam = /^melee/.test(loadoutId) ? 'melee' : /^range/.test(loadoutId) ? 'range' : /^magic/.test(loadoutId) ? 'magic' : null;
    const famOf = s => (STYLE_MAP[s] ? (STYLE_MAP[s].strBonus === 'rangeStrength' ? 'range' : STYLE_MAP[s].strBonus === 'magicStrength' ? 'magic' : 'melee') : null);
    if (fam) return weaponStyle && famOf(weaponStyle) === fam ? weaponStyle : FAMILY_DEFAULT_STYLE[fam];
    return STYLE_MAP[weaponStyle] ? weaponStyle : C.UNARMED_STYLE;
  }

  function potionBoosts(p, usePotions) {
    const out = {};
    if (!usePotions || !p.activePotions) return out;
    const map = { melee: ['strike', 'heft'], ranged: ['sight', 'draw'], magic: ['focus', 'surge'], defensive: ['dodge', 'defend'] };
    for (const style in map) {
      const list = p.activePotions[style];
      if (!list || !list.length) continue;
      const tier = (itemsById[list[0].potionId] && itemsById[list[0].potionId].tier) || 0;
      const boost = 2 * (tier + 1);
      out[map[style][0]] = (out[map[style][0]] || 0) + boost;
      out[map[style][1]] = (out[map[style][1]] || 0) + boost;
    }
    return out;
  }

  function bankQty(p, id) { const b = (p.bank || []).find(x => x && x.itemId === id); return b ? b.qty || 0 : 0; }

  function respawnTime(p, onTask = true) {
    const alms = lvl(p, 'alms');
    let red = C.RESPAWN_REDUCTION_ALMS.filter(l => alms >= l).length;
    if (owned(p, 'ancientShards', 'ancient_slate')) red++;
    if (owned(p, 'chaosShards', 'chaos_slate')) red++;
    return Math.max(C.MIN_RESPAWN, C.COMBAT_BASE_RESPAWN_TIME - red) * (onTask ? 1 : C.COMBAT_OFF_SLAY_RESPAWN_MULT);
  }

  /** Foods the player may eat, best first: [{ itemId, heal, qty }]. */
  function foods(p) {
    const disabled = p.disabledFoods || {};
    return (p.bank || []).filter(b => b && b.qty > 0 && itemsById[b.itemId] && itemsById[b.itemId].healHP && !disabled[b.itemId])
      .map(b => ({ itemId: b.itemId, heal: itemsById[b.itemId].healHP * (1 + unlockCount(p, 'spices') * RULES.SPICE_FOOD_HEAL_BONUS), qty: b.qty })) // Chef's Spices: +20% healed each
      .sort((x, y) => y.heal - x.heal);
  }

  /**
   * One fight against an encounter's mob.
   * opts: { loadoutId, xpToggle: 'accuracy'|'strength', usePotions, onTask }
   */
  function fight(p, taskId, opts = {}) {
    const enc = encById[taskId];
    const mobTypeId = enc && enc.mobs && enc.mobs[0] && enc.mobs[0].mobType;
    const mob = mobTypes && mobTypes[mobTypeId];
    if (!mob) return null;
    const auto = (p.autoLoadouts && p.autoLoadouts[taskId]) || {};
    const loadoutId = opts.loadoutId || auto.loadoutStyle || p.equippedLoadout || 'melee_1';
    const xpToggle = opts.xpToggle || auto.xpToggle || 'strength';
    const usePotions = opts.usePotions != null ? opts.usePotions : !(p.combatPotionUse && p.combatPotionUse.combat === false);
    const ls = loadoutStats(p, loadoutId);
    const style = resolveStyle(ls.attackStyle, loadoutId);
    const sm = STYLE_MAP[style];
    const pot = potionBoosts(p, usePotions);
    const tal = skilling ? skilling.talents(p) : {};
    const collector = p.collectionsTotal > 0 ? (p.collectionsCount || 0) / p.collectionsTotal : 0;
    const crit = critSources(p);
    const sh = shardEffects(p), gl = globeBonuses(p); // slates: crit; Globes of Skills: min/max hit, crit damage
    const hasAmmo = !opts.noAmmo && (!sm.ammo || (ls.ammo && itemsById[ls.ammo] && itemsById[ls.ammo].ammoType === sm.ammo && bankQty(p, ls.ammo) > 0));
    // Spirit modifier (game: spiritModifier): 1 + min(40%, 10% + 2.5% per source) while you have Spirit. Sources: Spirit
    // pet, shiny pet, cape, trimmed cape, max cape, trimmed max cape, all-skills pet and its shiny.
    const sp = (p.pets && p.pets.spirit) || {}, sc = (p.capes && p.capes.spirit) || {}, ap = (p.pets && p.pets.allSkills) || {};
    const spiritSources = (sp.normal >= 1 ? 1 : 0) + (sp.shiny >= 1 ? 1 : 0) + (sc.skillCape ? 1 : 0) + (sc.trimmedCape ? 1 : 0) + (p.capes && p.capes.maxCape ? 1 : 0) + (p.capes && p.capes.trimmedMaxCape ? 1 : 0) + (ap.normal >= 1 ? 1 : 0) + (ap.shiny >= 1 ? 1 : 0);
    const spiritMod = (p.spiritPoints == null || p.spiritPoints > 0) ? 1 + Math.min(0.4, 0.1 + 0.025 * spiritSources) : 1;

    const player = {
      accLevel: lvl(p, sm.acc), accBonus: combatBonus(p, sm.acc) + (pot[sm.acc] || 0),
      strLevel: lvl(p, sm.str), strBonus: combatBonus(p, sm.str) + (pot[sm.str] || 0),
      equipAcc: ls[sm.accBonus] || 0, equipStr: ls[sm.strBonus] || 0, spiritMod,
      speed: ls.attackSpeed, vigorScore: lvl(p, 'vigor') + combatBonus(p, 'vigor'), swiftPct: tal.attackSpeedPct || 0,
      critChance: Math.min(1, (C.CRIT_BASE_CHANCE_PCT + C.CRIT_CHANCE_PER_SOURCE_PCT * crit + sh.critChance) / 100 + (tal.critChancePct || 0) / 100 + collector * C.COLLECTOR_MAX_CRIT_CHANCE_PCT / 100),
      critMultPct: C.CRIT_BASE_DAMAGE_MULT_PCT + C.CRIT_DAMAGE_PER_SOURCE_PCT * crit + (tal.critDamagePct || 0) + collector * C.COLLECTOR_MAX_CRIT_DAMAGE_PCT + sh.critDamage + gl.critDamagePct,
      maxHitBonus: (tal.maxHit || 0) + gl.maxHit, minHitBonus: (tal.minHit || 0) + gl.minHit, ammoPenalty: !hasAmmo,
    };
    const mobStyle = STYLE_MAP[mob.attackStyle] || STYLE_MAP.slash;
    const mobDefVsPlayer = { dodgeLevel: mob.dodge, dodgeBonus: 0, defendLevel: mob.defend, defendBonus: 0, equipDef: mob[sm.defBonus] || 0, spiritMod: 1 };
    let pSwing = swing(player, mobDefVsPlayer);

    const mobAtt = {
      accLevel: mob[mobStyle.acc], accBonus: 0, strLevel: mob[mobStyle.str], strBonus: 0,
      equipAcc: mob[mobStyle.accBonus] || 0, equipStr: mob[mobStyle.strBonus] || 0, spiritMod: 1,
      speed: mob.attackSpeed || 4, vigorScore: mob.vigor || 0, swiftPct: 0,
      critChance: Math.min(1, (C.CRIT_BASE_CHANCE_PCT + C.MOB_CRIT_CHANCE_PER_SLAY_LEVEL * (mob.slayLevel || 0)) / 100),
      critMultPct: C.CRIT_BASE_DAMAGE_MULT_PCT + C.MOB_CRIT_DAMAGE_PER_SLAY_LEVEL * (mob.slayLevel || 0),
    };
    const playerDef = {
      dodgeLevel: lvl(p, 'dodge'), dodgeBonus: combatBonus(p, 'dodge') + (pot.dodge || 0),
      defendLevel: lvl(p, 'defend'), defendBonus: combatBonus(p, 'defend') + (pot.defend || 0),
      equipDef: ls[mobStyle.defBonus] || 0, spiritMod,
    };
    let mSwing = swing(mobAtt, playerDef);
    // Spirit: each attack drains 2 and each hit taken 1; a kill restores 10% of max Spirit (min 3), +10% and +3 per
    // Spirit Conduit. If a fight drains more than a kill restores, Spirit runs out for part of the time and the
    // Spirit modifier (×1.1 on your attack and defence scores) only applies for that share.
    if (spiritMod > 1 && p.maxSpirit > 0 && isFinite(pSwing.dps) && pSwing.dps > 0) {
      const ttk0 = ((mob.life || 1) * C.LIFE_HP_MULT) / pSwing.dps;
      const drain = 2 * ttk0 / Math.max(0.5, pSwing.interval) + ttk0 / Math.max(0.5, mSwing.interval) * (mSwing.hitChance || 0);
      const nc = unlockCount(p, 'conduits');
      const regen = Math.max(3 + 3 * nc, (0.1 + 0.1 * nc) * p.maxSpirit);
      const frac = drain > 0 ? Math.min(1, regen / drain) : 1;
      if (frac < 1) {
        const mod = 1 + (spiritMod - 1) * frac;
        pSwing = swing({ ...player, spiritMod: mod }, mobDefVsPlayer);
        mSwing = swing(mobAtt, { ...playerDef, spiritMod: mod });
      }
    }

    const mobHP = (mob.life || 1) * C.LIFE_HP_MULT;
    const playerHP = C.LIFE_HP_MULT * (lvl(p, 'life') + combatBonus(p, 'life'));
    const ttk = pSwing.dps > 0 ? mobHP / pSwing.dps : Infinity;
    const respawn = respawnTime(p, opts.onTask !== false);
    const dmgPerKill = mSwing.dps * ttk;
    const secondary = xpToggle === 'accuracy' ? 'dodge' : 'defend';
    const chosen = xpToggle === 'accuracy' ? sm.acc : sm.str;
    const bonus = s => 1 + (skilling ? skilling.xpBonus(p, s) : 0);
    const xpPerKill = {};
    const addXp = (s, v) => { if (v) xpPerKill[s] = (xpPerKill[s] || 0) + v * bonus(s); };
    addXp(chosen, Math.round(C.COMBAT_XP_CHOSEN_MULTIPLIER * mobHP));
    addXp('life', Math.round(C.COMBAT_XP_LIFE_MULTIPLIER * mobHP));
    addXp(secondary, Math.round(C.COMBAT_XP_SECONDARY_MULTIPLIER * mobHP));
    // Corrupted mobs (1% base, +1% per Corruptor's Idol, +1% per slate; slay tasks only) pay the Slay and Spirit XP
    // again and 2 extra loot rolls.
    const corrupt = opts.onTask !== false ? corruptionChance(p) : 0;
    addXp('spirit', (mob.spiritXPOnKill || 0) * (1 + corrupt));
    addXp('slay', (mob.slayXPOnKill || 0) * (1 + corrupt));
    const secPerKill = (ttk + respawn) * killFactor;
    // Food: damage beyond passive regen must be eaten back (auto-eat keeps HP above the threshold).
    const food = foods(p);
    const avgHeal = food.length ? food[0].heal : 0;
    // No passive healing during fights (your recorded fights: ~0.5 food eaten per kill on Feeble slimes).
    const foodPerKill = avgHeal > 0 ? dmgPerKill / avgHeal : 0;
    const totalFood = food.reduce((s, f) => s + f.qty, 0);
    // How many kills before you die: HP doesn't come back during a task, so it's your HP plus all the healing you carry.
    const totalHeal = food.reduce((s, f) => s + f.qty * f.heal, 0);
    const maxKills = dmgPerKill > 0 ? Math.floor((playerHP * 0.9 + totalHeal) / dmgPerKill) : Infinity;
    // Danger: can the mob take the player from full HP to 0 within one kill even with eating every 5s?
    const eatHps = avgHeal / Math.max(1, C.FOOD_AUTO_EAT_COOLDOWN_S - unlockCount(p, 'hotsauces') * RULES.HOT_SAUCE_EAT_COOLDOWN_REDUCTION_S); // Hot Sauce: -0.25s each
    // Safe needs: no burst (two max hits in a row can't kill from full), sustainable damage, and enough food for ~10 kills.
    const noBurst = mSwing.hitChance === 0 || mSwing.maxHit * 2 < playerHP;
    const sustainable = dmgPerKill < playerHP * 0.7 || (avgHeal > 0 && mSwing.dps < eatHps);
    const fed = foodPerKill === 0 || totalFood >= foodPerKill * 10;
    // Food on hand doesn't decide whether a fight is doable (food can be made; gear and plans shouldn't drop combat
    // when the bank runs low). Running out mid-task is checked per task (maxKills) where tasks are valued.
    const safe = noBurst && sustainable;
    const risk = !noBurst ? 'burst' : !sustainable ? 'damage' : !fed ? 'food' : null;
    return {
      taskId, mobTypeId, name: enc.name, loadoutId, style, xpToggle,
      player: pSwing, mob: mSwing, mobHP, playerHP, ttk, respawn, secPerKill,
      killsPerHour: isFinite(secPerKill) ? 3600 / secPerKill : 0,
      xpPerKill, dmgPerKill, foodPerKill, totalFood, totalHeal, maxKills, safe, fed, risk, hasAmmo, corrupt,
    };
  }

  /** Best loadout (of the player's combat loadouts) for this mob, by total useful XP per hour. */
  // Cache: a fight only changes with levels, gear, potions, food and spirit — not every XP tick.
  const fightCache = new Map();
  const fightKey = p => JSON.stringify([Object.entries(p.skills || {}).map(([k, v]) => v.level), p.equipmentLoadouts, p.activePotions && Object.keys(p.activePotions).map(k => (p.activePotions[k] || []).map(x => x && x.potionId)),
    p.combatPotionUse, p.disabledFoods, p.unlocks, p.pets && p.pets.spirit, p.capes && p.capes.spirit, (p.bank || []).filter(b => b && itemsById[b.itemId] && itemsById[b.itemId].healHP).map(b => [b.itemId, Math.round(Math.log2(1 + (b.qty || 0)))]), p.spiritPoints > 0, p.collectionsCount, p.raidTrees]);
  let cacheKey = null, cacheAt = 0;
  // Measured kill times run a little longer than the maths (time between kills in your recorded fights); the app
  // sets this factor from them.
  let killFactor = 1;
  function setKillFactor(f) { if (isFinite(f) && f > 0.7 && f < 1.5 && Math.abs(f - killFactor) > 0.005) { killFactor = f; fightCache.clear(); } }
  function bestFight(p, taskId, weightOf) {
    const now = Date.now();
    if (!weightOf) {
      if (now - cacheAt > 5000) { const k = fightKey(p); if (k !== cacheKey) { fightCache.clear(); cacheKey = k; } cacheAt = now; }
      if (fightCache.has(taskId)) return fightCache.get(taskId);
      const r = bestFightRaw(p, taskId);
      fightCache.set(taskId, r);
      return r;
    }
    return bestFightRaw(p, taskId, weightOf);
  }
  /**
   * Every safe fight against this monster: one per combat loadout (melee_/range_/magic_ with a mainhand; else the
   * equipped one) and XP toggle ('strength', then 'accuracy'), in that order, each with its score = Σ XP per kill ×
   * weightOf(skill) (1 without weightOf) × kills per hour. A ranged/magic fight without ammo for a whole task (~60
   * kills) is judged as the game fights once the ammo runs out.
   */
  function fightOptions(p, taskId, weightOf) {
    const out = [];
    const ids = Object.keys(p.equipmentLoadouts || {}).filter(id => /^(melee|range|magic)_/.test(id) && p.equipmentLoadouts[id] && p.equipmentLoadouts[id].mainhand);
    for (const id of ids.length ? ids : [p.equippedLoadout || 'melee_1']) {
      for (const xpToggle of ['strength', 'accuracy']) {
        let f = fight(p, taskId, { loadoutId: id, xpToggle });
        if (!f || !f.safe || !isFinite(f.ttk)) continue;
        // not enough ammo for a whole task (~60 kills)? then judge it as the game would fight once ammo runs out
        const lsA = loadoutStats(p, id);
        if (STYLE_MAP[f.style] && STYLE_MAP[f.style].ammo && f.hasAmmo && bankQty(p, lsA.ammo) < f.ttk / Math.max(0.5, f.player.interval) * 60) {
          const f2 = fight(p, taskId, { loadoutId: id, xpToggle, noAmmo: true });
          if (!f2 || !f2.safe || !isFinite(f2.ttk)) continue;
          f = f2;
        }
        const score = Object.entries(f.xpPerKill).reduce((s, [sk, v]) => s + v * (weightOf ? weightOf(sk) : 1), 0) * f.killsPerHour;
        out.push({ ...f, score });
      }
    }
    return out;
  }
  function bestFightRaw(p, taskId, weightOf) {
    let best = null;
    for (const f of fightOptions(p, taskId, weightOf)) if (!best || f.score > best.score) best = f;
    return best;
  }

  return { setKillFactor, getKillFactor: () => killFactor, fight, fightOptions, bestFight, combatBonus, critSources, loadoutStats, respawnTime, foods, encById };
}
