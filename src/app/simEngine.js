// The solve's own worker, as seen from the planner worker: app/simApp.js asks it (engine option) for the solve of
// today's state and what hangs on it. One solve can block a thread for seconds, so it must not share the planner's
// worker (v0.45.2 froze the panel and overnight mode). The other side is worker/simWorker.js.
//
// createSimEngine(worker, origin) -> { now(job), boosts(job), talents(job), stop() }
//   now({ p, ctx, modelState }, onProgress?) -> Promise of the plan's prices at that state (sim/optionValue.js
//     nowPrices); onProgress({ phase, solves }) is called while the worker solves (its 'progress' messages).
//   boosts({ p, ctx, modelState, snap }) -> Promise of the missing unlock drops' worth there (sim/boosts.js).
//   talents({ p, ctx, modelState, creditHours, respec }) -> Promise of the talent plan there (sim/talentPlan.js).

export function createSimEngine(worker, origin) {
  let nid = 0, bid = 0, tid = 0;
  const nows = new Map(), boosts = new Map(), talents = new Map();
  worker.onmessage = e => {
    const d = e.data || {};
    if (d.t === 'progress') {
      const w = nows.get(d.nid);
      if (w && w.onProgress) { try { w.onProgress({ phase: d.phase, solves: d.solves || 0 }); } catch (er) { /* the listener's problem */ } }
      return;
    }
    if (d.t === 'now') {
      const w = nows.get(d.nid);
      if (!w) return;
      nows.delete(d.nid);
      if (d.error) w.reject(new Error(d.error)); else w.resolve(d.val);
      return;
    }
    if (d.t === 'boosts') {
      const w = boosts.get(d.bid);
      if (!w) return;
      boosts.delete(d.bid);
      if (d.error) w.reject(new Error(d.error)); else w.resolve(d.val);
      return;
    }
    if (d.t === 'talents') {
      const w = talents.get(d.tid);
      if (!w) return;
      talents.delete(d.tid);
      if (d.error) w.reject(new Error(d.error)); else w.resolve(d.val);
    }
  };
  worker.onerror = e => {
    const msg = (e && e.message) || 'the solve worker failed';
    for (const w of [...nows.values(), ...boosts.values(), ...talents.values()]) w.reject(new Error(msg));
    nows.clear(); boosts.clear(); talents.clear();
  };
  worker.postMessage({ t: 'init', origin });
  return {
    now(job, onProgress = null) {
      const my = ++nid;
      return new Promise((resolve, reject) => {
        nows.set(my, { resolve, reject, onProgress });
        try { worker.postMessage({ t: 'now', nid: my, ...job }); }
        catch (e) { nows.delete(my); reject(new Error('could not send the account to the solve worker (' + (e.message || e) + ')')); }
      });
    },
    /** boosts({ p, ctx, modelState, snap: { mobs } }) -> Promise of { base, list, later } (sim/boosts.js boostWorths; later: sim/stages.js stageLater). A newer call ends an older one. */
    boosts(job) {
      const my = ++bid;
      for (const [k, w] of boosts) { boosts.delete(k); w.reject(new Error('superseded')); }
      return new Promise((resolve, reject) => {
        boosts.set(my, { resolve, reject });
        try { worker.postMessage({ t: 'boosts', bid: my, ...job }); }
        catch (e) { boosts.delete(my); reject(new Error('could not send the account to the solve worker (' + (e.message || e) + ')')); }
      });
    },
    /** talents({ p, ctx, modelState, creditHours, respec }) -> Promise of sim/talentPlan.js talentPlan's answer. A newer call ends an older one. */
    talents(job) {
      const my = ++tid;
      for (const [k, w] of talents) { talents.delete(k); w.reject(new Error('superseded')); }
      return new Promise((resolve, reject) => {
        talents.set(my, { resolve, reject });
        try { worker.postMessage({ t: 'talents', tid: my, ...job }); }
        catch (e) { talents.delete(my); reject(new Error('could not send the account to the solve worker (' + (e.message || e) + ')')); }
      });
    },
    stop() { worker.terminate(); },
  };
}
