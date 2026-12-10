// The client copy's sums, kept for a while.
//
// Several of the game's own functions add up what the account owns for one skill by going through every item of
// the game each time they are asked (the tools of a skill, its XP bonus, its combat bonus). Reading the rates of
// every activity asks them thousands of times for a handful of different answers. keeping() runs a function with
// those answers kept: each is asked of the game once for each skill, and the game's functions are back when it
// ends. It is for a stretch in which nothing they hang on changes: what the account owns (tools, pets, capes,
// relics, medallions, talents, the log's count). The one thing they hang on that a rate reading does change is a
// level (an activity not reached is rated at its own level): the XP bonus reads the Luck and Alms levels (the perk
// tiers), so its answers are kept apart for each pair of them; the others read no level.

const levels = d => (d.skills && d.skills.luck ? d.skills.luck.level : 1) + '|' + (d.skills && d.skills.alms ? d.skills.alms.level : 1);
/** The functions kept, each with what its answer hangs on besides its one argument (null: nothing). */
export const KEPT = {
  _getToolDurationSources: null, _getToolDurationReduction: null, getPerSkillLuckyToolBonus: null, getCombatBonus: null,
  getSkillXpBonus: levels,
};

/** fn() with the client copy `d`'s sums of `names` (of KEPT) kept while it runs; returns what fn returns. */
export function keeping(d, fn, names = Object.keys(KEPT)) {
  if (d.__kept) return fn(); // within another keeping: that one keeps
  const was = [];
  Object.defineProperty(d, '__kept', { value: true, configurable: true, enumerable: false });
  try {
    for (const name of names) {
      const own = d[name], hangs = KEPT[name];
      if (typeof own !== 'function' || !(name in KEPT)) continue;
      const kept = new Map();
      was.push([name, Object.prototype.hasOwnProperty.call(d, name), own]);
      d[name] = function (arg) {
        if (arguments.length > 1) return own.apply(this, arguments);
        const key = hangs ? arg + '|' + hangs(this) : arg;
        if (!kept.has(key)) kept.set(key, own.call(this, arg));
        return kept.get(key);
      };
    }
    return fn();
  } finally {
    for (const [name, had, own] of was) { if (had) d[name] = own; else delete d[name]; }
    delete d.__kept;
  }
}
