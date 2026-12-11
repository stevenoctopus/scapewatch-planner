// Every collection log entry, listed by the game's own code and checked against the game's own counter.
//
// The game has no single list of entries. Its Collections tab builds each section from the data files with a helper
// of the Unlocks and Collections panel (_getChestDrops, _getRaidRares, Constants.skillingGatherGroups, …) and counts
// what an account owns with _computeSectionStats. The server sends one number, collectionsTotal, the size of the log.
//
// gameEntries() walks the same helpers on a client copy filled with the data files and gives every entry an id. It
// then proves the list against the game's counter: an account that owns nothing must count 0 in every section, and
// an account that owns exactly the listed entries must count every section as complete. So the list is the game's
// list, not ours, and a game update that adds, removes or renames an entry is either picked up or refused here.

/** Sections the Collections tab shows that are not part of the log's total (the game's own tooltip says so). */
const NOT_COUNTED = ['holiday_events'];

/** The log's sections in the game's order: the panel's own section keys, without the uncounted ones. */
export function sectionKeys(panel) {
  return Object.keys(panel._collectionsCollapsed).filter(k => !NOT_COUNTED.includes(k));
}

/** A client copy holding the game's data files, as the game's loader fills it, owning nothing. */
export function emptyAccount(game, data) {
  const d = game.newClient();
  d.itemsData = data.items; d.encounters = data.encounters; d.questsData = data.quests; d.raidsData = data.raids;
  d.skills = {}; d.pets = {}; d.capes = {}; d.collections = {};
  d.unlocks = { tools: {}, banners: {}, ledgers: {}, beacons: {}, medallions: {}, compasses: {}, relics: {} };
  d.quests = { active: {}, completed: [] };
  return d;
}

/**
 * A client copy holding the game's data files and one account: `init` is the server's own message at login, as the
 * planner's export keeps it (gameInit), applied by the game's own applyInit. The copy takes a copy of `init`, so
 * play on it leaves the export as it was. An export is one account's state, good to start from and to observe; it
 * proves no rule.
 */
export function accountFrom(game, data, init) {
  const d = emptyAccount(game, data);
  // what applyInit draws (the fog mask, the camera) is the screen's and has no place here
  for (const drawn of ['_initFogMaskFull', '_initFogMaskCanvas', 'updateCamera']) d[drawn] = () => {};
  d.applyInit(structuredClone(init));
  d.itemsData = data.items; d.encounters = data.encounters; d.questsData = data.quests; d.raidsData = data.raids;
  if (data.nodes) d.nodesData = data.nodes;
  if (data.skills) d.skillsData = { skills: data.skills };
  if (data.paths) d.pathsData = data.paths;
  return d;
}

/** What the game lists in one section, as entries without ids yet. `game` carries the game's own descriptor. */
function listSection(section, G, panel, d) {
  const out = [];
  const add = (itemId, more) => out.push({ section, itemId, ...more });
  if (section === 'pets' || section === 'capes') {
    const kinds = section === 'pets' ? ['normal', 'shiny'] : ['cape', 'trimmed'];
    for (const skill of panel.GRID_ORDER) for (const kind of kinds) add(kind, { group: skill });
  } else if (section === 'lucky_tools') {
    for (const skill of panel.GRID_ORDER) {
      const tool = panel.TOOL_SKILLS[skill];
      if (tool) for (const suffix of ['_lucky', '_shiny_lucky']) add(tool + suffix, { group: skill });
    }
  } else if (section === 'quests') {
    for (const q of d.questsData) add(q.id, { game: q });
  } else if (section === 'task_completion_unlocks') {
    for (const id of G.ALL_RELIC_ITEM_IDS) add(id);
  } else if (section === 'alms_rewards') {
    for (const r of G.ALMS_PATH_REWARDS) add(G.almsRewardKey(r.level), { game: r });
  } else if (section === 'skilling_gather' || section === 'skilling_create') {
    // the game counts an item once even where two groups show it: its own skillingEntries drops the repeats
    const groups = panel._getSkillingGroups(section);
    const groupOf = e => groups.find(g => g.rows.some(r => r.entries.includes(e))).key;
    for (const e of G.skillingEntries(groups)) add(e.itemId, { group: groupOf(e), game: e });
  } else if (section.startsWith('raid_')) {
    for (const m of panel._getRaidMilestones(section)) add(m.itemId, { group: 'milestone', game: m });
    for (const r of panel._getRaidRares(section)) add(r.itemId, { group: 'rare', game: r });
  } else if (section.startsWith('chest_')) {
    for (const c of panel._getChestDrops(section)) add(c.itemId, { game: c });
  } else if (section === 'plunder_gauntlets') {
    for (const c of panel._getPlunderDrops()) add(c.itemId, { game: c });
  } else if (section === 'quest_unlocks') {
    for (const c of panel._getQuestUnlockDrops()) add(c.itemId, { game: c });
  } else if (section === 'barter_almanacs') {
    for (const c of panel._getAlmanacDrops()) add(c.itemId, { game: c });
  } else {
    // a mob tier: every rare drop of every slay encounter of the tier
    for (const mob of panel._getMobsForTier(section)) {
      for (const r of mob.rareDrops) add(r.itemId, { group: mob.taskId, game: r });
    }
  }
  return out;
}

/**
 * Which bucket of the client's `unlocks` an item of each unlockType is kept in: the names the client's own code
 * reads them under. The shards and slates are kept in their set's bucket (Constants SHARD_SETS).
 */
const UNLOCK_BUCKET = { tool: 'tools', feather: 'feathers', shard: 'shards', medallion: 'medallions', blueprint: 'blueprints', conduit: 'conduits',
  sweet: 'sweets', compass: 'compasses', coin_purse: 'coinPurses', looters_sack: 'lootersSacks', relic: 'relics', glyph: 'glyphs', tablet: 'tablets',
  banner: 'banners', ledger: 'ledgers', beacon: 'beacons', satchel: 'satchels', spice: 'spices', notes: 'notes', corruption: 'corruptions',
  queue_insert: 'queueInserts', barter_charm: 'barterCharms', queue_row: 'queueRows', lucky_stamp: 'luckyStamps', bounty_seal: 'bountySeals',
  masters_writ: 'mastersWrits', fourth_option: 'fourthOptions', globe: 'globes', quest_cape: 'questCape', almanac: 'almanacs', hotsauce: 'hotsauces' };

/**
 * Mark `entry` as owned on the client copy `d`, the way the game stores it: in the log (`collections`), and an
 * item that unlocks something also in the `unlocks` bucket the client's rate code reads. `sets`: the game's
 * SHARD_SETS, for the shards and slates.
 */
export function own(d, entry, sets = []) {
  const { section, group, itemId } = entry;
  const item = d.itemsData && d.itemsData[itemId];
  if (item && item.unlockType) {
    const set = sets.find(x => x.shardType === item.unlockType || x.slateType === item.unlockType);
    const bucket = set ? set.bucket : UNLOCK_BUCKET[item.unlockType];
    if (!bucket) throw new Error('entries: no unlocks bucket known for unlock type ' + item.unlockType);
    (d.unlocks[bucket] ||= {})[itemId] = true;
  }
  if (item && item.slot === 'special') (d.unlocks.specials ||= {})[itemId] = true; // the Specials Armory counts every special ever owned
  if (section === 'pets') {
    const key = group === 'all_skills' ? 'allSkills' : group;
    (d.pets[key] ||= { normal: 0, shiny: 0 })[itemId] = 1;
  } else if (section === 'capes') {
    if (group === 'all_skills') d.capes[itemId === 'cape' ? 'maxCape' : 'trimmedMaxCape'] = true;
    else (d.capes[group] ||= {})[itemId === 'cape' ? 'skillCape' : 'trimmedCape'] = true;
  } else if (section === 'lucky_tools') {
    d.unlocks.tools[itemId] = true;
  } else if (section === 'quests') {
    d.quests.completed.push(itemId);
  } else if (entry.mob) {
    (d.collections[group] ||= {})[itemId] = true;
  } else {
    (d.collections[section] ||= {})[itemId] = true;
  }
}

/** Whether owning `entry` is more than its mark in the log: own() also writes where the client's rate code reads (unlocks, pets, capes, quests). */
export function unlocks(d, entry) {
  const item = d.itemsData && d.itemsData[entry.itemId];
  return !!(item && (item.unlockType || item.slot === 'special')) || ['pets', 'capes', 'lucky_tools', 'quests'].includes(entry.section);
}

/**
 * Try `entry` (or a list of entries, all at once) on the account: it is owned (and counted) while `fn` runs, and the client copy `d` is as it was
 * afterwards, also when `fn` throws. Returns what `fn` returns.
 */
export function withOwned(d, entry, sets, fn) {
  const was = { unlocks: d.unlocks, pets: d.pets, capes: d.capes, collections: d.collections, completed: d.quests.completed, count: d.collectionsCount };
  d.unlocks = structuredClone(was.unlocks); d.pets = structuredClone(was.pets); d.capes = structuredClone(was.capes);
  d.collections = structuredClone(was.collections); d.quests.completed = [...was.completed];
  try {
    const all = [].concat(entry);
    for (const e of all) own(d, e, sets);
    d.collectionsCount = (was.count || 0) + all.length;
    return fn();
  } finally {
    d.unlocks = was.unlocks; d.pets = was.pets; d.capes = was.capes; d.collections = was.collections; d.quests.completed = was.completed; d.collectionsCount = was.count;
  }
}

/** Whether the account on the client copy `d` owns `entry`: read where own() writes, and where the server's own state has it. */
export function owns(d, entry) {
  const { section, group, itemId } = entry;
  if (section === 'pets') return ((d.pets || {})[group === 'all_skills' ? 'allSkills' : group] || {})[itemId] > 0;
  if (section === 'capes') {
    if (group === 'all_skills') return !!(d.capes || {})[itemId === 'cape' ? 'maxCape' : 'trimmedMaxCape'];
    return !!((d.capes || {})[group] || {})[itemId === 'cape' ? 'skillCape' : 'trimmedCape'];
  }
  if (section === 'lucky_tools') return !!((d.unlocks || {}).tools || {})[itemId];
  if (section === 'quests') return ((d.quests || {}).completed || []).includes(itemId);
  return !!((d.collections || {})[entry.mob ? group : section] || {})[itemId];
}

/**
 * Every collection log entry of the game.
 *   game: loadGame()'s result. data: { items, encounters, quests, raids } from items.json, mobs.json, quests.json and
 *   raids.json. total: the server's collectionsTotal for this build, when known.
 * Returns { entries, sections, total } where each entry is
 *   { id, section, group?, itemId, mob?, game? }: id is unique ("feeble/feeble_acid_slime/feeble_gem",
 *   "pets/mine/shiny", "chest_t4/coin_purse_t4"); group is the skill, the mob's task id, or the row; game is the
 *   game's own descriptor of the entry (its rate, level or milestone) where it has one.
 * Throws when the list does not agree with the game's own count, or with `total`.
 */
export function gameEntries(game, data, { total } = {}) {
  const { G } = game;
  const d = emptyAccount(game, data);
  const panel = game.newPanel(d);
  const sections = sectionKeys(panel);
  const mobTiers = G.MOB_TIER_WORDS;
  const entries = [];
  const ids = new Set();
  for (const section of sections) {
    for (const e of listSection(section, G, panel, d)) {
      if (mobTiers.includes(section)) e.mob = true;
      e.id = [section, e.group, e.itemId].filter(x => x !== undefined && !(x === 'milestone' || x === 'rare')).join('/');
      if (ids.has(e.id)) throw new Error('collection log: the game lists ' + e.id + ' twice');
      ids.add(e.id);
      entries.push(e);
    }
  }
  // the game's own counter, on an account owning nothing and on one owning exactly the list
  const count = () => Object.fromEntries(sections.map(s => [s, panel._computeSectionStats(s)]));
  const before = count();
  for (const e of entries) own(d, e, G.SHARD_SETS);
  const after = count();
  for (const s of sections) {
    const mine = entries.filter(e => e.section === s).length;
    if (before[s].count !== 0 || after[s].count !== after[s].total || after[s].total !== mine) {
      throw new Error('collection log: section ' + s + ' lists ' + mine + ' entries but the game counts ' +
        after[s].count + ' of ' + after[s].total + ' (and ' + before[s].count + ' on an empty account)');
    }
  }
  if (total !== undefined && total !== entries.length) {
    throw new Error('collection log: ' + entries.length + ' entries listed but the game\'s total is ' + total);
  }
  return { entries, sections, total: entries.length };
}
