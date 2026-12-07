// Task 7i fix 1 (Ruling AL): the processing inputs used per action, measured from the bank. A bank_update's bankDelta
// is { slot: { itemId, qty } } with qty the slot's new count (game/connection.js writes it over the slot), so the
// inputs used are the drop in the current task's input count; they belong to the action result before them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createKnowledge } from '../src/app/knowledge.js';

function harness(bank, currentTask) {
  const win = { localStorage: { getItem: () => null, setItem: () => {} }, setInterval: () => 0, setTimeout: () => 0 };
  const ls = [];
  const conn = { state: { player: { skills: {}, bank }, currentTask, taskQueue: [] }, onMessage: fn => { ls.push(fn); return () => {}; } };
  // as game/connection.js: the state first, then the listeners
  const send = (type, d) => {
    if (type === 'bank_update' && d.bankDelta) for (const i in d.bankDelta) conn.state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
    if (type === 'queue_update') conn.state.currentTask = d.currentTask;
    for (const fn of ls) fn(type, d);
  };
  const k = createKnowledge({ win, conn });
  send('game_init', {});
  return { k, send, conn };
}
const smith = (tier, input = 'copper_ore') => ({ skill: 'smith', type: 'processing', activityId: 'bar' + tier, tier, quantity: 40, progress: 0, input, output: 'bar' });
const act = (success, skill = 'smith') => ['action', { results: [{ success, skill, xp: 5, progress: 1 }] }];
const ore = (slot, qty) => ['bank_update', { bankDelta: { [slot]: { itemId: 'copper_ore', qty } } }];

test('inputs per action: the input count drops after each result, by class (success / fail)', () => {
  const h = harness([{ itemId: 'gold', qty: 5 }, { itemId: 'copper_ore', qty: 100 }], smith(0));
  const run = msgs => { for (const [t, d] of msgs) h.send(t, d); };
  // a success that used one, a fail that used one, a success that saved its input, a fail that used none
  run([act(true), ore(1, 99), act(false), ore(1, 98), act(true), act(false)]);
  assert.deepEqual(h.k.inputUse(), { 'smith:0': { perSuccess: 0.5, perFail: 0.5, n: 4, nSuccess: 2, nFail: 2 } });
  // another item moving, the input coming in (a deposit), a gathering action: none of them count
  run([['bank_update', { bankDelta: { 0: { itemId: 'gold', qty: 1 } } }], ore(1, 150), act(true, 'mine')]);
  assert.deepEqual(h.k.inputUse()['smith:0'], { perSuccess: 0.5, perFail: 0.5, n: 4, nSuccess: 2, nFail: 2 });
  // a success after the deposit, using 2 (two slots of the same item: the total counts)
  run([act(true), ore(1, 149), ['bank_update', { bankDelta: { 2: { itemId: 'copper_ore', qty: 0 } } }], ore(1, 148)]);
  assert.deepEqual(h.k.inputUse()['smith:0'], { perSuccess: 1, perFail: 0.5, n: 5, nSuccess: 3, nFail: 2 });
  // kept in the saved data
  assert.ok(h.k.data().inputUse['smith:0']);
});

test('inputs per action: per tier; Scrap tasks, actions with none of the input held and mixed results are left out', () => {
  const h = harness([{ itemId: 'copper_ore', qty: 1 }], smith(3));
  const run = msgs => { for (const [t, d] of msgs) h.send(t, d); };
  run([act(true), ore(0, 0)]); // the last one
  run([act(true), act(false)]); // none held: on Scrap
  assert.deepEqual(h.k.inputUse(), { 'smith:3': { perSuccess: 1, perFail: null, n: 1, nSuccess: 1, nFail: 0 } });
  // a Discover task (input scrap_loot) and a task with no input
  run([['queue_update', { currentTask: { skill: 'discover', type: 'processing', activityId: 'x', tier: 1, input: 'scrap_loot' } }], act(true, 'discover')]);
  run([['queue_update', { currentTask: { ...smith(2), input: undefined } }], act(true)]);
  // a message with a success and a fail: which one used the input is unknown
  run([['queue_update', { currentTask: smith(2) }], ore(0, 10), ['action', { results: [{ success: true, skill: 'smith' }, { success: false, skill: 'smith' }] }], ore(0, 9)]);
  assert.deepEqual(Object.keys(h.k.inputUse()), ['smith:3']);
  // tier 2 from here on
  run([act(false), ore(0, 8)]);
  assert.deepEqual(h.k.inputUse()['smith:2'], { perSuccess: null, perFail: 1, n: 1, nSuccess: 0, nFail: 1 });
});

test('inputs per action: a task change with a new input before the action\'s bank_update keeps that use on the action (N3)', () => {
  const h = harness([{ itemId: 'copper_ore', qty: 10 }, { itemId: 'tin_ore', qty: 10 }], smith(1));
  const run = msgs => { for (const [t, d] of msgs) h.send(t, d); };
  // the last copper action, then the next task (tin) is current before the copper drop arrives
  run([act(true), ['queue_update', { currentTask: smith(4, 'tin_ore') }], ore(0, 9)]);
  assert.deepEqual(h.k.inputUse()['smith:1'], { perSuccess: 1, perFail: null, n: 1, nSuccess: 1, nFail: 0 });
  // the tin task's own actions count on its tier; a copper drop after a tin action is not a tin use
  run([act(false), ['bank_update', { bankDelta: { 1: { itemId: 'tin_ore', qty: 9 } } }], ore(0, 8)]);
  assert.deepEqual(h.k.inputUse()['smith:4'], { perSuccess: null, perFail: 1, n: 1, nSuccess: 0, nFail: 1 });
  assert.deepEqual(h.k.inputUse()['smith:1'], { perSuccess: 1, perFail: null, n: 1, nSuccess: 1, nFail: 0 });
});
