import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCombatModel } from '../src/core/combat.js';
import { createSkillingModel } from '../src/core/skilling.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const skilling = createSkillingModel({ items: fx.items, raidTrees: {}, nodesById: {} });
const combat = createCombatModel({ items: fx.items, mobTypes: fx.mobTypes, encounters: fx.encounters, skilling });

test('player vs Feeble Acid Slime matches a hand calculation', () => {
  const f = combat.fight(fx.player, 'feeble_acid_slime');
  assert.equal(f.player.A, 31);          // floor(2*(3+2)*1.1) + 20 magic attack
  assert.equal(f.player.maxHit, 10);     // 2 + floor(43/5)
  assert.ok(Math.abs(f.player.hitChance - 0.678) < 1e-9);
  assert.ok(Math.abs(f.player.interval - 3.3 * (1 - 18 * 0.0025)) < 1e-9);
  // the kill: swings until 20 HP are dealt (hits 1..10 at 67.8%, a 5.3% crit of ×1.2; the last swing's damage past
  // the HP is lost), written out as the plain recursion E(h) = 1 + Σ q·E(h − d). HP ÷ mean damage would say 16.73 s.
  const P = f.player, n = P.maxHit - P.minHit + 1, dist = new Map();
  for (let k = P.minHit; k <= P.maxHit; k++) {
    const c = Math.max(k + 1, Math.floor(k * P.critMultPct / 100));
    dist.set(k, (dist.get(k) || 0) + (1 - P.critChance) / n);
    dist.set(c, (dist.get(c) || 0) + P.critChance / n);
  }
  const E = [0];
  for (let h = 1; h <= 20; h++) { let e = 1; for (const [d, q] of dist) if (h - d > 0) e += q * E[h - d]; E.push(e); }
  assert.ok(Math.abs(f.ttk - E[20] / P.hitChance * P.interval) < 1e-9, 'ttk ' + f.ttk);
  assert.ok(Math.abs(f.ttk - 19.28) < 0.005, 'ttk ' + f.ttk);
  assert.equal(f.respawn, 8);
  assert.equal(f.mobHP, 20);
  // XP per kill: surge (strength toggle) 0.5*HP, life 0.2*HP, defend 0.2*HP, spirit 3, slay 4 (+ collector XP bonus)
  const b = 1 + (73 / 2368) * 0.1;
  assert.ok(Math.abs(f.xpPerKill.surge - 10 * b) < 1e-9);
  assert.ok(Math.abs(f.xpPerKill.life - 4 * b) < 1e-9);
  assert.ok(Math.abs(f.xpPerKill.defend - 4 * b) < 1e-9);
  assert.ok(f.safe);
});

test('a much stronger mob is flagged unsafe', () => {
  const f = combat.fight(fx.player, 'feeble_golem');
  assert.ok(f.ttk > 60);
  assert.equal(f.safe, false);
});

test('respawn gets faster with Alms tiers', () => {
  const p = { ...fx.player, skills: { ...fx.player.skills, alms: { level: 60 } } };
  assert.equal(combat.respawnTime(p), 6);
  assert.equal(combat.respawnTime(p, false), 12);
});
