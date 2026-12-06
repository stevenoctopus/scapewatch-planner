// The panel on the page: a shadow-DOM box that shows the HTML the worker builds and passes clicks/changes back.
import { CSS } from './styles.js';

const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

export function createShell({ doc, win, version, cfg, onUi, onShell }) {
  let root = null, body = null, pending = null;
  function mount() {
    if (root) return;
    const host = doc.createElement('div');
    host.id = 'sw-planner';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="p"><div class="h"><b>Scapewatch Planner <small>v${esc(version)}</small></b><button class="col" title="Collapse">${cfg.collapsed ? '▸' : '▾'}</button></div><div class="b"></div></div>`;
    doc.documentElement.appendChild(host);
    const p = root.querySelector('.p');
    body = root.querySelector('.b');
    p.style.left = (cfg.x || 16) + 'px'; p.style.top = (cfg.y || 120) + 'px';
    body.style.display = cfg.collapsed ? 'none' : '';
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
  function status(text, err) {
    if (!root) return;
    for (const el of root.querySelectorAll('.st')) { el.textContent = text; el.classList.toggle('err', !!err); }
  }
  function data(h) { const el = root && root.querySelector('.data'); if (el) el.outerHTML = h; }
  function download(name, text) {
    const a = doc.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    doc.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return { mount, html, status, data, download };
}
