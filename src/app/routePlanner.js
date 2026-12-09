// Route optimizer: decides option picks + row order for the task queue, and applies them at a human pace.

import { OLD_STEPS_OFF } from './oldSteps.js';
import { GOLD_PER_ACTION_EST, estimateTaskGold } from './knowledge.js';
import { questRewardsLeft } from './questManager.js';
import { createUnlockValuer } from './unlockValue.js';
import { luckChanceFor, luckChanceEnd, collectionLuckXp } from '../core/rules.js';
import { raidRates } from './raidRates.js';
import { createLogCost } from './logCost.js';
import { endPlayer } from '../core/endState.js';
import { walkVigorXp } from '../core/sim/walking.js';
import { GOLD_POOL } from '../core/sim/rates.js';

// Value mode prices the options by the solve of today's state (planPrices(): app/simApp.js's pricer; Task LP). The
// old tool's estimate (valuation.optionValue) no longer prices picks or rerolls (Steven, 8 Dec 2026).
//  - An option's value is core/sim/optionValue.js optionWorth's net, the hours of the plan it saves (its worth at the
//    plan's prices minus its own hours), and a pixel of walking costs its time at the plan's move speed less what
//    that time and its Vigor XP are worth at the same prices. The pick goes by `firm`: the net without the terms at a
//    one-sided price (optionValue.oneSidedTerms), so such a term alone decides nothing; both figures are shown.
//  - An option the plan can't price (value.unpriced says why: a quest visit, no track, a slay task whose safety check
//    could not run, a task on gold when the gold left after the pending Alms donation is not known) has no value of
//    its own and is chosen only in a row where no option has a plan price (then by the walk alone).
//  - A slay task is priced only when the combat model's safety check passes (slayCheck: a safe loadout, and food for
//    its kills); one that fails is unsafe. The plan's model has no food. The slay tasks picked share the food held
//    (the optimizer's budget).
//  - The bank is threaded through the queue: each row is priced on the bank left by the current task and the picked
//    options of the rows before it (optionWorth's delta: what a task uses and makes), in the queue's order now.
//    Gold: with Alms donations on, the gold left after the donation alms.js is about to make (goldLeft()); with
//    them off, the gold held.
//  - Rerolls: a reroll is made when its expected best net (optionValue.rerollGain, from the queue's own odds, the
//    fresh draws priced on the same bank as the row) beats the row's best net by more than its credits cost at the
//    plan's price of a credit, with and without the one-sided terms.
//  - With no solve of today's state yet (it takes a second or two after the game data arrives) the plan goes by
//    distance, makes no reroll, and says so (plan.planOff).
export function createRoutePlanner({ conn, cfg, getModel, status, knowledge, planPrices = null, goldLeft = null }) {
  const unlockValuer = createUnlockValuer({ cfg, knowledge });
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
    if (m.setTeleport) m.setTeleport(S.player && S.player.activePotions && S.player.activePotions.teleport, cfg.teleportChargeFactor);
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
  function goldRatesBySkill(m, p, ad, overhead = {}) {
    const goldPerHour = {};
    const xpT = m.xpTable && m.xpTable.xpForLevel;
    const gpaAt = (sk, a) => {
      const y = knowledge && knowledge.yieldOf(sk, a.id);
      return y && y.n >= 20 && y.items.gold ? y.items.gold / y.n : estimateTaskGold({ skill: sk, tier: a.tier || 0, quantity: 1 }) * (knowledge ? knowledge.goldScale() : 1);
    };
    // Best gold/h and its XP/h at a given level (higher tiers pay far more gold).
    const atLevel = (sk, sd, L) => {
      const pl = { ...p, skills: { ...p.skills, [sk]: { ...(p.skills[sk] || {}), level: L } } };
      let best = null;
      for (const a of sd.activities || []) {
        if ((a.level || 1) > L) continue;
        const r = m.skilling.activityRate(pl, sk, a);
        if (!r) continue;
        const oh = overhead[sk] || 1;
        const gph = gpaAt(sk, a) * 3600 / (r.secPerProgress * oh);
        if (!best || gph > best.gph) best = { gph, xph: r.xpPerProgress * 3600 / (r.secPerProgress * oh) };
      }
      return best;
    };
    // Average gold/h over the rest of the way to 99 in that skill (it pays more as you level), so Alms isn't
    // judged on today's tier-0 payouts.
    for (const sk of Object.keys(GOLD_PER_ACTION_EST)) {
      const sd = ad[sk]; if (!sd) continue;
      const L0 = (p.skills[sk] && p.skills[sk].level) || 1;
      let hrs = 0, gold = 0;
      if (xpT) {
        let xp = (p.skills[sk] && p.skills[sk].xp) || 0;
        for (let L = L0; L < 99; L++) {
          const b = atLevel(sk, sd, L); if (!b || !b.xph) break;
          const next = xpT[L + 1]; if (next == null || next <= xp) { continue; }
          const h = (next - xp) / b.xph; hrs += h; gold += h * b.gph; xp = next;
        }
      }
      const now = atLevel(sk, sd, L0);
      goldPerHour[sk] = hrs > 0 ? gold / hrs : (now ? now.gph : 0);
    }
    return goldPerHour;
  }

  /**
   * Gold per hour on the finished account doing nothing but the best gold activity (Plunder's top tier):
   * what Alms still needs after the rest of the game is earned at this rate.
   */
  function goldEndRate(m, p, ad) {
    let best = 0;
    for (const sk of Object.keys(GOLD_PER_ACTION_EST)) {
      const sd = ad[sk]; if (!sd) continue;
      const pl = endPlayer(m, p); // the finished account: every speed source, skills at 99
      for (const a of sd.activities || []) {
        const r = m.skilling.activityRate(pl, sk, a);
        if (!r) continue;
        const y = knowledge && knowledge.yieldOf(sk, a.id);
        const gpa = y && y.n >= 20 && y.items.gold ? y.items.gold / y.n : estimateTaskGold({ skill: sk, tier: a.tier || 0, quantity: 1 }) * (knowledge ? knowledge.goldScale() : 1);
        best = Math.max(best, gpa * 3600 / r.secPerProgress);
      }
    }
    return best * (cfg.skillTimeShare || 0.8); // walking and banking between tasks
  }
  /** Alms hours: gold comes in alongside the rest of the game; what's still missing then is farmed at the end rate. */
  function almsTwoPhase(left, perHour, gameHours, endRate) {
    if (!(left > 0)) return 0;
    const during = perHour * gameHours;
    if (during >= left || !(endRate > 0)) return perHour > 0 ? left / perHour : Infinity;
    return gameHours + (left - during) / endRate;
  }

  let goldMemo = { key: null, val: null, at: 0 };
  function goldModel(m, p, ad) {
    const gk = JSON.stringify([Object.values(p.skills || {}).map(v => v.level), S.customState && S.customState.weights && S.customState.weights.skills, knowledge && knowledge.goldScale(), knowledge && Math.round(knowledge.goldPerHour() || 0)]);
    if (goldMemo.key === gk && Date.now() - goldMemo.at < 60000) return goldMemo.val;
    goldMemo = { key: gk, val: goldModelRaw(m, p, ad), at: Date.now() };
    return goldMemo.val;
  }
  function goldModelRaw(m, p, ad) {
    const V = m.valuation;
    // Long-run gold income: share of play in each gold skill × its average gold/h on the way to 99, plus other
    // gold (kills, quests). Today's measured income is shown separately; it understates later tiers.
    const by = goldRatesBySkill(m, p, ad);
    const w = (S.customState && S.customState.weights && S.customState.weights.skills) || {};
    const keys = Object.keys(w).filter(k => k !== 'luck');
    const z = keys.reduce((a, k) => a + Math.pow(1.25, w[k] || 0), 0) || 1;
    let perHour = cfg.otherGoldPerHour;
    for (const [k, g] of Object.entries(by)) perHour += cfg.skillTimeShare * (k in w ? Math.pow(1.25, w[k] || 0) / z : 1 / 16) * g;
    const measured = knowledge && knowledge.goldPerHour();
    const almsXp = (p.skills.alms && p.skills.alms.xp) || 0;
    const qr = questRewardsLeft(m, S.quests);
    // quest rewards still to come: their Alms XP and their gold (donated) count towards Alms
    const rest = V.hoursToMax(p, ad, null, null, null, { ...cfg, questXp: qr.xp, endPlayer: endPlayer(m, p) }).skillsTotal;
    const endRate = goldEndRate(m, p, ad);
    const almsHours = almsTwoPhase(Math.max(0, V.targetXp('alms') - almsXp - (qr.xp.alms || 0) - qr.gold) / (1 + m.skilling.xpBonus(p, 'alms')), perHour, isFinite(rest) ? rest : 0, endRate);
    const weight = almsHours >= rest ? 1 : Math.pow(almsHours / Math.max(rest, 1), 2);
    // while Alms finishes after everything else, one more gold now saves a gold of end-game farming
    const lateFarm = almsHours > rest && endRate > perHour;
    return { goldPerHour: perHour, endGoldPerHour: endRate, measuredNow: measured || null, bySkill: by, measured: !!measured, almsHours, restHours: rest, weight, goldValuePerHour: lateFarm ? endRate : (weight > 0 ? perHour / weight : 0),
      finishHours: Math.max(rest, almsHours), scale: knowledge ? knowledge.goldScale() : 1, samples: knowledge ? knowledge.taskGoldSamples() : 0 };
  }

  /** Everything the valuation needs about you right now (shared with the points planner). */
  let ctxMemo = { at: 0, val: null, key: null }, ctxBuilding = false;
  let goalValues = null; // { itemId: { need, unit } } from planned crafts / brews
  function setGoals(g) { goalValues = g; ctxMemo.val = null; }
  let craftCostFn = null;
  function setCraftCost(fn) { craftCostFn = fn; ctxMemo.val = null; }
  function valueContext(m) {
    const ck = JSON.stringify([cfg.logHours, cfg.horizonHours, cfg.mode, (S.player && S.player.bank || []).length]);
    if (ctxMemo.val && ctxMemo.key === ck && Date.now() - ctxMemo.at < 15000) return ctxMemo.val;
    // While it's being built, item values used inside (e.g. a craft's cost) ask for it again: give them the last one
    // (or none) instead of starting over, which would recurse forever.
    if (ctxBuilding) return ctxMemo.val || null;
    ctxBuilding = true;
    let v;
    try { v = valueContextRaw(m); } finally { ctxBuilding = false; }
    ctxMemo = { at: Date.now(), val: v, key: ck };
    return v;
  }
  function valueContextRaw(m) {
    const V = m.valuation, p = S.player;
    if (!V || !p || !p.skills) return null;
    V.setGoalMode(cfg.goal || 'log');
    const ad = m.skilling.getActivitiesData();
    if (!ad) return null;
    const g = goldModel(m, p, ad);
    const goldPerHour = g.goldValuePerHour;
    const rates = { ...V.bestRates(p, ad), alms: goldPerHour };
    const recipe = knowledge ? knowledge.recipe : () => null;
    const have = id => V.have(p, id);
    const collected = V.collectedOf(p);
    const almsDone = ((p.skills.alms && p.skills.alms.xp) || 0) >= V.targetXp('alms');
    const lever = (S.customState && S.customState.weights && S.customState.weights.skills && S.customState.weights.skills.luck) || 0;
    const luckLv = (p.skills.luck && p.skills.luck.level) || 1;
    const logLeft = Math.max(0, (p.collectionsTotal || 0) - (p.collectionsCount || 0));
    const rr = raidRates(m, p, knowledge);
    const guesses = { ...cfg, delveXpPerHourGuess: rr.delveEnd || cfg.delveXpPerHourGuess, fortifyXpPerHour: rr.fortifyEnd || 0, fortifyMeasured: !!(rr.cal && rr.cal.measured), endPlayer: endPlayer(m, p), questXp: questRewardsLeft(m, S.quests).xp, luck: { chance: (luckChanceFor(p, lever, false, null, m.items) + luckChanceEnd(lever)) / 2, logXp: logLeft * collectionLuckXp((luckLv + 99) / 2) } };
    const hm = V.hoursToMax(p, ad, null, null, g.goldPerHour, guesses);
    const hoursLeft = hm.per;
    // Gear drops: worth an estimated cfg.gearUpgradeHours per tier above the best you have in that slot.
    const bestTier = {};
    for (const lo of Object.values(p.equipmentLoadouts || {})) for (const [slot, id] of Object.entries(lo || {})) {
      const it = m.items[id]; if (it) bestTier[slot] = Math.max(bestTier[slot] || 0, it.tier || 0);
    }
    const gearUpgrade = id => { const it = m.items[id]; if (!it || !it.slot) return 0; const d = (it.tier || 0) - (bestTier[it.slot] || 0); return d > 0 ? d * cfg.gearUpgradeHours : 0; };
    // For unlock values: the food and ammo you'll still use in fights (a typical fight of your Slay tier), in hours.
    const per = hm.per || {};
    const combatH = Math.max(['strike', 'heft', 'sight', 'draw', 'focus', 'surge'].reduce((a, s2) => a + (per[s2] || 0), 0), per.life || 0, per.slay || 0);
    let ref = null;
    const st = S.slayTask || {};
    const refId = (st.active && st.active.taskId) || ((st.queue || []).map(r => (r.options || [])[r.selectedIndex || 0]).find(o => o && o.taskId) || {}).taskId;
    try { ref = refId ? m.combat.bestFight(p, refId) : null; } catch (e) { ref = null; }
    const unlockCtx = { m, p, ad, V, hm, g, guesses, foodHours: 0, ammoHours: {}, tasksLeft: 0, taskHours: cfg.typicalTaskHours };
    const unlockHours = id => unlockValuer.hours(unlockCtx, id);
    // Every log entry adds 1/total of the collector bonus (up to -1 s per action, +10% XP, success, move speed,
    // double gathers, saved materials) for the rest of the game: the hours that saves is what a new entry is worth.
    let slotHours = cfg.logHours;
    try {
      const N = Math.max(1, Math.min(100, (p.collectionsTotal || 0) - (p.collectionsCount || 0)));
      if (p.collectionsTotal > 0) {
        const hm2 = V.hoursToMax({ ...p, collectionsCount: (p.collectionsCount || 0) + N }, ad, null, null, g.goldPerHour, guesses);
        const d = (hm.skillsTotal - hm2.skillsTotal) / N;
        if (isFinite(d) && d > 0) slotHours = d;
      }
    } catch (e) { /* keep the setting */ }
    const logCost = createLogCost(m, p, { ad, rates, base: slotHours, raidRates: rr });
    const econ = m.economy.context({ p, ad, rates, goldPerHour, have, collected, logHours: logCost, recipe, horizonHours: hm.total || cfg.horizonHours, almsDone,
      goals: goalValues, craftCost: craftCostFn, totalHoursLeft: hm.total, hoursLeft: hm.per, unlockShare: cfg.unlockShare, gearUpgrade, sellFactor: cfg.sellFactor, unlockHours, targetXp: V.targetXp });
    unlockCtx.econ = econ;
    if (ref && isFinite(ref.secPerKill)) {
      const food = m.combat.foods(p)[0];
      const heal = (food && food.heal) || 6;
      const foodId = (food && food.itemId) || 'shrimp';
      unlockCtx.foodHours = combatH * (ref.dmgPerKill / heal) * (3600 / ref.secPerKill) * Math.max(0.001, econ.baseValue(foodId) || 20 / 3600);
      const shots = combatH / 3 * 3600 / Math.max(0.5, (ref.player && ref.player.interval) || 2.4);
      unlockCtx.ammoHours = { arrow: shots * Math.max(0.0005, econ.baseValue('leather_arrow') || 0), missile: shots * Math.max(0.0005, econ.baseValue('dim_missile') || 0) };
    }
    const rp = rerollPolicy(m, hm.total);
    unlockCtx.tasksLeft = rp.tasksLeft;
    return {
      p, ad, econ, rates, speed: V.moveSpeed(p), goldMeasured: !!(knowledge && knowledge.goldPerHour()),
      gold: g,
      o: { activitiesData: ad, econ, logCost, goldPerHour, hoursLeft, taskGold: knowledge ? knowledge.taskGold : null, yieldOf: knowledge ? knowledge.yieldOf : null, recipe, have, creditHours: (rerollPolicy(m, hm.total).creditHours ?? cfg.creditHours), logHours: cfg.logHours, collectedOf: collected },
    };
  }

  /** Value mode: each option's worth in hours, converted to walking-pixel equivalents for the optimizer. */
  // The plan's pricer (app/simApp.js pricer()), or null when there are no plan prices.
  function livePricer() {
    let pr = null;
    try { pr = planPrices ? planPrices() : null; } catch (e) { pr = null; }
    return pr && pr.snap && pr.snap.prices ? pr : null;
  }
  // What a pixel of walking costs at the plan's prices, in hours: 1 / (3600 v) of time, less what an hour of anything
  // earns (snap.time) and the walk's Vigor XP (walking.js walkVigorXp) at the plan's prices. null when the plan has no
  // map, or walking would pay for itself at its prices (then pixels can't be the route's unit).
  function planPxHours(snap) {
    if (!snap.walk || !(snap.walk.v > 0)) return null;
    let timeWorth = 0;
    for (const k in snap.time || {}) timeWorth += snap.time[k];
    const h = (1 - timeWorth) / (3600 * snap.walk.v) - walkVigorXp(1) * ((snap.prices.xp && snap.prices.xp.vigor) || 0);
    return h > 0 ? h : null;
  }
  // The bank the plan's worths start from, by pool, and whether its gold is known: the live bank, its gold replaced
  // by what is left after the pending Alms donation (goldLeft(): a number; undefined: nothing pending, the gold
  // held; null: not known).
  function startStock(live) {
    let stock = null, goldKnown = true;
    try { stock = live.stock ? live.stock() : null; } catch (e) { stock = null; }
    stock = { ...(stock || live.snap.stock || {}) };
    if (GOLD_POOL in stock && goldLeft) {
      let g;
      try { g = goldLeft(stock[GOLD_POOL]); } catch (e) { g = null; }
      if (g === null) goldKnown = false; else if (typeof g === 'number') stock[GOLD_POOL] = Math.max(0, g);
    }
    return { stock, goldKnown };
  }

  // A slay task's safety, from the combat model alone (core/combat.js bestFight): { ok: true } when a safe loadout
  // finishes it on the food held, the unsafe value when none does, null when the check can't run (no fight data).
  function slayCheck(m, p, t) {
    try {
      if (!m.combat || !m.combat.encById || !m.combat.encById[t.taskId]) return null;
      const f = m.combat.bestFight(p, t.taskId);
      if (!f) return { hours: -1e3, spend: 0, unsafe: true, parts: [{ label: 'No safe loadout', hours: -1e3 }] };
      const kills = Math.max(0, (t.killTarget || t.quantity || 0) - (t.killCount || 0));
      // Food: a slay task you can't finish without dying is worse than useless (you die, respawn far away and walk back).
      if (kills > (f.maxKills ?? Infinity)) return { hours: -50, spend: 0, unsafe: true, noFood: true, parts: [{ label: 'Not enough food: you would die after ~' + f.maxKills + ' of ' + kills + ' kills', hours: -50 }] };
      return { ok: true };
    } catch (e) { return null; }
  }

  // Value mode: every option at the prices of the solve of today's state (app/simApp.js pricer()), in hours, turned
  // into walking pixels for the optimizer. false when there is no solve yet (the plan then goes by distance, and
  // lastOff says why). The old tool's estimate is gone (Steven, 8 Dec 2026): an option the plan can't price has no
  // value of its own, and a row takes one only when it has no priced option.
  let lastOff = null;
  // While the old steps are off (app/oldSteps.js) the queue is always planned by the plan's prices, whatever the
  // Queue tab's mode says: the route by distance alone is the old tool's.
  const valueMode = () => OLD_STEPS_OFF || cfg.mode === 'value';
  function valueOptions(m, rows) {
    lastOff = null;
    if (!valueMode()) return false;
    const live = livePricer();
    if (!live) { lastOff = 'no solve of today\'s state yet'; return false; }
    const pxHours = planPxHours(live.snap);
    if (!pxHours) { lastOff = 'walking pays for itself at the plan\'s prices, so pixels can\'t be the route\'s unit'; return false; }
    const perHour = 1 / pxHours; // pixels per hour of value
    const p = S.player;
    let priced = 0, unpriced = 0;
    // the bank, threaded through the queue: the current task first
    const worthOf = (opt, o) => { try { return live.worth(opt, o); } catch (e) { return { unpriced: 'the plan could not price it (' + (e.message || e) + ')' }; } };
    const thread = w => { if (w && !w.unpriced && w.delta) for (const pl in w.delta) stock[pl] = Math.max(0, (stock[pl] || 0) + w.delta[pl]); };
    const { stock, goldKnown } = startStock(live);
    const h = headOption();
    if (h) thread(worthOf(h, { stock }));
    for (const r of rows) {
      r.stockAt = { ...stock };
      for (const opt of r.opts) {
        // a slay task is priced only when the safety check ran and passed: the plan's model has no food
        const safe = opt.slay ? slayCheck(m, p, (opt.opt && opt.opt.task) || {}) : { ok: true };
        let v;
        if (safe && safe.unsafe) { v = safe; opt.planWorth = null; }
        else {
          const w = !safe ? { unpriced: 'the safety check of a slay task could not run' } : worthOf(opt.opt, { node: opt.node || undefined, stock });
          opt.planWorth = w;
          const goldOff = !w.unpriced && w.usesGold && !goldKnown;
          if (!w.unpriced && !goldOff) {
            // hours: what the pick goes by, the plan's hours saved by doing the task (its worth at the plan's prices
            // minus its own hours) without the one-sided terms; net: with them
            v = { hours: w.firm, net: w.net, spend: w.hours, credits: 0, worth: w.worth, rent: w.rent, parts: w.parts, notes: w.notes, variant: w.variant, oneSided: w.oneSided, plan: true };
            priced++;
          } else {
            v = { hours: 0, spend: 0, parts: [], unpriced: goldOff ? 'depends on the gold held when it runs, and the pending Alms donation is not known' : w.unpriced };
            unpriced++;
          }
        }
        opt.value = v;
        opt.extra = v.hours ? -v.hours * perHour : 0;
      }
      // a row with a priced option to choose takes one of those (and stays off an unsafe one)
      if (r.allowed) {
        const planned = r.allowed.filter(o => o.value && o.value.plan);
        if (planned.length) r.allowed = planned;
      }
      // the next row finds the bank this row's picked option leaves
      const sel = r.opts.find(o => o.selected);
      if (sel) thread(sel.planWorth);
    }
    // Food: every slay task picked eats from the same stock (you start each task at full HP, so a task needs its
    // kills' damage less 90% of your HP in healing). Each slay option's need is kept (o.foodNeed) and the optimizer
    // holds the picks' needs together within the food held (buildPlan; core/routeOptimizer.js's budget), whatever is
    // ticked in the game now. The slay task running comes off the food first, by its kills left and without the HP
    // held (the HP now is not known here). An option that alone needs more than is left is marked unsafe.
    let food = null;
    try {
      let budget = m.combat.foods(p).reduce((a, f) => a + f.qty * f.heal, 0);
      const fightOf = t => { const f = t && t.taskId ? m.combat.bestFight(p, t.taskId) : null; return f && f.dmgPerKill >= 0 ? f : null; };
      const killsOf = t => Math.max(0, (t.killTarget || t.quantity || 0) - (t.killCount || 0));
      const head = headOption();
      if (head && head.kind === 'slay' && head.task) { const f = fightOf(head.task); if (f) budget = Math.max(0, budget - f.dmgPerKill * killsOf(head.task)); }
      for (const r of rows) for (const o of r.opts) {
        if (!o.opt || o.opt.kind !== 'slay') continue;
        const t = o.opt.task || {}, f = fightOf(t);
        o.foodNeed = f ? Math.max(0, f.dmgPerKill * killsOf(t) - f.playerHP * 0.9) : 0;
        if (!o.value || o.value.unsafe) continue;
        if (o.foodNeed > budget) {
          o.value = { hours: -50, spend: 0, unsafe: true, noFood: true, parts: [{ label: 'Not enough food (needs ~' + Math.round(o.foodNeed) + ' HP of healing, ' + Math.round(budget) + ' left' + (head && head.kind === 'slay' ? ' after the slay task running' : '') + ')', hours: -50 }] };
          o.extra = o.value.hours * -perHour;
        }
      }
      food = { budget };
    } catch (e) { food = null; /* without the fights' figures there is no food rule */ }
    const snap = live.snap;
    // the prices are those of a later state when the simulator did something first (snap.before: crafts the bank can
    // already make, capes due) or time had passed (snap.t)
    const later = snap.t > 0 || (snap.before && snap.before.length) ? { t: snap.t || 0, before: snap.before || [] } : null;
    return { speed: perHour / 3600, source: 'plan', pricer: live, priced, unpriced, pricesAt: live.at, later, food };
  }

  function buildPlan(m) {
    const rows = analyse(m);
    const start = headNode(m);
    const val = valueMode() ? valueOptions(m, rows) : false;
    const ex = o => (val ? o.extra || 0 : 0);
    const slots = rows.map((r, i) => ({
      allowed: r.allowed.map(o => ({ optIndex: o.k, node: o.node, extra: ex(o), need: (val && val.food && o.foodNeed) || 0 })),
      pinnedAt: r.pinned ? i : null,
      preds: r.preds.slice(),
    }));
    const curPick = {};
    rows.forEach((r, i) => { const s = r.opts.find(o => o.selected); curPick[i] = s ? s.k : 0; });
    const curSlots = rows.map(r => ({ allowed: r.opts.map(o => ({ optIndex: o.k, node: o.node, extra: ex(o) })) }));
    const currentCost = m.routeCost(start, curSlots, rows.map((r, i) => i), curPick);
    // the slay tasks picked share the food held (valueOptions): a hard rule of the optimizer, not a price
    const res = m.optimize(start, slots, curPick, val && val.food ? { budget: val.food.budget } : null);
    if (!res) return { rows, error: 'No valid order fits your locks, pins and quest order.' };
    // food: the HP of healing held for the queue's slay tasks, what the picks need, and what is missing when rows are
    // held to slay tasks the food cannot cover (locks, pins, quest steps, rows with nothing else)
    const food = val && val.food ? { budget: val.food.budget, used: res.need || 0, short: res.short || 0 } : null;
    if (food) for (const i of res.order) for (const o of rows[i].opts) {
      // a slay option left out for the food the picked ones need: said in its tooltip
      const own = rows[i].opts.find(x => x.k === res.pick[i]);
      const left = food.budget - food.used + ((own && own.foodNeed) || 0);
      if (o !== own && o.foodNeed > left && o.value && !o.value.unsafe) o.value = { ...o.value, notes: [...(o.value.notes || []), 'does not fit the food beside the slay tasks picked: needs ~' + Math.round(o.foodNeed) + ' HP of healing, ' + Math.round(Math.max(0, left)) + ' left'] };
    }
    const placed = new Set();
    const currentValid = rows.every((r, i) => {
      const ok = r.allowed.some(o => o.k === curPick[i]) && slots[i].preds.every(p => placed.has(p));
      placed.add(i); return ok;
    });
    const same = res.order.every((s, i) => s === i) && res.order.every(s => res.pick[s] === curPick[s]);
    // real walking and teleport charges of a route (route costs above also carry the price of each charge spent)
    const legs = (order, pk) => {
      let prev = start, px = 0, tp = 0;
      const tier = m.teleportTier ? m.teleportTier() : 0;
      for (const i of order) {
        const op = rows[i].opts.find(x => x.k === pk[i]);
        if (!op || !op.node) continue;
        const d = m.dist(prev, op.node);
        if (tier && d > m.TELE_THRESHOLD[tier]) { tp++; px += m.travelTier(prev, op.node, tier); } else px += d;
        prev = op.node;
      }
      return { px, tp };
    };
    const legsPlan = legs(res.order, res.pick), legsNow = legs(rows.map((r, i) => i), curPick);
    // the picked options' values (the options the plan priced)
    const hours = pk => (val ? rows.reduce((h, r, i) => { const op = r.opts.find(x => x.k === pk[i]); return h + ((op && op.value && op.value.plan && op.value.hours) || 0); }, 0) : null);
    return { rows, start, currentCost, currentValid, same, cost: res.cost, order: res.order, pick: res.pick, headKey: headKey(), food,
      mode: val ? 'value' : 'distance', walk: legsPlan.px, walkNow: legsNow.px, teleports: legsPlan.tp, teleportsNow: legsNow.tp, chargeWorth: m.teleportTier && m.teleportTier() && m.chargeWorth ? m.chargeWorth(m.teleportTier()) : 0, speed: val ? val.speed : null, valueHours: hours(res.pick), valueHoursNow: hours(curPick),
      valueFallback: valueMode() && !val,
      // where the picks' values came from: 'plan' (the prices of the solve of today's state) or 'distance'.
      // pricesLater: the plan's prices are those of a later state ({ t, before }); unpriced: options the plan could
      // not price; planOff: why value mode went by distance (no solve yet).
      source: val ? val.source : 'distance', pricesAt: val ? val.pricesAt : null, pricedByPlan: val ? val.priced : 0, unpriced: val ? val.unpriced : 0,
      pricesLater: val ? val.later : null, planOff: valueMode() && !val ? lastOff : null };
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
  // Rerolls are finite: each finished task gives 1 credit, a reroll costs 5 (so ~1 reroll per 5 rows can be
  // sustained), plus the credits you have banked spread over the rest of the game. So only the worst rows are worth
  // it: those below the matching percentile of the rows you get. Rows are compared by value per hour of the task
  // (not total value, which favours big tasks). Rows with locks, pins or quest/scroll steps are never rerolled.
  function rerollPolicy(m, finishHours) {
    const creditsNow = (S.customState && S.customState.rerollCredits) || S.player.rerollCredits || 0;
    // the budget for the rest of the game also has every unfinished quest's reroll credits (20 each)
    const questCredits = questRewardsLeft(m, S.quests).credits;
    const credits = creditsNow + questCredits;
    if (finishHours == null) { const ad = m.skilling.getActivitiesData(); finishHours = ad ? goldModel(m, S.player, ad).finishHours : 20000; }
    const th = ((S.customState && S.customState.taskHistory) || []).map(t => t.timestamp).filter(Boolean).sort((a, b) => a - b);
    // your pace over the last 20 tasks (early-game tasks were much shorter)
    const rec = th.slice(-21);
    const span = rec.length > 5 ? (rec[rec.length - 1] - rec[0]) / 3.6e6 : 0;
    const tph = span > 1 ? Math.max(0.5, Math.min(10, (rec.length - 1) / span)) : 2;
    const tasksLeft = Math.max(1000, tph * (finishHours || 20000));
    // Credits per task over the rest of the game (game rules: 1 per finished task, 10 per free reward every 12 h,
    // 20 per quest, plus what you hold), at 5 per reroll. A rerolled row is replaced by a new row that can be
    // rerolled too, so r rerolls per task means r / (1 + r) of all rows seen get rerolled.
    const perTask = 1 + (10 * (finishHours || 20000) / 12 + Math.max(0, credits - cfg.rerollReserve)) / tasksLeft;
    const share = Math.min(0.5, (perTask / 5) / (1 + perTask / 5));
    const rates = knowledge ? knowledge.rowRates() : [];
    const sorted = rates.slice().sort((a, b) => a - b);
    // 8 rows are enough to tell a bottom-fifth row from a typical one; waiting for 30 left credits unused for days
    // (tasks take 20-40 minutes each, and the history restarts whenever task values are re-based)
    const q = sorted.length >= 8 ? sorted[Math.floor(share * (sorted.length - 1))] : null;
    const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : null;
    // What one credit is worth: a reroll swaps a row from the bottom share for a typical one (rate gain × a typical
    // task's length), and costs 5 credits.
    let creditHours = null;
    if (q != null) {
      const low = sorted.slice(0, Math.max(1, Math.floor(share * sorted.length)));
      const lowMean = low.reduce((a, b) => a + b, 0) / low.length;
      creditHours = Math.min(0.2, Math.max(0, (mean - lowMean) * cfg.typicalTaskHours) / 5);
    }
    return { credits, creditsNow, questCredits, share, threshold: q, mean, samples: sorted.length, tasksLeft, creditHours };
  }

  // Rerolls by the plan's prices (the header; core/sim/optionValue.js rerollGain). A reroll keeps the picked option and
  // rolls two new ones from the lane you are on, so the kept net is the picked option's and the row is skipped when
  // that one has no plan price (the next plan picks the row's best first). A monster you could not finish at its
  // largest task size (the combat model's food check) counts as no better than the kept option. Rows are taken
  // largest gain first while the credits above the reserve last. -> [{ index, best, typical, gain, cost, plan }]
  function planRerolls(m, rows, pricer) {
    const p = S.player, lane = (p && p.queueLane) || 'skills';
    const okMob = new Map();
    const usable = type => {
      if (!type.startsWith('mob:')) return true;
      let ok = okMob.get(type);
      if (ok === undefined) {
        const id = type.slice(4), e = pricer.snap.mobs[id];
        let f = null;
        try { f = m.combat.bestFight(p, id); } catch (err) { f = null; }
        ok = !!f && !!e && !!e.range && e.range.max <= (f.maxKills ?? Infinity);
        okMob.set(type, ok);
      }
      return ok;
    };
    const out = [];
    rows.forEach((r, i) => {
      if (r.user || r.pinned || r.chainOpts || r.opts.some(o => o.quests.length || o.scrolls.length)) return;
      const sel = r.opts.find(o => o.selected);
      if (!sel || !sel.value || !sel.value.plan) return;
      // with the one-sided terms (net) and without them (hours, what the picks go by): it must pay both ways
      const of = f => Math.max(...(r.allowed || r.opts).map(o => (o.value && o.value.plan ? o.value[f] : -Infinity)));
      const best = of('net'), bestFirm = of('hours');
      const g = pricer.reroll({ lane, kept: sel.value.net, best, keptFirm: sel.value.hours, bestFirm, usable, stock: r.stockAt });
      if (g && g.pays) out.push({ index: i, best, typical: g.expected, gain: g.gain, cost: g.credits * g.creditHours, credits: g.credits, plan: true });
    });
    out.sort((a, b) => b.gain - a.gain);
    const creditsNow = (S.customState && S.customState.rerollCredits) || (p && p.rerollCredits) || 0;
    let left = creditsNow - cfg.rerollReserve;
    const take = [];
    for (const c of out) { if (take.length >= cfg.maxRerolls || left < c.credits) break; left -= c.credits; take.push(c); }
    return take;
  }

  function rerollCandidates(m, rows) {
    if (!valueMode() || !cfg.allowRerolls) return [];
    const val = valueOptions(m, rows);
    // by the plan's rule alone: no reroll without a solve, or when it has no queue model to give the odds
    if (!val || !val.pricer.snap.queue) return [];
    return planRerolls(m, rows, val.pricer);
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
      status('Rerolling row ' + (idx + 2) + ' (best option ' + c.best.toFixed(2) + ' h against the plan, a new roll is expected to reach ' + c.typical.toFixed(2) + ' h; its ' + c.credits + ' credits are worth ' + c.cost.toFixed(2) + ' h)…');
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
        // The queue goes by the plan's prices only (app/oldSteps.js): a plan by walking distance (the Queue tab set to
        // distance, or no solve of today's state yet) is shown, and nothing is sent for it.
        if (doApply && OLD_STEPS_OFF && plan.mode !== 'value') { status('Queue left as it is: ' + (plan.planOff || 'the plan has no prices for it yet') + '.'); break; }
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

  return { analyse, valueOptions, valueContext, livePricer, setGoals, setCraftCost, goldModel, rerollPolicy, goldRatesBySkill, goldEndRate, rerollCandidates, buildPlan, execute, describeOption, filledSlots, headOption, isRunning: () => run.active };
}
