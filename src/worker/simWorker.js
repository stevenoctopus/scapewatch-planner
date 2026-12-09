// The solve's own worker (started by the planner worker, app/simEngine.js is its other side). It loads its own copy
// of the game data and answers three requests on it: the solve of today's state ('now'), what the missing unlock
// drops are worth ('boosts') and the talent plan ('talents').
import { loadModel } from '../core/model.js';
import { nowPrices, nowBoosted, nowBoostedStages } from '../core/sim/optionValue.js';
import { talentPlan } from '../core/sim/talentPlan.js';
import { boostWorths } from '../core/sim/boosts.js';
import { laterBounds, stageLater, stageOf } from '../core/sim/stages.js';

let origin = null, modelP = null;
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

// The plan's prices at the account's state now (optionValue.nowPrices: a second or two on a real account).
async function now(d) {
  try {
    const m = await getModel();
    syncModel(m, d.ctx, d.modelState);
    // progress (a 'progress' message per part of the solve, then at most one every 200 ms): which part is being
    // solved and how many programmes of it are done. A message leaves a worker while it works, so the bar moves.
    let phase = 'start', solves = 0, last = 0;
    const onProgress = x => {
      if (x.phase) { phase = x.phase; solves = 0; }
      if (x.solves) solves++;
      const t = Date.now();
      if (x.phase || t - last >= 200) { last = t; post({ t: 'progress', nid: d.nid, phase, solves }); }
    };
    post({ t: 'now', nid: d.nid, val: nowPrices(m, d.p, { ...d.ctx, onProgress }, { planLevers: true, staged: true }) });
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
      // (the bounds themselves: the Automator's Barter panel step charges a buy's gold at its highest late price)
      val.bounds = bounds ? { gold: bounds.gold, luck: bounds.luck } : null;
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
  if (d.t === 'talents') { talents(d); }
};
