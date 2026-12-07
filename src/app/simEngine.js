// The whole-game plan search's own worker, as seen from the planner worker: app/simApp.js hands it a search (engine
// option) and gets back its progress. One simulation can block a thread for seconds, so the search must not share
// the planner's worker (v0.45.2 froze the panel and overnight mode). The other side is worker/simWorker.js.
//
// createSimEngine(worker, origin) -> { start(job, onUpdate), cancel(), prices(policy, keys), now(job), stop() }
//   now({ p, ctx, policy, modelState }) -> Promise of the plan's prices at that state (sim/optionValue.js nowPrices).
//   job = { p, ctx, opts, modelState }; onUpdate({ best?, tried, done, error?, fatal? }) for the latest start only.

export function createSimEngine(worker, origin) {
  let id = 0, onUpd = null, pid = 0, nid = 0;
  const waits = new Map(), nows = new Map();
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
    for (const w of [...waits.values(), ...nows.values()]) w.reject(new Error(msg));
    waits.clear(); nows.clear();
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
    stop() { id++; onUpd = null; worker.terminate(); },
  };
}
