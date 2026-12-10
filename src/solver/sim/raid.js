// Raids in the simulator: one wave of a dungeon fought by a party (the host and its clones), the gap between
// waves, and which slots of a wave are corrupted.
//
// What the game publishes: raids follow the combat rules of normal fights (patch note: ammo, combat and spirit
// potions, auto-eat), so every attack is the game's own attack roll, as in fight.js; the waves, the corrupted wave
// and the boss wave (raids.json, with its developer comment on corruption and on the boss's three swings); the gap
// between waves (Constants RAID_WAVE_RESPAWN_*, the lobby's own label).
//
// What runs on the server and is read as readings.js and the register say:
//   who attacks whom: each attack picks one of those still standing on the other side, every one alike
//     (raid.targets);
//   the clocks: every member and every mob attacks once per interval of its own, the first a full interval after
//     the wave appears; on the same moment the mobs strike first, then the bites, then the members
//     (combat.firstAttack, combat.mob, food.autoEat);
//   each swing of a boss's attack picks a member of its own, another one while there is one (raid.boss);
//   spirit as in a slay fight: an attack spends its share before it is resolved, a damaging hit taken spends one
//     (combat.spirit); a member who is out of HP is out of the wave (it comes back between waves: raid.death).
// What gear adds, played as its published text says (an estimate, rule combat.specials): a member's resurrect (the
// Nomad and Strider Wraps: once a run a killing blow leaves it at a share of its max HP and heals every other
// member standing by a share of theirs); a special's own target ("always strike the lowest-health enemy"); a taunt
// (every enemy's next attack is on the member).

import { PLAN } from './readings.js';

/** The seconds between a cleared wave and the next: the base less every member's respawn cut, a clone's cut one
 *  second (RAID_CLONE_RESPAWN_PENALTY) under its host's. `cut`: the host's respawn reduction in seconds. */
export function waveGap(G, cut, clones) {
  return Math.max(G.RAID_WAVE_RESPAWN_MIN, G.RAID_WAVE_RESPAWN_BASE - cut - clones * (cut - G.RAID_CLONE_RESPAWN_PENALTY));
}

/**
 * The stat multiplier of each slot of a wave of `size` mobs (0: not corrupted). kind 'corrupted': one corruption
 * step (`step`, 1.25) on the outer slots and two on the centre; 'boss': the boss in the centre is left alone, the
 * slots beside it carry two steps and the outer ones one (raids.json's comment; rule raid.corruption).
 */
export function slotGrowth(kind, size, step) {
  const centre = Math.floor(size / 2), two = 1 + 2 * (step - 1);
  return Array.from({ length: size }, (_, i) => {
    if (kind === 'corrupted') return i === centre ? two : step;
    if (kind === 'boss') return i === centre ? 0 : Math.abs(i - centre) === 1 ? two : step;
    return 0;
  });
}

/**
 * One wave, from the moment its mobs appear until they or the party are all out of HP.
 * party: [{ hp, spirit, interval, first?, biteReady?, dead?, died? (times it ran out of HP), maxHp? (its own, else
 *   `maxHp`), rise?: { hpPct, allyHealPct } (its resurrect), risen? (used in this run) }], changed in place (first:
 *   seconds to the member's first attack where that is not one interval; biteReady: the run's clock from which it
 *   may eat again).
 * mobs: [{ hp, interval, swings? }] (swings: how often one attack of the mob swings, 1 unless told).
 * strike(i, j, spirit, target): the final damage of one attack of member i on mob j (spirit: the member has some
 *   left). target: { hp, maxHp } of the mob; the strike may write on it `splash` (damage every other mob standing
 *   takes; such blows are marked `splash`), `heal` (HP the member gets back, up to `maxHp` of the party) and `next`
 *   (the share of an interval to the member's next attack).
 *   A strike may also write `taunt`: every mob standing attacks this member with its next attack; `delay`: the
 *   share of the mob's interval its next attack comes later; `sunder`: the share of dodge and defence every mob
 *   standing loses, once (kept as `sundered` on each mob's marks); `arcs`: [damage, ...], each dealt to one more
 *   mob the strike has not struck yet, picked like a target, while there is one (marked `splash` too).
 *   target.others: how many other mobs stand; target.foe: the mob's own marks, kept for the wave and handed to
 *   every strike on it.
 * A member's `venge` ({ seconds, healPct }: a Vengeance worn): a blow that would kill it is survived at 1 HP and
 *   that share of its max HP, and the mob takes the blow as a blow of the member's; it serves again once `seconds`
 *   have passed on the run's clock (the member's `vengeReady`). It comes before the member's resurrect.
 * struck(j, i, spirit, k, how): the final damage of swing k of an attack of mob j on member i (how.taunted: the
 *   attack was drawn by the member's taunt).
 * pick(n): which of n still standing is attacked, 0 to n - 1.
 * aim(i, [{ mob, hp, maxHp }]): the mob member i attacks among those standing, or null for `pick`.
 * food: auto-eat, or nothing: { cooldown, wants(member), take(member) → HP given (0: nothing fit) }.
 * clock: the run's clock when the wave appears. onKill(i, j): member i took mob j's last HP.
 * spiritLow(member): called after every event that spent a member's spirit, once it is resolved.
 * Returns { seconds, cleared, wiped, blows: [{ by, mob, damage (the HP it counted for), at, kill? }],
 * attacks: { party, mobs }, bites, taken, risen (resurrects used) }.
 */
export function raidWave({ G, party, mobs, strike, struck, pick, readings = PLAN, food = null, clock = 0, onKill = null, spiritLow = null, maxHp = Infinity, aim = null }) {
  const out = { seconds: 0, cleared: false, wiped: false, blows: [], attacks: { party: 0, mobs: 0 }, bites: 0, taken: 0, risen: 0 };
  const most = m => (m.maxHp !== undefined ? m.maxHp : maxHp);
  const overkill = readings['combat.overkill'];
  const foes = mobs.map(m => ({ hp: m.hp, max: m.hp, interval: m.interval, swings: m.swings || 1, next: m.interval, marks: {} }));
  const next = party.map(m => (m.dead ? Infinity : m.first !== undefined ? m.first : m.interval));
  const standing = list => list.map((x, i) => i).filter(i => (list === party ? !party[i].dead : foes[i].hp > 0));
  const biteWhen = (m, now) => (food && !m.dead && food.wants(m) ? Math.max(now, (m.biteReady || 0) - clock) : Infinity);
  const bite = party.map(m => biteWhen(m, 0));
  // a blow of member `by` on mob k
  const land = (by, k, dealt, at, splash) => {
    const f = foes[k], blow = { by, mob: k, damage: overkill ? dealt : Math.min(dealt, f.hp), at };
    if (splash) blow.splash = true;
    f.hp -= dealt;
    if (f.hp <= 0) { blow.kill = true; if (onKill) onKill(by, k); }
    out.blows.push(blow);
  };
  for (;;) {
    // the next event: a mob's attack, then a bite, then a member's attack, each side in slot order
    let kind = null, who = -1, at = Infinity;
    foes.forEach((f, j) => { if (f.hp > 0 && f.next < at) { kind = 'mob'; who = j; at = f.next; } });
    bite.forEach((t, i) => { if (t < at) { kind = 'bite'; who = i; at = t; } });
    next.forEach((t, i) => { if (t < at) { kind = 'member'; who = i; at = t; } });
    out.seconds = at;
    if (kind === 'mob') {
      const foe = foes[who], hit = new Set();
      foe.next += foe.interval; out.attacks.mobs++;
      // each swing of the attack picks a member the attack has not swung at yet, while there is one (raid.boss)
      for (let k = 0; k < foe.swings; k++) {
        const alive = standing(party), fresh = alive.filter(i => !hit.has(i)), from = fresh.length ? fresh : alive;
        // a taunt draws the whole attack on its member, while it stands
        const drawn = foe.drawn !== undefined && !party[foe.drawn].dead;
        const i = drawn ? foe.drawn : from[pick(from.length)], m = party[i];
        hit.add(i);
        const damage = struck(who, i, m.spirit > 0, k, { taunted: drawn });
        if (k === foe.swings - 1) delete foe.drawn;
        if (!(damage > 0)) continue;
        m.spirit = Math.max(0, m.spirit - G.SPIRIT_DRAIN_PER_HIT_TAKEN);
        if (damage >= m.hp && m.venge && clock + at >= (m.vengeReady || 0)) {
          // its Vengeance: the blow that would kill is survived at 1 HP and its heal, and the mob takes the blow
          m.vengeReady = clock + at + m.venge.seconds;
          out.taken += m.hp - 1;
          m.hp = Math.min(most(m), 1 + Math.floor((m.venge.healPct || 0) * (most(m) === Infinity ? 0 : most(m))));
          land(i, who, damage, at);
          if (!standing(foes).length) { out.cleared = true; return out; }
          if (spiritLow) spiritLow(m);
          bite[i] = biteWhen(m, at);
          if (foe.hp <= 0) break; // the mob fell to its own blow: its other swings are not made
          continue;
        }
        out.taken += damage;
        m.hp = Math.max(0, m.hp - damage);
        if (m.hp <= 0 && m.rise && !m.risen) {
          // its resurrect: the killing blow leaves it at a share of its max HP and heals the others standing
          m.risen = true; out.risen++;
          m.hp = Math.max(1, Math.floor(m.rise.hpPct * most(m)));
          for (const o of party) if (o !== m && !o.dead) o.hp = Math.min(most(o), o.hp + Math.floor((m.rise.allyHealPct || 0) * most(o)));
          party.forEach((o, x) => { if (!o.dead) bite[x] = biteWhen(o, at); });
        }
        if (m.hp <= 0) {
          m.dead = true; m.died = (m.died || 0) + 1; next[i] = Infinity; bite[i] = Infinity;
          if (!standing(party).length) { out.wiped = true; return out; }
          continue;
        }
        if (spiritLow) spiritLow(m);
        bite[i] = biteWhen(m, at);
      }
      continue;
    }
    if (kind === 'bite') {
      const m = party[who];
      if (food.take(m) > 0) { out.bites++; m.biteReady = clock + at + food.cooldown; bite[who] = biteWhen(m, at); } else bite[who] = Infinity; // nothing fit to eat until more HP is lost
      continue;
    }
    const m = party[who], alive = standing(foes);
    const aimed = aim ? aim(who, alive.map(k => ({ mob: k, hp: foes[k].hp, maxHp: foes[k].max }))) : null;
    const j = aimed !== null && aimed !== undefined ? aimed : alive[pick(alive.length)], foe = foes[j];
    out.attacks.party++;
    m.spirit = Math.max(0, m.spirit - G.SPIRIT_DRAIN_PER_ATTACK);
    const target = { hp: foe.hp, maxHp: foe.max, foe: foe.marks, others: alive.length - 1 }, damage = strike(who, j, m.spirit > 0, target);
    next[who] += m.interval * (target.next ?? 1);
    if (target.delay > 0) foe.next += foe.interval * target.delay;
    land(who, j, damage, at);
    // what a special adds to the strike: damage to every other mob standing, HP back to the member
    if (target.splash > 0) for (const k of alive) if (k !== j) land(who, k, target.splash, at, true);
    if (target.arcs) {
      const reached = new Set([j]);
      for (const dealt of target.arcs) {
        const open = alive.filter(k => !reached.has(k) && foes[k].hp > 0);
        if (!open.length) break;
        const k = open[pick(open.length)];
        reached.add(k); land(who, k, dealt, at, true);
      }
    }
    if (target.sunder > 0) for (const k of alive) if (foes[k].marks.sundered === undefined) foes[k].marks.sundered = target.sunder;
    if (target.heal > 0) { m.hp = Math.min(most(m), m.hp + target.heal); bite[who] = biteWhen(m, at); }
    if (target.taunt) for (const f of foes) if (f.hp > 0) f.drawn = who;
    if (spiritLow) spiritLow(m);
    if (!standing(foes).length) { out.cleared = true; return out; }
  }
}
