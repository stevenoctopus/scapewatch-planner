// The simulator's state: a clock, an account, the log book and the items held, moved forward by play.
//
// The account's skills are the very object the game's client copy `d` reads, and every entry won is marked on that
// copy the way the game stores it, so each rate asked of the client code is the rate of this account at this
// moment: its levels, its tools and pets, its share of the log (the Collector bonus). Rates are kept until a level
// or an entry changes, then asked again.

import { newAccount } from './account.js';
import { logbook } from './logbook.js';
import { skillingRates, cooldown, gatheredAs } from './skilling.js';
import { PLAN } from './readings.js';
import { own as ownOnClient } from '../entries/gameEntries.js';

/**
 * G: the game's Constants. d: a client copy owning nothing (entries/gameEntries.js emptyAccount). skills: skill ids.
 * xpTable: { level: XP }. activities: Map 'skill/activity' → activity (entries/world.js). entries: the log's entries
 * with needs. total: the size of the log. uniform(): numbers in [0, 1). readings: how open rules are read.
 * Returns the simulation: { clock (seconds played), d, account, book, items (Map item id → held), credits,
 * tasksDone, act(), runTask() }.
 */
export function newSim({ G, d, skills, xpTable, activities, entries, total = entries.length, uniform, curve, readings = PLAN }) {
  const byId = new Map(entries.map(e => [e.id, e]));
  const book = logbook(entries, { uniform, curve });
  let version = 0;
  const account = newAccount({ G, skills, xpTable, book, own(id) {
    ownOnClient(d, byId.get(id));
    d.collectionsCount = (d.collectionsCount || 0) + 1;
    version++;
  }, levelled() { version++; } });
  d.skills = account.skills;
  d.collectionsTotal = total;
  d.collectionsCount = 0;
  const rated = new Map(); // activity key → { version, rates }
  const ratesOf = (key, act) => {
    const kept = rated.get(key);
    if (kept && kept.version === version) return kept.rates;
    const rates = skillingRates(d, G, act, readings);
    rated.set(key, { version, rates });
    return rates;
  };
  const gainXp = (skill, xp, won) => {
    won.push(...account.addXp(skill, xp).entries);
  };
  const sim = {
    clock: 0, d, account, book, items: new Map(),
    credits: G.STARTING_REROLL_CREDITS, // reroll credits
    tasksDone: Object.fromEntries(skills.map(s => [s, 0])), // finished tasks per skill
    /** One cooldown of the activity `key` ('skill/activity'). Returns cooldown()'s result with `entries` won. */
    act(key, { lucky = false } = {}) {
      const act = activities.get(key);
      if (!act) throw new Error('sim: no activity ' + key);
      const c = cooldown(act, ratesOf(key, act), { lucky, stock: act.input ? sim.items.get(act.input) || 0 : 0, uniform, readings });
      sim.clock += c.seconds;
      if (c.used) sim.items.set(act.input, sim.items.get(act.input) - c.used);
      const won = [], unit = { of: 'action', skill: act.skill, activity: act.id, tier: act.tier };
      const gains = Math.max(1, c.rows.length + (c.scrap || 0)), share = c.xp / gains; // every item made pays its own XP
      for (let i = 0; i < gains; i++) {
        gainXp(act.skill, share, won);
        if (lucky) gainXp('luck', share, won); // rule lucky.mirror
      }
      const keep = id => sim.items.set(id, (sim.items.get(id) || 0) + 1);
      for (const row of c.rows) {
        won.push(...account.took(book.roll(unit, { row })));
        if (row === null) continue;
        if (act.input) { keep(row); continue; }
        // a raw gathered may turn into its rare version; the log follows what it turned into
        const as = gatheredAs(G, row, uniform), gathered = { of: 'gathered', item: row };
        keep(as.item);
        won.push(...account.took(book.roll(gathered, { row: as.item === row ? null : as.item })));
        for (const id of as.extra) { keep(id); won.push(...account.took(book.roll(gathered, { row: id }))); }
      }
      return { ...c, entries: won };
    },
    /**
     * Run one queue task to its end: { kind: 'skilling', activity, quantity, lucky }. Returns { seconds, cooldowns,
     * progress, entries }. A finished skilling task pays its reroll credit (queue.credits) and rolls what a finished
     * task rolls (the relics and telescopes, by the log book).
     */
    runTask(task) {
      if (task.kind !== 'skilling') throw new Error('sim: ' + task.kind + ' tasks are not built yet');
      const act = activities.get(task.activity), out = { seconds: 0, cooldowns: 0, progress: 0, entries: [] };
      if (!act) throw new Error('sim: no activity ' + task.activity);
      while (out.progress < task.quantity) {
        const c = sim.act(task.activity, { lucky: task.lucky });
        out.seconds += c.seconds; out.cooldowns++; out.progress += c.progress; out.entries.push(...c.entries);
      }
      sim.credits += G.REROLL_CREDIT_PER_TASK_COMPLETE;
      sim.tasksDone[act.skill]++;
      out.entries.push(...account.took(book.roll({ of: 'task', kind: 'skilling', tier: act.tier })));
      return out;
    },
  };
  return sim;
}
