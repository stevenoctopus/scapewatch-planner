// Quests in the simulator (src/solver/sim/quests.js and play.js): begin, steps, rewards, lamps. Hand-made game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { questXpBonus, stepDone, viableSteps } from '../src/solver/sim/quests.js';
import { PLAN } from '../src/solver/sim/readings.js';
import { seq, G as FG, SKILLS, client, scripted } from './solver/fights.js';

const G = { ...FG, MAX_ACTIVE_QUESTS: 2, QUEST_XP_BONUS_TIERS: [{ almsLevel: 2, bonus: 0.25 }, { almsLevel: 4, bonus: 0.25 }], QUEST_XP_BONUS_MAX: 0.25,
  COMBAT_LAMP_SKILLS: ['strike', 'heft'], isCombatXpItem: (id, it) => !!it && it.consumableType === 'combat_lamp', combatXpFlat: (id, it) => it.xpFlat,
  unmetQuestUnlockRequirements: (q, unlocks) => (q.unlockRequirements || []).filter(id => !(unlocks.glyphs && unlocks.glyphs[id])) };
const slime = { life: 5, attackStyle: 'crush', attackSpeed: 10, slayLevel: 1 };
const encounter = { taskId: 'slime', nodeId: 'den', slayRequired: 1, mobs: [{ mobType: 'slime' }], rareDrops: [], lootTable: [{ itemId: null, weight: 1 }] };
const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20 };
const quest = (id, steps, over = {}) => ({ id, levelRequirements: {}, questRequirements: [], steps, rewards: { xp: {}, items: [], rerollCredits: 20 }, ...over });
const errand = quest('errand', [{ type: 'visit', nodeId: 'pond' }, { type: 'kill', mobId: 'slime' }, { type: 'visit', nodeId: 'bank' }], { levelRequirements: { fish: 2 },
  rewards: { xp: { fish: 101, alms: 50 }, items: [{ itemId: 'gold', quantity: 250 }, { itemId: 'small_lamp', quantity: 2 }], rerollCredits: 20, unlocks: ['traders_charm'] } });
const quests = [errand, quest('second', [{ type: 'visit', nodeId: 'pond' }], { questRequirements: ['errand'] }), quest('third', [{ type: 'visit', nodeId: 'pond' }]),
  quest('fourth', [{ type: 'visit', nodeId: 'pond' }]), quest('fifth', [{ type: 'visit', nodeId: 'pond' }]), quest('sealed', [{ type: 'visit', nodeId: 'pond' }], { unlockRequirements: ['glyph_1'] }),
  quest('grand', [{ type: 'visit', nodeId: 'pond' }], { totalLevelRequirement: 99 }), quest('late', [{ type: 'visit', nodeId: 'pond' }], { questCountRequirement: 3 })];
const entries = [
  { id: 'quests/errand', section: 'quests', itemId: 'errand', need: { ways: [{ from: { of: 'quest', quest: 'errand' }, chance: 1 }] } },
  { id: 'quest_unlocks/traders_charm', section: 'quest_unlocks', itemId: 'traders_charm', need: { ways: [{ from: { of: 'quest', quest: 'errand' }, chance: 1 }] } },
];
const nodes = [{ id: 'bank', type: 'bank' }, { id: 'pond', type: 'skill', nearestBankId: 'bank' }, { id: 'den', type: 'combat', nearestBankId: 'bank' }, { id: 'far', type: 'skill', nearestBankId: 'other' }];
const make = ({ blows = [10], readings = PLAN, fish = 30 } = {}) => {
  const d = client({ nodesData: nodes, quests: { active: {}, completed: [] } });
  Object.assign(d.itemsData, { traders_charm: { unlockType: 'barter_charm' }, small_lamp: { consumableType: 'lamp', xpMultiplier: 100 },
    massive_lamp: { consumableType: 'lamp', xpMultiplier: 1000, allSkillBonus: 100 }, small_combat_lamp: { consumableType: 'combat_lamp', xpFlat: 1000 } });
  const sim = newSim({ G, d, skills: SKILLS, xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map([['fish/raw_crab', crab]]), entries, uniform: seq(0.999), readings,
    modules: scripted(blows, []), encounters: [encounter], mobTypes: { slime }, world: { quests: new Map(quests.map(q => [q.id, q])) },
    tooltips: { _computeHealBonus: () => 1, _computeFoodHealMult: () => 1.5, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 } });
  if (fish) sim.account.addXp('fish', fish);
  return sim;
};
const fishing = node => ({ kind: 'skilling', activity: 'fish/raw_crab', quantity: 1, node });
const step = (sim, id) => sim.d.quests.active[id].currentStep;

test('the Alms tiers\' quest XP bonus: a quarter for each tier reached, up to the game\'s cap', () => {
  const tiers = { ...G, QUEST_XP_BONUS_MAX: 1 };
  assert.deepEqual([1, 2, 3, 4, 5].map(l => questXpBonus(tiers, l)), [0, 0.25, 0.25, 0.5, 0.5]);
  assert.equal(questXpBonus(G, 5), 0.25);
});

test('what completes a step: a task at the place (for a bank, at a place whose bank it is), a kill of the mob, a dungeon cleared, the Fortress held', () => {
  const bankOf = id => nodes.find(n => n.id === id).nearestBankId;
  const done = (s, e, readings = PLAN) => stepDone(s, e, { bankOf, readings });
  assert.equal(done({ type: 'visit', nodeId: 'pond' }, { type: 'task', nodeId: 'pond' }), true);
  assert.equal(done({ type: 'visit', nodeId: 'pond' }, { type: 'task', nodeId: 'far' }), false);
  assert.equal(done({ type: 'visit', nodeId: 'bank' }, { type: 'task', nodeId: 'den' }), true);
  assert.equal(done({ type: 'visit', nodeId: 'bank' }, { type: 'task', nodeId: 'far' }), false);
  // the plan asks for a finished task; read as 'arrival', standing at the place is enough
  assert.equal(done({ type: 'visit', nodeId: 'pond' }, { type: 'arrive', nodeId: 'pond' }), false);
  assert.equal(done({ type: 'visit', nodeId: 'pond' }, { type: 'arrive', nodeId: 'pond' }, { ...PLAN, 'quest.visitStep': 'arrival' }), true);
  assert.equal(done({ type: 'kill', mobId: 'slime' }, { type: 'kill', taskId: 'slime' }), true);
  assert.equal(done({ type: 'kill', mobId: 'slime' }, { type: 'kill', taskId: 'rat' }), false);
  assert.equal(done({ type: 'raid', raidId: 'feeble' }, { type: 'raid', raidId: 'feeble', completed: true, waves: 3 }), true);
  assert.equal(done({ type: 'raid', raidId: 'feeble' }, { type: 'raid', raidId: 'feeble', completed: false, waves: 3 }), false);
  assert.equal(done({ type: 'raid', raidId: 'gauntlet', wave: 20 }, { type: 'raid', raidId: 'gauntlet', completed: false, waves: 20 }), true);
  assert.equal(done({ type: 'raid', raidId: 'gauntlet', wave: 20 }, { type: 'raid', raidId: 'gauntlet', completed: false, waves: 19 }), false);
});

test('a quest begins when its levels, earlier quests and unlocks are met, and no more than the game\'s count are active', () => {
  const low = make({ fish: 0 });
  assert.throws(() => low.beginQuest('errand'), /errand needs fish level 2/);
  assert.throws(() => low.beginQuest('nope'), /no quest nope/);
  assert.throws(() => low.beginQuest('second'), /second needs quest errand/);
  assert.throws(() => low.beginQuest('sealed'), /sealed needs glyph_1/);
  assert.throws(() => low.beginQuest('grand'), /grand needs total level 99/);
  assert.throws(() => low.beginQuest('late'), /late needs 3 quests done/);
  const sim = make();
  sim.beginQuest('errand');
  assert.deepEqual(sim.d.quests.active.errand, { currentStep: 0, status: 'active', rewardClaimed: false });
  assert.throws(() => sim.beginQuest('errand'), /errand is already begun/);
  sim.beginQuest('third');
  assert.throws(() => sim.beginQuest('fourth'), /2 quests are active/);
});

test('steps are done in order: a task at the place, a kill of the mob, a task by the bank', () => {
  const sim = make({ blows: [10, 10] });
  sim.beginQuest('errand');
  sim.kill('slime'); // the kill step is not the current one yet
  assert.equal(step(sim, 'errand'), 0);
  sim.runTask(fishing('far'));
  assert.equal(step(sim, 'errand'), 0);
  sim.runTask(fishing('pond'));
  assert.equal(step(sim, 'errand'), 1);
  sim.runTask(fishing('pond')); // the bank's step waits for the kill
  assert.equal(step(sim, 'errand'), 1);
  sim.kill('slime', { wait: true, onTask: false });
  assert.equal(step(sim, 'errand'), 2);
  assert.throws(() => sim.claimQuest('errand'), /errand has steps left/);
  sim.runTask(fishing('pond'));
  assert.equal(step(sim, 'errand'), 3);
  assert.deepEqual(sim.questLog.map(q => [q.quest, q.step]), [['errand', 0], ['errand', 1], ['errand', 2]]);
});

test('one finished task moves every active quest that waits for it, one step each', () => {
  const sim = make();
  sim.beginQuest('third');
  sim.beginQuest('fourth');
  sim.runTask(fishing('pond'));
  assert.deepEqual([step(sim, 'third'), step(sim, 'fourth')], [1, 1]);
});

test('claiming a finished quest pays its XP with the Alms tiers\' bonus, its items, credits and unlocks, and frees its place', () => {
  const sim = make({ blows: [10] });
  sim.account.addXp('alms', 30); // Alms 2: +25%
  sim.beginQuest('errand');
  sim.runTask(fishing('pond'));
  sim.kill('slime', { onTask: false });
  sim.runTask(fishing('pond'));
  const before = { fish: sim.account.skills.fish.xp, alms: sim.account.skills.alms.xp, credits: sim.credits };
  const r = sim.claimQuest('errand');
  // 101 x 1.25 = 126.25 and 50 x 1.25 = 62.5, not rounded: the server carries the fraction (rule xp.rounding)
  assert.deepEqual(r.xp, { fish: 126.25, alms: 62.5 });
  assert.deepEqual([sim.account.skills.fish.xp - before.fish, sim.account.skills.alms.xp - before.alms, sim.credits - before.credits], [126.25, 62.5, 20]);
  assert.deepEqual([sim.items.get('gold'), sim.items.get('small_lamp')], [250, 2]);
  assert.deepEqual(r.entries.sort(), ['quest_unlocks/traders_charm', 'quests/errand']);
  assert.deepEqual([sim.d.quests.active.errand, sim.d.quests.completed, sim.d.unlocks.barterCharms.traders_charm], [undefined, ['errand'], true]);
  assert.throws(() => sim.beginQuest('errand'), /errand is already done/);
  sim.beginQuest('second'); // its earlier quest is done now
});

test('a lamp pays its multiplier times the chosen skill\'s level; Luck cannot be chosen; a combat lamp stays flat', () => {
  const sim = make({ fish: 100 }); // Fish 3
  sim.items.set('small_lamp', 3);
  sim.items.set('massive_lamp', 1);
  sim.items.set('small_combat_lamp', 1);
  assert.equal(sim.useLamp('small_lamp', 'fish', { quantity: 2 }).xp, 2 * 100 * 3);
  assert.equal(sim.items.get('small_lamp'), 1);
  assert.throws(() => sim.useLamp('small_lamp', 'luck'), /a lamp cannot be used on luck/);
  assert.throws(() => sim.useLamp('small_lamp', 'fish', { quantity: 2 }), /2 small_lamp asked, 1 held/);
  assert.equal(sim.useLamp('small_combat_lamp', 'strike').xp, 1000);
  // the Massive Lamp: 1000 x the chosen skill's level, and 100 x its own level to every other skill but Luck
  const vigor = sim.account.skills.vigor.xp, luck = sim.account.skills.luck.xp, level = sim.account.skills.fish.level;
  assert.equal(sim.useLamp('massive_lamp', 'fish').xp, 1000 * level);
  assert.deepEqual([sim.account.skills.vigor.xp - vigor, sim.account.skills.luck.xp - luck], [100, 0]);
});

test('the steps the task roll can serve, as the client tells them: an active quest\'s current visit step at a node with activities, or at a bank with such nodes around it', () => {
  const act = [{ skill: 'fish', activityId: 'raw_crab' }];
  const map = [{ id: 'bank', type: 'bank' }, { id: 'pond', type: 'skill', nearestBankId: 'bank', activities: act }, { id: 'pier', type: 'skill', nearestBankId: 'bank', activities: act },
    { id: 'den', type: 'combat', nearestBankId: 'bank', activities: [] }, { id: 'far', type: 'skill', nearestBankId: 'other', activities: act }];
  const world = { quests: new Map([quest('a', [{ type: 'visit', nodeId: 'pond' }]), quest('b', [{ type: 'visit', nodeId: 'bank' }]), quest('c', [{ type: 'visit', nodeId: 'den' }]),
    quest('d', [{ type: 'kill', mobId: 'slime' }]), quest('e', [{ type: 'visit', nodeId: 'pond' }])].map(q => [q.id, q])) };
  const d = { nodesData: map, quests: { active: { a: { currentStep: 0 }, b: { currentStep: 0 }, c: { currentStep: 0 }, d: { currentStep: 0 }, e: { currentStep: 1 } }, completed: [] } };
  assert.deepEqual(viableSteps(world, d), [{ quest: 'a', nodes: ['pond'] }, { quest: 'b', nodes: ['pond', 'pier'] }]);
});
