// Things the game doesn't publish but shows while you play, learned and kept in this browser:
//  - recipes: what each activity takes in and gives out (from task options and action results)
//  - yields: items per action for each activity (incl. gold from Plunder / Bard)
//  - gold income per hour of play (for valuing gold as Alms XP)
//  - food and ammo used per kill

const KEY = 'swPlanner.knowledge.v1';

export function createKnowledge({ win, conn }) {
  let k = { recipes: {}, yields: {}, gold: { hours: 0, gained: 0 }, combat: { kills: 0, eats: 0 } };
  try { Object.assign(k, JSON.parse(win.localStorage.getItem(KEY) || '{}')); } catch (e) { /* fresh */ }
  let dirty = false, lastT = null, lastGold = null, current = null;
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

  function tick() {
    const now = Date.now();
    if (lastT != null) {
      const dt = Math.min(60000, now - lastT); // ignore long gaps (offline / tab asleep)
      k.gold.hours += dt / 3.6e6; dirty = true;
    }
    lastT = now;
    const g = goldNow();
    if (lastGold != null && g > lastGold) { k.gold.gained += g - lastGold; dirty = true; }
    lastGold = g;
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
        dirty = true;
      }
    }
    if (type === 'combat_encounter_clear') { k.combat.kills++; dirty = true; }
    if (type === 'combat_eat') { k.combat.eats++; dirty = true; }
    if (type === 'game_init') { lastT = null; lastGold = null; }
    if (type === 'action' || type === 'state_update' || type === 'bank_update' || type === 'combat_encounter_clear') tick();
    if (type === 'queue_update' || type === 'game_init' || (type === 'state_update' && (d.taskQueue || d.currentTask))) learnQueue();
  });

  return {
    data: () => k,
    recipe: (skill, activityId) => k.recipes[skill + ':' + activityId] || null,
    yieldOf: (skill, activityId) => k.yields[skill + ':' + activityId] || null,
    /** Measured gold income per hour of play, or null until there is about an hour of data. */
    goldPerHour: () => (k.gold.hours >= 1 ? k.gold.gained / k.gold.hours : null),
    goldHours: () => k.gold.hours,
    reset: () => { k = { recipes: k.recipes, yields: {}, gold: { hours: 0, gained: 0 }, combat: { kills: 0, eats: 0 } }; dirty = true; save(); },
  };
}
