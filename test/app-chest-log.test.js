import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createLogCost } from '../src/app/logCost.js';
import { endGoals } from '../src/app/collectionLog.js';
import { realisticAccount } from './realistic-account.js';

// Ruling Y: chests come only from completed Treasure Scrolls (game client: "Jar of Dirt from Discover actions; a chest
// when you complete a Treasure Scroll"), so the app no longer costs chest drops or the D1/D2 chest tools as Discover
// progress (one chest per Discover action). Until Treasure Scrolls are modelled they are unknown.

test('logCost: chest drops and D1/D2 chest tools have no farming cost (flat new-entry bonus only)', () => {
  const R = realisticAccount();
  const cost = createLogCost(R.m, R.p, { ad: R.ctx.ad, base: 1 });
  for (const t of [0, 3, 10]) assert.equal(cost('some_chest_item', 'chest_t' + t), 1, 'chest_t' + t);
  assert.equal(cost('some_d_tool', 'chest_d1'), 1);
  assert.equal(cost('some_d_tool', 'chest_d2'), 1);
  // a source with a known farming cost still gets it: a monster's own rare drop
  const e = R.m.encounters.find(x => (x.rareDrops || []).some(d => d.oneInChance > 0));
  const d = e.rareDrops.find(x => x.oneInChance > 0);
  assert.ok(cost(d.itemId, e.taskId) > 1, 'monster rare costed');
});

test('endGoals: the chest row is not counted (hours null) and adds nothing to the total', () => {
  const R = realisticAccount();
  const ctx = { ...R.ctx, rates: {} };
  const { rows, hours } = endGoals(R.m, R.p, ctx, null, null);
  const row = rows.find(r => r.label === 'Treasure chest drops and D1/D2 tools');
  assert.ok(row, 'chest row present');
  assert.equal(row.hours, null);
  assert.match(row.note, /Treasure Scrolls/);
  assert.equal(hours, rows.reduce((a, r) => a + (r.hours || 0), 0));
});
