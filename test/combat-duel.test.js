// combat.duel: the swing table of a fight for each side's Spirit state. Rules, from the recorded Feeble Dungeon run of
// 8 Dec 2026 (one run on one account; the model's numbers matched the server's for all 16 monsters once these were in):
// monsters have Spirit points too (their Spirit level) and the base Spirit modifier while they have any; an
// attacker's modifier is on while its Spirit after paying for the swing is above 0; a defender's while it has any.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createCombatModel } from '../src/core/combat.js';
import { createSkillingModel } from '../src/core/skilling.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const skilling = createSkillingModel({ items: fx.items, raidTrees: {}, nodesById: {} });
const combat = createCombatModel({ items: fx.items, mobTypes: fx.mobTypes, encounters: fx.encounters, skilling });

test('duel: a 2 × 2 table per side; the fight\'s own swing is the player with Spirit against a monster without', () => {
  const d = combat.duel(fx.player, 'feeble_acid_slime'), f = combat.fight(fx.player, 'feeble_acid_slime');
  assert.equal(d.mobHP, f.mobHP);
  assert.equal(d.playerHP, f.player.hp == null ? d.playerHP : f.player.hp);
  // (the solo fight model has no monster Spirit yet: its player swing is the table's [Spirit on][monster off])
  const on = d.player[1][0];
  assert.equal(on.maxHit, f.player.maxHit);
  assert.ok(Math.abs(on.hit - f.player.hitChance) < 1e-12);
  assert.ok(Math.abs(on.interval - f.player.interval) < 1e-12);
  for (const side of [d.player, d.mob]) for (const a of [0, 1]) for (const b of [0, 1]) {
    const c = side[a][b];
    assert.ok(c.hit > 0 && c.hit <= 1 && c.maxHit >= 1 && c.interval > 0);
    assert.ok(Math.abs(c.q.reduce((x, y) => x + y, 0) - 1) < 1e-12, 'the damage of a landed swing sums to 1');
    assert.equal(c.d.length, c.q.length);
  }
});

test('duel: Spirit helps the side that has it and hurts the side that faces it', () => {
  const d = combat.duel(fx.player, 'feeble_acid_slime');
  for (const side of [d.player, d.mob]) {
    // the attacker's own Spirit: no lower a max hit, no lower a hit chance
    for (const b of [0, 1]) { assert.ok(side[1][b].maxHit >= side[0][b].maxHit); assert.ok(side[1][b].hit >= side[0][b].hit - 1e-12); }
    // the defender's Spirit: no higher a hit chance
    for (const a of [0, 1]) assert.ok(side[a][1].hit <= side[a][0].hit + 1e-12);
  }
  assert.ok(d.spiritOnKill >= 3);
});

test('duel: a scaled monster (a corrupted dungeon slot) has its levels times the factor, rounded up; an unknown one is null', () => {
  const d = combat.duel(fx.player, 'feeble_acid_slime'), s = combat.duel(fx.player, 'feeble_acid_slime', { scale: 1.5 });
  assert.ok(s.mobHP >= d.mobHP);
  assert.ok(s.mob[0][0].maxHit >= d.mob[0][0].maxHit);
  assert.ok(s.player[0][0].hit <= d.player[0][0].hit + 1e-12);
  assert.equal(combat.duel(fx.player, 'no_such_monster'), null);
});

test('duel: noAmmo is the penalty of a style that takes ammunition; a melee set swings the same with it', () => {
  // (seen on the owner's account, 8 Dec 2026: a melee dungeon run with nothing in the ammunition slot swung at its
  // full max hit, 13 on every one of 180 swings; the client halves the scores only for a ranged or magic weapon)
  const p = { ...fx.player, equipmentLoadouts: { ...fx.player.equipmentLoadouts, melee_1: {} } };
  assert.deepEqual(combat.duel(p, 'feeble_acid_slime', { loadoutId: 'melee_1', noAmmo: true }), combat.duel(p, 'feeble_acid_slime', { loadoutId: 'melee_1' }));
  const withAmmo = combat.duel(p, 'feeble_acid_slime', { loadoutId: 'magic_1' }), without = combat.duel(p, 'feeble_acid_slime', { loadoutId: 'magic_1', noAmmo: true });
  assert.ok(without.player[1][0].maxHit < withAmmo.player[1][0].maxHit);
});

test('planned ammunition: a worn missile counts with none in the bank, names itself and is used once per attack; a set without one has the penalty and no ammunition bonus', () => {
  const bare = { ...fx.player, bank: fx.player.bank.filter(b => b.itemId !== 'dim_missile') };
  const none = { ...bare, equipmentLoadouts: { magic_1: { ...fx.player.equipmentLoadouts.magic_1, ammo: null } } };
  const share = 0, id = 'feeble_acid_slime';
  const fire = combat.fightSetup(bare, 'magic_1', {}, true).options(id, share, share)[0];
  const held = combat.fightSetup(fx.player, 'magic_1', {}).options(id, share, share)[0];
  assert.equal(fire.ammoId, 'dim_missile');
  assert.equal(fire.player.maxHit, held.player.maxHit); // the same fight as with a bank full of missiles
  assert.ok(fire.attacksPerKill > 0);
  // none in the bank and not planned: the penalty, and the same fight as the set with the slot empty
  const out = combat.fightSetup(bare, 'magic_1', {}).options(id, share, share)[0], empty = combat.fightSetup(none, 'magic_1', {}, true).options(id, share, share)[0];
  assert.equal(out.ammoId, null);
  assert.equal(empty.ammoId, null);
  assert.ok(empty.player.maxHit < fire.player.maxHit);
  assert.equal(out.player.maxHit, empty.player.maxHit);
  assert.equal(out.player.hitChance, empty.player.hitChance);
  // the duel takes the same switch
  assert.deepEqual(combat.duel(bare, id, { loadoutId: 'magic_1', planAmmo: true }).player, combat.duel(fx.player, id, { loadoutId: 'magic_1' }).player);
});

test('duelSig: a duel\'s inputs as one string: the same sig is the same duel, and anything that moves the duel moves the sig', () => {
  const p = { ...fx.player, equipmentLoadouts: { ...fx.player.equipmentLoadouts, melee_1: {}, magic_2: { ...fx.player.equipmentLoadouts.magic_1 } } };
  const sig = (o, id = 'feeble_acid_slime', pp = p) => combat.duelSig(pp, id, o), duel = (o, id = 'feeble_acid_slime', pp = p) => { const { loadoutId, ...d } = combat.duel(pp, id, o); return d; };
  assert.equal(combat.duelSig(p, 'no_such_monster'), null);
  // (two loadouts wearing the same set: one sig, one duel)
  assert.equal(sig({ loadoutId: 'magic_2', planAmmo: true }).sig, sig({ loadoutId: 'magic_1', planAmmo: true }).sig);
  assert.deepEqual(duel({ loadoutId: 'magic_2', planAmmo: true }), duel({ loadoutId: 'magic_1', planAmmo: true }));
  assert.equal(sig({ loadoutId: 'magic_1', planAmmo: true }).ammoId, p.equipmentLoadouts.magic_1.ammo);
  assert.equal(sig({ loadoutId: 'magic_1', noAmmo: true }).ammoId, null);
  // (a melee set swings the same with or without the ammunition rule: one sig, as its duels are one)
  assert.equal(sig({ loadoutId: 'melee_1', noAmmo: true }).sig, sig({ loadoutId: 'melee_1' }).sig);
  const base = { loadoutId: 'magic_1', planAmmo: true }, stronger = { ...p, skills: { ...p.skills, focus: { ...(p.skills.focus || {}), level: ((p.skills.focus && p.skills.focus.level) || 1) + 10 } } };
  const others = [[{ loadoutId: 'magic_1', noAmmo: true }], [{ ...base, scale: 1.5 }], [{ loadoutId: 'melee_1', planAmmo: true }], [base, 'feeble_acid_slime', stronger], [base, 'feeble_acid_slime', { ...p, maxSpirit: (p.maxSpirit || 0) + 30 }]];
  for (const [o, id, pp] of others) {
    assert.notEqual(sig(o, id, pp).sig, sig(base).sig, JSON.stringify(o));
    assert.notDeepEqual(duel(o, id, pp), duel(base), JSON.stringify(o));
  }
});
