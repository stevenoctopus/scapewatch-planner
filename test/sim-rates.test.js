import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates } from '../src/core/sim/rates.js';
import { luckChanceFor } from '../src/core/rules.js';
import { STYLE_MAP } from '../src/core/combat.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-brew.json', import.meta.url)));
const cfx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));

const ad = fx.activitiesData;
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
const st = initState(fx.player, m);
const p = toPlayer(st, fx.player);
const ctx = { ad, levers: { luck: 2 }, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000, secondsPerRun: 600 } } };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, (msg || '') + ' ' + a + ' vs ' + b);

test('skilling track uses rateAt and the lucky formula', () => {
  const t = trackRates(st, p, m, ctx)['skill:brew'];
  const base = m.valuation.rateAt(p, 'brew', p.skills.brew.level, ctx.ad);
  const c = luckChanceFor(p, ctx.levers.luck || 0, false, 'brew', m.items);
  assert.ok(base > 0 && c > 0);
  assert.equal(t.known, true);
  assert.equal(t.hours, 1);
  near(t.xp.brew, base * (1 + c) / (1 - c / 2));
  near(t.luckXp, base * c / (1 - c / 2));
  assert.equal(t.gold, 0);
  assert.deepEqual(t.drops, []);
});
test('fortify without a measured run is unknown, not a number', () => {
  assert.deepEqual(trackRates(st, p, m, { ...ctx, measured: {} }).fortify, { known: false, missing: 'fortify: record one Fortress run' });
});
test('fortify with a measured run uses the measured XP per hour', () => {
  const t = trackRates(st, p, m, ctx).fortify;
  assert.equal(t.known, true);
  assert.deepEqual(t.xp, { fortify: 5000 });
  assert.equal(t.luckXp, 0);
});
test('a skill missing from activities data is reported, not thrown', () => {
  const r = trackRates({ ...st, skills: { ...st.skills, newskill: { xp: 0, level: 1 } } }, p, m, ctx);
  assert.deepEqual(r['skill:newskill'], { known: false, missing: 'newskill: no activity data' });
});
test('luck and alms are not skilling tracks; quests are unmodelled', () => {
  const r = trackRates(st, p, m, ctx);
  assert.equal(r['skill:luck'], undefined);
  assert.equal(r['skill:alms'], undefined);
  assert.deepEqual(r.quests, { known: false, missing: 'unmodelled: quests track' });
});

// Gold skills: a synthetic Plunder activity (tier 2) so the gold path has data.
const adG = { plunder: { activities: [{ id: 'pick', tier: 2, level: 1, successXP: 20 }] } };
const mG = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adG });
const pG = { ...fx.player, skills: { ...fx.player.skills, plunder: { level: 5, xp: 400 } } };
const stG = initState(pG, mG);

test('gold per hour comes only from a measured gold per action', () => {
  const g = { ad: adG, levers: {}, measured: { goldPerAction: { 'plunder:2': 12 } } };
  const t = trackRates(stG, toPlayer(stG, pG), mG, g)['skill:plunder'];
  const pp = toPlayer(stG, pG);
  const dur = mG.skilling.durationFor(pp, 'plunder', 1);
  const c = luckChanceFor(pp, 0, false, 'plunder', mG.items);
  near(t.gold, 12 * 3600 / dur * (1 + c) / (1 - c / 2));
  assert.equal(g.unknownGold, undefined);
});
test('a gold skill with no measurement gives gold 0 and is listed in ctx.unknownGold', () => {
  const g = { ad: adG, levers: {}, measured: {} };
  const t = trackRates(stG, toPlayer(stG, pG), mG, g)['skill:plunder'];
  assert.equal(t.known, true);
  assert.equal(t.gold, 0);
  assert.deepEqual(g.unknownGold, ['plunder:2: record gold per action']);
  // a cached second call still reports it, once
  const g2 = { ad: adG, levers: {}, measured: {}, unknownGold: ['plunder:2: record gold per action'] };
  trackRates(stG, toPlayer(stG, pG), mG, g2);
  assert.deepEqual(g2.unknownGold, ['plunder:2: record gold per action']);
});

// Combat and Delve, from the combat fixture and a one-dungeon raids file (as in raids.test.js).
const A = 'feeble_acid_slime';
const raids = { raids: [{ id: 'feeble', name: 'Feeble Dungeon', slayLevelRequired: 10, waves: [[A, A, A, A, A]], corruptedWave: [A, A, A, A, A], bossWave: [A, A, A, A, A],
  dropTable: { rare: [{ itemId: 'x', oneInChance: 100 }], common: [], milestone: [] } }] };
const mC = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: cfx.items, xpTable, raids });
// the combat fixture has levels only; give each the XP for its level so the state keeps them
const withXp = skills => Object.fromEntries(Object.entries(skills).map(([s, v]) => [s, { level: v.level, xp: xpTable.xpForLevel[v.level] || 0 }]));
const cp = { ...cfx.player, skills: withXp(cfx.player.skills) };
const pC = { ...cp, skills: withXp({ ...cfx.player.skills, slay: { level: 10 } }) };
const stC = initState(pC, mC);
const ctxC = { ad: {}, levers: { luck: 5 }, measured: {} };

test('combat track: best safe fight per style, lucky slay doubles Slay and the trained skill', () => {
  const pp = toPlayer(stC, pC);
  const r = trackRates(stC, pC, mC, ctxC);
  const t = r['combat:magic'];
  assert.equal(t.known, true);
  const f = mC.combat.bestFight(pp, A);
  const c = luckChanceFor(pp, 0, true, 'slay', mC.items);
  const focus = f.xpToggle === 'accuracy' ? STYLE_MAP[f.style].acc : STYLE_MAP[f.style].str;
  for (const [s, x] of Object.entries(f.xpPerKill)) {
    near(t.xp[s], x * f.killsPerHour * (s === 'slay' || s === focus ? 1 + c : 1), s);
  }
  near(t.luckXp, c * (f.xpPerKill.slay + f.xpPerKill[focus]) * f.killsPerHour);
  assert.equal(t.gold, 0);
  // no melee or range loadout: those styles have no safe fight
  assert.equal(r['combat:melee'].known, false);
  assert.equal(r['combat:range'].known, false);
});
test('a lucky slay tool raises the slay luck chance and Luck XP', () => {
  const items = { ...cfx.items, slay_tool_lucky: { unlockType: 'tool', lucky: true, unlockSkill: 'slay' } };
  const mT = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items, xpTable, raids });
  const pT = { ...pC, unlocks: { ...pC.unlocks, tools: { ...((pC.unlocks || {}).tools || {}), slay_tool_lucky: true } } };
  const sT = initState(pT, mT);
  const base = trackRates(stC, pC, mC, ctxC)['combat:magic'];
  const t = trackRates(sT, pT, mT, ctxC)['combat:magic'];
  const pp = toPlayer(sT, pT);
  const c = luckChanceFor(pp, 0, true, 'slay', items);
  assert.ok(Math.abs(c - luckChanceFor(toPlayer(stC, pC), 0, true, 'slay', mC.items) - 0.005) < 1e-12);
  const f = mT.combat.bestFight(pp, A);
  const focus = f.xpToggle === 'accuracy' ? STYLE_MAP[f.style].acc : STYLE_MAP[f.style].str;
  near(t.luckXp, c * (f.xpPerKill.slay + f.xpPerKill[focus]) * f.killsPerHour);
  assert.ok(t.luckXp > base.luckXp);
});
test('monsters above your Slay level are left out', () => {
  const pLow = { ...cp, skills: withXp({ ...cfx.player.skills, slay: { level: 1 } }) };
  const encs = cfx.encounters.map(e => (e.taskId === A ? { ...e, slayRequired: 5 } : e));
  const mL = createModel({ nodes: [], paths: [], encounters: encs, mobTypes: cfx.mobTypes, items: cfx.items, xpTable });
  const s = initState(pLow, mL);
  assert.equal(trackRates(s, pLow, mL, ctxC)['combat:magic'].known, false);
  const pHigh = { ...cp, skills: withXp({ ...cfx.player.skills, slay: { level: 5 } }) };
  const s2 = initState(pHigh, mL);
  assert.equal(trackRates(s2, pHigh, mL, ctxC)['combat:magic'].known, true);
});
test('delve track: Delve XP per hour of a safe, available dungeon run', () => {
  const pp = toPlayer(stC, pC);
  const t = trackRates(stC, pC, mC, ctxC)['delve:feeble'];
  const run = mC.raids.runs(pp)[0];
  assert.ok(run.available && run.safe);
  assert.equal(t.known, true);
  near(t.xp.delve, run.delveXp * 3600 / run.seconds);
  assert.equal(t.luckXp, 0);
});
test('below the Slay requirement there is no delve track', () => {
  const pLow = { ...cp, skills: withXp({ ...cfx.player.skills, slay: { level: 3 } }) };
  const s = initState(pLow, mC);
  assert.equal(trackRates(s, pLow, mC, ctxC)['delve:feeble'], undefined);
});
test('repeat calls with the same state return the same rates (cache) and a level change is seen', () => {
  const a = trackRates(st, p, m, ctx)['skill:brew'];
  assert.equal(trackRates(st, p, m, ctx)['skill:brew'], a);
  const st2 = { ...st, skills: { ...st.skills, brew: { xp: 500e3, level: 50 } } };
  const b = trackRates(st2, toPlayer(st2, fx.player), m, ctx)['skill:brew'];
  assert.notEqual(b.xp.brew, a.xp.brew);
});
test('a stronger state right after a weaker one gets fresh fights (no 5-second fight cache)', () => {
  const mF = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: cfx.items, xpTable, raids });
  const weakP = { ...pC, skills: { ...pC.skills, life: { level: 1, xp: 0 }, surge: { level: 1, xp: 0 } } };
  const weak = initState(weakP, mF);
  const w = trackRates(weak, pC, mF, ctxC);
  assert.equal(w['combat:magic'].known, false);
  const s = trackRates(stC, pC, mF, ctxC);
  assert.equal(s['combat:magic'].known, true);
  // the same run worked out on a model that has never fought
  const mN = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: cfx.items, xpTable, raids });
  const run = mN.raids.runs(toPlayer(stC, pC))[0];
  near(s['delve:feeble'].xp.delve, run.delveXp * 3600 / run.seconds);
  // the weak state still has a delve track (a slower run), computed from its own player rather than the strong one
  const mW = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: cfx.items, xpTable, raids });
  const runW = mW.raids.runs(toPlayer(weak, pC))[0];
  assert.ok(w['delve:feeble'] && w['delve:feeble'].known);
  near(w['delve:feeble'].xp.delve, runW.delveXp * 3600 / runW.seconds);
  assert.ok(w['delve:feeble'].xp.delve < s['delve:feeble'].xp.delve);
  assert.ok(s['delve:feeble'] && s['delve:feeble'].known);
});
