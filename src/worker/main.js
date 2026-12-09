// The planner itself, running in a background worker so the game never waits on it. The page side (src/main.js)
// forwards the game's socket messages here and sends what this asks it to; the panel is drawn there from HTML built here.

import { createConnection } from '../game/connection.js';
import { loadModel } from '../core/model.js';
import { loadSettings } from '../app/settings.js';
import { createRoutePlanner } from '../app/routePlanner.js';
import { createLeverPlanner } from '../app/leverPlanner.js';
import { createAutoMode } from '../app/autoMode.js';
import { createSolvePoints } from '../app/solvePoints.js';
import { createKnowledge } from '../app/knowledge.js';
import { createSupplies } from '../app/supplies.js';
import { createGearApp } from '../app/gearApp.js';
import { createQuestManager } from '../app/questManager.js';
import { createCrafting } from '../app/crafting.js';
import { createRewards } from '../app/rewards.js';
import { createConsumables } from '../app/consumables.js';
import { createSlayLane } from '../app/slayLane.js';
import { createDailyTools } from '../app/dailyTools.js';
import { createBarterPanel } from '../app/barterPanel.js';
import { createTalentApp } from '../app/talentApp.js';
import { createAlms } from '../app/alms.js';
import { createFortressRunner } from '../app/fortressRunner.js';
import { createDungeonRunner } from '../app/dungeonRunner.js';
import { createSimApp } from '../app/simApp.js';
import { OLD_STEPS_OFF } from '../app/oldSteps.js';
import { createSimEngine } from '../app/simEngine.js';
import { exportData } from '../app/exportData.js';
import { createPanel } from '../ui/panel.js';
import { openStore } from '../app/store.js';
import { createTelemetry } from '../app/telemetry.js';

/* global __VERSION__, __SIM_WORKER_CODE__ */
const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev';

export function startWorker(win, ui) {
  const conn = createConnection(win);
  const cfg = loadSettings(win.localStorage);

  let model = null, modelPromise = null;
  const fetchJson = u => win.fetch(u, { credentials: 'same-origin' }).then(r => {
    if (!r.ok) throw new Error('Could not load ' + u + ' (' + r.status + ')');
    return r.json();
  });
  const getModel = () => {
    if (model) return Promise.resolve(model);
    if (!modelPromise) modelPromise = loadModel(fetchJson).then(m => {
      model = m;
      const cs = conn.state.customState;
      if (cs && cs.activitiesData) m.skilling.setActivitiesData(cs.activitiesData);
      return m;
    }).catch(e => { modelPromise = null; throw e; });
    return modelPromise;
  };

  let panel = null;
  const status = (msg, err) => panel && panel.status(msg, err);
  const store = openStore(win.indexedDB);
  const telemetry = createTelemetry({ conn, store, getModel, peekModel: () => model });
  telemetry.loadCounts();
  const knowledge = createKnowledge({
    win, conn, moveBonus: p => (model ? model.valuation.moveBonus(p) : null),
    isEquipment: id => (model && model.items ? !!(model.items[id] && model.items[id].slot) : null),
  });
  let almsRef = null; // app/alms.js (below): its pending donation
  let simRef = null; // the solve of today's state (below): its live prices value the queue's options (Task LP)
  const planner = createRoutePlanner({ conn, cfg, getModel, status, knowledge, planPrices: () => (simRef ? simRef.pricer() : null),
    // the gold a queued task will find (Task LP fix I5): with Alms donations on, what alms.js is about to leave
    // (its reserve, when the donation is due); with them off nothing is pending (undefined: the gold held); null when
    // it can't be worked out
    goldLeft: held => {
      if (!cfg.autoAlms) return undefined;
      if (!almsRef || !model) return null;
      const a = almsRef.advise(model);
      if (!a) return null;
      return a.donate >= (cfg.almsMinDonation || 100) ? Math.max(0, held - a.donate) : held;
    } });
  const levers = createLeverPlanner({ conn, cfg, getModel, status, knowledge, planner });
  const levers0 = { suggest: m => levers.suggest(m) };
  let craftingRef = null;
  const supplies = createSupplies({ conn, cfg, planner, levers: levers0, crafting: { finishingRecipes: () => (craftingRef ? craftingRef.finishingRecipes() : null), reservations: mm => (craftingRef ? craftingRef.reservations(mm) : null) }, status });
  const gear = createGearApp({ conn, cfg, planner, status });
  const questMgr = createQuestManager({ conn, cfg, planner, status });
  const crafting = createCrafting({ win, conn, cfg, planner, gear, levers, supplies, status });
  craftingRef = crafting;
  planner.setCraftCost(id => (model ? crafting.craftCost(model, id) : 0));
  const talents = createTalentApp({ win, conn, cfg, sim: () => simRef, status });
  const alms = createAlms({ conn, cfg, planner, knowledge, status });
  almsRef = alms;
  const rewards = createRewards({ conn, cfg, status });
  const consumables = createConsumables({ conn, cfg, planner, status });
  const slayLane = createSlayLane({ conn, cfg, planner, knowledge, status });
  const dailyTools = createDailyTools({ conn, cfg, planner, status });
  const barterPanel = createBarterPanel({ conn, cfg, planner, status, crafting });
  const fortress = createFortressRunner({ win, conn, cfg, knowledge, getModel, status, onChange: () => panel && panel.scheduleRender() });
  // the dungeon runs the solve of today's state plans, played by automatic mode or the Plan tab's button
  const dungeon = createDungeonRunner({ win, conn, cfg, sim: () => simRef, getModel, status, ui, onChange: () => panel && panel.scheduleRender() });
  // the weight points of the solve of today's state, applied by the Plan tab's button or by automatic mode
  const solvePoints = createSolvePoints({ conn, cfg, sim: () => simRef, status });
  const auto = createAutoMode({ win, conn, cfg, planner, levers, solvePoints, supplies, crafting, rewards, consumables, slayLane, dailyTools, barterPanel, gear, questMgr, talents, alms, fortress, dungeon, getModel, status });
  dungeon.onDone(() => auto.runsEnded());
  // The solve of today's state (app/simApp.js): the prices the picks go by, the boosts' worth and the talent plan.
  // One solve blocks its thread for a second or more, so it runs in its own worker (worker/simWorker.js); where a
  // worker can't start, there is no solve and the picks go by the old estimate.
  let engine = null;
  try {
    if (typeof Worker !== 'undefined' && typeof __SIM_WORKER_CODE__ !== 'undefined' && win.location && win.location.origin) {
      engine = createSimEngine(new Worker(URL.createObjectURL(new Blob([__SIM_WORKER_CODE__], { type: 'text/javascript' }))), win.location.origin);
    }
  } catch (e) { console.warn('The solve\'s worker could not start; picks go by the old estimate:', e); engine = null; }
  // the plan's prices at the current state: what value mode's picks and rerolls go by (only with the solve's own
  // worker), and the weight points it would set
  // (while the old steps are off, app/oldSteps.js, everything that acts reads this solve, so it runs whatever the
  // Queue tab's mode says)
  const byPlan = () => OLD_STEPS_OFF || cfg.mode === 'value';
  const sim = createSimApp({ conn, getModel, knowledge, rewards, engine, recipeBook: () => crafting.recipeBook(), livePrices: byPlan, locks: () => cfg });
  simRef = sim;
  // the solve's progress, in the bar at the top of the panel (ui/shell.js solve): the time of day goes as text
  sim.onNowProgress(pr => { if (ui.solve) ui.solve(pr ? { ...pr, at: pr.at ? pr.at.toLocaleTimeString() : undefined } : null); });
  // (new prices re-plan the queue when the picks go by them: value mode)
  sim.onNowPrices(() => { if (byPlan()) auto.markDirty('plan prices'); auto.solved(); if (panel) panel.scheduleRender(); });
  // new boost values: shown on the Plan tab, and the queue is planned again when the picks go by the solve's prices
  sim.onBoosts(() => { if (byPlan()) auto.markDirty('boost values'); if (panel) panel.scheduleRender(); });
  // the talent plan asked of the solve: shown on the Plan tab, and applied by overnight mode at its next tick
  sim.onTalents(() => { auto.talentsReady(); if (panel) panel.scheduleRender(); });
  panel = createPanel({
    ui, win, conn, cfg, planner, levers, supplies, gear, questMgr, crafting, talents, alms, auto, fortress, dungeon, slayLane, consumables, sim, solvePoints, getModel, peekModel: () => model, version: VERSION,
    telemetry,
    onExport: () => exportData({ conn, version: VERSION, status, ui, telemetry, knowledge }),
  });

  // Point settings + activity XP data: the same read-only request the game's weights screen sends.
  let customTimer = null;
  const refreshCustom = () => { conn.refreshCustomState().catch(() => {}); };
  conn.onMessage(type => {
    if (type !== 'game_init') return;
    getModel().then(mm => { crafting.feedCurve(mm); win.setTimeout(() => crafting.feedCurve(mm), 8000); }).catch(() => {});
    win.setTimeout(refreshCustom, 3000);
    if (!customTimer) customTimer = win.setInterval(refreshCustom, 15 * 60 * 1000);
  });

  conn.onChange(() => panel.scheduleRender());
  conn.onMessage(type => { if (type === 'action' || type === 'action_start' || type === 'action_result') win.setTimeout(() => panel.refreshData(), 0); });

  // Goals: planned crafts (gear and gem upgrades) and brews create demand for their materials, which raises those
  // materials' value everywhere (task values, rerolls, food/potion choices) until you have enough.
  win.setInterval(() => {
    if (!conn.state.initialized || !model) return;
    try { crafting.feedCurve(model); } catch (e) { /* later */ }
    try {
      const craft = crafting.goalValues(model).map || {};
      const brew = { ...(supplies.potionGoals(model) || {}) };
      for (const [k, v] of Object.entries(supplies.foodGoals(model) || {})) brew[k] = brew[k] ? { need: brew[k].need + v.need, unit: Math.max(brew[k].unit, v.unit) } : v;
      const map = { ...craft };
      for (const [k, v] of Object.entries(brew)) map[k] = map[k] ? { need: map[k].need + v.need, unit: Math.max(map[k].unit, v.unit) } : v;
      planner.setGoals(Object.keys(map).length ? map : null);
    } catch (e) { /* data not ready */ }
  }, 60000);

  // Calibrate kill times: compare measured seconds per kill (time between kills in your fights) with the maths for
  // the same monsters, and scale the model by the average ratio once there are enough kills.
  win.setInterval(() => {
    if (!model || !conn.state.initialized || !conn.state.player.skills) return;
    const ks = knowledge.killStats();
    let a = 0, b = 0;
    const f0 = model.combat.getKillFactor();
    for (const [id, e] of Object.entries(ks)) {
      if (e.n < 20 || !model.combat.encById[id]) continue;
      const f = model.combat.bestFight(conn.state.player, id);
      if (!f) continue;
      a += e.secs; b += e.n * f.secPerKill / f0;
    }
    if (b > 0) model.combat.setKillFactor(a / b);
  }, 120000);

  // Forget locks/pins for rows that no longer exist so storage stays small.
  win.setInterval(() => {
    if (!conn.state.initialized || !model) return;
    const live = new Set(planner.filledSlots().map(s => model.slotSig(s)));
    if (!live.size) return;
    let dirty = false;
    for (const k of Object.keys(cfg.locks)) if (!live.has(k)) { delete cfg.locks[k]; dirty = true; }
    for (const k of Object.keys(cfg.pins)) if (!live.has(k)) { delete cfg.pins[k]; dirty = true; }
    if (dirty) cfg.save();
  }, 30000);

  // Debug handle (the page's __swPlanner.query(code) runs code here with these in scope).
  const debug = { version: VERSION, state: conn.state, settings: cfg, plan: () => getModel().then(planner.buildPlan), telemetry, knowledge, levers, planner, supplies, gear, crafting, talents, slayLane, consumables, dailyTools, barterPanel, rewards, fortress, sim, model: () => model };
  return { panel, debug };
}
