// Movement potions on overworld walks (quest walks; the Fortress has its own tracks, rates.js fortifyPotionTrack).
//
// Game rules (R.MOVEMENT_POTION_LOOKUP, client getDisplayedMovementYards): a potion adds speedMultiplier to the move
// bonus while it has charges, and walking uses one charge per map unit (step). One is active at a time; when it runs
// out the next in the queue starts, so a walk can be cut into stretches, each at one speed.
//
// A walk of px map units at speed v0 (no potion) takes px / v0 s. With a potion of bonus b, a unit takes 1 / v_b s
// (v_b = valuation.moveSpeed(p, b)), so it saves 1 / v0 − 1 / v_b s per unit and uses 1 / duration potions per unit
// (duration: potions.potionDuration, the base charges × Potion Efficiency at the walker's Alms level).
// What a potion is worth elsewhere in the plan is the last split's shadow price of its pool (allocate.js poolPrices:
// hours of the finish one more unit of stock saves): a banked potion costs price(potion:<id>); one finished now
// (instant: Steven) from an (Unf) potion and a Jar of Sweat costs price(unf pool) + price(jar pool) (the finish's Brew
// XP is not credited: a lower bound on its value). So each unit walked goes to the option with the largest
// (saving − cost / duration) when that is > 0, in that order until the stock runs out. Every term is linear in the
// units, so this is the best use of the stock for the walk at those prices; the prices are the margin's (exact while
// the walk's use is small next to what the plan has), noted as WALK_PRICE_NOTE.

import { R } from '../rules.js';
import { potionPool, JAR_POOL } from './rates.js';
import { potionDuration } from './potions.js';

export const WALK_PRICE_NOTE = 'unmodelled: a movement potion is used on a walk when it saves more time than its shadow price in the last split (exact at the margin)';
const H = 3600;

/**
 * The best use of movement potions on a walk of `px` map units.
 * w = { px, speed: mult → move speed (px/s) with potion bonus mult (0: none), stock: { pool: units }, prices: { pool:
 * hours per unit } (missing: 0), brewLevel, alms (Alms level: a potion lasts potions.potionDuration(id, alms) map units,
 * Potion Efficiency included), unfPool: { potionId: pool of its (Unf) potion } }
 * → { hours, uses: { pool: units }, stretches: [{ potion, brewed, px }] }.
 */
export function potionWalk(w) {
  const v0 = w.speed(0), px = w.px > 0 ? w.px : 0;
  if (!(v0 > 0)) return null;
  const opts = potionOptions(w, v0), stock = w.stock || {};
  let left = px, sec = 0;
  const uses = {}, stretches = [], rem = { ...stock };
  for (const o of opts) {
    if (!(o.net > 0) || !(left > 0)) break;
    // the stock left now (brewed options share the jars)
    let n = Infinity;
    for (const pl of o.pools) n = Math.min(n, rem[pl] > 0 ? rem[pl] : 0);
    const d = Math.min(left, n * o.duration);
    if (!(d > 0)) continue;
    sec += d / o.v; left -= d;
    for (const pl of o.pools) { uses[pl] = (uses[pl] || 0) + d / o.duration; rem[pl] -= d / o.duration; }
    stretches.push({ potion: o.potion, brewed: o.brewed, px: d });
  }
  sec += left / v0;
  return { hours: sec / H, uses, stretches };
}

/**
 * For walking that goes on at a rate (directed scroll trips: a track of the split): the one option to walk on now,
 * the held one with the largest net saving per unit when it is > 0, else null. The track then walks at its speed and
 * draws on its pools at 1 / duration potions per unit, until a pool runs out (a stock event re-plans it).
 * Same w as potionWalk (no px). → { potion, brewed, pools, v (px/s), duration } or null.
 */
export function potionForRate(w) {
  const v0 = w.speed(0);
  if (!(v0 > 0)) return null;
  for (const o of potionOptions(w, v0)) if (o.net > 0) return { potion: o.potion, brewed: o.brewed, pools: o.pools, v: o.v, duration: o.duration };
  return null;
}

// every option with stock in all its pools, best net saving per unit first (ties: potion id, banked before brewed)
function potionOptions(w, v0) {
  const price = pl => (w.prices && w.prices[pl] > 0 ? w.prices[pl] : 0), stock = w.stock || {};
  const opts = [];
  for (const id of Object.keys(R.MOVEMENT_POTION_LOOKUP).sort()) {
    const P = R.MOVEMENT_POTION_LOOKUP[id], F = R.MOVEMENT_POTION_FINISH[id], v = w.speed(P.speedMultiplier), duration = potionDuration(id, w.alms);
    const save = (1 / v0 - 1 / v) / H; // hours per unit walked
    if (stock[potionPool(id)] > 0) opts.push({ potion: id, brewed: false, net: save - price(potionPool(id)) / duration, v, pools: [potionPool(id)], P, duration });
    const unf = w.unfPool && w.unfPool[id];
    if (unf && (w.brewLevel || 1) >= R.TIER_LEVELS[F.tier] && stock[unf] > 0 && stock[JAR_POOL] > 0) {
      opts.push({ potion: id, brewed: true, net: save - (price(unf) + price(JAR_POOL)) / duration, v, pools: [unf, JAR_POOL], P, duration });
    }
  }
  opts.sort((a, b) => b.net - a.net); // stable: the order above on ties
  return opts;
}
