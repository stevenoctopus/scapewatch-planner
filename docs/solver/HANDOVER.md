# Handover: the route solver on `claude/project-thread-7dq3qw` (2026-12-11)

Written for a Claude Code session that has this repository and `docs/solver/README.md` and none of the project
thread the work was done in. The README is the record of what the code does and why, section by section. This
note holds what the README does not: the owner's rulings, the build that was about to run, what comes after it,
what is known to be wrong, and where the files outside the repository are. Every hour figure in it is an
ESTIMATE of the model as it stood at commit 440d537; none is a certified result.

## 1. The goal and the plan document

Goal (the project's standing instruction): "solve" ScapeWatch the way checkers is solved, meaning the provably
fastest route to a full collection log (2,368 entries). Every estimate must be mathematically correct from the
game's rules. No guessing: when a rule or rate is unknown, say so and find it out instead of assuming.

The plan document, "ScapeWatch collection log: fastest-route plan", is in this folder as `PLAN.md` (its text as
of today; the edited copy is a Claude Doc in the claude.ai project). Steven approved building from it on
2026-12-09. Its eight steps and where they stand:

| Step | What | State |
|---|---|---|
| 1 Rule model | the game's own rule code loaded and run; server-side rules in `src/solver/rules/register.js` | done |
| 2 Entry requirements | `src/solver/entries`, 2,368 entries proved against the game's counter | done |
| 3 Bound | `src/solver/bound`, `src/solver/lp`: floor 228.8 h | done |
| 4 Sampled bound | 279.7 h (± 0.8, 400 draws) | done |
| 5 Simulator | `src/solver/sim` | done (see open rules below) |
| 6 Policy / route | `src/solver/policy`: plan, chain, builder, follower | IN WORK: this handover |
| 7 Certificate | simulated mean against the bound, gap split by cause | not started |
| 8 App | the userscript plays the route | not started |

Where step 6 departs from PLAN.md: the route is a CHAIN of steps (an entry, a level, a craft, a pool hit, a
talent, a piece put on), each planned by a linear programme of the account at its own rates, with a plan of
everything left behind the last step (README from "WHAT THE FIRST RUNS SHOWED" on). The builder
(`build.js chainBuild`) takes at each state the candidate that brings the chain's hours down the most for each
hour it costs. A chain is an order with a low reading of its hours, not a played run.

## 2. Rulings and decisions that are not in the README

Rulings that are rules of the game are in the register with status `steven` (12 of them) or `measured` (6);
`node scripts/log-check.mjs` and the register's `source` texts give their wording. The ones below are about how
to work, or are not rules, or were made in conversation. Dates are UTC.

About the method:
- Objective is the MEAN finish time. Raids are solo with clones only. "Solved" working rule: gap under 5% of
  the hours left (whole game and early route separately) and no single known cause over 1%; to be looked at
  again after the first measured gap (2026-12-09; his choices, in PLAN.md).
- A milestone ORDER is the realistic way to solve the game; showing it as a guide or chart is optional
  (2026-12-09). On the route document's layout: "It's fine as-is. How the plan looks doesn't matter as much as
  the automator tool which plays the game for you" (2026-12-11). Spend little on looks; step 8 is what counts.
- Always the game's published rates. One account's export is an observation and proves no rule, and no rate is
  ever derived from it (2026-12-08; reason: one account, unreliable). The exceptions are the six rules of
  status `measured`; three of them (lucky.progress, xp.rounding, slay.taskLoot) he ruled so himself after
  seeing the evidence, which was the server's own messages and counters, not a rate.
- Where the game, the Atlas or the wiki publishes a text or a number (gear specials, Chaos Dungeon drops and
  waves), ESTIMATE from it and label it an estimate, do not park it as unknown (2026-12-10; reason: parked
  unknowns left the end of the route unplanned).
- Every game fact he states is to be checked against the game code and rules, not taken as given (his wish).
- Accuracy before speed; speed work must leave the numbers exactly the same and say so (2026-12-11, after he
  asked whether speed-ups cut corners). But a re-plan in the tool must be near instant; the long whole-game run
  is a test tool only (2026-12-08).
- Game events are ignored entirely (2026-12-08). PvP is left out of the route (2026-12-09; no log entry needs
  it). The tool is taken to be present for every pick, so the route plays around the clock (2026-12-07); the
  game's offline hours are not modelled.
- Anything from the old tool's logic is dropped in favour of the new plan; old pieces are ported only where
  the new plan needs them (2026-12-08). The finished tool must run dungeons itself, tiered and Chaos.

About the game (beyond the register):
- Food: the route gets only as much food as it needs; auto-eat is set per fight; a fight or run is played on
  the food in the bank; Fish and Cook are trained for their levels, not for food, unless food is truly needed.
  "I just don't want to get into a trap of needing the highest level food to clear lower tier
  monsters/dungeons" (2026-12-10). The plan chooses each fight's food inside the programme for that reason.
- Barter panel: equal odds for every row but the price, because one player can never collect enough samples
  (2026-12-07, again 2026-12-10). Buy rows roll a price modifier of 0.90 to 1.50, sell rows 0.50 to 1.10, each
  Trader's Notes tier widens the good end by 2%; panel XP is paid once with the last charge,
  floor(Barter level x (10 + 10 x steps)). Equipment rows are worth 0.75 x their materials (2026-12-11, "you
  can treat 0.75*materials as the rule for all equipment rows"; seen on one row). Do not ask again.
- Plunder gold: published for tiers 0 and 10 only. Tiers 1 to 3 take the ranges recorded on his account
  (5-16, 7-22, 10-31), tiers 4 to 9 run in a straight line from tier 3 to the published tier 10; still an
  estimate (2026-12-11, decision card). Do not measure Plunder gold on his account until it reaches high
  tiers. Bard gold stays 0 (unpublished anywhere).
- Dungeon wipes keep their Delve XP (XP comes from damage; 2026-12-10). Lucky tasks: two actions a cooldown,
  twice the XP each (measured, 2026-12-10). The Chaos Dungeon asks Slay 20, Delve 20 and the Feeble Tablet.
- Fortress: the host can change role during a run, clones cannot; planned swaps are a LAST improvement
  (2026-12-10).
- Quests: a kill step needs one kill; no XP bonus but the Alms tiers applies to quest XP; ALL quest rewards
  must be modelled for their value. The last is not done yet: section 4.
- Progress was wiped at the game's full launch (his search, 2026-12-11; not checked by me against a first-hand
  source). It matters for section 5: the rank 1 hiscore account then has at most about 1,850 hours.
- A step's answer is often one of several of the same hours that differ in what they pay by the way (Mine 10
  at 6.295 h paid 456 or 488 Barter XP by what was solved before it, and the rest differed by 72 h between a
  crew's build and a build alone). His ruling (2026-12-12): "take the tied answer worth most to the rest".
  `economy.js` `tie` does it by a second solve; `chain.js` `laterOf` is the worth. A step's solve keeps no
  rows from other solves (`active: new Set()`), and a crew's host solves each step taken and each talent's gains
  once for all members (`build.js` `shared`), or members drift apart and the crew stops.

About working together:
- No pull requests for him to approve; work lands on its branch. Only one session works on simulator code at
  a time. Small visible steps. No repeated full-suite loops: re-run what failed or what was touched.
- No whole-game finish number from one branch is to be called certified.
- Game files, the wiki tables and exports stay out of this public repository. So do other players' names.
- Do not disturb the Automator running in his browser without asking.
- Long builds run on his PC, unattended (2026-12-11).

## 3. The build that was about to run

A route from scratch (a new account), on commit 440d537 or later, in reach mode. PowerShell, from the
worktree's root; `<home>` is the planner's folder on the PC, which holds `game-data-gz` (the game's files,
gzipped as the game serves them) and `wiki-data` (the two wiki tables):

```powershell
$env:SW_GAME_DATA = "<home>\game-data-gz"
$env:SW_WIKI_DATA = "<home>\wiki-data"
$env:REACH = "1"
node scripts/route-build.mjs ..\route-2026-12-11.jsonl 1000 500 *> ..\route-2026-12-11.log
```

- Steps file `route-2026-12-11.jsonl`, kept OUTSIDE the worktree. It must not exist yet: a run begins with the
  steps already in its file, so the same command takes a stopped run up again (replaying the stored steps
  first: about 15 minutes for 375 steps in the cloud container).
- 1000 = the most steps (a cap that is not meant to be reached: a chain ends when nothing gains and nothing
  more can be reached). 500 = `worth`: a milestone that saves under 500 hours is not looked at as a candidate.
- REACH=1: where no candidate gains, the cheapest gate of something the plan still counts at the floor's
  figures is taken (README "THE END OF A ROUTE"). Without it a chain stops with unreached things in its rest.
- The script's other choices: first step `{ craft: 'copper_dagger' }`, `gear`, `talents`, `refresh: 1000`,
  account seed 1, the plan's defaults (queue, levers, panel trades, quests all on).
- Run time: NOT measured on the PC. In the cloud container (4 cores, one in use: a build is single-threaded)
  the first round of a new account, every candidate weighed once, took over an hour, later steps 1 to 5
  minutes each, slower as the account grows; the stored 426-step chain took the better part of a day in all.
  Expect a day or more. Two builds can run side by side on separate files.
- Output: one line a step in the log (step, gain, rate, the plan's hours), `again:` lines when candidates are
  looked at anew, `reach` and `gate of` notes; at the end the chain with hours per step, the total, and
  `<steps file>.done.json`. A solver fault writes `<steps file>.fault.json` (the programme) and stops.

What a good result looks like:
- It ends by itself with `total ... steps ... rest ...` and a `.done.json`, no `.fault.json`.
- The total is under 25,744 h. That is the stored 426-line order (built before by-the-way credit and quests)
  costed again in the same order under today's code: 313 steps kept, rest 21,753 h. An order chosen WITH the
  credits should beat the old order.
- Steps carry `won` (entries won by the way) and `quests`; early steps are cheap boosts (the Feeble Rage
  Slime lantern, first tools, Fortify and Vigor levels), and the rest shrinks steadily.
- XP pace: the old order, costed with by-the-way credit and without quests, made 3.9M XP by hour 565, 25M
  by 1,412, 70M by 2,735, 267M by 4,375. A faster early and middle game is the point of the rebuild.

What a bad result looks like:
- `STUCK with N columns at the floor's figures` while N is large: the end of the route cannot be reached and
  the total is too low by an unknown amount (the far hours).
- A crawl: no new line for hours after the first round. Profile before changing anything
  (`node --cpu-prof`); the last profiles are described in the README from "A SOLVE FROM THE ANSWER BEFORE" on.
- A total above 25,744 h, or a rest that jumps by 100,000s of hours between steps while the account is at the
  edge of clearing a dungeon: section 5, "food for dungeon tries".
- A fault file. Keep it: such dumps became the LP's regression tests (section 6, `SW_SOLVER_DATA`).

## 4. What the result is for, and the next three things

With the build's result I was going to:
1. Read the rest's columns (which grinds the last hours are; the rule of thumb that found three faults this
   week), and the XP per hour along the chain.
2. Compare the pace with the rank 1 hiscore account (section 5) and with the old order's 25,744 h, and report
   both to Steven as estimates.
3. Bring the route document (a Claude Doc in the project, "the route": headline numbers and its step table,
   grouped by stage) in line, and store the chain with the project's files.

After that, in this order:
1. The rest of what a chain throws away: a quest's lamps, chests, materials and reroll credits (chain.js hands
   out its XP, gold, entries and unlocks only), and the items a step makes beyond what it asks. Steven's
   ruling is that all quest rewards count.
2. The middle game's pace: find why the route makes a fifth of the rank 1 account's XP per hour before the
   late game (kills first: their rates, food and the dungeon tries of section 5), then other styles' gems and
   Chaos gear, which are built for the melee loadout only.
3. Step 7, the certificate: play the chain with the follower (`follow.js chainPolicy`) over many seeds for a
   mean, set it against the floor (228.8 h proven, 279.7 h sampled: far below any route, so the bound must be
   tightened before a gap means anything), split the gap by cause. Then step 8.

## 5. Known faults, open rule questions, and suspicions not checked

Why the route is being rebuilt. A side check ("Estimate finish time for a ranked account") found the plan
about ten times slower than the rank 1 hiscore account: 578M XP and 1,655 entries in at most about 1,850 hours
(if progress was wiped at launch), over 310,000 XP/h; the stored chain needed 3,884 h to reach levels 60 to
80. Checked: the XP table, low-level rates against Steven's own record (2,900 to 3,700 XP/h at levels 15 to
29: agrees), top rates at the rank 1 account's own state (about 300,000 XP/h skilling: agrees). Cause found: a
chain handed its account nothing a step earned by the way (pets, lucky tools, mob-drop tools, relics, first
actions) and no quest. Both are built (README "WHAT A STEP ROLLS BY THE WAY", "QUESTS ARE DONE BY THE WAY").
With them the old order ends at about 64,750 XP/h on average. Still five times under the rank 1 account, and
NOT explained. Suspects, none checked: seasonal events (ignored by ruling), bought packs and offline hours
(the client has `gameInit.entitlements.offlineHours` and premium packs), a middle-game rate that is off.

Known to be wrong or rough (README has more under each section's "not built"):
- By-the-way credit is a mean-field estimate on the side of too FEW hours (an entry is owned when its expected
  count reaches 1). Quests cost no time of their own (their visits are walked nowhere): too few hours.
- DUNGEON FOOD, BUILT 11 DECEMBER (README "A TRY WITH NO FOOD IS A WAY OF ITS OWN", "A DUNGEON'S HP IS ITS
  OWN"): a try and a clear with no food are ways of a dungeon, a run owes no food for the HP it ends short by,
  a death in a dungeon costs no gold, a run starts at full HP (rules raid.instance, Steven's word; raid.wipe,
  measured). All skills 20 with a Copper Dagger: plan 8.9M h before, 1.03M h after. A level 70 fighter with a
  Platinum Dagger clears Feeble on no food in 196 s; its clear was priced at some 1,500 s with its shrimp.
  The builder measures quoted in this note and the 25,744 h of the old route are from before it.
- KILL FOOD, BUILT 11 DECEMBER (README "HOW A SLAY FIGHT IS FED"): every fight is fed as late as is safe (the
  lowest setting at which the account never dies in the lives played, no lower than the mob's hardest blow), and
  a way beside it leaves out the HP that skilling actions and dungeon runs made for their own sake give back. A
  mob is beaten only where the account loses no life to it (BEATEN = 1, Steven: "Never dies"). A run leaves its
  host at FULL HP however it ends (wipe measured; a clear on Steven's word).
- THE LP SOLVER CALLED A LARGE PROGRAMME IMPOSSIBLE BY ROUND-OFF, MENDED 11 December (lp.js, the end of phase one):
  it summed what every row was left short by and compared the sum with 1e-7. On 2,233 rows by 3,137 columns, 294
  rows that ask for nothing were each short by 3.6e-9 at most (a few of the pushes that break ties) and summed
  to 1.19e-7. The measure is now the row left shortest; the 1e-7 is as it was. test/solver-policy-steps passes.
- "lp: the simplex did not finish" (the route build of that morning, 25 minutes into its third step, planning
  for quest_unlocks/globe_of_skills_t1) is NOT explained. Every build of that day stood long at its third step.
  A fault of the solver now carries its programme whatever it is (economy.js), so route-build.mjs writes
  <steps.jsonl>.fault.json, and the error says the pivots made, the size, the rebuilds and whether it stood still.
- WHERE A ROUTE BUILD'S TIME WENT, AND WHAT WAS DONE (12 December; profiles of scripts/route-build.mjs). 91% was
  sampling fights, 3.5% the LP. (1) A fight is told by 1,000 lives, not 100 (plan.js FIGHT_LIVES): a hundred lives
  on one seed told a Feeble Mushroom's food 10% and its time 3% too high, and every mob the same way. (2) A setting
  that kills is known at its first death: the lives of such a trial end there (fight.js untilDeath), and its figures
  are kept apart from whole ones. (3) Fights are kept by the sheet itself (fight.js `key`: every figure the two
  sides are made of), not by the whole account: an entry a builder tries on, or a Fish level, has no mob fought
  anew. (4) The Fortress roles and the walking speed are read once for each state of the account (play.js). (5) A
  build can have a crew (crew.js, CORES=8): threads that each run the whole build and share out the candidates
  measured. The steps are the same as alone; figures agree to the solver's exactness (the twelfth digit of a plan),
  so a tie closer than that can fall either way, as it can between two builds alone. One 15-minute trial: about
  140 of the 257 candidates of the third step against 12 alone (an estimate; the machine was busy). After (1) to
  (3) fights were still 70%: half the fights asked for are new ones (a gate is planned rung by rung, and a combat
  level is another fight). The LP is now 13 to 17%.
- "NEVER DIES" IS TOLD BY THE LIVES PLAYED, AND MORE LIVES FIND MORE DEATHS: a maxed account in a Starfallen
  dagger and body beats 63 mobs by 100 lives and 61 by 1,000 (it dies to the Chaos Plant once in a thousand), and
  a new account needs the Iron set for the Dire Mushroom where the next food alone did it. Kept at 1,000 as the
  stricter reading of Steven's ruling; whether it should be a stated chance of death is his to say (asked 12
  December, not yet answered).
- TESTS TELL EACH TEST AS IT ENDS (test/solver/progress.mjs, loaded by npm test; SW_TEST_LOG names a file): the
  solver's tests keep the processor busy and node writes nothing until a file ends. A build tells each candidate
  as it is measured (QUIET=1: not). Steven's rule: no run stands 30 minutes without showing that it moves.
- THE DUNGEON QUIRK IS THE AUTOMATOR'S, NOT THE SOLVER'S (Steven, 11 December; rule raid.heal holds what was
  measured): a run started and ended right after a kill gives full HP and starts the next fight 1.0 s after the
  kill in place of 7.0 s. It was in the plan for an hour and is out again. Do not put it back in the rules'
  use, the plan, the route or the simulator.
- A kill quest is done with the step AFTER the one whose plan first beats its mob (a chain learns what the
  account beats from its steps' plans). The builder allows for it (`build.js baseOf`).
- A chain carries no gold or leftovers a step makes, only what its answer took from the bank.
- A plan counts no walk to dungeons or the Fortress. A plan's Lucky slots, lever pools and credits are
  today's. Chain hours are a low reading, worst early (README "WHAT THE FIRST RUNS SHOWED").
- Other styles (ranged, magic): weapon kinds are not compared, gems / Chaos and God pieces / jewellery /
  specials / whetstones are for the melee loadout only, dungeons are fought with the own loadout only.
- Panel trades: the rounds stop early, so that part of a plan is achievable but not proven the least.
- Two runs of the same plan with panel rounds differed by 0.12%.

Open rule questions. The register holds 60 rules of status `unknown` and 21 `assumed`; each carries a plan
reading, a bound reading and how to settle it. The ones the route leans on most:
- `quest.visitStep` (how a visit step is done; plan: a finished task at the node), `quest.raidStep`,
  `xp.bonusScope` (which bonuses reach quest XP; Steven says only the Alms tiers), `lamp.use`.
- `plunder.gold` (tiers 1 to 9), `bard.gold` (0), `barter.panelOdds` (assumed equal), `barter.panelPrice`.
- `chaos.waves` and `chaos.specialCurve` (the Chaos Dungeon is played on ESTIMATED waves), `chaos.death`.
- `raid.clones`, `raid.death`, `raid.completionXp`, `raid.commons`, `raid.respawnCut`; `death.respawn`.
- `food.autoEat` (eating between fights, tick order), `combat.mob`, `combat.spirit`, `combat.serverBonuses`,
  `combat.specials` (played as their published text).
- `queue.rollOdds`, `queue.questShare`, `queue.quantityRoll`, `diary.steps`.
- `fortress.walk`, `fortress.battle`, `fortress.cycle`, `fortress.extras`, `fortress.rewards`.
- `luckyTool.gainCap`, `pet.allSkillsGainCap`, `log.offTierRaw`, `bard.misc`, `activity.failLoot`.
`node scripts/rules-check.mjs` lists rules a game update changed; `node scripts/log-check.mjs` the entries
behind each unsettled rule.

Suspected, not checked:
- The builder compares a candidate's chain (held to the plan's reach) with `plan.hours` (not held) where no
  quest begins a chain; on one account the two plans differed by 600 h of 1.86M. Probably harmless.
- `sim/barter.js` and the plan may still disagree on wares without a value (it was a fault once).
- The tie rule is not a full fix of history-dependence: the worth comes from the rest's plan, whose prices are
  themselves one of several. A build begun again replays its steps and may get other by-products than the run
  that wrote them.
- Measuring a candidate behind a long gate is the slow part of a pick on a real account: 43, 35 and 34 minutes
  for three candidates of 230 (2026-12-12, eight threads, Steven's export). Not solved.
- The 2026-12-11 morning chains were ordered before five fixes of that day (styles, gate margins, dry-run
  start, potions both ways, recorded gold); nothing stored is an order chosen under today's code.

## 6. Tests

All tests: `npm test` (123 files, 50 of them `test/solver*.test.js`). The solver's tests of the real game
SKIP SILENTLY when the game's files or the wiki tables are not found, and the defaults are cloud paths, so on
the PC set both variables or those tests prove nothing:

| Variable | What | Needed by |
|---|---|---|
| `SW_GAME_DATA` | folder of the game's files, each gzipped (`game.js.gz`, `items.json.gz`, ...) | every "real game" test (28 solver files), all scripts |
| `SW_WIKI_DATA` | folder with `activities.json` and `chests.json` | the same: without them `logMissing()` skips the test |
| `SW_EXPORT` or `SW_EXPORT_DIR` | one account's export (`scapewatch-data-<date>[-<hhmm>].json`) | some tests of `solver-bound`, `solver-policy-play`, `solver-sim-game`, `scripts/replay.mjs`; skipped without |
| `SW_SOLVER_DATA` | folder of the LP's fault dumps (`lp-*.json`, 5 files) | 5 tests of `solver-lp`; skipped without |
| `SW_DUNGEON_RECORD` | the recorded Feeble run | `dungeon-replay` (old app); skipped without |

Before a commit, run the files of what was touched, once. Times in the cloud container (4 cores):

| Touched | Run | Time |
|---|---|---|
| `policy/build.js`, anything a builder measure reads | `node --test test/solver-policy-build.test.js` | 17 to 22 min (33 tests) |
| `policy/chain.js`, `byway.js` | `test/solver-policy-chain.test.js test/solver-policy-byway.test.js` | 5 to 6 min |
| `policy/plan.js`, `bound/model.js`, entries | `test/solver-policy-plan.test.js test/solver-bound.test.js test/solver-entries.test.js` | about 6 min |
| the other route files | `test/solver-policy-{follow,order,milestones,steps,route,play,value}.test.js` | about 7 min |
| `sim/*` | the `test/solver-sim-*.test.js` of the part | seconds to a minute each |
| `lp/*` | `test/solver-lp.test.js test/solver-economy.test.js` | under a minute |

State at 440d537: chain file 28 of 28, builder file 33 of 33, the other route files 93 of 93. The whole
suite was last run on the morning of 2026-12-11 (1,294 tests, 0 failed) and not since. Test files that set
`planDefaults` at their top (the builder's: no queue, trades by price, no quests; the chain's: no quests) do so
for speed or for fixtures; the switched-off parts are tested elsewhere, as their comments say. The test
`game()` object is shared within a file, so kept panel ways leak between tests of one file.

Do not commit `dist/` or change `package.json`'s version from this branch: releases are made on main.

## 7. Files outside the repository

In the claude.ai project's shared files (`/mnt/project-files` in a cloud session; from the PC they are reached
through the project's Library, not by path):

| Path | What | Needed on the PC |
|---|---|---|
| `data/game-data/*.gz` | the game's files of 2026-12-07 | yes: already there as `game-data-gz` (same sha256 uncompressed) |
| `data/wiki/activities.json`, `chests.json` | wiki loot tables (181 activity pages read 2026-12-09, chest tiers) | yes: copied to `wiki-data` on 2026-12-11 |
| `data/solver/lp-*.json` (5 files, 2.3 MB) | programmes on which the LP once faulted | only to run the 5 `solver-lp` regression tests |
| `data/scapewatch-data-*.json`, `uploads/hearth/7a438d86-...` | Steven's exports, 2026-12-07 to 12-11 (the last with gold per roll) | only for export tests and replays; a fresh export from the game does as well |
| `debug/feeble-dungeon-run-2026-12-08.txt` | one recorded Feeble run | no (old app's replay test) |
| `fortress/2026-12-07-fortress-measurements.md` | Fortress measurements on his account; read by no code | no |
| `solver/chain-r-2026-12-11-426.jsonl` | the stored 426-line order (the one costed at 25,744 h) | useful: the order to beat |
| `solver/chain-stored-2026-12-11.jsonl`, `chain-*.txt/json` | older orders and their costings | no |
| `solver/restkinds.mjs`, `build7.mjs`, `chainrep.mjs`, `endwhat.mjs` | scratch scripts: cost a stored order again and dump the rest's columns | useful; `scripts/route-build.mjs` replaces `build7.mjs` |
| `solver/ranked-account/` | the side check's scripts and readings (hiscore account) | no |
| `collection-log/` | an older catalogue of the log (the solver lists entries itself) | no |

Scratch scripts of this week's readings lived in the cloud container's `/tmp` and are gone with it; the
README and this note name what each measured.

## 8. The other branches

All four are the userscript's own simulator (`src/core/sim`, the tool on main), from before the route solver.
None touches `src/solver`, and nothing on them has to be merged into this branch.

| Branch | Tip | What it was | Against main |
|---|---|---|---|
| `claude/project-thread-zr771z` | 1a562ed, 2026-12-07 | simulator work to v0.48.0: Fortress walking speed and bag from the game's formulas, the real-data test account | all of it is on main |
| `claude/project-thread-jsi38d` | ee16aa5, 2026-12-07 | potions and the Lucky Stamp in the simulator | all of it is on main |
| `claude/project-thread-ol4zvk` | 267b59f, 2026-12-07 | walking and queue picks by place | 2 commits not on main: task walks drawn from the queue's task mix (173abbe), and a WIP that lets queue picks see near and far node groups (267b59f). Paused on 2026-12-07 and never taken up; the route solver has walking, node levers and the nearest row of its own |
| `claude/project-thread-vbbwym` | 934e38b, 2026-12-09 | the optimizer thread, which made "the new plan" main runs on | 1 commit not on main: a WIP marked not for release (fed9de1, late-game bounds with a message and engine call of their own; 4 files). Steven closed that thread on 2026-12-09 when its stage-by-tier plan was rejected as against the goal |
| `main` | 5efd82d, v0.51.44 | the released userscript | section 9 |

Whether the three unmerged commits are still wanted on main is a question for the tool on main, not for the
solver: the decision of 2026-12-08 is that old logic is dropped and ported only where the new plan needs it.

This branch left main at 912e3af (v0.51.42) and is 193 commits ahead and 2 behind: v0.51.43 and v0.51.44, the
export recorder (loot and gold per action), made by another thread. Outside `src/solver`, `test`, `docs` and
`scripts` this branch changes nothing of its own. When main is merged in, expect `src/app/telemetry.js`,
`test/telemetry.test.js`, `package.json` and `dist/` to differ: take main's.

## 9. How the solver is meant to reach the userscript, and what is released

Released today: main at v0.51.44. The userscript (Tampermonkey; it updates itself from main's `dist/`, as
`package.json`'s `userscript.branch` says) is built by `npm run build` from `src/main.js` and the workers.
It acts on "the new plan": one solve of today's state for queue picks, rerolls, Barter trades, potions,
crafts, gear, weight points, talents and dungeon runs. Steps the old tool decided by its own estimates are
switched off until ported (main's README, `src/app/oldSteps.js`). v0.51.43/44 added the recorder.

Nothing of `src/solver` is in that bundle: no file under `src/app`, `src/core`, `src/ui` or `src/worker`
imports it, and it reads the game's files with Node. Step 8 has no design beyond PLAN.md ("The Plan tab shows
what to do now, each queue option's value, and the current certificate. The long simulation stays a test
tool"). What was intended, not decided:
- The route is built offline (hours) and shipped as data: an ordered chain of steps.
- In the browser the app follows it as `follow.js chainPolicy` does in the simulator: plan the first step the
  account does not have (a fraction of a second), pick tasks, levers, rerolls, food and runs by that answer,
  and fall back on the plan of everything left.
- For that the rule model must load in the page (the game's modules are already there) in place of the Node
  loader in `rules/gameRules.js`, and a step's plan must be fast enough for a re-plan after every event.
- Until then the solver's findings reach main only by hand. Pushing to main needs Steven's say.
