import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goldPerSuccess, estimateTaskGold } from '../src/app/knowledge.js';

// Game client: Bard's gold share of a successful action is 195 / (297 + one weight per scroll tier 0..min(10, t + 1)).
test('Bard gold per success uses the client share 195 / (297 + scroll tiers)', () => {
  for (const t of [0, 3, 9, 10]) {
    const plunder = goldPerSuccess('plunder', t);
    const share = 195 / (297 + Math.min(10, t + 1) + 1);
    assert.ok(Math.abs(goldPerSuccess('bard', t) - plunder * share) <= 1e-12 * plunder, 'tier ' + t);
    assert.ok(Math.abs(estimateTaskGold({ skill: 'bard', tier: t, quantity: 10, lucky: true }) - 20 * plunder * share) <= 1e-9 * plunder, 'task tier ' + t);
  }
  assert.ok(Math.abs(goldPerSuccess('bard', 0) / goldPerSuccess('plunder', 0) - 195 / 299) < 1e-12);
});
