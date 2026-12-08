// Writes test/speed-golden.json: the oracle of the speed pass (Task S1, Ruling AQ; test/speed-oracle-lib.js), worked
// out by the code BEFORE the speed pass. Run it with SROOT pointing at a checkout of the parent commit (663cc9a):
//   git worktree add /tmp/base 663cc9a && SROOT=/tmp/base/ node scripts/gen-speed-golden.mjs
// The account builders and the oracle functions are this repo's (test/); every model and simulator module is SROOT's.
// It takes a few minutes (the stand-in runs take 15–60 s each before the speed pass). Do not regenerate it from the
// code under test: it would then prove nothing. (After a change to the model that is meant to move results, the
// oracle's job is done: regenerate from the commit before the next speed change, or retire the test.)
// Regenerated 8 Dec 2026 from v0.51.19 (SROOT = this repo): double gather XP (v0.51.16) and exact kill times
// (v0.51.19) moved the model's results on purpose. It is the baseline for the next speed change.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { fightGrid, ratesWalk, skillGrid, runCases, digest } from '../test/speed-oracle-lib.js';

const ROOT = process.env.SROOT;
if (!ROOT) throw new Error('set SROOT to a checkout of the commit before the speed pass');
const imp = f => import(ROOT + f);
const M = {
  ...(await imp('src/core/model.js')), ...(await imp('src/core/combat.js')), ...(await imp('src/core/skilling.js')),
  ...(await imp('src/core/sim/state.js')), ...(await imp('src/core/sim/rates.js')), ...(await imp('src/core/sim/simulate.js')),
};
const { realisticAccount } = await imp('test/realistic-account.js');
const PARENT_FIRSTS = 'first gather/process/create entries: model one action of every activity';
const FIRSTS = await imp('src/core/sim/drops.js').then(x => x.UNPRICED && x.UNPRICED.firsts, () => null);
const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const out = { from: process.argv[3] || '663cc9a', fights: fightGrid(M), rates: ratesWalk(M), skilling: skillGrid(M), runs: {} };
for (const [name, mk] of Object.entries(runCases(M, realisticAccount))) {
  if (only && !only.test(name)) continue;
  const t0 = performance.now();
  // the options and the note mapping of the test (test/sim-speed-oracle.test.js): the parent commit ignores options it
  // does not know, and a later commit run with them is compared like for like
  const d = digest(M.simulate(...mk(), { replanAlways: true, medianRule: true, noGear: true }));
  if (FIRSTS) d.blocking = d.blocking.map(x => (x === FIRSTS ? PARENT_FIRSTS : x)).sort();
  out.runs[name] = d;
  console.log(name, (performance.now() - t0).toFixed(0) + ' ms', 'steps', out.runs[name].steps, 'lastT', out.runs[name].lastT);
}
const file = fileURLToPath(new URL('../test/speed-golden.json', import.meta.url));
writeFileSync(file, JSON.stringify(out) + '\n');
console.log('wrote', file);
