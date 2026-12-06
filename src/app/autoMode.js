// Overnight mode: re-plans the queue whenever it changes (new row, task finished) and keeps skill points on plan.
// Everything goes through the same paced Run as the button; a short log is kept for when you come back.

export function createAutoMode({ win, conn, cfg, planner, levers, supplies, crafting, rewards, consumables, slayLane, dailyTools, barterPanel, gear, questMgr, talents, alms, getModel, status }) {
  const log = [];
  let timer = null, lastSig = null, running = false, lastPotions = 0;
  const note = msg => { log.unshift(new Date().toLocaleTimeString() + ' ' + msg); log.length = Math.min(log.length, 40); };

  async function tick() {
    if (running || !conn.state.initialized || planner.isRunning()) return;
    running = true;
    try {
      const m = await getModel();
      if (cfg.autoRun) {
        const sig = JSON.stringify(planner.filledSlots().map(s => m.slotSig(s))) + '|' + JSON.stringify(cfg.locks) + cfg.mode;
        if (sig !== lastSig) {
          const plan = planner.buildPlan(m);
          if (!plan.error && !plan.same) {
            await planner.execute(true, () => {});
            note('Queue re-planned' + (plan.mode === 'value' ? ' (value ' + plan.valueHours.toFixed(2) + ' h)' : ' (route ' + Math.round(plan.cost) + ')'));
          }
          lastSig = JSON.stringify(planner.filledSlots().map(s => m.slotSig(s))) + '|' + JSON.stringify(cfg.locks) + cfg.mode;
        }
      }
      if (cfg.autoQuests && questMgr && !planner.isRunning()) { const n = await questMgr.apply(m); if (n) note('Quests: ' + n + ' claimed/started'); }
      if (cfg.autoRewards !== false && rewards && !planner.isRunning()) { const n = await rewards.apply(); if (n) note('Free rewards: Thank You reward / treasure chests (' + n + ')'); }
      if (cfg.autoAlms && barterPanel && !planner.isRunning()) { const n = await barterPanel.apply(m); if (n) note('Barter panel: ' + n + ' trade(s)/reroll'); }
      if (cfg.autoRun && dailyTools && !planner.isRunning()) { const n = await dailyTools.apply(m); if (n) note('Daily tools used (' + n + ')'); }
      if (cfg.autoRewards !== false && consumables && !planner.isRunning()) { const n = await consumables.apply(m); if (n) note('Consumables: teleport crystals / XP lamps (' + n + ')'); }
      if (cfg.autoAlms && alms && !planner.isRunning()) { const n = await alms.apply(m); if (n) note('Alms: donated / claimed'); }
      // Potions: finish what the plan needs and drink when a slot runs dry — checked every 5 minutes, not every 30.
      if (cfg.autoLevers && supplies && !planner.isRunning() && Date.now() - lastPotions > 5 * 60 * 1000) {
        lastPotions = Date.now();
        const k = await supplies.applyPotions(m);
        if (k) note('Potions: ' + k + ' finish/drink action(s)');
        const x = await supplies.applyXpFinishes(m);
        if (x) note('Finished spare potions for Brew XP');
        if (crafting && crafting.applyScrap) { const sc = await crafting.applyScrap(m); if (sc) note('Scrapped ' + sc + ' outgrown gem upgrade(s) for their gems'); }
        if (crafting && crafting.applyXpCrafts) { const c = await crafting.applyXpCrafts(m); if (c) note('Crafted spare materials for XP (' + c + ' recipe' + (c === 1 ? '' : 's') + ')'); }
      }
      if (cfg.autoLevers && Date.now() - (cfg.lastLeverApply || 0) > 30 * 60 * 1000 && !levers.isBusy()) {
        const sg = levers.suggest(m);
        if (sg && (sg.moves.length || sg.innerMoves.length)) { await levers.apply(m); note('Points: ' + sg.moves.map(x => x.skillId + ' ' + x.from + '→' + x.to).join(', ') + (sg.innerMoves.length ? ' + ' + sg.innerMoves.length + ' own-point changes' : '')); }
        if (supplies) { const n = await supplies.apply(m); if (n) note('Food/potion settings: ' + n + ' change(s)'); }
        if (talents) { const n = await talents.apply(m); if (n) note('Talents: ' + n + ' change(s)'); }
        if (slayLane) { const n = await slayLane.apply(m); if (n) note('Task lane / Slay master changed'); }
        if (gear && !planner.isRunning()) { const n = await gear.apply(m); if (n) note('Combat setup: ' + n + ' change(s)'); }
        else { cfg.lastLeverApply = Date.now(); cfg.save(); }
      }
    } catch (e) { note('Error: ' + (e.message || e)); status(e.message || String(e), true); }
    finally { running = false; }
  }

  function sync() {
    const on = cfg.autoRun || cfg.autoLevers || cfg.autoQuests || cfg.autoAlms || cfg.autoRewards;
    if (on && !timer) { timer = win.setInterval(tick, 20000); note('Auto mode on'); tick(); }
    if (!on && timer) { win.clearInterval(timer); timer = null; note('Auto mode off'); }
  }
  sync();
  return { sync, log: () => log.slice(), tick };
}
