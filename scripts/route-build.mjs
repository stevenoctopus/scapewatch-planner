// A route built step by step (src/solver/policy/build.js chainBuild), resumable. A long run: hours.
//
//   node scripts/route-build.mjs <steps.jsonl> [steps in all = 1000] [worth = 500]
//   REACH=1 node scripts/route-build.mjs route.jsonl        # reach mode: where no candidate gains, the cheapest gate
//   CORES=8 ...                                             # a crew of 8 threads shares out the candidates measured
//                                                           # (src/solver/policy/crew.js: the route is the same as alone)
//   QUIET=1 ...                                             # no line for each candidate measured (with a crew the lines
//                                                           # are in <steps.jsonl>.crew.log, each member's as it measures)
//
// Reads the game's files from $SW_GAME_DATA and the wiki tables from $SW_WIKI_DATA (see scripts/log-check.mjs).
// Every step taken is appended to the jsonl file as soon as it is chosen; a run begins with the steps already
// there, so a run that was stopped goes on from its file. Progress goes to standard output, one line a step; the
// chain with its hours and the hours of the rest are printed at the end. The table of candidates is kept beside the
// steps file (<steps.jsonl>.table.json): a run that was stopped does not measure it all again. Where the solver faults, its programme
// is written beside the steps file (<steps.jsonl>.fault.json). Every figure is an estimate (docs/solver/README.md).
import fs from 'node:fs';
import { game, logData, logMissing } from '../test/solver/game.js';
import { gameSim } from '../src/solver/sim/game.js';
import { chainBuild, tableText, tableOf } from '../src/solver/policy/build.js';
import { hostCrew, memberCrew } from '../src/solver/policy/crew.js';

const [file, most = '1000', worth = '500'] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/route-build.mjs <steps.jsonl> [steps in all] [worth]'); process.exit(2); }
if (logMissing()) { console.error(logMissing()); process.exit(2); }
// (a thread of a crew: it runs the same build beside the host, measures its share, and writes and prints nothing)
const member = memberCrew();
if (member) process.on('uncaughtException', e => { member.dead(e && e.stack || e); process.exit(1); });
else process.on('uncaughtException', e => { if (e && e.programme) fs.writeFileSync(file + '.fault.json', JSON.stringify(e.programme)); console.error(e); process.exit(1); });

const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), t = Date.now(), R = g.modules.RaidTreeEffects;
const had = member ? [] : fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
// (the members begin with the steps the host read: the file grows while they start)
const first = member ? member.data.first : had.length ? had.map(x => x.step) : [{ craft: 'copper_dagger' }];
// (the table of candidates as the run before left it, <steps.jsonl>.table.json: used where the steps file is as it was then)
const sumOf = text => { let h = 5381; for (let j = 0; j < text.length; j++) h = (Math.imul(h, 33) ^ text.charCodeAt(j)) >>> 0; return h; };
const stepsSum = () => sumOf(fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '');
const readKept = () => { try { const k = tableOf(fs.readFileSync(file + '.table.json', 'utf8')); return k.sum === stepsSum() ? k : null; } catch { return null; } };
const kept = member ? member.data.kept : had.length ? readKept() : null;
const keep = member ? null : state => { fs.writeFileSync(file + '.table.tmp', tableText({ ...state, sum: stepsSum() })); fs.renameSync(file + '.table.tmp', file + '.table.json'); };
const cores = Math.max(1, +(process.env.CORES || 1)), crew = member || (cores > 1 ? hostCrew(cores - 1, new URL(import.meta.url), process.argv.slice(2), { first, kept }) : null);
if (!had.length && !member) fs.writeFileSync(file, JSON.stringify({ step: first[0] }) + '\n');
const name = s => (typeof s === 'string' ? s.split('/').slice(-2).join('/') : s.craft ? 'craft ' + [].concat(s.craft).join('+').slice(0, 30) : s.wear ? 'wear ' + s.wear : s.drink ? 'drink ' + s.drink : s.pool ? 'pool ' + s.pool
  : s.talent ? 'talent ' + s.talent + ' ' + R.getNode(s.talent).cluster + ' ' + R.getNode(s.talent).value : s.skill + ' ' + s.level);
const seconds = () => ((Date.now() - t) / 1000).toFixed(0);
const log = member ? null : x => {
  if (x.first) return;
  if (x.skipped) { console.log('   skipped', name(x.skipped), String(x.why).slice(0, 80)); return; }
  if (x.stuck) { console.log('   STUCK with', x.stuck.length, 'columns at the floor\'s figures:', x.stuck.join(' ').slice(0, 2000)); return; }
  if (x.step) fs.appendFileSync(file, JSON.stringify({ step: x.step, gain: x.gain, rate: x.rate, gate: x.gate, reach: x.reach }) + '\n');
  console.log(String(x.i).padStart(3), seconds().padStart(6) + ' s', x.again ? 'again: ' + x.again.length : name(x.step).padEnd(44)
    + (x.reach ? ' reach ' + name(x.reach) : x.gate ? ' gate of ' + name(x.gate) : x.gain !== undefined ? ' gain ' + x.gain.toFixed(1).padStart(9) + (x.rate !== undefined ? ' rate ' + x.rate.toFixed(1).padStart(9) : '') : '')
    + (x.plan ? ' plan ' + x.plan.toFixed(0) : ''));
};
// (each candidate as it is measured: a long step shows that it moves. QUIET=1: only the steps)
// (every member of a crew writes its own to <steps.jsonl>.crew.log at once: the host prints only between its own)
const say = member || crew ? line => fs.appendFileSync(file + '.crew.log', line + '\n') : line => console.log(line);
const me = member ? member.k : 0;
const progress = process.env.QUIET === '1' ? null : x => (x.by === undefined || x.by === me) && say('      ' + seconds().padStart(6) + ' s  measured ' + name(x.measured).padEnd(44) + ' gain ' + (x.gain || 0).toFixed(1).padStart(9) + ' in ' + x.seconds.toFixed(0).padStart(4) + ' s, of ' + x.left + (x.by !== undefined ? ' (member ' + x.by + ')' : ''));
if (!member) console.log('first', first.length, 'steps' + (crew ? ', a crew of ' + crew.n : '') + (kept ? ', the table kept at step ' + kept.i : ''));
const b = chainBuild(g, data, sim, { first, most: +most, gear: true, talents: true, refresh: 1000, worth: +worth, reach: process.env.REACH === '1', log, progress, crew, kept, keep });
if (member) process.exit(0);
if (crew) crew.close();
let sum = 0;
console.log('--- chain');
for (const s of b.steps) {
  sum += s.hours;
  console.log(name(s.step).padEnd(44), s.got ? ('got ' + name(s.got)).padEnd(40) : '', 'hours', s.hours.toFixed(2).padStart(9), 'at h', sum.toFixed(1), s.won ? 'won ' + s.won.length : '', s.quests ? 'quests ' + s.quests.length : '');
}
console.log('total', b.hours.toFixed(1), 'steps', (b.hours - b.rest).toFixed(1), 'rest', b.rest.toFixed(1), seconds() + ' s');
fs.writeFileSync(file + '.done.json', JSON.stringify({ hours: b.hours, rest: b.rest, begun: b.begun || null, steps: b.steps }));
