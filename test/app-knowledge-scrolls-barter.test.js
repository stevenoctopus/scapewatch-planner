import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKnowledge } from '../src/app/knowledge.js';

// A fake game connection: messages update conn.state as game/connection.js does, then reach the listeners.
function harness({ scrolls = {}, isEquipment } = {}) {
  let t = 1e12;
  const timers = [];
  const store = {};
  const win = {
    localStorage: { getItem: k => store[k] || null, setItem: (k, v) => { store[k] = v; } },
    setInterval: () => 0,
    setTimeout: (f, ms) => { timers.push({ f, at: t + ms }); return timers.length; },
  };
  const ls = [];
  const conn = { state: { player: { skills: { barter: { level: 30, xp: 0 } } }, scrolls: {} }, onMessage: fn => { ls.push(fn); return () => {}; } };
  const send = (type, d) => {
    if (type === 'game_init') conn.state.scrolls = d.scrolls || {};
    if (type === 'scroll_drop' || type === 'scroll_update') conn.state.scrolls[d.scrollId] = d.scrollData;
    if (type === 'scroll_complete') delete conn.state.scrolls[d.scrollId];
    if (type === 'barter_panel_update' || type === 'barter_result') conn.state.player.barterPanel = d.barterPanel || d;
    for (const fn of ls) fn(type, d);
  };
  const advance = ms => {
    t += ms;
    for (const x of timers.splice(0)) { if (x.at <= t) x.f(); else timers.push(x); }
  };
  const k = createKnowledge({ win, conn, isEquipment, now: () => t });
  send('game_init', { scrolls });
  return { k, send, advance, store };
}
const scroll = (tier, done, total) => ({ tier, steps: Array.from({ length: total }, (_, i) => ({ targetNodeId: 'n' + i, completed: i < done })) });

test('scroll steps: travel completions per held-scroll hour, Discover completions counted apart', () => {
  const h = harness({ scrolls: { a: scroll(3, 0, 2), b: scroll(5, 1, 3) } });
  // an hour of held scrolls (one tier 3, one tier 5), in 30 s steps of play
  for (let i = 0; i < 120; i++) { h.advance(30000); h.send('state_update', {}); }
  // a step done while travelling (no Discover action near it)
  h.send('scroll_update', { scrollId: 'a', scrollData: scroll(3, 1, 2) });
  h.advance(5000); h.send('state_update', {});
  // a step done by a Discover action (the action result arrives just after the scroll update)
  h.send('scroll_update', { scrollId: 'b', scrollData: scroll(5, 2, 3) });
  h.send('action_start', { skill: 'discover' });
  h.advance(200); h.send('action_result', { success: true });
  h.advance(5000);
  // and one just after a Discover action
  h.send('action', { results: [{ skill: 'discover', success: true }] });
  h.advance(100); h.send('scroll_complete', { scrollId: 'b' }); // the last step: the scroll becomes a chest
  h.advance(5000);
  const s = h.k.scrollSteps();
  assert.equal(s[3].n, 1);
  assert.equal(s[3].discoverSteps, 0);
  assert.ok(Math.abs(s[3].heldHours - 1) < 0.01, 'tier 3 held for about an hour: ' + s[3].heldHours);
  assert.ok(Math.abs(s[3].travelPerHeldHour - 1 / s[3].heldHours) < 1e-9);
  assert.equal(s[5].n, 2);
  assert.equal(s[5].discoverSteps, 2);
  assert.equal(s[5].travelPerHeldHour, 0);
  // each completion is kept with its time, tier and source
  const list = h.k.data().scrolls.steps;
  assert.deepEqual(list.map(x => [x.tier, x.via]), [[3, 'travel'], [5, 'discover'], [5, 'discover']]);
  assert.ok(list.every(x => typeof x.at === 'number'));
});

test('scroll steps: a new scroll counts no steps; long gaps (offline) add no held time', () => {
  const h = harness();
  h.send('scroll_drop', { scrollId: 'c', scrollData: scroll(1, 0, 1) });
  h.advance(10 * 3600e3); h.send('state_update', {}); // ten hours with no messages: counts at most a minute
  const s = h.k.scrollSteps();
  assert.equal(s[1].n, 0);
  assert.ok(s[1].heldHours <= 60 / 3600 + 1e-12);
  assert.equal(s[1].travelPerHeldHour, 0);
  // a fresh login re-reads the scrolls without counting what changed while away
  h.send('game_init', { scrolls: { c: scroll(1, 1, 2) } });
  h.advance(5000);
  assert.equal(h.k.scrollSteps()[1].n, 0);
});

test('barter panels: each new panel recorded with its equipment rows, Barter level and time', () => {
  const equip = new Set(['bronze_sword', 'iron_helm']);
  const h = harness({ isEquipment: id => equip.has(id) });
  const panel = (rows, left = 150) => ({ slots: rows.map(r => ({ unlocked: true, ...r })), remainingQty: left });
  const p1 = panel([{ itemId: 'bronze_sword', price: 120, xpOnBuy: true }, { itemId: 'logs', price: 3 }, { itemId: 'iron_helm', price: 400 }, { unlocked: false }]);
  h.send('barter_panel_update', { barterPanel: p1 });
  h.send('barter_panel_update', { barterPanel: { ...p1, remainingQty: 100 } }); // a trade: the same panel
  h.advance(1000);
  h.send('barter_panel_update', panel([{ itemId: 'logs', price: 4 }])); // a reroll with no equipment rows still counts
  const ps = h.k.barterPanels();
  assert.equal(ps.length, 2);
  assert.equal(ps[0].level, 30);
  assert.equal(typeof ps[0].at, 'number');
  assert.deepEqual(ps[0].rows, [{ itemId: 'bronze_sword', side: 'buy', price: 120 }, { itemId: 'iron_helm', side: 'sell', price: 400 }]);
  assert.equal(ps[0].slots, 3);
  assert.deepEqual(ps[1].rows, []);
  assert.equal(ps[1].slots, 1);
});

test('scroll steps: an action_result after a non-Discover action_start is not a Discover action', () => {
  const h = harness({ scrolls: { a: scroll(3, 0, 2) } });
  h.send('action_start', { skill: 'discover' });
  h.advance(100); h.send('action_start', { skill: 'fishing' });
  h.advance(100); h.send('action_result', { success: true });
  h.send('scroll_update', { scrollId: 'a', scrollData: scroll(3, 1, 2) });
  h.advance(5000);
  assert.deepEqual(h.k.data().scrolls.steps.map(x => x.via), ['travel']);
});

test('barter panels: a panel carried by barter_result is recorded once, de-duplicated against the last', () => {
  const h = harness({ isEquipment: () => true });
  const p = { slots: [{ unlocked: true, itemId: 'bronze_sword', price: 120, xpOnBuy: true }], remainingQty: 9 };
  h.send('barter_panel_update', { barterPanel: p });
  h.send('barter_result', { barterPanel: { ...p, remainingQty: 8 } }); // same panel after a trade
  assert.equal(h.k.barterPanels().length, 1);
  h.send('barter_result', { slots: [{ unlocked: true, itemId: 'iron_helm', price: 50 }], remainingQty: 1 });
  assert.equal(h.k.barterPanels().length, 2);
  h.send('barter_result', { gold: 1 }); // no panel
  assert.equal(h.k.barterPanels().length, 2);
});

test('barter panels: with the item data not loaded yet, every row is kept, marked unknown', () => {
  const h = harness({ isEquipment: () => null });
  h.send('barter_panel_update', { slots: [{ unlocked: true, itemId: 'logs', price: 3 }], remainingQty: 5 });
  assert.deepEqual(h.k.barterPanels()[0].rows, [{ itemId: 'logs', side: 'sell', price: 3, equip: null }]);
});

test('scroll and barter records are saved with the rest of the knowledge', () => {
  const h = harness({ scrolls: { a: scroll(2, 0, 2) } });
  h.send('scroll_update', { scrollId: 'a', scrollData: scroll(2, 1, 2) });
  h.advance(5000);
  h.send('barter_panel_update', { slots: [{ unlocked: true, itemId: 'x', price: 1 }], remainingQty: 1 });
  assert.equal(h.k.data().scrolls.steps.length, 1);
  assert.equal(h.k.data().barter.panels.length, 1);
});

test('barter panels: every row kept in `all` with its slot type, modifier and levels; a charm flip is not a new panel', () => {
  const h = harness({ isEquipment: id => id === 'bronze_sword' });
  const slots = [
    { unlocked: true, itemId: 'tin_ore', price: 12, xpOnBuy: true, baseValue: 10, modifier: 1.2 },
    { unlocked: false }, { unlocked: false },
    { unlocked: true, itemId: 'bronze_sword', price: 60, xpOnBuy: false, baseValue: 100, modifier: 0.6 },
  ];
  h.send('barter_panel_update', { barterPanel: { slots, remainingQty: 150 } });
  // the charm flips the sword's row to buy with a new price
  const flipped = slots.map((x, i) => (i === 3 ? { ...x, xpOnBuy: true, price: 130, modifier: 1.3, charmed: true } : x));
  h.send('barter_result', { barterPanel: { slots: flipped, remainingQty: 150 } });
  const ps = h.k.barterPanels();
  assert.equal(ps.length, 1);
  assert.deepEqual(ps[0].all, [
    { slot: 0, type: 'resource', itemId: 'tin_ore', side: 'buy', price: 12, baseValue: 10, modifier: 1.2 },
    { slot: 3, type: 'equipment', itemId: 'bronze_sword', side: 'sell', price: 60, baseValue: 100, modifier: 0.6, charmed: true, flip: { side: 'buy', price: 130, modifier: 1.3 } },
  ]);
  assert.deepEqual(ps[0].lv, { barter: 30 });
  assert.equal(ps[0].charges, 150);
  assert.equal(ps[0].notes, 0);
  // a trade after the flip changes nothing; a reroll is a new panel
  h.send('barter_result', { barterPanel: { slots: flipped, remainingQty: 100 } });
  assert.equal(h.k.barterPanels().length, 1);
  h.send('barter_panel_update', { barterPanel: { slots: [{ unlocked: true, itemId: 'tin_ore', price: 9, xpOnBuy: true }], remainingQty: 150 } });
  assert.equal(h.k.barterPanels().length, 2);
});
