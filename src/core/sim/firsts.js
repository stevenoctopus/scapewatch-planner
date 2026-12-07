// First-action collection log entries (the "Gathering and Processing" section, skilling_gather): the game client's
// rules (play.scapewatch.com bundle build bb1d2538, read 7 Dec 2026), and which of them the simulator prices.
//
// Client constants and text (Constants.skillingGatherGroups, the code that draws the Collections tab):
//  - SKILLING_GATHER_PAIRS [{ raw: 'fish', processed: 'cook', godRaw: ['sturdy_whale_ribs', 'god_whale_tongue'],
//    godProcessed: [] }, { raw: 'mine', processed: 'smith', godRaw: ['chaos_ore', 'god_ore'], godProcessed:
//    ['chaos_bar', 'god_bar'] }, { raw: 'forage', processed: 'craft', godRaw: ['chaos_bloom', 'god_bloom'],
//    godProcessed: ['chaos_weave', 'god_weave'] }, { raw: 'invoke', processed: 'imbue', godRaw: ['chaos_essence',
//    'god_essence'], godProcessed: ['charged_chaos_essence', 'charged_god_essence'] }]. Each pair's "Raw" row is every
//    item of type 'raw' and skill <raw> with a numeric tier ≤ SKILLING_MAX_TIER (10), then its godRaw; its "Processed"
//    row every item of type 'processed' and skill <processed> with tier ≤ 10, then its godProcessed; Fish & Cook also
//    has "Soups", life_soup_t0..t10. Source text: "Raws from <Raw> actions, processed at a <Processed> node; Life
//    Soups from the Brew modal".
//  - SKILLING_FARM_PAIRS (18 [raw, brewed] pairs, below): "Raws from Farm actions, brewed at a cauldron (Brew node)".
//  - Plunder: gold, "Gold from Plunder actions only". Vigor: jar_of_sweat, "From Vigor actions only". Bard: barding_notes
//    and scroll_t0..10, Discover: jar_of_dirt and treasure_chest_t0..10 (scrolls.js prices the Bard and Discover rows
//    but the jar).
//  - God and Chaos raws (GOD_RESOURCE_CONVERSION, CHAOS_RESOURCE_CONVERSION, WHALE_RIBS_*; the item tooltip "1/<N>
//    when successful in <gathering> <raw>"): a successful action of the T10 activity starfallen_ore, voidcloth or
//    divine_essence rolls its Chaos raw at 1/2,500 and its God raw at 1/5,000; raw_whale rolls sturdy_whale_ribs at
//    1/2,500 and god_whale_tongue at 1/5,000.
//
// The model (Task FA):
//  - A gathering or processing activity's own item (the activity id is the item id: raw_shrimp is the Fish activity
//    raw_shrimp, shrimp the Cook activity shrimp, unf_skirmish_potion the Brew activity unf_skirmish_potion) is logged
//    by the first successful action of that activity. A track working the activity (rates.js src.activityId, real
//    input for a processing one: a Scrap action makes nothing) gives it at its successful actions per hour, a lucky
//    action counted once (src.successActionsPerHour: one action, however many items it pays). The first success of
//    an activity is a first hit of chance 1 per successful action, so it is a single entry at that rate, owned at its
//    expected arrival, 1 / rate (Ruling AR), as every other single entry.
//  - Tiers with more than one activity (Farm and Brew: four herbs at tier 0, four at tier 4, five at tier 8) get a
//    track per activity whose item you lack (rates.js alternates, 'skill:<s>:t<k>:act:<activityId>'), so the split can
//    give each one the time its entry needs. Once the entry is owned the track is dropped (it never pays more XP than
//    the tier's own track, which is the best activity of the tier).
//  - The Chaos and God raws: per successful action of their source activity, a lucky action counted twice (2x rewards,
//    as Bard's Treasure Scrolls and Plunder's Thief's Gauntlets; GOD_LUCKY_NOTE: the client does not say), at 1/N.
//    The two raws of a source are rolled in parallel on its successful actions (drops.parallelFamilies 'god:<source>').
//  - Not priced here (unpricedFirsts, the log's UNPRICED.firsts section while any is missing): the Creating section
//    (skilling_create, every gear piece and finished potion made in a modal), the Life Soups and the Chaos/God bars,
//    weaves and charged essences (made in a modal: crafting), and the gold, Jar of Sweat and Jar of Dirt (which share
//    of Plunder, Vigor and Discover actions pays them is not in the client).
//  - Items from any other source (a raw from Bard loot or a chest) are taken not to log the entry: the client's
//    source text names only the activity (SOURCE_NOTE).

export const SKILLING_MAX_TIER = 10;
export const SKILLING_GATHER_PAIRS = Object.freeze([
  Object.freeze({ raw: 'fish', processed: 'cook', godRaw: Object.freeze(['sturdy_whale_ribs', 'god_whale_tongue']), godProcessed: Object.freeze([]) }),
  Object.freeze({ raw: 'mine', processed: 'smith', godRaw: Object.freeze(['chaos_ore', 'god_ore']), godProcessed: Object.freeze(['chaos_bar', 'god_bar']) }),
  Object.freeze({ raw: 'forage', processed: 'craft', godRaw: Object.freeze(['chaos_bloom', 'god_bloom']), godProcessed: Object.freeze(['chaos_weave', 'god_weave']) }),
  Object.freeze({ raw: 'invoke', processed: 'imbue', godRaw: Object.freeze(['chaos_essence', 'god_essence']), godProcessed: Object.freeze(['charged_chaos_essence', 'charged_god_essence']) }),
]);
export const SKILLING_FARM_PAIRS = Object.freeze([
  ['skirmish_root', 'unf_skirmish_potion'], ['hawk_seed', 'unf_hawk_potion'], ['mystic_bud', 'unf_mystic_potion'], ['shell_leaf', 'unf_shell_potion'],
  ['calm_bloom', 'calm_potion'], ['swift_stem', 'unf_swift_potion'], ['battle_root', 'unf_battle_potion'], ['eagle_seed', 'unf_eagle_potion'],
  ['arcane_bud', 'unf_arcane_potion'], ['barrier_leaf', 'unf_barrier_potion'], ['serene_bloom', 'serene_potion'], ['fleet_stem', 'unf_fleet_potion'],
  ['war_root', 'unf_war_potion'], ['condor_seed', 'unf_condor_potion'], ['cosmic_bud', 'unf_cosmic_potion'], ['fortress_leaf', 'unf_fortress_potion'],
  ['tranquil_bloom', 'tranquil_potion'], ['haste_stem', 'unf_haste_potion'],
].map(p => Object.freeze(p)));
export const GOD_RESOURCE_ONE_IN = 5000, CHAOS_RESOURCE_ONE_IN = 2500, WHALE_RIBS_ONE_IN = 2500;
export const GOD_RESOURCE_CONVERSION = Object.freeze({ starfallen_ore: 'god_ore', voidcloth: 'god_bloom', divine_essence: 'god_essence', raw_whale: 'god_whale_tongue' });
export const CHAOS_RESOURCE_CONVERSION = Object.freeze({ starfallen_ore: 'chaos_ore', voidcloth: 'chaos_bloom', divine_essence: 'chaos_essence' });
export const WHALE_RIBS = Object.freeze({ id: 'sturdy_whale_ribs', source: 'raw_whale' });
/** The Creating section's size (app/collectionLog.js FIXED, the game's own count, build bb1d2538). */
export const CREATE_TOTAL = 427;

export const GOD_LUCKY_NOTE = 'unmodelled: a lucky gathering action rolls the Chaos and God raws twice (its 2x rewards, as Bard\'s scrolls); the client does not say';
export const SOURCE_NOTE = 'unmodelled: a raw or processed item from another source (Bard loot, a chest) is taken not to log its first-action entry (the client names only the activity)';

const SECTION = 'skilling_gather';
const isTier = it => typeof it.tier === 'number' && it.tier <= SKILLING_MAX_TIER;

/**
 * The first-action entries of the game data (an item missing from m.items is left out), each { id, keys } with keys[0]
 * its own key ('log:skilling_gather:<id>', or an unlock's bucket key; keyOf is drops.js's) and the collection's key:
 *  - acts: { [skill]: { [activityId]: entry } }, the entries a successful action of that activity gives;
 *  - god: [{ ...entry, source (the activity id), skill, oneIn }], the Chaos and God raws;
 *  - unpriced: [entry], the section's entries this model does not price (soups, Chaos/God processed, gold, jars).
 */
const memo = new WeakMap();
export function firstsLog(m, keyOf) {
  const items = m.items || {};
  let L = memo.get(items);
  if (L) return L;
  const entry = id => (items[id] ? { id, keys: [...new Set([keyOf(m, id, SECTION), 'log:' + SECTION + ':' + id])] } : null);
  const acts = {}, god = [], unpriced = [];
  const put = (skill, id) => { const e = entry(id); if (e) (acts[skill] = acts[skill] || {})[id] = e; };
  for (const pr of SKILLING_GATHER_PAIRS) {
    for (const [id, it] of Object.entries(items)) {
      if (!it || !isTier(it)) continue;
      if (it.type === 'raw' && it.skill === pr.raw) put(pr.raw, id);
      else if (it.type === 'processed' && it.skill === pr.processed) put(pr.processed, id);
    }
    for (const id of pr.godRaw) {
      const e = entry(id);
      if (!e) continue;
      if (id === WHALE_RIBS.id) god.push({ ...e, source: WHALE_RIBS.source, skill: pr.raw, oneIn: WHALE_RIBS_ONE_IN });
      for (const [src, out] of Object.entries(GOD_RESOURCE_CONVERSION)) if (out === id) god.push({ ...e, source: src, skill: pr.raw, oneIn: GOD_RESOURCE_ONE_IN });
      for (const [src, out] of Object.entries(CHAOS_RESOURCE_CONVERSION)) if (out === id) god.push({ ...e, source: src, skill: pr.raw, oneIn: CHAOS_RESOURCE_ONE_IN });
    }
    for (const id of pr.godProcessed) { const e = entry(id); if (e) unpriced.push(e); }
  }
  for (let t = 0; t <= SKILLING_MAX_TIER; t++) { const e = entry('life_soup_t' + t); if (e) unpriced.push(e); }
  for (const [raw, brewed] of SKILLING_FARM_PAIRS) { put('farm', raw); put('brew', brewed); }
  for (const id of ['gold', 'jar_of_sweat', 'jar_of_dirt']) { const e = entry(id); if (e) unpriced.push(e); }
  L = { acts, god, unpriced };
  memo.set(items, L);
  return L;
}

/** The first-action entry a successful action of `activityId` in `skill` logs, or null. */
export const firstOf = (L, skill, activityId) => (L.acts[skill] && L.acts[skill][activityId]) || null;
