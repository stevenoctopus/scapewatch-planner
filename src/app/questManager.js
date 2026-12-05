// Quests: claims finished quests and keeps your 5 quest slots filled with the most valuable quests you can start.
// A quest is scored by its rewards (XP in hours at your best rates, items, unlocks, reroll credits) per step,
// since every step costs a task slot. Uses the game's own quest_begin / quest_claim_reward messages.

const MAX_ACTIVE = 5;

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
    const lv = s => (p.skills[s] && p.skills[s].level) || 1;
    const claim = [];
    for (const [id, st] of Object.entries(active)) {
      const q = m.quests.find(x => x.id === id);
      if (q && (st.currentStep || 0) >= q.steps.length && !st.rewardClaimed) claim.push({ id, name: q.name });
    }
    const open = MAX_ACTIVE - Object.keys(active).length + claim.length;
    const candidates = [];
    for (const q of m.quests) {
      if (done.has(q.id) || active[q.id]) continue;
      if (!Object.entries(q.levelRequirements || {}).every(([s, l]) => lv(s) >= l)) continue;
      if (!(q.questRequirements || []).every(id => done.has(id))) continue;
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
