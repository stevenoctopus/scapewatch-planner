// The simulator's account: every skill's XP and level, and what a gain sets off in the collection log.
//
// The rules are the game's own, passed in as its Constants (G) and its XP table:
//   a skill's XP total stops at XP_HARD_CAP, but a gain past it still rolls whatever XP rolls (rule xp.gainPastCap);
//   the level is the XP table's, up to maxLevelFor(skill); Life starts at LIFE_STARTING_XP;
//   every new log entry pays collectionUnlockLuckXp(Luck level) Luck XP, flat (the Atlas: 10 x floor(Luck level)).
// `skills` is the object the game's client code reads ({ id: { level, xp } }), so a client copy given this object
// shows the rates of this very account.

/**
 * G: the game's Constants. skills: the skill ids. xpTable: { level: XP needed }. book: the log book (logbook.js).
 * own(id): called for every entry the account comes to own (to mark it on a client copy). levelled(skill): called
 * when a gain raises that skill's level.
 * Returns { skills, entries, addXp(skill, amount), took(ids) }.
 */
export function newAccount({ G, skills: ids, xpTable, book, own = () => {}, levelled = () => {}, xp: held = {} }) {
  const top = Math.max(...Object.keys(xpTable).map(Number));
  const levelAt = (skill, xp, from) => {
    const max = Math.min(G.maxLevelFor(skill), top);
    let level = from;
    while (level < max && xp + 1e-6 >= xpTable[level + 1]) level++; // XP holds fractions (xp.rounding): a sum a hair short of a level is that level
    return level;
  };
  const skills = {};
  for (const id of ids) {
    const xp = held[id] !== undefined ? held[id] : id === 'life' ? G.LIFE_STARTING_XP : 0;
    skills[id] = { level: levelAt(id, xp, 1), xp };
  }
  const read = skill => skills[skill];
  const account = {
    skills,
    entries: 0,
    /** One XP gain. Returns { levels: levels gained in that skill, entries: ids of the log entries it led to }. */
    addXp(skill, amount) {
      const s = skills[skill], before = s.level;
      s.xp = Math.min(G.XP_HARD_CAP, s.xp + amount);
      s.level = levelAt(skill, s.xp, s.level);
      if (s.level > before) levelled(skill);
      const entries = account.took([...book.gain(skill, amount), ...book.reach(read)]);
      return { levels: s.level - before, entries };
    },
    /** Entries the log book just gave: each pays its Luck XP. Returns them with any entry that XP led to. */
    took(ids) {
      const all = [];
      for (const id of ids) {
        all.push(id);
        account.entries++;
        own(id);
        all.push(...account.addXp('luck', G.collectionUnlockLuckXp(skills.luck.level)).entries);
      }
      return all;
    },
  };
  return account;
}
