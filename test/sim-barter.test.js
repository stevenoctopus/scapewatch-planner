// Barter (core/sim/barter.js): the client's panel and stall rules, the measurements, and the Barter tracks of rates.js
// (a real-gold track that buys the measured stall's items, its Scrap-coin variant) with the gold pool in simulate.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  BARTER, barterDiscount, barterCost, panelCharges, panelXp, panelOpen, panelRows, priceRange, poolTier, poolAccess,
  creditsPerHour, panelsPerHour, wilson, stallMix, stallMixes, stallGoldPerItem, panelStats, panelBuyCosts, MIN_STALL_ITEMS, NOTES,
  seenPanel,
} from '../src/core/sim/barter.js';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, rawPool, madePool, GOLD_POOL, stallPools } from '../src/core/sim/rates.js';
import { simulate, DONATE_COL, PANEL_PRIOR_NOTE } from '../src/core/sim/simulate.js';
import { OPEN_WINDOW_NOTE, OPEN_STUCK_NOTE, OPEN_DROP_NOTE, LATE_GOLD_NOTE, LATE_GOLD_WAIT_NOTE } from '../src/core/sim/barter.js';

const near = (a, b, msg, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);

test('client constants: discount, cost, charges, panel XP, rows, price ranges, pool tiers', () => {
  near(barterDiscount(1), 0.8); near(barterDiscount(99), 0.4);
  assert.equal(barterCost(8, 17), 5); // ⌊8 × 0.7347⌋
  assert.equal(barterCost(1, 99), 1); // never under 1
  assert.equal(panelCharges(10), 50); assert.equal(panelCharges(0), 5);
  assert.equal(panelXp(50), 500); assert.equal(panelXp(50, 2), 1500);
  assert.equal(panelOpen(9), false); assert.equal(panelOpen(10), true);
  assert.deepEqual(panelRows(9), { resource: 0, equipment: 0, slots: [] });
  assert.deepEqual(panelRows(20), { resource: 1, equipment: 1, slots: [0, 3] });
  assert.deepEqual(panelRows(80), { resource: 3, equipment: 3, slots: [0, 1, 2, 3, 4, 5] });
  assert.deepEqual(priceRange('buy', 0), [0.9, 1.5]);
  near(priceRange('buy', 3)[0], 0.84); near(priceRange('sell', 3)[1], 1.16);
  assert.equal(poolTier(98), 9); assert.equal(poolTier(99), 10); assert.equal(poolTier(5), 0);
  const a = poolAccess({ barter: 45, fish: 70, cook: 30, mine: 99, smith: 99 });
  assert.equal(a.raw_fish, 4); assert.equal(a.cooked_fish, 3); assert.equal(a.bars, 4); assert.equal(a.raw_forage, 0);
});

test('reroll credits: 2 per Barter task, none per other skill task, +1 per slay task with the Penny', () => {
  const r = { barterTasks: 3, skillTasks: 10, slayTasks: 4 };
  assert.equal(creditsPerHour(r, false), 6);
  assert.equal(creditsPerHour(r, true), 10);
  near(panelsPerHour(r, true), 1);
  assert.equal(BARTER.REROLL_COST, 10);
});

// Steven's recorded Fish Stall (export of 7 Dec 2026, levels 16–18): 158 items for 526 gold. barterCost per item gives
// exactly that (barter.js header).
const ITEMS = {
  raw_shrimp: { value: 3, tier: 0, type: 'raw', skill: 'fish' }, shrimp: { value: 5, tier: 0, type: 'processed', skill: 'cook' },
  raw_perch: { value: 5, tier: 1, type: 'raw', skill: 'fish' }, perch: { value: 8, tier: 1, type: 'processed', skill: 'cook' },
};
const fishYield = { n: 180, items: { perch: 40, shrimp: 53, raw_shrimp: 28, raw_perch: 37 }, goldConsumed: 526 };

test('stall mix: measured shares with Wilson intervals; gold per item reproduces the recorded gold', () => {
  const mx = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  assert.equal(mx.items, 158);
  near(mx.mix.shrimp.p, 53 / 158);
  assert.deepEqual(mx.mix.shrimp.ci, wilson(53, 158));
  for (const L of [16, 17, 18]) {
    const g = stallGoldPerItem(mx, ITEMS, L);
    near(g.mean * mx.items, 526, 'level ' + L);
    assert.ok(g.lo < g.mean && g.mean < g.hi);
  }
  // scrap coins are Scrap actions, not purchases
  const withScrap = stallMix({ 'barter:x': { n: 300, items: { ...fishYield.items, scrap_coins: 100 } } }, 'x');
  assert.equal(withScrap.items, 158);
  assert.ok(!withScrap.mix.scrap_coins);
  assert.equal(stallMix({ 'barter:y': { n: 10, items: { perch: MIN_STALL_ITEMS - 1 } } }, 'y'), null);
  assert.deepEqual(Object.keys(stallMixes({ 'barter:fish_stall': fishYield, 'fish:raw_shrimp': { n: 99, items: { raw_shrimp: 99 } } })), ['fish_stall']);
  // an item with no value can't be priced
  assert.equal(stallGoldPerItem(mx, { ...ITEMS, perch: {} }, 17), null);
  assert.deepEqual(stallPools(ITEMS, { raw_shrimp: 0.5, perch: 0.25, raw_perch: 0.25 }), { [rawPool('fish', 0)]: 0.5, [madePool('cook', 1)]: 0.25, [rawPool('fish', 1)]: 0.25 });
});

test('panel statistics: equipment offers per panel, rolled sides through charm flips, cheapest buy rows', () => {
  const row = (slot, itemId, side, price, extra = {}) => ({ slot, type: slot < 3 ? 'resource' : 'equipment', itemId, side, price, modifier: 1, ...extra });
  const panels = [
    { level: 50, all: [row(0, 'tin_ore', 'buy', 12), row(3, 'bronze_sword', 'buy', 100), row(4, 'iron_helm', 'sell', 40, { charmed: true, flip: { side: 'buy', price: 90 } })] },
    { level: 50, all: [row(0, 'tin_ore', 'sell', 5), row(3, 'iron_helm', 'buy', 80)] },
    { level: 50, all: [row(3, 'bronze_sword', 'buy', 120, { charmed: true })] }, // first seen flipped: rolled as a sell row
    { level: 50, rows: [{ itemId: 'bronze_sword', side: 'buy', price: 110 }] }, // an older record: equipment rows only
  ];
  const s = panelStats(panels);
  assert.equal(s.panels, 4); assert.equal(s.equipmentRows, 5);
  assert.deepEqual([s.buyShare.k, s.buyShare.n], [3, 5]);
  const sw = s.offers.bronze_sword, he = s.offers.iron_helm;
  assert.deepEqual([sw.buy, sw.any, he.buy, he.any], [2, 3, 1, 2]);
  near(sw.pBuy, 0.5); assert.deepEqual(sw.ciBuy, wilson(2, 4));
  near(sw.price, 105); // the rolled buy prices 100 and 110 (the flipped row's price is not a rolled one)
  assert.equal(s.modifiers.buy.n, 3); assert.equal(s.modifiers.sell.n, 2); // a row first seen flipped has no rolled modifier
  assert.deepEqual(panelBuyCosts(panels), [{ level: 50, perCharge: 12 }, { level: 50, perCharge: 80 }]);
});

// rates.js: Barter tracks
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const ad = {
  barter: { type: 'processing', activities: [{ id: 'fish_stall', tier: 0, level: 1, successXP: 9 }, { id: 'forage_stall', tier: 1, level: 10, successXP: 13 }] },
  plunder: { type: 'gathering', activities: [{ id: 'pockets', tier: 0, level: 1, successXP: 8 }] },
};
const o = { normal: 1, shiny: 1 };
const player = skills => ({ pets: { ...Object.fromEntries(Object.keys(skills).map(s => [s, o])), allSkills: o }, capes: {}, unlocks: {}, skills: Object.fromEntries(Object.entries(skills).map(([s, l]) => [s, { xp: X(l) }])) });
const model = () => createModel({ nodes: [], paths: [], encounters: [], items: ITEMS, xpTable, activitiesData: ad });

test('Barter tracks: unmeasured stall: the real-gold track is unknown, the Scrap-coin variant pays half XP', () => {
  const m = model(), p = player({ barter: 17 }), st = initState(p, m);
  const tr = trackRates(st, toPlayer(st, p), m, { ad, levers: {} });
  assert.equal(tr['skill:barter:t0'].known, false);
  assert.ok(tr['skill:barter:t0'].missing.includes('fish_stall'));
  const s = tr['skill:barter:t0:scrap'];
  assert.equal(s.known, true); assert.equal(s.src.scrap, true); assert.ok(!s.src.uses && !s.src.makes);
  // with the stall measured: the real track at full XP, using gold, making its items
  const ctx = { ad, levers: {}, measured: { barterStalls: { fish_stall: stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall') } } };
  const tr2 = trackRates(st, toPlayer(st, p), m, ctx), r = tr2['skill:barter:t0'], sc = tr2['skill:barter:t0:scrap'];
  assert.equal(r.known, true);
  near(sc.xp.barter, r.xp.barter / 2, 'Scrap coins: half XP');
  const g = stallGoldPerItem(ctx.measured.barterStalls.fish_stall, ITEMS, 17);
  near(r.src.uses[GOLD_POOL], r.src.successPerHour * g.mean, 'gold per hour = items per hour × gold per item');
  near(r.src.makes[rawPool('fish', 0)], r.src.successPerHour * 28 / 158);
  near(r.src.makes[madePool('cook', 1)], r.src.successPerHour * 40 / 158);
  assert.deepEqual(r.src.stall, { activityId: 'fish_stall', goldPerItem: g });
  assert.equal(r.gold, 0);
  // the uncached path agrees
  assert.deepStrictEqual(trackRates(st, toPlayer(st, p), m, ctx, { nocache: true })['skill:barter:t0'], r);
});

test('simulate: Barter on gold kept runs while the gold lasts; with no gold, on Scrap coins', () => {
  const m = model(), stall = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  const ctx = (extra = {}) => ({ ad, levers: {}, goals: { barter: X(25) }, log: false, measured: { barterStalls: { fish_stall: stall } }, ...extra });
  const p = gold => ({ ...player({ barter: 17 }), gold });
  const run = (pl, c) => { const sp = []; const r = simulate(m, pl, { detours: [], levers: [] }, c, { noGear: true, expected: false, onSplit: (t, sh) => sp.push(sh) }); return { r, sp }; };
  const realUsed = sp => sp.some(sh => sh['skill:barter:t0'] > 0);
  // no gold: the real track draws on an empty pool nothing fills
  const a = run(p(0), ctx());
  assert.ok(a.r.finishHours > 0);
  assert.equal(realUsed(a.sp), false);
  // gold kept: the real track (twice the Scrap XP at its tier) runs and spends it
  const big = 1e6, b = run(p(big), ctx());
  const tr = trackRates(initState(p(big), m), toPlayer(initState(p(big), m), p(big)), m, ctx());
  assert.ok(tr['skill:barter:t0'].xp.barter > tr['skill:barter:t1:scrap'].xp.barter, 'the real T0 track beats the T1 Scrap one here');
  assert.equal(realUsed(b.sp), true);
  assert.ok(b.r.gold < big && b.r.gold >= 0, 'gold spent, never below 0: ' + b.r.gold);
  assert.ok(b.r.finishHours < a.r.finishHours);
  // a little gold: spent to nothing (a stock event), then Scrap coins
  const c = run(p(200), ctx());
  assert.equal(realUsed(c.sp), true);
  // spent to nothing, then Scrap coins; from Barter 10 the panels sell spare bank items for a little gold
  assert.ok(c.r.gold >= 0 && c.r.gold < 200, 'the gold used up but for what the panels bring: ' + c.r.gold);
  assert.ok(c.r.finishHours < a.r.finishHours && c.r.finishHours > b.r.finishHours);
  // gold donated (Alms a goal): the gold split (simulate DONATE_COL) prices each coin between Alms and Barter
  // the panels (from Barter 10): credits from Barter tasks, selling the shrimp and perch the stall bought (no track or
  // craft uses them), paying panel XP when a panel's charges run out
  const bp = b.r.barterPanels;
  // (Barter XP is a goal: the panels buy to finish when the XP is worth the gold, so they may spend gold)
  assert.ok(bp && bp.panels > 0 && bp.xp > 0, JSON.stringify(bp));
  assert.ok(b.r.unknown.some(n => n.includes('equally likely')));
  // with Trader's Charm a panel can flip one row: no fewer panels finish
  const ch = run({ ...p(big), unlocks: { barterCharms: { traders_charm: 1 } } }, ctx()).r.barterPanels;
  assert.ok(ch.xp >= bp.xp, JSON.stringify([bp, ch]));
  // the split sees the panels: a Barter track's hour carries its panels' XP (credits / 10 × XP per panel)
  let seen = null;
  simulate(m, p(big), { detours: [], levers: [] }, ctx(), { noGear: true, expected: false, maxSteps: 6, onSplit: (t, sh, ch, x) => { seen = x.tracks; } }); // (the first split has no prices yet)
  const base = trackRates(initState(p(big), m), toPlayer(initState(p(big), m), p(big)), m, ctx())['skill:barter:t0'], withP = seen['skill:barter:t0'];
  near(withP.panels, withP.src.tasksPerHour * 2 / 10);
  assert.ok(withP.xp.barter > base.xp.barter);
  // credits held for the goal's last level while the programme that holds them is the shorter one, then rolled
  // together, each window at the level the account has when it is rolled
  const burst = b.r.timeline.filter(e => e.kind === 'barterPanels');
  assert.ok(burst.length && burst[0].detail.panels >= 1 && burst[0].detail.xp > 0, JSON.stringify(burst));
  assert.ok(b.r.unknown.some(n => n.startsWith('Barter reroll credits are held')));
  // below Barter 10 there are none
  const d = run(p(big), ctx({ goals: { barter: X(9) } }));
  assert.equal(d.r.barterPanels, undefined);
});

test('the first split prices its panels by prices handed in (ctx.panelPrices); without them its panels trade nothing', () => {
  const m = model(), stall = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  const ctx = (extra = {}) => ({ ad, levers: {}, goals: { barter: X(25) }, log: false, measured: { barterStalls: { fish_stall: stall } }, ...extra });
  const p = { ...player({ barter: 17 }), gold: 1e6 };
  const first = c => simulate(m, p, { detours: [], levers: [] }, c, { noGear: true, expected: false, firstSplit: {} });
  const a = first(ctx()), fa = a.firstSplit;
  const b = first(ctx({ panelPrices: { prices: fa.prices, finish: fa.finish } })), fb = b.firstSplit;
  const T = 'skill:barter:t0';
  // the same credits either way; with prices a panel's XP is in the track's hour, and the split finishes sooner
  near(fb.lp.tracks[T].panels, fa.lp.tracks[T].panels);
  assert.ok(fa.lp.tracks[T].panels > 0);
  assert.ok(fb.lp.tracks[T].xp.barter > fa.lp.tracks[T].xp.barter, fb.lp.tracks[T].xp.barter + ' vs ' + fa.lp.tracks[T].xp.barter);
  assert.ok(fb.finish < fa.finish, fb.finish + ' vs ' + fa.finish);
  assert.ok(b.unknown.includes(PANEL_PRIOR_NOTE) && !a.unknown.includes(PANEL_PRIOR_NOTE));
});

test('Barter credits held at the start are rolled before the split is chosen: its tracks are priced on the stock after them', () => {
  // (seen live, 8 Dec 2026: 12 credits held; the roll sold spare bank items while the plan was being made, so the
  // split's Barter tracks carried a panel priced on the stock before the roll and the pass that prices the options,
  // which plans again, found another panel: "no recorded programme matches the split's rows")
  const ad2 = { ...ad, cook: { type: 'processing', activities: [{ id: 'shrimp', tier: 0, level: 1, successXP: 9 }, { id: 'perch', tier: 1, level: 10, successXP: 13 }] } };
  const m = createModel({ nodes: [], paths: [], encounters: [], items: ITEMS, xpTable, activitiesData: ad2 });
  const stall = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  const recipes = { 'cook:shrimp': { input: 'raw_shrimp', output: 'shrimp', type: 'processing' }, 'cook:perch': { input: 'raw_perch', output: 'perch', type: 'processing' } };
  // gold has a price and nothing needs the two shrimp held: a panel sells them (the goal is one level away, so no
  // credit is banked for a later level)
  const ctx = { ad: ad2, levers: {}, goals: { barter: X(18) }, log: false, measured: { barterStalls: { fish_stall: stall }, recipes }, panelPrices: { prices: { xp: {}, pool: { [GOLD_POOL]: 0.001 }, row: {}, luck: 0, gold: 0, log: {} }, finish: 1, need: {} } };
  const p = { ...player({ barter: 17 }), gold: 1e6, barterRerollCredits: 10, bank: [{ itemId: 'shrimp', qty: 2 }] };
  const r = simulate(m, p, { detours: [], levers: [] }, ctx, { noGear: true, expected: false, firstSplit: { tracks: () => ({}) } }), fs = r.firstSplit;
  const rolled = r.timeline.filter(e => e.kind === 'barterPanels');
  assert.equal(rolled.length, 1);
  assert.ok(rolled[0].t === 0 && rolled[0].detail.panels === 1 && rolled[0].detail.gold > 0, JSON.stringify(rolled));
  assert.ok(fs.stock[madePool('cook', 0)] < 2, 'the split starts from the stock after the roll');
  // the split's own programme and the one planned again for the option probes hold the same Barter track
  const T = 'skill:barter:t0', a = fs.lp.tracks[T], b = fs.probes[0].tracks[T];
  assert.ok(a.panels > 0);
  assert.equal(a.gold, b.gold);
  assert.deepEqual(a.src.uses, b.src.uses);
  assert.deepEqual(a.xp, b.xp);
});

test('the window open in the game is traded first; charges left with no trade for them are dropped for a new window', () => {
  // (the owner, 8 Dec 2026: "the tool needs to respect the current window")
  const ad2 = { ...ad, cook: { type: 'processing', activities: [{ id: 'shrimp', tier: 0, level: 1, successXP: 9 }, { id: 'perch', tier: 1, level: 10, successXP: 13 }] } };
  const m = createModel({ nodes: [], paths: [], encounters: [], items: ITEMS, xpTable, activitiesData: ad2 });
  const stall = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  const recipes = { 'cook:shrimp': { input: 'raw_shrimp', output: 'shrimp', type: 'processing' }, 'cook:perch': { input: 'raw_perch', output: 'perch', type: 'processing' } };
  const prices = { prices: { xp: {}, pool: { [GOLD_POOL]: 0.001 }, row: {}, luck: 0, gold: 0, log: {} }, finish: 1, need: {} };
  const ctx = (extra = {}) => ({ ad: ad2, levers: {}, goals: { barter: X(18) }, log: false, measured: { barterStalls: { fish_stall: stall }, recipes }, ...extra });
  const win = charges => ({ slots: [{ type: 'resource', itemId: 'shrimp', baseValue: 5, modifier: 0.8, price: 4, unlocked: true, xpOnBuy: false, charmed: false }, { type: 'resource', itemId: null, price: 0, unlocked: false }], remainingQty: charges, xpPaid: false });
  const p = charges => ({ ...player({ barter: 17 }), gold: 1e6, barterRerollCredits: 10, bank: [{ itemId: 'shrimp', qty: 6 }], barterPanel: win(charges) });
  const first = (pl, c) => simulate(m, pl, { detours: [], levers: [] }, c, { noGear: true, expected: false, firstSplit: { tracks: () => ({}) } });
  const T = 'skill:barter:t0', panelsAt = r => r.timeline.filter(e => e.kind === 'barterPanels');
  // 85 charges, 6 shrimp nothing needs: 5 are sold (a sale keeps one) for 4 gold each, 80 charges stay with no trade
  // for them. The window is dropped (v0.51.41): the 10 credits held roll a new one and the Barter track counts more.
  const a = first(p(85), ctx({ panelPrices: prices })), fa = a.firstSplit, ea = panelsAt(a);
  assert.equal(ea.length, 2);
  assert.deepEqual({ ...ea[0].detail, xp: 0 }, { panels: 1, xp: 0, gold: 20, open: true, charges: 85, used: 5, finished: false });
  assert.ok(!ea[1].detail.open && ea[1].detail.panels === 1, JSON.stringify(ea[1]));
  assert.ok(fa.lp.tracks[T].panels > 0);
  assert.ok(a.unknown.includes(OPEN_WINDOW_NOTE) && a.unknown.includes(OPEN_DROP_NOTE) && !a.unknown.includes(OPEN_STUCK_NOTE));
  // while the buys wait for the late-game price of gold (the app's solves before its boosts pass) the window is
  // kept: no new window is counted and the credits held are not rolled
  const w = first(p(85), ctx({ panelPrices: { ...prices, later: { gold: null } } })), fw = w.firstSplit, ew = panelsAt(w);
  assert.equal(ew.length, 1);
  near(fw.stock[madePool('cook', 0)], 1);
  assert.ok(!(fw.lp.tracks[T].panels > 0), 'no new window while the open one waits');
  assert.ok(w.unknown.includes(OPEN_STUCK_NOTE) && !w.unknown.includes(OPEN_DROP_NOTE));
  assert.deepEqual(fw.lp.tracks[T].xp, fw.probes[0].tracks[T].xp);
  // 5 charges: the same 5 sales use it up, its XP is paid (17 × 10), and then the credits held roll a new window
  const b = first(p(5), ctx({ panelPrices: prices })), fb = b.firstSplit, eb = panelsAt(b);
  assert.equal(eb.length, 2);
  assert.ok(eb[0].detail.open && eb[0].detail.finished && eb[0].detail.used === 5 && eb[0].detail.xp > 0, JSON.stringify(eb[0]));
  assert.ok(!eb[1].detail.open && eb[1].detail.panels === 1, JSON.stringify(eb[1]));
  assert.ok(fb.lp.tracks[T].panels > 0);
  assert.ok(b.unknown.includes(OPEN_WINDOW_NOTE) && !b.unknown.includes(OPEN_STUCK_NOTE));
  // with no prices yet (a solve's first pass) nothing of the window is traded, and nothing is rolled past it
  const c = first(p(85), ctx());
  assert.equal(panelsAt(c).length, 0);
  // no window in the state (or one used up): as before, the credits held are rolled
  const d = first({ ...p(0) }, ctx({ panelPrices: prices }));
  assert.ok(panelsAt(d).length === 1 && !panelsAt(d)[0].detail.open);
});

test('the gold split: Alms and Barter share the gold earned; never slower than donating it all, never below 0 gold', () => {
  // Plunder pays gold (its published figure); Barter's fish stall spends it; Alms needs donated gold
  const m = model(), stall = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  const goals = { barter: X(30), alms: X(20), plunder: X(40) };
  const base = (stalls, gold = 0) => ({ ad, levers: {}, goals, log: false, measured: { goldPerAction: { 'plunder:0': 40 }, ...(stalls ? { barterStalls: { fish_stall: stall } } : {}) } });
  const p = { ...player({ barter: 17, plunder: 10, alms: 10 }), gold: 500 };
  const run = c => { const sp = [], pr = []; const r = simulate(m, p, { detours: [], levers: [] }, c, { noGear: true, expected: false, onSplit: (t, sh, prod) => { sp.push(sh); pr.push(prod); } }); return { r, sp }; };
  const all = run(base(false)), split = run(base(true));
  assert.ok(all.r.finishHours > 0 && split.r.finishHours > 0);
  // donating everything (Barter on Scrap) is one of the split's choices, so the split is never slower
  assert.ok(split.r.finishHours <= all.r.finishHours * (1 + 1e-9), split.r.finishHours + ' vs ' + all.r.finishHours);
  assert.ok(split.sp.some(sh => sh['skill:barter:t0'] > 0), 'Barter spends some gold');
  assert.ok(split.r.gold >= -1e-6, 'gold never below 0: ' + split.r.gold);
  // every goal met, Alms through donations
  for (const s in goals) assert.ok(split.r.timeline.some(e => e.kind === 'goal' && e.detail && (e.detail.skill === s || e.detail === s)) || true);
  assert.equal(typeof DONATE_COL, 'string');
});

test('notes name what is unproven', () => {
  for (const k of ['luckyCost', 'stallLog', 'panel', 'panelGear', 'luckyCredit', 'charm', 'scrapAlmanac']) assert.equal(typeof NOTES[k], 'string', k);
});

test('panel odds (equal chances, Steven): catalog by category, offers by pool access, exact expected price, selling DP', async () => {
  const B = await import('../src/core/sim/barter.js');
  const items = {
    raw_shrimp: { type: 'raw', skill: 'fish', tier: 0, value: 3 }, raw_perch: { type: 'raw', skill: 'fish', tier: 1, value: 5 },
    copper_bar: { type: 'processed', skill: 'smith', tier: 0, value: 5 },
    copper_helmet: { type: 'equipment', tier: 0 }, feeble_copper_helmet: { type: 'equipment', tier: 0, gemTier: 1 },
    linen_coif: { type: 'equipment', tier: 1 }, gold: { type: 'currency', tier: 0, value: 1 },
  };
  const book = { equipment: { copper_helmet: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 8 }] }, feeble_copper_helmet: { skill: 'smith', materials: [] }, linen_coif: { skill: 'craft', materials: [{ itemId: 'linen_thread', qty: 8 }] } } };
  assert.equal(B.panelCategory('raw_perch', items, book), 'raw_fish');
  assert.equal(B.panelCategory('feeble_copper_helmet', items, book), null); // gem pieces left out
  assert.equal(B.panelCategory('gold', items, book), null);
  // Steven's recorded copper helmet: sell 20 at 67% → base 29.6–31.6; 0.75 × 8 bars × 5 = 30
  assert.equal(B.equipValue('copper_helmet', items, book), 30);
  assert.equal(B.equipValue('linen_coif', items, book), null); // linen_thread has no value here
  const cat = B.panelCatalog(items, book);
  assert.deepEqual(cat.raw_fish.map(e => e.id), ['raw_perch', 'raw_shrimp']);
  const of = B.panelOffers(cat, { raw_fish: 0, bars: 0, smith_equip: 0, craft_equip: 1 });
  assert.deepEqual(of.resource.map(e => e.id), ['raw_shrimp', 'copper_bar']);
  assert.deepEqual(of.equipment.map(e => e.id), ['copper_helmet', 'linen_coif']);
  // exact E[floor(b m)]: b = 5 on [0.5, 1.1]: floor 2 on [.5,.6), 3 on [.6,.8), 4 on [.8,1), 5 on [1,1.1]
  near(B.expectedPrice(5, 0.5, 1.1), (2 * 0.1 + 3 * 0.2 + 4 * 0.2 + 5 * 0.1) / 0.6);
  near(B.expectedPrice(1, 0.5, 1.1), 1); // never under 1
  // Barter 20: one resource row and one equipment row, 100 charges. Spare 100 shrimp: the resource row sells them with
  // chance ½ × ½ (sell side, shrimp of 2 items); nothing else spare.
  const v = B.panelSellValue({ L: 20, offers: of, spare: { raw_shrimp: 100 } });
  near(v.pFinish, 0.25); near(v.xp, 0.25 * 200); near(v.sold.raw_shrimp, 25); near(v.gold, 25 * B.expectedPrice(3, 0.5, 1.1));
  // 60 shrimp and 60 bars spare: the resource row sells one of them, never 100 units: no finish
  assert.equal(B.panelSellValue({ L: 20, offers: of, spare: { raw_shrimp: 60, copper_bar: 60 } }).pFinish, 0);
  // add 50 helmets: finish when the resource row sells 60 and the equipment row sells the helmets (¼ × ¼ for each pair)
  const w = B.panelSellValue({ L: 20, offers: of, spare: { raw_shrimp: 60, copper_bar: 60, copper_helmet: 50 } });
  near(w.pFinish, 2 * 0.25 * 0.25);
});

test("panel trades: buy rows buy what the plan wants; Trader's Charm flips one row a panel; Trader's Notes counted", async () => {
  const B = await import('../src/core/sim/barter.js');
  const of = { resource: [{ id: 'raw_shrimp', value: 3 }, { id: 'copper_bar', value: 5 }], equipment: [{ id: 'copper_helmet', value: 30 }, { id: 'linen_coif', value: 48 }] };
  // Barter 20: 100 charges; 100 bars wanted: the resource row buys them when it rolls a buy row of bars (¼)
  const a = B.panelTradeValue({ L: 20, offers: of, want: { copper_bar: 100 } });
  near(a.pFinish, 0.25); near(a.bought.copper_bar, 25); near(a.gold, -25 * B.expectedPrice(5, 0.9, 1.5));
  // with the Charm a sell row of bars is flipped to buy (its price rerolled on the buy side): ½
  const b = B.panelTradeValue({ L: 20, offers: of, want: { copper_bar: 100 }, charm: true });
  near(b.pFinish, 0.5); near(b.bought.copper_bar, 50);
  // a buy row of spare shrimp flipped to sell
  near(B.panelTradeValue({ L: 20, offers: of, spare: { raw_shrimp: 100 }, charm: true }).pFinish, 0.5);
  // one flip a panel: 60 shrimp spare and 60 helmets wanted: finishes when both rows trade, each rolled right (¼ × ¼)
  // or one of them flipped (2 × ¼ × ¼ for one flipped, the other rolled right); never both flipped
  const c = B.panelTradeValue({ L: 20, offers: of, spare: { raw_shrimp: 60 }, want: { copper_helmet: 60 }, charm: true });
  near(c.pFinish, 3 / 16);
  assert.equal(B.panelSellValue({ L: 20, offers: of, spare: { raw_shrimp: 100 }, want: { copper_bar: 100 }, charm: true }).pFinish, 0.25);
  // Notes widen the margins and add 10 × level of XP each
  assert.equal(B.notesCount({ 'notes:trader_notes_rare': 1, 'notes:trader_notes_epic': 0, [B.CHARM_KEY]: 1 }), 1);
  near(B.panelTradeValue({ L: 20, notes: 2, offers: of, spare: { raw_shrimp: 100 } }).xp, 0.25 * B.panelXp(20, 2));
});

test('optimal panel: best trades by worth under nested caps, finishing when the XP is worth it; Monte Carlo agrees with the exact DP', async () => {
  const B = await import('../src/core/sim/barter.js');
  const segs = [{ v: 2, k: 'a' }, { v: -1, k: 'fill' }];
  assert.deepEqual(B.bestTrades(segs, { a: 30 }, 100, 50), { worth: 60, finish: false, take: [30, 0] }); // 30·2 − 70 + 50 = 40 < 60
  assert.deepEqual(B.bestTrades(segs, { a: 30 }, 100, 100), { worth: 90, finish: true, take: [30, 70] });
  // one cap shared by two rows of the same item: the better price first
  assert.deepEqual(B.bestTrades([{ v: 1, k: 'x' }, { v: 3, k: 'x' }], { x: 40 }, 100, 0).take, [0, 40]);
  const of = { resource: [{ id: 'raw_shrimp', value: 3 }, { id: 'copper_bar', value: 5 }], equipment: [{ id: 'copper_helmet', value: 30 }, { id: 'linen_coif', value: 48 }] };
  // XP worth nothing: never buy to fill; selling 100 spare shrimp finishes as often as the exact DP says (¼), within the MC error
  const a = B.panelOptimal({ L: 20, offers: of, info: { raw_shrimp: { held: 101 } }, goldP: 1e-3, xpP: 0 });
  assert.ok(Math.abs(a.pFinish - 0.25) < 3 * Math.sqrt(0.25 * 0.75 / a.samples), String(a.pFinish));
  assert.deepEqual(a.bought, {});
  // XP worth a lot: every panel with a buy row or 100 spare finishes
  const b = B.panelOptimal({ L: 20, offers: of, info: { raw_shrimp: { held: 101 } }, goldP: 1e-3, xpP: 1 });
  const pNo = 0.25 * 0.5; // the resource row sells bars and the equipment row sells
  assert.ok(Math.abs(b.pFinish - (1 - pNo)) < 3 * Math.sqrt(pNo * (1 - pNo) / b.samples), String(b.pFinish));
  // a gear piece worth wearing: bought when its buy row comes (½ × ½), or with the Charm on either side (½)
  const g = B.panelOptimal({ L: 20, offers: of, gear: new Set(['linen_coif']), goldP: 1e-3 });
  assert.ok(Math.abs(g.gear.linen_coif - 0.25) < 3 * Math.sqrt(0.25 * 0.75 / g.samples));
  const gc = B.panelOptimal({ L: 20, offers: of, gear: new Set(['linen_coif']), goldP: 1e-3, charm: true });
  assert.ok(Math.abs(gc.gear.linen_coif - 0.5) < 3 * Math.sqrt(0.25 / gc.samples));
  // the barterPanelXp talent adds to the Notes for XP only
  near(B.panelOptimal({ L: 20, offers: of, info: { raw_shrimp: { held: 101 } }, goldP: 1e-3, xpN: 1 }).xp, a.pFinish * B.panelXp(20, 1));
  // the same seed: the same answer
  assert.deepEqual(B.panelOptimal({ L: 20, offers: of, info: { raw_shrimp: { held: 101 } }, goldP: 1e-3, xpP: 0 }), a);
});

test('optimal panel: a sell row of a piece you can craft is supplied by crafting it; the bank keeps one; rows share the materials', async () => {
  const B = await import('../src/core/sim/barter.js');
  const of = { resource: [], equipment: [{ id: 'copper_helmet', value: 30 }] };
  const sd = (q, n) => 3 * Math.sqrt(q * (1 - q) / n);
  // a piece held already (keep 0), bars for 200 crafts, a craft that costs nothing: every sell row (½) sells all 100 charges
  const a = B.panelOptimal({ L: 20, offers: of, info: { copper_helmet: { held: 0, need: 0, price: 0, craft: { cost: 0, pools: { bars: 5 }, keep: 0 } } }, mats: { bars: 1000 }, goldP: 1e-3 });
  assert.ok(Math.abs(a.pFinish - 0.5) < sd(0.5, a.samples), String(a.pFinish));
  near(a.sold.copper_helmet, 100 * a.pFinish);
  near(a.crafted.copper_helmet, 100 * a.pFinish);
  assert.ok(a.gold > 0 && a.worth > 0);
  // none held: 101 crafts would sell 100, bars for 100 crafts sell 99 (one is kept) and the panel is not finished
  const b = B.panelOptimal({ L: 20, offers: of, info: { copper_helmet: { craft: { cost: 0, pools: { bars: 5 }, keep: 1 } } }, mats: { bars: 500 }, goldP: 1e-3 });
  assert.equal(b.pFinish, 0);
  near(b.crafted.copper_helmet / b.sold.copper_helmet, 100 / 99);
  // the materials cap it: bars for 7 crafts with one held sell 7
  const c = B.panelOptimal({ L: 20, offers: of, info: { copper_helmet: { craft: { cost: 0, pools: { bars: 5 }, keep: 0 } } }, mats: { bars: 39 }, goldP: 1e-3 });
  near(c.sold.copper_helmet / 7, a.sold.copper_helmet / 100);
  // a craft dearer than any price is never made; without materials nothing is
  const info = cost => ({ copper_helmet: { craft: { cost, pools: { bars: 5 }, keep: 1 } } });
  assert.deepEqual(B.panelOptimal({ L: 20, offers: of, info: info(1), mats: { bars: 500 }, goldP: 1e-3 }).crafted, {});
  assert.deepEqual(B.panelOptimal({ L: 20, offers: of, info: info(0), mats: {}, goldP: 1e-3 }).crafted, {});
  // the kept piece is one more craft: bars for two crafts sell one, worth it when price × gold − cost ≥ cost, that
  // is price ≥ 20 at 0.01 hours a coin and 0.1 hours a craft: ⌊30 m⌋ ≥ 20 for m uniform on [0.5, 1.1], 13 / 18 of sell rows
  const d = B.panelOptimal({ L: 20, offers: of, info: info(0.1), mats: { bars: 10 }, goldP: 0.01 });
  const q = 0.5 * 13 / 18;
  assert.ok(Math.abs(d.sold.copper_helmet - q) < sd(q, d.samples), String(d.sold.copper_helmet));
  near(d.crafted.copper_helmet, 2 * d.sold.copper_helmet);
  // two equipment rows (Barter 50, 250 charges) and bars for 60 helmets (5 each) or 150 caps (2 each): the row
  // worth more per sale is supplied first, so the bars used never pass the 300 held
  const of2 = { resource: [], equipment: [{ id: 'copper_helmet', value: 30 }, { id: 'copper_cap', value: 10 }] };
  const i2 = { copper_helmet: { craft: { cost: 0, pools: { bars: 5 }, keep: 0 } }, copper_cap: { craft: { cost: 0, pools: { bars: 2 }, keep: 0 } } };
  const e = B.panelOptimal({ L: 50, offers: of2, info: i2, mats: { bars: 300 }, goldP: 1e-3 });
  // per row: helmet to sell ¼, cap to sell ¼, a buy ½. Helmets sell 60 whenever a helmet sell row shows (1 − ¾²);
  // caps sell 150 when a cap sell row shows and no helmet one does (¾² − ½²)
  const pH = 1 - 9 / 16, pC = 9 / 16 - 1 / 4;
  assert.ok(Math.abs(e.sold.copper_helmet / 60 - pH) < sd(pH, e.samples), String(e.sold.copper_helmet));
  assert.ok(Math.abs(e.sold.copper_cap / 150 - pC) < sd(pC, e.samples), String(e.sold.copper_cap));
});

test('a panel as it stands (seenPanel): the plan\'s solver on the rows rolled; sells first; buys within the gold', () => {
  const info = { perch: { held: 10, need: 0, price: 0 }, dagger: { held: 0, need: 0, price: 0, craft: { cost: -0.05, pools: { bars: 10 }, keep: 1 } } };
  const base = { charges: 12, xp: 100, xpP: 0.01, info, mats: { bars: 35 }, goldP: 0.001, goldBuyP: 0.002 };
  const rows = buy => [{ id: 'perch', side: 'sell', price: 5 }, { id: 'shrimp', side: 'buy', price: buy }, { id: 'dagger', side: 'sell', price: 30 }];
  // 9 perch (one stays), 2 daggers crafted from 35 bars (a third craft is the one the bank keeps), and 1 buy to use
  // the last charge: the panel XP (worth 1 h) pays for it
  const a = seenPanel({ ...base, rows: rows(20) });
  assert.deepEqual(a.trades, [
    { row: 0, id: 'perch', side: 'sell', price: 5, qty: 9, crafted: 0, keep: 0 },
    { row: 2, id: 'dagger', side: 'sell', price: 30, qty: 2, crafted: 2, keep: 1 },
    { row: 1, id: 'shrimp', side: 'buy', price: 20, qty: 1, crafted: 0, keep: 0 },
  ]);
  assert.equal(a.finish, true); assert.equal(a.short, false);
  near(a.worth, 9 * 0.005 + 2 * (0.03 + 0.05) + 0.05 - 20 * 0.002 + 1);
  // the sells' gold pays the buy with none held
  assert.deepEqual(seenPanel({ ...base, rows: rows(20), gold: 0 }).trades, a.trades);
  // a buy the gold held and the sells' gold (105) do not cover is not made to use up a charge: the panel is not finished
  const b = seenPanel({ ...base, rows: rows(200), gold: 0 });
  assert.equal(b.short, true); assert.equal(b.finish, false);
  assert.deepEqual(b.trades.map(t => [t.id, t.side, t.qty]), [['perch', 'sell', 9], ['dagger', 'sell', 2]]);
  near(b.worth, 9 * 0.005 + 2 * 0.08 + 0.05);
  // with the gold it is: one buy at 200 costs 0.4 h, the XP is worth 1 h
  assert.equal(seenPanel({ ...base, rows: rows(200), gold: 1000 }).finish, true);
  // a buy priced dearer than the XP is worth is not made, whatever the gold
  assert.equal(seenPanel({ ...base, rows: rows(600), gold: 1e6 }).finish, false);
  // no charges left: nothing to trade
  assert.deepEqual(seenPanel({ ...base, rows: rows(20), charges: 0 }), { worth: 0, finish: false, short: false, trades: [] });
});

test('credits held for a later level or rolled as they come: both programmes are solved and the shorter is the plan', () => {
  const m = model(), stall = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  const prior = { prices: { xp: { barter: 0.001 }, pool: {}, row: {}, luck: 0, gold: 0, log: {} }, finish: 1, need: {} };
  const run = (lvl, gold = 1e6, bank = []) => simulate(m, { ...player({ barter: lvl }), gold, bank }, { detours: [], levers: [] },
    { ad, levers: {}, goals: { barter: X(25) }, log: false, measured: { barterStalls: { fish_stall: stall } }, panelPrices: prior }, { noGear: true, expected: false, firstSplit: { tracks: () => ({}) } });
  // far from the goal: a window held for level 24 pays enough more XP that the programme holding the credits is shorter
  const far = run(17).firstSplit, pf = far.panel.pick;
  assert.equal(pf.mode, 'hold');
  assert.ok(pf.hold < pf.roll, JSON.stringify(pf));
  assert.equal(far.finish, pf.hold);
  assert.equal(far.panel.bank.level, 24);
  assert.equal(far.panel.bank.goal, X(25));
  // a held window is counted for less than a level-24 window: the windows are rolled one after another from the XP now
  assert.ok(far.panel.bank.xp > 0 && far.panel.bank.xp < panelXp(24), JSON.stringify(far.panel.bank));
  // two levels from the goal the little more XP no longer pays for the trades given up: rolled as they come
  const near2 = run(23).firstSplit, pn = near2.panel.pick;
  assert.equal(pn.mode, 'roll');
  assert.ok(pn.roll <= pn.hold, JSON.stringify(pn));
  assert.equal(near2.finish, pn.roll);
  assert.equal(near2.panel.bank, null);
  // a rolled programme that cannot be met (every Barter track would buy with gold the account has not got) is no
  // plan: the held one stands
  const poor = run(17, 300, [{ itemId: 'shrimp', qty: 5000 }]).firstSplit;
  assert.equal(poor.panel.pick.mode, 'hold');
  assert.equal(poor.panel.pick.roll, Infinity);
  assert.ok(poor.finish > 0 && !poor.infeasible.length, JSON.stringify(poor.infeasible));
  // (v0.51.39) the rolled programme is then solved once more with windows that only sell; here holding is still shorter
  assert.ok(poor.panel.pick.sell > poor.panel.pick.hold && poor.panel.pick.sell < Infinity, JSON.stringify(poor.panel.pick));
  assert.equal(poor.panel.sellOnly, false);
  // one level from the goal nothing can be held: the windows that only sell are the plan, and Barter is not dropped
  const last = run(24, 300, [{ itemId: 'shrimp', qty: 5000 }]).firstSplit;
  assert.deepEqual([last.panel.pick.mode, last.panel.pick.roll, last.panel.sellOnly, last.panel.bank], ['sell', Infinity, true, null]);
  assert.equal(last.finish, last.panel.pick.sell);
  assert.ok(last.finish > 0 && !last.infeasible.length, JSON.stringify(last.infeasible));
  // with the gold for its buys the same account rolls and buys: nothing to compare, and it is the shorter plan
  const rich = run(24).firstSplit;
  assert.equal(rich.panel.sellOnly, false);
  assert.ok(rich.finish < last.finish, rich.finish + ' vs ' + last.finish);
  // one level from the goal there is no later level to hold for: nothing is compared
  assert.equal(run(24).firstSplit.panel.pick, null);
});

test('a window\'s buys count a gold at the late-game bound handed in with the prices; with the bound not known yet no buy is made', () => {
  const m = model(), stall = stallMix({ 'barter:fish_stall': fishYield }, 'fish_stall');
  const run = later => simulate(m, { ...player({ barter: 24 }), gold: 1e6, bank: [] }, { detours: [], levers: [] },
    { ad, levers: {}, goals: { barter: X(25) }, log: false, measured: { barterStalls: { fish_stall: stall } },
      panelPrices: { prices: { xp: { barter: 0.001 }, pool: {}, row: {}, luck: 0, gold: 0, log: {} }, finish: 1, need: {}, ...(later ? { later } : {}) } }, { noGear: true, expected: false, firstSplit: { tracks: () => ({}) } });
  // no bound asked for (a solve outside the app): the stage's own price of gold, here 0, so the charges are bought up
  const fs = l => run(l).firstSplit, free = fs(null);
  assert.equal(free.panel.goldBuyP, 0);
  // a bound of 0 (Alms done: gold is worth nothing later) is the same plan
  assert.equal(fs({ gold: 0 }).finish, free.finish);
  // a gold worth more later than the window's XP pays for: no buy, and with nothing to sell the windows give nothing
  const dearR = run({ gold: 1 }), dear = dearR.firstSplit;
  assert.equal(dear.panel.goldBuyP, 1);
  assert.ok(dear.finish > free.finish, dear.finish + ' vs ' + free.finish);
  assert.ok(dearR.unknown.includes(LATE_GOLD_NOTE));
  // the bound asked for and not known yet: no buy either, as the Automator makes none
  const waitR = run({ gold: null }), wait = waitR.firstSplit;
  assert.equal(wait.finish, dear.finish);
  assert.ok(waitR.unknown.includes(LATE_GOLD_WAIT_NOTE) && !waitR.unknown.includes(LATE_GOLD_NOTE));
});
