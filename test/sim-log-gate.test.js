// Task 7c: priced collection-log entries gate the finish (rulings U, J). With the log required (default goals or
// ctx.log), the run is done when every skill goal is met AND every priced log entry the account lacks
// (drops.pricedLogKeys) is owned (≥ 0.5). Once the skill goals are met, the entries still missing are farmed one at a
// time (the auto-farm), the one with the fewest expected hours to its 0.5 crossing on its best track first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, levelFor } from '../src/core/sim/state.js';
import { trackRates } from '../src/core/sim/rates.js';
import { pricedLogKeys } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const cfx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);
const LN2 = Math.LN2;

const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TIER_LEVELS.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { brew: acts('brew', 'processing'), fish: acts('fish', 'gathering') };
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
const ctx0 = { ad, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } } };
const empty = { detours: [], levers: [] };
// every pet owned but the ones named
const pets = (...missing) => {
  const out = {};
  for (const s of ['brew', 'fish', 'allSkills', 'alms', 'luck']) out[s] = { normal: 1, shiny: 1 };
  for (const k of missing) { const [kind, s] = k.split(':'); out[s][kind === 'pet' ? 'normal' : 'shiny'] = 0; }
  return out;
};
const player = (skills, missing = [], extra = {}) => ({ pets: pets(...missing), capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368, skills, ...extra });

// The reference: hours to gain `need` XP in skill s with all time on its skilling track, from account p (the rate
// changes at each level, as the simulation re-plans there).
function hoursFor(p, s, need) {
  let xp = p.skills[s].xp, h = 0, left = need;
  while (left > 1e-9) {
    const q = { ...p, skills: { ...p.skills, [s]: { xp } } };
    const r = trackRates(initState(q, m), q, m, ctx0)['skill:' + s].xp[s];
    const next = X(levelFor(xp, xpTable) + 1);
    const step = next != null ? Math.min(left, next - xp) : left;
    h += step / r; left -= step; xp += step;
  }
  return h;
}
const autoStarts = r => r.timeline.filter(e => e.kind === 'detour' && e.detail.auto && e.detail.track && !e.detail.end);
const ownAt = (r, key) => { const e = r.timeline.find(x => x.kind === 'own' && x.detail.key === key); return e ? e.t : null; };

test('pricedLogKeys: every log entry drops.js prices that the account lacks, sorted; none once the log is full', () => {
  const items = {
    ...cfx.items,
    fish_lucky: { unlockType: 'tool', unlockSkill: 'fish', lucky: true },
    lantern_lucky: { unlockType: 'tool', unlockSkill: 'all_skills', lucky: true },
    d1_a: { unlockType: 'tool', unlockSkill: 'fish', dtool: 1 },
    thiefs_gauntlets_t0: { name: 'g0' },
  };
  const raids = { raids: [{ id: 'feeble', waves: [['a']], dropTable: { rare: [{ itemId: 'x' }] } }, { id: 'chaos', waves: [['a']], dropTable: { rare: [{ itemId: 'y' }] } }] };
  const mK = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items, xpTable, raids, activitiesData: ad });
  const p = { pets: { fish: { normal: 1, shiny: 0 } }, capes: {}, unlocks: {}, collectionsCount: 5, collectionsTotal: 2368, skills: { fish: { xp: X(10) }, luck: { xp: X(10) } } };
  const st = initState(p, mK);
  const keys = pricedLogKeys(mK, st);
  const rares = cfx.encounters.flatMap(e => (e.rareDrops || []).filter(d => d.oneInChance > 0).map(d => 'log:' + e.taskId + ':' + d.itemId));
  // D tools are chest loot: in the unpriced chest section (Task 7d, Ruling Y), not priced entries
  const want = ['pet:allSkills', 'shiny:allSkills', 'shiny:fish', 'pet:luck', 'shiny:luck', 'tools:fish_lucky', 'tools:lantern_lucky',
    'log:raid_feeble:x', 'log:plunder_gauntlets:thiefs_gauntlets_t0', ...rares].sort();
  assert.deepEqual(keys, want);
  // Chaos dungeon drops are an unpriced section (UNPRICED.chaos), not priced entries; an owned pet is not listed
  assert.ok(!keys.includes('log:raid_chaos:y') && !keys.includes('pet:fish'));
  assert.deepEqual(pricedLogKeys(mK, { ...st, logCount: 2368 }), []);
});

test('the finish waits for a priced entry: after the skill goals the auto-farm farms it on its best track', () => {
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) } }, ['pet:fish']);
  const goals = { brew: X(30) };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours; // skills only (the log not required)
  assert.ok(T > 0);
  const r = simulate(m, p, empty, { ...ctx0, goals, log: true });
  // the unpriced sections still block (ruling J): everything priced is done at partialFinishHours
  assert.equal(r.finishHours, null);
  const starts = autoStarts(r);
  assert.equal(starts.length, 1);
  assert.equal(starts[0].t, T);
  assert.deepEqual({ ...starts[0].detail }, { id: 'auto:pet:fish', kind: 'farm', target: 'pet:fish', track: 'skill:fish', auto: true });
  // Fish was never trained before T (not a goal): the pet comes after ln 2 × 10M Fish XP on the Fish track
  const want = T + hoursFor(p, 'fish', LN2 * 1e7);
  assert.ok(rel(ownAt(r, 'pet:fish'), want) < 1e-9, ownAt(r, 'pet:fish') + ' vs ' + want);
  assert.equal(r.partialFinishHours, ownAt(r, 'pet:fish'));
  assert.ok(r.timeline.some(e => e.kind === 'detour' && e.detail.id === 'auto:pet:fish' && e.detail.end && e.t === r.partialFinishHours));
  // XP accrues on the farm track as usual
  assert.ok(r.timeline.some(e => e.kind === 'level' && e.detail.skill === 'fish' && e.t > T));
});

// Two entries left at T: Brew's pet (Λ partly built by the goal) and Fish's. The one with fewer expected hours at T
// (need ÷ the best track's rate there) goes first, the other is picked when the first crosses.
function twoEntries(fishXp, brewGoalGain) {
  const p = player({ brew: { xp: X(5) }, fish: { xp: fishXp } }, ['pet:fish', 'pet:brew']);
  const goals = { brew: X(5) + brewGoalGain };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours;
  const atT = { ...p, skills: { brew: { xp: goals.brew }, fish: { xp: fishXp } } };
  const tr = trackRates(initState(atT, m), atT, m, ctx0);
  const hours = { 'pet:brew': (LN2 - brewGoalGain / 1e7) * 1e7 / tr['skill:brew'].xp.brew, 'pet:fish': LN2 * 1e7 / tr['skill:fish'].xp.fish };
  return { p, goals, T, hours, r: simulate(m, p, empty, { ...ctx0, goals, log: true }) };
}

test('two entries left: farmed in expected-time order, re-evaluated when the first crosses', () => {
  for (const [fishXp, gain, first] of [[X(5), 5e6, 'pet:brew'], [X(70), 1e5, 'pet:fish']]) {
    const { p, goals, T, hours, r } = twoEntries(fishXp, gain);
    const second = first === 'pet:brew' ? 'pet:fish' : 'pet:brew';
    assert.ok(hours[first] < hours[second], JSON.stringify(hours));
    const starts = autoStarts(r);
    assert.deepEqual(starts.map(e => e.detail.target), [first, second]);
    assert.equal(starts[0].t, T);
    const t1 = ownAt(r, first);
    assert.equal(starts[1].t, t1, 'the second is picked when the first crosses');
    assert.equal(r.partialFinishHours, ownAt(r, second));
    // exact crossing times: each farm puts all time on its skill's track
    const s1 = first.slice(4), s2 = second.slice(4);
    const atT = { ...p, skills: { brew: { xp: goals.brew }, fish: { xp: fishXp } } };
    const need1 = s1 === 'brew' ? LN2 * 1e7 - gain : LN2 * 1e7;
    assert.ok(rel(t1, T + hoursFor(atT, s1, need1)) < 1e-9);
    // the second from the state at t1: the first's pet owned and its log entry counted (the collector XP bonus)
    const need2 = s2 === 'brew' ? LN2 * 1e7 - gain : LN2 * 1e7;
    const atT1 = { ...player(atT.skills, [second]), collectionsCount: atT.collectionsCount + 1 };
    atT1.skills = { ...atT.skills, [s1]: { xp: atT.skills[s1].xp + need1 } };
    assert.ok(rel(r.partialFinishHours, t1 + hoursFor(atT1, s2, need2)) < 1e-9, first + ' ' + r.partialFinishHours);
  }
});

// Task 7d: three entries whose order flips while farming. At T: Fish's pet (A) first, then Brew's (B, a slow low-level
// track), then Fish's shiny (C, 5× the Fish XP of A). Farming A levels Fish and builds C's Λ (A's Fish XP ÷ 50M), so
// when A crosses C is nearer than B: the auto-farm re-evaluates there and takes C before B.
test('three entries: the order is re-evaluated at each crossing, so levels gained while farming can flip it', () => {
  const fishXp = X(60), brewXp = X(20), gain = 1e4;
  const p = player({ brew: { xp: brewXp }, fish: { xp: fishXp } }, ['pet:fish', 'shiny:fish', 'pet:brew']);
  const goals = { brew: brewXp + gain };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours;
  const r = simulate(m, p, empty, { ...ctx0, goals, log: true });
  // the order at T: A < B < C
  const atT = { ...p, skills: { brew: { xp: goals.brew }, fish: { xp: fishXp } } };
  const tr = trackRates(initState(atT, m), atT, m, ctx0);
  const h0 = { A: LN2 * 1e7 / tr['skill:fish'].xp.fish, B: (LN2 - gain / 1e7) * 1e7 / tr['skill:brew'].xp.brew, C: LN2 * 5e7 / tr['skill:fish'].xp.fish };
  assert.ok(h0.A < h0.B && h0.B < h0.C, JSON.stringify(h0));
  // the order when A crosses (ln 2 × 10M more Fish XP, A owned and counted): C < B
  const at1 = { ...player(atT.skills, ['shiny:fish', 'pet:brew']), collectionsCount: p.collectionsCount + 1 };
  at1.skills = { ...atT.skills, fish: { xp: fishXp + LN2 * 1e7 } };
  const tr1 = trackRates(initState(at1, m), at1, m, ctx0);
  const h1 = { B: (LN2 - gain / 1e7) * 1e7 / tr1['skill:brew'].xp.brew, C: (LN2 - LN2 / 5) * 5e7 / tr1['skill:fish'].xp.fish };
  assert.ok(h1.C < h1.B, JSON.stringify(h1));
  const starts = autoStarts(r);
  assert.deepEqual(starts.map(e => e.detail.target), ['pet:fish', 'shiny:fish', 'pet:brew']);
  assert.equal(starts[0].t, T);
  assert.equal(starts[1].t, ownAt(r, 'pet:fish'));
  assert.equal(starts[2].t, ownAt(r, 'shiny:fish'));
  assert.equal(r.partialFinishHours, ownAt(r, 'pet:brew'));
  assert.ok(rel(ownAt(r, 'pet:fish'), T + hoursFor(atT, 'fish', LN2 * 1e7)) < 1e-9);
});

test('a policy farm detour in progress wins over the auto-farm, which resumes after it', () => {
  const { T, r: auto } = twoEntries(X(5), 5e6); // auto order: pet:brew, then pet:fish
  const at = T + 1;
  assert.ok(ownAt(auto, 'pet:brew') > at);
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) } }, ['pet:fish', 'pet:brew']);
  const pol = { detours: [{ id: 'f', kind: 'farm', target: 'pet:fish', at }], levers: [] };
  const r = simulate(m, p, pol, { ...ctx0, goals: { brew: X(5) + 5e6 }, log: true });
  const ds = r.timeline.filter(e => e.kind === 'detour').map(e => [e.t, e.detail.id, e.detail.end ? (e.detail.replaced ? 'replaced' : 'end') : 'start']);
  const tFish = ownAt(r, 'pet:fish'), tBrew = ownAt(r, 'pet:brew');
  assert.deepEqual(ds, [
    [T, 'auto:pet:brew', 'start'], [at, 'auto:pet:brew', 'replaced'], [at, 'f', 'start'],
    [tFish, 'f', 'end'], [tFish, 'auto:pet:brew', 'start'], [tBrew, 'auto:pet:brew', 'end'],
  ]);
  assert.equal(r.partialFinishHours, tBrew);
});

test('a priced entry no known track drops: blocking with the reason, finishHours null, partialFinishHours set', () => {
  // Cook has no activity data here, so no track trains it and nothing rolls its pets
  const p = player({ brew: { xp: X(5) }, cook: { xp: X(5) } });
  const goals = { brew: X(30) };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours;
  const r = simulate(m, p, empty, { ...ctx0, goals, log: true });
  assert.equal(r.finishHours, null);
  for (const k of ['pet:cook', 'shiny:cook']) {
    const n = 'log ' + k + ': no known track drops it';
    assert.ok(r.blocking.includes(n) && r.excluded.includes(n), JSON.stringify(r.blocking));
  }
  assert.equal(r.partialFinishHours, T);
  assert.equal(autoStarts(r).length, 0);
});

// Task 7d (Ruling X): donated gold and the Thank You claims are Alms's only XP, and they roll the Alms pet (÷ 10M,
// shiny ÷ 50M) and the all-skills pets like any XP gain. With the log required, gold is donated (the Alms pets need
// it) even when Alms is not a goal.
const plunderAd = { plunder: acts('plunder', 'gathering') };
const mG = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: plunderAd });
const ctxG = { ad: plunderAd, levers: {}, measured: { goldPerAction: { 'plunder:0': 50 } } };
const almsPlayer = missing => {
  const pl = player({ plunder: { xp: X(5) }, alms: { xp: X(3) } }, [], {});
  pl.pets = { ...pl.pets, plunder: { normal: 1, shiny: 1 } };
  for (const k of missing) { const [kind, s] = k.split(':'); pl.pets[s] = { ...pl.pets[s], [kind === 'pet' ? 'normal' : 'shiny']: 0 }; }
  return pl;
};
test('the Alms pet crosses when the Alms XP gained (donations and Thank You claims) reaches ln 2 × 10M', () => {
  const p = almsPlayer(['pet:alms']);
  const r = simulate(mG, p, empty, { ...ctxG, goals: { alms: 5e7 }, log: true });
  const own = ownAt(r, 'pet:alms');
  assert.ok(own > 0, JSON.stringify(r.blocking));
  // the same run with the goal at exactly ln 2 × 10M Alms XP gained: it meets that goal at the pet's time
  const ref = simulate(mG, p, empty, { ...ctxG, goals: { alms: X(3) + LN2 * 1e7 } });
  assert.ok(rel(own, ref.finishHours) < 1e-9, own + ' vs ' + ref.finishHours);
  // the claims rolled too: some donated XP came from them before the pet
  assert.ok(r.timeline.some(e => e.kind === 'thanks' && e.t <= own && e.detail.donatedXp > 0));
});

test('with no gold track the Alms pet comes from Thank You claims alone: the closed form matches every claim as an event', () => {
  // Brew earns no gold: the claims (1,000 flat Alms XP + 1,000 gold donated) are the Alms pet's only rolls
  const p = player({ brew: { xp: X(5) }, alms: { xp: X(3) } }, ['pet:alms']);
  const c = { ...ctx0, goals: { brew: X(30) }, log: true };
  const r = simulate(m, p, empty, c);
  const ref = simulate(m, p, empty, c, { thanksEachClaim: true });
  const own = ownAt(r, 'pet:alms');
  assert.ok(own > 0 && Math.abs(own - ownAt(ref, 'pet:alms')) < 1e-9, own + ' vs ' + ownAt(ref, 'pet:alms'));
  assert.equal(r.partialFinishHours, own);
  // it lands on a claim (every 12 h from the first at 12 h)
  assert.ok(Math.abs(own / 12 - Math.round(own / 12)) < 1e-9, own);
  // the auto-farm waits for it (no track drops it faster: every track ties at 0)
  assert.deepEqual(autoStarts(r).map(e => e.detail.target), ['pet:alms']);
  // its timeline entries are marked as a wait (the track drops nothing; the time only lets the claims come)
  const farmEs = r.timeline.filter(e => e.kind === 'detour' && e.detail.target === 'pet:alms');
  assert.ok(farmEs.length > 0 && farmEs.every(e => e.detail.wait === true), JSON.stringify(farmEs));
  // a policy farm on it is a wait too, and a farm on a dropped key is not
  const pol = { detours: [{ id: 'farm:pet:alms', kind: 'farm', target: 'pet:alms', at: 0 }], levers: [] };
  const rp = simulate(m, p, pol, c);
  const start = rp.timeline.find(e => e.kind === 'detour' && e.detail.id === 'farm:pet:alms');
  assert.equal(start.detail.wait, true);
  assert.ok(start.detail.track, JSON.stringify(start));
  assert.ok(r.timeline.filter(e => e.kind === 'detour' && e.detail.target !== 'pet:alms').every(e => !e.detail.wait));
});

test('Luck XP lumps roll too (ruling X narrows ruling K to lamps and quest rewards): the Luck pet at ln 2 × 10M Luck XP, lucky stamps included', () => {
  const p = player({ brew: { xp: X(20) }, luck: { xp: X(10) } }, ['pet:luck'], { unlocks: { luckyStamps: { lucky_stamp: true } } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { luck: 5e7 }, log: true });
  const own = ownAt(r, 'pet:luck');
  assert.ok(own > 48, own);
  assert.ok(r.timeline.some(e => e.kind === 'daily' && e.t < own && e.detail.luckyStamp && e.detail.luckyStamp.luckXp > 0));
  const ref = simulate(m, p, empty, { ...ctx0, goals: { luck: X(10) + LN2 * 1e7 } });
  assert.ok(rel(own, ref.finishHours) < 1e-9, own + ' vs ' + ref.finishHours);
});

test('an entry owned at the start never gates', () => {
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) } });
  const goals = { brew: X(30) };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours;
  assert.deepEqual(pricedLogKeys(m, initState(p, m)), []);
  const r = simulate(m, p, empty, { ...ctx0, goals, log: true });
  assert.equal(r.partialFinishHours, T);
  assert.ok(!r.timeline.some(e => e.kind === 'detour'));
});

test('daily items and Thank You claims keep coming during the auto-farm', () => {
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) }, luck: { xp: X(10) } }, ['pet:fish'], { unlocks: { luckyStamps: { lucky_stamp: true } } });
  const goals = { brew: X(30) };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours;
  const r = simulate(m, p, empty, { ...ctx0, goals, log: true });
  assert.ok(r.partialFinishHours > T + 48, r.partialFinishHours + ' vs ' + T);
  const days = r.timeline.filter(e => e.kind === 'daily' && e.t > T);
  assert.ok(days.length >= 2 && days.every(e => e.detail.luckyStamp && e.detail.luckyStamp.luckXp > 0), JSON.stringify(days.slice(0, 2)));
  assert.ok(r.timeline.some(e => e.kind === 'thanks' && e.t > T));
});

test("prices: owning a gated entry takes it off the gate, so 'item:<id>' includes the farm time it saves", async () => {
  const { priceReport } = await import('../src/core/sim/prices.js');
  const { p, goals, r } = twoEntries(X(5), 5e6); // auto order: pet:brew, then pet:fish (the last)
  const c = { ...ctx0, goals, log: true };
  const rep = priceReport(m, p, empty, c, ['item:pet:fish', 'item:pet:brew', 'log']);
  assert.equal(rep.measure, 'partialFinishHours');
  assert.equal(rep.baseHours, r.partialFinishHours);
  // with Fish's pet owned the run ends once Brew's crosses (a little sooner still: one more log entry from t = 0)
  const fishFarm = r.partialFinishHours - ownAt(r, 'pet:brew');
  assert.ok(rep.prices['item:pet:fish'] >= fishFarm, rep.prices['item:pet:fish'] + ' vs ' + fishFarm);
  // a finite difference of the real finish (Δ = 1 item)
  const withFish = { ...p, pets: { ...p.pets, fish: { normal: 1, shiny: 1 } }, collectionsCount: p.collectionsCount + 1 };
  assert.equal(rep.prices['item:pet:fish'], r.partialFinishHours - simulate(m, withFish, empty, c).partialFinishHours);
  // the 'log' key owns nothing: it is far smaller than either entry's price
  assert.ok(rep.prices.log < rep.prices['item:pet:brew'] && rep.prices.log < rep.prices['item:pet:fish'], JSON.stringify(rep.prices));
});
