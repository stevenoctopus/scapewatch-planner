// A small build, alone (CORES unset or 1) or with a crew of CORES threads: what it built, as JSON on standard
// output. For test/solver-policy-crew.test.js: the two are to be the same.
import { game, logData } from './game.js';
import { gameSim } from '../../src/solver/sim/game.js';
import { chainBuild } from '../../src/solver/policy/build.js';
import { hostCrew, memberCrew } from '../../src/solver/policy/crew.js';

const member = memberCrew();
if (member) process.on('uncaughtException', e => { member.dead(e && e.stack || e); process.exit(1); });
const cores = +(process.env.CORES || 1), crew = member || (cores > 1 ? hostCrew(cores - 1, new URL(import.meta.url)) : null);
const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), measured = [];
const built = chainBuild(g, data, sim, { only: ['task_completion_unlocks/telescope_t1'], skills: ['fish', 'mine', 'cook', 'smith'], most: 3, refresh: 1000, crew, progress: x => measured.push(x.by) });
if (member) process.exit(0);
if (crew) crew.close();
console.log(JSON.stringify({ steps: built.steps.map(s => [s.step, s.gain, s.rate, s.hours]), hours: built.hours, by: [...new Set(measured)].sort() }));
