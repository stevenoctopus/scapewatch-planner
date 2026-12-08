// The dungeon runs the solve plans, as the snapshot names them for the Automator (optionValue.js raidsOf): the split's
// dungeon tracks with time, each with its gear set, its hours and the Delve XP the account has when they are done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raidsOf, raidTargets, ammoMadeOf, potionsMadeOf } from '../src/core/sim/optionValue.js';

const set = { mainhand: 'oak_wand', ammo: 'air_missile', head: null };
const track = (xp, src) => ({ known: true, hours: 1, xp: { delve: xp }, src: { kind: 'raid', ...src } });
const fs = {
  finish: 100,
  shares: { 'delve:feeble': 0.012, 'delve:feeble:clear': 0.002, 'delve:fell': 0, 'skill:fish:t1': 0.986 },
  lp: { tracks: {
    'delve:feeble:clear': track(2000, { raidId: 'feeble', loadoutId: 'melee_g2', set: { mainhand: 'iron_sword' }, attemptsPerHour: 20, clearChance: 0.5 }),
    'delve:feeble': track(3000, { raidId: 'feeble', loadoutId: 'magic_g1', set, attemptsPerHour: 36, clearChance: 0 }),
    'delve:fell': track(9000, { raidId: 'fell', loadoutId: 'magic_g1', set, attemptsPerHour: 10, clearChance: 0 }),
    'skill:fish:t1': { known: true, hours: 1, xp: { fish: 5000 }, src: { kind: 'skill' } },
  } },
};

test('raidsOf: the dungeon tracks the split gives time, most hours first, each with its set and figures', () => {
  const r = raidsOf(fs);
  assert.deepEqual(r.map(x => x.id), ['delve:feeble', 'delve:feeble:clear']);
  assert.deepEqual(r[0], { id: 'delve:feeble', raidId: 'feeble', loadoutId: 'magic_g1', set, hours: 0.012 * 100, xpPerHour: 3000, attemptsPerHour: 36, clearChance: 0 });
  assert.ok(Math.abs(r[1].hours - 0.2) < 1e-12);
  // a set that fires: the pieces an average run uses (the party's swings a run, less the saver)
  const fired = raidsOf({ finish: 10, shares: { 'delve:feeble:ammo:air_missile:make': 0.5 }, lp: { tracks: {
    'delve:feeble:ammo:air_missile:make': track(4000, { raidId: 'feeble', loadoutId: 'magic_g1', set, attemptsPerHour: 30, clearChance: 1, ammo: { id: 'air_missile', made: true, perHour: 3600, perRun: 120, use: 0.9 } }),
  } } });
  assert.deepEqual(fired[0].ammo, { id: 'air_missile', made: true, perRun: 108 });
  assert.equal('ammo' in r[0], false);
  // no programme, no time, no finish: none
  assert.deepEqual(raidsOf({ finish: 100, shares: {}, lp: fs.lp }), []);
  assert.deepEqual(raidsOf({ finish: null, shares: fs.shares, lp: fs.lp }), []);
  assert.deepEqual(raidsOf({ finish: 100, shares: fs.shares }), []);
});

test('raidTargets: each planned dungeon is done at the Delve XP the account has after its hours, in order', () => {
  const r = raidTargets(raidsOf(fs), { skills: { delve: { xp: 250 } } });
  assert.equal(r[0].untilXp, 250 + 1.2 * 3000);
  assert.ok(Math.abs(r[1].untilXp - (250 + 1.2 * 3000 + 0.2 * 2000)) < 1e-9);
  // an account that never ran a dungeon has no Delve XP
  assert.equal(raidTargets(raidsOf(fs), { skills: {} })[0].untilXp, 3600);
});

test('ammoMadeOf: the pieces the split\'s fights and dungeon runs fire that it makes as it goes, over its hours', () => {
  const src = (ammo, kind = 'fight') => ({ known: true, hours: 1, xp: {}, src: { kind, ammo } });
  const f = { finish: 10, shares: { a: 0.5, b: 0.2, c: 0.1, d: 0.1, e: 0 }, lp: { tracks: {
    a: src({ id: 'dim_missile', made: true, perHour: 1000, use: 0.9 }),            // 5 h × 1000 × 0.9
    b: src({ id: 'dim_missile', made: true, perHour: 6000, perRun: 120, use: 0.9 }, 'raid'), // 2 h × 6000 × 0.9
    c: src({ id: 'linen_arrow', made: false, perHour: 800, use: 1 }),              // held: not made
    d: src({ id: 'air_missile', made: true, perHour: 300 }),                       // (no saver given: every attack)
    e: src({ id: 'pale_missile', made: true, perHour: 900, use: 1 }),              // no time
  } } };
  assert.deepEqual(ammoMadeOf(f), [{ id: 'air_missile', pieces: 300 }, { id: 'dim_missile', pieces: 4500 + 10800 }]);
  assert.deepEqual(ammoMadeOf({ finish: null, shares: f.shares, lp: f.lp }), []);
  assert.deepEqual(ammoMadeOf({ finish: 10, shares: f.shares }), []);
});

test('potionsMadeOf: the potions the split finishes as it goes and drinks, over its hours', () => {
  const tr = src => ({ known: true, hours: 1, xp: {}, src });
  const f = { finish: 20, shares: { a: 0.5, b: 0.25, c: 0.1, d: 0.05, e: 0 }, lp: { tracks: {
    // a fight on a brewed style potion and a held defensive one: 10 h × 0.4
    a: tr({ kind: 'fight', potions: { magic: { potion: 'mystic_potion_t1', brewed: true, perHour: 0.4 }, defensive: { potion: 'shell_potion_t0', brewed: false, perHour: 2 } } }),
    // a task track on a brewed Potion of Discovery: 5 h × 1.5
    b: tr({ kind: 'skill', discovery: { potion: 'potion_of_discovery_t2', brewed: true, bonus: 1, perHour: 1.5 } }),
    // the Fortress on a brewed movement potion: 2 h × 3; and on a held one
    c: tr({ kind: 'fortress', potion: 'swift_potion_t1', potionBrewed: true, potionsPerHour: 3 }),
    d: tr({ kind: 'fortress', potion: 'swift_potion_t0', potionBrewed: false, potionsPerHour: 3 }),
    e: tr({ kind: 'fight', potions: { magic: { potion: 'mystic_potion_t2', brewed: true, perHour: 9 } } }),
  } } };
  assert.deepEqual(potionsMadeOf(f), [{ id: 'mystic_potion_t1', potions: 4 }, { id: 'potion_of_discovery_t2', potions: 7.5 }, { id: 'swift_potion_t1', potions: 6 }]);
  assert.deepEqual(potionsMadeOf({ finish: 0, shares: f.shares, lp: f.lp }), []);
});
