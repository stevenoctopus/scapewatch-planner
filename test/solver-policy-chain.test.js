// A chain of steps costed one after the other (src/solver/policy/chain.js): each step alone at the rates the steps
// before it give, the XP it pays carried on, the plan of the rest last. Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chainPlan, stepCost, stepPlan, poolDraw } from '../src/solver/policy/chain.js';
import { orderPlan } from '../src/solver/policy/order.js';
import { planOf } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';

test('real game: a chain of no steps is the plan of the account as it is', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const chain = chainPlan(g, data, sim, []);
  near(chain.hours, planOf(g, data, sim, { inputs: true }).hours);
  assert.deepEqual(chain.steps, []);
  near(chain.rest, chain.hours);
});

test('real game: a rest held to a reach: only the mobs and dungeons named are at the account\'s own figures, the others stay at the floor\'s as if not beaten yet', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const full = planOf(g, data, sim, { inputs: true }), beaten = Object.keys(full.rates.mobs);
  assert.ok(beaten.length >= 2, beaten.join());
  // held to all it beats: the plan as it is; held to one mob: the others cost no HP and no time of the account's own
  near(planOf(g, data, sim, { inputs: true, reach: { mobs: beaten, raids: Object.keys(full.rates.raids) } }).hours, full.hours);
  const one = planOf(g, data, sim, { inputs: true, reach: { mobs: beaten.slice(0, 1), raids: [] } });
  assert.deepEqual(Object.keys(one.rates.mobs), beaten.slice(0, 1));
  assert.ok(one.hours < full.hours - 1, one.hours + ' against ' + full.hours);
  assert.deepEqual(Object.keys(planOf(g, data, sim, { inputs: true }).rates.mobs), beaten); // and the account's rates are left as they were
  // a chain's rest takes the same reach
  near(chainPlan(g, data, sim, [], { reach: { mobs: beaten.slice(0, 1), raids: [] } }).hours, one.hours);
});

test('real game: the dagger, then the lantern: each step costs its own hours at the rates before it, and the XP it pays is carried on', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), order = [{ craft: 'copper_dagger' }, lantern];
  const before = JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]);
  const chain = chainPlan(g, data, sim, order), whole = orderPlan(g, data, sim, order.map(s => [s]));
  assert.deepEqual(chain.steps.map(s => s.step), order);
  const [dagger, light] = chain.steps;
  // the dagger alone: ore mined and bars smelted, well under an hour, paying Mine and Smith XP and no fight
  assert.ok(dagger.hours > 0.01 && dagger.hours < 1, 'dagger ' + dagger.hours);
  assert.ok(dagger.xp.mine > 0 && dagger.xp.smith > 0 && !dagger.xp.slay, JSON.stringify(dagger.xp));
  // the lantern alone, armed: its 500 kills on task and their food, and the walks to those tasks; Slay XP on the way
  assert.ok(light.hours > 15 && light.hours < 45, 'lantern ' + light.hours);
  assert.ok(light.xp.slay > 0 && light.xp.fish > 0, JSON.stringify(light.xp));
  // the damage of those kills pays XP though the step asks for none: to Life, and to one attack and one defence
  // skill, whichever the toggles are on (Heft and Defend, or Strike and Dodge), not to both of a pair
  const pair = (a, b) => (light.xp[a] > 0) !== (light.xp[b] > 0);
  assert.ok((light.xp.heft || light.xp.strike) > 5000 && light.xp.life > 0 && pair('heft', 'strike') && pair('defend', 'dodge'), JSON.stringify(light.xp));
  near(chain.hours, dagger.hours + light.hours + chain.rest);
  // the two steps cost about what the two phases of one programme do (which may share work between them)
  near(dagger.hours + light.hours, whole.phases[0].hours + whole.phases[1].hours, 0.05);
  // the levels that XP gives count in the rest, which one programme does not know of: the chain is under it (the
  // Fish and Cook levels of the food eaten take the account's Fortress runs deeper, and most of the rest is the Fortress)
  assert.ok(chain.hours < whole.hours && chain.hours > 0.8 * whole.hours, chain.hours + ' against ' + whole.hours);
  // and the lantern is behind the rest: the rest is under the plan of an account that has only made the dagger
  assert.ok(chain.rest < chainPlan(g, data, sim, [order[0]]).rest - 500);
  // the account is as it was
  assert.equal(JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
});

test('real game: a level as a step: its XP is what the step costs, and a step the account cannot take throws', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const chain = chainPlan(g, data, sim, [{ skill: 'fish', level: 10 }]);
  assert.ok(chain.steps[0].hours > 0.5 && chain.steps[0].hours < 6, 'fish 10 ' + chain.steps[0].hours);
  assert.ok(chain.steps[0].xp.fish >= data.xpTable[10] - 1e-6);
  assert.throws(() => chainPlan(g, data, sim, [{ skill: 'fish', level: 10 }, { skill: 'fish', level: 5 }]), /chain: fish 5 is reached already/);
});

test('real game: a Luck level as a step costs the Lucky tasks that pay it: no XP is at hand for entries not had yet', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const cost = stepCost(g, data, sim, { skill: 'luck', level: 10 });
  assert.ok(cost.hours > 0.1 && cost.xp.luck >= data.xpTable[10], JSON.stringify(cost).slice(0, 300));
});

test('real game: a quest reward as a step: the levels its quest asks are what the step costs, and nothing more once they are had', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), reward = 'quest_unlocks/enchanted_instrument_q1'; // quest mastery_bard_discover: Bard 80 and Discover 80
  const cost = stepCost(g, data, sim, reward);
  assert.ok(cost.hours > 100, 'hours ' + cost.hours);
  for (const skill of ['bard', 'discover']) assert.ok(cost.xp[skill] >= data.xpTable[80] - 1, skill + ' ' + cost.xp[skill]);
  for (const skill of ['bard', 'discover']) Object.assign(sim.account.skills[skill], { level: 80, xp: data.xpTable[80] });
  assert.ok(stepCost(g, data, sim, reward).hours < 0.01);
});

test('real game: a pool as a step: the next new member, whichever luck gives, for one hit; a member asked for by name comes when luck has it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), light = 'chest_d1/enchanted_lantern_d1', pool = { pool: 'chest_d1' };
  const members = sim.log.entries.filter(e => (e.need.ways || []).some(w => w.pool && w.pool.id === 'chest_d1')).map(e => e.id);
  // the member luck gives: one of the pool's, the same for the same account and luck, another for another luck sooner or later
  const got = poolDraw(sim, 'chest_d1');
  assert.ok(members.includes(got) && poolDraw(sim, 'chest_d1') === got);
  assert.ok(new Set([1, 2, 3, 4, 5, 6].map(luck => poolDraw(sim, 'chest_d1', { luck }))).size > 1);
  // two hits one after the other: two different members, each for one hit of the pool
  const two = chainPlan(g, data, sim, [pool, pool], { rest: false });
  assert.equal(two.steps[0].got, got);
  assert.ok(members.includes(two.steps[1].got) && two.steps[1].got !== got);
  const hit = stepCost(g, data, sim, { pool: 'chest_d1', got: light }).hours;
  near(two.steps[0].hours, hit, 1e-3);
  // the lantern by name: at half the weight of the 30 others it comes after 20 of them on average, 21 hits
  // (the chests of a hit take the same work each, so about 21 times the hours)
  const named = stepCost(g, data, sim, light).hours;
  assert.ok(named > 15 * hit && named < 22 * hit, named + ' against ' + hit);
  // a pool with nothing left to give is no step
  for (const id of members) sim.book.owned.add(id);
  try { assert.equal(poolDraw(sim, 'chest_d1'), null); assert.throws(() => stepCost(g, data, sim, pool), /chain: pool chest_d1 has nothing left/); }
  finally { for (const id of members) sim.book.owned.delete(id); }
});

test('real game: a talent as a step: no hours, the node held for every step after it and for the rest, and the account left as it was', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const node = sim.talents('fortify').open[0], step = { talent: node, tree: 'fortify' };
  const bare = chainPlan(g, data, sim, []), chain = chainPlan(g, data, sim, [step]);
  assert.deepEqual(chain.steps, [{ step, hours: 0, xp: {} }]);
  // the first ring of the Fortify tree is movement speed: every walk of the rest is quicker
  assert.ok(chain.hours < bare.hours - 1, chain.hours + ' against ' + bare.hours);
  assert.deepEqual(sim.d.raidTrees.fortify.allocated, []);
  // the same plan as that of the account with the node allocated
  sim.talent('fortify', node);
  near(planOf(g, data, sim, { inputs: true }).hours, chain.hours);
  // a second node needs a second point: a new account has one
  assert.throws(() => chainPlan(g, data, sim, [{ talent: sim.d.raidTrees.fortify.allocated[0] === 'fortify_n1' ? 'fortify_n2' : 'fortify_n1', tree: 'fortify' }], { rest: false }), /no_points/);
});

test('real game: a Fortify level as a step costs the Fortress runs of the account\'s own party that pay its XP', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const c = stepCost(g, data, sim, { skill: 'fortify', level: 10 });
  assert.ok(c.hours > 0.01 && c.hours < 10, String(c.hours));
  assert.ok(c.xp.fortify >= data.xpTable[10] - 1e-6);
  // and the level it gives is a talent point for the steps after it: two nodes of the Fortify tree can be held then
  const open = sim.talents('fortify').open, chain = chainPlan(g, data, sim, [{ talent: open[0], tree: 'fortify' }, { skill: 'fortify', level: 10 }, { talent: open[1], tree: 'fortify' }], { rest: false });
  assert.deepEqual(chain.steps.map(s => s.hours > 0), [false, true, false]);
});

test('real game: a step\'s own plan: the answer of its step alone with its prices, for whoever plays the step', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const p = stepPlan(g, data, sim, lantern), c = stepCost(g, data, sim, lantern);
  near(p.hours, c.hours);
  assert.deepEqual(p.xp, c.xp);
  // the answer is kills of the Rage Slime on its task; a loot roll of it is worth hours of the step, one of another mob none
  assert.ok(p.x.get('kill:feeble_rage_slime') > 0 || p.x.get('luckykill:feeble_rage_slime') > 0);
  assert.ok(p.worth({ makes: { 'lootRoll:feeble_rage_slime': 1 } }) > 0);
  const other = [...p.model.columns].find(col => /^kill:/.test(col.id) && col.id !== 'kill:feeble_rage_slime');
  assert.equal(p.worth({ makes: { ['lootRoll:' + other.id.slice(5)]: 1 } }), 0);
  assert.ok(p.rates.mobs.feeble_rage_slime && p.model.columns.length > 0);
  // what is at hand only once (reroll credits, the tools ready today) is not at hand anew in every step
  assert.equal(p.model.resources['slot:lucky'].free, 0);
  // a talent's plan is nothing to play
  const t = stepPlan(g, data, sim, { talent: sim.talents('fortify').open[0], tree: 'fortify' });
  assert.deepEqual([t.hours, t.xp, t.model], [0, {}, null]);
});

test('real game: a step walks to whole tasks: the dagger\'s ten ore are a part of one task of ore, and the whole walk to it is in the step', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const p = stepPlan(g, data, sim, { craft: 'copper_dagger' });
  // the tasks of the answer, by activity
  const tasks = {};
  for (const c of p.model.columns) if (c.walk && p.x.get(c.id) > 1e-9) { const key = c.id.slice(c.id.indexOf(':') + 1); tasks[key] = (tasks[key] || 0) + p.x.get(c.id) * c.task.per; }
  assert.ok(tasks['mine/copper_ore'] > 0 && tasks['mine/copper_ore'] < 1 && tasks['smith/copper_bar'] > 0 && tasks['smith/copper_bar'] < 1, JSON.stringify(tasks));
  // each is walked to once, whole: the step is the answer's hours and the rest of those walks
  const walk = key => (p.rates.activity[key] || p.rates.mobs[key]).walk;
  const walks = Object.keys(tasks).reduce((t, key) => t + Math.ceil(tasks[key] - 1e-9) * walk(key), 0), rest = Object.entries(tasks).reduce((t, [key, n]) => t + (Math.ceil(n - 1e-9) - n) * walk(key), 0);
  near(p.whole, rest / 3600);
  assert.ok(p.hours > walks / 3600 && p.hours < walks / 3600 + 0.2, p.hours + ' against walks of ' + walks / 3600);
  assert.deepEqual(stepCost(g, data, sim, { craft: 'copper_dagger' }).hours, p.hours);
  // and the seconds walked pay their Vigor XP
  assert.ok(p.xp.vigor >= walks * p.rates.walkXp * (1 - 1e-9), p.xp.vigor + ' Vigor XP against ' + walks * p.rates.walkXp);
  // a step of many tasks walks to the next whole one: under one more walk of each activity it plays
  const far = stepPlan(g, data, sim, { skill: 'fish', level: 10 });
  assert.ok(far.whole >= 0 && far.whole < 3 * far.rates.activity['fish/raw_shrimp'].walk / 3600, 'whole walks ' + far.whole);
});
