// Suggests skill-lever points and applies them at a human pace (same messages as the game's weights screen).

import { planSkillLevers, leverMoves } from '../core/points.js';

export function createLeverPlanner({ conn, cfg, getModel, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let busy = false;

  function suggest(m) {
    const cs = S.customState, p = S.player;
    if (!cs || !cs.weights || !cs.weights.skills || !p || !p.skills || !m) return null;
    const ad = m.skilling.getActivitiesData();
    if (!ad) return null;
    const h = m.valuation.hoursToMax(p, ad);
    const current = cs.weights.skills;
    const plan = planSkillLevers({ current, hoursLeft: h.per, free: cs.totalSkillCredits || 0, locked: cfg.leverLocks || {} });
    return { ...plan, current, hours: h.per, totalHours: h.total, moves: leverMoves(current, plan.target) };
  }

  async function apply(m) {
    if (busy) return;
    const sg = suggest(m);
    if (!sg || !sg.moves.length) { status('Skill points already match the plan.'); return; }
    busy = true;
    try {
      for (const mv of sg.moves) {
        await pace();
        status('Setting ' + mv.skillId + ' ' + mv.from + ' → ' + mv.to + '…');
        conn.send('set_skill_lever', { skillId: mv.skillId, newValue: mv.to });
      }
      await sleep(600);
      await conn.refreshCustomState().catch(() => {});
      const left = (suggest(m) || { moves: [] }).moves;
      status(left.length ? 'Some lever changes did not stick (' + left.map(x => x.skillId).join(', ') + ') — not enough credits?' : 'Skill points updated.', !!left.length);
      cfg.lastLeverApply = Date.now(); cfg.save();
    } finally { busy = false; }
  }

  return { suggest, apply, isBusy: () => busy };
}
