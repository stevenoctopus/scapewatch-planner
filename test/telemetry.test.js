// The recorder keeps what settles two XP rules the client does not state (audit, 8 Dec 2026): whether the second item
// of a double gather pays XP, and what a lucky action pays. Each needs the results of one game message kept together
// with the XP the server says it added.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTelemetry } from '../src/app/telemetry.js';

function harness(currentTask) {
  const handlers = [], saved = { results: [], actions: [] };
  const conn = { state: { player: {}, currentTask, taskQueue: null }, onMessage: fn => handlers.push(fn) };
  const store = { add: async (name, rec) => { (saved[name] = saved[name] || []).push(rec); }, put: async () => {}, count: async () => 0, all: async name => saved[name] || [] };
  createTelemetry({ conn, store, getModel: async () => null, peekModel: () => null });
  return { conn, send: (type, d) => handlers.forEach(h => h(type, d)), saved };
}

test('telemetry: an action message keeps its results together with task progress, HP and the XP the server added', () => {
  const h = harness({ skill: 'fish', activityId: 'raw_shrimp', lucky: true });
  h.send('action', {
    results: [
      { success: true, skill: 'fish', activityName: 'Raw Shrimp', xp: 16, itemId: 'raw_shrimp', progress: 11, quantity: 60, currentHP: 30, spiritPoints: 14 },
      { success: true, skill: 'fish', activityName: 'Raw Shrimp', xp: 16, itemId: 'raw_shrimp', progress: 12, quantity: 60, currentHP: 31, spiritPoints: 14 },
    ],
    xp: [{ skill: 'fish', xp: 32, totalXP: 5032, level: 12 }, { skill: 'luck', xp: 32, totalXP: 900, level: 5 }],
  });
  const [a, b] = h.saved.results;
  assert.equal(h.saved.results.length, 2);
  assert.equal(a.t, b.t, 'results of one message share its time');
  assert.deepEqual([a.n, b.n], [2, 2], 'each says how many results its message held');
  assert.deepEqual([a.progress, b.progress, a.quantity], [11, 12, 60]);
  assert.deepEqual([a.currentHP, b.currentHP], [30, 31]);
  assert.deepEqual([a.lucky, b.lucky], [true, true]);
  assert.equal(a.itemId, 'raw_shrimp');
  assert.deepEqual(a.xpDrops, [{ skill: 'fish', xp: 32, totalXP: 5032 }, { skill: 'luck', xp: 32, totalXP: 900 }], 'the XP the server added, once per message');
  assert.equal(b.xpDrops, undefined);
});

test('telemetry: a lone action_result is recorded as before, with no XP list and not lucky off a lucky task', () => {
  const h = harness({ skill: 'mine', activityId: 'tin_ore', lucky: true });
  h.send('action_result', { success: false, skill: 'plunder', activityName: 'Muggers', xp: 1, progress: 4, quantity: 40, currentHP: 27 });
  const [r] = h.saved.results;
  assert.equal(r.n, 1);
  assert.equal(r.lucky, false, 'the current task is another skill');
  assert.equal(r.currentHP, 27);
  assert.equal(r.xpDrops, undefined);
  assert.equal(r.success, false);
});

test('telemetry: an action message keeps its loot once, so each Bard or Plunder roll\'s gold is recorded', () => {
  const h = harness({ skill: 'plunder', activityId: 'muggers', lucky: false });
  h.send('action', {
    results: [{ success: true, skill: 'plunder', activityName: 'Muggers', xp: 10, itemId: 'gold', goldConsumed: 0, progress: 3, quantity: 40 }],
    xp: [{ skill: 'plunder', xp: 10, totalXP: 2010, level: 20 }],
    loot: [{ itemId: 'gold', quantity: 7, isDouble: false }, { itemId: 'scrap_coins', quantity: 2 }],
  });
  h.send('action', { results: [{ success: false, skill: 'plunder', activityName: 'Muggers', xp: 1, progress: 3, quantity: 40 }], xp: [] });
  const [a, b] = h.saved.results;
  assert.deepEqual(a.loot, [{ itemId: 'gold', quantity: 7, isDouble: false }, { itemId: 'scrap_coins', quantity: 2, isDouble: false }]);
  assert.equal(a.goldConsumed, 0);
  assert.equal(b.loot, undefined, 'a roll with no loot keeps none');
});

test('telemetry: each message keeps the gold held as it arrives, so the change to the next is what a roll paid', () => {
  const h = harness({ skill: 'bard', activityId: 'stories', lucky: false });
  h.conn.state.player = { bank: [{ itemId: 'gold', qty: 100 }], inventory: [{ itemId: 'gold', count: 5 }] };
  h.send('action', { results: [{ success: true, skill: 'bard', activityName: 'Stories', xp: 10, itemId: 'gold' }] });
  h.conn.state.player.inventory[0].count = 21; // the roll's gold lands in the bag after its message
  h.send('action', { results: [{ success: true, skill: 'bard', activityName: 'Stories', xp: 10, itemId: 'gold' }] });
  assert.deepEqual(h.saved.results.map(r => r.goldHeld), [105, 121]);
});
