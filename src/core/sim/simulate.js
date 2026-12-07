// Event-driven whole-game simulation. From the live account it steps from event to event; between events every rate
// is constant, so progress is closed form: XP grows linearly, and each chance item's Λ (expected drops) grows
// linearly, its ownership being P = 1 − e^{−Λ}.
//
// Each step: rates for every track (rates.js, only when something changed), the time split that minimises the latest
// finish (allocate.js, warm-started), drop rates under that split (drops.js), then advance to the earliest event:
//  - a skill reaching its next level, a cape threshold (50M; trimmed 100M, or 400M for the five 120 skills) or its goal;
//  - an item's ownership reaching 0.5 (Λ = ln 2);
//  - a daily reset (every 24 h) while a daily item is owned;
//  - a lever phase or a detour coming due (policy).
// A new log entry (pet, tool, rare, cape, Alms Path reward) adds 1 to the collector count and 10 × Luck level Luck XP
// (rules.collectionLuckXp). The run ends when every goal is met.
//
// Goals: ctx.goals ({skill: targetXp}) when given (only those skills), else m.valuation.targetXp(s) for every skill.
// Luck is met through Luck XP (lucky tasks, log entries, the daily lucky stamp); Alms through gold, donated as it is
// earned (XP = gold × (1 + Alms XP bonus), as valuation.hoursToMax counts it).
//
// Daily items (ruling B): a lucky stamp makes one extra lucky task a day on the best luck track (most Luck XP per
// hour), adding that task's Luck XP; bounty seal and master's writ are not modelled ('unmodelled: …').
//
// Policy = { detours: [{ id, kind: 'quest'|'farm', target, at }], levers: [{ at, levers }] }.
//  - farm: from `at`, all time goes to the track that drops `target` (an own key) fastest, until it is owned.
//  - quest: quest durations are not in the game data, so a quest detour makes the finish unknown.
//  - levers: from `at`, ctx.levers merged with these.
//
// Result: { finishHours: number|null, timeline: [{t, kind, detail}], unknown: string[], blocking: string[], steps }.
// `unknown` lists everything the model can't price; entries starting 'unmodelled:' are informational. `blocking` is
// the subset that leaves a goal (or a policy step) without a time, in which case finishHours is null.

import { initState, toPlayer } from './state.js';
import { trackRates } from './rates.js';
import { allocate } from './allocate.js';
import { dropRates, xpChanceKeys } from './drops.js';
import { collectionLuckXp } from '../rules.js';
import { COMBAT_SKILLS } from '../combat.js';

const EXT = new Set(['slay', 'delve', 'fortify', 'luck', 'alms']);
const SKILL_CAPE_XP = 50e6, TRIM_XP = 100e6, TRIM_EXT_XP = 400e6;
const ALL_SKILLS = 30; // docs/mechanics.md: the game has 30 skills; the max capes need every one
const LN2 = Math.LN2;
const EPS = 1e-9;
const FIGHT_SKILLS = new Set([...COMBAT_SKILLS, 'slay']);
const NO_ITEMS = Object.freeze({}); // detail of a daily reset with no daily item owned (shared: there can be thousands)

const capCount = s => (EXT.has(s) ? 120 : 99);
const trainsSkill = (id, s) => id === 'skill:' + s || (id === 'fortify' && s === 'fortify')
  || (id.startsWith('combat:') && FIGHT_SKILLS.has(s)) || (id.startsWith('delve:') && s === 'delve');

export function simulate(m, p, policy = {}, ctx = {}, opts = {}) {
  const maxSteps = opts.maxSteps || 20000;
  const st = initState(p, m);
  const tbl = (st.xpTable && st.xpTable.xpForLevel) || {};
  const goals = {};
  if (ctx.goals) Object.assign(goals, ctx.goals);
  else for (const s of Object.keys(st.skills)) goals[s] = m.valuation.targetXp(s);
  for (const s in goals) if (!st.skills[s]) st.skills[s] = { xp: 0, level: 1 };
  const skills = Object.keys(st.skills);
  const hasLuck = !!st.skills.luck;

  const timeline = [], unknown = [], blocking = [];
  const info = u => { if (!unknown.includes(u)) unknown.push(u); };
  const block = u => { info(u); if (!blocking.includes(u)) blocking.push(u); };
  const push = (kind, detail) => timeline.push({ t: st.t, kind, detail });

  // Λ of everything not owned for certain
  const lam = {};
  for (const [k, v] of Object.entries(st.own)) if (v < 1) lam[k] = -Math.log(1 - v);
  const xpKeys = xpChanceKeys(m, skills);
  const got = new Set(Object.keys(st.own).filter(k => st.own[k] >= 0.5)); // ownership events already taken

  // capes and max capes already held (from the account, or XP already past the threshold)
  const capes = {};
  for (const s of skills) {
    const c = (p.capes && p.capes[s]) || {}, x = st.skills[s].xp;
    capes[s] = { skill: !!c.skillCape || x >= SKILL_CAPE_XP, trim: !!c.trimmedCape || x >= (EXT.has(s) ? TRIM_EXT_XP : TRIM_XP) };
  }
  const maxCape = { skill: !!(p.capes && p.capes.maxCape), trim: !!(p.capes && p.capes.trimmedMaxCape) };
  const almsClaimed = new Set(Object.keys((p.collections && p.collections.alms_rewards) || {}).filter(k => p.collections.alms_rewards[k]));
  const goalDone = new Set();

  // lever phases: one rates ctx per phase, so rates.js memoises by identity
  const baseLevers = ctx.levers || {};
  const mkCtx = levers => ({ ad: ctx.ad, levers, measured: ctx.measured });
  const phases = (policy.levers || []).slice().sort((a, b) => a.at - b.at).map(ph => ({ at: ph.at, levers: ph.levers, ctx: mkCtx({ ...baseLevers, ...ph.levers }) }));
  let rctx = mkCtx({ ...baseLevers });
  let phaseIdx = 0;
  const detours = (policy.detours || []).slice().sort((a, b) => a.at - b.at);
  let detourIdx = 0, farm = null;

  const ownedPrefix = pre => Object.keys(st.own).some(k => k.startsWith(pre) && st.own[k] >= 0.5);
  const dailyItems = () => ({ stamp: ownedPrefix('luckyStamps:'), seal: ownedPrefix('bountySeals:'), writ: ownedPrefix('mastersWrits:') });

  // --- XP and log entries ---
  function gainLump(s, x) {
    if (!(x > 0) || !st.skills[s]) return;
    st.skills[s].xp += x;
    for (const e of xpKeys.bySkill[s] || []) if (!(st.own[e.key] >= 0.5)) lam[e.key] = (lam[e.key] || 0) + x / e.div;
    for (const e of xpKeys.any) if (!(st.own[e.key] >= 0.5)) lam[e.key] = (lam[e.key] || 0) + x / e.div;
  }
  function logEntry(kind, key) {
    if (st.logTotal > 0 && st.logCount >= st.logTotal) return;
    st.logCount++;
    const luckXp = hasLuck ? collectionLuckXp(st.skills.luck.level) : 0;
    gainLump('luck', luckXp);
    push(kind, { key, logCount: st.logCount, luckXp });
    dirty = true;
  }
  // levels, capes, Alms Path rewards, max capes, goals; repeats while Luck XP from new entries moves things on
  function settle() {
    for (let again = true; again;) {
      again = false;
      for (const s of skills) {
        const v = st.skills[s], cap = capCount(s);
        while (v.level < cap && tbl[v.level + 1] != null && v.xp >= tbl[v.level + 1]) {
          v.level++;
          push('level', { skill: s, level: v.level });
          dirty = true;
          if (s === 'alms' && v.level % 5 === 0 && !almsClaimed.has('lv' + v.level)) { almsClaimed.add('lv' + v.level); logEntry('own', 'log:alms_rewards:lv' + v.level); again = true; }
        }
        const c = capes[s];
        if (!c.skill && v.xp >= SKILL_CAPE_XP) { c.skill = true; logEntry('cape', s + ':skillCape'); again = true; }
        if (!c.trim && v.xp >= (EXT.has(s) ? TRIM_EXT_XP : TRIM_XP)) { c.trim = true; logEntry('cape', s + ':trimmedCape'); again = true; }
      }
      if (skills.length >= ALL_SKILLS) {
        if (!maxCape.skill && skills.every(s => capes[s].skill)) { maxCape.skill = true; logEntry('cape', 'maxCape'); again = true; }
        if (!maxCape.trim && skills.every(s => capes[s].trim)) { maxCape.trim = true; logEntry('cape', 'trimmedMaxCape'); again = true; }
      }
      for (const key in lam) {
        if (got.has(key)) continue;
        if (lam[key] >= LN2 * (1 - EPS)) {
          got.add(key);
          lam[key] = Math.max(lam[key], LN2);
          st.own[key] = 1 - Math.exp(-lam[key]);
          logEntry('own', key);
          if (farm && farm.target === key) { push('detour', { id: farm.id, kind: 'farm', target: key, end: true }); farm = null; }
          again = true;
        }
      }
    }
    for (const s in goals) {
      if (goalDone.has(s) || !(st.skills[s].xp >= goals[s] * (1 - 1e-12))) continue;
      goalDone.add(s);
      push('goal', { skill: s });
    }
  }
  const allMet = () => Object.keys(goals).every(s => goalDone.has(s));

  // --- rates and split ---
  let dirty = true, tracks = null, shares = {}, basis, drops = [];
  let xpRate = {}, goldRate = 0, almsXpRate = 0, almsBonus = 0, items = null;
  const almsMemo = new WeakMap();
  const dropNotes = [];
  const infeasible = new Map(); // requirement -> reasons, as of the last split
  const allGoldNotes = () => [...new Set([rctx, ...phases.map(ph => ph.ctx)].flatMap(c => c.unknownGold || []))];

  function explain(name) {
    if (name === 'gold') { const u = allGoldNotes(); return u.length ? u : ['alms: no track earns gold']; }
    if (name === 'luck') return ['luck: no track gives Luck XP'];
    const out = [];
    for (const [id, t] of Object.entries(tracks)) if (!t.known && trainsSkill(id, name) && !out.includes(t.missing)) out.push(t.missing);
    if (!out.length) out.push(name === 'delve' ? 'delve: no safe dungeon open' : name + ': no track trains it');
    return out;
  }

  function plan() {
    tracks = trackRates(st, p, m, rctx);
    for (const t of Object.values(tracks)) if (!t.known && String(t.missing).startsWith('unmodelled:')) info(t.missing);
    if (goals.alms != null) {
      // tracks from one rates-cache entry share their objects, so the bonus is worked out once per rates state
      const k = tracks.quests;
      if (!almsMemo.has(k)) almsMemo.set(k, m.skilling.xpBonus(toPlayer(st, p), 'alms'));
      almsBonus = almsMemo.get(k);
    }
    items = dailyItems();
    infeasible.clear();
    if (farm) {
      // levels can move the best fight or activity: farm on whichever track drops the target now
      const id = farmTrack(tracks, farm.target);
      if (!id) { block('farm ' + farm.target + ': no known track drops it any more'); push('detour', { id: farm.id, kind: 'farm', target: farm.target, end: true }); farm = null; return plan(); }
      if (id !== farm.track) { farm.track = id; push('detour', { id: farm.id, kind: 'farm', target: farm.target, track: id }); }
      shares = { [farm.track]: 1 };
    }
    else {
      const need = { xp: {}, luck: 0, gold: 0 };
      for (const s in goals) {
        const left = goals[s] - st.skills[s].xp;
        if (s === 'luck') need.luck = left;
        else if (s === 'alms') need.gold = left / (1 + almsBonus) - st.gold;
        else need.xp[s] = left;
      }
      let a = allocate(tracks, need, basis);
      if (a.infeasible) {
        for (const name of a.infeasible) {
          infeasible.set(name, explain(name));
          if (name === 'luck') need.luck = 0; else if (name === 'gold') need.gold = 0; else delete need.xp[name];
        }
        a = allocate(tracks, need, basis);
      }
      if (a.error) { block('error: ' + a.error); return false; }
      if (a.infeasible) { for (const n of a.infeasible) infeasible.set(n, explain(n)); shares = {}; }
      else { shares = a.shares; if (a.basis) basis = a.basis; }
    }
    xpRate = {}; goldRate = 0;
    for (const id in shares) {
      const s = shares[id], t = tracks[id];
      if (!(s > 0) || !t || !t.known) continue;
      for (const k in t.xp) if (st.skills[k]) xpRate[k] = (xpRate[k] || 0) + s * t.xp[k];
      if (hasLuck && t.luckXp > 0) xpRate.luck = (xpRate.luck || 0) + s * t.luckXp;
      goldRate += s * (t.gold || 0);
    }
    almsXpRate = goals.alms != null && st.skills.alms ? goldRate * (1 + almsBonus) : 0;
    if (almsXpRate > 0) xpRate.alms = (xpRate.alms || 0) + almsXpRate;
    drops = dropRates(st, p, m, shares, tracks, { extraXp: almsXpRate > 0 ? { alms: almsXpRate } : {}, notes: dropNotes });
    for (const n of dropNotes) info(n);
    dirty = false;
    return true;
  }

  // --- policy and dailies ---
  // the known track that drops `target` fastest, or null
  function farmTrack(tr, target) {
    let best = null, bestRate = 0;
    for (const id of Object.keys(tr)) {
      if (!tr[id].known) continue;
      const hit = dropRates(st, p, m, { [id]: 1 }, tr).find(x => x.key === target);
      if (hit && hit.perHour > bestRate) { best = id; bestRate = hit.perHour; }
    }
    return best;
  }
  function applyDue() {
    while (phaseIdx < phases.length && phases[phaseIdx].at <= st.t + EPS) {
      rctx = phases[phaseIdx].ctx;
      push('levers', { levers: phases[phaseIdx].levers });
      phaseIdx++; dirty = true;
    }
    while (detourIdx < detours.length && detours[detourIdx].at <= st.t + EPS) {
      const d = detours[detourIdx++];
      dirty = true;
      if (d.kind === 'quest') { block('quest ' + d.target + ': quest time not in the game data'); push('detour', { id: d.id, kind: 'quest', target: d.target, skipped: true }); continue; }
      if (d.kind !== 'farm') { block('detour ' + d.id + ': unknown kind ' + d.kind); continue; }
      if (st.own[d.target] >= 0.5) { push('detour', { id: d.id, kind: 'farm', target: d.target, skipped: true }); continue; }
      const best = farmTrack(trackRates(st, p, m, rctx), d.target);
      if (!best) { block('farm ' + d.target + ': no known track drops it'); push('detour', { id: d.id, kind: 'farm', target: d.target, skipped: true }); continue; }
      farm = { id: d.id, target: d.target, track: best };
      push('detour', { id: d.id, kind: 'farm', target: d.target, track: best });
    }
  }
  let nextDay = 24;
  function daily() {
    const it = dailyItems(), detail = {};
    if (it.stamp && hasLuck) {
      const tr = tracks || trackRates(st, p, m, rctx);
      let best = null;
      for (const [id, t] of Object.entries(tr)) if (t.known && t.luckXp > 0 && (!best || t.luckXp > tr[best].luckXp)) best = id;
      const x = best && tr[best].src ? tr[best].src.taskLuckXp : null;
      if (best && x > 0) { gainLump('luck', x); detail.luckyStamp = { track: best, luckXp: x }; dirty = true; }
      else if (best) info('unmodelled: lucky stamp on ' + best + ' (no default task size)');
    }
    if (it.seal) info('unmodelled: bounty seal');
    if (it.writ) info("unmodelled: master's writ");
    st.daily = { luckyStamp: it.stamp, bountySeal: it.seal, mastersWrit: it.writ };
    push('daily', detail);
  }

  // --- start: donate the gold you hold when Alms is a goal ---
  if (goals.alms != null && st.gold > 0 && st.skills.alms) {
    const b = m.skilling.xpBonus(toPlayer(st, p), 'alms');
    push('donate', { gold: st.gold, xp: st.gold * (1 + b) });
    gainLump('alms', st.gold * (1 + b));
    st.gold = 0;
  }
  {
    const it = dailyItems();
    if (it.seal) info('unmodelled: bounty seal');
    if (it.writ) info("unmodelled: master's writ");
  }
  settle();

  let steps = 0, finishHours = null;
  for (;;) {
    applyDue();
    if (allMet()) { finishHours = st.t; break; }
    if (dirty && !plan()) break;
    if (steps >= maxSteps) { block('error: step limit (' + maxSteps + ') reached at ' + st.t.toFixed(1) + ' h'); break; }

    // earliest event
    let dt = Infinity, hit = null;
    const consider = (d, h) => { if (d < dt) { dt = Math.max(0, d); hit = h; } };
    for (const s of skills) {
      const r = xpRate[s];
      if (!(r > 0)) continue;
      const v = st.skills[s];
      let T = Infinity;
      if (v.level < capCount(s) && tbl[v.level + 1] != null) T = tbl[v.level + 1];
      if (!capes[s].skill) T = Math.min(T, SKILL_CAPE_XP);
      if (!capes[s].trim) T = Math.min(T, EXT.has(s) ? TRIM_EXT_XP : TRIM_XP);
      if (goals[s] != null && !goalDone.has(s)) T = Math.min(T, goals[s]);
      if (T > v.xp) consider((T - v.xp) / r, { s, T });
    }
    for (const d of drops) if (d.perHour > 0 && !(st.own[d.key] >= 0.5)) consider((LN2 - (lam[d.key] || 0)) / d.perHour, { key: d.key });
    const dailyEvent = items.stamp || items.seal || items.writ;
    if (dailyEvent) consider(nextDay - st.t, { day: true });
    if (phaseIdx < phases.length) consider(phases[phaseIdx].at - st.t, { policy: true });
    if (detourIdx < detours.length) consider(detours[detourIdx].at - st.t, { policy: true });
    if (dt === Infinity) {
      for (const [name, reasons] of infeasible) if (!goalDone.has(name === 'gold' ? 'alms' : name)) reasons.forEach(block);
      if (!blocking.length) block('stuck: no track makes progress on ' + Object.keys(goals).filter(s => !goalDone.has(s)).join(', '));
      break;
    }

    // advance (closed form)
    const t1 = st.t + dt;
    if (!dailyEvent) while (nextDay <= t1 + EPS) { timeline.push({ t: nextDay, kind: 'daily', detail: NO_ITEMS }); nextDay += 24; }
    st.t = t1;
    for (const s of skills) if (xpRate[s] > 0) st.skills[s].xp += xpRate[s] * dt;
    if (hit.s) st.skills[hit.s].xp = Math.max(st.skills[hit.s].xp, hit.T);
    if (goals.alms == null) st.gold += goldRate * dt;
    for (const d of drops) {
      if (st.own[d.key] >= 0.5) continue;
      lam[d.key] = (lam[d.key] || 0) + d.perHour * dt;
      if (hit.key === d.key) lam[d.key] = Math.max(lam[d.key], LN2);
      st.own[d.key] = 1 - Math.exp(-lam[d.key]);
    }
    // skill-XP lumps aside, pets and tools from this stretch's XP are already in the drop rates
    steps++;
    if (dailyEvent && nextDay <= st.t + EPS) { st.t = nextDay; daily(); st.t = t1; nextDay += 24; }
    settle();
  }

  // goals still open for a reason the model can't price
  if (finishHours === null) for (const [name, reasons] of infeasible) if (!goalDone.has(name === 'gold' ? 'alms' : name)) reasons.forEach(block);
  if (blocking.length) finishHours = null;
  if (finishHours !== null) push('finish', {});
  return { finishHours, timeline, unknown, blocking, steps };
}
