// Swings per kill, exact for the game's rolls: the last swing's damage past the monster's HP is lost, so a kill
// takes more swings than HP ÷ mean damage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swing, swingsToKill } from '../src/core/combat.js';

// an attacker that always lands (raw hit chance ≥ 1 would raise the min hit, so the hit chance is set by scores)
const att = (over = {}) => ({ accLevel: 1, accBonus: 0, strLevel: 5, strBonus: 0, equipAcc: 0, equipStr: 0, spiritMod: 1, speed: 2.4, vigorScore: 0, critChance: 0, critMultPct: 120, ...over });
const def = (over = {}) => ({ dodgeLevel: 1, dodgeBonus: 0, defendLevel: 1, defendBonus: 0, equipDef: 0, spiritMod: 1, ...over });

test('swingsToKill solves E(h) = 1 + Σ q·E(h − d) and divides by the hit chance', () => {
  const sw = swing(att(), def());
  assert.ok(sw.hitChance > 0 && sw.hitChance <= 1);
  const lo = sw.minHit, hi = sw.maxHit, n = hi - lo + 1;
  assert.ok(n >= 2, 'a damage range: ' + lo + '..' + hi);
  // the same recursion written out plainly, for a defender with no reduction (damage = the hit)
  const E = [0];
  for (let h = 1; h <= 40; h++) { let e = 1; for (let k = lo; k <= hi; k++) if (h - k > 0) e += E[h - k] / n; E.push(e); }
  for (const hp of [1, lo, hi, hi + 1, 17, 40]) assert.ok(Math.abs(swingsToKill(sw, hp) - E[hp] / sw.hitChance) < 1e-12, 'hp ' + hp);
  // one landed swing kills anything at or under the least hit
  assert.ok(Math.abs(swingsToKill(sw, lo) - 1 / sw.hitChance) < 1e-12);
  assert.equal(swingsToKill(sw, 0), 0);
});

test('a kill takes more swings than HP ÷ mean damage, by less than one landed swing', () => {
  const sw = swing(att({ strLevel: 30, critChance: 0.05 }), def());
  for (const hp of [10, 28, 100, 500]) {
    const exact = swingsToKill(sw, hp), mean = hp / (sw.avgPerLand * sw.hitChance);
    assert.ok(exact > mean, hp + ': ' + exact + ' vs ' + mean);
    // Wald: E[N]·E[d] = E[total damage] < hp + the most one swing deals
    assert.ok(exact * sw.avgPerLand * sw.hitChance < hp + sw.maxLand + 1e-9, hp + ': overkill under one max swing');
  }
});

test('a swing that cannot hit never kills', () => {
  assert.equal(swingsToKill({ pre: { hit: 0 } }, 10), Infinity);
});
