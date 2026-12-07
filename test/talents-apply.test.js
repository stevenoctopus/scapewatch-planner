import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTalentApp } from '../src/app/talentApp.js';
import { createConnection } from '../src/game/connection.js';
import { talentSig } from '../src/app/talentSig.js';

const tree = { starter: { id: 's' }, nodes: [
  { id: 'a', tree: 'delve', requires: ['s'], effect: 'globalXpPct', value: 5 },
  { id: 'b', tree: 'delve', requires: ['a'], effect: 'globalXpPct', value: 5 },
] };
const m = { raidTrees: { delve: tree } };
const sg = { totalPlan: 100, hours: {}, current: {}, combatHours: 0 };

function setup({ confirm = true, confirmMs = 50 } = {}) {
  const S = { player: { raidTrees: { delve: { allocated: [] } }, skills: { delve: { level: 2 }, fortify: { level: 1 } } }, customState: { rerollCredits: 0 } };
  const sent = [];
  const waiters = new Set();
  const poke = () => { for (const w of [...waiters]) if (w.test()) { waiters.delete(w); w.resolve(); } };
  const conn = {
    state: S,
    send(type, d) {
      sent.push([type, d]);
      if (!confirm) return;
      // the game answers with an unrelated message type carrying the new trees
      const cur = S.player.raidTrees.delve.allocated;
      const next = type === 'allocate_talent' ? cur.concat(d.nodeId) : cur.filter(x => x !== d.nodeId);
      setTimeout(() => { S.player.raidTrees = { ...S.player.raidTrees, delve: { allocated: next } }; poke(); }, 1);
    },
    waitFor(test, ms, message) {
      return new Promise((resolve, reject) => {
        if (test()) return resolve();
        const w = { test, resolve }; waiters.add(w);
        setTimeout(() => { if (waiters.delete(w)) reject(new Error(message || 'timeout')); }, ms);
      });
    },
  };
  const msgs = [];
  const t = createTalentApp({ conn, cfg: { paceMin: 0, paceMax: 0, talentConfirmMs: confirmMs }, levers: { suggest: () => sg }, gear: null, status: (s, e) => msgs.push([s, !!e]) });
  return { t, S, sent, msgs };
}

test('after apply(), advise reports nothing left to change', async () => {
  const { t, sent } = setup();
  assert.equal(t.advise(m).delve.allocations.length, 2);
  const n = await t.apply(m);
  assert.equal(n, 2);
  assert.equal(sent.length, 2);
  const a = t.advise(m);
  assert.equal(a.delve.allocations.length + a.delve.refunds.length, 0);
});

test('no confirmation: all changes sent, trees updated locally, advise() reports 0 left, status says unconfirmed', async () => {
  const { t, S, sent, msgs } = setup({ confirm: false, confirmMs: 10 });
  S.notified = 0;
  const n = await t.apply(m);
  assert.equal(sent.length, 2, 'keeps sending after an unconfirmed change');
  assert.equal(n, 2);
  assert.equal(t.unconfirmed, 2);
  assert.deepEqual(S.player.raidTrees.delve.allocated, ['a', 'b']);
  const a = t.advise(m);
  assert.equal(a.delve.allocations.length + a.delve.refunds.length, 0);
  assert.ok(msgs.some(([s]) => /2 changes, 2 not confirmed/.test(s)), JSON.stringify(msgs));
});

test('connection applies raidTrees from any message type', () => {
  const conn = createConnection({ WebSocket: class {}, location: { host: 'x' } });
  let changed = 0;
  conn.onChange(() => changed++);
  conn._handle('game_init', { raidTrees: { delve: { allocated: [] } } });
  const before = changed;
  conn._handle('talent_allocated', { raidTrees: { delve: { allocated: ['a'] } } });
  assert.deepEqual(conn.state.player.raidTrees.delve.allocated, ['a']);
  assert.ok(changed > before);
});

test('connection: a message with only fortify keeps the delve tree', () => {
  const conn = createConnection({ WebSocket: class {}, location: { host: 'x' } });
  conn._handle('game_init', { raidTrees: { delve: { allocated: ['a'] } } });
  conn._handle('whatever', { raidTrees: { fortify: { allocated: ['f'] } } });
  assert.deepEqual(conn.state.player.raidTrees.delve.allocated, ['a']);
  assert.deepEqual(conn.state.player.raidTrees.fortify.allocated, ['f']);
  conn._handle('whatever', { raidTrees: { other: 1 } });
  assert.ok(!conn.state.player.raidTrees.other);
});

test('talentSig changes with raidTrees, levels and credits', () => {
  const mk = () => ({ player: { raidTrees: { delve: { allocated: [] } }, skills: { delve: { level: 2 }, fortify: { level: 1 } } }, customState: { rerollCredits: 3 } });
  const S = mk(); const s0 = talentSig(S);
  assert.equal(talentSig(mk()), s0);
  const a = mk(); a.player.raidTrees.delve.allocated.push('a'); assert.notEqual(talentSig(a), s0);
  const b = mk(); b.player.skills.fortify.level = 2; assert.notEqual(talentSig(b), s0);
  const c = mk(); c.customState.rerollCredits = 0; assert.notEqual(talentSig(c), s0);
});
