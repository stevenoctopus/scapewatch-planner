// The hours of an order of milestones on the real game (src/solver/policy/order.js): the phase programme
// (phases.js) with each phase at the account's own rates as they stand once the milestones before it are owned.
// Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { orderPlan } from '../src/solver/policy/order.js';
import { planOf, currentRates } from '../src/solver/policy/plan.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);

test('real game: the hours of an order of milestones: the lantern first at an armed new account\'s rates, then the rest with the lantern owned', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  // (the phase programme plays any task at any time: its plan is the one without the queue)
  const plan = planOf(g, data, sim, { inputs: true, queue: false });
  // no milestone first: the plan itself, with what processing takes counted (in every order alike, whether or not
  // it makes an item: orders are compared with one another)
  near(orderPlan(g, data, sim, []).hours, plan.hours);
  // (compared without the log's first crafts, which only a plan with inputs holds: their XP makes it shorter)
  const bare = planOf(g, data, sim, { inputs: true, queue: false, firsts: false }).hours;
  assert.ok(bare > planOf(g, data, sim, { queue: false }).hours + 100, bare + ' with inputs counted');
  const first = orderPlan(g, data, sim, [[lantern]]);
  assert.equal(first.phases.length, 2);
  near(first.phases[0].hours + first.phases[1].hours, first.hours);
  // the first phase holds the lantern's kills at today's rates (1 in 500 a loot roll, just over one roll a kill) and their food
  const kills = (first.x.get('kill:feeble_rage_slime@p0') || 0) + (first.x.get('luckykill:feeble_rage_slime@p0') || 0);
  assert.ok(kills > 450 && kills <= 500 + 1e-6, kills + ' kills');
  assert.ok(first.phases[0].hours > 5 && first.phases[0].hours < 40, first.phases[0].hours);
  // nothing of the first phase uses what the account has not reached
  for (const [id, n] of first.x) {
    const m = n > 1e-9 && /^(?:do|lucky):(.+)@p0$/.exec(id);
    if (m) { const a = sim.log.world.activities.get(m[1]); assert.ok(a.level <= sim.account.skills[a.skill].level, id); }
  }
  // the lantern is worth going for first: the whole is shorter than the plan at today's rates
  assert.ok(first.hours < plan.hours, first.hours + ' against ' + plan.hours);
  // the account is as it was: the lantern is not owned, and the plan is the same plan
  assert.equal(sim.book.owned.has(lantern), false);
  near(planOf(g, data, sim, { inputs: true, queue: false }).hours, plan.hours);
  // a milestone that cannot be had as the account is now cannot come first
  assert.throws(() => orderPlan(g, data, sim, [['raid_gauntlet/gauntlet_banner_t1']]), /cannot be had/);
});

test('real game: an order the solver used to lose its accuracy on (it called it impossible) is solved: a chest lantern first, then the Rage Slime\'s', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1', chest = 'chest_d2/enchanted_lantern_d2';
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  const one = orderPlan(g, data, sim, [[lantern], [chest]]), other = orderPlan(g, data, sim, [[chest], [lantern]]);
  // both orders hold the same work; they differ by what each lantern saves on the other's phase: a few hours of 24,000
  assert.ok(Math.abs(one.hours - other.hours) < 0.01 * one.hours, one.hours + ' and ' + other.hours);
  // the dear one first is the longer order
  assert.ok(other.hours > one.hours, one.hours + ' and ' + other.hours);
});

test('real game: a level is a step of an order: a milestone behind a level cannot come first, and can once the level is reached in a phase before it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), scope = 'task_completion_unlocks/telescope_t1';
  // the tier 1 telescope rolls on finished skilling tasks of tier 1: a new account has reached no such activity
  assert.throws(() => orderPlan(g, data, sim, [[scope]]), /cannot be had/);
  const tier1 = [...sim.log.world.activities.values()].filter(a => a.skill === 'fish' && a.tier === 1).sort((a, b) => a.level - b.level)[0];
  assert.ok(tier1.level > 1, 'tier 1 fishing is at level ' + tier1.level);
  const xp = sim.account.skills.fish.xp, level = sim.account.skills.fish.level;
  const r = orderPlan(g, data, sim, [[{ skill: 'fish', level: tier1.level }], [scope]]);
  assert.equal(r.phases.length, 3);
  // the first phase is the fishing up to that level with what a new account has reached: its XP, at tier 0
  let fished = 0;
  for (const [id, n] of r.x) {
    const m = n > 1e-9 && /^(?:do|lucky):(.+)@p0$/.exec(id);
    if (m) { const a = sim.log.world.activities.get(m[1]); assert.equal(a.tier, 0, id); if (a.skill === 'fish') fished += n; }
  }
  assert.ok(fished > 0 && r.phases[0].hours > 0, fished + ' fishing actions');
  // the second phase holds tier 1 tasks: the telescope is 0.8% a finished task (1% once the shiny one is owned), so about 125 of them
  const tasks = [...r.x].filter(([id]) => /^(?:do|lucky):.+@p1$/.test(id)).reduce((t, [id, n]) => { const a = sim.log.world.activities.get(/^(?:do|lucky):(.+)@p1$/.exec(id)[1]); return t + (a.tier === 1 ? n : 0); }, 0);
  assert.ok(tasks > 0, 'tier 1 actions in the second phase: ' + tasks);
  assert.ok(r.phases[1].hours > 1, r.phases[1].hours);
  // the account is as it was
  assert.deepEqual([sim.account.skills.fish.xp, sim.account.skills.fish.level], [xp, level]);
  // a level already reached is no step
  assert.throws(() => orderPlan(g, data, sim, [[{ skill: 'fish', level: 1 }]]), /reached already/);
});

test('real game: a weapon made is a step of an order: an unarmed account mines, smelts and makes a Copper Dagger, and fights with it in the phases after', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';
  const worn = JSON.stringify(sim.d.equipmentLoadouts), items = JSON.stringify([...sim.items]);
  // unarmed it wins its fights only by eating through them: the lantern first costs several times what the dagger and then the lantern do
  const bare = orderPlan(g, data, sim, [[lantern]]);
  const r = orderPlan(g, data, sim, [[{ craft: 'copper_dagger' }], [lantern]]);
  assert.ok(bare.phases[0].hours > 3 * (r.phases[0].hours + r.phases[1].hours), bare.phases[0].hours + ' against ' + r.phases[0].hours + ' + ' + r.phases[1].hours);
  assert.equal(r.phases.length, 3);
  // the first phase: one dagger made of ten bars, each of an ore; a failed smelt uses its ore too, so more ore than bars
  const at = (id, k) => r.x.get(id + '@p' + k) || 0;
  near(at('craft:copper_dagger', 0), 1);
  const smelts = at('do:smith/copper_bar', 0) + 2 * at('lucky:smith/copper_bar', 0), mined = at('do:mine/copper_ore', 0) + 2 * at('lucky:mine/copper_ore', 0);
  // ten bars: ten smelting actions that succeed (a new account's fail now and then), an ore each, and at least a mining action an ore
  const smelt = currentRates(g, data, sim).activity['smith/copper_bar'];
  assert.ok(smelt.yield > 0.5 && smelt.yield < 1 && smelt.save === 0, JSON.stringify(smelt));
  assert.ok(smelts >= 10 - 1e-6 && smelts <= 10 / smelt.yield + 1e-6, smelts + ' smelting actions');
  assert.ok(mined >= smelts - 1e-6 && mined < 3 * smelts, mined + ' mining actions for ' + smelts + ' ore');
  // (the phase may also hold food for the fights after it: what is made stays at hand)
  assert.ok(r.phases[0].hours >= (smelts + mined) * smelt.seconds / 3600 - 1e-6, r.phases[0].hours + ' h');
  // the second: the lantern's kills, with the dagger worn
  const kills = at('kill:feeble_rage_slime', 1) + at('luckykill:feeble_rage_slime', 1);
  assert.ok(kills > 450 && kills <= 500 + 1e-6, kills + ' kills');
  // the account is as it was: nothing worn, nothing made
  assert.deepEqual([JSON.stringify(sim.d.equipmentLoadouts), JSON.stringify([...sim.items])], [worn, items]);
  // a recipe above the account's level is no step until its level is one before it
  assert.throws(() => orderPlan(g, data, sim, [[{ craft: 'tin_dagger' }]]), /tin_dagger needs smith level 10/);
  assert.throws(() => orderPlan(g, data, sim, [[{ craft: 'no_such_item' }]]), /no recipe/);
});

test('real game: orders costed for one account share the models of their phases: a phase is the same whenever the same steps are behind it', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), L = (skill, level) => ({ skill, level });
  const a = L('fish', 5), b = L('mine', 5), c = L('cook', 5), cache = new Map();
  const first = orderPlan(g, data, sim, [[a], [b]], { cache });
  // the account as it is, the first phase, the phase behind a, the rest behind a and b
  assert.equal(cache.size, 4);
  const second = orderPlan(g, data, sim, [[a], [c]], { cache });
  assert.equal(cache.size, 5); // only the rest behind a and c is new
  const swapped = orderPlan(g, data, sim, [[b], [a]], { cache });
  assert.equal(cache.size, 6); // the phase behind b; the rest behind b and a is the rest behind a and b
  // and the hours are those of an order costed by itself
  near(first.hours, orderPlan(g, data, sim, [[a], [b]]).hours);
  near(second.hours, orderPlan(g, data, sim, [[a], [c]]).hours);
  near(swapped.hours, orderPlan(g, data, sim, [[b], [a]]).hours);
  assert.ok(Math.abs(first.hours - swapped.hours) > 1e-9 || first.phases[0].hours !== swapped.phases[0].hours);
});

test('real game: an order\'s plan for now: what a thing made in the first phase is worth, at the prices of the whole order', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';
  const r = orderPlan(g, data, sim, [[{ craft: 'copper_dagger' }], [lantern]]), now = r.now;
  // the first phase as a plan: its columns under their own names, the account's rates, the amounts of the answer
  // (the bars are smelted on normal or on Lucky cooldowns, whichever the answer plays: a Lucky cooldown is two
  // actions for the same walk an action)
  const played = id => now.model.columns.find(c => (c.id === 'do:' + id || c.id === 'lucky:' + id) && now.x.get(c.id) > 1e-9);
  const smelt = played('smith/copper_bar'), mine = played('mine/copper_ore');
  assert.ok(smelt && mine && now.rates.activity['smith/copper_bar'].seconds > 0);
  near(now.x.get('craft:copper_dagger'), 1);
  near(now.x.get(smelt.id), r.x.get(smelt.id + '@p0'));
  assert.equal(now.hours, r.hours);
  // no column of the phase is worth more than its time, and one the answer plays is worth its time
  for (const c of now.model.columns) assert.ok(now.worth({ makes: c.makes, uses: c.uses }) <= c.hours + 1e-6 * Math.max(1, c.hours), c.id + ' ' + now.worth(c) + ' of ' + c.hours);
  near(now.worth({ makes: smelt.makes, uses: smelt.uses }), smelt.hours, 1e-5);
  near(now.worth({ makes: mine.makes }), mine.hours, 1e-5);
  // a bar is worth most while the dagger waits for it: the ten bars the phase plans, and less for bars beyond them
  const bars = n => now.worth({ makes: { 'item:copper_bar': n } });
  assert.ok(bars(1) > 0);
  near(bars(10), 10 * bars(1), 1e-6);
  assert.ok(bars(30) < 2 * bars(10), bars(30) + ' for 30 bars against ' + bars(10) + ' for 10');
  // and a thing used up now costs what it is worth
  near(now.worth({ uses: { 'item:copper_bar': 1 } }), -bars(1), 1e-6);
  // with no step the plan for now is the plan itself
  const plain = orderPlan(g, data, sim, []).now, fish = plain.model.columns.find(c => c.id === 'do:fish/raw_shrimp');
  assert.ok(plain.worth({ makes: fish.makes }) <= fish.hours + 1e-9 && plain.worth({ makes: fish.makes }) > 0);
});
