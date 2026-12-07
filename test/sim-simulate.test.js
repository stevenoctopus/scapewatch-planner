import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates } from '../src/core/sim/rates.js';
import { dropRates, UNPRICED } from '../src/core/sim/drops.js';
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

// Skill XP per hour with lucky tasks (fix round 1): skilling.taskRates for a normal and a lucky task of the best
// activity (default size; the rate doesn't depend on it), mixed by the lucky chance c per task.
// Brew has no Farm here and no raws in the bank, so it runs on Scrap (Task 7i, Ruling AF): the task with no input.
function luckyMix(mm, pp, skill, best, c) {
  const scrap = skill === 'brew';
  const task = { skill, activityId: best.activity.id, quantity: 60, ...(scrap ? { type: 'processing' } : {}) };
  const opt = { req: best.activity.level || 1, successXP: best.activity.successXP, ...(scrap ? { haveInputs: 0 } : {}) };
  const n = mm.skilling.taskRates(pp, task, opt), l = mm.skilling.taskRates(pp, { ...task, lucky: true }, opt);
  return 3600 * ((1 - c) * n.xp + c * l.xp) / ((1 - c) * n.seconds + c * l.seconds);
}
// Fix round 1: was "matches hoursToMax within 0.5%". hoursToMax counts no fail XP and the old half-time lucky task;
// the track now uses the game's task figures, so the finish is the sum over levels of the XP per level ÷ that rate.
test('one skilling skill, constant chance: the finish is the sum over levels of the lucky-mixed task rate', () => {
  const p = player({ brew: { xp: X(5) } });
  const goal = X(45);
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: goal } });
  let h = 0;
  for (let l = 5; l < 45; l++) {
    const pl = player({ brew: { xp: X(l), level: l } });
    const pp = toPlayer(initState(pl, m), pl);
    const c = luckChanceFor(pp, 0, false, 'brew', m.items);
    h += (X(l + 1) - X(l)) / luckyMix(m, pp, 'brew', m.valuation.bestActivityAt(pp, 'brew', l, ad), c);
  }
  assert.ok(h > 0 && isFinite(h));
  assert.ok(Math.abs(r.finishHours - h) / h < 1e-9, r.finishHours + ' vs ' + h);
  // within a few % of the old hoursToMax figure (fail XP and the faster lucky task are the difference), doubled: Scrap
  // pays half XP, hoursToMax assumes the inputs
  const pp0 = toPlayer(initState(p, m), p);
  const c0 = luckChanceFor(pp0, 0, false, 'brew', m.items);
  const old = 2 * m.valuation.hoursToMax(pp0, ad, { brew: goal }).per.brew / ((1 + c0) / (1 - c0 / 2));
  assert.ok(Math.abs(r.finishHours - old) / old < 0.05, r.finishHours + ' vs ' + old);
  assert.deepEqual(r.blocking, []);
  assert.ok(r.unknown.every(u => u.startsWith('unmodelled:')), JSON.stringify(r.unknown));
});

test('luck binds: finish equals luck need ÷ luck rate when the other skills finish first', () => {
  // Brew at 99 has a constant rate; Luck stays inside level 50 (no luck-chance change) and no drop lands first.
  const p = player({ brew: { xp: 50e6 + 5 }, luck: { xp: X(50) } });
  const need = 10000;
  assert.ok(X(51) - X(50) > need);
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctx0)['skill:brew:t10:scrap'];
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
  // Task 7a: the fortify track comes from the Fortress run model, which needs the lobby seen once
  assert.ok(r.unknown.includes('fortify: open the Fortress lobby once'));
  assert.ok(r.blocking.includes('fortify: open the Fortress lobby once'), JSON.stringify(r.blocking));
  assert.equal(r.partialFinishHours, null);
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
  const p = { ...player({ brew: { xp: X(5) } }), unlocks: { bountySeals: { bounty_seal: true } } };
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(70) } });
  assert.ok(r.finishHours > 72);
  const days = r.timeline.filter(e => e.kind === 'daily' && e.t <= 72);
  assert.equal(days.length, 3);
  assert.deepEqual(days.map(e => e.t), [24, 48, 72]);
  // with no daily item owned a reset does nothing and is not on the timeline
  const plain = simulate(m, player({ brew: { xp: X(5) } }), empty, { ...ctx0, goals: { brew: X(70) } });
  assert.ok(plain.finishHours > 72);
  assert.ok(!plain.timeline.some(e => e.kind === 'daily'));
});

test('a lucky stamp adds one lucky task of Luck XP each day; seal and writ are reported unmodelled', () => {
  const skills = { brew: { xp: 50e6 + 5 }, luck: { xp: X(50) } };
  const goals = { luck: X(50) + 300000 };
  const plain = simulate(m, player(skills), empty, { ...ctx0, goals });
  const p = { ...player(skills), unlocks: { luckyStamps: { lucky_stamp: true }, bountySeals: { bounty_seal: true }, mastersWrits: { masters_writ: true } } };
  const r = simulate(m, p, empty, { ...ctx0, goals });
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctx0)['skill:brew:t10:scrap'];
  assert.ok(t.src.taskLuckXp > 0);
  const day1 = r.timeline.find(e => e.kind === 'daily');
  assert.equal(day1.detail.luckyStamp.track, 'skill:brew:t10:scrap');
  assert.ok(rel(day1.detail.luckyStamp.luckXp, t.src.taskLuckXp) < 1e-12);
  assert.ok(r.finishHours < plain.finishHours);
  assert.ok(r.unknown.includes('unmodelled: bounty seal'));
  assert.ok(r.unknown.includes("unmodelled: master's writ"));
  assert.ok(r.finishHours !== null);
});

test('a pet arrives at its expected XP (the first of pet and shiny, Ruling AR), and its log entry pays Luck XP', () => {
  // Luck sits early in level 99 so its chance (and the brew rate) stays constant until the pet lands
  const p = player({ brew: { xp: 50e6 + 5 }, luck: { xp: X(99) + 1 } });
  const st = initState(p, m);
  const t = trackRates(st, p, m, ctx0)['skill:brew:t10:scrap'];
  // only brew trains: the pet (÷ 10M) and the shiny (÷ 50M) roll in parallel on Brew XP, so the first of them, the
  // pet's event, is expected after 1 / (1/10M + 1/50M) XP (was ln 2 × 10M before Ruling AR)
  const FIRST = 1 / (1 / 1e7 + 1 / 5e7);
  const tPet = FIRST / t.xp.brew;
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
  near('tools:brew_lucky', brew / 1e6);
  // a shiny skill lucky tool: 1 tool drop in 5 is shiny (changelog v0.9.46 "plus 1/5 shiny on a successful drop";
  // v0.9.56 "1 in 1,000,000 XP per skill"), so skill XP ÷ 5M
  near('tools:brew_shiny_lucky', brew / 5e6);
  near('tools:lantern_lucky', all / 1e7); near('tools:lantern_shiny_lucky', all / 5e7);
  // owned things drop out
  st.own['pet:brew'] = 1;
  assert.ok(!dropRates(st, p, mI, { a: 0.25, b: 0.75 }, tracks).some(x => x.key === 'pet:brew'));
});

test('dropRates: monster rares per kill, dungeon rares per run, Fortress rares unknown', () => {
  const tracks = {
    'combat:magic:strength': { known: true, xp: { slay: 10 }, luckXp: 0, src: { kind: 'fight', taskId: 'feeble_acid_slime', killsPerHour: 120, rollsPerKill: 1.02 } },
    'delve:feeble': { known: true, xp: { delve: 100 }, luckXp: 0, src: { kind: 'raid', raidId: 'feeble', runsPerHour: 12, rares: [{ itemId: 'x', p: 0.01 }] } },
    fortify: { known: true, xp: { fortify: 50 }, luckXp: 0 },
  };
  const mC = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: {}, xpTable });
  const p = player({ slay: { xp: 0 } });
  const st = initState(p, mC);
  const notes = [];
  const d = Object.fromEntries(dropRates(st, p, mC, { 'combat:magic:strength': 0.5, 'delve:feeble': 0.25, fortify: 0.25 }, tracks, { notes }).map(x => [x.key, x.perHour]));
  const enc = cfx.encounters.find(e => e.taskId === 'feeble_acid_slime');
  assert.ok((enc.rareDrops || []).length > 0);
  for (const r of enc.rareDrops) assert.ok(rel(d['log:feeble_acid_slime:' + r.itemId], 0.5 * 120 * 1.02 / r.oneInChance) < 1e-12, r.itemId);
  assert.ok(rel(d['log:raid_feeble:x'], 0.25 * 12 * 0.01) < 1e-12);
  assert.ok(notes.includes(UNPRICED.fortress), JSON.stringify(notes));
});

test('dropRates counts XP only in skills on the account; a skill at the 500M cap still rolls (Ruling AT)', () => {
  const p = player({ brew: { xp: 500e6 }, fish: { xp: X(40) }, luck: { xp: X(10) } });
  const st = initState(p, m);
  const tracks = {
    a: { known: true, xp: { brew: 1000 }, luckXp: 20, src: { kind: 'skill', skill: 'brew' } },
    b: { known: true, xp: { fish: 3000, cook: 500 }, luckXp: 60, src: { kind: 'skill', skill: 'fish' } },
  };
  const d = Object.fromEntries(dropRates(st, p, m, { a: 0.5, b: 0.5 }, tracks).map(x => [x.key, x.perHour]));
  // brew is at the cap: its XP total stands still, but each action's XP still rolls its pets and the all-skills
  // ones (Ruling AT, the owner: "you always gain xp"); cook is not on the account
  assert.ok(rel(d['pet:brew'], 500 / 1e7) < 1e-12);
  assert.equal(d['pet:cook'], undefined);
  assert.ok(rel(d['pet:luck'], 40 / 1e7) < 1e-12);
  assert.ok(rel(d['pet:allSkills'], (500 + 1500 + 40) / 1e8) < 1e-12);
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
  // default goals: the whole log is required, so its unpriced sections block and are listed
  // (the chest section is priced since Task 7f: no longer an unpriced section)
  assert.ok(r.excluded.includes(UNPRICED.fortress) && r.excluded.includes(UNPRICED.firsts) && UNPRICED.chest === undefined, JSON.stringify(r.excluded));
  assert.ok(r.excluded.every(e => r.blocking.includes(e)));
  assert.equal(r.partialFinishHours, null); // vigor blocks too
  assert.ok(r.timeline.filter(e => e.kind === 'daily').length === 0, 'no daily item, no daily entries');
  assert.ok(r.steps < 20000);
});

test('a farm detour puts all time on the track that drops the target until it is owned', () => {
  const p = player({ brew: { xp: 50e6 + 5 }, fish: { xp: 50e6 + 5 }, luck: { xp: X(99) + 1 } });
  const st = initState(p, m);
  const tr = trackRates(st, p, m, ctx0);
  const tPet = 1 / (1 / 1e7 + 1 / 5e7) / tr['skill:brew:t10:scrap'].xp.brew; // the first of pet and shiny (Ruling AR)
  const goals = { fish: 50e6 + 5 + 1000 };
  const plain = simulate(m, p, empty, { ...ctx0, goals });
  const r = simulate(m, p, { detours: [{ id: 'd1', kind: 'farm', target: 'pet:brew', at: 0 }], levers: [] }, { ...ctx0, goals });
  const start = r.timeline.find(e => e.kind === 'detour' && !e.detail.end);
  assert.equal(start.detail.track, 'skill:brew:t10:scrap');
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

test('ruling J: unpriced log sections block, partialFinishHours is the finish of everything priced', () => {
  const items = { brew_shiny_lucky: { unlockType: 'tool', lucky: true, shiny: true, unlockSkill: 'brew' } };
  const mI = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const p = player({ brew: { xp: X(5) } });
  const goals = { brew: X(30) };
  const plain = simulate(mI, p, empty, { ...ctx0, goals });
  assert.ok(plain.finishHours > 0);
  assert.deepEqual(plain.excluded, []);
  const r = simulate(mI, p, empty, { ...ctx0, goals, log: true });
  assert.equal(r.finishHours, null);
  // Task 7c (was: partialFinishHours = plain.finishHours): the priced entries missing (Brew's pets, the all-skills
  // pets, the shiny lucky tool) now gate it too, so it is when the last of them arrives, after the goal
  const gated = ['pet:brew', 'shiny:brew', 'pet:allSkills', 'tools:brew_shiny_lucky'];
  const owns = gated.map(k => r.timeline.find(e => e.kind === 'own' && e.detail.key === k).t);
  assert.ok(r.partialFinishHours > plain.finishHours);
  assert.ok(r.partialFinishHours >= Math.max(...owns));
  // Task AR: the all-skills pets roll in parallel on all XP; both are expected after 100M + 500M − 1/(1/100M + 1/500M)
  // = 516.7M XP, more than the one skill here has room for under its 500M cap. Ruling AT: XP past the cap still
  // rolls, so the shiny one comes after the cap, at 516.7M XP of actions (before the ruling it was unreachable, named
  // and excluded), and that is the partial finish.
  const noShiny = 'log shiny:allSkills: no known track drops it';
  assert.ok(!r.excluded.includes(noShiny), JSON.stringify(r.excluded));
  const tCapBrew = r.timeline.find(e => e.kind === 'cap' && e.detail.skill === 'brew').t;
  const tShiny = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'shiny:allSkills').t;
  assert.ok(tShiny > tCapBrew);
  assert.equal(r.partialFinishHours, tShiny);
  // (Task 7f: the chest section is priced, no longer among them)
  // (Task 7g: almanacs, relics and telescopes are priced, no longer unpriced sections)
  for (const k of ['fortress', 'chaos', 'quests', 'firsts']) assert.ok(r.excluded.includes(UNPRICED[k]), k);
  assert.ok(UNPRICED.almanacs === undefined && UNPRICED.relics === undefined && !r.excluded.some(e => /almanac|relic/i.test(e)), JSON.stringify(r.excluded));
  assert.ok(!('chest' in UNPRICED) && !r.excluded.some(e => /chest/i.test(e)), JSON.stringify(r.excluded));
  // shiny skill lucky tools are priced (skill XP ÷ 5M): never an unpriced section
  assert.equal(UNPRICED.shinyTools, undefined);
  assert.ok(!r.excluded.some(e => /shiny/.test(e) && e !== noShiny), JSON.stringify(r.excluded));
  assert.deepEqual([...r.blocking].sort(), [...r.excluded].sort());
  // a full log leaves nothing unpriced, the shiny tool still missing included
  const full = { ...p, collectionsCount: 2368 };
  const r2 = simulate(mI, full, empty, { ...ctx0, goals, log: true });
  assert.deepEqual(r2.excluded, []);
  assert.ok(r2.finishHours > 0 && r2.partialFinishHours === r2.finishHours);
});

test('ruling X: donated gold is Alms XP and rolls the Alms pet like any XP gain', () => {
  // 9M gold donated at t=0 is 9M+ Alms XP, past the 8.33M XP at which the first of the Alms pet (÷ 10M) and its shiny
  // (÷ 50M) is expected (1 / (1/10M + 1/50M), Ruling AR): the pet is owned at once
  const p = { ...player({ alms: { xp: 0 } }), gold: 9e6 };
  const r = simulate(m, p, empty, { ...ctx0, goals: { alms: 1e6 } });
  const don = r.timeline.find(e => e.kind === 'donate');
  assert.ok(don && don.detail.xp >= 9e6);
  assert.equal(r.finishHours, 0);
  const own = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'pet:alms');
  assert.ok(own && own.t === 0, 'the pet from the donation');
  // the shiny (÷ 50M) and the all-skills pets (÷ 100M) roll too, but stay short of their expected XP
  assert.ok(!r.timeline.some(e => e.kind === 'own' && /^(shiny:alms|pet:allSkills|shiny:allSkills)$/.test(e.detail.key)));
  assert.ok(!r.unknown.some(u => /XP lumps/.test(u)), JSON.stringify(r.unknown));
  assert.ok(r.unknown.includes('unmodelled: Alms Path reward effects (lamps, crystals, chests)'));
});

test('ruling L: 500M cap per skill', () => {
  // a goal above the cap is a blocking error
  const p = player({ brew: { xp: X(5) } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: 900e6 } });
  assert.equal(r.finishHours, null);
  assert.equal(r.partialFinishHours, null);
  assert.ok(r.blocking.includes('error: goal above the 500M cap for brew'), JSON.stringify(r.blocking));

  // near the cap: a cap event when it is reached; the XP total stops there
  const near = player({ brew: { xp: 500e6 - 1e5 }, luck: { xp: X(99) + 1 } });
  const t = trackRates(initState(near, m), near, m, ctx0)['skill:brew:t10:scrap'];
  const tCap = 1e5 / t.xp.brew;
  const r1 = simulate(m, near, empty, { ...ctx0, goals: { brew: 500e6 } });
  const cap = r1.timeline.find(e => e.kind === 'cap');
  assert.deepEqual(cap.detail, { skill: 'brew' });
  assert.ok(rel(cap.t, tCap) < 1e-9 && rel(r1.finishHours, tCap) < 1e-9, cap.t + ' vs ' + tCap);
  assert.ok(!r1.unknown.some(u => u.includes('capped skill')), JSON.stringify(r1.unknown));
  // farming the brew pet (Ruling AT): past the cap each action's XP still rolls it, so the farm goes on through the
  // cap and ends when the first of the pet (÷ 10M) and its shiny (÷ 50M) is expected, after 8.33M XP of actions at
  // the track's rate (the level stands still at 120 from the start: one rate)
  const r2 = simulate(m, near, { detours: [{ id: 'd', kind: 'farm', target: 'pet:brew', at: 0 }], levers: [] }, { ...ctx0, goals: { luck: X(99) + 1 + 1e6 } });
  assert.ok(!r2.blocking.some(b => /no known track drops it/.test(b)), JSON.stringify(r2.blocking));
  const cap2 = r2.timeline.find(e => e.kind === 'cap' && e.detail.skill === 'brew');
  assert.ok(rel(cap2.t, tCap) < 1e-9, cap2.t + ' vs ' + tCap);
  const own2 = r2.timeline.find(e => e.kind === 'own' && e.detail.key === 'pet:brew');
  const first = 1 / (1 / 1e7 + 1 / 5e7);
  assert.ok(own2 && rel(own2.t, first / t.xp.brew) < 1e-9, (own2 && own2.t) + ' vs ' + first / t.xp.brew);
  const end = r2.timeline.find(e => e.kind === 'detour' && e.detail.end);
  assert.equal(end.t, own2.t);
});

test('Ruling AT: a skill at the 500M cap still rolls its pet, from track XP and from XP lumps', () => {
  // Brew at the cap, its pet missing (the shiny owned), the log required: the pet is expected after 10M XP of Brew
  // actions at the track's rate. Before the ruling XP past the cap rolled nothing and the entry blocked.
  const o = { normal: 1, shiny: 1 };
  const pets = { brew: { normal: 0, shiny: 1 }, allSkills: o, luck: o, alms: o };
  const p = { ...base, pets, skills: { brew: { xp: 500e6 }, luck: { xp: 500e6 } } };
  const t = trackRates(initState(p, m), p, m, ctx0)['skill:brew:t10:scrap'];
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: 500e6 }, log: true });
  const own = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'pet:brew');
  assert.ok(own && rel(own.t, 1e7 / t.xp.brew) < 1e-9, (own && own.t) + ' vs ' + 1e7 / t.xp.brew);
  assert.ok(rel(r.partialFinishHours, 1e7 / t.xp.brew) < 1e-9);
  assert.ok(!r.blocking.some(b => /no known track drops it|cap/.test(b)), JSON.stringify(r.blocking));
  // the XP total stays at the cap
  assert.ok(!r.timeline.some(e => e.kind === 'level'));
  // the plan held fixed, then farmed out: one entry at a constant rate to T = 10M / x, missing at T with chance 1/e
  // and then farmed at the same rate (the farm is priced without the pet it waits for and without its log entry), so
  // the expected finish is the entry's true mean, 10M / x: the row time. With the end state's own rate (the pet
  // owned, one more log entry) the number would come out UNDER that true mean, which no policy can reach.
  assert.ok(rel(r.expected.hours, 1e7 / t.xp.brew) < 1e-9, String(r.expected.hours));
  const pe = { ...p, pets: { ...pets, brew: o }, collectionsCount: p.collectionsCount + 1 };
  assert.ok(trackRates(initState(pe, m), pe, m, ctx0)['skill:brew:t10:scrap'].xp.brew > t.xp.brew, 'the pet and its log entry speed Brew up');
  assert.ok(!('neverProbability' in r.expected));
  // a lump past the cap rolls in full: 9M gold donated at t = 0 with Alms at the cap is 9M+ Alms XP of exposure, past
  // the 8.33M at which the first of the Alms pet and its shiny is expected; the XP total does not move
  const pa = { ...base, pets: { ...pets, brew: o, alms: { normal: 0, shiny: 0 } }, skills: { alms: { xp: 500e6 }, brew: { xp: X(5) } }, gold: 9e6 };
  const ra = simulate(m, pa, empty, { ...ctx0, goals: { alms: 500e6 } });
  const don = ra.timeline.find(e => e.kind === 'donate');
  assert.equal(don.detail.xp, 0);
  const ownA = ra.timeline.find(e => e.kind === 'own' && e.detail.key === 'pet:alms');
  assert.ok(ownA && ownA.t === 0, 'the pet from the donation past the cap');
});

test('Ruling AT: an XP family whose E[max(goal, arrival)] lies past the cap is still one exact requirement', () => {
  // Brew 20M under the cap with the goal at the cap, its pet missing: E[max(G, arrival)] = G + 10M e^{−G/10M} =
  // 21.35M XP of actions, more than the 20M of room. The goal is met at the cap; the pet's event is at 21.35M XP of
  // exposure (not at 10M: the two share the hours, and the requirement is both). Level 120 throughout: one rate.
  const o = { normal: 1, shiny: 1 };
  const p = { ...base, pets: { brew: { normal: 0, shiny: 1 }, allSkills: o, luck: o, alms: o }, skills: { brew: { xp: 480e6 }, luck: { xp: 500e6 } } };
  const t = trackRates(initState(p, m), p, m, ctx0)['skill:brew:t10:scrap'];
  const G = 20e6, need = G + 1e7 * Math.exp(-G / 1e7);
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: 500e6 }, log: true });
  const goal = r.timeline.find(e => e.kind === 'goal' && e.detail.skill === 'brew');
  assert.ok(rel(goal.t, G / t.xp.brew) < 1e-9);
  const own = r.timeline.find(e => e.kind === 'own' && e.detail.key === 'pet:brew');
  assert.ok(own && rel(own.t, need / t.xp.brew) < 1e-9, (own && own.t) + ' vs ' + need / t.xp.brew);
  assert.ok(rel(r.partialFinishHours, need / t.xp.brew) < 1e-9);
});

test('ruling L: a capped skill keeps paying Luck XP from its lucky tasks', () => {
  const p = player({ brew: { xp: 500e6 }, luck: { xp: X(50) } });
  const t = trackRates(initState(p, m), p, m, ctx0)['skill:brew:t10:scrap'];
  assert.ok(t.luckXp > 0);
  const need = 2 * t.luckXp;
  const r = simulate(m, p, empty, { ...ctx0, goals: { luck: X(50) + need } });
  assert.ok(rel(r.finishHours, need / t.luckXp) < 1e-9, r.finishHours + ' vs ' + need / t.luckXp);
  // Luck itself at the cap stops Luck XP
  const pl = player({ brew: { xp: 500e6 }, luck: { xp: 500e6 } });
  const r2 = simulate(m, pl, empty, { ...ctx0, goals: { brew: 500e6 } });
  assert.equal(r2.finishHours, 0);
});

// --- 'train' detours (Task 6b) ---
// Fish and Vigor, both with activity data and goals; Vigor's level cuts every action (rules.vigorActionReduction), so
// Fish trains faster once Vigor is up. No Luck skill (no Luck XP), no pet reaches one half in these ranges.
const adV = { fish: acts('fish', 'gathering'), vigor: acts('vigor', 'gathering') };
const mV = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adV });
const ctxV = { ad: adV, levers: {}, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000 } }, goals: { fish: X(60), vigor: X(60) } };
const pV = player({ fish: { xp: X(1) }, vigor: { xp: X(1) } });
// XP per hour on skill `s` at Fish level f and Vigor level v, as valuation and rules give it (lucky tasks included)
function rateAt(s, f, v) {
  const pp = player({ fish: { xp: X(f), level: f }, vigor: { xp: X(v), level: v } });
  const c = luckChanceFor(pp, 0, false, s, mV.items);
  // the train takes the tier track with the most XP per hour (Task 7g2): the largest lucky-mixed rate over the tiers
  return Math.max(...adV[s].activities.filter(a => a.level <= (s === 'fish' ? f : v)).map(a => luckyMix(mV, pp, s, { activity: a }, c)));
}
// Vigor 1 → L on its own, then Fish 1 → F at Vigor L: a sum over levels
function vigorFirst(L, F) {
  let t = 0, tv = 0;
  for (let l = 1; l < L; l++) tv += (X(l + 1) - X(l)) / rateAt('vigor', 1, l);
  t = tv;
  for (let l = 1; l < F; l++) t += (X(l + 1) - X(l)) / rateAt('fish', l, L);
  return { t, tv };
}

test('a train detour: all time on the skill until the level, then the LP; finish equals the hand sum', () => {
  const pol = { detours: [{ id: 'v', kind: 'train', target: 'vigor', level: 60, at: 0 }], levers: [] };
  const r = simulate(mV, pV, pol, ctxV);
  const plain = simulate(mV, pV, empty, ctxV);
  assert.deepEqual(r.blocking, []);
  assert.ok(!r.timeline.some(e => e.kind === 'own'), 'no drop changes the rates here');
  const want = vigorFirst(60, 60);
  assert.ok(rel(r.finishHours, want.t) < 1e-9, r.finishHours + ' vs ' + want.t);
  const ds = r.timeline.filter(e => e.kind === 'detour');
  // Task 7g2: the train runs on Vigor's best tier track, switching tier (a timeline entry each) as levels unlock them
  const last = ds[ds.length - 1];
  assert.deepEqual(ds[0].detail, { id: 'v', kind: 'train', target: 'vigor', level: 60, track: 'skill:vigor:t0' });
  assert.deepEqual(last.detail, { id: 'v', kind: 'train', target: 'vigor', level: 60, end: true });
  const tiers = ds.slice(0, -1).map(e => e.detail.track);
  assert.ok(tiers.every(id => /^skill:vigor:t\d+$/.test(id)) && tiers.length > 1, JSON.stringify(tiers));
  assert.deepEqual(tiers.map(id => +id.split(':t')[1]), tiers.map(id => +id.split(':t')[1]).sort((a, b) => a - b), 'tiers rise');
  assert.equal(ds[0].t, 0);
  assert.ok(rel(last.t, want.tv) < 1e-9, last.t + ' vs ' + want.tv);
  // no Fish XP while Vigor trains
  assert.ok(!r.timeline.some(e => e.kind === 'level' && e.detail.skill === 'fish' && e.t < last.t));
  // rushing Vigor first beats the LP's parallel split (which ignores Vigor's future speed-up)
  assert.ok(r.finishHours < plain.finishHours - 0.5, r.finishHours + ' vs ' + plain.finishHours);
});

test('a train detour to a level below the goal hands back to the LP there', () => {
  const pol = { detours: [{ id: 'v', kind: 'train', target: 'vigor', level: 30, at: 0 }], levers: [] };
  const r = simulate(mV, pV, pol, ctxV);
  const end = r.timeline.find(e => e.kind === 'detour' && e.detail.end);
  let tv = 0;
  for (let l = 1; l < 30; l++) tv += (X(l + 1) - X(l)) / rateAt('vigor', 1, l);
  assert.ok(rel(end.t, tv) < 1e-9, end.t + ' vs ' + tv);
  // Fish levels only after the detour; the LP then trains both
  assert.ok(r.timeline.some(e => e.kind === 'level' && e.detail.skill === 'fish' && e.t > end.t));
  assert.ok(r.timeline.some(e => e.kind === 'level' && e.detail.skill === 'vigor' && e.detail.level === 31));
  assert.ok(r.finishHours > 0 && r.finishHours < simulate(mV, pV, empty, ctxV).finishHours);
});

test('a train detour past the goal ends at the goal; one already met is skipped', () => {
  const r = simulate(mV, pV, { detours: [{ id: 'v', kind: 'train', target: 'vigor', level: 99, at: 0 }], levers: [] }, ctxV);
  const r60 = simulate(mV, pV, { detours: [{ id: 'v', kind: 'train', target: 'vigor', level: 60, at: 0 }], levers: [] }, ctxV);
  assert.equal(r.finishHours, r60.finishHours);
  const pDone = player({ fish: { xp: X(1) }, vigor: { xp: X(60) } });
  const s = simulate(mV, pDone, { detours: [{ id: 'v', kind: 'train', target: 'vigor', level: 70, at: 0 }], levers: [] }, ctxV);
  assert.deepEqual(s.timeline.filter(e => e.kind === 'detour').map(e => e.detail), [{ id: 'v', kind: 'train', target: 'vigor', level: 70, skipped: true }]);
  assert.equal(s.finishHours, simulate(mV, pDone, empty, ctxV).finishHours);
});

test('a train detour that cannot run blocks with a note, as a farm detour does', () => {
  const pB = player({ fish: { xp: X(1) }, vigor: { xp: X(1) }, brew: { xp: X(1) }, alms: { xp: X(1) } });
  const cases = [
    [{ target: 'nope', level: 10 }, 'train nope: not a skill on the account'],
    [{ target: 'brew', level: 10 }, 'train brew: no known track trains it'], // brew has no activity data here
    [{ target: 'vigor', level: 10.5 }, 'train vigor: level 10.5 is not a whole number'],
    [{ target: 'alms', level: 10 }, 'train alms: Alms XP comes from donated gold, donated only when Alms is a goal or the log is required'],
  ];
  for (const [d, note] of cases) {
    const r = simulate(mV, pB, { detours: [{ id: 'd', kind: 'train', at: 0, ...d }], levers: [] }, ctxV);
    assert.equal(r.finishHours, null, note);
    assert.ok(r.blocking.includes(note), JSON.stringify(r.blocking));
    assert.ok(r.timeline.some(e => e.kind === 'detour' && e.detail.skipped), note);
  }
});

test('a detour coming due ends the running one (replaced)', () => {
  const pol = { detours: [{ id: 'a', kind: 'train', target: 'vigor', level: 60, at: 0 }, { id: 'b', kind: 'train', target: 'fish', level: 20, at: 1 }], levers: [] };
  const r = simulate(mV, pV, pol, ctxV);
  const ds = r.timeline.filter(e => e.kind === 'detour').map(e => ({ t: e.t, ...e.detail }));
  assert.deepEqual(ds.slice(0, 3).map(d => [d.id, d.t, !!d.end, !!d.replaced]), [['a', 0, false, false], ['a', 1, true, true], ['b', 1, false, false]]);
  // (Task 7g2: between them, the train's switches to a higher tier track)
  assert.ok(ds.slice(3).every(d => d.id === 'b' && (d.end || /^skill:fish:t\d+$/.test(d.track))), JSON.stringify(ds));
  assert.ok(ds[ds.length - 1].id === 'b' && ds[ds.length - 1].end);
  assert.deepEqual(r.blocking, []);
});

// Task R4: the Thank You reward (client constants THANKS_REWARD_COOLDOWN_MS 720*60*1e3, THANKS_REWARD_ALMS_XP 1e3,
// THANKS_REWARD_GOLD 1e3, THANKS_REWARD_REROLL_CREDITS 10) is claimed every 12 h: a flat 1,000 Alms XP, 1,000 gold and
// 10 reroll credits. Fix round 1: the claims between two events are applied together, as one timeline entry
// ({ claims, from, almsXp, gold, rerollCredits, donatedXp? }, at the last claim's time).
const thanksOf = r => r.timeline.filter(e => e.kind === 'thanks');
const sumOf = (es, k) => es.reduce((a, e) => a + (e.detail[k] || 0), 0);
test('Thank You reward: every 12 h, 1,000 Alms XP (flat), 1,000 gold kept when Alms is not a goal, 10 reroll credits', () => {
  const p = player({ brew: { xp: X(5) }, alms: { xp: 0 } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(70) } });
  assert.ok(r.finishHours > 48);
  const n = Math.floor(r.finishHours / 12);
  const thanks = thanksOf(r);
  assert.equal(sumOf(thanks, 'claims'), n);
  // the claims at 12, 24, 36, 48 h each move an Alms level, so each is its own event at the claim time
  assert.deepEqual(thanks.filter(e => e.t <= 48).map(e => [e.t, e.detail.from, e.detail.claims]), [[12, 12, 1], [24, 24, 1], [36, 36, 1], [48, 48, 1]]);
  const day = thanks.filter(e => e.t <= 24);
  assert.equal(sumOf(day, 'almsXp'), 2000);
  assert.equal(sumOf(day, 'gold'), 2000);
  assert.equal(sumOf(day, 'rerollCredits'), 20);
  assert.equal(sumOf(thanks, 'almsXp'), 1000 * n);
  assert.equal(sumOf(thanks, 'rerollCredits'), 10 * n);
  // Alms is not a goal: the gold is kept (no track here earns gold), none of it donated
  assert.equal(r.gold, 1000 * n);
  assert.ok(thanks.every(e => !('donatedXp' in e.detail)), JSON.stringify(thanks.slice(0, 3)));
  assert.ok(r.timeline.some(e => e.kind === 'level' && e.detail.skill === 'alms' && e.t === 12));
  // Alms XP from the reward rolls the pets (ruling X): no 'lumps' note
  assert.ok(!r.unknown.some(u => /XP lumps/.test(u)), JSON.stringify(r.unknown));
  // a capped Alms gains nothing; the gold still comes (and nothing ties a claim to an event then)
  const capped = simulate(m, player({ brew: { xp: X(5) }, alms: { xp: 500e6 } }), empty, { ...ctx0, goals: { brew: X(70) } });
  const tc = thanksOf(capped), nc = Math.floor(capped.finishHours / 12);
  assert.ok(nc > 4);
  assert.equal(sumOf(tc, 'almsXp'), 0);
  assert.equal(sumOf(tc, 'claims'), nc);
  assert.equal(sumOf(tc, 'gold'), 1000 * nc);
  assert.equal(capped.gold, 1000 * nc);
});
test('Thank You reward: with Alms a goal its gold is donated too, and nothing else trains Alms', () => {
  // no gold skill: the reward is the only Alms XP. At 12 h: 1,000 flat + 1,000 gold × (1 + Alms XP bonus) ≥ 2,000
  const p = player({ brew: { xp: X(5) }, alms: { xp: 0 } });
  const r = simulate(m, p, empty, { ...ctx0, goals: { alms: 2000 } });
  assert.equal(r.finishHours, 12);
  const t = thanksOf(r)[0];
  assert.equal(t.detail.almsXp, 1000);
  assert.ok(t.detail.donatedXp >= 1000, JSON.stringify(t.detail));
  assert.equal(r.gold, 0);
  // just over two rewards' worth: the third one (36 h) finishes it
  const r2 = simulate(m, p, empty, { ...ctx0, goals: { alms: 1000 + t.detail.donatedXp + 1000 + t.detail.donatedXp + 1 } });
  assert.equal(r2.finishHours, 36);
});
test('Thank You reward: ctx.thanksInHours is the time to the first claim (0 = now), then every 12 h', () => {
  const p = player({ brew: { xp: X(5) }, alms: { xp: 0 } });
  const one = simulate(m, p, empty, { ...ctx0, goals: { alms: 2000 } });
  const L = one.timeline.find(e => e.kind === 'thanks').detail;
  const per = L.almsXp + L.donatedXp;
  for (const [inH, oneClaim, twoClaims] of [[0, 0, 12], [5, 5, 17], [12, 12, 24], [undefined, 12, 24]]) {
    const c = { ...ctx0, thanksInHours: inH };
    assert.equal(simulate(m, p, empty, { ...c, goals: { alms: 2000 } }).finishHours, oneClaim, 'in ' + inH);
    assert.equal(simulate(m, p, empty, { ...c, goals: { alms: per + 1 } }).finishHours, twoClaims, 'in ' + inH);
  }
  // Alms not a goal: the claims' times follow it too
  const r = simulate(m, p, empty, { ...ctx0, thanksInHours: 3, goals: { brew: X(70) } });
  assert.deepEqual(thanksOf(r).filter(e => e.t <= 30).map(e => e.t), [3, 15, 27]);
  assert.equal(sumOf(thanksOf(r), 'claims'), Math.floor((r.finishHours - 3) / 12) + 1);
});

// Fix round 1: claims between events are applied in closed form; a claim is its own event only when it moves Alms past
// a threshold (level, cape, goal, cap). The result is the reference run's (opts.thanksEachClaim: every claim its own
// event, as Task R had it) to round-off, with far fewer steps.
function sameRun(a, b, what) {
  const near = (x, y, k) => assert.ok(x === y || Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(y)), what + ' ' + k + ': ' + x + ' vs ' + y);
  if (b.finishHours === null) assert.equal(a.finishHours, null, what); else near(a.finishHours, b.finishHours, 'finish');
  assert.deepEqual(a.blocking, b.blocking, what);
  near(a.gold, b.gold, 'gold');
  const ev = r => r.timeline.filter(e => !['thanks', 'detour', 'finish'].includes(e.kind));
  const ea = ev(a), eb = ev(b);
  assert.deepEqual(ea.map(e => e.kind + ':' + JSON.stringify({ ...e.detail, luckXp: undefined })), eb.map(e => e.kind + ':' + JSON.stringify({ ...e.detail, luckXp: undefined })), what);
  ea.forEach((e, i) => near(e.t, eb[i].t, 't of ' + e.kind + ' ' + JSON.stringify(e.detail)));
  for (const k of ['claims', 'almsXp', 'gold', 'rerollCredits', 'donatedXp']) near(sumOf(thanksOf(a), k), sumOf(thanksOf(b), k), k);
}
test('Thank You claims in closed form give the one-claim-per-event result', () => {
  const adA = { brew: acts('brew', 'processing'), plunder: acts('plunder', 'gathering') };
  const mA = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adA });
  const ctxA = { ad: adA, levers: {}, measured: { goldPerAction: Object.fromEntries(TIER_LEVELS.map((_, t) => ['plunder:' + t, 3 + t])), fortify: { xpPerHour: 5000 } } };
  const pA = player({ brew: { xp: X(5) }, plunder: { xp: X(5) }, alms: { xp: 0 } });
  const cases = [
    ['Alms not a goal', m, player({ brew: { xp: X(5) }, alms: { xp: 0 } }), { ...ctx0, goals: { brew: X(70) } }],
    ['Alms not a goal, gold kept', mA, { ...pA, skills: { ...pA.skills, alms: { xp: X(55) } } }, { ...ctxA, thanksInHours: 7.25, goals: { brew: X(70), plunder: X(60) } }],
    ['Alms a goal, gold donated', mA, pA, { ...ctxA, goals: { alms: X(60), plunder: X(50), brew: X(40) } }],
    ['Alms a goal, claims and donations alone', mA, pA, { ...ctxA, thanksInHours: 0, goals: { alms: X(75) } }],
    ['Alms the one open goal, claims alone', m, player({ brew: { xp: X(5) }, alms: { xp: 0 } }), { ...ctx0, goals: { alms: X(50), brew: X(20) } }],
  ];
  for (const [what, mm, pp, c] of cases) {
    const fast = simulate(mm, pp, empty, c), slow = simulate(mm, pp, empty, c, { thanksEachClaim: true, maxSteps: 1e6 });
    assert.ok(fast.finishHours > 100, what + ': ' + fast.finishHours);
    assert.ok(sumOf(thanksOf(fast), 'claims') > 10, what);
    sameRun(fast, slow, what);
    assert.ok(fast.steps < slow.steps, what + ': ' + fast.steps + ' vs ' + slow.steps);
  }
});
test('Thank You claims alone: one step per Alms threshold, finishing on the exact claim', () => {
  // nothing earns gold: 10M Alms XP from claims of 1,000 flat + 1,000 donated gold × (1 + Alms XP bonus)
  const p = player({ brew: { xp: X(5) }, alms: { xp: 0 } });
  const c = { ...ctx0, goals: { alms: 10e6 } };
  const r = simulate(m, p, empty, c);
  const slow = simulate(m, p, empty, c, { thanksEachClaim: true, maxSteps: 1e6 });
  sameRun(r, slow, 'claims alone');
  assert.equal(r.finishHours % 12, 0);
  assert.equal(sumOf(thanksOf(r), 'claims'), r.finishHours / 12);
  assert.ok(r.steps < 200, 'steps ' + r.steps);
  assert.ok(slow.steps >= r.finishHours / 12, 'slow steps ' + slow.steps);
});
// Task R: a skill that reaches its threshold at the same moment as the event's skill lands on it, not a rounding error
// below it: goals are met within 1e-12, and the level (and cape) the goal stands for must come with it.
test('skills reaching a threshold together all level at that moment', () => {
  let tried = 0;
  for (let k = 0; k < 40; k++) {
    const p = player({ brew: { xp: X(20) + 37 * k }, fish: { xp: X(22) + 101 * k } });
    // (a new split at every level, so the two goals land together: Task S1 d's kept splits drift apart)
    const r = simulate(m, p, empty, { ...ctx0, goals: { brew: X(40), fish: X(40) } }, { replanAlways: true });
    const goalsAt = r.timeline.filter(e => e.kind === 'goal').map(e => e.t);
    if (goalsAt.length !== 2 || goalsAt[0] !== goalsAt[1]) continue; // the split finishes both together
    tried++;
    for (const s of ['brew', 'fish']) {
      const lv = r.timeline.find(e => e.kind === 'level' && e.detail.skill === s && e.detail.level === 40);
      assert.ok(lv && lv.t === goalsAt[0], s + ' level 40 at the goal time (k = ' + k + ')');
    }
  }
  assert.ok(tried >= 20, 'tried ' + tried);
});
