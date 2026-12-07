// Every potion kind from the game's rules: Potion Efficiency, durations, combat boosts, spirit restores, discovery
// bonuses and recipes (src/core/sim/potions.js, rules.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { R } from '../src/core/rules.js';
import { grabObject } from '../src/core/gameScript.js';
import { potionEfficiency, potionDuration, potionKind, baseDuration, spiritRestore, potionRecipes, combatPotionsOf } from '../src/core/sim/potions.js';
import { potionWalk } from '../src/core/sim/movePotions.js';
import { potionPool } from '../src/core/sim/rates.js';

const gameJs = () => {
  const f = (process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data') + '/game.js.gz';
  return existsSync(f) ? gunzipSync(readFileSync(f)).toString('utf8') : null;
};

test('the potion constants are the game script\'s (when the game files are here)', t => {
  const js = gameJs();
  if (!js) return t.skip('no game script');
  for (const k of ['POTION_EFFICIENCY_TIERS', 'COMBAT_POTION_BOOSTS', 'COMBAT_POTION_ATTACK_BANDS', 'SPIRIT_POTION_LOOKUP', 'SPIRIT_POTION_CHARGES', 'DISCOVERY_POTION_LOOKUP']) {
    assert.deepEqual(grabObject(js, k), R[k], k);
  }
  for (const k of ['POTION_EFFICIENCY_MAX_BONUS', 'SPIRIT_POTION_AUTO_THRESHOLD', 'DISCOVERY_TASK_BONUS']) {
    const m = js.match(new RegExp(k + ':([\\d.]+)[,}]'));
    assert.equal(Number(m[1]), R[k], k);
  }
  // the formulas, as the script writes them
  assert.ok(js.includes('spiritPotionRestore(e,t,a){return Math.max(a||1,Math.floor(t*e))}'));
  assert.ok(js.includes('combatPotionAttacks(e){for(const t of this.COMBAT_POTION_ATTACK_BANDS)if(e<=t.maxTier)return t.attacks;'));
  assert.ok(js.includes('return 1+Math.min(t,y.POTION_EFFICIENCY_MAX_BONUS)'));
});

test('Potion Efficiency: +20% per Alms tier reached (20, 40, 65, 95, 105, 115), at most +120%', () => {
  assert.equal(potionEfficiency(1), 1);
  assert.equal(potionEfficiency(19), 1);
  assert.equal(potionEfficiency(20), 1.2);
  assert.equal(potionEfficiency(28), 1.2);
  assert.equal(potionEfficiency(40), 1.4);
  assert.equal(potionEfficiency(64), 1.4);
  assert.ok(Math.abs(potionEfficiency(65) - 1.6) < 1e-12);
  assert.ok(Math.abs(potionEfficiency(120) - 2.2) < 1e-12);
});

test('durations: base × efficiency, floored, for every kind (the tooltips\' figures)', () => {
  assert.equal(potionKind('swift_potion'), 'movement');
  assert.equal(potionKind('war_potion_t9'), 'combat');
  assert.equal(potionKind('serene_potion'), 'spirit');
  assert.equal(potionKind('potion_of_discovery_t5'), 'discovery');
  assert.equal(potionKind('unf_swift_potion'), null);
  assert.equal(baseDuration('skirmish_potion_t3'), 100);
  assert.equal(baseDuration('battle_potion_t4'), 50);
  assert.equal(baseDuration('fortress_potion_t10'), 25);
  assert.equal(potionDuration('swift_potion', 28), 6000);
  assert.equal(potionDuration('haste_potion', 1), 1500);
  // Steven's queue at Alms 28: four Skirmish T1 potions = 480 attacks (recorded activePotions.melee)
  assert.equal(4 * potionDuration('skirmish_potion_t1', 28), 480);
  assert.equal(potionDuration('calm_potion', 65), 16);
  assert.equal(potionDuration('potion_of_discovery_t8', 40), 4); // ⌊3 × 1.4⌋
  assert.equal(potionDuration('potion_of_discovery_t2', 120), 2);
});

test('combat potions: 2 (tier + 1) levels in the style\'s two skills, families by tier', () => {
  assert.deepEqual(R.COMBAT_POTION_BOOSTS.skirmish_potion_t0, { tier: 0, style: 'melee', acc: 2, str: 2 });
  assert.deepEqual(R.COMBAT_POTION_BOOSTS.eagle_potion_t7, { tier: 7, style: 'ranged', acc: 16, str: 16 });
  assert.deepEqual(R.COMBAT_POTION_BOOSTS.fortress_potion_t10, { tier: 10, style: 'defensive', dodge: 22, defend: 22 });
  assert.equal(Object.keys(R.COMBAT_POTION_BOOSTS).length, 44);
  assert.deepEqual(combatPotionsOf('magic').slice(3, 5), ['mystic_potion_t3', 'arcane_potion_t4']);
});

test('spirit potions: a charge restores max(flat, ⌊max Spirit × mult⌋)', () => {
  assert.equal(spiritRestore('calm_potion', 12), 5);
  assert.equal(spiritRestore('calm_potion', 99), 9);
  assert.equal(spiritRestore('serene_potion', 40), 15);
  assert.equal(spiritRestore('serene_potion', 99), 29);
  assert.equal(spiritRestore('tranquil_potion', 120), 60);
});

test('recipes: finishes from FINISHING_RECIPES, spirit potions from their Brew activity', () => {
  const book = { finishing: [
    { unfPotionId: 'unf_skirmish_potion', rawId: 'copper_ore', procId: 'copper_bar', resultId: 'skirmish_potion_t0', style: 'melee', tier: 0, xp: 16 },
    { unfPotionId: 'barding_notes', rawId: 'jar_of_dirt', procId: null, resultId: 'potion_of_discovery_t5', style: 'discovery', tier: 5, xp: 24, bardXP: 12, discoverXP: 12 },
  ] };
  const ad = { brew: { activities: [{ id: 'calm_potion', tier: 2 }] } };
  assert.deepEqual(potionRecipes('skirmish_potion_t0', book, ad), [{ kind: 'finish', uses: [{ itemId: 'unf_skirmish_potion', qty: 1 }, { itemId: 'copper_ore', qty: 1 }, { itemId: 'copper_bar', qty: 1 }], level: 1, xp: { brew: 16 } }]);
  assert.deepEqual(potionRecipes('potion_of_discovery_t5', book, ad), [{ kind: 'finish', uses: [{ itemId: 'barding_notes', qty: 1 }, { itemId: 'jar_of_dirt', qty: 1 }], level: 50, xp: { brew: 24, bard: 12, discover: 12 } }]);
  assert.deepEqual(potionRecipes('calm_potion', book, ad), [{ kind: 'activity', activityId: 'calm_potion', tier: 2, level: 20 }]);
});

test('movement potions on a walk last their efficiency-scaled charges', () => {
  // 12,000 units with 1 Swift potion: at Alms 1 it lasts 5,000 units, at Alms 20 6,000
  const w = alms => potionWalk({ px: 12000, speed: b => 10 * (1 + b), stock: { [potionPool('swift_potion')]: 1 }, prices: {}, alms });
  const a = w(1), b = w(20);
  assert.equal(a.stretches[0].px, 5000);
  assert.equal(b.stretches[0].px, 6000);
  assert.ok(Math.abs(b.hours - (6000 / 11.5 + 6000 / 10) / 3600) < 1e-12);
  assert.ok(Math.abs(b.uses[potionPool('swift_potion')] - 1) < 1e-12);
});

test('max Spirit follows the Spirit level as the sim levels it (export: maxSpirit 12 at Spirit 12)', async () => {
  const { initState, toPlayer } = await import('../src/core/sim/state.js');
  const { createModel } = await import('../src/core/model.js');
  const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
  const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: {} });
  const p = { pets: {}, capes: {}, unlocks: {}, maxSpirit: 12, skills: { spirit: { xp: xpTable.xpForLevel[12] } } };
  const st = initState(p, m);
  assert.equal(toPlayer(st, p).maxSpirit, 12);
  st.skills.spirit.xp = xpTable.xpForLevel[40]; st.skills.spirit.level = 40;
  assert.equal(toPlayer(st, p).maxSpirit, 40);
});
