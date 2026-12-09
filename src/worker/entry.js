// Worker entry: builds the small "window" the planner expects (socket, storage, fetch, timers) out of messages from
// the page, then starts the planner.
import { startWorker } from './main.js';

let ws = null, app = null;
const post = (t, x) => self.postMessage(Object.assign({ t }, x || {}));

// The game's socket, as seen from here: messages arrive from the page; send() asks the page to send.
class WorkerSocket {
  constructor() { this.readyState = 1; this._ls = []; ws = this; }
  addEventListener(type, fn) { if (type === 'message') this._ls.push(fn); }
  removeEventListener() {}
  send(data) { post('send', { data }); }
}
WorkerSocket.OPEN = 1;

// localStorage stand-in: a copy of the page's planner keys; writes go back to the page.
function makeStorage(initial) {
  const st = {};
  for (const [k, v] of Object.entries(initial || {})) st[k] = v;
  Object.defineProperties(st, {
    getItem: { value: k => (Object.prototype.hasOwnProperty.call(st, k) ? st[k] : null) },
    setItem: { value: (k, v) => { st[k] = String(v); post('store', { k, v: String(v) }); } },
    removeItem: { value: k => { delete st[k]; post('store', { k, v: null }); } },
  });
  return st;
}

self.onmessage = e => {
  const msg = e.data || {};
  if (msg.t === 'init') {
    const origin = msg.origin;
    const win = {
      WebSocket: WorkerSocket,
      location: { host: msg.host, origin },
      fetch: (u, o) => fetch(new URL(u, origin).href, o),
      localStorage: makeStorage(msg.storage),
      indexedDB: self.indexedDB,
      setTimeout: (f, t) => setTimeout(f, t), setInterval: (f, t) => setInterval(f, t),
      clearTimeout: id => clearTimeout(id), clearInterval: id => clearInterval(id),
    };
    const ui = {
      html: (html, wide) => post('html', { html, wide }),
      status: (text, err) => post('status', { text, err }),
      solve: pr => post('solve', { pr }),
      data: html => post('data', { html }),
      download: (name, text) => post('download', { name, text }),
      closeRaidMenu: () => post('closeRaidMenu'),
    };
    app = startWorker(win, ui);
    // the planner's connection hooked win.WebSocket; open "the game's socket" through it so it listens and sends here
    new win.WebSocket('wss://' + msg.host + '/');
    app.panel.mount();
    post('ready');
    return;
  }
  if (msg.t === 'ws') { if (ws) for (const fn of ws._ls) { try { fn({ data: msg.data }); } catch (er) { /* keep going */ } } return; }
  if (!app) return;
  if (msg.t === 'ui') app.panel.handleUi(msg.ev);
  else if (msg.t === 'shell') app.panel.setShell(msg.patch);
  else if (msg.t === 'eval') {
    let out;
    try { out = Promise.resolve(new Function('p', 'return (' + msg.code + ')')(app.debug)); } catch (er) { out = Promise.reject(er); }
    out.then(v => { let j; try { j = JSON.parse(JSON.stringify(v === undefined ? null : v)); } catch (er) { j = String(v); } post('evalResult', { id: msg.id, ok: true, value: j }); })
      .catch(er => post('evalResult', { id: msg.id, ok: false, value: String(er && er.message || er) }));
  }
};
