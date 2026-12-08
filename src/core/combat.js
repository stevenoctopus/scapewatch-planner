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
/** Max HP per effective Life level (Constants.LIFE_HP_MULT). */
export const LIFE_HP_MULT = C.LIFE_HP_MULT;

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
/** The item effects the shared combat code applies as passives (combat.js itemPassives). */
export const PASSIVE_EFFECTS = new Set(['penetration', 'crit_chance_damage', 'crit_floor', 'post_reduction', 'defend_reduction_mult', 'crit_taken_reduction']);
export const GEAR_TRIGGERED_NOTE = 'unmodelled: triggered item specials (extra strikes, cleave, execute, resurrect, …) run in the server\'s combat loop, which the client code does not have';
export const CORRUPT_STATS_NOTE = 'unknown: which numbers a corrupted dungeon monster\'s "stats x1.25 / x1.50" covers beyond its Life; taken as its ten combat levels, each rounded up as its Life is (seen: the Feeble Dungeon\'s total of 3,740 HP is its waves with the corrupted Life levels rounded up, and by no other rounding)';
export const COMBAT_SKILLS = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];

const buildScore = (level, equip, bonuses, spiritMod) => Math.floor(C.SKILL_MULT * ((level || 0) + (bonuses || 0)) * spiritMod) + (equip || 0);
const maxHitFromScore = s => C.MAX_HIT_BASE + Math.floor((s || 0) / C.MAX_HIT_DIVISOR);
const reductionFromScore = s => Math.min(C.REDUCTION_CAP, Math.floor(s / C.REDUCTION_DIVISOR) / 100);
const finalDamage = (d, red) => Math.max(1, Math.ceil(d * (1 - red)));
const critDamage = (dmg, multPct) => Math.max(dmg + 1, Math.floor(dmg * multPct / 100));

// Item passives (the game's shared SpecialEffects + CombatMath.computeAttack / resolveAttack): the attacker's
// penetration (its share of the defender's Dodge and Defend levels, bonuses and defensive gear is ignored, ≤ 95%),
// crit_chance_damage (every hit's damage × (1 + pct × crit chance), before the defence reduction) and crit_floor (a
// crit rolls at least floorPct × max hit); the defender's defend_reduction_mult (its reduction × mult, ≤ the cap),
// crit_taken_reduction (a crit it takes × (1 − r), at least 1) and post_reduction (every hit it takes × (1 − r), at
// least 1, after the rest). One swing of resolveAttack: roll to hit; f uniform on [min hit, max hit]; a crit (chance
// c) lifts f to the crit floor and deals critDamage(f); then the damage bonus, the reduction, the crit-taken cut and
// the post-reduction cut, each floored as the game does. a.pen / a.ccd / a.critFloorPct and d.postReduction /
// d.reductionMult / d.critTaken are 0 / 1 when absent, and the numbers are then the ones this code gave before.
const cutBy = (x, r) => (r > 0 ? Math.max(1, Math.floor(x * (1 - r))) : x);
// The part of a swing that does not depend on the attacker's crit chance or crit damage (scores, hit chance, the hit
// range and its average non-crit damage, the interval). `cm` / `sumCrit` remember the crit sum of the last crit
// damage multiplier asked for (swingAt); with a damage bonus (crit_chance_damage) the non-crit sum moves with the crit
// chance too, and is kept with it (`cc`).
function swingPre(a, d) {
  let A = buildScore(a.accLevel, a.equipAcc, a.accBonus, a.spiritMod);
  let S = buildScore(a.strLevel, a.equipStr, a.strBonus, a.spiritMod);
  if (a.ammoPenalty) { A = Math.floor(A / 2); S = Math.floor(S / 2); }
  const P = a.pen > 0 ? Math.min(0.95, a.pen) : 0;
  let D, Sd;
  if (P > 0) {
    const k = 1 - P, R = Math.floor((d.equipDef || 0) * k);
    D = buildScore((d.dodgeLevel || 0) * k, R, (d.dodgeBonus || 0) * k, d.spiritMod);
    Sd = buildScore((d.defendLevel || 0) * k, R, (d.defendBonus || 0) * k, d.spiritMod);
  } else {
    D = buildScore(d.dodgeLevel, d.equipDef, d.dodgeBonus, d.spiritMod);
    Sd = buildScore(d.defendLevel, d.equipDef, d.defendBonus, d.spiritMod);
  }
  const maxHit = maxHitFromScore(S) + (a.maxHitBonus || 0);
  let red = reductionFromScore(Sd);
  if (d.reductionMult && d.reductionMult !== 1) red = Math.min(C.REDUCTION_CAP, red * d.reductionMult);
  const raw = C.HIT_BASELINE + C.HIT_SLOPE * (A - D);
  const hit = Math.max(C.HIT_FLOOR, Math.min(C.HIT_CEILING, raw));
  const overflow = Math.max(0, Math.min(C.OVERFLOW_CAP, raw - 1));
  let minHit = Math.max(1, Math.floor(overflow * maxHit));
  if (a.minHitBonus) minHit = Math.min(maxHit, minHit + a.minHitBonus);
  const critFloor = a.critFloorPct > 0 ? Math.min(maxHit, Math.max(minHit, Math.floor(a.critFloorPct * maxHit))) : minHit;
  const post = d.postReduction > 0 ? Math.min(1, d.postReduction) : 0, critTaken = d.critTaken > 0 ? Math.min(1, d.critTaken) : 0;
  const ccd = a.ccd > 0 ? a.ccd : 0;
  const n = Math.max(1, maxHit - minHit + 1);
  let sum = 0;
  if (!ccd) for (let k = minHit; k <= maxHit; k++) sum += cutBy(finalDamage(k, red), post);
  const interval = a.speed * (1 - Math.min(C.VIGOR_REDUCTION_CAP, ((a.vigorScore || 0) + 1) * C.VIGOR_SLOPE)) * (1 - (a.swiftPct || 0) / 100);
  return { A, D, maxHit, minHit, hit, red, n, avgHit: ccd ? NaN : sum / n, interval, cm: NaN, cc: NaN, sumCrit: 0, critFloor, post, critTaken, ccd, land: null, landKey: '', kills: null };
}
// The swing of `pre` (swingPre) at a crit chance and crit damage multiplier: swing(a, d)'s numbers, operation for
// operation (the crit sum is its own accumulator there too).
function swingAt(pre, critChance, critMultPct) {
  if (pre.cm !== critMultPct || (pre.ccd && pre.cc !== critChance)) {
    const bonus = pre.ccd ? 1 + pre.ccd * critChance : 1;
    let sumCrit = 0;
    for (let k = pre.minHit; k <= pre.maxHit; k++) {
      const g = critDamage(Math.max(k, pre.critFloor), critMultPct);
      sumCrit += cutBy(cutBy(finalDamage(pre.ccd ? Math.floor(g * bonus) : g, pre.red), pre.critTaken), pre.post);
    }
    if (pre.ccd) {
      let sum = 0;
      for (let k = pre.minHit; k <= pre.maxHit; k++) sum += cutBy(finalDamage(Math.floor(k * bonus), pre.red), pre.post);
      pre.avgHit = sum / pre.n; pre.cc = critChance;
    }
    pre.cm = critMultPct; pre.sumCrit = sumCrit;
  }
  const avgCrit = pre.sumCrit / pre.n;
  const avgLand = (1 - critChance) * pre.avgHit + critChance * avgCrit;
  // the most one landed swing can deal (resolveAttack at f = max hit: a non-crit, and a crit when one can happen)
  const bonus = pre.ccd ? 1 + pre.ccd * critChance : 1;
  let maxLand = cutBy(finalDamage(pre.ccd ? Math.floor(pre.maxHit * bonus) : pre.maxHit, pre.red), pre.post);
  if (critChance > 0) {
    const g = critDamage(Math.max(pre.maxHit, pre.critFloor), critMultPct);
    maxLand = Math.max(maxLand, cutBy(cutBy(finalDamage(pre.ccd ? Math.floor(g * bonus) : g, pre.red), pre.critTaken), pre.post));
  }
  return { A: pre.A, D: pre.D, maxHit: pre.maxHit, minHit: pre.minHit, maxLand, hitChance: pre.hit, reduction: pre.red, avgPerLand: avgLand, interval: pre.interval, dps: avgLand * pre.hit / pre.interval, pre, critChance, critMultPct };
}
// What one landed swing of `pre` deals at a crit chance and crit damage multiplier, as the game rolls it
// (resolveAttack: the hit k is uniform on minHit..maxHit; a crit, with the crit chance, deals critDamage of it): the
// damages and their chances, { d: [damage…] ascending, q: [chance…] }, the same numbers swingAt averages.
function landDist(pre, critChance, critMultPct) {
  const key = critChance + '|' + critMultPct;
  if (pre.land && pre.landKey === key) return pre.land;
  const bonus = pre.ccd ? 1 + pre.ccd * critChance : 1;
  const acc = new Map(), add = (d, q) => { if (q > 0) acc.set(d, (acc.get(d) || 0) + q); };
  const qn = (1 - critChance) / pre.n, qc = critChance / pre.n;
  for (let k = pre.minHit; k <= pre.maxHit; k++) {
    add(cutBy(finalDamage(pre.ccd ? Math.floor(k * bonus) : k, pre.red), pre.post), qn);
    if (qc > 0) {
      const g = critDamage(Math.max(k, pre.critFloor), critMultPct);
      add(cutBy(cutBy(finalDamage(pre.ccd ? Math.floor(g * bonus) : g, pre.red), pre.critTaken), pre.post), qc);
    }
  }
  const d = [...acc.keys()].sort((x, y) => x - y);
  pre.land = { d, q: d.map(x => acc.get(x)) }; pre.landKey = key; pre.kills = null;
  return pre.land;
}
/**
 * The expected number of swings (hits and misses) of the swing `sw` (swing / swingAt) that take `hp` hit points
 * down: exact for the game's rolls. A kill is the first swing that brings the total landed damage to hp, so the
 * damage of the last swing past hp is lost (the overkill): the count is more than hp ÷ the mean damage of a swing.
 * With E(h) the expected landed swings to deal h: E(h) = 1 + Σ q_d · E(max(0, h − d)), E(0) = 0 (every landed
 * swing deals at least 1: finalDamage, cutBy), and a swing lands with the hit chance, so the answer is E(hp) ÷ hit.
 * hp is taken whole (⌈hp⌉: mob HP is life × LIFE_HP_MULT). Infinity when the swing cannot hit.
 */
export function swingsToKill(sw, hp) {
  const pre = sw && sw.pre;
  if (!pre || !(pre.hit > 0)) return Infinity;
  const H = Math.max(0, Math.ceil(hp));
  if (!H) return 0;
  const land = landDist(pre, sw.critChance || 0, sw.critMultPct);
  let memo = pre.kills;
  if (!memo) memo = pre.kills = new Map();
  let v = memo.get(H);
  if (v !== undefined) return v;
  const d = land.d, q = land.q, m = d.length, E = new Float64Array(H + 1);
  for (let h = 1; h <= H; h++) {
    let e = 1;
    for (let i = 0; i < m; i++) { const r = h - d[i]; if (r <= 0) break; e += q[i] * E[r]; }
    E[h] = e;
  }
  v = E[H] / pre.hit;
  memo.set(H, v);
  return v;
}
/**
 * Expected per-swing numbers for attacker `a` against defender `d`.
 * a: { accLevel, accBonus, strLevel, strBonus, equipAcc, equipStr, spiritMod, speed, vigorScore, swiftPct,
 *      critChance, critMultPct, maxHitBonus, minHitBonus, ammoPenalty }
 * d: { dodgeLevel, dodgeBonus, defendLevel, defendBonus, equipDef, spiritMod }
 */
export function swing(a, d) { return swingAt(swingPre(a, d), a.critChance, a.critMultPct); }

export function createCombatModel({ items, mobTypes, encounters, skilling }) {
  const itemsById = items || {};
  const encById = {};
  for (const e of encounters || []) encById[e.taskId] = e;
  const toolItems = Object.entries(itemsById).filter(([, it]) => it && it.unlockType === 'tool');
  const lvl = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || (s === 'life' ? 10 : 1);
  const owned = (p, bucket, id) => !!(p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);
  // The passives of a loadout's items that the shared combat code applies (SpecialEffects.attackerPassives /
  // defenderPassives over getPassive: every equipped item's special and passives with that effect, the first one's
  // params with each numeric param raised to the largest any of them has), whatever their trigger:
  // { pen, ccd, critFloorPct, postReduction, reductionMult, critTaken } (0, and 1 for reductionMult, when absent).
  // The other specials (extra strikes, cleave, execute, …: onHit / onAttack / onKill / …) run in the server's combat
  // loop, which the client doesn't have (GEAR_TRIGGERED_NOTE); combat leaves them out.
  function itemPassives(lo) {
    const got = {};
    for (const slot of Object.keys(lo)) {
      const it = lo[slot] && itemsById[lo[slot]];
      if (!it) continue;
      for (const sp of [it.special, ...(it.passives || [])]) {
        if (!sp || !PASSIVE_EFFECTS.has(sp.effect)) continue;
        const pr = sp.params || {}, g = got[sp.effect];
        if (!g) { got[sp.effect] = { ...pr }; continue; }
        for (const k of Object.keys(pr)) if (typeof pr[k] === 'number' && (typeof g[k] !== 'number' || pr[k] > g[k])) g[k] = pr[k];
      }
    }
    const v = (e, k) => (got[e] && typeof got[e][k] === 'number' ? got[e][k] : 0);
    return {
      pen: Math.min(0.95, Math.max(0, v('penetration', 'pct'))), ccd: Math.max(0, v('crit_chance_damage', 'pct')), critFloorPct: v('crit_floor', 'floorPct'),
      postReduction: Math.min(1, Math.max(0, v('post_reduction', 'reduction'))), reductionMult: v('defend_reduction_mult', 'mult') || 1, critTaken: v('crit_taken_reduction', 'reduction'),
    };
  }

  // The parts of combatBonus and critSources that read only the unlocks (owned tools, glyphs, tablets), per unlocks
  // object (the game replaces it when an unlock is added, as skilling.xpBonus's cache assumes too). The pet, cape and
  // talent parts are read from the player each call: a handful of field reads, and no key to build.
  const toolCache = new WeakMap(), critCache = new WeakMap(), EMPTY_U = {};
  function toolLevels(p, skill) {
    const u = p.unlocks || EMPTY_U;
    let mp = toolCache.get(u); if (!mp) { mp = new Map(); toolCache.set(u, mp); }
    let t = mp.get(skill);
    if (t === undefined) {
      t = 0;
      for (const [id, it] of toolItems) if ((it.unlockSkill === skill || it.unlockSkill === 'all_skills') && owned(p, 'tools', id)) t += it.ctool ? 2 : 1;
      mp.set(skill, t);
    }
    return t;
  }
  /** Bonus levels for a combat skill (pets, capes, tools, Battle Prowess). */
  function combatBonus(p, skill) {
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
    t += toolLevels(p, skill);
    const tal = skilling ? skilling.talents(p) : null;
    if (tal && tal.effLevel && tal.effLevel[skill]) t += tal.effLevel[skill];
    return t;
  }

  const CRIT_SKILLS = COMBAT_SKILLS.concat(['delve']), CRIT_TOOL_SKILLS = COMBAT_SKILLS.concat(['delve', 'slay', 'vigor']);
  function critSources(p) {
    let f = 0;
    for (const s of CRIT_SKILLS) {
      const pet = p.pets && p.pets[s], cape = p.capes && p.capes[s];
      if (pet) { if (pet.normal >= 1) f++; if (pet.shiny >= 1) f++; }
      if (cape) { if (cape.skillCape) f++; if (cape.trimmedCape) f++; }
    }
    const all = p.pets && p.pets.allSkills;
    if (all) { if (all.normal >= 1) f++; if (all.shiny >= 1) f++; }
    if (p.capes && p.capes.maxCape) f++;
    if (p.capes && p.capes.trimmedMaxCape) f++;
    const u = p.unlocks || EMPTY_U;
    let g = critCache.get(u);
    if (g === undefined) {
      g = 0;
      for (const [id, it] of toolItems) if (owned(p, 'tools', id) && (it.unlockSkill === 'all_skills' || CRIT_TOOL_SKILLS.includes(it.unlockSkill))) g += it.ctool ? 2 : 1;
      for (const b of ['glyphs', 'tablets']) for (const k of Object.keys((p.unlocks && p.unlocks[b]) || {})) if (p.unlocks[b][k]) g++;
      critCache.set(u, g);
    }
    return f + g;
  }

  function loadoutStats(p, loadoutId) {
    const t = { attackSpeed: C.UNARMED_SPEED, attackStyle: C.UNARMED_STYLE, ammo: null };
    for (const k of STAT_KEYS) t[k] = 0;
    const lo = p.equipmentLoadouts && p.equipmentLoadouts[loadoutId];
    if (!lo) return t;
    t.fx = itemPassives(lo);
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

  // The potions in effect in a fight, per queue ('melee' | 'ranged' | 'magic' | 'defensive' | 'spirit'): `potions`
  // when given ({ queue: potionId }: what the simulator chooses to drink), else the head of each of the player's
  // activePotions queues when usePotions (the game: only activePotions[queue][0] counts).
  function potionsInEffect(p, usePotions, potions) {
    if (potions) return potions;
    const out = {};
    if (!usePotions || !p.activePotions) return out;
    for (const q of ['melee', 'ranged', 'magic', 'defensive', 'spirit']) {
      const list = p.activePotions[q];
      if (list && list.length && list[0] && list[0].potionId) out[q] = list[0].potionId;
    }
    return out;
  }
  // Effective levels the combat potions in effect add (Constants.COMBAT_POTION_BOOSTS; EffectiveLevel.potionBonus: a
  // style's acc / str, the defensive potion's dodge / defend). A potion only counts in its own queue.
  function potionBoosts(inEffect) {
    const out = {};
    const map = { melee: ['strike', 'heft'], ranged: ['sight', 'draw'], magic: ['focus', 'surge'], defensive: ['dodge', 'defend'] };
    for (const style in map) {
      const b = inEffect[style] && RULES.COMBAT_POTION_BOOSTS[inEffect[style]];
      if (!b || b.style !== style) continue;
      const [a, d] = map[style], x = style === 'defensive' ? b.dodge : b.acc, y = style === 'defensive' ? b.defend : b.str;
      if (x) out[a] = (out[a] || 0) + x;
      if (y) out[d] = (out[d] || 0) + y;
    }
    return out;
  }

  function bankQty(p, id) { const b = (p.bank || []).find(x => x && x.itemId === id); return b ? b.qty || 0 : 0; }

  /** Your respawn perks, in seconds off a mob's respawn: the Alms tiers and the Ancient and Chaos slates. */
  function respawnReduction(p) {
    const alms = lvl(p, 'alms');
    let red = C.RESPAWN_REDUCTION_ALMS.filter(l => alms >= l).length;
    if (owned(p, 'ancientShards', 'ancient_slate')) red++;
    if (owned(p, 'chaosShards', 'chaos_slate')) red++;
    return red;
  }

  function respawnTime(p, onTask = true) {
    return Math.max(C.MIN_RESPAWN, C.COMBAT_BASE_RESPAWN_TIME - respawnReduction(p)) * (onTask ? 1 : C.COMBAT_OFF_SLAY_RESPAWN_MULT);
  }

  /** Foods the player may eat, best first: [{ itemId, heal, qty }]. */
  function foods(p) {
    const disabled = p.disabledFoods || {};
    return (p.bank || []).filter(b => b && b.qty > 0 && itemsById[b.itemId] && itemsById[b.itemId].healHP && !disabled[b.itemId])
      .map(b => ({ itemId: b.itemId, heal: itemsById[b.itemId].healHP * (1 + unlockCount(p, 'spices') * RULES.SPICE_FOOD_HEAL_BONUS), qty: b.qty })) // Chef's Spices: +20% healed each
      .sort((x, y) => y.heal - x.heal);
  }

  // A fight in layers, so the simulator can keep the parts that don't move (sim/rates.js): the monster (mobCtx,
  // game data only), the player with one loadout (playerCtx: everything fight reads from the player but the
  // collector share), the two swings' parts for that pair (fightPre), then the fight at a collector share (fightCore,
  // the same for both XP toggles) and its XP per kill (fightOut). fight(p, taskId, opts) is the five in a row, and
  // every number is worked out with the operations, in the order, of the single function this used to be.
  const mobMemo = new Map();
  function mobCtx(taskId) {
    const enc = encById[taskId];
    const mobTypeId = enc && enc.mobs && enc.mobs[0] && enc.mobs[0].mobType;
    const mob = mobTypes && mobTypes[mobTypeId];
    if (!mob) return null;
    let mc = mobMemo.get(taskId);
    if (mc && mc.enc === enc && mc.mob === mob) return mc;
    const mobStyle = STYLE_MAP[mob.attackStyle] || STYLE_MAP.slash;
    const att = {
      accLevel: mob[mobStyle.acc], accBonus: 0, strLevel: mob[mobStyle.str], strBonus: 0,
      equipAcc: mob[mobStyle.accBonus] || 0, equipStr: mob[mobStyle.strBonus] || 0, spiritMod: 1,
      speed: mob.attackSpeed || 4, vigorScore: mob.vigor || 0, swiftPct: 0,
      critChance: Math.min(1, (C.CRIT_BASE_CHANCE_PCT + C.MOB_CRIT_CHANCE_PER_SLAY_LEVEL * (mob.slayLevel || 0)) / 100),
      critMultPct: C.CRIT_BASE_DAMAGE_MULT_PCT + C.MOB_CRIT_DAMAGE_PER_SLAY_LEVEL * (mob.slayLevel || 0),
    };
    const mobHP = (mob.life || 1) * C.LIFE_HP_MULT;
    mc = {
      taskId, enc, mobTypeId, mob, mobStyle, att, mobHP,
      chosenXp: Math.round(C.COMBAT_XP_CHOSEN_MULTIPLIER * mobHP), lifeXp: Math.round(C.COMBAT_XP_LIFE_MULTIPLIER * mobHP),
      secondaryXp: Math.round(C.COMBAT_XP_SECONDARY_MULTIPLIER * mobHP),
    };
    mobMemo.set(taskId, mc);
    return mc;
  }

  // The monster of `mc` with its combat levels × k (a dungeon's corrupted monsters: raids.json, "its stats x1.25 … or
  // x1.50"). What "stats" covers and how it rounds is not in the client (CORRUPT_STATS_NOTE): taken as the ten combat
  // levels, rounded up as the Life level is seen to be. Not kept in mobMemo.
  function scaledMob(mc, k) {
    const mob = { ...mc.mob };
    for (const s of COMBAT_SKILLS) if (mob[s] != null) mob[s] = Math.ceil(mob[s] * k - 1e-9);
    const st = mc.mobStyle;
    const att = { ...mc.att, accLevel: mob[st.acc], strLevel: mob[st.str] };
    return { ...mc, mob, att, mobHP: (mob.life || 1) * C.LIFE_HP_MULT };
  }

  // Everything fight reads from player p for one loadout, except the collector share (p.collectionsCount /
  // collectionsTotal), which enters the crit chance, the crit damage and the XP bonuses later (fightCore, fightOut).
  // noAmmo: false (the worn ammunition counts while the bank holds some), true (the fight with the ammunition slot
  // empty) or 'plan' (the worn ammunition counts whatever the bank holds: the plan supplies it, sim/rates.js).
  function playerCtx(p, loadoutId, usePotions, noAmmo, onTask, potions, bonusMemo) {
    let ls = loadoutStats(p, loadoutId);
    const style = resolveStyle(ls.attackStyle, loadoutId);
    const sm = STYLE_MAP[style];
    const inEffect = potionsInEffect(p, usePotions, potions);
    const pot = potionBoosts(inEffect);
    // a spirit potion in effect: one charge restores spiritPotionRestore(mult, max Spirit, flat) (Constants)
    const SP = inEffect.spirit && RULES.SPIRIT_POTION_LOOKUP[inEffect.spirit];
    const spiritPot = SP ? { id: inEffect.spirit, restore: RULES.spiritPotionRestore(SP.restoreMultiplier, p.maxSpirit || 0, SP.restoreFlat) } : null;
    const tal = skilling ? skilling.talents(p) : {};
    const crit = critSources(p);
    const sh = shardEffects(p), gl = globeBonuses(p); // slates: crit; Globes of Skills: min/max hit, crit damage
    const ammoQty = bankQty(p, ls.ammo);
    // Only a style that takes ammunition has the penalty. A stack that has run out leaves the slot empty (the client's
    // patch note: the next lower tier is put in, or nothing), so ammunition that does not count gives no bonus either.
    const worn = !!(sm.ammo && ls.ammo && itemsById[ls.ammo] && itemsById[ls.ammo].ammoType === sm.ammo);
    const hasAmmo = !sm.ammo || (noAmmo === 'plan' ? worn : !noAmmo && worn && ammoQty > 0);
    const ammoId = sm.ammo && hasAmmo ? ls.ammo : null;
    if (worn && !hasAmmo) {
      const it = itemsById[ls.ammo];
      ls = { ...ls, ammo: null };
      for (const k of STAT_KEYS) if (it[k]) ls[k] -= it[k];
    }
    // Spirit modifier (game: spiritModifier): 1 + min(40%, 10% + 2.5% per source) while you have Spirit. Sources: Spirit
    // pet, shiny pet, cape, trimmed cape, max cape, trimmed max cape, all-skills pet and its shiny.
    const sp = (p.pets && p.pets.spirit) || {}, sc = (p.capes && p.capes.spirit) || {}, ap = (p.pets && p.pets.allSkills) || {};
    const spiritSources = (sp.normal >= 1 ? 1 : 0) + (sp.shiny >= 1 ? 1 : 0) + (sc.skillCape ? 1 : 0) + (sc.trimmedCape ? 1 : 0) + (p.capes && p.capes.maxCape ? 1 : 0) + (p.capes && p.capes.trimmedMaxCape ? 1 : 0) + (ap.normal >= 1 ? 1 : 0) + (ap.shiny >= 1 ? 1 : 0);
    const spiritOn = 1 + Math.min(0.4, 0.1 + 0.025 * spiritSources);
    const spiritMod = (p.spiritPoints == null || p.spiritPoints > 0) ? spiritOn : 1;
    const att = {
      accLevel: lvl(p, sm.acc), accBonus: combatBonus(p, sm.acc) + (pot[sm.acc] || 0),
      strLevel: lvl(p, sm.str), strBonus: combatBonus(p, sm.str) + (pot[sm.str] || 0),
      equipAcc: ls[sm.accBonus] || 0, equipStr: ls[sm.strBonus] || 0, spiritMod,
      speed: ls.attackSpeed, vigorScore: lvl(p, 'vigor') + combatBonus(p, 'vigor'), swiftPct: tal.attackSpeedPct || 0,
      maxHitBonus: (tal.maxHit || 0) + gl.maxHit, minHitBonus: (tal.minHit || 0) + gl.minHit, ammoPenalty: !hasAmmo,
    };
    const fx = ls.fx;
    if (fx) { if (fx.pen) att.pen = fx.pen; if (fx.ccd) att.ccd = fx.ccd; if (fx.critFloorPct) att.critFloorPct = fx.critFloorPct; }
    // Food: damage beyond passive regen must be eaten back (auto-eat keeps HP above the threshold).
    const food = foods(p);
    const avgHeal = food.length ? food[0].heal : 0;
    // (bonusMemo: a caller's Map for this same player, so that many fights of one player work the parts out once)
    const bonusParts = bonusMemo || new Map();
    return {
      loadoutId, ls, style, sm, hasAmmo, ammoId, ammoQty, spiritMod, spiritOn, att, fx: fx || null,
      // crit chance = min(1, cc0 + share × 10 / 100); crit damage = cm0 + share × 10 + cmSh + cmGl (fightCore)
      cc0: (C.CRIT_BASE_CHANCE_PCT + C.CRIT_CHANCE_PER_SOURCE_PCT * crit + sh.critChance) / 100 + (tal.critChancePct || 0) / 100,
      cm0: C.CRIT_BASE_DAMAGE_MULT_PCT + C.CRIT_DAMAGE_PER_SOURCE_PCT * crit + (tal.critDamagePct || 0), cmSh: sh.critDamage, cmGl: gl.critDamagePct,
      dodgeLevel: lvl(p, 'dodge'), dodgeBonus: combatBonus(p, 'dodge') + (pot.dodge || 0),
      defendLevel: lvl(p, 'defend'), defendBonus: combatBonus(p, 'defend') + (pot.defend || 0),
      maxSpirit: p.maxSpirit, conduits: unlockCount(p, 'conduits'), spiritPot, inEffect,
      playerHP: C.LIFE_HP_MULT * (lvl(p, 'life') + combatBonus(p, 'life')),
      respawn: respawnTime(p, onTask),
      // Corrupted mobs (1% base, +1% per Corruptor's Idol, +1% per slate; slay tasks only) pay the Slay and Spirit XP
      // again and 2 extra loot rolls.
      corrupt: onTask ? corruptionChance(p) : 0,
      avgHeal, totalFood: food.reduce((s, f) => s + f.qty, 0),
      // How many kills before you die: HP doesn't come back during a task, so it's your HP plus all the healing you carry.
      totalHeal: food.reduce((s, f) => s + f.qty * f.heal, 0),
      // Danger: can the mob take the player from full HP to 0 within one kill even with eating every 5s?
      eatHps: avgHeal / Math.max(1, C.FOOD_AUTO_EAT_COOLDOWN_S - unlockCount(p, 'hotsauces') * RULES.HOT_SAUCE_EAT_COOLDOWN_REDUCTION_S), // Hot Sauce: -0.25s each
      // the XP bonus of a skill, less its collector term (skilling.xpBonusParts), worked out when first asked for
      bonusOf: s => { let b = bonusParts.get(s); if (b === undefined) bonusParts.set(s, b = skilling ? skilling.xpBonusParts(p, s) : null); return b; },
    };
  }

  function fightPre(pc, mc) {
    const mob = mc.mob;
    const mobDef = { dodgeLevel: mob.dodge, dodgeBonus: 0, defendLevel: mob.defend, defendBonus: 0, equipDef: mob[pc.sm.defBonus] || 0, spiritMod: 1 };
    const playerDef = {
      dodgeLevel: pc.dodgeLevel, dodgeBonus: pc.dodgeBonus, defendLevel: pc.defendLevel, defendBonus: pc.defendBonus,
      equipDef: pc.ls[mc.mobStyle.defBonus] || 0, spiritMod: pc.spiritMod,
    };
    if (pc.fx) { if (pc.fx.postReduction) playerDef.postReduction = pc.fx.postReduction; if (pc.fx.reductionMult !== 1) playerDef.reductionMult = pc.fx.reductionMult; if (pc.fx.critTaken) playerDef.critTaken = pc.fx.critTaken; }
    return { mobDef, playerDef, player: swingPre(pc.att, mobDef), mob: swingAt(swingPre(mc.att, playerDef), mc.att.critChance, mc.att.critMultPct) };
  }

  // The fight of pc against mc at collector share `share`: all of it but the XP (which depends on the XP toggle).
  function fightCore(pc, mc, pre, share) {
    const critChance = Math.min(1, pc.cc0 + share * C.COLLECTOR_MAX_CRIT_CHANCE_PCT / 100);
    const critMultPct = pc.cm0 + share * C.COLLECTOR_MAX_CRIT_DAMAGE_PCT + pc.cmSh + pc.cmGl;
    let pSwing = swingAt(pre.player, critChance, critMultPct), mSwing = pre.mob;
    // Spirit: each attack drains 2 and each hit taken 1; a kill restores 10% of max Spirit (min 3), +10% and +3 per
    // Spirit Conduit. If a fight drains more than a kill restores, Spirit runs out for part of the time and the
    // Spirit modifier (×1.1 on your attack and defence scores) only applies for that share.
    // A spirit potion in effect (Calm / Serene / Tranquil) fires a charge whenever Spirit drops below 10% of max
    // (SPIRIT_POTION_AUTO_THRESHOLD), so Spirit never runs out while it lasts: the modifier holds all the time and the
    // deficit (drain − regen per kill) is paid in charges, each restoring its amount, or at most the room left above
    // the threshold (Spirit can't go over max): spiritChargesPerKill = deficit / min(restore, max × (1 − 10%)).
    let spiritChargesPerKill = 0;
    if (pc.spiritMod > 1 && pc.maxSpirit > 0 && isFinite(pSwing.dps) && pSwing.dps > 0) {
      const ttk0 = swingsToKill(pSwing, mc.mobHP) * pSwing.interval;
      const drain = 2 * ttk0 / Math.max(0.5, pSwing.interval) + ttk0 / Math.max(0.5, mSwing.interval) * (mSwing.hitChance || 0);
      const nc = pc.conduits;
      // Constants.spiritRegenOnKill(max, 0.1 per conduit, 3 per conduit) = max(3 + min, ⌊max × min(10% + pct, 1)⌋)
      const regen = Math.max(3 + 3 * nc, Math.floor(pc.maxSpirit * Math.min(0.1 + 0.1 * nc, 1)));
      const frac = drain > 0 ? Math.min(1, regen / drain) : 1;
      const room = pc.spiritPot ? Math.min(pc.spiritPot.restore, pc.maxSpirit * (1 - RULES.SPIRIT_POTION_AUTO_THRESHOLD)) : 0;
      if (frac < 1 && room > 0) spiritChargesPerKill = (drain - regen) / room;
      else if (frac < 1) {
        const mod = 1 + (pc.spiritMod - 1) * frac;
        pSwing = swing({ ...pc.att, critChance, critMultPct, spiritMod: mod }, pre.mobDef);
        mSwing = swing(mc.att, { ...pre.playerDef, spiritMod: mod });
      }
    }
    const mobHP = mc.mobHP, playerHP = pc.playerHP;
    // the kill takes swingsToKill swings (exact: the last swing's damage past the monster's HP is lost), an interval each
    const ttk = pSwing.dps > 0 ? swingsToKill(pSwing, mobHP) * pSwing.interval : Infinity;
    const dmgPerKill = mSwing.dps * ttk;
    const secPerKill = (ttk + pc.respawn) * killFactor;
    const avgHeal = pc.avgHeal;
    // No passive healing during fights (your recorded fights: ~0.5 food eaten per kill on Feeble slimes).
    const foodPerKill = avgHeal > 0 ? dmgPerKill / avgHeal : 0;
    const maxKills = dmgPerKill > 0 ? Math.floor((playerHP * 0.9 + pc.totalHeal) / dmgPerKill) : Infinity;
    // Safe needs: no burst (two max hits in a row can't kill from full), sustainable damage, and enough food for ~10 kills.
    // Burst: two of the monster's hardest landed swings in a row (after your defence's reduction, its crit and your
    // gear's damage cuts: swingAt's maxLand, resolveAttack's numbers) can't kill you from full HP.
    const noBurst = mSwing.hitChance === 0 || mSwing.maxLand * 2 < playerHP;
    const sustainable = dmgPerKill < playerHP * 0.7 || (avgHeal > 0 && mSwing.dps < pc.eatHps);
    const fed = foodPerKill === 0 || pc.totalFood >= foodPerKill * 10;
    // Food on hand doesn't decide whether a fight is doable (food can be made; gear and plans shouldn't drop combat
    // when the bank runs low). Running out mid-task is checked per task (maxKills) where tasks are valued.
    const safe = noBurst && sustainable;
    const risk = !noBurst ? 'burst' : !sustainable ? 'damage' : !fed ? 'food' : null;
    // your attacks per kill (a combat potion's charges are attacks: rules.js COMBAT_POTION_BOOSTS)
    const attacksPerKill = isFinite(ttk) ? ttk / Math.max(0.5, pSwing.interval) : Infinity;
    // the monster's attacks on you per kill, hits and misses (a defend potion's charges: Steven, 7 Dec 2026, "being
    // attacked uses defend potion charges"; DEFEND_DRAIN_NOTE)
    const mobAttacksPerKill = isFinite(ttk) ? ttk / Math.max(0.5, mSwing.interval) : Infinity;
    return { pSwing, mSwing, ttk, dmgPerKill, secPerKill, killsPerHour: isFinite(secPerKill) ? 3600 / secPerKill : 0, foodPerKill, maxKills, safe, fed, risk, attacksPerKill, mobAttacksPerKill, spiritChargesPerKill };
  }

  // The fight's result with XP toggle `xpToggle`; xpShare is the collector share as the XP bonus counts it
  // (skilling.collector).
  function fightOut(pc, mc, core, xpToggle, xpShare) {
    const sm = pc.sm, mob = mc.mob;
    const secondary = xpToggle === 'accuracy' ? 'dodge' : 'defend';
    const chosen = xpToggle === 'accuracy' ? sm.acc : sm.str;
    const bonus = s => 1 + (skilling ? skilling.xpBonusFrom(pc.bonusOf(s), xpShare) : 0);
    const xpPerKill = {};
    const addXp = (s, v) => { if (v) xpPerKill[s] = (xpPerKill[s] || 0) + v * bonus(s); };
    addXp(chosen, mc.chosenXp);
    addXp('life', mc.lifeXp);
    addXp(secondary, mc.secondaryXp);
    addXp('spirit', (mob.spiritXPOnKill || 0) * (1 + pc.corrupt));
    addXp('slay', (mob.slayXPOnKill || 0) * (1 + pc.corrupt));
    return {
      taskId: mc.taskId, mobTypeId: mc.mobTypeId, name: mc.enc.name, loadoutId: pc.loadoutId, style: pc.style, xpToggle,
      player: core.pSwing, mob: core.mSwing, mobHP: mc.mobHP, playerHP: pc.playerHP, ttk: core.ttk, respawn: pc.respawn, secPerKill: core.secPerKill,
      killsPerHour: core.killsPerHour,
      xpPerKill, dmgPerKill: core.dmgPerKill, foodPerKill: core.foodPerKill, totalFood: pc.totalFood, totalHeal: pc.totalHeal, maxKills: core.maxKills,
      safe: core.safe, fed: core.fed, risk: core.risk, hasAmmo: pc.hasAmmo, ammoId: pc.ammoId, corrupt: pc.corrupt,
      attacksPerKill: core.attacksPerKill, mobAttacksPerKill: core.mobAttacksPerKill, spiritChargesPerKill: core.spiritChargesPerKill, potions: pc.inEffect,
    };
  }
  const usesPotions = p => !(p.combatPotionUse && p.combatPotionUse.combat === false);
  // the collector share as fight reads it, and as the XP bonus does (skilling.collector, clamped to 0..1)
  const shareOf = p => (p.collectionsTotal > 0 ? (p.collectionsCount || 0) / p.collectionsTotal : 0);
  const xpShareOf = p => (skilling ? skilling.collector(p) : 0);

  /**
   * One fight against an encounter's mob.
   * opts: { loadoutId, xpToggle: 'accuracy'|'strength', usePotions, onTask, potions: { queue: potionId } (the potions
   * in effect, instead of the player's active ones), bonusMemo: a Map the caller keeps for this player object alone
   * (the XP bonus parts by skill, which read the player and nothing of the fight) }
   */
  function fight(p, taskId, opts = {}) {
    const mc = mobCtx(taskId);
    if (!mc) return null;
    const auto = (p.autoLoadouts && p.autoLoadouts[taskId]) || {};
    const loadoutId = opts.loadoutId || auto.loadoutStyle || p.equippedLoadout || 'melee_1';
    const xpToggle = opts.xpToggle || auto.xpToggle || 'strength';
    const pc = playerCtx(p, loadoutId, opts.usePotions != null ? opts.usePotions : usesPotions(p), !!opts.noAmmo, opts.onTask !== false, opts.potions || null, opts.bonusMemo || null);
    return fightOut(pc, mc, fightCore(pc, mc, fightPre(pc, mc), shareOf(p)), xpToggle, xpShareOf(p));
  }

  /**
   * The two swings of the fight in each Spirit state, for a swing by swing run of it (core/dungeon.js). A monster has
   * Spirit like a player: its Spirit level is its Spirit points, a swing costs the attacker 2 and a damaging hit costs
   * the defender 1, and while it has any, its scores carry the base Spirit modifier (SPIRIT_BASE_MODIFIER, no
   * sources). Seen in the owner's Feeble Dungeon run of 8 Dec 2026 (one run: 296 of 296 monster Spirit values and 313
   * of 313 player values follow these rules, and the server's own max hit for a monster drops by one when its Spirit
   * reaches 0); the shared CombatMath takes a Spirit modifier for the attacker and for the defender alike.
   * → { playerHP, mobHP, maxSpirit, mobSpirit, spiritOnKill, critChance, critMultPct,
   *     player[ps][ms], mob[ms][ps] } with ps / ms = 1 while that side has Spirit, else 0; each swing is
   *     { hit, interval, maxHit, d: [damage…], q: [chance of each, given it lands] }.
   * opts: loadoutId, usePotions, potions, noAmmo, planAmmo (fightSetup's: the worn ammunition counts whatever the bank
   * holds).
   */
  // The inputs of a duel: the two sides as the swings read them. `sig` names them all (every number duel's answer is
  // worked out from: the attacker and defender numbers of both swings, the crit chance and damage, the Spirit
  // modifiers, HP and Spirit of both, the kill's Spirit, the ammunition fired), so two duels with one sig are the
  // same duel: core/dungeon.js keeps a dungeon's sampled runs by it.
  function duelIn(p, taskId, opts) {
    let mc = mobCtx(taskId);
    if (!mc) return null;
    if (opts.scale && opts.scale !== 1) mc = scaledMob(mc, opts.scale);
    const loadoutId = opts.loadoutId || p.equippedLoadout || 'melee_1';
    const pc = playerCtx(p, loadoutId, opts.usePotions != null ? opts.usePotions : usesPotions(p), opts.planAmmo ? 'plan' : !!opts.noAmmo, false, opts.potions || null, null);
    const pre = fightPre(pc, mc), share = shareOf(p);
    const critChance = Math.min(1, pc.cc0 + share * C.COLLECTOR_MAX_CRIT_CHANCE_PCT / 100);
    const critMultPct = pc.cm0 + share * C.COLLECTOR_MAX_CRIT_DAMAGE_PCT + pc.cmSh + pc.cmGl;
    const pMods = [1, pc.spiritOn], mMods = [1, C.SPIRIT_BASE_MODIFIER];
    const nc = pc.conduits, maxSpirit = p.maxSpirit || 0, mobSpirit = mc.mob.spirit || 0;
    const spiritOnKill = Math.max(3 + 3 * nc, Math.floor(maxSpirit * Math.min(0.1 + 0.1 * nc, 1)));
    return { loadoutId, pc, mc, pre, critChance, critMultPct, pMods, mMods, maxSpirit, mobSpirit, spiritOnKill };
  }
  const sigNum = (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v);
  /** A duel's inputs as one string and the ammunition it fires (duelIn), without working its swings out; null as duel. */
  function duelSig(p, taskId, opts = {}) {
    const x = duelIn(p, taskId, opts);
    if (!x) return null;
    const ammoId = x.pc.ammoId || null;
    return { ammoId, sig: JSON.stringify([x.pc.att, x.pre.mobDef, x.mc.att, x.pre.playerDef, x.critChance, x.critMultPct, x.pMods, x.mMods, x.pc.playerHP, x.mc.mobHP, x.maxSpirit, x.mobSpirit, x.spiritOnKill, ammoId], sigNum) };
  }
  function duel(p, taskId, opts = {}) {
    const x = duelIn(p, taskId, opts);
    if (!x) return null;
    const { pc, mc, pre, critChance, critMultPct, pMods, mMods } = x;
    // (crit: also the damage of a landed crit, for a boss's first swing; the swing's own distribution is asked for
    // last, so the one kept on `pre` is the one the kill time reads)
    const one = (sw, cc, cm, crit = false) => {
      const c = crit ? landDist(sw.pre, 1, cm) : null, l = landDist(sw.pre, cc, cm);
      const o = { hit: sw.hitChance, interval: sw.interval, maxHit: sw.maxHit, d: l.d, q: l.q };
      if (c) { o.dCrit = c.d; o.qCrit = c.q; }
      return o;
    };
    const player = [0, 1].map(ps => [0, 1].map(ms => one(swing({ ...pc.att, critChance, critMultPct, spiritMod: pMods[ps] }, { ...pre.mobDef, spiritMod: mMods[ms] }), critChance, critMultPct)));
    const mob = [0, 1].map(ms => [0, 1].map(ps => one(swing({ ...mc.att, spiritMod: mMods[ms] }, { ...pre.playerDef, spiritMod: pMods[ps] }), mc.att.critChance, mc.att.critMultPct, true)));
    // (ammoId: the ammunition the swings fire: the worn one when it counts, playerCtx; null with none)
    return { loadoutId: x.loadoutId, ammoId: pc.ammoId || null, playerHP: pc.playerHP, mobHP: mc.mobHP, maxSpirit: x.maxSpirit, mobSpirit: x.mobSpirit,
      spiritOnKill: x.spiritOnKill, critChance, critMultPct, player, mob };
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
  // The combat loadouts fightOptions tries, in its order.
  function loadoutIds(p) {
    const ids = Object.keys(p.equipmentLoadouts || {}).filter(id => /^(melee|range|magic)_/.test(id) && p.equipmentLoadouts[id] && p.equipmentLoadouts[id].mainhand);
    return ids.length ? ids : [p.equippedLoadout || 'melee_1'];
  }
  const XP_TOGGLES = ['strength', 'accuracy'];
  /**
   * fightOptions' part for one loadout, with everything it reads from player p but the collector share worked out once
   * (playerCtx, and fightPre per monster): { loadoutId, style, options(taskId, share, xpShare, weightOf) }. options
   * returns what fightOptions lists for this loadout against the monster at those collector shares (0, 1 or 2 fights,
   * 'strength' then 'accuracy', each with its score); the last answer per monster is kept, so asking again at the same
   * shares (and kill factor) returns the same array. p must not change afterwards (the simulator's players don't).
   * potions: { queue: potionId }, the potions in effect instead of the player's active ones (as fight's opts.potions).
   * planAmmo: the ammunition the loadout wears counts whatever the bank holds (each fight names it, `ammoId`, and
   * uses one per attack, attacksPerKill), and a loadout that wears none fights at the penalty: the plan supplies the
   * ammunition as it does potions (sim/rates.js). planAmmo 'both': a loadout that fires also lists, after those, the
   * fights of the same set with the ammunition slot empty (ammoId null).
   */
  function fightSetup(p, loadoutId, potions, planAmmo) {
    const pc = playerCtx(p, loadoutId, usesPotions(p), planAmmo ? 'plan' : false, true, potions || null);
    let pcNoAmmo = null;
    const byMob = new Map(), NONE = [];
    const ammoStyle = !!(STYLE_MAP[pc.style] && STYLE_MAP[pc.style].ammo);
    function make(mc, e, share, xpShare, weightOf) {
      const out = [];
      const put = (use, core) => {
        for (const xpToggle of XP_TOGGLES) {
          const f = fightOut(use, mc, core, xpToggle, xpShare);
          f.score = Object.entries(f.xpPerKill).reduce((s, [sk, v]) => s + v * (weightOf ? weightOf(sk) : 1), 0) * f.killsPerHour;
          out.push(f);
        }
      };
      const bare = () => {
        const use = pcNoAmmo || (pcNoAmmo = playerCtx(p, loadoutId, usesPotions(p), true, true, potions || null));
        const core = fightCore(use, mc, e.preNoAmmo || (e.preNoAmmo = fightPre(use, mc)), share);
        if (core.safe && isFinite(core.ttk)) put(use, core);
      };
      const core = fightCore(pc, mc, e.pre || (e.pre = fightPre(pc, mc)), share);
      if (core.safe && isFinite(core.ttk)) {
        // not enough ammo for a whole task (~60 kills)? then judge it as the game would fight once ammo runs out
        // (not the plan's: it supplies the ammunition)
        if (!planAmmo && ammoStyle && pc.hasAmmo && pc.ammoQty < core.ttk / Math.max(0.5, core.pSwing.interval) * 60) bare();
        else put(pc, core);
      }
      // planAmmo 'both': the same set with the ammunition slot empty, after the fights that fire
      if (planAmmo === 'both' && pc.ammoId) bare();
      return out.length ? out : NONE;
    }
    function options(taskId, share, xpShare, weightOf) {
      const mc = mobCtx(taskId);
      if (!mc) return NONE;
      let e = byMob.get(taskId);
      if (!e || e.mc !== mc) byMob.set(taskId, e = { mc, pre: null, preNoAmmo: null, share: NaN, xpShare: NaN, kf: NaN, w: null, out: NONE });
      if (e.share !== share || e.xpShare !== xpShare || e.kf !== killFactor || e.w !== (weightOf || null)) {
        e.out = make(mc, e, share, xpShare, weightOf);
        e.share = share; e.xpShare = xpShare; e.kf = killFactor; e.w = weightOf || null;
      }
      return e.out;
    }
    return { loadoutId, style: pc.style, options };
  }
  /**
   * What decides whether one loadout's fights can be beaten by another's on every monster (sim/rates.js prunes with
   * it): { style, speed, ammo, acc, str, def: [5], fx: [penetration, crit_chance_damage, crit floor, post reduction,
   * reduction mult, crit-taken cut] } (itemPassives; each only helps its wearer as it grows: a lower defender score,
   * a larger damage bonus, a higher crit floor, larger cuts on the damage taken). Loadout A is at least as good as B against every monster, at every
   * state, when they have the same resolved style, attack speed and ammunition (item and whether it counts), and A's
   * attack bonus, strength bonus, each of its five defence bonuses and each passive are ≥ B's: then A's attack and strength scores
   * are ≥ B's and its dodge and defend scores too against whatever the monster attacks with, so (swing, fightCore) its
   * hit chance, hit range and damage per second are ≥ B's and the monster's are ≤, its Spirit lasts at least as long,
   * its kill time and damage taken are ≤ B's (so it is safe whenever B is, and falls back to fighting without ammo only
   * when B does), and its kills per hour are ≥ B's. The XP per kill is the same (same style, so the same skills), so
   * its score is ≥ B's too. Every operation on the way is monotone in floating point as well (sums of whole damages
   * are exact), so this holds for the numbers as computed, not just in exact arithmetic.
   */
  function loadoutProfile(p, loadoutId) {
    const ls = loadoutStats(p, loadoutId), style = resolveStyle(ls.attackStyle, loadoutId), sm = STYLE_MAP[style];
    const ammo = sm.ammo ? (ls.ammo && itemsById[ls.ammo] && itemsById[ls.ammo].ammoType === sm.ammo ? ls.ammo : '') : null;
    const fx = ls.fx || {};
    return { style, speed: ls.attackSpeed, ammo, acc: ls[sm.accBonus] || 0, str: ls[sm.strBonus] || 0, def: ['stabDefense', 'slashDefense', 'crushDefense', 'rangeDefense', 'magicDefense'].map(k => ls[k] || 0),
      fx: [fx.pen || 0, fx.ccd || 0, fx.critFloorPct || 0, fx.postReduction || 0, fx.reductionMult || 1, fx.critTaken || 0] };
  }
  /**
   * Every safe fight against this monster: one per combat loadout (melee_/range_/magic_ with a mainhand; else the
   * equipped one) and XP toggle ('strength', then 'accuracy'), in that order, each with its score = Σ XP per kill ×
   * weightOf(skill) (1 without weightOf) × kills per hour. A ranged/magic fight without ammo for a whole task (~60
   * kills) is judged as the game fights once the ammo runs out. potions: as fightSetup's. planAmmo: the plan's
   * supply (fightSetup's 'both': every loadout that fires lists its fights with and without its ammunition).
   */
  function fightOptions(p, taskId, weightOf, potions, planAmmo) {
    const out = [], share = shareOf(p), xpShare = xpShareOf(p);
    for (const id of loadoutIds(p)) for (const f of fightSetup(p, id, potions, planAmmo ? 'both' : false).options(taskId, share, xpShare, weightOf)) out.push(f);
    return out;
  }
  function bestFightRaw(p, taskId, weightOf) {
    let best = null;
    for (const f of fightOptions(p, taskId, weightOf)) if (!best || f.score > best.score) best = f;
    return best;
  }

  return { setKillFactor, getKillFactor: () => killFactor, fight, duel, duelSig, fightOptions, fightSetup, loadoutIds, loadoutProfile, bestFight, combatBonus, critSources, loadoutStats, respawnTime, respawnReduction, foods, encById };
}
