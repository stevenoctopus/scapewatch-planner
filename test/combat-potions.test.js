// Combat and spirit potions in a fight (combat.js): the potions in effect can be given (opts.potions) instead of the
// player's active ones; a combat potion adds COMBAT_POTION_BOOSTS levels, a spirit potion keeps Spirit up and costs
// charges per kill.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCombatModel } from '../src/core/combat.js';
import { createSkillingModel } from '../src/core/skilling.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const skilling = createSkillingModel({ items: fx.items, raidTrees: {}, nodesById: {} });
const combat = createCombatModel({ items: fx.items, mobTypes: fx.mobTypes, encounters: fx.encounters, skilling });
const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' vs ' + b);

test('combat potions: the given potions replace the active ones, +2 (tier + 1) levels in their own queue only', () => {
  // fixture: Focus level + unlocks 3, magic attack bonus 20, active Mystic T0 (+2) and Shell T0
  assert.equal(combat.fight(fx.player, 'feeble_acid_slime').player.A, 31); // ⌊2 (3 + 2) 1.1⌋ + 20
  assert.equal(combat.fight(fx.player, 'feeble_acid_slime', { potions: {} }).player.A, 26); // ⌊2 · 3 · 1.1⌋ + 20
  assert.equal(combat.fight(fx.player, 'feeble_acid_slime', { potions: { magic: 'mystic_potion_t2' } }).player.A, 39); // ⌊2 · 9 · 1.1⌋ + 20
  // a melee potion does nothing for a magic fight; a potion in the wrong queue counts nowhere
  assert.equal(combat.fight(fx.player, 'feeble_acid_slime', { potions: { melee: 'war_potion_t10' } }).player.A, 26);
  assert.equal(combat.fight(fx.player, 'feeble_acid_slime', { potions: { magic: 'war_potion_t10' } }).player.A, 26);
  const f = combat.fight(fx.player, 'feeble_acid_slime', { potions: { magic: 'mystic_potion_t2' } });
  assert.deepEqual(f.potions, { magic: 'mystic_potion_t2' });
  close(f.attacksPerKill, f.ttk / f.player.interval);
});

test('defensive potions raise the defence scores the monster hits against', () => {
  const a = combat.fight(fx.player, 'feeble_acid_slime', { potions: {} });
  const b = combat.fight(fx.player, 'feeble_acid_slime', { potions: { defensive: 'barrier_potion_t7' } });
  assert.ok(b.mob.hitChance < a.mob.hitChance);
  assert.ok(b.dmgPerKill < a.dmgPerKill);
  assert.equal(b.ttk, a.ttk);
});

test('spirit potions: Spirit never runs out, the deficit is paid in charges of min(restore, 90% of max)', () => {
  // Focus 30 so the Spirit modifier moves the attack score
  const p = { ...fx.player, skills: { ...fx.player.skills, focus: { level: 30, xp: 0 } }, maxSpirit: 12, spiritPoints: 12 };
  const plain = combat.fight(p, 'feeble_acid_slime', { potions: {} });
  const full = combat.fight({ ...p, maxSpirit: 0 }, 'feeble_acid_slime', { potions: {} }); // no drain model: full modifier
  const calm = combat.fight(p, 'feeble_acid_slime', { potions: { spirit: 'calm_potion' } });
  const tranq = combat.fight(p, 'feeble_acid_slime', { potions: { spirit: 'tranquil_potion' } });
  assert.ok(plain.player.A < full.player.A, 'Spirit runs out without a potion');
  assert.equal(calm.player.A, full.player.A);
  assert.equal(calm.ttk, full.ttk);
  assert.equal(plain.spiritChargesPerKill, 0);
  // the hand formula: drain = 2 attacks + hits taken per kill (at the full modifier), regen max(3, 10% of 12)
  const drain = 2 * full.ttk / full.player.interval + full.ttk / full.mob.interval * full.mob.hitChance;
  close(calm.spiritChargesPerKill, (drain - 3) / 5); // Calm: max(5, ⌊1.2⌋) = 5
  close(tranq.spiritChargesPerKill, (drain - 3) / (12 * 0.9)); // Tranquil restores 25, capped by the room 10.8
});
