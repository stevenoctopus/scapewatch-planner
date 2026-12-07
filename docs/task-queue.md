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
| Master's Writ | once a day, swap a queued task for any skilling task you pick ("any activity you have the level for, at any place you have discovered"), at the quantity lever you pick (up to `LEVER_MAX` 5) | client `DAILY_TOOLS`, writ panel, changelog |
| Bounty Seal | once a day, double a queued task: "twice the quantity: 2x XP and 2x rewards" (slay: "twice the kills") | client `_toolEffect`, changelog |
| Lucky Stamp | once a day, make a queued task lucky: "2x xp, 2x rewards, no failed actions" (slay: "2x slay XP, 2x combat XP for your training focus, +Luck XP equal to both"); not on a task that is already lucky | client `_luckyLine`, `_canStamp` |
| Daily tools | one of each per 24 h (new at 00:00 UTC); one daily tool per task | `LUCKY_STAMP_DAY_MS`, "One daily tool per task." |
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
The daily tools are columns too. Per track i, u_i writs and v_i seals per hour (each tool at most one per 24 h of
play). The queue's own rows then only have to give n_i = ρ_i h_i − r_i u_i − v_i task-equivalents, where r_i is the
written task's size (lever 5) over the track's own task size. A writ row replaces a row before it is rolled again, so it
is not a queue row. A seal row is one, so v_i ≤ n_i (added as a row only where the split breaks it). A written or sealed
skilling task pays 1 credit for its r_i or 2 task-equivalents, so the credit pool loses (r_i − 1) and 1 per use.

The Lucky Stamp runs as a track of its own. For each task track i, the stamp track `stamp:<i>` is the same work with
every task lucky (rates.js `src.stamp`: c = 1, so no failed actions, 2x XP, 2x rewards, and the game's own time for a
lucky task, which is shorter when actions can fail). Its rates feed everything the split counts: XP, Luck XP, gold,
materials, scrolls and log drops. Its tasks are the stamped ones, so s_i = ρ_L h_L. It is held to one a day
(Σ s ≤ T / 24), and to a normal task the queue offered on track i that has no seal: v_i + s_i ≤ n_i and
s_i ≤ (1 − c_i) n_i, where c_i is the base track's lucky share. It dominates nothing in the pruning, and farms, trains
and the backstop don't see it.

With the Fourth Option, each policy's coverage is 0.8 f_{A,B} + 0.2 f_{A',B'} (one more draw of the lane's kind). That is
still a positive sum of terms of the same form, so the separation stays exact (the brute-force test covers it).

Credits are a pool. The whole-game LP gets the stock; farm-pricing and chain LPs get none, so they can't spend it
twice.

## Not modelled yet (in the run's `unknown` notes)

- Server odds, and whether a row's draws are independent (`QUEUE_ROLL_MAX_RETRIES` 20 suggests duplicates are rerolled).
- Adaptive rerolling: the model uses a fixed reroll count per row. Adaptive play would spend fewer credits, so the
  model is a sound inner bound.
- The fourth option's kind is not in the client. Steven's assumption (7 Dec 2026) is used: one more draw of the lane's
  own kind (3 skilling + 1 combat on the skills lane, 3 combat + 1 skilling on the slay lane), and a reroll still
  rolls 2 new options.
- The writ is written at lever 5. A sealed or written task counts as one task for per-task rolls and bank trips at
  the track's own size.
- Task size is taken as uniform over its range (mean = adjusted base).
- The queue order does not feed walking yet (walking.js assumes the previous task was of the same track).
- Lucky options are not picked on purpose (rates carry the average lucky chance).
- Combat options are priced per fight track; the master is fixed per run.

## What this means for the queue items

- **Auditor's Docket** (+1 row) and **Surveyor's Mark** (insert bar): under "always present" with free reorder,
  rows are never the bottleneck, so both are worth about 0 in time.
- **Lucky Stamp** (`luckyStamps:lucky_stamp`) is in the split at its full value (time saved, XP, Luck XP and doubled
  rewards). On the real account it goes to the rarest Bard tier.
- **Master's Writ**, **Bounty Seal** and **Fourth Option** are in the model once owned (`mastersWrits:masters_writ`,
  `bountySeals:bounty_seal`, `fourthOptions:fourth_option`). They save queue rows on the scarcest tasks, so their value
  in hours is whatever the split gains with them. On the real account the LP spends both daily tools on the rarest
  Bard tier.
- **Barter charms** belong to the Barter panel, not the queue.

## Live picks from the plan's prices (Task LP)

Experimental and off by default (settings `planPrices`, `planRerolls`; two toggles on the Queue tab). The prices are
one stretch's duals at today's rates: they do not yet include what a level or a log entry speeds up later, so gold and
by-products look dearer than they are. With `planPrices` off the old estimate picks and rerolls, and each option's
tooltip shows its value at the plan's prices beside the old one. With it on the picks go by the plan's prices; rerolls
stay on the old rule unless `planRerolls` is on too.

`core/sim/optionValue.js`
`nowPrices` takes the LP split of `simulate` at the live account as it stands (no quest walked, no gold donated first,
the live levers, not the search's; seconds, in the search worker; what the simulator still does at once, a craft the
bank can already make, is listed as `before` and the panel says the prices are that later state's) and prices
every activity's and monster's task as a column of that same programme; `optionWorth` gives a queue option its
hours, its worth at the split's duals and its net (worth − hours). The queue's own rows (`q:rows`, the cuts) are left
out of an option's worth: a row on the table has been offered, so they price nothing between its options; what they
charge a type per task is reported as `rent` (an average task on a track of the split has net = rent). A row's best
option is the largest net. A row's nets can all be negative: a row has to be played (or rerolled), so the pick is the
least loss.

A reroll (`rerollGain`) keeps the picked option and rolls two new ones from the lane. Its expected best net is summed
exactly over the queue's own odds (type, lucky chance, size range, node odds; two independent draws), and it is made
when that beats the row's best net by more than its credits at the plan's price of a credit (the dual of the
`q:credits` pool). Draws the plan can't price count as no better than the kept option. This is the adaptive rule the
fixed-count model above does not have; it uses that model's credit price.

What the picks go by, and where the figure is not exact:

- **One-sided prices.** Where the split's dual optimum is not unique allocate returns one valid optimum. The place the
  simulator can test for is a pool with no stock, or a general row, that nothing with hours or units in the split
  moves (`oneSidedTerms`): its price is exact in one direction only. An option's `firm` is its net without those
  terms; the picks go by `firm`, a reroll must pay with and without them, and the tooltip shows both. The exact value
  (the minimum over the dual face) would be one LP per option and per reroll outcome, so it is not computed.
- **The bank** is threaded through the queue as the food budget is: the current task, then each row's picked option,
  in the queue's order now, each taking what it uses and adding what it makes. A fresh roll's draws are priced on the
  bank its row finds. A part-fed task feeds floor(stock ÷ expected use per unit) units; no bound on that.
- **Gold.** With Alms donations on, a task on gold is priced on what the pending donation leaves (alms.js's reserve);
  with them off, on the gold held.
- **Two scales.** An option the plan can't price keeps the old estimate's value and is chosen only in a row with no
  plan-priced option; each scale turns hours into pixels at its own price, and the panel shows two totals.
- A failed price computation leaves no prices (the old estimate picks, the panel says why).
