// Replaying recorded play against the simulator (src/solver/sim/replay.js): the walks between recorded actions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { walkGaps, levelsOverTime, replayWalks, actionLengths, pauses, beforeTrips, speedBracket, roundingFits } from '../src/solver/sim/replay.js';

// recorded actions as the planner's export keeps them: t (ms, the action's start), duration (s), the place
const action = (t, nodeId, more = {}) => ({ t, skill: 'fish', activityId: 'shrimp', nodeId, duration: 10, level: 1, ...more });

test('a walk is the time between the end of the last action at one place and the start of the first at the next', () => {
  const actions = [action(0, 'pond'), action(10000, 'pond'), action(80000, 'mine'), action(90000, 'mine'), action(100000, 'mine'), action(400000, 'pond')];
  assert.deepEqual(walkGaps(actions), [
    { from: 'pond', to: 'mine', at: 20000, seconds: 60 },
    { from: 'mine', to: 'pond', at: 110000, seconds: 290 },
  ]);
});

test('a gap with a fight, a death or a raid in it is no clean walk and is left out', () => {
  const actions = [action(0, 'pond'), action(80000, 'mine'), action(200000, 'pond')];
  const others = [{ t: 150000, kind: 'kill', taskId: 'slime' }];
  assert.deepEqual(walkGaps(actions, others), [{ from: 'pond', to: 'mine', at: 10000, seconds: 70 }]);
});

test('the level of a skill over time is bracketed by the recorded actions of that skill around the moment', () => {
  const actions = [action(0, 'gym', { skill: 'vigor', level: 3 }), action(50000, 'pond'), action(90000, 'gym', { skill: 'vigor', level: 5 })];
  const at = levelsOverTime(actions, 'vigor', { now: 7 });
  assert.deepEqual(at(-5), { low: 1, high: 3 });   // before the first: anything up to it
  assert.deepEqual(at(0), { low: 3, high: 3 });
  assert.deepEqual(at(60000), { low: 3, high: 5 });
  assert.deepEqual(at(95000), { low: 5, high: 7 }); // after the last: up to the level of now
});

test('a recorded walk fits when its time lies between the route at the fastest and at the slowest speed of then', () => {
  const gaps = [
    { from: 'pond', to: 'mine', at: 0, seconds: 100 },   // 1,000 px at 10 px/s
    { from: 'mine', to: 'pond', at: 1, seconds: 84 },    // within the speeds of then (10 to 12 px/s): fits
    { from: 'pond', to: 'mine', at: 2, seconds: 40 },    // far too quick: a potion or a teleport
    { from: 'mine', to: 'pond', at: 3, seconds: 300 },   // far too slow: something else went on
    { from: 'pond', to: 'moon', at: 4, seconds: 50 },    // no route known
  ];
  const out = replayWalks(gaps, { distance: (a, b) => (b === 'moon' ? null : 1000), speedAt: () => ({ low: 10, high: 12 }), slack: 2 });
  assert.deepEqual(out.walks.map(w => w.verdict), ['fits', 'fits', 'faster', 'slower', 'no route']);
  assert.deepEqual([out.walks[0].pixels, out.walks[0].fastest, out.walks[0].slowest], [1000, 1000 / 12, 100]);
  assert.deepEqual(out.counts, { fits: 2, faster: 1, slower: 1, 'no route': 1 });
  // how far the fitting walks are from the middle speed's time, as measured / expected
  assert.ok(Math.abs(out.ratio.median - (100 / (1000 / 11) + 84 / (1000 / 11)) / 2) < 1e-9);
});

test('the length of a recorded action is the time to the next one at the same place and activity, held against the length the game\'s sums gave', () => {
  const actions = [action(0, 'pond'), action(10020, 'pond'), action(20010, 'pond', { activityId: 'crab' }), action(31000, 'pond', { activityId: 'crab' }), action(90000, 'mine')];
  // 10.02 s for the shrimp, a change of activity (left out), 10.99 s for the crab, then a move (left out)
  const out = actionLengths(actions);
  assert.deepEqual(out.map(x => [x.skill, x.predicted, Math.round(x.off * 1000)]), [['fish', 10, 20], ['fish', 10, 990]]);
});

test('a pause is a gap at one place longer than the action; it is a walk from the place and back to it', () => {
  const actions = [action(0, 'pond'), action(10000, 'pond'), action(40000, 'pond'), action(50100, 'pond'), action(200000, 'mine'), action(260000, 'mine')];
  assert.deepEqual(pauses(actions, [], { least: 2 }), [
    { from: 'pond', to: 'pond', at: 20000, seconds: 20, index: 1 },
    { from: 'mine', to: 'mine', at: 210000, seconds: 50, index: 4 },
  ]);
  // one with a fight in it is left out
  assert.deepEqual(pauses(actions, [{ t: 30000, kind: 'kill' }], { least: 2 }).map(p => p.index), [4]);
});

test('before a trip: the actions and the successes since the bag was last empty (the arrival at the place, or the trip before)', () => {
  const actions = [action(0, 'pond'), action(10000, 'pond'), action(20000, 'pond'), /* trip */ action(60000, 'pond'), action(70000, 'pond'), /* trip */ action(120000, 'pond'),
    action(300000, 'mine'), action(310000, 'mine'), /* trip */ action(400000, 'mine')];
  // results as the export keeps them: t (ms, the action's end), skill, success; the one at 320 s is missing
  const result = (t, success) => ({ t, skill: 'fish', success, xp: 1 });
  const results = [result(10010, true), result(20005, false), result(30000, true), result(70000, true), result(80020, true), result(130000, true), result(310000, true), { t: 315000, kind: 'kill' }];
  const out = beforeTrips(actions, results, [2, 4, 7]);
  assert.deepEqual(out, [
    { index: 2, skill: 'fish', activityId: 'shrimp', nodeId: 'pond', actions: 3, successes: 2, unknown: 0 },
    { index: 4, skill: 'fish', activityId: 'shrimp', nodeId: 'pond', actions: 2, successes: 2, unknown: 0 },
    { index: 7, skill: 'fish', activityId: 'shrimp', nodeId: 'mine', actions: 2, successes: 1, unknown: 1 },
  ]);
});

test('the speeds an account can have walked at: the slowest is its lowest level of then with no bonus, the fastest its highest with the boosts and bonuses of now', () => {
  const speedAt = speedBracket(level => 10 + level, () => ({ low: 3, high: 5 }), { boost: 1, bonus: 0.1 });
  const s = speedAt(0);
  assert.equal(s.low, 13);
  assert.ok(Math.abs(s.high - 16 * 1.1) < 1e-9);
});

test('which rounding the XP a server paid fits: a fraction carried over shows as whole amounts that take turns', () => {
  // 13.4 XP a gain, paid as the whole part with the fraction carried: 13, 13, 14, 13, 14 (remainder 0.4, 0.8, 0.2, 0.6, 0.0)
  const carried = [13, 13, 14, 13, 14].map(paid => ({ amount: 13.4, paid }));
  assert.deepEqual(roundingFits(carried), { gains: 5, carry: 5, down: 3, nearest: 3, up: 2 });
  // every gain rounded down fits a carried fraction for two gains only: after 0.4 + 0.4 + 0.4 a whole XP is due
  const floored = [13, 13, 13, 13, 13].map(paid => ({ amount: 13.4, paid }));
  assert.deepEqual(roundingFits(floored), { gains: 5, carry: 3, down: 5, nearest: 5, up: 0 });
  // the remainder the first gain met is not known: any start that explains the run is taken
  assert.equal(roundingFits([{ amount: 9.5, paid: 10 }, { amount: 9.5, paid: 9 }, { amount: 9.5, paid: 10 }]).carry, 3);
  // a gain that does not fit starts the count afresh from what it shows
  assert.equal(roundingFits([{ amount: 9.25, paid: 9 }, { amount: 9.25, paid: 10 }, { amount: 9.25, paid: 10 }, { amount: 9.25, paid: 9 }]).carry, 3);
});
