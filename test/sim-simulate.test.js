import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates } from '../src/core/sim/rates.js';
import { dropRates } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';
import { luckChanceFor, collectionLuckXp } from '../src/core/rules.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-brew.json', import.meta.url)));
const cfx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);

// A small synthetic skill: one activity per tier at the game's tier levels, XP rising ×√2 per tier (as the data does).
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const acts = (name, type) => ({ type, activities: TIER_LEVELS.map((level, tier) => ({ id: name + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) });
const ad = { brew: acts('brew', 'processing'), fish: acts('fish', 'gathering') };
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
const base = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368 };
const player = skills => ({ ...base, skills });
const empty = { detours: [], levers: [] };
const ctx0 = { ad, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } } };

test('one skilling skill, constant chance: matches hoursToMax within 0.5%', () => {
  const p = player({ brew: { xp: X(5) } });
  const goal = X(45);
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: goal } });
  const pp = toPlayer(initState(p, m), p);
  const c = luckChanceFor(pp, 0, false, 'brew', m.items);
  const h = m.valuation.hoursToMax(pp, ad, { brew: goal }).per.brew / ((1 + c) / (1 - c / 2));
  assert.ok(h > 0 && isFinite(h));
  assert.ok(Math.abs(r.finishHours - h) / h < 0.005, r.finishHours + ' vs ' + h);
  assert.deepEqual(r.blocking, []);
  assert.ok(r.unknown.every(u => u.startsWith('unmodelled:')), JSON.stringify(r.unknown));
});

test('luck binds: finish equals luck need ÷ luck rate when the other skills finish first', () => {
  // Brew at 99 has a constant rate; Luck stays inside level 50 (no luck-chance change) and no drop lands first.
  const p = player({ brew: { xp: 50e6 + 5 }, luck: { xp: X(50) } });
  const need = 10000;
  assert.ok(X(51) - X(50) > need);
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctx0)['skill:brew'];
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: 50e6 + 5 + 1000, luck: X(50) + need } });
  assert.ok(1000 / t.xp.brew < need / t.luckXp, 'brew finishes first');
  assert.ok(rel(r.finishHours, need / t.luckXp) < 1e-9, r.finishHours + ' vs ' + need / t.luckXp);
  assert.ok(r.timeline.some(e => e.kind === 'goal' && e.detail.skill === 'brew' && e.t < r.finishHours));
});

test('unknown fortify rate gives finishHours null and names it', () => {
  const p = player({ brew: { xp: X(5) }, fortify: { xp: 0 } });
  const ctx = { ...ctx0, goals: { brew: X(20), fortify: 1000 } };
  const r = simulate(m, p, { detours: [], levers: [] }, { ...ctx, measured: {} });
  assert.equal(r.finishHours, null);
  assert.ok(r.unknown.some(u => u.startsWith('fortify')), JSON.stringify(r.unknown));
  assert.ok(r.unknown.includes('fortify: record one Fortress run'));
  // with the run measured, the same goals finish
  const r2 = simulate(m, p, empty, ctx);
  assert.ok(r2.finishHours > 0, JSON.stringify(r2.unknown));
});

test('a skill with no activity data stays unknown', () => {
  const p = player({ brew: { xp: X(5) }, vigor: { xp: 0 } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(10), vigor: 1000 } });
  assert.equal(r.finishHours, null);
  assert.ok(r.unknown.includes('vigor: no activity data'), JSON.stringify(r.unknown));
});

test('level-1 account terminates under maxSteps', () => {
  const fresh = player({ brew: { xp: 0 }, fish: { xp: 0 }, luck: { xp: 0 }, fortify: { xp: 0 } });
  const ctxAllMeasured = { ...ctx0, goals: { brew: X(99), fish: X(99), fortify: X(60), luck: X(40) } };
  const r = simulate(m, fresh, empty, ctxAllMeasured);
  assert.ok(r.steps < 20000, 'steps ' + r.steps);
  assert.ok(r.finishHours > 0, JSON.stringify(r.unknown));
  // every level of every goal skill shows up once
  for (const s of ['brew', 'fish']) assert.equal(r.timeline.filter(e => e.kind === 'level' && e.detail.skill === s).length, 98, s);
});

test('daily items arrive every 24 h', () => {
  const p = player({ brew: { xp: X(5) } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(70) } });
  assert.ok(r.finishHours > 72);
  const days = r.timeline.filter(e => e.kind === 'daily' && e.t <= 72);
  assert.equal(days.length, 3);
  assert.deepEqual(days.map(e => e.t), [24, 48, 72]);
});

test('a lucky stamp adds one lucky task of Luck XP each day; seal and writ are reported unmodelled', () => {
  const skills = { brew: { xp: 50e6 + 5 }, luck: { xp: X(50) } };
  const goals = { luck: X(50) + 30000 };
  const plain = simulate(m, player(skills), empty, { ...ctx0, goals });
  const p = { ...player(skills), unlocks: { luckyStamps: { lucky_stamp: true }, bountySeals: { bounty_seal: true }, mastersWrits: { masters_writ: true } } };
  const r = simulate(m, p, empty, { ...ctx0, goals });
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctx0)['skill:brew'];
  assert.ok(t.src.taskLuckXp > 0);
  const day1 = r.timeline.find(e => e.kind === 'daily');
  assert.equal(day1.detail.luckyStamp.track, 'skill:brew');
  assert.ok(rel(day1.detail.luckyStamp.luckXp, t.src.taskLuckXp) < 1e-12);
  assert.ok(r.finishHours < plain.finishHours);
  assert.ok(r.unknown.includes('unmodelled: bounty seal'));
  assert.ok(r.unknown.includes("unmodelled: master's writ"));
  assert.ok(r.finishHours !== null);
});

test('a pet arrives when its chance reaches one half, and its log entry pays Luck XP', () => {
  // Luck sits early in level 99 so its chance (and the brew rate) stays constant until the pet lands
  const p = player({ brew: { xp: 50e6 + 5 }, luck: { xp: X(99) + 1 } });
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctx0)['skill:brew'];
  // only brew trains: pet chance per hour = brew XP per hour ÷ 10M
  const tPet = Math.LN2 * 1e7 / t.xp.brew;
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: 50e6 + 5 + t.xp.brew * tPet * 1.5 } });
  const pet = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'pet:brew');
  assert.ok(pet, 'pet event');
  assert.ok(rel(pet.t, tPet) < 1e-9, pet.t + ' vs ' + tPet);
  assert.equal(pet.detail.logCount, 74);
  assert.ok(!r.timeline.some(e => e.kind === 'level' && e.t < pet.t));
  assert.equal(pet.detail.luckXp, collectionLuckXp(99));
});

test('dropRates: pets, shiny pets, the all-skills pet and lucky tools scale with XP gained', () => {
  const items = {
    brew_lucky: { unlockType: 'tool', lucky: true, unlockSkill: 'brew' },
    brew_shiny_lucky: { unlockType: 'tool', lucky: true, shiny: true, unlockSkill: 'brew' },
    lantern_lucky: { unlockType: 'tool', lucky: true, unlockSkill: 'all_skills' },
    lantern_shiny_lucky: { unlockType: 'tool', lucky: true, shiny: true, unlockSkill: 'all_skills' },
  };
  const mI = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const p = player({ brew: { xp: X(40) }, fish: { xp: X(40) }, luck: { xp: X(10) } });
  const st = initState(p, mI);
  const tracks = { a: { known: true, xp: { brew: 1000 }, luckXp: 20 }, b: { known: true, xp: { fish: 3000 }, luckXp: 60 } };
  const d = Object.fromEntries(dropRates(st, p, mI, { a: 0.25, b: 0.75 }, tracks).map(x => [x.key, x.perHour]));
  const brew = 250, fish = 2250, luck = 5 + 45, all = brew + fish + luck;
  const near = (k, v) => assert.ok(rel(d[k], v) < 1e-12, k + ' ' + d[k] + ' vs ' + v);
  near('pet:brew', brew / 1e7); near('shiny:brew', brew / 5e7);
  near('pet:fish', fish / 1e7); near('pet:luck', luck / 1e7);
  near('pet:allSkills', all / 1e8); near('shiny:allSkills', all / 5e8);
  near('tools:brew_lucky', brew / 1e6); near('tools:brew_shiny_lucky', brew / 5e6);
  near('tools:lantern_lucky', all / 1e7); near('tools:lantern_shiny_lucky', all / 5e7);
  // owned things drop out
  st.own['pet:brew'] = 1;
  assert.ok(!dropRates(st, p, mI, { a: 0.25, b: 0.75 }, tracks).some(x => x.key === 'pet:brew'));
});

test('dropRates: monster rares per kill, dungeon rares per run, Fortress rares unknown', () => {
  const tracks = {
    'combat:magic': { known: true, xp: { slay: 10 }, luckXp: 0, src: { kind: 'fight', taskId: 'feeble_acid_slime', killsPerHour: 120, rollsPerKill: 1.02 } },
    'delve:feeble': { known: true, xp: { delve: 100 }, luckXp: 0, src: { kind: 'raid', raidId: 'feeble', runsPerHour: 12, rares: [{ itemId: 'x', p: 0.01 }] } },
    fortify: { known: true, xp: { fortify: 50 }, luckXp: 0 },
  };
  const mC = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: {}, xpTable });
  const p = player({ slay: { xp: 0 } });
  const st = initState(p, mC);
  const notes = [];
  const d = Object.fromEntries(dropRates(st, p, mC, { 'combat:magic': 0.5, 'delve:feeble': 0.25, fortify: 0.25 }, tracks, { notes }).map(x => [x.key, x.perHour]));
  const enc = cfx.encounters.find(e => e.taskId === 'feeble_acid_slime');
  assert.ok((enc.rareDrops || []).length > 0);
  for (const r of enc.rareDrops) assert.ok(rel(d['log:feeble_acid_slime:' + r.itemId], 0.5 * 120 * 1.02 / r.oneInChance) < 1e-12, r.itemId);
  assert.ok(rel(d['log:raid_feeble:x'], 0.25 * 12 * 0.01) < 1e-12);
  assert.ok(notes.some(n => n.startsWith('fortress rares')), JSON.stringify(notes));
});

test('smoke: the fixture account simulates fast', () => {
  const mF = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: fx.activitiesData });
  const ctx = { ad: fx.activitiesData, levers: { luck: 2 }, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } } };
  simulate(mF, fx.player, empty, ctx); // warm-up (JIT)
  const t0 = performance.now();
  const r = simulate(mF, fx.player, empty, ctx);
  const ms = performance.now() - t0;
  console.log('# fixture-brew, default goals: steps ' + r.steps + ', ' + ms.toFixed(1) + ' ms, finish ' + r.finishHours + ', unknown ' + JSON.stringify(r.unknown));
  // vigor has no activity data and Alms has no gold source in this fixture, so the finish is unknown
  assert.equal(r.finishHours, null);
  assert.ok(r.unknown.includes('vigor: no activity data'));
  assert.ok(r.steps < 20000);
});

test('a farm detour puts all time on the track that drops the target until it is owned', () => {
  const p = player({ brew: { xp: 50e6 + 5 }, fish: { xp: 50e6 + 5 }, luck: { xp: X(99) + 1 } });
  const st = initState(p, m);
  const tr = trackRates(st, p, m, ctx0);
  const tPet = Math.LN2 * 1e7 / tr['skill:brew'].xp.brew;
  const goals = { fish: 50e6 + 5 + 1000 };
  const plain = simulate(m, p, empty, { ...ctx0, goals });
  const r = simulate(m, p, { detours: [{ id: 'd1', kind: 'farm', target: 'pet:brew', at: 0 }], levers: [] }, { ...ctx0, goals });
  const start = r.timeline.find(e => e.kind === 'detour' && !e.detail.end);
  assert.equal(start.detail.track, 'skill:brew');
  const pet = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'pet:brew');
  assert.ok(rel(pet.t, tPet) < 1e-9, pet.t + ' vs ' + tPet);
  assert.ok(r.timeline.some(e => e.kind === 'detour' && e.detail.end && e.t === pet.t));
  assert.ok(r.finishHours > tPet && r.finishHours < tPet + plain.finishHours * 1.01, r.finishHours + ' ' + plain.finishHours);
});

test('a quest detour makes the finish unknown (quest time is not in the game data)', () => {
  const p = player({ brew: { xp: X(5) } });
  const r = simulate(m, p, { detours: [{ id: 'q', kind: 'quest', target: 'some_quest', at: 1 }], levers: [] }, { ...ctx0, goals: { brew: X(20) } });
  assert.equal(r.finishHours, null);
  assert.ok(r.blocking.includes('quest some_quest: quest time not in the game data'));
});

test('a lever phase changes the rates from its time on', () => {
  const p = player({ brew: { xp: 50e6 + 5 }, luck: { xp: X(50) } });
  const goals = { luck: X(50) + 20000 };
  const plain = simulate(m, p, empty, { ...ctx0, goals });
  const r = simulate(m, p, { detours: [], levers: [{ at: 1, levers: { luck: 5 } }] }, { ...ctx0, goals });
  const ev = r.timeline.find(e => e.kind === 'levers');
  assert.equal(ev.t, 1);
  assert.ok(r.finishHours < plain.finishHours, r.finishHours + ' vs ' + plain.finishHours);
});

test('an allocation error comes back as a blocking error, not a throw', () => {
  const p = player({ brew: { xp: X(5) } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: NaN } });
  assert.equal(r.finishHours, null);
  assert.ok(r.unknown.some(u => u.startsWith('error: ')), JSON.stringify(r.unknown));
});
