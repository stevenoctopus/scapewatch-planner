// The simulator's log book (src/solver/sim/logbook.js): which entries are owned, and what each event of play rolls.
// It reads the same requirement list as the lower bound (entries/needs.js), at the plan's cautious reading.
import test from 'node:test';
import assert from 'node:assert/strict';
import { logbook } from '../src/solver/sim/logbook.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const kill = { of: 'lootRoll', encounter: 'slime' };
const entry = (id, ...ways) => ({ id, need: { ways } });

test('a roll gives an entry when its draw is under the chance, once; other units do not roll it', () => {
  const book = logbook([entry('gem', { from: kill, chance: 0.01 })], { uniform: seq(0.5, 0.5, 0.009, 0.001) });
  assert.deepEqual(book.roll(kill), []);
  assert.deepEqual(book.roll({ of: 'lootRoll', encounter: 'rat' }), []); // no draw is spent on a unit nothing comes from
  assert.deepEqual(book.roll(kill), []);
  assert.deepEqual(book.roll(kill), ['gem']);
  assert.deepEqual(book.roll(kill), []); // owned: not rolled again
  assert.deepEqual([...book.owned], ['gem']);
  assert.equal(book.left, 0);
});

test('the plan reads an open rule cautiously: the chance, not the best case the bound uses', () => {
  const act = { of: 'action', skill: 'fish', activity: 'shrimp' };
  const book = logbook([entry('perch', { from: act, chance: 0, best: 0.01, open: 'log.offTierRaw' })], { uniform: seq(0.0001) });
  assert.deepEqual(book.roll(act), []);
});

test('an action of an activity is also an action of its tier; a finished task is a task of its kind and tier', () => {
  const book = logbook([
    entry('first', { from: { of: 'action', skill: 'plunder', activity: 'stalls' }, chance: 1 }),
    entry('gauntlets', { from: { of: 'action', skill: 'plunder', tier: 0 }, chance: 1 }),
    entry('relic', { from: { of: 'task', kinds: ['skilling', 'slay'] }, chance: 1 }),
    entry('scope', { from: { of: 'task', kinds: ['skilling'], tier: 3 }, chance: 1 }),
  ], { uniform: seq(0.5) });
  assert.deepEqual(book.roll({ of: 'action', skill: 'plunder', activity: 'stalls', tier: 0 }).sort(), ['first', 'gauntlets']);
  assert.deepEqual(book.roll({ of: 'task', kind: 'slay' }), ['relic']);
  assert.deepEqual(book.roll({ of: 'task', kind: 'skilling', tier: 2 }), []);
  assert.deepEqual(book.roll({ of: 'task', kind: 'skilling', tier: 3 }), ['scope']);
});

test('a chain: a link is rolled only once the links before it are owned, and a fallback chance applies from then on', () => {
  const task = { of: 'task', kinds: ['slay'] };
  const book = logbook([
    entry('novice', { from: task, chance: 0.5 }),
    entry('adept', { from: task, chance: 0.5, after: ['novice'] }),
    entry('shiny', { from: task, chance: 0, then: { after: ['adept'], chance: 0.9 } }),
  ], { uniform: seq(0.1) });
  const done = { of: 'task', kind: 'slay' };
  assert.deepEqual(book.roll(done), ['novice']); // adept is not rolled in the same roll that gave novice
  assert.deepEqual(book.roll(done), ['adept']);
  assert.deepEqual(book.roll(done), ['shiny']);
});

test('a pool: a hit gives one member not yet owned, by weight; a share is a fixed part of a hit', () => {
  const roll = { of: 'chestRoll', tier: 0 };
  const way = weight => ({ from: roll, chance: 0.5, pool: { id: 'tools', weight } });
  const book = logbook([entry('axe', way(1)), entry('rod', way(1)), entry('lantern', way(0.5))], { uniform: seq(0.4, 0.9, 0.6, 0.4, 0.0, 0.4, 0.99) });
  // hit (0.4 < 0.5); 0.9 of the weights 1 + 1 + 0.5 is in the lantern's part
  assert.deepEqual(book.roll(roll), ['lantern']);
  assert.deepEqual(book.roll(roll), []);       // 0.6: no hit
  assert.deepEqual(book.roll(roll), ['axe']);  // hit, 0.0 of 1 + 1
  assert.deepEqual(book.roll(roll), ['rod']);  // hit: the last one left, whatever the draw
  assert.deepEqual(book.roll(roll), []);       // the pool is empty: nothing is rolled
  const shared = logbook([entry('a', { from: roll, chance: 0.5, share: 0.5 })], { uniform: seq(0.3, 0.2) });
  assert.deepEqual(shared.roll(roll), []);     // 0.3 is over 0.5 x 0.5
  assert.deepEqual(shared.roll(roll), ['a']);
});

test('a count of units, and a feat of one run', () => {
  const run = { of: 'run', raid: 'feeble' };
  const book = logbook([
    entry('tablet', { from: run, count: 3, chance: 1 }),
    entry('glyph', { from: run, feat: { underMs: 150000 }, chance: 1 }),
    entry('banner', { from: { of: 'run', raid: 'fort' }, feat: { wave: 20 }, chance: 1 }),
    entry('ledger', { from: { of: 'run', raid: 'fort' }, feat: { deposits: 500 }, chance: 1 }),
  ], { uniform: seq(0.5) });
  assert.deepEqual(book.roll(run, { ms: 200000 }), []);
  assert.deepEqual(book.roll(run, { ms: 140000 }), ['glyph']);
  assert.deepEqual(book.roll(run, { ms: 200000 }), ['tablet']);
  assert.deepEqual(book.roll({ of: 'run', raid: 'fort' }, { wave: 19, deposits: 600 }), ['ledger']);
  assert.deepEqual(book.roll({ of: 'run', raid: 'fort' }, { wave: 25, deposits: 0 }), ['banner']);
});

test('an XP gain rolls what is earned per XP, at the gain cut at its cap; thresholds are owned once reached', () => {
  const pet = entry('pet', { from: { of: 'xp', skill: 'mine' }, chance: 1e-6, cap: { xp: 1000, rule: 'pet.gainCap' } });
  const lantern = entry('lantern', { from: { of: 'xp', skill: 'any' }, chance: 1e-6 });
  const cape = { id: 'cape', need: { at: [{ skill: 'mine', level: 99 }, { skill: 'fish', xp: 500 }] } };
  const book = logbook([pet, lantern, cape], { uniform: seq(0.0015, 0.9, 0.0029) });
  // 5,000 Mine XP at once: the pet rolls at 1,000 x 1e-6 (0.0015 misses), the lantern at 5,000 x 1e-6 (0.9 misses)
  assert.deepEqual(book.gain('mine', 5000), []);
  // 3,000 Fish XP: the Mine pet does not roll; the lantern rolls at 0.003 (0.0029 hits)
  assert.deepEqual(book.gain('fish', 3000), ['lantern']);
  assert.deepEqual(book.reach(skill => ({ mine: { level: 99, xp: 0 }, fish: { level: 1, xp: 499 } })[skill]), []);
  assert.deepEqual(book.reach(skill => ({ mine: { level: 99, xp: 0 }, fish: { level: 1, xp: 500 } })[skill]), ['cape']);
});

test('a rate the game does not publish as a fixed chance comes from the curve given, and its absence is an error', () => {
  const wave = { of: 'wave', raid: 'fort', band: 't1' };
  const rare = entry('beacon', { from: wave, chance: null, curve: 'fortress.rareCurve', factor: 1 });
  const book = logbook([rare], { uniform: seq(0.02, 0.005), curve: (way, ctx) => 0.001 * ctx.wave });
  assert.deepEqual(book.roll(wave, { wave: 10 }), []);
  assert.deepEqual(book.roll(wave, { wave: 10 }), ['beacon']);
  assert.throws(() => logbook([rare], { uniform: seq(0.5) }).roll(wave, { wave: 1 }), /curve/);
});

test('an action that says which loot row it drew stamps that row\'s entry, with no second roll', () => {
  const dig = { of: 'action', skill: 'discover', activity: 'burrows' };
  const jar = entry('jar', { from: dig, chance: 0.15, row: 'jar_of_dirt' });
  const notes = entry('notes', { from: dig, chance: 0.01, row: 'misc', sub: 0.1 });
  const perch = entry('perch', { from: dig, chance: 0, best: 0.01, row: 'raw_perch', open: 'log.offTierRaw' });
  const book = logbook([jar, notes, perch], { uniform: seq(0.5, 0.05) });
  assert.deepEqual(book.roll(dig, { row: null }), []); // a row of nothing: the jar is not rolled at its 15%
  assert.deepEqual(book.roll(dig, { row: 'raw_perch' }), []); // the plan's reading of the open rule is still 0
  assert.deepEqual(book.roll(dig, { row: 'misc' }), []); // the row came up, the pick inside it (draw 0.5) did not
  assert.deepEqual(book.roll(dig, { row: 'misc' }), ['notes']); // draw 0.05 under the 10% share
  assert.deepEqual(book.roll(dig, { row: 'jar_of_dirt' }), ['jar']); // no draw needed
});

test('a loot roll that says which rares dropped stamps exactly those, with no second roll', () => {
  const roll = { of: 'lootRoll', encounter: 'slime' };
  const gem = entry('gem', { from: roll, chance: 1 / 500, drop: 'feeble_gem' });
  const rod = entry('rod', { from: roll, chance: 1 / 100, drop: 'rod_t1' });
  const book = logbook([gem, rod], { uniform: () => { throw new Error('rolled again'); } });
  assert.deepEqual(book.roll(roll, { drops: new Set() }), []);
  assert.deepEqual(book.roll(roll, { drops: new Set(['rod_t1']) }), ['rod']);
  assert.deepEqual(book.roll(roll, { drops: new Set(['rod_t1', 'feeble_gem']) }), ['gem']);
});

test('a way that asks for a share of the run\'s damage rolls only above it; milestones of the same run do not ask', () => {
  const run = { of: 'run', raid: 'feeble' };
  const book = logbook([
    entry('salve', { from: run, chance: 1, minShare: 0.05 }),
    entry('tablet', { from: run, count: 2, chance: 1 }),
  ], { uniform: seq(0.5) });
  assert.deepEqual(book.roll(run, { ms: 1, share: 0.05 }), []); // "over 5%"
  assert.deepEqual(book.roll(run, { ms: 1, share: 0.051 }), ['salve', 'tablet']);
});

test('a pool whose pick is read as any member, owned or not: a hit on an owned member gives nothing', () => {
  const wave = { of: 'wave', raid: 'gauntlet', band: 't1' };
  const way = { from: wave, chance: 0.5, pool: { id: 'band', weight: 1 }, open: 'fortress.rarePick' };
  const book = logbook([entry('beacon', way), entry('satchel', way), entry('spice', way), entry('notes', way)], { uniform: seq(0.4, 0.3, 0.4, 0.3, 0.4, 0.8, 0.6), readings: { 'fortress.rarePick': 'any' } });
  assert.deepEqual(book.roll(wave), ['satchel']); // hit; 0.3 of four members is the second
  assert.deepEqual(book.roll(wave), []);          // hit, on the satchel again: nothing
  assert.deepEqual(book.roll(wave), ['notes']);   // hit; 0.8 of four is the fourth, though two are owned by now
  assert.deepEqual(book.roll(wave), []);          // 0.6: no hit
  const kind = logbook([entry('beacon', way), entry('satchel', way)], { uniform: seq(0.4, 0.3, 0.4, 0.9) });
  assert.deepEqual(kind.roll(wave), ['beacon']);  // without that reading a hit gives a member not yet owned
  assert.deepEqual(kind.roll(wave), ['satchel']);
});

test('a count under way: units an account has already done count toward it', () => {
  const run = { of: 'run', raid: 'feeble' };
  const book = logbook([{ id: 'tablet', need: { ways: [{ from: run, count: 3, chance: 1 }] } }, { id: 'rare', need: { ways: [{ from: run, chance: 0.5 }] } }], { uniform: () => 0.9 });
  assert.equal(book.counted('tablet'), 0);
  assert.equal(book.counted('tablet', 2), 2);
  assert.deepEqual(book.roll(run), ['tablet']);
  assert.throws(() => book.counted('rare', 1), /logbook: rare is not counted in units/);
  assert.throws(() => book.counted('nope', 1), /logbook: no entry nope/);
});
