// The game's own rules for tests: loadGame() on the game's script and data files, read from the folder in env var
// SW_GAME_DATA (default /mnt/project-files/data/game-data), where they are kept as the game serves them (gzipped).
// The files are the game's and are not in this repository, so a test that needs them skips where they are missing:
// gameMissing() gives the reason for t.skip, or null. Not a test file itself.
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { loadGame } from '../../src/solver/rules/gameRules.js';

export const GAME_DATA_DIR = process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data';
const file = name => join(GAME_DATA_DIR, name + '.gz');

export function gameMissing() {
  const gone = ['game.js', 'items.json', 'raid-trees.json'].map(file).filter(f => !existsSync(f));
  return gone.length ? 'game files not found (set SW_GAME_DATA): ' + gone.join(', ') : null;
}

export const gameText = () => gunzipSync(readFileSync(file('game.js'))).toString('utf8');
export const gameData = name => JSON.parse(gunzipSync(readFileSync(file(name + '.json'))).toString('utf8'));

let cached = null;
/** { G, modules, newClient, items }: the game's rules (loadGame) and items.json's items. Loaded once per process. */
export function game() {
  if (!cached) cached = { ...loadGame(gameText(), { raidTrees: gameData('raid-trees') }), items: gameData('items').items };
  return cached;
}

/** A client state copy for an account with these skill levels and nothing owned; every other skill is level 1. */
export function account(levels = {}) {
  const { newClient, items } = game();
  const d = newClient();
  d.itemsData = items;
  d.skills = {};
  for (const [k, v] of Object.entries(levels)) d.skills[k] = { level: v, xp: 0 };
  d.unlocks = { tools: {}, banners: {}, ledgers: {}, beacons: {}, medallions: {}, compasses: {}, relics: {} };
  d.pets = {}; d.capes = {};
  return d;
}
