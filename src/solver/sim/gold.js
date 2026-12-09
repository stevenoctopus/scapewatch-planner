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
 * { common: 'low' | 'high' (the end of the published range a roll is taken at, rounded down or up), between: the
 * published tier (0 or 10) whose amounts a tier between the two pays }.
 */
export function plunderGold(tier, kind, readings = PLAN) {
  const published = registered('plunder.gold').value, how = readings['plunder.gold'];
  const row = published[tier] || published[how.between];
  if (kind === 'jackpot') return row.jackpot;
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

/** The Alms XP of `gold` given at the XP bonus `bonus`: the Alms panel's own figure. */
export function almsXp(G, gold, bonus) {
  const base = gold * G.ALMS_XP_PER_GOLD;
  return bonus > 0 ? Math.floor(base * (1 + bonus) + 1e-9) : base;
}
