// Suggests all point settings (shared pool: skills, Quests, Luck; each skill's pool: activities, quantities, locations)
// and applies them at a human pace, using the same messages as the game's weights screen.

import { planSkillLevers, planSkillInternals, leverMoves } from '../core/points.js';

export function createLeverPlanner({ conn, cfg, getModel, status, knowledge, planner }) {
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
    const key = JSON.stringify([knowledge && knowledge.goldPerHour(), knowledge && knowledge.taskGoldSamples(), cfg.goldPerHourGuess, (S.taskQueue || []).length, cs.weights, cs.totalSkillCredits, cs.individualSkillCredits, Object.values(p.skills).map(s => s.xp), cfg.leverLocks, cfg.innerLocks, cfg.questValue, S.quests]);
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
    const gold = planner.goldModel(m, p, ad);
    const h0 = m.valuation.hoursToMax(p, ad, null, overhead, gold.goldPerHour, cfg);
    const h = { total: h0.total, per: { ...h0.per } };
    const current = cs.weights.skills;
    const quests = 'quests' in current ? questInfo(m, p, cs) : null;
    // Gold per hour while doing each gold skill's tasks: gold per action (learned, else estimate) × actions per hour,
    // with that skill's walking overhead.
    const goldPerHour = planner.goldRatesBySkill(m, p, ad, overhead);
    const almsLeft = Math.max(0, 50e6 - ((p.skills.alms && p.skills.alms.xp) || 0)) / (1 + m.skilling.xpBonus(p, 'alms'));
    const goldIn = { left: almsLeft, perHour: goldPerHour, base: cfg.otherGoldPerHour, skillShare: cfg.skillTimeShare };
    const plan = planSkillLevers({
      gold: goldIn,
      current, hoursLeft: h.per, free: cs.totalSkillCredits || 0, locked: cfg.leverLocks || {}, quests,
      luckLevel: (p.skills.luck && p.skills.luck.level) || 1,
    });
    // Hours outside the shared pool's reach (combat, Slay, raid skills…); Alms is already inside the plan via gold skills.
    const outside = Object.entries(h0.per).filter(([sk, v]) => !(sk in current) && sk !== 'alms' && isFinite(v)).reduce((a, [, v]) => a + v, 0);
    // Alms fills in parallel from task gold: everything is done when the slower of the two finishes.
    const almsH = isFinite(gold.almsHours) ? gold.almsHours : 0;
    const innerMoves = Object.entries(inner).flatMap(([skill, r]) => r.moves.map(mv => ({ ...mv, skill })));
    memo = { key, val: { ...plan, current, hours: h.per, gold, totalHours: h.total, totalNow: Math.max(outside + plan.now.skillHours + plan.now.questHours, plan.now.almsHours), totalPlan: Math.max(outside + plan.plan.skillHours + plan.plan.questHours, plan.plan.almsHours), goldPerHourBySkill: goldPerHour, moves: leverMoves(current, plan.target), inner, innerMoves, quests } };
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
