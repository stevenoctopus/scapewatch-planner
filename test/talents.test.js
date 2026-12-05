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
