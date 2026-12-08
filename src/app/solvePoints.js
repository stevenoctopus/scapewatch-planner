// Applies the weight points of the solve of today's state (sim/levers.js; the snapshot's `levers`: { current,
// settings: [{ setting, share }], budget }) in the game: the skill levers of the shared pool and the task and monster
// weight levers of each skill's own pool. Same messages and pace as the Points table's Apply (app/leverPlanner.js;
// game.js sends set_skill_lever { skillId, newValue } and set_activity_lever { skillId, activityId, leverType:
// 'weight', newValue }, any jump at once: its reset sends newValue 0 directly).
//
//  - The setting applied is the one the solve plays on the most rows (its only one when it does not mix).
//  - Stale: the solve started from `current`. When the account's points have moved since (by hand, or by another
//    Apply), nothing is sent and a new solve is asked for.
//  - Order: lowerings first, by refund, so the credits are there for the raises (a pool's refunds pay its raises; the
//    setting is affordable from the pools the solve read: sim/levers.js affordable).
//  - A task or monster with no entry in the game's weights map cannot be moved (game.js: "the weights map is missing
//    this id"): it is left out and counted in `skipped`.
//  - Locked levers never appear: the solve holds them (simApp.js lockSpec).

import { settingOf, settingKey } from '../core/sim/levers.js';

// Automatic mode's use of the solve's weight points is paused (8 Dec 2026): the solve of today's state prices every
// requirement at today's rates. On an early account that puts nearly all of the price on Luck XP (400M needed at
// today's lucky chance, which the finished account makes about a thousand times faster), and the points follow it.
// The Plan tab's button still applies them when pressed. Set to true once the solve prices later work at later rates.
export const SOLVE_POINTS_AUTO = false;
import { leverCost, innerCost } from '../core/points.js';

/** The setting of the solve to apply: the one with the largest share of the rows; null with none. */
export function mainSetting(lv) {
  if (!lv || !lv.settings || !lv.settings.length) return null;
  return lv.settings.slice().sort((a, b) => b.share - a.share)[0];
}

/**
 * The lever changes from the live weights to the solve's setting.
 * Returns { moves: [{ kind: 'skill', skillId, from, to } | { kind: 'activity', skill, id, from, to }], skipped: n,
 * stale: bool, share }.
 */
export function solvePointMoves(lv, weights) {
  const main = mainSetting(lv);
  if (!main || !weights) return { moves: [], skipped: 0, stale: false, share: 0 };
  const live = settingOf(weights);
  if (settingKey(live) !== settingKey(lv.current || { skills: {}, acts: {} })) return { moves: [], skipped: 0, stale: true, share: main.share };
  const to = main.setting, skill = [], act = [];
  let skipped = 0;
  for (const k of Object.keys(to.skills || {})) {
    const a = live.skills[k] || 0, b = to.skills[k] || 0;
    if (a === b) continue;
    if (!(k in (weights.skills || {}))) { skipped++; continue; }
    skill.push({ kind: 'skill', skillId: k, from: a, to: b });
  }
  for (const [sk, list] of Object.entries(to.acts || {})) for (const [id, b0] of Object.entries(list || {})) {
    const a = (live.acts[sk] && live.acts[sk][id]) || 0, b = b0 || 0;
    if (a === b) continue;
    if (!((weights.activities || {})[sk] && weights.activities[sk][id])) { skipped++; continue; }
    act.push({ kind: 'activity', skill: sk, id, from: a, to: b });
  }
  skill.sort((x, y) => (leverCost(y.from) - leverCost(y.to)) - (leverCost(x.from) - leverCost(x.to)));
  act.sort((x, y) => (innerCost(y.from) - innerCost(y.to)) - (innerCost(x.from) - innerCost(x.to)));
  return { moves: [...skill, ...act], skipped, stale: false, share: main.share };
}

export function createSolvePoints({ conn, cfg, sim, status, sleep = ms => new Promise(r => setTimeout(r, ms)), autoReady = SOLVE_POINTS_AUTO }) {
  const S = conn.state;
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let busy = false;
  const levers = () => { const s = sim(), np = s && s.getNowPrices ? s.getNowPrices() : null; return (np && np.snap && np.snap.levers) || null; };
  const plan = () => solvePointMoves(levers(), S.customState && S.customState.weights);

  /** Sends the changes; resolves to how many were sent (0 when there is nothing to do). */
  async function apply() {
    if (busy) return 0;
    const pl = plan(), s = sim();
    if (pl.stale) { status('Your points changed since the solve; working them out again.'); if (s && s.requestNow) s.requestNow(); return 0; }
    if (!pl.moves.length) { status(levers() ? 'Weight points already match the solve.' : 'No solve of today\'s state yet.'); return 0; }
    busy = true;
    try {
      let n = 0;
      for (const mv of pl.moves) {
        await pace(); n++;
        const name = mv.kind === 'skill' ? mv.skillId : mv.skill + ' ' + mv.id;
        status('Setting ' + name + ' weight ' + mv.from + ' → ' + mv.to + '…');
        if (mv.kind === 'skill') conn.send('set_skill_lever', { skillId: mv.skillId, newValue: mv.to });
        else conn.send('set_activity_lever', { skillId: mv.skill, activityId: mv.id, leverType: 'weight', newValue: mv.to });
      }
      await sleep(600);
      await conn.refreshCustomState().catch(() => {});
      // what the game holds now against what was sent (the solve itself is redone from the new points)
      const live = settingOf((S.customState && S.customState.weights) || {});
      const left = pl.moves.filter(mv => (mv.kind === 'skill' ? live.skills[mv.skillId] || 0 : (live.acts[mv.skill] && live.acts[mv.skill][mv.id]) || 0) !== mv.to).length;
      status(left ? n + ' weight points sent; ' + left + ' did not take (the game refused them).' : 'Weight points set by the solve (' + n + ' changes).', !!left);
      cfg.lastSolvePoints = Date.now(); if (cfg.save) cfg.save();
      if (s && s.requestNow) s.requestNow();
      return n;
    } finally { busy = false; }
  }

  /**
   * Whether automatic mode goes by the solve's weight points (the setting is on and the solve of today's state runs).
   * While it does, automatic mode leaves the Points table's plan alone: two planners on the same pools would undo
   * each other.
   */
  const active = () => { const s = sim(); return autoReady && cfg.solvePoints !== false && !!(s && s.nowOn && s.nowOn()); };

  return { plan, apply, active, isBusy: () => busy, paused: !autoReady };
}
