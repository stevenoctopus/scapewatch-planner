// The simulator's account (src/solver/sim/account.js): XP, levels and what gaining them sets off in the log.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newAccount } from '../src/solver/sim/account.js';
import { logbook } from '../src/solver/sim/logbook.js';
import { game, logData, logMissing } from './solver/game.js';

// a small game: the names are the game's own (Constants), the numbers are made up
const G = {
  XP_HARD_CAP: 1000, LIFE_STARTING_XP: 30,
  maxLevelFor: s => s === 'luck' ? 5 : 4,
  collectionUnlockLuckXp: level => level * 10,
};
const xpTable = { 1: 0, 2: 10, 3: 30, 4: 100, 5: 300 };
const skills = ['mine', 'life', 'luck'];
const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const make = (entries = [], uniform = seq(0.999)) => newAccount({ G, skills, xpTable, book: logbook(entries, { uniform }) });

test('every skill starts at level 1 with no XP, and Life at its starting XP', () => {
  const a = make();
  assert.deepEqual(a.skills.mine, { level: 1, xp: 0 });
  assert.deepEqual(a.skills.life, { level: 3, xp: 30 });
});

test('an account can start from the XP it holds: each skill at that XP and the level it gives', () => {
  const a = newAccount({ G, skills, xpTable, book: logbook([], { uniform: seq(0.999) }), xp: { mine: 35, luck: 400 } });
  assert.deepEqual(a.skills.mine, { level: 3, xp: 35 });
  assert.deepEqual(a.skills.luck, { level: 5, xp: 400 });
  assert.deepEqual(a.skills.life, { level: 3, xp: 30 }); // not named: as a fresh account has it
});

test('XP is kept with its fraction, as the server carries it, and a level is reached when the amounts add up to it', () => {
  const a = make();
  // ten gains of 0.1 + 0.2 three times over: floating sums fall a hair short of 10 without care
  for (let i = 0; i < 100; i++) a.addXp('mine', 0.1);
  assert.equal(a.skills.mine.level, 2);
  assert.ok(Math.abs(a.skills.mine.xp - 10) < 1e-9);
  const b = make();
  b.addXp('mine', 9.75);
  assert.equal(b.skills.mine.level, 1);
  assert.deepEqual(b.addXp('mine', 0.25).levels, 1);
});

test('XP adds up and the level is the XP table\'s, up to the skill\'s top level', () => {
  const a = make();
  assert.deepEqual(a.addXp('mine', 9), { levels: 0, entries: [] });
  assert.equal(a.skills.mine.level, 1);
  assert.deepEqual(a.addXp('mine', 21), { levels: 2, entries: [] });
  assert.deepEqual(a.skills.mine, { level: 3, xp: 30 });
  a.addXp('mine', 500);
  assert.deepEqual(a.skills.mine, { level: 4, xp: 530 }); // level 5 is in the table, but mine stops at 4
  a.addXp('luck', 300);
  assert.equal(a.skills.luck.level, 5);
});

test('a skill\'s XP stops at the hard cap, yet a gain past it still rolls what XP rolls', () => {
  const pet = { id: 'pet', need: { ways: [{ from: { of: 'xp', skill: 'mine' }, chance: 0.001, cap: { xp: 100 } }] } };
  const a = make([pet], seq(0.5, 0.05));
  a.addXp('mine', 5000); // rolls at min(5000, 100) x 0.001 = 0.1: draw 0.5 misses
  assert.equal(a.skills.mine.xp, 1000);
  assert.deepEqual(a.addXp('mine', 5000).entries, ['pet']); // draw 0.05 hits
  assert.equal(a.skills.mine.xp, 1000);
});

test('a new entry pays Luck XP at the Luck level of that moment, and is passed to own()', () => {
  const cape = { id: 'cape', need: { at: [{ skill: 'mine', level: 3 }] } };
  const owned = [];
  const a = newAccount({ G, skills, xpTable, book: logbook([cape], { uniform: seq(0.999) }), own: id => owned.push(id) });
  assert.deepEqual(a.addXp('mine', 30), { levels: 2, entries: ['cape'] });
  assert.deepEqual(owned, ['cape']);
  assert.deepEqual(a.skills.luck, { level: 2, xp: 10 }); // 10 x Luck level 1
  assert.equal(a.entries, 1);
});

test('entries won elsewhere pay Luck XP too, and what that Luck XP reaches is counted in', () => {
  const luckCape = { id: 'luckcape', need: { at: [{ skill: 'luck', level: 2 }] } };
  const gem = { id: 'gem', need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 1 }] } };
  const book = logbook([luckCape, gem], { uniform: seq(0.999) });
  const a = newAccount({ G, skills, xpTable, book });
  const got = a.took(book.roll({ of: 'lootRoll', encounter: 'slime' }));
  assert.deepEqual(got, ['gem', 'luckcape']); // the gem's 10 Luck XP reaches Luck 2, which is the cape
  assert.equal(a.skills.luck.xp, 10 + 20); // the cape paid at Luck level 2
  assert.equal(a.entries, 2);
});

test('the real game: a fresh account is the game\'s own starting account', t => {
  const why = logMissing();
  if (why) return t.skip(why);
  const { G } = game(), data = logData();
  const a = newAccount({ G, skills: data.skills.map(s => s.id), xpTable: data.xpTable, book: logbook([], {}) });
  assert.equal(a.skills.life.level, G.LIFE_STARTING_LEVEL);
  assert.equal(Object.keys(a.skills).length, 30);
  a.addXp('slay', G.XP_AT_EXTENDED_MAX_LEVEL);
  assert.equal(a.skills.slay.level, 120);
  a.addXp('fish', G.XP_HARD_CAP);
  assert.equal(a.skills.fish.level, 99);
});

test('levelled(skill) is told of every level-up, also the ones a new entry\'s Luck XP brings', () => {
  const gem = { id: 'gem', need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 1 }] } };
  const book = logbook([gem], { uniform: seq(0.999) }), told = [];
  const a = newAccount({ G, skills, xpTable, book, levelled: s => told.push(s) });
  a.addXp('mine', 30);
  a.took(book.roll({ of: 'lootRoll', encounter: 'slime' }));
  assert.deepEqual(told, ['mine', 'luck']);
});
