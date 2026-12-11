// What a plan's answer rolls by the way, for a chain of plans (chain.js).
//
// A plan of one step makes more than the step asks for: its actions are the first of their kind, its tasks roll
// relics, its XP rolls pets and lucky tools, its kills roll every drop of their mobs. Within one plan those rolls
// count toward every entry the plan has (bound/model.js: a need is an expected count over all the plan's columns).
// A chain plans its steps one by one, so it carries them here: each answer's rolls are added up per entry, in
// expected things (a chance's rolls by the chance; a count's units as they are), and an entry is the account's own
// once that reaches what it asks: one expected thing, or its count.
//
// The mean course, as the plan of everything at once has it, and an ESTIMATE: luck has no memory, so an account that
// rolled half an expected pet without one is as far from it as before, and the rolls still to pay for it then are
// more on average than the half this counts (on the side of too few hours); what is won earlier or later than its
// mean time speeds up or slows down the steps between, which no plan of the mean course sees.
import { unitResources, wayChance, wayUnit } from '../bound/model.js';

/**
 * entries: the log's [{ id, need }]. owned: Set of the entry ids the account owns (left as it is). made: { resource:
 * how much of it the answer makes } (model.js unitResources). toward: Map(entry id, or 'pool:<id>' for a pool's
 * next new member → the expected count rolled so far). counted(id): the units an account has done toward an
 * entry's count. draw(pool id, owned Set): the member a hit of the pool gives next (chain.js poolDraw). readings:
 * how a pool picks (a way's `open` read as 'any': a hit can land on a member owned already). spent: { 'pool:<id>':
 * the hits of the answer that paid for a member the step itself asked for, which is owned by now }.
 * A way that waits on other entries (`after`) rolls from the moment the last of them is won, within the answer too:
 * the answer's rolls are taken as made evenly over it.
 * Returns { toward: Map (a new one: what is still under way), won: [entry id] in the order won }.
 */
export function byTheWay(entries, owned, made, toward, { counted = () => 0, draw = null, readings = {}, spent = {} } = {}) {
  const has = new Set(owned), next = new Map(), when = new Map(), byId = new Map(entries.map(e => [e.id, e]));
  const amount = w => unitResources(wayUnit(w)).reduce((t, res) => t + (made[res] || 0), 0);
  // the part of the answer (0 to 1) at which `id` is won: 0 where it was owned before, 1 where it is not won in it
  const settle = id => {
    if (owned.has(id)) return 0;
    if (when.has(id)) return when.get(id);
    const e = byId.get(id);
    when.set(id, 1); // (not won, until found otherwise; also what an entry that waits on itself gets)
    if (!e || !e.need.ways || e.need.ways.some(w => w.pool)) return 1;
    const one = e.need.ways.length === 1 ? e.need.ways[0] : null, units = !!(one && one.count);
    const had = toward.get(id) || 0, need = units ? one.count - counted(id) : 1;
    // each way from where it starts: the things it rolls over the whole answer, at an even pace
    const ways = e.need.ways.map(w => ({ from: Math.max(0, ...(w.after || []).map(settle)), rate: (units ? 1 : wayChance(w)) * amount(w) })).filter(w => w.rate > 0 && w.from < 1).sort((a, b) => a.from - b.from);
    let got = had, pace = 0, at = 0;
    for (let i = 0; i <= ways.length; i++) {
      const until = i < ways.length ? ways[i].from : 1;
      if (pace > 0 && got + pace * (until - at) >= need - 1e-9) { const f = Math.min(1, at + Math.max(0, need - got) / pace); when.set(id, f); has.add(id); return f; }
      got += pace * (until - at); at = until;
      if (i < ways.length) pace += ways[i].rate;
    }
    if (got >= need - 1e-9) { when.set(id, 0); has.add(id); return 0; } // (what was rolled before is enough already)
    if (got > 0) next.set(id, got);
    return 1;
  };
  for (const e of entries) if (!owned.has(e.id) && e.need.ways) settle(e.id);
  const won = [...when].filter(([id]) => has.has(id)).sort((a, b) => a[1] - b[1]).map(([id]) => id);
  // pools: a hit gives the next new member, whichever it is; the hits left over are toward the one after
  const pools = new Map();
  for (const e of entries) for (const w of e.need.ways || []) if (w.pool) (pools.get(w.pool.id) || pools.set(w.pool.id, { ways: e.need.ways, members: [] }).get(w.pool.id)).members.push({ id: e.id, weight: w.pool.weight });
  for (const [id, p] of pools) {
    const key = 'pool:' + id, any = p.ways.some(w => w.pool && w.open && readings[w.open] === 'any');
    const total = p.members.reduce((t, m) => t + m.weight, 0);
    let hits = Math.max(0, (toward.get(key) || 0) + p.ways.reduce((t, w) => t + wayChance(w) * amount(w), 0) - (spent[key] || 0));
    for (;;) {
      const left = p.members.filter(m => !has.has(m.id));
      if (!left.length) { hits = 0; break; }
      const need = any ? total / left.reduce((t, m) => t + m.weight, 0) : 1;
      if (!draw || hits < need - 1e-9) break;
      const member = draw(id, has);
      if (!member) break;
      hits = Math.max(0, hits - need); has.add(member); won.push(member);
    }
    if (hits > 0) next.set(key, hits);
  }
  return { toward: next, won };
}
