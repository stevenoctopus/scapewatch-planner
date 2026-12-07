// Task 7g: Barter almanacs, task automaters (relics) and telescopes are priced log entries. Rules from the game client
// (src/core/sim/taskDrops.js header).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, fightTrack, gameTaskSize } from '../src/core/sim/rates.js';
import { dropRates, pricedLogKeys, unpricedLogSections, UNPRICED } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';
import { luckChanceFor } from '../src/core/rules.js';
import { ALMANAC_LINES, almanacOneIn, almanacItemId, RELIC_KINDS, RELIC_VARIANTS, TELESCOPE_TIERS, TELESCOPE_ONE_IN_DROP_CHANCE, TELESCOPE_SHINY_ONE_IN } from '../src/core/sim/taskDrops.js';
import { realisticAccount } from './realistic-account.js';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TL.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { fish: acts('fish', 'gathering'), barter: acts('barter', 'processing'), discover: acts('discover', 'gathering') };
// Barter tracks need a measured stall to run on gold (core/sim/barter.js): one item of value 10 for every activity
const STALL_ITEM = { stall_good: { value: 10, type: 'currency' } };
const barterStalls = Object.fromEntries(TL.map((l, t) => ['barter' + t, { n: 100, items: 100, gold: 0, mix: { stall_good: { k: 100, p: 1, ci: [0.96, 1] } } }]));
const ctx0 = { ad, levers: {}, measured: { barterStalls } };
const o = { normal: 1, shiny: 1 };
const empty = { detours: [], levers: [] };
// Fish and Barter (and Discover) at the given levels, every pet owned, collector share 0 (collectionsTotal 0): no rate
// moves when an entry lands
const player = (lv = 99, extra = {}) => ({ pets: { fish: o, barter: o, discover: o, allSkills: o }, capes: {}, unlocks: {},
  skills: { fish: { xp: X(lv) }, barter: { xp: X(lv) } }, ...extra });
const relicItem = (v, kind) => ({ unlockType: 'relic', relicKind: kind });
const almanacItem = s => ({ unlockType: 'almanac', almanacSkill: s });
function allItems() {
  const items = {};
  for (const k of Object.keys(RELIC_KINDS)) for (const v of RELIC_VARIANTS) items[v.id + '_' + k] = relicItem(v.id, k);
  for (let t = 0; t < TELESCOPE_TIERS; t++) { items['telescope_t' + t] = { unlockType: 'relic' }; items['shiny_telescope_t' + t] = { unlockType: 'relic' }; }
  for (const s of ['farm', 'brew']) for (const l of ALMANAC_LINES) items[almanacItemId(s, l.tier)] = almanacItem(s);
  return items;
}
const model = (items, extraAd = {}) => createModel({ nodes: [], paths: [], encounters: [], items: { ...STALL_ITEM, ...items }, xpTable, activitiesData: { ...ad, ...extraAd } });

test('client formulas: almanac odds per line and tier, relic variants, telescopes', () => {
  assert.deepEqual(ALMANAC_LINES.map(l => [almanacOneIn(l, 0), almanacOneIn(l, 10)]), [[4000, 1000], [20000, 5000]]);
  assert.equal(almanacOneIn(ALMANAC_LINES[0], 3), 3100);
  assert.equal(almanacItemId('farm', 1), 'farmers_almanac_t1'); assert.equal(almanacItemId('brew', 2), 'brewers_almanac_t2');
  assert.deepEqual(RELIC_VARIANTS.map(v => [v.id, v.oneIn]), [['novice', 100], ['adept', 500], ['expert', 1000]]);
  assert.deepEqual(Object.keys(RELIC_KINDS), ['lucky_protractor', 'questing_sextant', 'skill_chronometer', 'slay_chronometer', 'altimeter', 'bulk_loupe', 'material_caliper']);
  assert.deepEqual(RELIC_KINDS.skill_chronometer, ['skilling']); assert.deepEqual(RELIC_KINDS.slay_chronometer, ['slay']); assert.deepEqual(RELIC_KINDS.altimeter, ['skilling', 'slay']);
  assert.equal(TELESCOPE_TIERS, 11); assert.equal(TELESCOPE_ONE_IN_DROP_CHANCE, 100); assert.equal(TELESCOPE_SHINY_ONE_IN, 5);
});

test('rates: skill tracks carry tasks per hour (normal and lucky mixed), fights slay tasks = kills/h ÷ 40, Discover too (size 40)', () => {
  const m = model({});
  for (const lv of [10, 55, 99]) {
    const p = player(lv);
    const st = initState(p, m), pp = toPlayer(st, p), tr = trackRates(st, p, m, ctx0);
    for (const s of ['fish', 'barter']) {
      const best = m.valuation.bestActivityAt(pp, s, pp.skills[s].level, ad);
      const src = tr['skill:' + s + ':t' + best.activity.tier].src;
      const qty = s === 'fish' ? 60 : 40, task = { skill: s, activityId: best.activity.id, quantity: qty }, opt = { req: best.activity.level, successXP: best.activity.successXP };
      const n = m.skilling.taskRates(pp, task, opt), l = m.skilling.taskRates(pp, { ...task, lucky: true }, opt);
      const c = luckChanceFor(pp, 0, false, s, m.items);
      // at the game's task size (sizedTrack: + 6 per 100 total level): the figures above are at the default size
      const total = Object.values(st.skills).reduce((a, v) => a + v.level, 0);
      near(src.tasksPerHour, 3600 / ((1 - c) * n.seconds + c * l.seconds) * qty / gameTaskSize(s, best.activity.id, total, null), s + ' ' + lv);
    }
  }
  const pD = { ...player(), skills: { ...player().skills, discover: { xp: X(50) } } };
  // Task 7g2: Discover is a 'processing' skill (skills.json), so its tasks have the default process size 40
  const tD = trackRates(initState(pD, m), pD, m, ctx0)['skill:discover:t5'];
  assert.ok(tD.src.tasksPerHour > 0, 'Discover tasks: size 40');
  const R = realisticAccount();
  const f = fightTrack(initState(R.p, R.m), R.p, R.m, R.ctx, 'feeble_acid_slime');
  assert.ok(f.known && f.src.killsPerHour > 0);
  const totR = Object.values(initState(R.p, R.m).skills).reduce((a, v) => a + v.level, 0);
  near(f.src.slayTasksPerHour, f.src.killsPerHour / gameTaskSize('slay', 'feeble_acid_slime', totR, R.ctx.taskQueue && R.ctx.taskQueue.weights));
  const ct = Object.entries(trackRates(initState(R.p, R.m), R.p, R.m, R.ctx)).filter(([id, t]) => id.startsWith('combat:') && t.known);
  assert.ok(ct.length > 0);
  for (const [id, t] of ct) near(t.src.slayTasksPerHour, t.src.killsPerHour / t.src.taskSize, id);
  for (const [, t] of ct) assert.equal(t.src.taskSize, gameTaskSize('slay', t.src.taskId, totR, null));
});

test('almanacs: a line is a missing-only group of 2 rolled per successful Barter action at 1/(base − perTier·tier)', () => {
  const m = model(allItems());
  const p = player(99), st = initState(p, m), tr = trackRates(st, p, m, ctx0);
  const b = tr['skill:barter:t10'].src;
  assert.equal(b.tier, 10);
  const d = dropRates(st, p, m, { 'skill:barter:t10': 1 }, tr);
  const g1 = d.find(x => x.key === 'group:almanac_t1'), g2 = d.find(x => x.key === 'group:almanac_t2');
  assert.ok(g1.group && g1.log);
  // successful actions per hour (a lucky action counted twice: 2x rewards) ÷ 1000 at tier 10
  near(g1.perHour, b.successPerHour / 1000); near(g2.perHour, b.successPerHour / 5000);
  assert.deepEqual(g1.keys, ['almanacs:farmers_almanac_t1', 'almanacs:brewers_almanac_t1']);
  // half the time: half the rate; Fish rolls none
  near(dropRates(st, p, m, { 'skill:barter:t10': 0.5 }, tr).find(x => x.key === 'group:almanac_t1').perHour, b.successPerHour / 2000);
  assert.ok(!dropRates(st, p, m, { 'skill:fish:t10': 1 }, tr).some(x => /almanac/.test(x.key)));
  // tier-matched: Barter at level 30 (tier 3) rolls line 1 at 1/3100
  const p3 = player(30), st3 = initState(p3, m), tr3 = trackRates(st3, p3, m, ctx0);
  assert.equal(tr3['skill:barter:t3'].src.tier, 3);
  near(dropRates(st3, p3, m, { 'skill:barter:t3': 1 }, tr3).find(x => x.key === 'group:almanac_t1').perHour, tr3['skill:barter:t3'].src.successPerHour / 3100);
  // one owned (by its collection-log entry): the group holds the other one only
  const pO = player(99, { collections: { barter_almanacs: { farmers_almanac_t1: true } } }), stO = initState(pO, m);
  assert.deepEqual(dropRates(stO, pO, m, { 'skill:barter:t10': 1 }, trackRates(stO, pO, m, ctx0)).find(x => x.key === 'group:almanac_t1').keys, ['almanacs:brewers_almanac_t1']);
  // the group's expected hits (Ruling AR: a hit gives one you lack, so the j-th lands after j hits): only Barter, no
  // goal, the T1 line alone: the items land at Λ = 1 and 2
  const mA = model({ farmers_almanac_t1: almanacItem('farm'), brewers_almanac_t1: almanacItem('brew') });
  const pA = { ...player(99), skills: { barter: { xp: X(99) } } };
  const trA = trackRates(initState(pA, mA), pA, mA, ctx0);
  const rate = trA['skill:barter:t10'].src.successPerHour / 1000;
  const r = simulate(mA, pA, empty, { ...ctx0, goals: {}, log: true });
  const at = k => r.timeline.find(e => e.kind === 'own' && e.detail.key === k).t;
  near(at('almanacs:farmers_almanac_t1'), 1 / rate);
  near(at('almanacs:brewers_almanac_t1'), 2 / rate);
  near(r.partialFinishHours, 2 / rate);
});

test('relics: per completed task each kind rolls its next unowned variant; adept opens only once novice is owned', () => {
  const m = model(allItems());
  const R = realisticAccount({ extraItems: allItems() });
  const p = player(99), st = initState(p, m), tr = trackRates(st, p, m, ctx0);
  const tasks = tr['skill:fish:t10'].src.tasksPerHour;
  const d = dropRates(st, p, m, { 'skill:fish:t10': 1 }, tr);
  const rate = k => { const x = d.find(e => e.key === k); return x ? x.perHour : 0; };
  // skilling task kinds: novice at 1/100 per task; no adept or expert yet; no slay-only kind
  for (const k of ['lucky_protractor', 'questing_sextant', 'skill_chronometer', 'altimeter', 'bulk_loupe', 'material_caliper']) {
    near(rate('relics:novice_' + k), tasks / 100, k);
    assert.equal(rate('relics:adept_' + k), 0, k); assert.equal(rate('relics:expert_' + k), 0, k);
  }
  assert.equal(rate('relics:novice_slay_chronometer'), 0);
  // novice owned: adept at 1/500; novice and adept owned: expert at 1/1000
  const p1 = player(99, { unlocks: { relics: { novice_altimeter: true, novice_bulk_loupe: true, adept_bulk_loupe: true } } });
  const st1 = initState(p1, m), tr1 = trackRates(st1, p1, m, ctx0), t1 = tr1['skill:fish:t10'].src.tasksPerHour;
  const d1 = dropRates(st1, p1, m, { 'skill:fish:t10': 1 }, tr1), r1 = k => { const x = d1.find(e => e.key === k); return x ? x.perHour : 0; };
  near(r1('relics:adept_altimeter'), t1 / 500); assert.equal(r1('relics:expert_altimeter'), 0); assert.equal(r1('relics:novice_altimeter'), 0);
  near(r1('relics:expert_bulk_loupe'), t1 / 1000); assert.equal(r1('relics:adept_bulk_loupe'), 0);
  // slay tasks (a fight track): the slay kinds only, at slay tasks per hour
  const stR = initState(R.p, R.m), f = fightTrack(stR, R.p, R.m, R.ctx, 'feeble_acid_slime');
  const dF = dropRates(stR, R.p, R.m, { 'fight:feeble_acid_slime': 1 }, { 'fight:feeble_acid_slime': f });
  const rF = k => { const x = dF.find(e => e.key === k); return x ? x.perHour : 0; };
  for (const k of ['lucky_protractor', 'questing_sextant', 'slay_chronometer', 'altimeter', 'bulk_loupe']) near(rF('relics:novice_' + k), f.src.slayTasksPerHour / 100, k);
  for (const k of ['skill_chronometer', 'material_caliper']) assert.equal(rF('relics:novice_' + k), 0, k);
  assert.ok(!dF.some(x => /telescope/.test(x.key)), 'a slay task rolls no telescope');
  // in the simulation: adept's Λ starts when novice lands, so it lands 500 tasks later, its expected wait (rates
  // constant here): the stages add exactly, 100 + 500 tasks (Ruling AR)
  const mS = model({ novice_skill_chronometer: relicItem('novice', 'skill_chronometer'), adept_skill_chronometer: relicItem('adept', 'skill_chronometer') });
  const pS = { ...player(99), skills: { fish: { xp: X(99) } } };
  // only the chronometer rows: the split takes Fish's tier with the most tasks per hour (Task 7g2: not the top tier,
  // whose actions are slower)
  const trS = trackRates(initState(pS, mS), pS, mS, ctx0);
  const tS = Math.max(...Object.keys(trS).filter(id => id.startsWith('skill:fish:')).map(id => trS[id].src.tasksPerHour));
  assert.ok(tS > trS['skill:fish:t10'].src.tasksPerHour, 'a lower tier completes more tasks per hour');
  assert.deepEqual(pricedLogKeys(mS, initState(pS, mS)), ['relics:adept_skill_chronometer', 'relics:novice_skill_chronometer']);
  const r = simulate(mS, pS, empty, { ...ctx0, goals: {}, log: true });
  const at = k => r.timeline.find(e => e.kind === 'own' && e.detail.key === k).t;
  near(at('relics:novice_skill_chronometer'), 100 / tS);
  near(at('relics:adept_skill_chronometer') - at('relics:novice_skill_chronometer'), 500 / tS);
  near(r.partialFinishHours, 600 / tS);
  // the plan held fixed (Task AR, r.expected): one staged family at a constant task rate, so the wait is the stages'
  // sum whatever lands when: the same 600 tasks (the tasks roll whichever stage is open, not the one the plan counts
  // open). By the plan's end both have landed with P(Exp(1/100) + Exp(1/500) ≤ 600).
  near(r.expected.hours, 600 / tS);
  near(r.expectedPartialFinishHours, r.partialFinishHours);
  near(r.expected.pAllByEnd, 1 - (Math.exp(-600 / 100) / 500 - Math.exp(-600 / 500) / 100) / (1 / 500 - 1 / 100));
  assert.ok(r.expected.lo <= 600 / tS && 600 / tS <= r.expected.hi);
  // the client-silent choices are noted once each
  for (const re of [/lucky task is one task completion: one task automater/, /\+1 Task Automater and Telescope roll/]) assert.equal(r.unknown.filter(u => u.startsWith('unmodelled:') && re.test(u)).length, 1, String(re) + JSON.stringify(r.unknown));
  assert.ok(!r.unknown.some(u => /shiny telescope/.test(u)), 'no telescope in this model: no telescope note');
});

test('telescopes: matching-tier skilling tasks only, 1/100 and shiny 1/500', () => {
  const m = model(allItems());
  for (const lv of [30, 99]) {
    const p = player(lv), st = initState(p, m), tr = trackRates(st, p, m, ctx0);
    const t = lv === 30 ? 3 : 10, src = tr['skill:fish:t' + t].src;
    assert.equal(src.tier, t);
    const d = dropRates(st, p, m, { ['skill:fish:t' + t]: 1, ['skill:barter:t' + t]: 1 }, tr);
    const rate = k => { const x = d.find(e => e.key === k); return x ? x.perHour : 0; };
    const both = src.tasksPerHour + tr['skill:barter:t' + t].src.tasksPerHour;
    near(rate('relics:telescope_t' + t), both / 100, 'lv ' + lv); near(rate('relics:shiny_telescope_t' + t), both / 500, 'lv ' + lv);
    for (let j = 0; j < 11; j++) if (j !== t) { assert.equal(rate('relics:telescope_t' + j), 0); assert.equal(rate('relics:shiny_telescope_t' + j), 0); }
  }
  // the shiny note only when a telescope is rolled
  const p = player(99), st = initState(p, m), notes = [];
  dropRates(st, p, m, { 'skill:fish:t10': 1 }, trackRates(st, p, m, ctx0), { notes });
  assert.equal(notes.filter(u => /shiny telescope/.test(u)).length, 1);
});

test('UNPRICED.almanacs and UNPRICED.relics are gone; every almanac, relic and telescope is a gated key', () => {
  assert.equal(UNPRICED.almanacs, undefined); assert.equal(UNPRICED.relics, undefined);
  const m = model(allItems()), p = player(99), st = initState(p, m);
  assert.ok(!unpricedLogSections(m, st).some(n => /almanac|relic|telescope/i.test(n)));
  const keys = pricedLogKeys(m, st);
  for (const k of Object.keys(allItems())) assert.ok(keys.includes('relics:' + k) || keys.includes('almanacs:' + k), k);
  assert.equal(keys.filter(k => /^relics:|^almanacs:/.test(k)).length, 21 + 22 + 4);
  // owned by the collection-log key counts as owned
  const pO = player(99, { collections: { task_completion_unlocks: { telescope_t4: true } } });
  assert.ok(!pricedLogKeys(m, initState(pO, m)).includes('relics:telescope_t4'));
});

// A small vertex-enumeration LP (min hF + hB, rows a·h ≥ b, h ≥ 0), independent of allocate.js.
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

test('hand-solved LP: Fish goal, the almanac T1 line on Barter and the skill chronometer stages on both, finish to 1e-9', () => {
  const items = { farmers_almanac_t1: almanacItem('farm'), brewers_almanac_t1: almanacItem('brew'),
    novice_skill_chronometer: relicItem('novice', 'skill_chronometer'), adept_skill_chronometer: relicItem('adept', 'skill_chronometer') };
  // one tier each (the top one): the hand LP is about the almanac group and the stage rows; with every tier the
  // chronometer rows would also take Fish's and Barter's faster low tiers (Task 7g2; sim-tier-tracks.test.js)
  const adTop = { fish: { type: 'gathering', activities: ad.fish.activities.slice(-1) }, barter: { type: 'processing', activities: ad.barter.activities.slice(-1) } };
  const ctxT = { ...ctx0, ad: adTop };
  const m = model(items, adTop), p = player(99), st = initState(p, m);
  const tr = trackRates(st, p, m, ctxT);
  const xF = tr['skill:fish:t10'].xp.fish, tF = tr['skill:fish:t10'].src.tasksPerHour, tB = tr['skill:barter:t10'].src.tasksPerHour;
  const aB = tr['skill:barter:t10'].src.successPerHour / 1000;
  const G = 3 * xF;
  // rows: Fish XP, the almanac group (its last item after 2 hits), the open chronometer stage (novice, then adept; Λ = 1)
  const row = (a, need) => ({ a, need, orig: need });
  const rows = { goal: row([xF, 0], G), alm: row([0, aB], 2), relic: row([tF / 100, tB / 100], 1) };
  let t = 0, adept = false;
  for (let k = 0; k < 20 && Object.keys(rows).length; k++) {
    const h = lp2(Object.values(rows).map(r => ({ a: r.a, b: r.need })));
    const T = h[0] + h[1], s = [h[0] / T, h[1] / T];
    let dt = Infinity;
    for (const r of Object.values(rows)) dt = Math.min(dt, r.need / (s[0] * r.a[0] + s[1] * r.a[1]));
    t += dt;
    for (const [id, r] of Object.entries(rows)) {
      r.need -= dt * (s[0] * r.a[0] + s[1] * r.a[1]);
      if (r.need <= 1e-9 * r.orig) {
        delete rows[id];
        if (id === 'relic' && !adept) { adept = true; rows.relic = row([tF / 500, tB / 500], 1); }
      }
    }
  }
  assert.ok(adept && !Object.keys(rows).length);
  const r = simulate(m, p, empty, { ...ctxT, goals: { fish: X(99) + G }, log: true });
  near(r.partialFinishHours, t, 'finish');
  // the hand LP is not trivial: the first stage needs more than the goal and the group leave over (Barter's extra hours)
  const h0 = lp2([{ a: [xF, 0], b: G }, { a: [0, aB], b: 2 }, { a: [tF / 100, tB / 100], b: 1 }]);
  assert.ok(h0[1] > 2 / aB * (1 + 1e-6), 'the novice row binds');
});

test('passives: a telescope or protractor the simulation gains feeds the rates through the existing code (cached rates too)', () => {
  const m = model(allItems()), p = player(99);
  const st = initState(p, m), base = trackRates(st, p, m, ctx0)['skill:fish:t10'];
  const st2 = initState(p, m); st2.own['relics:telescope_t10'] = 1;
  const tel = trackRates(st2, p, m, ctx0)['skill:fish:t10'];
  assert.ok(tel.xp.fish > base.xp.fish * (1 + 1e-6), 'telescope: +0.25% XP');
  assert.ok(tel.luckXp > base.luckXp, 'telescope: +0.05% lucky chance');
  const st3 = initState(p, m); st3.own['relics:novice_lucky_protractor'] = 0.5;
  assert.ok(trackRates(st3, p, m, ctx0)['skill:fish:t10'].luckXp > base.luckXp, 'protractor: +0.1% lucky chance');
});
