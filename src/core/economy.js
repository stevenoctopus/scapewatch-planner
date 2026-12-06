import { toolXPBonus, toolDurationReduction } from './rules.js';
// Item values, in hours of play, so every item a task gives or uses can be added to its value.
//
//  - Gold: 1 gold = 1 Alms XP when donated, so it is worth (1 / your gold per hour) hours while Alms is below 99.
//  - Processing inputs: each one lets a processing action give full XP instead of the Scrap half, so it is worth
//    the XP difference at that skill's best rate. Stock beyond what you'll use in the planning horizon is worth less.
//  - Food: worth what its raw input is worth (cooking it gave XP already); eaten food costs that much.
//  - Anything you haven't collected yet: + the collection-log value (once).
//  - Other items: no use value known yet (0), except their collection-log value.

const SCRAP_DIVISOR = 2;
// Gems give combat XP when used (game constant GEM_COMBAT_XP).
const GEM_XP = { feeble_gem: 1e3, dire_gem: 1e4, savage_gem: 25e3, fell_gem: 5e4, ancient_gem: 1e5, chaos_gem: 2e5 };

export function createEconomy({ items, skilling }) {
  items = items || {};

  /**
   * ctx: { p, ad (activitiesData), rates (xp/h by skill), goldPerHour, have(itemId), collected(itemId), logHours,
   *        recipe(skill, activityId), horizonHours, almsDone }
   */
  function context(ctx) {
    // Consumers of each item, from learned recipes (input → [{ skill, activity }]).
    const consumers = {};
    const producers = {};
    if (ctx.ad) for (const [skill, sd] of Object.entries(ctx.ad)) {
      if (sd.type !== 'processing') continue;
      for (const a of sd.activities || []) {
        const r = ctx.recipe && ctx.recipe(skill, a.id);
        if (!r || !r.input || r.input === 'scrap_loot') continue;
        (consumers[r.input] = consumers[r.input] || []).push({ skill, a, sd });
        const out = r.output || a.id;
        (producers[out] = producers[out] || []).push({ skill, a, input: r.input });
      }
    }
    const cache = {};
    const owned = id => { const u = ctx.p.unlocks || {}; return Object.values(u).some(b => b && typeof b === 'object' && b[id]); };
    const lvl = s => (ctx.p.skills && ctx.p.skills[s] && ctx.p.skills[s].level) || 1;

    function useValue(itemId, depth = 0) {
      let best = 0;
      for (const c of consumers[itemId] || []) {
        if ((c.a.level || 1) > lvl(c.skill) + 10) continue; // too far off to matter now
        if (!ctx.rates[c.skill]) continue;
        const r = skilling.activityRate(ctx.p, c.skill, { ...c.a, level: Math.min(c.a.level || 1, lvl(c.skill)) });
        if (!r) continue;
        const saved = r.xpPerProgress * (1 - 1 / SCRAP_DIVISOR) / ctx.rates[c.skill];
        if (saved > best) best = saved;
      }
      // Food: worth its raw ingredient.
      const it = items[itemId];
      if (it && it.healHP && depth < 2) for (const pr of producers[itemId] || []) best = Math.max(best, useValue(pr.input, depth + 1));
      // Saturation: if you already hold more than you'll use in the horizon, extra units are worth little.
      if (best > 0 && ctx.horizonHours && ctx.have) {
        const need = demandPerHour(itemId) * ctx.horizonHours;
        const have = ctx.have(itemId);
        if (need > 0 && have >= need) best *= Math.max(0.05, need / (have + 1));
      }
      return best;
    }

    // Rough: inputs used per hour of play = Σ consumers (share of play in that skill × actions per hour).
    function demandPerHour(itemId) {
      const n = Object.keys(ctx.ad || {}).length || 16;
      let d = 0;
      for (const c of consumers[itemId] || []) {
        if ((c.a.level || 1) > lvl(c.skill)) continue;
        const r = skilling.activityRate(ctx.p, c.skill, c.a);
        if (!r) continue;
        const unlocked = (c.sd.activities || []).filter(a => (a.level || 1) <= lvl(c.skill)).length || 1;
        d += (1 / n) * (1 / unlocked) * 3600 / r.secPerProgress;
      }
      return d;
    }

    // XP lamps: XP you choose where to put, so it goes to the slowest skill of its kind (combat lamps → combat skills).
    const COMBAT = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];
    function lampValue(itemId, it) {
      const combat = /combat/.test(itemId);
      let worst = Infinity;
      for (const [sk, r] of Object.entries(ctx.rates || {})) {
        if (!r || COMBAT.includes(sk) !== combat || sk === 'alms') continue;
        const xp = ctx.p.skills && ctx.p.skills[sk] && ctx.p.skills[sk].xp;
        if (xp >= (ctx.targetXp ? ctx.targetXp(sk) : 50e6)) continue;
        if (r < worst) worst = r;
      }
      // skill lamps give xpMultiplier × the chosen skill's level, so they're saved for a high level (~95)
      const xp = it.xpFlat || (it.xpMultiplier ? it.xpMultiplier * 95 + (it.allSkillBonus || 0) * 95 * 10 : 0);
      return isFinite(worst) ? xp / worst : 0;
    }

    // Unlocks: XP tools/lanterns/medallions/compasses give a known % XP bonus for the rest of the way, so they are
    // worth that % of the hours left in the skills they boost. Other unlock kinds use a small generic estimate.
    const TOOL = [0.005, 0.01, 0.015, 0.02, 0.025], CTOOL = [0.01, 0.02, 0.03, 0.04, 0.05], MEDAL = [0.0025, 0.005, 0.0075, 0.01, 0.0125];
    const COMBAT_SKILLS = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];
    function unlockValue(it, itemId) {
      if (ctx.unlockHours && itemId) { const v = ctx.unlockHours(itemId); if (v != null) return v; }
      const tier = Math.max(0, Math.min(4, it.tier || 0));
      const all = ctx.totalHoursLeft || 0, hl = ctx.hoursLeft || {};
      if (it.unlockType === 'tool') {
        if (it.unlockSkill === 'all_skills') return TOOL[tier] * all;
        // Worth the hours it saves in its skill over the best tool you already own there: its XP bonus, and for
        // skilling tools also shorter actions (quest tools, Q1, are +XP and 10% shorter actions).
        const sk = it.unlockSkill;
        const combatSk = COMBAT_SKILLS.includes(sk);
        const speed = x => (1 + toolXPBonus(x)) / (1 - (combatSk ? 0 : toolDurationReduction(x)));
        let have = 1;
        for (const [oid, o] of Object.entries(items)) if (o && o.unlockType === 'tool' && o.unlockSkill === sk && owned(oid)) have = Math.max(have, speed(o));
        const gain = speed(it) / have;
        const h = isFinite(hl[sk]) && hl[sk] > 0 ? hl[sk] : 0;
        return gain > 1 ? h * (1 - 1 / gain) : 0;
      }
      if (it.unlockType === 'medallion') return MEDAL[tier] * all;
      if (it.unlockType === 'compass') return 0.0025 * all;
      return (ctx.unlockShare || 0.0005) * all;
    }

    /** Hours one unit is worth, including demand from your planned crafts / brews (goals). */
    function value(itemId) {
      const b = baseValue(itemId);
      const goals = ctx.goals;
      if (!goals) return b;
      const have = id => (ctx.have ? ctx.have(id) : 0);
      let v = b;
      const g = goals[itemId];
      if (g && have(itemId) < g.need) v = Math.max(v, g.unit);
      // one step down the chain: an input of something a goal needs (ore for bars, herbs for unfinished potions)
      for (const [out, list] of Object.entries(producers)) {
        const go = goals[out];
        if (!go || have(out) >= go.need) continue;
        if (list.some(pr => pr.input === itemId)) v = Math.max(v, go.unit);
      }
      return v;
    }

    /** Hours one unit of this item is worth to you now (excluding the one-off collection-log bonus and goals). */
    function baseValue(itemId) {
      if (!itemId) return 0;
      if (itemId in cache) return cache[itemId];
      let v = 0;
      const it = items[itemId];
      const goldH = ctx.almsDone || !ctx.goldPerHour ? 0 : 1 / ctx.goldPerHour;
      if (itemId === 'gold') v = goldH;
      else if (it && (it.xpFlat || it.xpMultiplier)) v = lampValue(itemId, it);
      else if (GEM_XP[itemId]) v = lampValue(itemId + '_combat', { xpFlat: GEM_XP[itemId] });
      else {
        v = useValue(itemId);
        const pm = /^(.*)_potion_t(\d+)$/.exec(itemId);
        if (pm && items['unf_' + pm[1] + '_potion']) v = Math.max(v, useValue('unf_' + pm[1] + '_potion') + (ctx.goldPerHour ? 0 : 0) + 0.001 * (+pm[2] + 1));
        // Estimates for items with no known use:
        if (it && it.type === 'unlock' && !owned(itemId)) v = Math.max(v, unlockValue(it, itemId));
        else if (it && it.type === 'equipment' && ctx.gearUpgrade) v = Math.max(v, ctx.gearUpgrade(itemId) || 0);
        // Crafted items (e.g. arrows, missiles): worth what their materials cost, per item made.
        if (it && it.slot && ctx.craftCost) { const c = ctx.craftCost(itemId); if (c > 0) v = Math.max(v, c); }
        // Fallback: what it would sell for (lowest barter price), as gold.
        if (it && it.value) v = Math.max(v, it.value * (ctx.sellFactor != null ? ctx.sellFactor : 0.5) * goldH);
      }
      cache[itemId] = v;
      return v;
    }

    /** Value of receiving `qty` of an item, with `firstChance` = chance at least one arrives (for the log bonus). */
    // source: the log entry's section (a monster's taskId for its rare drops); '-' = not a log source (common loot).
    function gain(itemId, qty, firstChance = 1, source) {
      let v = qty * value(itemId);
      if (ctx.logHours && ctx.collected && source !== '-' && itemId && itemId !== 'gold' && !ctx.collected(itemId, source) && items[itemId]) v += Math.min(1, firstChance) * (typeof ctx.logHours === 'function' ? ctx.logHours(itemId, source) : ctx.logHours);
      return v;
    }

    return { value, baseValue, gain, useValue, demandPerHour, consumers, producers };
  }

  /** Expected items per kill from an encounter's loot table and rare drops: [{ itemId, perKill, oneIn }] */
  function lootPerKill(enc) {
    const out = [];
    if (!enc) return out;
    const tbl = enc.lootTable || [];
    const tot = tbl.reduce((s, e) => s + (e.weight || 0), 0);
    for (const e of tbl) {
      if (!e.itemId || !tot) continue;
      const q = Array.isArray(e.quantity) ? (e.quantity[0] + e.quantity[1]) / 2 : (e.quantity || 1);
      out.push({ itemId: e.itemId, perKill: (e.weight / tot) * q, oneIn: tot / e.weight });
    }
    for (const r of enc.rareDrops || []) if (r.oneInChance) out.push({ itemId: r.itemId, perKill: (r.quantity || 1) / r.oneInChance, oneIn: r.oneInChance, rare: true });
    return out;
  }

  return { context, lootPerKill };
}
