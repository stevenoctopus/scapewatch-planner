// The export keeps every message that carries the collection log's count since the login, so a simulation started
// from the export can name each entry won after the login (the login message itself keeps the login's count).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createConnection } from '../src/game/connection.js';
import { exportData } from '../src/app/exportData.js';
import { sinceOf } from '../src/solver/sim/game.js';

// a window whose socket the test can speak through, as the game's server would
function fakeWindow() {
  const heard = [];
  class Socket { constructor() { this.readyState = 1; } addEventListener(kind, fn) { if (kind === 'message') heard.push(fn); } send() {} }
  Socket.OPEN = 1;
  const win = { WebSocket: Socket, location: { host: 'game.test' } };
  return { win, open: () => new win.WebSocket('wss://game.test/ws'), say: (type, data) => { for (const fn of heard) fn({ data: JSON.stringify({ type, data }) }); } };
}

test('the connection keeps every message with the log\'s count since the login, in order; a new login starts the list again', () => {
  const { win, open, say } = fakeWindow(), conn = createConnection(win);
  open();
  say('game_init', { collectionsCount: 10, collectionsTotal: 50 });
  say('collection_unlocked', { kind: 'quest', questId: 'q1', count: 11, total: 50 });
  say('finish_result', { success: true, count: 2 }); // a count of something else: no log total with it
  say('pet_drop', { skillId: 'fish', isShiny: false, count: 12, total: 50 });
  say('collection_unlocked', { taskId: 'slime', itemId: 'sash', count: 13, total: 50 });
  assert.deepEqual(conn.logMessages.map(m => [m.type, m.data.count]), [['collection_unlocked', 11], ['pet_drop', 12], ['collection_unlocked', 13]]);
  assert.equal(conn.logMessages[0].data.questId, 'q1');
  // the last example of each kind is still kept as before
  assert.equal(conn.samples.collection_unlocked.count, 13);
  // messages in a batch are kept too
  say('batch', [{ type: 'collection_unlocked', data: { kind: 'quest', questId: 'q2', count: 14, total: 50 } }]);
  assert.equal(conn.logMessages.length, 4);
  say('game_init', { collectionsCount: 14, collectionsTotal: 50 });
  assert.deepEqual(conn.logMessages, []);
});

test('the export carries those messages, and sinceOf reads them (an older export gives its last message of each kind)', async () => {
  const { win, open, say } = fakeWindow(), conn = createConnection(win);
  open();
  say('game_init', { collectionsCount: 10, collectionsTotal: 50 });
  say('collection_unlocked', { kind: 'quest', questId: 'q1', count: 11, total: 50 });
  say('collection_unlocked', { kind: 'quest', questId: 'q2', count: 12, total: 50 });
  conn.refreshCustomState = async () => null;
  let saved = null;
  await exportData({ conn, version: 'test', status: () => {}, ui: { download: (name, text) => { saved = JSON.parse(text); } } });
  assert.deepEqual(saved.logMessages.map(m => m.data.questId), ['q1', 'q2']);
  assert.deepEqual(sinceOf(saved).map(m => m.questId), ['q1', 'q2']);
  const old = { messageExamples: { collection_unlocked: { questId: 'q2', count: 12, total: 50 }, other: { x: 1 } } };
  assert.deepEqual(sinceOf(old), [{ questId: 'q2', count: 12, total: 50 }, { x: 1 }]);
  assert.deepEqual(sinceOf({}), []);
});
