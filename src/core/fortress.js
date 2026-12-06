// The Fortress (skilling raid, "gauntlet" in the game's code): a run simulated from the game's own rules.
//
// From the client (Constants + the Fortress meter's tooltips, build bb1d2538):
//  - 5 members (clones count), one role each: fish/cook → health, mine/smith → melee, forage/craft → range,
//    invoke/imbue → magic, farm/brew → defense. Every army stat starts at 10.
//  - A processed item of tier t deposits round(2 × 1.35^t) points of the role's stat (raw items a third).
//  - First wave after 120 s, then one every 20 s. A round is fought every 1.5 s: the army deals
//    (melee + range + magic) × (1 − waveDefense / (waveDefense + 600)); the wave's attack is split over three lanes
//    and each lane is blocked by shield / (shield + 600), shield = defense × 1.5 + that lane's force.
//  - Wave health = round(32·w·growth·section), attack = round(w·1.06^w), defense = round(1.5·w).
//  - The run ends when army health reaches 0, or when three waves are stacked and the next lands.
//  - Fortify XP: (1 + 0.36 × wave) per action (a quarter on a fail), plus deepest wave² at the end.
//  - Milestones: Banners at waves 20…140 (team), Ledgers at 800…85,000 points deposited by you in one run.
//  - Tiered rares (5 Beacons + Satchel per band): one roll per cleared wave, bands open at waves 1, 21, … 121.
// Not in the client (it runs on the server), so NOT assumed here: how long an action takes inside the Fortress, the
// time lost walking between the spots, and the rare chance per cleared wave. The planner measures all three from
// your own runs (team deposits per second; the live odds the game shows per band) and only then gives numbers.

const ROLES = { fish: ['fish', 'cook', 'health'], mine: ['mine', 'smith', 'melee'], forage: ['forage', 'craft', 'range'], invoke: ['invoke', 'imbue', 'magic'], farm: ['farm', 'brew', 'defense'] };
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const LEDGERS = [800, 2850, 6050, 17000, 31750, 53250, 85000];
const BANNERS = [20, 40, 60, 80, 100, 120, 140];
const BAND_START = [1, 21, 41, 61, 81, 101, 121];
const K = 600, SHIELD_W = 1.5, ROUND = 1.5, FIRST = 120, EVERY = 20, STACK_CAP = 3;
export const FORTRESS = { ROLES, LEDGERS, BANNERS, BAND_START };

const section = w => (w >= 1 ? Math.floor(w / 20) : 0);
export function waveHealth(w) {
  const s = section(w);
  const sec = Math.pow(1.55, Math.min(5, s)) * Math.pow(1.06, Math.max(0, s - 5));
  const g = w <= 100 ? Math.pow(1.039, w) : Math.pow(1.039, 100) * Math.pow(1.022, w - 100);
  return Math.round(32 * w * g * sec);
}
export const waveAttack = w => Math.round(w * Math.pow(1.06, w));
export const waveDefense = w => Math.round(1.5 * w);
export const depositValue = tier => Math.round(2 * Math.pow(1.35, tier || 0));
/** Chance of a tiered rare from one cleared wave in a band: the maxed rate the game showed you live, else unknown (0). */
export function rareChance(w, band, measured) {
  if (w < BAND_START[band]) return 0;
  return measured && measured[band] != null ? measured[band] : 0;
}

export function createFortressModel({ skilling }) {
  const lvl = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const tierAt = L => TIER_LEVELS.reduce((t, lv, i) => (L >= lv ? i : t), 0);

  /** One member in a role: stat points and actions per second. cal = { actionFactor, walkShare } from real runs. */
  function member(p, role, cal, clone) {
    const [g, pr, stat] = ROLES[role];
    const tier = Math.min(tierAt(lvl(p, g)), tierAt(lvl(p, pr)));
    const req = TIER_LEVELS[tier];
    const f = cal.actionFactor; // measured: Fortress action time ÷ normal action time
    const dg = skilling.durationFor(p, g, req) * f, dp = skilling.durationFor(p, pr, req) * f;
    const sg = Math.max(0.05, skilling.successChance(p, g, req)), sp = Math.max(0.05, skilling.successChance(p, pr, req));
    const walk = 0; // walking is inside the measured factor
    void clone;
    const perItem = dg / sg + dp / sp;                  // seconds of actions per processed item
    const items = (1 - walk) / perItem;                 // processed items per second
    const actions = (1 - walk) * (1 / sg + 1 / sp) / perItem; // actions per second (successes and fails)
    const okShare = 2 / (1 / sg + 1 / sp);
    return { role, stat, tier, points: items * depositValue(tier), actions, okShare };
  }

  /**
   * A run with you in `role` and four clones in the other roles.
   * → { waves, seconds, xp, xpPerHour, deposits (yours), banners, ledgers, clears: [wave numbers cleared], reason }
   */
  function run(p, role, cal) {
    if (!cal || !(cal.actionFactor > 0)) return null; // nothing measured yet
    const roles = Object.keys(ROLES);
    const team = roles.map(r => member(p, r, cal, r !== role));
    const me = team.find(x => x.role === role);
    const rate = { health: 0, melee: 0, range: 0, magic: 0, defense: 0 };
    for (const x of team) rate[x.stat] += x.points;
    const st = { health: 10, melee: 10, range: 10, magic: 10, defense: 10 };
    let hp = 10, t = 0, next = FIRST, w = 0, cleared = 0, xp = 0, mine = 0, reason = 'time';
    const stack = []; // waves on the field: { w, hp }
    const clears = [];
    const bonus = 1 + (skilling.xpBonus ? skilling.xpBonus(p, 'fortify') : 0);
    const MAX_T = 4 * 3600;
    while (t < MAX_T) {
      // deposits over this round (bags are turned in often enough to treat them as a steady flow)
      for (const k of Object.keys(rate)) st[k] += rate[k] * ROUND;
      hp += rate.health * ROUND;
      mine += me.points * ROUND;
      xp += me.actions * ROUND * (1 + 0.36 * Math.max(1, w)) * (me.okShare + (1 - me.okShare) * 0.25);
      t += ROUND;
      if (t >= next) {
        if (stack.length >= STACK_CAP) { reason = 'overrun'; break; }
        w++; stack.push({ w, hp: waveHealth(w) }); next += EVERY;
      }
      if (!stack.length) continue;
      // the army hits the oldest wave; every wave on the field hits back
      const front = stack[0];
      front.hp -= (st.melee + st.range + st.magic) * (1 - waveDefense(front.w) / (waveDefense(front.w) + K));
      let dmg = 0;
      for (const x of stack) {
        const a = waveAttack(x.w) / 3;
        for (const lane of ['melee', 'range', 'magic']) { const sh = st.defense * SHIELD_W + st[lane]; dmg += a * (1 - sh / (sh + K)); }
      }
      hp -= dmg;
      if (front.hp <= 0) { stack.shift(); cleared = front.w; clears.push(front.w); }
      if (hp <= 0) { reason = 'health'; break; }
    }
    xp = (xp + cleared * cleared) * bonus;
    return {
      role, waves: cleared, seconds: t, xp, xpPerHour: xp / (t / 3600), deposits: mine, reason, clears,
      banners: BANNERS.filter(b => cleared >= b).length, ledgers: LEDGERS.filter(l => mine >= l).length, team,
    };
  }

  /** The best role for Fortify XP per hour, and the role that deposits the most (for Ledgers). */
  function best(p, cal) {
    let top = null, dep = null;
    if (!cal || !(cal.actionFactor > 0)) return null;
    for (const r of Object.keys(ROLES)) {
      const x = run(p, r, cal);
      if (!top || x.xpPerHour > top.xpPerHour) top = x;
      if (!dep || x.deposits > dep.deposits) dep = x;
    }
    return { xp: top, deposits: dep };
  }

  /**
   * Expected runs to finish the Fortress log from a run that clears `r.clears`:
   * bands' rares (6 per band, each kept once, a hit gives a random one of the band), Banners and Ledgers.
   * owned: { rares: [count owned per band], banners, ledgers }
   */
  function logRuns(r, owned, measured) {
    const out = { runs: 0, blocked: 0, perBand: [] };
    for (let b = 0; b < BAND_START.length; b++) {
      const have = (owned && owned.rares && owned.rares[b]) || 0;
      const need = Math.max(0, 6 - have);
      if (!need) { out.perBand.push(0); continue; }
      let perRun = 0;
      for (const w of r.clears) perRun += rareChance(w, b, measured);
      if (!(perRun > 0)) { out.blocked += need; out.perBand.push(Infinity); continue; }
      // coupon collector over 6 equally likely items with `have` already owned
      let hits = 0;
      for (let i = have; i < 6; i++) hits += 6 / (6 - i);
      out.perBand.push(hits / perRun);
      out.runs = Math.max(out.runs, hits / perRun);
    }
    out.blocked += Math.max(0, BANNERS.length - Math.max(r.banners, (owned && owned.banners) || 0));
    return out;
  }

  return { run, best, member, logRuns };
}
