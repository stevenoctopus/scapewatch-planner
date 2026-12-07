# Fastest-route optimizer: design

Status: draft for Steven's review (6 Dec 2026). No code written yet.

## Intent

Finish the collection log (2,368 entries: 100M XP in 25 skills, 400M in Slay/Delve/Fortify/Luck/Alms, and every
drop, pet, cape, quest and raid entry) in the least time, and have the planner play toward that automatically.
Steven's words: "solve the game completely, so no guessing."

Today the planner makes each choice one step at a time. It scores an option by the hours it saves, using one
averaged XP rate and one averaged lucky chance for the rest of the game (`valuation.hoursToMax`, which already takes
the finish as the later of other training and Luck). About 20 settings fill in numbers the planner doesn't know
(see "Guesses to remove"). The whole-game simulation removed in v0.41.1 only printed a forecast and drove nothing.

## Goals

- One model of the whole game that steps from the current account to the finished log and returns the finish time.
- An optimizer that searches orderings (what to train, craft, unlock, raid and farm, and when) against that finish
  time.
- From the best plan, **prices**: hours saved per unit of everything a task can give (XP per skill, each log entry,
  each item, gold, credits, each unlock) at the current point in the game. The existing queue picker, points
  planner, crafting, quests and Alms use these prices in place of their own estimates.
- No default guesses. Every number comes from game data, a formula from the client, or a measurement this browser
  recorded. When a number is missing, the plan says what to measure and treats measuring it as a step worth time.
- Runs in the existing background worker and re-plans as the account changes.

## Non-goals

- Rewriting the route solver's search (`core/routeOptimizer.js`, exact up to 13 rows). Its **objective** changes
  (see section 5), its search stays.
- Other players. Dungeons (Delve) and the Fortress (Fortify) are modelled as you plus clones. Clones carry no food,
  so the simulation counts party survival wave by wave without them eating, as the raid model does since v0.37.3.
  Side note, not planned: a party of real players as strong as you would eat, so it could survive deeper or harder
  runs than you plus clones.

## Anti-goals (this would be a failure even if it ran)

- A simulation that nothing reads, which is what happened last time. Every output must feed a decision.
- Hidden defaults dressed up as data. An unknown value has to show up as unknown.
- Re-planning that makes the game page lag or stalls the queue.

## Constraints

- Drops are random, so a perfect plan can't exist ahead of time. "Solved" here means **the least expected time to
  finish, re-planned after every outcome**: when a lucky tool drops early, the plan changes. (My call; see the open
  questions.)
- The account plays around the clock (Steven, 6 Dec 2026), so time is calendar time and play time is the same
  thing. Once-a-day items (lucky stamp, bounty seals, master's writ) are a fixed supply per day. The simulation adds
  them at each daily reset, and the plan prices how best to use each one.
- Some numbers live only on the server and can't be read from the client: action time inside the Fortress, the
  Fortress rare-chance curve, Chaos Dungeon waves and drop odds (`docs/mechanics.md`). These have to be measured from
  real runs. Until they are, the plan can't price those log sections and says so.
- Plain JS with no browser dependencies in `src/core/`, unit-tested with `node --test`. That keeps the host
  replaceable. Today the host is the Tampermonkey userscript, with the planner in one Web Worker. The search can
  spread over several workers (one per CPU core) in the browser as well. A desktop wrapper (for example Electron
  loading play.scapewatch.com) would add no background-tab timer throttling, files on disk and a separate process for
  the solver. It's worth switching only if the browser shows lag or throttling once the solver exists, so the host
  decision comes after stage 1 is measured (Steven, 7 Dec 2026: open to a wrapper).

## Approaches considered

1. **Simulate the game, optimize against it, feed prices to the pickers (chosen).** Brings back a better version of
   the removed simulation, searches the big decisions against it, and turns the result into prices the existing code
   uses. It's the only option that judges an ordering by the real finish (the latest of all goals) while keeping the
   tested per-task code.
2. **Milestone ordering search.** List unlock milestones and beam-search their order. It gives a clear roadmap, but
   it misses gradual effects such as the collector bonus, rising lucky chance and XP rates within a tier, so the
   ordering would rest on rough numbers.
3. **Sharper one-step picks.** Add better bottleneck terms to today's values. It's cheap, but it can't see that an
   early detour (farming a lucky tool, a gear tier, a dungeon) pays for itself later.

Steven picked 1 on 6 Dec 2026.

## Design

### 1. Account state

The account is a plain object: XP per skill, owned unlocks, tools, pets, capes, gear by slot, raid-tree points, log
entries, gold, credits, quest progress and lever settings. It's the shape `S.player` already has, so the simulation
starts from the live account and the existing model functions (`skilling.activityRate`, `combat.bestFight`,
`raids.runs`, `fortress`, `rules.luckChanceFor`, `endState`) work on it unchanged.

Chance items are held as **probability of owning** (0 to 1), and the drop chance grows with the time spent on
their source. Because the existing model functions take owned or not-owned, an item counts as owned from the moment
its probability reaches 0.5 (its median arrival), and that moment is an event. Each re-plan after a real drop
corrects the plan.

### 2. Simulator (`src/core/sim/`)

It steps from event to event instead of in fixed hour blocks. Between events every rate is constant, so progress is
worked out in closed form. An event is anything that changes a rate: a level that opens a new activity tier or
dungeon, a craftable gear tier, an Alms perk or Luck threshold, a quest or unlock completing, or an expected drop
crossing 50%, or a daily reset. For each event it records the time, the state and what was done.

Inside a stretch, time is split across **tracks**: each skill, combat by style, Delve, Fortify, Alms gold, quests,
plus one-off **detours** (craft this gear, do this quest, farm this drop, run this dungeon). The split within a
stretch is a small allocation problem: pick time shares to minimise the latest finish over all goals. Luck has no
track of its own. It fills from every lucky task (chance × that task's XP) and from log entries (10 × Luck level
each), which is how the game does it.

Inputs per track come only from:
- game data and client formulas (activities, recipes, monsters, raids, quests, XP table, lucky chance);
- measurements in `knowledge.js` and `telemetry.js` (gold per action, item yields, Fortress and Chaos runs);
- nothing else. A track with no source is marked **unknown**, with the measurement that would fill it.

The log's 2,368 entries, with their source, rate and requirements, are listed in the project's collection-log catalog
(`collection-log/collection-log-catalog.json`, read from client build bb1d2538). The simulation reads the same game
data live, so the catalog is used as a test fixture and a cross-check, not as a second source. Its 202 server-side
rates (Chaos Dungeon specials, Fortress rares) are the starting "measure this" list. Its 460 inferred crafting levels
must be confirmed from recipe data before the simulation uses them.

### 3. Optimizer (`src/core/sim/optimize.js`)

The decisions:
- **When each detour happens** (gear crafts, quests, lucky-tool and pet farming, dungeon and Fortress starts).
- **The points schedule** (shared levers, Luck lever, quest weight) per phase.
- **The end game** (what to train once only Luck, Alms or chance drops are left).

The search starts from what today's planner would do, then tries moving, adding and dropping detours one at a time.
It keeps a change when the simulated finish improves, with random restarts. Each candidate is one simulation run, so
the simulator has to be fast. The target is a few milliseconds per run, helped by caching rates per level band as
the old simulation did.

### 4. Prices (`src/core/sim/prices.js`)

From the best plan, the price of a thing is how many hours sooner the finish comes if you get one more of it now.
That covers 1 XP in each skill, a log entry, each item, gold, a credit and each unlock. Most prices come cheaply from
the plan (for example, XP in a skill that's ahead of schedule is worth almost nothing until the end game). The rest
come from re-running the simulation with a little more of that thing, warm-started from the best plan.

These prices replace `hoursLeft`-based values in `valuation.optionValue`, the guesses listed below, and the separate
value formulas in `unlockValue.js`, `logCost.js`, `crafting.js`, `questManager.js`, `alms.js` and the points planner.
The paced apply code stays as it is.

### 5. Queue picks: finish sooner, not shortest walk

The queue's only aim is the earlier finish (Steven, 7 Dec 2026). A short walk counts only when it helps that. Each
option in a row gets one score in hours: the value of what it gives at the plan's prices (XP, items, log rolls, quest
and scroll steps, credits, Vigor XP from the walk), minus the time it takes, including walking at your real movement
speed and the teleport charges it uses. The route solver keeps its exact search over picks and order but minimises
that total. Walking is just one of the costs. The "Distance" pick mode goes away, and Value (driven by prices)
becomes the only mode. Locks, pins and quest or scroll step order still apply.

### 6. Live loop

The worker re-plans when the account changes in a way that moves the plan: a level-up across an event, a new unlock
or log entry, a drop, a measurement filling an unknown, or a game update. Between re-plans it holds the last prices.
Each re-plan is warm-started from the last one and works in time slices, so the panel stays responsive. Overnight
mode keeps doing what it does, using the new prices.

### 7. Guesses to remove

| Today (settings or code) | Replaced by |
|---|---|
| `goldPerHourGuess`, `otherGoldPerHour`, Barter gold fallback, gold jackpot 1/200 | measured gold per action (`knowledge`), else unknown |
| `delveXpPerHourGuess`, `fortifyXpPerHourGuess` | `raids.runs` from game data; Fortress from measured runs, else unknown |
| `combatHoursGuess`, `potionHorizonHours`, `potionStockHours` | combat hours and potion use from the plan |
| `questValue`, `unlockShare`, `gearUpgradeHours`, `creditHours`, `horizonHours` | prices |
| `skillTimeShare`, `typicalTaskHours`, `mismatchWeight` (points.js) | time split from the plan; task time from measured task history |
| lucky-tool value "estimate: 1%", pet 0.25%, almanac 0.05 (valuation, unlockValue) | prices (each item's real bonus over the rest of the plan) |
| raid party damage = 5 × your own | measured from your runs (`raid_contrib_update`), else unknown |
| talent effects "estimates" (talentApp) | the talent's real effect applied in the simulation |
| `sellFactor` | items with no use in the plan are worth their sell price |

### 8. Panel redesign (last stage)

Once the plan drives every choice, most of today's Queue / Plan / Data sections (points, crafting, quests, potions,
food, Alms, gear, rerolls, each with its own suggestions and Apply button) are no longer separate decisions. Steven
wants a simpler, friendlier panel (7 Dec 2026). The proposal is one screen with no tabs:

```
 Scapewatch Planner                         [ Auto: ON ]
 Log 1,412 / 2,368 · finish ≈ 14 Mar 2028 (−6 d this week)
 ─ Now ──────────────────────────────────────────────────
 Fishing T8 at Coral Reef → then Slay: Ghoul (quest step)
 Next change: Luck lever +1 in 2 min
 ─ Next in the plan ─────────────────────────────────────
 ▸ Craft Dire bow (opens Savage gear)          in ~3 h
 ▸ Start Savage dungeon runs                   in ~2 d
 ▸ Farm lucky fishing rod                      in ~5 d
 ─ Needs measuring (2) ──────────────────────────────────
 ▸ Fortress: do 1 run to learn action time
 ▸ Chaos Dungeon: reach wave 20 once
 ▸ Details (locks, pins, prediction checks, export)   ▾
```

The settings that only existed to steer the old pickers (pick mode, guess values, horizons) go away. Locks, pins,
the Auto switch and data export stay under Details. The exact layout gets its own short design with mockups when
this stage starts. It comes last because what the panel shows depends on what the plan produces.

### 9. Checking it

- Unit tests for the step maths: a single-skill account must match `hoursToMax` exactly, and Luck must match the
  closed form when the chance is constant.
- Fixture accounts (early, mid, near-finished) with known plans, so changes that make the plan slower show up.
- The existing prediction checks (Data tab) gain plan-versus-actual: the hours the plan expected for each step
  against the hours it took.
- A forecast panel: the finish date and the next 10 plan steps, so Steven can see what the planner is aiming for.

## Left to the builder

File layout inside `src/core/sim/`, the event threshold for chance drops, how the search restarts, cache keys, and
how slices are scheduled in the worker.

## Calls I made (Steven to check)

- The objective is the **expected** finish time, re-planned after every outcome. It isn't a worst case or 90th
  percentile.
- Chance items count as owned from their median arrival (50% chance), re-planned after every real drop. This
  avoids running thousands of random simulations.
  (Superseded 7 Dec 2026 by Ruling AR: a chance item is priced by its expected time, the mean, and counts as owned
  from its expected arrival. docs/mechanics.md, "Simulator: chance entries by expected time".)
- Missing numbers stop the plan from pricing that part of the log and add a "measure this" step. Nothing falls back
  to a default.
- The route solver keeps its search but scores options by hours to the finish. Distance mode is removed. The
  paced, human-speed apply stays.
