import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTalentApp, talentMarks, markOf } from '../src/app/talentApp.js';
import { talentPlan } from '../src/core/sim/talentPlan.js';
import { createConnection } from '../src/game/connection.js';

// a made-up tree and a made-up solve: every unit of global XP saves an hour
const tree = { starter: { id: 's' }, nodes: [
  { id: 'a', tree: 'delve', requires: ['s'], effect: 'globalXpPct', value: 5 },
  { id: 'b', tree: 'delve', requires: ['a'], effect: 'globalXpPct', value: 5 },
  { id: 'c', tree: 'delve', requires: ['s'], effect: 'globalXpPct', value: 0.1 },
  { id: 'd', tree: 'delve', requires: ['s'], effect: 'globalXpPct', value: 1, requiresLevel: 100 },
] };
const m = { raidTrees: { delve: tree } };
const byId = Object.fromEntries(tree.nodes.map(n => [n.id, n]));
const finish = q => 100 - (q.raidTrees.delve.allocated || []).reduce((a, id) => a + byId[id].value, 0);

// the app's side of app/simApp.js talents: the plan for the trees as they are, kept per signature; `lag` answers
// 'pending' once first (the worker is solving)
function stubSim(S, { creditHours = 0, lag = false } = {}) {
  const memo = new Map();
  const asked = [];
  let listeners = [];
  return { asked, onReady: fn => listeners.push(fn),
    talents(respec) {
      const p = S.player, sig = JSON.stringify([p.raidTrees, p.skills.delve.level, respec]);
      if (memo.has(sig)) { const v = memo.get(sig); if (v.plan) return { state: 'ready', plan: v.plan, creditHours, at: new Date() }; return { state: 'pending' }; }
      asked.push(respec);
      const v = {}; memo.set(sig, v);
      const q = JSON.parse(JSON.stringify(p));
      const done = talentPlan(m, q, finish, { creditHours, respec }).then(plan => { v.plan = plan; for (const fn of listeners) fn(); });
      v.done = done;
      return lag ? { state: 'pending' } : { state: 'pending', wait: done };
    } };
}

function setup({ confirm = true, confirmMs = 50, held = [], level = 2, credits = 100, creditHours = 0, store = {} } = {}) {
  const S = { player: { raidTrees: { delve: { allocated: held.slice() } }, skills: { delve: { level }, fortify: { level: 1 } } }, customState: { rerollCredits: credits } };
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
  const sim = stubSim(S, { creditHours });
  const win = { localStorage: { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; } } };
  const t = createTalentApp({ win, conn, cfg: { paceMin: 0, paceMax: 0, talentConfirmMs: confirmMs, rerollReserve: 50 }, sim: () => sim, status: (s, e) => msgs.push([s, !!e]) });
  // the plan once the stand-in worker has answered
  const ready = async () => { let a = t.advise(m); for (let i = 0; i < 50 && a && a.state === 'pending'; i++) { await new Promise(r => setTimeout(r, 1)); a = t.advise(m); } return a; };
  return { t, S, sent, msgs, sim, store, ready };
}

test('talentMarks: the tier levels and the levels that open nodes of the tree; markOf the last one passed', () => {
  assert.deepEqual(talentMarks(tree), [10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 100]);
  assert.equal(markOf(tree, 1), 0);
  assert.equal(markOf(tree, 16), 10);
  assert.equal(markOf(tree, 20), 20);
  assert.equal(markOf(tree, 120), 100);
});

test('while the plan is being solved nothing is sent; once it is in, apply() sends it and advise reports nothing left', async () => {
  const { t, sent, ready } = setup();
  assert.equal(t.advise(m).state, 'pending');
  assert.equal(await t.apply(m), 0);
  assert.equal(sent.length, 0);
  assert.deepEqual((await ready()).delve.allocations, ['a', 'b']);
  assert.equal(await t.apply(m), 2);
  assert.equal(sent.length, 2);
  const a = await ready();
  assert.equal(a.state, 'ready');
  assert.equal(a.delve.allocations.length + a.delve.refunds.length, 0);
});

test('no confirmation: all changes sent, trees updated locally, advise() reports 0 left, status says unconfirmed', async () => {
  const { t, S, sent, msgs, ready } = setup({ confirm: false, confirmMs: 10 });
  await ready();
  const n = await t.apply(m);
  assert.equal(sent.length, 2, 'keeps sending after an unconfirmed change');
  assert.equal(n, 2);
  assert.equal(t.unconfirmed, 2);
  assert.deepEqual(S.player.raidTrees.delve.allocated, ['a', 'b']);
  const a = await ready();
  assert.equal(a.delve.allocations.length + a.delve.refunds.length, 0);
  assert.ok(msgs.some(([s]) => /2 changes, 2 not confirmed/.test(s)), JSON.stringify(msgs));
});

// The owner, 8 Dec 2026: "the delve/fortify talents cost reroll credits and the Automator constantly spends them",
// then: "The tool should know when best to respec talents … or simply add new talents to a growing plan, instead of
// constant respecs". A re-spec is weighed once per mark of the tree's skill, by the solve; between marks it only grows.
test('a re-spec is weighed once per mark: made when the solve says it pays, then the tree only grows until the next mark', async () => {
  const x = setup({ held: ['c'], level: 2 });
  const a = await x.ready();
  assert.equal(a.delve.due, true, 'never weighed: weighed at the first plan');
  assert.deepEqual(a.delve.refunds, ['c']);
  assert.ok(Math.abs(a.delve.gain - (10 - 5.1)) < 1e-9, 'the gain is the two solves\' own');
  await x.t.apply(m);
  assert.deepEqual(x.sent.map(s => s[0] + ' ' + s[1].nodeId), ['refund_talent c', 'allocate_talent a', 'allocate_talent b']);
  assert.equal(JSON.parse(x.store.swPlannerTalentMarks).delve, 0, 'settled for the mark it was weighed at');
  // a level later, a point to place: no re-spec is weighed (the stand-in solve is asked with respec false)
  x.S.player.skills.delve.level = 3;
  const b = await x.ready();
  assert.equal(b.delve.due, false);
  assert.deepEqual(x.sim.asked[x.sim.asked.length - 1], { delve: false });
  assert.deepEqual(b.delve.allocations, ['c']);
  assert.deepEqual(b.delve.refunds, []);
  // the next mark (level 10): weighed again
  x.S.player.skills.delve.level = 10;
  assert.equal((await x.ready()).delve.due, true);
});

test('a re-spec that was weighed and does not pay is settled too: nothing sent, not weighed again at this mark', async () => {
  // a credit worth 10 h to the plan: the swap of c (0.1) for b (5) gains 4.9 h for 3 credits = 30 h
  const x = setup({ held: ['a', 'c'], level: 2, creditHours: 10 });
  const a = await x.ready();
  assert.deepEqual(a.delve.refunds, []);
  assert.equal(await x.t.apply(m), 0);
  assert.equal(x.sent.length, 0);
  assert.equal(x.t.advise(m).delve.due, false);
  // remembered across a reload
  const y = setup({ held: ['a', 'c'], level: 2, creditHours: 10, store: x.store });
  assert.equal(y.t.advise(m).delve.due, false);
  assert.equal(y.sim.asked.length, 0, 'nothing to place, nothing to weigh: no solve is asked for');
  // the owner's button weighs it again
  y.t.weigh();
  assert.equal(y.t.advise(m).delve.due, true);
});

test('refunds are all or none: without the credits above the reserve the tree only grows and the re-spec stays due', async () => {
  const x = setup({ held: ['c'], level: 2, credits: 52 }); // reserve 50: one refund (3 credits) cannot be paid
  const a = await x.ready();
  assert.deepEqual(a.delve.refunds, ['c']);
  await x.t.apply(m);
  assert.deepEqual(x.sent.map(s => s[0] + ' ' + s[1].nodeId), ['allocate_talent a']);
  assert.ok(x.msgs.some(([s]) => /waits/.test(s)));
  assert.equal(x.t.advise(m).delve.due, true);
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
