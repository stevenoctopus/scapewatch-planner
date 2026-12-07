// Prices: how many hours sooner the finish comes per unit of something gained now, under a fixed policy.
//
// prices(m, p, policy, ctx, keys, opts) -> { [key]: number | null }
// priceReport(m, p, policy, ctx, keys, opts)
//   -> { prices, measure, partial, baseHours, deltas, reasons, blocking, excluded }
//
// A price is a finite difference, (T0 − T1) / Δ: T0 is the finish of simulate(m, p, policy, ctx), T1 the finish of the
// same policy from the account with Δ of the key added at t = 0 (the perturbation is applied to `p`, the account the
// base run starts from; nothing else changes). Positive = the finish comes sooner.
//
// What is measured (ruling R): finishHours when the base run has one, else partialFinishHours (everything priced done,
// only unpriced log sections left: `excluded`). The perturbed run is read on the same field. `measure` names the field
// (null when both are null), `partial` is true when it is partialFinishHours, `baseHours` is T0. When both base
// finishes are null every price is null; a perturbed run whose field is null also gives null.
//
// Keys and Δ (`deltas` gives the Δ used for each key):
//  - 'xp:<skill>': 1% of the remaining need (goal − XP; the goal is ctx.goals[skill], else valuation.targetXp, as
//    simulate takes it; 0 for a skill with no goal), at least 10k. Clipped at the 500M cap: Δ is the XP actually
//    added. The XP is a lump (no pet or tool roll, as simulate treats every XP lump). Null for a skill not on the
//    account or one already at the cap.
//  - 'log': one collection-log entry's side effects: collectionsCount + 1 (the collector bonus) and the entry's Luck
//    XP, 10 × Luck level (rules.collectionLuckXp; simulate pays it when an entry arrives, never for the entries the
//    account starts with, so it is added here once). Null when the log is full. No particular entry is owned, so with
//    the log required no gated entry (drops.pricedLogKeys, ruling U) leaves the gate: this is the worth of the count
//    and the Luck XP alone, not of an entry's hours; 'item:<id>' prices a particular entry.
//  - 'gold': 10k gold (with Alms a goal, simulate donates it at the start).
//  - 'item:<id>': the item owned (Δ 1). <id> is an own key as simulate names it ('tools:fish_lucky', 'pet:fish',
//    'shiny:allSkills', 'log:<source>:<item>', '<bucket>:<item>') or a bare item id of m.items with an unlock bucket
//    (endState BUCKETS). In simulate every owned key is a log entry, so the item also brings the log entry (count + 1
//    and its Luck XP) unless the log is full. Null for an id the model doesn't know or an item already owned. With the
//    log required, a priced entry gates the finish (simulate.js, ruling U) and is a requirement of the time split
//    (Ruling AA), so owning it also takes it off the split: its price includes the hours the split no longer spends on
//    it (near 0 for an entry another requirement dominates, e.g. a pet of a skill whose XP goal needs more XP than the
//    pet's ln 2 × 10M; the whole entry's hours for one only it needs). An entry no known track drops is blocking and
//    excluded; owning it removes that entry, and its price is the 'log' one. Either way the price is a finite
//    difference of the real (partial) finish.
//  - 'credit': 10 shared-pool credits added to ctx.leverBudget. simulate never reads the budget (only the plan search
//    does), so under a fixed policy this price is 0: a credit is worth something only to a policy that spends it.
//    Null when ctx has no leverBudget.
// Any other key is null. `reasons[key]` says why a price is null.
// opts.scale multiplies the continuous Δs (xp, gold), e.g. 0.5 to check a price is stable; opts.base is the base
// simulate result when the caller already has it (it must be simulate(m, p, policy, ctx)).
//
// Finite differences jump where Δ moves an event (a level, a drop at Λ = ln 2) across another; the Δs above are the
// brief's, and test/sim-prices.test.js checks the XP prices keep their sign and size when Δ is halved.

import { simulate } from './simulate.js';
import { initState } from './state.js';
import { XP_CAP } from './drops.js';
import { collectionLuckXp } from '../rules.js';
import { BUCKETS } from '../endState.js';

export const DELTAS = Object.freeze({ xpShare: 0.01, xpMin: 1e4, log: 1, gold: 1e4, item: 1, credit: 10 });

export function prices(m, p, policy, ctx, keys, opts) {
  return priceReport(m, p, policy, ctx, keys, opts).prices;
}

export function priceReport(m, p, policy = {}, ctx = {}, keys = [], opts = {}) {
  const scale = opts.scale != null ? opts.scale : 1;
  const base = opts.base || simulate(m, p, policy, ctx, { expected: false }); // only its finish and blocking are read
  const measure = base.finishHours != null ? 'finishHours' : base.partialFinishHours != null ? 'partialFinishHours' : null;
  const T0 = measure ? base[measure] : null;
  const out = { prices: {}, measure, partial: measure === 'partialFinishHours', baseHours: T0, deltas: {}, reasons: {}, blocking: base.blocking, excluded: base.excluded };
  const st = initState(p, m);
  for (const key of keys) {
    const fail = why => { out.prices[key] = null; out.reasons[key] = why; };
    const pert = perturb(m, p, ctx, st, key, scale);
    if (pert.reason) { fail(pert.reason); continue; }
    out.deltas[key] = pert.delta;
    if (!measure) { fail('the base run has no finish and no partial finish'); continue; }
    const T1 = simulate(m, pert.p || p, policy, pert.ctx || ctx, { expected: false })[measure];
    if (T1 == null) { fail('the perturbed run has no ' + measure); continue; }
    out.prices[key] = (T0 - T1) / pert.delta;
  }
  return out;
}

// --- perturbations: { p?, ctx?, delta } or { reason } ---

function perturb(m, p, ctx, st, key, scale) {
  if (key === 'gold') { const d = DELTAS.gold * scale; return { p: { ...p, gold: (p.gold || 0) + d }, delta: d }; }
  if (key === 'credit') {
    if (!Number.isFinite(ctx.leverBudget)) return { reason: 'no lever budget in ctx' };
    return { ctx: { ...ctx, leverBudget: ctx.leverBudget + DELTAS.credit }, delta: DELTAS.credit };
  }
  if (key === 'log') {
    if (logFull(st)) return { reason: 'the collection log is full' };
    return { p: withLogEntry(p, st, { ...p }), delta: DELTAS.log };
  }
  if (key.startsWith('xp:')) return perturbXp(m, p, ctx, st, key.slice(3), scale);
  if (key.startsWith('item:')) return perturbItem(m, p, st, key.slice(5));
  return { reason: 'unknown key' };
}

function perturbXp(m, p, ctx, st, s, scale) {
  if (!p.skills || !p.skills[s] || !st.skills[s]) return { reason: 'skill ' + s + ' is not on the account' };
  const xp = st.skills[s].xp;
  const goal = ctx.goals ? ctx.goals[s] : m.valuation.targetXp(s);
  const need = goal != null ? Math.max(0, Math.min(goal, XP_CAP) - xp) : 0;
  const want = Math.max(DELTAS.xpShare * need, DELTAS.xpMin) * scale;
  const delta = Math.min(want, XP_CAP - xp);
  if (!(delta > 0)) return { reason: s + ' is at the 500M cap' };
  return { p: { ...p, skills: { ...p.skills, [s]: { ...p.skills[s], xp: xp + delta } } }, delta };
}

const logFull = st => st.logTotal > 0 && st.logCount >= st.logTotal;

// one new log entry on q (a copy of p): count + 1 and 10 × Luck level Luck XP, capped at 500M
function withLogEntry(p, st, q) {
  q.collectionsCount = st.logCount + 1;
  const luck = st.skills.luck;
  if (luck) {
    const xp = Math.min(XP_CAP, luck.xp + collectionLuckXp(luck.level));
    q.skills = { ...(q.skills || p.skills), luck: { ...p.skills.luck, xp } };
  }
  return q;
}

function perturbItem(m, p, st, id) {
  const ownKey = resolveItem(m, p, st, id);
  if (!ownKey) return { reason: 'unknown item ' + id };
  if (st.own[ownKey] >= 0.5) return { reason: ownKey + ' is already owned' };
  const q = { ...p };
  const i = ownKey.indexOf(':'), kind = ownKey.slice(0, i), rest = ownKey.slice(i + 1);
  if (kind === 'pet' || kind === 'shiny') {
    const v = (p.pets && p.pets[rest]) || {};
    q.pets = { ...(p.pets || {}), [rest]: { normal: v.normal || 0, shiny: v.shiny || 0, [kind === 'pet' ? 'normal' : 'shiny']: 1 } };
  } else if (kind === 'log') {
    const j = rest.indexOf(':'), src = rest.slice(0, j), item = rest.slice(j + 1);
    q.collections = { ...(p.collections || {}), [src]: { ...((p.collections && p.collections[src]) || {}), [item]: true } };
  } else {
    q.unlocks = { ...(p.unlocks || {}), [kind]: { ...((p.unlocks && p.unlocks[kind]) || {}), [rest]: true } };
  }
  if (!logFull(st)) withLogEntry(p, st, q);
  return { p: q, delta: DELTAS.item };
}

// The own key simulate uses for `id`, or null when the model doesn't know it.
function resolveItem(m, p, st, id) {
  const items = m.items || {};
  const i = id.indexOf(':');
  if (i < 0) { const b = items[id] && BUCKETS[items[id].unlockType]; return b ? b + ':' + id : null; }
  const kind = id.slice(0, i), rest = id.slice(i + 1);
  if (kind === 'pet' || kind === 'shiny') return rest === 'allSkills' || st.skills[rest] ? id : null;
  if (kind === 'log') {
    const j = rest.indexOf(':');
    if (j < 0) return null;
    const src = rest.slice(0, j), item = rest.slice(j + 1);
    if (p.collections && p.collections[src] && item in p.collections[src]) return id;
    if (src === 'alms_rewards') { const lv = /^lv(\d+)$/.exec(item); return lv && +lv[1] % 5 === 0 && +lv[1] >= 5 && +lv[1] <= 120 ? id : null; }
    if (src === 'plunder_gauntlets') return items[item] ? id : null;
    if ((m.encounters || []).some(e => e.taskId === src && (e.rareDrops || []).some(d => d.itemId === item))) return id;
    const raids = (m.raids && m.raids.list) || [];
    if (raids.some(r => 'raid_' + r.id === src && ((r.dropTable && r.dropTable.rare) || []).some(d => d.itemId === item))) return id;
    return null;
  }
  return items[rest] && BUCKETS[items[rest].unlockType] === kind ? id : null;
}
