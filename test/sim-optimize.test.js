import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { searchPlan, better } from '../src/core/sim/optimize.js';
import { leverCost, LEVER_MIN, LEVER_MAX } from '../src/core/points.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];

// The synthetic skills of sim-simulate.test.js, plus a fish lucky tool (+0.5% lucky chance on fish tasks, rules.js).
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TIER_LEVELS.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { brew: acts('brew', 'processing'), fish: acts('fish', 'gathering') };
const items = { fish_lucky: { unlockType: 'tool', lucky: true, unlockSkill: 'fish' } };
const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
const base = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368 };
// Brew and fish pay the same Luck XP per hour, so the split stays on brew and the fish lucky tool never drops on its
// own; farming it early makes every later hour on fish pay more Luck XP. Luck binds.
const p = { ...base, skills: { brew: { xp: X(99) + 1 }, fish: { xp: X(99) + 1 }, luck: { xp: X(50) } } };
const ctx = { ad, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } }, goals: { luck: X(50) + 3e5 } };
const start = { detours: [{ id: 'farm:tools:fish_lucky', kind: 'farm', target: 'tools:fish_lucky', at: 200 }], levers: [] };

test('never worse than the starting policy', () => {
  const r = searchPlan(m, p, ctx, { seed: 1, budgetMs: 200, start });
  const s = simulate(m, p, start, ctx);
  assert.ok(s.finishHours > 0);
  assert.ok(r.result.finishHours <= s.finishHours, r.result.finishHours + ' vs ' + s.finishHours);
  assert.ok(r.tried >= 1);
  // the result is the simulation of the returned policy
  assert.equal(simulate(m, p, r.policy, ctx).finishHours, r.result.finishHours);
});

test('moves a lucky-tool farm detour earlier when luck binds', () => {
  const r = searchPlan(m, p, ctx, { seed: 3, budgetMs: 2000, start });
  const d = r.policy.detours.find(x => x.target === 'tools:fish_lucky');
  assert.ok(d, JSON.stringify(r.policy));
  assert.ok(d.at < start.detours[0].at, 'at ' + d.at);
  assert.ok(r.result.finishHours < simulate(m, p, start, ctx).finishHours);
});

test('finds the lucky-tool farm from an empty plan', () => {
  // farming the tool from t = 0 is the best plan here; farming anything else on fish from t = 0 (the fish pet or
  // shiny) puts the same hours on fish, so the tool drops at the same time and the finish ties
  const atZero = simulate(m, p, { detours: [{ id: 'f', kind: 'farm', target: 'tools:fish_lucky', at: 0 }], levers: [] }, ctx);
  const r = searchPlan(m, p, ctx, { seed: 5, budgetMs: 2000, start: { detours: [], levers: [] } });
  assert.ok(r.result.finishHours < simulate(m, p, { detours: [], levers: [] }, ctx).finishHours);
  assert.ok(Math.abs(r.result.finishHours - atZero.finishHours) < 1e-9 * atZero.finishHours, r.result.finishHours + ' vs ' + atZero.finishHours);
  const tool = r.result.timeline.find(e => e.kind === 'own' && e.detail.key === 'tools:fish_lucky');
  const toolAtZero = atZero.timeline.find(e => e.kind === 'own' && e.detail.key === 'tools:fish_lucky');
  assert.ok(tool && Math.abs(tool.t - toolAtZero.t) < 1e-9, JSON.stringify(r.policy));
  assert.equal(r.policy.detours.length, 1, 'no detour that changes nothing: ' + JSON.stringify(r.policy));
});

test('same seed, same plan', () => {
  const a = searchPlan(m, p, ctx, { seed: 7, budgetMs: 2000, start });
  const b = searchPlan(m, p, ctx, { seed: 7, budgetMs: 2000, start });
  assert.ok(a.done && b.done, 'search converged inside the budget');
  assert.deepEqual(a.policy, b.policy);
  assert.equal(a.tried, b.tried);
});

test('resumable: init + step until done gives the same plan as searchPlan', () => {
  const r = searchPlan(m, p, ctx, { seed: 11, budgetMs: 2000, start });
  let st = searchPlan.init(m, p, ctx, { seed: 11, start });
  let n = 0;
  while (!st.done && n++ < 10000) st = searchPlan.step(st);
  assert.ok(st.done);
  assert.deepEqual(st.best.policy, r.policy);
  assert.equal(st.tried, r.tried);
});

test('never proposes quest detours; drops a blocking quest detour from the start', () => {
  const q = { detours: [{ id: 'q', kind: 'quest', target: 'some_quest', at: 1 }], levers: [] };
  const r = searchPlan(m, p, ctx, { seed: 2, budgetMs: 2000, start: q });
  assert.ok(!r.policy.detours.some(d => d.kind === 'quest'), JSON.stringify(r.policy));
  assert.deepEqual(r.result.blocking, []);
  assert.ok(r.result.finishHours > 0);
});

test('no lever budget in ctx: no lever moves', () => {
  const r = searchPlan(m, p, ctx, { seed: 4, budgetMs: 2000, start });
  assert.deepEqual(r.policy.levers, []);
});

test('lever moves stay inside the credit budget and the game range', () => {
  // budget = what the current levers cost plus unspent credits (points.js); 175 credits buy Luck +3 (25 × 7)
  const c = { ...ctx, levers: { luck: 0 }, leverBudget: 175 };
  const r = searchPlan(m, p, c, { seed: 9, budgetMs: 4000, start });
  assert.ok(r.policy.levers.length > 0, JSON.stringify(r.policy));
  for (const ph of r.policy.levers) {
    const eff = { ...c.levers, ...ph.levers };
    const cost = Object.values(eff).reduce((s, v) => s + leverCost(v), 0);
    assert.ok(cost <= 175, JSON.stringify(eff));
    for (const v of Object.values(eff)) assert.ok(v >= LEVER_MIN && v <= LEVER_MAX);
  }
  assert.ok(r.policy.levers.some(ph => ph.levers.luck === 3), JSON.stringify(r.policy.levers));
  assert.ok(r.result.finishHours < simulate(m, p, start, c).finishHours);
});

test('a negative shared-pool lever below the processing minimum still allows a Luck plan', () => {
  for (const other of ['fish', 'brew']) {
    const c = { ...ctx, levers: { luck: 0, [other]: -4 }, leverBudget: 175 + leverCost(-4) };
    const r = searchPlan(m, p, c, { seed: 9, budgetMs: 4000, start });
    assert.ok(r.policy.levers.some(ph => ph.levers.luck > 0), other + ' ' + JSON.stringify(r.policy.levers));
  }
});

test('objective (ruling N): fewer blocking first, then finish, then partial finish; null never beats known', () => {
  const R = (finishHours, partialFinishHours, blocking) => ({ finishHours, partialFinishHours, blocking });
  assert.ok(better(R(10, 10, []), R(null, 5, ['x'])));
  assert.ok(!better(R(null, 5, ['x']), R(10, 10, [])));
  assert.ok(better(R(null, 50, ['a']), R(null, 5, ['a', 'b'])));
  assert.ok(better(R(9, 9, []), R(10, 10, [])));
  assert.ok(better(R(null, 9, ['a']), R(null, 10, ['a'])));
  assert.ok(better(R(null, 9, ['a']), R(null, null, ['a'])));
  assert.ok(!better(R(10, 10, []), R(10, 10, [])));
});
