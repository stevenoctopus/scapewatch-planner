// Crafting and gem upgrades.
// Recipes (733 of them: gear from bars/cloth/hides, and gem upgrades Feeble → Dire → … of each piece) live in the
// game's own code (EQUIPMENT_RECIPES), so they are read from the game script the page loads.
// A craft is recommended when what it gives is worth more than what it uses:
//  gives: faster combat training for the rest of the way (your best training value per second with the new item vs
//         without, applied to your remaining combat hours), crafting XP, and a new collection-log item;
//  uses:  its materials at their value (gems are worth the combat XP you'd get from using them instead).

import { OLD_STEPS_OFF, oldStepOff } from './oldSteps.js';
import { grabObject } from '../core/gameScript.js';
import { craftsToMake, plannedCrafts, plannedAmmo, plannedGear } from '../core/craftHold.js';

export function createCrafting({ win, conn, cfg, planner, gear, levers, supplies, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let recipes = null, loading = null, memo = { key: null, val: null }, goalMemo = { key: null, val: [] };

  let finishing = null, whetBp = null, blueprintAlms = null;
  function load() {
    if (recipes || loading) return loading;
    loading = (async () => {
      const html = await win.fetch('/', { credentials: 'same-origin' }).then(r => r.text());
      const m = /src="([^"]*game\.[^"]+\.js)"/.exec(html);
      if (!m) throw new Error('game script not found');
      const cacheKey = 'swPlanner.recipes.' + m[1];
      try { const c = win.localStorage.getItem(cacheKey); if (c) { const o = JSON.parse(c); if (o && o.equipment && o.whetstoneBp) { recipes = o.equipment; finishing = o.finishing || []; whetBp = o.whetstoneBp; blueprintAlms = o.blueprintAlms || null; return recipes; } } } catch (e) { /* ignore */ }
      const text = await win.fetch(m[1]).then(r => r.text());
      recipes = grabObject(text, 'EQUIPMENT_RECIPES') || {};
      curveFed = false;
      finishing = grabObject(text, 'FINISHING_RECIPES') || [];
      whetBp = grabObject(text, '_WHETSTONE_BP_LEVEL') || {};
      blueprintAlms = grabObject(text, 'BLUEPRINT_ALMS_REQUIREMENTS') || null;
      try { for (const k of Object.keys(win.localStorage)) if (k.startsWith('swPlanner.recipes.')) win.localStorage.removeItem(k); win.localStorage.setItem(cacheKey, JSON.stringify({ equipment: recipes, finishing, whetstoneBp: whetBp, blueprintAlms })); } catch (e) { /* ignore */ }
      return recipes;
    })().catch(e => { loading = null; throw e; });
    return loading;
  }

  // Game rule (crafting panel): a tier needs the craft skill at TIER_LEVELS[tier]; tier 12 also a trimmed cape.
  const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 99, 99];
  // Whetstones also need whetstone blueprints 1..n (from the Alms Path at Alms 15/35/55/70/85) and that Alms level.
  const WHET_BP = { copper_whetstone: 1, tin_whetstone: 1, iron_whetstone: 2, aluminum_whetstone: 2, mithril_whetstone: 3, titanium_whetstone: 3, platinum_whetstone: 4, iridium_whetstone: 4, tungsten_whetstone: 5, obsidian_whetstone: 5, starfallen_whetstone: 5 };
  const BP_ALMS = [15, 35, 55, 70, 85];
  function whetOk(p, id) {
    const n = WHET_BP[id];
    if (!n && !/whetstone/.test(id)) return true;
    if (!n) return false; // chaos/god whetstones: endgame, not planned
    const bp = (p.unlocks && p.unlocks.blueprints) || {};
    const alms = (p.skills.alms && p.skills.alms.level) || 1;
    if (alms < BP_ALMS[n - 1]) return false;
    for (let i = 1; i <= n; i++) if (!bp['whetstone_blueprint_' + i]) return false;
    return true;
  }
  function levelOk(p, r, it, id) {
    if (id && !whetOk(p, id)) return false;
    const tier = (it && it.tier) || 0;
    const need = TIER_LEVELS[Math.min(12, tier)] || 1;
    const skills = r.skills || (r.skill ? [r.skill] : []);
    return skills.every(sk => ((p.skills[sk] && p.skills[sk].level) || 1) >= need) && (tier < 12 || skills.every(sk => p.capes && p.capes[sk] && p.capes[sk].trimmedCape));
  }

  // Owned anywhere: in the bank or bag, or equipped in one of your loadouts (equipping takes it out of the bank).
  // An upgrade replaces the item it was made from (Feeble Copper Axe ← Copper Axe), so owning the upgrade counts too.
  const has = (p, id) => qty(p, id) + bagQty(p, id) > 0 || [p.raidLoadout].concat(Object.values(p.equipmentLoadouts || {})).some(lo => lo && Object.values(lo).includes(id));
  let upgradesOf = null;
  const ownedAny = (p, id, depth = 0) => {
    if (has(p, id)) return true;
    if (!recipes || depth > 6) return false;
    if (!upgradesOf) { upgradesOf = {}; for (const [uid, r] of Object.entries(recipes)) for (const x of r.materials || []) if (recipes[x.itemId]) (upgradesOf[x.itemId] = upgradesOf[x.itemId] || []).push(uid); }
    return (upgradesOf[id] || []).some(u => ownedAny(p, u, depth + 1));
  };
  // Gem upgrades (a gear piece + a gem) aren't collection-log entries: yours never show up in the log after crafting.
  const isUpgrade = (m, r) => (r.materials || []).some(x => m.items[x.itemId] && m.items[x.itemId].slot);
  // Crafting uses what's in the bank (like the game's crafting panel); items still in your bag don't count until banked.
  const qty = (p, id) => (p.bank || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);
  const bagQty = (p, id) => (p.inventory || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);

  let curveFed = false;
  const feedCurve = m => { if (!curveFed && recipes && m && m.combatCurve) { m.combatCurve.setRecipes(recipes); curveFed = true; } };
  function advise(m) {
    if (!recipes) { load().catch(() => {}); return null; }
    feedCurve(m);
    const p = S.player;
    // With the plan's prices on (planner.livePricer(): the solve of today's state) the gear list is the plan's own:
    // the pieces its stage makes at once from the bank (snapshot stage.gear.now: the crafted pieces the account
    // lacks whose level is met and whose plain materials the bank holds; stages.js), one of each while the
    // materials go. Gem upgrades are not in the plan's model yet, so none is made.
    const pr = planner.livePricer ? planner.livePricer() : null, sg = pr && pr.snap && pr.snap.stage && pr.snap.stage.gear;
    if (p && sg && Array.isArray(sg.now)) {
      const left = {}, avail = id => (id in left ? left[id] : (left[id] = qty(p, id)));
      const open = id => { const r = recipes[id], it = m.items[id]; return r && it && r.materials && !r.requiresTrimmedCape && levelOk(p, r, it, id) ? r : null; };
      return plannedGear(sg.now, open, id => ownedAny(p, id), avail, (id, n) => { left[id] -= n; })
        .map(c => ({ ...c, name: (m.items[c.id] && m.items[c.id].name) || c.id, gain: 0, cost: 0, faster: 0, plan: true }));
    }
    const ctx = planner.valueContext(m);
    const g = gear && gear.suggest(m);
    if (!p || !ctx || !g) return null;
    const key = JSON.stringify([(p.bank || []).map(b => b && [b.itemId, b.qty]), Object.values(p.skills).map(s => s.level)]);
    if (memo.key === key) return memo.val;
    const lv = levers && levers.suggest(m);
    const combatHours = (lv && lv.combatHours) || cfg.combatHoursGuess;
    const base = g.valuePerSec || 0;
    const out = [];
    let checkedA = 0;
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      if (!it || !r.materials || r.requiresTrimmedCape) continue;
      if (!levelOk(p, r, it, id)) continue; // the game won't let you craft it yet
      if (ownedAny(p, id)) continue; // already own one (bank or equipped)
      if (!r.materials.every(x => qty(p, x.itemId) >= (x.qty || 1))) continue;
      let cost = 0;
      for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0);
      let gain = 0, faster = 0;
      if (it.slot && promising(m, p, id) && ++checkedA <= 12) {
        const withIt = gear.planWith(m, [id]);
        if (withIt && base > 0 && withIt.valuePerSec > base) { faster = 1 - base / withIt.valuePerSec; gain += faster * combatHours; }
      }
      const sk = r.skill || (r.skills && r.skills[0]);
      if (r.xpPerCraft && sk && ctx.rates[sk]) gain += r.xpPerCraft / ctx.rates[sk];
      if (!isUpgrade(m, r) && !ctx.o.collectedOf(id)) gain += ctx.o.logCost ? ctx.o.logCost(id) : (cfg.logHours || 0);
      if (gain > cost) out.push({ id, name: it.name || id, skill: sk, gain, cost, faster, materials: r.materials });
    }
    // Best first, and only what your materials cover together: crafts that need the same bars/thread compete, so a
    // lower one is dropped once the better ones have used what it needs.
    out.sort((a, b) => (b.gain - b.cost) - (a.gain - a.cost));
    const left = {};
    const take = [];
    for (const c of out) {
      if (!c.materials.every(x => (left[x.itemId] ?? qty(p, x.itemId)) >= (x.qty || 1))) continue;
      for (const x of c.materials) left[x.itemId] = (left[x.itemId] ?? qty(p, x.itemId)) - (x.qty || 1);
      take.push(c);
    }
    memo = { key, val: take.slice(0, 8) };
    return memo.val;
  }

  /**
   * Goals: crafts worth doing that you can't make yet. Their missing materials get demand: each unit is worth
   * (the craft's net gain ÷ units still missing), so tasks that produce them score higher until you have enough.
   * Chains are followed one level (e.g. bars for a weapon also create demand for the ore through Smith).
   */
  // Quick filter before the expensive gear check: the item must beat what you own for that slot on its family's
  // attack/strength/defence stats.
  const FAM_STATS = { melee: ['stabAttack', 'slashAttack', 'crushAttack', 'meleeStrength'], range: ['rangeAttack', 'rangeStrength'], magic: ['magicAttack', 'magicStrength'] };
  const DEF = ['stabDefense', 'slashDefense', 'crushDefense', 'rangeDefense', 'magicDefense'];
  function promising(m, p, id) {
    const it = m.items[id];
    const sum = x => Object.values(FAM_STATS).reduce((best, ks) => Math.max(best, ks.reduce((a, k) => a + (x[k] || 0), 0)), 0) + DEF.reduce((a, k) => a + (x[k] || 0), 0) * 0.3;
    let bestOwned = -Infinity;
    for (const b of p.bank || []) { const o = b && m.items[b.itemId]; if (o && o.slot === it.slot && b.qty > 0) bestOwned = Math.max(bestOwned, sum(o)); }
    for (const lo of Object.values(p.equipmentLoadouts || {})) { const o = lo && m.items[lo[it.slot]]; if (o) bestOwned = Math.max(bestOwned, sum(o)); }
    return sum(it) > bestOwned;
  }

  function goals(m) {
    if (!recipes) return [];
    const p = S.player;
    const gk = p && JSON.stringify([(p.bank || []).map(b => b && b.itemId + ':' + b.qty), Object.values(p.skills || {}).map(s => s.level), p.equipmentLoadouts]);
    if (gk && goalMemo.key === gk) return goalMemo.val;
    const res = goalsRaw(m);
    goalMemo = { key: gk, val: res };
    return res;
  }

  function goalsRaw(m) {
    const p = S.player;
    const ctx = planner.valueContext(m);
    const g = gear && gear.suggest(m);
    if (!p || !ctx || !g || !g.valuePerSec) return [];
    const lv = levers && levers.suggest(m);
    const combatHours = (lv && lv.combatHours) || cfg.combatHoursGuess;
    const out = [];
    const slots = {};
    let checked = 0;
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      if (!it || !it.slot || !r.materials || r.requiresTrimmedCape || ownedAny(p, id)) continue;
      if (!levelOk(p, r, it, id)) continue;
      // only the next step: base item owned (for gem upgrades) or raw-material gear of your tier range
      const baseItem = r.materials.find(x => m.items[x.itemId] && m.items[x.itemId].slot);
      if (baseItem && qty(p, baseItem.itemId) < 1 && !Object.values(p.equipmentLoadouts || {}).some(lo => lo && Object.values(lo).includes(baseItem.itemId))) continue;
      const missing = r.materials.filter(x => qty(p, x.itemId) < (x.qty || 1)).map(x => ({ itemId: x.itemId, need: (x.qty || 1) - qty(p, x.itemId), total: x.qty || 1 }));
      if (!missing.length) continue;
      if (missing.some(x => x.itemId.endsWith('_gem') && !/^(feeble|dire)_gem$/.test(x.itemId))) continue; // far-off gems
      if (!promising(m, p, id)) continue;
      if (++checked > 12) break;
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
    let n = 0;
    const skip = new Set();
    for (let round = 0; round < 20; round++) {
      memo.key = null;
      // re-check after every craft: what's worth crafting changes as materials are used and items are made
      // (only the plan's own pieces while the old steps are off: app/oldSteps.js)
      const c = (advise(m) || []).filter(x => !OLD_STEPS_OFF || x.plan).find(x => (!ids || ids.includes(x.id)) && !skip.has(x.id) && x.materials.every(y => qty(S.player, y.itemId) >= (y.qty || 1)));
      if (!c) break;
      await pace();
      status('Crafting ' + c.name + '…');
      let reply = null;
      const off = conn.onMessage((type, d) => { if (type === 'craft_result' || type === 'craft_rejected') reply = { type, d }; });
      conn.send('craft_equipment', { itemId: c.id, quantity: 1, skill: c.skill });
      try { await conn.waitFor(() => reply, 10000, 'no answer'); } catch (e) { /* look at the bank below */ } finally { if (typeof off === 'function') off(); }
      if (reply && reply.type === 'craft_rejected') { status('The game refused to craft ' + c.name + ': ' + ((reply.d && reply.d.reason) || 'no reason given') + '.', true); skip.add(c.id); continue; }
      if (!reply) { await sleep(1500); if (qty(S.player, c.id) < 1) { skip.add(c.id); continue; } } // no answer and nothing made: move on
      else if (!(reply.d && (reply.d.bank || reply.d.bankDelta))) {
        // keep our copy of the bank right even if the game doesn't send a bank update
        const bank = S.player.bank || (S.player.bank = []);
        for (const x of c.materials) { const b = bank.find(e => e && e.itemId === x.itemId); if (b) b.qty = Math.max(0, (b.qty || 0) - (x.qty || 1)); }
        const have = bank.find(e => e && e.itemId === c.id);
        if (have) have.qty = (have.qty || 0) + 1; else bank.push({ itemId: c.id, qty: 1 });
      }
      skip.add(c.id); // one of each per run
      goalMemo.key = null; resMemo.key = null;
      n++;
      await sleep(800);
    }
    memo.key = null;
    if (n) status('Crafted ' + n + ' item' + (n === 1 ? '' : 's') + '.');
    return n;
  }

  // Value of one crafted item = its materials' value ÷ how many one craft makes (ammo comes in batches).
  let costDepth = 0;
  function craftCost(m, id) {
    const r = recipes && recipes[id];
    const it = m.items[id];
    if (!r || !r.materials || costDepth > 2) return 0;
    const ctx = planner.valueContext(m);
    if (!ctx) return 0;
    costDepth++;
    try { return r.materials.reduce((a, x) => a + (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0), 0) / ((it && it.batchSize) || 1); } finally { costDepth--; }
  }

  /**
   * Materials kept back for everything they're still needed for, for the rest of the game:
   *  - gear goals and the one-off crafts suggested above;
   *  - the collection log: one of every craftable item you haven't collected and can't craft yet (higher tiers,
   *    whetstones waiting on blueprints, …) — so bars of a tier you'll need later aren't used up now;
   *  - potions: ore and bars for every potion tier you'll finish, for all remaining combat, spread over the Brew
   *    levels where each tier is the best one, and capped by the unfinished potions Brew will make;
   *  - tasks that use the item as an input (processing), for all the XP those skills still need to reach max.
   * Returns { units: {itemId: n}, why: {itemId: {source: n}} }.
   */
  let resMemo = { key: null, at: 0, val: null };
  function reservations(m) {
    if (!recipes) return null;
    const p = S.player;
    const ctx = planner.valueContext(m);
    if (!p || !ctx) return null;
    const key = JSON.stringify([(p.bank || []).length, Object.values(p.skills || {}).map(s => s.level)]);
    if (resMemo.key === key && Date.now() - resMemo.at < 60000) return resMemo.val;
    const units = {}, why = {};
    const add = (id, n, src) => { n = Math.ceil(n); if (!id || id === 'gold' || !(n > 0)) return; units[id] = (units[id] || 0) + n; const w = why[id] || (why[id] = {}); w[src] = (w[src] || 0) + n; };
    const plainMat = id => { const mi = m.items[id]; return mi && !mi.slot; };

    for (const [id, e] of Object.entries(goalValues(m).map || {})) add(id, e.need, 'gear goals');
    for (const c of advise(m) || []) for (const x of c.materials) add(x.itemId, x.qty || 1, 'planned crafts');

    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      if (!it || isUpgrade(m, r) || ctx.o.collectedOf(id) || ownedAny(p, id) || levelOk(p, r, it, id)) continue;
      const mats = [].concat(r.materials || [], (r.materialsBySkill && r.materialsBySkill[r.skill]) || []);
      for (const x of mats) if (plainMat(x.itemId)) add(x.itemId, x.qty || 1, 'collection log');
    }

    const pl = supplies && supplies.potionPlan && supplies.potionPlan(m);
    if (pl && finishing && finishing.length) {
      const xpT = (m.xpTable && m.xpTable.xpForLevel) || {};
      const xpAt = lv => xpT[lv] || 0;
      const brew = p.skills.brew || {};
      const xpNow = brew.xp || 0, xpEnd = m.valuation.targetXp('brew');
      const span = Math.max(1, xpEnd - xpNow);
      const bad = (ctx.ad && ctx.ad.brew && ctx.ad.brew.activities) || [];
      let unfPerHour = 0;
      for (const a of bad) { if ((a.level || 1) > (brew.level || 1)) continue; const r = m.skilling.activityRate(p, 'brew', a); if (r && r.secPerProgress) unfPerHour = Math.max(unfPerHour, 3600 / r.secPerProgress); }
      // unfinished potions are brewed one style at a time: melee, ranged, magic, defensive, movement
      const unfTypes = 5;
      const brewHours = (ctx.o.hoursLeft && ctx.o.hoursLeft.brew) || 0;
      const charges = t => (t <= 3 ? 100 : t <= 7 ? 50 : 25);
      // Every combat style has to reach 99, so the attack potions are spread over melee, ranged and magic (a third
      // of the fighting each); defence potions over all of it.
      const lines = [];
      for (const x of Object.values(pl.slots)) {
        if (x.recipe.style === 'defensive') lines.push({ x, style: 'defensive', share: 1 });
        else for (const st of ['melee', 'ranged', 'magic']) lines.push({ x, style: st, share: 1 / 3 });
      }
      for (const { x, style, share } of lines) {
        const line = finishing.filter(f => f.style === style && f.tier <= 10).sort((a, b) => a.tier - b.tier);
        for (let i = 0; i < line.length; i++) {
          const f = line[i];
          const lo = TIER_LEVELS[f.tier] || 1, hi = i + 1 < line.length ? TIER_LEVELS[line[i + 1].tier] : 100;
          let window;
          if ((brew.level || 1) >= 99) window = i === line.length - 1 ? 1 : 0;
          else window = Math.max(0, Math.min(hi >= 100 ? xpEnd : xpAt(hi), xpEnd) - Math.max(xpAt(lo), xpNow)) / span;
          if (!(window > 0)) continue;
          const pots = x.potsPerHour * charges(x.recipe.tier) / charges(f.tier);
          const unfCap = ctx.o.have(f.unfPotionId) + brewHours * unfPerHour / unfTypes * window;
          const need = Math.min(pots * pl.combatLeft * share * window, unfCap) - ctx.o.have(f.resultId);
          add(f.rawId, need, 'potions'); add(f.procId, need, 'potions');
        }
      }
    }

    // Task inputs for the whole game: each processing skill still has (50M − your XP) to go. That XP is split over its
    // activities by level band (an activity is the newest one from its level until the next one unlocks; activities
    // unlocked at the same level share their band), and each input gives one action's XP. Inputs come from recipes
    // you've seen, otherwise from the game's potion recipes (ore → bar, essence → charged essence, …) or raw_<food>.
    {
      const xpT = (m.xpTable && m.xpTable.xpForLevel) || {};
      const xpAt = lv => xpT[lv] || 0;
      const finIn = {};
      for (const f of finishing || []) if (f.procId && f.rawId) finIn[f.procId] = f.rawId;
      for (const [sk, sd] of Object.entries(ctx.ad || {})) {
        if (!sd || sd.type !== 'processing') continue;
        const acts = sd.activities || [];
        const xpNow = (p.skills[sk] && p.skills[sk].xp) || 0, xpEnd = m.valuation.targetXp(sk);
        if (xpNow >= xpEnd) continue;
        const levels = [...new Set(acts.map(a => a.level || 1))].sort((a, b) => a - b);
        for (const a of acts) {
          const rec = ctx.o.recipe && ctx.o.recipe(sk, a.id);
          const input = (rec && rec.input) || finIn[a.id] || (m.items['raw_' + a.id] ? 'raw_' + a.id : null);
          if (!input || input === 'scrap_loot' || input === 'gold') continue;
          const lo = a.level || 1, nx = levels.find(l => l > lo);
          const band = Math.max(0, Math.min(nx ? xpAt(nx) : xpEnd, xpEnd) - Math.max(xpAt(lo), xpNow));
          if (!(band > 0)) continue;
          const same = acts.filter(x => (x.level || 1) === lo).length || 1;
          const r = m.skilling.activityRate(p, sk, { ...a, level: Math.min(lo, (p.skills[sk] && p.skills[sk].level) || 1) });
          const xpEach = (r && r.xpPerProgress) || a.successXP;
          if (!(xpEach > 0)) continue;
          add(input, band / same / xpEach, 'tasks that use it');
        }
      }
    }

    resMemo = { key, at: Date.now(), val: { units, why } };
    return resMemo.val;
  }

  /**
   * Crafting for XP: every Smith/Craft/Imbue recipe pays XP per craft (about 2 XP per bar or strip). Spare materials
   * are crafted when that XP is worth more than the materials (valued with goals, so bars a gear goal needs stay
   * expensive). Materials that gear goals or the one-off crafts above still need are kept back. Ammo recipes come
   * first, since the arrows are also used; the rest becomes spare gear in the bank (the game has no bank limit).
   */
  function xpCrafts(m) {
    if (!recipes) { load().catch(() => {}); return null; }
    const p = S.player;
    const ctx = planner.valueContext(m);
    if (!p || !ctx) return null;
    const rs = reservations(m) || { units: {} };
    const left = {};
    const avail = id => (id in left ? left[id] : (left[id] = qty(p, id) - (rs.units[id] || 0)));
    const out = [];
    // Collection log first: one of every item you can craft now and haven't collected (it needs one of each anyway).
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      if (!it || !r.materials || r.materialsBySkill || r.requiresTrimmedCape || !r.skill) continue;
      if (ctx.o.collectedOf(id) || ownedAny(p, id) || !levelOk(p, r, it, id)) continue;
      if (r.materials.some(x => { const mi = m.items[x.itemId]; return !mi || mi.slot || /_gem$/.test(x.itemId); })) continue;
      if (!r.materials.every(x => avail(x.itemId) >= (x.qty || 1))) continue;
      for (const x of r.materials) left[x.itemId] -= (x.qty || 1);
      out.push({ id, name: it.name || id, skill: r.skill, count: 1, xp: r.xpPerCraft || 0, materials: r.materials, net: 0, log: true, hold: false });
    }
    const cands = [];
    // With the plan's prices on (planner.livePricer(): the solve of today's state) the crafts for XP alone are the
    // plan's own: the recipes its split crafts (snapshot xpCrafts), each as many times as the split makes it over
    // its hours, from what the bank holds now (a craft is instant, so the ones the bank covers can be made at any
    // time; materials the plan keeps for something else are outside its count). Ammunition is the plan's too: the
    // pieces its fights and dungeon runs fire that it makes as it goes (snapshot ammoMade), in whole crafts.
    const pr = planner.livePricer ? planner.livePricer() : null;
    const planned = pr && pr.snap && Array.isArray(pr.snap.xpCrafts) ? pr.snap.xpCrafts : null;
    const plannedAmmoList = planned && Array.isArray(pr.snap.ammoMade) ? pr.snap.ammoMade : null;
    if (planned) {
      const open = (id, skill) => {
        const r = recipes[id], it = m.items[id];
        if (!r || !it || !r.materials || r.materialsBySkill || r.requiresTrimmedCape || r.skill !== skill || !levelOk(p, r, it, id)) return null;
        return r.materials.some(x => { const mi = m.items[x.itemId]; return !mi || mi.slot || /_gem$/.test(x.itemId); }) ? null : r;
      };
      // (ammunition first: it is fired, and the crafts for XP alone take what is left)
      const ammoOpen = id => { const r = recipes[id]; return r && r.skill ? open(id, r.skill) && r : null; };
      if (plannedAmmoList) for (const c of plannedAmmo(plannedAmmoList, ammoOpen, id => (m.items[id] && m.items[id].batchSize) || 1, avail, (id, n) => { left[id] -= n; })) out.push({ ...c, name: (m.items[c.id] && m.items[c.id].name) || c.id, net: 0, plan: true });
      for (const c of plannedCrafts(planned, open, avail, (id, n) => { left[id] -= n; }, pr.snap.prices || {})) out.push({ ...c, name: (m.items[c.id] && m.items[c.id].name) || c.id, net: c.count * c.each, plan: true });
    }
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      const sk = r.skill;
      if (!it || !(r.xpPerCraft > 0) || !r.materials || r.materialsBySkill || r.requiresTrimmedCape || !sk) continue;
      // (with the plan's prices on only ammunition is chosen here, and only when the snapshot does not list its own)
      if (planned && (plannedAmmoList || !((it.batchSize || 1) > 1 || it.slot === 'ammo'))) continue;
      if (((p.skills[sk] && p.skills[sk].xp) || 0) >= m.valuation.targetXp(sk) || !ctx.rates[sk]) continue;
      if (!levelOk(p, r, it, id)) continue;
      if (r.materials.some(x => { const mi = m.items[x.itemId]; return !mi || mi.slot || /_gem$/.test(x.itemId); })) continue; // never use up gear or gems
      let cost = 0;
      for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.value(x.itemId) || 0);
      const units = r.materials.reduce((a, x) => a + (x.qty || 1), 0);
      const ammo = (it.batchSize || 1) > 1 || it.slot === 'ammo';
      const outVal = ammo ? (it.batchSize || 1) * (ctx.econ.baseValue(id) || 0) : 0;
      const gain = r.xpPerCraft / ctx.rates[sk] + outVal;
      if (gain <= cost) continue;
      cands.push({ id, r, sk, ammo, gain, cost, per: (gain - cost) / units });
    }
    // ammo first, then best net value per material; bigger items first among equals (fewer crafts)
    cands.sort((a, b) => (b.ammo - a.ammo) || (b.per - a.per) || (b.r.xpPerCraft - a.r.xpPerCraft));
    for (const c of cands) {
      const n = Math.min(1000, ...c.r.materials.map(x => Math.floor(avail(x.itemId) / (x.qty || 1))));
      // wait for a batch of at least 10 materials, so a task that is making them isn't followed by 1–2 crafts each time
      if (!(n > 0) || n * c.r.materials.reduce((a, x) => a + (x.qty || 1), 0) < 10) continue;
      for (const x of c.r.materials) left[x.itemId] -= n * (x.qty || 1);
      // (ammunition is made to be fired: never held)
      out.push({ id: c.id, name: m.items[c.id].name || c.id, skill: c.sk, count: n, xp: n * c.r.xpPerCraft, materials: c.r.materials, net: n * (c.gain - c.cost), each: c.gain - c.cost, ...(c.ammo ? { hold: false } : {}) });
    }
    // Materials are held inside a level (core/craftHold.js): the crafts for XP alone are made only as far as they
    // reach a level, so a Barter panel's sell row can still be supplied from what is held (cfg.holdCraftMaterials).
    if (cfg.holdCraftMaterials === false) return out;
    return craftsToMake(out, p.skills, m.xpTable && m.xpTable.xpForLevel).map(c => (c.each != null ? { ...c, net: c.count * c.each } : c));
  }

  // One craft order: c = { id, name, skill, count, materials }. Sends it, waits for the game's answer and, when the
  // answer carries no bank, books the materials used and the pieces made in the bank held here. False when refused
  // (no answer in time counts as sent: the caller reads the bank).
  async function craftSend(m, c, what) {
    status('Crafting ' + c.count + '× ' + c.name + ' ' + what + '…');
    let reply = null;
    const off = conn.onMessage((type, d) => { if (type === 'craft_result' || type === 'craft_rejected') reply = { type, d }; });
    conn.send('craft_equipment', { itemId: c.id, quantity: c.count, skill: c.skill });
    try { await conn.waitFor(() => reply, 15000, 'no answer'); } catch (e) { /* check the bank below */ } finally { if (typeof off === 'function') off(); }
    if (reply && reply.type === 'craft_rejected') { status('The game refused to craft ' + c.name + ': ' + ((reply.d && reply.d.reason) || 'no reason given') + '.', true); return false; }
    if (reply && !(reply.d && (reply.d.bank || reply.d.bankDelta))) {
      const bank = S.player.bank || (S.player.bank = []);
      for (const x of c.materials) { const b = bank.find(e => e && e.itemId === x.itemId); if (b) b.qty = Math.max(0, (b.qty || 0) - c.count * (x.qty || 1)); }
      const made = c.count * ((m.items[c.id] && m.items[c.id].batchSize) || 1);
      const have = bank.find(e => e && e.itemId === c.id);
      if (have) have.qty = (have.qty || 0) + made; else bank.push({ itemId: c.id, qty: made });
    }
    memo.key = null; goalMemo.key = null; resMemo.key = null;
    return true;
  }

  /**
   * What a Barter panel's sell row can be supplied with (app/barterPanel.js): piece `id` when it can be crafted now
   * from plain materials (no gear or gem is used up), with the crafts the bank's materials cover beyond what gear
   * goals and planned crafts keep back. -> { id, name, skill, materials, xp (per craft), max, cost (hours a craft
   * costs: its materials at their value less its XP at the skill's rate) } or null.
   */
  function craftable(m, id) {
    if (!recipes) { load().catch(() => {}); return null; }
    const p = S.player, r = recipes[id], it = m.items[id];
    const ctx = planner.valueContext(m);
    if (!p || !ctx || !r || !it || !r.materials || !r.materials.length || r.materialsBySkill || r.requiresTrimmedCape || !r.skill) return null;
    if (!levelOk(p, r, it, id)) return null;
    if (r.materials.some(x => { const mi = m.items[x.itemId]; return !mi || mi.slot || /_gem$/.test(x.itemId); })) return null;
    const rs = reservations(m) || { units: {} };
    const max = Math.min(...r.materials.map(x => Math.floor(Math.max(0, qty(p, x.itemId) - (rs.units[x.itemId] || 0)) / (x.qty || 1))));
    let cost = 0;
    for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.value(x.itemId) || 0);
    if (r.xpPerCraft > 0 && ctx.rates[r.skill] && ((p.skills[r.skill] && p.skills[r.skill].xp) || 0) < m.valuation.targetXp(r.skill)) cost -= r.xpPerCraft / ctx.rates[r.skill];
    return { id, name: it.name || id, skill: r.skill, materials: r.materials, xp: r.xpPerCraft || 0, max: Math.max(0, max), cost };
  }
  /**
   * The game's recipe of piece `id` when it can be crafted now from plain materials (no valuation: the plan's panel
   * step prices the craft itself): { id, name, skill, materials } or null (also while the recipes are loading).
   */
  function recipeOf(m, id) {
    if (!recipes) { load().catch(() => {}); return null; }
    const p = S.player, r = recipes[id], it = m.items && m.items[id];
    if (!p || !r || !it || !r.materials || !r.materials.length || r.materialsBySkill || r.requiresTrimmedCape || !r.skill) return null;
    if (!levelOk(p, r, it, id)) return null;
    if (r.materials.some(x => { const mi = m.items[x.itemId]; return !mi || mi.slot || /_gem$/.test(x.itemId); })) return null;
    return { id, name: it.name || id, skill: r.skill, materials: r.materials };
  }
  /** Craft `count` of c (craftable's) for a sale. True when the game made them. */
  const craftFor = (m, c, count, what) => craftSend(m, { ...c, count }, what);

  async function applyXpCrafts(m) {
    let n = 0;
    const skip = new Set();
    for (let round = 0; round < 30; round++) {
      resMemo.key = null;
      const c = (xpCrafts(m) || []).filter(x => !OLD_STEPS_OFF || x.plan).find(x => !skip.has(x.id) && x.materials.every(y => qty(S.player, y.itemId) >= x.count * (y.qty || 1)));
      if (!c) break;
      skip.add(c.id);
      await pace();
      if (!(await craftSend(m, c, 'for ' + c.skill + ' XP'))) continue;
      n++;
      await sleep(800);
    }
    resMemo.key = null;
    return n;
  }

  /**
   * Scrapping gem upgrades: destroys an upgraded weapon and gives back the gems used on it, for gold (100 / 250 / 500 /
   * 1,000 / 5,000 by how many gem tiers it has). Worth it for an upgrade you've outgrown (not equipped, and you own a
   * better weapon for that slot) when the gems are worth more than the gold, and for moving a gem into the same
   * weapon one tier up when that one is craftable except for the gem.
   */
  const GEM_ORDER = ['feeble_gem', 'dire_gem', 'savage_gem', 'fell_gem', 'ancient_gem'];
  const SCRAP_COST = [0, 100, 250, 500, 1000, 5000];
  function scrapPlan(m) {
    if (!recipes) return [];
    const p = S.player;
    const ctx = planner.valueContext(m);
    if (!p || !ctx) return [];
    const equipped = new Set([].concat(...Object.values(p.equipmentLoadouts || {}).map(lo => Object.values(lo || {})), p.raidLoadout ? Object.values(p.raidLoadout) : []));
    const statSum = it => ['stabAttack', 'slashAttack', 'crushAttack', 'rangeAttack', 'magicAttack', 'meleeStrength', 'rangeStrength', 'magicStrength'].reduce((a, k) => a + (it[k] || 0), 0);
    const out = [];
    for (const b of p.bank || []) {
      if (!b || !(b.qty > 0) || equipped.has(b.itemId)) continue;
      const r = recipes[b.itemId], it = m.items[b.itemId];
      if (!r || !it || !it.slot || !isUpgrade(m, r)) continue;
      const gems = (r.materials || []).filter(x => GEM_ORDER.includes(x.itemId));
      if (!gems.length) continue;
      // a better weapon for this slot is owned (bank or equipped)?
      const mine = statSum(it);
      const better = [].concat(p.bank || [], [...equipped].map(id => ({ itemId: id, qty: 1 }))).some(x => x && x.itemId !== b.itemId && m.items[x.itemId] && m.items[x.itemId].slot === it.slot && statSum(m.items[x.itemId]) > mine * 1.15);
      if (!better) continue;
      const tiers = gems.length;
      const gold = SCRAP_COST[Math.min(SCRAP_COST.length - 1, tiers)];
      const gain = gems.reduce((a, x) => a + (x.qty || 1) * (ctx.econ.value(x.itemId) || 0), 0);
      const cost = gold * (ctx.econ.value('gold') || 0) + (ctx.econ.baseValue(b.itemId) || 0);
      if (gain > cost && qty(p, 'gold') >= gold) out.push({ id: b.itemId, name: it.name || b.itemId, gold, gems: gems.map(x => x.itemId), gain, cost });
    }
    // Gem swaps: a gem sitting in a low-tier weapon is worth more in the same weapon one tier up. When you can
    // craft that one except for the gem (level and other materials are there), scrap the old weapon for its gem,
    // even if it's equipped, and craft the better one with it.
    const g = gear && gear.suggest(m);
    const lv = levers && levers.suggest(m);
    const combatHours = (lv && lv.combatHours) || cfg.combatHoursGuess;
    const base = (g && g.valuePerSec) || 0;
    const family = id => id.split('_').pop();
    const gemsOf = r => (r.materials || []).filter(x => GEM_ORDER.includes(x.itemId));
    const owned = new Set([...(p.bank || []).filter(b => b && b.qty > 0).map(b => b.itemId), ...equipped]);
    const used = new Set(out.map(x => x.id));
    if (base > 0) for (const id of owned) {
      const r = recipes[id], it = m.items[id];
      if (!id || used.has(id) || !r || !it || !it.slot || !isUpgrade(m, r)) continue;
      const mine = gemsOf(r);
      if (!mine.length) continue;
      let bestSwap = null;
      for (const [id2, r2] of Object.entries(recipes)) {
        const it2 = m.items[id2];
        if (!it2 || id2 === id || it2.slot !== it.slot || family(id2) !== family(id) || !isUpgrade(m, r2) || r2.requiresTrimmedCape) continue;
        if (!((it2.tier || 0) > (it.tier || 0)) || ownedAny(p, id2) || !levelOk(p, r2, it2, id2)) continue;
        const need = gemsOf(r2);
        // the gems it needs are exactly what the old weapon gives back (beyond what's already in the bank)
        if (!need.length || !need.every(x => qty(p, x.itemId) + (mine.find(y => y.itemId === x.itemId) || { qty: 0 }).qty * 1 >= (x.qty || 1) && (mine.some(y => y.itemId === x.itemId) || qty(p, x.itemId) >= (x.qty || 1)))) continue;
        if (need.every(x => qty(p, x.itemId) >= (x.qty || 1))) continue; // gems already in the bank: a plain craft, not a swap
        if (!(r2.materials || []).filter(x => !GEM_ORDER.includes(x.itemId)).every(x => qty(p, x.itemId) >= (x.qty || 1))) continue;
        const withIt = gear.planWith(m, [id2]);
        if (!withIt || !(withIt.valuePerSec > base)) continue;
        const gold = SCRAP_COST[Math.min(SCRAP_COST.length - 1, mine.length)];
        if (qty(p, 'gold') < gold) continue;
        const gain = (1 - base / withIt.valuePerSec) * combatHours;
        const cost = gold * (ctx.econ.value('gold') || 0) + (r2.materials || []).filter(x => !GEM_ORDER.includes(x.itemId)).reduce((a, x) => a + (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0), 0);
        if (gain > cost && (!bestSwap || gain - cost > bestSwap.gain - bestSwap.cost)) bestSwap = { id, name: it.name || id, gold, gems: mine.map(x => x.itemId), gain, cost, swapTo: id2, swapName: it2.name || id2 };
      }
      if (bestSwap) {
        bestSwap.unequip = [];
        for (const [lid, lo] of Object.entries(p.equipmentLoadouts || {})) for (const [slot, v] of Object.entries(lo || {})) if (v === id) bestSwap.unequip.push({ lid, slot });
        out.push(bestSwap);
      }
    }
    return out.sort((a, c) => (c.gain - c.cost) - (a.gain - a.cost));
  }
  async function applyScrap(m) {
    if (oldStepOff(status)) return 0; // gem upgrades are not in the plan's model yet (app/oldSteps.js)
    let n = 0;
    for (const x of scrapPlan(m)) {
      if (x.swapTo) {
        // never mid-fight: the weapon leaves your hands for a few seconds
        if (S.currentTask && (S.currentTask.taskId || S.currentTask.kind === 'slay' || S.currentTask.mobName)) continue;
        for (const u of x.unequip || []) { await pace(); status('Taking off ' + x.name + ' to move its gem to ' + x.swapName + '…'); conn.send('unequip_item', { loadoutStyle: u.lid, slot: u.slot }); await sleep(800); }
        try { await conn.waitFor(() => qty(S.player, x.id) > 0, 6000, 'not in the bank'); } catch (e) { continue; }
      }
      await pace(); status('Scrapping ' + x.name + ' for its gems (' + x.gold + ' gold)…');
      let got = null;
      const off = conn.onMessage(type => { if (type === 'scrap_gems_result' || type === 'scrap_gems_failed') got = type; });
      conn.send('scrap_gems', { itemId: x.id });
      try { await conn.waitFor(() => got, 8000, 'no answer'); } catch (e) { /* move on */ } finally { if (typeof off === 'function') off(); }
      if (got === 'scrap_gems_result') n++; else break;
      await sleep(1200);
      if (x.swapTo) { try { await apply(m, [x.swapTo]); } catch (e) { /* the next update crafts it */ } }
    }
    return n;
  }

  return { feedCurve: m => { if (!recipes) { load().catch(() => {}); return; } feedCurve(m); }, craftCost, advise, apply, xpCrafts, applyXpCrafts, craftable, recipeOf, craftFor, reservations, scrapPlan, applyScrap, load, goals, goalValues, finishingRecipes: () => (recipes ? finishing : (load().catch(() => {}), null)),
    // the recipe book in gameScript.recipeBookFrom's shape (the simulator's ctx.recipeBook), or null while it loads
    recipeBook: () => (recipes ? { equipment: recipes, finishing: finishing || [], whetstoneBp: whetBp || {}, blueprintAlms } : (load().catch(() => {}), null)) };
}
