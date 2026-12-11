// Raids in the simulator (src/solver/sim/raid.js): one wave fought by a party, the gap between waves, and the
// corruption of a wave's slots. Hand-made parties and mobs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { raidWave, waveGap, slotGrowth } from '../src/solver/sim/raid.js';
import { newSim } from '../src/solver/sim/play.js';
import { fightSheet, raidOdds, raidRuns } from '../src/solver/sim/fight.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';
import { seq, G as FG, SKILLS, client, scripted } from './solver/fights.js';

const G = { SPIRIT_DRAIN_PER_ATTACK: 2, SPIRIT_DRAIN_PER_HIT_TAKEN: 1, RAID_WAVE_RESPAWN_BASE: 10, RAID_WAVE_RESPAWN_MIN: 3, RAID_CLONE_RESPAWN_PENALTY: 1 };
const member = (over = {}) => ({ hp: 20, spirit: 10, interval: 3, ...over });
const first = () => 0; // always the first of those still standing

test('a party fights a wave together: each member attacks on its own clock, the wave ends with its last mob', () => {
  const party = [member(), member({ interval: 4 })], mobs = [{ hp: 10, interval: 100 }, { hp: 6, interval: 100 }];
  const r = raidWave({ G, party, mobs, strike: () => 4, struck: () => 0, pick: first });
  // 3 s: 4 on mob 0; 4 s: 4; 6 s: 4, mob 0 is dead (the last blow counts for the 2 HP it took); 8 s and 9 s: mob 1
  assert.equal(r.seconds, 9);
  assert.equal(r.cleared, true);
  assert.deepEqual(r.blows, [
    { by: 0, mob: 0, damage: 4, at: 3 }, { by: 1, mob: 0, damage: 4, at: 4 }, { by: 0, mob: 0, damage: 2, at: 6, kill: true },
    { by: 1, mob: 1, damage: 4, at: 8 }, { by: 0, mob: 1, damage: 2, at: 9, kill: true }]);
  assert.deepEqual(party.map(m => m.spirit), [4, 6]); // 2 an attack
});

test('each attack picks its target among those still standing, on both sides', () => {
  const asked = [], picks = [1, 0, 0];
  const party = [member(), member({ interval: 5 })], mobs = [{ hp: 3, interval: 4 }, { hp: 3, interval: 100 }];
  const hit = [];
  const r = raidWave({ G, party, mobs, pick: n => { asked.push(n); return picks.shift(); },
    strike: (i, j) => { hit.push('p' + i + '>m' + j); return 3; }, struck: (j, i) => { hit.push('m' + j + '>p' + i); return 1; } });
  // 3 s: member 0 picks mob 1 of two and kills it; 4 s: mob 0 picks member 0; 5 s: member 1 has one mob left
  assert.deepEqual(hit, ['p0>m1', 'm0>p0', 'p1>m0']);
  assert.deepEqual(asked, [2, 2, 1]);
  assert.equal(r.seconds, 5);
  assert.equal(party[0].hp, 19);
  assert.equal(party[0].spirit, 10 - 2 - 1); // an attack made, a damaging hit taken
});

test('on the same moment the mobs strike first; a member out of HP attacks no more; the party can wipe', () => {
  const party = [member({ hp: 5 }), member({ hp: 5, interval: 7 })], mobs = [{ hp: 100, interval: 3 }];
  const blows = [];
  const r = raidWave({ G, party, mobs, pick: first, strike: i => { blows.push(i); return 1; }, struck: () => 5 });
  // 3 s: the mob kills member 0 before its own attack of that moment; 6 s: it kills member 1 before 7 s
  assert.deepEqual(blows, []);
  assert.equal(r.wiped, true);
  assert.equal(r.cleared, false);
  assert.equal(r.seconds, 6);
  assert.deepEqual(party.map(m => [m.hp, !!m.dead]), [[0, true], [0, true]]);
});

test('a boss swings several times in one attack, each swing at another member while there is one', () => {
  const party = [member(), member(), member()], mobs = [{ hp: 100, interval: 2.5, swings: 3 }];
  const swings = [], asked = [];
  raidWave({ G, party, mobs, pick: n => { asked.push(n); return 0; }, strike: () => 100, struck: (j, i, spirit, k) => { swings.push([i, k]); return k === 0 ? 4 : 0; } });
  assert.deepEqual(swings, [[0, 0], [1, 1], [2, 2]]);
  assert.deepEqual(asked, [3, 2, 1, 1]); // three swings, then member 0's attack on the one mob
  assert.equal(party[0].hp, 16);
  assert.equal(party[0].spirit, 10 - 1 - 2); // one damaging swing taken, then its own attack at 3 s ends the wave
  // two members left for three swings: the third swing picks among both again
  const two = [member(), member()], again = [];
  raidWave({ G, party: two, mobs, pick: () => 0, strike: () => 100, struck: (j, i) => { again.push(i); return 0; } });
  assert.deepEqual(again, [0, 1, 0]);
});

test('a member\'s strike is told its target\'s HP and may heal the member, splash every other mob and shorten the wait to its next attack', () => {
  const seen = [], kills = [];
  const party = [member({ hp: 15 })], mobs = [{ hp: 10, interval: 100 }, { hp: 3, interval: 100 }, { hp: 9, interval: 100 }];
  const r = raidWave({ G, party, mobs, struck: () => 0, pick: first, maxHp: 20, onKill: (i, j) => kills.push(j),
    strike: (i, j, spirit, target) => { seen.push([j, target.hp, target.maxHp]); target.heal = 4; target.splash = 3; target.next = 0.5; return 4; } });
  // 3 s: 4 on mob 0 (of 10), 3 on each other: mob 1 dies of it; 4.5 s: mob 0 at 6 takes 4, mob 2 at 6 takes 3; 6 s: mob 0
  // dies, mob 2 dies of the splash
  assert.deepEqual(seen, [[0, 10, 10], [0, 6, 10], [0, 2, 10]]);
  assert.deepEqual(r.blows, [
    { by: 0, mob: 0, damage: 4, at: 3 }, { by: 0, mob: 1, damage: 3, at: 3, splash: true, kill: true }, { by: 0, mob: 2, damage: 3, at: 3, splash: true },
    { by: 0, mob: 0, damage: 4, at: 4.5 }, { by: 0, mob: 2, damage: 3, at: 4.5, splash: true },
    { by: 0, mob: 0, damage: 2, at: 6, kill: true }, { by: 0, mob: 2, damage: 3, at: 6, splash: true, kill: true }]);
  assert.deepEqual([r.seconds, r.cleared, kills, party[0].hp], [6, true, [1, 0, 2], 20]); // healed 4 a strike, up to the 20 it can hold
});

test('a member with a resurrect survives one killing blow a run: it is left with its share of its max HP and every other member standing is healed', () => {
  // (the Nomad and Strider Wraps, as their text says)
  const party = [member({ hp: 5, maxHp: 20, rise: { hpPct: 0.5, allyHealPct: 0.25 } }), member({ hp: 8, maxHp: 22 }), member({ hp: 0, dead: true, maxHp: 20 })];
  const r = raidWave({ G, party, mobs: [{ hp: 100, interval: 3 }], pick: first, strike: () => 1, struck: () => 9 });
  // 3 s: the blow would kill member 0: it stands at 10 of 20 and member 1 gets 5 of its 22 (the member out of HP gets
  // nothing); 6 s: 1 HP; 9 s: the second killing blow is the end of it; 12 s, 15 s: member 1 from 13 to 4 to 0
  assert.deepEqual([party[0].risen, party[0].died, party[0].dead, party[2].hp], [true, 1, true, 0]);
  assert.deepEqual([r.wiped, r.seconds, r.risen], [true, 15, 1]);
  // a member that rose in an earlier wave of the run does not rise again
  const again = [member({ hp: 5, maxHp: 20, rise: { hpPct: 1, allyHealPct: 0.5 }, risen: true })];
  assert.equal(raidWave({ G, party: again, mobs: [{ hp: 100, interval: 3 }], pick: first, strike: () => 1, struck: () => 9 }).seconds, 3);
  // the heal fills no member over its max HP
  const full = [member({ hp: 5, maxHp: 20, rise: { hpPct: 1, allyHealPct: 0.5 } }), member({ hp: 18, maxHp: 20 })];
  raidWave({ G, party: full, mobs: [{ hp: 2, interval: 2 }], pick: first, strike: () => 1, struck: () => 9 });
  assert.deepEqual(full.map(m => m.hp), [20, 20]);
});

test('a member that aims picks its own target among the mobs standing; a strike that taunts draws every mob\'s next attack on its member', () => {
  const struck = [], hits = [];
  const party = [member({ interval: 2 }), member({ interval: 100 })], mobs = [{ hp: 9, interval: 3 }, { hp: 4, interval: 3 }, { hp: 6, interval: 5 }];
  const r = raidWave({ G, party, mobs, pick: n => n - 1, struck: (j, i, spirit, k, how) => { struck.push([j, i, !!(how && how.taunted)]); return 0; },
    aim: (i, list) => (i === 0 ? list.reduce((a, b) => (b.hp < a.hp ? b : a)).mob : null), // member 0: the mob with the least HP
    strike: (i, j, spirit, target) => { hits.push([i, j]); if (hits.length === 1) target.taunt = true; return 2; } });
  // member 0 at 2, 4, 6, ...: mob 1 (4 HP) twice, then mob 2 (6) three times, then mob 0 (9) five times: 20 s
  assert.deepEqual(hits.map(h => h[1]), [1, 1, 2, 2, 2, 0, 0, 0, 0, 0]);
  assert.equal(r.seconds, 20);
  // taunted at 2 s: the next attack of every mob then standing is on member 0 and told so; after it they pick again (the last standing)
  assert.deepEqual(struck.slice(0, 6), [[0, 0, true], [1, 0, true], [2, 0, true], [0, 1, false], [0, 1, false], [2, 1, false]]);
});

test('a strike is told how many other mobs stand and is handed each mob\'s own marks; a sunder marks every mob standing once, a delay makes the target\'s next attack wait', () => {
  const seen = [], struck = [];
  const party = [member({ interval: 2 })], mobs = [{ hp: 5, interval: 3 }, { hp: 4, interval: 3 }, { hp: 9, interval: 100 }];
  const r = raidWave({ G, party, mobs, pick: first, struck: j => { struck.push(j); return 0; },
    strike: (i, j, spirit, target) => {
      seen.push([j, target.others, { ...target.foe }]);
      if (seen.length === 1) { target.sunder = 0.2; target.delay = 0.5; }
      if (seen.length === 3) target.sunder = 0.35; // a second sunder leaves the first mark as it is
      target.foe.struck = (target.foe.struck || 0) + 1;
      return 3;
    } });
  // member at 2, 4, ...: mob 0 twice (5 HP), mob 1 twice, mob 2 three times
  assert.deepEqual(seen.map(x => [x[0], x[1]]), [[0, 2], [0, 2], [1, 1], [1, 1], [2, 0], [2, 0], [2, 0]]);
  // the marks are each mob's own and stay for the wave: all three carry the first sunder
  assert.deepEqual(seen.map(x => x[2]), [{}, { sundered: 0.2, struck: 1 }, { sundered: 0.2 }, { sundered: 0.2, struck: 1 }, { sundered: 0.2 }, { sundered: 0.2, struck: 1 }, { sundered: 0.2, struck: 2 }]);
  // mob 0's first attack waits half an interval more (4.5 s: after the member's second strike has killed it at 4 s); mob 1 attacks at 3 and 6 s
  assert.deepEqual(struck, [1, 1]);
  assert.equal(r.cleared, true);
});

test('a strike\'s arcs go one after another to mobs the cast has not struck yet, while there is one', () => {
  const party = [member({ interval: 2 })], mobs = [{ hp: 20, interval: 100 }, { hp: 20, interval: 100 }, { hp: 20, interval: 100 }];
  let n = 0;
  const r = raidWave({ G, party, mobs, pick: first, struck: () => 0,
    strike: (i, j, spirit, target) => { n++; if (n === 1) target.arcs = [7, 6, 5]; return 20; } });
  // the first cast kills mob 0 and arcs 7 to mob 1 and 6 to mob 2; the third arc finds no mob the cast has not struck
  assert.deepEqual(r.blows.slice(0, 3).map(b => [b.mob, b.damage, !!b.splash]), [[0, 20, false], [1, 7, true], [2, 6, true]]);
  assert.equal(r.blows.length, 5);
});

test('a member with Vengeance survives a blow that would kill at 1 HP and its heal, the blow goes back to the mob as the member\'s own, and it serves again only after its cooldown on the run\'s clock', () => {
  const party = [member({ hp: 10, maxHp: 30, interval: 100, venge: { seconds: 5, healPct: 0.2 } })], kills = [];
  const r = raidWave({ G, party, mobs: [{ hp: 20, interval: 2 }], pick: first, strike: () => 0, struck: () => 12, clock: 50, onKill: (i, j) => kills.push([i, j]) });
  // 12 at 2 s would kill: survived at 1 + 6 = 7 HP, the mob takes 12; at 4 s the cooldown (until 57) still runs: out
  assert.deepEqual([r.wiped, r.seconds, party[0].vengeReady], [true, 4, 57]);
  assert.deepEqual(r.blows.map(b => [b.by, b.mob, b.damage]), [[0, 0, 12]]);
  // with a cooldown that is over by the next blow, the second blow goes back too and that is the mob's end
  const again = [member({ hp: 10, maxHp: 30, interval: 100, venge: { seconds: 1, healPct: 0.2 } })];
  const w = raidWave({ G, party: again, mobs: [{ hp: 20, interval: 2 }], pick: first, strike: () => 0, struck: () => 12, onKill: (i, j) => kills.push([i, j]) });
  assert.deepEqual([w.cleared, w.seconds, again[0].hp, kills], [true, 4, 7, [[0, 0]]]);
  // Vengeance comes before a resurrect: the resurrect is still unused after the first blow
  const both = [member({ hp: 10, maxHp: 30, interval: 100, venge: { seconds: 100, healPct: 0 }, rise: { hpPct: 0.5 } })];
  raidWave({ G, party: both, mobs: [{ hp: 100, interval: 2 }], pick: first, strike: () => 0, struck: () => 12 });
  assert.deepEqual([both[0].risen, both[0].died], [true, 1]);
});

test('spirit is spent before an attack is resolved; a kill is told to the caller', () => {
  const party = [member({ spirit: 3 })], mobs = [{ hp: 9, interval: 100 }];
  const with_ = [], kills = [];
  raidWave({ G, party, mobs, pick: first, strike: (i, j, spirit) => { with_.push(spirit); return 3; }, struck: () => 0,
    onKill: (i, j) => { kills.push([i, j, party[i].spirit]); party[i].spirit += 3; } });
  assert.deepEqual(with_, [true, false, false]); // 3 -> 1 -> 0 -> 0
  assert.deepEqual(kills, [[0, 0, 0]]);
  assert.equal(party[0].spirit, 3);
});

test('every member eats on its own cooldown, from the moment its HP is low enough', () => {
  // the mob hits every 2 s: member 0, member 1, member 0; member 0 ends the wave at 6.5 s
  const party = [member({ interval: 6.5, biteReady: 0 }), member({ interval: 100, biteReady: 104 })], mobs = [{ hp: 100, interval: 2 }];
  const bites = [], targets = [0, 1, 0];
  const food = { cooldown: 5, wants: m => m.hp <= 15, take: m => { bites.push(party.indexOf(m)); m.hp += 4; return 4; } };
  const r = raidWave({ G, party, mobs, clock: 100, food, pick: n => (n === 2 ? targets.shift() : 0), strike: () => 100, struck: () => 6 });
  // 2 s: member 0 is hit (14) and bites at once (18), ready again at 107; 4 s: member 1 is hit (14) and was ready
  // at 104; 6 s: member 0 is hit (12): its next bite would be at 7 s
  assert.deepEqual(bites, [0, 1]);
  assert.equal(r.bites, 2);
  assert.equal(r.seconds, 6.5);
  assert.deepEqual(party.map(m => [m.hp, m.biteReady]), [[12, 107], [18, 109]]);
});

test('the gap between waves: 10 s less the party\'s respawn cuts, a clone one second less than its host, 3 s at least', () => {
  assert.equal(waveGap(G, 0, 4), 14); // no perks: each clone adds a second
  assert.equal(waveGap(G, 1, 4), 9);
  assert.equal(waveGap(G, 2, 4), 4);
  assert.equal(waveGap(G, 3, 4), 3);
  assert.equal(waveGap(G, 0, 0), 10);
});

test('a corrupted wave raises its outer slots by a quarter and its centre by a half; a boss wave leaves the boss alone', () => {
  assert.deepEqual(slotGrowth('corrupted', 5, 1.25), [1.25, 1.25, 1.5, 1.25, 1.25]);
  assert.deepEqual(slotGrowth('boss', 5, 1.25), [1.25, 1.5, 0, 1.5, 1.25]);
  assert.deepEqual(slotGrowth('plain', 5, 1.25), [0, 0, 0, 0, 0]);
});

// --- a whole dungeon run (src/solver/sim/play.js raid) on a small hand-made game ---
const GR = { ...FG, RAID_DELVE_XP_TIER_MULT: { feeble: 0.5 }, RAID_DELVE_COMPLETION_XP: { feeble: 100 },
  RAID_WAVE_RESPAWN_BASE: 10, RAID_WAVE_RESPAWN_MIN: 3, RAID_CLONE_RESPAWN_PENALTY: 1 };
const slime = { life: 5, attackStyle: 'crush', attackSpeed: 10, slayLevel: 1 };
const warden = { life: 20, attackStyle: 'crush', attackSpeed: 9, slayLevel: 1, isBoss: true, bossSwings: 3 };
const dungeon = { id: 'feeble', tier: 1, slayLevelRequired: 2, waves: [['slime', 'slime']], corruptedWave: ['slime', 'slime', 'slime'], bossWave: ['slime', 'warden', 'slime'],
  dropTable: { common: [{ itemId: 'raw_shrimp', maxQuantity: 50 }, { itemId: 'copper_ore', maxQuantity: 50 }] } };
const run = { of: 'run', raid: 'feeble' };
const logEntries = [
  { id: 'raid_feeble/rare/salve', need: { ways: [{ from: run, chance: 0.01, minShare: 0.05 }] } },
  { id: 'raid_feeble/milestone/glyph', need: { ways: [{ from: run, feat: { underMs: 50000 }, chance: 1 }] } },
  { id: 'raid_feeble/milestone/tablet', need: { ways: [{ from: run, count: 2, chance: 1 }] } },
];
const makeRaid = ({ uniform = seq(0.999), blows = [], mobBlows = [], d = client(), slay = 2, passive = null } = {}) => {
  const modules = scripted(blows, mobBlows);
  if (passive) modules.SpecialEffects.getPassive = passive;
  const sim = newSim({ G: GR, d, skills: [...SKILLS, 'delve'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map(), entries: logEntries, uniform,
    modules, encounters: [], mobTypes: { slime, warden }, raids: [dungeon, { id: 'chaos', endless: true, waves: [] }],
    tooltips: { _computeHealBonus: () => 0, _computeFoodHealMult: () => 1, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 } });
  sim.account.skills.slay.level = slay;
  return sim;
};
const tens = n => Array(n).fill(10);

test('a dungeon run: the host and four clones through the waves, the corrupted wave and the boss wave, with the gap between them', () => {
  const sim = makeRaid({ blows: tens(40) });
  const r = sim.raid('feeble');
  // every attack takes the last mob standing, 10 a blow, five members every 3 s
  // wave 1: two slimes of 10 HP: 3 s. Then 14 s (10 s, and a second for each clone).
  // corrupted wave: 14, 16 and 14 HP: five blows at 3 s, the host's again at 6 s. Then 14 s.
  // boss wave: 16 HP, the warden's 40 HP, 16 HP: 6 s.
  assert.equal(r.seconds, 3 + 14 + 6 + 14 + 6);
  assert.equal(sim.clock, 43);
  assert.deepEqual([r.completed, r.wiped, r.waves], [true, false, 3]);
  // the host's blows counted for 10, then 10 and 4, then 10 and 10: half of each as Delve XP, and 100 for the clear
  assert.equal(r.damage, 44);
  assert.ok(Math.abs(r.share - 44 / 136) < 1e-12);
  assert.equal(sim.account.skills.delve.xp, 5 + 5 + 2 + 5 + 5 + 100);
  assert.deepEqual(r.entries, ['raid_feeble/milestone/glyph']); // under 50 s; no luck with the rare at 0.999
  // one common, one of it at least (how many more is the server's)
  assert.equal(sim.items.get('copper_ore'), 1);
});

test('a dry run of a dungeon tells what a run would be and leaves the account as it was: clock, XP, food, potions, log and luck', () => {
  const d = client();
  d.activePotions.melee.push({ potionId: 'skirmish_t0', attacksRemaining: 3 });
  // (a party that misses two attacks in three, so the mobs get theirs in: a blow of 12 puts a member of 20 HP under
  // the eating threshold. A run starts at full HP wherever the host stands, raid.instance)
  const slowBlows = n => Array.from({ length: n }, (_, i) => (i % 3 ? 0 : 10)), hard = () => Array(5000).fill(12);
  const sim = makeRaid({ d, blows: slowBlows(6000), mobBlows: hard(), uniform: seq(0.999, 0.999, 0.999, 0.2) });
  sim.items.set('shrimp', 10);
  sim.vitals.hp = 10;
  const own = seq(0.5);
  const dry = sim.raid('feeble', { dry: { uniform: own } });
  assert.deepEqual([dry.completed, dry.waves], [true, 3]);
  assert.ok(dry.bites > 0);
  // what the run used up of what the account holds (food, ammo), for whoever prices a run
  assert.deepEqual(dry.used, { shrimp: dry.bites });
  // and the potion charges it spent, by queue: the three attacks the potion had left; with a potion that does not
  // run out, one for every attack of the party, and of a defensive one for every attack on it
  assert.deepEqual(dry.spent, { melee: 3 });
  d.activePotions.melee[0].attacksRemaining = 1e9;
  const long = sim.raid('feeble', { dry: { uniform: seq(0.5) } });
  assert.ok(long.spent.melee === long.attacks && long.attacks > 3 && long.spent.defensive === undefined, JSON.stringify([long.spent, long.attacks]));
  d.activePotions.melee[0].attacksRemaining = 3;
  {
    // (a party whose first thirty attacks miss, so the mobs get theirs in)
    const slow = client();
    slow.activePotions.defensive = [{ potionId: 'shell_t0', attacksRemaining: 1e9 }];
    const run = makeRaid({ d: slow, blows: [...Array(30).fill(0), ...tens(80)] }).raid('feeble', { dry: { uniform: seq(0.5) } });
    assert.ok(run.spent.defensive > 0 && run.spent.melee === undefined, JSON.stringify(run.spent));
  }
  // with a stock put at hand for the dry run alone: the run that stock allows, and the stock is gone afterwards
  sim.items.set('shrimp', 0);
  { const u = sim.raid('feeble', { dry: { uniform: seq(0.5), stock: { shrimp: 10 } } }).used; assert.ok(u.shrimp > 0 && u.shrimp <= 10, JSON.stringify(u)); }
  assert.equal(sim.items.get('shrimp'), 0);
  // `only`: the stock is all the food of the run; the food the account holds stays out of it, and is there afterwards
  sim.items.set('shrimp', 10);
  {
    const held = makeRaid({ blows: slowBlows(6000), mobBlows: hard(), uniform: seq(0.999, 0.999, 0.999, 0.2) });
    held.items.set('shrimp', 10); held.vitals.hp = 10;
    const both = held.raid('feeble', { dry: { uniform: seq(0.5), stock: { shrimp: 3 } }, until: 200 }).used;
    assert.ok(both.shrimp > 3, JSON.stringify(both)); // (more than the stock alone: the held food is eaten too)
    assert.deepEqual(held.raid('feeble', { dry: { uniform: seq(0.5), stock: { shrimp: 3 } , only: true }, until: 200 }).used, { shrimp: 3 });
    assert.equal(held.items.get('shrimp'), 10);
  }
  assert.deepEqual([sim.clock, sim.account.skills.delve.xp, sim.items.get('shrimp'), sim.eaten, sim.vitals.hp, sim.items.get('copper_ore') || 0, sim.items.get('raw_shrimp') || 0], [0, 0, 10, 0, 10, 0, 0]);
  assert.deepEqual(d.activePotions.melee, [{ potionId: 'skirmish_t0', attacksRemaining: 3 }]);
  assert.equal(sim.book.owned.has('raid_feeble/milestone/glyph'), false);
  // the run played after it is the first run: its potion charges, its food, and the account's own luck for the common
  const r = sim.raid('feeble');
  assert.deepEqual([r.completed, sim.clock, sim.items.get('shrimp'), sim.eaten], [true, r.seconds, 10 - r.bites, r.bites]);
  assert.ok(r.bites > 0 && r.seconds > 50); // (43 s is the run of a party that never misses)
  assert.deepEqual(r.entries, []); // (over the Glyph's 50 s: the first test has the Glyph of a run in time)
  assert.deepEqual(d.activePotions.melee, []);
});

test('a dry run told to start fresh starts every member at full HP and with no spirit, whatever the account stands at, and leaves the account as it stood', () => {
  // (a plan's run: the run before it owes the food that fills the host up, and nothing gives spirit back between runs)
  const low = makeRaid({ blows: [...Array(10).fill(0), ...tens(80)], uniform: seq(0.999) });
  low.items.set('shrimp', 50);
  Object.assign(low.vitals, { hp: 3, spirit: 7 });
  const stood = makeRaid({ blows: [...Array(10).fill(0), ...tens(80)], uniform: seq(0.999) });
  stood.items.set('shrimp', 50);
  Object.assign(stood.vitals, { hp: stood.d.getEffectiveMaxHP(), spirit: 0 });
  const fresh = low.raid('feeble', { dry: { uniform: seq(0.5), fresh: true } }), same = stood.raid('feeble', { dry: { uniform: seq(0.5) } });
  assert.deepEqual(fresh, same);
  assert.deepEqual([low.vitals.hp, low.vitals.spirit], [3, 7]);
  // (as it stands, the low account's run is another: its members begin at 3 HP)
  const asItStands = low.raid('feeble', { dry: { uniform: seq(0.5) } });
  assert.notDeepEqual(asItStands, fresh);
});

test('a dry run leaves nothing behind of the potions it used up: the run after it is fought with them again', () => {
  // one charge: the first attack of a run has the potion, the others have not
  const d = client(), blows = tens(200);
  d.activePotions.melee.push({ potionId: 'skirmish_t0', attacksRemaining: 1 });
  const sim = makeRaid({ d, blows });
  const withPotion = () => { const from = (blows.potion || []).length; sim.raid('feeble', { dry: { uniform: seq(0.5) } }); return blows.potion.slice(from).filter(p => p > 0).length; };
  assert.equal(withPotion(), 1);
  assert.equal(withPotion(), 1); // (not none: what the first dry run worked out without the potion does not stand for the second)
  assert.deepEqual(d.activePotions.melee, [{ potionId: 'skirmish_t0', attacksRemaining: 1 }]);
});

test('dry runs of an account that nothing changes in between ask the game for a fight\'s numbers once', () => {
  let asked = 0;
  const d = client({ getTalentCombat: () => { asked++; return {}; } });
  const sim = makeRaid({ d, blows: tens(400) });
  sim.raid('feeble', { dry: { uniform: seq(0.5) } });
  const first = asked;
  assert.ok(first > 0);
  for (let i = 0; i < 5; i++) sim.raid('feeble', { dry: { uniform: seq(0.5) } });
  assert.equal(asked, first); // the same mobs against the same account: nothing to work out again
  // a level gained in between: worked out again
  sim.account.skills.strike.level++; sim.touch();
  sim.raid('feeble', { dry: { uniform: seq(0.5) } });
  assert.equal(asked, 2 * first);
});

test('the rares roll once per completed run, the Tablet counts runs, the Glyph asks for the time', () => {
  const sim = makeRaid({ blows: tens(80), uniform: seq(0) });
  assert.deepEqual(sim.raid('feeble').entries.sort(), ['raid_feeble/milestone/glyph', 'raid_feeble/rare/salve']);
  assert.deepEqual(sim.raid('feeble').entries, ['raid_feeble/milestone/tablet']);
  assert.equal(sim.items.get('raw_shrimp'), 2);
});

test('a dungeon asks for its levels; the Fortress is not a raid() run', () => {
  assert.throws(() => makeRaid({ slay: 1 }).raid('feeble'), /feeble needs slay level 2/);
  const withFortress = newSim({ G: GR, d: client(), skills: [...SKILLS, 'delve'], xpTable: { 1: 0, 2: 30 }, activities: new Map(), entries: [], uniform: seq(0.5), modules: scripted([]), encounters: [], mobTypes: {},
    raids: [{ id: 'gauntlet', endless: true, kind: 'skilling', waves: [] }], tooltips: {} });
  assert.throws(() => withFortress.raid('gauntlet'), /not built yet/);
  assert.throws(() => makeRaid().raid('nowhere'), /no raid nowhere/);
});

test('clones share the host\'s ammo: every member\'s attack takes an arrow', () => {
  const d = client({ equipmentLoadouts: { range_1: { ammo: 'arrow' } }, computeLoadoutStats: () => ({ attackStyle: 'range', attackSpeed: 3 }) });
  const sim = makeRaid({ d, blows: tens(40) });
  sim.loadout = 'range_1';
  sim.items.set('arrow', 100);
  const r = sim.raid('feeble');
  assert.equal(r.completed, true);
  assert.equal(r.attacks, 2 + 6 + 8);
  assert.deepEqual([r.ammo, sim.items.get('arrow')], [16, 84]);
});

test('clones share the host\'s potions and food: every member\'s attack takes a charge, every member\'s bite a food', () => {
  const d = client();
  d.activePotions.melee.push({ potionId: 'skirmish_t0', attacksRemaining: 3 });
  // (a party whose first attacks miss, so the mobs get theirs in: a blow of 6 puts a member of 20 HP under the eating threshold)
  const blows = [...Array(30).fill(0), ...tens(80)], sim = makeRaid({ d, blows, mobBlows: Array(60).fill(12) });
  sim.items.set('shrimp', 10);
  sim.vitals.hp = 10; // of 20, where the host stands: the run starts at full HP all the same (raid.instance)
  const r = sim.raid('feeble');
  assert.equal(r.completed, true);
  assert.deepEqual(d.activePotions.melee, []);
  assert.deepEqual(blows.potion.slice(0, 4), [2, 2, 2, 0]); // the potion's three attacks, whoever made them
  assert.ok(r.bites > 1 && sim.eaten === r.bites && sim.items.get('shrimp') === 10 - r.bites, JSON.stringify([r.bites, sim.eaten, sim.items.get('shrimp')])); // every member's bite is one of the host's shrimp
  assert.equal(sim.vitals.hp, 10); // (a dungeon's HP is its own: after the run the host's is what it was before it, raid.instance)
});

test('a wipe: no clear, no rolls, no common; the damage dealt keeps its Delve XP and the host pays no gold and no reroll credits', () => {
  const sim = makeRaid({ blows: [4, 4, 4, 4, 4], mobBlows: Array(20).fill(40) });
  sim.items.set('gold', 1000);
  const r = sim.raid('feeble');
  // 3 s: the last slime falls to three blows, the other is left with 2 HP; it kills a member every 10 s
  assert.deepEqual([r.completed, r.wiped, r.seconds, r.waves], [false, true, 50, 0]);
  assert.equal(sim.account.skills.delve.xp, 2);
  assert.deepEqual(r.entries, []);
  assert.equal(sim.items.get('copper_ore'), undefined);
  assert.equal(sim.vitals.hp, sim.d.getEffectiveMaxHP()); // the HP it had before the run (raid.instance; read on one wipe, raid.wipe)
  assert.deepEqual([sim.deaths, sim.credits, sim.items.get('gold')], [1, 25, 1000]); // a raid death costs no reroll credits and no gold (raid.instance)
});

test('each clone fights on the loadout the host gives it: only the clone with the bow takes arrows', () => {
  const stats = { melee_1: { attackStyle: 'crush', attackSpeed: 3 }, range_1: { attackStyle: 'range', attackSpeed: 3 } };
  const d = client({ equipmentLoadouts: { range_1: { ammo: 'arrow' } }, computeLoadoutStats: loadout => stats[loadout] });
  const sim = makeRaid({ d, blows: tens(40) });
  sim.items.set('arrow', 100);
  const r = sim.raid('feeble', { clones: ['range_1', 'melee_1', 'melee_1', 'melee_1'] });
  // the 2 + 6 + 8 attacks of the run as with one loadout; the second member's are 1 + 1 + 2 of them
  assert.deepEqual([r.completed, r.attacks, r.ammo, sim.items.get('arrow')], [true, 16, 4, 96]);
  // the clones a host has set stay for its next runs; a party is the host and four clones on loadouts the game has
  sim.clones = ['range_1', 'range_1', 'melee_1', 'melee_1'];
  assert.equal(sim.raid('feeble', { dry: {} }).ammo, 1 + 2 + 4);
  assert.throws(() => sim.raid('feeble', { clones: ['range_1'] }), /four clones/);
  assert.throws(() => sim.raid('feeble', { clones: ['range_1', 'melee_1', 'melee_1', 'bare_9'] }), /no loadout bare_9/);
});

test('a resurrect worn serves each member once a run: a party that would be wiped in five killing blows takes ten', () => {
  const sim = makeRaid({ blows: [4, 4, 4, 4, 4], mobBlows: Array(20).fill(40), passive: (worn, items, effect) => (effect === 'resurrect' ? { itemId: 'belt', params: { hpPct: 1, allyHealPct: 0.5 } } : null) });
  sim.items.set('gold', 1000);
  const r = sim.raid('feeble');
  assert.deepEqual([r.completed, r.wiped, r.seconds, r.risen], [false, true, 100, 5]);
});

test('a member out of HP comes back for the next wave; a host who died gets no common, pays no gold and has the HP it had before the run', () => {
  // every pick takes the first one standing: the mobs go for the host; weak blows in the first wave, deadly ones after it
  let sim = null;
  const blows = { shift: () => (sim.clock > 0 ? 50 : 1) };
  sim = makeRaid({ blows, mobBlows: [40], uniform: seq(0.02) });
  sim.items.set('gold', 1000);
  const r = sim.raid('feeble');
  // wave 1: one slime falls at 6 s, the other kills the host at 10 s and falls at 15 s. Then 14 s, and the host is back.
  // corrupted wave and boss wave: 3 s each, every blow a kill.
  assert.deepEqual([r.completed, r.wiped, r.waves, r.seconds], [true, false, 3, 15 + 14 + 3 + 14 + 3]);
  assert.equal(sim.vitals.hp, 20); // the HP it had before the run (raid.instance), not the 1 HP it came back with for the next wave (the plan's side of raid.death)
  assert.ok(r.damage >= 14 + 16, 'the host fought on after coming back: ' + r.damage);
  assert.ok(sim.account.skills.delve.xp >= 100, 'standing at the end: the clear\'s Delve XP');
  assert.equal(sim.items.get('copper_ore'), undefined);
  assert.deepEqual([sim.deaths, sim.credits, sim.items.get('gold')], [1, 25, 1000]); // no gold for a death in a dungeon (raid.instance)
});

test('a boss\'s first swing is asked for as a sure crit', () => {
  const mobBlows = [], sim = makeRaid({ blows: Array(80).fill(5), mobBlows });
  assert.equal(sim.raid('feeble').completed, true);
  // the warden (an attack every 9 s) attacked once before it fell: three swings, the first a sure crit
  assert.deepEqual(mobBlows.sure.filter((s, i) => mobBlows.speed[i] === 9), [true, false, false]);
});

test('a raid is entered from its lobby: no walk, and the account is where it was afterwards, bag and all', () => {
  const d = client({ nodesData: [{ id: 'home_bank', type: 'bank' }, { id: 'feeble_raid', type: 'raid' }], pathsData: {}, getPathDistance() { throw new Error('a walk was asked for'); } });
  const sim = newSim({ G: { ...GR, RESPAWN_NODE_ID: 'home_bank' }, d, skills: [...SKILLS, 'delve'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map(), entries: [], uniform: seq(0.999),
    modules: scripted(tens(40), []), encounters: [], mobTypes: { slime, warden }, raids: [{ ...dungeon, nodeId: 'feeble_raid' }],
    tooltips: { _computeHealBonus: () => 0, _computeFoodHealMult: () => 1, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 } });
  sim.account.skills.slay.level = 2;
  const r = sim.raid('feeble');
  assert.deepEqual([r.completed, r.seconds, sim.place, sim.walked.pixels], [true, 43, 'home_bank', 0]);
});

// --- on the real game (skips where the game's files are missing) ---
const skip = logMissing() || false;
const levelled = (g, data, seed, level, weapon) => {
  const sim = gameSim(g, data, { seed });
  for (const k of ['life', 'spirit', 'strike', 'heft', 'dodge', 'defend', 'slay']) sim.account.addXp(k, data.xpTable[level] - sim.account.skills[k].xp);
  Object.assign(sim.vitals, { hp: sim.d.getEffectiveMaxHP(), spirit: sim.d.getEffectiveMaxSpirit() });
  sim.items.set(weapon, 1); sim.equip('melee_1', weapon);
  sim.items.set('perch', 500);
  return sim;
};

test('on the real game: the Feeble Dungeon is seven waves; a level 70 party clears it, a level 10 party is wiped', { skip }, () => {
  const g = game(), data = logData();
  for (let seed = 1; seed <= 3; seed++) {
    const strong = levelled(g, data, seed, 70, 'platinum_dagger'), r = strong.raid('feeble');
    assert.deepEqual([r.completed, r.waves, strong.deaths], [true, 7, 0], 'seed ' + seed);
    // six gaps of 10 s less the Alms tiers reached (none at Alms 1), a second more for each clone
    assert.ok(r.run > 6 * 14 && r.run < 400, 'run ' + r.run);
    assert.ok(r.share > 0.1 && r.share < 0.35, 'share ' + r.share);
    // Delve XP: half the host's damage, blow by blow rounded down, and 100 for the clear
    const xp = strong.account.skills.delve.xp;
    assert.ok(xp <= 100 + r.damage / 2 && xp > 100 + r.damage / 2 - r.attacks / 2, 'Delve XP ' + xp);
    assert.equal(strong.place, g.G.RESPAWN_NODE_ID);
    const weak = levelled(g, data, seed, 10, 'copper_dagger'), w = weak.raid('feeble');
    assert.deepEqual([w.completed, w.wiped, weak.deaths], [false, true, 1], 'seed ' + seed);
    assert.ok(weak.account.skills.delve.xp > 0 && weak.account.skills.delve.xp <= w.damage / 2);
  }
});

test('on the real game: the odds of a dungeon for an account as it stands, by dry runs: a level 70 party clears the Feeble Dungeon, a level 10 party never does, and the account is left as it was', { skip }, () => {
  const g = game(), data = logData(), strong = levelled(g, data, 1, 70, 'platinum_dagger');
  const before = JSON.stringify([strong.clock, strong.vitals, [...strong.items], strong.account.skills.delve.xp, strong.deaths]);
  const odds = raidOdds(g, strong, 'feeble', { runs: 10 });
  assert.equal(odds.cleared, 1);
  // the Delve XP a run would pay, on average: half the host's damage, and 100 for the clear
  assert.ok(odds.xp > 100 && odds.xp < 100 + strong.raidHp('feeble') / 2, String(odds.xp));
  // the time of each run that cleared, shortest first (for a Glyph, which asks a clear under a time)
  assert.equal(odds.times.length, 10);
  assert.ok(odds.times.every((t, i) => i === 0 || t >= odds.times[i - 1]) && Math.abs(odds.times.reduce((a, t) => a + t, 0) / 10 - odds.seconds) < 1e-6, JSON.stringify(odds.times));
  // what a run uses up, on average: perch here, each bite one of them
  assert.ok(Math.abs(odds.used.perch - odds.bites) < 1e-9 && odds.bites > 0, JSON.stringify(odds));
  // `short`: the HP the host ended a run below full, on average (none where it went down: it comes back full):
  // what is still to eat before the next run, whose clones start as the host stands (raid.clones as planned)
  assert.ok(odds.short >= 0 && odds.short < strong.d.getEffectiveMaxHP(), String(odds.short));
  {
    const runs = raidRuns(g, strong, 'feeble', { runs: 10 });
    assert.ok(Math.abs(odds.short - runs.reduce((t, r) => t + r.short, 0) / 10) < 1e-9);
    assert.ok(runs.every(r => r.short >= 0 && (r.short > 0 || r.bites === 0 || r.died > 0 || true)));
    assert.ok(runs.some(r => r.short > 0)); // (a run that ate ends below full: auto-eat bites at 75% HP or less)
  }
  // with a stock put at hand for the dry runs alone: an account with no food of its own is played on that food
  strong.items.set('perch', 0);
  const fed = raidOdds(g, strong, 'feeble', { runs: 10, stock: { perch: 500 } });
  assert.deepEqual([fed.cleared, fed.used, strong.items.get('perch')], [odds.cleared, odds.used, 0]);
  strong.items.set('perch', 500);
  assert.ok(odds.seconds > 6 * 14 && odds.seconds < 400 && odds.runs === 10, JSON.stringify(odds));
  assert.equal(JSON.stringify([strong.clock, strong.vitals, [...strong.items], strong.account.skills.delve.xp, strong.deaths]), before);
  // the luck of the account is untouched: its next run is the run it would have had
  const next = strong.raid('feeble').run, twin = levelled(g, data, 1, 70, 'platinum_dagger');
  assert.equal(next, twin.raid('feeble').run);
  const weak = raidOdds(g, levelled(g, data, 1, 10, 'copper_dagger'), 'feeble', { runs: 10 });
  assert.deepEqual([weak.cleared, weak.wiped, weak.times], [0, 1, []]);
  // one dry run (last here: it draws on the game's own luck): its Delve XP is half the host's damage and 100 for
  // the clear; and the HP of all the dungeon's mobs, grown as its waves grow them, is what the party deals, no more
  const one = strong.raid('feeble', { dry: { uniform: () => 0.37 } });
  assert.ok(one.completed && Math.abs(one.xp - (100 + one.damage / 2)) < 1e-6, JSON.stringify([one.xp, one.damage]));
  const dealt = one.damage / one.share;
  assert.ok(dealt <= strong.raidHp('feeble') + 1e-6 && dealt > 0.9 * strong.raidHp('feeble'), dealt + ' of ' + strong.raidHp('feeble'));
});

test('on the real game: a dry run of the Chaos Dungeon meets the waves of its number, whatever the party is: run i of a weak and of a strong party fight the same mobs wave by wave', { skip }, () => {
  const g = game(), data = logData(), weak = levelled(g, data, 1, 40, 'iron_dagger'), strong = levelled(g, data, 1, 70, 'platinum_dagger');
  for (const s of [weak, strong]) s.account.addXp('delve', data.xpTable[40] - s.account.skills.delve.xp);
  const a = raidRuns(g, weak, 'chaos', { runs: 5, seed: 3 }), b = raidRuns(g, strong, 'chaos', { runs: 5, seed: 3 });
  const waves = r => [...r.clears, ...(r.fell ? [r.fell] : [])].map(w => w.mobs.join());
  a.forEach((r, i) => {
    const n = Math.min(waves(r).length, waves(b[i]).length);
    assert.ok(n >= 5 && waves(b[i]).length > waves(r).length, JSON.stringify([waves(r).length, waves(b[i]).length]));
    assert.deepEqual(waves(r).slice(0, n), waves(b[i]).slice(0, n));
  });
  assert.ok(new Set(a.map(r => waves(r).slice(0, 5).join('|'))).size > 1); // (each run its own waves)
});

test('on the real game: the dry runs behind a dungeon\'s odds start fresh: an account whose levels rose without play (20 HP of 140, 1 spirit of 70) has the runs of one standing at full HP', { skip }, () => {
  const g = game(), data = logData(), full = levelled(g, data, 1, 70, 'platinum_dagger'), stale = levelled(g, data, 1, 70, 'platinum_dagger');
  Object.assign(stale.vitals, { hp: 20, spirit: 1 });
  for (const sim of [full, stale]) sim.account.addXp('delve', data.xpTable[20]);
  for (const [raid, opts] of [['feeble', { runs: 3, seed: 9 }], ['chaos', { runs: 2, seed: 3, until: 10 }]])
    assert.deepEqual(raidRuns(g, stale, raid, opts), raidRuns(g, full, raid, opts), raid);
  assert.deepEqual([stale.vitals.hp, stale.vitals.spirit], [20, 1]);
});

test('on the real game: the dry runs behind a dungeon\'s odds, one by one: the same runs on the same seed, and the odds are their means', { skip }, () => {
  const g = game(), data = logData(), strong = levelled(g, data, 1, 70, 'platinum_dagger');
  const before = JSON.stringify([strong.clock, strong.vitals, [...strong.items], strong.account.skills.delve.xp]);
  const runs = raidRuns(g, strong, 'feeble', { runs: 4, seed: 9 }), again = raidRuns(g, strong, 'feeble', { runs: 4, seed: 9 });
  assert.equal(runs.length, 4);
  assert.deepEqual(again.map(r => [r.seconds, r.bites, r.xp]), runs.map(r => [r.seconds, r.bites, r.xp]));
  assert.ok(new Set(runs.map(r => r.seconds)).size > 1 && runs.every(r => r.completed && r.used));
  const odds = raidOdds(g, strong, 'feeble', { runs: 4, seed: 9 });
  assert.ok(Math.abs(odds.seconds - runs.reduce((t, r) => t + r.seconds, 0) / 4) < 1e-9 && Math.abs(odds.xp - runs.reduce((t, r) => t + r.xp, 0) / 4) < 1e-9);
  assert.equal(JSON.stringify([strong.clock, strong.vitals, [...strong.items], strong.account.skills.delve.xp]), before);
  // the potion charges of a run by queue, on average: none without a potion, with one in effect every attack of the party
  assert.deepEqual(odds.spent, {});
  strong.d.activePotions.melee = [{ potionId: 'skirmish_potion_t0', attacksRemaining: 1e9 }]; strong.touch();
  const drunk = raidRuns(g, strong, 'feeble', { runs: 4, seed: 9 }), mean = raidOdds(g, strong, 'feeble', { runs: 4, seed: 9 });
  assert.ok(drunk.every(r => r.spent.melee === r.attacks) && Math.abs(mean.spent.melee - drunk.reduce((t, r) => t + r.attacks, 0) / 4) < 1e-9, JSON.stringify(mean.spent));
  assert.deepEqual(strong.d.activePotions.melee, [{ potionId: 'skirmish_potion_t0', attacksRemaining: 1e9 }]);
});

test('on the real game: a boss\'s first swing is a crit whenever it hits', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 1 });
  const sheet = fightSheet(sim.d, g.G, g.modules, data.mobTypes.feeble_boss, { loadout: 'melee_1' });
  assert.equal(sheet.mob.swings, 3);
  // the same three rolls (it hits, a middling blow, a crit roll that fails): the sure crit is the larger blow
  g.rollWith(seq(0, 0.5, 0.99));
  const plain = sheet.mob.strike(true), sure = sheet.mob.strike(true, { crit: true });
  assert.ok(plain > 0 && sure > plain, plain + ' against ' + sure);
  // a miss stays a miss
  g.rollWith(seq(0.9999, 0.5, 0));
  assert.equal(sheet.mob.strike(true, { crit: true }), 0);
  g.rollWith(null);
});

// --- a Chaos Dungeon run (play.js raid on the endless raid), its waves as rule chaos.waves is read ---
const GC = { ...GR, RAID_DELVE_XP_TIER_MULT: { feeble: 0.5, dire: 0.75 }, RAID_DELVE_XP_CHAOS_APEX_MULT: 1.75 };
const chaosMobs = (speed = 10) => ({ feeble_slime: { life: 5, attackStyle: 'crush', attackSpeed: speed, slayLevel: 1, slayCategory: 'Slimes' }, feeble_rat: { life: 8, attackStyle: 'crush', attackSpeed: speed, slayLevel: 1, slayCategory: 'Rats' },
  dire_rat: { life: 30, attackStyle: 'crush', attackSpeed: speed, slayLevel: 1, slayCategory: 'Rats' }, feeble_boss: { life: 99, attackStyle: 'crush', attackSpeed: speed, isBoss: true } });
const kill = band => ({ of: 'kill', raid: 'chaos', band }), reach = { of: 'run', raid: 'chaos' };
const chaosEntries = [
  { id: 'raid_feeble/milestone/tablet', need: { ways: [{ from: run, count: 2, chance: 1 }] } },
  { id: 'raid_chaos/special/twin_t1', need: { ways: [{ from: kill('t1'), chance: null, curve: 'chaos.specialCurve', factor: 1, pool: { id: 'chaos_t1', weight: 1 } }] } },
  { id: 'raid_chaos/milestone/tablet', need: { ways: [{ from: reach, feat: { wave: 2 }, chance: 1 }] } },
  { id: 'raid_chaos/milestone/glyph', need: { ways: [{ from: reach, feat: { wave: 2, underMs: 30000 }, chance: 1 }] } },
  { id: 'raid_chaos/milestone/glyph_fast', need: { ways: [{ from: reach, feat: { wave: 2, underMs: 20000 }, chance: 1 }] } },
];
const makeChaos = ({ uniform = seq(0.999), blows = [], mobBlows = [], speed = 10, owned = ['raid_feeble/milestone/tablet'] } = {}) => {
  const mobTypes = chaosMobs(speed);
  const sim = newSim({ G: GC, d: client(), skills: [...SKILLS, 'delve'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map(), entries: chaosEntries, uniform,
    curve: (way, ctx) => (ctx.wave >= 2 ? 1 : 0), held: { owned },
    modules: scripted(blows, mobBlows), encounters: Object.keys(mobTypes).filter(id => !mobTypes[id].isBoss).map(id => ({ taskId: id, isSlay: true, mobs: [{ mobType: id }] })), mobTypes,
    raids: [dungeon, { id: 'chaos', endless: true, tier: 6, slayLevelRequired: 2, delveLevelRequired: 1, waves: [], dropTable: { milestone: [{ kind: 'wave', targetWave: 2 }], rare: [], common: [] } }],
    tooltips: { _computeHealBonus: () => 0, _computeFoodHealMult: () => 1, _eatCooldownSeconds: () => 5, _computePotionEfficiency: () => 1 } });
  sim.account.skills.slay.level = 2;
  return sim;
};

test('a Chaos Dungeon run: wave after wave as the rule makes them until the wave it is told to stop at; each kill rolls the open bands, a wave reached earns its Tablet and in time its Glyph, the host\'s damage pays Delve XP at the tier\'s rate and no clear pays more', () => {
  const sim = makeChaos({ blows: tens(60) });
  const r = sim.raid('chaos', { until: 3 });
  // every pick is the last one standing, 10 a blow, five members every 3 s, mobs too slow to strike
  // wave 1: five slimes of 10 HP: 3 s. Then 14 s. Wave 2: a rat of 16 HP in the first slot: the fifth blow takes it to
  // 6, the host ends it at 6 s. Then 14 s. Wave 3: two rats: 6 s.
  assert.deepEqual([r.seconds, r.waves, r.wiped, r.completed], [3 + 14 + 6 + 14 + 6, 3, false, true]);
  // the host: 10 in wave 1; 10 and the rat's last 6 in wave 2; 10 and 10 in wave 3: half of it as Delve XP
  assert.equal(r.damage, 46);
  assert.equal(sim.account.skills.delve.xp, 23);
  // the special on the first kill of wave 2 (the test's curve: sure from wave 2 on); wave 2 was cleared 23 s in
  assert.deepEqual([...r.entries].sort(), ['raid_chaos/milestone/glyph', 'raid_chaos/milestone/tablet', 'raid_chaos/special/twin_t1']);
  // what a planner asks of a run: when each wave fell, and the kills the host was alive for
  // (and the run's Delve XP and bites so far, for a run reset at that wave)
  assert.deepEqual(r.clears.map(({ mobs, short, ...c }) => c), [{ wave: 1, seconds: 3, kills: 5, xp: 5, bites: 0, spent: {} }, { wave: 2, seconds: 23, kills: 5, xp: 13, bites: 0, spent: {} }, { wave: 3, seconds: 43, kills: 5, xp: 23, bites: 0, spent: {} }]);
  // (and the mobs of each wave: five slimes, then a rat in the first slot, then two rats)
  assert.deepEqual(r.clears.map(c => c.mobs.filter(id => id === 'feeble_rat').length), [0, 1, 2]);
  assert.equal(r.fell, undefined);
});

test('a member out of HP in the Chaos Dungeon is out for the rest of the run and earns no specials; a wipe ends the run with what it earned', () => {
  // every pick is the first standing: the first slime's blow of 100 takes the host out at 2 s
  const sim = makeChaos({ uniform: seq(0), blows: tens(60), mobBlows: [100], speed: 2 });
  const hpBefore = sim.vitals.hp, r = sim.raid('chaos', { until: 2 });
  // wave 1: four members: four slimes at 3 s, the fifth at 6 s. Then 14 s. Wave 2 the same, without the host.
  assert.deepEqual([r.seconds, r.waves, r.wiped, r.damage, r.died], [6 + 14 + 6, 2, false, 0, 1]);
  assert.deepEqual([...r.entries].sort(), ['raid_chaos/milestone/glyph', 'raid_chaos/milestone/tablet']); // no special: the host was down for every kill of wave 2
  assert.deepEqual(r.clears.map(c => c.kills), [0, 0]);
  assert.equal(sim.vitals.hp, hpBefore); // the HP it had before the run (raid.instance)
  // what a run reset at a wave leaves the host short of full HP (`short`): nothing for a host that is down, who comes back full
  assert.deepEqual(r.clears.map(c => c.short), [0, 0]);
  {
    // a host hit for 3 and standing: short by 3 at every wave cleared from then on, as the run itself ends
    const hurt = makeChaos({ uniform: seq(0), blows: tens(60), mobBlows: [3], speed: 2 }), run = hurt.raid('chaos', { until: 2 });
    assert.equal(run.died, 0);
    assert.deepEqual([run.clears.map(c => c.short), run.short, hurt.d.getEffectiveMaxHP() - hurt.vitals.hp], [[3, 3], 3, 0]); // (after the run the host's own HP is what it was before it: raid.instance)
  }
  // a party that deals nothing is wiped in the first wave: the run is over, and counts as a finished run
  const lost = makeChaos({ uniform: seq(0), mobBlows: Array(40).fill(100), speed: 2 }).raid('chaos');
  assert.deepEqual([lost.wiped, lost.completed, lost.waves, lost.entries], [true, true, 0, []]);
  assert.deepEqual(lost.fell, { wave: 1, mobs: lost.fell.mobs, seconds: 2, kills: 0, xp: 0, bites: 0, spent: {} }); // the wave it fell in, and what that wave still gave
});

test('a Chaos Dungeon run tells the potion charges it has spent by each wave cleared (for whoever prices a run reset at that wave)', () => {
  const sim = makeChaos({ blows: tens(60) });
  sim.d.activePotions.melee.push({ potionId: 'skirmish_t0', attacksRemaining: 1e9 });
  const r = sim.raid('chaos', { until: 2 });
  const [one, two] = r.clears.map(c => c.spent.melee);
  assert.ok(one > 0 && two > one && r.spent.melee === two && r.attacks === two, JSON.stringify([one, two, r.spent, r.attacks]));
  one === two || assert.notEqual(r.clears[0].spent, r.clears[1].spent); // (each row has its own count)
});

test('the Chaos Dungeon asks for the first dungeon\'s Tablet; a dry run asks for nothing and leaves the account as it was', () => {
  const sim = makeChaos({ blows: tens(60), owned: [] });
  assert.equal(sim.chaosKey, 'raid_feeble/milestone/tablet'); // (what opens it, for whoever asks: a plan)
  assert.throws(() => sim.raid('chaos', { until: 2 }), /sim: chaos needs raid_feeble\/milestone\/tablet/);
  const dry = sim.raid('chaos', { until: 2, dry: { uniform: seq(0.999) } });
  assert.deepEqual([dry.waves, dry.seconds, dry.xp, dry.entries, sim.clock, sim.account.skills.delve.xp], [2, 23, 13, [], 0, 0]);
});
