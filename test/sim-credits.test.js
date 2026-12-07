// Skill credits (sim/credits.js): the pools' earned credits, and lever phases that wait until their pool can pay.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
import { sharedCost, sharedEarned, skillCost, skillEarned, SKILL_CREDITS } from '../src/core/sim/credits.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];

test('lever costs: shared 25(2^|p|−1), a skill\'s own 5(2^|p|−1); earned = cost + unspent (Steven\'s export: 575 + 3)', () => {
  assert.equal(sharedCost({ luck: 4, quests: 1, bard: -1, imbue: 1 }), 375 + 25 + 25 + 25);
  const weights = { skills: { bard: -1, brew: 0, cook: -1, farm: -1, fish: -1, imbue: 1, forage: -1, plunder: -1, quests: 1, luck: 4 } };
  assert.equal(sharedEarned({ weights, totalSkillCredits: 3 }), 578); // = 200 + total level 378 on the export
  assert.equal(SKILL_CREDITS.STARTING_TOTAL + 378, 578);
  const w = { activities: { brew: { a: { weight: 1, quantity: 1 }, b: { weight: -1, quantity: 0 } } }, nodes: { brew: { n1: 2 } } };
  assert.equal(skillCost(w, 'brew'), 5 + 5 + 5 + 15);
  assert.deepEqual(skillEarned({ weights: w, individualSkillCredits: { brew: 3 } }), { brew: 33 });
});

// a lever phase the shared pool can't pay for yet waits for the level-ups that pay for it
const acts = (name, type) => ({ type, activities: [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99].map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: { brew: acts('brew', 'gathering') } });
const ctx0 = { ad: { brew: acts('brew', 'gathering') }, levers: {} };
const player = skills => ({ pets: {}, capes: {}, unlocks: {}, skills });

test('a lever phase waits until the shared pool has earned its cost (one credit per level gained)', () => {
  const p = player({ brew: { xp: X(20) }, luck: { xp: X(50) } });
  const goals = { brew: X(60) };
  // luck 1 costs 25; the pool starts 20 short: the phase starts at the 20th level gained, not at t = 1
  const r = simulate(m, p, { detours: [], levers: [{ at: 1, levers: { luck: 1 } }] }, { ...ctx0, goals, leverBudget: 5 });
  const wait = r.timeline.find(e => e.kind === 'leversWait'), on = r.timeline.find(e => e.kind === 'levers');
  assert.ok(wait && wait.t === 1, JSON.stringify(wait));
  assert.ok(on, 'the phase starts once paid for');
  const levels = r.timeline.filter(e => e.kind === 'level' && e.t <= on.t + 1e-12);
  assert.equal(levels.length, 20);
  assert.equal(levels[levels.length - 1].t, on.t);
  // with the credits in hand it starts on time; with no budget given, no check (as before)
  assert.equal(simulate(m, p, { detours: [], levers: [{ at: 1, levers: { luck: 1 } }] }, { ...ctx0, goals, leverBudget: 25 }).timeline.find(e => e.kind === 'levers').t, 1);
  assert.equal(simulate(m, p, { detours: [], levers: [{ at: 1, levers: { luck: 1 } }] }, { ...ctx0, goals }).timeline.find(e => e.kind === 'levers').t, 1);
  // the pools at the end: the shared one 5 + levels gained; Brew's own gains one per Brew task
  const gained = r.timeline.filter(e => e.kind === 'level').length;
  assert.equal(r.credits.shared, 5 + gained);
});
