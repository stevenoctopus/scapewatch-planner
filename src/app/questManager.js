// Quests: claims finished quests and keeps your 5 quest slots filled with the most valuable quests you can start.
// A quest is scored by its rewards (XP in hours at your best rates, items, unlocks, reroll credits) per step,
// since every step costs a task slot. Uses the game's own quest_begin / quest_claim_reward messages.

import { oldStepOff } from './oldSteps.js';

const MAX_ACTIVE = 5;

/**
 * Same rules as the game's quest panel: skill levels, earlier quests, total level, number of quests done, and
 * owned unlocks (e.g. dungeon glyphs/tablets). Also checks you can do every step now: kill steps need a monster
 * your Slay level allows, raid steps a dungeon you can enter.
 */
export function questStatus(q, p, questState, m) {
  const lv = s => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const done = new Set((questState && questState.completed) || []);
  const missing = [];
  for (const [s, l] of Object.entries(q.levelRequirements || {})) if (lv(s) < l) missing.push(s + ' ' + l);
  for (const id of q.questRequirements || []) if (!done.has(id)) missing.push('quest ' + id);
  if (q.totalLevelRequirement) { const tot = Object.values(p.skills || {}).reduce((a, v) => a + (v.level || 1), 0); if (tot < q.totalLevelRequirement) missing.push('total level ' + q.totalLevelRequirement); }
  if (q.questCountRequirement && done.size < q.questCountRequirement) missing.push(q.questCountRequirement + ' quests done');
  const owned = id => Object.values(p.unlocks || {}).some(b => b && typeof b === 'object' && b[id]);
  for (const id of q.unlockRequirements || []) if (!owned(id)) missing.push(id);
  const blocked = [];
  const slay = lv('slay');
  for (const st of q.steps || []) {
    if (st.type === 'kill') { const e = m && m.combat && m.combat.encById[st.mobId]; const req = e ? (e.slayRequired || 1) : Infinity; if (slay < req) blocked.push('kill ' + st.mobId + ' (Slay ' + (isFinite(req) ? req : '?') + ')'); }
    if (st.type === 'raid') { const r = m && m.raids && m.raids.list.find(x => x.id === st.raidId); if (!r || slay < (r.slayLevelRequired || 1)) blocked.push('raid ' + st.raidId); }
  }
  return { canStart: !missing.length, missing, doableNow: !blocked.length, blocked };
}

/**
 * Everything the quests you haven't finished will still give: XP per skill, gold (→ Alms), reroll credits and items.
 * Every quest gets done over the whole game, so these come off what's left to do (XP to max, Alms, reroll budget).
 */
let qrMemo = { key: null, val: null };
export function questRewardsLeft(m, questState) {
  const done = new Set((questState && questState.completed) || []);
  const key = (m.quests || []).length + ':' + done.size;
  if (qrMemo.key === key && qrMemo.m === m) return qrMemo.val;
  const out = { xp: {}, gold: 0, credits: 0, items: {}, quests: 0 };
  for (const q of m.quests || []) {
    if (done.has(q.id)) continue;
    const rw = q.rewards || {};
    out.quests++;
    for (const [sk, x] of Object.entries(rw.xp || {})) out.xp[sk] = (out.xp[sk] || 0) + x;
    for (const it of rw.items || []) { if (it.itemId === 'gold') out.gold += it.quantity || 0; else out.items[it.itemId] = (out.items[it.itemId] || 0) + (it.quantity || 1); }
    out.credits += rw.rerollCredits || 0;
  }
  qrMemo = { key, m, val: out };
  return out;
}

export function createQuestManager({ conn, cfg, planner, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));

  function rewardHours(m, ctx, q) {
    const p = S.player, rw = q.rewards || {};
    let h = 0;
    const almsBonus = 1 + Math.min(1, [25, 50, 75, 100].filter(l => ((p.skills.alms && p.skills.alms.level) || 1) >= l).length * 0.25);
    for (const [sk, xp] of Object.entries(rw.xp || {})) {
      const left = m.valuation.xpLeft(p, sk);
      const r = ctx.rates[sk];
      if (r > 0) h += Math.min(xp * almsBonus, left) / r;
    }
    for (const it of rw.items || []) h += ctx.econ.gain(it.itemId, it.quantity || 1);
    for (const id of rw.unlocks || []) h += m.items[id] ? ctx.econ.value(id) || 0.5 : 0.5;
    h += (rw.rerollCredits || 0) * (ctx.o.creditHours || 0);
    return h;
  }

  /**
   * Start a quest now, or wait for the next Alms quest-XP tier (+25% at Alms 25/50/75/100)? A finished quest can't be
   * held unclaimed (it blocks one of the 5 slots), so the choice is made when starting. XP now is worth more hours
   * than the same XP later, because every skill trains faster later; waiting only wins when the extra 25% beats that.
   * Quests that give an unlock, or lead to one, always start now.
   */
  const ALMS_QUEST_TIERS = [25, 50, 75, 100];
  function leadsToUnlock(m, q, done, depth) {
    if (((q.rewards && q.rewards.unlocks) || []).length) return true;
    if (depth >= 3) return false;
    return (m.quests || []).some(q2 => !done.has(q2.id) && (q2.questRequirements || []).includes(q.id) && leadsToUnlock(m, q2, done, depth + 1));
  }
  function startTiming(m, ctx, q) {
    const p = S.player;
    const done = new Set((S.quests && S.quests.completed) || []);
    if (leadsToUnlock(m, q, done, 0)) return { now: true };
    const alms = (p.skills.alms && p.skills.alms.level) || 1;
    const next = ALMS_QUEST_TIERS.find(l => l > alms);
    const tbl = m.xpTable && m.xpTable.xpForLevel;
    const g = ctx.gold || {};
    if (!next || !tbl || !(g.goldPerHour > 0)) return { now: true };
    const b0 = ALMS_QUEST_TIERS.filter(l => alms >= l).length * 0.25, b1 = b0 + 0.25;
    const wait = Math.max(0, (tbl[next] || 0) - ((p.skills.alms && p.skills.alms.xp) || 0)) / (g.goldPerHour * (1 + m.skilling.xpBonus(p, 'alms')));
    const total = Math.max(1, g.finishHours || 1);
    if (wait >= total) return { now: true };
    let nowH = 0, laterH = 0;
    for (const [sk, xp] of Object.entries((q.rewards && q.rewards.xp) || {})) {
      const r0 = ctx.rates[sk];
      if (!(r0 > 0)) continue;
      const hl = (ctx.o.hoursLeft && ctx.o.hoursLeft[sk]) || 0;
      const r1 = sk === 'alms' || !(hl > 0) ? r0 : m.valuation.rateAfter(p, sk, ctx.ad, Math.min(1, wait / total));
      nowH += xp * (1 + b0) / r0;
      laterH += xp * (1 + b1) / Math.max(r0, r1);
    }
    return laterH > nowH * 1.02 ? { now: false, why: 'worth ' + laterH.toFixed(1) + ' h at Alms ' + next + ' (~' + Math.round(wait) + ' h away) vs ' + nowH.toFixed(1) + ' h now' } : { now: true };
  }

  function advise(m) {
    const qs = S.quests || {}, p = S.player;
    const ctx = planner.valueContext(m);
    if (!ctx || !m.quests || !p || !p.skills) return null;
    const active = qs.active || {}, done = new Set(qs.completed || []);
    const claim = [];
    for (const [id, st] of Object.entries(active)) {
      const q = m.quests.find(x => x.id === id);
      if (q && (st.currentStep || 0) >= q.steps.length && !st.rewardClaimed) claim.push({ id, name: q.name });
    }
    const open = MAX_ACTIVE - Object.keys(active).length + claim.length;
    const candidates = [], waiting = [];
    for (const q of m.quests) {
      if (done.has(q.id) || active[q.id]) continue;
      const st = questStatus(q, p, qs, m);
      if (!st.canStart || !st.doableNow) continue; // a quest you can't finish yet would just block a slot
      const hrs = rewardHours(m, ctx, q);
      const timing = startTiming(m, ctx, q);
      if (!timing.now) { waiting.push({ id: q.id, name: q.name, why: timing.why }); continue; }
      candidates.push({ id: q.id, name: q.name, steps: q.steps.length, hours: hrs, perStep: hrs / Math.max(1, q.steps.length), unlocks: (q.rewards && q.rewards.unlocks) || [] });
    }
    candidates.sort((a, b) => b.perStep - a.perStep);
    return { claim, start: candidates.slice(0, Math.max(0, open)), candidates: candidates.slice(0, 10), waiting, activeCount: Object.keys(active).length };
  }

  async function apply(m) {
    if (oldStepOff(status)) return 0; // the old tool's logic: off until ported (app/oldSteps.js)
    const a = advise(m);
    if (!a) return 0;
    let n = 0;
    for (const c of a.claim) { await pace(); status('Claiming quest ' + c.name + '…'); conn.send('quest_claim_reward', { questId: c.id }); n++; }
    for (const c of a.start) { await pace(); status('Starting quest ' + c.name + '…'); conn.send('quest_begin', { questId: c.id }); n++; }
    if (n) status('Quests: ' + a.claim.length + ' claimed, ' + a.start.length + ' started.');
    return n;
  }

  return { advise, apply };
}
