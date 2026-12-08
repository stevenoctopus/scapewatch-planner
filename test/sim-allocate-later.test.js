// The later credit (src/core/sim/allocate.js withLater): what a Luck XP made and a gold left are worth after the
// programme, as two more ways to meet two more needs. Hand-built programmes in round numbers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { allocate, withLater, LATER_LUCK, LATER_HOURS, LATER_GOLD } from '../src/core/sim/allocate.js';

const track = (xp, luckXp = 0) => ({ known: true, hours: 1, xp: { cook: xp }, luckXp, gold: 0, drops: [] });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), msg + ': ' + a + ' vs ' + b);

test('withLater: Luck XP credited moves the split to the track whose hours net of the credit are fewer', () => {
  // a: 100 XP an hour, no Luck XP. b: 99 XP an hour and 50 Luck XP. 1000 XP needed.
  const tracks = { a: track(100), b: track(99, 50) }, need = { xp: { cook: 1000 }, luck: 0, gold: 0 };
  const plain = allocate(tracks, need);
  near(plain.finish, 10, 'no credit: a alone');
  near(plain.shares.a, 1, 'no credit: a');
  assert.equal(plain.net, undefined);
  // at 0.001 h per Luck XP, b's 1000 / 99 hours make 505 Luck XP: 10.101 − 0.505 = 9.596 hours net, under a's 10
  const r = withLater({ luck: 0.001 }, () => allocate(tracks, need));
  near(r.finish, 1000 / 99, 'the real hours');
  near(r.shares.b, 1, 'b');
  near(r.net, 1000 / 99 * (1 - 0.05), 'hours net of the credit');
  near(r.prices.luck, 0.001, 'a Luck XP is priced at the credit');
  assert.ok(!(LATER_LUCK in r.shares) && !(LATER_HOURS in r.shares), 'the credit\'s own tracks are not in the split');
  // a credit too small to pay for b's slower XP leaves the split alone: b costs 0.101 h more, and earns 505 × 0.0001
  const small = withLater({ luck: 0.0001 }, () => allocate(tracks, need));
  near(small.shares.a, 1, 'small credit: a');
  near(small.finish, 10, 'small credit: 10 hours');
  // and nothing is left set afterwards
  near(allocate(tracks, need).shares.a, 1, 'after withLater: no credit');
});

test('withLater: gold left in the pool is credited, the gold held included, and a column that spends it pays the credit', () => {
  // a: 100 XP an hour. b: 90 XP an hour and 200 gold into the pool. 900 XP needed, 50 gold held.
  const tracks = { a: track(100), b: track(90) }, need = { xp: { cook: 900 }, luck: 0, gold: 0 };
  const aux = { pools: { 'item:gold': { b: 200 } }, stock: { 'item:gold': 50 }, cols: {} };
  const plain = allocate(tracks, need, undefined, undefined, aux);
  near(plain.finish, 9, 'no credit: a alone');
  // at 0.001 h per gold, b's 10 hours leave 2000 gold: 10 − 2 = 8 net, under a's 9; the 50 held are 0.05 more
  const r = withLater({ gold: 0.001, goldPool: 'item:gold' }, () => allocate(tracks, need, undefined, undefined, aux));
  near(r.finish, 10, 'the real hours');
  near(r.shares.b, 1, 'b');
  near(r.net, 10 - 2 - 0.05, 'hours net of the credit');
  near(r.prices.pool['item:gold'], 0.001, 'a gold is priced at the credit');
  assert.ok(!(LATER_GOLD in r.production) && !(LATER_GOLD in r.prices.xp), 'the credit\'s own column and need are not in the result');
  // a column that turns 100 gold into 10 XP: without the credit the held gold buys 5 XP; with it 100 gold are worth
  // 0.1 h and 10 XP only 0.1 h of a at most, so the column is not worth more than it uses and b's gold stays
  const buy = { ...aux, cols: { buy: { xp: { cook: 10 }, uses: { 'item:gold': 100 } } } };
  const p2 = allocate({ a: track(100) }, need, undefined, undefined, buy);
  near(p2.finish, (900 - 5) / 100, 'no credit: the held gold buys 5 XP');
  const r2 = withLater({ gold: 0.002, goldPool: 'item:gold' }, () => allocate({ a: track(100) }, need, undefined, undefined, buy));
  near(r2.finish, 9, 'credit 0.002: 100 gold are worth 0.2 h, the 10 XP they buy 0.1 h, so nothing is bought');
  near(r2.net, 9 - 0.1, 'and the 50 held are credited');
});
