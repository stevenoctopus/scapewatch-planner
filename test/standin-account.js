// The audit's stand-in for the real account (Task S1; .superpowers/…/fable-audit.md §2): the collection-log catalog's
// real 74 slay monsters with their 819 rare drops and Slay requirements, each a clone of the fixture's slime (life,
// Slay XP and Spirit XP varied a little), the chest and scroll entries of the catalog as items, the realistic
// account's 15 skilling skills with 11 tiers each, one dungeon, measured Fortify and Plunder gold. Its sizes are the
// real game's; its hours mean nothing. Not a test file itself.
import { readFileSync } from 'node:fs';
import { createModel as createModelHere } from '../src/core/model.js';

const R = f => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
export const SK = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew', 'plunder', 'barter', 'bard', 'discover', 'vigor'];
const PROC = ['cook', 'smith', 'craft', 'imbue', 'brew', 'barter'];
const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });

/**
 * { m, p, ctx, xpTable, rares, encounters }. monsters: how many of the catalog's (74 = all); slay: the Slay level the
 * account starts at; loadouts: how many combat loadouts ('magic_1'…), and `mixed`: false = copies of the fixture's
 * one loadout (the audit's bench4), true = a cycle of six (1 no hat, 2 full, 3 no gauntlets, 4 full, 5 no robe top, 6
 * no hat and no gauntlets), so some are beaten by an earlier one, some by a later one, and some tie on damage and
 * differ in defence only. createModel: the model factory (the golden generator passes the parent commit's).
 */
export function standInAccount({ monsters = 74, maxRares = 99, slay = 13, loadouts = 1, mixed = false, chest = true, createModel = createModelHere } = {}) {
  const cfx = R('./fixture-combat.json'), xpTable = R('./xp-table.json');
  const cat = R('../docs/collection-log/collection-log-catalog.json');
  const items = {};
  if (chest) for (const e of cat.entries) {
    const s = e.section, id = e.item_id;
    if (/^chest_t\d+$/.test(s)) items[id] = /^coin_purse/.test(id) ? { unlockType: 'coin_purse' } : /^looters_sack/.test(id) ? { unlockType: 'looters_sack' } : /^enchanted_compass/.test(id) ? { unlockType: 'compass' } : {};
    else if (s === 'chest_d1' || s === 'chest_d2') items[id] = { unlockType: 'tool', unlockSkill: 'none', dtool: s === 'chest_d1' ? 1 : 2 };
    else if (s === 'skilling_gather' && /^(scroll_t|treasure_chest_t|barding_notes)/.test(id)) items[id] = {};
  }
  const by = new Map();
  for (const e of cat.entries) if (e.method === 'kill') { const k = e.section + '|' + e.group; if (!by.has(k)) by.set(k, []); by.get(k).push(e); }
  const base = cfx.mobTypes.feeble_acid_slime, encounters = [], mobTypes = {};
  let i = 0;
  for (const [k, es] of by) {
    if (i >= monsters) break;
    const id = 'mon' + String(i).padStart(2, '0');
    const req = Math.min(120, (es[0].skill_reqs && es[0].skill_reqs.slay) || 1);
    mobTypes[id] = { ...base, slayLevel: req, life: base.life + (i % 7), slayXPOnKill: 4 + i, spiritXPOnKill: 3 + (i % 5) };
    encounters.push({ taskId: id, name: k, nodeId: id, slayRequired: req, mobs: [{ mobType: id }], rareDrops: es.slice(0, maxRares).map(e => ({ itemId: e.item_id, oneInChance: e.one_in })), lootTable: [] });
    i++;
  }
  const ad = Object.fromEntries(SK.map(s => [s, acts(s, PROC.includes(s) ? 'processing' : 'gathering')]));
  const A = 'mon00';
  const raids = { raids: [{ id: 'feeble', name: 'Feeble Dungeon', slayLevelRequired: 10, waves: [[A, A, A, A, A]], corruptedWave: [A, A, A, A, A], bossWave: [A, A, A, A, A], dropTable: { rare: [{ itemId: 'x', oneInChance: 100 }], common: [], milestone: [] } }] };
  const m = createModel({ nodes: [], paths: [], encounters, mobTypes, items: { ...cfx.items, ...items }, xpTable, raids, activitiesData: ad });
  const ALL = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend', ...SK, 'slay', 'luck', 'alms', 'delve', 'fortify'];
  const skills = {};
  for (const s of ALL) { const l = (cfx.player.skills[s] && cfx.player.skills[s].level) || 10; skills[s] = { level: l, xp: xpTable.xpForLevel[l] }; }
  skills.slay = { level: slay, xp: xpTable.xpForLevel[slay] };
  const p = { ...cfx.player, skills };
  if (loadouts > 1 || mixed) {
    const full = cfx.player.equipmentLoadouts.magic_1, L = {};
    const less = (...slots) => { const o = { ...full }; for (const s of slots) delete o[s]; return o; };
    const cycle = [less('head'), full, less('hands'), full, less('body'), less('head', 'hands')];
    for (let n = 1; n <= loadouts; n++) L['magic_' + n] = { ...(mixed ? cycle[(n - 1) % cycle.length] : full) };
    p.equipmentLoadouts = L;
  }
  const ctx = { ad, levers: { luck: 3 }, measured: { goldPerAction: { 'plunder:10': 50 }, fortify: { xpPerHour: 200000 } } };
  const rares = encounters.reduce((a, e) => a + e.rareDrops.length, 0);
  return { m, p, ctx, xpTable, rares, encounters };
}
