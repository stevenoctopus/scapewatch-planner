// Crafting and gem upgrades.
// Recipes (733 of them: gear from bars/cloth/hides, and gem upgrades Feeble → Dire → … of each piece) live in the
// game's own code (EQUIPMENT_RECIPES), so they are read from the game script the page loads.
// A craft is recommended when what it gives is worth more than what it uses:
//  gives: faster combat training for the rest of the way (your best training value per second with the new item vs
//         without, applied to your remaining combat hours), crafting XP, and a new collection-log item;
//  uses:  its materials at their value (gems are worth the combat XP you'd get from using them instead).

export function createCrafting({ win, conn, cfg, planner, gear, levers, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let recipes = null, loading = null, memo = { key: null, val: null };

  function grabObject(text, key) {
    const i = text.indexOf(key + ':{');
    if (i < 0) return null;
    let j = i + key.length + 1, d = 0;
    for (; j < text.length; j++) { const c = text[j]; if (c === '{') d++; else if (c === '}') { d--; if (d === 0) { j++; break; } } }
    const src = text.slice(i + key.length + 1, j);
    if (!/^[\s\w{}[\]:,."'\-+!]*$/.test(src)) return null; // plain data only (no calls / functions)
    if (/\b(function|=>|new|this|window|document)\b/.test(src)) return null;
    return (new Function('return ' + src))();
  }

  function load() {
    if (recipes || loading) return loading;
    loading = (async () => {
      const html = await win.fetch('/', { credentials: 'same-origin' }).then(r => r.text());
      const m = /src="([^"]*game\.[^"]+\.js)"/.exec(html);
      if (!m) throw new Error('game script not found');
      const cacheKey = 'swPlanner.recipes.' + m[1];
      try { const c = win.localStorage.getItem(cacheKey); if (c) { recipes = JSON.parse(c); return recipes; } } catch (e) { /* ignore */ }
      const text = await win.fetch(m[1]).then(r => r.text());
      recipes = grabObject(text, 'EQUIPMENT_RECIPES') || {};
      try { for (const k of Object.keys(win.localStorage)) if (k.startsWith('swPlanner.recipes.')) win.localStorage.removeItem(k); win.localStorage.setItem(cacheKey, JSON.stringify(recipes)); } catch (e) { /* ignore */ }
      return recipes;
    })().catch(e => { loading = null; throw e; });
    return loading;
  }

  const qty = (p, id) => [].concat(p.bank || [], p.inventory || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);

  function advise(m) {
    if (!recipes) { load().catch(() => {}); return null; }
    const p = S.player;
    const ctx = planner.valueContext(m);
    const g = gear && gear.suggest(m);
    if (!p || !ctx || !g) return null;
    const key = JSON.stringify([(p.bank || []).map(b => b && [b.itemId, b.qty]), Object.values(p.skills).map(s => s.level)]);
    if (memo.key === key) return memo.val;
    const lv = levers && levers.suggest(m);
    const combatHours = (lv && lv.combatHours) || cfg.combatHoursGuess;
    const base = g.valuePerSec || 0;
    const out = [];
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      if (!it || !r.materials || r.requiresTrimmedCape) continue;
      if (qty(p, id) > 0) continue; // already own one
      if (!r.materials.every(x => qty(p, x.itemId) >= (x.qty || 1))) continue;
      let cost = 0;
      for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0);
      let gain = 0, faster = 0;
      if (it.slot) {
        const withIt = gear.planWith(m, [id]);
        if (withIt && base > 0 && withIt.valuePerSec > base) { faster = 1 - base / withIt.valuePerSec; gain += faster * combatHours; }
      }
      const sk = r.skill || (r.skills && r.skills[0]);
      if (r.xpPerCraft && sk && ctx.rates[sk]) gain += r.xpPerCraft / ctx.rates[sk];
      if (!ctx.o.collectedOf(id)) gain += cfg.logHours || 0;
      if (gain > cost) out.push({ id, name: it.name || id, skill: sk, gain, cost, faster, materials: r.materials });
    }
    out.sort((a, b) => (b.gain - b.cost) - (a.gain - a.cost));
    memo = { key, val: out.slice(0, 8) };
    return memo.val;
  }

  /**
   * Goals: crafts worth doing that you can't make yet. Their missing materials get demand: each unit is worth
   * (the craft's net gain ÷ units still missing), so tasks that produce them score higher until you have enough.
   * Chains are followed one level (e.g. bars for a weapon also create demand for the ore through Smith).
   */
  function goals(m) {
    if (!recipes) return [];
    const p = S.player;
    const ctx = planner.valueContext(m);
    const g = gear && gear.suggest(m);
    if (!p || !ctx || !g || !g.valuePerSec) return [];
    const lv = levers && levers.suggest(m);
    const combatHours = (lv && lv.combatHours) || cfg.combatHoursGuess;
    const out = [];
    const slots = {};
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      if (!it || !it.slot || !r.materials || r.requiresTrimmedCape || qty(p, id) > 0) continue;
      // only the next step: base item owned (for gem upgrades) or raw-material gear of your tier range
      const baseItem = r.materials.find(x => m.items[x.itemId] && m.items[x.itemId].slot);
      if (baseItem && qty(p, baseItem.itemId) < 1 && !Object.values(p.equipmentLoadouts || {}).some(lo => lo && Object.values(lo).includes(baseItem.itemId))) continue;
      const missing = r.materials.filter(x => qty(p, x.itemId) < (x.qty || 1)).map(x => ({ itemId: x.itemId, need: (x.qty || 1) - qty(p, x.itemId), total: x.qty || 1 }));
      if (!missing.length) continue;
      if (missing.some(x => x.itemId.endsWith('_gem') && !/^(feeble|dire)_gem$/.test(x.itemId))) continue; // far-off gems
      const w = gear.planWith(m, [id]);
      if (!w || !(w.valuePerSec > g.valuePerSec)) continue;
      const gain = (1 - g.valuePerSec / w.valuePerSec) * combatHours;
      let cost = 0;
      for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0);
      if (gain <= cost) continue;
      out.push({ id, name: it.name || id, slot: it.slot, gain, cost, missing });
    }
    out.sort((a, b) => (b.gain - b.cost) - (a.gain - a.cost));
    // keep the best goal per slot
    return out.filter(o => (slots[o.slot] ? false : (slots[o.slot] = true))).slice(0, 6);
  }

  function goalValues(m) {
    const gs = goals(m);
    const map = {};
    for (const gl of gs) {
      const units = gl.missing.reduce((a, x) => a + x.need, 0) || 1;
      const unit = (gl.gain - gl.cost) / units;
      for (const x of gl.missing) {
        const e = map[x.itemId] || (map[x.itemId] = { need: 0, unit: 0 });
        e.need += x.total; e.unit = Math.max(e.unit, unit);
      }
    }
    return { goals: gs, map };
  }

  async function apply(m, ids) {
    const list = (advise(m) || []).filter(x => !ids || ids.includes(x.id));
    let n = 0;
    for (const c of list) {
      if (!c.materials.every(x => qty(S.player, x.itemId) >= (x.qty || 1))) continue;
      await pace();
      status('Crafting ' + c.name + '…');
      conn.send('craft_equipment', { itemId: c.id, quantity: 1, skill: c.skill });
      n++;
    }
    memo.key = null;
    if (n) status('Crafted ' + n + ' item' + (n === 1 ? '' : 's') + '.');
    return n;
  }

  return { advise, apply, load, goals, goalValues };
}
