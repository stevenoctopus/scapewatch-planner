import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModel } from '../src/core/model.js';
import { createCombatModel } from '../src/core/combat.js';
import { createSkillingModel } from '../src/core/skilling.js';
import { initState, toPlayer, levelFor } from '../src/core/sim/state.js';
import { trackRates, fightTracks } from '../src/core/sim/rates.js';
import { simulate, simulateStats, COARSE_NOTE } from '../src/core/sim/simulate.js';
import { realisticAccount } from './realistic-account.js';
import { runCases } from './speed-oracle-lib.js';

// The fast forecast (opts.coarse): fresh plans only when the run's time has grown by a share, the last plan's rates
// and split standing in between. An estimate (COARSE_NOTE): it runs late, since levels gained between fresh plans
// raise no rate until the next one. Measured against the exact run on the speed oracle's cases at grow 0.25: +2.7% to
// +5.1% on the last event, at a fifth to a seventh of the time.
const M = { createModel, createCombatModel, createSkillingModel, initState, toPlayer, levelFor, trackRates, fightTracks, simulate };
const lastT = r => (r.timeline.length ? r.timeline[r.timeline.length - 1].t : 0);

test('fast forecast: fewer fresh plans as the share grows, the same run to within a few percent, and it says it is an estimate', () => {
  const mk = runCases(M, realisticAccount)['realistic: 15 skills + Luck to 99, log'];
  const run = grow => { simulateStats.plans = simulateStats.kept = 0; const r = simulate(...mk(), { noGear: true, coarse: { grow } }); return { r, plans: simulateStats.plans }; };
  const a = run(0.1), b = run(0.5);
  assert.ok(a.r.unknown.includes(COARSE_NOTE) && b.r.unknown.includes(COARSE_NOTE));
  assert.ok(lastT(a.r) > 0 && lastT(b.r) > 0);
  assert.ok(b.plans <= a.plans, `${b.plans} plans at 0.5, ${a.plans} at 0.1`);
  assert.ok(Math.abs(lastT(b.r) / lastT(a.r) - 1) < 0.1, `${lastT(a.r)} h at 0.1, ${lastT(b.r)} h at 0.5`);
  // the default run is untouched: no estimate note without the option
  const plain = simulate(...mk(), { noGear: true, maxSteps: 5 });
  assert.ok(!plain.unknown.includes(COARSE_NOTE));
});
