// Task 7i (Ruling AF): material flow for the processing tracks. A processing tier track 'skill:<s>:t<k>' uses one
// tier-matched raw per successful action (less material save) and makes the processed item (a lucky action 2x); its
// Scrap variant 'skill:<s>:t<k>:scrap' pays half XP and uses and makes nothing. Gathering tracks make their raws. The
// split's LP holds the raws to what is made plus the bank stock; the simulation carries the stock.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, materialStock, rawPool, madePool, PROCESS_PAIRS } from '../src/core/sim/rates.js';
import { allocate } from '../src/core/sim/allocate.js';
import { dropRates } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';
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
      const f = figures(m, pp, 'smith', a, 40), save = f.n.doubleOrSave;
      // the real track keeps the free-input figures and gains its material flow
      near(real.xp.smith, f.xp, 't' + k + ' real xp'); near(real.luckXp, f.luckXp, 't' + k + ' real luck');
      const success = ((1 - f.c) * f.n.success * f.n.actions + f.c * f.l.actions) * f.perH; // a lucky action counted once
      near(real.src.uses[rawPool('mine', k)], success * (1 - save), 't' + k + ' raws used');
      near(real.src.makes[madePool('smith', k)], real.src.successPerHour, 't' + k + ' bars made (lucky 2x)');
      near(real.src.successPerHour, ((1 - f.c) * f.n.success * f.n.actions + f.c * 2 * f.l.actions) * f.perH);
      assert.deepEqual(Object.keys(real.src.uses), [rawPool('mine', k)]);
      // Scrap: the game's half XP (skilling.taskRates with no input), the same actions, no material
      const g = figures(m, pp, 'smith', a, 40, { type: 'processing' });
      const gs = { ...g, n: m.skilling.taskRates(pp, { skill: 'smith', activityId: a.id, quantity: 40, type: 'processing' }, { haveInputs: 0, req: a.level, successXP: a.successXP }),
        l: m.skilling.taskRates(pp, { skill: 'smith', activityId: a.id, quantity: 40, type: 'processing', lucky: true }, { haveInputs: 0, req: a.level, successXP: a.successXP }) };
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
      const a = ad.mine.activities[k], t = tr['skill:mine:t' + k], f = figures(m, pp, 'mine', a, 60);
      // raws per success: 1 + double gather; a lucky action's 2x rewards
      near(t.src.makes[rawPool('mine', k)], t.src.successPerHour * (1 + f.n.doubleOrSave), 'mine t' + k + ' raws');
      assert.ok(!t.src.uses);
      assert.ok(!tr['skill:mine:t' + k + ':scrap']);
    }
    // cook is fed by fish
    assert.deepEqual(Object.keys(tr['skill:cook:t1'].src.uses), [rawPool('fish', 1)]);
  }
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
  const r = simulate(m, p, empty, { ad, levers: {}, goals: { smith: X(99) + G } }, { onSplit: (t, sh) => splits.push(sh) });
  const st = initState(p, m), tr = trackRates(st, p, m, { ad, levers: {} });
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
  assert.ok(r.unknown.some(u => /failed processing action/.test(u)), r.unknown.join('; '));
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

test('simulate: the bank stock carries the real track until it runs out, then Scrap (a stock event)', () => {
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
  // a train detour puts all time on the best XP track: the real one while the stock lasts, then Scrap (Smith 98: tier 9)
  const ctx2 = { ad, levers: {}, measured: { recipes: { 'smith:smith9': { input: 'ore9' } } }, goals: { smith: X(99) } };
  const p2 = player({ smith: 98 }, [{ itemId: 'ore9', qty: N }]);
  const r2 = simulate(m, p2, { detours: [{ id: 'd', kind: 'train', target: 'smith', level: 99, at: 0 }], levers: [] }, ctx2);
  const tr2 = trackRates(initState(p2, m), p2, m, ctx2);
  const out = r2.timeline.find(e => e.kind === 'stock');
  assert.ok(out, 'a stock event');
  assert.deepEqual(out.detail, { pool: rawPool('mine', 9), empty: true });
  near(out.t, N / tr2['skill:smith:t9'].src.uses[rawPool('mine', 9)], 'stock runs out');
  const tracks = r2.timeline.filter(e => e.kind === 'detour' && e.detail.track).map(e => e.detail.track);
  assert.deepEqual(tracks, ['skill:smith:t9', 'skill:smith:t9:scrap']);
  assert.ok(r2.finishHours > out.t);
  assert.equal(r2.stock[rawPool('mine', 9)], 0);
  // the XP: the real track's rate up to the event, then Scrap's
  near(X(99) - X(98), out.t * tr2['skill:smith:t9'].xp.smith + (r2.finishHours - out.t) * tr2['skill:smith:t9:scrap'].xp.smith, 'XP', 1e-9);
});

test('simulate: no stock goes negative over a whole run with Mine and Smith goals', () => {
  const m = model(), p = player({ mine: 30, smith: 40, fish: 20, cook: 10 });
  let worst = 0;
  const r = simulate(m, p, empty, { ad, levers: {}, goals: { mine: X(60), smith: X(60), fish: X(40), cook: X(50) } });
  assert.ok(r.finishHours > 0, JSON.stringify(r.blocking));
  for (const k in r.stock) worst = Math.min(worst, r.stock[k]);
  assert.ok(worst >= -1e-6, 'stock ' + worst);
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
  for (const k in a.r.stock) assert.ok(a.r.stock[k] >= -1e-6, k + ' ' + a.r.stock[k]);
});
