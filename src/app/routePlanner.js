// Route optimizer: decides option picks + row order for the task queue, and applies them at a human pace.

export function createRoutePlanner({ conn, cfg, getModel, status, knowledge }) {
  const S = conn.state;

  function headOption() {
    if (S.currentTask) return { kind: 'skill', task: S.currentTask };
    if (S.slayTask && S.slayTask.active) return { kind: 'slay', task: S.slayTask.active };
    return null;
  }

  function headNode(m) {
    if (S.currentTask && S.currentTask.nodeId) return S.currentTask.nodeId;
    const h = headOption();
    return h ? m.nodeOfOption(h) : null;
  }

  function headKey() {
    const t = S.currentTask, a = S.slayTask && S.slayTask.active;
    return JSON.stringify([t && (t.activityId + t.nodeId), a && a.taskId]);
  }

  /** Rows of the queue that hold tasks (stops at the first empty row). */
  function filledSlots() {
    const q = S.taskQueue || [];
    const out = [];
    for (const sl of q) {
      if (!sl || !sl.options || !sl.options.length || !sl.options.some(o => o && o.task)) break;
      out.push(sl);
    }
    return out;
  }

  function describeOption(m, opt) {
    const t = opt.task || {};
    const node = m.nodeOfOption(opt);
    const nodeName = node && m.nodesById[node] ? m.nodesById[node].name : (node || '?');
    let name;
    if (opt.kind === 'slay') {
      const e = m.encById[t.taskId];
      name = 'Kill ' + (t.killTarget || t.quantity || '') + ' ' + ((e && e.name) || t.mobName || t.taskId || 'mob');
    } else if (t.skill) {
      name = t.skill.charAt(0).toUpperCase() + t.skill.slice(1) + ' ' + (t.quantity || '') + ' ' + (t.activityName || t.activityId || '');
    } else name = t.activityName || t.activityId || '?';
    if (t.tier !== undefined && t.tier !== null) name = '[T' + t.tier + '] ' + name;
    return { name: name.replace(/\s+/g, ' ').trim(), nodeName, node };
  }

  /** For every row: its options, which are allowed, and quest/scroll ordering constraints. */
  function analyse(m) {
    const rows = filledSlots().map((sl, i) => {
      const sig = m.slotSig(sl);
      const opts = sl.options.map((o, k) => ({
        k, opt: o, key: m.optKey(o), ...describeOption(m, o),
        quests: m.questStepsFor(o, S.quests), scrolls: m.scrollStepsFor(o, S.scrolls),
        auto: false, slay: o.kind === 'slay', selected: (sl.selectedIndex || 0) === k,
      }));
      const user = opts.find(o => o.key === cfg.locks[sig]);
      return { index: i, sig, opts, user, chainOpts: null, chainNotes: [], preds: [], pinned: !!cfg.pins[sig] };
    });

    // Quest / treasure scroll chains: the step you are on is always locked; a later step is locked only
    // when every earlier step is covered by your current task or another row, and they stay in step order.
    const head = headOption();
    const matches = (o, chain, step) => chain.kind === 'quest'
      ? m.questStepsFor(o, S.quests).some(q => q.questId === chain.id && q.step === step)
      : m.scrollStepsFor(o, S.scrolls).some(q => q.scrollId === chain.id && q.step === step);
    for (const chain of m.chainsFor(S.quests, S.scrolls, cfg.lockQuests, cfg.lockScrolls)) {
      let prev = -1;
      const used = new Set();
      for (let si = 0; si < chain.steps.length; si++) {
        const step = chain.steps[si];
        if (si === 0 && head && matches(head, chain, step)) continue; // being done right now
        let pickRow = -1, pickOpts = null;
        for (const r of rows) {
          if (used.has(r.index)) continue;
          let cand = r.opts.filter(o => matches(o.opt, chain, step));
          if (r.user) cand = cand.filter(o => o.key === r.user.key);
          if (r.chainOpts) cand = cand.filter(o => r.chainOpts.some(x => x.k === o.k));
          if (!cand.length) continue;
          if (pickRow < 0 || (cand.some(o => o.selected) && !pickOpts.some(o => o.selected))) { pickRow = r.index; pickOpts = cand; }
        }
        if (pickRow < 0) break; // gap: later steps would not count yet
        const r = rows[pickRow];
        used.add(pickRow);
        r.chainOpts = pickOpts;
        r.chainNotes.push(chain.label + ' step ' + (step + 1) + '/' + chain.total);
        if (prev >= 0 && r.preds.indexOf(prev) === -1) r.preds.push(prev);
        prev = pickRow;
      }
    }

    for (const r of rows) {
      let allowed;
      if (r.user) allowed = [r.user];
      else if (r.chainOpts) { allowed = r.chainOpts; allowed.forEach(o => { o.auto = true; }); }
      else {
        allowed = cfg.allowSlay ? r.opts : r.opts.filter(o => !o.slay);
        if (!allowed.length) allowed = r.opts.filter(o => o.selected);
      }
      allowed = allowed.filter(o => o.node);
      if (!allowed.length) allowed = r.opts.filter(o => o.selected);
      if (!allowed.length) allowed = [r.opts[0]];
      r.allowed = allowed;
      r.userKey = r.user ? r.user.key : null;
    }
    return rows;
  }

  /**
   * Gold and Alms. Gold comes in with tasks (their payout and drops), so Alms rises in parallel with everything else:
   * it only costs time if it would finish after all the other skills. Each gold is worth 1/(gold per hour) hours
   * while Alms is the last skill to finish, and less the further ahead of the rest it is.
   */
  function goldModel(m, p, ad) {
    const V = m.valuation;
    const measured = knowledge && knowledge.goldPerHour();
    let perHour = measured;
    if (!perHour) {
      // Estimate: average payout of the tasks in your queue × tasks per hour.
      const ts = [];
      for (const sl of S.taskQueue || []) for (const o of (sl && sl.options) || []) if (o && o.kind === 'skill' && o.task) ts.push(o.task);
      const avg = ts.length && knowledge ? ts.reduce((a, t) => a + knowledge.taskGold(t), 0) / ts.length : 0;
      const th = ((S.customState && S.customState.taskHistory) || []).map(t => t.timestamp).filter(Boolean).sort((a, b) => a - b);
      const span = th.length > 5 ? (th[th.length - 1] - th[0]) / 3.6e6 : 0;
      const tph = span > 1 ? Math.min(10, (th.length - 1) / span) : 2;
      perHour = avg * tph || cfg.goldPerHourGuess;
    }
    const almsXp = (p.skills.alms && p.skills.alms.xp) || 0;
    const almsHours = Math.max(0, 50e6 - almsXp) / (perHour * (1 + m.skilling.xpBonus(p, 'alms')));
    const rest = V.hoursToMax(p, ad, null, null, null, cfg).total;
    const weight = almsHours >= rest ? 1 : Math.pow(almsHours / Math.max(rest, 1), 2);
    return { goldPerHour: perHour, measured: !!measured, almsHours, restHours: rest, weight, goldValuePerHour: weight > 0 ? perHour / weight : 0,
      finishHours: Math.max(rest, almsHours), scale: knowledge ? knowledge.goldScale() : 1, samples: knowledge ? knowledge.taskGoldSamples() : 0 };
  }

  /** Everything the valuation needs about you right now (shared with the points planner). */
  function valueContext(m) {
    const V = m.valuation, p = S.player;
    if (!V || !p || !p.skills) return null;
    const ad = m.skilling.getActivitiesData();
    if (!ad) return null;
    const g = goldModel(m, p, ad);
    const goldPerHour = g.goldValuePerHour;
    const rates = { ...V.bestRates(p, ad), alms: goldPerHour };
    const recipe = knowledge ? knowledge.recipe : () => null;
    const have = id => V.have(p, id);
    const collected = V.collectedOf(p);
    const almsDone = ((p.skills.alms && p.skills.alms.xp) || 0) >= 50e6;
    const hm = V.hoursToMax(p, ad, null, null, g.goldPerHour, cfg);
    const hoursLeft = hm.per;
    // Gear drops: worth an estimated cfg.gearUpgradeHours per tier above the best you have in that slot.
    const bestTier = {};
    for (const lo of Object.values(p.equipmentLoadouts || {})) for (const [slot, id] of Object.entries(lo || {})) {
      const it = m.items[id]; if (it) bestTier[slot] = Math.max(bestTier[slot] || 0, it.tier || 0);
    }
    const gearUpgrade = id => { const it = m.items[id]; if (!it || !it.slot) return 0; const d = (it.tier || 0) - (bestTier[it.slot] || 0); return d > 0 ? d * cfg.gearUpgradeHours : 0; };
    const econ = m.economy.context({ p, ad, rates, goldPerHour, have, collected, logHours: cfg.logHours, recipe, horizonHours: cfg.horizonHours, almsDone,
      totalHoursLeft: hm.total, unlockShare: cfg.unlockShare, gearUpgrade, sellFactor: cfg.sellFactor });
    return {
      p, ad, econ, rates, speed: V.moveSpeed(p), goldMeasured: !!(knowledge && knowledge.goldPerHour()),
      gold: g,
      o: { activitiesData: ad, econ, goldPerHour, hoursLeft, taskGold: knowledge ? knowledge.taskGold : null, yieldOf: knowledge ? knowledge.yieldOf : null, recipe, have, creditHours: cfg.creditHours, logHours: cfg.logHours, collectedOf: collected },
    };
  }

  /** Value mode: each option's worth in hours, converted to walking-pixel equivalents for the optimizer. */
  function valueOptions(m, rows) {
    const c = valueContext(m);
    if (!c) return false;
    // Walking also gives Vigor XP (1 per 500 px), which makes each pixel a little cheaper.
    const vigorRate = c.rates.vigor;
    const vigorBack = vigorRate ? Math.min(0.9, (3600 / 500) * c.speed / vigorRate) : 0;
    const perHour = 3600 * c.speed / (1 - vigorBack);
    for (const r of rows) for (const opt of r.opts) {
      let v = null;
      try { v = m.valuation.optionValue(c.p, opt.opt, c.o); } catch (e) { v = null; }
      opt.value = v;
      opt.extra = v ? -v.hours * perHour : 0;
    }
    return { speed: c.speed / (1 - vigorBack), vigorBack };
  }

  function buildPlan(m) {
    const rows = analyse(m);
    const start = headNode(m);
    const val = cfg.mode === 'value' ? valueOptions(m, rows) : false;
    const ex = o => (val ? o.extra || 0 : 0);
    const slots = rows.map((r, i) => ({
      allowed: r.allowed.map(o => ({ optIndex: o.k, node: o.node, extra: ex(o) })),
      pinnedAt: r.pinned ? i : null,
      preds: r.preds.slice(),
    }));
    const curPick = {};
    rows.forEach((r, i) => { const s = r.opts.find(o => o.selected); curPick[i] = s ? s.k : 0; });
    const curSlots = rows.map(r => ({ allowed: r.opts.map(o => ({ optIndex: o.k, node: o.node, extra: ex(o) })) }));
    const currentCost = m.routeCost(start, curSlots, rows.map((r, i) => i), curPick);
    const res = m.optimize(start, slots, curPick);
    if (!res) return { rows, error: 'No valid order fits your locks, pins and quest order.' };
    const placed = new Set();
    const currentValid = rows.every((r, i) => {
      const ok = r.allowed.some(o => o.k === curPick[i]) && slots[i].preds.every(p => placed.has(p));
      placed.add(i); return ok;
    });
    const same = res.order.every((s, i) => s === i) && res.order.every(s => res.pick[s] === curPick[s]);
    const plain = rows.map(r => ({ allowed: r.opts.map(o => ({ optIndex: o.k, node: o.node })) }));
    const walk = m.routeCost(start, plain, res.order, res.pick), walkNow = m.routeCost(start, plain, rows.map((r, i) => i), curPick);
    const hours = pk => val ? rows.reduce((h, r, i) => { const op = r.opts.find(x => x.k === pk[i]); return h + ((op && op.value && op.value.hours) || 0); }, 0) : null;
    return { rows, start, currentCost, currentValid, same, cost: res.cost, order: res.order, pick: res.pick, headKey: headKey(),
      mode: val ? 'value' : 'distance', walk, walkNow, speed: val ? val.speed : null, valueHours: hours(res.pick), valueHoursNow: hours(curPick),
      valueFallback: cfg.mode === 'value' && !val };
  }

  // ---- applying ----
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const run = { active: false, stop: false };

  async function applyPlan(m, plan) {
    const targetSigs = plan.order.map(i => plan.rows[i].sig);
    const wantKey = {};
    plan.order.forEach(i => { wantKey[plan.rows[i].sig] = plan.rows[i].opts[plan.pick[i]].key; });
    const sigSet = targetSigs.slice().sort().join('|');
    const guard = () => {
      if (run.stop) throw new Error('Stopped.');
      if (headKey() !== plan.headKey) throw new Error('CHANGED');
      const now = filledSlots().map(s => m.slotSig(s));
      if (now.slice().sort().join('|') !== sigSet) throw new Error('CHANGED');
      return now;
    };
    let steps = 0;
    for (const sig of targetSigs) { // 1) option picks
      const now = guard();
      const idx = now.indexOf(sig);
      const sl = S.taskQueue[idx];
      const k = sl.options.findIndex(o => m.optKey(o) === wantKey[sig]);
      if (k < 0 || (sl.selectedIndex || 0) === k) continue;
      await pace(); guard();
      status('Selecting option ' + (k + 1) + ' on row ' + (idx + 2) + '…');
      conn.send('task_queue_select', { slotIndex: idx, optionIndex: k });
      await conn.waitFor(() => { const q = S.taskQueue || []; return q[idx] && m.slotSig(q[idx]) === sig && (q[idx].selectedIndex || 0) === k; }, 5000);
      steps++;
    }
    for (let p = 0; p < targetSigs.length; p++) { // 2) order: each row straight to its final place
      const now = guard();
      let cur = -1;
      for (let i = p; i < now.length; i++) if (now[i] === targetSigs[p]) { cur = i; break; }
      if (cur < 0 || cur === p) continue;
      await pace(); guard();
      status('Moving row ' + (cur + 2) + ' to row ' + (p + 2) + '…');
      const queueSig = (S.taskQueue || []).map(s => m.slotSig(s));
      conn.send('task_queue_reorder', { fromSlot: cur, toSlot: p, queueSig });
      await conn.waitFor(() => filledSlots().map(s => m.slotSig(s))[p] === targetSigs[p], 5000);
      steps++;
    }
    return steps;
  }

  /**
   * Rows worth rerolling (value mode): the row's best allowed option is worth much less than a typical row.
   * A typical new row is estimated as the average best value of your current rows. Rows with locks, pins or
   * quest/scroll steps are never rerolled. Returns [{ index, best, typical }].
   */
  function rerollCandidates(m, rows) {
    if (cfg.mode !== 'value' || !cfg.allowRerolls) return [];
    if (!valueOptions(m, rows)) return [];
    const credits = (S.customState && S.customState.rerollCredits) || S.player.rerollCredits || 0;
    const best = rows.map(r => Math.max(...r.allowed.map(o => (o.value ? o.value.hours : -Infinity))));
    const ok = best.filter(isFinite);
    if (ok.length < 2) return [];
    const typical = ok.reduce((a, b) => a + b, 0) / ok.length;
    const cost = 5 * (cfg.creditHours || 0);
    const out = [];
    rows.forEach((r, i) => {
      if (r.user || r.pinned || r.chainOpts || r.opts.some(o => o.quests.length || o.scrolls.length)) return;
      const b = isFinite(best[i]) ? best[i] : -Infinity;
      if (typical - b > cost + cfg.rerollMargin) out.push({ index: i, best: b, typical });
    });
    out.sort((a, b) => a.best - b.best);
    const allowedN = Math.max(0, Math.min(cfg.maxRerolls, Math.floor((credits - cfg.rerollReserve) / 10)));
    return out.slice(0, allowedN);
  }

  async function doRerolls(m) {
    const rows = analyse(m);
    const cands = rerollCandidates(m, rows);
    let n = 0;
    for (const c of cands) {
      if (run.stop) break;
      const sig = rows[c.index].sig;
      const idx = filledSlots().map(sl => m.slotSig(sl)).indexOf(sig);
      if (idx < 0) continue;
      await pace();
      status('Rerolling row ' + (idx + 2) + ' (best option ' + c.best.toFixed(2) + ' h vs typical ' + c.typical.toFixed(2) + ' h)…');
      conn.send('task_queue_reroll', { slotIndex: idx });
      try { await conn.waitFor(() => { const q = S.taskQueue || []; return q[idx] && m.slotSig(q[idx]) !== sig; }, 5000); n++; } catch (e) { break; }
    }
    return n;
  }

  /** Check (doApply=false) or Run (doApply=true). Calls onPlan(plan) whenever a plan is made. */
  async function execute(doApply, onPlan) {
    if (run.active) { run.stop = true; return; }
    run.active = true; run.stop = false;
    try {
      if (!S.initialized) throw new Error('No game data yet. Reload the game page with the script enabled.');
      const m = await getModel();
      let rerolled = 0;
      if (doApply) rerolled = await doRerolls(m);
      else { const rc = rerollCandidates(m, analyse(m)); if (rc.length) status('Would reroll row ' + rc.map(c => c.index + 2).join(', ') + '.'); }
      for (let tries = 0; ; tries++) {
        const plan = buildPlan(m);
        onPlan(plan);
        if (plan.error) throw new Error(plan.error);
        if (!doApply) { const rc = rerollCandidates(m, analyse(m)); status('Check only: nothing was changed.' + (rc.length ? ' Run would reroll row ' + rc.map(c => c.index + 2).join(', ') + '.' : '')); break; }
        if (plan.same || (plan.currentValid && plan.cost >= plan.currentCost - 0.5)) { status(plan.mode === 'value' ? 'Already the best picks and order.' : 'Already the best route (' + Math.round(plan.currentCost).toLocaleString() + ').'); break; }
        try {
          const n = await applyPlan(m, plan);
          await sleep(400);
          status('Done: ' + (rerolled ? rerolled + ' reroll' + (rerolled === 1 ? '' : 's') + ', ' : '') + n + ' change' + (n === 1 ? '' : 's') + '. ' + (plan.mode === 'value'
            ? 'Walk ' + (plan.walkNow / plan.speed / 60).toFixed(1) + ' → ' + (plan.walk / plan.speed / 60).toFixed(1) + ' min, value ' + plan.valueHoursNow.toFixed(2) + ' → ' + plan.valueHours.toFixed(2) + ' h.'
            : 'Route ' + Math.round(plan.currentCost).toLocaleString() + ' → ' + Math.round(plan.cost).toLocaleString() + '.'));
          break;
        } catch (e) {
          if (e.message === 'CHANGED' && tries < 2) { status('Your queue changed; planning again…'); await sleep(800); continue; }
          throw e.message === 'CHANGED' ? new Error('Your queue kept changing; stopped. Press Run again.') : e;
        }
      }
    } catch (e) {
      status(e.message || String(e), true);
    } finally {
      run.active = false; run.stop = false;
    }
  }

  return { analyse, valueOptions, valueContext, goldModel, rerollCandidates, buildPlan, execute, describeOption, filledSlots, headOption, isRunning: () => run.active };
}
