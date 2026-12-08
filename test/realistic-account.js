// The realistic-size synthetic account the simulator benchmarks use (Task 4/5 bench): 30 skills, 15 skilling skills
// with 11 tiers each, the combat fixture, one dungeon, measured Fortify and Plunder gold. Not a test file itself.
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';

const R = f => JSON.parse(readFileSync(new URL('./' + f, import.meta.url)));
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
export const SK = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew', 'plunder', 'barter', 'bard', 'discover', 'vigor'];
const PROC = ['cook', 'smith', 'craft', 'imbue', 'brew', 'barter'];
const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });

/**
 * A small synthetic map for activity data `ad` (walking tests): four banks on a line 3,000 map units apart, with
 * straight bank-to-bank paths; every activity at two nodes, near two different banks (bank distances 100 to 900).
 * → { nodes, paths } in the game's shapes (nodes.json, paths.json bankPaths).
 */
export function syntheticMap(ad) {
  const banks = [0, 1, 2, 3].map(i => ({ id: 'bank' + i, name: 'Bank ' + i, type: 'bank', position: { x: 3000 * i, y: 0 }, activities: [] }));
  const bankPaths = {};
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const pts = [];
    for (let k = i; k <= j; k++) pts.push({ x: 3000 * k, y: 0 });
    bankPaths['bank' + i + ':bank' + j] = pts;
  }
  const nodes = [...banks];
  let n = 0;
  for (const s of Object.keys(ad).sort()) for (const a of ad[s].activities) for (let r = 0; r < 2; r++) {
    const b = (n + r * 2) % 4, d = 100 + 100 * ((n * 7 + r * 3) % 9);
    const pos = { x: 3000 * b, y: d };
    nodes.push({ id: a.id + '_n' + r, name: a.id + ' ' + r, type: 'activity', position: pos, activities: [a.id], nearestBankId: 'bank' + b, nearestBankDistance: d, nearestBankPath: [pos, { x: 3000 * b, y: 0 }] });
    n++;
  }
  return { nodes, paths: { bankPaths } };
}

/**
 * { m, p, ctx, xpTable }. extraItems are merged into the combat fixture's items (unlockable tools, medallions…); map:
 * true gives the model syntheticMap's nodes and paths (tasks then walk: sim/walking.js).
 */
export function realisticAccount({ extraItems = {}, map = false } = {}) {
  const cfx = R('fixture-combat.json'), xpTable = R('xp-table.json');
  const ad = Object.fromEntries(SK.map(s => [s, acts(s, PROC.includes(s) ? 'processing' : 'gathering')]));
  const A = 'feeble_acid_slime';
  const raids = { raids: [{ id: 'feeble', name: 'Feeble Dungeon', slayLevelRequired: 10, waves: [[A, A, A, A, A]], corruptedWave: [A, A, A, A, A], bossWave: [A, A, A, A, A], dropTable: { rare: [{ itemId: 'x', oneInChance: 100 }], common: [], milestone: [] } }] };
  const mp = map ? syntheticMap(ad) : { nodes: [], paths: [] };
  const m = createModel({ nodes: mp.nodes, paths: mp.paths, encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: { ...cfx.items, ...extraItems }, xpTable, raids, activitiesData: ad });
  const ALL = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend', ...SK, 'slay', 'luck', 'alms', 'delve', 'fortify'];
  const skills = {};
  for (const s of ALL) { const l = (cfx.player.skills[s] && cfx.player.skills[s].level) || 10; skills[s] = { level: l, xp: xpTable.xpForLevel[l] }; }
  skills.slay = { level: 10, xp: xpTable.xpForLevel[10] };
  const p = { ...cfx.player, skills };
  const ctx = { ad, levers: { luck: 3 }, measured: { goldPerAction: { 'plunder:10': 50 }, fortify: { xpPerHour: 200000 } } };
  // dungeon runs are sampled (rates.js dungeonTracks): a few runs a pass here, so a simulation over many states stays
  // fast (the figures are not what these fixtures test)
  m.dungeonRuns = { pilot: 2, keep: 1, short: 2, final: 4, seed: 1 };
  return { m, p, ctx, xpTable };
}
