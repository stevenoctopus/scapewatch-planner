// The dungeon runs the solve plans, as the snapshot names them for the Automator (optionValue.js raidsOf): the split's
// dungeon tracks with time, each with its gear set, its hours and the Delve XP the account has when they are done.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { raidsOf, raidTargets } from '../src/core/sim/optionValue.js';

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
