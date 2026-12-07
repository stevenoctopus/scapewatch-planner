// Per-track rates for the simulator: what one hour on each track gives, from game data, client formulas and
// measurements only. A track with no source is { known: false, missing: '<what to measure>' }, never a guess.
//
// Track = { known: true, hours: 1, xp: {[skill]: perHour}, luckXp, gold, drops: [{key, perHour}] }
//       | { known: false, missing }
// Ids: 'skill:<s>' (rollable skilling skills), 'combat:<melee|range|magic>', 'delve:<raid>', 'fortify', 'quests'.
//
// Lucky tasks (docs/mechanics.md, valuation.optionValue), with chance c:
//  - skilling: a lucky task takes half the time with no fails and gives 2× XP (and rewards) plus the normal XP as
//    Luck XP, so per hour: skill XP × (1 + c) / (1 − c/2), Luck XP × c / (1 − c/2), gold like skill XP.
//  - slay (combat): c is the slay chance (3% cap, no lever). As optionValue counts it, a lucky slay task takes the
//    same kills, doubles the Slay XP and the XP of the trained skill, and gives Luck the normal Slay + trained XP.
// Drops are left to the drop model (drops.js `dropRates`), so `drops` is empty here. Known tracks carry a `src` with
// what the drop model and the daily lucky stamp need:
//  - skill:  { kind: 'skill', skill, tier, successPerHour (successful actions, lucky tasks counted twice), taskLuckXp }
//  - combat: { kind: 'fight', taskId, killsPerHour, rollsPerKill (corrupted kills roll the loot 2 more times), taskLuckXp }
//  - delve:  { kind: 'raid', raidId, runsPerHour, rares: [{ itemId, p }] }
//  - fortify: { kind: 'fortress', runsPerHour, seconds, waves, clears, deposits, rareShare, banners, ledgers, role,
//    clones, rare } — the best party's run (fortress.js), rare = the recorded odds (cal.rare). See fortifyTrack.
// taskLuckXp is the Luck XP of one lucky task of the default size (gather 60, process 40, slay 40 kills;
// docs/mechanics.md), or null when the skill has no default size in the rules.

import { toPlayer, levelFor } from './state.js';
import { luckChanceFor, R } from '../rules.js';
import { STYLE_MAP, COMBAT_SKILLS } from '../combat.js';
import { createRaidModel } from '../raids.js';
import { FORTRESS } from '../fortress.js';

// Skills trained by something other than a skilling task: combat (fights), Slay (slay tasks), Luck (lucky tasks and
// log entries), Alms (gold donated), Delve (dungeons), Fortify (the Fortress).
const NOT_SKILLING = new Set([...COMBAT_SKILLS, 'slay', 'luck', 'alms', 'delve', 'fortify']);
// Skills whose actions pay gold (Plunder, and Bard on some rolls). Their gold per hour needs a measurement.
const GOLD_SKILLS = new Set(['plunder', 'bard']);
const FAMILY = { strike: 'melee', sight: 'range', focus: 'magic' };
const FAMILIES = ['melee', 'range', 'magic'];

const lucky = c => ({ main: (1 + c) / (1 - c / 2), luck: c / (1 - c / 2) });
const unknown = missing => ({ known: false, missing });
const known = (xp, luckXp = 0, gold = 0, src) => (src ? { known: true, hours: 1, xp, luckXp, gold, drops: [], src } : { known: true, hours: 1, xp, luckXp, gold, drops: [] });
// Default task sizes (docs/mechanics.md "Task rolls"): gather 60, process 40, slay 40 kills.
const TASK_QTY = { gather: 60, process: 40, slay: 40 };

// The part of a skilling track that doesn't depend on the lucky-task chance: { best, base, succ, ar }, or { track }
// when the skill has no rate.
function skillBase(m, pp, skill, ctx) {
  const sd = ctx.ad && ctx.ad[skill];
  if (!sd) return { track: unknown(skill + ': no activity data') };
  const L = (pp.skills[skill] && pp.skills[skill].level) || 1;
  // rateAt(pp, skill, L) is exactly this best activity's xpPerHour; one call instead of working it out twice
  const best = m.valuation.bestActivityAt(pp, skill, L, ctx.ad);
  const base = best ? best.xpPerHour : 0;
  if (!(base > 0) || !best) return { track: unknown(skill + ': no activity unlocked at level ' + L) };
  const req = best.activity.level || 1;
  return { best, base, succ: m.skilling.successChance(pp, skill, req), ar: m.skilling.activityRate(pp, skill, best.activity) };
}

function skillTrack(m, pp, skill, ctx, notes, b = skillBase(m, pp, skill, ctx)) {
  if (b.track) return b.track;
  const { best, base, succ, ar } = b;
  const k = lucky(luckChanceFor(pp, (ctx.levers && ctx.levers.luck) || 0, false, skill, m.items));
  let gold = 0;
  if (GOLD_SKILLS.has(skill)) {
    const key = skill + ':' + (best.activity.tier || 0);
    const gpa = ctx.measured && ctx.measured.goldPerAction && ctx.measured.goldPerAction[key];
    if (gpa > 0) gold = gpa * 3600 / best.seconds * k.main;
    else notes.push(key + ': record gold per action');
  }
  const qty = R.GATHER_SKILLS.includes(skill) ? TASK_QTY.gather : R.PROCESS_SKILLS.includes(skill) ? TASK_QTY.process : null;
  return known({ [skill]: base * k.main }, base * k.luck, gold, {
    kind: 'skill', skill, tier: best.activity.tier || 0,
    successPerHour: succ * 3600 / best.seconds * k.main,
    taskLuckXp: qty && ar ? qty * ar.xpPerProgress : null,
  });
}

// Monsters your Slay level allows.
const slayOk = (e, slay) => e.isSlay !== false && (e.slayRequired || 1) <= slay;

/** Best safe fight per style family over the monsters your Slay level allows (score = total XP per hour). */
function combatFights(m, pp, fightOf) {
  const slay = (pp.skills.slay && pp.skills.slay.level) || 1;
  const best = {}, bestId = {};
  for (const e of m.encounters || []) {
    if (!slayOk(e, slay)) continue;
    // fightOf passes a weight function, which makes bestFight skip its 5-second cache (it would hand back fights for
    // an earlier state)
    const f = fightOf(pp, e.taskId);
    if (!f || !(f.killsPerHour > 0)) continue;
    const fam = FAMILY[(STYLE_MAP[f.style] || {}).acc];
    if (fam && (!best[fam] || f.score > best[fam].score)) { best[fam] = f; bestId[fam] = e.taskId; }
  }
  return { best, bestId };
}

/** Combat tracks from the best fights, with lucky slay tasks (the slay luck chance). */
function combatTracks(m, pp, ctx, { best, bestId } = combatFights(m, pp, freshFights(m))) {
  const c = luckChanceFor(pp, 0, true, 'slay', m.items);
  const out = {};
  for (const fam of FAMILIES) {
    const f = best[fam];
    if (!f) { out['combat:' + fam] = unknown('combat:' + fam + ': no safe fight at your Slay level and gear'); continue; }
    const sm = STYLE_MAP[f.style];
    const focus = f.xpToggle === 'accuracy' ? sm.acc : sm.str;
    const xp = {};
    for (const [s, x] of Object.entries(f.xpPerKill)) xp[s] = x * f.killsPerHour * (s === 'slay' || s === focus ? 1 + c : 1);
    const luckXp = c * ((f.xpPerKill.slay || 0) + (f.xpPerKill[focus] || 0)) * f.killsPerHour;
    out['combat:' + fam] = known(xp, luckXp, 0, {
      kind: 'fight', taskId: bestId[fam], killsPerHour: f.killsPerHour, rollsPerKill: 1 + 2 * (f.corrupt || 0),
      taskLuckXp: TASK_QTY.slay * ((f.xpPerKill.slay || 0) + (f.xpPerKill[focus] || 0)),
    });
  }
  return out;
}

/** Delve XP per hour of every safe, available dungeon run (raids.js rules: you + 4 clones). */
function delveTracks(m, pp, raidModel) {
  const out = {};
  if (!raidModel) return out;
  for (const r of raidModel.runs(pp)) {
    if (!r.available || !r.safe || !(r.seconds > 0)) continue;
    out['delve:' + r.id] = known({ delve: r.delveXp * 3600 / r.seconds }, 0, 0, { kind: 'raid', raidId: r.id, runsPerHour: 3600 / r.seconds, rares: r.rares || [] });
  }
  return out;
}

// The raid model's fights go through combat.bestFight's 5-second cache, which keys on the player only every 5 s; in
// a simulation that runs thousands of states a second it would return fights for an older state. This copy of the
// raid model (same data, same rules) gets its fights from `fightOf` instead (fresh ones, or the rates cache's).
function raidModelWith(m, fightOf) {
  if (!m.raids || !m.combat || !(m.raids.list && m.raids.list.length)) return null;
  const combat = Object.create(m.combat);
  combat.bestFight = fightOf;
  return createRaidModel({ raids: { raids: m.raids.list }, combat, mobTypes: m.mobTypes || {} });
}
// Fresh fights, memoised for one player object.
function freshFights(m) {
  const memo = new Map();
  return (p, id) => {
    if (!memo.has(id)) memo.set(id, m.combat.bestFight(p, id, () => 1));
    return memo.get(id);
  };
}

// Cache, per track: the same rates repeat across thousands of steps, and most events (a level in one skill, a pet)
// change only a few tracks. Each track is cached under a key of the state it reads, worked out from the code it calls;
// anything not provably unread is in the key. Expensive parts that don't depend on the lucky-task chance (best
// activity, best fights) have their own entries, so a Luck level only redoes the cheap luck arithmetic. The cache is
// per (model, base player, activity data): the base player's gear, bank, potions, raid trees, relic toggles and its
// skills, pets, capes and unlocks missing from the state are fixed within one. Keys (see stateParts for the pieces):
//  - skill base (skillBase → valuation.bestActivityAt, skilling.durationFor / successChance / doubleOrSave / xpBonus /
//    activityRate): levels of the skill and of Vigor (flatReduction); the Alms×Luck XP perk tiers reached (xpBonus;
//    the only place skilling reads the Luck and Alms levels); the skill's cape tier; owned pets and tools of the skill
//    and of allSkills; every other owned unlock (ownerOf); the collector share (logCount / logTotal).
//  - skill track (skillTrack): the base key plus the Luck level, Luck cape tier, Luck pets and tools (luckChanceFor:
//    luckUnlockCount), the Luck lever and, for gold skills, the measured gold per action.
//  - fights (combatFights → combat.bestFight / fight, skilling.xpBonus of the XP-paying skills): levels of every combat
//    skill but Spirit (fight never reads the Spirit level), Vigor and Alms (respawn); the Alms×Luck perk tiers; the
//    monsters your Slay level allows; every cape tier; every owned unlock except log entries; the collector share;
//    combat's kill factor. combatFights reads no ctx. Each monster's best fight is an entry of its own under the
//    fights key without the Slay gate (bestFight never reads the Slay level), shared by the combat and delve tracks.
//  - combat tracks: the fights key plus the Luck level (luckChanceFor for slay; the rest of its inputs are in the key).
//  - delve (raids.run → bestFight / fight on the raid's mobs): the fights key without the Slay gate, plus the Slay and
//    Delve levels (availability).
//  - fortify (fortifyTrack → fortress.bestParty → run / member → skilling.durationFor / successChance / doubleOrSave
//    for the ten role skills, at the tier both skills of a role reach): per role skill its level, cape tier and owned
//    pets and tools (as the skill base key); Vigor (flatReduction), the Alms×Luck perk tiers, the collector share,
//    allSkills pets and tools and every other owned unlock (baseCommon: beacons, Banners and Ledgers feed duration,
//    success and double/save); the Fortify XP bonus (skilling.xpBonus(pp, 'fortify'): Fortify's cape tier, pets and
//    tools, plus pieces already in the key); the cal's identity (steps, bag, rare odds; a cal is fixed for a run). The
//    Fortify level is not in the key: nothing on this path reads it (member reads the role skills' levels; the XP per
//    action is 1 + 0.36 × wave, whatever the level). With the measured.fortify override or no measured cal the track
//    reads only ctx and is built each call.
//  - quests reads nothing and is built each call.
const caches = new WeakMap();
const NO_AD = {};
const capeTier = xp => (xp >= 400e6 ? 3 : xp >= 100e6 ? 2 : xp >= 50e6 ? 1 : 0);
const MAX_ENTRIES = 100000;
const FIGHT_LEVELS = COMBAT_SKILLS.filter(s => s !== 'spirit').concat(['vigor', 'alms']);
// Charms and lanterns count toward the lucky chance of every skill by name (rules.luckUnlockCount).
const LUCK_TOOL = /^(lucky_charm|enchanted_lantern)/;
function cacheFor(m, p, ad) {
  let byP = caches.get(m); if (!byP) caches.set(m, byP = new WeakMap());
  let byAd = byP.get(p); if (!byAd) byP.set(p, byAd = new WeakMap());
  let c = byAd.get(ad || NO_AD); if (!c) byAd.set(ad || NO_AD, c = new Map());
  return c;
}
// The one skill an owned key belongs to, when only that skill's tracks read it: a pet or shiny pet, or a tool tied to
// one skill (skilling.ownedTools / rules.luckyToolBonus read tools of the track's own skill or 'all_skills'). Anything
// else (all-skills tools, charms, lanterns, keys of unknown items) belongs to every track.
const ownerMemo = new WeakMap();
function ownerOf(key, items) {
  let mp = ownerMemo.get(items); if (!mp) ownerMemo.set(items, mp = new Map());
  let o = mp.get(key);
  if (o !== undefined) return o;
  o = null;
  const i = key.indexOf(':'), kind = key.slice(0, i), rest = key.slice(i + 1);
  if (kind === 'pet' || kind === 'shiny') o = rest;
  else if (kind === 'tools' && !LUCK_TOOL.test(rest)) {
    const it = items[rest];
    if (it && it.unlockType === 'tool' && it.unlockSkill && it.unlockSkill !== 'all_skills') o = it.unlockSkill;
  }
  mp.set(key, o);
  return o;
}
// What skillTrack reads from ctx: the Luck lever and the measured gold per action (memoised per ctx, which is fixed).
const ctxParts = new WeakMap();
function ctxPart(ctx) {
  let c = ctxParts.get(ctx);
  if (!c) {
    const g = ctx.measured && ctx.measured.goldPerAction;
    ctxParts.set(ctx, c = {
      luck: String((ctx.levers && ctx.levers.luck) || 0),
      gold: JSON.stringify(g || null, (k, v) => (typeof v === 'number' ? 'n' + String(v) : v)),
    });
  }
  return c;
}

// levelFor(xp, xpTable) is L exactly when xp >= every xpForLevel[2..L] and (L = 120, or xpForLevel[L + 1] is missing,
// or xp < xpForLevel[L + 1]). Those bounds per L, and the last level seen per skill as a first guess.
const MAX_LEVEL = 120;
const levelMemo = new WeakMap();
function fastLevel(xp, xpTable, skill) {
  let lm = levelMemo.get(xpTable);
  if (!lm) {
    const t = xpTable.xpForLevel || {};
    const lo = [-Infinity, -Infinity], hi = [];
    for (let L = 2; L <= MAX_LEVEL; L++) lo[L] = t[L] === undefined ? NaN : Math.max(lo[L - 1], t[L]);
    for (let L = 1; L <= MAX_LEVEL; L++) hi[L] = L < MAX_LEVEL && t[L + 1] !== undefined ? t[L + 1] : Infinity;
    levelMemo.set(xpTable, lm = { lo, hi, last: new Map() });
  }
  const L = lm.last.get(skill);
  if (L !== undefined && xp >= lm.lo[L] && xp < lm.hi[L]) return L;
  const l = levelFor(xp, xpTable);
  lm.last.set(skill, l);
  return l;
}

/**
 * The pieces of the cache keys for state `st`: levels and cape tiers as toPlayer makes them (skills missing from the
 * state keep the base player's), owned keys (at >= 0.5, log entries left out: they count only through logCount) split
 * by owner, the collector share and the Alms×Luck perk tiers reached. Long pieces are interned to short ids (`ids`,
 * one map per cache), so the keys stay short.
 */
function stateParts(st, p, m, ids) {
  const id = str => { let i = ids.get(str); if (i === undefined) ids.set(str, i = ids.size); return i; };
  const lv = {}, cape = {};
  for (const s of Object.keys(p.skills || {})) lv[s] = (p.skills[s] && p.skills[s].level) || 1;
  let capes = '';
  for (const s of Object.keys(st.skills)) {
    const v = st.skills[s];
    lv[s] = st.xpTable ? fastLevel(v.xp, st.xpTable, s) : v.level;
    cape[s] = capeTier(v.xp);
    capes += s + cape[s] + ',';
  }
  const all = [], shared = [], perList = {};
  const items = m.items || NO_AD;
  for (const k of Object.keys(st.own)) {
    if (!(st.own[k] >= 0.5) || k.startsWith('log:')) continue;
    all.push(k);
    const o = ownerOf(k, items);
    if (o === null) shared.push(k); else (perList[o] || (perList[o] = [])).push(k);
  }
  const per = {};
  for (const o in perList) per[o] = id(perList[o].sort().join(','));
  const luck = lv.luck || 1, alms = lv.alms || 1;
  let perk = '';
  R.ALMS_LUCK_PERK_XP_TIERS.forEach((t, i) => { if (luck >= t.level && alms >= t.level) perk += i + '.'; });
  return {
    lv, cape, capes: id(capes), all: id(all.sort().join(',')), shared: id(shared.sort().join(',')), per,
    log: st.logCount + '/' + st.logTotal, perk,
  };
}
// The interned-piece map of a cache, kept on the cache under a key no track key can take.
const IDS = '\0ids';
function idsOf(cache) { let ids = cache.get(IDS); if (!ids) cache.set(IDS, ids = new Map()); return ids; }

/**
 * skilling.xpBonus(toPlayer(st, p), skill), cached under what xpBonusRaw reads that the state can change: the
 * Alms×Luck perk tiers (its only use of the Luck and Alms levels), the skill's cape tier, pets and tools of the skill
 * and of allSkills, every other owned unlock, and the collector share.
 */
export function xpBonusAt(st, p, m, skill) {
  const cache = cacheFor(m, p, null);
  if (cache.size > MAX_ENTRIES) cache.clear();
  const { cape, shared, per, log, perk } = stateParts(st, p, m, idsOf(cache));
  const own = s => (per[s] === undefined ? '' : per[s]);
  const key = 'xpBonus|' + skill + '|' + perk + '|' + cape[skill] + '|' + own(skill) + '|' + own('allSkills') + '|' + shared + '|' + log;
  let v = cache.get(key);
  if (v === undefined) cache.set(key, v = m.skilling.xpBonus(toPlayer(st, p), skill));
  return v;
}

// The Fortress. ctx.fortressCal is what app/raidRates.js fortressCal(m, p, knowledge) returns (lobby steps and bag,
// recorded rare odds, XP bonus; `measured` once the lobby has been seen); the worker passes it in, so core/sim needs
// nothing from app/. ctx.measured.fortify.xpPerHour is a test-only override (synthetic models with no Fortress run to
// make): when given it is the track's XP rate, with no run behind it, so the Fortress log stays unpriced.
export const FORTIFY_MISSING = 'fortify: open the Fortress lobby once';
const fortifyOverride = ctx => { const fm = ctx.measured && ctx.measured.fortify; return fm && fm.xpPerHour > 0 ? fm.xpPerHour : 0; };
/** Whether the fortify track comes from the Fortress run model (and the Fortress log is priced entry by entry). */
export const fortressModelled = (m, ctx) => !fortifyOverride(ctx || {}) && !!(ctx && ctx.fortressCal && ctx.fortressCal.measured && m.fortress);
// The ten role skills (fortress.js ROLES: a gather and a process skill per role); clones use your levels.
const ROLE_SKILLS = [...new Set(Object.values(FORTRESS.ROLES).flatMap(([g, pr]) => [g, pr]))];
/**
 * The fortify track: the best party's run for player pp (fortress.bestParty(pp, cal, 'waves'), which is
 * fortress.best(pp, cal).xp) with the cal's XP bonus being pp's own Fortify XP bonus (fortressCal reads
 * skilling.xpBonus(p, 'fortify') for the player it is given). Only Fortify XP is paid; raids roll no lucky tasks and
 * pay no gold. src keeps the run for drops.js. xpBonus is skilling.xpBonus(pp, 'fortify').
 */
function fortifyTrack(m, pp, ctx, xpBonus) {
  const over = fortifyOverride(ctx);
  if (over) return known({ fortify: over });
  if (!fortressModelled(m, ctx)) return unknown(FORTIFY_MISSING);
  const cal = ctx.fortressCal;
  const r = m.fortress.bestParty(pp, { ...cal, xpBonus }, 'waves');
  if (!r || !(r.seconds > 0) || !(r.xpPerHour > 0)) return unknown('fortify: the Fortress model found no run');
  return known({ fortify: r.xpPerHour }, 0, 0, {
    kind: 'fortress', runsPerHour: 3600 / r.seconds, seconds: r.seconds, waves: r.waves, clears: r.clears.slice(),
    deposits: r.deposits, rareShare: r.rareShare, banners: r.banners, ledgers: r.ledgers, role: r.role, clones: r.clones,
    rare: cal.rare || null,
  });
}
// The cal's identity in cache keys (ctx is fixed for a run, but a lever phase makes a new ctx with the same cal).
const calIds = new WeakMap();
const calId = cal => { let i = calIds.get(cal); if (i === undefined) calIds.set(cal, i = calIds.n = (calIds.n || 0) + 1); return i; };

/**
 * Rates for every track at state `st`. `p` is the base player (gear, bank, loadouts); `st` supplies levels and
 * ownership. ctx = { ad, levers: { luck }, fortressCal?, measured: { goldPerAction: {'skill:tier': n}, fortify?: { xpPerHour } } }
 * (measured.fortify: test-only override, see fortifyTrack).
 * Gold skills with no measured gold per action add a note to ctx.unknownGold. Tracks are shared between calls:
 * treat them as read-only. opts.nocache (tests) works every track out afresh and leaves the cache alone.
 */
export function trackRates(st, p, m, ctx = {}, opts) {
  let pp = null;
  const player = () => pp || (pp = toPlayer(st, p));
  const tracks = {}, notes = [];
  if (opts && opts.nocache) {
    for (const s of Object.keys(st.skills)) if (!NOT_SKILLING.has(s)) tracks['skill:' + s] = skillTrack(m, player(), s, ctx, notes);
    const fightOf = freshFights(m);
    Object.assign(tracks, combatTracks(m, player(), ctx, combatFights(m, player(), fightOf)), delveTracks(m, player(), raidModelWith(m, fightOf)));
    tracks.fortify = fortressModelled(m, ctx) ? fortifyTrack(m, player(), ctx, m.skilling.xpBonus(player(), 'fortify')) : fortifyTrack(m, null, ctx, 0);
  } else {
    const cache = cacheFor(m, p, ctx.ad);
    if (cache.size > MAX_ENTRIES) cache.clear();
    const get = (key, make) => { let v = cache.get(key); if (v === undefined) cache.set(key, v = make()); return v; };
    const { lv, cape, capes, all, shared, per, log, perk } = stateParts(st, p, m, idsOf(cache));
    const own = s => (per[s] === undefined ? '' : per[s]);
    const cp = ctxPart(ctx);
    const baseCommon = [lv.vigor, perk, log, own('allSkills'), shared].join('|');
    const luckCommon = [lv.luck, cape.luck, own('luck'), cp.luck].join('|');
    for (const s of Object.keys(st.skills)) {
      if (NOT_SKILLING.has(s)) continue;
      const baseKey = 'base:' + s + '|' + lv[s] + '|' + cape[s] + '|' + own(s) + '|' + baseCommon;
      const hit = get('skill|' + luckCommon + '|' + (GOLD_SKILLS.has(s) ? cp.gold : '') + '|' + baseKey, () => {
        const n = [];
        return { track: skillTrack(m, player(), s, ctx, n, get(baseKey, () => skillBase(m, player(), s, ctx))), notes: n };
      });
      tracks['skill:' + s] = hit.track;
      for (const x of hit.notes) notes.push(x);
    }
    const kf = m.combat && m.combat.getKillFactor ? m.combat.getKillFactor() : 1;
    const fightKey = FIGHT_LEVELS.map(s => lv[s]).join(',') + '|' + perk + '|' + capes + '|' + all + '|' + log + '|' + kf;
    const slay = lv.slay || 1;
    let gate = 0;
    for (const e of m.encounters || []) if (slayOk(e, slay)) gate++;
    const fightsKey = 'fights|' + gate + '|' + fightKey;
    // one best fight per monster and fight key, shared by the combat and delve tracks
    const fightOf = (pl, id) => get('fight|' + id + '|' + fightKey, () => m.combat.bestFight(pl, id, () => 1));
    Object.assign(tracks, get('combat|' + lv.luck + '|' + fightsKey, () => combatTracks(m, player(), ctx, get(fightsKey, () => combatFights(m, player(), fightOf)))));
    Object.assign(tracks, get('delve|' + slay + '|' + lv.delve + '|' + fightKey, () => delveTracks(m, player(), raidModelWith(m, fightOf))));
    if (fortressModelled(m, ctx)) {
      const roles = ROLE_SKILLS.map(s => lv[s] + '.' + cape[s] + '.' + own(s)).join(',');
      const fortKey = 'fortify|' + calId(ctx.fortressCal) + '|' + roles + '|' + cape.fortify + '.' + own('fortify') + '|' + baseCommon;
      tracks.fortify = get(fortKey, () => fortifyTrack(m, player(), ctx, m.skilling.xpBonus(player(), 'fortify')));
    } else tracks.fortify = fortifyTrack(m, null, ctx, 0);
  }
  // Quests pay fixed XP and items, but how long a quest takes isn't in the game data.
  tracks.quests = unknown('unmodelled: quests track');
  if (notes.length) {
    const u = ctx.unknownGold || (ctx.unknownGold = []);
    for (const n of notes) if (!u.includes(n)) u.push(n);
  }
  return tracks;
}
