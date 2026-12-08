// The Chaos Dungeon's special odds against the figures the Atlas raids calculator shows (scapewatchatlas.com/drops,
// Raids, Chaos Dungeon, a run to wave 100; read 8 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CHAOS_DUNGEON, chaosBandKillChance, chaosMaterialKillChance, chaosBandRunDrops } from '../src/core/raids.js';

const waveChance = (w, b) => 1 - Math.pow(1 - chaosBandKillChance(w, b), CHAOS_DUNGEON.KILLS_PER_WAVE);
const pct = x => Math.round(x * 10000) / 100;

test('Chaos Dungeon: chance on wave 100 per band, as the Atlas calculator shows it', () => {
  assert.deepEqual(['t1', 't2', 't3', 't4', 't5', 'c', 'c7'].map(b => pct(waveChance(100, b))), [1.51, 1.51, 1.42, 0.95, 0.48, 0, 0]);
});

test('Chaos Dungeon: specials a run to wave 100, as the Atlas calculator shows them', () => {
  const drops = ['t1', 't2', 't3', 't4', 't5'].map(b => chaosBandRunDrops(100, b));
  assert.deepEqual(drops.map(x => +x.toPrecision(3)), [1.04, 0.739, 0.436, 0.195, 0.05]);
  assert.equal(+drops.reduce((a, b) => a + b, 0).toPrecision(3), 2.46);
  // at least one of the band in the run: 64.84%, 52.29%, 35.35%, 17.75%, 4.88%
  const any = b => { let q = 1; for (let w = 1; w <= 100; w++) q *= Math.pow(1 - chaosBandKillChance(w, b), CHAOS_DUNGEON.KILLS_PER_WAVE); return pct(1 - q); };
  assert.deepEqual(['t1', 't2', 't3', 't4', 't5'].map(any), [64.84, 52.29, 35.35, 17.75, 4.88]);
});

test('Chaos Dungeon: the ramp stops 64 waves into a band; materials roll at a fifth of their band', () => {
  assert.equal(chaosBandKillChance(64, 't1'), chaosBandKillChance(150, 't1'));
  assert.ok(Math.abs(chaosBandKillChance(64, 't1') - 64 * 0.00004762) < 1e-15);
  assert.equal(chaosBandKillChance(20, 't2'), 0);
  assert.ok(Math.abs(chaosBandKillChance(21, 't2') - 0.00004762) < 1e-15);
  assert.equal(chaosMaterialKillChance(100, 'chaosComponent'), 0);
  assert.ok(Math.abs(chaosMaterialKillChance(101, 'chaosComponent') - 0.00004762 / 5) < 1e-15);
  assert.equal(chaosMaterialKillChance(120, 'godGem'), 0);
  assert.ok(Math.abs(chaosMaterialKillChance(130, 'godComponent') - 10 * 0.00004762 / 5) < 1e-15);
});
