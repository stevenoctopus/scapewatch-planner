// The plan at an account's own rates (src/solver/policy/plan.js): the floor's programme with the rates the account
// has today in place of the best the game ever allows. An estimate for the policy to steer by, not a proof.
import test from 'node:test';
import assert from 'node:assert/strict';
import { registered } from '../src/solver/rules/register.js';
import { fightFood, fightOptions, fightOf, pickFight, raidFoods, raidOptions, raidsOf, raidEats } from '../src/solver/policy/plan.js';
import { panelPriced } from '../src/solver/policy/plan.js';
import { currentRates, activityRates, planOf, planInput, planner, drinkAlways, fightsOf, fortressOf, fortressFigures, chaosOf, chaosFigures, heldReach, taskWalk, optionShares, rowChance, leverFocus, planRows, tasksBySkill, nearestShare, nodeFocus, pipFocus, nodeCredits, smallLevers, BEATEN, farHours } from '../src/solver/policy/plan.js';
import { lowerBound } from '../src/solver/bound/model.js';
import { boundModel } from '../src/solver/bound/model.js';
import { orderPlan } from '../src/solver/policy/order.js';
import { bagSlots } from '../src/solver/sim/walk.js';
import { gameSim } from '../src/solver/sim/game.js';
import { fortressOdds } from '../src/solver/sim/fortress.js';
import { leverCost } from '../src/solver/sim/levers.js';
import { gameLowerBound } from '../src/solver/bound/game.js';
import { skillingRates } from '../src/solver/sim/skilling.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);

test('real game: the rates of every activity read in one go (the game\'s sums kept meanwhile) are the rates of each read by itself', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), d = sim.d;
  // an account with things the sums hang on: some tools of every kind, the Luck and Alms perks, a few levels
  d.unlocks.tools = d.unlocks.tools || {};
  let n = 0;
  for (const [id, item] of Object.entries(d.itemsData)) if (item && item.unlockType === 'tool' && n++ % 3 === 0) d.unlocks.tools[id] = true;
  for (const [skill, level] of [['luck', 99], ['alms', 60], ['fish', 45], ['smith', 20]]) { sim.account.skills[skill].level = level; sim.account.skills[skill].xp = data.xpTable[level]; }
  sim.touch();
  const rates = currentRates(g, data, sim);
  let seen = 0;
  for (const [key, a] of sim.log.world.activities) {
    const alone = activityRates(g, sim, a);
    for (const [k, v] of Object.entries(alone)) assert.deepEqual(rates.activity[key][k], v, key + ' ' + k);
    seen++;
  }
  assert.ok(seen > 100);
  assert.equal(typeof d.__kept, 'undefined');
});

test('real game: the rates of an account today: each activity at its own time, success and XP; one not reached yet as on the day it is reached', { skip }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 1 }), rates = currentRates(g, logData(), sim);
  const shrimp = sim.log.world.activities.get('fish/raw_shrimp'), own = skillingRates(sim.d, g.G, shrimp);
  const r = rates.activity['fish/raw_shrimp'];
  assert.deepEqual([r.seconds, r.yield, r.double], [own.seconds, own.success, own.double]);
  near(shrimp.xp * (1 + r.xpBonus), own.xp.success);
  near(r.failXp, (1 - own.success) * own.xp.fail);
  // the perch needs Fish 10: its rates are those of a level 10 account, and the account is left at level 1
  const perch = rates.activity['fish/raw_perch'];
  assert.ok(perch.seconds < r.seconds && perch.yield > 0 && perch.yield <= r.yield);
  assert.equal(sim.account.skills.fish.level, 1);
  // tasks at the size the queue rolls now (the middle of its range), the Lucky chance the game shows now
  const range = sim.queue.sizeRange('fish/raw_shrimp');
  assert.deepEqual(rates.taskSize.gathering, { min: (range.min + range.max) / 2, max: (range.min + range.max) / 2 });
  assert.equal(rates.skilling.fish.lucky, sim.weights._calcLuckChance(null, 'fish', false));
  // what a task's time and inputs need: the bag, the walking speed, an activity's input and what scraps pay
  assert.equal(rates.bag, bagSlots(sim.d, g.G));
  assert.ok(rates.walk.pixelsPerSecond > 0);
  const cooked = [...sim.log.world.activities].find(([, a]) => a.input);
  assert.deepEqual([rates.activity[cooked[0]].input, rates.activity[cooked[0]].scrapDivisor, r.input], [cooked[1].input, g.G.SCRAP_XP_DIVISOR, null]);
  // what is not yet taken from the account is named
  assert.deepEqual(rates.optimistic, ['combat', 'raids']);
  assert.equal(rates.panel, null); // (no Barter panel before the level that opens it)
});

test('real game: the plan at a new account\'s rates is far above the floor, covers the processing skills too, and prices the work that is needed at its own time', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), plan = planOf(g, data, sim), floor = gameLowerBound(g, data);
  assert.ok(plan.hours > 3 * floor.hours, plan.hours + ' against the floor\'s ' + floor.hours);
  for (const id of ['capes/cook/trimmed', 'capes/smith/trimmed', 'capes/fish/trimmed']) assert.ok(plan.entries.covered.includes(id), id);
  // no column is worth more than its time, and the first tier of a skill, which the gate to the second needs, is worth nearly all of its time
  for (const c of plan.model.columns) assert.ok(plan.worth(c) <= c.hours + 1e-7, c.id);
  const shrimp = plan.model.columns.find(c => c.id === 'do:fish/raw_shrimp');
  assert.ok(plan.worth(shrimp) > 0.9 * shrimp.hours, plan.worth(shrimp) + ' of ' + shrimp.hours);
  // nothing still to come as a gift is counted: no quest XP lifts a skill past its first tiers
  near(plan.model.resources['xp:fish'].free, 0);
  near(plan.model.resources['xp:fish<10'].free, 0);
  // what holds the first fishing up is the raw shrimp the first cooking takes (a failed action uses its raw too:
  // more shrimp than the gate to tier 1 fishing asks), so the raw has a price and the gate's XP comes with it
  assert.ok(plan.worth({ makes: { 'gathered:raw_shrimp': 1 } }) > 0);
  const cooked = plan.model.columns.find(c => c.id === 'do:cook/shrimp');
  near(cooked.uses['gathered:raw_shrimp'], 1);
  // and no fight off a slay task: an action of a skill makes no Spirit XP, a kill only its own
  assert.equal(shrimp.makes['xp:spirit'], undefined);
  near(plan.model.resources['xp:spirit'].free, 0);
});

test('the walk of a task: the mean route from where the account stands to where the task is rolled, and a trip to the bank and back each time the bag fills before the end', () => {
  const distance = (a, b) => ({ 'pier>pond': 1000, 'hearth>pond': 400, 'pier>hill': 3000, 'hearth>hill': 3000, 'pond>hill': 2000 })[a + '>' + b];
  const from = new Map([['pier', 0.5], ['pond', 0.25], ['hearth', 0.25]]);
  // standing at the pond already is no walk: 0.5 x 1,000 + 0.25 x 400
  near(taskWalk({ from, to: new Map([['pond', 1]]), distance, bankTrip: () => 500, slots: [20], bag: 28 }), 600);
  // two places the task can be rolled at
  near(taskWalk({ from, to: new Map([['pond', 0.5], ['hill', 0.5]]), distance, bankTrip: () => 500, slots: [20], bag: 28 }), 0.5 * 600 + 0.5 * 2750);
  // a bag of 28: a task of 28 is carried home at its end, one of 29 to 56 takes one trip, of 57 two; each size is as likely
  near(taskWalk({ from, to: new Map([['pond', 1]]), distance, bankTrip: n => ({ pond: 500 })[n], slots: [28, 29, 56, 57], bag: 28 }), 600 + (0 + 1 + 1 + 2) / 4 * 500);
});

test('the nearest of the rows next: the share of the mean route between two tasks that is walked when, of the tasks waiting, the nearest is always taken', () => {
  // two places 100 apart, a task at either as likely: in the order they come a task is 50 away on average. With
  // k waiting, the account moves only when all k are at the other place. Then it stands with k - 1 or k of them
  // (the new one comes there or not), and each task taken there is replaced there half the time: two tasks on
  // average for each one the place loses, so 2k tasks from one move to the next: 100 / 2k a task, 1 / k of the mean
  const from = new Map([['a', 0.5], ['b', 0.5]]), distance = (x, y) => (x === y ? 0 : 100);
  near(nearestShare({ from, distance, rows: 1 }), 1, 0.01);
  near(nearestShare({ from, distance, rows: 2 }), 1 / 2, 0.01);
  near(nearestShare({ from, distance, rows: 3 }), 1 / 3, 0.01);
  near(nearestShare({ from, distance, rows: 5 }), 1 / 5, 0.01);
  // the same numbers for the same places (no luck from call to call), and one place alone is no walk at all
  assert.equal(nearestShare({ from, distance, rows: 2 }), nearestShare({ from, distance, rows: 2 }));
  assert.equal(nearestShare({ from: new Map([['a', 1]]), distance, rows: 3 }), 1);
});

test('levers set pip by pip: from all at 0 the next pip is the one that saves most for a credit, a pip that costs nothing first, within each lever\'s ends and the credits there are', () => {
  // x saves 10 a pip for 5 credits (two pips), y 30 for 20 (one pip up or down), z would only lose
  const levers = new Map([['x', { min: 0, max: 2, cost: n => 5 * Math.abs(n) }], ['y', { min: -1, max: 1, cost: n => 20 * Math.abs(n) }], ['z', { min: 0, max: 3, cost: () => 0 }]]);
  const walked = at => 100 - 10 * at.get('x') - 30 * at.get('y') + 50 * at.get('z');
  const focus = budget => Object.fromEntries(pipFocus({ levers, budget, walked }));
  assert.deepEqual(focus(0), { x: 0, y: 0, z: 0 });
  assert.deepEqual(focus(5), { x: 1, y: 0, z: 0 });
  // 25 credits: x twice (2 a credit against 1.5), and y cannot be paid from the 15 left
  assert.deepEqual(focus(25), { x: 2, y: 0, z: 0 });
  assert.deepEqual(focus(30), { x: 2, y: 1, z: 0 });
  // a lever goes down where that saves, and not below its end
  assert.deepEqual(Object.fromEntries(pipFocus({ levers, budget: 100, walked: at => 100 + 30 * at.get('y') + 10 * at.get('x') })), { x: 0, y: -1, z: 0 });
});

test('node levers set for the walks: from all at 0 the next pip is the one that saves most route for a credit, a near place up or a far one down, within the credits there are', () => {
  const weight = n => 10 * 1.25 ** n, cost = (id, n) => 5 * (2 ** Math.abs(n) - 1), route = { a: 100, b: 300, c: 900, d: 50 };
  const walked = (acts, at) => acts.reduce((t, x) => t + x.tasks * x.nodes.reduce((s, n) => s + weight(at.get(n)) * route[n], 0) / x.nodes.reduce((s, n) => s + weight(at.get(n)), 0), 0);
  const focus = (activities, budget, price = cost) => nodeFocus({ activities, route: n => route[n], budget, cost: price, weight, min: -5, max: 5 });
  const one = [{ tasks: 10, nodes: ['a', 'b'] }];
  // no credits: nothing moves
  assert.deepEqual([...focus(one, 0)], [['a', 0], ['b', 0]]);
  // five credits pay one pip: the near place is then 1.25 of 2.25 of the rolls (10 x (100 x 5/9 + 300 x 4/9))
  const pip = focus(one, 5);
  assert.equal([...pip.values()].reduce((t, n) => t + cost('', n), 0), 5);
  near(walked(one, pip), 10 * (100 * 1.25 + 300) / 2.25, 1e-9);
  // credits enough: the near place at the top, the far one at the bottom
  assert.deepEqual([...focus(one, 1e6)], [['a', 5], ['b', -5]]);
  // an activity at one place alone has nothing to gain: its lever stays
  assert.deepEqual([...focus([{ tasks: 10, nodes: ['d'] }], 1e6)], [['d', 0]]);
  // pips that cost nothing (a node lever is free up to its bank's diary tier) are taken without credits
  assert.deepEqual([...focus(one, 0, (id, n) => Math.max(0, cost(id, n) - cost(id, 2)))], [['a', 2], ['b', -2]]);
  // a place two activities share goes by the one with more tasks: b is far for the first, near for the second
  const two = [{ tasks: 1, nodes: ['a', 'b'] }, { tasks: 100, nodes: ['b', 'c'] }];
  assert.deepEqual([...focus(two, 1e6)].sort(), [['a', 5], ['b', 5], ['c', -5]]);
  // and what the setting costs is never more than the credits
  for (const budget of [0, 5, 20, 100, 400]) assert.ok([...focus(two, budget).values()].reduce((t, n) => t + cost('', n), 0) <= budget);
  // the walk to a place can be an activity's own (route(id, activity)): one that goes to the bank once a task from a, 500 away, is better rolled at b
  const trips = [{ tasks: 10, nodes: ['a', 'b'], trips: 1 }], bank = { a: 500, b: 0 };
  assert.deepEqual([...nodeFocus({ activities: trips, route: (n, x) => route[n] + x.trips * bank[n], budget: 1e6, cost, weight, min: -5, max: 5 })], [['a', -5], ['b', 5]]);
  // no pip is taken that saves nothing
  assert.ok(walked(two, focus(two, 100)) < walked(two, focus(two, 20)) && walked(two, focus(two, 20)) < walked(two, focus(two, 0)));
});

test('real game: the walk to a task in an account\'s rates: minutes a task for a new account, by its own speed, and the plan counts it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), rates = currentRates(g, data, sim);
  const d = sim.d, key = 'fish/raw_shrimp', pps = rates.walk.pixelsPerSecond;
  const from = new Map();
  for (const [k, p] of sim.queue.skillingOdds()) { const n = k.split('@')[1]; from.set(n, (from.get(n) || 0) + p); }
  const to = sim.queue.nodeOdds(key), range = sim.queue.sizeRange(key), slots = Array.from({ length: range.max - range.min + 1 }, (_, i) => range.min + i);
  const node = id => d.nodesData.find(n => n.id === id);
  const px = taskWalk({ from, to, distance: (a, b) => d.getPathDistance(a, b), bankTrip: n => (node(n).type === 'bank' ? 0 : 2 * node(n).nearestBankDistance), slots, bag: rates.bag });
  // (in the order the rows come: `order` false; the route there and the trips to the bank)
  const plain = currentRates(g, data, sim, undefined, { order: false });
  near(plain.activity[key].walk, px / pps);
  assert.equal(plain.walkOrder, 1);
  assert.ok(plain.activity[key].walk > 300 && plain.activity[key].walk < 3600, 'walk of a shrimp task ' + plain.activity[key].walk);
  // the nearest of the rows next: the routes are shorter by the share measured on the map for the account's rows
  // (five: a little under six tenths), the trips to the bank are not
  const trips = px - taskWalk({ from, to, distance: (a, b) => d.getPathDistance(a, b), bankTrip: () => 0, slots, bag: rates.bag });
  assert.ok(rates.walkOrder > 0.5 && rates.walkOrder < 0.65, String(rates.walkOrder));
  near(rates.walkOrder, nearestShare({ from, distance: (a, b) => d.getPathDistance(a, b), rows: sim.queue.rowCount() }));
  near(rates.activity[key].walk, ((px - trips) * rates.walkOrder + trips) / pps);
  // a mob it beats: the mean route to the mob's place
  const mob = Object.keys(rates.mobs)[0];
  near(rates.mobs[mob].walk, rates.walkOrder * [...from].reduce((t, [f, p]) => t + p * (f === rates.fights[mob].node ? 0 : d.getPathDistance(f, rates.fights[mob].node)), 0) / pps);
  // the seconds walked pay Vigor XP; nothing is paid by the hour beside it
  near(rates.walkXp, pps / g.G.VIGOR_XP_PER_PIXELS * (1 + rates.xpBonus('vigor')));
  assert.equal(rates.walkXpPerHour, 0);
  // a faster account walks the same route in less time
  const fast = gameSim(g, data, { seed: 1 }); fast.d.skills.vigor.level = 60; fast.touch();
  const quick = currentRates(g, data, fast);
  assert.ok(quick.walk.pixelsPerSecond > pps);
  near(quick.activity[key].walk * quick.walk.pixelsPerSecond, rates.activity[key].walk * pps, 1e-3);
  // the plan of one entry counts the walk; without it (`walk` false) the same plan is the action time alone
  const cape = 'capes/fish/trimmed';
  const walked = planOf(g, data, sim, { only: [cape] }), bare = planOf(g, data, sim, { only: [cape], walk: false });
  assert.ok(walked.hours > bare.hours * 1.05, walked.hours + ' against ' + bare.hours);
  assert.equal(bare.rates.activity[key].walk, undefined);
  assert.ok(bare.rates.walkXpPerHour > 0);
});

test('real game: Lucky slots in a plan are the account\'s own: the daily tools it owns, the ones ready today at hand; a step of a chain is handed nothing that is there only once', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const slots = opts => { const { input } = planInput(g, data, sim, opts); return { perDay: input.rules.slotsPerDay, atHand: input.rules.slotsAtHand, rolls: input.rules.optionRollsPerDay, free: boundModel(input).resources['slot:lucky'].free }; };
  // a new account owns no daily tool: no slot comes by the day, and what is at hand is the offers its 200 reroll credits can buy
  const fresh = slots({}), G = g.G, chance = sim.weights._calcLuckChance(null, 'fish', false);
  assert.deepEqual([fresh.perDay, fresh.atHand], [0, 0]);
  assert.ok(fresh.free > 0 && fresh.free < 2, 'slots at hand ' + fresh.free);
  // the reroll credits of the thank-you reward are offers by the day; a written task is never Lucky (queue.writ as the plan reads it)
  near(fresh.rolls, 2 * G.THANKS_REWARD_REROLL_CREDITS / Math.min(G.REROLL_COST, G.SLAY_REROLL_COST) * (G.QUEUE_OPTIONS_PER_SLOT + G.FOURTH_OPTION_CHANCE));
  assert.ok(chance > 0);
  // a step of a chain: the credits and the tools ready today were at hand once, not anew for each step
  assert.equal(slots({ now: true, only: [], spent: true }).free, 0);
  // with the Lucky Stamp owned: one slot a day, and today's at hand; with the Bounty Seal too, two
  const tool = item => sim.log.entries.find(e => e.id.endsWith('/' + item)).id;
  sim.book.owned.add(tool('lucky_stamp'));
  const stamped = slots({});
  assert.deepEqual([stamped.perDay, stamped.atHand], [1, 1]);
  near(stamped.free, fresh.free + 1);
  sim.book.owned.add(tool('bounty_seal'));
  assert.deepEqual([slots({}).perDay, slots({}).atHand, slots({ spent: true }).atHand], [2, 2, 0]);
});

test('the chance that an option of a row is a thing: a skill by its weight, an activity by its weight among those reached, one not reached yet as on the day it is reached; and that a row has it', () => {
  const w = { skills: [['fish', 10], ['cook', 30]], activities: new Map([['fish', [{ key: 'fish/shrimp', level: 1, weight: 10 }, { key: 'fish/perch', level: 10, weight: 10 }, { key: 'fish/crab', level: 20, weight: 20 }]], ['cook', [{ key: 'cook/shrimp', level: 1, weight: 10 }]]]) };
  const p = optionShares(w, skill => ({ fish: 12, cook: 1 })[skill]);
  near(p.get('skill:fish'), 0.25); near(p.get('skill:cook'), 0.75);
  // Fish 12: shrimp and perch are rolled, each half of the skill's rolls; the crab, at 20, will be half of them on its day
  near(p.get('fish/shrimp'), 0.125); near(p.get('fish/perch'), 0.125); near(p.get('fish/crab'), 0.25 * 20 / 40);
  near(p.get('cook/shrimp'), 0.75);
  // mobs of a master the same way (a list of { taskId, level, weight })
  const m = optionShares({ mobs: [{ taskId: 'slime', level: 1, weight: 10 }, { taskId: 'rat', level: 5, weight: 30 }] }, () => 1);
  near(m.get('mob:slime'), 1); near(m.get('mob:rat'), 0.75);
  // a row with two such options has it unless both miss; a fourth option that comes one time in five is one more try then
  near(rowChance(0.25, 2), 1 - 0.75 * 0.75);
  near(rowChance(0.25, 1), 0.25);
  near(rowChance(0.25, 2, 0.2), 1 - 0.75 * 0.75 * (1 - 0.2 * 0.25));
  assert.equal(rowChance(0, 2, 0.2), 0);
});

test('levers set for one thing: its lever up and the others down, each next pip the one that adds most to its share of the rolls for a credit, within the credits there are', () => {
  // a pip multiplies a weight by 1.25; position n costs 25 x (2^n - 1) credits; four skills, all at 0
  const weight = n => 10 * 1.25 ** n, cost = n => 25 * (2 ** Math.abs(n) - 1), four = () => new Map([['fish', 0], ['cook', 0], ['mine', 0], ['bard', 0]]);
  const focus = (budget, positions = four()) => leverFocus({ positions, target: 'fish', budget, cost, weight, min: -5, max: 5 });
  // nothing to spend: as it is
  assert.deepEqual([...focus(0)], [...four()]);
  // 25 credits: fish to +1 (a share of 12.5 in 42.5) beats one other to -1 (10 in 38)
  assert.deepEqual(focus(25).get('fish'), 1);
  // 250: fish to +3 (175), then the others to -1 (25 each) as far as it goes
  const set = focus(250);
  assert.deepEqual([set.get('fish'), [...set].filter(([id, n]) => id !== 'fish' && n === -1).length], [3, 3]);
  // what the levers hold now is given back first: fish at -2 (75 credits) with nothing else to spend comes to +2
  assert.equal(focus(0, new Map([['fish', -2], ['cook', 0], ['mine', 0], ['bard', 0]])).get('fish'), 2);
  // no lever leaves its range
  const all = focus(1e9);
  assert.deepEqual([all.get('fish'), all.get('cook')], [5, -5]);
});

test('real game: the queue in a plan: a new account has its five rows, its reroll credits, and with the levers as they are set a row has a given skill among its options about one time in eight', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  const { input } = planInput(g, data, sim, { levers: false }), q = input.queue, way = (id, of = q) => of.ways.find(w => w.id === id);
  assert.deepEqual([q.rows, q.credits.held, q.credits.perTask.skilling, q.credits.perTask.slay], [sim.queue.rowCount(), sim.credits, G.REROLL_CREDIT_PER_TASK_COMPLETE, 0]);
  near(q.credits.perHour, G.THANKS_REWARD_REROLL_CREDITS / (G.THANKS_REWARD_COOLDOWN_MS / 3600000));
  // a row in two parts, each rolled a way of its own: its skilling options (two on the Skilling lane, one on the
  // Slay lane) and its mobs (one and two), of the master chosen
  assert.deepEqual(q.lanes, [{ id: 'skills', parts: ['skilling:skills', 'mob:skills'] }, { id: 'slay', parts: ['skilling:slay', 'mob:slay'] }]);
  const skills = way('skills'), slay = way('slay'), master = sim.queue.master;
  assert.deepEqual([skills.part, slay.part, way('skills@' + master).part, way('slay@' + master).part], ['skilling:skills', 'skilling:slay', 'mob:skills', 'mob:slay']);
  const rollable = data.skills.filter(s => s.rollable).length;
  near(skills.offers['skill:fish'], 1 - (1 - 1 / rollable) ** 2);
  near(slay.offers['skill:fish'], 1 / rollable);
  // the options of a skill a row brings on average, each rolled within the skill: the only fish of a new account
  const inner = id => q.within.find(w => w.id === id);
  near(skills.offers['opt:fish'], 2 / rollable);
  near(slay.offers['opt:fish'], 1 / rollable);
  assert.deepEqual([inner('fish').of, inner('fish').offers['fish/raw_shrimp']], ['opt:fish', 1]);
  // the mob options of the master, each rolled among the master's mobs the account may fight
  const odds = sim.queue.slayOdds(master), [mob, chance] = [...odds][0];
  assert.deepEqual([way('skills@' + master).offers['opt:mob:' + master], way('slay@' + master).offers['opt:mob:' + master]], [1, 2]);
  near(inner('mob@' + master).offers['mob:' + mob], chance);
  assert.ok(!Object.keys(skills.offers).some(key => key.includes('mob')), 'the skilling options name no mob');
  // a mob of another master is not among that master's options
  const other = q.ways.find(w => w.part === 'mob:skills' && w.id !== 'skills@' + master), otherId = other.id.slice('skills@'.length);
  assert.ok(other && !(other.offers['opt:mob:' + master] > 0) && !(inner('mob@' + otherId).offers['mob:' + mob] > 0));
  // a reroll: two new options of the lane's kind, for the lane's price
  const again = q.rerolls.find(r => r.id === 'skills');
  assert.equal(again.cost, G.REROLL_COST);
  near(again.offers['skill:fish'], 1 - (1 - 1 / rollable) ** 2);
  assert.equal(q.rerolls.find(r => r.id === 'slay@' + master).cost, G.SLAY_REROLL_COST);
  // a step of a chain: no row and no credit at hand anew; `queue` false: no queue in the plan
  const step = planInput(g, data, sim, { now: true, only: [], spent: true }).input.queue;
  assert.deepEqual([step.rows, step.credits.held], [0, 0]);
  assert.ok(step.ways.every(w => !w.id.includes('@') || w.id.endsWith('@' + master)), 'only the master the account can use now');
  assert.equal(planInput(g, data, sim, { queue: false }).input.queue, undefined);
  // the plan is longer with the queue than without
  const cape = 'capes/fish/trimmed';
  const held = planOf(g, data, sim, { only: [cape], levers: false }), free = planOf(g, data, sim, { only: [cape], queue: false });
  assert.ok(held.hours > free.hours * 1.5, held.hours + ' against ' + free.hours);
});

test('real game: the levers in a plan: the skilling options of a row can be rolled with the skill levers set for one skill, within the credits of the shared pool, and an activity or a mob has the share its own pool can give it', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  const q = planInput(g, data, sim).input.queue, asSet = planInput(g, data, sim, { levers: false }).input.queue, way = (id, of = q) => of.ways.find(w => w.id === id);
  assert.equal(way('skills:fish', asSet), undefined);
  // the shared pool of a new account, spent for Fish the way leverFocus spends it
  const rollable = data.skills.filter(s => s.rollable).map(s => s.id);
  const set = leverFocus({ positions: new Map(rollable.map(id => [id, 0])), target: 'fish', budget: sim.skillCredits.shared, cost: n => G.totalCreditCostToPosition(n), weight: n => G.effectiveWeight(n), min: G.LEVER_MIN, max: G.LEVER_MAX });
  assert.ok(set.get('fish') >= 2 && [...set.values()].reduce((t, n) => t + G.totalCreditCostToPosition(n), 0) <= sim.skillCredits.shared);
  const total = [...set.values()].reduce((t, n) => t + G.effectiveWeight(n), 0), share = id => G.effectiveWeight(set.get(id)) / total;
  const fish = way('skills:fish');
  assert.equal(fish.part, 'skilling:skills');
  near(fish.offers['skill:fish'], rowChance(share('fish'), 2, 0));
  near(fish.offers['skill:mine'], rowChance(share('mine'), 2, 0));
  near(way('slay:fish').offers['skill:fish'], share('fish'));
  assert.ok(fish.offers['skill:fish'] > 1.5 * way('skills').offers['skill:fish']);
  near(way('skills').offers['skill:fish'], way('skills', asSet).offers['skill:fish']); // (the way with the levers as they are set stays)
  near(q.rerolls.find(r => r.id === 'skills:fish').offers['skill:fish'], rowChance(share('fish'), 2, 0));
  // a mob has the share the Slay pool's credits can give it: of a new account's 10, a pip up and a pip down of another
  const master = sim.queue.master, mobs = sim.queue.mobWeights(master).filter(m => m.level <= sim.account.skills.slay.level), mob = mobs[0].taskId;
  const pips = leverFocus({ positions: new Map(mobs.map(m => [m.taskId, 0])), target: mob, budget: sim.skillCredits.own.slay, cost: n => G.individualCreditCostToPosition(Math.abs(n)), weight: n => G.effectiveWeight(n), min: G.LEVER_MIN, max: G.LEVER_MAX });
  const best = G.effectiveWeight(pips.get(mob)) / [...pips.values()].reduce((t, n) => t + G.effectiveWeight(n), 0);
  const inner = (id, of = q) => of.within.find(w => w.id === id);
  near(inner('mob@' + master + ':' + mob).offers['mob:' + mob], best);
  assert.ok(mobs.length > 1 && best > inner('mob@' + master).offers['mob:' + mob] && inner('mob@' + master + ':' + mob, asSet) === undefined);
  // an activity likewise within its skill: the second fish, as on the day it is reached, with the Fish pool's 10
  // credits: a pip up and a pip down of the other, 12.5 of 20.5
  const second = sim.queue.rollWeights().activities.get('fish').filter(a => a.level > 1).sort((a, b) => a.level - b.level)[0];
  near(inner('fish:' + second.key.slice(5)).offers[second.key], 12.5 / 20.5);
  near(inner('fish').offers[second.key], 0.5);
  // the levers shorten a plan the queue holds back
  const cape = 'capes/fish/trimmed';
  const bent = planOf(g, data, sim, { only: [cape] }), held = planOf(g, data, sim, { only: [cape], levers: false });
  assert.ok(bent.hours < held.hours * 0.9, bent.hours + ' against ' + held.hours);
});

test('the planner solves the plan again only when an activity is newly reached or a number of tasks has been done since', () => {
  const activities = new Map([['fish/raw_shrimp', { skill: 'fish', level: 1 }], ['fish/raw_perch', { skill: 'fish', level: 10 }]]);
  const sim = { account: { skills: { fish: { level: 1 } } }, log: { world: { activities } }, tasksDone: { fish: 0, slay: 0 } };
  let solved = 0;
  const plan = planner(s => ({ n: ++solved, of: s }), { every: 3 });
  assert.deepEqual([plan(sim).n, plan(sim).n, plan(sim).of === sim], [1, 1, true]);
  sim.account.skills.fish.level = 9; sim.tasksDone.fish = 2;
  assert.equal(plan(sim).n, 1); // a level that reaches nothing new, two tasks
  sim.account.skills.fish.level = 10;
  assert.equal(plan(sim).n, 2); // the perch is reached
  sim.tasksDone.slay = 2;
  assert.equal(plan(sim).n, 2);
  sim.tasksDone.fish = 3;
  assert.equal(plan(sim).n, 3); // three tasks since the last solve
  // and when what the caller says the plan hangs on has changed
  let worn = 'bare';
  const geared = planner(s => ({ n: ++solved }), { every: 99, stamp: () => worn });
  assert.deepEqual([geared(sim).n, geared(sim).n], [4, 4]);
  worn = 'dagger';
  assert.equal(geared(sim).n, 5);
});

test('the planner keeps its last plan when a solve fails, and says how often; with no plan yet the failure is the caller\'s', () => {
  const activities = new Map([['fish/raw_shrimp', { skill: 'fish', level: 1 }]]);
  const sim = { account: { skills: { fish: { level: 1 } } }, log: { world: { activities } }, tasksDone: { fish: 0 } };
  let fail = true;
  const plan = planner(() => { if (fail) throw new Error('lp: the simplex did not finish'); return { n: 1 }; }, { every: 1 });
  assert.throws(() => plan(sim), /simplex/);
  fail = false;
  assert.equal(plan(sim).n, 1);
  fail = true; sim.tasksDone.fish = 1;
  assert.equal(plan(sim).n, 1);
  assert.equal(plan.failed, 1);
  // it is tried again at the next task, not at every look
  assert.equal(plan(sim).n, 1);
  assert.equal(plan.failed, 1);
});

test('real game: an account\'s own fights and food in its rates: the odds against each mob it can be sent to, the mobs it beats at their own time and HP, what its food heals', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), rates = currentRates(g, data, sim);
  // a new account can be sent to the three slimes of Slay 1 and, unarmed, wins only by eating through the fight: minutes and several times its HP a kill
  assert.deepEqual(Object.keys(rates.fights).sort(), ['feeble_acid_slime', 'feeble_frost_slime', 'feeble_rage_slime']);
  assert.deepEqual(Object.keys(rates.mobs).sort(), ['feeble_acid_slime', 'feeble_frost_slime', 'feeble_rage_slime']);
  assert.ok(rates.mobs.feeble_rage_slime.seconds > 200 && rates.mobs.feeble_rage_slime.taken > 2 * sim.vitals.hp, JSON.stringify(rates.mobs.feeble_rage_slime));
  assert.equal(rates.food['cook/shrimp'].heal, 6);
  assert.equal(rates.hp, sim.vitals.hp);
  // with a Copper Dagger a kill is several times quicker, and has its own time and HP in the plan; food at hand is HP at hand
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger'); sim.items.set('shrimp', 10);
  const armed = currentRates(g, data, sim), rage = armed.mobs.feeble_rage_slime;
  assert.ok(armed.fights.feeble_rage_slime.killed > 0.95 && rage.seconds > 20 && rage.seconds < 90 && rage.taken > 3, JSON.stringify(rage));
  assert.equal(armed.hp, sim.vitals.hp + 10 * 6);
  const plan = planOf(g, data, sim), kill = plan.model.columns.find(c => c.id === 'kill:feeble_rage_slime');
  // the kill eats the food the fight was played on, by its bites (the HP at hand is no food made)
  assert.ok(rage.food.shrimp > 0 && rage.food.shrimp * 6 >= rage.taken * 0.5, JSON.stringify(rage));
  // (by a meal: the fight fed in full, or with the HP skilling gives back not fed)
  const fedWay = plan.model.columns.find(c => c.id === 'feed:feeble_rage_slime:0');
  assert.ok(kill.hours * 3600 >= rage.seconds && kill.uses['meal:feeble_rage_slime'] >= 1 && fedWay.uses['food:shrimp'] >= rage.food.shrimp - 1e-9 && kill.uses.hp === undefined, JSON.stringify([kill.hours * 3600, kill.uses, fedWay.uses]));
  // the shrimps held are food at hand
  assert.equal(plan.model.resources['food:shrimp'].free, 10);
  // a kill on its task pays the loot rolls the simulator plays (one by rule slay.taskLoot, and no
  // Chaos master's doubling under the Feeble master), not the floor's four
  assert.ok(kill.makes['lootRoll:feeble_rage_slime'] >= 1 && kill.makes['lootRoll:feeble_rage_slime'] < 1.1, kill.makes['lootRoll:feeble_rage_slime']);
  const cook = plan.model.columns.find(c => c.id === 'do:cook/shrimp');
  assert.ok(cook.makes['food:shrimp'] > 0, JSON.stringify(cook.makes['food:shrimp']));
  // and the food takes its raw: a shrimp cooked is a raw shrimp fished first
  assert.ok(cook.uses['gathered:raw_shrimp'] > 0, JSON.stringify(cook.uses));
});

test('real game: the route policy of a new account goes for its first weapon: the ore and the bars it is made of are worth a share of the lantern behind it', { skip }, async () => {
  const { routePolicy } = await import('../src/solver/policy/route.js');
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const policy = routePolicy(g, data, { only: ['feeble/feeble_rage_slime/enchanted_lantern_t1'] }), plan = policy.plans(sim);
  assert.deepEqual(plan.goal.uses, [{ itemId: 'copper_bar', qty: 10 }]);
  assert.deepEqual(plan.goals.map(x => [x.resource, x.upTo]), [['action:smith/copper_bar', 10], ['gathered:copper_ore', 10]]);
  assert.ok(plan.goals[0].perUnit * 10 > 0.01 * plan.hours);
  assert.ok(plan.bonus.get('lootRoll:feeble_rage_slime') > 0);
  // with the bars at hand the weapon is made and worn at the next choice, and the plan is solved anew for the armed account
  sim.items.set('copper_bar', 10);
  sim.queue.fill();
  policy.choose(sim);
  assert.equal(sim.d.equipmentLoadouts[sim.loadout].mainhand, plan.goal.item);
  const armed = policy.plans(sim);
  assert.ok(armed !== plan && armed.goal === null && Object.keys(armed.rates.mobs).length === 3);
  assert.ok(armed.bonus.get('food:shrimp') > 0, JSON.stringify([...armed.bonus]));
  // the HP at hand is read anew at every look, whenever the plan was solved
  sim.items.set('shrimp', 7);
  assert.equal(policy.plans(sim).rates.hp, sim.vitals.hp + 7 * 6);
  // and less what a slay task under way is expected to cost: the next task is chosen as this one starts
  sim.task = { kind: 'slay', taskId: 'feeble_rage_slime', quantity: 3, lucky: false };
  const left = policy.plans(sim);
  near(left.rates.hp, sim.vitals.hp + 7 * 6 - 3 * left.rates.mobs.feeble_rage_slime.taken);
  // food is worth making only up to what the lantern's kills are expected to eat of it, less the food at hand
  sim.task = null;
  const asked = policy.plans(sim).caps.get('food:shrimp');
  assert.ok(asked > 150, asked);
  sim.items.set('shrimp', 17);
  near(policy.plans(sim).caps.get('food:shrimp'), asked - 10);
  sim.items.set('raw_shrimp', 5);
  const raw = policy.plans(sim).caps.get('gathered:raw_shrimp');
  sim.items.set('raw_shrimp', 0);
  near(policy.plans(sim).caps.get('gathered:raw_shrimp'), raw + 5);
});

test('real game: the plan of one entry alone is what it takes to get it now at the account\'s own rates: the lantern\'s kills, the food they eat, the fish the food is made of', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const plan = planOf(g, data, sim, { only: [lantern] });
  assert.deepEqual(plan.entries.covered, [lantern]);
  // 1 in 500 a loot roll, one roll a kill (and two on the re-kill of a corrupted mob): just under 500 kills
  const kill = plan.model.columns.find(c => c.id === 'kill:feeble_rage_slime'), kills = plan.x.get('kill:feeble_rage_slime') + (plan.x.get('luckykill:feeble_rage_slime') || 0);
  near(kills, 500 / kill.makes['lootRoll:feeble_rage_slime'], 1e-6);
  // the HP they cost, less the HP at hand, is cooked, and what is cooked is fished: hours of fighting and hours of food
  const cooked = [...plan.x].filter(([id]) => /^(do|lucky):cook\//.test(id)).reduce((t, [, n]) => t + n, 0);
  assert.ok(cooked > 100, cooked);
  const fight = kills * kill.hours;
  // (with the walks to its tasks and the tasks done while the rows offer no Rage Slime)
  assert.ok(plan.hours > fight * 1.2 && plan.hours < fight * 8, plan.hours + ' hours, ' + fight + ' of them fights');
  assert.ok(plan.hours > 5 && plan.hours < 80, plan.hours);
  // nothing of it uses what the account has not reached: no fish above its level, no mob it does not beat
  for (const [id, n] of plan.x) if (n > 1e-9 && /^(do|lucky):(fish|cook)\//.test(id)) assert.ok(/shrimp/.test(id), id);
  // what is still at the floor's best-ever figures is left out: a Fortress banner cannot be had this way yet
  assert.throws(() => planOf(g, data, sim, { only: ['raid_gauntlet/gauntlet_banner_t1'] }), /cannot be had/);
  // an unarmed new account wins its fights only by eating through them: the lantern can be had, at several times the hours
  const bare = planOf(g, data, gameSim(g, data, { seed: 1 }), { only: [lantern] });
  assert.ok(bare.hours > 4 * plan.hours, bare.hours + ' unarmed against ' + plan.hours);
});

test('real game: fights are counted with the food eaten in them, as the simulator plays a slay task: a mob that takes more HP in a life than the account has is beaten when auto-eat keeps up', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.account.addXp('slay', data.xpTable[8] - sim.account.skills.slay.xp);
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const spark = fightsOf(g, data, sim).feeble_spark_slime, maxHp = sim.d.getEffectiveMaxHP();
  // a life of the Spark Slime costs a new account more HP than it has: only the shrimp eaten in the fight carry it through
  assert.ok(spark.taken > maxHp, spark.taken + ' HP a life of ' + maxHp);
  assert.ok(spark.eaten > maxHp / 2 && spark.eaten <= spark.taken + 1e-9, 'eaten ' + spark.eaten);
  assert.ok(spark.killed >= BEATEN, 'killed ' + spark.killed);
  // so it is a mob the account beats, in the plan at its own time and HP; the HP is food to make
  const rates = currentRates(g, data, sim);
  near(rates.mobs.feeble_spark_slime.taken, spark.taken / spark.killed);
  // unarmed it wins too, by eating: minutes and several times its HP a kill (the simulator's own kills agree)
  const bare = gameSim(g, data, { seed: 1 }), rage = fightsOf(g, data, bare).feeble_rage_slime;
  assert.ok(rage.killed >= BEATEN && rage.seconds > 200 && rage.eaten > 2 * bare.d.getEffectiveMaxHP(), JSON.stringify(rage));
  bare.items.set('shrimp', 1000);
  let seconds = 0, bites = 0;
  for (let i = 0; i < 20; i++) { const k = bare.kill('feeble_rage_slime', { wait: false }); assert.equal(k.killed, true); seconds += k.seconds; bites += k.bites; }
  assert.ok(Math.abs(seconds / 20 - rage.seconds) < 0.25 * rage.seconds, seconds / 20 + ' s a kill against ' + rage.seconds);
  assert.ok(Math.abs(bites * 6 / 20 - rage.eaten) < 0.25 * rage.eaten, bites * 6 / 20 + ' HP eaten a kill against ' + rage.eaten);
});

const levelled = (g, data, seed, level, weapon) => {
  const sim = gameSim(g, data, { seed });
  for (const k of ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend', 'slay']) sim.account.addXp(k, data.xpTable[level] - sim.account.skills[k].xp);
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() });
  sim.items.set(weapon, 1); sim.equip('melee_1', weapon);
  sim.items.set('perch', 500);
  return sim;
};

test('real game: a dungeon the account enters and never clears is a source of Delve XP all the same: a try, a run to the wipe, pays the XP of the damage dealt on the way at its own time and HP', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const before = planOf(g, data, sim, { inputs: true });
  assert.deepEqual([before.rates.raidTries, before.rates.earned.delve, heldReach(before).tries], [{}, false, []]);
  sim.account.addXp('slay', data.xpTable[10] - sim.account.skills.slay.xp); // (the Feeble dungeon can be entered)
  const rates = currentRates(g, data, sim), odds = rates.raidOdds.feeble, own = rates.raidTries.feeble;
  assert.deepEqual([odds.cleared, Object.keys(rates.raids), Object.keys(rates.raidTries)], [0, [], ['feeble']]);
  assert.ok(odds.xp > 0);
  near(own.seconds, odds.seconds); near(own.delve, odds.xp);
  assert.ok(own.hp >= 0);
  // tried with no food too, where it has a food to try on: a host down at the end of a run comes back full
  // (death.hp), so a wipe with nothing eaten costs its time alone. A way of its own, and the plan chooses
  const fed = raidFoods(g, sim).length > 0, bare = (own.ways || []).find(w => w.bare);
  assert.equal(!!bare, fed);
  if (bare) {
    assert.deepEqual([own.ways.length, own.ways[1], bare.food, bare.hp, bare.potions], [2, bare, {}, 0, undefined]);
    assert.ok(Object.keys(own.food).length > 0 && bare.delve > 0 && bare.seconds < own.seconds, JSON.stringify([own, bare]));
  }
  // its plan: Delve XP is earned by tries, and a run of a dungeon it does not clear pays none
  const plan = planOf(g, data, sim, { inputs: true }), col = id => plan.model.columns.find(c => c.id === id);
  assert.equal(plan.rates.earned.delve, true);
  near(col('try:feeble').hours * 3600, own.seconds); near(col('try:feeble').makes['xp:delve'], own.delve);
  assert.deepEqual([col('run:feeble').makes['xp:delve'], col('run:ancient').makes['xp:delve']], [undefined, undefined]);
  if (bare) { near(col('try:feeble~bare').hours * 3600, bare.seconds); near(col('try:feeble~bare').makes['xp:delve'], bare.delve); assert.equal(col('try:feeble~bare').uses, undefined); }
  assert.ok((plan.x.get('try:feeble') || 0) + (plan.x.get('try:feeble~bare') || 0) > 0 && plan.entries.covered.includes('capes/delve/trimmed'));
  assert.deepEqual(heldReach(plan).tries, ['feeble']);
  // held to the reach of the plan before it could enter (the builder's measure): the floor's figures keep their XP
  const held = planOf(g, data, sim, { inputs: true, reach: heldReach(before) });
  assert.equal(held.rates.earned.delve, false);
  assert.ok(held.model.columns.find(c => c.id === 'run:ancient').makes['xp:delve'] > 0 && held.hours < plan.hours - 1, held.hours + ' against ' + plan.hours);
  near(planOf(g, data, sim, { inputs: true, reach: heldReach(plan) }).hours, plan.hours);
  // a dungeon it clears has no tries beside its clears (their XP is in the clears' figures, failed tries and all)
  const fighter = levelled(g, data, 1, 70, 'platinum_dagger'), strong = currentRates(g, data, fighter);
  assert.ok(strong.raids.feeble && !strong.raidTries.feeble);
  // held to a reach that had its tries (the step before it first cleared the dungeon): Delve XP is still earned, now by
  // its clears, and the floor's runs pay none; held to a reach that had neither, the floor's figures keep their XP
  const mobs = Object.keys(strong.mobs), earned = reach => planInput(g, data, fighter, { inputs: true, reach }).rates.earned.delve;
  assert.deepEqual([earned({ mobs, raids: [], tries: ['feeble'] }), earned({ mobs, raids: [], tries: [] }), earned({ mobs, raids: ['feeble'] })], [true, false, true]);
});

test('real game: the potions an account drinks in its fights have a price: a kill and a clear use up the potion by the attacks it lasts, and the plan makes it at the Brew panel', { skip }, () => {
  const g = game(), data = logData(), sim = levelled(g, data, 1, 70, 'platinum_dagger'), potion = 'skirmish_potion_t0', shell = 'shell_potion_t0';
  const plain = currentRates(g, data, sim), mob = Object.keys(plain.mobs)[0];
  assert.deepEqual([plain.mobs[mob].potions, plain.raids.feeble.potions], [undefined, undefined]);
  drinkAlways(g, sim, potion); drinkAlways(g, sim, shell);
  assert.deepEqual([sim.drinks, sim.d.activePotions.melee.length, sim.d.activePotions.melee[0].potionId, sim.d.activePotions.defensive[0].potionId], [{ melee: potion, defensive: shell }, 1, potion, shell]);
  // a Skirmish Potion lasts 100 attacks (and what Potion Efficiency adds): a kill uses the share its attacks are, the
  // other potion the share the mob's attacks are; a clear what the whole party's attacks spent
  const rates = currentRates(g, data, sim), lasts = Math.floor(100 * g.newTooltips(sim.d)._computePotionEfficiency() + 1e-9), fight = rates.fights[mob], odds = rates.raidOdds.feeble;
  assert.ok(fight.attacks.player > 0 && fight.attacks.mob > 0 && odds.spent.melee > 0 && odds.spent.defensive > 0);
  near(rates.mobs[mob].potions[potion], fight.attacks.player / fight.killed / lasts);
  near(rates.mobs[mob].potions[shell], fight.attacks.mob / fight.killed / lasts);
  near(rates.raids.feeble.potions[potion], odds.spent.melee / lasts / odds.cleared);
  near(rates.raids.feeble.potions[shell], odds.spent.defensive / lasts / odds.cleared);
  assert.ok(rates.mobs[mob].seconds <= plain.mobs[mob].seconds); // (two levels of Strike and Heft more)
  // the plan: the kill takes the potion, the Brew panel makes it of an unfinished one, an ore and a bar, and the answer makes what its fights take
  const plan = planOf(g, data, sim, { inputs: true }), col = id => plan.model.columns.find(c => c.id === id);
  // (a fight fed more than one way takes its potion by the way it is fed, a `feed:` column for each meal of the kill:
  // in a thousand lives this account eats a Shrimp once or so, which a task begun at full HP does without)
  const kill = col('kill:' + mob), meals = kill.uses['meal:' + mob], feeds = plan.model.columns.filter(c => c.id.startsWith('feed:' + mob + ':'));
  if (meals) { assert.ok(feeds.length > 1); for (const c of feeds) near(c.uses['item:' + potion] * meals, rates.mobs[mob].potions[potion] * (1 + (rates.slay.corruption || 0))); }
  else near(kill.uses['item:' + potion], rates.mobs[mob].potions[potion] * (1 + (rates.slay.corruption || 0)));
  const made = col('craft:' + potion);
  assert.deepEqual([made.hours, made.uses, made.makes['item:' + potion], made.makes['xp:brew']], [0, { 'item:unf_skirmish_potion': 1, 'item:copper_ore': 1, 'item:copper_bar': 1 }, 1, 16]);
  assert.ok(col('craft:' + shell) && plan.x.get('craft:' + potion) > 1 && plan.x.get('do:brew/unf_skirmish_potion') > 0, String(plan.x.get('craft:' + potion)));
  // a plan that does not count what things take prices none (its fights are as fast all the same)
  assert.equal(planOf(g, data, sim).model.columns.some(c => c.id === 'craft:' + potion), false);
  // in the Chaos Dungeon too: each kind of run uses what it had spent by its end
  for (const k of ['delve']) sim.account.addXp(k, data.xpTable[20] - sim.account.skills[k].xp);
  sim.book.owned.add(sim.chaosKey);
  const chaos = planInput(g, data, sim, { inputs: true }).input.endless.find(r => r.id === 'chaos').own;
  assert.ok(chaos.length > 1 && chaos.every(o => o.spent.melee > 0 && Math.abs(o.potions[potion] - o.spent.melee / lasts) < 1e-9 && o.potions[shell] > 0), JSON.stringify(chaos.map(o => [o.spent, o.potions])));
  sim.book.owned.delete(sim.chaosKey);
  // the game's own switch (`raidsOnly`): potions in dungeons only. The fights of slay tasks are as without, and take none
  drinkAlways(g, sim, potion, { raidsOnly: true });
  assert.deepEqual(sim.d.combatPotionUse, { combat: false, raid: true });
  const scoped = currentRates(g, data, sim);
  assert.deepEqual([scoped.mobs[mob].potions, scoped.mobs[mob].seconds], [undefined, currentRates(g, data, levelled(g, data, 1, 70, 'platinum_dagger')).mobs[mob].seconds]);
  assert.ok(scoped.raids.feeble.potions[potion] > 0 && scoped.raids.feeble.potions[shell] > 0);
  drinkAlways(g, sim, potion);
  assert.deepEqual(sim.d.combatPotionUse, { combat: true, raid: true });
});

test('real game: an account\'s own dungeon runs in its rates: a dungeon it enters and clears is in the plan at the time and HP of a clear; one it cannot enter or never clears keeps the floor\'s figures', { skip }, () => {
  const g = game(), data = logData(), tablet = 'raid_feeble/dungeon_tablet_t1', glyph = 'raid_feeble/dungeon_glyph_t1';
  // a new account enters no dungeon
  const fresh = currentRates(g, data, gameSim(g, data, { seed: 1 }));
  assert.deepEqual([fresh.raidOdds, fresh.raids], [{}, {}]);
  // a level 70 fighter with a Platinum Dagger clears the Feeble Dungeon, and with no food at all: a dungeon's HP is
  // its own (rule raid.instance), so nothing is owed for the HP a run costs, and the runs on nothing are the
  // cheapest clear. The runs on the food its levels make (shrimp: the perch it holds is not the plan's food and
  // stays out of the dry runs) are a way beside them, and the plan chooses
  const strong = levelled(g, data, 1, 70, 'platinum_dagger'), rates = currentRates(g, data, strong), odds = rates.raidOdds.feeble, own = rates.raids.feeble;
  assert.ok(odds.cleared >= 0.9 && odds.food === null && odds.ways[0] === odds.ways.find(w => w.food === null), JSON.stringify([odds.cleared, odds.food]));
  const tries = 1 / odds.cleared; // (a clear is that many runs: the failed ones count with their time)
  near(own.seconds, odds.seconds * tries);
  assert.deepEqual([own.hp, own.food, Object.keys(odds.used)], [0, {}, []]);
  const plan = planOf(g, data, strong), run = plan.model.columns.find(c => c.id === 'run:feeble');
  near(run.hours * 3600, own.seconds);
  assert.equal(run.uses, undefined);
  // the way on food: a clear uses up the food its runs ate, six HP a shrimp, and nothing for the HP the host ended short by
  const k = odds.ways.findIndex(w => w.food === 'shrimp'), fed = odds.ways[k];
  assert.ok(k > 0 && fed.cleared > 0 && fed.short > 0 && fed.used.shrimp > 0 && fed.cost > odds.cost, JSON.stringify(odds.ways.map(w => [w.food, w.cleared, w.cost])));
  near(own.ways[k].food.shrimp, fed.used.shrimp / fed.cleared);
  near(plan.model.columns.find(c => c.id === 'run:feeble~' + k).uses['food:shrimp'], own.ways[k].food.shrimp);
  // Delve XP has a price: a clear pays what the dry runs pay (the host's damage by the dungeon's rate, and the
  // clear's XP), failed tries and all; a dungeon not cleared yet pays the most a clear can, all its mobs' HP dealt
  // by the host, as everything out of reach is counted at its best
  near(own.delve, odds.xp / odds.cleared);
  near(run.makes['xp:delve'], own.delve);
  assert.equal(plan.model.resources['xp:delve'].closed, true);
  assert.ok(plan.entries.covered.includes('capes/delve/trimmed'));
  // XP is earned on what the account does itself: once it clears a dungeon, one it does not clear pays its runs and
  // no Delve XP; and once it beats a mob, a kill of one it does not beat pays its rolls and no XP or damage
  assert.equal(plan.model.columns.find(c => c.id === 'run:ancient').makes['xp:delve'], undefined);
  for (const c of plan.model.columns.filter(c => /^(lucky)?kill:/.test(c.id))) {
    const paid = Object.keys(c.makes).some(k => /^xp:(slay|spirit)$|^damage$/.test(k)); // (the thank-you reward's gold and Alms XP come by the hour)
    assert.equal(paid, !!plan.rates.mobs[c.id.split(':')[1]], c.id);
  }
  assert.ok(plan.model.columns.some(c => /^kill:/.test(c.id) && !plan.rates.mobs[c.id.split(':')[1]]));
  // its damage is what its kills deal: no hour of hitting at the top damage rate, and a point of it pays what the
  // simulator pays on a task that is not Lucky (in whichever style: it is taken to fight as well in another)
  assert.equal(plan.model.columns.some(c => c.id === 'fight'), false);
  near(plan.model.columns.find(c => c.id === 'train:strike').makes['xp:strike'], g.G.COMBAT_XP_CHOSEN_MULTIPLIER * (1 + plan.rates.xpBonus('strike')));
  assert.deepEqual(plan.model.columns.filter(c => /^train:/.test(c.id)).map(c => c.id.slice(6)).sort(), [...new Set(Object.values(g.G.COMBAT_STYLE_MAP).flatMap(m => [m.accSkill, m.strSkill]))].sort());
  // what of the answer is still at the floor's figures, by column: the rolls of mobs it does not beat, the runs of
  // dungeons it does not clear, the Fortress waves its runs do not reach; nothing it does itself
  const far = farHours(plan.model.columns, plan.x, plan.rates), ancient = plan.model.columns.find(c => c.id === 'run:ancient');
  assert.ok(plan.x.get('run:ancient') > 1);
  near(far.by['run:ancient'], plan.x.get('run:ancient') * ancient.hours);
  assert.deepEqual(Object.keys(far.by).filter(id => plan.rates.mobs[id.split(':')[1]] || id === 'run:feeble' || /^(do|lucky|scrap):/.test(id)), []);
  assert.ok(Object.keys(far.by).some(id => /^kill:/.test(id)));
  near(far.hours, Object.values(far.by).reduce((t, h) => t + h, 0));
  assert.ok(far.hours > 0 && far.hours < 0.5 * plan.hours, far.hours + ' of ' + plan.hours);
  // an account that clears no dungeon has no source of Delve XP of its own: its plan keeps the most a clear can pay
  const newcomer = gameSim(g, data, { seed: 1 }), none = planOf(g, data, newcomer);
  assert.deepEqual(none.rates.raids, {});
  near(none.model.columns.find(c => c.id === 'run:ancient').makes['xp:delve'], newcomer.raidHp('ancient') * g.G.RAID_DELVE_XP_TIER_MULT.ancient + g.G.RAID_DELVE_COMPLETION_XP.ancient);
  // the odds are kept while nothing they hang on changes: levels, gear, the kinds of food and ammo held
  assert.equal(currentRates(g, data, strong).raidOdds.feeble, odds);
  // the Tablet alone: its 100 clears, on no food (the way that eats nothing is the cheaper): their time and nothing cooked
  const t = planOf(g, data, strong, { only: [tablet] });
  near(t.x.get('run:feeble'), 100);
  const cooked = [...t.x].filter(([id]) => /^(do|lucky):cook\//.test(id)).reduce((sum, [, n]) => sum + n, 0);
  assert.ok(cooked < 1e-6, cooked + ' cooked');
  near(t.hours, 100 * own.seconds / 3600);
  // the Glyph asks a clear under 150 s: one clear in the share of this account's clears that are that fast
  const fast = own.times.filter(s => s < 150).length / own.times.length;
  if (fast > 0) near(planOf(g, data, strong, { only: [glyph] }).x.get('run:feeble'), 1 / fast);
  else assert.throws(() => planOf(g, data, strong, { only: [glyph] }), /cannot be had/);
  // an entry more in the log (the game's combat sums read the share of the log owned): played again
  strong.d.collectionsCount = (strong.d.collectionsCount || 0) + 1;
  const counted = currentRates(g, data, strong).raidOdds.feeble;
  assert.notEqual(counted, odds);
  // a level gained: the odds are played again
  strong.account.addXp('life', data.xpTable[71] - strong.account.skills.life.xp);
  assert.notEqual(currentRates(g, data, strong).raidOdds.feeble, counted);
  // a level 10 fighter with a Copper Dagger enters it and never clears it: the floor's figures stay (six waits of 3 s, no HP), and nothing of it can be had now
  const weak = levelled(g, data, 1, 10, 'copper_dagger'), w = currentRates(g, data, weak);
  assert.equal(w.raidOdds.feeble.cleared, 0);
  assert.deepEqual(w.raids, {});
  const wrun = planOf(g, data, weak).model.columns.find(c => c.id === 'run:feeble');
  near(wrun.hours * 3600, 18);
  assert.equal(wrun.uses, undefined);
  assert.throws(() => planOf(g, data, weak, { only: [tablet] }), /cannot be had/);
});

test('real game: pools in a plan are counted as the simulator plays them: a Fortress hit can land on a rare already owned, and one member alone comes when luck has it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const need = (options, id) => boundModel(planInput(g, data, sim, options).input).needs.find(n => n.id === 'pool:' + id).atLeast;
  const beacon = 'raid_gauntlet/beacon_haste_t1', light = 'chest_d1/enchanted_lantern_d1';
  // the eleven rares of a Fortress band, any of them at each hit (reading fortress.rarePick): 11 x (1 + 1/2 + ... + 1/11) hits
  near(need({}, 'fortress_t1'), 11 * Array.from({ length: 11 }, (_, i) => 1 / (i + 1)).reduce((t, x) => t + x, 0));
  // the 31 tools of the first chest pool, a new one at each hit: 31 hits
  near(need({}, 'chest_d1'), 31);
  // one member alone: the beacon one hit in eleven; the lantern, at half the weight of the 30 others, after 20 of them on average
  near(need({ only: [beacon] }, 'fortress_t1'), 11);
  near(need({ only: [light] }, 'chest_d1'), 1 + 30 / 1.5);
  // `next`: the next new member of its pool, whichever it is: one hit while none is owned
  near(need({ only: [beacon], next: true }, 'fortress_t1'), 1);
  near(need({ only: [light], next: true }, 'chest_d1'), 1);
  // with a rare of the band owned, the next new one takes 11/10 hits, and the ten left 11 x (1 + ... + 1/10)
  sim.book.owned.add('raid_gauntlet/satchel_t1');
  try {
    near(need({ only: [beacon], next: true }, 'fortress_t1'), 1.1);
    near(need({}, 'fortress_t1'), 11 * Array.from({ length: 10 }, (_, i) => 1 / (i + 1)).reduce((t, x) => t + x, 0));
  } finally { sim.book.owned.delete('raid_gauntlet/satchel_t1'); }
});

test('real game: Luck XP is counted in the plan: the XP of Lucky tasks, mirrored, at the account\'s own Lucky chance', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), plan = planOf(g, data, sim);
  assert.equal(plan.model.resources['xp:luck'].closed, true);
  assert.ok(plan.entries.covered.includes('capes/luck/trimmed'));
  // what makes it: the Lucky tasks, which the queue offers at the account's own chance
  const lucky = [...plan.x].filter(([id, n]) => /^lucky(kill)?:/.test(id) && n > 1e-9);
  assert.ok(lucky.length > 0 && lucky.every(([id]) => plan.model.columns.find(c => c.id === id).makes['xp:luck'] > 0));
  // (it has no price of its own where the Lucky tasks the plan takes anyway, for the gold of the Alms cape, pay enough of it)
  const made = lucky.reduce((t, [id, n]) => t + n * plan.model.columns.find(c => c.id === id).makes['xp:luck'], 0);
  assert.ok(made >= 4e8 - (plan.model.resources['xp:luck'].free || 0) - 1 && plan.worth({ makes: { 'xp:luck': 1 } }) >= 0, String(made));
});

test('what a Fortress run makes for the plan: the mean of its dry runs; a wave rolls only while the host holds its share', () => {
  const G = { GAUNTLET_LOOT_MIN_CONTRIB: 0.05, GAUNTLET_RARE_DROP_BASE: 0.001, GAUNTLET_RARE_CAP_L: 2, GAUNTLET_RARE_TIER_START: { t1: 1, t2: 3 } };
  const clears = (...shares) => shares.map((share, i) => ({ wave: i + 1, share }));
  const runs = [{ seconds: 100, waves: 3, deposits: 50, xp: 30, clears: clears(0, 0.2, 0.2) }, { seconds: 60, waves: 2, deposits: 20, xp: 10, clears: clears(0.2, 0.2) }];
  const own = fortressFigures({ G }, { odds: { runs, seconds: 80, xp: 20 } }, { bands: ['t1', 't2'], reach: [2, 3, 4], least: [20, 40, 60] });
  // band t1: 0.001 at wave 1, 0.002 from wave 2 on; the first run's first wave fell before the host had deposited
  near(own.hits.t1, ((0.002 + 0.002) + (0.001 + 0.002)) / 2);
  // band t2 starts at wave 3, which one of the two runs clears: the mean again (the model has a band the cheaper
  // way of these runs and the floor's, so a band barely reached does not stand for the whole of it at that pace)
  near(own.hits.t2, 0.001 / 2);
  assert.deepEqual([own.seconds, own.reach, own.deposits, own.xp], [80, { 2: 1, 3: 0.5, 4: 0 }, { 20: 1, 40: 0.5, 60: 0 }, { fortify: 20 }]);
});

test('what Chaos Dungeon runs make for the plan: a kind of run for each wave it can be reset at and one played to the wipe; a kill rolls each open band; a wave reached, in time or not, by the share of runs', () => {
  const chance = (band, wave) => (band === 'a' ? 0.01 * wave : wave >= 3 ? 0.1 : 0);
  const clears = rows => rows.map(([seconds, kills, xp, bites], i) => ({ wave: i + 1, seconds, kills, xp, bites }));
  const runs = [
    { seconds: 200, xp: 1800, bites: 12, eaten: 1200, clears: clears([[10, 5, 100, 0], [30, 5, 300, 2], [70, 4, 700, 6], [150, 5, 1500, 10]]), fell: { wave: 5, seconds: 200, kills: 2, xp: 1800, bites: 12 } },
    { seconds: 90, xp: 350, bites: 8, eaten: 400, clears: clears([[20, 5, 100, 0], [50, 5, 200, 4]]), fell: { wave: 3, seconds: 90, kills: 1, xp: 350, bites: 8 } },
  ];
  const own = chaosFigures({ runs }, { bands: ['a', 'b'], chance, reach: [2, 4, 6], timed: [{ wave: 2, underMs: 40000 }, { wave: 4, underMs: 100000 }], every: 2 });
  assert.deepEqual(own.map(o => o.as), [2, 4, 'wipe']);
  const [two, four, wipe] = own;
  assert.deepEqual(own.map(o => o.spent), [{}, {}, {}]); // (no potion in effect: no charge spent)
  {
    // the potion charges of a run of each kind: what the run had spent by the wave it is reset at, or by its wipe
    const count = [[2, 6, 14, 30], [4, 10]], drunk = runs.map((r, k) => ({ ...r, spent: { melee: k ? 18 : 40 }, clears: r.clears.map((c, i) => ({ ...c, spent: { melee: count[k][i] } })) }));
    assert.deepEqual(chaosFigures({ runs: drunk }, { bands: ['a'], chance, every: 2 }).map(o => o.spent), [{ melee: 8 }, { melee: 24 }, { melee: 29 }]);
  }
  {
    // runs stopped early (`early`, each with `until`, the wave it was stopped at): more of the same runs' first waves.
    // They count for the kinds reset by then and for no other: one stopped at wave 2 (cleared at 60 s) and one wiped in wave 2
    const early = [{ until: 2, seconds: 60, xp: 400, bites: 4, eaten: 200, clears: clears([[25, 5, 150, 1], [60, 5, 400, 4]]) },
      { until: 2, seconds: 45, xp: 120, bites: 6, eaten: 300, wiped: true, clears: clears([[30, 5, 100, 3]]), fell: { wave: 2, seconds: 45, kills: 2, xp: 120, bites: 6 } }];
    const [e2, e4, eWipe] = chaosFigures({ runs, early }, { bands: ['a', 'b'], chance, reach: [2, 4, 6], timed: [{ wave: 2, underMs: 40000 }, { wave: 4, underMs: 100000 }], every: 2 });
    near(e2.seconds, (30 + 50 + 60 + 45) / 4); near(e2.xp.delve, (300 + 200 + 400 + 120) / 4);
    near(e2.kills.a, (3 * (5 * 0.01 + 5 * 0.02) + 5 * 0.01 + 2 * 0.02) / 4);
    assert.deepEqual(e2.reach, { 2: 0.75, 4: 0, 6: 0, '2<40000': 0.25, '4<100000': 0 });
    near(e2.hp, (1200 * 2 / 12 + 400 * 4 / 8 + 200 + 300) / 4);
    assert.deepEqual([e4, eWipe], [four, wipe]);
  }
  {
    // the HP the host is short of full when a run of a kind ends (`short`): at the wave it is reset at, as its row
    // tells; a run wiped before then, and a run played out, by the run's own (a host that is down comes back full)
    const hurt = runs.map((r, k) => ({ ...r, short: 0, clears: r.clears.map((c, i) => ({ ...c, short: [[30, 50, 70, 90], [20, 60]][k][i] })) }));
    assert.deepEqual(chaosFigures({ runs: hurt }, { bands: ['a'], chance, every: 2 }).map(o => o.short), [(50 + 60) / 2, (90 + 0) / 2, 0]);
    assert.deepEqual(own.map(o => o.short), [0, 0, 0]); // (rows that tell none: nothing owed)
  }
  // reset once wave 2 is cleared: both runs get there; one of them inside the 40 s
  near(two.seconds, 40); near(two.kills.a, 5 * 0.01 + 5 * 0.02); near(two.kills.b, 0); near(two.xp.delve, 250);
  assert.deepEqual(two.reach, { 2: 1, 4: 0, 6: 0, '2<40000': 0.5, '4<100000': 0 });
  near(two.hp, (1200 * 2 / 12 + 400 * 4 / 8) / 2); // the HP its food heals: the run's, by the bites so far
  {
    // the food the runs ate (`food`: the item the runs were played on, `used` of it by each run): a kind's by the bites so far
    const fed = chaosFigures({ food: 'crab', runs: runs.map((r, k) => ({ ...r, used: { crab: k ? 6 : 9, arrow: 50 } })) }, { bands: ['a'], chance, every: 2 });
    near(fed[0].food.crab, (9 * 2 / 12 + 6 * 4 / 8) / 2); near(fed[2].food.crab, 7.5);
    assert.deepEqual(Object.keys(fed[0].food), ['crab']);
    assert.equal(two.food, undefined); // (runs played on no named food: none told)
  }
  // reset at wave 4: one run gets there (in 150 s: too late for 100 s), the other is wiped in wave 3 and is over then, with the kill it made there
  near(four.seconds, (150 + 90) / 2);
  near(four.kills.a, ((0.05 + 0.1 + 4 * 0.03 + 5 * 0.04) + (0.05 + 0.1 + 1 * 0.03)) / 2); near(four.kills.b, ((4 + 5) * 0.1 + 0.1) / 2);
  near(four.xp.delve, (1500 + 350) / 2); near(four.hp, (1000 + 400) / 2);
  assert.deepEqual(four.reach, { 2: 1, 4: 0.5, 6: 0, '2<40000': 0.5, '4<100000': 0 });
  // played to the wipe: the wave each run fell in counts with the kills made in it
  near(wipe.seconds, 145); near(wipe.kills.a, ((0.47 + 2 * 0.05) + 0.18) / 2); near(wipe.kills.b, (1.1 + 0.1) / 2); near(wipe.xp.delve, (1800 + 350) / 2); near(wipe.hp, 800);
  assert.deepEqual(wipe.reach, four.reach);
});

test('real game: an account\'s own Chaos Dungeon runs in its plan: none before it can enter; then its dry runs to the wipe, a kind of run for each wave to reset at with the kills of each band on the ramp, the waves reached and its Delve XP', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  assert.equal(chaosOf(g, data, sim), null); // level 1
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[50] - sim.account.skills[k].xp);
  sim.items.set('titanium_dagger', 1); sim.equip(sim.loadout, 'titanium_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  assert.equal(chaosOf(g, data, sim), null); // the levels, but not the first dungeon's Tablet
  assert.equal(planOf(g, data, sim, { only: ['skilling_gather/fish/raw_shrimp'] }).model.columns.some(c => c.id.startsWith('run:chaos')), false);
  assert.equal(sim.chaosKey, 'raid_feeble/dungeon_tablet_t1'); // (the Tablet of a hundred Feeble clears)
  sim.book.owned.add(sim.chaosKey);
  const c = chaosOf(g, data, sim);
  assert.ok(c.runs.length >= 6 && c.runs.every(r => r.wiped && r.clears.length >= 10 && r.fell.wave === r.clears.length + 1 && r.eaten > 0), JSON.stringify(c.runs.map(r => r.clears.length)));
  assert.equal(chaosOf(g, data, sim), c); // kept while nothing it hangs on changes
  const deep = Math.max(...c.runs.map(r => r.clears.length)), n = c.runs.length;
  const plan = planOf(g, data, sim);
  assert.equal(plan.rates.chaos, c);
  // the run played out: its mean time, the hits its kills expect of band t1 (open from wave 1), its Delve XP, the HP its food heals
  const wipe = plan.model.columns.find(x => x.id === 'run:chaos~wipe');
  near(wipe.hours * 3600, c.runs.reduce((t, r) => t + r.seconds, 0) / n);
  near(wipe.makes['xp:delve'], c.runs.reduce((t, r) => t + r.xp, 0) / n);
  assert.ok(wipe.makes['kill:chaos/t1'] > 0 && wipe.makes['reach:chaos/20'] === 1 && Object.values(wipe.uses)[0] > 0, JSON.stringify([wipe.makes, wipe.uses]));
  // one reset at wave 10: shorter, fewer hits; and none past the deepest wave
  const ten = plan.model.columns.find(x => x.id === 'run:chaos~10');
  assert.ok(ten.hours < wipe.hours && ten.makes['kill:chaos/t1'] < wipe.makes['kill:chaos/t1'] && ten.makes['reach:chaos/20'] === undefined);
  assert.equal(plan.model.columns.some(x => x.id === 'run:chaos~' + (Math.floor(deep / 10) * 10 + 10)), false);
  // a band is the account's own (`sole`) where nearly all its runs clear the wave before the band opens: its hits
  // come from its own runs alone. A band it does not reach so, and a wave no run reaches, are at the floor's figure
  const own = plan.model.columns, far = own.find(x => x.id === 'run:chaos@140'), sole = ['t1', 't2', 't3', 't4', 't5', 'c', 'c7'].filter(b => c.runs.filter(r => r.clears.length >= { t1: 0, t2: 20, t3: 40, t4: 60, t5: 80, c: 100, c7: 120 }[b]).length >= BEATEN * n);
  assert.ok(sole.includes('t1') && !sole.includes('c7'), String(sole));
  assert.equal(wipe.makes['kill:chaos/c7'], undefined);
  assert.ok(far.makes['kill:chaos/c7'] > 0 && far.makes['reach:chaos/140'] === 1 && far.makes['kill:chaos/t1'] === undefined, JSON.stringify(far.makes));
  assert.deepEqual(sim.log.entries.filter(e => e.id.startsWith('raid_chaos/') && !plan.entries.covered.includes(e.id)), []);
  // one entry alone: a special of band t1 and the Tablet of wave 20 can be had now by its own runs, a Chaos tool (band c7) and the Tablet of wave 140 cannot
  const one = planOf(g, data, sim, { only: ['raid_chaos/dual_wield_t1'] });
  assert.ok([...one.x].some(([id, v]) => id.startsWith('run:chaos~') && v > 0) && !one.model.columns.some(x => x.id.startsWith('run:chaos@')));
  assert.ok(planOf(g, data, sim, { only: ['raid_chaos/chaos_tablet_feeble'] }).hours > 0);
  assert.throws(() => planOf(g, data, sim, { only: ['raid_chaos/enchanted_salve_c'] }), /cannot be had/);
  assert.throws(() => planOf(g, data, sim, { only: ['raid_chaos/chaos_tablet_apex'] }), /cannot be had/);
  // a Glyph: by the share of runs that clear its wave in time; with none in time it cannot be had now
  const glyph = sim.log.entries.find(e => e.id === 'raid_chaos/chaos_glyph_feeble').need.ways[0].feat, share = c.runs.filter(r => r.clears[glyph.wave - 1] && r.clears[glyph.wave - 1].seconds * 1000 < glyph.underMs).length / n;
  if (share > 0) near(wipe.makes['reach:chaos/' + glyph.wave + '<' + glyph.underMs], share);
  else assert.throws(() => planOf(g, data, sim, { only: ['raid_chaos/chaos_glyph_feeble'] }), /cannot be had/);
  // held to the reach of a plan that did not play it (the builder's measure): no Chaos run of its own
  // held to the reach of a plan before (the builder's measure): a band that plan did not have as its own is still had the cheaper way
  const reach = heldReach(plan), soleOf = r => planInput(g, data, sim, { reach: r }).input.endless.find(x => x.id === 'chaos').sole;
  assert.deepEqual(reach, { mobs: Object.keys(plan.rates.mobs), raids: [...Object.keys(plan.rates.raids), 'chaos'], bands: sole, tries: Object.keys(plan.rates.raidTries), styles: ['melee'] });
  assert.deepEqual(plan.model.columns.find(x => x.id === 'run:chaos@140').makes['kill:chaos/' + sole.at(-1)], undefined);
  assert.deepEqual([soleOf(reach), soleOf({ ...reach, bands: ['t1'] }), soleOf({ mobs: reach.mobs, raids: reach.raids })], [sole, ['t1'], []]);
});

test('real game: the Chaos Dungeon\'s runs on each food worth carrying, the plan choosing among them: an account whose best food is a rare by-catch is not held to it', { skip }, () => {
  // Cook 60 cooks manta, Fish 57 does not fish it: raw manta comes as a rare row of another catch alone
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[k === 'cook' ? 60 : k === 'fish' ? 57 : 55] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves', 'belt']) { sim.items.set('titanium_' + piece, 1); sim.equip(sim.loadout, 'titanium_' + piece); }
  sim.book.owned.add(sim.chaosKey);
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const foods = raidFoods(g, sim), c = chaosOf(g, data, sim), healing = id => sim.d.itemsData[id].healHP > 0;
  assert.ok(foods.length > 1 && foods[0].id === 'manta' && foods[0].seconds > 20 * foods[1].seconds, JSON.stringify(foods));
  // a way for each food, the one that heals most first (`runs` and `food` are its own); each way's runs eat its food alone
  assert.deepEqual(c.ways.map(w => w.food), foods.map(f => f.id));
  assert.deepEqual([c.runs, c.food], [c.ways[0].runs, 'manta']);
  for (const w of c.ways) assert.ok(w.runs.length === c.runs.length && w.runs.every(r => r.eaten > 0 && Object.keys(r.used).filter(healing).every(id => id === w.food)), w.food);
  // more runs of the first waves alone: 60 runs in all reach wave 20 and 200 wave 10, each stopped there unless wiped before
  for (const w of c.ways) {
    assert.deepEqual([w.runs.length, w.early.filter(r => r.until === 20).length, w.early.filter(r => r.until === 10).length], [10, 50, 140], w.food);
    assert.ok(w.early.every(r => (r.wiped ? r.clears.length < r.until : r.clears.length === r.until) && r.eaten >= 0), w.food);
  }
  // the plan of a Chaos special: a kind of run for each food and wave, each using its own food
  const e = sim.log.entries.find(e => (e.need.ways || []).some(w => w.from.of === 'kill' && w.from.raid === c.raid && w.from.band === 't1'));
  const plan = planOf(g, data, sim, { only: [e.id], inputs: true, trades: 'sell' }), column = id => plan.model.columns.find(x => x.id === id);
  assert.deepEqual(Object.keys(column('run:chaos~wipe').uses).filter(k => k.startsWith('item:')), ['item:manta']);
  for (const f of foods.slice(1)) assert.deepEqual(Object.keys(column('run:chaos~wipe#' + f.id).uses).filter(k => k.startsWith('item:')), ['item:' + f.id]);
  // a run reset at a wave owes the food that brings the host back to full HP before the next (`short`, less the Food
  // Saver's free bites), on top of what it ate
  {
    const way = c.ways[1], ten = chaosFigures({ food: way.food, runs: way.runs, early: way.early }, { bands: [], chance: () => 0 })[0];
    assert.ok(ten.as === 10 && ten.short > 0, JSON.stringify([ten.as, ten.short]));
    near(column('run:chaos~10#' + way.food).uses['item:' + way.food], ten.food[way.food]); // (nothing owed for the HP it is short by: raid.instance)
  }
  // most of its runs are on the foods it fishes itself (manta only as far as the by-catch of that fishing gives it):
  // a fraction of the hours of the runs held to manta (233 h)
  const run = [...plan.x].filter(([id, n]) => id.startsWith('run:chaos~') && n > 1e-9), on = of => run.filter(([id]) => id.includes('#') === of).reduce((t, [, n]) => t + n, 0);
  assert.ok(on(true) > 10 * on(false), JSON.stringify(run));
  assert.ok(plan.hours < 100, String(plan.hours));
});

test('real game: a recipe that asks for a Chaos Dungeon component has the account\'s own Chaos runs in its plan, and the component by the hit of its band', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[99] - sim.account.skills[k].xp);
  sim.items.set('starfallen_dagger', 1); sim.equip(sim.loadout, 'starfallen_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  sim.book.owned.add(sim.chaosKey);
  const step = crafts => planInput(g, data, sim, { inputs: true, now: true, only: [], crafts });
  // a recipe that asks nothing of the Chaos Dungeon: its runs are not played for a step
  const bar = step(['chaos_bar']);
  assert.deepEqual([bar.rates.chaos, Object.keys(bar.input.leaves)], [undefined, ['gathered:starfallen_ore']]);
  // the Chaos dagger: a Chaos blade is a third of the fifth of band c's rate
  const dagger = step(['chaos_starfallen_dagger']);
  assert.ok(dagger.rates.chaos && dagger.rates.chaos.runs.length > 0);
  near(dagger.input.leaves['kill:chaos/c'].chaos_blade, 0.2 / 3);
  assert.ok(dagger.input.crafts.some(c => c.id === 'chaos_bar') && dagger.input.drops && Object.values(dagger.input.drops).some(d => d.chaos_gem > 0));
});

test('real game: an account\'s own Fortress runs in its plan: the party that pays the most Fortify XP a second, a run at its mean time with the rare rolls, waves, deposits and Fortify XP of its dry runs; the waves they do not reach keep the floor\'s figures, a band is had the cheaper way', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  const f = fortressOf(g, data, sim);
  // a party of five among the roles open to the account, and its dry runs
  assert.equal([f.party.you, ...f.party.clones].filter(r => G.GAUNTLET_ROLES[r]).length, 5);
  assert.ok(f.odds.runs.length >= 3 && f.odds.runs.every(r => r.waves >= 1 && r.waves < 20), JSON.stringify(f.odds.runs.map(r => r.waves)));
  assert.equal(fortressOf(g, data, sim), f); // kept while nothing it hangs on changes
  // the run in the plan: its mean time; of band t1 the hits its cleared waves expect on the ramp, while the host
  // holds over a twentieth of the deposits; no wave 20, so no Banner and nothing of band t2; its Fortify XP
  const plan = planOf(g, data, sim), run = plan.model.columns.find(c => c.id === 'run:gauntlet'), n = f.odds.runs.length;
  near(run.hours * 3600, f.odds.seconds);
  const hits = f.odds.runs.reduce((t, r) => t + r.clears.reduce((u, c) => u + (c.share > G.GAUNTLET_LOOT_MIN_CONTRIB ? G.GAUNTLET_RARE_DROP_BASE * c.wave : 0), 0), 0) / n;
  near(run.makes['wave:gauntlet/t1'], hits);
  assert.deepEqual([run.makes['wave:gauntlet/t2'], run.makes['reach:gauntlet/20']], [undefined, undefined]);
  near(run.makes['xp:fortify'], f.odds.xp);
  assert.equal(plan.model.resources['xp:fortify'].closed, true);
  assert.equal(plan.rates.fortress, f);
  // what its runs do not reach is still at the floor's figures: a run on the clock to wave 40 brings band t2 and
  // the Banners; and band t1 too, which the plan has the cheaper way of the two
  const far = plan.model.columns.find(c => c.id === 'run:gauntlet@40');
  assert.ok(far.makes['wave:gauntlet/t2'] > 0 && far.makes['reach:gauntlet/20'] === 1 && far.makes['wave:gauntlet/t1'] > 0, JSON.stringify(far.makes));
  // one entry alone: a rare of band t1 can be had now by its own runs, a Banner cannot
  const one = planOf(g, data, sim, { only: ['raid_gauntlet/beacon_haste_t1'] });
  assert.ok(one.x.get('run:gauntlet') > 0 && !one.model.columns.some(c => c.id.startsWith('run:gauntlet@') || c.id === 'more:gauntlet'));
  assert.throws(() => planOf(g, data, sim, { only: ['raid_gauntlet/gauntlet_banner_t1'] }), /cannot be had/);
  // an entry that has nothing to do with the Fortress is planned without playing it
  assert.equal(planOf(g, data, sim, { only: ['skilling_gather/fish/raw_shrimp'] }).model.columns.some(c => c.id === 'run:gauntlet'), false);
  // a level that changes a role's rates: the runs are played again
  const fish = sim.account.skills.fish, cook = sim.account.skills.cook, was = [{ ...fish }, { ...cook }];
  Object.assign(fish, { level: 10, xp: data.xpTable[10] }); Object.assign(cook, { level: 10, xp: data.xpTable[10] });
  const grown = fortressOf(g, data, sim);
  assert.ok(grown !== f && grown.tiers.fish === 1 && grown.odds.xp / grown.odds.seconds > f.odds.xp / f.odds.seconds);
  // and back: the same account has the same runs again, whatever was looked at in between
  Object.assign(fish, was[0]); Object.assign(cook, was[1]);
  assert.equal(fortressOf(g, data, sim), f);
  // another account that is the same in all of that, and holds the same things, is not searched again: its party
  // is the one found (the search is the same play on the same luck), and only its own runs are played
  const counted = other => { let n = 0; const play = other.fortress; other.fortress = (...a) => { n++; return play(...a); }; const o = fortressOf(g, data, other); return { n, o }; };
  const twin = counted(gameSim(g, data, { seed: 2 }));
  assert.deepEqual([twin.o.party, twin.o.odds.xp], [f.party, f.odds.xp]);
  assert.ok(twin.n <= 2 * f.odds.runs.length, String(twin.n)); // (a run is entered and played)
  // one that holds something else is searched on its own
  const fed = gameSim(g, data, { seed: 1 }); fed.items.set('shrimp', 50);
  assert.ok(counted(fed).n > 6 * f.odds.runs.length);
});

test('real game: the host\'s change of role in a Fortress run: looked for once for a set of tiers (one role, then another from a share of the run\'s time on), played only where it pays more Fortify XP a second than the party of one role each', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[Math.min(99, G.maxLevelFor(k))] - skills[k].xp);
  sim.touch();
  const f = fortressOf(g, data, sim), rate = o => o.xp / o.seconds;
  // at 99 a change pays (an ESTIMATE by dry runs): the party names it as data, and its runs are the ones in the plan
  assert.ok(f.swap && G.GAUNTLET_ROLES[f.swap.to] && f.swap.share > 0 && f.swap.share < 1, JSON.stringify(f.swap));
  assert.deepEqual(f.party.swaps, [{ at: f.swap.share * f.fixed.odds.seconds, to: f.swap.to }]);
  assert.ok(f.party.you === f.swap.from && f.swap.from !== f.swap.to && G.GAUNTLET_ROLES[f.party.you]);
  // the runs of the party of one role each are played as before (the change is due at a share of their mean time)
  assert.deepEqual(f.fixed.odds, fortressOdds(sim, { you: f.fixed.you, clones: f.party.clones }, { runs: 20 }));
  assert.deepEqual(f.odds, fortressOdds(sim, f.party, { runs: 20 }));
  assert.ok(rate(f.odds) > rate(f.fixed.odds), rate(f.odds) + ' against ' + rate(f.fixed.odds));
  assert.equal(fortressOf(g, data, sim), f);
  // the party of one role each has the right member as host: the host's own actions are what pays Fortify XP, so
  // the same roles with a clone's role and the host's exchanged are tried too, and none pays over half a percent
  // more on the search's own luck (the search once moved one member at a time, and kept a host on fish where
  // farm, with a clone on fish instead, paid 9% more)
  const host = f.fixed ? f.fixed.you : f.party.you, clones = f.party.clones;
  const score = p => { const o = fortressOdds(sim, p, { runs: 3, seed: 7 }); return o.xp / o.seconds; }, here = score({ you: host, clones });
  for (const [i, role] of clones.entries()) {
    if (role === host) continue;
    const others = clones.slice(); others[i] = host;
    assert.ok(score({ you: role, clones: others }) <= here * 1.005, 'host ' + role + ' for ' + host + ': ' + score({ you: role, clones: others }) + ' against ' + here);
  }
  // a new account: whatever the search found for its tiers, its runs are never worse than those of one role each
  const fresh = gameSim(g, data, { seed: 1 }), n = fortressOf(g, data, fresh);
  if (n.swap) assert.ok(rate(n.odds) > rate(n.fixed.odds)); else assert.deepEqual([n.party.swaps, n.fixed], [undefined, undefined]);
});

test('real game: what a kill pays the fighting skills at the account\'s own rates: the mob\'s HP as damage, a point of damage half an XP to the skill chosen and a fifth each to Life and to Dodge or Defend', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  // played with what the account has now: the two skills of the style it fights with can be chosen, at its own XP bonuses, on no Lucky task
  const { rates, input } = planInput(g, data, sim, { now: true }), model = boundModel(input);
  assert.deepEqual(input.best.damage.trains.map(t => t.id).sort(), ['heft', 'strike']);
  const heft = input.best.damage.trains.find(t => t.id === 'heft').xp, strike = input.best.damage.trains.find(t => t.id === 'strike').xp;
  near(heft.heft, 0.5 * (1 + rates.xpBonus('heft'))); near(heft.life, 0.2 * (1 + rates.xpBonus('life'))); near(heft.defend, 0.2 * (1 + rates.xpBonus('defend')));
  near(strike.strike, 0.5 * (1 + rates.xpBonus('strike'))); near(strike.dodge, 0.2 * (1 + rates.xpBonus('dodge')));
  // a kill of a mob it beats is that mob's HP in damage (a Rage Slime: 28); damage comes by kills alone, there is no hour of free hitting
  assert.equal(model.columns.find(c => c.id === 'kill:feeble_rage_slime').makes.damage, 28);
  assert.equal(model.columns.find(c => c.id === 'fight'), undefined);
  near(model.columns.find(c => c.id === 'train:heft').makes['xp:heft'], heft.heft);
  // so a level of a fighting skill can be a step of an order: Heft 5 is 1,481 XP, at 14 XP a Rage Slime or the like
  const r = orderPlan(g, data, sim, [[{ skill: 'heft', level: 5 }]]);
  const damage = [...r.x].reduce((t, [id, n]) => { const m = /^(?:lucky)?kill:(.+)@p0$/.exec(id); return t + (m ? n * model.columns.find(c => c.id === 'kill:' + m[1]).makes.damage : 0); }, 0);
  near(damage * heft.heft, data.xpTable[5] - sim.account.skills.heft.xp, 1e-6);
  // (the time of those kills with the walks to their tasks; what else the first phase holds is work of the rest,
  // which costs the same in either phase)
  const fights = [...r.x].reduce((t, [id, n]) => { const m = /^((?:lucky)?kill:.+)@p0$/.exec(id); return t + (m ? n * model.columns.find(c => c.id === m[1]).hours : 0); }, 0);
  assert.ok(fights > 0.5 && fights < 15, fights);
  // the plan of everything counts the fighting skills' XP too now (their capes), where the floor leaves them open
  const plan = planOf(g, data, sim);
  assert.ok(plan.entries.covered.includes('capes/heft/cape') && plan.entries.covered.includes('capes/surge/cape'), 'the capes of the fighting skills are in the plan');
});

test('real game: gold in the plan: Plunder\'s gold rows pay by their tier, Alms XP is gold given away, a stall takes its gold or runs on scrap coins', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  // (the fights read at the floor's figures, `reach` held to nothing: at a new account's own the plan is millions of
  // hours of fights, whose thank-you rewards alone are the Alms cape)
  const plan = planOf(g, data, sim, { inputs: true, reach: { mobs: [], raids: [] } }), column = id => plan.model.columns.find(c => c.id === id);
  // Alms XP has a price now: the Alms cape is gold given away, 1 XP a gold with no bonus yet
  assert.equal(plan.model.resources['xp:alms'].closed, true);
  assert.ok(plan.entries.covered.includes('capes/alms/trimmed'));
  assert.ok(plan.x.get('donate') > 1e6);
  near(column('donate').makes['xp:alms'], G.ALMS_XP_PER_GOLD);
  // an item rolled at the Highwaymen: the common row at the middle of its published range, rounded down, the jackpot row at its amount
  const rob = sim.log.world.activities.get('plunder/highwaymen'), total = rob.loot.reduce((t, r) => t + r.weight, 0), rows = rob.loot.filter(r => r.itemId === 'gold').map(r => r.weight).sort((a, b) => b - a);
  assert.equal(rows.length, 2);
  const per = (rows[0] * 7 + rows[1] * 250) / total, r = plan.rates.activity['plunder/highwaymen'];
  // and with every hour played, the thank-you reward's gold and Alms XP: 1,000 of each every 12 hours
  // (by each column's own time: a Lucky cooldown is two actions and carries twice the walk)
  const tip = 1000 / 12 * column('do:plunder/highwaymen').hours;
  near(column('do:plunder/highwaymen').makes.gold, per * (1 + r.double) * r.yield + tip);
  near(column('lucky:plunder/highwaymen').makes.gold, per * (1 + r.double) * 2 + 1000 / 12 * column('lucky:plunder/highwaymen').hours);
  near(column('do:plunder/highwaymen').makes['xp:alms'], tip);
  // the fish stall: an action paid for takes the price of what it sells, on average, failed or not; on scrap coins it takes none
  const stall = sim.log.world.activities.get('barter/fish_stall'), price = stall.buys.reduce((t, b) => t + G.barterCost(sim.d.itemsData[b.itemId].value, 1), 0) / stall.buys.length;
  assert.ok(price >= 1);
  near(column('do:barter/fish_stall').uses.gold, price);
  near(column('lucky:barter/fish_stall').uses.gold, 2 * price);
  assert.ok(column('do:barter/fish_stall').makes['item:' + stall.buys[0].itemId] > 0);
  assert.equal(column('scrap:barter/fish_stall').uses.gold, undefined);
  // the general stall, of which nobody knows what it sells, and the farm stall, whose unfinished potions have no
  // published value: on scrap coins only
  for (const id of ['general_stall', 'farm_stall']) assert.ok(!column('do:barter/' + id) && column('scrap:barter/' + id), id);
  // the gold of the quests still to do is at hand with them (the quest data's reward items); a quest done gives no more
  const questGold = q => (q.rewards.items || []).filter(r => r.itemId === 'gold').reduce((t, r) => t + r.quantity, 0);
  const all = data.quests.reduce((t, q) => t + questGold(q), 0), first = data.quests.find(q => questGold(q) > 0);
  assert.ok(all > 1e6);
  near(plan.model.resources.gold.free, all);
  sim.d.quests = { active: {}, completed: [first.id] };
  near(planOf(g, data, sim, { inputs: true }).model.resources.gold.free, all - questGold(first));
  sim.d.quests = { active: {}, completed: [] };
  // a mob's loot roll pays the gold row of its loot table: its share of the weights times the middle of its range
  const enc = data.encounters.find(e => plan.rates.mobs[e.taskId]), row = enc.lootTable.find(r => r.itemId === 'gold');
  const share = row.weight / enc.lootTable.reduce((t, r) => t + r.weight, 0), kill = column('kill:' + enc.taskId);
  near(kill.makes.gold, kill.makes['lootRoll:' + enc.taskId] * share * (row.quantity[0] + row.quantity[1]) / 2 + 1000 / 12 * kill.hours);
  // a mob the account does not beat yet pays none: at the floor's kill time it would be the cheapest gold of all
  const far = data.encounters.find(e => !plan.rates.mobs[e.taskId] && column('kill:' + e.taskId) && e.lootTable.some(r => r.itemId === 'gold'));
  near(column('kill:' + far.taskId).makes.gold, 1000 / 12 * column('kill:' + far.taskId).hours);
  // gold held is at hand
  sim.items.set('gold', 5000);
  try { assert.equal(planOf(g, data, sim).model.resources.gold.free, all + 5000); } finally { sim.items.delete('gold'); }
});

test('real game: a plan hands out nothing that is still to come: no Luck XP of the entries not had yet, no Barter panel before a credit is spent', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  // (the floor hands out both at once, at their most: there they can only shorten it)
  const xp = planInput(g, data, sim).input.gifts.xp;
  assert.deepEqual([xp.luck || 0, xp.barter || 0], [0, 0]);
});

test('real game: a plan with the queue is solved from the queue rows that hold it up, found once and carried from plan to plan: the same hours as the whole programme, from fewer rows', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), cape = 'capes/fish/trimmed';
  const { input } = planInput(g, data, sim, { only: [cape] }), whole = lowerBound(input);
  const plan = planOf(g, data, sim, { only: [cape] });
  near(plan.hours, whole.hours, 1e-7);
  assert.ok(plan.rows < whole.rows, plan.rows + ' rows against ' + whole.rows); // (how many fewer goes by what the plans before this one found)
  // (the rows left out to begin with are the queue's single activities and mobs, and the room for small tasks)
  assert.ok(planRows(g).size > 0 && [...planRows(g)].every(res => res.startsWith('queue:') || res.startsWith('room:')), [...planRows(g)].join());
  assert.equal(planOf(g, data, sim, { only: [cape] }).solves, 1); // (the rows found are there the next time)
});

test('real game: node levers in an account\'s walks: with the tasks of a plan and the credits its activity levers leave, a skill\'s tasks are rolled nearer and its walks are shorter', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  const [key, a] = [...sim.log.world.activities].find(([, x]) => x.level === 1 && x.nodes && x.nodes.length >= 4);
  const base = currentRates(g, data, sim), tasks = { [key]: 100 };
  assert.equal(base.nodeLevers, undefined);
  // a new account's own pool is its ten credits, all of which its activity levers can use: none for the places
  const all = [...sim.log.world.activities.values()].filter(x => x.skill === a.skill).length;
  assert.equal(nodeCredits(g, sim)[a.skill], 0);
  near(nodeCredits(g, sim, { own: { [a.skill]: 5000 } })[a.skill], sim.skillCredits.own[a.skill] + 5000 - all * leverCost(G, 'weight', G.LEVER_MAX));
  // with no credits (and no diary tier) no lever moves and the walks are as they were
  const none = currentRates(g, data, sim, undefined, { nodes: { tasks, credits: {} } });
  assert.ok([...none.nodeLevers.get(a.skill).values()].every(n => n === 0));
  assert.equal(none.quantityLevers.get(key) || 0, 0);
  assert.equal(none.activity[key].size, undefined);
  near(none.activity[key].walk, base.activity[key].walk, 1e-9);
  // the quantity lever of the activity is set with them, from the same credits: bigger tasks are fewer walks an
  // action. With 35 credits: pips worth no more than that, and less walked an action
  const cost = r => [...r.nodeLevers.get(a.skill).values()].reduce((t, n) => t + leverCost(G, 'node', n), 0) + leverCost(G, 'quantity', r.quantityLevers.get(key) || 0);
  const size = r => (r.activity[key].size || base.taskSize[a.kind]).min, anAction = r => r.activity[key].walk / size(r);
  const some = currentRates(g, data, sim, undefined, { nodes: { tasks, credits: { [a.skill]: 35 } } });
  assert.ok(cost(some) > 0 && cost(some) <= 35, 'cost ' + cost(some));
  assert.ok(anAction(some) < anAction(base));
  // with credits enough every place of the activity is at an end, its tasks are at their biggest (the middle of
  // the range the game rolls at the lever's top), and still less is walked an action
  const rich = currentRates(g, data, sim, undefined, { nodes: { tasks, credits: { [a.skill]: 1e6 } } }), at = rich.nodeLevers.get(a.skill);
  assert.deepEqual(a.nodes.map(n => Math.abs(at.get(n))), a.nodes.map(() => G.LEVER_MAX));
  assert.ok(a.nodes.some(n => at.get(n) === G.LEVER_MAX) && a.nodes.some(n => at.get(n) === G.LEVER_MIN));
  assert.equal(rich.quantityLevers.get(key), G.LEVER_MAX);
  const top = sim.queue.sizeRange(key, G.LEVER_MAX);
  assert.deepEqual(rich.activity[key].size, { min: (top.min + top.max) / 2, max: (top.min + top.max) / 2 });
  assert.ok(size(rich) > size(base) && anAction(rich) < anAction(some) && anAction(rich) < 0.6 * anAction(base), anAction(rich) + ' against ' + anAction(base));
  // a task worth more than its walk (`worth`, hours a task beyond its actions) is not made bigger: more tasks are wanted, not fewer
  const dear = currentRates(g, data, sim, undefined, { nodes: { tasks, credits: { [a.skill]: 1e6 }, worth: { [key]: 100 } } });
  assert.equal(dear.quantityLevers.get(key) || 0, 0);
  // the levers of the account itself are not touched
  near(currentRates(g, data, sim).activity[key].walk, base.activity[key].walk, 1e-12);
});

test('real game: small tasks in a plan: an activity\'s tasks can be rolled with its quantity lever as far down as its skill\'s own pool pays, under a setting of its own, and a plan that wants tasks takes them', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 }), scope = 'task_completion_unlocks/telescope_t0';
  const [key, a] = [...sim.log.world.activities].find(([, x]) => x.level === 1 && x.kind === 'gathering' && x.nodes && x.nodes.length);
  const mid = lever => { const r = sim.queue.sizeRange(key, lever); return (r.min + r.max) / 2; };
  // a new account's ten credits pay one pip down (5 credits; two are 15): tasks around 50 actions, not 60
  const plain = planInput(g, data, sim, { only: [scope] });
  assert.equal(plain.rates.activity[key].small.size, mid(-1));
  assert.ok(plain.rates.activity[key].small.walk > 0 && plain.rates.activity[key].small.walk <= plain.rates.activity[key].walk);
  // with credits enough the lever is at the bottom: a task is a sixth of the actions, and no walk longer than the task's as it is
  const rich = { shared: 0, own: Object.fromEntries(Object.keys(sim.skillCredits.own).map(skill => [skill, 5000])) };
  const given = planInput(g, data, sim, { only: [scope], credits: rich });
  assert.equal(given.rates.activity[key].small.size, mid(G.LEVER_MIN));
  assert.ok(mid(G.LEVER_MIN) < mid() / 5);
  // the setting that rolls it small: its option is the small task, at no more than the share the weight levers alone would give it
  const within = id => given.input.queue.within.find(w => w.id === id), id = a.skill + ':' + key.slice(a.skill.length + 1);
  // (where the activity is the only one of its skill reached there is no setting of the weight levers for it: then as they are)
  assert.ok(within(id + ':small').offers[key + '@small'] > 0 && within(id + ':small').offers[key + '@small'] <= (within(id) || within(a.skill)).offers[key] + 1e-12);
  assert.equal(within(id + ':small').offers[key], undefined);
  // a telescope is tasks: with small tasks its plan is much shorter, and without them (`small` false) as it was
  const hours = more => planOf(g, data, sim, { only: [scope], credits: rich, ...more });
  const small = hours(), big = hours({ small: false });
  assert.ok(small.hours < 0.7 * big.hours, small.hours + ' against ' + big.hours);
  assert.ok([...small.x].some(([col, n]) => col.startsWith('small:') && n > 1));
  assert.ok(![...big.x].some(([col]) => col.startsWith('small:')) && big.rates.activity[key].small === undefined);
});

test('the tasks an answer finishes, by skill: a fight\'s are Slay\'s, the small tasks of an activity or a mob count with them', () => {
  const col = (id, per) => ({ id, task: { per } });
  const columns = [col('do:mine/copper', 0.1), col('small:mine/copper', 1), col('lucky:fish/perch', 0.2), col('kill:slime', 0.05), col('luckykill:slime', 0.05), col('small:mob:slime', 1), { id: 'donate' }];
  const x = new Map([['do:mine/copper', 100], ['small:mine/copper', 4], ['lucky:fish/perch', 10], ['kill:slime', 40], ['luckykill:slime', 20], ['small:mob:slime', 3], ['donate', 5]]);
  assert.deepEqual(tasksBySkill(columns, x), { mine: 14, fish: 2, slay: 6 });
  // a written task (the Master's Writ) is a finished task of its skill like any other, at either size
  assert.deepEqual(tasksBySkill([col('write:mine/copper', 0.05), col('write:mine/copper~1', 0.2)], new Map([['write:mine/copper', 40], ['write:mine/copper~1', 10]])), { mine: 4 });
});

test('real game: a plan has the Reducer and the Extender as the account wears them on the loadout it fights with, not the best of each as the floor has', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const rules = () => planInput(g, data, sim).input.rules;
  assert.deepEqual([rules().reducer, rules().extender, rules().worn], [0, 0, true]);
  // a Reducer worn: its chance; an Extender in its place: its chance, and no Reducer
  sim.items.set('reducer_t1', 1); sim.equip(sim.loadout, 'reducer_t1');
  assert.deepEqual([rules().reducer, rules().extender], [data.items.reducer_t1.special.params.doubleChance, 0]);
  sim.items.set('extender_t2', 1); sim.equip(sim.loadout, 'extender_t2');
  assert.deepEqual([rules().reducer, rules().extender], [0, data.items.extender_t2.special.params.skipChance]);
  // a slay task of the plan is then as many kills as the game makes it: the size over what a kill counts
  const m = boundModel(planInput(g, data, sim).input), kill = m.columns.find(c => c.id.startsWith('kill:feeble_'));
  const size = sim.queue.sizeRange('mob:' + kill.id.slice(5)), mid = (size.min + size.max) / 2;
  near(kill.task.per, (1 + planInput(g, data, sim).rates.slay.corruption) * (1 - data.items.extender_t2.special.params.skipChance) / mid, 1e-9);
});

test('real game: a plan has the Barter panel as the account has it today: none below the level that opens it, then its XP by the Barter level and the Trader\'s Notes owned, no XP bonus, credits by the Barter task (and the slay task with the Penny)', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  const panel = () => planInput(g, data, sim).input.rules.panel;
  assert.equal(panel(), null);
  const set = level => { sim.account.skills.barter.level = level; sim.account.skills.barter.xp = data.xpTable[level]; sim.touch(); };
  set(G.BARTER_PANEL_UNLOCK_LEVELS[0]);
  const { ways, ...first } = panel();
  assert.deepEqual(first, { skill: 'barter', steps: 0, xp: G.barterPanelXp(G.BARTER_PANEL_UNLOCK_LEVELS[0], 0), cost: G.BARTER_REROLL_COST, creditsPerTask: G.BARTER_REROLL_CREDIT_PER_BARTER_TASK + G.BARTER_REROLL_CREDIT_PER_TASK, creditsPerSlayTask: 0 });
  // (its one row is a resource row: one way to use it up, sold out when that row is a sell row)
  assert.deepEqual(ways.map(w => [w.id, w.traded]), [['sell', 0.5]]);
  // level 25 with two Notes and the Penny
  set(25);
  sim.d.unlocks.notes = { trader_notes_t1: true, trader_notes_t2: true };
  sim.d.unlocks.barterCharms = { barters_penny: true };
  sim.touch();
  const now = panel();
  assert.deepEqual([now.steps, now.xp, now.creditsPerSlayTask], [2, G.barterPanelXp(25, 2), G.BARTER_PENNY_SLAY_CREDIT]);
  // far below the floor's panel (the top level, every Notes, the best XP bonus)
  assert.ok(now.xp < gameLowerBound(g, data).input.rules.panel.xp / 10);
});

test('real game: small fights in a plan: a beaten mob\'s tasks can be rolled with its quantity lever down from the Slay pool, no further than makes them smaller', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 }), scope = 'task_completion_unlocks/telescope_t0';
  const mob = 'feeble_acid_slime', key = 'mob:' + mob;
  const mid = lever => { const r = sim.queue.sizeRange(key, lever); return (r.min + r.max) / 2; };
  // a new account's ten Slay credits pay one pip down: tasks around 30 kills, not 40, walked to as before
  assert.equal(smallLevers(g, sim)[key], -1);
  const plain = planInput(g, data, sim, { only: [scope] }), own = plain.rates.mobs[mob];
  assert.deepEqual(own.small, { size: mid(-1), walk: own.walk });
  assert.ok(mid(-1) < mid());
  // with credits enough: the pip from which the tasks get no smaller (a base of ten kills), not the lever's bottom
  const rich = { shared: 0, own: Object.fromEntries(Object.keys(sim.skillCredits.own).map(skill => [skill, 5000])) };
  const least = smallLevers(g, sim, rich)[key];
  assert.ok(least > G.LEVER_MIN && mid(least) === mid(G.LEVER_MIN) && mid(least + 1) > mid(least), 'lever ' + least);
  // the setting that rolls it small, and the task more in the programme
  const given = planInput(g, data, sim, { only: [scope], credits: rich });
  const setting = given.input.queue.within.find(w => w.id.endsWith(':' + mob + ':small'));
  assert.ok(setting.offers[key + '@small'] > 0 && setting.offers[key] === undefined);
  const more = boundModel(given.input).columns.find(c => c.id === 'small:' + key);
  assert.ok(more && more.uses['queue:' + key + '@small'] > 1 && more.makes['task:slay'] === 1);
  near(more.hours * 3600, given.rates.mobs[mob].walk - given.rates.slay.respawnSeconds, 1e-6); // (its walk, less the wait a task's first kill does not have)
  // a plan of all that is left has none (as with the activities' small tasks), and `small` false none either
  assert.equal(planInput(g, data, sim).rates.mobs[mob].small, undefined);
  assert.equal(planInput(g, data, sim, { only: [scope], small: false }).rates.mobs[mob].small, undefined);
});

test('real game: a plan with the lever credits its own tasks earn (`grown`): each skill\'s own pool at the middle of what the plan\'s tasks of the skill add to it, which bends the queue further', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  // (the fights read at the floor's figures, `reach` held to nothing, so that the grinds of the skills decide the plan
  // and not a new account's millions of hours of fights)
  const reach = { mobs: [], raids: [] }, today = planOf(g, data, sim, { reach }), grown = planOf(g, data, sim, { grown: true, reach });
  near(grown.today, today.hours, 1e-7);
  // (the second solve has the node levers the left-over credits pay: Plunder's thousands of tasks leave plenty)
  assert.ok(today.rates.nodeLevers === undefined && [...grown.rates.nodeLevers.get('plunder').values()].some(n => n !== 0));
  // (and the quantity levers: the tasks of its grinds are at their biggest)
  assert.ok([...grown.rates.quantityLevers].some(([key, n]) => key.startsWith('plunder/') && n === G.LEVER_MAX));
  assert.ok(grown.hours < 0.97 * today.hours, grown.hours + ' against ' + today.hours);
  // the pools the second solve went by: today's and half a credit for every task of the first answer
  const plunder = tasksBySkill(today.model.columns, today.x).plunder;
  assert.ok(plunder > 10000, String(plunder));
  near(grown.credits.own.plunder, plunder * G.INDIVIDUAL_CREDIT_PER_TASK_COMPLETE / 2, 1e-6);
  // and they are the caller's to give: the same queue from planInput with those credits
  const top = w => Math.max(...Object.values(w.offers)), focus = input => input.queue.within.filter(w => w.id.startsWith('plunder:')).map(top);
  const given = focus(planInput(g, data, sim, { credits: grown.credits }).input), plain = focus(planInput(g, data, sim).input);
  assert.ok(Math.min(...given) > 0.4 && given.length === plain.length && given.every((share, i) => share > plain[i]), given + ' against ' + plain);
  assert.deepEqual(sim.skillCredits.own.plunder, G.STARTING_INDIVIDUAL_SKILL_CREDITS);
});

test('real game: potions drunk as needed (`needed`): a tiered dungeon is played without them and with them and the plan chooses, one it clears only with them is played and priced with them, and the fights of slay tasks take none', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills, potion = 'fortress_potion_t10';
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[g.G.maxLevelFor(k)] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves']) { sim.items.set('starfallen_' + piece, 1); sim.equip(sim.loadout, 'starfallen_' + piece); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // every skill at its top in a plain Starfallen set without its belt: the Savage Dungeon is cleared, the Fell
  // Dungeon is not (none of 300 runs)
  const plain = currentRates(g, data, sim), mob = Object.keys(plain.mobs)[0];
  assert.ok(plain.raids.savage && !plain.raids.fell && plain.raidTries.fell);
  drinkAlways(g, sim, potion, { needed: true });
  assert.deepEqual([sim.drinks, sim.drinksNeeded, sim.d.combatPotionUse], [{ defensive: potion }, true, { combat: false, raid: true }]);
  const rates = currentRates(g, data, sim);
  // the slay fights: as without the potion, none used
  assert.deepEqual([rates.mobs[mob].potions, rates.mobs[mob].seconds], [undefined, plain.mobs[mob].seconds]);
  // the Savage Dungeon, cleared without: its clears without the potion as they were, and its clears with it beside
  // them (quicker, and priced with what they spend of it): the plan chooses
  const without = ways => ways.filter(w => !w.potions), drunk = ways => ways.filter(w => w.potions && w.potions[potion] > 0);
  assert.ok(without(rates.raids.savage.ways).some(w => w.seconds === plain.raids.savage.seconds) && drunk(rates.raids.savage.ways).length > 0, JSON.stringify(rates.raids.savage.ways));
  assert.ok(Math.min(...drunk(rates.raids.savage.ways).map(w => w.seconds)) < plain.raids.savage.seconds);
  // the Fell Dungeon: cleared with the Fortress Potion alone, and a clear uses what the mobs' attacks on the party spent of it
  // (beside its clears, the tries with no food and no potion, which clear nothing and use nothing)
  assert.ok(rates.raids.fell && (!rates.raidTries.fell || (rates.raidTries.fell.bare && !rates.raidTries.fell.potions)) && rates.raids.fell.potions[potion] > 0 && without(rates.raids.fell.ways || []).length === 0, JSON.stringify(rates.raids.fell));
  // none in the Chaos Dungeon: its runs are as without
  sim.book.owned.add(sim.chaosKey);
  assert.ok(chaosOf(g, data, sim).runs.every(r => !r.spent || !(r.spent.defensive > 0)), JSON.stringify(chaosOf(g, data, sim).runs.map(r => r.spent)));
  sim.book.owned.delete(sim.chaosKey);
  // with the set's belt one run in twenty clears the Fell Dungeon without the potion, and every run with it: the
  // plan is not left on the one clear in twenty because there is one (both ways are its to choose from, the clear
  // with the potion many times quicker), and the dungeon counts as cleared at the odds of the way picked
  sim.items.set('starfallen_belt', 1); sim.equip(sim.loadout, 'starfallen_belt'); sim.touch();
  const belted = currentRates(g, data, sim), fell = belted.raids.fell;
  assert.ok(fell.ways && without(fell.ways).length > 0 && drunk(fell.ways).length > 0, JSON.stringify(fell));
  assert.ok(Math.min(...drunk(fell.ways).map(w => w.seconds)) < Math.min(...without(fell.ways).map(w => w.seconds)) / 5, JSON.stringify(fell.ways));
  assert.ok(belted.raidOdds.fell.cleared >= 0.5 && fell.potions[potion] > 0, String(belted.raidOdds.fell.cleared));
  // drunk in every dungeon after all (the game's own switch): the Savage Dungeon's runs take it too, and no run is played without
  drinkAlways(g, sim, potion, { raidsOnly: true });
  assert.equal(sim.drinksNeeded, undefined);
  const every = currentRates(g, data, sim).raids.savage;
  assert.ok(every.potions[potion] > 0 && without(every.ways || []).length === 0);
});

test('real game: the first crafts and finishes the log asks for are in a plan that counts what things take: each recipe made once of its materials, what the log\'s own rolls leave among them', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const first = item => sim.log.entries.find(e => (e.need.ways || []).some(w => (w.from.of === 'craft' || w.from.of === 'finish') && w.from.item === item)).id;
  const dagger = first('copper_dagger'), potion = first('skirmish_potion_t0');
  const was = planOf(g, data, sim, { inputs: true, firsts: false });
  // as it was (`firsts` false): nothing makes the first craft, the entry is left out of the plan
  assert.ok(was.entries.omitted.some(o => o.id === dagger && o.open.includes('craft:copper_dagger')) && !was.model.columns.some(c => c.id === 'craft:copper_dagger'));
  const plan = planOf(g, data, sim, { inputs: true }), col = id => plan.model.columns.find(c => c.id === id);
  // the dagger: a recipe of the plan, made at least once of its bars, and its entry is covered; the potion: finished once at the Brew panel
  assert.deepEqual([col('craft:copper_dagger').makes['craft:copper_dagger'], col('craft:skirmish_potion_t0').makes['finish:skirmish_potion_t0']], [1, 1]);
  assert.ok(col('craft:copper_dagger').uses['item:copper_bar'] > 0);
  assert.ok(plan.entries.covered.includes(dagger) && plan.entries.covered.includes(potion));
  assert.ok(plan.x.get('craft:copper_dagger') >= 1 - 1e-6 && plan.x.get('craft:skirmish_potion_t0') >= 1 - 1e-6);
  // a recipe of a level the account has not reached is in it too (its level is a need of its entry)
  assert.ok(plan.entries.covered.includes(first('starfallen_platebody')) && plan.x.get('craft:starfallen_platebody') >= 1 - 1e-6);
  // what a first craft asks for that the log's own rolls leave is at hand by them: a Barding Notes by Bard's actions
  // (its share of the misc row), a tier 10 Thief's Gauntlets by the tier 10 Plunder action, the tier 10 Wayfarer's
  // Wrap by a tier 10 chest roll, and a tier 10 chest by a finished scroll that is kept and not opened
  const way = (item, of) => sim.log.entries.find(e => e.itemId === item).need.ways.find(w => w.from.of === of);
  const makes = (res, item) => { const c = plan.model.columns.find(c => c.makes && c.makes[res] > 0 && c.makes['item:' + item] > 0); return c && c.makes['item:' + item] / c.makes[res]; };
  const notes = way('barding_notes', 'action');
  near(makes('action:bard/' + notes.from.activity, 'barding_notes'), notes.chance);
  near(makes('action:plunder/t10', 'thiefs_gauntlets_t10'), way('thiefs_gauntlets_t10', 'action').chance);
  near(makes('chestRoll:t10', 'wayfarer_wrap_t10'), way('wayfarer_wrap_t10', 'chestRoll').chance);
  assert.deepEqual([col('keep:treasure_chest_t10').uses, col('keep:treasure_chest_t10').makes], [{ 'scroll:t10': 1 }, { 'item:treasure_chest_t10': 1 }]);
  assert.deepEqual([col('craft:nomad_wraps').uses['item:treasure_chest_t10'], col('craft:nomad_wraps').uses['item:wayfarer_wrap_t10'], col('craft:phantom_gauntlets').uses['item:thiefs_gauntlets_t10']], [25, 1, 1]);
  // so every first craft is in the plan: the 75 chests of the two wraps are kept, none is left out
  assert.deepEqual(plan.rates.unpriced, []);
  assert.ok(plan.x.get('keep:treasure_chest_t10') >= 75 - 1e-6, plan.x.get('keep:treasure_chest_t10'));
  for (const item of ['nomad_wraps', 'strider_wraps', 'phantom_gauntlets', 'syndicate_gauntlets', 'potion_of_discovery_t2']) assert.ok(plan.entries.covered.includes(first(item)), item);
  // one owned is not asked again; a plan that does not count what things take has none
  sim.book.owned.add(dagger);
  assert.ok(!planInput(g, data, sim, { inputs: true }).input.crafts.some(c => c.id === 'copper_dagger' && c.unit));
  sim.book.owned.delete(dagger);
  assert.ok(!planOf(g, data, sim).model.columns.some(c => c.id === 'craft:copper_dagger'));
});

test('real game: a plan counts the steps of the scrolls it finishes: a walk of its own to a skill node, or the rolls of the account\'s Discover actions at its level', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), G = g.G;
  const { rates, input } = planInput(g, data, sim);
  // a scroll of tier T has ceil((T + 1) / 2) steps (rule scroll.step)
  assert.deepEqual([input.steps.of[0], input.steps.of[5], input.steps.of[10]], [1, 3, 6]);
  // each Discover action that works does one at scrollStepChance(level): 2% at level 1 (rule scroll.discover)
  near(input.steps.by['discover/rocks'], 0.02);
  assert.ok(Object.keys(input.steps.by).every(key => key.startsWith('discover/')) && Object.keys(input.steps.by).length === [...sim.log.world.activities.values()].filter(a => a.skill === 'discover').length);
  // a step walked for its own sake: the mean route from where the account's tasks leave it to a skill node, every
  // one as likely (rule scroll.targets as planned), at its speed
  const spots = sim.d.nodesData.filter(n => n.type === 'skill'), from = new Map();
  for (const [k, p] of sim.queue.skillingOdds()) { const n = k.slice(k.indexOf('@') + 1); from.set(n, (from.get(n) || 0) + p); }
  let px = 0;
  for (const s of spots) for (const [n, p] of from) px += p * sim.d.getPathDistance(n, s.id) / spots.length;
  near(input.steps.walk, px / rates.walk.pixelsPerSecond, 1e-9);
  assert.ok(input.steps.walk > 60 && input.steps.walk < 3600, input.steps.walk);
  // the model has them: a tier 10 chest is 6 steps of its scroll, and the walk is a column of that time
  const model = boundModel(input), col = id => model.columns.find(c => c.id === id);
  assert.deepEqual(col('finish:t10').uses, { 'rolled:t10': 1, 'step:t10': 6 });
  near(col('step').hours, input.steps.walk / 3600);
  near(col('do:discover/rocks').makes['step:t1'] / col('do:discover/rocks').makes['action:discover/rocks'], 0.02);
  // a higher Discover level does them more often
  sim.account.skills.discover.level = 99;
  near(planInput(g, data, sim).input.steps.by['discover/rocks'], G.scrollStepChance(99));
  near(G.scrollStepChance(99), 0.1);
  // a plan that counts no walking counts no steps
  assert.equal(planInput(g, data, sim, { walk: false }).input.steps, undefined);
});

test('pickFight: of the ways a fight can be fed, the cheapest that still beats the mob; when none beats it, the one that wins most', () => {
  // (killed: the share of lives won; cost: seconds a kill, its food's making with it)
  assert.equal(pickFight([{ killed: 1, cost: 30 }, { killed: 1, cost: 20 }, { killed: 0.96, cost: 5 }]), 1); // (beaten: no life lost, BEATEN)
  assert.equal(pickFight([{ killed: 1, cost: 30 }, { killed: 1, cost: 30 }]), 0); // the first of two alike
  assert.equal(pickFight([{ killed: 0.5, cost: 1 }, { killed: 0.9, cost: 50 }, { killed: 0.9, cost: 60 }]), 1);
  assert.equal(pickFight([{ killed: BEATEN, cost: 9 }, { killed: 1, cost: 10 }]), 0); // at the mark is beaten
});

test('real game: a fight can be fed several ways, each with its own time and bites; the plan has them all and chooses', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[Math.min(50, g.G.maxLevelFor(k))] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves', 'belt']) { sim.items.set('titanium_' + piece, 1); sim.equip(sim.loadout, 'titanium_' + piece); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // every food the levels reach, with the seconds the account's own cooking and fishing take today for one of it
  const food = fightFood(g, sim), acts = sim.log.world.activities;
  assert.deepEqual(food.foods.map(f => f.id), ['shrimp', 'perch', 'crab', 'lobster', 'squid', 'octopus']);
  const cook = [...acts.values()].find(a => a.skill === 'cook' && a.id === 'octopus'), fish = [...acts.values()].find(a => a.id === cook.input);
  const c = activityRates(g, sim, cook), f = activityRates(g, sim, fish), made = (1 + c.double) * c.yield;
  const share = fish.loot.find(r => r.itemId === cook.input).weight / fish.loot.reduce((t, r) => t + r.weight, 0);
  near(food.foods[5].seconds, c.seconds / made + (1 - (c.save || 0)) / made * f.seconds / ((1 + f.double) * f.yield * share));
  assert.ok(food.saver >= 0 && food.saver < 1);
  // the ways to feed a fight: all the foods in the bag (auto-eat picks among them), or one food alone, of the one
  // cheapest to make per HP (lobster here) and those that heal more; each costs its seconds and the making of its
  // bites, by the kill
  const e = data.encounters.find(e => e.taskId === 'dire_imp'), every = fightOptions(g, data, sim, e, { food }), options = every.filter(o => !o.lean);
  const perHpOf = f => f.seconds / f.heal, least = food.foods.reduce((a, b) => (perHpOf(b) < perHpOf(a) ? b : a));
  assert.equal(least.id, 'lobster');
  assert.deepEqual(options.map(o => o.carried.join()), ['shrimp,perch,crab,lobster,squid,octopus', 'lobster', 'squid', 'octopus']);
  // (asked again, the odds are the ones kept: the same figures while the account fights as it did)
  assert.deepEqual(fightOptions(g, data, sim, e, { food }).map(o => [o.killed, o.seconds, o.bites]), every.map(o => [o.killed, o.seconds, o.bites]));
  const secs = id => food.foods.find(x => x.id === id).seconds;
  // (`fed`: the bites that use up a food, with the HP the lives ended short by owed in the food cheapest per HP)
  for (const o of options) {
    const perHp = id => secs(id) / food.foods.find(x => x.id === id).heal, top = o.carried.reduce((a, b) => (perHp(b) < perHp(a) ? b : a));
    for (const id of o.carried) near(o.fed[id] || 0, ((o.bites[id] || 0) + (id === top ? o.short / food.foods.find(x => x.id === id).heal : 0)) * (1 - food.saver));
    near(o.cost, (o.seconds + Object.entries(o.fed).reduce((t, [id, n]) => t + n * secs(id), 0)) / o.killed);
    // FED AS LATE AS IS SAFE: a whole percent under the game's 75%, no lower than the hardest blow the mob landed,
    // and the account never dies in the lives played; the account's own waste setting is kept
    const p = o.eat.threshold * 100;
    assert.ok(o.eat.maxWaste === 0.25 && p >= 5 && p < 75 && Math.abs(p - Math.round(p)) < 1e-9 && o.eat.threshold * sim.d.getEffectiveMaxHP() >= o.worst - 1e-9 && o.worst > 0 && o.killed === 1, JSON.stringify([o.eat, o.worst, o.killed]));
  }
  // the fight picked is the cheapest of those that beat the mob, by what its food takes to make on its own; with
  // it come all the ways that beat the mob, the pick first: the plan chooses among them
  // THE LEAN WAYS, one for each of them: the same lives at the same setting, with the HP that comes back for nothing
  // (`rest`, by the life: 1 HP a skilling action that works) not fed: at most what a slay task entered at full HP
  // ends below full by, so no more than the max HP for each task of the least size
  const leans = every.filter(o => o.lean), full = sim.d.getEffectiveMaxHP(), foodOf = id => food.foods.find(x => x.id === id);
  assert.deepEqual(leans.map(o => o.carried.join()), options.map(o => o.carried.join()));
  leans.forEach((lean, i) => {
    const o = options[i], perHp = id => secs(id) / foodOf(id).heal, top = o.carried.reduce((x, y) => (perHp(y) < perHp(x) ? y : x));
    assert.deepEqual([lean.eat, lean.seconds, lean.bites, lean.killed], [o.eat, o.seconds, o.bites, o.killed]);
    assert.ok(lean.rest > 0 && lean.rest <= full / sim.queue.sizeRange('mob:dire_imp').min, 'rest ' + lean.rest);
    for (const id of o.carried) near(lean.fed[id] || 0, (o.fed[id] || 0) - (id === top ? lean.rest / foodOf(id).heal * (1 - food.saver) : 0));
  });
  assert.equal(every.length, options.length + leans.length); // (no way heals by a dungeon run: rule raid.heal is the Automator's)
  // the fight picked is never a lean or a healed way (who asks for a fight asks for it fed in full); they are among its ways
  const fight = fightOf(g, data, sim, e, { food }), beat = every.filter(o => o.killed >= BEATEN);
  near(fight.cost, Math.min(...options.filter(o => o.killed >= BEATEN).map(o => o.cost)));
  assert.ok(fight.killed >= BEATEN && beat.length > 1 && !fight.lean && fight.ways.filter(w => w.lean).length === leans.length);
  assert.deepEqual([fight.ways.length, fight.ways[0].carried, fight.ways[0].cost], [beat.length, fight.carried, fight.cost]);
  assert.deepEqual(fight.ways.map(w => w.carried.join()).sort(), beat.map(o => o.carried.join()).sort());
  // the rates of the plan: a kill's food is the bites of a life by the kill, less the bites the Food Saver gives free
  const rates = currentRates(g, data, sim), own = rates.mobs.dire_imp;
  assert.ok(Object.keys(own.food).length > 0);
  for (const [id, n] of Object.entries(own.food)) near(n, fight.fed[id] / fight.killed);
  assert.deepEqual(own.eat, fight.eat);
  // and each way that beats it, with its own time and food a kill; the kill's own time is the quickest way's
  assert.equal(own.ways.length, beat.length);
  own.ways.forEach((w, i) => { near(w.seconds, fight.ways[i].seconds / fight.ways[i].killed); for (const [id, n] of Object.entries(w.food)) near(n, fight.ways[i].fed[id] / fight.ways[i].killed); assert.deepEqual(w.eat, fight.ways[i].eat); });
  near(own.seconds, Math.min(...own.ways.map(w => w.seconds)));
  // the model: the kill takes a meal (the corrupted re-kill's with it) and no HP of whatever food; a meal is had
  // by any of the ways, at that way's food and the time it is slower than the quickest: the plan chooses
  const model = boundModel(planInput(g, data, sim, { inputs: true }).input), kill = model.columns.find(c => c.id === 'kill:dire_imp');
  assert.equal(kill.uses.hp, undefined);
  near(kill.uses['meal:dire_imp'], 1 + (rates.slay.corruption || 0));
  assert.ok(Object.keys(kill.uses).every(res => !res.startsWith('item:')), JSON.stringify(kill.uses));
  own.ways.forEach((w, i) => {
    const feed = model.columns.find(c => c.id === 'feed:dire_imp:' + i);
    assert.equal(feed.makes['meal:dire_imp'], 1);
    assert.deepEqual(Object.keys(feed.uses || {}).sort(), [...Object.keys(w.food).map(id => 'item:' + id), ...(w.lean ? ['rest'] : [])].sort());
    for (const [id, n] of Object.entries(w.food)) near(feed.uses['item:' + id], n);
  });
  // a lean way's meal asks the HP it leaves to be had back (`rest`), which every skilling action that works makes one
  // of (rates.rest, the game's PASSIVE_HP_REGEN), a task no more than the max HP (rates.restMost): closed, so no more
  // is had back than such actions give
  const fishing = model.columns.find(c => c.id === 'do:fish/raw_shrimp');
  // (no more than a slay task leaves missing: HP given at full HP is lost, so the cap is the most any mob's lean way leaves by the task)
  const cap = Math.max(...Object.values(rates.mobs).flatMap(m => [m, ...(m.ways || [])]).map(w => w.restTask || 0));
  assert.ok(cap > 0 && cap <= full && own.ways.some(w => w.lean && w.restTask > 0 && w.restTask <= cap));
  assert.deepEqual([rates.rest, rates.restMost, model.resources.rest.closed], [g.G.PASSIVE_HP_REGEN, cap, true]);
  near(fishing.makes.rest, Math.min(fishing.makes['action:fish/raw_shrimp'] * g.G.PASSIVE_HP_REGEN, fishing.makes['task:skilling'] * cap));
  own.ways.forEach((w, i) => {
    const feed = model.columns.find(c => c.id === 'feed:dire_imp:' + i);
    if (w.lean) near(feed.uses.rest, w.rest); else assert.equal(feed.uses.rest, undefined);
    near(feed.hours * 3600, w.seconds - own.seconds);
  });
  // (a slay task is priced by its meals: value.js)
  // the plan's answer feeds every kill of the mob some way
  const solved = planOf(g, data, sim, { inputs: true, queue: false }), fedN = own.ways.reduce((t, w, i) => t + (solved.x.get('feed:dire_imp:' + i) || 0), 0);
  const killsN = [...solved.x].reduce((t, [id, n]) => t + (/^(lucky)?kill:dire_imp$/.test(id) ? n * solved.model.columns.find(c => c.id === id).uses['meal:dire_imp'] : 0), 0);
  assert.ok(killsN > 0 && fedN >= killsN * (1 - 1e-6), fedN + ' meals for ' + killsN);
  // an account whose own auto-eat setting is another (eat at 60%, no waste): its fights are fed as late as is safe
  // all the same, the tool sets that before a fight; its own waste setting is kept
  {
    const was = sim.autoEat;
    sim.autoEat = { hpThreshold: 0.6, maxWaste: 0 };
    const tried = fightOptions(g, data, sim, e, { food: fightFood(g, sim) }).filter(o => !o.lean);
    assert.deepEqual(tried.map(o => o.carried.length), [6, 1, 1, 1]);
    assert.ok(tried.every(o => o.eat.maxWaste === 0 && o.eat.threshold < 0.6 && o.killed === 1), JSON.stringify(tried.map(o => [o.eat, o.killed])));
    sim.autoEat = was;
  }
  // a dungeon's clear takes the food its runs ate, by the clear
  const feeble = rates.raids.feeble, heal = id => food.foods.find(x => x.id === id).heal;
  assert.ok(Object.entries(feeble.food).reduce((t, [id, n]) => t + n * heal(id), 0) >= feeble.hp - 1e-9); // (and the HP the host ended short by)
  const run = model.columns.find(c => c.id.startsWith('run:feeble'));
  assert.equal(run.uses.hp, undefined);
  for (const [id, n] of Object.entries(feeble.food)) near(run.uses['item:' + id], n);
});

test('real game: a dungeon is played on the food that makes a clear cheapest: of the cheapest food to make per HP and those that heal more, the one whose runs and bites cost least by the clear', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[Math.min(50, g.G.maxLevelFor(k))] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves', 'belt']) { sim.items.set('titanium_' + piece, 1); sim.equip(sim.loadout, 'titanium_' + piece); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // the foods worth carrying: at level 50 lobster is the cheapest to make per HP; squid and octopus heal more. The best first
  const food = fightFood(g, sim), perHp = f => f.seconds / f.heal, cheapest = food.foods.reduce((a, b) => (perHp(b) < perHp(a) ? b : a));
  assert.equal(cheapest.id, 'lobster');
  assert.deepEqual(raidFoods(g, sim).map(f => f.id), ['octopus', 'squid', 'lobster']);
  // each is played at the game's auto-eat setting; a clear costs its runs' seconds and the making of what they ate
  // (`fed`: with the HP the host ended short by, owed before the next run), by the share of runs that clear
  const options = raidOptions(g, data, sim, 'feeble');
  assert.deepEqual(options.map(o => o.food + ':' + o.eat.threshold), ['octopus:0.75', 'squid:0.75', 'lobster:0.75']);
  for (const o of options) {
    const f = food.foods.find(x => x.id === o.food);
    near(o.fed[o.food], o.used[o.food]); // (nothing owed for the HP the host ended short by: raid.instance)
    near(o.cost, (o.seconds + o.fed[o.food] * f.seconds) / o.cleared);
  }
  // then the cheapest food is played at the other settings the tool can set before a run (eating later uses the
  // HP the clones start with: raid.clones as planned), and the cheapest clear of all is the dungeon's
  assert.deepEqual(raidEats(g, sim), [{ threshold: 0.75, maxWaste: 0.25 }, { threshold: 0.5, maxWaste: 0.25 }, { threshold: 0.3, maxWaste: 0.25 }]);
  const first = options.reduce((a, b) => (b.cost < a.cost ? b : a));
  const later = raidOptions(g, data, sim, 'feeble', { foods: raidFoods(g, sim).filter(f => f.id === first.food), eats: raidEats(g, sim).slice(1) });
  assert.deepEqual(later.map(o => o.food + ':' + o.eat.threshold), [first.food + ':0.5', first.food + ':0.3']);
  const odds = raidsOf(g, data, sim), least = Math.min(...[...options, ...later].filter(o => o.cleared > 0).map(o => o.cost));
  near(odds.feeble.cost, least);
  assert.deepEqual(Object.keys(odds.feeble.fed), [odds.feeble.food]);
  // the rates of the plan: a clear's food is what its runs were fed, by the clear
  const rates = currentRates(g, data, sim);
  near(rates.raids.feeble.food[odds.feeble.food], odds.feeble.fed[odds.feeble.food] / odds.feeble.cleared);
  assert.deepEqual(rates.raids.feeble.eat, odds.feeble.eat);
  // a dungeon no way clears stays on the best food at the game's setting (the Dire Dungeon at level 50)
  assert.ok(odds.dire.cleared === 0 && odds.dire.food === 'octopus' && odds.dire.eat.threshold === 0.75);
  // an account whose own auto-eat setting is another: that setting is one more to try, and its own is left as it was
  sim.autoEat = { hpThreshold: 0.6, maxWaste: 0 };
  assert.deepEqual(raidEats(g, sim).map(e => e.threshold), [0.75, 0.6, 0.5, 0.3]);
  near(raidOptions(g, data, sim, 'feeble')[0].cost, options[0].cost);
  assert.ok(raidsOf(g, data, sim).feeble.cost <= least + 1e-9);
  assert.deepEqual(sim.autoEat, { hpThreshold: 0.6, maxWaste: 0 });
});

test('real game: the odds of the fights and of the dungeon runs are kept for every state the account has been in: after a level more and back again nothing is played a second time (a builder tries a step and puts the account back, over and over)', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[Math.min(25, g.G.maxLevelFor(k))] - skills[k].xp);
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  let played = 0;
  const roll = g.rollWith;
  g.rollWith = fn => { played++; return roll.call(g, fn); };
  try {
    const fights = fightsOf(g, data, sim), runs = raidsOf(g, data, sim, { runs: 3 }), first = played;
    assert.ok(first > 0 && Object.keys(runs).length > 0);
    fightsOf(g, data, sim); raidsOf(g, data, sim, { runs: 3 });
    assert.equal(played, first); // the same state: kept
    const was = { ...skills.heft };
    Object.assign(skills.heft, { level: was.level + 1, xp: data.xpTable[was.level + 1] }); sim.touch();
    fightsOf(g, data, sim); raidsOf(g, data, sim, { runs: 3 });
    const more = played;
    assert.ok(more > first); // another account: played
    Object.assign(skills.heft, was); sim.touch();
    assert.deepEqual(fightsOf(g, data, sim), fights);
    assert.deepEqual(raidsOf(g, data, sim, { runs: 3 }), runs);
    assert.equal(played, more); // back: what was played for it is still there
  } finally { g.rollWith = roll; }
});

test('real game: a plan uses a Barter panel up by its trades: sold to its best sell row, or to its resource rows alone, each way with its gold, what it sells (a piece crafted to be sold as its materials and its crafting XP) and how often it is sold out; an account that owes Alms its gold sells panels, and its plan is shorter for it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[Math.min(99, g.G.maxLevelFor(k))] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves', 'belt']) { sim.items.set('starfallen_' + piece, 1); sim.equip(sim.loadout, 'starfallen_' + piece); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // (`trades: 'sell'`: by the highest price alone; the ways by a plan's own prices are the test after this one)
  const plan = planOf(g, data, sim, { inputs: true, queue: false, trades: 'sell' }), ways = plan.rates.panel.ways, [sell, resource] = ways;
  assert.deepEqual(ways.map(w => w.id), ['sell', 'sell:resource']);
  // (all six rows at Barter 99: a sell row of a known price in 97.7% of the panels, among the three resource rows in 7 of 8)
  assert.ok(Math.abs(sell.traded - 0.977) < 0.002 && Math.abs(resource.traded - 0.875) < 1e-4, sell.traded + ' ' + resource.traded);
  // (an estimate by rules barter.panelOdds and barter.panelPrice as they are read: 1.4M gold a panel, 0.13M from the resource rows alone)
  assert.ok(sell.gold > 1.3e6 && sell.gold < 1.5e6 && resource.gold > 1.2e5 && resource.gold < 1.4e5, sell.gold + ' ' + resource.gold);
  // nothing sold is a piece of equipment: its materials are, and the craft pays its XP
  const world = sim.log.world;
  assert.ok(Object.keys(sell.uses).every(id => world.items[id].type !== 'equipment') && sell.uses.starfallen_bar > 100);
  assert.ok(sell.xp.smith > 0 && sell.xp.craft > 0 && sell.xp.imbue > 0 && Object.keys(resource.xp).length === 0);
  // the plan sells panels, and is shorter than the plan that may not (`trades: false`: a panel pays its XP for nothing there)
  const sold = (plan.x.get('panel:sell') || 0) + (plan.x.get('panel:sell:resource') || 0);
  assert.ok(sold > 10, sold + ' panels');
  const without = planOf(g, data, sim, { inputs: true, queue: false, trades: false });
  assert.equal(without.rates.panel.ways, undefined);
  assert.ok(plan.hours < without.hours - 100, plan.hours + ' against ' + without.hours);
  // what is planned to be had now (`now`: a step of a chain) sells panels too, where it counts what things take:
  // the ways are the account's own. Where it does not, a panel would pay its XP for nothing, and there is none.
  const step = { now: true, only: [], crafts: [], quests: [], spent: true };
  assert.deepEqual(boundModel(planInput(g, data, sim, { ...step, inputs: true, trades: 'sell' }).input).columns.filter(c => c.id.startsWith('panel')).map(c => c.id), ['panel:sell', 'panel:sell:resource']);
  assert.equal(planInput(g, data, sim, step).input.rules.panel, null);
});

test('real game: a plan trades its panels by its own prices (panelPriced): all charges to the row worth the most a unit at what gold and things are worth to the plan, buys included; such ways are added until none is worth more, and the plan is shorter than by the highest price alone', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[Math.min(99, g.G.maxLevelFor(k))] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves', 'belt']) { sim.items.set('starfallen_' + piece, 1); sim.equip(sim.loadout, 'starfallen_' + piece); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // by the highest price alone (`trades: 'sell'`): the two ways of before
  const plain = planOf(g, data, sim, { inputs: true, queue: false, trades: 'sell' });
  assert.deepEqual(plain.rates.panel.ways.map(w => w.id), ['sell', 'sell:resource']);
  // its prices make a way more, kept for the game: the next plan has it as a column
  const first = panelPriced(g, sim, plain);
  // (its number goes on from the ways the game holds already: a test before may have left some)
  assert.match(first, /^by:\d+$/);
  const kept = planInput(g, data, sim, { inputs: true, queue: false });
  const way = kept.rates.panel.ways.find(w => first === w.id), col = boundModel(kept.input).columns.find(c => c.id === 'panel:' + first);
  assert.ok(way.traded > 0.5 && way.traded <= 1 && way.gold > 1e5 && way.paid > 0 && Object.keys(way.makes).length > 0, JSON.stringify([way.traded, way.gold, way.paid]));
  assert.ok(col.uses.gold === way.paid && col.makes.gold === way.gold && Object.keys(col.makes).some(k => k.startsWith('item:')));
  // a step of a chain (`now`) has the ways kept too, and makes none itself
  assert.ok(boundModel(planInput(g, data, sim, { now: true, only: [], crafts: [], quests: [], spent: true, inputs: true }).input).columns.some(c => c.id === 'panel:' + first));
  // a plan adds such ways until they bring no more (planOf, `trades` true), plays them, and is shorter (an
  // estimate: 2% and more at all 99)
  const plan = planOf(g, data, sim, { inputs: true, queue: false }), priced = plan.rates.panel.ways.filter(w => w.id.startsWith('by:'));
  assert.ok(priced.length >= 5 && plan.rates.panel.ways[0].id === 'sell', plan.rates.panel.ways.map(w => w.id).join(' '));
  assert.ok(priced.some(w => plan.x.get('panel:' + w.id) > 1), 'none played');
  assert.ok(plan.hours < plain.hours * 0.98, plan.hours + ' against ' + plain.hours);
  // asked again, the plan goes on from the ways kept: no longer, and within half a hundredth (the ways come to
  // rest slowly, and where the rounds stop hangs on the prices of each round: 0.12% between two runs seen)
  const again = planOf(g, data, sim, { inputs: true, queue: false });
  assert.ok(again.hours <= plan.hours * (1 + 1e-9) && again.hours > plan.hours * 0.995, again.hours + ' against ' + plan.hours);
});

test('real game: an account that owns Trader\'s Charm flips a row of every panel where that promises anything: its ways of trading a panel pay more, nearly every panel is traded, and its plan is shorter', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[Math.min(99, g.G.maxLevelFor(k))] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves', 'belt']) { sim.items.set('starfallen_' + piece, 1); sim.equip(sim.loadout, 'starfallen_' + piece); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const without = planOf(g, data, sim, { inputs: true, queue: false, trades: 'sell' }), [plain] = without.rates.panel.ways;
  sim.d.unlocks = { ...(sim.d.unlocks || {}), barterCharms: { ...((sim.d.unlocks || {}).barterCharms || {}), traders_charm: true } }; sim.touch();
  const owned = planOf(g, data, sim, { inputs: true, queue: false, trades: 'sell' }), [sell, resource] = owned.rates.panel.ways;
  // (by the highest price: a buy row of a dear piece is flipped to sell it. An estimate by rules barter.panelOdds
  // and barter.panelPrice as they are read: 1.4M gold a panel without the Charm, over 2M with it)
  assert.deepEqual([sell.id, resource.id], ['sell', 'sell:resource']);
  assert.ok(sell.gold > plain.gold * 1.3 && sell.gold < plain.gold * 2, sell.gold + ' against ' + plain.gold);
  assert.ok(sell.traded > 0.999 && sell.traded <= 1 && resource.traded > 0.99, sell.traded + ' ' + resource.traded);
  assert.ok(owned.hours < without.hours - 100, owned.hours + ' against ' + without.hours);
  // the ways by a plan's own prices flip rows too
  const id = panelPriced(g, sim, owned), way = planInput(g, data, sim, { inputs: true, queue: false }).rates.panel.ways.find(w => w.id === id);
  assert.ok(way.traded > 0.98 && way.traded <= 1, way.id + ' ' + way.traded); // (a few panels are worth no trade at those prices, flipped or not)
});

test('real game: an account that owns the Master\'s Writ writes a task a day: each activity it has the level for can be written at the writ\'s own size (its lever up or down) with the walk to its nearest place, stood at before or not (the walk there comes first, and is the task\'s own); the plan has a writ a day and today\'s at hand', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), G = g.G;
  const key = 'fish/raw_shrimp', a = sim.log.world.activities.get(key);
  const read = (over = {}) => planInput(g, data, sim, { inputs: true, ...over });
  // not owned: no writ, nothing written
  const none = read();
  assert.deepEqual([none.input.rules.writsPerDay || 0, none.input.rules.writsAtHand || 0, none.rates.activity[key].written], [0, 0, undefined]);
  sim.book.owned.add(sim.log.entries.find(e => e.id.endsWith('/masters_writ')).id);
  // owned: a writ a day and today's at hand (not in a step of a chain: today's was at hand once)
  const far = read();
  assert.deepEqual([far.input.rules.writsPerDay, far.input.rules.writsAtHand], [1, 1]);
  assert.equal(read({ now: true, only: [], spent: true }).input.rules.writsAtHand, 0);
  // the account has stood at none of the activity's places. It walks to the nearest and writes the task there: the
  // walk a task written for that place would have had. So: written at the lever's top and bottom, each a task of
  // the middle size of the lever's range, with the way to the nearest place and the trips to the bank of that size
  assert.ok(!a.nodes.some(n => sim.seen.has(n)));
  const w = far.rates.activity[key].written;
  const middle = lever => { const r = sim.queue.sizeRange(key, lever); return (r.min + r.max) / 2; };
  assert.deepEqual(w.map(x => [x.lever, x.size]), [[G.LEVER_MAX, middle(G.LEVER_MAX)], [G.LEVER_MIN, middle(G.LEVER_MIN)]]);
  assert.ok(w[0].size > w[1].size && w[0].walk >= w[1].walk && w[1].walk > 0, JSON.stringify(w));
  // having stood at them changes nothing
  for (const n of a.nodes) sim.seen.add(n);
  sim.touch();
  assert.deepEqual(read().rates.activity[key].written, w);
  // an activity above the account's level is not written
  const high = [...sim.log.world.activities].find(([, x]) => x.nodes && x.nodes.length && x.level > sim.account.skills[x.skill].level);
  assert.equal(far.rates.activity[high[0]] && far.rates.activity[high[0]].written, undefined);
  // the plan's model has the written task, and a plan with it is no longer than one without
  const cols = boundModel(read().input).columns.filter(c => c.id.startsWith('write:')).map(c => c.id);
  assert.ok(cols.includes('write:' + key) && cols.includes('write:' + key + '~1') && !cols.some(id => id.startsWith('write:' + high[0])), cols.join());
  const withWrit = planOf(g, data, sim, { inputs: true, trades: 'sell' });
  sim.book.owned.delete(sim.log.entries.find(e => e.id.endsWith('/masters_writ')).id);
  const without = planOf(g, data, sim, { inputs: true, trades: 'sell' });
  assert.ok(withWrit.hours <= without.hours * (1 + 1e-9), withWrit.hours + ' against ' + without.hours);
});

test('real game: an account with a bow on its ranged loadout beside its melee set fights a mob either way: each way has its family, the ranged way uses up its arrows, and the damage of a way pays the skills of its own style alone', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[50] - skills[k].xp);
  for (const id of ['titanium_dagger', 'titanium_shield', 'titanium_helmet', 'titanium_platebody', 'titanium_platelegs', 'titanium_gloves', 'titanium_belt']) { sim.items.set(id, 1); sim.equip(sim.loadout, id); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const main = sim.loadout, trained = () => Object.fromEntries(planInput(g, data, sim).input.best.damage.trains.map(t => [t.id, t.family || null]));
  // the melee set alone: every way of every fight is a melee way, and its damage pays Strike or Heft; the skills
  // of the styles it has no loadout of are still paid as if it fought as well in them (no family: any damage)
  const plain = currentRates(g, data, sim);
  assert.deepEqual(plain.styles.map(s => [s.family, s.loadout]), [['melee', main]]);
  assert.ok(Object.values(plain.mobs).every(m => m.family === 'melee' && (m.ways || []).every(w => w.family === 'melee' && !w.ammo)));
  assert.deepEqual(trained(), { strike: 'melee', heft: 'melee', sight: null, draw: null, focus: null, surge: null });
  // a bow and its arrows on the ranged loadout: the mobs it beats with the bow have a ranged way beside the melee
  // ones, which uses up arrows (one an attack, less what the Arrow Saver keeps)
  sim.items.set('scales_bow', 1); sim.items.set('scales_arrow', 1000); sim.equip('range_1', 'scales_bow'); sim.equip('range_1', 'scales_arrow'); sim.touch();
  const both = currentRates(g, data, sim);
  assert.equal(sim.loadout, main);
  assert.deepEqual(both.styles.map(s => [s.family, s.loadout]), [['melee', main], ['range', 'range_1']]);
  const shot = Object.entries(both.mobs).filter(([, m]) => (m.ways || []).some(w => w.family === 'range'));
  assert.ok(shot.length > 0);
  for (const [id, m] of shot) {
    const ranged = m.ways.filter(w => w.family === 'range'), melee = m.ways.filter(w => w.family === 'melee');
    assert.ok(ranged.every(w => w.ammo && w.ammo.scales_arrow > 0) && melee.every(w => !w.ammo), id + ' ' + JSON.stringify(m.ways));
    if (plain.mobs[id]) assert.equal(m.family, 'melee'); // (the way picked first is the main loadout's where that beats the mob)
  }
  // Sight and Draw are now paid by the damage of the ranged ways alone
  assert.deepEqual(trained(), { strike: 'melee', heft: 'melee', sight: 'range', draw: 'range', focus: null, surge: null });
  // held to the reach of the plan before the bow (heldReach's `styles`), the ranged skills are paid as they were:
  // a style newly had is no loss of the step that brings it
  assert.deepEqual([heldReach({ rates: plain }).styles, heldReach({ rates: both }).styles], [['melee'], ['melee', 'range']]);
  const held = Object.fromEntries(planInput(g, data, sim, { reach: heldReach({ rates: plain }) }).input.best.damage.trains.map(t => [t.id, t.family || null]));
  assert.deepEqual(held, { strike: 'melee', heft: 'melee', sight: null, draw: null, focus: null, surge: null });
  const model = boundModel(planInput(g, data, sim, { inputs: true }).input), col = id => model.columns.find(c => c.id === id);
  assert.equal(col('train:sight').uses['style:range'], 1);
  assert.equal(col('train:strike').uses['style:melee'], 1);
  const [mob, m] = shot.find(([id]) => plain.mobs[id]), i = m.ways.findIndex(w => w.family === 'range');
  assert.ok(col('feed:' + mob + ':' + i).makes['style:range'] > 0 && col('feed:' + mob + ':' + i).uses['item:scales_arrow'] > 0, JSON.stringify(col('feed:' + mob + ':' + i)));
});
