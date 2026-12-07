// Benchmark: the simulator on Steven's real account and the real game data (test/real-account.js; the data lives
// outside the repository, see SW_GAME_DATA / SW_EXPORT there).
//   node scripts/bench-real.mjs [--steps N] [--json]
// --steps N: stop after N simulation steps (default: the simulator's own limit, i.e. the whole run).
// Prints the build time, the simulation time, steps, ms per step, the finishes, what blocks a finish, and the
// timeline's events by kind.
import { realAccount, realDataMissing, GAME_DATA_DIR, EXPORT_FILE } from '../test/real-account.js';
import { simulate } from '../src/core/sim/simulate.js';

const args = process.argv.slice(2);
const arg = k => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const steps = arg('--steps') ? Number(arg('--steps')) : null;
const asJson = args.includes('--json');

const missing = realDataMissing();
if (missing) { console.error(missing); process.exit(2); }

const t0 = performance.now();
const { m, p, ctx } = realAccount();
const buildMs = performance.now() - t0;
const t1 = performance.now();
const r = simulate(m, p, {}, ctx, steps ? { maxSteps: steps } : {});
const simMs = performance.now() - t1;

const kinds = {};
for (const e of r.timeline) kinds[e.kind] = (kinds[e.kind] || 0) + 1;
const out = {
  gameData: GAME_DATA_DIR, export: EXPORT_FILE,
  buildMs: Math.round(buildMs), simMs: Math.round(simMs), steps: r.steps, msPerStep: +(simMs / r.steps).toFixed(1),
  simHoursReached: r.timeline.length ? r.timeline[r.timeline.length - 1].t : 0,
  finishHours: r.finishHours, partialFinishHours: r.partialFinishHours,
  expectedFinishHours: r.expectedFinishHours, expectedPartialFinishHours: r.expectedPartialFinishHours,
  blocking: r.blocking, unknown: r.unknown.filter(u => !r.blocking.includes(u)), kinds,
};
if (asJson) console.log(JSON.stringify(out, null, 1));
else {
  console.log(`build ${out.buildMs} ms; simulate ${(simMs / 1000).toFixed(1)} s, ${out.steps} steps, ${out.msPerStep} ms/step, sim time reached ${out.simHoursReached.toFixed(1)} h`);
  console.log(`finish ${out.finishHours} h (partial ${out.partialFinishHours} h); expected ${out.expectedFinishHours} h (partial ${out.expectedPartialFinishHours} h)`);
  console.log('blocking:'); for (const b of out.blocking) console.log('  ' + b);
  console.log('other unknowns:'); for (const u of out.unknown) console.log('  ' + u);
  console.log('timeline:', JSON.stringify(kinds));
}
