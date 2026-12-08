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
