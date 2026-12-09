// The best the game can ever be: the rates of an account that owns everything, at top levels, with the whole log.
//
// The lower bound charges every action at these rates from the first hour. That is what makes it a bound: no account
// on the way there is faster. The figures are not typed in. They come from running the game's own client code
// (rules/gameRules.js) on an account that owns every item the code counts, plus what the game's constants say the
// server adds that the client's own sum leaves out (see xpBonus). Where the game has a hard limit (the action time
// floor, the double gather cap) the best-ever account sits exactly on it, and the tests check that it does, so the
// figures do not rest on "owning more is never slower".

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
  d.collectionsCount = d.collectionsTotal = 1; // the Collector bonus runs on the share of the log owned
  d.raidTrees = {};
  for (const tree of ['delve', 'fortify']) d.raidTrees[tree] = { allocated: modules.RAID_TREES_DATA[tree].nodes.map(n => n.id) };
  return d;
}

/**
 * The best-ever figures:
 *   skilling[skill]  { seconds, success, double, xpBonus, lucky } for each skill that has activities
 *   slay             { lucky, luckyTools, xpBonus, respawnSeconds, corruption }
 *   taskSize[kind]   { min, max } actions or kills of one task, kind: gathering | processing | slay
 *   xpBonus(skill)   the XP bonus fraction of any skill
 *   raidWaveSeconds  the shortest wait before a raid's next wave
 */
export function bestEver(game, data) {
  const { G } = game;
  const d = maxedAccount(game, data);
  const slates = G.SHARD_SETS.map(s => s.slate);
  const sum = (list, f) => list.reduce((t, x) => t + f(x), 0);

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
  // the wait before a raid's next wave: the game's floor, which a full party with every perk reaches
  return { skilling, slay, taskSize, xpBonus, raidWaveSeconds: G.RAID_WAVE_RESPAWN_MIN };
}

/**
 * What the game hands out once, at no cost in time that the bound counts: the most XP each skill can get from
 * quests (at the full Alms bonus) and from lamps, and the reroll credits. Lamps come from quests and the Alms path
 * and nowhere else in the game's files; each skill is credited with ALL of them, spent at its top level, which
 * over-counts (a lamp is spent once) and so keeps the bound valid.
 */
export function gifts(game, data) {
  const { G } = game;
  const lamps = new Map(); // item id → how many the game ever gives
  const chests = {}; // chest tier → how many the game ever gives
  const give = (itemId, n) => {
    const it = data.items[itemId];
    if (it && /lamp$/.test(it.consumableType || '')) lamps.set(itemId, (lamps.get(itemId) || 0) + n);
    if (G.isChestItem(itemId)) chests[G.getChestTier(itemId)] = (chests[G.getChestTier(itemId)] || 0) + n;
  };
  const xp = Object.fromEntries(data.skills.map(s => [s.id, 0]));
  for (const q of data.quests) {
    for (const [skill, v] of Object.entries(q.rewards.xp || {})) xp[skill] += v * (1 + G.QUEST_XP_BONUS_MAX);
    for (const r of q.rewards.items || []) give(r.itemId, r.quantity);
  }
  for (const r of G.ALMS_PATH_REWARDS) give(r.itemId, r.qty);
  const combatLampSkills = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge']; // the lamp's own tooltip
  for (const [itemId, n] of lamps) {
    const it = data.items[itemId];
    if (it.consumableType === 'lamp') for (const s of data.skills) xp[s.id] += n * Math.max(it.xpMultiplier, it.allSkillBonus || 0) * G.maxLevelFor(s.id);
    else if (it.consumableType === 'combat_lamp') for (const s of combatLampSkills) xp[s] += n * it.xpFlat;
    else throw new Error('gifts: unknown lamp kind ' + it.consumableType);
  }
  return { xp, lamps, chests, rerollCredits: G.STARTING_REROLL_CREDITS + data.quests.reduce((t, q) => t + (q.rewards.rerollCredits || 0), 0) };
}
