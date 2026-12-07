import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as M from '../src/core/model.js';
import { simulate, simulateStats } from '../src/core/sim/simulate.js';
import { realisticAccount } from './realistic-account.js';
import { runCases, digest } from './speed-oracle-lib.js';
import { standInAccount } from './standin-account.js';

// Task S1 d (Ruling AQ): the split is chosen again only when the structure it was chosen for changes (a track opening
// or closing, a combat track's monster changing, a goal, a cap, a log entry, a pool running out, a policy step, the
// chest queue's classification); at a level and nothing else it is kept, and every rate under it is recomputed. The
// accrual stays exact: what a run earns is the integral of its splits' rates at the levels of each stretch.
// opts.replanAlways is the plan the parent commit made (a new split at every event; sim-speed-oracle.test.js holds it
// to the parent's timeline).
const cases = runCases(M, realisticAccount);
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url))).xpForLevel;
const structure = tr => Object.keys(tr).filter(id => tr[id].known).map(id => id + '=' + ((tr[id].src && (tr[id].src.taskId || tr[id].src.raidId)) || '')).join(';');

function run(name, opts = {}) {
  const [m, p, pol, ctx] = cases[name]();
  const splits = [];
  const start = Object.fromEntries(Object.entries(p.skills).map(([s, v]) => [s, v.xp]));
  const k0 = simulateStats.kept, p0 = simulateStats.plans;
  const r = simulate(m, p, pol, ctx, { ...opts, onSplit: (t, shares, pr, info) => splits.push({ t, shares, kept: !!info.kept, tracks: info.tracks }) });
  return { r, splits, start, kept: simulateStats.kept - k0, plans: simulateStats.plans - p0 };
}

for (const name of ['realistic: 15 skills + Luck to 99, log', 'realistic: the same with trips at 1,000 map units', 'realistic: default goals, chest items']) {
  test('kept splits (' + name + '): only at levels, with the structure they were chosen for', () => {
    const { r, splits, kept, plans } = run(name);
    assert.ok(kept > 100 && plans > 50, kept + ' kept, ' + plans + ' planned');
    assert.ok(!r.blocking.some(b => /overdr/i.test(b)), 'no pool is overdrawn: ' + r.blocking.join('; '));
    // the timeline entries that came with each split's event
    const at = new Map();
    for (const e of r.timeline) { const l = at.get(e.t); if (l) l.push(e.kind); else at.set(e.t, [e.kind]); }
    let last = null;
    for (const s of splits) {
      if (!s.kept) { last = s; continue; }
      assert.ok(last, 'the first split is planned');
      assert.equal(s.shares, last.shares, 'a kept split is the planned one, at ' + s.t);
      assert.equal(structure(s.tracks), structure(last.tracks), 'the same tracks, at ' + s.t);
      // 'thanks' are the Thank You claims' entries (they are not events of their own); 'goal' comes with a hard event
      // or at a level (a goal at a level's XP), where the count of goals met re-plans
      for (const k of at.get(s.t) || []) assert.ok(k === 'level' || k === 'thanks', 'kept at ' + s.t + ' with a ' + k + ' entry');
    }
  });

  test('exact accrual (' + name + '): every level comes when the splits\' rates, at the levels of each stretch, add up to its XP', () => {
    const { r, splits, start } = run(name);
    // skills that only tracks pay (no lumps, no chests, no claims): each level's time against the integral
    const skip = new Set(['luck', 'alms', 'discover']);
    const levels = r.timeline.filter(e => e.kind === 'level' && !skip.has(e.detail.skill));
    const xp = { ...start };
    let i = 0, checked = 0, worst = 0;
    const advance = (from, to, s) => {
      if (!(to > from)) return;
      for (const id in s.shares) {
        const sh = s.shares[id], t = s.tracks[id];
        if (!(sh > 0) || !t || !t.known) continue;
        for (const k in t.xp) xp[k] = (xp[k] || 0) + sh * t.xp[k] * (to - from);
      }
    };
    let now = 0;
    for (const e of levels) {
      while (i + 1 < splits.length && splits[i + 1].t <= e.t) { advance(now, splits[i + 1].t, splits[i]); now = splits[i + 1].t; i++; }
      advance(now, e.t, splits[i]); now = e.t;
      const want = xpTable[e.detail.level], rel = Math.abs(xp[e.detail.skill] - want) / want;
      if (rel > worst) worst = rel;
      assert.ok(rel <= 1e-9, e.detail.skill + ' level ' + e.detail.level + ' at ' + e.t + ' h: integral ' + xp[e.detail.skill] + ', threshold ' + want);
      checked++;
    }
    assert.ok(checked > 300, checked + ' levels checked');
  });
}

test('opts.replanAlways plans at every event, and the default plans only on structure', () => {
  const name = 'realistic: 15 skills + Luck to 99, log';
  const a = run(name, { replanAlways: true }), b = run(name);
  assert.equal(a.kept, 0);
  assert.ok(b.plans < a.plans / 2, b.plans + ' plans against ' + a.plans);
  // both reach every goal; the finishes are two plans' and need not agree, but they are close (the split moves
  // little between levels)
  const da = digest(a.r), db = digest(b.r);
  assert.deepEqual(Object.keys(db.goal).sort(), Object.keys(da.goal).sort());
  assert.ok(Math.abs(db.lastT - da.lastT) <= 0.01 * da.lastT, db.lastT + ' vs ' + da.lastT);
});

// Task AR fix 1, item 5 (review AR I5): a log-only ownership event is a monster's or a dungeon's rare that is not its
// family's last arrival. It is no unlock and its family keeps its one row, so what depends on the owned set alone is
// carried over to the re-plan (the daily items owned, the monsters whose fights are candidates, the player the trip
// cost reads). Every rate and the split's LP are worked out again. The run is the same bit for bit.
test('a log-only ownership event carries the owned-set structure over: the same run, bit for bit', () => {
  const mk = () => { const A = standInAccount({ monsters: 10 }); return [A.m, A.p, {}, { ...A.ctx }]; };
  const c0 = simulateStats.carried;
  const a = simulate(...mk(), { maxSteps: 700 });
  const carried = simulateStats.carried - c0;
  const b = simulate(...mk(), { maxSteps: 700, noCarry: true });
  assert.equal(simulateStats.carried - c0, carried, 'noCarry carries nothing');
  const owns = a.timeline.filter(e => e.kind === 'own').length;
  assert.ok(carried >= 10 && carried < owns, carried + ' of ' + owns + ' ownership events carried');
  assert.deepStrictEqual(a.timeline, b.timeline);
  assert.deepStrictEqual([a.finishHours, a.partialFinishHours, a.steps, a.expected, a.blocking, a.unknown], [b.finishHours, b.partialFinishHours, b.steps, b.expected, b.blocking, b.unknown]);
});
