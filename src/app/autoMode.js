// Overnight mode (one switch): keeps the queue planned and, after every finished task, level-up or loot gain,
// updates everything else too. Only the steps that follow the new plan act (app/oldSteps.js lists the ones that
// are off until they are ported): the queue at the plan's prices, the free reward, Barter panel trades, the plan's
// potion finishing, crafts, ammunition and gear pieces, the plan's weight points, talents and dungeon runs.
// Everything goes through the same paced Run as the button; a short log is kept for when you come back.

/** The game messages after which everything is updated (the plan's live prices are refreshed on the same ones: app/simApp.js). */
export const AUTO_TRIGGERS = Object.freeze(['task_complete', 'slay_task_complete', 'level_up', 'collection_unlocked', 'chest_opened', 'quest_step_complete',
  'quest_reward_claimed', 'unlocks_update', 'bank_update', 'raid_run_complete', 'chaos_run_complete', 'gauntlet_ended', 'cape_unlock', 'scroll_complete']);

import { OLD_STEPS_OFF } from './oldSteps.js';

export function createAutoMode({ win, conn, cfg, planner, levers, solvePoints = null, supplies, crafting, rewards, consumables, slayLane, dailyTools, barterPanel, gear, questMgr, talents, alms, fortress, dungeon = null, getModel, status }) {
  const log = [];
  let timer = null, lastSig = null, running = false;
  const note = msg => { log.unshift(new Date().toLocaleTimeString() + ' ' + msg); log.length = Math.min(log.length, 40); };

  // What changes the plan: a finished task, a level, new loot or unlocks. Each of these marks everything for a
  // full update (queue, quests, rewards, potions, crafts, points, food, talents, lane, gear); a burst of messages
  // is handled as one update a few seconds later.
  const TRIGGERS = AUTO_TRIGGERS;
  let dirty = true, dirtyAt = 0, lastFull = 0, why = 'start';
  conn.onMessage(type => { if (TRIGGERS.includes(type)) { if (!dirty) why = type; dirty = true; dirtyAt = Date.now(); } });

  async function step(label, fn) {
    if (planner.isRunning()) return;
    try { const n = await fn(); if (n) note(typeof label === 'function' ? label(n) : label + ' (' + n + ')'); }
    catch (e) {
      // a function label formats the count; with no count, show it with '?'
      let name = label;
      if (typeof label === 'function') { try { name = label('?'); } catch (e2) { name = 'A step'; } }
      note(name + ' failed: ' + (e.message || e));
    }
  }

  // the talent plan is solved in the background (app/talentApp.js): when it comes in between two full updates it is
  // applied at the next tick
  let talentDue = false;
  const talentStep = m => step(n => 'Talents (' + n + ' changes' + (talents.unconfirmed ? ', ' + talents.unconfirmed + ' not confirmed' : '') + ')', () => talents.apply(m));

  // the solve's weight points (app/solvePoints.js): nothing is sent when they already match or the solve is stale
  let solveDue = false;
  async function solvedPoints() {
    if (solvePoints.isBusy() || levers.isBusy()) return;
    const pl = solvePoints.plan();
    if (pl.moves.length) await step(() => 'Weight points by the solve: ' + pl.moves.map(x => (x.kind === 'skill' ? x.skillId : x.id) + ' ' + x.from + '→' + x.to).join(', '), () => solvePoints.apply());
  }

  async function tick() {
    if (running || !cfg.autoRun || !conn.state.initialized || planner.isRunning()) return;
    if (fortress && fortress.isActive()) return; // a Fortress run holds the task queue; pick up again when it stops
    if (dungeon && dungeon.isActive()) return; // and so do the plan's dungeon runs (app/dungeonRunner.js)
    running = true;
    try {
      const m = await getModel();
      // the queue: whenever its rows change
      const qsig = () => JSON.stringify(planner.filledSlots().map(s => m.slotSig(s))) + '|' + JSON.stringify(cfg.locks) + cfg.mode;
      const replan = async () => {
        const plan = planner.buildPlan(m);
        // by the plan's prices only (app/oldSteps.js): with no solve of today's state the queue is left as it is
        if (OLD_STEPS_OFF && !plan.error && plan.mode !== 'value') { lastSig = qsig(); return; }
        if (!plan.error && !plan.same) {
          await planner.execute(true, () => {});
          note('Queue re-planned' + (plan.mode === 'value' ? ' (value ' + plan.valueHours.toFixed(2) + ' h' + ', by the plan\'s prices)' : ' (route ' + Math.round(plan.cost) + ')'));
        }
        lastSig = qsig();
      };
      // everything else: after a task, level or loot (settled for 3 s), and at least every 10 minutes
      const full = (dirty && Date.now() - dirtyAt > 3000) || Date.now() - lastFull > 10 * 60 * 1000;
      if (full) {
        dirty = false; lastFull = Date.now();
        status('Updating everything (' + why.replace(/_/g, ' ') + ')…');
        why = 'timer';
        // (the steps on the old tool's logic are off, app/oldSteps.js: they are not called, and their own apply()
        // sends nothing either)
        const old = !OLD_STEPS_OFF;
        if (questMgr && old) await step('Quests claimed/started', () => questMgr.apply(m));
        if (rewards) await step(OLD_STEPS_OFF ? 'Free reward' : 'Free reward / treasure chests', () => rewards.apply());
        if (consumables && old) await step('Teleport crystals / XP lamps', () => consumables.apply(m));
        if (dailyTools && old) await step('Daily tools used', () => dailyTools.apply(m));
        if (barterPanel) await step('Barter panel trades', () => barterPanel.apply(m));
        if (alms && old) await step('Alms donated / claimed', () => alms.apply(m));
        if (supplies) {
          await step('Potions finished/drunk', () => supplies.applyPotions(m));
          await step('Spare potions finished for Brew XP', () => supplies.applyXpFinishes(m));
        }
        if (crafting) {
          if (crafting.apply) await step('Gear crafted', () => crafting.apply(m));
          if (crafting.applyScrap && old) await step('Outgrown gem upgrades scrapped', () => crafting.applyScrap(m));
          if (crafting.applyXpCrafts) await step('Spare materials crafted for XP', () => crafting.applyXpCrafts(m));
        }
        // Points: the weight points of the solve of today's state when that runs (app/solvePoints.js); the Points
        // table's own plan otherwise. Never both: they spend the same pools.
        if (solvePoints && solvePoints.active()) { solveDue = false; await solvedPoints(); }
        else if (old && !levers.isBusy()) {
          const sg = levers.suggest(m);
          if (sg && (sg.moves.length || sg.innerMoves.length)) await step(() => 'Points: ' + sg.moves.map(x => x.skillId + ' ' + x.from + '→' + x.to).join(', ') + (sg.innerMoves.length ? ' + ' + sg.innerMoves.length + ' activity/node change(s)' : ''), async () => { await levers.apply(m); return 1; });
        }
        if (supplies && old) await step('Food/potion settings', () => supplies.apply(m));
        if (talents) { talentDue = false; await talentStep(m); }
        if (slayLane && old) await step('Task lane / Slay master', () => slayLane.apply(m));
        if (gear && old) await step('Combat setup', () => gear.apply(m));
        await replan(); // values may have moved with the new levels, loot and gear
        status('Up to date.');
      } else {
        // a new solve of today's state came in between two full updates: its weight points are set right away
        if (solveDue) { solveDue = false; if (solvePoints && solvePoints.active()) await solvedPoints(); }
        if (talentDue) { talentDue = false; if (talents) await talentStep(m); }
        if (qsig() !== lastSig) await replan();
      }
      // the dungeon runs the solve plans (the snapshot's raids): started once everything else is up to date; the
      // runner holds the queue until the plan's Delve XP is reached, then the next tick updates everything again
      if (dungeon && cfg.autoDungeon !== false && !planner.isRunning()) {
        const w = dungeon.want();
        if (w && !w.blocked) { note('Dungeon runs: ' + w.entry.raidId + ', to ' + Math.round(w.entry.untilXp) + ' Delve XP'); await dungeon.start(w); }
      }
    } catch (e) { note('Error: ' + (e.message || e)); status(e.message || String(e), true); }
    finally { running = false; }
  }

  function sync() {
    // one switch; the old separate switches fold into it
    let moved = false;
    for (const k of ['autoLevers', 'autoQuests', 'autoAlms']) if (cfg[k]) { cfg.autoRun = true; cfg[k] = false; moved = true; }
    if (moved && cfg.save) cfg.save();
    const on = !!cfg.autoRun;
    if (on && !timer) { dirty = true; dirtyAt = 0; timer = win.setInterval(tick, 5000); note('Overnight mode on'); tick(); }
    if (!on && timer) { win.clearInterval(timer); timer = null; note('Overnight mode off'); }
  }
  sync();
  // new plan prices: the queue is planned again at the next tick (nothing else is updated for it)
  const markDirty = () => { lastSig = null; };
  /** A new solve of today's state is in (main.js, sim.onNowPrices). */
  const solved = () => { solveDue = true; };
  /** The talent plan asked of the solve is in (main.js, sim.onTalents). */
  const talentsReady = () => { talentDue = true; };
  /** A dungeon session ended (main.js, dungeon.onDone): everything is updated again at the next tick. */
  const runsEnded = () => { dirty = true; dirtyAt = 0; why = 'dungeon runs'; };
  return { sync, log: () => log.slice(), tick, markDirty, solved, talentsReady, runsEnded };
}
