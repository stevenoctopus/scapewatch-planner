// The lower bound's model of the game (src/solver/bound/model.js) on hand-made games small enough to work out on
// paper, then the real game's first floor (skips where the game's files are missing).
import test from 'node:test';
import { heldOf } from '../src/solver/policy/held.js';
import { gameSim, sinceOf } from '../src/solver/sim/game.js';
import assert from 'node:assert/strict';
import { boundModel, lowerBound } from '../src/solver/bound/model.js';
import { solveEconomy } from '../src/solver/bound/economy.js';
import { gameBoundInput, gameLowerBound } from '../src/solver/bound/game.js';
import { sampledBound } from '../src/solver/bound/sampled.js';
import { XP_LEDGER } from '../src/solver/bound/ledger.js';
import { gifts } from '../src/solver/bound/best.js';
import { registered } from '../src/solver/rules/register.js';
import { game, logData, logMissing, exportFile, exportData } from './solver/game.js';

const skip = logMissing() || false;
let real = null;
const floor = () => real || (real = gameLowerBound(game(), logData()));

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);

// a game with nothing in the player's favour: no bonus, no double, no Lucky, no gifts
const plain = { seconds: 2, success: 1, double: 0, xpBonus: 0, lucky: 0 };
const base = (over = {}) => ({
  activities: [], encounters: [], entries: [],
  best: { skilling: { mine: plain }, slay: { lucky: 0, xpBonus: 0, respawnSeconds: 2, corruption: 0 }, raidWaveSeconds: 3,
    taskSize: { gathering: { min: 10, max: 30 }, processing: { min: 10, max: 30 }, slay: { min: 10, max: 30 } } },
  gifts: { xp: {}, rerollCredits: 0 },
  xpForLevel: l => ({ 1: 0, 50: 100000 })[l],
  rules: { luckyXp: 2, optionsPerRow: 3, rerollCost: 5, creditsPerTask: { skilling: 0, slay: 0 }, slotsPerDay: 0, optionRollsPerDay: 0,
    reKillRolls: 2, reKillXp: 5, chaosTaskRolls: 1, reducer: 0, extender: 0 },
  xpLedger: { mine: { closed: true }, slay: { closed: true } },
  ...over,
});
const copper = { skill: 'mine', id: 'copper', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'copper_ore', weight: 99 }, { itemId: 'tin_ore', weight: 1 }] };
const iron = { skill: 'mine', id: 'iron', tier: 5, level: 50, xp: 40, kind: 'gathering', loot: null };
const cape = (skill, xp) => ({ id: 'capes/' + skill + '/trimmed', need: { at: [{ skill, xp }] } });

test('one skill: the XP over the best activity\'s rate', () => {
  // 1,000,000 XP at 10 XP per 2 s action: 100,000 actions, 200,000 s
  const r = lowerBound(base({ activities: [copper], entries: [cape('mine', 1e6)] }));
  near(r.hours, 200000 / 3600);
  assert.deepEqual(r.entries.covered, ['capes/mine/trimmed']);
});

test('a level gate: the XP up to an activity\'s level has to come from the activities below it', () => {
  // iron needs level 50 = 100,000 XP, which only copper can give: 10,000 actions. The other 900,000 XP at 40 an
  // action: 22,500 actions. 32,500 actions, 65,000 s (50,000 s if iron were open from the start)
  const r = lowerBound(base({ activities: [copper, iron], entries: [cape('mine', 1e6)] }));
  near(r.hours, 65000 / 3600);
});

test('gifts count toward the need and toward the gate', () => {
  // 40,000 XP from quests: 6,000 copper actions to level 50, then 900,000 XP on iron as before
  const r = lowerBound(base({ activities: [copper, iron], entries: [cape('mine', 1e6)], gifts: { xp: { mine: 40000 }, rerollCredits: 0 } }));
  near(r.hours, (6000 + 22500) * 2 / 3600);
});

test('bonuses and double gather raise the XP and the items of one action', () => {
  // +50% XP and 20% double gather: 10 x 1.5 x 1.2 = 18 XP an action
  const best = base().best; best.skilling.mine = { ...plain, xpBonus: 0.5, double: 0.2 };
  const r = lowerBound(base({ activities: [copper], entries: [cape('mine', 18000)], best }));
  near(r.hours, 1000 * 2 / 3600);
  // a 1 in 2,500 find per tin ore gathered; copper gives 1% tin, 1.2 items an action: 2,500 / 0.012 actions
  const find = { id: 'log/find', need: { ways: [{ from: { of: 'gathered', item: 'tin_ore' }, chance: 1 / 2500 }] } };
  near(lowerBound(base({ activities: [copper], entries: [find], best })).hours, 2500 / 0.012 * 2 / 3600);
});

test('first-action entries cost one action each, and a way under an open rule counts at its best reading', () => {
  const first = { id: 'log/copper', need: { ways: [{ from: { of: 'action', skill: 'mine', activity: 'copper' }, chance: 1 }] } };
  const offTier = { id: 'log/tin', need: { ways: [{ from: { of: 'action', skill: 'mine', activity: 'copper' }, chance: 0, best: 0.01, open: 'log.offTierRaw' }] } };
  near(lowerBound(base({ activities: [copper], entries: [first] })).hours, 2 / 3600);
  near(lowerBound(base({ activities: [copper], entries: [offTier] })).hours, 100 * 2 / 3600); // 1 in 100 at the best reading
});

test('one mob: kills are limited by the respawn, and the rarest drop or the Slay XP sets them', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  const drop = { id: 'feeble/slime/gem', need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 1 / 500 }] } };
  // 500 kills for the drop, 2,500 kills for 10,000 Slay XP. A task's first kill waits for no respawn, and a task
  // is at least 10 kills here, so a kill costs at least 9/10 of the 2 s respawn
  near(lowerBound(base({ encounters: [slime], entries: [drop, cape('slay', 10000)] })).hours, 2500 * 2 * 0.9 / 3600);
  // with the Reducer a kill can count twice, so a task can be 5 kills: 4/5 of a respawn per kill
  const red = base({ encounters: [slime], entries: [drop, cape('slay', 10000)] }); red.rules.reducer = 0.6;
  near(lowerBound(red).hours, 2500 * 2 * 0.8 / 3600);
  // 10% corruption: a clear gives 1 + 2 x 0.1 rolls and 4 x (1 + 5 x 0.1) Slay XP; a Chaos master's task doubles the rolls
  const b = base({ encounters: [slime], entries: [drop, cape('slay', 10000)] });
  b.best.slay.corruption = 0.1; b.rules.chaosTaskRolls = 2;
  near(lowerBound(b).hours, Math.max(500 / 2.4, 10000 / 6) * 2 * 0.9 / 3600);
});

test('a plan has the Reducer and the Extender as the account wears them (rules.worn): every kill counts by them, a Lucky one too', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  const relic = { id: 'relics/slayer', need: { ways: [{ from: { of: 'task', kinds: ['slay'] }, chance: 0.01 }] } };
  const tasks = rules => { const x = base({ encounters: [slime], entries: [relic] }); Object.assign(x.best, { mobs: { slime: { seconds: 28, taken: 0 } }, hp: 0 }); Object.assign(x.rules, rules); x.best.taskSize.slay = { min: 10, max: 10 }; return x; };
  // 100 slay tasks of 10: nothing worn, 10 kills a task, all but a task's first wait 2 s for the mob
  near(lowerBound(tasks({ worn: true })).hours, 100 * (10 * 28 + 9 * 2) / 3600);
  // a Reducer of 60% worn: a kill counts 1.6 on average, 6.25 kills a task
  near(lowerBound(tasks({ worn: true, reducer: 0.6 })).hours, 100 * (6.25 * 28 + 5.25 * 2) / 3600);
  // an Extender of 50% worn: half the kills do not count, 20 kills a task (the floor never has it on a plain kill)
  near(lowerBound(tasks({ worn: true, extender: 0.5 })).hours, 100 * (20 * 28 + 19 * 2) / 3600);
  near(lowerBound(tasks({ extender: 0.5 })).hours, 100 * (10 * 28 + 9 * 2) / 3600);
  // a Lucky kill takes its share of a Lucky task's slot by the kills such a task has with what is worn
  const col = (rules, id) => boundModel(tasks(rules)).columns.find(c => c.id === id);
  near(col({ worn: true }, 'luckykill:slime').uses['slot:lucky'], 1 / 10);
  near(col({ worn: true, reducer: 0.6 }, 'luckykill:slime').uses['slot:lucky'], 1.6 / 10);
  near(col({ worn: true, extender: 0.5 }, 'luckykill:slime').uses['slot:lucky'], 0.5 / 10);
  near(col({ worn: true, extender: 0.5 }, 'luckykill:slime').task.per, 0.5 / 10);
  // (the floor: the best Extender on a Lucky task, whose slot then lasts for more kills, and none on the tasks counted)
  near(col({ extender: 0.5 }, 'luckykill:slime').uses['slot:lucky'], 0.5 / 10);
  near(col({ extender: 0.5 }, 'luckykill:slime').task.per, 1 / 10);
});

test('Lucky tasks: two actions a cooldown, each at double XP (rule lucky.progress, measured), held to the share of offered tasks that can be Lucky', () => {
  // each offered task is Lucky 1 time in 10, a finished task brings 3 offers: 0.3 Lucky tasks per finished task.
  // A normal action finishes at most 1/10 of a task; a Lucky task lasts at most 30 actions, two a cooldown, so a
  // Lucky cooldown uses at least 2 x (1 - 0.3) / 30 of a slot and pays 2 x 20 XP.
  // n normal and l Lucky cooldowns: 0.03 n >= 0.7 l / 15, XP 10 n + 40 l = 1e6
  const best = base().best; best.skilling.mine = { ...plain, lucky: 0.1 };
  const m = boundModel(base({ activities: [copper], entries: [cape('mine', 1e6)], best })), lucky = m.columns.find(c => c.id === 'lucky:mine/copper');
  near(lucky.makes['xp:mine'], 40);
  near(lucky.uses['slot:lucky'], 2 * 0.7 / 30);
  near(lucky.hours, m.columns.find(c => c.id === 'do:mine/copper').hours); // at the usual length of a cooldown
  const r = lowerBound(base({ activities: [copper], entries: [cape('mine', 1e6)], best }));
  const n = 1e6 / (10 + 40 * 0.03 * 15 / 0.7);
  near(r.hours, (n + n * 0.03 * 15 / 0.7) * 2 / 3600);
  // rerolls: 1 credit per task and 5 a reroll make 3 x (1 + 1/5) offers per task
  const b = base({ activities: [copper], entries: [cape('mine', 1e6)], best }); b.rules.creditsPerTask.skilling = 1;
  const n2 = 1e6 / (10 + 40 * 0.036 * 15 / 0.64);
  near(lowerBound(b).hours, (n2 + n2 * 0.036 * 15 / 0.64) * 2 / 3600);
});

test('a daily Lucky Stamp gives Lucky tasks with time, even when no offer is ever Lucky', () => {
  // one slot a day = 30 Lucky actions = 15 Lucky cooldowns per 24 h: 0.625 an hour, 40 XP each. XP an hour:
  // 10 x (1800 - 0.625) + 40 x 0.625.
  // The day is the game's clock's: play that starts a minute before midnight has two stamps in its first two
  // minutes, so in any stretch of t days there are at most t + 2. Those two are at hand from the start: 30 Lucky
  // cooldowns, 30 XP more each than the action in their place
  const b = base({ activities: [copper], entries: [cape('mine', 1e6)] }); b.rules.slotsPerDay = 1;
  near(lowerBound(b).hours, (1e6 - 900) / (10 * (1800 - 0.625) + 40 * 0.625));
});

test('a plan says itself what Lucky slots of the daily tools are at hand (rules.slotsAtHand: the tools ready today), in place of the floor\'s two days of them', () => {
  const b = at => { const x = base({ activities: [copper], entries: [cape('mine', 1e6)] }); x.rules.slotsPerDay = 1; x.rules.slotsAtHand = at; return x; };
  // one stamp ready: 15 Lucky cooldowns at hand, 30 XP more each; none ready: what comes by the day alone
  near(lowerBound(b(1)).hours, (1e6 - 450) / (10 * (1800 - 0.625) + 40 * 0.625));
  near(lowerBound(b(0)).hours, 1e6 / (10 * (1800 - 0.625) + 40 * 0.625));
});

test('an account under way: Lucky tasks waiting in its queue are slots at hand, and the runs it has done count toward a Tablet but toward no drop', () => {
  // two Lucky tasks at hand, of at most 30 actions each: 30 cooldowns of two actions, at 40 XP in place of 10
  near(lowerBound(base({ activities: [copper], entries: [cape('mine', 1e6)], gifts: { xp: {}, rerollCredits: 0, luckySlots: 2 } })).hours, (1e6 - 900) / 10 * 2 / 3600);
  // 60 of the Tablet's 100 runs are done: 40 to go, at 18 s; the 1 in 400 rare has no memory of them
  const way = more => [{ from: { of: 'run', raid: 'feeble' }, chance: 1, ...more }];
  const tablet = { id: 'raid_feeble/tablet', need: { ways: way({ count: 100 }) } }, rare = { id: 'raid_feeble/salve', need: { ways: way({ chance: 1 / 400 }) } };
  const b = over => base({ raids: [{ id: 'feeble', waves: 7 }], counted: { 'raid_feeble/tablet': 60 }, ...over });
  near(lowerBound(b({ entries: [tablet] })).hours, 40 * 18 / 3600);
  near(lowerBound(b({ entries: [tablet, rare] })).hours, 400 * 18 / 3600);
  near(lowerBound(b({ entries: [tablet], counted: { 'raid_feeble/tablet': 250 } })).hours, 0);
});

test('an activity can have rates of its own: its time, the share of its actions that succeed and what the failed ones pay', () => {
  // copper at 4 s, 3 in 4 succeed for 10 XP and a failed one pays 1: 7.75 XP an action; iron keeps the skill's rates
  const best = base().best; best.activity = { 'mine/copper': { ...plain, seconds: 4, yield: 0.75, failXp: 0.25 } };
  near(lowerBound(base({ activities: [copper], entries: [cape('mine', 1e6)], best })).hours, 1e6 / 7.75 * 4 / 3600);
  // the first-action entry of the ore: 99 of 100 successes gather it, so 1 / (0.75 x 0.99) actions on average
  const ore = { id: 'first/copper_ore', need: { ways: [{ from: { of: 'gathered', item: 'copper_ore' }, chance: 1 }] } };
  near(lowerBound(base({ activities: [copper], entries: [ore], best })).hours, 1 / (0.75 * 0.99) * 4 / 3600);
  // a thing rolled by the action itself (a rare of the skill, 1 in 100) is rolled by the actions that succeed
  // (rules plunder.gauntlets, almanac.roll: "each successful action"): 100 / 0.75 actions on average
  const rare = { id: 'rare/pick', need: { ways: [{ from: { of: 'action', skill: 'mine', activity: 'copper' }, chance: 0.01 }] } };
  near(lowerBound(base({ activities: [copper], entries: [rare], best })).hours, 100 / 0.75 * 4 / 3600);
  near(lowerBound(base({ activities: [copper], entries: [{ ...rare, need: { ways: [{ from: { of: 'action', skill: 'mine', tier: 0 }, chance: 0.01 }] } }], best })).hours, 100 / 0.75 * 4 / 3600);
  // 100,000 XP of copper to reach iron (12,903.2 actions of 4 s), then iron at the skill's 2 s and 40 XP
  near(lowerBound(base({ activities: [copper, iron], entries: [cape('mine', 1e6)], best })).hours, (1e5 / 7.75 * 4 + 9e5 / 40 * 2) / 3600);
  // a Lucky action never fails: a normal action pays 5 XP and ends 0.5 / 10 of a task (0.015 of a slot); a Lucky
  // cooldown pays 2 x 20 and takes 2 x 0.7 / 30 of a slot
  const lucky = base().best; lucky.skilling.mine = { ...plain, lucky: 0.1 }; lucky.activity = { 'mine/copper': { ...plain, lucky: 0.1, yield: 0.5, failXp: 0 } };
  const n = 1e6 / (5 + 40 * 0.03 * 0.5 * 15 / 0.7);
  near(lowerBound(base({ activities: [copper], entries: [cape('mine', 1e6)], best: lucky })).hours, (n + n * 0.03 * 0.5 * 15 / 0.7) * 2 / 3600);
});

test('a column says what of it comes by the finished task, so that one whole task can be told from its actions', () => {
  // tasks of 10 to 30: an action is counted as a tenth of a task; a 20% Lucky chance on 3 options: 0.6 slots a task
  const best = base().best; best.skilling.mine = { ...plain, lucky: 0.2 };
  const m = boundModel(base({ activities: [copper], encounters: [{ taskId: 'rat', level: 1, slayXp: 5, hp: 10 }], entries: [cape('mine', 1e6)], best,
    rules: { ...base().rules, panel: { skill: 'mine', cost: 10, xp: 100, creditsPerTask: 1, creditsPerSlayTask: 2 } } }));
  const col = id => m.columns.find(c => c.id === id);
  near(col('do:mine/copper').task.per, 0.1);
  assert.deepEqual(col('do:mine/copper').task.makes, { 'task:skilling': 1, 'task:skilling/t0': 1, 'slot:lucky': 0.2 * 3, 'credit:panel': 1 });
  // a Lucky cooldown is two actions; a Lucky task brings no offer of its own in the model
  near(col('lucky:mine/copper').task.per, 0.2);
  assert.deepEqual(col('lucky:mine/copper').task.makes, { 'task:skilling': 1, 'task:skilling/t0': 1, 'slot:lucky': 0, 'credit:panel': 1 });
  near(col('kill:rat').task.per, 0.1);
  assert.deepEqual(col('kill:rat').task.makes, { 'task:slay': 1, 'slot:lucky': 0.2 * 3, 'credit:panel': 2 });
  // the part by the task is in the column's own makes already
  near(col('do:mine/copper').makes['task:skilling'], 0.1);
});

test('an account\'s own fights (a plan, not the floor): a kill takes its own time and costs HP, which is what is at hand and what cooked food gives, and the food\'s raw is gathered first', () => {
  const shrimp = { skill: 'fish', id: 'raw_shrimp', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'raw_shrimp', weight: 1 }] };
  const cooked = { skill: 'cook', id: 'shrimp', tier: 0, level: 1, xp: 10, kind: 'processing', input: 'raw_shrimp', loot: null };
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  const own = over => { const x = base({ activities: [shrimp, cooked], encounters: [slime], entries: [cape('slay', 400)],
    xpLedger: { fish: { closed: true }, cook: { closed: true }, slay: { closed: true } } }); x.best.skilling.fish = plain; x.best.skilling.cook = plain; Object.assign(x.best, over); return x; };
  // 100 kills. A kill is 28 s of fight and 1.8 s of respawn (tasks of 10), and costs 10 HP: 1,000 HP, of which 20 are
  // at hand; a cooked shrimp heals 5: 196 of them, each one action of 2 s to cook and one of 2 s to fish
  const r = lowerBound(own({ mobs: { slime: { seconds: 28, taken: 10 } }, hp: 20, food: { 'cook/shrimp': { heal: 5 } } }));
  near(r.hours, (100 * 29.8 + 196 * 4) / 3600);
  near(r.x.get('do:cook/shrimp'), 196);
  near(r.x.get('do:fish/raw_shrimp'), 196);
  // a fight played on a named food (own.food: { food id: bites a kill }) takes that food, bite by bite, whatever a
  // bite gave back: 2.5 shrimps a kill are 250 shrimps for the 100 kills, and the HP at hand is no part of it
  const named = lowerBound(own({ mobs: { slime: { seconds: 28, taken: 10, food: { shrimp: 2.5 } } }, hp: 20, food: { 'cook/shrimp': { heal: 5 } } }));
  near(named.hours, (100 * 29.8 + 250 * 4) / 3600);
  near(named.x.get('do:cook/shrimp'), 250);
  // a food no activity of the plan makes cannot be eaten: the kills are out of reach
  assert.throws(() => lowerBound(own({ mobs: { slime: { seconds: 28, taken: 10, food: { whale: 1 } } }, hp: 20, food: { 'cook/shrimp': { heal: 5 } } })), /infeasible|no way|cannot/i);
  // a dungeon's clear and a try at one take the food they ate the same way (own.food)
  const dungeon = { id: 'feeble', waves: 1 }, clear = { id: 'raid_feeble/first', need: { ways: [{ from: { of: 'run', raid: 'feeble' }, chance: 1 }] } };
  const run = lowerBound({ ...own({ mobs: {}, hp: 0, food: { 'cook/shrimp': { heal: 5 } }, raids: { feeble: { seconds: 600, hp: 40, food: { shrimp: 12 }, times: [600] } } }), raids: [dungeon], entries: [clear] });
  near(run.hours, (600 + 12 * 4) / 3600);
  // a fight that can be fed several ways (own.ways, own.seconds the quickest way's): the kill takes a meal, and a
  // meal is had by any of the ways, at its food and the seconds it is slower; the plan takes the cheaper. Here
  // 2.5 shrimps at 4 s each (10 s a kill) lose to 1 shrimp and 3 s more (7 s)
  const two = lowerBound(own({ mobs: { slime: { seconds: 28, taken: 10, food: { shrimp: 2.5 }, ways: [{ seconds: 28, food: { shrimp: 2.5 } }, { seconds: 31, food: { shrimp: 1 } }] } }, hp: 20, food: { 'cook/shrimp': { heal: 5 } } }));
  near(two.hours, (100 * 29.8 + 100 * 3 + 100 * 4) / 3600);
  near(two.x.get('feed:slime:1'), 100);
  assert.ok(!(two.x.get('feed:slime:0') > 1e-9));
  near(two.model.columns.find(c => c.id === 'kill:slime').uses['meal:slime'], 1);
  // with the shrimp dearer to make than the wait, the quick way wins... and both can be had at once
  const quick = lowerBound(own({ mobs: { slime: { seconds: 28, taken: 10, food: { shrimp: 2.5 }, ways: [{ seconds: 28, food: { shrimp: 2.5 } }, { seconds: 40, food: { shrimp: 1 } }] } }, hp: 20, food: { 'cook/shrimp': { heal: 5 } } }));
  near(quick.hours, (100 * 29.8 + 250 * 4) / 3600);
  near(quick.x.get('feed:slime:0'), 100);
  // a way that is the quickest and eats nothing is the only one worth having: no meal is asked at all
  const free = lowerBound(own({ mobs: { slime: { seconds: 28, taken: 10, food: {}, ways: [{ seconds: 28, food: {} }, { seconds: 28, food: { shrimp: 1 } }] } }, hp: 20, food: { 'cook/shrimp': { heal: 5 } } }));
  near(free.hours, 100 * 29.8 / 3600);
  assert.ok(!free.model.columns.some(c => c.id.startsWith('feed:')) && free.model.resources['meal:slime'] === undefined);
  // a dungeon cleared several ways (raids' ways, the one picked first): a run column each, and the cheaper is run
  const ways = [{ seconds: 600, food: { shrimp: 12 }, delve: 0 }, { seconds: 620, food: { shrimp: 2 }, delve: 0 }];
  const runs = lowerBound({ ...own({ mobs: {}, hp: 0, food: { 'cook/shrimp': { heal: 5 } }, raids: { feeble: { seconds: 600, hp: 40, food: { shrimp: 12 }, times: [600], ways } } }), raids: [dungeon], entries: [clear] });
  near(runs.hours, (620 + 2 * 4) / 3600);
  near(runs.x.get('run:feeble~1'), 1);
  assert.deepEqual(runs.model.columns.filter(c => c.id.startsWith('run:feeble')).map(c => [c.id, Math.round(c.hours * 3600), c.uses['food:shrimp']]), [['run:feeble', 600, 12], ['run:feeble~1', 620, 2]]);
  // with no food known the HP at hand is all there is: 2 kills, and the cape is out of reach
  assert.throws(() => lowerBound(own({ mobs: { slime: { seconds: 28, taken: 10 } }, hp: 20 })), /infeasible|no way|cannot/i);
  // a mob with no odds of its own keeps the floor's figures (the wait for the respawn alone here), and no HP is asked
  near(lowerBound(own({ mobs: {}, hp: 0, food: { 'cook/shrimp': { heal: 5 } } })).hours, 100 * 1.8 / 3600);
});

test('the potions an account drinks in its fights (a plan that counts what things take, `best.inputs`): a kill, a clear and a try use up their share of a potion, which is a thing to have or to make', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  const input = (inputs, stock) => { const x = base({ encounters: [slime], raids: [{ id: 'feeble', waves: 7 }], entries: [cape('slay', 400)], xpLedger: { slay: { closed: true } } });
    Object.assign(x.best, { inputs, hp: 1000, mobs: { slime: { seconds: 28, taken: 0, potions: { war: 0.06, shell: 0.02 } } }, raids: { feeble: { seconds: 600, hp: 0, potions: { war: 1.5 } } }, raidTries: { dire: { seconds: 100, hp: 0, delve: 5, potions: { war: 0.4 } } } });
    x.stock = stock; return x; };
  const cols = boundModel(input(true, { war: 10, shell: 1 })).columns, uses = id => cols.find(c => c.id === id).uses;
  assert.deepEqual([uses('kill:slime')['item:war'], uses('kill:slime')['item:shell'], uses('run:feeble')['item:war'], uses('try:dire')['item:war']], [0.06, 0.02, 1.5, 0.4]);
  // 100 kills take 6 of the potion and 2 of the other: with 10 and 1 at hand and no way to make one, the cape cannot be had; with enough it can
  assert.throws(() => lowerBound(input(true, { war: 10, shell: 1 })), /infeasible|no way|cannot/i);
  near(lowerBound(input(true, { war: 10, shell: 2 })).hours, 100 * 29.8 / 3600);
  // a plan that does not count what things take prices no potion
  assert.equal(Object.keys(boundModel(input(false, {})).columns.find(c => c.id === 'kill:slime').uses || {}).some(k => k.startsWith('item:')), false);
});

test('an account\'s own dungeon runs (a plan, not the floor): a clear takes its own time and HP; a dungeon with no odds of its own keeps the floor\'s figures', () => {
  const cooked = { skill: 'cook', id: 'shrimp', tier: 0, level: 1, xp: 10, kind: 'processing', input: null, loot: null };
  const way = more => [{ from: { of: 'run', raid: 'feeble' }, chance: 1, ...more }];
  const tablet = { id: 'raid_feeble/tablet', need: { ways: way({ count: 10 }) } };
  const own = over => { const x = base({ activities: [cooked], raids: [{ id: 'feeble', waves: 7 }], entries: [tablet], xpLedger: { cook: { closed: true } } }); x.best.skilling.cook = plain; Object.assign(x.best, over); return x; };
  // 10 clears of 600 s that cost 80 HP each: 800 HP, 50 at hand, a cooked shrimp heals 5: 150 of them at 2 s
  const r = lowerBound(own({ raids: { feeble: { seconds: 600, hp: 80 } }, hp: 50, food: { 'cook/shrimp': { heal: 5 } } }));
  near(r.hours, (10 * 600 + 150 * 2) / 3600);
  near(r.x.get('run:feeble'), 10);
  near(r.x.get('do:cook/shrimp'), 150);
  // no odds of its own: the six waits between seven waves, and no HP
  near(lowerBound(own({ raids: {}, hp: 0, food: { 'cook/shrimp': { heal: 5 } } })).hours, 10 * 18 / 3600);
  // Delve XP: a clear at the account's own figures pays what its runs pay; one at the floor's figures the most a
  // clear can pay (best.raidXp), where a plan gives that
  const xpOf = over => boundModel(own({ hp: 50, food: { 'cook/shrimp': { heal: 5 } }, raidXp: { feeble: 900 }, ...over })).columns.find(c => c.id === 'run:feeble').makes['xp:delve'];
  assert.deepEqual([xpOf({ raids: { feeble: { seconds: 600, hp: 80, delve: 50 } } }), xpOf({ raids: {} })], [50, 900]);
  assert.equal(boundModel(own({ raids: {}, hp: 0, food: { 'cook/shrimp': { heal: 5 } } })).columns.find(c => c.id === 'run:feeble').makes['xp:delve'], undefined);
});

test('a plan pays a kill\'s damage only to the attack skills of the style that dealt it: a fight\'s way has its family, and a training column of a family takes the damage of that family\'s ways alone', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4, hp: 10 };
  const trains = [{ id: 'strike', family: 'melee', xp: { strike: 1 } }, { id: 'sight', family: 'range', xp: { sight: 1 } }];
  const ledger = { mine: { closed: true }, slay: { closed: true }, strike: { closed: true }, sight: { closed: true }, focus: { closed: true } };
  const own = (mobs, entries, more = []) => { const x = base({ encounters: [slime], entries, xpLedger: ledger }); Object.assign(x.best, { mobs, hp: 0, offTask: false, earned: true, damage: { perSecond: 100, fight: false, trains: [...trains, ...more] } }); return x; };
  // fought with a dagger alone: 100 Strike XP is the damage of 10 kills (10 HP each), 28 s and 1.8 s of respawn each
  const melee = { slime: { seconds: 28, taken: 0, family: 'melee' } };
  const r = lowerBound(own(melee, [cape('strike', 100)]));
  near(r.x.get('kill:slime'), 10);
  near(r.hours, 10 * 29.8 / 3600);
  // and no Sight XP comes of those kills
  assert.throws(() => lowerBound(own(melee, [cape('sight', 100)])), /infeasible|no way|cannot/i);
  // with a bow as well (a way of the ranged family, 12 s slower a kill): 100 Strike XP and 50 Sight XP are 10 kills
  // one way and 5 the other, though the quicker way eats nothing
  const both = { slime: { seconds: 28, taken: 0, food: {}, family: 'melee', ways: [{ seconds: 28, food: {}, family: 'melee' }, { seconds: 40, food: {}, family: 'range' }] } };
  const two = lowerBound(own(both, [cape('strike', 100), cape('sight', 50)]));
  near(two.x.get('kill:slime'), 15);
  near(two.x.get('feed:slime:0'), 10);
  near(two.x.get('feed:slime:1'), 5);
  near(two.hours, (15 * 29.8 + 5 * 12) / 3600);
  // a way's meal is the meal of a kill and no more (the meal's balance is exact): beside a quick
  // mob fought with the dagger alone, 50 Sight XP is 5 kills of the slow mob with the bow, not the damage of 5
  // quick dagger kills and five ranged meals that no kill ate (neither way eats anything, so a meal costs nothing)
  const rat = { taskId: 'rat', level: 1, slayXp: 4, hp: 10 };
  const pair = { slime: melee.slime, rat: { seconds: 100, taken: 0, food: {}, family: 'melee', ways: [{ seconds: 100, food: {}, family: 'melee' }, { seconds: 100, food: {}, family: 'range' }] } };
  const tied = lowerBound({ ...own(pair, [cape('sight', 50)]), encounters: [slime, rat] });
  near(tied.x.get('kill:rat'), 5);
  near(tied.x.get('feed:rat:1'), 5);
  near(tied.hours, 5 * 101.8 / 3600);
  // many mobs fought both ways at once are still a programme the solver can stand on
  const many = Array.from({ length: 80 }, (_, i) => ({ taskId: 'mob' + i, level: 1, slayXp: 4, hp: 10 }));
  const each = Object.fromEntries(many.map(m => [m.taskId, pair.rat]));
  const crowd = lowerBound({ ...own(each, [cape('sight', 50), cape('strike', 100)]), encounters: many });
  near(crowd.hours, 15 * 101.8 / 3600);
  // ways of one family that each eat: the kill's damage is that family's by the kill itself, its meals pay none
  const eats = boundModel(own({ slime: { seconds: 28, taken: 10, food: { shrimp: 2 }, family: 'melee', ways: [{ seconds: 28, food: { shrimp: 2 }, family: 'melee' }, { seconds: 40, food: { shrimp: 1 }, family: 'melee' }] } }, [cape('strike', 100)])).columns;
  assert.deepEqual(eats.filter(c => c.id.startsWith('feed:')).map(c => Object.keys(c.makes).filter(k => k.startsWith('style:'))), [[], []]);
  assert.equal(eats.find(c => c.id === 'kill:slime').makes['style:melee'], 10);
  // ways of one family: the quickest that uses nothing is still the only one worth having
  const same = { slime: { seconds: 28, taken: 0, food: {}, family: 'melee', ways: [{ seconds: 28, food: {}, family: 'melee' }, { seconds: 40, food: {}, family: 'melee' }] } };
  assert.ok(!lowerBound(own(same, [cape('strike', 100)])).model.columns.some(c => c.id.startsWith('feed:')));
  // a training column with no family (a style the account has no loadout of: still as if it fought as well in it)
  // takes any damage
  const far = lowerBound(own(melee, [cape('focus', 100)], [{ id: 'focus', xp: { focus: 1 } }]));
  near(far.x.get('kill:slime'), 10);
});

test('a plan counts only what the account earns itself (best.earned): a mob it does not beat and a dungeon it does not clear pay their rolls and runs, but no XP, no damage and no task', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4, hp: 10 }, dragon = { taskId: 'dragon', level: 1, slayXp: 400, hp: 5000, spiritXp: 7 };
  const scale = { id: 'mobs/dragon/scale', need: { ways: [{ from: { of: 'lootRoll', encounter: 'dragon' }, chance: 1, count: 3 }] } };
  const own = (over, entries = [cape('slay', 400)]) => { const x = base({ encounters: [slime, dragon], entries }); Object.assign(x.best, { mobs: { slime: { seconds: 28, taken: 0 } }, hp: 0, offTask: false }, over); return x; };
  // as the floor reads it, one kill of the dragon pays the 400 XP (its first kill of a task waits for no respawn: 1.8 s)
  near(lowerBound(own({})).hours, 1.8 / 3600);
  // earned: the XP comes from the slime the account beats: 100 kills of 28 s and 1.8 s of respawn
  const r = lowerBound(own({ earned: true }));
  near(r.hours, 100 * 29.8 / 3600);
  near(r.x.get('kill:slime'), 100);
  // the dragon's kills are still there for what only they give (3 loot rolls at the floor's time), and pay nothing else
  const far = boundModel(own({ earned: true, damage: { perSecond: 100, fight: false, trains: [{ id: 'stab', xp: { strike: 4 } }] } })).columns;
  const bare = far.find(c => c.id === 'kill:dragon');
  assert.deepEqual(Object.keys(bare.makes).filter(k => /^xp:|^damage$|^luck|^task:/.test(k)), []);
  assert.equal(bare.makes['lootRoll:dragon'], 1);
  // nor are they tasks of the queue: a task the account cannot finish turns no row, earns no credit and no Lucky
  // slot and counts for nothing (and a Lucky one would pay nothing more: there is none)
  assert.deepEqual([bare.task, far.some(c => c.id === 'luckykill:dragon')], [undefined, false]);
  const relic = { id: 'relics/slayer', need: { ways: [{ from: { of: 'task', kinds: ['slay'] }, chance: 1, count: 5 }] } };
  near(lowerBound(own({ earned: true }, [relic])).hours, 5 * (10 * 28 + 9 * 2) / 3600);
  assert.equal(far.find(c => c.id === 'kill:slime').makes.damage, 10);
  near(lowerBound(own({ earned: true }, [scale])).hours, 3 * 1.8 / 3600);
  // a dungeon it does not clear: its runs count, its Delve XP does not, whatever the most a clear can pay
  const run = over => { const x = base({ raids: [{ id: 'feeble', waves: 7 }] }); Object.assign(x.best, { raidXp: { feeble: 900 }, hp: 0, raids: {} }, over); return boundModel(x).columns.find(c => c.id === 'run:feeble').makes; };
  assert.deepEqual([run({})['xp:delve'], run({ earned: true })['xp:delve'], run({ earned: true })['run:feeble']], [900, undefined, 1]);
  assert.equal(run({ earned: true, raids: { feeble: { seconds: 600, hp: 0, delve: 50 } } })['xp:delve'], 50);
});

test('a dungeon the account enters and does not clear (`best.raidTries`): a try is a run to the wipe, which pays the Delve XP of its damage at its own time and HP and is no run of the dungeon', () => {
  const x = base({ raids: [{ id: 'feeble', waves: 7 }] });
  Object.assign(x.best, { raidXp: { feeble: 900 }, hp: 30, raids: {}, earned: { kills: false, delve: true }, raidTries: { feeble: { seconds: 180, hp: 40, delve: 120 } } });
  const model = boundModel(x), col = model.columns.find(c => c.id === 'try:feeble'), hp = Object.keys(col.uses)[0];
  near(col.hours, 180 / 3600);
  assert.deepEqual([col.makes['xp:delve'], col.makes['run:feeble'], col.uses[hp], Object.keys(col.uses).length], [120, undefined, 40, 1]);
  assert.equal(model.columns.find(c => c.id === 'run:feeble').makes['xp:delve'], undefined);
  // a try that eats nothing uses nothing; `both`: it is no source that holds the plan (the caller says what is earned)
  x.best.raidTries.feeble = { seconds: 180, hp: 0, delve: 120 };
  assert.equal(boundModel(x).columns.find(c => c.id === 'try:feeble').uses, undefined);
  // tried more ways than one (`ways`, the first its own figures: on its food, and with no food at all): a column
  // each, `try:<id>` and `try:<id>~bare`, and the plan chooses
  x.best.raidTries.feeble = { seconds: 180, hp: 40, delve: 120, ways: [{ seconds: 180, hp: 40, delve: 120 }, { seconds: 60, hp: 0, delve: 30, bare: true }] };
  const two = boundModel(x), bare = two.columns.find(c => c.id === 'try:feeble~bare');
  near(bare.hours, 60 / 3600);
  assert.deepEqual([bare.makes['xp:delve'], bare.makes['run:feeble'], bare.uses, two.columns.find(c => c.id === 'try:feeble').uses[hp]], [30, undefined, undefined, 40]);
  // and none without the option
  delete x.best.raidTries;
  assert.equal(boundModel(x).columns.some(c => c.id.startsWith('try:')), false);
});

test('a mob or a dungeon at the account\'s own figures can keep the floor\'s way beside its own (`both`): its rolls and runs are had the cheaper way, its XP is its own', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4, hp: 10 };
  const drop = { id: 'mobs/slime/goo', need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 1, count: 50 }] } };
  const own = (mob, entries) => { const x = base({ encounters: [slime], entries }); Object.assign(x.best, { mobs: { slime: mob }, hp: 0, earned: true }); return x; };
  // 50 rolls and 80 XP: at its own figures alone 50 kills of 29.8 s; with both, 20 kills of its own for the XP and 30 at the floor's time
  near(lowerBound(own({ seconds: 28, taken: 0 }, [drop, cape('slay', 80)])).hours, 50 * 29.8 / 3600);
  const r = lowerBound(own({ seconds: 28, taken: 0, both: true }, [drop, cape('slay', 80)]));
  near(r.hours, (20 * 29.8 + 30 * 1.8) / 3600);
  near(r.x.get('kill:slime'), 20);
  near(r.x.get('kill:slime@far'), 30);
  // a dungeon: 10 runs for the tablet and 100 Delve XP at 50 a clear of its own: 2 of its own, 8 at the floor's time
  const tablet = { id: 'raid_feeble/tablet', need: { ways: [{ from: { of: 'run', raid: 'feeble' }, chance: 1, count: 10 }] } };
  const dungeon = both => { const x = base({ raids: [{ id: 'feeble', waves: 7 }], entries: [tablet, cape('delve', 100)], xpLedger: { delve: { closed: true } } });
    Object.assign(x.best, { raids: { feeble: { seconds: 600, hp: 0, delve: 50, both } }, hp: 0, earned: true, raidXp: { feeble: 900 } }); return lowerBound(x); };
  near(dungeon(false).hours, 10 * 600 / 3600);
  near(dungeon(true).hours, (2 * 600 + 8 * 18) / 3600);
});

test('a plan can count gold (input.gold; the floor does not): what a gold roll pays, Alms XP for gold given away, and a stall that takes gold or runs on scrap coins', () => {
  const rob = { skill: 'plunder', id: 'rob', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'gold', weight: 1 }] };
  const stall = { skill: 'barter', id: 'stall', tier: 0, level: 1, xp: 10, kind: 'processing', loot: null };
  const plan = (entries, gold, over = {}) => { const x = base({ activities: [rob, stall], entries, xpLedger: { plunder: { closed: true }, barter: { closed: true }, alms: { closed: !!gold } }, ...(gold ? { gold } : {}), ...over });
    x.best.skilling.plunder = plain; x.best.skilling.barter = { ...plain, scrapDivisor: 2 }; return x; };
  // an item rolled at the robbery pays 5 gold on average; a gold given to Alms is 1.5 XP: 3,000 XP are 2,000 gold, 400 actions of 2 s
  const gold = { makes: { 'plunder/rob': 5 }, xp: 1.5 };
  const r = lowerBound(plan([cape('alms', 3000)], gold));
  near(r.hours, 400 * 2 / 3600);
  near(r.x.get('donate'), 2000);
  assert.equal(r.model.resources.gold.closed, true);
  // gold held is at hand
  near(lowerBound(plan([cape('alms', 3000)], { ...gold, held: 500 })).hours, 300 * 2 / 3600);
  // a quest the plan still does hands its gold over (the quest data's reward): 500 gold are 100 robberies less
  near(lowerBound(plan([cape('alms', 3000)], gold, { quests: [{ id: 'errand', gold: 500 }, { id: 'walk' }] })).hours, 300 * 2 / 3600);
  assert.equal(boundModel(plan([cape('alms', 3000)], undefined, { quests: [{ id: 'errand', gold: 500 }] })).resources.gold, undefined);
  // a mob's loot roll pays its gold too (input.gold.kills: the mean of a roll): a kill of 2 s with one roll of 10 gold
  // beats the robbery's 5 gold in 2 s, so 3,000 XP are 200 kills (the first of a task's 10 without the wait: 2 s x 0.9)
  const mobs = plan([cape('alms', 3000)], { ...gold, kills: { slime: 10 } }, { encounters: [{ taskId: 'slime', level: 1, slayXp: 4 }] });
  near(boundModel(mobs).columns.find(c => c.id === 'kill:slime').makes.gold, 10);
  near(lowerBound(mobs).hours, 200 * 2 * 0.9 / 3600);
  // what comes by the clock (the thank-you reward), with every hour played whatever is played: 1,800 gold and 900
  // Alms XP an hour are 1 gold and 0.5 XP an action of 2 s, so an action is worth 6 x 1.5 + 0.5 XP
  near(lowerBound(plan([cape('alms', 3000)], { ...gold, perHour: { gold: 1800, xp: 900 } })).hours, 3000 / 9.5 * 2 / 3600);
  // without it (the floor) nothing is said of gold: no column gives it away, no resource counts it
  const floor = boundModel(plan([cape('alms', 3000)]));
  assert.ok(!floor.columns.some(c => c.id === 'donate') && floor.resources.gold === undefined);
  // a stall: an action paid for takes its gold (here 4, 8 a Lucky cooldown) and brings what the stall sells; one
  // on scrap coins takes none, pays its XP divided and brings nothing. 1,000 Barter XP: 100 paid actions and the
  // 400 gold of 80 robberies (360 s) against 200 actions on scrap coins (400 s)
  const costs = price => ({ 'barter/stall': { action: price, lucky: 2 * price, items: { ore: 0.5, bar: 0.5 } } });
  const cheap = lowerBound(plan([cape('barter', 1000)], { ...gold, costs: costs(4) }));
  near(cheap.hours, 360 / 3600);
  const paid = cheap.model.columns.find(c => c.id === 'do:barter/stall'), scrap = cheap.model.columns.find(c => c.id === 'scrap:barter/stall'), lucky = cheap.model.columns.find(c => c.id === 'lucky:barter/stall');
  assert.deepEqual([paid.uses.gold, paid.makes['xp:barter'], scrap.uses, scrap.makes['xp:barter'], lucky.uses.gold], [4, 10, undefined, 5, 8]);
  // dearer gold than the time on scrap coins: 40 a paid action
  const dear = lowerBound(plan([cape('barter', 1000)], { ...gold, costs: costs(40) }));
  near(dear.hours, 400 / 3600);
  near(dear.x.get('scrap:barter/stall'), 200);
  // a stall of which nobody knows what it sells or at what price can only be planned on scrap coins
  const blind = boundModel(plan([cape('barter', 1000)], { ...gold, costs: { 'barter/stall': { unknown: true } } })).columns.filter(c => /barter\/stall/.test(c.id));
  assert.deepEqual(blind.map(c => [c.id, c.uses, c.makes['xp:barter']]), [['scrap:barter/stall', undefined, 5]]);
  // with inputs counted, what a paid action buys is a thing at hand (and no gathering done)
  const p = plan([cape('barter', 1000)], { ...gold, costs: costs(4) }); p.best.inputs = true;
  const bought = boundModel(p).columns.find(c => c.id === 'do:barter/stall').makes;
  assert.deepEqual([bought['item:ore'], bought['item:bar'], bought['gathered:ore']], [0.5, 0.5, undefined]);
});

test('a plan can count what processing takes and makes, and an item made by a recipe (the floor asks for neither)', () => {
  const ore = { skill: 'mine', id: 'copper_ore', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'copper_ore', weight: 1 }] };
  const bar = { skill: 'smith', id: 'copper_bar', tier: 0, level: 1, xp: 8, kind: 'processing', input: 'copper_ore', loot: null };
  const dagger = { id: 'copper_dagger', skill: 'smith', xp: 20, uses: [{ itemId: 'copper_bar', qty: 10 }] };
  const plan = over => { const x = base({ activities: [ore, bar], xpLedger: { mine: { closed: true }, smith: { closed: true } }, ...over }); x.best.skilling.smith = { ...plain, scrapDivisor: 2 }; return x; };
  // the floor: a bar is an action of its own, with no ore asked
  assert.equal(boundModel(plan()).columns.find(c => c.id === 'do:smith/copper_bar').uses.gathered, undefined);
  assert.deepEqual(Object.keys(boundModel(plan()).columns.find(c => c.id === 'do:smith/copper_bar').uses || {}), []);
  // a plan (best.inputs): a bar takes an ore and is a thing made; a recipe (crafts) takes its materials, no time, and pays its XP
  const p = plan({ crafts: [dagger] }); p.best.inputs = true;
  const model = boundModel(p), smelt = model.columns.find(c => c.id === 'do:smith/copper_bar'), craft = model.columns.find(c => c.id === 'craft:copper_dagger');
  assert.deepEqual([smelt.uses['item:copper_ore'], smelt.makes['item:copper_bar']], [1, 1]);
  assert.equal(model.columns.find(c => c.id === 'do:mine/copper_ore').makes['item:copper_ore'], 1);
  assert.deepEqual([craft.hours, craft.uses, craft.makes['crafted:copper_dagger'], craft.makes['xp:smith']], [0, { 'item:copper_bar': 10 }, 1, 20]);
  // one dagger: 10 bars and 10 ore, 20 actions of 2 s
  const r = solveEconomy({ ...model, needs: [...model.needs, { id: 'dagger', terms: [['crafted:copper_dagger', 1]], atLeast: 1 }] });
  near(r.hours, 20 * 2 / 3600);
  near(r.x.get('craft:copper_dagger'), 1);
  // a Lucky cooldown makes two bars of two ore
  const lucky = model.columns.find(c => c.id === 'lucky:smith/copper_bar');
  assert.deepEqual([lucky.uses['item:copper_ore'], lucky.makes['item:copper_bar']], [2, 2]);
  // what is held (stock) is at hand without play: 4 bars and 3 ore held leave 6 bars to smelt of 3 ore to mine
  const held = boundModel({ ...p, stock: { copper_bar: 4, copper_ore: 3 } });
  near(solveEconomy({ ...held, needs: [...held.needs, { id: 'dagger', terms: [['crafted:copper_dagger', 1]], atLeast: 1 }] }).hours, (6 + 3) * 2 / 3600);
  // and what is held is no gathering done: an entry that counts ore gathered still asks for all of it
  assert.equal(held.resources['gathered:copper_ore'].free || 0, 0);
});

test('a plan\'s kills give the items its recipes ask for (drops), and a gem weapon at hand can be scrapped for its gems at its gold', () => {
  const ore = { skill: 'mine', id: 'copper_ore', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'copper_ore', weight: 1 }] };
  const bar = { skill: 'smith', id: 'copper_bar', tier: 0, level: 1, xp: 8, kind: 'processing', input: 'copper_ore', loot: null };
  const dagger = { id: 'copper_dagger', skill: 'smith', xp: 20, uses: [{ itemId: 'copper_bar', qty: 10 }] };
  const gemmed = { id: 'feeble_copper_dagger', skill: 'smith', xp: 0, uses: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'feeble_gem', qty: 1 }] };
  const plan = over => { const x = base({ activities: [ore, bar], encounters: [{ taskId: 'slime', level: 1, slayXp: 4 }], crafts: [dagger, gemmed], drops: { slime: { feeble_gem: 0.01 } },
    xpLedger: { mine: { closed: true }, smith: { closed: true }, slay: { closed: true }, alms: { closed: true } }, ...over }); x.best.skilling.smith = { ...plain, scrapDivisor: 2 }; x.best.inputs = true; return x; };
  const want = model => solveEconomy({ ...model, needs: [...model.needs, { id: 'gemmed', terms: [['crafted:feeble_copper_dagger', 1]], atLeast: 1 }] });
  // a kill's loot roll gives a hundredth of a gem: the gem weapon is a dagger (20 actions of 2 s) and 100 kills
  const model = boundModel(plan()), kill = model.columns.find(c => c.id === 'kill:slime');
  near(kill.makes['item:feeble_gem'], 0.01 * kill.makes['lootRoll:slime']);
  near(model.columns.find(c => c.id === 'luckykill:slime').makes['item:feeble_gem'], 0.01);
  near(want(model).hours, (20 * 2) / 3600 + 100 * kill.hours);
  // the floor says nothing of drops as items
  const floor = plan(); delete floor.best.inputs;
  assert.equal(boundModel(floor).columns.find(c => c.id === 'kill:slime').makes['item:feeble_gem'], undefined);
  // an old gem weapon held gives its gem back for 100 gold: with the gold at hand only the new dagger is left to make
  const gold = { makes: {}, xp: 1, held: 100 }, scraps = [{ id: 'feeble_stone_dagger', gold: 100, gems: { feeble_gem: 1 } }];
  const old = boundModel(plan({ gold, scraps, stock: { feeble_stone_dagger: 1 } })), scrap = old.columns.find(c => c.id === 'scrapgem:feeble_stone_dagger');
  assert.deepEqual([scrap.hours, scrap.uses, scrap.makes], [0, { 'item:feeble_stone_dagger': 1, gold: 100 }, { 'item:feeble_gem': 1 }]);
  near(want(old).hours, (20 * 2) / 3600);
  // without the gold, or without the weapon, the gem is fought for
  near(want(boundModel(plan({ gold: { ...gold, held: 0 }, scraps, stock: { feeble_stone_dagger: 1 } }))).hours, want(model).hours);
  near(want(boundModel(plan({ gold, scraps }))).hours, want(model).hours);
});

test('a plan that counts inputs: a failed action uses its input too, a material save keeps it, and without an input the action runs on scraps', () => {
  const ore = { skill: 'mine', id: 'copper_ore', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'copper_ore', weight: 1 }] };
  const bar = { skill: 'smith', id: 'copper_bar', tier: 0, level: 1, xp: 8, kind: 'processing', input: 'copper_ore', loot: null };
  const plan = (smith, over) => { const x = base({ activities: [ore, bar], xpLedger: { mine: { closed: true }, smith: { closed: true } }, ...over }); x.best.skilling.mine = { ...plain, seconds: 6 }; x.best.skilling.smith = { ...plain, scrapDivisor: 2, ...smith }; x.best.inputs = true; return x; };
  // 80% of actions succeed (a failed one pays 1 XP: failXp is per action, 0.2 x 1) and 10% keep their ore
  const own = boundModel(plan({ yield: 0.8, failXp: 0.2, save: 0.1 })), smelt = own.columns.find(c => c.id === 'do:smith/copper_bar');
  near(smelt.uses['item:copper_ore'], 0.9);
  near(smelt.makes['item:copper_bar'], 0.8);
  // a Lucky cooldown is two actions that cannot fail: two ore less what is kept, two bars
  const lucky = own.columns.find(c => c.id === 'lucky:smith/copper_bar');
  near(lucky.uses['item:copper_ore'], 1.8);
  near(lucky.makes['item:copper_bar'], 2);
  // on scraps: the same time, half the XP of the same actions, the task moves on; no ore, no bar, no action the log counts
  const scrap = own.columns.find(c => c.id === 'scrap:smith/copper_bar');
  assert.equal(scrap.hours, smelt.hours);
  near(scrap.makes['xp:smith'], (0.8 * 8 + 0.2) / 2);
  near(scrap.makes['task:skilling'], smelt.makes['task:skilling']);
  assert.deepEqual([scrap.makes['item:copper_bar'], scrap.makes['action:smith/copper_bar'], (scrap.uses || {})['item:copper_ore']], [undefined, undefined, undefined]);
  // 12 Smith XP with one ore held: the ore's bar (8 XP) and one action on scraps (4 XP), not a second ore mined
  const m = boundModel(plan({}, { stock: { copper_ore: 1 } }));
  const r = solveEconomy({ ...m, needs: [...m.needs, { id: 'xp', terms: [['xp:smith', 1]], atLeast: 12 }] });
  near(r.hours, 2 * 2 / 3600);
  near(r.x.get('scrap:smith/copper_bar'), 1);
  // the floor has no scraps column: it asks no input, so a scrap is never the better action
  const floor = plan({}); delete floor.best.inputs;
  assert.equal(boundModel(floor).columns.find(c => c.id === 'scrap:smith/copper_bar'), undefined);
});

test('a chain of relics takes the tasks of each link in turn; tasks are counted at their smallest size', () => {
  const way = chance => [{ from: { of: 'task', kinds: ['skilling', 'slay'] }, chance }];
  const novice = { id: 'relics/novice', need: { ways: way(0.01) } };
  const adept = { id: 'relics/adept', need: { ways: [{ ...way(0.002)[0], after: ['relics/novice'] }] } };
  // 100 + 500 tasks of at least 10 actions each (copper), 2 s an action
  near(lowerBound(base({ activities: [copper], entries: [novice, adept] })).hours, 600 * 10 * 2 / 3600);
});

test('a plan\'s recipes can ask for what gathering or a raid\'s kills leave by the way (`leaves`), and for gold', () => {
  const ore = { skill: 'mine', id: 'star_ore', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'star_ore', weight: 1 }] };
  // a Chaos bar: a Chaos ore (one in four hundred Star ores gathered leaves one), 2 Star ores and 300 gold
  const bar = { id: 'chaos_bar', skill: 'smith', xp: 50, uses: [{ itemId: 'chaos_ore', qty: 1 }, { itemId: 'star_ore', qty: 2 }, { itemId: 'gold', qty: 300 }] };
  const plan = over => { const x = base({ activities: [ore], crafts: [bar], leaves: { 'gathered:star_ore': { chaos_ore: 1 / 400 } }, gold: { makes: {}, xp: 1, held: 300 },
    xpLedger: { mine: { closed: true }, smith: { closed: true }, alms: { closed: true } }, ...over }); x.best.inputs = true; return x; };
  const want = model => solveEconomy({ ...model, needs: [...model.needs, { id: 'bar', terms: [['crafted:chaos_bar', 1]], atLeast: 1 }] });
  const model = boundModel(plan()), mine = model.columns.find(c => c.id === 'do:mine/star_ore'), made = model.columns.find(c => c.id === 'craft:chaos_bar');
  near(mine.makes['item:chaos_ore'], mine.makes['gathered:star_ore'] / 400);
  assert.deepEqual(made.uses, { 'item:chaos_ore': 1, 'item:star_ore': 2, gold: 300 });
  // 400 ores for the Chaos ore (the two the bar takes are among them), with the gold at hand
  near(want(model).hours, 400 * 2 / 3600);
  // without the gold the bar cannot be made
  assert.throws(() => want(boundModel(plan({ gold: { makes: {}, xp: 1, held: 299 } }))), /infeasible/);
  // the floor says nothing of it
  const floor = plan(); delete floor.best.inputs;
  assert.equal(boundModel(floor).columns.find(c => c.id === 'do:mine/star_ore').makes['item:chaos_ore'], undefined);
});

test('a pool of drops needs one hit per member', () => {
  const member = id => ({ id, need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 0.01, pool: { id: 'tools', weight: 1 } }] } });
  const r = lowerBound(base({ encounters: [{ taskId: 'slime', level: 1, slayXp: 4 }], entries: [member('a'), member('b'), member('c')] }));
  near(r.hours, 300 * 2 * 0.9 / 3600);
});

test('a pool as a plan reads it: the hits it takes to own the members asked for, by how a hit picks its member', () => {
  const member = (id, weight = 1) => ({ id, need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 0.01, pool: { id: 'tools', weight } }] } });
  const hours = (entries, pool) => lowerBound(base({ encounters: [{ taskId: 'slime', level: 1, slayXp: 4 }], entries, ...(pool ? { pools: { tools: pool } } : {}) })).hours;
  const [a, b, c] = ['a', 'b', 'c'].map(id => member(id)), hit = hours([a]), weights = { a: 1, b: 1, c: 1, d: 1 }, owned = ['d'];
  // a hit gives a member not owned yet, by weight. All three left of the four: three hits
  near(hours([a, b, c], { weights, owned }), 3 * hit);
  // one of them alone comes first, second or third: two hits on average; at half the weight of the others later
  near(hours([a], { weights, owned }), 2 * hit);
  near(hours([member('a', 0.5)], { weights: { ...weights, a: 0.5 }, owned }), (1 + 2 / 1.5) * hit);
  // two of the three: the later of them is the second with one chance in three, else the third
  near(hours([a, b], { weights, owned }), 8 / 3 * hit);
  // a hit that can land on any member, owned ones too (`any`): the three left take 4 x (1 + 1/2 + 1/3) hits, one alone 4
  near(hours([a, b, c], { weights, owned, any: true }), 4 * (1 + 1 / 2 + 1 / 3) * hit);
  near(hours([a], { weights, owned, any: true }), 4 * hit);
  // `next`: the next new member, whichever it turns out to be: one hit, or 4/3 where a hit can land on the owned one
  near(hours([a], { weights, owned, next: true }), hit);
  near(hours([a], { weights, owned, any: true, next: true }), 4 / 3 * hit);
  // hits the plans made before rolled toward the pool's next member (`toward` of 'pool:<id>') are off what is asked
  const after = (entries, pool, hits) => lowerBound(base({ encounters: [{ taskId: 'slime', level: 1, slayXp: 4 }], entries, pools: { tools: pool }, toward: { 'pool:tools': hits } })).hours;
  near(after([a], { weights, owned, next: true }, 0.25), 0.75 * hit);
  near(after([a], { weights, owned, any: true, next: true }, 0.5), (4 / 3 - 0.5) * hit);
  near(after([a, b, c], { weights, owned }, 0.5), 2.5 * hit);
});

test('a dungeon run takes at least the waits between its waves', () => {
  // 7 waves, 3 s before each wave after the first: 18 s a run. 100 runs for the Tablet, 400 expected for a 1 in 400 rare
  const way = more => [{ from: { of: 'run', raid: 'feeble' }, chance: 1, ...more }];
  const tablet = { id: 'raid_feeble/tablet', need: { ways: way({ count: 100 }) } };
  const glyph = { id: 'raid_feeble/glyph', need: { ways: way({ feat: { underMs: 150000 } }) } };
  const rare = { id: 'raid_feeble/salve', need: { ways: way({ chance: 1 / 400 }) } };
  const b = over => base({ raids: [{ id: 'feeble', waves: 7 }], ...over });
  near(lowerBound(b({ entries: [glyph] })).hours, 18 / 3600);
  near(lowerBound(b({ entries: [glyph, tablet] })).hours, 100 * 18 / 3600);
  near(lowerBound(b({ entries: [glyph, tablet, rare] })).hours, 400 * 18 / 3600);
  // a raid the model has no run time for stays open
  const chaos = { id: 'raid_chaos/tablet', need: { ways: [{ from: { of: 'run', raid: 'chaos' }, chance: 1, feat: { wave: 20 } }] } };
  assert.deepEqual(lowerBound(b({ entries: [chaos] })).entries.omitted, [{ id: 'raid_chaos/tablet', open: ['reach:chaos/20'] }]);
});

// an endless raid on a clock: the first wave after 120 s, then one every 20 s
const fort = more => ({ id: 'fort', firstWaveSeconds: 120, waveSeconds: 20, reach: [20, 40], ...more });
const feat = (id, f) => ({ id: 'raid_fort/' + id, need: { ways: [{ from: { of: 'run', raid: 'fort' }, chance: 1, feat: f }] } });

test('an endless raid: reaching a wave takes at least the time until that wave arrives', () => {
  const banner20 = feat('banner20', { wave: 20 }), banner40 = feat('banner40', { wave: 40 }), glyph20 = feat('glyph20', { wave: 20, underMs: 600000 });
  const b = entries => lowerBound(base({ endless: [fort()], entries }));
  near(b([banner20]).hours, (120 + 19 * 20) / 3600);
  near(b([glyph20]).hours, (120 + 19 * 20) / 3600); // "within a time" is left out of the floor: reaching the wave is asked either way
  // the run that reaches wave 40 has reached wave 20 on the way
  const r = b([banner20, glyph20, banner40]);
  near(r.hours, (120 + 39 * 20) / 3600);
  assert.equal(r.entries.covered.length, 3);
});

test('an endless raid: what its model has no top rate for stays open, with the reason given', () => {
  const ledger = feat('ledger', { deposits: 800 });
  const special = { id: 'raid_fort/special', need: { ways: [{ from: { of: 'kill', raid: 'fort', band: 't1' }, chance: null, curve: 'x.curve', factor: 1 }] } };
  const r = lowerBound(base({ endless: [fort({ missing: { deposits: 'no top rate of deposits yet', kill: 'the mobs of a wave are not known' } })], entries: [ledger, special] }));
  assert.deepEqual(r.entries.omitted, [{ id: 'raid_fort/ledger', open: ['deposits:fort/800'] }, { id: 'raid_fort/special', open: ['kill:fort/t1'] }]);
  assert.deepEqual(r.open.get('deposits:fort/800'), ['no top rate of deposits yet']);
  assert.deepEqual(r.open.get('kill:fort/t1'), ['the mobs of a wave are not known']);
});

test('an endless raid at an account\'s own figures: a run as it goes for that account; a wave or deposits it reaches are its own, a band is had the cheaper way', () => {
  // a run of 300 s that expects 5 hits of band t1, clears wave 20 in half the runs, deposits 800 in a quarter
  // of them and pays 50 XP of a skill of its own; it never sees band t2, wave 40 or 2,850 deposits
  const own = { seconds: 300, hits: { t1: 5, t2: 0 }, reach: { 20: 0.5, 40: 0 }, deposits: { 800: 0.25, 2850: 0 }, xp: { fortify: 50 } };
  const rare = (id, band) => ({ id: 'raid_fort/' + id, need: { ways: [{ from: { of: 'wave', raid: 'fort', band }, chance: null, curve: 'x.curve', factor: 1 }] } });
  const chance = (band, wave) => (band === 't1' ? 0.01 : wave > 20 ? 0.01 : 0) * (wave >= 3 ? 3 : wave);
  const raid = fort({ bands: ['t1', 't2'], chance, steadyFrom: 3, own });
  const b = (entries, r = raid) => lowerBound(base({ endless: [r], entries, xpLedger: { fortify: { closed: true } } }));
  near(b([rare('a', 't1')]).hours, 1 / 5 * 300 / 3600);
  near(b([feat('banner20', { wave: 20 })]).hours, 2 * 300 / 3600);
  near(b([feat('ledger', { deposits: 800 })]).hours, 4 * 300 / 3600);
  near(b([rare('a', 't1'), feat('banner20', { wave: 20 }), feat('ledger', { deposits: 800 })]).hours, 4 * 300 / 3600); // the same runs
  // its XP is the run's
  const pet = { id: 'pets/fortify', need: { ways: [{ from: { of: 'xp', skill: 'fortify' }, chance: 0.001 }] } };
  near(b([pet]).hours, 1000 / 50 * 300 / 3600);
  // what its runs do not reach is still at the floor's figures (the clock alone), and what the floor has no figure
  // for stays open: band t2 from wave 21 at the steady rate of 0.03 a wave of 20 s, wave 40 after 900 s
  const far = b([rare('b', 't2'), feat('banner40', { wave: 40 }), feat('big ledger', { deposits: 2850 })]);
  near(far.hours, (900 + (1 - 0.03 * 20) / 0.03 * 20) / 3600);
  assert.deepEqual(far.entries.omitted, [{ id: 'raid_fort/big ledger', open: ['deposits:fort/2850'] }]);
  // the floor's runs bring no wave that the account's own runs do reach: wave 20 is its own two runs
  near(b([feat('banner20', { wave: 20 }), feat('banner40', { wave: 40 })]).hours, (2 * 300 + 900) / 3600);
  // a band that its runs barely reach (0.0002 hits a run: 5,000 runs a hit) is still had at the floor's figures, as
  // it was before they reached it: reaching a band never makes a plan longer
  const barely = fort({ bands: ['t1', 't2'], chance, steadyFrom: 3, own: { ...own, hits: { t1: 0.0002, t2: 0 } } });
  const floor = lowerBound(base({ endless: [fort({ bands: ['t1', 't2'], chance, steadyFrom: 3 })], entries: [rare('a', 't1')] })).hours;
  assert.ok(floor < 1 && floor > 0);
  near(b([rare('a', 't1')], barely).hours, floor);
  // `alone`: nothing at the floor's figures, so what its runs do not reach cannot be had
  const held = lowerBound(base({ endless: [{ ...raid, own: { ...own, alone: true } }], entries: [rare('a', 't1'), rare('b', 't2'), feat('banner40', { wave: 40 })], xpLedger: { fortify: { closed: true } } }));
  near(held.hours, 1 / 5 * 300 / 3600);
  assert.deepEqual(held.entries.omitted.map(o => o.id), ['raid_fort/b', 'raid_fort/banner40']);
});

test('an endless raid at own figures of several kinds of run (reset at a wave, or played out): each run brings its kills of a band and eats its HP, and the plan takes the mix that is quickest', () => {
  const cooked = { skill: 'cook', id: 'shrimp', tier: 0, level: 1, xp: 10, kind: 'processing', input: null, loot: null };
  const special = (id, band) => ({ id: 'raid_fort/' + id, need: { ways: [{ from: { of: 'kill', raid: 'fort', band }, chance: null, curve: 'x.curve', factor: 1 }] } });
  // a short run (reset at wave 20: 100 s, half a hit of band t1) and a run played out (400 s, one hit of t1, a quarter of t2, wave 40 in half the runs)
  const short = { as: '20', seconds: 100, kills: { t1: 0.5, t2: 0 }, reach: { 20: 1, 40: 0 }, xp: { delve: 30 } };
  const long = { as: 'wipe', seconds: 400, kills: { t1: 1, t2: 0.25 }, reach: { 20: 1, 40: 0.5 }, xp: { delve: 200 }, hp: 60 };
  const raid = fort({ own: [short, long], missing: { kill: 'the mobs of a wave are not known' } });
  const input = (entries, over = {}) => { const x = base({ activities: [cooked], endless: [raid], entries, xpLedger: { cook: { closed: true }, delve: { closed: true } }, ...over }); x.best.skilling.cook = plain; Object.assign(x.best, { hp: 1e6, food: { 'cook/shrimp': { heal: 5 } } }); return x; };
  const b = (entries, over) => lowerBound(input(entries, over));
  near(b([special('a', 't1')]).hours, 2 * 100 / 3600);            // two short runs, not one played out
  const deep = b([special('a', 't1'), special('b', 't2')]);
  near(deep.hours, 4 * 400 / 3600);                               // band t2 comes from the long runs alone, and they bring t1 on the way
  near(deep.x.get('run:fort~wipe'), 4);
  assert.deepEqual(deep.entries.omitted, []);
  {
    // the potions such a run uses up (a plan that counts what things take)
    const x = input([special('a', 't1')]); x.best.inputs = true; x.stock = { war: 5 };
    x.endless = [fort({ own: [short, { ...long, potions: { war: 2 } }], missing: { kill: 'the mobs of a wave are not known' } })];
    assert.equal(boundModel(x).columns.find(c => c.id === 'run:fort~wipe').uses['item:war'], 2);
  }
  near(b([feat('banner40', { wave: 40 })]).hours, 2 * 400 / 3600); // wave 40: half of the runs played out
  // the HP a run eats is food to make: 4 long runs eat 240 HP, 40 at hand, a cooked shrimp heals 5: 40 of them at 2 s
  const fed = input([special('b', 't2')]); fed.best.hp = 40;
  near(lowerBound(fed).hours, (4 * 400 + 40 * 2) / 3600);
  // its Delve XP is the runs': 1,000 XP are five runs played out (2,000 s), which is quicker than 34 short ones
  near(b([cape('delve', 1000)]).hours, 1000 / 200 * 400 / 3600);
  // a band no run of its own reaches stays open, with the reason
  const none = lowerBound(input([special('c', 't3')]));
  assert.deepEqual(none.entries.omitted, [{ id: 'raid_fort/c', open: ['kill:fort/t3'] }]);
});

test('an endless raid whose bands roll by the kill: a wave is its kills, each a roll of every open band; a band the account\'s own runs are held to (`sole`) is had by them alone', () => {
  const special = (id, band) => ({ id: 'raid_fort/' + id, need: { ways: [{ from: { of: 'kill', raid: 'fort', band }, chance: null, curve: 'x.curve', factor: 1 }] } });
  // five kills a wave; band t1 at 1% a kill from the first wave, band t2 from the third
  const raid = fort({ reach: [], bands: ['t1', 't2'], unit: 'kill', perWave: 5, chance: (band, wave) => (band === 't1' || wave >= 3 ? 0.01 : 0), steadyFrom: 3 });
  const b = (entries, more = {}) => lowerBound(base({ endless: [{ ...raid, ...more }], entries }));
  // the floor: nothing says a run has to end, so the steady rate, 0.05 hits a wave of 20 s
  const floor = b([special('a', 't1')]);
  near(floor.hours, 1 / 0.05 * 20 / 3600);
  assert.deepEqual(floor.entries.omitted, []);
  near(floor.model.columns.find(c => c.id === 'run:fort@3').makes['kill:fort/t2'], 0.05);
  near(floor.model.columns.find(c => c.id === 'run:fort@3').makes['kill:fort/t1'], 0.15);
  // an account's own runs: 400 s, half a hit of band t1 and a tenth of t2. Band t1 is its own (`sole`): two runs
  const own = [{ as: 'wipe', seconds: 400, kills: { t1: 0.5, t2: 0.1 } }];
  near(b([special('a', 't1')], { own, sole: ['t1'] }).hours, 2 * 400 / 3600);
  // band t2 is not: it is still had the cheaper way, at the floor's rate
  near(b([special('b', 't2')], { own, sole: ['t1'] }).hours, 1 / 0.05 * 20 / 3600);
  // both: the two runs for t1 bring 0.2 hits of t2, the other 0.8 at the floor's rate (whose waves make no t1 here)
  near(b([special('a', 't1'), special('b', 't2')], { own, sole: ['t1'] }).hours, (800 + 0.8 / 0.05 * 20) / 3600);
  // not held to it: the cheaper way for both
  near(b([special('a', 't1')], { own }).hours, 1 / 0.05 * 20 / 3600);
});

test('a pool that can give an owned member again (a plan\'s reading), all members alike: the hits it takes to own the k asked for are members x (1 + 1/2 + ... + 1/k), however many there are', () => {
  const member = i => ({ id: 'raid_fort/s' + i, need: { ways: [{ from: { of: 'wave', raid: 'fort', band: 't1' }, chance: null, curve: 'x.curve', factor: 1, pool: { id: 'fort_t1', weight: 1 } }] } });
  const all = Array.from({ length: 24 }, (_, i) => member(i));
  const raid = fort({ reach: [], bands: ['t1'], chance: () => 0.01, steadyFrom: 1 });
  const hits = (entries, owned = []) => boundModel(base({ endless: [raid], entries, pools: { fort_t1: { weights: Object.fromEntries(all.map(e => [e.id, 1])), owned, any: true } } })).needs.find(n => n.id === 'pool:fort_t1').atLeast;
  const H = k => Array.from({ length: k }, (_, i) => 1 / (i + 1)).reduce((a, x) => a + x, 0);
  near(hits(all), 24 * H(24));
  near(hits(all.slice(4), all.slice(0, 4).map(e => e.id)), 24 * H(20)); // four owned: twenty to go among twenty-four
  near(hits(all.slice(0, 3)), 24 * H(3));
});

test('an endless raid: rares that roll each wave at a chance that rises with depth', () => {
  // the band rolls at 1% x waves in, up to 3%: a run of 1, 2, 3 waves expects 0.01, 0.03, 0.06 hits, and every wave
  // after the third 0.03 more for 20 s. Two items, and a hit gives one that is not owned yet: 2 expected hits.
  const rare = id => ({ id: 'raid_fort/' + id, need: { ways: [{ from: { of: 'wave', raid: 'fort', band: 't1' }, chance: null, curve: 'x.curve', factor: 1, pool: { id: 'fort_t1', weight: 1 } }] } });
  const raid = fort({ reach: [3], bands: ['t1'], chance: (band, wave) => 0.01 * Math.min(wave, 3), steadyFrom: 3 });
  // nothing says a run has to end, so the floor is the steady rate: 2 / 0.03 waves of 20 s
  const r = lowerBound(base({ endless: [raid], entries: [rare('a'), rare('b')] }));
  near(r.hours, 2 / 0.03 * 20 / 3600);
  assert.equal(r.entries.covered.length, 2);
  // with wave 3 to reach: that run's 160 s bring 0.06 hits, the other 1.94 at the steady rate
  near(lowerBound(base({ endless: [raid], entries: [rare('a'), rare('b'), feat('banner3', { wave: 3 })] })).hours, (160 + 1.94 / 0.03 * 20) / 3600);
  // a rare at a fifth of the band's rate (factor) asks five times the waves
  const fifth = { id: 'raid_fort/gem', need: { ways: [{ from: { of: 'wave', raid: 'fort', band: 't1' }, chance: null, curve: 'x.curve', factor: 0.2 }] } };
  near(lowerBound(base({ endless: [raid], entries: [fifth] })).hours, 5 / 0.03 * 20 / 3600);
  // the model refuses a raid whose rate still changes after the wave it calls steady
  assert.throws(() => lowerBound(base({ endless: [{ ...raid, chance: (band, wave) => 0.01 * Math.min(wave, 5) }], entries: [rare('a')] })), /steady/);
});

test('treasure scrolls come from the activity that rolls them, and a chest is the loot rolls of a finished scroll', () => {
  // the song rolls a tier 0 scroll 1 time in 100. A finished scroll stamps the chest's entry and is a chest of 2 rolls.
  const song = { skill: 'mine', id: 'song', tier: 0, level: 1, xp: 1, kind: 'gathering', loot: [{ resource: 'scroll:t0', weight: 1 }, { itemId: 'gold', weight: 99 }] };
  const first = { id: 'skilling_gather/discover/treasure_chest_t0', need: { ways: [{ from: { of: 'scroll', tier: 0 }, chance: 1 }] } };
  const purse = { id: 'chest_t0/coin_purse_t0', need: { ways: [{ from: { of: 'chestRoll', tier: 0 }, chance: 0.01 }] } };
  const b = over => base({ activities: [song], chests: [{ tier: 0, rolls: 2 }], ...over });
  near(lowerBound(b({ entries: [first] })).hours, 100 * 2 / 3600);
  // 100 expected rolls for the purse: 50 chests, 50 scrolls, 5,000 actions
  const r = lowerBound(b({ entries: [first, purse] }));
  near(r.hours, 5000 * 2 / 3600);
  assert.equal(r.entries.covered.length, 2);
  // chests the game hands out (quests, the Alms path) are rolls that cost no time, but they stamp nothing
  const gifted = { xp: {}, rerollCredits: 0, chests: { 0: 10 } };
  near(lowerBound(b({ entries: [first, purse], gifts: gifted })).hours, 4000 * 2 / 3600);
  near(lowerBound(b({ entries: [first], gifts: gifted })).hours, 100 * 2 / 3600);
  // opening a chest pays XP: with 500 XP a chest, an action is worth 1 XP and a hundredth of a chest, 6 XP in all
  const paid = b({ chests: [{ tier: 0, rolls: 2, xp: { skill: 'mine', amount: 500 } }], entries: [cape('mine', 6e5)] });
  near(lowerBound(paid).hours, 1e5 * 2 / 3600);
  // a tier whose chests the model was not told about stays open
  const t1 = { id: 'chest_t1/coin_purse_t1', need: { ways: [{ from: { of: 'chestRoll', tier: 1 }, chance: 0.01 }] } };
  assert.deepEqual(lowerBound(b({ entries: [t1] })).entries.omitted, [{ id: 'chest_t1/coin_purse_t1', open: ['chestRoll:t1'] }]);
});

test('a plan counts the steps of a scroll (input.steps): a rolled scroll is finished by its steps, each done by a walk of its own or by the rolls of the actions that can do one, for scrolls no more than a tier above the activity', () => {
  const song = tier => ({ skill: 'mine', id: 'song', tier: 0, level: 1, xp: 1, kind: 'gathering', loot: [{ resource: 'scroll:t' + tier, weight: 1 }, { itemId: 'gold', weight: 99 }] });
  const first = { id: 'skilling_gather/discover/treasure_chest_t0', need: { ways: [{ from: { of: 'scroll', tier: 0 }, chance: 1 }] } };
  const purse = tier => ({ id: 'chest_t' + tier + '/coin_purse', need: { ways: [{ from: { of: 'chestRoll', tier }, chance: 0.01 }] } });
  const b = over => base({ activities: [song(0)], chests: [{ tier: 0, rolls: 2 }], ...over });
  // the log's first chest: 100 actions for the scroll, then its 3 steps, each a walk of 600 s
  near(lowerBound(b({ entries: [first], steps: { of: { 0: 3 }, walk: 600 } })).hours, (100 * 2 + 3 * 600) / 3600);
  // 50 chests for the purse: 150 steps
  near(lowerBound(b({ entries: [first, purse(0)], steps: { of: { 0: 3 }, walk: 600 } })).hours, (5000 * 2 + 150 * 600) / 3600);
  // an activity whose actions do a step 1 time in 10 (steps.by): 10 actions of 2 s a step, less than the walk
  const dig = { skill: 'mine', id: 'dig', tier: 0, level: 1, xp: 1, kind: 'gathering', loot: null };
  const by = { 'mine/dig': 0.1 };
  near(lowerBound(b({ activities: [song(0), dig], entries: [first, purse(0)], steps: { of: { 0: 3 }, walk: 600, by } })).hours, (5000 * 2 + 150 * 10 * 2) / 3600);
  // with no walk told (no map), the steps are those actions' alone
  near(lowerBound(b({ activities: [song(0), dig], entries: [first], steps: { of: { 0: 3 }, by } })).hours, (100 * 2 + 3 * 10 * 2) / 3600);
  // a scroll one tier above the activity is within its reach, one two tiers above is not: its steps are walked
  const at = tier => b({ activities: [song(tier), dig], chests: [{ tier, rolls: 2 }], entries: [purse(tier)], steps: { of: { [tier]: 3 }, walk: 600, by } });
  near(lowerBound(at(1)).hours, (5000 * 2 + 150 * 10 * 2) / 3600);
  near(lowerBound(at(2)).hours, (5000 * 2 + 150 * 600) / 3600);
  // nothing told of steps (the floor): a rolled scroll is a chest, as before
  near(lowerBound(b({ entries: [first, purse(0)] })).hours, 5000 * 2 / 3600);
});

test('walking pays Vigor XP in every hour of play, whatever else the hour holds', () => {
  // top walking speed worth 3,600 Vigor XP an hour: 1 XP a second, 2 XP beside every 2 s action
  const walking = () => { const best = base().best; best.walkXpPerHour = 3600; best.skilling.vigor = plain; return best; };
  const ledger = { mine: { closed: true }, slay: { closed: true }, vigor: { closed: true } };
  const b = over => base({ best: walking(), xpLedger: ledger, ...over });
  // nothing but walking: 1,000 XP is 1,000 s
  near(lowerBound(b({ activities: [copper], entries: [cape('vigor', 1000)] })).hours, 1000 / 3600);
  // a Vigor activity of 8 XP an action is 10 XP with the walk
  const jacks = { skill: 'vigor', id: 'jacks', tier: 0, level: 1, xp: 8, kind: 'gathering', loot: null };
  near(lowerBound(b({ activities: [jacks], entries: [cape('vigor', 1000)] })).hours, 100 * 2 / 3600);
  // the walk counts below every level gate, and beside an activity's own XP there: 10 XP an action of jacks and
  // 2 of the 100 XP of an action of burpees count toward level 50
  const burpees = { skill: 'vigor', id: 'burpees', tier: 5, level: 50, xp: 98, kind: 'gathering', loot: null };
  const x = 8e4 / 9.8, y = 1e4 - 0.1 * x;
  near(lowerBound(b({ activities: [jacks, burpees], entries: [cape('vigor', 1e6)] })).hours, (x + y) * 2 / 3600);
});

test('an activity can have a task size of its own (its figures\' `size`, the quantity lever of a plan): its tasks, and the walks to them, go by it', () => {
  // tasks of 10 by the kind; copper's own are 30: a walk of 30 s is then 1 s a cooldown, and a cooldown a thirtieth of a task
  const best = base().best; best.activity = { 'mine/copper': { ...plain, walk: 30, size: { min: 30, max: 30 } } };
  const r = lowerBound(base({ activities: [copper, iron], entries: [cape('mine', 1e4)], best }));
  const col = id => r.model.columns.find(c => c.id === id);
  near(col('do:mine/copper').hours, 3 / 3600);
  near(col('do:mine/copper').task.per, 1 / 30);
  near(col('do:mine/copper').walk.seconds, 1);
  // (a Lucky cooldown is two actions)
  near(col('lucky:mine/copper').task.per, 2 / 30);
  // another activity of the kind keeps the kind's size
  near(col('do:mine/iron').task.per, 1 / 10);
});

test('an activity\'s tasks can be rolled small (its figures\' `small`: { size, walk }, the quantity lever down): the same actions end more tasks, each with its own walk; with the queue a small task is an option rolled for it', () => {
  const relic = { id: 'relics/novice', need: { ways: [{ from: { of: 'task', kinds: ['skilling'], tier: 0 }, chance: 0.01 }] } };
  const figures = small => { const best = base().best; best.activity = { 'mine/copper': { ...plain, ...small } }; return best; };
  // 100 tasks of copper: of 10 actions of 2 s as the kind has them, of 5 where they can be rolled small
  near(lowerBound(base({ activities: [copper], entries: [relic] })).hours, 100 * 10 * 2 / 3600);
  const r = lowerBound(base({ activities: [copper], entries: [relic], best: figures({ small: { size: 5, walk: 0 } }) }));
  near(r.hours, 100 * 5 * 2 / 3600);
  near(r.x.get('do:mine/copper'), 500);
  near(r.x.get('small:mine/copper'), 50); // (the tasks beyond the 50 the actions end at the kind's size)
  // with walks: 30 s to a task of 10, 20 s to one of 5 (fewer trips to the bank): 100 small tasks are 500 actions and 100 walks of 20 s
  const walks = lowerBound(base({ activities: [copper], entries: [relic], best: figures({ walk: 30, small: { size: 5, walk: 20 } }) }));
  near(walks.hours, (500 * 2 + 100 * 20) / 3600);
  const more = walks.model.columns.find(c => c.id === 'small:mine/copper');
  near(more.hours, 10 / 3600); // (50 tasks at 30 s are in the actions' own time: the 50 more make up the rest of the 2,000 s)
  assert.deepEqual([more.task.per, more.walk.seconds], [1, 10]);
  // where the actions are wanted, not the tasks, nothing is rolled small: 1,000 actions with a walk of 30 s every ten
  const xp = lowerBound(base({ activities: [copper], entries: [cape('mine', 1e4)], best: figures({ walk: 30, small: { size: 5, walk: 20 } }) }));
  near(xp.hours, 1000 * 5 / 3600);
  near(xp.x.get('small:mine/copper') || 0, 0);
  // the queue: a small task is an option of its own ('mine/copper@small'), rolled under a setting that has the
  // lever down. One row in two has copper either way; perch (20 s a task) is always there. 100 copper tasks take
  // 200 rows, 4 at hand: 96 perch tasks, and the copper tasks small are 10 s each
  const perch = { skill: 'fish', id: 'perch', tier: 1, level: 1, xp: 10, kind: 'gathering', loot: null };
  const q = (ways, small = { size: 5, walk: 0 }) => { const x = base({ activities: [copper, perch], entries: [relic], best: figures({ small }), xpLedger: { mine: { closed: true }, fish: { closed: true }, slay: { closed: true } }, queue: { rows: 4, ways } }); x.best.skilling.fish = plain; return x; };
  const plainWay = { id: 'skills', offers: { 'mine/copper': 0.5, 'fish/perch': 1 } }, smallWay = { id: 'small', offers: { 'mine/copper@small': 0.5, 'fish/perch': 1 } };
  const both = lowerBound(q([plainWay, smallWay]));
  near(both.hours, (96 * 20 + 100 * 10) / 3600);
  near(both.x.get('row:small'), 200);
  near(both.x.get('small:mine/copper'), 50);
  // with no setting that rolls it small there is no small task
  const none = lowerBound(q([plainWay]));
  near(none.hours, 196 * 20 / 3600);
  assert.equal(none.model.columns.find(c => c.id === 'small:mine/copper'), undefined);
});

test('a mob\'s tasks can be rolled small too (its figures\' `small`: { size, walk }): the same kills end more tasks, each with its walk and without the wait for the mob a task\'s first kill has not', () => {
  // slay tasks wanted for themselves: a relic that rolls on each (1 in 100)
  const relic = { id: 'relics/slayer', need: { ways: [{ from: { of: 'task', kinds: ['slay'] }, chance: 0.01 }] } };
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  const fights = (mob, queue) => { const x = base({ encounters: [slime], entries: [relic], ...(queue ? { queue, xpLedger: { slay: { closed: true } } } : {}) }); Object.assign(x.best, { mobs: { slime: mob }, hp: 0 }); return x; };
  // tasks of 10 kills of 28 s, 2 s of respawn before every kill but a task's first, a walk of 50 s: 100 tasks
  near(lowerBound(fights({ seconds: 28, taken: 0, walk: 50 })).hours, 100 * (10 * 28 + 9 * 2 + 50) / 3600);
  // rolled small, 5 kills a task: 100 tasks are 500 kills, 4 waits a task and 100 walks
  const r = lowerBound(fights({ seconds: 28, taken: 0, walk: 50, small: { size: 5, walk: 50 } }));
  near(r.hours, 100 * (5 * 28 + 4 * 2 + 50) / 3600);
  near(r.x.get('kill:slime'), 500);
  near(r.x.get('small:mob:slime'), 50); // (the tasks beyond the 50 the kills end at the size of ten)
  const more = r.model.columns.find(c => c.id === 'small:mob:slime');
  near(more.hours, (50 - 2) / 3600); // (its walk, less the wait its first kill does not have)
  assert.deepEqual([more.task.per, more.walk.seconds, more.makes['task:slay']], [1, 50, 1]);
  // no walk known (no map): a task more is counted as no time, not as the wait saved
  near(lowerBound(fights({ seconds: 28, taken: 0, small: { size: 5, walk: 0 } })).model.columns.find(c => c.id === 'small:mob:slime').hours, 0);
  // where the kills are wanted, not the tasks, nothing is rolled small
  const xp = fights({ seconds: 28, taken: 0, walk: 50, small: { size: 5, walk: 50 } }); xp.entries = [cape('slay', 400)];
  const grind = lowerBound(xp);
  near(grind.hours, 100 * 34.8 / 3600);
  near(grind.x.get('small:mob:slime') || 0, 0);
  // the queue: the small task is an option of its own ('mob:slime@small'). One row in two has the slime either
  // way; perch (20 s a task) is always there. 100 slime tasks take 200 rows, 4 at hand: 96 perch tasks beside them
  const perch = { skill: 'fish', id: 'perch', tier: 1, level: 1, xp: 10, kind: 'gathering', loot: null };
  const q = (ways, small) => { const x = fights({ seconds: 28, taken: 0, walk: 50, ...(small ? { small } : {}) }, { rows: 4, ways }); x.activities = [perch]; x.best.skilling.fish = plain; x.xpLedger = { fish: { closed: true }, slay: { closed: true } }; return x; };
  const plainWay = { id: 'slay', offers: { 'mob:slime': 0.5, 'fish/perch': 1 } }, smallWay = { id: 'small', offers: { 'mob:slime@small': 0.5, 'fish/perch': 1 } };
  const both = lowerBound(q([plainWay, smallWay], { size: 5, walk: 50 }));
  near(both.hours, (96 * 20 + 100 * (5 * 28 + 4 * 2 + 50)) / 3600);
  near(both.x.get('small:mob:slime'), 50);
  near(both.x.get('row:small'), 200);
  // with no setting that rolls it small there is no small task
  const none = lowerBound(q([plainWay], { size: 5, walk: 50 }));
  near(none.hours, (96 * 20 + 100 * (10 * 28 + 9 * 2 + 50)) / 3600);
  assert.equal(none.model.columns.find(c => c.id === 'small:mob:slime'), undefined);
});

test('a plan can count the walk to a task (an activity\'s or a mob\'s `walk`, seconds a task; the floor counts none): each cooldown carries its share, and the seconds walked pay Vigor XP', () => {
  // tasks of 10: a task of copper is 10 actions of 2 s and a walk of 30 s, so a cooldown is 5 s
  const best = base().best; best.activity = { 'mine/copper': { ...plain, walk: 30 } };
  const r = lowerBound(base({ activities: [copper], entries: [cape('mine', 1e4)], best }));
  near(r.hours, 1000 * 5 / 3600);
  const col = (m, id) => m.columns.find(c => c.id === id);
  near(col(r.model, 'do:mine/copper').hours, 5 / 3600);
  near(col(r.model, 'do:mine/copper').walk.seconds, 3);
  // a Lucky cooldown is two actions, a fifth of a task: 2 s and 6 s of the walk
  near(col(r.model, 'lucky:mine/copper').hours, 8 / 3600);
  // a double gather ends the task in fewer cooldowns: at 50% a cooldown is 0.15 of a task
  const twice = base().best; twice.activity = { 'mine/copper': { ...plain, double: 0.5, walk: 30 } };
  near(col(boundModel(base({ activities: [copper], entries: [cape('mine', 1e4)], best: twice })), 'do:mine/copper').hours, 6.5 / 3600);
  // an activity with no walk of its own keeps its action time, and so does the floor
  assert.equal(col(boundModel(base({ activities: [copper], entries: [cape('mine', 1e4)] })), 'do:mine/copper').walk, undefined);
  // a mob: a kill of 28 s, 1.8 s of respawn a kill (tasks of 10) and a walk of 50 s a task
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  const fights = base({ encounters: [slime], entries: [cape('slay', 400)] }); Object.assign(fights.best, { mobs: { slime: { seconds: 28, taken: 0, walk: 50 } }, hp: 0 });
  near(lowerBound(fights).hours, 100 * 34.8 / 3600);
  // the seconds walked pay Vigor XP (best.walkXp, XP a second): 2 XP a second are 6 XP a cooldown of copper, so
  // 600 Vigor XP are 100 cooldowns of 5 s; the walk's part of a column is named, for who values one task by its own walk
  const paid = base().best; paid.activity = { 'mine/copper': { ...plain, walk: 30 } }; paid.walkXp = 2; paid.skilling.vigor = plain;
  const v = lowerBound(base({ activities: [copper], entries: [cape('vigor', 600)], best: paid, xpLedger: { mine: { closed: true }, slay: { closed: true }, vigor: { closed: true } } }));
  near(v.hours, 100 * 5 / 3600);
  near(col(v.model, 'do:mine/copper').makes['xp:vigor'], 6);
  near(col(v.model, 'do:mine/copper').walk.makes['xp:vigor'], 6);
});

test('a plan can count the queue (input.queue; the floor does not): a task done is an option of its row, a finished task brings one new row, and reroll credits buy more options', () => {
  const perch = { skill: 'fish', id: 'perch', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: null };
  const q = (queue, entries = [cape('mine', 1e4)]) => { const x = base({ activities: [copper, perch], entries, xpLedger: { mine: { closed: true }, fish: { closed: true }, slay: { closed: true } }, queue }); x.best.skilling.fish = plain; return x; };
  // 10,000 Mine XP are 100 tasks of copper (10 actions of 2 s each). A row has copper among its options one time in
  // four, and a row comes with every task finished: 400 rows, of which 4 are at hand, so 396 tasks are done in all,
  // 296 of them of something else (here perch)
  const way = { id: 'skills', offers: { 'mine/copper': 0.25, 'fish/perch': 1 } };
  const r = lowerBound(q({ rows: 4, ways: [way] }));
  near(r.hours, 396 * 20 / 3600);
  near(r.x.get('row:skills'), 400);
  near(r.x.get('do:fish/perch'), 2960);
  // a second way to roll a row (levers set for copper: one row in two has it, none has perch). The perch tasks
  // that bring the rows still need rows of the first way: 192 of those and 104 of the second, 292 tasks in all
  const two = lowerBound(q({ rows: 4, ways: [way, { id: 'skills@mine', offers: { 'mine/copper': 0.5, 'fish/perch': 0 } }] }));
  near(two.hours, 292 * 20 / 3600);
  near(two.x.get('row:skills@mine'), 104);
  // a key the ways say nothing of is not held back; a set of activities can have a share of its own (its skill)
  near(lowerBound(q({ rows: 4, ways: [{ id: 'skills', offers: { 'fish/perch': 1 } }] })).hours, 100 * 20 / 3600);
  near(lowerBound(q({ rows: 4, ways: [{ id: 'skills', offers: { 'mine/copper': 1, 'skill:mine': 0.25, 'fish/perch': 1 } }] })).hours, 396 * 20 / 3600);
  // a row in parts (lanes: the rows of a lane have one of each of its parts, and each part is rolled a way of its
  // own): the copper options at one row in four or, levers set for copper, one in two, the perch option always
  // there. 100 + F tasks bring 104 + F rows, half of them with copper: F is 96, and 200 rows are rolled for copper
  const lanes = [{ id: 'skills', parts: ['skilling', 'other'] }];
  const parts = lowerBound(q({ rows: 4, lanes, ways: [{ id: 'even', part: 'skilling', offers: { 'mine/copper': 0.25 } }, { id: 'focus', part: 'skilling', offers: { 'mine/copper': 0.5 } }, { id: 'perch', part: 'other', offers: { 'fish/perch': 1 } }] }));
  near(parts.hours, 196 * 20 / 3600);
  near(parts.x.get('lane:skills'), 200);
  near(parts.x.get('row:focus'), 200);
  // one part rolled one way or the other, as the two ways of a whole row above
  const one = lowerBound(q({ rows: 4, lanes: [{ id: 'skills', parts: ['skilling'] }], ways: [{ ...way, part: 'skilling' }, { id: 'skills@mine', part: 'skilling', offers: { 'mine/copper': 0.5, 'fish/perch': 0 } }] }));
  near(one.hours, 292 * 20 / 3600);
  near(one.x.get('row:skills@mine'), 104);
  assert.throws(() => lowerBound(q({ rows: 4, lanes, ways: [{ ...way, part: 'none' }] })), /part/);
  // options within a part (within: [{ id, of, offers }]): a way can offer a kind of option (here 'opt:mine', the
  // options that are a mining task: one a row), and each such option is rolled one way or another: copper one
  // time in four as the levers are, or three in four with them set for copper. 100 + F tasks bring 104 + F rows,
  // three in four with copper: F is 96 / 3 = 29.33 with every option rolled for copper
  const inner = lowerBound(q({ rows: 4, lanes: [{ id: 'skills', parts: ['skilling', 'other'] }], ways: [{ id: 'mine', part: 'skilling', offers: { 'opt:mine': 1 } }, { id: 'perch', part: 'other', offers: { 'fish/perch': 1 } }],
    within: [{ id: 'mine', of: 'opt:mine', offers: { 'mine/copper': 0.25 } }, { id: 'mine:copper', of: 'opt:mine', offers: { 'mine/copper': 0.75 } }] }));
  near(inner.hours, (100 + 88 / 3) * 20 / 3600);
  near(inner.x.get('within:mine:copper'), 104 + 88 / 3);
  assert.throws(() => lowerBound(q({ rows: 4, ways: [way], within: [{ id: 'x', of: 'opt:none', offers: { 'mine/copper': 1 } }] })), /opt:none/);
  // with no row at hand and none to come nothing can be done
  assert.throws(() => lowerBound(q({ rows: 0, ways: [] })), /infeasible|no way|cannot|unbounded/i);
  // reroll credits: 50 held are 10 rerolls of 5, each with copper among its new options 4 times in 10: 4 tasks'
  // worth, so 96 are left to the rows: 384 rows, 380 tasks
  const rerolls = [{ id: 'skills', cost: 5, offers: { 'mine/copper': 0.4, 'fish/perch': 1 } }];
  near(lowerBound(q({ rows: 4, ways: [way], rerolls, credits: { held: 50 } })).hours, 380 * 20 / 3600);
  // a credit for every skilling task finished: T tasks give 0.25 (4 + T) + 0.4 (50 + T) / 5 offers of copper
  const t = (100 - 1 - 4) / 0.33;
  near(lowerBound(q({ rows: 4, ways: [way], rerolls, credits: { held: 50, perTask: { skilling: 1 } } })).hours, t * 20 / 3600);
  // and credits by the hour (the thank-you reward): 180 an hour are 1 a task of 20 s
  near(lowerBound(q({ rows: 4, ways: [way], rerolls, credits: { held: 50, perHour: 180 } })).hours, t * 20 / 3600);
  // a slay task is an option of its row too: 400 Slay XP are 100 kills, 10 tasks of a mob one row in five offers
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  const hunt = q({ rows: 5, ways: [{ id: 'skills', offers: { 'mob:slime': 0.2, 'fish/perch': 1 } }] }, [cape('slay', 400)]); hunt.encounters = [slime];
  const h = lowerBound(hunt);
  near(h.x.get('row:skills'), 50);
  near((h.x.get('do:fish/perch') || 0) + (h.x.get('do:mine/copper') || 0), 350); // (the other 35 tasks, of whatever is offered)
  // what a column makes and uses of the queue comes by the finished task
  const col = h.model.columns.find(c => c.id === 'kill:slime');
  assert.deepEqual([col.task.makes.row, col.uses['queue:mob:slime'], col.uses['queue:any']], [1, 0.1, 0.1]);
});

test('a plan can leave out the fights off a slay task (best.offTask false): Spirit XP then comes by the kills of a task alone', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4, spiritXp: 3 };
  const x = base({ encounters: [slime], xpLedger: { mine: { closed: true }, slay: { closed: true }, spirit: { closed: true } } });
  x.best.offTask = false;
  const m = boundModel(x), makes = id => m.columns.find(c => c.id === id).makes['xp:spirit'];
  assert.equal(makes('idle'), undefined);
  near(makes('kill:slime'), 3);
  assert.equal(m.resources['xp:spirit'].free || 0, 0);
});

test('a kill pays its flat Spirit XP, five times that on a corrupted re-kill, and twice it all on a Lucky task', () => {
  const slime = { taskId: 'slime', level: 1, slayXp: 4, spiritXp: 3 };
  const ledger = { mine: { closed: true }, slay: { closed: true }, spirit: { closed: true } };
  const corrupt = base().best; corrupt.slay.corruption = 0.1;
  const made = (id, best) => boundModel(base({ encounters: [slime], xpLedger: ledger, ...(best ? { best } : {}) })).columns.find(c => c.id === id).makes['xp:spirit'];
  // Mobs can be fought off a slay task too, where nothing proves a least time for a kill. All that is sure is that
  // no mob comes back faster than the best respawn (2 s here), so every second of play counts as half a kill of
  // every mob on top of what the second holds: 1.5 XP a second, 2.7 XP beside a clear of 1.8 s.
  near(made('idle'), 1.5 * 3600);
  near(made('kill:slime'), 3 + 2.7);
  // 10% corruption: a kill on its task is worth 3 x (1 + 5 x 0.1) = 4.5
  near(made('kill:slime', corrupt), 4.5 + 2.7);
  // nothing published says whether a Lucky slay task doubles Spirit XP as it does Slay XP: the bound doubles it
  near(made('luckykill:slime', corrupt), 9 + 2.7);
  // the mob is there at the start: one kill is free. The other 2,997 XP at 5.7 a clear of 1.8 s
  near(lowerBound(base({ encounters: [slime], xpLedger: ledger, entries: [cape('spirit', 3000)] })).hours, 2997 / 5.7 * 1.8 / 3600);
  // a mob that pays no Spirit XP adds nothing
  assert.equal(boundModel(base({ encounters: [{ taskId: 'rat', level: 1, slayXp: 4 }] })).columns.find(c => c.id === 'idle').makes['xp:spirit'], undefined);
});

test('damage takes fight time at the top damage rate; a kill is at least its mob\'s HP; a point of damage pays the shares of one chosen skill', () => {
  // 100 damage a second at best. Each point pays 0.2 Life and, by the skill chosen, 0.2 Dodge or 0.2 Defend.
  const fighter = () => { const best = base().best; best.damage = { perSecond: 100, trains: [{ id: 'strike', xp: { strike: 0.5, life: 0.2, dodge: 0.2 } }, { id: 'heft', xp: { heft: 0.5, life: 0.2, defend: 0.2 } }] }; return best; };
  const ledger = { mine: { closed: true }, slay: { closed: true }, life: { closed: true }, dodge: { closed: true }, defend: { closed: true } };
  const b = over => base({ best: fighter(), xpLedger: ledger, ...over });
  // Life alone: 7,200 XP is 36,000 damage, 360 s of fighting
  near(lowerBound(b({ entries: [cape('life', 7200)] })).hours, 360 / 3600);
  // Dodge and Defend come from different choices: 7,200 of each is 72,000 damage, which pays 14,400 Life as well
  near(lowerBound(b({ entries: [cape('dodge', 7200), cape('defend', 7200), cape('life', 14400)] })).hours, 720 / 3600);
  // a mob of 50 HP: a clear is 1.8 s of respawn and at least 0.5 s of fight; 10,000 Slay XP is 2,500 clears
  const slime = { taskId: 'slime', level: 1, slayXp: 4, hp: 50 };
  near(lowerBound(b({ encounters: [slime], entries: [cape('slay', 10000)] })).hours, 2500 * 2.3 / 3600);
  // the damage of those kills counts: 125,000 of it is 25,000 Life XP, and 30,000 Life XP takes 250 s more
  near(lowerBound(b({ encounters: [slime], entries: [cape('slay', 10000), cape('life', 30000)] })).hours, (2500 * 2.3 + 250) / 3600);
  // the attack skills stay open here (their other sources are not listed), so a need on one is left out
  const open = lowerBound(b({ entries: [cape('strike', 7200)] }));
  assert.equal(open.hours, 0);
  assert.deepEqual(open.entries.omitted.map(o => o.id), ['capes/strike/trimmed']);
});

test('the Barter panel: tasks pay credits, credits buy panels, and a panel used up pays XP', () => {
  // a Barter task pays 2 credits, a slay task 1; a panel costs 10 and pays 1,000 XP
  const panel = { skill: 'barter', xp: 1000, cost: 10, creditsPerTask: 2, creditsPerSlayTask: 1 };
  const trade = { skill: 'barter', id: 'trade', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: null };
  const b = over => { const x = base({ xpLedger: { mine: { closed: true }, slay: { closed: true }, barter: { closed: true } }, ...over }); x.rules.panel = panel; x.best.skilling.barter = plain; return x; };
  // an action is a tenth of a task: 0.2 credits, 0.02 panels, 20 XP on top of its own 10
  near(lowerBound(b({ activities: [trade], entries: [cape('barter', 3e5)] })).hours, 1e4 * 2 / 3600);
  // kills alone: a kill is a tenth of a slay task, 0.1 credits, 10 XP
  const slime = { taskId: 'slime', level: 1, slayXp: 4 };
  near(lowerBound(b({ encounters: [slime], entries: [cape('barter', 1e4)] })).hours, 1000 * 1.8 / 3600);
});

test('a panel used up by its trades (rules.panel.ways, in a plan that counts what things take and keeps gold): each way a column of its own that takes the credits and what it sells, and pays its gold, the XP of what is crafted to be sold and the panel\'s XP in the share of panels sold out', () => {
  const ore = { skill: 'mine', id: 'star_ore', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: [{ itemId: 'star_ore', weight: 1 }] };
  // a panel costs 10 credits and pays 1,000 XP when used up. Sold to the best sell row it is sold out 8 times in
  // 10, for 5,000 gold and 40 ores (some as pieces crafted for 60 Smith XP); to the resource rows alone half the
  // time, for 1,000 gold and 5 ores
  const panel = { skill: 'barter', xp: 1000, cost: 10, creditsPerTask: 2, creditsPerSlayTask: 1,
    ways: [{ id: 'sell', traded: 0.8, gold: 5000, uses: { star_ore: 40 }, xp: { smith: 60 } }, { id: 'sell:resource', traded: 0.5, gold: 1000, uses: { star_ore: 5 }, xp: {} }] };
  const plan = over => { const x = base({ activities: [ore], gold: { makes: {}, xp: 1, held: 0 }, xpLedger: { mine: { closed: true }, smith: { closed: true }, barter: { closed: true }, alms: { closed: true } }, ...over });
    x.best.inputs = true; x.rules.panel = panel; x.gifts = { ...x.gifts, panelCredits: 20 }; return x; };
  const model = boundModel(plan()), col = id => model.columns.find(c => c.id === id);
  assert.equal(col('panel'), undefined);
  assert.deepEqual(col('panel:sell').uses, { 'credit:panel': 10, 'item:star_ore': 40 });
  assert.deepEqual([col('panel:sell').hours, col('panel:sell').makes.gold, col('panel:sell').makes['xp:barter'], col('panel:sell').makes['xp:smith']], [0, 5000, 800, 60]);
  assert.deepEqual(col('panel:sell:resource').uses, { 'credit:panel': 10, 'item:star_ore': 5 });
  assert.deepEqual([col('panel:sell:resource').makes.gold, col('panel:sell:resource').makes['xp:barter'], col('panel:sell:resource').makes['xp:smith']], [1000, 500, undefined]);
  // 9,000 gold to give away with the credits of two panels: 1.75 panels sold to the best row and a quarter to the
  // resource rows (8,750 + 250 gold), 70 + 1.25 ores mined for them
  const r = lowerBound(plan({ entries: [cape('alms', 9000)] }));
  near(r.hours, 71.25 * 2 / 3600);
  near(r.x.get('panel:sell'), 1.75); near(r.x.get('panel:sell:resource'), 0.25);
  // a way that buys too: the gold it pays is taken, what it brings is a thing at hand (`paid`, `makes`)
  const bought = plan(); bought.rules.panel = { ...panel, ways: [{ id: 'by:1', traded: 0.9, gold: 2000, paid: 300, uses: { star_ore: 10 }, makes: { star_bar: 4 }, xp: {} }] };
  const by = boundModel(bought).columns.find(c => c.id === 'panel:by:1');
  assert.deepEqual(by.uses, { 'credit:panel': 10, 'item:star_ore': 10, gold: 300 });
  assert.deepEqual([by.makes.gold, by.makes['item:star_bar'], by.makes['xp:barter']], [2000, 4, 900]);
  // a plan that keeps no gold or does not count what things take has the panel's XP alone, as the floor does
  const floor = plan(); delete floor.best.inputs;
  assert.ok(boundModel(floor).columns.some(c => c.id === 'panel') && !boundModel(floor).columns.some(c => c.id.startsWith('panel:')));
  const poor = plan(); delete poor.gold;
  assert.ok(boundModel(poor).columns.some(c => c.id === 'panel'));
});

test('a quest costs no time of its own, but what it asks for has to be there: levels, cleared dungeons, waves held', () => {
  const entry = { id: 'quests/q1', need: { ways: [{ from: { of: 'quest', quest: 'q1' }, chance: 1 }] } };
  // a quest the model was not told about stays open
  assert.deepEqual(lowerBound(base({ entries: [entry] })).entries.omitted, [{ id: 'quests/q1', open: ['quest:q1'] }]);
  // one that asks for nothing: covered, and no time
  const r = lowerBound(base({ entries: [entry], quests: [{ id: 'q1' }] }));
  assert.deepEqual(r.entries.covered, ['quests/q1']);
  near(r.hours, 0);
  // it asks for Mine 50: 100,000 XP, 10,000 copper actions
  near(lowerBound(base({ activities: [copper], entries: [entry], quests: [{ id: 'q1', levels: { mine: 50 } }] })).hours, 10000 * 2 / 3600);
  // a step clears a dungeon of 7 waves: 6 waits of 3 s
  near(lowerBound(base({ raids: [{ id: 'feeble', waves: 7 }], entries: [entry], quests: [{ id: 'q1', runs: ['feeble'] }] })).hours, 18 / 3600);
  // a step holds the fort for 3 waves: wave 3 arrives after 120 s + 2 x 20 s
  near(lowerBound(base({ endless: [fort({ reach: [3] })], entries: [entry], quests: [{ id: 'q1', reach: [{ raid: 'fort', wave: 3 }] }] })).hours, 160 / 3600);
  // a level in a skill whose XP sources are not all counted is not asked for (leaving a need out keeps the floor a floor)
  near(lowerBound(base({ activities: [copper], entries: [entry], quests: [{ id: 'q1', levels: { cook: 50 } }] })).hours, 0);
});

test('the floor names the rules its covered entries rest on', () => {
  const way = (chance, rules) => [{ from: { of: 'gathered', item: 'tin_ore' }, chance, rules }];
  const a = { id: 'log/a', need: { ways: way(0.5, ['activity.loot', 'pet.kindSplit']) } };
  const c = { id: 'chest/c', need: { ways: [{ from: { of: 'chestRoll', tier: 0 }, chance: 0.01, rules: ['chest.rolls'] }] } };
  const r = lowerBound(base({ activities: [copper], entries: [a, c] }));
  assert.deepEqual(r.rules, ['activity.loot', 'pet.kindSplit']); // the chest entry is left out, so its rule is not leaned on
});

test('what the model cannot bound yet is left out and named', () => {
  const chest = { id: 'chest_t0/compass', need: { ways: [{ from: { of: 'chestRoll', tier: 0 }, chance: 0.01 }] } };
  const smith = cape('smith', 1e6);
  const b = base({ activities: [copper], entries: [cape('mine', 1e6), chest, smith] });
  b.xpLedger.smith = { closed: false, missing: ['crafting XP: materials are not counted yet'] };
  const r = lowerBound(b);
  near(r.hours, 200000 / 3600);
  assert.deepEqual(r.entries.covered, ['capes/mine/trimmed']);
  assert.deepEqual(r.entries.omitted.map(o => o.id), ['chest_t0/compass', 'capes/smith/trimmed']);
  assert.deepEqual(r.entries.omitted[0].open, ['chestRoll:t0']);
  assert.match(r.open.get('xp:smith').join(' '), /materials/);
  assert.equal(boundModel(b).resources['chestRoll:t0'].closed, false);
});

test('the XP ledger says, for every skill, either that all its sources are in the model or what is missing', () => {
  for (const [skill, l] of Object.entries(XP_LEDGER)) {
    assert.ok(l.sources && l.sources.length, skill + ' lists its sources');
    assert.ok(l.closed ? !(l.missing || []).length : l.missing.length, skill + ': closed with nothing missing, or open with a reason');
    for (const id of l.rules || []) registered(id);
  }
});

test('real game: the model is built from the game\'s own figures', { skip }, () => {
  const { G } = game(), input = gameBoundInput(game(), logData());
  assert.equal(input.activities.length, 181);
  const whale = input.activities.find(a => a.skill === 'fish' && a.id === 'raw_whale');
  assert.deepEqual([whale.level, whale.xp, whale.kind], [99, 286, 'gathering']); // wiki: XP (Success) 286
  assert.equal(input.encounters.length, 74);
  assert.deepEqual(input.encounters.find(m => m.taskId === 'chaos_furious_slime'), { taskId: 'chaos_furious_slime', level: 110, slayXp: 300, spiritXp: 220, hp: 1000 });
  // fights: the top damage rate, and what a point of damage pays by the skill chosen (0.5, 0.2 to Life, 0.2 to Dodge
  // beside an accuracy skill or to Defend beside a strength skill), each at its best XP bonus and doubled, since
  // nothing proves which shares a Lucky slay task doubles (rule combat.luckyShares)
  const dmg = input.best.damage, xb = input.best.xpBonus;
  assert.equal(dmg.perSecond, input.best.combat.damagePerSecond);
  assert.deepEqual(dmg.trains.map(t => t.id).sort(), ['draw', 'focus', 'heft', 'sight', 'strike', 'surge']);
  const train = id => dmg.trains.find(t => t.id === id).xp;
  assert.deepEqual(Object.keys(train('strike')).sort(), ['dodge', 'life', 'strike']);
  assert.deepEqual(Object.keys(train('surge')).sort(), ['defend', 'life', 'surge']);
  near(train('sight').sight, 0.5 * (1 + xb('sight')) * 2);
  near(train('sight').life, 0.2 * (1 + xb('life')) * 2);
  near(train('sight').dodge, 0.2 * (1 + xb('dodge')) * 2);
  near(train('draw').defend, 0.2 * (1 + xb('defend')) * 2);
  // quest XP is taken with the skill's best XP bonus, in case bonuses apply to it (rule xp.bonusScope)
  assert.ok(input.gifts.xp.cook > gifts(game(), logData(), {}).xp.cook * (1 + input.best.xpBonus('cook')) * 0.5, 'quest Cook XP carries the bonus');
  // Life starts at level 10: that XP is a gift
  near(input.gifts.xp.life, gifts(game(), logData(), { xpBonus: input.best.xpBonus }).xp.life + G.LIFE_STARTING_XP);
  for (const skill of ['life', 'dodge', 'defend']) assert.equal(XP_LEDGER[skill].closed, true, skill + ' is closed');
  for (const skill of ['strike', 'heft', 'sight', 'draw', 'focus', 'surge']) assert.equal(XP_LEDGER[skill].closed, false, skill + ' is open: gems');
  // the Barter panel, and the one panel that may come free before any credit is spent
  assert.equal(input.rules.panel.skill, 'barter');
  near(input.gifts.xp.barter, gifts(game(), logData(), { xpBonus: input.best.xpBonus }).xp.barter + input.rules.panel.xp);
  assert.equal(input.best.damage.strikesPerSecond, input.best.combat.strikesPerSecond);
  for (const skill of ['vigor', 'spirit', 'barter']) assert.equal(XP_LEDGER[skill].closed, true, skill + ' is closed');
  // every quest, with what its steps ask for that the model counts: levels, dungeons cleared, Fortress waves held
  assert.equal(input.quests.length, 200);
  assert.deepEqual(input.quests.find(q => q.id === 'mastery_delve_fortify'), { id: 'mastery_delve_fortify', levels: { delve: 80, fortify: 80 },
    runs: ['feeble', 'dire', 'savage', 'fell'], reach: [20, 40, 60].map(wave => ({ raid: 'gauntlet', wave })), gold: 0 });
  assert.deepEqual(input.quests.find(q => q.id === 'longha_trade_route'), { id: 'longha_trade_route', levels: { discover: 1, barter: 1 }, runs: [], reach: [], gold: 250 }); // (its reward's gold: a plan's to count)
  for (const wave of [20, 40, 60]) assert.ok(input.endless.find(r => r.id === 'gauntlet').reach.includes(wave), 'Fortress wave ' + wave + ' can be reached');
  assert.equal(input.xpForLevel(99), G.XP_AT_MAX_LEVEL);
  assert.equal(input.xpForLevel(120), G.XP_AT_EXTENDED_MAX_LEVEL);
  near(input.rules.optionsPerRow, 3.2);
  assert.deepEqual(input.rules.creditsPerTask, { skilling: 2, slay: 1 });
  // loot rolls of a kill on a Chaos master task: doubled, and not doubled again for being on a task: the old patch
  // note "Slay-task kills give 2x normal loot" does not show in the server's loot roll counters (rule slay.taskLoot, measured)
  assert.deepEqual([input.rules.reducer, input.rules.extender, input.rules.chaosTaskRolls], [0.6, 0.6, 2]);
  assert.deepEqual([registered('slay.taskLoot').status, registered('slay.taskLoot').value], ['measured', { rolls: 1 }]);
  // the five tiered dungeons: their waves, a corrupted wave and a boss wave; the endless raids have no fixed length
  assert.deepEqual(input.raids, [{ id: 'feeble', waves: 7 }, { id: 'dire', waves: 7 }, { id: 'savage', waves: 8 }, { id: 'fell', waves: 9 }, { id: 'ancient', waves: 10 }]);
  assert.equal(input.best.raidWaveSeconds, 3);
  // the endless raids: the Chaos Dungeon's waves come at least 3 s apart; the Fortress runs on a clock
  const [chaos, fortress] = input.endless;
  assert.deepEqual([chaos.id, chaos.firstWaveSeconds, chaos.waveSeconds, chaos.reach], ['chaos', 0, 3, [20, 40, 60, 80, 100, 120, 140]]);
  // its bands roll by the kill, five kills a wave (rules chaos.specialCurve, chaos.waves), each band at its top
  // rate from its first wave on: an ESTIMATE the floor leans on (the curve is the Atlas's)
  assert.deepEqual([chaos.bands, chaos.unit, chaos.perWave, chaos.steadyFrom, chaos.missing], [['t1', 't2', 't3', 't4', 't5', 'c', 'c7'], 'kill', 5, 121, undefined]);
  near(chaos.chance('t2', 21), 64 * 0.00004762);
  assert.deepEqual([chaos.chance('t2', 20), chaos.chance('c7', 120)], [0, 0]);
  assert.deepEqual([fortress.id, fortress.firstWaveSeconds, fortress.waveSeconds, fortress.reach], ['gauntlet', 120, 20, [20, 40, 60, 80, 100, 120, 140]]);
  assert.deepEqual(fortress.bands, ['t1', 't2', 't3', 't4', 't5', 'c', 'c7']);
  assert.equal(fortress.steadyFrom, 121); // the last band opens at wave 121; an open band is taken at its top rate
  near(fortress.chance('t1', 1), 64 * G.GAUNTLET_RARE_DROP_BASE, 1e-12);
  near(fortress.chance('c7', 121), 64 * G.GAUNTLET_RARE_DROP_BASE, 1e-12);
  assert.equal(fortress.chance('c7', 120), 0);
  assert.match(fortress.missing.deposits, /deposit/);
  // chests: ceil((tier + 1) / 2) loot rolls and the best Potion of Discovery's 2 more; the Bard songs roll the scrolls
  assert.deepEqual(input.chests.map(c => c.rolls), [3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8]);
  assert.deepEqual(input.chests.map(c => c.tier), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  // opening a chest pays (tier + 1) x 250 Discover XP, taken with the best XP bonus; the gift chests' XP is a gift
  near(input.chests[10].xp.amount, 2750 * (1 + input.best.skilling.discover.xpBonus)); // not rounded (rule xp.rounding)
  assert.equal(input.chests[10].xp.skill, 'discover');
  const giftXp = Object.entries(input.gifts.chests).reduce((t, [tier, n]) => t + n * (Number(tier) + 1) * 250 * (1 + input.best.skilling.discover.xpBonus), 0);
  assert.ok(giftXp > 60000, 'gift chest XP ' + giftXp);
  near(input.gifts.xp.discover, gifts(game(), logData(), { xpBonus: input.best.xpBonus }).xp.discover + giftXp);
  const ballad = input.activities.filter(a => a.skill === 'bard').sort((a, b) => b.tier - a.tier)[0];
  assert.deepEqual(ballad.loot.filter(r => r.resource).map(r => r.resource), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(t => 'scroll:t' + t));
  assert.equal(ballad.loot.reduce((t, r) => t + r.weight, 0), 248);
  // every skill of the game is in the ledger
  assert.deepEqual(Object.keys(XP_LEDGER).sort(), logData().skills.map(s => s.id).sort());
});

test('real game: the first floor, what it covers, and that it is not below a cruder floor worked out by hand', { skip }, () => {
  const r = floor(), input = gameBoundInput(game(), logData());
  assert.equal(r.entries.covered.length + r.entries.omitted.length, 2368);
  for (const id of ['capes/mine/trimmed', 'capes/slay/trimmed', 'pets/fish/shiny', 'raid_ancient/dungeon_tablet_t5', 'raid_feeble/enchanted_salve_t1', 'feeble/feeble_acid_slime/feeble_gem', 'skilling_gather/fish/raw_shrimp',
    'task_completion_unlocks/expert_lucky_protractor']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  for (const id of ['raid_gauntlet/gauntlet_banner_c7', 'raid_chaos/chaos_glyph_apex', 'raid_chaos/chaos_tablet_feeble', 'raid_gauntlet/beacon_haste_t1', 'raid_gauntlet/satchel_c7']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  for (const id of ['raid_gauntlet/gauntlet_ledger_t1']) assert.ok(r.entries.omitted.some(o => o.id === id), id + ' is left out');
  // the Chaos Dungeon's drops: counted at five kills a wave, a wave every 3 s, each band at its top rate (an estimate: rule chaos.specialCurve)
  for (const id of ['raid_chaos/dual_wield_t1', 'raid_chaos/dual_wield_c', 'raid_chaos/enchanted_salve_c', 'raid_chaos/chaos_blade']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  // the 11 Chaos tools of the last band: 11 hits at 5 kills x 64 x 0.00004762 a wave of 3 s, at least
  const chaosHours = [...r.x].filter(([id]) => /^(run|more):chaos/.test(id)).reduce((t, [id, n]) => t + n * r.model.columns.find(c => c.id === id).hours, 0);
  assert.ok(chaosHours >= 11 / (5 * 64 * 0.00004762) * 3 / 3600 - 1e-6, 'Chaos Dungeon hours ' + chaosHours);
  for (const id of ['capes/vigor/trimmed', 'capes/spirit/trimmed', 'capes/barter/trimmed', 'pets/barter/shiny']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  for (const id of ['capes/life/trimmed', 'capes/dodge/trimmed', 'capes/defend/trimmed', 'pets/life/shiny']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  for (const id of ['capes/strike/trimmed', 'capes/luck/trimmed']) assert.ok(r.entries.omitted.some(o => o.id === id), id + ' is left out');
  for (const id of ['quests/longha_trade_route', 'quests/mastery_trial_ancient', 'quest_unlocks/lucky_stamp', 'quest_unlocks/barters_penny']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  for (const id of ['chest_t0/enchanted_compass_t0', 'chest_t10/reducer_c', 'chest_d2/enchanted_lantern_d2', 'skilling_gather/discover/treasure_chest_t10']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  // the 31 tools of the second chest line need 31 hits. The best song rolls a scroll of each tier 1 time in 248 per
  // item, a Lucky cooldown is at most 2 x 1.85 items, and a tier T chest is its rolls at 1 in chestDToolOneIn(T, 2).
  // The gift chests are worth under half a hit.
  const bard = input.best.skilling.bard, { G } = game();
  const hitsPerItem = input.chests.reduce((t, c) => t + c.rolls / G.chestDToolOneIn(c.tier, 2), 0) / 248;
  const d2Hours = 31 / hitsPerItem / (2 * (1 + bard.double)) * bard.seconds / 3600;
  assert.ok(d2Hours > 15 && d2Hours < 17, 'the chest tools take ' + d2Hours);
  near(r.holds.find(h => h.need === 'pool:chest_d2').hours, d2Hours, 0.02);

  // the Fortress rares: 11 expected hits in each band (10 in the last) cannot take less than the hits at the top
  // rate of 64 x base a wave, 20 s a wave, with all seven bands rolling at once
  const hits = [...r.x].filter(([id]) => /^(run|more):gauntlet/.test(id));
  assert.ok(hits.length, 'the floor plays the Fortress');
  const fortHours = hits.reduce((t, [id, n]) => t + n * r.model.columns.find(c => c.id === id).hours, 0);
  assert.ok(fortHours >= 11 / (64 * 0.0002381) * 20 / 3600 - 1e-6, 'Fortress hours ' + fortHours);
  // the rules the needs name, and the ones the model's own columns rest on
  for (const id of ['fortress.rareCurve', 'fortress.rareCap', 'fortress.rareBandStart', 'pet.kindSplit', 'lucky.progress', 'xp.bonusCap', 'lucky.mirrorPastCap', 'raid.endlessClock']) assert.ok(r.rules.includes(id), id + ' is named');
  // of the rules the game does not publish, the floor may lean on a reading only where the register says how the
  // bound reads the rule (`bound`); the ones taken as written are listed here, so a new one cannot slip in unseen
  const asWritten = r.rules.filter(id => registered(id).status !== 'published' && !registered(id).bound);
  // (combat.firstAttack: damage takes fight time; events.ignored and pvp.ignored: Steven's decisions to leave them out)
  assert.deepEqual(asWritten, ['combat.firstAttack', 'events.ignored', 'fortress.rareCap', 'pvp.ignored']);
  for (const id of ['chaos.specialCurve', 'chaos.waves', 'chaos.specialPick']) assert.ok(r.rules.includes(id), id + ' is named');
  for (const id of ['capes/smith/trimmed', 'capes/all_skills/trimmed']) {
    assert.ok(r.entries.omitted.some(o => o.id === id), id + ' is left out');
  }
  // cruder floor: the last 50M XP of each closed gathering skill (level 99 to the trimmed cape), every action Lucky
  // on its best activity, and nothing else in the game
  let crude = 0;
  for (const skill of ['fish', 'mine', 'forage', 'invoke', 'farm', 'plunder']) {
    const b = input.best.skilling[skill];
    const top = Math.max(...input.activities.filter(a => a.skill === skill).map(a => a.xp));
    crude += 50e6 / (top * (1 + b.xpBonus) * (1 + b.double) * 2) * b.seconds / 3600;
  }
  assert.ok(crude > 30, 'the crude floor is ' + crude);
  assert.ok(r.hours > crude, r.hours + ' hours against the crude ' + crude);
  // the chest tools are Bard time, which the crude floor does not have: the two add up
  assert.ok(r.hours > crude + d2Hours * 0.98, r.hours + ' hours against ' + crude + ' and ' + d2Hours + ' for the chest tools');
  assert.ok(r.hours < 100000);
  // Dodge and Defend come from different choices of the trained skill, so their 100M XP each is damage twice over:
  // the floor's kills and fight hours together are at least that damage at the top rate
  const dmg = input.best.damage, t = dmg.trains.find(x => x.id === 'strike').xp.dodge;
  const fightHours = [...r.x].reduce((sum, [id, n]) => {
    const kill = /^(lucky)?kill:(.*)$/.exec(id);
    return sum + (id === 'fight' ? n : kill ? n * input.encounters.find(m => m.taskId === kill[2]).hp / dmg.perSecond / 3600 : 0);
  }, 0);
  const least = (2 * 100e6 - input.gifts.xp.dodge - input.gifts.xp.defend) / (t * dmg.perSecond) / 3600;
  assert.ok(least > 25, 'Dodge and Defend take ' + least + ' hours of fighting');
  assert.ok(fightHours >= least * (1 - 1e-6), fightHours + ' hours of fighting against ' + least);
});

test('real game: the sampled floor runs on the real model and is no lower than its draws allow', { skip }, () => {
  const input = gameBoundInput(game(), logData());
  const r = sampledBound(input, { samples: 3, seed: 1 });
  near(r.wald, floor().hours, 1e-9);
  assert.ok(r.min > 0.9 * r.wald && r.max < 3 * r.wald, 'draws from ' + r.min + ' to ' + r.max + ' against ' + r.wald);
  assert.ok(r.hours >= r.wald);
});

test('the server rounds no XP amount (it carries the fraction, rule xp.rounding), so every amount is counted as the game\'s sums give it', () => {
  // 10 XP at +25% is 12.5 an action, so 12,500 XP is 1,000 actions
  const best = base().best; best.skilling.mine = { ...plain, xpBonus: 0.25 };
  near(lowerBound(base({ activities: [copper], entries: [cape('mine', 12500)], best })).hours, 1000 * 2 / 3600);
  // a kill's 4 Slay XP at +30% is 5.2
  const slayer = base().best; slayer.slay.xpBonus = 0.3;
  const kill = boundModel(base({ encounters: [{ taskId: 'slime', level: 1, slayXp: 4 }], best: slayer })).columns.find(c => c.id === 'kill:slime');
  near(kill.makes['xp:slay'], 5.2);
  // damage XP is the damage's shares and nothing on top: a strike pays no rounding
  const fighter = base().best;
  fighter.damage = { perSecond: 100, strikesPerSecond: 0.5, trains: [{ id: 'strike', xp: { strike: 0.5, life: 0.2, dodge: 0.2 } }] };
  const ledger = { mine: { closed: true }, slay: { closed: true }, life: { closed: true }, dodge: { closed: true } };
  const m = boundModel(base({ best: fighter, xpLedger: ledger, encounters: [{ taskId: 'slime', level: 1, slayXp: 4, hp: 50 }] }));
  assert.equal(m.columns.find(c => c.id === 'fight').makes['xp:life'] || 0, 0);
  assert.equal(m.columns.find(c => c.id === 'kill:slime').makes['xp:life'] || 0, 0);
  // Life alone: 7,200 XP from 20 XP of damage a second
  near(lowerBound(base({ best: fighter, xpLedger: ledger, entries: [cape('life', 7200)] })).hours, 7200 / 20 / 3600);
});

test('real game: the floor from an account under way counts what is left to do, and a new account\'s own state gives the new account\'s floor', { skip: skip || (exportFile() ? false : 'no export found (set SW_EXPORT)') }, () => {
  const data = logData(), fresh = floor();
  // a new account, read off a simulation of it: nothing changes
  const start = heldOf(gameSim(game(), data, { seed: 1 }));
  assert.deepEqual([start.owned.length, start.credits, start.luckySlots, start.questsDone.length], [0, game().G.STARTING_REROLL_CREDITS, 0, 0]);
  near(gameLowerBound(game(), data, { held: start }).hours, fresh.hours, 1e-6);
  // the export's account: the entries it owns are done with, its XP and credits are at hand
  const exp = exportData(), { gameInit: init, customState: custom } = exp, since = sinceOf(exp);
  const sim = gameSim(game(), data, { seed: 1, init, custom, since }), held = heldOf(sim), r = gameLowerBound(game(), data, { held });
  assert.equal(r.input.entries.length, fresh.input.entries.length - sim.book.owned.size);
  assert.ok(r.input.gifts.xp.slay >= init.skills.slay.xp); // with the lamps it holds and those still to come
  assert.ok(r.hours > 0 && r.hours < fresh.hours, r.hours + ' against ' + fresh.hours);
  assert.equal(r.entries.covered.length + r.entries.omitted.length, r.input.entries.length);
});

test('XP an account already has is no roll for a thing won at a chance per XP: only the XP still to come counts', () => {
  // a pet at 1 in 100,000 XP of Mine: 100,000 XP on copper (10 XP an action, 2 s), with or without XP at hand
  const pet = { id: 'pets/mine', need: { ways: [{ from: { of: 'xp', skill: 'mine' }, chance: 1e-5 }] } };
  const fresh = lowerBound(base({ activities: [copper], entries: [pet] }));
  near(fresh.hours, 10000 * 2 / 3600);
  // 60,000 XP gained before, and no pet: it is still 100,000 XP away on average
  const held = lowerBound(base({ activities: [copper], entries: [pet], gifts: { xp: { mine: 60000 }, heldXp: { mine: 60000 }, rerollCredits: 0 } }));
  near(held.hours, fresh.hours);
  // XP still to be given (a quest's, a lamp's) is XP to come: it rolls
  const gift = lowerBound(base({ activities: [copper], entries: [pet], gifts: { xp: { mine: 60000 }, rerollCredits: 0 } }));
  near(gift.hours, 4000 * 2 / 3600);
  // and the XP at hand still counts toward a level
  near(lowerBound(base({ activities: [copper], entries: [cape('mine', 1e5)], gifts: { xp: { mine: 60000 }, heldXp: { mine: 60000 }, rerollCredits: 0 } })).hours, 4000 * 2 / 3600);
});

test('rolls a plan made before count toward a thing as they do within one plan (`toward`: { entry: the expected count rolled so far }): what is left of the one expected hit is asked for; XP an account has without the thing stays no roll', () => {
  // a pet at 1 in 100,000 XP of Mine, of which the steps planned before have rolled 0.4 of an expected pet: 60,000 XP to go on copper
  const pet = { id: 'pets/mine', need: { ways: [{ from: { of: 'xp', skill: 'mine' }, chance: 1e-5 }] } };
  const gifts = { xp: { mine: 60000 }, heldXp: { mine: 60000 }, rerollCredits: 0 };
  near(lowerBound(base({ activities: [copper], entries: [pet], toward: { 'pets/mine': 0.4 } })).hours, 6000 * 2 / 3600);
  // (XP at hand is no roll by itself: what of it the plans before made is told by `toward` alone)
  near(lowerBound(base({ activities: [copper], entries: [pet], gifts, toward: { 'pets/mine': 0.4 } })).hours, 6000 * 2 / 3600);
  // a thing certain at a count of units: the units made toward it are done
  const tablet = { id: 'raid_feeble/tablet', need: { ways: [{ from: { of: 'run', raid: 'feeble' }, chance: 1, count: 100 }] } };
  near(lowerBound(base({ raids: [{ id: 'feeble', waves: 7 }], entries: [tablet], counted: { 'raid_feeble/tablet': 60 }, toward: { 'raid_feeble/tablet': 30 } })).hours, 10 * 18 / 3600);
  // links owned in turn: the rolls toward the first are off its share of the chain's rolls (100 x 0.25 + 500 tasks of 10 actions of 2 s)
  const way = chance => [{ from: { of: 'task', kinds: ['skilling', 'slay'] }, chance }];
  const novice = { id: 'relics/novice', need: { ways: way(0.01) } }, adept = { id: 'relics/adept', need: { ways: [{ ...way(0.002)[0], after: ['relics/novice'] }] } };
  near(lowerBound(base({ activities: [copper], entries: [novice, adept], toward: { 'relics/novice': 0.75 } })).hours, 525 * 10 * 2 / 3600);
  // more than the need is no need (and never a need below nothing)
  near(lowerBound(base({ activities: [copper], entries: [pet], toward: { 'pets/mine': 1.5 } })).hours, 0);
});

test('the Master\'s Writ in a plan with the queue (rules.writsPerDay, writsAtHand; an activity\'s figures `written`: [{ size, walk }]): a written task needs a row but no option of its activity, is of the writ\'s own size, and takes a writ of the day', () => {
  const perch = { skill: 'fish', id: 'perch', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: null };
  const way = { id: 'skills', offers: { 'mine/copper': 0.25, 'fish/perch': 1 } };
  const q = (rules, written, entries = [cape('mine', 1e4)], queue = { rows: 4, ways: [way] }) => {
    const x = base({ activities: [copper, perch], entries, xpLedger: { mine: { closed: true }, fish: { closed: true }, slay: { closed: true } }, ...(queue ? { queue } : {}) });
    x.best.skilling.fish = plain; x.best.activity = { 'mine/copper': { ...plain, ...(written ? { written } : {}) } }; x.rules = { ...x.rules, ...rules };
    return x;
  };
  // as the queue test has it: 10,000 Mine XP are 100 copper tasks, one row in four has copper: 396 tasks of 20 s
  near(lowerBound(q({}, null)).hours, 396 * 20 / 3600);
  // 10 writs at hand, a written task of 20 actions: 10 written tasks are 200 of the 1,000 actions, 80 copper tasks
  // are left, which take 320 rows: 316 tasks in all, 226 of them perch. 10 x 40 s + 306 x 20 s
  const hand = lowerBound(q({ writsAtHand: 10 }, [{ size: 20, walk: 0 }]));
  near(hand.hours, (10 * 40 + 306 * 20) / 3600);
  near(hand.x.get('write:mine/copper'), 200); // (the column's unit is an action)
  const col = hand.model.columns.find(c => c.id === 'write:mine/copper');
  assert.deepEqual([col.uses['slot:writ'], col.uses['queue:any'], col.uses['queue:mine/copper'], col.makes.row], [1 / 20, 1 / 20, undefined, 1 / 20]);
  // its walk is its own: 30 s to each written task
  near(lowerBound(q({ writsAtHand: 10 }, [{ size: 20, walk: 30 }])).hours, (10 * 70 + 306 * 20) / 3600);
  // by the day: 240 writs a day are 10 an hour of the plan. W written tasks leave 100 - 2W copper tasks and
  // 296 - 7W of perch: 7,920 - 140 W seconds, and W is 10 an hour of that: 1.584 h, 15.84 written tasks
  const daily = lowerBound(q({ writsPerDay: 240 }, [{ size: 20, walk: 0 }]));
  near(daily.hours, 1.584);
  near(daily.x.get('write:mine/copper'), 15.84 * 20);
  // two sizes to write at (the writ's lever up or down): where the tasks are wanted and not the actions, the small one
  const relic = { id: 'relics/novice', need: { ways: [{ from: { of: 'task', kinds: ['skilling'], tier: 0 }, chance: 0.01 }] } };
  const sizes = lowerBound(q({ writsAtHand: 10 }, [{ size: 20, walk: 0 }, { size: 5, walk: 0 }], [relic]));
  assert.ok((sizes.x.get('write:mine/copper~1') || 0) > 49 && !(sizes.x.get('write:mine/copper') > 1e-9), [...sizes.x].filter(([id]) => id.startsWith('write')).join(' '));
  // no writ of the day, or no queue in the plan (any task at any time there): nothing is written
  assert.equal(lowerBound(q({}, [{ size: 20, walk: 0 }])).model.columns.find(c => c.id.startsWith('write:')), undefined);
  assert.equal(lowerBound(q({ writsAtHand: 10 }, [{ size: 20, walk: 0 }], [cape('mine', 1e4)], null)).model.columns.find(c => c.id.startsWith('write:')), undefined);
});
