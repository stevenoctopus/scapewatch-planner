// Potions of Discovery (rules.js DISCOVERY_POTION_LOOKUP; client tooltip "+1 to task-completion rewards": "+1 reroll
// credit, skill credit and bloodcoin per task", "+1 Task Automater and Telescope roll per task", "⌊charges × Potion
// Efficiency⌋ tasks duration"). rates.js discoveryChoices / discoveryTrack make a task track's variant that drinks a
// charge per task; taskQueue.creditPerTask gives its tasks the extra reroll credit; drops.js its extra task rolls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState } from '../src/core/sim/state.js';
import { trackRates, potionPool, itemPool, discoveryChoices, discoveryTrack, discoveryId, materialStock } from '../src/core/sim/rates.js';
import { dropRates } from '../src/core/sim/drops.js';
import { creditPerTask, queueAux, QUEUE, rowPolicies } from '../src/core/sim/taskQueue.js';
import { potionDuration } from '../src/core/sim/potions.js';
import { RELIC_KINDS, RELIC_VARIANTS } from '../src/core/sim/taskDrops.js';
import { R } from '../src/core/rules.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { fish: acts('fish', 'gathering') };
// the game's discovery finishing rows (FINISHING_RECIPES, game.js)
const book = { finishing: [
  { unfPotionId: 'barding_notes', rawId: 'jar_of_dirt', procId: null, resultId: 'potion_of_discovery_t2', tier: 2, xp: 8, bardXP: 4, discoverXP: 4 },
  { unfPotionId: 'barding_notes', rawId: 'jar_of_dirt', procId: null, resultId: 'potion_of_discovery_t5', tier: 5, xp: 24, bardXP: 12, discoverXP: 12 },
  { unfPotionId: 'barding_notes', rawId: 'jar_of_dirt', procId: null, resultId: 'potion_of_discovery_t8', tier: 8, xp: 66, bardXP: 33, discoverXP: 33 },
] };
const relicItems = () => {
  const items = {};
  for (const k of Object.keys(RELIC_KINDS)) for (const v of RELIC_VARIANTS) items[v.id + '_' + k] = { unlockType: 'relic', relicKind: k };
  return items;
};
const potionItems = { potion_of_discovery_t2: { type: 'potion' }, potion_of_discovery_t5: { type: 'potion' }, potion_of_discovery_t8: { type: 'potion' }, barding_notes: {}, jar_of_dirt: {} };
const model = () => createModel({ nodes: [], paths: [], encounters: [], items: { ...relicItems(), ...potionItems }, xpTable, activitiesData: ad });
const player = (alms, brew, bank = []) => ({ pets: {}, capes: {}, unlocks: {}, bank, activePotions: {},
  skills: { fish: { xp: X(99) }, alms: { xp: X(alms) }, brew: { xp: X(brew) } } });

test('charges are ⌊charges × Potion Efficiency⌋ tasks (tooltip), 1/2/3 at Alms 1 and 1/2/3 × 2.2 floored at Alms 115', () => {
  assert.deepEqual(['potion_of_discovery_t2', 'potion_of_discovery_t5', 'potion_of_discovery_t8'].map(id => potionDuration(id, 1)), [1, 2, 3]);
  assert.deepEqual(['potion_of_discovery_t2', 'potion_of_discovery_t5', 'potion_of_discovery_t8'].map(id => potionDuration(id, 115)), [2, 4, 6]);
  assert.deepEqual(['potion_of_discovery_t2', 'potion_of_discovery_t5', 'potion_of_discovery_t8'].map(id => potionDuration(id, 28)), [1, 2, 3]); // ×1.2
});

test('choices: the highest tier held, and the highest tier Brew can finish whose inputs are banked', () => {
  const m = model();
  const p = player(1, 60, [{ itemId: 'potion_of_discovery_t2', qty: 3 }, { itemId: 'barding_notes', qty: 5 }, { itemId: 'jar_of_dirt', qty: 5 }]);
  const st = initState(p, m), ctx = { ad, recipeBook: book };
  st.stock = materialStock(p, ctx, m.items);
  assert.equal(st.stock[itemPool('barding_notes')], 5);
  assert.equal(st.stock[itemPool('jar_of_dirt')], 5);
  const o = discoveryChoices(st, ctx, 60);
  assert.deepEqual(o.map(x => [x.potion, x.brewed]), [['potion_of_discovery_t2', false], ['potion_of_discovery_t5', true]]);
  assert.deepEqual(o[1].per, { [itemPool('barding_notes')]: 1, [itemPool('jar_of_dirt')]: 1 });
  assert.deepEqual(o[1].xp, { brew: 24, bard: 12, discover: 12 });
  // Brew 80 finishes T8; no jars: none brewed
  assert.equal(discoveryChoices(st, ctx, 80)[1].potion, 'potion_of_discovery_t8');
  assert.deepEqual(discoveryChoices({ stock: { [itemPool('barding_notes')]: 5 } }, ctx, 99), []);
});

test('a variant drinks tasks ÷ charges potions per hour, earns +1 reroll credit per task and rolls automaters twice', () => {
  const m = model(), alms = 115;
  const p = player(alms, 1, [{ itemId: 'potion_of_discovery_t5', qty: 10 }]);
  const st = initState(p, m), ctx = { ad, recipeBook: book };
  st.stock = materialStock(p, ctx, m.items);
  const tr = trackRates(st, p, m, ctx), base = tr['skill:fish:t10'];
  const [o] = discoveryChoices(st, ctx, 1);
  assert.equal(o.potion, 'potion_of_discovery_t5');
  const v = discoveryTrack(base, o, alms), tasks = base.src.tasksPerHour;
  assert.ok(tasks > 0);
  near(v.src.uses[potionPool('potion_of_discovery_t5')], tasks / 4); // 2 charges × 2.2 = 4 tasks
  assert.deepEqual(v.xp, base.xp);
  assert.deepEqual(v.src.discovery, { potion: 'potion_of_discovery_t5', brewed: false, bonus: 1, perHour: v.src.discovery.perHour });
  assert.ok(v.src.discovery.perHour > 0);
  assert.equal(discoveryTrack(v, o, alms), null); // one potion per variant
  assert.equal(discoveryId('skill:fish:t10', o), 'skill:fish:t10:disc:potion_of_discovery_t5');
  // reroll credits per task: 1 on a plain skilling task, 2 with the potion; combat 0 → 1
  const spec = { combat: new Set(['c', 'cd']), discovery: { d: 1, cd: 1 } };
  assert.equal(creditPerTask(spec, 's'), QUEUE.CREDIT_PER_SKILL_TASK);
  assert.equal(creditPerTask(spec, 'd'), QUEUE.CREDIT_PER_SKILL_TASK + 1);
  assert.equal(creditPerTask(spec, 'c'), QUEUE.CREDIT_PER_COMBAT_TASK);
  assert.equal(creditPerTask(spec, 'cd'), QUEUE.CREDIT_PER_COMBAT_TASK + 1);
  // the queue LP's credit pool: the variant earns twice per hour what the base does
  const aux = queueAux({ b: base, d: v }, { typeOf: { b: 'act:fish:fish10', d: 'act:fish:fish10' }, rowsPerHour: { b: tasks, d: tasks }, combat: new Set(), discovery: { d: 1 }, policies: rowPolicies({ maxS: 0, maxC: 0, slayLane: false }), p: { 'act:fish:fish10': 1 }, q: {} }, []);
  near(aux.pools['q:credits'].b, tasks);
  near(aux.pools['q:credits'].d, 2 * tasks);
  // task automater rolls: twice per task
  const d0 = dropRates(st, p, m, { b: 1 }, { b: base }), d1 = dropRates(st, p, m, { d: 1 }, { d: v });
  const rate = (d, k) => { const x = d.find(e => e.key === k); return x ? x.perHour : 0; };
  near(rate(d0, 'relics:novice_altimeter'), tasks / 100);
  near(rate(d1, 'relics:novice_altimeter'), 2 * tasks / 100);
});

test('rules: DISCOVERY_TASK_BONUS 1, charges 1/2/3, chest rolls 0/1/2', () => {
  assert.equal(R.DISCOVERY_TASK_BONUS, 1);
  assert.deepEqual(Object.values(R.DISCOVERY_POTION_LOOKUP).map(x => [x.tier, x.charges, x.chestBonusRolls]), [[2, 1, 0], [5, 2, 1], [8, 3, 2]]);
});

test('Barter reroll credits: +1 per Barter task on a Potion of Discovery, on top of the 2 per Barter task', async () => {
  const { creditsPerHour } = await import('../src/core/sim/barter.js');
  assert.equal(creditsPerHour({ barterTasks: 3 }, false), 6);
  assert.equal(creditsPerHour({ barterTasks: 3, discoveryBarterTasks: 2 }, false), 8);
});

test('a chest opened under a Potion of Discovery rolls chestBonusRolls more (T5 +1, T8 +2; no charge: Steven)', async () => {
  const { chestRolls, chestYield, chestUnlockOneIn } = await import('../src/core/sim/scrolls.js');
  assert.equal(chestRolls(8), 5); assert.equal(chestRolls(8, 2), 7); assert.equal(chestRolls(3, 1), 3);
  const L = { chests: [], unlocks: { 4: [{ keys: ['u4'] }] }, families: { extender: [], reducer: [] }, d: { 1: [], 2: [] } };
  const y0 = chestYield(L, 4, () => false), y2 = chestYield(L, 4, () => false, 2);
  assert.equal(y0.singles[0].perUnit, 3 / chestUnlockOneIn(4));
  assert.equal(y2.singles[0].perUnit, 5 / chestUnlockOneIn(4));
});
