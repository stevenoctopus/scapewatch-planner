// The Fortress in the simulator (src/solver/sim/fortress.js): the battle of one run on its clocks. Hand-made waves.
import test from 'node:test';
import assert from 'node:assert/strict';
import { fortressBattle, waveShowing, bagTrip, fortifyXp, fortressOdds } from '../src/solver/sim/fortress.js';
import { newSim } from '../src/solver/sim/play.js';
import { PLAN } from '../src/solver/sim/readings.js';

// a small Fortress: first wave at 10 s, one every 5 s, a round every second; waves of 30 x n health
const G = {
  GAUNTLET_STATS: ['health', 'melee', 'range', 'magic', 'defense'], GAUNTLET_STARTING_STAT: 10,
  GAUNTLET_FIRST_WAVE_DELAY_SEC: 10, GAUNTLET_WAVE_INTERVAL_SEC: 5, GAUNTLET_EXCHANGE_INTERVAL_SEC: 1,
  GAUNTLET_DEF_K: 600, GAUNTLET_DEF_SHIELD_WEIGHT: 1.5, GAUNTLET_STACK_CAP: 3,
  gauntletWaveHealth: n => 30 * n, gauntletWaveAttack: n => 3 * n, gauntletWaveDefense: () => 0,
};
const near = (a, b) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-9), a + ' is not ' + b);
const even = () => [1 / 3, 1 / 3, 1 / 3];
const never = () => ({ seconds: Infinity });

test('the wave showing: none before the first lands, then one more every interval', () => {
  assert.deepEqual([0, 9.9, 10, 14.9, 15, 20].map(t => waveShowing(G, t)), [0, 0, 1, 1, 2, 3]);
});

test('a round every interval while a wave stands: the army hits with its three Forces, the wave hits back lane by lane', () => {
  const cleared = [];
  const r = fortressBattle({ G, trips: [never], lanes: even, onClear: (wave, at) => cleared.push([wave, at]), until: 14 });
  // wave 1 (30 health, attack 3) lands at 10 s and falls in the round at 11 s to 30 Force; it hits back in that
  // round: its lanes of 1 each lose a share 25 / 625 to the shield (10 x 1.5 + 10), round(3 x 0.96) = 3 health
  assert.deepEqual(cleared, [[1, 11]]);
  assert.deepEqual([r.waves, r.health, r.reason, r.seconds], [1, 7, 'time', 14]);
});

test('deposits feed the stats as they come; a health deposit raises the health left as well', () => {
  const trips = [(i, at) => (at === 0 ? { seconds: 4, stat: 'health', points: 40 } : { seconds: Infinity }), (i, at) => ({ seconds: 6, stat: 'melee', points: 20 })];
  const r = fortressBattle({ G, trips, lanes: even, until: 13 });
  // melee is 10 + 20 at 6 s and + 20 more at 12 s; wave 1 falls at 11 s to 50 Force
  assert.deepEqual(r.stats, { health: 50, melee: 50, range: 10, magic: 10, defense: 10 });
  assert.equal(r.health, 50 - 3);
  assert.deepEqual(r.deposits, [40, 40]);
});

test('the army\'s damage is cut by the wave\'s defense, and both hits are rounded', () => {
  const g = { ...G, gauntletWaveHealth: () => 100, gauntletWaveDefense: () => 200 };
  const hits = [];
  fortressBattle({ G: g, trips: [never], lanes: even, onRound: x => hits.push(x), until: 12.5 });
  // 30 Force x (1 - 200 / 800) = 22.5, rounded 23
  assert.deepEqual(hits.map(h => h.army), [23, 23]);
});

test('a wave still standing when the next lands is joined by it: the army hits the oldest, all of them hit back', () => {
  const g = { ...G, gauntletWaveHealth: () => 1000 }, hits = [];
  const r = fortressBattle({ G: g, trips: [(i, at) => (at === 0 ? { seconds: 1, stat: 'health', points: 990 } : { seconds: Infinity })], lanes: even, onRound: x => hits.push(x), until: 17 });
  // 11 to 14 s: wave 1 alone takes 3 a round; wave 2 (attack 6) lands at 15 s before that moment's round and hits
  // as well: round(6 x 0.96) = 6
  assert.deepEqual(hits.map(h => [h.at, h.taken]), [[11, 3], [12, 3], [13, 3], [14, 3], [15, 9], [16, 9], [17, 9]]);
  assert.equal(r.stack, 2);
});

test('the run is over when a wave lands on two that still stand, or when the army\'s health is gone', () => {
  const g = { ...G, gauntletWaveHealth: () => 1e6 };
  const held = fortressBattle({ G: g, trips: [(i, at) => (at === 0 ? { seconds: 1, stat: 'health', points: 1e6 } : { seconds: Infinity })], lanes: even });
  assert.deepEqual([held.reason, held.seconds, held.waves], ['overrun', 20, 0]);
  const weak = fortressBattle({ G: g, trips: [never], lanes: even });
  // 10 health, 3 a round from 11 s: gone at 14 s
  assert.deepEqual([weak.reason, weak.seconds, weak.waves, weak.health], ['wipe', 14, 0, 0]);
});

test('a wave that falls in the round that ends the army is not cleared', () => {
  const g = { ...G, gauntletWaveAttack: () => 30 };
  const r = fortressBattle({ G: g, trips: [never], lanes: even });
  assert.deepEqual([r.reason, r.waves, r.seconds], ['wipe', 0, 11]);
});

test('a deposit made at the very moment of a round counts from the next round', () => {
  const g = { ...G, gauntletWaveHealth: () => 100 }, hits = [];
  fortressBattle({ G: g, trips: [(i, at) => (at === 0 ? { seconds: 11, stat: 'melee', points: 50 } : { seconds: Infinity })], lanes: even, onRound: x => hits.push(x.army), until: 12.5 });
  assert.deepEqual(hits, [30, 80]);
});

// --- a member's bag, its Fortify XP, and a whole run (play.js fortress) ---
const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const GX = { ...G, gauntletDepositValue: t => 2 + t, FORTIFY_XP_BASE: 1, FORTIFY_XP_PER_WAVE: 0.36, FORTIFY_XP_FAIL_FRACTION: 0.25, fortifyCompletionXP: w => w * w };

test('a bag: out to the spot, gathering until the bag is full, to the process spot, every raw processed once, back', () => {
  const trip = bagTrip({ G: GX, tier: 2, stat: 'melee', bag: 3, walk: px => px / 10, legs: { out: 250, between: 100, back: 250 },
    gather: { seconds: 1, success: 0.5 }, process: { seconds: 2, success: 0.5 }, uniform: seq(0.4, 0.6) });
  // 25 s out; five gathers for three raws (a miss after each of the first two); 10 s over; of three raws one is
  // made (the draws go on: miss, hit, miss); 25 s back
  assert.deepEqual(trip.actions, [{ at: 26, success: true }, { at: 27, success: false }, { at: 28, success: true }, { at: 29, success: false }, { at: 30, success: true },
    { at: 42, success: false }, { at: 44, success: true }, { at: 46, success: false }]);
  assert.deepEqual([trip.seconds, trip.made, trip.points, trip.stat], [71, 1, 4, 'melee']);
});

test('a double gather puts a second raw in the bag for one action, while there is room', () => {
  const trip = bagTrip({ G: GX, tier: 0, stat: 'melee', bag: 3, walk: () => 0, legs: { out: 0, between: 0, back: 0 },
    gather: { seconds: 1, success: 1, double: 0.5 }, process: { seconds: 1, success: 1 }, uniform: seq(0.4, 0.6) });
  // the first gather doubles (0.4): two raws; the second does not (0.6): the bag is full after two actions
  assert.deepEqual(trip.actions.map(a => a.at), [1, 2, 3, 4, 5]);
  assert.equal(trip.made, 3);
  const full = bagTrip({ G: GX, tier: 0, stat: 'melee', bag: 1, walk: () => 0, legs: { out: 0, between: 0, back: 0 },
    gather: { seconds: 1, success: 1, double: 1 }, process: { seconds: 1, success: 1 }, uniform: seq(0) });
  assert.equal(full.made, 1); // no room for the second raw
});

test('a bag tells each walk when it starts, counted from the moment the member leaves the centre', () => {
  const starts = [];
  bagTrip({ G: GX, tier: 0, stat: 'melee', bag: 2, walk: (px, at) => { starts.push(at); return px / 10; }, legs: { out: 250, between: 100, back: 250 },
    gather: { seconds: 1, success: 1 }, process: { seconds: 2, success: 1 }, uniform: seq(0) });
  assert.deepEqual(starts, [0, 27, 41]);
});

test('Fortify XP of a bag: each action by the wave showing when it is done, a quarter for a fail, only what is done by then', () => {
  const actions = [{ at: 9, success: true }, { at: 16, success: true }, { at: 21, success: false }, { at: 30, success: true }];
  // wave 0 counts as 1: 1.36; wave 2: 1.72; wave 3, failed: 2.08 / 4; the last is not done by 25 s
  assert.ok(Math.abs(fortifyXp(GX, actions, 0, 25) - (1.36 + 1.72 + 0.52)) < 1e-9);
  assert.ok(Math.abs(fortifyXp(GX, actions, 5, Infinity) - (1.36 + 2.08 + 2.44 / 4 + 3.16)) < 1e-9); // the bag left at 5 s
});

const node = (id, x, y, acts) => ({ id, type: 'gauntlet', position: { x, y }, activities: acts.map(([skill, tier, levelRequired]) => ({ skill, tier, activityId: skill + tier, levelRequired })) });
const fortNodes = [
  { id: 'gauntlet_raid', type: 'raid', position: { x: 0, y: 0 }, activities: [] },
  node('gauntlet_fish', 30, 0, [['fish', 0, 1], ['fish', 1, 3]]), node('gauntlet_cook', 30, 40, [['cook', 0, 1], ['cook', 1, 3]]),
  node('gauntlet_mine', -30, 0, [['mine', 0, 1], ['mine', 1, 3]]), node('gauntlet_smith', -30, -40, [['smith', 0, 1], ['smith', 1, 2]]),
];
const GF = { ...GX, XP_HARD_CAP: 1e9, LIFE_STARTING_XP: 0, SHARD_SETS: [], STARTING_REROLL_CREDITS: 0, maxLevelFor: () => 5, collectionUnlockLuckXp: () => 0,
  GAUNTLET_HASTE: 10, GAUNTLET_CLONE_MOVE_MULT: 0.9, GAUNTLET_CENTER_NODE_ID: 'gauntlet_raid', INVENTORY_SLOTS: 2, SATCHEL_SLOTS_PER: 4, RESPAWN_NODE_ID: 'gauntlet_raid',
  GAUNTLET_ROLES: { fish: { gatherSkill: 'fish', processSkill: 'cook', stat: 'health', gatherNodeId: 'gauntlet_fish', processNodeId: 'gauntlet_cook' },
    mine: { gatherSkill: 'mine', processSkill: 'smith', stat: 'melee', gatherNodeId: 'gauntlet_mine', processNodeId: 'gauntlet_smith' } },
  gauntletWaveLanes: () => [1 / 3, 1 / 3, 1 / 3], GAUNTLET_RARE_TIER_KEYS: ['t1'], GAUNTLET_CLONE_CONTRIB_PENALTY: 0.05, GAUNTLET_LOOT_MIN_CONTRIB: 0.05, GAUNTLET_LOOT_SECTION_WAVES: 2, GAUNTLET_LOOT_TIER_ORDER: ['feeble'] };
const fortRun = { of: 'run', raid: 'gauntlet' };
const fortEntries = [
  { id: 'banner', section: 'fortress', itemId: 'banner', need: { ways: [{ from: fortRun, feat: { wave: 2 }, chance: 1 }] } },
  { id: 'ledger', section: 'fortress', itemId: 'ledger', need: { ways: [{ from: fortRun, feat: { deposits: 4 }, chance: 1 }] } },
  { id: 'big ledger', section: 'fortress', itemId: 'big_ledger', need: { ways: [{ from: fortRun, feat: { deposits: 5 }, chance: 1 }] } },
  { id: 'beacon', section: 'fortress', itemId: 'beacon', need: { ways: [{ from: { of: 'wave', raid: 'gauntlet', band: 't1' }, chance: 0.5, minShare: 0.05 }] } },
];
const makeFort = ({ uniform = seq(0.9), levels = {}, G = GF } = {}) => {
  const d = { skills: null, unlocks: {}, collections: {}, itemsData: {}, nodesData: fortNodes, pathsData: {}, activePotions: { movement: [] },
    actionDurationFor: () => 5, successChanceFor: () => 1, doubleGatherOrSaveFor: () => 0, getSkillXpBonus: () => 0, getTotalLevel: () => 1 };
  const sim = newSim({ G, d, skills: ['fish', 'cook', 'mine', 'smith', 'fortify', 'life', 'luck', 'vigor'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map(),
    entries: fortEntries, uniform, speed: () => ({ base: 10, bonus: 0 }), raids: [{ id: 'gauntlet', kind: 'skilling', endless: true }, { id: 'feeble', dropTable: { common: [{ itemId: 'ore', maxQuantity: 50 }] } }],
    readings: { ...PLAN, 'fortress.walk': { stretch: 1 } } });
  for (const [skill, level] of Object.entries(levels)) sim.account.skills[skill].level = level;
  return sim;
};

test('a Fortress run: five members on their bags, the battle, Fortify XP at each deposit and at the end, the run\'s milestones', () => {
  const sim = makeFort();
  const r = sim.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] });
  // the host's bag: 3 s out, two gathers of 0.5 s, 4 s over, two processes, 5 s back: 4 Melee at 14 s, 28 s, ...
  // a clone walks at nine tenths of that: its bags come at 15.33 s
  // wave 1 falls at 11 s (3 health lost), wave 2 at 17 s (6 and 6 lost), wave 3 ends the army at 21 s
  assert.deepEqual([r.seconds, r.waves, r.reason, r.deposits], [21, 2, 'wipe', 4]);
  assert.ok(Math.abs(r.share - 4 / 20 * 0.8) < 1e-12); // each of the four clones takes a twentieth off the host's share
  assert.equal(sim.clock, 21);
  // Fortify XP: the first bag's four actions at wave 0 (5.44), the two gathers of the second bag at wave 2
  // (3.44, paid when the run ends), and 2 x 2 for the waves survived; nothing is rounded (xp.rounding)
  assert.ok(Math.abs(sim.account.skills.fortify.xp - (5.44 + 3.44 + 4)) < 1e-9, 'Fortify XP ' + sim.account.skills.fortify.xp);
  assert.deepEqual(r.entries.sort(), ['banner', 'ledger']);
  // two waves survived are one section: one common of the first dungeon's table
  assert.deepEqual([r.commons, sim.items.get('ore')], [['ore'], 1]);
});

test('the host changes its role at a turn-in (`swaps`: [{ at: seconds, to: role }]): the first bag it sets out on from then is the new role\'s, at that role\'s tier, from the centre as any bag', () => {
  // an army that stands (every wave falls in its first round), left at 30 s: the host's bags come in at 14 s and 28 s
  const strong = { ...GF, GAUNTLET_STARTING_STAT: 1000 }, clones = ['fish', 'fish', 'mine', 'mine'];
  const fort = () => makeFort({ G: strong, levels: { fish: 3, cook: 3 } });
  // asked for at 10 s, with a bag under way: that bag is finished as it is (a mine bag at tier 0, two bars of 2),
  // and the bag set out on at 14 s is a fish bag at tier 1 (two of 3), 14 s as well: nothing is lost to the change
  const r = fort().fortress({ you: 'mine', swaps: [{ at: 10, to: 'fish' }], clones, until: 30 });
  assert.deepEqual([r.seconds, r.reason, r.deposits], [30, 'time', 4 + 6]);
  assert.deepEqual(r.tiers, { fish: 1, mine: 0 });
  // changes in a row: the last one due when a bag is set out on counts (back to mine by 14 s: two mine bags)
  assert.equal(fort().fortress({ you: 'mine', swaps: [{ at: 10, to: 'fish' }, { at: 14, to: 'mine' }], clones, until: 30 }).deposits, 8);
  // a change due after the last bag is set out on changes nothing, and none is the host of one role
  const one = fort().fortress({ you: 'mine', clones, until: 30 });
  assert.deepEqual(fort().fortress({ you: 'mine', swaps: [], clones, until: 30 }), one);
  assert.equal(fort().fortress({ you: 'mine', swaps: [{ at: 29, to: 'fish' }], clones, until: 30 }).deposits, one.deposits);
  assert.throws(() => fort().fortress({ you: 'mine', swaps: [{ at: 10, to: 'farm' }], clones, until: 30 }), /no Fortress role farm/);
});

test('each cleared wave rolls the open bands for a member with over a twentieth of the deposits', () => {
  const lucky = makeFort({ uniform: seq(0.1) });
  // wave 1 falls at 11 s, before anything is deposited: no roll; wave 2 falls at 17 s with the host at 4 of 20
  assert.deepEqual(lucky.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] }).entries.sort(), ['banner', 'beacon', 'ledger']);
});

test('a host whose share, less the clones\' cut, is not over a twentieth gets no rare roll; the common has no such gate', () => {
  const sim = makeFort({ uniform: seq(0.1), G: { ...GF, GAUNTLET_CLONE_CONTRIB_PENALTY: 0.2 } }); // 4 of 20, a fifth of it left
  const r = sim.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] });
  assert.deepEqual([r.entries.sort(), r.commons, sim.items.get('ore')], [['banner', 'ledger'], ['ore'], 1]);
});

test('the host\'s movement potion speeds every walk and loses charges only for the px walked once its wave has landed', () => {
  const potion = { GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE: 2, MOVEMENT_POTION_LOOKUP: { swift: { speedMultiplier: 0.5 } } };
  const run = until => {
    const sim = makeFort({ G: { ...GF, ...potion } });
    sim.d.activePotions.movement = [{ potionId: 'swift', yardsRemaining: 1000 }];
    const r = sim.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'], until });
    return [r.seconds, r.deposits, sim.d.activePotions.movement[0].yardsRemaining];
  };
  // at 15 px a second: 30 px out, two gathers, 40 px over, two processes, 50 px back: the first bag is in at 10 s
  // and no charge is lost, wave 2 lands at 15 s. The second bag walks over from 13 s: 30 px before 15 s, 10 px after
  near(run(16), [16, 4, 990]);
  near(run(15.3), [15.3, 4, 1000 - 0.3 * 15]); // stopped 0.3 s into the px that drain: only those are gone
  near(run(14), [14, 4, 1000]);
});

test('the gather skill\'s double gather chance counts in the Fortress; the process skill saves nothing', () => {
  const sim = makeFort();
  sim.d.doubleGatherOrSaveFor = skill => (skill === 'mine' || skill === 'smith' ? 1 : 0);
  const r = sim.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'], until: 13.9 });
  // one gather fills the bag of two: the host's bag is in half a second sooner, at 13.5 s, with its 4 points
  assert.equal(r.deposits, 4);
});

test('a role is played at the highest tier both of its skills reach; unknown roles and a short party are refused', () => {
  const sim = makeFort({ levels: { mine: 3, smith: 2 } });
  const r = sim.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] });
  assert.equal(r.tiers.mine, 1); // mine 3 and smith 2 both reach tier 1: 3 points an item
  assert.equal(makeFort({ levels: { mine: 3 } }).fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] }).tiers.mine, 0);
  assert.throws(() => makeFort().fortress({ you: 'farm', clones: ['fish', 'fish', 'mine', 'mine'] }), /no Fortress role farm/);
  assert.throws(() => makeFort().fortress({ you: 'mine', clones: ['fish'] }), /four clones/);
});

test('a dry Fortress run: what the run would be on the caller\'s luck, with nothing paid, rolled or kept', () => {
  // (a potion that speeds nothing and would lose charges from the first wave on: it is there to be seen untouched)
  const dry = makeFort({ uniform: seq(0.1), G: { ...GF, GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE: 1, MOVEMENT_POTION_LOOKUP: { swift: { speedMultiplier: 0 } } } });
  dry.d.activePotions.movement = [{ potionId: 'swift', yardsRemaining: 1000 }];
  const r = dry.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'], dry: { uniform: seq(0.9) } });
  assert.deepEqual([r.seconds, r.waves, r.reason, r.deposits], [21, 2, 'wipe', 4]);
  // the waves cleared, each with the host's share when it fell, and the Fortify XP the run would pay
  assert.deepEqual(r.clears.map(c => c.wave), [1, 2]);
  near(r.clears.map(c => c.share), [0, 4 / 20 * 0.8]);
  assert.ok(Math.abs(r.xp - (5.44 + 3.44 + 4)) < 1e-9, 'Fortify XP ' + r.xp);
  assert.deepEqual([r.entries, r.commons], [[], []]);
  // nothing happened to the account
  assert.deepEqual([dry.clock, dry.account.skills.fortify.xp, dry.items.get('ore') || 0, dry.d.activePotions.movement[0].yardsRemaining], [0, 0, 0, 1000]);
  // and its own luck is as it was: the run played for real is the lucky one
  assert.deepEqual(dry.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] }).entries.sort(), ['banner', 'beacon', 'ledger']);
});

test('a Fortress run asks the game for a role\'s action times and chances once while the account stays as it is, from run to run, and again after a level', () => {
  const dry = makeFort({ uniform: seq(0.1) });
  let asked = 0;
  dry.d.actionDurationFor = () => { asked++; return 5; };
  const party = { you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] };
  const r = dry.fortress({ ...party, dry: { uniform: seq(0.9) } });
  assert.deepEqual([r.seconds, r.waves, r.deposits], [21, 2, 4]); // (several bags by each member)
  assert.equal(asked, 4); // two roles, each a gather and a process skill
  // the next run of the account as it was asks nothing more: the roles are kept from run to run
  asked = 0;
  dry.fortress({ ...party, dry: { uniform: seq(0.9) } });
  assert.equal(asked, 0);
  // a run for real pays Fortify XP on the way, and a level gained there has the roles read again
  asked = 0;
  dry.account.skills.fortify.xp = 25; // (level 2 at 30: the first bag turned in)
  const real = dry.fortress(party);
  assert.deepEqual([dry.account.skills.fortify.level, real.waves], [2, 2]);
  assert.equal(asked, 4);
});

test('the odds of a Fortress party: dry runs on a luck of their own, the account and its luck left as they were', () => {
  const sim = makeFort({ uniform: seq(0.1) });
  sim.d.successChanceFor = () => 0.5; // actions fail by the luck of each run
  const party = { you: 'mine', clones: ['fish', 'fish', 'mine', 'mine'] };
  const o = fortressOdds(sim, party, { runs: 6, seed: 3 });
  assert.equal(o.runs.length, 6);
  assert.ok(new Set(o.runs.map(r => r.seconds + '/' + r.deposits)).size > 1, 'the runs differ by their luck');
  near([o.seconds, o.xp], [o.runs.reduce((t, r) => t + r.seconds, 0) / 6, o.runs.reduce((t, r) => t + r.xp, 0) / 6]);
  assert.ok(o.runs.every(r => r.clears.length === r.waves));
  assert.deepEqual(fortressOdds(sim, party, { runs: 6, seed: 3 }), o); // the same seed, the same runs
  assert.deepEqual([sim.clock, sim.account.skills.fortify.xp], [0, 0]);
  sim.d.successChanceFor = () => 1;
  assert.deepEqual(sim.fortress(party).entries.sort(), ['banner', 'beacon', 'ledger']); // its own luck is still at its start
});

test('the Fortress roles open to an account, each with the tier it would be played at', () => {
  assert.deepEqual(makeFort({ levels: { mine: 3, smith: 2 } }).fortressRoles(), { fish: 0, mine: 1 });
  // a role whose spots the map does not have, or whose skills reach no tier together, is not open
  const sim = makeFort({ G: { ...GF, GAUNTLET_ROLES: { ...GF.GAUNTLET_ROLES, farm: { gatherSkill: 'fish', processSkill: 'cook', stat: 'defense', gatherNodeId: 'gauntlet_farm', processNodeId: 'gauntlet_brew' } } } });
  assert.deepEqual(sim.fortressRoles(), { fish: 0, mine: 0 });
});
