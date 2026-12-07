import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { searchPlan, better, trainLevels } from '../src/core/sim/optimize.js';
import { initState } from '../src/core/sim/state.js';
import { luckChanceFor } from '../src/core/rules.js';
import { realisticAccount } from './realistic-account.js';
import { leverCost, LEVER_MIN, LEVER_MAX } from '../src/core/points.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];

// The synthetic skills of sim-simulate.test.js, plus a fish lucky tool (+0.5% lucky chance on fish tasks, rules.js).
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TIER_LEVELS.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
// Farm, not Brew (Task 7i) or Barter: Brew has no Farm here and would run on Scrap at half XP, and Barter spends gold
// (barter.js); a gathering skill uses no input.
const ad = { farm: acts('farm', 'gathering'), fish: acts('fish', 'gathering') };
const items = { fish_lucky: { unlockType: 'tool', lucky: true, unlockSkill: 'fish' } };
const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
const base = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368 };
// Farm and fish pay the same Luck XP per hour, so the split stays on farm (the first in the tie-break) and the fish lucky tool never drops on its
// own; farming it early makes every later hour on fish pay more Luck XP. Luck binds.
const p = { ...base, skills: { farm: { xp: X(99) + 1 }, fish: { xp: X(99) + 1 }, luck: { xp: X(50) } } };
const ctx = { ad, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } }, goals: { luck: X(50) + 1.2e6 } };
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

test('when luck binds, the search gets the lucky tool earlier and ties the tool farm at t = 0', () => {
  const r = searchPlan(m, p, ctx, { seed: 3, budgetMs: 2000, start });
  // The tool comes earlier than under the start plan, and the plan ties the tool farm moved to t = 0. Any plan that
  // puts the same early hours on fish ties it (a farm for the fish pet, or a train detour on fish), and the search may
  // end on one of those instead (Task 6b: its move set grew, so the seeded order changed).
  const atZero = simulate(m, p, { detours: [{ id: 'f', kind: 'farm', target: 'tools:fish_lucky', at: 0 }], levers: [] }, ctx);
  const tool = res => res.timeline.find(e => e.kind === 'own' && e.detail.key === 'tools:fish_lucky').t;
  assert.ok(tool(r.result) < tool(simulate(m, p, start, ctx)), JSON.stringify(r.policy));
  assert.ok(Math.abs(r.result.finishHours - atZero.finishHours) < 1e-9 * atZero.finishHours, r.result.finishHours + ' vs ' + atZero.finishHours);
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
  for (const other of ['fish', 'barter']) {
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

// --- 'train' detours (Task 6b) ---
// Fish and Vigor to 60 from level 1: Vigor's level cuts every action, so training it first beats the LP's parallel
// split. The finish of the vigor-first plan is the sum over levels (as in sim-simulate.test.js).
const adV = { fish: acts('fish', 'gathering'), vigor: acts('vigor', 'gathering') };
const mV = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adV });
const ctxV = { ad: adV, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } }, goals: { fish: X(60), vigor: X(60) } };
const pV = { ...base, skills: { fish: { xp: X(1) }, vigor: { xp: X(1) } } };
function rateAt(s, f, v) {
  const pp = { ...base, skills: { fish: { xp: X(f), level: f }, vigor: { xp: X(v), level: v } } };
  const c = luckChanceFor(pp, 0, false, s, mV.items);
  // lucky tasks (fix round 1): skilling.taskRates for a normal and a lucky task, mixed by the lucky chance per task
  const b = mV.valuation.bestActivityAt(pp, s, s === 'fish' ? f : v, adV);
  const task = { skill: s, activityId: b.activity.id, quantity: 60 }, opt = { req: b.activity.level || 1, successXP: b.activity.successXP };
  const n = mV.skilling.taskRates(pp, task, opt), l = mV.skilling.taskRates(pp, { ...task, lucky: true }, opt);
  return 3600 * ((1 - c) * n.xp + c * l.xp) / ((1 - c) * n.seconds + c * l.seconds);
}

test('search finds the vigor-first plan from an empty start', () => {
  let want = 0;
  for (let l = 1; l < 60; l++) want += (X(l + 1) - X(l)) / rateAt('vigor', 1, l);
  for (let l = 1; l < 60; l++) want += (X(l + 1) - X(l)) / rateAt('fish', l, 60);
  const plain = simulate(mV, pV, { detours: [], levers: [] }, ctxV);
  const r = searchPlan(mV, pV, ctxV, { seed: 1, budgetMs: 20000, start: { detours: [], levers: [] } });
  assert.ok(r.done, 'converged');
  assert.ok(plain.finishHours > want + 0.5, plain.finishHours + ' vs ' + want);
  assert.ok(Math.abs(r.result.finishHours - want) < 1e-9 * want, r.result.finishHours + ' vs ' + want + ' ' + JSON.stringify(r.policy));
  assert.deepEqual(r.policy.detours.map(d => [d.kind, d.target, d.at]), [['train', 'vigor', 0]], JSON.stringify(r.policy));
  assert.equal(simulate(mV, pV, r.policy, ctxV).finishHours, r.result.finishHours);
});

test('train candidate levels: where a level changes other tracks, plus the last level', () => {
  const st = initState(pV, mV);
  const lv = trainLevels(mV, st, ctxV, ctxV.goals);
  // Vigor: every level up to its goal (60); Fish: its activity unlock levels up to its goal
  assert.deepEqual(lv.vigor, Array.from({ length: 59 }, (_, i) => i + 2));
  assert.deepEqual(lv.fish, [10, 20, 30, 40, 50, 60]);
  // a goal between levels: the last candidate is the level after it (the detour ends at the goal)
  assert.deepEqual(trainLevels(mV, st, ctxV, { fish: X(25) + 1, vigor: X(60) }).fish, [10, 20, 26]);
  // the realistic account: alms at the perk tiers and respawn steps; slay at the monster and raid gates; spirit and
  // fortify only at their cap; combat skills every level
  const R = realisticAccount();
  const sr = initState(R.p, R.m);
  const all = trainLevels(R.m, sr, R.ctx, {});
  const cur = s => sr.skills[s].level;
  assert.deepEqual(all.alms, [25, 30, 50, 60, 75, 90, 100, 120].filter(l => l > cur('alms')));
  assert.deepEqual(all.spirit, [99]);
  assert.deepEqual(all.fortify, [120]);
  assert.equal(all.strike.length, 99 - cur('strike'));
  assert.equal(all.luck.length, 120 - cur('luck'));
  const gates = [...new Set([...R.m.encounters.map(e => e.slayRequired || 1), 10, 120])].filter(l => l > cur('slay')).sort((a, b) => a - b);
  assert.deepEqual(all.slay, gates);
  assert.deepEqual(all.fish, [20, 30, 40, 50, 60, 70, 80, 90, 99]);
  for (const s in all) assert.ok(all[s].every(l => l > cur(s)) && all[s].length <= 120, s);
});

test('train alms is a candidate when Alms is a goal or the log is required (simulate.donatesGold)', () => {
  // simulate donates gold, and allows `train alms`, when Alms is a goal or the log is required (Task 7d); the
  // search proposes Alms train levels under the same condition
  const R = realisticAccount();
  const X99 = R.xpTable.xpForLevel[99];
  const goals = { fish: X99 }; // Alms is not a goal
  const empty = { start: { detours: [], levers: [] }, maxCandidates: 0 };
  const withLog = searchPlan.init(R.m, R.p, { ...R.ctx, goals, log: true }, empty);
  const noLog = searchPlan.init(R.m, R.p, { ...R.ctx, goals, log: false }, empty);
  const asGoal = searchPlan.init(R.m, R.p, { ...R.ctx, goals: { ...goals, alms: X99 }, log: false }, empty);
  assert.ok(withLog.trainLevels.alms && withLog.trainLevels.alms.length > 0, 'log required: alms proposed');
  assert.equal(noLog.trainLevels.alms, undefined, 'no log, no Alms goal: alms not proposed');
  assert.ok(asGoal.trainLevels.alms && asGoal.trainLevels.alms.length > 0, 'Alms goal: alms proposed');
  // and simulate agrees: `train alms` passes the donation gate under the log and is refused without it (at t = 0 this
  // account has no gold track yet, so the detour may still be skipped for that reason)
  const pol = { detours: [{ id: 'train:alms', kind: 'train', target: 'alms', level: withLog.trainLevels.alms[0], at: 0 }], levers: [] };
  const refused = r => r.blocking.some(b => b.startsWith('train alms: Alms XP comes from donated gold'));
  assert.equal(refused(simulate(R.m, R.p, pol, { ...R.ctx, goals, log: true })), false);
  assert.equal(refused(simulate(R.m, R.p, pol, { ...R.ctx, goals, log: false })), true);
});

test('train moves: level steps, swaps and drops are proposed', () => {
  const st = searchPlan.init(mV, pV, ctxV, { seed: 2, start: { detours: [
    { id: 'train:fish', kind: 'train', target: 'fish', level: 30, at: 0 },
    { id: 'train:vigor', kind: 'train', target: 'vigor', level: 30, at: 5 },
  ], levers: [] } });
  const q = st.queue.map(p => p.detours.map(d => d.target + '@' + d.level + '@' + d.at).join(' '));
  assert.ok(q.includes('fish@20@0 vigor@30@5') && q.includes('fish@40@0 vigor@30@5'), 'level ±1 candidate');
  assert.ok(q.includes('fish@60@0 vigor@30@5'), 'level jump (clamped to the last candidate)');
  assert.ok(q.includes('vigor@30@0 fish@30@5'), 'swap');
  assert.ok(q.includes('vigor@30@5') && q.includes('fish@30@0'), 'drop');
});

// Review AR M1 (Task AR fix 1, item 6): the search compares plans by the row time and never reads the expected finish
// (simulate's `expected`: recorded paths and an integral per run), so its simulations are run without it.
test('the search runs its simulations without the expected finish it never reads; the plan and its timeline are the same', () => {
  const logCtx = { ...ctx, log: true };
  const r = searchPlan(m, p, logCtx, { seed: 7, budgetMs: 300, start }); // (the best plan so far: the budget is short)
  assert.ok(r.tried > 1);
  assert.equal(r.result.expected, null);
  assert.equal(r.result.expectedFinishHours, null);
  // simulate the chosen plan for it: the same run, with the expected finish
  const full = simulate(m, p, r.policy, logCtx);
  assert.ok(full.expected && full.expected.entries > 0, 'a chance entry is gated here');
  assert.deepEqual(full.timeline, r.result.timeline);
  assert.deepEqual([full.finishHours, full.partialFinishHours, full.blocking], [r.result.finishHours, r.result.partialFinishHours, r.result.blocking]);
});
