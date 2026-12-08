// Crafts for XP alone (simulate.js craftCols' XP columns, XP_CRAFT_NOTE): a craft takes no time, so every open recipe
// made from material pools is a way to turn materials into XP, whatever the account owns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate, XPC } from '../src/core/sim/simulate.js';
import { nowPrices } from '../src/core/sim/optionValue.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const near = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), a + ' vs ' + b);
// Mine and Smith tier 0. Bars make a dagger (20 XP for 10 bars), a helmet (16 for 8: the same XP a bar), a
// platebody (32 for 4,000: worse) and a whetstone (no XP).
const items = {
  copper_ore: { type: 'raw', skill: 'mine', tier: 0 }, copper_bar: { type: 'processed', skill: 'smith', tier: 0 },
  copper_helmet: { type: 'equipment', tier: 0 }, copper_dagger: { type: 'equipment', tier: 0 }, copper_whetstone: { type: 'equipment', tier: 0 }, copper_platebody: { type: 'equipment', tier: 0 },
};
const book = {
  equipment: {
    copper_helmet: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 8 }], xpPerCraft: 16 },
    copper_platebody: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 4000 }], xpPerCraft: 32 },
    copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 20 },
    copper_whetstone: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 0 },
  },
  finishing: [], whetstoneBp: { copper_whetstone: 1 }, blueprintAlms: [15, 35, 55, 70, 85],
};
const ad = {
  mine: { type: 'gathering', activities: [{ id: 'copper_ore', tier: 0, level: 1, successXP: 8 }] },
  smith: { type: 'processing', activities: [{ id: 'copper_bar', tier: 0, level: 1, successXP: 9 }] },
};
const recipes = { 'smith:copper_bar': { input: 'copper_ore', output: 'copper_bar' }, 'mine:copper_ore': { output: 'copper_ore' } };
const model = () => createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
const player = bars => ({ skills: { mine: { level: 1, xp: 0 }, smith: { level: 1, xp: 0 }, alms: { level: 1, xp: 0 } }, pets: {}, capes: {}, unlocks: {}, collections: {}, bank: bars ? [{ itemId: 'copper_bar', qty: bars }] : [] });
const ctx = { ad, levers: {}, measured: { recipes }, goals: { smith: X(8) }, recipeBook: book };
const none = { detours: [], levers: [] };
const DAGGER = XPC + 'copper_dagger:smith';
const crafts = r => r.timeline.filter(e => e.kind === 'xpCraft');

test('the split offers one column per recipe no other beats: the dagger (the helmet ties it, the platebody is worse, the whetstone pays no XP)', () => {
  const r = simulate(model(), player(0), none, ctx, { firstSplit: {} });
  const cols = r.firstSplit.lp.aux.cols;
  assert.deepEqual(Object.keys(cols).filter(k => k.startsWith(XPC)), [DAGGER]);
  assert.deepEqual(cols[DAGGER], { xp: { smith: 20 }, uses: { 'made:smith:t0': 10 } });
  // the split makes the bars and crafts them: 2 XP more a bar than smelting alone
  assert.ok(r.firstSplit.lp.production[DAGGER] > 0);
  const off = simulate(model(), player(0), none, ctx, { firstSplit: {}, noXpCrafts: true });
  assert.deepEqual(Object.keys((off.firstSplit.lp.aux && off.firstSplit.lp.aux.cols) || {}).filter(k => k.startsWith(XPC)), []);
  assert.ok(r.firstSplit.finish < off.firstSplit.finish);
  // ctx.noXpCrafts is the same switch
  assert.equal(simulate(model(), player(0), none, { ...ctx, noXpCrafts: true }, { firstSplit: {} }).firstSplit.finish, off.firstSplit.finish);
});

test('a run crafts the bars it makes for their XP as they come and ends with none; it finishes sooner than without the crafts', () => {
  const off = simulate(model(), player(0), none, ctx, { noXpCrafts: true });
  const r = simulate(model(), player(0), none, ctx);
  assert.ok(r.finishHours > 0 && r.finishHours < off.finishHours, r.finishHours + ' vs ' + off.finishHours);
  // a split held over a level keeps crafting every bar its tracks make at the new rates
  assert.ok(Math.abs(r.stock['made:smith:t0'] || 0) < 1e-6, JSON.stringify(r.stock));
  assert.equal(crafts(off).length, 0);
  assert.ok(r.unknown.some(n => n.startsWith('crafts for XP alone')), JSON.stringify(r.unknown));
  // with the split chosen again at every event no ore is left either, and the run is no slower
  const fresh = simulate(model(), player(0), none, ctx, { replanAlways: true });
  assert.ok(fresh.finishHours <= r.finishHours * (1 + 1e-9), fresh.finishHours + ' vs ' + r.finishHours);
  assert.ok(Math.abs(fresh.stock['made:smith:t0'] || 0) < 1e-6 && Math.abs(fresh.stock['raw:mine:t0'] || 0) < 1e-6, JSON.stringify(fresh.stock));
});

test('bars in the bank are crafted at once: 80 bars are 8 daggers and 160 Smith XP at t = 0', () => {
  const r = simulate(model(), player(80), none, ctx);
  const c = crafts(r)[0];
  assert.equal(c.t, 0);
  assert.equal(c.detail.id, DAGGER);
  near(c.detail.crafts, 8);
  near(c.detail.xp.smith, 160);
  assert.ok(r.finishHours < simulate(model(), player(0), none, ctx).finishHours);
});

test('bars that cover the whole goal: no hour is needed, the crafts are made and the run is done at t = 0', () => {
  const r = simulate(model(), player(5000), none, ctx);
  assert.equal(r.finishHours, 0, JSON.stringify(r.blocking));
  const c = crafts(r);
  assert.equal(c.length, 1);
  near(c[0].detail.crafts, X(8) / 20);
  near(r.stock['made:smith:t0'], 5000 - 10 * X(8) / 20);
  // the first split of that account has nothing left to plan
  const fs = simulate(model(), player(5000), none, ctx, { firstSplit: {} });
  assert.equal(fs.firstSplit, undefined);
  assert.equal(crafts(fs).length, 1);
});

test('the solve of today\'s state lists the crafts for XP alone its split makes (the snapshot\'s xpCrafts), for the Automator\'s crafting step', () => {
  const s = nowPrices(model(), player(80), ctx);
  assert.equal(s.error, undefined);
  assert.equal(s.xpCrafts.length, 1);
  const c = s.xpCrafts[0];
  assert.deepEqual([c.id, c.skill, c.uses, c.xp], ['copper_dagger', 'smith', { 'made:smith:t0': 10 }, { smith: 20 }]);
  // in all over the split's hours: the 8 the bank's 80 bars cover and the ones from the bars it will make
  assert.ok(c.crafts > 8 && c.crafts * 20 < X(8), String(c.crafts));
  assert.deepEqual(nowPrices(model(), player(80), { ...ctx, noXpCrafts: true }).xpCrafts, []);
});

// What today's stage leaves over and the stage after (stages.js: materials today's stage has no use for).
import { stageOf, stageCtx, stagePrices } from '../src/core/sim/stages.js';
test('the stage after starts from what today\'s stage leaves: its price of a left-over material and its draw are in the snapshot', () => {
  const m = model(), c = { ...ctx, goals: undefined };
  const at = bars => {
    const p = player(bars), s = nowPrices(m, p, c, { staged: true });
    const fs = simulate(m, p, {}, stageCtx(m, p, c, stageOf(m, p)), { expected: false, firstSplit: {} }).firstSplit;
    return { p, s, fs, bare: stagePrices(m, p, c, stageOf(m, p), s.stage.left, []) };
  };
  // 3,000 bars: today's stage crafts some of them and has no price for them; the stage after uses the rest up
  const A = at(3000), BAR = 'made:smith:t0';
  assert.ok(!(A.s.prices.pool[BAR] > 0));
  near(A.fs.left[BAR], 3000 - A.s.need[BAR]);
  assert.ok(A.fs.left[BAR] > 100);
  const nx = A.s.stage.next;
  assert.ok(nx.pools[BAR] > 0);
  near(nx.need[BAR], A.fs.left[BAR], 1e-6);
  // it is the stage after solved from that stock, which is faster than from none, by at least the price of each unit
  // (its hours are convex in its stock: the price at the stock left is the least a unit is worth to it)
  const with_ = stagePrices(m, A.p, c, stageOf(m, A.p), A.s.stage.left, [], A.fs.left);
  near(nx.hours, with_.hours);
  near(nx.pools[BAR], with_.pools[BAR]);
  assert.ok(A.bare.hours - nx.hours >= nx.pools[BAR] * A.fs.left[BAR] * (1 - 1e-9));
  // a solve told its starting stock starts from it
  const q = simulate(m, A.p, {}, { ...stageCtx(m, A.p, c, stageOf(m, A.p)), stockAt: { [BAR]: 7 } }, { expected: false, firstSplit: {} }).firstSplit;
  assert.equal(q.stock[BAR], 7);
  // 50,000 bars: more than the stage after uses, so its price there is 0, and what it draws down is still named
  const B = at(50000), nb = B.s.stage.next;
  assert.equal(nb.pools[BAR], undefined);
  assert.ok(nb.need[BAR] > 1000 && nb.need[BAR] < B.fs.left[BAR]);
  assert.ok(nb.hours < B.bare.hours);
  // no bank: nothing is left, and the stage after is the one from no stock
  const Z = at(0);
  assert.deepEqual(Z.fs.left, {}); assert.deepEqual(Z.s.stage.next.pools, {}); assert.deepEqual(Z.s.stage.next.need, {});
  near(Z.s.stage.next.hours, Z.bare.hours);
});
