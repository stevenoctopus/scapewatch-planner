// Gold in the simulator: what a Plunder gold row pays, the Coin Purses' share, and the XP of gold given to Alms.
//
// What is published: a Plunder loot table has two gold rows, the common one and a far lighter jackpot (the wiki's
// activity pages); the client's patch notes give the amounts of the first and the last tier (rule plunder.gold,
// whose value holds them); each Coin Purse owned adds COIN_PURSE_GOLD_BONUS_PER to gold from Plunder, Bard, chests,
// Barter, raids and mob drops; the Alms panel shows floor(gold x (1 + the Alms XP bonus)) XP for a donation (rule
// alms.donate). What is open is read as the readings say: how a roll is spread over its range, what the tiers
// between pay, how halves round (plunder.gold), and Bard's gold (bard.gold).
import { PLAN } from './readings.js';
import { registered } from '../rules/register.js';

/**
 * The gold of one Plunder gold row of an activity of `tier`. kind: 'common' or 'jackpot'. readings['plunder.gold']:
 * { common: 'low' | 'middle' | 'high' (where in the published range a roll is taken: its low end rounded down, its
 * middle rounded down, which is the mean of a roll spread evenly over the range, or its high end rounded up),
 * between: the published tier (0 or 10) whose amounts a tier between the two pays, or 'linear': the two ends of the
 * range and the jackpot spread evenly over the tiers from the first published tier to the last, or 'recorded': the
 * common row's range as the rule's `recorded` has it for the tier (one account's rolls), and for a tier that is
 * neither published nor recorded a straight line between the nearest tiers that are; the jackpot as 'linear' }.
 */
export function plunderGold(tier, kind, readings = PLAN) {
  const published = registered('plunder.gold').value, how = readings['plunder.gold'];
  const tiers = Object.keys(published).map(Number).sort((a, b) => a - b), first = tiers[0], last = tiers[tiers.length - 1];
  const part = (tier - first) / (last - first), mix = (a, b) => a + (b - a) * part;
  const lined = () => ({ common: [0, 1].map(i => mix(published[first].common[i], published[last].common[i])), jackpot: Math.floor(mix(published[first].jackpot, published[last].jackpot)) });
  // ('recorded': the common row by the ranges recorded for some tiers and, for a tier with neither a published
  // nor a recorded range, a straight line between the nearest tiers below and above that have one)
  const known = t => (published[t] || (registered('plunder.gold').recorded || {})[t] || {}).common;
  const bent = () => {
    if (known(tier)) return { common: known(tier), jackpot: lined().jackpot };
    let lo = tier, hi = tier;
    while (!known(lo)) lo--;
    while (!known(hi)) hi++;
    const at = (tier - lo) / (hi - lo);
    return { common: [0, 1].map(i => known(lo)[i] + (known(hi)[i] - known(lo)[i]) * at), jackpot: lined().jackpot };
  };
  const row = published[tier] || (how.between === 'linear' ? lined() : how.between === 'recorded' ? bent() : published[how.between]);
  if (kind === 'jackpot') return row.jackpot;
  if (how.common === 'middle') return Math.floor((row.common[0] + row.common[1]) / 2);
  return how.common === 'high' ? Math.ceil(row.common[1]) : Math.floor(row.common[0]);
}

/** How many Coin Purses the account owns. */
export function coinPurses(d) {
  return Object.values(d.unlocks && d.unlocks.coinPurses || {}).filter(Boolean).length;
}

/** `gold` with the Coin Purses' share added, rounded down. */
export function withPurses(d, G, gold) {
  return Math.floor(gold * (1 + G.COIN_PURSE_GOLD_BONUS_PER * coinPurses(d)) + 1e-9);
}

/** The Alms XP of `gold` given at the XP bonus `bonus`, not rounded: the server carries a gain's fraction (xp.rounding). */
export function almsXp(G, gold, bonus) {
  const base = gold * G.ALMS_XP_PER_GOLD;
  return base * (1 + bonus);
}
