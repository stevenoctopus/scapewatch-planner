import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allocate, allocateStats } from '../src/core/sim/allocate.js';

// Task S2: a warm basis is carried over when the new programme is the old one with rows added or taken out (the task
// queue's cuts): the solve goes on from the old optimum, and its split is the cold solve's.

const FULL = { noPresolve: true };
const t = (luckXp, xp = {}) => ({ known: true, hours: 1, xp, luckXp, gold: 0, drops: [] });
const tracks = {
  'skill:fish': t(50, { fish: 400 }), 'skill:smith': t(39.1, { smith: 1000 }), 'skill:scrap': t(35.3, { smith: 300 }),
  'skill:haul:a': t(60, { fish: 90 }), 'skill:haul:b': t(81),
};
const need = { xp: { smith: 1e8, fish: 3e7 }, luck: 4e8, gold: 0 };
const rowsAll = {
  'q:rows': { tracks: { 'skill:fish': 1.74, 'skill:smith': 2.342, 'skill:scrap': 3, 'skill:haul:a': 2.2, 'skill:haul:b': 2.07 }, cols: { 'q:pol': -1, 'q:spill': 1 } },
  'q:cut:b': { tracks: { 'skill:haul:b': -2.07 }, cols: { 'q:pol': 0.08 } },
  'q:cut:a,b': { tracks: { 'skill:haul:a': -2.2, 'skill:haul:b': -2.07 }, cols: { 'q:pol': 0.33, 'q:spill': -1 } },
  'q:cut:a,fish': { tracks: { 'skill:fish': -1.74, 'skill:haul:a': -2.2 }, cols: { 'q:pol': 0.57, 'q:spill': -1 } },
  'q:cut:smith': { tracks: { 'skill:smith': -2.342 }, cols: { 'q:pol': 0.2 } },
};
const auxOf = names => ({ cols: { 'q:pol': {}, 'q:spill': {} }, rows: Object.fromEntries(names.map(k => [k, rowsAll[k]])) });
const same = (a, b, msg) => {
  assert.ok(Math.abs(a.finish - b.finish) <= 1e-12 * b.finish, msg + ': finish ' + a.finish + ' vs ' + b.finish);
  for (const id of new Set([...Object.keys(a.shares), ...Object.keys(b.shares)])) assert.ok(Math.abs((a.shares[id] || 0) - (b.shares[id] || 0)) <= 1e-9, msg + ': share of ' + id);
};

for (const opts of [undefined, FULL]) {
  const tag = opts ? ' (full)' : ' (presolved)';
  test('rows added to a solved programme: the warm basis is carried over and the split is the cold one' + tag, () => {
    const seq = [['q:rows'], ['q:rows', 'q:cut:b'], ['q:rows', 'q:cut:b', 'q:cut:a,b', 'q:cut:a,fish'], Object.keys(rowsAll)];
    let warm, grown = 0;
    for (const names of seq) {
      const cold = allocate(tracks, need, undefined, undefined, auxOf(names), opts);
      const g0 = allocateStats.grown;
      const r = allocate(tracks, need, warm, undefined, auxOf(names), opts);
      grown += allocateStats.grown - g0;
      assert.equal(typeof cold.finish, 'number');
      same(r, cold, names.join(' + '));
      warm = r.basis;
    }
    assert.ok(grown >= 2, 'the basis was carried over at least twice, got ' + grown);
  });
  test('rows taken out of a solved programme: carried over or solved afresh, the split is the cold one' + tag, () => {
    const all = Object.keys(rowsAll);
    let warm = allocate(tracks, need, undefined, undefined, auxOf(all), opts).basis;
    for (const names of [all.slice(0, 4), ['q:rows', 'q:cut:a,b'], ['q:rows'], all]) {
      const cold = allocate(tracks, need, undefined, undefined, auxOf(names), opts);
      const r = allocate(tracks, need, warm, undefined, auxOf(names), opts);
      same(r, cold, names.join(' + '));
      warm = r.basis;
    }
  });
  test('a rate that moved is not carried over: solved afresh' + tag, () => {
    const warm = allocate(tracks, need, undefined, undefined, auxOf(['q:rows']), opts).basis;
    const moved = { ...tracks, 'skill:haul:b': t(82) };
    const g0 = allocateStats.grown;
    const r = allocate(moved, need, warm, undefined, auxOf(['q:rows', 'q:cut:b']), opts);
    assert.equal(allocateStats.grown, g0);
    same(r, allocate(moved, need, undefined, undefined, auxOf(['q:rows', 'q:cut:b']), opts), 'moved rate');
  });
}
