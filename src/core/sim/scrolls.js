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
// The model (simulate.js, allocate.js; an expected-value flow, the same expectation-level treatment as Λ):
//  - a Bard track makes scrolls of tier j at successful actions per hour × P(tier j); a Discover track makes steps at
//    successful actions per hour × scrollStepChance(Discover level);
//  - chests of tier j are an LP production column c_j ≥ 0: c_j ≤ the scrolls of tier j made, Σ_j scrollSteps(j) c_j ≤
//    the steps made. The real process is a queue (a step lands on a random step of a random held scroll, at most
//    1 + n scrolls are held per tier); the flow model is a relaxation of it, not its expected value: the LP chooses which tiers Discover's steps go to, while
//    the client lands a step on "a random step on one of your treasure scrolls". It is optimistic when steps are scarce
//    (Bard at high tiers keeps every tier's held stock full, so only a share of the steps reaches a wanted tier: up to
//    ~11× fewer for a single tier) and pessimistic when scrolls are scarce (the lex-min split makes only the chests the
//    requirements need). A drop at the
//    holding limit is lost (the client does not say what happens to it; that is the conservative reading); in the
//    flow model a lost drop is a scroll the LP does not turn into a chest, so the limit changes no rate.
//  - unmodelled (no client data: which node each step targets is the server's): steps completed by passing a node
//    while travelling. They only make real chests come sooner.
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
