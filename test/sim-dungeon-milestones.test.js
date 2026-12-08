// Dungeon glyphs and tablets (raids.json dropTable.milestone): a glyph for a clear under its time, a tablet at its KC
// (raids.js header). The run clock leaves out the 30 s lobby countdown, and waves come one mob respawn time apart:
// max(3, 10 − Σ members' respawn reduction) + 1 s per clone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { createSkillingModel } from '../src/core/skilling.js';
import { createCombatModel } from '../src/core/combat.js';
import { createRaidModel, waveGapSeconds, RAID, RESPAWN_NOTE } from '../src/core/raids.js';
import { initState } from '../src/core/sim/state.js';
import { pricedLogKeys, dropRates, dungeonMilestones, glyphEarned } from '../src/core/sim/drops.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const fx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const A = 'feeble_acid_slime';
const feeble = { id: 'feeble', name: 'Feeble Dungeon', slayLevelRequired: 10, waves: [[A, A, A, A, A]], corruptedWave: [A, A, A, A, A], bossWave: [A, A, A, A, A],
  dropTable: { rare: [{ itemId: 'x', oneInChance: 100 }], common: [], milestone: [{ itemId: 'dungeon_glyph_t1', kind: 'time', thresholdMs: 150000 }, { itemId: 'dungeon_tablet_t1', kind: 'kc', threshold: 100 }] } };
const chaos = { id: 'chaos', endless: true, waves: [], dropTable: { milestone: [{ itemId: 'chaos_tablet_feeble', kind: 'wave', targetWave: 20 }], rare: [], common: [] } };
const items = { ...fx.items, dungeon_glyph_t1: { type: 'unlock', unlockType: 'glyph' }, dungeon_tablet_t1: { type: 'unlock', unlockType: 'tablet' }, chaos_tablet_feeble: { type: 'unlock', unlockType: 'tablet' } };

test('the wave gap is the client lobby rule: max(3, 10 − 5 × your reduction) + 1 s per clone', () => {
  assert.deepEqual(RAID, { START_COUNTDOWN_SEC: 30, WAVE_RESPAWN_BASE: 10, WAVE_RESPAWN_MIN: 3, CLONE_RESPAWN_PENALTY: 1 });
  assert.equal(waveGapSeconds(0), 14);
  assert.equal(waveGapSeconds(1), 9);
  assert.equal(waveGapSeconds(2), 7); // max(3, 0) + 4
  assert.equal(waveGapSeconds(1, 0), 9); // solo: 10 − 1
});

test('a run: seconds = countdown + gaps + fights; its clear time leaves out the countdown', () => {
  const skilling = createSkillingModel({ items: fx.items, raidTrees: {}, nodesById: {} });
  const combat = createCombatModel({ items: fx.items, mobTypes: fx.mobTypes, encounters: fx.encounters, skilling });
  const R = createRaidModel({ raids: { raids: [feeble] }, combat, mobTypes: fx.mobTypes });
  const p = { ...fx.player, skills: { ...fx.player.skills, slay: { level: 10 } } };
  const r = R.run(p, feeble);
  assert.equal(r.waveGap, waveGapSeconds(combat.respawnReduction(p)));
  assert.equal(r.clearSeconds, r.seconds - 30);
  assert.ok(r.clearSeconds > 2 * r.waveGap); // three waves: two gaps and the fights
  // a reduction given by the caller (the sim's state) wins
  assert.equal(R.run({ ...p, raidRespawnReduction: 2 }, feeble).waveGap, 7);
});

test('milestones: the tiered ones are priced log entries keyed by their unlock; the Chaos ones are not', () => {
  const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, raids: { raids: [feeble, chaos] } });
  const ms = dungeonMilestones(m);
  assert.deepEqual(ms.map(e => [e.id, e.kind, e.keys]), [
    ['dungeon_glyph_t1', 'time', ['glyphs:dungeon_glyph_t1', 'log:raid_feeble:dungeon_glyph_t1']],
    ['dungeon_tablet_t1', 'kc', ['tablets:dungeon_tablet_t1', 'log:raid_feeble:dungeon_tablet_t1']],
  ]);
  const p = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 5, collectionsTotal: 2368, skills: {} };
  const keys = pricedLogKeys(m, initState(p, m));
  assert.ok(keys.includes('glyphs:dungeon_glyph_t1') && keys.includes('tablets:dungeon_tablet_t1'));
  assert.ok(!keys.some(k => k.includes('chaos_tablet')));
  // owned through the unlock or the collection entry
  const own = pricedLogKeys(m, initState({ ...p, unlocks: { glyphs: { dungeon_glyph_t1: true } }, collections: { raid_feeble: { dungeon_tablet_t1: true } } }, m));
  assert.ok(!own.includes('glyphs:dungeon_glyph_t1') && !own.includes('tablets:dungeon_tablet_t1'));
});

test('dropRates: the glyph is certain once a run clears in time; the tablet arrives on exactly the KC-th run', () => {
  const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, raids: { raids: [feeble, chaos] } });
  const p = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 5, collectionsTotal: 2368, skills: {}, raidStats: { feeble: { kc: 40 } } };
  const st = initState(p, m);
  const track = clearSeconds => ({ 'delve:feeble': { known: true, xp: {}, src: { kind: 'raid', raidId: 'feeble', runsPerHour: 20, clearSeconds, rares: [] } } });
  const notes = [];
  const fast = dropRates(st, p, m, { 'delve:feeble': 0.5 }, track(149.9), { notes });
  const g = fast.find(d => d.key === 'glyphs:dungeon_glyph_t1');
  assert.ok(g && g.instant);
  // 100 KC, 40 done: Λ = 1 after 60 runs; 10 runs an hour at half the time
  const t = fast.find(d => d.key === 'tablets:dungeon_tablet_t1');
  assert.equal(t.perHour, 0.5 * 20 / 60);
  assert.ok(notes.includes(RESPAWN_NOTE));
  // the client's label is "< 2:30": a clear of exactly 2:30 doesn't earn it
  assert.ok(!dropRates(st, p, m, { 'delve:feeble': 1 }, track(150)).some(d => d.key === 'glyphs:dungeon_glyph_t1'));
  assert.equal(glyphEarned({ thresholdMs: 150000 }, 149.999), true);
  // KC already at the threshold: owned at once
  const p2 = { ...p, raidStats: { feeble: { kc: 100 } } };
  assert.ok(dropRates(initState(p2, m), p2, m, { 'delve:feeble': 1 }, track(200)).find(d => d.key === 'tablets:dungeon_tablet_t1').instant);
});

test('dropRates: sampled runs (rates.js dungeonTracks) earn the glyph at the share of runs that finish in time, per attempt', () => {
  const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, raids: { raids: [feeble, chaos] } });
  const p = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 5, collectionsTotal: 2368, skills: {}, raidStats: { feeble: { kc: 40 } } };
  const st = initState(p, m);
  // 10 sampled runs, 4 finished, 3 of them under 2:30; 30 attempts an hour, so 12 finished runs an hour
  const src = { kind: 'raid', raidId: 'feeble', runsPerHour: 12, attemptsPerHour: 30, clearChance: 0.4, clearTimes: [120, 140, 149.9, 150], sampled: 10, rares: [{ itemId: 'x', p: 0.01 }] };
  const d = dropRates(st, p, m, { 'delve:feeble': 0.5 }, { 'delve:feeble': { known: true, xp: {}, src } });
  const g = d.find(x => x.key === 'glyphs:dungeon_glyph_t1');
  assert.ok(g && !g.instant);
  assert.ok(Math.abs(g.perHour - 0.5 * 30 * 3 / 10) < 1e-12);
  // the tablet and the rares count finished runs
  assert.equal(d.find(x => x.key === 'tablets:dungeon_tablet_t1').perHour, 0.5 * 12 / 60);
  assert.ok(Math.abs(d.find(x => x.key === 'log:raid_feeble:x').perHour - 0.5 * 12 * 0.01) < 1e-12);
  // a party that never finishes earns none of the three
  const none = dropRates(st, p, m, { 'delve:feeble': 1 }, { 'delve:feeble': { known: true, xp: {}, src: { ...src, runsPerHour: 0, clearChance: 0, clearTimes: [] } } });
  assert.ok(!none.some(x => x.key === 'glyphs:dungeon_glyph_t1' || (x.key === 'tablets:dungeon_tablet_t1' && x.perHour > 0) || (x.key === 'log:raid_feeble:x' && x.perHour > 0)));
});
