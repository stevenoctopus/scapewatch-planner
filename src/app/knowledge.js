// Things the game doesn't publish but shows while you play, learned and kept in this browser:
//  - recipes: what each activity takes in and gives out (from task options and action results)
//  - yields: items per action for each activity (incl. gold from Plunder / Bard)
//  - gold income per hour of play (for valuing gold as Alms XP)
//  - food and ammo used per kill

const KEY = 'swPlanner.knowledge.v1';

// Gold comes from Plunder and Bard actions (and monster drops / quests), not from finishing tasks: your 4,098 gold
// after 104 tasks is about quest rewards (1,200) plus ~13 Plunder/Bard tasks and 204 kills.
// Starting estimate per action: ~0.7× the game's raw item value for the tier (≈2 gold at tier 0), Bard ×0.66 for the
// share of its rolls that are gold. Doubled for lucky tasks. Scaled to what finished tasks really paid once measured.
export const GOLD_PER_ACTION_EST = { plunder: 0.7, bard: 0.7 * 195 / 297 };
export function estimateTaskGold(t) {
  if (!t || !GOLD_PER_ACTION_EST[t.skill]) return 0;
  const tier = t.tier || 0;
  return (t.quantity || 0) * Math.round(3 * Math.pow(1.8, tier)) * GOLD_PER_ACTION_EST[t.skill] * (t.lucky ? 2 : 1);
}

export function createKnowledge({ win, conn }) {
  let k = { recipes: {}, yields: {}, gold: { hours: 0, gained: 0 }, taskGold: { n: 0, actual: 0, est: 0, tasks: [] }, combat: { kills: 0, eats: 0 } };
  try { Object.assign(k, JSON.parse(win.localStorage.getItem(KEY) || '{}')); } catch (e) { /* fresh */ }
  if (!k.taskGold) k.taskGold = { n: 0, actual: 0, est: 0, tasks: [] };
  let dirty = false, lastT = null, lastGold = null, current = null;
  let taskTrack = null; // { key, task, goldStart, gained }
  const save = () => { if (!dirty) return; dirty = false; try { win.localStorage.setItem(KEY, JSON.stringify(k)); } catch (e) { /* ignore */ } };
  win.setInterval(save, 15000);

  const S = conn.state;
  const goldNow = () => {
    let n = 0;
    const add = list => { if (Array.isArray(list)) for (const x of list) if (x && x.itemId === 'gold') n += x.qty || x.count || 0; };
    add(S.player.bank); add(S.player.inventory);
    return n;
  };

  function learnTask(t) {
    if (!t || !t.skill || !t.activityId) return;
    const id = t.skill + ':' + t.activityId;
    const r = k.recipes[id] || (k.recipes[id] = {});
    let ch = false;
    if (t.input && r.input !== t.input) { r.input = t.input; ch = true; }
    if (t.output && r.output !== t.output) { r.output = t.output; ch = true; }
    if (t.type && r.type !== t.type) { r.type = t.type; ch = true; }
    if (ch) dirty = true;
  }

  function learnQueue() {
    for (const sl of S.taskQueue || []) for (const o of (sl && sl.options) || []) if (o && o.kind === 'skill') learnTask(o.task);
    if (S.currentTask) { learnTask(S.currentTask); current = S.currentTask; }
  }

  // Gold paid out over a task (per-action gold + completion reward), compared with an estimate from the task's
  // size and tier, so the estimate can be scaled to what the game really pays.
  const taskKey = t => t ? [t.skill, t.activityId, t.nodeId, t.quantity].join(':') : null;
  function trackTask() {
    const t = S.currentTask && S.currentTask.skill ? S.currentTask : null;
    const key = taskKey(t);
    if (taskTrack && taskTrack.key !== key) {
      // previous task ended (finished or swapped); count it only if it ran to completion
      const done = taskTrack.task && taskTrack.lastProgress >= (taskTrack.task.quantity || Infinity) - 1;
      const est0 = estimateTaskGold(taskTrack && taskTrack.task);
      if (done && taskTrack.gained >= 0 && est0 > 0) {
        const est = est0;
        const tg = k.taskGold;
        tg.n++; tg.actual += taskTrack.gained; tg.est += est;
        tg.tasks.push({ skill: taskTrack.task.skill, tier: taskTrack.task.tier, quantity: taskTrack.task.quantity, lucky: !!taskTrack.task.lucky, gold: taskTrack.gained, est });
        if (tg.tasks.length > 200) tg.tasks.shift();
        dirty = true;
      }
      taskTrack = null;
    }
    if (!taskTrack && t) taskTrack = { key, task: { ...t }, goldStart: goldNow(), gained: 0, lastProgress: t.progress || 0 };
    if (taskTrack && t) taskTrack.lastProgress = Math.max(taskTrack.lastProgress, t.progress || 0);
  }

  function tick() {
    const now = Date.now();
    if (lastT != null) {
      const dt = Math.min(60000, now - lastT); // ignore long gaps (offline / tab asleep)
      k.gold.hours += dt / 3.6e6; dirty = true;
    }
    lastT = now;
    const g = goldNow();
    if (lastGold != null && g > lastGold) { k.gold.gained += g - lastGold; dirty = true; if (taskTrack) taskTrack.gained += g - lastGold; }
    lastGold = g;
  }

  function goldScale() {
    const tg = k.taskGold;
    if (tg.n < 3 || tg.est <= 0) return 1;
    // blend toward the measured ratio as samples grow
    const w = Math.min(1, tg.n / 20);
    return (1 - w) + w * (tg.actual / tg.est);
  }

  conn.onMessage((type, d) => {
    if (type === 'action' && d) {
      const act = d.start && d.start.activityId ? d.start.skill + ':' + d.start.activityId : (current ? current.skill + ':' + current.activityId : null);
      for (const r of d.results || []) {
        if (!r || !r.skill) continue;
        const id = (current && current.skill === r.skill ? r.skill + ':' + current.activityId : act);
        if (!id) continue;
        const y = k.yields[id] || (k.yields[id] = { n: 0, items: {} });
        y.n++;
        if (r.itemId) y.items[r.itemId] = (y.items[r.itemId] || 0) + (r.itemQty || r.qty || r.amount || 1);
        if (r.gold) y.items.gold = (y.items.gold || 0) + r.gold;
        if (r.goldGained) y.items.gold = (y.items.gold || 0) + r.goldGained;
        if (r.goldConsumed) y.goldConsumed = (y.goldConsumed || 0) + r.goldConsumed;
        dirty = true;
      }
    }
    if (type === 'combat_encounter_clear') { k.combat.kills++; dirty = true; }
    if (type === 'combat_eat') { k.combat.eats++; dirty = true; }
    if (type === 'game_init') { lastT = null; lastGold = null; }
    if (type === 'action' || type === 'state_update' || type === 'bank_update' || type === 'combat_encounter_clear') tick();
    if (type === 'action' || type === 'state_update' || type === 'game_init') trackTask();
    if (type === 'queue_update' || type === 'game_init' || (type === 'state_update' && (d.taskQueue || d.currentTask))) learnQueue();
  });

  return {
    data: () => k,
    recipe: (skill, activityId) => k.recipes[skill + ':' + activityId] || null,
    yieldOf: (skill, activityId) => k.yields[skill + ':' + activityId] || null,
    /** Measured gold income per hour of play, or null until there is about an hour of data. */
    goldPerHour: () => (k.gold.hours >= 1 ? k.gold.gained / k.gold.hours : null),
    goldHours: () => k.gold.hours,
    /** Gold a skilling task pays (whole task), scaled by what finished tasks really paid. */
    taskGold: t => estimateTaskGold(t) * goldScale(),
    goldScale,
    taskGoldSamples: () => k.taskGold.n,
    reset: () => { k = { recipes: k.recipes, yields: {}, gold: { hours: 0, gained: 0 }, combat: { kills: 0, eats: 0 } }; dirty = true; save(); },
  };
}
