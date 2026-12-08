import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { createCombatModel } from '../src/core/combat.js';
import { createSkillingModel } from '../src/core/skilling.js';
import { initState, toPlayer, levelFor } from '../src/core/sim/state.js';
import { trackRates, fightTracks } from '../src/core/sim/rates.js';
import { simulate } from '../src/core/sim/simulate.js';
import { UNPRICED } from '../src/core/sim/drops.js';
const PARENT_FIRSTS = 'first gather/process/create entries: model one action of every activity';
import { realisticAccount } from './realistic-account.js';
import { fightGrid, skillGrid, walkAccount, walk, ratesHash, WALK_STEPS, runCases, digest, digestDiff } from './speed-oracle-lib.js';

// Task S1 (Ruling AQ): the speed pass must not move any result beyond round-off. test/speed-golden.json holds what the
// parent commit (663cc9a) gives (scripts/gen-speed-golden.mjs, test/speed-oracle-lib.js); the code under test must
// give the same: fights and rates bit for bit, whole runs to 1e-9 relative.
// Runs and rates regenerated for fight potions (the plain fight tracks no longer drink the export's active potions
// for free: a change meant to move results, +0.4% to +0.7% on the runs' last event), with this file's run options.
// Runs and rates regenerated again for gold (monster loot gold, Plunder's published gold, Coin Purses, monster-dropped
// unlocks switching on: changes meant to move results).
// Rates regenerated for the jars (Vigor and Discover tracks make their jar at the published chance: a change meant to
// move the rates; the runs did not move).
const golden = JSON.parse(readFileSync(new URL('./speed-golden.json', import.meta.url)));
const M = { createModel, createCombatModel, createSkillingModel, initState, toPlayer, levelFor, trackRates, fightTracks, simulate };

test('speed oracle: combat.fight and fightOptions give the parent commit\'s numbers, bit for bit', () => {
  const got = fightGrid(M);
  assert.deepStrictEqual(got.sample, golden.fights.sample);
  assert.deepStrictEqual(got.grid, golden.fights.grid);
});

test('speed oracle: track rates over a 400-state walk are the parent commit\'s, bit for bit (cached and uncached)', () => {
  const A = walkAccount(M), B = walkAccount(M);
  assert.equal(golden.rates.length, WALK_STEPS);
  walk(M, A, WALK_STEPS, (st, i) => assert.equal(ratesHash(M, A, st), golden.rates[i], 'cached rates at walk step ' + i));
  walk(M, B, WALK_STEPS, (st, i) => assert.equal(ratesHash(M, B, st, { nocache: true }), golden.rates[i], 'uncached rates at walk step ' + i));
});

test('speed oracle: the skilling model\'s rate functions give the parent commit\'s numbers, bit for bit', () => {
  assert.equal(golden.skilling.length, WALK_STEPS / 10);
  assert.deepStrictEqual(skillGrid(M), golden.skilling);
});

// Whole runs, with the split re-solved at every event as the parent commit did (opts.replanAlways: step d of the speed
// pass keeps a split between structural events, which is a different plan and moves the finish; its own tests are in
// sim-replan.test.js).
for (const [name, mk] of Object.entries(runCases(M, realisticAccount))) {
  test('speed oracle: ' + name + ' runs to the parent commit\'s timeline (1e-9 relative)', t => {
    const want = golden.runs[name];
    assert.ok(want, 'no golden run');
    const t0 = performance.now();
    // medianRule: the parent priced a chance entry at its median (Ruling AR prices it at its mean since Task AR);
    // noGear: the parent fought with the account's own loadouts (gear.js re-equips from everything owned)
    const r = simulate(...mk(), { replanAlways: true, medianRule: true, noGear: true });
    t.diagnostic(`${(performance.now() - t0).toFixed(0)} ms, ${r.steps} steps, last event at ${want.lastT} h`);
    // Task FA narrowed the unpriced first-action section to what it still leaves out, so its note's text changed
    const d = digest(r);
    d.blocking = d.blocking.map(x => (x === UNPRICED.firsts ? PARENT_FIRSTS : x)).sort();
    assert.deepStrictEqual(digestDiff(d, want), []);
  });
}
