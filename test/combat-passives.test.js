// Item passives in combat.js against the game's own combat code. The oracle below is the game's shared
// CombatMath.computeAttack and resolveAttack (client build bb1d2538), transcribed line for line, with the random draws
// replaced by their exact expectation: resolveAttack rolls to hit, then f uniform on [minHitFloor, maxHit], then a crit
// with chance critChance. Spirit is off on both sides (spiritMod 1), as the oracle's buildScore without Spirit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swing } from '../src/core/combat.js';

const K = {
  SKILL_MULT: 2, HIT_BASELINE: 0.6, HIT_SLOPE: 0.003, HIT_FLOOR: 0.1, HIT_CEILING: 1, OVERFLOW_CAP: 0.5,
  MAX_HIT_BASE: 2, MAX_HIT_DIVISOR: 5, REDUCTION_DIVISOR: 10, REDUCTION_CAP: 0.75, VIGOR_SLOPE: 0.0025, VIGOR_REDUCTION_CAP: 0.5,
};
const buildScore = (e, t, a) => Math.floor(K.SKILL_MULT * ((e || 0) + (a || 0)) * 1) + (t || 0);
const maxHit = e => K.MAX_HIT_BASE + Math.floor((e || 0) / K.MAX_HIT_DIVISOR);
const damageReduction = e => Math.min(K.REDUCTION_CAP, Math.floor(e / K.REDUCTION_DIVISOR) / 100);
const finalDamage = (e, t) => Math.max(1, Math.ceil(e * (1 - t)));
const critDamage = (e, t) => Math.max(e + 1, Math.floor(e * t / 100));
function hitChanceFromScores(e, t) { const a = K.HIT_BASELINE + K.HIT_SLOPE * ((e || 0) - (t || 0)); return { chance: Math.max(K.HIT_FLOOR, Math.min(K.HIT_CEILING, a)), overflow: Math.max(0, Math.min(K.OVERFLOW_CAP, a - 1)) }; }
const minHitFloor = (e, t) => Math.max(1, Math.floor((e || 0) * t));

// computeAttack(c, u) with c the attacker, u the defender (the fields the game reads)
function computeAttack(c, u) {
  const f = buildScore(c.acc.level, c.acc.equipBonus, c.acc.bonuses), v = buildScore(c.str.level, c.str.equipBonus, c.str.bonuses);
  const g = maxHit(v), w = c.critChance, S = c.critDamageMult;
  const P = Math.min(0.95, Math.max(0, c.penetration || 0)), A = 1 - P, R = Math.floor((u.dodge.equipBonus || 0) * A);
  const D = buildScore(u.dodge.level * A, R, (u.dodge.bonuses || 0) * A), H = buildScore(u.defend.level * A, R, (u.defend.bonuses || 0) * A);
  let W = damageReduction(H);
  const X = u.reductionMult || 0;
  if (X && X !== 1) W = Math.min(K.REDUCTION_CAP, W * X);
  const Y = Math.max(0, c.critChanceDamagePct || 0) * w, se = Math.min(1, Math.max(0, u.postReduction || 0));
  const ee = hitChanceFromScores(f, D), U = minHitFloor(ee.overflow, g);
  const j = c.critFloorPct || 0, $ = j > 0 ? Math.min(g, Math.max(U, Math.floor(j * g))) : U;
  const Z = Math.min(1, Math.max(0, u.critTakenReduction || 0));
  return { maxHit: g, hitChance: ee.chance, minHitFloor: U, critFloor: $, critTakenReduction: Z, postReduction: se, damageBonus: Y, reduction: W, critChance: w, critDamageMult: S };
}
// resolveAttack's damage for a landed swing with roll f and crit flag v
function landed(h, f, v) {
  if (v && h.critFloor > f) f = h.critFloor;
  let g = v ? critDamage(f, h.critDamageMult) : f;
  if (h.damageBonus > 0) g = Math.floor(g * (1 + h.damageBonus));
  let C = finalDamage(g, h.reduction);
  if (v && h.critTakenReduction > 0) C = Math.max(1, Math.floor(C * (1 - h.critTakenReduction)));
  if (h.postReduction > 0) C = Math.max(1, Math.floor(C * (1 - h.postReduction)));
  return C;
}
function expectedPerSwing(c, u) {
  const h = computeAttack(c, u), m = h.minHitFloor || 1, n = h.maxHit - m + 1;
  let e = 0;
  for (let f = m; f <= h.maxHit; f++) e += (1 - h.critChance) * landed(h, f, false) + h.critChance * landed(h, f, true);
  return h.hitChance * e / n;
}

// the same fight in combat.js's terms: swing(a, d).avgPerLand × hitChance
function ours(c, u) {
  const s = swing({
    accLevel: c.acc.level, accBonus: c.acc.bonuses, strLevel: c.str.level, strBonus: c.str.bonuses, equipAcc: c.acc.equipBonus, equipStr: c.str.equipBonus,
    spiritMod: 1, speed: 3, vigorScore: 0, critChance: c.critChance, critMultPct: c.critDamageMult,
    pen: c.penetration, ccd: c.critChanceDamagePct, critFloorPct: c.critFloorPct,
  }, {
    dodgeLevel: u.dodge.level, dodgeBonus: u.dodge.bonuses, defendLevel: u.defend.level, defendBonus: u.defend.bonuses, equipDef: u.dodge.equipBonus, spiritMod: 1,
    postReduction: u.postReduction, reductionMult: u.reductionMult, critTaken: u.critTakenReduction,
  });
  return s.avgPerLand * s.hitChance;
}

function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

test('swing with item passives gives the game\'s expected damage per swing (penetration, damage bonus, crit floor, reduction mult, crit-taken and post-reduction cuts)', () => {
  const r = rng(42), n = k => Math.floor(r() * k), pick = a => a[n(a.length)];
  for (let i = 0; i < 3000; i++) {
    const c = {
      acc: { level: 1 + n(120), equipBonus: n(400), bonuses: n(20) }, str: { level: 1 + n(120), equipBonus: n(400), bonuses: n(20) },
      critChance: pick([0, 0.05, 0.3, 0.6, 1]), critDamageMult: pick([120, 150, 175.5]),
      penetration: pick([0, 0, 0.15, 0.3, 0.99]), critChanceDamagePct: pick([0, 0, 0.25]), critFloorPct: pick([0, 0, 0.5]),
    };
    const u = {
      dodge: { level: 1 + n(120), equipBonus: n(500), bonuses: n(20) }, defend: { level: 1 + n(120), bonuses: n(20) },
      reductionMult: pick([0, 1, 1.5]), critTakenReduction: pick([0, 0, 0.2]), postReduction: pick([0, 0, 0.1, 0.3]),
    };
    const want = expectedPerSwing(c, u), got = ours(c, u);
    assert.ok(Math.abs(got - want) <= 1e-9 * Math.max(1, want), `case ${i}: ${got} vs the game's ${want} (${JSON.stringify({ c, u })})`);
  }
});
