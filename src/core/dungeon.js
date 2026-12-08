// A dungeon run, swing by swing: the party (the host and its clones) against each wave's five monsters.
//
// Rules. From the game's data and client (raids.json's comment, Constants) and the Atlas (scapewatchatlas.com, dungeons)
// where named; the others were read off one recorded run (the owner's Feeble Dungeon with four clones, 8 Dec 2026:
// 172 party swings, 124 monster swings, a wipe on wave 4 of 7). One run on one account is an observation, not a
// rule: each of those is marked (seen), and test/dungeon-replay.test.js replays that record through this engine when
// the file is there.
//  - Party: the host and up to four clones. A clone is the host again (its levels, gear, potions): each member has
//    its own HP and Spirit (seen), and all draw on the host's food, potion charges and ammunition (patch note: clones
//    "share your supplies"; seen: perch 34 → 11 with 5 bites the host's own, one Mystic charge per swing of any
//    member, missiles for 91% of the swings).
//  - Timers (seen). Every member swings on one timer, the host's attack interval; each monster on its own. At the
//    start of a wave every timer starts a full interval out. On a tick the members swing in seat order, the monsters
//    in slot order.
//  - Targets (seen; a χ² of the record against "the one in front" and "the weakest" rejects both): each swing picks
//    one of the living enemies, each as likely as another.
//  - Spirit (seen, 296 of 296 monster values and 313 of 313 member values): a swing costs its attacker 2 Spirit (not
//    below 0), and the attacker's Spirit modifier counts when what is left is above 0; a hit that deals damage costs
//    its target 1, and the target's modifier counts while it has any; a kill gives the killer max(3 + 3 per conduit,
//    10% (+10% per conduit) of its max Spirit, rounded down). A monster's Spirit points are its Spirit level.
//  - A boss (raids.json: "swings three times per attack, the first of which always crits"; seen for the Slime
//    Monarch of wave 3: three swings a tick, each at a target of its own, the first a crit when it lands).
//  - Food (the Auto-eat settings' own hints; core/sim/food.js): a member at or below Eat below takes a bite when its
//    5 s bite timer (FOOD_AUTO_EAT_COOLDOWN_MS, less 0.25 s per Hot Sauce) is ready: the food that heals the most
//    without wasting more than the waste limit of its heal. Seen: each member has its own timer; a bite follows the
//    hit, or the timer, by 0.1 to 0.3 s (the server's tick).
//  - A member at 0 HP is dead for the rest of the wave (seen). A wave is cleared when its five are dead; the next
//    spawns `gap` seconds later (waveGap below). With no member left the run ends: a wipe costs nothing but the
//    supplies used, gives no loot, and keeps the Delve XP already paid (seen).
//  - Delve XP is paid on the host's own hits only, one drop per hit; the clones' 903 damage paid nothing (seen).
//    Seen, hit by hit (24 drops, Feeble's multiplier 0.5): 20 drops are half the damage the hit took off the monster,
//    a half rounded up (16 → 8, 17 → 9, 5 → 3; a hit of 18 on a monster with 5 HP left → 3, of 5 on one with 4 → 2);
//    the other 4 are 1 more than that (11 → 7, 3 → 3, 2 → 2, 15 taken off → 9), for a reason the record does not
//    show. The account's XP bonus on Delve was 2.8% then (no Delve XP talent), which moves none of those 24 to another
//    whole number, so the record neither shows nor rules out the bonus; it is published as on all XP and is applied.
//    So a run's Delve XP is counted as Σ round(multiplier × (1 + XP bonus) × damage taken off), a half up, over the
//    host's hits (hostXp: 116 of the 120 that run paid; DUNGEON_NOTES.xpDrops). The server's own count of the host's
//    damage (raid_contrib_update damageDealt) is each hit as rolled, the part past a monster's last HP included: 240
//    against 224 taken off.
//  - Between runs (seen, the same run): the host's lobby starts the fight 0.36 s after raid_start, with no countdown
//    (its startingIn stayed null); on entry the host is moved to the dungeon, and 0.15 s after the wipe it stood on
//    the node it had left with its queued task running again and its HP full (38 of 38, half a minute after dying
//    at 0); the lobby was back in its 'lobby' state with all five members. RUN_OVERHEAD is those two delays.
//
// Not known (DUNGEON_NOTES): whether dead members come back for the next wave; whether a bite is taken in the gap
// between two waves; the order of a member tick and a monster tick at the same instant; the server's tick.

import { unlockCount, R } from './rules.js';
import { eatSettings, foodSaver, healPerBite } from './sim/food.js';

export const DUNGEON_NOTES = Object.freeze({
  revive: 'unknown: whether a member that died comes back for the next wave (the recorded run lost its members in one wave); taken as staying dead',
  gapBites: 'unknown: whether a member eats in the gap between two waves; taken as eating whenever it is at or below Eat below and its bite timer is ready',
  tie: 'unknown: the order of a party tick and a monster\'s swing at the same instant; the party\'s is taken first',
  tick: 'unmodelled: the server acts on its own tick, so a swing comes up to 0.3 s after its time (seen); here each swing comes at its time, and a bite 0.2 s after its hit (seen: 0.1 to 0.3 s) or when its timer is ready',
  xpDrops: 'unknown: why 4 of the recorded run\'s 24 Delve XP drops were 1 more than half the damage their hit took off the monster (a half rounded up), which the other 20 are; a run\'s Delve XP is counted at that rule on every hit of the host (116 of the 120 XP the run paid), with the tier\'s multiplier and the published XP bonuses (which the record neither shows nor rules out), rounded to the nearest whole number hit by hit',
  between: 'unknown: the Spirit and, after a cleared run, the HP the next run starts with; a run is taken to start with full HP (seen after a wipe) and no Spirit (the least it can be: the recorded run ended with none)',
  overhead: 'unmodelled: the seconds between two runs are the two delays seen on one run (raid_start to the fight 0.36 s, the wipe to the queue 0.15 s); the lobby is taken to stand from run to run (seen: back in its lobby state with its five members after the wipe)',
  sampled: 'a dungeon run\'s figures (seconds, Delve XP, bites, the chance to clear) are the means of seeded runs of the swing-by-swing rules, not exact: each carries its standard error (src.se)',
  supplies: 'unmodelled: the run is played with the potions and ammunition it starts with to its end; the charges and missiles it uses are counted, not run out',
});

/** Seconds a run costs beyond its fight (seen on one run: raid_start to combat_start 0.36 s, the end to the queued task 0.15 s). */
export const RUN_OVERHEAD = 0.51;

/** Seconds from the hit that brings a member under Eat below to its bite (the server's tick; a bite the timer was holding comes when the timer is ready, no later). Seen: 0.1 to 0.3 s on the host's bites; 0.2 replays the clones' 18 too. */
export const EAT_DELAY = 0.2;

/** The seconds between two waves: max(3, 10 − Σ members' respawn reduction); a clone's reduction is the host's − 1 (client lobby label; Atlas "confirmed"; seen: host 1, clones 0, 9 s). */
export const waveGap = (hostReduction, clones) => {
  const r = Math.max(0, hostReduction || 0);
  return Math.max(3, 10 - (r + clones * Math.max(0, r - 1)));
};

/** A seeded generator of numbers in [0, 1) (mulberry32): the same seed gives the same run. */
export function seeded(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The state of a run and the steps that move it. The timed loop (runDungeon) and the replay of a record both drive
 * these, so the replay checks the same rules the plan runs.
 *  party = { members (1 to 5), hp (max HP), spirit (Spirit points at the start), maxSpirit, spiritOnKill,
 *            xpMult (Delve XP per damage the host takes off a monster: the tier's multiplier × (1 + the XP bonus);
 *            hostXp counts it, each hit rounded to the nearest whole number, a half up),
 *            eat: { below (a bite is taken at or under this HP), cooldown (s), delay (s from the hit, or from the
 *                   timer, to the bite: EAT_DELAY), waste (0..1), saver (0..1), foods: [{ id, heal, qty }] } | null }
 */
export function createRun(party) {
  const eat = party.eat || null;
  const S = {
    t: 0, wave: -1,
    members: Array.from({ length: party.members }, (_, i) => ({ i, hp: party.hp, spirit: party.spirit, alive: true, eatReady: 0, lowSince: null })),
    mobs: [],
    foods: eat ? eat.foods.map(f => ({ ...f })) : [],
    swings: 0, hostDamage: 0, hostRolled: 0, hostXp: 0, damage: 0, taken: 0, bites: {}, biteLog: [], deaths: [], kills: 0,
  };
  const livingMobs = () => S.mobs.filter(x => x.alive);
  const livingMembers = () => S.members.filter(x => x.alive);
  // (the timed loop's own: how many live, and the k-th of them, without a list per swing)
  const count = list => { let n = 0; for (let i = 0; i < list.length; i++) if (list[i].alive) n++; return n; };
  const nth = (list, k) => { for (let i = 0; i < list.length; i++) if (list[i].alive && k-- === 0) return list[i]; return null; };

  /** A wave spawns at time t: specs = [{ hp, spirit, interval, swings? }]. */
  function spawn(t, specs) {
    S.t = t; S.wave++;
    S.mobs = specs.map((sp, j) => ({ j, hp: sp.hp, spirit: sp.spirit || 0, alive: true, spec: sp }));
  }

  // the bite a member takes now, or null: the most HP given back, without wasting more than the limit of its heal
  function pickFood(mb) {
    const missing = party.hp - mb.hp;
    let best = null;
    for (const f of S.foods) {
      if (!(f.qty > 0) || !(f.heal > 0)) continue;
      const wasted = Math.max(0, f.heal - missing);
      if (wasted > eat.waste * f.heal + 1e-9) continue;
      const got = f.heal - wasted;
      if (!best || got > best.got || (got === best.got && wasted < best.wasted)) best = { f, got, wasted };
    }
    return best;
  }
  /**
   * The bites due before time t (each at the later of its timer and the last hit on a member under Eat below).
   * `rand` decides the Food Saver (a bite that does not use the food up).
   */
  function bitesUntil(t, rand = null) {
    if (!eat) return;
    for (const mb of S.members) {
      while (mb.alive && mb.hp <= eat.below && mb.lowSince != null) {
        const at = Math.max(mb.eatReady, mb.lowSince + (eat.delay || 0));
        if (!(at < t - 1e-9)) break; // (a bite follows its hit or its timer: one due at t itself comes after what happens at t)
        const b = pickFood(mb);
        if (!b) break;
        mb.hp += b.got; mb.eatReady = at + eat.cooldown;
        if (!(eat.saver > 0 && rand && rand() < eat.saver)) b.f.qty--;
        S.bites[b.f.id] = (S.bites[b.f.id] || 0) + 1;
        S.biteLog.push({ t: at, member: mb.i, id: b.f.id, heal: b.got, hp: mb.hp });
        if (mb.hp > eat.below) mb.lowSince = null; else mb.lowSince = at - (eat.delay || 0); // (still under: the next bite is the timer's)
      }
    }
  }

  /**
   * Member i swings at monster j: `dmg` is the damage dealt (0: a miss). Returns the Spirit states the swing was
   * made in ({ aOn, dOn }) before anything else moves. Call memberPay first to know them when the damage depends on
   * them.
   */
  function memberPay(i) {
    const mb = S.members[i];
    mb.spirit = Math.max(0, mb.spirit - 2);
    S.swings++;
    return mb.spirit > 0;
  }
  function memberHit(i, j, dmg) {
    const mb = S.members[i], mob = S.mobs[j];
    const d = Math.min(dmg, mob.hp);
    if (d > 0) {
      mob.hp -= d; mob.spirit = Math.max(0, mob.spirit - 1);
      S.damage += d; if (i === 0) { S.hostDamage += d; S.hostRolled += dmg; S.hostXp += Math.floor(d * (party.xpMult || 0) + 0.5 + 1e-9); }
      if (mob.hp <= 0) { mob.alive = false; S.kills++; mb.spirit = Math.min(party.maxSpirit, mb.spirit + party.spiritOnKill); }
    }
    return d;
  }
  function mobPay(j) {
    const mob = S.mobs[j];
    mob.spirit = Math.max(0, mob.spirit - 2);
    return mob.spirit > 0;
  }
  function mobHit(j, i, dmg, t) {
    const mb = S.members[i];
    const d = Math.min(dmg, mb.hp);
    if (d > 0) {
      mb.hp -= d; mb.spirit = Math.max(0, mb.spirit - 1); S.taken += d;
      if (mb.hp <= 0) { mb.alive = false; mb.lowSince = null; S.deaths.push({ t, member: i, wave: S.wave }); }
      else if (eat && mb.hp <= eat.below) mb.lowSince = t; // (a bite waits for its timer, or for this hit when no food fitted before it)
    }
    return d;
  }
  return { S, spawn, bitesUntil, memberPay, memberHit, mobPay, mobHit, livingMobs, livingMembers, count, nth };
}

// one landed swing's damage from a cell's distribution ({ d: [damage], q: [chance] })
function draw(cell, rand) {
  let u = rand(), k = 0;
  for (; k < cell.q.length - 1; k++) { u -= cell.q[k]; if (u < 0) break; }
  return cell.d[k];
}

/**
 * One run, played to its end.
 *  setup = { party (createRun's), interval (the host's attack interval, s), gap (s between waves), waves: [[spec]] }
 *  spec = { hp, spirit, interval, swings (1; 3 for a boss), player: [[cell]], mob: [[cell]] }: the swing tables of
 *    combat.duel, player[member has Spirit][monster has Spirit] and mob[monster has Spirit][member has Spirit], each
 *    cell { hit (chance to land), d, q (the damage of a landed swing), dCrit?, qCrit? (of a landed crit: a boss's
 *    first swing) }.
 *  rand: numbers in [0, 1) (seeded).
 * -> { cleared, wipeWave (0-based, null when cleared), wavesCleared, seconds (run clock: from the first spawn to the
 *      last kill or death), waveEnds: [s], hostDamage (HP the host took off monsters), hostRolled (its hits as rolled: what the
 *      server counts and Delve XP is paid on), damage, taken, swings (party swings: one potion charge and one
 *      missile each), bites: { foodId: n }, deaths: [{ t, member, wave }], alive (members left) }
 */
export function runDungeon(setup, rand) {
  const run = createRun(setup.party), S = run.S;
  const waveEnds = [];
  let t = 0, wipeWave = null;
  for (let w = 0; w < setup.waves.length && wipeWave == null; w++) {
    if (w > 0) { t += setup.gap; run.bitesUntil(t, rand); }
    run.spawn(t, setup.waves[w]);
    let nextParty = t + setup.interval;
    const nextMob = S.mobs.map(m => t + m.spec.interval);
    for (;;) {
      // the next event: the party's tick first on a tie (DUNGEON_NOTES.tie), then the monsters in slot order
      let who = -1, at = nextParty;
      for (const m of S.mobs) if (m.alive && nextMob[m.j] < at - 1e-9) { at = nextMob[m.j]; who = m.j; }
      run.bitesUntil(at, rand);
      t = at;
      if (who < 0) {
        for (const mb of S.members) {
          if (!mb.alive) continue;
          const n = run.count(S.mobs);
          if (!n) break;
          const mob = run.nth(S.mobs, Math.floor(rand() * n));
          const aOn = run.memberPay(mb.i) ? 1 : 0, cell = mob.spec.player[aOn][mob.spirit > 0 ? 1 : 0];
          if (rand() < cell.hit) run.memberHit(mb.i, mob.j, draw(cell, rand));
        }
        nextParty = t + setup.interval;
        if (!run.count(S.mobs)) break;
      } else {
        const mob = S.mobs[who];
        for (let s = 0; s < (mob.spec.swings || 1); s++) {
          const n = run.count(S.members);
          if (!n) break;
          const mb = run.nth(S.members, Math.floor(rand() * n));
          const aOn = run.mobPay(who) ? 1 : 0, cell = mob.spec.mob[aOn][mb.spirit > 0 ? 1 : 0];
          if (rand() < cell.hit) {
            const first = s === 0 && (mob.spec.swings || 1) > 1 && cell.dCrit;
            run.mobHit(who, mb.i, first ? draw({ d: cell.dCrit, q: cell.qCrit }, rand) : draw(cell, rand), t);
          }
        }
        nextMob[who] = t + mob.spec.interval;
        if (!run.count(S.members)) { wipeWave = w; break; }
      }
    }
    if (wipeWave == null) waveEnds.push(t);
  }
  return { cleared: wipeWave == null, wipeWave, wavesCleared: waveEnds.length, seconds: t, waveEnds, hostDamage: S.hostDamage, hostRolled: S.hostRolled, hostXp: S.hostXp, damage: S.damage, taken: S.taken,
    swings: S.swings, bites: S.bites, deaths: S.deaths, alive: run.count(S.members) };
}

/**
 * `runs` runs from one seed: the means the plan needs and how sure they are.
 * opts.overhead: the seconds between two runs (RUN_OVERHEAD), for xpPerHour.
 * -> { runs, clearChance, seconds, hostDamage, hostRolled, hostXp, swings, wavesCleared (means), bites: { foodId: mean },
 *      xpPerHour (the host's Delve XP per hour of runs back to back: mean XP ÷ (mean seconds + overhead)),
 *      clearTimes: [the cleared runs' seconds, ascending],
 *      se: { seconds, hostRolled, hostXp, swings, clearChance, xpPerHour } (standard errors), wipes: { wave: share } }
 */
export function dungeonStats(setup, { runs = 2000, seed = 1, overhead = 0 } = {}) {
  const rand = seeded(seed);
  const sum = { seconds: 0, hostDamage: 0, hostRolled: 0, hostXp: 0, swings: 0, wavesCleared: 0 }, sq = { seconds: 0, hostRolled: 0, hostXp: 0, swings: 0 };
  const bites = {}, wipes = {}, clearTimes = [];
  let clears = 0, xt = 0;
  for (let k = 0; k < runs; k++) {
    const r = runDungeon(setup, rand);
    for (const f in sum) sum[f] += r[f];
    for (const f in sq) sq[f] += r[f] * r[f];
    xt += r.hostXp * r.seconds;
    for (const id in r.bites) bites[id] = (bites[id] || 0) + r.bites[id];
    if (r.cleared) { clears++; clearTimes.push(r.seconds); } else wipes[r.wipeWave] = (wipes[r.wipeWave] || 0) + 1;
  }
  const mean = f => sum[f] / runs, vr = f => Math.max(0, sq[f] / runs - mean(f) * mean(f)), se = f => Math.sqrt(vr(f) / runs);
  const pc = clears / runs;
  for (const id in bites) bites[id] /= runs;
  for (const w in wipes) wipes[w] /= runs;
  clearTimes.sort((a, b) => a - b);
  // runs back to back: XP per second is mean XP ÷ mean seconds (each run a renewal); its standard error by the delta
  // method on the two means, with their covariance
  const X = mean('hostXp'), T = mean('seconds') + overhead, ratio = T > 0 ? X / T : 0, cov = xt / runs - X * mean('seconds');
  const seRatio = T > 0 ? Math.sqrt(Math.max(0, vr('hostXp') - 2 * ratio * cov + ratio * ratio * vr('seconds')) / runs) / T : 0;
  return { runs, clearChance: pc, seconds: mean('seconds'), hostDamage: mean('hostDamage'), hostRolled: mean('hostRolled'), hostXp: X, swings: mean('swings'), wavesCleared: mean('wavesCleared'), bites,
    xpPerHour: ratio * 3600, clearTimes,
    se: { seconds: se('seconds'), hostRolled: se('hostRolled'), hostXp: se('hostXp'), swings: se('swings'), clearChance: Math.sqrt(pc * (1 - pc) / runs), xpPerHour: seRatio * 3600 }, wipes };
}

/**
 * dungeonStats, kept: the same run, runs, seed and overhead are the same seeded runs, so their figures are worked
 * out once and handed out again (read-only: the callers share them). Solve after solve of an account that has not
 * changed asks for the same runs. `plan` is dungeonPlan's: its key names everything the runs read, and a kept answer
 * is found by it without building the run's swings at all. (The key is kept as two 53-bit hashes of that content
 * with its length: two different runs share one with a chance of about 1 in 10^31 a pair.) The newest STATS_KEPT
 * answers are kept.
 */
const STATS_KEPT = 6000, kept = new Map();
function hash53(str, seed) {
  let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}
export function dungeonStatsKept(plan, { runs = 2000, seed = 1, overhead = 0 } = {}) {
  if (!plan.key) return dungeonStats(plan.setup(), { runs, seed, overhead });
  const key = plan.key + '|' + runs + '|' + seed + '|' + overhead;
  let s = kept.get(key);
  if (s) { kept.delete(key); kept.set(key, s); return s; }
  s = dungeonStats(plan.setup(), { runs, seed, overhead });
  kept.set(key, s);
  if (kept.size > STATS_KEPT) kept.delete(kept.keys().next().value);
  return s;
}

/**
 * A run of `raid` named before it is built: { key, ammoId, setup() } or null as dungeonSetup (same arguments).
 * `key` is everything dungeonSetup's answer is worked out from: the party's size, the Spirit it starts with, its
 * food, the XP multiplier, the respawn reduction, each wave's monsters with their scale, and each monster's duel by
 * its inputs (combat.duelSig); null when `combat` has no duelSig (the run is then not kept). `ammoId` is the
 * ammunition the swings fire, and setup() builds the run (dungeonSetup) when its swings are needed.
 */
export function dungeonPlan(combat, mobTypes, p, raid, opts = {}) {
  let built, done = false;
  const setup = () => { if (!done) { built = dungeonSetup(combat, mobTypes, p, raid, opts); done = true; } return built; };
  if (!combat.duelSig) { const s = setup(); return s && { key: null, ammoId: s.ammoId, setup }; }
  const clones = opts.clones == null ? 4 : opts.clones;
  const sigs = [], at = new Map(), waves = [];
  let ammoId = null, first = true;
  for (const w of raidWaves(raid)) {
    const row = [];
    for (const { id, scale } of w) {
      if (!combat.encById[id] && mobTypes && mobTypes[id]) combat.encById[id] = { taskId: id, name: id, mobs: [{ mobType: id }] };
      const k = id + '|' + scale;
      if (!at.has(k)) {
        const d = combat.duelSig(p, id, { scale, loadoutId: opts.loadoutId, ...(opts.potions ? { potions: opts.potions } : {}), ...(opts.noAmmo ? { noAmmo: true } : {}), ...(opts.planAmmo ? { planAmmo: true } : {}) });
        if (!d) return null;
        if (first) { ammoId = d.ammoId; first = false; }
        at.set(k, sigs.length); sigs.push(d.sig);
      }
      row.push([id, scale, at.get(k)]);
    }
    waves.push(row);
  }
  const reduction = opts.reduction != null ? opts.reduction : combat.respawnReduction ? combat.respawnReduction(p) : 0;
  const content = JSON.stringify([clones, opts.spirit != null ? opts.spirit : p.spiritPoints == null ? null : p.spiritPoints, opts.eat || null, opts.xpMult || 0, reduction, waves, sigs]);
  return { key: content.length + ':' + hash53(content, 1) + ':' + hash53(content, 2), ammoId, setup };
}

/** A boss swings three times per attack, the first a crit when it lands (raids.json; seen for the Slime Monarch). */
export const BOSS_SWINGS = 3;
export const isBoss = id => /(^|_)boss$/.test(id);

/**
 * A tiered dungeon's waves in play order (raids.json: `waves`, then `corruptedWave`, then `bossWave`), each slot with
 * the factor on its combat levels: a corrupted wave's outer four × 1.25 and its centre × 1.5; a boss wave's escort
 * "x1, x2, BOSS, x2, x1" (× 1.25, × 1.5, the boss itself never corrupted, × 1.5, × 1.25). Seen: with the Life levels
 * so scaled and rounded up, the Feeble Dungeon's waves hold the 3,740 HP the server counts for the run.
 * -> [[{ id, scale }]]
 */
export function raidWaves(raid) {
  const out = (raid.waves || []).map(w => w.map(id => ({ id, scale: 1 })));
  if (raid.corruptedWave && raid.corruptedWave.length) out.push(raid.corruptedWave.map((id, s) => ({ id, scale: s === 2 ? 1.5 : 1.25 })));
  if (raid.bossWave && raid.bossWave.length) out.push(raid.bossWave.map((id, s) => ({ id, scale: s === 2 ? 1 : (s === 1 || s === 3 ? 1.5 : 1.25) })));
  return out;
}

/**
 * The bites the party can take, from account p: the Auto-eat settings (Eat below, the waste limit), the bite timer
 * (5 s less 0.25 s per Hot Sauce), the Food Saver, and the foods in the bank with what a bite of each heals.
 * `maxHP`: a member's max HP; `items`: the game's items; `talentFoodHeal`: the talents' food heal.
 */
export function partyEat(p, maxHP, items, talentFoodHeal = 0) {
  const st = eatSettings(p), foods = [];
  for (const b of (p && p.bank) || []) {
    const it = b && items && items[b.itemId], qty = b && (b.qty || b.count || 0);
    if (it && it.healHP > 0 && qty > 0) foods.push({ id: b.itemId, heal: healPerBite(it.healHP, p, talentFoodHeal), qty });
  }
  return { below: st.below * maxHP, waste: st.waste, cooldown: Math.max(1, 5 - unlockCount(p, 'hotsauces') * R.HOT_SAUCE_EAT_COOLDOWN_REDUCTION_S), delay: EAT_DELAY, saver: foodSaver(p), foods };
}

/**
 * The run of `raid` by account p and `clones` clones, as runDungeon and dungeonStats take it, or null when a monster
 * of it has no fight (combat.duel). opts: { clones (4), loadoutId, eat (partyEat's; null: no food), spirit (the
 * Spirit each member starts with; default the account's now), reduction (the host's respawn reduction; default
 * combat.respawnReduction(p)), potions (combat.duel's: the potions in effect; default the account's), xpMult (Delve
 * XP per damage: the tier's multiplier × (1 + the XP bonus)) }.
 * `mobTypes` (mobs.json): a wave's monsters are mob types, given an encounter of their own here when they have none.
 */
export function dungeonSetup(combat, mobTypes, p, raid, opts = {}) {
  const clones = opts.clones == null ? 4 : opts.clones;
  let party = null, interval = null, ammoId = null;
  const waves = [], duels = new Map();
  for (const w of raidWaves(raid)) {
    const specs = [];
    for (const { id, scale } of w) {
      if (!combat.encById[id] && mobTypes && mobTypes[id]) combat.encById[id] = { taskId: id, name: id, mobs: [{ mobType: id }] };
      const k = id + '|' + scale;
      if (!duels.has(k)) duels.set(k, combat.duel(p, id, { scale, loadoutId: opts.loadoutId, ...(opts.potions ? { potions: opts.potions } : {}), ...(opts.noAmmo ? { noAmmo: true } : {}), ...(opts.planAmmo ? { planAmmo: true } : {}) }));
      const d = duels.get(k);
      if (!d) return null;
      if (!party) {
        party = { members: clones + 1, hp: d.playerHP, spirit: Math.min(opts.spirit != null ? opts.spirit : p.spiritPoints == null ? d.maxSpirit : p.spiritPoints, d.maxSpirit), maxSpirit: d.maxSpirit, spiritOnKill: d.spiritOnKill, eat: opts.eat || null, xpMult: opts.xpMult || 0 };
        interval = d.player[0][0].interval;
        ammoId = d.ammoId || null;
      }
      specs.push({ id, scale, hp: d.mobHP, spirit: d.mobSpirit, interval: d.mob[0][0].interval, swings: isBoss(id) ? BOSS_SWINGS : 1, player: d.player, mob: d.mob });
    }
    waves.push(specs);
  }
  // (ammoId: the ammunition every swing of the party fires, with opts.planAmmo and a set that wears one its style takes)
  return { party, interval, ammoId, gap: waveGap(opts.reduction != null ? opts.reduction : combat.respawnReduction ? combat.respawnReduction(p) : 0, clones), waves };
}
