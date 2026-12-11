// A route built step by step (src/solver/policy/build.js chainBuild), resumable. A long run: hours.
//
//   node scripts/route-build.mjs <steps.jsonl> [steps in all = 1000] [worth = 500]
//   REACH=1 node scripts/route-build.mjs route.jsonl        # reach mode: where no candidate gains, the cheapest gate
//
// Reads the game's files from $SW_GAME_DATA and the wiki tables from $SW_WIKI_DATA (see scripts/log-check.mjs).
// Every step taken is appended to the jsonl file as soon as it is chosen; a run begins with the steps already
// there, so a run that was stopped goes on from its file. Progress goes to standard output, one line a step; the
// chain with its hours and the hours of the rest are printed at the end. Where the solver faults, its programme
// is written beside the steps file (<steps.jsonl>.fault.json). Every figure is an estimate (docs/solver/README.md).
import fs from 'node:fs';
import { game, logData, logMissing } from '../test/solver/game.js';
import { gameSim } from '../src/solver/sim/game.js';
import { chainBuild } from '../src/solver/policy/build.js';

const [file, most = '1000', worth = '500'] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/route-build.mjs <steps.jsonl> [steps in all] [worth]'); process.exit(2); }
if (logMissing()) { console.error(logMissing()); process.exit(2); }
process.on('uncaughtException', e => { if (e && e.programme) fs.writeFileSync(file + '.fault.json', JSON.stringify(e.programme)); console.error(e); process.exit(1); });

const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), t = Date.now(), R = g.modules.RaidTreeEffects;
const had = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const first = had.length ? had.map(x => x.step) : [{ craft: 'copper_dagger' }];
if (!had.length) fs.writeFileSync(file, JSON.stringify({ step: first[0] }) + '\n');
const name = s => (typeof s === 'string' ? s.split('/').slice(-2).join('/') : s.craft ? 'craft ' + [].concat(s.craft).join('+').slice(0, 30) : s.wear ? 'wear ' + s.wear : s.drink ? 'drink ' + s.drink : s.pool ? 'pool ' + s.pool
  : s.talent ? 'talent ' + s.talent + ' ' + R.getNode(s.talent).cluster + ' ' + R.getNode(s.talent).value : s.skill + ' ' + s.level);
const seconds = () => ((Date.now() - t) / 1000).toFixed(0);
const log = x => {
  if (x.first) return;
  if (x.skipped) { console.log('   skipped', name(x.skipped), String(x.why).slice(0, 80)); return; }
  if (x.stuck) { console.log('   STUCK with', x.stuck.length, 'columns at the floor\'s figures:', x.stuck.join(' ').slice(0, 2000)); return; }
  if (x.step) fs.appendFileSync(file, JSON.stringify({ step: x.step, gain: x.gain, rate: x.rate, gate: x.gate, reach: x.reach }) + '\n');
  console.log(String(x.i).padStart(3), seconds().padStart(6) + ' s', x.again ? 'again: ' + x.again.length : name(x.step).padEnd(44)
    + (x.reach ? ' reach ' + name(x.reach) : x.gate ? ' gate of ' + name(x.gate) : x.gain !== undefined ? ' gain ' + x.gain.toFixed(1).padStart(9) + (x.rate !== undefined ? ' rate ' + x.rate.toFixed(1).padStart(9) : '') : '')
    + (x.plan ? ' plan ' + x.plan.toFixed(0) : ''));
};
console.log('first', first.length, 'steps');
const b = chainBuild(g, data, sim, { first, most: +most, gear: true, talents: true, refresh: 1000, worth: +worth, reach: process.env.REACH === '1', log });
let sum = 0;
console.log('--- chain');
for (const s of b.steps) {
  sum += s.hours;
  console.log(name(s.step).padEnd(44), s.got ? ('got ' + name(s.got)).padEnd(40) : '', 'hours', s.hours.toFixed(2).padStart(9), 'at h', sum.toFixed(1), s.won ? 'won ' + s.won.length : '', s.quests ? 'quests ' + s.quests.length : '');
}
console.log('total', b.hours.toFixed(1), 'steps', (b.hours - b.rest).toFixed(1), 'rest', b.rest.toFixed(1), seconds() + ' s');
fs.writeFileSync(file + '.done.json', JSON.stringify({ hours: b.hours, rest: b.rest, begun: b.begun || null, steps: b.steps }));
