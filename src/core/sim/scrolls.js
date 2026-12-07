// Treasure Scrolls and treasure chests (Task 7f): the game client's rules (play.scapewatch.com bundle build bb1d2538
// and /shared/data, read 7 Dec 2026), and what one chest of each tier gives the collection log.
//
// Client text (skills.json, tips.json, the tutorial):
//  - Bard: "Roll treasure scrolls. Pairs with Discover." Tip: "Bard can drop treasure scrolls as loot — higher tiers have
//    rarer scrolls."
//  - Discover: "Each action can complete a random step on one of your treasure scrolls. Pairs with Bard." Tip: "The
//    Discover skill has a chance to advance a random scroll step on each successful action."
//  - Tip: "Treasure scrolls complete steps when you pass near the target location while travelling." Tutorial: "A scroll
//    is a short list of places. Tasks at one of them carry a scroll stamp, and simply passing the node on your way
//    completes that step. Unlike quests, the steps can be done in any order." "Finish every step on a scroll and it
//    becomes a treasure chest of the same tier, delivered to your bank. Open it for loot and a pile of Discover XP."
//
// Client constants and helpers:
//  - Bard loot, one roll per successful Bard action (a lucky action counts twice: "2x rewards"): BARD_GOLD_WEIGHT 195,
//    BARD_RAW_SCRAPS_WEIGHT 60, BARD_MISC_WEIGHT 30, BARD_NOTHING_WEIGHT 12 (BARD_NON_SCROLL_WEIGHT_TOTAL 297) and
//    BARD_SCROLL_WEIGHT_PER_TIER 1 for each scroll tier 0..bardScrollMaxTier(t) = min(10, t + 1), t the activity's
//    tier. So P(scroll of tier j | success) = 1 / (297 + min(10, t + 1) + 1) for 0 ≤ j ≤ min(10, t + 1).
//  - scrollBankLimit(n) = 1 + n scrolls held per tier, n = Discover tools owned ("Max N scrolls per tier").
//  - scrollSteps(t) = ceil((t + 1) / 2) steps per scroll; scrollStepChance(lv) = .02 + (min(99, max(1, lv)) − 1) / 98 ×
//    .08 per successful Discover action (lv = the Discover level).
//  - A finished scroll is treasure_chest_t<t>; opening it gives chestCompletionXP(t) = (t + 1) × 250 Discover XP and
//    ceil((t + 1) / 2) loot rolls (+ chestBonusRolls of a Potion of Discovery: t2 0, t5 1, t8 2; potions are not
//    modelled, so none).
//  - Per loot roll: each of enchanted_compass_t, coin_purse_t, looters_sack_t, wayfarer_wrap_t (the chest's tier) at
//    1 / chestUnlockOneIn(t) = 1 / (100 + 50t); on even tiers also extender_ and reducer_<CHEST_SPECIAL_TIER_KEYS[t/2]>
//    (t1, t2, t3, t4, t5, c) at 1 / chestSpecialOneIn(t) = 1 / (300 − 20t), "a hit fills the family from its lowest
//    unowned tier. This tier needs a T(2k)+ chest"; D tools at 1 / chestDToolOneIn(t, 1) = 1 / (300 − 20t) (D1) and
//    1 / chestDToolOneIn(t, 2) = 1 / (1500 − 100t) (D2), "a hit grants a random unowned D tool (lantern at half
//    weight)". Chest gear (CHEST_GEAR_ONE_IN) is not a collection-log entry (the chest_t<t> sections hold the four
//    unlocks and, on even tiers, the extender and reducer only), so it is left out.
//  - Collection log: skilling_gather holds barding_notes and "the first Treasure Scroll of each tier from Bard actions"
//    (scroll_t0..t10) and the first chest of each tier (treasure_chest_t0..t10); chest_t<t> the chest's unlocks;
//    chest_d1 / chest_d2 the D tools.
//
// The model (simulate.js, allocate.js; expected values, the same expectation-level treatment as Λ):
//  - a Bard track makes scrolls of tier j at successful actions per hour × P(tier j); a Discover track makes steps at
//    successful actions per hour × scrollStepChance(Discover level);
//  - the chests of each tier are the Treasure Scroll queue's (Task 7h, Ruling AE; scrollQueue below), not a choice:
//    Discover "can complete a random step on one of your treasure scrolls", travel completes steps on the held
//    scrolls ("when you pass near the target location"; the owner confirms steps complete by going to locations),
//    scrolls can't be discarded, and at most B = 1 + n are held per tier (n = Discover tools owned). So every held
//    scroll gets steps at λ = r + D/H (D: Discover's steps per hour, r: travel steps per held scroll per hour, measured,
//    travelRate; H: scrolls held), a tier finishes c_t = min(a_t, Bλ/s_t) chests per hour, and a scroll dropped while B
//    of its tier are held is lost (the client does not say what happens to it; that is the conservative reading: the
//    excess a_t − c_t). Discover is taken to land uniformly on the held scrolls (the client's "a random step on one of
//    your treasure scrolls" could also mean uniform over the steps left; the client bundle could not be read to settle
//    it: an unmodelled note). An expectation-level fluid fixed point (stationary: the scrolls held at the start are
//    not tracked).
//  - the split's LP (allocate.js) has a chest column per tier made, held to the queue's chests for the split it
//    returns by linear rows for a classification of the tiers (full or arrival-limited, queueRows; simulate.js
//    queueSolve enumerates every classification when one Bard track makes the scrolls, else iterates the
//    classification and searches the neighbouring ones), so it cannot send steps to a tier.
//  - travel not measured (no knowledge.scrollSteps): r = 0, and an unmodelled note says chests come sooner in the game.
//  - a chest's loot is Λ per chest: an unlock of its tier rolls/(100 + 50t) each; the D tools are two missing-only
//    groups (drops.js: a hit gives one you don't own; the lantern, at half weight, arrives last in the group's order);
//    the extender and reducer families are sequential (lowest unowned tier first): only the family's lowest missing
//    item is open, as a single entry, and a chest serves it when its tier allows it (t even, t ≥ 2 × its index); once it
//    is owned the next one opens. Each stage is a true first-hit (memoryless), so its 0.5 crossing is exact; the
//    stages' medians are added, where the median of their sum would be a little later (unmodelled: the hypoexponential
//    median of a family's stages). The first chest of a tier is a single entry at Λ = chests of that tier.

/** Bard loot weights (client). */
export const BARD_NON_SCROLL_WEIGHT_TOTAL = 297; // 195 gold + 60 raw scraps + 30 misc + 12 nothing
export const BARD_SCROLL_WEIGHT_PER_TIER = 1;
export const MAX_TIER = 10;
/** The highest scroll tier a Bard activity of tier t drops (client bardScrollMaxTier). */
export const bardScrollMaxTier = t => Math.min(MAX_TIER, (t || 0) + 1);
/** P(a scroll of tier j | a successful Bard action of activity tier t). */
export function scrollChance(t, j) {
  const top = bardScrollMaxTier(t);
  if (!(j >= 0 && j <= top)) return 0;
  return BARD_SCROLL_WEIGHT_PER_TIER / (BARD_NON_SCROLL_WEIGHT_TOTAL + (top + 1) * BARD_SCROLL_WEIGHT_PER_TIER);
}
/** P(gold | a successful Bard action of activity tier t): 195 of the whole table (297 + the scroll tiers). */
export const bardGoldChance = t => 195 / (BARD_NON_SCROLL_WEIGHT_TOTAL + (bardScrollMaxTier(t) + 1) * BARD_SCROLL_WEIGHT_PER_TIER);
export const scrollSteps = t => Math.ceil((t + 1) / 2);
export const scrollStepChance = lv => 0.02 + (Math.min(99, Math.max(1, lv || 1)) - 1) / 98 * 0.08;
export const chestCompletionXP = t => (t + 1) * 250;
export const chestRolls = t => Math.ceil((t + 1) / 2);
export const chestUnlockOneIn = t => 100 + 50 * t;
export const chestSpecialOneIn = t => 300 - 20 * t;
export const chestDToolOneIn = (t, d) => (d === 2 ? 1500 - 100 * t : 300 - 20 * t);
export const CHEST_SPECIAL_TIER_KEYS = ['t1', 't2', 't3', 't4', 't5', 'c'];
export const CHEST_UNLOCKS = ['enchanted_compass', 'coin_purse', 'looters_sack', 'wayfarer_wrap'];
export const CHEST_FAMILIES = ['extender', 'reducer'];
export const TIERS = Array.from({ length: MAX_TIER + 1 }, (_, t) => t);

/** Production column id of a chest tier (allocate.js aux: 't00'..'t10', so sorted ids are in tier order) and the scroll
 * pool it draws on. */
export const chestCol = t => 't' + String(t).padStart(2, '0');
export const scrollPool = t => 'scroll:t' + t;
export const STEPS_POOL = 'steps';

/**
 * The chest and scroll log entries the game data has (an item missing from m.items is left out), each { id, keys }:
 * keys[0] its own key (an unlock's '<bucket>:<id>', else 'log:<section>:<id>'), and the collection's
 * 'log:<section>:<id>', either counting as owned. { unlocks: [[entry] per tier], families: { extender: [entry or null
 * by index], reducer }, d: { 1: [entries, lantern last], 2 }, scrolls: [entry or null per tier], chests: [entry or null
 * per tier], notes: entry or null }. `keyOf(m, id, section)` is drops.js's.
 */
const logMemo = new WeakMap();
export function chestLog(m, keyOf) {
  const items = m.items || {};
  let L = logMemo.get(items);
  if (L) return L;
  const entry = (id, section) => (items[id] ? { id, keys: [...new Set([keyOf(m, id, section), 'log:' + section + ':' + id])] } : null);
  const unlocks = TIERS.map(t => CHEST_UNLOCKS.map(f => entry(f + '_t' + t, 'chest_t' + t)).filter(Boolean));
  const families = {};
  for (const f of CHEST_FAMILIES) families[f] = CHEST_SPECIAL_TIER_KEYS.map((k, i) => entry(f + '_' + k, 'chest_t' + 2 * i));
  const d = { 1: [], 2: [] };
  for (const id of Object.keys(items).sort()) {
    const it = items[id];
    if (it && (it.dtool === 1 || it.dtool === 2)) d[it.dtool].push(entry(id, 'chest_d' + it.dtool));
  }
  // the lantern is at half weight: the last of its group in arrival order
  const lanternLast = (a, b) => (a.id.startsWith('enchanted_lantern') ? 1 : 0) - (b.id.startsWith('enchanted_lantern') ? 1 : 0);
  d[1].sort(lanternLast); d[2].sort(lanternLast);
  L = {
    unlocks, families, d,
    scrolls: TIERS.map(t => entry('scroll_t' + t, 'skilling_gather')),
    chests: TIERS.map(t => entry('treasure_chest_t' + t, 'skilling_gather')),
    notes: entry('barding_notes', 'skilling_gather'),
  };
  logMemo.set(items, L);
  return L;
}

/** Every own key (keys[0]) of the chest and scroll log entries: chests and scrolls don't drop from one track alone. */
export function chestKeys(m, keyOf) {
  const L = chestLog(m, keyOf), out = new Set();
  const add = e => { if (e) out.add(e.keys[0]); };
  L.unlocks.flat().forEach(add);
  for (const f of CHEST_FAMILIES) L.families[f].forEach(add);
  L.d[1].forEach(add); L.d[2].forEach(add);
  L.chests.forEach(add);
  return out;
}

/**
 * What one chest of tier t gives the entries `owned` (e => boolean) says you lack: { singles: [{ key, perUnit }],
 * groups: [{ key: 'group:chest_d<d>', group: true, keys, perUnit }] } (perUnit: Λ per chest; a group's hits per chest).
 */
export function chestYield(L, t, owned) {
  const singles = [], groups = [], rolls = chestRolls(t);
  if (L.chests[t] && !owned(L.chests[t])) singles.push({ key: L.chests[t].keys[0], perUnit: 1 });
  for (const e of L.unlocks[t]) if (!owned(e)) singles.push({ key: e.keys[0], perUnit: rolls / chestUnlockOneIn(t) });
  if (t % 2 === 0) {
    for (const f of CHEST_FAMILIES) {
      // the family's lowest missing tier (an item the game data lacks is skipped); a chest of tier t reaches index ≤ t/2
      const i = L.families[f].findIndex(e => e && !owned(e));
      if (i >= 0 && 2 * i <= t) singles.push({ key: L.families[f][i].keys[0], perUnit: rolls / chestSpecialOneIn(t) });
    }
  }
  for (const d of [1, 2]) {
    const keys = L.d[d].filter(e => !owned(e)).map(e => e.keys[0]);
    if (keys.length) groups.push({ key: 'group:chest_d' + d, group: true, keys, perUnit: rolls / chestDToolOneIn(t, d) });
  }
  return { singles, groups };
}

/**
 * The Treasure Scroll queue (Task 7h, Ruling AE): the long-run chests of each tier per hour for scrolls made at a[t] per
 * hour (Bard), Discover steps at D per hour, travel steps at r per held scroll per hour and at most B scrolls held per
 * tier. An expectation-level fluid fixed point, the same treatment as Λ.
 *
 * Every held scroll gets steps at λ = r + D/H (H = scrolls held over all tiers: Discover lands uniformly on the held
 * scrolls). A tier-t scroll needs s_t = scrollSteps(t) steps, so with B held its tier finishes at most Bλ/s_t chests
 * per hour: c_t = min(a_t, Bλ/s_t), and it holds h_t = c_t s_t / λ scrolls (Little's law; = B when full, a_t > Bλ/s_t).
 * λ solves λ = r + D/H(λ), H(λ) = Σ_t min(a_t s_t / λ, B). (λ − r) H(λ) is increasing in λ > r, −D at λ = r and
 * Σ a s − D at ∞, so there is one root when D < Σ_t a_t s_t; on each interval between the thresholds θ_t = a_t s_t / B
 * the full set F = { θ_t > λ } is fixed and the root is the positive one of
 *   B|F| λ² + (A_L − r B|F| − D) λ − r A_L = 0   (A_L = Σ over the other tiers of a_t s_t).
 * D ≥ Σ a s: every scroll is finished as it comes, nothing is held (λ = ∞, c = a, h = 0). No step at all (D = r = 0):
 * λ = 0, every tier made is full, no chest.
 * Returns { lambda, c: [per tier], h: [per tier], full: [bool per tier] } (arrays over TIERS).
 */
export function scrollQueue({ a, D = 0, r = 0, B = 1 }) {
  const n = TIERS.length, c = new Array(n).fill(0), h = new Array(n).fill(0), full = new Array(n).fill(false);
  const at = t => (a && a[t] > 0 && a[t] < Infinity ? a[t] : 0);
  D = D > 0 ? D : 0; r = r > 0 ? r : 0;
  let S = 0;
  const made = [];
  for (const t of TIERS) if (at(t) > 0) { made.push(t); S += at(t) * scrollSteps(t); }
  if (!made.length) return { lambda: D > 0 ? Infinity : r, c, h, full };
  if (D >= S) { for (const t of made) c[t] = at(t); return { lambda: Infinity, c, h, full }; }
  let lambda;
  if (D === 0 && r === 0) lambda = 0;
  else {
    // thresholds ascending; the root lies below the first θ where (θ − r) H(θ) ≥ D
    const th = made.map(t => at(t) * scrollSteps(t) / B).sort((x, y) => x - y);
    const g = l => { let H = 0; for (const t of made) H += Math.min(at(t) * scrollSteps(t) / l, B); return (l - r) * H - D; };
    let hi = Infinity, lo = r;
    for (const x of th) { if (x <= r) continue; if (g(x) >= 0) { hi = x; break; } lo = x; }
    // on (lo, hi): full = θ_t ≥ hi
    let nF = 0, AL = 0;
    for (const t of made) { const s = at(t) * scrollSteps(t); if (s / B >= hi) nF++; else AL += s; }
    if (nF === 0) lambda = r * AL / (AL - D);
    else {
      const qa = B * nF, qb = AL - r * B * nF - D, qc = -r * AL;
      const disc = Math.sqrt(qb * qb - 4 * qa * qc);
      lambda = qb <= 0 ? (-qb + disc) / (2 * qa) : (-2 * qc) / (qb + disc);
    }
    if (lambda < lo) lambda = lo;
    if (lambda > hi) lambda = hi;
  }
  for (const t of made) {
    const s = scrollSteps(t);
    if (at(t) * s > B * lambda) { full[t] = true; h[t] = B; c[t] = B * lambda / s; }
    else { c[t] = at(t); h[t] = at(t) * s / lambda; }
  }
  return { lambda, c, h, full };
}

/** r: travel step completions per held scroll per hour from knowledge.scrollSteps() ({ tier: { travelPerHeldHour,
 * heldHours } }): the held-hours-weighted mean over the tiers with held hours (one rate for every tier: the server picks
 * each step's node, nothing ties it to the tier). null when nothing is measured. */
export function travelRate(measured) {
  let w = 0, s = 0;
  for (const k in measured || {}) {
    const e = measured[k];
    if (!e || !(e.heldHours > 0) || !(e.travelPerHeldHour >= 0)) continue;
    w += e.heldHours; s += e.heldHours * e.travelPerHeldHour;
  }
  return w > 0 ? s / w : null;
}

/**
 * The LP rows (allocate.js aux.rows) that make a split's chest columns follow the queue for one classification of the
 * tiers (Task 7h). spec: { tiers: [t], scrolls: { trackId: [a_t per hour] }, steps: { trackId: steps per hour },
 * tracks: [every candidate id], r, B }; cls: { full: Set of tiers, lambda: λ to linearise the travel term at,
 * validity: bool }. Over a stretch of T = Σ h hours, A_t = Σ_i h_i a_it scrolls and D = Σ_i h_i d_i steps are made:
 *  - a tier not full finishes every scroll made: C_t = A_t;
 *  - the full tiers get equal steps: s_t C_t = s_f C_f (f: the first full tier), and C_t ≤ A_t;
 *  - steps are conserved: Σ_F s_t C_t + (1 − r/λ) Σ_L s_t A_t = D + r B |F| T (the travel on the arrival-limited
 *    tiers, r h_t T = r s_t A_t / λ, is linearised at cls.lambda; exact when r = 0); with no full tier,
 *    D ≥ (1 − r/λ) Σ s_t A_t (every scroll can be finished; steps beyond that land on nothing);
 *  - cls.validity also asks the split to keep the classification: s_t A_t ≤ s_f C_f for the tiers not full.
 */
export function queueRows(spec, cls) {
  const { tiers, scrolls, steps, tracks, r, B } = spec;
  const F = tiers.filter(t => cls.full.has(t)), L = tiers.filter(t => !cls.full.has(t));
  const rho = r > 0 && cls.lambda > 0 && cls.lambda < Infinity ? 1 - r / cls.lambda : 1;
  const rows = {};
  const A = (t, k) => { const o = {}; for (const id in scrolls) { const v = scrolls[id][t]; if (v > 0) o[id] = (o[id] || 0) + k * v; } return o; };
  for (const t of L) rows['L' + chestCol(t)] = { tracks: A(t, -1), cols: { [chestCol(t)]: 1 }, eq: true };
  for (const t of F) rows['F' + chestCol(t)] = { tracks: A(t, 1), cols: { [chestCol(t)]: -1 } };
  const f = F[0];
  for (const t of F.slice(1)) rows['K' + chestCol(t)] = { tracks: {}, cols: { [chestCol(t)]: scrollSteps(t), [chestCol(f)]: -scrollSteps(f) }, eq: true };
  // conservation: Σ_F s C + Σ_i h_i (ρ Σ_L s a_it − d_i − r B |F|) = 0, or with no full tier Σ_i h_i (d_i − ρ Σ_L s a_it) ≥ 0
  const tr = {};
  const put = (id, v) => { if (v) tr[id] = (tr[id] || 0) + v; };
  const sign = F.length ? 1 : -1;
  for (const t of L) for (const id in scrolls) { const v = scrolls[id][t]; if (v > 0) put(id, sign * rho * scrollSteps(t) * v); }
  for (const id in steps) put(id, -sign * steps[id]);
  if (F.length && r > 0) for (const id of tracks) put(id, -r * B * F.length);
  const cols = {};
  for (const t of F) cols[chestCol(t)] = scrollSteps(t);
  rows.S = { tracks: tr, cols, eq: F.length > 0 };
  if (cls.validity && F.length) for (const t of L) rows['V' + chestCol(t)] = { tracks: A(t, -scrollSteps(t)), cols: { [chestCol(f)]: scrollSteps(f) } };
  return rows;
}

/**
 * The key of a classification (queueRows' cls) for simulate.js's cycle check: the tiers full ('F') or not ('L') in
 * spec.tiers' order, 'v' with the validity rows, and with travel (spec.r > 0) λ to 9 significant digits. The map from
 * a classification to the next is deterministic but for round-off (warm and cold bases differ in the last bits), so a
 * cycle comes back to the same λ only to round-off; λ rounded makes it the same key.
 */
export function queueKey(spec, cls) {
  const k = spec.tiers.map(t => (cls.full.has(t) ? 'F' : 'L')).join('') + (cls.validity ? 'v' : '');
  if (!(spec.r > 0)) return k;
  const l = cls.lambda;
  return k + ':' + (Number.isFinite(l) ? Number(l.toPrecision(9)) : String(l));
}
