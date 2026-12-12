// What a queue task is worth and how long it takes (src/solver/policy/value.js), and the policy that picks by it.
// Hand-made plan and map: the bank, a pond 100 px from it, a mine 1,000 px from it; 10 px a second; a bag of 4.
import test from 'node:test';
import assert from 'node:assert/strict';
import { taskValue, byWorth } from '../src/solver/policy/value.js';
import { near, price, worth, plan, account, fishing, fighting, queued, at } from './solver/handPlan.js';


test('a task takes its walk, its cooldowns and its bank trips, and is worth what its actions and its end make', () => {
  // 10 crabs at one in two tries: 20 cooldowns of 5 s; 100 px there; the bag of 4 is full twice before the end: 2 trips of 200 px
  const v = taskValue(plan(), account(), fishing());
  assert.deepEqual([v.cooldowns, v.walk, v.work, v.trips], [20, 10, 100, 2]);
  near(v.seconds, 10 + 100 + 40);
  // 20 cooldowns of 10 XP, and one whole task (the plan counts a cooldown as a 40th of one: the half that is missing is added)
  near(v.hours, 200 * 1e-3 + 0.1);
  near(v.rate, v.hours / (150 / 3600));
  // from where the account stands: no walk from the pond itself, a long one from the mine
  assert.equal(taskValue(plan(), account({ place: 'pond' }), fishing()).walk, 0);
  assert.equal(taskValue(plan(), account(), fishing(), { from: 'mine' }).walk, 110);
});

test('a plan that counts the mean walk of a task in its columns: a task is worth the Vigor XP of its own walk and trips, not of the mean ones', () => {
  price['xp:vigor'] = 1e-2;
  // the plan counted 4 s of walking beside every cooldown, and 2 Vigor XP for them: half an XP a second walked
  const p = plan(), col = p.model.columns.find(c => c.id === 'do:fish/raw_crab');
  col.walk = { seconds: 4, makes: { 'xp:vigor': 2 } }; col.makes['xp:vigor'] = 2; col.hours += 4 / 3600;
  // this task: 10 s to the pond and 2 trips of 20 s are 50 s walked, 25 XP; its 20 cooldowns bring no walk XP of their own
  const v = taskValue(p, account(), fishing());
  near(v.seconds, 150);
  near(v.hours, 200 * 1e-3 + 0.1 + 25 * 1e-2);
  // from the pond itself only the trips are walked
  near(taskValue(p, account({ place: 'pond' }), fishing()).hours, 200 * 1e-3 + 0.1 + 20 * 1e-2);
  // a slay task: the walk to the mob (the mine is 100 s away), whatever walk its column carried
  const f = fighting(), kill = f.model.columns.find(c => c.id === 'kill:slime');
  const plainKill = taskValue(f, account(), { kind: 'slay', taskId: 'slime', quantity: 4, lucky: false }).hours;
  kill.walk = { seconds: 10, makes: { 'xp:vigor': 5 } }; kill.makes['xp:vigor'] = 5;
  near(taskValue(f, account(), { kind: 'slay', taskId: 'slime', quantity: 4, lucky: false }).hours, plainKill + 50 * 1e-2);
  delete price['xp:vigor'];
});

test('a Lucky task: two actions a cooldown that cannot fail, valued by the Lucky column with no slot to pay', () => {
  const v = taskValue(plan(), account(), fishing({ lucky: true }));
  assert.deepEqual([v.cooldowns, v.work, v.trips], [5, 25, 2]);
  near(v.hours, 5 * 80 * 1e-3 + 0.1);
});

test('a processing task is worth its whole actions for the inputs at hand and scrap XP for the rest; the bag fills by the cooldown', () => {
  // 10 crabs to cook with 4 at hand: 4 whole actions, 6 on scraps at a tenth of the XP; the cooked crab comes from whole actions only
  const cook = { kind: 'skilling', skill: 'cook', activity: 'cook/crab', node: 'mine', quantity: 10, lucky: false };
  const v = taskValue(plan(), account({ items: new Map([['raw_crab', 4]]) }), cook);
  assert.deepEqual([v.cooldowns, v.walk, v.work, v.trips], [10, 100, 40, 2]);
  near(v.seconds, 100 + 40 + 2 * 200);
  near(v.hours, (4 + 0.6) * 10 * 1e-2 + 4 * 0.05 + 0.1);
  // with every input at hand it is the column's own worth
  near(taskValue(plan(), account({ items: new Map([['raw_crab', 50]]) }), cook).hours, 10 * 10 * 1e-2 + 10 * 0.05 + 0.1);
});

test('a plan that counts inputs: a processing task is worth what it makes less the inputs it uses up, which are things at hand with a price', () => {
  const cook = { kind: 'skilling', skill: 'cook', activity: 'cook/crab', node: 'mine', quantity: 10, lucky: false };
  const p = plan(), col = p.model.columns.find(c => c.id === 'do:cook/crab');
  col.uses = { 'item:raw_crab': 1 };
  p.model.columns.push({ ...col, id: 'lucky:cook/crab', uses: { 'item:raw_crab': 2, 'slot:lucky': 0.05 } });
  const priced = { ...p, worth: ({ makes = {}, uses = {} }) => p.worth({ makes }) - (uses['item:raw_crab'] || 0) * 0.03 };
  // every input at hand: ten crabs used up
  near(taskValue(priced, account({ items: new Map([['raw_crab', 50]]) }), cook).hours, 10 * 10 * 1e-2 + 10 * 0.05 + 0.1 - 10 * 0.03);
  // four at hand: four used up, the rest of the task runs on scraps and uses nothing
  near(taskValue(priced, account({ items: new Map([['raw_crab', 4]]) }), cook).hours, (4 + 0.6) * 10 * 1e-2 + 4 * 0.05 + 0.1 - 4 * 0.03);
  // a Lucky task does not pay its slot again
  const lucky = taskValue(priced, account({ items: new Map([['raw_crab', 50]]) }), { ...cook, lucky: true });
  near(lucky.hours, lucky.cooldowns * (10 * 1e-2 + 0.05 - 2 * 0.03) + 0.1);
});

test('a plan that carries milestone bonuses: what the task makes toward them is added to its worth', () => {
  const with_ = { ...plan(), bonus: new Map([['task:skilling', 0.5], ['xp:fish', 1e-3]]) };
  const v = taskValue(with_, account(), fishing()), plainV = taskValue(plan(), account(), fishing());
  near(v.hours, plainV.hours + 0.5 + 200 * 1e-3);
  near(v.bonus, 0.5 + 200 * 1e-3);
  assert.equal(plainV.bonus, 0);
});

test('a bonus with a cap counts only up to it: what the task makes beyond what is still asked adds nothing', () => {
  const capped = { ...plan(), bonus: new Map([['task:skilling', 0.5], ['xp:fish', 1e-3]]), caps: new Map([['xp:fish', 50]]) };
  near(taskValue(capped, account(), fishing()).bonus, 0.5 + 50 * 1e-3); // 200 XP made, 50 still asked
  capped.caps.set('xp:fish', 0);
  near(taskValue(capped, account(), fishing()).bonus, 0.5);
});

test('an activity the plan can only play on scraps (a stall whose prices nobody knows) is valued by its scrap column: its divided XP, nothing bought', () => {
  const p = plan();
  p.rates.activity['barter/stall'] = { seconds: 5, yield: 1, double: 0, input: null, scrapDivisor: 2 };
  p.model.columns.push({ id: 'scrap:barter/stall', hours: 5 / 3600, makes: { 'xp:fish': 5, 'task:skilling': 0.05 }, task: { per: 0.05, makes: { 'task:skilling': 1 } } });
  const v = taskValue(p, account(), fishing({ activity: 'barter/stall', lucky: true })); // Lucky or not: 10 scrap actions
  near(v.hours, 10 * 5 * 1e-3 + 0.1);
});

test('an activity the plan does not know is an error', () => {
  assert.throws(() => taskValue(plan(), account(), fishing({ activity: 'fish/raw_whale' })), /value: the plan has no activity fish\/raw_whale/);
});


test('a slay task takes the walk to its mob, its fights and the waits for the mob to come back, and is worth its kills and its end less the HP it costs', () => {
  const v = taskValue(fighting(), account(), { kind: 'slay', taskId: 'slime', quantity: 10, lucky: false });
  // 1,000 px to the mine at 10 px a second; 10 fights of 30 s, 9 waits of 2 s
  assert.deepEqual([v.walk, v.work, v.trips, v.cooldowns], [100, 318, 0, 10]);
  near(v.hours, 10 * 5 * 0.01 + 0.2 - 40 * 0.002);
  // a Lucky task: the Lucky column, with no slot to pay
  near(taskValue(fighting(), account(), { kind: 'slay', taskId: 'slime', quantity: 10, lucky: true }).hours, 10 * 10 * 0.01 + 0.2 - 40 * 0.002);
});

test('a slay task the account would not live through has no value: a mob it does not beat, one it cannot be sent to, or more HP lost than is at hand', () => {
  assert.equal(taskValue(fighting(), account(), { kind: 'slay', taskId: 'rat', quantity: 4 }), null);
  assert.equal(taskValue(fighting(), account(), { kind: 'slay', taskId: 'wolf', quantity: 4 }), null);
  // a margin is kept over the mean HP lost (a quarter more): 10 kills of 4 HP ask for 50 HP at hand
  assert.equal(taskValue(fighting({ hp: 49 }), account(), { kind: 'slay', taskId: 'slime', quantity: 10 }), null);
  assert.ok(taskValue(fighting({ hp: 50 }), account(), { kind: 'slay', taskId: 'slime', quantity: 10 }));
  // a plan with no fights of the account's own values no slay task
  assert.equal(taskValue(plan(), account(), { kind: 'slay', taskId: 'slime', quantity: 4 }), null);
});


test('the policy by worth: the task worth most per hour of all the rows goes to the top, picked; walking is counted from where the task under way ends', () => {
  // from the bank the pond is near: the second row's second task (fishing at the pond) beats the mine's
  const rows = () => [{ options: [at('mine'), at('mine')], picked: 0 }, { options: [at('mine'), at('pond')], picked: 0 }, { options: [at('mine'), at('mine')], picked: 0 }];
  const sim = queued(rows()), policy = byWorth(() => plan());
  policy.choose(sim);
  assert.deepEqual([sim.queue.rows[0].options[sim.queue.rows[0].picked].node, sim.queue.rows[0].picked, sim.queue.rows.length], ['pond', 1, 3]);
  assert.deepEqual(sim.queue.rows.slice(1).map(r => r.options.map(o => o.node)), [['mine', 'mine'], ['mine', 'mine']]);
  // while a task at the mine is under way the next walk starts there: a task at the mine itself is nearest
  const there = queued(rows());
  there.task = at('mine');
  policy.choose(there);
  assert.equal(there.queue.rows[0].options[there.queue.rows[0].picked].node, 'mine');
  // a Lucky task beats a plain one at the same place
  const lucky = queued([{ options: [at('pond'), at('pond')], picked: 0 }, { options: [at('pond'), at('pond', { lucky: true })], picked: 0 }]);
  policy.choose(lucky);
  assert.deepEqual([lucky.queue.rows[0].options[lucky.queue.rows[0].picked].lucky, lucky.queue.rows[0].picked], [true, 1]);
});

test('the policy by worth asks for the plan of the account as it is at each choice', () => {
  const asked = [], sim = queued([{ options: [at('pond'), at('mine')], picked: 1 }]);
  byWorth(s => { asked.push(s); return plan(); }).choose(sim);
  assert.deepEqual([asked.length, asked[0] === sim, sim.queue.rows[0].picked], [1, true, 0]);
});

test('the policy by worth weighs slay tasks with the others, and counts the next walk from the mob of a slay task under way', () => {
  const slay = { kind: 'slay', taskId: 'slime', quantity: 10, lucky: false };
  // from the mine itself the slime's task (0.62 h in 318 s) beats fishing at the mine (0.18 h in 40 s)? no: fishing is 16 an hour, the slime 7
  const sim = queued([{ options: [at('mine'), slay], picked: 1 }]);
  sim.task = { kind: 'slay', taskId: 'slime', quantity: 3 };
  byWorth(() => fighting()).choose(sim);
  assert.equal(sim.queue.rows[0].picked, 0);
  // with slay XP worth ten times as much the slime's task is picked
  const rich = queued([{ options: [at('mine'), slay], picked: 0 }]);
  const p = fighting(); p.worth = ({ makes = {}, uses = {} }) => worth({ makes: { ...makes, 'xp:slay': (makes['xp:slay'] || 0) * 10 }, uses });
  byWorth(() => p).choose(rich);
  assert.equal(rich.queue.rows[0].picked, 1);
});

test('hpMissing: the HP the account is expected to be short of when its next task starts; a skilling task\'s free HP is worth nothing at full HP', async () => {
  const { hpMissing } = await import('../src/solver/policy/value.js');
  const sim = { d: { getEffectiveMaxHP: () => 40 }, vitals: { hp: 40 }, task: null };
  const plan = { rates: { rest: 1, mobs: { slime: { ways: [{ restTask: 12 }, { lean: true, restTask: 12 }] } } } };
  assert.equal(hpMissing(plan, sim), 0); // at full HP nothing can be given back
  sim.vitals.hp = 25;
  assert.equal(hpMissing(plan, sim), 15);
  // a skilling task under way gives back an HP an action until the next task starts
  sim.task = { kind: 'skilling', quantity: 10 };
  assert.equal(hpMissing(plan, sim), 5);
  sim.task = { kind: 'skilling', quantity: 60 };
  assert.equal(hpMissing(plan, sim), 0);
  // a slay task under way leaves the account at least what the plan says such a task leaves missing
  sim.vitals.hp = 40; sim.task = { kind: 'slay', taskId: 'slime', quantity: 5 };
  assert.equal(hpMissing(plan, sim), 12);
  sim.vitals.hp = 20;
  assert.equal(hpMissing(plan, sim), 20);
  assert.equal(hpMissing(plan, { d: sim.d, vitals: null, task: null }), 0); // (a simulation with no fights)
});
