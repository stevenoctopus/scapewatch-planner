// What every collection log entry requires: where it can come from, at what chance per opportunity, and behind
// which gates. Built from the game's own data and rules; nothing here is a number typed by hand.
//
// needOf(entry) gives one of
//   { at: [{ skill, level } | { skill, xp }], rules }   owned once every one of these is reached (capes, Alms rewards)
//   { ways: [way, …] }                                   owned at the first way that grants it
// A way is
//   from     the unit it is earned per (world.js): an action, a loot roll, a chest roll, a run, a point of XP, …
//   chance   the chance that one unit grants the entry (1 = certain). For an XP unit it is per point of XP: a gain
//            of g XP rolls once at min(g, cap.xp) x chance.
//            null when the game does not publish a fixed chance: `curve` then names the registered rule that gives
//            the rate (the Fortress and Chaos Dungeon ramps), times `factor`.
//   best     where an unknown rule decides the chance: the chance under the reading that favours the player, which
//            the lower bound must use. `open` names that rule. `chance` is then the cautious reading the plan uses.
//   cap      { xp, rule } for XP units: the most XP of one gain that counts. An unknown `rule` means the bound must
//            not apply the cap.
//   pool     { id, weight } when a hit does not give this entry itself but a random member of a pool that is not
//            yet owned, by weight: this entry's share of a hit is weight / (weights of the unowned members).
//   share    a fixed share of a hit, where one roll picks one of several items at random whether owned or not.
//   row      where the chance is a row of the activity's loot table: the row's id (an item id, 'scroll_t<k>' for
//            Bard's scroll row of tier k, 'misc_subtable'), and `sub` the share inside that row. The simulator
//            draws the row once and stamps by it; the chance says the same thing as a number.
//   drop     where the way is a mob's rare drop: the item a loot roll drops. The simulator rolls each rare of a
//            loot roll once (it needs the item as well as the entry) and stamps by what dropped.
//   after    entry ids that must be owned before this way can grant it (the relic chain, the Extender's tiers).
//   then     { after, chance }: the chance once those entries are owned (a shiny telescope roll falls back).
//   feat     what one run must achieve: { underMs }, { wave }, { wave, underMs } or { deposits }.
//   count    how many units it takes (a Tablet's run count). Certain at that count.
//   rules    the registered rules (rules/register.js) the way rests on. Their status says how far it can be trusted.
// Gates (levels, quests, materials) are not repeated per way: world.gatesOf(way.from) reads them from the data.

import { registered } from '../rules/register.js';
import { activitiesOf, lootShare, unitFault, CHAOS_BANDS } from './world.js';

const certain = (from, rules) => ({ from, chance: 1, rules });

/** The skills that have pets, capes and tools: the panel's grid without the all-skills cell. */
const skillsOf = world => world.skillIds;

function petWays(entry, { G }) {
  const shiny = entry.itemId === 'shiny';
  if (entry.group === 'all_skills') {
    const chance = shiny ? G.allSkillsPetShinyChance(1) : G.allSkillsPetNormalChance(1);
    return [{ from: { of: 'xp', skill: 'any' }, chance, cap: { xp: G.PET_BATCH_CAP, rule: 'pet.allSkillsGainCap' }, rules: ['pet.rate', 'xp.gainPastCap'] }];
  }
  const split = shiny ? G.PET_SHINY_CHANCE : 1 - G.PET_SHINY_CHANCE;
  return [{ from: { of: 'xp', skill: entry.group }, chance: G.petChance(1) * split, cap: { xp: G.PET_BATCH_CAP, rule: 'pet.gainCap' },
    rules: ['pet.rate', 'pet.kindSplit', 'xp.gainPastCap'] }];
}

function luckyToolWays(entry, { G }) {
  const shiny = entry.itemId.endsWith('_shiny_lucky');
  const cap = { xp: G.PET_BATCH_CAP, rule: 'luckyTool.gainCap' };
  if (entry.group === 'all_skills') {
    const chance = 1 / (shiny ? G.LUCKY_LANTERN_SHINY_DIVISOR : G.LUCKY_LANTERN_XP_DIVISOR);
    return [{ from: { of: 'xp', skill: 'any' }, chance, cap, rules: ['luckyTool.rate', 'xp.gainPastCap'] }];
  }
  const split = shiny ? G.PET_SHINY_CHANCE : 1 - G.PET_SHINY_CHANCE;
  return [{ from: { of: 'xp', skill: entry.group }, chance: split / G.LUCKY_TOOL_XP_DIVISOR, cap,
    rules: ['luckyTool.rate', 'luckyTool.kindSplit', 'xp.gainPastCap'] }];
}

function capeNeed(entry, world) {
  const { G } = world;
  const one = skill => entry.itemId === 'cape' ? { skill, level: G.SKILL_CAPE_LEVEL }
    : G.EXTENDED_LEVEL_SKILLS.includes(skill) ? { skill, level: G.EXTENDED_MAX_LEVEL } : { skill, xp: G.TRIMMED_CAPE_XP };
  const at = entry.group === 'all_skills' ? skillsOf(world).map(one) : [one(entry.group)];
  // the game's own test must agree with each threshold: earned at it, not earned just below it
  if (entry.itemId === 'trimmed') {
    for (const a of at) {
      const ok = a.level ? G.trimmedCapeEarned(a.skill, a.level, 0) && !G.trimmedCapeEarned(a.skill, a.level - 1, 0)
        : G.trimmedCapeEarned(a.skill, 1, a.xp) && !G.trimmedCapeEarned(a.skill, 1, a.xp - 1);
      if (!ok) throw new Error('needs: the trimmed cape threshold of ' + a.skill + ' disagrees with the game');
    }
  }
  return { at, rules: ['cape.levels'] };
}

function taskUnlockWays(entry, { G }) {
  const id = entry.itemId;
  const scope = /^(shiny_)?telescope_t(\d+)$/.exec(id);
  if (scope) {
    const tier = +scope[2], hit = 1 / G.TELESCOPE_ONE_IN_DROP_CHANCE, shiny = 1 / G.TELESCOPE_SHINY_ONE_IN;
    const from = { of: 'task', kinds: ['skilling'], tier };
    const rules = ['telescope.roll', 'task.discoveryAttempt'];
    if (scope[1]) return [{ from, chance: hit * shiny, rules }];
    return [{ from, chance: hit * (1 - shiny), then: { after: ['task_completion_unlocks/shiny_telescope_t' + tier], chance: hit }, rules }];
  }
  for (const kind of Object.values(G.RELIC_KINDS)) {
    const order = ['novice', 'adept', 'expert'];
    for (let i = 0; i < order.length; i++) {
      const v = kind.variants[order[i]];
      if (!v || v.itemId !== id) continue;
      const way = { from: { of: 'task', kinds: kind.applicableTaskKinds.slice() }, chance: 1 / v.oneInDropChance, rules: ['relic.chain', 'task.discoveryAttempt'] };
      if (i > 0) way.after = ['task_completion_unlocks/' + kind.variants[order[i - 1]].itemId];
      return [way];
    }
  }
  throw new Error('needs: ' + id + ' is neither a relic nor a telescope');
}

/**
 * Bard: the chance per successful action of activity `act` for one scroll tier's row, and for Barding Notes. The
 * table is the wiki's (rule bard.table): its scroll rows must be one per scroll tier the game's own rule allows.
 * Barding Notes sit in the misc row's sub-table, whose weights are the game's constants; which of its rows exist
 * at each tier is not published (rule bard.misc).
 */
function bardShares(G, act) {
  if (!act.loot) throw new Error('needs: no wiki loot table for bard/' + act.id);
  const total = act.loot.reduce((t, r) => t + r.weight, 0);
  const scrolls = act.loot.filter(r => r.itemId === 'scroll_drop'), misc = act.loot.filter(r => r.itemId === 'misc_subtable');
  if (scrolls.length !== G.bardScrollMaxTier(act.tier) + 1 || scrolls.some(r => r.weight !== scrolls[0].weight) || misc.length !== 1) {
    throw new Error('needs: the wiki table of bard/' + act.id + ' does not have one scroll row per tier and one misc row');
  }
  const miscAll = G.BARD_MISC_LOWER_RAW_WEIGHT + G.BARD_MISC_LOWER_PROCESSED_WEIGHT + G.BARD_MISC_SAME_RAW_WEIGHT +
    G.BARD_MISC_SAME_PROCESSED_WEIGHT + G.BARD_MISC_JAR_OF_SWEAT_WEIGHT + G.BARD_MISC_BARDING_NOTES_WEIGHT + G.BARD_MISC_LIFE_SOUP_WEIGHT;
  const miscTier0 = miscAll - G.BARD_MISC_LOWER_RAW_WEIGHT - G.BARD_MISC_LOWER_PROCESSED_WEIGHT;
  return {
    scroll: { chance: scrolls[0].weight / total },
    notes: {
      row: 'misc_subtable', sub: G.BARD_MISC_BARDING_NOTES_WEIGHT / miscAll,
      chance: misc[0].weight / total * G.BARD_MISC_BARDING_NOTES_WEIGHT / miscAll,
      best: misc[0].weight / total * G.BARD_MISC_BARDING_NOTES_WEIGHT / miscTier0,
    },
  };
}

function gatherWays(entry, world) {
  const { G } = world, id = entry.itemId, skill = entry.game.skill;
  // the rare raws: a roll on each T10 raw gathered
  if (entry.game.oneIn) {
    const god = 1 / G.GOD_RESOURCE_ONE_IN;
    let from, chance;
    if (id === G.WHALE_RIBS_ID) { from = G.WHALE_RIBS_SOURCE_RAW; chance = 1 / G.WHALE_RIBS_ONE_IN; }
    else {
      const godOf = Object.entries(G.GOD_RESOURCE_CONVERSION).find(([, v]) => v === id);
      const chaosOf = Object.entries(G.CHAOS_RESOURCE_CONVERSION).find(([, v]) => v === id);
      if (godOf) { from = godOf[0]; chance = god; }
      else if (chaosOf) { from = chaosOf[0]; chance = (1 - god) / G.CHAOS_RESOURCE_ONE_IN; }
      else throw new Error('needs: no rule for the rare raw ' + id);
    }
    if (G._godRawOneIn(id) !== entry.game.oneIn) throw new Error('needs: the game shows another rate for ' + id);
    return [{ from: { of: 'gathered', item: from }, chance, row: id, rules: ['raw.godChaos', 'log.luckyRawRolls'] }];
  }
  // the activity named after the item makes it on every success
  if (world.activities.has(skill + '/' + id)) {
    const ways = [certain({ of: 'action', skill, activity: id }, ['log.firstAction'])];
    // and a lower activity whose loot table also lists it may stamp it too (open)
    for (const act of activitiesOf(world, skill)) {
      const share = act.id === id ? 0 : lootShare(act, id);
      if (share) ways.push({ from: { of: 'action', skill, activity: act.id }, chance: 0, best: share, row: id, open: 'log.offTierRaw', rules: ['activity.loot', 'log.offTierRaw'] });
    }
    return ways;
  }
  if (world.finishing.has(id)) return [certain({ of: 'finish', item: id }, ['log.firstAction', 'recipe.level'])];
  if (world.recipes[id]) return [certain({ of: 'craft', item: id }, ['log.firstAction', 'recipe.level'])];
  // Bard's two finds, from the wiki's table
  const scroll = /^scroll_t(\d+)$/.exec(id);
  if (skill === 'bard' && (scroll || id === 'barding_notes')) {
    const ways = [];
    for (const act of activitiesOf(world, 'bard')) {
      const s = bardShares(G, act);
      if (scroll && +scroll[1] > G.bardScrollMaxTier(act.tier)) continue;
      const from = { of: 'action', skill: 'bard', activity: act.id };
      if (scroll) ways.push({ from, ...s.scroll, row: id, rules: ['bard.table', 'log.firstAction'] });
      else ways.push({ from, ...s.notes, open: 'bard.misc', rules: ['bard.table', 'bard.misc', 'log.firstAction'] });
    }
    return ways;
  }
  const chest = /^treasure_chest_t(\d+)$/.exec(id);
  if (chest) return [certain({ of: 'scroll', tier: +chest[1] }, ['scroll.chest', 'log.firstAction'])];
  // anything else is a row of the skill's own loot tables (Plunder's gold, the jars)
  const ways = [];
  for (const act of activitiesOf(world, skill)) {
    const share = lootShare(act, id);
    if (share === null) throw new Error('needs: ' + id + ' needs the loot table of ' + skill + '/' + act.id + ' (wiki activity tables not given)');
    if (share) ways.push({ from: { of: 'action', skill, activity: act.id }, chance: share, row: id, rules: ['activity.loot', 'log.firstAction'] });
  }
  return ways;
}

function createWays(entry, world) {
  const id = entry.itemId;
  if (world.recipes[id]) return [certain({ of: 'craft', item: id }, ['log.firstAction', 'recipe.level'])];
  if (world.finishing.has(id)) return [certain({ of: 'finish', item: id }, ['log.firstAction', 'recipe.level'])];
  return [];
}

function chestWays(entry, world) {
  const { G } = world, id = entry.itemId;
  const tiers = Array.from({ length: 11 }, (_, t) => t);
  const d = /^chest_d([12])$/.exec(entry.section);
  if (d) {
    // the lantern weighs half of any other tool of the line
    const weight = entry.game.skillId === 'all_skills' ? 0.5 : 1;
    return tiers.map(t => ({ from: { of: 'chestRoll', tier: t }, chance: 1 / G.chestDToolOneIn(t, +d[1]), pool: { id: entry.section, weight }, rules: ['chest.rolls', 'chest.dToolPick'] }));
  }
  const tier = +/^chest_t(\d+)$/.exec(entry.section)[1];
  if (entry.game.isSpecial) {
    const [, family, key] = /^(.*)_(t[1-5]|c)$/.exec(id);
    const k = G.CHEST_SPECIAL_TIER_KEYS.indexOf(key);
    if (G.chestSpecialHomeChestTier(k) !== tier) throw new Error('needs: ' + id + ' is not listed under its home chest tier');
    const after = G.CHEST_SPECIAL_TIER_KEYS.slice(0, k).map((lower, j) => 'chest_t' + G.chestSpecialHomeChestTier(j) + '/' + family + '_' + lower);
    return tiers.filter(t => G.chestSpecialCapIndex(t) >= k)
      .map(t => ({ from: { of: 'chestRoll', tier: t }, chance: 1 / G.chestSpecialOneIn(t), ...(after.length ? { after } : {}), rules: ['chest.rolls', 'chest.special'] }));
  }
  if (entry.game.oneInChance !== G.chestUnlockOneIn(tier)) throw new Error('needs: the game shows another rate for ' + id);
  return [{ from: { of: 'chestRoll', tier }, chance: 1 / entry.game.oneInChance, rules: ['chest.rolls'] }];
}

function raidWays(entry, world) {
  const { G, items } = world, raid = entry.section.slice('raid_'.length), id = entry.itemId, g = entry.game;
  if (entry.group === 'milestone') {
    const from = { of: 'run', raid }, rules = ['raid.milestones'];
    if (g.kind === 'kc') return [{ from, count: g.threshold, chance: 1, rules }];
    const feat = g.kind === 'time' ? { underMs: g.thresholdMs } : g.kind === 'wave' ? { wave: g.targetWave }
      : g.kind === 'wave_time' ? { wave: g.targetWave, underMs: g.thresholdMs } : g.kind === 'deposits' ? { deposits: g.threshold } : null;
    if (!feat) throw new Error('needs: unknown milestone kind ' + g.kind + ' on ' + id);
    return [{ from, feat, chance: 1, rules }];
  }
  if (raid === 'gauntlet') {
    const band = items[id].gauntletRareTier;
    return [{ from: { of: 'wave', raid, band }, chance: null, curve: 'fortress.rareCurve', factor: 1, pool: { id: 'fortress_' + band, weight: 1 }, minShare: G.GAUNTLET_LOOT_MIN_CONTRIB,
      open: 'fortress.rarePick', rules: ['fortress.rareCurve', 'fortress.rareCap', 'fortress.rareBandStart', 'fortress.rarePick', 'fortress.rewards'] }];
  }
  if (raid === 'chaos') {
    const rules = ['chaos.specialCurve', 'chaos.waves'], curve = 'chaos.specialCurve', div = 1 / G.CHAOS_RAID_MATERIAL_RATE_DIV;
    const kill = band => ({ of: 'kill', raid, band });
    if (items[id].slot === 'special') {
      const band = /_(t[1-5]|c)$/.exec(id)[1];
      // a band hit gives one special of the band's tier: which one is open (rule chaos.specialPick)
      return [{ from: kill(band), chance: null, curve, factor: 1, pool: { id: 'chaos_' + band, weight: 1 }, open: 'chaos.specialPick', rules: [...rules, 'chaos.specialPick'] }];
    }
    if (items[id].ctool) return [{ from: kill('c7'), chance: null, curve, factor: 1, pool: { id: 'chaos_tools', weight: 1 }, open: 'chaos.specialPick', rules: [...rules, 'chaos.specialPick'] }];
    if (G.CHAOS_COMPONENT_IDS.includes(id)) return [{ from: kill('c'), chance: null, curve, factor: div, share: 1 / G.CHAOS_COMPONENT_IDS.length, rules }];
    if (id === G.GOD_GEM_ID) return [{ from: kill('c7'), chance: null, curve, factor: div, rules }];
    if (G.GOD_COMPONENT_IDS.includes(id)) return [{ from: kill('c7'), chance: null, curve, factor: div, share: 1 / G.GOD_COMPONENT_IDS.length, rules }];
    throw new Error('needs: no rule for the Chaos Dungeon drop ' + id);
  }
  if (g.oneInChance !== G.RAID_RARE_ONE_IN[raid]) throw new Error('needs: the game shows another rate for ' + id);
  return [{ from: { of: 'run', raid }, chance: 1 / g.oneInChance, minShare: registered('raid.rareGate').value.minShare, rules: ['raid.rares', 'raid.rareGate'] }];
}

function almanacWays(entry, world) {
  const { G } = world, line = entry.game.lineTier;
  const tiers = [...new Set(activitiesOf(world, 'barter').map(a => a.tier))].sort((a, b) => a - b);
  return tiers.map(t => ({ from: { of: 'action', skill: 'barter', tier: t }, chance: 1 / G.almanacOneIn(line, t), pool: { id: 'almanac_t' + line, weight: 1 }, rules: ['almanac.roll'] }));
}

/** What `entry` (from gameEntries) requires. `world` is buildWorld()'s result. */
export function needOf(entry, world) {
  const { G } = world, s = entry.section;
  if (s === 'pets') return { ways: petWays(entry, world) };
  if (s === 'capes') return capeNeed(entry, world);
  if (s === 'lucky_tools') return { ways: luckyToolWays(entry, world) };
  if (s === 'alms_rewards') return { at: [{ skill: 'alms', level: entry.game.level }], rules: ['alms.path'] };
  if (s === 'task_completion_unlocks') return { ways: taskUnlockWays(entry, world) };
  if (s === 'skilling_gather') return { ways: gatherWays(entry, world) };
  if (s === 'skilling_create') return { ways: createWays(entry, world) };
  if (s.startsWith('chest_')) return { ways: chestWays(entry, world) };
  if (s.startsWith('raid_')) return { ways: raidWays(entry, world) };
  if (s === 'barter_almanacs') return { ways: almanacWays(entry, world) };
  if (s === 'plunder_gauntlets') {
    const tier = entry.game.tier;
    return { ways: [{ from: { of: 'action', skill: 'plunder', tier }, chance: 1 / G.plunderGauntletOneIn(tier), rules: ['plunder.gauntlets'] }] };
  }
  if (s === 'quests') return { ways: [certain({ of: 'quest', quest: entry.itemId }, ['quest.rewards'])] };
  if (s === 'quest_unlocks') {
    const quests = [...world.quests.values()].filter(q => (q.rewards && q.rewards.unlocks || []).includes(entry.itemId));
    return { ways: quests.map(q => certain({ of: 'quest', quest: q.id }, ['quest.rewards'])) };
  }
  if (entry.mob) {
    return { ways: [{ from: { of: 'lootRoll', encounter: entry.group }, chance: 1 / entry.game.oneInChance, drop: entry.itemId, rules: ['mob.rares', 'mob.rareIndependent'] }] };
  }
  throw new Error('needs: no rule for section ' + s);
}

/** The entries with their need attached: [{ ...entry, need }]. */
export function withNeeds(entries, world) {
  return entries.map(e => ({ ...e, need: needOf(e, world) }));
}

/**
 * Why the needs are not sound, or [] when they are: every entry must have a threshold or at least one way; every way
 * a unit that exists in the data, a chance in (0, 1] (or a registered curve), entries it waits on that exist, and
 * registered rules; and a way whose chance rests on an unknown rule must give the reading the bound uses.
 */
export function needFaults(entries, world) {
  const out = [], ids = new Set(entries.map(e => e.id));
  const rulesOk = (rules, id) => { for (const r of rules || []) { try { registered(r); } catch { out.push(id + ': unregistered rule ' + r); } } };
  for (const e of entries) {
    const n = e.need;
    if (!n) { out.push(e.id + ': no need'); continue; }
    if (n.at) {
      if (!n.at.length) out.push(e.id + ': empty threshold');
      for (const a of n.at) if (!world.skillIds.includes(a.skill) || !(a.level > 0 || a.xp > 0)) out.push(e.id + ': bad threshold ' + JSON.stringify(a));
      rulesOk(n.rules, e.id);
      continue;
    }
    if (!n.ways || !n.ways.length) { out.push(e.id + ': nothing in the game produces it'); continue; }
    for (const w of n.ways) {
      const fault = unitFault(world, w.from);
      if (fault) out.push(e.id + ': ' + fault);
      if (w.chance === null) { if (!w.curve) out.push(e.id + ': no chance and no curve'); else rulesOk([w.curve], e.id); }
      else if (!(w.chance > 0 && w.chance <= 1) && !(w.chance === 0 && w.best > 0)) out.push(e.id + ': chance ' + w.chance);
      if (w.best !== undefined && !(w.best >= w.chance && w.best <= 1 && w.open)) out.push(e.id + ': best ' + w.best + ' needs an open rule and must not be below the chance');
      if (w.open) { rulesOk([w.open], e.id); try { if (registered(w.open).status !== 'unknown') out.push(e.id + ': open rule ' + w.open + ' is not unknown'); } catch { /* reported above */ } }
      if (w.cap) rulesOk([w.cap.rule], e.id);
      for (const a of (w.after || []).concat(w.then ? w.then.after : [])) if (!ids.has(a)) out.push(e.id + ': waits on unknown entry ' + a);
      if (w.from.of === 'kill' && !CHAOS_BANDS.includes(w.from.band)) out.push(e.id + ': band ' + w.from.band);
      rulesOk(w.rules, e.id);
    }
    if (!n.ways.some(w => w.chance === null || w.chance > 0)) out.push(e.id + ': no way the plan can use');
  }
  return out;
}

/**
 * The chance that one kill in `wave` of the Chaos Dungeon hits `band` (rule chaos.specialCurve): 0 before the band
 * opens, then the rate of a kill x the waves into the band, up to the cap. `best` is for the lower bound: the ramp
 * is an estimate (taken to be the Fortress's), so there a band is at its top rate from its first wave.
 */
export function chaosBandChance(band, wave, { best = false } = {}) {
  const { perKill, cap, start } = registered('chaos.specialCurve').value;
  if (!(band in start)) throw new Error('chaos: no band ' + band);
  return wave < start[band] ? 0 : perKill * (best ? cap : Math.min(wave - start[band] + 1, cap));
}

/**
 * The per-wave chance of one Fortress rare band at `wave` under the registered curve (0 before the band opens).
 * `best` is for the lower bound: the ramp was only read in the first band's first ten waves, and where a later
 * band's ramp counts from is open (rule fortress.rareBandStart), so there an unlocked band is taken at the top rate
 * (rule fortress.rareCap) from its first wave. No reading of the ramp can give more.
 */
export function fortressBandChance(G, band, wave, { best = false } = {}) {
  const start = G.GAUNTLET_RARE_TIER_START[band];
  if (wave < start) return 0;
  return G.GAUNTLET_RARE_DROP_BASE * (best ? G.GAUNTLET_RARE_CAP_L : Math.min(wave - start + 1, G.GAUNTLET_RARE_CAP_L));
}
