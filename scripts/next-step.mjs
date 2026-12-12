// The next step for an account as it is (the online mode's first piece): one pick of the builder
// (src/solver/policy/build.js chainBuild) from an export of the planner, not from a new account.
//
//   node scripts/next-step.mjs <export.json> [steps = 1] [worth = 500]
//   CORES=8 ...        # a crew of threads shares out the candidates (src/solver/policy/crew.js)
//   TABLE=<file> ...   # the table of candidates kept from pick to pick (chainBuild's keep/kept): the next pick
//                      # from the same file measures only what the choice asks
//
// Reads the game's files from $SW_GAME_DATA and the wiki tables from $SW_WIKI_DATA. Prints the step chosen, its
// gain and hours, and the time the pick took. Every figure is an estimate (docs/solver/README.md).
import fs from 'node:fs';
import { game, logData, logMissing } from '../test/solver/game.js';
import { gameSim, sinceOf } from '../src/solver/sim/game.js';
import { chainBuild } from '../src/solver/policy/build.js';
import { hostCrew, memberCrew } from '../src/solver/policy/crew.js';

const [file, most = '1', worth = '500'] = process.argv.slice(2);
if (!file) { console.error('usage: node scripts/next-step.mjs <export.json> [steps] [worth]'); process.exit(2); }
if (logMissing()) { console.error(logMissing()); process.exit(2); }
const member = memberCrew();
if (member) process.on('uncaughtException', e => { member.dead(e && e.stack || e); process.exit(1); });
const t = Date.now(), seconds = () => ((Date.now() - t) / 1000).toFixed(0);
const exp = JSON.parse(fs.readFileSync(file, 'utf8'));
const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1, init: exp.gameInit, custom: exp.customState, since: sinceOf(exp) });
const cores = Math.max(1, +(process.env.CORES || 1)), crew = member || (cores > 1 ? hostCrew(cores - 1, new URL(import.meta.url), process.argv.slice(2)) : null);
const me = member ? member.k : 0;
if (!member) console.log('account read in', seconds(), 's: total level', Object.values(sim.account.skills).reduce((n, s) => n + s.level, 0), 'entries owned', sim.book.owned.size, 'of', sim.log.entries.length, sim.behind ? '(' + sim.behind + ' more the export does not name)' : '');
const name = s => (typeof s === 'string' ? s : JSON.stringify(s));
const b = chainBuild(g, data, sim, { most: +most, gear: true, talents: true, refresh: 1000, worth: +worth, reach: true, crew,
  log: member ? null : x => { if (x.step) console.log(seconds().padStart(6) + ' s  step', name(x.step), x.gain !== undefined ? 'gain ' + x.gain.toFixed(1) : '', x.rate !== undefined ? 'rate ' + x.rate.toFixed(1) : '', x.gate ? 'gate of ' + name(x.gate) : '', x.reach ? 'reach ' + name(x.reach) : ''); else if (x.again) console.log(seconds().padStart(6) + ' s  again', x.again.length); },
  progress: x => (x.by === undefined || x.by === me) && fs.appendFileSync(file + '.pick.log', seconds().padStart(6) + ' s  measured ' + name(x.measured).padEnd(50) + ' gain ' + (x.gain || 0).toFixed(1).padStart(10) + ' in ' + x.seconds.toFixed(0).padStart(4) + ' s of ' + x.left + (x.by !== undefined ? ' (member ' + x.by + ')' : '') + '\n') });
if (member) process.exit(0);
if (crew) crew.close();
for (const s of b.steps) console.log(name(s.step).padEnd(50), 'hours', s.hours.toFixed(2));
console.log('plan of the rest', b.rest.toFixed(0), 'hours;', seconds(), 's in all');
