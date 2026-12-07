import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSkillingModel } from '../src/core/skilling.js';
import { createCombatModel } from '../src/core/combat.js';
import { createEconomy } from '../src/core/economy.js';
import { createValuation } from '../src/core/valuation.js';

const fx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const items = { ...fx.items, raw_shrimp: { type: 'raw', skill: 'fish' }, shrimp: { ...fx.items.shrimp, type: 'processed', skill: 'cook' }, gold: { type: 'currency' }, small_lamp: { xpFlat: 1000 } };
const ad = {
  fish: { type: 'gathering', activities: [{ id: 'raw_shrimp', level: 1, baseQty: 60, successXP: 10 }] },
  cook: { type: 'processing', activities: [{ id: 'shrimp', level: 1, baseQty: 50, successXP: 10 }] },
};
const skilling = createSkillingModel({ items, raidTrees: {}, nodesById: {}, activitiesData: ad });
const combat = createCombatModel({ items, mobTypes: fx.mobTypes, encounters: fx.encounters, skilling });
const econ = createEconomy({ items, skilling });
const V = createValuation({ skilling, combat, encounters: fx.encounters });
const p = { ...fx.player, skills: { ...fx.player.skills, fish: { level: 1, xp: 0 }, cook: { level: 1, xp: 0 } } };
const recipe = (s, a) => (s === 'cook' && a === 'shrimp' ? { input: 'raw_shrimp', output: 'shrimp' } : null);

function ctx(stock) {
  const have = id => stock[id] || 0;
  const rates = { ...V.bestRates(p, ad), alms: 500 };
  const c = econ.context({ p, ad, rates, goldPerHour: 500, have, collected: () => true, recipe, horizonHours: 100 });
  return { c, o: { activitiesData: ad, econ: c, goldPerHour: 500, recipe, have } };
}

test('gold is worth Alms hours; inputs are worth the Scrap XP they save; food is worth its raw input', () => {
  const { c } = ctx({});
  assert.ok(Math.abs(c.value('gold') - 1 / 500) < 1e-12);
  assert.ok(c.value('raw_shrimp') > 0);
  assert.equal(c.value('shrimp'), c.value('raw_shrimp'));
  assert.ok(c.value('small_lamp') > 0);
});

test('lots of stock makes more of an input worth less', () => {
  assert.ok(ctx({ raw_shrimp: 1e7 }).c.value('raw_shrimp') < ctx({}).c.value('raw_shrimp'));
});

test('a cooking task counts the raw fish it uses; a fishing task counts the fish it makes', () => {
  const { o } = ctx({ raw_shrimp: 100 });
  const cook = V.optionValue(p, { kind: 'skill', task: { skill: 'cook', type: 'processing', activityId: 'shrimp', quantity: 50, input: 'raw_shrimp', output: 'shrimp' } }, o);
  assert.ok(cook.parts.some(x => /Inputs used/.test(x.label) && x.hours < 0));
  const fish = V.optionValue(p, { kind: 'skill', task: { skill: 'fish', type: 'gathering', activityId: 'raw_shrimp', quantity: 60 } }, o);
  assert.ok(fish.parts.some(x => x.label === 'Items made' && x.hours > 0));
});

test('a slay task counts drops (gold, ore) and the food it eats', () => {
  const { o } = ctx({});
  const v = V.optionValue(p, { kind: 'slay', task: { taskId: 'feeble_acid_slime', killTarget: 50, killCount: 0 } }, o);
  assert.ok(v && !v.unsafe);
  assert.ok(v.parts.some(x => x.label === 'XP'));
});

test('goals raise the value of missing materials and their inputs until you have enough', () => {
  const recipe2 = (s, a) => (s === 'cook' && a === 'shrimp' ? { input: 'raw_shrimp', output: 'shrimp' } : null);
  const mk = (stock, goals) => econ.context({ p, ad, rates: { ...V.bestRates(p, ad) }, goldPerHour: 500, have: id => stock[id] || 0, collected: () => true, recipe: recipe2, horizonHours: 100, goals });
  const base = mk({}, null);
  const withGoal = mk({}, { shrimp: { need: 10, unit: 5 } });
  assert.equal(withGoal.value('shrimp'), 5);
  assert.equal(withGoal.value('raw_shrimp'), 5); // input of a goal item
  assert.equal(mk({ shrimp: 10 }, { shrimp: { need: 10, unit: 5 } }).value('shrimp'), base.value('shrimp'));
});

// Task R: Luck XP of a lucky task = the task's full (doubled) XP. tips.json: "Every rolled task has a small chance to
// be Lucky: 2x XP, 2x rewards, and no failed actions. XP from a Lucky task also grants Luck XP."
test('a lucky skilling task pays Luck XP equal to its full (doubled) XP', () => {
  const { o } = ctx({});
  const task = { skill: 'fish', type: 'gathering', activityId: 'raw_shrimp', quantity: 60 };
  const v = V.optionValue(p, { kind: 'skill', task: { ...task, lucky: true } }, o);
  const r = skilling.taskRates(p, { ...task, lucky: true });
  assert.ok(r.xp > 0);
  assert.equal(v.xp.fish, r.xp);
  assert.equal(v.xp.luck, r.xp);
  // a normal task pays no Luck XP
  assert.equal(V.optionValue(p, { kind: 'skill', task }, o).xp.luck, undefined);
});
// changelog v0.9.0: "Lucky slay tasks now grant Luck XP equal to both the doubled chosen-skill XP per hit and the
// doubled slay XP per kill"; slay tooltip: "2x slay XP, 2x combat XP for your training focus, +Luck XP equal to both".
test('a lucky slay task pays Luck XP equal to 2 × (Slay + focus XP) per kill', () => {
  const { o } = ctx({});
  const t = { taskId: 'feeble_acid_slime', killTarget: 50, killCount: 0 };
  const n = V.optionValue(p, { kind: 'slay', task: t }, o), l = V.optionValue(p, { kind: 'slay', task: { ...t, lucky: true } }, o);
  assert.ok(n && l && !l.unsafe);
  const f = combat.bestFight(p, t.taskId);
  const focus = Object.keys(l.xp).find(s => s !== 'slay' && s !== 'luck' && Math.abs(l.xp[s] - 2 * n.xp[s]) < 1e-9 && n.xp[s] > 0);
  assert.ok(focus, JSON.stringify([n.xp, l.xp]));
  assert.ok(Math.abs(l.xp.slay - 2 * n.xp.slay) < 1e-9);
  assert.ok(Math.abs(l.xp.luck - 2 * (f.xpPerKill.slay + f.xpPerKill[focus]) * 50) < 1e-9, l.xp.luck + ' vs ' + 2 * (f.xpPerKill.slay + f.xpPerKill[focus]) * 50);
  assert.ok(Math.abs(l.xp.luck - (l.xp.slay + l.xp[focus])) < 1e-9);
});

// Task 7d (Ruling Y): a chest comes from a completed Treasure Scroll, not from each Discover action, so a Discover task
// is not worth chest log slots or D tools per action (the chest value block is gone until treasure scrolls are modelled).
test('a Discover task values no chest log slots or D tools per action', () => {
  const adD = { ...ad, discover: { type: 'gathering', activities: [{ id: 'dig0', tier: 0, level: 1, baseQty: 60, successXP: 10 }] } };
  const sk = createSkillingModel({ items, raidTrees: {}, nodesById: {}, activitiesData: adD });
  const VD = createValuation({ skilling: sk, combat, encounters: fx.encounters });
  const pD = { ...p, skills: { ...p.skills, discover: { level: 1, xp: 0 } } };
  const rates = { ...VD.bestRates(pD, adD), alms: 500 };
  const c = econ.context({ p: pD, ad: adD, rates, goldPerHour: 500, have: () => 0, collected: () => false, recipe, horizonHours: 100 });
  let asked = 0;
  const o = { activitiesData: adD, econ: c, goldPerHour: 500, recipe, have: () => 0, logCost: () => { asked++; return 100; } };
  const v = VD.optionValue(pD, { kind: 'skill', task: { skill: 'discover', type: 'gathering', activityId: 'dig0', tier: 0, quantity: 60 } }, o);
  assert.ok(v && !v.parts.some(x => /Chest|D tools/.test(x.label)), JSON.stringify(v && v.parts));
  assert.equal(asked, 0);
});
