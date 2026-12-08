// The whole-game plan search's own worker (started by the planner worker, app/simEngine.js is its other side). It
// loads its own copy of the game data, then runs searchPlan one candidate at a time, yielding between candidates so
// a new search or a cancel is picked up; every new best plan, and the end, is sent back.
import { loadModel } from '../core/model.js';
import { searchPlan } from '../core/sim/optimize.js';
import { prices } from '../core/sim/prices.js';
import { nowPrices, nowBoosted, nowBoostedStages } from '../core/sim/optionValue.js';
import { talentPlan } from '../core/sim/talentPlan.js';
import { boostWorths } from '../core/sim/boosts.js';
import { laterBounds, stageLater, stageOf } from '../core/sim/stages.js';

let origin = null, modelP = null, gen = 0, run = null;
const post = x => self.postMessage(x);
const msgOf = e => String((e && e.message) || e);

function getModel() {
  if (!modelP) {
    const fetchJson = u => fetch(new URL(u, origin).href, { credentials: 'same-origin' }).then(r => {
      if (!r.ok) throw new Error('Could not load ' + u + ' (' + r.status + ')');
      return r.json();
    });
    modelP = loadModel(fetchJson).catch(e => { modelP = null; throw e; });
  }
  return modelP;
}

// what the planner worker has learned into its own model since loading (the simulator reads these)
function syncModel(m, ctx, ms) {
  if (ctx && ctx.ad) m.skilling.setActivitiesData(ctx.ad);
  if (ms && ms.killFactor && m.combat.setKillFactor) m.combat.setKillFactor(ms.killFactor);
}

async function start(d) {
  const my = ++gen;
  run = null;
  try {
    const m = await getModel();
    if (my !== gen) return;
    syncModel(m, d.ctx, d.modelState);
    const st = searchPlan.init(m, d.p, d.ctx, d.opts || {});
    run = { m, ctx: d.ctx, st };
    let sent = null;
    const send = error => {
      post({ t: 'update', id: d.id, best: st.best !== sent ? { policy: st.best.policy, result: st.best.result } : null, tried: st.tried, done: st.done, error });
      sent = st.best;
    };
    send();
    const loop = () => {
      if (my !== gen) return;
      try { searchPlan.step(st); }
      catch (e) { st.done = true; send(msgOf(e)); return; }
      if (st.best !== sent || st.done) send();
      if (!st.done) setTimeout(loop, 0);
    };
    if (!st.done) setTimeout(loop, 0);
  } catch (e) {
    if (my === gen) post({ t: 'update', id: d.id, fatal: msgOf(e), tried: 0, done: true });
  }
}

// The plan's prices at the account's state now (optionValue.nowPrices: the first split only, seconds on a real
// account). It runs between two candidates of the search, on the worker's one thread, so it waits for the
// candidate being simulated (seconds) before its own.
async function now(d) {
  try {
    const m = await getModel();
    syncModel(m, d.ctx, d.modelState);
    post({ t: 'now', nid: d.nid, val: nowPrices(m, d.p, d.ctx, { planLevers: true, staged: true }) });
  } catch (e) { post({ t: 'now', nid: d.nid, error: msgOf(e) }); }
}

// The boosts' worth at the account's state (sim/boosts.js): one more solve per unlock drop still missing, a second
// or so each. It gives the thread back between two solves, so a 'now' request is answered in between; a newer
// 'boosts' request ends this one. The model is synced again before every solve (a 'now' in between may have synced
// it to a newer state).
let boostGen = 0;
async function boosts(d) {
  const my = ++boostGen;
  try {
    const m = await getModel();
    const pause = () => new Promise((res, rej) => setTimeout(() => (my === boostGen ? res() : rej(new Error('superseded'))), 0));
    // (a chain of stages per solve, stages.js: the thread is given back between two stages too)
    const sync = () => syncModel(m, d.ctx, d.modelState);
    const finish = q => { sync(); return nowBoostedStages(m, q, d.ctx, async () => { await pause(); sync(); }); };
    const val = await boostWorths(m, d.p, d.snap, finish, { pause });
    // what leaving Luck XP and gold out of today's values can cost (stages.js stageLater): two solves, then three
    // (not with goals of the user's own: the solve is then not a stage)
    val.later = null;
    if (!d.ctx.goals) {
      await pause(); sync();
      // (a failure of the check leaves the boosts' answer as it is: the Plan tab then says the cost is not priced)
      let bounds = null;
      try { bounds = laterBounds(m, d.p, d.ctx); } catch (e) { bounds = null; }
      await pause(); sync();
      try { val.later = bounds ? stageLater(m, d.p, d.ctx, bounds) : null; } catch (e) { val.later = null; }
    }
    if (my === boostGen) post({ t: 'boosts', bid: d.bid, val });
  } catch (e) { post({ t: 'boosts', bid: d.bid, error: msgOf(e) }); }
}

// Talents by the solve (sim/talentPlan.js): where the free points go and whether a re-spec pays, one solve of today's
// state per effect of a tree with something to decide, then two per tree compared. The thread is given back between
// two solves, as for the boosts; a newer 'talents' request ends this one.
let talentGen = 0;
async function talents(d) {
  const my = ++talentGen;
  try {
    const m = await getModel();
    const pause = () => new Promise((res, rej) => setTimeout(() => (my === talentGen ? res() : rej(new Error('superseded'))), 0));
    const staged = !d.ctx.goals;
    const solve = q => { syncModel(m, d.ctx, d.modelState); const s = nowBoosted(m, q, d.ctx, { staged: staged && !!stageOf(m, q) }); return s ? { finish: s.finish, sampling: s.sampling || 0 } : null; };
    const val = await talentPlan(m, d.p, solve, { creditHours: d.creditHours || 0, respec: d.respec || {}, pause });
    if (my === talentGen) post({ t: 'talents', tid: d.tid, val });
  } catch (e) { post({ t: 'talents', tid: d.tid, error: msgOf(e) }); }
}

self.onmessage = e => {
  const d = e.data || {};
  if (d.t === 'init') { origin = d.origin; return; }
  if (d.t === 'now') { now(d); return; }
  if (d.t === 'boosts') { boosts(d); return; }
  if (d.t === 'talents') { talents(d); return; }
  if (d.t === 'cancel') { gen++; return; }
  if (d.t === 'start') { start(d); return; }
  if (d.t === 'prices') {
    try {
      if (!run) throw new Error('no search yet');
      const best = run.st.best;
      const same = best && JSON.stringify(best.policy) === JSON.stringify(d.policy);
      const val = prices(run.m, run.st.p, d.policy, run.ctx, d.keys, same && best.result ? { base: best.result } : undefined);
      post({ t: 'prices', pid: d.pid, val });
    } catch (er) { post({ t: 'prices', pid: d.pid, error: msgOf(er) }); }
  }
};
