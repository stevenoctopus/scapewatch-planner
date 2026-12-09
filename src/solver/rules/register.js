// Rules the game's client does not hold: the server decides them. Everything the client does hold is read from the
// game's own modules (gameRules.js) and is not repeated here.
//
// Each rule says what is claimed, where the claim comes from, and how far it can be trusted:
//   published  the game says so itself: a wiki page, a patch note or tooltip in the client, or a client constant the
//              server applies
//   measured   read from the live game and it matched the stated formula on every reading taken (how many is said)
//   steven     the account owner's statement; not checkable in the client
//   assumed    a stated assumption, used because nothing better exists
//   unknown    open. `bound` is the value that makes the game fastest (the lower bound uses it, so the bound stays
//              valid whichever way the rule turns out); `plan` is the cautious value the route uses.
// A measured, stated or assumed rule may carry `bound` too: how the lower bound reads it, where that is the reading
// that favours the player or where the bound does not lean on the rule at all. A rule of those kinds without
// `bound` is taken as written by the lower bound, which then holds only if the rule does.
// `resolve` says how an assumed or unknown rule gets settled. No rule here may be set from one account's export data.

export const STATUSES = ['published', 'measured', 'steven', 'assumed', 'unknown'];

export const REGISTER = [
  // --- XP, pets, lucky tools ---
  { id: 'pet.gainCap', status: 'published',
    rule: 'A skill pet roll counts at most PET_BATCH_CAP (1,000) XP of one XP gain: chance = min(xp, 1000) / PET_XP_DIVISOR.',
    source: 'Client constant PET_BATCH_CAP, defined but not used by the client; Atlas systems/pets (Constants.js:1130-1152).' },
  { id: 'pet.allSkillsGainCap', status: 'unknown', bound: 'no cap', plan: 'capped at 1,000 XP per gain',
    rule: 'Whether the 1,000 XP cap per gain also applies to the All Skills Pet rolls.',
    source: 'Atlas systems/pets: "decided server-side".', resolve: 'Ask the developer.' },
  { id: 'luckyTool.gainCap', status: 'unknown', bound: 'no cap', plan: 'capped at 1,000 XP per gain',
    rule: 'Whether the 1,000 XP cap per gain applies to lucky tool and Lucky Lantern rolls.',
    source: 'Not stated by the wiki or the Atlas; the client only holds the divisors.', resolve: 'Ask the developer.' },
  { id: 'pet.kindSplit', status: 'assumed',
    bound: 'only the shiny kind at PET_SHINY_CHANCE of the pet rate, which is the client\'s own estimate; the normal kind asks less XP of the same skill, so what a duplicate gives does not move the floor',
    rule: 'A pet hit is shiny with chance PET_SHINY_CHANCE and normal otherwise; a hit of a kind already owned gives nothing. So the normal pet arrives at 0.8 and the shiny at 0.2 of the pet rate.',
    source: "The client's own Collections estimate (_renderPets: divisor/(1-shiny) to the normal pet, divisor/shiny to the shiny).",
    resolve: 'Wiki pets-capes guide or the developer: what a duplicate hit gives.' },
  { id: 'xp.gainPastCap', status: 'steven',
    bound: 'as stated, which is the reading with the most rolls',
    rule: 'A skill at XP_HARD_CAP (500M) still counts as gaining XP on every action, so its pet and lucky tools keep rolling.',
    source: 'Steven, 2026-12-07.' },
  { id: 'xp.bonusCap', status: 'unknown', bound: 'no cap', plan: 'capped at +75% per skill',
    rule: 'A patch note says every XP boost is capped at +75% per skill. The client adds all bonuses with no cap.',
    source: 'Client patch note; client getSkillXpBonus.', resolve: 'Compare a live XP drop with the uncapped formula once bonuses pass 75%.' },

  // --- Lucky tasks and Luck ---
  { id: 'lucky.perOption', status: 'published',
    rule: 'Every rolled task (each option of a row) rolls Lucky on its own. The row a death adds can never be Lucky.',
    source: 'Wiki guides/task-queue.' },
  { id: 'lucky.effect', status: 'published',
    rule: 'A Lucky task gives 2x XP, 2x rewards and no failed actions, at normal action speed.',
    source: 'Client patch note: "Lucky tasks no longer run at double speed. They still give 2x XP, 2x rewards and no failed actions".' },
  { id: 'lucky.progress', status: 'unknown', bound: 'the better of both: a Lucky task lasts its full count of cooldowns (twice the XP per task), and each cooldown counts as two actions for whatever is counted in actions', plan: 'one per action',
    rule: 'Whether a Lucky action counts one or two toward the task. One means a Lucky task pays twice a normal task\'s XP; two means it pays the same XP in half the time.',
    source: 'Steven (2026-12-07): same number of actions as a normal task. Atlas systems/actions: "resolves two actions per cooldown".',
    resolve: 'Watch one Lucky task in the live game: progress per action.' },
  { id: 'lucky.mirror', status: 'published',
    rule: 'XP earned on a Lucky task is also paid 1:1 as Luck XP. A Lucky slay task mirrors both the doubled combat-skill XP per hit and the doubled Slay XP per kill.',
    source: 'Client patch notes; wiki guides/task-queue.' },
  { id: 'lucky.mirrorPastCap', status: 'steven',
    bound: 'as stated, which is the reading with the most Luck XP',
    rule: 'Lucky XP still mirrors into Luck when the task\'s skill is at XP_HARD_CAP (500M).',
    source: 'Steven, 2026-12-09.' },
  { id: 'lucky.xpOrder', status: 'unknown', bound: '2 x (1 + bonuses)', plan: '1 + bonuses + 1',
    rule: 'Whether the Lucky 2x multiplies the XP after bonuses or adds +100% to the bonus sum.',
    source: 'Atlas systems/xp: "decided on the server".', resolve: 'Read one Lucky XP drop in the live game against both formulas.' },

  // --- Task queue ---
  { id: 'queue.rollOdds', status: 'assumed',
    rule: 'The server rolls each stage of a task (skill, activity, node, mob) with the weights the client shows: 10 x 1.25^lever over the candidates.',
    source: 'Client Constants.effectiveWeight and the Skill Customize odds display; the roll itself is the server\'s.',
    resolve: 'Ask the developer; one account cannot sample enough rolls to prove it.' },
  { id: 'queue.rollRetries', status: 'unknown', bound: 'no effect', plan: 'no effect',
    rule: 'The server retries a queue roll up to QUEUE_ROLL_MAX_RETRIES (20) times; what makes a roll invalid is not published.',
    source: 'Client constant; Atlas systems/task-roll.', resolve: 'Ask the developer.' },
  { id: 'queue.fourthOption', status: 'published',
    rule: 'With the Fourth Option unlock, a new row has a FOURTH_OPTION_CHANCE (20%) chance of a fourth option, of the kind the lane toggle is on.',
    source: 'Wiki guides/task-queue; client constant.' },
  { id: 'queue.quantityRoll', status: 'unknown', bound: 'whichever spread over the range finishes fastest', plan: 'uniform over the range',
    rule: 'How a task\'s quantity is spread between quantityRange().min and .max.',
    source: 'Atlas systems/task-quantity: "server-side".', resolve: 'Ask the developer.' },
  { id: 'queue.credits', status: 'published',
    rule: 'A completed skilling task pays REROLL_CREDIT_PER_TASK_COMPLETE reroll credits; a combat task pays none.',
    source: 'Client tooltip and changelog v0.9.92.' },

  { id: 'queue.discoveryCredit', status: 'published', value: 1,
    rule: 'While a Potion of Discovery has charges, every completed task pays one more reroll credit.',
    source: 'Atlas systems/reroll-credits (developer note).' },
  { id: 'queue.dailyTools', status: 'published', value: { luckySlots: 2, optionRolls: 1 },
    rule: 'Once per 24 h each: the Lucky Stamp makes one offered task Lucky; the Bounty Seal doubles one task\'s quantity (on a Lucky task that is one more task\'s worth of Lucky actions); the Master\'s Writ replaces one task with a chosen one (counted as one more offer that may roll Lucky). One daily tool per task.',
    source: 'Client tool texts (_toolAction, _toolEffect, toolRefused); Constants LUCKY_STAMP_DAY_MS.' },

  // --- XP ---
  { id: 'activity.xp', status: 'published',
    rule: 'The XP of one successful action of each activity is the wiki\'s "XP (Success)" for it. The client gets it from the server per activity (successXP) and holds no table.',
    source: 'Wiki activities/<skill>/<activity>; client _activityTooltipInner.' },
  { id: 'xp.slates', status: 'published',
    rule: 'Each slate (Ancient, Chaos) adds +5% XP to all skills, +5% combat XP and +5% Slay XP; each shard +1% combat XP. The client\'s own XP bonus sum (getSkillXpBonus) does not include them, so the best-ever XP bonus adds them on top of it.',
    source: 'Constants SHARD_SETS; Atlas systems/slates-shards.' },
  { id: 'xp.lamps', status: 'published',
    rule: 'Lamps are given by quests and the Alms path only. A lamp pays xpMultiplier x the chosen skill\'s level; a combat lamp pays a flat amount to one of six combat skills.',
    source: 'quests.json rewards and Constants ALMS_PATH_REWARDS are the only places the game\'s files name a lamp; item data and the lamp tooltip. Barter stock is rolled on the server (rule barter.panelOdds assumes resources and equipment only).' },

  // --- First-action log entries ---
  { id: 'log.firstAction', status: 'published',
    rule: 'A gathering, processing or creating entry is stamped only by doing its activity or craft. Chest loot, Bard\'s misc raws, mob and raid drops and Barter never stamp it.',
    source: 'Wiki guides/unlocks.' },
  { id: 'log.luckyRawRolls', status: 'assumed',
    bound: 'as assumed, which is the reading with the most rolls: one for every item gathered',
    rule: 'A doubled gather (double gather, or a Lucky action) rolls the Chaos and God raw chances once per item gathered.',
    source: 'Wiki gives those rates per item gathered; not stated outright.', resolve: 'Ask the developer.' },

  // --- Slay ---
  { id: 'slay.corruptionRolls', status: 'published', value: { reKillRolls: 2, reKillXp: 5, chaosTaskRolls: 2 },
    rule: 'The kill that corrupts a mob pays its own loot roll and the corrupted re-kill pays two (three in all) and 5x Slay and Spirit XP; on a Chaos master task every kill\'s loot rolls double.',
    source: 'Atlas systems/corruption and systems/mob-drops (developer notes); the client\'s Chaos master tooltip: "double loot on every kill, double corruption chance".' },
  { id: 'slay.taskLoot', status: 'unknown', value: { bound: 2, plan: 1 },
    bound: 'two loot rolls for every kill on a slay task, on top of the Chaos master\'s doubling', plan: 'one loot roll a kill, doubled on a Chaos master task',
    rule: 'Whether a kill on a slay task still pays twice the loot. A May 2026 patch note in the client says "Slay-task kills give 2x normal loot and 2x faster mob respawns"; the current constants only show the respawn half (off-task respawn is doubled) and the Chaos master\'s doubling.',
    source: 'Client patch note; Atlas systems/slay (unknown).', resolve: 'Compare a mob\'s roll counter in the Collections panel with its kills on a slay task, or ask the developer.' },
  { id: 'slay.respawn', status: 'published',
    rule: 'Every slay encounter is one mob. It is back COMBAT_BASE_RESPAWN_TIME (8 s) after it dies on its slay task, less 1 s per Alms tier (30/60/90/120) and per slate. The mob of a new task is already there.',
    source: 'Constants COMBAT_BASE_RESPAWN_TIME, RESPAWN_REDUCTION_TIERS, SHARD_SETS; mobs.json (74 encounters of one mob); Atlas systems/slay.' },
  { id: 'slay.luckyLoot', status: 'published',
    rule: 'A Lucky slay task doubles Slay XP and the combat XP of the fight, not the loot.',
    source: 'Client text LUCK_DESC: "Lucky slay tasks: 2x Slay and focus XP"; Atlas systems/slay.' },
  { id: 'slay.corruptionSlates', status: 'unknown', bound: 'slates inside the Chaos master doubling', plan: 'slates outside it',
    rule: 'Whether the slates\' +1% corruption each is doubled on a Chaos master task along with base, idols and talents.',
    source: 'Client constant CHAOS_CORRUPTION_MULT, applied by the server; Atlas systems/corruption.', resolve: 'Ask the developer.' },
  { id: 'slay.noRegen', status: 'steven',
    rule: 'HP does not regenerate between slay tasks.', source: 'Steven, 2026-12-08.' },

  // --- Raids ---
  { id: 'fortress.rareCurve', status: 'measured',
    bound: 'not leaned on: an unlocked band is taken at the top rate from its first wave',
    rule: 'Each cleared Fortress wave rolls each unlocked band at GAUNTLET_RARE_DROP_BASE x waves into the band (wave - band start + 1).',
    source: 'Live HUD readings 2026-12-07: band T1, waves 1 to 10, every reading matched.' },
  { id: 'fortress.rareCap', status: 'assumed',
    rule: 'The band rate stops rising at GAUNTLET_RARE_CAP_L (64) x the base rate.',
    source: 'Client constant; the client\'s HUD text "The chance rises with wave depth until the rate maxes, then keeps rolling at that rate" and "(rate maxed)"; Atlas systems/fortress-rares (inferred).',
    resolve: 'Read the HUD rate past wave 64 of a run.' },
  { id: 'fortress.rareBandStart', status: 'unknown', bound: 'not leaned on: an unlocked band is taken at the top rate from its first wave', plan: 'each band counts its waves from its own first wave',
    rule: 'Where the ramp of a band after the first counts its waves from.',
    source: 'Only band T1 has been read live (2026-12-07); Atlas systems/fortress-rares infers the band\'s own start.',
    resolve: 'Read the HUD rate in a second band (T2 at wave 27 reads 7 x base if a band counts from its own start).' },
  { id: 'fortress.rarePick', status: 'unknown', bound: 'a hit always gives an unowned item of the band', plan: 'a hit gives a uniformly random item of the band, owned or not',
    rule: 'How a band hit picks which of the band\'s items it gives.',
    source: 'Not published.', resolve: 'Ask the developer; watch what a hit gives once several band items are owned.' },
  { id: 'chaos.specialCurve', status: 'assumed',
    rule: 'Chaos Dungeon specials roll per kill at 0.00004762 per mob (five mobs a wave) x waves into the band, capped 64 waves in, each 20-wave band on its own ramp; components and the God Gem roll at 1 / CHAOS_RAID_MATERIAL_RATE_DIV of the band rate.',
    source: 'Wiki guides/dungeons (per kill, rising with depth, 1/5 for materials); Atlas systems/chaos-dungeon (developer note for the base); a Steam guide for the ramp and cap.',
    resolve: 'Record the raid panel\'s live rate during real Chaos runs.' },
  { id: 'chaos.waves', status: 'unknown', bound: 'not usable for a bound yet', plan: 'not planned until recorded',
    rule: 'The mobs of each Chaos Dungeon wave.', source: 'Generated by the server.', resolve: 'Record real Chaos runs.' },
  { id: 'raid.waves', status: 'published',
    rule: 'A tiered dungeon run is its listed waves, then one corrupted wave and one boss wave. The next wave appears max(RAID_WAVE_RESPAWN_MIN 3 s, 10 s less the party\'s respawn reductions) after the last; the host can start a run without the lobby countdown. A run therefore takes at least (waves - 1) x 3 s.',
    source: 'raids.json (waves, corruptedWave, bossWave); Constants RAID_WAVE_RESPAWN_BASE/MIN; Atlas systems/raid-respawn and systems/dungeons.' },
  { id: 'raid.endlessClock', status: 'published',
    rule: 'The first Fortress wave arrives GAUNTLET_FIRST_WAVE_DELAY_SEC (120 s) into a run and one more every GAUNTLET_WAVE_INTERVAL_SEC (20 s), on a fixed clock. Chaos Dungeon waves are paced like dungeon waves, at least RAID_WAVE_RESPAWN_MIN (3 s) apart. So wave w of a run cannot arrive before 120 + 20 (w - 1) s in the Fortress and 3 (w - 1) s in the Chaos Dungeon.',
    source: 'Constants; Atlas systems/fortress (Constants.js:4375-4392) and systems/raid-respawn ("paces Chaos Dungeon"); the raid lobby\'s own "Mob respawn time" line.' },
  { id: 'raid.clonesShareSupplies', status: 'measured',
    rule: 'Clones eat the host\'s food and spend the host\'s potion charges.',
    source: 'One recorded Feeble dungeon run, 2026-12-08; patch note "share your supplies". Steven had said they do not.' },
  { id: 'raid.party', status: 'steven',
    rule: 'Raids are run solo with clones, never with other players.', source: 'Steven, 2026-12-09.' },

  // --- Gold and Barter ---
  { id: 'bard.gold', status: 'unknown', bound: 'not usable for a bound yet', plan: '0 gold',
    rule: 'How much gold a Bard gold roll pays.', source: 'Not on the wiki or in the client.', resolve: 'Wiki or changelog; else ask the developer.' },
  { id: 'barter.panelOdds', status: 'assumed',
    rule: 'A Barter panel row is equally likely to be any resource or equipment item of the available tiers, with its price uniform in the published range.',
    source: 'Steven\'s decision, 2026-12-07: one player can never sample enough.', resolve: 'Ask the developer.' },

  // --- Quests and scrolls ---
  { id: 'quest.killStep', status: 'steven', rule: 'A quest kill step needs one kill.', source: 'Steven, 2026-12-07.' },
  { id: 'quest.visitStep', status: 'unknown', bound: 'done on arrival', plan: 'done when a task there completes',
    rule: 'Whether a quest visit step completes on arriving at the node or on finishing a task there.',
    source: 'Atlas systems/quests: "decided server-side".', resolve: 'Watch one visit step in the live game.' },
  { id: 'scroll.overLimit', status: 'unknown', bound: 'the scroll is kept', plan: 'the scroll is lost',
    rule: 'What happens to a treasure scroll rolled while that tier\'s bank limit is full.',
    source: 'Atlas systems/treasure-scrolls: "decided server-side".', resolve: 'Watch a Bard task with a full tier.' },

  // --- What grants each collection log entry (the rolls are the server's; the numbers are client constants) ---
  { id: 'cape.levels', status: 'published',
    rule: 'A skill cape unlocks at SKILL_CAPE_LEVEL (99). A trimmed cape unlocks at TRIMMED_CAPE_XP (100M XP), or at EXTENDED_MAX_LEVEL (120) for the EXTENDED_LEVEL_SKILLS. The max cape unlocks when every skill is 99, the trimmed max cape when every skill has its trimmed cape.',
    source: "The client's own unlock tooltips (_getUnlockMethodText) and Constants.trimmedCapeEarned." },
  { id: 'pet.rate', status: 'published',
    rule: 'Each XP gain in a skill rolls that skill\'s pet at xp / PET_XP_DIVISOR. Every XP gain in any skill rolls the All Skills Pet at xp / ALL_SKILLS_PET_NORMAL_DIVISOR and its shiny at xp / ALL_SKILLS_PET_SHINY_DIVISOR.',
    source: "The client's unlock tooltips (\"Drop: 1/10,000,000 per XP gained in this skill\"); Atlas systems/pets." },
  { id: 'luckyTool.rate', status: 'published',
    rule: 'Each XP gain in a skill rolls that skill\'s lucky tool at xp / LUCKY_TOOL_XP_DIVISOR. Every XP gain in any skill rolls the Lucky Lantern at xp / LUCKY_LANTERN_XP_DIVISOR and its shiny at xp / LUCKY_LANTERN_SHINY_DIVISOR.',
    source: "The client's Collections tooltips (_getLuckyToolDropText); Atlas systems/tools." },
  { id: 'luckyTool.kindSplit', status: 'assumed',
    bound: 'only the shiny kind at 1/5 of the rolls, which is the client\'s tooltip; the normal kind asks less XP of the same skill, so what a duplicate gives does not move the floor',
    rule: 'A lucky tool hit is shiny with chance PET_SHINY_CHANCE and normal otherwise, and a hit of a kind already owned gives nothing: the normal tool arrives at 0.8 and the shiny at 0.2 of the lucky tool rate.',
    source: 'The client\'s tooltip ("Drop: 1/5 chance on any lucky tool roll"); what a duplicate hit gives is not stated.',
    resolve: 'Ask the developer what a duplicate lucky tool hit gives.' },
  { id: 'relic.chain', status: 'published',
    rule: 'Each task completion of a kind a relic applies to (RELIC_KINDS.applicableTaskKinds) rolls that relic: Novice at 1/100, Adept at 1/500 once Novice is owned, Expert at 1/1,000 once Adept is owned (oneInDropChance).',
    source: 'Constants.RELIC_KINDS; Atlas systems/task-automaters (Constants.js:2454-2492).' },
  { id: 'telescope.roll', status: 'published',
    rule: 'A completed skilling task of tier T rolls the T telescope at 1/TELESCOPE_ONE_IN_DROP_CHANCE; a hit is shiny 1 in TELESCOPE_SHINY_ONE_IN, and a shiny hit when the shiny is owned gives the normal one. Slay tasks never roll one.',
    source: 'Atlas systems/telescopes (Constants.js:2595-2607).' },
  { id: 'task.discoveryAttempt', status: 'published',
    rule: 'With a Potion of Discovery active, a task completion makes one extra attempt at its telescope and relic rolls.',
    source: 'Wiki guides/skill-customization; Atlas systems/telescopes (Constants.js:1572).' },
  { id: 'chest.rolls', status: 'published',
    rule: 'A treasure chest of tier T makes Constants.scrollSteps(T) = ceil((T+1)/2) loot rolls. Each loot roll rolls every tier-matched unlock (compass, coin purse, sack, wrap) at 1/chestUnlockOneIn(T).',
    source: 'Wiki items/treasure_chest_tN; the client\'s Collections text ("1/N per loot roll each"); Atlas systems/chests.' },
  { id: 'chest.potionRolls', status: 'published',
    rule: 'With a Potion of Discovery active, an opened chest makes DISCOVERY_POTION_LOOKUP[potion].chestBonusRolls more loot rolls: 0, 1 and 2 for the tier 2, 5 and 8 potion.',
    source: 'The potion\'s tooltip in the client ("+N treasure chest rolls"); Atlas systems/chests (developer note).' },
  { id: 'chest.dToolPick', status: 'published',
    rule: 'Each loot roll of a tier T chest hits the D1 line at 1/chestDToolOneIn(T,1) and the D2 line at 1/chestDToolOneIn(T,2). A hit gives a random tool of the line not yet owned, the lantern at half the weight of the others.',
    source: 'The client\'s Collections text ("grants a random unowned tool"); Atlas systems/chests (Constants.js:2115) for the lantern\'s half weight.' },
  { id: 'chest.special', status: 'published',
    rule: 'Each loot roll of a tier T chest rolls The Extender and The Reducer at 1/chestSpecialOneIn(T) each. A hit gives the lowest tier not yet owned, no higher than CHEST_SPECIAL_TIER_KEYS[chestSpecialCapIndex(T)].',
    source: 'Wiki guides/endgame; Atlas systems/chests (Constants.js:5627-5632).' },
  { id: 'plunder.gauntlets', status: 'published',
    rule: 'Each successful Plunder action of tier T rolls the tier T Thief\'s Gauntlets at 1/plunderGauntletOneIn(T).',
    source: 'Atlas systems/plunder (Constants.js:2126-2135).' },
  { id: 'almanac.roll', status: 'published',
    rule: 'Each successful Barter action of tier T rolls each almanac line once at 1/almanacOneIn(line, T). A hit gives a random almanac of that line not yet owned (Farmer\'s or Brewer\'s).',
    source: 'Wiki guides/skill-customization; Atlas systems/almanacs (Constants.js:2152-2172).' },
  { id: 'raw.godChaos', status: 'published',
    rule: 'Each T10 raw gathered in the overworld rolls 1/GOD_RESOURCE_ONE_IN to become its God raw and, failing that, 1/CHAOS_RESOURCE_ONE_IN to become its Chaos raw (ore, bloom and essence). Each Raw Whale also rolls 1/WHALE_RIBS_ONE_IN for Sturdy Whale Ribs on its own. Fortress skilling never rolls these.',
    source: 'Atlas systems/god-chaos-raws (Constants.js:5140-5163); the client\'s Collections rates.' },
  { id: 'activity.loot', status: 'published',
    rule: 'A successful gathering action draws one row of the activity\'s loot table by weight.',
    source: 'Wiki activities/<skill>/<activity> ("auto-generated from game data"), read 2026-12-09.' },
  { id: 'activity.failLoot', status: 'unknown', bound: 'failed actions roll loot too', plan: 'only successful actions roll loot',
    rule: 'Whether a failed Vigor or Discover action still rolls its loot table (the jars).',
    source: 'Not stated by the wiki or the Atlas.', resolve: 'Watch failed actions in the live game log.' },
  { id: 'log.offTierRaw', status: 'unknown', bound: 'it stamps the entry', plan: 'only the raw\'s own activity stamps it',
    rule: 'Whether a T10 raw that comes out of the T9 activity (1 in 100) stamps the T10 raw\'s first-action entry.',
    source: 'Wiki guides/unlocks says entries are stamped by "the activity that makes the item"; the T9 loot tables list the T10 raw.',
    resolve: 'Watch the log when a T9 gather yields the T10 raw before any T10 action.' },
  { id: 'bard.table', status: 'published',
    rule: 'A successful Bard action draws from the wiki\'s table for its activity: gold 195, the misc sub-table 30, nothing 12, and one row of weight 1 for each scroll tier 0..bardScrollMaxTier(T), so 237 plus the scroll rows. The client constant BARD_NON_SCROLL_WEIGHT_TOTAL (297) also counts a raw scraps row of 60 that the wiki\'s tables do not have; the wiki is followed.',
    source: 'Wiki activities/bard/*; Steven, 2026-12-09: "Respect the wiki for bard loot table".' },
  { id: 'bard.misc', status: 'unknown', bound: 'only the rows that exist at tier 0 (notes 4 of 6.5)', plan: 'every row present (notes 4 of 14.5)',
    rule: 'Which rows the Bard misc sub-table holds at each tier (lower-tier rows cannot exist at tier 0), so the share of Barding Notes within it.',
    source: 'Constants BARD_MISC_*; Atlas systems/bard. The wiki shows the misc row but not what is inside it.', resolve: 'Ask the developer.' },
  { id: 'scroll.chest', status: 'published',
    rule: 'A completed treasure scroll becomes a treasure chest of the same tier.',
    source: 'Atlas systems/treasure-scrolls (main.js:2077-2081); the client\'s Collections text.' },
  { id: 'recipe.level', status: 'published',
    rule: 'A Smith, Craft or Imbue recipe needs level TIER_LEVELS[item tier] in the skill it is made with; a Brew finishing recipe needs TIER_LEVELS[recipe tier] Brew. requiresTrimmedCape recipes also need the trimmed cape of that skill (not consumed).',
    source: 'The client\'s recipe panels ("Requires <skill> level N", "Requires the trimmed <skill> cape (not consumed)").' },
  { id: 'mob.rares', status: 'published',
    rule: 'Each loot roll of a kill on your active slay task rolls every rare drop of that encounter at 1/oneInChance. Off-task kills roll none.',
    source: 'mobs.json; client patch note; Atlas systems/mob-drops.' },
  { id: 'mob.rareIndependent', status: 'assumed',
    bound: 'not leaned on: the floor counts the rolls each drop needs at its own chance, whatever the drops of one roll have to do with each other',
    rule: 'The rare drops of one loot roll are rolled independently of each other.',
    source: 'Not stated; the client shows one rate per drop.', resolve: 'Ask the developer.' },
  { id: 'raid.rares', status: 'published',
    rule: 'Each completed run of a tiered dungeon rolls every rare of its table once for the player, at 1/RAID_RARE_ONE_IN for that dungeon. A wipe rolls nothing.',
    source: 'raids.json (its own comment); Atlas systems/dungeons.' },
  { id: 'raid.milestones', status: 'published',
    rule: 'A dungeon\'s Glyph is earned by one clear under its time, its Tablet at its count of completed runs. A Chaos Dungeon tablet is earned by reaching its wave, a Chaos glyph by reaching its wave within its time. A Fortress Banner is earned by reaching its wave, a Ledger by depositing its total in a single run.',
    source: 'raids.json (dropTable.milestone); Atlas systems/dungeons and systems/ledger-banners.' },
  { id: 'events.ignored', status: 'steven',
    rule: 'Seasonal events (the client holds holiday events such as Halloween) and whatever they hand out are left out of the model: the route and its floor are for play without them.',
    source: 'Steven, 2026-12-08: "Ignore game events entirely in the model".' },
  { id: 'alms.path', status: 'published',
    rule: 'Each Alms path reward is granted on reaching its Alms level.',
    source: 'Constants.ALMS_PATH_REWARDS.' },
  { id: 'quest.rewards', status: 'published',
    rule: 'Completing a quest stamps its Quests entry and grants its unlocks.',
    source: 'quests.json (rewards.unlocks); the client\'s Collections text.' },
  { id: 'chaos.unlock', status: 'steven',
    rule: 'The Chaos Dungeon needs Slay 20, Delve 20 and the Feeble Dungeon Tablet (100 Feeble Dungeon clears).',
    source: 'Steven, 2026-12-09. It joins the two published halves: raids.json gives the dungeon slayLevelRequired 20 and delveLevelRequired 20, and wiki guides/dungeons names the Tablet.' },
];

/** The rule with this id; throws on an id that is not registered, so a typo cannot pass as a rule. */
export function registered(id) {
  const r = REGISTER.find(x => x.id === id);
  if (!r) throw new Error('rules register: no rule "' + id + '"');
  return r;
}

/** Why the register is malformed, or [] when it is sound. */
export function registerFaults() {
  const out = [], seen = new Set();
  for (const r of REGISTER) {
    if (!r.id || seen.has(r.id)) out.push('duplicate or missing id: ' + r.id);
    seen.add(r.id);
    if (!STATUSES.includes(r.status)) out.push(r.id + ': status "' + r.status + '"');
    if (!r.rule || !r.source) out.push(r.id + ': needs a rule and a source');
    if (r.status === 'unknown' && !(r.bound && r.plan && r.resolve)) out.push(r.id + ': an unknown rule needs bound, plan and resolve');
    if (r.status === 'assumed' && !r.resolve) out.push(r.id + ': an assumed rule needs resolve');
  }
  return out;
}
