// The simulator's state (src/solver/sim/play.js): the clock, the account, the log and the items, moved by play.
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { collectionLog, emptyAccount } from '../src/solver/entries/index.js';
import { seeded } from '../src/solver/bound/sampled.js';
import { game, logData, logMissing } from './solver/game.js';

const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
// a small game under the game's own names; the client copy's rates depend on the level, as the game's do
const G = {
  XP_HARD_CAP: 1e6, LIFE_STARTING_XP: 0, LUCK_TASK_XP_MULT: 2, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0, REROLL_CREDIT_PER_TASK_COMPLETE: 1, GOD_RESOURCE_CONVERSION: {}, CHAOS_RESOURCE_CONVERSION: {},
  maxLevelFor: () => 5, collectionUnlockLuckXp: level => level * 10, activityFailXP: xp => Math.max(1, Math.floor(xp * 0.1)),
};
const client = () => ({
  skills: null, unlocks: {}, collections: {}, collectionsCount: 0,
  actionDurationFor(skill) { return 10 - this.skills[skill].level; },
  successChanceFor() { return 0.5; },
  doubleGatherOrSaveFor() { return 0; },
  getSkillXpBonus() { return 0; },
});
const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20, loot: [{ itemId: 'raw_crab', weight: 99 }, { itemId: 'raw_lobster', weight: 1 }] };
const first = { id: 'skilling_gather/fish/raw_crab', section: 'skilling_gather', group: 'fish', itemId: 'raw_crab',
  need: { ways: [{ from: { of: 'action', skill: 'fish', activity: 'raw_crab' }, chance: 1 }] } };
const make = (uniform, entries = [first]) => newSim({
  G, d: client(), skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
  activities: new Map([['fish/raw_crab', crab]]), entries, uniform,
});

test('a failed action costs its time and pays the fail XP', () => {
  const sim = make(seq(0.9));
  const r = sim.act('fish/raw_crab');
  assert.equal(r.failed, true);
  assert.equal(sim.clock, 9);
  assert.equal(sim.account.skills.fish.xp, 2);
  assert.equal(sim.items.size, 0);
});

test('an activity above the account\'s level is refused', () => {
  const sim = newSim({
    G, d: client(), skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
    activities: new Map([['fish/raw_crab', { ...crab, level: 2 }]]), entries: [first], uniform: seq(0.1, 0.5),
  });
  assert.throws(() => sim.act('fish/raw_crab'), /raw_crab needs fish level 2/);
  assert.equal(sim.clock, 0);
});

test('a success stores the item, pays the XP and stamps the first-action entry, which pays Luck XP', () => {
  const sim = make(seq(0.1, 0.5));
  const r = sim.act('fish/raw_crab');
  assert.deepEqual(r.entries, ['skilling_gather/fish/raw_crab']);
  assert.equal(sim.items.get('raw_crab'), 1);
  assert.equal(sim.account.skills.fish.xp, 20);
  assert.equal(sim.account.skills.luck.xp, 10);
  assert.equal(sim.d.collections.skilling_gather.raw_crab, true); // the client copy owns it, as the game stores it
  assert.equal(sim.d.collectionsCount, 1);
});

test('a simulation can start from an account as it stands: its XP, the entries it owns, what it holds, its credits', () => {
  const d = client();
  d.collections = { skilling_gather: { raw_crab: 1796328709597 } }; // the client copy came with the entry, as the server sent it
  const sim = newSim({
    G, d, skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map([['fish/raw_crab', crab]]), entries: [first], uniform: seq(0.1, 0.5),
    held: { xp: { fish: 120, luck: 45 }, owned: ['skilling_gather/fish/raw_crab'], items: { raw_crab: 7, gold: 300 }, credits: 12, barterCredits: 4 },
  });
  assert.deepEqual([sim.account.skills.fish, sim.account.skills.luck], [{ level: 3, xp: 120 }, { level: 2, xp: 45 }]);
  assert.equal(sim.d.skills, sim.account.skills);
  assert.deepEqual([sim.book.owned.has('skilling_gather/fish/raw_crab'), sim.book.left, sim.account.entries, sim.d.collectionsCount], [true, 0, 1, 1]);
  assert.deepEqual([sim.items.get('raw_crab'), sim.items.get('gold'), sim.credits, sim.barterCredits], [7, 300, 12, 4]);
  // an entry held is not won again and pays no Luck XP; the action runs at the held level's rate (10 - 3 s)
  const r = sim.act('fish/raw_crab');
  assert.deepEqual([r.entries, sim.clock, sim.account.skills.luck.xp, sim.items.get('raw_crab')], [[], 7, 45, 8]);
  assert.equal(sim.d.collections.skilling_gather.raw_crab, 1796328709597); // the client copy is left as it came
  assert.throws(() => newSim({ G, d: client(), skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30 }, activities: new Map(), entries: [first], uniform: seq(0.5), held: { owned: ['no/such/entry'] } }),
    /sim: the account holds no\/such\/entry, which is no entry of the log/);
});

test('an account as it stands brings its skill credits and finished tasks: the shared pool, each skill\'s own, the counts', () => {
  const sim = newSim({
    G: { ...G, STARTING_TOTAL_SKILL_CREDITS: 200, STARTING_INDIVIDUAL_SKILL_CREDITS: 10 }, d: client(), skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100 }, activities: new Map([['fish/raw_crab', crab]]), entries: [first], uniform: seq(0.1, 0.5),
    held: { skillCredits: { shared: 13, own: { fish: 4 } }, tasksDone: { fish: 18 } },
  });
  // what the account's state does not name stays as a new account has it
  assert.deepEqual(sim.skillCredits, { shared: 13, own: { fish: 4, life: 10, luck: 10 } });
  assert.deepEqual(sim.tasksDone, { fish: 18, life: 0, luck: 0 });
  assert.throws(() => newSim({ G, d: client(), skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30 }, activities: new Map(), entries: [first], uniform: seq(0.5), held: { skillCredits: { own: { sail: 3 } } } }),
    /sim: the account holds credits of sail, which is no skill/);
});

test('the client copy reads this account\'s levels, so the next action is at the new level\'s rate', () => {
  const sim = make(seq(0.1, 0.5));
  sim.act('fish/raw_crab'); // 9 s at level 1; 20 XP
  sim.act('fish/raw_crab'); // 9 s; 40 XP is level 2
  assert.equal(sim.account.skills.fish.level, 2);
  sim.act('fish/raw_crab'); // 8 s at level 2
  assert.equal(sim.clock, 26);
});

test('XP earned on a Lucky task is paid again as Luck XP', () => {
  const sim = make(seq(0.5), []);
  const r = sim.act('fish/raw_crab', { lucky: true });
  assert.equal(r.progress, 2);
  assert.equal(sim.items.get('raw_crab'), 2);
  // two actions a cooldown, each at twice the 20 XP of a catch (rule lucky.progress, measured)
  assert.equal(sim.account.skills.fish.xp, 80);
  assert.equal(sim.account.skills.luck.xp, 80);
});

test('processing uses what is held and stores what it makes; with nothing held it works on scraps', () => {
  const cook = { skill: 'fish', id: 'crab', tier: 0, level: 1, kind: 'processing', xp: 20, input: 'raw_crab', loot: [] };
  const made = { id: 'skilling_create/fish/crab', section: 'skilling_create', group: 'fish', itemId: 'crab',
    need: { ways: [{ from: { of: 'action', skill: 'fish', activity: 'crab' }, chance: 1 }] } };
  const sim = newSim({ G: { ...G, SCRAP_XP_DIVISOR: 2 }, d: client(), skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 3000 },
    activities: new Map([['fish/crab', cook]]), entries: [made], uniform: seq(0.1) });
  // nothing held: a scrap action, half XP, nothing made and no first-action entry
  let r = sim.act('fish/crab');
  assert.deepEqual([r.scrap, r.entries, sim.account.skills.fish.xp, sim.items.get('crab')], [1, [], 10, undefined]);
  sim.items.set('raw_crab', 2);
  r = sim.act('fish/crab');
  assert.deepEqual(r.entries, ['skilling_create/fish/crab']);
  assert.deepEqual([sim.items.get('raw_crab'), sim.items.get('crab'), sim.account.skills.fish.xp], [1, 1, 30]);
  sim.act('fish/crab');
  assert.deepEqual([sim.items.get('raw_crab'), sim.items.get('crab')], [0, 2]);
});

test('a raw that turns into its God raw is stored as that, and stamps the God raw\'s entry', () => {
  const R = { ...G, GOD_RESOURCE_ONE_IN: 10, CHAOS_RESOURCE_ONE_IN: 4, WHALE_RIBS_ONE_IN: 5, WHALE_RIBS_ID: 'ribs', WHALE_RIBS_SOURCE_RAW: 'raw_whale',
    GOD_RESOURCE_CONVERSION: { star_ore: 'god_ore' }, CHAOS_RESOURCE_CONVERSION: { star_ore: 'chaos_ore' } };
  const star = { skill: 'fish', id: 'star_ore', tier: 10, level: 1, kind: 'gathering', xp: 20, loot: [{ itemId: 'star_ore', weight: 1 }] };
  const god = { id: 'skilling_gather/fish/god_ore', section: 'skilling_gather', group: 'fish', itemId: 'god_ore',
    need: { ways: [{ from: { of: 'gathered', item: 'star_ore' }, chance: 0.1, row: 'god_ore' }] } };
  const sim = newSim({ G: R, d: client(), skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 3000 },
    activities: new Map([['fish/star_ore', star]]), entries: [god], uniform: seq(0.1, 0.5, 0.5, 0.1, 0.05) });
  // success 0.1; not God 0.5, not Chaos 0.5: a plain ore, and the entry is not rolled apart from that
  assert.deepEqual(sim.act('fish/star_ore').entries, []);
  // success 0.1; God 0.05
  assert.deepEqual(sim.act('fish/star_ore').entries, ['skilling_gather/fish/god_ore']);
  assert.deepEqual([...sim.items], [['star_ore', 1], ['god_ore', 1]]);
});

test('a task runs until its count is reached, then pays its credit and rolls what a finished task rolls', () => {
  const relic = { id: 'task_completion_unlocks/novice_loupe', section: 'task_completion_unlocks', itemId: 'novice_loupe',
    need: { ways: [{ from: { of: 'task', kinds: ['skilling'] }, chance: 1 }] } };
  const sim = make(seq(0.9, 0.1, 0.5), [relic]); // the actions fail, succeed (row draw 0.5), fail, …
  sim.credits = 7;
  const r = sim.runTask({ kind: 'skilling', activity: 'fish/raw_crab', quantity: 2, lucky: false });
  // fail, success, fail(0.5 is not under 0.5), fail, success: draws 0.9 | 0.1 0.5 | 0.9 | 0.1→? see below
  assert.equal(r.progress, 2);
  assert.equal(r.cooldowns, r.seconds / 9);
  assert.ok(r.cooldowns >= 2);
  assert.deepEqual(r.entries, ['task_completion_unlocks/novice_loupe']);
  assert.equal(sim.credits, 8);
  assert.equal(sim.items.get('raw_crab'), 2);
  assert.equal(sim.tasksDone.fish, 1);
  // a Lucky task of 4 is two cooldowns at two a cooldown
  const lucky = sim.runTask({ kind: 'skilling', activity: 'fish/raw_crab', quantity: 4, lucky: true });
  assert.equal(lucky.cooldowns, 2);
});

test('a Potion of Discovery: while it has charges a finished task pays one more reroll credit and skill credit and rolls its finished-task rolls once more; a task uses one charge', () => {
  const G2 = { ...G, COMBAT_POTION_BOOSTS: {}, SPIRIT_POTION_LOOKUP: {}, MOVEMENT_POTION_LOOKUP: {}, DISCOVERY_TASK_BONUS: 1,
    INDIVIDUAL_CREDIT_PER_TASK_COMPLETE: 1, STARTING_INDIVIDUAL_SKILL_CREDITS: 10, DISCOVERY_POTION_LOOKUP: { discovery_t5: { tier: 5, charges: 2, chestBonusRolls: 1 } } };
  const sim = newSim({ G: G2, d: { ...client(), activePotions: {} }, skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
    activities: new Map([['fish/raw_crab', crab]]), entries: [], uniform: seq(0.1, 0.5) });
  const rolls = [], roll = sim.book.roll;
  sim.book.roll = (unit, ctx) => { rolls.push(unit.of); return roll.call(sim.book, unit, ctx); };
  const task = () => { rolls.length = 0; sim.runTask({ kind: 'skilling', activity: 'fish/raw_crab', quantity: 1, lucky: true }); return rolls.filter(of => of === 'task').length; };
  sim.items.set('discovery_t5', 1);
  sim.drink('discovery_t5');
  assert.equal(sim.d.activePotions.discovery[0].chargesRemaining, 2);
  assert.equal(task(), 2);
  assert.deepEqual([sim.credits, sim.skillCredits.own.fish, sim.d.activePotions.discovery[0].chargesRemaining], [2, 12, 1]);
  assert.equal(task(), 2);
  assert.deepEqual([sim.credits, sim.skillCredits.own.fish, sim.d.activePotions.discovery.length], [4, 14, 0]);
  assert.equal(task(), 1); // the potion is used up
  assert.deepEqual([sim.credits, sim.skillCredits.own.fish], [5, 15]);
});

test('the real game: fishing shrimp from a fresh account to level 10', t => {
  const why = logMissing();
  if (why) return t.skip(why);
  const g = game(), data = logData(), log = collectionLog(g, data);
  const d = emptyAccount(g, data);
  const sim = newSim({ G: g.G, d, skills: data.skills.map(s => s.id), xpTable: data.xpTable, activities: log.world.activities,
    entries: log.entries, total: log.total, uniform: seeded(7) });
  let cooldowns = 0, seconds = 0;
  while (sim.account.skills.fish.level < 10) { seconds += sim.act('fish/raw_shrimp').seconds; cooldowns++; }
  assert.equal(sim.clock, seconds);
  assert.ok(sim.book.owned.has('skilling_gather/fish/raw_shrimp'));
  assert.ok(sim.account.skills.fish.xp >= data.xpTable[10]);
  // the level-10 XP at the wiki's XP per success and 70% success and up: between the all-success and the base rate
  const xp = log.world.activities.get('fish/raw_shrimp').xp;
  assert.ok(cooldowns >= data.xpTable[10] / xp && cooldowns <= data.xpTable[10] / (0.6 * xp), 'cooldowns ' + cooldowns);
  assert.ok(seconds > cooldowns * 9.5 && seconds <= cooldowns * 10);
});

test('a double gather is one successful action: what the action rolls of itself (a way with no loot row: the Thief\'s Gauntlets of a tier) is rolled once, each item still follows its own row (rule plunder.gauntlets)', () => {
  const d = client();
  d.doubleGatherOrSaveFor = () => 1; // every success gathers two
  const gloves = { id: 'thief/gloves', section: 'thief', group: 'fish', itemId: 'gloves', need: { ways: [{ from: { of: 'action', skill: 'fish', tier: 0 }, chance: 0.5 }] } };
  const lobster = { id: 'skilling_gather/fish/raw_lobster', section: 'skilling_gather', group: 'fish', itemId: 'raw_lobster',
    need: { ways: [{ from: { of: 'action', skill: 'fish', activity: 'raw_crab' }, chance: 0.01, row: 'raw_lobster' }] } };
  // draws: the success (0.1), the double (0.1), the two rows (0.5 a crab, 0.995 a lobster), then the action's own
  // roll (0.9: no gloves); whatever is drawn after that would hit (0.1)
  const draws = [0.1, 0.1, 0.5, 0.995, 0.9];
  const sim = newSim({
    G, d, skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
    activities: new Map([['fish/raw_crab', crab]]), entries: [gloves, lobster], uniform: () => (draws.length ? draws.shift() : 0.1),
  });
  const r = sim.act('fish/raw_crab');
  assert.deepEqual([r.rows, sim.items.get('raw_crab'), sim.items.get('raw_lobster')], [['raw_crab', 'raw_lobster'], 1, 1]);
  // the second item's row is followed (the lobster's entry), and the gloves are not rolled a second time for it
  assert.deepEqual(r.entries, ['skilling_gather/fish/raw_lobster']);
  assert.equal(sim.book.owned.has('thief/gloves'), false);
  // a Lucky cooldown is two actions: the action's own roll twice, however many items they gather
  const twice = [0.1, 0.5, 0.1, 0.5, 0.5, 0.5, 0.9, 0.9];
  const lucky = newSim({
    G, d, skills: ['fish', 'life', 'luck'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 },
    activities: new Map([['fish/raw_crab', crab]]), entries: [gloves], uniform: () => (twice.length ? twice.shift() : 0.1),
  });
  const c = lucky.act('fish/raw_crab', { lucky: true });
  assert.equal(c.rows.length, 4);
  assert.equal(lucky.book.owned.has('thief/gloves'), false); // (two rolls missed at 0.9; a third or fourth would have hit)
});
