// The solver's collection log (src/solver/entries): the entry list taken from the game's own Collections code and
// checked against its counter, and what every entry requires. Hand-made cases first; the tests on the real game
// read its files from SW_GAME_DATA and the wiki's loot tables from SW_WIKI_DATA and skip where those are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { own, owns, unlocks, withOwned, gameEntries, collectionLog, buildWorld, needFaults, lootShare, gatesOf, unitFault, fortressBandChance } from '../src/solver/entries/index.js';
import { REGISTER, registered } from '../src/solver/rules/register.js';
import { game, logData, logMissing } from './solver/game.js';

const near = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, a + ' is not ' + b);
const TOTAL = JSON.parse(readFileSync(new URL('../src/solver/entries/total.json', import.meta.url), 'utf8'));

// --- Hand-made: a two-section game whose panel lists and counts like the real one ---

/** A game with one chest section and one mob tier. `miscount` makes its counter disagree with its own list. */
function tinyGame({ miscount = false } = {}) {
  const G = { MOB_TIER_WORDS: ['feeble'], ALL_RELIC_ITEM_IDS: [], ALMS_PATH_REWARDS: [], almsRewardKey: l => 'lv' + l };
  const newClient = () => ({});
  const newPanel = d => ({
    _collectionsCollapsed: { holiday_events: true, chest_t0: true, feeble: true },
    _getChestDrops: () => [{ itemId: 'coin_purse_t0', oneInChance: 100 }, { itemId: 'looters_sack_t0', oneInChance: 100 }],
    _getMobsForTier: t => d.encounters.filter(e => e.taskId.startsWith(t + '_')),
    _computeSectionStats(s) {
      if (s === 'chest_t0') { const own = d.collections.chest_t0 || {}; return { count: Object.keys(own).length, total: miscount ? 3 : 2 }; }
      let count = 0, total = 0;
      for (const m of this._getMobsForTier(s)) { total += m.rareDrops.length; count += Object.keys(d.collections[m.taskId] || {}).length; }
      return { count, total };
    },
  });
  return { G, newClient, newPanel };
}
const tinyData = { items: {}, quests: [], raids: [], encounters: [
  { taskId: 'feeble_rat', rareDrops: [{ itemId: 'feeble_gem', oneInChance: 500 }, { itemId: 'copper_ore', oneInChance: 500 }] },
  { taskId: 'feeble_bat', rareDrops: [{ itemId: 'feeble_gem', oneInChance: 500 }] },
] };

test('the entry list is the game\'s own listing, one id per entry, and the uncounted section is left out', () => {
  const { entries, sections, total } = gameEntries(tinyGame(), tinyData, { total: 5 });
  assert.deepEqual(sections, ['chest_t0', 'feeble']);
  assert.equal(total, 5);
  assert.deepEqual(entries.map(e => e.id), ['chest_t0/coin_purse_t0', 'chest_t0/looters_sack_t0',
    'feeble/feeble_rat/feeble_gem', 'feeble/feeble_rat/copper_ore', 'feeble/feeble_bat/feeble_gem']);
  assert.equal(entries[2].game.oneInChance, 500, 'the game\'s own descriptor travels with the entry');
});

test('owns() reads an account for an entry the way own() writes it: log sections, mob drops, pets, capes, lucky tools, quests', () => {
  const d = () => ({ itemsData: {}, unlocks: { tools: {} }, pets: {}, capes: {}, collections: {}, quests: { active: {}, completed: [] } });
  const kinds = [
    { section: 'chest_t0', itemId: 'coin_purse_t0' }, { section: 'feeble', group: 'feeble_rat', itemId: 'feeble_gem', mob: true },
    { section: 'pets', group: 'mine', itemId: 'shiny' }, { section: 'pets', group: 'all_skills', itemId: 'normal' },
    { section: 'capes', group: 'mine', itemId: 'cape' }, { section: 'capes', group: 'mine', itemId: 'trimmed' }, { section: 'capes', group: 'all_skills', itemId: 'trimmed' },
    { section: 'lucky_tools', group: 'mine', itemId: 'pickaxe_lucky' }, { section: 'quests', itemId: 'lost_net' },
  ];
  for (const entry of kinds) {
    const account = d();
    assert.equal(owns(account, entry), false, JSON.stringify(entry));
    own(account, entry);
    for (const other of kinds) assert.equal(owns(account, other), other === entry, JSON.stringify(entry) + ' / ' + JSON.stringify(other));
  }
  // as the server sends them: a log entry holds the time it was stamped, a pet its count, an account that never had one has no row
  const sent = { ...d(), collections: { chest_t0: { coin_purse_t0: 1796328709597 } }, pets: { mine: { normal: 0, shiny: 2 } } };
  assert.deepEqual(kinds.map(e => owns(sent, e)), [true, false, true, false, false, false, false, false, false]);
});

test('withOwned() tries an entry on an account and leaves the account as it was; unlocks() says whether an entry is more than its mark in the log', () => {
  const d = { itemsData: { pickaxe_t1: { unlockType: 'tool' }, coin_purse_t0: {}, blade: { slot: 'special' } }, unlocks: { tools: {} }, pets: {}, capes: {}, collections: { chest_t0: {} }, quests: { active: {}, completed: [] }, collectionsCount: 3 };
  const before = JSON.stringify(d);
  const pet = { section: 'pets', group: 'mine', itemId: 'normal' };
  const seen = withOwned(d, pet, [], () => [owns(d, pet), d.collectionsCount]);
  assert.deepEqual(seen, [true, 4]);
  assert.equal(JSON.stringify(d), before);
  // also when what is tried throws
  assert.throws(() => withOwned(d, { section: 'quests', itemId: 'lost_net' }, [], () => { throw new Error('no'); }), /no/);
  assert.equal(JSON.stringify(d), before);
  // several entries at once (a list): all owned while it runs, each counted, and none afterwards
  const purse = { section: 'chest_t0', itemId: 'coin_purse_t0' };
  assert.deepEqual(withOwned(d, [pet, purse], [], () => [owns(d, pet), owns(d, purse), d.collectionsCount]), [true, true, 5]);
  assert.deepEqual(withOwned(d, [], [], () => d.collectionsCount), 3);
  assert.equal(JSON.stringify(d), before);
  assert.deepEqual([pet, { section: 'capes', group: 'mine', itemId: 'cape' }, { section: 'lucky_tools', group: 'mine', itemId: 'pickaxe_lucky' }, { section: 'quests', itemId: 'lost_net' },
    { section: 'task_completion_unlocks', itemId: 'pickaxe_t1' }, { section: 'feeble', group: 'feeble_rat', itemId: 'blade', mob: true },
    { section: 'chest_t0', itemId: 'coin_purse_t0' }, { section: 'skilling_gather', group: 'mine', itemId: 'copper_ore' }].map(e => unlocks(d, e)), [true, true, true, true, true, true, false, false]);
});

test('a list the game\'s own counter does not agree with is refused, and so is a wrong server total', () => {
  assert.throws(() => gameEntries(tinyGame({ miscount: true }), tinyData), /section chest_t0 lists 2 entries but the game counts 2 of 3/);
  assert.throws(() => gameEntries(tinyGame(), tinyData, { total: 6 }), /5 entries listed but the game's total is 6/);
});

test('a loot table share is the row weights of the item over all weights; no table is "not known", not zero', () => {
  const act = { loot: [{ itemId: 'gold', weight: 50 }, { itemId: 'x', weight: 50 }, { itemId: 'gold', weight: 1 }] };
  near(lootShare(act, 'gold'), 51 / 101);
  assert.equal(lootShare(act, 'jar'), 0);
  assert.equal(lootShare({ loot: null }, 'gold'), null);
});

test('needs are refused when an entry has no source, a unit that does not exist, or a rule that is not registered', () => {
  const world = { skillIds: ['mine'], activities: new Map([['mine/copper_ore', { skill: 'mine', id: 'copper_ore', tier: 0, level: 1 }]]) };
  const way = (from, more) => ({ from, chance: 1, rules: ['log.firstAction'], ...more });
  const ok = { id: 'a', need: { ways: [way({ of: 'action', skill: 'mine', activity: 'copper_ore' })] } };
  assert.deepEqual(needFaults([ok], world), []);
  const faults = needFaults([
    { id: 'none', need: { ways: [] } },
    { id: 'ghost', need: { ways: [way({ of: 'action', skill: 'mine', activity: 'unobtainium' })] } },
    { id: 'rule', need: { ways: [way({ of: 'xp', skill: 'mine' }, { rules: ['made.up'] })] } },
    { id: 'zero', need: { ways: [way({ of: 'xp', skill: 'mine' }, { chance: 0 })] } },
    { id: 'wait', need: { ways: [way({ of: 'xp', skill: 'mine' }, { after: ['nobody'] })] } },
    { id: 'best', need: { ways: [way({ of: 'xp', skill: 'mine' }, { chance: 0.5, best: 0.2, open: 'bard.misc' })] } },
    { id: 'level', need: { at: [{ skill: 'nope', level: 99 }] } },
  ], world);
  for (const id of ['none', 'ghost', 'rule', 'zero', 'wait', 'best', 'level']) assert.ok(faults.some(f => f.startsWith(id + ':')), id + ' should be refused: ' + faults.join(' | '));
});

// --- The real game ---

const skip = logMissing() || false;
let cached = null;
const log = () => cached || (cached = collectionLog(game(), logData(), { total: TOTAL.collectionsTotal }));
const entry = id => { const e = log().entries.find(x => x.id === id); assert.ok(e, 'no entry ' + id); return e; };
const way = (id, pick = () => true) => { const w = entry(id).need.ways.find(pick); assert.ok(w, 'no such way on ' + id); return w; };

test('real game: the list has exactly the server\'s total, in the game\'s 37 sections, and every entry has a source', { skip }, () => {
  const { entries, sections, total } = log(); // collectionLog throws on any miscount or unsound entry
  assert.equal(total, 2368);
  assert.equal(sections.length, 37);
  assert.equal(new Set(entries.map(e => e.id)).size, 2368);
  for (const e of entries) assert.ok(e.need.at ? e.need.at.length : e.need.ways.length, e.id);
});

test('real game: every rule a need rests on is registered, and only the two raids rest on unpublished rates', { skip }, () => {
  const ids = new Set(REGISTER.map(r => r.id));
  const curved = new Set();
  for (const e of log().entries) {
    for (const r of e.need.rules || []) assert.ok(ids.has(r), r);
    for (const w of e.need.ways || []) { for (const r of w.rules) assert.ok(ids.has(r), r); if (w.chance === null) curved.add(e.section); }
  }
  assert.deepEqual([...curved].sort(), ['raid_chaos', 'raid_gauntlet']);
  assert.equal(log().entries.filter(e => (e.need.ways || []).some(w => w.chance === null)).length, 126 + 76);
});

test('real game: capes and Alms rewards are thresholds, as the game\'s own tooltips state them', { skip }, () => {
  assert.deepEqual(entry('capes/mine/cape').need.at, [{ skill: 'mine', level: 99 }]);
  assert.deepEqual(entry('capes/mine/trimmed').need.at, [{ skill: 'mine', xp: 100000000 }]);
  assert.deepEqual(entry('capes/luck/trimmed').need.at, [{ skill: 'luck', level: 120 }]);
  assert.equal(entry('capes/all_skills/cape').need.at.length, 30);
  assert.equal(entry('capes/all_skills/trimmed').need.at.filter(a => a.level === 120).length, 5);
  assert.deepEqual(entry('alms_rewards/lv120').need.at, [{ skill: 'alms', level: 120 }]);
});

test('real game: pets and lucky tools roll per XP gained (Atlas: at most 1 in 10,000 per gain for a pet)', { skip }, () => {
  const pet = way('pets/mine/normal'), shiny = way('pets/mine/shiny');
  near((pet.chance + shiny.chance) * pet.cap.xp, 1 / 10000);
  near(shiny.chance / (pet.chance + shiny.chance), 0.2);
  near(way('pets/all_skills/normal').chance, 1 / 100e6);
  near(way('pets/all_skills/shiny').chance, 1 / 500e6);
  assert.equal(way('pets/all_skills/shiny').from.skill, 'any');
  near(way('lucky_tools/mine/enchanted_pickaxe_lucky').chance + way('lucky_tools/mine/enchanted_pickaxe_shiny_lucky').chance, 1 / 1e6);
  near(way('lucky_tools/all_skills/enchanted_lantern_shiny_lucky').chance, 1 / 50e6);
  assert.equal(way('lucky_tools/mine/enchanted_pickaxe_lucky').cap.rule, 'luckyTool.gainCap');
});

test('real game: mob, dungeon, chest, Plunder and Barter rates match the published tables', { skip }, () => {
  // Atlas mob-drops: gems 1/500 Feeble … 1/5,000 Chaos; shards 1/10,000
  near(way('feeble/feeble_acid_slime/feeble_gem').chance, 1 / 500);
  near(way('chaos/chaos_golem/chaos_gem').chance, 1 / 5000);
  near(way('chaos/chaos_golem/chaos_shard_1').chance, 1 / 10000);
  assert.deepEqual(gatesOf(log().world, way('chaos/chaos_golem/chaos_gem').from), { levels: { slay: 100, mine: 90, smith: 90 } });
  // Atlas dungeons: 16 rares at 1/100 … 1/1,600 per completed run; Glyph under 2:30, Tablet at 100 runs (Feeble)
  near(way('raid_feeble/enchanted_salve_t1').chance, 1 / 100);
  near(way('raid_ancient/enchanted_salve_t5').chance, 1 / 1600);
  assert.deepEqual(way('raid_feeble/dungeon_glyph_t1').feat, { underMs: 150000 });
  assert.equal(way('raid_feeble/dungeon_tablet_t1').count, 100);
  assert.equal(way('raid_ancient/dungeon_tablet_t5').count, 3000);
  assert.deepEqual(gatesOf(log().world, { of: 'run', raid: 'dire' }), { levels: { slay: 30, delve: 30 } });
  // Atlas chests: unlocks 1/(100+50T); D1 1/(300-20T), D2 1/(1500-100T), a random unowned tool, the lantern at half weight
  near(way('chest_t4/coin_purse_t4').chance, 1 / 300);
  const d1 = entry('chest_d1/enchanted_pickaxe_d1').need.ways;
  assert.equal(d1.length, 11);
  near(d1[0].chance, 1 / 300); near(d1[10].chance, 1 / 100);
  near(way('chest_d2/enchanted_pickaxe_d2', w => w.from.tier === 10).chance, 1 / 500);
  assert.deepEqual(way('chest_d1/enchanted_lantern_d1').pool, { id: 'chest_d1', weight: 0.5 });
  // wiki endgame: Extender at the D1 rate, lowest unowned tier, capped by chest tier (T10 gives C6)
  const top = entry('chest_t10/extender_c').need.ways;
  assert.deepEqual(top.map(w => w.from.tier), [10]);
  assert.equal(top[0].after.length, 5);
  assert.equal(entry('chest_t0/extender_t1').need.ways.length, 11);
  // Atlas plunder: Thief's Gauntlets 1/500 at T0, then 1/(1,000 T); almanacs T1 line 1/4,000 (T0) to 1/1,000 (T10)
  near(way('plunder_gauntlets/thiefs_gauntlets_t0').chance, 1 / 500);
  near(way('plunder_gauntlets/thiefs_gauntlets_t10').chance, 1 / 10000);
  const alm = entry('barter_almanacs/farmers_almanac_t1').need.ways;
  near(alm[0].chance, 1 / 4000); near(alm[alm.length - 1].chance, 1 / 1000);
  near(way('barter_almanacs/brewers_almanac_t2', w => w.from.tier === 10).chance, 1 / 5000);
});

test('real game: relics chain Novice, Adept, Expert; a telescope rolls on skilling tasks of its tier', { skip }, () => {
  near(way('task_completion_unlocks/novice_altimeter').chance, 1 / 100);
  const adept = way('task_completion_unlocks/adept_altimeter'), expert = way('task_completion_unlocks/expert_altimeter');
  near(adept.chance, 1 / 500); near(expert.chance, 1 / 1000);
  assert.deepEqual(adept.after, ['task_completion_unlocks/novice_altimeter']);
  assert.deepEqual(expert.after, ['task_completion_unlocks/adept_altimeter']);
  assert.deepEqual(way('task_completion_unlocks/novice_slay_chronometer').from.kinds, ['slay']);
  const scope = way('task_completion_unlocks/telescope_t3'), shiny = way('task_completion_unlocks/shiny_telescope_t3');
  assert.deepEqual(scope.from, { of: 'task', kinds: ['skilling'], tier: 3 });
  near(scope.chance + shiny.chance, 1 / 100); near(shiny.chance, 1 / 500);
  near(scope.then.chance, 1 / 100); // once the shiny is owned a shiny hit gives the normal one
});

test('real game: first-action entries come from the activity or recipe that makes the item', { skip }, () => {
  const { world } = log();
  const ore = entry('skilling_gather/mine/copper_ore').need.ways;
  assert.deepEqual(ore, [{ from: { of: 'action', skill: 'mine', activity: 'copper_ore' }, chance: 1, rules: ['log.firstAction'] }]);
  // wiki: the T9 activity lists the T10 raw at 1 in 100; whether that stamps the entry is open, so the plan does not count it
  const star = entry('skilling_gather/mine/starfallen_ore').need.ways;
  assert.equal(star.length, 2);
  assert.deepEqual([star[1].from.activity, star[1].chance, star[1].best, star[1].open], ['obsidian_ore', 0, 0.01, 'log.offTierRaw']);
  // Atlas god-chaos-raws: 1/5,000 God, then 1/2,500 Chaos; Whale Ribs 1/2,500 on their own
  near(way('skilling_gather/mine/god_ore').chance, 1 / 5000);
  near(way('skilling_gather/mine/chaos_ore').chance, (1 - 1 / 5000) / 2500);
  assert.deepEqual(way('skilling_gather/fish/sturdy_whale_ribs').from, { of: 'gathered', item: 'raw_whale' });
  near(way('skilling_gather/fish/sturdy_whale_ribs').chance, 1 / 2500);
  // wiki activity tables: Jar of Sweat weight (tier + 1) of 20; Plunder gold rows 50 + 1 of 101
  const jar = entry('skilling_gather/vigor/jar_of_sweat').need.ways;
  assert.equal(jar.length, 11);
  near(jar.find(w => w.from.activity === 'jumping_jacks').chance, 1 / 20);
  near(jar.find(w => w.from.activity === 'planche_holds').chance, 11 / 20);
  near(way('skilling_gather/plunder/gold').chance, 51 / 101);
  // Bard: one row per scroll tier up to activity tier + 1 (Constants); a T3 scroll needs at least the T2 activity
  const scroll = entry('skilling_gather/bard/scroll_t3').need.ways;
  assert.equal(scroll.length, 9);
  assert.ok(!scroll.some(w => ['conversations', 'stories'].includes(w.from.activity)));
  // the table is the wiki's (Steven, 2026-12-09): gold 195, misc 30, nothing 12 and one row of 1 per scroll tier
  near(scroll[0].chance, 1 / (237 + 4)); assert.equal(scroll[0].best, undefined); assert.equal(scroll[0].open, undefined);
  near(entry('skilling_gather/bard/scroll_t10').need.ways[0].chance, 1 / (237 + 11));
  // Barding Notes: the wiki's misc row, then the game's misc sub-table, whose rows per tier are still an open rule
  const notes = entry('skilling_gather/bard/barding_notes').need.ways.find(w => w.from.activity === 'conversations');
  near(notes.chance, 30 / 239 * 4 / 14.5); near(notes.best, 30 / 239 * 4 / 6.5); assert.equal(notes.open, 'bard.misc');
  assert.deepEqual(way('skilling_gather/discover/treasure_chest_t5').from, { of: 'scroll', tier: 5 });
  // recipes: the level is TIER_LEVELS[item tier]; God-tier ones need the trimmed cape of the skill used
  assert.deepEqual(way('skilling_create/smith/copper_dagger').from, { of: 'craft', item: 'copper_dagger' });
  const god = gatesOf(world, { of: 'craft', item: 'god_bar' });
  assert.deepEqual(god.trimmedCapeOf, ['smith']);
  assert.deepEqual(god.uses, [{ itemId: 'god_ore', qty: 1 }, { itemId: 'starfallen_bar', qty: 1000 }, { itemId: 'gold', qty: 1000000 }]);
  assert.deepEqual(way('skilling_gather/fish/life_soup_t0').from, { of: 'finish', item: 'life_soup_t0' });
  assert.deepEqual(gatesOf(world, { of: 'finish', item: 'skirmish_potion_t3' }).levels, { brew: 30 });
});

test('real game: Fortress and Chaos Dungeon rares carry their band and the registered curve, not a made-up rate', { skip }, () => {
  const { G } = game();
  const idol = way('raid_gauntlet/corruptors_idol_c7');
  assert.deepEqual(idol.from, { of: 'wave', raid: 'gauntlet', band: 'c7' });
  assert.equal(idol.chance, null); assert.equal(idol.curve, 'fortress.rareCurve');
  assert.equal(idol.minShare, G.GAUNTLET_LOOT_MIN_CONTRIB); // over a twentieth of the deposits (rule fortress.rewards)
  // measured 7 Dec: band T1 reads wave x 0.02381% (0.24% at wave 10); a band is shut before its first wave
  near(fortressBandChance(G, 't1', 10), 0.002381, 1e-9);
  assert.equal(fortressBandChance(G, 't2', 20), 0);
  near(fortressBandChance(G, 't2', 27), 7 * 0.0002381, 1e-12);
  near(fortressBandChance(G, 't1', 500), 64 * 0.0002381, 1e-12);
  // for the bound: the ramp was only read in band T1 up to wave 10, and where a later band counts from is open
  // (rule fortress.rareBandStart), so the bound takes an unlocked band at the top rate from its first wave
  assert.equal(fortressBandChance(G, 't2', 20, { best: true }), 0);
  near(fortressBandChance(G, 't2', 21, { best: true }), 64 * 0.0002381, 1e-12);
  near(fortressBandChance(G, 't1', 1, { best: true }), 64 * 0.0002381, 1e-12);
  near(fortressBandChance(G, 'c7', 500, { best: true }), 64 * 0.0002381, 1e-12);
  assert.equal(registered('fortress.rareBandStart').status, 'unknown');
  // wiki dungeons: components from the C6 band at 1/5 of its rate, one of three at random; tools in the C7 band
  const blade = way('raid_chaos/chaos_blade');
  assert.deepEqual([blade.from.band, blade.factor], ['c', 0.2]); near(blade.share, 1 / 3);
  assert.equal(way('raid_chaos/enchanted_salve_c').from.band, 'c7');
  assert.deepEqual(way('raid_chaos/chaos_glyph_feeble').feat, { wave: 20, underMs: 240000 });
  assert.deepEqual(way('raid_gauntlet/gauntlet_ledger_t1').feat, { deposits: 800 });
  // the Chaos Dungeon needs raids.json's two levels and the wiki's Feeble Dungeon Tablet (Steven, 2026-12-09)
  assert.deepEqual(gatesOf(log().world, blade.from), { levels: { slay: 20, delve: 20 }, after: ['raid_feeble/dungeon_tablet_t1'] });
  assert.equal(registered('chaos.unlock').status, 'steven');
  assert.equal(unitFault(log().world, { of: 'kill', raid: 'chaos', band: 't9' }), 'no Chaos band t9');
});

test('real game: quests and quest unlocks are granted by completing the quest that pays them', { skip }, () => {
  const { world } = log();
  const q = [...world.quests.values()].find(x => x.rewards.unlocks && x.rewards.unlocks.length);
  assert.deepEqual(way('quests/' + q.id).from, { of: 'quest', quest: q.id });
  assert.ok(entry('quest_unlocks/' + q.rewards.unlocks[0]).need.ways.some(w => w.from.quest === q.id));
  assert.equal(log().entries.filter(e => e.section === 'quests').length, 200);
});

test('an entry won is stored the way the game stores it: an unlock goes into the bucket the game\'s rate code reads', { skip: logMissing() || false }, async () => {
  const { own, emptyAccount } = await import('../src/solver/entries/index.js');
  const g = game(), data = logData(), log = collectionLog(g, data);
  const d = emptyAccount(g, data);
  d.skills = Object.fromEntries(data.skills.map(s => [s.id, { level: 1, xp: 0 }]));
  const entryOf = itemId => log.entries.find(e => e.itemId === itemId);
  // a skilling tool dropped by a mob raises that skill's XP bonus
  const tool = log.entries.find(e => e.mob && data.items[e.itemId].unlockType === 'tool' && data.items[e.itemId].tier === 0);
  const skill = data.items[tool.itemId].unlockSkill, before = d.getSkillXpBonus(skill);
  own(d, tool, g.G.SHARD_SETS);
  assert.equal(d.unlocks.tools[tool.itemId], true);
  assert.ok(d.getSkillXpBonus(skill) > before);
  assert.equal(d.collections[tool.group][tool.itemId], true);
  // the other kinds, each in its own bucket; a shard in its set's bucket; a gear special in the Specials Armory
  const kinds = { conduit: 'conduits', corruption: 'corruptions', satchel: 'satchels', notes: 'notes', spice: 'spices', hotsauce: 'hotsauces', glyph: 'glyphs',
    tablet: 'tablets', globe: 'globes', lucky_stamp: 'luckyStamps', coin_purse: 'coinPurses', looters_sack: 'lootersSacks', barter_charm: 'barterCharms',
    queue_row: 'queueRows', queue_insert: 'queueInserts', bounty_seal: 'bountySeals', masters_writ: 'mastersWrits', fourth_option: 'fourthOptions',
    quest_cape: 'questCape', almanac: 'almanacs', feather: 'feathers', shard: 'shards', blueprint: 'blueprints', sweet: 'sweets', medallion: 'medallions',
    compass: 'compasses', relic: 'relics', banner: 'banners', ledger: 'ledgers', beacon: 'beacons' };
  const types = new Set(Object.values(data.items).map(it => it.unlockType).filter(Boolean));
  for (const type of types) {
    const e = log.entries.find(x => data.items[x.itemId] && data.items[x.itemId].unlockType === type);
    if (!e) continue;
    own(d, e, g.G.SHARD_SETS);
    const set = g.G.shardSetForUnlockType(type);
    const bucket = set ? set.bucket : type === 'tool' ? 'tools' : kinds[type];
    assert.ok(bucket, 'a bucket for unlock type ' + type);
    assert.equal(d.unlocks[bucket][e.itemId], true, type);
  }
  const special = log.entries.find(e => data.items[e.itemId] && data.items[e.itemId].slot === 'special');
  own(d, special, g.G.SHARD_SETS);
  assert.equal(d.unlocks.specials[special.itemId], true);
  assert.ok(d.hasSlate(g.G.SHARD_SETS[0]) === false);
});

test('a mob\'s rare drop is tied to the item a loot roll drops, so a simulated drop and its entry are one event', { skip: logMissing() || false }, () => {
  const log = collectionLog(game(), logData());
  const mobs = log.entries.filter(e => e.mob);
  assert.ok(mobs.length > 500);
  for (const e of mobs) assert.equal(e.need.ways[0].drop, e.itemId, e.id);
});

test('a whetstone also needs its blueprints, every one up to its own, and the Alms level of its blueprint', { skip: logMissing() || false }, () => {
  const { world } = log();
  const g = gatesOf(world, { of: 'craft', item: 'iron_whetstone' });
  assert.deepEqual(g.blueprints, ['whetstone_blueprint_1', 'whetstone_blueprint_2']);
  assert.deepEqual(g.levels, { alms: game().G.BLUEPRINT_ALMS_REQUIREMENTS[1] });
  assert.equal(gatesOf(world, { of: 'craft', item: 'copper_dagger' }).blueprints, undefined);
  assert.equal(gatesOf(world, { of: 'craft', item: 'chaos_whetstone' }).blueprints, undefined);
});
