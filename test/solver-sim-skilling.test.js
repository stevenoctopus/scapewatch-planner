// The simulator's skilling actions (src/solver/sim/skilling.js): what one cooldown of an activity gives.
import test from 'node:test';
import assert from 'node:assert/strict';
import { skillingRates, cooldown } from '../src/solver/sim/skilling.js';
import { PLAN, planFaults } from '../src/solver/sim/readings.js';
import { REGISTER } from '../src/solver/rules/register.js';
import { buildWorld } from '../src/solver/entries/index.js';
import { game, logData, logMissing, account } from './solver/game.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const crab = { skill: 'fish', id: 'raw_crab', tier: 2, level: 20, kind: 'gathering', xp: 17,
  loot: [{ itemId: 'raw_crab', weight: 99 }, { itemId: 'raw_lobster', weight: 1 }] };
const rates = { seconds: 8, success: 0.7, double: 0.2, xp: { success: 20, fail: 2, lucky: 40 } };

test('every reading the simulator takes is the plan\'s side of a registered open rule', () => {
  assert.deepEqual(planFaults(REGISTER), []);
  assert.deepEqual(planFaults([{ id: 'lucky.progress', status: 'published' }]).length, Object.keys(PLAN).length);
});

test('a failed action takes its time, pays the fail XP and gives nothing else', () => {
  const c = cooldown(crab, rates, { uniform: seq(0.7) });
  assert.deepEqual(c, { seconds: 8, failed: true, rows: [], xp: 2, progress: 0 });
});

test('a success draws one row of the loot table; a double gather draws a second and pays its XP too', () => {
  // draws: success 0.1, double 0.5 (no), row 0.5 → raw_crab
  assert.deepEqual(cooldown(crab, rates, { uniform: seq(0.1, 0.5, 0.5) }), { seconds: 8, failed: false, rows: ['raw_crab'], xp: 20, progress: 1 });
  // success, double 0.1 (yes), rows 0.5 → crab and 0.995 → lobster
  assert.deepEqual(cooldown(crab, rates, { uniform: seq(0.1, 0.1, 0.5, 0.995) }), { seconds: 8, failed: false, rows: ['raw_crab', 'raw_lobster'], xp: 40, progress: 2 });
});

test('a Lucky cooldown never fails and resolves twice, each with its own double gather', () => {
  // first: double 0.5 (no), row; second: double 0.1 (yes), two rows
  const c = cooldown(crab, rates, { lucky: true, uniform: seq(0.5, 0.5, 0.1, 0.5, 0.5) });
  assert.deepEqual(c, { seconds: 8, failed: false, rows: ['raw_crab', 'raw_crab', 'raw_crab'], xp: 60, progress: 3 });
  // read the other way (one count per action), the same cooldown moves the task half as far
  assert.equal(cooldown(crab, rates, { lucky: true, uniform: seq(0.5, 0.5, 0.1, 0.5, 0.5), readings: { ...PLAN, 'lucky.progress': 1 } }).progress, 1.5);
});

test('a row of nothing gives no item, and a Bard scroll row is named by its tier', () => {
  const dig = { skill: 'discover', id: 'burrows', tier: 2, level: 20, kind: 'processing', xp: 18, loot: [{ itemId: 'jar_of_dirt', weight: 3 }, { itemId: null, weight: 17 }] };
  assert.deepEqual(cooldown(dig, { ...rates, double: 0 }, { uniform: seq(0.1, 0.5) }).rows, [null]);
  const song = { skill: 'bard', id: 'song', tier: 1, level: 10, kind: 'gathering', xp: 5,
    loot: [{ itemId: 'gold', weight: 2 }, { itemId: 'scroll_drop', weight: 1 }, { itemId: 'scroll_drop', weight: 1 }] };
  assert.deepEqual(cooldown(song, { ...rates, double: 0 }, { uniform: seq(0.1, 0.9) }).rows, ['scroll_t1']);
});

test('rates come from the game\'s own client code on the account given', t => {
  const why = logMissing();
  if (why) return t.skip(why);
  const g = game(), world = buildWorld(g, logData());
  const shrimp = world.activities.get('fish/raw_shrimp');
  const d = account({ fish: 1 });
  const r = skillingRates(d, g.G, shrimp);
  assert.equal(r.seconds, d.actionDurationFor('fish', 1));
  assert.equal(r.seconds, 9.99); // 10 s less the game's Vigor share at Vigor level 1
  assert.equal(r.success, 0.7);
  assert.equal(r.double, 0);
  assert.deepEqual(r.xp, { success: shrimp.xp, fail: 1, lucky: 2 * shrimp.xp });
  // a tool the game counts raises the XP by the game's own bonus
  const tool = Object.entries(g.items).find(([, it]) => it.unlockType === 'tool' && it.unlockSkill === 'fish');
  d.unlocks.tools[tool[0]] = true;
  const base = 1000, better = skillingRates(d, g.G, { ...shrimp, xp: base });
  assert.equal(better.xp.success, base * (1 + d.getSkillXpBonus('fish')));
  assert.ok(better.xp.success > base);
  assert.equal(better.xp.lucky, base * (2 + d.getSkillXpBonus('fish')));
  // no amount is rounded: the server carries a gain's fraction (rule xp.rounding)
  const odd = skillingRates(d, g.G, { ...shrimp, xp: 13 });
  assert.equal(odd.xp.success, 13 * (1 + d.getSkillXpBonus('fish')));
  assert.ok(odd.xp.success > 13 && odd.xp.success < 14 && !Number.isInteger(odd.xp.success));
  assert.equal(odd.xp.fail, g.G.activityFailXP(13) * (1 + d.getSkillXpBonus('fish')));
});

// ---- processing: an action turns one input into one output ----
const cook = { skill: 'cook', id: 'crab', tier: 2, level: 20, kind: 'processing', xp: 19, input: 'raw_crab', loot: [] };
const cooking = { seconds: 8, success: 0.7, double: 0, save: 0.25, scrapDivisor: 2, xp: { success: 20, fail: 2, lucky: 40 } };

test('processing: a success makes the output and uses the input, unless the save roll keeps it', () => {
  // draws: success 0.1, save 0.5 (no)
  assert.deepEqual(cooldown(cook, cooking, { stock: 5, uniform: seq(0.1, 0.5) }), { seconds: 8, failed: false, rows: ['crab'], xp: 20, progress: 1, used: 1, scrap: 0 });
  // success 0.1, save 0.2 (kept)
  assert.equal(cooldown(cook, cooking, { stock: 5, uniform: seq(0.1, 0.2) }).used, 0);
});

test('processing: a failed action uses its input too, and the save roll can keep it (the game\'s patch note)', () => {
  assert.deepEqual(cooldown(cook, cooking, { stock: 5, uniform: seq(0.9, 0.5) }), { seconds: 8, failed: true, rows: [], xp: 2, progress: 0, used: 1, scrap: 0 });
  assert.equal(cooldown(cook, cooking, { stock: 5, uniform: seq(0.9, 0.2) }).used, 0);
});

test('processing with no input left works on scraps: half the XP, nothing made, the task still moves', () => {
  assert.deepEqual(cooldown(cook, cooking, { stock: 0, uniform: seq(0.1) }), { seconds: 8, failed: false, rows: [], xp: 10, progress: 1, used: 0, scrap: 1 });
  assert.deepEqual(cooldown(cook, cooking, { stock: 0, uniform: seq(0.9) }), { seconds: 8, failed: true, rows: [], xp: 1, progress: 0, used: 0, scrap: 1 });
});

test('processing on a Lucky task: two outputs from two inputs; with one input left the second action is not counted on', () => {
  const two = cooldown(cook, cooking, { lucky: true, stock: 5, uniform: seq(0.5) });
  assert.deepEqual(two, { seconds: 8, failed: false, rows: ['crab', 'crab'], xp: 40, progress: 2, used: 2, scrap: 0 });
  const one = cooldown(cook, cooking, { lucky: true, stock: 1, uniform: seq(0.5) });
  assert.deepEqual(one, { seconds: 8, failed: false, rows: ['crab'], xp: 20, progress: 1, used: 1, scrap: 0 });
});

test('the real game: a processing activity knows its input, and its spare roll is the save', t => {
  const why = logMissing();
  if (why) return t.skip(why);
  const g = game(), world = buildWorld(g, logData());
  assert.equal(world.activities.get('cook/crab').input, 'raw_crab');
  assert.equal(world.activities.get('smith/copper_bar').input, 'copper_ore');
  assert.equal(world.activities.get('fish/raw_crab').input, undefined);
  assert.equal(world.activities.get('discover/burrows').input, undefined); // digs up scrap loot: nothing is used
  for (const a of world.activities.values()) if (['cook', 'smith', 'craft', 'imbue', 'brew'].includes(a.skill)) assert.ok(g.items[a.input] && g.items[a.id], a.skill + '/' + a.id);
  const d = account({ cook: 20 });
  const r = skillingRates(d, g.G, world.activities.get('cook/crab'));
  assert.equal(r.double, 0);
  assert.equal(r.save, d.doubleGatherOrSaveFor('cook', 20));
});

test('a T10 raw gathered may turn into its God raw, or else its Chaos raw; a whale may bring ribs as well', async () => {
  const { gatheredAs } = await import('../src/solver/sim/skilling.js');
  const R = { GOD_RESOURCE_ONE_IN: 10, CHAOS_RESOURCE_ONE_IN: 4, WHALE_RIBS_ONE_IN: 5, WHALE_RIBS_ID: 'ribs', WHALE_RIBS_SOURCE_RAW: 'raw_whale',
    GOD_RESOURCE_CONVERSION: { star_ore: 'god_ore', raw_whale: 'god_tongue' }, CHAOS_RESOURCE_CONVERSION: { star_ore: 'chaos_ore' } };
  assert.deepEqual(gatheredAs(R, 'copper_ore', seq(0)), { item: 'copper_ore', extra: [] }); // no roll at all
  assert.deepEqual(gatheredAs(R, 'star_ore', seq(0.05)), { item: 'god_ore', extra: [] });
  assert.deepEqual(gatheredAs(R, 'star_ore', seq(0.5, 0.2)), { item: 'chaos_ore', extra: [] }); // not God, then 1 in 4
  assert.deepEqual(gatheredAs(R, 'star_ore', seq(0.5, 0.3)), { item: 'star_ore', extra: [] });
  assert.deepEqual(gatheredAs(R, 'raw_whale', seq(0.5, 0.1)), { item: 'raw_whale', extra: ['ribs'] }); // no Chaos whale: the second draw is the ribs
  assert.deepEqual(gatheredAs(R, 'raw_whale', seq(0.05, 0.1)), { item: 'god_tongue', extra: ['ribs'] });
});
