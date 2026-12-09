// Milestone values (src/solver/policy/milestones.js): the hours of an account's plan that a log entry saves if it is
// owned now, read off the plan's own answer. Hand-made plan, then the real game (skips where its files are missing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { skillHours, speedUp, milestones, markValue, milestoneBonus, capsOf, byReturn } from '../src/solver/policy/milestones.js';
import { planOf, currentRates } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);

test('the hours a plan spends on each skill, and the activity that holds most of them', () => {
  const plan = { x: new Map([['do:fish/raw_shrimp', 3600], ['lucky:fish/raw_shrimp', 360], ['do:fish/raw_perch', 7200], ['do:mine/copper_ore', 720], ['kill:rat', 99], ['do:cook/shrimp', 0]]),
    model: { columns: [{ id: 'do:fish/raw_shrimp', hours: 10 / 3600 }, { id: 'lucky:fish/raw_shrimp', hours: 10 / 3600 }, { id: 'do:fish/raw_perch', hours: 10 / 3600 },
      { id: 'do:mine/copper_ore', hours: 5 / 3600 }, { id: 'kill:rat', hours: 1 }, { id: 'do:cook/shrimp', hours: 1 }] } };
  const h = skillHours(plan);
  assert.deepEqual([...h.keys()], ['fish', 'mine']);
  near(h.get('fish').hours, 11 + 20);
  assert.equal(h.get('fish').lead, 'fish/raw_perch');
  near(h.get('mine').hours, 1);
});

test('the share of an activity\'s hours that better rates save: the same output in less time', () => {
  const a = { seconds: 10, yield: 0.5, double: 0, xpBonus: 0 };
  assert.equal(speedUp(a, a), 0);
  near(speedUp(a, { ...a, seconds: 8 }), 0.2); // a fifth less time an action
  near(speedUp(a, { ...a, xpBonus: 0.25 }), 0.2); // a quarter more XP an action: four fifths of the actions
  near(speedUp(a, { ...a, yield: 1 }), 0.5);
  near(speedUp(a, { ...a, double: 1, seconds: 5 }), 0.75);
});

test('what a unit of a thing is worth toward the milestones it can bring: the hours saved times its chance, or its share of a threshold', () => {
  const plan = { model: { needs: [
    { id: 'relic', terms: [['task:skilling', 0.01]], atLeast: 1 }, // 1 in 100 a task
    { id: 'pet', terms: [['xp:fish', 1e-6]], atLeast: 1 },
    { id: 'cape', terms: [['xp:fish', 1]], atLeast: 1000 }, // at 1,000 XP
    { id: 'both', terms: [['xp:fish', 1]], atLeast: 500 }, { id: 'both', terms: [['xp:mine', 1]], atLeast: 100 }, // two things asked: half the value each
    { id: 'gate:fish<10', terms: [['xp:fish<10', 1]], atLeast: 4000 }, { id: 'plain', terms: [['task:skilling', 0.5]], atLeast: 1 },
  ] } };
  const bonus = milestoneBonus(plan, [{ id: 'relic', saved: 50 }, { id: 'pet', saved: 2000 }, { id: 'cape', saved: 10 }, { id: 'both', saved: 20 }, { id: 'gone', saved: 5 }]);
  assert.deepEqual([...bonus.keys()].sort(), ['task:skilling', 'xp:fish', 'xp:mine']);
  near(bonus.get('task:skilling'), 0.5);
  near(bonus.get('xp:fish'), 2000 * 1e-6 + 10 / 1000 + 10 / 500);
  near(bonus.get('xp:mine'), 10 / 100);
});

test('a thing that is used up on the way to a milestone is worth what its best use brings: the HP a kill costs, the food that gives it, the raw the food is made of', () => {
  const plan = { model: {
    needs: [{ id: 'lantern', terms: [['lootRoll:slime', 0.002]], atLeast: 1 }],
    columns: [
      { id: 'kill:slime', hours: 0.01, makes: { 'lootRoll:slime': 2, 'xp:slay': 5 }, uses: { hp: 10 } },
      { id: 'luckykill:slime', hours: 0.01, makes: { 'lootRoll:slime': 2 }, uses: { hp: 10, 'slot:lucky': 0.1 } },
      { id: 'kill:rat', hours: 0.01, makes: { 'lootRoll:rat': 2 }, uses: { hp: 40 } },
      { id: 'do:cook/shrimp', hours: 0.001, makes: { hp: 5, 'xp:cook': 10 }, uses: { 'gathered:raw_shrimp': 1 } },
      { id: 'do:fish/raw_shrimp', hours: 0.001, makes: { 'gathered:raw_shrimp': 1 } },
    ] } };
  const bonus = milestoneBonus(plan, [{ id: 'lantern', saved: 500 }]);
  near(bonus.get('lootRoll:slime'), 1); // 500 hours at 1 in 500
  near(bonus.get('hp'), 2 * 1 / 10); // a kill brings 2 rolls and costs 10 HP
  near(bonus.get('gathered:raw_shrimp'), 5 * 0.2); // a raw shrimp becomes 5 HP
  // what is not used up on the way has no such worth, and a Lucky slot is not priced this way
  assert.equal(bonus.has('slot:lucky'), false);
  assert.equal(bonus.has('xp:cook'), false);
  // it is worth that only up to what the milestone is expected to ask: 500 rolls are 250 kills and 2,500 HP, which
  // are 500 shrimp cooked and 500 raw ones
  const caps = capsOf(bonus, () => 0);
  near(caps.get('hp'), 2500); near(caps.get('gathered:raw_shrimp'), 500);
  assert.equal(caps.has('lootRoll:slime'), false); // what goes toward the milestone itself has no cap
  // less what is at hand: with 1,000 HP and 100 raw shrimp, 1,500 HP are still to make, of 300 shrimp, 200 of them to fish
  const some = capsOf(bonus, r => ({ hp: 1000, 'gathered:raw_shrimp': 100 }[r] || 0));
  near(some.get('hp'), 1500); near(some.get('gathered:raw_shrimp'), 200);
  // with more HP at hand than is asked nothing more is worth making
  const full = capsOf(bonus, r => (r === 'hp' ? 3000 : 0));
  assert.deepEqual([full.get('hp'), full.get('gathered:raw_shrimp')], [0, 0]);
});

test('real game: a milestone is an entry whose ownership changes the account\'s rates; its value is the hours of the plan it saves, and the account is left as it was', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), plan = planOf(g, data, sim);
  const before = JSON.stringify(currentRates(g, data, sim).activity);
  const ids = ['feeble/feeble_rage_slime/enchanted_lantern_t1', 'pets/fish/normal', 'pets/all_skills/normal', 'skilling_gather/fish/raw_shrimp', 'raid_gauntlet/satchel_t1'];
  const list = milestones(g, data, sim, plan, { only: ids });
  const of = id => list.find(m => m.id === id);
  // the lantern speeds every skill up: more than 1% of the whole plan; a skill's pet saves a share of that skill's hours only
  assert.ok(of(ids[0]).saved > 0.01 * plan.hours, of(ids[0]).saved + ' of ' + plan.hours);
  assert.ok(of(ids[1]).saved > 0 && of(ids[1]).saved < skillHours(plan).get('fish').hours);
  assert.ok(of(ids[2]).saved > of(ids[1]).saved);
  // what is only a mark in the log is not listed: every such entry saves the same by being counted, and that is in a milestone's value too
  const mark = markValue(g, data, sim, plan);
  assert.equal(of(ids[3]), undefined);
  assert.ok(mark > 0 && mark < of(ids[1]).saved, mark + ' against ' + of(ids[1]).saved);
  // a satchel is listed with its bag slots, which are named and not valued; it saves no less than its mark
  assert.equal(of(ids[4]).bag, g.G.SATCHEL_SLOTS_PER);
  assert.ok(of(ids[4]).saved >= mark - 1e-9);
  // the best first, and nothing owned is listed
  assert.deepEqual(list.map(m => m.saved), list.map(m => m.saved).sort((a, b) => b - a));
  assert.equal(JSON.stringify(currentRates(g, data, sim).activity), before);
  sim.book.owned.add(ids[1]); sim.account.took([ids[1]]); // as the log book gives an entry
  assert.equal(milestones(g, data, sim, plan, { only: ids }).find(m => m.id === ids[1]), undefined);
});

test('real game: milestones by what they return: the hours each saves for every hour it takes to get now; one that cannot be had as the account is now comes last', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const plan = planOf(g, data, sim), ids = ['raid_gauntlet/gauntlet_banner_t1', 'task_completion_unlocks/telescope_t0', 'feeble/feeble_rage_slime/enchanted_lantern_t1'];
  const list = byReturn(g, data, sim, milestones(g, data, sim, plan, { only: ids }));
  assert.deepEqual(list.map(m => m.id), [ids[2], ids[1], ids[0]]);
  // the lantern: its kills, their food and the fish for it; the telescope: 100 finished tasks of the first tier; the banner: not as the account is now
  assert.ok(list[0].cost > 5 && list[0].cost < 40 && list[1].cost > 5 && list[1].cost < 60, JSON.stringify(list.map(m => m.cost)));
  near(list[0].ratio, list[0].saved / list[0].cost);
  assert.deepEqual([list[2].cost, list[2].ratio], [Infinity, 0]);
});
