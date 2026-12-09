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
  assert.equal(better.xp.success, Math.round(base * (1 + d.getSkillXpBonus('fish'))));
  assert.ok(better.xp.success > base);
  assert.equal(better.xp.lucky, Math.round(base * (2 + d.getSkillXpBonus('fish'))));
});
