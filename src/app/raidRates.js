// Delve and Fortify XP per hour, now and at the end of the game, from the dungeon and Fortress models.
// Both skills only level inside raids and both need 400M XP for their trimmed capes, so almost all of that XP is
// earned late, at end-game speed: what matters for the plan is the end rate, and when each dungeon opens.

import { FORTRESS } from '../core/fortress.js';
import { endPlayer } from '../core/endState.js';

const ROLE_SKILLS = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew'];
let memo = { key: null, val: null };

/** Fortress corrections from your own runs: the simulated team deposits per second vs what really happened. */
export function fortressCal(m, p, knowledge) {
  const fk = knowledge && knowledge.fortress ? knowledge.fortress() : null;
  const last = fk && fk.runs && fk.runs.length ? fk.runs[fk.runs.length - 1] : null;
  const cal = { actionFactor: 0, measured: false, rare: null };
  if (fk && fk.odds) {
    const keys = ['t1', 't2', 't3', 't4', 't5', 'c', 'c7'];
    const rare = keys.map(kk => (fk.odds[kk] && fk.odds[kk].capped ? fk.odds[kk].pct / 100 : null));
    if (rare.some(x => x != null)) cal.rare = rare;
  }
  if (last && last.team > 0 && last.sec > 120 && m.fortress) {
    // Clones fill the other four roles; how fast the whole team deposited tells how long an action really takes
    // points per second the team would deposit at normal action speed, vs what it really deposited
    const team = Object.keys(FORTRESS.ROLES).map(r => m.fortress.member(p, r, { actionFactor: 1 }));
    const simRate = team.reduce((a, x) => a + x.points, 0) * ((last.size || 5) / 5);
    const realRate = last.team / last.sec;
    if (simRate > 0 && realRate > 0) { cal.actionFactor = Math.max(0.01, Math.min(2, simRate / realRate)); cal.measured = true; cal.lastWaves = last.waves; }
  }
  return cal;
}

export function raidRates(m, p, knowledge) {
  const lv = s => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const fk = knowledge && knowledge.fortress ? knowledge.fortress() : null;
  const key = JSON.stringify([ROLE_SKILLS.map(lv), ['life', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend', 'slay', 'delve', 'fortify'].map(s => Math.floor(lv(s) / 3)),
    m.combatCurve && m.combatCurve.ready(), fk && fk.runs && fk.runs.length, fk && Object.keys(fk.odds || {}).length, Object.values(p.unlocks || {}).reduce((a, b) => a + Object.keys(b || {}).length, 0)]);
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
      out.fortifyNow = out.fortNow.xp.xpPerHour;
      out.fortifyEnd = Math.max(out.fortifyNow, out.fortEnd.xp.xpPerHour);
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
  const rares = keys.map(() => 0);
  for (const [id, it] of Object.entries(m.items || {})) if (it && it.gauntletRareTier && all[id]) { const i = keys.indexOf(it.gauntletRareTier); if (i >= 0) rares[i]++; }
  const count = pre => keys.filter(kk => all[pre + kk]).length;
  return { rares, banners: count('gauntlet_banner_'), ledgers: count('gauntlet_ledger_'), bannersTotal: FORTRESS.BANNERS.length, ledgersTotal: FORTRESS.LEDGERS.length };
}
