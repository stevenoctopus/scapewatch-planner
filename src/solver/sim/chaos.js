// The Chaos Dungeon's waves and rates as rules chaos.waves and chaos.specialCurve are read. The server makes the
// waves; what is here is an ESTIMATE from the published description (the register has the sources and what is open).

import { registered } from '../rules/register.js';

/**
 * The waves of one Chaos Dungeon run, in order.
 *   tiers: the mob tiers the run goes through, lowest first. pools: { tier: [mob type] }, the mobs a tier's change
 *   can bring in. slimes: the mob types wave 1 stands on. pick(n): an index under n (the run's luck).
 * Returns next(): the next wave { wave (from 1), tier (the tier whose waves these are; the last one from there on),
 * slots: [{ mob, corruption (levels) }] }, the caller's own copy.
 */
export function chaosWaves({ tiers, pools, slimes, pick }) {
  const { slots: size, section, firstReplaces, replaces } = registered('chaos.waves').value;
  const slots = [];
  let wave = 0;
  const fresh = list => ({ mob: list[pick(list.length)], corruption: 0 });
  return function next() {
    wave++;
    const at = Math.min(tiers.length - 1, Math.floor((wave - 1) / section)), tier = tiers[at], step = wave - at * section; // from 1 within the tier
    if (wave === 1) for (let i = 0; i < size; i++) slots.push(fresh(slimes));
    else {
      // the first tier starts on its slimes, so its replacing waves come after wave 1
      const from = at === 0 ? 2 : 1, swaps = at === 0 ? firstReplaces : replaces;
      if (step < from + swaps) slots[step - from] = fresh(pools[tier]);
      else slots[(step - from - swaps) % size].corruption++;
    }
    return { wave, tier, slots: slots.map(s => ({ ...s })) };
  };
}

/** The stat multiplier of a mob at a corruption level, as fightSheet's `corrupted` takes it (0: none). */
export function chaosGrowth(level) {
  return level > 0 ? 1 + registered('chaos.waves').value.growth * level : 0;
}

/** The Delve XP a point of damage pays in `wave`: its tier's dungeon rate, the top rate past the last tier. */
export function chaosDelveRate(G, tiers, wave) {
  const { section } = registered('chaos.waves').value;
  return wave > tiers.length * section ? G.RAID_DELVE_XP_CHAOS_APEX_MULT : G.RAID_DELVE_XP_TIER_MULT[tiers[Math.floor((wave - 1) / section)]];
}

/** The chance that one kill in `wave` hits `band` (rule chaos.specialCurve): 0 before the band opens. */
export function chaosBandChance(band, wave) {
  const { perKill, cap, start } = registered('chaos.specialCurve').value;
  if (!(band in start)) throw new Error('chaos: no band ' + band);
  return wave < start[band] ? 0 : perKill * Math.min(wave - start[band] + 1, cap);
}
