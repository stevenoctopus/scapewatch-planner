// Drop model for the simulator: the expected number per hour of each chance item the current time split produces.
// Ownership then follows P = 1 − e^{−Λ}, Λ = Σ perHour × hours (simulate.js). Every rate comes from the game's rules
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
//  - Treasure chests come only from completed Treasure Scrolls (game client: "Jar of Dirt from Discover actions; a
//    chest when you complete a Treasure Scroll"), not from each Discover action, so the chest section, its D1 / D2
//    tools included (Ruling Y), stays unpriced (UNPRICED.chest) until a treasure-scroll model exists. Discover rolls
//    none of it here. The sourced constants, for that model (t = the chest's tier):
//      chestDToolOneIn(t, 1 | 2) = 300 − 20t | 1500 − 100t per loot roll (a hit gives a random D tool you don't own,
//        the lantern at half weight);
//      chestUnlockOneIn(t) = 100 + 50t per loot roll for enchanted_compass_t / coin_purse_t / looters_sack_t /
//        wayfarer_wrap_t, and on even tiers also extender_ / reducer_<t1..t5, c> at 300 − 20t ("a hit fills the
//        family from its lowest unowned tier");
//      loot rolls per chest = scrollSteps(t) = ceil((t + 1) / 2); scrollStepChance(lv) = .02 + (lv − 1) / 98 × .08;
//      chestCompletionXP(t) = (t + 1) × 250; discovery potions add chestBonusRolls 0 / 1 / 2.
//  - The Fortress (track src.kind 'fortress', the exact run model's best run, core/fortress.js): per band b, hits per
//    hour = Σ over the run's cleared waves of rareChance(w, b, cal.rare) × runs per hour, when your share of the
//    deposits is over 5% (RARE_MIN_SHARE); a hit gives one of the band's items you're missing. Banners (team reaches
//    wave 20…140) and Ledgers (you deposit 800…85,000 in one run) are certain once a run reaches them: owned as soon
//    as the Fortress gets time at a state whose best run does. Entries no run reaches are named by fortressUnreached.
//
// Missing-only groups (each Fortress band): a hit gives one of the group's items you don't own, so
// with Λ group hits so far the j-th missing item is owned with probability P(Poisson(Λ) ≥ j), and owned (≥ 0.5) once
// Λ reaches the median of Gamma(j, 1) (poissonMedian; j = 1 gives ln 2, as for a single item). The items arrive in id
// order: which one a hit gives is uniform among the missing ones, and the 0.5 model needs some order. A group is one
// entry { key: 'group:<id>', group: true, keys: [missing own keys, in order], perHour: hits per hour } (simulate.js).
// Every XP gain rolls (Ruling X, narrowing ruling K to lamps and quest rewards, which the simulator doesn't model):
// training actions here; the Alms XP of donated gold here through opts.almsPerGold; XP lumps (Thank You Alms XP,
// log-entry Luck XP, the lucky stamp) in simulate.js.
// Past the 500M XP cap a skill gains nothing, so its XP rolls nothing, but its lucky tasks still pay Luck XP
// (ruling L). Log sections the model can't price are listed by unpricedLogSections (ruling J).

import { FORTRESS, rareChance } from '../fortress.js';
import { BUCKETS } from '../endState.js';

/** Hard XP cap per skill (docs/mechanics.md). */
export const XP_CAP = 500e6;

/**
 * Collection-log sections the model can't price, each naming what would price it (ruling J). The same strings go in
 * dropRates' notes, simulate's `blocking` and its `excluded`.
 */
export const UNPRICED = Object.freeze({
  chest: 'chest drops and chest D1/D2 tools: model Treasure Scroll completions (a chest comes from a completed Treasure Scroll, not from each Discover action)',
  fortress: 'fortress log: open the Fortress lobby once (the run model needs your walking speed and bag)',
  chaos: 'chaos dungeon drops: record the odds from a Chaos run',
  almanacs: 'almanacs: add what triggers an almanac roll to the game rules',
  relics: 'relics and telescopes: model task completions (they drop per finished task)',
  quests: 'quests and quest unlocks: record quest times (not in the game data)',
  firsts: 'first gather/process/create entries: model one action of every activity',
});
const UNPRICED_SET = new Set(Object.values(UNPRICED));
/** Fortress log entries no run reaches yet are unpriced too, one note per requirement (fortressUnreached). */
export const FORTRESS_NOTE = 'fortress: ';
export const isUnpriced = note => UNPRICED_SET.has(note) || String(note).startsWith(FORTRESS_NOTE);

/**
 * The unpriced log sections that still hold entries you lack. The sections can't be told apart in the model, so they
 * count as open while the log is incomplete. With
 * fortressPriced (the Fortress run model is on: rates.js fortressModelled) the Fortress is priced entry by entry
 * instead, and what no run reaches is reported by fortressUnreached.
 */
export function unpricedLogSections(m, st, fortressPriced = false) {
  const out = [];
  if (!(st.logTotal > 0 && st.logCount >= st.logTotal)) {
    for (const k of ['chest', 'fortress', 'chaos', 'almanacs', 'relics', 'quests', 'firsts']) if (k !== 'fortress' || !fortressPriced) out.push(UNPRICED[k]);
  }
  return out;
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
 * D1 / D2 tools are chest loot: in the unpriced chest section (UNPRICED.chest, Ruling Y), not here.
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
  const sig = skills.join(',');
  let out = byM.get(sig);
  if (out) return out;
  const bySkill = {}, any = [{ key: 'pet:allSkills', div: ALL_PET }, { key: 'shiny:allSkills', div: ALL_SHINY }];
  for (const s of skills) bySkill[s] = [{ key: 'pet:' + s, div: LOG_PETS }, { key: 'shiny:' + s, div: SHINY_PETS }];
  for (const [id, it] of Object.entries(m.items || {})) {
    if (!it || it.unlockType !== 'tool' || !it.lucky) continue;
    if (it.unlockSkill === 'all_skills') any.push({ key: 'tools:' + id, div: it.shiny ? LANTERN_SHINY : LANTERN });
    else if (bySkill[it.unlockSkill]) bySkill[it.unlockSkill].push({ key: 'tools:' + id, div: it.shiny ? TOOL_SHINY : TOOL });
  }
  byM.set(sig, out = { bySkill, any });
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
const keyOf = (m, id, source) => { const it = m.items && m.items[id], b = it && BUCKETS[it.unlockType]; return b ? b + ':' + id : 'log:' + source + ':' + id; };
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
const ownedEntry = (st, e) => e.keys.some(k => st.own[k] >= 0.5);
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

/**
 * dropRates(st, p, m, shares, tracks, opts) -> [{ key, perHour, log }, plus { key: 'group:<id>', group: true, keys,
 * perHour, log } for missing-only groups and { key, perHour: Infinity, instant: true, log } for entries certain at once]
 * Expected drops per hour of everything not yet owned (own < 0.5) under the time split `shares`. `log` marks a
 * collection-log entry. Only skills in st.skills and under the 500M cap count, as in simulate. opts.notes: an array
 * that collects what the model can't price (deduplicated). opts.almsPerGold: Alms XP per gold earned when the gold is
 * donated (0 or absent: kept, no Alms XP).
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

  // XP per hour by skill under this split (Luck from lucky tasks included), skills under the cap only.
  // The gold the tracks earn is Alms XP at opts.almsPerGold per gold when it is donated (simulate.js: 1 + the Alms XP
  // bonus), and rolls as any Alms XP (Ruling X).
  const live = k => st.skills[k] && st.skills[k].xp < XP_CAP;
  const apg = opts.almsPerGold > 0 ? opts.almsPerGold : 0;
  const xp = {};
  let total = 0;
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    for (const k in t.xp) { const v = s * t.xp[k]; if (v > 0 && live(k)) { xp[k] = (xp[k] || 0) + v; total += v; } }
    if (t.luckXp > 0 && live('luck')) { xp.luck = (xp.luck || 0) + s * t.luckXp; total += s * t.luckXp; }
    if (apg && t.gold > 0 && live('alms')) { const v = s * t.gold * apg; xp.alms = (xp.alms || 0) + v; total += v; }
  }

  const keys = xpChanceKeys(m, Object.keys(st.skills));
  for (const s in keys.bySkill) if (xp[s] > 0) for (const e of keys.bySkill[s]) add(e.key, xp[s] / e.div);
  if (total > 0) for (const e of keys.any) add(e.key, total / e.div);

  const encs = m.combat && m.combat.encById;
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    const src = t.src;
    // fortify with no run behind it (ctx.measured.fortify, a test-only override): the Fortress log stays unpriced
    if (id === 'fortify' && !(src && src.kind === 'fortress')) note(UNPRICED.fortress);
    if (!src) continue;
    if (src.kind === 'fight') {
      const enc = (encs && encs[src.taskId]) || (m.encounters || []).find(e => e.taskId === src.taskId);
      for (const d of (enc && enc.rareDrops) || []) {
        if (d.oneInChance > 0) add('log:' + src.taskId + ':' + d.itemId, s * src.killsPerHour * src.rollsPerKill / d.oneInChance);
      }
    } else if (src.kind === 'raid') {
      if (src.raidId === 'chaos' || src.raidId === 'gauntlet') { note(UNPRICED.chaos); continue; }
      for (const r of src.rares || []) add('log:raid_' + src.raidId + ':' + r.itemId, s * src.runsPerHour * r.p);
    } else if (src.kind === 'skill' && src.skill === 'plunder') {
      const gid = 'thiefs_gauntlets_t' + src.tier;
      if (m.items && m.items[gid]) add('log:plunder_gauntlets:' + gid, s * src.successPerHour / (src.tier === 0 ? 500 : 1000 * src.tier));
    } else if (src.kind === 'skill' && src.skill === 'discover') {
      // chests (and their D tools) come from completed Treasure Scrolls: unpriced (see the header)
      note(UNPRICED.chest);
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
  const out = [];
  for (const [key, perHour] of acc) out.push({ key, perHour, log: true });
  for (const g of groups.values()) out.push(g);
  // certain once the Fortress gets time (Banners, Ledgers): owned at once
  for (const key of instant) out.push({ key, perHour: Infinity, instant: true, log: true });
  return out;
}
