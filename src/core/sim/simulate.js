// Event-driven whole-game simulation. From the live account it steps from event to event; between events every rate
// is constant, so progress is closed form: XP grows linearly, and each chance item's Λ (expected drops) grows
// linearly, its ownership being P = 1 − e^{−Λ}.
//
// Each step: rates for every track (rates.js, only when something changed), the time split that minimises the latest
// finish (allocate.js, warm-started), drop rates under that split (drops.js), then advance to the earliest event:
//  - a skill reaching its next level, a cape threshold (50M; trimmed 100M, or 400M for the five 120 skills), its goal
//    or the 500M hard cap (past it the skill gains nothing: its XP rolls nothing and feeds no goal, but its lucky tasks
//    still pay Luck XP; a goal above 500M is a blocking error);
//  - an item's ownership reaching 0.5 (Λ = ln 2); for a missing-only group (D tools, a Fortress band: a hit gives an
//    item you lack, drops.js) its next item's, at Λ_group = poissonMedian(j) for the j-th item it gives; an entry that
//    is certain once its track has time (Fortress Banners and Ledgers the run reaches) is owned at once (dt = 0);
//  - a daily reset (every 24 h) while a daily item is owned;
//  - a Thank You claim (every 12 h, rules R.THANKS_REWARD_*) whose Alms XP takes Alms past one of the thresholds above;
//  - a lever phase or a detour coming due (policy).
// A new log entry (pet, tool, rare, cape, Alms Path reward) adds 1 to the collector count and 10 × Luck level Luck XP
// (rules.collectionLuckXp). The run ends when every goal is met (with the log required, every gated log entry too:
// below). Only training actions roll pets and lucky tools:
// XP lumps (log-entry Luck XP, the lucky stamp, donated gold, the Thank You reward) add XP but no chance ('unmodelled: …').
//
// Goals: ctx.goals ({skill: targetXp}) when given (only those skills), else m.valuation.targetXp(s) for every skill.
// Luck is met through Luck XP (lucky tasks, log entries, the daily lucky stamp); Alms through gold, donated as it is
// earned (XP = gold × (1 + Alms XP bonus), as valuation.hoursToMax counts it).
//
// The collection log (ruling J): with the default goals (or ctx.log true) every log entry is required, so each log
// section the model can't price (drops.js unpricedLogSections) is blocking and named in `excluded`. With the Fortress
// run model on (ctx.fortressCal measured; rates.js fortressModelled) the Fortress is priced entry by entry, and the
// entries the best run at the final state still can't reach are named (drops.js fortressUnreached) and block the same
// way; a deeper run later in the game prices them.
//
// Priced log entries gate the finish (ruling U): with the log required, every entry the drop model prices and the
// account lacks (drops.js pricedLogKeys: pets, shiny pets, lucky and D tools, monster and dungeon rares, Thief's
// Gauntlets, the Fortress entries when it is priced) must be owned (≥ 0.5) too. Before the skill goals are met they
// come on the way (and by policy farm detours). Once the goals are met the run doesn't idle: the auto-farm takes the
// missing entries one at a time, each as a farm detour (id 'auto:<key>', timeline detail auto: true) on its best
// track, the entry with the fewest expected hours to its 0.5 crossing first (autoPick: need ÷ the best track's rate at
// the current state; a missing-only group's j-th item needs Λ_group = poissonMedian(n + j)), picked again each time
// one crosses (levels gained while farming move the rates; XP, levels, capes, Luck XP, dailies and Thank You claims go
// on as usual). A policy detour running or coming due wins; the auto-farm picks again when it ends. Entries no known
// track drops when nothing else is left are named 'log <key>: no known track drops it' in `blocking` and `excluded`
// (a Fortress one by its requirement, fortressUnreached), so the finish is null and partialFinishHours is the time
// everything else priced (the skill goals and the other entries) was done. Raids are farm tracks like any other: a
// dungeon rare is farmed on its delve track, a Fortress rare on fortify (both exclusive, as every farm detour).
//
// Daily items (ruling B): a lucky stamp makes one extra lucky task a day on the best luck track (most Luck XP per
// hour), adding that task's Luck XP; bounty seal and master's writ are not modelled ('unmodelled: …').
//
// Thank You reward (client constants THANKS_REWARD_COOLDOWN_MS 720*60*1e3, THANKS_REWARD_ALMS_XP 1e3,
// THANKS_REWARD_GOLD 1e3, THANKS_REWARD_REROLL_CREDITS 10; the app claims it as soon as it is ready, app/rewards.js):
// claimed every 12 h of sim time, the first after ctx.thanksInHours (hours until the account's next claim is ready, 0 =
// now; default 12, i.e. just claimed; app/rewards.js knows it as thanksIn). It pays a flat 1,000 Alms XP (an XP lump, up
// to the 500M cap; the game grants a flat amount, no Alms XP bonus), and 1,000 gold, donated at once (gold × (1 + Alms
// XP bonus) Alms XP) when Alms is a goal, else kept. The 10 reroll credits are recorded on the timeline only: the
// simulation tracks no reroll credits (task rerolls aren't modelled).
// The claims between two events are applied in closed form when the later event is reached, as one timeline entry
// (kind 'thanks', at the last claim's time, detail { claims, from: first claim's time, almsXp, gold, rerollCredits,
// donatedXp? }). That is exact because a claim changes nothing the rates depend on unless its Alms XP takes Alms past a
// threshold (level, cape, goal, 500M cap); so the first claim time at which the stretch's Alms XP (its rate plus the
// claims so far) reaches the next Alms threshold is an event like any other (crossAt below), and the level moves at
// that claim. Nothing else re-plans on a claim: the donated XP lowers the Alms need, which the split sees at its next
// solve. When nothing else moves, the claims are an event only while Alms is the one open goal (with another goal
// stuck the finish is null). opts.thanksEachClaim (tests only) makes every claim its own event instead: the reference
// the closed form is checked against.
//
// Policy = { detours: [{ id, kind: 'quest'|'farm'|'train', target, level?, at }], levers: [{ at, levers }] }.
//  - farm: from `at`, all time goes to the track that drops `target` (an own key) fastest, until it is owned.
//  - train: from `at`, all time goes to the known track with the most XP per hour in skill `target` (Luck: Luck XP;
//    Alms: gold, which is donated as XP when Alms is a goal; ties by track id), re-chosen whenever the rates change,
//    until that skill reaches `level` (at most its level cap), meets its goal or hits the 500M cap. Then the split is
//    the LP's again. A skill not on the account, a level that isn't a whole number, no known track that trains it, or
//    Alms when Alms is not a goal (no gold is donated then, so Alms gains no XP) block, as a farm with no track does.
//  - one detour runs at a time: a detour coming due ends the one running (timeline: end, replaced), and a replaced
//    train or farm does not resume afterwards. So 'train X 99' means "until X reaches 99 or the next detour starts",
//    and 'farm T' "until T is owned or the next detour starts".
//  - quest: quest durations are not in the game data, so a quest detour makes the finish unknown.
//  - levers: from `at`, ctx.levers merged with these.
//
// Result: { finishHours: number|null, partialFinishHours: number|null, timeline: [{t, kind, detail}],
//           unknown: string[], blocking: string[], excluded: string[], steps, gold }.
// `steps` counts every event step (the auto-farm's included), bounded by opts.maxSteps (default 20,000). `gold` is the gold held at the end (kept
// when Alms is not a goal).
// `unknown` lists everything the model can't price; entries starting 'unmodelled:' are informational. `blocking` is
// the subset that leaves a goal (or a policy step) without a time, in which case finishHours is null. `excluded` is
// the part of `blocking` that is unpriced log sections and log entries no known track drops; partialFinishHours is the
// finish of everything else, the skill goals and the gated entries that could be farmed (null when anything else
// blocks too).

import { initState, toPlayer } from './state.js';
import { trackRates, fightTrack, combatTrackSkills, xpBonusAt, fortressModelled, fortressCalNotes } from './rates.js';
import { allocate } from './allocate.js';
import { dropRates, XP_CAP, isUnpriced, unpricedLogSections, poissonAtLeast, poissonMedian, fortressUnreached, pricedLogKeys, fortressKeys } from './drops.js';
import { collectionLuckXp, R } from '../rules.js';

const EXT = new Set(['slay', 'delve', 'fortify', 'luck', 'alms']);
const SKILL_CAPE_XP = 50e6, TRIM_XP = 100e6, TRIM_EXT_XP = 400e6;
const ALL_SKILLS = 30; // docs/mechanics.md: the game has 30 skills; the max capes need every one
const LN2 = Math.LN2;
const EPS = 1e-9;
const NOTE_LUMPS = 'unmodelled: pet/tool rolls from XP lumps';
const NOTE_ALMS_PATH = 'unmodelled: Alms Path reward effects (lamps, crystals, chests)';

const capCount = s => (EXT.has(s) ? 120 : 99);
// whether track `id` trains skill s (known or not): a combat track the skills of its family and XP toggle
const trainsSkill = (id, s) => id === 'skill:' + s || (id === 'fortify' && s === 'fortify')
  || (id.startsWith('combat:') && (combatTrackSkills(id) || []).includes(s)) || (id.startsWith('delve:') && s === 'delve');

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

  // 500M hard cap: a goal above it can't be met
  for (const s in goals) if (goals[s] > XP_CAP) { block('error: goal above the 500M cap for ' + s); goals[s] = XP_CAP; }
  const capped = new Set(skills.filter(s => st.skills[s].xp >= XP_CAP));
  for (const s of capped) st.skills[s].xp = XP_CAP;

  // the collection log: every entry is required with the default goals; sections the model can't price block
  const logRequired = ctx.log != null ? !!ctx.log : !ctx.goals;
  const fortressPriced = fortressModelled(m, ctx);
  // a lobby recorded before its move bonus / satchel count were kept: steps / bag stay at the lobby's (rates.js)
  fortressCalNotes(m, ctx).forEach(info);
  const excluded = logRequired ? unpricedLogSections(m, st, fortressPriced) : [];
  excluded.forEach(block);
  // the priced log entries the account lacks: each must be owned (≥ 0.5) before the run is done (ruling U)
  const gate = logRequired ? pricedLogKeys(m, st, fortressPriced) : [];
  let unreached = []; // the gated entries no known track dropped when everything else was done
  // monster rares (Ruling Z): own key -> the monster that drops it. A farm detour on one (policy or auto-farm) may run
  // on that monster's own fight, the track 'fight:<taskId>' (rates.fightTrack), built on demand: it is offered to the
  // farm and the auto-farm next to the regular tracks, never to the split.
  const rareMonster = new Map();
  for (const e of m.encounters || []) if (e.isSlay !== false) for (const d of e.rareDrops || []) if (d.oneInChance > 0) rareMonster.set('log:' + e.taskId + ':' + d.itemId, e.taskId);

  // Λ of everything not owned for certain
  const lam = {};
  for (const [k, v] of Object.entries(st.own)) if (v < 1) lam[k] = -Math.log(1 - v);
  const got = new Set(Object.keys(st.own).filter(k => st.own[k] >= 0.5)); // ownership events already taken
  // missing-only groups (drops.js): Λ = group hits so far, n = items the group has given, keys = its missing items
  // in arrival order as of the last split. The (n + 1)-th is owned once Λ reaches poissonMedian(n + 1).
  const groups = {};
  const groupOf = d => groups[d.key] || (groups[d.key] = { lam: 0, n: 0, keys: d.keys });
  const nextOf = g => g.keys.find(k => !got.has(k)); // the item the next crossing gives (its own is raised on the way)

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
  const mkCtx = levers => ({ ad: ctx.ad, levers, measured: ctx.measured, fortressCal: ctx.fortressCal });
  const phases = (policy.levers || []).slice().sort((a, b) => a.at - b.at).map(ph => ({ at: ph.at, levers: ph.levers, ctx: mkCtx({ ...baseLevers, ...ph.levers }) }));
  let rctx = mkCtx({ ...baseLevers });
  let phaseIdx = 0;
  const detours = (policy.detours || []).slice().sort((a, b) => a.at - b.at);
  let detourIdx = 0, farm = null, train = null;

  const ownedPrefix = pre => Object.keys(st.own).some(k => k.startsWith(pre) && st.own[k] >= 0.5);
  const dailyItems = () => ({ stamp: ownedPrefix('luckyStamps:'), seal: ownedPrefix('bountySeals:'), writ: ownedPrefix('mastersWrits:') });

  // --- XP and log entries ---
  // an XP lump (no training action): XP up to the cap, no pet or tool roll (ruling K). Returns the XP gained.
  function gainLump(s, x) {
    if (!(x > 0) || !st.skills[s]) return 0;
    const g = Math.min(x, XP_CAP - st.skills[s].xp);
    if (!(g > 0)) return 0;
    st.skills[s].xp += g;
    info(NOTE_LUMPS);
    return g;
  }
  function logEntry(kind, key) {
    if (st.logTotal > 0 && st.logCount >= st.logTotal) return;
    st.logCount++;
    const luckXp = hasLuck ? gainLump('luck', collectionLuckXp(st.skills.luck.level)) : 0;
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
          if (s === 'alms' && v.level % 5 === 0 && !almsClaimed.has('lv' + v.level)) { almsClaimed.add('lv' + v.level); info(NOTE_ALMS_PATH); logEntry('own', 'log:alms_rewards:lv' + v.level); again = true; }
        }
        if (!capped.has(s) && v.xp >= XP_CAP * (1 - 1e-12)) { v.xp = XP_CAP; capped.add(s); push('cap', { skill: s }); dirty = true; }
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
          if (farm && farm.target === key) { farmEntry({ end: true }); farm = null; }
          again = true;
        }
      }
      for (const gid in groups) {
        const g = groups[gid], key = nextOf(g);
        if (!key || !(g.lam >= poissonMedian(g.n + 1) * (1 - EPS))) continue;
        g.lam = Math.max(g.lam, poissonMedian(g.n + 1));
        g.n++;
        got.add(key);
        st.own[key] = poissonAtLeast(g.n, g.lam);
        logEntry('own', key);
        if (farm && farm.target === key) { farmEntry({ end: true }); farm = null; }
        again = true;
      }
    }
    for (const s in goals) {
      if (goalDone.has(s) || !(st.skills[s].xp >= goals[s] * (1 - 1e-12))) continue;
      goalDone.add(s);
      push('goal', { skill: s });
    }
    if (train && trainDone(train)) { endTrain(); dirty = true; }
  }
  function trainDone(tr) {
    const v = st.skills[tr.target];
    return v.level >= Math.min(tr.level, capCount(tr.target)) || capped.has(tr.target) || goalDone.has(tr.target);
  }
  function endTrain(extra) {
    push('detour', { id: train.id, kind: 'train', target: train.target, level: train.level, end: true, ...extra });
    train = null;
  }
  const allMet = () => Object.keys(goals).every(s => goalDone.has(s));

  // --- rates and split ---
  let dirty = true, tracks = null, active = null, shares = {}, basis, drops = [];
  let xpRate = {}, goldRate = 0, almsXpRate = 0, almsBonus = 0, items = null;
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

  // tracks as the capped skills leave them: no XP in a capped skill, its lucky tasks still pay Luck XP
  const capMemo = new WeakMap();
  function applyCaps(raw) {
    if (!capped.size) return raw;
    const sig = [...capped].sort().join(','), out = {};
    for (const id in raw) {
      const t = raw[id];
      if (!t.known) { out[id] = t; continue; }
      const e = capMemo.get(t);
      if (e && e.sig === sig) { out[id] = e.t; continue; }
      const xp = {};
      for (const k in t.xp) if (!capped.has(k)) xp[k] = t.xp[k];
      const d = { ...t, xp, luckXp: capped.has('luck') ? 0 : t.luckXp };
      capMemo.set(t, { sig, t: d });
      out[id] = d;
    }
    return out;
  }
  const rates = () => applyCaps(trackRates(st, p, m, rctx));
  // tr plus the fight track of the monsters that drop `keys` (monster rares; Ruling Z), capped as the rest
  function withFights(tr, keys) {
    let out = tr;
    for (const k of keys) {
      const id = rareMonster.get(k);
      if (!id || out['fight:' + id]) continue;
      if (out === tr) out = { ...tr };
      out['fight:' + id] = applyCaps({ t: fightTrack(st, p, m, rctx, id) }).t;
    }
    return out;
  }

  // pre: the tracks at this state, when the caller has them already (autoPick, the same step)
  function plan(pre) {
    tracks = pre || rates();
    for (const t of Object.values(tracks)) if (!t.known && String(t.missing).startsWith('unmodelled:')) info(t.missing);
    if (goals.alms != null) almsBonus = xpBonusAt(st, p, m, 'alms');
    items = dailyItems();
    infeasible.clear();
    // the tracks the time can go to: the farm's target's fight track too (Ruling Z)
    active = farm ? withFights(tracks, [farm.target]) : tracks;
    if (farm) {
      // levels can move the best fight or activity: farm on whichever track drops the target now
      const id = farmTrack(active, farm.target);
      if (!id) { block('farm ' + farm.target + ': no known track drops it any more'); farmEntry({ end: true }); farm = null; return plan(tracks); }
      if (id !== farm.track) { farm.track = id; farmEntry({ track: id }); }
      shares = { [farm.track]: 1 };
    }
    else if (train) {
      const id = trainTrack(tracks, train.target);
      if (!id) { block('train ' + train.target + ': no known track trains it any more'); endTrain(); return plan(tracks); }
      if (id !== train.track) { train.track = id; push('detour', { id: train.id, kind: 'train', target: train.target, level: train.level, track: id }); }
      shares = { [train.track]: 1 };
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
      const s = shares[id], t = active[id];
      if (!(s > 0) || !t || !t.known) continue;
      for (const k in t.xp) if (st.skills[k]) xpRate[k] = (xpRate[k] || 0) + s * t.xp[k];
      if (hasLuck && t.luckXp > 0) xpRate.luck = (xpRate.luck || 0) + s * t.luckXp;
      goldRate += s * (t.gold || 0);
    }
    almsXpRate = goals.alms != null && st.skills.alms && !capped.has('alms') ? goldRate * (1 + almsBonus) : 0;
    if (almsXpRate > 0) { xpRate.alms = (xpRate.alms || 0) + almsXpRate; info(NOTE_LUMPS); }
    // donated gold is an XP lump: it rolls no pet or tool (ruling K)
    drops = dropRates(st, p, m, shares, active, { notes: dropNotes });
    for (const d of drops) if (d.group) groupOf(d).keys = d.keys;
    // unpriced log sections matter only when the log is a goal, and then they already block from the start
    for (const n of dropNotes) if (!isUnpriced(n)) info(n);
    dirty = false;
    return true;
  }

  // --- policy and dailies ---
  // the known track that drops `target` fastest (ties: the first id in sorted order), or null; a monster rare's own
  // fight track (Ruling Z) is a candidate too
  function farmTrack(tr, target) {
    tr = withFights(tr, [target]);
    let best = null, bestRate = 0;
    for (const id of Object.keys(tr).sort()) {
      if (!tr[id].known) continue;
      const hit = dropRates(st, p, m, { [id]: 1 }, tr).find(x => x.key === target || (x.group && x.keys.includes(target)));
      if (hit && hit.perHour > bestRate) { best = id; bestRate = hit.perHour; }
    }
    return best;
  }
  // XP per hour in `skill` that track t gives (Alms: its gold, donated)
  const skillRate = (t, skill) => (skill === 'luck' ? (hasLuck ? t.luckXp : 0) : skill === 'alms' ? t.gold : t.xp && t.xp[skill]) || 0;
  // the known track with the most XP per hour in `skill` (ties: the first id in sorted order), or null
  function trainTrack(tr, skill) {
    let best = null, bestRate = 0;
    for (const id of Object.keys(tr).sort()) {
      if (!tr[id].known) continue;
      const r = skillRate(tr[id], skill);
      if (r > bestRate) { best = id; bestRate = r; }
    }
    return best;
  }
  // a timeline entry for the running farm detour (the auto-farm's carry auto: true)
  const farmEntry = extra => push('detour', { id: farm.id, kind: 'farm', target: farm.target, ...extra, ...(farm.auto ? { auto: true } : {}) });
  // The auto-farm's next entry among `left` (the gated entries still missing), or null when no known track drops any:
  // the fewest expected hours to its 0.5 crossing at the current rates, on its best track (the most drops of it per
  // hour; ties: the first id in sorted order, as farmTrack). A single item needs Λ = ln 2; the j-th missing item of a
  // missing-only group (counting from the group's next) needs the group's Λ to reach poissonMedian(n + j); an entry
  // certain once its track has time (instant) needs none. Ties between entries: the first key in sorted order.
  // A monster rare is offered on its own fight track too (Ruling Z). Returns { key, id, hours, tracks } (tracks: the
  // regular tracks at this state, for plan to reuse) or null.
  function autoPick(left) {
    const base = rates(), tr = withFights(base, left), best = new Map();
    const offer = (key, id, perHour, need) => {
      const b = best.get(key);
      if (!b || perHour > b.perHour) best.set(key, { id, perHour, hours: perHour === Infinity ? 0 : Math.max(0, need) / perHour });
    };
    for (const id of Object.keys(tr).sort()) {
      if (!tr[id].known) continue;
      for (const d of dropRates(st, p, m, { [id]: 1 }, tr)) {
        if (!(d.perHour > 0)) continue;
        if (d.instant) offer(d.key, id, Infinity, 0);
        else if (d.group) {
          const g = groups[d.key] || { lam: 0, n: 0 };
          let j = 0;
          for (const k of d.keys) if (!got.has(k)) offer(k, id, d.perHour, poissonMedian(g.n + ++j) - g.lam);
        } else offer(d.key, id, d.perHour, LN2 - (lam[d.key] || 0));
      }
    }
    let pick = null;
    for (const key of left) { const b = best.get(key); if (b && (!pick || b.hours < pick.hours)) pick = { key, id: b.id, hours: b.hours, tracks: base }; }
    return pick;
  }
  // a detour coming due ends the running one
  function replaceActive() {
    if (farm) { farmEntry({ end: true, replaced: true }); farm = null; }
    if (train) endTrain({ replaced: true });
  }
  function startTrain(d) {
    const s = d.target, entry = extra => push('detour', { id: d.id, kind: 'train', target: s, level: d.level, ...extra });
    if (!st.skills[s]) { block('train ' + s + ': not a skill on the account'); entry({ skipped: true }); return; }
    if (!Number.isInteger(d.level)) { block('train ' + s + ': level ' + d.level + ' is not a whole number'); entry({ skipped: true }); return; }
    if (s === 'alms' && goals.alms == null) { block('train alms: Alms XP comes from donated gold, donated only when Alms is a goal'); entry({ skipped: true }); return; }
    const tr = { id: d.id, target: s, level: d.level, track: null };
    if (trainDone(tr)) { entry({ skipped: true }); return; }
    const best = trainTrack(rates(), s);
    if (!best) { block('train ' + s + ': no known track trains it'); entry({ skipped: true }); return; }
    replaceActive();
    train = { ...tr, track: best };
    entry({ track: best });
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
      if (d.kind === 'train') { startTrain(d); continue; }
      if (d.kind !== 'farm') { block('detour ' + d.id + ': unknown kind ' + d.kind); continue; }
      if (st.own[d.target] >= 0.5) { push('detour', { id: d.id, kind: 'farm', target: d.target, skipped: true }); continue; }
      const best = farmTrack(rates(), d.target);
      if (!best) { block('farm ' + d.target + ': no known track drops it'); push('detour', { id: d.id, kind: 'farm', target: d.target, skipped: true }); continue; }
      replaceActive();
      farm = { id: d.id, target: d.target, track: best };
      push('detour', { id: d.id, kind: 'farm', target: d.target, track: best });
    }
  }
  let nextDay = 24;
  function daily() {
    const it = dailyItems(), detail = {};
    if (it.stamp && hasLuck) {
      const tr = tracks || rates();
      let best = null;
      for (const id of Object.keys(tr).sort()) if (tr[id].known && tr[id].luckXp > 0 && (!best || tr[id].luckXp > tr[best].luckXp)) best = id; // ties: the first id
      const x = best && tr[best].src ? tr[best].src.taskLuckXp : null;
      if (best && x > 0) { detail.luckyStamp = { track: best, luckXp: gainLump('luck', x) }; dirty = true; }
      else if (best) info('unmodelled: lucky stamp on ' + best + ' (no default task size)');
    }
    if (it.seal) info('unmodelled: bounty seal');
    if (it.writ) info("unmodelled: master's writ");
    st.daily = { luckyStamp: it.stamp, bountySeal: it.seal, mastersWrit: it.writ };
    push('daily', detail);
  }

  // the Thank You reward: claim j (from 0) at thanksAt(j)
  const THANKS_H = R.THANKS_REWARD_COOLDOWN_MS / 3600e3;
  const thanksIn = ctx.thanksInHours;
  const thanks0 = typeof thanksIn === 'number' && isFinite(thanksIn) ? Math.max(0, thanksIn) : THANKS_H;
  const thanksAt = j => thanks0 + j * THANKS_H;
  let thanksIdx = 0;
  const eachClaim = !!opts.thanksEachClaim;
  // the Alms XP one claim gives at Alms XP bonus b (no cap; the cap is a threshold)
  const almsDonating = () => goals.alms != null && !!st.skills.alms;
  const claimXp = b => R.THANKS_REWARD_ALMS_XP + (almsDonating() ? R.THANKS_REWARD_GOLD * (1 + b) : 0);
  // The first time (from now) at which Alms XP gained, r·τ + L·(claims in [0, τ]), reaches `need`, with claims at
  // c_1 = thanksAt(thanksIdx) − now, c_k = c_1 + (k − 1)·12. It is reached at τ iff for some k ≥ 0, τ ≥ c_k (c_0 = 0)
  // and τ ≥ τ_k = (need − kL)/r (no wait once kL ≥ need), so the crossing is min_k max(c_k, τ_k): c_k rises and τ_k
  // falls in k, so the minimum lies where they cross, k* = (need/r − c_1 + 12)/(12 + L/r), or at K = ⌈need/L⌉.
  // Returns { d, at }: `at` is the claim's absolute time when the crossing is that claim, else null.
  function crossAt(need, r, L) {
    const K = Math.ceil(need / L);
    const ck = k => (k === 0 ? 0 : thanksAt(thanksIdx + k - 1) - st.t);
    let best = { d: Math.max(0, ck(K)), at: thanksAt(thanksIdx + K - 1) };
    if (!(r > 0)) return best;
    const ks = (need / r - ck(1) + THANKS_H) / (THANKS_H + L / r);
    for (const k of [0, Math.floor(ks), Math.ceil(ks), K - 1]) {
      if (!(k >= 0 && k < K)) continue;
      const c = ck(k), tk = (need - k * L) / r;
      if (Math.max(c, tk) < best.d) best = tk >= c ? { d: tk, at: null } : { d: Math.max(0, c), at: thanksAt(thanksIdx + k - 1) };
    }
    return best;
  }
  // every claim due by t1, as one timeline entry; bBefore is the Alms XP bonus over the stretch (before the advance)
  function claimThanks(t1, bBefore) {
    const donate = almsDonating();
    const detail = { claims: 0, from: thanksAt(thanksIdx), almsXp: 0, gold: 0, rerollCredits: 0 };
    if (donate) detail.donatedXp = 0;
    let last = detail.from;
    for (let c; (c = thanksAt(thanksIdx)) <= t1 + EPS; thanksIdx++) {
      last = c;
      detail.claims++;
      detail.gold += R.THANKS_REWARD_GOLD;
      detail.rerollCredits += R.THANKS_REWARD_REROLL_CREDITS;
      // the bonus at the claim, before its own XP moves any level: the stretch's, or the state's at a claim on t1
      const b = !donate ? 0 : c < t1 - EPS ? bBefore : xpBonusAt(st, p, m, 'alms');
      if (st.skills.alms) detail.almsXp += gainLump('alms', R.THANKS_REWARD_ALMS_XP);
      if (donate) detail.donatedXp += gainLump('alms', R.THANKS_REWARD_GOLD * (1 + b));
      else st.gold += R.THANKS_REWARD_GOLD;
    }
    timeline.push({ t: last, kind: 'thanks', detail });
  }

  // --- start: donate the gold you hold when Alms is a goal ---
  if (goals.alms != null && st.gold > 0 && st.skills.alms) {
    const b = m.skilling.xpBonus(toPlayer(st, p), 'alms');
    push('donate', { gold: st.gold, xp: gainLump('alms', st.gold * (1 + b)) });
    st.gold = 0;
  }
  {
    const it = dailyItems();
    if (it.seal) info('unmodelled: bounty seal');
    if (it.writ) info("unmodelled: master's writ");
  }
  settle();

  let steps = 0, finishHours = null, reached = null;
  for (;;) {
    applyDue();
    let pre = null; // the tracks autoPick worked out at this state, reused by plan
    if (allMet()) {
      // the skill goals are met: done once every gated log entry is owned, else the auto-farm takes the next one
      // (a policy detour still running goes on first; the auto-farm picks again when it ends)
      const left = gate.length ? gate.filter(k => !got.has(k)) : gate;
      if (!left.length) { finishHours = reached = st.t; break; }
      if (!farm && !train) {
        const pick = autoPick(left);
        if (!pick) { unreached = left; finishHours = reached = st.t; break; }
        farm = { id: 'auto:' + pick.key, target: pick.key, track: pick.id, auto: true };
        farmEntry({ track: pick.id });
        dirty = true;
        pre = pick.tracks;
      }
    }
    if (dirty && !plan(pre)) break;
    if (steps >= maxSteps) { block('error: step limit (' + maxSteps + ') reached at ' + st.t.toFixed(1) + ' h'); break; }

    // earliest event
    let dt = Infinity, hit = null;
    const consider = (d, h) => { if (d < dt) { dt = Math.max(0, d); hit = h; } };
    const nextT = {}; // each moving skill's next XP threshold
    // Alms XP per Thank You claim in this stretch (no claim in it moves an Alms level, so the bonus is the stretch's)
    const almsMoves = !!st.skills.alms && !capped.has('alms');
    const bNow = almsDonating() ? xpBonusAt(st, p, m, 'alms') : 0;
    const perClaim = !eachClaim && almsMoves ? claimXp(bNow) : 0;
    let claimsOnly = null; // Alms moved by claims alone: an event only if something else moves or Alms is all that's left
    for (const s of skills) {
      const r = xpRate[s] > 0 ? xpRate[s] : 0, L = s === 'alms' ? perClaim : 0;
      if (!(r > 0) && !(L > 0)) continue;
      const v = st.skills[s];
      let T = Infinity;
      if (v.level < capCount(s) && tbl[v.level + 1] != null) T = tbl[v.level + 1];
      if (!capes[s].skill) T = Math.min(T, SKILL_CAPE_XP);
      if (!capes[s].trim) T = Math.min(T, EXT.has(s) ? TRIM_EXT_XP : TRIM_XP);
      if (goals[s] != null && !goalDone.has(s)) T = Math.min(T, goals[s]);
      T = Math.min(T, XP_CAP);
      nextT[s] = T;
      if (!(T > v.xp)) continue;
      if (!(L > 0)) { consider((T - v.xp) / r, { s, T }); continue; }
      const c = crossAt(T - v.xp, r, L);
      if (r > 0) consider(c.d, { s, T, claims: true, at: c.at });
      else claimsOnly = { d: c.d, h: { s, T, claims: true, at: c.at } };
    }
    for (const d of drops) {
      if (!(d.perHour > 0)) continue;
      if (d.instant) consider(0, { key: d.key });
      else if (d.group) { const g = groupOf(d); if (nextOf(g)) consider((poissonMedian(g.n + 1) - g.lam) / d.perHour, { key: d.key }); }
      else if (!(st.own[d.key] >= 0.5)) consider((LN2 - (lam[d.key] || 0)) / d.perHour, { key: d.key });
    }
    const dailyEvent = items.stamp || items.seal || items.writ;
    if (dailyEvent) consider(nextDay - st.t, { day: true });
    if (phaseIdx < phases.length) consider(phases[phaseIdx].at - st.t, { policy: true });
    if (detourIdx < detours.length) consider(detours[detourIdx].at - st.t, { policy: true });
    // Thank You claims that move Alms: an event while anything else moves; alone, only while Alms is the one open goal
    // (then it is all that still moves; with another goal stuck the finish is null)
    const almsAlone = goals.alms != null && almsMoves && Object.keys(goals).every(s => s === 'alms' ? !goalDone.has(s) : goalDone.has(s));
    if (claimsOnly && (dt < Infinity || almsAlone)) consider(claimsOnly.d, claimsOnly.h);
    // the reference: every claim its own event
    if (eachClaim && (dt < Infinity || almsAlone)) consider(thanksAt(thanksIdx) - st.t, { thanks: true, at: thanksAt(thanksIdx) });
    if (dt === Infinity) {
      for (const [name, reasons] of infeasible) if (!goalDone.has(name === 'gold' ? 'alms' : name)) reasons.forEach(block);
      if (blocking.every(b => excluded.includes(b))) block('stuck: no track makes progress on ' + Object.keys(goals).filter(s => !goalDone.has(s)).join(', '));
      break;
    }

    // advance (closed form); an event on a Thank You claim is at that claim's time exactly
    const t1 = hit.at != null ? hit.at : st.t + dt;
    dt = t1 - st.t;
    // with no daily item owned a reset does nothing, so it is not a timeline entry
    if (!dailyEvent && nextDay <= t1 + EPS) nextDay += 24 * Math.floor((t1 + EPS - nextDay) / 24 + 1);
    st.t = t1;
    for (const s of skills) if (xpRate[s] > 0) st.skills[s].xp = Math.min(XP_CAP, st.skills[s].xp + xpRate[s] * dt);
    // the claims due by t1 (their Alms XP is in the hit when they cross a threshold)
    if (thanksAt(thanksIdx) <= t1 + EPS) claimThanks(t1, bNow);
    if (hit.s && !hit.claims) st.skills[hit.s].xp = Math.max(st.skills[hit.s].xp, hit.T);
    // skills that reach a threshold at the same time as the hit one (the split often finishes goals together) land on
    // it, not a rounding error below it (goals are met within 1e-12; levels and capes then agree with them); so does
    // Alms when the claims take it there
    for (const s in nextT) { const v = st.skills[s]; if (v.xp < nextT[s] && v.xp >= nextT[s] * (1 - 1e-12)) v.xp = nextT[s]; }
    if (goals.alms == null) st.gold += goldRate * dt;
    for (const d of drops) {
      if (d.instant) {
        // certain once the track has time (dt is 0 while one is pending): owned now
        if (!(st.own[d.key] >= 0.5)) { lam[d.key] = Math.max(lam[d.key] || 0, LN2); st.own[d.key] = 1 - Math.exp(-lam[d.key]); }
        continue;
      }
      if (d.group) {
        const g = groupOf(d), key = nextOf(g);
        g.lam += d.perHour * dt;
        if (hit.key === d.key) g.lam = Math.max(g.lam, poissonMedian(g.n + 1));
        if (key) st.own[key] = poissonAtLeast(g.n + 1, g.lam);
        continue;
      }
      if (st.own[d.key] >= 0.5) continue;
      lam[d.key] = (lam[d.key] || 0) + d.perHour * dt;
      if (hit.key === d.key) lam[d.key] = Math.max(lam[d.key], LN2);
      st.own[d.key] = 1 - Math.exp(-lam[d.key]);
    }
    steps++;
    if (dailyEvent && nextDay <= st.t + EPS) { st.t = nextDay; daily(); st.t = t1; nextDay += 24; }
    settle();
  }

  // the Fortress log, priced entry by entry: what the best run at the final state still can't reach is unpriced
  let fortressNotes = [];
  if (logRequired && fortressPriced) {
    fortressNotes = fortressUnreached(m, st, rates().fortify);
    for (const n of fortressNotes) { if (!excluded.includes(n)) excluded.push(n); block(n); }
  }
  // gated entries no known track drops once everything else is done: unpriced at the final state, so they block and
  // are excluded like the unpriced sections (partialFinishHours is the finish of the rest). A Fortress entry is named
  // by its requirement above (fortressUnreached), or here when that names nothing.
  if (unreached.length) {
    const fk = fortressPriced ? fortressKeys(m) : new Set();
    for (const k of unreached) {
      if (fk.has(k) && fortressNotes.length) continue;
      // a monster rare whose own fight is unknown (a Slay level too low, no safe fight) says why
      const mon = rareMonster.get(k), ft = mon ? fightTrack(st, p, m, rctx, mon) : null;
      const n = 'log ' + k + ': no known track drops it' + (ft && !ft.known ? ' (' + ft.missing + ')' : '');
      if (!excluded.includes(n)) excluded.push(n);
      block(n);
    }
  }
  // goals still open for a reason the model can't price
  if (finishHours === null) for (const [name, reasons] of infeasible) if (!goalDone.has(name === 'gold' ? 'alms' : name)) reasons.forEach(block);
  if (blocking.length) finishHours = null;
  // everything priced is done, and only unpriced log sections stand in the way
  const partialFinishHours = reached !== null && blocking.every(b => excluded.includes(b)) ? reached : null;
  if (partialFinishHours !== null) push('finish', finishHours === null ? { partial: true } : {});
  return { finishHours, partialFinishHours, timeline, unknown, blocking, excluded, steps, gold: st.gold };
}
