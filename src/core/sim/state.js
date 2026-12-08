// Simulation state: the player's account as a plain object the simulator advances, and the way back to a Player.
// `own` holds the probability (0..1) that each thing is owned; the player view uses everything at >= 0.5.

import { BUCKETS } from '../endState.js';

const EXT = ['slay', 'delve', 'fortify', 'luck', 'alms'];
const SKILL_CAPE_XP = 50e6, TRIM_XP = 100e6, TRIM_EXT_XP = 400e6;
const MAX_LEVEL = 120;

/** Level for an XP total (xpTable is the `{ xpForLevel }` object), capped at 120. */
export function levelFor(xp, xpTable) {
  const t = (xpTable && xpTable.xpForLevel) || {};
  let lvl = 1;
  for (let l = 2; l <= MAX_LEVEL; l++) {
    if (t[l] !== undefined && xp >= t[l]) lvl = l; else break;
  }
  return lvl;
}

// Only the five extended skills go past 99; the others stop there.
const levelCap = s => (EXT.includes(s) ? MAX_LEVEL : 99);
const skillLevel = (s, xp, xpTable) => Math.min(levelFor(xp, xpTable), levelCap(s));

// A monster's rare is owned under its log key, 'log:<monster>:<item>' (drops.js), and the item can be an unlock too:
// the enchanted tools, the Spirit Conduits, the Ancient and Chaos shards. The game gives both at once (the export of
// an account that has one lists it under collections and under unlocks), so the log key carries the unlock:
// unlockKeyOf is its '<bucket>:<item>' key, or null for a key that is no log key or whose item is no unlock.
const unlockMemo = new WeakMap();
export function unlockKeyOf(key, items) {
  if (!items || key.charCodeAt(0) !== 108 || !key.startsWith('log:')) return null;
  let mp = unlockMemo.get(items); if (!mp) unlockMemo.set(items, mp = new Map());
  let u = mp.get(key);
  if (u !== undefined) return u;
  const id = key.slice(key.indexOf(':', 4) + 1), it = items[id], b = it && it.unlockType && BUCKETS[it.unlockType];
  mp.set(key, u = b ? b + ':' + id : null);
  return u;
}

export function initState(p, m) {
  const xpTable = (m && m.xpTable) || null;
  const skills = {};
  for (const [s, v] of Object.entries(p.skills || {})) {
    const xp = v.xp || 0;
    skills[s] = { xp, level: xpTable ? skillLevel(s, xp, xpTable) : v.level || 1 };
  }
  const own = {};
  for (const [bucket, ids] of Object.entries(p.unlocks || {})) {
    for (const [id, v] of Object.entries(ids || {})) if (v) own[bucket + ':' + id] = 1;
  }
  for (const [s, v] of Object.entries(p.pets || {})) {
    if (v && v.normal >= 1) own['pet:' + s] = 1;
    if (v && v.shiny >= 1) own['shiny:' + s] = 1;
  }
  for (const [source, ids] of Object.entries(p.collections || {})) {
    for (const [id, v] of Object.entries(ids || {})) if (v) own['log:' + source + ':' + id] = 1;
  }
  return {
    t: 0,
    skills,
    own,
    gold: p.gold || 0,
    logCount: p.collectionsCount || 0,
    logTotal: p.collectionsTotal || 0,
    daily: { luckyStamp: false, bountySeal: false, mastersWrit: false },
    stock: {}, // raws and products by pool (Task 7i): simulate.js fills it from the bank (rates.materialStock)
    done: new Set(),
    xpTable, // lets toPlayer recompute levels from XP
    items: (m && m.items) || null, // lets toPlayer turn an owned log key into its unlock (unlockKeyOf)
  };
}

/**
 * A copy of `p` with the state's skills, gold and everything owned at >= 0.5 written back.
 * `shareOwned` (rates.js, Task S1): when the state counts its ownership changes (st.ownRev, simulate.js), the pets,
 * unlocks and collections are built once per count and the same objects are given to every player made at it; they
 * are read-only. (The count moves in simulate's settle, so this is only for callers that run between settles, as
 * the rates do.)
 */
// The total level of toPlayer(st, p): the export's skills, with the state's skills' levels from their XP (task sizes,
// rates.gameTaskSize, read it; computed without building the player)
export function totalLevel(st, p) {
  let t = 0;
  for (const s in p.skills || {}) if (!(s in st.skills)) t += p.skills[s].level || 0;
  for (const s in st.skills) { const v = st.skills[s]; t += (st.xpTable ? skillLevel(s, v.xp, st.xpTable) : v.level) || 0; }
  return t;
}
const ownedMemo = new WeakMap();
export function toPlayer(st, p, shareOwned) {
  const skills = {}, capes = {};
  for (const [s, v] of Object.entries(p.skills || {})) skills[s] = { ...v };
  for (const [s, v] of Object.entries(p.capes || {})) capes[s] = v && typeof v === 'object' ? { ...v } : v;

  for (const [s, v] of Object.entries(st.skills)) {
    skills[s] = { ...(skills[s] || {}), xp: v.xp, level: st.xpTable ? skillLevel(s, v.xp, st.xpTable) : v.level };
    const trim = EXT.includes(s) ? TRIM_EXT_XP : TRIM_XP;
    const old = capes[s] || {};
    const skillCape = !!old.skillCape || v.xp >= SKILL_CAPE_XP;
    const trimmedCape = !!old.trimmedCape || v.xp >= trim;
    if (skillCape || trimmedCape || capes[s]) capes[s] = { ...old, skillCape, trimmedCape };
  }

  let o = null;
  if (shareOwned && st.ownRev !== undefined) {
    const e = ownedMemo.get(st);
    if (e && e.rev === st.ownRev && e.p === p) o = e.o;
    else ownedMemo.set(st, { rev: st.ownRev, p, o: o = ownedOf(st, p) });
  } else o = ownedOf(st, p);
  // max Spirit = the Spirit level (export: maxSpirit 12 at Spirit 12; a monster's maxSpirit is its spirit stat,
  // game.js _applyMobPayload). The server sends it; SPIRIT_MAX_NOTE.
  const maxSpirit = skills.spirit && skills.spirit.level > 0 ? skills.spirit.level : p.maxSpirit;
  return { ...p, skills, capes, maxSpirit, pets: o.pets, unlocks: o.unlocks, collections: o.collections, gold: st.gold, collectionsCount: st.logCount, collectionsTotal: st.logTotal };
}
function ownedOf(st, p) {
  const pets = {}, unlocks = {}, collections = {};
  for (const [s, v] of Object.entries(p.pets || {})) pets[s] = { ...v };
  for (const [b, v] of Object.entries(p.unlocks || {})) unlocks[b] = { ...v };
  for (const [src, v] of Object.entries(p.collections || {})) collections[src] = { ...v };

  for (const [key, prob] of Object.entries(st.own)) {
    if (!(prob >= 0.5)) continue;
    const i = key.indexOf(':');
    const kind = key.slice(0, i), rest = key.slice(i + 1);
    if (kind === 'pet' || kind === 'shiny') {
      pets[rest] = { ...(pets[rest] || {}), [kind === 'pet' ? 'normal' : 'shiny']: 1 };
    } else if (kind === 'log') {
      const j = rest.indexOf(':');
      (collections[rest.slice(0, j)] = collections[rest.slice(0, j)] || {})[rest.slice(j + 1)] = true;
      const u = unlockKeyOf(key, st.items);
      if (u) { const b = u.slice(0, u.indexOf(':')); (unlocks[b] = unlocks[b] || {})[rest.slice(j + 1)] = true; }
    } else {
      (unlocks[kind] = unlocks[kind] || {})[rest] = true;
    }
  }
  for (const v of Object.values(pets)) { if (v.normal === undefined) v.normal = 0; if (v.shiny === undefined) v.shiny = 0; }

  return { pets, unlocks, collections };
}
