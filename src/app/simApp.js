// The solve of today's state, kept up to date for the live account: the prices the Automator's picks go by, what each
// missing unlock drop is worth, and the talent plan. Read-only: it changes nothing in the game.
//
// createSimApp({ conn, getModel, knowledge, rewards?, pollMs?, engine?, recipeBook?, livePrices?, nowDebounceMs?,
//                nowInline?, locks? })
//   -> { getNowPrices(), nowError(), requestNow(), nowOn(), refreshNow(), onNowPrices(fn), pricer(),
//        getBoosts(), onBoosts(fn), talents(respec), onTalents(fn), stop() }
//
// Live prices: the plan's prices at the account's state now, for the Automator's picks (app/routePlanner.js value
// mode). core/sim/optionValue.js nowPrices: the solve of the live account as it stands, with the context's own (live)
// levers; no quest is walked and no gold donated first. It never runs the game to its end. Worked out in the solve's
// worker (engine.now; without a worker only with nowInline, tests) while livePrices() says so, nowDebounceMs after
// each game message the Automator updates on (autoMode.js AUTO_TRIGGERS) and every pollMs, and only when the state's
// signature (nowSigOf) has changed: the levels, the log count, the quests, the bank's pools by bucket, the
// measurements, the levers, the goals and the task queue's weights. getNowPrices() gives the last ones with their
// time; pricer() prices a queue option at them with the bank as it is now. When a computation fails there are no
// prices (the last ones were another state's): pricer() is null, nowError() says why, and that state is not asked
// again until it moves.
//
// The context (simContext): the activity data, the current skill levers and the shared-pool credits they and the
// unspent credits make (points.js leverCost, as planSkillLevers counts its budget), the measurements per
// gold-skill tier (knowledge's action yields), the Fortress run model once the lobby has been seen (raidRates.
// fortressCal; never ctx.measured.fortify, a test-only override), the measured Treasure Scroll step completions
// (knowledge.scrollSteps, ctx.measured.scrollSteps: a check only since Task 7h2, the simulator costs scroll steps from
// the map and does not read it), the recorded
// task recipes (ctx.measured.recipes: the bank's raws and products by pool), the processing inputs used per action
// (knowledge.inputUse, ctx.measured.inputUse: Ruling AL) and the hours until the next Thank You claim. No ctx.goals: the default goals (every skill's target XP), so the whole collection log is required.
// The account is a copy of the live player with the gold held in the bank and bag as p.gold (accountSnapshot).

import { skillEarned } from '../core/sim/credits.js';
import { skillYieldRates } from '../core/sim/firsts.js';
import { stallMixes, panelOpen } from '../core/sim/barter.js';
import { leverCost } from '../core/points.js';
import { fortressCal } from './raidRates.js';
import { materialStock, MIN_INPUT_ACTIONS, GOLD_POOL } from '../core/sim/rates.js';
import { nowPrices, nowBoosted, nowBoostedStages, optionWorth, rerollGain } from '../core/sim/optionValue.js';
import { talentPlan } from '../core/sim/talentPlan.js';
import { boostWorths, boostTable, boostCandidates } from '../core/sim/boosts.js';
import { laterBounds, stageLater, stageOf } from '../core/sim/stages.js';
import { AUTO_TRIGGERS } from './autoMode.js';

/** The simulator's ctx for the live account (see the header). */
/** The player's point locks as the lever search reads them (sim/levers.js ctx.locks); null when nothing is locked. */
export function lockSpec(locks) {
  if (!locks) return null;
  const out = { skills: {}, inner: {}, acts: {} };
  for (const [k, v] of Object.entries(locks.leverLocks || {})) {
    if (!v) continue;
    if (k.endsWith(':inner')) out.inner[k.slice(0, -6)] = true; else out.skills[k] = true;
  }
  for (const [sk, list] of Object.entries(locks.innerLocks || {})) for (const [k, v] of Object.entries(list || {})) {
    const mt = v && /^a:(.+):weight$/.exec(k);
    if (mt) (out.acts[sk] = out.acts[sk] || {})[mt[1]] = true;
  }
  return Object.keys(out.skills).length || Object.keys(out.inner).length || Object.keys(out.acts).length ? out : null;
}

export function simContext({ m, conn, knowledge, rewards, recipeBook = null, locks = null }) {
  const ad = m.skilling && m.skilling.getActivitiesData ? m.skilling.getActivitiesData() : null;
  const cs = conn.state.customState;
  const cur = cs && cs.weights && cs.weights.skills;
  // food: the plan's fights eat (sim/food.js; the food rows of every LP split)
  const ctx = { ad, levers: cur ? { ...cur } : {}, food: true };
  // the node levers ({ skill: { nodeId: lever } }): which node a task is at (sim/walking.js node odds)
  if (cs && cs.weights && cs.weights.nodes) ctx.nodeLevers = cs.weights.nodes;
  // the game script's crafting recipes (gameScript.recipeBookFrom; sim/crafting.js), when the caller has them
  if (recipeBook) ctx.recipeBook = recipeBook;
  // the task queue (sim/taskQueue.js): the Task Weights levers, the slay data and the master the queue rolls from
  if (cs && cs.weights && cs.slayData) ctx.taskQueue = { weights: cs.weights, slayData: cs.slayData || null, master: (conn.state.player && conn.state.player.queueMaster) || 'tier1' };
  // the levers the player has locked: the solve's weight points leave them as they are
  const ls = ctx.taskQueue ? lockSpec(locks) : null;
  if (ls) ctx.taskQueue.locks = ls;
  if (cur) ctx.leverBudget = Object.values(cur).reduce((a, v) => a + leverCost(v || 0), 0) + (cs.totalSkillCredits || 0);
  // each skill's own credits earned (its levers' cost + unspent: sim/credits.js), for lever phases on its levers
  const sk = skillEarned(cs);
  if (sk) ctx.skillCredits = sk;
  const k = knowledge && knowledge.data ? knowledge.data() : null;
  // (gold is never read from the recordings: sim/rates.js takes the game's published figures)
  ctx.measured = {};
  // the first gold, Jar of Sweat and Jar of Dirt: their measured chance per action (sim/firsts.js skillYieldRates)
  const sy = skillYieldRates(k && k.yields);
  if (Object.keys(sy).length) ctx.measured.skillYields = sy;
  // Barter: each stall's measured item mix (its gold per item at a level: sim/barter.js) and the recorded panels
  const bs = stallMixes(k && k.yields);
  if (Object.keys(bs).length) ctx.measured.barterStalls = bs;
  const bp = knowledge && knowledge.barterPanels ? knowledge.barterPanels() : null;
  if (bp && bp.length) ctx.measured.barterPanels = bp;
  const ss = knowledge && knowledge.scrollSteps ? knowledge.scrollSteps() : null;
  if (ss) ctx.measured.scrollSteps = ss;
  // the task inputs and outputs learned from task options: the bank's raws and products by pool (sim/rates.js
  // materialStock, Task 7i)
  if (k && k.recipes && Object.keys(k.recipes).length) ctx.measured.recipes = k.recipes;
  // the processing inputs used per action, successes and fails apart (Ruling AL; sim/rates.js uses a class from
  // MIN_INPUT_ACTIONS actions on)
  const iu = knowledge && knowledge.inputUse ? knowledge.inputUse() : null;
  if (iu && Object.keys(iu).length) ctx.measured.inputUse = iu;
  const p = conn.state.player || {};
  let cal = null;
  try { cal = fortressCal(m, p, knowledge); } catch (e) { cal = null; }
  ctx.fortressCal = cal && cal.measured ? cal : null;
  const ts = rewards && rewards.status ? rewards.status() : null;
  if (ts && ts.thanksReady) ctx.thanksInHours = 0;
  else if (ts && ts.thanksIn > 0) ctx.thanksInHours = ts.thanksIn;
  return ctx;
}

// The measured part of the context as the solve's signature reads it (nowSigOf). A measurement that drifts with every
// action or minute would ask for a new solve all the time, so the signature holds, of the scroll steps, only the count
// of completions per tier (a new completion is a new measurement; held hours passing is not). The inputs per action
// count only per class rates.js uses (MIN_INPUT_ACTIONS actions), to 2 significant figures. The bank is not in this
// signature: bankSig below.
const sig2 = v => (typeof v === 'number' && v > 0 ? Number(v.toPrecision(2)) : v);
function ctxSig(ctx) {
  const c = ctx.fortressCal, me = ctx.measured || {};
  const steps = Object.fromEntries(Object.entries(me.scrollSteps || {}).map(([k, v]) => [k, v && v.n]));
  const recipes = Object.keys(me.recipes || {}).length;
  const yields = Object.fromEntries(Object.entries(me.skillYields || {}).map(([k, v]) => [k, sig2(v.p)]));
  const inputs = Object.keys(me.inputUse || {}).sort().map(k => {
    const u = me.inputUse[k];
    return [k, u.nSuccess >= MIN_INPUT_ACTIONS ? sig2(u.perSuccess) : null, u.nFail >= MIN_INPUT_ACTIONS ? sig2(u.perFail) : null];
  }).filter(x => x[1] != null || x[2] != null);
  // a stall's mix moves the signature when its item count first passes the minimum and then per 2 significant figures
  const stalls = Object.fromEntries(Object.entries(me.barterStalls || {}).map(([k, v]) => [k, sig2(v.items)]));
  return JSON.stringify([!!ctx.ad, !!ctx.recipeBook, ctx.levers, ctx.nodeLevers || null, ctx.leverBudget, ctx.skillCredits || null, steps, c && [c.steps, c.bag, c.rare, c.xpCheck, c.moveBonus, c.satchels, c.lastWaves], recipes, inputs, yields, stalls]);
}
// The bank's raws and products the simulator reads (sim/rates.js materialStock), by pool, each bucketed by powers of 2
// (⌊log2 count⌋; null for none): { pool: bucket }. At 2 significant figures a pool of a few hundred raws crossed a
// boundary every 10 units, so nearly every poll asked for a new solve during play; a bucket moves only when the count
// halves or doubles.
const bucket2 = v => (v >= 1 ? Math.floor(Math.log2(v)) : null);
function bankSig(ctx, p) {
  const stock = materialStock(p, ctx), out = {};
  for (const k in stock) out[k] = bucket2(stock[k]);
  return out;
}

const clone = o => (typeof structuredClone === 'function' ? structuredClone(o) : JSON.parse(JSON.stringify(o)));

/** A copy of the live player for the simulator, with the gold held in the bank and bag as p.gold (sim/state.js). */
export function accountSnapshot(player) {
  const p = clone(player);
  let gold = 0;
  for (const list of [p.bank, p.inventory]) if (Array.isArray(list)) for (const x of list) if (x && x.itemId === 'gold') gold += x.qty || x.count || 0;
  p.gold = gold;
  return p;
}
const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function createSimApp({ conn, getModel, knowledge, rewards = null, pollMs = 60000, engine = null, recipeBook = () => null, livePrices = () => false, nowDebounceMs = 3000, nowInline = false, locks = () => null }) {
  // the live prices: every poll asks again (computeNow does nothing while the state's signature is the same)
  const pollNow = () => { if (nowOn() && !nowTimer && !nowBusy) computeNow(); };

  // --- the plan's prices now (Task LP; header "Live prices") ---
  const nowListeners = [];
  let nowSnap = null, nowEnv = null, nowBusy = false, nowAgain = false, nowTimer = null, nowError = null, nowFailed = null;
  const nowOn = () => { try { return !!livePrices() && (!!engine || nowInline); } catch (e) { return false; } };
  // what the prices depend on: the context's measurements and levers, its goals and its task queue (the Task Weights
  // levers, the slay data and the master: the queue's draw odds and rows), the levels, the log count, the quests
  // done, the bank's pools by bucket (bankSig) and the reroll credits by bucket. (The lane is not in it: the snapshot
  // holds both lanes' odds and the planner reads the lane when it weighs a reroll.)
  function nowSigOf(ctx, p) {
    const lv = {};
    for (const s in p.skills || {}) lv[s] = p.skills[s].level;
    const q = conn.state.quests || {};
    return JSON.stringify([ctxSig(ctx), lv, p.collectionsCount || 0, (q.completed || []).length, Object.keys(q.active || {}).sort(), bankSig(ctx, p), bucket2(p.rerollCredits || 0), ctx.goals || null, ctx.taskQueue || null]);
  }
  // the prices a solve hands the next one for its panels: today's stage's own (the XP prices the stage after lent
  // the snapshot, stage.next.priced, are another state's and are left out), what it draws down of each pool, and
  // for the pools it has no use for the stage after's price and draw (stage.next.pools, .need)
  let panelPrior = null, nowUnpriced = false;
  // The solve's progress, for the bar at the top of the panel (ui/shell.js solveLine): null before the first solve,
  // then { state: 'solving', phase ('start' | 'stage' | 'plan' | 'next'), solves (programmes of that part done),
  // elapsedMs, again (the second pass that prices the Barter panels) } while one runs, { state: 'done', ms, at } or
  // { state: 'failed', error, at } after it. Listeners are told at every change.
  let nowProg = null;
  const progListeners = [];
  const setProg = pr => { nowProg = pr; for (const fn of progListeners) { try { fn(pr); } catch (e) { /* a listener's problem */ } } };
  function priorOf(snap) {
    if (!snap || !snap.prices || !(snap.finish > 0)) return null;
    const lent = (snap.stage && snap.stage.next && snap.stage.next.priced) || [];
    const xp = { ...(snap.prices.xp || {}) };
    for (const s of lent) delete xp[s];
    // a material today's stage has no use for is worth what the stage after pays for it, and the units that stage
    // draws down are kept (stages.js: materials today's stage has no use for)
    const nx = (snap.stage && snap.stage.next) || {}, pool = { ...(snap.prices.pool || {}) }, need = { ...(snap.need || {}) };
    for (const pl in nx.pools || {}) if (!(pool[pl] > 0)) pool[pl] = nx.pools[pl];
    for (const pl in nx.need || {}) need[pl] = (need[pl] || 0) + nx.need[pl];
    // (later: the most a gold can be worth late in the game, from the boosts pass; null until it is known. The
    // solve's Barter windows count their buys at it: barter.js LATE_GOLD_NOTE)
    return { prices: { ...snap.prices, xp, pool }, finish: snap.finish, need, later: { gold: lateGold() } };
  }
  const lateGold = () => (boostState && boostState.bounds && typeof boostState.bounds.gold === 'number' ? boostState.bounds.gold : null);
  async function computeNow() {
    if (nowBusy) { nowAgain = true; return; }
    nowBusy = true;
    try {
      const m = await getModel();
      const p = conn.state.player;
      if (!conn.state.initialized || !p || !p.skills) return;
      const ctx = simContext({ m, conn, knowledge, rewards, recipeBook: recipeBook(), locks: locks() });
      if (!ctx.ad) return;
      // (the solve is the account's as it stands, with the context's own levers, the live ones)
      const sig = nowSigOf(ctx, p);
      if (nowSnap && nowSnap.sig === sig && !nowUnpriced) return;
      if (nowFailed === sig) return; // this state's prices failed: not asked again until it moves (or refreshNow)
      const t0 = now(), at = new Date();
      const modelState = { killFactor: m.combat && m.combat.getKillFactor ? m.combat.getKillFactor() : 1 };
      let snap = null;
      // the Barter panels of this solve are traded at the last solve's prices (simulate.js PANEL_PRIOR_NOTE: a solve
      // has no prices of its own when it prices its panels). The first solve has none, so with panels open it is
      // made once more with its own prices.
      const prior = panelPrior, ctxNow = prior ? { ...ctx, panelPrices: prior } : ctx;
      const again = nowUnpriced;
      setProg({ state: 'solving', phase: 'start', solves: 0, elapsedMs: 0, again });
      const onProg = x => setProg({ state: 'solving', phase: x.phase, solves: x.solves, elapsedMs: now() - t0, again });
      try { snap = engine ? await engine.now({ p: accountSnapshot(p), ctx: ctxNow, modelState }, onProg) : nowPrices(m, accountSnapshot(p), ctxNow, { planLevers: true, staged: true }); }
      catch (e) { snap = { error: String((e && e.message) || e) }; }
      // a failure leaves no prices: the last ones were another state's, so the planner goes back to the old estimate
      // and nowError says why
      if (snap && !snap.error) {
        nowSnap = { at, sig, snap, ms: now() - t0 }; nowEnv = { m, ctx: ctxNow }; nowError = null; nowFailed = null;
        panelPrior = priorOf(snap);
        nowUnpriced = !prior && !!panelPrior && panelOpen((p.skills.barter && p.skills.barter.level) || 1);
        if (nowUnpriced) nowAgain = true;
        attachBoosts(); computeBoosts();
      }
      else { nowSnap = null; nowEnv = null; nowFailed = sig; nowError = (snap && snap.error) || 'the worker gave no prices'; }
      setProg(nowSnap ? { state: 'done', ms: nowSnap.ms, at, hours: snap.finish } : { state: 'failed', error: nowError, at });
      for (const fn of nowListeners) { try { fn(nowSnap); } catch (e) { /* a listener's problem */ } }
    } catch (e) {
      nowError = String((e && e.message) || e);
      if (nowProg && nowProg.state === 'solving') setProg({ state: 'failed', error: nowError, at: new Date() });
    } finally {
      nowBusy = false;
      if (nowAgain) { nowAgain = false; requestNow(); }
    }
  }
  // Boosts (sim/boosts.js): what each missing unlock drop of a monster the account can fight is worth, one more
  // solve each, worked out after the solve of today's state and kept while what they depend on stands: the levels,
  // the log count, the quests done, the points and the boosts themselves (boostSig; the bank and the reroll credits
  // move every few actions and move a boost's worth little, so they do not start a new pass). The last pass's
  // worths stay on the snapshot the picks read until the next pass is in, less the boosts collected since.
  let boostState = null, boostBusy = false, boostAgain = false, boostError = null;
  const boostListeners = [];
  function boostSig(ctx, p, cands) {
    const lv = {};
    for (const s in p.skills || {}) lv[s] = p.skills[s].level;
    const q = conn.state.quests || {};
    return JSON.stringify([lv, p.collectionsCount || 0, (q.completed || []).length, ctx.levers, (ctx.taskQueue && ctx.taskQueue.weights) || null, ctx.goals || null, cands.map(c => c.key)]);
  }
  function attachBoosts() {
    if (!nowSnap || !nowEnv) return;
    const p = conn.state.player;
    // (a new snapshot object whenever its boosts change: optionValue.js keeps its reroll figures per snapshot object)
    const live = boostState && p ? new Set(boostCandidates(nowEnv.m, p, nowSnap.snap).map(c => c.key)) : null;
    const table = live ? boostTable(boostState.list.filter(b => live.has(b.key))) : null;
    const { boosts: had, ...rest } = nowSnap.snap;
    if (table && table.list.length) nowSnap.snap = { ...rest, boosts: table };
    else if (had) nowSnap.snap = rest;
  }
  async function computeBoosts() {
    if (!nowSnap || !nowEnv || (!engine && !nowInline) || (engine && !engine.boosts)) return;
    if (boostBusy) { boostAgain = true; return; }
    const p = conn.state.player, { m, ctx } = nowEnv, snap = nowSnap.snap;
    if (!p || !p.skills) return;
    const cands = boostCandidates(m, p, snap), sig = boostSig(ctx, p, cands);
    if (boostState && boostState.sig === sig) return;
    // (with no candidate the worker is still asked: its answer carries the late-game price bounds, stages.js laterBounds)
    if (!cands.length && !engine) { boostState = { sig, at: new Date(), base: null, list: [], ms: 0 }; boostError = null; attachBoosts(); return; }
    boostBusy = true;
    const t0 = now();
    try {
      const job = { p: accountSnapshot(p), ctx, modelState: { killFactor: m.combat && m.combat.getKillFactor ? m.combat.getKillFactor() : 1 }, snap: { mobs: snap.mobs, rolls: snap.rolls || {} } };
      const r = engine ? await engine.boosts(job) : await boostWorths(m, job.p, job.snap, q => nowBoostedStages(m, q, ctx));
      // (without the worker: the same check the worker adds to its answer, stages.js stageLater)
      if (!engine && r && !r.error && !ctx.goals) { try { const b = laterBounds(m, job.p, ctx); r.later = stageLater(m, job.p, ctx, b); r.bounds = b ? { gold: b.gold, luck: b.luck } : null; } catch (e) { r.later = null; } }
      if (r && !r.error) { boostState = { sig, at: new Date(), base: r.base, list: r.list, later: r.later || null, bounds: r.bounds || null, ms: now() - t0 }; boostError = null; }
      else boostError = (r && r.error) || 'the worker gave no boost values';
      attachBoosts();
      // the late-game price of gold came in or moved: the solve's Barter windows count their buys at it, so the
      // solve is made once more with it (as the first solve is made again with its own prices)
      if (panelPrior && (panelPrior.later ? panelPrior.later.gold : null) !== lateGold()) { panelPrior = { ...panelPrior, later: { gold: lateGold() } }; nowUnpriced = true; requestNow(); }
      for (const fn of boostListeners) { try { fn(boostState); } catch (e) { /* a listener's problem */ } }
    } catch (e) {
      // (a newer pass ended this one: nothing to report)
      if (!/superseded/.test(String((e && e.message) || e))) boostError = String((e && e.message) || e);
    } finally {
      boostBusy = false;
      if (boostAgain) { boostAgain = false; computeBoosts(); }
    }
  }
  // Talents by the solve (sim/talentPlan.js): where the free points go and whether a re-spec pays. Worked out when
  // asked for (app/talentApp.js), in the solve's worker, for the account's trees, its Delve and Fortify levels and the
  // re-specs to weigh (the signature), and kept until those change. The credit price is the solve of today's state's
  // own (its credit pool's price; 0 when the plan has credits to spare).
  let talentState = null, talentBusy = null, talentError = null;
  const talentListeners = [];
  const lvl = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  function talentsFor(respec = {}) {
    if (!nowSnap || !nowEnv || (!engine && !nowInline) || (engine && !engine.talents)) return null;
    const p = conn.state.player;
    if (!p || !p.skills) return null;
    const sig = JSON.stringify([p.raidTrees || null, lvl(p, 'delve'), lvl(p, 'fortify'), !!respec.delve, !!respec.fortify]);
    if (talentState && talentState.sig === sig) return { state: 'ready', ...talentState };
    if (talentError && talentError.sig === sig) return { state: 'error', error: talentError.error };
    if (talentBusy !== sig) computeTalents(sig, { delve: !!respec.delve, fortify: !!respec.fortify });
    return { state: 'pending' };
  }
  async function computeTalents(sig, respec) {
    talentBusy = sig;
    const t0 = now(), p = conn.state.player, { m, ctx } = nowEnv;
    const pool = nowSnap.snap.prices && nowSnap.snap.prices.pool;
    const creditHours = (pool && pool['q:credits']) || 0;
    try {
      const job = { p: accountSnapshot(p), ctx, modelState: { killFactor: m.combat && m.combat.getKillFactor ? m.combat.getKillFactor() : 1 }, creditHours, respec };
      const solve = q => { const s = nowBoosted(m, q, ctx, { staged: !ctx.goals && !!stageOf(m, q) }); return s ? { finish: s.finish, sampling: s.sampling || 0 } : null; };
      const r = engine ? await engine.talents(job) : await talentPlan(m, job.p, solve, { creditHours, respec });
      if (talentBusy !== sig) return; // a newer request took over
      if (r && !r.error) { talentState = { sig, at: new Date(), plan: r, creditHours, respec, ms: now() - t0 }; talentError = null; }
      else talentError = { sig, error: (r && r.error) || 'the worker gave no talent plan' };
    } catch (e) {
      if (talentBusy !== sig || /superseded/.test(String((e && e.message) || e))) return;
      talentError = { sig, error: String((e && e.message) || e) };
    } finally {
      if (talentBusy === sig) { talentBusy = null; for (const fn of talentListeners) { try { fn(); } catch (e) { /* a listener's problem */ } } }
    }
  }
  function requestNow() {
    if (!nowOn()) return;
    if (nowTimer) return; // one pending request serves a burst (bank updates come with every action)
    nowTimer = setTimeout(() => { nowTimer = null; computeNow(); }, nowDebounceMs);
  }
  // the bank now, by pool, as the simulator reads it (and the gold held, where the plan has a gold pool)
  function liveStock() {
    const p = conn.state.player;
    if (!p || !nowEnv) return null;
    const stock = { ...materialStock(p, nowEnv.ctx, nowEnv.m.items) };
    if (GOLD_POOL in nowSnap.snap.stock) {
      let gold = 0;
      for (const list of [p.bank, p.inventory]) if (Array.isArray(list)) for (const x of list) if (x && x.itemId === 'gold') gold += x.qty || x.count || 0;
      stock[GOLD_POOL] = gold;
    }
    return stock;
  }

  const off = conn.onMessage(type => { if (AUTO_TRIGGERS.includes(type) || type === 'game_init') requestNow(); });
  const pollTimer = pollMs > 0 ? setInterval(pollNow, pollMs) : null;

  return {
    /**
     * The plan's prices at the last state they were worked out for (header "Live prices"), or null before the first:
     * { at, prices, finishHours, t, source: 'plan', ms, snap }.
     */
    getNowPrices: () => (nowSnap ? { at: nowSnap.at, prices: nowSnap.snap.prices, finishHours: nowSnap.snap.finish, t: nowSnap.snap.t, before: nowSnap.snap.before || [], oneSided: nowSnap.snap.oneSided || [], source: 'plan', ms: nowSnap.ms, snap: nowSnap.snap } : null),
    /** The solve's progress (see nowProg above), and a listener for its changes (returns its remover). */
    nowProgress: () => nowProg,
    onNowProgress(fn) { progListeners.push(fn); return () => { const i = progListeners.indexOf(fn); if (i >= 0) progListeners.splice(i, 1); }; },
    /** Why there are no live prices (the last attempt's reason), or null. */
    nowError: () => nowError,
    /** Ask for the live prices again (debounced; nothing is computed while the state's signature is unchanged). */
    requestNow,
    /** Whether the solve of today's state runs at all (value mode with the solve's worker): app/solvePoints.js. */
    nowOn,
    /** Work them out now (no debounce); resolves when done. */
    refreshNow: () => { if (nowTimer) { clearTimeout(nowTimer); nowTimer = null; } nowFailed = null; return computeNow(); },
    /** The missing unlock drops' worth at today's state (sim/boosts.js): { at, base, list (best per hour first), busy, error } or null before the first pass. */
    getBoosts: () => (boostState || boostBusy || boostError ? { at: boostState && boostState.at, base: boostState && boostState.base, later: (boostState && boostState.later) || null, list: nowSnap && nowSnap.snap.boosts ? nowSnap.snap.boosts.list : [], valued: boostState ? boostState.list.length : 0, ms: boostState && boostState.ms, busy: boostBusy, error: boostError } : null),
    /**
     * The talent plan by the solve for the account as it is (sim/talentPlan.js), weighing a re-spec of the trees in
     * `respec` ({ delve, fortify }): { state: 'ready', plan, at, creditHours, respec, ms } | { state: 'pending' } (being
     * worked out: onTalents fires when it is in) | { state: 'error', error } | null (no solve of today's state yet).
     */
    talents: talentsFor,
    onTalents(fn) { talentListeners.push(fn); return () => { const i = talentListeners.indexOf(fn); if (i >= 0) talentListeners.splice(i, 1); }; },
    onBoosts(fn) { boostListeners.push(fn); return () => { const i = boostListeners.indexOf(fn); if (i >= 0) boostListeners.splice(i, 1); }; },
    onNowPrices(fn) { nowListeners.push(fn); return () => { const i = nowListeners.indexOf(fn); if (i >= 0) nowListeners.splice(i, 1); }; },
    /**
     * A pricer for the queue's options at the live prices, or null when there are none (or livePrices is off):
     * { at, snap, stock() (the bank now, by pool, as the simulator reads it; null when it can't be read),
     *   worth(option, o) (optionValue.optionWorth, with the bank now unless o.stock is given), reroll(args)
     *   (optionValue.rerollGain) }.
     */
    pricer() {
      if (!nowSnap || !nowEnv || !nowOn()) return null;
      const { m, ctx } = nowEnv, snap = nowSnap.snap, p = conn.state.player, stock = liveStock();
      return {
        at: nowSnap.at, snap,
        stock: () => liveStock(),
        // the most a gold or a Luck XP made today can be worth later, in hours (stages.js laterBounds, worked out
        // with the boosts pass): { gold, luck } (0: that goal is met; null: not known), or undefined before that
        // pass is in or when it gave none
        later: () => (boostState && boostState.bounds ? { gold: boostState.bounds.gold, luck: boostState.bounds.luck } : undefined),
        worth: (option, o) => optionWorth(m, p, ctx, option, snap, { ...(stock ? { stock } : {}), ...(o || {}) }),
        reroll: args => rerollGain(m, p, ctx, snap, args),
      };
    },
    stop() {
      if (pollTimer) clearInterval(pollTimer);
      if (nowTimer) { clearTimeout(nowTimer); nowTimer = null; }
      if (typeof off === 'function') off();
      if (engine) engine.stop();
    },
  };
}
