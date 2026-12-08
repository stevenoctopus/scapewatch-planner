// The whole-game plan: the simulator's plan search (core/sim/optimize.js) run in the worker in short slices, on the
// live account, with what the app has measured. Read-only: it shows the plan, it changes nothing in the game.
//
// createSimApp({ conn, getModel, knowledge, rewards?, searchOpts?, debounceMs?, pollMs?, sliceMs?, livePrices?,
//                nowDebounceMs?, nowInline? })
//   -> { getPlan(), getPrices(keys), onChange(fn), solveNow(), poll(), idle(), status(), stop(),
//        getNowPrices(), nowError(), requestNow(), refreshNow(), onNowPrices(fn), pricer() }
//
// The search: searchPlan.init on a snapshot of the account, then searchPlan.step one candidate at a time inside
// setTimeout(…, 0) slices of at most sliceMs (30 ms) of work. A single simulation can take longer than that (a realistic
// account takes 0.2–1.2 s); a slice always runs at least one step and never starts another once it is past its time.
// Each time the best plan changes it is published (getPlan, onChange).
//
// Re-planning: a level-up, a new unlock or log entry (game messages), or a new measurement (poll(), every pollMs:
// the measured part of the context changed, or the bank's count of a material the current plan draws on halved or
// doubled: bankSig) restarts the search from
// the last best policy. Restarts are debounced
// (debounceMs), so a burst of events causes one restart.
//
// Live prices (Task LP): the plan's prices at the account's state now, for the Automator's picks (app/routePlanner.js
// value mode). core/sim/optionValue.js nowPrices: the LP split of simulate at the live account as it stands, with the
// same context as the search and the context's own (live) levers; no quest is walked and no gold donated first, and
// the search's policy is not applied (the player may not have applied it). It never runs the game to its end. Worked out in the search's worker (engine.now; without a worker only with nowInline, tests) while livePrices()
// says so, nowDebounceMs after each game message the Automator updates on (autoMode.js AUTO_TRIGGERS) and at each
// poll, and only when the state's signature (nowSigOf) has changed: the levels, the log count, the quests, the
// bank's pools by bucket, the measurements, the levers, the goals and the task queue's weights. getNowPrices() gives
// the last ones with their time; pricer() prices a queue option at them with the bank as it is now. When a
// computation fails there are no prices (the last ones were another state's): pricer() is null, nowError() says why,
// and that state is not asked again until it moves. The worker computes them between two candidates of a running
// search, so they can lag by one candidate's simulation (seconds) on top of their own.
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
import { stallMixes } from '../core/sim/barter.js';
import { searchPlan } from '../core/sim/optimize.js';
import { prices } from '../core/sim/prices.js';
import { leverCost } from '../core/points.js';
import { fortressCal } from './raidRates.js';
import { materialStock, MIN_INPUT_ACTIONS, PROCESS_PAIRS, GOLD_POOL } from '../core/sim/rates.js';
import { nowPrices, nowBoosted, nowBoostedStages, optionWorth, rerollGain } from '../core/sim/optionValue.js';
import { talentPlan } from '../core/sim/talentPlan.js';
import { boostWorths, boostTable, boostCandidates } from '../core/sim/boosts.js';
import { laterBounds, stageLater, stageOf } from '../core/sim/stages.js';
import { AUTO_TRIGGERS } from './autoMode.js';

const TRIGGERS = new Set(['level_up', 'collection_unlocked', 'unlocks_update', 'cape_unlock', 'game_init']);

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

// What a restart depends on besides levels and unlocks (those come as game messages): the measurements, points and
// bank materials. A measurement that drifts with every action or minute would restart the search all the time, so the
// signature holds, of the scroll steps, only the count of completions per
// tier (a new completion is a new measurement; held hours passing is not). The inputs per action count only per class
// rates.js uses (MIN_INPUT_ACTIONS actions), to 2 significant figures. The bank (Task 7i fix 1, M5; coarse since fix 2,
// N4) is not in this signature: bankSig below.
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
  // a stall's mix restarts the search when its item count first passes the minimum and then per 2 significant figures
  const stalls = Object.fromEntries(Object.entries(me.barterStalls || {}).map(([k, v]) => [k, sig2(v.items)]));
  return JSON.stringify([!!ctx.ad, !!ctx.recipeBook, ctx.levers, ctx.nodeLevers || null, ctx.leverBudget, ctx.skillCredits || null, steps, c && [c.steps, c.bag, c.rare, c.xpCheck, c.moveBonus, c.satchels, c.lastWaves], recipes, inputs, yields, stalls]);
}
// The bank's raws and products the simulator reads (sim/rates.js materialStock), by pool, each bucketed by powers of 2
// (⌊log2 count⌋; null for none): { pool: bucket }. Task 7i fix 2 (N4): at 2 significant figures a pool of a few
// hundred raws crossed a boundary every 10 units, so nearly every poll restarted the search during play; a bucket
// moves only when the count halves or doubles. A poll compares only the pools the current plan's material rows draw
// on (the simulate result's poolsUsed: a real-input track with time in some split); a pool the plan never draws on
// does not restart the search, whatever its count.
const bucket2 = v => (v >= 1 ? Math.floor(Math.log2(v)) : null);
function bankSig(ctx, p) {
  const stock = materialStock(p, ctx), out = {};
  for (const k in stock) out[k] = bucket2(stock[k]);
  return out;
}
/** Whether the bank moved past its bucket (bankSig) in any of `pools` between signatures a and b. */
function bankMoved(a, b, pools) {
  for (const k of pools || []) if ((a[k] ?? null) !== (b[k] ?? null)) return true;
  return false;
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

export function createSimApp({ conn, getModel, knowledge, rewards = null, searchOpts = {}, debounceMs = 5000, pollMs = 60000, sliceMs = 30, manual = false, search = true, engine = null, recipeBook = () => null, livePrices = () => false, nowDebounceMs = 3000, nowInline = false, locks = () => null }) {
  // manual (v0.45.4 hotfix): nothing starts on its own; solveNow() starts a search and later game events / polls
  // restart it only while `armed` (from solveNow until stop or the search finishing). A realistic simulation blocks
  // its thread for seconds, so an always-on search starved everything else in the worker.
  // search false (v0.50.8, Steven 8 Dec 2026: no finish date in the tool): the whole-game search never runs here, not
  // even when asked. The tool decides from the solve of today's state (the live prices below); the whole-game run
  // stays in the repository as a test tool only.
  let armed = search && !manual;
  let gen = 0, searches = 0, cur = null, plan = null, startPolicy = null, lastSig = null, lastBank = {};
  let debounce = null, starting = 0, waiting = 'Waiting for the game data…';
  const listeners = [];
  let priceMemo = { key: null, val: null };

  function publish() {
    const st = cur.st, r = st.best.result;
    startPolicy = st.best.policy;
    const at = cur.t0;
    plan = {
      at: new Date(at),
      finishHours: r.finishHours,
      partialFinishHours: r.partialFinishHours,
      finishAt: r.finishHours != null && Number.isFinite(r.finishHours) ? new Date(at + r.finishHours * 3600e3) : null,
      partialAt: r.partialFinishHours != null && Number.isFinite(r.partialFinishHours) ? new Date(at + r.partialFinishHours * 3600e3) : null,
      next: (r.timeline || []).filter(e => !(e.detail && e.detail.skipped)).slice(0, 10),
      unknown: (r.unknown || []).slice(),
      blocking: (r.blocking || []).slice(),
      excluded: (r.excluded || []).slice(),
      policy: st.best.policy,
      tried: st.tried, done: st.done, search: cur.search,
    };
    cur.published = st.best;
    for (const fn of listeners) { try { fn(plan); } catch (e) { /* a listener's problem */ } }
  }

  function slice(my) {
    if (my !== gen || !cur || cur.gen !== my) return;
    const st = cur.st, t = now();
    try {
      do searchPlan.step(st); while (!st.done && now() - t < sliceMs);
    } catch (e) {
      st.done = true; cur.error = e;
      console.warn('Whole-game plan search stopped:', e);
    }
    if (st.best !== cur.published || st.done) publish();
    // duty cycle: rest as long as this slice worked, so the search takes at most about half of the worker
    if (!st.done) setTimeout(() => slice(my), Math.max(0, now() - t));
    else if (manual) armed = false;
  }

  async function start() {
    if (debounce) { clearTimeout(debounce); debounce = null; }
    const my = ++gen;
    starting++;
    try {
      const m = await getModel();
      if (my !== gen) return;
      const p = conn.state.player;
      if (!conn.state.initialized || !p || !p.skills) { waiting = 'Waiting for the game data…'; return; }
      const ctx = simContext({ m, conn, knowledge, rewards, recipeBook: recipeBook(), locks: locks() });
      if (!ctx.ad) { waiting = 'Waiting for skill data from the game (arrives a few seconds after login)…'; return; }
      lastSig = ctxSig(ctx); lastBank = bankSig(ctx, p);
      waiting = null;
      const t0 = Date.now();
      const opts = { ...searchOpts, ...(startPolicy ? { start: startPolicy } : {}) };
      if (engine) return await startRemote(my, m, p, ctx, opts, t0);
      const st = searchPlan.init(m, accountSnapshot(p), ctx, { ...searchOpts, ...(startPolicy ? { start: startPolicy } : {}) });
      cur = { gen: my, st, m, p: null, ctx, t0, search: ++searches, published: null };
      cur.p = st.p;
      publish();
      if (!st.done) setTimeout(() => slice(my), 0);
    } catch (e) {
      waiting = 'Whole-game plan failed: ' + (e && e.message ? e.message : e);
    } finally { starting--; }
  }

  // engine (v0.46.x): the search runs in its own worker (worker/simWorker.js via app/simEngine.js) and this side only
  // keeps its last state: { best: { policy, result }, tried, done }. Resolves on the first plan, as start() does.
  function startRemote(my, m, p, ctx, opts, t0) {
    const st = { best: null, tried: 0, done: false };
    const modelState = { killFactor: m.combat && m.combat.getKillFactor ? m.combat.getKillFactor() : 1 };
    cur = { gen: my, st, m, p: null, ctx, t0, search: ++searches, published: null, remote: true };
    return new Promise(res => {
      engine.start({ p: accountSnapshot(p), ctx, opts, modelState }, u => {
        if (my !== gen) return res();
        if (u.fatal) { waiting = 'Whole-game plan failed: ' + u.fatal; st.done = true; return res(); }
        if (u.best) st.best = u.best;
        st.tried = u.tried; st.done = !!u.done;
        if (u.error) { cur.error = new Error(u.error); console.warn('Whole-game plan search stopped:', u.error); }
        if (st.best && (u.best || st.done)) publish();
        if (st.done && manual) armed = false;
        res();
      });
    });
  }

  function request() {
    if (!armed) return;
    if (debounce) clearTimeout(debounce);
    debounce = setTimeout(() => { debounce = null; start(); }, debounceMs);
  }

  function poll() {
    if (!armed) return;
    getModel().then(m => {
      if (!conn.state.initialized || !conn.state.player || !conn.state.player.skills) return;
      const ctx = simContext({ m, conn, knowledge, rewards, recipeBook: recipeBook(), locks: locks() });
      // the pools the plan being searched draws on (the current best's result: the search's own start bank)
      const used = cur && cur.st.best && cur.st.best.result ? cur.st.best.result.poolsUsed : null;
      if (!plan || ctxSig(ctx) !== lastSig || bankMoved(lastBank, bankSig(ctx, conn.state.player), used)) request();
    }).catch(e => console.warn('Whole-game plan poll failed:', e));
  }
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
  async function computeNow() {
    if (nowBusy) { nowAgain = true; return; }
    nowBusy = true;
    try {
      const m = await getModel();
      const p = conn.state.player;
      if (!conn.state.initialized || !p || !p.skills) return;
      const ctx = simContext({ m, conn, knowledge, rewards, recipeBook: recipeBook(), locks: locks() });
      if (!ctx.ad) return;
      // (no policy: the split is the account's as it stands, with the context's own levers, the live ones; the
      // search's levers are not applied in the game until the player or the Automator applies them)
      const sig = nowSigOf(ctx, p);
      if (nowSnap && nowSnap.sig === sig) return;
      if (nowFailed === sig) return; // this state's prices failed: not asked again until it moves (or refreshNow)
      const t0 = now(), at = new Date();
      const modelState = { killFactor: m.combat && m.combat.getKillFactor ? m.combat.getKillFactor() : 1 };
      let snap = null;
      try { snap = engine ? await engine.now({ p: accountSnapshot(p), ctx, modelState }) : nowPrices(m, accountSnapshot(p), ctx, { planLevers: true, staged: true }); }
      catch (e) { snap = { error: String((e && e.message) || e) }; }
      // a failure leaves no prices: the last ones were another state's, so the planner goes back to the old estimate
      // and nowError says why
      if (snap && !snap.error) { nowSnap = { at, sig, snap, ms: now() - t0 }; nowEnv = { m, ctx }; nowError = null; nowFailed = null; attachBoosts(); computeBoosts(); }
      else { nowSnap = null; nowEnv = null; nowFailed = sig; nowError = (snap && snap.error) || 'the worker gave no prices'; }
      for (const fn of nowListeners) { try { fn(nowSnap); } catch (e) { /* a listener's problem */ } }
    } catch (e) {
      nowError = String((e && e.message) || e);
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
    if (!cands.length) { boostState = { sig, at: new Date(), base: null, list: [], ms: 0 }; boostError = null; attachBoosts(); return; }
    boostBusy = true;
    const t0 = now();
    try {
      const job = { p: accountSnapshot(p), ctx, modelState: { killFactor: m.combat && m.combat.getKillFactor ? m.combat.getKillFactor() : 1 }, snap: { mobs: snap.mobs, rolls: snap.rolls || {} } };
      const r = engine ? await engine.boosts(job) : await boostWorths(m, job.p, job.snap, q => nowBoostedStages(m, q, ctx));
      // (without the worker: the same check the worker adds to its answer, stages.js stageLater)
      if (!engine && r && !r.error && !ctx.goals) { try { r.later = stageLater(m, job.p, ctx, laterBounds(m, job.p, ctx)); } catch (e) { r.later = null; } }
      if (r && !r.error) { boostState = { sig, at: new Date(), base: r.base, list: r.list, later: r.later || null, ms: now() - t0 }; boostError = null; }
      else boostError = (r && r.error) || 'the worker gave no boost values';
      attachBoosts();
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

  const off = conn.onMessage(type => { if (TRIGGERS.has(type)) request(); if (AUTO_TRIGGERS.includes(type) || type === 'game_init') requestNow(); });
  const pollTimer = pollMs > 0 ? setInterval(() => { poll(); pollNow(); }, pollMs) : null;

  const busy = () => !!debounce || starting > 0 || !!(cur && !cur.st.done);

  return {
    /** The last published plan, or null before the first solve (see publish for the fields). */
    getPlan: () => plan,
    /**
     * prices (core/sim/prices.js) under the current best policy, from the snapshot the search runs on, or null before
     * the first solve. Memoised per plan and keys.
     */
    getPrices(keys) {
      if (!cur || !plan) return null;
      const key = JSON.stringify([cur.search, plan.policy, keys]);
      if (cur.remote) {
        // asked of the search worker; null until it answers, then onChange fires
        if (priceMemo.key !== key && priceMemo.asked !== key) {
          priceMemo.asked = key;
          engine.prices(plan.policy, keys).then(val => {
            if (priceMemo.asked !== key) return;
            priceMemo = { key, val };
            for (const fn of listeners) { try { fn(plan); } catch (e) { /* a listener's problem */ } }
          }).catch(e => console.warn('Whole-game prices failed:', e));
        }
        return priceMemo.key === key ? priceMemo.val : null;
      }
      if (priceMemo.key !== key) priceMemo = { key, val: prices(cur.m, cur.p, plan.policy, cur.ctx, keys, cur.st.best && cur.st.best.result ? { base: cur.st.best.result } : undefined) };
      return priceMemo.val;
    },
    onChange(fn) { listeners.push(fn); return () => { const i = listeners.indexOf(fn); if (i >= 0) listeners.splice(i, 1); }; },
    /**
     * The plan's prices at the last state they were worked out for (header "Live prices"), or null before the first:
     * { at, prices, finishHours, t, source: 'plan', ms, snap }.
     */
    getNowPrices: () => (nowSnap ? { at: nowSnap.at, prices: nowSnap.snap.prices, finishHours: nowSnap.snap.finish, t: nowSnap.snap.t, before: nowSnap.snap.before || [], oneSided: nowSnap.snap.oneSided || [], source: 'plan', ms: nowSnap.ms, snap: nowSnap.snap } : null),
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
        worth: (option, o) => optionWorth(m, p, ctx, option, snap, { ...(stock ? { stock } : {}), ...(o || {}) }),
        reroll: args => rerollGain(m, p, ctx, snap, args),
      };
    },
    /** Restart the search now (no debounce); resolves once its first plan is published (or it can't start yet). */
    solveNow: () => { if (!search) return Promise.resolve(null); armed = true; return start(); },
    /** Stop the running search (manual mode: until the next solveNow); the last plan stays. */
    cancel() {
      gen++;
      if (engine) engine.cancel();
      if (manual) armed = false;
      if (debounce) { clearTimeout(debounce); debounce = null; }
      if (cur && !cur.st.done) { cur.st.done = true; cur.stopped = true; }
      for (const fn of listeners) { try { fn(plan); } catch (e) { /* a listener's problem */ } }
    },
    manual,
    /** true when this app never runs the whole-game search (search: false). */
    noSearch: !search,
    /** Restart when the measured context changed since the last start (or nothing is planned yet). */
    poll,
    /** Resolves when no search is running or pending. */
    idle: () => new Promise(res => { const chk = () => (busy() ? setTimeout(chk, 5) : res()); chk(); }),
    status: () => (!search || (manual && !cur && !armed) ? 'idle' : waiting ? waiting : cur && !cur.st.done ? 'searching' : cur && cur.stopped ? 'stopped' : cur && cur.error ? 'Search stopped: ' + (cur.error.message || cur.error) : 'done'),
    stop() {
      gen++;
      if (debounce) { clearTimeout(debounce); debounce = null; }
      if (pollTimer) clearInterval(pollTimer);
      if (nowTimer) { clearTimeout(nowTimer); nowTimer = null; }
      if (typeof off === 'function') off();
      if (cur) cur.st.done = true;
      if (engine) engine.stop();
    },
  };
}

// --- plain words for the panel -------------------------------------------------------------------------------------

/**
 * The blocking list grouped by reason: entries 'log <key>: <reason>' with the same reason (any '(…)' detail aside)
 * become one line, '<n> log entries: <reason>'; anything else stays as it is. -> [{ text, items }]
 */
export function groupBlocking(list) {
  const out = [], groups = new Map();
  for (const b of list || []) {
    const s = String(b);
    const mm = /^log (.+?): (.*)$/.exec(s);
    if (!mm) { out.push({ text: s, items: [s] }); continue; }
    const reason = mm[2].replace(/\s*\(.*\)\s*$/, '');
    let g = groups.get(reason);
    if (!g) { g = { reason, text: s, items: [] }; groups.set(reason, g); out.push(g); }
    g.items.push(s);
  }
  for (const g of groups.values()) {
    if (g.items.length > 1) g.text = g.items.length + ' log entries: ' + g.reason.replace(/\bdrops it$/, 'drops them');
    delete g.reason;
  }
  return out;
}

const cap1 = s => String(s).charAt(0).toUpperCase() + String(s).slice(1);
const num = v => Math.round(v).toLocaleString('en-US');

/** A track id (core/sim/rates.js) in plain words; m (optional) names monsters and dungeons. */
export function trackName(id, m) {
  const parts = String(id).split(':');
  if (parts[0] === 'skill') return cap1(parts[1]) + (parts[2] ? ' at tier ' + parts[2].replace(/^t/, '') : '') + (parts[3] === 'scrap' ? ' on Scrap' : '');
  if (parts[0] === 'chain') return cap1(parts[1]) + (PROCESS_PAIRS[parts[1]] ? ' with ' + cap1(PROCESS_PAIRS[parts[1]]) + ' feeding it' : '');
  if (parts[0] === 'combat') return cap1(parts[1]) + (parts[2] ? ', ' + parts[2] + ' XP' : '');
  if (parts[0] === 'fight') {
    const e = m && (m.encounters || []).find(x => x.taskId === parts[1]);
    return 'Fight ' + (e && e.name ? e.name : parts[1]);
  }
  if (parts[0] === 'delve') {
    const r = m && m.raids && (m.raids.list || []).find(x => x.id === parts[1]);
    return (r && r.name ? r.name : parts[1]) + ' raids';
  }
  if (parts[0] === 'trip') return 'Treasure Scroll trips, tier ' + String(parts[1] || '').replace(/^t/, '') + (parts[2] === 'potion' ? ' on a movement potion' : '');
  if (id === 'fortify') return 'Fortress runs';
  if (parts[0] === 'fortify') return 'Fortress runs with ' + cap1(String(parts[2] || '').replace(/_/g, ' ')) + (parts[1] === 'brew' ? 's brewed as you go' : 's');
  return cap1(String(id).replace(/_/g, ' '));
}

/** A material pool (sim/rates.js: 'raw:<gather skill>:t<k>', 'made:<process skill>:t<k>') in plain words. */
function poolName(pool) {
  const [kind, s, t] = String(pool).split(':');
  const tier = t ? ' tier ' + t.replace(/^t/, '') : '';
  if (kind === 'potion' || kind === 'item') return cap1(s.replace(/_/g, ' ')) + 's';
  return kind === 'raw' ? cap1(s) + tier + ' raws' : kind === 'made' ? cap1(s) + tier + ' products' : String(pool);
}

/** An own key (sim/state.js: 'pet:<s>', 'shiny:<s>', 'log:<source>:<item>', '<bucket>:<item>') in plain words. */
function keyName(key, m) {
  const k = String(key);
  const i = k.indexOf(':'), kind = k.slice(0, i), rest = k.slice(i + 1);
  if (kind === 'pet') return rest === 'allSkills' ? 'the all-skills pet' : 'the ' + cap1(rest) + ' pet';
  if (kind === 'shiny') return rest === 'allSkills' ? 'the shiny all-skills pet' : 'the shiny ' + cap1(rest) + ' pet';
  const id = k.slice(k.lastIndexOf(':') + 1);
  const it = m && m.items && m.items[id];
  return it && it.name ? it.name : k;
}
function capeName(key) {
  const [s, c] = String(key).split(':');
  if (!c) return s === 'maxCape' ? 'Max cape' : s === 'trimmedMaxCape' ? 'Trimmed max cape' : s;
  return cap1(s) + (c === 'skillCape' ? ' skill cape' : c === 'trimmedCape' ? ' trimmed cape' : ' ' + c);
}

const questName = (id, m) => { const q = m && m.quests && m.quests.find(x => x.id === id); return (q && q.name) || id; };
/** One timeline entry ({ t, kind, detail }) in plain words; m (optional) names items, monsters and dungeons. */
export function describeStep(e, m) {
  const d = e.detail || {};
  switch (e.kind) {
    case 'level': return cap1(d.skill) + ' reaches level ' + d.level;
    case 'goal': return cap1(d.skill) + ' goal reached';
    case 'cap': return cap1(d.skill) + ' hits the 500M XP cap';
    case 'own': return 'New log entry: ' + keyName(d.key, m);
    case 'cape': return 'New cape: ' + capeName(d.key);
    case 'levers': return 'Levers: ' + Object.entries(d.levers || {}).map(([k, v]) => k + ' ' + v).join(', ');
    case 'daily': return 'Daily reset' + (d.luckyStamp ? ': lucky stamp, +' + num(d.luckyStamp.luckXp) + ' Luck XP' : '');
    case 'thanks': return 'Claim the Thank You reward' + (d.claims > 1 ? ' ×' + d.claims : '') + ' (+' + num(d.almsXp || 0) + ' Alms XP, +' + num(d.gold || 0) + ' gold)';
    case 'donate': return 'Donate ' + num(d.gold || 0) + ' gold to Alms (+' + num(d.xp || 0) + ' Alms XP)';
    case 'finish': return d.partial ? 'Everything priced is done' : 'Finished';
    case 'stock': return 'Out of ' + poolName(d.pool);
    case 'questStart': return 'Start quest ' + questName(d.id, m) + ' (' + num(d.hours * 60) + ' min)';
    case 'questDone': return 'Quest done: ' + questName(d.id, m);
    case 'quest': return 'New log entry: quest ' + questName(String(d.key || '').replace(/^quest:/, ''), m);
    case 'detour': {
      const on = d.track ? ' (' + trackName(d.track, m) + ')' : '';
      if (d.kind === 'train') {
        if (d.skipped) return 'Skip: train ' + cap1(d.target) + ' to level ' + d.level;
        if (d.end) return 'Stop training ' + cap1(d.target);
        return 'Train ' + cap1(d.target) + ' to level ' + d.level + on;
      }
      if (d.kind === 'farm') {
        const what = keyName(d.target, m);
        if (d.skipped) return 'Skip: farm ' + what;
        if (d.end) return 'Stop farming ' + what;
        if (d.wait) return 'Wait for Thank You claims to give ' + what + on;
        return 'Farm ' + what + on;
      }
      if (d.kind === 'quest') return (d.skipped ? 'Skip: quest ' : 'Quest ') + questName(d.target, m);
      return 'Detour ' + (d.id || '');
    }
    default: return cap1(e.kind);
  }
}
