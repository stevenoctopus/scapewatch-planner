import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGeo } from '../src/core/geo.js';
import { optimize, EXACT_LIMIT } from '../src/core/routeOptimizer.js';

function rnd(seed) { return () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }; }

function randomWorld(r, banks = 6, nodes = 20) {
  const list = [];
  for (let b = 0; b < banks; b++) list.push({ id: 'b' + b, type: 'bank', position: { x: r() * 5000, y: r() * 5000 } });
  for (let k = 0; k < nodes; k++) {
    const bk = 'b' + Math.floor(r() * banks), bn = list.find(n => n.id === bk);
    const pos = { x: bn.position.x + r() * 600 - 300, y: bn.position.y + r() * 600 - 300 };
    list.push({ id: 'n' + k, type: 'skill', position: pos, nearestBankId: bk, nearestBankPath: [pos, { x: (pos.x + bn.position.x) / 2 + 50, y: (pos.y + bn.position.y) / 2 }, bn.position] });
  }
  const bankPaths = {};
  for (let i = 0; i < banks; i++) for (let j = i + 1; j < banks; j++) {
    const A = list[i].position, B = list[j].position;
    bankPaths['b' + i + ':b' + j] = [A, { x: (A.x + B.x) / 2 + r() * 800, y: (A.y + B.y) / 2 }, B];
  }
  return createGeo(list, { bankPaths });
}

function bruteForce(dist, start, slots) {
  const n = slots.length;
  const perms = a => a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
  let best = Infinity;
  for (const order of perms([...Array(n).keys()])) {
    const pos = {}; order.forEach((s, i) => { pos[s] = i; });
    const ok = slots.every((sl, i) => (sl.pinnedAt == null || pos[i] === sl.pinnedAt) && sl.preds.every(p => pos[p] < pos[i]));
    if (!ok) continue;
    const rec = (i, prev, acc) => {
      if (i === order.length) { best = Math.min(best, acc); return; }
      for (const a of slots[order[i]].allowed) rec(i + 1, a.node, acc + dist(prev, a.node));
    };
    rec(0, start, 0);
  }
  return best;
}

test('exact optimizer matches brute force, respecting pins and order rules', () => {
  for (let trial = 0; trial < 60; trial++) {
    const r = rnd(trial + 7);
    const geo = randomWorld(r);
    const n = 3 + Math.floor(r() * 4);
    const slots = [];
    for (let s = 0; s < n; s++) {
      const m = 1 + Math.floor(r() * 3);
      slots.push({ allowed: [...Array(m).keys()].map(k => ({ optIndex: k, node: 'n' + Math.floor(r() * 20) })), pinnedAt: null, preds: [] });
    }
    if (r() < 0.4) { const s = Math.floor(r() * n); slots[s].pinnedAt = s; }
    if (r() < 0.4 && n > 2 && slots[0].pinnedAt == null && slots[n - 1].pinnedAt == null) slots[0].preds.push(n - 1);
    const start = 'n' + Math.floor(r() * 20);
    const res = optimize(geo.dist, start, slots, null);
    assert.ok(Math.abs(res.cost - bruteForce(geo.dist, start, slots)) < 1e-6, 'trial ' + trial);
    const pos = {}; res.order.forEach((s, i) => { pos[s] = i; });
    slots.forEach((sl, i) => {
      if (sl.pinnedAt != null) assert.equal(pos[i], sl.pinnedAt);
      sl.preds.forEach(p => assert.ok(pos[p] < pos[i]));
    });
  }
});

test('long queues fall back to local search and keep pins and order rules', () => {
  const r = rnd(99);
  const geo = randomWorld(r, 4, 30);
  const n = EXACT_LIMIT + 2;
  const slots = [...Array(n).keys()].map(s => ({ allowed: [0, 1, 2].map(k => ({ optIndex: k, node: 'n' + Math.floor(r() * 30) })), pinnedAt: s === 3 ? 3 : null, preds: s === 10 ? [12] : [] }));
  const res = optimize(geo.dist, 'n0', slots, null);
  assert.equal(res.order.length, n);
  assert.equal(res.order[3], 3);
  assert.ok(res.order.indexOf(12) < res.order.indexOf(10));
});

test('conflicting rules give null instead of a wrong plan', () => {
  const geo = randomWorld(rnd(3));
  const slots = [
    { allowed: [{ optIndex: 0, node: 'n1' }], pinnedAt: 0, preds: [1] }, // must be first AND after row 1
    { allowed: [{ optIndex: 0, node: 'n2' }], pinnedAt: null, preds: [] },
  ];
  assert.equal(optimize(geo.dist, 'n0', slots, null), null);
});

// --- a budget the picks share (the food of the slay tasks picked) ---
// every order and pick within the budget, by brute force: the least cost, or the least total need when none fits
function bruteWithin(dist, start, slots, budget) {
  const n = slots.length;
  const perms = a => a.length <= 1 ? [a] : a.flatMap((x, i) => perms([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
  const floor = slots.reduce((t, s) => t + Math.min(...s.allowed.map(a => a.need || 0)), 0);
  const B = Math.max(budget, floor);
  let best = Infinity;
  for (const order of perms([...Array(n).keys()])) {
    const rec = (i, prev, acc, need) => {
      if (need > B + 1e-9) return;
      if (i === order.length) { best = Math.min(best, acc); return; }
      for (const a of slots[order[i]].allowed) rec(i + 1, a.node, acc + dist(prev, a.node) + (a.extra || 0), need + (a.need || 0));
    };
    rec(0, start, 0, 0);
  }
  return { cost: best, B };
}

test('a shared budget: the best plan whose picks need no more than it, as brute force finds it', () => {
  let bound = 0, over = 0;
  for (let trial = 0; trial < 120; trial++) {
    const r = rnd(trial + 31);
    const geo = randomWorld(r);
    const n = 3 + Math.floor(r() * 4);
    const slots = [];
    for (let s = 0; s < n; s++) {
      const m = 1 + Math.floor(r() * 3);
      // needy options are the valuable ones (a large negative extra), so the plain optimum wants them all
      slots.push({ allowed: [...Array(m).keys()].map(k => (r() < 0.5 ? { optIndex: k, node: 'n' + Math.floor(r() * 20), need: 10 + Math.floor(r() * 50), extra: -2000 - r() * 4000 } : { optIndex: k, node: 'n' + Math.floor(r() * 20) })), pinnedAt: null, preds: [] });
    }
    const start = 'n' + Math.floor(r() * 20);
    const budget = Math.floor(r() * 120);
    const res = optimize(geo.dist, start, slots, null, { budget });
    const want = bruteWithin(geo.dist, start, slots, budget);
    assert.ok(Math.abs(res.cost - want.cost) < 1e-6, 'trial ' + trial + ': ' + res.cost + ' vs ' + want.cost);
    const need = res.order.reduce((t, s) => t + (slots[s].allowed.find(a => a.optIndex === res.pick[s]).need || 0), 0);
    assert.equal(res.need, need);
    assert.ok(need <= want.B + 1e-9, 'trial ' + trial);
    assert.equal(res.short, Math.max(0, need - budget));
    if (optimize(geo.dist, start, slots, null).cost < res.cost - 1e-6) bound++;
    if (res.short > 0) over++;
  }
  assert.ok(bound > 30, 'the budget binds in many trials (' + bound + ')');
  assert.ok(over > 0, 'and in some no plan fits it (' + over + ')');
});

test('a shared budget: nothing needy, or no budget given, is the plain optimum', () => {
  const r = rnd(5), geo = randomWorld(r);
  const slots = [0, 1, 2].map(() => ({ allowed: [0, 1].map(k => ({ optIndex: k, node: 'n' + Math.floor(r() * 20) })), pinnedAt: null, preds: [] }));
  const plain = optimize(geo.dist, 'n0', slots, null), within = optimize(geo.dist, 'n0', slots, null, { budget: 0 });
  assert.equal(within.cost, plain.cost); assert.deepEqual(within.order, plain.order); assert.deepEqual(within.pick, plain.pick);
  assert.equal(within.need, 0); assert.equal(within.short, 0);
  assert.equal(plain.need, undefined);
});
