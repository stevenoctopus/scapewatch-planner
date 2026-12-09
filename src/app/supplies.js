// Food and potion settings: work out whether combat potions pay for themselves and which foods to let auto-eat use,
// and apply the changes (same messages as the game's food / potion filters).

import { OLD_STEPS_OFF, oldStepOff } from './oldSteps.js';
import { plannedFinishes } from '../core/craftHold.js';

export function createSupplies({ conn, cfg, planner, levers, crafting, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));

  function advise(m) {
    const ctx = planner.valueContext(m);
    const p = S.player;
    if (!ctx || !p || !m.combat) return null;
    const out = { potions: null, foods: [], changes: [] };
    // Potions: compare your usual fight (current slay task, else the auto-loadout target) with and without potions.
    const taskId = referenceMonster(m, p);
    const best = taskId && m.combat.bestFight(p, taskId);
    if (best) {
      const on = m.combat.fight(p, taskId, { loadoutId: best.loadoutId, xpToggle: best.xpToggle, usePotions: true });
      const off = m.combat.fight(p, taskId, { loadoutId: best.loadoutId, xpToggle: best.xpToggle, usePotions: false });
      if (on && off) {
        const valOn = m.valuation.optionValue({ ...p, combatPotionUse: { ...(p.combatPotionUse || {}), combat: true } }, { kind: 'slay', task: { taskId, killTarget: 100, killCount: 0 } }, ctx.o);
        const perHour = (f, v) => (v ? v.parts.filter(x => x.label === 'XP').reduce((a, x) => a + x.hours, 0) : 0) / (100 * f.secPerKill / 3600);
        const xpOn = perHour(on, valOn);
        const xpOff = xpOn * (on.secPerKill / off.secPerKill);
        const potCost = valOn ? -valOn.parts.filter(x => /^Potions/.test(x.label)).reduce((a, x) => a + x.hours, 0) / (100 * on.secPerKill / 3600) : 0;
        const worth = (xpOn - potCost) > xpOff && on.safe;
        const want = worth || (!off.safe && on.safe);
        out.potions = { taskId, secOn: on.secPerKill, secOff: off.secPerKill, safeOff: off.safe, gain: xpOn - xpOff, cost: potCost, want };
        const cur = !(p.combatPotionUse && p.combatPotionUse.combat === false);
        if (cur !== want) out.changes.push({ type: 'potion', enabled: want, text: (want ? 'Turn combat potions on' : 'Turn combat potions off') + ' (kills ' + on.secPerKill.toFixed(1) + ' s with vs ' + off.secPerKill.toFixed(1) + ' s without' + (!off.safe ? '; unsafe without' : '') + ')' });
      }
    }
    // Food: cheapest hours per HP healed first; disable foods that cost much more per HP while cheaper food is plentiful.
    const disabled = p.disabledFoods || {};
    const foods = (p.bank || []).filter(b => b && b.qty > 0 && m.items[b.itemId] && m.items[b.itemId].healHP)
      .map(b => ({ itemId: b.itemId, qty: b.qty, heal: m.items[b.itemId].healHP, perHp: ctx.econ.value(b.itemId) / m.items[b.itemId].healHP, enabled: !disabled[b.itemId] }))
      .sort((a, b) => a.perHp - b.perHp);
    out.foods = foods;
    if (foods.length > 1) {
      const cheap = foods[0];
      const cheapEnough = foods.filter(f => f.perHp <= cheap.perHp * 2 + 1e-9).reduce((a, f) => a + f.qty * f.heal, 0);
      for (const f of foods) {
        const want = f.perHp <= cheap.perHp * 2 + 1e-9 || cheapEnough < cfg.foodReserveHp;
        if (want !== f.enabled) out.changes.push({ type: 'food', itemId: f.itemId, enabled: want, text: (want ? 'Allow ' : 'Stop auto-eating ') + f.itemId + (want ? '' : ' (worth more as an ingredient / gold than as food)') });
      }
    }
    return out;
  }

  async function apply(m) {
    if (oldStepOff(status)) return 0; // food and the potion switch by the old estimate: off (app/oldSteps.js)
    const a = advise(m);
    if (!a || !a.changes.length) { status('Food and potion settings already match the plan.'); return 0; }
    for (const c of a.changes) {
      await pace();
      status(c.text + '…');
      if (c.type === 'potion') conn.send('set_combat_potion_use', { combat: c.enabled });
      else conn.send('set_food_eligibility', { itemId: c.itemId, enabled: c.enabled });
      if (c.type === 'potion') { S.player.combatPotionUse = { ...(S.player.combatPotionUse || {}), combat: c.enabled }; }
      else { const d = S.player.disabledFoods || (S.player.disabledFoods = {}); if (c.enabled) delete d[c.itemId]; else d[c.itemId] = true; }
    }
    status('Food and potion settings updated (' + a.changes.length + ').');
    return a.changes.length;
  }

  // Potions: per combat style you use and for defence, pick the tier (from the game's FINISHING_RECIPES: unfinished
  // potion + that tier's raw + processed material → potion; boost +2 accuracy/strength per tier step; 100/50/25
  // charges) with the best net value per hour of combat: faster training minus what the potions cost to make
  // (their materials, less the Brew XP finishing gives). Then make enough for all the combat you have left.
  const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 99, 99];
  const charges = t => (t <= 3 ? 100 : t <= 7 ? 50 : 25);
  // The monster to plan potions for: your current slay task, else the ones picked in your slay queue, else the
  // most common one in it, else any monster you can fight.
  function referenceMonster(m, p) {
    const st = S.slayTask || {};
    if (st.active && st.active.taskId && m.combat.encById[st.active.taskId]) return st.active.taskId;
    const count = {};
    for (const row of st.queue || []) {
      const o = (row.options || [])[row.selectedIndex != null ? row.selectedIndex : 0];
      if (o && o.taskId && m.combat.encById[o.taskId]) count[o.taskId] = (count[o.taskId] || 0) + 1;
    }
    const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
    if (top) return top[0];
    const auto = Object.keys(p.autoLoadouts || {}).find(id => m.combat.encById[id]);
    if (auto) return auto;
    const slay = (p.skills.slay && p.skills.slay.level) || 1;
    const e = (m.encounters || []).filter(x => (x.slayRequired || 1) <= slay && m.combat.bestFight(p, x.taskId)).pop();
    return e ? e.taskId : null;
  }

  function potionPlan(m) {
    const fin = crafting && crafting.finishingRecipes();
    const ctx = planner.valueContext(m);
    const p = S.player;
    if (!fin || !ctx || !p || !m.combat) return null;
    const taskId = referenceMonster(m, p);
    const best = taskId && m.combat.bestFight(p, taskId);
    if (!best) return null;
    const family = { melee: 'melee', range: 'ranged', magic: 'magic' }[String(best.loadoutId || '').split('_')[0]];
    const brewLv = (p.skills.brew && p.skills.brew.level) || 1;
    const brewRate = ctx.rates.brew || 0;
    const lv = levers && levers.suggest(m);
    const combatLeft = (lv && Math.max(lv.combatHours || 0, (lv.log && lv.log.killHours) || 0)) || cfg.combatHoursGuess;
    const weight = sk => (ctx.rates[sk] ? 1 / ctx.rates[sk] : 0);
    const valuePerHour = (pp) => {
      const f = m.combat.fight(pp, taskId, { loadoutId: best.loadoutId, xpToggle: best.xpToggle, usePotions: true });
      if (!f || !f.safe) return { v: 0, f };
      return { v: Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * weight(sk), 0) * 3600 / f.secPerKill, f };
    };
    const without = { ...p, activePotions: {} };
    const base = valuePerHour(without);
    const out = {};
    for (const slot of [family, 'defensive']) {
      if (!slot) continue;
      let pick = null;
      for (const r of fin.filter(x => x.style === slot)) {
        if (brewLv < (TIER_LEVELS[r.tier] || 1)) continue;
        const pp = { ...p, activePotions: { [slot]: [{ potionId: r.resultId }] } };
        const w = valuePerHour(pp);
        if (!w.f || !w.f.safe) continue;
        const gain = w.v - base.v;
        const use = slot === 'defensive' ? 3600 / Math.max(0.5, w.f.mob.interval) * (w.f.mob.hitChance || 0) * (w.f.ttk / w.f.secPerKill)
          : 3600 / Math.max(0.5, w.f.player.interval) * (w.f.ttk / w.f.secPerKill);
        const potsPerHour = use / charges(r.tier);
        const make = ctx.econ.baseValue(r.unfPotionId) + (r.rawId ? ctx.econ.baseValue(r.rawId) : 0) + (r.procId ? ctx.econ.baseValue(r.procId) : 0) - (brewRate ? (r.xp || 0) / brewRate : 0);
        const net = gain - potsPerHour * Math.max(0, make);
        if (!pick || net > pick.net) pick = { slot, recipe: r, gain, potsPerHour, costEach: make, net, need: Math.ceil(potsPerHour * combatLeft), have: ctx.o.have(r.resultId) };
      }
      if (pick && pick.net > 0) out[slot] = pick;
    }
    return { taskId, family, combatLeft, slots: out };
  }

  // With the plan's prices on (planner.livePricer(): the solve of today's state) the finishes are the plan's own:
  // the potions its split finishes as it goes and drinks (snapshot potionsMade, whole potions rounded up) and the
  // finishes it makes for XP alone (snapshot xpCrafts under Brew, as often as the split makes them), each as far as
  // the bank's ingredients go (a finish is instant). -> { drink: [{ recipe, count, xp }], xp: [...] } or null
  // (no plan prices, or the finishing recipes are not loaded: the old estimate below).
  function planFinishes() {
    const pr = planner.livePricer ? planner.livePricer() : null, snap = pr && pr.snap;
    const fin = crafting && crafting.finishingRecipes();
    const p = S.player;
    if (!snap || !Array.isArray(snap.potionsMade) || !Array.isArray(snap.xpCrafts) || !fin || !p) return null;
    const brewLv = (p.skills.brew && p.skills.brew.level) || 1, left = {};
    const bank = id => (p.bank || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);
    const avail = id => (id in left ? left[id] : (left[id] = bank(id))), take = (id, n) => { left[id] = avail(id) - n; };
    const recipesOf = id => fin.filter(r => r.resultId === id && r.unfPotionId && brewLv >= (TIER_LEVELS[r.tier] || 1));
    // (the potions to drink first: the fights wait for them; the finishes for XP take what is left)
    const drink = plannedFinishes(snap.potionsMade.map(x => ({ id: x.id, count: Math.ceil(x.potions - 1e-9) })), recipesOf, avail, take);
    const xp = plannedFinishes(snap.xpCrafts.filter(c => c.skill === 'brew').map(c => ({ id: c.id, count: c.crafts })), recipesOf, avail, take);
    return { drink, xp };
  }
  async function finishSend(r, count, what) {
    await pace(); status('Finishing ' + count + '× ' + r.resultId + what + '…');
    let reply = null;
    const off = conn.onMessage((type, d) => { if (type === 'finish_result' || type === 'finish_all_result') reply = d || {}; });
    conn.send('potion_finish', { unfPotionId: r.unfPotionId, rawId: r.rawId, procId: r.procId, resultId: r.resultId, count });
    try { await conn.waitFor(() => reply, 8000, 'no answer'); } catch (e) { /* the caller keeps its own count */ } finally { if (typeof off === 'function') off(); }
    return reply;
  }

  /**
   * Brewing goals: make enough of each planned potion for ALL the combat you still have to do (every combat skill to
   * 99, Slay, the collection log). Brew has to reach 99 anyway, so those potions come out of training you need
   * regardless. Each missing potion is worth its net gain per potion; its unfinished potion and tier materials get
   * the same demand (and through them the herbs, ore and bars).
   */
  function potionGoals(m) {
    const pl = potionPlan(m);
    const map = {};
    if (!pl) return map;
    for (const x of Object.values(pl.slots)) {
      const unit = x.potsPerHour > 0 ? (x.gain / x.potsPerHour) : 0;
      if (!(unit > 0)) continue;
      const add = (id, u) => { if (!id) return; const e = map[id] || (map[id] = { need: 0, unit: 0 }); e.need += x.need; e.unit = Math.max(e.unit, u); };
      add(x.recipe.resultId, unit);
      add(x.recipe.unfPotionId, unit * 0.6);
      add(x.recipe.rawId, unit * 0.2);
      add(x.recipe.procId, unit * 0.2);
    }
    return map;
  }

  // Finish planned potions you have materials for (enough for the next cfg.potionStockHours of fighting — the brewing
  // goal still counts everything you'll need), then drink one when that slot is empty or holds a weaker tier.
  async function applyPotions(m) {
    const pl = potionPlan(m);
    const p = S.player;
    if (!p) return 0;
    const have = id => (p.bank || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0); // finishing uses the bank
    const adjust = (id, d) => { const b = (p.bank || []).find(e => e && e.itemId === id); if (b) b.qty = Math.max(0, (b.qty || 0) + d); else if (d > 0) (p.bank || (p.bank = [])).push({ itemId: id, qty: d }); };
    let n = 0;
    const planned = planFinishes();
    // with no plan to go by, nothing is finished or drunk while the old steps are off (app/oldSteps.js)
    if (OLD_STEPS_OFF && !planned) { status('No potions: the plan has not priced today\'s state yet.'); return 0; }
    if (planned) {
      // the plan's own potions (see planFinishes): the old estimate's slots below are not used
      for (const x of planned.drink) {
        const r = x.recipe, reply = await finishSend(r, x.count, ' for the plan\'s fights');
        if (!(reply && (reply.bank || reply.bankDelta))) { adjust(r.unfPotionId, -x.count); if (r.rawId) adjust(r.rawId, -x.count); if (r.procId) adjust(r.procId, -x.count); adjust(r.resultId, x.count); }
        n++;
      }
    }
    for (const x of planned ? [] : Object.values((pl && pl.slots) || {})) {
      const r = x.recipe;
      const stock = Math.ceil(x.potsPerHour * (cfg.potionStockHours || 20));
      const can = Math.min(have(r.unfPotionId), r.rawId ? have(r.rawId) : Infinity, r.procId ? have(r.procId) : Infinity, Math.max(0, stock - have(r.resultId)), 200);
      if (can > 0) {
        await pace(); status('Finishing ' + can + '× ' + r.resultId + '…');
        let reply = null;
        const off = conn.onMessage((type, d) => { if (type === 'finish_result' || type === 'finish_all_result') reply = d || {}; });
        conn.send('potion_finish', { unfPotionId: r.unfPotionId, rawId: r.rawId, procId: r.procId, resultId: r.resultId, count: can });
        try { await conn.waitFor(() => reply, 8000, 'no answer'); } catch (e) { /* keep going with our own count */ } finally { if (typeof off === 'function') off(); }
        if (!(reply && (reply.bank || reply.bankDelta))) { adjust(r.unfPotionId, -can); if (r.rawId) adjust(r.rawId, -can); if (r.procId) adjust(r.procId, -can); adjust(r.resultId, can); }
        n++;
      }
    }
    // Drink every combat potion in the bank. Drinking just moves its charges into that style's slot (they stack, best
    // tier used first, one charge per attack in that style), so a potion does nothing in the bank and the slot never
    // runs dry between checks. Movement, teleport and discovery potions are left alone.
    const fin = (crafting && crafting.finishingRecipes()) || [];
    const styleOf = {};
    for (const f of fin) if (/^(melee|ranged|magic|defensive)$/.test(f.style)) styleOf[f.resultId] = f.style;
    // While the old steps are off, only the potions the plan brews for its fights are drunk (snapshot potionsMade:
    // a potion its split makes is one its fights use); a potion held that the plan does not make stays in the bank.
    const snapNow = planner.livePricer ? planner.livePricer() : null;
    const madeIds = new Set(((snapNow && snapNow.snap && snapNow.snap.potionsMade) || []).map(x => x.id));
    if (OLD_STEPS_OFF) for (const id of Object.keys(styleOf)) if (!madeIds.has(id)) delete styleOf[id];
    for (const b of [].concat(p.bank || [])) {
      if (!b || !styleOf[b.itemId] || !((b.qty || 0) > 0)) continue;
      const q = b.qty;
      await pace(); status('Drinking ' + q + '× ' + b.itemId + '…');
      let res = null;
      const off = conn.onMessage((type, d) => { if (type === 'drink_result') res = d || {}; });
      conn.send('drink_potion', { potionId: b.itemId, quantity: q });
      try { await conn.waitFor(() => res, 8000, 'no answer'); } catch (e) { status('The game did not confirm drinking ' + b.itemId + '.', true); } finally { if (typeof off === 'function') off(); }
      if (!(res && (res.bank || res.bankDelta))) adjust(b.itemId, -q);
      n++;
    }
    return n;
  }

  /**
   * Finishing for XP: finishing a potion is instant and pays Brew XP (16 at tier 0 up to ~226), so unfinished
   * potions you won't drink are finished when that XP is worth more than the ore and bar it uses (their own value,
   * not counting goals). Potions the potion plan needs are kept for drinking.
   */
  function xpFinishes(m) {
    const fin = crafting && crafting.finishingRecipes();
    const ctx = planner.valueContext(m);
    const p = S.player;
    if (!fin || !ctx || !p) return [];
    // (with the plan's prices on: the finishes its split makes for XP alone)
    const planned = planFinishes();
    if (planned) return planned.xp.map(x => ({ recipe: x.recipe, count: x.count, xp: x.xp, plan: true }));
    const brewLv = (p.skills.brew && p.skills.brew.level) || 1;
    const rate = ctx.rates.brew;
    if (!rate || ((p.skills.brew && p.skills.brew.xp) || 0) >= m.valuation.targetXp('brew')) return [];
    const have = id => (p.bank || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0); // the bank, not the bag
    const pl = potionPlan(m);
    const rs = crafting && crafting.reservations ? crafting.reservations(m) : null;
    const reserved = {};
    if (pl) for (const x of Object.values(pl.slots)) reserved[x.recipe.unfPotionId] = (reserved[x.recipe.unfPotionId] || 0) + Math.ceil(x.potsPerHour * (cfg.potionStockHours || 20));
    const out = [];
    for (const r of fin) {
      if (!r.unfPotionId || brewLv < (TIER_LEVELS[r.tier] || 1) || !(r.xp > 0)) continue;
      const spare = have(r.unfPotionId) - (reserved[r.unfPotionId] || 0);
      if (spare <= 0) continue;
      const cost = (r.rawId ? ctx.econ.baseValue(r.rawId) : 0) + (r.procId ? ctx.econ.baseValue(r.procId) : 0);
      const gain = r.xp / rate;
      if (gain <= cost) continue;
      // ore and bars other uses still need (gear, collection log, potions you'll drink, tasks) stay in the bank
      const free = id => have(id) - ((rs && rs.units[id]) || 0) + ((rs && rs.why[id] && rs.why[id].potions) || 0); // finishing is what the potion share is for
      const n = Math.min(spare, r.rawId ? free(r.rawId) : Infinity, r.procId ? free(r.procId) : Infinity, 500);
      if (n > 0) out.push({ recipe: r, count: n, xp: n * r.xp, gainEach: gain, costEach: cost });
    }
    // best XP per potion first; one recipe per unfinished potion (they share the same unfinished potions)
    out.sort((a, b) => (b.gainEach - b.costEach) - (a.gainEach - a.costEach));
    const used = new Set();
    return out.filter(x => (used.has(x.recipe.unfPotionId) ? false : used.add(x.recipe.unfPotionId)));
  }

  async function applyXpFinishes(m) {
    if (OLD_STEPS_OFF && !planFinishes()) return 0; // only the plan's finishes (app/oldSteps.js)
    let n = 0;
    for (const x of xpFinishes(m)) {
      const r = x.recipe;
      await pace(); status('Finishing ' + x.count + '× ' + r.resultId + ' for Brew XP…');
      let reply = null;
      const off = conn.onMessage((type, d) => { if (type === 'finish_result' || type === 'finish_all_result') reply = d || {}; });
      conn.send('potion_finish', { unfPotionId: r.unfPotionId, rawId: r.rawId, procId: r.procId, resultId: r.resultId, count: x.count });
      try { await conn.waitFor(() => reply, 8000, 'no answer'); } catch (e) { /* ignore */ } finally { if (typeof off === 'function') off(); }
      n++;
    }
    return n;
  }

  /**
   * Food goals: fights need food (HP doesn't come back during a task), so keep enough for cfg.foodStockHours of
   * fighting at your usual monster. The best food you can cook gets demand worth twice the time it takes to catch and
   * cook one, so Fish and Cook tasks score higher while you're short, until the stock is there.
   */
  function foodGoals(m) {
    const p = S.player;
    const ctx = planner.valueContext(m);
    if (!p || !ctx) return {};
    const taskId = referenceMonster(m, p);
    const f = taskId && m.combat.bestFight(p, taskId);
    if (!f || !(f.dmgPerKill > 0)) return {};
    const ad = ctx.ad || {};
    const lvl = s => (p.skills[s] && p.skills[s].level) || 1;
    let best = null;
    for (const a of (ad.cook && ad.cook.activities) || []) {
      const it = m.items[a.id];
      if (!it || !it.healHP || (a.level || 1) > lvl('cook')) continue;
      const fishA = ((ad.fish && ad.fish.activities) || []).find(x => x.id === 'raw_' + a.id);
      if (!fishA || (fishA.level || 1) > lvl('fish')) continue;
      if (!best || it.healHP > best.heal) best = { id: a.id, raw: fishA.id, heal: it.healHP, cookA: a, fishA };
    }
    if (!best) return {};
    const rc = m.skilling.activityRate(p, 'cook', best.cookA), rf = m.skilling.activityRate(p, 'fish', best.fishA);
    const make = ((rc ? rc.secPerProgress : 10) + (rf ? rf.secPerProgress : 10)) / 3600;
    const foodPerHour = f.dmgPerKill * (3600 / f.secPerKill) / best.heal;
    const need = Math.ceil(foodPerHour * (cfg.foodStockHours || 10));
    const healHave = m.combat.foods(p).reduce((a, x) => a + x.qty * x.heal, 0);
    if (healHave >= need * best.heal) return {};
    return { [best.id]: { need, unit: make * 2 }, [best.raw]: { need, unit: make } };
  }

  return { advise, apply, potionGoals, foodGoals, potionPlan, planFinishes, applyPotions, xpFinishes, applyXpFinishes };
}
