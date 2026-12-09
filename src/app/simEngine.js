// The solve's own worker, as seen from the planner worker: app/simApp.js asks it (engine option) for the solve of
// today's state and what hangs on it. One solve can block a thread for seconds, so it must not share the planner's
// worker (v0.45.2 froze the panel and overnight mode). The other side is worker/simWorker.js.
//
// createSimEngine(worker, origin, { boundsWorker, boundsBudgetMs }) -> { now(job), boosts(job), talents(job), bounds(job), stop() }
//   now({ p, ctx, modelState }, onProgress?) -> Promise of the plan's prices at that state (sim/optionValue.js
//     nowPrices); onProgress({ phase, solves }) is called while the worker solves (its 'progress' messages).
//   boosts({ p, ctx, modelState, snap }) -> Promise of the missing unlock drops' worth there (sim/boosts.js).
//   talents({ p, ctx, modelState, creditHours, respec }) -> Promise of the talent plan there (sim/talentPlan.js).
//   bounds({ p, ctx, modelState }) -> Promise of { bounds, later } (sim/stages.js laterBounds, stageLater): the most a
//     gold and a Luck XP can be worth late in the game, and what leaving them out of today's values can cost. They
//     run on a worker of their own (boundsWorker: () => a new worker of the same code), never on the solve's: seen
//     live on 8 Dec 2026 (v0.51.37), they are one calculation that cannot be interrupted (single programmes of it
//     took about 90 s, the whole did not finish in 9.6 minutes on that account), and on the solve's worker a solve
//     requested meanwhile was not started for over 9 minutes. One calculation at a time: a request while one runs
//     joins it (its answer is for a slightly older account, which under the stages' own assumption, rates never
//     fall as the account grows, is still an upper bound, only a looser one). A calculation past boundsBudgetMs is
//     ended with its worker and the request rejected. The default budget, 120 s, is a guess: no account has been
//     measured on which the calculation is slow and still finishes.

export function createSimEngine(worker, origin, { boundsWorker = null, boundsBudgetMs = 120000, setTimer = (f, ms) => setTimeout(f, ms), clearTimer = h => clearTimeout(h) } = {}) {
  let nid = 0, bid = 0, tid = 0, gid = 0;
  const nows = new Map(), boosts = new Map(), talents = new Map();
  // the bounds' own worker (made at the first request, kept while it answers in time) and the one request running on it
  let bw = null, running = null;
  const endBounds = () => { if (bw) { try { bw.terminate(); } catch (e) { /* already gone */ } bw = null; } };
  const settle = (my, fn) => { if (!running || running.gid !== my) return; const r = running; running = null; clearTimer(r.timer); fn(r); };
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
    bounds(job) {
      if (running) return running.promise;
      if (!boundsWorker) return Promise.reject(new Error('no worker for the late-game bounds'));
      const my = ++gid;
      let resolve, reject;
      const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
      running = { gid: my, promise, resolve, reject, timer: null };
      try {
        if (!bw) {
          bw = boundsWorker();
          bw.onmessage = e => { const d = e.data || {}; if (d.t === 'bounds') settle(d.gid, r => (d.error ? r.reject(new Error(d.error)) : r.resolve(d.val))); };
          bw.onerror = e => { const g = running && running.gid; endBounds(); settle(g, r => r.reject(new Error((e && e.message) || 'the late-game bounds\' worker failed'))); };
          bw.postMessage({ t: 'init', origin });
        }
        bw.postMessage({ t: 'bounds', gid: my, ...job });
      } catch (e) {
        endBounds();
        settle(my, r => r.reject(new Error('could not start the late-game bounds (' + (e.message || e) + ')')));
        return promise;
      }
      // over its budget: the calculation cannot be interrupted, so its worker is ended with it
      running.timer = setTimer(() => { endBounds(); settle(my, r => r.reject(new Error('the late-game bounds were not worked out within ' + Math.round(boundsBudgetMs / 1000) + ' s and were stopped'))); }, boundsBudgetMs);
      return promise;
    },
    // (a bounds request still running is answered, rejected, and its budget's timer cleared: nothing of it outlives the engine)
    stop() { worker.terminate(); const g = running && running.gid; endBounds(); settle(g, r => r.reject(new Error('the late-game bounds were stopped with the solve\'s engine'))); },
  };
}
