// Holding materials inside a level (the owner, 8 Dec 2026: save materials, craft and sell at the Barter menu).
// A craft takes no time and every rate reads the level, not the XP inside it. So a craft for XP alone made when the
// materials held reach the next level pays exactly what the same craft made earlier pays, and until then the
// materials can still be crafted for a Barter panel's sell row (the same craft XP, plus the sale).
// So crafts for XP alone are made only as far as they reach a level; crafts that are wanted for themselves (a new
// log entry, ammunition) are not held.

/**
 * The crafts to make now. crafts: [{ skill, count, xp (of all `count`), hold? }] in the order to make them (hold:
 * false = wanted for itself, never held); skills: { skill: { level, xp } }; xpForLevel: { level: total XP }.
 * Per skill the held crafts are cut to the fewest, in order, that reach the highest level all of them together
 * reach (none when they reach no level; all of them when the table has no next level to compare with).
 * -> [{ ...craft, count, xp }] (entries with nothing to make are left out; the order kept).
 */
export function craftsToMake(crafts, skills, xpForLevel) {
  const bySkill = {};
  for (const c of crafts) if (c.hold !== false && c.count > 0 && c.xp > 0) bySkill[c.skill] = (bySkill[c.skill] || 0) + c.xp;
  // per skill: the XP to make (to the highest level the held crafts reach), or Infinity when levels are unknown
  const budget = {};
  for (const sk in bySkill) {
    const s = (skills && skills[sk]) || {}, level = s.level || 1, xp = s.xp || 0;
    if (!xpForLevel || xpForLevel[level + 1] == null || typeof s.xp !== 'number') { budget[sk] = Infinity; continue; }
    let L = level;
    while (xpForLevel[L + 1] != null && xpForLevel[L + 1] - xp <= bySkill[sk]) L++;
    budget[sk] = L > level ? xpForLevel[L] - xp : 0;
  }
  const out = [];
  for (const c of crafts) {
    if (!(c.count > 0)) continue;
    if (c.hold === false || !(c.xp > 0)) { out.push(c); continue; }
    const left = budget[c.skill];
    if (!(left > 0)) continue;
    const each = c.xp / c.count, n = Math.min(c.count, Math.ceil(left / each - 1e-9));
    budget[c.skill] = left === Infinity ? Infinity : left - n * each;
    out.push(n === c.count ? c : { ...c, count: n, xp: n * each });
  }
  return out;
}
