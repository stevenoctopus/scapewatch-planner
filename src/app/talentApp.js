// Delve / Fortify talents: values every node in hours saved and plans the best allocation for your points. A re-spec
// (3 reroll credits per refund) is only advised when the better tree is worth more than the credits, and is only
// sent when the owner presses the button: overnight mode spends free points and never refunds.
//
// Node value (hours):
//  XP %  → that % of the hours left in what it boosts (global: all skills; skilling; combat; Slay; Delve; Fortify)
//  movement % → that % of the walking share of skilling time (~25%)
//  success / double gather / material save / action time → share of skilling time they speed up (estimates)
//  combat (effective level, min/max hit, crit, attack speed, corruption) → how much faster your combat training gets
//      with the node, measured with your planned gear on your Slay monsters, × remaining combat hours
//  food heal / barter panel XP → small fixed estimates

import { planTree } from '../core/talents.js';

export function createTalentApp({ conn, cfg, levers, gear, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let memo = { key: null, val: null };

  function advise(m) {
    const p = S.player;
    const sg = levers && levers.suggest(m);
    if (!p || !sg || !m.raidTrees) return null;
    const key = JSON.stringify([p.raidTrees, p.skills.delve, p.skills.fortify, Math.round(sg.totalPlan), (S.customState && S.customState.rerollCredits)]);
    if (memo.key === key) return memo.val;
    const H = sg.hours || {};
    const fin = x => (isFinite(x) ? x : 0);
    const leverSkills = Object.keys(sg.current || {}).filter(k => k !== 'quests' && k !== 'luck');
    const skillH = leverSkills.reduce((a, k) => a + fin(H[k]), 0);
    const all = fin(sg.totalPlan);
    const combatH = fin(sg.combatHours);
    const base = gear ? gear.valueWith(m, p) : null;
    const combatFrac = node => {
      if (!base) return 0;
      const tree = node.tree;
      const alloc = ((p.raidTrees && p.raidTrees[tree] && p.raidTrees[tree].allocated) || []).concat([node.id]);
      const p2 = { ...p, raidTrees: { ...(p.raidTrees || {}), [tree]: { ...((p.raidTrees || {})[tree] || {}), allocated: alloc } } };
      const w = gear.valueWith(m, p2);
      return w && w > base ? 1 - base / w : 0;
    };
    const nodeValue = n => {
      const v = n.value || 0;
      switch (n.effect) {
        case 'globalXpPct': return v / 100 * all;
        case 'skillingXpPct': return v / 100 * skillH;
        case 'combatXpPct': return v / 100 * combatH;
        case 'slayXpPct': return v / 100 * fin(H.slay);
        case 'delveXpPct': return v / 100 * fin(H.delve);
        case 'fortifyXpPct': return v / 100 * fin(H.fortify);
        case 'moveSpeedPct': return v / 100 * 0.25 * skillH;
        case 'successPct': return v / 100 * 0.5 * skillH;
        case 'doubleGatherPct': return v / 100 * 0.5 * skillH;
        case 'saveMaterialPct': return v / 100 * 0.15 * skillH;
        case 'actionTimeSec': return v / 8 * skillH;
        case 'foodHeal': return v * 0.5;
        case 'barterPanelXp': return v * 0.5;
        case 'corruptChancePct': return v / 100 * 4 * fin(H.slay);
        default: return combatFrac(n) * combatH; // effLevel, min/max hit, crit, attack speed
      }
    };
    const creditHours = (sg && sg.perTaskHours ? sg.perTaskHours / 2 : 0.01);
    const out = {};
    for (const t of ['delve', 'fortify']) {
      const tree = m.raidTrees[t];
      if (!tree) continue;
      const level = (p.skills[t] && p.skills[t].level) || 1;
      const allocated = (p.raidTrees && p.raidTrees[t] && p.raidTrees[t].allocated) || [];
      out[t] = planTree({ tree, allocated, level, nodeValue, creditHours });
      // the plan with no refund at all (a refund costs reroll credits): what the tool does on its own
      out[t].keepPlan = planTree({ tree, allocated, level, nodeValue, creditHours: Infinity });
      out[t].nodesById = Object.fromEntries(tree.nodes.map(n => [n.id, n]));
    }
    out.credits = (S.customState && S.customState.rerollCredits) || p.rerollCredits || 0;
    memo = { key, val: out };
    return out;
  }

  // Sends the planned refunds/allocations. The game's reply type is unknown, so a change that is not confirmed in
  // raidTrees within talentConfirmMs is applied to our local copy and the run carries on; real trees replace it later.
  // `auto` (overnight mode): free points only, never a refund. Each refund costs 3 reroll credits and the node values
  // behind a re-spec are estimates that shift as the account moves, so on its own the tool swapped back and forth and
  // kept spending credits (the owner, 8 Dec 2026). A re-spec is the owner's press of the button.
  async function apply(m, { auto = false } = {}) {
    const a = advise(m);
    api.unconfirmed = 0;
    if (!a) return 0;
    let n = 0, unconfirmed = 0;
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
    for (const t of ['delve', 'fortify']) {
      const r = a[t] && auto ? a[t].keepPlan : a[t];
      if (!r) continue;
      for (const id of r.refunds) {
        if (a.credits - n * 3 < 3 + (cfg.rerollReserve || 0)) break;
        await step(t, id, 'refund_talent', 'Refunding', false);
      }
      for (const id of r.allocations) await step(t, id, 'allocate_talent', 'Allocating', true);
    }
    memo.key = null;
    api.unconfirmed = unconfirmed;
    if (n) status('Talents updated (' + n + ' changes' + (unconfirmed ? ', ' + unconfirmed + ' not confirmed by the game yet' : '') + ').');
    return n;
  }

  const api = { advise, apply, unconfirmed: 0 };

  return api;
}
