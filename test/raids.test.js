import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSkillingModel } from '../src/core/skilling.js';
import { createCombatModel } from '../src/core/combat.js';
import { createRaidModel } from '../src/core/raids.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const skilling = createSkillingModel({ items: fx.items, raidTrees: {}, nodesById: {} });
const combat = createCombatModel({ items: fx.items, mobTypes: fx.mobTypes, encounters: fx.encounters, skilling });
const A = 'feeble_acid_slime';
const raids = { raids: [{ id: 'feeble', name: 'Feeble Dungeon', slayLevelRequired: 10, waves: [[A, A, A, A, A]], corruptedWave: [A, A, A, A, A], bossWave: [A, A, A, A, A],
  dropTable: { rare: [{ itemId: 'x', oneInChance: 100 }, { itemId: 'y', oneInChance: 100 }], common: [{ itemId: 'shrimp', maxQuantity: 50 }], milestone: [] } }] };
const R = createRaidModel({ raids, combat, mobTypes: fx.mobTypes });

test('a raid run has a time, Delve XP and per-run rare chances', () => {
  const p = { ...fx.player, skills: { ...fx.player.skills, slay: { level: 10 } } };
  const [r] = R.runs(p);
  assert.ok(r.available && r.safe);
  assert.ok(r.seconds > 60 && r.seconds < 600, 'seconds ' + r.seconds);
  assert.ok(r.delveXp > 100);
  assert.equal(r.rares[0].p, 1 / 100);
  // two items at 1/100: expected runs to get both = 150
  assert.ok(Math.abs(R.runsToCollect([0.01, 0.01]) - 150) < 2);
});

test('below the Slay requirement the dungeon is not available', () => {
  const p = { ...fx.player, skills: { ...fx.player.skills, slay: { level: 3 } } };
  assert.equal(R.runs(p)[0].available, false);
});
