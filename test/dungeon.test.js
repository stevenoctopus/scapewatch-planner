// The dungeon run engine (src/core/dungeon.js) on made-up monsters whose swings are certain, so each rule shows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runDungeon, dungeonStats, raidWaves, seeded, isBoss, createRun } from '../src/core/dungeon.js';

// a swing that always lands for `dmg` whatever the Spirit states ([attacker has Spirit][defender has Spirit])
const sure = dmg => ({ hit: 1, d: [dmg], q: [1] });
const all = cell => [[cell, cell], [cell, cell]];
const mobOf = (o = {}) => ({ hp: 10, spirit: 0, interval: 3, swings: 1, player: all(sure(5)), mob: all(sure(1)), ...o });
const party = (o = {}) => ({ members: 1, hp: 20, spirit: 10, maxSpirit: 10, spiritOnKill: 3, eat: null, ...o });
const rand = () => seeded(1);

test('timers: the party swings every interval from the spawn, a monster on its own; the wave ends with its last monster', () => {
  const r = runDungeon({ party: party(), interval: 2, gap: 9, waves: [[mobOf()]] }, rand());
  // swings at 2 and 4 (5 each: dead at 4); the monster swung once, at 3
  assert.equal(r.cleared, true); assert.equal(r.seconds, 4); assert.deepEqual(r.waveEnds, [4]);
  assert.equal(r.swings, 2); assert.equal(r.hostDamage, 10); assert.equal(r.taken, 1); assert.equal(r.alive, 1);
});

test('the next wave spawns the gap after the clear and every timer starts a full interval out', () => {
  const r = runDungeon({ party: party(), interval: 2, gap: 9, waves: [[mobOf()], [mobOf()]] }, rand());
  assert.deepEqual(r.waveEnds, [4, 4 + 9 + 4]);
  assert.equal(r.taken, 2); // one swing a wave (at 3 and at 13 + 3)
});

test('a wipe: no member left ends the run in that wave; damage past a monster\'s last HP is rolled, not dealt', () => {
  const r = runDungeon({ party: party({ hp: 3 }), interval: 2, gap: 9, waves: [[mobOf({ hp: 12, interval: 1, mob: all(sure(1)), player: all(sure(7)) })]] }, rand());
  // the monster swings at 1, 2, 3: dead at 3, after one swing of 7 at 2
  assert.equal(r.cleared, false); assert.equal(r.wipeWave, 0); assert.equal(r.seconds, 3);
  assert.equal(r.hostDamage, 7); assert.deepEqual(r.deaths.map(d => [d.t, d.member]), [[3, 0]]);
  const over = runDungeon({ party: party(), interval: 2, gap: 9, waves: [[mobOf({ hp: 12, player: all(sure(7)) })]] }, rand());
  assert.equal(over.hostDamage, 12); assert.equal(over.hostRolled, 14);
});

test('Spirit: a swing costs 2 and counts while some is left after paying; a hit taken costs 1; a kill gives it back', () => {
  // 3 Spirit: the first swing leaves 1 (on: 5 damage), the second 0 (off: 1 damage)
  const onOff = [[sure(1), sure(1)], [sure(5), sure(5)]];
  const run = createRun(party({ spirit: 3 }));
  run.spawn(0, [mobOf({ hp: 6 })]);
  assert.equal(run.memberPay(0), true); assert.equal(run.S.members[0].spirit, 1);
  assert.equal(run.memberPay(0), false); assert.equal(run.S.members[0].spirit, 0);
  const r = runDungeon({ party: party({ spirit: 3 }), interval: 2, gap: 9, waves: [[mobOf({ hp: 7, interval: 100, player: onOff })]] }, rand());
  // 5 at 2 (Spirit 1 left), then 1 at 4 and 1 at 6 (none left): dead at 6
  assert.equal(r.seconds, 6); assert.equal(r.swings, 3);
  // the defender's side: a monster with Spirit is hit for less until a damaging hit takes its last point
  const def = [[sure(4), sure(2)], [sure(4), sure(2)]];
  const d = runDungeon({ party: party(), interval: 2, gap: 9, waves: [[mobOf({ hp: 6, spirit: 1, interval: 100, player: def })]] }, rand());
  assert.equal(d.seconds, 4); // 2 (its Spirit 1 → 0), then 4
  // a kill: + spiritOnKill, not above the max
  const k = createRun(party({ spirit: 6 }));
  k.spawn(0, [mobOf({ hp: 5 })]);
  k.memberPay(0); k.memberHit(0, 0, 5);
  assert.equal(k.S.members[0].spirit, 7);
});

test('a boss swings three times a tick, each at a target of its own, the first a crit when it lands', () => {
  const boss = mobOf({ hp: 1000, interval: 3, swings: 3, mob: all({ hit: 1, d: [1], q: [1], dCrit: [4], qCrit: [1] }) });
  const r = runDungeon({ party: party({ hp: 6 }), interval: 100, gap: 9, waves: [[boss]] }, rand());
  // one tick at 3: 4 + 1 + 1 = 6: dead
  assert.equal(r.seconds, 3); assert.equal(r.taken, 6); assert.equal(r.cleared, false);
  assert.equal(isBoss('feeble_boss'), true); assert.equal(isBoss('slime_boss'), true); assert.equal(isBoss('feeble_imp'), false);
});

test('bites: at or under Eat below, 0.2 s after the hit, then when the timer is ready; the most HP without wasting past the limit; none left, none taken', () => {
  const eat = { below: 12, cooldown: 5, delay: 0.2, waste: 0.25, saver: 0, foods: [{ id: 'big', heal: 20, qty: 5 }, { id: 'small', heal: 6, qty: 1 }] };
  const run = createRun(party({ eat }));
  run.spawn(0, [mobOf()]);
  run.mobHit(0, 0, 8, 1); // 20 → 12: at Eat below; 8 missing: big would waste 12 of 20 (over a quarter), small wastes none
  run.bitesUntil(1.1); assert.equal(run.S.members[0].hp, 12);
  run.bitesUntil(1.3); assert.equal(run.S.members[0].hp, 18);
  assert.deepEqual(run.S.biteLog.map(b => [b.t, b.id, b.heal]), [[1.2, 'small', 6]]);
  run.mobHit(0, 0, 14, 2); // 18 → 4: 16 missing: big wastes 4 of 20 (a fifth: allowed); the timer holds it to 6.2
  run.bitesUntil(6.1); assert.equal(run.S.members[0].hp, 4);
  run.bitesUntil(6.3); assert.equal(run.S.members[0].hp, 20);
  assert.deepEqual(run.S.bites, { small: 1, big: 1 });
  assert.equal(run.S.foods.find(f => f.id === 'big').qty, 4);
  // a dead member takes none
  run.mobHit(0, 0, 20, 7); run.bitesUntil(30);
  assert.equal(run.S.biteLog.length, 2);
});

test('raidWaves: the waves, then the corrupted wave (outer × 1.25, centre × 1.5), then the boss wave (× 1.25, × 1.5, the boss, × 1.5, × 1.25)', () => {
  const w = raidWaves({ waves: [['a', 'b', 'c', 'd', 'e']], corruptedWave: ['a', 'b', 'c', 'd', 'e'], bossWave: ['a', 'b', 'x_boss', 'd', 'e'] });
  assert.deepEqual(w[0].map(x => x.scale), [1, 1, 1, 1, 1]);
  assert.deepEqual(w[1].map(x => x.scale), [1.25, 1.25, 1.5, 1.25, 1.25]);
  assert.deepEqual(w[2].map(x => x.scale), [1.25, 1.5, 1, 1.5, 1.25]);
  assert.deepEqual(raidWaves({ waves: [['a']] }).length, 1);
});

test('Delve XP: the multiplier × the damage each hit of the host takes off a monster, rounded hit by hit (a half up); a clone\'s hits pay nothing', () => {
  // one member: hits of 5 on a monster of 12 HP take off 5, 5, 2: 2.5 → 3, 2.5 → 3, 1 = 7
  const r = runDungeon({ party: party({ xpMult: 0.5 }), interval: 2, gap: 9, waves: [[mobOf({ hp: 12, interval: 100 })]] }, rand());
  assert.equal(r.hostDamage, 12); assert.equal(r.hostRolled, 15); assert.equal(r.hostXp, 7);
  // with an XP bonus in the multiplier (0.5 × 1.4): 3.5 → 4, 3.5 → 4, 1.4 → 1
  assert.equal(runDungeon({ party: party({ xpMult: 0.7 }), interval: 2, gap: 9, waves: [[mobOf({ hp: 12, interval: 100 })]] }, rand()).hostXp, 9);
  // a multiplier of 1 has nothing to round; without one the run counts no XP
  assert.equal(runDungeon({ party: party({ xpMult: 1 }), interval: 2, gap: 9, waves: [[mobOf({ hp: 12, interval: 100 })]] }, rand()).hostXp, 12);
  assert.equal(runDungeon({ party: party(), interval: 2, gap: 9, waves: [[mobOf({ hp: 12, interval: 100 })]] }, rand()).hostXp, 0);
  // two members on one monster of 10 HP: the host's 5 pays 3, the clone's 5 nothing
  const two = runDungeon({ party: party({ members: 2, xpMult: 0.5 }), interval: 2, gap: 9, waves: [[mobOf({ interval: 100 })]] }, rand());
  assert.equal(two.damage, 10); assert.equal(two.hostXp, 3);
});

test('dungeonStats: XP per hour is mean XP over mean seconds plus the seconds between runs; the cleared runs\' times are kept', () => {
  // certain swings: every run is the same 4 s, 10 damage, 6 XP (two hits of 5 at 0.5 each, rounded up)
  const setup = { party: party({ xpMult: 0.5 }), interval: 2, gap: 9, waves: [[mobOf()]] };
  const s = dungeonStats(setup, { runs: 20, seed: 2, overhead: 1 });
  assert.equal(s.hostXp, 6); assert.equal(s.seconds, 4); assert.equal(s.clearChance, 1);
  assert.equal(s.xpPerHour, 6 / 5 * 3600); assert.equal(s.se.xpPerHour, 0);
  assert.deepEqual(s.clearTimes, new Array(20).fill(4));
  assert.equal(dungeonStats(setup, { runs: 20, seed: 2 }).xpPerHour, 6 / 4 * 3600);
  // chance in it: the error of the ratio is there, and two seeds agree within it
  const cell = { hit: 0.5, d: [1, 3], q: [0.5, 0.5] };
  const rnd = { party: party({ members: 2, hp: 12, xpMult: 0.5 }), interval: 2, gap: 9, waves: [[mobOf({ hp: 9, player: all(cell), mob: all(cell) }), mobOf({ hp: 9, player: all(cell), mob: all(cell) })]] };
  const a = dungeonStats(rnd, { runs: 800, seed: 3, overhead: 0.5 }), b = dungeonStats(rnd, { runs: 800, seed: 4, overhead: 0.5 });
  assert.ok(a.se.xpPerHour > 0 && a.se.hostXp > 0);
  assert.ok(Math.abs(a.xpPerHour - b.xpPerHour) < 5 * (a.se.xpPerHour + b.se.xpPerHour));
  assert.equal(a.clearTimes.length, Math.round(a.clearChance * 800));
  assert.ok(a.clearTimes.every((t, k) => k === 0 || t >= a.clearTimes[k - 1]));
});

test('dungeonStats: the same seed gives the same figures; targets are one of the living, each as likely', () => {
  // two monsters, one swing kills either: the first swing picks each half the time
  const cell = { hit: 0.5, d: [1, 3], q: [0.5, 0.5] };
  const setup = { party: party({ members: 2, hp: 12 }), interval: 2, gap: 9, waves: [[mobOf({ hp: 9, player: all(cell), mob: all(cell) }), mobOf({ hp: 9, player: all(cell), mob: all(cell) })]] };
  const a = dungeonStats(setup, { runs: 500, seed: 3 }), b = dungeonStats(setup, { runs: 500, seed: 3 }), c = dungeonStats(setup, { runs: 500, seed: 4 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.ok(a.clearChance > 0 && a.clearChance < 1);
  assert.ok(a.se.seconds > 0 && a.se.hostRolled > 0);
  assert.ok(Math.abs(a.seconds - c.seconds) < 6 * (a.se.seconds + c.se.seconds), 'two seeds agree within their errors');
  assert.ok(Math.abs(Object.values(a.wipes).reduce((x, y) => x + y, 0) + a.clearChance - 1) < 1e-12);
  let first = 0;
  const rnd = seeded(9);
  for (let k = 0; k < 4000; k++) { const run = createRun(party()); run.spawn(0, [mobOf(), mobOf()]); const f = run.livingMobs(); if (f[Math.floor(rnd() * f.length)].j === 0) first++; }
  assert.ok(Math.abs(first / 4000 - 0.5) < 0.03);
});

test('dungeonSetup: noAmmo asks every duel for the fight without ammunition (the plan\'s dungeon runs: rates.js DUNGEON_PLAN_NOTE)', async () => {
  const { dungeonSetup } = await import('../src/core/dungeon.js');
  const seen = [];
  const side = [[{ interval: 3 }]];
  const combat = { encById: { a: {}, x_boss: {} }, duel: (p, id, o) => { seen.push(o); return { playerHP: 30, maxSpirit: 10, spiritOnKill: 3, player: side, mob: side, mobHP: 10, mobSpirit: 0 }; } };
  const raid = { waves: [['a', 'a', 'a', 'a', 'a']], bossWave: ['a', 'a', 'x_boss', 'a', 'a'] };
  const setup = dungeonSetup(combat, {}, {}, raid, { loadoutId: 'magic_g1', noAmmo: true });
  assert.equal(setup.waves.length, 2);
  assert.ok(seen.length > 0 && seen.every(o => o.noAmmo === true && o.loadoutId === 'magic_g1'));
  seen.length = 0;
  dungeonSetup(combat, {}, {}, raid, { loadoutId: 'magic_g1' });
  assert.ok(seen.length > 0 && seen.every(o => !('noAmmo' in o)));
});

test('dungeonPlan / dungeonStatsKept: a run named by its inputs; the same run\'s figures are worked out once, another run\'s are its own', async () => {
  const { dungeonSetup, dungeonPlan, dungeonStatsKept } = await import('../src/core/dungeon.js');
  const side = dmg => all({ ...sure(dmg), interval: 3, maxHit: dmg });
  let duels = 0;
  // (a stand-in for combat: a loadout's duel is its number; its sig names it)
  const combat = {
    encById: { a: {}, x_boss: {} },
    duel: (p, id, o) => { duels++; return { playerHP: 30, maxSpirit: 10, spiritOnKill: 3, player: side(p.hit[o.loadoutId]), mob: side(1), mobHP: 40, mobSpirit: 0, ammoId: o.planAmmo ? 'arrow' : null }; },
    duelSig: (p, id, o) => ({ sig: JSON.stringify([p.hit[o.loadoutId], id, o.scale, !!o.planAmmo]), ammoId: o.planAmmo ? 'arrow' : null }),
  };
  const raid = { waves: [['a', 'a', 'a', 'a', 'a']], bossWave: ['a', 'a', 'x_boss', 'a', 'a'] };
  const p = { hit: { one: 5, two: 7, same: 5 } };
  const plan = (lo, o = {}) => dungeonPlan(combat, {}, p, raid, { loadoutId: lo, spirit: 0, xpMult: 2, ...o });
  const A = plan('one'), N = { runs: 12, seed: 3, overhead: 0.5 };
  assert.equal(duels, 0); // (naming a run builds no swing)
  assert.equal(A.ammoId, null); assert.equal(plan('one', { planAmmo: true }).ammoId, 'arrow');
  const s = dungeonStatsKept(A, N);
  assert.deepEqual(s, dungeonStats(dungeonSetup(combat, {}, p, raid, { loadoutId: 'one', spirit: 0, xpMult: 2 }), N));
  // the same inputs under another loadout's name are the same run: handed out again, nothing built
  duels = 0;
  const B = plan('same');
  assert.equal(B.key, A.key);
  assert.equal(dungeonStatsKept(B, N), s); assert.equal(duels, 0);
  // any other input is another run: the swings, the passes, the Spirit, the XP multiplier, the food, the reduction
  for (const other of [plan('two'), plan('one', { planAmmo: true }), plan('one', { spirit: 4 }), plan('one', { xpMult: 3 }), plan('one', { eat: { below: 5, foods: [] } }), plan('one', { reduction: 0.5 }), plan('one', { clones: 2 })]) assert.notEqual(other.key, A.key);
  assert.notEqual(dungeonStatsKept(A, { ...N, seed: 4 }), s);
  assert.notEqual(dungeonStatsKept(A, { ...N, runs: 13 }), s);
  assert.deepEqual(dungeonStatsKept(plan('two'), N), dungeonStats(dungeonSetup(combat, {}, p, raid, { loadoutId: 'two', spirit: 0, xpMult: 2 }), N));
  // a combat without duelSig: the run is built and sampled every time
  const { duelSig, ...plainCombat } = combat;
  const C = dungeonPlan(plainCombat, {}, p, raid, { loadoutId: 'one', spirit: 0, xpMult: 2 });
  assert.equal(C.key, null);
  assert.deepEqual(dungeonStatsKept(C, N), s); assert.notEqual(dungeonStatsKept(C, N), s);
  // a monster with no fight: no run
  assert.equal(dungeonPlan({ ...combat, duelSig: () => null }, {}, p, raid, { loadoutId: 'one' }), null);
});
