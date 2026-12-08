import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planTree } from '../src/core/talents.js';

const tree = { starter: { id: 's' }, nodes: [
  { id: 'a', requires: ['s'], value: 1 }, { id: 'b', requires: ['a'], value: 10 }, { id: 'c', requires: ['s'], value: 3 },
  { id: 'd', requires: ['s'], value: 2, requiresLevel: 50 },
] };
const nodeValue = n => n.value;

test('spends points on the best paths, prerequisites first', () => {
  const r = planTree({ tree, allocated: [], level: 2, nodeValue });
  assert.deepEqual(r.allocations, ['a', 'b']);
});

test('re-spec only when it beats the refund cost', () => {
  const cheap = planTree({ tree, allocated: ['c'], level: 2, nodeValue, creditHours: 0.01 });
  assert.equal(cheap.respec, true);
  assert.deepEqual(cheap.refunds, ['c']);
  const dear = planTree({ tree, allocated: ['c'], level: 2, nodeValue, creditHours: 5 });
  assert.equal(dear.respec, false);
  assert.deepEqual(dear.allocations, ['a']);
});

test('level requirements are respected', () => {
  const r = planTree({ tree, allocated: [], level: 4, nodeValue });
  assert.ok(!r.allocations.includes('d'));
});

test('a re-spec refunds only the nodes whose swap beats their own refund; none at a price that is not finite', () => {
  const flat = { starter: { id: 's' }, nodes: [
    { id: 'x', requires: ['s'], value: 3 }, { id: 'y', requires: ['s'], value: 5 },
    { id: 'w', requires: ['s'], value: 5.5 }, { id: 'z', requires: ['s'], value: 5.2 },
  ] };
  // a refund costs 3 credits × 1/3 h = 1 h: w for x gains 2.5 (taken), z for y gains 0.2 (not worth y's refund)
  const r = planTree({ tree: flat, allocated: ['x', 'y'], level: 2, nodeValue, creditHours: 1 / 3 });
  assert.equal(r.respec, true);
  assert.deepEqual(r.refunds, ['x']);
  assert.deepEqual(r.allocations, ['w']);
  assert.ok(Math.abs(r.respecGain - 2.5) < 1e-12 && Math.abs(r.respecCost - 1) < 1e-12);
  // free credits: the best tree from scratch
  const free = planTree({ tree: flat, allocated: ['x', 'y'], level: 2, nodeValue, creditHours: 0 });
  assert.deepEqual(free.refunds.slice().sort(), ['x', 'y']);
  assert.deepEqual(free.allocations.slice().sort(), ['w', 'z']);
  // no refund at all
  const never = planTree({ tree: flat, allocated: ['x', 'y'], level: 3, nodeValue, creditHours: Infinity });
  assert.equal(never.respec, false);
  assert.deepEqual(never.refunds, []);
  assert.deepEqual(never.allocations, ['w']);
});
