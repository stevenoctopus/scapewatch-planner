// The solver's rule model (src/solver/rules): the game's own modules loaded from the game script, the register of
// server-side rules, and the build fingerprints.
//
// The first group needs no game files: it checks the loader on a hand-made script. The second group runs the game's
// real modules against the numbers the wiki, the Atlas and the project's own measurements publish, so a published
// statement the current build no longer agrees with fails here. It skips where the game files are missing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { constantsSource, loadGameRules, moduleSources, loadGame } from '../src/solver/rules/gameRules.js';
import { REGISTER, registered, registerFaults } from '../src/solver/rules/register.js';
import { fingerprints, rulesChanged } from '../src/solver/rules/fingerprint.js';
import { game, account, gameMissing, gameText } from './solver/game.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, a + ' is not ' + b);

// --- A hand-made script: the loader finds the modules, runs them, and refuses what is not a rules module ---

const TAIL = '(typeof window!="undefined"?window:typeof globalThis!="undefined"?globalThis:this)';
const mod = (name, body) => '(function(e){"use strict";var o={' + body + '};typeof module!="undefined"&&module.exports&&(module.exports=o),e&&(e.' + name + '=o)})' + TAIL;
const CONSTS = 'RELEASE_DATE_ISO:"x",MAX_LEVEL:99,XP_HARD_CAP:5e8,SUCCESS_BASE:70,MIN_ACTION_DURATION:2,PET_XP_DIVISOR:1e7,note:"a } brace in a string",' +
  'successRate(e,t,a){return Math.min(100,this.SUCCESS_BASE+Math.max(0,e-t)+(a||0))},luckChance(){return .005},actionDurationFinal(e){return Math.max(this.MIN_ACTION_DURATION,e)},chestDToolOneIn(e){return 300-20*e}';
const script = (consts = CONSTS, client = 'connected:!1,initialized:!1,skills:{},rate:function(s,r){return q.successRate(this.skills[s].level,r,0)/100},talents:function(){return window.RaidTreeEffects.sum()},draw:function(){return document.body}') =>
  '(function(){const n=new WeakMap,q={' + consts + '};typeof module!="undefined"&&module.exports&&(module.exports=q),' +
  mod('CombatMath', 'hit:function(){return q.MAX_LEVEL}') + ',' + mod('RaidTreeEffects', 'sum:function(){return 7}') + ',' +
  mod('EffectiveLevel', 'x:1') + ',' + mod('SpecialEffects', 'x:2') + ';var z=1,d={' + client + '},after={x:1},' +
  'p={_container:null,_built:!1,_perksWrap:null,count:function(){return Object.keys(d.skills).length*q.MAX_LEVEL},draw:function(){return document.body}};})();';

test('the Constants module is cut out of the script whole, braces in strings and all', () => {
  const { name, src } = constantsSource(script());
  assert.equal(name, 'q');
  assert.ok(src.startsWith('{RELEASE_DATE_ISO:') && src.endsWith('chestDToolOneIn(e){return 300-20*e}}'));
});

test('the loaded rules are the script\'s own values and functions, frozen', () => {
  const G = loadGameRules(script());
  assert.equal(G.MAX_LEVEL, 99);
  assert.equal(G.successRate(50, 40, 5), 85);
  assert.throws(() => { 'use strict'; G.MAX_LEVEL = 1; });
});

test('a rule that keeps its working in the cache declared beside the Constants object finds that cache', () => {
  const G = loadGameRules(script(CONSTS + ',counted(e){var i=n.get(e);return i||(i={keys:Object.keys(e).length},n.set(e,i)),i}'));
  const items = { a: 1, b: 2 };
  assert.equal(G.counted(items).keys, 2);
  assert.equal(G.counted(items), G.counted(items)); // the same cached answer, as in the game
});

test('each shared module is found by the name it registers under, and runs against the rules', () => {
  assert.deepEqual(Object.keys(moduleSources(script())).sort(), ['CombatMath', 'EffectiveLevel', 'RaidTreeEffects', 'SpecialEffects']);
  const { modules } = loadGame(script());
  assert.equal(modules.CombatMath.hit(), 99);
});

test('a shared module\'s rolls come from the source the loader is given, and from Math.random until then', () => {
  const text = script().replace('hit:function(){return q.MAX_LEVEL}', 'hit:function(){return q.MAX_LEVEL},roll:function(){return Math.random()+Math.floor(1.5)}');
  const g = loadGame(text);
  const free = g.modules.CombatMath.roll();
  assert.ok(free >= 1 && free < 2);
  const draws = [0.25, 0.75];
  g.rollWith(() => draws.shift());
  assert.equal(g.modules.CombatMath.roll(), 1.25);
  assert.equal(g.modules.CombatMath.roll(), 1.75);
  g.rollWith(null);
  assert.ok(g.modules.CombatMath.roll() < 2);
  // a new source is given with the one it takes the place of, so that a borrower can put it back
  const mine = () => 0.5, other = () => 0.25;
  assert.equal(g.rollWith(mine), null);
  assert.equal(g.rollWith(other), mine);
  assert.equal(g.rollWith(null), other);
});

test('a client copy answers from its own state; a method that touches the page throws instead of acting', () => {
  const { newClient } = loadGame(script());
  const a = newClient(), b = newClient();
  a.skills = { mine: { level: 50 } }; b.skills = { mine: { level: 45 } };
  near(a.rate('mine', 40), 0.80); near(b.rate('mine', 40), 0.75); // two copies do not share state
  assert.equal(a.talents(), 7); // window is the modules object
  assert.throws(() => a.draw());
});

test('a client method that names a shared module bare, as the game does on its page, reaches that module', () => {
  const { newClient } = loadGame(script(CONSTS, 'connected:!1,initialized:!1,top:function(){return CombatMath.hit()+1}'));
  assert.equal(newClient().top(), 100);
});

test('a script whose rules module reaches for the page or the network is refused, not run', () => {
  assert.throws(() => loadGameRules(script(CONSTS + ',bad(){return fetch("x")}')), /mentions "fetch"/);
  assert.throws(() => loadGameRules(script(CONSTS + ',bad(){return this.constructor}')), /mentions "constructor"/);
  assert.throws(() => loadGame(script(CONSTS, 'connected:!1,initialized:!1,bad:function(){return eval("1")}')), /client state object mentions "eval"/);
  assert.throws(() => loadGameRules('var a={b:1}'), /not found/);
  assert.throws(() => loadGameRules(script('RELEASE_DATE_ISO:"x",MAX_LEVEL:99')), /lacks XP_HARD_CAP/);
});

test('fingerprints name the rule that changed between two builds and nothing else', () => {
  const was = fingerprints(script());
  assert.deepEqual(rulesChanged(was, fingerprints(script())), []);
  const now = fingerprints(script(CONSTS.replace('PET_XP_DIVISOR:1e7', 'PET_XP_DIVISOR:2e7').replace('300-20*e', '300-25*e') + ',NEW_RULE:1'));
  assert.deepEqual(rulesChanged(was, now).sort(), ['rule added: NEW_RULE', 'rule changed: PET_XP_DIVISOR', 'rule changed: chestDToolOneIn']);
});

test('a panel copy reads the client copy it is given and the rules; drawing throws', () => {
  const { newClient, newPanel } = loadGame(script());
  const d = newClient();
  d.skills = { mine: { level: 3 }, fish: { level: 4 } };
  const p = newPanel(d);
  assert.equal(p.count(), 2 * 99);
  assert.throws(() => p.draw());
  assert.equal(newPanel(newClient()).count(), 0, 'each panel copy reads its own client copy');
});

test('the register is well formed: every rule has a source and a status, every open rule says how it gets settled', () => {
  assert.deepEqual(registerFaults(), []);
  assert.equal(registered('lucky.mirrorPastCap').status, 'steven');
  assert.throws(() => registered('no.such.rule'));
  // an unknown rule never carries a value the solver could use without choosing a side
  for (const r of REGISTER) if (r.status === 'unknown') assert.ok(r.bound && r.plan, r.id);
});

test('XP rounding is settled by the server\'s own messages: measured, and read the same by the bound and the route', () => {
  const r = registered('xp.rounding');
  assert.equal(r.status, 'measured');
  assert.match(r.rule, /carries|carried/);
  assert.match(r.bound, /not rounded|no amount is rounded/);
  assert.equal(r.plan, undefined);
});

test('PvP is left out of the model by Steven\'s decision: one rule, and no PvP question stays open', () => {
  assert.equal(registered('pvp.ignored').status, 'steven');
  assert.deepEqual(REGISTER.filter(r => r.id.startsWith('pvp.')).map(r => r.id), ['pvp.ignored']);
});

// --- The game's real modules against what is published ---

const skip = gameMissing() || false; // (node:test skips on null as well)

test('the game script on file is the build the solver was last checked against', { skip }, () => {
  const was = JSON.parse(readFileSync(new URL('../src/solver/rules/fingerprints.json', import.meta.url), 'utf8'));
  // (when this fails the game has been updated: read the named rules, then `node scripts/rules-check.mjs --write`)
  assert.deepEqual(rulesChanged(was, fingerprints(gameText())), []);
});

test('XP: 99 at 50M, 120 at 400M for the five long skills, 500M hard cap, tier XP doubling every two tiers', { skip }, () => {
  const { G } = game();
  assert.equal(G.xpAtMaxLevelFor('mine'), 5e7);
  for (const s of ['slay', 'delve', 'fortify', 'luck', 'alms']) { assert.equal(G.maxLevelFor(s), 120); assert.equal(G.xpAtMaxLevelFor(s), 4e8); }
  assert.equal(G.XP_HARD_CAP, 5e8);
  assert.equal(G.MAX_TOTAL_LEVEL, 25 * 99 + 5 * 120);
  assert.equal(G.activitySuccessXP(10, 2), 20); // Atlas: successXP = floor(base x 2^(tier/2))
  assert.equal(G.activitySuccessXP(10, 1), 14);
  assert.equal(G.activityFailXP(20), 2); // 10% of success XP
  assert.equal(G.activityFailXP(5), 1); // never below 1
});

test('capes: 50M XP; trimmed at 100M, or level 120 for the long skills', { skip }, () => {
  const { G } = game();
  assert.equal(G.SKILL_CAPE_XP, 5e7);
  assert.equal(G.trimmedCapeEarned('mine', 99, 1e8), true);
  assert.equal(G.trimmedCapeEarned('mine', 99, 1e8 - 1), false);
  assert.equal(G.trimmedCapeEarned('slay', 120, 4e8), true);
  assert.equal(G.trimmedCapeEarned('slay', 119, 3.9e8), false);
});

test('pets and lucky tools: the published divisors', { skip }, () => {
  const { G } = game();
  near(G.petChance(1000), 1 / 10000); // Atlas: a single roll is never better than 1 in 10,000 ...
  assert.equal(G.PET_BATCH_CAP, 1000); // ... because a gain counts at most 1,000 XP
  assert.equal(G.PET_SHINY_CHANCE, 0.2);
  near(G.allSkillsPetNormalChance(1), 1e-8); near(G.allSkillsPetShinyChance(1), 2e-9);
  assert.equal(G.LUCKY_TOOL_XP_DIVISOR, 1e6); assert.equal(G.LUCKY_LANTERN_XP_DIVISOR, 1e7); assert.equal(G.LUCKY_LANTERN_SHINY_DIVISOR, 5e7);
});

test('action time and success, the Atlas\'s worked examples', { skip }, () => {
  const { G } = game();
  near(G.actionDuration(1), 10); near(G.actionDuration(99), 9.02);
  assert.equal(G.successRate(40, 40, 0), 70); // 70% at the requirement
  assert.equal(G.successRate(50, 40, 20), 100); // levels over plus sources of 30 reach 100%
  near(G.successSpeedReduction(80, 40, 0), 0.5); // raw 110%: each action 0.5 s faster
  // "Level 50 starts at 9.5 s. With 8 s of cuts you'd be at 1.5 s: the action runs at 2.0 s and the extra 0.5 s
  //  becomes +1.5% double gather."
  assert.equal(G.actionDurationFinal(9.5, 0, 8, 0), 2);
  near(G.durationOverflowExcess(9.5, 0, 8, 0) * G.DURATION_OVERFLOW_DOUBLE_PER_SEC, 0.015);
  near(G.durationOverflowExcess(9.5, 0, 8, 0) * G.DURATION_OVERFLOW_SAVE_PER_SEC, 0.0075);
  assert.equal(G.MAX_DOUBLE_GATHER, 0.85); assert.equal(G.MAX_MATERIAL_SAVE, 0.55);
});

test('the client model on a bare account: level 50 at a level-40 activity', { skip }, () => {
  const d = account({ mine: 50 });
  near(d.actionDurationFor('mine', 40), 9.5); // 9.51 less Vigor level 1's 0.01 s
  near(d.successChanceFor('mine', 40), 0.80);
  assert.equal(d.doubleGatherOrSaveFor('mine', 40), 0);
  assert.equal(d.getSkillXpBonus('mine'), 0);
});

test('the client model counts each owned source as the game does', { skip }, () => {
  const d = account({ mine: 50 });
  d.unlocks.tools = { enchanted_pickaxe_t1: true, enchanted_lantern_t1: true };
  d.unlocks.ledgers = { gauntlet_ledger_t1: true };
  d.pets = { mine: { normal: 1, shiny: 0 } };
  // sources: pet 1 + tools 2 + Ledger 1 = 4
  near(d.successChanceFor('mine', 40), 0.84);
  near(d.doubleGatherOrSaveFor('mine', 40), 0.04);
  // time: 9.51 - pet 0.1 - two T1 tools 0.2 - Ledger 0.1 - Vigor 0.01
  near(d.actionDurationFor('mine', 40), 9.10);
  // XP: pickaxe T1 0.5% + lantern T1 0.5% + pet 0.25% + Ledger T1 0.25%
  near(d.getSkillXpBonus('mine'), 0.015);
  // a tool of another skill counts for nothing here
  d.unlocks.tools.enchanted_rod_t1 = true;
  near(d.successChanceFor('mine', 40), 0.84);
});

test('the client model: a full log gives the whole Collector bonus', { skip }, () => {
  const d = account({ mine: 50 });
  d.collectionsTotal = 2368; d.collectionsCount = 2368;
  near(d.successChanceFor('mine', 40), 0.90); // +10 success sources
  near(d.actionDurationFor('mine', 40), 8.5); // -1 s
  near(d.doubleGatherOrSaveFor('mine', 40), 0.10);
  near(d.getSkillXpBonus('mine'), 0.10);
  d.collectionsCount = 1184; // half the log, half of each
  near(d.actionDurationFor('mine', 40), 9.0);
});

test('Lucky chance: the published default, caps and what sits on top of them', { skip }, () => {
  const { G } = game();
  near(G.luckChance(0, 0, 1), 0.0051); // Atlas: default 0.51%
  near(G.luckChance(5, 30, 120), 0.0421); // Atlas: maxed skilling 4.21% at Luck 120 before extras
  near(G.luckChance(5, 200, 120), 0.05); // capped at 5%
  near(G.luckChance(0, 200, 120, G.LUCK_MAX_CHANCE_SLAY), 0.03); // 3% on slay
  near(G.luckChance(5, 200, 120, undefined, 0.024), 0.074); // telescopes, Protractors and lucky tools add past the cap
});

test('levers, credits and task size', { skip }, () => {
  const { G } = game();
  near(G.leverMultiplier(1), 1.25);
  assert.equal(G.totalCreditCostToPosition(5), 775); assert.equal(G.totalCreditCostToPosition(-5), 775);
  assert.equal(G.individualCreditCostToPosition(5), 155);
  assert.equal(G.STARTING_REROLL_CREDITS, 200); assert.equal(G.REROLL_COST, 5); assert.equal(G.SLAY_REROLL_COST, 10);
  // Atlas: total level 526 adds 5 x 6, so gathering's base is 90 and tasks roll 45 to 135
  const base = G.DEFAULT_GATHER_QUANTITY + Math.floor(526 / G.QUANTITY_MILESTONE_INTERVAL) * G.QUANTITY_BONUS_GATHER;
  assert.deepEqual(G.quantityRange(G.adjustedBaseQuantity(base, 0)), { min: 45, max: 135 });
  assert.equal(G.adjustedBaseQuantity(60, -5), 10); // never below 10
  assert.equal(G.TASK_QUEUE_BASE_SLOTS, 5); assert.equal(G.QUEUE_OPTIONS_PER_SLOT, 3); assert.equal(G.FOURTH_OPTION_CHANCE, 0.2);
  // the Thank You reward, as Steven stated it
  assert.deepEqual([G.THANKS_REWARD_ALMS_XP, G.THANKS_REWARD_GOLD, G.THANKS_REWARD_REROLL_CREDITS], [1000, 1000, 10]);
});

test('drop odds the wiki and the Atlas publish', { skip }, () => {
  const { G } = game();
  assert.deepEqual([G.chestDToolOneIn(0, 1), G.chestDToolOneIn(10, 1)], [300, 100]);
  assert.deepEqual([G.chestDToolOneIn(0, 2), G.chestDToolOneIn(10, 2)], [1500, 500]);
  assert.deepEqual([G.chestUnlockOneIn(0), G.chestUnlockOneIn(10)], [100, 600]);
  assert.deepEqual([0, 1, 10].map(t => G.plunderGauntletOneIn(t)), [500, 1000, 10000]);
  assert.deepEqual([G.almanacOneIn(1, 0), G.almanacOneIn(1, 10), G.almanacOneIn(2, 0), G.almanacOneIn(2, 10)], [4000, 1000, 20000, 5000]);
  assert.deepEqual(G.RAID_RARE_ONE_IN, { feeble: 100, dire: 200, savage: 400, fell: 800, ancient: 1600 });
  assert.equal(G.TELESCOPE_ONE_IN_DROP_CHANCE, 100);
  assert.deepEqual([G.CHAOS_RESOURCE_ONE_IN, G.GOD_RESOURCE_ONE_IN, G.CHAOS_TOOL_ONE_IN, G.ANCIENT_SHARD_ONE_IN], [2500, 5000, 10000, 10000]);
  assert.deepEqual([G.scrollSteps(0), G.scrollSteps(10)], [1, 6]);
  near(G.scrollStepChance(1), 0.02); near(G.scrollStepChance(99), 0.10);
  assert.deepEqual([G.collectionUnlockLuckXp(24), G.collectionUnlockLuckXp(120)], [240, 1200]);
});

test('raids: Fortress numbers the project measured live, and the published dungeon numbers', { skip }, () => {
  const { G } = game();
  assert.deepEqual([1, 5, 6].map(w => G.gauntletWaveHealth(w)), [33, 194, 242]); // fortress measurements, 2026-12-07
  assert.deepEqual([G.gauntletDepositValue(0), G.gauntletDepositValue(1)], [2, 3]);
  assert.deepEqual([G.fortifyCompletionXP(20), G.fortifyCompletionXP(100)], [400, 10000]);
  assert.equal(G.GAUNTLET_RARE_DROP_BASE, 0.0002381); assert.equal(G.GAUNTLET_RARE_CAP_L, 64);
  assert.deepEqual(G.GAUNTLET_RARE_TIER_START, { t1: 1, t2: 21, t3: 41, t4: 61, t5: 81, c: 101, c7: 121 });
  assert.deepEqual(G.RAID_DELVE_XP_TIER_MULT, { feeble: 0.5, dire: 0.75, savage: 1, fell: 1.25, ancient: 1.5 });
  assert.equal(G.RAID_DELVE_XP_CHAOS_APEX_MULT, 1.75);
});

test('gold: item values grow 1.8x a tier, Alms pays 1 XP a gold', { skip }, () => {
  const { G } = game();
  assert.deepEqual([G.rawItemValue(0), G.rawItemValue(10), G.processedItemValue(10)], [3, 1071, 1607]);
  assert.equal(G.ALMS_XP_PER_GOLD, 1);
});

test('the Task Weights screen\'s own code gives the Lucky chance of an account', { skip: gameMissing() || false }, () => {
  const { G, newWeights } = game();
  const d = account({ luck: 1 });
  d.unlocks.relics = {};
  const w = newWeights(d);
  // a fresh account: the base chance and Luck level 1 (the Atlas's "default chance is 0.51%")
  assert.ok(Math.abs(w._calcLuckChance(0, 'fish') - (G.LUCK_BASE + G.LUCK_STEP_PER_LEVEL)) < 1e-12);
  assert.equal(w._getLuckUnlockCount(), 0);
  // the Luck lever counts for skilling rolls only; a slay roll has its own cap
  w.weights = { skills: { luck: 3 } };
  assert.ok(Math.abs(w._calcLuckChance(null, 'fish') - (G.LUCK_BASE + G.LUCK_STEP_PER_LEVEL + 3 * G.LUCK_STEP_PER_LEVER)) < 1e-12);
  assert.ok(Math.abs(w._calcLuckChance(null, null, true) - (G.LUCK_BASE + G.LUCK_STEP_PER_LEVEL)) < 1e-12);
  // what the account owns counts: the Luck pet is one unlock, a telescope adds on top of the cap
  d.pets.luck = { normal: 1, shiny: 0 };
  d.unlocks.relics.telescope_t0 = true;
  assert.equal(w._getLuckUnlockCount(), 1);
  assert.ok(Math.abs(w._calcLuckChance(0, 'fish') - (G.LUCK_BASE + G.LUCK_STEP_PER_LEVEL + G.LUCK_STEP_PER_UNLOCK + G.TELESCOPE_LUCK_BONUS_PER)) < 1e-12);
  // each copy keeps its own lever settings
  assert.equal(newWeights(d).weights, null);
});

test('the slay masters are the game\'s own table: tier, mob name prefix and Slay level', { skip: gameMissing() || false }, () => {
  const { G, slayTiers } = game();
  assert.deepEqual(slayTiers.map(t => [t.id, t.prefix, t.levelMin]), [['tier1', 'Feeble', 1], ['tier2', 'Dire', 30], ['tier3', 'Savage', 50], ['tier4', 'Fell', 70], ['tier6', 'Chaos', 75], ['tier5', 'Ancient', 90]]);
  assert.equal(slayTiers.find(t => t.prefix === 'Chaos').levelMax, G.EXTENDED_MAX_LEVEL);
  assert.ok(Object.isFrozen(slayTiers));
});

test('the item tooltips\' own code gives what a food heals on an account', { skip: gameMissing() || false }, () => {
  const g = game(), d = account(), tips = g.newTooltips(d);
  assert.equal(tips._computeHealBonus(), 0);
  assert.equal(tips._computeFoodHealMult(), 1);
  d.pets = { life: { normal: 1, shiny: 0 }, allSkills: { normal: 1, shiny: 1 } };
  d.capes = { life: { skillCape: true }, maxCape: true };
  d.unlocks.spices = { chefs_spice_t1: true, chefs_spice_t2: true };
  assert.equal(tips._computeHealBonus(), 5);
  assert.ok(Math.abs(tips._computeFoodHealMult() - 1.4) < 1e-12);
  assert.equal(tips._eatCooldownSeconds(), 5);
  d.unlocks.hotsauces = { hot_sauce_t1: true, hot_sauce_t2: true };
  assert.equal(tips._eatCooldownSeconds(), 4.5);
});

test('the whetstones\' blueprint levels are the craft panel\'s own table', { skip: gameMissing() || false }, () => {
  const { whetstones } = game();
  assert.equal(whetstones.copper_whetstone, 1);
  assert.equal(whetstones.starfallen_whetstone, 5);
  assert.equal(whetstones.chaos_whetstone, undefined); // made without a blueprint
  assert.ok(Object.isFrozen(whetstones));
});

test('a wipe costs the host nothing but the food eaten (raid.wipe): measured on one Feeble wipe, Steven\'s ruling of 11 December; what a death before the run\'s end costs stays open', () => {
  const wipe = registered('raid.wipe');
  assert.equal(wipe.status, 'measured');
  assert.match(wipe.rule, /full HP/);
  assert.match(wipe.rule, /gold and reroll credits are as before/);
  assert.match(wipe.source, /2026-12-11/);
  assert.equal(registered('raid.death').status, 'unknown');
  // a dungeon's HP is its own and its deaths cost no gold: Steven's word of the same day
  const own = registered('raid.instance');
  assert.equal(own.status, 'steven');
  assert.match(own.rule, /what it was before the run/);
  assert.match(own.rule, /costs no gold/);
});

test('Steven\'s rulings of 10 December: a wipe keeps the Delve XP of its damage; the Barter panel\'s price ranges and XP are the Atlas\'s, its odds stay an assumption; Plunder gold of tiers 1 to 9 stays open', () => {
  const wipe = registered('raid.wipeXp');
  assert.equal(wipe.status, 'steven');
  assert.match(wipe.rule, /kept|keeps/);
  assert.match(wipe.rule, /no completion XP/);
  assert.match(wipe.source, /Steven, 2026-12-10/);
  assert.equal(wipe.resolve, undefined);
  const panel = registered('barter.panel');
  assert.equal(panel.status, 'published');
  assert.match(panel.source, /scapewatchatlas\.com\/systems\/#barter/);
  assert.match(panel.rule, /When the last charge is spent the panel pays .*floor\(level x \(10 \+ 10 x steps\)\)/);
  assert.equal(registered('barter.panelOdds').status, 'assumed');
  assert.match(registered('barter.panelOdds').source, /2026-12-10/);
  assert.equal(registered('plunder.gold').status, 'unknown');
  // Lucky progress is settled by what the Atlas says and what one account showed (Steven's choice: measured)
  const lucky = registered('lucky.progress');
  assert.equal(lucky.status, 'measured');
  assert.match(lucky.rule, /two actions/);
  assert.match(lucky.source, /22 cooldowns/);
  assert.equal(lucky.plan, undefined);
});

test('what a piece of equipment is worth on a Barter panel is Steven\'s ruling: 0.75 of its recipe\'s materials, and the plan reads that share', async () => {
  const r = registered('barter.panelGear');
  assert.equal(r.status, 'steven');
  assert.deepEqual(r.value, { share: 0.75 });
  assert.match(r.rule, /0\.75/);
  const { PLAN } = await import('../src/solver/sim/readings.js');
  assert.equal(PLAN['barter.panelPrice'].gearShare, r.value.share);
  // how a price is rounded, and potion rows, stay open
  const open = registered('barter.panelPrice');
  assert.equal(open.status, 'unknown');
  assert.doesNotMatch(open.plan, /equipment/);
});
