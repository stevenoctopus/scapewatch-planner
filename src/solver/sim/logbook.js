// The simulator's log book: which collection log entries are owned, and what each event of play rolls.
//
// It reads the same requirement list as the lower bound (entries/needs.js), so a drop's chance is written down in
// one place. Where a rule is not known, the bound takes the reading that favours the player (`best`); the book takes
// the cautious one (`chance`), which is what a plan can count on.
//
// Events:
//   roll(unit, ctx?)   one unit happened: one action, loot roll, chest roll, finished task, run, wave, …
//                      An action is { of: 'action', skill, activity, tier } and also counts for ways earned per
//                      action of its tier; a task is { of: 'task', kind, tier? }; other units are as in world.js.
//                      ctx is what a way's feat or curve asks about: { ms, wave, deposits }, and for a run the
//                      share of the party's damage that was the account's own: { share }.
//                      An action may say which loot row it drew, { row }: ways that are a row of the loot table
//                      (way.row, with way.sub the share inside the row) then follow that draw. A further item
//                      of the same action (a double gather) is { row, again: true }: only row ways are drawn.
//   gain(skill, xp)    one XP gain of that size
//   reach(read)        check the thresholds; read(skill) → { level, xp }
// Each returns the ids of the entries the event gave.

/** The keys under which ways are filed, for a way's unit (several for a task of several kinds). */
function wayKeys(w) {
  const u = w.from;
  switch (u.of) {
    case 'action': return ['action:' + u.skill + '/' + (u.activity !== undefined ? u.activity : 't' + u.tier)];
    case 'task': return u.kinds.map(k => 'task:' + k + (u.tier !== undefined ? '/t' + u.tier : ''));
    case 'xp': return ['xp:' + u.skill];
    default: return [unitKey(u)];
  }
}
const unitKey = u => u.of + ':' + Object.keys(u).filter(k => k !== 'of').sort().map(k => u[k]).join('/');
/** The keys an event counts under. */
function eventKeys(u) {
  switch (u.of) {
    case 'action': return ['action:' + u.skill + '/' + u.activity, ...(u.tier !== undefined ? ['action:' + u.skill + '/t' + u.tier] : [])];
    case 'task': return ['task:' + u.kind, ...(u.tier !== undefined ? ['task:' + u.kind + '/t' + u.tier] : [])];
    default: return [unitKey(u)];
  }
}

/**
 * entries: [{ id, need }] (entries/needs.js). uniform(): numbers in [0, 1). curve(way, ctx): the chance of one unit
 * of a way whose chance the game gives as a curve (before its factor). readings: how open rules are read
 * (readings.js); a pool way's `open` names the rule of its pick.
 */
export function logbook(entries, { uniform, curve, readings = {} } = {}) {
  const owned = new Set(), counts = new Map();
  const filed = new Map(); // key → [{ entry, way }]
  const thresholds = entries.filter(e => e.need.at);
  for (const e of entries) for (const w of e.need.ways || []) for (const k of wayKeys(w)) (filed.get(k) || filed.set(k, []).get(k)).push({ entry: e, way: w });
  const has = ids => ids.every(id => owned.has(id));
  /** The chance of one unit of `w` now, or null while the way cannot give its entry. */
  const chanceOf = (w, ctx) => {
    if (w.feat) {
      const f = w.feat;
      if (f.underMs !== undefined && !(ctx.ms < f.underMs)) return null;
      if (f.wave !== undefined && !(ctx.wave >= f.wave)) return null;
      if (f.deposits !== undefined && !(ctx.deposits >= f.deposits)) return null;
    }
    // a drop that asks for more than a share of the run's damage (rule raid.rares)
    if (w.minShare !== undefined && ctx.share !== undefined && !(ctx.share > w.minShare)) return null;
    if (w.then && has(w.then.after)) return w.then.chance;
    if (w.after && !has(w.after)) return null;
    // the event names the loot row it drew: the row decides, and only the pick inside the row is still rolled
    if (w.row !== undefined && ctx.row !== undefined) return w.chance > 0 && ctx.row === w.row ? (w.sub !== undefined ? w.sub : 1) : 0;
    // a loot roll that names the rares it dropped: the drop decides
    if (w.drop !== undefined && ctx.drops !== undefined) return w.chance > 0 && ctx.drops.has(w.drop) ? 1 : 0;
    if (w.chance === null) {
      if (!curve) throw new Error('logbook: no curve given for ' + w.curve);
      return curve(w, ctx) * (w.factor !== undefined ? w.factor : 1);
    }
    return w.chance * (w.share !== undefined ? w.share : 1);
  };
  const book = {
    owned,
    get left() { return entries.length - owned.size; },
    roll(unit, ctx = {}) {
      const got = [], pools = new Map(), seen = new Set();
      for (const key of eventKeys(unit)) for (const { entry, way } of filed.get(key) || []) {
        // a pool whose pick is read as 'any' keeps its owned members: a hit can land on one of them
        const any = way.pool && way.open && readings[way.open] === 'any';
        if ((owned.has(entry.id) && !any) || seen.has(entry.id) || got.includes(entry.id)) continue;
        if (ctx.again && way.row === undefined) continue; // one more item of the same unit: only its own row is drawn again
        if (way.pool) { (pools.get(way.pool.id) || pools.set(way.pool.id, []).get(way.pool.id)).push({ entry, way }); continue; }
        seen.add(entry.id);
        if (way.count) { // certain at its count of units
          const n = (counts.get(entry.id) || 0) + 1;
          counts.set(entry.id, n);
          if (n >= way.count) got.push(entry.id);
          continue;
        }
        const p = chanceOf(way, ctx);
        if (p === null || p <= 0) continue;
        if (p >= 1 || uniform() < p) got.push(entry.id);
      }
      // a pool: one roll for a hit, then one of its members not yet owned, by weight (or any member, owned ones
      // too, where the pick is read so: then a hit on an owned member gives nothing)
      for (const members of pools.values()) {
        if (members.every(m => owned.has(m.entry.id))) continue;
        const p = chanceOf(members[0].way, ctx);
        if (p === null || p <= 0 || !(p >= 1 || uniform() < p)) continue;
        const total = members.reduce((t, m) => t + m.way.pool.weight, 0);
        let pick = members[members.length - 1];
        if (members.length > 1) {
          let at = uniform() * total;
          for (const m of members) { at -= m.way.pool.weight; if (at < 0) { pick = m; break; } }
        }
        if (!owned.has(pick.entry.id)) got.push(pick.entry.id);
      }
      for (const id of got) owned.add(id);
      return got;
    },
    /**
     * The units done so far toward the count of entry `id` (a Tablet's clears). With `n`: an account under way
     * has done that many already.
     */
    counted(id, n) {
      const e = entries.find(x => x.id === id);
      if (!e) throw new Error('logbook: no entry ' + id);
      if (!(e.need.ways || []).some(w => w.count)) throw new Error('logbook: ' + id + ' is not counted in units');
      if (n !== undefined) counts.set(id, n);
      return counts.get(id) || 0;
    },
    gain(skill, xp) {
      const got = [];
      for (const key of ['xp:' + skill, 'xp:any']) for (const { entry, way } of filed.get(key) || []) {
        if (owned.has(entry.id) || got.includes(entry.id)) continue;
        const p = Math.min(xp, way.cap ? way.cap.xp : Infinity) * way.chance;
        if (p > 0 && (p >= 1 || uniform() < p)) got.push(entry.id);
      }
      for (const id of got) owned.add(id);
      return got;
    },
    reach(read) {
      const got = [];
      for (const e of thresholds) {
        if (owned.has(e.id)) continue;
        if (e.need.at.every(a => { const s = read(a.skill) || { level: 0, xp: 0 }; return a.xp !== undefined ? s.xp >= a.xp : s.level >= a.level; })) got.push(e.id);
      }
      for (const id of got) owned.add(id);
      return got;
    },
  };
  return book;
}
