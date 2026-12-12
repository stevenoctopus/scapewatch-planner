# The route solver

The solver finds the fastest route to a full collection log and proves how close to the best possible it is. The
design is in the project's plan document, "ScapeWatch collection log: fastest-route plan". It is built in steps; this
page says what exists.

## Step 1: the rule model (`src/solver/rules/`)

The solver does not copy the game's rules. It runs them.

- **`gameRules.js`** loads the game's own shared modules out of the game script: `Constants` (every published number
  and formula), `CombatMath`, `EffectiveLevel`, `RaidTreeEffects` and `SpecialEffects`. It also makes copies of the
  client's state object, whose methods the game's panels call for action time, success chance, double gather, XP
  bonus and combat stats. Fill a copy with a hypothetical account and it answers as the game would for that account.
  A module that mentions the page or the network is refused instead of run.
- **`register.js`** lists the rules the client does not hold (the server decides them), each with its source and a
  status: `published`, `measured`, `steven`, `assumed` or `unknown`. An unknown rule carries two values: `bound`, the
  one that makes the game fastest, for the lower bound; and `plan`, the cautious one, for the route.
- **`fingerprint.js`** and **`fingerprints.json`** hold a short hash of every rule of the build the solver was last
  checked against. No game text is stored.

The game script is not in this repository. Tests and scripts read it from the folder in `SW_GAME_DATA`.

### When the game updates

    node scripts/rules-check.mjs            # lists the rules that changed, added or removed
    node scripts/rules-check.mjs --write    # after reading them: record the new build

`test/solver-rules.test.js` fails while the game script on file differs from the recorded build. It also runs the
game's modules against the worked examples the wiki and the Atlas publish, so a published statement the current build
no longer agrees with shows up as a failing test.

## Step 2: the collection log (`src/solver/entries/`)

Every entry of the log, and what each one requires.

- **`gameEntries.js`** lists the entries with the game's own Collections code (the panel object `gameRules.js` now
  also loads) and proves the list against the game's own counter: an account that owns nothing must count 0 in every
  section, and an account that owns exactly the listed entries must count every section complete. The list must also
  have exactly the server's `collectionsTotal` (`total.json` records it for the checked build; the app passes the live
  number).
- **`world.js`** indexes what an entry can come from (activities, recipes, encounters, raids, quests) from the game's
  data files, names the *units* a rate is per (one action, one loot roll, one chest roll, one run, one point of XP,
  …), and reads each unit's gates (levels, quests, materials) from the data.
- **`needs.js`** gives each entry its need: a level or XP threshold, or the ways it can be earned. A way names its
  unit, the chance per unit, and the registered rules it rests on. Where an unknown rule decides the chance the way
  carries both readings: `chance` for the plan and `best` for the lower bound. The Fortress and Chaos Dungeon rares
  have no fixed chance; they name their band and the registered curve.
- **`index.js`**: `collectionLog(game, data, { total })` returns the entries with their needs and refuses a log in
  which any entry has no sound source.

One set of numbers is not in the game's files and comes from the official wiki: the loot table of each activity
(`https://www.scapewatch.com/wiki/activities/<skill>/<activity>.html`). It is kept beside the game data, not in
this repository: `SW_WIKI_DATA/activities.json` (default `/mnt/project-files/data/wiki`). The simulator also reads
the wiki's loot table of each treasure chest tier from `SW_WIKI_DATA/chests.json`.

    node scripts/log-check.mjs    # builds the log; prints how entries are earned and which rest on unsettled rules

### When the game updates

`collectionLog` throws if the game's sections, counts or rates no longer agree with the list, naming the section.
Update `total.json` with the new `collectionsTotal` once the list agrees with the game's counter again, and re-read
the wiki's activity tables if activities changed.

## Step 3: the lower bound (`src/solver/lp/`, `src/solver/bound/`)

A number of hours that no way of playing can beat, proven from the rules. It is the floor the route is measured
against.

- **`lp/lp.js`** solves a linear programme and returns the row prices with the answer. `checkBound` recomputes the
  bound from those prices and the original numbers, so the reported floor does not rest on trusting the solver.
- **`bound/economy.js`** is the relaxed economy: *resources* (XP in a skill, a kind of roll, Lucky slots), *columns*
  (things the player can do, each with a cost in hours and what it makes and uses) and *needs* (what the log
  requires). A resource is **closed** when every way the game makes it is a column; only then may it hold a need up.
  A need on an open resource is left out and reported. Leaving a need out can only lower the answer, so the floor is
  valid at every stage and rises as resources are closed.
- **`bound/best.js`** gives the best the game can ever be: it runs the game's own client code on an account that
  owns everything (action time, success, double gather, XP bonus), adds what the constants say the server applies
  on top (the slates' XP), and reads the Lucky chance cap, task sizes, respawn time and corruption chance from the
  constants. `gifts` is what the game hands out once: quest XP, lamps, reroll credits.
- **`bound/ledger.js`** is the XP ledger: for every skill, every source of its XP and whether all of them are in the
  model. An open skill says what is missing.
- **`bound/model.js`** builds the economy. Columns are counted per action (a skilling cooldown, a slay clear), normal
  and Lucky, each at the shortest time and the most output the game allows. It adds level gates (the XP up to an
  activity's level must come from the activities below it), the Lucky slot limit (Lucky tasks are held to the share
  of offered tasks that can be Lucky, plus the daily tools), and compiles each entry's need: `n >= 1 / chance` rolls
  for a chance entry (the expected count, which every route must reach on average), the sum over a relic chain, one
  hit per member of a pool, the XP of a cape. A tiered dungeon run costs the waits between its waves. A run of an
  endless raid costs the time until its last wave arrives (the Fortress clock, the Chaos Dungeon's wave gap), counts
  as reaching every milestone wave on the way, and for the Fortress rares makes the sum of the wave-by-wave chance.
  Treasure scrolls are rolled by the Bard songs; a rolled scroll counts as finished (no least time for its steps is
  proven) and is one chest, opened in no time for its loot rolls and its Discover XP. Gift chests are free rolls.
  A quest costs no time of its own: it is a walk past its steps, and an action in this model has no place, so
  nothing proves the walk was not on the way anyway. What its steps ask for that the model counts is kept.
  What can go on beside anything else is added to every hour: Vigor XP from walking at the top speed (the client's
  own speed sum with every source owned), and the Spirit XP of fights off a slay task (every mob once more each best
  respawn, since no least time for such a kill is proven). A Barter panel is a column that costs no time, only the
  credits Barter and slay tasks pay; its charges and gold are not counted, which only lowers the floor.
  Damage takes fight time: no attack is stored up while a mob is away (`combat.firstAttack`), so a kill on a slay
  task adds its mob's HP at the top damage rate to the wait for the respawn, and a `fight` column is an hour of
  nothing but hitting, on a task or off it. The top rate is the game's own attack code (`CombatMath.computeAttack`)
  on the best account: the fastest weapon of a style at the Vigor cap, every attack a hit at its max hit, the crit
  chance of every crit source, and the style's best gear special read in the player's favour. A point of damage
  pays the chosen attack skill, Life, and Dodge or Defend by the kind of skill chosen (`train:<skill>` columns),
  each at its best XP bonus and doubled as on a Lucky task. That closes Life, Dodge and Defend. The six attack
  skills stay open until gems are counted.
- **`bound/game.js`** gathers all of that for the real game.
- **`bound/sampled.js`** is the sampled bound (step 4). The mean form above asks of a drop at chance p only the
  1/p rolls every route needs on average, which is weak where many drops share a source: the route must go on
  until the last of them falls. So every chance entry gets a threshold of luck, an Exp(1) number drawn before play
  starts; a check at chance q uses up -ln(1 - q) of it, and the entry is had at the check that uses it up, which is
  exactly a roll that succeeds with chance q. For the thresholds as drawn, any route needs at least the floor of
  the programme with "hazard used >= threshold" rows, and since the thresholds are independent of everything else
  that is random, the rows that hold on average still do. So the mean finish time of any route is at least the
  mean of that floor over draws. A roll that can give several things is read as checks in turn, the rarest first,
  which makes the draws independent whatever the roll does. A pool's row is drawn as one threshold per member, and
  a chain of relics as one per link. Ways counted in XP (pets, lucky tools) stay in the mean form for now, which
  holds beside any draw. The mean over draws is an estimate, so it comes with a standard error; the mean form's
  floor needs no draws and stays proven on its own.

    node scripts/bound.mjs --samples 400    # the sampled floor as well, about 0.25 s a draw

    node scripts/bound.mjs    # the floor, what holds it up, which entries it covers, and what is left out and why

The floor today (2026-12-10): **228.8 hours** for the 1,785 of 2,368 entries the model covers. It is
far below any real finish time, and the method makes it so: it charges every action at a finished account's speed
from the first hour, and it leaves out every need whose sources are not all counted yet (crafting,
Fortress deposits, gold, the attack skills' XP, Delve, Luck), and it charges nothing for walking. Later steps raise it: the sampled bound (step 4),
closing more of the ledger, and rates that depend on what is owned.

The sampled floor for the same entries: **279.7 hours**, the mean of 400 draws (standard error 0.8 hours; single
draws from 247 to 346; all 400 solve since the solver builds its table again from the programme's own numbers
every 200 pivots and at the end of each phase, which throws away the round-off the pivots pile up). A draw on which the solver loses accuracy is counted at the best of what
the row prices at hand prove for it (the mean form's, the last solved draw's, the hardest solved draw's: any row
prices prove a floor), which can only lower the mean. Most of the gain is the dungeon rares: 16 rares at the same odds per run take the wait for
the last of them, not for one.

The script also lists the rules behind the floor that the game does not publish, in two groups. Most are rules the
floor **holds either way** on: the register's `bound` says how the lower bound reads the rule, which is the reading
that favours the player, or says that the bound does not lean on the rule at all (the Fortress ramp, for one: an
unlocked band is taken at its top rate from its first wave). The other group is the rules the floor **depends on**,
taken as written. Today that is four: the Fortress rare rate tops out at 64 x its base (`fortress.rareCap`, from a
client constant and the HUD's "rate maxed" text); seasonal events are left out (`events.ignored`, Steven's
decision); the wait for a respawn stores up no attack (`combat.firstAttack`, from the client's combat view, which
restarts the attack timer when a mob appears; to be timed in the live game); and PvP is left out (`pvp.ignored`,
Steven's decision of 2026-12-09; no log entry needs it). A test keeps that list from growing unseen.

| Stage | Floor | Entries covered |
|---|---|---|
| Skilling and slay XP, gathered items, loot rolls, tasks, Lucky slots | 217 h | 1,066 |
| Tiered dungeon runs | 251 h | 1,156 |
| Fortress and Chaos Dungeon runs, Fortress rares | 256 h | 1,253 |
| Treasure scrolls and chests | 271 h | 1,382 |
| Slay-task loot read in the player's favour (an old patch note may still hold: twice the loot rolls) | 267 h | 1,382 |
| Vigor, Spirit and Barter XP closed: walking, kills on and off a task, the Barter panel | 298 h | 1,400 |
| Quests, at no time of their own (their levels, dungeons cleared and Fortress waves held are asked for) | 298 h | 1,641 |
| Fight time: a kill costs its mob's HP at the top damage rate; Life, Dodge and Defend XP closed | 328 h | 1,659 |
| The same, sampled: every drop's luck drawn, mean of 400 draws (step 4) | 371.5 h ± 0.9 | 1,659 |
| Every XP amount counted rounded up, damage XP strike by strike (the server's rounding is not published) | 327.6 h, sampled 370.7 h ± 0.9 | 1,659 |
| The Slay bonus the server may add to levels in a fight (up to 4) counted on the strength skill | 327.3 h, sampled 370.4 h ± 0.8 | 1,659 |
| Quest XP taken with each skill's best XP bonus on top of the Alms tiers: nothing published says bonuses stop short of it (`xp.bonusScope`; Steven says they do, to be read off one quest reward) | 306.8 h, sampled 350.1 h ± 0.8 | 1,659 |
| No XP amount rounded: the server carries a gain's fraction, read off its own XP messages (`xp.rounding`, measured; `node scripts/replay.mjs`) | 307.4 h, sampled 350.7 h ± 0.9 | 1,659 |
| One loot roll a kill on a slay task, two under the Chaos master: the server's loot roll counters on one account show no second roll (`slay.taskLoot`, measured; it was counted as two and four) | 311.7 h, sampled 360.7 h ± 0.9 | 1,659 |
| The Chaos Dungeon's drops, on ESTIMATES from what is published: five kills a wave, a wave every 3 s, each band at its top rate from its first wave (`chaos.specialCurve`, `chaos.waves`; they were left out) | 312.6 h, sampled 362.4 h ± 0.8 | 1,785 |
| A Lucky cooldown is two actions, each at twice the XP, at the usual length of a cooldown (`lucky.progress`, measured: the Atlas, the client's task timer and one account's recorded Lucky tasks agree; Steven's choice of 2026-12-10). It was counted as twice the XP a cooldown over a task's full count of cooldowns, which is twice the time: nearly all of the floor's skilling is on Lucky tasks | 228.8 h, sampled 279.7 h ± 0.8 | 1,785 |

## Step 5: the simulator (`src/solver/sim/`)

The simulator plays the game event by event on the game's own rule code and tells what a route really takes. It
shares the requirement list with the bound, so a drop's chance is written down once. Where a rule is open, the bound
takes the side that favours the player and the simulator the cautious side; `readings.js` holds those sides as
values, each tied to its registered rule.

- `account.js` every skill's XP and level (the XP table, the 500M cap, Life's start), and the Luck XP each new log
  entry pays.
- `logbook.js` which entries are owned and what each event rolls: loot rolls, chest rolls, runs with their feats,
  counts, chains, pools, XP gains (pets and lucky tools) and thresholds (capes). An action that names the loot row
  it drew stamps that row's entry without a second roll. What an action rolls of itself (the Thief's Gauntlets of
  a Plunder tier, `plunder.gauntlets`) is rolled once a successful action: the second item of a double gather
  only follows its own loot row.
- `skilling.js` one cooldown of an activity: time, success chance and double gather asked of the client code for the
  account as it stands, XP unrounded as the server adds it (`xp.rounding`), one loot row per item, Lucky tasks.
- `play.js` the state: clock, account, log, items. The account's skills are the object the client copy reads, and
  every entry won is marked on the copy as the game stores it, so the next rate asked is this account's.

- `xp.js` the XP bonus of any skill: the client's sum plus the slates' and shards' shares it leaves out.
- `queue.js` what the task queue rolls: rows, options by lever weight, sizes, Lucky, rerolls.
- `fight.js` a slay fight. `fightSheet` puts both sides to the game's own attack code (`CombatMath`): the player's
  as the game's dashboard does, with the gear's passives; the mob's from its stat block. `mobLife` plays one mob's
  life attack by attack, each attack rolled by the game's own `resolveAttack` on the simulation's numbers
  (`rollWith` in the loader). `combatXp` splits a blow's XP.
- `slay.js` what surrounds the fight: the respawn, the corruption chance, spirit back on a kill, the loot roll (a
  common row, and on the slay task every rare on its own; the log follows the items that dropped).
- `food.js` food: which food auto-eat takes (`pickFood`) and the Food Saver chance. What a bite heals and the time
  between bites come from the game's own item code (`newTooltips` in the loader); `mobLife` takes the bites.
- `craft.js` a recipe of the Smith, Craft or Imbue panel: its level, trimmed cape and whetstone blueprint gates, the
  materials used, the items made (ammo by the batch), the XP. `gear.js` wearing: an item on its slot of a loadout,
  weapons on their own family's loadouts, two-handed weapons. `ammo.js` the Arrow and Missile Savers.
- `raid.js` one raid wave fought by a party (`raidWave`), the gap between waves, the corruption of a wave's slots;
  `sim.raid(id)` in `play.js` runs a tiered dungeon with clones.
- `levers.js` what a lever costs at a position (`leverCost`) and how far it moves (`leverRange`).
- `quests.js` when a quest may begin (`questRefusal`), what completes a step (`stepDone`), the Alms tiers' quest XP
  bonus (`questXpBonus`).
- `barter.js` one cooldown at a Barter stall (`stallAction`) and what a stall sells (`stallItems`); the Barter
  panel: what its rows can hold (`panelItems`), a roll (`rollPanel`) and Trader's Charm (`charmRow`).
- `gold.js` what a Plunder gold row pays, the Coin Purses' share, the XP of gold given to Alms (`sim.donate`).
- `fortress.js` the Fortress: the battle of one run on its clocks (`fortressBattle`), one bag of a member
  (`bagTrip`), the Fortify XP of a bag (`fortifyXp`); `sim.fortress({ you, clones })` in `play.js` runs one.
- `walk.js` walking: the account's speed (the Movement Speed panel's sum), the time of a walk with movement potions
  draining, the bag's size. `play.js` has `place`, `walk(node)` on the game's own routes, the walk to each task's
  node, the bag, and the bank trips of a task (rule bank.trips, an assumption).
- `potions.js` the potion queues of the client copy: what a potion is and lasts, drinking, draining, spirit charges.
- `play.js` also: `finish` (the Brew panel), `drink`, `useLamp` (a gem or combat lamp for its XP), `scrap` (a gem
  weapon for its gems); combat potions boost a fight through the game's own code and drain with the attacks.
- `play.js` also: `craft`, `equip` and `unequip`; a ranged or magic attack takes one ammo; the first attack after a
  gear or loadout change waits three intervals.
- `play.js` also: `kill`, `slayTask` (kills to the count, corrupted re-kills, the Reducer and Extender) and `die`
  (the task cancelled at the game's price in reroll credits and gold).
- `game.js` all of it on the real game: `gameSim(game, data, { seed })`.

A first reading from it: a fresh account that fights the first mob (Feeble Acid Slime) unarmed and without food
dies before the first kill, in all of 200 runs, under the cautious readings. With shrimp at hand and the game's own
auto-eat settings it lives through every one of 200 tasks of ten kills, at about 8.6 shrimp and 229 seconds a kill.
A copper dagger (ten copper bars) brings that to about 42 seconds and 1.3 shrimp a kill.

Taking the first skilling task of each row as it comes, a fresh account spends about 60% of its first 60 tasks
walking (about 10,600 px a task at 10.2 px a second): which task is picked, by place, matters from the first hour.

Teleport crystals are in: a charge held fires on its own on a task's walk longer than its tier's distance, as the
client's own plan does. How long a teleport takes (taken as 6 seconds) and which bank a Faulty Crystal picks (taken
as any bank alike) are open rules, and the simulator holds one tier at a time because the order of several tiers
is not published.

Tiered dungeons are in (`raid.js` and `sim.raid`): the host and four clones fight wave after wave on the game's
own attack roll, with the corrupted wave, the boss's three swings, the gap between waves, shared food, ammo and
potions, Delve XP for the host's own damage, and at a clear the rares, the Glyph, the Tablet count and one common.
The mobs the simulator builds have the HP, attack time, crit and max hit the server sent in the one recorded Feeble
run. Who attacks whom, what a clone is, what a raid death costs and how many commons a run gives are open rules
(`raid.targets`, `raid.boss`, `raid.clones`, `raid.death`, `raid.commons` and others), read on the cautious side.
A first reading: with melee daggers and all combat skills level, a party of level 10 or 30 is wiped in the Feeble
Dungeon every time, level 50 clears about half its runs, level 70 clears every run in about 190 seconds, which is
still over the Glyph's 150.

The Fortress is in (`fortress.js` and `sim.fortress`): the host and four clones each work their role bag by bag
(walk out, gather until the bag is full, walk over, process every raw, walk back), the deposits feed the army, and
the battle runs on the game's own wave formulas until the army is wiped or overrun. The host's actions pay Fortify
XP when a bag is turned in, the waves survived pay theirs at the end, each cleared wave rolls the open rare bands
at the registered ramp, the run's end checks Banners and Ledgers, and every 20 waves survived give a common. A
movement potion speeds the host's walks and drains only from wave 6. What the server decides is read on the
cautious side and registered: the order and rounding of a round (`fortress.battle`), what a failed action costs
and how a clone works (`fortress.cycle`), the length of the walks (`fortress.walk`), no saved raw
(`fortress.extras`), a band hit that can land on an owned item (`fortress.rarePick`), and what the rares ask of a
host with clones (`fortress.rewards`). The loop itself, double gather and the commons follow the wiki's Fortress
guide (`fortress.loop`).
First reading: a fresh account's party is wiped at wave 6 to 10, depending on the roles; with every role skill at
14 it reaches wave 11 to 16, close to the runs recorded on one account at those levels.

Gold is in (`gold.js`): a Plunder gold row pays by its tier and by which of the table's two gold rows it is, each
Coin Purse adds 1%, scrap coins are virtual and not kept, and `sim.donate(gold)` gives gold to Alms for the XP the game's
Alms panel shows, floor(gold x (1 + the Alms XP bonus)), at no time. The game publishes Plunder's amounts for the
first and the last tier only (rule `plunder.gold`), so the simulator takes the middle of the range, rounded down
(the mean of a roll spread evenly over it, an ASSUMPTION since 2026-12-10: 7 gold at tier 0, 145 at tier 10; before
that the low end, 2 and 77) and pays tiers 1 to 9 by the two ends of the range and the jackpot spread evenly over
the tiers between (tier 5: 40 to 112.5, 76 a roll, jackpot 2,125): estimates Steven set on 2026-12-10, to be
recorded in play and updated. Since 2026-12-11 the common row of tiers 1 to 3 pays the ranges the planner's
recorder saw on one account (5 to 16, 7 to 22, 10 to 31: about 40% of that line; 10, 14 and 20 a roll), and tiers
4 to 9 run in a straight line from tier 3 to the published tier 10 (tier 5: 29.3 to 82.9, 56 a roll): Steven's
decision of that day, still an estimate, the ranges kept as the rule's `recorded`. The jackpot stays spread
evenly from the first tier to the last (the one amount recorded, 1,000 on tier 2, is on that line). The jackpot row keeps its published chance. The low side reads the low end with
tiers 1 to 9 as tier 0, and the bound's side is the high end with tiers 1 to 9 as tier 10. Bard's gold amount is
not published and counts as nothing (`bard.gold`).

Barter stalls are in (`barter.js`): a stall action draws one of the stall's items, pays the game's price for it at
the Barter level and gives the item and the Barter XP; with too little gold it runs on scrap coins at half the XP;
a Barter task carries gold by the Barter level and pays two barter credits when it ends. What a stall sells is the
server's: the reading (`barter.stallItems`, assumed) is every raw and processed item of the stall's two skills up
to one tier above it, each alike, which is what one account's recorded buys at three stalls looked like. The
general stalls and the Grand Market have no reading and cannot be played yet. What a failed action costs and what
a task does when its gold is spent are open (`barter.stall`).

The Barter panel is in (`sim.rollPanel`, `sim.trade`, `sim.charm`): a roll takes 10 barter credits and gives each
open row an item, a side and a price; a unit bought or sold spends one of the roll's charges (5 a Barter level); a
sale leaves one of the item and its gold counts the Coin Purses; the last charge pays the panel's XP at the Barter
level then, with no XP bonus; Trader's Charm flips one row a roll. Which item, side and modifier a row gets is the
server's: by Steven's decision every item a row's type can hold, both sides and every modifier are alike
(`barter.panelOdds`). How a price is rounded and what a piece of equipment or a potion is worth are not published
(`barter.panelPrice`): the simulator rounds a buy up and a sale down and does not trade potion rows. A piece of
equipment is valued at 0.75 of its materials: Steven's ruling of 2026-12-11 (`barter.panelGear`; seen on one row of
one account's panel, the price itself is the server's).

Quests are in (`quests.js`; `sim.beginQuest`, `sim.claimQuest`, `sim.questLog`): a quest begins when the game
would allow it (levels, total level, earlier quests, unlocks, five active at most); its steps are done in order by
what the account does: a finished task at the step's node, a kill of its mob, a completed dungeon run, a Fortress
run that clears its wave; a finished quest is claimed for its XP (with the Alms tiers' quest bonus only), items,
reroll credits, log entry and unlocks. What completes a visit step is the server's (`quest.visitStep`): the plan
asks for a finished task at the node, and for a bank's step at a node whose nearest bank it is, which is where the
client offers Quests tasks for it. Lamps can be used (`sim.useLamp`): the multiplier times the chosen skill's level,
any skill but Luck (`lamp.use` for what the tooltip leaves open).

The Quests share of the task roll is in (`queue.js`): while an active quest waits for a visit the roll can serve,
a skilling option is a Quests task at the share the game's own Task Weights window shows (the simulator's figure is
checked against the game's code on the real data). Which task the server then rolls is not published
(`queue.questShare`): the plan takes every task the account can do at such a step's nodes as alike.

Levers are in (`levers.js`, `sim.setLever`, `sim.skillCredits`): the skill levers, Quests and Luck are paid from
the shared pool, an activity's, a mob's and a node's from the skill's own; lowering a lever gives its credits back;
a level pays a shared credit and a finished task one of its skill's. On the real game the settings live in the
game's own Task Weights object, so its Lucky chance and odds read them. Bank diaries make node levers partly free (`diaries.js`,
`diary.tiers`): a bank's diary has a step for each activity and each mob at the nodes that bank to it (2,611 steps
over the 60 banks), every fifth of them done is a tier, and a tier frees one more pip of the node levers there and
gives back the credits spent on it. The state is kept on the client copy as the game keeps it, so the game's own
`diaryTierForNode` reads it; `sim.diaryLog` lists the steps done. What completes a step is the server's
(`diary.steps`, unknown): the plan takes a finished task of the activity or mob, the more demanding of the two ways
the Atlas names.

The daily tools, skips and the row a death adds follow the wiki's task queue and dying guides (read 2026-12-09).
`queue.tools(row)`, `queue.stamp(row)`, `queue.seal(row)` and `queue.write(row, { activity, node, lever })` work on
the picked task of a queued row, each once a day of the game's clock (`sim.now()`, a new one at 00:00 UTC; the run's
start moment is the option `startMs`), one tool a task: the stamp makes a task Lucky, the seal doubles its quantity
(a task that rolled Lucky stays Lucky), the writ puts a chosen skilling task in its place at a quantity lever of its
own. Two things about the writ are not published (`queue.writ`): the plan never makes a written task Lucky and
counts a place as discovered once the account has stood at it (`sim.seen`). A reroll keeps a row's size (three new
options on a four-option row). `sim.skip(task)` drops a task for a reroll's price by its kind. A death brings the
account back with full HP and Spirit (`death.hp`, now published), the queue's `deathRow()` is the all-skilling,
never-Lucky row it adds, and a death in a raid costs no reroll credits. Where the account comes back is the
client's constant, Longha Bank; the wiki names Duneridge Bank (`death.respawn`, assumed).

Plunder is dangerous as the game has it (`plunder.damage`): a failed attempt deals its tier + 1, a success gives one
HP back, auto-eat takes a bite right after the damage when HP is at the threshold (the plan's side of
`food.autoEat`), and an attempt that takes the last HP ends the task as a death that also loses what the bag holds
(the bag's contents are tracked for this). A Lucky Plunder task has no failed attempts.

The dungeon code was checked against the wiki's dungeon guide (read 2026-12-09). Followed now: a member out of HP
comes back for the next wave (the HP it comes back with is not published: 1 under the plan), and a death in a raid
costs no reroll credits. Where the guide and the game's own texts disagree, both are on the rule: the guide says
rares have no contribution gate and the client's tooltips ask for over 5% of the damage (`raid.rareGate`: the bound
takes no gate, the plan the 5%); the guide says everyone attacks the front mob and one recorded run looked like
spread attacks (`raid.targets`, the plan keeps the spread); the guide says a wipe still pays and one recorded wipe
paid nothing (`raid.commons`, the plan pays nothing). The Tablet's "100 KC" is a count of clears: the client's
dashboard sums each raid's kc as "Total Clears".

A Potion of Discovery counts on tasks (`queue.discoveryCredit`, `task.discoveryAttempt`): while it has charges a
finished task pays one more reroll credit and one more of its skill's credits (a Barter task one more Barter credit
too) and makes its finished-task rolls once more; each finished task uses a charge.

Treasure scrolls and chests (`scrolls.js`; `sim.scrolls`, `sim.scrollLog`, `sim.openChest`). A Bard scroll row
makes a scroll on the client copy, as the game keeps it, while its tier has room: one scroll a tier and one more
for each Discover tool owned (a scroll over that is lost: the plan of `scroll.overLimit`). Where the server puts a
scroll's steps is not published (`scroll.targets`): the plan draws each at a skill node of the map, all alike; a
plan in play reads the real steps, which the server sends. A step is done when a walk comes within 20 px of its
node (`scroll.step`): the simulator checks the game's own route of every walk, a task's bank trips and the spot a
teleport lands at. A Discover action that worked does one open step with the game's chance for the Discover level
(`scroll.discover`; a failed action and the second action of a Lucky cooldown do not roll: the plan of
`scroll.discoverRoll`). The scroll with its last step done becomes a chest of its tier and stamps the chest's entry.
Opening a chest takes no time, pays its Discover XP (no XP bonus: `xp.bonusScope`) and makes its loot rolls, more
with a Potion of Discovery in effect, which keeps its charges. Each loot roll lands on a row of the wiki's table
for the tier and gives 5 to 20 of the item, a tenth more per Looter's Sack, gold more by the Coin Purses
(`chest.loot`), then rolls the log's chest entries. The wiki's tables also list each gear piece of the tier and
the Wayfarer's Wrap as rows of weight 1, while the client's constants give gear once per chest at far smaller odds
(`chest.gear`, unknown): the plan keeps those rows in the table and lets a roll that lands on one give nothing,
which is the least either source gives.

The rows of the queue (`queue.js`: `rows`, `lane`, `master`, `bar`, `fill`, `pick`, `move`, `setBar`, `setLane`,
`setMaster`, `advance`; rule `queue.rows`). The queue holds its rows, top first. When the task being done ends, the
top row's picked task is next, the rows move up and a freshly rolled row enters just above the NEW TASKS bar; rows
below the bar stay. The bar sits at the bottom until the Surveyor's Mark is owned, then it can be set anywhere
from under the first row down. Rows can be dragged and an option picked in any row. After a death the toggle is
back on Skilling and the row added is the death's. Where a row enters that the queue gains with total level or the
Auditor's Docket is not stated (`queue.rowGain`): the plan lets it enter like any new row. Which row, option, lane
and bar to choose is the policy's work (step 6).

A simulation can start from an account that is under way (`gameSim(game, data, { init })`): `init` is the
server's own login message, as the planner's export keeps it (`gameInit`). The game's own `applyInit` puts it on
the client copy (`accountFrom`), and the simulation takes the XP, the log entries owned (`owns`; their count has to
equal the server's own, or the start is refused), bank and bag, credits, the place, HP and spirit, the loadout and
the auto-eat settings from it, and the queue: the task being done (`sim.task`), the rows with their picks, the
lane, the master and the bar (`queue.take`; the server's row count has to be the rule's). With `custom`, the
server's Task Weights message for the account (the export's `customState`), it also takes the lever settings, the
skill credits left in the shared pool and in each skill's own, and the finished tasks per skill. Not taken yet: the
Barter panel as rolled and bank diary progress.

The shared skill credit pool is 200 and the total level, less what the skill levers cost (wiki: 239 on a new
account), so the levels an account starts with count too (`lever.credits`).

Recorded play is held against the simulator by `replay.js` and `node scripts/replay.mjs [export.json]`. An export
is one account's play and proves no rule, but a rule read wrongly shows up as recorded play the simulator cannot
have produced. The report gives: how long recorded actions took against the length the game's sums give; each
walk between two tasks against the client's own route at the speeds the account can have had then (`fits`,
`faster` for a teleport or a movement potion, `slower`); each pause in a task against the way to the nearest bank
and back, with the actions and successes since the bag was last empty. With `--raid feeble --runs 400` it plays a
dungeon many times from the export's account, to hold a recorded run against the spread (`--food`, `--ammo`,
`--potion`, `--eat`, `--only-food` state what the run started with). On the export of 9 Dec 2026: 16,016 action
lengths with a median 0.02 s off; 117 of 139 routed walks fit, 15 are faster (teleports and potions, one
unexplained), 7 slower by 5 to 30 s; trips came after 28 processing actions, 28 gathered items and, at a Barter
stall, 26 buys (rule bank.barterBag, which the simulator now follows). The report's last part holds the XP the
server paid, gain by gain, against each way of rounding: 1,522 of 1,603 gains fit a fraction carried over, 881
rounding down, 962 to the nearest, 681 up, and in 186 of 221 runs of one amount the server paid two whole
amounts in turn, which no rounding of a single gain does. So rule xp.rounding is measured: nothing is rounded,
in the simulator and in the floor. The recorded Feeble run of 8 Dec (wiped on
wave 4 at 162.7 s) lies inside the simulator's spread on every count (400 runs: all wiped, 3 waves cleared at the
median, 141 to 231 s).

Not built yet: the Chaos Dungeon (its waves are made by the server; it waits for recorded runs).


GEAR SPECIALS (fight.js fightSheet, rule combat.specials) are played as their published text and numbers say, an
ESTIMATE: the server runs the real thing and nothing recorded has confirmed a detail yet. Which special counts for
the weapon and style worn is the game's own SpecialEffects.getTriggered. A player's strike is told its target
(`strike(spirit, { hp, maxHp })`) and writes on it what the attack does besides its damage: `heal` (Ambush),
`splash` (Cleave, Nova: every other mob of a raid wave takes it), `next` (Momentum: the share of an interval to the
next attack); mobLife() and raidWave() act on those. Dual Wield and Double Shot strike again on their chance (the
extra strike rolls to hit, `chain` more), Sure Strike and Bulwark use the switches the game's own resolveAttack
has for them (`_forceHit`, `postReduction`), Bloodscent raises the crit figures by the HP the target has lost,
Execute finishes a mob under its share, Piercing Shot adds a share of the mob's max HP. The special's own rolls
come from the simulation's source (`modules.rollNow`, gameRules.js). The mace, crossbow and wand specials are
played too. A strike is also told how many other enemies stand (`others`) and is handed the mob's own marks for
the fight (`foe`), and may write `sunder` (Sunder: a crit is split evenly over every enemy standing and each
loses its share of dodge, defence and defensive gear once), `delay` (Pinning Bolt: the mob's next attack comes
later by a share of its interval) and `arcs` (Arc: damage to one more enemy each). Steady Aim keeps its stacks in
the member's memo, Soul Siphon drains the mob's spirit pool (its Spirit level) on the mob's marks, and a sheet
tells a Vengeance worn (`venge`): mobLife() and raidWave() let a blow that would kill be survived at 1 HP and its
heal, deal the blow back, and hold the cooldown on the simulation's clock. What each text leaves open and how it
is read is in the rule's text.

A PARTY'S MEMBERS FIGHT IN GEAR OF THEIR OWN (rule raid.cloneLoadouts: the host picks a loadout for each clone).
`sim.raid(id, { clones: [four loadouts] })`, or `sim.clones` for every run; without either all wear the host's.
Each member's attacks, ammo, potion style, special and resurrect are its loadout's. raidWave() takes for a member
its `rise` (the resurrect of the Nomad and Strider Wraps: once a run a killing blow leaves it at a share of its
max HP and heals the others standing), `aim` (the enemy its special always strikes: least HP, or least of a
defence) and a strike's `taunt` (every mob's next attack is on that member, told to `struck` as `taunted`). One
observation to hold the estimate against (Steven, 2026-12-10, the hiscores): the deepest Chaos Dungeon run of any
player is wave 115, by a player with Sight 92, Draw 99, Dodge 82, Defend 89; at those levels in Chaos gear five
bows with a Chaos Piercing Shot clear 110 waves on the median run here and 114 on the best of 30, with no log
entry owned. That player's Craft 85 and Smith 71 make no Chaos gear, though; the comparison that holds is below.

THE CHAOS DUNGEON IS PLAYED ON ESTIMATED WAVES (sim/chaos.js, play.js `raid('chaos', { until, dry })`; rules
chaos.waves, chaos.specialCurve, chaos.specialPick, chaos.death). The server makes the waves; chaos.js makes them
as the published description reads (the register says what was taken and what is open): five mobs, one change a
wave (replace, then corrupt in turn), twenty waves a tier, corruption without end past wave 100, a quarter more
stats a corruption level (the step of a tiered dungeon's corrupted wave). Held against the game's hiscores (read
2026-12-10: the hundred best runs end at waves 103 to 115, the best solo run at 115 in 1,862 s by an account whose
levels are known): that account, in the gear its levels make, with spirit potions and the log entries it can own,
clears 113 to 115 waves on the median run here and 116 to 117 at best. A REPLAY MUST OWN WHAT THE ACCOUNT OWNS:
with no log entry owned the same levels and gear stop near wave 100 (the log's unlocks are worth some fifteen
waves), which first looked like waves that were too hard. A run goes wave after wave until the party is wiped (which counts as a finished run) or
the wave the host resets it at (`until`) is cleared. Every kill rolls each open band for a host who is standing
(chaosBandChance: 0.00004762 a kill x waves into the band, 64 at most); a band hit gives one special of the
band's tier, any of them, owned or not (needs.js pools `chaos_<band>`). A wave cleared rolls the run's Tablets and
Glyphs with the run's time so far. The host's damage pays Delve XP at the tier's rate (the top rate past wave
100) and no clear pays more. A member out of HP stays out for the rest of the run. The result has `clears`:
[{ wave, seconds, kills, xp, bites }] and, for a run that was wiped, `fell` (the same for the wave it fell in),
for whoever prices a run. Not played: the commons of each cleared tier.

THE CHAOS DUNGEON IN A PLAN (plan.js chaosOf, chaosFigures): an account that can enter (the raid's levels and
the first dungeon's Tablet, sim.chaosKey) has ten dry runs played to the wipe (fight.js raidRuns), kept for each
state of what they hang on. The plan gets a kind of run for each wave a run can be reset at (every tenth wave up
to the deepest one cleared) and one played to the wipe (columns `run:chaos~10`, ..., `run:chaos~wipe`): its mean
time, of each band the hits its kills expect on the ramp, the share of runs that clear each Tablet's wave (and,
under `reach:chaos/<wave><<ms>`, in a Glyph's time), its Delve XP and the HP its food heals. The plan mixes the
kinds: short runs where the Delve XP of the early waves is the best it has, long ones for the higher bands. An
estimate on an estimate: dry runs on waves that are themselves read from a description (rule chaos.waves).

A BAND IS THE ACCOUNT'S OWN ONCE NEARLY ALL ITS RUNS PLAY IN IT (95%, as a mob is beaten: `sole` in the model):
its hits then come from the account's own runs alone, at their pace. A band it does not reach so is at the
floor's figure, like a mob it does not beat: five kills a wave, a wave every 3 s, the band at its top rate
(bound/game.js; the floor counts the Chaos Dungeon's drops this way too). So a plan is short by what
the higher bands will really cost until the account plays in them, and it grows on the day it does: the
builder's measure holds a plan to the bands of the plan before (heldReach's `bands`), as it does with mobs. For
scale (estimates, no log entry owned, so on the low side): all 50 in a tier 5 smithed set has bands t1 and t2 as
its own (runs end at waves 32 to 49); all 99 in a tier 10 set has t1 to t4 (waves 74 to 77), and its 4,800 runs
reset at wave 70 for the 18 specials of band t4 are 2,700 h of runs and some 6,000 h of food.

SPECIALS AS STEPS OF A ROUTE (chain.js `{ wear: item }`, build.js option `specials`): gear the account owns by a
log entry can be put on the loadout it fights with as a step of its own, at no hours. The special slot has no
rule of thumb (a special changes how the account fights), so the builder measures it by the plan: a special
owned and not worn is a candidate to put on, taken wherever the chain falls for it, and each band the account
has as its own is a candidate for its next special, whichever luck gives, worth the mean gain of its members
measured worn (a member the weapon cannot trigger, or of a family worn at that tier or higher, gains nothing).
The Reducer and the Extender are specials too, so they are measured the same way once owned. For scale (an
estimate): all 50 in a tier 5 set with a dagger, a hit of band t1 costs 4.2 h and is worth 1,500 h on average;
putting on a Tier 1 Bloodscent saves 400 h. Not chosen yet: the clones' loadouts, a second style.

WHETSTONES AS STEPS (build.js option `whetstones`): a melee loadout's ammo slot takes a whetstone, which is not
used up. The whetstones of the two lowest tiers above what the slot holds are candidates, each behind its gate:
the blueprints its recipe asks for (rule recipe.whetstone: blueprint 1 is a rare of the Feeble Dungeon, and so
on up the dungeons), the Alms level, the Mine and Smith levels of its tier. For scale (an estimate): all 70
with a Platinum Dagger and nothing else, the first blueprint costs 12 h of Feeble runs and the Tin Whetstone
behind it brings the plan down by 10,700 h.

GEM WEAPONS AS STEPS, AND A CHAIN'S BANK (build.js option `gems`; plan.js planInput `crafts`; chain.js `took`).
A weapon takes the gem of each dungeon tier in turn (the game's recipes: the Feeble one is the weapon and a Feeble
gem, the Dire one is the Feeble weapon, a Feeble gem and a Dire gem, and so on), and gems are rare drops of mobs
(one in 500 a loot roll for a Feeble gem, to one in 2,500 for an Ancient one). A plan asked for a recipe now also
has the recipes of its materials (the base weapon), lets every loot roll of a mob the account beats leave the
items its recipes ask for at their chance (model.js `drops`: an expected count, like every roll of a plan), counts
the gear worn as held, and can scrap a gem weapon at hand for all its gems at its gold (rule gem.scrap; model.js
`scraps`). A chain carries the bank from step to step: a mob's drop won as an entry is one of that item in the
bank, and what a step's answer takes from the bank (whole things) is gone for the steps after it, so a gem is
neither paid twice nor used twice. The next gem of the weapon worn is a candidate once a mob the account beats
drops it, and a smithed set made later has its weapon in the gems of the one worn (the worn one is scrapped for
them). For scale (estimates): all 30 with a Copper Dagger, the Feeble gem costs 3.4 h and brings the plan down by
38,800 h; all 70 with a Platinum Dagger, the four gems to Fell cost 1.6, 11, 50 and 282 h and bring it down by
3,200, 3,800, 7,900 and 5,700 h. Not carried yet: gold (a step sees the gold at hand anew), and what a step makes
beyond its need.

WHAT AN ACCOUNT ONCE BEAT OR CLEARED STAYS ITS OWN (plan.js planInput `had`, hadReach; chain.js; build.js).
A mob is the account's own when it wins 19 of 20 dry fights, a dungeon when one of 20 dry runs clears it, and the
dry runs are played afresh whenever a level or the gear changes. An account at the edge of a mob or a dungeon
therefore fell out of it by chance after a step that has nothing to do with its fights, and a plan with no
dungeon of its own is back at the floor's figures for all Delve XP: a stored chain showed its plan at 1,118,000 h
with the Feeble dungeon, 383,000 h two steps later without it (so "Mine 30" was taken for a gain of 720,000 h),
and 994,000 h a step after that. Now a chain carries on what the plan of each step beat and cleared, with its
figures, and the builder holds every plan and measure to it: an account only grows along a chain and keeps what
it wore, so what it could do it still can, at the figures it had where today's runs do not give it. An estimate
on the side of the account at its best luck (one clear in 20 makes a dungeon its own for good).

A DUNGEON ENTERED AND NOT CLEARED IS A SOURCE OF DELVE XP (plan.js currentRates `raidTries`; model.js `try:<id>`;
rule raid.wipeXp, Steven's word of 10 December: a wipe keeps the Delve XP of the damage dealt, as the simulator
pays it and as one recorded wipe showed). A try is a run to the wipe at its mean time, with the Delve XP of the host's damage
on the way and the HP eaten; it is no run of the dungeon and rolls nothing. So from the day an account can enter
its first dungeon it has a source of Delve XP of its own, and its plan no longer has the Delve cape at the
floor's figures (some 60 h of Ancient clears) until the day of its first clear. Held to a reach (the builder's
measure), the tries of a dungeon the plan before could not enter change nothing.

A TRY WITH NO FOOD IS A WAY OF ITS OWN (plan.js raidsOf `bare`, currentRates; model.js `try:<id>~bare`; Steven's
word of 11 December: "Why would we use food just to fail a dungeon? We could spam dungeons without food for low
xp or use food to pass a dungeon"). A try was played on the food that heals most and charged every bite of it:
at all skills 20 with a Copper Dagger a Feeble try ate 107 crab (an hour of fishing and cooking) for 244 Delve XP
in 399 s, and the plan of that account was 8.93 million hours, 2.2 million of them crab. The same dungeon with
no food at all is a wipe after 137 s with 86 XP, more XP for each second of the run, and it uses nothing: a run that ends costs the host
nothing (rules raid.wipe and raid.instance below). Now every dungeon
the account enters is also played with no food and no potion, and where none of those runs clears, they are a
try: beside the try on food where nothing clears (`ways`, a column each, the plan chooses), and beside the clears
of a dungeon the account clears on food. That account's plan is 1.03 million hours; at all skills 30 (one Feeble
clear in twenty on lobster) 655,000 h. That a wipe costs nothing is rule raid.wipe, MEASURED (Steven's ruling of
11 December); a try as short as 28 s (the Dire dungeon at level 30) leans on it the most. The wipe it was read
on, on Steven's account that day (the server's own messages;
Feeble, the host and four clones, Slay 17, 42 HP, food on): the host went from 22 HP to 0 in wave 4 after 133 s,
the party was back in its lobby at once, and the next message of the task under way, 11 s later, gave the host
42 of 42 HP. Gold (10,579) and reroll credits (1,295) were as before, the task went on where it stood with no
walk (4 actions more by 30 s after the wipe), the run paid 173 Delve XP, and 24 of the 45 Life Soups were gone:
the clones eat the host's food (raid.clonesShareSupplies). A run starts at once and with no walk (raid.place,
raid.waves; here the lobby and its four clones took some 20 s to set up by hand, once).
A DUNGEON'S HP IS ITS OWN, AND A DEATH IN IT COSTS NO GOLD (rule raid.instance, Steven's word of 11 December: "A
dungeon is separate HP. Once you finish a run, wipe or clear, your HP is reset back to where it was before you
started the run", and "dungeon wipes cost no gold. It is a separate instance"). Until then a run owed, in food,
the HP its host ended short of full by (`short`), and the simulator took a death's gold each time the host ran
out of HP. Now nothing is owed for a run's end, in a tiered dungeon or the Chaos Dungeon (plan.js raidOptions,
chaosOf's `owed`); the simulator sets the host's HP back to what it was before the run and takes no gold
(play.js raid, readings.js raid.death `gold: false`); and the runs with no food that clear are a way of the
dungeon like the ones on food (raidsOf). A run starts at full HP (Steven, the same day: "The run starts at full
HP"): a plan's run always did, and the simulator's party now starts at its maximum where it started as the host
stood. Not said by the rule: what becomes of spirit. The wipe read that day began at full HP, so it fits this
rule and death.hp alike; a run entered below full HP would tell them apart (not read yet).

A TRY WITH NO FOOD IS TOLD BY A THOUSAND RUNS (plan.js raidsOf BARE_RUNS). Twenty dry runs of a try that lasts 28 s
told its Delve XP a second a tenth off, and where such a try is the plan's Delve XP the plan's hours are that
figure: at all skills 30 a Feeble gem on the Copper Dagger measured as a LOSS of 1,009 h (1.158 XP a second
against 1.189 before it in the Dire Dungeon; a thousand runs tell 1.085 against 1.078), and the builder took no
gem. A thousand such runs take a third of a second. The runs on food and the runs that clear stay at twenty.

HOW A SLAY FIGHT IS FED: AS LATE AS IS SAFE, ALWAYS; WITH THE HP THAT COMES BACK FOR NOTHING; OR BY DUNGEON RUNS
(fight.js fightOdds `tasks`, `rest`, `worst`, `hardest`; plan.js fightOptions, wayOf, rates.rest / restMost /
healSeconds; model.js `rest`, the feed columns). Until 11 December a fight was fed at the game's own auto-eat
setting (at or below 75% of max HP), a kill owed food for every HP it cost, and nothing that gives HP back for
nothing was counted. Steven that day: "the tool may let HP drop to the lowest safe HP amount. My assumption is
that is the monster's max hit vs the character + 1. However, there may be special effects to where you want to
eat higher from auto eat timing or extra damage etc, I am not sure."; "all slay tasks are entered at the HP you
were at beforehand, not full HP"; "we don't ever want to die"; "auto-eat when we would die but don't over eat.
This should be the eating method ALWAYS."
1. FED AS LATE AS IS SAFE. Every way of feeding a fight (all the foods in the bag, or one food alone) is played
   at its own setting: the lowest whole percent the game takes (5 to 100) that is no lower than the hardest blow
   the mob landed in the lives played (his max hit + 1: HP above the hardest blow is alive after one) and at
   which the account never dies in them, HP carried from life to life and task by task. A mob whose blows come
   faster than bites, or a food that heals less than the blows between two bites, needs a higher setting and
   gets it. Looked for from 5% up by fives (from the hardest blow where that is higher), then by ones under the
   first safe one. The account's own waste setting is kept. Where no setting is safe the way is played at the
   account's own setting and the mob is NOT BEATEN: a mob counts as beaten only where the account loses no life
   to it in the lives played (plan.js BEATEN = 1; it was 0.95 with no price for a death. Steven, 11 December:
   "Dying has a real cost", and "Never dies"). A dungeon's waves are reached as before, by 95% of its dry runs
   (CLEARS): a wipe costs nothing.
   Not proven safe: a row of blows the lives played did not hold can still kill, as it can at any setting.
   The game's own 75% and the account's own setting are no ways of their own any more.
2. THE HP THAT COMES BACK FOR NOTHING (`lean`, a way beside each of those; `rest`). A successful skilling action
   gives 1 HP (PASSIVE_HP_REGEN, published; rule combat.spirit), and a dungeon run leaves its host at full HP
   however it ends (rule raid.instance: after a wipe measured, after a clear Steven's word). A slay task is entered at the HP the account has: what came
   back since the last one is HP its food need not heal. The most a task can take of it is what a task entered
   at full HP ends below full by, told by playing slay tasks from full HP, one at a quarter and one at three
   quarters of the range of sizes the queue rolls (the size taken as uniform, rule queue.quantityRoll as
   planned). The way's time and food are those of the SAME lives as the way fed in full, less the food that
   heals `rest`: told on the tasks' own lives instead, a way differed from another by the luck of other lives
   (7% of the HP a Feeble Mushroom takes at all skills 20). The model: the way's meal uses `rest`; a skilling
   action that works makes 1; a skilling task, a try or a run no more than a slay task leaves missing (the most
   any mob's lean way leaves by the task, rates.restMost: HP given at full HP is lost; Steven, "We can't
   overheal"); closed. Counted
   over the whole plan with no order of tasks, so the hours are too FEW where slay tasks follow one another
   (Steven, 11 December, lets it stand: "This is fine for the simulation"; the certificate of step 7 has to
   count the order). A run made for its own sake giving back the max HP: confirmed by him the same day. Small tasks (the quantity lever) are not counted as more
   entries.
3. NO DUNGEON RUN IS STARTED TO HEAL OR TO SKIP A WAIT (rule raid.heal). Measured 11 December: a run started and
   ended by its host leaves it at full HP (38 of 42 before, 42 after), takes 0.94 s by the two events the buttons
   send, resets the mob of a fight under way (11 of 28 to 28 of 28), and, sent right after a kill, starts the
   next fight 0.9 to 1.0 s after the kill against 6.8 to 7.2 s (six runs; the kill after it counts). Built into
   the plan that day (a heal when low: all skills 20 at 814,833 h; a run after every kill: 691,619 h) and TAKEN
   OUT the same day on Steven's ruling: "I don't think we should be building the dungeon quirks into the
   rules/plan/route/simulator then. We should plan the simulator around the actual game rules; auto-eat at
   lowest hp possible without dying, using skilling tasks to replenish hp, etc. The dungeon quirk can be an
   additional gain built only into the automator". A run made for its own sake still leaves its host at full
   HP (raid.instance), which the plan counts (`rest`).
The fight picked for who asks for a fight's figures (fightOf) is the cheapest fed in full; the lean
ways are among its `ways`, and the plan chooses and mixes. milestones.js leaves `rest` out of the worth it passes
back (it comes with whatever is done). Measured, all skills 20 with a Copper Dagger, the plan: 1,034,355 h fed at
75% (tries told by twenty runs); 983,516 h fed late with the HP that comes back (before a mob had to be beaten in every life). All skills 30:
655,452 h, 629,241 h.
Food by the kill at all 20, fed late: Feeble Acid Slime at 8% (3.2 HP against a hardest blow of 3), Feeble
Mushroom at 33% (hardest blow 13).

FIGHT POTIONS HAVE A PRICE (plan.js drinkAlways, potionsOf; chain.js step { drink, raidsOnly? }; model.js
`potions`). An account that drinks a combat potion (sim.drinks: one a queue, the style's and the defensive one)
has it in effect without end in its dry fights and runs, and a plan that counts what things take prices every
charge: a kill uses the share of a potion its own attacks are (the defensive one: the mob's attacks), a dungeon
run, a try and each kind of Chaos run what the whole party's attacks spent (sim/play.js `spent`; rule potion.drain
as the simulator reads it), a potion lasting its attacks by the Potion Efficiency of now. The potion is made at
the Brew panel (sim/craft.js finishing: an unfinished potion, a raw and its processed form; no time, the panel's
Brew XP), a recipe of the plan like any other. `raidsOnly` is the game's own switch: potions in dungeons alone.
As a step of a chain, drinking costs the first potion made. For scale (an estimate): all 70 with a Platinum
Dagger, a plan of 226,000 h grows to 296,000 h drinking Battle Potions (T7) in every fight (2.5 million potions)
and to 249,000 h drinking them in dungeons alone (1.7 million): at some 50 s of work a potion, a potion for all
runs of a dungeon costs more than it saves. Not done yet: spirit potions.

WHAT A STEP ROLLS BY THE WAY IS CARRIED ALONG A CHAIN (byway.js byTheWay; chain.js `sim.toward`, a step's `won`,
stepPlan's `made`; model.js `input.toward`; held.js). A chain plans its steps one by one, and each plan asked only
for its own step. What its answer made beside that was thrown away: the first ore of a kind mined, the relics its
tasks roll (1 in 100 a task), the pets and lucky tools its XP rolls, every drop of the mobs it kills, the cape of
a level it reaches. An entry was the account's own only as a step of its own, at its full price. After 394 steps
of a built route (6,567 h) the account owned 189 of the log's entries; a real account of 584,000 XP in all owns 165.
The boosts those entries give (a tool's seconds off an action, the Collector's, a relic's) were missing from
every step after, and that is the main reason the route's account was many times slower than accounts on the
hiscores. Now every step's answer says what it makes of the units entries are won by (`made`, with the XP as the
step pays it), byTheWay adds it up per entry in expected things (a chance's rolls by the chance, a count's units
as they are, a pool's hits toward its next new member), and an entry is owned once the chain's rolls reach what
it asks: one expected thing, or its count. A way that waits on another entry (the adept relic on the novice one)
rolls from the moment that one is won, within one answer too (its rolls taken as made evenly over it). What is
under way stands on the account (`sim.toward`) while the step is behind it, and every plan from there is told
(`input.toward`): the entry's own step, and the plan of the rest, ask only for what is left of the one expected
thing. A step in a list whose entry the steps before won by the way costs no hours.
An ESTIMATE, and its direction: this is the mean course, the same reading one plan of everything has (a need is
an expected count over all its columns). Luck has no memory: an account that rolled half an expected pet without
one is as far from it as before, so the rolls it still pays for are more on average than the half counted here
(for N rolls by the way at chance p, (1 - p)^N / p against 1/p - N): on the side of too few hours. An entry won
within a step does not speed up that same step (too many hours, by a part of one step). An account as it is
played has no `toward`: the XP it holds without the pet is gone (`gifts.heldXp`), as before. Not carried yet: the
items a step makes beyond what it asks.

QUESTS ARE DONE BY THE WAY (chain.js questReady, a step's `quests` and `questXp`). A quest costs no time of its
own in a plan (its steps are visits, which the model gives no place; rule quest.visitStep is open), and a plan
hands out none of its rewards (`future` false: the cautious side). In a chain that left all 200 quests undone to
the end: their 57.9 million XP (15.0 million of it Alms; 44 million from quests that ask a level of 70 or more),
their 15 million gold and the 24 unlocks among their rewards never reached the account. Now, behind each step,
every quest the game would let begin (its levels, total level, earlier quests, count of quests done and unlocks:
entries/world.js gatesOf) whose steps can be had is done: a mob to kill is one the plans so far beat, a dungeon
one they clear or ran, a Fortress wave one their runs reached (`unit:` counts in `sim.toward`). Its entry and
unlocks are owned, its XP is paid at the Alms tiers' bonus of that moment and no other (sim/quests.js
questXpBonus; the levels it gives count at once, for the next quest too), and its gold is in the bank (a step's
`took.gold`: what its answer gives away beyond what it makes is gone from there). Not handed out: a quest's lamps,
chests and materials, and its reroll credits (a step of a chain is given no credits at hand either): on the side
of too many hours. An ESTIMATE on the side of too few hours where the visits of a quest cost time that no task
of the route passes by anyway. A chain does the quests the account can do as it stands before its first step (the
result's `begun`). The builder measures a candidate against the chain of no steps where that chain begins with
quests (build.js baseOf): the plan it holds was made before them, with a mob it beats they are done at the start
of every chain it measures, and they would count as the gain of any step, the worthless ones too. (Found on an
account of all skills at 20 with a Copper Dagger: one quest of a kill, 26,000 hours between the two.)

THE FIRST CRAFTS ARE IN THE PLAN (plan.js planInput option `firsts`, planDefaults.firsts, rates.unpriced; model.js
a recipe's `unit`; chain.js `crafted`). The log asks for the first craft of 383 recipes and the first finish of 61
potions and soups; a plan used to leave all 444 out, as free. They are not small: expanded to what is not itself
made, they take 88 million gold, 80,500 Starfallen bars, 54,400 Voidcloth weaves and as many charged Divine
essences, 7,000 whales, the gems of every dungeon tier, 51 Chaos gems, 17 God gems, 13 Chaos ores, 14 Chaos
Dungeon components and 7 God ones (a count from the game's recipes, with no gem weapon scrapped for its gems). Now
a plan of all that is left, when it counts what things take, has every such recipe the account does not own as a
recipe of its own, made once: the craft makes the entry's unit, its materials come from the plan (gathered,
processed, bought at a stall, dropped, left by the way, made, held), a gem weapon made can be scrapped for its
gems, and the XP a craft pays counts. A recipe the account's levels, cape or blueprints do not allow yet is taken
as it stands in the game's files (its level is a need of its entry, and what it waits for is the log's too). In a
chain, what a step's answer crafts is the log's first craft of it: its entry is owned behind the step, so the rest
does not make it again. Seven of them ask for things only the log's own rolls give, and those are at hand by the
rolls (`input.leaves`, `input.kept`; model.js `keep`): a Barding Notes by a Bard action, at its share of the misc
row as the plan reads it (rule bard.misc, unknown: 4 of 14.5); a tier 10 Thief's Gauntlets by the tier 10 Plunder
action (1 in 10,000) and the tier 10 Wayfarer's Wrap by a tier 10 chest roll (1 in 600), each the same drop the
log asks for, so the piece made of it costs no second one; and a tier 10 chest by a finished tier 10 scroll that
is kept and not opened (rule scroll.chest), 75 of them for the two wraps. None is left out now (`rates.unpriced`
is empty on the game's files; a recipe whose materials had no source would be named there and left out). An armed
new account's plan grows by about 1,150 h for it, 75 more tier 10 scrolls among some 880 (an estimate). What
of this hangs on the Chaos Dungeon is counted at the floor's figures until the account's own runs reach the band
(the end of a route takes those gates). A plan with them solves in 0.9 s against 0.6 s after a warm start, 18 s
cold (estimates).

A SCROLL'S STEPS TAKE TIME (plan.js planInput `input.steps`, walksOf's `step`, rates.walkStep; model.js `steps`,
columns `finish:tN`, `step`, `steps:tK`). A plan used to count a rolled scroll as a finished one, as the floor does
(there the steps take no time: rule scroll.targets is unknown). Now, in a plan that counts walking, a Bard scroll
row makes a rolled scroll, and it is finished by its steps, ceil((T + 1) / 2) of them (rule scroll.step, 6 at tier
10). A step is done by a walk of its own, the mean route from where the account's tasks leave it to a skill node,
every one as likely (scroll.targets as planned; 986 s at a new account's speed), or by a Discover action that
works, at scrollStepChance of the account's Discover level now (2% at level 1, 10% at 99: rule scroll.discover),
for scrolls up to a tier above the activity. Not counted: a step passed on the way to a task (the plan is too
long by those) and the scrolls a tier can hold at once (scroll.overLimit: the tool finishes them as they come).
With it, WHAT AN ACTION ROLLS OF ITSELF IS ROLLED BY THE ACTIONS THAT SUCCEED (model.js `action:` units, times the
activity's own share of successes): Thief's Gauntlets, almanacs, the jars' and Barding Notes' log entries were
counted by every action, failed ones too. The floor is as it was (every action succeeds there). An armed new
account's plan grows by about 2,500 h for both, with 13,500 steps of which 5,100 are walked (estimates).

A FIGHT EATS A FOOD OF ITS OWN, AND THE PLAN CHOOSES IT (plan.js fightFood's `seconds`, `settings` and `saver`,
fightOptions, pickFight, fightOf's `ways`, raidFoods, raidEats, raidOptions, raidsOf's `ways`; fight.js fightOdds'
`bites` and `short`, raidOdds' `short` and `only`; model.js `own.food`, `own.ways`, `meal:<mob>`, `feed:<mob>:<i>`,
`run:<id>~<i>`; value.js slayValue). A plan used to price the HP a fight takes as HP of any food, the cheapest one
to cook, while its dry fights were played on every food at once and its dungeons on the best: the fight won on
whale was paid in shrimp. Now a fight uses up the very food it was played on: every bite of the dry fights is
counted by its food, wasted HP and all, less the bites the Food Saver makes free (rule food.saver), and the HP
the account ends short by is owed in food too (a slay fight's last life; in a dungeon the host's own, eaten
before the next run). Each mob and each tiered dungeon is tried several ways. A slay fight: every food in the bag
at the account's own auto-eat setting (auto-eat picks among them), and one food alone, of the food cheapest to
make per HP at the account's rates of today and those that heal more, at the account's setting and at the game's
(eat below 75%, waste up to 25%; more settings moved a kill's cost by under 1% and are left out). A dungeon: one
food alone of the same list at the game's setting, and the likeliest of them at the account's own setting and at
two that eat later (below 50% and below 30%): eating later uses the HP the clones start a run with, which no
food pays for (rule raid.clones as the plan reads it, unknown); its dry runs hold that food and no other. A way
on which the fight is lost is no way at all (a mob beaten in under 95% of lives, a dungeon never cleared), so the
top food is taken only where nothing less wins, and a mob counts as beaten when any way beats it. ALL the ways
that win go into the plan, and the plan chooses: a kill takes a meal, and a meal is had by any of the mob's ways,
at that way's food and potions and the seconds it is slower than the quickest; a dungeon has a run column a way.
The plan knows what a food costs IT, which the food's own making time does not say: food that comes with Fish and
Cook XP the log asks anyway is all but free, and it may mix ways (each task is fed one way). The first version of
this picked one way by making time alone, and a Chaos body then made a plan 80 h longer; with the plan choosing
it makes it 430 h shorter. The fight odds are kept while the account fights as it did (its gear, levels, potions,
unlocks), so a plan asked again costs its solve alone. What the tool is to carry and set before a fight is in the
rates (`rates.mobs[id].ways[i]`: `carried`, `eat`; the way the answer feeds most by its `feed:` amounts) with a
first pick by making time (`food`, `eat`), and a slay task is valued at the price the plan pays for its meals. In
a plan that counts what things take the food is the item of the cooking recipe; in one that does not, a resource
`food:<id>` that only that cooking makes, with what is held of it at hand. Estimates (plans of all that is left,
inputs, no queue): all skills 50 in a Titanium set, 279,600 h before and 296,800 h now, on 13.8 million lobsters;
all 99 in a Starfallen set, 55,400 h before and 51,400 h now, on 742,000 whales and 378,000 stingers; every skill
at its top with a Fell Starfallen dagger and a Starfallen body, 30,900 h before and 27,100 h now; a new account
with a Copper Dagger, about 1,750,000 h before and 3,564,000 h now, because it used to pay its fights in HP no
food of its levels makes (109 million shrimps now, three mobs beaten: the route's first steps change that). Beside
it: the play of a chain's step counts as the step's own only the tasks that make what the step asks (follow.js
ownOf; a task played to clear a row is taken soonest done, when no row holds the step's), and the XP toggle goes
first to the level the order asks in its phase (order.js `now.due`, train.js). Not done: the Chaos Dungeon's runs
and the test of which mobs an account beats (strength.js) are still played on the best food at the account's own
setting; a dry dungeon run starts from the account's HP as it stands; a mix of foods in one fight is tried only
at the account's own setting; food held that the account's levels do not make is in no way of a fight; the share
of clears under a Glyph's time is the first pick's for every way of a dungeon.

POTIONS ARE DRUNK WHERE THE CLEARS WITH THEM ARE CHEAPER (plan.js drinkAlways option `needed`, withoutRaidPotions,
raidOptions; chain.js step { drink, needed: true }; build.js gatesOf option `potions`, on by default). The game
has one switch for potions in dungeons, and the tool that starts the runs can flip it before each. So a potion
drunk "as needed" is drunk in dungeons alone, and in a tiered dungeon only where the plan chooses the clears with
it: the plan's dry runs play each dungeon without potions and with them, each a way of its own (run columns
`run:<id>`, `run:<id>~<i>`; a way with potions uses what its runs spent of them), and where no run without them
clears, with them alone (none in the Chaos Dungeon, none in slay fights). Until 2026-12-11 the runs with potions
were played only where NONE of the runs without cleared: a dungeon cleared in one run of twenty without was then
planned at twenty runs a clear, though every run cleared with the potion (every skill at its top, a plain
Starfallen set with its belt, the Fell Dungeon: a clear with its food 97,400 s without, 11,100 s with; an
estimate), and a dungeon cleared every time without never got the quicker clears with it (the Savage Dungeon on
that account: 1,780 s without, 1,200 s with, the potions' making not counted). The way picked first (the gate of
a dungeon reads its odds, a Glyph's time its clears) is the cheapest in time and food, the potions' making left
out: a rule of thumb. The day training, a spice or gear makes the clears without them the cheaper ones, the
potions stop by themselves. Estimates (40 dry runs, the top
potions the Brew level finishes): all skills 30 in an Iron set, the Feeble Dungeon is cleared in 50% of runs
without, 68% with the defensive potion, 80% with the melee one too; all 50 in Titanium, the Dire Dungeon in 0%,
8% and 20%; every skill at its top in a plain Starfallen set, the Fell Dungeon in 0%, 90% and 98% (the Ancient
Dungeon in none either way). So where the account as it is does not clear a dungeon, its gate also weighs the
defensive potion drunk as needed, and with the style's potion too where that alone does not do it, against food,
gear and spices by the hours of the steps. What is weighed is the first potion made: the potions of every later
run are priced in the plan, not in the choice of the gate, so a potion wins a gate easily and the spice or the
training that ends the drinking comes later as a candidate of its own.

CHAOS AND GOD GEAR ARE STEPS (model.js `leaves`, gold as a material; plan.js planInput `leaves`, asksChaos;
build.js upgradesOf, option `chaos`). A Chaos piece is a recipe like any other: the piece worn (a weapon with all
five dungeon gems), a Chaos gem (a rare of every Chaos mob), a Chaos bar, weave or essence (the Chaos raw that
gathering the tier 10 raw leaves by the way, at its published chance for each item gathered: rule raw.godChaos;
1,000 of the processed material and 1,000,000 gold), 2,500 of the material, and for a weapon a Chaos Dungeon
component (a hit of band C gives one of the three at a fifth of the band's rate: rule chaos.specialCurve, an
estimate). So a plan's recipes can ask for what gathering or a band's hits leave by the way: every column that
makes the resource makes the item with it, and gold a recipe asks for is the plan's gold. A recipe that asks for
a component has the account's own Chaos runs in its plan; as a step ("as the account is now") a band that is not
the account's own gives nothing, so a Chaos weapon cannot be had before band C is. The builder looks at the Chaos
pieces above what is worn once a mob the account beats drops the Chaos gem, and at the God pieces above Chaos
pieces (a Chaos gem and a God gem, a God bar and component, 5,000 of the material, the trimmed cape of the skill)
once band C7 is the account's own. For scale (estimates): a maxed account in the best gear below Chaos with every
entry below Chaos owned makes a Chaos Platebody in about 39 h (Chaos mob kills for the gem, the bars, the ore, and
Plunder for the gold) and a Chaos Dagger in about 1,115 h (660 Chaos runs to the wipe for one blade). Not done yet:
the 10M gold pieces and the tier 10 chest pieces (helm_of_the_depths, phantom_gauntlets, nomad_wraps).

A KILL PAYS THE SKILLS OF ITS OWN STYLE (2026-12-11; model.js `style:<family>`; plan.js styleLoadouts,
withLoadout, currentRates `styles`, a way's `family` and `ammo`; chain.js a step's `on`, loadoutOf; build.js
madeSet, option `styles`, farOf's `style:<family>`). FAULT found by a what-if of the route's end: the plan of all
that is left paid the damage of an account's kills to any of the six attack skills, "taken to fight as well in
another style". The game pays the accuracy or the strength skill of the weapon's own family (COMBAT_STYLE_MAP:
stab, slash and crush pay Strike or Heft; range and crossbow Sight or Draw; magic and wand Focus or Surge), so
four of the six attack capes (and their 100M XP each for the cape of all skills) cannot be had with a dagger.
The game has loadouts for each family (melee_1.., range_1.., magic_1..) and remembers a loadout for each mob, so
a task can be fought with any of them. Now:
- Rates: the account fights with its own loadout and with the first loadout of each other family that holds a
  weapon of the family (styleLoadouts). A mob is beaten by any of them; every way of its fight has its `family`,
  and a way of a style that shoots has `ammo` { item: what a kill uses up }: one an attack, less what the Arrow
  or Missile Saver keeps (rules ammo.use, ammo.saver), played with the ammo the loadout wears at hand and made
  as it is used up (its recipe is a recipe of the plan, like a potion's).
- Model: a kill's damage is `damage` as before, and the way it was fought makes as many points of
  `style:<family>` (the feed column of the way where a fight has several, the kill itself where it has one or
  all its ways are of one family); `train:<skill>` of a family the account fights in uses a point of each. Ways
  of several families are each worth having, so none of them is the "free" way that drops the others.
- A style with no loadout is NOT REACHED, like a mob not beaten: its two skills are still paid out of any damage
  (the old approximation, optimistic), a plan held to a reach (heldReach's `styles`) pays a style newly had as it
  was paid before, and with `reach` the builder takes its gate when no candidate gains: the first weapon of the
  style with its ammo (a Leather Bow and Leather Arrows, a Dim Wand and Dim Missiles), made and worn on the
  style's first loadout. The plan then grows by what the style's skills really cost, which is no loss of the
  step, as on the day a mob is first beaten.
- Behind the gate the style's levels (rungs of Sight, Draw, Focus, Surge: paid by the style's own kills) and
  its sets are candidates: madeSet(tier, family) is the set Craft makes for range (Forage and Craft rungs before
  it) and Imbue for magic (Invoke and Imbue), with the tier's arrows or missiles and no offhand beside a
  two-handed weapon, worn on the style's loadout (`on`).
Rules of thumb and what is not built: the weapon kind is the one held, a bow or a wand where none is (the
quickest of the style, as the dagger is for melee: kinds are not compared); gems, Chaos and God pieces,
jewellery and specials are candidates for the account's own loadout alone; dungeons, the Chaos Dungeon and the
Fortress are played with the account's own loadout alone; a style's gate comes at the end of a route (reach),
not where it would pay most; Delve XP of a dungeon run does not depend on style, and potions of another style's
queue are not drunk.

A DUNGEON NOT CLEARED HAS A GATE (strength.js clearFor; build.js gatesOf). An entry that a run of a tiered
dungeon gives could only be had once the account happened to clear the dungeon; nothing chose a step for getting
there. Now such an entry has a gate like a mob's drop: the least fight damage whose levels give one clear in the
plan's twenty dry runs (the plan's own measure of a dungeon that is the account's), the Slay and Delve levels the
dungeon asks, and where training of up to a million damage does not do it, the lowest tier of smithed set (with
that tier's food where needed) in which it does. A rule of thumb, as the mob's gate is: jewellery, whetstones,
gems and talents are not searched. For scale (an estimate): all skills 20 with an Iron Dagger, the Feeble Dungeon
asks Strike 40, Heft 31, Life 35, Dodge 33, Defend 26: 107 h of fights, after which the plan is 285,000 h shorter
(1,387,000 h before: its 400M Delve XP came from runs to the wipe, and now comes from clears).

A DUNGEON'S GATE ASKS FOR HALF THE RUNS CLEARED (strength.js CLEARED, 2026-12-11). The gate above was the least
training that gives one clear in the twenty dry runs, which is what makes a dungeon the account's own in a plan.
But what stands behind a dungeon is run again and again (a Tablet is a hundred clears and more), and at one clear
in twenty each clear costs twenty runs and their food: the Feeble blueprint behind such a gate cost 5,873 h on an
account of all 20. And the account a chain brings up a gate's rungs is a little other than the one the gate was
tried on (training Strike pays Dodge too), so its one clear in twenty was there or not by luck, and the step
behind the gate could not be had. Now a gate asks for half the dry runs cleared, played as the plan plays them
(on the food that heals most of those worth carrying, and no other), and an entry of a dungeon the account
clears in fewer than half its runs has the gate still. A rule of thumb like BEATEN: a plan goes on counting a
dungeon as the account's own from one clear.

A CHAOS DUNGEON BAND THAT IS NOT THE ACCOUNT'S OWN HAS A GATE TOO (strength.js bandFor; build.js gatesOf). A
band is the account's own when 95% of the plan's ten dry runs clear the wave before it (plan.js chaosOf), and
`bandFor` finds the least fight damage (or the lowest smithed set) at which that holds, with runs played to the
wipe as the plan plays them, so that gate and plan roll the same dice. Where the dungeon is not open, the gate
starts with the Feeble Tablet's own gate and the Tablet. The builder's candidates are the specials of the
account's own bands and of the next band up, behind its gate: that is the builder's way into the Chaos Dungeon
(a newly opened dungeon is held out of its measure, so nothing was ever taken for opening it).

A GATE CHOOSES ITS FOOD (build.js gatesOf, option `foods`, 2 by default). Bites are the only healing in a
dungeon run and they are five seconds apart for each member, so what one bite heals is the healing rate. Dry
runs of the Feeble Dungeon with all skills 30 and an Iron Dagger (200 runs each, estimates): 12% cleared on
lobster (the food of Cook 30), 40% on squid (40), 86% on manta (60), 93% on whale (99). So the food is a choice
of a gate, beside training and gear. A dungeon's or a band's gate asks the same strength with Fish and Cook at
the level of each of the next two foods above what the account makes, and takes the answer whose steps take the
fewest hours, by a chain of them at the account's own rates (`chainPlan`, `rest: false`). A mob's gate does so
where training on the food the account makes does not beat the mob, and weighs the lowest set that does against
the food answers. For scale (estimates, plans without the queue): all skills 20 with an Iron Dagger, the Feeble
Dungeon on crab asks Strike 40 (112 h of steps), on lobster Fish 30, Cook 30 and Strike 25 (84 h), on squid
130 h (its fishing and cooking cost more than the training they save); a new account with a Copper Dagger
against the Dire Mushroom: Fish and Cook 20 and no set (194 h) in place of a Tin set (241 h). What is weighed
is the hours of the gate's own steps, not what their XP is worth later. Not chosen yet: what food to bring and
the auto-eat settings (dry runs take the best food the levels reach at the account's settings; the game's
default of 0.75 and 0.25 was the best or near it of eleven settings tried, but an account set to eat only
without waste never bites a food larger than its missing HP), Chef's Spices and Hot Sauces as steps of a gate
(they are Fortress rares, measured as any entry is).

THE END OF A ROUTE: REACH EVERYTHING (build.js chainBuild option `reach`). A plan counts what the account has
not reached at the floor's figures: the kills of mobs it does not beat, the runs of dungeons it does not clear,
the Chaos bands above its own, the Fortress waves its runs do not get to (`plan.js` `farHours` lists those
columns and their hours). Those hours are too few by an unknown factor, so a total that still holds them is not
the account's own doing. And the builder's measure holds out what a step newly reaches (a plan grows on the day
the account first beats a mob), so no candidate is ever taken for reaching something. For scale (an estimate):
all skills 50 in a Titanium set, the plan is 318,000 h, of which 506 h are at the floor's figures: every drop of
the Savage, Fell, Ancient and Chaos mobs, the runs of four dungeons, the deep Fortress waves. With `reach`, once
no candidate gains, the builder reads the gates of the nearest such things (the two mobs it wins the most lives
against, the lowest dungeon not cleared, the next Chaos band, the lowest Banner, Ledger and band of rares its
Fortress runs do not reach) and takes the one whose steps take the fewest
hours, each step told with `reach`; then the candidates are looked at again, as after any step. It ends when
nothing left has a gate that can be had, and says what is left (`stuck`: the columns still at the floor's
figures).

THE FORTRESS HAS GATES TOO (strength.js `fortressFor`, build.js `gatesOf` and `farOf`). A Banner asks a run to see
its wave out, a Ledger asks the host's deposits of one run, a rare asks a cleared wave of its band. What training
adds to a run is the tier and the pace of the five roles (the gathering and the processing skill of each) and
Vigor, which walks the bags: the gate is the least common level of those eleven skills at which one of the dry
runs of the plan's own party does it, found by halving, as rungs. Estimates, all skills at one level, nothing
owned: level 30 ends at wave 21 or 22, level 50 at 39 to 41, level 70 at 55 or 56, level 99 at 85 or 86 with
17,500 to 19,500 deposits of the host's. So levels alone reach the Banners of waves 20 to 80 and the Ledgers up to
17,000. Past that a run is deepened by what the account owns: with the Beacons and Satchels of the five bands it
reaches at level 99 it ends at wave 95 or 96; with every Fortress entry at 109 or 110; with every pet, cape,
talent and unlock of the game at wave 142 with 184,800 deposits (the top Banner asks wave 140, the top Ledger
85,000). So everything of the Fortress is within the simulator's reach, and the deepest of it comes last: it has
no gate of levels, the end of a route says so (`stuck`), and the time of a run that sees wave N is the clock's
either way. Not done: the rares of the two deepest bands are still counted at the floor's chance a wave where
the account's runs do not reach them.

CHEF'S SPICES AND HOT SAUCES ARE PART OF A GATE (build.js gatesOf option `rares`, on by default). A Chef's
Spice makes every bite heal a fifth more and a Hot Sauce brings the next bite a quarter second sooner; both are
Fortress rares, one of each in every band's pool. At max level in a plain Starfallen set (40 dry runs each,
estimates) the Fell Dungeon is cleared in 0% of runs without them, 78% with two spices, 100% with seven; the
Ancient Dungeon in 0%, 3% with the seven spices, 95% with the seven sauces too. So where the account as it is
does not clear a dungeon (or beat a mob) by training, the gate search also asks with the spices of the Fortress
bands its runs reach owned, lowest band first, then with their sauces, finds the fewest that do it by halving,
and weighs that answer with the others by its hours. Its steps are `{ pool, until }`: a hit of the band's pool
for as long as the account does not own the member, each hit giving whichever member luck has next, which the
account keeps (`walker` in build.js takes such a list as a chain does; the builder's waiting steps do the same).
For scale (estimates, no queue): that account's gate to the Fell Dungeon is one spice of the first band, seven
hits in 6 h, against 265 h for a Helm of the Depths; with the helm worn, the Ancient Dungeon asks the five
spices of bands 1 to 5: 37 hits in 533 h, the four Hot Sauces won on the way kept. The strength search asks each
set of levels once now (`leastDamage`), so a search at the top level is one trial and not sixty.

A LONG GATE IS PLANNED ONCE (chain.js chainPlan `memo`, `refused`). Many candidates stand behind the same gate
(every entry of a dungeon behind the dungeon's gate), and each measure planned the gate's steps again. A `memo`
map handed to chainPlan keeps what a chain is after each step under the steps so far, for one pick's measures.
A steps function may also be told that a step it gave cannot be taken (`refused(i, step, error)`) and is asked
again for the same place, so the builder does not cost each opening step twice on a resume.

A LUCKY COOLDOWN IS TWO ACTIONS, EACH AT TWICE THE XP (rule `lucky.progress`, measured since 2026-12-10). The
Atlas says a Lucky task resolves two actions a cooldown without a shorter timer and pays twice the XP an
action; the client's task timer counts two a cooldown; one account's recorded Lucky tasks of 7 December 2026 (an
observation) show a task of 44 ending after 22 cooldowns of the usual length, each with two results that paid
twice a normal success. So a Lucky task ends after half the cooldowns of a normal one and pays twice its XP.
Both halves of the solver had it wrong, in opposite directions. The simulator resolved two actions a cooldown
but paid each half of the Lucky XP, so a Lucky task paid what a normal one pays (in half the time). The model
of the floor and of the plans paid twice the XP a cooldown over the task's full count of cooldowns: the right
XP a task, at twice the time. Now both count two actions a cooldown at the Lucky XP each (sim/skilling.js,
sim/barter.js; model.js `lucky:` columns pay 2 x 2 x an action's XP and take two actions' share of a Lucky
slot). The floor fell from 312.6 to 228.8 hours, since nearly all its skilling is on Lucky tasks.

AN EXPORT IS ITS LOGIN MESSAGE (sim/game.js gameSim option `since`): the app stores the server's login message,
so an export taken hours later is behind the server (log count, pets, drops), while the game's client keeps the
quest list inside that message up to date. `since` = `sinceOf(export)`: every later message that carried the
log's count (the app's recorder keeps them all from the login on, as `logMessages`; an export from before
2026-12-10 has only the last message of each kind). Each names the entry it unlocked the way the game's client
reads it (a quest, a pet, an Alms reward by its slot, anything else by the mob's task or the section and the
item), which is owned too; `sim.behind` = entries of the server's latest count that nothing names.

## Step 6: the policy (`src/solver/policy/`), in progress

`play.js` is the loop around the task queue. In the game a task is always being done, and when it ends the top
row's picked task starts at once while a new row comes in. So every choice on the rows is made while a task goes
on. `play(sim, policy, { tasks, seconds, until })` asks the policy as each task starts, with the queue full and the
new row in sight (`policy.choose(sim)`, which plays through the simulation's own moves); what it sets then stands
when that task ends. A policy asked after a task's end would know more than a player can, so the loop gives it no
such look. It stops when the log is full, after a number of tasks, after a time, or at the caller's own end, and
leaves the next task on `sim.task` so play can go on.

`firstOfLane()` is the plain policy every other one is held against: in each row the first task of the kind the
lane toggle is on, no reroll, no lever, no tool.

The floor can be taken from an account under way (`gameLowerBound(game, data, { held })`, with `held` read off a
simulation by `policy/held.js` `heldOf`): it is then the floor of what is left to do. The entries owned are done
with; the XP, reroll and Barter credits, lamps, chests, scrolls and waiting Lucky tasks are at hand; quests done
ask and give nothing more; clears done count toward each Tablet (and toward no drop). Every rate stays the best
the game ever allows, so early play hardly moves it: from the account of the 9 Dec export, four days in, the floor
of what is left is 311.4 hours against 311.7 for a new account. That is the unlock ramp the floor does not see yet.
A new account's own state gives the new account's floor (tested). A thing won at a
chance for each XP gained (a pet, a lucky tool) is not helped by the XP the account already has: that XP was
gained without it, so only XP still to come rolls for it (the need is raised by the XP at hand; until 2026-12-09
the XP at hand counted as rolls, which made the plan of an account under way too short).

Two corrections to the floor made here: what comes by the day (the Lucky Stamp, the thank-you credits) is counted
by the game's clock, so a stretch of t days can hold t + 2 days' worth, and those two are now at hand from the
start (the floor did not move); and the simulator's shared skill credit pool starts at 239, as the wiki gives it.

What a thing is worth comes from the row prices of a solved programme: `economy.js` `worth(model, rowPrices)` gives
a function of `{ makes, uses }` that returns hours. On the floor itself no column is worth more than its time, and
every column in the answer is worth exactly its time. But the floor's prices cannot rank early tasks: at the best
rates the game ever allows no level gate binds, so a gate is worth nothing and a point of XP next to nothing.

`plan.js` is the price source the policy steers by: the same programme at the account's OWN rates today
(`currentRates(game, data, sim)`: each activity's action time, success, double gather, XP bonus and Lucky chance as
the simulator would play it now; an activity not reached yet as on the day it is reached), with what is left from
where the account stands and with no gift still to come (`gifts(…, { future: false })`: the floor counts every
quest's XP and the whole Alms path at hand, which would lift each skill past its first tiers for free).
`planOf(game, data, sim)` returns the solved plan with `rates` and `worth`. There the level gates bind, so the plan's
prices see the tier ramp. It is an estimate, never a proof: rates are held as they are today, a task is the middle
of its size, fights, raids and the Barter panel are still at best-ever figures, and the processing skills' XP is
counted from their actions alone. A policy is judged by the simulator against the floor, so what it steers by may
be rough; the simulator and the floor may not. To feed it, `model.js` takes per-activity rates
(`best.activity['skill/activity']`, with `yield` and `failXp`) where they are given, and `lowerBound()` returns its
`rowPrices`.

`value.js` values one queue task for the account. `taskValue(plan, sim, task, { from })` gives its worth in hours of
the plan (its cooldowns times what the plan's column of its activity makes, and one whole finished task: a column
says in `task` what of it comes by the task; a task that is Lucky already is the Lucky column with no slot to pay; a
processing task is whole actions for the inputs at hand and scrap XP for the rest) and its time (the walk from where
the account will be, the cooldowns, the bank trips of a full bag), all in expected amounts. `byWorth(planOf)` is the
first policy built on it: of every task in the rows, the one worth most per hour of its time is picked and dragged
to the top. No reroll, lever, tool or lane change yet, and slay tasks have no value yet. `plan.js` `planner(solve)`
keeps a plan until an activity is newly reached or five tasks are done.

First measure (five seeds, 24 hours of play from a new account, this branch only, no whole-game figure): against the
plain policy, picks by worth finish 66 tasks instead of 50, reach total level 104 instead of 89, and walk 48% of the
time instead of 60%. Two things it shows. Half the time is still walking, which picks alone cannot cure: node and
size levers, rerolls and teleports are next. And the plan at today's rates is a poor yardstick: nearly all of its
25,900 hours are top-tier XP at the rates of the day each tier is reached, so a day of early play moves it by about
1% whichever policy plays (25,540 hours left against 25,565).

`milestones.js` gives the milestone values: for each entry the account does not own and that unlocks something (a
tool, a pet, a cape, a lantern, a ledger, a satchel: `entries` `unlocks()`), the hours of the plan it would save if
it were owned now. The entry is tried on the account (`withOwned()`, which leaves the account as it was), the rates
of each skill's leading activity are read again, and the plan's hours on that skill are scaled by how much faster
the same output comes (`speedUp`). It is first order (each entry by itself), skilling only, and a walking speed gain
is valued on the walking still to come at the share walked so far; bag slots are named and not valued. `markValue`
is what any entry saves just by being counted. Why this is the heart of a route: an account's levels change its
rates little (success from 70% to 100% over thirty levels), what it owns changes them about twenty times over (a
10 second action against the best-ever 2, 85% double gathers, 132% more XP).

On a new account (plan about 25,900 hours; estimates, see above): the Feeble Rage Slime's Enchanted Lantern saves
about 790 hours of skilling, the lanterns of the higher masters 900 to 2,500 each, the Fortress ledgers 730 to 1,060,
the pet or the cape of all skills 735 (790 shiny or trimmed), the Globes of Skills 5% and 10% of all walking, and every entry about
4 hours by its mark alone. The whole table of 1,029 entries takes about 20 seconds.

`milestoneBonus(plan, list)` turns the table into what a unit of each thing made is worth toward the milestones (the
hours saved times the chance per unit, or the unit's share of a threshold), and a plan that carries it (`plan.bonus`)
has it added to every task's worth in `taskValue`. Over the same 24 hours (three seeds) picks with the bonus end at
total level 107 with 64 tasks and 45% walking, and with about 200 fewer plan hours left than picks without it. No
large milestone can be won in that stretch by skilling tasks alone: the first lantern drops only on slay tasks of
the Feeble Rage Slime (1 in 500 a loot roll), and a new account dies on its first Rage Slime (20 HP, unarmed), so
food, gear and combat levels come first. `planner()` keeps its last plan when a solve fails (the simplex does not
finish on every programme yet) and counts the failures.

`sim/fight.js` `fightOdds(game, sheet)` estimates a fight for whoever plans: many lives of the mob rolled by the
game's own attack code from a source of its own (the loader's `rollWith` hands back the source it replaces), giving
the mean seconds, HP lost, damage dealt and the share of lives won. On a new account: unarmed it wins no life against
any of the three slimes a Slay 1 account may be sent to (it deals 8 of their 20 to 28 HP before its own 20 are gone);
with a Copper Dagger alone it kills a Feeble Rage Slime in 48 seconds and loses 10 HP doing it. HP does not come
back between kills, so the roughly 250 on-task kills to the first lantern ask for a weapon first and then for some
2,500 HP of food at these levels (less as the combat levels rise).

The plan now holds fights and food at the account's own rates. `currentRates` gives `fights` (the odds against
every mob the account can be sent to now), `mobs` (those it beats in at least 95% of lives: the mean time and HP of
one kill), `food` (what an item an activity makes heals now) and `hp` (the HP at hand, the account's own and its
food's). In `model.js` such a mob's kill takes its own time and uses `hp`, a closed resource that food made gives,
and a food's activity uses the raw it is made of. Mobs the account cannot beat or reach yet stay at the floor's
figures, so the plan does not yet ask for the weapon that makes them beatable.

`taskValue` values slay tasks too: the walk to the mob, a fight a kill at the account's own odds and the wait for
the mob to come back; worth its kills and its end, less the HP they cost at the plan's price. A slay task the account
would not live through has no value and is picked only when a row holds nothing else: a mob it beats in fewer than
95% of lives, or more HP lost over the task than is at hand (its own and its food's).

`milestoneBonus` also passes a milestone's worth back through what is used up on the way: a unit of a thing a column
uses is worth what the column brings, by its best use (the HP a kill costs, then the food that gives the HP, then the
food's raw). `gear.js` holds the first weapon as a goal: `weaponGoal` is null for an account with a main-hand weapon, and
otherwise the main-hand recipe its levels allow, made only of things its activities make, that beats the most mobs
it can be sent to (a new account: a copper weapon of 10 Copper Bars); `goalBonus` values the bars and the ore still
missing at a share of the milestones behind those mobs; `geared(policy)` makes and wears the weapon the moment its
materials are held, and turns the slay lane on (two slay options a row) while any task it can roll would be lived
through. `route.js` `routePolicy(game, data)` puts it all together; the HP at hand is read anew at every choice, less
what a slay task under way is expected to cost (the next task is chosen as this one starts: without that the same
food was promised to two tasks and the account died 3 to 8 times a run), and a quarter more HP than the mean is
asked for (`hpAsked`).

Played from a new account (three seeds, this branch only, up to about 60 hours of play each): the Copper Dagger is
made at hour 5 to 8, the first slay task is done by hour 9 to 17, and the Feeble Rage Slime's lantern was won at
hours 36 and 51 in two seeds and not yet at hour 66 in the third (it is 1 in 500 a loot roll, and only one slay
option in three is the Rage Slime's), with one death a run.

Those runs were made on a plan with three faults, found when rerolls turned out not to add a single Rage Slime
kill (3 to 6 an hour on task over 66 hours, with or without them): nearly every task looked as good as milestone
work.

- The floor counts every mob as killed at each respawn off a slay task, since nothing proves a least time for such
  a kill. The plan at the account's own rates had kept that: 6,773 Spirit XP for every action of any skill, which
  counts toward the pets and capes of all skills, 88 plan hours of bonus on any gathering task. The plan now leaves
  those fights out (`best.offTask` false).
- The real game's model input did not carry an activity's input, so cooked food took no raw fish.
- The plan counted the floor's four loot rolls a kill on its task (the bound's reading of rule `slay.taskLoot` at
  the time, doubled for the Chaos master; the floor now counts one and two, as measured); the simulator plays one
  under the Feeble master. `planOf` now passes the
  simulator's count. The lantern therefore asks 500 Rage Slime kills on average, not 125.

With them fixed an armed new account values a Rage Slime task at about 104 plan hours an hour, fishing the shrimp
for it at 226, an ordinary task at 9 to 18 and another slime's task at 1. What is used up on the way to a milestone
(HP, the food that gives it, the food's raw) is worth its use only up to what the milestone is expected to ask, less
what is at hand (`milestones.js` `capsOf`): no fishing for a lantern whose food is already in the bank.

`reroll.js` adds rerolls: the chances of each task a fresh option can be are the queue's own (`skillingOdds`,
`slayOdds`), each valued like a task in the rows; a reroll's expected gain is the best of its fresh options where it
beats the best task the rows hold, counted in seconds of play at that task's rate; the row with the least to lose
is rerolled, its best task kept, on the lane where a credit gains most, while a credit gains at least a price that
is the policy's to set (what a credit is worth later is not worked out). `levers.js` sets the Slay pool's levers:
each mob's weight and task size, one position at a time, by what a fresh slay task is then worth an hour. Both are
options of `routePolicy` (`reroll`, `levers`).

Played from a new account (this branch only). The lantern's hour is mostly luck (500 kills on average, spread as
wide), so policies are compared by the hour of each on-task Rage Slime kill, from which the mean hour of the lantern
follows. One seed, about 85 hours of play: with the fixes alone 500 kills by hour 54 and a mean hour of the lantern
of about 51; with rerolls at 3 seconds a credit and the Slay pool's levers, 500 kills by hour 38 and a mean of about
38, no death in either. The first day is slow in every run (the first slay task is done at hour 5 to 12).

`levers.js` `tuneSkills` sets the skilling levers the same way: each skill's lever (its share of the skilling tasks,
from the shared pool) and each reached activity's weight and size levers (the skill's own pool), by what a fresh
skilling task is worth an hour. On an armed new account short of food it puts Fish three positions up (175 of the
239 shared credits), which takes fishing shrimp from 6.7% to 12.6% of the skilling tasks rolled, and makes most
ordinary tasks one position shorter. With them the same seed has 100 kills by hour 15 instead of 20 and 500 by hour
37 instead of 38 (mean hour of the lantern about 32 to 37; the run ended at 819 kills, so its tail is estimated).
Half of the time is still walking.

`planOf(game, data, sim, { only })` plans for chosen entries alone, as the account is now: only the activities it
has reached, the mobs it beats and the dungeons it clears, and nothing that is still at the floor's best-ever
figures (other dungeons, Fortress runs, the Barter panel, training the attack skills), with no walking. Its hours are what the entries take to get
now. For an armed new account the Rage Slime's lantern takes 12.2 hours: 490 kills (7.5 h), 1,222 shrimp cooked
(3.4 h) and the fishing for them (1.2 h, most of it counted on Lucky tasks). `milestones.js` `byReturn` ranks the
milestones by the hours each saves for every hour it takes. The first list for that account (196 of 1,029
milestones can be costed; about four minutes for all of them): the Rage Slime's lantern 86, the lantern of the
first Discovery chest 25, the first telescope 13, the chest's trainers 8, the first compass 7.

Both sides of that ratio are estimates of today. The hours saved are a share of a plan at today's rates (the lantern
about 4% of it): what the milestone really saves is that share of the time the route still takes, which is far less
than the plan's hours. And the hours it takes fall as the account grows. Which milestone to go for first, and when
one is better left for later, is what the search over milestone orders has to settle; it also needs dungeon and
Fortress runs at the account's own rates.

Dungeons at the account's own strength: `sim.raid(raidId, { dry })` plays a dry run (nothing paid, rolled, used up
or kept; the account, its clock and its luck are as they were) and names what the run would have used up;
`fight.js` `raidOdds` plays a number of them on luck of its own and gives the share cleared, the mean time, the
food and ammo used and the times of the clears. `plan.js` `raidsOf` asks that for every tiered dungeon the account
can enter, on a stock of the best food its levels reach, and keeps the answer until levels, gear, potions or the
kinds of food and ammo held change (about 0.6 s a dungeon for 20 dry runs). A dungeon it clears is in the plan at
the mean time of a clear (failed tries counted in) and the HP its food heals, and a Glyph at the share of its
clears that are fast enough; with `only`, such a dungeon's entries can now be costed. A dungeon it cannot enter or
never clears keeps the floor's figures, as a mob it cannot beat does. A level 70 fighter with a Platinum Dagger
clears the Feeble Dungeon in 190 s for 318 HP of food; the account of the 9 Dec export clears it in none of 40 dry
runs, with any amount of food.

The hours of an order of milestones: `phases.js` `phased` turns a row of phases into one economy. Each phase has
its own columns (the rates that hold while it lasts); what a phase makes is there in every later phase and in no
earlier one; a need can be due by the end of a phase (the unlock that ends it). `order.js` `orderPlan(game, data,
sim, [[step, …], …])` builds the phases on the real game: each group of steps is done in a phase of its own, at
the account's rates with the groups before it behind it and with what the account has reached when the phase
starts; the last phase is the plan of all the rest. A step is a milestone to win (a log entry) or a level to reach
(`{ skill, level }`: its XP is due in its phase, and the phases after it have what the level opens). A new account
cannot win the tier 1 telescope first; with Fish 10 as a step before it, the fishing to level 10 takes 2.1 hours
(743 shrimp actions) and the telescope's 125 tier 1 tasks 20.8 hours. About 2 s for one or two milestones. For an armed new account the Rage Slime's lantern
first takes 12.2 hours and makes the whole 854 plan hours shorter; that lantern and then the first chest's lantern
is 0.9 hours shorter than the other way round (what each saves on the other's phase). The hours are dominated by
the last phase, which is still at nearly today's rates, so only differences between orders mean something yet.

Fight XP at the account's own rates: where the play is held to what the account has now (`only`, `now`), damage is
the HP of the mobs it kills and a point of it pays what the simulator pays on a task that is not Lucky (half an XP
to the skill chosen, a fifth each to Life and to Dodge or Defend, at the account's XP bonuses), to either skill of
the style it fights with. The plan closes the six attack skills (the floor leaves them open, since gems pay their XP
too). So a level of a fighting skill can be a step of an order: for an armed new account Heft 5 takes 2.5 hours of
kills, Heft 10 takes 7.5, and Heft 10 first makes the whole 4.5 plan hours shorter, because the kills of the rest
are faster after it. (These readings were taken before fights were counted with food; see below.)

Fights with the food eaten in them. The plan first played each life of a mob from full HP with no food, and so
held far too few mobs for beaten: the simulator eats in a fight (auto-eat at 75% HP, a bite every 5 s, only while
a mob stands; rule food.autoEat, whose timing on the server is not published). `fightOdds` now takes `food` and
plays the lives one after the other as the kills of a slay task: HP is carried from one life to the next, auto-eat
bites by the game's own choice of food, and a death starts again at full HP. `fightsOf` gives it every food the
account's levels reach (`fightFood`), as much as a fight asks: the plan prices the HP, and who sends the account to
a fight checks the HP at hand. Readings for a new account (shrimp heals 6 of its 20 HP): unarmed it wins every
fight against the three first slimes by eating through it, at 302 s and 67 HP a Rage Slime (30 kills played in the
simulator agree); with a Copper Dagger it beats all eight slimes up to Slay 8 (four before), and the mushroom, rat,
zombie and goblin in 42% to 50% of lives, 82% with Heft and Strike at 10, 92% to 96% with both at 15. The first
weapon is therefore no hard gate but a far better order, and `weaponGoal` hangs on having no main-hand weapon.
Still rough: 95% of lives is lax for a task of 20 to 60 kills (a death cancels the task), and spirit starts full in
every life.

Counting inputs, and a weapon made as a step. With `inputs` (`planInput`, `planOf`; `orderPlan` costs every order
with it, since orders are compared with one another: the first search run left the dagger out only because an
order without an item to make was costed without inputs) every processing action takes one of its input whether it succeeds or fails, less what the
material save keeps (rule process.failInput), or runs on scraps at half its XP with nothing made (rule
process.scraps: column `scrap:<activity>`); an item is a thing at hand (`item:<id>`), free where the account holds
it, and a recipe is a column of no time (rule craft.instant) that takes its materials and pays its XP. A step
`{ craft: item }` of an order is one craft of the recipe, by the levels the account has when its phase starts, and
the phases after it fight with the item worn. An unarmed new account's Copper Dagger is 14.3 smelting actions (ten
succeed) and 20.6 mining actions. Food in every plan now takes one raw an action, not one a success.

What it takes to beat a mob: `strength.js` `strengthFor(game, data, sim, taskId, { wearing })` finds the least
fight damage whose XP, split between the two skills of the style (five splits are tried), lifts the account to
levels at which it beats the mob, and gives those levels and the Slay level the mob asks as steps. With a Copper
Dagger the mushroom asks about 31,000 damage (Heft 19, Life 16, Defend 12), the rat 35,000, the zombie 37,000, the
goblin 28,000; an Iron Dagger lowers that by a tenth to a third. Behind those steps the mushroom's trowel is an
order `orderPlan` can cost (32.5 hours of slime kills at today's rates, then 5.1 hours for the drop). The training
phase is at the rates of its start, so it is too long: levels on the way should be steps of their own.

The search over orders: `search.js` `improveOrder(start, hoursOf, { budget, drop, left })` improves an order of
steps by one move at a time while its hours fall: a step is taken out and put in at another place, the nearest
places first; with `drop` a step that does not pay is left out, and one left out is put in where it pays. An
order that cannot be had (a step before the step it needs) has no hours and is never taken, so nothing has to be
told about which step needs which. It ends where no single move helps, which need not be the best order there
is. `orderSearch(game, data, sim, steps)` is that search on the real game, each step a phase of its own and the
hours `orderPlan`'s (a few seconds an order). For an unarmed new account it puts the Copper Dagger before the
lantern. The solver used to call an order of seven phases impossible: a row that asks for nothing and that no
column can help is left short by its own tie-breaking push, and many phases have many such rows; what is left of
a row now counts only beyond its push.

The steps a search works on: `steps.js` `stepsFor(game, data, sim, { top, mobs, stride, only })` gives the first
weapon the account can make (what follows is chosen and costed with it worn), the milestones it can win as it is
now by what they return, and for the drop of the nearest mob it does not beat the levels that mob asks, cut into
steps of five levels, with the drop behind them. A first choice: milestones behind a skill's level, a dungeon or
the Fortress are no steps yet.

Costing an order faster: a resource has a row of its own in a phase before the last only where that phase can run
short of it (a column of the phase uses it, or a need on it is due there), which changes no answer; and the models
of the phases are shared between the orders of one search (a phase is the same whenever the same steps are behind
it). An order of 17 steps for a new account took about 16 s by itself, of which 10 were the solve. The solver
now leaves alone the columns where a pivot's row is zero (in a pivot and when the table is built again; the same
numbers come out), and the same order takes about 10 s, half of it the 18 phase models.

The plan for now, and the route policy following an order. `orderPlan` also returns `now`: the first phase's
columns, the account's rates, and `worth({ makes, uses })`, what a thing made or used now is worth at the prices
of the whole order. A thing made in the first phase is there in every later phase, so it is worth the price of
each phase's row of it, and a row's price is paid for no more of the thing than the answer makes through that
phase (bars beyond the ten the dagger waits for are worth what bars are worth later). `routePolicy(game, data,
{ order })` values tasks by that plan (`value.js` takes the inputs a processing task uses up off its worth), makes
and wears the order's items when it can, and leaves a step behind once the account has it. What the prices say:
every hour of play the order needs is worth an hour, whichever phase it falls in, so work whose rates no step
changes (fishing the lantern's food) is as good now as later; what is told apart is work a later step makes
faster. For an unarmed new account a Rage Slime task is worth less than nothing before the dagger (its kills
cost more food than they bring) and about its time after it.

The XP toggle. A fight pays most of its XP to the skill the toggle is on (accuracy or strength of the style
fought with), and no policy set it: every fight trained strength. `train.js` `trained(policy, { planOf })` puts
`sim.train` on the skill the plan for now pays more of its damage to (its `train:<skill>` columns) before each
task is chosen; a plan that pays no damage out leaves it. `routePolicy` does this with or without an order.

What the first runs say (estimates; a new account, 40 hours of play on three seeds, no rerolls or levers).
Following the order [Copper Dagger, Rage Slime lantern] the policy takes small skilling tasks before Rage Slime
tasks, because by the order's prices a kill for the lantern is needed work worth its own time and no more. The
policy with milestone bonuses pays each of those kills a five-hundredth of the hours the lantern saves, and so
chases it: 226 to 242 kills on task in the 40 hours against 100 to 251. A boost had later loses only its
percentage on the work done before it, which is why the search over 60 orders of 17 steps moved the plan by under
two hours. The two policies cannot be told apart by the plan hours left after the 40 hours: that figure moves
mostly with the luck of drops, and the plan of one phase falls by the whole worth of a boost the moment it
drops. A score for a stretch of play has to add up what was made at one plan's prices instead. And the plan's
hours are nearly all in the last phase, at today's rates: what makes later hours cheaper is levels, tiers and
gear, so those have to become the steps of an order.

A chain of steps costed one after the other (`chain.js`). One programme holds about 17 steps; a whole route is a
chain of hundreds (every boost, the rungs of every level), with the long grind last. `chainPlan(game, data, sim,
steps)` costs each step alone, at the account's own rates as it then is and with only what it has reached, then
moves the account on: the step behind it, and the XP the step's answer pays added with the levels that XP gives
(damage no step asked for is paid to the skill the XP toggle is on). Last comes the plan of the rest. It returns
`{ hours, steps: [{ step, hours, xp }], rest }`, about 0.3 s a step and 1.5 s for the rest. Against one programme
it cannot share work between steps, and it knows the levels gained on the way, which the programme does not. For
a new account the dagger, the Rage Slime lantern and four more boosts take 184 hours of steps and bring the
estimate from 28,567 to 24,085 hours; the total of a chain is the cost of a real route (the steps, then the
grind at the rates they leave), so it falls as good steps are added.

The chain built step by step (`build.js`). `chainBuild(game, data, sim, { first, only, skills, worth, most,
least, refresh })` grows a chain one candidate at a time: at each state the one that brings the chain's own hours
down the most for every hour it takes. The fall is measured: the hours of the candidate's steps and of the plan
of the rest behind them, against the plan of the rest as it stands (about 2 s a candidate). Every candidate is
measured once; after that only the one about to be taken is measured again, and every `refresh` steps all are.
Candidates are the entries not owned that save `worth` hours or more by `milestones.js`' reading (nearly every
entry unlocks something, 1,029 for a new account, since the game's rates rise with the number of entries owned;
the many that save only that mark are left to the rest), and for every skill the next rung of its level: the
level that opens its next activity. Most of the entries that save much sit behind a gate: a level, the strength
for a mob, a quest, a master, a dungeon. Only a quest's levels are gates the builder adds as steps (below); an
entry behind another gate is passed over until the account has grown past it.

(The first version picked by what an entry saves against what it costs, both read off the plan. Its first build,
kept here for the record, is below; the measure was wrong, as the reading after it shows.)

A first build for an unarmed new account (the dagger first, all candidates, 15 minutes): 41 steps taking 1,075
hours bring the estimate from 28,567 to 20,258 hours, and then no entry within reach returns its hours. It takes
the lanterns of the Rage Slime and of the first two treasure chests, the trainers, the telescopes and compasses
of every tier, and the chest tools. The entries that save the most are all behind gates: the Globes of Skills
(quests that ask level 70 and 80 in every skill), the lanterns of the higher masters' mobs and of the Chaos
Dungeon, the Fortress ledgers and banners.

Gates as steps, first the levels a quest asks. `stepCost` costs a quest's reward with the levels its quest asks
(`planInput` keeps the quests named beside `only`). The builder puts those levels before the reward as rungs, a
step each at the levels that open the skill's activities, because the XP of a step opens nothing inside the step:
Bard 80 and Discover 80 from level 1 cost 5,035 hours as one step on the first activities and 434 hours as rungs.
A candidate with a gate is costed and taken whole. Reading: those rungs and their reward (an instrument that
saves 71 hours) bring the whole estimate down by 1,735 hours, though the reward returns only 0.16 hours for each
hour of its gate: XP earned rung by rung is far cheaper than the plan of the rest takes it to be. So what a
candidate saves against what it costs is not the measure to pick by; the change of the chain's own hours is, and
by that measure levels are candidates in their own right: Fish to 30 takes 9 hours and brings the estimate down
by 535, to 60 takes 86 and brings it down by 1,032. The builder now picks that way.

The strength for a mob is a gate too. `gatesOf(game, data, sim, entry)` gives the steps that have to come before an
entry: the levels its quest asks, and for the drop of a mob the account does not beat the levels `strength.js`
finds (the least fight damage that beats it in what the account wears) with the Slay level the mob asks, each
skill's levels as rungs. Counted for a new account with the dagger: of the 336 entries that save 10 hours or
more, 107 are drops of mobs it cannot be sent to or beat, 54 are entries of dungeons and the Fortress, 20 are
tasks of tiers it has not reached, 3 are rewards of quests that ask every skill. (Since then gear, food, spices, potions, dungeons, Chaos
bands and the Fortress have gates too, below; a higher master's mob asks the master's Slay level as a rung.)

A build for an unarmed new account with the measured fall, levels as candidates and quest gates (before the mob
gate; 16 minutes): the chain ends by itself after 82 steps, when no candidate brings it down any more. Those steps
take 3,234 hours and bring the estimate from 28,567 to 18,715 hours. It begins with the cheap rungs (Vigor 10,
Bard 10, Plunder 10, Discover 10, Vigor 20 inside five hours), has the Rage Slime lantern at hour 17 and the
first chest lantern at hour 45, and ends on steps that gain a fraction of an hour for each hour they take (Vigor
90, Brew 99). The estimate stops falling there because what would bring it down further is behind the gates
that are not built.

Gear and food are gates of a mob's drop as well. Where no training within `reach` (a million fight damage) beats
a mob in what the account wears, `gatesOf` goes up the tiers and takes the lowest one whose plain smithed set
(`smithedSet`: the weapon of the kind held, shield, helmet, body, legs, gloves, belt) makes the mob beatable, first
on the food the account can make, then with Fish and Cook at the tier's level too. The gate is then the rungs of
Mine and Smith (and Fish and Cook) to the tier's level, the set as `{ craft }` steps, and the strength rungs in
that set. `strengthFor` takes a list for `wearing`. The lowest tier is a rule of thumb, not a proven choice: a
higher set asks more crafting and less fighting. Reading (an estimate, new account with the dagger): the Dire
Lich's lantern with its gate of 41 steps (Mine, Smith, Fish and Cook to 30, the aluminium set, Strike and Heft
37, Life 35, Dodge and Defend 28, Slay 48) takes 248.7 hours of steps and brings the estimate down by 2,362 hours.

The Fortress at the account's own rates. Until now the plan took the Fortress at the floor's figures (waves on
the clock, every band at its top chance, deposits and Fortify XP left open), so nothing an account did made its
Fortress better and the Fortress cost next to nothing. Now `sim.fortress` has a dry run (nothing paid, rolled or
kept; `clears`: each wave cleared with the host's share then; `xp`: the Fortify XP it would pay),
`fortressOdds(sim, party, { runs, seed })` (sim/fortress.js) plays a party's dry runs on a luck of its own, each
member's actions on theirs, so that the runs of two accounts differ only by what differs between the accounts,
and `fortressOf(game, data, sim)` (plan.js) gives the account's party and its 20 runs: the party that pays the
most Fortify XP a second, looked for once for each set of tiers the roles are played at by changing one member at
a time. `fortressFigures` turns the runs into one column of the model (`own` on an endless raid, model.js): the
mean time of a run, the hits each band expects on the ramp while the host holds its share, the share of runs that
clear each Banner's wave and bring in each Ledger's deposits, and the Fortify XP. What the runs reach is made by
them alone; what they do not reach stays at the floor's figures, or cannot be had where the play is held to the
account as it is. A band is had the cheaper way of the two, the account's own runs or the floor's figures (see
"Jumps" below). Fortify XP is closed in the plan: the
runs are its only source. The deposits of a Ledger are their own resource now (`deposits:<raid>/<least>`).

Readings (estimates; no Fortify tree, potions or tools). Every role skill at level 1: runs end near wave 10 and
pay about 4,700 Fortify XP an hour; at 60 near wave 45 and 24,000; at 99 near wave 83 and 51,000. The Fortress
cape asks 400M Fortify XP, so the plan of a new account, everything at today's rates, is now 111,218 hours where
it was 28,567: about 84,700 of them are Fortress runs at wave 10. That is not the cost of a route (no route grinds
the Fortress at level 1), it is what the chain now has to bring down, and it does: the Rage Slime lantern, which
was worth about 1,000 hours, is worth 15,600 (its own boost, and the Fish and Cook levels of the food it eats take
the runs deeper); Fish to 10 alone is worth 2,300. With every skill at 50 the plan is 44,587 hours, at 99 47,365
(more of it at the account's own figures: the mobs it beats, the bands it reaches). The figures of the runs are
steady to about half a percent between accounts that differ a little, which at 85,000 hours of Fortress is a few
hundred hours: gains below that, for a step that changes a role's rates, are not to be trusted yet.

Open in this: one party serves every Fortress entry; the party is not looked for again inside a tier.

Jumps. Whatever an account cannot do yet is in its plan at the floor's figures, which are far better than its own
will be on the day it can. So a plan can grow on the day the account reaches something: the hours were there
before and were not counted. For a Fortress band this was 33.2 hits rolled by two or three waves a run, thousands
of hours, where the day before the band cost next to nothing; a step that took the runs into a band looked like a
loss. A band is therefore had the cheaper way now (`fortressFigures` gives the mean hits of the runs, the model
keeps the floor's columns for every band): what the 400M Fortify XP of runs rolls on the way is the account's
own, the rest is still the floor's, and reaching a band never makes a plan longer. With every skill at 50 the
plan is 43,324 hours (19,627 of Fortress runs), at 99 47,248 (6,872). The 99 plan is still the longer one, and
that is the same jump for mobs: at 99 the account beats 59 mobs where it beat 33, and in a Copper Dagger and no
armour their kills eat about 20,000 hours of Raw Stinger fished and cooked, which the plan at 50 does not count
because it does not beat those mobs yet. Totals of accounts that reach different things are not to be compared.
So the builder measures a step with the plan after it held to the mobs and dungeons of the plan before
(`planInput({ reach: { mobs, raids } })`, `chainPlan(..., { reach })`): a mob the step newly beats stays at the
floor's figures on both sides, and the food of its fights is no loss of the step. Heft 10 for a new account: the
fall is 26,818 hours as the plans stand and 26,856 measured so; at high levels the difference is the 20,000
hours above. The chain's own hours are still those of the real plans. Armour and weapons have to be steps of
their own before those hours mean anything.

Luck XP is closed in the plan (`ledger.luck`): Lucky tasks are its source (the combat mirror is left out). The
400M of the Luck cape are about 2,100 hours of Lucky tasks at the best activities and add 57 hours to the plan
of a new account. Still left out in a plan then: the 383 first crafts and 61 first finishes of the full plan (in
it since: THE FIRST CRAFTS ARE IN THE PLAN, below), the Chaos
Dungeon's kills, the Ledgers beyond the runs' reach and four Barter almanacs (their stalls' prices are not
known): 582 to 593 of 2,368 entries.

Gold in the plan (`goldOf` in plan.js, `input.gold` in the model; the floor says nothing of gold, because Bard's
amounts are published nowhere and so have no top). An item rolled at a Plunder activity pays its gold rows by
their weights, at the amounts of rule plunder.gold as read (the lighter of two gold rows is the jackpot) with the
Coin Purses' share; Bard's gold is read as 0. `donate` gives gold to Alms for XP at once (rule alms.donate, at
the account's Alms XP bonus), and Alms XP is closed: the 400M of the Alms cape are gold. A stall action that is
paid for takes the price, at the account's Barter level, of what the stall sells, each ware alike (rule
barter.stallItems), failed or not (barter.stall), and with inputs counted what it buys is at hand; the same
action on scrap coins (`scrap:barter/<stall>`) takes no gold and pays its XP divided. A stall whose wares or
their prices nobody knows (the general stalls and the Grand Market; the farm stalls, whose unfinished potions
have no published value) is planned on scrap coins only. Found on the way: the simulator's `stallAction` gets a
price of NaN for such a ware and so plays it on scrap coins without saying so; to be made a rule or an error.

Readings (estimates; a plan of every skill at a level, no boosts). The Plunder amounts are published for tiers 0
and 10 only (patch notes; the wiki and the Atlas have none: "server-side"), and how a roll is spread over its
range is not said. Read low (the low end, tiers 1 to 9 as tier 0) the plan of a new account is 125,642 hours
(15,296 of them Plunder), read high (the high end, tiers 1 to 9 as tier 10) 116,510 (5,962); at 50: 58,365 and
47,919; at 99: 57,507 and 49,709, against 47,248 without gold. (Since 2026-12-10 the plan reads the middle of
the range; these readings are from before, and the low and high readings stay the brackets.) At 99 the plan gives 330M gold to Alms and pays
for about 106,000 fish stall actions. The thank-you reward (1,000 gold and 1,000 Alms XP every 12 hours, taken
whenever it is ready, no XP bonus on it) comes with every hour played (`input.gold.perHour`; added after these
readings were taken). The gold of the quests still to do (the gold among a quest's reward items: 15.0M over all
200 quests) is at hand with them, since a quest costs no time of its own in the model and the levels and runs it
asks are needs of the plan; a step of a chain counts the gold of the quests named for it only. For a new account
that is about 650 hours less (125,462 against 126,112, read low). A mob's loot roll pays the gold row of its
loot table (`input.gold.kills`: its share of the weights times the mean of its range with the Coin Purses'
share), but only for a mob fought at the account's own odds: a mob not beaten yet is killed at the floor's time
in a plan, and at that time its gold would be the cheapest of all (the plan of a new account fell by 9,500
hours on 352M gold from 3.9M such kills), which no fight of the account's own bears out. The simulator now adds
the Coin Purses' share to a mob's gold too (the perk row names mob drops; it did not before). Not in, gold
coming in, so the plan is on the long side: a chest's few coins (the raid data names no gold; the Barter panel's
sales came in later, see A PANEL USED UP BY ITS TRADES). Not in either, gold going out: Chaos and God processing (1M each), the Phantom and Syndicate Gauntlets
(10M and 20M), what a death costs. A stall item with no value in the item data (the unfinished potions of the
farm stalls) has no known price, the client's own price function gives no number for it: the simulator plays it
on scrap coins and counts it (`unpriced`; rule barter.stall), and throws under any other reading.

Talent points. The Delve and Fortify trees give a point for every level of their skill (rule talent.points: the
client's RaidTreeEffects module checks a node's level, the node before it and the points left, and the simulator
asks that module: `sim.talents(tree)`, `sim.talent(tree, id)`, sim/talents.js). What the nodes held add is read
by the game's own code wherever a rate is worked out, so nothing of their effects is restated. A chain takes
`{ talent: node id, tree }` as a step of no hours. The builder (`talents`, on where `only` is not given) spends
a point at hand before it looks at anything else, on the open node whose kind (tree, effect, amount) makes the
chain fall the most; a kind is measured once and stands for ten steps. A level of Fortify or Delve is measured
with the points it brings, spent by what is known of each kind: without them its XP is only owed sooner and it
gains nothing. A Fortify level can be a step now (`planInput({ fortress })`: the Fortress is played for it).
Readings (estimates): all 99 inner nodes of the Fortify tree take a new account's plan from 125,462 to 105,800
hours; its first point alone takes off about 630. Not played yet: giving a node back for 3 reroll credits.

Figures kept by the simulator. It keeps action rates, XP bonuses and fight sheets until a level, an entry or an
item changes them through it. A plan that tries a step on the account changes the client copy from outside, so
`sim.touch()` drops what is kept, and `raidOdds` and `fortressOdds` call it first. Before, the Fortify XP bonus
of a Fortress run could be the one from before the step tried (the Fortify XP talent gained nothing).

Playing a chain (policy/follow.js `chainPolicy`). The first step the account does not have is the one played;
`stepPlan` (chain.js) gives its answer; a task in the rows is worth the part of that answer it carries out (its
cooldowns up to what the answer still has of its activity or mob, Lucky or not) for the time it takes with its
walk; where no row has such a task the pick is by the prices of the plan of the rest. Talents are spent, the
chain's items made and worn, gold given to Alms and the Fortress run where the step's answer has them. A step's
own prices are not used: its programme asks for little, most rows hold nothing up, and their prices are whatever
the solver left (a shrimp came out worth as much as the dagger's ore).

WHAT THE FIRST RUNS SHOWED (new account, 30 hours of play; estimates against one seed each). The chain says the
dagger at hour 0.03, Vigor 10 at hour 0.8, the tin set at 7.6 and the Rage Slime lantern at hour 12. Played, the
dagger came at hour 5 to 11 and Vigor 10 at hour 19 to 29, with or without rerolls and levers. Three causes,
none of them a fault of the simulator:
- NO WALKING IS COUNTED IN A PLAN (plan.js: a column's hours are its actions' seconds). A new account walks at
  10 px a second and the rows send it 5,000 to 18,000 px to a task: 65% of the first hours are walking (12 tasks:
  8 to 34 minutes of walk each). Every plan and chain total so far is the time of actions, fights and runs alone.
- A PLAN CHOOSES ITS TASKS FREELY; the queue offers three a row. The step's activity is often not there, and
  what is done in its place is work for later.
- A STEP'S ANSWER LEANS ON LUCKY TASKS IT DOES NOT HAVE: the floor's allowance of Lucky slots (two days of the
  daily tools, an offer for every reroll credit held) is at hand anew in every step of a chain, so a short step
  is costed as all Lucky (Vigor 10: 272 Lucky cooldowns, 0.76 hours).
So a chain is an ORDER, and its hours are a low reading of the first hundreds of hours. Next: walking and bank
trips in the columns of a plan at the account's own speed, the queue's offers at its own levers, Lucky slots
spent once along a chain; then the follower's rerolls and levers by the step's answer.

WALKING IN A PLAN (plan.js walksOf and taskWalk, model.js `walk`; an estimate). Every task of an activity is
walked to: the mean route from where a skilling task the game rolls for the account now would be (the queue's own
odds, levers and all) to where a task of the activity is rolled (its nodes by the node levers), at the account's
speed now, and a trip to the bank and back each time the bag fills before the task's end (by the item, or by the
cooldown where an input is carried; the mean over the sizes the queue rolls). A slay task is walked to its mob. A
column carries the share of that walk its unit is of a task (a cooldown of a task of 60 a sixtieth, a Lucky
cooldown twice that), and the seconds walked pay Vigor XP (`walkXp`), in place of the XP that every hour paid for
the share of time walked so far. No teleport and no movement potion are counted, a run of a dungeon or of the
Fortress is not walked to (the simulator does not walk to them either), and nothing is said of how well a picker
chooses by place: one that takes the nearer of its offers walks less, one that waits for an activity to be
offered no less. `walk: false` (planOf, planInput, currentRates) gives the action time alone. A task is valued
by its own walk (value.js): the Vigor XP of the mean walk in a column is taken out and that of the task's own
walk and trips put in. Readings (new account, one plan at today's rates for all the play to come): 124,107 h
of actions become 193,290 h, of which 71,285 h are walked; a task of copper ore is walked for 1,391 s and
one of cooking shrimp for 977 s, against some 860 s of actions for 60 ore. The first 30 steps of the chain of 150 read
132.7 h where they read 49.1 h (Vigor 10 by hour 4, the tin set by hour 29, the Rage Slime lantern by hour 39).
A step of a chain walks to WHOLE tasks (chain.js stepPlan, `whole`): its answer plays parts of tasks, and for
each activity and mob of the answer the rest of the walk to the next whole number of tasks is added, with its
Vigor XP (the dagger: 0.70 h, the walks to one task of ore and one of bars). The rest of such a task's actions
is not counted (work done early), and no stock is carried along a chain: a set crafted piece by piece walks
anew for every piece, which is on the long side by a few hours a set.

LUCKY SLOTS AS THE ACCOUNT HAS THEM (plan.js planInput). The floor hands every account the Lucky Stamp and the
Bounty Seal and two days of them at hand (the most the game allows). A plan had kept that: a new account, which
owns neither, got two Lucky tasks a day and four at hand, and a chain got those four anew at every step (Vigor
10 as 272 Lucky cooldowns). Now a plan counts a slot a day for each of the two tools the account owns
(queue.toolsOwned), the ones ready today at hand (queue.toolsReady; model.js rules.slotsAtHand), the writ as no
offer that may roll Lucky (queue.writ as the plan reads it; the task it writes: THE MASTER'S WRIT IN A PLAN), and with `spent` (every step of a chain) nothing that is there only
once: no tool ready today, no offer bought with the reroll credits held, no Lucky task waiting in the queue.
Readings (new account, the first steps of the chain of 150, estimates): dagger by hour 0.8, Vigor 10 by hour
6.0, the tin set by hour 41, the Rage Slime lantern by hour 52.5.

THE QUEUE IN A PLAN (model.js `input.queue`, plan.js queueOf, optionShares, rowChance; an estimate on the side of
too few hours). A plan used to play any activity at any time. In the game a task done is one of the options of
its row, and a finished task brings one new row. The model counts that in amounts, not row by row: a resource
`row` (the rows at hand; every task finished makes one), columns `row:<lane>@<master>` that roll a row (no time)
and make, for every key, the chance that such a row has an option of the key (`queue:<key>`), and every task
column uses a task's worth of each of its keys: its activity ('skill/activity') or mob ('mob:<id>'), its skill
('skill:<id>') and 'any'. So of all the tasks of an activity, of a skill, of a mob, and of all tasks, no more are
done than rows offered one. Rerolls: a resource `credit:reroll` (held; one for every skilling task finished; the
thank-you reward's by the hour) and columns `reroll:<lane>` that pay the lane's price for two new options of the
lane's kind. The chances are the game's own roll (queue.js rollWeights, mobWeights): a skill by its lever weight
among the rollable skills, an activity by its weight among those at the skill's level, a mob among its master's;
a row of the Skilling lane has two skilling options and one mob, of the Slay lane one and two, one more of the
lane's kind at the Fourth Option's chance where it is owned. An activity or mob not reached yet is taken as on
the day it is reached (among those at its own level); with `now` only the masters the account can use. Levers:
see LEVERS IN A PLAN below (`levers: false`: all as they are set now; a skill is then in one row in eight at
even levers, and the top activity of a skill at 99 is one of eleven). What makes it low: a row is shared between
keys by their shares, as if no row had two wanted options (pairs of skills are not cut), a reroll adds its whole
chance, the Quests share of a roll and the death's row are left out. `queue: false` gives the plan without it;
with `spent` (a step of a chain) no row and no credit is at hand. Credits by the task are the account's own (no
Potion of Discovery is planned). Readings (new account, estimates): the plan at today's rates 190,021 h without
the queue, 213,000 h with it (555,000 tasks where it did 340,000: kills and Plunder fill the rows); the first
steps of the chain of 150: dagger by hour 3.2, Vigor 10 by hour 23, the Rage Slime lantern by hour 120. Played
(one seed each), the dagger came at hour 5 to 11 and Vigor 10 at hour 19 to 29: the chain's first hours are now
of the size of play. A set crafted piece by piece costs 4 h a piece here (each piece waits for its own rows and
no stock is carried): a set as one step is the next thing to mend.

LEVERS IN A PLAN (plan.js leverFocus, queueOf; model.js `input.queue.lanes`; an estimate). The levers can be moved
before every roll and lowering one gives its credits back (rule lever.credits), so every row can be rolled under
a setting of its own; the plan chooses how many rows are rolled each way. A row is in two parts that are rolled
apart, so that the settings of one do not multiply the other's: `lanes: [{ id, parts }]` gives a column
`lane:<lane>` (one row, one of each part, no time), and a way with `part` rolls that part alone: the skilling
options `row:<lane>` (skill levers as set) and `row:<lane>:<skill>` (skill levers set for the skill), the mobs
`row:<lane>@<master>`; rerolls `reroll:skills[:<skill>]` and `reroll:slay@<master>`. leverFocus sets levers
for one thing: what the levers hold now is given back, and from all at 0 the next pip is each time the one that
adds most to the thing's share of the roll for a credit, its own up or another's down, while the pool can pay
(shared pool for the skill levers: 25 x (2^|p| - 1) a lever; Quests and Luck stay as they are). A rule of thumb,
not the best setting proven; every setting it names can be paid. Within a skill, and among a master's mobs, the
weight levers (5 x (2^|p| - 1) from the skill's own pool; the Slay pool for mobs) are settings too: see ACTIVITY
AND MOB LEVERS AS SETTINGS below (the first form gave each activity its best share at once, which no single
setting gives). The pools are today's: they
grow by the level and the finished task, so a long total is too high by what later credits bend. The quantity
and node levers are not planned. Readings (new account, shared pool 239, estimates): Fish set for: lever +3
and three others at -1, a skill's chance of being in a Skilling-lane row from 12.9% to about 23%; the plan at
today's rates 213,000 h with the levers as set, 197,546 h with them planned (190,021 h with no queue at all),
364,000 tasks instead of 555,000; every row is rolled for Plunder (the gold of the Alms cape). The first steps of
the chain of 150: dagger by hour 0.5, Vigor 10 by hour 12.6, the tin set by hour 65.5, the Rage Slime lantern by
hour 78 (92 with the levers as set). A step alone still pays for the rows it waits for: Smith 10 on a new account
is 25.6 h, of which some 14 h are tasks done only for the next row (their XP is kept along a chain). A skip
(5 credits for a skilling task) is not a column of its own: it brings what a reroll of the Skilling lane brings.
THE QUEUE ROWS A SOLVE CARRIES (economy.js solveEconomy `active`, plan.js planRows): of some 270 queue rows of a
whole plan a few hold anything up, and the tableau's time goes by its rows. A resource marked `lazy` (the keys
of single activities and mobs; a skill's row and the row of all tasks are always there) has its balance left out
of a solve unless the caller's set has it; the rows an answer breaks join the set and it is solved again, until
none is broken: the answer of the whole programme (it is allowed there, and none is cheaper), from fewer rows.
The set is kept by the game and grows from plan to plan: a new account's plan 5.1 s whole, 2.2 s so (the first
one 5 solves, 14 s).
THE FOLLOWER BY THE STEP'S ANSWER (follow.js chainPolicy options `levers: 'answer'`, `reroll: 'answer'`; an
estimate of good play, judged by the simulator). The step being played is planned for the account as it stands
(chain.js stepPlan `spent: false`: the rows, reroll credits and Lucky slots at hand), and its answer says how the
queue is bent: the skill levers are set for the skill most of its rows are rolled for (leverFocus; left alone
where most are rolled as they are), each skill's weight levers for the activity of the answer with the most
tasks, the Slay pool's for its mob, the lane is the one it rolls more rows on, and where the rows hold nothing of
the answer and the answer rerolls, the top row is rerolled, as often as the answer does and the credits allow.
A credit is counted at what the plan of the rest says it is worth later (stepPlan `credit`: hours added to every
reroll; 20 s a credit on a new account). Readings (new account, simulated, estimates): Fish 12 alone, three
seeds: 25 to 39 h with neither, 15 to 23 h with the levers, 5 to 13 h with rerolls too. The first 16 steps of the
chain of 150, two seeds: Vigor 10 at hour 7 to 14 (19 to 29 before), the tin set at hour 64 to 85 (the chain says
65.5), the Rage Slime lantern at hour 45 to 119 (78): the chain's hours are of the size of play now. One seed
moves a step by tens of hours, so nothing finer is read from these.
LEVER CREDITS ALONG A CHAIN (chain.js: a step's `tasks`, the tasks its answer finishes by skill): the account
moved on by a step has, beside its XP and levels, one credit more in the shared pool for every level gained and
one in a skill's own pool for every task of it finished (a fight's: the Slay pool), so the steps after it and
the rest bend the queue with the pools they would have. A plan by itself still has today's pools all the way.
Reading (estimate): the stored order of 260 steps 46,718 h without, 38,365 h with (its shiny telescopes 400 to
450 h each where they were 1,900 to 3,400 h); the order is not the same in both, some of its steps cannot be had
in their old place.
ACTIVITY AND MOB LEVERS AS SETTINGS (plan.js queueOf `within`, model.js `queue.within`; this takes the place of
"each activity at its best at once" above). A way of the skilling options offers, for each skill, the chance that
the row has the skill ('skill:<id>') and the options of the skill it brings on average ('opt:<id>'); a mob way
offers its master's mob options ('opt:mob:<master>'). Each such option is rolled within its skill or master by a
column `within:<skill>` (the weight levers as set) or `within:<skill>:<activity>` (set for the activity:
leverFocus in the skill's own pool), `within:mob@<master>[:<mob>]` from the Slay pool, which uses one option and
makes each activity's or mob's share. So one option goes by one setting, and a skill's activities share its
options. Counted on average (as if no row had the same activity twice): on the side of too few hours.
Readings (new account, estimates): 212,901 h with all levers as set, 200,080 h with them planned at today's
pools.
THE CREDITS A GRIND EARNS (plan.js planOf `grown`, grownCredits, planInput `credits`; chain.js chainPlan `grown`
with `restToday`). A plan has today's pools all the way, yet a skill's own pool grows by one a finished task: a
grind of thousands of tasks has its levers at the ends for most of its length. `grown` solves the plan again
with each own pool at today's and half a credit for every task of the skill in the first answer (the middle of
its growth where the tasks come evenly). What more credits bend falls off, so the middle gives a little more than
each day's pools would: the two plans are the two ends between which the truth lies. Reading (new account,
estimates): 200,080 h with today's pools, 190,021 h grown, which is the plan with no queue at all: the log
asks 400M XP of every skill, so the work is spread over the skills much as the rolls are, and once a skill's
own pool lets one activity be most of its rolls the queue holds almost nothing up. The queue costs the early
game, while the pools are small.
THE NEAREST OF THE ROWS NEXT (plan.js nearestShare, walksOf `order`, rates.walkOrder; planDefaults.order,
option `order` of currentRates / planInput / planOf). A task's walk was the mean route from where a rolled task
ends to where the next one is: the tasks done in the order they come. Play has several rows waiting and takes
the nearest (the top row is next, and rows can be dragged: sim/queue.js). nearestShare walks a long fixed run of tasks (200,000, the same numbers every time): k tasks wait,
each at a place by the odds the queue rolls skilling tasks at; the nearest to where the account stands is walked
to and done, and one new task is rolled in its place. The result is the route walked a task as a share of the
mean route between two rolled places; every task rolled is done in the end, so the places done are the places
rolled. For two places the share is exactly 1/k (the hand test). On the real map (372 places, mean route
9,910 px): 0.81 with 2 rows, 0.71 with 3, 0.59 with 5, 0.55 with 6, 0.49 with 8, 0.44 with 11. walksOf
multiplies the route of every activity's and mob's task by the share for the account's rows (sim.queue
.rowCount()); the trips to the bank within a task are not shorter. Reading (new account, inputs counted,
estimate): 201,100 h to 181,442 h. It is an ESTIMATE of one simple rule of play, not a bound either way: the
places are those of the tasks the game rolls, not of the tasks the plan chooses to do (a plan that grinds one
activity walks less still; one that keeps a row for a far task walks more); one share stands for every place;
the two lanes are taken as one set of rows; a better rule than the nearest (a round through several rows) would
walk less.
NODE LEVERS IN A PLAN (plan.js nodeFocus, nodeCredits, tasksByKey, walksOf `nodes`, rates.nodeLevers;
planDefaults.nodes; sim.nodeFloor). A node lever says where a skill's tasks are rolled: a place's weight is
10 x 1.25 a pip like every lever's, so one place of six at the top and five at the bottom has 65% of the rolls,
not all of them. A plan solved with the credits its own tasks earn (`grown`) sets them in its second solve: for
each skill, from all at 0 (what the levers hold is given back), the next pip is the one that saves most route for
a credit over the tasks of the first answer (a task's way to a place and its own trips to the bank from
there), a place up or down (a pip that costs nothing first: a node lever is
free up to its bank's diary tier), while a pip saves anything and can be paid. The credits for it are what the
skill's weight levers cannot use (nodeCredits: the own pool less every weight lever of the skill at an end), so
any node setting can be paid beside any weight setting a roll is given. The tasks are then rolled by the new
levers, where the account stands too, and the share of the nearest row is measured on those places. Reading
(new account, inputs counted, estimates): 173,089 h to 163,444 h (165,634 h by the way there alone); Plunder, Smith, Craft, Imbue, Brew, Discover
and Vigor have every lever at an end, the others 6 to 23 of 22 to 42. A rule of thumb, not the best setting
proven; on the side of too many hours where a node pip is worth more than the last weight pips, on the side of
too few with the mean pool (as `grown`). The first solve (today's pools) has no node levers: a new account's
ten credits all go to weights. The follower does not set node levers in play yet.
QUANTITY LEVERS IN A PLAN (plan.js pipFocus, taskWorths, walksOf, rates.quantityLevers, an activity's `size` in
its figures; model.js: `size` of an activity's own in place of its kind's). The quantity lever of an activity
adds 10 actions a pip to the base its tasks are rolled around (60 gathering, 40 processing; half to one and a
half of it): at the top a gathering task is 110 actions on average, not 60, so the same work is 45% fewer walks
to a task (and more trips to the bank within one). In the second solve of a `grown` plan the quantity levers of
the activities with tasks are set together with the skill's node levers, from the same credits (nodeCredits),
pip by pip (pipFocus: the generic rule nodeFocus is now a case of): the pip that saves most of what the skill's
tasks walk for a credit. A task that is worth more than its walk by the first answer's prices (taskWorths: what
a task brings beyond its actions, less the queue's options it takes) is not made bigger, and no task is made
smaller here (SMALL TASKS, below, is the lever down, for a step that wants tasks). Reading (new
account, inputs counted, estimates): 163,444 h to 152,345 h; 83 of 152 quantity levers at the top. Left out:
the mobs' quantity levers (the Slay pool), smaller tasks for the telescopes' steps.
SMALL TASKS (model.js `small:<key>`, `room:<key>`, an activity's `small: { size, walk }`; plan.js smallLevers,
queueOf's `:small` settings, planDefaults.small). Many things come by the finished task, whatever its size: a
telescope's roll, a row, a lever credit. With the quantity lever down the same actions end more tasks (a
gathering task of 10 actions at the bottom, not 60). In the model the actions' columns stay as they are, at the
size they have; `small:<key>` is one task more for the same actions: `room:<key>` holds how many there can be
(S / small.size - 1 for every task of S actions; a Lucky task stays as it is), its time is what the small
tasks' walks take beyond the walks already in the actions' time ((W1 x S0 - W0 x S1) / (S0 - S1) seconds), and
it makes what a finished task makes. A mix of the two sizes is exact. In the queue a small task is an option of
its own ('skill/activity@small'), rolled under a setting that has the activity's quantity lever down and its
weight levers set from the credits that leaves (within '<skill>:<activity>:small'): the task more takes the
small options of all the small tasks it stands for and gives back the options the actions took. smallLevers:
the lowest position a skill's own pool pays (a new account's ten credits: one pip). Only in a plan of some
entries alone (a step of a chain): in the plan of all that is left the tasks come with the grind (small tasks
gain 84 h of 152,000 there, and the solve takes three times as long). Readings (estimates): a new account's
first telescope 32.9 h to 28.5 h; telescope_t3 at step 39 of the stored order 162.4 h to 137.5 h (most of that
step is turning rows that have no tier-3 task: 120 fights and some 300 other tasks as fill). Left out: small
fights (the mobs' quantity levers, the Slay pool), small Lucky tasks; the follower does not move quantity levers.
A SOLVE FROM THE ANSWER BEFORE (lp.js solveLP `warm`, `basis`; economy.js solveEconomy `warm`; plan.js
planWarm). The builder solves thousands of plans that differ by one step, and each solve from nothing took 3 to
5 s (800 rows, 2,700 pivots). A solve can begin from the basis of another: lp.js builds the table for it. Where
its corner is not feasible in the new programme, each column that stands below nothing gives its place to its
twin (the same column with its sign turned, standing as far above nothing), phase 1 drives the twins out with
the stand-ins, and phase 2 goes on from there. Where the basis is no basis here, or the solve from it does not
come through (no feasible corner found, unbounded, round-off), the solve is from nothing as before: "nothing
satisfies it" and "unbounded" are only ever said by a solve from nothing. The answer is proven the same way
either way (checkBound on the programme's own numbers), and its value is the programme's optimum; which of
several equal corners carries it can differ. economy.js passes a basis by NAMES (a column's id, a row's key), so
it serves a programme with other columns and rows: names that are gone are left out, rows nothing stands for
get their unit columns. planWarm(game) keeps the last answer of a plan of all that is left; planOf and the
chain's rest begin from it (a plan of some entries alone does not). Readings at step 106 of a chain: the same
plan again 0 pivots; three levels more in one skill 0 to 14 pivots, 0.2 to 0.6 s against 3.4 to 4.6 s, the same
hours; a new account's plan after another plan and back: the same hours to the fourth decimal.
A BASIS THAT DOES NOT FIT IS MENDED (lp.js `mend`, result `mended`; economy.js `warm.keys`). With 1,400 rows that
come and go (a gate met, a balance let in), the names shared with the plan before were often no basis of the new
programme: too many or too few of them, or the rows left without a column were guessed wrongly (the first rows
with no slack in the basis got unit columns, not the rows that had come in), and the solve fell back to one from
nothing: 3,000 pivots and 8 to 10 s for a new account's plan after one level step, and every round of a plan's
own solve (the rows it lets in as they break) from nothing too. Now a row the programme before did not have
stands on its unit column, and what is still no basis is mended in lp.js: surplus and unit columns each on their
own row, of the programme's columns those that do not hang on one another (elimination, largest entry first),
and the unit column of every row left over. Readings, a new account with a Copper Dagger: the first plan 14.7 s
(was 33.5 s; 2,790 pivots, was 11,562), Fish 9 levels up 4.6 s (was 19.4 s), back 1.3 s (was 10.1 s), Slay 5
levels up and back 0.5 and 0.6 s (was 1.0 and 9.9 s); the hours are the same to the hour in every case.
TRIAL FIGHTS AND RUNS ARE KEPT FOR EVERY STATE (plan.js keptAt, fightsKept, raidsKept). The odds of the fights
and of the dungeon runs were kept for the account's last state only, so a builder that tries a step and puts
the account back played the account's own fights again after every candidate. They are now kept by the stamp
of the state (what the odds hang on, as before) for the last 64 states of a sim.
TRIAL RUNS KEEP WHAT THEY WORKED OUT (play.js raid `dry`, fortress roleNow). A trial dungeon run used to mark
the account as changed when it ended, so each of the 20 trial runs behind a dungeon's odds worked out every
fight sheet again; now it does so only when the run itself moved something the sheets hang on (a potion charge
spent). That also mends a fault: after a trial run that used up a potion, sheets worked out without the potion
could stand for the account put back, and the next run was fought without it. A Fortress run reads a role's
action times and chances once and again only after a level, not for every bag.
THE GAME'S SUMS KEPT (sim/kept.js keeping). Several of the game's own functions go through every item of the
game each time they are asked for what the account owns for a skill (its tools' action time and success sources,
its XP bonus, its Lucky tool bonus, its combat bonus). keeping(d, fn) runs fn with each of them asked once for
each skill and puts the game's functions back. It is used where nothing they hang on changes meanwhile: while
currentRates reads every activity (an activity not reached is rated at its level, and the XP bonus reads the
Luck and Alms levels for the perk tiers, so its answers are kept apart by those two levels), and in strengthFor
for all of them (its trials change levels only: since a fight is fed by the plan's choice, each trial also reads
what the account's food takes to make, which asked the tools' sums 114 times in one search and took a sixth of
the builder's time). The numbers are the game's own. A step's plan at step 60 of a chain: 0.40 s to 0.16 s, the same hours.
THE REDUCER AND THE EXTENDER AS WORN (model.js rules.worn; plan.js planInput). FAULT fixed 2026-12-10: the floor's
rules have the best Reducer of the game (a kill counts twice toward its task, 60%) on the tasks it counts and the
best Extender (a kill does not count, 60%) on a Lucky task's kills, and every plan had taken those over: a new
account's slay tasks were 1.6 times too short in kills, with more walks a kill and more rows, credits and tasks
than it has. A plan now reads both from the loadout the account fights with (game.modules.SpecialEffects
.getEquippedSpecials; one slot holds either) and says so (rules.worn): every kill, a Lucky one too, counts
(1 + reducer) x (1 - extender); a clear waits for the mob except a task's first; a Lucky kill takes its share of a
slot by the kills such a task has. The floor is as it was. Reading: a new account's plan (grown) 152,350 h to
159,495 h. Wearing one is not planned yet (they come from treasure chests; the special slot is no gear candidate).
THE BARTER PANEL AS THE ACCOUNT HAS IT (plan.js currentRates `panel`). FAULT fixed 2026-12-10, the second of the
kind: a plan's panel was the floor's (the top Barter level, every Trader's Notes, the best XP bonus, a Potion of
Discovery on every task, the Penny: 20,649 XP for ten credits), so a new account's 100M Barter XP came from
4,843 panels and no Barter task. A plan now has none below the level that opens the panel (10), then the game's
own barterPanelXp at today's Barter level with the Notes owned and the talent (level x (10 + 10 a step): 100 XP
at level 10), no XP bonus (rule xp.bonusScope as the plan reads it), two credits a Barter task, one a slay task
with the Barter's Penny (which the simulator now pays too: the client's tooltip of the charm). The trades that
use a panel up (5 charges a level) are still not planned: counted as no time. `optimistic` names combat and
raids only. Reading: a new account's plan (grown) 159,495 h to 163,309 h.
A PANEL USED UP BY ITS TRADES (sim/barter.js panelSales; plan.js panelWays, rates.panel.ways, option `trades`;
model.js columns `panel:<way>`). A panel's XP is paid with its last charge, so a plan now has a panel only as a
way of trading all its charges, and the gold of those trades is the plan's: 'sell', every charge to the sell row
with the highest price a unit (value x modifier), and 'sell:resource', the same among the resource rows alone.
Both can be played whatever is rolled; a panel with no such row is left, and pays nothing. panelSales works the
means of one panel out from the rules as read (rows drawn apart, every item of a row's type alike, either side
alike, the modifier even over its range: barter.panelOdds, ASSUMED by Steven's ruling; prices by barter.panelPrice
and barter.panelGear: the value of a piece of equipment, 0.75 of its materials, is Steven's ruling of 2026-12-11,
seen on one row of one account): the chance a row of each value is the highest, by the other rows' chances of staying below
it, the modifier at 240 points of its range (within 0.2% of 2 million sampled panels). A piece of equipment sold
is crafted to be sold (no time), so a way takes its materials and pays the craft's bare XP. An ESTIMATE all
through. Readings: a panel at Barter 99 with all pool skills at 99 pays 1.41M gold sold to its best row (97.7%
of panels) and 0.13M to the resource rows alone (87.5%); at 80, 0.42M; at 50, 46,000; at 25, 3,800. Plans of all
that is left, no queue: all 99 in Starfallen 51,416 h to 45,698 h (Plunder 10,036 h to next to none; 750 panels
pay 268M of the 324M gold given to Alms); with the resource rows alone 47,037 h, with equipment at half the
value read 46,981 h, so three quarters of the gain do not hang on the unknown value. All 50 in Titanium 296,771 h
to 296,797 h (its panels pay too little to be traded, and their XP is no longer free); a new account the same.
Not in it: the one piece of a kind a sale leaves, and the Barter level a panel was rolled at
(buying, the row chosen by what its items cost the plan, and Trader's Charm: see PANELS TRADED BY THE PLAN'S OWN
PRICES).
A step of a chain (a plan of what is had now) sells panels too, where it counts what things take: the ways are the
account's own. (It had no panel at first, so a step that costs gold made it the slow way while the plan around it
sold panels.) The builder's tests run without the queue, where a plan has its tasks, and so its panels and their
gold, for nothing: there the Chaos body gains 41 hours less than its step costs (5 hours more before the sales);
with the queue, as a route is built, it gains 1,655 h of 28,176 (an estimate), and its test runs with the queue.
PANELS TRADED BY THE PLAN'S OWN PRICES (sim/barter.js panelTrades; plan.js panelPriced, panelRounds, option
`trades`: true, 'sell', false; model.js a way's `paid` and `makes`). Steven asked (2026-12-11) whether buying on the
panel is worth it. Measured at the prices of the all-99 plan: at most 75 h of 47,191, and no piece of gear is
worth its price. What the measure showed beside it is far bigger: 'sell' takes the row with the highest PRICE, and
most of that gold is what the items sold cost the plan to make (a panel's 1.41M gold is worth 21 h there, its items
20.3 h). So a panel's charges now go to the row worth the most a unit AT THE PLAN'S PRICES: a sale its gold less
what the item costs to give, a buy what the item is worth less its gold, and nothing where no row is worth it.
panelTrades works such a choice out exactly as panelSales does the highest price (each row's worth a line in its
modifier; the chance that every other row is worth less from sums kept over the classes in order; the modifier at
240 points; hand-worked cases in its test). No one such way is the best: the prices move as the plan uses a way
(the XP that comes with the making runs out, gold gets cheaper). So the plan is solved in ROUNDS (planOf with
`trades` true and `inputs`, not `only`): solve, make the way of the answer's prices, add it as a column, solve
again; a mix of ways is a plan that can be played (each panel by one way). The prices a way is made by:
  gold: its worth in the plan (a coin earned, with the Coin Purses' share);
  a unit given: the item's worth, and where the plan makes none and has none to spare (its price there says
    nothing), that plus the least any column that makes it falls short of its cost; a piece of equipment, crafted
    to be sold, its materials less the worth of the craft's XP;
  a unit bought: the item's worth; and a panel is traded at a loss a unit that its XP makes good.
The plan's prices jump from round to round and ways made by each in turn come to rest slowly, so a way is first
made by the prices drawn four fifths towards those of the way before, then by the plan's own. A way is kept (its
prices, for the game: 24 of them, the one longest out of an answer goes first) when it is worth more than a
thousandth of an hour a panel beyond its credits; the rounds end when none is, when two in a row bring less than
a hundred-thousandth of the hours, or after 40. Every later plan has the ways kept, at its own account's panel; a
step of a chain and the plan after it (chain.js) take them as they are and make none, so a candidate and the plan
it is measured against have the same ways. Readings (ESTIMATES; frozen plans of all that is left, with the queue):
all 99 in Starfallen 47,191 h by the highest price, 45,733 h (679 panels earn 325M and pay 17M: stingers, mantas
and lobsters bought); without the queue 45,698 h to 44,270 after 15 rounds and 44,216 after 50, no less after.
All 50 in Titanium 354,479 to 353,950 h (2,663 panels where there was 1: lobster, squid and octopus bought, 11,000
each). All 25 in Iron 3,789,603 to 3,762,531 h (230,000 panels, 76M gold paid: crab, ore, essence). A plan's first
solve of a game takes 15 to 40 rounds of 1 to 2 s; asked again, 2 or 3. Not in it: the one piece
of a kind a sale leaves; a row's charges split over two rows (never better at fixed prices).
TRADER'S CHARM (panelTrades `charm`; plan.js traderCharm: d.unlocks.barterCharms.traders_charm, a quest's reward).
Once a panel, one row goes to its other side and its modifier is drawn again from that side's range (sim/barter.js
charmRow). An account that owns it plays every way with this rule: of the rows that are NOT the best, flip the
one whose other side is worth the most beyond the best row on average; all charges then go to the better of the
two. (On 200,000 sampled panels at the all-99 plan's prices the best flip of all was the best row itself in none,
and this rule was worth 1.2321 h a panel against 1.2325 for the best flip of all, and 0.7347 without the Charm.)
Worked out exactly as the rest: a row that is not the best is of a KIND (item, side) with the chance its class
gives it below the best row's worth; kinds are ranked by what their other side promises, and the chance that
kind j is the one flipped is the chance that all those rows are of kinds no higher than j less the same for the
kind before. The gold of a flipped row is the exact mean of its rounded price (the integral of floor). The share
of panels that go to a flipped row is worked out at 400 worths of the best row for each type of row (cells of
equal chance) and read off between them: at every point of every class one panel at level 99 took 15 s, this
way 0.2 s, the same to four digits. Tests: hand-worked cases, and 400,000 sampled panels played by the rule
(rollPanel, charmRow) on a small world, both sides traded. The 'sell' ways of an account with the Charm are the
same rule by price alone (a buy row of a dear piece is flipped to sell it).
THE PROOF ON ZERO-COST COLUMNS THAT FEED ONE ANOTHER (lp.js checkBound; economy.js `unproven`). FAULT found with
the ways above, 2026-12-11: a plan came out at 96,038 h whose answer cost 354,057 h. A way that buys a thing and a
way that sells it are zero-cost columns in a ring (the thing, gold); checkBound moved an overrun of 1e-15 on one
onto the row it draws on most, which put the other over by a little more, and so round the ring a thousand times:
prices 3 times too high, scaled down to 27%. Now the overrun goes to a row that no zero-cost column feeds where
the column draws on one (here: the credits, made by tasks), and the bound is the value again (kept programme
solver/lp-proof-ring-1.json). And an answer whose prices prove less than 99.99% of what it costs is solved once
more from nothing; still unproven, it is a fault of the solver and stops the search that asked.
A ROUND-OFF COEFFICIENT AND THE SCALE (lp.js SMALL). FAULT found by that stop the same day, in a step's plan of
82 rows: "it costs 1,262.1, the prices prove 1,191.5". One panel way sold 1.6e-15 tin ore a panel. The rows and
columns are scaled by the geometric mean of their largest and smallest entry, so that entry blew the tin ore row
up 20 million times, and a price of -0.0028 h on it was "zero" in the scaled table: the answer was the cheapest,
but its prices were no proof of it (on small programmes made by trial the same thing left answers that were not
the cheapest: 20 h for what is free). Now an entry of 1e-10 of the largest of its row or column, or less, does not
count for their scale (tests in solver-lp: four small programmes, and the kept one, solver/lp-tiny-coefficient-1.json).
Not done: checkBound cannot mend an overrun of a zero-cost column that uses nothing (it would have to lower a
price, not raise one); no column of a plan is like that.
THE MASTER'S WRIT IN A PLAN (model.js `write:`, `slot:writ`, rules.writsPerDay / writsAtHand; plan.js walksOf
`written`). The writ replaces the picked task of a queued row by a skilling task of the player's choice, once a
day; a plan had counted it as nothing. Now, where the account owns it and the plan counts the queue: a writ comes
by the day (every column makes a 24th of one by its hour; today's is at hand, not in a step of a chain), and each
activity the account has the level for, at any of its places, has columns `write:<key>` (the writ's lever at its top)
and `write:<key>~1` (at its bottom): the activity's own actions, ending tasks of the middle size of that lever's
range, each task with the walk to the nearest place (its route and the bank trips of that size, not
shortened by the choice among rows), taking a row as any task does but NO option of its activity, and a writ. A
written task is never Lucky and takes no other tool. A PLACE NOT STOOD AT YET: the writ writes only for a
discovered place (rule queue.writ, unknown which places the game counts; the plan reads: stood at, sim.seen), and
a plan first counted only those, so along a chain (which does not move sim.seen) the writ wrote nothing. But such
a place is no dearer: when a task is done the account walks there (sim.walk; standing at a place discovers it
under any reading of the fog), writes a queued row for where it stands, and plays it with no way left to go: the
walk the written task has anyhow. So every place counts, whatever the account has seen; whoever plays the plan
has to make that walk before writing. Readings (ESTIMATES; frozen plans of all that is left, with
the queue, panels by the highest price): all 99 in Starfallen 47,191 to
46,662 h (1,945 tasks written, one a day: whale and stinger fishing, Starfallen ore and bars); all 50 in Titanium
354,479 to 342,609 h (14,276 written: lobster cooked and fished, 0.83 h saved a writ: the rows that offer them
are rare and every other row is a task of something else). Not in it: the Bounty Seal or the Lucky Stamp on the
same day's other tasks is as before; a written task on scraps; which row is given up (the plan counts amounts).
THE FORTRESS HOST'S ROLE: EXCHANGED WITH A CLONE'S, AND CHANGED DURING A RUN (plan.js fortressOf; sim play.js
fortress `swaps`; rule fortress.swap, measured). FAULT in the party search: it moved one member's role at a time,
and only the host's own actions pay Fortify XP, so a party with the right roles and the wrong member as host was
where it stopped: at level 99 the host stayed on fish with a clone on farm, where the same roles with the host on
farm pay 10% more (53,782 to 59,264 Fortify XP an hour; 4% more at level 50; nothing at the other levels read).
Now the search also tries the host's role exchanged with each clone's. Checked against all 350 parties of five
roles played outright (three runs each, the best eight twelve more): within 0.6% of the search at ten of eleven
levels, 3% better at level 10. THE CHANGE: the host can change its role during a run, the clones cannot.
sim.fortress takes `swaps`: [{ at: seconds, to: role }]; a change takes hold with the first bag the host sets out
on once it is due, which costs nothing (the bag is in; from the centre to the new spot is a bag's first leg). A
change with things in the bag (turned in on the way, raws at a third) is not played. fortressOf looks, once for a
set of tiers, for one change: one role, then another from 0.15, 0.3, 0.5, 0.7 or 0.85 of the run's time on (six
runs each on the same luck, kept where it pays over half a percent more); an account then plays it, due at that
share of the mean time of its own runs without it, only where its own twenty runs say it pays more (result
`swap`, `fixed`, party.swaps). Readings (ESTIMATES by dry runs, all skills at the level, no gear or tree): gain
of the change 0 at levels 1, 30, 50, 60 and 90; 0.8% at 10, 5.0% at 20, 1.5% at 40, 0.9% at 70, 1.5% at 80, 0.2%
at 99. On the side of too many XP by the choice between two measured figures on the same runs (less than the
runs' own noise of about half a percent). Not looked for: two changes, a change by what the battle needs, the
clones placed again with the change in mind (tried at 99: nothing beyond the exchange).
THE FOOD OF A CHAOS DUNGEON RUN IS THE PLAN'S CHOICE, AND ITS DRY RUNS (plan.js chaosOf `ways`, `early`,
CHAOS_EARLY; fight.js raidRuns; play.js raid `dry.waves`). FAULT found in a chain: a step that took a special of
the first Chaos band cost 488 h where its neighbours cost 7 to 33 h. chaosOf played its runs on the food that
heals most of those the Cook level reaches, and that account (Cook 60, Fish 57) cooks manta and cannot fish it:
raw manta came as a 0.9% row of the octopus catch alone, and the plan fished 48,000 octopus for it. Now chaosOf
plays the runs on each food worth carrying (raidFoods: the cheapest to make per HP and every one that heals
more), each way on its food alone, and the plan takes the mix of kinds it likes ('run:chaos~<wave>' the food that
heals most, 'run:chaos~<wave>#<food>' the others). On an account made for it (all 55, Fish 57, Cook 60, titanium
set) the plan of one such special fell from 233 h to 57 h, with a few runs still on manta: what the by-catch of
its own fishing gives. A band is the account's own (`sole`) by the runs on the food that heals most, as before.
A run reset at a wave leaves the host short of full HP, and the next run begins as the host stands: each kind of
run owes the food that makes that up (its `short`, as the wave's row tells it, less the Food Saver's free bites),
as a tiered dungeon's clear does. Before this a reset cost only what was eaten during the run, which was about
half of what a run reset at wave 20 takes on the account above. A host that is down when the run ends comes back
full (rule raid.death as read) and owes nothing. Not in it: a run on two foods, and a run with no food.
A PLAN'S RUN STARTS FRESH (fight.js raidRuns; play.js raid `dry.fresh`). FAULT found by reading where the hours
left after a stored chain go: a Chaos Dungeon run reset at wave 10 ate 630 HP of food and the next twenty waves
30 more. The dry runs started as the account stood, and the steps of a chain are planned, not played: the
account of a chain stands for ever at the HP and spirit it began with (20 HP and 1 spirit, where level 70 has
140 and 70), and a clone starts as the host stands (raid.clones). So every run of every dungeon began with five
members at 20 HP and ate them up first, about 550 HP a run at level 70, and a party that begins so is wiped
sooner than one that begins whole, which makes a dungeon ask for more strength than it does. Now every dry run
behind a plan's figures starts fresh: the host at full HP, which is what the run before it owes its food for
(`short`), and with no spirit, since nothing gives spirit back between runs (the cautious side: against full
spirit a run costs under 1% more, less than the runs' own noise). A run played for real starts as the account
stands, as before.
THE LUCK OF A DRY RUN. A chain test then failed: with Dual Wield worn the rest of the game was 2% longer than
with it owned, where the special only adds strikes. The ten runs of the two states were played on one luck after
another, so the first extra strike sent every later run onto other waves, and what a run takes hangs mostly on
its waves: food to wave 10 came out 40% apart where 200 runs say 4% less with Dual Wield. Now every dry run of a
dungeon is played on luck of its own, made from the seed and the run's number, and a Chaos Dungeon run's waves
on another luck made the same way: run i meets the same waves whatever the account is. On that account what the
two states differ by moves a seventh as much from run to run (seconds to wave 10; a quarter for the bites), and
Dual Wield worn is the shorter again. This mends the comparison of two states, not a state's own figures: ten
runs put what a run to wave 10 costs with its food off by an eighth (heavy-tailed: 9% with 100 runs, 3% with
400). So more runs are played of the first waves alone, where a plan resets most of its runs and a run is
through soonest: 200 runs in all reach wave 10 and 60 wave 20 (CHAOS_EARLY), each the same run as its number
played out would be up to there, and a kind reset at a wave is the mean of every run that goes that far. Under a
second for a state. The kinds reset deeper and the run to the wipe still hang on ten runs.
THE LUCK OF A FIGHT'S LIVES (fight.js fightOdds). The same fault in the fights of slay tasks: the hundred lives
of a mob were rolled on one luck from first to last, so the first roll that fell otherwise in another state of
the account sent every later strike onto other luck. What a kill costs with its food is off by about 4% on a
hundred lives either way, and two states were compared with nearly as much noise: a level more of Strike, worth
under 1% of a kill, came out 3% up or down; Dual Wield, worth 11%, 5 to 7% up or down. Now every strike, the
player's or the mob's, is rolled on luck made from the seed, the life's number, the side and the strike's number,
so two states meet the same luck strike by strike however many rolls a strike takes: the level of Strike is told
to 0.4 to 0.7%, Dual Wield to 1.3 to 2.2% (four mobs, a level 50 account in a Titanium set, forty seeds). A
state's own figures are as rough as before.
ROWS THAT STOP A COLUMN ALL BUT TOGETHER (lp.js, the row to leave on; TIE). FAULT found by the same stop, in the
route rebuild on 0dd7559: a step's plan of 747 rows cost 0.4857 h and its prices proved 0.3815 (kept:
solver/lp-close-tie-1.json; the answer was right, its proof was not). Rows were a tie when what they let through
of the entering column differed by 1e-12 or less, and of a tie the larger entry left. A column with entries of
1.5e7 and 2.2e7 on two rows that stopped it 1.6e-14 apart left on the second, and the first came out at -2.5e-7:
beyond what a rebuilt table lets pass. Six columns in turn did that from the same corner and were left out for
the rest of the solve, the surplus of two task rows among them. Now the row is taken in two passes (Harris): how
far the column can go before some row stands more than TIE = 1e-12 below nothing, then the largest entry among
the rows that stop it by then. So no row is left more than 1e-12 short, whatever the size of the column. All five
kept programmes now solve with no rebuild failed and no column left out.
A ROW A HAIR BELOW NOTHING IS SETTLED FOR GOOD (lp.js settle). FAULT found by the same stop the same day, in the
route rebuild: a step's plan of 772 rows cost 0.5208 h and its prices proved 0.3459 (kept:
solver/lp-banned-column-1.json). A table built afresh lets a row pass that stands within 5e-8 below nothing, and
set it to nothing in the working table only, so it came back with every rebuild. The surplus of the Starfallen
ore row was worth entering, entered on such a row (-8e-9) with a pivot of 0.15, and so stood at -5.3e-8: beyond
what a rebuild lets pass. The solve went back, rebuilt more often, and at last left the column out for the rest
of the solve: "optimal" without a column the answer needed. Now what is missing on such a row is put on the
right-hand sides the tables are built from (the basis's column of the row times what was missing: the same kind
of push every right-hand side has from the start), so the row stays at nothing. This is also the root of "the
simplex lost its accuracy" of 0817311: that kept programme now solves without being taken up again (`again` 0;
the way back stays). An unproven answer now carries its programme on the error (`programme`; lp.js faulted hands
it on), for whoever catches it to write down.
A SOLVE THAT LOSES ITS ACCURACY IS TAKEN UP AGAIN (lp.js solveLP, result `again`; orElse, faulted; economy.js). FAULT
found 2026-12-11 on the step plan of the Chaos body: one of its programmes (708 rows, 1,848 columns, kept with the
project's data as solver/lp-lost-accuracy-1.json) came to a corner where a row stood a little below nothing,
within what a rebuilt table lets pass; every pivot from there made it stand lower, every rebuild sent the solve
back, and after 60 of those it threw "lost its accuracy". The builder took the error for "cannot be had" and the
candidate fell out of the table without a word. Now (1) the solve is taken up again from the corner it had
reached, as from a basis given: the rows below nothing give their place to their twins and phase 1 mends them
(once, on that programme; the answer is proven as any other); (2) an error of the solver is marked (`fault`) and
no search takes it for an answer about the plan: chain.js, build.js, follow.js, milestones.js, order.js and
search.js throw it on, so a builder stops where it used to drop the candidate; (3) the rounds of one solve (the
rows let in as they break) begin each from the round before also where the caller keeps no answers: the Chaos
body step plan, 112 rounds, 125,800 pivots to 19,300 and 82 s to 33 s, the same hours.
XP EARNED ONLY ON WHAT THE ACCOUNT DOES (model.js `best.earned`, `both`; plan.js planInput). FAULT fixed
2026-12-10, the third of the kind and by far the biggest: a mob the account does not beat and a dungeon it does
not clear were in every plan at the floor's time WITH their XP, their damage and their tasks. So the Delve cape
(400M XP) was some 60 hours of Ancient runs in the plan of an account that clears the Feeble Dungeon at most,
nearly all combat XP was damage dealt to Chaos mobs at the top damage rate, and tasks of mobs it cannot beat
were the quick fill that turned its queue. The same mistake as the 352M of mob gold before (gold was kept to
the mobs at the account's own odds then; XP was not). Now, in a plan: where the account beats a mob of its own,
a kill of one it does not beat is its loot rolls at the floor's time and nothing else (no Slay, Spirit or combat
XP, no damage, no gold, no task: no row turned, no credit, no Lucky slot; no Lucky kill); where it clears a
dungeon of its own, a run of one it does not clear is a run and no Delve XP. An account with no source of its
own of a kind (it beats nothing; it clears no dungeon) keeps the floor's figures for that kind, XP and all:
there is nothing else to read. `rates.earned` = { kills, delve } says which. The floor is unchanged (it is a
bound: everything at its best). What a plan still counts at its best: the time of the rolls and runs that only
what is out of reach gives (after 207 steps of the old order some 4,200 h of it), and the Chaos Dungeon.
A plan held to a reach (`reach`, the builder's measure of a candidate): what the account newly beats or clears
keeps the floor's way beside its own (`both`: `kill:<id>@far`, `run:<id>@far`), so its rolls and runs cost no
more than before it reached them, and the XP it now earns there on its own is the gain that shows. Before, a
held plan put the newly reached back at the floor's figures, XP and all, and no step could gain by reaching.
Readings (estimates): an account at level 99 in every skill in the tier 10 smithed set, nothing else owned:
27,992 h to 53,723 h (fights for combat XP 17,400 h on the Fell Lesser Demon, Delve 9,700 h of Feeble runs: it
clears the Feeble, Dire and Savage dungeons and is wiped in the Fell one; the Fortress 6,500 h; Plunder 3,700 h).
A new account as it is: 163,309 h to some 9.1 million hours (its three slimes at four minutes a kill): the
figure of an account that never arms itself, which a chain's first steps bring down by millions. Every chain
and route total from before this is far too low, and their orders barely trained combat.
WHAT IS STILL AT THE FLOOR'S FIGURES is told with every answer: plan.js farHours(columns, x, rates) = { hours, by }
(the rolls of mobs not beaten, the runs of dungeons not cleared, the Fortress waves its runs do not reach), and a
chain's `restFar` is that of its rest. A total is to be reported with it: those hours are too few by a factor
nobody knows until the account reaches them.
The damage of a plan of everything was the floor's as well (an hour of hitting at the top damage rate, and
every share of a point of damage doubled as on a Lucky task). For an account that beats a mob it is now what its
kills deal, each share as the simulator pays it on a task that is not Lucky (half a point of XP to the chosen
skill, a fifth each to Life and to Dodge or Defend, by the account's own XP bonus). It is taken to fight as well
in another style as in the one it wears, so that every attack skill can be paid: an approximation, since a bow
or a staff, their ammunition and their gear are not planned. The level 99 account above: 53,723 h to 53,775 h
(its fights then serve the 100M XP of each attack skill as much as the Slay cape).
SMALL FIGHTS (model.js `small:mob:<id>`, `room:mob:<id>`, a mob's `small: { size, walk }`; plan.js smallLevers).
As SMALL TASKS, for a mob's tasks: its quantity lever down from the Slay pool (a new account's ten credits: one
pip, 30 kills not 40), the walk the same, the option 'mob:<id>@small' under a setting of its own. The task more
costs its walk less the wait for the mob that a task's first kill does not have (never less than nothing).
smallLevers takes the lever no further down than makes the tasks smaller (a mob's base stops at ten kills, at
pip -3; pips beyond would cost credits for nothing), for activities too. Only in a plan of some entries alone.
Reading: telescope_t3 at step 39 of the stored order, with the fault above mended: 134.9 h (its fights: 56.6
tasks as they are and 43.6 more rolled small).
A SET AS ONE STEP: a craft step can name several items ({ craft: [items] }, chain.js craftsOf): one programme
makes them all and all are worn after it; the builder's smithed sets are such steps behind their Mine and Smith
rungs, and the follower makes each piece as soon as it can. It costs what the pieces cost one by one (a step
pays its share of a task and of the rows it waits for, so the cost goes by the ore), less the walks to whole
tasks counted once; the builder measures one step where it measured seven.

Delve XP in the plan. A dungeon run, dry or not, says the Delve XP it pays (`xp`: the host's damage by the
dungeon's rate and the account's XP bonus, and the clear's XP if the host stands), `raidOdds` has its mean, and a
clear at the account's own figures pays that for each clear, failed tries and all (`rates.raids[id].delve`). A
dungeon the account does not clear yet is in the plan at the floor's time and pays the most a clear can:
every mob's HP (`sim.raidHp`) dealt by the host (`rates.raidXp`), as everything out of reach is counted at its
best. Delve XP is closed. Readings (estimates): a clear pays at most 1,970 XP in the Feeble Dungeon and 60,356 in
the Ancient one; an account of every skill at 50 clears the Feeble Dungeon for 510 XP, one at 99 the Dire one
too for 1,402, and none of the three above in a Copper Dagger and no armour. So the 400M of the Delve cape are
some 6,000 best-case Ancient runs, 45 hours, in every plan so far: not counted in earnest until the account
clears that dungeon (or the Chaos Dungeon is known, whose rate is the highest). A real figure for scale: a
quarter of the damage, ten minutes a run, would be about 4,400 hours.

Gear as steps. With `gear` (on where `only` is not given) the builder's candidates include the smithed sets:
of the two lowest tiers that have a piece of a higher tier than what the account wears in its slot, the pieces
(`smithedSet`: the weapon of the kind held, shield, helmet, body, legs, gloves, belt) after the Mine and Smith
levels of the tier, measured and taken as a whole, the last piece carrying the gain. First reading (estimate): for
a new account with a Copper Dagger the tin set behind Mine 10 and Smith 10 is taken before the rest of the copper
set: 3.7 hours for a fall of about 12,700 (its two levels count too). Gems, chest and drop gear are not
candidates yet. And a candidate that could not be had is measured again only when the part of the reach it hangs
on has changed (`hangs`: tasks for a telescope, the Fortress waves for a Banner, deposits for a Ledger, dungeons,
waves and mobs for a quest reward): before, every level looked again at the two globes, whose gate is some two
hundred rungs.

Nothing still to come is handed out in a plan. The floor hands the account, at once and at their most, the
Luck XP every new log entry pays (2.84M) and a first Barter panel; a plan did too, so a Luck level cost nothing
as a step and the builder took Luck to 70 at hour 0. A plan (`future: false`) now leaves both out: Luck XP is
the Lucky tasks', and a panel comes when its credits are spent. The party search of the Fortress is looked up
between accounts that are the same in all the runs hang on and in what they hold (`partiesFound`): the same
play on the same luck, not played again.

The builder looks again. A candidate that could not be had when it was measured (a telescope whose tasks the
account's levels do not offer yet) is measured again when the account reaches something new (`reachOf`: the
activities, mobs and dungeons of its plan, the Fortress depth by bands); mob drops are left to `refresh`, their
gates are too dear to measure at every step. `chainBuild(..., { log })` is told each step as it is taken, and
each look again.

Pools as the simulator plays them. A pool (the 31 tools of a chest pool, the 11 rares of a Fortress band) gives
one member a hit, and which one is luck's. The floor counts one new member a hit, which is the reading that
favours the player; a plan now says how each pool picks (`input.pools`, from `planInput`): a member not owned
yet by weight, or, where the pool's pick is read as 'any' (fortress.rarePick), any member, owned ones too. The
model counts the hits it takes on average to own the members asked for: all that are left (31 for the chest
pool; 11 x (1 + 1/2 + ... + 1/11) = 33.2 for a Fortress band), or the few a plan of some entries alone names
(the chest lantern by name, at half the weight of the 30 others, is 21 hits, not 1). In a chain `{ pool: id }` is
a step of its own: the next new member, whichever the chain's luck gives (`poolDraw(sim, id, { luck })`, the same
member for the same account and luck), for one hit (or the hits until a new one where owned ones can come up);
the step is returned with `got`. The builder takes a pool as one candidate, by the mean gain of its members by
their weights (the members that milestones.js does not rate worth looking at are taken to gain nothing), and
measures afresh only the member luck gives when the pool is about to be taken. Before this the chain took the
best member of a pool first for the price of one hit: the first chest lantern "at hour 45" was that.

Not built yet: the other gates (the level of an activity, masters, dungeons, Fortress depth), task
prices from the chain, a score for a stretch of play at fixed prices, a
solver fast enough for long orders, the master and the daily tools, armour and later weapons, better food, the levers against walking
(nodes, teleports), the Fortress and the Chaos Dungeon at the account's own rates, a policy that runs dungeons,
and the choice of the steps the search works on (which milestones, which weapon, which levels on the way to a
mob). `inputs` is not on in the plan the route policy picks by: a task's value would have to take off what the
task uses first. The reroll price and the
plan's worth of XP today against a milestone (XP later comes at better rates) are estimates that search has to
replace.
