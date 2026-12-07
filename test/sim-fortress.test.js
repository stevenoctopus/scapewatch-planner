// Task 7a: the Fortress in the simulator. The fortify track is the exact run model's best run (core/fortress.js), and
// its log entries are priced from that run: band rares as missing-only groups (Poisson-median arrivals), Banners and
// Ledgers at once when the run reaches them, anything it can't reach unpriced with a note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, fortressModelled } from '../src/core/sim/rates.js';
import { dropRates, UNPRICED, poissonAtLeast, poissonMedian, fortressUnreached } from '../src/core/sim/drops.js';
import { allocate } from '../src/core/sim/allocate.js';
import { simulate } from '../src/core/sim/simulate.js';
import { rareChance } from '../src/core/fortress.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);
const ROLE = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew'];

// Fortress log items: six T1 rares and two each of T2 and T3 (spices: nothing in skilling reads them, so owning one
// leaves the run as it is), two Banners and two Ledgers.
const items = {};
for (const x of ['a', 'b', 'c', 'd', 'e', 'f']) items['spice_' + x + '_t1'] = { unlockType: 'spice', gauntletRareTier: 't1' };
for (const x of ['a', 'b']) { items['spice_' + x + '_t2'] = { unlockType: 'spice', gauntletRareTier: 't2' }; items['spice_' + x + '_t3'] = { unlockType: 'spice', gauntletRareTier: 't3' }; }
for (const k of ['t1', 't2']) { items['gauntlet_banner_' + k] = { unlockType: 'banner', tier: 0 }; items['gauntlet_ledger_' + k] = { unlockType: 'ledger', tier: 0 }; }
const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: {} });
const cal = { steps: { you: 10, clone: 9 }, bag: 28, rare: null, xpBonus: 0, xpCheck: null, measured: true };
// collectionsTotal 0: no collector share, so new log entries leave every rate as it is
const player = (L, extra = {}) => ({
  pets: {}, capes: {}, unlocks: {}, collectionsCount: 0, collectionsTotal: 0,
  skills: { ...Object.fromEntries(ROLE.map(s => [s, { xp: X(L) }])), fortify: { xp: 0 } }, ...extra,
});
const ctxF = { ad: {}, levers: {}, measured: {}, fortressCal: cal };

test('fortify track: the best run of the exact model, Fortify XP only', () => {
  const p = player(10);
  const st = initState(p, m);
  const pp = toPlayer(st, p);
  const t = trackRates(st, p, m, ctxF).fortify;
  const best = m.fortress.best(pp, { ...cal, xpBonus: m.skilling.xpBonus(pp, 'fortify') }).xp;
  assert.equal(t.known, true);
  assert.deepEqual(t.xp, { fortify: best.xpPerHour });
  assert.equal(t.luckXp, 0);
  assert.equal(t.gold, 0);
  assert.deepEqual(t.drops, []);
  assert.equal(t.src.kind, 'fortress');
  for (const k of ['seconds', 'waves', 'deposits', 'rareShare', 'banners', 'ledgers', 'role']) assert.equal(t.src[k], best[k], k);
  assert.deepEqual(t.src.clears, best.clears);
  assert.equal(t.src.runsPerHour, 3600 / best.seconds);
  // the uncached path gives the same track
  assert.deepStrictEqual(trackRates(st, p, m, ctxF, { nocache: true }).fortify, t);
  // the XP bonus is the simulated player's own: a Fortify pet raises it
  const pet = player(10, { pets: { fortify: { normal: 1, shiny: 0 } } });
  const sp = initState(pet, m), ppp = toPlayer(sp, pet);
  const bonus = m.skilling.xpBonus(ppp, 'fortify');
  assert.ok(bonus > 0);
  assert.equal(trackRates(sp, pet, m, ctxF).fortify.xp.fortify, m.fortress.best(ppp, { ...cal, xpBonus: bonus }).xp.xpPerHour);
});

test('fortify with no lobby seen: unknown, and blocking for a Fortify goal', () => {
  const p = player(10);
  const unseen = { ...ctxF, fortressCal: { ...cal, measured: false } };
  const st = initState(p, m);
  assert.deepEqual(trackRates(st, p, m, unseen).fortify, { known: false, missing: 'fortify: open the Fortress lobby once' });
  assert.deepEqual(trackRates(st, p, m, { ...ctxF, fortressCal: undefined }).fortify, { known: false, missing: 'fortify: open the Fortress lobby once' });
  assert.equal(fortressModelled(m, unseen), false);
  const r = simulate(m, p, {}, { ...unseen, goals: { fortify: 1000 }, log: true });
  assert.equal(r.finishHours, null);
  assert.ok(r.blocking.includes('fortify: open the Fortress lobby once'), JSON.stringify(r.blocking));
  // the Fortress log can't be priced either
  assert.ok(r.excluded.includes(UNPRICED.fortress), JSON.stringify(r.excluded));
});

test('raid time is exclusive with tasks: the fortify share and the task shares add up to 1', () => {
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  const ad = { fish: { type: 'gathering', activities: TL.map((level, tier) => ({ id: 'f' + tier, tier, level, successXP: 10 + tier })) } };
  const mA = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const p = player(10);
  const st = initState(p, mA);
  const tracks = trackRates(st, p, mA, { ...ctxF, ad });
  assert.ok(tracks.fortify.known && tracks['skill:fish'].known);
  const a = allocate(tracks, { xp: { fish: 1e5, fortify: 1e5 }, luck: 0, gold: 0 });
  assert.ok(a.shares.fortify > 0 && a.shares['skill:fish'] > 0, JSON.stringify(a.shares));
  const sum = Object.values(a.shares).reduce((x, y) => x + y, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, 'shares add up to ' + sum);
  // both finish together at the LP's finish: an hour of the Fortress is an hour with no task
  assert.ok(rel(1e5 / (a.shares.fortify * tracks.fortify.xp.fortify), a.finish) < 1e-9);
  assert.ok(rel(1e5 / (a.shares['skill:fish'] * tracks['skill:fish'].xp.fish), a.finish) < 1e-9);
});

test('poissonMedian: P(Poisson(Λ_j) ≥ j) = 1/2, and j = 1 is ln 2', () => {
  assert.equal(poissonMedian(1), Math.LN2);
  assert.ok(Math.abs(poissonAtLeast(1, 0.3) - (1 - Math.exp(-0.3))) < 1e-15);
  for (let j = 1; j <= 40; j++) {
    const L = poissonMedian(j);
    assert.ok(L > j - 1 && L < j, j + ': ' + L);
    assert.ok(Math.abs(poissonAtLeast(j, L) - 0.5) < 1e-12, j + ': ' + poissonAtLeast(j, L));
  }
  // the medians of Gamma(2, 1) and Gamma(3, 1)
  assert.ok(Math.abs(poissonMedian(2) - 1.6783469900166608) < 1e-12, poissonMedian(2));
  assert.ok(Math.abs(poissonMedian(3) - 2.6740603137235640) < 1e-12, poissonMedian(3));
});

test('band rares: the j-th missing item arrives when the band hits reach the Poisson median of j (missing-only rolls)', () => {
  // you own 2 of the 6 T1 rares: the third arrives at the first hit's median (ln 2), and so on
  const p = player(10, { unlocks: { spices: { spice_a_t1: true, spice_b_t1: true } } });
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctxF).fortify;
  assert.ok(t.src.waves < 21, 'the run stays in band T1: ' + t.src.waves);
  const perRun = t.src.clears.reduce((a, w) => a + rareChance(w, 0, null), 0);
  const H = perRun * 3600 / t.src.seconds; // band T1 hits per hour on the Fortress full time
  // dropRates: one group of the missing T1 items, in id order, at H × share
  const d = dropRates(st, p, m, { fortify: 0.5 }, { fortify: t });
  const g = d.find(x => x.key === 'group:fortress:t1');
  assert.deepEqual(g.keys, ['spices:spice_c_t1', 'spices:spice_d_t1', 'spices:spice_e_t1', 'spices:spice_f_t1']);
  assert.ok(rel(g.perHour, 0.5 * H) < 1e-12);
  assert.ok(!d.some(x => x.key.startsWith('spices:')), 'no single-item entries for band items');
  // the simulation: Fortify alone, a goal far enough for all four
  const goal = Math.ceil(poissonMedian(4) / H * t.xp.fortify * 1.5);
  const r = simulate(m, p, {}, { ...ctxF, goals: { fortify: goal } });
  assert.ok(r.finishHours > 0, JSON.stringify(r.blocking));
  const owns = r.timeline.filter(e => e.kind === 'own' && e.detail.key.startsWith('spices:') && e.detail.key.endsWith('_t1'));
  assert.deepEqual(owns.map(e => e.detail.key), g.keys);
  owns.forEach((e, i) => assert.ok(rel(e.t * H, poissonMedian(i + 1)) < 1e-9, (i + 1) + ': ' + e.t * H + ' vs ' + poissonMedian(i + 1)));
  // an account with none of the six: six arrivals, the first still at ln 2
  const p0 = player(10);
  const r0 = simulate(m, p0, {}, { ...ctxF, goals: { fortify: Math.ceil(poissonMedian(6) / H * t.xp.fortify * 1.2) } });
  const o0 = r0.timeline.filter(e => e.kind === 'own' && e.detail.key.endsWith('_t1'));
  assert.equal(o0.length, 6);
  o0.forEach((e, i) => assert.ok(rel(e.t * H, poissonMedian(i + 1)) < 1e-9, (i + 1) + ''));
});

test('Banners and Ledgers the best run reaches are owned at the first share > 0; the rest stay unpriced with a note', () => {
  const p = player(50);
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctxF).fortify;
  // the run at these levels: past wave 20 (Banner T1) and 800 points (Ledger T1), short of wave 40 and 2,850 points
  assert.ok(t.src.waves >= 20 && t.src.waves < 40 && t.src.deposits >= 800 && t.src.deposits < 2850, JSON.stringify([t.src.waves, t.src.deposits]));
  const d = dropRates(st, p, m, { fortify: 0.01 }, { fortify: t });
  assert.deepEqual(d.filter(x => x.instant).map(x => x.key).sort(), ['banners:gauntlet_banner_t1', 'ledgers:gauntlet_ledger_t1']);
  assert.equal(dropRates(st, p, m, { fortify: 0 }, { fortify: t }).length, 0, 'no time on the Fortress, nothing');
  const r = simulate(m, p, {}, { ...ctxF, goals: { fortify: 1000 }, log: true });
  const at = k => (r.timeline.find(e => e.kind === 'own' && e.detail.key === k) || {}).t;
  assert.equal(at('banners:gauntlet_banner_t1'), 0);
  assert.equal(at('ledgers:gauntlet_ledger_t1'), 0);
  assert.equal(at('banners:gauntlet_banner_t2'), undefined);
  // owning those cuts action times (milestones), so the final run is what the notes are read from
  const fin = trackRates(initState({ ...p, unlocks: { banners: { gauntlet_banner_t1: true }, ledgers: { gauntlet_ledger_t1: true } } }, m), { ...p, unlocks: { banners: { gauntlet_banner_t1: true }, ledgers: { gauntlet_ledger_t1: true } } }, m, ctxF).fortify.src;
  assert.ok(fin.waves < 40 && fin.deposits < 2850 && fin.waves < 41, JSON.stringify([fin.waves, fin.deposits]));
  for (const n of ['fortress: banner t2 needs wave 40', 'fortress: ledger t2 needs 2850 deposited by you in one run', 'fortress: band t3 needs wave 41']) {
    assert.ok(r.excluded.includes(n) && r.blocking.includes(n), n + ' in ' + JSON.stringify(r.excluded));
  }
  assert.ok(!r.excluded.includes(UNPRICED.fortress), 'the Fortress is priced entry by entry');
  assert.ok(!r.excluded.some(n => n.includes('band t1') || n.includes('band t2')), JSON.stringify(r.excluded));
  assert.equal(r.finishHours, null);
  assert.ok(r.partialFinishHours > 0);
});

test('fortressUnreached: what a run reaches is priced, what it does not is named, and a deeper run prices more', () => {
  const p = player(10);
  const st = initState(p, m);
  const shallow = trackRates(st, p, m, ctxF).fortify;
  const p2 = player(50), st2 = initState(p2, m);
  const deep = trackRates(st2, p2, m, ctxF).fortify;
  const a = fortressUnreached(m, st, shallow), b = fortressUnreached(m, st, deep);
  assert.ok(a.includes('fortress: band t2 needs wave 21') && a.includes('fortress: banner t1 needs wave 20') && a.includes('fortress: ledger t1 needs 800 deposited by you in one run'), JSON.stringify(a));
  assert.ok(!b.includes('fortress: band t2 needs wave 21') && !b.includes('fortress: banner t1 needs wave 20') && !b.includes('fortress: ledger t1 needs 800 deposited by you in one run'), JSON.stringify(b));
  // owned entries need nothing
  const own = player(10, { unlocks: { spices: { spice_a_t2: true, spice_b_t2: true } } });
  assert.ok(!fortressUnreached(m, initState(own, m), shallow).includes('fortress: band t2 needs wave 21'));
  // under 5% of the deposits there are no rare rolls at all
  const low = { ...shallow, src: { ...shallow.src, rareShare: 0.04 } };
  assert.ok(fortressUnreached(m, st, low).includes("fortress: rares need over 5% of the team's deposits"));
  assert.ok(!dropRates(st, p, m, { fortify: 1 }, { fortify: low }).some(x => x.group));
});

test('D tools: a hit gives a D tool you lack, one missing-only group per kind (shared with the Fortress bands)', () => {
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  const tools = { d1_b: { unlockType: 'tool', unlockSkill: 'fish', dtool: 1 }, d1_a: { unlockType: 'tool', unlockSkill: 'mine', dtool: 1 }, d1_c: { unlockType: 'tool', unlockSkill: 'cook', dtool: 1 }, d2_a: { unlockType: 'tool', unlockSkill: 'farm', dtool: 2 } };
  const ad = { discover: { type: 'gathering', activities: TL.map((level, tier) => ({ id: 'd' + tier, tier, level, successXP: 10 + tier })) } };
  const mD = createModel({ nodes: [], paths: [], encounters: [], items: tools, xpTable, activitiesData: ad });
  const p = { pets: {}, capes: {}, unlocks: { tools: { d1_c: true } }, collectionsCount: 0, collectionsTotal: 0, skills: { discover: { xp: X(20) } } };
  const st = initState(p, mD);
  const tr = trackRates(st, p, mD, { ad, levers: {}, measured: {} });
  const src = tr['skill:discover'].src;
  const d = dropRates(st, p, mD, { 'skill:discover': 1 }, tr);
  const rolls = src.successPerHour * Math.ceil((src.tier + 1) / 2);
  const g1 = d.find(x => x.key === 'group:dtool1'), g2 = d.find(x => x.key === 'group:dtool2');
  assert.deepEqual(g1.keys, ['tools:d1_a', 'tools:d1_b']);
  assert.ok(rel(g1.perHour, rolls / (300 - 20 * src.tier)) < 1e-12);
  assert.deepEqual(g2.keys, ['tools:d2_a']);
  assert.ok(rel(g2.perHour, rolls / (1500 - 100 * src.tier)) < 1e-12);
  assert.ok(!d.some(x => x.key.startsWith('tools:d')), 'no single-item entries for D tools');
});
