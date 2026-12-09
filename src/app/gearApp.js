// Combat setup: plans gear for your melee/range/magic loadouts and the loadout + XP toggle for each Slay monster,
// and applies them at a human pace with the game's own messages (equip_item, unequip_item, save_auto_loadout).

import { oldStepOff } from './oldSteps.js';
import { createGearPlanner } from '../core/gear.js';

export function createGearApp({ conn, cfg, planner, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let gp = null, gpModel = null, memo = { key: null, val: null }, lastWeightOf = null, lastHpCost = 1e-7, lastOpts = {};

  function targets(m) {
    const p = S.player, cs = S.customState || {};
    const tiers = (cs.slayData && cs.slayData.tierEncounters) || {};
    const ids = tiers[p.queueMaster || 'tier1'] || Object.keys(p.autoLoadouts || {});
    const slay = (p.skills.slay && p.skills.slay.level) || 1;
    const lev = ((cs.weights && cs.weights.activities && cs.weights.activities.slay) || {});
    return ids.filter(id => m.combat.encById[id] && (m.combat.encById[id].slayRequired || 1) <= slay)
      .map(id => ({ taskId: id, w: Math.pow(1.25, (lev[id] && lev[id].weight) || 0) }));
  }

  function suggest(m, force) {
    const p = S.player;
    if (!p || !p.equipmentLoadouts || !m || !m.combat) return null;
    const ctx = planner.valueContext(m);
    if (!ctx) return null;
    const key = JSON.stringify([p.equipmentLoadouts, p.autoLoadouts, (p.bank || []).filter(b => b && m.items[b.itemId] && m.items[b.itemId].slot).map(b => b.itemId), Object.values(p.skills).map(s => s.level), p.queueMaster, S.customState && S.customState.weights && S.customState.weights.activities && S.customState.weights.activities.slay]);
    if (!force && memo.key === key) return memo.val;
    if (gpModel !== m) { gp = createGearPlanner({ items: m.items, combat: m.combat }); gpModel = m; }
    const rates = ctx.rates || {};
    // Value of 1 XP: 1 / (XP per hour) so every skill's hours count the same; within each accuracy/strength pair
    // the lower one gets a bit more, so they level together (accuracy and max hit both drive kill speed).
    const PAIR = { strike: 'heft', heft: 'strike', sight: 'draw', draw: 'sight', focus: 'surge', surge: 'focus', dodge: 'defend', defend: 'dodge' };
    const lv = sk => (p.skills[sk] && p.skills[sk].level) || 1;
    const weightOf = sk => {
      const xp = (p.skills[sk] && p.skills[sk].xp) || 0;
      if (xp >= m.valuation.targetXp(sk) || !rates[sk]) return 0;
      const tilt = PAIR[sk] ? Math.max(0.5, Math.min(2, 1 + (lv(PAIR[sk]) - lv(sk)) / 10)) : 1;
      return tilt / rates[sk];
    };
    const t = targets(m);
    // food cost per HP healed, in the same units as weightOf (hours)
    const food = m.combat.foods(p)[0];
    const hpCost = food && ctx.econ ? Math.max(1e-7, ctx.econ.baseValue(food.itemId) / food.heal) : 1e-7; // what food costs to make (not goal demand)
    lastHpCost = hpCost;
    const taskKills = Math.round(((S.customState && S.customState.slayData && S.customState.slayData.baseQuantity) || 46) * 1.5);
    lastOpts = { hpCost, itemValue: id => ctx.econ.value(id), taskKills };
    const val = t.length ? { ...gp.plan(p, t, weightOf, lastOpts), targets: t, autoEnabled: p.autoLoadoutEnabled !== false } : null;
    memo = { key, val };
    return val;
  }

  async function apply(m) {
    if (oldStepOff(status)) return 0; // the old tool's logic: off until ported (app/oldSteps.js)
    const g = suggest(m, true);
    if (!g) return 0;
    let n = 0;
    const order = g.changes.slice().sort((a, b) => (a.slot === 'mainhand' ? -1 : 0) - (b.slot === 'mainhand' ? -1 : 0));
    for (const c of order) {
      await pace(); n++;
      status('Gear: ' + c.lid + ' ' + c.slot + ' → ' + (c.to || 'empty') + '…');
      if (c.to) conn.send('equip_item', { loadoutStyle: c.lid, slot: c.slot, itemId: c.to });
      else conn.send('unequip_item', { loadoutStyle: c.lid, slot: c.slot });
      const lo = S.player.equipmentLoadouts[c.lid] || (S.player.equipmentLoadouts[c.lid] = {});
      lo[c.slot] = c.to;
    }
    if (g.autoChanges.length && !g.autoEnabled) { await pace(); conn.send('toggle_auto_loadout', {}); S.player.autoLoadoutEnabled = true; n++; }
    for (const a of g.autoChanges) {
      await pace(); n++;
      status('Auto loadout: ' + a.taskId + ' → ' + a.to.loadoutStyle + ' / ' + a.to.xpToggle + '…');
      conn.send('save_auto_loadout', { mobTaskId: a.taskId, loadoutStyle: a.to.loadoutStyle, xpToggle: a.to.xpToggle });
      (S.player.autoLoadouts || (S.player.autoLoadouts = {}))[a.taskId] = { loadoutStyle: a.to.loadoutStyle, xpToggle: a.to.xpToggle };
    }
    memo.key = null;
    status(n ? 'Combat setup updated (' + n + ' changes).' : 'Combat setup already matches the plan.');
    return n;
  }

  /** Same plan, as if you also owned these items (to test a craft). */
  function planWith(m, extra) {
    const p = S.player, ctx = planner.valueContext(m);
    if (!gp || !ctx) return null;
    if (!lastWeightOf) suggest(m);
    const t = targets(m);
    if (!t.length || !lastWeightOf) return null;
    const pp = { ...p, bank: [...(p.bank || []), ...extra.map(id => ({ itemId: id, qty: 1 }))] };
    return gp.plan(pp, t, lastWeightOf, { ...lastOpts, extra });
  }

  /** Training value per second with the planned gear and per-monster choices, for a changed player (e.g. talents). */
  function valueWith(m, pOverride) {
    const g = suggest(m);
    if (!g || !lastWeightOf) return null;
    const p2 = { ...pOverride, equipmentLoadouts: { ...pOverride.equipmentLoadouts } };
    for (const [lid, b] of Object.entries(g.loadouts)) p2.equipmentLoadouts[lid] = b.set;
    let tot = 0, ws = 0;
    for (const t of g.targets) {
      const a = g.auto[t.taskId];
      ws += t.w;
      if (!a) continue;
      const f = m.combat.fight(p2, t.taskId, { loadoutId: a.loadoutStyle, xpToggle: a.xpToggle });
      if (!f || !f.safe) continue;
      tot += t.w * (Object.entries(f.xpPerKill).reduce((x, [sk, v]) => x + v * lastWeightOf(sk), 0) - lastHpCost * f.dmgPerKill) / f.secPerKill;
    }
    return ws ? tot / ws : null;
  }

  return { suggest, apply, planWith, valueWith };
}
