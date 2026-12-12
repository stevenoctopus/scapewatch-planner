// The simulator's state: a clock, an account, the log book and the items held, moved forward by play.
//
// The account's skills are the very object the game's client copy `d` reads, and every entry won is marked on that
// copy the way the game stores it, so each rate asked of the client code is the rate of this account at this
// moment: its levels, its tools and pets, its share of the log (the Collector bonus). Rates are kept until a level
// or an entry changes, then asked again.

import { newAccount } from './account.js';
import { logbook } from './logbook.js';
import { skillingRates, cooldown, gatheredAs } from './skilling.js';
import { PLAN } from './readings.js';
import { fightSheet, mobLife, combatXp } from './fight.js';
import { pickFood, foodSaver } from './food.js';
import { crafting, scrapping, finishing } from './craft.js';
import { wear, takeOff, shed } from './gear.js';
import { ammoSaver } from './ammo.js';
import { drink, spend, spiritCharge } from './potions.js';
import { walkSpeed, walkSeconds, walkPixels, bagSlots } from './walk.js';
import { respawnSeconds, almsRespawnCut, corruptionChance, spiritRegen, lootRoll } from './slay.js';
import { raidWave, waveGap, slotGrowth } from './raid.js';
import { chaosWaves, chaosGrowth, chaosDelveRate } from './chaos.js';
import { fortressBattle, bagTrip, fortifyXp } from './fortress.js';
import { plunderGold, withPurses, almsXp } from './gold.js';
import { stallAction, rollPanel, charmRow } from './barter.js';
import { questXpBonus, questRefusal, stepDone } from './quests.js';
import { leverCost, leverRange } from './levers.js';
import { xpBonus } from './xp.js';
import { newDiary, diaryStep } from './diaries.js';
import { discoverTools, newScroll, stepsPassed, stepByDiscover, chestRow, chestQuantity } from './scrolls.js';
import { registered } from '../rules/register.js';
import { talentState, allocateTalent } from './talents.js';
import { own as ownOnClient } from '../entries/gameEntries.js';

/**
 * G: the game's Constants. d: a client copy owning nothing (entries/gameEntries.js emptyAccount). skills: skill ids.
 * xpTable: { level: XP }. activities: Map 'skill/activity' → activity (entries/world.js). entries: the log's entries
 * with needs. total: the size of the log. uniform(): numbers in [0, 1). readings: how open rules are read.
 * held: an account under way instead of a fresh one, on a client copy that already shows it (accountFrom):
 * { xp: { skill: XP }, owned: [entry ids], items: { id: count }, credits, barterCredits,
 * skillCredits: { shared, own: { skill: credits } }, tasksDone: { skill: count } }.
 * Returns the simulation: { clock (seconds played), d, account, book, items (Map item id → held), credits,
 * tasksDone, act(), runTask() }.
 */
export function newSim({ G, d, skills, xpTable, activities, entries, total = entries.length, uniform: luck, curve, readings = PLAN, modules, tooltips, world, speed, encounters = [], mobTypes = {}, raids = [], levers = { skills: {}, activities: {}, nodes: {} }, diaryTier, startMs = 0, chests = null, held = null }) {
  // the simulation's own luck; a dry run (raid) plays on another source and puts this one back
  let source = luck, wavesLuck = null; // (wavesLuck: the luck a dry Chaos Dungeon run's waves are made on, where it has one of its own)
  const uniform = () => source();
  const byId = new Map(entries.map(e => [e.id, e]));
  const encounterOf = new Map(encounters.map(e => [e.taskId, e]));
  const raidOf = new Map(raids.map(r => [r.id, r])), partySize = registered('raid.fullParty').value.size;
  const mobEntry = new Map(entries.filter(e => e.mob).map(e => [e.group + '/' + e.itemId, e.id]));
  const taskLoot = registered('slay.taskLoot').value.rolls;
  const corruption = registered('slay.corruptionRolls').value, grown = registered('slay.corruptedStats').value.mult;
  // the Chaos Dungeon (rule chaos.waves): the tiers its waves go through, each tier's pool (its mobs that slay tasks
  // name), the slimes wave 1 stands on, its bands, and the Tablet that opens it (rule chaos.unlock)
  const slayMobs = new Set(encounters.filter(e => e.isSlay).flatMap(e => (e.mobs || []).map(m => m.mobType)));
  const poolOf = t => Object.keys(mobTypes).filter(id => id.startsWith(t + '_') && slayMobs.has(id) && !mobTypes[id].isBoss);
  const chaosTiers = Object.keys(G.RAID_DELVE_XP_TIER_MULT || {}).filter(t => poolOf(t).length);
  const chaosPools = Object.fromEntries(chaosTiers.map(t => [t, poolOf(t)]));
  const chaosSlimes = (chaosPools[chaosTiers[0]] || []).filter(id => mobTypes[id].slayCategory === 'Slimes');
  const chaosBands = Object.keys(registered('chaos.specialCurve').value.start);
  const chaosKey = (entries.find(e => e.id.startsWith('raid_' + chaosTiers[0] + '/') && ((e.need && e.need.ways) || []).some(w => w.count !== undefined && w.from && w.from.of === 'run')) || {}).id;
  const book = logbook(entries, { uniform, curve, readings });
  let version = 0;
  const account = newAccount({ G, skills, xpTable, book, own(id) {
    ownOnClient(d, byId.get(id), G.SHARD_SETS);
    d.collectionsCount = (d.collectionsCount || 0) + 1;
    version++;
  }, levelled() {
    version++;
    // a shared skill credit for every level gained (rule lever.credits)
    const now = Object.values(account.skills).reduce((t, s) => t + s.level, 0);
    if (sim) sim.skillCredits.shared += (now - levelsHeld) * (G.TOTAL_CREDIT_PER_LEVEL_UP || 0);
    levelsHeld = now;
  }, xp: held && held.xp || {} });
  let levelsHeld = Object.values(account.skills).reduce((t, s) => t + s.level, 0);
  d.skills = account.skills;
  d.collectionsTotal = total;
  d.collectionsCount = 0;
  // an account that is under way: the entries it owns are the book's from the start (the client copy came with them)
  for (const id of held && held.owned || []) {
    if (!byId.has(id)) throw new Error('sim: the account holds ' + id + ', which is no entry of the log');
    book.owned.add(id); account.entries++; d.collectionsCount++;
  }
  const rated = new Map(); // activity key → { version, rates }
  const ratesOf = (key, act) => {
    const kept = rated.get(key);
    if (kept && kept.version === version) return kept.rates;
    const rates = skillingRates(d, G, act, readings);
    rated.set(key, { version, rates });
    return rates;
  };
  const gainXp = (skill, xp, won) => {
    won.push(...account.addXp(skill, xp).entries);
  };
  const keep = (id, n = 1) => sim.items.set(id, (sim.items.get(id) || 0) + n);
  // the map, where the client copy has one: nodes by id, the bag, and the px walked that have not paid Vigor XP yet
  const mapped = !!(d.nodesData && d.pathsData), nodeOf = new Map((d.nodesData || []).map(n => [n.id, n]));
  // (the walking speed without a potion hangs on what the account has, not on where it is: read once for each state
  // of the account, `version`. A Fortress run asked it at every trip of every member: 10% of a plan's time)
  const speedKept = { version: -1, now: null };
  const speedNow = speed || (() => { const lv = d.skills.vigor ? d.skills.vigor.level : 1; if (speedKept.version !== version || speedKept.level !== lv) { speedKept.now = walkSpeed(d, G, modules); speedKept.version = version; speedKept.level = lv; } return speedKept.now; });
  // (a Fortress role as the account plays it now, kept from run to run while the account is as it was: the many dry
  // runs of a plan read the same roles, 20% of a plan's time)
  const rolesKept = new Map();
  const bag = { slots: 0, kinds: new Set(), items: new Map(), last: null };
  let unpaid = 0;
  // an item made or looted away from a bank goes into the bag: a stackable item takes one slot, another one each
  const pack = (id, n = 1) => {
    keep(id, n);
    if (!mapped) return;
    if (d.itemsData && d.itemsData[id] && d.itemsData[id].stackable) { if (!bag.kinds.has(id)) { bag.kinds.add(id); bag.slots++; } } else bag.slots += n;
    bag.items.set(id, (bag.items.get(id) || 0) + n); bag.last = id;
  };
  const emptyBag = () => { bag.slots = 0; bag.kinds.clear(); bag.items.clear(); };
  // a Plunder death loses the inventory (plunder.damage): what the bag holds goes out of the items
  const loseBag = () => {
    for (const [id, n] of bag.items) { const held = sim.items.get(id) || 0; sim.items.set(id, held - Math.min(held, n)); }
    emptyBag();
  };
  /** Walk `pixels`: the time, the movement potion drained, Vigor XP per VIGOR_XP_PER_PIXELS px (rule vigor.walkXp). */
  const travel = (pixels, won) => {
    const seconds = walkSeconds(d, G, pixels, speedNow());
    sim.clock += seconds;
    sim.walked.seconds += seconds; sim.walked.pixels += pixels;
    unpaid += pixels;
    const xp = Math.floor(unpaid / G.VIGOR_XP_PER_PIXELS + 1e-9);
    if (xp > 0) { unpaid -= xp * G.VIGOR_XP_PER_PIXELS; gainXp('vigor', xp, won); }
    return seconds;
  };
  /** The bank trips a full bag asks for at node `at`: there and back, as often as the bag is full; `taken` slots hold nothing made. */
  const bankTrips = (at, out, taken = 0) => {
    const node = nodeOf.get(at), slots = bagSlots(d, G) - taken;
    while (mapped && node && node.type !== 'bank' && bag.slots >= slots) {
      out.seconds += travel(2 * node.nearestBankDistance, out.entries);
      out.trips++;
      passing(at, node.nearestBankId, out.entries);
      const over = bag.slots - slots, last = bag.last;
      emptyBag();
      bag.slots = over; // what did not fit stays in the bag: the items packed last
      if (over > 0 && last) bag.items.set(last, over);
    }
  };
  // auto-eat in a fight (food.js): one food out of the items when HP is low enough, healed by the game's own code
  const perSweet = registered('food.saver').value.perSweet, perAmmoItem = registered('ammo.saver').value.perItem;
  const changed = new Set(); // loadouts whose gear changed since they were last fought with
  let fought = 'melee_1';    // the loadout last fought with
  const eating = (sheet, clock) => tooltips && {
    clock, cooldown: tooltips._eatCooldownSeconds(),
    wants: s => s.hp <= sim.autoEat.hpThreshold * sheet.maxHp + 1e-9,
    take(s) {
      const bonus = tooltips._computeHealBonus(), mult = tooltips._computeFoodHealMult(), foods = [];
      for (const [id, held] of sim.items) {
        const item = held > 0 && d.itemsData && d.itemsData[id];
        if (item && item.healHP > 0) foods.push({ id, held, heal: Math.floor((item.healHP + bonus) * mult + 1e-9) });
      }
      const id = pickFood(foods, sheet.maxHp - s.hp, sim.autoEat.maxWaste);
      if (id === null) return 0;
      const save = foodSaver(d, G, perSweet), before = s.hp;
      if (!(save > 0 && uniform() < save)) sim.items.set(id, sim.items.get(id) - 1);
      s.hp = Math.min(sheet.maxHp, s.hp + foods.find(f => f.id === id).heal);
      sim.eaten++;
      return s.hp - before;
    },
  } || null;
  const bonuses = { version: -1, of: new Map() }; // a skill's XP bonus, kept until a level or an entry changes it
  const bonusOf = skill => {
    if (bonuses.version !== version) { bonuses.version = version; bonuses.of.clear(); }
    if (!bonuses.of.has(skill)) bonuses.of.set(skill, xpBonus(d, G, skill, readings));
    return bonuses.of.get(skill);
  };
  // items left the account: loadouts that wore one with no copy left lose it
  const unwear = () => {
    if (!d.equipmentLoadouts) return;
    for (const loadout of shed(d, G, id => sim.items.get(id) || 0, readings)) { changed.add(loadout); version++; }
  };
  const sheets = new Map(); // encounter and loadout → { version, sheet }
  const sheetOf = (taskId, corrupted) => {
    const key = taskId + '|' + sim.loadout + '|' + corrupted, kept = sheets.get(key);
    if (kept && kept.version === version) return kept.sheet;
    const enc = encounterOf.get(taskId);
    if (!enc) throw new Error('sim: no encounter ' + taskId);
    const sheet = fightSheet(d, G, modules, mobTypes[enc.mobs[0].mobType], { loadout: sim.loadout, held: id => sim.items.get(id) || 0, corrupted: corrupted ? grown : 0, readings });
    sheets.set(key, { version, sheet });
    return sheet;
  };
  // a raid slot's sheet: the mob with its slot's corruption, against the loadout of the run
  const slotSheet = (mobId, growth, loadout) => {
    const key = 'raid|' + mobId + '|' + growth + '|' + loadout, kept = sheets.get(key);
    if (kept && kept.version === version) return kept.sheet;
    if (!mobTypes[mobId]) throw new Error('sim: no mob ' + mobId);
    const sheet = fightSheet(d, G, modules, mobTypes[mobId], { loadout, held: id => sim.items.get(id) || 0, corrupted: growth, potionUse: 'raid', readings });
    sheets.set(key, { version, sheet });
    return sheet;
  };
  // bank diaries (diaries.js), where there is a map: kept on the client copy as the game keeps them. A step done may
  // reach a tier, which frees a pip of the node levers at the bank's nodes: credits spent on that pip come back
  if (mapped && !(d.diary && d.diary.loaded)) d.diary = newDiary(d.nodesData, encounters);
  const tierAt = diaryTier || (node => { const n = nodeOf.get(node), b = n && d.diary && d.diary.byBank[n.type === 'bank' ? n.id : n.nearestBankId]; return b ? b.tier : 0; });
  const diaryDone = (key, node, when) => {
    if (!mapped || readings['diary.steps'] !== when) return;
    const n = nodeOf.get(node), done = n && diaryStep(d.diary, n.nearestBankId, key);
    if (!done) return;
    sim.diaryLog.push({ bank: done.bankId, key, tier: done.tier, at: sim.clock });
    if (done.tier === done.was) return;
    for (const [skill, set] of Object.entries(sim.levers.nodes || {})) {
      for (const [id, position] of Object.entries(set)) {
        const at = nodeOf.get(id);
        if (at && at.nearestBankId === done.bankId) sim.skillCredits.own[skill] += leverCost(G, 'node', position, done.was) - leverCost(G, 'node', position, done.tier);
      }
    }
  };
  // a scroll rolled by Bard: held while the tier has room (scroll.overLimit), its steps where the server would put
  // them (scroll.targets: each at a skill node of the map, all alike); it is no item and takes no room in the bag
  if (!d.scrolls) d.scrolls = {};
  const spots = (d.nodesData || []).filter(n => n.type === 'skill');
  let scrollsMade = 0;
  const gotScroll = tier => {
    const held = Object.values(d.scrolls).filter(s => s.tier === tier).length;
    if (held >= G.scrollBankLimit(discoverTools(d)) && readings['scroll.overLimit'] !== 'kept') return;
    const targets = [];
    for (let i = 0; i < G.scrollSteps(tier); i++) targets.push(spots.length ? spots[Math.min(spots.length - 1, Math.floor(uniform() * spots.length))].id : null);
    d.scrolls['scroll_t' + tier + '_' + (++scrollsMade)] = newScroll(G, tier, targets);
  };
  // scrolls whose last step was just done: each becomes a chest of its tier in the bank (scroll.chest)
  const chested = (done, won, by) => {
    for (const f of done.finished) {
      keep('treasure_chest_t' + f.tier);
      won.push(...account.took(book.roll({ of: 'scroll', tier: f.tier })));
      sim.scrollLog.push({ tier: f.tier, at: sim.clock, by });
    }
  };
  // a walk from node `from` to node `to` along the game's route does the scroll steps it passes (scroll.step)
  const spotOf = id => { const n = nodeOf.get(id); return n && n.position; };
  const passing = (from, to, won) => {
    if (!Object.keys(d.scrolls).length) return;
    const points = from !== to && d.computeWaypoints ? d.computeWaypoints(from, to) : [spotOf(to)].filter(Boolean);
    if (points && points.length) chested(stepsPassed(d, G, points, spotOf), won, 'walk');
  };
  // a finished task with a Potion of Discovery in effect (queue.discoveryCredit, task.discoveryAttempt): one more
  // reroll credit, one more of the skill's own credits, one more Barter credit on a Barter task, one more attempt
  // at the finished-task rolls; the potion loses a charge
  const discovered = (skill, unit, out) => {
    const more = d.activePotions && d.activePotions.discovery && d.activePotions.discovery.length ? G.DISCOVERY_TASK_BONUS : 0;
    if (!more) return;
    sim.credits += more;
    sim.skillCredits.own[skill] += more;
    if (skill === 'barter') sim.barterCredits += more;
    for (let i = 0; i < more; i++) out.entries.push(...account.took(book.roll(unit)));
    spend(d, 'discovery');
  };
  // what skipping a task costs: a reroll's price by the task's kind
  const skipCost = kind => (kind === 'slay' ? G.SLAY_REROLL_COST : G.REROLL_COST);
  // what a death costs: a skip's reroll credits and the gold, or what is left of each; back with full HP and spirit (death.hp)
  const deathGold = () => {
    const gold = sim.items.get('gold') || 0;
    if (gold) sim.items.set('gold', gold - Math.min(gold, G.DEATH_GOLD_PER_TOTAL_LEVEL * d.getTotalLevel()));
  };
  const deathCost = kind => {
    sim.deaths++;
    sim.credits -= Math.min(sim.credits, skipCost(kind));
    deathGold();
    sim.vitals.hp = d.getEffectiveMaxHP();
    sim.vitals.spirit = d.getEffectiveMaxSpirit();
  };
  // running out of HP in a raid never costs reroll credits (death.cost); the gold only where raid.death is read so
  const raidDeath = gold => { sim.deaths++; if (gold) deathGold(); };
  // quests: the client copy holds them as the game does ({ active: { id: { currentStep, … } }, completed: [ids] });
  // an event (a finished task, a kill, a raid's end, an arrival) moves every active quest whose current step it
  // completes, one step each
  if (!d.quests) d.quests = { active: {}, completed: [] };
  const bankOf = id => (nodeOf.get(id) || {}).nearestBankId;
  const questEvent = event => {
    if (!world || !world.quests) return;
    for (const [id, state] of Object.entries(d.quests.active)) {
      const q = world.quests.get(id), step = q.steps[state.currentStep];
      if (!step || !stepDone(step, event, { bankOf, readings })) continue;
      sim.questLog.push({ quest: id, step: state.currentStep, at: sim.clock });
      state.currentStep++;
    }
  };
  // the Barter panel's inputs: a skill's level (1 for a skill the account does not have) and the Trader's Notes tiers owned
  const levelOf = skill => (account.skills[skill] ? account.skills[skill].level : 1);
  const notesOwned = () => Object.values(d.unlocks && d.unlocks.notes || {}).filter(Boolean).length;
  // one cooldown at a Barter stall (barter.js): gold out, an item and Barter XP in. On a Barter task the gold at
  // hand is what the task carries (`carried`), otherwise all the account's gold
  let carried = null;
  const atStall = (key, act, lucky) => {
    if (!act.buys) throw new Error('sim: what ' + act.id + ' sells is not known (rule barter.stallItems)');
    const held = sim.items.get('gold') || 0, won = [];
    const c = stallAction({ G, buys: act.buys, rates: ratesOf(key, act), level: account.skills.barter.level, gold: carried === null ? held : carried,
      value: id => d.itemsData[id].value, uniform, readings, lucky });
    sim.clock += c.seconds;
    if (c.spent) { sim.items.set('gold', held - c.spent); if (carried !== null) carried -= c.spent; }
    const actions = lucky ? 2 : 1;
    for (let i = 0; i < actions; i++) { gainXp('barter', c.xp / actions, won); if (lucky) gainXp('luck', c.xp / actions, won); }
    if (sim.vitals && !c.failed) {
      sim.vitals.hp = Math.min(d.getEffectiveMaxHP(), sim.vitals.hp + G.PASSIVE_HP_REGEN);
      sim.vitals.spirit = Math.min(d.getEffectiveMaxSpirit(), sim.vitals.spirit + G.PASSIVE_SPIRIT_REGEN);
    }
    for (const item of c.bought) { pack(item); won.push(...account.took(book.roll({ of: 'action', skill: 'barter', activity: act.id, tier: act.tier }))); }
    return { ...c, entries: won };
  };
  const sim = {
    clock: 0, d, account, book, items: new Map(),
    place: mapped ? G.RESPAWN_NODE_ID : null, // the node the account stands at, where there is a map
    seen: new Set(mapped ? [G.RESPAWN_NODE_ID] : []), // every place the account has stood at (discovered for the Master's Writ: queue.writ)
    /** The game's clock in ms: the moment the run started (startMs, counted from 00:00 UTC of some day) plus the time played. */
    now: () => startMs + sim.clock * 1000,
    walked: { seconds: 0, pixels: 0 }, // all the walking so far: to tasks and on bank trips
    // fights: HP and spirit now, the loadout fought with, the XP toggle ('acc' or 'str'), deaths so far
    vitals: modules ? { hp: d.getEffectiveMaxHP(), spirit: d.getEffectiveMaxSpirit() } : null,
    loadout: 'melee_1', train: 'str', deaths: 0,
    // auto-eat as the player has it set (the game's own settings to start with), and the bites taken so far
    autoEat: { hpThreshold: G.FOOD_AUTO_EAT_HP_THRESHOLD, maxWaste: G.FOOD_AUTO_EAT_MAX_WASTE_FRACTION }, eaten: 0,
    credits: G.STARTING_REROLL_CREDITS, // reroll credits
    barterCredits: G.STARTING_BARTER_REROLL_CREDITS || 0, // barter reroll credits (the Barter panel's)
    /** The free pips of the node lever of `node`: the diary tier of its bank. */
    nodeFloor: node => tierAt(node),
    levers, // the lever settings the queue rolls by: { skills: { skill: position }, activities: { skill: { id: { weight, quantity } } }, nodes: { skill: { node: position } } }
    // skill credits (rule lever.credits): the shared pool is its start and one credit a level of the total level, the levels an account starts with too
    skillCredits: { shared: (G.STARTING_TOTAL_SKILL_CREDITS || 0) + levelsHeld * (G.TOTAL_CREDIT_PER_LEVEL_UP || 0), own: Object.fromEntries(skills.map(s => [s, G.STARTING_INDIVIDUAL_SKILL_CREDITS || 0])) },
    scrolls: d.scrolls, // the treasure scrolls held, as the game keeps them: id → { tier, steps: [{ targetNodeId, completed }], completedSteps, totalSteps }
    diaryLog: [], // every diary step done: { bank, key, tier (of the bank's diary then), at (the clock) }
    scrollLog: [], // every scroll finished: { tier, at (the clock), by ('walk' or 'discover') }
    questLog: [], // every quest step done: { quest, step, at (the clock) }
    panel: null, // the Barter panel as last rolled: { level, charges, slots, charmed } (none before the first roll: the plan of rule barter.firstPanel)
    tasksDone: Object.fromEntries(skills.map(s => [s, 0])), // finished tasks per skill
    /** One cooldown of the activity `key` ('skill/activity'). Returns cooldown()'s result with `entries` won. */
    act(key, { lucky = false } = {}) {
      const act = activities.get(key);
      if (!act) throw new Error('sim: no activity ' + key);
      if (act.level > account.skills[act.skill].level) throw new Error('sim: ' + act.id + ' needs ' + act.skill + ' level ' + act.level);
      if (mapped && act.nodes && !act.nodes.includes(sim.place)) throw new Error('sim: ' + act.id + ' is not offered at ' + sim.place);
      if (act.skill === 'barter') return atStall(key, act, lucky);
      const c = cooldown(act, ratesOf(key, act), { lucky, stock: act.input ? sim.items.get(act.input) || 0 : 0, uniform, readings });
      sim.clock += c.seconds;
      if (c.used) sim.items.set(act.input, sim.items.get(act.input) - c.used);
      const won = [], unit = { of: 'action', skill: act.skill, activity: act.id, tier: act.tier };
      const gains = Math.max(1, c.rows.length + (c.scrap || 0)), share = c.xp / gains; // every item made pays its own XP
      for (let i = 0; i < gains; i++) {
        gainXp(act.skill, share, won);
        if (lucky) gainXp('luck', share, won); // rule lucky.mirror
      }
      if (sim.vitals && !c.failed) { // a successful action restores HP and spirit (one of each per cooldown)
        sim.vitals.hp = Math.min(d.getEffectiveMaxHP(), sim.vitals.hp + G.PASSIVE_HP_REGEN);
        sim.vitals.spirit = Math.min(d.getEffectiveMaxSpirit(), sim.vitals.spirit + G.PASSIVE_SPIRIT_REGEN);
      }
      // a failed Plunder attempt hurts (plunder.damage); auto-eat answers it once the damage is in (food.autoEat)
      let died = false;
      if (sim.vitals && c.failed && act.skill === 'plunder') {
        sim.vitals.hp = Math.max(0, sim.vitals.hp - G.plunderFailDamage(act.tier));
        died = sim.vitals.hp <= 0;
        const food = !died && eating({ maxHp: d.getEffectiveMaxHP() }, sim.clock);
        if (food && food.wants(sim.vitals) && sim.clock >= (sim.vitals.biteReady || 0) - 1e-9 && food.take(sim.vitals) > 0) sim.vitals.biteReady = sim.clock + food.cooldown;
      }
      // the successful actions of the cooldown: a double gather is one action that gives two items, so what the
      // action rolls of itself is rolled once an action, and each further item only follows its own row
      const actions = act.input ? c.rows.length : c.failed ? 0 : lucky ? 2 : 1;
      for (const [i, drawn] of c.rows.entries()) {
        const row = drawn === 'gold_jackpot' ? 'gold' : drawn; // the log knows one gold
        won.push(...account.took(book.roll(unit, { row, again: i >= actions })));
        if (row === null) continue;
        if (act.input) { keep(row); continue; }
        // gold and scrap coins come as amounts (gold.js): Plunder's by its tier and row, Bard's as rule bard.gold is read
        if (row === 'gold') {
          const gold = act.skill === 'plunder' ? plunderGold(act.tier, drawn === 'gold' ? 'common' : 'jackpot', readings) : readings['bard.gold'];
          if (gold > 0) pack('gold', withPurses(d, G, gold));
          continue;
        }
        if (G.VIRTUAL_SCRAP_IDS ? G.VIRTUAL_SCRAP_IDS[row] : row === 'scrap_coins') continue; // scraps are virtual: nothing is kept
        const scroll = /^scroll_t(\d+)$/.exec(row);
        if (scroll) { gotScroll(+scroll[1]); continue; }
        // a raw gathered may turn into its rare version; the log follows what it turned into
        const as = gatheredAs(G, row, uniform), gathered = { of: 'gathered', item: row };
        pack(as.item);
        won.push(...account.took(book.roll(gathered, { row: as.item === row ? null : as.item })));
        for (const id of as.extra) { pack(id); won.push(...account.took(book.roll(gathered, { row: id }))); }
      }
      diaryDone('skill:' + act.skill + ':' + act.id, sim.place, 'action');
      // a Discover action that worked may do a scroll's step (scroll.discover), at the skill's own level
      if (act.skill === 'discover' && !c.failed) chested(stepByDiscover(d, G, { tier: act.tier, level: account.skills.discover.level, uniform }), won, 'discover');
      if (mapped && act.input) bag.slots++; // processing: one of the inputs carried is used, or was to be
      return { ...c, died, entries: won };
    },
    /**
     * Run one queue task to its end: { kind: 'skilling', activity, quantity, lucky }. Returns { seconds, cooldowns,
     * progress, entries }. A finished skilling task pays its reroll credit (queue.credits) and rolls what a finished
     * task rolls (the relics and telescopes, by the log book). A Plunder task ends unpaid, with `died`, when a failed
     * attempt takes the last HP (plunder.damage).
     */
    runTask(task) {
      if (task.kind === 'slay') return sim.slayTask(task);
      if (task.kind !== 'skilling') throw new Error('sim: ' + task.kind + ' tasks are not built yet');
      const act = activities.get(task.activity), out = { seconds: 0, cooldowns: 0, progress: 0, trips: 0, entries: [] };
      if (!act) throw new Error('sim: no activity ' + task.activity);
      if (mapped && task.node) { const w = sim.walk(task.node, { task: true }); out.seconds += w.seconds; out.entries.push(...w.entries); }
      // a Barter task takes gold out of the bank by the Barter level, less the coin that always stays
      if (act.skill === 'barter') carried = Math.max(0, Math.min((sim.items.get('gold') || 0) - G.BARTER_MIN_GOLD_RESERVE, G.WITHDRAW_COINS_AMOUNT_PER_BARTER_LEVEL * account.skills.barter.level));
      try {
        while (out.progress < task.quantity) {
          const c = sim.act(task.activity, { lucky: task.lucky });
          out.seconds += c.seconds; out.cooldowns++; out.progress += c.progress; out.entries.push(...c.entries);
          if (c.died) { out.died = true; sim.die(act.skill); return out; } // out of HP on a failed Plunder attempt
          // a full bag is banked while the task goes on; at a stall some slots hold no bought item (bank.barterBag)
          if (out.progress < task.quantity) bankTrips(sim.place, out, act.skill === 'barter' ? readings['bank.barterBag'] || 0 : 0);
        }
      } finally { carried = null; }
      sim.credits += G.REROLL_CREDIT_PER_TASK_COMPLETE;
      if (act.skill === 'barter') sim.barterCredits += G.BARTER_REROLL_CREDIT_PER_BARTER_TASK;
      sim.tasksDone[act.skill]++;
      sim.skillCredits.own[act.skill] += G.INDIVIDUAL_CREDIT_PER_TASK_COMPLETE || 0;
      const unit = { of: 'task', kind: 'skilling', tier: act.tier };
      out.entries.push(...account.took(book.roll(unit)));
      discovered(act.skill, unit, out);
      diaryDone('skill:' + act.skill + ':' + act.id, sim.place, 'task');
      questEvent({ type: 'task', nodeId: mapped ? sim.place : task.node });
      return out;
    },
    /** The chance that a kill on a slay task corrupts the mob (doubled parts on a Chaos master's task). */
    corruption: chaosTask => corruptionChance(d, G, chaosTask, readings),
    /**
     * Fight the mob of encounter `taskId` until it or the account is out of HP. wait: the mob was just killed, so
     * its respawn is waited for first. onTask: it is the active slay task's mob. corrupted: it is the corrupted
     * mob a kill brought back. Returns { seconds, killed, died, counts (toward the task), corrupts (the kill
     * corrupted the mob), bites (foods auto-eat took), ammo (arrows or missiles used up), entries }.
     */
    kill(taskId, { wait = false, onTask = true, lucky = false, chaosTask = false, corrupted = false } = {}) {
      const enc = encounterOf.get(taskId), sheet = sheetOf(taskId, corrupted), mob = mobTypes[enc.mobs[0].mobType];
      const out = { seconds: wait ? respawnSeconds(d, G, onTask) : 0, killed: false, died: false, counts: 0, corrupts: false, bites: 0, ammo: 0, entries: [] };
      // gear changed on this loadout, or another loadout than last time: the first attack waits longer (rule gear.swap)
      const swapped = readings['gear.swap'] && (changed.has(sim.loadout) || fought !== sim.loadout);
      changed.delete(sim.loadout); fought = sim.loadout;
      // a potion that runs out changes both sides' sheets, so every attack asks for the sheet as it is then
      const now = () => sheetOf(taskId, corrupted);
      const potionsOn = !!d.activePotions && !(d.combatPotionUse && d.combatPotionUse.combat === false);
      const player = {
        interval: sheet.player.interval, first: sheet.player.interval * (swapped ? G.EQUIPMENT_SWAP_COOLDOWN_MULTIPLIER : 1),
        maxHp: sheet.player.maxHp, rise: sheet.player.rise, venge: sheet.player.venge,
        strike(spirit, target) {
          const at = now(), damage = at.player.strike(spirit, target);
          // an attack of a style that uses ammo takes one, unless the saver keeps it (rule ammo.use)
          if (at.ammo && sim.items.get(at.ammo) > 0) {
            const save = ammoSaver(d, G, d.itemsData[at.ammo].ammoType, perAmmoItem);
            if (!(save > 0 && uniform() < save)) { sim.items.set(at.ammo, sim.items.get(at.ammo) - 1); out.ammo++; }
          }
          if (potionsOn && spend(d, at.potionStyle)) version++; // the style's potion: one attack of it (rule potion.drain)
          return damage;
        },
      };
      const foe = {
        interval: sheet.mob.interval, hp: sheet.mob.hp,
        strike(spirit) {
          const damage = now().mob.strike(spirit);
          if (potionsOn && spend(d, 'defensive')) version++; // the defensive potion: every attack on the player
          return damage;
        },
      };
      const life = mobLife({ G, player, mob: foe, state: sim.vitals, readings, food: eating(sheet, sim.clock + out.seconds), clock: sim.clock + out.seconds,
        spiritLow: d.activePotions ? state => spiritCharge(d, G, state, sheet.maxSpirit) : null });
      out.bites = life.bites;
      out.seconds += life.seconds;
      sim.clock += out.seconds;
      const bonus = bonusOf;
      const chosen = sheet.skills[sim.train];
      for (const damage of life.hits) {
        if (!(damage > 0)) continue;
        const xp = combatXp(G, damage, { skills: sheet.skills, train: sim.train, bonus, lucky: lucky && onTask, readings });
        for (const [skill, amount] of Object.entries(xp)) if (amount > 0) gainXp(skill, amount, out.entries);
        if (lucky && onTask && xp[chosen] > 0) gainXp('luck', xp[chosen], out.entries); // rule lucky.mirror
      }
      if (life.died) { out.died = true; return out; }
      out.killed = true;
      diaryDone('combat:' + taskId, enc.nodeId, 'action');
      questEvent({ type: 'kill', taskId });
      const times = corrupted ? corruption.reKillXp : 1;
      const doubled = lucky && onTask ? G.LUCK_TASK_XP_MULT - 1 : 0;
      const flat = (skill, base, more) => (readings['lucky.xpOrder'] === 'mult' ? base * (1 + bonus(skill)) * (1 + more) * times : base * (1 + bonus(skill) + more) * times);
      if (onTask && mob.slayXPOnKill) {
        const xp = flat('slay', mob.slayXPOnKill, doubled);
        gainXp('slay', xp, out.entries);
        if (doubled) gainXp('luck', xp, out.entries);
      }
      if (mob.spiritXPOnKill) gainXp('spirit', flat('spirit', mob.spiritXPOnKill, readings['spirit.luckyXp'] ? doubled : 0), out.entries);
      sim.vitals.spirit = Math.min(sheet.maxSpirit, sim.vitals.spirit + spiritRegen(d, G, sheet.maxSpirit));
      // loot
      const rolls = (onTask ? taskLoot * (chaosTask ? corruption.chaosTaskRolls : 1) : 1) * (corrupted ? corruption.reKillRolls : 1);
      for (let i = 0; i < rolls; i++) {
        const loot = lootRoll(enc, d.itemsData || {}, { rares: onTask, once: id => book.owned.has(mobEntry.get(taskId + '/' + id)), uniform });
        for (const [id, n] of loot.items) pack(id, id === 'gold' ? withPurses(d, G, n) : n); // (the Coin Purses' perk row names mob drops)
        if (onTask) out.entries.push(...account.took(book.roll({ of: 'lootRoll', encounter: taskId }, { drops: loot.drops })));
      }
      if (onTask && !corrupted) out.corrupts = uniform() < sim.corruption(chaosTask);
      // how far the kill moves the task: the Reducer and the Extender, when worn
      out.counts = corrupted && !readings['slay.corruptedReKill'].counts ? 0 : 1;
      if (onTask && out.counts) for (const { special } of modules.SpecialEffects.getEquippedSpecials(d.equipmentLoadouts && d.equipmentLoadouts[sim.loadout], d.itemsData || {})) {
        if (special.effect === 'slay_double' && uniform() < special.params.doubleChance) out.counts = 2;
        if (special.effect === 'slay_skip' && uniform() < special.params.skipChance) out.counts = 0;
      }
      return out;
    },
    /**
     * Tell the simulator that the client copy or the account was changed from outside it (a plan that tries a
     * level, an entry, an item or a talent on the account and puts things back): what it keeps of their figures
     * (action rates, XP bonuses, fight sheets) is worked out again when next asked.
     */
    touch() {
      version++;
    },
    /**
     * The talent points of `tree` ('delve' or 'fortify'; talents.js): { have (one a level of the tree's skill),
     * spent, open: [ids of the nodes that can be allocated now] }.
     */
    talents(tree) {
      return talentState(modules.RaidTreeEffects, d, account.skills[tree] ? account.skills[tree].level : 1, tree);
    },
    /** Allocate node `id` of `tree`: it counts from the next action on. Throws where the game's own check refuses. */
    talent(tree, id) {
      allocateTalent(modules.RaidTreeEffects, d, account.skills[tree] ? account.skills[tree].level : 1, tree, id);
      version++;
    },
    /**
     * Make `quantity` of a Smith, Craft or Imbue recipe's item (craft.js), with `skill` where two skills can make
     * it. Takes no time. Returns { made (items), xp, entries }; throws when the game would refuse the craft.
     */
    craft(itemId, { skill, quantity = 1 } = {}) {
      if (!world) throw new Error('sim: no recipes to craft from');
      const c = crafting(world, d, id => sim.items.get(id) || 0, itemId, { skill, quantity, readings });
      for (const u of c.uses) sim.items.set(u.itemId, sim.items.get(u.itemId) - u.qty);
      unwear();
      keep(itemId, c.made);
      const won = [];
      if (c.xp > 0) gainXp(c.skill, c.xp, won);
      won.push(...account.took(book.roll({ of: 'craft', item: itemId })));
      return { made: c.made, xp: c.xp, entries: won };
    },
    /**
     * Finish `quantity` of a potion or soup at the Brew panel (craft.js finishing); rawId picks the row. Takes no
     * time. Returns { made, xp { skill: XP }, entries }.
     */
    finish(resultId, { rawId, quantity = 1 } = {}) {
      if (!world) throw new Error('sim: no recipes to finish from');
      const f = finishing(world, d, id => sim.items.get(id) || 0, resultId, { rawId, quantity });
      for (const u of f.uses) sim.items.set(u.itemId, sim.items.get(u.itemId) - u.qty);
      keep(resultId, f.made);
      const won = [];
      for (const [skill, xp] of Object.entries(f.xp)) if (xp > 0) gainXp(skill, xp, won);
      won.push(...account.took(book.roll({ of: 'finish', item: resultId })));
      return { made: f.made, xp: f.xp, entries: won };
    },
    /**
     * Use `quantity` of a gem or a combat lamp for its flat XP to attack skill `skill` (rules gem.xp, xp.lamps),
     * paid as one XP gain. Returns { xp, entries }.
     */
    useLamp(itemId, skill, { quantity = 1 } = {}) {
      const item = d.itemsData && d.itemsData[itemId], lamp = !!item && item.consumableType === 'lamp';
      if (!lamp && !G.isCombatXpItem(itemId, item)) throw new Error('sim: ' + itemId + ' pays no XP');
      if (lamp && (skill === 'luck' || !account.skills[skill])) throw new Error('sim: a lamp cannot be used on ' + skill);
      if (!lamp && !G.COMBAT_LAMP_SKILLS.includes(skill)) throw new Error('sim: ' + itemId + ' pays ' + G.COMBAT_LAMP_SKILLS.join(', ') + ' only');
      const have = sim.items.get(itemId) || 0;
      if (!(Number.isInteger(quantity) && quantity > 0) || have < quantity) throw new Error('sim: ' + quantity + ' ' + itemId + ' asked, ' + have + ' held');
      sim.items.set(itemId, have - quantity);
      // a lamp: its multiplier times the chosen skill's level as the request is made (the plan of rule lamp.use); the
      // Massive Lamp also pays every other skill but Luck by that skill's own level
      const won = [], xp = (lamp ? item.xpMultiplier * account.skills[skill].level : G.combatXpFlat(itemId, item)) * quantity;
      const others = lamp && item.allSkillBonus ? Object.keys(account.skills).filter(s => s !== skill && s !== 'luck').map(s => [s, item.allSkillBonus * account.skills[s].level * quantity]) : [];
      gainXp(skill, xp, won);
      for (const [s, amount] of others) gainXp(s, amount, won);
      return { xp, entries: won };
    },
    /**
     * Move a lever to position `to` (levers.js; rule lever.credits). lever 'skill': a skill's, 'quests' or 'luck',
     * paid from the shared pool. lever 'weight' or 'quantity': activity `id` of `skill` (for 'slay' a mob's task
     * id); lever 'node': node `id` for `skill`; these are paid from the skill's own pool. Lowering a lever gives
     * credits back. Returns { from, to, cost (negative: given back) }; throws when the game would refuse.
     */
    setLever({ lever, skill, id, to }) {
      const shared = lever === 'skill', pool = shared ? 'skill' : skill;
      if (!account.skills[skill] && !(shared && skill === 'quests')) throw new Error('sim: no skill ' + skill);
      const act = !shared && lever !== 'node' ? (skill === 'slay' ? encounterOf.get(id) : activities.get(skill + '/' + id)) : null;
      if (!shared && lever !== 'node' && !act) throw new Error('sim: no activity ' + skill + '/' + id);
      if (lever === 'node' && mapped && !nodeOf.has(id)) throw new Error('sim: no node ' + id);
      const [low, high] = leverRange(G, lever, { processing: !!act && act.kind === 'processing' });
      if (!(Number.isInteger(to) && to >= low && to <= high)) throw new Error('sim: the ' + lever + ' lever moves between ' + low + ' and ' + high);
      const set = sim.levers, floor = lever === 'node' ? tierAt(id) : 0;
      const slot = shared ? (set.skills ||= {}) : lever === 'node' ? ((set.nodes ||= {})[skill] ||= {}) : (((set.activities ||= {})[skill] ||= {})[id] ||= { weight: 0, quantity: 0 });
      const key = shared ? skill : lever === 'node' ? id : lever, from = slot[key] || 0;
      const cost = leverCost(G, lever, to, floor) - leverCost(G, lever, from, floor), held = shared ? sim.skillCredits.shared : sim.skillCredits.own[skill];
      if (cost > held) throw new Error('sim: ' + cost + ' ' + pool + ' credits asked, ' + held + ' held');
      if (shared) sim.skillCredits.shared -= cost; else sim.skillCredits.own[skill] -= cost;
      slot[key] = to;
      return { from, to, cost };
    },
    /**
     * Begin quest `questId` (quests.js questRefusal): throws when the game would refuse. Takes no time.
     */
    beginQuest(questId) {
      if (!world || !world.quests) throw new Error('sim: no quests to begin');
      const no = questRefusal(G, world, d, questId, { levelOf, totalLevel: () => Object.values(account.skills).reduce((t, s) => t + s.level, 0) });
      if (no) throw new Error('sim: ' + no);
      d.quests.active[questId] = { currentStep: 0, status: 'active', rewardClaimed: false };
    },
    /**
     * Claim a quest whose steps are all done (rule quest.rewards): its XP with the Alms tiers' quest bonus and no
     * other (the plan of rule xp.bonusScope), rounded down skill by skill, its items, its reroll credits, its log
     * entry and unlocks. Takes no time. Returns { xp: { skill: XP }, items: [{ itemId, quantity }], credits, entries }.
     */
    claimQuest(questId) {
      const state = d.quests.active[questId], q = state && world.quests.get(questId);
      if (!q) throw new Error('sim: ' + questId + ' is not active');
      if (state.currentStep < q.steps.length) throw new Error('sim: ' + questId + ' has steps left');
      const out = { xp: {}, items: (q.rewards.items || []).map(r => ({ ...r })), credits: q.rewards.rerollCredits || 0, entries: [] };
      const bonus = questXpBonus(G, levelOf('alms'));
      delete d.quests.active[questId];
      for (const [skill, base] of Object.entries(q.rewards.xp || {})) {
        out.xp[skill] = base * (1 + bonus); // not rounded (xp.rounding)
        gainXp(skill, out.xp[skill], out.entries);
      }
      for (const r of out.items) keep(r.itemId, r.quantity);
      sim.credits += out.credits;
      out.entries.push(...account.took(book.roll({ of: 'quest', quest: questId })));
      if (!d.quests.completed.includes(questId)) d.quests.completed.push(questId);
      return out;
    },
    /**
     * Open `quantity` treasure chests of `tier` held (at most MAX_CHESTS_PER_OPEN at once; no time passes). Each pays
     * chestCompletionXP(tier) Discover XP (no XP bonus: the plan of xp.bonusScope) and makes scrollSteps(tier) loot
     * rolls, more by a Potion of Discovery in effect, which keeps its charges (chest.rolls, chest.potionRolls). A
     * loot roll lands on a row of the wiki's table for the tier and gives 5 to 20 of its item, more by the Looter's
     * Sacks, gold more by the Coin Purses (chest.loot); a gear row or the wrap's row gives nothing in the plan
     * (chest.gear). Each loot roll then rolls the log's chest entries of the tier.
     * Returns { xp, rolls, loot: [{ itemId, quantity }], entries }.
     */
    openChest(tier, { quantity = 1 } = {}) {
      const id = 'treasure_chest_t' + tier, held = sim.items.get(id) || 0, table = chests && chests[tier];
      if (!(Number.isInteger(quantity) && quantity > 0) || quantity > G.MAX_CHESTS_PER_OPEN) throw new Error('sim: at most ' + G.MAX_CHESTS_PER_OPEN + ' chests open at once');
      if (held < quantity) throw new Error('sim: ' + quantity + ' ' + id + ' asked, ' + held + ' held');
      if (!table) throw new Error('sim: no loot table for a tier ' + tier + ' chest');
      const out = { xp: 0, rolls: 0, loot: [], entries: [] };
      const potion = d.activePotions && d.activePotions.discovery && d.activePotions.discovery[0];
      const perChest = G.scrollSteps(tier) + (potion && G.DISCOVERY_POTION_LOOKUP[potion.potionId] ? G.DISCOVERY_POTION_LOOKUP[potion.potionId].chestBonusRolls || 0 : 0);
      sim.items.set(id, held - quantity);
      for (let c = 0; c < quantity; c++) {
        const xp = G.chestCompletionXP(tier);
        out.xp += xp;
        gainXp('discover', xp, out.entries);
        for (let r = 0; r < perChest; r++) {
          const row = chestRow(table, uniform), item = d.itemsData && d.itemsData[row.itemId];
          const gear = !!item && item.type === 'equipment' && item.slot !== 'ammo'; // the table's rows of weight 1: gear pieces and the wrap
          if (!gear) {
            const n = chestQuantity(G, d, uniform), given = row.itemId === 'gold' ? withPurses(d, G, n) : n;
            keep(row.itemId, given);
            out.loot.push({ itemId: row.itemId, quantity: given });
          } else if (readings['chest.gear'] === 'piece' && !/^wayfarer_wrap_t\d+$/.test(row.itemId)) { // the wrap is the log's to give (chest.rolls)
            keep(row.itemId, 1);
            out.loot.push({ itemId: row.itemId, quantity: 1 });
          }
          out.rolls++;
          out.entries.push(...account.took(book.roll({ of: 'chestRoll', tier })));
        }
      }
      if (!d.chestRolls) d.chestRolls = {};
      d.chestRolls[tier] = (d.chestRolls[tier] || 0) + out.rolls;
      return out;
    },
    /**
     * Give `gold` to Alms (rule alms.donate): the gold is gone, Alms gains the XP the Alms panel shows for it, and no
     * time passes. Returns { xp, entries }.
     */
    donate(gold) {
      if (!(Number.isInteger(gold) && gold > 0)) throw new Error('sim: Alms takes a whole amount of gold');
      const held = sim.items.get('gold') || 0;
      if (gold > held) throw new Error('sim: ' + gold + ' gold asked, ' + held + ' held');
      const out = { xp: almsXp(G, gold, bonusOf('alms')), entries: [] };
      sim.items.set('gold', held - gold);
      gainXp('alms', out.xp, out.entries);
      return out;
    },
    /**
     * Roll a new Barter panel (barter.js; rules barter.panel, barter.panelOdds): BARTER_REROLL_COST barter credits
     * go, and the panel open before is dropped with whatever charges it had left. Takes no time. Returns the panel.
     */
    rollPanel() {
      if (!world) throw new Error('sim: no items to roll a panel from');
      const level = account.skills.barter.level, cost = G.BARTER_REROLL_COST;
      if (level < G.BARTER_PANEL_UNLOCK_LEVELS[0]) throw new Error('sim: the Barter panel opens at Barter ' + G.BARTER_PANEL_UNLOCK_LEVELS[0]);
      if (sim.barterCredits < cost) throw new Error('sim: a panel roll takes ' + cost + ' barter credits, ' + sim.barterCredits + ' held');
      sim.barterCredits -= cost;
      sim.panel = { ...rollPanel({ G, world, levelOf, notes: notesOwned(), uniform, readings }), charmed: false };
      return sim.panel;
    },
    /**
     * Buy or sell `quantity` units on the panel's row `index`, as the row says: each unit spends a charge. A buy
     * needs the gold; a sale leaves one of the item and its gold counts the Coin Purses. The last charge pays the
     * panel's XP at the Barter level then, a step for each Trader's Notes tier and for the talent, with no XP
     * bonus (the plan of rule xp.bonusScope). Takes no time. Returns { gold (in, or out as a negative), xp, entries }.
     */
    trade(index, quantity = 1) {
      const panel = sim.panel, slot = panel && panel.slots.find(s => s.index === index);
      if (!slot) throw new Error('sim: the panel has no row ' + index);
      if (!(Number.isInteger(quantity) && quantity > 0)) throw new Error('sim: a trade takes a whole number of units');
      if (quantity > panel.charges) throw new Error('sim: ' + quantity + ' asked, ' + panel.charges + ' charges left');
      if (slot.price === null) throw new Error('sim: the price of ' + slot.itemId + ' is not known (rule barter.panelPrice)');
      const held = sim.items.get(slot.itemId) || 0, gold = sim.items.get('gold') || 0, out = { gold: 0, xp: 0, entries: [] };
      if (slot.side === 'buy') {
        if (slot.price * quantity > gold) throw new Error('sim: ' + slot.price * quantity + ' gold asked, ' + gold + ' held');
        out.gold = -slot.price * quantity;
        keep(slot.itemId, quantity);
      } else {
        if (quantity > held - 1) throw new Error('sim: ' + quantity + ' asked, ' + Math.max(0, held - 1) + ' can be sold');
        out.gold = withPurses(d, G, slot.price * quantity);
        sim.items.set(slot.itemId, held - quantity);
      }
      sim.items.set('gold', gold + out.gold);
      panel.charges -= quantity;
      if (panel.charges === 0) {
        out.xp = G.barterPanelXp(account.skills.barter.level, notesOwned() + (d._getTalentEffects().barterPanelXp || 0));
        gainXp('barter', out.xp, out.entries);
      }
      return out;
    },
    /** Use Trader's Charm on the panel's row `index` (barter.js charmRow): once a roll. Returns the row as it is now. */
    charm(index) {
      const panel = sim.panel, at = panel ? panel.slots.findIndex(s => s.index === index) : -1;
      if (at < 0) throw new Error('sim: the panel has no row ' + index);
      if (!(d.unlocks && d.unlocks.barterCharms && d.unlocks.barterCharms.traders_charm)) throw new Error('sim: Trader\'s Charm is not owned');
      if (panel.charmed) throw new Error('sim: Trader\'s Charm was already used on this panel');
      panel.charmed = true;
      return panel.slots[at] = charmRow({ G, world, slot: panel.slots[at], notes: notesOwned(), uniform, readings });
    },
    /** Scrap a gem weapon for the gems of its upgrades (craft.js scrapping). Returns { gems, gold (paid) }. */
    scrap(itemId) {
      if (!world) throw new Error('sim: no recipes to scrap by');
      const r = scrapping(world, id => sim.items.get(id) || 0, itemId);
      sim.items.set(itemId, sim.items.get(itemId) - 1);
      if (r.gold) sim.items.set('gold', sim.items.get('gold') - r.gold);
      for (const [id, n] of Object.entries(r.gems)) keep(id, n);
      unwear();
      return r;
    },
    /**
     * Walk to node `to` along the game's own route (the client copy's getPathDistance). Every route passes a bank,
     * where the bag is emptied at no cost. On a task's walk (`task`) a teleport charge held fires when the route is
     * longer than its tier's distance: a Perfect Crystal lands at `to` (the bag is kept), a Stable one at its
     * nearest bank, a Faulty one at a bank picked at random; the rest is walked.
     * Returns { seconds, pixels (walked), entries, teleported (the tier, when a charge fired) }.
     */
    walk(to, { task = false } = {}) {
      if (!mapped) throw new Error('sim: no map to walk on');
      if (!nodeOf.has(to)) throw new Error('sim: no node ' + to);
      const won = [], from = sim.place, out = { seconds: 0, pixels: 0, entries: won };
      if (to === from) return out;
      let start = from; // where the walked part begins
      let pixels = d.getPathDistance(from, to);
      // a teleport crystal's charge fires on a task's walk longer than its tier's distance (rule teleport.fire)
      const stack = d.activePotions && d.activePotions.teleport, head = task && stack && stack[0];
      if (head && pixels > (G.TELEPORT_TIER_THRESHOLDS[head.tier] || G.TELEPORT_DISTANCE_THRESHOLD)) {
        if (--head.chargesRemaining <= 0) stack.shift();
        out.teleported = head.tier;
        out.seconds += readings['teleport.delay']; sim.clock += readings['teleport.delay'];
        const dest = nodeOf.get(to), banks = [...nodeOf.values()].filter(n => n.type === 'bank');
        const landed = head.tier >= 3 ? to
          : head.tier === 2 ? (dest.type === 'bank' ? to : dest.nearestBankId)
          : banks[Math.floor(uniform() * banks.length)].id; // readings['teleport.random']: every bank alike
        if (landed !== to || dest.type === 'bank') emptyBag(); // landed at a bank
        pixels = landed === to ? 0 : d.getPathDistance(landed, to);
        start = landed;
      } else emptyBag(); // every walked route passes a bank
      if (pixels > 0) out.seconds += travel(pixels, won);
      out.pixels = pixels;
      sim.place = to;
      sim.seen.add(to);
      passing(start, to, won);
      questEvent({ type: 'arrive', nodeId: to });
      return out;
    },
    /**
     * Use `quantity` teleport crystals held: each adds its chargesPerUse charges (no Potion Efficiency). One tier
     * is held at a time: which charge fires when several tiers are held is an open rule (teleport.fire).
     */
    useCrystal(itemId, { quantity = 1 } = {}) {
      const item = d.itemsData && d.itemsData[itemId], have = sim.items.get(itemId) || 0;
      if (!item || item.consumableType !== 'teleport') throw new Error('sim: ' + itemId + ' is no teleport crystal');
      if (!(Number.isInteger(quantity) && quantity > 0) || have < quantity) throw new Error('sim: ' + quantity + ' ' + itemId + ' asked, ' + have + ' held');
      if (!d.activePotions) d.activePotions = {};
      const stack = d.activePotions.teleport || (d.activePotions.teleport = []);
      const other = stack.find(c => c.tier !== item.teleportTier);
      if (other) throw new Error('sim: ' + itemId + ' not used: charges of tier ' + other.tier + ' are still held');
      if (!stack.length) stack.push({ potionId: itemId, tier: item.teleportTier, chargesRemaining: 0 });
      stack[0].chargesRemaining += item.chargesPerUse * quantity;
      sim.items.set(itemId, have - quantity);
    },
    /** Drink `quantity` of a potion held (potions.js): each joins its queue at the Potion Efficiency of now. */
    drink(potionId, { quantity = 1 } = {}) {
      const have = sim.items.get(potionId) || 0;
      if (!(Number.isInteger(quantity) && quantity > 0) || have < quantity) throw new Error('sim: ' + quantity + ' ' + potionId + ' asked, ' + have + ' held');
      const efficiency = tooltips ? tooltips._computePotionEfficiency() : 1;
      for (let i = 0; i < quantity; i++) drink(d, G, potionId, efficiency);
      sim.items.set(potionId, have - quantity);
      version++;
    },
    /** Put an item held on a loadout (gear.js). Returns { slot, was, off }; throws when it cannot be worn. */
    equip(loadout, itemId) {
      const r = wear(d, G, id => sim.items.get(id) || 0, loadout, itemId, readings);
      if (r.was !== itemId || r.off.length) { version++; changed.add(loadout); }
      return r;
    },
    /** Empty a slot of a loadout. Returns the item that was on it, or null. */
    unequip(loadout, slot) {
      const was = takeOff(d, G, loadout, slot);
      if (was) { version++; changed.add(loadout); }
      return was;
    },
    /**
     * Dying (the client's own text): the task is cancelled, at the price of skipping it in reroll credits and
     * DEATH_GOLD_PER_TOTAL_LEVEL gold per total level, or what is left of each. The account comes back with full HP
     * and spirit (death.hp). A death on a Plunder task (kind 'plunder') also loses what the bag holds
     * (plunder.damage). The row the death adds to the queue is the queue's deathRow().
     */
    die(kind) {
      if (kind === 'plunder' && G.DEATH_THIEVING_LOSE_INVENTORY) loseBag(); // before the gold is taken: the most that can be lost
      deathCost(kind);
      if (mapped) { sim.place = G.RESPAWN_NODE_ID; sim.seen.add(sim.place); emptyBag(); } // back at the respawn bank
    },
    /**
     * Skip the task being done ({ kind }): it is dropped for a reroll's price by its kind, REROLL_COST for a
     * skilling task and SLAY_REROLL_COST for a fight, and pays nothing a finished task pays. Refused without the
     * credits. (The game allows no skip inside a raid or the Fortress; those are single moves here.)
     */
    skip(task) {
      const cost = skipCost(task.kind);
      if (sim.credits < cost) throw new Error('sim: a skip of a ' + task.kind + ' task costs ' + cost + ' credits, ' + sim.credits + ' held');
      sim.credits -= cost;
      return { credits: cost };
    },
    /**
     * Run a tiered dungeon once, the host with clones for a full party (rules raid.fullParty, raid.party): its
     * waves, its corrupted wave and its boss wave (raid.js), with the gap between waves. A raid is entered from its
     * lobby wherever the account stands, and the account is back there afterwards (raid.place): no walk. Everyone fights with the loadout the account has on (the raid loadout); the clones start as the host
     * is and use the host's food, ammo and potions (raid.clones). The host's own damage pays Delve XP at the
     * dungeon's rate, blow by blow; a cleared run pays the flat Delve XP, rolls the dungeon's rares when the
     * host dealt more than the gate's share of the damage (raid.rareGate), counts for the Tablet and may earn the
     * Glyph by its time, and gives one common (raid.commons). A wipe gives none of that. A member out of HP is out of
     * the wave and back for the next; what that costs the host is as rule raid.death is read.
     * dry: a dry run ({ uniform: the luck to play it on, stock: { item: count } put at hand for this run alone,
     * only: true when the stock is all the food of the run, the food the account holds left out, waves: the luck
     * the Chaos Dungeon's waves are made on, apart from the luck of the fights, fresh: true for a run that starts
     * at full HP and with no spirit, not as the account stands }):
     * what the run would be, with nothing paid, rolled, used up or kept, and the account, its clock and its own luck
     * left as they were (fight.js raidOdds); its result names `used`: { item: count } what it would have used up.
     * Returns { seconds, run (the run's own clock, the same), completed, wiped, waves (cleared), died (how often the host ran out of HP), damage (the
     * host's), share (of the party's damage), attacks, bites, ammo, entries }.
     */
    raid(raidId, { dry = null, until = Infinity, clones: asked = null } = {}) {
      const raid = raidOf.get(raidId);
      if (!raid) throw new Error('sim: no raid ' + raidId);
      const chaos = !!raid.endless && raid.kind !== 'skilling';
      if (!chaos && (raid.endless || !raid.bossWave)) throw new Error('sim: the ' + raidId + ' raid is not built yet');
      if (chaos && !dry && chaosKey && !book.owned.has(chaosKey)) throw new Error('sim: ' + raidId + ' needs ' + chaosKey); // rule chaos.unlock
      for (const [skill, need] of [['slay', raid.slayLevelRequired], ['delve', raid.delveLevelRequired]])
        if (need > account.skills[skill].level) throw new Error('sim: ' + raidId + ' needs ' + skill + ' level ' + need);
      if (dry && !dry.playing) {
        // a dry run: played on copies and on the caller's luck, and everything put back as it was
        const was = { items: sim.items, vitals: { ...sim.vitals }, clock: sim.clock, eaten: sim.eaten, potions: d.activePotions && structuredClone(d.activePotions),
          source, version, changed: changed.has(sim.loadout), fought };
        sim.items = new Map(sim.items);
        if (dry.only) for (const id of [...sim.items.keys()]) if (d.itemsData && d.itemsData[id] && d.itemsData[id].healHP > 0) sim.items.delete(id);
        for (const [id, n] of Object.entries(dry.stock || {})) sim.items.set(id, (sim.items.get(id) || 0) + n);
        const stocked = new Map(sim.items);
        if (dry.uniform) source = dry.uniform;
        wavesLuck = dry.waves || null;
        // (`fresh`: a plan's run, one of many of its kind: full HP, which the run before owes the food for, and no
        // spirit, which nothing gives back between runs; the clones start as the host does, raid.clones)
        if (dry.fresh) { sim.vitals.hp = d.getEffectiveMaxHP(); sim.vitals.spirit = 0; }
        try {
          const out = sim.raid(raidId, { dry: { playing: true }, until, clones: asked });
          out.used = {};
          for (const [id, n] of stocked) { const left = sim.items.get(id) || 0; if (left < n) out.used[id] = n - left; }
          return out;
        } finally {
          sim.items = was.items; sim.clock = was.clock; sim.eaten = was.eaten;
          for (const k of Object.keys(sim.vitals)) if (!(k in was.vitals)) delete sim.vitals[k];
          Object.assign(sim.vitals, was.vitals);
          if (was.potions) d.activePotions = was.potions;
          source = was.source; fought = was.fought; wavesLuck = null;
          // what is worked out and kept (sheets, rates, bonuses) hangs on nothing the run had of its own unless the
          // run moved the count (a potion charge spent): then nothing kept in it stands for the account put back
          if (version !== was.version) version++;
          if (was.changed) changed.add(sim.loadout); else changed.delete(sim.loadout);
        }
      }
      const out = { seconds: 0, run: 0, completed: false, wiped: false, waves: 0, damage: 0, share: 0, xp: 0, attacks: 0, bites: 0, ammo: 0, risen: 0, spent: {}, entries: [] };
      // a charge of the potion in effect in `queue`, where there is one (`spent`: the charges of the run by queue)
      const charge = queue => { if (!(d.activePotions[queue] && d.activePotions[queue][0])) return; out.spent[queue] = (out.spent[queue] || 0) + 1; if (spend(d, queue)) version++; };
      const death = readings['raid.death'];
      const loadout = sim.loadout, clones = partySize - 1;
      // the host gives each clone a loadout of its own (the lobby's choice, the client's raid_set_clone_loadout):
      // the ones asked for, else the ones set on the account (sim.clones), else the host's
      const set = asked || sim.clones || Array(clones).fill(loadout);
      if (set.length !== clones) throw new Error('sim: a party is the host and ' + (clones === 4 ? 'four' : clones) + ' clones');
      for (const id of set) if (id !== loadout && G.LOADOUT_DEFS && !G.LOADOUT_DEFS[id]) throw new Error('sim: no loadout ' + id);
      const worn = [loadout, ...set];
      const swapped = readings['gear.swap'] && (changed.has(loadout) || fought !== loadout);
      changed.delete(loadout); fought = loadout;
      const potionsOn = !!d.activePotions && !(d.combatPotionUse && d.combatPotionUse.raid === false);
      // (a dungeon's HP is its own, raid.instance: a run starts at full HP wherever the host stands, and when it ends the host's HP is what it was)
      const party = Array.from({ length: partySize }, () => ({ hp: d.getEffectiveMaxHP(), spirit: sim.vitals.spirit, biteReady: sim.vitals.biteReady, vengeReady: sim.vitals.vengeReady }));
      const gap = waveGap(G, almsRespawnCut(d, G), clones);
      // the waves: a tiered dungeon's are listed; the Chaos Dungeon's are made as rule chaos.waves is read, one after
      // another until the party is wiped or the wave the host resets the run at (`until`) is cleared
      const listed = chaos ? [] : [...raid.waves.map(ids => ['plain', ids]), ['corrupted', raid.corruptedWave], ['boss', raid.bossWave]];
      const made = chaos && chaosWaves({ tiers: chaosTiers, pools: chaosPools, slimes: chaosSlimes, pick: n => Math.min(n - 1, Math.floor((wavesLuck || uniform)() * n)) });
      const nextWave = () => {
        if (chaos) {
          if (out.waves >= until) return null;
          const w = made();
          return { ids: w.slots.map(x => x.mob), growth: w.slots.map(x => chaosGrowth(x.corruption)), rate: chaosDelveRate(G, chaosTiers, w.wave), wave: w.wave };
        }
        if (out.waves >= listed.length) return null;
        const [kind, ids] = listed[out.waves];
        return { ids, growth: slotGrowth(kind, ids.length, grown), rate: G.RAID_DELVE_XP_TIER_MULT[raid.id] };
      };
      if (chaos) out.clears = [];
      let total = 0;
      for (let wave = nextWave(); wave; wave = nextWave()) {
        const { ids, growth, rate } = wave, slot = (j, i = 0) => slotSheet(ids[j], growth[j], worn[i]), first = slot(0);
        if (out.waves > 0) {
          sim.clock += gap; out.run += gap;
          // the dead come back between waves, with the HP rule raid.death is read to give; in the Chaos Dungeon a
          // member out of HP stays out where chaos.death is read so
          if (!(chaos && readings['chaos.death'] === 'out'))
            for (const m of party) if (m.dead) { m.dead = false; m.hp = Math.max(1, Math.min(first.maxHp, death.revive === 'full' ? Infinity : death.revive)); }
        }
        let kills = 0; // (Chaos Dungeon) the kills the host was standing for
        party.forEach((m, i) => {
          const own = slot(0, i);
          m.interval = own.player.interval; m.rise = own.rise || undefined; m.venge = own.venge || undefined; m.memo ||= {};
          m.first = out.waves === 0 && swapped ? m.interval * G.EQUIPMENT_SWAP_COOLDOWN_MULTIPLIER : undefined;
        });
        // the enemy a member's special always strikes: the one with the least HP, or the least of a defence
        const aims = worn.map((id, i) => slot(0, i).aim);
        const defenceOf = (k, key) => (mobTypes[ids[k]][key] || 0) * (growth[k] || 1);
        const least = (list, of) => list.reduce((a, b) => (of(b) < of(a) ? b : a)).mob;
        const w = raidWave({
          G, party, readings, clock: sim.clock,
          mobs: ids.map((id, j) => ({ hp: slot(j).mob.hp, interval: slot(j).mob.interval, swings: slot(j).mob.swings })),
          pick: n => Math.min(n - 1, Math.floor(uniform() * n)),
          maxHp: first.maxHp,
          aim: aims.some(Boolean) ? (i, list) => {
            const how = aims[i], by = how && /^lowest_(\w+)_def$/.exec(how);
            return how === 'lowest_hp' ? least(list, x => x.hp) : by ? least(list, x => defenceOf(x.mob, by[1] + 'Defense')) : null;
          } : null,
          strike(i, j, spirit, target) {
            target.memo = party[i].memo;
            const at = slot(j, i), damage = at.player.strike(spirit, target);
            if (at.ammo && sim.items.get(at.ammo) > 0) { // the host's ammo, whoever shoots
              const save = ammoSaver(d, G, d.itemsData[at.ammo].ammoType, perAmmoItem);
              if (!(save > 0 && uniform() < save)) { sim.items.set(at.ammo, sim.items.get(at.ammo) - 1); out.ammo++; }
            }
            if (potionsOn) charge(at.potionStyle);
            return damage;
          },
          struck(j, i, spirit, k, how) {
            const at = slot(j, i), damage = at.mob.strike(spirit, { crit: k === 0 && at.mob.swings > 1, taunted: !!(how && how.taunted) });
            if (potionsOn) charge('defensive');
            return damage;
          },
          food: eating(first, sim.clock),
          onKill(i) {
            party[i].spirit = Math.min(first.maxSpirit, party[i].spirit + spiritRegen(d, G, first.maxSpirit));
            // every kill of the Chaos Dungeon rolls each band for a host who is standing (rule chaos.specialCurve)
            if (!chaos || party[0].dead) return;
            kills++;
            if (!dry) for (const band of chaosBands) out.entries.push(...account.took(book.roll({ of: 'kill', raid: raid.id, band }, { wave: wave.wave })));
          },
          spiritLow: d.activePotions ? m => spiritCharge(d, G, m, first.maxSpirit) : null,
        });
        sim.clock += w.seconds; out.run += w.seconds; out.attacks += w.attacks.party; out.bites += w.bites; out.risen += w.risen;
        for (const b of w.blows) {
          total += b.damage;
          if (b.by !== 0 || !(b.damage > 0)) continue;
          out.damage += b.damage;
          out.xp += b.damage * rate * (1 + bonusOf('delve'));
          if (!dry) gainXp('delve', b.damage * rate * (1 + bonusOf('delve')), out.entries);
        }
        if (w.wiped) { out.wiped = true; if (chaos) out.fell = { wave: wave.wave, mobs: ids, seconds: out.run, kills, xp: out.xp, bites: out.bites, spent: { ...out.spent } }; break; }
        out.waves++;
        if (chaos) {
          // a wave reached earns its Tablet, and its Glyph when the run got there in time (read as the wave cleared)
          // (`short`: the HP the host stands below full with the wave cleared: what a run reset here ends short by; a host that is down comes back full)
          out.clears.push({ wave: wave.wave, mobs: ids, seconds: out.run, kills, xp: out.xp, bites: out.bites, short: party[0].dead ? 0 : Math.max(0, d.getEffectiveMaxHP() - party[0].hp), spent: { ...out.spent } });
          if (!dry) out.entries.push(...account.took(book.roll({ of: 'run', raid: raid.id }, { wave: out.waves, ms: out.run * 1000 })));
        }
      }
      out.seconds += out.run;
      out.share = total > 0 ? out.damage / total : 0;
      const host = party[0];
      Object.assign(sim.vitals, { hp: host.hp, spirit: host.spirit, biteReady: host.biteReady, vengeReady: host.vengeReady });
      if (!out.wiped || chaos) out.completed = true; // a wipe is how a Chaos Dungeon run ends: it counts as finished
      out.died = host.died || 0;
      // (`short`: the HP the host ends below full; a host down at the end comes back full)
      out.short = host.dead ? 0 : Math.max(0, d.getEffectiveMaxHP() - host.hp);
      // (`xp`: the Delve XP the run pays, before any rounding: the host's damage by the dungeon's rate, and the clear's)
      if (!chaos && !out.wiped && !host.dead) out.xp += G.RAID_DELVE_COMPLETION_XP[raid.id] || 0;
      if (dry) return out; // nothing of a dry run is paid, rolled or kept
      if (!chaos && !out.wiped) {
        if (!host.dead) gainXp('delve', G.RAID_DELVE_COMPLETION_XP[raid.id] || 0, out.entries);
        out.entries.push(...account.took(book.roll({ of: 'run', raid: raid.id }, { ms: out.run * 1000, share: out.share })));
        const commons = raid.dropTable && raid.dropTable.common || [];
        // a host who ran out of HP during the run gets none of the common (the plan's side of raid.commons)
        if (commons.length && !host.died) keep(commons[Math.min(commons.length - 1, Math.floor(uniform() * commons.length))].itemId, readings['raid.commons']);
      }
      // each time the host ran out of HP: a death's gold where raid.death is read so (it is not: raid.instance).
      // When the run ends by a wipe the host is at full HP, whatever it had before the run (raid.wipe, measured:
      // entered at 27 of 42, at 42 of 42 after the wipe). After a clear it is full too
      // (raid.instance, Steven's word; not read). A host down at the end is back with full spirit (death.hp).
      // The account stays where it was.
      for (let i = 0; i < (host.died || 0); i++) raidDeath(death.gold);
      if (host.dead) sim.vitals.spirit = d.getEffectiveMaxSpirit();
      sim.vitals.hp = d.getEffectiveMaxHP();
      questEvent({ type: 'raid', raidId: raid.id, completed: out.completed, waves: out.waves });
      return out;
    },
    /** The log entry that opens the Chaos Dungeon (rule chaos.unlock): the first dungeon's Tablet; undefined where the log has none. */
    chaosKey,
    /**
     * The HP of every mob of a tiered dungeon, each grown as its wave grows it: the damage a party deals in a clear
     * (a blow counts what it takes off, and the dungeon's mobs do not heal).
     */
    raidHp(raidId) {
      const raid = raidOf.get(raidId);
      if (!raid || raid.endless || !raid.bossWave) throw new Error('sim: no tiered dungeon ' + raidId);
      let hp = 0;
      for (const [kind, ids] of [...raid.waves.map(ids => ['plain', ids]), ['corrupted', raid.corruptedWave], ['boss', raid.bossWave]]) {
        const growth = slotGrowth(kind, ids.length, grown);
        ids.forEach((id, j) => { hp += slotSheet(id, growth[j], sim.loadout).mob.hp; });
      }
      return hp;
    },
    /** The Fortress roles open to the account as it is: { role: the tier it would be played at } (see fortress()). */
    fortressRoles() {
      const out = {}, level = skill => account.skills[skill].level;
      if (!mapped) return out;
      for (const [role, r] of Object.entries(G.GAUNTLET_ROLES || {})) {
        const spot = nodeOf.get(r.gatherNodeId), bench = nodeOf.get(r.processNodeId);
        if (!spot || !bench) continue;
        const open = (node, skill) => new Set(node.activities.filter(a => a.skill === skill && a.levelRequired <= level(skill)).map(a => a.tier));
        const gathers = open(spot, r.gatherSkill), makes = open(bench, r.processSkill), tier = Math.max(...[...gathers].filter(t => makes.has(t)));
        if (tier >= 0) out[role] = tier;
      }
      return out;
    },
    /**
     * One Fortress run: the host in role `you` (and from `swaps`: [{ at: seconds, to: role }] on in the roles
     * those name) and four clones in the roles `clones`, each on its bags (fortress.js
     * bagTrip, at the highest tier both skills of the role reach), the army's battle (fortressBattle) until it is
     * wiped or overrun, or until the party leaves at `until` seconds. The host's actions pay Fortify XP when a bag
     * is turned in and at the run's end, where the waves survived pay theirs; each cleared wave rolls the open
     * rare bands for a host with over their share of the deposits; the run's end checks the Banners and Ledgers.
     * No walk to the Fortress, and the account is where it was afterwards (raid.place).
     * dry: a dry run ({ uniform: the luck to play it on, member?: i => the luck of member i's actions, so that a
     * change to one member's rates leaves the luck of the others as it was }): what the run would be, with nothing paid, rolled or
     * kept, and the account, its clock, its potions and its own luck left as they were; its result names `xp` (the
     * Fortify XP the run would pay) and `clears`: [{ wave, share }], the waves cleared, each with the host's share
     * when it fell (what its rare rolls would be judged by).
     * Returns { seconds, waves, reason, deposits (the host's), share (of all deposits, less the clones' cut),
     * tiers: { role: tier }, commons (item ids), entries }.
     */
    fortress({ you, clones = [], swaps = [], until = Infinity, dry = null } = {}) {
      if (!mapped) throw new Error('sim: no map with the Fortress on it');
      if (dry && !dry.playing) {
        // a dry run: played on the caller's luck, and the clock, the potions and the account's own luck put back
        const was = { clock: sim.clock, potions: d.activePotions && structuredClone(d.activePotions), source };
        if (dry.uniform) source = dry.uniform;
        try { return sim.fortress({ you, clones, swaps, until, dry: { playing: true, member: dry.member } }); }
        finally { sim.clock = was.clock; if (was.potions) d.activePotions = was.potions; source = was.source; }
      }
      // (a dry run pays no XP: it adds up what would be paid; it rolls nothing: it lists the waves cleared)
      const pay = dry ? (skill, amount) => { out.xp += amount; } : (skill, amount) => gainXp(skill, amount, out.entries);
      // the host's role: `you`, and from each change of `swaps` on the role it names. The host can change its role
      // during a run, the clones cannot. A change takes hold with the first bag the host sets out on once it is
      // due, which costs nothing: the bag is in, and the host walks from the centre to the new role's spot as it
      // would have to the old one's (rule fortress.swap, measured; a change with things in the bag, which are
      // turned in on the way, is not played here).
      const roles = [you, ...clones];
      for (const role of [...roles, ...swaps.map(x => x.to)]) if (!G.GAUNTLET_ROLES[role]) throw new Error('sim: no Fortress role ' + role);
      const hostRole = at => { let role = you; for (const x of swaps) if (x.at <= at) role = x.to; return role; };
      if (clones.length !== partySize - 1) throw new Error('sim: a Fortress party is the host and four clones');
      const out = { seconds: 0, waves: 0, reason: 'time', deposits: 0, share: 0, tiers: {}, commons: [], entries: [], ...(dry ? { xp: 0, clears: [] } : {}) };
      const centre = nodeOf.get(G.GAUNTLET_CENTER_NODE_ID), stretch = readings['fortress.walk'].stretch;
      const far = (a, b) => Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) * stretch;
      const level = skill => account.skills[skill].level;
      // a role as the account plays it now: its spots, its tier, its action times and chances (read again only
      // when the account has changed within the run: a level gained)
      const roleNow = role => {
        const r0 = G.GAUNTLET_ROLES[role], levels = level(r0.gatherSkill) + '|' + level(r0.processSkill), kept0 = rolesKept.get(role), kept = kept0 && kept0.levels === levels ? kept0 : null;
        if (kept && kept.version === version) return kept.now;
        const now = roleRead(role);
        rolesKept.set(role, { version, levels, now });
        return now;
      };
      const roleRead = role => {
        const r = G.GAUNTLET_ROLES[role], spot = nodeOf.get(r.gatherNodeId), bench = nodeOf.get(r.processNodeId);
        const open = (node, skill) => new Map(node.activities.filter(a => a.skill === skill && a.levelRequired <= level(skill)).map(a => [a.tier, a.levelRequired]));
        const gathers = open(spot, r.gatherSkill), makes = open(bench, r.processSkill);
        const tier = Math.max(...[...gathers.keys()].filter(t => makes.has(t)));
        if (!(tier >= 0)) throw new Error('sim: the ' + role + ' role is not open to this account');
        const rate = (skill, need) => ({ seconds: d.actionDurationFor(skill, need) / G.GAUNTLET_HASTE, success: d.successChanceFor(skill, need) });
        return { tier, stat: r.stat, legs: { out: far(centre, spot), between: far(spot, bench), back: far(bench, centre) },
          gather: { ...rate(r.gatherSkill, gathers.get(tier)), double: d.doubleGatherOrSaveFor(r.gatherSkill, gathers.get(tier)) },
          process: rate(r.processSkill, makes.get(tier)) };
      };
      for (const role of roles) out.tiers[role] = roleNow(role).tier;
      const start = sim.clock, seed = Math.floor(uniform() * 4294967296), bonus = () => bonusOf('fortify'), bags = [];
      const lucks = dry && dry.member ? roles.map((_, i) => dry.member(i)) : null; // a dry run can give each member a luck of its own
      // the host's movement potion: in effect on every walk, losing a charge per px only once the wave it drains
      // from has landed (rule fortress.potion). A leg walked up to `end` on the run's clock: its seconds.
      const drainsAt = G.GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE >= 1 ? G.GAUNTLET_FIRST_WAVE_DELAY_SEC + (G.GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE - 1) * G.GAUNTLET_WAVE_INTERVAL_SEC : 0;
      const potionsNow = () => (d.activePotions && d.activePotions.movement || []).map(p => ({ ...p }));
      const hostLeg = (leg, end) => {
        if (!(leg.at < end)) return 0;
        const free = walkSeconds(d, G, leg.px, leg.speed, { drain: false }), freeFor = Math.min(free, Math.max(0, drainsAt - leg.at));
        const freePx = free > 0 ? leg.px * freeFor / free : 0, time = end - leg.at;
        if (time <= freeFor) return time;
        if (time >= (leg.seconds !== undefined ? leg.seconds : Infinity) || end === Infinity) return freeFor + walkSeconds(d, G, leg.px - freePx, leg.speed);
        walkPixels(d, G, time - freeFor, leg.speed); // stopped on the way: only the px walked by then are drained
        return time;
      };
      let carried = null, total = 0; // the host's bag under way: { startAt, actions }
      const trips = roles.map((fixed, i) => (who, startAt) => {
        const role = i === 0 ? hostRole(startAt) : fixed, now = roleNow(role), speed = speedNow();
        if (!(role in out.tiers)) out.tiers[role] = now.tier;
        if (i === 0 && carried) pay('fortify', fortifyXp(G, carried.actions, carried.startAt, Infinity) * (1 + bonus())); // the bag turned in
        const legs = [], before = i === 0 ? potionsNow() : null;
        const walk = i === 0 ? (px, at) => { const leg = { at: startAt + at, px, speed }; legs.push(leg); return (leg.seconds = hostLeg(leg, Infinity)); }
          : px => px / (speed.base * (1 + speed.bonus) * G.GAUNTLET_CLONE_MOVE_MULT);
        const trip = bagTrip({ G, tier: now.tier, stat: now.stat, bag: bagSlots(d, G), walk, legs: now.legs, gather: now.gather, process: now.process, uniform: lucks ? lucks[i] : uniform });
        if (i === 0) carried = { startAt, actions: trip.actions, legs, before };
        return trip;
      });
      // the host's share of the deposits, less what the clones cost it (rule fortress.rewards)
      const rewards = readings['fortress.rewards'], kept = rewards.clones === 'scaled' ? 1 - G.GAUNTLET_CLONE_CONTRIB_PENALTY * clones.length : 1;
      const mine = () => (total > 0 ? out.deposits / total * kept : 0);
      const b = fortressBattle({
        G, trips: trips.map((trip, i) => (who, startAt) => {
          // the bag that was just turned in counts before the next one is set out on
          if (startAt > 0) { const bag = bags[i]; total += bag.points; if (i === 0) out.deposits += bag.points; }
          return (bags[i] = trip(who, startAt));
        }),
        lanes: wave => G.gauntletWaveLanes(seed, wave), until,
        onClear(wave) {
          if (dry) { out.clears.push({ wave, share: mine() }); return; }
          for (const band of G.GAUNTLET_RARE_TIER_KEYS) out.entries.push(...account.took(book.roll({ of: 'wave', raid: 'gauntlet', band }, { wave, share: mine() })));
        },
      });
      out.seconds = b.seconds; out.waves = b.waves; out.reason = b.reason; out.share = mine();
      sim.clock = start + b.seconds;
      // the bag under way when the run ended: the potion is as it was when the host set out, less the px walked
      if (carried && d.activePotions && d.activePotions.movement) {
        d.activePotions.movement.splice(0, Infinity, ...carried.before);
        for (const leg of carried.legs) hostLeg(leg, b.seconds);
      }
      // the run's end: the actions of the bag under way are paid, and the waves survived
      if (carried) pay('fortify', fortifyXp(G, carried.actions, carried.startAt, b.seconds) * (1 + bonus()));
      pay('fortify', G.fortifyCompletionXP(b.waves));
      if (dry) return out; // nothing of a dry run is rolled or kept
      out.entries.push(...account.took(book.roll({ of: 'run', raid: 'gauntlet' }, { wave: b.waves, deposits: out.deposits })));
      // every full section of waves survived: one common of the next dungeon's table, kept however the run ended
      for (let k = 1; k <= Math.floor(b.waves / G.GAUNTLET_LOOT_SECTION_WAVES); k++) {
        const of = raidOf.get(G.GAUNTLET_LOOT_TIER_ORDER[Math.min(k, G.GAUNTLET_LOOT_TIER_ORDER.length) - 1]), table = of && of.dropTable && of.dropTable.common || [];
        if (!table.length) continue;
        const id = table[Math.min(table.length - 1, Math.floor(uniform() * table.length))].itemId;
        keep(id, rewards.commons);
        out.commons.push(id);
      }
      questEvent({ type: 'raid', raidId: 'gauntlet', completed: false, waves: b.waves });
      return out;
    },
    /**
     * Run a slay task to its end or to the account's death: { kind: 'slay', taskId, quantity, lucky, chaosTask }.
     * Returns { seconds, kills, progress, died, entries }. A finished slay task pays no reroll credit and rolls
     * what a finished task rolls.
     */
    slayTask(task) {
      const out = { seconds: 0, kills: 0, progress: 0, trips: 0, died: false, entries: [] };
      const at = mapped && encounterOf.get(task.taskId) && encounterOf.get(task.taskId).nodeId;
      if (at) { const w = sim.walk(at, { task: true }); out.seconds += w.seconds; out.entries.push(...w.entries); }
      let wait = false, corrupted = false;
      while (out.progress < task.quantity) {
        const k = sim.kill(task.taskId, { wait, onTask: true, lucky: !!task.lucky, chaosTask: !!task.chaosTask, corrupted });
        out.seconds += k.seconds; out.entries.push(...k.entries);
        if (k.died) { out.died = true; sim.die('slay'); return out; }
        out.kills++; out.progress += k.counts;
        wait = true; corrupted = k.corrupts;
        if (at && out.progress < task.quantity) bankTrips(at, out); // loot fills the bag too (rule bank.trips)
      }
      sim.tasksDone.slay++;
      sim.skillCredits.own.slay += G.INDIVIDUAL_CREDIT_PER_TASK_COMPLETE || 0;
      // the Barter's Penny: a Barter credit for a finished slay task (the client's tooltip of the charm)
      if (d.unlocks && d.unlocks.barterCharms && d.unlocks.barterCharms.barters_penny) sim.barterCredits += G.BARTER_PENNY_SLAY_CREDIT || 0;
      out.entries.push(...account.took(book.roll({ of: 'task', kind: 'slay' })));
      discovered('slay', { of: 'task', kind: 'slay' }, out);
      diaryDone('combat:' + task.taskId, encounterOf.get(task.taskId) && encounterOf.get(task.taskId).nodeId, 'task');
      questEvent({ type: 'task', nodeId: encounterOf.get(task.taskId) && encounterOf.get(task.taskId).nodeId });
      return out;
    },
  };
  if (held) {
    for (const [id, n] of Object.entries(held.items || {})) if (n > 0) sim.items.set(id, n);
    if (held.credits !== undefined) sim.credits = held.credits;
    if (held.barterCredits !== undefined) sim.barterCredits = held.barterCredits;
    // the skill credits and finished tasks the account has; what it does not name stays as a new account's
    const pools = held.skillCredits || {};
    if (pools.shared !== undefined) sim.skillCredits.shared = pools.shared;
    for (const [skill, n] of Object.entries(pools.own || {})) {
      if (!(skill in sim.skillCredits.own)) throw new Error('sim: the account holds credits of ' + skill + ', which is no skill');
      sim.skillCredits.own[skill] = n;
    }
    for (const [skill, n] of Object.entries(held.tasksDone || {})) {
      if (!(skill in sim.tasksDone)) throw new Error('sim: the account finished tasks of ' + skill + ', which is no skill');
      sim.tasksDone[skill] = n;
    }
  }
  return sim;
}
