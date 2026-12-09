// The lower bound on the hours to a full collection log, as far as the model reaches today.
//
//   node scripts/bound.mjs
//   node scripts/bound.mjs --samples 200 [--seed 1]    # the sampled floor as well (bound/sampled.js)
//
// Reads the game's files from $SW_GAME_DATA and the wiki tables from $SW_WIKI_DATA (see scripts/log-check.mjs).
// Prints the floor, the needs that hold it up, which entries it covers, and which it leaves out and why. The floor
// is proven for the covered entries only: leaving an entry out can never make the number too high.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../src/solver/rules/gameRules.js';
import { gameLowerBound } from '../src/solver/bound/game.js';
import { registered } from '../src/solver/rules/register.js';
import { sampledBound } from '../src/solver/bound/sampled.js';

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data';
const wiki = process.env.SW_WIKI_DATA || '/mnt/project-files/data/wiki';
const gz = name => gunzipSync(readFileSync(join(dir, name + '.gz'))).toString('utf8');
const json = name => JSON.parse(gz(name + '.json'));
const recorded = JSON.parse(readFileSync(join(here, '../src/solver/entries/total.json'), 'utf8'));

const game = loadGame(gz('game.js'), { raidTrees: json('raid-trees') });
const mobs = json('mobs');
const data = {
  items: json('items').items, encounters: mobs.encounters, mobTypes: mobs.mobTypes, quests: json('quests').quests, raids: json('raids').raids,
  nodes: json('nodes').nodes, skills: json('skills').skills, xpTable: json('xp-table').xpForLevel,
  loot: JSON.parse(readFileSync(join(wiki, 'activities.json'), 'utf8')).activities,
};
const t0 = Date.now();
const r = gameLowerBound(game, data, { total: recorded.collectionsTotal });
const n = v => v.toLocaleString('en-US', { maximumFractionDigits: 1 });

console.log('Floor: ' + n(r.hours) + ' hours of play (' + n(r.hours / 24) + ' days) for the ' + r.entries.covered.length + ' of ' +
  (r.entries.covered.length + r.entries.omitted.length) + ' entries the model covers. Solved in ' + (Date.now() - t0) + ' ms, ' + r.rows + ' rows, ' + r.columns + ' columns.');

const arg = name => { const i = process.argv.indexOf('--' + name); return i < 0 ? undefined : Number(process.argv[i + 1]); };
if (arg('samples')) {
  const t1 = Date.now();
  const sb = sampledBound(r.input, { samples: arg('samples'), seed: arg('seed') || 1 });
  console.log('Sampled floor: ' + n(sb.mean) + ' hours, the mean of ' + sb.samples + ' draws of every drop\'s luck (standard error ' + n(sb.se) +
    ', draws from ' + n(sb.min) + ' to ' + n(sb.max) + '). ' + Math.round((Date.now() - t1) / 1000) + ' s.' +
    (sb.priced ? ' ' + sb.priced + ' draws were counted at what row prices at hand prove (the solver gave up on them or proved less); that only lowers the mean.' : ''));
}

console.log('\nWhat holds the floor up (hours):');
for (const h of r.holds.slice(0, 25)) {
  console.log('  ' + n(h.hours).padStart(9) + '  ' + (h.resource ? n(h.amount) + ' of ' + h.resource + ' (' + h.need + (h.ids.length > 1 ? ' and ' + (h.ids.length - 1) + ' more' : '') + ')' : h.need));
}
if (r.holds.length > 25) console.log('  … and ' + (r.holds.length - 25) + ' smaller ones');

console.log('\nWhere the hours go:');
const spend = new Map();
const colHours = new Map(r.model.columns.map(c => [c.id, c.hours]));
const group = id => id.startsWith('kill:') ? 'slay tasks' : id.startsWith('luckykill:') ? 'slay tasks, Lucky' : id.startsWith('lucky:') ? id.slice(6).split('/')[0] + ', Lucky' : id.replace(/^do:/, '').split('/')[0];
for (const [id, amount] of r.x) { const k = group(id); spend.set(k, (spend.get(k) || 0) + amount * colHours.get(id)); }
for (const [k, h] of [...spend].sort((a, b) => b[1] - a[1])) if (h > 0.05) console.log('  ' + n(h).padStart(9) + '  ' + k);

const section = id => id.split('/')[0];
const tally = (list, key) => { const m = new Map(); for (const x of list) m.set(key(x), (m.get(key(x)) || 0) + 1); return [...m].sort((a, b) => b[1] - a[1]); };
console.log('\nCovered entries by section:');
console.log('  ' + tally(r.entries.covered, section).map(([k, c]) => k + ' ' + c).join(', '));

// the rules behind the covered entries that the game does not publish. Where the register says how the bound reads
// a rule, the floor holds whichever way the rule turns out; a rule taken as written is one the floor depends on.
const unpublished = r.rules.map(registered).filter(rule => rule.status !== 'published');
console.log('\nRules the game does not publish that the floor depends on:');
for (const rule of unpublished.filter(x => !x.bound)) console.log('  ' + rule.status.padEnd(9) + ' ' + rule.id.padEnd(24) + rule.rule + (rule.resolve ? ' To settle: ' + rule.resolve : ''));
console.log('\nRules the game does not publish that the floor holds either way on, and how it reads them:');
for (const rule of unpublished.filter(x => x.bound)) console.log('  ' + rule.status.padEnd(9) + ' ' + rule.id.padEnd(24) + rule.bound);

console.log('\nLeft out, by what is still open:');
const kind = res => res.replace(/[:/].*$/, '') + (res.startsWith('xp:') ? ':' + res.slice(3) : '');
for (const [k, c] of tally(r.entries.omitted.flatMap(o => [...new Set(o.open.map(kind))]), x => x)) {
  const why = [...r.open].find(([res]) => kind(res) === k);
  console.log('  ' + String(c).padStart(5) + '  ' + k.padEnd(14) + (why && why[1].length ? why[1][0] : ''));
}
