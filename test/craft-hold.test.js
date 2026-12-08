// Holding materials inside a level (core/craftHold.js): crafts for XP alone are made only as far as they reach a level.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { craftsToMake } from '../src/core/craftHold.js';

const T = { 1: 0, 2: 100, 3: 250, 4: 500 };

test('crafts for XP alone wait until the materials held reach the next level, then only the crafts that reach it are made', () => {
  const sk = { smith: { level: 1, xp: 40 } };
  // 2 daggers are 40 XP: 80 is short of level 2 (100), so the bars are held
  assert.deepEqual(craftsToMake([{ id: 'dagger', skill: 'smith', count: 2, xp: 40 }], sk, T), []);
  // 5 daggers are 100 XP: level 2 needs 60, three daggers
  assert.deepEqual(craftsToMake([{ id: 'dagger', skill: 'smith', count: 5, xp: 100 }], sk, T), [{ id: 'dagger', skill: 'smith', count: 3, xp: 60 }]);
  // enough for two levels (level 3 at 250 needs 210): 11 daggers of the 12
  assert.deepEqual(craftsToMake([{ id: 'dagger', skill: 'smith', count: 12, xp: 240 }], sk, T), [{ id: 'dagger', skill: 'smith', count: 11, xp: 220 }]);
  // two recipes of a skill are counted together and made in the order given
  const two = [{ id: 'axe', skill: 'smith', count: 1, xp: 55 }, { id: 'dagger', skill: 'smith', count: 2, xp: 40 }];
  assert.deepEqual(craftsToMake(two, sk, T), [{ id: 'axe', skill: 'smith', count: 1, xp: 55 }, { id: 'dagger', skill: 'smith', count: 1, xp: 20 }]);
  // a skill is held on its own: Craft's arrows reach a level while Smith's bars wait
  const mixed = [{ id: 'dagger', skill: 'smith', count: 2, xp: 40 }, { id: 'coif', skill: 'craft', count: 10, xp: 100 }];
  assert.deepEqual(craftsToMake(mixed, { ...sk, craft: { level: 1, xp: 0 } }, T), [{ id: 'coif', skill: 'craft', count: 10, xp: 100 }]);
});

test('a craft wanted for itself is never held, and does not count toward the level of the held ones', () => {
  const sk = { smith: { level: 1, xp: 40 } };
  const list = [{ id: 'helmet', skill: 'smith', count: 1, xp: 16, hold: false }, { id: 'dagger', skill: 'smith', count: 2, xp: 40 }];
  assert.deepEqual(craftsToMake(list, sk, T), [list[0]]);
  // a craft that pays no XP is passed through
  assert.deepEqual(craftsToMake([{ id: 'whetstone', skill: 'smith', count: 1, xp: 0 }], sk, T), [{ id: 'whetstone', skill: 'smith', count: 1, xp: 0 }]);
});

test('with no next level to compare with (no table, the last level, no XP figure) nothing is held', () => {
  const list = [{ id: 'dagger', skill: 'smith', count: 2, xp: 40 }];
  assert.deepEqual(craftsToMake(list, { smith: { level: 1, xp: 40 } }, null), list);
  assert.deepEqual(craftsToMake(list, { smith: { level: 4, xp: 600 } }, T), list);
  assert.deepEqual(craftsToMake(list, { smith: { level: 1 } }, T), list);
});
