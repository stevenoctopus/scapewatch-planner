import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSkillingModel } from '../src/core/skilling.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-brew.json', import.meta.url)));
const nodesById = { shiverhaven_apothecary: { id: 'shiverhaven_apothecary', activities: [{ skill: 'brew', activityId: 'unf_mystic_potion', levelRequired: 1 }] } };
const raidTrees = {
  delve: { nodes: [{ id: 'delve_n1', effect: 'minHit', value: 1 }] },
  fortify: { nodes: [{ id: 'fortify_n2', effect: 'moveSpeedPct', value: 0.25 }] },
};

test('action time matches the real game exactly (Brew, from a recorded action)', () => {
  const m = createSkillingModel({ items: {}, raidTrees, nodesById, activitiesData: fx.activitiesData });
  const d = m.durationFor(fx.player, 'brew', 1);
  assert.ok(Math.abs(d - fx.actionStart.duration) < 1e-9, d + ' vs ' + fx.actionStart.duration);
});

test('success, XP bonus and task estimate follow the rules', () => {
  const m = createSkillingModel({ items: {}, raidTrees, nodesById, activitiesData: fx.activitiesData });
  const collector = 73 / 2368;
  assert.ok(Math.abs(m.successChance(fx.player, 'brew', 1) - (70 + 9 + collector * 10) / 100) < 1e-12);
  assert.ok(Math.abs(m.xpBonus(fx.player, 'brew') - collector * 0.1) < 1e-12);
  const r = m.taskRates(fx.player, fx.currentTask);
  assert.equal(r.req, 1);
  assert.ok(Math.abs(r.actions - 77 / r.success) < 1e-9);
  assert.ok(r.xpPerHour > 0);
});

test('tools, ledgers and the 2-second floor', () => {
  const items = {
    fishing_rod_t4: { unlockType: 'tool', unlockSkill: 'fish', tier: 4 },
    gauntlet_ledger_t1: { tier: 0 },
  };
  const p = { skills: { fish: { level: 99 }, vigor: { level: 99 } }, unlocks: { tools: { fishing_rod_t4: true }, ledgers: { gauntlet_ledger_t1: true } }, collectionsCount: 0, collectionsTotal: 1 };
  const m = createSkillingModel({ items, raidTrees: {}, nodesById: {} });
  // base 9.02, tool -0.4, ledger -0.1, vigor -0.5, success overflow 70+98+1+1=170 → -3.5s
  assert.ok(Math.abs(m.durationFor(p, 'fish', 1) - 4.52) < 1e-9);
  assert.ok(Math.abs(m.xpBonus(p, 'fish') - (0.025 + 0.0025)) < 1e-12);
  // with lots of ledgers the time hits the 2s floor and the excess becomes double-gather (+3%/s)
  const many = {}; for (let i = 0; i < 30; i++) { items['l' + i] = { tier: 0 }; many['l' + i] = true; }
  const p2 = { ...p, unlocks: { tools: p.unlocks.tools, ledgers: many } };
  const m2 = createSkillingModel({ items, raidTrees: {}, nodesById: {} });
  assert.equal(m2.durationFor(p2, 'fish', 1), 2);
  assert.ok(Math.abs(m2.doubleOrSave(p2, 'fish', 1) - (0.31 + 1.83 * 0.03)) < 1e-9); // 31 sources + 1.83s past the floor
});

test('processing without enough inputs is valued at half XP for the scrap part', () => {
  const m = createSkillingModel({ items: {}, raidTrees, nodesById, activitiesData: fx.activitiesData });
  const full = m.taskRates(fx.player, fx.currentTask);
  const none = m.taskRates(fx.player, fx.currentTask, { haveInputs: 0 });
  assert.ok(Math.abs(none.xpPerAction - full.xpPerAction / 2) < 1e-9);
  assert.equal(none.scrapShare, 1);
});

// Ruling V (changelog v0.9.87, Sep 14 2026: "Lucky tasks no longer run at double speed. They still give 2x XP, 2x
// rewards and no failed actions"): a lucky action never fails and makes the progress of a successful normal action.
test('a lucky action makes the progress of a successful normal action (no double speed), at 2x XP', () => {
  const m = createSkillingModel({ items: {}, raidTrees, nodesById, activitiesData: fx.activitiesData });
  // processing (Brew): 1 progress per lucky action
  const n = m.taskRates(fx.player, fx.currentTask), l = m.taskRates(fx.player, { ...fx.currentTask, lucky: true });
  assert.equal(l.success, 1);
  assert.equal(l.progressPerAction, 1);
  assert.ok(Math.abs(l.actions - 77) < 1e-9);
  assert.ok(Math.abs(l.xpPerAction - 2 * m.baseXp('brew', fx.currentTask.activityId) * (1 + m.xpBonus(fx.player, 'brew'))) < 1e-9);
  // a lucky task: as many actions as the normal task's successes, each at 2x the success XP
  assert.ok(Math.abs(l.actions - n.actions * n.success) < 1e-9);
  // gathering: 1 + double-gather per lucky action, as a successful normal one
  const ad = { fish: { activities: [{ id: 'shrimp', level: 1, successXP: 10 }] } };
  const mf = createSkillingModel({ items: {}, raidTrees, nodesById: {}, activitiesData: ad });
  const pf = { ...fx.player, skills: { ...fx.player.skills, fish: { level: 40, xp: 0 } } };
  const task = { skill: 'fish', activityId: 'shrimp', quantity: 60 };
  const ln = mf.taskRates(pf, { ...task, lucky: true }, { req: 1, successXP: 10 });
  const dbl = mf.doubleOrSave(pf, 'fish', 1);
  assert.ok(dbl > 0, 'double gather ' + dbl);
  assert.ok(Math.abs(ln.progressPerAction - (1 + dbl)) < 1e-12);
  assert.ok(Math.abs(ln.actions - 60 / (1 + dbl)) < 1e-9);
});

// Double gather (the owner, 8 Dec 2026: "double gather gives double xp too. atlas is correct"): the second item pays
// its success XP, so a gathering action's XP is success × XP × (1 + double) plus the failed share; a task's XP per
// item is unchanged by double gather. Processing's material save pays nothing extra.
test('the second item of a double gather pays its success XP', () => {
  const ad = { fish: { activities: [{ id: 'shrimp', level: 1, successXP: 10 }] }, cook: { activities: [{ id: 'shrimp', level: 1, successXP: 10 }] } };
  const m = createSkillingModel({ items: {}, raidTrees, nodesById: {}, activitiesData: ad });
  const p = { ...fx.player, skills: { ...fx.player.skills, fish: { level: 40, xp: 0 }, cook: { level: 40, xp: 0 } } };
  const dbl = m.doubleOrSave(p, 'fish', 1), s = m.successChance(p, 'fish', 1), b = 1 + m.xpBonus(p, 'fish');
  assert.ok(dbl > 0, 'double gather ' + dbl);
  const r = m.taskRates(p, { skill: 'fish', activityId: 'shrimp', quantity: 60 }, { req: 1, successXP: 10 });
  assert.ok(Math.abs(r.xpPerAction - (s * 10 * (1 + dbl) + (1 - s) * 1) * b) < 1e-9, String(r.xpPerAction));
  const l = m.taskRates(p, { skill: 'fish', activityId: 'shrimp', quantity: 60, lucky: true }, { req: 1, successXP: 10 });
  assert.ok(Math.abs(l.xpPerAction - 2 * 10 * (1 + dbl) * b) < 1e-9, String(l.xpPerAction));
  // a lucky task's XP: 2x the success XP per item, whatever the double share
  assert.ok(Math.abs(l.xp - 60 * 2 * 10 * b) < 1e-6, String(l.xp));
  const a = m.activityRate(p, 'fish', ad.fish.activities[0]);
  assert.ok(Math.abs(a.xpPerProgress - r.xpPerAction / r.progressPerAction) < 1e-9);
  // processing: material save pays no XP
  const c = m.taskRates(p, { skill: 'cook', activityId: 'shrimp', quantity: 40, type: 'processing' }, { req: 1, successXP: 10 });
  const sc = m.successChance(p, 'cook', 1);
  assert.ok(m.doubleOrSave(p, 'cook', 1) > 0);
  assert.ok(Math.abs(c.xpPerAction - (sc * 10 + (1 - sc) * 1) * (1 + m.xpBonus(p, 'cook'))) < 1e-9);
});
