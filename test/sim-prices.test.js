import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { initState } from '../src/core/sim/state.js';
import { prices, priceReport } from '../src/core/sim/prices.js';
import { searchPlan } from '../src/core/sim/optimize.js';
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
// Brew's capes are held already: with lucky tasks from the game's task figures (fix round 1) Luck takes long enough
// that Brew would reach its trimmed cape (a log entry) before the finish, and its XP would then be worth something.
const p = { ...base, capes: { brew: { skillCape: true, trimmedCape: true } }, skills: { brew: { xp: X(99) + 1 }, fish: { xp: X(99) + 1 }, luck: { xp: X(50) } } };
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
  // Task 7e: no sign pinned here. Under the joint split (Ruling AA) more starting Fish XP lets Fish, not Vigor, take the
  // split's spare hours early on (the split is myopic about rates that rise with levels), so on the empty plan this
  // price is a step of about −190 h; the searched plan's train detours are what fix such orders
  assert.ok(typeof r.prices['xp:fish'] === 'number' && Number.isFinite(r.prices['xp:fish']), r.prices['xp:fish']);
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

// Prices under the searched plan (Task 6b). The policy is searchPlan's converged result for cR (seed 1), stored in
// test/realistic-searched-policy.json because the search takes ~65 minutes; `node scripts/regen-searched-policy.mjs`
// reruns it and rewrites the file. Rerun it when a change to simulate, allocate or optimize moves the replay below.
//
// Residual instability, and why it is not a tie: a farm detour runs on whichever track drops its target fastest *now*
// (simulate.js farmTrack). The stored plan farms the Luck pet early on, and on the base account that farm runs on the
// best Luck XP track, a skill other than Fish (Vigor when this was written, levelled by a Vigor-pet farm before it).
// With enough extra starting Fish XP, Fish starts at that skill's level and pays at least as much Luck XP per hour (an
// exact tie goes to the first id, 'skill:fish'), so from exactly that XP on the farm runs on Fish instead and the
// finish moves by a step (Vigor's action-time cut is lost). That is the farm's one-step-greedy track choice, which a
// fixed policy keeps when the account changes, not an LP tie (allocate's ties are canonical now). The XP prices of the
// 14 skilling skills use Δ = 1% of the need (~500k here) and its halvings, all past such a boundary, so each is a
// constant step / Δ (it doubles when Δ halves). Below the boundary they are smooth; the stable keys are checked.
const searched = JSON.parse(readFileSync(new URL('./realistic-searched-policy.json', import.meta.url)));
const withFish = d => ({ ...R.p, skills: { ...R.p.skills, fish: { ...R.p.skills.fish, xp: R.p.skills.fish.xp + d } } });
const levelAt = xp => { let l = 1; while (R.xpTable.xpForLevel[l + 1] != null && xp >= R.xpTable.xpForLevel[l + 1]) l++; return l; };
const farmStart = (res, target) => res.timeline.find(e => e.kind === 'detour' && e.detail.target === target && e.detail.kind === 'farm' && e.detail.track);

// The farm-track boundary, read off the base run: the pet:luck farm's track T (a skill track other than Fish) and start
// t, T's skill level L at t, and the extra starting Fish XP that puts Fish at level L (Fish's track then ties T's).
// null (with the reason) when the stored plan has no such farm.
let boundaryMemo;
function boundary() {
  if (boundaryMemo) return boundaryMemo;
  const base = simulate(R.m, R.p, searched.policy, cR);
  const f = farmStart(base, 'pet:luck');
  if (!f) return (boundaryMemo = { skip: 'the stored plan has no pet:luck farm detour' });
  const track = f.detail.track, t = f.t;
  if (!track.startsWith('skill:') || track === 'skill:fish') return (boundaryMemo = { skip: 'the pet:luck farm runs on ' + track + ', not a skill track other than Fish' });
  const skill = track.slice('skill:'.length);
  let level = levelAt(R.p.skills[skill].xp);
  for (const e of base.timeline) if (e.t <= t && e.kind === 'level' && e.detail.skill === skill) level = e.detail.level;
  if (base.timeline.some(e => e.t <= t && e.kind === 'level' && e.detail.skill === 'fish')) return (boundaryMemo = { skip: 'Fish levels before the pet:luck farm starts' });
  const d = R.xpTable.xpForLevel[level] - R.p.skills.fish.xp;
  if (!(d > 0)) return (boundaryMemo = { skip: 'Fish already starts at ' + skill + "'s level " + level });
  return (boundaryMemo = { track, t, skill, level, d });
}

// The stored policy above is a fixed policy for the price tests below; its finish moves whenever the model improves, so
// no test pins it. What must hold whatever the model: a search seeded with the empty plan never returns a plan that is
// slower than it, and the plan it returns replays to the finish it reports (the search is deterministic for a seed).
test('realistic account, a capped search: never worse than the empty plan, and its plan replays to its reported finish', () => {
  const empty = simulate(R.m, R.p, pol, cR).finishHours;
  const res = searchPlan(R.m, R.p, cR, { seed: 1, maxCandidates: 4, budgetMs: 1e9 });
  const replay = simulate(R.m, R.p, res.policy, cR).finishHours;
  assert.ok(res.result.finishHours <= empty * (1 + 1e-12), res.result.finishHours + ' vs empty ' + empty);
  assert.ok(Math.abs(replay - res.result.finishHours) <= 1e-9 * res.result.finishHours, replay + ' vs reported ' + res.result.finishHours);
});

test('realistic account, searched plan: Luck and Vigor XP prices keep their sign and size when Δ is halved', () => {
  const keys = ['xp:luck', 'xp:vigor'];
  const full = priceReport(R.m, R.p, searched.policy, cR, keys);
  const half = priceReport(R.m, R.p, searched.policy, cR, keys, { scale: 0.5 });
  stable(full, half, keys);
  assert.ok(full.prices['xp:luck'] > 0 && full.prices['xp:vigor'] > 0, JSON.stringify(full.prices));
});

test('realistic account, searched plan: xp:fish is stable below the farm-track boundary, and the boundary is where Fish catches the farm track', t => {
  const B = boundary();
  if (B.skip) { t.skip(B.skip); return; }
  t.diagnostic(`pet:luck farm on ${B.track} (level ${B.level}) from ${B.t} h; boundary at +${B.d} Fish XP`);
  // the step: Fish one XP short of level L vs exactly level L at the start
  const below = simulate(R.m, withFish(B.d - 1), searched.policy, cR), at = simulate(R.m, withFish(B.d), searched.policy, cR);
  assert.equal(farmStart(below, 'pet:luck').detail.track, B.track);
  assert.equal(farmStart(at, 'pet:luck').detail.track, 'skill:fish');
  assert.ok(at.finishHours > below.finishHours, below.finishHours + ' → ' + at.finishHours);
  // the two largest power-of-two fractions of the brief's Δ that lie under the boundary give a stable price
  const full = priceReport(R.m, R.p, searched.policy, cR, ['xp:fish']).deltas['xp:fish'];
  let scale = 1;
  while (full * scale >= B.d) scale /= 2;
  const a = priceReport(R.m, R.p, searched.policy, cR, ['xp:fish'], { scale });
  const b = priceReport(R.m, R.p, searched.policy, cR, ['xp:fish'], { scale: scale / 2 });
  assert.ok(a.deltas['xp:fish'] < B.d);
  stable(a, b, ['xp:fish']);
  assert.ok(a.prices['xp:fish'] > 0, a.prices['xp:fish']);
});
