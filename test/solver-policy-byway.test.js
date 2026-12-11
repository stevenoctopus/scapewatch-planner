// What a plan's answer rolls by the way (src/solver/policy/byway.js): the expected count toward every entry not
// owned, carried from plan to plan, and the entries it wins. Hand-made entries and amounts.
import test from 'node:test';
import assert from 'node:assert/strict';
import { byTheWay } from '../src/solver/policy/byway.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const ore = { id: 'gather/mine/tin', need: { ways: [{ from: { of: 'action', skill: 'mine', activity: 'copper' }, chance: 0.01 }] } };
const pet = { id: 'pets/mine', need: { ways: [{ from: { of: 'xp', skill: 'mine' }, chance: 1e-5 }] } };
const tablet = { id: 'raid_feeble/tablet', need: { ways: [{ from: { of: 'run', raid: 'feeble' }, chance: 1, count: 100 }] } };
const task = (chance, more = {}) => [{ from: { of: 'task', kinds: ['skilling', 'slay'] }, chance, ...more }];
const novice = { id: 'relics/novice', need: { ways: task(0.01) } }, adept = { id: 'relics/adept', need: { ways: task(0.002, { after: ['relics/novice'] }) } };
const cape = { id: 'capes/mine', need: { at: [{ skill: 'mine', level: 99 }] } };

test('rolls at a chance add up to an expected count; at one expected thing the entry is won', () => {
  const all = [ore, pet, cape], owned = new Set();
  const a = byTheWay(all, owned, { 'action:mine/copper': 50, 'xp:mine': 30000, 'action:mine/t0': 50 }, new Map());
  assert.deepEqual(a.won, []);
  near(a.toward.get('gather/mine/tin'), 0.5);
  near(a.toward.get('pets/mine'), 0.3);
  assert.equal(a.toward.size, 2); // (an entry had at a level is no matter of rolls)
  // carried on: 60 actions more are 1.1 expected ores, so it is won, and nothing of it is under way any more
  const b = byTheWay(all, owned, { 'action:mine/copper': 60 }, a.toward);
  assert.deepEqual(b.won, ['gather/mine/tin']);
  assert.deepEqual([...b.toward.keys()], ['pets/mine']);
  near(b.toward.get('pets/mine'), 0.3);
  assert.equal(owned.size, 0); // (the set given is left as it is)
  // what is owned rolls nothing
  assert.deepEqual(byTheWay(all, new Set(['gather/mine/tin']), { 'action:mine/copper': 500 }, new Map()), { toward: new Map(), won: [] });
});

test('a thing certain at a count of units: the units made, beside those the account has done', () => {
  const counted = () => 60;
  const a = byTheWay([tablet], new Set(), { 'run:feeble': 30 }, new Map(), { counted });
  assert.deepEqual([a.won, [...a.toward]], [[], [['raid_feeble/tablet', 30]]]);
  assert.deepEqual(byTheWay([tablet], new Set(), { 'run:feeble': 10 }, a.toward, { counted }).won, ['raid_feeble/tablet']);
});

test('a way that waits on another entry rolls from the moment that one is won, within the answer too', () => {
  // 300 tasks of both kinds together: the novice relic comes after 100 of them, the other 200 roll 0.4 of the adept
  const a = byTheWay([adept, novice], new Set(), { 'task:skilling': 200, 'task:slay': 100 }, new Map());
  assert.deepEqual(a.won, ['relics/novice']);
  near(a.toward.get('relics/adept'), 0.4);
  // 700 tasks: both, in their order (100, then 500)
  assert.deepEqual(byTheWay([adept, novice], new Set(), { 'task:skilling': 700 }, new Map()).won, ['relics/novice', 'relics/adept']);
  // while the first is neither owned nor won, the second rolls nothing; once it is owned, it rolls all the way
  assert.deepEqual([...byTheWay([adept, novice], new Set(), { 'task:skilling': 50 }, new Map()).toward], [['relics/novice', 0.5]]);
  near(byTheWay([adept, novice], new Set(['relics/novice']), { 'task:skilling': 50 }, new Map()).toward.get('relics/adept'), 0.1);
});

test('a pool: every whole hit gives its next new member, and the hits left over are toward the one after', () => {
  const member = (id, weight = 1) => ({ id, need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 0.01, pool: { id: 'tools', weight }, open: 'x.pick' }] } });
  const all = ['a', 'b', 'c', 'd'].map(id => member(id)), owned = new Set(['d']);
  const draw = (id, has) => { assert.equal(id, 'tools'); return ['a', 'b', 'c'].find(m => !has.has(m)); };
  // 250 loot rolls at 1 in 100: 2.5 hits
  const a = byTheWay(all, owned, { 'lootRoll:slime': 250 }, new Map(), { draw });
  assert.deepEqual(a.won, ['a', 'b']);
  near(a.toward.get('pool:tools'), 0.5);
  // carried on: half a hit more is the third, and a pool with no member left rolls nothing more
  const b = byTheWay(all, new Set(['d', 'a', 'b']), { 'lootRoll:slime': 50 }, a.toward, { draw });
  assert.deepEqual([b.won, [...b.toward]], [['c'], []]);
  // a hit that can land on an owned member (the pool's pick read as 'any'): 4/3 hits for the first of three left, 4/2 for the next
  const c = byTheWay(all, owned, { 'lootRoll:slime': 250 }, new Map(), { draw, readings: { 'x.pick': 'any' } });
  assert.deepEqual(c.won, ['a']);
  near(c.toward.get('pool:tools'), 2.5 - 4 / 3);
  // the hit a step paid for its own member of the pool is spent (`spent`): it gives no second member
  const own = byTheWay(all, new Set(['d', 'a']), { 'lootRoll:slime': 75 }, new Map([['pool:tools', 0.25]]), { draw, spent: { 'pool:tools': 1 } });
  assert.deepEqual([own.won, [...own.toward]], [[], []]);
  near(byTheWay(all, new Set(['d', 'a']), { 'lootRoll:slime': 2100 }, new Map(), { draw, spent: { 'pool:tools': 1 } }).won.length, 2);
});
