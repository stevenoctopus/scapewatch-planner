// Compares the game's rules in a game script with the build the solver was last checked against.
//
//   node scripts/rules-check.mjs [path to game.js or game.js.gz]     report what changed (exit 1 when something did)
//   node scripts/rules-check.mjs [path] --write                      record this build as the checked one
//
// The path defaults to $SW_GAME_DATA/game.js.gz (default folder /mnt/project-files/data/game-data).
// src/solver/rules/fingerprints.json holds a short hash of every Constants rule (a value or a function's text), of
// each shared module and of the client state object. No game text is stored. A changed hash names a rule to re-read
// before the solver's results for the new build are trusted; then --write records the new build.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fingerprints, rulesChanged } from '../src/solver/rules/fingerprint.js';

const PRINTS = join(dirname(fileURLToPath(import.meta.url)), '../src/solver/rules/fingerprints.json');
const args = process.argv.slice(2), write = args.includes('--write');
const path = args.find(a => !a.startsWith('--')) || join(process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data', 'game.js.gz');
const raw = readFileSync(path);
const now = fingerprints((path.endsWith('.gz') ? gunzipSync(raw) : raw).toString('utf8'));
const count = Object.keys(now.rules).length + ' rules, ' + Object.keys(now.modules).length + ' modules (constants ' + now.constants + ')';

if (write) {
  writeFileSync(PRINTS, JSON.stringify(now, null, 1) + '\n');
  console.log('recorded: ' + count);
} else {
  const lines = rulesChanged(JSON.parse(readFileSync(PRINTS, 'utf8')), now);
  if (!lines.length) console.log('rules unchanged: ' + count);
  else { for (const l of lines) console.log(l); process.exitCode = 1; }
}
