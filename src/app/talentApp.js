// Delve / Fortify talents, by the plan's own solve (core/sim/talentPlan.js; worked out in the solve's worker through
// app/simApp.js talents): where the free points go, and whether a re-spec pays. Nothing here estimates a node.
//
// When the tree changes:
//  - a new point (a Delve or Fortify level) goes on top of what is held, at once: allocating is free;
//  - a re-spec (3 reroll credits per refund) is weighed once each time the tree's skill passes a mark: the game's
//    tier levels (rules.js TIER_LEVELS: 10, 20, …, 90, 99) and the levels that open new nodes of the tree (its nodes'
//    requiresLevel: 100 and 110). Between two marks the tree only grows. It is also weighed once when the tool first
//    sees the tree, and when the owner presses "Weigh a re-spec now".
//  - a re-spec is made only when the solve says it pays: the finish with the tree kept (free points added) minus the
//    finish with the re-spec is more than its refunds × 3 credits × the plan's price of a credit (talentPlan.js).
// The owner, 8 Dec 2026: "The tool should know when best to respec talents … periods where you focus training
// fortify/delve and respec, then leave it alone until your next burst of training. or simply add new talents to a
// growing plan, instead of constant respecs". Before v0.51.20 the node values were estimates that shifted as the
// account moved, and the tool swapped back and forth on them, spending credits each time.
//
// Credits: the refunds of a re-spec are sent only when all of them can be paid above the reroll reserve
// (cfg.rerollReserve); otherwise the tree just grows (the plan's `grown`) and the re-spec is weighed again later.

import { R } from '../core/rules.js';
import { TALENT_TREES, TALENT_NOTES } from '../core/sim/talentPlan.js';
import { REFUND_CREDITS } from '../core/talents.js';

const KEY = 'swPlannerTalentMarks';

/** The levels at which a re-spec of `tree` is weighed: the tier levels and the tree's own node levels, ascending. */
export function talentMarks(tree) {
  const s = new Set(R.TIER_LEVELS.filter(l => l > 1));
  for (const n of (tree && tree.nodes) || []) if (n.requiresLevel > 1) s.add(n.requiresLevel);
  return [...s].sort((a, b) => a - b);
}
/** The last mark `level` has passed (0 before the first). */
export const markOf = (tree, level) => talentMarks(tree).filter(l => l <= level).pop() || 0;

export function createTalentApp({ win = null, conn, cfg, sim = () => null, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const ls = win && win.localStorage;
  // the mark each tree's re-spec was last weighed at ({ tree: level }); none yet: weighed at the first plan
  let weighedAt = {};
  try { weighedAt = (ls && JSON.parse(ls.getItem(KEY) || '{}')) || {}; } catch (e) { weighedAt = {}; }
  const save = () => { try { if (ls) ls.setItem(KEY, JSON.stringify(weighedAt)); } catch (e) { /* not kept */ } };
  // the owner's "Weigh a re-spec now": holds for the trees as they were at the press
  let forced = null;

  const levelOf = t => (S.player && S.player.skills && S.player.skills[t] && S.player.skills[t].level) || 1;
  const heldOf = t => (S.player && S.player.raidTrees && S.player.raidTrees[t] && S.player.raidTrees[t].allocated) || [];
  const treesSig = () => JSON.stringify(TALENT_TREES.map(t => [heldOf(t), levelOf(t)]));
  const due = (m, t) => (forced !== null && forced === treesSig()) || weighedAt[t] !== markOf(m.raidTrees[t], levelOf(t));

  /**
   * The plan for the trees as they are: { state: 'ready' | 'pending' | 'error', error, credits, creditHours, at, notes,
   * [tree]: { points, spent, due (a re-spec is weighed), refunds, allocations, grown, respec, weighed, gain, cost,
   * refundCredits, keepHours, respecHours, nodesById } }, or null without the game's trees or the solve.
   */
  function advise(m) {
    const p = S.player, s = sim();
    if (!p || !p.skills || !m || !m.raidTrees) return null;
    const trees = TALENT_TREES.filter(t => m.raidTrees[t]);
    const respec = {};
    for (const t of trees) respec[t] = due(m, t);
    const idle = trees.every(t => !respec[t] && levelOf(t) <= heldOf(t).length);
    // (nothing to place and no re-spec to weigh: no solve is asked for)
    const r = idle ? { state: 'ready', plan: { trees: {} }, creditHours: null, at: null } : (s && s.talents ? s.talents(respec) : null);
    if (!r) return null;
    const out = { state: r.state, error: r.error || null, credits: (S.customState && S.customState.rerollCredits) || p.rerollCredits || 0,
      creditHours: r.creditHours == null ? null : r.creditHours, at: r.at || null, notes: Object.values(TALENT_NOTES) };
    for (const t of trees) {
      const x = (r.state === 'ready' && r.plan.trees[t]) || {};
      out[t] = { points: levelOf(t), spent: heldOf(t).length, due: respec[t], refunds: x.refunds || [], allocations: x.allocations || [], grown: x.grown || [],
        respec: !!x.respec, weighed: !!x.weighed, gain: x.gain || 0, cost: x.cost || 0, refundCredits: x.credits || 0,
        keepHours: x.keepHours == null ? null : x.keepHours, respecHours: x.respecHours == null ? null : x.respecHours,
        nodesById: Object.fromEntries(m.raidTrees[t].nodes.map(n => [n.id, n])) };
    }
    return out;
  }

  // Sends the planned refunds/allocations. The game's reply type is unknown, so a change that is not confirmed in
  // raidTrees within talentConfirmMs is applied to our local copy and the run carries on; real trees replace it later.
  // Nothing is sent while the plan is still being solved (-> 0): overnight mode comes back when it is in.
  async function apply(m) {
    const a = advise(m);
    api.unconfirmed = 0;
    if (!a || a.state !== 'ready') return 0;
    let n = 0, unconfirmed = 0, credits = a.credits;
    const ms = cfg.talentConfirmMs || 3000;
    const has = (t, id) => { const tr = S.player && S.player.raidTrees && S.player.raidTrees[t]; return !!(tr && (tr.allocated || []).includes(id)); };
    const local = (t, id, want) => {
      const rt = S.player.raidTrees = S.player.raidTrees || {};
      const tr = rt[t] = { ...(rt[t] || {}) };
      const cur = (tr.allocated || []).filter(x => x !== id);
      tr.allocated = want ? cur.concat(id) : cur;
      if (conn.notify) conn.notify();
    };
    const step = async (t, id, type, msg, want) => {
      await pace(); status(msg + ' ' + t + ' talent ' + id + '…');
      conn.send(type, { tree: t, nodeId: id });
      try { await conn.waitFor(() => has(t, id) === want, ms, 'timeout'); }
      catch (e) { unconfirmed++; local(t, id, want); }
      n++;
    };
    const marks = {};
    for (const t of TALENT_TREES) {
      const r = a[t];
      if (!r) continue;
      marks[t] = markOf(m.raidTrees[t], r.points);
      // a re-spec is all of its refunds or none: the allocations after it count on every one of them
      const pays = r.refunds.length > 0 && credits - r.refunds.length * REFUND_CREDITS >= (cfg.rerollReserve || 0);
      if (r.refunds.length && !pays) {
        status('The ' + t + ' re-spec waits: its ' + (r.refunds.length * REFUND_CREDITS) + ' credits would go below the reroll reserve.');
        for (const id of r.grown) await step(t, id, 'allocate_talent', 'Allocating', true);
        delete marks[t]; // weighed again when the credits are there
        continue;
      }
      for (const id of r.refunds) { await step(t, id, 'refund_talent', 'Refunding', false); credits -= REFUND_CREDITS; }
      for (const id of r.allocations) await step(t, id, 'allocate_talent', 'Allocating', true);
    }
    // the re-specs weighed are settled for their marks (made or not); the press of the button is used up
    let moved = false;
    for (const t in marks) if (a[t].due && weighedAt[t] !== marks[t]) { weighedAt[t] = marks[t]; moved = true; }
    if (moved) save();
    forced = null;
    api.unconfirmed = unconfirmed;
    if (n) status('Talents updated (' + n + ' changes' + (unconfirmed ? ', ' + unconfirmed + ' not confirmed by the game yet' : '') + ').');
    return n;
  }

  /** The owner's "Weigh a re-spec now": the next plan weighs a re-spec of both trees as they are. */
  function weigh() { forced = treesSig(); }

  const api = { advise, apply, weigh, unconfirmed: 0 };

  return api;
}
