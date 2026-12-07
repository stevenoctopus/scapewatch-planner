// Barter almanacs, task automaters (relics) and telescopes (Task 7g): the game client's rules (play.scapewatch.com
// bundle build bb1d2538 and its changelog, read 7 Dec 2026), and the collection-log entries they price.
//
// Client constants and text:
//  - Almanacs: ALMANAC_SKILLS ['farm', 'brew']; ALMANAC_ITEM_PREFIX { farm: 'farmers_almanac', brew: 'brewers_almanac' };
//    almanacItemId(skill, line) = prefix + '_t' + line; ALMANAC_LINES [{ tier: 1, oneInBase: 4000, oneInPerTier: 300 },
//    { tier: 2, oneInBase: 20000, oneInPerTier: 1500 }]; almanacOneIn(line, t) = oneInBase − oneInPerTier × t for the
//    activity tier t in 0..10. "From Barter actions, tier-matched: T1 line 1/{4000} (T0) to 1/{1000} (T10), T2 line
//    1/{20000} to 1/{5000} per successful action. A hit grants a random unowned almanac of its line". So each line is a
//    missing-only group of 2 (the farmers' and the brewers' almanac of that line, drops.js groups) rolled per
//    successful Barter action at the Barter activity's tier. A lucky Barter action pays 2x rewards, so it counts twice
//    (rates.js successPerHour, as for Thief's Gauntlets).
//  - Task automaters (RELIC_KINDS, kind → applicableTaskKinds): lucky_protractor, questing_sextant, altimeter and
//    bulk_loupe (skilling, slay), skill_chronometer and material_caliper (skilling), slay_chronometer (slay). Variants
//    novice / adept / expert, oneInDropChance 100 / 500 / 1000; item ids <variant>_<kind> (ALL_RELIC_ITEM_IDS).
//    Changelog: "Novice rolls 1/100 from a task completion, Adept rolls 1/500 after you own Novice, Expert rolls 1/1000
//    after you own Adept". So per completed task of an applicable kind each kind rolls its next unowned variant:
//    sequential stages, only the lowest missing variant is open (a single entry), and the next opens when it lands.
//  - Telescopes: TELESCOPE_TIERS 11, TELESCOPE_ONE_IN_DROP_CHANCE 100, TELESCOPE_SHINY_ONE_IN 5: "1/100 drop from a
//    completed skilling task of the matching tier" (the task's activity tier), shiny_telescope_t<n> 1 in 5 of a
//    telescope roll hit. As pets (drops.js: pet ÷ 10M, shiny ÷ 50M, independent entries): telescope_t<n> at 1/100 and
//    shiny_telescope_t<n> at 1/500 per matching-tier skilling task.
//
// Tasks completed per hour come from the tracks (rates.js): a skilling track's src.tasksPerHour (normal and lucky
// tasks mixed at the default size, Discover's 40 included since Task 7g2; null for a skill with no default size) at its
// activity tier (one track per tier, Ruling AC, so every tier the account can do rolls its own telescopes), and a
// fight track's src.slayTasksPerHour = kills per hour ÷ the slay task size (40). Raids and the Fortress complete no
// tasks (raids stop the queue).
//
// Client-silent choices (unmodelled notes, drops.js, emitted only when such an entry is rolled):
//  - a lucky task is one task completion: one roll (its 2x rewards are not taken to double it);
//  - whether a shiny telescope can drop before the normal one (taken as independent, like pets);
//  - the "+1 Task Automater and Telescope roll per task" bonus of an item / potion (the simulator models neither);
// (A task automater's stages are sequential, so their expected arrivals add exactly: Ruling AR, Task AR. The note the
// median rule needed, "stages add their medians", is gone.)
// Passive effects of owned items flow through the existing rate code (rules.luckChanceFor: protractors and telescopes;
// skilling.xpBonus and valuation.moveBonus: telescopes), since an owned entry is an unlock of the simulated player.

export const ALMANAC_SKILLS = Object.freeze(['farm', 'brew']);
export const ALMANAC_ITEM_PREFIX = Object.freeze({ farm: 'farmers_almanac', brew: 'brewers_almanac' });
export const almanacItemId = (skill, line) => ALMANAC_ITEM_PREFIX[skill] + '_t' + line;
export const ALMANAC_LINES = Object.freeze([
  Object.freeze({ tier: 1, oneInBase: 4000, oneInPerTier: 300 }),
  Object.freeze({ tier: 2, oneInBase: 20000, oneInPerTier: 1500 }),
]);
export const almanacOneIn = (line, t) => line.oneInBase - line.oneInPerTier * Math.max(0, Math.min(10, t || 0));

/** Task automater kinds and the task kinds that roll them (client RELIC_KINDS applicableTaskKinds). */
export const RELIC_KINDS = Object.freeze({
  lucky_protractor: Object.freeze(['skilling', 'slay']),
  questing_sextant: Object.freeze(['skilling', 'slay']),
  skill_chronometer: Object.freeze(['skilling']),
  slay_chronometer: Object.freeze(['slay']),
  altimeter: Object.freeze(['skilling', 'slay']),
  bulk_loupe: Object.freeze(['skilling', 'slay']),
  material_caliper: Object.freeze(['skilling']),
});
export const RELIC_VARIANTS = Object.freeze([
  Object.freeze({ id: 'novice', oneIn: 100 }), Object.freeze({ id: 'adept', oneIn: 500 }), Object.freeze({ id: 'expert', oneIn: 1000 }),
]);
export const TELESCOPE_TIERS = 11;
export const TELESCOPE_ONE_IN_DROP_CHANCE = 100;
export const TELESCOPE_SHINY_ONE_IN = 5;

const TASK_SECTION = 'task_completion_unlocks', BARTER_SECTION = 'barter_almanacs';

/**
 * The log entries of this module that the game data has (an item missing from m.items is left out), each
 * { id, keys } with keys[0] its own key (keyOf(m, id, section)) and its collection key 'log:<section>:<id>', either
 * of which counts as owned:
 * { almanacs: [{ line, oneIn(t), entries: [farm, brew] }], relics: [{ kind, on: [task kinds], stages: [{ ...entry,
 * oneIn }] }], telescopes: [{ tier, normal, shiny }] }. Memoised per items object.
 */
const memo = new WeakMap();
export function taskLog(m, keyOf) {
  const items = m.items || {};
  let L = memo.get(items);
  if (L) return L;
  const entry = (id, section) => ({ id, keys: [...new Set([keyOf(m, id, section), 'log:' + section + ':' + id])] });
  const almanacs = [];
  for (const line of ALMANAC_LINES) {
    const entries = ALMANAC_SKILLS.map(s => almanacItemId(s, line.tier)).filter(id => items[id]).map(id => entry(id, BARTER_SECTION));
    if (entries.length) almanacs.push({ line, entries });
  }
  const relics = [];
  for (const kind of Object.keys(RELIC_KINDS)) {
    const stages = RELIC_VARIANTS.filter(v => items[v.id + '_' + kind]).map(v => ({ ...entry(v.id + '_' + kind, TASK_SECTION), oneIn: v.oneIn }));
    if (stages.length) relics.push({ kind, on: RELIC_KINDS[kind], stages });
  }
  const telescopes = [];
  for (let t = 0; t < TELESCOPE_TIERS; t++) {
    const n = items['telescope_t' + t] ? entry('telescope_t' + t, TASK_SECTION) : null;
    const s = items['shiny_telescope_t' + t] ? entry('shiny_telescope_t' + t, TASK_SECTION) : null;
    if (n || s) telescopes.push({ tier: t, normal: n, shiny: s });
  }
  memo.set(items, L = { almanacs, relics, telescopes });
  return L;
}
