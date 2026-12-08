// Food and HP (core/sim/food.js): the game's bite rules and the rows that hold a split to the food it can eat.
import test from 'node:test';
import assert from 'node:assert/strict';
import { healBonus, healPerBite, foodSaver, eatSettings, biteRule, bites, saving, refillSaving, killRange, foodRows, HEAL_ROW, REGEN_ROW, TASKS_ROW, capRow, eatCol, refillCol } from '../src/core/sim/food.js';
import { allocate } from '../src/core/sim/allocate.js';

test('food: a bite heals floor((healHP + bonus) × (1 + 0.2 per spice)), the bonus capped at 20 (client _computeHealBonus)', () => {
  assert.equal(healPerBite(6, {}), 6);
  const p = { pets: { life: { normal: 1, shiny: 0 }, allSkills: { normal: 1, shiny: 1 } }, capes: { life: { skillCape: true }, maxCape: true }, unlocks: { spices: { a: true, b: true } } };
  assert.equal(healBonus(p), 5);
  assert.equal(healBonus(p, 12), 17, 'Hearty Meals adds its foodHeal');
  assert.equal(healBonus(p, 40), 20, 'capped');
  assert.equal(healPerBite(6, p), Math.floor(11 * 1.4), '(6 + 5) × 1.4 = 15.4, rounded down');
});

test('food: Food Saver is 2% per Alms tier reached and 5% per Sweet, at most 35%', () => {
  assert.equal(foodSaver({ skills: { alms: { level: 29 } } }), 0.02);
  assert.equal(foodSaver({ skills: { alms: { level: 80 } } }), 0.1);
  assert.equal(foodSaver({ skills: { alms: { level: 120 } }, unlocks: { sweets: { a: 1, b: 1, c: 1, d: 1, e: 1 } } }), 0.35);
});

test('food: a bite is taken at Eat below once its waste is within the limit', () => {
  assert.deepEqual(eatSettings({}), { below: 0.75, waste: 0.25 });
  const set = eatSettings({ autoEatSettings: { hpThreshold: 0.75, maxWaste: 0.1 } });
  // 36 HP, Eat below 75%: HP 27 or less, 9 missing. A 6 HP soup fits whole.
  assert.deepEqual(biteRule(6, 36, set), { trigger: 9, gain: 6 });
  // a 12 HP perch may waste 10%: it waits for 11 missing, and gives those 11
  assert.deepEqual(biteRule(12, 36, set), { trigger: 11, gain: 11 });
  // a 52 HP whale on a 36 HP bar never fits a 10% waste before 47 are missing: more than the bar holds
  assert.equal(biteRule(52, 36, set).trigger, 47);
});

test('food: bites and the saving of a full HP bar', () => {
  const rule = { trigger: 9, gain: 6 };
  assert.equal(bites(8, rule), 0);
  assert.equal(bites(9, rule), 1);
  assert.equal(bites(14, rule), 1);
  assert.equal(bites(15, rule), 2);
  assert.equal(saving(8, rule), 8, 'under the trigger nothing is eaten: the whole damage is saved');
  assert.equal(saving(9, rule), 3);
  assert.equal(saving(14, rule), 8);
  for (let D = 9; D < 200; D++) assert.ok(saving(D, rule) >= rule.trigger - rule.gain && saving(D, rule) < rule.trigger, 'saving(' + D + ') in [trigger − gain, trigger)');
  // uniform kills 1..3 at 5 damage each: savings 5, 10 − 6 = 4, 15 − 12 = 3
  assert.equal(refillSaving(5, 1, 3, rule), 4);
  assert.deepEqual(killRange(40), { min: 20, max: 60 });
});

const fight = (kills, dmg, size = 40) => ({ known: true, xp: { slay: 100 }, luckXp: 0, gold: 0, src: { kind: 'fight', dmgPerKill: dmg, killsPerHour: kills, slayTasksPerHour: kills / size, taskSize: size, playerHP: 36 } });
const skill = (succ, tasks, xp = {}) => ({ known: true, xp, luckXp: 0, gold: 0, src: { kind: 'skill', successActionsPerHour: succ, tasksPerHour: tasks } });

test('foodRows: fights draw their damage, food and refills give it back', () => {
  const p = { autoEatSettings: { hpThreshold: 0.75, maxWaste: 0.1 }, skills: { alms: { level: 1 } } };
  const tracks = { 'combat:melee:accuracy': fight(240, 1.5), 'skill:fish:t0': skill(300, 5), 'skill:plunder:t2': { ...skill(200, 4), src: { ...skill(200, 4).src, failDamagePerHour: 260 } } };
  const F = foodRows(tracks, [{ pool: 'item:life_soup_t1', heal: 6 }], p, 0, { refill: true });
  assert.equal(F.maxHP, 36);
  assert.equal(F.rows[HEAL_ROW].tracks['combat:melee:accuracy'], -360);
  assert.equal(F.rows[HEAL_ROW].tracks['skill:plunder:t2'], -60, 'Plunder loses 260 − 200 HP an hour');
  assert.equal(F.rows[HEAL_ROW].cols[eatCol('item:life_soup_t1')], 6);
  const A = refillSaving(1.5, 20, 60, { trigger: 9, gain: 6 });
  assert.ok(Math.abs(F.rows[HEAL_ROW].cols[refillCol('combat:melee:accuracy')] - A) < 1e-12);
  assert.deepEqual(F.rows[REGEN_ROW], { tracks: { 'skill:fish:t0': 300 }, cols: { [refillCol('combat:melee:accuracy')]: -A } });
  assert.deepEqual(F.rows[TASKS_ROW], { tracks: { 'skill:fish:t0': 5 }, cols: { [refillCol('combat:melee:accuracy')]: -1 } });
  assert.deepEqual(F.rows[capRow('combat:melee:accuracy')], { tracks: { 'combat:melee:accuracy': 6 }, cols: { [refillCol('combat:melee:accuracy')]: -1 } });
  assert.deepEqual(F.cols[eatCol('item:life_soup_t1')], { uses: { 'item:life_soup_t1': 1 } });
  assert.deepEqual(F.pools, ['item:life_soup_t1']);
  assert.equal(foodRows({ 'skill:fish:t0': skill(300, 5) }, [], p), null, 'no track takes damage: no rows');
});

test('foodRows in the split: a fight gets only the hours its food and refills cover', () => {
  const p = { autoEatSettings: { hpThreshold: 0.75, maxWaste: 0.1 }, skills: { alms: { level: 1 } } };
  // Slay XP only from the fight (100/h); the fight takes 360 HP an hour, a soup gives 6, 60 soups held.
  const tracks = { 'combat:melee:accuracy': fight(240, 1.5), 'skill:fish:t0': skill(300, 5, { fish: 50 }) };
  const F = foodRows(tracks, [{ pool: 'item:life_soup_t1', heal: 6 }], p, 0, { refill: true });
  const aux = { cols: F.cols, rows: F.rows, pools: { 'item:life_soup_t1': {} }, stock: { 'item:life_soup_t1': 60 } };
  // 1 hour of fighting needs 360 HP: 60 soups give exactly that with no refill
  const a = allocate(tracks, { xp: { slay: 100 } }, null, null, aux);
  assert.ok(!a.infeasible && !a.error, JSON.stringify(a.infeasible || a.error));
  // refills (fishing between fights) save food, so the best split fishes a little; either way the fight's hour is 1
  const hours = id => a.shares[id] * a.finish;
  assert.ok(Math.abs(hours('combat:melee:accuracy') - 1) < 1e-9);
  assert.ok(a.finish >= 1 - 1e-9);
  // with 30 soups the fight needs refills for the rest: 180 HP from refills of saving A each, one fish task per refill
  const b = allocate(tracks, { xp: { slay: 100 } }, null, null, { ...aux, stock: { 'item:life_soup_t1': 30 } });
  const A = refillSaving(1.5, 20, 60, { trigger: 9, gain: 6 });
  // a refilled fight task still eats: 6 tasks an hour save at most 6 A < 180, so one hour of fighting cannot be fed
  assert.ok(6 * A < 180);
  assert.ok(b.infeasible, 'the Slay XP cannot be reached on 30 soups');
  // with no food at all and no skilling the fight cannot run
  const c = allocate({ 'combat:melee:accuracy': fight(240, 1.5) }, { xp: { slay: 100 } }, null, null, { cols: {}, rows: foodRows({ 'combat:melee:accuracy': fight(240, 1.5) }, [], p).rows });
  assert.ok(c.infeasible);
});

test('foodRows without refills (the split\'s): one row, every HP of damage eaten', () => {
  const p = { autoEatSettings: { hpThreshold: 0.75, maxWaste: 0.1 }, skills: { alms: { level: 10 } } };
  const tracks = { 'combat:melee:accuracy': fight(240, 1.5), 'skill:fish:t0': skill(300, 5, { fish: 50 }), 'skill:plunder:t2': { ...skill(200, 4), src: { ...skill(200, 4).src, failDamagePerHour: 260 } } };
  const F = foodRows(tracks, [{ pool: 'made:cook:t0', heal: 6 }], p);
  assert.deepEqual(Object.keys(F.rows), [HEAL_ROW]);
  assert.deepEqual(Object.keys(F.cols), [eatCol('made:cook:t0')]);
  // Alms 10: Food Saver 2%, so a food covers 6 / 0.98 HP
  assert.deepEqual(F.rows[HEAL_ROW], { tracks: { 'combat:melee:accuracy': -360, 'skill:plunder:t2': -60 }, cols: { [eatCol('made:cook:t0')]: 6 / 0.98 } });
  // 60 foods cover 360 / 0.98 HP: the fight's 100 Slay XP takes 1 hour and eats 58.8 of them
  const a = allocate({ 'combat:melee:accuracy': tracks['combat:melee:accuracy'] }, { xp: { slay: 100 } }, null, null, { cols: F.cols, rows: { [HEAL_ROW]: { tracks: { 'combat:melee:accuracy': -360 }, cols: F.rows[HEAL_ROW].cols } }, pools: { 'made:cook:t0': {} }, stock: { 'made:cook:t0': 60 } });
  assert.ok(Math.abs(a.finish - 1) < 1e-9 && Math.abs(a.production[eatCol('made:cook:t0')] - 58.8) < 1e-9, JSON.stringify([a.finish, a.production]));
});
