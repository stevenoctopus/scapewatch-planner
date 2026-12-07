// Task 7f: Treasure Scrolls (Bard) and steps (Discover) make treasure chests; chest loot prices the chest log sections.
// Rules from the game client (src/core/sim/scrolls.js header).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realisticAccount } from './realistic-account.js';
import { initState } from '../src/core/sim/state.js';
import { trackRates } from '../src/core/sim/rates.js';
import { TIERS, scrollChance, scrollStepChance, scrollSteps, chestCompletionXP, bardScrollMaxTier, chestUnlockOneIn, chestSpecialOneIn, chestDToolOneIn, scrollQueue } from '../src/core/sim/scrolls.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);

test('client formulas: scroll tiers, steps, step chance, chest XP and loot odds', () => {
  assert.equal(bardScrollMaxTier(0), 1); assert.equal(bardScrollMaxTier(9), 10); assert.equal(bardScrollMaxTier(10), 10);
  near(scrollChance(0, 0), 1 / 299); near(scrollChance(0, 1), 1 / 299); assert.equal(scrollChance(0, 2), 0);
  near(scrollChance(10, 10), 1 / 308); near(scrollChance(4, 5), 1 / 303); assert.equal(scrollChance(4, 6), 0);
  assert.deepEqual([0, 1, 2, 3, 9, 10].map(scrollSteps), [1, 1, 2, 2, 5, 6]);
  near(scrollStepChance(1), 0.02); near(scrollStepChance(99), 0.1); near(scrollStepChance(120), 0.1); near(scrollStepChance(50), 0.02 + 49 / 98 * 0.08);
  assert.equal(chestCompletionXP(0), 250); assert.equal(chestCompletionXP(10), 2750);
  assert.equal(chestUnlockOneIn(3), 250); assert.equal(chestSpecialOneIn(10), 100); assert.equal(chestDToolOneIn(10, 1), 100); assert.equal(chestDToolOneIn(0, 2), 1500);
});

test('rates: Bard makes scrolls of tier j at successes/h ÷ (297 + scroll tiers); Discover makes steps at successes/h × scrollStepChance', () => {
  const R = realisticAccount();
  for (const lv of [10, 50, 99]) {
    const p = { ...R.p, skills: { ...R.p.skills, bard: { level: lv, xp: R.xpTable.xpForLevel[lv] }, discover: { level: lv, xp: R.xpTable.xpForLevel[lv] } } };
    const tr = trackRates(initState(p, R.m), p, R.m, R.ctx);
    // every tier track (Task 7g2): Bard's scroll tiers 0..min(10, t + 1) of its own tier t, Discover's steps at its
    // own successes and the Discover level
    const ids = s => Object.keys(tr).filter(id => id.startsWith('skill:' + s + ':'));
    assert.equal(ids('bard').length, ids('discover').length);
    assert.ok(ids('bard').length >= 2);
    for (const id of ids('bard')) {
      const b = tr[id].src, top = bardScrollMaxTier(b.tier);
      assert.equal(id, 'skill:bard:t' + b.tier);
      assert.equal(b.scrollsPerHour.length, 11);
      for (let j = 0; j <= 10; j++) near(b.scrollsPerHour[j], j <= top ? b.successPerHour / (297 + top + 1) : 0, 'lv ' + lv + ' ' + id + ' tier ' + j);
    }
    for (const id of ids('discover')) {
      const d = tr[id].src;
      // a successful Discover action rolls the step chance once (a lucky action too: a step is not loot)
      assert.ok(d.successActionsPerHour > 0 && d.successActionsPerHour <= d.successPerHour);
      near(d.stepsPerHour, d.successActionsPerHour * scrollStepChance(lv), 'lv ' + lv + ' ' + id);
    }
    for (const id of ids('fish')) {
      assert.equal(tr[id].src.stepsPerHour, undefined);
      assert.equal(tr[id].src.scrollsPerHour, undefined);
    }
  }
});

// --- the split: chests are the Treasure Scroll queue's at the split (Task 7h), from Bard's scrolls and Discover's steps ---
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { pricedLogKeys, unpricedLogSections, UNPRICED } from '../src/core/sim/drops.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = name => ({ type: 'gathering', activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const adBD = { bard: acts('bard'), discover: acts('discover') };
const ctxBD = { ad: adBD, levers: {}, measured: { goldPerAction: {} } };
// The hand-solved chest LPs below are about the chest flow from one Bard and one Discover track: their activity tables
// hold only the top tier (10, level 99), so each skill has one tier track (Task 7g2: with every tier, the split may
// take a lower Bard or Discover tier where it pays more scrolls or steps per hour).
const top = name => ({ type: 'gathering', activities: acts(name).activities.slice(-1) });
const adTop = { bard: top('bard'), discover: top('discover') };
const ctxTop = { ad: adTop, levers: {}, measured: { goldPerAction: {} } };
const owned = { normal: 1, shiny: 1 };
// Bard and Discover at level 99 (the level cap: no rate moves), every pet owned
const playerBD = (extra = {}) => ({ pets: { bard: owned, discover: owned, allSkills: owned }, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368,
  skills: { bard: { xp: X(99) }, discover: { xp: X(99) } }, ...extra });

test('a missing coin_purse_t0: the finish is the hand-solved queue LP, chests are the queue\'s, limits respected', () => {
  const mC = createModel({ nodes: [], paths: [], encounters: [], items: { coin_purse_t0: { unlockType: 'coin_purse' } }, xpTable, activitiesData: adTop });
  const p = playerBD();
  const st = initState(p, mC);
  assert.deepEqual(pricedLogKeys(mC, st), ['coinPurses:coin_purse_t0']);
  assert.ok(!unpricedLogSections(mC, st).some(n => /chest/i.test(n)) && UNPRICED.chest === undefined);
  const tr = trackRates(st, p, mC, ctxTop);
  const sig = tr['skill:bard:t10'].src.scrollsPerHour[0], del = tr['skill:discover:t10'].src.stepsPerHour, xD = tr['skill:discover:t10'].xp.discover;
  // T0 chest: 1 loot roll, coin purse 1/100 → C = 100 chests (expected, Ruling AR). Bard at 99 (activity tier 10) makes scrolls of every
  // tier 0..10 at the same rate σ (A of each in the stretch), and the Treasure Scroll queue (Task 7h) gives every held
  // scroll the same steps: with K the steps a held tier gets, tier t finishes min(A, K/s_t) chests and takes
  // min(s_t A, K) steps. The purse needs min(A, K) ≥ C, so the cheapest is A = K = C: C/σ Bard hours and 11 C/δ
  // Discover hours (every tier full at the boundary; the relaxation of Task 7f sent every step to tier 0: C/δ).
  const C = 100;
  const r0 = simulate(mC, p, { detours: [], levers: [] }, { ...ctxTop, goals: {}, log: true });
  near(r0.partialFinishHours, C / sig + 11 * C / del, 'finish, no goal');
  // the plan held and then farmed out (Task AR fix 1, item 4): one entry at a constant chest rate, and the farm of a
  // chest entry is its tier's best split for chests alone, which is this plan's split. So the expected finish is the
  // entry's true mean, C chests at C / T an hour: the row time.
  near(r0.expected.hours, r0.partialFinishHours, 'the purse farmed on its tier\'s chest split');
  near(r0.expected.tail, Math.exp(-1) * r0.partialFinishHours, 'missing at T with chance 1/e, then a full wait');
  // with a Discover goal (Discover XP from every chest opened) the split is the LP's with the queue's chests
  const G = 3 * (C / del) * xD;
  const splits = [];
  const r = simulate(mC, p, { detours: [], levers: [] }, { ...ctxTop, goals: { discover: X(99) + G }, log: true }, { onSplit: (t, sh, pr, info) => splits.push({ t, sh, pr, info }) });
  assert.ok(r.partialFinishHours > 0 && r.partialFinishHours < r0.partialFinishHours + G / xD);
  for (const s of splits) {
    assert.equal(s.info.converged, true);
    const a = TIERS.map(t => (s.sh['skill:bard:t10'] || 0) * tr['skill:bard:t10'].src.scrollsPerHour[t]);
    const q = scrollQueue({ a, D: (s.sh['skill:discover:t10'] || 0) * del, r: 0, B: 1 });
    for (const t of TIERS) near(s.pr['t' + String(t).padStart(2, '0')] || 0, q.c[t], 'tier ' + t);
  }
  // limits: chests ≤ scrolls made, steps used ≤ steps made, on every split
  for (const s of splits) for (const [col, v] of Object.entries(s.pr)) {
    const t = +col.slice(1);
    assert.ok(v <= (s.sh['skill:bard:t10'] || 0) * tr['skill:bard:t10'].src.scrollsPerHour[t] * (1 + 1e-12) + 1e-15, col);
  }
  for (const s of splits) {
    const steps = Object.entries(s.pr).reduce((a, [col, v]) => a + v * scrollSteps(+col.slice(1)), 0);
    assert.ok(steps <= (s.sh['skill:discover:t10'] || 0) * del * (1 + 1e-12) + 1e-15);
  }
  assert.ok(r.timeline.some(e => e.kind === 'own' && e.detail.key === 'coinPurses:coin_purse_t0'));
  assert.ok(r.unknown.some(u => /^unmodelled: scroll steps completed in passing by ordinary travel/.test(u)), JSON.stringify(r.unknown));
  // the client-silent choices are noted once each, only because chests are made (no extender/reducer here)
  for (const re of [/Discover steps land uniformly on held scrolls/, /holding limit.*lost/, /lucky Discover action rolls.*once.*Plunder/, /XP bonus on chest/])
    assert.equal(r.unknown.filter(u => u.startsWith('unmodelled:') && re.test(u)).length, 1, String(re));
  assert.ok(!r.unknown.some(u => /family stages/.test(u)));
  assert.ok(!r0.unknown.some(u => /family stages/.test(u)) && r0.unknown.some(u => /uniformly on held scrolls/.test(u)));
  // with no Discover track (no activity data) and travel unmeasured no chest can be made: the purse blocks with its reason
  const r2 = simulate(mC, p, { detours: [], levers: [] }, { ...ctxTop, ad: { bard: adTop.bard }, goals: {}, log: true });
  assert.equal(r2.finishHours, null);
  assert.ok(r2.excluded.some(e => e.startsWith('log coinPurses:coin_purse_t0: no known track drops it')), JSON.stringify(r2.excluded));
});

import { dropRates } from '../src/core/sim/drops.js';
const chestItems = () => {
  const items = {};
  for (let t = 0; t <= 10; t++) {
    for (const f of ['enchanted_compass', 'coin_purse', 'looters_sack', 'wayfarer_wrap']) items[f + '_t' + t] = { unlockType: f === 'coin_purse' ? 'coin_purse' : f === 'looters_sack' ? 'looters_sack' : undefined };
    items['scroll_t' + t] = {}; items['treasure_chest_t' + t] = {};
  }
  for (const k of ['t1', 't2', 't3', 't4', 't5', 'c']) { items['extender_' + k] = {}; items['reducer_' + k] = {}; }
  items.barding_notes = {};
  items.enchanted_lantern_d1 = { unlockType: 'tool', unlockSkill: 'all_skills', dtool: 1 };
  items.enchanted_salve_d1 = { unlockType: 'tool', unlockSkill: 'life', dtool: 1 };
  items.enchanted_pickaxe_d1 = { unlockType: 'tool', unlockSkill: 'mine', dtool: 1 };
  return items;
};

test('chest loot per chest: own tier unlocks at rolls/(100+50t), the lowest missing extender/reducer the tier reaches, D tools lantern last', () => {
  const mC = createModel({ nodes: [], paths: [], encounters: [], items: chestItems(), xpTable, activitiesData: adBD });
  // extender_t1 owned (by its log entry), so the family's next is extender_t2 (index 1, needs a T2+ chest)
  const p = playerBD({ collections: { chest_t0: { extender_t1: true } } });
  const st = initState(p, mC);
  const rate = (chests, key) => { const d = dropRates(st, p, mC, {}, {}, { chests }).find(x => x.key === key); return d ? d.perHour : 0; };
  // a T0 chest (1 roll): its unlocks at 1/100, its first-chest entry, reducer_t1 at 1/300, but not extender_t2
  near(rate({ 0: 1 }, 'coinPurses:coin_purse_t0'), 1 / 100);
  const nts = []; dropRates(st, p, mC, {}, {}, { chests: { 4: 1 }, notes: nts });
  // (Ruling AR: sequential stages add their expected arrivals exactly, so the "stages add their medians" note is gone)
  assert.ok(!nts.some(u => /family stages/.test(u)));
  const nts0 = []; dropRates(st, p, mC, {}, {}, { chests: { 1: 1 }, notes: nts0 });
  assert.ok(!nts0.some(u => /family stages/.test(u)), 'odd tier: no family');
  near(rate({ 0: 1 }, 'log:chest_t0:enchanted_compass_t0'), 1 / 100);
  near(rate({ 0: 1 }, 'log:skilling_gather:treasure_chest_t0'), 1);
  near(rate({ 0: 1 }, 'log:chest_t0:reducer_t1'), 1 / 300);
  assert.equal(rate({ 0: 1 }, 'log:chest_t2:extender_t2'), 0);
  // a T1 chest (odd tier): no specials at all; a T4 chest (3 rolls) reaches extender_t2 at 3/220 (lowest missing first)
  assert.equal(rate({ 1: 1 }, 'log:chest_t0:reducer_t1'), 0);
  near(rate({ 4: 1 }, 'log:chest_t2:extender_t2'), 3 / 220);
  near(rate({ 4: 1 }, 'log:chest_t0:reducer_t1'), 3 / 220);
  assert.equal(rate({ 4: 1 }, 'log:chest_t4:extender_t3'), 0);
  near(rate({ 4: 2 }, 'lootersSacks:looters_sack_t4'), 2 * 3 / 300);
  // D1: one missing-only group, lantern last (half weight)
  const g = dropRates(st, p, mC, {}, {}, { chests: { 10: 1 } }).find(x => x.key === 'group:chest_d1');
  assert.deepEqual(g.keys, ['tools:enchanted_pickaxe_d1', 'tools:enchanted_salve_d1', 'tools:enchanted_lantern_d1']);
  near(g.perHour, 6 / 100);
  // Discover XP from chests rolls Discover's pets like any XP (Ruling X)
  const q = playerBD({ pets: { bard: owned, discover: { normal: 0, shiny: 1 }, allSkills: owned } });
  const dq = dropRates(initState(q, mC), q, mC, {}, {}, { chests: { 3: 2 } }).find(x => x.key === 'pet:discover');
  near(dq.perHour, 2 * 1000 / 1e7);
});

test('Bard rolls the first scroll of each tier it reaches; Barding Notes are certain once Bard has time', () => {
  const mC = createModel({ nodes: [], paths: [], encounters: [], items: chestItems(), xpTable, activitiesData: adBD });
  const p = { ...playerBD(), skills: { bard: { xp: X(30) }, discover: { xp: X(5) } } };
  const st = initState(p, mC);
  const tr = trackRates(st, p, mC, ctxBD);
  const b = tr['skill:bard:t3'].src;
  assert.equal(b.tier, 3);
  const d = dropRates(st, p, mC, { 'skill:bard:t3': 0.5 }, tr);
  for (let j = 0; j <= 10; j++) {
    const e = d.find(x => x.key === 'log:skilling_gather:scroll_t' + j);
    if (j <= 4) near(e.perHour, 0.5 * b.successPerHour / (297 + 5), 'tier ' + j); else assert.equal(e, undefined, 'tier ' + j);
  }
  assert.ok(d.some(x => x.key === 'log:skilling_gather:barding_notes' && x.instant));
  // every chest entry and scroll entry is gated
  const keys = pricedLogKeys(mC, st);
  for (const k of ['log:skilling_gather:scroll_t10', 'log:skilling_gather:treasure_chest_t10', 'log:chest_t10:reducer_c', 'tools:enchanted_lantern_d1', 'log:skilling_gather:barding_notes']) assert.ok(keys.includes(k), k);
});

test('the reducer family fills from its lowest tier: reducer_t2 opens when reducer_t1 lands; the finish is the two stages', () => {
  const items = { reducer_t1: {}, reducer_t2: {} };
  const mC = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: adTop });
  const p = playerBD();
  assert.deepEqual(pricedLogKeys(mC, initState(p, mC)), ['log:chest_t0:reducer_t1', 'log:chest_t2:reducer_t2']);
  const splits = [];
  const r = simulate(mC, p, { detours: [], levers: [] }, { ...ctxTop, goals: {}, log: true }, { onSplit: (t, sh, pr) => splits.push({ t, sh, pr }) });
  const t1 = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'log:chest_t0:reducer_t1').t;
  const t2 = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'log:chest_t2:reducer_t2').t;
  assert.ok(t1 > 0 && t2 > t1 && r.partialFinishHours === t2, t1 + ' ' + t2);
  // Each stage is a fresh first hit (Λ from 0 to 1, its expected arrival; the stages add exactly, Ruling AR). Bard at 99 makes A scrolls of every tier, and the queue
  // (Task 7h) gives every held tier the same steps K: tier t finishes min(A, K/s_t) chests from min(s_t A, K) steps,
  // and an even tier t ≥ 2i serves stage i at s_t/(300 − 20t) per chest. Hours and hits are homogeneous in (A, K), and
  // linear between the kinks K = s_j A, so per Bard hour (A = σ) the best stage hours per hit is the best over k = K/A
  // in {1, …, 6}: (1 + σ Σ_t min(s_t, k)/δ) / (σ Σ_{even t ≥ 2i} min(1, k/s_t) s_t/(300 − 20t)).
  const tr = trackRates(initState(p, mC), p, mC, ctxTop);
  const sig = tr['skill:bard:t10'].src.scrollsPerHour[10], del = tr['skill:discover:t10'].src.stepsPerHour;
  const bestFrom = (lo, sig, del) => {
    let best = Infinity;
    for (let k = 1; k <= 6; k++) {
      const hours = 1 + sig * TIERS.reduce((a, t) => a + Math.min(scrollSteps(t), k), 0) / del;
      const hits = sig * TIERS.filter(t => t % 2 === 0 && t >= lo).reduce((a, t) => a + Math.min(1, k / scrollSteps(t)) * scrollSteps(t) / (300 - 20 * t), 0);
      best = Math.min(best, hours / hits);
    }
    return best;
  };
  assert.ok(bestFrom(2, sig, del) > bestFrom(0, sig, del), 'the T0 chests helped stage 1');
  // stage 2 runs at the rates after reducer_t1 (one more log entry: the collector share)
  const p2 = { ...p, collectionsCount: p.collectionsCount + 1, collections: { chest_t0: { reducer_t1: true } } };
  const tr2 = trackRates(initState(p2, mC), p2, mC, ctxTop);
  near(t1, bestFrom(0, sig, del)); near(t2 - t1, bestFrom(2, tr2['skill:bard:t10'].src.scrollsPerHour[10], tr2['skill:discover:t10'].src.stepsPerHour));
});
