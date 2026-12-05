// Values task options in "hours of progress": how many hours of your best training each option is worth,
// minus the hours it takes. A task that matches your best rate scores ~0; a slow or useless one goes negative.
// Walking is costed separately by the route optimizer, in seconds, at your movement speed.

const XP_MAX = 50e6;           // level 99
const XP_MAX_EXT = 400e6;      // level 120 skills
const EXT_SKILLS = ['slay', 'delve', 'fortify', 'luck', 'alms'];

export function createValuation({ skilling, combat, encounters, xpTable }) {
  let hCache = { key: null, val: null };
  let cache = { key: null, rates: null };

  const lvl = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const xpOf = (p, s) => (p.skills && p.skills[s] && p.skills[s].xp) || 0;
  const xpLeft = (p, s, goal) => Math.max(0, (goal && goal[s] != null ? goal[s] : (EXT_SKILLS.includes(s) ? XP_MAX_EXT : XP_MAX)) - xpOf(p, s));

  /** Movement speed in px/s (base formula; multipliers from potions/relics are not included yet). */
  function moveSpeed(p) {
    const v = lvl(p, 'vigor');
    return 10 + (v + 1) * (0.1 + 0.0005 * v);
  }

  /** Best XP/hour you can currently get in each skill (skilling: best unlocked activity; combat: best safe fight). */
  function bestRates(p, activitiesData) {
    const key = JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level])) + '|' + !!activitiesData;
    if (cache.key === key) return cache.rates;
    const rates = {};
    if (activitiesData) for (const [skill, sd] of Object.entries(activitiesData)) {
      for (const a of sd.activities || []) {
        if ((a.level || 1) > lvl(p, skill)) continue;
        const dur = skilling.durationFor(p, skill, a.level || 1);
        const succ = skilling.successChance(p, skill, a.level || 1);
        const xph = (succ * a.successXP) * (1 + skilling.xpBonus(p, skill)) * 3600 / dur;
        if (!(rates[skill] >= xph)) rates[skill] = xph;
      }
    }
    if (combat) for (const e of encounters || []) {
      const f = combat.bestFight(p, e.taskId);
      if (!f) continue;
      for (const [s, x] of Object.entries(f.xpPerKill)) {
        const xph = x * f.killsPerHour;
        if (!(rates[s] >= xph)) rates[s] = xph;
      }
    }
    cache = { key, rates };
    return rates;
  }

  function xpHours(p, rates, xpBySkill, goal) {
    let h = 0;
    for (const [s, x] of Object.entries(xpBySkill)) {
      if (!x || !rates[s]) continue;
      h += Math.min(x, xpLeft(p, s, goal)) / rates[s];
    }
    return h;
  }

  /**
   * Value of one task option, in hours. Returns null when we can't value it (missing data).
   * opts: { activitiesData, haveInputs(task), logHours, goal }
   */
  function optionValue(p, opt, o = {}) {
    const rates = bestRates(p, o.activitiesData);
    const t = opt.task || {};
    if (opt.kind === 'slay') {
      if (!combat || !combat.encById[t.taskId]) return null;
      const f = combat.bestFight(p, t.taskId);
      if (!f) return { hours: -1e3, unsafe: true, note: 'No safe loadout' };
      const kills = Math.max(0, (t.killTarget || t.quantity || 0) - (t.killCount || 0));
      const xp = {};
      for (const [s, x] of Object.entries(f.xpPerKill)) xp[s] = x * kills;
      const spend = kills * f.secPerKill / 3600;
      let logs = 0;
      const enc = combat.encById[t.taskId];
      if (enc && o.logHours && o.collectedOf) for (const d of enc.rareDrops || []) {
        if (!o.collectedOf(d.itemId) && d.oneInChance) logs += kills / d.oneInChance;
      }
      return { hours: xpHours(p, rates, xp, o.goal) - spend + logs * (o.logHours || 0), spend, xp, food: f.foodPerKill * kills, loadout: f.loadoutId };
    }
    if (!t.skill) return null;
    const r = skilling.taskRates(p, t, { haveInputs: o.haveInputs ? o.haveInputs(t) : Infinity });
    if (r.xp == null || !isFinite(r.seconds)) return null;
    const spend = r.seconds / 3600;
    return { hours: xpHours(p, rates, { [t.skill]: r.xp }, o.goal) - spend, spend, xp: { [t.skill]: r.xp }, scrapShare: r.scrapShare };
  }

  /** Best skilling XP/hour at a given level (activities unlocked by then, action time at that level). */
  function rateAtLevel(p, skill, sd, L, bonus) {
    const pl = { ...p, skills: { ...p.skills, [skill]: { ...(p.skills && p.skills[skill]), level: L } } };
    let best = 0;
    for (const a of sd.activities || []) {
      if ((a.level || 1) > L) continue;
      const xph = skilling.successChance(pl, skill, a.level || 1) * a.successXP * (1 + bonus) * 3600 / skilling.durationFor(pl, skill, a.level || 1);
      if (xph > best) best = xph;
    }
    return best;
  }

  /**
   * Hours left to max each skill. With the XP table, rates improve as you level (new activities, faster actions);
   * without it, the current best rate is used for all remaining XP.
   * overhead: { skill: factor } — task time incl. walking and banking ÷ pure action time (default 1).
   */
  function hoursToMax(p, activitiesData, goal, overhead) {
    const key = JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.xp])) + JSON.stringify(overhead || {}) + !!activitiesData + !!xpTable;
    if (hCache.key === key) return hCache.val;
    const rates = bestRates(p, activitiesData);
    const tbl = xpTable && xpTable.xpForLevel;
    let h = 0; const per = {};
    for (const s of Object.keys(p.skills || {})) {
      const left = xpLeft(p, s, goal);
      if (!left) { per[s] = 0; continue; }
      const oh = (overhead && overhead[s]) || 1;
      const sd = activitiesData && activitiesData[s];
      if (tbl && sd) {
        const bonus = skilling.xpBonus(p, s);
        const max = EXT_SKILLS.includes(s) ? 120 : 99;
        let xp = xpOf(p, s), hrs = 0;
        const end = xp + left;
        for (let L = lvl(p, s); L < max && xp < end; L++) {
          const next = Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end);
          const r = rateAtLevel(p, s, sd, L, bonus);
          if (!r) { hrs = Infinity; break; }
          if (next > xp) hrs += (next - xp) / r;
          xp = Math.max(xp, next);
        }
        per[s] = hrs * oh;
      } else per[s] = rates[s] ? left / rates[s] * oh : Infinity;
      if (isFinite(per[s])) h += per[s];
    }
    hCache = { key, val: { total: h, per } };
    return hCache.val;
  }

  /** Count of an item in bank + inventory. */
  function have(p, itemId) {
    let n = 0;
    const add = list => { if (Array.isArray(list)) for (const x of list) { if (x && x.itemId === itemId) n += x.qty || x.quantity || 0; } else if (list && typeof list === 'object' && list[itemId]) n += typeof list[itemId] === 'number' ? list[itemId] : (list[itemId].qty || 0); };
    add(p.bank); add(p.inventory);
    return n;
  }
  const collectedOf = p => id => Object.values(p.collections || {}).some(c => c && c[id]);

  return { moveSpeed, bestRates, optionValue, hoursToMax, xpLeft, have, collectedOf };
}
