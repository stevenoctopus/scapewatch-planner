// Task 7c: priced collection-log entries gate the finish (rulings U, J). With the log required (default goals or
// ctx.log), the run is done when every skill goal is met AND every priced log entry the account lacks
// (drops.pricedLogKeys) is owned (≥ 0.5). Task 7e (Ruling AA): those entries are requirements of the time split next
// to the skill goals; the auto-farm is only the backstop for entries no candidate track drops (claims-only keys,
// entries certain at once) and names the ones nothing reaches.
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
// Ruling AR (Task AR): a chance entry alone on its exposure is owned at its expected arrival, 1/p: a pet after 10M XP
// (was ln 2 × 10M, its median)
const PET = 1e7;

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
    // the skill's best tier track (Task 7g2: one track per tier; the split takes the most XP per hour here)
    const tr = trackRates(initState(q, m), q, m, ctx0);
    // (Task 7i: a real-input processing track can't run with no raws made or held; Brew has no Farm here: Scrap)
    const r = Math.max(...Object.keys(tr).filter(id => id.startsWith('skill:' + s + ':') && !tr[id].src.uses).map(id => tr[id].xp[s]));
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
  // D tools are chest loot, priced since Task 7f (treasure chests from Bard's scrolls and Discover's steps)
  const want = ['pet:allSkills', 'shiny:allSkills', 'shiny:fish', 'pet:luck', 'shiny:luck', 'tools:fish_lucky', 'tools:lantern_lucky',
    'tools:d1_a', 'log:raid_feeble:x', 'log:plunder_gauntlets:thiefs_gauntlets_t0', ...rares].sort();
  assert.deepEqual(keys, want);
  // Chaos dungeon drops are an unpriced section (UNPRICED.chaos), not priced entries; an owned pet is not listed
  assert.ok(!keys.includes('log:raid_chaos:y') && !keys.includes('pet:fish'));
  assert.deepEqual(pricedLogKeys(mK, { ...st, logCount: 2368 }), []);
});

// Task 7e (Ruling AA) replaces the 7c "goals first, then the auto-farm" tests here: the entries are requirements of
// the split from t = 0, so the run no longer waits for the goals to start on them.
test('the finish waits for a priced entry: the split serves it next to the goal from the start', () => {
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) } }, ['pet:fish']);
  const goals = { brew: X(30) };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours; // skills only (the log not required)
  assert.ok(T > 0);
  // (replanAlways: a new split at every level keeps the two landing together; Task S1 d's default is below)
  const r = simulate(m, p, empty, { ...ctx0, goals, log: true }, { replanAlways: true });
  // the unpriced sections still block (ruling J): everything priced is done at partialFinishHours
  assert.equal(r.finishHours, null);
  assert.equal(autoStarts(r).length, 0);
  // Brew and Fish feed separate requirements, so the split's finish is the sum of the two: T + the level-by-level
  // hours for 10M Fish XP; both requirements bind, so the goal and the pet land together
  const want = T + hoursFor(p, 'fish', PET);
  // a split kept between structural events (Task S1 d) drifts off "together" as the two skills' rates grow apart, and
  // loses nothing by it here: the first to land frees its time for the other, and the finish is the same sum
  const kept = simulate(m, p, empty, { ...ctx0, goals, log: true });
  assert.ok(rel(kept.partialFinishHours, want) < 1e-9, kept.partialFinishHours + ' vs ' + want);
  assert.ok(kept.timeline.find(e => e.kind === 'goal' && e.detail.skill === 'brew').t <= want * (1 + 1e-9));
  assert.ok(rel(r.partialFinishHours, want) < 1e-9, r.partialFinishHours + ' vs ' + want);
  assert.ok(rel(ownAt(r, 'pet:fish'), want) < 1e-9);
  const goal = r.timeline.find(e => e.kind === 'goal' && e.detail.skill === 'brew');
  assert.ok(rel(goal.t, want) < 1e-9, goal.t + ' vs ' + want);
  // Fish levels while Brew does (the split shares the time from t = 0)
  assert.ok(r.timeline.some(e => e.kind === 'level' && e.detail.skill === 'fish' && e.t < T));
});

test('two entries and a goal: the split finishes all together, each skill at its largest need', () => {
  // Brew's pet is rolled by the XP its goal needs (G = 5M): Brew's one requirement is E[max(G, pet's arrival)] =
  // G + 10M e^{−G/10M} XP (Ruling AR: the pet's row folds into the XP row). Fish's pet is separate, 10M Fish XP.
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) } }, ['pet:fish', 'pet:brew']);
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(5) + 5e6 }, log: true }, { replanAlways: true });
  const brewXp = 5e6 + PET * Math.exp(-5e6 / PET);
  // The two skills' hours add. Brew's pet lands before the finish (at 10M Brew XP), and one more log entry speeds
  // everything after it a little (the collector share), so the finish is just under the sum at the starting rates
  // (the exact two-leg value for Brew alone is the next test's).
  const want = hoursFor(p, 'brew', brewXp) + hoursFor(p, 'fish', PET);
  const T = r.partialFinishHours;
  assert.ok(T <= want * (1 + 1e-9) && T > want * (1 - 2e-3), T + ' vs ' + want);
  assert.ok(rel(ownAt(r, 'pet:fish'), T) < 1e-9);
  // Brew's requirement is met at the finish (its goal entry says the entries are in it); its pet's own event is at
  // its expected arrival, 10M Brew XP, before that
  const goal = r.timeline.find(e => e.kind === 'goal' && e.detail.skill === 'brew');
  assert.ok(rel(goal.t, T) < 1e-9 && goal.detail.withEntries === true, JSON.stringify(goal));
  assert.ok(ownAt(r, 'pet:brew') < T * (1 - 1e-3), ownAt(r, 'pet:brew') + ' vs ' + T);
  assert.equal(autoStarts(r).length, 0);
});

test('a pet rolled by the XP its goal needs: the requirement is E[max(goal, arrival)] XP, the pet\'s event at 1/p (hand value)', () => {
  // Brew alone, its pet missing, G = 5M XP to the goal. The pet's event is at 10M Brew XP (its expected arrival);
  // the run is done at G + 10M e^{−G/10M} = 11.065M Brew XP, the expected XP at which both the goal and the pet are
  // had (the 0.5 rule ended at ln 2 × 10M = 6.93M). Two legs by hand: to the pet at the starting log count, then on
  // with one more log entry.
  const p = player({ brew: { xp: X(5) } }, ['pet:brew']);
  const G = 5e6, need = G + PET * Math.exp(-G / PET);
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(5) + G }, log: true });
  const leg1 = hoursFor(p, 'brew', PET);
  const p2 = { ...p, skills: { brew: { xp: X(5) + PET } }, pets: pets(), collectionsCount: p.collectionsCount + 1 };
  const want = leg1 + hoursFor(p2, 'brew', need - PET);
  assert.ok(rel(ownAt(r, 'pet:brew'), leg1) < 1e-9, ownAt(r, 'pet:brew') + ' vs ' + leg1);
  assert.ok(rel(r.partialFinishHours, want) < 1e-9, r.partialFinishHours + ' vs ' + want);
  const goal = r.timeline.find(e => e.kind === 'goal' && e.detail.skill === 'brew');
  assert.deepEqual([goal.t, goal.detail], [r.partialFinishHours, { skill: 'brew', withEntries: true }]);
  // the same goal with the log not required: the goal alone, G XP
  const plain = simulate(m, p, empty, { ...ctx0, goals: { brew: X(5) + G } });
  assert.ok(rel(plain.finishHours, hoursFor(p, 'brew', G)) < 1e-9);
  assert.deepEqual(plain.timeline.find(e => e.kind === 'goal').detail, { skill: 'brew' });
});

test('a policy farm detour takes all the time; the split serves the rest after it', () => {
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) } }, ['pet:fish', 'pet:brew']);
  const at = 1;
  const pol = { detours: [{ id: 'f', kind: 'farm', target: 'pet:fish', at }], levers: [] };
  const r = simulate(m, p, pol, { ...ctx0, goals: { brew: X(5) + 5e6 }, log: true });
  const de = r.timeline.filter(e => e.kind === 'detour');
  const ds = de.map(e => [e.t, e.detail.id, e.detail.end ? (e.detail.replaced ? 'replaced' : 'end') : 'start']);
  const tFish = ownAt(r, 'pet:fish'), tBrew = ownAt(r, 'pet:brew');
  // (Task 7g2: in between, the farm moves to Fish's higher tier tracks as levels unlock them, one entry each)
  assert.deepEqual([ds[0], ds[ds.length - 1]], [[at, 'f', 'start'], [tFish, 'f', 'end']]);
  assert.ok(de.slice(0, -1).every(e => /^skill:fish:t\d+$/.test(e.detail.track) && !e.detail.end), JSON.stringify(ds));
  assert.ok(tBrew > tFish);
  // the finish is Brew's requirement, the XP for its goal and its pet together (Ruling AR), after the pet's own event
  assert.ok(r.partialFinishHours > tBrew);
  assert.equal(r.partialFinishHours, r.timeline.find(e => e.kind === 'goal' && e.detail.skill === 'brew').t);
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
test('the Alms pet is owned when the Alms XP gained (donations and Thank You claims) reaches 10M', () => {
  const p = almsPlayer(['pet:alms']);
  const r = simulate(mG, p, empty, { ...ctxG, goals: { alms: 5e7 }, log: true });
  const own = ownAt(r, 'pet:alms');
  assert.ok(own > 0, JSON.stringify(r.blocking));
  // the same run with the goal at exactly 10M Alms XP gained: it meets that goal at the pet's time
  const ref = simulate(mG, p, empty, { ...ctxG, goals: { alms: X(3) + PET } });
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

test('Luck XP lumps roll too (ruling X narrows ruling K to lamps and quest rewards): the Luck pet at 10M Luck XP, lucky stamps included', () => {
  const p = player({ brew: { xp: X(20) }, luck: { xp: X(10) } }, ['pet:luck'], { unlocks: { luckyStamps: { lucky_stamp: true } } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { luck: 5e7 }, log: true });
  const own = ownAt(r, 'pet:luck');
  assert.ok(own > 48, own);
  assert.ok(r.timeline.some(e => e.kind === 'daily' && e.t < own && e.detail.luckyStamp && e.detail.luckyStamp.luckXp > 0));
  const ref = simulate(m, p, empty, { ...ctx0, goals: { luck: X(10) + PET } });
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

test('daily items and Thank You claims keep coming after the skill goals, while the split serves the entries', () => {
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) }, luck: { xp: X(10) } }, ['pet:fish'], { unlocks: { luckyStamps: { lucky_stamp: true } } });
  const goals = { brew: X(30) };
  const T = simulate(m, p, empty, { ...ctx0, goals }).finishHours;
  const r = simulate(m, p, empty, { ...ctx0, goals, log: true });
  assert.ok(r.partialFinishHours > T + 48, r.partialFinishHours + ' vs ' + T);
  const days = r.timeline.filter(e => e.kind === 'daily' && e.t > T);
  assert.ok(days.length >= 2 && days.every(e => e.detail.luckyStamp && e.detail.luckyStamp.luckXp > 0), JSON.stringify(days.slice(0, 2)));
  assert.ok(r.timeline.some(e => e.kind === 'thanks' && e.t > T));
});

test("prices: owning a gated entry takes it off the split's requirements, so 'item:<id>' includes the time it saves", async () => {
  const { priceReport } = await import('../src/core/sim/prices.js');
  const p = player({ brew: { xp: X(5) }, fish: { xp: X(5) } }, ['pet:fish', 'pet:brew']);
  const c = { ...ctx0, goals: { brew: X(5) + 5e6 }, log: true };
  const r = simulate(m, p, empty, c);
  const rep = priceReport(m, p, empty, c, ['item:pet:fish', 'item:pet:brew', 'log']);
  assert.equal(rep.measure, 'partialFinishHours');
  assert.equal(rep.baseHours, r.partialFinishHours);
  // with Fish's pet owned the split no longer spends the Fish hours (and one more log entry from t = 0 speeds the rest)
  const fishHours = hoursFor(p, 'fish', PET);
  assert.ok(rep.prices['item:pet:fish'] >= fishHours, rep.prices['item:pet:fish'] + ' vs ' + fishHours);
  // a finite difference of the real finish (Δ = 1 item)
  const withFish = { ...p, pets: { ...p.pets, fish: { normal: 1, shiny: 1 } }, collectionsCount: p.collectionsCount + 1 };
  assert.equal(rep.prices['item:pet:fish'], r.partialFinishHours - simulate(m, withFish, empty, c).partialFinishHours);
  // the 'log' key owns nothing: it is far smaller than either entry's price
  assert.ok(rep.prices.log < rep.prices['item:pet:brew'] && rep.prices.log < rep.prices['item:pet:fish'], JSON.stringify(rep.prices));
});

// Task 7e (Ruling AA): the priced entries are requirements of the time split, next to the skill goals. Brew pays Luck
// XP fast; Fish (a slower activity table) pays less Luck XP but rolls the Fish pet. Every skill sits at its level cap,
// so no rate moves and the LP's optimum is the finish: h_fish = 10M ÷ Fish XP/h (the pet binds), h_brew =
// (G − Luck XP/h of Fish × h_fish) ÷ Luck XP/h of Brew (the goal binds). "Luck first, then farm the pet" takes
// G ÷ Luck XP/h of Brew + h_fish, strictly longer.
test('joint split: a goal and a pet share the time at the LP optimum, earlier than goal first then farm', () => {
  const slow = (name, type) => ({ type, activities: TIER_LEVELS.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) / 3 })) });
  const adJ = { brew: acts('brew', 'processing'), fish: slow('fish', 'gathering') };
  const mJ = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adJ });
  const ctxJ = { ad: adJ, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } } };
  const p = player({ brew: { xp: X(99) }, fish: { xp: X(99) }, luck: { xp: X(120) } }, ['pet:fish']);
  const G = 1e6;
  const tr = trackRates(initState(p, mJ), p, mJ, ctxJ);
  const LA = tr['skill:brew:t10:scrap'].luckXp, LB = tr['skill:fish:t10'].luckXp, fB = tr['skill:fish:t10'].xp.fish;
  assert.ok(LA > LB, LA + ' vs ' + LB);
  const hB = PET / fB, hA = (G - LB * hB) / LA;
  assert.ok(hA > 0);
  const splits = [];
  const r = simulate(mJ, p, empty, { ...ctxJ, goals: { luck: X(120) + G }, log: true }, { onSplit: (t, sh) => splits.push([t, sh]) });
  assert.ok(rel(r.partialFinishHours, hA + hB) < 1e-9, r.partialFinishHours + ' vs ' + (hA + hB));
  assert.ok(r.partialFinishHours < G / LA + hB - 1);
  // the split did it from t = 0, at the LP's shares: no auto-farm, and the pet and the goal land together
  assert.equal(splits[0][0], 0);
  assert.ok(rel(splits[0][1]['skill:fish:t10'], hB / (hA + hB)) < 1e-9 && rel(splits[0][1]['skill:brew:t10:scrap'], hA / (hA + hB)) < 1e-9, JSON.stringify(splits[0]));
  assert.equal(autoStarts(r).length, 0);
  assert.ok(rel(ownAt(r, 'pet:fish'), hA + hB) < 1e-9);
});

test('the expected finish of that plan held fixed: E[max(goal, the pet\'s arrival)] in time on its XP path (hand value)', () => {
  // The same run: Brew to X(5) + 11.065M XP, its pet rolled by every XP of it at 1 / 10M. Held fixed, the pet has
  // arrived by t with probability 1 − e^{−x(t)/10M}, x(t) the Brew XP gained, and the goal (G) is certain at tDet.
  // E = tDet + ∫_tDet^T e^{−x(t)/10M} dt + e^{−x(T)/10M} × 10M / xEnd: past T the pet is farmed on the fastest Brew
  // track that needs no raws, at xEnd Brew XP an hour: the plan's last level WITHOUT the pet and its log entry (Task
  // AR fix 1, item 4: a farm is not priced with the effect of the entry it waits for). x(t) is linear between the
  // run's events (levels, the pet's event, the end), where a stretch from x0 to x1 XP in Δt hours gives
  // 10M (e^{−x0/10M} − e^{−x1/10M}) Δt / (x1 − x0).
  const p = player({ brew: { xp: X(5) } }, ['pet:brew']);
  const G = 5e6, need = G + PET * Math.exp(-G / PET);
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(5) + G }, log: true });
  const T = r.partialFinishHours;
  // the XP path's corners: the levels (at their XP), the pet's event (10M) and the end
  const pts = [[0, 0]];
  for (const e of r.timeline) {
    if (e.kind === 'level' && e.detail.skill === 'brew') pts.push([e.t, X(e.detail.level) - X(5)]);
    else if (e.kind === 'own' && e.detail.key === 'pet:brew') pts.push([e.t, PET]);
  }
  pts.push([T, need]);
  pts.sort((a, b) => a[0] - b[0]);
  let tDet = null, want = 0;
  for (let i = 1; i < pts.length; i++) {
    const [t0, x0] = pts[i - 1], [t1, x1] = pts[i];
    if (!(x1 > x0)) continue;
    const per = (t1 - t0) / (x1 - x0), from = Math.max(x0, G);
    if (tDet === null && x1 >= G) tDet = t0 + (G - x0) * per;
    if (x1 > from) want += PET * (Math.exp(-from / PET) - Math.exp(-x1 / PET)) * per;
  }
  const pEnd = { ...p, skills: { brew: { xp: X(5) + need } } };
  const trEnd = trackRates(initState(pEnd, m), pEnd, m, ctx0);
  const xEnd = Math.max(...Object.values(trEnd).filter(t => t.known && !(t.src && t.src.uses)).map(t => t.xp.brew || 0));
  want += tDet + Math.exp(-need / PET) * PET / xEnd;
  const e = r.expected;
  assert.ok(rel(e.certainHours, tDet) < 1e-9, e.certainHours + ' vs ' + tDet);
  assert.ok(rel(e.hours, want) < 1e-9, e.hours + ' vs ' + want);
  assert.ok(e.lo <= want && want <= e.hi);
  assert.ok(rel(e.pAllByEnd, 1 - Math.exp(-need / PET)) < 1e-9);
  assert.equal(r.expectedPartialFinishHours, e.hours);
  // Ruling AT: XP past the 500M cap still rolls, so no entry can be missed for good and no such chance is reported
  assert.ok(!('neverProbability' in e));
});
