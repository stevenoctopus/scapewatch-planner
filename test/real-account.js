// Steven's real account on the real game data: the same shape as realistic-account.js ({ m, p, ctx, xpTable }), but
// nothing in it is made up. Not a test file itself.
//
// The game's own data files (items, mobs, nodes, paths, quests, raids, raid-trees, skills, xp-table; gzipped JSON as
// the game serves them) are read from the folder in env var SW_GAME_DATA (default /mnt/project-files/data/game-data),
// and the account from the planner's "Export my data" file, env var SW_EXPORT (default
// the newest /mnt/project-files/data/scapewatch-data-<date>.json or -<date>-<hhmm>.json). Neither is in the repository (the repository is public and
// the files are the game's and Steven's): realDataMissing() says why a test that needs them should skip.
//
// Built the way the app builds them, through the app's own code, so the test account is what the planner sees live:
//  - m: core/model.js createModel on the files, as loadModel does (mobs.json's encounters and mobTypes, quests.json's
//    quests, items.json's items, nodes.json's nodes), with the export's customState.activitiesData set on the skilling
//    model, as worker/main.js does once the custom state has arrived.
//  - p: game/connection.js fed the export's game_init and custom_state as socket messages (a stand-in WebSocket), then
//    app/simApp.js accountSnapshot on conn.state.player (gold in the bank and bag as p.gold).
//  - ctx: app/simApp.js simContext on that connection, with app/knowledge.js createKnowledge reading the export's
//    knowledge from a stand-in localStorage (measured gold per action, recipes, Fortress calibration, scroll steps and
//    inputs used where the export has them).
//
// Not in the export, so not in ctx (stated, not guessed):
//  - thanksInHours: the export holds only the last thanks_status message seen, with no time of arrival, so the hours
//    to the next Thank You claim at export time are unknown. The simulator's default applies (12 h, just claimed)
//    unless opts.thanksInHours is given.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { createModel } from '../src/core/model.js';
import { createConnection } from '../src/game/connection.js';
import { createKnowledge } from '../src/app/knowledge.js';
import { simContext, accountSnapshot } from '../src/app/simApp.js';
import { recipeBookFrom } from '../src/core/gameScript.js';
import { SLOW, SLOW_REASON } from './slow.js';

export const GAME_DATA_DIR = process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data';
// (the newest scapewatch-data-<date>.json in the data folder)
const DATA_DIR = '/mnt/project-files/data';
function newestExport() {
  let files = [];
  // (a second export of one day carries its time: scapewatch-data-<date>-<hhmm>.json, after the day's first)
  const key = f => f.replace(/\.json$/, '').replace(/^(scapewatch-data-\d{4}-\d{2}-\d{2})$/, '$1-0000');
  try { files = readdirSync(DATA_DIR).filter(f => /^scapewatch-data-\d{4}-\d{2}-\d{2}(-\d{4})?\.json$/.test(f)).sort((a, b) => (key(a) < key(b) ? -1 : 1)); } catch (e) { /* no data folder */ }
  return join(DATA_DIR, files.length ? files[files.length - 1] : 'scapewatch-data-2026-12-07.json');
}
export const EXPORT_FILE = process.env.SW_EXPORT || newestExport();
export const GAME_FILES = ['items', 'mobs', 'nodes', 'paths', 'quests', 'raids', 'raid-trees', 'skills', 'xp-table'];

// why the files can't be read, or null when they can
function dataMissing() {
  const gone = GAME_FILES.map(f => join(GAME_DATA_DIR, f + '.json.gz')).filter(f => !existsSync(f));
  if (!existsSync(EXPORT_FILE)) gone.push(EXPORT_FILE);
  return gone.length ? 'real game data not found (set SW_GAME_DATA / SW_EXPORT): ' + gone.join(', ') : null;
}
/**
 * Why a real-account test is skipped (a reason for t.skip), or null when it runs: the files can't be read, or this is
 * the default run (slow.js: the exported account's tests run with `npm run test:slow` only, wherever the files are).
 */
export function realDataMissing() {
  return dataMissing() || (SLOW ? null : SLOW_REASON);
}

const readGz = name => JSON.parse(gunzipSync(readFileSync(join(GAME_DATA_DIR, name + '.json.gz'))).toString('utf8'));

/** The game's data files, parsed: { items, mobs, nodes, paths, quests, raids, 'raid-trees', skills, 'xp-table' }. */
export function loadGameFiles() {
  return Object.fromEntries(GAME_FILES.map(f => [f, readGz(f)]));
}

/**
 * The crafting recipes out of the game script (game.js.gz in the same folder; gameScript.recipeBookFrom), or null when
 * the script isn't there.
 */
export function loadRecipeBook() {
  const f = join(GAME_DATA_DIR, 'game.js.gz');
  return existsSync(f) ? recipeBookFrom(gunzipSync(readFileSync(f)).toString('utf8')) : null;
}

/** The export file, parsed. */
export function loadExport() {
  return JSON.parse(readFileSync(EXPORT_FILE, 'utf8'));
}

// A connection that has received `packets` ({ type, data }) over the game's socket, through connection.js's own hook.
function replayConnection(packets) {
  const host = 'play.scapewatch.com';
  class StandInWS {
    constructor() { this.ls = []; this.readyState = 1; }
    addEventListener(type, fn) { if (type === 'message') this.ls.push(fn); }
    send() { throw new Error('read-only test connection'); }
  }
  StandInWS.OPEN = 1;
  const win = { WebSocket: StandInWS, location: { host } };
  const conn = createConnection(win);
  const ws = new win.WebSocket('wss://' + host + '/ws');
  for (const pk of packets) for (const fn of ws.ls) fn({ data: JSON.stringify(pk) });
  return conn;
}

// app/knowledge.js on the export's knowledge (its localStorage copy), with timers that never fire.
function knowledgeFrom(conn, k) {
  const store = { 'swPlanner.knowledge.v1': JSON.stringify(k || {}) };
  const win = {
    localStorage: { getItem: key => (key in store ? store[key] : null), setItem: (key, v) => { store[key] = String(v); }, removeItem: key => { delete store[key]; } },
    setInterval: () => 0, clearInterval: () => {}, setTimeout: () => 0, clearTimeout: () => {},
  };
  return createKnowledge({ win, conn, moveBonus: () => null, isEquipment: () => null });
}

/**
 * { m, p, ctx, xpTable, conn, knowledge, files, exported }. Throws when the data is missing (check realDataMissing()
 * first). opts.thanksInHours: hours to the next Thank You claim (unknown from the export; see the header).
 */
export function realAccount(opts = {}) {
  const why = dataMissing();
  if (why) throw new Error(why);
  const files = loadGameFiles(), exported = loadExport();
  const cs = exported.customState || null;
  const ad = (cs && cs.activitiesData) || null;
  const mobs = files.mobs, quests = files.quests, items = files.items, nodes = files.nodes;
  const xpTable = files['xp-table'];
  const m = createModel({
    nodes: nodes.nodes || nodes,
    paths: files.paths,
    encounters: mobs.encounters || [],
    mobTypes: mobs.mobTypes || {},
    quests: quests.quests || [],
    items: items.items || items,
    raidTrees: files['raid-trees'],
    xpTable,
    raids: files.raids,
  });
  if (ad) m.skilling.setActivitiesData(ad);
  const packets = [{ type: 'game_init', data: exported.gameInit }];
  if (cs) packets.push({ type: 'custom_state', data: cs });
  const conn = replayConnection(packets);
  const knowledge = knowledgeFrom(conn, exported.knowledge);
  const ctx = simContext({ m, conn, knowledge, rewards: null, recipeBook: loadRecipeBook() });
  if (typeof opts.thanksInHours === 'number') ctx.thanksInHours = opts.thanksInHours;
  const p = accountSnapshot(conn.state.player);
  return { m, p, ctx, xpTable, conn, knowledge, files, exported };
}
