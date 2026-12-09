// The lower bound's model of the game (src/solver/bound/model.js) on hand-made games small enough to work out on
// paper, then the real game's first floor (skips where the game's files are missing).
import test from 'node:test';
import assert from 'node:assert/strict';
import { boundModel, lowerBound } from '../src/solver/bound/model.js';
import { gameBoundInput, gameLowerBound } from '../src/solver/bound/game.js';
import { XP_LEDGER } from '../src/solver/bound/ledger.js';
import { registered } from '../src/solver/rules/register.js';
import { game, logData, logMissing } from './solver/game.js';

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

test('Lucky tasks: double XP, held to the share of offered tasks that can be Lucky', () => {
  // each offered task is Lucky 1 time in 10, a finished task brings 3 offers: 0.3 Lucky tasks per finished task.
  // A normal action finishes at most 1/10 of a task; a Lucky task lasts at most 30 actions, so a Lucky action uses
  // at least (1 - 0.3) / 30 of a slot. n normal and l Lucky actions: 0.03 n >= 0.7 l / 30, XP 10 n + 20 l = 1e6
  const best = base().best; best.skilling.mine = { ...plain, lucky: 0.1 };
  const r = lowerBound(base({ activities: [copper], entries: [cape('mine', 1e6)], best }));
  const n = 1e6 / (10 + 20 * 0.03 * 30 / 0.7);
  near(r.hours, (n + n * 0.03 * 30 / 0.7) * 2 / 3600);
  // rerolls: 1 credit per task and 5 a reroll make 3 x (1 + 1/5) offers per task
  const b = base({ activities: [copper], entries: [cape('mine', 1e6)], best }); b.rules.creditsPerTask.skilling = 1;
  const n2 = 1e6 / (10 + 20 * 0.036 * 30 / 0.64);
  near(lowerBound(b).hours, (n2 + n2 * 0.036 * 30 / 0.64) * 2 / 3600);
});

test('a daily Lucky Stamp gives Lucky tasks with time, even when no offer is ever Lucky', () => {
  // one slot a day = 30 Lucky actions per 24 h: 1.25 an hour. XP an hour: 10 x (1800 - 1.25) + 20 x 1.25
  const b = base({ activities: [copper], entries: [cape('mine', 1e6)] }); b.rules.slotsPerDay = 1;
  near(lowerBound(b).hours, 1e6 / (10 * (1800 - 1.25) + 20 * 1.25));
});

test('a chain of relics takes the tasks of each link in turn; tasks are counted at their smallest size', () => {
  const way = chance => [{ from: { of: 'task', kinds: ['skilling', 'slay'] }, chance }];
  const novice = { id: 'relics/novice', need: { ways: way(0.01) } };
  const adept = { id: 'relics/adept', need: { ways: [{ ...way(0.002)[0], after: ['relics/novice'] }] } };
  // 100 + 500 tasks of at least 10 actions each (copper), 2 s an action
  near(lowerBound(base({ activities: [copper], entries: [novice, adept] })).hours, 600 * 10 * 2 / 3600);
});

test('a pool of drops needs one hit per member', () => {
  const member = id => ({ id, need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance: 0.01, pool: { id: 'tools', weight: 1 } }] } });
  const r = lowerBound(base({ encounters: [{ taskId: 'slime', level: 1, slayXp: 4 }], entries: [member('a'), member('b'), member('c')] }));
  near(r.hours, 300 * 2 * 0.9 / 3600);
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
  assert.deepEqual(lowerBound(b({ entries: [chaos] })).entries.omitted, [{ id: 'raid_chaos/tablet', open: ['run:chaos'] }]);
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
  assert.deepEqual(input.encounters.find(m => m.taskId === 'chaos_furious_slime'), { taskId: 'chaos_furious_slime', level: 110, slayXp: 300 });
  assert.equal(input.xpForLevel(99), G.XP_AT_MAX_LEVEL);
  assert.equal(input.xpForLevel(120), G.XP_AT_EXTENDED_MAX_LEVEL);
  near(input.rules.optionsPerRow, 3.2);
  assert.deepEqual(input.rules.creditsPerTask, { skilling: 2, slay: 1 });
  assert.deepEqual([input.rules.reducer, input.rules.extender, input.rules.chaosTaskRolls], [0.6, 0.6, 2]);
  // the five tiered dungeons: their waves, a corrupted wave and a boss wave; the endless raids have no fixed length
  assert.deepEqual(input.raids, [{ id: 'feeble', waves: 7 }, { id: 'dire', waves: 7 }, { id: 'savage', waves: 8 }, { id: 'fell', waves: 9 }, { id: 'ancient', waves: 10 }]);
  assert.equal(input.best.raidWaveSeconds, 3);
  // every skill of the game is in the ledger
  assert.deepEqual(Object.keys(XP_LEDGER).sort(), logData().skills.map(s => s.id).sort());
});

test('real game: the first floor, what it covers, and that it is not below a cruder floor worked out by hand', { skip }, () => {
  const r = floor(), input = gameBoundInput(game(), logData());
  assert.equal(r.entries.covered.length + r.entries.omitted.length, 2368);
  for (const id of ['capes/mine/trimmed', 'capes/slay/trimmed', 'pets/fish/shiny', 'raid_ancient/dungeon_tablet_t5', 'raid_feeble/enchanted_salve_t1', 'feeble/feeble_acid_slime/feeble_gem', 'skilling_gather/fish/raw_shrimp',
    'task_completion_unlocks/expert_lucky_protractor']) assert.ok(r.entries.covered.includes(id), id + ' is covered');
  for (const id of ['capes/smith/trimmed', 'capes/all_skills/trimmed', 'raid_chaos/chaos_blade', 'chest_t0/enchanted_compass_t0']) {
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
  assert.ok(r.hours < 100000);
});
