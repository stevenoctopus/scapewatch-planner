// Records what the game reports (action times, action results, newly rolled task rows) and compares
// it with the planner's predictions. Everything stays in this browser.

function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

export function createTelemetry({ conn, store, getModel, peekModel }) {
  const S = conn.state;
  const stats = {
    actions: 0, results: 0, rows: 0,
    // prediction checks (this session + loaded history)
    durN: 0, durAbsErr: 0, durMaxErr: 0, durMisses: [],
    succN: 0, succPred: 0, succActual: 0,
    xpN: 0, xpPred: 0, xpActual: 0,
    kills: 0, killN: 0, killPredSum: 0, killActualSum: 0, eats: 0, deaths: 0,
  };
  let fightStart = null; // { t, taskId, loadoutId, xpToggle, predicted }
  let lastClear = null;
  let pendingPrediction = null; // prediction for the action currently running
  let prevSigs = null;
  let weightsKey = null;

  function playerSnapshot() { return S.player || {}; }

  function predictFor(skill, activityId) {
    const m = peekModel();
    const t = S.currentTask;
    if (!m || !m.skilling || !t || t.skill !== skill || t.activityId !== activityId) return null;
    const p = playerSnapshot();
    const req = m.skilling.levelRequired(t.nodeId, activityId) || 1;
    return {
      duration: m.skilling.durationFor(p, skill, req),
      success: t.lucky ? 1 : m.skilling.successChance(p, skill, req),
      xpBase: m.skilling.baseXp(skill, activityId),
      xpMult: 1 + m.skilling.xpBonus(p, skill),
      lucky: !!t.lucky,
      level: (p.skills && p.skills[skill] && p.skills[skill].level) || 1,
    };
  }

  function noteDuration(start) {
    if (!start || !start.skill || !(start.duration > 0)) return;
    const pred = predictFor(start.skill, start.activityId);
    pendingPrediction = pred ? { skill: start.skill, activityId: start.activityId, ...pred } : null;
    const rec = { t: Date.now(), skill: start.skill, activityId: start.activityId, nodeId: S.currentTask && S.currentTask.nodeId, duration: start.duration, predicted: pred ? pred.duration : null, level: pred ? pred.level : null };
    stats.actions++;
    if (pred) {
      const err = Math.abs(pred.duration - start.duration) / start.duration;
      stats.durN++; stats.durAbsErr += err; stats.durMaxErr = Math.max(stats.durMaxErr, err);
      if (err > 0.005 && stats.durMisses.length < 20) stats.durMisses.push(rec);
    }
    store.add('actions', rec).catch(() => {});
  }

  // One game message's results are kept together (same t, n = how many it held) with each result's task progress and
  // HP and, on the first, the XP the server says the message added (xpDrops). That is what tells a double gather or a
  // lucky action's second result from two separate actions, and what each one paid (audit, 8 Dec 2026).
  // The first also keeps the message's loot (itemId, quantity, isDouble): the gold of each Bard or Plunder roll is only
  // there (the gold amounts of most tiers are published nowhere; 10 Dec 2026).
  const KEEP = ['itemId', 'progress', 'quantity', 'currentHP', 'spiritPoints', 'goldConsumed'];
  // The action message never says how much gold a Bard or Plunder roll paid: the gold arrives after it, as a change to
  // the gold stack in the bag (state_update). So the first result of each message keeps the gold held (bag + bank) as
  // the message arrives; the change up to the next message is what the previous roll paid (export of 11 Dec 2026).
  function goldHeld() {
    const p = S.player || {};
    let n = 0;
    for (const list of [p.bank, p.inventory]) if (Array.isArray(list)) for (const x of list) if (x && x.itemId === 'gold') n += x.qty || x.count || x.quantity || 0;
    return n;
  }
  function noteResults(results, xpDrops, loot) {
    const list = (results || []).filter(r => r && r.skill);
    const t = Date.now(), task = S.currentTask;
    list.forEach((r, i) => {
      const pred = pendingPrediction && pendingPrediction.skill === r.skill ? pendingPrediction : null;
      const rec = { t, skill: r.skill, activityName: r.activityName, success: !!r.success, xp: r.xp, predSuccess: pred ? pred.success : null, n: list.length, lucky: !!(task && task.lucky && task.skill === r.skill) };
      for (const k of KEEP) if (r[k] !== undefined) rec[k] = r[k];
      if (i === 0 && Array.isArray(xpDrops) && xpDrops.length) rec.xpDrops = xpDrops.map(x => ({ skill: x.skill, xp: x.xp, totalXP: x.totalXP }));
      if (i === 0) rec.goldHeld = goldHeld();
      if (i === 0 && Array.isArray(loot) && loot.length) rec.loot = loot.filter(x => x && x.itemId).map(x => ({ itemId: x.itemId, quantity: x.quantity, isDouble: !!x.isDouble }));
      stats.results++;
      if (pred) {
        stats.succN++; stats.succPred += pred.success; stats.succActual += r.success ? 1 : 0;
        if (r.success && pred.xpBase != null && typeof r.xp === 'number') {
          const predXp = pred.xpBase * pred.xpMult * (pred.lucky ? 2 : 1);
          stats.xpN++; stats.xpPred += predXp; stats.xpActual += r.xp;
          rec.predXp = predXp;
        }
      }
      store.add('results', rec).catch(() => {});
    });
  }

  function noteRows() {
    const q = S.taskQueue;
    const m = peekModel();
    if (!q || !m) return;
    const sigs = q.filter(sl => sl && sl.options && sl.options.length).map(sl => m.slotSig(sl));
    if (prevSigs) {
      const before = new Set(prevSigs);
      q.forEach((sl, i) => {
        if (!sl || !sl.options || !sl.options.length) return;
        const sig = m.slotSig(sl);
        if (before.has(sig)) return;
        stats.rows++;
        store.add('rows', {
          t: Date.now(), slot: i, lane: S.player.queueLane, master: S.player.queueMaster, weightsKey,
          options: sl.options.map(o => {
            const t = o.task || {};
            return o.kind === 'slay'
              ? { kind: 'slay', taskId: t.taskId, killTarget: t.killTarget, lucky: !!t.lucky }
              : { kind: o.kind, skill: t.skill, activityId: t.activityId, tier: t.tier, nodeId: t.nodeId, quantity: t.quantity, lucky: !!t.lucky };
          }),
        }).catch(() => {});
      });
    }
    prevSigs = sigs;
  }

  function noteWeights(cs) {
    if (!cs || !cs.weights) return;
    const s = JSON.stringify(cs.weights);
    const k = hash(s);
    if (k === weightsKey) return;
    weightsKey = k;
    store.put('weights', { t: Date.now(), weights: cs.weights }, k).catch(() => {});
  }

  function noteCombatStart(d) {
    const m = peekModel();
    const taskId = d.encounterTaskId;
    let predicted = null;
    try {
      if (m && m.combat && taskId) {
        const f = m.combat.fight(S.player || {}, taskId, { loadoutId: d.loadoutStyle, xpToggle: d.xpToggle });
        if (f) predicted = f.secPerKill;
      }
    } catch (e) { /* ignore */ }
    fightStart = { t: Date.now(), taskId, predicted };
    lastClear = Date.now();
  }

  function noteEncounterClear(d) {
    const now = Date.now();
    stats.kills++;
    if (fightStart && lastClear && fightStart.predicted && (!d.encounterTaskId || d.encounterTaskId === fightStart.taskId)) {
      const actual = (now - lastClear) / 1000;
      if (actual > 0.5 && actual < 600) { stats.killN++; stats.killPredSum += fightStart.predicted; stats.killActualSum += actual; }
      store.add('results', { t: now, kind: 'kill', taskId: fightStart.taskId, seconds: actual, predicted: fightStart.predicted }).catch(() => {});
    }
    lastClear = now;
  }

  conn.onMessage((type, d) => {
    if (type === 'combat_start') noteCombatStart(d);
    else if (type === 'combat_encounter_clear') noteEncounterClear(d);
    else if (type === 'combat_eat') { stats.eats++; }
    else if (type === 'combat_player_died') { stats.deaths++; store.add('results', { t: Date.now(), kind: 'death', taskId: fightStart && fightStart.taskId }).catch(() => {}); }
    else if (type === 'combat_ended') { fightStart = null; lastClear = null; }
    if (type === 'action') { noteResults(d.results, d.xp, d.loot); if (d.start) noteDuration(d.start); }
    else if (type === 'action_start') noteDuration(d);
    else if (type === 'action_result') noteResults([d]);
    else if (type === 'queue_update' || (type === 'state_update' && d.taskQueue)) noteRows();
    else if (type === 'custom_state') {
      noteWeights(d);
      const m = peekModel();
      if (m && m.skilling && d.activitiesData) m.skilling.setActivitiesData(d.activitiesData);
    } else if (type === 'game_init') { prevSigs = null; getModel().then(() => noteRows()).catch(() => {}); }
  });

  async function loadCounts() {
    try {
      stats.actions = await store.count('actions');
      stats.results = await store.count('results');
      stats.rows = await store.count('rows');
    } catch (e) { /* storage unavailable */ }
  }

  function summary() {
    const pct = v => (v * 100).toFixed(v < 0.01 ? 2 : 1) + '%';
    return {
      counts: { actions: stats.actions, results: stats.results, rows: stats.rows },
      duration: stats.durN ? { n: stats.durN, avgErr: pct(stats.durAbsErr / stats.durN), maxErr: pct(stats.durMaxErr), misses: stats.durMisses } : null,
      success: stats.succN ? { n: stats.succN, predicted: pct(stats.succPred / stats.succN), actual: pct(stats.succActual / stats.succN) } : null,
      xp: stats.xpN ? { n: stats.xpN, predicted: (stats.xpPred / stats.xpN).toFixed(2), actual: (stats.xpActual / stats.xpN).toFixed(2) } : null,
      kill: stats.killN ? { n: stats.killN, predicted: (stats.killPredSum / stats.killN).toFixed(1), actual: (stats.killActualSum / stats.killN).toFixed(1) } : null,
      combat: { kills: stats.kills, eats: stats.eats, deaths: stats.deaths },
    };
  }

  async function exportAll() {
    const [actions, results, rows, weights] = await Promise.all(['actions', 'results', 'rows', 'weights'].map(s => store.all(s).catch(() => [])));
    return { actions, results, rows, weights };
  }

  return { loadCounts, summary, exportAll };
}
