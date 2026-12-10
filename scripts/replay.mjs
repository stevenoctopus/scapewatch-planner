// Recorded play held against the simulator (src/solver/sim/replay.js).
//
//   node scripts/replay.mjs [export.json]            # action lengths, walks between tasks, bank trips, XP rounding
//   node scripts/replay.mjs [export.json] --raid feeble --runs 400 [--food perch=34] [--ammo dim_missile=1197]
//        [--potion magic=mystic_potion_t0:742] [--eat 0.6,0] [--only-food]
//
// Reads the game's files from $SW_GAME_DATA and the wiki tables from $SW_WIKI_DATA (see scripts/log-check.mjs) and
// one export of the planner: the file named, else $SW_EXPORT, else the newest scapewatch-data-*.json in
// $SW_EXPORT_DIR. An export is one account's play. It proves no rule; a rule read wrongly shows up here as
// recorded play the simulator cannot have produced.
//
// --raid plays a dungeon from the export's account many times over, on the raid loadout, to hold a recorded run
// against: say with the other options what the run started with where the export was taken at another moment.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { loadGame } from '../src/solver/rules/gameRules.js';
import { accountFrom } from '../src/solver/entries/index.js';
import { gameSim, sinceOf } from '../src/solver/sim/game.js';
import { walkSpeed } from '../src/solver/sim/walk.js';
import { walkGaps, pauses, levelsOverTime, speedBracket, replayWalks, actionLengths, beforeTrips, roundingFits } from '../src/solver/sim/replay.js';

const dir = process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data';
const wiki = process.env.SW_WIKI_DATA || '/mnt/project-files/data/wiki';
const gz = name => gunzipSync(readFileSync(join(dir, name + '.gz'))).toString('utf8');
const json = name => JSON.parse(gz(name + '.json'));
const args = process.argv.slice(2), flag = name => { const i = args.indexOf('--' + name); return i < 0 ? undefined : args[i + 1] === undefined || args[i + 1].startsWith('--') ? true : args[i + 1]; };
const newest = () => {
  const from = process.env.SW_EXPORT_DIR || '/mnt/project-files/data';
  const key = f => f.replace(/\.json$/, '').replace(/^(scapewatch-data-\d{4}-\d{2}-\d{2})$/, '$1-0000');
  const files = readdirSync(from).filter(f => /^scapewatch-data-\d{4}-\d{2}-\d{2}(-\d{4})?\.json$/.test(f)).sort((a, b) => (key(a) < key(b) ? -1 : 1));
  return files.length ? join(from, files[files.length - 1]) : null;
};
const file = args[0] && !args[0].startsWith('--') ? args[0] : process.env.SW_EXPORT || newest();
if (!file || !existsSync(file)) { console.error('No export found: name one, or set SW_EXPORT.'); process.exit(1); }

const game = loadGame(gz('game.js'), { raidTrees: json('raid-trees') }), { G } = game;
const mobs = json('mobs');
const data = {
  items: json('items').items, encounters: mobs.encounters, mobTypes: mobs.mobTypes, quests: json('quests').quests, raids: json('raids').raids,
  nodes: json('nodes').nodes, skills: json('skills').skills, xpTable: json('xp-table').xpForLevel, paths: json('paths'),
  loot: JSON.parse(readFileSync(join(wiki, 'activities.json'), 'utf8')).activities, chests: JSON.parse(readFileSync(join(wiki, 'chests.json'), 'utf8')).chests,
};
const exported = JSON.parse(readFileSync(file, 'utf8')), init = exported.gameInit;
const n = (v, digits = 1) => v.toLocaleString('en-US', { maximumFractionDigits: digits });
const at = (sorted, p) => sorted[Math.floor(p * (sorted.length - 1))];
console.log('Export ' + file + ' (taken ' + exported.exportedAt + '): one account\'s play, an observation and no proof of any rule.\n');

if (flag('raid')) {
  // --- a dungeon, many times over, from the account as it stood ---
  const raidId = flag('raid'), runs = Number(flag('runs')) || 200, pair = text => { const [id, count] = String(text).split('='); return [id, Number(count)]; };
  const rows = [];
  for (let seed = 1; seed <= runs; seed++) {
    const sim = gameSim(game, data, { seed, init, since: sinceOf(exported) });
    sim.loadout = init.raidLoadout;
    const foods = [...sim.items.keys()].filter(id => data.items[id] && data.items[id].healHP > 0);
    if (flag('only-food')) for (const id of foods) sim.items.delete(id);
    for (const name of ['food', 'ammo']) if (flag(name)) { const [id, count] = pair(flag(name)); sim.items.set(id, count); }
    if (flag('potion')) { const [style, rest] = String(flag('potion')).split('='), [potionId, charges] = rest.split(':'); sim.d.activePotions[style] = [{ potionId, attacksRemaining: Number(charges) }]; }
    if (flag('eat')) { const [hpThreshold, maxWaste] = String(flag('eat')).split(',').map(Number); sim.autoEat = { hpThreshold, maxWaste }; }
    sim.vitals = { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() };
    const delve = sim.account.skills.delve.xp, r = sim.raid(raidId);
    rows.push({ waves: r.waves, seconds: r.seconds, damage: r.damage, swings: r.attacks, bites: r.bites, ammo: r.ammo, delve: sim.account.skills.delve.xp - delve, wiped: r.wiped, completed: r.completed });
  }
  console.log(runs + ' simulated runs of ' + raidId + ' on loadout ' + init.raidLoadout + ': ' + rows.filter(r => r.completed).length + ' cleared, ' + rows.filter(r => r.wiped).length + ' wiped.');
  console.log('                    least     5%    25%  median    75%    95%   most');
  for (const [label, key] of [['waves cleared', 'waves'], ['seconds', 'seconds'], ['host damage', 'damage'], ['party swings', 'swings'], ['bites', 'bites'], ['ammo used', 'ammo'], ['Delve XP', 'delve']]) {
    const sorted = rows.map(r => r[key]).sort((a, b) => a - b);
    console.log('  ' + label.padEnd(15) + [0, 0.05, 0.25, 0.5, 0.75, 0.95, 1].map(p => n(at(sorted, p)).padStart(7)).join(''));
  }
  process.exit(0);
}

// --- recorded skilling: action lengths, walks, bank trips ---
const actions = exported.recorded.actions, results = exported.recorded.results, others = results.filter(r => r.kind);
const d = accountFrom(game, data, init), speed = walkSpeed(d, G, game.modules);
const boost = game.modules.EffectiveLevel.compute({ level: d.skills.vigor.level, pets: d.pets, capes: d.capes, tools: d.unlocks.tools, itemsData: d.itemsData }, 'vigor').effective - d.skills.vigor.level;
const speedAt = speedBracket(G.movementSpeed, levelsOverTime(actions, 'vigor', { now: d.skills.vigor.level }), { boost, bonus: speed.bonus });
const nodes = new Map(data.nodes.map(node => [node.id, node]));
const distance = (a, b) => {
  if (!nodes.has(a) || !nodes.has(b)) return null;
  return a === b ? 2 * nodes.get(a).nearestBankDistance : d.getPathDistance(a, b);
};

const lengths = actionLengths(actions).filter(x => x.off < 2).map(x => x.off).sort((a, b) => a - b);
console.log('Action lengths: ' + n(lengths.length, 0) + ' recorded actions followed by another of the same kind within 2 s of the length the game\'s sums give.');
console.log('  Time to the next action less that length: median ' + n(at(lengths, 0.5), 3) + ' s, 10% ' + n(at(lengths, 0.1), 3) + ' s, 90% ' + n(at(lengths, 0.9), 3) + ' s.\n');

const walks = replayWalks(walkGaps(actions, others), { distance, speedAt, slack: 1 });
console.log('Walks between tasks: ' + walks.walks.length + ' with no fight in between. Against the route of the client\'s own path code at the speeds the account can have had then:');
console.log('  ' + Object.entries(walks.counts).map(([verdict, count]) => count + ' ' + verdict).join(', ') + '. Fitting walks took ' + n(walks.ratio.median, 3) + ' x the time at the middle speed at the median.');
const last = walks.walks.filter(w => w.verdict === 'fits').slice(-8).map(w => w.pixels / w.seconds).sort((a, b) => a - b);
if (last.length) console.log('  The last ' + last.length + ' fitting walks: ' + n(at(last, 0.5), 2) + ' px a second at the median; the simulator walks this account at ' + n(speed.base * (1 + speed.bonus), 2) + ' now.');
for (const w of walks.walks.filter(w => w.verdict !== 'fits')) {
  console.log('    ' + new Date(w.at).toISOString().slice(0, 16) + '  ' + (w.from + ' to ' + w.to).padEnd(44) + (w.pixels ? n(w.pixels, 0).padStart(7) + ' px in ' + n(w.seconds).padStart(7) + ' s (route ' + n(w.fastest) + ' to ' + n(w.slowest) + ' s): ' : ' ') + w.verdict);
}

const stops = replayWalks(pauses(actions, others, { least: 3 }), { distance, speedAt, slack: 1 });
const trips = stops.walks.filter(w => w.verdict === 'fits'), before = beforeTrips(actions, results, trips.map(w => w.index));
console.log('\nPauses in a task of more than 3 s: ' + stops.walks.length + '; ' + trips.length + ' fit the way to the nearest bank and back (rule bank.trips), ' +
  (stops.counts.faster || 0) + ' are shorter (no trip), ' + (stops.counts.slower || 0) + ' longer.');
console.log('  What went before a trip, where every action since the bag was last empty has its recorded outcome (actions / successes):');
const bySkill = new Map();
for (const b of before) if (b.unknown === 0) (bySkill.get(b.skill) || bySkill.set(b.skill, []).get(b.skill)).push(b.actions + '/' + b.successes);
for (const [skill, list] of [...bySkill].sort()) console.log('    ' + skill.padEnd(9) + list.join(' '));

// --- the XP the server paid, gain by gain, against each way of rounding (rule xp.rounding) ---
// A gain counts where the message held one result, a success on no Lucky task, the planner's own sum for it is
// kept (predXp) and the skill's total rose by exactly the XP the message named since the gain before.
const stretches = new Map(), lastTotal = new Map();
for (const r of results) {
  for (const drop of r.xpDrops || []) {
    const before = lastTotal.get(drop.skill);
    lastTotal.set(drop.skill, drop.totalXP);
    const list = stretches.get(drop.skill) || stretches.set(drop.skill, [[]]).get(drop.skill);
    const clean = drop.skill === r.skill && r.n === 1 && r.success && !r.lucky && typeof r.predXp === 'number' && before !== undefined && drop.totalXP - before === drop.xp;
    if (clean) list[list.length - 1].push({ amount: r.predXp, paid: drop.xp }); else if (list[list.length - 1].length) list.push([]);
  }
}
const fits = { gains: 0, carry: 0, down: 0, nearest: 0, up: 0 };
for (const list of stretches.values()) for (const gains of list) { const f = roundingFits(gains.filter(g => Math.abs(g.amount - Math.round(g.amount)) > 1e-6)); for (const k in fits) fits[k] += f[k]; }
if (fits.gains) {
  console.log('\nXP paid by the server on ' + n(fits.gains, 0) + ' gains whose amount by the game\'s sums is no whole number (rule xp.rounding):');
  console.log('  explained by a fraction carried over ' + n(fits.carry, 0) + ', by rounding down ' + n(fits.down, 0) + ', to the nearest ' + n(fits.nearest, 0) + ', up ' + n(fits.up, 0) + '.');
}
