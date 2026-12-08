// Crafting model (src/core/sim/crafting.js): recipes, gates and materials as the game client has them. The recipe book
// here is a hand-written excerpt in the client's own shape; the last test reads the real game script when it is there.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { recipeMaterialsFor, craftWays, craftGateMissing, craftOnce, craftPools } from '../src/core/sim/crafting.js';
import { recipeBookFrom } from '../src/core/gameScript.js';

const items = {
  copper_dagger: { type: 'equipment', tier: 0, slot: 'mainhand' },
  iron_platebody: { type: 'equipment', tier: 2, slot: 'body' },
  feeble_copper_dagger: { type: 'equipment', tier: 0, gemTier: 1, slot: 'mainhand' },
  leather_arrow: { type: 'equipment', tier: 0, slot: 'ammo', batchSize: 15 },
  iron_whetstone: { type: 'equipment', tier: 2, slot: 'ammo', meleeOnly: true },
  god_axe: { type: 'equipment', tier: 12, slot: 'mainhand' },
  helm: { type: 'equipment', tier: 11, slot: 'head' },
  copper_bar: { type: 'processed' }, iron_bar: { type: 'processed' }, copper_ore: { type: 'raw' }, leather_strips: { type: 'processed' },
  skirmish_potion_t0: { type: 'potion' },
};
const book = {
  equipment: {
    copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 20 },
    iron_platebody: { skill: 'smith', materials: [{ itemId: 'iron_bar', qty: 16 }], xpPerCraft: 64 },
    feeble_copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'feeble_gem', qty: 1 }], xpPerCraft: 0 },
    leather_arrow: { skill: 'craft', materials: [{ itemId: 'leather_strips', qty: 1 }], xpPerCraft: 2 },
    iron_whetstone: { skill: 'smith', materials: [{ itemId: 'iron_bar', qty: 10 }], xpPerCraft: 0 },
    god_axe: { skill: 'smith', materials: [{ itemId: 'god_bar', qty: 1 }], xpPerCraft: 0, requiresTrimmedCape: true },
    helm: { skill: 'smith', skills: ['smith', 'craft'], materials: [{ itemId: 'gem_a', qty: 1 }, { itemId: 'gem_b', qty: 1 }], xpPerCraft: 0,
      materialsBySkill: { smith: [{ itemId: 'base_helmet', qty: 1, at: 'start' }, { itemId: 'chaos_bar', qty: 1, after: 'gem_a' }, { itemId: 'bars', qty: 5 }], craft: 'base_coif' } },
  },
  finishing: [{ unfPotionId: 'unf_skirmish_potion', rawId: 'copper_ore', procId: 'copper_bar', resultId: 'skirmish_potion_t0', style: 'melee', tier: 0, xp: 16 }],
  whetstoneBp: { iron_whetstone: 2 },
  blueprintAlms: [15, 35, 55, 70, 85],
};
const player = (lv, extra = {}) => ({ skills: Object.fromEntries(Object.entries(lv).map(([s, l]) => [s, { level: l }])), ...extra });

test('recipeMaterialsFor splices the per-skill materials as the game does', () => {
  assert.deepEqual(recipeMaterialsFor(book.equipment.helm, 'smith').map(x => x.itemId), ['base_helmet', 'gem_a', 'chaos_bar', 'gem_b', 'bars']);
  assert.deepEqual(recipeMaterialsFor(book.equipment.helm, 'craft').map(x => x.itemId), ['base_coif', 'gem_a', 'gem_b']);
  assert.deepEqual(recipeMaterialsFor(book.equipment.copper_dagger, 'smith'), [{ itemId: 'copper_bar', qty: 10 }]);
});

test('craftWays: level from the item tier, batch size, XP, one at a time', () => {
  const [d] = craftWays(book, items, 'copper_dagger');
  assert.deepEqual([d.skill, d.level, d.makes, d.xp, d.oneAtATime], ['smith', 1, 1, 20, false]);
  const [b] = craftWays(book, items, 'iron_platebody');
  assert.equal(b.level, 20);
  const [a] = craftWays(book, items, 'leather_arrow');
  assert.equal(a.makes, 15);
  const [g] = craftWays(book, items, 'feeble_copper_dagger');
  assert.equal(g.oneAtATime, true);
  assert.equal(g.xp, 0);
  assert.equal(craftWays(book, items, 'helm').length, 2);
  assert.deepEqual(craftWays(book, items, 'nothing'), []);
  const [p] = craftWays(book, items, 'skirmish_potion_t0');
  assert.deepEqual([p.kind, p.skill, p.xp, p.uses.map(u => u.itemId)], ['potion', 'brew', 16, ['unf_skirmish_potion', 'copper_ore', 'copper_bar']]);
});

test('craftGateMissing: level, trimmed cape (also God tier), whetstone blueprints and Alms', () => {
  const [b] = craftWays(book, items, 'iron_platebody');
  assert.deepEqual(craftGateMissing(b, player({ smith: 19 })), ['smith 20']);
  assert.deepEqual(craftGateMissing(b, player({ smith: 20 })), []);
  const [w] = craftWays(book, items, 'iron_whetstone');
  assert.equal(w.alms, 35);
  assert.deepEqual(craftGateMissing(w, player({ smith: 20, alms: 34 }, { unlocks: { blueprints: { whetstone_blueprint_1: true } } })), ['whetstone_blueprint_2', 'alms 35']);
  assert.deepEqual(craftGateMissing(w, player({ smith: 20, alms: 35 }, { unlocks: { blueprints: { whetstone_blueprint_1: true, whetstone_blueprint_2: true } } })), []);
  const [x] = craftWays(book, items, 'god_axe');
  assert.deepEqual(craftGateMissing(x, player({ smith: 99 })), ['trimmed smith cape']);
  assert.deepEqual(craftGateMissing(x, player({ smith: 99 }, { capes: { smith: { trimmedCape: true } } })), []);
});

test('craftOnce splits materials into pools and items, and says what is unknown', () => {
  const r = craftOnce(book, items, player({ smith: 1 }), 'feeble_copper_dagger', { copper_bar: 'made:smith:t0' });
  assert.equal(r.known, true);
  assert.equal(r.seconds, 0); // a craft is instant (the owner, 8 Dec 2026)
  assert.ok(r.notes.some(n => /XP bonuses apply to crafting XP/.test(n)));
  assert.deepEqual(r.ways[0].items, { copper_dagger: 1, feeble_gem: 1 });
  const d = craftOnce(book, items, player({ smith: 1 }), 'copper_dagger', { copper_bar: 'made:smith:t0' });
  assert.deepEqual(d.ways[0].pools, { 'made:smith:t0': 10 });
  assert.equal(d.ways[0].ok, true);
  assert.equal(craftOnce(book, items, player({}), 'nothing', {}).known, false);
});

test('craftPools: recorded recipes first, then activity ids of the paired skills', () => {
  const ctx = {
    ad: { smith: { activities: [{ id: 'copper_bar', tier: 0 }, { id: 'iron_bar', tier: 2 }] }, mine: { activities: [{ id: 'copper_ore', tier: 0 }] } },
    measured: { recipes: { 'smith:copper_bar': { input: 'copper_ore', output: 'copper_bar' } } },
  };
  const { poolOf, inferred } = craftPools(ctx, items);
  assert.equal(poolOf.copper_bar, 'made:smith:t0');
  assert.equal(poolOf.copper_ore, 'raw:mine:t0');
  assert.equal(poolOf.iron_bar, 'made:smith:t2');
  assert.deepEqual([...inferred], ['iron_bar']);
});

const GAME = join(process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data', 'game.js.gz');
test('the real game script: the recipe book reads out whole', { skip: existsSync(GAME) ? false : 'game script not found' }, () => {
  const b = recipeBookFrom(gunzipSync(readFileSync(GAME)).toString('utf8'));
  assert.ok(Object.keys(b.equipment).length > 700);
  assert.ok(b.finishing.length > 50);
  assert.deepEqual(b.blueprintAlms, [15, 35, 55, 70, 85]);
  assert.equal(b.whetstoneBp.copper_whetstone, 1);
  assert.equal(b.equipment.copper_dagger.skill, 'smith');
});
