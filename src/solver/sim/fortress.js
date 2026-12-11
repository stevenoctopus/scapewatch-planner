// The Fortress (the game's "gauntlet", a skilling raid) in the simulator: the battle of one run on its clocks.
//
// What the game publishes (Constants and the Fortress meter's own tooltips): five army stats that start at
// GAUNTLET_STARTING_STAT; the first wave lands GAUNTLET_FIRST_WAVE_DELAY_SEC into the run and one more every
// GAUNTLET_WAVE_INTERVAL_SEC; the armies trade damage every GAUNTLET_EXCHANGE_INTERVAL_SEC; "each round your army
// deals Melee + Range + Magic Force, minus this cut. The cut is defense / (defense + K)"; the wave's attack comes
// in three lanes, each blocked by shield / (shield + K), shield = Defense x GAUNTLET_DEF_SHIELD_WEIGHT + that
// lane's Force; a wave's health, attack and defense (gauntletWave*); a deposit to Health raises the health left
// and the most it can be; the run ends at no health, or when a wave lands on a stack one short of
// GAUNTLET_STACK_CAP ("OVERRUN when the next lands").
//
// What runs on the server and is read as rule fortress.battle says (seen on one account's live runs, no proof):
// the first round is fought one interval after a wave lands on an empty field; the army hits the oldest wave and
// every wave standing hits back, the round that ends a wave included; both hits are rounded; an army out of
// health in the round that ends a wave has not cleared it; a wave that lands at the moment of a round lands first,
// and a deposit made at the moment of a round counts from the next one.

/** The wave number the run shows at `seconds`: the last wave that has landed, 0 before the first. */
export function waveShowing(G, seconds) {
  return seconds < G.GAUNTLET_FIRST_WAVE_DELAY_SEC ? 0 : Math.floor((seconds - G.GAUNTLET_FIRST_WAVE_DELAY_SEC) / G.GAUNTLET_WAVE_INTERVAL_SEC + 1e-9) + 1;
}

/**
 * One run's battle.
 * trips: one function per member, (i, startAt) → { seconds, stat, points }: the member's next bag, from leaving the
 *   centre at `startAt` to its deposit (seconds: Infinity for a member that deposits no more).
 * lanes(wave): the shares of the wave's attack on the melee, range and magic lanes (they add up to 1).
 * onClear(wave, at, state): a wave was cleared. onRound({ at, army, taken }): a round was fought.
 * until: stop at this time (the players leave), or nothing.
 * Returns { seconds, waves (cleared), reason ('wipe', 'overrun' or 'time'), stats, health, stack (waves standing),
 * deposits (points per member), clears: [{ wave, at }] }.
 */
export function fortressBattle({ G, trips, lanes, onClear = null, onRound = null, until = Infinity }) {
  const K = G.GAUNTLET_DEF_K, W = G.GAUNTLET_DEF_SHIELD_WEIGHT, every = G.GAUNTLET_EXCHANGE_INTERVAL_SEC;
  const stats = Object.fromEntries(G.GAUNTLET_STATS.map(s => [s, G.GAUNTLET_STARTING_STAT]));
  const out = { seconds: 0, waves: 0, reason: 'time', stats, health: stats.health, stack: 0, deposits: trips.map(() => 0), clears: [] };
  const bags = trips.map((trip, i) => trip(i, 0)), due = bags.map(b => b.seconds);
  const stack = [];
  let wave = 0, nextWave = G.GAUNTLET_FIRST_WAVE_DELAY_SEC, nextRound = Infinity;
  const done = (reason, at) => { out.reason = reason; out.seconds = at; out.stack = stack.length; return out; };
  for (;;) {
    // the next event: on the same moment a wave lands first, then the round is fought, then a deposit is made
    let who = -1, at = Math.min(nextWave, nextRound);
    due.forEach((t, i) => { if (t < at) { at = t; who = i; } });
    if (at > until) return done('time', until);
    if (who >= 0) {
      const bag = bags[who];
      stats[bag.stat] += bag.points; out.deposits[who] += bag.points;
      if (bag.stat === 'health') out.health += bag.points;
      bags[who] = trips[who](who, at); due[who] = at + bags[who].seconds;
      continue;
    }
    if (at === nextWave) {
      if (stack.length >= G.GAUNTLET_STACK_CAP - 1) return done('overrun', at);
      wave++;
      const share = lanes(wave), attack = G.gauntletWaveAttack(wave);
      stack.push({ wave, health: G.gauntletWaveHealth(wave), defense: G.gauntletWaveDefense(wave), lanes: share.map(x => x * attack) });
      nextWave += G.GAUNTLET_WAVE_INTERVAL_SEC;
      if (nextRound === Infinity) nextRound = at + every;
      continue;
    }
    // a round: the army hits the oldest wave, every wave standing hits back
    const front = stack[0], army = Math.round((stats.melee + stats.range + stats.magic) * (1 - front.defense / (front.defense + K)));
    front.health -= army;
    let taken = 0;
    for (const w of stack) {
      let hit = 0;
      ['melee', 'range', 'magic'].forEach((lane, l) => { const shield = stats.defense * W + stats[lane]; hit += w.lanes[l] * (1 - shield / (shield + K)); });
      taken += Math.round(hit);
    }
    out.health = Math.max(0, out.health - taken);
    if (onRound) onRound({ at, army, taken });
    if (out.health <= 0) return done('wipe', at);
    if (front.health <= 0) {
      stack.shift(); out.waves = front.wave; out.clears.push({ wave: front.wave, at });
      if (onClear) onClear(front.wave, at, out);
    }
    nextRound = stack.length ? at + every : Infinity;
  }
}

/**
 * One bag of a member: out to its gather spot, gathering until the bag is full (a double gather puts two raws in
 * for one action), over to the process spot, every raw processed once (a failed one is lost), back to the centre
 * with what was made (rules fortress.loop, fortress.cycle).
 * walk(px, at): the seconds the member takes over px, setting out `at` seconds after leaving the centre. legs: { out, between, back } in px. gather and process:
 * { seconds (one action), success (its chance) }, gather also double (the chance of a second raw). A draw is taken
 * only where an action can fail or double.
 * Returns { seconds, stat, points, made, actions: [{ at (seconds after leaving the centre, when it is done), success }] }.
 */
export function bagTrip({ G, tier, stat, bag, walk, legs, gather, process, uniform }) {
  const actions = [], works = chance => chance >= 1 || uniform() < chance;
  let at = walk(legs.out, 0), raws = 0, made = 0;
  while (raws < bag) {
    const success = works(gather.success);
    at += gather.seconds; actions.push({ at, success });
    if (success) raws += raws + 1 < bag && gather.double > 0 && works(gather.double) ? 2 : 1; // a double gather, where there is room
  }
  at += walk(legs.between, at);
  for (let i = 0; i < raws; i++) {
    const success = works(process.success);
    at += process.seconds; actions.push({ at, success });
    if (success) made++;
  }
  return { seconds: at + walk(legs.back, at), stat, points: made * G.gauntletDepositValue(tier), made, actions };
}

/**
 * The Fortify XP of a bag's actions done by the run's time `upto`, for a bag that left the centre at `startAt`:
 * FORTIFY_XP_BASE + FORTIFY_XP_PER_WAVE x the wave showing when the action is done (1 at least), a
 * FORTIFY_XP_FAIL_FRACTION of that for a failed action. Before any bonus or rounding.
 */
export function fortifyXp(G, actions, startAt, upto) {
  let xp = 0;
  for (const a of actions) {
    if (startAt + a.at > upto) continue;
    const full = G.FORTIFY_XP_BASE + G.FORTIFY_XP_PER_WAVE * Math.max(1, waveShowing(G, startAt + a.at));
    xp += a.success ? full : full * G.FORTIFY_XP_FAIL_FRACTION;
  }
  return xp;
}

/**
 * The odds of a Fortress run for the account of `sim` as it stands with party `{ you, clones, swaps }` (`swaps`: the
 * host's changes of role, play.js fortress): an ESTIMATE for
 * whoever plans, by `runs` dry runs (play.js fortress with `dry`: nothing of them is paid, rolled or kept) on a
 * luck of this function's own (`seed`: each run has its luck, and in it each member's actions theirs, so that the
 * runs of two accounts differ only by what differs between the accounts). Returns { runs: [{ seconds, waves, reason, deposits, share, xp, clears }]
 * (each run as play.js gives it), seconds and xp (their means over the runs) }. Throws what the run throws (a
 * role that is not open to the account).
 */
export function fortressOdds(sim, { you, clones, swaps = [] }, { runs = 5, seed = 1 } = {}) {
  if (sim.touch) sim.touch(); // whoever asks may have changed the account from outside the simulator
  const luck = from => { let a = from >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296; }; };
  const out = { runs: [], seconds: 0, xp: 0 };
  for (let i = 0; i < runs; i++) {
    // run i's own luck, and one for each member's actions: the same run again for an account whose rates are the same
    const of = luck(Math.imul(seed + i * 7919, 2654435761)), r = sim.fortress({ you, clones, swaps, dry: { uniform: of, member: m => luck(Math.imul(seed + i * 7919 + (m + 1) * 104729, 2246822519)) } });
    out.runs.push({ seconds: r.seconds, waves: r.waves, reason: r.reason, deposits: r.deposits, share: r.share, xp: r.xp, clears: r.clears });
    out.seconds += r.seconds / runs; out.xp += r.xp / runs;
  }
  return out;
}
