// Quests: claims finished quests and keeps your 5 quest slots filled with the most valuable quests you can start.
// A quest is scored by its rewards (XP in hours at your best rates, items, unlocks, reroll credits) per step,
// since every step costs a task slot. Uses the game's own quest_begin / quest_claim_reward messages.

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
    const candidates = [];
    for (const q of m.quests) {
      if (done.has(q.id) || active[q.id]) continue;
      const st = questStatus(q, p, qs, m);
      if (!st.canStart || !st.doableNow) continue; // a quest you can't finish yet would just block a slot
      const hrs = rewardHours(m, ctx, q);
      candidates.push({ id: q.id, name: q.name, steps: q.steps.length, hours: hrs, perStep: hrs / Math.max(1, q.steps.length), unlocks: (q.rewards && q.rewards.unlocks) || [] });
    }
    candidates.sort((a, b) => b.perStep - a.perStep);
    return { claim, start: candidates.slice(0, Math.max(0, open)), candidates: candidates.slice(0, 10), activeCount: Object.keys(active).length };
  }

  async function apply(m) {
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
