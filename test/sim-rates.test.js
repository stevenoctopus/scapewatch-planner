import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer, levelFor } from '../src/core/sim/state.js';
import { DUNGEON_RUNS, DUNGEON_AMMO_NOTE, trackRates, materialStock, ammoSaver, xpBonusAt, fightTrack, fightTracks, lootGoldPerRoll, plunderGoldPerSuccess, PLUNDER_MEAN_NOTE, PLUNDER_TIER_NOTE, BARD_GOLD_NOTE, BARD_NOTES_NOTE } from '../src/core/sim/rates.js';
import { bardNotesChance } from '../src/core/sim/scrolls.js';
import { luckChanceFor } from '../src/core/rules.js';
import { STYLE_MAP } from '../src/core/combat.js';
import { dungeonSetup, dungeonStats, RUN_OVERHEAD } from '../src/core/dungeon.js';
import { DELVE_MULT, DELVE_DONE } from '../src/core/raids.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-brew.json', import.meta.url)));
const cfx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));

const ad = fx.activitiesData;
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: ad });
const st = initState(fx.player, m);
const p = toPlayer(st, fx.player);
const ctx = { ad, levers: { luck: 2 }, measured: { goldPerAction: {}, fortify: { xpPerHour: 5000, secondsPerRun: 600 } } };
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-6, (msg || '') + ' ' + a + ' vs ' + b);

// Fix round 1 (Task 7a): lucky tasks from the game's own task figures. The game's owner: a lucky task is "2x XP, 2x
// rewards, and no failed actions"; skilling.taskRates gives a normal and a lucky task of the best activity at the
// default size (brew: process, 40), and the track mixes them by the lucky chance c per task.
// Task R: Luck XP of a lucky task = that task's full (doubled) XP (tips.json "XP from a Lucky task also grants Luck
// XP"; changelog v0.8.7 "the mirrored Luck XP"), and a lucky action makes normal progress (changelog v0.9.87).
const mixLucky = (pp, skill, best, c, qty) => {
  const task = { skill, activityId: best.activity.id, quantity: qty }, opt = { req: best.activity.level || 1, successXP: best.activity.successXP };
  const n = m.skilling.taskRates(pp, task, opt), l = m.skilling.taskRates(pp, { ...task, lucky: true }, opt);
  const den = (1 - c) * n.seconds + c * l.seconds;
  return { n, l, xp: 3600 * ((1 - c) * n.xp + c * l.xp) / den, luck: 3600 * c * l.xp / den,
    succ: 3600 * ((1 - c) * n.success * n.actions + c * 2 * l.actions) / den };
};
test('skilling track: normal and lucky tasks from skilling.taskRates, mixed by the lucky chance', () => {
  const t = trackRates(st, p, m, ctx)['skill:brew:t0'];
  const best = m.valuation.bestActivityAt(p, 'brew', p.skills.brew.level, ctx.ad);
  const c = luckChanceFor(p, ctx.levers.luck || 0, false, 'brew', m.items);
  assert.ok(best && c > 0);
  const k = mixLucky(p, 'brew', best, c, 40);
  assert.equal(t.known, true);
  assert.equal(t.hours, 1);
  near(t.xp.brew, k.xp);
  near(t.luckXp, k.luck);
  near(t.src.successPerHour, k.succ);
  near(t.src.taskLuckXp, k.l.xp);
  assert.equal(t.gold, 0);
  assert.deepEqual(t.drops, []);
  // the lucky task: no fails, 1 progress (as a successful normal action: no double speed) and 2× XP per action
  assert.equal(k.l.success, 1);
  near(k.l.actions, 40);
  // its Luck XP is its whole XP: 40 actions × 2 × the success XP
  near(t.src.taskLuckXp, 40 * 2 * best.activity.successXP * (1 + m.skilling.xpBonus(p, 'brew')));
  near(k.l.xpPerAction, 2 * best.activity.successXP * (1 + m.skilling.xpBonus(p, 'brew')));
  // the uncached path agrees
  assert.deepStrictEqual(trackRates(st, p, m, ctx, { nocache: true })['skill:brew:t0'], t);
});
test('skilling track: with success < 1 a lucky task saves the fails too, unlike the old half-time formula', () => {
  // brew at its own level for the best activity: success well under 1
  const best = m.valuation.bestActivityAt(p, 'brew', p.skills.brew.level, ctx.ad);
  const lv = best.activity.level || 1;
  const pl = { ...fx.player, skills: { ...fx.player.skills, brew: { level: lv, xp: xpTable.xpForLevel[lv] || 0 } } };
  const sl = initState(pl, m), ppl = toPlayer(sl, pl);
  const bl = m.valuation.bestActivityAt(ppl, 'brew', lv, ctx.ad);
  const s = m.skilling.successChance(ppl, 'brew', bl.activity.level || 1);
  assert.ok(s < 1, 'success ' + s);
  const c = luckChanceFor(ppl, ctx.levers.luck || 0, false, 'brew', m.items);
  const t = trackRates(sl, pl, m, ctx)['skill:brew:t0'];
  const k = mixLucky(ppl, 'brew', bl, c, 40);
  near(t.xp.brew, k.xp);
  near(t.luckXp, k.luck);
  // a lucky task takes s of a normal one's time (its actions are the normal task's successes)
  near(k.l.seconds / k.n.seconds, s);
  const base = m.valuation.rateAt(ppl, 'brew', lv, ctx.ad);
  const old = { xp: base * (1 + c) / (1 - c / 2), luck: base * c / (1 - c / 2) };
  assert.ok(Math.abs(t.xp.brew - old.xp) > 1e-3 * old.xp, t.xp.brew + ' vs ' + old.xp);
  assert.ok(Math.abs(t.luckXp - old.luck) > 1e-3 * old.luck, t.luckXp + ' vs ' + old.luck);
});
// Task 7a: the fortify track now comes from the Fortress run model (ctx.fortressCal); with no lobby seen it names that.
test('fortify without a measured Fortress lobby is unknown, not a number', () => {
  assert.deepEqual(trackRates(st, p, m, { ...ctx, measured: {} }).fortify, { known: false, missing: 'fortify: open the Fortress lobby once' });
  const unseen = { steps: null, bag: null, rare: null, xpBonus: 0, measured: false };
  assert.deepEqual(trackRates(st, p, m, { ...ctx, measured: {}, fortressCal: unseen }).fortify, { known: false, missing: 'fortify: open the Fortress lobby once' });
});
// ctx.measured.fortify is kept as a test-only override (synthetic models with no Fortress run to make)
test('fortify with the test-only measured.fortify override uses that XP per hour', () => {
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

test("Plunder gold is the game's published loot table: 50 common and 1 jackpot roll in 101 per successful action", () => {
  // the published ends (changelog, halved from v0.7.7): T0 2.5–12.5 and jackpot 250, T10 77.5–212.5 and jackpot 4,000
  near(plunderGoldPerSuccess(0), (50 * 7.5 + 250) / 101);
  near(plunderGoldPerSuccess(10), (50 * 145 + 4000) / 101);
  // a straight line by tier between them
  near(plunderGoldPerSuccess(2), (50 * (7.5 + 0.2 * 137.5) + (250 + 0.2 * 3750)) / 101);
  const g = { ad: adG, levers: {}, measured: { goldPerAction: { 'plunder:2': 12 } } }; // a recording is never read
  const t = trackRates(stG, toPlayer(stG, pG), mG, g)['skill:plunder:t2'];
  const pp = toPlayer(stG, pG);
  const c = luckChanceFor(pp, 0, false, 'plunder', mG.items);
  // a lucky action pays twice and never fails
  const task = { skill: 'plunder', activityId: 'pick', quantity: 60 }, opt = { req: 1, successXP: 20 };
  const n = mG.skilling.taskRates(pp, task, opt), l = mG.skilling.taskRates(pp, { ...task, lucky: true }, opt);
  const den = (1 - c) * n.seconds + c * l.seconds;
  near(t.gold, plunderGoldPerSuccess(2) * 3600 * ((1 - c) * n.success * n.actions + c * 2 * l.actions) / den);
  near(t.src.successPerHour * plunderGoldPerSuccess(2), t.gold);
  assert.deepEqual(g.unknownGold, [PLUNDER_MEAN_NOTE, PLUNDER_TIER_NOTE]);
  near(trackRates(stG, toPlayer(stG, pG), mG, { ad: adG, levers: {}, measured: {} })['skill:plunder:t2'].gold, t.gold);
});
test('gold per successful action is fixed: a higher success chance pays more gold per hour, a Coin Purse 1% more', () => {
  const g = { ad: adG, levers: {}, measured: {} };
  const base = trackRates(stG, pG, mG, g)['skill:plunder:t2'];
  const s0 = mG.skilling.successChance(pG, 'plunder', 1);
  // the same account 30 levels on
  const up = { ...stG, skills: { ...stG.skills, plunder: { xp: 14e3, level: 35 } } };
  const t = trackRates(up, pG, mG, g)['skill:plunder:t2'];
  const s1 = mG.skilling.successChance(toPlayer(up, pG), 'plunder', 1);
  assert.ok(s1 > s0, s1 + ' vs ' + s0);
  near(t.gold / t.src.successPerHour, base.gold / base.src.successPerHour);
  assert.ok(t.gold > base.gold);
  // a Coin Purse
  const pur = { ...stG, own: { ...stG.own, 'coinPurses:coin_purse_t0': 1 } };
  near(trackRates(pur, pG, mG, g)['skill:plunder:t2'].gold, base.gold * 1.01);
  near(trackRates(pur, pG, mG, g, { nocache: true })['skill:plunder:t2'].gold, base.gold * 1.01);
});
test("Bard gold counts as 0 with a note: the amount of a Bard gold roll is not published", () => {
  const adB = { bard: { activities: [{ id: 'talk', tier: 0, level: 1, successXP: 9 }] } };
  const mB = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adB });
  const pB = { ...fx.player, skills: { ...fx.player.skills, bard: { level: 5, xp: 400 } } };
  const g = { ad: adB, levers: {}, measured: { goldPerAction: { 'bard:0': 3 } } };
  const t = trackRates(initState(pB, mB), pB, mB, g)['skill:bard:t0'];
  assert.equal(t.known, true);
  assert.equal(t.gold, 0);
  assert.deepEqual(g.unknownGold, [BARD_GOLD_NOTE, BARD_NOTES_NOTE]);
  // a cached second call still reports it, once
  trackRates(initState(pB, mB), pB, mB, g);
  assert.deepEqual(g.unknownGold, [BARD_GOLD_NOTE, BARD_NOTES_NOTE]);
});

test('Bard actions make Barding Notes at the published weights: misc 30 of the table, notes 4 of the misc 14.5', () => {
  // tier 0 rolls scrolls of tiers 0 and 1: the table is 297 + 2
  assert.ok(Math.abs(bardNotesChance(0) - (30 / 299) * (4 / 14.5)) < 1e-15);
  // tier 9 and 10 roll scrolls of tiers 0 to 10: 297 + 11
  assert.ok(Math.abs(bardNotesChance(9) - (30 / 308) * (4 / 14.5)) < 1e-15);
  assert.equal(bardNotesChance(10), bardNotesChance(9));
  const adB = { bard: { activities: [{ id: 'talk', tier: 0, level: 1, successXP: 9 }] } };
  const mB = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: adB });
  const pB = { ...fx.player, skills: { ...fx.player.skills, bard: { level: 5, xp: 400 } } };
  const t = trackRates(initState(pB, mB), pB, mB, { ad: adB, levers: {} })['skill:bard:t0'];
  // one roll per successful action (a lucky action twice): the track's successes per hour times the chance
  assert.ok(t.src.successPerHour > 0);
  assert.ok(Math.abs(t.src.makes['item:barding_notes'] - t.src.successPerHour * bardNotesChance(0)) <= 1e-12 * t.src.makes['item:barding_notes']);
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

test('combat tracks: best safe fight per style family and XP toggle, lucky slay doubles Slay and the chosen skill, Luck gets both doubled', () => {
  const pp = toPlayer(stC, pC);
  const r = trackRates(stC, pC, mC, ctxC);
  const c = luckChanceFor(pp, 0, true, 'slay', mC.items);
  for (const tg of ['accuracy', 'strength']) {
    const t = r['combat:magic:' + tg];
    assert.equal(t.known, true);
    // the only safe monster: its fight with this toggle (the magic loadout is the only one), firing no ammunition
    // (the plain tracks': ammunition is a supply, rates.js fightAmmoChoices)
    const f = mC.combat.fight(pp, A, { loadoutId: 'magic_1', xpToggle: tg, potions: {}, noAmmo: true });
    const focus = tg === 'accuracy' ? 'focus' : 'surge', secondary = tg === 'accuracy' ? 'dodge' : 'defend';
    assert.deepEqual(Object.keys(t.xp).sort(), [focus, 'life', secondary, 'spirit', 'slay'].sort());
    for (const [s, x] of Object.entries(f.xpPerKill)) {
      near(t.xp[s], x * f.killsPerHour * (s === 'slay' || s === focus ? 1 + c : 1), s);
    }
    // changelog v0.9.0: "Lucky slay tasks now grant Luck XP equal to both the doubled chosen-skill XP per hit and the
    // doubled slay XP per kill"
    near(t.luckXp, c * 2 * (f.xpPerKill.slay + f.xpPerKill[focus]) * f.killsPerHour);
    near(t.src.taskLuckXp, 40 * 2 * (f.xpPerKill.slay + f.xpPerKill[focus]));
    // the monster's gold: its loot table's gold row, 30 of 44 by weight × 2 (the mean of 1 to 3), per loot roll
    near(t.gold, f.killsPerHour * (1 + 2 * (f.corrupt || 0)) * (30 / 44) * 2);
    near(lootGoldPerRoll(mC, A), (30 / 44) * 2);
  }
  // a Coin Purse adds 1% to it
  const sP = { ...stC, own: { ...stC.own, 'coinPurses:coin_purse_t0': 1, 'coinPurses:coin_purse_t1': 1 } };
  near(trackRates(sP, pC, mC, ctxC)['combat:magic:strength'].gold, r['combat:magic:strength'].gold * 1.02);
  near(trackRates(sP, pC, mC, ctxC, { nocache: true })['combat:magic:strength'].gold, r['combat:magic:strength'].gold * 1.02);
  near(fightTrack(sP, pC, mC, ctxC, A).gold, fightTrack(stC, pC, mC, ctxC, A).gold * 1.02);
  // no melee or range loadout: those families have no safe fight, with either toggle
  for (const id of ['combat:melee:accuracy', 'combat:melee:strength', 'combat:range:accuracy', 'combat:range:strength']) {
    assert.equal(r[id].known, false);
    assert.equal(r[id].missing, id + ': no safe fight at your Slay level and gear');
  }
});
test('a lucky slay tool raises the slay luck chance and Luck XP', () => {
  const items = { ...cfx.items, slay_tool_lucky: { unlockType: 'tool', lucky: true, unlockSkill: 'slay' } };
  const mT = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items, xpTable, raids });
  const pT = { ...pC, unlocks: { ...pC.unlocks, tools: { ...((pC.unlocks || {}).tools || {}), slay_tool_lucky: true } } };
  const sT = initState(pT, mT);
  const base = trackRates(stC, pC, mC, ctxC)['combat:magic:strength'];
  const t = trackRates(sT, pT, mT, ctxC)['combat:magic:strength'];
  const pp = toPlayer(sT, pT);
  const c = luckChanceFor(pp, 0, true, 'slay', items);
  assert.ok(Math.abs(c - luckChanceFor(toPlayer(stC, pC), 0, true, 'slay', mC.items) - 0.005) < 1e-12);
  const f = mT.combat.fight(pp, A, { loadoutId: 'magic_1', xpToggle: 'strength', potions: {}, noAmmo: true });
  const focus = STYLE_MAP[f.style].str;
  near(t.luckXp, c * 2 * (f.xpPerKill.slay + f.xpPerKill[focus]) * f.killsPerHour);
  assert.ok(t.luckXp > base.luckXp);
});
test('monsters above your Slay level are left out', () => {
  const pLow = { ...cp, skills: withXp({ ...cfx.player.skills, slay: { level: 1 } }) };
  const encs = cfx.encounters.map(e => (e.taskId === A ? { ...e, slayRequired: 5 } : e));
  const mL = createModel({ nodes: [], paths: [], encounters: encs, mobTypes: cfx.mobTypes, items: cfx.items, xpTable });
  const s = initState(pLow, mL);
  assert.equal(trackRates(s, pLow, mL, ctxC)['combat:magic:accuracy'].known, false);
  const pHigh = { ...cp, skills: withXp({ ...cfx.player.skills, slay: { level: 5 } }) };
  const s2 = initState(pHigh, mL);
  assert.equal(trackRates(s2, pHigh, mL, ctxC)['combat:magic:accuracy'].known, true);
});
// the track's figures, worked out again from the engine: the final pass of the loadout the track names
const delveOf = (mX, pp, t) => {
  const bonus = 1 + mX.skilling.xpBonus(pp, 'delve');
  const setup = dungeonSetup(mX.combat, mX.mobTypes, pp, mX.raids.list[0], { loadoutId: t.src.loadoutId, spirit: 0, potions: {}, noAmmo: true, xpMult: DELVE_MULT.feeble * bonus });
  const s = dungeonStats(setup, { runs: DUNGEON_RUNS.final, seed: DUNGEON_RUNS.seed + 2, overhead: RUN_OVERHEAD });
  return { s, per: 3600 / (s.seconds + RUN_OVERHEAD), done: DELVE_DONE.feeble * bonus };
};
test('delve track: Delve XP per hour of dungeon runs back to back, wipes and all, with the best loadout sampled', () => {
  const pp = toPlayer(stC, pC);
  const t = trackRates(stC, pC, mC, ctxC)['delve:feeble'];
  assert.equal(t.known, true);
  assert.ok(mC.combat.loadoutIds(pp).includes(t.src.loadoutId));
  // the gear set the five wear, for the Automator's runner
  // (without its ammunition: DUNGEON_PLAN_NOTE)
  assert.deepEqual(t.src.set, { ...pp.equipmentLoadouts[t.src.loadoutId], ammo: null });
  assert.ok(t.src.set.mainhand);
  const { s, per, done } = delveOf(mC, pp, t);
  near(t.xp.delve, s.xpPerHour + done * s.clearChance * per);
  near(t.src.attemptsPerHour, per); near(t.src.runsPerHour, s.clearChance * per);
  assert.equal(t.src.sampled, DUNGEON_RUNS.final); assert.equal(t.src.clearTimes.length, Math.round(s.clearChance * DUNGEON_RUNS.final));
  assert.ok(t.src.se.xpPerHour >= 0 && t.src.se.xpPerHour < 0.05 * t.xp.delve, 'the sampling error is carried and small');
  assert.equal(t.luckXp, 0);
  assert.deepEqual(Object.keys(t.xp), ['delve']); // a run pays Delve XP only
  // the uncached rates are the same figures (the same seeds)
  assert.deepEqual(trackRates(stC, pC, mC, ctxC, { nocache: true })['delve:feeble'], t);
  // a test's smaller passes give other figures under their own cache entry
  const small = trackRates(stC, pC, mC, { ...ctxC, dungeonRuns: { pilot: 2, keep: 1, short: 2, final: 5, seed: 1 } })['delve:feeble'];
  assert.equal(small.src.sampled, 5);
  assert.deepEqual(trackRates(stC, pC, mC, ctxC)['delve:feeble'], t);
});
// A set that fires ammunition the plan can supply (here the held stack of the magic loadout's missiles).
const SMALL = { pilot: 4, keep: 2, short: 20, final: 60, seed: 1 };
test('delve track with ammunition: the firing set has its own track when it pays more, drawing on the stack by the party\'s swings less the saver', () => {
  const ctxA = { ...ctxC, dungeonRuns: SMALL, unknownGold: [] };
  const stA = { ...stC, stock: materialStock(pC, ctxA, mC.items) }, pp = toPlayer(stA, pC);
  const ammo = pC.equipmentLoadouts.magic_1.ammo, pool = 'item:' + ammo;
  assert.ok(stA.stock[pool] > 0);
  const r = trackRates(stA, pC, mC, ctxA), bare = r['delve:feeble'], t = r['delve:feeble:ammo:' + ammo];
  assert.equal(t.known, true);
  assert.equal(r['delve:feeble:ammo:' + ammo + ':make'], undefined); // (nothing here makes missiles)
  // the bare track still wears none; the firing one wears the loadout's
  assert.equal(bare.src.set.ammo, null); assert.equal(bare.src.uses, undefined); assert.equal(bare.src.ammo, undefined);
  assert.deepEqual(t.src.set, pp.equipmentLoadouts.magic_1);
  assert.ok(t.xp.delve > bare.xp.delve);
  // its figures are the final pass of the set with its ammunition on
  const bonus = 1 + mC.skilling.xpBonus(pp, 'delve');
  const setup = dungeonSetup(mC.combat, mC.mobTypes, pp, mC.raids.list[0], { loadoutId: 'magic_1', spirit: 0, potions: {}, planAmmo: true, xpMult: DELVE_MULT.feeble * bonus });
  assert.equal(setup.ammoId, ammo);
  const s = dungeonStats(setup, { runs: SMALL.final, seed: SMALL.seed + 2, overhead: RUN_OVERHEAD }), per = 3600 / (s.seconds + RUN_OVERHEAD);
  near(t.xp.delve, s.xpPerHour + DELVE_DONE.feeble * bonus * s.clearChance * per);
  near(t.src.swingsPerHour, s.swings * per);
  // every swing of the five uses one, less the saver
  const use = 1 - ammoSaver(pp, mC.items[ammo].ammoType);
  assert.deepEqual(Object.keys(t.src.uses), [pool]);
  near(t.src.uses[pool], s.swings * per * use);
  assert.deepEqual(t.src.ammo, { id: ammo, made: false, perHour: s.swings * per, perRun: s.swings, use });
  assert.deepEqual(Object.keys(t.xp), ['delve']);
  // the uncached rates are the same figures; with no stack held there is no firing track
  assert.deepEqual(trackRates(stA, pC, mC, ctxA, { nocache: true })['delve:feeble:ammo:' + ammo], t);
  assert.ok(ctxA.unknownGold.includes(DUNGEON_AMMO_NOTE), 'the observation the count rests on is listed');
  const ctxB = { ...ctxC, dungeonRuns: SMALL, unknownGold: [] };
  assert.equal(trackRates(stC, pC, mC, ctxB)['delve:feeble:ammo:' + ammo], undefined);
  assert.ok(!ctxB.unknownGold.includes(DUNGEON_AMMO_NOTE));
});
test('delve track with ammunition: a firing set that neither pays more nor finishes more runs than the best bare set has no track', () => {
  const items = { ...cfx.items, test_club: { slot: 'mainhand', crushAttack: 400, meleeStrength: 400, attackSpeed: 2, attackStyle: 'crush' } };
  const mS = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items, xpTable, raids });
  const { ammo, mainhand, ...armour } = pC.equipmentLoadouts.magic_1;
  const pS = { ...pC, equipmentLoadouts: { ...pC.equipmentLoadouts, melee_1: { ...armour, mainhand: 'test_club' } } };
  const ctxA = { ...ctxC, dungeonRuns: SMALL }, s0 = initState(pS, mS), stS = { ...s0, stock: materialStock(pS, ctxA, mS.items) };
  const r = trackRates(stS, pS, mS, ctxA);
  assert.equal(r['delve:feeble'].src.loadoutId, 'melee_1');
  assert.deepEqual(Object.keys(r).filter(id => id.startsWith('delve:')), ['delve:feeble']);
});
test('below the Slay requirement there is no delve track', () => {
  const pLow = { ...cp, skills: withXp({ ...cfx.player.skills, slay: { level: 3 } }) };
  const s = initState(pLow, mC);
  assert.equal(trackRates(s, pLow, mC, ctxC)['delve:feeble'], undefined);
});
test('repeat calls with the same state return the same rates (cache) and a level change is seen', () => {
  const a = trackRates(st, p, m, ctx)['skill:brew:t0'];
  assert.equal(trackRates(st, p, m, ctx)['skill:brew:t0'], a);
  const st2 = { ...st, skills: { ...st.skills, brew: { xp: 500e3, level: 50 } } };
  const b = trackRates(st2, toPlayer(st2, fx.player), m, ctx)['skill:brew:t0'];
  assert.notEqual(b.xp.brew, a.xp.brew);
});
test('a stronger state right after a weaker one gets fresh fights (no 5-second fight cache)', () => {
  const mF = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: cfx.items, xpTable, raids });
  const weakP = { ...pC, skills: { ...pC.skills, life: { level: 1, xp: 0 }, surge: { level: 1, xp: 0 } } };
  const weak = initState(weakP, mF);
  const w = trackRates(weak, pC, mF, ctxC);
  assert.equal(w['combat:magic:strength'].known, false);
  const s = trackRates(stC, pC, mF, ctxC);
  assert.equal(s['combat:magic:strength'].known, true);
  // the same runs worked out on a model that has never fought
  const mN = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: cfx.items, xpTable, raids });
  const strong = delveOf(mN, toPlayer(stC, pC), s['delve:feeble']);
  near(s['delve:feeble'].xp.delve, strong.s.xpPerHour + strong.done * strong.s.clearChance * strong.per);
  // the weak state still has a delve track (runs that pay less), computed from its own player rather than the strong one
  const mW = createModel({ nodes: [], paths: [], encounters: cfx.encounters, mobTypes: cfx.mobTypes, items: cfx.items, xpTable, raids });
  assert.ok(w['delve:feeble'] && w['delve:feeble'].known);
  const wk = delveOf(mW, toPlayer(weak, pC), w['delve:feeble']);
  near(w['delve:feeble'].xp.delve, wk.s.xpPerHour + wk.done * wk.s.clearChance * wk.per);
  assert.ok(w['delve:feeble'].xp.delve < s['delve:feeble'].xp.delve);
  assert.ok(s['delve:feeble'] && s['delve:feeble'].known);
});

// Task 5b: per-track cache. Every track at every state of a seeded random walk must deep-equal (same numbers, same
// key order, same gold notes) a fresh computation with no cache.
import { realisticAccount, SK } from './realistic-account.js';
import { slow } from './slow.js';

test('per-track cache: a 1,000-state random walk and a one-change sweep match the uncached rates exactly', slow, () => {
  const tool = (unlockSkill, extra = {}) => ({ unlockType: 'tool', unlockSkill, tier: 0, ...extra });
  const extraItems = {
    fish_rod_t0: tool('fish'), fish_rod_t3: tool('fish', { tier: 3 }), fish_lucky: tool('fish', { lucky: true }),
    cook_pan_t1: tool('cook', { tier: 1 }), cook_lucky: tool('cook', { lucky: true }), vigor_boots_t2: tool('vigor', { tier: 2 }),
    plunder_lucky: tool('plunder', { lucky: true, shiny: true }), mine_ctool: tool('mine', { ctool: true }),
    lantern_t1: tool('all_skills', { tier: 1 }), lucky_charm_t1: tool('luck'), lucky_charm_t2: tool('fish'), // charms count by name for every skill
    enchanted_lantern_lucky: tool('all_skills', { lucky: true }),
    strike_sword_t1: tool('strike', { tier: 1 }), heft_ctool: tool('heft', { ctool: true }), life_tool_t0: tool('life'),
    slay_tool_t0: tool('slay'), delve_tool_t0: tool('delve'), fortify_tool_t0: tool('fortify'), mine_pick_t2: tool('mine', { tier: 2 }), farm_hoe_t1: tool('farm', { tier: 1 }), spirit_tool_t0: tool('spirit'), dodge_tool_t2: tool('dodge', { tier: 2 }),
    medallion_t2: { unlockType: 'medallion', tier: 2 }, compass_a: { unlockType: 'compass' },
    banner_t1: { tier: 1 }, ledger_t2: { tier: 2 }, beacon_haste_t1: { tier: 1 }, beacon_swift_t0: { tier: 0 },
    glyph_t1: { tier: 1 }, tablet_t0: { tier: 0 },
    test_club: { slot: 'mainhand', crushAttack: 12, meleeStrength: 10, attackSpeed: 3, attackStyle: 'crush' },
    test_bow: { slot: 'mainhand', rangeAttack: 12, rangeStrength: 8, attackSpeed: 3, attackStyle: 'range' }, test_arrow: { slot: 'ammo', ammoType: 'arrow', rangeStrength: 1 },
  };
  // map: tasks walk (sim/walking.js), so the walk's reads (Vigor, the move bonus, satchels, node levers) are checked too
  const { m, p: p0, ctx, xpTable } = realisticAccount({ extraItems, map: true });
  ctx.dungeonRuns = { pilot: 2, keep: 1, short: 2, final: 4, seed: 1 }; // (a few runs a pass: the walk checks the cache, not the figures)
  // melee and range loadouts too, so every style's levels feed a fight
  const { ammo, mainhand, ...armour } = p0.equipmentLoadouts.magic_1;
  const p = { ...p0, equipmentLoadouts: { ...p0.equipmentLoadouts, melee_1: { ...armour, mainhand: 'test_club' }, range_1: { ...armour, mainhand: 'test_bow', ammo: 'test_arrow' } }, bank: [...p0.bank, { itemId: 'test_arrow', qty: 50000 }] };
  // level gates, so the Slay and Delve levels change which fights and runs there are
  m.encounters[1].slayRequired = 25;
  m.raids.list[0].delveLevelRequired = 15;
  m.raids.list[0].slayLevelRequired = 12;
  const ownPool = [
    ...Object.keys(extraItems).filter(k => extraItems[k].unlockType === 'tool').map(k => 'tools:' + k),
    'tools:unknown_tool', 'medallions:medallion_t2', 'compasses:compass_a', 'banners:banner_t1', 'ledgers:ledger_t2',
    'beacons:beacon_haste_t1', 'beacons:beacon_sure_t0', 'beacons:beacon_bounty_t0', 'beacons:beacon_thrift_t0', 'beacons:beacon_swift_t0',
    'glyphs:glyph_t1', 'tablets:tablet_t0', 'relics:telescope_t0', 'relics:shiny_telescope_t3', 'relics:novice_lucky_protractor',
    'relics:expert_lucky_protractor', 'ancientShards:ancient_shard_1', 'ancientShards:ancient_slate', 'chaosShards:chaos_shard_2',
    'spices:spice_a', 'hotsauces:hot_a', 'corruptions:idol_a', 'conduits:conduit_a', 'globes:globe_of_skills_t1', 'questCape:quest_cape',
    'feathers:f1', 'coinPurses:c1', 'log:monster:x', 'log:raid_feeble:x', 'satchels:satchel_a', 'satchels:satchel_b',
    ...['fish', 'cook', 'mine', 'farm', 'fortify', 'vigor', 'plunder', 'luck', 'allSkills', 'strike', 'heft', 'spirit', 'life', 'slay', 'delve', 'dodge', 'alms'].flatMap(s => ['pet:' + s, 'shiny:' + s]),
  ];
  // the Fortress run model (Task 7a): two cals (a run cap keeps the uncached side fast; both sides read the same cal).
  // calA has the lobby's move bonus and satchels, so the state's steps and bag are scaled from it (fix round 1: the
  // move items, satchels and the collector share move the fortify track); calB is an older lobby, left as it was.
  const calA = { steps: { you: 10, clone: 9 }, bag: 28, rare: null, xpBonus: 0, measured: true, maxSeconds: 300, moveBonus: 0.03, satchels: 1 };
  const calB = { steps: { you: 10.5, clone: 9.5 }, bag: 32, rare: [{ 3: 0.01 }, null, null, null, null, null, null], xpBonus: 0, measured: true, maxSeconds: 300 };
  const fctx = { ...ctx, measured: { goldPerAction: ctx.measured.goldPerAction }, fortressCal: calA };
  // the skills whose levels fortress.bestParty or the Fortify XP bonus read (and Fortify itself, to show it isn't)
  const FORT_READS = new Set(['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew', 'vigor', 'luck', 'alms', 'fortify']);
  // one walk ctx in six is the Fortress one, its cal alternating (each check there re-runs the uncached model, ~10 ms)
  let calFlip = false;
  const fortCtx = () => (calFlip = !calFlip) ? fctx : { ...fctx, fortressCal: calB, levers: { luck: 5 } };
  const ctxs = [ctx, 'fortress', { ...ctx, levers: { luck: 0 } }, { ...ctx, levers: { luck: 5, fish: 2 } }, { ...ctx, measured: { ...ctx.measured, goldPerAction: Object.fromEntries(['plunder', 'bard'].flatMap(s => [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(t => [s + ':' + t, 7 + t]))) } },
    // Task 7g2: gold measured for some tiers only (each tier track reads its own tier's figure)
    { ...ctx, measured: { ...ctx.measured, goldPerAction: { 'plunder:0': 3, 'plunder:4': 9, 'bard:1': 2, 'bard:7': 5 } } },
    // node levers (walking.js node odds) and no walking
    { ...ctx, nodeLevers: { fish: { fish0_n0: 3, fish3_n1: -2 }, cook: { cook1_n0: 5 } } }, { ...ctx, noWalk: true }];
  const skills = Object.keys(p.skills);
  const lvXp = l => xpTable.xpForLevel[l];
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const st = initState(p, m);
  st.logTotal = 400; st.logCount = 10;
  let tierTracks = 0;
  const check = (c, i) => {
    const a = { ...c, unknownGold: undefined }, b = { ...c, unknownGold: undefined };
    const got = trackRates(st, p, m, a), want = trackRates(st, p, m, b, { nocache: true });
    assert.deepEqual(Object.keys(got), Object.keys(want), 'track order at step ' + i);
    assert.deepStrictEqual(got, want, 'tracks at step ' + i);
    assert.deepStrictEqual(a.unknownGold, b.unknownGold, 'gold notes at step ' + i);
    // the per-tier skilling tracks (Task 7g2, Ruling AC): one per unlocked tier of every skilling skill
    for (const s of SK) {
      const ids = Object.keys(got).filter(id => id.startsWith('skill:' + s + ':'));
      tierTracks = Math.max(tierTracks, ids.length);
      assert.ok(ids.length >= 1 && !('skill:' + s in got), s + ' tier tracks at step ' + i);
    }
    // the on-demand fight tracks (Task 7d), one per monster
    for (const e of m.encounters) assert.deepStrictEqual(fightTrack(st, p, m, a, e.taskId), fightTrack(st, p, m, b, e.taskId, { nocache: true }), 'fight:' + e.taskId + ' at step ' + i);
    // and batched (fightTracks, as simulate's withFights): the same tracks, one stateParts for all
    const ids = m.encounters.map(e => e.taskId), batch = fightTracks(st, p, m, a, ids);
    for (const id of ids) assert.deepStrictEqual(batch[id], fightTrack(st, p, m, b, id, { nocache: true }), 'batched fight:' + id + ' at step ' + i);
    const pp = toPlayer(st, p);
    for (const s of ['alms', 'fish', 'surge', 'slay', 'fortify']) assert.equal(xpBonusAt(st, p, m, s), m.skilling.xpBonus(pp, s), s + ' XP bonus at step ' + i);
  };
  const change = () => {
    const r = rnd();
    if (r < 0.55) { // a skill gains XP: a level or a few, sometimes a cape threshold
      const s = r < 0.2 ? pick(['luck', 'vigor', 'alms', 'slay', 'delve', 'strike', 'life', 'dodge', 'defend']) : pick(skills);
      const v = st.skills[s];
      const L = levelFor(v.xp, xpTable);
      const xp = rnd() < 0.08 ? pick([50e6, 100e6, 400e6, 500e6]) : (lvXp(Math.min(120, L + 1 + Math.floor(rnd() * (rnd() < 0.3 ? 20 : 3)))) || v.xp) + Math.floor(rnd() * 100);
      st.skills[s] = { xp: Math.max(v.xp, xp), level: v.level };
    } else if (r < 0.8) { const k = pick(ownPool); st.own[k] = st.own[k] >= 0.5 ? (rnd() < 0.5 ? 0.3 : 0) : pick([0.5, 1, 0.7]); }
    else if (r < 0.95) st.logCount = Math.min(st.logTotal, st.logCount + 1 + Math.floor(rnd() * 5));
    else m.combat.setKillFactor(pick([1, 1.1, 0.9]));
  };
  // from the starting levels, each skill alone through level gates and capes (one XP under each cape threshold, then
  // the threshold, so the cape changes on its own where it can)
  const sweepSkills = (tag, fort) => {
    st.skills = { ...initState(p, m).skills };
    for (const s of skills) {
      const v = st.skills[s];
      const steps = [lvXp(levelFor(v.xp, xpTable) + 1), lvXp(25), lvXp(50), lvXp(99), 50e6 - 1, 50e6, 100e6 - 1, 100e6, lvXp(120), 400e6 - 1, 400e6];
      // the Fortress ctx where the skill feeds the fortify track (each check there re-runs the uncached Fortress model)
      const c = fort && FORT_READS.has(s) ? fctx : ctx;
      for (const xp of steps.filter(x => x > v.xp).sort((x, y) => x - y)) { st.skills[s] = { xp, level: v.level }; check(c, tag + ' ' + s + ' ' + xp); }
      st.skills[s] = v; check(c, tag + ' ' + s + '<');
    }
    // gates that need two levels (the Alms×Luck XP perk; the dungeon's Slay and Delve requirements): one at 120, the
    // other through the gate
    const perkLv = [24, 25, 49, 50, 75, 100, 119, 120], raidLv = [11, 12, 13, 14, 15, 16];
    for (const [a, b, ls] of [['alms', 'luck', perkLv], ['luck', 'alms', perkLv], ['delve', 'slay', raidLv], ['slay', 'delve', raidLv]]) {
      const va = st.skills[a], vb = st.skills[b], c = fort && ls === perkLv ? fctx : ctx;
      st.skills[a] = { xp: lvXp(120), level: va.level }; check(c, tag + ' ' + a + ' 120');
      for (const L of ls) { st.skills[b] = { xp: lvXp(L), level: vb.level }; check(c, tag + ' ' + b + ' ' + L); }
      st.skills[a] = va; st.skills[b] = vb;
    }
  };
  sweepSkills('start', true);
  const snap = () => ({ skills: { ...st.skills }, own: { ...st.own }, logCount: st.logCount });
  const pickCtx = () => { const c = pick(ctxs); return c === 'fortress' ? fortCtx() : c; };
  for (let i = 0; i < 1000; i++) {
    change();
    const c = pickCtx();
    check(c, i);
    if (rnd() < 0.2) { // fork: one more change, check it, then go back and check the earlier state again (cache reuse)
      const s0 = snap();
      change(); check(pickCtx(), i + '+');
      Object.assign(st, { skills: s0.skills, own: s0.own, logCount: s0.logCount });
      check(c, i + '<');
    }
  }
  // sweep: every owned key on and off, and every skill up a level and to a cape, one change at a time
  for (const k of ownPool) {
    const was = st.own[k];
    st.own[k] = was >= 0.5 ? 0 : 1; check(fctx, k);
    st.own[k] = was; check(fctx, k + '<');
  }
  sweepSkills('after the walk', false); // the Fortress ctx in the first sweep only: each check there takes ~10 ms
  m.combat.setKillFactor(1);
  assert.equal(tierTracks, 22, 'some processing skill reached all 11 tiers in the walk (each with its Scrap variant, Task 7i)');
});

// Review AR, I2 (Task AR fix 1, item 2): the collector share's TERMS are linear in the share (the XP bonus, the flat
// action seconds, the success sources), but a track's rate is their product over the action time, so it is not. The
// rate at the expected share is therefore not the expected rate, and no "by linearity" claim may be made about the
// collector share in simulate.js. Brew T0 on the fixture: +36% from share 0 to 1, and 1.06% off the chord at 1/2.
test('a track rate is not linear in the collector share (so the rate at the expected share is not the expected rate)', () => {
  const at = c => {
    const q = { ...fx.player, collectionsCount: c, collectionsTotal: 1000 }, s = initState(q, m);
    return trackRates(s, toPlayer(s, q), m, { ad, levers: {}, measured: { goldPerAction: {} } })['skill:brew:t0'].xp.brew;
  };
  const lo = at(0), mid = at(500), hi = at(1000);
  assert.ok(hi > 1.3 * lo, 'the share moves the rate a lot: ' + lo + ' -> ' + hi);
  assert.ok(lo < mid && mid < hi);
  // strictly under the chord (convex in the share here): a random share with mean 1/2 gives a higher expected rate
  assert.ok(mid < 0.995 * (lo + hi) / 2, mid + ' vs the chord ' + (lo + hi) / 2);
  // the terms themselves are linear: the XP bonus
  const b = c => xpBonusAt(initState({ ...fx.player, collectionsCount: c, collectionsTotal: 1000 }, m), fx.player, m, 'brew');
  near(b(500), (b(0) + b(1000)) / 2);
});

// A monster's enchanted tool arrives under its log key; its bonus is the tool's (state.unlockKeyOf), and the cached
// rates see the arrival.
test("a tool owned under its monster's log key rates as the tool owned", () => {
  const items = { enchanted_lantern_t1: { name: '[T1] Enchanted Lantern', type: 'unlock', tier: 0, unlockType: 'tool', unlockSkill: 'all_skills' } };
  const mT = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
  const s0 = initState(fx.player, mT);
  const base = trackRates(s0, fx.player, mT, ctx)['skill:brew:t0'];
  const sLog = { ...s0, own: { ...s0.own, 'log:feeble_rage_slime:enchanted_lantern_t1': 1 } };
  const sTool = { ...s0, own: { ...s0.own, 'tools:enchanted_lantern_t1': 1 } };
  const viaLog = trackRates(sLog, fx.player, mT, ctx)['skill:brew:t0'];
  const viaTool = trackRates(sTool, fx.player, mT, ctx, { nocache: true })['skill:brew:t0'];
  assert.deepStrictEqual(viaLog, viaTool);
  assert.ok(viaLog.xp.brew > base.xp.brew, viaLog.xp.brew + ' vs ' + base.xp.brew);
  assert.equal(xpBonusAt(sLog, fx.player, mT, 'brew'), xpBonusAt(sTool, fx.player, mT, 'brew'));
});

test('a monster\'s raw and processed loot goes to its tier\'s material pool, at its weight share and mean quantity per loot roll', () => {
  // the first monster's table gets 11 more weight of a T0 ore, 2 to 4 at a time: 11 of (W + 11) × 3 per loot roll
  const items = { ...cfx.items, loot_ore: { type: 'raw', skill: 'mine', tier: 0 }, loot_bar: { type: 'processed', skill: 'smith', tier: 0 } };
  const encounters = cfx.encounters.map(e => e.taskId !== A ? e : { ...e,
    lootTable: [...(e.lootTable || []), { itemId: 'loot_ore', weight: 11, quantity: [2, 4] }],
    rareDrops: [...(e.rareDrops || []), { itemId: 'loot_bar', oneInChance: 50, quantity: [1, 1] }] });
  const mL = createModel({ nodes: [], paths: [], encounters, mobTypes: cfx.mobTypes, items, xpTable, raids });
  const sL = initState(pC, mL);
  const base = fightTrack(stC, pC, mC, ctxC, A), t = fightTrack(sL, pC, mL, ctxC, A);
  const W = cfx.encounters.find(e => e.taskId === A).lootTable.reduce((s, x) => s + (x.weight || 0), 0);
  const f = mL.combat.fight(toPlayer(sL, pC), A, { loadoutId: base.src.loadoutId, xpToggle: base.src.xpToggle, potions: {}, noAmmo: true }); // a farm detour fires none
  const rolls = f.killsPerHour * (1 + 2 * (f.corrupt || 0));
  near(t.src.makes['raw:mine:t0'], rolls * 11 / (W + 11) * 3);
  near(t.src.makes['made:smith:t0'], rolls / 50);
  assert.equal((base.src.makes || {})['raw:mine:t0'], undefined);
});
