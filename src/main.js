// Page side of the planner (Tampermonkey, document-start). Everything heavy runs in a background worker so the game
// never waits on it; this part only:
//  - watches the game's socket and forwards each message to the worker (as the raw text, no parsing here),
//  - sends what the worker asks to send, on the game's own socket,
//  - shows the panel the worker builds and passes clicks back,
//  - keeps the worker's settings/knowledge in localStorage.
import { createShell } from './ui/shell.js';
import { closeRaidMenu } from './ui/gameUi.js';

/* global __VERSION__, __WORKER_CODE__ */
const VERSION = typeof __VERSION__ !== 'undefined' ? __VERSION__ : 'dev';

(function start(win, doc) {
  const NativeWS = win.WebSocket;
  let gameWs = null;
  const worker = new Worker(URL.createObjectURL(new Blob([__WORKER_CODE__], { type: 'text/javascript' })));

  class HookedWS extends NativeWS {
    constructor(url, protocols) {
      super(url, protocols);
      try {
        if (String(url).indexOf(win.location.host) !== -1) {
          gameWs = this;
          this.addEventListener('message', ev => { if (typeof ev.data === 'string') worker.postMessage({ t: 'ws', data: ev.data }); });
        }
      } catch (e) { /* never break the game */ }
    }
  }
  win.WebSocket = HookedWS;

  const storage = {};
  try { for (let i = 0; i < win.localStorage.length; i++) { const k = win.localStorage.key(i); if (k && /^(swPlanner|swRouteOpt)/.test(k)) storage[k] = win.localStorage.getItem(k); } } catch (e) { /* none */ }
  let cfg = {};
  try { cfg = JSON.parse(storage['swPlanner.v1'] || '{}') || {}; } catch (e) { cfg = {}; }

  const shell = createShell({
    doc, win, version: VERSION, cfg,
    onUi: ev => worker.postMessage({ t: 'ui', ev }),
    onShell: patch => worker.postMessage({ t: 'shell', patch }),
  });

  const evals = new Map();
  let evalId = 0;
  worker.onmessage = e => {
    const m = e.data || {};
    switch (m.t) {
      case 'send': if (gameWs && gameWs.readyState === NativeWS.OPEN) gameWs.send(m.data); break;
      case 'store': try { if (m.v == null) win.localStorage.removeItem(m.k); else win.localStorage.setItem(m.k, m.v); } catch (er) { /* full */ } break;
      case 'html': shell.html(m.html, m.wide); break;
      case 'status': shell.status(m.text, m.err); break;
      case 'solve': shell.solve(m.pr); break;
      case 'data': shell.data(m.html); break;
      case 'download': shell.download(m.name, m.text); break;
      case 'closeRaidMenu': try { closeRaidMenu(doc); } catch (er) { /* never break the game */ } break;
      case 'evalResult': { const r = evals.get(m.id); if (r) { evals.delete(m.id); (m.ok ? r.resolve : r.reject)(m.value); } break; }
      default: break;
    }
  };
  worker.onerror = e => console.warn('[Planner worker]', e.message || e);
  worker.postMessage({ t: 'init', host: win.location.host, origin: win.location.origin, storage, version: VERSION });

  // Console helper: __swPlanner.query('p.planner.valueContext(p.model())') runs code in the worker (p = planner parts).
  win.__swPlanner = {
    version: VERSION, worker,
    query: code => new Promise((resolve, reject) => { const id = ++evalId; evals.set(id, { resolve, reject }); worker.postMessage({ t: 'eval', id, code }); }),
  };

  if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', () => shell.mount()); else shell.mount();
})(window, document);
