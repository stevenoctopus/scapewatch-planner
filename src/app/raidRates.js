// Delve and Fortify XP per hour, now and at the end of the game, from the dungeon and Fortress models.
// Both skills only level inside raids and both need 400M XP for their trimmed capes, so almost all of that XP is
// earned late, at end-game speed: what matters for the plan is the end rate, and when each dungeon opens.

import { FORTRESS, ROLE_SKILLS, fitXp } from '../core/fortress.js';
import { endPlayer } from '../core/endState.js';

let memo = { key: null, val: null };

/**
 * What the Fortress model takes from the game and your runs:
 *  steps: your and a clone's steps/sec (lobby), bag slots (lobby), rare: odds by waves into each band (live),
 *  xpBonus: your Fortify XP bonus; xpCheck: the XP formula re-fitted on your recorded bags (a ≈ 1, b ≈ 0.36);
 *  moveBonus, satchels: your move bonus (valuation.moveBonus) and satchel count when the lobby was seen, so a later
 *  player's steps are steps × (1 + its move bonus) / (1 + moveBonus) and its bag bag + 4 × (its satchels − satchels)
 *  (steps/s = base × (1 + move bonus), +4 slots per satchel); null for a lobby recorded before they were kept.
 * measured: true once the lobby has been seen (the run model needs nothing else).
 */
export function fortressCal(m, p, knowledge) {
  const fk = knowledge && knowledge.fortress ? knowledge.fortress() : null;
  const cal = { steps: null, bag: null, rare: null, xpBonus: 0, xpCheck: null, moveBonus: null, satchels: null, measured: false };
  if (!fk) return cal;
  if (fk.lobby && fk.lobby.you) {
    // a clone walks at 9 base steps to your 10, with the same move bonus
    cal.steps = { you: fk.lobby.you, clone: fk.lobby.clone || Math.round(fk.lobby.you * 0.9 * 10) / 10 };
    cal.bag = fk.lobby.bag || null;
    if (typeof fk.lobby.moveBonus === 'number' && isFinite(fk.lobby.moveBonus)) cal.moveBonus = fk.lobby.moveBonus;
    if (typeof fk.lobby.satchels === 'number' && isFinite(fk.lobby.satchels)) cal.satchels = fk.lobby.satchels;
    cal.measured = true;
  }
  if (fk.curve) {
    const rare = FORTRESS.BAND_KEYS.map(b => (fk.curve[b] ? fk.curve[b] : null));
    if (rare.some(x => x)) cal.rare = rare;
  }
  // Fortify XP bonus (pets, capes, trees…) on top of the per-action formula; the recorded bags re-check the formula
  cal.xpBonus = m.skilling && m.skilling.xpBonus ? m.skilling.xpBonus(p, 'fortify') : 0;
  cal.xpCheck = fitXp(fk.xp || []);
  if (fk.runs && fk.runs.length) cal.lastWaves = fk.runs[fk.runs.length - 1].waves;
  return cal;
}

export function raidRates(m, p, knowledge) {
  const lv = s => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const fk = knowledge && knowledge.fortress ? knowledge.fortress() : null;
  const key = JSON.stringify([ROLE_SKILLS.map(lv), ['life', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend', 'slay', 'delve', 'fortify'].map(s => Math.floor(lv(s) / 3)),
    m.combatCurve && m.combatCurve.ready(), fk && fk.runs && fk.runs.length, fk && JSON.stringify(fk.lobby || null), fk && Object.keys(fk.curve || {}).map(b => Object.keys(fk.curve[b]).length).join(','), fk && (fk.xp || []).length, Object.values(p.unlocks || {}).reduce((a, b) => a + Object.keys(b || {}).length, 0)]);
  if (memo.key === key) return memo.val;
  const out = { delveNow: 0, delveEnd: 0, delveEndRun: null, delveSteps: [], fortifyNow: 0, fortifyEnd: 0, fortNow: null, fortEnd: null, cal: null };

  // Dungeons: the best safe run now, and for the player you'll be at 99 / 110 / 120 (combat curve projection)
  const bestRun = pp => {
    let b = null;
    try { for (const r of m.raids.runs(pp)) if (r.available && r.safe && r.seconds > 0 && (!b || r.delveXp / r.seconds > b.delveXp / b.seconds)) b = r; } catch (e) { /* estimate only */ }
    return b;
  };
  if (m.raids) {
    const now = bestRun(p);
    if (now) out.delveNow = now.delveXp / (now.seconds / 3600);
    if (m.combatCurve && m.combatCurve.ready()) {
      const pe = endPlayer(m, p);
      for (const L of [30, 50, 70, 90, 99, 120]) {
        // by 99 the account is close to finished: its unlocks, pets, capes and trees are used from there on
        const base = L >= 99 ? { ...p, unlocks: pe.unlocks, pets: pe.pets, capes: pe.capes, raidTrees: pe.raidTrees, collectionsCount: pe.collectionsCount } : p;
        const pp = m.combatCurve.projected(base, L);
        const r = pp && bestRun(pp);
        const rate = r ? r.delveXp / (r.seconds / 3600) : 0;
        out.delveSteps.push({ level: L, rate, run: r ? r.name : null });
        if (rate > out.delveEnd) { out.delveEnd = rate; out.delveEndRun = r.name; }
      }
    }
    out.delveEnd = Math.max(out.delveEnd, out.delveNow);
  }

  // Fortress: your levels now, and with the ten role skills at 99
  if (m.fortress) {
    const cal = fortressCal(m, p, knowledge);
    out.cal = cal;
    if (cal.measured) try {
      out.fortNow = m.fortress.best(p, cal);
      const skills = { ...p.skills };
      for (const s of ROLE_SKILLS) skills[s] = { ...(skills[s] || {}), level: Math.max(lv(s), 99) };
      out.fortEnd = m.fortress.best({ ...endPlayer(m, p), skills: { ...endPlayer(m, p).skills, ...skills } }, cal);
      out.fortifyNow = out.fortNow.xp.xpPerHour || 0;
      out.fortifyEnd = Math.max(out.fortifyNow, out.fortEnd.xp.xpPerHour || 0);
    } catch (e) { /* estimate only */ }
  }
  memo = { key, val: out };
  return out;
}

/** What you own of the Fortress log: rares per band, Banners and Ledgers. */
export function fortressOwned(m, p) {
  const u = p.unlocks || {};
  const all = {};
  for (const b of Object.values(u)) for (const [id, v] of Object.entries(b || {})) if (v) all[id] = true;
  for (const c of Object.values(p.collections || {})) for (const [id, v] of Object.entries(c || {})) if (v) all[id] = true;
  const keys = ['t1', 't2', 't3', 't4', 't5', 'c', 'c7'];
  const rares = keys.map(() => 0), sizes = keys.map(() => 0);
  for (const [id, it] of Object.entries(m.items || {})) {
    const i = it && it.gauntletRareTier ? keys.indexOf(it.gauntletRareTier) : -1;
    if (i < 0) continue;
    sizes[i]++;
    if (all[id]) rares[i]++;
  }
  const count = pre => keys.filter(kk => all[pre + kk]).length;
  return { rares, sizes, banners: count('gauntlet_banner_'), ledgers: count('gauntlet_ledger_'), bannersTotal: FORTRESS.BANNERS.length, ledgersTotal: FORTRESS.LEDGERS.length };
}
