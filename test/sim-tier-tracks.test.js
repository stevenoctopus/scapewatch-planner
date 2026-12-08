// Task 7g2 (Ruling AC): one skilling track per activity tier the account can do, 'skill:<s>:t<tier>', with the game's
// own task figures (skilling.taskRates) for that tier's activity, and the tier-matched drops on it. Discover tasks have
// the default process size 40 (skills.json category 'processing').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, gameTaskSize, plunderGoldPerSuccess, PLUNDER_MEAN_NOTE, PLUNDER_TIER_NOTE, BARD_GOLD_NOTE } from '../src/core/sim/rates.js';
import { dropRates } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';
import { luckChanceFor } from '../src/core/rules.js';
import { scrollChance, scrollStepChance } from '../src/core/sim/scrolls.js';
import { almanacOneIn, ALMANAC_LINES, RELIC_KINDS, RELIC_VARIANTS, TELESCOPE_TIERS, almanacItemId } from '../src/core/sim/taskDrops.js';
import { realisticAccount, SK } from './realistic-account.js';
import { slow } from './slow.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { fish: acts('fish', 'gathering'), barter: acts('barter', 'processing'), bard: acts('bard', 'gathering'), plunder: acts('plunder', 'gathering'), discover: acts('discover', 'gathering') };
// Barter tracks need a measured stall to run on gold (core/sim/barter.js): one item of value 10 for every activity
const STALL_ITEM = { stall_good: { value: 10, type: 'currency' } };
const barterStalls = Object.fromEntries(TL.map((l, t) => ['barter' + t, { n: 100, items: 100, gold: 0, mix: { stall_good: { k: 100, p: 1, ci: [0.96, 1] } } }]));
const o = { normal: 1, shiny: 1 };
const empty = { detours: [], levers: [] };
const model = items => createModel({ nodes: [], paths: [], encounters: [], items: { ...STALL_ITEM, ...items }, xpTable, activitiesData: ad });
// every pet owned, collector share 0: no rate moves when an entry lands
const player = skills => ({ pets: { ...Object.fromEntries(Object.keys(skills).map(s => [s, o])), allSkills: o }, capes: {}, unlocks: {},
  skills: Object.fromEntries(Object.entries(skills).map(([s, l]) => [s, { xp: X(l) }])) });
const SIZE = { fish: 60, barter: 40, bard: 60, plunder: 60, discover: 40 };

// The figures a tier's track must carry: skilling.taskRates of that tier's activity, normal and lucky, mixed at the
// lucky chance (rates.js header).
function expected(m, pp, s, a, lever = 0) {
  // at the game's task size (rates.js sizedTrack: + 6 per 100 total level over the default SIZE)
  const total = Object.values(pp.skills).reduce((t, v) => t + (v.level || 0), 0);
  const task = { skill: s, activityId: a.id, quantity: gameTaskSize(s, a.id, total, null) }, opt = { req: a.level, successXP: a.successXP };
  const n = m.skilling.taskRates(pp, task, opt), l = m.skilling.taskRates(pp, { ...task, lucky: true }, opt);
  const c = luckChanceFor(pp, lever, false, s, m.items);
  const perH = 3600 / ((1 - c) * n.seconds + c * l.seconds);
  return { n, l, c, perH, xp: ((1 - c) * n.xp + c * l.xp) * perH, luckXp: c * l.xp * perH, succ: n.success,
    successPerHour: ((1 - c) * n.success * n.actions + c * 2 * l.actions) * perH, successActionsPerHour: ((1 - c) * n.success * n.actions + c * l.actions) * perH };
}

test('per-tier tracks: one per unlocked activity tier, each with that tier\'s taskRates figures (cached and uncached)', () => {
  const m = model({});
  const p = player({ fish: 55, barter: 32, bard: 20, plunder: 41, discover: 47 });
  const ctx = { ad, levers: { luck: 2 }, measured: { goldPerAction: { 'plunder:3': 40 }, barterStalls } };
  const st = initState(p, m), pp = toPlayer(st, p);
  for (const nocache of [false, true]) {
    const c = { ...ctx };
    const tr = trackRates(st, p, m, c, nocache ? { nocache } : undefined);
    for (const s of Object.keys(SIZE)) {
      const L = pp.skills[s].level, tiers = ad[s].activities.filter(a => a.level <= L);
      const ids = Object.keys(tr).filter(id => id === 'skill:' + s || id.startsWith('skill:' + s + ':'));
      // Barter's tiers each have a Scrap-coin variant too (barter.js)
      assert.deepEqual(ids, tiers.flatMap(a => (s === 'barter' ? ['skill:' + s + ':t' + a.tier, 'skill:' + s + ':t' + a.tier + ':scrap'] : ['skill:' + s + ':t' + a.tier])), s + ' tiers at level ' + L);
      for (const a of tiers) {
        const t = tr['skill:' + s + ':t' + a.tier], e = expected(m, pp, s, a, 2), tag = s + ' t' + a.tier;
        assert.ok(t.known, tag);
        near(t.xp[s], e.xp, tag + ' xp'); near(t.luckXp, e.luckXp, tag + ' luck');
        assert.deepEqual(Object.keys(t.xp), [s]);
        assert.equal(t.src.kind, 'skill'); assert.equal(t.src.skill, s); assert.equal(t.src.tier, a.tier);
        near(t.src.successPerHour, e.successPerHour, tag + ' successes');
        near(t.src.tasksPerHour, e.perH, tag + ' tasks');
        near(t.src.taskLuckXp, e.l.xp, tag + ' task luck XP');
        if (s === 'bard') t.src.scrollsPerHour.forEach((v, j) => near(v, e.successPerHour * scrollChance(a.tier, j), tag + ' scroll t' + j));
        if (s === 'discover') {
          near(t.src.successActionsPerHour, e.successActionsPerHour, tag);
          near(t.src.stepsPerHour, e.successActionsPerHour * scrollStepChance(L), tag + ' steps');
        }
        // gold: Plunder's published gold per successful action of that tier × successes (a recording is never read)
        if (s === 'plunder') near(t.gold, plunderGoldPerSuccess(a.tier) * e.successPerHour, tag + ' gold');
        else assert.equal(t.gold, 0);
      }
    }
    assert.ok(!('skill:fish' in tr), 'no best-activity track any more');
    // what the gold takes as given is noted
    for (const n of [PLUNDER_MEAN_NOTE, PLUNDER_TIER_NOTE, BARD_GOLD_NOTE]) assert.ok(c.unknownGold.includes(n), n);
  }
});

test('Discover tasks: default size 40 (skills.json category processing, DEFAULT_PROCESS_QUANTITY)', () => {
  const m = model({}), p = player({ discover: 30 }), st = initState(p, m), pp = toPlayer(st, p);
  const tr = trackRates(st, p, m, { ad, levers: {}, measured: {} });
  for (const a of ad.discover.activities.filter(x => x.level <= 30)) {
    const t = tr['skill:discover:t' + a.tier].src;
    const task = { skill: 'discover', activityId: a.id, quantity: 40 }, opt = { req: a.level, successXP: a.successXP };
    const n = m.skilling.taskRates(pp, task, opt), l = m.skilling.taskRates(pp, { ...task, lucky: true }, opt);
    assert.equal(n.actions, 40 / n.success, 'a Discover task of 40 needs 40 successful actions');
    const c = luckChanceFor(pp, 0, false, 'discover', m.items);
    near(t.tasksPerHour, 3600 / ((1 - c) * n.seconds + c * l.seconds));
    near(t.taskLuckXp, l.xp);
  }
  // so Discover tasks roll relics and telescopes, with no "no default task size" note
  const items = { novice_altimeter: { unlockType: 'relic' }, telescope_t2: { unlockType: 'relic' } };
  const m2 = model(items), st2 = initState(p, m2), tr2 = trackRates(st2, p, m2, { ad, levers: {}, measured: {} });
  const notes = [], d = dropRates(st2, p, m2, { 'skill:discover:t2': 1 }, tr2, { notes });
  near(d.find(x => x.key === 'relics:telescope_t2').perHour, tr2['skill:discover:t2'].src.tasksPerHour / 100);
  near(d.find(x => x.key === 'relics:novice_altimeter').perHour, tr2['skill:discover:t2'].src.tasksPerHour / 100);
  assert.ok(!notes.some(n => /default task size/.test(n)), JSON.stringify(notes));
});

test('tier-matched drops ride on their own tier track: telescopes, almanacs, gauntlets, Bard scroll tiers', () => {
  const items = { telescope_t1: { unlockType: 'relic' }, telescope_t4: { unlockType: 'relic' }, thiefs_gauntlets_t2: {}, thiefs_gauntlets_t4: {} };
  for (const s of ['farm', 'brew']) for (const l of ALMANAC_LINES) items[almanacItemId(s, l.tier)] = { unlockType: 'almanac', almanacSkill: s };
  const m = model(items), p = player({ fish: 45, barter: 45, plunder: 45 }), st = initState(p, m);
  const tr = trackRates(st, p, m, { ad, levers: {}, measured: { barterStalls } });
  const rate = (id, key) => { const x = dropRates(st, p, m, { [id]: 1 }, tr).find(e => e.key === key); return x ? x.perHour : 0; };
  near(rate('skill:fish:t1', 'relics:telescope_t1'), tr['skill:fish:t1'].src.tasksPerHour / 100);
  assert.equal(rate('skill:fish:t1', 'relics:telescope_t4'), 0);
  near(rate('skill:fish:t4', 'relics:telescope_t4'), tr['skill:fish:t4'].src.tasksPerHour / 100);
  for (const t of [0, 2, 4]) near(rate('skill:barter:t' + t, 'group:almanac_t1'), tr['skill:barter:t' + t].src.successPerHour / almanacOneIn(ALMANAC_LINES[0], t), 'barter t' + t);
  near(rate('skill:plunder:t2', 'log:plunder_gauntlets:thiefs_gauntlets_t2'), tr['skill:plunder:t2'].src.successPerHour / 2000);
  assert.equal(rate('skill:plunder:t2', 'log:plunder_gauntlets:thiefs_gauntlets_t4'), 0);
  const pB = player({ bard: 25 }), trB = trackRates(initState(pB, m), pB, m, { ad, levers: {}, measured: {} });
  for (const t of [0, 1, 2]) {
    const v = trB['skill:bard:t' + t].src.scrollsPerHour;
    v.forEach((x, j) => assert.equal(x > 0, j <= t + 1, 'bard t' + t + ' scroll tier ' + j));
  }
});

// A small vertex-enumeration LP (min h0 + h3, rows a·h ≥ b, h ≥ 0), independent of allocate.js.
function lp2(rows) {
  const lines = [...rows.map(r => [r.a[0], r.a[1], r.b]), [1, 0, 0], [0, 1, 0]];
  const ok = h => h[0] >= -1e-12 && h[1] >= -1e-12 && rows.every(r => r.a[0] * h[0] + r.a[1] * h[1] >= r.b * (1 - 1e-12) - 1e-12);
  let best = null;
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const [a, b, c] = lines[i], [d, e, f] = lines[j], det = a * e - b * d;
    if (Math.abs(det) < 1e-15) continue;
    const h = [(c * e - b * f) / det, (a * f - c * d) / det];
    if (ok(h) && (!best || h[0] + h[1] < best[0] + best[1] - 1e-12)) best = h;
  }
  return best;
}

test('hand-solved LP: the split takes a lower tier only for a tier-matched requirement (telescope t0), 1e-9', () => {
  const ctx = { ad: { fish: ad.fish }, levers: {}, measured: {} };
  const p = player({ fish: 30 });
  const goal = { fish: X(30) + 5e6 };
  const firstSplit = m => {
    let first = null;
    simulate(m, p, empty, { ...ctx, goals: goal, log: true }, { onSplit: (t, sh) => { if (!first) first = Object.fromEntries(Object.entries(sh).filter(([, v]) => v > 0)); }, maxSteps: 3 });
    return first;
  };
  // no tier-matched requirement: all time on the best tier (t3, level 30)
  assert.deepEqual(firstSplit(model({})), { 'skill:fish:t3': 1 });
  // telescope t0 required: rows Fish XP (x0 h0 + x3 h3 ≥ G) and telescope t0 (r0 h0 ≥ 1, its expected arrival); tiers 1 and 2 give less
  // XP than t3 and no t0 telescope, so they get nothing
  const m = model({ telescope_t0: { unlockType: 'relic' } });
  const st = initState(p, m), tr = trackRates(st, p, m, ctx);
  const x0 = tr['skill:fish:t0'].xp.fish, x3 = tr['skill:fish:t3'].xp.fish, r0 = tr['skill:fish:t0'].src.tasksPerHour / 100;
  const h = lp2([{ a: [x0, x3], b: 5e6 }, { a: [r0, 0], b: 1 }]);
  assert.ok(h[0] > 0 && h[1] > 0, 'both tiers get time');
  const sh = firstSplit(m), T = h[0] + h[1];
  assert.deepEqual(Object.keys(sh).sort(), ['skill:fish:t0', 'skill:fish:t3']);
  near(sh['skill:fish:t0'], h[0] / T, 't0 share'); near(sh['skill:fish:t3'], h[1] / T, 't3 share');
});

// The 47 real task-completion and almanac items (as the 7g bench adds them to the realistic account).
function taskItems() {
  const it = {};
  for (const k of Object.keys(RELIC_KINDS)) for (const v of RELIC_VARIANTS) it[v.id + '_' + k] = { unlockType: 'relic', relicKind: k };
  for (let t = 0; t < TELESCOPE_TIERS; t++) { it['telescope_t' + t] = { unlockType: 'relic' }; it['shiny_telescope_t' + t] = { unlockType: 'relic' }; }
  for (const s of ['farm', 'brew']) for (const l of ALMANAC_LINES) it[almanacItemId(s, l.tier)] = { unlockType: 'almanac', almanacSkill: s };
  return it;
}

test('realistic account with the real items: every telescope is reached (none blocks), the rest of the log is priced', slow, () => {
  const R = realisticAccount({ extraItems: taskItems() });
  const X99 = R.xpTable.xpForLevel[99];
  const r = simulate(R.m, R.p, empty, { ...R.ctx, goals: { ...Object.fromEntries(SK.map(s => [s, X99])), luck: X99 }, log: true });
  assert.ok(!r.blocking.some(b => /telescope|relics:|almanac/.test(b)), JSON.stringify(r.blocking));
  for (const k of ['relics:telescope_t0', 'relics:shiny_telescope_t0', 'relics:shiny_telescope_t1']) {
    assert.ok(r.timeline.some(e => e.kind === 'own' && e.detail.key === k), k + ' lands');
  }
  // what still blocks is outside this task: unpriced sections and the combat pets (no safe fight for those skills)
  assert.ok(r.partialFinishHours > 0, 'partial finish');
  assert.ok(r.blocking.every(b => r.excluded.includes(b)), JSON.stringify(r.blocking));
});

// Performance (Task 7g2): simulate leaves out of each split the tier tracks strictly dominated by another tier of the
// same skill in every row of that LP (they get no hours in any optimal split), and memoises each track's full-time drop
// rates per track object and ownership state. Neither may change a result: checked against opts.noPrune /
// opts.noDropMemo, which do neither, bit for bit over the first 1000 events of the realistic account with the real items (with the game's task sizes the first tier is pruned after event 800; before them, at the
// 498th split since Ruling AR: a tier's telescopes take 517 expected tasks, not ln 2 × 500).
test('pruning dominated tiers and the drop memo change nothing (realistic account with items, first 1000 events)', slow, () => {
  const R = realisticAccount({ extraItems: taskItems() });
  const X99 = R.xpTable.xpForLevel[99];
  const ctx = { ...R.ctx, goals: { ...Object.fromEntries(SK.map(s => [s, X99])), luck: X99 }, log: true };
  const run = o => { const sp = []; const r = simulate(R.m, R.p, empty, ctx, { maxSteps: 1000, onSplit: (t, sh, pr) => sp.push([t, sh, pr]), ...o }); return { r, sp }; };
  const a = run({}), b = run({ noPrune: true, noDropMemo: true });
  assert.deepStrictEqual(a.r, b.r);
  assert.equal(a.sp.length, b.sp.length);
  let pruned = 0;
  a.sp.forEach(([t, sh, pr], i) => {
    const [tb, shb, prb] = b.sp[i];
    assert.equal(t, tb);
    assert.deepStrictEqual(pr, prb);
    // the pruned tracks are exactly the ones the unpruned split gives no hours
    for (const id in shb) assert.equal(sh[id] || 0, shb[id], id + ' at ' + t);
    pruned += Object.keys(shb).length - Object.keys(sh).length;
  });
  assert.ok(pruned > 0, 'some tier was pruned');
});
