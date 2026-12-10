// What it takes to beat a mob (src/solver/policy/strength.js): the least fight damage whose XP lifts the account
// to levels at which it lives through the mob's fights, as level steps of an order. Skips where the game's files
// are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { strengthFor, clearFor, bandFor } from '../src/solver/policy/strength.js';
import { orderPlan } from '../src/solver/policy/order.js';
import { fightsOf, raidsOf, chaosOf, BEATEN } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;

test('real game: what it takes to beat the mushroom with a Copper Dagger: fight damage enough for the levels, and the Slay level the mob asks, as steps of an order', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const before = JSON.stringify(skills), worn = JSON.stringify(sim.d.equipmentLoadouts);
  // a slime it beats as it is asks nothing
  assert.deepEqual(strengthFor(g, data, sim, 'feeble_rage_slime'), { damage: 0, split: null, levels: {}, steps: [] });
  const need = strengthFor(g, data, sim, 'feeble_mushroom');
  // thousands of points of damage (a slime has 20 to 28 HP), paid to the two skills of the style, Life and the guard skills
  assert.ok(need.damage > 2000 && need.damage < 200000, need.damage + ' damage');
  assert.ok(need.split >= 0 && need.split <= 1);
  assert.ok(Object.keys(need.levels).every(s => ['strike', 'heft', 'life', 'dodge', 'defend'].includes(s)), JSON.stringify(need.levels));
  assert.ok(need.levels.life > skills.life.level && (need.levels.heft > 1 || need.levels.strike > 1), JSON.stringify(need.levels));
  // the steps: those levels, and Slay 9, which the mushroom asks
  assert.deepEqual(need.steps.find(s => s.skill === 'slay'), { skill: 'slay', level: 9 });
  assert.deepEqual(need.steps.filter(s => s.skill !== 'slay').map(s => [s.skill, s.level]).sort(), Object.entries(need.levels).sort());
  // the account is as it was
  assert.deepEqual([JSON.stringify(skills), JSON.stringify(sim.d.equipmentLoadouts)], [before, worn]);
  // at those levels it does beat the mushroom, and with one level less of each it does not
  const at = levels => { const was = JSON.parse(JSON.stringify(skills)); try { for (const [s, l] of Object.entries(levels)) { skills[s].level = l; skills[s].xp = data.xpTable[l]; } return fightsOf(g, data, sim).feeble_mushroom.killed; } finally { for (const s of Object.keys(was)) Object.assign(skills[s], was[s]); } };
  assert.ok(at({ ...need.levels, slay: 9 }) >= BEATEN);
  assert.ok(at({ ...Object.fromEntries(Object.entries(need.levels).map(([s, l]) => [s, Math.max(1, l - 3)])), slay: 9 }) < BEATEN);
  // a mob no damage it could train makes it beat: nothing
  assert.equal(strengthFor(g, data, sim, 'feeble_mushroom', { most: 500 }), null);
  // as steps of an order: the trowel cannot come first, and can behind those steps
  const trowel = 'feeble/feeble_mushroom/enchanted_trowel_t1';
  assert.throws(() => orderPlan(g, data, sim, [[trowel]]), /cannot be had/);
  const r = orderPlan(g, data, sim, [need.steps, [trowel]]);
  assert.equal(r.phases.length, 3);
  const kills = (r.x.get('kill:feeble_mushroom@p1') || 0) + (r.x.get('luckykill:feeble_mushroom@p1') || 0);
  assert.ok(kills > 80 && kills <= 100 + 1e-6, kills + ' mushroom kills for a 1 in 100 drop');
  assert.ok(r.phases[0].hours > 1, r.phases[0].hours + ' h of training');
});

test('real game: what it takes to clear a dungeon (clearFor): the least fight damage whose levels give one clear in the plan\'s dry runs, and the Slay and Delve levels the dungeon asks', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[20] - skills[k].xp);
  for (const id of ['iron_dagger']) { sim.items.set(id, 1); sim.equip(sim.loadout, id); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // as it is, the account enters the Feeble Dungeon and clears none of the plan's twenty dry runs
  assert.equal(raidsOf(g, data, sim).feeble.cleared, 0);
  const before = JSON.stringify(skills), worn = JSON.stringify(sim.d.equipmentLoadouts);
  const need = clearFor(g, data, sim, 'feeble');
  assert.ok(need.damage > 1000 && need.damage < 5e6, need.damage + ' damage');
  assert.ok(need.split >= 0 && need.split <= 1);
  assert.ok(Object.keys(need.levels).length > 0 && Object.keys(need.levels).every(s => ['strike', 'heft', 'life', 'dodge', 'defend'].includes(s)), JSON.stringify(need.levels));
  // the steps: those levels alone (Slay 10 and Delve 1 are reached)
  assert.deepEqual(need.steps.map(s => [s.skill, s.level]).sort(), Object.entries(need.levels).sort());
  assert.deepEqual([JSON.stringify(skills), JSON.stringify(sim.d.equipmentLoadouts)], [before, worn]); // the account is as it was
  // at those levels a dry run does clear; a dungeon it clears then asks nothing
  for (const [s, l] of Object.entries(need.levels)) sim.account.addXp(s, data.xpTable[l] - skills[s].xp);
  sim.touch();
  assert.ok(raidsOf(g, data, sim).feeble.cleared > 0);
  assert.deepEqual(clearFor(g, data, sim, 'feeble'), { damage: 0, split: null, levels: {}, steps: [] });
  // the Dire Dungeon asks more strength than a little damage brings: nothing
  assert.equal(clearFor(g, data, sim, 'dire', { most: 500 }), null);
  // and Slay 30 and Delve 30, which the account lacks: steps too, after the levels of the damage
  const dire = clearFor(g, data, sim, 'dire', { most: 5e7, splits: [0.5] });
  assert.ok(dire.damage > need.damage, dire.damage + ' damage');
  assert.deepEqual(dire.steps.slice(-2), [{ skill: 'slay', level: 30 }, { skill: 'delve', level: 30 }]);
  assert.equal(skills.slay.level, 20);
  assert.throws(() => clearFor(g, data, sim, 'chaos'), /strength: no tiered dungeon chaos/);
});

test('real game: what it takes to have a Chaos Dungeon band as the account\'s own (bandFor): the damage after which nearly all dry runs clear the wave before the band opens, and Slay 20 and Delve 20', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  // a new account: the first band opens with the dungeon, which asks Slay 20 and Delve 20
  assert.deepEqual(bandFor(g, data, sim, 't1'), { damage: 0, split: null, levels: {}, steps: [{ skill: 'slay', level: 20 }, { skill: 'delve', level: 20 }] });
  assert.throws(() => bandFor(g, data, sim, 't9'), /strength: no Chaos Dungeon band t9/);
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[50] - skills[k].xp);
  for (const id of ['titanium_dagger', 'titanium_shield', 'titanium_helmet', 'titanium_platebody', 'titanium_platelegs', 'titanium_gloves', 'titanium_belt']) { sim.items.set(id, 1); sim.equip(sim.loadout, id); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // all 50 in a Titanium set: band t2 (wave 21) is its own as it is, band t3 (wave 41) asks more
  assert.deepEqual(bandFor(g, data, sim, 't2'), { damage: 0, split: null, levels: {}, steps: [] });
  const before = JSON.stringify(skills), need = bandFor(g, data, sim, 't3', { most: 5e7 });
  assert.ok(need.damage > 1000 && Object.keys(need.levels).length > 0, JSON.stringify(need));
  assert.deepEqual(need.steps.map(s => [s.skill, s.level]).sort(), Object.entries(need.levels).sort());
  assert.equal(JSON.stringify(skills), before); // the account is as it was
  // at those levels the plan's own dry runs (plan.js chaosOf) nearly all clear wave 40
  for (const [s, l] of Object.entries(need.levels)) sim.account.addXp(s, data.xpTable[l] - skills[s].xp);
  sim.touch();
  sim.book.owned.add(sim.chaosKey);
  const runs = chaosOf(g, data, sim).runs;
  assert.ok(runs.filter(r => r.clears.length >= 40).length >= BEATEN * runs.length, runs.map(r => r.clears.length).join());
  assert.equal(bandFor(g, data, sim, 't3').damage, 0);
});
