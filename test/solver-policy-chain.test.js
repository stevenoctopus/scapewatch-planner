// A chain of steps costed one after the other (src/solver/policy/chain.js): each step alone at the rates the steps
// before it give, the XP it pays carried on, the plan of the rest last. Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chainPlan, chainCan, stepCost, stepPlan, poolDraw } from '../src/solver/policy/chain.js';
import { orderPlan } from '../src/solver/policy/order.js';
import { planOf, planInput, planDefaults, farHours, heldReach, hadReach } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
// the tests here of other things: an account that does no quest by the way (the last test is of the quests)
planDefaults.quests = false;
const withQuests = fn => { planDefaults.quests = true; try { return fn(); } finally { planDefaults.quests = false; } };
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';

test('real game: a chain of no steps is the plan of the account as it is', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const chain = chainPlan(g, data, sim, []);
  near(chain.hours, planOf(g, data, sim, { inputs: true }).hours);
  assert.deepEqual(chain.steps, []);
  near(chain.rest, chain.hours);
});

test('real game: a rest held to a reach: only the mobs and dungeons named are at the account\'s own figures alone, the others keep the floor\'s way beside their own, so reaching them is no loss', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const full = planOf(g, data, sim, { inputs: true }), beaten = Object.keys(full.rates.mobs);
  assert.ok(beaten.length >= 2, beaten.join());
  // held to all it beats: the plan as it is; held to one mob: the others' rolls can be had at the floor's time too
  near(planOf(g, data, sim, { inputs: true, reach: { mobs: beaten, raids: Object.keys(full.rates.raids) } }).hours, full.hours);
  const one = planOf(g, data, sim, { inputs: true, reach: { mobs: beaten.slice(0, 1), raids: [] } });
  assert.deepEqual(Object.keys(one.rates.mobs), beaten);
  assert.deepEqual(beaten.filter(id => one.rates.mobs[id].both), beaten.slice(1));
  const paid = id => Object.keys(one.model.columns.find(c => c.id === id).makes).some(k => /^xp:slay$/.test(k));
  assert.deepEqual([paid('kill:' + beaten[1]), paid('kill:' + beaten[1] + '@far'), one.model.columns.some(c => c.id === 'kill:' + beaten[0] + '@far')], [true, false, false]);
  // held to nothing: the account earns no XP of its own by that reading, and the floor's way keeps its XP
  const bare = planOf(g, data, sim, { inputs: true, reach: { mobs: [], raids: [] } });
  assert.ok(Object.keys(bare.model.columns.find(c => c.id === 'kill:' + beaten[0] + '@far').makes).some(k => /^xp:slay$/.test(k)));
  assert.deepEqual([bare.model.columns.some(c => c.id === 'fight'), one.model.columns.some(c => c.id === 'fight')], [true, false]);
  assert.ok(one.hours < full.hours - 1, one.hours + ' against ' + full.hours);
  assert.deepEqual(Object.keys(planOf(g, data, sim, { inputs: true }).rates.mobs), beaten); // and the account's rates are left as they were
  // a chain says what of its rest is still at the floor's figures (plan.js farHours)
  const far = farHours(full.model.columns, full.x, full.rates).hours;
  assert.ok(far > 0);
  near(chainPlan(g, data, sim, []).restFar, far);
  // a chain's rest takes the same reach
  near(chainPlan(g, data, sim, [], { reach: { mobs: beaten.slice(0, 1), raids: [] } }).hours, one.hours);
});

test('real game: what an account once beat or cleared stays its own (`had`): a mob or dungeon its dry runs do not give it now is in the plan at the figures it had, one they give now at today\'s; a chain carries it on from step to step', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.account.addXp('slay', data.xpTable[10] - sim.account.skills.slay.xp); // (the Feeble dungeon can be entered)
  const full = planOf(g, data, sim, { inputs: true }), beaten = Object.keys(full.rates.mobs), lost = Object.keys(full.rates.fights).find(id => !full.rates.mobs[id]);
  assert.ok(beaten.length > 0 && lost, beaten.join());
  assert.deepEqual([Object.keys(full.rates.raids), Object.keys(full.rates.raidTries)], [[], ['feeble']]); // (it enters the dungeon and never clears it)
  assert.deepEqual(hadReach(full), { mobs: full.rates.mobs, raids: {}, bands: [] });
  const had = { mobs: { [lost]: { seconds: 100, taken: 5 }, [beaten[0]]: { seconds: 1, taken: 0 } }, raids: { feeble: { seconds: 300, hp: 20, times: [300], delve: 500 } }, bands: [] };
  const plan = planOf(g, data, sim, { inputs: true, had });
  assert.deepEqual(plan.rates.mobs[lost], had.mobs[lost]);
  assert.deepEqual(plan.rates.mobs[beaten[0]], full.rates.mobs[beaten[0]]); // (what it beats now: at today's figures)
  // (no tries on food beside the clears it had: the tries with no food alone, where it has a food to try on)
  const bare = (full.rates.raidTries.feeble.ways || []).find(w => w.bare);
  assert.deepEqual([plan.rates.raids, plan.rates.raidTries, plan.rates.earned.delve], [had.raids, bare ? { feeble: bare } : {}, true]);
  // its kills pay Slay XP and its clears Delve XP as the account's own do; a dungeon it never cleared pays none then
  const makes = (p, id) => p.model.columns.find(c => c.id === id).makes;
  assert.ok(makes(plan, 'kill:' + lost)['xp:slay'] > 0 && makes(plan, 'run:feeble')['xp:delve'] === 500 && !makes(plan, 'run:dire')['xp:delve'], JSON.stringify(makes(plan, 'run:dire')));
  assert.deepEqual(hadReach(plan), { mobs: plan.rates.mobs, raids: had.raids, bands: [] });
  assert.deepEqual(Object.keys(planOf(g, data, sim, { inputs: true }).rates.mobs), beaten); // (the account's rates are left as they were)
  // held to a reach as well (the builder's measure): one had that the reach does not name keeps the floor's way beside its own
  const one = planOf(g, data, sim, { inputs: true, had, reach: { mobs: beaten, raids: [] } });
  assert.deepEqual([!!one.rates.mobs[lost].both, !!one.rates.raids.feeble.both, one.rates.earned.delve], [true, true, false]);
  near(planOf(g, data, sim, { inputs: true, had, reach: heldReach(plan) }).hours, plan.hours);
  // a chain: its rest, and a step only a dungeon of the account's own pays
  near(chainPlan(g, data, sim, [], { had }).hours, plan.hours);
  const delve = { skill: 'delve', level: 2 };
  const ids = p => p.model.columns.map(c => c.id).filter(id => /^(run|try):/.test(id));
  assert.deepEqual([ids(stepPlan(g, data, sim, delve)), ids(stepPlan(g, data, sim, delve, { had }))], [['try:feeble', ...(bare ? ['try:feeble~bare'] : [])], ['run:feeble', ...(bare ? ['try:feeble~bare'] : [])]]);
  assert.ok(stepCost(g, data, sim, delve, { had }).hours > 0);
  // and it carries on what each step's plan had: whoever chooses the steps is told (the third argument)
  const seen = [];
  chainPlan(g, data, sim, (i, done, got) => { seen.push(got); return [delve, { skill: 'fish', level: 10 }][i]; }, { had, rest: false });
  assert.equal(seen.length, 3);
  assert.deepEqual(seen[0], had);
  for (const got of seen.slice(1)) {
    assert.deepEqual([Object.keys(got.mobs).sort(), got.raids, got.mobs[lost]], [[...beaten, lost].sort(), had.raids, had.mobs[lost]]);
    assert.equal(got.mobs[beaten[0]].seconds, full.rates.mobs[beaten[0]].seconds);
  }
  // with nothing had before: what the steps' plans beat
  const fresh = [];
  chainPlan(g, data, sim, (i, done, got) => { fresh.push(got); return [{ skill: 'fish', level: 10 }][i]; }, { rest: false });
  assert.deepEqual([fresh[0], Object.keys(fresh[1].mobs), fresh[1].raids], [{ mobs: {}, raids: {}, bands: [] }, beaten, {}]);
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
  // (and the tasks done while the rows offer no Rage Slime: a task done is an option of its row)
  assert.ok(light.hours > 15 && light.hours < 120, 'lantern ' + light.hours);
  assert.ok(light.xp.slay > 0 && light.xp.fish > 0, JSON.stringify(light.xp));
  // the damage of those kills pays XP though the step asks for none: to Life, and to one attack and one defence
  // skill, whichever the toggles are on (Heft and Defend, or Strike and Dodge), not to both of a pair
  const pair = (a, b) => (light.xp[a] > 0) !== (light.xp[b] > 0);
  assert.ok((light.xp.heft || light.xp.strike) > 5000 && light.xp.life > 0 && pair('heft', 'strike') && pair('defend', 'dodge'), JSON.stringify(light.xp));
  near(chain.hours, dagger.hours + light.hours + chain.rest);
  // the two steps cost no less than the two phases of one programme do: the programme plays any task at any time,
  // a step of the chain only what its rows offer (and whole tasks)
  assert.ok(dagger.hours + light.hours > 0.95 * (whole.phases[0].hours + whole.phases[1].hours), dagger.hours + light.hours + ' against ' + (whole.phases[0].hours + whole.phases[1].hours));
  // and the chain as a whole is of the programme's size (its rest counts the queue too, and the levels the steps' XP
  // gives: Fish and Cook 14 after the lantern's kills, so the rest's fights are fed perch where the programme's are
  // fed shrimp to the end, which takes a third off a new account's plan)
  // (2026-12-12: 1,401,072 hours against 3,229,720 once a step takes, of its answers of the same hours, the one worth
  // most to the rest: the XP the two steps pay by the way is more of what the rest is short of)
  assert.ok(chain.hours > 0.3 * whole.hours && chain.hours < 1.5 * whole.hours, chain.hours + ' against ' + whole.hours);
  // and the lantern is behind the rest: the rest is under the plan of an account that has only made the dagger
  assert.ok(chain.rest < chainPlan(g, data, sim, [order[0]]).rest - 500);
  // the account is as it was
  assert.equal(JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
});

test('real game: a level as a step: its XP is what the step costs, and a step the account cannot take throws', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const chain = chainPlan(g, data, sim, [{ skill: 'fish', level: 10 }]);
  // (a row has a fishing task among its options about one time in eight: most of the step is other tasks)
  assert.ok(chain.steps[0].hours > 0.5 && chain.steps[0].hours < 40, 'fish 10 ' + chain.steps[0].hours);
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
  assert.deepEqual(chain.steps, [{ step, hours: 0, xp: {}, tasks: {} }]);
  // the first ring of the Fortify tree is movement speed: every walk of the rest is quicker
  assert.ok(chain.hours < bare.hours - 1, chain.hours + ' against ' + bare.hours);
  assert.deepEqual(sim.d.raidTrees.fortify.allocated, []);
  // the same plan as that of the account with the node allocated
  sim.talent('fortify', node);
  near(chainPlan(g, data, sim, []).hours, chain.hours);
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

test('real game: a step walks to whole tasks: the tasks of its answer are walked to for the next whole number of them', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const p = stepPlan(g, data, sim, { craft: 'copper_dagger' });
  // the tasks of the answer and the seconds it walks for them: ore, bars, and whatever else the rows that offer them ask
  let tasks = 0, walked = 0, mine = 0;
  for (const c of p.model.columns) if (c.walk && p.x.get(c.id) > 1e-9) { tasks += p.x.get(c.id) * c.task.per; walked += p.x.get(c.id) * c.walk.seconds; if (/mine\/copper_ore/.test(c.id)) mine += p.x.get(c.id) * c.task.per; }
  assert.ok(mine > 0 && mine < 1 && tasks > mine, mine + ' of ' + tasks);
  // the step is the answer's hours and the rest of the walk to the next whole task, at the mean walk of its tasks
  near(p.whole, (Math.ceil(tasks) - tasks) * walked / tasks / 3600);
  assert.ok(p.whole > 0 && p.hours > p.whole && p.hours < 5, p.hours + ' with ' + p.whole);
  assert.deepEqual(stepCost(g, data, sim, { craft: 'copper_dagger' }).hours, p.hours);
  // and the seconds walked pay their Vigor XP
  assert.ok(p.xp.vigor >= (walked + p.whole * 3600) * p.rates.walkXp * (1 - 1e-6), p.xp.vigor + ' Vigor XP');
  // a step with nothing left to do walks nowhere
  for (const skill of ['bard', 'discover']) Object.assign(sim.account.skills[skill], { level: 80, xp: data.xpTable[80] });
  assert.equal(stepPlan(g, data, sim, 'quest_unlocks/enchanted_instrument_q1').whole, 0);
});

test('real game: a set as one step: its pieces are made in one programme, for no more than the pieces one by one (each of those pays its own share of a task, and walks to whole tasks by itself), and all of them are worn after it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const pieces = ['copper_dagger', 'copper_helmet', 'copper_gloves'], worn = () => Object.values(sim.d.equipmentLoadouts[sim.loadout] || {});
  const before = JSON.stringify(sim.d.equipmentLoadouts);
  const set = stepCost(g, data, sim, { craft: pieces }), each = pieces.map(craft => stepCost(g, data, sim, { craft }).hours);
  assert.ok(set.hours <= each.reduce((t, h) => t + h, 0) * (1 + 1e-6), set.hours + ' against ' + each);
  assert.ok(set.hours > Math.max(...each) * 1.5, set.hours + ' against ' + each);
  // along a chain the step after it is costed with every piece on, and the account is left as it was
  let then = null;
  const chain = chainPlan(g, data, sim, i => { if (i === 0) return { craft: pieces }; then = worn(); return null; }, { rest: false });
  assert.ok(pieces.every(id => then.includes(id)), 'worn: ' + then);
  near(chain.hours, set.hours);
  assert.equal(JSON.stringify(sim.d.equipmentLoadouts), before);
  assert.throws(() => stepCost(g, data, sim, { craft: ['copper_dagger', 'no_such_item'] }), /no recipe makes no_such_item/);
});

test('real game: a step for whoever plays it now (`spent` false) counts the rows and reroll credits at hand, and a credit can be given a price: what it is worth later', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), step = { skill: 'fish', level: 12 };
  const rerolls = p => [...p.x].reduce((t, [id, n]) => t + (id.startsWith('reroll:') ? n : 0), 0);
  const chain = stepPlan(g, data, sim, step), now = stepPlan(g, data, sim, step, { spent: false });
  assert.ok(now.hours < 0.8 * chain.hours, now.hours + ' against ' + chain.hours);
  assert.ok(rerolls(now) > 10 && rerolls(now) > rerolls(chain) + 10, rerolls(now) + ' against ' + rerolls(chain));
  // at an hour of play a credit no reroll is worth its credits; at a few seconds a credit they still are
  assert.ok(rerolls(stepPlan(g, data, sim, step, { spent: false, credit: 1 })) < 1e-6);
  assert.ok(rerolls(stepPlan(g, data, sim, step, { spent: false, credit: 20 / 3600 })) > 10);
});

test('real game: the lever credits a step brings are carried on: one to the shared pool for every level gained, one to a skill\'s own pool for every task of it finished; the account is left as it was', { skip }, () => {
  const g = game(), data = logData(), G = g.G, sim = gameSim(g, data, { seed: 1 });
  const before = structuredClone(sim.skillCredits), total = () => Object.values(sim.account.skills).reduce((t, s) => t + s.level, 0), levels = total();
  let then = null, gained = 0;
  const chain = chainPlan(g, data, sim, i => { if (i === 0) return { skill: 'fish', level: 10 }; then = structuredClone(sim.skillCredits); gained = total() - levels; return null; }, { rest: false });
  const step = chain.steps[0];
  assert.ok(step.tasks.fish > 1, JSON.stringify(step.tasks));
  assert.ok(gained >= 9);
  near(then.shared, before.shared + gained * G.TOTAL_CREDIT_PER_LEVEL_UP);
  near(then.own.fish, before.own.fish + step.tasks.fish * G.INDIVIDUAL_CREDIT_PER_TASK_COMPLETE);
  for (const [skill, n] of Object.entries(step.tasks)) near(then.own[skill], before.own[skill] + n * G.INDIVIDUAL_CREDIT_PER_TASK_COMPLETE);
  assert.deepEqual(sim.skillCredits, before);
});

test('real game: the rest of a chain with the lever credits its own tasks earn (`grown`): fewer hours than with the pools of its first day all the way, which it gives too', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const bare = chainPlan(g, data, sim, []), grown = chainPlan(g, data, sim, [], { grown: true });
  near(grown.restToday, bare.rest, 1e-7);
  assert.ok(grown.rest < 0.97 * bare.rest && grown.hours === grown.rest, grown.rest + ' against ' + bare.rest);
  assert.equal(bare.restToday, undefined);
});

test('real game: whether a chain of steps can be had at all, quickly (chainCan): its level steps taken as reached, without their plans, every other step tried as the account then is', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1', trowel = 'feeble/feeble_mushroom/enchanted_trowel_t1';
  const beaten = Object.keys(planOf(g, data, sim, { only: [lantern] }).rates.mobs), before = JSON.stringify(sim.account.skills);
  assert.ok(beaten.includes('feeble_rage_slime') && !beaten.includes('feeble_mushroom'), beaten.join());
  // the drop of a mob it beats can be had, after level steps too; the drop of one it does not beat cannot, as chainPlan says
  assert.equal(chainCan(g, data, sim, [lantern]), true);
  assert.equal(chainCan(g, data, sim, [{ skill: 'fish', level: 10 }, { skill: 'cook', level: 10 }, lantern]), true);
  assert.equal(chainCan(g, data, sim, [{ skill: 'fish', level: 10 }, trowel]), false);
  assert.throws(() => chainPlan(g, data, sim, [trowel], { rest: false }));
  // level steps alone are not tried, and the account is left as it was
  assert.equal(chainCan(g, data, sim, [{ skill: 'fish', level: 99 }]), true);
  assert.equal(JSON.stringify(sim.account.skills), before);
});

test('real game: a mob\'s drop that is gear and suits the loadout is put on once its step is behind the account (gear.js suits); one that does not suit is only owned', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend', 'slay']) sim.account.addXp(k, data.xpTable[30] - sim.account.skills[k].xp);
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() });
  const stab = 'feeble/feeble_spike_slime/stab_amulet_t1', range = 'feeble/feeble_boom_slime/range_amulet_t1';
  const necks = step => { const seen = []; chainPlan(g, data, sim, i => { seen.push(sim.d.equipmentLoadouts[sim.loadout].neck); return i === 0 ? step : null; }, { rest: false }); return seen; };
  // the Stab Amulet goes on behind its step (a dagger stabs); the Range Amulet adds nothing to a stab and stays off
  assert.deepEqual(necks(stab), [undefined, 'stab_amulet_t1']);
  assert.deepEqual(necks(range), [undefined, undefined]);
  assert.equal(sim.d.equipmentLoadouts[sim.loadout].neck, undefined); // (the account is left as it was)
  // and the rest is played with it on: fewer hours than after the other amulet, which is one entry more just the same
  const a = chainPlan(g, data, sim, [stab]), b = chainPlan(g, data, sim, [range]);
  assert.ok(a.rest < b.rest - 1, a.rest + ' against ' + b.rest);
});

test('real game: gear worn as a step of its own (a special won in the Chaos Dungeon): no hours, on the loadout for every step after it and for the rest; what is not owned cannot be worn', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[30] - sim.account.skills[k].xp);
  sim.items.set('aluminum_dagger', 1); sim.equip(sim.loadout, 'aluminum_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() });
  sim.book.owned.add(sim.chaosKey); sim.touch();
  assert.throws(() => chainPlan(g, data, sim, [{ wear: 'dual_wield_t1' }], { rest: false }), /chain: wear dual_wield_t1: not owned when its step comes/);
  assert.throws(() => chainPlan(g, data, sim, [{ wear: 'raw_shrimp' }], { rest: false }), /chain: wear raw_shrimp: no gear/);
  // the next special of the first band, whichever luck gives, then put on: the step after sees it worn
  const got = poolDraw(sim, 'chaos_t1'), item = got.split('/').at(-1), seen = [];
  const chain = chainPlan(g, data, sim, i => { seen.push(sim.d.equipmentLoadouts[sim.loadout].special); return [{ pool: 'chaos_t1' }, { wear: item }][i] || null; }, { rest: false });
  assert.deepEqual(seen, [undefined, undefined, item]);
  assert.ok(chain.steps[0].hours > 0 && chain.steps[0].got === got);
  assert.deepEqual(chain.steps[1], { step: { wear: item }, hours: 0, xp: {}, tasks: {} });
  assert.equal(sim.d.equipmentLoadouts[sim.loadout].special, undefined); // (the account is left as it was)
  // Dual Wield with a dagger: the rest is played with it on, in fewer hours than with it only owned
  const dual = 'raid_chaos/dual_wield_t1';
  const worn = chainPlan(g, data, sim, [dual, { wear: 'dual_wield_t1' }]), owned = chainPlan(g, data, sim, [dual]);
  near(worn.steps[0].hours, owned.steps[0].hours);
  assert.ok(worn.rest < owned.rest - 1, worn.rest + ' against ' + owned.rest);
  // worn once: a second time is no step
  assert.throws(() => chainPlan(g, data, sim, [dual, { wear: 'dual_wield_t1' }, { wear: 'dual_wield_t1' }], { rest: false }), /chain: wear dual_wield_t1: worn already/);
});

test('real game: a gem weapon as a step: the gem comes from the loot rolls of the mobs the account beats, the weapon worn is taken for it; a drop won is in the bank and what a step takes from the bank is gone for the steps after it; a gem weapon worn is scrapped for the next', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend', 'slay']) sim.account.addXp(k, data.xpTable[30] - sim.account.skills[k].xp);
  for (const k of ['mine', 'smith']) sim.account.addXp(k, data.xpTable[10] - sim.account.skills[k].xp);
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger'); sim.items.set('gold', 1000);
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() });
  const fought = plan => { const cols = new Map(plan.model.columns.map(c => [c.id, c])); let n = 0; for (const [id, x] of plan.x) if (!id.startsWith('scrapgem:')) n += x * ((cols.get(id).makes || {})['item:feeble_gem'] || 0); return n; };
  // one gem at one in 500 a loot roll: the kills that leave one on average; the dagger worn is the base, so none need be made
  const first = stepPlan(g, data, sim, { craft: ['feeble_copper_dagger'] });
  near(fought(first), 1, 1e-4);
  near(first.x.get('craft:feeble_copper_dagger'), 1, 1e-6);
  // (the tasks its queue rolls meanwhile make a few bars, a small part of a dagger: the rest of it is the one worn)
  assert.ok(!(first.x.get('craft:copper_dagger') > 0.1) && first.hours > 0.5, first.x.get('craft:copper_dagger') + ' daggers made, ' + first.hours + ' h');
  assert.deepEqual(first.took, { copper_dagger: 1 });
  // a mob the account does not beat gives it no gem: no Dire gem can be had yet
  assert.throws(() => stepPlan(g, data, sim, { craft: ['dire_copper_dagger'] }), /cannot be had as the account is/);
  // with a gem in the bank the step is the craft alone
  sim.items.set('feeble_gem', 1);
  const held = stepPlan(g, data, sim, { craft: ['feeble_copper_dagger'] });
  assert.ok(held.hours < 0.01 && fought(held) < 1e-6);
  assert.deepEqual(held.took, { copper_dagger: 1, feeble_gem: 1 });
  sim.items.delete('feeble_gem');
  // in a chain: the gem of a mob's entry is in the bank behind its step, the craft takes it, and the next gem weapon
  // (on a tin dagger) has the gem back from the one worn for its 100 gold: no gem is fought for twice
  const gem = 'feeble/feeble_acid_slime/feeble_gem', steps = [gem, { craft: ['feeble_copper_dagger'] }, { craft: ['feeble_tin_dagger'] }], bank = [], worn = [];
  let third;
  const chain = chainPlan(g, data, sim, i => {
    bank.push(sim.items.get('feeble_gem') || 0); worn.push(sim.d.equipmentLoadouts[sim.loadout].mainhand);
    if (i === 2) third = stepPlan(g, data, sim, steps[2]);
    return steps[i] || null;
  }, { rest: false });
  assert.deepEqual(bank, [0, 1, 0, 0]);
  assert.deepEqual(worn, ['copper_dagger', 'copper_dagger', 'feeble_copper_dagger', 'feeble_tin_dagger']);
  assert.ok(chain.steps[0].hours > 0.5 && chain.steps[1].hours < 0.01, chain.steps.map(s => s.hours).join());
  assert.deepEqual(chain.steps[1].took, { copper_dagger: 1, feeble_gem: 1 });
  // (but for the few kills of the slay tasks its queue rolls meanwhile)
  assert.ok(third.x.get('scrapgem:feeble_copper_dagger') > 0.9 && fought(third) < 0.1, third.x.get('scrapgem:feeble_copper_dagger') + ' scrapped, ' + fought(third) + ' fought for');
  assert.ok(chain.steps[2].hours < chain.steps[0].hours / 5, chain.steps[2].hours + ' h');
  near(third.x.get('craft:tin_dagger'), 1, 1e-6); // the base of the new one is made with it
  assert.equal(sim.items.get('feeble_gem'), undefined); // (the account is left as it was)
  assert.equal(sim.items.get('copper_dagger'), 1);
});

test('real game: a combat potion to drink in fights from now on is a step (`drink`): it costs the first potion made at the Brew panel, and the steps and the rest after it fight with the potion and pay for it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), step = { drink: 'skirmish_potion_t0' };
  for (const k of ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend', 'slay']) sim.account.addXp(k, data.xpTable[70] - sim.account.skills[k].xp);
  sim.items.set('platinum_dagger', 1); sim.equip(sim.loadout, 'platinum_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const before = JSON.stringify(sim.d.activePotions);
  const cost = stepCost(g, data, sim, step);
  assert.ok(cost.hours > 0 && cost.xp.brew >= 16, JSON.stringify(cost)); // (an unfinished potion brewed, an ore, a bar, and the finishing's own XP)
  assert.deepEqual([sim.drinks, JSON.stringify(sim.d.activePotions)], [undefined, before]);
  // in a chain: behind the step the account drinks it, and all is put back afterwards
  const seen = [];
  const chain = chainPlan(g, data, sim, i => { seen.push([{ ...(sim.drinks || {}) }, ((sim.d.activePotions.melee || [])[0] || {}).potionId]); return [step, { skill: 'fish', level: 10 }][i]; });
  assert.deepEqual(seen, [[{}, undefined], [{ melee: 'skirmish_potion_t0' }, 'skirmish_potion_t0'], [{ melee: 'skirmish_potion_t0' }, 'skirmish_potion_t0']]);
  assert.deepEqual([sim.drinks, JSON.stringify(sim.d.activePotions)], [undefined, before]);
  assert.ok(Math.abs(chain.hours - chainPlan(g, data, sim, [{ skill: 'fish', level: 10 }]).hours) > 1e-3);
  // what cannot be a step: no combat potion, one the Brew level does not finish yet, one it drinks already
  assert.throws(() => stepCost(g, data, sim, { drink: 'copper_ore' }), /no combat potion/);
  assert.throws(() => stepCost(g, data, sim, { drink: 'war_potion_t10' }), /brew level/);
  assert.throws(() => chainPlan(g, data, sim, [step, step], { rest: false }), /drunk already/);
  // in raids alone (`raidsOnly`, the game's own switch), and then everywhere after all: two steps
  const scoped = { drink: 'skirmish_potion_t0', raidsOnly: true }, was = JSON.stringify(sim.d.combatPotionUse), use = [];
  chainPlan(g, data, sim, i => { use.push(i ? { ...sim.d.combatPotionUse } : null); return [scoped, step][i]; }, { rest: false });
  assert.deepEqual(use, [null, { combat: false, raid: true }, { combat: true, raid: true }]);
  assert.equal(JSON.stringify(sim.d.combatPotionUse), was);
  assert.throws(() => chainPlan(g, data, sim, [scoped, scoped], { rest: false }), /drunk already/);
  // as needed (`needed`: only in the dungeons it does not clear without, plan.js drinkAlways): a step of its own
  // after the same potion in raids alone, set for what comes after it and put back
  const needed = { drink: 'skirmish_potion_t0', needed: true }, marks = [];
  chainPlan(g, data, sim, i => { marks.push([sim.drinksNeeded, i ? { ...sim.d.combatPotionUse } : null]); return [scoped, needed][i]; }, { rest: false });
  assert.deepEqual(marks, [[undefined, null], [undefined, { combat: false, raid: true }], [true, { combat: false, raid: true }]]);
  assert.deepEqual([sim.drinksNeeded, JSON.stringify(sim.d.combatPotionUse)], [undefined, was]);
  assert.throws(() => chainPlan(g, data, sim, [needed, needed], { rest: false }), /drunk already/);
});

test('real game: a recipe whose materials come by the way: a Chaos bar is a Chaos ore (one in 2,500 Starfallen ores gathered leaves one), 1,000 Starfallen bars and a million gold', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[99] - sim.account.skills[k].xp);
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const plan = stepPlan(g, data, sim, { craft: ['chaos_bar'] }), col = id => plan.model.columns.find(c => c.id === id), mine = col('do:mine/starfallen_ore');
  near(mine.makes['item:chaos_ore'], mine.makes['gathered:starfallen_ore'] * 0.00039992);
  assert.deepEqual(col('craft:chaos_bar').uses, { 'item:chaos_ore': 1, 'item:starfallen_bar': 1000, gold: 1000000 });
  // the ores gathered for the Chaos ore are more than the bars take: about 2,500 of them
  const ores = [...plan.x].reduce((t, [id, n]) => t + n * ((col(id).makes || {})['gathered:starfallen_ore'] || 0), 0);
  assert.ok(ores > 2400 && ores < 2600 && plan.hours > 5, ores + ' ores, ' + plan.hours + ' h');
  assert.ok(plan.xp.smith > 0 && plan.xp.mine > 0);
});

test('real game: a step given by a function that cannot be had is told to `refused` and the next is asked in its place; without `refused`, and in a list, it throws', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), dagger = { craft: 'copper_dagger' }, banner = 'raid_gauntlet/gauntlet_banner_t3';
  const from = list => { const left = [...list]; return () => left.shift(); }, told = [];
  const chain = chainPlan(g, data, sim, from([{ skill: 'fish', level: 1 }, dagger, banner]), { rest: false, refused: (i, step, e) => told.push([i, step, e.message]) });
  assert.deepEqual(chain.steps.map(s => s.step), [dagger]);
  assert.deepEqual(told.map(x => [x[0], x[1]]), [[0, { skill: 'fish', level: 1 }], [1, banner]]);
  assert.match(told[0][2], /reached already/);
  assert.throws(() => chainPlan(g, data, sim, from([banner]), { rest: false }), /cannot be had/);
  assert.throws(() => chainPlan(g, data, sim, [banner], { rest: false, refused: () => {} }), /cannot be had/);
});

test('real game: chains that begin with the same steps plan them once (`memo`): what a step costs behind the same steps before it is kept, and taken from there', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), dagger = { craft: 'copper_dagger' }, fish = { skill: 'fish', level: 5 }, memo = new Map();
  const plain = chainPlan(g, data, sim, [dagger, fish], { rest: false });
  const first = chainPlan(g, data, sim, [dagger, fish], { rest: false, memo });
  const same = (a, b) => { near(a.hours, b.hours, 1e-6); assert.deepEqual(a.steps.map(x => x.step), b.steps.map(x => x.step)); };
  same(first, plain);
  assert.equal(memo.size, 2);
  // another chain behind the dagger: one more step kept; the same chain again: none
  const other = chainPlan(g, data, sim, [dagger, { skill: 'mine', level: 5 }], { rest: false, memo });
  near(other.steps[0].hours, plain.steps[0].hours);
  assert.equal(memo.size, 3);
  same(chainPlan(g, data, sim, [dagger, fish], { rest: false, memo }), plain);
  assert.equal(memo.size, 3);
  // (a step is kept by all the steps before it: the same step first is another)
  chainPlan(g, data, sim, [fish], { rest: false, memo });
  assert.equal(memo.size, 4);
  // what is kept is what is taken: a kept step changed shows in the chain
  for (const v of memo.values()) v.hours += 100;
  near(chainPlan(g, data, sim, [dagger, fish], { rest: false, memo }).hours, plain.hours + 200);
  // the rest is planned each time, behind kept steps as behind planned ones
  near(chainPlan(g, data, sim, [dagger], { memo: new Map([...memo].map(([k, v]) => [k, { ...v, hours: v.hours - 100 }])) }).hours, chainPlan(g, data, sim, [dagger]).hours);
  // chainCan keeps its own (levels taken as reached: another account behind them)
  const probes = new Map();
  assert.equal(chainCan(g, data, sim, [fish, dagger], { memo: probes }), true);
  assert.equal(probes.size, 1);
});

test('real game: what a step crafts is the log\'s first craft of it too: behind a craft step (and behind a potion\'s first one made) the entry is owned, so the rest of the plan does not make it again', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const first = item => sim.log.entries.find(e => (e.need.ways || []).some(w => (w.from.of === 'craft' || w.from.of === 'finish') && w.from.item === item)).id;
  const dagger = first('copper_dagger'), potion = first('skirmish_potion_t0'), count = sim.d.collectionsCount || 0, seen = [];
  const chain = chainPlan(g, data, sim, i => { seen.push([sim.book.owned.has(dagger), sim.book.owned.has(potion), (sim.d.collectionsCount || 0) - count]); return [{ craft: 'copper_dagger' }, { drink: 'skirmish_potion_t0', needed: true }][i]; }, { rest: false });
  assert.equal(chain.steps.length, 2);
  // (each step's entries won: the first craft, and what its answer made by the way, the first ore mined and bar smithed: byway.js)
  const won = chain.steps.map(st => st.won);
  assert.ok(won[0].includes(dagger) && won[1].includes(potion) && !won[1].includes(dagger), JSON.stringify(won));
  assert.deepEqual(seen, [[false, false, 0], [true, false, won[0].length], [true, true, won[0].length + won[1].length]]);
  assert.deepEqual([sim.book.owned.has(dagger), sim.book.owned.has(potion), (sim.d.collectionsCount || 0) - count], [false, false, 0]);
  // an item whose first craft the account owns already is made all the same, and counted once
  sim.book.owned.add(dagger);
  const again = [];
  const twice = chainPlan(g, data, sim, i => { again.push((sim.d.collectionsCount || 0) - count); return [{ craft: 'copper_dagger' }][i]; }, { rest: false });
  assert.deepEqual([again, twice.steps[0].won.includes(dagger)], [[0, won[0].length - 1], false]);
  sim.book.owned.delete(dagger);
});

test('real game: gear of another style is worn on that style\'s loadout (a step\'s `on`; a weapon goes to its family\'s first loadout by itself): behind a bow and its arrows the account fights with the bow as well, and a Sight level, which no kill of its dagger pays, can be had', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills, main = sim.loadout;
  for (const k of Object.keys(skills)) if (k !== 'sight' && k !== 'draw') sim.account.addXp(k, data.xpTable[20] - skills[k].xp);
  sim.items.set('iron_dagger', 1); sim.equip(main, 'iron_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const bow = { craft: ['leather_bow', 'leather_arrow'], on: 'range_1' }, sight = { skill: 'sight', level: 5 }, before = JSON.stringify(sim.d.equipmentLoadouts);
  // with the dagger alone no kill pays Sight XP
  assert.throws(() => chainPlan(g, data, sim, [sight], { rest: false }), /cannot be had|infeasible|no way/i);
  const seen = [];
  const chain = chainPlan(g, data, sim, i => { seen.push({ ...((sim.d.equipmentLoadouts || {}).range_1 || {}) }); return [bow, sight][i]; }, { rest: false });
  assert.equal(chain.steps.length, 2);
  assert.deepEqual([seen[0], seen[1], seen[2]], [{}, { mainhand: 'leather_bow', ammo: 'leather_arrow' }, { mainhand: 'leather_bow', ammo: 'leather_arrow' }]);
  // the Sight level is paid by kills fought with the bow, and the arrows they use up are made
  const step = chain.steps[1];
  assert.ok(step.hours > 0 && step.xp.sight >= data.xpTable[5] - 1e-6 && !(step.xp.strike > 1e-3), JSON.stringify([step.hours, step.xp]));
  // the account is left as it was, and the dagger stays where it is
  assert.equal(JSON.stringify(sim.d.equipmentLoadouts), before);
  // a bow named with no loadout goes to the ranged one by itself; on a melee loadout it cannot be worn
  const alone = [];
  chainPlan(g, data, sim, i => { alone.push({ ...((sim.d.equipmentLoadouts || {}).range_1 || {}) }); return [{ craft: 'leather_bow' }][i]; }, { rest: false });
  assert.deepEqual(alone[1], { mainhand: 'leather_bow' });
  assert.throws(() => chainPlan(g, data, sim, [{ craft: 'leather_bow', on: main }], { rest: false }), /does not go on/);
});

test('real game: what a step\'s answer rolls by the way is carried on (byway.js): the entries it wins are the account\'s own for the steps after it and the rest, the rolls toward the others are off what their own steps ask; the account is left as it was', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const ore = 'skilling_gather/mine/copper_ore', relic = 'task_completion_unlocks/novice_altimeter', tool = 'lucky_tools/mine/enchanted_pickaxe_lucky';
  const way = id => sim.log.entries.find(e => e.id === id).need.ways[0], count = sim.d.collectionsCount || 0;
  const seen = {};
  const chain = chainPlan(g, data, sim, i => {
    if (i === 0) return { skill: 'mine', level: 15 };
    if (i > 1) return null;
    Object.assign(seen, { ore: sim.book.owned.has(ore), count: sim.d.collectionsCount, toward: new Map(sim.toward), plan: stepPlan(g, data, sim, relic), input: planInput(g, data, sim, { inputs: true }).input });
    return relic;
  }, { rest: false });
  // the first ore mined is its entry, won with the level's step: owned behind it, and counted in the log
  const [level, second] = chain.steps;
  assert.ok(level.won.includes(ore), level.won.join());
  assert.equal(seen.ore, true);
  assert.equal(seen.count, count + level.won.length);
  // the XP of the step rolled the lucky pickaxe, at its chance an XP: not won, and under way
  near(seen.toward.get(tool), way(tool).chance * level.xp.mine);
  assert.ok(!level.won.includes(tool) && seen.toward.get(tool) < 0.1);
  // its tasks rolled the relic (1 in 100 a task): the relic's own step pays what is left of the one expected relic
  const rolled = seen.toward.get(relic), tasks = way(relic).from.kinds.reduce((t, k) => t + (seen.plan.made['task:' + k] || 0), 0);
  assert.ok(rolled > 0.05 && rolled < 1, String(rolled));
  near(rolled + way(relic).chance * tasks, 1, 1e-6);
  near(second.hours, seen.plan.hours);
  assert.ok(!second.won || !second.won.includes(relic)); // (its own entry is no by-product)
  // the plan of what is left is told the rolls too (model.js input.toward)
  near(seen.input.toward[tool], seen.toward.get(tool));
  assert.equal(seen.input.entries.some(e => e.id === ore), false);
  // and the account is left as it was
  assert.deepEqual([sim.book.owned.has(ore), sim.toward, sim.d.collectionsCount || 0], [false, undefined, count]);
  // in a list, an entry the steps before it won by the way is a step of no hours
  const listed = chainPlan(g, data, sim, [{ skill: 'mine', level: 15 }, ore], { rest: false });
  assert.deepEqual([listed.steps[1].hours, listed.steps[1].xp], [0, {}]);
  near(listed.hours, level.hours);
  // an entry had at a level is won with the step that reaches it (the levels taken as reached: `probe`)
  const cape = {};
  chainPlan(g, data, sim, i => (i === 0 ? { skill: 'mine', level: 99 } : (cape.owned = sim.book.owned.has('capes/mine/cape'), null)), { rest: false, probe: true });
  assert.deepEqual([cape.owned, sim.book.owned.has('capes/mine/cape')], [true, false]);
});

test('real game: a quest is done by the way as soon as the game lets it begin and its steps can be had (a quest costs no time of its own in a plan): its entry is owned, its XP paid, its gold in the bank, and the quests that waited on it or on its XP follow', { skip }, () => withQuests(() => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const before = { done: sim.d.quests.completed.length, gold: sim.items.get('gold') || 0, xp: sim.account.skills.discover.xp, owned: sim.book.owned.size };
  const seen = {};
  // (a new account, before its first step: `begun`; behind a step it is the step's `quests`, `questXp` and `won`)
  const chain = chainPlan(g, data, sim, () => {
    Object.assign(seen, { done: [...sim.d.quests.completed], gold: sim.items.get('gold') || 0, alms: sim.account.skills.alms.level,
      levels: Object.fromEntries(Object.entries(sim.account.skills).map(([k, s]) => [k, s.level])), discover: sim.account.skills.discover.xp });
    seen.entries = seen.done.map(id => sim.book.owned.has('quests/' + id));
    return null;
  }, { rest: false });
  const step = chain.begun, quest = id => data.quests.find(q => q.id === id);
  // the trade route asks Discover 1, Barter 1 and three visits: done at once, and so are the others like it
  assert.ok(step.quests.includes('longha_trade_route') && step.quests.length >= 10, step.quests.join());
  assert.deepEqual([...seen.done].sort(), [...step.quests].sort());
  assert.ok(seen.entries.every(Boolean) && step.quests.every(id => step.won.includes('quests/' + id)));
  // each of them could begin as the account then was, and none has a step the account cannot have yet
  for (const id of step.quests) {
    const q = quest(id);
    for (const [skill, n] of Object.entries(q.levelRequirements || {})) assert.ok(seen.levels[skill] >= n, id + ' asks ' + skill + ' ' + n);
    for (const r of q.questRequirements || []) assert.ok(step.quests.includes(r), id + ' waits on ' + r);
    assert.ok(q.steps.every(s => s.type !== 'raid'), id);
  }
  assert.ok(!step.quests.includes('drypocket_rift_split')); // (Slay 44, and a Dire Imp to kill)
  // their XP as the quests write it (Alms under its first tier of the quest bonus); their gold in the bank
  assert.ok(seen.alms < 25, String(seen.alms));
  const sum = pick => step.quests.reduce((t, id) => t + pick(quest(id).rewards), 0);
  near(step.questXp.discover, sum(r => (r.xp || {}).discover || 0));
  near(seen.discover, before.xp + step.questXp.discover);
  near(seen.gold, before.gold + sum(r => (r.items || []).filter(x => x.itemId === 'gold').reduce((t, x) => t + x.quantity, 0)));
  // a step that reaches a level a quest asks is followed by that quest (Vigor 10: the hill walk's)
  const later = data.quests.find(q => !step.quests.includes(q.id) && (q.questRequirements || []).every(r => step.quests.includes(r)) && q.steps.every(s => s.type === 'visit')
    && Object.entries(q.levelRequirements).filter(([skill, n]) => seen.levels[skill] < n).length === 1 && !q.totalLevelRequirement && !q.questCountRequirement && !q.unlockRequirements);
  const [skill, level] = Object.entries(later.levelRequirements).find(([sk, n]) => seen.levels[sk] < n);
  const [reached] = chainPlan(g, data, sim, [{ skill, level }], { rest: false }).steps;
  assert.ok(reached.quests.includes(later.id) && reached.won.includes('quests/' + later.id) && reached.questXp[skill] >= later.rewards.xp[skill], JSON.stringify([later.id, reached.quests]));
  // the account is left as it was
  assert.deepEqual([sim.d.quests.completed.length, sim.items.get('gold') || 0, sim.account.skills.discover.xp, sim.book.owned.size], [before.done, before.gold, before.xp, before.owned]);
  // a chain of no steps is then the plan of the account once the quests it can do at once are done (`begun`)
  let plan;
  const none = chainPlan(g, data, sim, () => { plan = planOf(g, data, sim, { inputs: true }).hours; return null; });
  near(none.hours, plan);
  assert.ok(none.begun.quests.includes('longha_trade_route') && none.hours < planOf(g, data, sim, { inputs: true }).hours);
}));
