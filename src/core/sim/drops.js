// Drop model for the simulator: the expected number per hour of each chance item the current time split produces.
// An entry has arrived with probability P = 1 − e^{−Λ}, Λ = Σ perHour × hours; simulate.js counts it owned from its
// expected arrival (Ruling AR, Task AR: Λ = 1 alone on its exposure; parallelFamilies below for sets). Every rate comes from the game's rules
// (docs/mechanics.md, the collection-log catalog's rate column) or the game data in the model; nothing is assumed:
//  - Pets: chance per action = XP gained ÷ 10M, 1 pet drop in 5 shiny (÷ 50M); all-skills pet: XP in any skill
//    ÷ 100M (shiny ÷ 500M). The chance is linear in XP, so per hour it is XP per hour ÷ 10M, whatever the action size.
//  - Lucky tools (items with unlockType 'tool' and lucky): skill XP ÷ 1M per action (changelog v0.9.56 "Lucky tool
//    drop rate is now 1 in 1,000,000 XP per skill", client LUCKY_TOOL_XP_DIVISOR 1e6), and 1 drop in 5 is shiny
//    (changelog v0.9.46 "One-time XP-roll drops (1/10M per skill XP, plus 1/5 shiny on a successful drop)", as pets:
//    PET_SHINY_CHANCE .2), so a shiny skill lucky tool rolls at skill XP ÷ 5M; the Enchanted Lantern
//    (unlockSkill 'all_skills') XP in any skill ÷ 10M, its shiny ÷ 50M.
//  - Monster rares: 1 / oneInChance per loot roll; a corrupted kill rolls the loot 2 more times (rollsPerKill).
//  - Dungeon rares: one roll per finished run for every rare in the dungeon at the raid model's chance.
//  - Plunder: Thief's Gauntlets of the task's tier, 1 in 500 (T0) or 1 in 1,000 × tier per successful action.
//  - Treasure Scrolls and chests (scrolls.js, Task 7f): a Bard track rolls the first scroll of each tier (skilling_gather
//    scroll_t<j>, Λ = scrolls of tier j made) and Barding Notes (certain once Bard has time, like a Banner). Chests are
//    not a track's: they are the split's, the Treasure Scroll queue's at it (scrolls.scrollQueue, Task 7h; chests of
//    tier t per hour in opts.chests), from Bard's scrolls, Discover's steps and travel. Each chest opened gives (t + 1) × 250 Discover XP (rolling as any XP)
//    and its loot (scrolls.chestYield): the first chest of its tier, its tier's four unlocks, the lowest missing
//    extender / reducer its tier reaches, and hits of the two D-tool groups.
//  - Almanacs, task automaters and telescopes (taskDrops.js, Task 7g): a Barter track rolls each almanac line, a
//    missing-only group of 2, at successful actions per hour ÷ almanacOneIn(line, tier); every task a track completes
//    (skilling: src.tasksPerHour; slay: src.slayTasksPerHour) rolls each applicable automater kind's lowest missing
//    variant at 1 / oneIn (a single entry; the next opens once it is owned) and, skilling only, the telescope of the
//    task's tier at 1/100 and its shiny at 1/500. A Potion of Discovery track (src.discovery) rolls 1 + bonus times per task
//    ("+1 Task Automater and Telescope roll per task"; the shiny read as rolling on the extra roll too).
//  - The Fortress (track src.kind 'fortress', the exact run model's best run, core/fortress.js): per band b, hits per
//    hour = Σ over the run's cleared waves of rareChance(w, b, cal.rare) × runs per hour, when your share of the
//    deposits is over 5% (RARE_MIN_SHARE); a hit gives one of the band's items you're missing. Banners (team reaches
//    wave 20…140) and Ledgers (you deposit 800…85,000 in one run) are certain once a run reaches them: owned as soon
//    as the Fortress gets time at a state whose best run does. Entries no run reaches are named by fortressUnreached.
//
// Missing-only groups (each Fortress band): a hit gives one of the group's items you don't own, so
// with Λ group hits so far the j-th missing item has arrived with probability P(Poisson(Λ) ≥ j), and is counted owned
// once Λ reaches j, its expected arrival (Ruling AR; before it, the median of Gamma(j, 1), poissonMedian, kept for
// simulate's opts.medianRule). The items arrive in id
// order: which one a hit gives is uniform among the missing ones, and the model needs some order. A group is one
// entry { key: 'group:<id>', group: true, keys: [missing own keys, in order], perHour: hits per hour } (simulate.js).
// Every XP gain rolls (Ruling X, narrowing ruling K to lamps and quest rewards, which the simulator doesn't model):
// training actions here; the Alms XP of donated gold here through opts.almsPerGold; XP lumps (Thank You Alms XP,
// log-entry Luck XP, the lucky stamp) in simulate.js.
// At the 500M XP cap a skill's XP total stops (ruling L; its lucky tasks still pay Luck XP), but each action still
// pays its XP as far as the rolls go: pets and lucky tools keep rolling on it (Ruling AT, the owner, 7 Dec 2026:
// "you always gain xp"; XP_HARD_CAP is a cap on the total only). Log sections the model can't price are listed by
// unpricedLogSections (ruling J).

import { FORTRESS, rareChance } from '../fortress.js';
import { raidRareChance, RESPAWN_NOTE } from '../raids.js';
import { BUCKETS } from '../endState.js';
import { chestLog, chestKeys, chestYield, chestCompletionXP, chestRolls, chestUnlockOneIn, TIERS } from './scrolls.js';
import { taskLog, almanacOneIn, TELESCOPE_ONE_IN_DROP_CHANCE, TELESCOPE_SHINY_ONE_IN } from './taskDrops.js';
import { firstsLog, firstOf, CREATE_TOTAL, GOD_LUCKY_NOTE, SOURCE_NOTE, YIELD_PER_ACTION_NOTE, JAR_PUBLISHED_NOTE } from './firsts.js';

/** Hard XP cap per skill (docs/mechanics.md). */
export const XP_CAP = 500e6;

/**
 * Collection-log sections the model can't price, each naming what would price it (ruling J). The same strings go in
 * dropRates' notes, simulate's `blocking` and its `excluded`.
 */
export const UNPRICED = Object.freeze({
  fortress: 'fortress log: open the Fortress lobby once (the run model needs your walking speed and bag)',
  chaos: 'chaos dungeon drops: record the odds from a Chaos run',
  quests: 'quests and quest unlocks: record quest times (not in the game data)',
  firsts: 'first create entries (gear, potions, soups, Chaos/God materials made in a modal) and the first gold, Jar of Sweat and Jar of Dirt: model crafting and those drops',
});
const UNPRICED_SET = new Set(Object.values(UNPRICED));
/** Informational: what the chest model leaves out (scrolls.js). */
const um = x => 'unmodelled: ' + x;
/** Notes for the choices the client is silent on, emitted when the split makes chests (dropRates). */
export const SCROLL_QUEUE_NOTE = um('Discover steps land uniformly on held scrolls (the client\'s "a random step on one of your treasure scrolls" could also mean uniform over the steps left; the client bundle could not be read to settle it)');
export const SCROLL_LIMIT_NOTE = um('a Treasure Scroll dropped at the holding limit (1 + Discover tools per tier) is lost; the client does not say');
export const SCROLL_LUCKY_NOTE = um('a lucky Discover action rolls the scroll step chance once (a step is not a reward, unlike Plunder\'s per-action side roll, which a lucky action doubles); the client does not say it doubles');
export const CHEST_XP_NOTE = um('the XP bonus on chest-opening Discover XP (the client constant is used as is)');
/** Notes for the task-completion choices the client is silent on (taskDrops.js), emitted when such an entry is rolled. */
export const TASK_LUCKY_NOTE = um('a lucky task is one task completion: one task automater and telescope roll (its 2x rewards are not taken to double it); the client does not say');
export const TASK_BONUS_ROLL_NOTE = um('the "+1 Task Automater and Telescope roll per task" item / potion bonus');
export const TELESCOPE_SHINY_NOTE = um('a shiny telescope rolls independently of the normal one (like pets: 1/500 per matching-tier skilling task); whether it can drop first is not in the client');
export const TASK_SIZE_NOTE = um('task automater and telescope rolls from tasks of a skill with no default task size');
/** Task 7h2 (Ruling AP): r_pass = 0 (emitted when the split makes chests), and directed trips with no map to cost them
 * (simulate.js, when a track makes scrolls and τ is unknown). */
export const SCROLL_PASS_NOTE = um('scroll steps completed in passing by ordinary travel (r_pass = 0: chests come a bit sooner in the game)');
export const SCROLL_TRIP_NOTE = um('directed scroll trips (no map node where the tracks work to cost them: no trips)');
/** Fortress log entries no run reaches yet are unpriced too, one note per requirement (fortressUnreached). */
export const FORTRESS_NOTE = 'fortress: ';
export const isUnpriced = note => UNPRICED_SET.has(note) || String(note).startsWith(FORTRESS_NOTE);

/**
 * The unpriced log sections that still hold entries you lack. The sections can't be told apart in the model, so they
 * count as open while the log is incomplete. With
 * fortressPriced (the Fortress run model is on: rates.js fortressModelled) the Fortress is priced entry by entry
 * instead, and what no run reaches is reported by fortressUnreached. With questsPriced (simulate.js runs the quests
 * from the game data: quests.js) the quests and quest unlocks are priced quest by quest, and simulate names a quest
 * it can't do.
 */
export function unpricedLogSections(m, st, fortressPriced = false, questsPriced = false, craft = null, skillYields = null) {
  const out = [];
  if (!(st.logTotal > 0 && st.logCount >= st.logTotal)) {
    for (const k of ['fortress', 'chaos', 'quests']) if ((k !== 'fortress' || !fortressPriced) && (k !== 'quests' || !questsPriced)) out.push(UNPRICED[k]);
    if (firstsUnpricedOpen(m, st, craft, skillYields)) out.push(UNPRICED.firsts);
  }
  return out;
}

/**
 * Whether the first-action entries the model doesn't price still hold one you lack. With the crafted entries priced
 * (`craft`: craftLog.craftLog's, from the recipe book), those it leaves unpriced and the first gold and jars; without
 * the book, every crafted one (firsts.js: the Creating section, counted against CREATE_TOTAL since its entries are
 * built from the recipes; the soups and Chaos/God processed items) and the gold and jars.
 */
export function firstsUnpricedOpen(m, st, craft = null, skillYields = null) {
  // the first gold / Jar of Sweat / Jar of Dirt: priced once their chance per action is measured (firsts.skillYieldRates)
  if (firstsLogOf(m).yields.some(e => !ownedEntry(st, e) && !(skillYields && skillYields[e.skill]))) return true;
  if (craft) {
    const priced = new Set(craft.priced.map(c => c.id));
    return craft.unpriced.some(e => !ownedEntry(st, e)) || firstsLogOf(m).unpriced.some(e => !priced.has(e.id) && !ownedEntry(st, e));
  }
  if (firstsLogOf(m).unpriced.some(e => !ownedEntry(st, e))) return true;
  let made = 0;
  for (const k in st.own) if (k.startsWith('log:skilling_create:') && st.own[k] >= 0.5) made++;
  return made < CREATE_TOTAL;
}

/**
 * The collection-log entries the drop model prices and the account lacks (own < 0.5), as own keys, sorted: the ones
 * that gate the finish when the log is required (simulate.js, ruling U). None once the log is full (count ≥ total),
 * as unpricedLogSections. They are:
 *  - pets and shiny pets of every skill in st.skills, the all-skills pet and its shiny, and the lucky tools of those
 *    skills and of all skills (xpChanceKeys: chance per XP gained);
 *  - monster rares (the rareDrops with a oneInChance of every encounter that is a slay task: an isSlay false
 *    encounter has no log entries, app/collectionLog.js), 'log:<taskId>:<itemId>';
 *  - tiered-dungeon rares, 'log:raid_<id>:<itemId>' (the Chaos dungeon and the Fortress are not tiered dungeons: the
 *    Chaos drops are an unpriced section, UNPRICED.chaos);
 *  - Thief's Gauntlets, 'log:plunder_gauntlets:thiefs_gauntlets_t<tier>' for every tier the game data has;
 *  - with fortressPriced, the Fortress entries (band rares, Banners, Ledgers; fortressLog), by their first own key.
 *  - the Barter almanacs, the task automaters (relics) and the telescopes (taskDrops.taskLog, Task 7g);
 *  - the chest log (scrolls.chestLog, Task 7f): each tier's unlocks, the extender and reducer families, the D1 / D2
 *    tools, the first chest of each tier and the first Treasure Scroll of each tier, and Barding Notes;
 * Whether some track drops an entry is not checked here: that depends on the state (levels, gear), and simulate
 * reports an entry no known track drops by the end.
 */
export function pricedLogKeys(m, st, fortressPriced = false) {
  if (st.logTotal > 0 && st.logCount >= st.logTotal) return [];
  const keys = new Set(), items = m.items || {};
  const x = xpChanceKeys(m, Object.keys(st.skills));
  for (const s in x.bySkill) for (const e of x.bySkill[s]) keys.add(e.key);
  for (const e of x.any) keys.add(e.key);
  for (const [id, it] of Object.entries(items)) {
    if (/^thiefs_gauntlets_t\d+$/.test(id)) keys.add('log:plunder_gauntlets:' + id);
  }
  for (const e of m.encounters || []) if (e.isSlay !== false) for (const d of e.rareDrops || []) if (d.oneInChance > 0) keys.add('log:' + e.taskId + ':' + d.itemId);
  for (const r of (m.raids && m.raids.list) || []) {
    if (r.id === 'chaos' || r.id === 'gauntlet' || !(r.waves && r.waves.length)) continue;
    for (const d of (r.dropTable && r.dropTable.rare) || []) keys.add('log:raid_' + r.id + ':' + d.itemId);
  }
  for (const e of dungeonMilestones(m)) if (!ownedEntry(st, e)) keys.add(e.keys[0]);
  const T = taskLogOf(m);
  for (const e of [...T.almanacs.flatMap(a => a.entries), ...T.relics.flatMap(r => r.stages), ...T.telescopes.flatMap(t => [t.normal, t.shiny])]) if (e && !ownedEntry(st, e)) keys.add(e.keys[0]);
  const L = chestLogOf(m);
  for (const e of [...L.unlocks.flat(), ...L.families.extender, ...L.families.reducer, ...L.d[1], ...L.d[2], ...L.chests, ...L.scrolls, L.notes]) if (e && !ownedEntry(st, e)) keys.add(e.keys[0]);
  const F = firstsLogOf(m);
  for (const s in F.acts) for (const e of Object.values(F.acts[s])) if (!ownedEntry(st, e)) keys.add(e.keys[0]);
  for (const e of F.god) if (!ownedEntry(st, e)) keys.add(e.keys[0]);
  if (fortressPriced) {
    const f = fortressLog(m);
    for (const e of [...f.bands.flat(), ...f.banners, ...f.ledgers]) if (!ownedEntry(st, e)) keys.add(e.keys[0]);
  }
  return [...keys].filter(k => !(st.own[k] >= 0.5)).sort();
}

/** The own keys of the Fortress log entries (fortressLog), the first key of each. */
export const fortressKeys = m => { const f = fortressLog(m); return new Set([...f.bands.flat(), ...f.banners, ...f.ledgers].map(e => e.keys[0])); };

/** The skill whose lucky tasks a track's Luck XP comes from: the skilling skill, or Slay for fights. */
export const taskSkill = t => (t && t.src ? (t.src.kind === 'skill' ? t.src.skill : t.src.kind === 'fight' ? 'slay' : null) : null);

const LOG_PETS = 1e7, SHINY_PETS = 5e7, ALL_PET = 1e8, ALL_SHINY = 5e8;
const TOOL = 1e6, TOOL_SHINY = 5e6, LANTERN = 1e7, LANTERN_SHINY = 5e7;

/**
 * Keys whose chance scales with XP gained: { bySkill: {[skill]: [{key, div}]}, any: [{key, div}] }. A gain of x XP in
 * skill s adds x / div to Λ of every bySkill[s] entry and of every `any` entry. Memoised per model and skill list.
 */
const xpKeyMemo = new WeakMap();
export function xpChanceKeys(m, skills) {
  let byM = xpKeyMemo.get(m); if (!byM) xpKeyMemo.set(m, byM = new Map());
  // the last skill list asked for, compared name by name (simulate asks with the same list thousands of times)
  const last = byM.last;
  if (last && last.skills.length === skills.length && last.skills.every((s, i) => s === skills[i])) return last.out;
  const sig = skills.join(',');
  let out = byM.get(sig);
  if (out) { byM.last = { skills: skills.slice(), out }; return out; }
  const bySkill = {}, any = [{ key: 'pet:allSkills', div: ALL_PET }, { key: 'shiny:allSkills', div: ALL_SHINY }];
  for (const s of skills) bySkill[s] = [{ key: 'pet:' + s, div: LOG_PETS }, { key: 'shiny:' + s, div: SHINY_PETS }];
  for (const [id, it] of Object.entries(m.items || {})) {
    if (!it || it.unlockType !== 'tool' || !it.lucky) continue;
    if (it.unlockSkill === 'all_skills') any.push({ key: 'tools:' + id, div: it.shiny ? LANTERN_SHINY : LANTERN });
    else if (bySkill[it.unlockSkill]) bySkill[it.unlockSkill].push({ key: 'tools:' + id, div: it.shiny ? TOOL_SHINY : TOOL });
  }
  // list: bySkill's entries in its key order (an array is quicker to walk than the object's keys)
  byM.set(sig, out = { bySkill, any, list: Object.entries(bySkill) });
  byM.last = { skills: skills.slice(), out };
  return out;
}

/**
 * The families of entries rolled in parallel on one exposure (Task AR, Ruling AR): every member's Λ grows in the same
 * fixed proportion on every track and chest column, Λ_i = p_i × the family's exposure, so the set's arrivals are the
 * order statistics of independent Exp(p_i) in that exposure (expect.js). [{ id, members: [{ key, p, keys? }] }], p the
 * chance per unit of the family's exposure, keys the own keys either of which counts as owned (default [key]):
 *  - 'xp:<skill>': the skill's pet, shiny pet and lucky tools, per XP gained in it (xpChanceKeys); 'xp:any': the
 *    all-skills pet, its shiny and the Enchanted Lantern, per XP gained in any skill;
 *  - 'kill:<taskId>': a monster's rares, per loot roll of it (dropRates: kills × rollsPerKill);
 *  - 'raid:<id>': a tiered dungeon's rares, per finished run;
 *  - 'scope:t<k>': the telescope of tier k and its shiny, per completed skilling task of that tier;
 *  - 'chest:t<k>': the first chest of tier k and its tier's unlocks, per chest of that tier opened.
 * Every other priced entry is alone on its exposure (a single entry, a stage of a staged family: Thief's Gauntlets,
 * first scrolls, task automaters, chest extenders and reducers) or in a missing-only group (Fortress bands, almanac
 * lines, D-tools). A family here must list exactly the keys dropRates gives in that proportion: the two are kept in
 * step by sim-expect-rows.test.js.
 */
export function parallelFamilies(m, skills, chestBonus = 0) {
  const out = [], x = xpChanceKeys(m, skills);
  for (const [s, es] of x.list) out.push({ id: 'xp:' + s, members: es.map(e => ({ key: e.key, p: 1 / e.div })) });
  out.push({ id: 'xp:any', members: x.any.map(e => ({ key: e.key, p: 1 / e.div })) });
  const seen = new Set(), encs = m.combat && m.combat.encById;
  for (const e0 of m.encounters || []) {
    if (e0.isSlay === false || seen.has(e0.taskId)) continue;
    seen.add(e0.taskId);
    // the encounter dropRates rolls for this task id
    const e = (encs && encs[e0.taskId]) || e0, by = new Map();
    for (const d of e.rareDrops || []) if (d.oneInChance > 0) by.set(d.itemId, (by.get(d.itemId) || 0) + 1 / d.oneInChance);
    if (by.size) out.push({ id: 'kill:' + e0.taskId, members: [...by].map(([id, p]) => ({ key: 'log:' + e0.taskId + ':' + id, p })) });
  }
  for (const r of (m.raids && m.raids.list) || []) {
    if (r.id === 'chaos' || r.id === 'gauntlet' || !(r.waves && r.waves.length)) continue;
    const by = new Map();
    for (const d of (r.dropTable && r.dropTable.rare) || []) by.set(d.itemId, (by.get(d.itemId) || 0) + raidRareChance(r.id, d));
    if (by.size) out.push({ id: 'raid:' + r.id, members: [...by].map(([id, p]) => ({ key: 'log:raid_' + r.id + ':' + id, p })) });
  }
  const T = taskLogOf(m);
  for (const tel of T.telescopes) {
    const ms = [];
    if (tel.normal) ms.push({ key: tel.normal.keys[0], p: 1 / TELESCOPE_ONE_IN_DROP_CHANCE, keys: tel.normal.keys });
    if (tel.shiny) ms.push({ key: tel.shiny.keys[0], p: 1 / (TELESCOPE_ONE_IN_DROP_CHANCE * TELESCOPE_SHINY_ONE_IN), keys: tel.shiny.keys });
    if (ms.length) out.push({ id: 'scope:t' + tel.tier, members: ms });
  }
  // 'god:<skill>:<source>': a source activity's Chaos and God raws, per successful action of it (firsts.js)
  const godBy = new Map();
  for (const g of firstsLogOf(m).god) { const k = g.skill + ':' + g.source; if (!godBy.has(k)) godBy.set(k, []); godBy.get(k).push({ key: g.keys[0], p: 1 / g.oneIn, keys: g.keys }); }
  for (const [k, ms] of godBy) out.push({ id: 'god:' + k, members: ms });
  const L = chestLogOf(m);
  for (const t of TIERS) {
    const ms = [];
    if (L.chests[t]) ms.push({ key: L.chests[t].keys[0], p: 1, keys: L.chests[t].keys });
    for (const e of L.unlocks[t]) ms.push({ key: e.keys[0], p: chestRolls(t, chestBonus) / chestUnlockOneIn(t), keys: e.keys });
    if (ms.length) out.push({ id: 'chest:t' + t, members: ms });
  }
  return out;
}

/** P(Poisson(lam) ≥ j): the chance that j or more hits have landed. j = 1 gives 1 − e^{−lam}. */
export function poissonAtLeast(j, lam) {
  if (j <= 0) return 1;
  if (!(lam > 0)) return 0;
  let term = Math.exp(-lam), below = term;
  for (let i = 1; i < j; i++) { term *= lam / i; below += term; }
  return Math.max(0, 1 - below);
}
const medianMemo = [0, Math.LN2];
/**
 * The Λ at which P(Poisson(Λ) ≥ j) = 1/2 (the median of Gamma(j, 1)): the j-th missing item of a group is owned
 * (≥ 0.5) from there. It lies in [j − 1, j] (a Poisson with a whole mean has that mean as its median); bisection to
 * the last bit. j = 1 is ln 2.
 */
export function poissonMedian(j) {
  if (medianMemo[j] !== undefined) return medianMemo[j];
  let lo = j - 1, hi = j;
  for (let i = 0; i < 200 && hi - lo > 0; i++) {
    const mid = (lo + hi) / 2;
    if (mid <= lo || mid >= hi) break;
    if (poissonAtLeast(j, mid) >= 0.5) hi = mid; else lo = mid;
  }
  return (medianMemo[j] = hi);
}

/** The own key of a log item: '<bucket>:<id>' for an unlock (endState.BUCKETS), else 'log:<source>:<id>'. */
export const logKeyOf = (m, id, source) => keyOf(m, id, source);
const keyOf = (m, id, source) => { const it = m.items && m.items[id], b = it && BUCKETS[it.unlockType]; return b ? b + ':' + id : 'log:' + source + ':' + id; };
/** The first-action log entries (firsts.firstsLog) with this module's own keys. */
export const firstsLogOf = m => firstsLog(m, keyOf);
/** The chest and scroll log entries (scrolls.chestLog) with this module's own keys. */
export const chestLogOf = m => chestLog(m, keyOf);
/** The almanac, task automater and telescope log entries (taskDrops.taskLog) with this module's own keys. */
export const taskLogOf = m => taskLog(m, keyOf);
/** The own keys of the chest log entries: the split's chest production gives them, no single track drops them. */
export const chestKeySet = m => chestKeys(m, keyOf);
/**
 * The Fortress log from the game data: { bands: [[{ id, keys }] by id] per band, banners: [{ id, keys, wave }],
 * ledgers: [{ id, keys, points }] }. keys[0] is the entry's own key; an entry recorded in the collection
 * ('log:raid_gauntlet:<id>') counts as owned too. Banners and Ledgers count only when the game data has the item.
 */
const fortressMemo = new WeakMap();
export function fortressLog(m) {
  const items = m.items || {};
  let f = fortressMemo.get(items);
  if (f) return f;
  const entry = id => ({ id, keys: [...new Set([keyOf(m, id, 'raid_gauntlet'), 'log:raid_gauntlet:' + id])] });
  const bands = FORTRESS.BAND_KEYS.map(() => []);
  for (const id of Object.keys(items).sort()) {
    const b = items[id] && items[id].gauntletRareTier ? FORTRESS.BAND_KEYS.indexOf(items[id].gauntletRareTier) : -1;
    if (b >= 0) bands[b].push(entry(id));
  }
  const banners = [], ledgers = [];
  FORTRESS.BAND_KEYS.forEach((k, i) => {
    if (items['gauntlet_banner_' + k]) banners.push({ ...entry('gauntlet_banner_' + k), wave: FORTRESS.BANNERS[i] });
    if (items['gauntlet_ledger_' + k]) ledgers.push({ ...entry('gauntlet_ledger_' + k), points: FORTRESS.LEDGERS[i] });
  });
  fortressMemo.set(items, f = { bands, banners, ledgers });
  return f;
}
export const ownedEntry = (st, e) => e.keys.some(k => st.own[k] >= 0.5);

/**
 * The tiered dungeons' milestones from raids.json (dropTable.milestone of every dungeon with fixed waves; the Chaos
 * Dungeon and the Fortress are not tiered): [{ id, raidId, kind, keys, thresholdMs | threshold }]. A 'time' milestone
 * (the glyph) is owned once a run clears under thresholdMs; a 'kc' one (the tablet) at `threshold` finished runs
 * (raids.js header). keys[0] is the unlock's own key ('glyphs:<id>', 'tablets:<id>'), the collection entry
 * ('log:raid_<raidId>:<id>') counts as owned too.
 */
const msMemo = new WeakMap();
export function dungeonMilestones(m) {
  const list = (m.raids && m.raids.list) || [];
  let out = msMemo.get(list);
  if (out) return out;
  out = [];
  for (const r of list) {
    if (r.id === 'chaos' || r.id === 'gauntlet' || !(r.waves && r.waves.length)) continue;
    for (const d of (r.dropTable && r.dropTable.milestone) || []) {
      if (d.kind !== 'time' && d.kind !== 'kc') continue;
      const src = 'raid_' + r.id;
      out.push({ id: d.itemId, raidId: r.id, kind: d.kind, thresholdMs: d.thresholdMs, threshold: d.threshold, keys: [...new Set([keyOf(m, d.itemId, src), 'log:' + src + ':' + d.itemId])] });
    }
  }
  msMemo.set(list, out);
  return out;
}
/** The account's finished runs of dungeon `raidId` at the start (p.raidStats[raidId].kc, the game's KC). */
export const raidKc = (p, raidId) => (p && p.raidStats && p.raidStats[raidId] && p.raidStats[raidId].kc) || 0;
/** Whether a run with clear time `clearSeconds` earns glyph milestone `e` (the client's label: "Clear < 2:30"). */
export const glyphEarned = (e, clearSeconds) => clearSeconds > 0 && clearSeconds * 1000 < e.thresholdMs;
// your rare rolls count only above this share of the team's deposits (as fortress.logRuns reads it)
const rareEligible = r => r.rareShare == null || r.rareShare > FORTRESS.RARE_MIN_SHARE;
/** Band b's rare hits per run of `r` (a fortress track's src; r.rare = the recorded odds, cal.rare). */
export function bandHitsPerRun(r, b) {
  if (!rareEligible(r)) return 0;
  let v = 0;
  for (const w of r.clears) v += rareChance(w, b, r.rare);
  return v;
}

/**
 * The Fortress log entries you lack that the run of fortress track `t` can't reach, one note per requirement:
 * 'fortress: band c needs wave 101', 'fortress: banner t5 needs wave 100', 'fortress: ledger t5 needs 31750 deposited
 * by you in one run', 'fortress: rares need over 5% of the team's deposits'. A track with no run (unknown, or no
 * Fortress src) reaches nothing: everything you lack is named.
 */
export function fortressUnreached(m, st, t) {
  const r = t && t.known && t.src && t.src.kind === 'fortress' ? t.src : null;
  const f = fortressLog(m), out = [];
  const add = n => { if (!out.includes(n)) out.push(n); };
  f.bands.forEach((band, b) => {
    if (!band.some(e => !ownedEntry(st, e))) return;
    if (r && bandHitsPerRun(r, b) > 0) return;
    if (r && !rareEligible(r)) add(FORTRESS_NOTE + "rares need over 5% of the team's deposits");
    else add(FORTRESS_NOTE + 'band ' + FORTRESS.BAND_KEYS[b] + ' needs wave ' + FORTRESS.BAND_START[b]);
  });
  for (const e of f.banners) if (!ownedEntry(st, e) && !(r && r.waves >= e.wave)) add(FORTRESS_NOTE + 'banner ' + e.id.slice('gauntlet_banner_'.length) + ' needs wave ' + e.wave);
  for (const e of f.ledgers) if (!ownedEntry(st, e) && !(r && r.deposits >= e.points)) add(FORTRESS_NOTE + 'ledger ' + e.id.slice('gauntlet_ledger_'.length) + ' needs ' + e.points + ' deposited by you in one run');
  return out;
}

// an encounter's rares with a chance, each with its own key, built once per encounter object and task id (dropRates
// is called per track per plan, and the keys are the same strings every time)
const rareMemo = new WeakMap();
function rareRows(enc, taskId) {
  let e = rareMemo.get(enc);
  if (!e || e.taskId !== taskId || e.src !== enc.rareDrops) {
    const rows = [];
    for (const d of enc.rareDrops || []) if (d.oneInChance > 0) rows.push({ key: 'log:' + taskId + ':' + d.itemId, oneIn: d.oneInChance });
    rareMemo.set(enc, e = { taskId, src: enc.rareDrops, rows });
  }
  return e.rows;
}

/**
 * dropRates(st, p, m, shares, tracks, opts) -> [{ key, perHour, log }, plus { key: 'group:<id>', group: true, keys,
 * perHour, log } for missing-only groups and { key, perHour: Infinity, instant: true, log } for entries certain at once]
 * Expected drops per hour of everything not yet owned (own < 0.5) under the time split `shares`. `log` marks a
 * collection-log entry. Only skills in st.skills count, as in simulate; a skill at the 500M cap still rolls (Ruling
 * AT): a track whose XP simulate has taken out of the totals carries it as rollXp / rollLuck. opts.xp: an object that
 * receives the XP per hour that rolls, by skill (simulate's exposure of the XP-rolled entries). opts.notes: an array
 * that collects what the model can't price (deduplicated). opts.almsPerGold: Alms XP per gold earned when the gold is
 * donated (0 or absent: kept, no Alms XP). opts.chests: { [tier]: treasure chests opened per hour } (the queue's at
 * the split, simulate.js), whose Discover XP and loot count too.
 */
export function dropRates(st, p, m, shares, tracks, opts = {}) {
  const notes = opts.notes || [];
  const note = s => { if (!notes.includes(s)) notes.push(s); };
  const owned = k => st.own[k] >= 0.5;
  const acc = new Map(), groups = new Map(), instant = new Set();
  const add = (key, v) => { if (v > 0 && !owned(key)) acc.set(key, (acc.get(key) || 0) + v); };
  // a missing-only group: `keys` are its missing items in arrival order, v its hits per hour
  const addGroup = (id, keys, v) => {
    if (!(v > 0) || !keys.length) return;
    const g = groups.get(id);
    if (g) g.perHour += v; else groups.set(id, { key: 'group:' + id, group: true, keys, perHour: v, log: true });
  };

  // XP per hour by skill under this split (Luck from lucky tasks included): what the actions pay, at the cap too.
  // The gold the tracks earn is Alms XP at opts.almsPerGold per gold when it is donated (simulate.js: 1 + the Alms XP
  // bonus), and rolls as any Alms XP (Ruling X).
  const live = k => !!st.skills[k];
  const apg = opts.almsPerGold > 0 ? opts.almsPerGold : 0;
  const xp = opts.xp || {};
  let total = 0;
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    const tx = t.rollXp || t.xp, tl = t.rollLuck != null ? t.rollLuck : t.luckXp;
    for (const k in tx) { const v = s * tx[k]; if (v > 0 && live(k)) { xp[k] = (xp[k] || 0) + v; total += v; } }
    if (tl > 0 && live('luck')) { xp.luck = (xp.luck || 0) + s * tl; total += s * tl; }
    if (apg && t.gold > 0 && live('alms')) { const v = s * t.gold * apg; xp.alms = (xp.alms || 0) + v; total += v; }
  }
  // opts.almsXp: Alms XP per hour donated under the gold split (simulate.js DONATE_COL), in place of almsPerGold
  if (opts.almsXp > 0 && live('alms')) { xp.alms = (xp.alms || 0) + opts.almsXp; total += opts.almsXp; }
  // opts.extraXp: { skill: XP per hour } from outside the tracks (simulate.js: Barter panels' XP and donated gold)
  if (opts.extraXp) for (const k in opts.extraXp) { const v = opts.extraXp[k]; if (v > 0 && live(k)) { xp[k] = (xp[k] || 0) + v; total += v; } }

  // chests opened (opts.chests: chests of tier t per hour, the split's production): Discover XP, rolling as any XP
  const chests = opts.chests || null;
  if (chests && live('discover')) for (const t in chests) { const v = chests[t] * chestCompletionXP(+t); if (v > 0) { xp.discover = (xp.discover || 0) + v; total += v; } }

  const keys = xpChanceKeys(m, Object.keys(st.skills));
  for (const [s, es] of keys.list) if (xp[s] > 0) for (const e of es) add(e.key, xp[s] / e.div);
  if (total > 0) for (const e of keys.any) add(e.key, total / e.div);

  const encs = m.combat && m.combat.encById;
  const F = firstsLogOf(m);
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    const src = t.src;
    // first-action entries (firsts.js): the first successful action of the track's activity (real input only: a Scrap
    // action makes nothing), and the Chaos and God raws its successful actions roll
    if (src && src.kind === 'skill' && !src.scrap && src.activityId) {
      const e = firstOf(F, src.skill, src.activityId);
      if (e && !ownedEntry(st, e) && src.successActionsPerHour > 0) { add(e.keys[0], s * src.successActionsPerHour); note(SOURCE_NOTE); }
      for (const g of F.god) if (g.source === src.activityId && g.skill === src.skill && !ownedEntry(st, g)) { add(g.keys[0], s * src.successPerHour / g.oneIn); note(GOD_LUCKY_NOTE); }
    }
    // the first gold / Jar of Sweat / Jar of Dirt at the measured chance per action (rates.js src.yieldPerHour)
    if (src && src.kind === 'skill' && src.yieldPerHour) for (const e of F.yields) if (e.skill === src.skill && src.yieldPerHour[e.id] > 0 && !ownedEntry(st, e)) { add(e.keys[0], s * src.yieldPerHour[e.id]); note(src.yieldPublished ? JAR_PUBLISHED_NOTE : YIELD_PER_ACTION_NOTE); }
    // fortify with no run behind it (ctx.measured.fortify, a test-only override): the Fortress log stays unpriced
    if (id === 'fortify' && !(src && src.kind === 'fortress')) note(UNPRICED.fortress);
    if (!src) continue;
    if (src.kind === 'fight') {
      const enc = (encs && encs[src.taskId]) || (m.encounters || []).find(e => e.taskId === src.taskId);
      if (enc) for (const d of rareRows(enc, src.taskId)) add(d.key, s * src.killsPerHour * src.rollsPerKill / d.oneIn);
    } else if (src.kind === 'raid') {
      if (src.raidId === 'chaos' || src.raidId === 'gauntlet') { note(UNPRICED.chaos); continue; }
      note(RESPAWN_NOTE);
      for (const r of src.rares || []) add('log:raid_' + src.raidId + ':' + r.itemId, s * src.runsPerHour * r.p);
      // the milestones: the glyph is certain once a run clears in time; the tablet comes at its KC, exactly: Λ grows
      // by 1 / (runs it still needs at the start) per run, so it reaches 1 on the last run (no chance in it)
      for (const e of dungeonMilestones(m)) {
        if (e.raidId !== src.raidId || ownedEntry(st, e)) continue;
        if (e.kind === 'time') {
          // sampled runs (rates.js dungeonTracks): the glyph comes with the first run that finishes in time, at the
          // share of the sampled runs that did, per attempt; a track with one clear time earns it at once or never
          if (src.clearTimes) { let n = 0; for (const t of src.clearTimes) if (glyphEarned(e, t)) n++; if (n > 0) add(e.keys[0], s * src.attemptsPerHour * n / src.sampled); }
          else if (glyphEarned(e, src.clearSeconds)) instant.add(e.keys[0]);
          continue;
        }
        const left = e.threshold - raidKc(p, src.raidId);
        if (left <= 0) instant.add(e.keys[0]); else add(e.keys[0], s * src.runsPerHour / left);
      }
    } else if (src.kind === 'skill' && src.skill === 'plunder') {
      const gid = 'thiefs_gauntlets_t' + src.tier;
      if (m.items && m.items[gid]) add('log:plunder_gauntlets:' + gid, s * src.successPerHour / (src.tier === 0 ? 500 : 1000 * src.tier));
    } else if (src.kind === 'skill' && src.skill === 'bard') {
      // the first Treasure Scroll of each tier, and Barding Notes (certain once Bard has time)
      const L = chestLogOf(m);
      (src.scrollsPerHour || []).forEach((v, j) => { const e = L.scrolls[j]; if (e && !ownedEntry(st, e)) add(e.keys[0], s * v); });
      if (L.notes && !ownedEntry(st, L.notes)) instant.add(L.notes.keys[0]);
    } else if (src.kind === 'fortress') {
      const f = fortressLog(m), runs = s * src.runsPerHour;
      f.bands.forEach((band, b) => {
        const missing = band.filter(e => !ownedEntry(st, e)).map(e => e.keys[0]);
        if (missing.length) addGroup('fortress:' + FORTRESS.BAND_KEYS[b], missing, runs * bandHitsPerRun(src, b));
      });
      for (const e of f.banners) if (src.waves >= e.wave && !ownedEntry(st, e)) instant.add(e.keys[0]);
      for (const e of f.ledgers) if (src.deposits >= e.points && !ownedEntry(st, e)) instant.add(e.keys[0]);
    }
  }
  // Task 7g (taskDrops.js): tasks completed per hour roll the task automaters and telescopes; Barter's successful
  // actions roll the almanac lines
  const T = taskLogOf(m);
  if (T.almanacs.length || T.relics.length || T.telescopes.length) {
    const tasks = { skilling: 0, slay: 0 }, byTier = new Map();
    let sizeless = false;
    for (const id in shares) {
      const s = shares[id], t = tracks[id];
      if (!(s > 0) || !t || !t.known || !t.src) continue;
      const src = t.src, rolls = 1 + ((src.discovery && src.discovery.bonus) || 0); // a Potion of Discovery: +1 roll per task
      if (src.kind === 'skill') {
        if (src.tasksPerHour > 0) { tasks.skilling += s * src.tasksPerHour * rolls; byTier.set(src.tier, (byTier.get(src.tier) || 0) + s * src.tasksPerHour * rolls); }
        else if (src.tasksPerHour === null) sizeless = true;
        if (src.skill === 'barter') for (const a of T.almanacs) {
          const missing = a.entries.filter(e => !ownedEntry(st, e)).map(e => e.keys[0]);
          if (missing.length) addGroup('almanac_t' + a.line.tier, missing, s * src.successPerHour / almanacOneIn(a.line, src.tier));
        }
      } else if (src.kind === 'fight' && src.slayTasksPerHour > 0) tasks.slay += s * src.slayTasksPerHour * rolls;
    }
    let rolled = false;
    for (const r of T.relics) {
      const e = r.stages.find(x => !ownedEntry(st, x));
      const n = r.on.reduce((a, k) => a + tasks[k], 0);
      if (!e || !(n > 0)) continue;
      add(e.keys[0], n / e.oneIn);
      rolled = true;
    }
    let shiny = false;
    for (const tel of T.telescopes) {
      const n = byTier.get(tel.tier);
      if (!(n > 0)) continue;
      if (tel.normal && !ownedEntry(st, tel.normal)) { add(tel.normal.keys[0], n / TELESCOPE_ONE_IN_DROP_CHANCE); rolled = true; }
      if (tel.shiny && !ownedEntry(st, tel.shiny)) { add(tel.shiny.keys[0], n / (TELESCOPE_ONE_IN_DROP_CHANCE * TELESCOPE_SHINY_ONE_IN)); rolled = shiny = true; }
    }
    if (rolled) {
      note(TASK_LUCKY_NOTE); note(TASK_BONUS_ROLL_NOTE);
      if (shiny) note(TELESCOPE_SHINY_NOTE);
      if (sizeless) note(TASK_SIZE_NOTE);
    }
  }
  // the chests' loot (scrolls.chestYield): Λ per chest × chests per hour
  if (chests) {
    const L = chestLogOf(m), own = e => ownedEntry(st, e);
    let any = false;
    for (const t in chests) {
      const c = chests[t];
      if (!(c > 0)) continue;
      any = true;
      const y = chestYield(L, +t, own, st.chestBonus || 0);
      for (const e of y.singles) add(e.key, c * e.perUnit);
      for (const g of y.groups) addGroup(g.key.slice('group:'.length), g.keys, c * g.perUnit);
    }
    if (any) {
      note(SCROLL_PASS_NOTE); note(SCROLL_QUEUE_NOTE); note(SCROLL_LIMIT_NOTE); note(SCROLL_LUCKY_NOTE); note(CHEST_XP_NOTE);
    }
  }
  const out = [];
  for (const [key, perHour] of acc) out.push({ key, perHour, log: true });
  for (const g of groups.values()) out.push(g);
  // certain once the Fortress gets time (Banners, Ledgers): owned at once
  for (const key of instant) out.push({ key, perHour: Infinity, instant: true, log: true });
  return out;
}
