import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFortressModel, waveHealth, waveDefense, armyHit, enemyHit, rareChance, depositValue, fitXp, waveAt } from '../src/core/fortress.js';
import { roleMessages, goalMet, snapshot } from '../src/app/fortressRunner.js';

// The account measured on 7 Dec 2026: normal action ~9.71 s, farm 85.5% / brew 84.5% success, no double/save.
const skilling = {
  durationFor: () => 9.7127,
  successChance: (p, s) => ({ farm: 0.855, brew: 0.845 }[s] || 0.72),
  doubleOrSave: () => 0,
};
const F = createFortressModel({ skilling });
const p = { skills: { fish: { level: 11 }, cook: { level: 13 }, mine: { level: 11 }, smith: { level: 10 }, forage: { level: 12 }, craft: { level: 13 }, invoke: { level: 12 }, imbue: { level: 9 }, farm: { level: 16 }, brew: { level: 15 } } };
const cal = { steps: { you: 12.3, clone: 11.1 }, bag: 28 };

test('wave stats match the waves the game sent', () => {
  // health and defense from gauntlet_wave_start, waves 1–12
  const hp = [33, 69, 108, 149, 194, 242, 293, 348, 406, 469, 536, 608];
  const def = [2, 3, 5, 6, 8, 9, 11, 12, 14, 15, 17, 18];
  hp.forEach((h, i) => assert.equal(waveHealth(i + 1), h, 'wave ' + (i + 1)));
  def.forEach((d, i) => assert.equal(waveDefense(i + 1), d, 'wave ' + (i + 1)));
  assert.equal(depositValue(1), 3);
  assert.equal(depositValue(0), 2);
});

test('both hits per round match the live run once rounded', () => {
  // wave 5 at 200 s: army 71/67/58/54/73, lanes 2/3/2 → army took 5, wave took 177
  const st = { health: 71, melee: 67, range: 58, magic: 54, defense: 73 };
  assert.equal(armyHit(st, 5), 177);
  assert.equal(enemyHit(st, { melee: 2, range: 3, magic: 2 }), 5);
  // wave 11: army 128/124/119/94/139 … the wave hit 14 (13.73)
  const st11 = { health: 128, melee: 124, range: 119, magic: 94, defense: 105 };
  assert.ok(Math.abs(enemyHit(st11, { melee: 7, range: 8, magic: 6 }) - 14) <= 1);
});

test('rare odds rise 0.02381% per wave into the band and stop at 64', () => {
  const shown = [0.02, 0.05, 0.07, 0.10, 0.12, 0.14, 0.17, 0.19, 0.21, 0.24];
  shown.forEach((pct, i) => assert.equal(Math.round(rareChance(i + 1, 0) * 10000) / 100, pct));
  assert.equal(rareChance(20, 1), 0);
  assert.ok(Math.abs(rareChance(21, 1) - 0.0002381) < 1e-12);
  assert.equal(rareChance(200, 0), rareChance(64, 0));
  // live odds recorded by waves into the band win over the formula
  assert.equal(rareChance(3, 0, [{ 3: 0.0009 }]), 0.0009);
});

test('a bag trip is walking plus actions at a tenth of the normal time', () => {
  const me = F.member(p, 'farm', cal, false), cl = F.member(p, 'farm', cal, true);
  assert.ok(Math.abs(me.walk - 617 / 12.3) < 1e-9);
  // measured: deposit-to-deposit about 107–109 s for you, clones ~5 s slower (walking only)
  assert.ok(me.trip > 104 && me.trip < 112, 'trip ' + me.trip);
  assert.ok(Math.abs((cl.trip - me.trip) - (617 / 11.1 - 617 / 12.3)) < 1e-9);
  // 28 processed at 84.5% → ~23.7 potions of 3 points
  assert.ok(Math.abs(me.points - 28 * 0.845 * 3) < 1e-9);
});

test('the run reaches about the depth the live runs did (wave 11, wiped)', () => {
  const r = F.run(p, 'farm', cal);
  assert.equal(r.reason, 'wipe');
  assert.ok(r.waves >= 9 && r.waves <= 13, 'waves ' + r.waves);
  assert.ok(r.seconds > 280 && r.seconds < 380, 'seconds ' + r.seconds);
  const b = F.best(p, cal);
  assert.ok(b.xp.waves >= r.waves);
  // at these levels the army dies of health: a party heavy on Fish/Cook goes deeper than one of each
  assert.ok(b.xp.waves > r.waves, 'best party ' + b.xp.role + '|' + b.xp.clones + ' wave ' + b.xp.waves);
  assert.ok([b.xp.role, ...b.xp.clones].filter(x => x === 'fish').length >= 2);
});

test('live check 7 Dec: one of each died in wave 12 (11 cleared), 3× Fish died in wave 16 (15 cleared)', () => {
  const sk = { durationFor: () => 9.7127, successChance: (pp, x) => ({ farm: 0.855, brew: 0.845, fish: 0.715, cook: 0.735, mine: 0.715, smith: 0.705, forage: 0.725, craft: 0.735, invoke: 0.815, imbue: 0.785 }[x]), doubleOrSave: () => 0 };
  const G = createFortressModel({ skilling: sk });
  const a = G.run(p, { you: 'farm', clones: ['fish', 'mine', 'forage', 'invoke'] }, cal);
  assert.equal(a.waves, 11);
  assert.equal(a.reason, 'wipe');
  // the model's army health tracked the live run within a few HP; the last wave came down to ~4 HP either way
  const b = G.run(p, { you: 'fish', clones: ['fish', 'fish', 'forage', 'mine'] }, cal);
  assert.ok(b.waves >= 15 && b.waves <= 16, 'waves ' + b.waves);
});

test('switching role from a live snapshot never does worse than staying', () => {
  const snap = { t: 200, wave: 5, nextWave: 220, stack: [], stats: { health: 71, melee: 67, range: 58, magic: 54, defense: 73 }, hp: 52, youRole: 'farm',
    clones: [{ role: 'forage', nextDeposit: 230 }, { role: 'fish', nextDeposit: 225 }, { role: 'mine', nextDeposit: 228 }, { role: 'invoke', nextDeposit: 226 }] };
  const stay = F.runFrom(p, cal, snap, 'farm');
  const r = F.bestNextRole(p, cal, snap);
  assert.ok(F.runFrom(p, cal, snap, r).waves >= stay.waves);
});

test('log runs use each band\'s own item count', () => {
  const r = { clears: Array.from({ length: 30 }, (_, i) => i + 1), banners: 1, rareShare: 0.2 };
  const one = F.logRuns(r, { rares: [0], banners: 0 }, null, [1]);
  const eleven = F.logRuns(r, { rares: [0], banners: 0 }, null, [11]);
  // hits roll only among missing items: 11 missing = exactly 11 hits
  assert.ok(Math.abs(eleven.perBand[0] - 11 * one.perBand[0]) < 1e-9);
  // 5% of the deposits or less: no rolls
  assert.equal(F.logRuns({ ...r, rareShare: 0.04 }, { rares: [0] }, null, [11]).perBand[0], Infinity);
});

test('runner: role messages put you in a role and the clones in the other four', () => {
  const members = [{ playerId: 1, role: 'farm' }, { playerId: 'clone:1:1', role: 'invoke' }, { playerId: 'clone:1:2', role: 'fish' }, { playerId: 'clone:1:3', role: 'fish' }, { playerId: 'clone:1:4', role: 'forage' }];
  const msgs = roleMessages(members, 'fish');
  assert.deepEqual(msgs[0], ['raid_set_role', { role: 'fish' }]);
  const after = { 'clone:1:1': 'invoke', 'clone:1:2': 'fish', 'clone:1:3': 'fish', 'clone:1:4': 'forage' };
  for (const [t, d] of msgs) if (t === 'raid_set_clone_role') after[d.slotId] = d.role;
  assert.deepEqual(Object.values(after).sort(), ['farm', 'forage', 'invoke', 'mine']);
});

test('runner: role messages can double clones up', () => {
  const members = [{ playerId: 1, role: 'farm' }, { playerId: 'clone:1:1', role: 'invoke' }, { playerId: 'clone:1:2', role: 'fish' }, { playerId: 'clone:1:3', role: 'mine' }, { playerId: 'clone:1:4', role: 'forage' }];
  const msgs = roleMessages(members, 'fish', ['fish', 'fish', 'forage', 'mine']);
  assert.deepEqual(msgs, [['raid_set_role', { role: 'fish' }], ['raid_set_clone_role', { slotId: 'clone:1:1', role: 'fish' }]]);
});

test('runner: goals', () => {
  const pl = { skills: { fortify: { level: 6 } }, unlocks: { banners: { gauntlet_banner_t1: true } } };
  assert.equal(goalMet({ kind: 'level', skill: 'fortify', level: 6 }, pl, 0), true);
  assert.equal(goalMet({ kind: 'level', skill: 'fortify', level: 7 }, pl, 0), false);
  assert.equal(goalMet({ kind: 'item', itemId: 'gauntlet_banner_t1' }, pl, 0), true);
  assert.equal(goalMet({ kind: 'runs', n: 2 }, pl, 1), false);
});

test('runner: a live update becomes a model snapshot', () => {
  const u = { waveNumber: 6, stackCount: 1, nextWaveInSec: 12, enemy: { health: 100 }, armyStats: { health: 71, melee: 67, range: 58, magic: 54, defense: 139 }, armyHealth: 52,
    players: [{ playerId: 1, role: 'farm' }, { playerId: 'clone:1:1', role: 'fish' }] };
  const tr = { startedAt: 0, waves: { 6: { lanes: { melee: 4, range: 3, magic: 2 } } }, lastDep: { 'clone:1:1': 118600 } };
  const s = snapshot({ fortress: F }, p, cal, u, tr, 220000);
  assert.equal(s.t, 220);
  assert.deepEqual(s.stack, [{ w: 6, hp: 100, lanes: { melee: 4, range: 3, magic: 2 } }]);
  assert.equal(s.youRole, 'farm');
  assert.ok(Math.abs(s.clones[0].nextDeposit - (118.6 + F.member(p, 'fish', cal, true).trip)) < 1e-9);
});

test('Fortify XP: per action (1 + 0.36·max(1, wave)), ¼ on a fail; the check fit recovers it', () => {
  const truth = (b) => 1 * (b.s + 0.25 * b.f) + 0.36 * (b.sw + 0.25 * b.fw);
  const bags = [1, 2, 5, 8, 11, 14, 3].map(w => { const b = { s: 50, f: 12, sw: 50 * w, fw: 12 * w }; return { bag: b, xp: truth(b) }; });
  assert.equal(fitXp(bags.slice(0, 5)), null);
  const f = fitXp(bags, [{ waves: 10, endXp: 100 }, { waves: 15, endXp: 225 }]);
  assert.ok(Math.abs(f.a - 1) < 1e-6 && Math.abs(f.b - 0.36) < 1e-6 && Math.abs(f.c - 1) < 1e-6 && f.rmse < 1e-6);
  // the recorded bags of 7 Dec: 68, 115, 217 XP
  for (const [b, xp] of [[{ s: 42, f: 30, sw: 42, fw: 30 }, 68], [{ s: 48, f: 17, sw: 156, fw: 57 }, 115], [{ s: 46, f: 19, sw: 408, fw: 166 }, 217]]) assert.ok(Math.abs(truth(b) - xp) / xp < 0.03, xp + ' vs ' + truth(b));
  assert.equal(waveAt(119), 0); assert.equal(waveAt(120), 1); assert.equal(waveAt(141), 2);
  const r = F.run(p, 'farm', cal);
  assert.ok(r.xp > r.waves * r.waves && r.xpPerHour > 0);
});

// Fix round 1 (Task 7a): bestParty builds each (role, clone) member once and run() works each wave's lanes and defense
// out once. The results must be byte-identical to the code before (stored: sha256 of JSON.stringify of the 'waves'
// and 'deposits' parties, taken before the change at role levels 10 / 30 / 60 / 99 with the real skilling model).
test('bestParty with the member memo and per-wave lanes is byte-identical to before', async () => {
  const { readFileSync } = await import('node:fs');
  const { createHash } = await import('node:crypto');
  const { createModel } = await import('../src/core/model.js');
  const { ROLE_SKILLS } = await import('../src/core/fortress.js');
  const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
  const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: {} });
  const c = { steps: { you: 10, clone: 9 }, bag: 28, rare: null, xpBonus: 0.1, measured: true };
  const want = {
    10: 'e2af194f8506a0faafcacc28b58f8a09cfb47bdac1223f17c1dff6dd35140fa2',
    30: '5e397d39a635be747bc81f7705b488800b4fb62fd41c2e1ecefeb4b0ab13e019',
    60: '4ac823e8002ae58e3861b00f8855fdb6a7e56115a52152acd41c7795c1699500',
    99: '3b3d500717a7081de3aa719013b5d66f24168f96466d1211e865f2ad86c8d172',
  };
  for (const L of [10, 30, 60, 99]) {
    const pl = { pets: {}, capes: {}, unlocks: {}, skills: Object.fromEntries(ROLE_SKILLS.map(s => [s, { level: L, xp: xpTable.xpForLevel[L] }])) };
    const got = [m.fortress.bestParty(pl, c, 'waves'), m.fortress.bestParty(pl, c, 'deposits')];
    assert.equal(createHash('sha256').update(JSON.stringify(got)).digest('hex'), want[L], 'level ' + L);
    // and the same as run() with fresh members (no memo) for the parties found
    for (const r of got) {
      const fresh = m.fortress.run(pl, { you: r.role, clones: r.clones }, c);
      assert.equal(JSON.stringify({ ...fresh, clones: r.clones }), JSON.stringify(r), 'level ' + L + ' fresh run');
    }
  }
  assert.deepEqual(ROLE_SKILLS, ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew']);
});
