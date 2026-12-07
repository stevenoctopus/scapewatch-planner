# Scapewatch mechanics (from client rules module `y`, game build 1ee9461a1122)

## Levels / XP
- Max level 99 = 50,000,000 XP (XP_AT_MAX_LEVEL). Extended to 120 (400M XP) for slay, delve, fortify, luck, alms. Hard cap 500M.
- Life starts at level 10 (4,385 XP). Total level max 3075.
- TIER_LEVELS (activity tiers 0..12): 1,10,20,30,40,50,60,70,80,90,99,99,99.

## Skilling actions
- Success XP for an activity: floor(baseXP * 2^(tier/2)) (activitySuccessXP(e,t)); fail XP = max(1, floor(e*0.1)) of base.
- Base action duration = 10 - (level-1)*0.01 s.
- Final duration = max(2, base - 0.1*durationSources - toolReduction - other) (actionDurationFinal). MAX_DURATION_REDUCTION_SOURCES 8.
  Tool duration reductions by tier: [.1,.1,.2,.3,.4]; chaos tool .6; dtool/lucky/qtool .1 (dtool 2 or shiny lucky .1 at index1).
  Overflow beyond the 2s floor converts: +3% double gather per excess sec, +1.5% material save per sec.
- Vigor action reduction: (vigorLevel+1)*0.005 s.
- Success rate % = min(100, 70 + (level - activityLevel) + successSources). Overflow above 100 → 0.05 s faster per %.
- Double gather 1%/source, max 85%. Material save 0.5%/source, max 55%.
- Banking deposit/withdraw durations are 0 (only walking to the bank costs time). Inventory 28 slots, satchel +4 each.
- Movement speed px/s = 10 + (vigor+1)*(0.1 + 0.0005*vigor); multiplied by (1 + potion + telescope + gauntlet + beacon + compass + talent + collector + ancient + globe + questCape).
- Vigor XP: 1 per 500 px walked (VIGOR_XP_PER_PIXELS).

## Task rolls / points
- Lever multiplier 1.25^points; points -5..+5 (processing min -3). Activity/node weight = 10*1.25^points.
- Quantity: base + 10*qtyPoints (min 10), then uniform 50%-150%. Defaults: gather 60, process 40, slay 40. Discover is category 'processing' in the game's skills.json, so its tasks default to DEFAULT_PROCESS_QUANTITY 40 (the simulator's task size; Discover is not in the rules' PROCESS_SKILLS list, which also sets the material-save chance, so only the size is taken from the category).
- Credits: total skill credits start 200 (+1 per level up); individual skill credits start 10 (+1 per task completed in that skill).
  Cost to reach position p: total pool 25*(2^|p|-1); individual 5*(2^|p|-1) (per-step 25*2^(p-1) / 5*2^(p-1)).
- Reroll: 5 credits (slay 10); +1 reroll credit per completed task. Start 200 reroll credits.
- Thank You reward (client constants THANKS_REWARD_COOLDOWN_MS 720*60*1e3, THANKS_REWARD_ALMS_XP 1e3, THANKS_REWARD_GOLD 1e3, THANKS_REWARD_REROLL_CREDITS 10): every 12 h, a flat 1,000 Alms XP (no XP bonus), 1,000 gold and 10 reroll credits. The app claims it when ready (app/rewards.js); the simulator claims it every 12 h of sim time, the first after `ctx.thanksInHours` (hours until the next claim is ready, 0 = now; default 12; the app's `thanksIn`). Claims between two simulator events are applied together in closed form; a claim is its own event only when its Alms XP takes Alms past a level, cape, goal or the 500M cap.
- Queue rows: 5 base, +1 per 500 total level up to 3000 (TASK_QUEUE_LEVEL_STEP/CAP), max 12 (+ quest unlock rows). Slay queue 4.
- 4th option unlock: 20% chance per new row. Lucky stamp/bounty seal (x2)/master's writ: once per day each (quest unlocks).
- Lucky task chance = 0.5% + 0.2%/luck lever + 0.05%/unlock + 0.01%/level (+0.01% at 99), cap 5% (slay 3%, lever ignored). Lucky task = 2x task XP.
  Lucky task (tips.json: "Every rolled task has a small chance to be Lucky: 2x XP, 2x rewards, and no failed actions. XP from a Lucky task also grants Luck XP."):
  no failed actions, 2x XP, 2x rewards, and since changelog v0.9.87 (Sep 14 2026) no double speed ("Lucky tasks no longer run at double speed. They still give 2x XP, 2x rewards and no failed actions"):
  a lucky action makes the progress of a successful normal action (gather 1 + double gather, process 1). The client's ETA display (_estimateProgressPerCooldown, _projectTask) still counts 2 × (1 + double): stale display code. (Ruling V, pending owner confirmation.)
  Luck XP from a lucky task = the task's full (doubled) XP (changelog v0.8.7: each action floats "both the skill XP and the mirrored Luck XP").
  Lucky slay task: 2x Slay XP and 2x XP in the training focus, Luck XP equal to both doubled amounts (changelog v0.9.0: "Lucky slay tasks now grant Luck XP equal to both the doubled chosen-skill XP per hit and the doubled slay XP per kill"; tooltip "2x slay XP, 2x combat XP for your training focus, +Luck XP equal to both").
  A skill at the 500M cap gains no XP of its own, but its lucky tasks still pay Luck XP (from the task's XP as if uncapped).
  Unlock count (_getLuckUnlockCount): Lucky Charm + Enchanted Lantern t1-5, d1, d2, q1 (1 each), their lucky/shiny-lucky versions (2 each), Luck pet + all-skills pet (+shinies), Luck cape + trim, max cape + trim = 32 max.
  On top of the cap: novice and expert Lucky Protractor +0.1% each when enabled (adept adds none), +0.05% per telescope, +0.5% per lucky/shiny-lucky tool of the task's skill (non-combat skills only).
- Quantity milestones every 100: bonus gather 6 / process 6 / slay 3 (meaning TBD).
- Max active quests 5.

## Combat core
- SKILL_MULT 2. buildScore = floor(2*(level+boost)*spiritModifier) + equipmentBonus.
- Spirit modifier = 1 + min(0.4, 0.1 + sources) when spirit active (SPIRIT_BASE_MODIFIER 1.1, +0.025/source, max 1.3); drains 2/attack, 1/hit taken; regen on kill max(3+x, floor(maxSpirit*(10%+x))).
- Hit chance = clamp(0.6 + 0.003*(attackScore - defenseScore), 0.1, 1); overflow above 1 (cap 0.5) used elsewhere.
- Max hit (no str bonus) = 2 + floor(level/5); with strength bonus t: max(1, floor((e*(t+64)+320)/640)).
- Damage reduction = min(75%, floor(armour/10)/100). Final damage = max(1, ceil(dmg*(1-red))).
- Attack interval = weaponSpeed * (1 - min(0.5, (vigor+1)*0.0025)).
- Crit: 5% + 0.2%/source; crit dmg 120% + 0.25%/source. Mob crit: 5% + 0.2%/slay level of mob? (MOB_CRIT_*_PER_SLAY_LEVEL).
- Combat XP: chosen style 0.5x, life 0.2x, secondary 0.2x (multipliers on damage?) — confirm.
- Raid Delve XP tier mult: feeble .5, dire .75, savage 1, fell 1.25, ancient 1.5, chaos apex 1.75; completion XP 100..500.
- Combat potions: +2(t+1) acc/str for style; attacks per potion: tier<=3 100, <=7 50, <=10 25. Defensive potions boost dodge/defend.
- Food auto-eat at 75% HP, cooldown 5s, max waste 25%. Passive regen 1 HP & 1 spirit (per tick?).
- Movement potions: swift +15% (5s?), fleet +30%, haste +50% (durations 5000/3000/1500 — units TBD).
- Gem combat XP: feeble 1k, dire 10k, savage 25k, fell 50k, ancient 100k, chaos 200k, god 1M.

## Alms (gold → XP 1:1) tiers
- Arrow saver +5% at alms 5,15,40,65,80; missile saver 10,20,45,70,85; food saver +2% at 10,35,45,55,80;
  potion efficiency +20% at 20,40,65,95,105,115 (max +120%); QUEST XP bonus +25% at alms 25,50,75,100 (max +100%).
- Tool XP bonuses: skilling tools [.5,1,1.5,2,2.5]%, combat tools [1..5]%, lantern [.5..2.5]%.

## Misc
- Pet chance per action = xp/1e7; shiny 20% of pets. All-skills pet xp/1e8 (shiny /5e8).
- Treasure scroll step chance (Discover level) = 2% + (lvl-1)/98*8%; scroll steps = ceil((tier+1)/2); chest XP (tier+1)*250. See "Simulator: Treasure Scrolls and chests" below.
- Barter cost discount 0.8 - (lvl-1)*0.4/98.

## More from rules module
- XP tables: level 99 = 50M XP (big!). Pets: chance per action = xp/1e7.
- Credits cost to set a lever at position p: total pool 25*(2^|p|-1), individual pool 5*(2^|p|-1). (both pools? see weights UI)
- Tools: skilling tool XP bonus by tier [.5,1,1.5,2,2.5]%, combat-skill & fortify tools [1..5]%, lantern (all skills) [.5..2.5]%;
  chaos tool = last + step. Medallion XP [.25..1.25]%. Cape pet XP .25%/.5%.
- Telescopes (relic): 11 tiers, 1/100 drop, shiny 1/5; per telescope +0.25% XP (shiny .5%), +1% quest chance, +0.05% luck, +0.5% move (shiny 1%).
- Relics (novice/adept/expert = 1/100,1/500,1/1000 drops): auto-pick rules (luck task, quest task, closest skilling, closest slay,
  highest tier, highest qty, has materials) with 50/75/100% chance — AUTOPICK CAN OVERRIDE OUR PICKS; respect relicToggles/priority order.
  Questing sextant passive +2.5% quest-task chance per variant; protractor +0.1% luck chance per variant.
- Chest: dtool one-in 300-20t (or 1500-100t), unlock one-in 100+50t; gear one-in table [150..15000]; plunder gauntlet one-in.
- Almanacs (farm/brew): t1 one-in 4000-300*tier, t2 20000-1500*tier; each adds +1 to lever multiplier exponent count for that skill's activity rolls.
- Ancient/Chaos shards 1/10000 each (6 / 12), +1% move & +1% combat XP each; slate: +5% move, all XP, combat XP, slay XP, respawn -1s, etc.
- Alms path rewards (lamps, crystals=teleports, chests) every 5 levels; respawn reduction -1s at alms 30/60/90/120; luck-gated XP boost +1..5% at luck 25..120.
- Teleport crystals (faulty/stable/perfect) skip walking for distances above 15000/12000/10000 px.
- Combat: base mob respawn 8s; off-slay-task respawn x2. Slay corruption 1% (chaos x2), corruptor idol +1%/each.
- CHAOS_LEVER_MULT 2 (chaos master doubles lever exponent?). Server tick 200ms.
- Raids: wave respawn base 10s (min 3); rare one-in feeble 100, dire 200, savage 400, fell 800, ancient 1600. Delve XP tier mult & completion XP.
  Loot qty +25% per milestone at 10..120 kc? (RAID_LOOT_QTY_MILESTONES).
- Fortress (gauntlet): 5 roles (fish/cook→health, mine/smith→melee, forage/craft→range, invoke/imbue→magic, farm/brew→defense).
  First wave after 120s, then every 20s. Deposit value = round(2*1.35^tier) per processed item (raw /3).
  Wave HP = round(32*w*1.039^w*1.55^min(5,sec)*1.06^max(0,sec-5)) (late growth 1.022 after w100); attack round(w*1.06^w); def 1.5w. Spike every 20 waves.
  Fortify XP: base 1 + 0.36/wave (fail 25%), completion XP = waves^2. Milestones: +0.25%*(tier+1) all XP & move; ledger -0.1s action.
  Rare drop base 2.381e-5 per wave clear (beacons: +0.25% XP and haste -0.05s*(t+1) / swift move +0.5%*(t+1) / bounty / thrift; satchel +4 slots).
- Potions: finishing recipe = unf potion + raw/processed tier material; XP 16..522.
- Specials armory: owning special items gives crit chance/damage.
- Gems give flat combat XP (feeble 1k .. god 1M).

## Client state / aggregation (module d, CombatMath, RaidTreeEffects)
- XP table: L10 4,385; L20 16,969; L50 387,574; L70 2.83M; L90 20.5M; L92 ~25M (half of 99); L99 50M; L120 400M.
- Skills (30): life spirit strike heft sight draw focus surge dodge defend | rollable skilling: fish cook mine smith forage craft invoke imbue farm brew plunder barter bard discover vigor | slay luck alms delve fortify.
- Activity successXP grows ~x1.41 per tier (data: 9,13,18,25,36,51,73…).
- Skill XP bonus (getSkillXpBonus) = sum of: tools for that skill/all_skills (toolXPBonus), pet/cape .25%/.5% (+allSkills pet, max cape), luck+alms both >= 25/50/75/100/120 → +1..5%,
  medallions, compasses (+0.25% each), telescopes, Fortress milestones (banners+ledgers: (tier+1)*0.25% each), beacons (+0.25% each),
  COLLECTOR = (collectionsCount/collectionsTotal) * 10%, combat skills: glyphs+tablets (tier+1)*0.25% each,
  raid trees: globalXpPct + (combat/slay/delve/fortify/skilling)XpPct. Holiday boost.
- Duration reduction "sources" (max 8, 0.1 s each) = pets/capes for skill + allSkills pet + max capes. Tool duration reduction separate.
- Flat duration reduction = ledgers*0.1 + haste beacons + collector*1s + vigor (lvl+1)*0.005 + talent actionTimeSec (Momentum).
- Success sources = duration sources + tool count + Fortress milestone count + 'sure' beacons + collector*10 + talent successPct.
- Double gather (gather skills) = (sources + tools + milestones + bounty beacons)*1% + talent + collector*10%; process skills material save 0.5%/source.
- Gathering progress per action = success * (1+doubleGather); lucky tasks: no fails (1 + doubleGather per action, no double speed since v0.9.87), 2x XP & rewards, the task's full doubled XP also to Luck.
- Combat bonus levels (getCombatBonus) per combat skill = pets/capes + allSkills + delve pet/cape + tools (chaos tool 2) + Battle Prowess effLevel.
- CombatMath (shared with server): A = floor(2*(acc+bonus)*spiritMod)+equipAcc; S = same for str; D = dodge score (+style def bonus);
  defend score → reduction = min(75%, floor(score/10)/100). maxHit = 2 + floor(S/5) + Onslaught + globe. hit = clamp(.6 + .003(A-D), .1, 1);
  overflow above 1 raises min-hit floor = floor(overflow*maxHit) + Cleave. Interval = weaponSpeed*(1-min(.5,(vigor+1)*.0025))*(1-Swiftness%).
  Crit 5%+0.2%/source (+Precision, collector, slates, specials) at 120%+0.25%/source. Spirit active = x1.1 (+0.025 per spirit cape/pet) on scores.
  Ammo missing → scores halved. Mob crit from its slayLevel.
- Kill time = mobHP(life*2) / DPS; kills/hr = 3600/(ttk + respawn), respawn = max(2, 8 - alms tiers - slates) on task (x2 off task).
- Combat XP per kill: chosen skill (acc or str toggle) 0.5*mobHP, Life 0.2*mobHP, secondary (dodge if acc / defend if str) 0.2*mobHP,
  + spiritXPOnKill + slayXPOnKill from mob data. Spirit drains 2/attack +1/hit taken; regen on kill.
- Raid tree points = skill level (Delve tree uses Delve level, Fortify tree uses Fortify level); nodes have prereqs and requiresLevel. refund_talent costs 3 credits?(TALENT_REFUND_CREDIT_COST).
- Diary (per bank): steps 'skill:<skill>:<activity>' and 'combat:<mob>' at that bank's nodes; tier = completion 20/40/60/80/100% → 1..5;
  reward = free location (node) weight ±tier for nodes of that bank (no credit cost up to tier).
- Points: skill levers cost TOTAL credits 25*(2^|p|-1); activity weight/qty and node levers cost that skill's INDIVIDUAL credits 5*(2^|p|-1);
  lowering a lever REFUNDS the difference → re-spec is free. Messages: set_skill_lever{skillId,newValue}, set_activity_lever{skillId,activityId,leverType:'weight'|'quantity',newValue}, set_node_lever{skillId,nodeId,newValue}.
- Quest roll: 'quests' skill weight competes with skills; when chosen, picks a random viable quest-step location, then rolls skill/activity/quantity there by normal weights.
  Questing sextant/telescopes add flat % to quest roll.
- Task automaters (relics): when a new row rolls, in priority order each enabled kind has 50/75/100% to auto-select (luck task, quest task, closest skilling/slay, highest tier, highest qty, has materials). Our planner should read/align with these (toggle via set_relic_toggle / set_priority_tool_order).
- Raids: lobby-based (raid_create_lobby/raid_start); can add clones; difficulties need slay & delve levels (dire 30 … ancient 90; chaos 20).
- Fortress: roles feed army stats; Defense adds 1.5x shield to all lanes. Banner tier icons by minimum role level.
- Equipment crafting is a separate action (craft_equipment) with XP = recipe xpPerCraft; whetstones need blueprints + alms level.
- Potions are finished with potion_finish (unf + tier material); drink_potion; use_lamp; open_chest; alms_donate (gold → alms XP 1:1).

## Verified against live data
- Action duration formula reproduced a real Brew action exactly: 9.91 base − 0.09 vigor (lvl 17) − 0.0308 collector (73/2368) = 9.789172297 s.
- XP per success: base successXP × (1 + bonus); the game shows integer XP and keeps the fraction in `xpRemainder`.
- Scrap: processing without real inputs uses Scrap (always available, half XP, produces scrap items). Barter uses scrap coins when gold runs out (half XP).


## Collection log (verified against game build bb1d2538, 6 Dec 2026)
- Full per-entry list (source, rate, requirements for all 2,368 entries): `docs/collection-log/collection-log-catalog.json`.
- 2,368 entries = monsters 819 (feeble 138, dire 124, savage 141, fell 118, ancient 121, chaos 177; one entry per monster per rare drop, common loot not included) + gathering/processing 175 + creating 427 + chest drops 56 + chest D1/D2 tools 62 + plunder gauntlets 11 + relics/telescopes 43 + Alms Path 24 + quest unlocks 41 + almanacs 4 + dungeons 5 × 18 + Chaos Dungeon 140 + Fortress 90 + quests 200 + pets 62 + capes 62 + lucky tools 62. Holiday pets are shown but not counted.
- Capes: skill cape at 50M XP; trimmed cape at 100M XP, except Slay/Delve/Fortify/Luck/Alms where it needs level 120 (400M XP) (trimmedCapeEarned). So the log needs 100M XP in 25 skills and 400M in those five.
- Pets: chance per action = XP ÷ 10M, 20% of drops shiny; all-skills pet XP ÷ 100M (shiny ÷ 500M). Lucky tools XP ÷ 1M (changelog v0.9.56 "Lucky tool drop rate is now 1 in 1,000,000 XP per skill", client LUCKY_TOOL_XP_DIVISOR 1e6), 1 drop in 5 shiny (v0.9.46 "plus 1/5 shiny on a successful drop"), so a shiny skill lucky tool is XP ÷ 5M; lantern ÷ 10M (shiny ÷ 50M).
- Chests: each unlock 1 in (100 + 50 × tier) per loot roll; D1 tool 1 in (300 − 20 × tier), D2 1 in (1,500 − 100 × tier); loot rolls per chest = ceil((tier + 1) / 2). A treasure chest comes only from completing a Treasure Scroll (game client: "Jar of Dirt from Discover actions; a chest when you complete a Treasure Scroll"), not from each Discover action, and the planner's task valuation does not count chest slots or D tools per Discover action. Since Task 7f the simulator prices the chest section from a Treasure Scroll model (below); the app's log-cost and end-goal rows still show chests as not counted.
- Thief's Gauntlets are hands-slot equipment (attack + strength for all styles, tier 0-10); T10 is a material for Phantom Gauntlets. Drop: 1 in 500 (T0), 1 in 1,000 × tier per successful Plunder action. Dungeon rares: one roll per run at 1 in 100/200/400/800/1,600. Chaos monsters need Slay 100.
- Quest XP bonus: +25% at Alms 25/50/75/100 (QUEST_XP_BONUS_TIERS).

- Teleport charges: no off switch in the client (the potions-panel checkbox only filters the list); a charge fires on any trip past its tier's threshold, highest tier first. Planner price of a charge = average saving over all far trips on the map (T2 about 14,800 px, T1 about 6,900 px, T3 about 14,200 px).

## Raids and the Fortress: what the client holds (build bb1d2538) and what it doesn't
- Dungeons (raids.json): waves, then a corrupted wave (stats ×1.25, centre ×1.5), then a boss wave (boss = tier BOSS_LIFE_MULT × HP, never corrupted, swings three times per attack, first swing always crits; escort corrupted). Rares: one roll per finished run. Commons scaled by damage share, halved if dead. Dire/Savage/Fell/Ancient need Delve 30/50/70/90; Chaos needs Slay 20 and Delve 20.
- Chaos Dungeon: endless, waves built on the server (RaidSystem._applyChaosWaveOp, not in the client). Feeble waves 1-20, each later tier 20 waves, corruption stacks past wave 100. Tablets = reach waves 20…140, glyphs = reach them within 240/520/800/1080/1360/1656/1968 s. Specials: one roll per kill, chance rising with depth, bands T1 from wave 1, new band every 20 waves, C6 at 101, C7 tools at 121. Chaos components from wave 101, God Gem and God components from 121, at 1/5 of the band rate. Rates are only sent live (rareOdds in raid_contrib_update); the planner records them.
- Fortress (GauntletSystem on the server): constants and tooltips give the whole fight. Stats start at 10; deposit = round(2 × 1.35^tier) per processed item; first wave 120 s, then every 20 s; a round every 1.5 s; army damage = (melee + range + magic) × (1 − def/(def + 600)); each enemy lane blocked by shield/(shield + 600), shield = defense × 1.5 + lane force; run ends at 0 health or when three waves are stacked and the next lands. Banners at waves 20…140; Ledgers at 800/2,850/6,050/17,000/31,750/53,250/85,000 of your own deposits in one run. Rares: one roll per cleared wave (5 Beacons + Satchel per band), needs over 5% of the deposits. Commons: every 20 waves one roll from the next dungeon tier's table.
- Fortify XP: (1 + 0.36 × wave) per action, a quarter on a fail, paid when a bag is turned in; finishing pays deepest wave². Changelog: a full team reaches about wave 147.
- Not in the client, measured from three live runs on 7 Dec 2026 (every gauntlet_* message plus action_start/action_result):
  - Action time inside the Fortress = normal action time ÷ 10 (GAUNTLET_HASTE = 10): brew 0.97127 s vs 9.7127 s. Gathering fails at the normal success chance; a failed process destroys the item; the bag holds `bagSlots` (28).
  - One bag is one trip: base → gather spot ≈ 257 steps → gather the bag → process spot ≈ 103 steps → process it → base ≈ 257 steps → deposit. Same distances for every role. Steps/sec come from the lobby (`move.steps`): base 10 for you, 9 for a clone, × (1 + move bonus); clones otherwise act at your speed. Walking is about half of each trip at low levels.
  - Both hits are rounded: army hit = round((melee+range+magic)·(1 − def/(def+600))), enemy hit = round(Σ lanes). The first round comes 1.5 s after a wave lands on an empty field; the wave hits back in every round, the killing one included. Health deposits heal the army.
  - The wave's attack is split over the lanes unevenly at random by the server (w6 4/3/2, w12 6/7/11; each lane rounded); `gauntlet_wave_start` sends the split. Wave health and defense match the formulas exactly.
  - Rare odds per cleared wave = 0.0002381 × waves into the band (T1 waves 1–11 shown live as 0.02 … 0.24%). The game says they rise to a maximum and then stay; GAUNTLET_RARE_CAP_L = 64 puts that at 64 waves (1.52%) — to confirm from a deeper run, A hit rolls only among the band's items you are missing (Steven, from play), so a band of 11 takes exactly 11 hits.
  - Only Fortify XP is paid (no gather/process XP). Each of your actions earns 1 + 0.36 × max(1, wave showing) (a quarter on a fail), paid when you deposit; what you carry is paid at the end of the run, plus waves cleared². Checked on recorded bags (68 vs 67.3, 115 vs 113.5, 217 vs 212.6) and a whole run (986 = 3 bags + 586 at the end; model 1,005 for the same party).
  - Switching role mid-run (`gauntlet_switch_role {role}`) moves only you; the clone in that role stays, so two can share a stat. What you carry is deposited first.
  - A lost run starts over on its own until the host leaves (`raid_leave_at_end` / `raid_leave`). Raids stop the task queue.
  - Party messages: raid_create_lobby {kind:'gauntlet'}, raid_add_clone {}, raid_set_role {role}, raid_set_clone_role {slotId, role}, raid_remove_clone {slotId}, raid_start {}.
- Server messages: gauntlet_start, gauntlet_update (armyStats, players[].deposits, rareOdds[{tier,pct,active,capped}]), gauntlet_deposit, gauntlet_wave_start, gauntlet_wave_clear, gauntlet_ended (wavesSurvived, bestWave, timeMs, reason), raid_run_complete, chaos_run_complete.
- No public wiki or data dump has these numbers (searched 6 Dec 2026); the client is the only source.

## Collector bonus and the finished account
- Collector (collectionsCount / collectionsTotal), linear up to: +10% XP, +10% move speed, -1 s per action, +10% success, +10% double gather, +10% material save, plus crit. So every log entry is a small permanent upgrade; the planner values a new entry at the hours its share saves over the rest of the game (about 0.5 h each on 6 Dec 2026), plus its farm-later cost when it is a chance drop.
- Finished account = every item with an unlockType owned, every pet and shiny, every cape and trim, both raid trees full (120 nodes, 120 points at level 120), collector full. Fortify tree totals: -1 s action time, +7% success, +18% double gather, +6.75% material save, +5% skilling XP, +13.25% global XP, +7% move. Delve tree: +15 effective levels, +14.5% crit chance, +33% crit damage, +5% attack speed, +10% combat/Slay/Delve/global XP.
- Planner projection: a skill's rate moves from today's account to the finished account in step with that skill's progress to its XP goal (combat: by level band). End-of-game farming (Alms gold, Luck, pets) uses the finished account.

## Simulator: tracks (src/core/sim/rates.js)
- Skilling (Ruling AC, Task 7g2): one track per activity tier the account can do now, `skill:<skill>:t<tier>` (unlocked at its level, success chance > 0; within a tier, the activity with the most XP per hour at your level, valuation.bestActivityAt's rule; activities with no tier are tier 0). Each carries that tier's own task figures (skilling.taskRates, normal and lucky mixed: XP, Luck XP, successful actions, tasks per hour; gold for Plunder and Bard from the measured gold per action of that tier, `<skill>:<tier>`, else 0 with a `<skill>:<tier>: record gold per action` note) and rolls its tier's drops: the telescopes of its tier, Barter's almanacs at its tier's odds, Plunder's Thief's Gauntlets of its tier, Bard's Treasure Scroll tiers 0..min(10, tier + 1), Discover's scroll steps at its own successful actions, the task automaters per task, and the pets and tools by XP. In the game you can take a lower-tier task, so the split may put time on a lower tier when a tier-matched requirement (a telescope, an almanac, a gauntlet, a scroll tier) or a per-task one (the automaters: a lower tier's faster actions complete more tasks per hour) needs it. A skill with no activity data or no tier unlocked has one unknown track, `skill:<skill>`. Train and farm detours, and the lucky stamp, take the best tier track (the most XP, Luck XP, gold or drops per hour); a train or farm detour moves to a higher tier as levels unlock it (one timeline entry each).
- Performance (exact): each split leaves out the tier tracks strictly dominated by another tier of the same skill in every row of its LP (a still-needed goal, Luck or gold requirement, a still-needed log entry, or a chest supply pool): B pays more than A in every row where A pays anything. No optimal split gives such a tier hours (its hours could be replaced by fewer hours of the other), so the optimum, its canonical split and the finish are unchanged (pinned bit for bit against `opts.noPrune`).
- Combat: a fight pays XP to the XP toggle's chosen skill (accuracy: Strike / Sight / Focus; strength: Heft / Draw / Surge), Life, the secondary (accuracy: Dodge; strength: Defend), Spirit and Slay (combat.js `fight`). So there are six combat tracks, `combat:<melee|range|magic>:<accuracy|strength>`, each the best safe fight for that family and toggle (over the family's loadouts and the monsters your Slay level allows, by total XP per hour), and the split can train every combat skill a family has (Task 7d). A family and toggle with no safe fight is unknown: `combat:<family>:<toggle>: no safe fight at your Slay level and gear`.
- Monster fights (Ruling Z): a farm on a monster rare may fight that monster even when it is no track's best fight: `fight:<taskId>`, built on demand, the monster's safe fight with the most kills per hour over its loadouts and toggles (ties: more XP per hour), on slay tasks (corruption, lucky slay) like the combat tracks. It needs the monster's Slay level; below it the rare is unreachable for now (`… no known track drops it (fight:<id>: needs Slay N)`), and the plan search's train detours on Slay (its candidate levels include every encounter's Slay requirement) can unlock it. Since Task 7e it is a candidate of the time split too, for every monster that drops a priced rare you still lack (Ruling AA), as well as of farm detours and the backstop auto-farm.
- XP rolls (Ruling X): every XP gain rolls the pets and lucky tools of its skill and of all skills, XP lumps included: the Alms XP of donated gold and of Thank You claims, log-entry Luck XP and the lucky stamp. Only lamps and quest rewards (not modelled) don't roll (Ruling K, narrowed). Donations and Thank You claims are Alms's only XP, and the Alms pet exists, so they must roll. Gold is donated when Alms is a goal or the collection log is required.

## Simulator: when the run is done (src/core/sim/simulate.js)
- With the collection log required (the default goals, or `ctx.log`), the finish is the first time every skill goal is met AND every priced log entry the account lacks is owned (chance ≥ 0.5; for a missing-only group, the j-th item once P(Poisson(Λ) ≥ j) ≥ 0.5). Priced entries (`drops.pricedLogKeys`): pets and shiny pets, the all-skills pet, lucky tools, monster rares (of slay-task monsters), tiered-dungeon rares, Thief's Gauntlets, the Fortress entries when the Fortress run model is on, and (Task 7f) the chest section: each tier's chest unlocks, the extender and reducer families, the D1/D2 tools, the first chest of each tier, the first Treasure Scroll of each tier and Barding Notes, and (Task 7g) the Barter almanacs, the task automaters (relics) and the telescopes (each only when the game data has the item). None gate once the log is full.
- Unpriced sections (Chaos, quests, firsts; the Fortress without a lobby record) block as before: `finishHours` is null, they are listed in `blocking` and `excluded`, and `partialFinishHours` is when everything priced (the skill goals and the priced entries) is done.
- The priced entries are requirements of the time split, next to the skill goals (Ruling AA, Task 7e): "we should be getting collection log along the way, not goal XP first and then collection log slots". An entry's chance intensity Λ (expected drops) grows linearly with each track's hours, as XP does, so the split's LP (`allocate.js`: minimise the total hours so every requirement is met) gets one row per entry, Σ hours × Λ per hour ≥ ln 2 − Λ now (owned at chance ≥ 0.5), and one row per missing-only group, Λ_group ≥ poissonMedian(its missing items) − Λ_group now. The candidate tracks are the known tracks plus `fight:<taskId>` of every monster that drops a priced rare you lack. So time goes where it serves the most requirements at once (a fight that pays Slay XP and drops a rare; a skill whose Luck XP and pet both count), and the finish is when the split's last requirement is met. The split is re-solved where the rates move (levels, entries, dailies), as for XP. Lumps are not anticipated: the split sees the Λ the Thank You claims, log-entry Luck XP and lucky stamps have rolled so far, as it sees their XP. Pets of a skill whose XP goal is above the pet's ln 2 × 10M (or ln 2 × 50M for a shiny) cost nothing extra: the goal row dominates. The split is myopic about rates that rise with levels (it doesn't value levelling Vigor early); the plan search's train detours are what fix such orders.
- The auto-farm is the backstop only: once the skill goals are met and the split serves none of the entries left, it takes them one at a time as farm detours (`auto:<key>`), fewest expected hours first. Those are entries certain at once (Fortress Banners and Ledgers the run reaches: no time) and entries only the Thank You claims roll (the Alms pets with no gold to donate), which are waited for on the first known track in id order with `wait: true` on the timeline entries (policy farms too). XP, levels, capes, Luck XP, the lucky stamp and Thank You claims go on as usual. A policy farm or train detour running or coming due takes all the time; the split (or the backstop) resumes after it.
- An entry no known track drops when everything else is done (e.g. the pets of a combat skill whose family has no safe fight with your gear; a monster rare above your Slay level, with the reason) is listed as `log <key>: no known track drops it` in `blocking` and `excluded`; a Fortress entry is named by its requirement instead.

## Simulator: Treasure Scrolls and chests (src/core/sim/scrolls.js, Task 7f)
- Client rules (play.scapewatch.com bundle and /shared/data, build bb1d2538): Bard "Roll treasure scrolls. Pairs with Discover."; Discover "Each action can complete a random step on one of your treasure scrolls."; "Treasure scrolls complete steps when you pass near the target location while travelling."; "Finish every step on a scroll and it becomes a treasure chest of the same tier, delivered to your bank. Open it for loot and a pile of Discover XP."
- Bard loot, one roll per successful Bard action (a lucky action twice: 2x rewards): gold 195, raw scraps 60, misc 30, nothing 12 (297 in all) and weight 1 for each scroll tier 0..min(10, activity tier + 1). So a scroll of tier j drops at 1 / (297 + min(10, t + 1) + 1) per success. (The app's gold estimate, `app/knowledge.js` `goldPerSuccess`, uses the same share, `scrolls.js` `bardGoldChance`; the simulator uses measured gold per action.)
- Discover: a step at scrollStepChance(Discover level) = .02 + (min(99, lv) − 1)/98 × .08 per successful action. A lucky Discover action rolls it once (a step is not loot; the client does not say it doubles).
- A scroll of tier t has ceil((t+1)/2) steps. At most 1 + (Discover tools owned) scrolls are held per tier; what happens to a drop at the limit is not in the client: the model reads it as lost.
- A chest of tier t: (t+1) × 250 Discover XP and ceil((t+1)/2) loot rolls (Potions of Discovery add 0/1/2 rolls: potions are not modelled). Per roll: the tier's Enchanted Compass, Coin Purse, Looter's Sack and Wayfarer Wrap at 1 in 100 + 50t each; on even tiers the extender and reducer of key t1, t2, t3, t4, t5, c (tier t/2) at 1 in 300 − 20t, "a hit fills the family from its lowest unowned tier. This tier needs a T(2k)+ chest"; a D1 tool at 1 in 300 − 20t and a D2 tool at 1 in 1,500 − 100t, "a hit grants a random unowned D tool (lantern at half weight)". Chest gear is not a log entry.
- The model is an LP flow over expected rates (the same expectation-level treatment as Λ), and the chest part of it is a relaxation of the scroll queue, not its long-run expected value: the LP chooses which tiers Discover's steps go to, while the client lands a step on "a random step on one of your treasure scrolls". Optimistic when steps are scarce (Bard at high tiers keeps every tier's held stock full, so only a share of the steps reaches a wanted tier: up to ~11× fewer for a single tier), pessimistic when scrolls are scarce (the lex-min split makes only the chests the requirements need). An `unmodelled:` note says so whenever a split makes chests. Each split's LP (`allocate.js`) gets a production column per scroll tier, c_t ≥ 0 chests: c_t ≤ the tier-t scrolls the Bard track makes in the stretch, Σ_t ceil((t+1)/2) c_t ≤ the steps the Discover track makes, and each chest adds its Discover XP to the Discover row and its loot's Λ to the log rows. The LP picks the chest mix (Bard makes every tier up to its top at the same rate, so the lower tiers' scrolls come free with the top ones and only cost Discover steps). Production is exactly what the requirements need (the canonical tie-break makes the fewest chests, by tier), never more.
- Log entries: the first chest of a tier is a single entry at Λ = chests of that tier made; each unlock a single entry at rolls/(100 + 50t) per chest; D1 and D2 are missing-only groups (a hit gives one you lack), the lantern last in their order; the extender and reducer families are sequential: only the family's lowest missing item is open, served by even-tier chests of tier ≥ 2 × its index, and the next opens when it lands. Each stage is a true first hit, so its 0.5 crossing is exact; adding the stages' medians is a little early next to the median of their sum. The first Treasure Scroll of each tier is a Bard drop (Λ = scrolls of that tier made); Barding Notes come with the first Bard action.
- Not modelled, each an `unmodelled:` note in `unknown` when chests are made (the client is silent): a scroll dropped at the holding limit is lost; a lucky Discover action rolls the step chance once (Plunder's per-action side roll is doubled by a lucky action, but a step is not a reward); no XP bonus on chest-opening Discover XP; extender/reducer stage medians are added (slightly early; only when a chest serves a family). Also: steps completed by passing a scroll's node while travelling (the server picks the nodes; `unmodelled:` note when chests are made), which only makes chests come sooner; potions.
- Chest keys are never farm detours (no single track drops them); with no Discover track or no Bard track making the tier, a chest entry is unreachable (`log <key>: no known track drops it`).

## Simulator: almanacs, task automaters and telescopes (src/core/sim/taskDrops.js, Task 7g)
- Client rules (bundle build bb1d2538 and the changelog). Almanacs: ALMANAC_SKILLS farm, brew; item `farmers_almanac_t<line>` / `brewers_almanac_t<line>`; ALMANAC_LINES line 1 one-in 4000 − 300 × tier, line 2 20000 − 1500 × tier (activity tier 0..10): "From Barter actions, tier-matched: T1 line 1/4000 (T0) to 1/1000 (T10), T2 line 1/20000 to 1/5000 per successful action. A hit grants a random unowned almanac of its line". Task automaters (RELIC_KINDS): lucky_protractor, questing_sextant, altimeter, bulk_loupe (skilling and slay tasks), skill_chronometer, material_caliper (skilling), slay_chronometer (slay); novice / adept / expert one-in 100 / 500 / 1000: "Novice rolls 1/100 from a task completion, Adept rolls 1/500 after you own Novice, Expert rolls 1/1000 after you own Adept". Telescopes: TELESCOPE_TIERS 11, one-in 100 "from a completed skilling task of the matching tier", 1 in 5 of a hit shiny (TELESCOPE_SHINY_ONE_IN 5).
- Tasks per hour come from the tracks: a skilling track's tasks completed per hour, normal and lucky mixed (3600 / ((1 − c) τ_normal + c τ_lucky), at the default task size (Discover 40 since Task 7g2; a skill with no default size would roll none: noted), at its activity tier (one track per tier, Ruling AC: a lower tier's tasks roll its own telescopes); a fight track's slay tasks per hour = kills per hour ÷ 40 (a lucky slay task takes the same kills). Dungeons and the Fortress complete no tasks (raids stop the queue).
- Model: each almanac line is a missing-only group of 2 (`group:almanac_t<line>`, farmers' first) on a Barter track at successful actions per hour (a lucky action counted twice: 2x rewards) ÷ the line's one-in at Barter's tier; each automater kind's lowest missing variant is one entry at (its applicable tasks per hour) ÷ its one-in, and the next opens when it is owned (sequential stages, as the chest extender / reducer families: only the open stage is an LP row); telescope_t<n> at matching-tier skilling tasks ÷ 100 and shiny_telescope_t<n> ÷ 500, independently (as pets). Each counts as owned by its own key (`relics:<id>`, `almanacs:<id>`) or its collection key (`log:task_completion_unlocks:<id>`, `log:barter_almanacs:<id>`).
- Client-silent (`unmodelled:` notes, once each, only when such an entry is rolled): a lucky task is one task completion, so one roll (its 2x rewards are not taken to double it); whether a shiny telescope can drop before the normal one; the "+1 Task Automater and Telescope roll per task" item / potion bonus (the simulator models neither); stage medians added (the median of their sum is a little later); tasks of a skill with no default size (none since Discover got its size 40).
- Passive effects: an owned entry is an unlock of the simulated player, so the existing rate code picks it up: protractors (novice, expert) and telescopes in the lucky chance (`rules.luckChanceFor`), telescopes in the XP bonus (`skilling.xpBonus`) and move speed (`valuation.moveBonus`). Not modelled because the simulator has no such mechanic: the questing sextant's and telescopes' quest-task chance, the almanacs' activity-weight lever, and the automaters' auto-pick.
