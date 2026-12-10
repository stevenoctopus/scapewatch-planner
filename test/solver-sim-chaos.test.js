// The Chaos Dungeon's waves as rule chaos.waves is read (src/solver/sim/chaos.js): an estimate from the published
// description. Hand-made pools.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chaosWaves, chaosGrowth, chaosDelveRate, chaosBandChance } from '../src/solver/sim/chaos.js';

const tiers = ['feeble', 'dire', 'savage'];
const pools = { feeble: ['f_rat', 'f_imp'], dire: ['d_rat', 'd_imp'], savage: ['s_rat'] };
const first = () => 0;

test('the waves: five slimes, then one change a wave: mobs replaced, then corrupted in turn; each later tier replaces all five and corrupts them three times; past the last tier corruption goes on', () => {
  const next = chaosWaves({ tiers, pools, slimes: ['f_slime', 'f_ooze'], pick: first });
  const waves = Array.from({ length: 70 }, () => next());
  const at = n => waves[n - 1], line = w => w.slots.map(s => s.mob + (s.corruption ? '+' + s.corruption : '')).join(' ');
  assert.deepEqual([at(1).wave, at(1).tier, line(at(1))], [1, 'feeble', 'f_slime f_slime f_slime f_slime f_slime']);
  assert.equal(line(at(2)), 'f_rat f_slime f_slime f_slime f_slime');
  assert.equal(line(at(5)), 'f_rat f_rat f_rat f_rat f_slime');
  assert.equal(line(at(6)), 'f_rat+1 f_rat f_rat f_rat f_slime');
  assert.equal(line(at(11)), 'f_rat+2 f_rat+1 f_rat+1 f_rat+1 f_slime+1');
  assert.equal(line(at(20)), 'f_rat+3 f_rat+3 f_rat+3 f_rat+3 f_slime+3');
  // the next tier comes in slot by slot, fresh, while the others stand as they were
  assert.deepEqual([at(21).tier, line(at(21))], ['dire', 'd_rat f_rat+3 f_rat+3 f_rat+3 f_slime+3']);
  assert.equal(line(at(25)), 'd_rat d_rat d_rat d_rat d_rat');
  assert.equal(line(at(40)), 'd_rat+3 d_rat+3 d_rat+3 d_rat+3 d_rat+3');
  assert.equal(line(at(60)), 's_rat+3 s_rat+3 s_rat+3 s_rat+3 s_rat+3');
  // past the last tier's twenty waves: one more level on one mob each wave
  assert.deepEqual([at(61).tier, line(at(61))], ['savage', 's_rat+4 s_rat+3 s_rat+3 s_rat+3 s_rat+3']);
  assert.equal(line(at(70)), 's_rat+5 s_rat+5 s_rat+5 s_rat+5 s_rat+5');
  // the picks are the caller's: the second of each pool
  const other = chaosWaves({ tiers, pools, slimes: ['f_slime', 'f_ooze'], pick: n => n - 1 });
  assert.equal(line(other()), 'f_ooze f_ooze f_ooze f_ooze f_ooze');
  assert.equal(line(other()), 'f_imp f_ooze f_ooze f_ooze f_ooze');
  // a wave handed out is the caller's own
  at(1).slots[0].mob = 'x'; assert.equal(at(2).slots[1].mob, 'f_slime');
});

test('what a wave is worth: a quarter more stats a corruption level, the Delve XP rate of its tier (the top rate past wave 100), the band chance by waves into the band', () => {
  assert.deepEqual([chaosGrowth(0), chaosGrowth(1), chaosGrowth(2), chaosGrowth(11)], [0, 1.25, 1.5, 3.75]);
  const G = { RAID_DELVE_XP_TIER_MULT: { feeble: 0.5, dire: 0.75, savage: 1, fell: 1.25, ancient: 1.5 }, RAID_DELVE_XP_CHAOS_APEX_MULT: 1.75 };
  const all = ['feeble', 'dire', 'savage', 'fell', 'ancient'];
  assert.deepEqual([1, 20, 21, 100, 101, 140].map(w => chaosDelveRate(G, all, w)), [0.5, 0.5, 0.75, 1.5, 1.75, 1.75]);
  // per kill: 0.00004762 x waves into the band, 64 at most; nothing before the band opens
  const p = 0.00004762, near = (a, b) => Math.abs(a - b) < 1e-12;
  assert.equal(chaosBandChance('t2', 20), 0);
  assert.ok(near(chaosBandChance('t1', 1), p) && near(chaosBandChance('t2', 21), p) && near(chaosBandChance('t2', 30), 10 * p));
  assert.ok(near(chaosBandChance('t1', 64), 64 * p) && near(chaosBandChance('t1', 140), 64 * p));
  assert.ok(near(chaosBandChance('c', 101), p) && near(chaosBandChance('c7', 140), 20 * p));
  // for the lower bound (`best`): a band at its top rate from its first wave on
  assert.ok(near(chaosBandChance('t2', 21, { best: true }), 64 * p) && chaosBandChance('t2', 20, { best: true }) === 0);
});
