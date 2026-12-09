// The best the game can ever be: the rates of an account that owns everything, at top levels, with the whole log.
//
// The lower bound charges every action at these rates from the first hour. That is what makes it a bound: no account
// on the way there is faster. The figures are not typed in. They come from running the game's own client code
// (rules/gameRules.js) on an account that owns every item the code counts, plus what the game's constants say the
// server adds that the client's own sum leaves out (see xpBonus). Where the game has a hard limit (the action time
// floor, the double gather cap) the best-ever account sits exactly on it, and the tests check that it does, so the
// figures do not rest on "owning more is never slower".

import { registered } from '../rules/register.js';

/** Which bucket of the client's `unlocks` an item of each unlockType is kept in (the ones its rate code reads). */
const BUCKET = { tool: 'tools', medallion: 'medallions', compass: 'compasses', relic: 'relics', banner: 'banners',
  ledger: 'ledgers', beacon: 'beacons', glyph: 'glyphs', tablet: 'tablets', globe: 'globes' };

const GATHER = ['fish', 'mine', 'forage', 'invoke', 'farm', 'plunder', 'bard', 'vigor'];
const COMBAT = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];

/** A client state copy that owns everything: top level in every skill, every pet, cape, unlock and talent, a full log. */
export function maxedAccount(game, data) {
  const { G, modules } = game;
  const d = game.newClient();
  d.itemsData = data.items;
  d.skills = {}; d.pets = { allSkills: { normal: 1, shiny: 1 } }; d.capes = { maxCape: true, trimmedMaxCape: true };
  for (const s of data.skills) {
    d.skills[s.id] = { level: G.maxLevelFor(s.id), xp: G.xpAtMaxLevelFor(s.id) };
    d.pets[s.id] = { normal: 1, shiny: 1 };
    d.capes[s.id] = { skillCape: true, trimmedCape: true };
  }
  d.unlocks = {};
  for (const b of Object.values(BUCKET)) d.unlocks[b] = {};
  for (const [id, it] of Object.entries(data.items)) if (BUCKET[it.unlockType]) d.unlocks[BUCKET[it.unlockType]][id] = true;
  // the shard sets with their slates, and every gear special (the Specials Armory counts the ones ever owned)
  for (const set of G.SHARD_SETS) d.unlocks[set.bucket] = Object.fromEntries([...set.shardIds, set.slateId].map(id => [id, true]));
  d.unlocks.specials = Object.fromEntries(Object.entries(data.items).filter(([, it]) => it.slot === 'special').map(([id]) => [id, true]));
  d.collectionsCount = d.collectionsTotal = 1; // the Collector bonus runs on the share of the log owned
  d.raidTrees = {};
  for (const tree of ['delve', 'fortify']) d.raidTrees[tree] = { allocated: modules.RAID_TREES_DATA[tree].nodes.map(n => n.id) };
  return d;
}

/**
 * One gear special at the reading of its published text (items.json `desc`) that deals the most damage to a single
 * mob. What a special really does is decided on the server (rule combat.specials), so each is taken as if its
 * condition always held: full stacks, a mob always at full health for the one and at no health for the other.
 * base: { blow, maxHit, interval, mobHp, mobSpirit, mobBlow, withCrit(chance, damage) → blow with that much more
 * crit chance and crit damage }. Returns { blow, interval, perSecond? }: the expected damage of one attack, the time
 * between attacks, and damage that comes with time alone.
 */
/** The most separate strikes one attack with this special can be: the attack, and each extra strike or added hit. */
export function strikesOf(special) {
  const p = special.params || {};
  switch (special.effect) {
    case 'extra_strike': case 'double_shot': case 'arc': return 2 + (p.chain || 0);
    case 'cleave': case 'pct_hp_damage': case 'full_hp_strike': case 'soul_siphon': return 2;
    default: return 1;
  }
}

export function specialAtBest(special, base) {
  const p = special.params || {}, out = { blow: base.blow, interval: base.interval };
  switch (special.effect) {
    case 'extra_strike': case 'double_shot': case 'arc': { // a chance of one more strike, which may chain on
      let link = 1;
      for (let k = 0; k <= (p.chain || 0); k++) { link *= p.chance * p.dmgMult; out.blow += base.blow * link; }
      return out;
    }
    case 'cleave': if (p.primaryToo) out.blow *= 1 + p.chance * p.splash; return out;
    case 'steady_aim': out.blow *= 1 + p.dmgPerStack * p.maxStacks; return out;
    case 'pct_hp_damage': out.blow += Math.min(p.dmgPct * base.mobHp, p.capMaxHit * base.maxHit); return out;
    case 'full_hp_strike': out.blow += p.dmgPct * base.mobHp; return out;
    case 'execute': out.blow /= 1 - p.hpThreshold; return out;
    case 'missing_hp_crit': out.blow = base.withCrit(p.critChancePerMissing, p.critDmgPerMissing); return out;
    case 'soul_siphon': out.blow += p.dmgMult * p.spiritPct * base.mobSpirit; return out;
    case 'momentum': out.interval *= 1 - Math.max(p.hitReduction || 0, p.missReduction || 0); return out;
    case 'vengeance': out.perSecond = base.mobBlow / (p.cooldownMs / 1000); return out;
    // nothing for the damage dealt to one mob: strikes at other enemies, sure hits (every blow already hits),
    // defence, and the slay-task specials
    case 'pin': case 'taunt': case 'sunder': case 'force_hit': case 'damage_reduction': case 'slay_skip': case 'slay_double': return out;
    default: throw new Error('best: no reading for the gear special ' + special.effect);
  }
}

/**
 * The best-ever figures:
 *   skilling[skill]  { seconds, success, double, xpBonus, lucky } for each skill that has activities
 *   slay             { lucky, luckyTools, xpBonus, respawnSeconds, corruption }
 *   taskSize[kind]   { min, max } actions or kills of one task, kind: gathering | processing | slay
 *   xpBonus(skill)   the XP bonus fraction of any skill
 *   raidWaveSeconds  the shortest wait before a raid's next wave
 *   walk             { vigorLevel, bonus, pixelsPerSecond } the top walking speed
 *   walkXpPerHour    the Vigor XP an hour of walking at that speed pays
 *   panel            { skill, steps, xp, cost, creditsPerTask, creditsPerSlayTask } one Barter panel at its best
 *   combat           { styles: { style: { maxHit, critMaxHit, critChance, interval, blow, special, perSecond } },
 *                      damagePerSecond, mobHp, mobSpirit } the most damage a second against one slay mob
 */
export function bestEver(game, data) {
  const { G, modules } = game;
  const d = maxedAccount(game, data);
  const slates = G.SHARD_SETS.map(s => s.slate);
  const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);
  // the server rounds no XP amount: it carries the fraction (rule xp.rounding, measured), so amounts stay as they are
  const whole = x => x;

  // The client's sum is its tooltip's: tools, pets, capes, perks, medallions, compasses, telescopes, Fortress
  // milestones, beacons, Collector, talents. The slates' XP lines are constants of the game (SHARD_SETS) that the
  // tooltip code does not add, so they are added here. Adding is right for a bound either way: if the server does
  // not apply them, the bound is only a little lower than it could be.
  const xpBonus = skill => d.getSkillXpBonus(skill) + sum(slates, s => s.allXP)
    + (skill === 'slay' ? sum(slates, s => s.slayXP) : 0)
    + (COMBAT.includes(skill) ? sum(slates, s => s.combatXP) + sum(G.SHARD_SETS, s => s.shardIds.length * s.perShardCombatXP) : 0);

  // Lucky chance of one offered task: the game's formula at its cap, plus the parts it adds on top of the cap.
  // The client counts two protractor variants; the item data has three, and the bound takes all three.
  const protractor = G.RELIC_KINDS.lucky_protractor;
  const telescopes = Object.keys(d.unlocks.relics).filter(id => /^(shiny_)?telescope_t\d+$/.test(id)).length;
  const onTop = Object.keys(protractor.variants).length * protractor.bonusPerVariant + telescopes * G.TELESCOPE_LUCK_BONUS_PER;
  const lucky = (skill, cap) => G.luckChance(cap === undefined ? G.LEVER_MAX : 0, 1e9, G.EXTENDED_MAX_LEVEL, cap, onTop + d.getPerSkillLuckyToolBonus(skill));

  const reqs = new Map(); // skill → the level requirements of its activities
  for (const n of data.nodes) for (const a of n.activities || []) (reqs.get(a.skill) || reqs.set(a.skill, new Set()).get(a.skill)).add(a.levelRequired);
  const skilling = {};
  for (const [skill, levels] of reqs) {
    const over = [...levels];
    skilling[skill] = {
      seconds: Math.min(...over.map(l => d.actionDurationFor(skill, l))),
      success: Math.max(...over.map(l => d.successChanceFor(skill, l))),
      double: GATHER.includes(skill) ? Math.max(...over.map(l => d.doubleGatherOrSaveFor(skill, l))) : 0,
      xpBonus: xpBonus(skill),
      lucky: lucky(skill),
    };
  }

  const hundreds = Math.floor(G.MAX_TOTAL_LEVEL / G.QUANTITY_MILESTONE_INTERVAL);
  const size = (base, perHundred, leverMin) => ({
    min: G.quantityRange(G.adjustedBaseQuantity(base, leverMin)).min,
    max: G.quantityRange(G.adjustedBaseQuantity(base + hundreds * perHundred, G.LEVER_MAX)).max,
  });
  const taskSize = {
    gathering: size(G.DEFAULT_GATHER_QUANTITY, G.QUANTITY_BONUS_GATHER, G.LEVER_MIN),
    processing: size(G.DEFAULT_PROCESS_QUANTITY, G.QUANTITY_BONUS_PROCESS, G.PROCESSING_LEVER_MIN),
    slay: size(G.DEFAULT_SLAY_QUANTITY, G.QUANTITY_BONUS_SLAY, G.LEVER_MIN),
  };

  const talents = d._getTalentEffects();
  const idols = Object.values(data.items).filter(it => it.unlockType === 'corruption').length;
  const slay = {
    lucky: lucky('slay', G.LUCK_MAX_CHANCE_SLAY),
    luckyTools: d.getPerSkillLuckyToolBonus('slay'),
    xpBonus: xpBonus('slay'),
    spiritXpBonus: xpBonus('spirit'),
    // a mob is back this long after it dies on its slay task: the base, less every Alms tier and slate
    respawnSeconds: G.COMBAT_BASE_RESPAWN_TIME - sum(G.RESPAWN_REDUCTION_TIERS, t => t.reduction) - sum(slates, s => s.respawnReduction),
    // chance a task kill corrupts the mob, on a Chaos master's task where it is doubled; whether the slates' part
    // is inside the doubling is not published, so the bound doubles it too
    corruption: G.CHAOS_CORRUPTION_MULT * (G.SLAY_CORRUPTION_CHANCE + idols * G.CORRUPTORS_IDOL_CHANCE_PER
      + (talents.corruptChancePct || 0) / 100 + sum(slates, s => s.corruptionChance)),
  };

  // Walking: the client's own speed sum (its Movement Speed panel) with every source owned and the best movement
  // potion always running. Walking pays 1 Vigor XP per VIGOR_XP_PER_PIXELS px, taken with the best Vigor XP bonus
  // in case bonuses apply to it (rule xp.bonusScope).
  const bands = G.GAUNTLET_RARE_TIER_KEYS, tiers = Array.from({ length: G.SKILLING_MAX_TIER + 1 }, (_, t) => t);
  const owned = (bucket, ids) => ids.filter(id => d.unlocks[bucket][id]).length === ids.length ? ids : missing(ids.find(id => !d.unlocks[bucket][id]));
  const missing = id => { throw new Error('best: the maxed account does not own ' + id); };
  const speed = {
    vigorLevel: modules.EffectiveLevel.compute({ level: d.skills.vigor.level, pets: d.pets, capes: d.capes, tools: d.unlocks.tools, itemsData: d.itemsData }, 'vigor').effective,
    telescope: owned('relics', tiers.map(t => 'telescope_t' + t)).length * G.TELESCOPE_MOVE_SPEED_BONUS_PER
      + owned('relics', tiers.map(t => 'shiny_telescope_t' + t)).length * G.TELESCOPE_SHINY_MOVE_SPEED_BONUS_PER,
    compass: owned('compasses', tiers.map(t => 'enchanted_compass_t' + t)).length * G.COMPASS_MOVE_SPEED_BONUS_PER,
    gauntlet: sum(owned('banners', bands.map(b => 'gauntlet_banner_' + b)), (_, i) => G.gauntletMilestoneMoveBonus(i))
      + sum(owned('ledgers', bands.map(b => 'gauntlet_ledger_' + b)), (_, i) => G.gauntletMilestoneMoveBonus(i)),
    beacon: sum(owned('beacons', bands.map(b => 'beacon_swift_' + b)), (_, i) => G.swiftBeaconMoveBonus(i)),
    collector: G.COLLECTOR_MAX_MOVE_SPEED,
    ancient: sum(G.SHARD_SETS, set => set.shardIds.length * set.perShardMoveSpeed + set.slate.moveSpeed),
    talent: (talents.moveSpeedPct || 0) / 100,
    globe: d.getGlobeBonuses().moveSpeedPct / 100,
    questCape: G.QUEST_CAPE_MOVE_SPEED_PCT / 100,
    potionMult: Math.max(...Object.values(G.MOVEMENT_POTION_LOOKUP).map(p => p.speedMultiplier)),
  };
  const pixelsPerSecond = G.totalMovementSpeed(speed);
  const walk = { vigorLevel: speed.vigorLevel, bonus: pixelsPerSecond / G.movementSpeed(speed.vigorLevel) - 1, pixelsPerSecond };
  const walkXpPerHour = pixelsPerSecond * 3600 / G.VIGOR_XP_PER_PIXELS * whole(1 + xpBonus('vigor'));

  // The Barter panel: a roll costs credits and, once its charges are used up, pays XP for the Barter level and one
  // step for each Trader's Notes tier and for the Broker's Favor talent (the client's _panelXpPayout). Taken with
  // the best Barter XP bonus in case bonuses apply to it. Credits: a Barter task's, one more while a Potion of
  // Discovery has charges (its tooltip: "+1 barter reroll credit on Barter tasks"), and a slay task's with the Penny.
  const steps = Object.values(data.items).filter(it => it.unlockType === 'notes').length + (talents.barterPanelXp || 0);
  const panel = { skill: 'barter', steps, xp: whole(G.barterPanelXp(G.maxLevelFor('barter'), steps) * (1 + xpBonus('barter'))), cost: G.BARTER_REROLL_COST,
    creditsPerTask: G.BARTER_REROLL_CREDIT_PER_BARTER_TASK + G.BARTER_REROLL_CREDIT_PER_TASK + G.DISCOVERY_TASK_BONUS, creditsPerSlayTask: G.BARTER_PENNY_SLAY_CREDIT };

  // Combat: the most damage a second against one mob, from the game's own attack code (CombatMath.computeAttack).
  // Per weapon style: its fastest weapon at the Vigor cap with the attack speed talents; the strength skill at its
  // top level with the best potion, every cape, pet, tool and talent, the Slay bonus in full and the top spirit
  // modifier (both added by the server alone: rule combat.serverBonuses); the best
  // strength gear of every slot (as if one set held them all); every crit source. A blow always hits and rolls its
  // max hit, crits at the crit chance, and meets no defence. Then the style's best gear special (specialAtBest).
  const equipment = Object.values(data.items).filter(it => it.type === 'equipment');
  const slayMobs = data.encounters.map(e => data.mobTypes[e.mobs[0].mobType]);
  // the mob at its most: the corrupted one, with its stats raised (rule slay.corruptedStats)
  const grown = registered('slay.corruptedStats').value.mult;
  const combat = { styles: {}, mobHp: grown * Math.max(...slayMobs.map(m => m.life)) * G.LIFE_HP_MULT, mobSpirit: grown * Math.max(...slayMobs.map(m => m.spirit || 0)) };
  // the hardest blow a slay mob can land: its best strength at the top spirit modifier, as a crit
  const mobBlow = Math.max(...slayMobs.map(m => G.critDamage(G.maxHit(G.buildScore(Math.ceil(grown * Math.max(m.heft, m.draw, m.surge)), Math.ceil(grown * Math.max(m.meleeStrength || 0, m.rangeStrength || 0, m.magicStrength || 0)), 0, true, G.SPIRIT_FACTOR_CAP)), G.mobCritDamageMult(m.slayLevel))));
  const fighting = d.getTalentCombat(), critSources = d.getCritSources();
  const critShare = Math.max(0, ...Object.values(data.items).flatMap(it => (it.passives || []).filter(x => x.effect === 'crit_chance_damage').map(x => x.params.pct)));
  const gearSpecials = Object.entries(data.items).filter(([, it]) => it.slot === 'special' && it.special).map(([id, it]) => ({ id, ...it.special }));
  let fewest = Infinity, most = 1, timed = 0;
  for (const [style, map] of Object.entries(G.COMBAT_STYLE_MAP)) {
    const weapons = equipment.filter(it => it.slot === 'mainhand' && it.attackStyle === style);
    if (!weapons.length) throw new Error('best: no weapon of style ' + style);
    const equipBonus = sum(G.EQUIPMENT_SLOTS, slot => Math.max(0, ...(slot === 'mainhand' ? weapons : equipment.filter(it => it.slot === slot)).map(it => it[map.strBonus] || 0)));
    const potion = Math.max(0, ...Object.values(G.COMBAT_POTION_BOOSTS).filter(x => x.style === map.potionStyle).map(x => x.str || 0));
    const attack = (chance, damage) => modules.CombatMath.computeAttack({
      spirit: true, spiritCapePetBonus: G.SPIRIT_FACTOR_CAP, usesAmmo: false, maxHitBonus: fighting.maxHitBonus, minHitBonus: fighting.minHitBonus,
      acc: { level: 1 }, str: { level: d.skills[map.strSkill].level, equipBonus, potion, cape: d.getCombatBonus(map.strSkill), slay: G.SLAY_BONUS_MAX },
      crit: { sources: critSources, chanceBonus: fighting.critChanceBonus + chance, damageMultBonus: fighting.critDamageMultBonus + damage },
      critChanceDamagePct: critShare });
    const blowOf = a => (a.maxHit + a.critChance * (a.critMaxHit - a.maxHit)) * (1 + a.damageBonus);
    const a = attack(0, 0);
    const interval = Math.min(...weapons.map(it => it.attackSpeed)) * (1 - G.VIGOR_REDUCTION_CAP) * (1 - (fighting.attackSpeedPct || 0) / 100);
    const base = { blow: blowOf(a), maxHit: a.maxHit, interval, mobHp: combat.mobHp, mobSpirit: combat.mobSpirit, mobBlow, withCrit: (chance, damage) => blowOf(attack(chance, damage)) };
    const top = { special: null, perSecond: base.blow / interval };
    combat.strikesPerSecond = Math.max(combat.strikesPerSecond || 0, 1 / interval);
    for (const sp of gearSpecials) {
      if (sp.requiresStyle && sp.requiresStyle.length && !sp.requiresStyle.includes(style)) continue;
      const r = specialAtBest(sp, base), perSecond = r.blow / r.interval + (r.perSecond || 0);
      fewest = Math.min(fewest, r.interval); most = Math.max(most, strikesOf(sp)); timed += r.perSecond ? 1 / (sp.params.cooldownMs / 1000) : 0;
      if (perSecond > top.perSecond) top.special = sp.id, top.perSecond = perSecond;
    }
    combat.styles[style] = { maxHit: a.maxHit, critMaxHit: a.critMaxHit, critChance: a.critChance, interval, blow: base.blow, ...top };
  }
  combat.damagePerSecond = Math.max(...Object.values(combat.styles).map(x => x.perSecond));
  // The most separate strikes a second, each of which may round its XP shares up: the shortest time between attacks
  // any special leaves, the most strikes any special makes of one attack, and the strikes that come with time alone.
  combat.strikesPerSecond = Math.max(combat.strikesPerSecond, most / fewest) + timed;

  // the wait before a raid's next wave: the game's floor, which a full party with every perk reaches
  return { skilling, slay, taskSize, xpBonus, raidWaveSeconds: G.RAID_WAVE_RESPAWN_MIN, walk, walkXpPerHour, panel, combat };
}

/**
 * What the game hands out once, at no cost in time that the bound counts: the most XP each skill can get from
 * quests (at the full Alms bonus, and with the skill's XP bonus `xpBonus(skill)` on top, since nothing published
 * says whether bonuses apply to quest XP: rule xp.bonusScope; each quest's XP rounded up) and from lamps, and the
 * reroll credits. Lamps come from quests and the Alms path
 * and nowhere else in the game's files; each skill is credited with ALL of them, spent at its top level, which
 * over-counts (a lamp is spent once) and so keeps the bound valid.
 * held: an account under way instead of a new one: { xp: { skill: XP }, credits, questsDone: [quest ids],
 * items: { id: count }, scrolls: [{ tier }] }. What it has is at hand; the quests it has done give nothing more.
 * future: false leaves out all that is still to come (quests, the Alms path): no floor then, a plan's cautious side.
 */
export function gifts(game, data, { xpBonus = () => 0, held = null, future = true } = {}) {
  const { G } = game;
  const lamps = new Map(); // item id → how many the game ever gives
  const chests = {}; // chest tier → how many the game ever gives
  const give = (itemId, n) => {
    const it = data.items[itemId];
    if (it && /lamp$/.test(it.consumableType || '')) lamps.set(itemId, (lamps.get(itemId) || 0) + n);
    if (G.isChestItem(itemId)) chests[G.getChestTier(itemId)] = (chests[G.getChestTier(itemId)] || 0) + n;
  };
  const xp = Object.fromEntries(data.skills.map(s => [s.id, 0]));
  const done = new Set(held && held.questsDone || []), quests = future ? data.quests.filter(q => !done.has(q.id)) : [];
  for (const q of quests) {
    for (const [skill, v] of Object.entries(q.rewards.xp || {})) xp[skill] += v * (1 + G.QUEST_XP_BONUS_MAX) * (1 + xpBonus(skill));
    for (const r of q.rewards.items || []) give(r.itemId, r.quantity);
  }
  // the whole Alms path, also for an account part of the way along it: what it was handed is in its bank or
  // spent, and nothing here proves which, so the rest is counted again (too much is on the bound's side)
  if (future) for (const r of G.ALMS_PATH_REWARDS) give(r.itemId, r.qty);
  if (held) {
    for (const [itemId, n] of Object.entries(held.items || {})) give(itemId, n); // the lamps and chests it holds
    for (const s of held.scrolls || []) chests[s.tier] = (chests[s.tier] || 0) + 1; // a scroll held is a chest (rule scroll.chest, as the bound reads a rolled one)
    for (const [skill, v] of Object.entries(held.xp || {})) xp[skill] = (xp[skill] || 0) + v;
  }
  const combatLampSkills = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge']; // the lamp's own tooltip
  for (const [itemId, n] of lamps) {
    const it = data.items[itemId];
    if (it.consumableType === 'lamp') for (const s of data.skills) xp[s.id] += n * Math.max(it.xpMultiplier, it.allSkillBonus || 0) * G.maxLevelFor(s.id);
    else if (it.consumableType === 'combat_lamp') for (const s of combatLampSkills) xp[s] += n * it.xpFlat;
    else throw new Error('gifts: unknown lamp kind ' + it.consumableType);
  }
  // heldXp: the part of `xp` the account has gained already (it counts toward levels, and rolls nothing any more)
  return { xp, heldXp: { ...((held && held.xp) || {}) }, lamps, chests, rerollCredits: (held ? held.credits || 0 : G.STARTING_REROLL_CREDITS) + quests.reduce((t, q) => t + (q.rewards.rerollCredits || 0), 0) };
}
