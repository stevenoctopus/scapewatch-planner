import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer, levelFor } from '../src/core/sim/state.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-brew.json', import.meta.url)));
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable });

test('initState copies XP and marks owned things as certain', () => {
  const st = initState(fx.player, m);
  assert.equal(st.skills.brew.xp, 5091);
  assert.equal(st.own['relics:novice_lucky_protractor'], 1);
  assert.equal(st.logCount, 73);
});
test('toPlayer writes capes from XP and owns items at ≥ 0.5', () => {
  const st = initState(fx.player, m);
  st.skills.brew.xp = 100e6; st.skills.luck.xp = 100e6;
  st.own['tools:brew_tool_t1'] = 0.5; st.own['tools:brew_tool_t2'] = 0.49;
  const p = toPlayer(st, fx.player);
  assert.deepEqual(p.capes.brew, { skillCape: true, trimmedCape: true });
  assert.deepEqual(p.capes.luck, { skillCape: true, trimmedCape: false }); // luck trims at 400M
  assert.equal(p.unlocks.tools.brew_tool_t1, true);
  assert.equal(p.unlocks.tools.brew_tool_t2, undefined);
  assert.equal(p.skills.brew.level, 99);
});
test('levelFor caps at 120', () => assert.equal(levelFor(499e6, xpTable), 120));

test('pets, shinies, collections and gold round-trip; inputs are not mutated', () => {
  const p0 = { ...fx.player, gold: 50, pets: { brew: { normal: 1, shiny: 0 } }, collections: { chest: { a: true } }, collectionsCount: 5, collectionsTotal: 10 };
  const before = JSON.stringify(p0);
  const st = initState(p0, m);
  assert.equal(st.own['pet:brew'], 1);
  assert.equal(st.own['shiny:brew'], undefined);
  assert.equal(st.own['log:chest:a'], 1);
  assert.equal(st.gold, 50);
  st.own['shiny:brew'] = 0.6; st.own['pet:luck'] = 1; st.own['log:chest:b'] = 1; st.gold = 99;
  const snap = JSON.stringify(st, (k, v) => (v instanceof Set ? [...v] : v));
  const p = toPlayer(st, p0);
  assert.equal(JSON.stringify(p0), before);
  assert.equal(JSON.stringify(st, (k, v) => (v instanceof Set ? [...v] : v)), snap);
  assert.deepEqual(p.pets.brew, { normal: 1, shiny: 1 });
  assert.equal(p.pets.luck.normal, 1);
  assert.deepEqual(p.collections.chest, { a: true, b: true });
  assert.equal(p.gold, 99);
});

// A monster's enchanted tool is owned under its log key ('log:<monster>:<item>', drops.js); the game gives the log
// entry and the unlock together, so the player view carries both.
test('an owned log key whose item is an unlock turns the unlock on', () => {
  const items = { enchanted_lantern_t1: { type: 'unlock', tier: 0, unlockType: 'tool', unlockSkill: 'all_skills' }, spirit_conduit_1: { type: 'unlock', unlockType: 'conduit' }, slime_ball: { type: 'material' } };
  const mI = createModel({ nodes: [], paths: [], encounters: [], items, xpTable });
  const st = initState(fx.player, mI);
  st.own['log:feeble_rage_slime:enchanted_lantern_t1'] = 1; st.own['log:dire_lich:spirit_conduit_1'] = 0.5;
  st.own['log:feeble_rage_slime:slime_ball'] = 1; st.own['log:savage_lich:spirit_conduit_2'] = 0.4;
  const p = toPlayer(st, fx.player);
  assert.equal(p.unlocks.tools.enchanted_lantern_t1, true);
  assert.equal(p.unlocks.conduits.spirit_conduit_1, true);
  assert.equal(p.collections.feeble_rage_slime.enchanted_lantern_t1, true);
  assert.equal(p.collections.feeble_rage_slime.slime_ball, true);
  assert.equal((p.unlocks.tools || {}).slime_ball, undefined);
  assert.equal((p.unlocks.conduits || {}).spirit_conduit_2, undefined);
  assert.equal(fx.player.unlocks.tools && fx.player.unlocks.tools.enchanted_lantern_t1, undefined); // the export is not touched
});
