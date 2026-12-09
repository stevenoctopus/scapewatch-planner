// The panel on the page: a shadow-DOM box that shows the HTML the worker builds and passes clicks/changes back.
import { CSS } from './styles.js';

const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

// The solve's line in the bar under the title (the owner, 8 Dec 2026: "would be good to see it in the progress bar at
// top, since queue relies on it too"). pr is app/simApp.js's progress ({ state: 'solving', phase, solves, again } |
// { state: 'done', ms, at } | { state: 'failed', error, at }), elapsedMs the time the running solve has taken so far.
// -> { text, busy, err } or null when there is nothing to say. A solve has no known length (its programmes are found
// as it goes), so the line names the part being solved, counts its programmes done and shows the time.
const PHASES = { start: 'waiting for the solver', stage: 'today\'s stage', plan: 'the whole plan', next: 'the stage after' };
const secs = ms => (ms < 9950 ? (ms / 1000).toFixed(1) : String(Math.round(ms / 1000))) + ' s';
export function solveLine(pr, elapsedMs = 0) {
  if (!pr) return null;
  if (pr.state === 'solving') {
    const part = PHASES[pr.phase] || 'starting';
    return { busy: true, err: false, text: 'Solving the plan' + (pr.again ? ' again with its own Barter prices' : '') + ': ' + part + (pr.solves > 0 ? ', step ' + pr.solves : '') + ' · ' + secs(Math.max(0, elapsedMs)) };
  }
  if (pr.state === 'done') return { busy: false, err: false, text: 'Plan solved in ' + secs(pr.ms || 0) + (pr.at ? ' at ' + pr.at : '') + '.' };
  if (pr.state === 'failed') return { busy: false, err: true, text: 'Plan not solved' + (pr.at ? ' at ' + pr.at : '') + ': ' + (pr.error || 'no reason given') + '.' };
  return null;
}

export function createShell({ doc, win, version, cfg, onUi, onShell }) {
  let root = null, body = null, pending = null;
  function mount() {
    if (root) return;
    const host = doc.createElement('div');
    host.id = 'sw-planner';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="p"><div class="h"><b>Scapewatch Planner <small>v${esc(version)}</small></b><button class="col" title="Collapse">${cfg.collapsed ? '▸' : '▾'}</button></div><div class="hsv" style="display:none"></div><div class="hst" style="display:none"></div><div class="b"></div></div>`;
    doc.documentElement.appendChild(host);
    const p = root.querySelector('.p');
    body = root.querySelector('.b');
    p.style.left = (cfg.x || 16) + 'px'; p.style.top = (cfg.y || 120) + 'px';
    body.style.display = cfg.collapsed ? 'none' : '';
    drawSolve();
    if (pending) { body.innerHTML = pending.html; p.classList.toggle('wide', !!pending.wide); pending = null; }
    root.querySelector('.col').addEventListener('click', e => {
      e.stopPropagation(); cfg.collapsed = !cfg.collapsed;
      body.style.display = cfg.collapsed ? 'none' : '';
      e.currentTarget.textContent = cfg.collapsed ? '▸' : '▾';
      onShell({ collapsed: cfg.collapsed });
    });
    const h = root.querySelector('.h');
    h.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const sx = e.clientX - p.offsetLeft, sy = e.clientY - p.offsetTop;
      const mv = ev => { cfg.x = Math.max(0, ev.clientX - sx); cfg.y = Math.max(0, ev.clientY - sy); p.style.left = cfg.x + 'px'; p.style.top = cfg.y + 'px'; };
      const up = () => { win.removeEventListener('pointermove', mv); win.removeEventListener('pointerup', up); onShell({ x: cfg.x, y: cfg.y }); };
      win.addEventListener('pointermove', mv); win.addEventListener('pointerup', up);
    });
    for (const ev of ['keydown', 'keyup', 'wheel', 'pointerdown', 'mousedown', 'click']) p.addEventListener(ev, e => e.stopPropagation());
    const pack = (el, type) => ({ type, cls: [...el.classList], data: { ...el.dataset }, value: el.value, checked: el.checked, inputType: el.type });
    body.addEventListener('click', e => {
      const el = e.target.closest('[data-tab],.chip[data-key],[data-pin],button');
      if (!el || el.disabled || !body.contains(el)) return;
      onUi(pack(el, 'click'));
      // instant feedback on action buttons until the worker redraws the panel
      if (el.tagName === 'BUTTON' && /(^|\s)(go|sm)(\s|$)|apply/.test(el.className) && !el.classList.contains('tab')) { el.disabled = true; el.textContent = '⏳ ' + el.textContent; status('Working…'); }
    });
    body.addEventListener('change', e => {
      const el = e.target;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT')) onUi(pack(el, 'change'));
    });
  }
  function html(h, wide) {
    if (!root) { pending = { html: h, wide }; return; }
    const a = root.activeElement;
    if (a && a.type === 'number') { pending = { html: h, wide }; setTimeout(() => { if (pending && !(root.activeElement && root.activeElement.type === 'number')) { const x = pending; pending = null; html(x.html, x.wide); } }, 2000); return; }
    body.innerHTML = h;
    root.querySelector('.p').classList.toggle('wide', !!wide);
  }
  // The latest status also shows in a bar under the title, so you see what's being applied without scrolling;
  // a spinner while it's still working ("…"), and it fades a few seconds after the last message.
  let hideTimer = null;
  function status(text, err) {
    if (!root) return;
    for (const el of root.querySelectorAll('.st')) { el.textContent = text; el.classList.toggle('err', !!err); }
    const bar = root.querySelector('.hst');
    if (!bar) return;
    const busy = /…$/.test(text || '');
    bar.textContent = '';
    if (busy) { const sp = doc.createElement('span'); sp.className = 'spin'; bar.appendChild(sp); }
    bar.appendChild(doc.createTextNode(text || ''));
    bar.classList.toggle('err', !!err);
    bar.style.display = text ? '' : 'none';
    clearTimeout(hideTimer);
    if (!busy) hideTimer = setTimeout(() => { bar.style.display = 'none'; }, 8000);
  }
  // The solve's own line, above the status bar: it stays (a solved plan is what everything goes by), with a spinner
  // and a running clock while a solve is under way. The clock runs here, from when the solve was first seen.
  let solveTimer = null, solveBase = 0, solvePr = null;
  function drawSolve() {
    const bar = root && root.querySelector('.hsv');
    if (!bar) return;
    const ln = solveLine(solvePr, solvePr && solvePr.state === 'solving' ? Date.now() - solveBase : 0);
    bar.textContent = '';
    if (!ln) { bar.style.display = 'none'; return; }
    if (ln.busy) { const sp = doc.createElement('span'); sp.className = 'spin'; bar.appendChild(sp); }
    bar.appendChild(doc.createTextNode(ln.text));
    bar.classList.toggle('err', !!ln.err);
    bar.classList.toggle('run', !!ln.busy);
    bar.style.display = '';
  }
  function solve(pr) {
    const was = solvePr && solvePr.state === 'solving', is = pr && pr.state === 'solving';
    if (is && !was) solveBase = Date.now() - (pr.elapsedMs || 0);
    solvePr = pr;
    if (is && !solveTimer) solveTimer = setInterval(drawSolve, 250);
    if (!is && solveTimer) { clearInterval(solveTimer); solveTimer = null; }
    drawSolve();
  }
  function data(h) { const el = root && root.querySelector('.data'); if (el) el.outerHTML = h; }
  function download(name, text) {
    const a = doc.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    doc.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return { mount, html, status, solve, data, download };
}
