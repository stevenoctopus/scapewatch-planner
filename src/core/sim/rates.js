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
// Drops are left to the drop model (Task 4 `dropRates`), so `drops` is empty here.

import { toPlayer } from './state.js';
import { luckChanceFor } from '../rules.js';
import { STYLE_MAP, COMBAT_SKILLS } from '../combat.js';
import { createRaidModel } from '../raids.js';

// Skills trained by something other than a skilling task: combat (fights), Slay (slay tasks), Luck (lucky tasks and
// log entries), Alms (gold donated), Delve (dungeons), Fortify (the Fortress).
const NOT_SKILLING = new Set([...COMBAT_SKILLS, 'slay', 'luck', 'alms', 'delve', 'fortify']);
// Skills whose actions pay gold (Plunder, and Bard on some rolls). Their gold per hour needs a measurement.
const GOLD_SKILLS = new Set(['plunder', 'bard']);
const FAMILY = { strike: 'melee', sight: 'range', focus: 'magic' };
const FAMILIES = ['melee', 'range', 'magic'];

const lucky = c => ({ main: (1 + c) / (1 - c / 2), luck: c / (1 - c / 2) });
const unknown = missing => ({ known: false, missing });
const known = (xp, luckXp = 0, gold = 0) => ({ known: true, hours: 1, xp, luckXp, gold, drops: [] });

/** The best activity at the player's level, scored like valuation.rateAt (XP per hour). */
function bestActivity(m, pp, skill, sd) {
  const L = (pp.skills[skill] && pp.skills[skill].level) || 1;
  const bonus = m.skilling.xpBonus(pp, skill);
  let best = null;
  for (const a of sd.activities || []) {
    if ((a.level || 1) > L) continue;
    const dur = m.skilling.durationFor(pp, skill, a.level || 1);
    const xph = m.skilling.successChance(pp, skill, a.level || 1) * a.successXP * (1 + bonus) * 3600 / dur;
    if (!best || xph > best.xph) best = { a, dur, xph };
  }
  return best;
}

function skillTrack(m, pp, skill, ctx, notes) {
  const sd = ctx.ad && ctx.ad[skill];
  if (!sd) return unknown(skill + ': no activity data');
  const L = (pp.skills[skill] && pp.skills[skill].level) || 1;
  const base = m.valuation.rateAt(pp, skill, L, ctx.ad);
  const best = bestActivity(m, pp, skill, sd);
  if (!(base > 0) || !best) return unknown(skill + ': no activity unlocked at level ' + L);
  const k = lucky(luckChanceFor(pp, (ctx.levers && ctx.levers.luck) || 0, false, skill, m.items));
  let gold = 0;
  if (GOLD_SKILLS.has(skill)) {
    const key = skill + ':' + (best.a.tier || 0);
    const gpa = ctx.measured && ctx.measured.goldPerAction && ctx.measured.goldPerAction[key];
    if (gpa > 0) gold = gpa * 3600 / best.dur * k.main;
    else notes.push(key + ': record gold per action');
  }
  return known({ [skill]: base * k.main }, base * k.luck, gold);
}

/** Best safe fight per style family over the monsters your Slay level allows (score = total XP per hour). */
function combatTracks(m, pp, ctx) {
  const slay = (pp.skills.slay && pp.skills.slay.level) || 1;
  const best = {};
  for (const e of m.encounters || []) {
    if (e.isSlay === false || (e.slayRequired || 1) > slay) continue;
    // a weight function makes bestFight skip its 5-second cache, which would hand back fights for an earlier state
    const f = m.combat.bestFight(pp, e.taskId, () => 1);
    if (!f || !(f.killsPerHour > 0)) continue;
    const fam = FAMILY[(STYLE_MAP[f.style] || {}).acc];
    if (fam && (!best[fam] || f.score > best[fam].score)) best[fam] = f;
  }
  const c = luckChanceFor(pp, 0, true);
  const out = {};
  for (const fam of FAMILIES) {
    const f = best[fam];
    if (!f) { out['combat:' + fam] = unknown('combat:' + fam + ': no safe fight at your Slay level and gear'); continue; }
    const sm = STYLE_MAP[f.style];
    const focus = f.xpToggle === 'accuracy' ? sm.acc : sm.str;
    const xp = {};
    for (const [s, x] of Object.entries(f.xpPerKill)) xp[s] = x * f.killsPerHour * (s === 'slay' || s === focus ? 1 + c : 1);
    const luckXp = c * ((f.xpPerKill.slay || 0) + (f.xpPerKill[focus] || 0)) * f.killsPerHour;
    out['combat:' + fam] = known(xp, luckXp, 0);
  }
  return out;
}

/** Delve XP per hour of every safe, available dungeon run (raids.js rules: you + 4 clones). */
function delveTracks(m, pp, raidModel) {
  const out = {};
  if (!raidModel) return out;
  for (const r of raidModel.runs(pp)) {
    if (!r.available || !r.safe || !(r.seconds > 0)) continue;
    out['delve:' + r.id] = known({ delve: r.delveXp * 3600 / r.seconds });
  }
  return out;
}

// The raid model's fights go through combat.bestFight's 5-second cache, which keys on the player only every 5 s; in
// a simulation that runs thousands of states a second it would return fights for an older state. This copy of the
// raid model (same data, same rules) asks for fresh fights, memoised for one player object at a time.
const raidModels = new WeakMap();
function freshRaidModel(m) {
  if (!m.raids || !m.combat || !(m.raids.list && m.raids.list.length)) return null;
  if (raidModels.has(m)) return raidModels.get(m);
  let memoP = null, memo = new Map();
  const combat = Object.create(m.combat);
  combat.bestFight = (p, id) => {
    if (p !== memoP) { memoP = p; memo = new Map(); }
    if (!memo.has(id)) memo.set(id, m.combat.bestFight(p, id, () => 1));
    return memo.get(id);
  };
  const rm = createRaidModel({ raids: { raids: m.raids.list }, combat, mobTypes: m.mobTypes || {} });
  raidModels.set(m, rm);
  return rm;
}

// Cache: the same rates repeat across thousands of steps. Rates depend on skill levels, capes (from XP), what is
// owned (log entries only through the collector share, i.e. logCount), the base player, the activity data, the
// levers and the measurements.
const caches = new WeakMap();
const NO_AD = {};
const capeTier = (s, xp) => (xp >= 400e6 ? 3 : xp >= 100e6 ? 2 : xp >= 50e6 ? 1 : 0);
function stateKey(st, ctx) {
  const lv = Object.keys(st.skills).sort().map(s => s + ':' + st.skills[s].level + ':' + capeTier(s, st.skills[s].xp)).join(',');
  const own = Object.keys(st.own).filter(k => !k.startsWith('log:') && st.own[k] >= 0.5).sort().join(',');
  return lv + '|' + own + '|' + st.logCount + '/' + st.logTotal + '|' + JSON.stringify([ctx.levers || null, ctx.measured || null]);
}
function cacheFor(m, p, ad) {
  let byP = caches.get(m); if (!byP) caches.set(m, byP = new WeakMap());
  let byAd = byP.get(p); if (!byAd) byP.set(p, byAd = new WeakMap());
  let c = byAd.get(ad || NO_AD); if (!c) byAd.set(ad || NO_AD, c = new Map());
  return c;
}

/**
 * Rates for every track at state `st`. `p` is the base player (gear, bank, loadouts); `st` supplies levels and
 * ownership. ctx = { ad, levers: { luck }, measured: { goldPerAction: {'skill:tier': n}, fortify?: { xpPerHour } } }.
 * Gold skills with no measured gold per action add a note to ctx.unknownGold. Tracks are shared between calls:
 * treat them as read-only.
 */
export function trackRates(st, p, m, ctx = {}) {
  const cache = cacheFor(m, p, ctx.ad);
  const key = stateKey(st, ctx);
  let hit = cache.get(key);
  if (!hit) {
    const pp = toPlayer(st, p);
    const notes = [];
    const tracks = {};
    for (const s of Object.keys(st.skills)) if (!NOT_SKILLING.has(s)) tracks['skill:' + s] = skillTrack(m, pp, s, ctx, notes);
    Object.assign(tracks, combatTracks(m, pp, ctx), delveTracks(m, pp, freshRaidModel(m)));
    const fm = ctx.measured && ctx.measured.fortify;
    tracks.fortify = fm && fm.xpPerHour > 0 ? known({ fortify: fm.xpPerHour }) : unknown('fortify: record one Fortress run');
    // Quests pay fixed XP and items, but how long a quest takes isn't in the game data.
    tracks.quests = unknown('unmodelled: quests track');
    if (cache.size > 5000) cache.clear();
    cache.set(key, hit = { tracks, notes });
  }
  if (hit.notes.length) {
    const u = ctx.unknownGold || (ctx.unknownGold = []);
    for (const n of hit.notes) if (!u.includes(n)) u.push(n);
  }
  return { ...hit.tracks };
}
