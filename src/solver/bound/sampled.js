// The sampled bound: the floor with each chance entry's luck drawn, averaged over draws.
//
// The mean form of the bound (model.js) asks of a drop at chance p only what every route needs on average: 1/p
// rolls. That is weak where many drops share one source: the route has to keep rolling until the LAST of them
// falls, and the wait for the last of eleven 1-in-500 drops is three times the wait for one.
//
// So give every chance entry a threshold of luck, an Exp(1) number drawn before play starts. A check at chance q
// uses up -ln(1 - q) of it, and the entry is had at the check that uses the threshold up: that is exactly a roll
// that succeeds with chance q each time. Whatever the player does, the entry cannot be had before its checks have
// used its threshold up, so for the thresholds as drawn the hours are at least the floor of the same programme
// with "hazard used >= threshold" in place of "expected hits >= 1". The thresholds are independent of everything
// else that is random in the game, so every other row of the programme, which holds on average, still holds on
// average for any given thresholds. Hence: mean hours of any route >= mean over draws of that floor.
//
// The mean over draws is estimated from a number of draws, so it comes with a standard error. The mean form's
// floor needs no draws and stays valid on its own; the floor reported is the better of the two.
import { boundModel, SURE } from './model.js';
import { solveEconomy } from './economy.js';

export { SURE };
/** A level of hazard more than this many times the smallest hazard of a row gets no row of its own. */
const LEVEL_SPAN = 1000;

/**
 * The needs with their luck drawn: a need with `draw` (model.js) gets its drawn form, a pool member's own row is
 * left out (its pool's row is the one drawn), every other need is kept as it is. `uniform()` gives numbers in
 * (0, 1); each key of luck is drawn once, at its first use, so one entry has one threshold in every row it is in.
 */
export function drawNeeds(needs, uniform) {
  const drawn = new Map();
  const luck = key => { if (!drawn.has(key)) drawn.set(key, Math.min(SURE, -Math.log(uniform()))); return drawn.get(key); };
  const out = [];
  for (const n of needs) {
    const d = n.draw;
    if (!d) { out.push(n); continue; }
    if (d.drop) continue;
    // rolls until a threshold is used up: a geometric number
    if (d.parts) { out.push({ id: n.id, terms: d.terms, atLeast: d.parts.reduce((t, p) => t + Math.max(1, Math.ceil(luck(p.key) / p.hazard)), 0) }); continue; }
    // Ways of different chances: count the hazard itself. A roll uses up no more luck than the threshold has left,
    // so the row also holds with hazards and thresholds both cut at any level L. The uncut row says how much
    // rolling the rare ways need; a row cut at a lower level of hazard among the ways says that a way which is
    // (nearly) sure still takes a roll. Rows are divided by their level. A level far above the smallest hazard
    // says next to nothing, in numbers that make the programme ill-conditioned, so it is left out (leaving a row
    // out is always valid).
    const levels = [...new Set(d.terms.map(([, h]) => h))].sort((a, b) => b - a), top = levels[0], low = levels[levels.length - 1];
    // uncut (the top level cuts no hazard; thresholds are cut at SURE only)
    if (top <= LEVEL_SPAN * low) out.push({ id: n.id, terms: d.terms.map(([res, h]) => [res, h / top]), atLeast: d.keys.reduce((t, k) => t + luck(k), 0) / top });
    else d.keys.forEach(luck); // the draws stay in step whichever rows are written
    levels.slice(1).forEach((L, i) => {
      if (L > LEVEL_SPAN * low) return;
      out.push({ id: n.id + '~' + (i + 1), terms: d.terms.map(([res, h]) => [res, Math.min(h, L) / L]), atLeast: d.keys.reduce((t, k) => t + Math.min(luck(k), L), 0) / L });
    });
  }
  return out;
}

/** A small seeded generator of uniform numbers in (0, 1) (mulberry32), so a run can be repeated. */
export function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  };
}

/** The best floor (hours) that any of the row price sets proves for `model`, without solving it. */
export function provenFloor(model, priceSets) {
  return Math.max(...priceSets.filter(Boolean).map(prices => solveEconomy(model, { prices }).hours));
}

/**
 * The sampled floor of a game (input as for model.js lowerBound):
 * { samples, mean, se, min, max, wald, priced, hours }: the mean of the drawn floors and its standard error, the mean
 * form's floor (`wald`), how many draws were not solved but priced (see below), and `hours`, the better of the two.
 */
export function sampledBound(input, { samples = 100, seed = 1, onSample, wrap = f => f } = {}) {
  const model = boundModel(input), uniform = seeded(seed), solve = wrap(solveEconomy);
  const first = solveEconomy(model), wald = first.hours;
  let prices = first.rowPrices, priced = 0, top = null;
  let sum = 0, squares = 0, min = Infinity, max = -Infinity;
  for (let i = 0; i < samples; i++) {
    const drawn = { ...model, needs: drawNeeds(model.needs, uniform) };
    let h;
    try {
      const r = solve(drawn);
      h = r.hours;
      // The solver's answer is only what its row prices prove, and on a rare draw those come out poor. A draw
      // can truly lie under the mean form's floor, so one that lands there gets a second look only: it counts at
      // the better of what its own prices and the prices at hand prove, each a floor for this draw.
      if (h < wald) { const again = provenFloor(drawn, [first.rowPrices, prices, ...(top ? [top.prices] : [])]); if (again > h) { h = again; priced++; } }
      else { prices = r.rowPrices || prices; if (r.rowPrices && (!top || h > top.hours)) top = { hours: h, prices: r.rowPrices }; } // the hardest draw solved so far
    } catch (e) {
      // The solver lost its footing on this draw. Any row prices prove a floor for it (weak duality), so it counts
      // at the best of what the prices at hand prove (the mean form's, the last solved draw's, the hardest solved
      // draw's): lower than its own floor would be, never higher.
      if (!/^lp: /.test(e.message)) throw e;
      h = provenFloor(drawn, [first.rowPrices, prices, ...(top ? [top.prices] : [])]); priced++;
    }
    sum += h; squares += h * h; min = Math.min(min, h); max = Math.max(max, h);
    if (onSample) onSample(i + 1, h);
  }
  const mean = sum / samples, se = samples > 1 ? Math.sqrt(Math.max(0, squares / samples - mean * mean) / (samples - 1)) : Infinity;
  return { samples, mean, se, min, max, wald, priced, hours: Math.max(wald, mean) };
}
