// Task 7i (Ruling AF): material flow for the processing tracks. A processing tier track 'skill:<s>:t<k>' uses one
// tier-matched raw per successful action (less material save) and makes the processed item (a lucky action 2x); its
// Scrap variant 'skill:<s>:t<k>:scrap' pays half XP and uses and makes nothing. Gathering tracks make their raws. The
// split's LP holds the raws to what is made plus the bank stock; the simulation carries the stock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, materialStock, rawPool, madePool, PROCESS_PAIRS, gameTaskSize } from '../src/core/sim/rates.js';
import { allocate } from '../src/core/sim/allocate.js';
import { dropRates } from '../src/core/sim/drops.js';
import { simulate, stockAfter, overdrawText } from '../src/core/sim/simulate.js';
import { luckChanceFor } from '../src/core/rules.js';
import { realisticAccount } from './realistic-account.js';

const near = (a, b, msg, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { mine: acts('mine', 'gathering'), smith: acts('smith', 'processing'), fish: acts('fish', 'gathering'), cook: acts('cook', 'processing') };
const o = { normal: 1, shiny: 1 };
const empty = { detours: [], levers: [] };
const model = () => createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
// every pet owned, collector share 0: no rate moves when an entry lands
const player = (skills, bank) => ({ pets: { ...Object.fromEntries(Object.keys(skills).map(s => [s, o])), allSkills: o }, capes: {}, unlocks: {},
  skills: Object.fromEntries(Object.entries(skills).map(([s, l]) => [s, { xp: X(l) }])), ...(bank ? { bank } : {}) });

// the figures of a tier (rates.js header): normal and lucky task of the default size, mixed at the lucky chance
// the game's task size (rates.js gameTaskSize: the default + 6 per 100 total level)
const SZ = (s, a, pp) => gameTaskSize(s, a.id, Object.values(pp.skills).reduce((t, v) => t + (v.level || 0), 0), null);
function figures(m, pp, s, a, size, extra = {}) {
  const task = { skill: s, activityId: a.id, quantity: size, ...extra }, opt = { req: a.level, successXP: a.successXP };
  const n = m.skilling.taskRates(pp, task, opt), l = m.skilling.taskRates(pp, { ...task, lucky: true }, opt);
  const c = luckChanceFor(pp, 0, false, s, m.items);
  const perH = 3600 / ((1 - c) * n.seconds + c * l.seconds);
  return { n, l, c, perH, xp: ((1 - c) * n.xp + c * l.xp) * perH, luckXp: c * l.xp * perH };
}

test('processing tiers: a real-input track and a Scrap variant; gathering tiers make their raws', () => {
  const m = model(), p = player({ mine: 45, smith: 32, fish: 20, cook: 20 });
  const st = initState(p, m), pp = toPlayer(st, p);
  assert.deepEqual(PROCESS_PAIRS, { cook: 'fish', smith: 'mine', craft: 'forage', imbue: 'invoke', brew: 'farm' });
  for (const nocache of [false, true]) {
    const tr = trackRates(st, p, m, { ad, levers: {} }, nocache ? { nocache } : undefined);
    const smithIds = Object.keys(tr).filter(id => id.startsWith('skill:smith:')).sort();
    assert.deepEqual(smithIds, ['t0', 't0:scrap', 't1', 't1:scrap', 't2', 't2:scrap', 't3', 't3:scrap'].map(x => 'skill:smith:' + x));
    for (let k = 0; k <= 3; k++) {
      const a = ad.smith.activities[k], real = tr['skill:smith:t' + k], scrap = tr['skill:smith:t' + k + ':scrap'];
      const f = figures(m, pp, 'smith', a, SZ('smith', a, pp)), save = f.n.doubleOrSave;
      // the real track keeps the free-input figures and gains its material flow
      near(real.xp.smith, f.xp, 't' + k + ' real xp'); near(real.luckXp, f.luckXp, 't' + k + ' real luck');
      // Ruling AL: every action uses its input, a failed one too (the default reading), a lucky action once
      const actions = ((1 - f.c) * f.n.actions + f.c * f.l.actions) * f.perH;
      near(real.src.uses[rawPool('mine', k)], actions * (1 - save), 't' + k + ' raws used');
      if (k === 3) assert.ok(f.n.success < 1, 'some actions fail at t3');
      assert.equal(real.src.inputDefault, true);
      near(real.src.makes[madePool('smith', k)], real.src.successPerHour, 't' + k + ' bars made (lucky 2x)');
      near(real.src.successPerHour, ((1 - f.c) * f.n.success * f.n.actions + f.c * 2 * f.l.actions) * f.perH);
      assert.deepEqual(Object.keys(real.src.uses), [rawPool('mine', k)]);
      // Scrap: the game's half XP (skilling.taskRates with no input), the same actions, no material
      const g = figures(m, pp, 'smith', a, SZ('smith', a, pp), { type: 'processing' });
      const gs = { ...g, n: m.skilling.taskRates(pp, { skill: 'smith', activityId: a.id, quantity: SZ('smith', a, pp), type: 'processing' }, { haveInputs: 0, req: a.level, successXP: a.successXP }),
        l: m.skilling.taskRates(pp, { skill: 'smith', activityId: a.id, quantity: SZ('smith', a, pp), type: 'processing', lucky: true }, { haveInputs: 0, req: a.level, successXP: a.successXP }) };
      near(gs.n.xp, f.n.xp / 2, 'taskRates halves the XP');
      // the Scrap track is taskRates' own figures with no input, to the bit
      assert.equal(scrap.xp.smith, ((1 - f.c) * gs.n.xp + f.c * gs.l.xp) * f.perH, 't' + k + ' scrap xp (taskRates, no input)');
      assert.equal(scrap.luckXp, f.c * gs.l.xp * f.perH, 't' + k + ' scrap luck (taskRates, no input)');
      assert.equal(scrap.src.taskLuckXp, gs.l.xp);
      near(scrap.xp.smith, real.xp.smith / 2, 't' + k + ' scrap xp');
      near(scrap.luckXp, real.luckXp / 2, 't' + k + ' scrap luck XP');
      near(scrap.src.taskLuckXp, real.src.taskLuckXp / 2, 't' + k + ' scrap lucky task');
      near(scrap.src.tasksPerHour, real.src.tasksPerHour, 't' + k + ' tasks');
      near(scrap.src.successPerHour, real.src.successPerHour, 't' + k + ' actions');
      assert.equal(scrap.src.scrap, true); assert.equal(scrap.src.tier, k); assert.equal(scrap.src.skill, 'smith');
      assert.ok(!scrap.src.uses && !scrap.src.makes);
    }
    for (let k = 0; k <= 4; k++) {
      const a = ad.mine.activities[k], t = tr['skill:mine:t' + k], f = figures(m, pp, 'mine', a, SZ('mine', a, pp));
      // raws per success: 1 + double gather; a lucky action's 2x rewards
      near(t.src.makes[rawPool('mine', k)], t.src.successPerHour * (1 + f.n.doubleOrSave), 'mine t' + k + ' raws');
      assert.ok(!t.src.uses);
      assert.ok(!tr['skill:mine:t' + k + ':scrap']);
    }
    // cook is fed by fish
    assert.deepEqual(Object.keys(tr['skill:cook:t1'].src.uses), [rawPool('fish', 1)]);
  }
});

test('inputs per action: measured once each class has 50 actions (Ruling AL), else a failed action uses its input', () => {
  const m = model(), p = player({ mine: 45, smith: 32 });
  const st = initState(p, m), pp = toPlayer(st, p), a = ad.smith.activities[3], f = figures(m, pp, 'smith', a, SZ('smith', a, pp));
  const succA = ((1 - f.c) * f.n.success * f.n.actions + f.c * f.l.actions) * f.perH; // a lucky action once
  const failA = (1 - f.c) * (1 - f.n.success) * f.n.actions * f.perH;
  const save = f.n.doubleOrSave;
  const use = inputUse => trackRates(st, p, m, { ad, levers: {}, measured: { inputUse } })['skill:smith:t3'];
  const both = use({ 'smith:3': { perSuccess: 0.9, perFail: 0.25, n: 160, nSuccess: 100, nFail: 60 } });
  near(both.src.uses[rawPool('mine', 3)], succA * 0.9 + failA * 0.25, 'both measured');
  assert.equal(both.src.inputDefault, false);
  // the fails not measured enough: they keep the default (1 − save each)
  const half = use({ 'smith:3': { perSuccess: 0.9, perFail: 0, n: 149, nSuccess: 100, nFail: 49 } });
  near(half.src.uses[rawPool('mine', 3)], succA * 0.9 + failA * (1 - save), 'fails default');
  assert.equal(half.src.inputDefault, true);
  // another tier's measurement changes nothing here; the XP never changes
  const other = use({ 'smith:2': { perSuccess: 0, perFail: 0, n: 200, nSuccess: 100, nFail: 100 } });
  near(other.src.uses[rawPool('mine', 3)], (succA + failA) * (1 - save), 'default');
  assert.equal(both.xp.smith, other.xp.smith);
  // the cached tracks follow the measurement (a new ctx with another measurement is not a cache hit)
  const fresh = trackRates(st, p, m, { ad, levers: {}, measured: { inputUse: { 'smith:3': { perSuccess: 0.9, perFail: 0.25, n: 160, nSuccess: 100, nFail: 60 } } } }, { nocache: true })['skill:smith:t3'];
  assert.equal(fresh.src.uses[rawPool('mine', 3)], both.src.uses[rawPool('mine', 3)]);
});

test('Scrap: the pets roll on the half XP (drops read the track XP)', () => {
  const m = model(), p = { capes: {}, unlocks: {}, pets: {}, skills: { smith: { xp: X(50) } } };
  const st = initState(p, m), tr = trackRates(st, p, m, { ad, levers: {} });
  const pet = id => dropRates(st, p, m, { [id]: 1 }, tr).find(d => d.key === 'pet:smith').perHour;
  near(pet('skill:smith:t4:scrap'), pet('skill:smith:t4') / 2, 'pet');
  near(pet('skill:smith:t4'), tr['skill:smith:t4'].xp.smith / 10e6, 'pet rate');
});

test('materialStock: the bank by pool, through the recorded recipes (input / output ids per activity)', () => {
  const recipes = { 'smith:smith2': { input: 'tin_ore', output: 'tin_bar' }, 'mine:mine2': { output: 'tin_ore' }, 'cook:cook0': { input: 'scrap_loot' }, 'mine:mine3': { output: 'iron_ore' } };
  const p = { bank: [{ itemId: 'tin_ore', qty: 70 }, { itemId: 'tin_bar', qty: 5 }, { itemId: 'iron_ore', qty: 3 }, { itemId: 'scrap_loot', qty: 99 }, { itemId: 'shrimp', qty: 4 }] };
  assert.deepEqual(materialStock(p, { ad, measured: { recipes } }), { [rawPool('mine', 2)]: 70, [madePool('smith', 2)]: 5, [rawPool('mine', 3)]: 3 });
  assert.deepEqual(materialStock(p, { ad }), {});
  assert.deepEqual(materialStock({}, { ad, measured: { recipes } }), {});
  // a bank entry may carry count instead of qty, as the app's other bank readers accept (M3)
  assert.deepEqual(materialStock({ bank: [{ itemId: 'tin_ore', count: 12 }, { itemId: 'tin_ore', qty: 3 }] }, { ad, measured: { recipes } }), { [rawPool('mine', 2)]: 15 });
});

test('no recorded recipe: a note per real-input activity that gets time without one, even when others are recorded (M3)', () => {
  const m = model(), p = player({ mine: 99, smith: 99 }, [{ itemId: 'tin_ore', qty: 500 }]), G = 1e5;
  const measured = { recipes: { 'smith:smith2': { input: 'tin_ore', output: 'tin_bar' } }, inputUse: { 'smith:10': { perSuccess: 1, perFail: 0, n: 200, nSuccess: 140, nFail: 60 } } };
  const r = simulate(m, p, empty, { ad, levers: {}, measured, goals: { smith: X(99) + G } });
  const notes = r.unknown.filter(u => /recorded recipe/.test(u));
  assert.deepEqual(notes, ['unmodelled: no recorded recipe for smith smith10: its raws and products in the bank count as 0']);
  // recorded: no note
  const r2 = simulate(m, p, empty, { ad, levers: {}, measured: { ...measured, recipes: { ...measured.recipes, 'smith:smith10': { input: 'x' } } }, goals: { smith: X(99) + G } });
  assert.ok(!r2.unknown.some(u => /recorded recipe/.test(u)), r2.unknown.join('; '));
});

// the split's LP rebuilt by hand from the tracks: every pool a track draws on, at the bank stock
function handLP(tr, need, stock = {}) {
  const pools = {};
  for (const id in tr) {
    const s = tr[id].known && tr[id].src;
    if (!s) continue;
    for (const p in s.uses || {}) (pools[p] || (pools[p] = {}))[id] = -s.uses[p];
  }
  for (const id in tr) {
    const s = tr[id].known && tr[id].src;
    if (!s) continue;
    for (const p in s.makes || {}) if (pools[p]) pools[p][id] = (pools[p][id] || 0) + s.makes[p];
  }
  return allocate(tr, need, undefined, undefined, { pools, stock });
}

test('simulate: processing must be fed: the gatherer gets the hours the raws need (one stretch, hand LP)', () => {
  const m = model(), p = player({ mine: 99, smith: 99 }), G = 1e5;
  const splits = [];
  // measured: a failed top-tier action uses no input (with the default, a fail uses one, and Scrap beats the chain at
  // this tier's 70% success)
  const measured = { inputUse: { 'smith:10': { perSuccess: 1, perFail: 0, n: 200, nSuccess: 140, nFail: 60 } } };
  const r = simulate(m, p, empty, { ad, levers: {}, measured, goals: { smith: X(99) + G } }, { onSplit: (t, sh) => splits.push(sh) });
  const st = initState(p, m), tr = trackRates(st, p, m, { ad, levers: {}, measured });
  const lp = handLP(tr, { xp: { smith: G } });
  near(r.finishHours, lp.finish, 'finish');
  assert.equal(splits.length, 1);
  for (const id in lp.shares) near(splits[0][id] || 0, lp.shares[id], id);
  // the chain beats Scrap: real Smith and Mine at the top tier, no Scrap
  assert.ok(splits[0]['skill:smith:t10'] > 0.4 && splits[0]['skill:mine:t10'] > 0.4, JSON.stringify(splits[0]));
  assert.ok(!(splits[0]['skill:smith:t10:scrap'] > 0));
  // without the LP's pool row the real track alone would be twice as fast as the chain
  assert.ok(r.finishHours > 1.9 * G / tr['skill:smith:t10'].xp.smith);
  // the raws the split made were used (the pool row binds), the bars kept
  near(r.stock[rawPool('mine', 10)] || 0, 0, 'raws left', 1e-6);
  near(r.stock[madePool('smith', 10)], lp.shares['skill:smith:t10'] * lp.finish * tr['skill:smith:t10'].src.makes[madePool('smith', 10)], 'bars made');
  // the inputs are measured for the tier in use: no default-reading note
  assert.ok(!r.unknown.some(u => /failed processing action/.test(u)), r.unknown.join('; '));
  // without the measurement a fail uses its input: Scrap at the top tier wins, and the note says why
  const r0 = simulate(m, p, empty, { ad, levers: {}, goals: { smith: X(99) + G } });
  const tr0 = trackRates(st, p, m, { ad, levers: {} });
  near(r0.finishHours, handLP(tr0, { xp: { smith: G } }).finish, 'default finish');
  assert.ok(r0.finishHours > r.finishHours);
  near(r0.finishHours, G / tr0['skill:smith:t10:scrap'].xp.smith, 'Scrap alone');
});

test('simulate: Scrap is chosen when the real input is too dear (Mine far below Smith)', () => {
  const m = model(), p = player({ mine: 1, smith: 99 }), G = 1e5;
  const splits = [];
  const r = simulate(m, p, empty, { ad, levers: {}, goals: { smith: X(99) + G } }, { onSplit: (t, sh) => splits.push(sh) });
  const tr = trackRates(initState(p, m), p, m, { ad, levers: {} });
  assert.deepEqual(Object.keys(splits[0]).filter(id => splits[0][id] > 0), ['skill:smith:t10:scrap']);
  near(r.finishHours, G / tr['skill:smith:t10:scrap'].xp.smith, 'finish');
  near(tr['skill:smith:t10:scrap'].xp.smith, tr['skill:smith:t10'].xp.smith / 2, 'half XP');
});

test('simulate: the bank stock carries the real track until it runs out, then Scrap', () => {
  const m = model(), N = 5000;
  const recipes = { 'smith:smith10': { input: 'top_ore', output: 'top_bar' } };
  const ctx = { ad, levers: {}, measured: { recipes }, goals: { smith: X(99) + 1e7 } };
  const p = player({ smith: 99 }, [{ itemId: 'top_ore', qty: N }]);
  const tr = trackRates(initState(p, m), p, m, ctx);
  const real = tr['skill:smith:t10'], u = real.src.uses[rawPool('mine', 10)];
  // the LP: the stock's N / u hours on the real track, the rest on Scrap; one stretch, the stock gone at the finish
  const lp = handLP(tr, { xp: { smith: 1e7 } }, { [rawPool('mine', 10)]: N });
  near(lp.shares['skill:smith:t10'] * lp.finish, N / u, 'real hours');
  const r = simulate(m, p, empty, ctx);
  near(r.finishHours, lp.finish, 'finish');
  near(r.stock[rawPool('mine', 10)], 0, 'stock used up', 1e-6);
  // the real track ran on the default inputs per action: the note says so
  assert.ok(r.unknown.some(u => /failed processing action is taken to use its input/.test(u)), r.unknown.join('; '));
  // a train detour (Ruling AM) solves the chain's LP at the stock: the real track for the stock's hours, the rest on
  // Scrap (Mine at level 1 can't feed tier 9), one split that uses the stock up at the train's end (Smith 98: tier 9)
  const ctx2 = { ad, levers: {}, measured: { recipes: { 'smith:smith9': { input: 'ore9' } } }, goals: { smith: X(99) } };
  const p2 = player({ smith: 98 }, [{ itemId: 'ore9', qty: N }]);
  const splits = [];
  const r2 = simulate(m, p2, { detours: [{ id: 'd', kind: 'train', target: 'smith', level: 99, at: 0 }], levers: [] }, ctx2, { onSplit: (t, sh) => splits.push(sh) });
  const tr2 = trackRates(initState(p2, m), p2, m, ctx2);
  const lp2 = chainLP(tr2, 'smith', 'mine', X(99) - X(98), { [rawPool('mine', 9)]: N });
  near(lp2.shares['skill:smith:t9'] * lp2.finish, N / tr2['skill:smith:t9'].src.uses[rawPool('mine', 9)], 'real hours');
  near(r2.finishHours, lp2.finish, 'finish');
  for (const id in lp2.shares) near(splits[0][id] || 0, lp2.shares[id], id);
  const tracks = r2.timeline.filter(e => e.kind === 'detour' && e.detail.track).map(e => e.detail.track);
  assert.deepEqual(tracks, ['chain:smith']);
  assert.equal(r2.stock[rawPool('mine', 9)], 0);
  // the XP: real and Scrap hours together
  near(X(99) - X(98), lp2.finish * (lp2.shares['skill:smith:t9'] * tr2['skill:smith:t9'].xp.smith + lp2.shares['skill:smith:t9:scrap'] * tr2['skill:smith:t9:scrap'].xp.smith), 'XP', 1e-9);
});

// the LP of a train or farm detour on processing skill s (Ruling AM): s's tracks (real input and Scrap) and its
// gathering skill's, need = s's XP only
const chainLP = (tr, s, g, xp, stock) => handLP(Object.fromEntries(Object.entries(tr).filter(([id]) => id.startsWith('skill:' + s + ':') || id.startsWith('skill:' + g + ':'))), { xp: { [s]: xp } }, stock);

test('a train detour on a processing skill runs the chain: its LP over the skill and its gatherer (Ruling AM, M2)', () => {
  const m = model(), p = player({ mine: 99, smith: 98, fish: 40 });
  const measured = { inputUse: Object.fromEntries([8, 9].map(k => ['smith:' + k, { perSuccess: 1, perFail: 0, n: 200, nSuccess: 150, nFail: 50 }])) };
  const ctx = { ad, levers: {}, measured, goals: { smith: X(99), fish: X(45) } };
  const splits = [];
  const r = simulate(m, p, { detours: [{ id: 'd', kind: 'train', target: 'smith', level: 99, at: 0 }], levers: [] }, ctx, { onSplit: (t, sh) => splits.push([t, sh]) });
  const tr = trackRates(initState(p, m), p, m, ctx);
  const lp = chainLP(tr, 'smith', 'mine', X(99) - X(98));
  // the chain is fed: Mine gets hours, and it beats the best single track the old train took
  assert.ok(Object.keys(lp.shares).some(id => id.startsWith('skill:mine:') && lp.shares[id] > 0), JSON.stringify(lp.shares));
  const single = Math.max(...Object.keys(tr).filter(id => id.startsWith('skill:smith:') && !tr[id].src.uses).map(id => tr[id].xp.smith));
  assert.ok(lp.finish < (X(99) - X(98)) / single, lp.finish + ' vs ' + (X(99) - X(98)) / single);
  // the train's split is that LP's, to its end; Fish (another goal) gets nothing until then
  assert.equal(splits[0][0], 0);
  for (const id in lp.shares) near(splits[0][1][id] || 0, lp.shares[id], id);
  assert.ok(!Object.keys(splits[0][1]).some(id => id.startsWith('skill:fish:') && splits[0][1][id] > 0));
  const det = r.timeline.filter(e => e.kind === 'detour');
  assert.deepEqual(det.map(e => [e.detail.track, !!e.detail.end]), [['chain:smith', false], [undefined, true]]);
  near(det[1].t, lp.finish, 'train ends');
  assert.ok(r.finishHours > lp.finish);
});

test('stockAfter: round-off snaps to 0, a real overdraw is flagged and kept (M1)', () => {
  // 100 held, 10 used per hour, 10 h: 0 up to round-off
  assert.deepEqual(stockAfter(100, -10, 10, 10 * (1 + 1e-15)), { value: 0, overdrawn: 0 });
  assert.deepEqual(stockAfter(100, -10, 10, 5), { value: 50, overdrawn: 0 });
  assert.deepEqual(stockAfter(0, 3, 0, 2), { value: 6, overdrawn: 0 });
  // a tiny positive remainder within round-off is 0 too
  assert.deepEqual(stockAfter(100, -10, 10, 10 * (1 - 1e-15)), { value: 0, overdrawn: 0 });
  // an overdraw beyond round-off is not hidden: 1 unit short of 200 used
  const o = stockAfter(100, -10, 10, 10.1);
  near(o.value, -1, 'kept'); near(o.overdrawn, 1, 'flagged');
});

test('an overdraw blocks with one stable text per pool, so a recurring one is one entry (N5)', () => {
  const a = overdrawText('raw:mine:t3');
  assert.match(a, /^error: material pool raw:mine:t3 overdrawn/);
  // no amount or time in it: the same pool gives the same text at every step; another pool its own
  assert.ok(!/\d+(\.\d+)? h|by \d/.test(a), a);
  assert.equal(overdrawText('raw:mine:t3'), a);
  assert.notEqual(overdrawText('raw:fish:t3'), a);
});

test('simulate: no stock goes negative over a whole run with Mine and Smith goals', () => {
  const m = model(), p = player({ mine: 30, smith: 40, fish: 20, cook: 10 });
  const r = simulate(m, p, empty, { ad, levers: {}, goals: { mine: X(60), smith: X(60), fish: X(40), cook: X(50) } });
  assert.ok(r.finishHours > 0, JSON.stringify(r.blocking));
  // an overdraw is kept (negative) and blocks (stockAfter): either would show here
  for (const k in r.stock) assert.ok(r.stock[k] >= 0, k + ' ' + r.stock[k]);
  assert.ok(!r.unknown.some(u => /overdrawn/.test(u)), r.unknown.join('; '));
});

test('pruning with material rows: the same run as without it (realistic account, processing goals only)', () => {
  // the pool rows bind here (no gathering goal makes the raws), so the real-input tiers, the Scrap tiers and the
  // gathering tiers all compete; dominated tiers are left out only where that is exact (simulate.js undominated)
  const R = realisticAccount(), X99 = R.xpTable.xpForLevel[99];
  const ctx = { ...R.ctx, goals: { smith: X99, cook: R.xpTable.xpForLevel[60], mine: R.xpTable.xpForLevel[30] } };
  const run = o => { const sp = []; const r = simulate(R.m, R.p, empty, ctx, { onSplit: (t, sh) => sp.push([t, sh]), ...o }); return { r, sp }; };
  const a = run({}), b = run({ noPrune: true });
  assert.ok(a.r.finishHours > 0);
  assert.equal(a.r.finishHours, b.r.finishHours);
  assert.equal(a.sp.length, b.sp.length);
  for (let i = 0; i < a.sp.length; i++) {
    const pos = sh => Object.fromEntries(Object.entries(sh).filter(([, v]) => v > 0));
    assert.deepEqual(pos(a.sp[i][1]), pos(b.sp[i][1]), 'split ' + i);
  }
  // the material flow is in play: some split runs a real-input Smith tier fed by Mine, and the stock never dips below 0
  assert.ok(a.sp.some(([, sh]) => Object.keys(sh).some(id => /^skill:smith:t\d+$/.test(id) && sh[id] > 0)));
  for (const k in a.r.stock) assert.ok(a.r.stock[k] >= 0, k + ' ' + a.r.stock[k]);
  assert.ok(!a.r.unknown.some(u => /overdrawn/.test(u)), a.r.unknown.join('; '));
});

// Ruling AO (Task 7i fix 2, N1): a farm detour whose best track is a processing skill's runs the chain's LP with the
// target's log row in its need, so the chain drops the target (here only tier-0 tasks roll telescope_t0)
test('a farm detour on a processing track keeps its target: the chain LP needs the target (Ruling AO, N1)', () => {
  const items = Object.fromEntries([...Array(11).keys()].flatMap(t => [['telescope_t' + t, { unlockType: 'relic' }], ['shiny_telescope_t' + t, { unlockType: 'relic' }]]));
  const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const key = 'relics:telescope_t0';
  // Ruling AR: the telescope (1/100 per tier-0 task) and its shiny (1/500) roll in parallel, so the telescope's event,
  // the first of the two, is expected after 1 / (1/100 + 1/500) tasks: Λ = 5/6 of its own chance (ln 2 before)
  const NEED = (1 / 100) / (1 / 100 + 1 / 500);
  for (const mine of [1, 30]) {
    const p = player({ mine, smith: 30 }), ctx = { ad, levers: {}, goals: { smith: X(40) } };
    const splits = [];
    const r = simulate(m, p, { detours: [{ id: 'f', kind: 'farm', target: key, at: 0 }], levers: [] }, ctx, { onSplit: (t, sh) => splits.push([t, sh]) });
    const det = r.timeline.filter(e => e.kind === 'detour');
    const end = det.find(e => e.detail.end);
    assert.ok(end, 'mine ' + mine + ': the farm ends: ' + JSON.stringify(det.map(e => e.detail)));
    // at 5991050 the single best track (skill:smith:t0:scrap) ended the farm at 7.01 h (for Λ = ln 2); the chain is
    // no slower
    assert.ok(end.t <= 7.012 * NEED / Math.LN2, 'mine ' + mine + ': ' + end.t);
    // every split of the farm rolls the target on every track with time: only tier-0 tracks
    const st = initState(p, m);
    for (const [t, sh] of splits.filter(([t]) => t < end.t)) {
      for (const id in sh) if (sh[id] > 0) assert.match(id, /^skill:(smith|mine):t0(:scrap)?$/, 'mine ' + mine + ' at ' + t + ': ' + id);
    }
    // the first split is the chain LP over the target's row (Λ = NEED) alone
    const tr = trackRates(st, p, m, ctx);
    const sub = Object.fromEntries(Object.entries(tr).filter(([id]) => /^skill:(smith|mine):/.test(id)));
    const lr = {};
    for (const id in sub) {
      if (!sub[id].known) continue;
      const d = dropRates(st, p, m, { [id]: 1 }, sub, { almsPerGold: 0 }).find(x => x.key === key);
      if (d && d.perHour > 0) lr[id] = { [key]: d.perHour };
    }
    const pools = {};
    for (const id in sub) { const s = sub[id].known && sub[id].src; if (s) for (const pl in s.uses || {}) (pools[pl] || (pools[pl] = {}))[id] = -s.uses[pl]; }
    for (const id in sub) { const s = sub[id].known && sub[id].src; if (s) for (const pl in s.makes || {}) if (pools[pl]) pools[pl][id] = (pools[pl][id] || 0) + s.makes[pl]; }
    const lp = allocate(sub, { log: { [key]: NEED } }, undefined, lr, { pools, stock: {} });
    for (const id in lp.shares) near(splits[0][1][id] || 0, lp.shares[id], 'mine ' + mine + ' ' + id);
  }
});
