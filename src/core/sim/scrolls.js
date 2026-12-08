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
//    modelled, so none): chestBonus in simulate.js, Steven).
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
//  - a scroll step's target is a location, uniform over all the world's nodes (the owner, 7 Dec: you complete it by
//    going there, like a quest step; the client completes it when you pass within SCROLL_PROXIMITY_RADIUS = 20 of its
//    node while travelling). So steps come three ways: Discover "can complete a random step on one of your treasure
//    scrolls" (uniform over the held scrolls, Ruling AE), ordinary travel passing a target (r_pass per held scroll per
//    hour: 0 in the model, an unmodelled note; the measured knowledge.scrollSteps is a check in the app, not read), and
//    directed trips to the targets (Task 7h2, Ruling AP): a choice of the split, τ hours per step (tripExtraPx / move
//    speed, simulate.js tripTau), aimed at one tier's scrolls;
//  - the chests of each tier are the Treasure Scroll queue's (Task 7h, Ruling AE; Task 7h2; scrollQueue below):
//    scrolls can't be discarded, and at most B = 1 + n are held per tier (n = Discover tools owned). So every held
//    tier-t scroll gets steps at λ_t = r_pass + D/H + x_t/h_t (D: Discover's steps per hour, H: scrolls held, x_t:
//    directed steps per hour into tier t, h_t: tier-t scrolls held), a tier finishes c_t = min(a_t, (Bμ + x_t)/s_t)
//    chests per hour (μ = r_pass + D/H), and a scroll dropped while B of its tier are held is lost (the client does not
//    say what happens to it; that is the conservative reading: the excess a_t − c_t). Discover is taken to land
//    uniformly on the held scrolls (the client's "a random step on one of your treasure scrolls" could also mean
//    uniform over the steps left; the client bundle could not be read to settle it: an unmodelled note). An
//    expectation-level fluid fixed point (stationary: the scrolls held at the start are not tracked).
//  - the split's LP (allocate.js) has a chest column per tier made and a trip track per tier made ('trip:t<k>': τ hours
//    of the split per directed step, no XP, no drops), the chest columns held to the queue's chests for the split it
//    returns by linear rows for a classification of the tiers (full or arrival-limited, queueRows; simulate.js
//    queueSolve), so it can't send Discover's steps to a tier, only its trips.
//  - no map to cost the trips (no node where the tracks work, as in the test fixtures, and no ctx.scrollTrip): no trip
//    tracks, and an unmodelled note.
//  - a chest's loot is Λ per chest: an unlock of its tier rolls/(100 + 50t) each; the D tools are two missing-only
//    groups (drops.js: a hit gives one you don't own; the lantern, at half weight, arrives last in the group's order);
//    the extender and reducer families are sequential (lowest unowned tier first): only the family's lowest missing
//    item is open, as a single entry, and a chest serves it when its tier allows it (t even, t ≥ 2 × its index); once it
//    is owned the next one opens. Each stage is a true first-hit (memoryless), expected at Λ = 1, and the
//    stages are sequential, so their expected arrivals add exactly (Ruling AR, Task AR). The first chest of a tier is
//    an entry at Λ = chests of that tier, rolled in parallel with its tier's unlocks (drops.parallelFamilies).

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
// The misc entry of Bard's table (client constants, game.js): BARD_MISC_WEIGHT 30 of the table, and inside it
// BARD_MISC_LOWER_RAW_WEIGHT 5, LOWER_PROCESSED 3, SAME_RAW 1.5, SAME_PROCESSED 0.5, JAR_OF_SWEAT 0, BARDING_NOTES 4,
// LIFE_SOUP 0.5 (14.5 in all). scapewatchatlas.com/systems/bard (read 8 Dec 2026) lists the same weights from
// Constants.js and says each action rolls the weighted table. Not published: which misc entries a tier has (a tier 0
// activity has no lower tier) and how many notes a drop gives.
export const BARD_MISC_WEIGHT = 30;
export const BARD_MISC_WEIGHTS = Object.freeze({ lowerRaw: 5, lowerProcessed: 3, sameRaw: 1.5, sameProcessed: 0.5, jarOfSweat: 0, bardingNotes: 4, lifeSoup: 0.5 });
/**
 * P(Barding Notes | a successful Bard action of activity tier t), at least: the misc entry's share of the table times
 * the notes' share of the misc weights with every misc entry in it (an entry a tier does not have only raises the
 * notes' share).
 */
export function bardNotesChance(t) {
  let sum = 0;
  for (const k in BARD_MISC_WEIGHTS) sum += BARD_MISC_WEIGHTS[k];
  return BARD_MISC_WEIGHT / (BARD_NON_SCROLL_WEIGHT_TOTAL + (bardScrollMaxTier(t) + 1) * BARD_SCROLL_WEIGHT_PER_TIER) * BARD_MISC_WEIGHTS.bardingNotes / sum;
}
export const scrollSteps = t => Math.ceil((t + 1) / 2);
export const scrollStepChance = lv => 0.02 + (Math.min(99, Math.max(1, lv || 1)) - 1) / 98 * 0.08;
export const chestCompletionXP = t => (t + 1) * 250;
// a chest opened while a Potion of Discovery is active rolls its chestBonusRolls more (+1 at T5, +2 at T8), and opening
// spends no charge (Steven, 7 Dec 2026, from other players; the client only shows "+N treasure chest rolls")
export const chestRolls = (t, bonus = 0) => Math.ceil((t + 1) / 2) + bonus;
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
export function chestYield(L, t, owned, bonus = 0) {
  const singles = [], groups = [], rolls = chestRolls(t, bonus);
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
 * The Treasure Scroll queue (Task 7h, Ruling AE; directed steps, Task 7h2, Ruling AP): the long-run chests of each tier
 * per hour for scrolls made at a[t] per hour (Bard), Discover steps at D per hour, passive steps at r per held scroll
 * per hour (r_pass: ordinary travel passing a target; 0 in the model, simulate.js), directed steps at x[t] per hour into
 * tier t (trips to its scrolls' targets) and at most B scrolls held per tier. An expectation-level fluid fixed point,
 * the same treatment as Λ.
 *
 * A held tier-t scroll gets steps at λ_t = μ + x_t/h_t: μ = r + D/H is the same for every held scroll (H = scrolls held
 * over all tiers: Discover lands uniformly on them), and the directed steps go to tier t only (useless when it has no
 * arrivals). A scroll needs s_t = scrollSteps(t) steps, so tier t takes w_t = (a_t s_t − x_t)⁺ steps per hour from μ
 * (directed steps beyond a_t s_t are wasted: nothing is held to take them). With B held it gets at most Bμ of them:
 *   full (w_t > Bμ): h_t = B, c_t = (Bμ + x_t)/s_t (a full tier gains x_t/s_t chests from its directed steps);
 *   arrival-limited: c_t = a_t, h_t = w_t/μ (Little's law; directed steps complete its scrolls one for one, freeing
 *   slots, so μ rises for the others);
 * that is c_t = min(a_t, (Bμ + x_t)/s_t). μ solves μ = r + D/H(μ), H(μ) = Σ_t min(w_t/μ, B): the 7h queue with a_t s_t
 * replaced by w_t. (μ − r) H(μ) is increasing in μ > r, −D at μ = r and Σ w − D at ∞, so there is one root when
 * D < Σ_t w_t; on each interval between the thresholds θ_t = w_t / B the full set F = { θ_t > μ } is fixed and the root
 * is the positive one of
 *   B|F| μ² + (W_L − r B |F| − D) μ − r W_L = 0   (W_L = Σ over the other tiers of w_t).
 * D ≥ Σ w: every scroll is finished as it comes (μ = ∞, c = a, h = 0). No passive step (D = r = 0): μ = 0, every tier
 * with work left sits full and finishes x_t/s_t.
 * Returns { lambda: μ, c: [per tier], h: [per tier], full: [bool per tier] } (arrays over TIERS).
 */
export function scrollQueue({ a, D = 0, r = 0, B = 1, x = null }) {
  const n = TIERS.length, c = new Array(n).fill(0), h = new Array(n).fill(0), full = new Array(n).fill(false);
  const at = t => (a && a[t] > 0 && a[t] < Infinity ? a[t] : 0);
  const xt = t => (x && x[t] > 0 && x[t] < Infinity ? x[t] : 0);
  D = D > 0 ? D : 0; r = r > 0 ? r : 0;
  let S = 0;
  const made = [], w = new Array(n).fill(0);
  for (const t of TIERS) if (at(t) > 0) { made.push(t); w[t] = Math.max(0, at(t) * scrollSteps(t) - xt(t)); S += w[t]; }
  if (!made.length) return { lambda: D > 0 ? Infinity : r, c, h, full };
  if (D >= S) { for (const t of made) c[t] = at(t); return { lambda: Infinity, c, h, full }; }
  let lambda;
  if (D === 0 && r === 0) lambda = 0;
  else {
    // thresholds ascending; the root lies below the first θ where (θ − r) H(θ) ≥ D
    const th = made.map(t => w[t] / B).filter(v => v > 0).sort((p, q) => p - q);
    const g = l => { let H = 0; for (const t of made) H += Math.min(w[t] / l, B); return (l - r) * H - D; };
    let hi = Infinity, lo = r;
    for (const v of th) { if (v <= r) continue; if (g(v) >= 0) { hi = v; break; } lo = v; }
    // on (lo, hi): full = θ_t ≥ hi
    let nF = 0, WL = 0;
    for (const t of made) { if (w[t] / B >= hi) nF++; else WL += w[t]; }
    if (nF === 0) lambda = r * WL / (WL - D);
    else {
      const qa = B * nF, qb = WL - r * B * nF - D, qc = -r * WL;
      const disc = Math.sqrt(qb * qb - 4 * qa * qc);
      lambda = qb <= 0 ? (-qb + disc) / (2 * qa) : (-2 * qc) / (qb + disc);
    }
    if (lambda < lo) lambda = lo;
    if (lambda > hi) lambda = hi;
  }
  for (const t of made) {
    const s = scrollSteps(t);
    if (w[t] > B * lambda) { full[t] = true; h[t] = B; c[t] = Math.min(at(t), (B * lambda + xt(t)) / s); }
    else { c[t] = at(t); h[t] = lambda > 0 ? w[t] / lambda : 0; }
  }
  return { lambda, c, h, full };
}

/** The client's SCROLL_PROXIMITY_RADIUS: a step completes when you pass within this many map units of its target. */
export const SCROLL_PROXIMITY_RADIUS = 20;
/** The split's track id of the directed trips to tier t's scrolls (simulate.js; Task 7h2). */
export const tripId = t => 'trip:t' + t;
/** The track id of the directed trips to tier t's scrolls walked on a movement potion: 'trip:t<k>:potion'. */
export const potionTripId = t => tripId(t) + ':potion';

/**
 * The expected extra travel (map units) of one directed scroll step (Task 7h2, Ruling AP): you leave work node a, go to
 * the step's target g and on to work node b, instead of a → b:
 *   E[(d(a, g) − R)⁺ + (d(g, b) − R)⁺ − d(a, b)],   R = SCROLL_PROXIMITY_RADIUS,
 * crediting the radius at both ends of the trip (at most the leg: a target within R of a is done on leaving). g is
 * uniform over every node of the model (the server picks targets at random over all locations); a and b are uniform,
 * independently, over `workIds` (simulate.js: the nodes where the split's tracks work), so the expectation splits into
 * E_a[mean_g (d(a, g) − R)⁺] + E_b[mean_g (d(g, b) − R)⁺] − E_{a,b}[d(a, b)], each an exact finite mean. d is the
 * model's walking distance (geo.dist, the game's path: node → bank → bank path → bank → node; teleport charges are
 * not credited). Clamped at 0. The per-node means are cached per model, the result per model and node set, so a set
 * seen before costs one lookup. null when no work node is on the map (or the map has no nodes).
 */
const tripMemo = new WeakMap();
export function tripExtraPx(m, workIds) {
  const byId = m && m.nodesById;
  if (!byId || typeof m.dist !== 'function') return null;
  const W = [...new Set(workIds || [])].filter(id => byId[id]).sort();
  if (!W.length) return null;
  let M = tripMemo.get(byId);
  if (!M) tripMemo.set(byId, M = { all: Object.keys(byId).sort(), from: new Map(), to: new Map(), sets: new Map() });
  const key = W.join('\0');
  const hit = M.sets.get(key);
  if (hit !== undefined) return hit;
  const R = SCROLL_PROXIMITY_RADIUS, N = M.all.length;
  const legMean = (memo, id, out) => {
    let v = memo.get(id);
    if (v !== undefined) return v;
    let s = 0;
    for (const g of M.all) s += Math.max(0, (out ? m.dist(id, g) : m.dist(g, id)) - R);
    memo.set(id, v = s / N);
    return v;
  };
  let go = 0, back = 0, ab = 0;
  for (const a of W) { go += legMean(M.from, a, true); back += legMean(M.to, a, false); }
  for (const a of W) for (const b of W) ab += m.dist(a, b);
  const v = Math.max(0, (go + back) / W.length - ab / (W.length * W.length));
  M.sets.set(key, v);
  return v;
}

/**
 * The LP rows (allocate.js aux.rows) that make a split's chest columns follow the queue for one classification of the
 * tiers (Task 7h; directed trips, Task 7h2). spec: { tiers: [t], scrolls: { trackId: [a_t per hour] }, steps: {
 * trackId: steps per hour }, tracks: [every candidate id], r, B, trips: { t: trip track id } or null, tau: hours per
 * directed step }; cls: { full: Set of tiers, lambda: μ to linearise the passive term at, validity: bool }. Over a
 * stretch of T = Σ h hours, A_t = Σ_i h_i a_it scrolls, D = Σ_i h_i d_i Discover steps and X_t = h_trip(t) / τ directed
 * steps to tier t are made; W_t = s_t A_t − X_t is the tier's work left to μ (scrollQueue's w_t):
 *  - a tier not full finishes every scroll made: C_t = A_t, and its directed steps don't exceed its work: W_t ≥ 0
 *    (beyond it they would be wasted, which never pays);
 *  - the full tiers get equal passive steps: s_t C_t − X_t = s_f C_f − X_f (f: the first full tier; = B μ T), ≥ 0, and
 *    C_t ≤ A_t;
 *  - steps are conserved: Σ_F (s_t C_t − X_t) + (1 − r/μ) Σ_L W_t = D + r B |F| T (the passive steps on the
 *    arrival-limited tiers, r h_t T = r W_t / μ, are linearised at cls.lambda; exact when r = 0); with no full tier,
 *    D ≥ (1 − r/μ) Σ_L W_t (every scroll can be finished; steps beyond that land on nothing);
 *  - cls.validity also asks the split to keep the classification: W_t ≤ s_f C_f − X_f for the tiers not full.
 * Every row is linear in the hours and the chest columns, so the trip columns are tracks like any other.
 */
export function queueRows(spec, cls) {
  const { tiers, scrolls, steps, tracks, r, B } = spec;
  const trips = spec.trips || null, kx = trips ? 1 / spec.tau : 0;
  // trips walked on a movement potion (simulate.js: spec.potTrips, spec.potTau): a second trip track per tier with its
  // own τ, in every row the plain one is in
  const pt = trips && spec.potTrips ? spec.potTrips : null, kp = pt ? 1 / spec.potTau : 0;
  const F = tiers.filter(t => cls.full.has(t)), L = tiers.filter(t => !cls.full.has(t));
  const rho = r > 0 && cls.lambda > 0 && cls.lambda < Infinity ? 1 - r / cls.lambda : 1;
  const rows = {};
  const A = (t, k) => { const o = {}; for (const id in scrolls) { const v = scrolls[id][t]; if (v > 0) o[id] = (o[id] || 0) + k * v; } return o; };
  // X_t's coefficient k on the trip track of tier t, added to the row's tracks o
  const Xt = (o, t, k) => {
    if (trips && trips[t]) o[trips[t]] = (o[trips[t]] || 0) + k * kx;
    if (pt && pt[t]) o[pt[t]] = (o[pt[t]] || 0) + k * kp;
    return o;
  };
  for (const t of L) {
    rows['L' + chestCol(t)] = { tracks: A(t, -1), cols: { [chestCol(t)]: 1 }, eq: true };
    if (trips && trips[t]) rows['W' + chestCol(t)] = { tracks: Xt(A(t, scrollSteps(t)), t, -1), cols: {} };
  }
  for (const t of F) rows['F' + chestCol(t)] = { tracks: A(t, 1), cols: { [chestCol(t)]: -1 } };
  const f = F[0];
  for (const t of F.slice(1)) rows['K' + chestCol(t)] = { tracks: Xt(Xt({}, t, -1), f, 1), cols: { [chestCol(t)]: scrollSteps(t), [chestCol(f)]: -scrollSteps(f) }, eq: true };
  if (F.length && trips && F.some(t => trips[t])) rows['P' + chestCol(f)] = { tracks: Xt({}, f, -1), cols: { [chestCol(f)]: scrollSteps(f) } };
  // conservation: Σ_F (s C − X) + Σ_i h_i (ρ Σ_L s a_it − d_i − r B |F|) − ρ Σ_L X = 0, or with no full tier
  // Σ_i h_i (d_i − ρ Σ_L s a_it) + ρ Σ_L X ≥ 0
  const tr = {};
  const put = (id, v) => { if (v) tr[id] = (tr[id] || 0) + v; };
  const sign = F.length ? 1 : -1;
  for (const t of L) {
    for (const id in scrolls) { const v = scrolls[id][t]; if (v > 0) put(id, sign * rho * scrollSteps(t) * v); }
    if (trips && trips[t]) put(trips[t], -sign * rho * kx);
    if (pt && pt[t]) put(pt[t], -sign * rho * kp);
  }
  for (const t of F) { if (trips && trips[t]) put(trips[t], -kx); if (pt && pt[t]) put(pt[t], -kp); }
  for (const id in steps) put(id, -sign * steps[id]);
  if (F.length && r > 0) for (const id of tracks) put(id, -r * B * F.length);
  const cols = {};
  for (const t of F) cols[chestCol(t)] = scrollSteps(t);
  rows.S = { tracks: tr, cols, eq: F.length > 0 };
  if (cls.validity && F.length) for (const t of L) rows['V' + chestCol(t)] = { tracks: Xt(Xt(A(t, -scrollSteps(t)), t, 1), f, -1), cols: { [chestCol(f)]: scrollSteps(f) } };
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
