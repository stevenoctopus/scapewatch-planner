# Task 4 report: event-driven simulation

Status: DONE_WITH_CONCERNS. Commit `fdf7a46` "feat(sim): event-driven whole-game simulation" on
`claude/project-thread-vbbwym`. Not pushed. package-lock.json left out.

## What I built

### `src/core/sim/drops.js`
`dropRates(st, p, m, shares, tracks, opts = {}) -> [{ key, perHour, log: true }]`, plus `xpChanceKeys(m, skills)`.
`opts.extraXp` covers XP gained outside the tracks (Alms XP from donated gold). `opts.notes` collects what the model
can't price. Every rate comes from docs/mechanics.md or the catalog's rate column, applied to model data:
- **Pets:** XP gained ÷ 10M; shiny ÷ 50M (1 pet drop in 5). All-skills pet: XP in any skill ÷ 100M (shiny ÷ 500M).
  The chance is linear in XP, so the rate per hour is XP per hour ÷ divisor. Luck XP counts too (lucky tasks, log
  entries, lucky stamp), because the catalog says the Luck pet comes from "Luck XP".
- **Lucky tools:** these are items with `unlockType 'tool'` and `lucky`. Skill XP ÷ 1M; shiny ÷ 5M ("1 in 5 lucky
  rolls"). The lantern (`unlockSkill 'all_skills'`) is all XP ÷ 10M, shiny ÷ 50M.
- **Monster rares:** `share × killsPerHour × rollsPerKill / oneInChance`. rollsPerKill = 1 + 2 × corrupt, the same
  rule valuation.optionValue uses. Key `log:<taskId>:<itemId>`.
- **Dungeon rares:** `share × runsPerHour × p`, with p taken from raids.js (one roll per run per rare). Key
  `log:raid_<id>:<itemId>`.
- **Thief's Gauntlets** (Plunder track): 1/500 at T0, otherwise 1/(1000 × tier) per successful action.
- **Chest D1/D2 tools** (Discover track): one chest per successful action and ceil((t+1)/2) rolls per chest. Each roll
  hits at 1/(300−20t) or 1/(1500−100t), and a hit is shared evenly across the D tools you don't own yet
  (`dtool` items).
- **Left as notes, not priced:**
  - Fortress rares (`'fortress rares: record the rare odds from a Fortress run'`)
  - Chaos Dungeon drops
  - `'unmodelled: treasure chest tier drops (chest loot table not in the game data)'`
  - `'unmodelled: barter almanacs'`

### `src/core/sim/simulate.js`
`simulate(m, p, policy, ctx, opts = { maxSteps: 20000 }) -> { finishHours, timeline, unknown, blocking, steps }`.
`blocking` is a field I added. It holds the subset of `unknown` that makes `finishHours` null.

Each pass of the loop:
1. Apply due lever phases and detours.
2. If every goal is met, finish.
3. If something changed, call `trackRates`, `allocate` (warm `basis`) and `dropRates`.
4. Find the earliest event and advance in closed form: XP and Λ grow linearly, and P = 1 − e^{−Λ}.
5. Settle the new state.

`trackRates` and `allocate` run only after a discrete change. A goal being reached is not such a change: when rates
are fixed, moving along the optimal shares keeps them optimal for the remaining need, and a negative need is
equivalent to 0.

Events:
- **level** for every skill (cap 99, or 120 for the five extended skills)
- **cape:** the skill cape at 50M; the trimmed cape at 100M, or 400M for the five extended skills. Max cape and
  trimmed max cape are only checked when the state holds all 30 skills.
- **goal** reached
- **own:** an item's Λ reaches ln 2. This covers pets, tools, rares, and Alms Path rewards at every 5 Alms levels
  (`log:alms_rewards:lvN`).
- **daily** every 24 h
- **levers:** a policy phase starts
- **detour** start and end
- **donate:** gold held at t=0 is donated when Alms is a goal
- **finish**

Each new log entry adds 1 to logCount, which raises the collector share through the rates cache key. It also adds
`collectionLuckXp(luck level)` Luck XP, and that XP also counts toward the pet and tool Λ. settle() repeats until a
fixpoint, because Luck XP from a new entry can trigger a level, which can trigger another entry.

How the binding rulings are handled:
- **A:** `ctx.goals` replaces the default goals entirely (only the listed skills are goals). Otherwise each skill's
  goal is `m.valuation.targetXp(s)`.
- **B:** a lucky stamp (any owned `luckyStamps:*`) adds `src.taskLuckXp` once a day, on the known track with the
  highest luckXp per hour. Task size is the rules default: 60 for gathering, 40 for processing, 40 kills for slay.
  Seal and writ add `'unmodelled: bounty seal'` and `"unmodelled: master's writ"` when owned. A daily timeline entry
  is written every 24 h either way. When no daily item is owned, the reset is a timeline entry but not a step, and its
  detail is a shared frozen `{}`.
- **E:**
  - `allocate` infeasible names map back to the unknown tracks' `missing` text, for example
    `'fortify: record one Fortress run'` and `'vigor: no activity data'`.
  - A `gold` requirement maps to the rate ctx's `unknownGold` notes, or to `'alms: no track earns gold'` when there
    are none.
  - The simulation then drops those requirements and keeps simulating the rest. Each re-plan tries the full need
    again, so a requirement that becomes possible later (for example a dungeon after a Slay level) is picked up.
  - At the end, any infeasible goal still unmet becomes blocking and `finishHours` is null.
  - `error` becomes a blocking `'error: …'`, and the step limit becomes `'error: step limit …'`.
- **G:** holds through E, because a skill with no activity data stays unknown and blocks.

Policy:
- **farm detour:** all time goes to the known track that drops the target fastest. The choice is re-checked at every
  re-plan, and the detour ends when the target is owned.
- **quest detour:** blocking `'quest <id>: quest time not in the game data'`.
- **lever phases:** one immutable rates ctx per phase, so the rates memo still keys on identity.

### `src/core/sim/rates.js` (small additive change)
Known tracks now carry `src`:
- **skill:** `{kind, skill, tier, successPerHour, taskLuckXp}`
- **fight:** `{kind, taskId, killsPerHour, rollsPerKill, taskLuckXp}`
- **raid:** `{kind, raidId, runsPerHour, rares}`

`skillTrack` now takes `base` from `bestActivityAt(...).xpPerHour` instead of calling `rateAt` too. The value is
identical (rateAt returns that same number) and this saves about 2× in skillTrack. All 14 rates tests still pass.

## Tests (`test/sim-simulate.test.js`, 15 tests)
Synthetic model: brew and fish with one activity per tier at TIER_LEVELS, XP ×√2 per tier, and the real xp table.
The tests use small goals.
1. One skilling skill with constant chance matches `hoursToMax(...).per.brew / ((1+c)/(1−c/2))` within 0.5%.
2. Luck binds: the finish equals need ÷ track luckXp (rel 1e-9), and brew's goal event comes earlier.
3. With no fortify measurement the result is null and names `'fortify: record one Fortress run'`. With the
   measurement, it finishes.
4. With no activity data for vigor, the result is null, `'vigor: no activity data'`.
5. A level-1 account with goals up to 99 terminates under maxSteps, with 98 level events per skill.
6. Daily entries appear at 24, 48 and 72 h.
7. A lucky stamp adds the brew task's Luck XP on day 1 and finishes sooner. Seal and writ are reported as unmodelled
   and the finish is not null.
8. A pet lands at t = ln2·1e7 / XP-rate (rel 1e-9), logCount goes 73→74, and Luck XP = 10 × level.
9. dropRates for pets, shinies, the all-skills pet, and skill and lantern lucky tools (normal and shiny). Owned items
   drop out.
10. dropRates for monster rares (combat fixture, rollsPerKill), dungeon rares, and the Fortress note.
11. Smoke run on fixture-brew with default goals. It logs steps and ms. The result is null because of vigor and Alms.
12. A farm detour on the pet: brew-only until the pet lands at tPet, then the detour ends.
13. A quest detour is blocking.
14. A lever phase gives a `levers` event at t=1 and finishes sooner.
15. A NaN goal gives a blocking `'error: …'` and doesn't throw.

### TDD evidence
RED (tests 1–11 were written first):
```
$ node --test test/sim-simulate.test.js
# Error [ERR_MODULE_NOT_FOUND]: Cannot find module '.../src/core/sim/drops.js' imported from .../test/sim-simulate.test.js
# tests 1 / pass 0 / fail 1
```
The first GREEN attempt had 9/11 passing.
- **Pet test:** found a real bug. `st.own` was updated during the advance, so settle() skipped the crossing and no
  `own` event or log entry was ever recorded. Fixed with a `got` set.
- **hoursToMax test:** asserted `unknown` = [], but `'unmodelled: quests track'` is always informational. The test now
  asserts `blocking` = [] and that everything in `unknown` is unmodelled.
- **Pet-timing setup:** Luck levelled during the test and changed the brew rate. Luck now sits early in level 99.

Then 11/11 passed. Tests 12–15 were added after the implementation, so they passed at once. I checked by mutation that
they bite:
- Forcing the farm shares onto fish makes test 12 fail.
- Ignoring lever phases makes test 14 fail.

Final: `npm test` gives 78 tests, 78 pass, 0 fail.

## Timings
- **Fixture account (fixture-brew, default goals), warm run:** 212 steps, 17–36 ms; 40 ms inside the parallel
  `npm test`. The first cold run in a process is about 38 ms. It runs to t ≈ 2.1M h (Luck 400M from T0 brew only),
  so 87,744 daily entries dominate the time. Without them it is about 5 ms.
- **Realistic-size synthetic account:** 30 skills, 15 skilling skills with 11 tiers each, the combat fixture, one
  dungeon, measured Fortify and Plunder gold; script `/tmp/bench.mjs`, not committed. It takes 961 steps.
  - Rates cache warm (same p): 86–120 ms.
  - Cold (fresh p each run, so every state misses the rates cache): **520–770 ms**.
  - About 80% of the time is `trackRates`: skillTrack, combat.bestFight for every encounter, and the raid runs,
    recomputed at every event because every event changes the cache key. My own code (plan, settle, allocate,
    dropRates) is under 15%.

## Concerns
1. **Performance on a realistic account is over the 50 ms target:** about 0.55 ms per event and about 960 events.
   Every level-up of any skill invalidates the whole rates cache entry. One fix that keeps accuracy is to cache per
   track, keyed only on what that track reads. A skill track needs its own level, Vigor, Luck and Alms levels, capes,
   owned set, logCount and levers; combat needs the combat levels and Slay. That needs a careful dependency audit of
   skilling.xpBonus and durationFor, and of combat, so I didn't do it here. I didn't cut accuracy.
2. **Chest-tier drops (56 log entries) are not priced.** The chest loot table (which items each chest tier holds) is
   in the client's Constants code and the catalog, not in the model's game data. The spec says the catalog is a
   cross-check, not a source. D1/D2 tools are priced. The fix is to add a chest table to the model's data.
3. **Fortress and Chaos rares are always listed as unknown.** ctx.measured has no shape for measured rare odds yet
   (`rr.cal.rare` / `knowledge.chaos` live in src/app). The sim needs a measured-odds format before it can use them.
4. **Shiny pets:** I count the normal pet at XP ÷ 10M and the shiny at ÷ 50M, as collectionLog.js and the catalog do.
   If a shiny drop does not also count as the normal pet, the normal rate would be 4/5 of that. The client code in
   the repo doesn't settle this.
5. **Alms XP from gold** uses gold × (1 + Alms XP bonus), as hoursToMax does. Whether the XP bonus applies to
   donations is not confirmed in the repo. Gold held at t=0 is donated when Alms is a goal.
6. **Lucky stamp task size** uses the rules defaults (gather 60, process 40, slay 40) with no quantity lever, because
   ctx.levers only carries `luck`. Skills with no default size (discover, bard, …) add
   `'unmodelled: lucky stamp on <track> (no default task size)'` and get nothing.
7. **Not modelled, informational or silent:**
   - Task-completion relics and telescopes (they need task counts).
   - First-time gather/craft log entries.
   - Quest unlocks.
   - Almanacs.
   - Gear effects of Thief's Gauntlets and of the unlock effects of chest items. These don't affect current track
     rates.
   - toPlayer doesn't set maxCape, so the luck-unlock count misses it. The log entry for it is counted only when the
     state holds all 30 skills.
8. **Inconsistency in earlier code, noted but not fixed:**
   - valuation.bestActivityAtLevel (and so the track XP rate) ignores fail XP. activityRate (used for taskLuckXp)
     includes it.
   - valuation.optionValue prices all 6 chest slots at 1/(100+50t), while endGoals and the catalog use 1/(300−20t) for
     the 2 even-tier specials.
9. **Interface additions:** `simulate` returns `blocking` and `dropRates` takes a 6th `opts` argument. Both are
   additive.

## Files
- `/home/user/scapewatch-planner/src/core/sim/drops.js` (new)
- `/home/user/scapewatch-planner/src/core/sim/simulate.js` (new)
- `/home/user/scapewatch-planner/src/core/sim/rates.js` (modified: `src`, single best-activity call)
- `/home/user/scapewatch-planner/test/sim-simulate.test.js` (new)

## Fix round 1

Status: DONE_WITH_CONCERNS. Commit "fix(sim): 500M cap, unpriced log sections block, no unsourced rates" (not pushed,
package-lock.json left out). `npm test`: 82 tests, 82 pass. `test/sim-simulate.test.js` has 19 tests.

### Changes
1. **500M cap (Ruling L).** `XP_CAP` is exported from drops.js. A `cap` event fires when a skill reaches 500M.
   - From then on, `applyCaps` in simulate removes the capped skill's XP from every track and zeroes the Luck XP of
     tracks whose lucky-task skill is capped. That skill is `taskSkill`: the skilling skill, or Slay for fights.
   - The LP, xpRate, the stamp choice and farm-track choice all use the capped tracks.
   - dropRates skips capped skills itself, so Λ stops growing.
   - XP lumps are clamped at the cap.
   - A goal above 500M is blocking: `'error: goal above the 500M cap for <skill>'`. It is clamped to 500M so the rest
     of the run still simulates.
   - Note: `'unmodelled: Luck XP from lucky tasks of a capped skill'`.
2. **Shiny skill lucky tools:** the ÷5M rate is removed. They are now the unpriced section `UNPRICED.shinyTools`.
   The lantern shiny ÷50M stays.
3. **Ruling J.** The unpriced sections are defined in `UNPRICED` (drops.js), and dropRates notes, `blocking` and
   `excluded` all use the same strings. `unpricedLogSections(m, st)` lists the open ones:
   - shiny skill lucky tools, checked item by item
   - while the log is incomplete: chest drops, Fortress rares, Chaos drops, almanacs, relics/telescopes,
     quests/quest unlocks, and first gather/process/create entries

   I added the last four beyond the controller's examples because the model can't price them either. Trim them if
   that's not wanted.

   The log is required with the default goals, or when `ctx.log` is true. With `ctx.goals` alone it is not required,
   so the test seam keeps working. Required sections are blocking from t=0 and are listed in `excluded`.
   `partialFinishHours` = the time every goal is met, when every blocking entry is in `excluded`; otherwise null.
   A `finish` event with `{partial: true}` marks it.
4. **Ruling K:** `gainLump` no longer adds to Λ. Donations aren't passed to dropRates (the `extraXp` option is gone).
   Note: `'unmodelled: pet/tool rolls from XP lumps'`. The Alms XP bonus on donations stays.
5. Daily entries appear only while a daily item is owned. The fixture timeline drops from about 87k entries to 175.
6. dropRates counts XP only for skills in st.skills that are under the cap, the same as simulate.
7. The fortify test asserts `blocking`. The note `'unmodelled: Alms Path reward effects (lamps, crystals, chests)'` is
   added at each Alms Path entry.
8. New tests:
   - Ruling J: finishHours null, partialFinishHours equals the plain finish, all sections excluded; a full log gives
     none.
   - Ruling K: an 8M-gold donation gives no pet.
   - Ruling L: a 900M goal errors; a cap event at the exact time; a farm detour ends at the cap with no pet.
   - dropRates: cap and account-only skills.
   - The daily and smoke tests are updated.

### Timings
- **Fixture account:** 173 steps, 6–9 ms warm (23 ms first run), 175 timeline entries. It runs to t ≈ 64k h, where
  brew caps and Luck is stuck.
- **Realistic synthetic account (`/tmp/bench.mjs`):** 1,120 steps (19 cap events).
  - Warm: 111–130 ms.
  - Cold (fresh p): 660–1030 ms. The first run includes JIT warm-up.

### Concerns
1. **Under Ruling L, Luck 400M can become unreachable.** Lucky-task Luck XP is about c/(1+c) of skill XP, with c ≤ 5%,
   so 25–30 skills × 500M × c is roughly 400–700M at most. In both the fixture and the bench, every Luck-giving skill
   caps first and Luck ends `'luck: no track gives Luck XP'`, which is blocking. If the game does pay Luck XP from
   capped skills' lucky tasks, this assumption (the conservative one) changes the result from blocked to finite, so
   it needs confirming.
2. **The LP doesn't see the cap.** It picks shares for the current rates, and the sim re-plans when a skill caps.
   That is optimal while the needs being split are linear, but it can't plan ahead to spread Luck training across
   skills before they cap.
3. **Priced log entries are not goals.** The finish waits only on XP goals. Pets, monster rares and D tools are
   priced, but nothing forces the plan to wait for them. partialFinishHours means "XP goals done, unpriced sections
   aside". Making priced log entries goals is Task 5 (farm detours) or later.
4. The per-section "open" test for chest, Fortress, Chaos, almanacs, relics, quests and firsts is "log incomplete",
   because the model can't tell which entries belong to which section.

## Fix round 2
- Ruling L revised (game owner): a capped skill gains no XP of its own (cap event, XP clamp, Λ stop kept), but its
  lucky tasks keep paying Luck XP. `applyCaps` zeroes `luckXp` only when Luck itself is capped; `dropRates` no longer
  drops Luck XP for capped task skills. The 'unmodelled: Luck XP from lucky tasks of a capped skill' note is removed.
- Tests: dropRates cap test now expects 40/h Luck (brew's 20 kept); new test that a capped skill's track feeds Luck at
  its luckXp rate (finish = need / luckXp), and that Luck at the cap stops Luck XP.
- Stuck diagnostic now fires when every blocking entry is an excluded log section
  (`blocking.every(b => excluded.includes(b))`).
- Not tested: I found no input (public API) that reaches the `dt === Infinity` stall without an infeasible-requirement
  reason, so the requested "excluded section + XP stall" test could not be built (probed zero/tiny rates, epsilon
  goals, gold-covered Alms, absent skills, 4000 fuzz runs; the stuck message never appears). The branch is only
  reachable by a state this model does not produce today.
