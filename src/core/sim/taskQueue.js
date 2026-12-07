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
//  Nodes (∝ 1.25^node lever) don't change a task's rates here: walking is not in the simulator's rates (WALK_NOTE).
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
  QUESTING_SEXTANT_BONUS_PER: 0.025,
  TELESCOPE_QUEST_BONUS_PER: 0.01,
  LANES: { skills: { skill: 2, combat: 1 }, slay: { skill: 1, combat: 2 } },
};

export const QUEUE_ODDS_NOTE = 'unmodelled: task queue odds are the client display formula (Task Weights screen), unproven on the server; measure from recorded rows';
export const QUEST_BONUS_NOTE = 'unmodelled: Questing Sextant / telescope Quest bonus added to the Quests share as the client shows it (server rule unknown)';
export const DRAWS_NOTE = 'unmodelled: the draws in a row are taken as independent (the server may re-roll duplicates: QUEUE_ROLL_MAX_RETRIES 20)';
export const ADAPTIVE_NOTE = 'unmodelled: rerolls are a fixed count per row (adaptive rerolling would use fewer credits)';
export const FOURTH_NOTE = 'unmodelled: the Fourth Option row is ignored (which kind of task the fourth one is is not in the client)';
export const QUANTITY_NOTE = 'unmodelled: task size uniform over its range (mean = adjusted base), server roll unknown';
export const WALK_NOTE = 'unmodelled: walking between task nodes is not in the rates, so task order and node odds change nothing';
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
export function rowPolicies({ maxS = 12, maxC = 6, slayLane = true } = {}) {
  const out = [], seen = new Map();
  for (const lane of slayLane ? ['skills', 'slay'] : ['skills']) {
    const L = QUEUE.LANES[lane];
    for (let rS = 0; rS <= maxS; rS++) for (let rC = 0; rC <= maxC; rC++) {
      const A = L.skill + 2 * rS, B = L.combat + 2 * rC, cost = QUEUE.REROLL_COST * rS + QUEUE.SLAY_REROLL_COST * rC;
      const k = A + ',' + B, prev = seen.get(k);
      if (prev && prev.cost <= cost) continue;
      const pol = { id: lane + ':s' + rS + ':c' + rC, lane, rS, rC, A, B, cost };
      if (prev) out.splice(out.indexOf(prev), 1, pol); else out.push(pol);
      seen.set(k, pol);
    }
  }
  return out;
}

/** f_π(S) from S's skilling and combat mass. */
export const coverage = (pol, PS, QS) => 1 - Math.pow(1 - PS, pol.A) * Math.pow(1 - QS, pol.B);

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
    if (!combat.has(t)) earned += rTrack[t] * QUEUE.CREDIT_PER_SKILL_TASK;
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
