// Task 7a: the Fortress in the simulator. The fortify track is the exact run model's best run (core/fortress.js), and
// its log entries are priced from that run: band rares as missing-only groups (the j-th item after j hits, Ruling AR), Banners and
// Ledgers at once when the run reaches them, anything it can't reach unpriced with a note.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, fortressModelled, fortressCalFor, CLONE_MOVE_MULT, FORTRESS_STEPS_NOTE, FORTRESS_BAG_NOTE } from '../src/core/sim/rates.js';
import { trainLevels } from '../src/core/sim/optimize.js';
import { dropRates, UNPRICED, poissonAtLeast, poissonMedian, fortressUnreached, pricedLogKeys, unpricedLogSections, fortressKeys } from '../src/core/sim/drops.js';
import { allocate } from '../src/core/sim/allocate.js';
import { simulate } from '../src/core/sim/simulate.js';
import { rareChance, TIER_LEVELS } from '../src/core/fortress.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);
const ROLE = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew'];

// Fortress log items: six T1 rares and two each of T2 and T3 (spices: nothing in skilling reads them, so owning one
// leaves the run as it is), two Banners and two Ledgers.
const items = {};
for (const x of ['a', 'b', 'c', 'd', 'e', 'f']) items['spice_' + x + '_t1'] = { unlockType: 'spice', gauntletRareTier: 't1' };
for (const x of ['a', 'b']) { items['spice_' + x + '_t2'] = { unlockType: 'spice', gauntletRareTier: 't2' }; items['spice_' + x + '_t3'] = { unlockType: 'spice', gauntletRareTier: 't3' }; }
for (const k of ['t1', 't2']) { items['gauntlet_banner_' + k] = { unlockType: 'banner', tier: 0 }; items['gauntlet_ledger_' + k] = { unlockType: 'ledger', tier: 0 }; }
// a swift beacon (move bonus) for the walking-speed tests; nothing else reads it but the XP bonus (beacons count)
items.beacon_swift_t1 = { unlockType: 'beacon', tier: 1 };
const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: {} });
const cal = { steps: { you: 10, clone: 9 }, bag: 28, rare: null, xpBonus: 0, xpCheck: null, measured: true };
// collectionsTotal 0: no collector share, so new log entries leave every rate as it is
const player = (L, extra = {}) => ({
  pets: {}, capes: {}, unlocks: {}, collectionsCount: 0, collectionsTotal: 0,
  skills: { ...Object.fromEntries(ROLE.map(s => [s, { xp: X(L) }])), fortify: { xp: 0 } }, ...extra,
});
const ctxF = { ad: {}, levers: {}, measured: {}, fortressCal: cal };

test('fortify track: the best run of the exact model, Fortify XP only', () => {
  const p = player(10);
  const st = initState(p, m);
  const pp = toPlayer(st, p);
  const t = trackRates(st, p, m, ctxF).fortify;
  // steps are the game's walking speed for pp (Vigor 1, no move bonus: 10 + 2 × 0.1005), a clone 0.9 of it
  const steps = { you: 10 + 2 * (0.1 + 0.0005), clone: (10 + 2 * (0.1 + 0.0005)) * 0.9 };
  const best = m.fortress.best(pp, { ...cal, steps, xpBonus: m.skilling.xpBonus(pp, 'fortify') }).xp;
  assert.equal(t.known, true);
  assert.deepEqual(t.xp, { fortify: best.xpPerHour });
  assert.equal(t.luckXp, 0);
  assert.equal(t.gold, 0);
  assert.deepEqual(t.drops, []);
  assert.equal(t.src.kind, 'fortress');
  for (const k of ['seconds', 'waves', 'deposits', 'rareShare', 'banners', 'ledgers', 'role']) assert.equal(t.src[k], best[k], k);
  assert.deepEqual(t.src.clears, best.clears);
  assert.equal(t.src.runsPerHour, 3600 / best.seconds);
  // the uncached path gives the same track
  assert.deepStrictEqual(trackRates(st, p, m, ctxF, { nocache: true }).fortify, t);
  // the XP bonus is the simulated player's own: a Fortify pet raises it
  const pet = player(10, { pets: { fortify: { normal: 1, shiny: 0 } } });
  const sp = initState(pet, m), ppp = toPlayer(sp, pet);
  const bonus = m.skilling.xpBonus(ppp, 'fortify');
  assert.ok(bonus > 0);
  assert.equal(trackRates(sp, pet, m, ctxF).fortify.xp.fortify, m.fortress.best(ppp, { ...cal, steps, xpBonus: bonus }).xp.xpPerHour);
});

test('fortify with no lobby seen: unknown, and blocking for a Fortify goal', () => {
  const p = player(10);
  const unseen = { ...ctxF, fortressCal: { ...cal, measured: false } };
  const st = initState(p, m);
  assert.deepEqual(trackRates(st, p, m, unseen).fortify, { known: false, missing: 'fortify: open the Fortress lobby once' });
  assert.deepEqual(trackRates(st, p, m, { ...ctxF, fortressCal: undefined }).fortify, { known: false, missing: 'fortify: open the Fortress lobby once' });
  assert.equal(fortressModelled(m, unseen), false);
  const r = simulate(m, p, {}, { ...unseen, goals: { fortify: 1000 }, log: true });
  assert.equal(r.finishHours, null);
  assert.ok(r.blocking.includes('fortify: open the Fortress lobby once'), JSON.stringify(r.blocking));
  // the Fortress log can't be priced either
  assert.ok(r.excluded.includes(UNPRICED.fortress), JSON.stringify(r.excluded));
});

test('raid time is exclusive with tasks: the fortify share and the task shares add up to 1', () => {
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  const ad = { fish: { type: 'gathering', activities: TL.map((level, tier) => ({ id: 'f' + tier, tier, level, successXP: 10 + tier })) } };
  const mA = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const p = player(10);
  const st = initState(p, mA);
  const tracks = trackRates(st, p, mA, { ...ctxF, ad });
  // Fish's best tier at level 10 (Task 7g2: one track per tier; the split puts the Fish hours on the fastest)
  const fish = ['skill:fish:t0', 'skill:fish:t1'].sort((x, y) => tracks[y].xp.fish - tracks[x].xp.fish)[0];
  assert.ok(tracks.fortify.known && tracks[fish].known);
  const a = allocate(tracks, { xp: { fish: 1e5, fortify: 1e5 }, luck: 0, gold: 0 });
  assert.ok(a.shares.fortify > 0 && a.shares[fish] > 0, JSON.stringify(a.shares));
  const sum = Object.values(a.shares).reduce((x, y) => x + y, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, 'shares add up to ' + sum);
  // both finish together at the LP's finish: an hour of the Fortress is an hour with no task
  assert.ok(rel(1e5 / (a.shares.fortify * tracks.fortify.xp.fortify), a.finish) < 1e-9);
  assert.ok(rel(1e5 / (a.shares[fish] * tracks[fish].xp.fish), a.finish) < 1e-9);
});

test('poissonMedian: P(Poisson(Λ_j) ≥ j) = 1/2, and j = 1 is ln 2', () => {
  assert.equal(poissonMedian(1), Math.LN2);
  assert.ok(Math.abs(poissonAtLeast(1, 0.3) - (1 - Math.exp(-0.3))) < 1e-15);
  for (let j = 1; j <= 40; j++) {
    const L = poissonMedian(j);
    assert.ok(L > j - 1 && L < j, j + ': ' + L);
    assert.ok(Math.abs(poissonAtLeast(j, L) - 0.5) < 1e-12, j + ': ' + poissonAtLeast(j, L));
  }
  // the medians of Gamma(2, 1) and Gamma(3, 1)
  assert.ok(Math.abs(poissonMedian(2) - 1.6783469900166608) < 1e-12, poissonMedian(2));
  assert.ok(Math.abs(poissonMedian(3) - 2.6740603137235640) < 1e-12, poissonMedian(3));
});

// Ruling AR (Task AR): a hit gives an item you lack, so the j-th missing item is expected after j hits (Λ_group = j;
// the 0.5 rule had it at poissonMedian(j))
const hits = j => j;
test('band rares: the j-th missing item arrives when the band hits reach j (missing-only rolls, expected arrival)', () => {
  // you own 2 of the 6 T1 rares: the third arrives at the first expected hit (Λ = 1), and so on
  const p = player(10, { unlocks: { spices: { spice_a_t1: true, spice_b_t1: true } } });
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctxF).fortify;
  assert.ok(t.src.waves < 21, 'the run stays in band T1: ' + t.src.waves);
  const perRun = t.src.clears.reduce((a, w) => a + rareChance(w, 0, null), 0);
  const H = perRun * 3600 / t.src.seconds; // band T1 hits per hour on the Fortress full time
  // dropRates: one group of the missing T1 items, in id order, at H × share
  const d = dropRates(st, p, m, { fortify: 0.5 }, { fortify: t });
  const g = d.find(x => x.key === 'group:fortress:t1');
  assert.deepEqual(g.keys, ['spices:spice_c_t1', 'spices:spice_d_t1', 'spices:spice_e_t1', 'spices:spice_f_t1']);
  assert.ok(rel(g.perHour, 0.5 * H) < 1e-12);
  assert.ok(!d.some(x => x.key.startsWith('spices:')), 'no single-item entries for band items');
  // the simulation: Fortify alone, a goal far enough for all four
  const goal = Math.ceil(hits(4) / H * t.xp.fortify * 1.5);
  const r = simulate(m, p, {}, { ...ctxF, goals: { fortify: goal } });
  assert.ok(r.finishHours > 0, JSON.stringify(r.blocking));
  const owns = r.timeline.filter(e => e.kind === 'own' && e.detail.key.startsWith('spices:') && e.detail.key.endsWith('_t1'));
  assert.deepEqual(owns.map(e => e.detail.key), g.keys);
  owns.forEach((e, i) => assert.ok(rel(e.t * H, hits(i + 1)) < 1e-9, (i + 1) + ': ' + e.t * H + ' vs ' + hits(i + 1)));
  // an account with none of the six: six arrivals, the first still at 1
  const p0 = player(10);
  const r0 = simulate(m, p0, {}, { ...ctxF, goals: { fortify: Math.ceil(hits(6) / H * t.xp.fortify * 1.2) } });
  const o0 = r0.timeline.filter(e => e.kind === 'own' && e.detail.key.endsWith('_t1'));
  assert.equal(o0.length, 6);
  o0.forEach((e, i) => assert.ok(rel(e.t * H, hits(i + 1)) < 1e-9, (i + 1) + ''));
});

test('Banners and Ledgers the best run reaches are owned at the first share > 0; the rest stay unpriced with a note', () => {
  const p = player(50);
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctxF).fortify;
  // the run at these levels: past wave 20 (Banner T1) and 800 points (Ledger T1), short of wave 40 and 2,850 points
  assert.ok(t.src.waves >= 20 && t.src.waves < 40 && t.src.deposits >= 800 && t.src.deposits < 2850, JSON.stringify([t.src.waves, t.src.deposits]));
  const d = dropRates(st, p, m, { fortify: 0.01 }, { fortify: t });
  assert.deepEqual(d.filter(x => x.instant).map(x => x.key).sort(), ['banners:gauntlet_banner_t1', 'ledgers:gauntlet_ledger_t1']);
  assert.equal(dropRates(st, p, m, { fortify: 0 }, { fortify: t }).length, 0, 'no time on the Fortress, nothing');
  const r = simulate(m, p, {}, { ...ctxF, goals: { fortify: 1000 }, log: true });
  const at = k => (r.timeline.find(e => e.kind === 'own' && e.detail.key === k) || {}).t;
  assert.equal(at('banners:gauntlet_banner_t1'), 0);
  assert.equal(at('ledgers:gauntlet_ledger_t1'), 0);
  assert.equal(at('banners:gauntlet_banner_t2'), undefined);
  // owning those cuts action times (milestones), so the final run is what the notes are read from
  const fin = trackRates(initState({ ...p, unlocks: { banners: { gauntlet_banner_t1: true }, ledgers: { gauntlet_ledger_t1: true } } }, m), { ...p, unlocks: { banners: { gauntlet_banner_t1: true }, ledgers: { gauntlet_ledger_t1: true } } }, m, ctxF).fortify.src;
  assert.ok(fin.waves < 40 && fin.deposits < 2850 && fin.waves < 41, JSON.stringify([fin.waves, fin.deposits]));
  for (const n of ['fortress: banner t2 needs wave 40', 'fortress: ledger t2 needs 2850 deposited by you in one run', 'fortress: band t3 needs wave 41']) {
    assert.ok(r.excluded.includes(n) && r.blocking.includes(n), n + ' in ' + JSON.stringify(r.excluded));
  }
  assert.ok(!r.excluded.includes(UNPRICED.fortress), 'the Fortress is priced entry by entry');
  assert.ok(!r.excluded.some(n => n.includes('band t1') || n.includes('band t2')), JSON.stringify(r.excluded));
  assert.equal(r.finishHours, null);
  assert.ok(r.partialFinishHours > 0);
});

test('fortressUnreached: what a run reaches is priced, what it does not is named, and a deeper run prices more', () => {
  const p = player(10);
  const st = initState(p, m);
  const shallow = trackRates(st, p, m, ctxF).fortify;
  const p2 = player(50), st2 = initState(p2, m);
  const deep = trackRates(st2, p2, m, ctxF).fortify;
  const a = fortressUnreached(m, st, shallow), b = fortressUnreached(m, st, deep);
  assert.ok(a.includes('fortress: band t2 needs wave 21') && a.includes('fortress: banner t1 needs wave 20') && a.includes('fortress: ledger t1 needs 800 deposited by you in one run'), JSON.stringify(a));
  assert.ok(!b.includes('fortress: band t2 needs wave 21') && !b.includes('fortress: banner t1 needs wave 20') && !b.includes('fortress: ledger t1 needs 800 deposited by you in one run'), JSON.stringify(b));
  // owned entries need nothing
  const own = player(10, { unlocks: { spices: { spice_a_t2: true, spice_b_t2: true } } });
  assert.ok(!fortressUnreached(m, initState(own, m), shallow).includes('fortress: band t2 needs wave 21'));
  // under 5% of the deposits there are no rare rolls at all
  const low = { ...shallow, src: { ...shallow.src, rareShare: 0.04 } };
  assert.ok(fortressUnreached(m, st, low).includes("fortress: rares need over 5% of the team's deposits"));
  assert.ok(!dropRates(st, p, m, { fortify: 1 }, { fortify: low }).some(x => x.group));
});

// Task 7d (Ruling Y): a chest comes from a completed Treasure Scroll, not from each Discover action. Task 7f prices the
// D1 / D2 tools as chest loot (scrolls.js): a Discover track alone still rolls none of them (no Bard, no scrolls).
test('D tools are chest loot: priced, rolled by chests only, never by a Discover action', () => {
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  const tools = { d1_b: { unlockType: 'tool', unlockSkill: 'fish', dtool: 1 }, d1_a: { unlockType: 'tool', unlockSkill: 'mine', dtool: 1 }, d1_c: { unlockType: 'tool', unlockSkill: 'cook', dtool: 1 }, d2_a: { unlockType: 'tool', unlockSkill: 'farm', dtool: 2 } };
  const ad = { discover: { type: 'gathering', activities: TL.map((level, tier) => ({ id: 'd' + tier, tier, level, successXP: 10 + tier })) } };
  const mD = createModel({ nodes: [], paths: [], encounters: [], items: tools, xpTable, activitiesData: ad });
  const p = { pets: {}, capes: {}, unlocks: { tools: { d1_c: true } }, collectionsCount: 0, collectionsTotal: 100, skills: { discover: { xp: X(20) } } };
  const st = initState(p, mD);
  const tr = trackRates(st, p, mD, { ad, levers: {}, measured: {} });
  const notes = [];
  assert.ok(tr['skill:discover:t2'].known);
  const d = dropRates(st, p, mD, { 'skill:discover:t2': 1 }, tr, { notes });
  assert.ok(!d.some(x => x.group || x.key.startsWith('tools:d')), JSON.stringify(d.map(x => x.key)));
  assert.deepEqual(notes, []);
  assert.equal(UNPRICED.chest, undefined);
  assert.deepEqual(pricedLogKeys(mD, st).filter(k => k.startsWith('tools:d')), ['tools:d1_a', 'tools:d1_b', 'tools:d2_a']);
  assert.ok(!unpricedLogSections(mD, st).some(n => /chest/i.test(n)));
  // two T4 chests an hour (3 loot rolls each): D1 hits 6/220 per hour over the missing D1 tools, D2 6/1100
  const c = dropRates(st, p, mD, {}, tr, { chests: { 4: 2 } });
  const g1 = c.find(x => x.key === 'group:chest_d1'), g2 = c.find(x => x.key === 'group:chest_d2');
  assert.deepEqual(g1.keys, ['tools:d1_a', 'tools:d1_b']); assert.ok(rel(g1.perHour, 6 / 220) < 1e-12);
  assert.deepEqual(g2.keys, ['tools:d2_a']); assert.ok(rel(g2.perHour, 6 / 1100) < 1e-12);
});

// Walking speed is the game's totalMovementSpeed (client: movementSpeed(v) = 10 + (v + 1)(0.1 + 0.0005 v), × (1 + move
// bonus)), a clone GAUNTLET_CLONE_MOVE_MULT 0.9 of it, whatever the lobby showed; the bag is INVENTORY_SLOTS 28 +
// SATCHEL_SLOTS_PER 4 per satchel owned.
test('walking speed is the game formula from Vigor and move bonus (clone × 0.9); bag 28 + 4 per satchel', () => {
  const calM = { ...cal, moveBonus: 0, satchels: 0 };
  const ctxM = { ...ctxF, fortressCal: calM };
  const base = v => 10 + (v + 1) * (0.1 + 0.0005 * v);
  assert.equal(CLONE_MOVE_MULT, 0.9);
  for (const v of [1, 19, 50, 99]) {
    const p = player(10, { unlocks: { beacons: { beacon_swift_t1: true }, satchels: { satchel_a: true } } });
    p.skills.vigor = { xp: X(v) };
    const st = initState(p, m), pp = toPlayer(st, p);
    const b = m.valuation.moveBonus(pp), xb = m.skilling.xpBonus(pp, 'fortify');
    assert.ok(Math.abs(b - 0.01) < 1e-15, 'swift beacon t1: +1% move: ' + b);
    const c = fortressCalFor(m, pp, calM, xb);
    assert.ok(Math.abs(c.steps.you - base(v) * 1.01) < 1e-12, v + ': ' + c.steps.you);
    assert.ok(Math.abs(c.steps.clone - base(v) * 1.01 * 0.9) < 1e-12);
    assert.equal(c.bag, 28 + 4);
    const t = trackRates(st, p, m, ctxM).fortify;
    const byHand = m.fortress.best(pp, { ...calM, xpBonus: xb, steps: c.steps, bag: 32 }).xp;
    assert.equal(t.xp.fortify, byHand.xpPerHour);
    assert.equal(t.src.waves, byHand.waves);
    assert.deepStrictEqual(trackRates(st, p, m, ctxM, { nocache: true }).fortify, t);
  }
  // Steven's lobby (7 Dec 2026): Vigor 19 and a 0.75 % bonus show "12.3" and a clone "11.1"
  assert.equal(Math.round(base(19) * 1.0075 * 10) / 10, 12.3);
  assert.equal(Math.round(base(19) * 1.0075 * 0.9 * 10) / 10, 11.1);
  // higher Vigor walks faster, so more Fortify XP per hour
  const at = v => { const p = player(30); p.skills.vigor = { xp: X(v) }; const st = initState(p, m); return trackRates(st, p, m, ctxM).fortify.xp.fortify; };
  assert.ok(at(99) > at(1), at(99) + ' vs ' + at(1));
  // the bag is 28 + 4 per satchel whatever the lobby recorded (seven satchels: 56)
  const q = player(10, { unlocks: { satchels: Object.fromEntries(['t1', 't2', 't3', 't4', 't5', 'c', 'c7'].map(k => ['satchel_' + k, true])) } });
  const sq = initState(q, m), pq = toPlayer(sq, q);
  assert.equal(fortressCalFor(m, pq, { ...cal, bag: 28 }, 0).bag, 56);
  assert.equal(fortressCalFor(m, toPlayer(initState(player(10), m), player(10)), { ...cal, bag: 40, satchels: 3 }, 0).bag, 28);
  // neither is a lobby value any more, so the simulation names neither
  const r = simulate(m, player(10), {}, { ...ctxF, goals: { fortify: 1000 } });
  assert.ok(!r.unknown.includes(FORTRESS_STEPS_NOTE) && !r.unknown.includes(FORTRESS_BAG_NOTE), JSON.stringify(r.unknown));
});

// role skills with the run model on: activity levels, tier levels and the levels where the best party changes
test('trainLevels: Fortress role skills at the tier levels and where the best party changes, not every level', () => {
  const p = player(10);
  const st = initState(p, m);
  const lv = trainLevels(m, st, ctxF, { fish: X(60) }, p);
  const fish = lv.fish;
  for (const L of TIER_LEVELS.filter(l => l > 10 && l < 60)) assert.ok(fish.includes(L), L + ' in ' + fish);
  assert.equal(fish[fish.length - 1], 60);
  assert.ok(fish.length < 49, 'not every level: ' + fish);
  // every extra level is a party change: the party at L differs from the one at L − 1
  const party = L => { const q = toPlayer(st, p); q.skills = { ...q.skills, fish: { ...q.skills.fish, level: L } }; const r = m.fortress.bestParty(q, fortressCalFor(m, q, cal, m.skilling.xpBonus(q, 'fortify')), 'waves'); return r.role + '|' + r.clones; };
  for (const L of fish.filter(l => !TIER_LEVELS.includes(l) && l !== 60)) assert.notEqual(party(L), party(L - 1), 'level ' + L);
  // with the model off: only the last level (no activity data)
  assert.deepEqual(trainLevels(m, st, { ...ctxF, fortressCal: undefined }, { fish: X(60) }, p).fish, [60]);
});

test('a Fortress share that starts at 0 grants Banners and Ledgers the moment it turns positive', () => {
  const ad = { fish: { type: 'gathering', activities: TIER_LEVELS.map((level, tier) => ({ id: 'f' + tier, tier, level, successXP: 10 + tier })) } };
  const mA = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const p = player(50);
  const ctxA = { ...ctxF, ad };
  // a train detour puts all the time on fish first: no Fortress, so no Banner yet
  const r = simulate(mA, p, { detours: [{ id: 'd1', kind: 'train', target: 'fish', level: 52, at: 0 }] }, { ...ctxA, goals: { fortify: 1e5 } });
  const end = r.timeline.find(e => e.kind === 'detour' && e.detail.id === 'd1' && e.detail.end);
  assert.ok(end && end.t > 0, JSON.stringify(r.timeline.slice(0, 5)));
  const at = k => (r.timeline.find(e => e.kind === 'own' && e.detail.key === k) || {}).t;
  assert.equal(at('banners:gauntlet_banner_t1'), end.t);
  assert.equal(at('ledgers:gauntlet_ledger_t1'), end.t);
  assert.ok(r.finishHours > end.t);
});

test('a band the run reaches only later (role skills levelling) is priced inside the simulation', () => {
  const ad = Object.fromEntries(ROLE.map(s => [s, { type: 'gathering', activities: TIER_LEVELS.map((level, tier) => ({ id: s + tier, tier, level, successXP: 10 + tier })) }]));
  const mA = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const p = player(30);
  const st = initState(p, mA);
  const ctxA = { ...ctxF, ad };
  const t0 = trackRates(st, p, mA, ctxA).fortify;
  assert.ok(fortressUnreached(mA, st, t0).includes('fortress: band t2 needs wave 21'), 'band t2 out of reach at the start');
  const goals = { ...Object.fromEntries(ROLE.map(s => [s, X(35)])), fortify: 5e6 };
  const r = simulate(mA, p, {}, { ...ctxA, goals, log: false });
  const own = r.timeline.filter(e => e.kind === 'own' && /_t2$/.test(e.detail.key));
  assert.ok(own.length > 0, 'a T2 rare arrives: ' + JSON.stringify(r.blocking));
  // it arrives after the first state whose best run clears wave 21: replay the level events to find that moment
  const lv = Object.fromEntries(ROLE.map(s => [s, 30]));
  let reach = null;
  for (const e of r.timeline) {
    if (e.kind !== 'level' || !(e.detail.skill in lv)) continue;
    lv[e.detail.skill] = e.detail.level;
    const q = { ...p, skills: Object.fromEntries(ROLE.map(s => [s, { level: lv[s], xp: X(lv[s]) }])) };
    if (m.fortress.bestParty(q, cal, 'waves').waves >= 21) { reach = e.t; break; }
  }
  assert.ok(reach > 0, 'the run reaches wave 21 only after some levels');
  assert.ok(own[0].t > reach, own[0].t + ' vs ' + reach);
  assert.ok(r.finishHours > 0);
});

// Task 7d (7c review): with the Fortress priced, its entries are gated by their first own key (drops.fortressKeys);
// the ones the auto-farm can't reach at the end are named once, by their requirement (drops.fortressUnreached on the
// same final state's fortify track), not again as 'log <key>: no known track drops it' (simulate.js skips those keys
// when fortressUnreached named anything: the two read the same run, so an entry with no drop rate there is exactly
// one fortressUnreached names).
test('the Fortress priced: its entries gate by their first own key, and unreached ones are named by their requirement only', () => {
  const p = player(10, { unlocks: { spices: { spice_a_t1: true } } });
  const st = initState(p, m);
  const fk = fortressKeys(m);
  const priced = pricedLogKeys(m, st, true), unpriced = pricedLogKeys(m, st, false);
  assert.deepEqual(priced.filter(k => fk.has(k)), [...fk].filter(k => k !== 'spices:spice_a_t1').sort());
  assert.ok(!unpriced.some(k => fk.has(k)));
  const r = simulate(m, p, {}, { ...ctxF, goals: { fortify: X(2) }, log: true });
  const notes = r.blocking.filter(b => b.startsWith('fortress: '));
  assert.ok(notes.length > 0, JSON.stringify(r.blocking));
  assert.ok(!r.blocking.some(b => /^log (spices|banners|ledgers):/.test(b)), JSON.stringify(r.blocking));
  for (const n of notes) assert.ok(r.excluded.includes(n));
  assert.ok(r.partialFinishHours > 0);
});

// Task 7e (Ruling AA): a missing-only group is ONE requirement of the split: its Λ_group must reach the expected hits
// of its last missing item, j_max (the items still missing; Ruling AR), so the finish is that arrival.
test('a band with 3 missing items is one split requirement, Λ_group ≥ 3: the finish is its hand value', () => {
  const own = { spice_a_t1: true, spice_b_t1: true, spice_c_t1: true };
  const p = player(10, { unlocks: { spices: own }, pets: { fortify: { normal: 1, shiny: 1 }, allSkills: { normal: 1, shiny: 1 } } });
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctxF).fortify;
  assert.ok(t.src.waves < 21, 'the run stays in band T1: ' + t.src.waves);
  const H = t.src.clears.reduce((a, w) => a + rareChance(w, 0, null), 0) * 3600 / t.src.seconds;
  const r = simulate(m, p, {}, { ...ctxF, goals: { fortify: X(2) }, log: true });
  // everything else priced is reached or named (T2 / T3 bands, the role skills' pets: no track): the partial finish
  // is the band's third item, at Λ_group = 3
  assert.ok(rel(r.partialFinishHours * H, hits(3)) < 1e-9, r.partialFinishHours * H + ' vs ' + hits(3));
  const owns = r.timeline.filter(e => e.kind === 'own' && /^spices:spice_[a-f]_t1$/.test(e.detail.key));
  assert.deepEqual(owns.map(e => e.detail.key), ['spices:spice_d_t1', 'spices:spice_e_t1', 'spices:spice_f_t1']);
  owns.forEach((e, i) => assert.ok(rel(e.t * H, hits(i + 1)) < 1e-9, (i + 1) + ''));
  // the split did it: no auto-farm on the band's items
  assert.ok(!r.timeline.some(e => e.kind === 'detour' && /spices:/.test(e.detail.target)), JSON.stringify(r.timeline.filter(e => e.kind === 'detour')));
  // next to a Fish goal (a separate track): the first split gives the Fortress 3 / H of the LP's hours
  const ad = { fish: { type: 'gathering', activities: TIER_LEVELS.map((level, tier) => ({ id: 'f' + tier, tier, level, successXP: 10 + tier })) } };
  const mA = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const pA = { ...p, pets: { ...p.pets, fish: { normal: 1, shiny: 1 } } };
  const trA = trackRates(initState(pA, mA), pA, mA, { ...ctxF, ad });
  const HA = trA.fortify.src.clears.reduce((a, w) => a + rareChance(w, 0, null), 0) * 3600 / trA.fortify.src.seconds;
  const G = 2e5, hF = hits(3) / HA, hX = G / Math.max(trA['skill:fish:t0'].xp.fish, trA['skill:fish:t1'].xp.fish);
  const splits = [];
  simulate(mA, pA, {}, { ...ctxF, ad, goals: { fortify: X(2), fish: X(10) + G }, log: true }, { onSplit: (t0, sh) => splits.push(sh) });
  assert.ok(rel(splits[0].fortify, hF / (hF + hX)) < 1e-9, JSON.stringify(splits[0]) + ' vs ' + hF / (hF + hX));
});
