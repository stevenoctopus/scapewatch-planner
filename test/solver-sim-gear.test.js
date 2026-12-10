// Wearing gear in the simulator (src/solver/sim/gear.js): what may go on a loadout and what a change displaces.
import test from 'node:test';
import assert from 'node:assert/strict';
import { wear, takeOff, suits } from '../src/solver/sim/gear.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const G = {
  EQUIPMENT_SLOTS: ['head', 'ammo', 'mainhand', 'offhand'],
  LOADOUT_DEFS: { melee_1: { family: 'melee' }, melee_2: { family: 'melee' }, range_1: { family: 'range' } },
  canEquipOnLoadout: (item, loadout) => item.slot !== 'mainhand' || !item.attackStyle || (item.attackStyle === 'range') === (loadout === 'range_1'),
};
const items = {
  dagger: { slot: 'mainhand', attackStyle: 'stab' }, axe: { slot: 'mainhand', attackStyle: 'slash', twoHanded: true }, bow: { slot: 'mainhand', attackStyle: 'range', twoHanded: true },
  shield: { slot: 'offhand' }, helmet: { slot: 'head' }, arrow: { slot: 'ammo', stackable: true, ammoType: 'arrow' }, ore: {},
};
const account = (have = {}) => ({ d: { itemsData: items, equipmentLoadouts: {} }, held: id => have[id] || 0 });

test('an item held goes on its slot of the loadout and says what it replaced', () => {
  const { d, held } = account({ dagger: 1, helmet: 1, shield: 1 });
  assert.deepEqual(wear(d, G, held, 'melee_1', 'dagger'), { slot: 'mainhand', was: null, off: [] });
  wear(d, G, held, 'melee_1', 'helmet');
  wear(d, G, held, 'melee_1', 'shield');
  assert.deepEqual(d.equipmentLoadouts, { melee_1: { mainhand: 'dagger', head: 'helmet', offhand: 'shield' } });
  assert.equal(takeOff(d, G, 'melee_1', 'head'), 'helmet');
  assert.equal(takeOff(d, G, 'melee_1', 'head'), null);
  assert.deepEqual(d.equipmentLoadouts.melee_1, { mainhand: 'dagger', offhand: 'shield' });
});

test('a piece of gear suits a loadout when it adds more to the accuracy and strength of the style its weapon fights in than what its slot wears now', () => {
  const style = { EQUIPMENT_SLOTS: ['mainhand', 'neck', 'ring1', 'ammo', 'special'], LOADOUT_DEFS: G.LOADOUT_DEFS, canEquipOnLoadout: () => true,
    COMBAT_STYLE_MAP: { stab: { accBonus: 'stabAttack', strBonus: 'meleeStrength' }, range: { accBonus: 'rangeAttack', strBonus: 'rangeStrength' } } };
  const things = { dagger: { slot: 'mainhand', attackStyle: 'stab' }, sword: { slot: 'mainhand', attackStyle: 'stab', stabAttack: 50 },
    stab1: { slot: 'neck', stabAttack: 10, meleeStrength: 5 }, stab2: { slot: 'neck', stabAttack: 20, meleeStrength: 10 }, bow1: { slot: 'neck', rangeAttack: 40, rangeStrength: 40 },
    guard: { slot: 'ring1', stabDefense: 30 }, stone: { slot: 'ammo', stabAttack: 9 }, trick: { slot: 'special', stabAttack: 9 }, ore: {} };
  const d = { itemsData: things, equipmentLoadouts: { melee_1: { mainhand: 'dagger' }, melee_2: {} } };
  // an empty slot: whatever adds to the style; a slot that wears a piece: only one that adds more
  assert.equal(suits(d, style, 'melee_1', 'stab1'), true);
  d.equipmentLoadouts.melee_1.neck = 'stab2';
  assert.deepEqual([suits(d, style, 'melee_1', 'stab1'), suits(d, style, 'melee_1', 'stab2')], [false, false]);
  d.equipmentLoadouts.melee_1.neck = 'stab1';
  assert.equal(suits(d, style, 'melee_1', 'stab2'), true);
  // not what adds nothing to the style (another style's piece, a piece of defence alone), nor a weapon, ammunition
  // or a special (those change how it fights: not a matter of more or less), nor what is no gear
  assert.deepEqual(['bow1', 'guard', 'sword', 'stone', 'trick', 'ore'].map(id => suits(d, style, 'melee_1', id)), [false, false, false, false, false, false]);
  // and nothing suits a loadout without a weapon: there is no style to add to
  assert.equal(suits(d, style, 'melee_2', 'stab2'), false);
});

test('what cannot be worn is refused: not held, not gear, the wrong weapon family, an unknown loadout', () => {
  const { d, held } = account({ bow: 1, ore: 5 });
  assert.throws(() => wear(d, G, held, 'melee_1', 'dagger'), /no dagger held/);
  assert.throws(() => wear(d, G, held, 'melee_1', 'ore'), /ore is not worn/);
  assert.throws(() => wear(d, G, held, 'melee_1', 'bow'), /bow does not go on melee_1/);
  assert.throws(() => wear(d, G, held, 'pike_1', 'bow'), /no loadout pike_1/);
  assert.throws(() => takeOff(d, G, 'melee_1', 'tail'), /no slot tail/);
  assert.deepEqual(d.equipmentLoadouts, {});
});

test('a two-handed weapon takes the offhand item off, and no offhand item goes on beside it', () => {
  const { d, held } = account({ dagger: 1, axe: 1, shield: 1 });
  wear(d, G, held, 'melee_1', 'dagger');
  wear(d, G, held, 'melee_1', 'shield');
  assert.deepEqual(wear(d, G, held, 'melee_1', 'axe'), { slot: 'mainhand', was: 'dagger', off: ['offhand'] });
  assert.deepEqual(d.equipmentLoadouts.melee_1, { mainhand: 'axe' });
  assert.throws(() => wear(d, G, held, 'melee_1', 'shield'), /axe is two-handed/);
});

test('every loadout that wears an item needs a copy of its own, except ammo, which is one stack', () => {
  const { d, held } = account({ helmet: 1, arrow: 30, dagger: 2 });
  wear(d, G, held, 'melee_1', 'helmet');
  assert.throws(() => wear(d, G, held, 'melee_2', 'helmet'), /1 helmet held and 1 worn elsewhere/);
  wear(d, G, held, 'melee_1', 'helmet'); // putting it on again where it is changes nothing
  wear(d, G, held, 'melee_1', 'dagger');
  wear(d, G, held, 'melee_2', 'dagger');
  wear(d, G, held, 'melee_1', 'arrow');
  wear(d, G, held, 'range_1', 'arrow');
  assert.equal(d.equipmentLoadouts.range_1.ammo, 'arrow');
});

test('on the real game: a copper dagger worn makes the first slime a quicker kill than bare hands', { skip: logMissing() || false }, () => {
  const g = game(), data = logData();
  const bare = gameSim(g, data, { seed: 3 }), armed = gameSim(g, data, { seed: 3 });
  for (const sim of [bare, armed]) sim.items.set('shrimp', 100);
  armed.items.set('copper_bar', 10);
  armed.craft('copper_dagger');
  assert.deepEqual(armed.equip('melee_1', 'copper_dagger'), { slot: 'mainhand', was: null, off: [] });
  for (const sim of [bare, armed]) sim.walk('feeble_acid_slime'); // the walk is the same for both: time the fights alone
  const slow = bare.slayTask({ kind: 'slay', taskId: 'feeble_acid_slime', quantity: 3 });
  const fast = armed.slayTask({ kind: 'slay', taskId: 'feeble_acid_slime', quantity: 3 });
  assert.ok(!fast.died && fast.seconds < slow.seconds / 2, fast.seconds + ' s against ' + slow.seconds + ' s');
});

test('on the real game: a leather bow shoots one leather arrow per attack and trains the ranged skills', { skip: logMissing() || false }, () => {
  const sim = gameSim(game(), logData(), { seed: 5 });
  sim.items.set('shrimp', 100); sim.items.set('leather_strips', 22);
  sim.craft('leather_bow');
  assert.equal(sim.craft('leather_arrow', { quantity: 2 }).made, 30);
  sim.equip('range_1', 'leather_bow');
  sim.equip('range_1', 'leather_arrow');
  sim.loadout = 'range_1';
  const r = sim.kill('feeble_acid_slime');
  assert.ok(r.killed && r.ammo > 0);
  assert.equal(sim.items.get('leather_arrow'), 30 - r.ammo);
  assert.ok(sim.account.skills.draw.xp > 0 && sim.account.skills.heft.xp === 0);
  assert.throws(() => sim.equip('melee_1', 'leather_bow'), /does not go on melee_1/);
});
