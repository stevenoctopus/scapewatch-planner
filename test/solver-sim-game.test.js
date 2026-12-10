// The simulator on the real game (src/solver/sim/game.js). Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gameSim, sinceOf } from '../src/solver/sim/game.js';
import { game, logData, logMissing, exportFile, exportData } from './solver/game.js';
import { accountFrom, collectionLog, owns } from '../src/solver/entries/index.js';
import { walkSpeed } from '../src/solver/sim/walk.js';
import { taskFrom, rowsFrom } from '../src/solver/sim/queue.js';

const skip = logMissing() || false;

test('a fresh account: five rows, 200 credits, the game\'s own Lucky chance, and every rollable skill on offer', { skip }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 3 });
  assert.equal(sim.queue.rowCount(), 5);
  assert.equal(sim.credits, g.G.STARTING_REROLL_CREDITS);
  const odds = sim.queue.skillingOdds();
  const skills = new Set([...odds.keys()].map(k => k.split('/')[0]));
  assert.equal(skills.size, 15);
  assert.ok(Math.abs([...odds.values()].reduce((a, b) => a + b, 0) - 1) < 1e-9);
  // each skill has the same share while no lever is set
  const fish = [...odds].filter(([k]) => k.startsWith('fish/')).reduce((t, [, p]) => t + p, 0);
  assert.ok(Math.abs(fish - 1 / 15) < 1e-9);
  // only the Feeble master, and only mobs of Slay level 1
  assert.throws(() => sim.queue.slayOdds('tier2'), /Slay 30/);
  for (const id of sim.queue.slayOdds('tier1').keys()) assert.ok(logData().encounters.find(e => e.taskId === id).slayRequired <= 1, id);
  // a base task is 30 to 90 actions (total level 39: Life starts at 10)
  assert.equal(sim.d.getTotalLevel(), 39);
  assert.deepEqual(sim.queue.sizeRange('fish/raw_shrimp'), { min: 30, max: 90 });
});

test('playing the queue\'s skilling tasks as they come: time passes, levels come, credits add up', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 11 });
  let tasks = 0, lucky = 0;
  while (tasks < 60) {
    const row = sim.queue.newRow('skills', 'tier1');
    const task = row.options.find(o => o.kind === 'skilling');
    const r = sim.runTask(task);
    assert.ok(r.progress >= task.quantity);
    tasks++; lucky += task.lucky ? 1 : 0;
  }
  assert.equal(sim.credits, 200 + 60);
  // the actions' own time, and on top of it the walks to the tasks and the bank trips
  const acting = sim.clock - sim.walked.seconds;
  assert.ok(acting > 60 * 30 * 9 && acting < 60 * 90 * 10 / 0.6, 'seconds ' + acting);
  assert.ok(sim.walked.seconds > 0 && sim.walked.pixels > 60 * 100, 'walked ' + sim.walked.pixels + ' px');
  assert.ok(sim.d.getTotalLevel() > 39);
  assert.ok(sim.book.owned.size >= 5, 'entries ' + sim.book.owned.size);
  assert.equal(sim.account.entries, sim.book.owned.size);
  assert.equal(sim.d.collectionsCount, sim.book.owned.size);
});

test('the rows of the queue on the real game: five rows, the top one played, a new one at the bottom each time', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 7 });
  assert.equal(sim.queue.fill(), 5);
  assert.equal(sim.queue.bar, 5);
  assert.throws(() => sim.queue.setBar(2), /Surveyor's Mark/);
  for (let i = 0; i < 6; i++) {
    const second = sim.queue.rows[1];
    // the skilling option of the top row
    sim.queue.pick(0, sim.queue.rows[0].options.findIndex(o => o.kind === 'skilling'));
    const task = sim.queue.advance();
    assert.equal(task.kind, 'skilling');
    assert.equal(sim.queue.rows.length, 5);
    assert.equal(sim.queue.rows[0], second);
    assert.ok(sim.runTask(task).progress >= task.quantity);
  }
  assert.equal(sim.credits, 200 + 6);
});

test('bank diaries on the real game: a step per activity and mob at each bank\'s nodes, and a finished task does one', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 7 });
  const banks = Object.values(sim.d.diary.byBank);
  assert.equal(banks.length, data.nodes.filter(n => n.type === 'bank').length);
  assert.equal(banks.reduce((t, b) => t + b.total, 0), 2611);
  const task = sim.queue.newRow('skills', 'tier1').options.find(o => o.kind === 'skilling');
  sim.runTask(task);
  const node = data.nodes.find(n => n.id === task.node), diary = sim.d.diary.byBank[node.nearestBankId];
  assert.equal(diary.completed, 1);
  assert.equal(sim.diaryLog[0].bank, node.nearestBankId);
  // the game's own client code reads the tier from this state: one step of this bank's is no fifth yet
  assert.ok(diary.total > 5);
  assert.equal(sim.d.diaryTierForNode(task.node), 0);
  diary.tier = 3;
  assert.equal(sim.d.diaryTierForNode(task.node), 3);
});

test('teleport crystals on the real map: a Perfect Crystal\'s charge takes a far task\'s walk away', { skip }, () => {
  const g = game(), data = logData(), walker = gameSim(g, data, { seed: 5 }), sim = gameSim(g, data, { seed: 5 });
  // the node farthest from the start
  const from = sim.place, far = sim.d.nodesData.filter(n => n.id !== from)
    .map(n => [n.id, sim.d.getPathDistance(from, n.id)]).sort((a, b) => b[1] - a[1])[0];
  assert.ok(far[1] > g.G.TELEPORT_TIER_THRESHOLDS[3], 'the map has a walk over a Perfect Crystal\'s distance');
  sim.items.set('perfect_crystal', 1);
  sim.useCrystal('perfect_crystal');
  assert.deepEqual(sim.d.activePotions.teleport, [{ potionId: 'perfect_crystal', tier: 3, chargesRemaining: 5 }]);
  const walked = walker.walk(far[0], { task: true }), jumped = sim.walk(far[0], { task: true });
  assert.equal(walked.pixels, far[1]);
  assert.ok(walked.seconds > 600, 'over ten minutes on foot at Vigor 1: ' + walked.seconds);
  assert.deepEqual([jumped.seconds, jumped.pixels, jumped.teleported], [6, 0, 3]);
  assert.equal(sim.d.activePotions.teleport[0].chargesRemaining, 4);
  // the client's own plan agrees that this walk is over the head charge's distance
  assert.ok(far[1] > g.G.TELEPORT_TIER_THRESHOLDS[sim.d.activePotions.teleport[0].tier]);
});

test('a fresh account\'s Fortress run on the real game: tier 0 bags, a wipe within the first waves, Fortify XP, back where it was', { skip }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 5 }), at = sim.place;
  const r = sim.fortress({ you: 'mine', clones: ['fish', 'fish', 'mine', 'forage'] });
  assert.deepEqual(r.tiers, { mine: 0, fish: 0, forage: 0 });
  assert.equal(r.reason, 'wipe');
  // the first wave lands at 120 s; level 1 bags hold the army for a handful of waves and no more
  assert.ok(r.waves >= 3 && r.waves <= 20, 'waves ' + r.waves);
  assert.ok(r.seconds > g.G.GAUNTLET_FIRST_WAVE_DELAY_SEC && r.seconds === sim.clock);
  assert.ok(r.share > 0.05 && r.share < 0.2, 'share ' + r.share); // a fifth of the work, less the four clones' cut
  assert.ok(sim.account.skills.fortify.xp > g.G.fortifyCompletionXP(r.waves));
  assert.deepEqual([r.entries, r.commons, sim.place], [[], [], at]);
  // the bands roll on the registered ramp, and only for a share over a twentieth
  assert.deepEqual(sim.book.roll({ of: 'wave', raid: 'gauntlet', band: 't1' }, { wave: 64, share: 0.04 }), []);
  for (let i = 0; i < 2000; i++) for (const id of sim.book.roll({ of: 'wave', raid: 'gauntlet', band: 't1' }, { wave: 64, share: 0.16 })) assert.match(id, /^raid_gauntlet\/.*_t1$/);
  assert.ok(sim.book.owned.size > 0 && sim.book.owned.size <= 11, 'owned ' + sim.book.owned.size);
});

test('Barter stalls on the real game: what the reading has each stall sell, and a first buy at the Fish Stall', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 7 });
  const sells = id => sim.log.world.activities.get('barter/' + id).buys.map(r => r.itemId).sort();
  // the three stalls recorded on one account sold just these items
  assert.deepEqual(sells('fish_stall'), ['perch', 'raw_perch', 'raw_shrimp', 'shrimp']);
  assert.deepEqual(sells('forage_stall'), ['leather', 'leather_strips', 'linen', 'linen_thread', 'silk', 'silk_thread']);
  assert.deepEqual(sells('ore_stall'), ['aluminum_bar', 'aluminum_ore', 'copper_bar', 'copper_ore', 'iron_bar', 'iron_ore', 'tin_bar', 'tin_ore']);
  assert.equal(sim.log.world.activities.get('barter/general_stall').buys, undefined);
  // a fresh account has no gold: the stall runs on scrap coins at half XP
  sim.place = sim.log.world.activities.get('barter/fish_stall').nodes[0];
  const before = sim.account.skills.barter.xp;
  let c = sim.act('barter/fish_stall');
  assert.deepEqual([c.scrap, c.spent, c.bought], [1, 0, []]);
  // with gold a success buys one of the four at the game's price (a shrimp is worth 5 at most: under 5 gold)
  sim.items.set('gold', 100);
  do { c = sim.act('barter/fish_stall'); } while (c.failed);
  assert.equal(c.bought.length, 1);
  assert.ok(c.spent >= 1 && c.spent <= 5, 'spent ' + c.spent);
  assert.ok(sim.items.get(c.bought[0]) === 1 && sim.account.skills.barter.xp > before);
});

test('the Barter panel on the real game: no roll under Barter 10, then rows from the pools the levels reach, at prices inside the game\'s margins', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 3 });
  sim.barterCredits = 40;
  assert.throws(() => sim.rollPanel(), /opens at Barter 10/);
  const items = sim.log.world.items;
  sim.account.addXp('barter', logData().xpTable[25]);
  const level = sim.account.skills.barter.level;
  assert.ok(level >= 20 && level < 40, 'Barter ' + level);
  for (let i = 0; i < 4; i++) {
    const p = sim.rollPanel();
    // rows 0 (resource, Barter 10) and 3 (equipment, Barter 20); every other skill is level 1: tier 0 only
    assert.deepEqual([p.slots.map(s => s.index), p.charges], [[0, 3], 5 * level]);
    const [res, eq] = p.slots;
    assert.ok(['raw', 'processed'].includes(items[res.itemId].type) && items[res.itemId].tier === 0, res.itemId);
    assert.ok(['equipment', 'potion'].includes(items[eq.itemId].type) && items[eq.itemId].tier === 0, eq.itemId);
    const value = items[res.itemId].value, [low, high] = res.side === 'buy' ? [0.9, 1.5] : [0.5, 1.1];
    assert.ok(res.price >= Math.floor(value * low) && res.price <= Math.ceil(value * high), res.itemId + ' ' + res.side + ' at ' + res.price);
  }
  assert.equal(sim.barterCredits, 0);
});

test('a first quest on the real game: three visits by tasks at the Longha market, then its XP, items and credits', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 5 });
  const q = sim.log.world.quests.get('longha_trade_route');
  assert.deepEqual(q.steps.map(s => s.nodeId), ['longha_bank', 'longha_market', 'longha_bank']);
  assert.equal(sim.queue.questShare(), 0); // no quest, no Quests tasks
  sim.beginQuest('longha_trade_route');
  // the share of Quests tasks is what the game's own Task Weights window shows for it (whole percents there)
  const shown = sim.weights._calcQuestDisplayPct(sim.weights._calcSkillPercentages());
  assert.ok(shown > 0 && Math.abs(sim.queue.questShare() * 100 - shown) <= 1, 'the game shows ' + shown + '%, the sim has ' + sim.queue.questShare());
  const offer = sim.queue.rollSkilling.bind(sim.queue);
  let quest = null;
  for (let i = 0; i < 200 && !quest; i++) { const o = offer(); if (o.quest) quest = o; }
  assert.ok(quest && quest.quest === 'longha_trade_route' && sim.d.nodesData.find(n => n.id === quest.node).nearestBankId === 'longha_bank', JSON.stringify(quest));
  // the market's nearest bank is the Longha bank: a task there does the bank's steps and its own
  const stall = [...sim.log.world.activities.values()].find(a => a.skill === 'barter' && a.nodes.includes('longha_market') && a.level <= 1 && a.buys);
  const task = { kind: 'skilling', activity: 'barter/' + stall.id, quantity: 1, node: 'longha_market' };
  for (const done of [1, 2, 3]) { sim.runTask(task); assert.equal(sim.d.quests.active.longha_trade_route.currentStep, done); }
  const before = { discover: sim.account.skills.discover.xp, credits: sim.credits, gold: sim.items.get('gold') || 0 };
  const r = sim.claimQuest('longha_trade_route');
  assert.deepEqual(r.xp, q.rewards.xp); // Alms 1: no quest bonus yet
  assert.deepEqual([sim.account.skills.discover.xp - before.discover, sim.credits - before.credits, sim.items.get('gold') - before.gold, sim.items.get('leather_strips')], [1650, 20, 250, 15]);
  assert.ok(r.entries.includes('quests/longha_trade_route'), r.entries.join(' '));
  assert.deepEqual(sim.d.quests.completed, ['longha_trade_route']);
});

test('levers on the real game: the shared pool of a new account is 239 credits (200 and its total level), the Luck lever is paid from it and raises the game\'s own Lucky chance; a skill lever shifts the roll', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 2 });
  assert.equal(sim.skillCredits.shared, 239);
  const lucky = () => sim.weights._calcLuckChance(null, 'fish', false), before = lucky();
  assert.deepEqual(sim.setLever({ lever: 'skill', skill: 'luck', to: 2 }), { from: 0, to: 2, cost: 75 });
  assert.ok(Math.abs(lucky() - before - 2 * game().G.LUCK_STEP_PER_LEVER) < 1e-12, 'Lucky chance ' + before + ' to ' + lucky());
  const share = () => [...sim.queue.skillingOdds()].filter(([k]) => k.startsWith('fish/')).reduce((t, [, p]) => t + p, 0), was = share();
  sim.setLever({ lever: 'skill', skill: 'fish', to: 2 });
  assert.ok(share() > was * 1.4 && sim.skillCredits.shared === 239 - 75 - 75, 'fish ' + was + ' to ' + share());
});

test('the daily tools on the real game: the trials\' rewards, each once a day of the game\'s clock; the writ only writes where the account has stood', { skip }, () => {
  const g = game(), G = g.G, sim = gameSim(g, logData(), { seed: 3, startMs: 23 * 3600 * 1000 }); // the run starts at 23:00 UTC
  const row = () => { const r = sim.queue.newRow('skills', 'tier1'); r.picked = 1; r.options[1].lucky = false; return r; };
  assert.deepEqual(sim.queue.tools(row()), []); // a fresh account has none of them
  for (const e of sim.log.entries) if (['lucky_stamp', 'bounty_seal', 'masters_writ'].includes(e.itemId)) sim.book.owned.add(e.id);
  assert.deepEqual(sim.queue.tools(row()), ['stamp', 'seal', 'writ']);
  // nothing is discovered but the bank the account starts at, and no activity is done there
  assert.ok(sim.queue.writable().length > 0 && sim.queue.writable().every(w => w.nodes.length === 0));
  sim.walk('longha_market');
  const here = sim.queue.writable().filter(w => w.nodes.length);
  assert.ok(here.length > 0 && here.every(w => w.nodes.length === 1 && w.nodes[0] === 'longha_market'), JSON.stringify(here));
  const a = row(), size = a.options[1].quantity;
  sim.queue.seal(a);
  assert.equal(a.options[1].quantity, G.BOUNTY_SEAL_MULT * size);
  const b = row();
  sim.queue.write(b, { activity: here[0].activity, node: 'longha_market' });
  const range = sim.queue.sizeRange(here[0].activity, G.LEVER_MAX), t = b.options[1];
  assert.ok(t.written && !t.lucky && t.quantity >= range.min && t.quantity <= range.max, JSON.stringify(t));
  assert.ok(range.min > sim.queue.sizeRange(here[0].activity).min); // the writ's own lever at its top, the account's at 0
  assert.deepEqual(sim.queue.tools(row()), ['stamp']);
  assert.equal(sim.d.mastersWritDay, G.luckyStampDay(sim.now()));
  sim.clock += 3600; // past 00:00 UTC
  assert.deepEqual(sim.queue.tools(row()), ['stamp', 'seal', 'writ']);
});

test('Plunder on the real game: a failed attempt takes the game\'s own damage for its tier, a success gives one HP back', { skip }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 11 });
  const act = [...sim.log.world.activities.values()].filter(a => a.skill === 'plunder' && a.level <= 1).sort((a, b) => a.tier - b.tier)[0];
  sim.walk(act.nodes[0]);
  const max = sim.d.getEffectiveMaxHP();
  let hp = sim.vitals.hp, fails = 0, checked = 0;
  assert.equal(hp, max);
  for (let i = 0; i < 40; i++) {
    const bites = sim.eaten, c = sim.act('plunder/' + act.id);
    hp = c.failed ? Math.max(0, hp - g.G.plunderFailDamage(act.tier)) : Math.min(max, hp + g.G.PASSIVE_HP_REGEN);
    if (c.failed) fails++;
    if (sim.eaten === bites) { assert.equal(sim.vitals.hp, hp); checked++; } // nothing heals but a success...
    else { assert.ok(sim.vitals.hp > hp); hp = sim.vitals.hp; } // ...and a bite of food the plunder itself brought in
    if (c.died) break;
  }
  assert.ok(fails > 0 && checked > 20, fails + ' failed, ' + checked + ' checked');
  assert.equal(g.G.plunderFailDamage(act.tier), act.tier + 1);
});

test('treasure scrolls on the real game: Bard rolls one with its steps at skill nodes, a walk to a step\'s node makes the chest, the chest gives a row of the wiki\'s table', { skip }, () => {
  const g = game(), data = logData(), sim = gameSim(g, data, { seed: 5 });
  // Bard until a scroll comes (2 scroll rows of weight 1 in 239 at the first song)
  const song = [...sim.log.world.activities.values()].filter(a => a.skill === 'bard' && a.level <= 1)[0];
  sim.walk(song.nodes[0]);
  for (let i = 0; i < 5000 && !Object.keys(sim.scrolls).length; i++) sim.act('bard/' + song.id);
  const [scroll] = Object.values(sim.scrolls);
  assert.ok(scroll.tier <= g.G.bardScrollMaxTier(song.tier));
  assert.equal(scroll.steps.length, g.G.scrollSteps(scroll.tier));
  for (const step of scroll.steps) assert.equal(data.nodes.find(n => n.id === step.targetNodeId).type, 'skill');
  // the game's own route to each step's node ends on its spot
  let entries = [];
  for (const step of scroll.steps) entries.push(...sim.walk(step.targetNodeId).entries);
  assert.equal(Object.keys(sim.scrolls).length, 0);
  assert.equal(sim.items.get('treasure_chest_t' + scroll.tier), 1);
  assert.ok(entries.includes('skilling_gather/discover/treasure_chest_t' + scroll.tier));
  const xp = sim.account.skills.discover.xp;
  const out = sim.openChest(scroll.tier);
  assert.equal(out.rolls, g.G.scrollSteps(scroll.tier));
  assert.equal(sim.account.skills.discover.xp - xp, g.G.chestCompletionXP(scroll.tier));
  assert.equal(sim.d.chestRolls[scroll.tier], out.rolls);
  const rows = new Set(data.chests[scroll.tier].map(r => r.itemId));
  for (const l of out.loot) { assert.ok(rows.has(l.itemId), l.itemId); assert.ok(l.quantity >= 5 && l.quantity <= 20, l.itemId + ' x ' + l.quantity); }
});

test('the Fortress spots are no places for a task: no activity is offered there', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 1 });
  for (const act of sim.log.world.activities.values()) for (const n of act.nodes) assert.ok(!n.startsWith('gauntlet_'), act.skill + '/' + act.id + ' at ' + n);
  for (const key of sim.queue.skillingOdds().keys()) assert.ok(!key.includes('@gauntlet_'), key);
});

test('an export\'s account on the game\'s client copy: its levels, what it owns, and the walking speed the game\'s own sums give it', { skip: skip || (exportFile() ? false : 'no export found (set SW_EXPORT)') }, () => {
  const g = game(), data = logData(), init = exportData().gameInit;
  const d = accountFrom(g, data, init);
  assert.equal(d.skills.vigor.level, init.skills.vigor.level);
  assert.equal(d.getTotalLevel(), Object.values(init.skills).reduce((t, s) => t + s.level, 0));
  assert.equal(d.collectionsCount, init.collectionsCount);
  assert.deepEqual(d.scrolls, init.scrolls);
  assert.equal(d.itemsData, data.items); // the game's data stays on the copy
  // speed = the game's movementSpeed at the effective Vigor level, raised by the move bonuses owned
  const speed = walkSpeed(d, g.G, g.modules);
  assert.ok(speed.base >= g.G.movementSpeed(init.skills.vigor.level));
  assert.ok(speed.bonus >= 0 && speed.bonus < 1);
  // the copy is the caller's own: the export is not changed by play on it
  d.skills.vigor.level = 99;
  assert.notEqual(init.skills.vigor.level, 99);
});

test('a simulation from an export\'s account: its levels, the log entries it owns by the game\'s own count, what it holds, where and how it stands', { skip: skip || (exportFile() ? false : 'no export found (set SW_EXPORT)') }, () => {
  const exp = exportData(), init = exp.gameInit, since = sinceOf(exp);
  const sim = gameSim(game(), logData(), { seed: 3, init, since });
  for (const [skill, s] of Object.entries(init.skills)) assert.deepEqual([skill, sim.account.skills[skill].level, sim.account.skills[skill].xp], [skill, s.level, s.xp]);
  // the entries found owned on the client copy are as many as the server counts (at the login message, or since: `behind` is
  // how many of the server's latest count the export does not name)
  assert.ok(sim.book.owned.size >= init.collectionsCount && sim.behind >= 0);
  assert.equal(sim.d.collectionsCount, sim.book.owned.size);
  assert.equal(sim.book.left, sim.log.total - sim.book.owned.size);
  const gold = init.bank.find(b => b.itemId === 'gold');
  assert.equal(sim.items.get('gold'), gold.qty);
  assert.deepEqual([sim.credits, sim.barterCredits, sim.loadout], [init.rerollCredits, init.barterRerollCredits, init.equippedLoadout]);
  assert.deepEqual(sim.vitals, { hp: init.currentHP, spirit: init.spiritPoints });
  assert.deepEqual(sim.autoEat, init.autoEatSettings);
  assert.equal(sim.place, sim.d.nodesData.some(n => n.id === init.currentNodeId) ? init.currentNodeId : init.respawnNodeId);
  // play goes on from there: a task at the account's own levels
  const before = sim.account.skills.fish.xp;
  const r = sim.runTask({ kind: 'skilling', skill: 'fish', activity: 'fish/raw_shrimp', node: sim.log.world.activities.get('fish/raw_shrimp').nodes[0], quantity: 3 });
  assert.ok(r.seconds > 0 && sim.account.skills.fish.xp > before);
  // an account whose log the list does not count like the server is refused
  assert.throws(() => gameSim(game(), logData(), { init: { ...init, collectionsCount: init.collectionsCount + 1 }, since }), /sim: the server counts \d+ log entries on this account, the list finds \d+/);
});

test('an export taken some time after its login message: the entries the server\'s later messages name are owned too, and the count says how many more it does not name', { skip: skip || (exportFile() ? false : 'no export found (set SW_EXPORT)') }, () => {
  const g = game(), data = logData(), exp = exportData(), d = accountFrom(g, data, exp.gameInit);
  const found = collectionLog(g, data).entries.filter(e => owns(d, e)).length, total = exp.gameInit.collectionsTotal;
  // as if the last quest in the list was finished after the login (the game's client keeps its quest list up to date
  // inside the message the export stores) and a pet dropped that the stored message knows nothing of
  const quest = exp.gameInit.quests.completed.at(-1), skill = Object.keys(exp.gameInit.skills).find(k => !(d.pets[k] && (d.pets[k].normal || d.pets[k].shiny)));
  const init = { ...exp.gameInit, collectionsCount: found - 1 };
  assert.throws(() => gameSim(g, data, { init }), /the server counts \d+ log entries on this account, the list finds \d+/);
  const since = { collection_unlocked: { kind: 'quest', questId: quest, count: found + 2, total }, pet_drop: { skillId: skill, isShiny: false, count: found + 1, total }, other: { count: 3 } };
  const sim = gameSim(g, data, { init, since });
  assert.ok(sim.book.owned.has('quests/' + quest) && sim.book.owned.has('pets/' + skill + '/normal'));
  assert.equal(sim.d.pets[skill].normal, 1);
  // found + 1 are owned (the pet came on top); the server counted found + 2 at its latest message, so one more is not named
  assert.deepEqual([sim.book.owned.size, sim.behind], [found + 1, 1]);
  // a message from before the login message says nothing new
  const old = gameSim(g, data, { init: { ...exp.gameInit, collectionsCount: found }, since: { pet_drop: { skillId: skill, isShiny: false, count: found - 1, total } } });
  assert.deepEqual([old.book.owned.has('pets/' + skill + '/normal'), old.behind], [false, 0]);
});

test('every message since the login names its entry: a list of them (the export\'s logMessages) owns a quest, a mob\'s drop, a first of a skill, an Alms reward and the pet of all skills, as the game\'s client reads each', { skip: skip || (exportFile() ? false : 'no export found (set SW_EXPORT)') }, () => {
  const g = game(), data = logData(), exp = exportData(), init = exp.gameInit, total = init.collectionsTotal;
  const plain = gameSim(g, data, { init, since: sinceOf(exp) }), has = id => plain.book.owned.has(id);
  const base = plain.book.owned.size + plain.behind, free = pick => plain.log.entries.find(e => !has(e.id) && pick(e));
  const quest = free(e => e.section === 'quests'), drop = free(e => e.mob), first = free(e => e.section === 'skilling_gather');
  const alms = free(e => e.section === 'alms_rewards'), pet = free(e => e.id === 'pets/all_skills/shiny');
  for (const e of [quest, drop, first, alms, pet]) assert.ok(e);
  // the server's messages as the game's client takes them: a quest by its id, a drop by the mob's task and the item, a
  // skilling first by its section and the item, an Alms reward by its slot, a pet by its skill
  const later = [
    { kind: 'quest', questId: quest.itemId, count: base + 1, total },
    { taskId: drop.group, encounterName: 'x', itemId: drop.itemId, count: base + 2, total },
    { kind: 'skilling', taskId: first.section, itemId: first.itemId, sourceName: 'x', count: base + 3, total },
    { kind: 'alms', taskId: alms.section, slotKey: alms.itemId, itemId: 'anything', qty: 1, count: base + 4, total },
    { skillId: 'allSkills', isShiny: true, count: base + 5, total },
  ];
  const sim = gameSim(g, data, { init, since: [...sinceOf(exp), ...later] });
  for (const e of [quest, drop, first, alms, pet]) assert.ok(sim.book.owned.has(e.id) && owns(sim.d, e), e.id);
  // five more owned, and no more behind the server's count than before
  assert.deepEqual([sim.book.owned.size, sim.behind], [plain.book.owned.size + 5, plain.behind]);
  // a message that names nothing the log lists is one more the export does not name
  const odd = gameSim(g, data, { init, since: [...sinceOf(exp), { taskId: 'no_such_mob', itemId: 'no_such_item', count: base + 1, total }] });
  assert.deepEqual([odd.book.owned.size, odd.behind], [plain.book.owned.size, plain.behind + 1]);
});

test('a simulation from an export goes on with the account\'s queue: the task being done, the rows and picks, the lane, the master, and with the server\'s Task Weights message its levers, skill credits and finished tasks', { skip: skip || (exportFile() ? false : 'no export found (set SW_EXPORT)') }, () => {
  const exp = exportData(), { gameInit: init, customState: custom } = exp, since = sinceOf(exp);
  const sim = gameSim(game(), logData(), { seed: 3, init, custom, since });
  // the rows as the server sent them; the server's row count is the rule's (queue.rows)
  assert.equal(sim.queue.rowCount(), init.queueSlots);
  assert.deepEqual(sim.queue.rows, rowsFrom(init.taskQueue));
  assert.deepEqual([sim.queue.lane, sim.queue.master, sim.queue.bar], [init.queueLane, init.queueMaster, Math.min(init.queueInsertAt, init.taskQueue.length)]);
  const doing = init.slayTask && init.slayTask.active ? init.slayTask.active : init.currentTask;
  assert.deepEqual(sim.task, doing ? taskFrom(doing) : null);
  // the levers the queue rolls by are the account's, on the simulation's own copy
  assert.deepEqual(sim.levers, custom.weights);
  assert.notEqual(sim.levers, custom.weights);
  assert.equal(sim.weights.weights, sim.levers);
  assert.equal(sim.skillCredits.shared, custom.totalSkillCredits);
  for (const [skill, n] of Object.entries(custom.individualSkillCredits)) assert.deepEqual([skill, sim.skillCredits.own[skill]], [skill, n]);
  for (const [skill, n] of Object.entries(custom.tasksCompleted)) assert.deepEqual([skill, sim.tasksDone[skill]], [skill, n]);
  assert.equal(sim.tasksDone.slay, init.slayTask.tasksCompleted);
  // the roll follows those levers: every chance sums to 1
  const odds = [...sim.queue.skillingOdds().values()];
  assert.ok(Math.abs(odds.reduce((a, b) => a + b, 0) - 1) < 1e-9);
  // play goes on: the top row's picked task is next and a new row comes in
  const top = sim.queue.rows[0], next = sim.queue.advance();
  assert.deepEqual(next, top.options[top.picked]);
  assert.equal(sim.queue.rows.length, init.taskQueue.length);
  // the dungeon clears it has count toward each Tablet
  const cleared = gameSim(game(), logData(), { since, init: { ...init, raidStats: { ...init.raidStats, dire: { ...init.raidStats.dire, kc: 37 } } } });
  assert.deepEqual([cleared.book.counted('raid_dire/dungeon_tablet_t2'), cleared.book.counted('raid_feeble/dungeon_tablet_t1')], [37, init.raidStats.feeble.kc]);
  // an account whose rows the rule does not count like the server is refused
  assert.throws(() => gameSim(game(), logData(), { since, init: { ...init, queueSlots: init.queueSlots + 1 } }), /sim: the server gives this account \d+ queue rows, the rule gives \d+/);
});
