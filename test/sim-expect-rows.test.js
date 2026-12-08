// Task AR (Ruling AR): simulate prices chance log entries by expectation. The families of drops.js are the entries
// dropRates rolls in one fixed proportion; a family's ownership events are its expected order statistics in exposure,
// its requirement one row of the split (the last arrival), and an XP family's row folds into its skill's XP goal.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState } from '../src/core/sim/state.js';
import { trackRates, fightTrack } from '../src/core/sim/rates.js';
import { dropRates, parallelFamilies, pricedLogKeys } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';
import { allocate } from '../src/core/sim/allocate.js';
import { expectedOrderStats, arrivalIntegrals } from '../src/core/sim/expect.js';
import { RELIC_KINDS, RELIC_VARIANTS, TELESCOPE_TIERS } from '../src/core/sim/taskDrops.js';
import { TIERS } from '../src/core/sim/scrolls.js';
import { standInAccount } from './standin-account.js';

const cfx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);
const empty = { detours: [], levers: [] };
const A = 'feeble_acid_slime';

test('parallelFamilies: every family is rolled by dropRates in the fixed proportion of its chances, on every track and chest tier', () => {
  const S = standInAccount({ monsters: 8, slay: 120 });
  const items = { ...S.m.items };
  for (const k of Object.keys(RELIC_KINDS)) for (const v of RELIC_VARIANTS) items[v.id + '_' + k] = { unlockType: 'relic', relicKind: k };
  for (let t = 0; t < TELESCOPE_TIERS; t++) { items['telescope_t' + t] = { unlockType: 'relic' }; items['shiny_telescope_t' + t] = { unlockType: 'relic' }; }
  items.fish_lucky = { unlockType: 'tool', unlockSkill: 'fish', lucky: true };
  items.fish_shiny_lucky = { unlockType: 'tool', unlockSkill: 'fish', lucky: true, shiny: true };
  items.lantern_lucky = { unlockType: 'tool', unlockSkill: 'all_skills', lucky: true };
  const m = { ...S.m, items };
  const p = S.p, st = initState(p, m);
  const fams = parallelFamilies(m, Object.keys(st.skills));
  const famOf = new Map();
  for (const f of fams) for (const e of f.members) { assert.ok(!famOf.has(e.key), e.key + ' in two families'); famOf.set(e.key, { f, p: e.p }); }
  for (const id of ['xp:fish', 'xp:any', 'scope:t0', 'chest:t0', 'kill:' + S.encounters[0].taskId, 'raid:feeble']) assert.ok(fams.some(f => f.id === id), id);
  assert.equal(fams.find(f => f.id === 'xp:fish').members.length, 4);
  // every family member is a priced log entry
  const priced = new Set(pricedLogKeys(m, st));
  for (const k of famOf.keys()) assert.ok(priced.has(k), k + ' is priced');
  // the sources: each known track alone, and one chest of each tier
  const tr = { ...trackRates(st, p, m, S.ctx) };
  for (const e of S.encounters) tr['fight:' + e.taskId] = fightTrack(st, p, m, S.ctx, e.taskId);
  const sources = [];
  for (const id of Object.keys(tr)) if (tr[id].known) sources.push([id, dropRates(st, p, m, { [id]: 1 }, tr)]);
  for (const t of TIERS) sources.push(['chest t' + t, dropRates(st, p, m, {}, tr, { chests: { [t]: 1 } })]);
  const rolled = new Set();
  let checked = 0;
  for (const [src, drops] of sources) {
    const by = new Map(drops.filter(d => !d.group && !d.instant).map(d => [d.key, d.perHour]));
    for (const f of fams) {
      const have = f.members.filter(e => by.get(e.key) > 0);
      if (!have.length) continue;
      // all of the family or none of it, each at p × the same exposure per hour
      assert.equal(have.length, f.members.length, src + ': all of ' + f.id);
      const x = by.get(f.members[0].key) / f.members[0].p;
      for (const e of f.members) { assert.ok(rel(by.get(e.key) / e.p, x) < 1e-12, src + ' ' + e.key); rolled.add(e.key); checked++; }
    }
  }
  assert.ok(checked > 200, checked + ' rates checked');
  // every family of this account is rolled by some source (so the check above saw it)
  // (but the telescopes of tiers the level-10 skills can't do yet, and the XP of skills nothing here trains)
  const seen = fams.filter(f => f.members.every(e => rolled.has(e.key))).map(f => f.id);
  for (const id of ['xp:fish', 'xp:bard', 'xp:any', 'scope:t0', 'scope:t1', 'raid:feeble', ...TIERS.map(t => 'chest:t' + t), ...S.encounters.map(e => 'kill:' + e.taskId)]) assert.ok(seen.includes(id), id + ' was rolled');
});

// A slime with three rares (1/100, 1/100, 1/400), fought on its own fight track; a bigger slime is the best XP fight.
// The bank holds no missiles: these tests are about the expected finish, and a held stack that runs out part way
// makes the plan's fights faster than the farm's (a farm fires no ammunition: rates.js AMMO_FARM_NOTE).
function threeRares() {
  const slime = cfx.mobTypes[A];
  const mobTypes = { ...cfx.mobTypes, big_slime: { ...slime, life: slime.life * 2 } };
  const rareDrops = [{ itemId: 'ra', oneInChance: 100 }, { itemId: 'rb', oneInChance: 100 }, { itemId: 'rc', oneInChance: 400 }];
  const encounters = [{ ...cfx.encounters.find(e => e.taskId === A), rareDrops }, { ...cfx.encounters[0], taskId: 'big_slime', name: 'Big slime', mobs: [{ mobType: 'big_slime' }], rareDrops: [] }];
  const m = createModel({ nodes: [], paths: [], encounters, mobTypes, items: cfx.items, xpTable });
  const skills = Object.fromEntries(Object.entries({ ...cfx.player.skills, slay: { level: 10 } }).map(([s, v]) => [s, { level: v.level, xp: X(v.level) || 0 }]));
  const pets = Object.fromEntries([...Object.keys(skills), 'allSkills'].map(s => [s, { normal: 1, shiny: 1 }]));
  return { m, p: { ...cfx.player, bank: cfx.player.bank.filter(b => b.itemId !== 'dim_missile'), skills, pets }, ctx: { ad: {}, levers: {}, measured: {} } };
}
const K = id => 'log:' + A + ':' + id;
// hand-computed: E[T_(1)] = 1/(1/100 + 1/100 + 1/400) = 400/9; E[T_(3)] = 100 + 100 + 400 − 50 − 80 − 80 + 400/9;
// E[T_(2)] = (100 + 100 + 400) − E[T_(1)] − E[T_(3)]
const E1 = 400 / 9, E3 = 390 + 400 / 9, E2 = 600 - E1 - E3;

// the loot rolls on the slime's fight track up to each time in `at`, replayed from the run's splits, level events and
// log entries (one more entry moves the collector share)
// a split's other tracks on the slime (a family's best fight once Spirit drains, max Spirit = the Spirit level): their
// loot rolls per hour, from their own tracks
const pushSplit = arr => (t, sh, pr, inf) => {
  let o = 0;
  for (const k in sh) { const s = inf.tracks[k] && inf.tracks[k].src; if (k !== 'fight:' + A && sh[k] > 0 && s && s.taskId === A) o += sh[k] * s.killsPerHour * s.rollsPerKill; }
  arr.push([t, sh, o]);
};
function rollsAt(m, p, ctx, r, splits, at) {
  const lv = Object.fromEntries(Object.entries(p.skills).map(([s, v]) => [s, v.level]));
  const levels = r.timeline.filter(e => e.kind === 'level' || e.kind === 'own');
  let log = p.collectionsCount || 0;
  const rate = () => {
    const q = { ...p, collectionsCount: log, skills: Object.fromEntries(Object.entries(lv).map(([s, l]) => [s, { level: l, xp: X(l) || 0 }])) };
    const tr = fightTrack(initState(q, m), q, m, ctx, A, { nocache: true });
    return tr.src.killsPerHour * tr.src.rollsPerKill;
  };
  return at.map(T => {
    for (const s in lv) lv[s] = p.skills[s].level;
    log = p.collectionsCount || 0;
    let rolls = 0, li = 0;
    splits.forEach(([t, sh], i) => {
      if (t >= T) return;
      while (li < levels.length && levels[li].t <= t) { const e = levels[li++]; if (e.kind === 'own') log = e.detail.logCount; else lv[e.detail.skill] = e.detail.level; }
      const t1 = Math.min(i + 1 < splits.length ? splits[i + 1][0] : Infinity, T);
      rolls += ((sh['fight:' + A] || 0) * rate() + (splits[i][2] || 0)) * (t1 - t);
    });
    return rolls;
  });
}

test('a monster with three rares: one row, the events at the expected order statistics, the finish at E[max] rolls (hand value)', () => {
  const { m, p, ctx } = threeRares();
  assert.deepEqual(pricedLogKeys(m, initState(p, m)), [K('ra'), K('rb'), K('rc')]);
  const os = expectedOrderStats([1 / 100, 1 / 100, 1 / 400]).e;
  for (const [got, want] of [[os[0], E1], [os[1], E2], [os[2], E3]]) assert.ok(rel(got, want) < 1e-12, got + ' vs ' + want);
  const splits = [], rows = [];
  const spy = (cand, need, basis, rates, aux) => { rows.push(Object.keys(need.log || {})); return allocate(cand, need, basis, rates, aux); };
  const r = simulate(m, p, empty, { ...ctx, goals: { surge: X(12) }, log: true }, { onSplit: pushSplit(splits), replanAlways: true, allocate: spy });
  assert.ok(!r.blocking.some(b => b.startsWith('log ')), JSON.stringify(r.blocking));
  const own = k => r.timeline.find(e => e.kind === 'own' && e.detail.key === k).t;
  // the likeliest first (ties by key): ra, rb, rc, at E[T_(1)], E[T_(2)], E[T_(3)] loot rolls of the slime
  const times = [own(K('ra')), own(K('rb')), own(K('rc'))];
  assert.ok(times[0] < times[1] && times[1] < times[2]);
  const rolls = rollsAt(m, p, ctx, r, splits, times);
  assert.ok(rel(rolls[0], E1) < 1e-9, rolls[0] + ' vs ' + E1);
  assert.ok(rel(rolls[1], E2) < 1e-9, rolls[1] + ' vs ' + E2);
  assert.ok(rel(rolls[2], E3) < 1e-9, rolls[2] + ' vs ' + E3);
  // the expected-time row binds: the run ends with the last rare, no earlier than the Surge goal
  assert.equal(r.partialFinishHours, times[2]);
  assert.ok(r.timeline.find(e => e.kind === "goal" && e.detail.skill === "surge").t <= times[2]); // the same time once the slime is the family's best fight (Spirit drains)
  // one requirement row for the family, its last arrival's, in every solve that has it
  assert.ok(rows.length > 0 && rows.every(ks => ks.length <= 1 && ks.every(k => k === K('rc'))), JSON.stringify(rows.slice(0, 3)));
  assert.ok(rows.some(ks => ks.length === 1));
  // the rule before Ruling AR (opts.medianRule, tests only): a row per rare, done when the slowest reaches ln 2, at
  // 400 ln 2 = 277 rolls, 64% of the expected rolls
  const splitsM = [], rowsM = [];
  const spyM = (cand, need, basis, rates, aux) => { rowsM.push(Object.keys(need.log || {}).length); return allocate(cand, need, basis, rates, aux); };
  const rm = simulate(m, p, empty, { ...ctx, goals: { surge: X(12) }, log: true }, { onSplit: pushSplit(splitsM), replanAlways: true, allocate: spyM, medianRule: true });
  const rollsM = rollsAt(m, p, ctx, rm, splitsM, [rm.partialFinishHours]);
  assert.ok(rel(rollsM[0], 400 * Math.LN2) < 1e-9, rollsM[0] + ' vs ' + 400 * Math.LN2);
  assert.equal(Math.max(...rowsM), 3);
  assert.ok(rm.partialFinishHours < r.partialFinishHours);
});

// the slime's loot rolls per hour in the farm state: every level of the timeline, and none of the plan's chance
// entries (the three rares are no unlocks; their three log entries are out of the collector count)
function endRate(m, p, ctx, r) {
  const lv = Object.fromEntries(Object.entries(p.skills).map(([s, v]) => [s, v.level]));
  let log = p.collectionsCount || 0;
  for (const e of r.timeline) { if (e.kind === 'level') lv[e.detail.skill] = e.detail.level; else if (e.kind === 'cape') log++; }
  assert.equal(r.timeline.filter(e => e.kind === 'own').length, 3);
  const q = { ...p, collectionsCount: log, skills: Object.fromEntries(Object.entries(lv).map(([s, l]) => [s, { level: l, xp: X(l) || 0 }])) };
  const tr = fightTrack(initState(q, m), q, m, ctx, A, { nocache: true });
  return tr.src.killsPerHour * tr.src.rollsPerKill;
}

test('the expected finish of the plan held fixed and then farmed out: by hand from the splits and the end state\'s rate', () => {
  // The plan: the slime's fight track all along (rates moving with the levels), the Surge goal met on the way and the
  // three rares' row at E[T_(3)] loot rolls at T. Held fixed, the last of the rares arrives by t with probability
  // F(e(t)) = Π (1 − e^{−p_i e(t)}), e(t) the loot rolls by t; past T the family is farmed on its fight track at
  // rEnd loot rolls per hour, the rate of the plan's last levels without the rares' own log entries (Task AR fix 1,
  // item 4: no average of the plan, and no effect of the entries being waited for).
  // So E = tDet + ∫_tDet^T (1 − F(e(t))) dt + I(E3) / rEnd, I(x) = ∫_x^∞ (1 − F(λ)) dλ (arrivalIntegrals), and on a
  // stretch of constant rate ∫ (1 − F(e(t))) dt = (I(e0) − I(e1)) / rate.
  const { m, p, ctx } = threeRares();
  const ps = [1 / 100, 1 / 100, 1 / 400], I = x => arrivalIntegrals(ps, x, { last: true }).v[0];
  const splits = [];
  const r = simulate(m, p, empty, { ...ctx, goals: { surge: X(12) }, log: true }, { onSplit: pushSplit(splits), replanAlways: true });
  const T = r.partialFinishHours, tDet = r.timeline.find(e => e.kind === 'goal' && e.detail.skill === 'surge').t;
  const cuts = [...new Set([tDet, ...r.timeline.map(e => e.t).filter(t => t > tDet && t <= T)])].sort((a, b) => a - b);
  const rolls = rollsAt(m, p, ctx, r, splits, cuts);
  assert.ok(rel(rolls[rolls.length - 1], E3) < 1e-9);
  let want = tDet;
  for (let i = 1; i < cuts.length; i++) want += (I(rolls[i - 1]) - I(rolls[i])) * (cuts[i] - cuts[i - 1]) / (rolls[i] - rolls[i - 1]);
  const rEnd = endRate(m, p, ctx, r);
  assert.ok(rEnd > E3 / T, 'the last levels roll faster than the plan did on average: ' + rEnd + ' vs ' + E3 / T);
  want += I(E3) / rEnd;
  const e = r.expected;
  assert.ok(rel(e.hours, want) < 1e-9, e.hours + ' vs ' + want);
  assert.ok(e.lo <= want * (1 + 1e-12) && want <= e.hi * (1 + 1e-12) && e.hi - e.lo < 0.01 * want, `${e.lo} ≤ ${want} ≤ ${e.hi}`);
  assert.ok(e.err <= 1e-9 * e.hours);
  assert.ok(rel(e.tail, I(E3) / rEnd) < 1e-9 && rel(e.body + e.tail, e.hours) < 1e-14);
  // the tail's own error is arrivalIntegrals' proven bound over the farm's rate
  assert.ok(e.tailErr > 0 && e.tailErr <= 1e-12 * e.tail && e.bodyErr + e.tailErr === e.err, e.tailErr + ' of ' + e.tail);
  assert.equal(e.rowHours, T);
  assert.ok(rel(e.certainHours, tDet) < 1e-12);
  assert.ok(rel(e.pAllByEnd, ps.reduce((a, q) => a * (1 - Math.exp(-q * E3)), 1)) < 1e-9);
  assert.deepEqual([e.entries, e.left, e.goalsOpen], [3, 0, 0]);
  // slower than the row time: the plan does not move its hours when a rare lands early, and a late one is farmed after
  assert.ok(e.hours > T);
  // only unpriced log sections stand in the way: the partial finish has its expected value, the finish has none
  assert.equal(r.finishHours, null);
  assert.equal(r.expectedFinishHours, null);
  assert.equal(r.expectedPartialFinishHours, e.hours);
  // not asked for: the same run without it
  const off = simulate(m, p, empty, { ...ctx, goals: { surge: X(12) }, log: true }, { replanAlways: true, expected: false });
  assert.equal(off.expected, null);
  assert.equal(off.expectedPartialFinishHours, null);
  assert.deepEqual(off.timeline, r.timeline);
  // no chance entry asked for: the plan's finish is certain, and both finishes are it
  const plain = simulate(m, p, empty, { ...ctx, goals: { surge: X(12) } });
  assert.ok(plain.finishHours > 0);
  assert.equal(plain.expectedFinishHours, plain.finishHours);
  assert.deepEqual([plain.expected.lo, plain.expected.hi, plain.expected.entries], [plain.finishHours, plain.finishHours, 0]);
});
