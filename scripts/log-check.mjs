// Builds the collection log from the game's files and says what it rests on.
//
//   node scripts/log-check.mjs
//
// Reads the game's script and data from $SW_GAME_DATA (default /mnt/project-files/data/game-data, files gzipped as
// the game serves them) and the wiki's activity loot tables from $SW_WIKI_DATA/activities.json (default
// /mnt/project-files/data/wiki). It fails when the entry list disagrees with the game's own counter or with the
// recorded server total, or when an entry has no sound source. Otherwise it prints how the entries are earned and,
// for every rule that is not published, how many entries rest on it.
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadGame } from '../src/solver/rules/gameRules.js';
import { registered } from '../src/solver/rules/register.js';
import { collectionLog } from '../src/solver/entries/index.js';

const here = dirname(fileURLToPath(import.meta.url));
const dir = process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data';
const wiki = process.env.SW_WIKI_DATA || '/mnt/project-files/data/wiki';
const gz = name => gunzipSync(readFileSync(join(dir, name + '.gz'))).toString('utf8');
const json = name => JSON.parse(gz(name + '.json'));
const recorded = JSON.parse(readFileSync(join(here, '../src/solver/entries/total.json'), 'utf8'));

const game = loadGame(gz('game.js'), { raidTrees: json('raid-trees') });
const data = {
  items: json('items').items, encounters: json('mobs').encounters, quests: json('quests').quests, raids: json('raids').raids,
  nodes: json('nodes').nodes, skills: json('skills').skills, loot: JSON.parse(readFileSync(join(wiki, 'activities.json'), 'utf8')).activities,
};
const { entries, sections, total } = collectionLog(game, data, { total: recorded.collectionsTotal });

/** How an entry is earned, in a word. */
function kindOf(n) {
  if (n.at) return 'a level or XP total';
  if (n.ways.every(w => w.chance === null)) return 'a raid drop on an unpublished ramp';
  if (n.ways.some(w => w.count)) return 'a count of runs';
  if (n.ways.some(w => w.feat)) return 'a feat in one run';
  if (n.ways.some(w => w.from.of === 'xp')) return 'a roll per XP gained';
  if (n.ways.some(w => w.chance === 1)) return 'certain on the first go';
  return 'a fixed chance per roll';
}
const kinds = {}, resting = {};
for (const e of entries) {
  const k = kindOf(e.need);
  kinds[k] = (kinds[k] || 0) + 1;
  const rules = new Set(e.need.rules || []);
  for (const w of e.need.ways || []) { for (const r of w.rules) rules.add(r); if (w.cap) rules.add(w.cap.rule); }
  for (const r of rules) (resting[r] ||= new Set()).add(e.id);
}
console.log(total + ' entries in ' + sections.length + ' sections; the game\'s own counter agrees and every entry has a source.');
for (const [k, n] of Object.entries(kinds).sort((a, b) => b[1] - a[1])) console.log('  ' + String(n).padStart(5) + '  ' + k);
console.log('Entries resting on a rule that is not published:');
const open = Object.entries(resting).map(([id, set]) => ({ id, n: set.size, status: registered(id).status })).filter(r => r.status !== 'published');
for (const r of open.sort((a, b) => b.n - a.n)) console.log('  ' + String(r.n).padStart(5) + '  ' + r.status.padEnd(8) + ' ' + r.id);
