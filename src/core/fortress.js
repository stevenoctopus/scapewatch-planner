// The Fortress (skilling raid, "gauntlet" in the game's code): a run simulated from the game's own rules.
//
// From the client (Constants + the Fortress meter's tooltips, build bb1d2538):
//  - 5 members (clones count), one role each: fish/cook → health, mine/smith → melee, forage/craft → range,
//    invoke/imbue → magic, farm/brew → defense. Every army stat starts at 10.
//  - A processed item of tier t deposits round(2 × 1.35^t) points of the role's stat (raw items a third).
//  - First wave after 120 s, then one every 20 s. A round is fought every 1.5 s: the army deals
//    (melee + range + magic) × (1 − waveDefense / (waveDefense + 600)); the wave's attack is split over three lanes
//    and each lane is blocked by shield / (shield + 600), shield = defense × 1.5 + that lane's force.
//  - Wave health = round(32·w·growth·section), attack ≈ w·1.06^w over three lanes, defense = round(1.5·w).
//  - The run ends when army health reaches 0, or when three waves are stacked and the next lands.
//  - Milestones: Banners at waves 20…140 (team), Ledgers at 800…85,000 points deposited by you in one run.
//  - Tiered rares: one roll per cleared wave, bands open at waves 1, 21, … 121; you need over 5% of the deposits.
//
// Measured from live runs (7 Dec 2026, docs/mechanics.md "Fortress: measured"):
//  - Both hits are rounded: army hit = round(…), enemy hit = round(sum of the three lanes). Every round matched.
//  - The first round is fought 1.5 s after a wave lands on an empty field; the wave hits back in every round,
//    the one that kills it included, and a wipe in that round means the wave isn't cleared.
//  - An action inside the Fortress takes the normal action time ÷ 10. Gathering fails at the normal success chance
//    (time lost); the bag holds 28 + 4 per satchel owned (INVENTORY_SLOTS, SATCHEL_SLOTS_PER; lobby `bagSlots`); a failed process destroys the item.
//  - A bag is one trip: base → gather spot (257 steps) → gather a bag → process spot (103 steps) → process it →
//    base (257 steps) → deposit. Same distances for all five roles. Steps per second are the game's
//    totalMovementSpeed (Vigor base 10 + (v + 1)(0.1 + 0.0005 v), × (1 + move bonus)); a clone walks at
//    GAUNTLET_CLONE_MOVE_MULT 0.9 of that (sim/rates.js fortressCalFor; the lobby's `move.steps` match it).
//    Clones act at your speed.
//  - Live rare odds per cleared wave = 0.0002381 × waves into the band (T1 matched waves 1–11). The game says the odds
//    rise to a maximum and then stay; GAUNTLET_RARE_CAP_L = 64 puts that at 64 waves (1.52 %), to be confirmed by a
//    deeper run. Recorded odds (knowledge) override the formula where they exist. A hit rolls only among the band's
//    items you are missing (from the player), so a band takes exactly one hit per missing item.
//  - Fortify XP (only skill paid): every action of yours earns (1 + 0.36 × max(1, wave)), a quarter on a fail,
//    wave = the wave number showing when it happens; it is paid when you deposit, what you carry is paid when the
//    run ends, and the end also pays waves cleared². Checked on recorded bags (68 vs 67.3, 115 vs 113.5, 217 vs
//    212.6) and a run's total (986 = three bags + 586 at the end). fitXp() re-checks it on your recorded bags.

const ROLES = { fish: ['fish', 'cook', 'health'], mine: ['mine', 'smith', 'melee'], forage: ['forage', 'craft', 'range'], invoke: ['invoke', 'imbue', 'magic'], farm: ['farm', 'brew', 'defense'] };
export const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const LEDGERS = [800, 2850, 6050, 17000, 31750, 53250, 85000];
const BANNERS = [20, 40, 60, 80, 100, 120, 140];
const BAND_START = [1, 21, 41, 61, 81, 101, 121];
const BAND_KEYS = ['t1', 't2', 't3', 't4', 't5', 'c', 'c7'];
const K = 600, SHIELD_W = 1.5, ROUND = 1.5, FIRST = 120, EVERY = 20, STACK_CAP = 3;
const ACTION_DIV = 10, BAG = 28, SPOT_STEPS = 257, PROCESS_STEPS = 103, BASE_STEPS = { you: 10, clone: 9 };
const RARE_BASE = 0.0002381, RARE_CAP_L = 64, RARE_MIN_SHARE = 0.05;
/** The ten role skills (a gather and a process skill per role, ROLES order); clones use your levels. */
export const ROLE_SKILLS = Object.freeze(Object.values(ROLES).flatMap(([g, pr]) => [g, pr]));
export const FORTRESS = { ROLES, LEDGERS, BANNERS, BAND_START, BAND_KEYS, BAG, SPOT_STEPS, PROCESS_STEPS, BASE_STEPS, ACTION_DIV, RARE_BASE, RARE_CAP_L, RARE_MIN_SHARE };

/**
 * When a movement potion starts to drain in a run (seconds): when wave `fromWave` lands (wave w lands at 120 + 20 (w − 1)
 * s), so 0 for a potion that drains from the start (fromWave 0 or none). The game's GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE
 * is 6 (220 s); that it means this is unproven (rates.js FORTRESS_POTION_DRAIN_NOTE).
 */
export const potionDrainStart = fromWave => (fromWave >= 1 ? FIRST + (fromWave - 1) * EVERY : 0);

const section = w => (w >= 1 ? Math.floor(w / 20) : 0);
const XP_BASE = 1, XP_PER_WAVE = 0.36, XP_FAIL = 0.25;
/** Average of max(1, wave showing) over [a, b] seconds of a run (actions spread evenly over a phase). */
function avgWaveW(a, b) {
  if (!(b > a)) return Math.max(1, waveAt(a));
  let sum = 0, x = a;
  while (x < b) {
    const w = waveAt(x), end = w === 0 ? FIRST : FIRST + w * EVERY;
    const y = Math.min(b, end);
    sum += Math.max(1, w) * (y - x); x = y;
  }
  return sum / (b - a);
}
/** The wave number the game shows at time t of a run (the last wave that has landed; 0 before the first). */
export const waveAt = t => (t < FIRST ? 0 : Math.floor((t - FIRST) / EVERY) + 1);
export function waveHealth(w) {
  const s = section(w);
  const sec = Math.pow(1.55, Math.min(5, s)) * Math.pow(1.06, Math.max(0, s - 5));
  const g = w <= 100 ? Math.pow(1.039, w) : Math.pow(1.039, 100) * Math.pow(1.022, w - 100);
  return Math.round(32 * w * g * sec);
}
export const waveAttack = w => Math.round(w * Math.pow(1.06, w));
export const waveDefense = w => Math.round(1.5 * w);
export const depositValue = tier => Math.round(2 * Math.pow(1.35, tier || 0));
/**
 * The wave's attack per lane. The server splits it unevenly at random (w6: 4/3/2, w12: 6/7/11; each lane rounded,
 * so the lanes add up to about w·1.06^w) and sends the split in gauntlet_wave_start. Ahead of time, a third each.
 */
export function waveLanes(w) { const a = w * Math.pow(1.06, w) / 3; return { melee: a, range: a, magic: a }; }
/** One round: the army's hit on a wave, and that wave's hit on the army. */
export function armyHit(st, w) { return armyHitDef(st, waveDefense(w)); }
/** armyHit against a wave of defense d (waveDefense(w), worked out once per wave by run / runFrom). */
const armyHitDef = (st, d) => Math.round((st.melee + st.range + st.magic) * (1 - d / (d + K)));
/** A wave as it lands: its health, and its lanes and defense, which stay the same while it is on the field. */
const landed = w => ({ w, hp: waveHealth(w), lanes: waveLanes(w), def: waveDefense(w) });
export function enemyHit(st, lanes) {
  let dmg = 0;
  for (const l of ['melee', 'range', 'magic']) { const sh = st.defense * SHIELD_W + st[l]; dmg += lanes[l] * (1 - sh / (sh + K)); }
  return Math.round(dmg);
}
/**
 * Chance of a band's rare from clearing wave w. `measured` (optional) = { [wavesIntoBand]: chance } recorded live.
 */
export function rareChance(w, band, measured) {
  const into = w - BAND_START[band] + 1;
  if (into < 1) return 0;
  const n = Math.min(into, RARE_CAP_L);
  if (measured && measured[band] && measured[band][n] != null) return measured[band][n];
  return n * RARE_BASE;
}

/**
 * Check of the XP formula on recorded bags: fits xp ≈ a·(S + ¼F) + b·(Σw' + ¼Σw' on fails), w' = max(1, wave), so
 * a ≈ 1 and b ≈ 0.36 confirm it. S/F = your successful/failed actions for the bag. ends: [{ waves, endXp }] → c.
 * → { a, b, c, n, rmse, mean } or null with fewer than 6 bags.
 */
export function fitXp(samples, ends) {
  const xs = (samples || []).filter(x => x && x.bag && x.bag.s + x.bag.f > 0 && x.xp > 0);
  if (xs.length < 6) return null;
  let aa = 0, ab = 0, bb = 0, ay = 0, by = 0;
  const rows = xs.map(x => [x.bag.s + 0.25 * x.bag.f, x.bag.sw + 0.25 * x.bag.fw, x.xp]);
  for (const [A, B, y] of rows) { aa += A * A; ab += A * B; bb += B * B; ay += A * y; by += B * y; }
  const det = aa * bb - ab * ab;
  if (!(Math.abs(det) > 1e-9)) return null;
  const a = (ay * bb - by * ab) / det, b = (by * aa - ay * ab) / det;
  let se = 0, sy = 0;
  for (const [A, B, y] of rows) { se += Math.pow(a * A + b * B - y, 2); sy += y; }
  let c = null, w4 = 0, wy = 0;
  for (const e of ends || []) if (e && e.waves > 0 && e.endXp > 0) { w4 += Math.pow(e.waves, 4); wy += e.endXp * e.waves * e.waves; }
  if (w4 > 0) c = wy / w4;
  return { a, b, c, n: rows.length, rmse: Math.sqrt(se / rows.length), mean: sy / rows.length };
}

export function createFortressModel({ skilling }) {
  const lvl = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const tierAt = L => TIER_LEVELS.reduce((t, lv, i) => (L >= lv ? i : t), 0);

  /** Steps per second: the lobby's figure when known, else the base speed (no move bonus assumed). */
  const stepsOf = (cal, clone) => (cal && cal.steps && cal.steps[clone ? 'clone' : 'you']) || BASE_STEPS[clone ? 'clone' : 'you'];

  /**
   * One member in a role (clones use your levels): one bag trip.
   * → { role, stat, tier, trip (s), walk (s), points per bag, points per second, actions per bag }
   */
  function member(p, role, cal, clone) {
    const [g, pr, stat] = ROLES[role];
    const tier = Math.min(tierAt(lvl(p, g)), tierAt(lvl(p, pr)));
    const req = TIER_LEVELS[tier];
    const bag = (cal && cal.bag) || BAG;
    const dg = skilling.durationFor(p, g, req) / ACTION_DIV, dp = skilling.durationFor(p, pr, req) / ACTION_DIV;
    const sg = Math.max(0.05, skilling.successChance(p, g, req)), sp = Math.max(0.05, skilling.successChance(p, pr, req));
    const dbl = skilling.doubleOrSave ? skilling.doubleOrSave(p, g, req) : 0;
    const save = skilling.doubleOrSave ? skilling.doubleOrSave(p, pr, req) : 0;
    const gatherActs = bag / (sg * (1 + dbl));
    const procActs = bag / (1 - sp * save);           // a saved success keeps its raw item for another try
    const made = procActs * sp;                         // processed items per bag
    const walk = (2 * SPOT_STEPS + PROCESS_STEPS) / stepsOf(cal, clone);
    const steps = stepsOf(cal, clone);
    const gT = gatherActs * dg, pT = procActs * dp;
    const trip = walk + gT + pT;
    const points = made * depositValue(tier);
    // where in the trip the actions happen (for XP by wave): mid-gather and mid-process, seconds after leaving base
    const g0 = SPOT_STEPS / steps, p0 = g0 + gT + PROCESS_STEPS / steps;
    const gW = gatherActs * (sg + XP_FAIL * (1 - sg)), pW = procActs * (sp + XP_FAIL * (1 - sp)); // XP weight per bag
    return { role, stat, tier, clone: !!clone, trip, walk, points, pps: points / trip, actions: gatherActs + procActs, g0, gT, p0, pT, gW, pW };
  }

  /**
   * Movement potion charges a member's trip uses (one per step walked, R.MOVEMENT_POTION_LOOKUP) between run times
   * `from` and `upto`, for a trip that left base at s0: its three walks (base → gather spot, gather spot → process
   * spot, process spot → base) at the member's speed, each counted for the part of it inside [from, upto].
   */
  function walkedSteps(x, s0, from, upto) {
    let n = 0;
    const seg = (a, b, steps) => {
      const lo = Math.max(s0 + a, from), hi = Math.min(s0 + b, upto);
      if (hi > lo && b > a) n += steps * (hi - lo) / (b - a);
    };
    seg(0, x.g0, SPOT_STEPS);
    seg(x.g0 + x.gT, x.p0, PROCESS_STEPS);
    seg(x.p0 + x.pT, x.trip, SPOT_STEPS);
    return n;
  }

  /**
   * A run. roles: your role (string) with clones in the other four, or { you, clones: [4 roles] }.
   * cal: { steps: { you, clone }, bag, rare: measured odds, xpBonus } from the lobby and your runs.
   * policy (optional): (snapshot) → your role for your next trip; called each time you deposit.
   * mk (optional): (role, clone) → member(p, role, cal, clone), e.g. memoised by bestParty (p and cal fixed there).
   * → { waves, seconds, deposits (yours), team, reason, clears, banners, ledgers, rareShare, team members }
   */
  function run(p, roles, cal, policy, mk = (r, clone) => member(p, r, cal, clone)) {
    // a movement potion (cal.potion, rates.js fortressCalFor: the speed is in cal.steps already): the charges your
    // walking uses from its drain start on (and the clones' with cal.potion.clones)
    const pot = cal && cal.potion, drainAt = pot ? potionDrainStart(pot.drainFromWave) : Infinity;
    let charges = 0;
    const drains = k => !!pot && (k === 0 || !!pot.clones);
    const you = typeof roles === 'string' ? roles : roles.you;
    const cloneRoles = typeof roles === 'string' ? Object.keys(ROLES).filter(r => r !== you) : roles.clones;
    const team = [mk(you, false), ...cloneRoles.map(r => mk(r, true))];
    const next = team.map(x => x.trip);                 // everyone starts at base: first deposit after one trip
    const st = { health: 10, melee: 10, range: 10, magic: 10, defense: 10 };
    let hp = 10, t = 0, nextWave = FIRST, nextRound = Infinity, w = 0, cleared = 0, mine = 0, all = 0, reason = 'time', xp = 0;
    const bonus = 1 + (cal && cal.xpBonus ? cal.xpBonus : 0);
    // XP of your actions from trip start s0 up to time `upto` (a whole trip when upto ≥ s0 + trip)
    const tripXp = (x, s0, upto) => {
      let v = 0;
      const part = (from, len, wt) => {
        const a = s0 + from, b = Math.min(s0 + from + len, upto);
        if (b <= a || !(len > 0)) return;
        v += wt * ((b - a) / len) * (XP_BASE + XP_PER_WAVE * avgWaveW(a, b));
      };
      part(x.g0, x.gT, x.gW); part(x.p0, x.pT, x.pW);
      return v * bonus;
    };
    const stack = [];
    const clears = [];
    const MAX_T = (cal && cal.maxSeconds) || 6 * 3600;
    while (t < MAX_T) {
      let i = -1, tn = Math.min(nextWave, nextRound);
      for (let k = 0; k < next.length; k++) if (next[k] < tn) { tn = next[k]; i = k; }
      t = tn;
      if (i >= 0) {
        const x = team[i];
        st[x.stat] += x.points; all += x.points;
        if (x.stat === 'health') hp += x.points;
        if (drains(i)) charges += walkedSteps(x, t - x.trip, drainAt, t);
        if (i === 0) {
          mine += x.points;
          xp += tripXp(x, t - x.trip, t);
          if (policy) {
            const r = policy({ t, wave: w, stack: stack.map(s => ({ ...s })), stats: { ...st }, hp, team, next: [...next] });
            if (r && r !== x.role) team[0] = mk(r, false);
          }
        }
        next[i] = t + team[i].trip;
        continue;
      }
      if (t === nextWave) {
        if (stack.length >= STACK_CAP) { reason = 'overrun'; break; }
        w++; stack.push(landed(w)); nextWave += EVERY;
        if (nextRound === Infinity) nextRound = t + ROUND;
        continue;
      }
      // a round: the army hits the oldest wave, every wave on the field hits back
      const front = stack[0];
      front.hp -= front.def != null ? armyHitDef(st, front.def) : armyHit(st, front.w);
      for (const s of stack) hp -= enemyHit(st, s.lanes || waveLanes(s.w));
      // a wipe wins over a kill in the same round: the wave isn't counted (live runs 7 Dec: wave 12 and 16)
      if (hp <= 0) { reason = 'wipe'; break; }
      if (front.hp <= 0) { stack.shift(); cleared = front.w; clears.push(front.w); }
      nextRound = stack.length ? t + ROUND : Infinity;
    }
    const share = all > 0 ? mine / all : 0;
    // at the end: what you were carrying is paid, plus waves cleared²
    xp += tripXp(team[0], next[0] - team[0].trip, t) + cleared * cleared * bonus;
    if (pot) for (let k = 0; k < team.length; k++) if (drains(k)) charges += walkedSteps(team[k], next[k] - team[k].trip, drainAt, t);
    const out = {
      xp, xpPerHour: xp / (t / 3600),
      role: you, waves: cleared, seconds: t, deposits: mine, team: all, rareShare: share, reason, clears, hp, stats: { ...st },
      banners: BANNERS.filter(b => cleared >= b).length, ledgers: LEDGERS.filter(l => mine >= l).length, members: team,
    };
    if (pot) out.potionCharges = charges;
    return out;
  }

  /**
   * The best party: your role and the clones' roles (clones may share a role — at low levels three or four on
   * health outlast one of each). by: 'waves' (Fortify XP per hour) or 'deposits' (yours, for Ledgers).
   */
  function bestParty(p, cal, by = 'waves') {
    const R = Object.keys(ROLES);
    // p and cal are fixed here, so each (role, clone) member is the same in all 350 runs: build it once
    const memo = new Map();
    const mk = (r, clone) => { const k = r + (clone ? '+' : ''); let x = memo.get(k); if (!x) memo.set(k, x = member(p, r, cal, clone)); return x; };
    let top = null;
    for (const you of R) {
      for (let a = 0; a < R.length; a++) for (let b = a; b < R.length; b++) for (let c = b; c < R.length; c++) for (let d = c; d < R.length; d++) {
        const x = run(p, { you, clones: [R[a], R[b], R[c], R[d]] }, cal, null, mk);
        // Fortify XP per hour: what the time is for (depth, rare odds and Banners rise with it)
        const better = !top || (by === 'deposits'
          ? x.deposits > top.deposits + 1e-9 || (Math.abs(x.deposits - top.deposits) <= 1e-9 && x.waves > top.waves)
          : x.xpPerHour > top.xpPerHour + 1e-9);
        if (better) top = { ...x, clones: [R[a], R[b], R[c], R[d]] };
      }
    }
    return top;
  }

  /** The best party for depth (Fortify XP grows with depth) and the one where you deposit the most (Ledgers). */
  function best(p, cal) {
    return { xp: bestParty(p, cal, 'waves'), deposits: bestParty(p, cal, 'deposits') };
  }

  /**
   * Where your next trip does the most for the run: from a live snapshot, simulate each role for you (clones stay as
   * they are) and keep the one that survives the most waves; ties go to the role you are in.
   * snap: { t, wave, nextWave, stack: [{w, hp}], stats, hp, youRole, clones: [{ role, nextDeposit }] }
   */
  function bestNextRole(p, cal, snap) {
    let bestR = snap.youRole, bestW = -1, bestT = -1;
    for (const r of [snap.youRole, ...Object.keys(ROLES).filter(x => x !== snap.youRole)]) {
      const out = runFrom(p, cal, snap, r);
      if (out.waves > bestW || (out.waves === bestW && out.seconds > bestT + 1e-6 && r !== snap.youRole && bestR !== snap.youRole)) { bestW = out.waves; bestT = out.seconds; bestR = r; }
    }
    return bestR;
  }

  /** Continue a run from a live snapshot with you in `role` for the rest of it. */
  function runFrom(p, cal, snap, role) {
    const team = [member(p, role, cal, false), ...snap.clones.map(c => member(p, c.role, cal, true))];
    const next = [snap.t + team[0].trip, ...snap.clones.map((c, k) => (c.nextDeposit != null ? c.nextDeposit : snap.t + team[k + 1].trip))];
    const st = { ...snap.stats };
    let hp = snap.hp, t = snap.t, nextWave = snap.nextWave, w = snap.wave, cleared = w - snap.stack.length;
    const stack = snap.stack.map(s => ({ ...s }));
    let nextRound = stack.length ? t + ROUND : Infinity;
    const MAX_T = snap.t + ((cal && cal.lookahead) || 3 * 3600);
    while (t < MAX_T) {
      let i = -1, tn = Math.min(nextWave, nextRound);
      for (let k = 0; k < next.length; k++) if (next[k] < tn) { tn = next[k]; i = k; }
      t = tn;
      if (i >= 0) { const x = team[i]; st[x.stat] += x.points; if (x.stat === 'health') hp += x.points; next[i] = t + x.trip; continue; }
      if (t === nextWave) {
        if (stack.length >= STACK_CAP) break;
        w++; stack.push(landed(w)); nextWave += EVERY;
        if (nextRound === Infinity) nextRound = t + ROUND;
        continue;
      }
      const front = stack[0];
      front.hp -= front.def != null ? armyHitDef(st, front.def) : armyHit(st, front.w);
      for (const s of stack) hp -= enemyHit(st, s.lanes || waveLanes(s.w));
      if (hp <= 0) break;
      if (front.hp <= 0) { stack.shift(); cleared = front.w; }
      nextRound = stack.length ? t + ROUND : Infinity;
    }
    return { waves: cleared, seconds: t };
  }

  /**
   * Expected runs to finish the Fortress log from a run: each band's rares (a hit gives one of the band's items you
   * are still missing, so every hit is new), Banners and Ledgers.
   * owned: { rares: [count owned per band], banners, ledgers }; bandSizes: [items per band] from the game data.
   */
  function logRuns(r, owned, measured, bandSizes) {
    const out = { runs: 0, blocked: 0, perBand: [] };
    const eligible = r.rareShare == null || r.rareShare > RARE_MIN_SHARE;
    for (let b = 0; b < BAND_START.length; b++) {
      const size = (bandSizes && bandSizes[b]) || 0;
      const have = (owned && owned.rares && owned.rares[b]) || 0;
      const need = Math.max(0, size - have);
      if (!need) { out.perBand.push(0); continue; }
      let perRun = 0;
      if (eligible) for (const w of r.clears) perRun += rareChance(w, b, measured);
      if (!(perRun > 0)) { out.blocked += need; out.perBand.push(Infinity); continue; }
      // a hit only rolls among the items you're missing (Steven, 7 Dec), so each hit is a new one
      out.perBand.push(need / perRun);
      out.runs = Math.max(out.runs, need / perRun);
    }
    out.blocked += Math.max(0, BANNERS.length - Math.max(r.banners, (owned && owned.banners) || 0));
    return out;
  }

  return { run, runFrom, best, bestParty, bestNextRole, member, logRuns };
}
