// The route policy following an order of steps (src/solver/policy/route.js with `order`): tasks are valued by the
// order's plan for now (order.js), the items of the order are made and worn when they can be, and a step the
// account has is behind it. Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { routePolicy } from '../src/solver/policy/route.js';
import { orderPlan } from '../src/solver/policy/order.js';
import { taskValue } from '../src/solver/policy/value.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);

test('real game: the route policy follows an order: an unarmed new account values the ore and the bars of its dagger first, makes and wears it, and goes on to the lantern', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 }), lantern = 'feeble/feeble_rage_slime/enchanted_lantern_t1';
  const order = [{ craft: 'copper_dagger' }, lantern], policy = routePolicy(g, data, { order });
  const plan = policy.plans(sim);
  near(plan.hours, orderPlan(g, data, sim, order.map(s => [s])).hours);
  assert.deepEqual(policy.left(sim), order);
  assert.deepEqual([plan.goal.item, plan.goal.uses], ['copper_dagger', [{ itemId: 'copper_bar', qty: 10 }]]);
  // a task of 20 at a node of its own, started from there. Every hour of play the order needs is worth an hour, so
  // the kinds of gathering are worth much the same; copper ore is worth more while the dagger waits for it
  const acts = sim.log.world.activities, task = key => ({ kind: 'skilling', skill: key.split('/')[0], activity: key, node: acts.get(key).nodes[0], quantity: 20, lucky: false });
  const rate = (p, key) => { const t = task(key); return taskValue(p, sim, t, { from: t.node }).rate; };
  const slay = (p, taskId) => taskValue(p, sim, { kind: 'slay', taskId, quantity: 20, lucky: false }, { from: p.rates.fights[taskId].node });
  assert.ok(rate(plan, 'mine/copper_ore') > 1.05 * rate(plan, 'forage/leather'), rate(plan, 'mine/copper_ore') + ' against ' + rate(plan, 'forage/leather'));
  // a fight is not for now: bare hands win only by eating, and with no food at hand the task has no value
  assert.equal(slay(plan, 'feeble_rage_slime'), null);
  // with the ore of the dagger at hand, more ore is worth what any gathering is
  sim.items.set('copper_ore', 30);
  const stocked = policy.plans(sim);
  assert.ok(stocked !== plan);
  near(rate(stocked, 'mine/copper_ore'), rate(stocked, 'forage/leather'), 0.02);
  // and with food at hand a fight is still worth less than nothing: its kills cost more food than they bring before the dagger
  sim.items.set('shrimp', 400);
  const fed = slay(policy.plans(sim), 'feeble_rage_slime');
  assert.ok(fed && fed.rate < 0.3 && fed.bonus === 0, JSON.stringify(fed)); // (0.23 fed as late as is safe; 0.2 at the game's 75%)
  // with the bars at hand the dagger is made and worn at the next choice, and the step is behind the account
  sim.items.set('copper_bar', 10);
  sim.queue.fill();
  policy.choose(sim);
  assert.equal(sim.d.equipmentLoadouts[sim.loadout].mainhand, 'copper_dagger');
  assert.equal(policy.made, 1);
  assert.deepEqual(policy.left(sim), [lantern]);
  const armed = policy.plans(sim);
  assert.equal(armed.goal, null);
  near(armed.hours, orderPlan(g, data, sim, [[lantern]]).hours);
  // now the lantern's kills are what the order is on: a Rage Slime task is worth about its time, and more than another
  // slime's (whose kills the rest of the log plays too, for their XP at less food a kill)
  const rage = slay(armed, 'feeble_rage_slime'), acid = slay(armed, 'feeble_acid_slime');
  assert.ok(rage.rate > 0.9 && rage.rate > 1.03 * acid.rate && rage.rate > fed.rate + 0.5, JSON.stringify([rage.rate, acid.rate, fed.rate]));
  // with every step behind it the plan is the plan of what is left
  sim.book.owned.add(lantern); sim.account.took([lantern]); // as the log book gives an entry
  assert.deepEqual(policy.left(sim), []);
  near(policy.plans(sim).hours, orderPlan(g, data, sim, []).hours);
});

test('real game: the route policy trains what the order asks next: with a Strike level as its step, an armed account fights with the XP toggle on accuracy', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  sim.items.set('copper_dagger', 1); sim.equip(sim.loadout, 'copper_dagger');
  assert.equal(sim.train, 'str');
  const policy = routePolicy(g, data, { order: [{ skill: 'strike', level: 3 }] });
  const x = policy.plans(sim).x;
  // (the Strike XP is due in this phase; what the plan pays to Heft now as well could be paid at any time)
  assert.ok(x.get('train:strike') > 0, JSON.stringify([x.get('train:strike'), x.get('train:heft')]));
  assert.deepEqual(policy.plans(sim).due, ['xp:strike']);
  sim.queue.fill();
  policy.choose(sim);
  assert.equal(sim.train, 'acc');
});
