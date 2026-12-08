// The Automator's Barter panel trades (app/barterPanel.js): a sell row of a piece that can be crafted is supplied by
// crafting it then.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBarterPanel } from '../src/app/barterPanel.js';

function setup({ bank, slots, charges = 100, craftable = null, rates = { barter: 0 } }) {
  const sent = [];
  const player = { skills: { barter: { level: 20 } }, bank: [{ itemId: 'gold', qty: 0 }, ...bank], unlocks: {}, barterPanel: { remainingQty: charges, slots }, barterRerollCredits: 0 };
  const conn = {
    state: { player },
    send: (type, d) => { sent.push([type, d]); if (type === 'barter_sell') { conn._msg('barter_result'); } },
    onMessage: fn => { conn._msg = fn; return () => {}; },
    waitFor: async f => { if (!f()) throw new Error('no answer'); },
  };
  const planner = { valueContext: () => ({ econ: { value: id => (id === 'gold' ? 0.001 : id === 'tin_bar' ? 0.002 : 0.05) }, rates }) };
  const crafted = [];
  const crafting = craftable && {
    craftable: (m, id) => craftable[id] || null,
    craftFor: async (m, c, n) => { crafted.push([c.id, n]); const b = player.bank.find(e => e.itemId === c.id); if (b) b.qty += n; else player.bank.push({ itemId: c.id, qty: n }); return true; },
  };
  const cfg = { paceMin: 0, paceMax: 0 };
  return { bp: createBarterPanel({ conn, cfg, planner, status: () => {}, crafting }), sent, crafted, player };
}
const sellRow = (itemId, price) => ({ unlocked: true, itemId, price, xpOnBuy: false });

test('a sell row of a piece the materials cover: crafted, then sold; one more is crafted when the bank holds none', async () => {
  // a tin axe sells for 100 gold (0.1 hours); a craft costs 20 bars × 0.002 = 0.04 hours less its XP's worth (0.01)
  const cr = { id: 'tin_axe', name: 'Tin axe', skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 20 }], xp: 55, max: 8, cost: 0.03 };
  const a = setup({ bank: [{ itemId: 'tin_bar', qty: 160 }], slots: [sellRow('tin_axe', 100)], craftable: { tin_axe: cr } });
  const pl = a.bp.plan({});
  // none held: 8 crafts sell 7 (the bank keeps one)
  assert.equal(pl.trades.length, 1);
  assert.deepEqual([pl.trades[0].qty, pl.trades[0].keep, pl.trades[0].craft.id], [7, 1, 'tin_axe']);
  assert.ok(Math.abs(pl.trades[0].per - (0.1 - 0.03)) < 1e-12);
  await a.bp.apply({});
  assert.deepEqual(a.crafted, [['tin_axe', 8]]);
  assert.deepEqual(a.sent, [['barter_sell', { slotIndex: 0, quantity: 7 }]]);
  // one held already: the 8 crafts are all sold, and nothing held is sold (1 − 1 = 0)
  const b = setup({ bank: [{ itemId: 'tin_axe', qty: 1 }], slots: [sellRow('tin_axe', 100)], craftable: { tin_axe: cr } });
  assert.deepEqual(b.bp.plan({}).trades.map(t => [t.qty, t.keep, !!t.craft]), [[8, 0, true]]);
  await b.bp.apply({});
  assert.deepEqual([b.crafted, b.sent], [[['tin_axe', 8]], [['barter_sell', { slotIndex: 0, quantity: 8 }]]]);
});

test('a craft dearer than the sale is not made; without the crafting module the row sells only what the bank holds', () => {
  const dear = { id: 'tin_axe', name: 'Tin axe', skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 20 }], xp: 55, max: 8, cost: 0.2 };
  assert.deepEqual(setup({ bank: [], slots: [sellRow('tin_axe', 100)], craftable: { tin_axe: dear } }).bp.plan({}).trades, []);
  // the one kept piece is not covered by a single sale: 2 crafts would sell 1 for 0.1 − 0.07, less the kept craft 0.07
  const thin = { ...dear, max: 2, cost: 0.07 };
  assert.deepEqual(setup({ bank: [], slots: [sellRow('tin_axe', 100)], craftable: { tin_axe: thin } }).bp.plan({}).trades, []);
  const held = setup({ bank: [{ itemId: 'tin_axe', qty: 4 }], slots: [sellRow('tin_axe', 100)] });
  assert.deepEqual(held.bp.plan({}).trades.map(t => [t.qty, !!t.craft]), [[3, false]]);
});

// --- at the plan's prices (planner.livePricer(): the solve's own panel inputs, sim/barter.js seenPanel) ---
function setupPlan({ bank, slots, charges = 5, panel, stock = null, later = { gold: 0.00003, luck: 0 }, recipes = null, credits = 0, level = 20 }) {
  const sent = [], crafted = [];
  const player = { skills: { barter: { level } }, bank, unlocks: {}, barterPanel: { remainingQty: charges, slots }, barterRerollCredits: credits };
  const conn = {
    state: { player },
    send: (type, d) => { sent.push([type, d]); if (type === 'barter_sell' || type === 'barter_buy') conn._msg('barter_result'); },
    onMessage: fn => { conn._msg = fn; return () => {}; },
    waitFor: async f => { if (!f()) throw new Error('no answer'); },
  };
  const planner = { valueContext: () => { throw new Error('the old estimate is not read with the plan\'s prices on'); }, livePricer: () => ({ snap: { panel }, stock: () => stock, later: () => later }) };
  const crafting = recipes && {
    recipeOf: (m, id) => recipes[id] || null,
    craftFor: async (m, c, n) => { crafted.push([c.id, n]); const b = player.bank.find(e => e.itemId === c.id); if (b) b.qty += n; else player.bank.push({ itemId: c.id, qty: n }); return true; },
  };
  return { bp: createBarterPanel({ conn, cfg: { paceMin: 0, paceMax: 0 }, planner, status: () => {}, crafting }), sent, crafted, player };
}
const buyRow = (itemId, price) => ({ unlocked: true, itemId, price, xpOnBuy: true });
// the stage has no use for leather (spare), uses up every tin bar (priced), and prices a Barter XP at 0.0003 h:
// a level-20 panel pays 200 XP, worth 0.06 h
const PANEL = { L: 20, notes: 0, xpN: 0, goldP: 0, xpP: 0.0003, gear: {}, mats: {}, bank: null, info: { leather: { held: 4, need: 0, price: 0 }, tin_bar: { held: 10, need: 48, price: 0.002 } } };
const BANK = () => [{ itemId: 'gold', qty: 100 }, { itemId: 'leather', qty: 4 }, { itemId: 'tin_bar', qty: 10 }];
const SLOTS = [sellRow('leather', 3), sellRow('tin_bar', 9), buyRow('shrimp', 10)];
const brief = pl => pl.trades.map(t => [t.side, t.itemId, t.qty]);

test('at the plan\'s prices: spare units are sold first, then the cheapest way to use up the charges while the panel XP pays for it', async () => {
  const a = setupPlan({ bank: BANK(), slots: SLOTS, panel: PANEL });
  const pl = a.bp.plan({});
  // 3 leather (one stays); the 2 charges left: a buy costs 10 gold at most 0.0003 h, a tin bar sold 0.002 h
  assert.equal(pl.source, 'plan');
  assert.deepEqual(brief(pl), [['sell', 'leather', 3], ['buy', 'shrimp', 2]]);
  assert.equal(pl.finish, true);
  assert.ok(Math.abs(pl.worth - (0.06 - 2 * 10 * 0.00003)) < 1e-12, String(pl.worth));
  await a.bp.apply({});
  assert.deepEqual(a.sent, [['barter_sell', { slotIndex: 0, quantity: 3 }], ['barter_buy', { slotIndex: 2, quantity: 2 }]]);
  // the late-game price of gold is not known yet: no buy; the charges go to the tin bars (0.004 h for 0.06 h of XP)
  const b = setupPlan({ bank: BANK(), slots: SLOTS, panel: PANEL, later: null });
  assert.deepEqual(brief(b.bp.plan({})), [['sell', 'leather', 3], ['sell', 'tin_bar', 2]]);
  assert.match(b.bp.plan({}).wait, /buys wait/);
  // a Barter XP worth nothing: only what costs nothing is traded, and the panel is not finished
  const c = setupPlan({ bank: BANK(), slots: SLOTS, panel: { ...PANEL, xpP: 0 } });
  assert.deepEqual([brief(c.bp.plan({})), c.bp.plan({}).finish], [[], false]);
  // the solve has not priced its panels yet (its first pass): nothing is traded, nothing rerolled
  const d = setupPlan({ bank: BANK(), slots: SLOTS, panel: null, charges: 0, credits: 20 });
  assert.deepEqual([d.bp.plan({}).trades, d.bp.plan({}).reroll], [[], false]);
});

test('at the plan\'s prices: a used-up panel is rerolled unless the plan banks the credits for the goal\'s last level', () => {
  const roll = panel => setupPlan({ bank: BANK(), slots: SLOTS, panel, charges: 0, credits: 12 }).bp.plan({}).reroll;
  assert.equal(roll(PANEL), true);
  assert.equal(roll({ ...PANEL, bank: { level: 29 } }), false);
  assert.equal(roll({ ...PANEL, bank: { level: 20 } }), true, 'the level is reached: the banked credits are rolled');
  assert.equal(setupPlan({ bank: BANK(), slots: SLOTS, panel: PANEL, charges: 0, credits: 9 }).bp.plan({}).reroll, false);
});

test('at the plan\'s prices: a sell row of a craftable piece is crafted from the bank\'s materials as the solve prices the craft', async () => {
  // a tin axe: 20 bars a craft, its XP worth its bars (cost 0); the bank's pool holds 65 bars: 3 crafts, 2 sold, 1 kept
  const panel = { ...PANEL, mats: { 'made:smith:t1': 5 }, info: { ...PANEL.info, tin_axe: { held: 0, need: 0, price: 0, craft: { cost: 0, pools: { 'made:smith:t1': 20 }, keep: 1 } } } };
  const recipe = { id: 'tin_axe', name: 'Tin axe', skill: 'smith', materials: [{ itemId: 'tin_bar', qty: 20 }] };
  const a = setupPlan({ bank: [{ itemId: 'tin_bar', qty: 65 }], slots: [sellRow('tin_axe', 100)], charges: 2, panel, stock: { 'made:smith:t1': 65 }, recipes: { tin_axe: recipe } });
  const pl = a.bp.plan({});
  assert.deepEqual(pl.trades.map(t => [t.side, t.itemId, t.qty, t.crafted, t.keep, t.craft.id]), [['sell', 'tin_axe', 2, 2, 1, 'tin_axe']]);
  await a.bp.apply({});
  assert.deepEqual([a.crafted, a.sent], [[['tin_axe', 3]], [['barter_sell', { slotIndex: 0, quantity: 2 }]]]);
  // the game has no recipe for it now (or the crafting step is off): the row sells only what the bank holds
  const b = setupPlan({ bank: [{ itemId: 'tin_bar', qty: 65 }], slots: [sellRow('tin_axe', 100)], charges: 2, panel, stock: { 'made:smith:t1': 65 }, recipes: {} });
  assert.deepEqual(b.bp.plan({}).trades, []);
  // a craft the solve prices dearer than the panel XP covers is not made
  const dear = { ...panel, info: { ...panel.info, tin_axe: { held: 0, need: 0, price: 0, craft: { cost: 0.05, pools: { 'made:smith:t1': 20 }, keep: 1 } } } };
  const c = setupPlan({ bank: [{ itemId: 'tin_bar', qty: 65 }], slots: [sellRow('tin_axe', 100)], charges: 2, panel: dear, stock: { 'made:smith:t1': 65 }, recipes: { tin_axe: recipe } });
  assert.deepEqual(c.bp.plan({}).trades, []);
});
