// The in-game panel (shadow DOM so the game's styles and ours never clash).

import { CSS } from './styles.js';

const fmt = v => Math.round(v).toLocaleString();
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

export function createPanel({ doc, win, conn, cfg, planner, getModel, peekModel, version, onExport, telemetry }) {
  const S = conn.state;
  let host = null, root = null, renderTimer = null;
  let lastPlan = null, statusMsg = '', statusErr = false;

  function status(msg, err) {
    statusMsg = msg; statusErr = !!err;
    const el = root && root.querySelector('.st');
    if (el) { el.textContent = msg; el.classList.toggle('err', statusErr); }
  }

  function scheduleRender() {
    if (renderTimer) return;
    renderTimer = setTimeout(() => { renderTimer = null; render(); }, 250);
  }

  function setPlan(plan) { lastPlan = plan; render(true); }

  function planHtml(plan) {
    if (!plan) return '';
    if (plan.error) return esc(plan.error);
    const gain = plan.currentCost - plan.cost;
    return 'Route now <b>' + fmt(plan.currentCost) + '</b> → best <b>' + fmt(plan.cost) + '</b>' +
      (gain > 0.5 ? ' (−' + fmt(gain) + ')' : gain < -0.5 ? ' (+' + fmt(-gain) + ' to respect your locks)' : '') +
      '<br><span class="help">Planned order: ' + plan.order.map(i => esc(plan.rows[i].opts[plan.pick[i]].name)).join(' → ') + '</span>';
  }

  function updateNoticeHtml() {
    if (!S.clientBuild) return '';
    if (!cfg.lastClientBuild) { cfg.lastClientBuild = S.clientBuild; cfg.save(); return ''; }
    if (cfg.lastClientBuild === S.clientBuild) return '';
    return `<div class="notice">The game was updated (build ${esc(String(S.clientBuild).split(':')[0])}). Route maths uses the game's own map data, so it should still be right — if anything looks off, report it. <button class="sm ack">OK</button></div>`;
  }

  function dataHtml() {
    if (!telemetry) return '';
    const s = telemetry.summary();
    const parts = [`Recorded: ${s.counts.actions.toLocaleString()} actions · ${s.counts.results.toLocaleString()} results · ${s.counts.rows.toLocaleString()} new rows`];
    if (s.duration) parts.push(`Action time prediction: avg error ${s.duration.avgErr} (max ${s.duration.maxErr}, ${s.duration.n} checked)`);
    if (s.success) parts.push(`Success chance: predicted ${s.success.predicted} · actual ${s.success.actual} (${s.success.n})`);
    if (s.xp) parts.push(`XP per success: predicted ${s.xp.predicted} · actual ${s.xp.actual} (${s.xp.n})`);
    if (!s.duration && conn.state.initialized) parts.push('Prediction checks start with your next skilling action.');
    return '<div class="help data" title="Stored in this browser only. Used to check the planner\'s maths against your game.">' + parts.map(esc).join('<br>') + '</div>';
  }

  function refreshData() {
    const el = root && root.querySelector('.data');
    if (el) el.outerHTML = dataHtml();
  }

  async function render(force) {
    if (!root || (cfg.collapsed && !force)) return;
    const b = root.querySelector('.b');
    if (root.activeElement && root.activeElement.type === 'number') return; // don't clobber typing
    let m = peekModel();
    if (!m && S.initialized) { try { m = await getModel(); } catch (e) { /* data not ready */ } }

    let rowsHtml = '';
    let viewPlan = lastPlan && lastPlan.error ? lastPlan : null;
    if (!S.initialized) rowsHtml = '<div class="help">Waiting for game data… If this stays, reload the page (the script must load before the game connects).</div>';
    else if (!m) rowsHtml = '<div class="help">Loading map data…</div>';
    else {
      const rows = planner.analyse(m);
      const planFor = lastPlan && !lastPlan.error && lastPlan.rows.length === rows.length && lastPlan.rows.every((r, i) => r.sig === rows[i].sig) ? lastPlan : null;
      if (planFor) viewPlan = planFor;
      const headOpt = planner.headOption();
      const head = headOpt ? planner.describeOption(m, headOpt) : null;
      if (head) rowsHtml += `<div class="row head"><div class="rh">Now</div><div class="chip sel"><span class="n">${esc(head.name)}<small>${esc(head.nodeName)}</small></span></div></div>`;
      if (!rows.length) rowsHtml += '<div class="help">Your queue is empty.</div>';
      rows.forEach((r, i) => {
        const allowedKeys = new Set(r.allowed.map(o => o.key));
        const after = r.preds.length ? ' <span class="tag q" title="Quest/scroll step order">after row ' + r.preds.map(p => p + 2).join(', ') + '</span>' : '';
        rowsHtml += `<div class="row"><div class="rh"><button class="pin ${r.pinned ? 'on' : ''}" data-pin="${esc(r.sig)}" title="Keep this row in its current position">📌</button>Row ${i + 2}${after}</div><div class="chips">`;
        r.opts.forEach(o => {
          const planned = planFor && planFor.pick[i] === o.k;
          const tags = [];
          if (r.userKey === o.key) tags.push('<span class="tag u">🔒</span>');
          const lockedNote = o.auto && !r.userKey
            ? '\nLocked: ' + r.chainNotes.join(', ') + (r.preds.length ? ' (kept after row ' + r.preds.map(p => p + 2).join(', ') + ')' : '')
            : '\nNot locked: an earlier step is not in your queue';
          if (o.quests.length) tags.push(`<span class="tag q" title="${esc(o.quests.map(q => q.questName + ' step ' + (q.step + 1) + '/' + q.total).join('\n') + lockedNote)}">${o.auto && !r.userKey ? '🔒 ' : ''}Quest</span>`);
          if (o.scrolls.length) tags.push(`<span class="tag s" title="${esc(o.scrolls.map(q => 'T' + q.tier + ' Treasure Scroll step ' + (q.step + 1) + '/' + q.total).join('\n') + lockedNote)}">${o.auto && !r.userKey ? '🔒 ' : ''}Scroll</span>`);
          if (o.slay) tags.push('<span class="tag">Slay</span>');
          rowsHtml += `<div class="chip ${o.selected ? 'sel' : ''} ${planned ? 'plan' : ''} ${allowedKeys.has(o.key) ? '' : 'off'}" data-sig="${esc(r.sig)}" data-key="${esc(o.key)}" title="Click to lock this option (click again to unlock)">
            <span class="n">${o.selected ? '● ' : ''}${esc(o.name)}<small>${esc(o.nodeName)}</small></span>${tags.join('')}</div>`;
        });
        rowsHtml += '</div></div>';
      });
    }

    const running = planner.isRunning();
    b.innerHTML = updateNoticeHtml() + `
      <div class="set">
        <label><input type="checkbox" data-k="allowSlay" ${cfg.allowSlay ? 'checked' : ''}>Allow slay tasks</label>
        <label title="Lock the quest step you are on, plus later steps when every earlier step is also in your queue (kept in step order)"><input type="checkbox" data-k="lockQuests" ${cfg.lockQuests ? 'checked' : ''}>Lock quest steps</label>
        <label title="Same as quests, for treasure scroll steps"><input type="checkbox" data-k="lockScrolls" ${cfg.lockScrolls ? 'checked' : ''}>Lock treasure scrolls</label>
        <div class="pace">Pause between changes <input type="number" step="0.1" min="0" data-n="paceMin" value="${cfg.paceMin}">–<input type="number" step="0.1" min="0" data-n="paceMax" value="${cfg.paceMax}"> s</div>
      </div>` + rowsHtml + `
      <div class="btns"><button class="chk" ${running ? 'disabled' : ''} title="Work out the best route without changing anything">Check</button><button class="go run">${running ? 'Stop' : 'Run'}</button><button class="sm clr" title="Remove all your locks and pins">Clear locks</button></div>
      <div class="btns"><button class="sm exp" title="Save a snapshot of what the game sends (for troubleshooting)">Export my data</button></div>
      <div class="st ${statusErr ? 'err' : ''}">${esc(statusMsg)}</div><div class="plan">${planHtml(viewPlan)}</div>
      ${dataHtml()}
      <div class="help">● = picked now · green = planned · click an option to 🔒 it · 📌 keeps a row in place · faded = not allowed by your settings</div>`;

    const rerender = () => { cfg.save(); lastPlan = null; render(); };
    b.querySelectorAll('input[type=checkbox]').forEach(el => el.addEventListener('change', () => { cfg[el.dataset.k] = el.checked; rerender(); }));
    b.querySelectorAll('input[type=number]').forEach(el => el.addEventListener('change', () => { const v = parseFloat(el.value); if (!isNaN(v) && v >= 0) cfg[el.dataset.n] = v; cfg.save(); }));
    b.querySelectorAll('.chip[data-key]').forEach(el => el.addEventListener('click', () => {
      const { sig, key } = el.dataset;
      if (cfg.locks[sig] === key) delete cfg.locks[sig]; else cfg.locks[sig] = key;
      rerender();
    }));
    b.querySelectorAll('[data-pin]').forEach(el => el.addEventListener('click', () => {
      const sig = el.dataset.pin;
      if (cfg.pins[sig]) delete cfg.pins[sig]; else cfg.pins[sig] = true;
      rerender();
    }));
    const go = apply => { planner.execute(apply, setPlan).finally(() => render()); render(); };
    b.querySelector('.chk').addEventListener('click', () => go(false));
    b.querySelector('.run').addEventListener('click', () => go(true));
    b.querySelector('.clr').addEventListener('click', () => { cfg.locks = {}; cfg.pins = {}; rerender(); });
    b.querySelector('.exp').addEventListener('click', () => onExport().catch(e => status(e.message || String(e), true)));
    const ack = b.querySelector('.ack');
    if (ack) ack.addEventListener('click', () => { cfg.lastClientBuild = S.clientBuild; cfg.save(); render(); });
  }

  function mount() {
    if (host) return;
    host = doc.createElement('div');
    host.id = 'sw-planner';
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="p"><div class="h"><b>Scapewatch Planner <small>v${esc(version)}</small></b><button class="col" title="Collapse">${cfg.collapsed ? '▸' : '▾'}</button></div><div class="b"></div></div>`;
    doc.documentElement.appendChild(host);
    const p = root.querySelector('.p');
    p.style.left = cfg.x + 'px'; p.style.top = cfg.y + 'px';
    root.querySelector('.b').style.display = cfg.collapsed ? 'none' : '';
    root.querySelector('.col').addEventListener('click', e => {
      e.stopPropagation(); cfg.collapsed = !cfg.collapsed; cfg.save();
      root.querySelector('.b').style.display = cfg.collapsed ? 'none' : '';
      e.currentTarget.textContent = cfg.collapsed ? '▸' : '▾';
      if (!cfg.collapsed) render();
    });
    const h = root.querySelector('.h');
    h.addEventListener('pointerdown', e => {
      if (e.target.closest('button')) return;
      const sx = e.clientX - p.offsetLeft, sy = e.clientY - p.offsetTop;
      const mv = ev => { cfg.x = Math.max(0, ev.clientX - sx); cfg.y = Math.max(0, ev.clientY - sy); p.style.left = cfg.x + 'px'; p.style.top = cfg.y + 'px'; };
      const up = () => { win.removeEventListener('pointermove', mv); win.removeEventListener('pointerup', up); cfg.save(); };
      win.addEventListener('pointermove', mv); win.addEventListener('pointerup', up);
    });
    // keep game hotkeys / map dragging from reacting while using the panel
    for (const ev of ['keydown', 'keyup', 'wheel', 'pointerdown', 'mousedown', 'click']) p.addEventListener(ev, e => e.stopPropagation());
    render();
  }

  return { mount, render, scheduleRender, status, refreshData };
}
