// The task queue (docs/task-queue.md): which tasks the game offers, and which mixes of tasks a player who picks every
// row (Steven, 7 Dec 2026: "always present"; the tool picks, reorders, rerolls and switches lanes) can actually run.
//
// The game (client bundle, rules module and changelog strings; the rolls themselves happen on the server):
//  - Every completed task adds one new row. A row has QUEUE_OPTIONS_PER_SLOT = 3 options. The lane ("task type") at the
//    moment the row is rolled decides its mix: skills lane 2 skilling + 1 combat, slay lane 1 skilling + 2 combat
//    (changelog v0.9.90; Steven). You pick one option per row; rows can be reordered freely (task_queue_reorder).
//  - A reroll keeps the option you picked and rerolls the others from the lane you are on now: 2 skilling for
//    REROLL_COST 5 on the skills lane, 2 mobs from your master for SLAY_REROLL_COST 10 on the slay lane (tooltip "Keeps
//    the option you picked, rerolls the other 2 as skilling tasks / as combat tasks from <master>"; v0.9.90 "a slay
//    reroll turns a row into three mobs").
//  - Reroll credits: +1 per completed skilling task, none per combat task (v0.9.92: "skilling tasks pay 1 credit and
//    combat tasks pay none"), +10 per Thank You claim (rules.js), quest rewards (quests.js rerollCredits).
//  - Task size: base = DEFAULT_{GATHER,PROCESS,SLAY}_QUANTITY (60, 40, 40) + floor(total level / 100) × QUANTITY_BONUS
//    (6, 6, 3); with the quantity lever q, adjustedBaseQuantity = max(10, base + 10 q); the task rolls in
//    quantityRange = [round(b/2), round(3b/2)]. Every one of the 30 options in the owner's export (7 Dec) lies in its range.
//
// The odds of what a draw is (the Task Weights screen's percentages; the server's roll is not in the client, so these
// are the client display formula, unproven on the server: QUEUE_ODDS_NOTE):
//  - a skilling draw picks a skill ∝ 1.25^lever over the rollable skills, plus the 'quests' pseudo-skill when an active
//    quest's current step is a visit to a node with activities (_calcSkillPercentages, _hasViableQuestSteps); the
//    Quests share shown is that share + 2.5% per enabled Questing Sextant variant + 1% per telescope
//    (_calcQuestDisplayPct; how the server adds it is not in the client: QUEST_BONUS_NOTE);
//  - then an activity ∝ baseQty × 1.25^(weight × almanac mult) over the skill's activities your level allows
//    (_renderActivities; almanacLeverMult = 1 + almanacs owned, Farm and Brew only);
//  - a combat draw picks a mob of your master's tier ∝ 1.25^(lever × (Chaos ? 2 : 1)) among the ones you can fight
//    (master card chances; CHAOS_LEVER_MULT 2).
//  Nodes (∝ 1.25^node lever) price a task's walk in walking.js; the queue's task order does not feed it yet (WALK_NOTE).
//
// What a policy can run (exact, for the draw model above). Write a row policy π as (roll lane, rS skills-lane rerolls,
// rC slay-lane rerolls), the rerolls fixed in advance: its row sees A_π = a + 2 rS skilling draws and B_π = b + 2 rC
// combat draws ((a, b) = (2, 1) on the skills lane, (1, 2) on the slay lane), all independent (DRAWS_NOTE), and costs
// 5 rS + 10 rC credits. Keeping, at each reroll, the best option seen by a fixed priority order ends the row on the
// best seen; over priority orders and mixes of them, the shares x of task types (fractions of rows) a policy can
// deliver are exactly the base polytope of the coverage function
//     f_π(S) = P(the row sees a type in S) = 1 − (1 − P(S))^A_π (1 − Q(S))^B_π,
// (P, Q: the skilling and combat draw distributions): x(S) ≤ f_π(S) is necessary (a row ends on S only if it saw S),
// and every vertex of {x ≥ 0: x(S) ≤ f(S) ∀S, x(all) = 1} is a priority order's shares (f is submodular). Rows split
// between policies with weights W_π (Σ W = 1) deliver the Minkowski sum of those polytopes, which is the base polytope
// of Σ W_π f_π (polymatroids add): x(S) ≤ Σ_π W_π f_π(S) for every set S, credits Σ W_π cost_π per row. Linear in
// (x, W), so the simulator's LP takes it as rows (queueAux). Adaptive rerolls (reroll only while nothing good is in the
// row) use fewer credits than a fixed count; they are not in this set yet (ADAPTIVE_NOTE), so it is a sound inner set:
// every plan it allows can be played.
//
// Separation (the most violated set, exact): Σ_π W_π f_π(S) depends on S only through (P(S), Q(S)) and is concave in
// P(S) for a fixed Q(S) and in Q(S) for a fixed P(S); for a fixed P(S) the largest x(S) is a greedy prefix by x_i/p_i
// and a concave minus linear-in-pieces maximum lies on a prefix's end, so a most violated set is (a prefix of the
// skilling types by x/p) ∪ (a prefix of the combat types by x/q): every pair is tried.

export const QUEUE = {
  QUEUE_OPTIONS_PER_SLOT: 3,
  TASK_QUEUE_SLOTS: 12,
  TASK_QUEUE_BASE_SLOTS: 5,
  TASK_QUEUE_LEVEL_STEP: 500,
  TASK_QUEUE_LEVEL_CAP: 3000,
  SLAY_QUEUE_SLOTS: 4,
  FOURTH_OPTION_CHANCE: 0.2,
  REROLL_COST: 5,
  SLAY_REROLL_COST: 10,
  STARTING_REROLL_CREDITS: 200,
  CREDIT_PER_SKILL_TASK: 1,
  CREDIT_PER_COMBAT_TASK: 0,
  DEFAULT_GATHER_QUANTITY: 60,
  DEFAULT_PROCESS_QUANTITY: 40,
  DEFAULT_SLAY_QUANTITY: 40,
  QUANTITY_MILESTONE_INTERVAL: 100,
  QUANTITY_BONUS_GATHER: 6,
  QUANTITY_BONUS_PROCESS: 6,
  QUANTITY_BONUS_SLAY: 3,
  CHAOS_LEVER_MULT: 2,
  LEVER_MAX: 5, // the Master's Writ's quantity lever picker opens at LEVER_MAX (client writ panel _qty)
  DAILY_TOOL_HOURS: 24, // LUCKY_STAMP_DAY_MS 864e5; the seal and writ come back at 00:00 UTC
  QUESTING_SEXTANT_BONUS_PER: 0.025,
  TELESCOPE_QUEST_BONUS_PER: 0.01,
  LANES: { skills: { skill: 2, combat: 1 }, slay: { skill: 1, combat: 2 } },
};

export const QUEUE_ODDS_NOTE = 'unmodelled: task queue odds are the client display formula (Task Weights screen), unproven on the server; measure from recorded rows';
export const QUEST_BONUS_NOTE = 'unmodelled: Questing Sextant / telescope Quest bonus added to the Quests share as the client shows it (server rule unknown)';
export const DRAWS_NOTE = 'unmodelled: the draws in a row are taken as independent (the server may re-roll duplicates: QUEUE_ROLL_MAX_RETRIES 20)';
export const ADAPTIVE_NOTE = 'unmodelled: rerolls are a fixed count per row (adaptive rerolling would use fewer credits)';
export const FOURTH_NOTE = "unmodelled: a Fourth Option row (chance 0.2 per row once owned) is taken to add one draw of the lane's own kind (Steven's assumption, 7 Dec 2026: 3 skilling + 1 combat on the skills lane, 3 combat + 1 skilling on the slay lane; the client doesn't show it), and a reroll still rolls 2 new options";
export const QUANTITY_NOTE = 'unmodelled: task size uniform over its range (mean = adjusted base), server roll unknown';
export const WALK_NOTE = 'unmodelled: the walk to a task starts from another task of the same track (walking.js), not from the task before it in the queue; the queue order is not chosen to shorten walks';
// The daily tools (client DAILY_TOOLS, _toolEffect, changelog): one each per 24 h, and one daily tool per task.
//  Master's Writ: swap a queued task for any skilling task you pick ("Any activity you have the level for, at any place
//    you have discovered"), at the quantity lever you pick (LEVER_MIN or PROCESSING_LEVER_MIN to LEVER_MAX).
//  Bounty Seal: "Twice the quantity: 2x XP and 2x rewards" (a slay task: "Twice the kills").
//  Lucky Stamp: make a queued task lucky ("2x xp, 2x rewards, no failed actions"; a slay task: "2x slay XP, 2x combat
//    XP for your training focus, +Luck XP equal to both"); not on a task that is already lucky.
export const WRIT_NOTE = "unmodelled: the Master's Writ task is written at quantity lever 5 (the most work per writ; a smaller lever would cost fewer credits per hour, worth well under a credit a day)";
export const STAMP_NOTE = "unmodelled: a stamped task runs at its track's all-lucky rates as a share of the split (one a day on average), and it is taken to be a normal task the queue offered on that track (the stamp lands on it as it is offered)";
export const DAILY_TASK_NOTE = 'unmodelled: a sealed or written task counts as one task for per-task rolls and bank trips at the track\'s own size (its work is counted as task-equivalents)';
export const LUCKY_PICK_NOTE = 'unmodelled: lucky options are not picked on purpose (rates carry the average lucky chance)';

const W = p => Math.pow(1.25, p);

/** Queue rows below the current task: 5 + 1 per 500 total level up to 3000, + 1 with the Auditor's Docket, at most 12. */
export function queueRowCount(totalLevel, hasDocket = false) {
  const q = QUEUE;
  const lvl = Math.floor(Math.min(totalLevel || 0, q.TASK_QUEUE_LEVEL_CAP) / q.TASK_QUEUE_LEVEL_STEP);
  return Math.min(q.TASK_QUEUE_SLOTS, q.TASK_QUEUE_BASE_SLOTS + lvl + (hasDocket ? 1 : 0));
}

/** A task's base size before its quantity lever: 'gather' | 'process' | 'slay' at a total level. */
export function baseTaskQuantity(kind, totalLevel) {
  const q = QUEUE, n = Math.floor((totalLevel || 0) / q.QUANTITY_MILESTONE_INTERVAL);
  if (kind === 'gather') return q.DEFAULT_GATHER_QUANTITY + n * q.QUANTITY_BONUS_GATHER;
  if (kind === 'process') return q.DEFAULT_PROCESS_QUANTITY + n * q.QUANTITY_BONUS_PROCESS;
  if (kind === 'slay') return q.DEFAULT_SLAY_QUANTITY + n * q.QUANTITY_BONUS_SLAY;
  throw new Error('baseTaskQuantity: unknown kind ' + kind);
}
/** The game's adjustedBaseQuantity and quantityRange; mean of the range under a uniform roll (QUANTITY_NOTE). */
export function taskQuantity(base, qtyLever = 0) {
  const b = Math.max(10, base + (qtyLever || 0) * 10);
  const min = Math.round(b * 0.5), max = Math.round(b * 1.5);
  return { base: b, min, max, mean: (min + max) / 2 };
}

/** Questing Sextant (novice, expert; enabled) + telescopes owned: the Quests share bonus the client shows. */
export function questBonus({ sextants = 0, telescopes = 0 } = {}) {
  return sextants * QUEUE.QUESTING_SEXTANT_BONUS_PER + telescopes * QUEUE.TELESCOPE_QUEST_BONUS_PER;
}

/**
 * The skilling draw: { [typeId]: probability } where a type is 'act:<skill>:<activityId>' or 'quests'.
 * spec = { ad (activitiesData: { skill: { activities: [{ id, tier, level, baseQty }] } }), levels: { skill: level },
 *   weights: { skills: { skill|'quests': pts }, activities: { skill: { activityId: { weight } } } },
 *   almanacs: { skill: count } (Farm/Brew almanacs owned), questViable: bool, questBonus: number }
 * Rollable skills are the ones in ad (the 15 with rollable: true in skills.json). A skill with no activity at its level
 * keeps its share but can't be drawn: that share is reported as `dead` (the server's handling is unknown).
 */
export function skillDraw(spec) {
  const { ad, levels = {}, weights = {}, almanacs = {}, questViable = false } = spec;
  const sw = weights.skills || {}, aw = weights.activities || {};
  const skills = Object.keys(ad || {}).sort();
  const keys = skills.slice();
  if (questViable) keys.push('quests');
  let tot = 0;
  const ws = {};
  for (const k of keys) { ws[k] = W(sw[k] || 0); tot += ws[k]; }
  const share = {};
  for (const k of keys) share[k] = tot > 0 ? ws[k] / tot : 0;
  if (questViable && spec.questBonus) {
    // the client's Quests share is the lever share plus the bonus (QUEST_BONUS_NOTE); the other skills keep their
    // proportions in what is left
    const q0 = share.quests, q1 = Math.min(1, q0 + spec.questBonus);
    for (const k of skills) share[k] = q0 < 1 ? share[k] * (1 - q1) / (1 - q0) : 0;
    share.quests = q1;
  }
  const p = {};
  let dead = 0;
  for (const s of skills) {
    const L = levels[s] || 1, mult = 1 + (almanacs[s] || 0);
    const acts = ((ad[s] && ad[s].activities) || []).filter(a => (a.level || 1) <= L);
    let z = 0;
    const wa = acts.map(a => { const v = (a.baseQty || 1) * W(((aw[s] && aw[s][a.id] && aw[s][a.id].weight) || 0) * mult); z += v; return v; });
    if (!(z > 0)) { dead += share[s]; continue; }
    acts.forEach((a, i) => { if (wa[i] > 0) p['act:' + s + ':' + a.id] = share[s] * wa[i] / z; });
  }
  if (questViable && share.quests > 0) p.quests = share.quests;
  return { p, dead };
}

/**
 * The combat draw: { [typeId 'mob:<taskId>']: probability } for a master's mobs.
 * spec = { mobs: [taskId] (the master's pool: tierEncounters[tier], or every tier's for the Chaos master), chaos: bool,
 *   canFight: taskId => bool, weights: { activities: { slay: { taskId: { weight } } } } }
 */
export function combatDraw(spec) {
  const { mobs = [], chaos = false, canFight = () => true, weights = {} } = spec;
  const lw = (weights.activities && weights.activities.slay) || {};
  const mult = chaos ? QUEUE.CHAOS_LEVER_MULT : 1;
  let z = 0;
  const w = {};
  for (const id of mobs) if (canFight(id)) { w[id] = W(((lw[id] && lw[id].weight) || 0) * mult); z += w[id]; }
  const q = {};
  for (const id of Object.keys(w).sort()) q['mob:' + id] = w[id] / z;
  return { q };
}

/**
 * Row policies: { id, lane, rS, rC, A, B, cost } for roll lane × rerolls, rS ≤ maxS, rC ≤ maxC. Policies that see the
 * same draws for no less credits than another are dropped.
 */
export function rowPolicies({ maxS = 12, maxC = 6, slayLane = true, fourth = 0 } = {}) {
  const out = [], seen = new Map();
  for (const lane of slayLane ? ['skills', 'slay'] : ['skills']) {
    const L = QUEUE.LANES[lane];
    for (let rS = 0; rS <= maxS; rS++) for (let rC = 0; rC <= maxC; rC++) {
      const A = L.skill + 2 * rS, B = L.combat + 2 * rC, cost = QUEUE.REROLL_COST * rS + QUEUE.SLAY_REROLL_COST * rC;
      const k = A + ',' + B, prev = seen.get(k);
      if (prev && prev.cost <= cost) continue;
      const pol = { id: lane + ':s' + rS + ':c' + rC, lane, rS, rC, A, B, cost };
      // Fourth Option (FOURTH_NOTE): with chance `fourth` the row has one more draw of the lane's own kind
      if (fourth > 0) pol.fourth = { p: fourth, A: A + (lane === 'skills' ? 1 : 0), B: B + (lane === 'slay' ? 1 : 0) };
      if (prev) out.splice(out.indexOf(prev), 1, pol); else out.push(pol);
      seen.set(k, pol);
    }
  }
  return out;
}

/** f_π(S) from S's skilling and combat mass. */
// With the Fourth Option it is the mix (1 − p) f_{A,B} + p f_{A',B'}: still a positive sum of terms of this form, so
// mostViolated's prefix-pair separation stays exact.
const cov = (A, B, PS, QS) => 1 - Math.pow(1 - PS, A) * Math.pow(1 - QS, B);
export const coverage = (pol, PS, QS) => pol.fourth ? (1 - pol.fourth.p) * cov(pol.A, pol.B, PS, QS) + pol.fourth.p * cov(pol.fourth.A, pol.fourth.B, PS, QS) : cov(pol.A, pol.B, PS, QS);

/**
 * The most violated set for row shares x ({ typeId: share of rows }, Σ ≤ 1) under policy weights w ({ policyId: share
 * of rows }): max over S of x(S) − Σ_π w_π f_π(S). Types in p are skilling, in q combat; a type with x > 0 in neither
 * can never be offered (violation ∞). Returns { S: [typeId], gap, PS, QS }.
 */
export function mostViolated(x, w, p, q, policies) {
  const pols = policies.filter(pl => (w[pl.id] || 0) > 0);
  const F = (PS, QS) => pols.reduce((s, pl) => s + w[pl.id] * coverage(pl, PS, QS), 0);
  const never = Object.keys(x).filter(k => x[k] > 0 && !(p[k] > 0) && !(q[k] > 0));
  if (never.length) return { S: never, gap: Infinity, PS: 0, QS: 0 };
  const order = d => Object.keys(x).filter(k => x[k] > 0 && d[k] > 0).sort((a, b) => x[b] / d[b] - x[a] / d[a] || (a < b ? -1 : 1));
  const os = order(p), oc = order(q);
  const pre = (o, d) => { const xs = [0], ds = [0]; for (const k of o) { xs.push(xs[xs.length - 1] + x[k]); ds.push(Math.min(1, ds[ds.length - 1] + d[k])); } return { xs, ds }; };
  const ps = pre(os, p), pc = pre(oc, q);
  let best = { i: 0, j: 0, gap: -Infinity };
  for (let i = 0; i <= os.length; i++) for (let j = 0; j <= oc.length; j++) {
    if (!i && !j) continue;
    const g = ps.xs[i] + pc.xs[j] - F(ps.ds[i], pc.ds[j]);
    if (g > best.gap) best = { i, j, gap: g };
  }
  if (best.gap === -Infinity) return { S: [], gap: 0, PS: 0, QS: 0 };
  return { S: [...os.slice(0, best.i), ...oc.slice(0, best.j)], gap: best.gap, PS: ps.ds[best.i], QS: pc.ds[best.j] };
}

/**
 * Every prefix pair that is the most violated of its row or of its column (for each skilling prefix the best combat
 * prefix, and the other way round), with gap > tol, most violated first: the sets mostViolated passes over on the way
 * to its one. Each is a valid inequality of the queue (any set is), so adding them all changes no optimum; it only
 * spares solves (allocateQueued).
 */
export function violatedSets(x, w, p, q, policies, tol) {
  const pols = policies.filter(pl => (w[pl.id] || 0) > 0);
  const F = (PS, QS) => pols.reduce((s, pl) => s + w[pl.id] * coverage(pl, PS, QS), 0);
  const order = d => Object.keys(x).filter(k => x[k] > 0 && d[k] > 0).sort((a, b) => x[b] / d[b] - x[a] / d[a] || (a < b ? -1 : 1));
  const os = order(p), oc = order(q);
  const pre = (o, d) => { const xs = [0], ds = [0]; for (const k of o) { xs.push(xs[xs.length - 1] + x[k]); ds.push(Math.min(1, ds[ds.length - 1] + d[k])); } return { xs, ds }; };
  const ps = pre(os, p), pc = pre(oc, q);
  const nI = os.length + 1, nJ = oc.length + 1, G = new Float64Array(nI * nJ);
  for (let i = 0; i < nI; i++) for (let j = 0; j < nJ; j++) G[i * nJ + j] = !i && !j ? -Infinity : ps.xs[i] + pc.xs[j] - F(ps.ds[i], pc.ds[j]);
  const pick = new Map();
  for (let i = 0; i < nI; i++) { let bj = -1, bg = tol; for (let j = 0; j < nJ; j++) if (G[i * nJ + j] > bg) { bg = G[i * nJ + j]; bj = j; } if (bj >= 0) pick.set(i * nJ + bj, bg); }
  for (let j = 0; j < nJ; j++) { let bi = -1, bg = tol; for (let i = 0; i < nI; i++) if (G[i * nJ + j] > bg) { bg = G[i * nJ + j]; bi = i; } if (bi >= 0) pick.set(bi * nJ + j, bg); }
  return [...pick].sort((a, b) => b[1] - a[1] || a[0] - b[0]).map(([k, gap]) => { const i = Math.floor(k / nJ), j = k % nJ; return { S: [...os.slice(0, i), ...oc.slice(0, j)], gap, PS: ps.ds[i], QS: pc.ds[j] }; });
}

/**
 * The prefixes of every type of `lossOf` ({ typeId: hours a row of it loses }) in ascending loss (ties by id), as
 * sets of the queue: [{ S, gap: 0, PS, QS }] (PS, QS: the set's skilling and combat draw mass). The full set is left
 * out (its row is the queue's own).
 */
export function chainSets(lossOf, p, q) {
  const order = Object.keys(lossOf).filter(k => p[k] > 0 || q[k] > 0).sort((a, b) => lossOf[a] - lossOf[b] || (a < b ? -1 : 1));
  const out = [];
  let PS = 0, QS = 0;
  for (let i = 0; i < order.length - 1; i++) {
    const k = order[i];
    if (p[k] > 0) PS = Math.min(1, PS + p[k]); else QS = Math.min(1, QS + q[k]);
    out.push({ S: order.slice(0, i + 1), gap: 0, PS, QS });
  }
  return out;
}

/**
 * mostViolated's k most violated prefix pairs (each a valid cut: x(S) ≤ Σ w f(S) holds for every S of a reachable
 * mix), best first, gap > tol only. The first is mostViolated's set.
 */
export function topViolated(x, w, p, q, policies, k = 8, tol = 0) {
  const best = mostViolated(x, w, p, q, policies);
  if (!(best.gap > tol) || best.gap === Infinity || k <= 1) return best.gap > tol ? [best] : [];
  const pols = policies.filter(pl => (w[pl.id] || 0) > 0);
  const F = (PS, QS) => pols.reduce((s, pl) => s + w[pl.id] * coverage(pl, PS, QS), 0);
  const order = d => Object.keys(x).filter(kk => x[kk] > 0 && d[kk] > 0).sort((a, b) => x[b] / d[b] - x[a] / d[a] || (a < b ? -1 : 1));
  const os = order(p), oc = order(q);
  const pre = (o, d) => { const xs = [0], ds = [0]; for (const kk of o) { xs.push(xs[xs.length - 1] + x[kk]); ds.push(Math.min(1, ds[ds.length - 1] + d[kk])); } return { xs, ds }; };
  const ps = pre(os, p), pc = pre(oc, q);
  const all = [];
  for (let i = 0; i <= os.length; i++) for (let j = 0; j <= oc.length; j++) {
    if (!i && !j) continue;
    const g = ps.xs[i] + pc.xs[j] - F(ps.ds[i], pc.ds[j]);
    if (g > tol) all.push({ i, j, g });
  }
  all.sort((a, b) => b.g - a.g);
  return all.slice(0, k).map(({ i, j, g }) => ({ S: [...os.slice(0, i), ...oc.slice(0, j)], gap: g, PS: ps.ds[i], QS: pc.ds[j] }));
}

/** P(S), Q(S) of a set. */
export function massOf(S, p, q) {
  let PS = 0, QS = 0;
  for (const k of S) { PS += p[k] || 0; QS += q[k] || 0; }
  return { PS: Math.min(1, PS), QS: Math.min(1, QS) };
}

// A small dense LP: minimise c·v subject to rows (Σ a v ≥ b, or = b), v ≥ 0. Two-phase simplex with Bland's rule
// (cannot cycle). Sizes here are tens of rows by a few hundred columns.
export function solveLP(c, rows) {
  const n = c.length, m = rows.length;
  // standard form: a v − s = b (≥) or a v = b; make b ≥ 0; artificials on every row
  const nS = rows.filter(r => !r.eq).length;
  const N = n + nS + m;
  const T = [];
  let si = 0;
  for (let i = 0; i < m; i++) {
    const r = rows[i], row = new Float64Array(N + 1);
    for (let j = 0; j < n; j++) row[j] = r.a[j] || 0;
    if (!r.eq) row[n + si++] = -1;
    row[N] = r.b;
    if (row[N] < 0) for (let j = 0; j <= N; j++) row[j] = -row[j];
    row[n + nS + i] = 1;
    T.push(row);
  }
  const basis = rows.map((_, i) => n + nS + i);
  const EPS = 1e-11;
  const run = (cost, allowed) => {
    for (let it = 0; it < 50000; it++) {
      // reduced costs
      let enter = -1;
      for (let j = 0; j < N; j++) {
        if (!allowed(j) || basis.includes(j)) continue;
        let rc = cost[j] || 0;
        for (let i = 0; i < m; i++) rc -= (cost[basis[i]] || 0) * T[i][j];
        if (rc < -EPS) { enter = j; break; }
      }
      if (enter < 0) return true;
      let leave = -1, best = Infinity;
      for (let i = 0; i < m; i++) {
        const a = T[i][enter];
        if (a > EPS) { const r = T[i][N] / a; if (r < best - EPS || (Math.abs(r - best) <= EPS && basis[i] < basis[leave])) { best = r; leave = i; } }
      }
      if (leave < 0) return false; // unbounded
      const pr = T[leave], pv = pr[enter];
      for (let j = 0; j <= N; j++) pr[j] /= pv;
      for (let i = 0; i < m; i++) if (i !== leave) { const f = T[i][enter]; if (f) for (let j = 0; j <= N; j++) T[i][j] -= f * pr[j]; }
      basis[leave] = enter;
    }
    throw new Error('solveLP: iteration limit');
  };
  const c1 = new Float64Array(N);
  for (let i = 0; i < m; i++) c1[n + nS + i] = 1;
  run(c1, () => true);
  let infeas = 0;
  for (let i = 0; i < m; i++) if (basis[i] >= n + nS) infeas += T[i][N];
  if (infeas > 1e-9) return { feasible: false, infeasibility: infeas };
  // drive remaining (zero) artificials out where possible
  for (let i = 0; i < m; i++) if (basis[i] >= n + nS) {
    for (let j = 0; j < n + nS; j++) if (Math.abs(T[i][j]) > 1e-9 && !basis.includes(j)) {
      const pr = T[i], pv = pr[j];
      for (let k = 0; k <= N; k++) pr[k] /= pv;
      for (let r = 0; r < m; r++) if (r !== i) { const f = T[r][j]; if (f) for (let k = 0; k <= N; k++) T[r][k] -= f * pr[k]; }
      basis[i] = j; break;
    }
  }
  const c2 = new Float64Array(N);
  for (let j = 0; j < n; j++) c2[j] = c[j];
  if (!run(c2, j => j < n + nS)) return { feasible: true, unbounded: true };
  const v = new Array(n).fill(0);
  for (let i = 0; i < m; i++) if (basis[i] < n) v[basis[i]] = T[i][N];
  return { feasible: true, v, value: v.reduce((s, x, j) => s + x * c[j], 0) };
}

/**
 * The best policy mix for row shares x ({ typeId: share of the plan's rows }, Σ x = 1) with at most `budget` reroll
 * credits per row: the largest θ ≤ 1 such that θ x(S) ≤ Σ_π w_π f_π(S) for every set S of the plan's types (cutting
 * planes on the exact separation). θ is the share of all rows the plan's tasks can fill; the other 1 − θ are rows
 * where nothing the plan wants was offered (spill: some other task runs). Then, at that θ, the fewest credits.
 * Returns { theta, creditsPerRow, w: { policyId: share }, cuts }. A type the draws never offer gives θ = 0.
 */
export function bestMix(x, p, q, policies, { budget = Infinity, tol = 1e-10, maxCuts = 300 } = {}) {
  const keys = Object.keys(x).filter(k => x[k] > 0);
  if (!keys.length) return { theta: 1, creditsPerRow: 0, w: { [policies[0].id]: 1 }, cuts: [] };
  if (keys.some(k => !(p[k] > 0) && !(q[k] > 0))) return { theta: 0, creditsPerRow: 0, w: { [policies[0].id]: 1 }, cuts: [], never: keys.filter(k => !(p[k] > 0) && !(q[k] > 0)) };
  const nP = policies.length;
  const all = massOf(keys, p, q);
  const cuts = [{ S: keys, PS: all.PS, QS: all.QS }];
  const xOf = S => S.reduce((s, k) => s + (x[k] || 0), 0);
  // variables: w_1..w_nP, θ
  const build = (thetaFixed) => {
    const rows = [{ a: [...new Array(nP).fill(1), 0], b: 1, eq: true }];
    if (isFinite(budget)) rows.push({ a: [...policies.map(pl => -pl.cost), 0], b: -budget });
    rows.push({ a: [...new Array(nP).fill(0), -1], b: -1 });
    if (thetaFixed !== undefined) rows.push({ a: [...new Array(nP).fill(0), 1], b: thetaFixed });
    for (const ct of cuts) rows.push({ a: [...policies.map(pl => coverage(pl, ct.PS, ct.QS)), -xOf(ct.S)], b: 0 });
    return rows;
  };
  const read = r => { const w = {}; r.v.slice(0, nP).forEach((v, j) => { if (v > 1e-15) w[policies[j].id] = v; }); return { w, theta: r.v[nP] }; };
  let cur = null;
  for (let k = 0; k < maxCuts; k++) {
    const r = solveLP([...new Array(nP).fill(0), -1], build());
    if (!r.feasible) throw new Error('bestMix: budget below the cheapest policy');
    cur = read(r);
    const xs = {};
    for (const kk of keys) xs[kk] = x[kk] * cur.theta;
    const mv = mostViolated(xs, cur.w, p, q, policies);
    if (!(mv.gap > tol)) break;
    cuts.push(mv);
  }
  // fewest credits at that θ (a hair below, so round-off can't make it infeasible); re-separate until clean
  const th = cur.theta * (1 - 1e-12);
  let w = cur.w;
  for (let k = 0; k < maxCuts; k++) {
    const r = solveLP([...policies.map(pl => pl.cost), 0], build(th));
    if (!r.feasible) break;
    const got = read(r);
    const xs = {};
    for (const kk of keys) xs[kk] = x[kk] * th;
    const mv = mostViolated(xs, got.w, p, q, policies);
    if (!(mv.gap > tol)) { w = got.w; break; }
    cuts.push(mv);
  }
  const creditsPerRow = policies.reduce((s, pl) => s + (w[pl.id] || 0) * pl.cost, 0);
  return { theta: cur.theta, creditsPerRow, w, cuts };
}

/**
 * reachable(shares, state) for the plan search: how much of this split the queue can run, and at what reroll cost.
 * shares: { trackId: share of the plan's hours }. state = { tasksPerHour: { trackId: tasks per hour on it full time },
 *   types: { trackId: [typeId] } (the draw types that run as that track), p, q (skillDraw / combatDraw), combat: Set of
 *   combat track ids (they pay no credit), policies? (rowPolicies()), budget? (reroll credits per row; default: what
 *   the plan's own tasks earn per row, i.e. no bank spent) }.
 * Tracks with no tasks (dungeons, the Fortress) take no rows. Merging a track's types into one element is exact (the
 * polytope over merged elements is f on unions). Returns { theta, spill, rowsPerHour, rerollCreditsPerHour,
 * creditsEarnedPerHour, w, unknown }: theta = share of rows the plan's tasks fill (1: the split is reachable as asked),
 * spill = 1 − theta, the rows that must run something else.
 */
export function reachable(shares, state) {
  const { tasksPerHour = {}, types = {}, p = {}, q = {}, combat = new Set() } = state;
  const policies = state.policies || rowPolicies();
  const unknown = [QUEUE_ODDS_NOTE, DRAWS_NOTE, ADAPTIVE_NOTE, FOURTH_NOTE, QUANTITY_NOTE, WALK_NOTE, LUCKY_PICK_NOTE];
  let rows = 0, earned = 0;
  const rTrack = {};
  for (const [t, s] of Object.entries(shares)) {
    const tph = tasksPerHour[t];
    if (!(s > 0) || !(tph > 0)) continue;
    rTrack[t] = s * tph; rows += rTrack[t];
    earned += rTrack[t] * creditPerTask(state, t);
  }
  if (!(rows > 0)) return { theta: 1, spill: 0, rowsPerHour: 0, rerollCreditsPerHour: 0, creditsEarnedPerHour: 0, w: {}, unknown };
  const x = {}, pm = {}, qm = {};
  for (const [t, r] of Object.entries(rTrack)) {
    x[t] = r / rows;
    for (const k of types[t] || []) { if (p[k]) pm[t] = (pm[t] || 0) + p[k]; if (q[k]) qm[t] = (qm[t] || 0) + q[k]; }
  }
  const budget = state.budget !== undefined ? state.budget : earned / rows;
  const mix = bestMix(x, pm, qm, policies, { budget });
  return { theta: mix.theta, spill: 1 - mix.theta, rowsPerHour: rows, rerollCreditsPerHour: mix.creditsPerRow * rows, creditsEarnedPerHour: earned, w: mix.w, unknown, never: mix.never };
}

/**
 * The reroll credits one completed task of track id earns: CREDIT_PER_SKILL_TASK on a skilling track,
 * CREDIT_PER_COMBAT_TASK on a combat one, plus spec.discovery[id] (a Potion of Discovery's +DISCOVERY_TASK_BONUS
 * "reroll credit per task", rules.js; rates.js discoveryTrack; DISCOVERY_SLAY_NOTE for slay tasks).
 */
export function creditPerTask(spec, id) {
  const combat = spec.combat && spec.combat.has(id);
  return (combat ? QUEUE.CREDIT_PER_COMBAT_TASK : QUEUE.CREDIT_PER_SKILL_TASK) + ((spec.discovery && spec.discovery[id]) || 0);
}
// Steven (7 Dec 2026): a slay task spends a Discovery charge (it pays one more slay point), so it earns the +1 too
export const DISCOVERY_SLAY_NOTE = 'unknown: whether a slay task\'s Discovery charge also pays the +1 reroll credit (Steven: it spends a charge and pays +1 slay point; the credit read as yes)';
export const DISCOVERY_CHEST_NOTE = 'unmodelled: a Potion of Discovery\'s +1 skill credit per task is counted in the skill\'s credit pool (simulate credits), spent by the lever plan';
export const CHEST_BONUS_NOTE = 'unknown: a treasure chest opened while a Potion of Discovery is active rolls +1 (T5) / +2 (T8) loot rolls and spends no charge (other players, via Steven; server-side): the sim opens every chest under the best potion held or brewable, at no cost';
// Bloodcoins (the potion's "+1 bloodcoin per task"): items.json value 0, no shop and no collection-log entry; the client
// only stakes them in PvP and clan coffers. They change no finish time, so the sim leaves them out (exactly 0).

// --- The simulator's LP with the queue (allocate.js aux) ---
//
// queueSpec = { typeOf: { trackId: typeId } (the one draw type a track runs; a track not listed takes no rows: dungeons,
//   the Fortress, trips), rowsPerHour: { trackId: tasks completed per hour on it full time }, p, q (the draws),
//   combat: Set of combat track ids, policies, creditStock (reroll credits held), thanksPerHour (credits per hour of
//   play from Thank You claims) }.
// The rows added to allocate's LP (h_i hours on track i, ρ_i its rows per hour, W_π rows played with policy π):
//   rows:     Σ_i ρ_i h_i + spillS + spillC − Σ_π W_π = 0          (every row is played with some policy)
//   credits:  Σ_i (c_i ρ_i + thanks) h_i − Σ_π cost_π W_π ≥ −stock    (c_i = 1 on a skilling track, 0 on combat)
//   cut S:    Σ_π f_π(S) W_π − Σ_{i: type(i) ∈ S} ρ_i h_i − [spill elements in S] ≥ 0
// with two spill elements: rows that end on a skilling (spillS) or combat (spillC) type no track runs, because nothing
// else was offered. They take no hours and earn no credits (SPILL_NOTE), and only the cuts bound them from below.
// The cuts are added by exact separation (mostViolated) until none is violated by more than tol: the LP's split is then
// one the queue can play (for the draw model, with fixed reroll counts per row).
export const SPILL_NOTE = 'unmodelled: rows where the queue offered only tasks no track runs (spill) take no time in the split';
const UNT_S = '~untracked:skill', UNT_C = '~untracked:combat';

/** The draw types the tracks don't run, as two spill elements: { p, q } with their masses added. */
function withSpill(spec) {
  const run = new Set(Object.values(spec.typeOf));
  const p = {}, q = {};
  let uS = spec.deadSkill || 0, uC = 0;
  for (const [k, v] of Object.entries(spec.p)) if (run.has(k)) p[k] = v; else uS += v;
  for (const [k, v] of Object.entries(spec.q)) if (run.has(k)) q[k] = v; else uC += v;
  if (uS > 0) p[UNT_S] = Math.min(1, uS);
  if (uC > 0) q[UNT_C] = Math.min(1, uC);
  return { p, q };
}

/**
 * The aux parts for a set of cuts: { cols, pools, stock, rows } to merge into allocate's aux.
 */
export function queueAux(tracks, spec, cuts) {
  const cols = {}, rows = {}, pools = { 'q:credits': {} };
  const ids = Object.keys(tracks).filter(id => tracks[id] && tracks[id].known);
  const rowT = {};
  for (const id of ids) {
    const rho = spec.typeOf[id] ? spec.rowsPerHour[id] || 0 : 0;
    if (rho > 0) rowT[id] = rho;
    const earn = (rho > 0 ? creditPerTask(spec, id) * rho : 0) + (spec.thanksPerHour || 0);
    if (earn) pools['q:credits'][id] = earn;
  }
  const rowCols = {};
  for (const pl of spec.policies) {
    cols['q:pol:' + pl.id] = pl.cost > 0 ? { uses: { 'q:credits': pl.cost } } : {};
    rowCols['q:pol:' + pl.id] = -1;
  }
  // a spill element only when some draw lands on a type no track runs
  if (spec.untracked && spec.untracked.skill > 0) { cols['q:spillS'] = {}; rowCols['q:spillS'] = 1; }
  if (spec.untracked && spec.untracked.combat > 0) { cols['q:spillC'] = {}; rowCols['q:spillC'] = 1; }
  // the daily tools (dailyCols): their columns' coefficients in n_i, the track's task-equivalents from queue rows
  const daily = dailyCols(rowT, spec, tracks);
  for (const [j, d] of Object.entries(daily.cols)) {
    cols[j] = d.credits > 0 ? { uses: { 'q:credits': d.credits } } : {};
    if (d.n) rowCols[j] = d.n;
  }
  rows['q:rows'] = { tracks: { ...rowT }, cols: rowCols, eq: true };
  cuts.forEach((ct, k) => {
    const set = new Set(ct.S), tr = {}, cc = {};
    for (const [id, rho] of Object.entries(rowT)) if (set.has(spec.typeOf[id])) tr[id] = -rho;
    const fs = coverOf(ct, spec.policies);
    for (let i = 0; i < fs.length; i++) if (fs[i] > 0) cc['q:pol:' + spec.policies[i].id] = fs[i];
    for (const [j, d] of Object.entries(daily.cols)) if (d.n && set.has(spec.typeOf[d.track])) cc[j] = -d.n;
    if (set.has(UNT_S)) cc['q:spillS'] = -1;
    if (set.has(UNT_C)) cc['q:spillC'] = -1;
    // named by its set, so a cut keeps its row from one solve to the next (allocate carries a warm basis over when
    // the columns it shares with the new programme are the same: its 'grown' start)
    rows['q:cut:' + cutKey(ct)] = { tracks: tr, cols: cc };
  });
  // one writ, one seal and one stamp per day of play: Σ u ≤ Σ h / 24 (a stamp track's tasks are the stamps: s = ρ_L h_L)
  const day = 1 / QUEUE.DAILY_TOOL_HOURS;
  for (const [tool, list] of Object.entries(daily.byTool)) {
    if (!list.length) continue;
    const tr = {}, cc = {};
    for (const id of ids) tr[id] = day;
    for (const j of list) cc[j] = -1;
    rows['q:' + tool + 'Cap'] = { tracks: tr, cols: cc };
  }
  const sids = Object.keys(daily.stamps);
  if (sids.length) {
    const tr = {};
    for (const id of ids) tr[id] = day;
    for (const sid of sids) tr[sid] = day - rowT[sid];
    rows['q:stampCap'] = { tracks: tr, cols: {} };
  }
  // a seal and a stamp each take a task the queue offered, not the same one, and a stamp a normal one. With the stamp
  // track L of base track i (its tasks are the stamped ones, s = ρ_L h_L, part of n_i): v_i + s_i ≤ n_i and
  // s_i ≤ (1 − c_i) n_i (rows added lazily by allocateQueued, spec.bound)
  const stampOfBase = {};
  for (const sid of sids) stampOfBase[daily.stamps[sid]] = sid;
  for (const id of spec.bound || []) {
    if (!rowT[id]) continue;
    const cc = {}, cl = {}, c = daily.chance[id] || 0, sid = stampOfBase[id];
    for (const [j, d] of Object.entries(daily.cols)) {
      if (d.track !== id) continue;
      cc[j] = d.n - (d.tool === 'writ' ? 0 : 1);
      cl[j] = (1 - c) * d.n;
    }
    rows['q:n:' + id] = { tracks: { [id]: rowT[id] }, cols: cc };
    if (sid && rowT[sid]) rows['q:nl:' + id] = { tracks: { [id]: (1 - c) * rowT[id], [sid]: -c * rowT[sid] }, cols: cl };
  }
  return { cols, pools, stock: { 'q:credits': Math.max(0, spec.creditStock || 0) }, rows, rowT, daily };
}

// The daily tools' columns (spec.writ: { ratio: { trackId: writ task size ÷ the track's task size } } for the skilling
// tracks a writ can write; spec.seal: true when the Bounty Seal is owned). Per row track i, u_i writs and v_i seals per
// hour; the task-equivalents the queue's own rows must give are n_i = ρ_i h_i − r_i u_i − v_i (a writ row is not a
// queue row: it replaces one before it is rolled again; a seal row is, and gives its pick twice). Credits: a written
// skilling task is one task for r_i task-equivalents, a sealed one is one for two, so they use (r_i − 1) and 1 of the
// credits the pool counts per task-equivalent.
function dailyCols(rowT, spec, tracks = {}) {
  const cols = {}, byTool = { writ: [], seal: [] }, chance = {}, stamps = {};
  const ratio = spec.writ && spec.writ.ratio;
  for (const id of Object.keys(rowT)) {
    // the Lucky Stamp: a stamp track (spec.stampOf[id] = its base track; simulate withStamps, rates.js src.stamp: the
    // base with every task lucky) runs the stamped tasks. c_i, the base's lucky share of its tasks, is luckXp ÷
    // (taskLuckXp × tasks per hour) on every task track (rates.js tierTrack, fightTrackOf). One daily tool per task:
    // no writ or seal on a stamp track's tasks.
    const base = spec.stampOf && spec.stampOf[id];
    if (base) {
      const bt = tracks[base], bs = bt && bt.src;
      if (!bs || !(rowT[base] > 0) || !(bs.taskLuckXp > 0)) continue;
      chance[base] = Math.min(1, Math.max(0, (bt.luckXp || 0) / (bs.taskLuckXp * rowT[base])));
      stamps[id] = base;
      continue;
    }
    const skilling = !spec.combat.has(id), c = skilling ? QUEUE.CREDIT_PER_SKILL_TASK : QUEUE.CREDIT_PER_COMBAT_TASK;
    if (ratio && skilling && ratio[id] > 0) {
      const j = 'q:writ:' + id;
      cols[j] = { track: id, tool: 'writ', n: -ratio[id], credits: Math.max(0, ratio[id] - 1) * c };
      byTool.writ.push(j);
    }
    if (spec.seal) {
      const j = 'q:seal:' + id;
      cols[j] = { track: id, tool: 'seal', n: -1, credits: c };
      byTool.seal.push(j);
    }
  }
  return { cols, byTool, chance, stamps };
}

/** Merge two allocate aux objects (cols, pools, stock, rows). */
export function mergeAux(a, b) {
  if (!a) return b;
  return { ...a, cols: { ...(a.cols || {}), ...(b.cols || {}) }, pools: { ...(a.pools || {}), ...(b.pools || {}) }, stock: { ...(a.stock || {}), ...(b.stock || {}) }, rows: { ...(a.rows || {}), ...(b.rows || {}) } };
}

// A cut's coverage under each policy of a list (coverage(pl, PS, QS)): worked out once per cut and list, kept on the cut.
const coverMemo = new WeakMap();
function coverOf(ct, policies) {
  let e = coverMemo.get(ct);
  if (!e || e.policies !== policies) coverMemo.set(ct, e = { policies, f: Float64Array.from(policies, pl => coverage(pl, ct.PS, ct.QS)) });
  return e.f;
}

/**
 * allocate with the queue: the cutting-plane loop. alloc = allocate (passed in so this file has no LP dependency).
 * Returns allocate's result plus result.taskQueue = { cuts, rowsPerHour, spill: { skill, combat } (rows per hour of
 * the split), rerollCreditsPerHour, w: { policyId: share of rows }, gap, converged, unknown }.
 */
// (worked out once per cut: a cut's set does not change)
const cutKeys = new WeakMap();
const cutKey = ct => { let k = cutKeys.get(ct); if (k === undefined) cutKeys.set(ct, k = ct.S.slice().sort().join(',')); return k; };
const drawSig = (p, q) => JSON.stringify([Object.keys(p).sort().map(k => [k, p[k]]), Object.keys(q).sort().map(k => [k, q[k]])]);
const MAX_POOL = 400;
// allocateQueued's priority chain: the solves before it is added
const SEED_AFTER = 1;
// The cuts kept between solves, by the draws' signature (simulate.js uses it unless ctx.cutPool is given). A cut is a
// set of types with its masses: a valid inequality of the queue with those draws whatever the tracks, rates and
// needs are, so the cuts one programme ended on are valid in the next, and a solve of an account that was solved a
// moment ago (the same state again, the state with one boost more, the next stage of a chain) starts from the cuts
// that were tight there instead of from none. Which cuts a solve starts from changes how many rounds it takes, never
// its split (allocateQueued). The last MAX_SIGS signatures are kept.
// (Measured 8 Dec 2026 on the real account's fourth stage, skills at 40 to 60, four programmes of about 150 rounds
// and 200 tight cuts each: 39 s from no cuts, 2.6 s from the pool, the same finish to the last bit. The other exact
// description of the same region, by priority orders (the polytopes' vertices, added as columns by their reduced
// cost), was tried on one of those programmes and dropped: 25 rounds, 800 columns and 126 s in, its finish was still
// 11% above the optimum the cuts reach in 183 rounds and 9 s.)
export const sharedCutPool = new Map();
const MAX_SIGS = 32;
function poolFor(cutPool, sig) {
  if (!cutPool) return [];
  let pool = cutPool.get(sig);
  if (pool) cutPool.delete(sig); else pool = [];
  cutPool.set(sig, pool); // (the most recently used last)
  if (cutPool.size > MAX_SIGS) cutPool.delete(cutPool.keys().next().value);
  return pool;
}
export function allocateQueued(alloc, tracks, need, warm, logRates, aux, opts, spec, { tol = 1e-9, maxCuts = 400 } = {}) {
  const { p, q } = withSpill(spec);
  spec = { ...spec, untracked: { skill: p[UNT_S] || 0, combat: q[UNT_C] || 0 } };
  // the cuts found by earlier calls with the same draws are valid here too (a cut is a set of types and its masses):
  // start from them (spec.cutPool: a Map the caller keeps; the draws' signature picks the pool)
  const sig = drawSig(p, q);
  const pool = poolFor(spec.cutPool, sig);
  const cuts = pool.slice(), have = new Set(cuts.map(cutKey));
  // what is kept for the next call with these draws: the cuts tight at this call's split (keep), written when it
  // converges, ahead of the ones the pool already held (tight at the splits of other programmes with these draws:
  // a run's other plans, the last solve of this account), the oldest falling out past MAX_POOL. A cut with slack
  // here that the pool did not hold is left out: if a later split breaks it the separation finds it again (it is
  // exact over every set), so which cuts a solve starts from changes how many solves it takes, never its split (the
  // converged split is the canonical optimum of the queue's whole region: it is in the region, the region's optimal
  // face is inside the relaxation's, and allocate's canonical point of the larger face lies in the smaller).
  const keep = (xs, w) => {
    if (!spec.cutPool) return;
    const F = ct => { const fs = coverOf(ct, spec.policies); let v = 0; for (let i = 0; i < fs.length; i++) { const wi = w[spec.policies[i].id]; if (wi) v += wi * fs[i]; } return v; };
    const tight = cuts.filter(ct => { let xS = 0; for (const t of ct.S) xS += xs[t] || 0; return xS - F(ct) >= -1e-7; });
    const keys = new Set(tight.map(cutKey)), older = pool.filter(ct => !keys.has(cutKey(ct)));
    pool.length = 0;
    for (const ct of [...tight, ...older].slice(0, MAX_POOL)) pool.push(ct);
  };
  spec.bound = new Set();
  const dropped = new Set();
  let res = null, info = null;
  for (let k = 0; k <= maxCuts; k++) {
    const qa = queueAux(tracks, spec, cuts);
    // warm: the caller's basis for the first solve, then each solve's own (allocate reuses a basis only when the
    // programme is the one it was built from, and otherwise starts from its optimum's columns as a hint: exact either way)
    res = alloc(tracks, need, res && res.basis ? res.basis : warm, logRates, mergeAux(aux, qa), opts);
    if (!res || res.error || res.infeasible || !(res.finish > 0)) return res;
    const prod = res.production || {};
    let rows = 0;
    const x = {}, nOf = {}, sealOf = {}, stampOf = {}, writ = {}, seal = {}, stamp = {};
    let dailyCredits = 0;
    for (const [id, rho] of Object.entries(qa.rowT)) { const s = res.shares[id] || 0; if (s > 0) nOf[id] = s * rho; }
    for (const [j, d] of Object.entries(qa.daily.cols)) {
      const v = prod[j] || 0;
      if (!(v > 0)) continue;
      nOf[d.track] = (nOf[d.track] || 0) + d.n * v;
      dailyCredits += d.credits * v;
      if (d.tool === 'seal') { sealOf[d.track] = v; seal[d.track] = v; } else writ[d.track] = v;
    }
    for (const [sid, base] of Object.entries(qa.daily.stamps)) if (nOf[sid] > 0) { stampOf[base] = nOf[sid]; stamp[base] = nOf[sid]; }
    // a seal needs a queue row of its track to double (v_i ≤ n_i): add the bound where the split breaks it
    let bounded = false;
    for (const id of new Set([...Object.keys(sealOf), ...Object.keys(stampOf)])) {
      const sid = Object.keys(qa.daily.stamps).find(k => qa.daily.stamps[k] === id);
      const n = (nOf[id] || 0) + (sid ? nOf[sid] || 0 : 0), c = qa.daily.chance[id] || 0;
      if (!spec.bound.has(id) && (n - (sealOf[id] || 0) - (stampOf[id] || 0) < -tol || (1 - c) * n - (stampOf[id] || 0) < -tol)) { spec.bound.add(id); bounded = true; }
    }
    for (const id in nOf) if (!spec.bound.has(id) && nOf[id] < -tol) { spec.bound.add(id); bounded = true; }
    if (bounded) continue;
    for (const id in nOf) {
      const n = Math.max(0, nOf[id]);
      if (!(n > 0)) continue;
      const t = spec.typeOf[id];
      x[t] = (x[t] || 0) + n; rows += n;
    }
    const sS = prod['q:spillS'] || 0, sC = prod['q:spillC'] || 0;
    if (sS > 0) x[UNT_S] = sS;
    if (sC > 0) x[UNT_C] = sC;
    rows += sS + sC;
    let wsum = 0;
    const w = {};
    for (const pl of spec.policies) { const v = prod['q:pol:' + pl.id] || 0; if (v > 0) { w[pl.id] = v; wsum += v; } }
    info = { cuts: cuts.length, rowsPerHour: rows, spill: { skill: sS, combat: sC }, rerollCreditsPerHour: spec.policies.reduce((s, pl) => s + (w[pl.id] || 0) * pl.cost, 0), w: {}, gap: 0, converged: false, writ, seal, stamp, dailyCredits, unknown: [QUEUE_ODDS_NOTE, DRAWS_NOTE, ADAPTIVE_NOTE, FOURTH_NOTE, QUANTITY_NOTE, WALK_NOTE, LUCKY_PICK_NOTE, SPILL_NOTE, ...(qa.daily.byTool.writ.length ? [WRIT_NOTE] : []), ...(Object.keys(qa.daily.cols).length ? [DAILY_TASK_NOTE] : []), ...(Object.keys(qa.daily.stamps).length ? [STAMP_NOTE] : [])] };
    if (!(rows > 0)) { info.converged = true; break; }
    for (const id in w) info.w[id] = w[id] / wsum;
    const xs = {};
    for (const t in x) xs[t] = x[t] / rows;
    const mv = mostViolated(xs, info.w, p, q, spec.policies);
    info.gap = mv.gap;
    if (!(mv.gap > tol)) { info.converged = true; keep(xs, info.w); break; }
    if (mv.gap === Infinity) throw new Error('allocateQueued: a track runs a type the queue never offers: ' + mv.S.join(', '));
    // a set already cut and still violated is the LP's own round-off (allocate solves to its scaled tolerance): stop
    const key = cutKey(mv);
    if (have.has(key)) { info.converged = true; info.roundOff = mv.gap; keep(xs, info.w); break; }
    // the most violated set and the other violated sets the separation passed over (violatedSets): all valid, fewer solves
    // A cut with slack at this split is taken out, once: if a later split of this call breaks it, it comes back and
    // stays (dropped), so the loop still ends (each set leaves at most once) and the programme stays near the size of
    // the tight cuts. Taking out a cut with slack leaves this split optimal for the smaller programme too.
    const basicKeys = res.basis && res.basis.hint;
    const Fw = ct => { const fs = coverOf(ct, spec.policies); let v = 0; for (let i = 0; i < fs.length; i++) { const wi = info.w[spec.policies[i].id]; if (wi) v += wi * fs[i]; } return v; };
    for (let c = cuts.length - 1; c >= 0; c--) {
      const ct = cuts[c], k2 = cutKey(ct);
      if (dropped.has(k2)) continue;
      let xS = 0;
      for (const t of ct.S) xS += xs[t] || 0;
      // (and not while its dual column is basic in the solve's final basis, at 0: allocate could not carry that
      // basis over to the next solve)
      if (xS - Fw(ct) < -1e-7 && !(basicKeys && basicKeys.has('r:q:cut:' + k2))) { dropped.add(k2); have.delete(k2); cuts.splice(c, 1); }
    }
    for (const ct of [mv, ...violatedSets(xs, info.w, p, q, spec.policies, tol)]) {
      const k2 = cutKey(ct);
      if (have.has(k2)) continue;
      have.add(k2);
      cuts.push(ct);
    }
    // The priority chain. A split that is choosy about its tasks ends its other rows on the least bad type seen, so it
    // uses a little of every type: a priority order over all of them, whose tight sets are the order's prefixes. The
    // separation above finds that order one type a solve (a cut on the types in use sends a little to the next type
    // outside it). From SEED_AFTER solves on, each solve also adds the prefixes of all the types ordered by the hours a
    // row of each loses at this solve's prices (chainSets; an untracked row loses none). Every set is a valid cut, so
    // the split the loop converges to is the same one (the canonical optimum of the queue's whole region).
    if (k >= SEED_AFTER && res.prices) {
      const A = mergeAux(aux, qa), y = res.prices, lossOf = {};
      for (const id in qa.rowT) {
        const t = spec.typeOf[id], tr = tracks[id];
        if (!t || !tr || !tr.known) continue;
        let v = (tr.luckXp || 0) * (y.luck || 0) + (tr.gold || 0) * (y.gold || 0);
        for (const sk in tr.xp) v += tr.xp[sk] * ((y.xp && y.xp[sk]) || 0);
        const lr = logRates && logRates[id];
        if (lr && y.log) for (const e in lr) v += lr[e] * (y.log[e] || 0);
        for (const pl in y.pool || {}) { const c = A.pools && A.pools[pl] && A.pools[pl][id]; if (c) v += c * y.pool[pl]; }
        for (const r in y.row || {}) { if (r.startsWith('q:')) continue; const c = A.rows && A.rows[r] && A.rows[r].tracks && A.rows[r].tracks[id]; if (c) v += c * y.row[r]; }
        const loss = (1 - v) / qa.rowT[id];
        if (!(lossOf[t] <= loss)) lossOf[t] = loss;
      }
      if (p[UNT_S] > 0) lossOf[UNT_S] = 0;
      if (q[UNT_C] > 0) lossOf[UNT_C] = 0;
      for (const ct of chainSets(lossOf, p, q)) {
        const k2 = cutKey(ct);
        if (have.has(k2)) continue;
        have.add(k2);
        cuts.push(ct);
      }
    }
  }
  res.taskQueue = info;
  return res;
}

// --- Lever planning: the queue under a mix of lever settings (levers.js) ---
//
// spec.levers = { ctx (levers.js drawsFor's ctx), budget ({ total, individual }), settings: [setting] (the starting
// columns; the first is played when nothing else helps), maxSettings?, search? (levers.searchSetting options) }.
// Each setting k rolls its own rows (W_kπ rows per hour with policy π) under its own draws (p_k, q_k), and x_kt of
// them end on type t. The rows added to allocate's LP:
//   type t:    Σ_{i: type(i) = t} (ρ_i h_i + daily n-coefficients) − Σ_k x_kt = 0
//   rows k:    Σ_t x_kt + spill_k − Σ_π W_kπ = 0
//   cut (k,S): Σ_π f_kπ(S) W_kπ − Σ_{t ∈ S} x_kt − [spill_k elements in S] ≥ 0
//   credits:   as queueAux (every setting's rerolls draw on the one reroll pool).
// With one setting this is the same programme as allocateQueued (x_kt = the type's rows). The cuts of each setting
// are separated exactly on its own draws (mostViolated): the Minkowski sum of the settings' polytopes is reached iff
// each part is in its own. New settings come from levers.searchSetting at the type rows' prices (column generation):
// one is added when its rows' value at those prices is positive, i.e. its block's reduced cost is negative.
import { drawsFor, searchSetting, settingKey, NOTES as LEVER_NOTES } from './levers.js';

function queueAuxLevers(tracks, spec, sets) {
  const cols = {}, rows = {}, pools = { 'q:credits': {} };
  const ids = Object.keys(tracks).filter(id => tracks[id] && tracks[id].known);
  const rowT = {}, typeRows = {};
  for (const id of ids) {
    const rho = spec.typeOf[id] ? spec.rowsPerHour[id] || 0 : 0;
    if (rho > 0) { rowT[id] = rho; const t = spec.typeOf[id]; (typeRows[t] = typeRows[t] || { tracks: {}, cols: {}, eq: true }).tracks[id] = rho; }
    const earn = (rho > 0 ? creditPerTask(spec, id) * rho : 0) + (spec.thanksPerHour || 0);
    if (earn) pools['q:credits'][id] = earn;
  }
  const daily = dailyCols(rowT, spec, tracks);
  for (const [j, d] of Object.entries(daily.cols)) {
    cols[j] = d.credits > 0 ? { uses: { 'q:credits': d.credits } } : {};
    if (d.n) typeRows[spec.typeOf[d.track]].cols[j] = d.n;
  }
  sets.forEach((S, k) => {
    const rc = {};
    for (const pl of spec.policies) { const j = 'q:k' + k + ':pol:' + pl.id; cols[j] = pl.cost > 0 ? { uses: { 'q:credits': pl.cost } } : {}; rc[j] = -1; }
    for (const t of Object.keys(typeRows)) {
      if (!(S.p[t] > 0) && !(S.q[t] > 0)) continue; // never offered under this setting
      const j = 'q:k' + k + ':x:' + t; cols[j] = {}; rc[j] = 1; typeRows[t].cols[j] = -1;
    }
    if (S.p[UNT_S] > 0) { cols['q:k' + k + ':spillS'] = {}; rc['q:k' + k + ':spillS'] = 1; }
    if (S.q[UNT_C] > 0) { cols['q:k' + k + ':spillC'] = {}; rc['q:k' + k + ':spillC'] = 1; }
    rows['q:k' + k + ':rows'] = { tracks: {}, cols: rc, eq: true };
    S.cuts.forEach((ct, c) => {
      const set = new Set(ct.S), cc = {};
      for (const pl of spec.policies) { const f = coverage(pl, ct.PS, ct.QS); if (f > 0) cc['q:k' + k + ':pol:' + pl.id] = f; }
      for (const t of ct.S) if (rc['q:k' + k + ':x:' + t]) cc['q:k' + k + ':x:' + t] = -1;
      if (set.has(UNT_S) && rc['q:k' + k + ':spillS']) cc['q:k' + k + ':spillS'] = -1;
      if (set.has(UNT_C) && rc['q:k' + k + ':spillC']) cc['q:k' + k + ':spillC'] = -1;
      rows['q:k' + k + ':cut' + c] = { tracks: {}, cols: cc };
    });
  });
  for (const [t, r] of Object.entries(typeRows)) rows['q:t:' + t] = r;
  // the daily tools' caps and bounds, as queueAux
  const base = queueAux(tracks, { ...spec, p: {}, q: {} }, []);
  for (const [rid, r] of Object.entries(base.rows)) if (rid !== 'q:rows') rows[rid] = r;
  return { cols, pools, stock: { 'q:credits': Math.max(0, spec.creditStock || 0) }, rows, rowT, daily, typeRows };
}

const CUTS_PER_ROUND = 8; // cuts added per setting per LP solve (each is valid; more per solve, fewer solves)
export const LEVER_SPILL_NOTE = 'unmodelled: when the lever search values a row ending on a draw no track runs (spill: Quests draws, a skill with nothing open), it counts it as worth no more than the worst task the plan runs, so it never buys spill (the split itself still runs spill rows in no time: SPILL_NOTE)';

/**
 * allocateQueued with lever planning (spec.levers): the cutting planes of each setting and the column generation of
 * settings. Returns allocate's result plus result.taskQueue (as allocateQueued) with .levers = { settings: [{ setting,
 * share (of the queue's rows), rowsPerHour }], rounds, evals, unknown }.
 */
export function allocateLevered(alloc, tracks, need, warm, logRates, aux, opts, spec, { tol = 1e-9, maxCuts = 400 } = {}) {
  const L = spec.levers;
  const maxSettings = L.maxSettings || 8, T0 = performance.now();
  spec = { ...spec };
  const run = new Set(Object.values(spec.typeOf));
  const mk = setting => {
    const d = drawsFor(L.ctx, setting);
    const w = withSpill({ typeOf: spec.typeOf, p: d.p, q: d.q, deadSkill: d.dead });
    const sig = drawSig(w.p, w.q);
    const pool = poolFor(spec.cutPool, sig);
    return { setting, key: settingKey(setting), p: w.p, q: w.q, cuts: pool.slice(), have: new Set(pool.map(cutKey)), pool };
  };
  const sets = [];
  for (const s of L.settings) { const S = mk(s); if (!sets.some(o => o.key === S.key)) sets.push(S); }
  spec.untracked = { skill: Math.max(...sets.map(S => S.p[UNT_S] || 0)), combat: Math.max(...sets.map(S => S.q[UNT_C] || 0)) };
  spec.bound = new Set();
  let res = null, info = null, rounds = 0, evals = 0, cutsAdded = 0, lpMs = 0, lps = 0, searchMs = 0, baseFinish = null;
  for (let iter = 0; iter < maxCuts * (1 + maxSettings); iter++) {
    const qa = queueAuxLevers(tracks, spec, sets);
    const tl = performance.now();
    res = alloc(tracks, need, res && res.basis ? res.basis : warm, logRates, mergeAux(aux, qa), opts);
    lpMs += performance.now() - tl; lps++;
    if (!res || res.error || res.infeasible || !(res.finish > 0)) return res;
    const prod = res.production || {};
    // the daily tools' bounds (as allocateQueued)
    const nOf = {}, sealOf = {}, stampOf = {}, writ = {}, seal = {}, stamp = {};
    let dailyCredits = 0;
    for (const [id, rho] of Object.entries(qa.rowT)) { const s = res.shares[id] || 0; if (s > 0) nOf[id] = s * rho; }
    for (const [j, d] of Object.entries(qa.daily.cols)) {
      const v = prod[j] || 0;
      if (!(v > 0)) continue;
      nOf[d.track] = (nOf[d.track] || 0) + d.n * v;
      dailyCredits += d.credits * v;
      if (d.tool === 'seal') { sealOf[d.track] = v; seal[d.track] = v; } else writ[d.track] = v;
    }
    for (const [sid, base] of Object.entries(qa.daily.stamps)) if (nOf[sid] > 0) { stampOf[base] = nOf[sid]; stamp[base] = nOf[sid]; }
    let bounded = false;
    for (const id of new Set([...Object.keys(sealOf), ...Object.keys(stampOf)])) {
      const sid = Object.keys(qa.daily.stamps).find(k => qa.daily.stamps[k] === id);
      const n = (nOf[id] || 0) + (sid ? nOf[sid] || 0 : 0), c = qa.daily.chance[id] || 0;
      if (!spec.bound.has(id) && (n - (sealOf[id] || 0) - (stampOf[id] || 0) < -tol || (1 - c) * n - (stampOf[id] || 0) < -tol)) { spec.bound.add(id); bounded = true; }
    }
    for (const id in nOf) if (!spec.bound.has(id) && nOf[id] < -tol) { spec.bound.add(id); bounded = true; }
    if (bounded) continue;
    // each setting's part: separate its cuts on its own draws
    let rowsAll = 0, sS = 0, sC = 0, rerolls = 0, gap = 0, cut = false, roundOff = 0;
    const per = [];
    sets.forEach((S, k) => {
      const x = {}, w = {};
      let rows = 0, wsum = 0;
      for (const t of Object.keys(qa.typeRows)) { const v = prod['q:k' + k + ':x:' + t] || 0; if (v > 0) { x[t] = v; rows += v; } }
      const a = prod['q:k' + k + ':spillS'] || 0, b = prod['q:k' + k + ':spillC'] || 0;
      if (a > 0) { x[UNT_S] = a; rows += a; sS += a; }
      if (b > 0) { x[UNT_C] = b; rows += b; sC += b; }
      for (const pl of spec.policies) { const v = prod['q:k' + k + ':pol:' + pl.id] || 0; if (v > 0) { w[pl.id] = v; wsum += v; rerolls += v * pl.cost; } }
      rowsAll += rows;
      per.push({ rows, w });
      if (!(rows > 0)) return;
      const wn = {}, xs = {};
      for (const id in w) wn[id] = w[id] / wsum;
      for (const t in x) xs[t] = x[t] / rows;
      const list = topViolated(xs, wn, S.p, S.q, spec.policies, CUTS_PER_ROUND, tol);
      if (list.length && list[0].gap === Infinity) throw new Error('allocateLevered: a setting runs a type it never offers: ' + list[0].S.join(', '));
      for (const mv of list) {
        const key = cutKey(mv);
        if (S.have.has(key)) { roundOff = Math.max(roundOff, mv.gap); continue; }
        gap = Math.max(gap, mv.gap);
        S.have.add(key); S.cuts.push(mv); cut = true; cutsAdded++;
        if (spec.cutPool && S.pool.length < MAX_POOL) S.pool.push(mv);
      }
    });
    info = {
      cuts: sets.reduce((s, S) => s + S.cuts.length, 0), rowsPerHour: rowsAll, spill: { skill: sS, combat: sC }, rerollCreditsPerHour: rerolls, w: {}, gap, converged: false, writ, seal, stamp, dailyCredits,
      ...(roundOff ? { roundOff } : {}),
      unknown: [QUEUE_ODDS_NOTE, DRAWS_NOTE, ADAPTIVE_NOTE, FOURTH_NOTE, QUANTITY_NOTE, WALK_NOTE, LUCKY_PICK_NOTE, SPILL_NOTE, LEVER_SPILL_NOTE, ...LEVER_NOTES, ...(qa.daily.byTool.writ.length ? [WRIT_NOTE] : []), ...(Object.keys(qa.daily.cols).length ? [DAILY_TASK_NOTE] : []), ...(Object.keys(qa.daily.stamps).length ? [STAMP_NOTE] : [])],
      levers: { settings: sets.map((S, k) => ({ setting: S.setting, share: rowsAll > 0 ? per[k].rows / rowsAll : 0, rowsPerHour: per[k].rows })), rounds, evals },
    };
    // policy shares over all rows (for the caller's reports)
    for (const pk of per) for (const id in pk.w) info.w[id] = (info.w[id] || 0) + pk.w[id] / Math.max(1e-300, rowsAll);
    if (cut) continue;
    info.converged = true;
    // the finish with the first setting alone (the account's own points when the caller starts from them): the same LP
    // before any other setting is in it
    if (baseFinish == null && sets.length === 1) baseFinish = res.finish;
    if (!(rowsAll > 0) || sets.length >= maxSettings) break;
    // price a new setting at the type rows' prices: v_t = −price (hours saved per row ending on t), λ = credits' price
    const pr = (res.prices && res.prices.row) || {};
    const v = {};
    for (const t of Object.keys(qa.typeRows)) v[t] = -(pr['q:t:' + t] || 0);
    const lambda = (res.prices && res.prices.pool && res.prices.pool['q:credits']) || 0;
    const worst = Math.min(0, ...Object.values(v));
    const val = d => {
      const w = withSpill({ typeOf: spec.typeOf, p: d.p, q: d.q, deadSkill: d.dead });
      return rowValueOf(w.p, w.q, v, lambda, spec.policies, worst);
    };
    // the value scale: the best existing setting's (0 at the optimum, by complementary slackness, up to round-off)
    const starts = [...sets.map(S => S.setting)];
    const ts = performance.now();
    const found = searchSetting(L.ctx, L.budget, starts, val, L.search || {});
    searchMs += performance.now() - ts;
    evals += found.evals; rounds++;
    info.levers.rounds = rounds; info.levers.evals = evals;
    const scale = Math.max(1e-9, ...Object.values(v).map(Math.abs)) * 1e-7;
    if (!found.setting || !(found.value > scale)) break;
    const S = mk(found.setting);
    if (sets.some(o => o.key === S.key)) break;
    sets.push(S);
  }
  if (info && info.levers) { info.levers.finish = res.finish; info.levers.baseFinish = baseFinish; }
  res.taskQueue = info;
  if (typeof process !== 'undefined' && process.env && process.env.SW_LEVER_DEBUG) console.error("[levers]", JSON.stringify({ max: maxSettings, stock: spec.creditStock, sets: sets.length, rounds, evals, cutsAdded, lps, lpMs: Math.round(lpMs), searchMs: Math.round(searchMs), converged: info && info.converged, finish: res.finish, ms: Math.round(performance.now() - T0) }));
  return res;
}
import { rowValue } from './levers.js';
const rowValueOf = (p, q, v, lambda, policies, spillValue) => rowValue(p, q, v, lambda, policies, coverage, spillValue);
