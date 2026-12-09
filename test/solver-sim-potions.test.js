// Potions in the simulator (src/solver/sim/potions.js): what a potion is, how long it lasts, the queues of the
// client copy (d.activePotions) and how they drain.
import test from 'node:test';
import assert from 'node:assert/strict';
import { potionOf, drink, spend, spiritCharge } from '../src/solver/sim/potions.js';

const G = {
  COMBAT_POTION_BOOSTS: { skirmish_t0: { tier: 0, style: 'melee', acc: 2, str: 2 }, war_t8: { tier: 8, style: 'melee', acc: 18, str: 18 }, shell_t0: { tier: 0, style: 'defensive', dodge: 2, defend: 2 } },
  combatPotionAttacks: tier => (tier <= 3 ? 100 : 25),
  SPIRIT_POTION_LOOKUP: { calm: { tier: 2, restoreMultiplier: 0.1, restoreFlat: 5 }, serene: { tier: 5, restoreMultiplier: 0.3, restoreFlat: 15 } },
  SPIRIT_POTION_CHARGES: { calm: 10, serene: 10 }, SPIRIT_POTION_AUTO_THRESHOLD: 0.1,
  spiritPotionRestore: (mult, max, flat) => Math.max(flat || 1, Math.floor(max * mult)),
  MOVEMENT_POTION_LOOKUP: { swift: { speedMultiplier: 0.15, duration: 5000 } },
  DISCOVERY_POTION_LOOKUP: { discovery_t5: { tier: 5, charges: 2, chestBonusRolls: 1 } },
};
const client = () => ({ activePotions: { melee: [], ranged: [], magic: [], defensive: [], movement: [] } });

test('a potion is known by the game\'s own tables: its queue, what it lasts and in what', () => {
  assert.deepEqual(potionOf(G, 'skirmish_t0'), { queue: 'melee', lasts: 100, field: 'attacksRemaining' });
  assert.deepEqual(potionOf(G, 'war_t8'), { queue: 'melee', lasts: 25, field: 'attacksRemaining' });
  assert.deepEqual(potionOf(G, 'shell_t0'), { queue: 'defensive', lasts: 100, field: 'attacksRemaining' });
  assert.deepEqual(potionOf(G, 'calm'), { queue: 'spirit', lasts: 10, field: 'chargesRemaining', tier: 2 });
  assert.deepEqual(potionOf(G, 'swift'), { queue: 'movement', lasts: 5000, field: 'yardsRemaining' });
  assert.deepEqual(potionOf(G, 'discovery_t5'), { queue: 'discovery', lasts: 2, field: 'chargesRemaining', tier: 5 });
  assert.equal(potionOf(G, 'shrimp'), null);
});

test('a potion drunk joins its queue behind the ones before it, lasting its base times Potion Efficiency, rounded down', () => {
  const d = client();
  drink(d, G, 'skirmish_t0', 1.2);
  drink(d, G, 'war_t8', 1.5);
  assert.deepEqual(d.activePotions.melee, [{ potionId: 'skirmish_t0', attacksRemaining: 120 }, { potionId: 'war_t8', attacksRemaining: 37 }]);
  drink(d, G, 'discovery_t5', 1);
  assert.deepEqual(d.activePotions.discovery, [{ potionId: 'discovery_t5', tier: 5, chargesRemaining: 2 }]);
  assert.throws(() => drink(d, G, 'shrimp', 1), /shrimp is no potion/);
});

test('spirit potions queue with the higher tier first', () => {
  const d = client();
  drink(d, G, 'calm', 1); drink(d, G, 'serene', 1); drink(d, G, 'calm', 1);
  assert.deepEqual(d.activePotions.spirit.map(p => p.potionId), ['serene', 'calm', 'calm']);
});

test('a queue drains from its head, and the next potion takes over when the head runs out', () => {
  const d = client();
  drink(d, G, 'war_t8', 0.08); drink(d, G, 'skirmish_t0', 1); // 2 attacks, then 100
  assert.equal(spend(d, 'melee'), false);
  assert.equal(spend(d, 'melee'), true); // ran out: the head changed
  assert.deepEqual(d.activePotions.melee, [{ potionId: 'skirmish_t0', attacksRemaining: 100 }]);
  assert.equal(spend(d, 'ranged'), false); // nothing there
});

test('a spirit charge fires below a tenth of the most spirit and restores the potion\'s share, at least its flat amount', () => {
  const d = client(), state = { spirit: 5 };
  drink(d, G, 'calm', 0.2); // 2 charges
  assert.equal(spiritCharge(d, G, state, 40), 0); // 5 is not below 4
  state.spirit = 3;
  assert.equal(spiritCharge(d, G, state, 40), 5); // max(5, floor(4))
  assert.equal(state.spirit, 8);
  state.spirit = 0;
  assert.equal(spiritCharge(d, G, state, 200), 20);
  assert.deepEqual(d.activePotions.spirit, []);
  state.spirit = 0;
  assert.equal(spiritCharge(d, G, state, 200), 0);
});
