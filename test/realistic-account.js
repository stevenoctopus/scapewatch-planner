// The realistic-size synthetic account the simulator benchmarks use (Task 4/5 bench): 30 skills, 15 skilling skills
// with 11 tiers each, the combat fixture, one dungeon, measured Fortify and Plunder gold. Not a test file itself.
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';

const R = f => JSON.parse(readFileSync(new URL('./' + f, import.meta.url)));
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
export const SK = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew', 'plunder', 'barter', 'bard', 'discover', 'vigor'];
const PROC = ['cook', 'smith', 'craft', 'imbue', 'brew', 'barter'];
const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });

/** { m, p, ctx, xpTable }. extraItems are merged into the combat fixture's items (unlockable tools, medallions…). */
export function realisticAccount({ extraItems = {} } = {}) {
  const cfx = R('fixture-combat.json'), xpTable = R('xp-table.json');
  const ad = Object.fromEntries(SK.map(s => [s, acts(s, PROC.includes(s) ? 'processing' : 'gathering')]));
  const A = 'feeble_acid_slime';
  const raids = { raids: [{ id: 'feeble', name: 'Feeble Dungeon', slayLevelRequired: 10, waves: [[A, A, A, A, A]], corruptedWave: [A, A, A, A, A], bossWave: [A, A, A, A, A], dropTable: { rare: [{ itemId: 'x', oneInChance: 100 }], common: [], milestone: [] } }] };
  const m = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: { ...cfx.items, ...extraItems }, xpTable, raids, activitiesData: ad });
  const ALL = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend', ...SK, 'slay', 'luck', 'alms', 'delve', 'fortify'];
  const skills = {};
  for (const s of ALL) { const l = (cfx.player.skills[s] && cfx.player.skills[s].level) || 10; skills[s] = { level: l, xp: xpTable.xpForLevel[l] }; }
  skills.slay = { level: 10, xp: xpTable.xpForLevel[10] };
  const p = { ...cfx.player, skills };
  const ctx = { ad, levers: { luck: 3 }, measured: { goldPerAction: { 'plunder:10': 50 }, fortify: { xpPerHour: 200000 } } };
  return { m, p, ctx, xpTable };
}
