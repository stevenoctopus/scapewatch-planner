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

// The first gold, Jar of Sweat and Jar of Dirt (the client's collection log: "Gold from Plunder actions only", "From
// Vigor actions only", and Discover's jar): the skill whose actions give each. Their chance per action is not in the
// client, so it is measured from the account's own actions (app/knowledge.js yields; skillYieldRates).
export const SKILL_YIELDS = { plunder: 'gold', vigor: 'jar_of_sweat', discover: 'jar_of_dirt' };
// Jars are published (the wiki's loot tables of the Vigor and Discover activities): a Jar of Sweat per Vigor action
// and a Jar of Dirt per Discover action at weight tier + 1 of 20 (T0 5%, T5 30%, T10 55%). Published figures come
// before the account's own counts (Steven, 8 Dec 2026), so these two are never measured.
export const JAR_SKILLS = Object.freeze({ vigor: 'jar_of_sweat', discover: 'jar_of_dirt' });
export const jarChance = tier => (Math.max(0, Math.min(10, tier || 0)) + 1) / 20;
export const JAR_PUBLISHED_NOTE = 'published: a Jar of Sweat per Vigor action and a Jar of Dirt per Discover action at (tier + 1) in 20 (the wiki\'s loot tables); counted on successful actions (a failed action\'s roll is not stated), a lucky one twice';
/** Actions recorded before a measured chance is used. */
export const MIN_YIELD_ACTIONS = 30;
const wilson = (k, n) => {
  if (!(n > 0)) return [0, 1];
  const z = 1.959963984540054, p = k / n, d = 1 + z * z / n, c = (p + z * z / (2 * n)) / d, h = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
};
/**
 * The measured chance per action of each SKILL_YIELDS item, from knowledge yields ({ 'skill:activityId': { n, nS?,
 * items, hits?, hitsS? } }), all of a skill's activities pooled: { skill: { itemId, n, k, p, ci: [lo, hi], nS?, kS?,
 * pS?, pF? } }, a skill with at least MIN_YIELD_ACTIONS actions. Where the success split is recorded (nS, hitsS) the
 * chance is per successful action (pS) and per failed action (pF) apart; otherwise per action (p), an action yielding
 * one item at most (an older record counts items, not actions: k is capped at n).
 */
export function skillYieldRates(yields) {
  const out = {};
  for (const [skill, itemId] of Object.entries(SKILL_YIELDS)) {
    let n = 0, k = 0, nS = 0, kS = 0, split = true;
    for (const [id, y] of Object.entries(yields || {})) {
      if (!id.startsWith(skill + ':') || !y || !(y.n > 0)) continue;
      n += y.n;
      const hits = y.hits ? (y.hits[itemId] || 0) : Math.min(y.n, (y.items && y.items[itemId]) || 0);
      k += hits;
      if (y.nS != null && y.hitsS) { nS += y.nS; kS += y.hitsS[itemId] || 0; } else split = false;
    }
    if (n < MIN_YIELD_ACTIONS) continue;
    const r = { itemId, n, k, p: k / n, ci: wilson(k, n) };
    if (split && nS >= MIN_YIELD_ACTIONS) Object.assign(r, { nS, kS, pS: kS / nS, pF: n > nS ? (k - kS) / (n - nS) : 0 });
    out[skill] = r;
  }
  return out;
}
/** The note naming a measured yield chance and its 95% interval (Wilson). */
export const yieldNote = (skill, r) => 'measured: ' + r.itemId + ' in ' + r.k + ' of ' + r.n + ' ' + skill + ' actions (' + (100 * r.p).toFixed(1) + '%, 95% interval ' + (100 * r.ci[0]).toFixed(1) + '–' + (100 * r.ci[1]).toFixed(1) + '%): its first arrives at 1 / (actions per hour × chance)';
export const YIELD_PER_ACTION_NOTE = 'unmodelled: whether a failed action can give the first gold / Jar of Sweat / Jar of Dirt (records before the success split count every action alike); a lucky action\'s 2x rewards are not counted for it';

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
  // the first gold, Jar of Sweat and Jar of Dirt: their chance per action is not in the client, it is measured
  // (SKILL_YIELDS, skillYieldRates)
  const yields = [];
  for (const [skill, id] of Object.entries(SKILL_YIELDS)) { const e = entry(id); if (e) yields.push({ ...e, skill }); }
  L = { acts, god, unpriced, yields };
  memo.set(items, L);
  return L;
}

/** The first-action entry a successful action of `activityId` in `skill` logs, or null. */
export const firstOf = (L, skill, activityId) => (L.acts[skill] && L.acts[skill][activityId]) || null;

// The Creating section (skilling_create), as the client builds it (Constants.skillingCreateGroups, build bb1d2538):
// for Smith, Craft and Imbue, tiers 0..10 of each SKILLING_CREATE_KINDS kind (the first EQUIPMENT_RECIPES entry made
// under that skill, of that item tier, whose id ends in '_<kind>' and has no gem word), the gem upgrades of the
// SKILLING_CREATE_GEM_KINDS (from tier 11 − their count, one kind per tier: the tier-10 pieces '<gem word>_…_<kind>'),
// then the Chaos and God rows (SKILLING_CREATE_ENDGAME, when the item and its recipe exist); and the Brew rows
// (SKILLING_BREW_ROWS: '<family>_potion_t<tier>' and the extras). An item listed twice counts once (skillingEntries).
export const SKILLING_CREATE_KINDS = Object.freeze({
  smith: ['helmet', 'platebody', 'platelegs', 'gloves', 'belt', 'shield', 'whetstone', 'dagger', 'axe', 'mace'],
  craft: ['coif', 'body', 'chaps', 'vambraces', 'belt', 'buckler', 'arrow', 'bow', 'crossbow'],
  imbue: ['hat', 'robe_top', 'robe_bottom', 'gauntlets', 'sash', 'ward', 'missile', 'staff', 'wand'],
});
export const SKILLING_CREATE_GEM_KINDS = Object.freeze({ smith: ['dagger', 'axe', 'mace'], craft: ['bow', 'crossbow'], imbue: ['staff', 'wand'] });
export const SKILLING_CREATE_GEM_WORDS = Object.freeze(['feeble', 'dire', 'savage', 'fell', 'ancient']);
export const SKILLING_CREATE_ENDGAME = Object.freeze({
  smith: { chaos: ['helm_of_the_depths', 'chaos_starfallen_platebody', 'chaos_starfallen_platelegs', 'phantom_gauntlets', 'nomad_wraps', null, 'chaos_whetstone', 'chaos_starfallen_dagger', 'chaos_starfallen_axe', 'chaos_starfallen_mace'],
    god: ['helm_of_leviathan', 'god_starfallen_platebody', 'god_starfallen_platelegs', 'syndicate_gauntlets', 'strider_wraps', null, 'god_whetstone', 'god_starfallen_dagger', 'god_starfallen_axe', 'god_starfallen_mace'] },
  craft: { chaos: ['helm_of_the_depths', 'chaos_voidcloth_body', 'chaos_voidcloth_chaps', 'phantom_gauntlets', 'nomad_wraps', null, null, 'chaos_bow', 'chaos_crossbow'],
    god: ['helm_of_leviathan', 'god_voidcloth_body', 'god_voidcloth_chaps', 'syndicate_gauntlets', 'strider_wraps', null, null, 'god_bow', 'god_crossbow'] },
  imbue: { chaos: ['helm_of_the_depths', 'chaos_divine_robe_top', 'chaos_divine_robe_bottom', 'phantom_gauntlets', 'nomad_wraps', null, null, 'chaos_divine_staff', 'chaos_divine_wand'],
    god: ['helm_of_leviathan', 'god_divine_robe_top', 'god_divine_robe_bottom', 'syndicate_gauntlets', 'strider_wraps', null, null, 'god_divine_staff', 'god_divine_wand'] },
});
export const SKILLING_BREW_ROWS = Object.freeze([
  { families: ['skirmish', 'hawk', 'mystic', 'shell'], tiers: [0, 1, 2, 3], extra: ['swift_potion', 'potion_of_discovery_t2'] },
  { families: ['battle', 'eagle', 'arcane', 'barrier'], tiers: [4, 5, 6, 7], extra: ['fleet_potion', 'potion_of_discovery_t5'] },
  { families: ['war', 'condor', 'cosmic', 'fortress'], tiers: [8, 9, 10], extra: ['haste_potion', 'potion_of_discovery_t8'] },
]);

/** The Creating section's item ids, in the client's order (equipment = the recipe book's EQUIPMENT_RECIPES). */
export function createEntries(items, equipment) {
  const gem = new RegExp('^(' + SKILLING_CREATE_GEM_WORDS.join('|') + ')_');
  const find = (skill, tier, kind, word) => {
    for (const id in equipment) {
      const r = equipment[id], sk = r.skills || [r.skill];
      if (!sk.includes(skill)) continue;
      const it = items[id];
      if (!it || it.tier !== tier || id.length < kind.length + 1 || id.slice(-(kind.length + 1)) !== '_' + kind) continue;
      if (word ? id.indexOf(word + '_') === 0 : !gem.test(id)) return id;
    }
    return null;
  };
  const out = [], seen = new Set();
  const add = id => { if (id && !seen.has(id)) { seen.add(id); out.push(id); } };
  for (const skill of ['smith', 'craft', 'imbue']) {
    const kinds = SKILLING_CREATE_KINDS[skill], gk = SKILLING_CREATE_GEM_KINDS[skill], from = SKILLING_MAX_TIER - gk.length + 1;
    for (let t = 0; t <= SKILLING_MAX_TIER; t++) {
      for (const k of kinds) add(find(skill, t, k, null));
      if (t >= from) for (const w of SKILLING_CREATE_GEM_WORDS) add(find(skill, SKILLING_MAX_TIER, gk[t - from], w));
    }
    for (const row of ['chaos', 'god']) for (const id of SKILLING_CREATE_ENDGAME[skill][row]) if (id && items[id] && equipment[id]) add(id);
  }
  for (const row of SKILLING_BREW_ROWS) {
    for (const f of row.families) for (const t of row.tiers) if (items[f + '_potion_t' + t]) add(f + '_potion_t' + t);
    for (const x of row.extra) if (items[x]) add(x);
  }
  return out;
}
