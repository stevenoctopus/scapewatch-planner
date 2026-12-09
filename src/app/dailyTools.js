// Daily tools (quest unlocks; a new one of each at 00:00 UTC):
//  - Lucky Stamp: one queued task becomes lucky (2x XP, 2x rewards, no failed actions) → the task that gains most.
//  - Bounty Seal: one queued task gets twice the quantity (2x XP and rewards for twice the time) → the task with the
//    best value per hour, so the extra time is spent at your best rate.
//  - Master's Writ: replace one queued task with any activity you have the level for at a place you've discovered →
//    your worst row becomes the best activity on offer (largest quantity).
// One tool per task. Rows are named by the queue signature, like the game's own menu.

import { oldStepOff } from './oldSteps.js';

const DAY_MS = 864e5;

export function createDailyTools({ conn, cfg, planner, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const owns = (p, bucket) => Object.values((p.unlocks && p.unlocks[bucket]) || {}).some(Boolean);
  const today = () => Math.floor(Date.now() / DAY_MS);
  const ready = (p, bucket, dayKey) => owns(p, bucket) && p[dayKey] !== today();

  function rows(m) {
    const c = planner.valueContext(m);
    const p = S.player;
    if (!c || !p) return [];
    return (S.taskQueue || []).map((row, i) => {
      const sel = (row.options || [])[row.selectedIndex || 0];
      const t = (sel && sel.task) || {};
      let v = null;
      try { v = sel ? m.valuation.optionValue(c.p, sel, c.o) : null; } catch (e) { v = null; }
      return { i, sel, sig: m.slotSig(row), used: !!(t.stamped || t.bounty || t.written), lucky: !!t.lucky, v, rate: v && v.spend > 0 ? v.hours / v.spend : -Infinity };
    }).filter(r => r.sel && r.v && !r.v.unsafe);
  }

  function plan(m) {
    const p = S.player;
    if (!p) return [];
    const rs = rows(m).filter(r => !r.used);
    const out = [];
    const taken = new Set();
    if (ready(p, 'luckyStamps', 'luckyStampDay')) {
      const r = rs.filter(x => !x.lucky).sort((a, b) => (b.v.hours + b.v.spend) - (a.v.hours + a.v.spend))[0];
      if (r) { taken.add(r.i); out.push({ tool: 'stamp', row: r, text: 'Lucky Stamp on row ' + (r.i + 1) + ' (+' + (r.v.hours + r.v.spend).toFixed(2) + ' h)' }); }
    }
    if (ready(p, 'bountySeals', 'bountySealDay')) {
      const r = rs.filter(x => !taken.has(x.i) && x.v.hours > 0).sort((a, b) => b.rate - a.rate)[0];
      if (r) { taken.add(r.i); out.push({ tool: 'seal', row: r, text: 'Bounty Seal on row ' + (r.i + 1) + ' (+' + r.v.hours.toFixed(2) + ' h)' }); }
    }
    if (ready(p, 'mastersWrits', 'mastersWritDay')) {
      const r = rs.filter(x => !taken.has(x.i)).sort((a, b) => a.rate - b.rate)[0];
      if (r) out.push({ tool: 'writ', row: r, text: "Master's Writ replaces row " + (r.i + 1) + ' with the best activity on offer' });
    }
    return out;
  }

  async function writMenu() {
    let menu = null;
    const off = conn.onMessage((type, d) => { if (type === 'writ_menu') menu = d || {}; });
    conn.send('task_queue_writ_menu', {});
    try { await conn.waitFor(() => menu, 8000, 'no menu'); } catch (e) { menu = null; } finally { if (typeof off === 'function') off(); }
    return menu;
  }

  function bestWrit(m, menu) {
    const c = planner.valueContext(m);
    if (!c || !menu) return null;
    let best = null;
    for (const sk of menu.skills || []) for (const a of sk.activities || []) for (const nodeId of a.nodes || []) {
      const qty = Math.round((/^(cook|smith|craft|imbue|brew|barter|discover)$/.test(sk.skill) ? 40 : 60) * Math.pow(1.25, 5));
      const opt = { kind: 'skill', task: { skill: sk.skill, activityId: a.id, nodeId, tier: a.tier, quantity: qty } };
      let v = null;
      try { v = m.valuation.optionValue(c.p, opt, c.o); } catch (e) { v = null; }
      const rate = v && v.spend > 0 ? v.hours / v.spend : -Infinity;
      if (!best || rate > best.rate) best = { skill: sk.skill, activityId: a.id, nodeId, rate };
    }
    return best;
  }

  async function apply(m) {
    if (oldStepOff(status)) return 0; // the old tool's logic: off until ported (app/oldSteps.js)
    let n = 0;
    for (const x of plan(m)) {
      const sigs = (S.taskQueue || []).map(r => m.slotSig(r));
      const idx = sigs.indexOf(x.row.sig);
      if (idx < 0) continue; // the queue moved
      await pace();
      if (x.tool === 'stamp') { status('Lucky Stamp on row ' + (idx + 1) + '…'); conn.send('task_queue_lucky_stamp', { slotIndex: idx, queueSig: x.row.sig }); S.player.luckyStampDay = today(); n++; }
      if (x.tool === 'seal') { status('Bounty Seal on row ' + (idx + 1) + '…'); conn.send('task_queue_bounty_seal', { slotIndex: idx, queueSig: x.row.sig }); S.player.bountySealDay = today(); n++; }
      if (x.tool === 'writ') {
        const menu = await writMenu();
        const b = bestWrit(m, menu);
        if (!b || !(b.rate > x.row.rate)) { S.player.mastersWritDay = today(); continue; } // nothing better today
        status("Master's Writ: " + b.skill + ' ' + b.activityId + ' at ' + b.nodeId + '…');
        conn.send('task_queue_masters_writ', { slotIndex: idx, queueSig: x.row.sig, skill: b.skill, activityId: b.activityId, nodeId: b.nodeId, qtyLever: 5 });
        S.player.mastersWritDay = today();
        n++;
      }
      await sleep(1500);
    }
    return n;
  }

  return { plan, apply };
}
