// The whole-game plan search's own worker, as seen from the planner worker: app/simApp.js hands it a search (engine
// option) and gets back its progress. One simulation can block a thread for seconds, so the search must not share
// the planner's worker (v0.45.2 froze the panel and overnight mode). The other side is worker/simWorker.js.
//
// createSimEngine(worker, origin) -> { start(job, onUpdate), cancel(), prices(policy, keys), now(job), stop() }
//   now({ p, ctx, modelState }) -> Promise of the plan's prices at that state (sim/optionValue.js nowPrices).
//   boosts({ p, ctx, modelState, snap }) -> Promise of the missing unlock drops' worth there (sim/boosts.js).
//   talents({ p, ctx, modelState, creditHours, respec }) -> Promise of the talent plan there (sim/talentPlan.js).
//   job = { p, ctx, opts, modelState }; onUpdate({ best?, tried, done, error?, fatal? }) for the latest start only.

export function createSimEngine(worker, origin) {
  let id = 0, onUpd = null, pid = 0, nid = 0, bid = 0, tid = 0;
  const waits = new Map(), nows = new Map(), boosts = new Map(), talents = new Map();
  worker.onmessage = e => {
    const d = e.data || {};
    if (d.t === 'update') { if (d.id === id && onUpd) onUpd(d); return; }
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
      return;
    }
    if (d.t === 'prices') {
      const w = waits.get(d.pid);
      if (!w) return;
      waits.delete(d.pid);
      if (d.error) w.reject(new Error(d.error)); else w.resolve(d.val);
    }
  };
  worker.onerror = e => {
    const msg = (e && e.message) || 'the search worker failed';
    if (onUpd) onUpd({ id, fatal: msg, tried: 0, done: true });
    for (const w of [...waits.values(), ...nows.values(), ...boosts.values(), ...talents.values()]) w.reject(new Error(msg));
    waits.clear(); nows.clear(); boosts.clear(); talents.clear();
  };
  worker.postMessage({ t: 'init', origin });
  return {
    start(job, onUpdate) {
      id++; onUpd = onUpdate;
      try { worker.postMessage({ t: 'start', id, ...job }); }
      catch (e) { onUpdate({ id, fatal: 'could not send the account to the search worker (' + (e.message || e) + ')', tried: 0, done: true }); }
    },
    cancel() { id++; onUpd = null; worker.postMessage({ t: 'cancel' }); },
    prices(policy, keys) {
      const my = ++pid;
      return new Promise((resolve, reject) => { waits.set(my, { resolve, reject }); worker.postMessage({ t: 'prices', pid: my, policy, keys }); });
    },
    now(job) {
      const my = ++nid;
      return new Promise((resolve, reject) => {
        nows.set(my, { resolve, reject });
        try { worker.postMessage({ t: 'now', nid: my, ...job }); }
        catch (e) { nows.delete(my); reject(new Error('could not send the account to the search worker (' + (e.message || e) + ')')); }
      });
    },
    /** boosts({ p, ctx, modelState, snap: { mobs } }) -> Promise of { base, list, later } (sim/boosts.js boostWorths; later: sim/stages.js stageLater). A newer call ends an older one. */
    boosts(job) {
      const my = ++bid;
      for (const [k, w] of boosts) { boosts.delete(k); w.reject(new Error('superseded')); }
      return new Promise((resolve, reject) => {
        boosts.set(my, { resolve, reject });
        try { worker.postMessage({ t: 'boosts', bid: my, ...job }); }
        catch (e) { boosts.delete(my); reject(new Error('could not send the account to the search worker (' + (e.message || e) + ')')); }
      });
    },
    /** talents({ p, ctx, modelState, creditHours, respec }) -> Promise of sim/talentPlan.js talentPlan's answer. A newer call ends an older one. */
    talents(job) {
      const my = ++tid;
      for (const [k, w] of talents) { talents.delete(k); w.reject(new Error('superseded')); }
      return new Promise((resolve, reject) => {
        talents.set(my, { resolve, reject });
        try { worker.postMessage({ t: 'talents', tid: my, ...job }); }
        catch (e) { talents.delete(my); reject(new Error('could not send the account to the search worker (' + (e.message || e) + ')')); }
      });
    },
    stop() { id++; onUpd = null; worker.terminate(); },
  };
}
