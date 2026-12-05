// Food and potion settings: work out whether combat potions pay for themselves and which foods to let auto-eat use,
// and apply the changes (same messages as the game's food / potion filters).

export function createSupplies({ conn, cfg, planner, levers, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));

  function advise(m) {
    const ctx = planner.valueContext(m);
    const p = S.player;
    if (!ctx || !p || !m.combat) return null;
    const out = { potions: null, foods: [], changes: [] };
    // Potions: compare your usual fight (current slay task, else the auto-loadout target) with and without potions.
    const taskId = (S.slayTask && S.slayTask.active && S.slayTask.active.taskId) || Object.keys(p.autoLoadouts || {})[0];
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

  /**
   * Brewing goals: when potions speed up combat, make enough for ALL the combat you still have to do (every combat
   * skill to 99, Slay, the collection log). Brew has to reach 99 anyway, so those potions come out of training you
   * need regardless. Each missing potion is worth the extra progress it buys (gain per hour ÷ potions used per
   * hour); the unfinished potion it is finished from gets the same demand (and through it the herb).
   */
  function potionGoals(m) {
    const a = advise(m);
    const p = S.player;
    if (!a || !a.potions || !a.potions.want || !(a.potions.gain > 0)) return {};
    const map = {};
    const on = m.combat.fight(p, a.potions.taskId, {});
    if (!on) return {};
    const attacksPerHour = 3600 / Math.max(0.5, on.player.interval) * (on.ttk / on.secPerKill);
    const hitsPerHour = 3600 / Math.max(0.5, on.mob.interval) * (on.mob.hitChance || 0) * (on.ttk / on.secPerKill);
    const family = { melee: 'melee', range: 'ranged', magic: 'magic' }[String(on.loadoutId || '').split('_')[0]];
    for (const [slot, list] of Object.entries(p.activePotions || {})) {
      const perHour = slot === 'defensive' ? hitsPerHour : slot === family ? attacksPerHour : 0;
      if (!perHour) continue;
      for (const x of [].concat(list || [])) {
        if (!x || !x.potionId) continue;
        const tier = +((/_t(\d+)$/.exec(x.potionId) || [])[1] || 0);
        const charges = tier <= 3 ? 100 : tier <= 7 ? 50 : 25;
        const potsPerHour = perHour / charges;
        const lv = levers && levers.suggest(m);
        const combatLeft = (lv && (lv.log ? Math.max(lv.combatHours || 0, lv.log.killHours || 0) : lv.combatHours)) || cfg.combatHoursGuess;
        const need = Math.ceil(potsPerHour * combatLeft);
        const unit = a.potions.gain / Math.max(1e-6, potsPerHour) / (Object.keys(p.activePotions).length || 1);
        map[x.potionId] = { need, unit };
        const base = x.potionId.replace(/_t\d+$/, '');
        map['unf_' + base] = { need, unit: unit * 0.8 };
      }
    }
    return map;
  }

  return { advise, apply, potionGoals };
}
