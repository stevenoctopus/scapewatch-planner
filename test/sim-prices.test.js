import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { initState } from '../src/core/sim/state.js';
import { prices, priceReport } from '../src/core/sim/prices.js';
import { collectionLuckXp } from '../src/core/rules.js';
import { realisticAccount, SK } from './realistic-account.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];

// The luck-binds model of sim-optimize.test.js: brew and fish at 99, a Luck goal, a fish lucky tool to be had.
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TIER_LEVELS.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { brew: acts('brew', 'processing'), fish: acts('fish', 'gathering') };
const items = { fish_lucky: { unlockType: 'tool', lucky: true, unlockSkill: 'fish' } };
const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
const base = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368 };
const p = { ...base, skills: { brew: { xp: X(99) + 1 }, fish: { xp: X(99) + 1 }, luck: { xp: X(50) } } };
const ctx = { ad, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } }, goals: { luck: X(50) + 3e5 } };
const pol = { detours: [], levers: [] };
const KEYS = ['xp:brew', 'xp:luck', 'log', 'gold', 'item:tools:fish_lucky', 'item:fish_lucky', 'credit', 'xp:nope', 'item:nope', 'item:tools:nope'];
const px = prices(m, p, pol, ctx, KEYS);
const T0 = simulate(m, p, pol, ctx).finishHours;

test('XP in a skill far ahead of schedule is worth ~0 while luck binds', () => assert.ok(Math.abs(px['xp:brew']) < 1e-7, px['xp:brew']));

test('a log entry is worth at least its collector share', () => {
  assert.ok(px.log > 0, px.log);
  // the entry pays 10 × Luck level Luck XP and raises the collector share on top: worth at least that Luck XP
  const luckXp = collectionLuckXp(initState(p, m).skills.luck.level);
  assert.ok(px['xp:luck'] > 0);
  assert.ok(px.log >= luckXp * px['xp:luck'] * (1 - 1e-6), px.log + ' vs ' + luckXp * px['xp:luck']);
});

test('a price is (T0 − T1) / Δ with the same policy, Δ as the brief gives it', () => {
  // xp:luck: 1% of the remaining need is 3,000 < 10k, so Δ = 10k
  const r = priceReport(m, p, pol, ctx, ['xp:luck', 'gold', 'log']);
  assert.equal(r.deltas['xp:luck'], 1e4);
  assert.equal(r.deltas.gold, 1e4);
  assert.equal(r.deltas.log, 1);
  const p1 = { ...p, skills: { ...p.skills, luck: { xp: X(50) + 1e4 } } };
  const T1 = simulate(m, p1, pol, ctx).finishHours;
  assert.equal(r.prices['xp:luck'], (T0 - T1) / 1e4);
  assert.equal(r.measure, 'finishHours');
  assert.equal(r.partial, false);
  assert.equal(r.baseHours, T0);
  // the input account is left alone
  assert.equal(p.skills.luck.xp, X(50));
  assert.equal(p.collectionsCount, 73);
});

test('XP Δ is 1% of the remaining need when that is above 10k', () => {
  const c = { ...ctx, goals: { luck: X(50) + 3e6 } };
  const r = priceReport(m, p, pol, c, ['xp:luck']);
  assert.equal(r.deltas['xp:luck'], 3e4);
});

test('gold is worth nothing when Alms is not a goal; owning the fish lucky tool is worth hours', () => {
  assert.equal(px.gold, 0);
  assert.ok(px['item:tools:fish_lucky'] > 0, px['item:tools:fish_lucky']);
  // a bare item id names the same own key
  assert.equal(px['item:fish_lucky'], px['item:tools:fish_lucky']);
});

test('unknown skills and item ids are null, never a number', () => {
  assert.equal(px['xp:nope'], null);
  assert.equal(px['item:nope'], null);
  assert.equal(px['item:tools:nope'], null);
  const r = priceReport(m, p, pol, ctx, ['xp:nope', 'bogus']);
  assert.ok(r.reasons['xp:nope']);
  assert.equal(r.prices.bogus, null);
});

test('credit: null with no lever budget; 0 under a fixed policy (it only helps a policy that spends it)', () => {
  assert.equal(px.credit, null);
  const r = priceReport(m, p, pol, { ...ctx, levers: { luck: 0 }, leverBudget: 175 }, ['credit']);
  assert.equal(r.deltas.credit, 10);
  assert.equal(r.prices.credit, 0);
});

test('null at the 500M cap, for an owned item and for a full log', () => {
  const pc = { ...p, collectionsCount: 2368, unlocks: { tools: { fish_lucky: true } }, skills: { ...p.skills, brew: { xp: 500e6 } } };
  const r = prices(m, pc, pol, ctx, ['xp:brew', 'item:tools:fish_lucky', 'log']);
  assert.deepEqual(r, { 'xp:brew': null, 'item:tools:fish_lucky': null, log: null });
});

test('XP Δ is clipped at the 500M cap and the price divides by the XP actually added', () => {
  const pc = { ...p, skills: { ...p.skills, brew: { xp: 500e6 - 2500 } } };
  const r = priceReport(m, pc, pol, ctx, ['xp:brew']);
  assert.equal(r.deltas['xp:brew'], 2500);
});

test('prices are null when both the finish and the partial finish are unknown', () => {
  const pf = { ...base, skills: { brew: { xp: X(5) }, fortify: { xp: 0 } } };
  const c = { ...ctx, goals: { brew: X(20), fortify: 1000 }, measured: {} };
  const b = simulate(m, pf, pol, c);
  assert.equal(b.finishHours, null);
  assert.equal(b.partialFinishHours, null);
  const r = priceReport(m, pf, pol, c, ['log', 'xp:brew']);
  assert.deepEqual(r.prices, { log: null, 'xp:brew': null });
  assert.equal(r.measure, null);
});

// realistic account: 15 skilling skills to 99 and Luck to 99 (finish known); without Luck and with the log as a goal
// only the partial finish is known
const R = realisticAccount();
const goals = Object.fromEntries(SK.map(s => [s, R.xpTable.xpForLevel[99]]));

test('realistic account: measured on the partial finish when only that is known', () => {
  const c = { ...R.ctx, goals, log: true };
  const b = simulate(R.m, R.p, pol, c);
  assert.equal(b.finishHours, null);
  assert.ok(b.partialFinishHours > 0);
  const r = priceReport(R.m, R.p, pol, c, ['xp:fish']);
  assert.equal(r.measure, 'partialFinishHours');
  assert.equal(r.partial, true);
  assert.equal(r.baseHours, b.partialFinishHours);
  assert.deepEqual(r.excluded, b.excluded);
  assert.ok(typeof r.prices['xp:fish'] === 'number' && r.prices['xp:fish'] >= 0, r.prices['xp:fish']);
});

// Same sign, and within 25% of each other: XP at a low level is far from linear (Δ = 1% of the need is 130k XP here,
// many levels), so the price falls as Δ grows; Luck moves ~5%, Vigor ~20% per halving.
function stable(full, half, keys) {
  for (const k of keys) {
    const a = full.prices[k], h = half.prices[k];
    assert.equal(half.deltas[k], full.deltas[k] / 2);
    assert.ok(typeof a === 'number' && typeof h === 'number', k);
    assert.equal(Math.sign(a), Math.sign(h), k + ': ' + a + ' vs ' + h);
    assert.ok(Math.abs(a - h) <= 0.25 * Math.max(Math.abs(a), Math.abs(h)), k + ': ' + a + ' vs ' + h);
  }
}
const cR = { ...R.ctx, goals: { ...goals, luck: R.xpTable.xpForLevel[99] } };

test('realistic account: XP prices keep their sign and size when Δ is halved', t => {
  const keys = ['xp:luck', 'xp:vigor'];
  const t0 = performance.now();
  const full = priceReport(R.m, R.p, pol, cR, keys);
  const half = priceReport(R.m, R.p, pol, cR, keys, { scale: 0.5 });
  t.diagnostic(`realistic prices, ${keys.length} keys × 2 scales: ${(performance.now() - t0).toFixed(0)} ms; ` + JSON.stringify(full.prices));
  assert.equal(full.measure, 'finishHours');
  stable(full, half, keys);
  assert.ok(full.prices['xp:luck'] > 0, 'luck binds here: ' + full.prices['xp:luck']);
});

// Prices under the searched plan (Task 6b). The policy is searchPlan's converged result for cR (seed 1), pinned in
// test/realistic-searched-policy.json because the search takes ~20 minutes here.
//
// Residual instability, and why it is not a tie: the plan's third detour farms the Luck pet from 6.815 h on, and a
// farm detour runs on whichever track drops its target fastest *now* (simulate.js farmTrack), i.e. the best Luck XP
// track. On the base account that is Vigor (level 26 by then, from the Vigor-pet farm before it). Fish starts at
// level 10 (4,385 XP); with ≥ 28,833 XP more it starts at level 26 (33,218 XP), level with Vigor at 6.815 h, and pays
// at least as much Luck XP per hour (an exact tie goes to the first id, 'skill:fish'), so from exactly that XP on the
// farm runs on Fish instead of Vigor and loses Vigor's action-time cut: +559 h. That is the farm's one-step-greedy
// track choice, which a fixed policy keeps when the account changes, not an LP tie (allocate's ties are canonical
// now). The XP prices of the 14 skilling skills use Δ = 1% of the need (~500k here) and its halvings, all past such a
// boundary, so each is a constant step / Δ (it doubles when Δ halves). Below the boundary they are smooth; the stable
// keys are pinned.
const searched = JSON.parse(readFileSync(new URL('./realistic-searched-policy.json', import.meta.url)));
const withFish = d => ({ ...R.p, skills: { ...R.p.skills, fish: { ...R.p.skills.fish, xp: R.p.skills.fish.xp + d } } });

test('realistic account, searched plan: it replays to its recorded finish and beats the empty plan', () => {
  const r = simulate(R.m, R.p, searched.policy, cR);
  assert.equal(r.finishHours, searched.finishHours);
  assert.ok(r.finishHours < simulate(R.m, R.p, pol, cR).finishHours - 100, r.finishHours);
});

test('realistic account, searched plan: Luck and Vigor XP prices keep their sign and size when Δ is halved', () => {
  const keys = ['xp:luck', 'xp:vigor'];
  const full = priceReport(R.m, R.p, searched.policy, cR, keys);
  const half = priceReport(R.m, R.p, searched.policy, cR, keys, { scale: 0.5 });
  stable(full, half, keys);
  assert.ok(full.prices['xp:luck'] > 0 && full.prices['xp:vigor'] > 0, JSON.stringify(full.prices));
});

test('realistic account, searched plan: xp:fish is stable below the farm-track boundary, and the boundary is where Fish catches Vigor', () => {
  // Δ = 1/32 and 1/64 of the brief's (15.6k and 7.8k XP), both under the 28,833 XP boundary
  const a = priceReport(R.m, R.p, searched.policy, cR, ['xp:fish'], { scale: 1 / 32 });
  const b = priceReport(R.m, R.p, searched.policy, cR, ['xp:fish'], { scale: 1 / 64 });
  assert.ok(a.deltas['xp:fish'] < 28833);
  stable(a, b, ['xp:fish']);
  assert.ok(a.prices['xp:fish'] > 0, a.prices['xp:fish']);
  // the step: Fish one XP short of level 26 vs exactly level 26 at the start
  const X26 = R.xpTable.xpForLevel[26], d = X26 - R.p.skills.fish.xp;
  assert.equal(d, 28833);
  const below = simulate(R.m, withFish(d - 1), searched.policy, cR), at = simulate(R.m, withFish(d), searched.policy, cR);
  const farm = res => res.timeline.find(e => e.kind === 'detour' && e.detail.target === 'pet:luck' && e.detail.track).detail.track;
  assert.equal(farm(below), 'skill:vigor');
  assert.equal(farm(at), 'skill:fish');
  assert.ok(at.finishHours - below.finishHours > 500, below.finishHours + ' → ' + at.finishHours);
});
