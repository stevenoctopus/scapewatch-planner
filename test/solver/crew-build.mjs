// A small build, alone (CORES unset or 1) or with a crew of CORES threads: what it built, as JSON on standard
// output. For test/solver-policy-crew.test.js: the two are to be the same. With AGAIN=1 the build is then begun
// again from its first two steps with the table it kept there (chainBuild's `keep`, `kept`): `again` tells what that built.
import { game, logData } from './game.js';
import { gameSim } from '../../src/solver/sim/game.js';
import { chainBuild, tableText, tableOf } from '../../src/solver/policy/build.js';
import { hostCrew, memberCrew } from '../../src/solver/policy/crew.js';

const member = memberCrew();
if (member) process.on('uncaughtException', e => { member.dead(e && e.stack || e); process.exit(1); });
const cores = +(process.env.CORES || 1), crew = member || (cores > 1 ? hostCrew(cores - 1, new URL(import.meta.url)) : null);
const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), measured = [], keeps = [];
const options = { only: ['task_completion_unlocks/telescope_t1'], skills: ['fish', 'mine', 'cook', 'smith'], most: 3, refresh: 1000 };
const built = chainBuild(g, data, sim, { ...options, crew, progress: x => measured.push(x.by), keep: member ? null : state => keeps.push(tableText(state)) });
if (member) process.exit(0);
if (crew) crew.close();
const out = { steps: built.steps.map(s => [s.step, s.gain, s.rate, s.hours]), hours: built.hours, by: [...new Set(measured)].sort(), measured: measured.length };
if (process.env.AGAIN === '1') {
  const kept = keeps.map(tableOf).filter(k => k.i === 2).at(-1), first = built.steps.slice(0, 2).map(s => s.step);
  const run = kept => { let n = 0; const b = chainBuild(g, data, gameSim(g, data, { seed: 1 }), { ...options, first, kept, progress: () => n++ }); return { steps: b.steps.map(s => [s.step, s.gain, s.rate, s.hours]), hours: b.hours, measured: n }; };
  out.again = { table: kept ? kept.table.length : 0, with: run(kept), without: run(null) };
}
console.log(JSON.stringify(out));
