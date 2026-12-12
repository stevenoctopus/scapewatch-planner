// A chain built by payback (src/solver/policy/build.js): at each state the step that saves the most hours of the
// plan for every hour it takes comes next. Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { chainBuild, gatesOf, upgradesOf, farOf, madeSet } from '../src/solver/policy/build.js';
import { strengthFor, clearFor, CLEARED, bandFor, fortressFor } from '../src/solver/policy/strength.js';
import { chainPlan, stepCost, poolDraw } from '../src/solver/policy/chain.js';
import { planOf, planDefaults, heldReach, hadReach, farHours, currentRates } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { raidOdds } from '../src/solver/sim/fight.js';
import { own } from '../src/solver/entries/gameEntries.js';
import { game, logData, logMissing } from './solver/game.js';

// The builder is tested on plans without the queue (plan.js planDefaults): what it does with candidates, gates and
// gains is the same with it, and a plan with the queue takes three to four times as long to solve. The queue in a
// plan and in a step of a chain is tested in solver-policy-plan and solver-policy-chain.
planDefaults.queue = false;
// And with panels traded by the highest price alone: the ways by a plan's own prices (panelPriced) take rounds of
// solves for every plan of all that is left, which made this file three times as long. They are tested in
// solver-policy-plan.
planDefaults.trades = 'sell';
// And without the quests a chain does by the way (chain.js): the accounts and steps of these tests were chosen for
// what the builder does with them as they are, and a quest's XP moves their levels. The quests of a chain are tested
// in solver-policy-chain, what the builder measures against with them in the last test here.
planDefaults.quests = false;

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1', chest = 'chest_d1/enchanted_lantern_d1', telescope = 'task_completion_unlocks/telescope_t0';

test('real game: a chain built step by step: the steps given first, then at each state the candidate that brings the chain\'s own hours down the most for each hour it takes', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), dagger = { craft: 'copper_dagger' };
  const before = JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]);
  const built = chainBuild(g, data, sim, { first: [dagger], only: [lantern, telescope], skills: [] });
  // the dagger as told, then the Rage Slime's lantern (13 hours of kills) before the telescope (some 60 hours of tasks)
  assert.deepEqual(built.steps.map(s => s.step), [dagger, lantern, telescope]);
  for (const s of built.steps.slice(1)) { assert.ok(s.gain > 100 && s.hours > 5, JSON.stringify(s)); near(s.rate, s.gain / s.hours); }
  assert.ok(built.steps[1].rate > built.steps[2].rate);
  // a gain is the fall of the chain's hours: together they are what the chain is under the chain of the dagger alone,
  // and a little more: the fights of the mobs that the steps' XP newly beats, which are no loss of the steps
  const same = chainPlan(g, data, sim, built.steps.map(s => s.step)), alone = chainPlan(g, data, sim, [dagger]);
  near(built.hours, same.hours); near(built.rest, same.rest);
  const gains = built.steps[1].gain + built.steps[2].gain, fall = alone.hours - built.hours;
  assert.ok(gains >= fall - 1e-6 && gains < fall + 100, gains + ' against ' + fall);
  assert.equal(JSON.stringify([sim.account.skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
  // `most` ends the chain, and so does `least`: asked for a gain an hour no step has, the chain stops at the dagger
  assert.deepEqual(chainBuild(g, data, sim, { first: [dagger], only: [lantern], skills: [], most: 2 }).steps.map(s => s.step), [dagger, lantern]);
  assert.equal(chainBuild(g, data, sim, { first: [dagger], only: [lantern], skills: [], least: 1e6 }).steps.length, 1);
});

test('real game: a member of a pool is no candidate, its pool is: a hit for the next new member, whichever luck gives, by the gain of its members on average', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), trainers = 'chest_d1/enchanted_trainers_d1';
  const built = chainBuild(g, data, sim, { only: [chest, trainers], skills: [], most: 1 });
  const [hit] = built.steps;
  assert.deepEqual(hit.step, { pool: 'chest_d1' });
  // the member is luck's: what the chain's own luck gives this account
  assert.equal(hit.got, poolDraw(sim, 'chest_d1'));
  // the gain it was taken for: the two members looked at, each by its share of the weight of the 31 left (the
  // lantern's is half a share); the others are taken to gain nothing
  const fall = id => chainPlan(g, data, sim, []).hours - chainPlan(g, data, sim, [{ pool: 'chest_d1', got: id }]).hours;
  near(hit.gain, (0.5 * fall(chest) + fall(trainers)) / 30.5, 1e-3);
  near(hit.rate, hit.gain / hit.hours, 1e-3);
  // with another luck the member that luck gives, for the same gain
  const luck = [2, 3, 4, 5, 6, 7].find(l => poolDraw(sim, 'chest_d1', { luck: l }) !== hit.got), other = chainBuild(g, data, sim, { only: [chest, trainers], skills: [], most: 1, luck }).steps[0];
  assert.equal(other.got, poolDraw(sim, 'chest_d1', { luck }));
  near(other.gain, hit.gain, 1e-3);
});

test('real game: levels are candidates too: the next rung of a skill, at the level that opens its next activity', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const built = chainBuild(g, data, sim, { only: [], skills: ['fish'], most: 2 });
  assert.deepEqual(built.steps.map(s => s.step), [{ skill: 'fish', level: 10 }, { skill: 'fish', level: 20 }]);
  for (const s of built.steps) assert.ok(s.gain > 50 && s.rate > 10, JSON.stringify(s));
  near(built.steps[0].gain + built.steps[1].gain, chainPlan(g, data, sim, []).hours - built.hours);
});

test('real game: an entry behind a gate comes with its gate: a quest reward after rungs up to the levels its quest asks, at the levels that open the skill\'s activities', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), reward = 'quest_unlocks/enchanted_instrument_q1'; // quest mastery_bard_discover: Bard 80 and Discover 80
  const built = chainBuild(g, data, sim, { only: [reward], skills: [] });
  const rungs = skill => [10, 20, 30, 40, 50, 60, 70, 80].map(level => ({ skill, level }));
  // (a rung of Discover that the XP of the Bard rungs has passed by its turn is left out)
  const taken = built.steps.map(s => JSON.stringify(s.step)), all = [...rungs('bard'), ...rungs('discover'), reward].map(s => JSON.stringify(s));
  assert.deepEqual(taken, all.filter(s => taken.includes(s)));
  assert.deepEqual(taken.slice(0, 8), rungs('bard').map(s => JSON.stringify(s)));
  assert.ok(taken.includes(JSON.stringify({ skill: 'discover', level: 80 })) && taken.at(-1) === JSON.stringify(reward), taken.join(' '));
  // the rungs are marked as the reward's gate; the reward carries the gain of the whole and its rate against the hours of all of them
  for (const s of built.steps.slice(0, -1)) assert.equal(s.gate, reward);
  const last = built.steps.at(-1), hours = built.steps.reduce((t, s) => t + s.hours, 0);
  assert.ok(last.gain > 1000 && last.hours < 0.01, JSON.stringify(last));
  near(last.rate, last.gain / hours);
  near(last.gain, chainPlan(g, data, sim, []).hours - built.hours);
  // rung by rung, each at the rates of what the rungs before it opened: far under the same levels on the first activities alone
  assert.ok(hours < 0.5 * stepCost(g, data, sim, reward).hours, hours + ' against ' + stepCost(g, data, sim, reward).hours);
  // asked for more hours gained an hour than it brings, it is not taken
  assert.deepEqual(chainBuild(g, data, sim, { only: [reward], skills: [], least: 1e5 }).steps, []);
});

test('real game: the gate of a mob\'s drop is the strength to beat the mob: the levels strength.js finds, as rungs, and the Slay level the mob asks', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), trowel = 'feeble/feeble_mushroom/enchanted_trowel_t1';
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const need = strengthFor(g, data, sim, 'feeble_mushroom'), steps = gatesOf(g, data, sim, trowel);
  // every level strength.js asks is the last rung of its skill, with the tenths below it first
  for (const s of need.steps) {
    const mine = steps.filter(x => x.skill === s.skill).map(x => x.level);
    assert.equal(mine.at(-1), s.level, s.skill + ' ' + mine.join(','));
    assert.deepEqual(mine.slice(0, -1), [10, 20, 30, 40, 50, 60, 70, 80, 90].filter(l => l > sim.account.skills[s.skill].level && l < s.level));
  }
  assert.ok(steps.some(s => s.skill === 'slay' && s.level === 9) && steps.length >= need.steps.length, JSON.stringify(steps));
  // a mob the account beats has no gate, nor has an entry that is no mob's drop and no quest's reward
  assert.deepEqual(gatesOf(g, data, sim, lantern), []);
  assert.deepEqual(gatesOf(g, data, sim, chest), []);
});

test('real game: a mob too strong for any training in what the account wears: its gate is the lowest tier of smithed gear that makes it beatable, the levels to make it, and then the strength', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const drop = sim.log.entries.find(e => (e.need.ways || []).some(w => w.from.of === 'lootRoll' && w.from.encounter === 'dire_mushroom')).id;
  assert.equal(strengthFor(g, data, sim, 'dire_mushroom', { most: 1e6 }), null);
  // (`foods` 0: no food above what the account can make is read on its own; see the test of the gate's food below)
  const steps = gatesOf(g, data, sim, drop, { foods: 0 }), crafts = steps.filter(s => s.craft).map(s => s.craft), tier = data.items[crafts[0]].tier, level = g.G.TIER_LEVELS[tier];
  // one tier's dagger, shield, helmet, body, legs, gloves and belt, after the Mine and Smith levels of that tier
  assert.deepEqual(crafts.map(id => data.items[id].slot).sort(), ['belt', 'body', 'hands', 'head', 'legs', 'mainhand', 'offhand']);
  assert.ok(crafts.every(id => data.items[id].tier === tier) && crafts.some(id => id.endsWith('_dagger')), crafts.join(' '));
  const at = s => steps.findIndex(x => JSON.stringify(x) === JSON.stringify(s)), first = steps.findIndex(s => s.craft), last = steps.length - 1 - [...steps].reverse().findIndex(s => s.craft);
  for (const skill of ['mine', 'smith']) assert.ok(at({ skill, level }) >= 0 && at({ skill, level }) < first, skill + ' ' + level);
  // then what it takes to beat the mob in that gear (on that tier's food, where the gate asks Fish and Cook too), the mob's Slay level with it
  const fed = fn => {
    const food = ['fish', 'cook'].filter(skill => at({ skill, level }) >= 0), was = food.map(skill => ({ ...sim.account.skills[skill] }));
    for (const skill of food) Object.assign(sim.account.skills[skill], { level, xp: data.xpTable[level] });
    try { return fn(); } finally { food.forEach((skill, i) => Object.assign(sim.account.skills[skill], was[i])); }
  };
  const need = fed(() => strengthFor(g, data, sim, 'dire_mushroom', { wearing: crafts, most: 1e6 }));
  for (const s of need.steps) assert.ok(at(s) > last, JSON.stringify(s));
  assert.ok(at({ skill: 'slay', level: 30 }) > last);
  // and no lower tier does it within the same reach
  for (let t = 0; t < tier; t++) {
    const lower = crafts.map(id => Object.keys(data.items).find(x => data.items[x].tier === t && data.items[x].slot === data.items[id].slot && x.split('_').at(-1) === id.split('_').at(-1) && sim.log.world.recipes[x] && sim.log.world.recipes[x].skill === 'smith' && x.split('_').length === 2));
    assert.equal(strengthFor(g, data, sim, 'dire_mushroom', { wearing: lower, most: 1e6 }), null, 'tier ' + t);
  }
});

test('real game: where gear alone does not make a mob beatable, the food of that tier comes with it: Fish and Cook at the tier\'s level before the strength', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const steps = gatesOf(g, data, sim, 'dire/dire_lich/enchanted_lantern_t2'), crafts = steps.filter(s => s.craft).map(s => s.craft);
  assert.equal(crafts.length, 7);
  const level = g.G.TIER_LEVELS[data.items[crafts[0]].tier], at = s => steps.findIndex(x => JSON.stringify(x) === JSON.stringify(s)), first = steps.findIndex(s => s.craft);
  // no training within reach beats the lich in that set on the food the account can make now
  assert.equal(strengthFor(g, data, sim, 'dire_lich', { wearing: crafts, most: 1e6 }), null);
  for (const skill of ['mine', 'smith', 'fish', 'cook']) assert.ok(at({ skill, level }) >= 0 && at({ skill, level }) < first, skill + ' ' + level + ': ' + JSON.stringify(steps));
  assert.ok(at({ skill: 'slay', level: 48 }) > first);
});

test('real game: a candidate that cannot be had yet is looked at again when the account reaches something new; each step taken is told as it is taken', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), next = 'task_completion_unlocks/telescope_t1'; // one task in 125 of tier 1: no such task before Fish 10
  assert.throws(() => stepCost(g, data, sim, next), /cannot be had/);
  const told = [];
  // (a Fortress Banner far out of reach is a candidate too: it is not looked at again for a level that leaves the
  // runs in the same band of waves)
  const built = chainBuild(g, data, sim, { only: [next, 'raid_gauntlet/gauntlet_banner_c7'], skills: ['fish'], most: 2, refresh: 1000, log: x => told.push(x) });
  // Fish 10 first (the telescope cannot be had); with tier 1 fishing reached the telescope is measured again, and
  // Fish 20 still comes before it (a level takes the Fortress runs deeper, which is worth far more an hour)
  assert.deepEqual(built.steps.map(s => s.step), [{ skill: 'fish', level: 10 }, { skill: 'fish', level: 20 }]);
  assert.deepEqual(told.map(x => x.again || x.step), [{ skill: 'fish', level: 10 }, [next], { skill: 'fish', level: 20 }]);
  const steps = told.filter(x => x.step);
  assert.ok(steps.every((x, i) => x.i === i && x.gain === built.steps[i].gain && x.plan > 0));
  // and it can be had there
  sim.account.skills.fish.level = 10;
  try { assert.ok(stepCost(g, data, sim, next).hours > 1); } finally { sim.account.skills.fish.level = 1; }
});

test('real game: a step is measured with what it newly reaches left out: a mob the account beats only after the step stays at the floor\'s figures in the plan after it, as it was in the plan before', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), heft = { skill: 'heft', level: 10 };
  const told = [];
  const built = chainBuild(g, data, sim, { only: ['task_completion_unlocks/telescope_t1'], skills: ['heft'], most: 1, refresh: 1000, log: x => told.push(x) });
  assert.deepEqual(built.steps.map(s => s.step), [heft]);
  // Heft 10 beats mobs the new account does not; their fights' food is in the plan from that day, and was not before
  const before = planOf(g, data, sim, { inputs: true }), reach = { mobs: Object.keys(before.rates.mobs), raids: Object.keys(before.rates.raids) };
  const open = chainPlan(g, data, sim, [heft]), held = chainPlan(g, data, sim, [heft], { reach });
  assert.ok(held.hours < open.hours - 1, held.hours + ' against ' + open.hours);
  near(built.steps[0].gain, before.hours - held.hours);
  // the chain itself is the real one: its hours are those of the plan with everything it reaches
  near(built.hours, open.hours);
});

test('real game: the next smithed sets are candidates: the pieces the account does not wear yet as one step, after the Mine and Smith levels of the tier', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), dagger = { craft: 'copper_dagger' };
  const built = chainBuild(g, data, sim, { first: [dagger], only: [], skills: [], gear: true, most: 3 });
  // armed with the Copper Dagger, of the copper set (six pieces more) and the tin set (seven, behind Mine 10 and
  // Smith 10) the one that brings the chain down more for its hours: the copper set at once (armour is what a new
  // account's fights, where it earns its combat XP, lack most), then the tin set behind its two levels
  const steps = built.steps.slice(1), copper = steps[0].step.craft, last = steps.at(-1), pieces = last.step.craft;
  assert.ok(Array.isArray(copper) && Array.isArray(pieces), JSON.stringify(steps.map(s => s.step)));
  assert.ok(copper.length === 6 && copper.every(id => data.items[id].tier === 0) && steps[0].gate === undefined && steps[0].gain > 0);
  assert.deepEqual(steps.slice(1, -1).map(s => s.step), [{ skill: 'mine', level: 10 }, { skill: 'smith', level: 10 }]);
  assert.ok(pieces.length === 7 && pieces.every(id => data.items[id].tier === 1) && new Set(pieces.map(id => data.items[id].slot)).size === 7);
  assert.deepEqual(steps.slice(1, -1).map(s => s.gate), Array(steps.length - 2).fill(last.step));
  assert.ok(last.gain > 0 && last.rate > 0, JSON.stringify(last));
  // with `only` and no word of gear, no set is looked at
  assert.deepEqual(chainBuild(g, data, sim, { first: [dagger], only: [], skills: [], most: 2 }).steps.map(s => s.step), [dagger]);
});

test('real game: talent points are spent as they come: each on the open node whose kind brings the chain down the most, at no hours', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const told = [];
  // nothing else to choose among: a new account has one point in each tree
  const b = chainBuild(g, data, sim, { only: [], skills: [], talents: true, most: 5, log: x => told.push(x) });
  assert.equal(b.steps.length, 2);
  assert.deepEqual(b.steps.map(s => s.step.tree).sort(), ['delve', 'fortify']);
  for (const s of b.steps) {
    assert.equal(s.hours, 0);
    assert.ok(new RegExp('^' + s.step.tree + '_n\\d+$').test(s.step.talent) && typeof s.gain === 'number', JSON.stringify(s));
  }
  // the first taken is the one that gains the most; the chain is the plan with both held
  assert.ok(b.steps[0].gain >= b.steps[1].gain && b.steps[0].gain > 0);
  near(b.hours, chainPlan(g, data, sim, b.steps.map(s => s.step)).hours);
  assert.ok(b.hours < planOf(g, data, sim, { inputs: true }).hours);
  assert.deepEqual([sim.d.raidTrees.fortify.allocated, sim.d.raidTrees.delve.allocated], [[], []]);
  assert.deepEqual(told.filter(x => x.step).map(x => x.step), b.steps.map(s => s.step));
  // switched off (as it is where `only` is given), no point is spent
  assert.equal(chainBuild(g, data, sim, { only: [], skills: [] }).steps.length, 0);
});

test('real game: a level of a tree\'s skill is measured with the talent points it brings: Fortify 10, then its nine points', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  // without the points a Fortify level gains nothing over its own hours: its XP is owed to the cape anyway
  assert.equal(chainBuild(g, data, sim, { only: [], skills: ['fortify'], most: 1 }).steps.length, 0);
  const b = chainBuild(g, data, sim, { only: [], skills: ['fortify'], talents: true, most: 12 });
  assert.deepEqual(b.steps.map(s => (s.step.talent ? s.step.tree : s.step.skill + ' ' + s.step.level)), ['fortify', 'delve', 'fortify 10', ...Array(9).fill('fortify')].map((x, i) => (i < 2 ? b.steps[i].step.tree : x)));
  const rung = b.steps[2];
  assert.ok(rung.hours > 0 && rung.gain > rung.hours, JSON.stringify(rung));
  assert.equal(new Set(b.steps.filter(s => s.step.talent).map(s => s.step.talent)).size, 11);
});

test('real game: a step to begin with that cannot be had as the account then is (a stored order under other rates) is left out and told, not the end of the build', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), dagger = { craft: 'copper_dagger' }, told = [];
  const built = chainBuild(g, data, sim, { first: [{ skill: 'fish', level: 1 }, dagger, 'raid_gauntlet/gauntlet_banner_t3'], only: [], skills: [], most: 3, log: x => told.push(x) });
  assert.deepEqual(built.steps.map(s => s.step), [dagger]);
  assert.deepEqual(told.filter(x => x.skipped).map(x => x.skipped), [{ skill: 'fish', level: 1 }, 'raid_gauntlet/gauntlet_banner_t3']);
  assert.deepEqual(told.filter(x => x.step).map(x => [x.step, x.first]), [[dagger, true]]);
});

test('real game: the jewellery its mobs drop is a candidate (`drops`): an amulet, cape or ring of a mob the account beats that suits its loadout, put on when its step is taken', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend', 'slay']) sim.account.addXp(k, data.xpTable[30] - sim.account.skills[k].xp);
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() });
  const built = chainBuild(g, data, sim, { only: [], skills: [], drops: true, most: 1 });
  assert.equal(built.steps.length, 1);
  const step = built.steps[0], item = data.items[String(step.step).split('/').at(-1)];
  assert.ok(typeof step.step === 'string' && item && ['neck', 'cape', 'ring1', 'ring2'].includes(item.slot), JSON.stringify(step.step));
  assert.ok(item.stabAttack > 0 || item.meleeStrength > 0, JSON.stringify(item)); // (it suits a dagger)
  assert.ok(step.gain > 0 && step.rate > 0 && step.gate === undefined, JSON.stringify([step.gain, step.rate]));
  // with `only` and no word of drops, none is looked at
  assert.deepEqual(chainBuild(g, data, sim, { only: [], skills: [], most: 1 }).steps, []);
});

test('real game: the specials of the Chaos Dungeon bands the account plays in are candidates (`specials`): a band\'s next special, whichever luck gives, by the gain of the ones worth wearing; a special owned is put on where the chain falls for it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[30] - sim.account.skills[k].xp);
  sim.items.set('aluminum_dagger', 1); sim.equip(sim.loadout, 'aluminum_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() });
  sim.book.owned.add(sim.chaosKey); sim.touch();
  // (a luck under which the first band's next special is Dual Wield: a dagger's)
  const luck = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].find(n => poolDraw(sim, 'chaos_t1', { luck: n }) === 'raid_chaos/dual_wield_t1');
  assert.ok(luck, 'no luck gives Dual Wield first');
  const told = [], built = chainBuild(g, data, sim, { only: [], skills: [], specials: ['chaos_t1'], most: 2, luck, log: x => told.push(x) });
  // the band's pool first: a hit for its next special, worth the mean of what its members worth wearing gain
  assert.deepEqual([built.steps[0].step, built.steps[0].got], [{ pool: 'chaos_t1' }, 'raid_chaos/dual_wield_t1']);
  assert.ok(built.steps[0].hours > 0 && built.steps[0].gain > 0, JSON.stringify(built.steps[0]));
  // then the special it gave is put on: no hours, and the chain falls
  assert.deepEqual([built.steps[1].step, built.steps[1].hours], [{ wear: 'dual_wield_t1' }, 0]);
  assert.ok(built.steps[1].gain > 0 && built.steps[1].rate === Infinity, JSON.stringify(built.steps[1]));
  assert.equal(sim.d.equipmentLoadouts[sim.loadout].special, undefined); // (the account is left as it was)
  // with `only` and no word of specials, none is looked at
  assert.deepEqual(chainBuild(g, data, sim, { only: [], skills: [], most: 1 }).steps, []);
});

test('real game: the next whetstones are candidates (`whetstones`): one of the two tiers above what the ammo slot holds, after the blueprints it asks for (each a dungeon\'s rare), the Alms level and the Mine and Smith levels of its tier', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[70] - sim.account.skills[k].xp);
  sim.items.set('platinum_dagger', 1); sim.equip(sim.loadout, 'platinum_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const built = chainBuild(g, data, sim, { only: [], skills: [], whetstones: true, most: 1 });
  // the Copper or the Tin Whetstone (blueprint 1, Alms 15: both had at level 70), behind the first blueprint: a rare of the Feeble Dungeon
  const last = built.steps.at(-1);
  assert.deepEqual(built.steps.map(s => s.step).slice(0, -1), ['raid_feeble/whetstone_blueprint_1']);
  assert.deepEqual(built.steps[0].gate, last.step);
  assert.ok(Array.isArray(last.step.craft) && /^(copper|tin)_whetstone$/.test(last.step.craft[0]) && last.step.craft.length === 1, JSON.stringify(last.step));
  assert.ok(last.gain > 0 && last.rate > 0 && built.steps[0].hours > 0, JSON.stringify(last));
  assert.equal(sim.d.equipmentLoadouts[sim.loadout].ammo, undefined); // (the account is left as it was)
  // with `only` and no word of whetstones, none is looked at
  assert.deepEqual(chainBuild(g, data, sim, { only: [], skills: [], most: 1 }).steps, []);
});

test('real game: the next gem of the weapon worn is a candidate (`gems`) once a mob the account beats drops it, and a set made after it has its weapon in the same gems', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[30] - sim.account.skills[k].xp);
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // the Feeble gem on the Copper Dagger: one step, the kills that leave a gem
  const gem = { craft: ['feeble_copper_dagger'] };
  const built = chainBuild(g, data, sim, { only: [], skills: [], gems: true, most: 2 });
  // (and the Dire gem after it: a Dire mob that drops it is beaten on lobster alone, where auto-eat picking among
  // all the foods in the bag loses too often; the plan feeds each fight the way that wins)
  assert.deepEqual(built.steps.map(s => s.step), [gem, { craft: ['dire_copper_dagger'] }]);
  assert.ok(built.steps[0].gain > 0 && built.steps[0].rate > 0 && built.steps[0].hours > 0.5, JSON.stringify(built.steps[0]));
  assert.equal(sim.d.equipmentLoadouts[sim.loadout].mainhand, 'copper_dagger'); // (the account is left as it was)
  // with it worn, the sets made next carry the gem over: their weapon is the Feeble one of its tier
  const sets = chainBuild(g, data, sim, { first: [gem], only: [], skills: [], gear: true, most: 4 }).steps.slice(1).filter(s => Array.isArray(s.step.craft));
  const weapons = sets.flatMap(s => s.step.craft.filter(id => data.items[id].slot === 'mainhand'));
  assert.ok(weapons.length > 0 && weapons.every(id => /^feeble_\w+_dagger$/.test(id) && data.items[id].gemTier === 1), JSON.stringify(sets.map(s => s.step)));
  // with `only` and no word of gems, none is looked at
  assert.deepEqual(chainBuild(g, data, sim, { only: [], skills: [], most: 1 }).steps, []);
});

test('real game: a build holds every plan to what the account has had: mobs it beat before a step and does not beat after it stay its own in the plans and measures that follow', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend', 'slay']) sim.account.addXp(k, data.xpTable[60] - sim.account.skills[k].xp);
  sim.items.set('starfallen_dagger', 1); sim.equip(sim.loadout, 'starfallen_dagger'); sim.items.set('copper_dagger', 1);
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // the Copper Dagger put on in place of the Starfallen one: the account beats fewer mobs in it
  const first = [{ skill: 'fish', level: 2 }, { wear: 'copper_dagger' }], told = [];
  const built = chainBuild(g, data, sim, { first, only: [], skills: ['fish'], most: 3, log: x => told.push(x) });
  assert.equal(built.steps.length, 3);
  const beaten = Object.keys(planOf(g, data, sim, { inputs: true }).rates.mobs);
  let seen = null;
  chainPlan(g, data, sim, (i, done, got) => {
    if (i === 2) {
      const plain = planOf(g, data, sim, { inputs: true }), plan = planOf(g, data, sim, { inputs: true, had: got });
      seen = { plain: plain.hours, plan: plan.hours, lost: beaten.filter(id => !plain.rates.mobs[id]), mobs: Object.keys(plan.rates.mobs).sort(),
        after: chainPlan(g, data, sim, [built.steps[2].step], { reach: heldReach(plan), had: hadReach(plan) }).hours };
    }
    return first[i];
  }, { rest: false });
  assert.ok(seen.lost.length > 0, 'the weaker dagger loses no mob');
  assert.deepEqual(seen.mobs, [...beaten].sort());
  assert.ok(Math.abs(seen.plan - seen.plain) > 0.1, seen.plan + ' against ' + seen.plain); // (0.76 h since a dungeon run owes no food: the mobs kept feed less of the plan)
  near(told.find(x => x.i === 2 && x.step).plan, seen.plan);
  near(built.steps[2].gain, seen.plan - seen.after);
});

test('real game: the Chaos and God pieces above what is worn (upgradesOf): the recipes that take a worn piece and that gem and make a piece for the same slot', { skip }, () => {
  const g = game(), data = logData(), world = gameSim(g, data, { seed: 1 }).log.world;
  const best = { mainhand: 'ancient_starfallen_dagger', body: 'starfallen_platebody', legs: 'starfallen_platelegs', helmet: 'starfallen_helmet', ammo: 'starfallen_whetstone' };
  assert.deepEqual(upgradesOf(world, data, best, 'chaos_gem').sort(), ['chaos_starfallen_dagger', 'chaos_starfallen_platebody', 'chaos_starfallen_platelegs', 'chaos_whetstone']);
  assert.deepEqual(upgradesOf(world, data, best, 'god_gem'), []);
  // a weapon without all its dungeon gems takes no Chaos gem; the armour does
  assert.deepEqual(upgradesOf(world, data, { ...best, mainhand: 'fell_starfallen_dagger' }, 'chaos_gem').sort(), ['chaos_starfallen_platebody', 'chaos_starfallen_platelegs', 'chaos_whetstone']);
  // in Chaos pieces: the God ones
  const chaos = { mainhand: 'chaos_starfallen_dagger', body: 'chaos_starfallen_platebody', legs: 'starfallen_platelegs' };
  assert.deepEqual(upgradesOf(world, data, chaos, 'god_gem').sort(), ['god_starfallen_dagger', 'god_starfallen_platebody']);
  assert.deepEqual(upgradesOf(world, data, chaos, 'chaos_gem'), ['chaos_starfallen_platelegs']);
  assert.deepEqual(upgradesOf(world, data, { mainhand: 'ancient_voidcloth_bow' }, 'chaos_gem').length, 1);
});

test('real game: the Chaos pieces above what is worn are candidates (`chaos`) once a mob the account beats drops the Chaos gem: each a step of its own, made of what its recipe asks', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[g.G.maxLevelFor(k)] - sim.account.skills[k].xp);
  // (the whole Starfallen set: in the dagger and the body alone the account dies to the Chaos Plant once in a thousand
  // lives, so it beats no mob that drops the Chaos gem, and no Chaos piece can be made: measured 2026-12-12)
  const set = ['starfallen_platebody', 'starfallen_shield', 'starfallen_helmet', 'starfallen_platelegs', 'starfallen_gloves'];
  for (const id of ['fell_starfallen_dagger', ...set]) { sim.items.set(id, 1); sim.equip(sim.loadout, id); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // (with the queue, as a route is built: without it a plan has its tasks, and so its Barter panels and their gold,
  // for nothing, and the body gains no more than its step costs: 41 hours less, measured 2026-12-11)
  planDefaults.queue = true;
  try {
    const built = chainBuild(g, data, sim, { only: [], skills: [], chaos: true, most: 1 });
    // the Chaos pieces of the armour worn are the ones to look at, each a step of its own: the dagger lacks its Ancient gem (and no God piece: no Chaos piece is worn)
    assert.equal(built.steps.length, 1);
    const made = built.steps[0].step.craft;
    assert.ok(made.length === 1 && set.map(id => 'chaos_' + id).includes(made[0]), JSON.stringify(built.steps[0].step));
    assert.ok(built.steps[0].gain > 100 && built.steps[0].rate > 0 && built.steps[0].hours > 1, JSON.stringify(built.steps[0]));
    assert.equal(sim.d.equipmentLoadouts[sim.loadout].body, 'starfallen_platebody'); // (the account is left as it was)
  } finally { planDefaults.queue = false; }
  // with `only` and no word of Chaos pieces, none is looked at
  assert.deepEqual(chainBuild(g, data, sim, { only: [], skills: [], most: 1 }).steps, []);
});

test('real game: an entry of a dungeon the account does not clear has a gate: the strength to clear it (strength.js clearFor), with the Slay and Delve levels it asks, behind smithed gear where training alone does not do it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills, print = 'raid_feeble/whetstone_blueprint_1';
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[20] - skills[k].xp);
  sim.items.set('iron_dagger', 1); sim.equip(sim.loadout, 'iron_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  // all 20 with an Iron Dagger: training alone does it, so the gate is the rungs up to the levels of that damage
  // (on the food the account can make, `foods` 0: the gate's choice of food has a test of its own below)
  const need = clearFor(g, data, sim, 'feeble', { most: 1e6 }), steps = gatesOf(g, data, sim, print, { foods: 0 });
  assert.ok(need.steps.length > 0 && steps.every(s => s.skill && !s.craft), JSON.stringify(steps));
  for (const s of need.steps) assert.ok(steps.some(x => x.skill === s.skill && x.level === s.level), JSON.stringify(s));
  // asked again of the same account, the search is not made again (the same steps)
  const t = Date.now();
  assert.deepEqual(gatesOf(g, data, sim, 'raid_feeble/dungeon_tablet_t1', { foods: 0 }), steps);
  assert.ok(Date.now() - t < 500, (Date.now() - t) + ' ms');
  // a dungeon a plan before cleared (`had`) has its gate still while the account clears fewer than half its runs;
  // one it clears so has none
  assert.deepEqual(gatesOf(g, data, sim, print, { foods: 0, had: { mobs: {}, raids: { feeble: { seconds: 300 } }, bands: [] } }), steps);
  for (const s of need.steps) sim.account.addXp(s.skill, data.xpTable[s.level] - skills[s.skill].xp);
  sim.touch();
  assert.deepEqual(gatesOf(g, data, sim, print), []);
  // a new account with a Copper Dagger: Slay 10 is part of the gate, as rungs
  const fresh = gameSim(g, data, { seed: 1 });
  fresh.items.set('copper_dagger', 1); fresh.equip(fresh.loadout, 'copper_dagger');
  const gate = gatesOf(g, data, fresh, print, { foods: 0 });
  assert.ok(gate.some(s => s.skill === 'slay' && s.level === 10), JSON.stringify(gate));
  const crafts = gate.filter(s => s.craft).map(s => s.craft);
  if (crafts.length) { const level = g.G.TIER_LEVELS[data.items[crafts[0]].tier], first = gate.findIndex(s => s.craft); for (const skill of ['mine', 'smith']) if (level > 1) assert.ok(gate.findIndex(s => s.skill === skill && s.level === level) < first); }
});

test('real game: a dungeon\'s gate chooses its food: of the gate on the food the account can make and the gates on the next foods above it (Fish and Cook first), the one whose steps take the fewest hours', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills, print = 'raid_feeble/whetstone_blueprint_1';
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[20] - skills[k].xp);
  sim.items.set('iron_dagger', 1); sim.equip(sim.loadout, 'iron_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const before = JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts]);
  // on crab (Fish and Cook 20) the Feeble Dungeon asks an attack skill at 40 (Strike or Heft, as the dry runs'
  // luck has the cheapest split); `foods` 0 reads no other food
  const plain = gatesOf(g, data, sim, print, { foods: 0 }), gate = gatesOf(g, data, sim, print), hit = s => s.skill === 'strike' || s.skill === 'heft';
  assert.ok(plain.some(s => hit(s) && s.level === 40) && !plain.some(s => s.skill === 'fish' || s.skill === 'cook'), JSON.stringify(plain));
  // on lobster (30) it asks far less training, and the fishing and cooking are less than the training saved:
  // Fish 30 and Cook 30 come first, then the lower rungs
  const at = skill => gate.findIndex(s => s.skill === skill), top = skill => Math.max(...gate.filter(s => s.skill === skill).map(s => s.level));
  assert.equal(top('fish'), 30); assert.equal(top('cook'), 30);
  assert.ok(gate.some(hit) && Math.max(...gate.filter(hit).map(s => s.level)) < 40, JSON.stringify(gate));
  assert.ok(at('fish') < gate.findIndex(hit) && at('cook') < gate.findIndex(hit), JSON.stringify(gate));
  // by the chain's own hours (a rung the XP of the steps before has passed is left out, as the builder does)
  const hours = steps => { let k = 0; return chainPlan(g, data, sim, () => { while (k < steps.length && steps[k].level <= skills[steps[k].skill].level) k++; return k < steps.length ? steps[k++] : null; }, { rest: false }).hours; };
  const [fed, bare] = [hours(gate), hours(plain)];
  assert.ok(fed < bare - 1, fed + ' against ' + bare);
  // squid (Fish and Cook 40) asks less training still and more hours in all: not the gate
  assert.ok(!gate.some(s => (s.skill === 'fish' || s.skill === 'cook') && s.level > 30), JSON.stringify(gate));
  assert.equal(JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
  // a mob no training beats on the food the account can make: the next foods are weighed against the lowest set
  // that does it. A new account with a Copper Dagger against the Dire Mushroom: Fish and Cook 20 and no set
  const fresh = gameSim(g, data, { seed: 1 });
  fresh.items.set('copper_dagger', 1); fresh.equip(fresh.loadout, 'copper_dagger');
  const drop = fresh.log.entries.find(e => (e.need.ways || []).some(w => w.from.of === 'lootRoll' && w.from.encounter === 'dire_mushroom')).id;
  const set = gatesOf(g, data, fresh, drop, { foods: 0 }), eaten = gatesOf(g, data, fresh, drop);
  // (until 2026-12-12 the next food alone did it, with no set. Told by a thousand lives the account dies to the Dire
  // Mushroom on any food it can reach without the Iron set, so both gates are the set's, 179.5 hours each: the
  // gate with the next foods is never the dearer one)
  assert.ok(set.some(s => s.craft), JSON.stringify(set));
  assert.ok(eaten.some(s => s.skill === 'cook' && s.level === 20) && eaten.some(s => s.skill === 'fish' && s.level === 20), JSON.stringify(eaten));
  const cost = steps => { let k = 0; return chainPlan(g, data, fresh, () => { while (k < steps.length && steps[k].skill && steps[k].level <= fresh.account.skills[steps[k].skill].level) k++; return k < steps.length ? steps[k++] : null; }, { rest: false }).hours; };
  assert.ok(cost(eaten) <= cost(set) + 1e-6, cost(eaten) + ' against ' + cost(set));
});

test('real game: a dungeon the account clears in fewer than half its runs has its gate still: the training at which half of them clear', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  // (every skill at 20, Fish and Cook 30, and the levels at which one of the twenty dry runs of the Feeble Dungeon clears)
  const levels = { fish: 30, cook: 30, strike: 32, life: 28, dodge: 26, heft: 25, defend: 22 };
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[levels[k] || 20] - skills[k].xp);
  sim.items.set('iron_dagger', 1); sim.equip(sim.loadout, 'iron_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const cleared = () => currentRates(g, data, sim).raidOdds.feeble.cleared;
  assert.ok(cleared() > 0 && cleared() < CLEARED, String(cleared()));
  const before = JSON.stringify([skills, sim.d.equipmentLoadouts]);
  const gate = gatesOf(g, data, sim, 'raid_feeble/dungeon_tablet_t1');
  assert.ok(gate.length > 0 && gate.every(s => s.skill && s.level > skills[s.skill].level), JSON.stringify(gate));
  assert.equal(JSON.stringify([skills, sim.d.equipmentLoadouts]), before);
  // with the gate's levels half the runs clear, and the Tablet has no gate
  for (const s of gate) if (s.level > skills[s.skill].level) sim.account.addXp(s.skill, data.xpTable[s.level] - skills[s.skill].xp);
  sim.touch();
  assert.ok(cleared() >= CLEARED, String(cleared()));
  assert.deepEqual(gatesOf(g, data, sim, 'raid_feeble/dungeon_tablet_t1'), []);
});

test('real game: a whetstone behind the blueprint of a dungeon the account does not clear is taken with the dungeon\'s gate: the training that clears it, the blueprint, the whetstone', { skip }, () => {
  // (every skill at 30: at 20 the gate is eight rungs, and the account a chain brings up them, which trains a
  // little more than the rungs ask, clears none of its twenty runs where the account the gate was tried on
  // cleared one: a gate is by its making the least that clears at all, and a run's luck moves with the account)
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[30] - skills[k].xp);
  sim.items.set('iron_dagger', 1); sim.equip(sim.loadout, 'iron_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const gate = gatesOf(g, data, sim, 'raid_feeble/whetstone_blueprint_1');
  const built = chainBuild(g, data, sim, { only: [], skills: [], whetstones: true, most: 1 }), steps = built.steps.map(s => s.step);
  const last = steps.at(-1), at = steps.indexOf('raid_feeble/whetstone_blueprint_1');
  assert.ok(Array.isArray(last.craft) && /^(copper|tin)_whetstone$/.test(last.craft[0]), JSON.stringify(last));
  assert.equal(at, steps.length - 2);
  // before the blueprint: rungs alone, the dungeon's gate as gatesOf reads it (the food it chooses first, then the
  // levels that clear the Feeble Dungeon on that food), each told as part of the whetstone's gate
  // (a rung the fights of the steps before it have passed is left out: training Strike pays Dodge too)
  assert.ok(at > 0 && steps.slice(0, at).every(s => s.level > 30 && gate.some(x => x.skill === s.skill && x.level === s.level)), JSON.stringify(steps));
  assert.ok(gate.filter(s => s.skill === 'fish' || s.skill === 'cook').every(s => steps.slice(0, at).some(x => x.skill === s.skill && x.level === s.level)), JSON.stringify(steps));
  assert.ok(steps.slice(0, at).some(s => s.skill === 'strike' || s.skill === 'heft'), JSON.stringify(steps));
  assert.ok(built.steps.slice(0, -1).every(s => JSON.stringify(s.gate) === JSON.stringify(last)));
  assert.ok(built.steps.at(-1).gain > 0 && built.steps[at].hours > 0, JSON.stringify(built.steps.at(-1)));
  assert.equal(skills.strike.level, 30); // (the account is left as it was)
});

test('real game: where no training or food clears a dungeon, the Chef\'s Spices and Hot Sauces of the Fortress bands the account\'s runs reach are weighed as its gate: the fewest that do it, as hits of their pools until each is had', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills, tablet = 'raid_fell/dungeon_tablet_t4';
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[g.G.maxLevelFor(k)] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves', 'belt']) { sim.items.set('starfallen_' + piece, 1); sim.equip(sim.loadout, 'starfallen_' + piece); }
  // (two clones on a loadout with nothing on it: with all four on the host's the Fell Dungeon is cleared by a run in
  // twenty or thirty, which twenty dry runs show or miss by their luck, and with one bare clone the Helm of the
  // Depths alone clears one run in twenty)
  const bare = Object.keys(g.G.LOADOUT_DEFS).find(id => id !== sim.loadout);
  sim.clones = [sim.loadout, sim.loadout, bare, bare];
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const before = JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts, sim.d.unlocks]);
  const cleared = () => raidOdds(g, sim, 'fell', { runs: 20, stock: { whale: 5000 } }).cleared;
  // every skill at its top, a plain Starfallen set, whale: the Fell Dungeon is not cleared, and there is nothing to
  // train or cook. Without the Fortress rares (`rares` false) nothing does it: no smithed piece above what is worn clears it
  assert.equal(cleared(), 0);
  assert.deepEqual(gatesOf(g, data, sim, tablet, { rares: false, potions: false }), []);
  // a bite heals a fifth more for each Chef's Spice (and comes a quarter second sooner for each Hot Sauce): the
  // fewest of them with which half the runs clear, the spices first and the lowest band first, each by hits of its
  // band's pool until luck gives it
  const gate = gatesOf(g, data, sim, tablet, { potions: false });
  assert.ok(gate.length > 2 && gate.every(s => /^fortress_t\d$/.test(s.pool) && /^raid_gauntlet\/(chef_spice|hot_sauce)_t\d$/.test(s.until)), JSON.stringify(gate));
  assert.deepEqual(gate.slice(0, 3), [1, 2, 3].map(t => ({ pool: 'fortress_t' + t, until: 'raid_gauntlet/chef_spice_t' + t })));
  assert.ok(gate.findIndex(s => /hot_sauce/.test(s.until)) === -1 || gate.findIndex(s => /hot_sauce/.test(s.until)) > gate.findLastIndex(s => /chef_spice/.test(s.until)));
  assert.equal(JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts, sim.d.unlocks]), before);
  // as a chain takes it: a hit of the pool for as long as the spice is not owned, every member won on the way kept
  const hits = chainPlan(g, data, sim, () => (sim.book.owned.has(gate[0].until) ? null : { pool: gate[0].pool }), { rest: false });
  assert.ok(hits.steps.length >= 1 && hits.steps.at(-1).got === gate[0].until && new Set(hits.steps.map(s => s.got)).size === hits.steps.length, JSON.stringify(hits.steps.map(s => s.got)));
  // with all but the last of them owned fewer than half the runs clear, with all of them half do
  for (const [k, step] of gate.entries()) {
    const e = sim.log.entries.find(x => x.id === step.until); own(sim.d, e, g.G.SHARD_SETS); sim.book.owned.add(e.id);
    sim.touch();
    if (k >= gate.length - 2) assert.equal(cleared() >= CLEARED, k === gate.length - 1);
  }
});

test('real game: the end of a route (`reach`): once no candidate gains, the builder takes the gate of something the plan still counts at the floor\'s figures (a mob not beaten, a dungeon not cleared, the next Chaos band), the one whose steps take the fewest hours', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[20] - skills[k].xp);
  sim.items.set('iron_dagger', 1); sim.equip(sim.loadout, 'iron_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const before = JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts]);
  // the plan of this account counts kills of mobs it does not beat and runs of dungeons it does not clear
  const plan = planOf(g, data, sim, { inputs: true }), far = farHours(plan.model.columns, plan.x, plan.rates);
  assert.ok(far.hours > 0 && Object.keys(far.by).some(id => id.startsWith('kill:')) && Object.keys(far.by).some(id => id.startsWith('run:')), JSON.stringify(Object.keys(far.by)));
  // no candidates at all (`only` and `skills` empty): without `reach` the chain is empty
  assert.equal(chainBuild(g, data, sim, { only: [], skills: [] }).steps.length, 0);
  // with it: one gate, whole (`most` 1 ends the chain after it), each step told with what it reaches
  const told = [], built = chainBuild(g, data, sim, { only: [], skills: [], reach: true, most: 1, log: x => told.push(x) });
  assert.ok(built.steps.length > 0 && built.steps.every(s => s.reach === built.steps[0].reach && s.step.skill), JSON.stringify(built.steps));
  const entry = sim.log.entries.find(e => e.id === built.steps[0].reach), way = entry.need.ways.find(w => w.from.of === 'lootRoll' || w.from.of === 'run');
  const own = rates => (way.from.of === 'lootRoll' ? rates.mobs[way.from.encounter] : rates.raids[way.from.raid]);
  assert.ok(!own(plan.rates), JSON.stringify(way.from));
  // the steps are that entry's gate as gatesOf reads it (a rung passed on the way is left out), and with them
  // behind the account the mob is beaten (the dungeon cleared)
  const gate = gatesOf(g, data, sim, entry.id);
  assert.ok(built.steps.every(s => gate.some(x => x.skill === s.step.skill && x.level === s.step.level)), JSON.stringify([built.steps.map(s => s.step), gate]));
  assert.equal(JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
  for (const s of built.steps) sim.account.addXp(s.step.skill, Math.max(0, data.xpTable[s.step.level] - skills[s.step.skill].xp));
  for (const s of built.steps) for (const [skill, xp] of Object.entries(s.xp)) if (skill !== s.step.skill) sim.account.addXp(skill, xp);
  sim.touch();
  assert.ok(own(currentRates(g, data, sim)), 'not its own after the gate');
});

test('real game: a Chaos Dungeon band that is not the account\'s own has a gate: the Tablet that opens the dungeon (behind its own gate), Slay 20 and Delve 20, and the strength for the wave before the band (strength.js bandFor); the next band up is a candidate for its specials', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills, tablet = sim.chaosKey;
  const inBand = band => sim.log.entries.find(e => (e.need.ways || []).some(w => w.from.of === 'kill' && w.from.band === band)).id;
  // a new account with a Copper Dagger, the first band: what clears the Feeble Dungeon, Slay 20 and Delve 20, then the Tablet
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const fresh = gatesOf(g, data, sim, inBand('t1')), feeble = gatesOf(g, data, sim, tablet);
  assert.equal(fresh.at(-1), tablet);
  for (const s of feeble) assert.ok(fresh.slice(0, -1).some(x => JSON.stringify(x) === JSON.stringify(s) || (x.skill === s.skill && x.level >= s.level)), JSON.stringify(s));
  for (const skill of ['slay', 'delve']) assert.ok(fresh.some(s => s.skill === skill && s.level === 20), skill);
  // all 30 with an Aluminum Dagger: it clears the Feeble Dungeon now and then, in fewer than half its runs: the
  // training that clears half (the Tablet's own gate), then the Tablet, stand before the first band
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[30] - skills[k].xp);
  sim.items.set('aluminum_dagger', 1); sim.equip(sim.loadout, 'aluminum_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const half = gatesOf(g, data, sim, tablet);
  assert.ok(half.length > 0 && half.every(s => s.skill), JSON.stringify(half));
  assert.deepEqual(gatesOf(g, data, sim, inBand('t1')), [...half, tablet]);
  // a band further up: the levels of bandFor's damage before the Tablet
  const need = bandFor(g, data, sim, 't2', { most: 1e6 }), second = gatesOf(g, data, sim, inBand('t2'));
  assert.ok(need.steps.length > 0 && second.at(-1) === tablet && second.length > 1, JSON.stringify(second));
  // (or a higher level of the skill, where the Tablet's own gate asks more)
  for (const s of need.steps) assert.ok(second.some(x => x.skill === s.skill && x.level >= s.level), JSON.stringify(s));
  // a band the account has had as its own: no gate; with the Tablet owned: none for the first band
  assert.deepEqual(gatesOf(g, data, sim, inBand('t2'), { had: { mobs: {}, raids: {}, bands: ['t1', 't2'] } }), []);
  // the builder: the first band's pool is a candidate though the dungeon is not open, behind the Tablet and the
  // Tablet's own gate
  const luck = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30].find(n => poolDraw(sim, 'chaos_t1', { luck: n }) === 'raid_chaos/dual_wield_t1');
  const built = chainBuild(g, data, sim, { only: [], skills: [], specials: ['chaos_t1'], most: 1, luck });
  assert.deepEqual(built.steps.slice(-2).map(s => s.step), [tablet, { pool: 'chaos_t1' }]);
  assert.ok(built.steps.length > 2 && built.steps.slice(0, -2).every(s => s.step.skill && half.some(x => x.skill === s.step.skill && x.level === s.step.level)), JSON.stringify(built.steps.map(s => s.step)));
  assert.ok(built.steps.slice(0, -1).every(s => JSON.stringify(s.gate) === JSON.stringify({ pool: 'chaos_t1' })));
  assert.ok(built.steps.at(-2).hours > 0 && built.steps.at(-1).gain > 0, JSON.stringify(built.steps.at(-1)));
  assert.ok(!sim.book.owned.has(tablet)); // (the account is left as it was)
});

test('real game: a Banner, a Ledger and a band of rares that the account\'s Fortress runs do not reach have a gate: the level of the roles\' skills and Vigor at which a run does (strength.js fortressFor), as rungs', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[30] - skills[k].xp);
  sim.touch();
  const before = JSON.stringify([skills, [...sim.book.owned], sim.d.unlocks]);
  const tops = steps => Object.fromEntries(steps.map(s => [s.skill, s.level])); // (rungs rise: the last of a skill is its level)
  const all = level => Object.fromEntries(['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew', 'vigor'].map(skill => [skill, level]));
  // all 30: the Banner of wave 20 is within its runs, the Banner of wave 40 is not
  assert.deepEqual(gatesOf(g, data, sim, 'raid_gauntlet/gauntlet_banner_t1'), []);
  const banner = gatesOf(g, data, sim, 'raid_gauntlet/gauntlet_banner_t2'), wave = fortressFor(g, data, sim, { wave: 40 });
  assert.ok(wave.level > 30 && banner.every(s => s.skill && s.level > 30), JSON.stringify(banner));
  assert.deepEqual(tops(banner), all(wave.level));
  // a Ledger by the deposits it asks of the host, a rare by the wave its band opens at
  assert.deepEqual(tops(gatesOf(g, data, sim, 'raid_gauntlet/gauntlet_ledger_t2')), all(fortressFor(g, data, sim, { deposits: 2850 }).level));
  assert.deepEqual(tops(gatesOf(g, data, sim, 'raid_gauntlet/satchel_t3')), all(fortressFor(g, data, sim, { band: 't3' }).level));
  assert.equal(JSON.stringify([skills, [...sim.book.owned], sim.d.unlocks]), before);
});

test('real game: the nearest of what a plan still counts at the floor\'s figures (farOf) names the Fortress too: the lowest Banner, the lowest Ledger and a rare of the lowest band that no run of the account reaches', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[30] - skills[k].xp);
  sim.touch();
  // all 30: its Fortress runs end at wave 21 or 22 with under 300 deposits of the host's
  const plan = planOf(g, data, sim, { inputs: true }), far = farOf(g, data, sim, plan);
  assert.ok(far.all.some(id => id.startsWith('run:gauntlet@') || id === 'more:gauntlet'), JSON.stringify(far.all));
  const fort = far.near.filter(x => x.key.startsWith('fortress:'));
  assert.deepEqual(fort.slice(0, 2), [{ key: 'fortress:wave 40', entry: 'raid_gauntlet/gauntlet_banner_t2' }, { key: 'fortress:deposits 800', entry: 'raid_gauntlet/gauntlet_ledger_t1' }]);
  assert.equal(fort.length, 3);
  const band = /^fortress:band (t[23])$/.exec(fort[2].key), rare = sim.log.entries.find(e => e.id === fort[2].entry);
  assert.ok(band && rare.need.ways.some(w => w.pool && w.from.raid === 'gauntlet' && w.from.band === band[1]), JSON.stringify(fort[2]));
  // each has a gate of levels (gatesOf), and the mobs not beaten are named as before
  assert.ok(gatesOf(g, data, sim, fort[0].entry).length > 0);
  assert.ok(far.near.some(x => x.key.startsWith('kill:')));
});

test('real game: where no training or food clears a dungeon, a potion drunk as needed is weighed as its gate: the defensive potion the Brew level finishes, drunk in the dungeons where the plan finds the clears with it cheaper', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills, tablet = 'raid_fell/dungeon_tablet_t4';
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[g.G.maxLevelFor(k)] - skills[k].xp);
  for (const piece of ['dagger', 'shield', 'helmet', 'platebody', 'platelegs', 'gloves']) { sim.items.set('starfallen_' + piece, 1); sim.equip(sim.loadout, 'starfallen_' + piece); }
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const state = () => JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts, sim.d.unlocks, sim.drinks || null, sim.d.activePotions || null, sim.d.combatPotionUse || null, sim.drinksNeeded || null]), before = state();
  // every skill at its top, a plain Starfallen set without its belt: the Fell Dungeon is not cleared (with the
  // belt a run in twenty or thirty clears it, which twenty dry runs show or miss). With the Fortress Potion (the
  // defensive potion of Brew 99) half the runs clear, and making the first one takes less than the gate without
  // potions (the Chef's Spices of the first two Fortress bands)
  const gate = gatesOf(g, data, sim, tablet);
  assert.deepEqual(gate, [{ drink: 'fortress_potion_t10', needed: true }]);
  assert.equal(state(), before);
  const dry = gatesOf(g, data, sim, tablet, { potions: false });
  const hours = steps => chainPlan(g, data, sim, steps, { rest: false }).hours;
  assert.deepEqual(dry, [1, 2].map(t => ({ pool: 'fortress_t' + t, until: 'raid_gauntlet/chef_spice_t' + t })));
  assert.ok(hours(gate) < hours(dry));
  // behind the step the Tablet can be had: the dungeon is the account's own, on the potion
  const chain = chainPlan(g, data, sim, [...gate, tablet], { rest: false });
  assert.equal(chain.steps.length, 2);
  assert.throws(() => chainPlan(g, data, sim, [tablet], { rest: false }), /cannot be had/);
  assert.equal(state(), before);
  // an account that drinks it so already asks nothing more
  const drunk = [];
  chainPlan(g, data, sim, i => { if (i === 1) drunk.push(gatesOf(g, data, sim, tablet)); return [gate[0]][i]; }, { rest: false });
  assert.deepEqual(drunk, [[]]);
});

test('real game: the set of a tier for a style (madeSet): the pieces its skill makes for that style\'s loadout, with its arrows or missiles, and no offhand beside a two-handed weapon', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), recipes = sim.log.world.recipes;
  const slots = ids => ids.map(id => data.items[id].slot).sort().join();
  // melee, as before: seven smithed pieces, the dagger where no weapon is held, no whetstone
  const copper = madeSet(data, sim, 0, 'melee');
  assert.ok(copper.includes('copper_dagger') && copper.every(id => recipes[id].skill === 'smith' && data.items[id].tier === 0), copper.join());
  assert.equal(slots(copper), 'belt,body,hands,head,legs,mainhand,offhand');
  // ranged: Craft's pieces, the bow (two-handed: no buckler beside it) and the tier's arrows
  const leather = madeSet(data, sim, 0, 'range');
  assert.ok(leather.includes('leather_bow') && leather.includes('leather_arrow') && leather.every(id => recipes[id].skill === 'craft' && data.items[id].tier === 0), leather.join());
  assert.equal(slots(leather), 'ammo,belt,body,hands,head,legs,mainhand');
  // magic: Imbue's pieces, the wand with its ward, and the tier's missiles
  const dim = madeSet(data, sim, 0, 'magic');
  assert.ok(dim.includes('dim_wand') && dim.includes('dim_missile') && dim.every(id => recipes[id].skill === 'imbue' && data.items[id].tier === 0), dim.join());
  assert.equal(slots(dim), 'ammo,belt,body,hands,head,legs,mainhand,offhand');
  // the weapon of the kind held on that style's loadout, and what is worn there is left out
  sim.items.set('leather_crossbow', 1); sim.equip('range_1', 'leather_crossbow');
  const next = madeSet(data, sim, 1, 'range'), same = madeSet(data, sim, 0, 'range');
  assert.ok(next.some(id => /_crossbow$/.test(id)) && !next.some(id => /_bow$/.test(id)) && next.some(id => data.items[id].slot === 'offhand') && next.every(id => data.items[id].tier === 1), next.join());
  assert.ok(!same.includes('leather_crossbow') && !same.includes('leather_bow'), same.join());
});

test('real game: a style the account has no loadout of is not reached (`styles`): the plan still pays its skills out of any damage, farOf names it with its gate (the first weapon of the style and its ammo, on the style\'s loadout), the end of a route takes that gate, and behind it a level of the style\'s skill is a candidate with a gain', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), skills = sim.account.skills;
  for (const k of Object.keys(skills)) sim.account.addXp(k, data.xpTable[20] - skills[k].xp);
  sim.items.set('iron_dagger', 1); sim.equip(sim.loadout, 'iron_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  const before = JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts]);
  const plan = planOf(g, data, sim, { inputs: true });
  assert.ok(plan.x.get('train:sight') > 0 && plan.x.get('train:focus') > 0);
  const bow = { craft: ['leather_bow', 'leather_arrow'], on: 'range_1' }, wand = { craft: ['dim_wand', 'dim_missile'], on: 'magic_1' };
  const sort = x => ({ ...x, steps: x.steps.map(st => ({ ...st, craft: [...st.craft].sort() })) }), sorted = st => ({ ...st, craft: [...st.craft].sort() });
  const far = farOf(g, data, sim, plan, { styles: true }), named = far.near.filter(x => x.key.startsWith('style:')).map(sort);
  assert.deepEqual(named, [{ key: 'style:range', entry: 'capes/sight/cape', steps: [sorted(bow)] }, { key: 'style:magic', entry: 'capes/focus/cape', steps: [sorted(wand)] }]);
  assert.ok(far.all.includes('train:sight') && far.all.includes('train:surge'));
  assert.ok(!farOf(g, data, sim, plan).near.some(x => x.key.startsWith('style:')));
  // the end of a route: of the gates of what is not reached the one of the fewest hours, here a style's (a weapon
  // and its ammo of the first tier take minutes), told with the entry behind it
  const built = chainBuild(g, data, sim, { only: [], skills: [], reach: true, styles: true, most: 1 });
  assert.equal(built.steps.length, 1);
  const gate = built.steps[0], family = gate.step.on === 'range_1' ? 'range' : 'magic', skill = family === 'range' ? 'sight' : 'focus';
  assert.deepEqual([sorted(gate.step), gate.reach], family === 'range' ? [sorted(bow), 'capes/sight/cape'] : [sorted(wand), 'capes/focus/cape']);
  assert.equal(JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
  // behind the gate the style is the account's own: its skills are paid by its own kills, so a level of one gains
  const then = chainBuild(g, data, sim, { first: [gate.step], only: [], skills: [skill], styles: [], most: 2 });
  assert.deepEqual(then.steps.map(s => s.step.skill || null), [null, skill]);
  assert.ok(then.steps[1].gain > 0, JSON.stringify(then.steps[1]));
  // and the style's sets are candidates (`styles` names the styles looked at; `gear` off: no melee set): the
  // pieces not worn on its loadout, behind the levels of the skills that make them
  const sets = chainBuild(g, data, sim, { first: [bow], only: [], skills: [], gear: false, styles: ['range'], most: 2 });
  const set = sets.steps.at(-1);
  assert.ok(sets.steps.length >= 2 && Array.isArray(set.step.craft) && set.step.on === 'range_1' && set.gain > 0, JSON.stringify(sets.steps.map(s => s.step)));
  assert.ok(set.step.craft.every(id => sim.log.world.recipes[id].skill === 'craft') && !set.step.craft.includes('leather_bow'));
  assert.ok(sets.steps.slice(1, -1).every(s => ['forage', 'craft'].includes(s.step.skill) && s.gate === set.step), JSON.stringify(sets.steps.map(s => s.step)));
  assert.equal(JSON.stringify([skills, [...sim.book.owned], sim.d.equipmentLoadouts]), before);
});

test('real game: with the quests of a chain, a candidate is measured against the account with the quests it can do at once: a quest whose mob the plan beats is done before any step, and is no gain of the step', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  for (const k of Object.keys(sim.account.skills)) sim.account.addXp(k, data.xpTable[20] - sim.account.skills[k].xp);
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() }); sim.touch();
  planDefaults.quests = true;
  try {
    const built = chainBuild(g, data, sim, { only: [lantern], skills: [], most: 1 });
    assert.deepEqual(built.steps.map(s => s.step), [lantern]);
    // as the builder sees the account: behind the quests it can do as it stands (chainPlan's `begun`)
    let none, taken, plan;
    chainPlan(g, data, sim, i => {
      if (i > 0) return null;
      plan = planOf(g, data, sim, { inputs: true, had: { mobs: {}, raids: {}, bands: [] } });
      const reach = heldReach(plan), had = hadReach(plan);
      none = chainPlan(g, data, sim, [], { reach, had }); taken = chainPlan(g, data, sim, [lantern], { reach, had });
      return null;
    }, { rest: false });
    // the plan beats the goblin a quest asks for one kill of: that quest is done at the start of any chain measured
    assert.ok(none.begun && none.begun.quests.length > 0 && Math.abs(none.hours - plan.hours) > 1, JSON.stringify(none.begun) + ' ' + none.hours + ' against ' + plan.hours);
    near(built.steps[0].gain, none.hours - taken.hours);
  } finally { planDefaults.quests = false; }
});
