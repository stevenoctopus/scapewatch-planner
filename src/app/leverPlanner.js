// Suggests all point settings (shared pool: skills, Quests, Luck; each skill's pool: activities, quantities, locations)
// and applies them at a human pace, using the same messages as the game's weights screen.

import { planSkillLevers, planSkillInternals, leverMoves } from '../core/points.js';

export function createLeverPlanner({ conn, cfg, getModel, status, knowledge }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let busy = false, travelCache = null, travelModel = null, memo = { key: null, val: null };

  function travelFn(m, cs) {
    if (travelModel !== m) { travelCache = new Map(); travelModel = m; }
    const all = [];
    for (const list of Object.values(cs.nodesData || {})) for (const n of list) all.push(n.id);
    const sample = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 150)) === 0);
    return id => {
      if (travelCache.has(id)) return travelCache.get(id);
      let s = 0, n = 0;
      for (const o of sample) { if (o === id) continue; const d = m.dist(id, o); if (isFinite(d)) { s += d; n++; } }
      const v = n ? s / n : 0;
      travelCache.set(id, v);
      return v;
    };
  }

  function questInfo(m, p, cs) {
    const qs = S.quests || {};
    const active = qs.active || {}, done = new Set(qs.completed || []);
    const lv = s => (p.skills && p.skills[s] && p.skills[s].level) || 1;
    let remainingSteps = 0;
    for (const q of m.quests || []) {
      if (done.has(q.id)) continue;
      if (active[q.id]) { remainingSteps += q.steps.length - (active[q.id].currentStep || 0); continue; }
      const lvOk = Object.entries(q.levelRequirements || {}).every(([s, l]) => lv(s) >= l);
      const qOk = (q.questRequirements || []).every(id => done.has(id));
      if (lvOk && qOk) remainingSteps += q.steps.length;
    }
    const th = (cs.taskHistory || []).map(t => t.timestamp).filter(Boolean).sort((a, b) => a - b);
    const span = th.length > 5 ? (th[th.length - 1] - th[0]) / 3.6e6 : 0;
    const tasksPerHour = span > 1 ? Math.min(10, (th.length - 1) / span) : 2;
    const rows = (S.taskQueue || []).filter(sl => sl && sl.options && sl.options.length);
    const skillOptionsPerRow = rows.length ? rows.reduce((s, sl) => s + sl.options.filter(o => o && o.kind === 'skill').length, 0) / rows.length : 2;
    return { remainingSteps, tasksPerHour, skillOptionsPerRow, unlockValue: cfg.questValue };
  }

  function suggest(m) {
    const cs = S.customState, p = S.player;
    if (!cs || !cs.weights || !cs.weights.skills || !p || !p.skills || !m) return null;
    const ad = m.skilling.getActivitiesData();
    if (!ad) return null;
    const key = JSON.stringify([knowledge && knowledge.goldPerHour(), cfg.goldPerHourGuess, cs.weights, cs.totalSkillCredits, cs.individualSkillCredits, Object.values(p.skills).map(s => s.xp), cfg.leverLocks, cfg.innerLocks, cfg.questValue, S.quests]);
    if (memo.key === key) return memo.val;

    const speed = m.valuation.moveSpeed(p);
    const invSize = 28 + 4 * Object.values((p.unlocks && p.unlocks.satchels) || {}).filter(Boolean).length;
    const travel = travelFn(m, cs);
    const inner = {}, overhead = {};
    for (const [skill, sd] of Object.entries(ad)) {
      if (cfg.leverLocks[skill + ':inner']) continue;
      const bonus = m.skilling.xpBonus(p, skill);
      const r = planSkillInternals({
        sd, acts: (cs.weights.activities || {})[skill] || {}, nodeW: (cs.weights.nodes || {})[skill] || {},
        nodes: (cs.nodesData || {})[skill] || [], rate: a => m.skilling.activityRate(p, skill, a, bonus),
        travel, speed, invSize, free: (cs.individualSkillCredits || {})[skill] || 0, locked: (cfg.innerLocks || {})[skill] || {},
      });
      if (!r) continue;
      inner[skill] = r;
      overhead[skill] = r.plan.overhead;
    }
    const goldMeasured = knowledge && knowledge.goldPerHour();
    const goldPerHour = goldMeasured || cfg.goldPerHourGuess;
    const h0 = m.valuation.hoursToMax(p, ad, null, overhead, goldPerHour, cfg);
    const h = { total: h0.total, per: { ...h0.per } };
    // Alms only rises by donating gold. Once gold income is measured, the Alms hours are spread over the skills
    // that make gold (by how much gold per action each one gave), so the skill mix leans toward them.
    let goldSplit = null;
    if (isFinite(h.per.alms) && h.per.alms > 0) {
      let g = {};
      if (knowledge) for (const [id, y] of Object.entries(knowledge.data().yields)) {
        const sk = id.split(':')[0];
        if (y.n >= 20 && y.items.gold) g[sk] = (g[sk] || 0) + y.items.gold / y.n;
      }
      if (!Object.keys(g).length) g = { ...cfg.goldSplitGuess }; // estimate until gold per action is seen
      const tot = Object.values(g).reduce((a, b) => a + b, 0);
      if (tot > 0) {
        goldSplit = {};
        for (const [sk, v] of Object.entries(g)) if (sk in h.per) { goldSplit[sk] = v / tot; h.per[sk] += h.per.alms * v / tot; }
      }
    }
    const current = cs.weights.skills;
    const quests = 'quests' in current ? questInfo(m, p, cs) : null;
    const plan = planSkillLevers({
      current, hoursLeft: h.per, free: cs.totalSkillCredits || 0, locked: cfg.leverLocks || {}, quests,
      luckLevel: (p.skills.luck && p.skills.luck.level) || 1,
    });
    // Hours outside the shared pool's reach (combat, Slay, raid skills…); Alms is already inside the plan via gold skills.
    const outside = Object.entries(h0.per).filter(([sk, v]) => !(sk in current) && sk !== 'alms' && isFinite(v)).reduce((a, [, v]) => a + v, 0);
    const innerMoves = Object.entries(inner).flatMap(([skill, r]) => r.moves.map(mv => ({ ...mv, skill })));
    memo = { key, val: { ...plan, current, hours: h.per, almsHours: h0.per.alms, goldPerHour, goldMeasured: !!goldMeasured, splitMeasured: !!(goldSplit && knowledge && Object.values(knowledge.data().yields).some(y => y.n >= 20 && y.items.gold)), goldSplit, totalHours: h.total, totalNow: outside + plan.now.J, totalPlan: outside + plan.plan.J, moves: leverMoves(current, plan.target), inner, innerMoves, quests } };
    return memo.val;
  }

  async function apply(m) {
    if (busy) return;
    const sg = suggest(m);
    if (!sg || (!sg.moves.length && !sg.innerMoves.length)) { status('Points already match the plan.'); return; }
    busy = true;
    try {
      let n = 0;
      for (const mv of sg.moves) {
        await pace(); n++;
        status('Setting ' + mv.skillId + ' ' + mv.from + ' → ' + mv.to + '…');
        conn.send('set_skill_lever', { skillId: mv.skillId, newValue: mv.to });
      }
      for (const mv of sg.innerMoves) {
        await pace(); n++;
        status('Setting ' + mv.skill + ' ' + mv.id + (mv.leverType ? ' ' + mv.leverType : '') + ' ' + mv.from + ' → ' + mv.to + '…');
        if (mv.type === 'node') conn.send('set_node_lever', { skillId: mv.skill, nodeId: mv.id, newValue: mv.to });
        else conn.send('set_activity_lever', { skillId: mv.skill, activityId: mv.id, leverType: mv.leverType, newValue: mv.to });
      }
      await sleep(600);
      await conn.refreshCustomState().catch(() => {});
      memo.key = null;
      const after = suggest(m);
      const left = after ? after.moves.length + after.innerMoves.length : 0;
      status(left ? n + ' changes sent; ' + left + ' still differ from the plan (the game may have refused some — not enough credits?).' : 'Points updated (' + n + ' changes).', !!left);
      cfg.lastLeverApply = Date.now(); cfg.save();
    } finally { busy = false; }
  }

  return { suggest, apply, isBusy: () => busy };
}
