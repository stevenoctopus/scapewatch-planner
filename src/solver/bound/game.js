// The lower bound on the real game: gathers the model's input (model.js) from the game's own code and data, the
// wiki's activity tables and the rules register, and solves it. Nothing here is a rate typed by hand.
import { collectionLog, fortressBandChance, chaosBandChance } from '../entries/index.js';
import { registered } from '../rules/register.js';
import { bestEver, gifts } from './best.js';
import { lowerBound } from './model.js';
import { XP_LEDGER } from './ledger.js';

/**
 * data: what collectionLog takes ({ items, encounters, quests, raids, nodes, skills, loot }) plus mobTypes (mobs.json)
 * and xpTable (xp-table.json's xpForLevel). `log` is collectionLog's result when it is already built.
 * held: an account under way instead of a new one (policy/held.js heldOf): the floor is then of what is left to
 * do. The entries it owns are done with; its XP, credits, lamps, chests, scrolls and waiting Lucky tasks are at
 * hand; the quests it has done ask and give nothing more, and of a quest under way only the steps still to do
 * ask for anything; the clears it has count toward each Tablet. Every rate stays the best the game ever allows.
 * taskRolls: the loot rolls of a kill on its slay task, where they are not the floor's (the most any master gives).
 * best, ledger, future: other figures, another XP ledger and no gifts still to come (policy/plan.js: a plan at an
 * account's rates, which is an estimate and no floor).
 */
export function gameBoundInput(game, data, { total, log, held = null, best: rates = null, ledger = XP_LEDGER, future = true, taskRolls = null } = {}) {
  const { G } = game;
  log = log || collectionLog(game, data, { total });
  const owned = new Set(held ? held.owned : []), entries = log.entries.filter(e => !owned.has(e.id));
  const questsDone = new Set(held ? held.questsDone : []), stepsDone = (held && held.questSteps) || {};
  const xpForLevel = level => {
    const v = data.xpTable[level];
    if (v === undefined) throw new Error('bound: no XP for level ' + level);
    return v;
  };
  if (xpForLevel(G.MAX_LEVEL) !== G.XP_AT_MAX_LEVEL || xpForLevel(G.EXTENDED_MAX_LEVEL) !== G.XP_AT_EXTENDED_MAX_LEVEL) throw new Error('bound: the XP table and the game\'s constants disagree');

  const best = rates || bestEver(game, data);
  // a scroll row of a loot table (the Bard songs: one row for each scroll tier 0..bardScrollMaxTier) makes a scroll
  const lootOf = a => {
    let tier = 0;
    const rows = (a.loot || []).map(r => (r.itemId === 'scroll_drop' ? { resource: 'scroll:t' + tier++, weight: r.weight } : r));
    if (tier && tier !== G.bardScrollMaxTier(a.tier) + 1) throw new Error('bound: ' + a.skill + '/' + a.id + ' has ' + tier + ' scroll rows');
    return a.loot ? rows : a.loot;
  };
  const activities = [...log.world.activities.values()].map(a => ({ skill: a.skill, id: a.id, tier: a.tier, level: a.level, xp: a.xp, kind: a.kind, loot: lootOf(a), input: a.input }));
  // a chest's loot rolls, with the best Potion of Discovery's extra rolls (rules chest.rolls, chest.potionRolls)
  const potionRolls = Math.max(0, ...Object.values(G.DISCOVERY_POTION_LOOKUP).map(p => p.chestBonusRolls || 0));
  // opening one pays chestCompletionXP(tier) Discover XP, taken with the best XP bonus in case bonuses apply to it
  const chestXp = tier => G.chestCompletionXP(tier) * (1 + best.skilling.discover.xpBonus); // not rounded (rule xp.rounding)
  const chests = Array.from({ length: G.SKILLING_MAX_TIER + 1 }, (_, tier) => ({ tier, rolls: G.scrollSteps(tier) + potionRolls, xp: { skill: 'discover', amount: chestXp(tier) } }));
  const encounters = data.encounters.map(e => {
    if (e.mobs.length !== 1) throw new Error('bound: ' + e.taskId + ' is not one mob (rule slay.respawn)');
    const mob = data.mobTypes[e.mobs[0].mobType];
    return { taskId: e.taskId, level: e.slayRequired, slayXp: mob.slayXPOnKill, spiritXp: mob.spiritXPOnKill, hp: mob.life * G.LIFE_HP_MULT };
  });
  // fights (rules combat.xpPerDamage, combat.topDamage): the top damage rate, and what a point of damage pays by the
  // skill chosen: the chosen skill, Life, and Dodge beside an accuracy skill or Defend beside a strength skill. Each
  // share is taken at its skill's best XP bonus and doubled as on a Lucky slay task: the game's text says a Lucky
  // slay task doubles "Slay and focus XP", and nothing proves the other shares are not doubled, or how much of a
  // player's damage can be dealt on Lucky tasks (rule combat.luckyShares).
  const share = (skill, part) => part * (1 + best.xpBonus(skill)) * G.LUCK_TASK_XP_MULT;
  const pairs = new Map(Object.values(G.COMBAT_STYLE_MAP).flatMap(m => [[m.accSkill, 'dodge'], [m.strSkill, 'defend']]));
  best.damage = { perSecond: best.combat.damagePerSecond, strikesPerSecond: best.combat.strikesPerSecond, trains: [...pairs].map(([skill, second]) => ({ id: skill,
    xp: { [skill]: share(skill, G.COMBAT_XP_CHOSEN_MULTIPLIER), life: share('life', G.COMBAT_XP_LIFE_MULTIPLIER), [second]: share(second, G.COMBAT_XP_SECONDARY_MULTIPLIER) } })) };

  // a tiered dungeon is its listed waves, then a corrupted wave and a boss wave (rule raid.waves)
  const raids = data.raids.filter(r => !r.endless && r.waves && r.waves.length).map(r => ({ id: r.id, waves: r.waves.length + (r.corruptedWave ? 1 : 0) + (r.bossWave ? 1 : 0) }));

  // quests (rule quest.steps): the levels a quest needs, and its raid steps: a dungeon cleared, or the Fortress held
  // for so many waves (counted as that wave arriving, which is the least it can mean)
  const quests = data.quests.filter(q => !questsDone.has(q.id)).map(q => {
    const steps = (q.steps || []).filter((s, i) => s.type === 'raid' && i >= (stepsDone[q.id] || 0));
    for (const s of steps) {
      const raid = data.raids.find(r => r.id === s.raidId);
      if (!raid || !!raid.endless !== (s.wave !== undefined)) throw new Error('bound: quest ' + q.id + ' has a raid step the model cannot read');
    }
    return { id: q.id, levels: { ...(q.levelRequirements || {}) }, runs: [...new Set(steps.filter(s => s.wave === undefined).map(s => s.raidId))],
      reach: steps.filter(s => s.wave !== undefined).map(s => ({ raid: s.raidId, wave: s.wave })),
      gold: ((q.rewards && q.rewards.items) || []).filter(r => r.itemId === 'gold').reduce((t, r) => t + r.quantity, 0) }; // (a plan's: the floor counts no gold)
  });
  const heldWaves = r => quests.flatMap(q => q.reach).filter(x => x.raid === r.id).map(x => x.wave);

  // the endless raids (rule raid.endlessClock). Chaos Dungeon waves are paced like dungeon waves. The Fortress runs
  // on a clock, and each of its waves rolls every unlocked rare band; the band's chance is taken at the reading that
  // favours the player (needs.js fortressBandChance), under which every band is at its top rate once the last opens.
  const milestoneWaves = r => [...new Set([...r.dropTable.milestone.filter(m => m.targetWave !== undefined).map(m => m.targetWave), ...heldWaves(r)])].sort((a, b) => a - b);
  const endless = data.raids.filter(r => r.endless).map(r => {
    if (r.kind !== 'skilling') {
      // (its bands roll by the kill: five kills a wave, whatever the mobs are (rule chaos.waves), each band at its
      // top rate from its first wave on (rule chaos.specialCurve as the bound reads it). Both are estimates from
      // what is published, so the floor's Chaos Dungeon hours are a floor under those estimates.)
      const curve = registered('chaos.specialCurve').value;
      return { id: r.id, firstWaveSeconds: 0, waveSeconds: best.raidWaveSeconds, reach: milestoneWaves(r), bands: Object.keys(curve.start), unit: 'kill', perWave: curve.kills,
        chance: (band, wave) => chaosBandChance(band, wave, { best: true }), steadyFrom: Math.max(...Object.values(curve.start)) };
    }
    const bands = G.GAUNTLET_RARE_TIER_KEYS;
    return { id: r.id, firstWaveSeconds: G.GAUNTLET_FIRST_WAVE_DELAY_SEC, waveSeconds: G.GAUNTLET_WAVE_INTERVAL_SEC, reach: milestoneWaves(r), bands,
      chance: (band, wave) => fortressBandChance(G, band, wave, { best: true }),
      steadyFrom: Math.max(G.GAUNTLET_RARE_CAP_L, ...bands.map(b => G.GAUNTLET_RARE_TIER_START[b])),
      missing: { deposits: 'no top rate of deposits in a ' + r.name + ' run is established yet' } };
  });

  const g = gifts(game, data, { xpBonus: best.xpBonus, held, future });
  // every new log entry pays Luck XP for the Luck level at the time: at most the top level's amount for each.
  // (A plan, `future: false`, hands out nothing that is still to come: that XP comes entry by entry, at the Luck
  // level of the day, and is left out there, which leaves a plan on the long side by under a hundredth of the
  // Luck cape's XP.)
  if (future) g.xp.luck += entries.length * G.collectionUnlockLuckXp(G.maxLevelFor('luck'));
  // the chests the game hands out pay their opening XP too
  for (const [tier, n] of Object.entries(g.chests)) g.xp.discover += n * chestXp(Number(tier));
  // nothing says whether a panel is there before any credit is spent: the bound hands out one (rule barter.firstPanel)
  if (future) g.xp.barter += best.panel.xp;
  // Life starts at level 10 (an account under way has that XP among its own)
  if (!held) g.xp.life += G.LIFE_STARTING_XP;
  if (held) { g.luckySlots = held.luckySlots || 0; g.panelCredits = held.barterCredits || 0; }

  const special = effect => Math.max(0, ...Object.values(data.items).filter(it => it.special && it.special.effect === effect).flatMap(it => Object.values(it.special.params)));
  const optionsPerRow = G.QUEUE_OPTIONS_PER_SLOT + G.FOURTH_OPTION_CHANCE;
  const discovery = registered('queue.discoveryCredit').value, daily = registered('queue.dailyTools').value;
  const thanksPerDay = 24 * 3600 * 1000 / G.THANKS_REWARD_COOLDOWN_MS;
  const rules = {
    luckyXp: G.LUCK_TASK_XP_MULT,
    optionsPerRow,
    rerollCost: Math.min(G.REROLL_COST, G.SLAY_REROLL_COST),
    creditsPerTask: { skilling: G.REROLL_CREDIT_PER_TASK_COMPLETE + discovery, slay: discovery },
    slotsPerDay: daily.luckySlots,
    optionRollsPerDay: daily.optionRolls + thanksPerDay * G.THANKS_REWARD_REROLL_CREDITS / Math.min(G.REROLL_COST, G.SLAY_REROLL_COST) * optionsPerRow,
    ...registered('slay.corruptionRolls').value,
    chaosTaskRolls: taskRolls !== null ? taskRolls : registered('slay.corruptionRolls').value.chaosTaskRolls * registered('slay.taskLoot').value.rolls,
    reducer: special('slay_double'), extender: special('slay_skip'),
    panel: best.panel,
  };
  return { entries, counted: (held && held.counted) || {}, toward: (held && held.toward) || {}, activities, chests, encounters, raids, endless, quests, best, gifts: g, xpForLevel, rules, xpLedger: ledger };
}

/**
 * The registered rules the model's own columns rest on (best.js, model.js and the input above), besides the ones
 * the entries' needs name. Each is published, or the model takes it at the reading that favours the player.
 */
export const MODEL_RULES = ['activity.xp', 'xp.rounding', 'xp.slates', 'xp.lamps', 'xp.bonusCap', 'lucky.perOption', 'lucky.effect', 'lucky.mirror', 'lucky.mirrorPastCap',
  'lucky.progress', 'lucky.xpOrder', 'queue.fourthOption', 'queue.credits', 'queue.discoveryCredit', 'queue.dailyTools', 'queue.writ', 'slay.respawn', 'slay.corruptionRolls',
  'slay.corruptionSlates', 'slay.luckyLoot', 'slay.taskLoot', 'raid.waves', 'raid.endlessClock', 'bard.table', 'scroll.chest', 'scroll.overLimit', 'scroll.targets', 'chest.rolls', 'chest.potionRolls', 'events.ignored',
  'quest.steps', 'vigor.walkXp', 'spirit.killXp', 'spirit.luckyXp', 'spirit.offTask', 'barter.panel', 'barter.firstPanel', 'xp.bonusScope',
  'combat.xpPerDamage', 'combat.firstAttack', 'combat.damageRoll', 'combat.serverBonuses', 'combat.specials', 'combat.luckyShares', 'pvp.ignored', 'slay.corruptedStats'];

/** lowerBound() of the real game; see model.js for what it returns. `input` is added, and `rules` also names MODEL_RULES. */
export function gameLowerBound(game, data, opts) {
  const input = gameBoundInput(game, data, opts), r = lowerBound(input);
  for (const id of MODEL_RULES) registered(id);
  return { ...r, rules: [...new Set([...r.rules, ...MODEL_RULES])].sort(), input };
}
