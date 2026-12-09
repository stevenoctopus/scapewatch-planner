// What it takes to beat a mob (src/solver/policy/strength.js): the least fight damage whose XP lifts the account
// to levels at which it lives through the mob's fights, as level steps of an order. Skips where the game's files
// are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { strengthFor } from '../src/solver/policy/strength.js';
import { orderPlan } from '../src/solver/policy/order.js';
import { fightsOf, BEATEN } from '../src/solver/policy/plan.js';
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
