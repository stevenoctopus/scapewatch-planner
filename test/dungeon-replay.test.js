// The recorded Feeble Dungeon run of 8 Dec 2026 (the owner's account, host + 4 clones, a wipe on wave 4 of 7) played
// back through the run engine (src/core/dungeon.js): the record gives each swing's target, outcome and damage, the
// engine keeps the HP, the Spirit, the bites, the deaths and the waves, and every value the server sent after a swing
// must be the engine's. The record is the owner's and is not in the repository: the test skips without it (env
// SW_DUNGEON_RECORD, default /mnt/project-files/debug/feeble-dungeon-run-2026-12-08.txt).
// One run on one account: what it confirms is that the rules reproduce this run, not that they are the game's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createRun, waveGap, EAT_DELAY } from '../src/core/dungeon.js';

const FILE = process.env.SW_DUNGEON_RECORD || '/mnt/project-files/debug/feeble-dungeon-run-2026-12-08.txt';
const missing = existsSync(FILE) ? null : 'no recorded run at ' + FILE;

// the account at the run (the server's own numbers in the record's combat_start): 38 HP, 15 of 15 Spirit, a swing
// every 3.11 s; Eat below 60% (22.8 HP), perch heals 12, the bite timer 5 s; respawn reduction 1 (clones 0)
const PARTY = { members: 5, hp: 38, spirit: 15, maxSpirit: 15, spiritOnKill: 3, xpMult: 0.5, eat: { below: 0.6 * 38, cooldown: 5, delay: EAT_DELAY, waste: 0.25, saver: 0, foods: [{ id: 'perch', heal: 12, qty: 34 }] } };
const INTERVAL = 3.11, TOL = 0.36; // (the server acts on its tick: recorded times are up to 0.3 s late, and rounded to 0.1 s)

function parse() {
  const toks = readFileSync(FILE, 'utf8').split('\n').filter(l => l && !l.startsWith('#')).join(' ').split(/\s+/).filter(Boolean);
  const ev = [];
  const spec = x => { const a = x.split(':'); return { slot: +a[0], type: a[1], hp: +a[2], interval: +a[5], spirit: +a[9] }; };
  for (let k = 0; k < toks.length; k++) {
    const x = toks[k];
    let m;
    if (x === 'S') { ev.push({ kind: 'spawn', t: 0, specs: toks.slice(k + 1, k + 6).map(spec) }); k += 5; continue; }
    if ((m = /^(\d+)R(.+)$/.exec(x))) { const sp = spec(m[2]); if (sp.slot === 0) ev.push({ kind: 'spawn', t: m[1] / 10, specs: [] }); ev[ev.length - 1].specs.push(sp); continue; }
    if ((m = /^(\d+)([H1-4])([0-4])([hmc])(\d+)\/(\d+)\.(\d+)\.(\d+)\.(\d*)$/.exec(x))) { ev.push({ kind: 'p', t: m[1] / 10, i: m[2] === 'H' ? 0 : +m[2], j: +m[3], o: m[4], dmg: +m[5], mobHP: +m[6], hp: +m[7], spirit: +m[8], maxHit: m[9] === '' ? null : +m[9] }); continue; }
    if ((m = /^(\d+)([a-e])([H1-4])([hmc])(\d+)\/(\d+)\.(\d+)\.(\d*)$/.exec(x))) { ev.push({ kind: 'm', t: m[1] / 10, j: 'abcde'.indexOf(m[2]), i: m[3] === 'H' ? 0 : +m[3], o: m[4], dmg: +m[5], hp: +m[6], spirit: +m[7], maxHit: m[8] === '' ? null : +m[8] }); continue; }
    if ((m = /^(\d+)E(\d+)\/(\d+)$/.exec(x))) { ev.push({ kind: 'eat', t: m[1] / 10, heal: +m[2], hp: +m[3] }); continue; }
    if ((m = /^(\d+)X([H1-4])$/.exec(x))) { ev.push({ kind: 'died', t: m[1] / 10, i: m[2] === 'H' ? 0 : +m[2] }); continue; }
    if ((m = /^(\d+)W$/.exec(x))) { ev.push({ kind: 'clear', t: m[1] / 10 }); continue; }
    if ((m = /^(\d+)END(\w+)$/.exec(x))) { ev.push({ kind: 'end', t: m[1] / 10, why: m[2] }); continue; }
    if (/^\d+xp\d+$/.test(x)) { ev.push({ kind: 'xp', n: +x.split('xp')[1] }); continue; }
    throw new Error('unread token ' + x);
  }
  return ev;
}

test('the recorded run replays: HP, Spirit, bites, deaths and waves are the engine\'s after every swing', { skip: missing || false }, () => {
  const ev = parse(), run = createRun(PARTY), S = run.S;
  const n = { p: 0, m: 0, eat: 0 };
  let spawnAt = 0, hostBites = 0, xp = 0, drop = null, dropsOver = 0, drops = 0;
  // the perch left in the bank after each of the host's bites (the server sends the bank with the host's own bites
  // only; read from the same recording): 34 at the start
  const PERCH_LEFT = [28, 23, 20, 17, 11];
  const pOn = new Map(), mOn = new Map(); // the server's max hit by the attacker's Spirit state
  for (const e of ev) {
    const at = e.kind + ' @' + e.t;
    if (e.kind === 'spawn') {
      run.bitesUntil(e.t);
      // the wave before is cleared, and the next spawned waveGap after it
      if (S.wave >= 0) assert.equal(run.livingMobs().length, 0, at);
      run.spawn(e.t, e.specs); spawnAt = e.t;
    } else if (e.kind === 'p') {
      run.bitesUntil(e.t);
      // on the party's timer: a whole number of intervals after the spawn
      const k = Math.round((e.t - spawnAt) / INTERVAL);
      assert.ok(k >= 1 && Math.abs(e.t - spawnAt - k * INTERVAL) <= TOL, at + ': ' + (e.t - spawnAt) + ' s after the spawn');
      const mb = S.members[e.i];
      assert.ok(mb.alive && S.mobs[e.j].alive, at + ': a living member at a living monster');
      assert.equal(mb.hp, e.hp, at + ': member ' + e.i + ' HP (its bites are the engine\'s)');
      const on = run.memberPay(e.i);
      assert.equal(mb.spirit, e.spirit, at + ': member ' + e.i + ' Spirit after paying');
      assert.equal(e.o === 'm', e.dmg === 0, at);
      const xpBefore = S.hostXp;
      run.memberHit(e.i, e.j, e.dmg);
      assert.equal(S.mobs[e.j].hp, e.mobHP, at + ': monster ' + e.j + ' HP');
      // the host's hit and its Delve XP drop: half the damage taken off the monster (a half up), or 1 more
      if (e.i === 0 && e.dmg > 0) {
        assert.ok(drop != null, at + ': a Delve XP drop came with the host\'s hit');
        const more = drop - (S.hostXp - xpBefore);
        assert.ok(more === 0 || more === 1, at + ': the drop of ' + drop + ' against the rule\'s ' + (S.hostXp - xpBefore));
        dropsOver += more; drops++; drop = null;
      }
      if (e.maxHit != null) { const set = pOn.get(on) || new Set(); set.add(e.maxHit); pOn.set(on, set); }
      n.p++;
    } else if (e.kind === 'm') {
      run.bitesUntil(e.t);
      const mob = S.mobs[e.j], k = Math.round((e.t - spawnAt) / mob.spec.interval);
      assert.ok(k >= 1 && Math.abs(e.t - spawnAt - k * mob.spec.interval) <= TOL + 0.02 * k, at + ': monster ' + e.j + ' ' + (e.t - spawnAt) + ' s after the spawn, interval ' + mob.spec.interval);
      assert.ok(mob.alive && S.members[e.i].alive, at + ': a living monster at a living member');
      const on = run.mobPay(e.j);
      assert.equal(mob.spirit, e.spirit, at + ': monster ' + e.j + ' Spirit after paying');
      run.mobHit(e.j, e.i, e.dmg, e.t);
      assert.equal(S.members[e.i].hp, e.hp, at + ': member ' + e.i + ' HP');
      if (e.maxHit != null) { const key = mob.spec.type + (on ? ':on' : ':off'), set = mOn.get(key) || new Set(); set.add(e.maxHit); mOn.set(key, set); }
      n.m++;
    } else if (e.kind === 'eat') {
      // the host's own bite: the engine took it, when the rule says (the server's tick later), and for as much
      run.bitesUntil(e.t + 0.15);
      const b = S.biteLog.filter(x => x.member === 0)[hostBites++];
      assert.ok(b, at + ': the engine has no bite for the host');
      assert.ok(Math.abs(e.t - b.t) <= 0.25, at + ': the engine bit at ' + b.t);
      assert.equal(b.heal, e.heal, at); assert.equal(b.hp, e.hp, at);
      // every bite of the party so far is a perch gone from the bank: the clones' bites are the engine's too
      assert.equal(34 - S.biteLog.filter(x => x.t <= b.t + 1e-9).length, PERCH_LEFT[hostBites - 1], at + ': perch left');
      // (the bite timer runs from the bite the server made, its tick after the engine's)
      S.members[0].eatReady = e.t + PARTY.eat.cooldown;
      n.eat++;
    } else if (e.kind === 'died') assert.equal(S.members[e.i].alive, false, at);
    else if (e.kind === 'clear') assert.equal(run.livingMobs().length, 0, at);
    else if (e.kind === 'end') { assert.equal(e.why, 'wipe'); assert.equal(run.livingMembers().length, 0, at); }
    else if (e.kind === 'xp') { xp += e.n; drop = e.n; }
  }
  assert.deepEqual(n, { p: 172, m: 124, eat: 5 });
  // the gaps between waves: waveGap(host's reduction 1, four clones)
  const clears = ev.filter(e => e.kind === 'clear').map(e => e.t), spawns = ev.filter(e => e.kind === 'spawn').map(e => e.t).slice(1);
  assert.equal(waveGap(1, 4), 9);
  spawns.forEach((t, k) => assert.ok(Math.abs(t - clears[k] - 9) <= 0.15, 'wave ' + (k + 2) + ' spawned ' + (t - clears[k]) + ' s after the clear'));
  // supplies: one swing, one charge (742 → 570); 5 bites were the host's, 23 the clones' (5 of them after the host
  // died: a clone's HP still went up by a perch's 12)
  assert.equal(S.swings, 742 - 570);
  assert.equal(hostBites, 5);
  assert.equal(S.biteLog.length, 28);
  // Delve XP: one drop per hit of the host, the clones' hits paid nothing. 20 of the 24 drops are half the damage
  // taken off the monster, rounded up (the engine's hostXp); 4 are 1 more (DUNGEON_NOTES.xpDrops). The server's own
  // count of the host's damage is its hits as rolled (240, of which 224 came off monsters).
  assert.equal(S.hostDamage, 224);
  assert.equal(S.hostRolled, 240);
  assert.equal(drops, 24); assert.equal(dropsOver, 4);
  assert.equal(S.hostXp, 116); assert.equal(xp, 120);
  // the account's 2.8% XP bonus on Delve at the time moves none of the host's hits to another whole number: the
  // record cannot show it
  for (const e of ev) if (e.kind === 'p' && e.i === 0 && e.dmg > 0) for (let d = 1; d <= e.dmg; d++) assert.equal(Math.floor(d * 0.5 * 1.028285 + 0.5), Math.floor(d * 0.5 + 0.5), 'a hit of ' + d);
  // an attacker with Spirit left after paying never has the lower max hit of the two the server sent
  for (const [, set] of pOn) assert.equal(set.size, 1);
  assert.ok([...pOn.get(true)][0] > [...pOn.get(false)][0]);
});

test('waveGap: 10 s less every member\'s reduction, a clone one less than the host, never under 3', () => {
  assert.equal(waveGap(0, 4), 10);
  assert.equal(waveGap(1, 4), 9);
  assert.equal(waveGap(2, 4), 10 - (2 + 4));
  assert.equal(waveGap(3, 4), 3);
  assert.equal(waveGap(3, 0), 7);
});

// The game's own data (not in the repository: skipped without it). The server counted 3,740 HP for the whole run
// (raid_contrib_update hpRemaining 3,724 after the first hit of 16): the seven waves' monsters with the corrupted
// Life levels rounded up, and by no other rounding or reading of the boss wave's escort.
import { realAccount, realDataMissing } from './real-account.js';
import { dungeonSetup, dungeonStats, partyEat } from '../src/core/dungeon.js';
test('real data: the Feeble Dungeon\'s seven waves hold the 3,740 HP the server counted; the account as exported cannot clear it', { skip: realDataMissing() || false }, () => {
  const { m, p } = realAccount();
  const raid = m.raids.list.find(r => r.id === 'feeble');
  const base = dungeonSetup(m.combat, m.mobTypes, p, raid, { loadoutId: 'magic_1' });
  assert.equal(base.waves.length, 7);
  assert.equal(base.waves.reduce((a, w) => a + w.reduce((b, s) => b + s.hp, 0), 0), 3740);
  assert.deepEqual(base.waves.map(w => w.filter(s => s.swings === 3).length), [0, 0, 1, 0, 0, 0, 1]);
  assert.equal(base.party.members, 5);
  // the run itself: sampled, with its error. The recorded run (a slightly later state of the account) wiped on wave 4
  // at 162.7 s with 240 host damage counted.
  const eat = partyEat(p, base.party.hp, m.items, m.skilling.talents(p).foodHeal || 0);
  const st = dungeonStats({ ...base, party: { ...base.party, eat } }, { runs: 1000, seed: 1 });
  assert.equal(st.clearChance, 0);
  assert.ok(st.wavesCleared >= 2.5 && st.wavesCleared <= 4.5, String(st.wavesCleared));
  assert.ok(st.se.seconds < 1 && st.se.hostRolled < 2);
});
