# The task queue

How the simulator models the game's task queue (src/core/sim/taskQueue.js, hooked into simulate.js). Every rule
below says where it comes from. Rules the client doesn't show (the server rolls them) are marked **unproven** and
appear in the run's `unknown` notes.

## Decisions (Steven, 7 Dec 2026)

- **Always present.** The route assumes the player (or the tool) picks every row, rerolls, reorders and switches
  lane. Automaters (relics) only pick while you're away, so they play no part.
- **Don't copy the app's queue heuristic.** The simulator chooses the picks, lanes, rerolls and levers that finish
  fastest. The app should later follow the simulator.

## Rules from the game code (client bundle of 7 Dec 2026)

| Rule | Value | Source |
|---|---|---|
| Options per row | 3 | `QUEUE_OPTIONS_PER_SLOT` |
| Skills lane row | 2 skilling + 1 combat | changelog v0.9.90; Steven |
| Slay lane row | 1 skilling + 2 combat | changelog v0.9.90; Steven |
| Reroll | keeps the picked option and rerolls the other two from the lane you're on: 5 credits (skills lane, 2 new skilling options) or 10 (slay lane, 2 new mobs). A skip costs the same. | rules, changelog |
| Credits earned | +1 per **skilling** task, 0 per combat task; +10 per Thank You (12 h); a quest's `rerollCredits` (20) | changelog v0.9.92, `THANKS_REWARD_REROLL_CREDITS` |
| Rows | 5, +1 per 500 total level up to 3000, +1 with Auditor's Docket, at most 12 | `TASK_QUEUE_BASE_SLOTS` etc. |
| Reorder | rows can be reordered freely | `task_queue_reorder` |
| Surveyor's Mark | the NEW TASKS bar (rows below it are held; the bar's lowest row is 2) | client |
| Fourth option | each new row has a 20% chance of a 4th option | `FOURTH_OPTION_CHANCE` |
| Task size | base = 60 / 40 / 40 (gather / process / slay) + floor(total level / 100) × 6 / 6 / 3; adjusted = max(10, base + 10 × quantity lever); rolled in [round(b/2), round(1.5b)] | `DEFAULT_*_QUANTITY`, `QUANTITY_BONUS_*`, `QUANTITY_MILESTONE_INTERVAL`; all 30 options in the export fit |

## Draw odds (client display formula, **unproven** on the server)

- Skill: ∝ 1.25^skill lever over the 15 rollable skills, plus the "quests" pseudo-skill when a quest visit step is
  possible (its share gets +2.5% per Questing Sextant and +1% per telescope, as the client shows).
- Activity within the skill: ∝ baseQty × 1.25^(weight lever × almanac multiplier), over unlocked activities.
- Node: ∝ 1.25^node lever among the nodes that have the activity (walking.js prices the walk).
- Mob (combat option): ∝ 1.25^(lever × (2 on Chaos, else 1)) in the slayer master's tier pool.

## The exact model

A row is handled by a **policy** π = (lane, rS, rC): the lane to roll it on, and how many skilling and combat rerolls
to spend on it. Under π the row shows A = a + 2rS skilling draws and B = b + 2rC combat draws (a, b from the lane) and
costs 5rS + 10rC credits. With draws independent, a set S of task types is offered (at least one) with probability

f_π(S) = 1 − (1 − P(S))^A (1 − Q(S))^B,

where P(S), Q(S) are the skilling and combat odds of the types in S. f_π is a coverage function, so it is submodular.
Because you pick one option from each row and can reorder freely, the task mixes you can reach with a mix of policies
w are exactly the base polytope of Σ_π w_π f_π (a polymatroid, Minkowski sum over policies). To check a mix x, the
model finds the most violated set S. For a coverage function of this form, that set is the best pair of prefixes when
skilling types are sorted by x/p and combat types by x/q. `mostViolated` does this, and the tests check it by brute force.

The LP split (`allocateQueued`) adds the policies as columns (rows per hour, credits used) and adds cuts from
`mostViolated` until the mix is reachable. Rows that only offer tasks no track runs are **spill**: they take no time.
Credits are a pool. The whole-game LP gets the stock; farm-pricing and chain LPs get none, so they can't spend it
twice.

## Not modelled yet (in the run's `unknown` notes)

- Server odds, and whether a row's draws are independent (`QUEUE_ROLL_MAX_RETRIES` 20 suggests duplicates are rerolled).
- Adaptive rerolling: the model uses a fixed reroll count per row. Adaptive play would spend fewer credits, so the
  model is a sound inner bound.
- The fourth option's kind is not in the client, so the 20% row is ignored.
- Task size is taken as uniform over its range (mean = adjusted base).
- The queue order does not feed walking yet (walking.js assumes the previous task was of the same track).
- Lucky options are not picked on purpose (rates carry the average lucky chance).
- Combat options are priced per fight track; the master is fixed per run.

## What this means for the queue items

- **Auditor's Docket** (+1 row) and **Surveyor's Mark** (insert bar): under "always present" with free reorder,
  rows are never the bottleneck, so both are worth about 0 in time.
- **Fourth Option**: can't be valued until its kind is known.
- **Barter charms** belong to the Barter panel, not the queue.
