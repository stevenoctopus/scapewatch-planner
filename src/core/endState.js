// The account at the end of the goal. A finished collection log means every unlock, tool, pet and cape is owned and
// the collector bonus is full, so the end state is known exactly from the game's item list: no guessing.
// It is used to see how fast actions will be by then (action time, success, XP bonuses), since those sources
// arrive over the course of the game.

/** Item unlockType -> the p.unlocks bucket that holds it. */
export const BUCKETS = {
  tool: 'tools', feather: 'feathers', shard: 'shards', sweet: 'sweets', blueprint: 'blueprints', conduit: 'conduits',
  medallion: 'medallions', compass: 'compasses', relic: 'relics', glyph: 'glyphs', tablet: 'tablets', banner: 'banners',
  ledger: 'ledgers', beacon: 'beacons', satchel: 'satchels', spice: 'spices', notes: 'notes', corruption: 'corruptions',
  hotsauce: 'hotsauces', coin_purse: 'coinPurses', looters_sack: 'lootersSacks', barter_charm: 'barterCharms',
  queue_row: 'queueRows', queue_insert: 'queueInserts', lucky_stamp: 'luckyStamps', bounty_seal: 'bountySeals',
  masters_writ: 'mastersWrits', fourth_option: 'fourthOptions', globe: 'globes', quest_cape: 'questCape',
  almanac: 'almanacs', ancient_shard: 'ancientShards', ancient_slate: 'ancientShards', chaos_shard: 'chaosShards',
  chaos_slate: 'chaosShards',
};
const EXT = ['slay', 'delve', 'fortify', 'luck', 'alms'];
let memo = { sig: null, val: null };

/** The player with the log complete: all unlocks, pets, capes, full collector bonus, raid trees filled, skills maxed. */
export function endPlayer(m, p) {
  const sig = JSON.stringify([Object.values(p.unlocks || {}).reduce((a, b) => a + Object.keys(b || {}).length, 0), p.collectionsTotal, p.collectionsCount, Object.values(p.skills || {}).map(v => v.level)]);
  if (memo.sig === sig) return memo.val;
  const unlocks = {};
  for (const [b, v] of Object.entries(p.unlocks || {})) unlocks[b] = { ...v };
  for (const [id, it] of Object.entries(m.items || {})) {
    const b = it && it.unlockType && BUCKETS[it.unlockType];
    if (b) (unlocks[b] = unlocks[b] || {})[id] = true;
  }
  const pets = { allSkills: { normal: 1, shiny: 1 } }, capes = { maxCape: true, trimmedMaxCape: true }, skills = {};
  for (const [s, v] of Object.entries(p.skills || {})) {
    pets[s] = { normal: 1, shiny: 1 };
    capes[s] = { skillCape: true, trimmedCape: true };
    const max = EXT.includes(s) ? 120 : 99;
    skills[s] = { ...v, level: Math.max(v.level || 1, max) };
  }
  // raid trees: as many points as the skill's level; take every node when the tree has no more nodes than that
  const raidTrees = { ...(p.raidTrees || {}) };
  for (const tree of ['delve', 'fortify']) {
    // 120 nodes and 120 points at level 120: the whole tree is taken
    const list = (m.raidTrees && m.raidTrees[tree] && m.raidTrees[tree].nodes) || [];
    if (list.length) raidTrees[tree] = { ...(raidTrees[tree] || {}), allocated: list.map(n => n.id) };
  }
  const total = p.collectionsTotal || 0;
  const out = { ...p, unlocks, pets, capes, skills, raidTrees, collectionsCount: total || p.collectionsCount, collectionsTotal: total };
  memo = { sig, val: out };
  return out;
}
