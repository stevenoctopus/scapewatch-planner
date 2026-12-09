// Event-driven whole-game simulation. From the live account it steps from event to event; between events every rate
// is constant, so progress is closed form: XP grows linearly, and each chance item's Λ (expected drops) grows
// linearly, its ownership being P = 1 − e^{−Λ}.
//
// Each step: rates for every track (rates.js, only when something changed), the time split that minimises the latest
// finish (allocate.js, warm-started), drop rates under that split (drops.js), then advance to the earliest event:
//  - a skill reaching its next level, a cape threshold (50M; trimmed 100M, or 400M for the five 120 skills), its goal
//    or the 500M hard cap (there the skill's XP total stops and feeds no goal; its lucky tasks still pay Luck XP,
//    and the XP of each action still rolls its pets and lucky tools, Ruling AT: the owner, 7 Dec 2026, "you always
//    gain xp", the cap stops the total only; a goal above 500M is a blocking error);
//  - a chance entry's ownership event, at its expected arrival (Ruling AR, Task AR; "Chance entries" below): Λ = 1
//    for an entry alone on its exposure (for a key the Thank You claims roll, with their jumps: crossAt); for the
//    k-th likeliest of a family rolled in parallel, the family's k-th expected order statistic; for a missing-only
//    group (a Fortress band: a hit gives an item you lack, drops.js) its next item's, at Λ_group = j hits for the
//    j-th item it gives; an entry that is certain once its track has time
//    (Fortress Banners and Ledgers the run reaches) is owned at once (dt = 0);
//  - a daily reset (every 24 h) while a daily item is owned;
//  - a Thank You claim (every 12 h, rules R.THANKS_REWARD_*) whose Alms XP takes Alms past one of the thresholds above;
//  - a lever phase or a detour coming due (policy);
//  - a material pool the split draws down running out (Task 7i, below).
// A new log entry (pet, tool, rare, cape, Alms Path reward) adds 1 to the collector count and 10 × Luck level Luck XP
// (rules.collectionLuckXp). The run ends when every goal is met (with the log required, every gated log entry too:
// below). Every XP gain rolls the pets and lucky tools of its skill and of all skills (Ruling X; ruling K's "XP lumps
// don't roll" now covers only lamps and quest rewards, which aren't modelled): track XP through dropRates (donated
// gold through its almsPerGold), and the lumps (Thank You Alms XP, gold held at the start and donated, log-entry Luck
// XP, the lucky stamp) as they land (roll). The Alms pets exist and donations and Thank You claims are Alms's only XP,
// so they must roll. A claim adds perClaim / divisor to Λ of each Alms-rolled key, so those keys cross where crossAt
// puts them (at a claim, or between two by the continuous rate); one only the claims roll waits on them.
//
// Goals: ctx.goals ({skill: targetXp}) when given (only those skills), else m.valuation.targetXp(s) for every skill.
// Luck is met through Luck XP (lucky tasks, log entries, the daily lucky stamp); Alms through gold, donated as it is
// earned (XP = gold × (1 + Alms XP bonus), as valuation.hoursToMax counts it). Gold is donated when Alms is a goal or
// the log is required (the Alms pets need Alms XP; gold buys nothing else in the model), else kept.
//
// The collection log (ruling J): with the default goals (or ctx.log true) every log entry is required, so each log
// section the model can't price (drops.js unpricedLogSections) is blocking and named in `excluded`. With the Fortress
// run model on (ctx.fortressCal measured; rates.js fortressModelled) the Fortress is priced entry by entry, and the
// entries the best run at the final state still can't reach are named (drops.js fortressUnreached) and block the same
// way; a deeper run later in the game prices them.
//
// Priced log entries gate the finish (ruling U): with the log required, every entry the drop model prices and the
// account lacks (drops.pricedLogKeys: pets, shiny pets, lucky tools, monster and dungeon rares, Thief's Gauntlets, the
// chest section and the first scroll of each tier, the Barter almanacs, task automaters and telescopes (Task 7g,
// taskDrops.js: rolled per successful Barter action / per completed task), the Fortress entries when it is priced) must be owned too. They are requirements of the time split next to the
// skill goals (Ruling AA, Task 7e; logNeeds): an entry's chance intensity Λ grows linearly with each track's hours, so
// "its expected exposure is delivered" is the linear row Σ_i h_i · rate_i ≥ 1 − Λ(now) of the same LP (allocate.js): Λ
// = p × exposure, and the expected exposure to one hit is 1/p. A missing-only group (a Fortress band) is one row,
// Λ_group ≥ j_max − Λ_group(now) for its last missing item (every hit is a new item: j_max hits). A family rolled in
// parallel is one row, its last arrival's, and an XP family next to its skill's XP goal is that skill's XP row.
//
// Chance entries are priced by their expected time (Ruling AR, Task AR; the owner chose the mean, not the median;
// expect.js has the forms and their error bounds). Exposure is counted in each source's own units, and an entry with
// chance p per unit arrives after an Exp(p) exposure.
//  - Alone on its exposure (a stage of a staged family, a Thief's Gauntlet, a first scroll): E = 1/p, Λ = 1.
//  - A missing-only group: its j-th item after j hits (j/p). Counted needs follow the same rule: N hits of one rate
//    are expected after N/p (Ruling AH's poissonMedian(N) is superseded; gems, when they are modelled, are N hits).
//  - A staged family: its stages are sequential, so their expectations add exactly; each stage is alone while open.
//  - A family rolled in parallel on one exposure (drops.parallelFamilies: a monster's rares per loot roll, a dungeon's
//    per run, a skill's pet, shiny pet and lucky tools per XP, a tier's telescope and its shiny per task, a chest
//    tier's first chest and unlocks per chest): the whole set is expected at E_max = ∫₀^∞ (1 − Π (1 − e^{−p_i λ})) dλ
//    and its k-th arrival at the k-th expected order statistic E[T_(k)]. The family is ONE row, Λ_last ≥ p_last ×
//    E_max. Its ownership events: the k-th likeliest member (ties by key) is owned at exposure E[T_(k)] (thr: its own
//    Λ = p_k × E[T_(k)]). Which member arrives k-th is random; the model has to name one, and names the likeliest. The
//    event times are exact expectations of the order statistics; the naming is a convention, and only what an event
//    does depends on it (below).
//  - An XP family next to its skill's XP goal G: one requirement, E[max(G, last arrival)] = G + ∫_G^∞ (1 − Π (1 −
//    e^{−p_i x})) dx XP, which replaces the goal (goals[s]; trueGoals keeps the goal as asked; the goal's timeline
//    entry says withEntries). A value past the 500M cap cannot be a goal on the XP total: the goal stays as asked
//    and the family's own row asks the same exposure, p_last × E[max(G, last arrival)], its last member's event
//    standing for "both are done" (Ruling AT: the rolls go on past the cap, so the row can be met). Not folded:
//    'xp:any' (its exposure is the XP of every skill, no one row) and a skill with no goal or with its goal met.
// What an ownership event does, at that expected time: the entry counts in the log (the collector share logCount /
// logTotal moves every rate that reads it, and 10 × Luck level Luck XP lands); an unlock's effect is on (a pet, a
// tool, a telescope: the rates read st.own); a staged family's next stage opens (dropRates rolls the lowest stage not
// owned); the row leaves the split's requirements; a farm on it ends; the backstop looks at what is left.
// The collector share (review AR I2; Task AR fix 1, item 2). The share the rates read at time t is the number of
// entries whose ownership event is at or before t, over the total: a step at each entry's expected arrival. What
// is true of it, and what is not:
//  - It is NOT the expected owned count Σ_i P(τ_i ≤ t). For one entry rolled at a constant rate the model counts 0
//    before E[τ] (the true chance of holding it is then up to 1 − 1/e = 0.632) and 1 after (the true chance is under
//    1). What the step keeps is the entry's expected owned time over an unbounded horizon, ∫₀^∞ (1{t ≥ E[τ]} −
//    P(τ ≤ t)) dt = 0; over a horizon T it under-counts the owned time by E[(τ − T)⁺] − (E[τ] − T)⁺ ≥ 0.
//  - The rates are NOT linear in the share. Its terms are (the XP bonus, the flat action seconds, the success
//    sources, the crit chance and damage), but a rate is their product over the action time: Brew T0 on the test
//    fixture gains 36% from share 0 to 1 and sits 1.06% under the chord at 1/2 (sim-rates.test.js). So even with the
//    exact expected count the rate would not be the expected rate; "by linearity" does not apply.
//  - With the share moving inside a stretch no rate is constant between events, which is what this file's closed
//    forms and its one split per stretch rest on. So the step is kept.
//  - NO BOUND IS PROVEN on what the step does to the finish. A bound needs every rate shown monotone in the share
//    and the finish shown monotone in the rates under re-planning; neither is proven here. This is an open
//    approximation, the same kind as the unlock effects and the stage openings landing at the expected arrival (and
//    the naming of the k-th arrival), and "Two finishes" below claims nothing that depends on it being exact.
//
// Two finishes (Task AR part 3). finishHours / partialFinishHours, as before, is the time every requirement row is
// met: every XP goal reached and every chance requirement given its expected exposure. It is the OBJECTIVE (the split
// minimises it, the search compares plans by it), for these reasons.
//  (a) With rates that do not change, and for a split that is one LP with linear rows (the plain LP: XP goals, Luck,
//      gold, log rows, material pools), it is a lower bound on the expected finish of every policy, adaptive ones
//      included. Proof: let H_j be the hours a policy spends on track j until it is done (random) and X_f the exposure
//      requirement f turns out to need (random, E[X_f] = E_f above; its law is the same under every policy that
//      cannot see the rolls ahead). Done means Σ_j r_fj H_j ≥ X_f for every f. Take expectations: h = E[H] satisfies
//      Σ_j r_fj h_j ≥ E_f, the LP's rows, so E[finish] = Σ_j h_j ≥ the LP's optimum.
//      NOT covered by this proof: a split with chest columns (the Treasure Scroll queue's rows, queueSolve: the chests
//      are not linear in the hours, the split is the best of one LP per classification, and an expectation of
//      splits from different classifications need not satisfy any one of them), and the lumps (Thank You claims,
//      log-entry Luck XP, the lucky stamp: they are not in the LP at all). For those the number is this plan's row
//      time and no bound is claimed.
//  (b) It is attained, not only a bound, when no random requirement shares hours with ANY other requirement, random
//      or certain: the policy "work on each requirement until it lands" spends X_f / r_f on each, E_f / r_f expected,
//      the LP's value. One exception is exact although it shares: an XP family with its own skill's XP goal, whose
//      row is E[max(goal, arrival)].
//  (c) What is left between it and the true optimum is every random requirement that shares hours with another
//      requirement, a certain one included. Two families on one track: the LP counts the hours once for both, as if
//      both needed their means in the same run. A rare next to a goal: a fight that pays Slay XP at x an hour toward
//      a goal G and rolls a rare at r an hour has the row time max(G/x, 1/r), and the true optimum is
//      E[max(G/x, τ)] = G/x + e^{−rG/x}/r, strictly more (sim-expect.test.js). This is the common case, not a corner:
//      monster rares next to Slay and combat XP, almanacs next to Barter XP, telescopes and chest unlocks next to
//      skill XP, 'xp:any' next to every goal. Only an XP family with its own skill's goal is folded.
//  With rates that change along the run (levels, unlocks, the collector share) the proof holds stretch by stretch
//  only for the plan's own order of work: a better order could finish sooner, so the number is this plan's row time,
//  not a proven lower bound on the best plan. Finding the order is the search's job.
// expectedFinishHours / expectedPartialFinishHours and `expected` (Task AR part 3; fix 1, item 4) price ONE concrete
// policy π on the simulation's own rates (expect.js ArrivalPaths):
//   1. hold the plan: the same hours on the same tracks up to its end T, whatever lands when;
//   2. then farm what is still missing, one unit after another, each until it has landed. A unit is a family rolled
//      in parallel, a single entry, a missing-only group, or a staged family (its stages in order).
// The value is  ∫₀^T (1 − Π_u F_u(t)) dt + Σ_u E[exposure u still needs at T] / farm_u  (body + tail), where F_u(t)
// is the chance unit u is complete by t on the plan's exposure paths and the integrand is 1 before certainHours (the
// plan's certain requirements: the XP goals as asked, the entries certain at once).
// The paths are the simulation's: the XP of each skill (an XP-rolled entry's Λ is XP gained ÷ its divisor for as long
// as the plan gains XP, owned in the plan or not); every other entry's Λ as the plan rolls it, up to its ownership
// event (a family by its exposure, a staged family as the chain of its stages, a group as hits).
// The farms (farm_u, exposure per hour): the farm state is the plan's end state, its levels, capes and certain
// entries, with NONE of the plan's chance entries: their unlock effects off and their log entries out of the
// collector count, so no farm is priced with the effect of the entry it waits for. Of that state's known tracks that
// draw on no material pool (a farm can last any time), the one that rolls the unit fastest gets all the time. A chest
// unit: for each tier, the split the LP finds over those tracks and the trips for that tier's chests alone, with the
// chests the Treasure Scroll queue gives at that split (scrollQueue at it, so they are what the split makes whether
// or not the search found the best split); the unit's best tier. Alms XP with no gold to donate: the Thank You
// claims, counted in whole claims (an upper bound). No farm: no finite value (Infinity).
// What is PROVEN, and under what. Call A the assumption that a rate does not depend on which chance entries have
// landed: along the plan it is the simulation's at that time, and in a farm it is the farm state's.
//  - Under A, expectedFinishHours ≥ E[finish of π] ≥ the best policy's expected finish. Proof: with τ the time π is
//    done, E[τ] = E[min(τ, T)] + E[(τ − T)⁺]. (i) E[min(τ, T)] = ∫₀^T P(τ > t) dt, and P(τ ≤ t) = Π_u P(u complete by t)
//    for t past the certain requirements, 0 before: the plan's hours are fixed, so the units' rolls are independent
//    given the paths. The recorded paths leave out rolls the plan really makes (below), so each F_u is at most the
//    true chance and the integrand at least the true one. (ii) After T the farm of u lasts at most (the exposure u
//    still needs at T) / farm_u (earlier farms may have rolled it too, never taken any away), so E[(τ − T)⁺] ≤
//    Σ_u E[need_u] / farm_u by linearity, with no assumption on how the units depend on each other; E[need_u] is
//    E[(X_u − λ_u(T))⁺] for the unit's random need X_u and its recorded exposure λ_u(T), which falls as λ_u(T) rises,
//    so the recorded (smaller) exposure gives at least the true value. π is one policy, so the best is no slower. ∎
//  - A is NOT true of the game: an entry that has not landed gives no unlock effect and no collector share, so on a
//    run where entries are late the held plan delivers less XP and less exposure than the paths say, levels come
//    later, and the certain requirements are not certain by certainHours. The farm state takes the plan's own chance
//    entries out, which removes the plainest case (a pet farmed at the XP rate the pet itself gives: with the end
//    state's own rate the value falls UNDER the entry's true mean, sim-simulate.test.js), but its levels are still
//    the plan's, and "fewer entries owned is never faster" is not proven here either. So this is NOT a proven bound
//    on the real game.
//  - Where A holds (no rate depends on a chance entry: no collector total, no unlock among the gated entries) and
//    the split is one LP with linear rows at rates that do not change, both sides are proven:
//    finishHours ≤ the best policy's expected finish ≤ expectedFinishHours. Nowhere else is that order claimed: with
//    rates that rise along the plan the farm can be faster than the plan was, and expectedFinishHours can come out
//    below finishHours.
// Left out of the paths, each on the upper side: rolls the plan makes after an entry's ownership event are counted for
// XP-rolled entries (exactly, from the XP path) and not for the others (kills made for XP after a monster's set is
// done, tasks after a telescope; a chest extender's or reducer's later stage before the plan opens it); the lumps of
// a stretch count at its end (a Thank You claim inside it a little late); a farm's rolls of other units; the chests'
// Discover XP in a farm.
// `expected` = { rowHours (the plan's end T: the row time), hours (body + tail), body (Gauss-Legendre per stretch),
// tail (closed forms and arrivalIntegrals), err = bodyErr + tailErr (bodyErr: the difference of the n- and 2n-point
// rules, an ESTIMATE; tailErr: arrivalIntegrals' PROVEN bound over the farm rates), lo, hi (a proven enclosure of
// the value π has under A on these paths, round-off aside: lower and upper sums of a body integrand that only falls,
// and tail ∓ tailErr; it encloses the number, it is not a bracket of the optimum), pAllByEnd (P(every entry has
// arrived by the plan's end)), certainHours, entries (gated entries counted), left (gated entries the plan did not
// own: not counted), goalsOpen (XP goals not met: not counted) }. It is null under opts.medianRule and with
// opts.expected false (callers that read the finish only). With no chance
// entry gated both finishes are the same number.
// The split's candidates are the known tracks (a skilling skill's every tier it can do, 'skill:<s>:t<tier>', Ruling AC,
// Task 7g2: a lower tier serves its tier-matched entries and, with faster actions, the per-task ones; tiers strictly
// dominated in every row of the LP are left out, undominated) plus the fight track of every monster that drops a gated
// rare still missing ('fight:<taskId>', rates.fightTracks, Ruling Z: the most kills per hour over its loadouts and toggles), so
// the goals and the log are served jointly from t = 0, and the finish is the split's last requirement met (each an
// event: a goal or an ownership event). Lumps are not anticipated: the split sees the Λ the Thank You claims, log-entry
// Luck XP and lucky stamps have rolled so far, as it sees their XP (the Alms need is goal − XP now, the claims lower
// it at the next solve). Warm starts: the requirement keys are the entries some candidate track drops; when one
// crosses it leaves the keys and that solve starts cold (dropping a row whose need is ≤ 0 changes neither the
// feasible set nor the optimum, so it is the same split).
// Treasure chests (Task 7f; Task 7h, Ruling AE: the Treasure Scroll queue; scrolls.js): a chest of tier t comes from a
// tier-t Treasure Scroll (made by the Bard tracks) once its ceil((t + 1) / 2) steps are done (by the Discover tracks'
// steps, landing on a random held scroll, and by directed trips to its targets, Task 7h2, Ruling AP), pays (t + 1) ×
// 250 Discover XP (toward the Discover goal, and rolling its pets) and its loot's Λ (the chest log: unlocks, the
// extender / reducer family's lowest missing tier, the D-tool groups, the first chest of each tier). The chests of
// every split, the LP's, a farm's or a train's, are scrollQueue's at it (from the split's scrolls, Discover steps and
// directed steps per hour, r_pass = 0 and B = 1 + the Discover tools owned): they are part of its drop rates
// (dropRates opts.chests) and of Discover's XP rate between events. The LP has a column per tier made, held to those
// chests by linear rows (queueSolve): it can't send Discover's steps to the tier it wants. It has a trip track per
// tier made too ('trip:t<k>', scrolls.tripId), τ hours a step (tripTau: the map's expected extra travel over the
// player's move speed), which are hours of the split giving nothing but directed steps to that tier: a trip's time is
// in the shares and the finish like any track's. No map to cost the trips: no trip track, and an unmodelled note.
// Ordinary travel passing a target (r_pass) is not computed: 0, and an unmodelled note (chests come a bit sooner in
// the game). ctx.scrollTrip (tests and benchmarks): { hours: τ } or { px: extra map units a step } in place of the map,
// { pass: r_pass }.
// Material flow (Task 7i, Ruling AF; rates.js PROCESS_PAIRS): a processing tier on real input uses its tier's raws and
// makes its product; its Scrap variant pays half XP and uses nothing; a gathering tier makes the raws. The bank's raws
// and products by pool (rates.materialStock, from p.bank through ctx.measured.recipes) are st.stock. The LP gets a row
// per pool a candidate draws on, Σ h (made − used) ≥ −stock (materialAux; allocate.js aux.pools / aux.stock), next to
// the chest rows when there are any. Between events the stock moves at the split's net rates (as XP does, so with
// both ends ≥ 0 it never dips below 0 in between); a pool the split draws down hitting 0 is an event (timeline
// 'stock', { pool, empty: true }) after which the split is re-solved without that stock. The LP keeps the stock ≥ 0 up
// to its own finish, so this fires when a stretch outlives the LP's plan for the stock, and on single-track splits: a
// farm, a train, the backstop and the lucky stamp take a real-input track only while its raws are in stock (fed), so
// they move to another track (its Scrap variant) when they run out. A train or farm detour on a paired processing
// skill is not a single track (Ruling AM, Task 7i fix 1): it solves the LP over that skill's tracks (real input and
// Scrap) and its gathering skill's (chainSplit), so the chain that feeds the real input is kept: a train's requirement
// is that skill's XP, a farm's the target's log row (Ruling AO, Task 7i fix 2). The stock never goes below 0: a value
// within round-off of 0 lands on 0, and a real overdraw (none should happen) is kept and blocks, one entry per pool
// (overdrawText, stockAfter).
// The auto-farm is now only the backstop for entries the split can't serve, once the skill goals are met and the
// split serves none of the entries left: those certain at once (Banners and Ledgers, instant: no time) and those only
// the Thank You claims roll (the Alms pets with no gold donated: waited for on the first known track). It takes them
// one at a time as farm detours ('auto:<key>', timeline detail auto: true; autoPick: the fewest expected hours
// first). A policy detour running or coming due wins; the split or the backstop resumes when it ends. Entries no known
// track drops when nothing else is left are named 'log <key>: no known track drops it' in `blocking` and `excluded`
// (a Fortress one by its requirement, fortressUnreached; a monster rare whose fight is unknown with the reason, '…
// (fight:<id>: needs Slay 50)'), so the finish is null and partialFinishHours is the time everything else priced (the
// skill goals and the other entries) was done. Raids are tracks like any other (a dungeon rare on its delve track, a
// Fortress band on fortify; both exclusive with tasks). A Slay level too low is a train detour's to fix (a policy the
// caller passes); the split then finds the fight.
//
// Daily items (ruling B): a lucky stamp makes one extra lucky task a day on the best luck track (most Luck XP per
// hour), adding that task's Luck XP; bounty seal and master's writ are not modelled ('unmodelled: …'). With the task
// queue (ctx.taskQueue, taskQueue.js): the split chooses all three (dailyCols); the stamped tasks are a track of their
// own ('stamp:<id>', withStamps: the base track with every task lucky), one task a day at most.
//
// Thank You reward (client constants THANKS_REWARD_COOLDOWN_MS 720*60*1e3, THANKS_REWARD_ALMS_XP 1e3,
// THANKS_REWARD_GOLD 1e3, THANKS_REWARD_REROLL_CREDITS 10; the app claims it as soon as it is ready, app/rewards.js):
// claimed every 12 h of sim time, the first after ctx.thanksInHours (hours until the account's next claim is ready, 0 =
// now; default 12, i.e. just claimed; app/rewards.js knows it as thanksIn). It pays a flat 1,000 Alms XP (an XP lump, up
// to the 500M cap; the game grants a flat amount, no Alms XP bonus), and 1,000 gold, donated at once (gold × (1 + Alms
// XP bonus) Alms XP) when Alms is a goal or the log is required (donatesGold), else kept. The 10 reroll credits are
// recorded on the timeline only: the simulation tracks no reroll credits (task rerolls aren't modelled).
// The claims between two events are applied in closed form when the later event is reached, as one timeline entry
// (kind 'thanks', at the last claim's time, detail { claims, from: first claim's time, almsXp, gold, rerollCredits,
// donatedXp? }). That is exact because a claim changes nothing the rates depend on unless its Alms XP takes Alms past a
// threshold (level, cape, goal, 500M cap); so the first claim time at which the stretch's Alms XP (its rate plus the
// claims so far) reaches the next Alms threshold is an event like any other (crossAt below), and the level moves at
// that claim. Nothing else re-plans on a claim: the donated XP lowers the Alms need, which the split sees at its next
// solve. When nothing else moves, the claims are an event only while Alms is the one open goal (with another goal
// stuck the finish is null). opts.thanksEachClaim (tests only) makes every claim its own event instead: the reference
// the closed form is checked against. opts.onSplit(t, shares, production, info) (tests only) is called with every split
// as it is made (production: the chests per hour it makes, scrollQueue's, by column id, scrolls.chestCol; info:
// { planned: the LP's own chest columns per hour or null, converged: whether they are the queue's (queueSolve),
// queue: { tracks, B, r, tau } or null when no chest can be made (tau: hours per directed step, null with no trips;
// the trip tracks are not in tracks, their shares are 'trip:t<k>'), finish: the LP's finish in hours from now, or null when
// the split is not the LP's }). opts.queueLocal (tests only) turns off queueSolve's enumeration of the cuts (the local
// search alone).
//
// Policy = { detours: [{ id, kind: 'quest'|'farm'|'train', target, level?, at }], levers: [{ at, levers }], questAt?: { questId: hours } }.
//  - farm: from `at`, all time goes to the track that drops `target` (an own key) fastest, until it is owned (re-chosen
//    when the rates change: a higher skilling tier unlocked is a new track, a timeline entry with its id). When that
//    track is a paired processing skill's, the time goes to the chain's split instead (Ruling AM), the LP over that
//    skill's tracks and its gathering skill's with the target's log row its requirement (Ruling AO: so the chain
//    drops the target; the single best track when no chain track does; track 'chain:<skill>' when more than one track
//    has time).
//  - train: from `at`, all time goes to the known track with the most XP per hour in skill `target` (Luck: Luck XP;
//    Alms: gold, which is donated as XP when Alms is a goal; ties by track id), re-chosen whenever the rates change,
//    until that skill reaches `level` (at most its level cap), meets its goal or hits the 500M cap. Then the split is
//    the LP's again. A paired processing skill (rates.PROCESS_PAIRS) trains on the chain's split instead (Ruling AM):
//    the LP over its tracks and its gathering skill's, need = its XP to the train's end (track 'chain:<skill>' when
//    more than one track has time). A skill not on the account, a level that isn't a whole number, no known track that trains it, or
//    Alms when Alms is not a goal (no gold is donated then, so Alms gains no XP) block, as a farm with no track does.
//  - one detour runs at a time: a detour coming due ends the one running (timeline: end, replaced), and a replaced
//    train or farm does not resume afterwards. So 'train X 99' means "until X reaches 99 or the next detour starts",
//    and 'farm T' "until T is owned or the next detour starts".
//  - quest: from `at`, run quest `target` (a quest id; quests.js): its walk, kills and raid runs each have all the time,
//    then its rewards land. Skipped when done or running; blocks when it can't be done then (requirements, no safe
//    fight, no run) or another quest is running. It does not end a farm or train, which resume after it.
// Quests (quests.js): with the log required every quest is an entry, so each runs as soon as it can be done (questNext:
// the quests begun first, then the game data's order; at most MAX_ACTIVE_QUESTS begun), one at a time, as its own trip:
// segments (the walk, then each kill / dungeon / Fortress step on its own track) that each get all the time, an event
// at each segment's end. At the end the quest XP (× (1 + the Alms quest bonus); it rolls nothing, Ruling K), gold
// (donated as any), the unlocks (log entries, their effects on) and the quest's own log entry land; the Quest Cape once
// every quest is done. Quests the run can't do are named ('quest <id>: <why>') in blocking and excluded.
//  - levers: from `at`, ctx.levers merged with these.
//  - questAt: { questId: hours }: with the log required, that quest is not started before then (the search times the
//    quests by value; a quest not named runs as soon as it can). The time it comes free is an event.
//
// First split (Task LP; optionValue.js nowPrices): with opts.firstSplit the run is only the LP split of the account as
// it stands: no quest is started first, the gold held is not donated at the start (the split's gold requirement
// counts it as given), and the caller passes no policy (the context's levers are the live ones). What the start still
// does at once is listed in `before` (the timeline up to the split: crafts the bank can already make, capes and
// rewards due), so a caller can say the prices are those of the state after them. It returns
// { ..., firstSplit: { t (0), before: [{ kind, key? }], finish, prices (allocate.js's duals of that split), shares,
// lp: { tracks, need, logRates, aux, production } (the programme that was solved, as allocate got it: the candidates,
// their Λ rates, every pool and row, the queue's and the chests' included; production: its columns' units per hour),
// stock (what the split was given), rerollCredits, almsPerGold, queue: { typeOf, rowsPerHour, p, q, deadSkill, combat }
// (the queue's draws; null without ctx.taskQueue), probes?, probeError? } }. opts.firstSplit.tracks(st, p, m, ctx) ->
// { id: track } (optional) names extra tracks to price: the split's programme is then built once more with them next
// to the candidates and no tier pruned, by the same code (plan), and recorded instead of solved (probes: the
// programmes it built, each { tracks, need, logRates, aux }), so each extra track's column is exactly what the split
// would have been given for it. Nothing is solved twice and the split's result is unchanged. When the first plan is
// no LP split (a farm, a train, nothing the split can serve) the run returns there with no firstSplit; a run whose
// goals are met returns as usual.
//
// Result: { finishHours: number|null, partialFinishHours: number|null, timeline: [{t, kind, detail}],
//           unknown: string[], blocking: string[], excluded: string[], steps, gold, stock, poolsUsed }.
// `steps` counts every event step (the auto-farm's included), bounded by opts.maxSteps (default 20,000). `gold` is the
// gold held at the end (kept when it is not donated: Alms not a goal and the log not required). `stock` is the raws and
// products held at the end, by pool ('raw:<gathering skill>:t<k>', 'made:<processing skill>:t<k>'). `poolsUsed` is
// the sorted pools some split of the run drew on (a real-input track with time; app/simApp.js restarts on their bank).
// `unknown` lists everything the model can't price; entries starting 'unmodelled:' are informational. `blocking` is
// the subset that leaves a goal (or a policy step) without a time, in which case finishHours is null. `excluded` is
// the part of `blocking` that is unpriced log sections and log entries no known track drops; partialFinishHours is the
// finish of everything else, the skill goals and the gated entries that could be farmed (null when anything else
// blocks too).

import { initState, toPlayer, totalLevel, levelFor, unlockKeyOf } from './state.js';
import { trackRates, isAmmo, itemPool, planAmmoIds, queuePool, fightTrack, fightTracks, combatTrackSkills, xpBonusAt, fortressModelled, fortressCalNotes, isSkillTrackOf, materialStock, poolOfItems, potionPool, JAR_POOL, fightMaterialSources, isFortifyTrack, movementPoolsOf, potionPoolOf, gameTaskSize, FAILED_INPUT_NOTE, POOLED_NOTE, stockNote, PRODUCT_NOTE, PROCESS_PAIRS, GOLD_POOL, stallPools, discoveryChoices, discoveryTrack, discoveryId, makersOf, DISCOVERY_INPUT_NOTE, foodPools } from './rates.js';
import { panelCatalog, panelOffers, panelOptimal, seenPanel, panelXp, panelOpen, poolAccess, notesCount, panelsPerHour, CHARM_KEY, PENNY_KEY, UNIFORM_NOTE, EQUIP_VALUE_NOTE, GEAR_BUY_NOTE, PANEL_MC_NOTE, BANK_NOTE, SELL_ONLY_NOTE, NO_BUY, LATE_GOLD_NOTE, LATE_GOLD_WAIT_NOTE, PAYOUT_LEVEL_NOTE, CRAFT_SELL_NOTE, OPEN_WINDOW_NOTE, OPEN_STUCK_NOTE, OPEN_DROP_NOTE, NOTES as BARTER_NOTES } from './barter.js';
import { allocate as allocateLP } from './allocate.js';
import { allocateQueued, allocateLevered, sharedCutPool, queueRowCount, rowPolicies, skillDraw, combatDraw, questBonus, QUEUE, queueAux, mergeAux, creditPerTask, DISCOVERY_SLAY_NOTE, DISCOVERY_CHEST_NOTE, CHEST_BONUS_NOTE } from './taskQueue.js';
import { craftLog, openWay, pieceStock, PIECE_HELD_NOTE, scrapStock, SCRAP_GEAR_NOTE, SCRAP_RESERVE_NOTE, CRAFT_XP_BONUS_NOTE, SAVE_NOTE, blueprintKey, FINISH_XP_NOTE } from './craftLog.js';
import { logKeyOf, dropRates, SCROLL_TRIP_NOTE, XP_CAP, isUnpriced, unpricedLogSections, poissonMedian, fortressUnreached, pricedLogKeys, fortressKeys, xpChanceKeys, chestLogOf, taskLogOf, ownedEntry, parallelFamilies, firstsLogOf } from './drops.js';
import { yieldNote, JAR_SKILLS, JAR_PUBLISHED_NOTE } from './firsts.js';
import { expectedOrderStats, expectedMaxWithGoal, ArrivalPaths } from './expect.js';
import { TIERS, chestYield, chestCompletionXP, scrollSteps, chestCol, scrollPool, STEPS_POOL, scrollQueue, queueRows, queueKey, tripExtraPx, tripId, potionTripId } from './scrolls.js';
import { collectionLuckXp, R } from '../rules.js';
import { questStateOf, questMissing, questSegments, questRewards, questKey, unlockKey, walkTrack, QUEST_WALK, QUEST_CAPE_KEY, MAX_ACTIVE_QUESTS, NOTES as QUEST_NOTES } from './quests.js';
import { potionWalk, potionForRate, WALK_PRICE_NOTE } from './movePotions.js';
import { potionKind } from './potions.js';
import { foodRows, healPerBite, FOOD_NOTES, PLUNDER_NOTE } from './food.js';
import { sharedCost, SKILL_CREDITS, SKILL_POOL_NOTE } from './credits.js';
import { walkPotionTrack, walkPotionId, retravelTrack, taskMixNodes, activityNodes, encounterNodes, teleportPool, tasksPerHourOf, nodeTour, batchOrderTravel, pairTravel, TELEPORT_DELAY_SEC, TELEPORT_DELAY_NOTE, TELEPORT_RANDOM_BANK_NOTE, QUEUE_ORDER_NOTE, WALK_NOTES } from './walking.js';
import { gearPlayer, gearLoadouts, ownedEquipment, GEAR_EFFECTS_NOTE, GEAR_EQUIP_NOTE } from './gear.js';
/** The gold split's donation column (syncGold's note in simulate). */
export const DONATE_COL = 'donate:gold';
/** Id prefix of the split's columns that craft for XP alone: 'xpc:<itemId>:<skill>' (simulate's craftCols). */
export const XPC = 'xpc:';
export const PANEL_PRIOR_NOTE = 'the first split\'s Barter panels are traded at the prices of the solve before this one (ctx.panelPrices): any prices give trades the account can make, and the split counts what those trades give and take';
export const XP_CRAFT_NOTE = 'crafts for XP alone: a craft takes no time, so the split can turn materials it holds or makes into any open recipe\'s XP (the pieces made are not counted again: not sold, not worn)';
import { STYLE_MAP, LIFE_HP_MULT } from '../combat.js';

const EXT = new Set(['slay', 'delve', 'fortify', 'luck', 'alms']);
const SKILL_CAPE_XP = 50e6, TRIM_XP = 100e6, TRIM_EXT_XP = 400e6;
const ALL_SKILLS = 30; // docs/mechanics.md: the game has 30 skills; the max capes need every one
const EPS = 1e-9;
const NOTE_ALMS_PATH = 'unmodelled: Alms Path reward effects (lamps, crystals, chests)';

const capCount = s => (EXT.has(s) ? 120 : 99);
// whether track `id` trains skill s (known or not): a combat track the skills of its family and XP toggle
const trainsSkill = (id, s) => isSkillTrackOf(id, s) || (isFortifyTrack(id) && s === 'fortify') || (id.startsWith('fortify:brew:') && s === 'brew')
  || (id.startsWith('combat:') && (combatTrackSkills(id) || []).includes(s)) || (id.startsWith('delve:') && s === 'delve');

/**
 * A pool's stock after dt hours at net rate `net` (made − used per hour) with `use` used per hour (Task 7i fix 1, M1):
 * { value, overdrawn }. Within round-off of 0 (|value| ≤ 1e-9 of the units moved, before + use · dt) it is 0. A
 * larger negative value is an overdraw, which nothing should cause (the LP's pool rows, the stock events and `fed`
 * keep the stock ≥ 0): it is kept as it is, and overdrawn is the units missing, for the caller to report.
 */
export function stockAfter(before, net, use, dt) {
  const v = before + net * dt, tol = 1e-9 * (before + use * dt);
  if (Math.abs(v) <= tol) return { value: 0, overdrawn: 0 };
  return { value: v, overdrawn: v < 0 ? -v : 0 };
}
/**
 * The blocking entry of an overdrawn pool (stockAfter): one stable text per pool, so a recurring overdraw is one entry,
 * not one per step (block deduplicates by text; Task 7i fix 2, N5).
 */
export const overdrawText = pool => 'error: material pool ' + pool + ' overdrawn (a split used more than its stock and supply)';

/** Is the collection log required? Explicit `ctx.log` wins; else it is required with the default goals only. */
export const logRequiredOf = ctx => (ctx.log != null ? !!ctx.log : !ctx.goals);

/** Does simulate donate gold (and allow `train alms`)? When Alms is a goal or the log is required (Task 7d). */
export const donatesGold = (goals, ctx) => goals.alms != null || logRequiredOf(ctx);

/** Counters for benchmarks (never read by the simulator): splits chosen (plans), splits kept at a level (kept) and
 * log-only ownership events whose owned-set structure was carried over (carried). */
export const simulateStats = { plans: 0, kept: 0, carried: 0 };
export const COARSE_NOTE = 'estimate: the fast forecast plans afresh at milestones only; between them the last plan\'s rates and split stand';

// The task queue's row policies (taskQueue.rowPolicies: both lanes, up to 12 skilling and 6 slay rerolls a row), and
// what the simulator takes as given about the queue beyond taskQueue.js's own notes.
const QUEUE_POLICIES = rowPolicies({ maxS: 12, maxC: 6 });
const QUEUE_POLICIES_FOURTH = rowPolicies({ maxS: 12, maxC: 6, fourth: QUEUE.FOURTH_OPTION_CHANCE });
export const QUEST_DRAW_NOTE = 'unmodelled: Quests draws (a task at a quest visit node) run no track: they are spill rows, and the Quests share is in the draw while any quest is left';
export const COMBAT_CHOICE_NOTE = 'unmodelled: a rolled mob is fought only as its own fight track (best kills per hour) or as a combat family track whose best mob it is; other loadout and toggle choices per mob are not offered';
import { settingOf, settingKey, totalCost, individualCost } from './levers.js';
const p0Credits = p => (p && typeof p.rerollCredits === 'number' ? p.rerollCredits : 0);

export function simulate(m, p, policy = {}, ctx = {}, opts = {}) {
  const maxSteps = opts.maxSteps || 20000;
  // The fast forecast (opts.coarse: { grow, minHours }): the plan is made afresh (rates, walks, panels, the solve) when
  // the run's time has grown by `grow` since the last fresh plan (at least minHours), and whenever the held plan can't
  // go on (a goal met, a pool empty, a quest, a farm). Between those the last fresh plan's tracks and split stand:
  // levels and unlocks gained in between raise no rate until the next fresh plan, so the finish is an estimate.
  const coarse = opts.coarse ? { grow: opts.coarse.grow > 0 ? opts.coarse.grow : 0.25, minHours: opts.coarse.minHours > 0 ? opts.coarse.minHours : 0.25 } : null;
  let coarseHold = false, coarseSolve = false, staleActive = null, nextFresh = -Infinity;
  // opts.allocate (tests only): stands in for allocate.js's allocate (the presolve's oracle test wraps it)
  // opts.firstSplit (Task LP, "First split" above): every programme solved is kept by its result's prices object
  // (calls), and while probing (probe: a list) nothing is solved: the programme is recorded and the split's own result
  // is handed back
  const lpLog = opts.firstSplit ? { calls: new WeakMap(), queueOf: new WeakMap(), clsOf: new WeakMap(), probe: null, canned: null } : null;
  // ctx.onProgress (optional; the solve's worker, worker/simWorker.js): told { solves: n } after each programme solved,
  // so a long solve can show that it is moving. It changes nothing in the run.
  const onProgress = typeof ctx.onProgress === 'function' ? ctx.onProgress : null;
  const allocLP0 = opts.allocate || allocateLP;
  let lpSolves = 0;
  const allocLP = !onProgress ? allocLP0 : (...a) => { const r = allocLP0(...a); try { onProgress({ solves: ++lpSolves }); } catch (e) { /* the listener's problem */ } return r; };
  const allocBase = !lpLog ? allocLP : (tr, need, warm, lr, aux, o) => {
    if (lpLog.probe) { lpLog.probe.push({ tracks: tr, need, logRates: lr, aux }); return { ...lpLog.canned }; }
    const r = allocLP(tr, need, warm, lr, aux, o);
    if (r && r.prices) lpLog.calls.set(r.prices, { tracks: tr, need, logRates: lr, aux, raw: { ...r } });
    return r;
  };
  const st = initState(p, m);
  // The task queue (taskQueue.js; Steven, 7 Dec 2026: the queue is the game). With ctx.taskQueue (simContext: the Task
  // Weights levers, the slay master pool) every LP split is one the queue can play: allocate is wrapped in the cutting
  // planes of allocateQueued. Reroll credits are tracked (st.rerollCredits): +1 per skilling task, +10 per Thank You
  // claim, a quest's rerollCredits; the split's rerolls spend them. Without ctx.taskQueue, free choice as before.
  const QC = ctx.taskQueue || null;
  st.rerollCredits = QC ? Math.max(0, (p0Credits(p)) || 0) : 0;
  let creditRate = 0, lastQueue = null, lpQueue = null;
  // Lever planning (levers.js; ctx.taskQueue.planLevers or opts.planLevers, off by default: each split costs about
  // three times as much): with the skill-credit ledger (ctx.leverBudget, the shared pool's earned credits, and
  // ctx.skillCredits, each skill's) the Task Weights weight levers are chosen at every LP split from what the pools
  // can pay then (leverBudgetNow). LV.settings are the settings the last main split played (they stay affordable: the
  // pools only grow), the next split's starting columns.
  const LV = QC && (QC.planLevers === true || opts.planLevers === true) && Number.isFinite(ctx.leverBudget) && ctx.skillCredits ? { settings: [settingOf(QC.weights || {})], last: null, pushed: null, gain: null } : null;
  // taskQueue.allocateQueued's cuts, by draws: kept between runs (taskQueue.sharedCutPool; ctx.cutPool: the caller's own Map)
  const cutPool = ctx.cutPool || sharedCutPool;
  let queueNoStock = 0; // > 0 while pricing farms: steady rates, so no credits held are spent
  const allocate = QC ? (tr, need, warm, lr, aux, o) => queueAllocate(tr, need, warm, lr, aux, o) : allocBase;
  // the bank's raws and products by pool (Task 7i; rates.materialStock)
  // ctx.noStock (stages.js: a stage after today's): the bank's materials and potions are not counted, since the
  // stages before may have used them (leaving them unused is always playable)
  st.stock = ctx.stockAt ? { ...ctx.stockAt } : ctx.noStock ? {} : materialStock(p, ctx, m.items);
  // chests are opened while the best Potion of Discovery the account holds or can brew is active (chestBonus): its
  // chestBonusRolls more loot rolls per chest, no charge spent (scrolls.chestRolls; CHEST_BONUS_NOTE)
  const chestBonus = () => {
    if (opts.noDiscovery) return 0;
    const pp = toPlayer(st, p, true);
    let b = 0;
    for (const o of discoveryChoices(st, ctx, (pp.skills.brew && pp.skills.brew.level) || 1, new Set())) b = Math.max(b, R.DISCOVERY_POTION_LOOKUP[o.potion].chestBonusRolls || 0);
    return b;
  };
  st.chestBonus = chestBonus();
  // Gear (gear.js): the base player p wears, per monster, the best sets of everything the run owns: the account's
  // equipment (p0's bank and loadouts) and every piece the run has gained since (gearGot, from log entries owned in
  // settle: a drop or a craft puts the item in the bank). A new piece makes a new base player, so every rate is read
  // again (the rates cache is per base player). opts.noGear (tests) keeps the account's own loadouts.
  const p0 = p, gearOn = !opts.noGear, gearGot = {};
  let gearNew = [];
  // Ammunition is the plan's supply (rates.js fightAmmoChoices), so the sets are built per kind it can supply: the
  // stacks held at the start and every kind a craft's level allows (planAmmoIds); a level that opens a new kind makes
  // a new base player, as a new piece does.
  const ammoHeld = Object.keys(m.items).filter(id => isAmmo(m.items, id) && st.stock[itemPool(id)] > 0);
  let ammoIds = planAmmoIds(st, ctx, m.items, ammoHeld), ammoKey = ammoIds.join(',');
  if (gearOn) p = gearPlayer(p0, m.items, STYLE_MAP, gearGot, ammoIds).player;
  const gearKey = key => {
    if (!gearOn || !key.startsWith('log:')) return;
    const id = key.slice(key.lastIndexOf(':') + 1), it = m.items[id];
    if (it && it.slot && !gearGot[id]) { gearGot[id] = 1; gearNew.push(id); }
  };
  // counts every change of the owned set (a key's ownership event: settle); rates.js keeps its key pieces by it
  st.ownRev = 0;
  const tbl = (st.xpTable && st.xpTable.xpForLevel) || {};
  const goals = {};
  if (ctx.goals) Object.assign(goals, ctx.goals);
  else for (const s of Object.keys(st.skills)) goals[s] = m.valuation.targetXp(s);
  for (const s in goals) if (!st.skills[s]) st.skills[s] = { xp: 0, level: 1 };
  const skills = Object.keys(st.skills);
  const hasLuck = !!st.skills.luck;

  const timeline = [], unknown = [], blocking = [];
  const info = u => { if (!unknown.includes(u)) unknown.push(u); };
  const block = u => { info(u); if (!blocking.includes(u)) blocking.push(u); };
  if (gearOn && Object.keys(ownedEquipment(p0, m.items)).length) { info(GEAR_EFFECTS_NOTE); info(GEAR_EQUIP_NOTE); }
  const push = (kind, detail) => timeline.push({ t: st.t, kind, detail });

  // 500M hard cap: a goal above it can't be met
  for (const s in goals) if (goals[s] > XP_CAP) { block('error: goal above the 500M cap for ' + s); goals[s] = XP_CAP; }
  const capped = new Set(skills.filter(s => st.skills[s].xp >= XP_CAP));
  for (const s of capped) st.skills[s].xp = XP_CAP;

  // the collection log: every entry is required with the default goals; sections the model can't price block
  const logRequired = logRequiredOf(ctx);
  const fortressPriced = fortressModelled(m, ctx);
  // a lobby recorded before its move bonus / satchel count were kept: steps / bag stay at the lobby's (rates.js)
  fortressCalNotes(m, ctx).forEach(info);
  // quests (quests.js): run from the game data, so their log sections are priced quest by quest when there is quest data
  const questsPriced = (m.quests || []).length > 0;
  // the crafted first-action entries (Task FA part 2, craftLog.js) are priced when the recipe book is known
  // (ctx.recipeBook: gameScript.recipeBookFrom's); crafts: the ones the account lacks, each { key, ways }
  // ctx.craftOnly (stages.js stageGear: item ids): without the log, these crafted entries alone are required (a
  // stage makes the gear its levels open); with the log they are all required anyway
  const craftOnly = !logRequired && ctx.craftOnly && ctx.craftOnly.length ? new Set(ctx.craftOnly) : null;
  const craft = (logRequired || craftOnly) && ctx.recipeBook ? craftLog(m, ctx.recipeBook, ctx, logKeyOf) : null;
  // every priced craft by item (owned or not): what a Barter panel's sell row can be supplied with (panelPer)
  const craftById = ctx.recipeBook ? new Map(craftLog(m, ctx.recipeBook, ctx, logKeyOf).priced.map(c => [c.id, c])) : null;
  const bank0 = new Map((p0.bank || []).map(b => [b.itemId, b.qty || 0]));
  // crafts for XP alone in the split (craftCols; opts.noXpCrafts or ctx.noXpCrafts leaves them out)
  const XP_CRAFTS = !!craftById && !opts.noXpCrafts && !ctx.noXpCrafts;
  const crafts = craft ? craft.priced.filter(c => !ownedEntry(st, c) && (!craftOnly || craftOnly.has(c.id))).map(c => ({ key: c.keys[0], id: c.id, ways: c.ways })) : [];
  const craftKeys = new Set(crafts.map(c => c.key));
  // gear pieces an upgrade draws on (craftLog.piecePool): the ones held now
  if (craft) { const ps = pieceStock(craft, p0); if (Object.keys(ps).length) { Object.assign(st.stock, ps); info(PIECE_HELD_NOTE); } }
  // held gem weapons that can be scrapped for their gems (craftLog.scrapStock): used only when a craft needs the gems
  const scraps = craft && crafts.length ? scrapStock(craft, p0, ctx.recipeBook, m.items) : [];
  const scrapHas = pl => { let q = 0; for (const x of scraps) q += x.gems[pl] || 0; return q; };
  const avail = pl => (st.stock[pl] || 0) + (scraps.length ? scrapHas(pl) : 0);
  // the scraps that bring way w's materials up to its needs within the gold held (cheapest first), or null
  function scrapPlan(w) {
    const plan = [], extra = {};
    let gold = 0;
    for (const pl in w.pools) {
      let lack = w.pools[pl] - (st.stock[pl] || 0) - (extra[pl] || 0);
      for (const x of scraps) {
        if (!(lack > 1e-9)) break;
        if (!(x.gems[pl] > 0) || plan.includes(x)) continue;
        plan.push(x); gold += x.cost;
        for (const g in x.gems) extra[g] = (extra[g] || 0) + x.gems[g];
        lack -= x.gems[pl];
      }
      if (lack > 1e-9) return null;
    }
    return gold <= st.gold ? plan : null;
  }
  // the first gold / Jar of Sweat / Jar of Dirt, priced at their measured chance per action (firsts.skillYieldRates)
  // (the jars' chance is published, firsts.jarChance: their entries are priced whatever was recorded)
  const skillYields = { ...((ctx.measured && ctx.measured.skillYields) || {}) };
  for (const s in JAR_SKILLS) skillYields[s] = { itemId: JAR_SKILLS[s], published: true };
  const yieldKeys = [];
  if (logRequired && skillYields) for (const e of firstsLogOf(m).yields) if (skillYields[e.skill] && !ownedEntry(st, e)) { yieldKeys.push(e.keys[0]); info(skillYields[e.skill].published ? JAR_PUBLISHED_NOTE : yieldNote(e.skill, skillYields[e.skill])); }
  const excluded = logRequired ? unpricedLogSections(m, st, fortressPriced, questsPriced, craft, skillYields) : [];
  excluded.forEach(block);
  // the priced log entries the account lacks: each must be owned before the run is done (ruling U)
  const gate = logRequired ? [...pricedLogKeys(m, st, fortressPriced), ...craftKeys, ...yieldKeys].sort() : [...craftKeys].sort();
  let unreached = []; // the gated entries no known track dropped when everything else was done
  // gold is donated as it is earned (Alms XP = gold × (1 + Alms XP bonus)) when Alms is a goal, or when the log is
  // required (the Alms pets need Alms XP, and donated gold and Thank You claims are Alms's only XP); else it is kept
  const donating = donatesGold(goals, ctx) && !!st.skills.alms;
  // monster rares (Ruling Z): own key -> the monster that drops it. That monster's own fight, the track
  // 'fight:<taskId>' (rates.fightTrack), built on demand, is a candidate of the split while a gated rare of it is
  // missing (Ruling AA), and of a farm detour on one (policy or backstop) next to the regular tracks.
  const rareMonster = new Map();
  for (const e of m.encounters || []) if (e.isSlay !== false) for (const d of e.rareDrops || []) if (d.oneInChance > 0) rareMonster.set('log:' + e.taskId + ':' + d.itemId, e.taskId);
  // the monsters that drop a missing craft's fight materials (gems: rates.fightMaterialSources), so the split can
  // fight them for it (Task FA part 3)
  const craftMonsters = new Map();
  for (const c of crafts) {
    const ids = new Set();
    for (const w of c.ways) for (const pl in w.pools) if (pl.startsWith('item:')) for (const id of fightMaterialSources(m, pl.slice(5))) ids.add(id);
    if (ids.size) craftMonsters.set(c.key, [...ids]);
  }

  // Λ of everything not owned for certain
  const lam = {};
  for (const [k, v] of Object.entries(st.own)) if (v < 1) lam[k] = -Math.log(1 - v);
  const got = new Set(Object.keys(st.own).filter(k => st.own[k] >= 0.5)); // ownership events already taken
  // (Review AR M3. initState writes ownership as 1 or nothing (state.js), so here every key of st.own is owned, lam
  // starts empty and no entry starts part-way. The one row per family below rests on that: every missing member's Λ
  // starts at 0, in proportion. A state seeded with a fractional own on one member of a family would break the
  // proportion; simulate never builds one, and nothing here supports it.)
  // The Λ at which each entry's ownership event falls (Ruling AR, the header): 1 for an entry alone on its exposure;
  // for the k-th likeliest of a family rolled in parallel, p_k × E[T_(k)] (thr). famOf: key -> its family { id, keys:
  // the members missing at the start in arrival order, last: the last of them, fold: its row is its skill's XP row }.
  // opts.medianRule (tests only): the rule before Ruling AR, an entry owned from its median arrival (Λ = ln 2, a
  // group's j-th item at poissonMedian(j), one row per entry, no family and no fold).
  const median = !!opts.medianRule, ONE = median ? Math.LN2 : 1;
  const hitsFor = median ? poissonMedian : j => j; // the group hits at which its j-th item is owned
  const thr = new Map(), famOf = new Map();
  const thrOf = k => { const v = thr.get(k); return v === undefined ? ONE : v; };
  const trueGoals = { ...goals }; // the XP goals as asked (goals: the folded ones, below)
  if (!median) {
    const gated = new Set(gate);
    for (const f of parallelFamilies(m, skills, st.chestBonus)) {
      const miss = f.members.filter(e => !(e.keys || [e.key]).some(k => st.own[k] >= 0.5));
      if (miss.length < 2 && !(miss.length && f.id.startsWith('xp:'))) continue;
      miss.sort((a, b) => b.p - a.p || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const ps = miss.map(e => e.p), fam = { id: f.id, keys: miss.map(e => e.key), ps, last: miss[miss.length - 1].key, fold: false };
      if (miss.length > 1) {
        const os = expectedOrderStats(ps);
        if (!(os.err <= 1e-9 * os.e[0])) info('bound: the expected arrivals of ' + f.id + ' are known to ' + (os.err / os.e[0]).toExponential(1) + ' relative only');
        miss.forEach((e, k) => thr.set(e.key, e.p * os.e[k]));
      }
      for (const e of miss) famOf.set(e.key, fam);
      // an XP family next to its skill's XP goal: one requirement, E[max(goal, last arrival)] XP
      const s = f.id.slice(3);
      if (f.id.startsWith('xp:') && s !== 'any' && goals[s] != null && gated.has(fam.last) && !capped.has(s)) {
        const x0 = st.skills[s].xp, G = goals[s] - x0;
        if (G > 0) {
          const R = expectedMaxWithGoal(ps, G);
          if (!(R.err <= 1e-9 * R.value)) info('bound: the expected XP of ' + s + ' with its entries is known to ' + (R.err / R.value).toExponential(1) + ' relative only');
          if (x0 + R.value <= XP_CAP) { goals[s] = x0 + R.value; fam.fold = true; }
          // past the cap the XP total cannot carry it, but the XP of each action still rolls (Ruling AT): the
          // family's own row asks the same exposure, its last arrival's event standing for "both are done"
          else thr.set(fam.last, ps[ps.length - 1] * R.value);
        }
      }
    }
  }
  // missing-only groups (drops.js): Λ = group hits so far, n = items the group has given, keys = its missing items
  // in arrival order as of the last split. The (n + 1)-th is owned once Λ reaches n + 1 (every hit is a new item; hitsFor).
  const groups = {};
  const groupOf = d => groups[d.key] || (groups[d.key] = { lam: 0, n: 0, keys: d.keys });
  const nextOf = g => g.keys.find(k => !got.has(k)); // the item the next crossing gives (its own is raised on the way)

  // --- The expected finish of the plan held to its end and then farmed out (Task AR, Ruling AR; the header's "Two finishes"; expect.js) ---
  // rec records the exposure paths the plan gives the gated entries: the XP gained in each skill and in all of them
  // ('xp:<s>', 'xp:any': every XP-rolled entry's Λ is that ÷ its divisor, whether the plan counts it owned or not),
  // and the Λ of every other entry as the plan rolls it, up to its ownership event (a family rolled in parallel by
  // its last member's, which is rolled for as long as the family is). recSib: a stage of a staged family rolls its
  // sibling stages too (a task automater's stages share the tasks completed: stage b's Λ is stage a's × oneIn_a /
  // oneIn_b; a chest extender's or reducer's earlier stage is reached by every chest that reaches a later one, at the
  // same chance). certain: when each XP goal as asked was met, and tCertain: when the last entry certain at once was
  // owned.
  const rec = !median && gate.length && opts.expected !== false ? new ArrivalPaths() : null;
  const recX = {}, recSkip = new Set(), recSib = new Map(), recChains = [], recGroups = new Map(), recLumps = [], certain = {}, recInstant = new Set();
  let recAny = -1, tCertain = 0, ownLogged = 0; // ownLogged: the log count the chance entries' ownership events added
  if (rec) {
    for (const s of skills) { recX[s] = rec.source('xp:' + s); if (trueGoals[s] != null && st.skills[s].xp >= trueGoals[s] * (1 - 1e-12)) certain[s] = 0; }
    recAny = rec.source('xp:any');
    const x = xpChanceKeys(m, skills);
    for (const s in x.bySkill) for (const e of x.bySkill[s]) recSkip.add(e.key);
    for (const e of x.any) recSkip.add(e.key);
    for (const [k, f] of famOf) if (!f.id.startsWith('xp:') && f.last !== k) recSkip.add(k);
    const chainOf = (stages, factor) => {
      const miss = stages.filter(e => e && !ownedEntry(st, e));
      if (miss.length < 2) return;
      const keys = miss.map(e => e.keys[0]);
      recChains.push({ id: rec.chain(keys), keys });
      miss.forEach((a, i) => recSib.set(a.keys[0], miss.map((b, j) => (j !== i && factor(a, b, i, j) > 0 ? [rec.source(b.keys[0]), factor(a, b, i, j)] : null)).filter(Boolean)));
    };
    for (const r of taskLogOf(m).relics) chainOf(r.stages, (a, b) => a.oneIn / b.oneIn);
    const L = chestLogOf(m);
    for (const f in L.families) chainOf(L.families[f], (a, b, i, j) => (j < i ? 1 : 0));
    // an entry the account already has a chance of holding (own under 0.5): that Λ
    for (const k of gate) if (lam[k] > 0 && !recSkip.has(k)) rec.add(rec.source(k), lam[k]);
  }
  // the lumps since the last stretch, as a jump at the time they are flushed (a claim's inside a stretch at its end:
  // later than it landed, never sooner)
  const recFlush = () => {
    for (let i = 0; i < recLumps.length; i += 2) { rec.add(recX[recLumps[i]], recLumps[i + 1]); rec.add(recAny, recLumps[i + 1]); }
    recLumps.length = 0;
    rec.close(st.t, st.t);
  };

  // capes and max capes already held (from the account, or XP already past the threshold)
  const capes = {};
  for (const s of skills) {
    const c = (p.capes && p.capes[s]) || {}, x = st.skills[s].xp;
    capes[s] = { skill: !!c.skillCape || x >= SKILL_CAPE_XP, trim: !!c.trimmedCape || x >= (EXT.has(s) ? TRIM_EXT_XP : TRIM_XP) };
  }
  const maxCape = { skill: !!(p.capes && p.capes.maxCape), trim: !!(p.capes && p.capes.trimmedMaxCape) };
  const almsClaimed = new Set(Object.keys((p.collections && p.collections.alms_rewards) || {}).filter(k => p.collections.alms_rewards[k]));
  const goalDone = new Set();

  // lever phases: one rates ctx per phase, so rates.js memoises by identity
  const baseLevers = ctx.levers || {};
  // (recipeBook: the rates read the ammunition crafts and the potion finishes from it, rates.js fightAmmoChoices / fightPotionChoices)
  const mkCtx = levers => ({ ad: ctx.ad, levers, measured: ctx.measured, fortressCal: ctx.fortressCal, nodeLevers: ctx.nodeLevers, noWalk: ctx.noWalk, recipeBook: ctx.recipeBook, ...(QC ? { queueAll: true, taskWeights: QC.weights || null, taskQueue: QC } : {}) });
  const phases = (policy.levers || []).slice().sort((a, b) => a.at - b.at).map(ph => ({ at: ph.at, levers: ph.levers, ctx: mkCtx({ ...baseLevers, ...ph.levers }) }));
  let rctx = mkCtx({ ...baseLevers });
  let phaseIdx = 0;
  // Skill credits (credits.js): the shared pool has earned ctx.leverBudget (the export's levers' cost + unspent) plus 1
  // per level gained since; each skill's pool ctx.skillCredits[s] plus 1 per task of it completed (+ a Potion of
  // Discovery's bonus). Refunds are full, so a lever phase can be held once its cost is at most what its pool has
  // earned: a phase due before then waits (phaseWait) and starts at the level-up that pays for it.
  const sharedBase = Number.isFinite(ctx.leverBudget) ? ctx.leverBudget : null;
  const levelSum = () => { let n = 0; for (const k in st.skills) n += st.skills[k].level; return n; };
  const levelSum0 = levelSum();
  const sharedPool = () => sharedBase + (levelSum() - levelSum0) * SKILL_CREDITS.PER_LEVEL_UP;
  st.skillCredits = { ...(ctx.skillCredits || {}) };
  let skillTaskRate = {}, phaseWait = false;
  const detours = (policy.detours || []).slice().sort((a, b) => a.at - b.at);
  let detourIdx = 0, farm = null, train = null;
  // Quests (quests.js): QS = { done, step: the next step of each quest begun }. With the log required every quest is
  // an entry, so each one runs as soon as it can (questAuto; a 'quest' detour runs one at its own time instead). One
  // quest runs at a time: quest = { id, detour, segs, i, end: when segment i ends }, and while it runs the segment's
  // track has all the time (plan). questWhy: why each quest left can't be done, as of the last look.
  const QS = questStateOf(m, p);
  const questAuto = logRequired && questsPriced;
  let quest = null;
  const questWhy = new Map();
  // policy.questAt (the search's quest timing, the owner's choice of 7 Dec: "by value, chosen by the search"):
  // { questId: hours } — the quest is not started before that time (it runs at the first chance from then on)
  const questAt = (policy && policy.questAt) || {};
  const questHeld = id => questAt[id] > st.t + EPS;

  const ownedPrefix = pre => Object.keys(st.own).some(k => k.startsWith(pre) && st.own[k] >= 0.5);
  // (ownership moves only in settle, which counts it: st.ownRev)
  let itemsAt = -1, itemsNow = null;
  // A log-only ownership event (Task AR fix 1, item 5; review AR I5): a monster's or a dungeon's rare that is not its
  // family's last arrival. Its key is 'log:…' and its item is no unlock (state.unlockKeyOf; no daily item), its family keeps its one row (the last
  // arrival's, still missing), and its monster still has a rare missing. So what is read off the owned set alone is
  // the same after it, and is carried over the count instead of being read again (carryOwned): the daily items owned
  // (dailyItems) and the monsters whose fights are candidates (withFights' ids for the entries left). Everything
  // that reads a rate is worked out again: the tracks, the fights, the row rates, the pruning, the chest queue and
  // the LP (the collector share is in every rate, so none of that is the same). opts.noCarry (tests) reads both again.
  let leftIds = null, leftIdsAt = -1;
  const logOnly = key => {
    if (opts.noCarry || !key.startsWith('log:') || unlockKeyOf(key, st.items)) return false; // (an enchanted tool's log key is an unlock too)
    const f = famOf.get(key);
    return !!f && f.last !== key && !got.has(f.last) && (f.id.startsWith('kill:') || f.id.startsWith('raid:'));
  };
  const carryOwned = () => {
    if (itemsAt === st.ownRev - 1) itemsAt = st.ownRev;
    if (leftIdsAt === st.ownRev - 1) leftIdsAt = st.ownRev;
    simulateStats.carried++;
  };
  const dailyItems = () => {
    if (itemsAt !== st.ownRev) { itemsAt = st.ownRev; itemsNow = { stamp: ownedPrefix('luckyStamps:'), seal: ownedPrefix('bountySeals:'), writ: ownedPrefix('mastersWrits:') }; }
    return itemsNow;
  };

  // --- XP and log entries ---
  // Every XP gain rolls the pets and lucky tools of its skill and of all skills (Ruling X: ruling K's "XP lumps don't
  // roll" is narrowed to lamps and quest rewards, which the simulation doesn't model). Track XP rolls through
  // dropRates; an XP lump (no track: Thank You Alms XP, donated gold held at the start, log-entry Luck XP, the lucky
  // stamp) rolls here, as it lands: Λ += XP gained / divisor for each key (drops.xpChanceKeys).
  const xpKeys = xpChanceKeys(m, Object.keys(st.skills));
  const rollMemo = new Map();
  const rollKeys = s => { let k = rollMemo.get(s); if (!k) rollMemo.set(s, k = [...(xpKeys.bySkill[s] || []), ...xpKeys.any]); return k; };
  // Alms XP's keys and divisors: what a Thank You claim rolls (its crossings are worked out in closed form below)
  const almsDiv = new Map(rollKeys('alms').map(e => [e.key, e.div]));
  function roll(s, g) {
    for (const e of rollKeys(s)) {
      if (got.has(e.key)) continue;
      lam[e.key] = (lam[e.key] || 0) + g / e.div;
    }
  }
  // the lumps of an advance are rolled after its track drops (simulate's advance), so the drops don't see them as owned
  let pendRoll = null;
  // an XP lump: the XP total gains up to the cap, and the whole lump rolls (Ruling AT). Returns the XP the total gained.
  function gainLump(s, x) {
    if (!(x > 0) || !st.skills[s]) return 0;
    // the XP total stops at the cap; the whole lump rolls (Ruling AT)
    const g = Math.max(0, Math.min(x, XP_CAP - st.skills[s].xp));
    if (g > 0) st.skills[s].xp += g;
    if (rec) { recLumps.push(s, x); if (certain[s] === undefined && trueGoals[s] != null && st.skills[s].xp >= trueGoals[s] * (1 - 1e-12)) certain[s] = st.t; }
    if (pendRoll) pendRoll[s] = (pendRoll[s] || 0) + x; else roll(s, x);
    return g;
  }
  function logEntry(kind, key) {
    if (st.logTotal > 0 && st.logCount >= st.logTotal) return;
    st.logCount++;
    const luckXp = hasLuck ? gainLump('luck', collectionLuckXp(st.skills.luck.level)) : 0;
    push(kind, { key, logCount: st.logCount, luckXp });
    dirty = hard = true;
    if (coarse && splitKeys.has(key)) coarseSolve = true; // the split served it: it is solved again without it
  }
  // Crafts (Task FA part 2, craftLog.js): a craft is instant and made from the bank, so a missing crafted entry is made
  // the moment a way of it is open (its gates met) and the bank holds its materials (settle, craftNow); it pays its
  // XP as a lump (base XP: CRAFT_XP_BONUS_NOTE). The split makes the materials: a production column per open craft
  // (plan, craftCols), and the stock reaching a craft's materials is an event.
  const lvOf = s => (st.skills[s] && st.skills[s].level) || 1;
  const trimOf = s => !!(capes[s] && capes[s].trim);
  // (a whetstone's blueprints: owned at the start or dropped by a dungeon since, st.own)
  const bpOf = i => (st.own[blueprintKey(i)] || 0) >= 0.5;
  const openCraft = c => (got.has(c.key) ? null : openWay(c, lvOf, trimOf, bpOf));
  function craftNow() {
    let made = false;
    for (const c of crafts) {
      const w = openCraft(c);
      if (!w) continue;
      let ok = true;
      for (const pl in w.pools) if (!((st.stock[pl] || 0) >= w.pools[pl])) { ok = false; break; }
      if (!ok && scraps.length) {
        // scrap held gem weapons for the gems it lacks (Steven: only to upgrade something better), paying their gold
        const plan = scrapPlan(w);
        if (plan) {
          for (const x of plan) {
            scraps.splice(scraps.indexOf(x), 1);
            for (const g in x.gems) st.stock[g] = (st.stock[g] || 0) + x.gems[g];
            st.gold -= x.cost;
            if (st.stock[GOLD_POOL] != null) st.stock[GOLD_POOL] = Math.max(0, st.stock[GOLD_POOL] - x.cost); // the gold pool is the gold held
            push('scrap', { id: x.id, gems: x.gems, gold: x.cost, for: c.key });
          }
          info(SCRAP_GEAR_NOTE);
          ok = true;
        }
      }
      if (!ok) continue;
      for (const pl in w.pools) st.stock[pl] -= w.pools[pl];
      for (const pl in w.makes || {}) st.stock[pl] = (st.stock[pl] || 0) + w.makes[pl]; // the piece an upgrade draws on
      got.add(c.key);
      st.ownRev++;
      st.own[c.key] = 1;
      gearKey(c.key); // a crafted piece is worn from now on (gear.js)
      logEntry('own', c.key);
      for (const s in w.xp) gainLump(s, w.xp[s]);
      info(CRAFT_XP_BONUS_NOTE); info(SAVE_NOTE);
      if (Object.keys(w.xp).some(s => s !== w.skill)) info(FINISH_XP_NOTE);
      if (rec) { recInstant.add(c.key); tCertain = Math.max(tCertain, st.t); }
      made = true;
    }
    return made;
  }
  // The split's craft columns for the open crafts among `left` whose every material pool is held or made by a known
  // track of `act`: { need: { key: 1 }, covered: [keys], mat(m) → `m` (materialAux's, or null) with the columns and
  // their pools' rows (the makers' made − used per hour, the stock now) added }, or null when there are none. A column
  // is one craft: its materials drawn from the pools, its XP, and Λ 1 of its entry (allocate.js aux.cols).
  // Crafts for XP alone (XP_CRAFT_NOTE): every way of every priced craft that is open now and made from material
  // pools alone (no piece or gem is used up) is a column of the split with its XP and its materials, whatever the
  // account owns: a craft takes no time, so materials are XP waiting. A way another one beats (the same XP for no
  // more of any material, scaled) is left out; kept per gate state (levels, capes, blueprints).
  const xpWays = [];
  if (craftById) for (const c of craftById.values()) for (const w of c.ways) {
    const pls = Object.keys(w.pools), sks = Object.keys(w.xp).filter(k => w.xp[k] > 0);
    if (!pls.length || !sks.length || pls.some(pl => pl.startsWith('piece:') || pl.startsWith('item:'))) continue;
    xpWays.push({ id: XPC + c.id + ':' + w.skill, c: { ways: [w] }, w, pls, sks });
  }
  xpWays.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let xpOpenSig = null, xpOpen = [];
  function openXpWays() {
    if (!xpWays.length) return xpOpen;
    let sig = '';
    for (const x of xpWays) sig += openWay(x.c, lvOf, trimOf, bpOf) ? '1' : '0';
    if (sig === xpOpenSig) return xpOpen;
    xpOpenSig = sig;
    const open = xpWays.filter((x, i) => sig[i] === '1');
    // a beats b: with a scaled to b's XP in every skill b pays, a uses no more of any material (and none b lacks)
    const beats = (a, b) => {
      let lam = 0;
      for (const k of b.sks) { if (!(a.w.xp[k] > 0)) return false; lam = Math.max(lam, b.w.xp[k] / a.w.xp[k]); }
      for (const pl of a.pls) if (!(b.w.pools[pl] > 0) || lam * a.w.pools[pl] > b.w.pools[pl] * (1 + 1e-12)) return false;
      return true;
    };
    xpOpen = open.filter((b, i) => !open.some((a, j) => j !== i && beats(a, b) && (!beats(b, a) || j < i)));
    return xpOpen;
  }
  // The crafts for XP alone the split just chosen plans (xpcRate, over its lpFinishNow hours) that the stock covers
  // now: made at once, their XP a lump (kind 'xpCraft': { id: the column, crafts, xp }), and taken out of the
  // split's rate; the rest is made as the materials come (the advance, at that rate). Called by plan between the
  // split and its rates. Returns whether any was made.
  function xpCraftNow() {
    if (!xpcRate || !(lpFinishNow > 0)) return false;
    let any = false;
    for (const j of Object.keys(xpcRate).sort()) {
      const { perHour, col } = xpcRate[j];
      let n = perHour * lpFinishNow;
      for (const pl in col.uses) n = Math.min(n, Math.max(0, st.stock[pl] || 0) / col.uses[pl]);
      if (!(n > 1e-6)) continue;
      for (const pl in col.uses) st.stock[pl] = Math.max(0, st.stock[pl] - n * col.uses[pl]);
      const xp = {};
      for (const k in col.xp) if (st.skills[k] && !capped.has(k)) xp[k] = gainLump(k, n * col.xp[k]);
      push('xpCraft', { id: j, crafts: n, xp });
      info(XP_CRAFT_NOTE); info(CRAFT_XP_BONUS_NOTE);
      const rest = perHour - n / lpFinishNow;
      if (rest > 1e-12) xpcRate[j] = { perHour: rest, col }; else delete xpcRate[j];
      any = true;
    }
    if (any && !Object.keys(xpcRate).length) xpcRate = null;
    return any;
  }
  // When crafts alone cover the XP asked for (needXp: { skill: XP still needed }): each column in id order makes
  // the crafts its skills still need, as far as the stock goes. Returns whether any was made.
  function xpCraftInstant(needXp) {
    const rem = { ...needXp };
    let any = false;
    for (const j of Object.keys(xpcCols).sort()) {
      const col = xpcCols[j];
      let n = 0;
      for (const k in col.xp) if (rem[k] > 0 && col.xp[k] > 0 && st.skills[k] && !capped.has(k)) n = Math.max(n, rem[k] / col.xp[k]);
      for (const pl in col.uses) n = Math.min(n, Math.max(0, st.stock[pl] || 0) / col.uses[pl]);
      if (!(n > 1e-9)) continue;
      for (const pl in col.uses) st.stock[pl] = Math.max(0, st.stock[pl] - n * col.uses[pl]);
      const xp = {};
      for (const k in col.xp) if (st.skills[k] && !capped.has(k)) { xp[k] = gainLump(k, n * col.xp[k]); rem[k] = (rem[k] || 0) - n * col.xp[k]; }
      push('xpCraft', { id: j, crafts: n, xp });
      info(XP_CRAFT_NOTE); info(CRAFT_XP_BONUS_NOTE);
      any = true;
    }
    return any;
  }
  // The split's craft columns: for the open crafts among `left` whose every material pool is held or made by a known
  // track of `act`, a column that is one craft (its materials drawn from the pools, its XP, and Λ 1 of its entry:
  // allocate.js aux.cols); and the crafts for XP alone (openXpWays) whose pools are supplied the same way. Returns
  // { need: { key: 1 }, covered: [keys], mat(m) → `m` (materialAux's, or null) with the columns and their pools' rows
  // (the makers' made − used per hour, the stock now) added }, or null when there are none.
  function craftCols(act, left) {
    xpcCols = null;
    if (!crafts.length && !xpWays.length) return null;
    const want = new Set(left);
    let cols = null;
    const need = {}, covered = [], used = new Set();
    const made = pl => { if (avail(pl) > 0) return true; for (const id in act) { const t = act[id]; if (t.known && t.src && t.src.makes && t.src.makes[pl] > 0) return true; } return false; };
    for (const c of crafts) {
      if (!want.has(c.key)) continue;
      const w = openCraft(c);
      if (!w || !Object.keys(w.pools).every(made)) continue;
      (cols || (cols = {}))['craft:' + c.key] = { xp: { ...w.xp }, log: { [c.key]: 1 }, uses: { ...w.pools } };
      need[c.key] = 1;
      covered.push(c.key);
      for (const pl in w.pools) used.add(pl);
    }
    if (XP_CRAFTS) for (const x of openXpWays()) {
      if (!x.pls.every(made) || !x.sks.some(k => st.skills[k] && !capped.has(k))) continue;
      const col = { xp: { ...x.w.xp }, uses: { ...x.w.pools } };
      (cols || (cols = {}))[x.id] = col;
      (xpcCols || (xpcCols = {}))[x.id] = col;
      for (const pl of x.pls) used.add(pl);
    }
    if (!cols) return null;
    return {
      need, covered,
      mat: mat => {
        const pools = { ...(mat ? mat.pools : {}) }, stock = { ...(mat ? mat.stock : {}) };
        for (const pl of used) {
          if (!pools[pl]) {
            const row = {};
            for (const id in act) {
              const t = act[id];
              if (!t.known || !t.src) continue;
              const v = ((t.src.makes && t.src.makes[pl]) || 0) - ((t.src.uses && t.src.uses[pl]) || 0);
              if (v) row[id] = v;
            }
            pools[pl] = row;
          }
          stock[pl] = Math.max(0, avail(pl)); // the bank's, and the gems held weapons scrap to
        }
        return { pools, stock, cols: { ...(mat && mat.cols ? mat.cols : {}), ...cols } };
      },
    };
  }
  // Food (FOOD_ON; food.js): `mat` (materialAux's with the craft columns, or null) with the split's food rows, the eat
  // columns of the pools that hold or are made something to eat, their pool rows (the makers' made − used per hour, the
  // stock now) and the refill columns added; `mat` itself when no track of `act` takes damage. The foods heal at the
  // player's now (heal bonus, Chef's Spices), the settings are the game's (EAT_BELOW_NOTE).
  function foodMat(mat, act) {
    if (!FOOD_ON) return mat;
    const pp = toPlayer(st, p, true);
    const tf = (m.skilling && m.skilling.talents && m.skilling.talents(pp).foodHeal) || 0;
    const madeIn = pl => { for (const id in act) { const t = act[id]; if (t.known && t.src && t.src.makes && t.src.makes[pl] > 0) return true; } return false; };
    const foods = foodPools(pp, ctx, m.items).filter(f => avail(f.pool) > 0 || madeIn(f.pool)).map(f => ({ pool: f.pool, heal: healPerBite(f.healHP, pp, tf) }));
    const life = (pp.skills && pp.skills.life && pp.skills.life.level) || 1;
    const fr = foodRows(act, foods, pp, LIFE_HP_MULT * (life + (m.combat && m.combat.combatBonus ? m.combat.combatBonus(pp, 'life') : 0)));
    if (!fr) return mat;
    for (const n of FOOD_NOTES) info(n);
    for (const id in act) { const t = act[id]; if (t.known && t.src && t.src.kind === 'skill' && t.src.failDamagePerHour > t.src.successActionsPerHour) { info(PLUNDER_NOTE); break; } }
    const pools = { ...(mat ? mat.pools : {}) }, stock = { ...(mat ? mat.stock : {}) };
    for (const pl of fr.pools) {
      if (!pools[pl]) {
        const row = {};
        for (const id in act) {
          const t = act[id];
          if (!t.known || !t.src) continue;
          const v = ((t.src.makes && t.src.makes[pl]) || 0) - ((t.src.uses && t.src.uses[pl]) || 0);
          if (v) row[id] = v;
        }
        pools[pl] = row;
      }
      stock[pl] = Math.max(0, avail(pl));
    }
    return { ...(mat || {}), pools, stock, cols: { ...((mat && mat.cols) || {}), ...fr.cols }, rows: { ...((mat && mat.rows) || {}), ...fr.rows } };
  }
  // levels, capes, Alms Path rewards, max capes, goals; repeats while Luck XP from new entries moves things on
  function settle() {
    for (let again = true; again;) {
      again = false;
      for (const s of skills) {
        const v = st.skills[s], cap = capCount(s);
        while (v.level < cap && tbl[v.level + 1] != null && v.xp >= tbl[v.level + 1]) {
          v.level++;
          push('level', { skill: s, level: v.level });
          dirty = true;
          if (s === 'alms' && v.level % 5 === 0 && !almsClaimed.has('lv' + v.level)) { almsClaimed.add('lv' + v.level); info(NOTE_ALMS_PATH); logEntry('own', 'log:alms_rewards:lv' + v.level); again = true; }
        }
        if (!capped.has(s) && v.xp >= XP_CAP * (1 - 1e-12)) { v.xp = XP_CAP; capped.add(s); push('cap', { skill: s }); dirty = hard = true; }
        const c = capes[s];
        if (!c.skill && v.xp >= SKILL_CAPE_XP) { c.skill = true; logEntry('cape', s + ':skillCape'); again = true; }
        if (!c.trim && v.xp >= (EXT.has(s) ? TRIM_EXT_XP : TRIM_XP)) { c.trim = true; logEntry('cape', s + ':trimmedCape'); again = true; }
      }
      if (crafts.length && craftNow()) again = true;
      if (skills.length >= ALL_SKILLS) {
        if (!maxCape.skill && skills.every(s => capes[s].skill)) { maxCape.skill = true; logEntry('cape', 'maxCape'); again = true; }
        if (!maxCape.trim && skills.every(s => capes[s].trim)) { maxCape.trim = true; logEntry('cape', 'trimmedMaxCape'); again = true; }
      }
      for (const key in lam) {
        if (got.has(key)) continue;
        const need = thrOf(key);
        if (lam[key] >= need * (1 - EPS)) {
          got.add(key);
          st.ownRev++;
          if (logOnly(key)) carryOwned();
          lam[key] = Math.max(lam[key], need);
          st.own[key] = 1;
          gearKey(key);
          ownLogged -= st.logCount;
          logEntry('own', key);
          ownLogged += st.logCount;
          if (farm && farm.target === key) { farmEntry({ end: true }); farm = null; }
          again = true;
        }
      }
      for (const gid in groups) {
        const g = groups[gid], key = nextOf(g);
        if (!key || !(g.lam >= hitsFor(g.n + 1) * (1 - EPS))) continue;
        g.lam = Math.max(g.lam, hitsFor(g.n + 1));
        g.n++;
        got.add(key);
        st.ownRev++;
        st.own[key] = 1;
        gearKey(key);
        ownLogged -= st.logCount;
        logEntry('own', key);
        ownLogged += st.logCount;
        if (farm && farm.target === key) { farmEntry({ end: true }); farm = null; }
        again = true;
      }
    }
    const ammoNow = gearOn ? planAmmoIds(st, ctx, m.items, ammoHeld) : ammoIds;
    if (gearNew.length || ammoNow.join(',') !== ammoKey) {
      const newAmmo = ammoNow.filter(a => !ammoIds.includes(a));
      ammoIds = ammoNow; ammoKey = ammoNow.join(',');
      p = gearPlayer(p0, m.items, STYLE_MAP, gearGot, ammoIds).player;
      push('gear', { items: gearNew, ...(newAmmo.length ? { ammo: newAmmo } : {}) });
      gearNew = [];
      dirty = hard = true;
    }
    for (const s in goals) {
      if (goalDone.has(s) || !(st.skills[s].xp >= goals[s] * (1 - 1e-12))) continue;
      goalDone.add(s);
      push('goal', goals[s] !== trueGoals[s] ? { skill: s, withEntries: true } : { skill: s });
    }
    if (train && trainDone(train)) { endTrain(); dirty = hard = true; }
  }
  function trainDone(tr) {
    const v = st.skills[tr.target];
    return v.level >= Math.min(tr.level, capCount(tr.target)) || capped.has(tr.target) || goalDone.has(tr.target);
  }
  function endTrain(extra) {
    push('detour', { id: train.id, kind: 'train', target: train.target, level: train.level, end: true, ...extra });
    train = null;
  }
  const allMet = () => Object.keys(goals).every(s => goalDone.has(s));

  // --- rates and split ---
  let dirty = true, hard = true, tracks = null, active = null, shares = {}, drops = [];
  // warm bases by LP shape: '' without chest rows, else the queue classification's signature (queueSolve)
  const bases = new Map();
  let chestRate = {}; // treasure chests of tier t opened per hour under the split (the queue's at it; Task 7h)
  // Treasure Scroll steps (Task 7h2, Ruling AP): r_pass, the steps per held scroll per hour that ordinary travel
  // completes in passing, is 0 (not computed from the map: an unmodelled note; ctx.scrollTrip.pass sets it, tests
  // only), and directed trips cost τ hours per step (tripTau). The last split's tier classification (queueSolve starts
  // from it) and shares (the work nodes of the next τ).
  const sTrip = ctx.scrollTrip || {};
  const travel = sTrip.pass > 0 ? sTrip.pass : 0;
  let lastCls = null, lastShares = null, lastPrices = null;
  // the gated entries the last split had as requirements (logNeeds; a group's items all count)
  const EMPTY = new Set();
  let splitKeys = EMPTY;
  // xpRate: XP per hour toward each skill's total (none at the cap); rollRate: the XP per hour its actions pay, which
  // is what rolls (Ruling AT: the same number under the cap, and it goes on past it)
  let xpRate = {}, rollRate = {}, goldRate = 0, almsXpRate = 0, almsBonus = 0, items = null;
  // the gold split (syncGold's note): gold donated per hour (null: all earned), the gold donated under the split now,
  // whether the gold held moves with the pool, and the gold kept back at the start for the gem scraps
  let donateRate = null, donGold = 0, goldPooled = false, reserveGold = 0;
  // Food (food.js): opts.food or ctx.food puts the food rows in every LP split (foodMat). Off by default: the
  // whole-game runs and their tests keep their numbers; the app's context sets it (simApp.simContext).
  const FOOD_ON = !!(opts.food || ctx.food);
  let eatRate = null; // { pool: units eaten per hour } under the last LP split
  let xpcRate = null, xpcCols = null; // crafts for XP alone under the last LP split: { column: crafts per hour }, and its columns
  let lpFinishNow = 0; // the hours the last LP split runs for (its finish)
  let xpcArr = null; // what the split's tracks made per hour of the XP columns' pools when it was chosen (xpcArrival)
  let xpcAgain = false; // crafts were made in place of a split (xpCraftInstant), or the Barter credits held were rolled (withPanels): choose the split again
  let xpcLumped = false; // plan made crafts at once (xpCraftNow): settle their XP before the split runs
  // Barter panels per hour and what they pay (panelValue), the item each single-item resource pool holds
  let panelRate = null;
  const panelTot = { panels: 0, xp: 0, gold: 0 }; // what the panels paid over the run (result.barterPanels)
  const panelCat = m.items ? panelCatalog(m.items, ctx.recipeBook || null) : null;
  const panelItemOf = {};
  if (panelCat) {
    const per = {};
    for (const c in panelCat) for (const e of panelCat[c]) for (const pl in stallPools(m.items, { [e.id]: 1 })) (per[pl] || (per[pl] = [])).push(e.id);
    for (const pl in per) if (per[pl].length === 1) panelItemOf[pl] = per[pl][0];
  }
  // Barter panels played optimally (barter.panelOptimal) under the last split's prices: an item's worth is its pool's
  // shadow price (hours per unit) up to what the plan still needs (the missing crafts' materials and the split's draw
  // to its finish, less the stock), gold's is the gold pool's price (else donated gold's Alms XP), panel XP's is
  // Barter's XP price; a gear piece is worth buying when it would sit on a Pareto front of the owned gear (gear.js;
  // GEAR_BUY_NOTE), and is worn from the moment the panels have bought it in expectation (Λ reaches ONE, as an
  // entry's ownership: gearHaz). Credits: 2 per Barter task, +1 per slay task with Barter's Penny; XP: Trader's Notes
  // and the barterPanelXp talent. Per hour: { xp, gold, pools: { pool: net units }, panels, pFinish, gear: { id: rate } }.
  // (ctx.panelPrices { prices, finish, need: { pool: units that solve drew down over its hours } }: a solve's prices for this state or one near it, e.g. the Automator's last
  // solve: the first split's Barter panels are priced by them, PANEL_PRIOR_NOTE; without them the first split's
  // panels are priced at nothing and trade nothing)
  let lastLp = ctx.panelPrices && ctx.panelPrices.prices ? { prices: ctx.panelPrices.prices, finish: ctx.panelPrices.finish, need: ctx.panelPrices.need || null, prior: true } : null, gearWant = null, gearWantKey = null;
  const gearHaz = {};
  function wearable(offers) {
    const own = ownedEquipment(p0, m.items, gearGot), key = Object.keys(own).sort().join(',') + '|' + ammoKey + '|' + offers.map(e => e.id).join(',');
    if (key === gearWantKey) return gearWant;
    gearWantKey = key; gearWant = new Set();
    for (const e of offers) {
      if (own[e.id] > 0) continue;
      const { loadouts } = gearLoadouts(m.items, { ...own, [e.id]: 1 }, STYLE_MAP, ammoIds);
      if (Object.values(loadouts).some(lo => Object.values(lo).includes(e.id))) gearWant.add(e.id);
    }
    return gearWant;
  }
  // The hours each offered piece would save the split (GEAR_BUY_NOTE): for each piece on a Pareto front of the owned
  // gear (wearable), the last split's programme solved again with the fights it runs re-rated wearing it.
  let gearWorthKey = null, gearWorthVal = {};
  const gearBase = new Map(); // piece id -> { key: the gear got, pG: the base player wearing it }
  function gearWorth(offers) {
    const want = wearable(offers);
    const fights = [];
    for (const id in lastShares || {}) { const t = active && active[id]; if (lastShares[id] > 0 && t && t.src && t.src.kind === 'fight' && t.src.taskId) fights.push(id); }
    // (kept while the owned gear, the offers and the fights the split runs stay the same)
    const key = gearWantKey + '|' + fights.sort().join(',');
    if (key === gearWorthKey) return gearWorthVal;
    gearWorthKey = key; gearWorthVal = {};
    if (!want.size || !fights.length || !lpEval) return gearWorthVal;
    const base = lpFinishWith(null);
    if (base == null) return gearWorthVal;
    const sameRepl = new Map();
    for (const g of want) {
      // the base player wearing it, one object per piece while the gear got stays the same: the rates' cache is kept
      // by base player (rates.js cacheFor), so the piece's tracks are worked out afresh only where the state moved
      const gk = JSON.stringify(gearGot) + '|' + ammoKey;
      let e = gearBase.get(g);
      if (!e || e.key !== gk) gearBase.set(g, e = { key: gk, pG: gearPlayer(p0, m.items, STYLE_MAP, { ...gearGot, [g]: 1 }, ammoIds).player });
      const pG = e.pG;
      // the fights re-rated wearing it: the combat training tracks (trackRates) and the monster tracks (fightTracks)
      const pp = pG, tr = fights.some(id => !id.startsWith('fight:')) ? trackRates(st, pp, m, rctx, { noDelve: true }) : {};
      const mon = fights.filter(id => id.startsWith('fight:')), ft = mon.length ? fightTracks(st, pp, m, rctx, mon.map(id => active[id].src.taskId), { ammo: mon.some(id => id.includes(':ammo:')) }) : {};
      const repl = {};
      for (const id of fights) {
        const t = id.startsWith('fight:') ? ft[id.slice(6)] : tr[id];
        if (t && t.known) repl[id] = capped.size ? applyCaps({ t }).t : t;
      }
      // pieces that re-rate the fights to the same tracks (most armour of a tier does) are one programme: solved once
      const rk = JSON.stringify(Object.keys(repl).sort().map(id => [id, repl[id]]));
      let f = sameRepl.get(rk);
      if (f === undefined) sameRepl.set(rk, f = lpFinishWith(repl));
      if (f != null && f < base - 1e-9) gearWorthVal[g] = base - f;
    }
    return gearWorthVal;
  }
  // Panels a track's hour rolls (its reroll credits / 10): Barter tasks 2 each (+1 on a Potion of Discovery), slay
  // tasks +1 each with Barter's Penny.
  function panelsOf(t) {
    if (!t || !t.known || !t.src) return 0;
    const penny = (st.own[PENNY_KEY] || 0) >= 0.5, b = t.src.skill === 'barter' && t.src.tasksPerHour > 0 ? t.src.tasksPerHour : 0;
    return panelsPerHour({ barterTasks: b, discoveryBarterTasks: t.src.discovery ? b : 0, slayTasks: t.src.slayTasksPerHour > 0 ? t.src.slayTasksPerHour : 0 }, penny);
  }
  // What one panel is worth now (panelOptimal at the state and the last split's prices), or null below Barter 10
  let panelNow = null;
  const panelMemo = new Map(); // the panel solver's answers by their inputs (the newest few: now and the held level, per mode tried)
  st.barterCredits = Math.max(0, +(p0.barterRerollCredits || 0) || 0);
  // Roll every whole 10 credits held now. A window pays and trades by the Barter level it is rolled at and the stock
  // of that moment, so the windows are rolled in runs at one level: as many as take Barter to its next level, and no
  // more than the stock a window sells from lasts for (then the window is priced again at the level and stock after
  // them). Returns the windows rolled.
  function burstPanels() {
    let left = Math.floor(st.barterCredits / 10 + 1e-9), rolled = 0;
    const sk = st.skills.barter, T = st.xpTable && st.xpTable.xpForLevel;
    for (let guard = 0; left > 0 && guard < 64; guard++) {
      const L = st.xpTable ? Math.max(sk.level, levelFor(sk.xp, st.xpTable)) : sk.level;
      const pn = L === sk.level ? (panelNow = panelPer()) : panelPer(L);
      if (!pn) break;
      let n = left;
      const next = T && T[L + 1] !== undefined ? T[L + 1] - sk.xp : Infinity;
      if (pn.v.xp > 0 && next < Infinity) n = Math.min(n, Math.max(1, Math.ceil(next / pn.v.xp - 1e-9)));
      for (const pl in pn.pools) if (pn.pools[pl] < 0) n = Math.min(n, Math.max(1, Math.floor(Math.max(0, st.stock[pl] || 0) / -pn.pools[pl] + 1e-9)));
      if (pn.v.gold < 0 && pn.goldHeld > 0) n = Math.min(n, Math.max(1, Math.floor(pn.goldHeld / -pn.v.gold + 1e-9)));
      st.barterCredits -= n * 10; left -= n; rolled += n;
      panelLump(n, pn.v, pn);
    }
    return rolled;
  }
  // n panels traded now, each as `v` says (its XP as a lump, its gold) with `fx`'s pool units and craft XP per panel
  function panelLump(n, v, fx, detail = null) {
    const xp = n * v.xp, gold = n * v.gold;
    const gained = gainLump('barter', xp);
    if (fx && fx.craftXp) for (const sk in fx.craftXp) gainLump(sk, n * fx.craftXp[sk]);
    if (barterGold) { st.gold = Math.max(0, (st.gold || 0) + gold); syncGold(); } else if (!donating) st.gold = Math.max(0, (st.gold || 0) + gold);
    else if (gold > 0) gainLump('alms', gold * (1 + almsBonus));
    if (fx) for (const pl in fx.pools) st.stock[pl] = Math.max(0, (st.stock[pl] || 0) + n * fx.pools[pl]);
    panelTot.panels += n; panelTot.xp += gained; panelTot.gold += gold;
    push('barterPanels', { panels: n, xp: gained, gold, ...(detail || {}) });
    dirty = hard = true;
  }
  // The window open in the game (p0.barterPanel: its rows as rolled, its charges left, whether its XP was paid), or
  // null when there is none or it is used up: traded once, first, at the first plan that has prices (withPanels).
  // { rows, charges, xpPaid, left (charges left after the plan's trades; null until traded) }
  let openWin = (() => {
    const bp = p0.barterPanel, charges = bp && typeof bp.remainingQty === 'number' ? Math.max(0, bp.remainingQty | 0) : 0;
    if (!bp || !Array.isArray(bp.slots) || !(charges > 0)) return null;
    const rows = bp.slots.map(s => (s && s.unlocked !== false && s.itemId && s.price > 0 ? { id: s.itemId, side: s.xpOnBuy ? 'buy' : 'sell', price: s.price } : null));
    return { rows, charges, xpPaid: !!bp.xpPaid, left: null };
  })();
  function panelPer(Lat) {
    const sk = st.skills.barter;
    if (!panelCat || !sk || !panelOpen(sk.level)) return null;
    const L = Lat || sk.level;
    const charm = (st.own[CHARM_KEY] || 0) >= 0.5;
    const P = lastLp && lastLp.prices, fin = lastLp && lastLp.finish > 0 ? lastLp.finish : 0;
    const craftNeed = {};
    for (const c of crafts) if (!got.has(c.key) && c.ways.length) for (const pl in c.ways[0].pools) craftNeed[pl] = (craftNeed[pl] || 0) + c.ways[0].pools[pl];
    const lv = {};
    for (const k in st.skills) lv[k] = st.skills[k].level;
    const offers = panelOffers(panelCat, poolAccess(lv));
    const items = {}, poolOf = {};
    const add = (id, pl) => {
      poolOf[id] = pl;
      // The units of the pool the programme needs of those held: what the last split draws down over its hours
      // (net: used less made; the rest of the stock is left over at its end, its slack, and a pool with slack has
      // no price). With prices given from outside (ctx.panelPrices) there is no last split: its `need` is read.
      // (A pool with a price is one the programme uses up: every unit held is needed.)
      const price = (P && P.pool && P.pool[pl]) || 0, held = st.stock[pl] || 0;
      const drawn = lastLp && lastLp.prior ? (lastLp.need && lastLp.need[pl]) || 0 : Math.max(0, -(matRate[pl] || 0) * fin);
      items[id] = { held, need: Math.max((craftNeed[pl] || 0) + drawn, price > 0 ? held : 0), price, craftNeed: craftNeed[pl] || 0 };
    };
    for (const e of offers.resource) { const pl = Object.keys(stallPools(m.items, { [e.id]: 1 }))[0]; if (pl && panelItemOf[pl] === e.id) add(e.id, pl); }
    for (const e of offers.equipment) { const pl = 'piece:' + e.id; if (st.stock[pl] > 0 || craftNeed[pl] > 0) add(e.id, pl); }
    // Crafted to sell (barter.js CRAFT_SELL_NOTE): an equipment piece with an open way made from material pools
    // alone (no upgrade: no piece or gem is used up). A craft costs its materials at the split's prices less its XP
    // at the XP prices; the bank keeps one piece (keep: one more craft unless the bank held one at the start).
    const mats = {}, wayOf = {};
    if (craftById) for (const e of offers.equipment) {
      const c = craftById.get(e.id), w = c ? openWay({ ways: c.ways.filter(x => x.kind === 'equipment') }, lvOf, trimOf, bpOf) : null;
      if (!w || !Object.keys(w.pools).length || Object.keys(w.pools).some(pl => pl.startsWith('piece:') || pl.startsWith('item:'))) continue;
      let cost = 0;
      for (const pl in w.pools) { cost += w.pools[pl] * ((P && P.pool && P.pool[pl]) || 0); mats[pl] = Math.max(0, st.stock[pl] || 0); }
      for (const sk in w.xp) if (!capped.has(sk) && st.skills[sk]) cost -= w.xp[sk] * ((P && P.xp && P.xp[sk]) || 0);
      if (!items[e.id]) items[e.id] = { held: 0, need: 0, price: 0 };
      items[e.id] = { ...items[e.id], craft: { cost, pools: w.pools, keep: bank0.get(e.id) >= 1 ? 0 : 1 } };
      wayOf[e.id] = w;
    }
    const goldP = !P ? 0 : P.pool && P.pool[GOLD_POOL] > 0 ? P.pool[GOLD_POOL] : donating ? Math.max(P.gold || 0, (P.xp && P.xp.alms ? P.xp.alms * (1 + almsBonus) : 0)) : 0;
    const notes = notesCount(st.own), talent = (m.skilling.talents(p).barterPanelXp || 0);
    const gear = gearOn ? gearWorth(offers.equipment) : {};
    const xpP = !capped.has('barter') && P && P.xp ? P.xp.barter || 0 : 0;
    // what a gold paid for a buy is counted at (LATE_GOLD_NOTE): with the late-game bound handed in (ctx.panelPrices.later,
    // the app's: simApp.js priorOf), the larger of it and the stage's own price; with the bound asked for and not known
    // yet, no buy; with none asked for (a solve outside the app), the stage's own price
    const late = P && ctx.panelPrices ? ctx.panelPrices.later : null;
    const goldBuyP = !late ? goldP : typeof late.gold === 'number' ? Math.max(goldP, late.gold) : NO_BUY;
    if (late) info(typeof late.gold === 'number' ? LATE_GOLD_NOTE : LATE_GOLD_WAIT_NOTE);
    const opt = { L, notes, xpN: notes + talent, offers, info: items, mats, gear, goldP, goldBuyP, xpP, charm };
    // the same inputs (to 6 digits) give the same panel: kept from the last call
    const r6 = x => (typeof x === 'number' ? +x.toPrecision(6) : x);
    const sig = JSON.stringify([opt.L, notes, opt.xpN, charm, r6(goldP), r6(goldBuyP), r6(xpP), offers.resource.length, offers.equipment.length,
      Object.keys(items).sort().map(id => [id, Math.floor(items[id].held), Math.floor(items[id].need), r6(items[id].price), ...(items[id].craft ? [items[id].craft.keep, r6(items[id].craft.cost)] : [])]),
      Object.keys(mats).sort().map(pl => [pl, Math.floor(mats[pl])]), Object.keys(gear).sort().map(id => [id, r6(gear[id])])]);
    const solved = (key, o) => {
      let x = panelMemo.get(key);
      if (x) panelMemo.delete(key); else x = panelOptimal(o);
      panelMemo.set(key, x);
      if (panelMemo.size > 12) panelMemo.delete(panelMemo.keys().next().value);
      return x;
    };
    let v = solved(sig, opt);
    // buys are paid from the gold held or earned: with no gold pool and none held, the panel only sells (the split
    // can't pay a buy from donated gold it doesn't see)
    const sellOnly = panelSell && !Lat;
    const goldHeld = sellOnly ? 0 : barterGold ? (st.stock[GOLD_POOL] || 0) : st.gold || 0;
    let earns = false;
    for (const id in tracks || {}) { const t = tracks[id]; if (t && t.known && t.gold > 0) { earns = true; break; } }
    // (or the plan's windows only sell: SELL_ONLY_NOTE)
    if (v.gold < 0 && (sellOnly || !(goldHeld > 0) && !(barterGold && earns) || !barterGold && !(goldHeld > 0))) v = solved(sig + '|sell', { ...opt, goldBuyP: NO_BUY });
    if (lastLp && lastLp.prior) info(PANEL_PRIOR_NOTE);
    if (Object.keys(wayOf).length) info(CRAFT_SELL_NOTE);
    info(UNIFORM_NOTE); info(BARTER_NOTES.panelSplit); info(PANEL_MC_NOTE(v.samples, v.xpHalfWidth));
    if (ctx.recipeBook) info(EQUIP_VALUE_NOTE);
    if (Object.keys(gear).length) info(GEAR_BUY_NOTE);
    // what a panel's trades (v: sold, bought, crafted, by item) do to the pools and the craft XP they pay
    const effectsOf = v => {
      const pools = {};
      // (a unit sold from a craft never was in the piece's pool: the crafts made less the units sold is what the
      // pool gains or loses)
      for (const id in v.sold) if (poolOf[id]) pools[poolOf[id]] = (pools[poolOf[id]] || 0) - v.sold[id] + ((v.crafted && v.crafted[id]) || 0);
      for (const id in v.bought) if (poolOf[id]) pools[poolOf[id]] = (pools[poolOf[id]] || 0) + v.bought[id];
      // the crafts a panel makes: their materials drawn and their XP paid, per panel
      const craftXp = {};
      for (const id in v.crafted || {}) {
        const w = wayOf[id], n = v.crafted[id];
        if (!w || !(n > 0)) continue;
        for (const pl in w.pools) pools[pl] = (pools[pl] || 0) - n * w.pools[pl];
        for (const sk in w.xp) craftXp[sk] = (craftXp[sk] || 0) + n * w.xp[sk];
      }
      for (const pl in pools) if (!pools[pl]) delete pools[pl];
      return { pools, craftXp };
    };
    const { pools, craftXp } = effectsOf(v);
    // (opt: what the panel was solved with, for the Automator's panel as rolled: firstSplit's `panel`)
    const ways = {};
    for (const id in wayOf) ways[id] = { skill: wayOf[id].skill, pools: { ...wayOf[id].pools }, xp: { ...wayOf[id].xp } };
    return { v, pools, craftXp, effectsOf, goldHeld, opt: { priced: !!P, L, notes, xpN: opt.xpN, charm, goldP, goldBuyP, buysWait: !!late && typeof late.gold !== 'number', xpP, info: items, mats, gear, ways, poolOf } };
  }
  // The candidate tracks with their panels in them (the split counts what a Barter or slay task's credits buy): each
  // track that pays credits gets, per hour, its panels × (panel XP to Barter, net gold, net pool units).
  // Holding (BANK_NOTE). While Barter's goal is open the credits can be held for a later level instead of rolled as
  // they come: a window pays more XP the higher the level it is rolled at (panelXp), so held credits are counted for
  // their XP alone, at what the windows pay when they are rolled one after another from the XP now to the goal
  // (heldXp: the least a held window pays), and for no trade (what a later window will find to trade is not known
  // now). Which is shorter is solved, not ruled: the split is solved once with the credits held and once with them
  // rolled as they come (their windows' XP, gold and units at the level now, in the tracks), and the shorter programme
  // is the plan (plan: panelCmp; a tie rolls). The choice stands while Barter's level and the goals met stand
  // (panelPick). Held, the run pays nothing of the windows until the burst (panelBank, the advance's burst event),
  // which rolls them window by window at the level the account then has (burstPanels).
  let panelBank = null; // { v: per-panel at Lb, Lb, xp: XP a held window is counted for } while holding
  // Windows that only sell (SELL_ONLY_NOTE). A rolled window's buys are paid from the gold pool on every track that
  // earns credits, so a programme whose gold cannot pay them has no Barter track it can run and drops what only they
  // give. Such a programme is solved again with windows that only sell (the buys are a choice: a window can be
  // traded without them), and that one is the plan when it can be met.
  let panelPick = null; // { key (Barter level | goals met), mode: 'hold' | 'roll' | 'sell', f: { mode: finish } }: the choice solved for this state
  let panelCmp = null;  // { key, stage: the mode being solved, f: { mode: its programme's finish } } while they are solved
  let panelCmpOk = false; // this plan solves a split (no quest leg, farm or train): the programmes can be compared
  let panelSell = false, panelMode = 'roll'; // the plan being made: its windows only sell; its mode
  // The XP a held window is counted for: windows rolled one after another from Barter XP x pay panelXp at the level
  // each is rolled at, so n of them cover g − x; each is counted (g − x) / n, less than any window rolled later than
  // that sequence pays (its level is at least as high). In units of a level-Lb window's XP (≤ 1).
  function heldShare(x, g, xpN, Lb) {
    const T = st.xpTable && st.xpTable.xpForLevel, top = panelXp(Lb, xpN);
    if (!T || !(g > x) || !(top > 0)) return 0;
    let n = 0, cur = x;
    for (let guard = 0; cur < g && guard < 200; guard++) {
      const L = levelFor(cur, st.xpTable), f = panelXp(L, xpN);
      if (!(f > 0)) return 0;
      const to = Math.min(g, T[L + 1] !== undefined ? T[L + 1] : g), k = Math.max(1, Math.ceil((to - cur) / f - 1e-9));
      n += k; cur += k * f;
    }
    return n > 0 ? Math.min(1, (g - x) / n / top) : 0;
  }
  let panelRolled = false; // withPanels rolled the credits held: the state moved under the plan being made
  function withPanels(tr) {
    const sk0 = st.skills.barter, key = sk0 ? sk0.level + '|' + goalDone.size : '';
    if (panelCmp && panelCmp.key !== key) panelCmp = null;
    if (panelPick && panelPick.key !== key) panelPick = null;
    panelMode = panelCmp ? panelCmp.stage : panelPick ? panelPick.mode : 'roll';
    panelSell = panelMode === 'sell';
    panelNow = panelPer();
    panelBank = null;
    if (!panelNow) return tr;
    // The window open in the game comes first (OPEN_WINDOW_NOTE): its rows as rolled and its charges left, traded by
    // the panel solver the Automator's panel step uses (barter.seenPanel) on this state at these prices, once. With
    // no prices yet (the first pass of a solve) nothing is traded, as for a new window. While it has charges left
    // after that and its buys still wait for a price, no new window is counted and no held credit rolled; the split is chosen again
    // after the trades, as after a roll (panelRolled).
    if (openWin) {
      if (!panelNow.opt.priced) return tr;
      if (openWin.left === null) {
        const o = panelNow.opt, XP = openWin.xpPaid ? 0 : panelXp(o.L, o.xpN);
        const r = seenPanel({ rows: openWin.rows, charges: openWin.charges, xp: XP, xpP: o.xpP, info: o.info, mats: o.mats, gear: o.gear, goldP: o.goldP, goldBuyP: o.goldBuyP, gold: panelNow.goldHeld });
        const v = { xp: r.finish ? XP : 0, gold: 0, sold: {}, bought: {}, crafted: {} };
        let used = 0;
        for (const t of r.trades) {
          used += t.qty;
          if (t.side === 'sell') { v.gold += t.qty * t.price; v.sold[t.id] = (v.sold[t.id] || 0) + t.qty; const c = (t.crafted || 0) + (t.keep || 0); if (c > 0) v.crafted[t.id] = (v.crafted[t.id] || 0) + c; }
          else { v.gold -= t.qty * t.price; v.bought[t.id] = (v.bought[t.id] || 0) + t.qty; }
        }
        openWin.left = Math.max(0, openWin.charges - used);
        info(OPEN_WINDOW_NOTE);
        panelLump(1, v, panelNow.effectsOf(v), { open: true, charges: openWin.charges, used, finished: !!r.finish });
        panelTot.panels -= 1; // (not a window rolled: no credit was spent on it)
        panelRolled = true;
        return tr;
      }
      // charges left that the plan has no trade for: the window is dropped for a new one (OPEN_DROP_NOTE: the panel
      // solver found using them up costs more than the window's XP is worth, so nothing of it is left to count),
      // unless its buys still wait for the late-game price of gold (OPEN_STUCK_NOTE)
      if (openWin.left > 0) { if (panelNow.opt.buysWait) { info(OPEN_STUCK_NOTE); return tr; } info(OPEN_DROP_NOTE); }
      openWin = null;
    }
    const sk = st.skills.barter, g = goals.barter;
    let held = null;
    if (g != null && !goalDone.has('barter') && !capped.has('barter') && st.xpTable) {
      const Lb = Math.max(sk.level, levelFor(g, st.xpTable) - 1);
      if (Lb > sk.level) {
        const late = panelPer(Lb), xp = late ? late.v.xp * heldShare(sk.xp, g, panelNow.opt.xpN, Lb) : 0;
        if (xp > 0) held = { v: late.v, Lb, xp };
      }
    }
    if (!held && panelCmp && panelCmp.stage === 'hold') panelCmp = null;
    if (held && !panelPick && !panelCmp && panelCmpOk) panelCmp = { key, stage: 'hold', f: {} };
    panelMode = panelCmp ? panelCmp.stage : panelPick ? panelPick.mode : 'roll';
    if (panelMode === 'hold' && held) { panelBank = held; if (!panelCmp) info(BANK_NOTE); }
    if (panelMode === 'sell' && !panelCmp) info(SELL_ONLY_NOTE);
    info(PAYOUT_LEVEL_NOTE);
    // credits held while rolling as they come (at the start, or left after a burst): rolled now, before the split
    // reads the stock. The panels trade the stock, pay gold and pay XP, so the tracks worked out before them (their
    // panels priced on the stock as it was, the levels as they were) are another state's: the split is chosen again
    // for the state after the roll (panelRolled: plan hands back to the run's loop, as for xpcAgain).
    // (while the two programmes are being solved nothing is rolled: both are solved on the state as it stands)
    if (!panelBank && !panelCmp && st.barterCredits >= 10 && burstPanels() > 0) { panelRolled = true; return tr; }
    if (panelBank) {
      let out = null;
      for (const id in tr) {
        const t = tr[id], k = panelsOf(t);
        if (!(k > 0) || !(panelBank.xp > 0)) continue;
        const bank = k * panelBank.xp;
        (out || (out = { ...tr }))[id] = { ...t, xp: { ...t.xp, barter: ((t.xp && t.xp.barter) || 0) + bank }, panels: k, panelBankXp: bank };
      }
      return out || tr;
    }
    const { v, pools, craftXp } = panelNow, gb = barterGold;
    let out = null;
    for (const id in tr) {
      const t = tr[id], k = panelsOf(t);
      if (!(k > 0)) continue;
      const xp = { ...t.xp }, src = { ...t.src };
      if (v.xp > 0 && !capped.has('barter') && st.skills.barter) xp.barter = (xp.barter || 0) + k * v.xp;
      for (const sk in craftXp) if (!capped.has(sk) && st.skills[sk]) xp[sk] = (xp[sk] || 0) + k * craftXp[sk];
      let gold = t.gold || 0;
      if (v.gold >= 0) gold += k * v.gold;
      else if (gb) src.uses = { ...(src.uses || {}), [GOLD_POOL]: ((src.uses && src.uses[GOLD_POOL]) || 0) - k * v.gold };
      else gold = Math.max(0, gold + k * v.gold);
      for (const pl in pools) {
        const q = k * pools[pl];
        if (q > 0) src.makes = { ...(src.makes || {}), [pl]: ((src.makes && src.makes[pl]) || 0) + q };
        else if (q < 0) src.uses = { ...(src.uses || {}), [pl]: ((src.uses && src.uses[pl]) || 0) - q };
      }
      const t2 = { ...t, xp, gold, src, panels: k };
      if (t.rollXp) { t2.rollXp = { ...t.rollXp, barter: (t.rollXp.barter || 0) + (xp.barter || 0) - (t.xp.barter || 0) }; for (const sk in craftXp) if (xp[sk] !== (t.xp[sk] || 0)) t2.rollXp[sk] = (t.rollXp[sk] || 0) + xp[sk] - (t.xp[sk] || 0); }
      (out || (out = { ...tr }))[id] = t2;
    }
    return out || tr;
  }
  // The panels the split runs per hour and what they pay (in its tracks already: withPanels), for the result, the
  // gear the panels buy (worn when their Λ reaches ONE) and the pools they sell down.
  function panelValue(shares, tracks) {
    if (!panelNow) return null;
    let panels = 0;
    for (const id in shares) { const t = tracks[id]; if (shares[id] > 0 && t && t.panels > 0) panels += shares[id] * t.panels; }
    if (!(panels > 0)) return null;
    if (panelBank) return { bank: true, panels, xp: 0, gold: 0, pools: {}, gear: {}, credits: panels * 10 };
    const { v } = panelNow, pools = {}, gear = {};
    for (const pl in panelNow.pools) pools[pl] = panels * panelNow.pools[pl];
    for (const id in v.gear) if (v.gear[id] > 0) gear[id] = panels * v.gear[id];
    return { panels, xp: panels * v.xp, gold: panels * v.gold, pools, pFinish: v.pFinish, gear };
  }
  // material units per hour under the split, net (made − used) and used, by pool (Task 7i)
  let matRate = {}, matUse = {};
  // the pools any split of the run drew on (a real-input track with time): the result's poolsUsed (simApp's restart
  // signature watches the bank of these only, Task 7i fix 2, N4)
  const poolsUsed = new Set();
  const dropNotes = [];
  const infeasible = new Map(); // requirement -> reasons, as of the last split
  const allGoldNotes = () => [...new Set([rctx, ...phases.map(ph => ph.ctx)].flatMap(c => c.unknownGold || []))];

  function explain(name) {
    if (name === 'gold') { const u = allGoldNotes(); return u.length ? u : ['alms: no track earns gold']; }
    if (name === 'luck') return ['luck: no track gives Luck XP'];
    const out = [];
    for (const [id, t] of Object.entries(tracks)) if (!t.known && trainsSkill(id, name) && !out.includes(t.missing)) out.push(t.missing);
    if (!out.length) out.push(name === 'delve' ? 'delve: no dungeon open' : name + ': no track trains it');
    return out;
  }

  // tracks as the capped skills leave them: no XP toward a capped skill's total, its lucky tasks still pay Luck XP.
  // The XP its actions pay still rolls (Ruling AT): rollXp / rollLuck keep it for dropRates.
  const capMemo = new WeakMap();
  function applyCaps(raw) {
    if (!capped.size) return raw;
    const sig = [...capped].sort().join(','), out = {};
    for (const id in raw) {
      const t = raw[id];
      if (!t.known) { out[id] = t; continue; }
      const e = capMemo.get(t);
      if (e && e.sig === sig) { out[id] = e.t; continue; }
      const xp = {};
      for (const k in t.xp) if (!capped.has(k)) xp[k] = t.xp[k];
      const d = { ...t, xp, luckXp: capped.has('luck') ? 0 : t.luckXp, rollXp: t.xp, rollLuck: t.luckXp };
      capMemo.set(t, { sig, t: d });
      out[id] = d;
    }
    return out;
  }
  const rates = () => applyCaps(trackRates(st, p, m, rctx));

  // The queue's view of the state now (taskQueue.js): the draws, which type each track runs and its rows per hour.
  // Rows per hour: the track's tasks completed per hour (rates.js, at the game's task size: sizedTrack).
  function queueSpec(tracks) {
    const lv = {};
    let total = 0;
    for (const s in st.skills) { lv[s] = st.skills[s].level; total += st.skills[s].level; }
    const W = QC.weights || {}, aw = W.activities || {};
    const owns = k => (st.own[k] || 0) >= 0.5;
    const almanacs = {};
    for (const [s, pre] of [['farm', 'farmers_almanac'], ['brew', 'brewers_almanac']]) almanacs[s] = (owns('almanacs:' + pre + '_t1') ? 1 : 0) + (owns('almanacs:' + pre + '_t2') ? 1 : 0);
    const toggles = p.relicToggles || {};
    let sextants = 0, telescopes = 0;
    if (toggles.questing_sextant !== false) for (const v of ['novice', 'adept', 'expert']) if (owns('relics:' + v + '_questing_sextant')) sextants++;
    for (let t = 0; t <= 10; t++) { if (owns('relics:telescope_t' + t)) telescopes++; if (owns('relics:shiny_telescope_t' + t)) telescopes++; }
    // the Quests pseudo-skill is in the draw while a quest is left (its visit step: QUEST_DRAW_NOTE)
    const questViable = (m.quests || []).some(q => !QS.done.has(q.id));
    const sd = skillDraw({ ad: ctx.ad, levels: lv, weights: W, almanacs, questViable, questBonus: questBonus({ sextants, telescopes }) });
    // the master's pool (rates.queuePool: the same monsters the combat tracks are chosen from)
    const qp = queuePool(QC) || { ids: [], chaos: false };
    const pool = qp.ids, cfg = { isChaos: qp.chaos };
    const slay = lv.slay || 1;
    const encs = new Map((m.encounters || []).map(e => [e.taskId, e]));
    const canFight = id => { const e = encs.get(id); return !!e && (e.slayRequired || 0) <= slay; };
    const { q } = combatDraw({ mobs: pool, chaos: !!cfg.isChaos, weights: W, canFight });
    const typeOf = {}, rowsPerHour = {}, combat = new Set(), discovery = {};
    // the daily tools, once their quest unlocks are owned (taskQueue dailyCols): the Master's Writ writes any skilling
    // task at quantity lever LEVER_MAX (WRIT_NOTE), r = its size ÷ the track's own task size; the Bounty Seal doubles one
    const hasWrit = owns('mastersWrits:masters_writ'), seal = owns('bountySeals:bounty_seal');
    const stampOf = {};
    const tot = totalLevel(st, p), ratio = {};
    for (const id in tracks) {
      const src = tracks[id] && tracks[id].known && tracks[id].src;
      if (!src) continue;
      if (src.kind === 'skill' && src.activityId && src.tasksPerHour > 0) {
        typeOf[id] = 'act:' + src.skill + ':' + src.activityId; rowsPerHour[id] = src.tasksPerHour;
        if (src.stampOf) stampOf[id] = src.stampOf;
        else if (hasWrit && src.taskSize > 0) {
          const big = gameTaskSize(src.skill, src.activityId, tot, { activities: { [src.skill]: { [src.activityId]: { quantity: QUEUE.LEVER_MAX } } } });
          if (big > 0) ratio[id] = big / src.taskSize;
        }
      }
      else if (src.kind === 'fight' && src.taskId && src.slayTasksPerHour > 0) { typeOf[id] = 'mob:' + src.taskId; rowsPerHour[id] = src.slayTasksPerHour; combat.add(id); if (src.stampOf) stampOf[id] = src.stampOf; }
      if (typeOf[id] && src.discovery) discovery[id] = src.discovery.bonus;
    }
    return {
      typeOf, rowsPerHour, p: sd.p, q, deadSkill: sd.dead, combat, policies: owns('fourthOptions:fourth_option') ? QUEUE_POLICIES_FOURTH : QUEUE_POLICIES, cutPool,
      writ: hasWrit ? { ratio } : null, seal, stampOf, discovery,
      creditStock: st.rerollCredits, thanksPerHour: R.THANKS_REWARD_REROLL_CREDITS / (R.THANKS_REWARD_COOLDOWN_MS / 3600e3),
      ...(LV ? { levers: { ctx: { ad: ctx.ad, levels: lv, almanacs, questViable, questBonus: questBonus({ sextants, telescopes }), weights: W, mobs: pool, chaos: !!cfg.isChaos, canFight, locks: QC.locks || null }, budget: leverBudgetNow(), settings: LV.settings } } : {}),
    };
  }
  // the pools' value for the planned levers now (levers.js): the shared pool's earned credits less the Quests and Luck
  // levers in effect (held, not planned); each skill's earned credits less its quantity and node levers (held: at full
  // cost, as credits.js counts them earned, so what is left is exactly its unspent credits plus its weight levers' cost)
  function leverBudgetNow() {
    const lev = rctx.levers || {}, W = QC.weights || {};
    const total = sharedPool() - totalCost(lev.quests || 0) - totalCost(lev.luck || 0);
    const individual = {};
    for (const [k, v] of Object.entries(st.skillCredits || {})) {
      let held = 0;
      for (const a of Object.values((W.activities || {})[k] || {})) held += individualCost((a && a.quantity) || 0);
      for (const n of Object.values((W.nodes || {})[k] || {})) held += individualCost(n || 0);
      individual[k] = Math.max(0, v - held);
    }
    return { total: Math.max(0, total), individual };
  }
  function queueAllocate(tr, need, warm, lr, aux, o) {
    const spec = queueSpec(tr);
    const noStock = (o && o.queueNoStock) || queueNoStock > 0;
    if (noStock) spec.creditStock = 0;
    // a track whose task the queue never offers (a mob outside the master's pool, ...) can't run
    let use = tr;
    for (const id in spec.typeOf) {
      const t = spec.typeOf[id];
      if (!(spec.p[t] > 0) && !(spec.q[t] > 0)) { if (use === tr) use = { ...tr }; delete use[id]; delete spec.typeOf[id]; }
    }
    // probing (opts.firstSplit): the programme is recorded, not solved, so there is no split to cut: the queue's pools
    // and per-hour rows with no cuts (the cuts are the queue's own rows, which price nothing for an offered task)
    if (lpLog && lpLog.probe) return allocBase(use, need, warm, lr, mergeAux(aux, queueAux(use, { ...spec, untracked: { skill: 0, combat: 0 }, bound: new Set() }, [])), o);
    // lever planning: the main split searches for settings; a farm's pricing split (no stock) plays the last ones
    if (spec.levers && noStock) spec.levers = { ...spec.levers, maxSettings: spec.levers.settings.length };
    let r = null;
    if (spec.levers) {
      // (a lever solve that fails leaves the split on the account's own levers, and says so)
      try { r = allocateLevered(allocBase, use, need, warm, lr, aux, o, spec); }
      catch (e) { info('lever planning failed at this split, the account\'s own points were used: ' + String((e && e.message) || e)); r = null; }
      if (r && (r.error || r.infeasible)) r = null;
    }
    if (!r) r = allocateQueued(allocBase, use, need, warm, lr, aux, o, spec);
    if (LV && !noStock && !(r && r.taskQueue && r.taskQueue.levers)) LV.last = null;
    if (r && r.taskQueue && r.taskQueue.levers && !noStock) {
      const used = r.taskQueue.levers.settings.filter(x => x.share > 1e-9);
      if (used.length) LV.settings = used.map(x => x.setting);
      LV.last = r.taskQueue.levers;
      // the first solve starts from the account's own points alone: its finish before and after the other settings
      if (!LV.gain && r.taskQueue.levers.baseFinish > 0) LV.gain = { now: r.taskQueue.levers.baseFinish, solve: r.taskQueue.levers.finish };
      // the timeline holds each change of the levers played (the app follows it: setting and its share of the rows)
      const key = JSON.stringify(used.map(x => [settingKey(x.setting), Math.round(x.share * 1000)]));
      if (used.length && key !== LV.pushed) { LV.pushed = key; push('levers', { settings: used.map(x => ({ setting: x.setting, share: x.share })) }); }
    }
    if (r && r.production) {
      const prod = {};
      for (const k in r.production) if (!k.startsWith('q:')) prod[k] = r.production[k];
      r.production = prod;
    }
    if (r && r.taskQueue) {
      let earned = 0;
      for (const id in r.shares) if (spec.typeOf[id]) earned += r.shares[id] * spec.rowsPerHour[id] * creditPerTask(spec, id);
      r.taskQueue.creditsEarnedPerHour = earned - (r.taskQueue.dailyCredits || 0);
      r.taskQueue.finish = r.finish; r.taskQueue.stock = spec.creditStock;
      for (const n of r.taskQueue.unknown) info(n);
      info(QUEST_DRAW_NOTE); info(COMBAT_CHOICE_NOTE);
      if (!noStock) lastQueue = r.taskQueue;
      // (the first split's report reads the row-policy shares of the solve it reports: firstSplit's queue.w)
      if (lpLog && r.prices) lpLog.queueOf.set(r.prices, r.taskQueue);
    }
    return r;
  }
  // tr plus the fight track of the monsters that drop `keys` (monster rares; Ruling Z), capped as the rest
  // (one fightTracks call: the state's cache-key pieces are worked out once for all of them)
  let fightIds = null; // the monsters of the last `keys` (gateLeft's array is one object per owned set)
  function withFights(tr, keys) {
    let ids;
    if (fightIds && fightIds.keys === keys) ids = fightIds.ids;
    // the entries left (gateLeft's list): their monsters as of the last count, carried over log-only events
    else if (keys === leftNow && leftIdsAt === st.ownRev) ids = leftIds;
    else {
      const seen = new Set();
      ids = [];
      for (const k of keys) {
        const id = rareMonster.get(k);
        if (id && !seen.has(id)) { seen.add(id); ids.push(id); }
        for (const id2 of craftMonsters.get(k) || []) if (!seen.has(id2)) { seen.add(id2); ids.push(id2); }
      }
      fightIds = { keys, ids };
      if (keys === leftNow) { leftIds = ids; leftIdsAt = st.ownRev; }
    }
    if (!ids.length) return tr;
    let out = null, ft = null;
    for (const id of ids) {
      if (tr['fight:' + id]) continue;
      if (!out) { out = { ...tr }; ft = fightTracks(st, p, m, rctx, ids, { ammo: true }); }
      out['fight:' + id] = capped.size ? applyCaps({ t: ft[id] }).t : ft[id];
    }
    // the same fights with each ammunition the plan can supply (rates.js fightTracks opts.ammo)
    if (ft) for (const k in ft) if (k.includes(':ammo:') && !out['fight:' + k]) out['fight:' + k] = capped.size ? applyCaps({ t: ft[k] }).t : ft[k];
    return out || tr;
  }

  // dropRates with all of the time on track `id` of `tr` (what logNeeds, farmTrack and autoPick weigh), at almsPerGold
  // apg, memoised per track object (track objects are the rates cache's, and applyCaps keeps one object per capped
  // set). It reads only that track, the capped skills (live), apg and which entries are owned (st.own ≥ 0.5). Every key
  // that gets to 0.5 is added to `got` by the settle that follows, before any plan, and ownership only grows; and a
  // list depends on the ownership only of keys in it (an entry is listed while unowned and its rate is > 0; a stage
  // opens, or a group's missing list shrinks, only when one of its listed keys is owned). So a list stays valid while
  // the capped set and apg are the same and none of its keys has been owned since (checked when got has grown).
  // opts.noDropMemo (tests) recomputes every call.
  const soloMemo = new WeakMap();
  function soloDrops(id, tr, apg) {
    const t = tr[id];
    if (opts.noDropMemo) return dropRates(st, p, m, { [id]: 1 }, tr, { almsPerGold: apg });
    const e = soloMemo.get(t);
    if (e && e.capped === capped.size && e.apg === apg && e.id === id) {
      if (e.got === got.size) return e.d;
      let stale = false;
      for (const d of e.d) {
        if (d.group ? d.keys.some(k => got.has(k)) : got.has(d.key)) { stale = true; break; }
      }
      if (!stale) { e.got = got.size; return e.d; }
    }
    const d = dropRates(st, p, m, { [id]: 1 }, tr, { almsPerGold: apg });
    soloMemo.set(t, { got: got.size, capped: capped.size, apg, id, d });
    return d;
  }

  // the gated entries still missing
  let leftAt = -1, leftNow = null;
  const gateLeft = () => {
    if (!gate.length) return gate;
    if (leftAt !== st.ownRev) { leftAt = st.ownRev; leftNow = gate.filter(k => !got.has(k)); }
    return leftNow;
  };
  // The split's log requirements (Ruling AA) for the entries `left` over the tracks `act`: { need: { key: Λ still
  // needed }, rates: { trackId: { key: Λ per hour on it full time } }, covered: Set of the entries they serve }, or
  // null when no candidate track drops any. Each track's rates are dropRates with all its time on it (linear in its
  // share, as the split's own dropRates call is). A single item needs thrOf − Λ (1: its expected arrival; a family's
  // last member p × E_max, the family's one row); a missing-only group (a Fortress band) is one requirement, its
  // Λ_group reaching j_max hits for its last missing item (j_max =
  // the items it has given + the ones still missing), less Λ_group now: the same bookkeeping as its crossings
  // (settle), so the split's finish is the last crossing. Entries certain at once (Banners, Ledgers: instant) aren't
  // linear in hours; they come the moment their track gets time, or from the backstop at no time.
  // extra ({ colId: track }, optional): columns whose Λ per unit is a track's per hour (the gold split's donation
  // column, a track paying 1 gold an hour: its Alms XP's rolls); their rates go to `cols`, not `rates`. With the gold
  // split on, the tracks' own gold is not donated (it goes to the gold pool): apg 0.
  function logNeeds(act, left, extra = null) {
    if (!left.length) return null;
    const want = new Set(left), need = {}, rates = {}, covered = new Set(), cols = {};
    const opt = { almsPerGold: donating && !extra ? 1 + almsBonus : 0 };
    let any = false;
    // a track that draws on a pool with no stock and no maker among `act` can only get 0 hours (allocate.js
    // liveTracks): its entries are not requirements yet (e.g. a Cook tier's first-action entry while its fish can't be
    // caught), they wait until a maker opens
    const makers = new Set();
    for (const id in act) { const t = act[id]; if (t.known && t.src && t.src.makes) for (const pl in t.src.makes) if (t.src.makes[pl] > 0) makers.add(pl); }
    const dead = t => { if (!t.src || !t.src.uses) return false; for (const pl in t.src.uses) if (t.src.uses[pl] > 0 && !(st.stock[pl] > 0) && !makers.has(pl)) return true; return false; };
    const ids = Object.keys(act).sort().map(id => [id, false]);
    if (extra) for (const id of Object.keys(extra).sort()) ids.push([id, true]);
    for (const [id, isCol] of ids) {
      const tr = isCol ? extra : act;
      if (!tr[id].known || (!isCol && dead(tr[id]))) continue;
      let row = null;
      for (const d of (isCol ? dropRates(st, p, m, { [id]: 1 }, tr, { almsPerGold: 1 + almsBonus }) : soloDrops(id, act, opt.almsPerGold))) {
        if (!(d.perHour > 0) || d.instant) continue;
        if (d.group) {
          const miss = d.keys.filter(k => want.has(k));
          if (!miss.length) continue;
          const g = groups[d.key] || { lam: 0, n: 0 };
          need[d.key] = hitsFor(g.n + d.keys.length) - g.lam;
          for (const k of miss) covered.add(k);
        } else if (want.has(d.key)) {
          covered.add(d.key);
          // one row per family (Ruling AR): its last arrival's. The other members' rows are the same row with an
          // earlier threshold; a folded XP family's is its skill's XP row.
          const f = famOf.get(d.key);
          if (f && (f.fold || f.last !== d.key)) continue;
          need[d.key] = thrOf(d.key) - (lam[d.key] || 0);
        } else continue;
        (row || (row = (isCol ? cols : rates)[id] = {}))[d.key] = d.perHour;
        any = true;
      }
    }
    return any ? { need, rates, covered, cols } : null;
  }

  // Directed scroll trips (Task 7h2, Ruling AP): τ, the expected hours of one directed step, or null when it can't be
  // costed (no map node where the tracks work, and no ctx.scrollTrip). τ = scrolls.tripExtraPx(work nodes) / move speed:
  //  - the work nodes are where the last split's tracks with time work (a skilling tier: every node with its activity,
  //    nodes.json `activities`; a fight: its encounter's node): the split that τ prices is not known before the LP, so
  //    the last one stands in. With none (the first plan, or none of them on the map): the player's node now
  //    (p.currentNodeId, the plan's main work node), else where any of `act`'s known tracks work;
  //  - the move speed is the simulated player's now (valuation.moveSpeed of toPlayer: Vigor, telescopes, compasses, the
  //    collector share…), so τ follows the run's unlocks;
  //  - ctx.scrollTrip.px fixes the extra distance (a benchmark's synthetic map) and ctx.scrollTrip.hours τ itself.
  // A map where the extra distance comes out 0 is floored at 1 map unit (a trip is never free).
  const nodeIndex = new WeakMap();
  function nodesOf(t) {
    if (!t || !t.known || !t.src || !m.nodesById) return null;
    let ix = nodeIndex.get(m.nodesById);
    if (!ix) {
      ix = { act: new Map(), enc: new Map() };
      for (const id of Object.keys(m.nodesById).sort()) for (const a of m.nodesById[id].activities || []) {
        const k = typeof a === 'string' ? a : a && a.activityId;
        if (k) { const l = ix.act.get(k); if (l) l.push(id); else ix.act.set(k, [id]); }
      }
      for (const e of m.encounters || []) if (e.nodeId && !ix.enc.has(e.taskId)) ix.enc.set(e.taskId, [e.nodeId]);
      nodeIndex.set(m.nodesById, ix);
    }
    if (t.src.kind === 'skill') return t.src.activityId ? ix.act.get(t.src.activityId) || null : null;
    if (t.src.kind === 'fight') return ix.enc.get(t.src.taskId) || null;
    return null;
  }
  // out (optional): the trips' movement potion, when one pays (movePotions.potionForRate at the last split's pool
  // prices): out.potion = { potion, brewed, pools, v, duration }, out.tau (τ at its speed) and out.usesPerHour
  function tripTau(act, at = st, out = null) {
    if (sTrip.hours > 0) return sTrip.hours;
    let px = sTrip.px > 0 ? sTrip.px : null;
    if (px == null) {
      const work = ids => { const out = []; for (const id of ids) { const n = nodesOf(act[id]); if (n) out.push(...n); } return out; };
      const prev = lastShares ? Object.keys(lastShares).filter(id => lastShares[id] > 0 && act[id]).sort() : [];
      px = tripExtraPx(m, work(prev));
      if (px == null && p.currentNodeId) px = tripExtraPx(m, [p.currentNodeId]);
      if (px == null) px = tripExtraPx(m, work(Object.keys(act).sort()));
      if (px == null) return null;
    }
    // (the state's own player shares its owned pieces by the ownership count, state.js: read-only here)
    const pp = toPlayer(at, p, at === st);
    const v = m.valuation && m.valuation.moveSpeed(pp);
    if (!(v > 0)) return null;
    const d = Math.max(px, 1);
    const pot = out ? potionForRate(walkPotionEnv(pp, at)) : null;
    if (pot) {
      const tau = d / pot.v / 3600, use = d / pot.duration / tau;
      out.potion = pot; out.tau = tau;
      out.usesPerHour = Object.fromEntries(pot.pools.map(pl => [pl, use]));
    }
    return d / v / 3600;
  }
  // what movePotions needs for player pp at state `at`: its speed with a potion bonus, the stock, the last split's
  // pool prices, its Brew and Alms levels (Potion Efficiency) and where each (Unf) movement potion is pooled
  function walkPotionEnv(pp, at = st) {
    const pools = movementPoolsOf(rctx), unfPool = {};
    for (const id of Object.keys(R.MOVEMENT_POTION_FINISH)) if (pools[R.MOVEMENT_POTION_FINISH[id].unf]) unfPool[id] = pools[R.MOVEMENT_POTION_FINISH[id].unf];
    return { speed: b => m.valuation.moveSpeed(pp, b), stock: at.stock || st.stock, prices: lastPrices || {}, brewLevel: (pp.skills.brew && pp.skills.brew.level) || 1, alms: (pp.skills.alms && pp.skills.alms.level) || 1, unfPool };
  }
  // The walk to each task (walking.js): the queue's rows are drawn from the split's task mix (taskMixNodes), and the
  // split that the walk prices is not known before the LP, so the last one stands in (as for scroll trips); before the
  // first split rates.js's default stands (the previous task is another task of the same track). Every skilling and
  // fight track then walks the batched tour order's expected walk into its node(s) (withTravel). Main split only.
  let lastActive = null;
  function trackNodes(t) {
    if (!t || !t.src) return null;
    if (t.src.kind === 'skill') return t.src.activityId ? activityNodes(m, t.src.activityId, rctx.nodeLevers && rctx.nodeLevers[t.src.skill]) : null;
    if (t.src.kind === 'fight') return encounterNodes(m, t.src.taskId);
    return null;
  }
  // The queue's rows are walked in batches in a tour order of the map (walking.batchOrderTravel: exact for that
  // policy, an upper bound on the best reordering): the walk into each node from the last split's task mix, with the
  // batch size (≤ the queue's rows) and direction chosen for the least time a task. Teleport crystals fire on every
  // task walk past a threshold, with no off switch (client getTeleportPlan); with several tiers held the highest tier
  // fires, on a walk past its threshold (walking.firingTier: the game's tooltip and the Atlas). Each tier's charges are
  // a forced drain (src.drain, not src.uses: no choice for the LP); the stretch ends when a pool runs out (the stock
  // event), and the next plan walks on the tiers left.
  const tourMemo = new Map();
  // the walk functions (walking.pairTravel keeps each pair's answer), one per set of tiers held (and tier counted)
  const pairFns = new Map();
  const pairOf = (held, only) => { const k = [...held].sort().join('') + '|' + (only || ''); let f = pairFns.get(k); if (!f) pairFns.set(k, f = pairTravel(m, held, only)); return f; };
  function withTravel(act) {
    if (!lastShares || !lastActive || rctx.noWalk || !m.valuation || !m.nodesById) return act;
    const prev = taskMixNodes(lastShares, lastActive, trackNodes);
    if (!prev.length) return act;
    const v = m.valuation.moveSpeed(toPlayer(st, p, true));
    const held = new Set([1, 2, 3].filter(k => st.stock[teleportPool(k)] > 0));
    const nodesOf = {}, all = new Set(prev.map(x => x.id));
    for (const id of Object.keys(act)) {
      const t = act[id];
      if (!t.known || !t.src || (t.src.kind !== 'skill' && t.src.kind !== 'fight')) continue;
      if (t.src.kind === 'skill' && !t.src.walk) continue; // no walking (no map node, or ctx.noWalk)
      const ns = trackNodes(t);
      if (!ns || !ns.length) continue;
      nodesOf[id] = ns;
      for (const n of ns) all.add(n.id);
    }
    const ids = [...all].sort(), key = ids.join(',');
    let tour = tourMemo.get(key);
    if (!tour) { tour = nodeTour(m, ids); if (tourMemo.size > 64) tourMemo.clear(); tourMemo.set(key, tour); }
    const rows = queueRowCount(totalLevel(st, p), (st.own[unlockKey(m, 'auditors_docket')] || 0) >= 0.5);
    const ord = batchOrderTravel(m, prev, rows, pairOf(held), (px, ch) => px / v + ch * TELEPORT_DELAY_SEC, tour, ids);
    // each tier's charges under the chosen order (the same policy, counting the walks that tier fires on)
    const byTier = [...held].map(k => [k, batchOrderTravel(m, prev, rows, pairOf(held, k), px => px, tour, ids, { H: ord.H, zigzag: ord.zigzag })]);
    let out = null;
    for (const id of Object.keys(nodesOf)) {
      const t = act[id], ns = nodesOf[id];
      let px = 0, ch = 0;
      for (const n of ns) { const e = ord.at.get(n.id); if (e) { px += n.p * e[0]; ch += n.p * e[1]; } }
      const u = retravelTrack(t, px, v, ch * TELEPORT_DELAY_SEC);
      if (!u) continue;
      if (ch > 0) {
        const drain = { ...(u.src.drain || {}) }, per = {};
        for (const [k, o] of byTier) {
          let c = 0;
          for (const n of ns) { const e = o.at.get(n.id); if (e) c += n.p * e[0]; }
          if (c > 0) { drain[teleportPool(k)] = (drain[teleportPool(k)] || 0) + c * tasksPerHourOf(u); per[k] = c; if (k === 1) info(TELEPORT_RANDOM_BANK_NOTE); }
        }
        u.src.drain = drain;
        u.src.teleport = { chargesPerTask: per };
        info(TELEPORT_DELAY_NOTE);
      }
      u.src.queueOrder = { H: ord.H, zigzag: ord.zigzag };
      (out || (out = { ...act }))[id] = u;
    }
    if (out) { info(QUEUE_ORDER_NOTE); info(WALK_NOTES.fightLoot); }
    return out || act;
  }
  // Movement potions on task walks (walking.js walkPotionTrack): next to each skilling track that walks, its variant on
  // the potion option that pays at the last split's pool prices (movePotions.potionForRate: the same option for every
  // track, as the saving per map unit is the same), drawing on the potion's pools. Main split only (the farms walk plain).
  function withWalkPotions(act) {
    if (opts.noWalkPotions || !m.valuation) return act;
    let any = false;
    for (const id in act) { const t = act[id]; if (t.known && t.src && t.src.walk && t.src.walk.pxPerHour > 0) { any = true; break; } }
    if (!any) return act;
    const pp = toPlayer(st, p, true), pot = potionForRate(walkPotionEnv(pp));
    if (!pot) return act;
    const v0 = m.valuation.moveSpeed(pp), out = { ...act };
    for (const id of Object.keys(act)) { const v = walkPotionTrack(act[id], v0, pot); if (v) out[walkPotionId(id, pot)] = v; }
    info(WALK_PRICE_NOTE);
    return out;
  }
  // Potions of Discovery on tasks (rates.js discoveryTrack): next to each task track (skilling or slay, walk-potion
  // variants included), its variant on each discoveryChoices option (the highest tier held; the highest Brew can
  // finish from the bank's Barding Notes and Jars of Dirt), drinking a charge per task and earning DISCOVERY_TASK_BONUS
  // more reroll credits (taskQueue creditPerTask) and task automater / telescope rolls (drops.js). The split picks
  // the tracks that drink: the queue holds potions only while those tasks run. Main split only, like withWalkPotions.
  function withDiscovery(act) {
    st.chestBonus = chestBonus();
    if (st.chestBonus > 0) info(CHEST_BONUS_NOTE);
    if (opts.noDiscovery) return act;
    const pp = toPlayer(st, p, true);
    const opt = discoveryChoices(st, ctx, (pp.skills.brew && pp.skills.brew.level) || 1, makersOf(act));
    if (!opt.length) return act;
    const alms = (pp.skills.alms && pp.skills.alms.level) || 1, out = { ...act };
    let any = false;
    for (const id of Object.keys(act)) for (const o of opt) {
      const v = discoveryTrack(act[id], o, alms);
      if (v) { out[discoveryId(id, o)] = v; any = true; }
    }
    if (!any) return act;
    info(DISCOVERY_SLAY_NOTE); info(DISCOVERY_CHEST_NOTE);
    if (opt.some(o => o.brewed)) info(DISCOVERY_INPUT_NOTE);
    return out;
  }
  // the trip tracks: no XP, no drops, only hours (their rows are the queue's, scrolls.queueRows); with a movement potion
  // that pays (spec.potTrips) a second one per tier walks on it and draws on its pools (spec.tripUses per hour)
  const tripTracks = TIERS.map(t => ({ known: true, xp: {}, luckXp: 0, gold: 0, drops: [], src: { kind: 'trip', tier: t } }));
  const potTripOf = (spec, t) => {
    const c = spec.tripObjs || (spec.tripObjs = {});
    return c[t] || (c[t] = { ...tripTracks[t], src: { ...tripTracks[t].src, uses: spec.tripUses, potion: spec.tripPotion } });
  };
  const withTrips = (cand, spec) => {
    const out = { ...cand };
    for (const t of spec.tiers) { out[spec.trips[t]] = tripTracks[t]; if (spec.potTrips) out[spec.potTrips[t]] = potTripOf(spec, t); }
    return out;
  };

  // The Lucky Stamp with the task queue (taskQueue dailyCols): for every task track, a stamp track 'stamp:<id>' that
  // runs its tasks all lucky (rates.js src.stamp; src.stampOf = id). The split may give it time only for one stamped
  // task a day, on a normal task the queue offered on the base track (taskQueue's stamp rows); it dominates nothing
  // (undominated skips it) and only the main split and a kept split see it (farms, trains and the backstop don't).
  const stampMemo = new WeakMap();
  function withStamps(act) {
    let out = null;
    for (const id of Object.keys(act)) {
      const t = act[id];
      if (!t.known || !t.src || !t.src.stamp || t.src.stampOf || t.src.potionWalk || t.src.discovery) continue;
      let v = stampMemo.get(t);
      if (!v) {
        const raw = { ...t.src.stamp, src: { ...t.src.stamp.src, stampOf: id } };
        v = applyCaps({ s: raw }).s;
        stampMemo.set(t, v);
      }
      (out || (out = { ...act }))['stamp:' + id] = v;
    }
    return out || act;
  }

  // Treasure chests (Task 7h, Ruling AE; Task 7h2, Ruling AP; scrolls.js): which tracks make scrolls
  // (src.scrollsPerHour, by tier) and steps (src.stepsPerHour) among `act`: { tiers: [t made by some track], scrolls: {
  // id: [a_t] }, steps: { id: d }, tracks: [every known id], r, B, trips: { t: trip track id } or null, tau }, or null
  // when no chest can be made (no scroll, or no step: no Discover track, no passive rate and no trip cost). B = 1 + the
  // Discover tools owned; r = r_pass (0 in the model); a trip track per tier made when τ is known (tripTau; otherwise
  // an unmodelled note).
  function chestSpec(act, at = st, potions = false) { // at: the state whose Discover tools and move speed count (the farms': below)
    const scrolls = {}, steps = {}, made = new Set(), ids = [];
    let anySteps = travel > 0;
    for (const id of Object.keys(act).sort()) {
      const t = act[id];
      if (!t.known) continue;
      ids.push(id);
      if (!t.src || t.src.kind !== 'skill') continue;
      if (t.src.stepsPerHour > 0) { steps[id] = t.src.stepsPerHour; anySteps = true; }
      if (t.src.scrollsPerHour && t.src.scrollsPerHour.some(v => v > 0)) {
        scrolls[id] = t.src.scrollsPerHour;
        t.src.scrollsPerHour.forEach((v, j) => { if (v > 0) made.add(j); });
      }
    }
    if (!made.size) return null;
    const tp = potions ? {} : null;
    const tau = tripTau(act, at, tp);
    if (!(tau > 0)) info(SCROLL_TRIP_NOTE);
    if (!anySteps && !(tau > 0)) return null;
    const L = chestLogOf(m);
    let B = 1;
    for (const e of [...L.d[1], ...L.d[2]]) if (ownedEntry(at, e)) B++;
    const tiers = [...made].sort((x, y) => x - y);
    let trips = null;
    if (tau > 0) { trips = {}; for (const t of tiers) trips[t] = tripId(t); }
    const out = { tiers, scrolls, steps, tracks: ids, r: travel, B, trips, tau: tau > 0 ? tau : null };
    if (trips && tp && tp.potion) {
      out.potTrips = {}; for (const t of tiers) out.potTrips[t] = potionTripId(t);
      out.potTau = tp.tau; out.tripUses = tp.usesPerHour; out.tripPotion = { potion: tp.potion.potion, brewed: tp.potion.brewed };
      info(WALK_PRICE_NOTE);
    }
    return out;
  }
  // scrollQueue at the split `sh` over spec's tracks (x: the trip tracks' directed steps per hour)
  function queueAt(spec, sh) {
    const a = TIERS.map(() => 0), x = TIERS.map(() => 0);
    let D = 0;
    for (const id in sh) {
      if (!(sh[id] > 0)) continue;
      const sc = spec.scrolls[id];
      if (sc) sc.forEach((v, j) => { if (v > 0) a[j] += sh[id] * v; });
      if (spec.steps[id]) D += sh[id] * spec.steps[id];
    }
    if (spec.trips) for (const t of spec.tiers) { const v = sh[spec.trips[t]]; if (v > 0) x[t] = v / spec.tau; }
    if (spec.potTrips) for (const t of spec.tiers) { const v = sh[spec.potTrips[t]]; if (v > 0) x[t] += v / spec.potTau; }
    return { a, D, x, q: scrollQueue({ a, D, r: spec.r, B: spec.B, x }) };
  }
  // The split's chest columns (allocate.js `aux` cols; the rows come from the queue, queueSolve): one per scroll tier
  // made, each giving chestCompletionXP(t) Discover XP (while Discover is a goal under the cap) and its loot's Λ for the
  // gated entries still missing among `left` (scrolls.chestYield: singles need thrOf − Λ, a D-tool group
  // j_max − Λ_group, the same bookkeeping as the crossings), added to `lr` (logNeeds' result, or a new
  // one). Every tier made gets a column, served or not: its chests take steps whether they serve anything or not.
  // aux is null when the chests would serve nothing (no Discover goal, no entry): the LP then ignores them (they
  // change no requirement), and the accrual still counts the queue's chests (plan).
  function chestAux(spec, left, lr) {
    if (!spec) return { aux: null, lr };
    const xpOn = goals.discover != null && !!st.skills.discover && !capped.has('discover');
    const want = new Set(left), L = chestLogOf(m), own = e => ownedEntry(st, e);
    const cols = {};
    let out = lr, any = xpOn;
    const cover = k => { if (!out) out = { need: {}, rates: {}, covered: new Set() }; out.covered.add(k); };
    const put = (key, need, k) => { k.forEach(cover); out.need[key] = need; };
    for (const j of spec.tiers) {
      const log = {}, y = chestYield(L, j, own, st.chestBonus || 0);
      for (const e of y.singles) if (want.has(e.key)) {
        // one row per family (the tier's first chest and unlocks): its last arrival's, as logNeeds
        const f = famOf.get(e.key);
        if (f && f.last !== e.key) { cover(e.key); any = true; continue; }
        log[e.key] = e.perUnit; put(e.key, thrOf(e.key) - (lam[e.key] || 0), [e.key]); any = true;
      }
      for (const g of y.groups) {
        const miss = g.keys.filter(k => want.has(k));
        if (!miss.length) continue;
        const gg = groups[g.key] || { lam: 0, n: 0 };
        log[g.key] = g.perUnit;
        put(g.key, hitsFor(gg.n + g.keys.length) - gg.lam, miss);
        any = true;
      }
      cols[chestCol(j)] = { xp: xpOn ? { discover: chestCompletionXP(j) } : {}, log };
    }
    return { aux: any ? { cols } : null, lr: out };
  }

  // The split with the chests the queue gives for it (Task 7h; trips, Task 7h2). The LP can't direct Discover's steps:
  // for a classification of the tiers (full or arrival-limited, cls) scrolls.queueRows makes its chest columns those of
  // the queue, linearly (the trip tracks' directed steps X_t enter the rows as a tier's work left, W_t = s_t A_t − X_t).
  // The queue makes the split problem non-convex (a union of one LP per classification), so which classification
  // holds the optimum has to be searched:
  //  - One Bard track among the candidates (the classifications are few): every cut is solved and the best consistent
  //    split is kept (Task 7h fix 1). Bard is then the only source of scrolls, a_t = h_Bard σ_t, so the order of
  //    θ_t = s_t a_t is σ's, whatever the split, and with no trips the queue's full set at any split is a cut of it: the
  //    tiers in groups of equal s_t σ_t, the top c groups full (|groups| + 1 ≤ 12 cuts). Each cut is solved with the
  //    rows that keep it (validity: the not-full tiers stay under the full ones' throughput), whose feasible splits are
  //    exactly the cut's region with the queue's chests (r = 0). Every split lies in some cut's region, so with r = 0
  //    and no trips the best of them is the global optimum. With passive steps (r > 0) the arrival-limited tiers' passive
  //    steps are linearised at μ, and a cut's split is the fixed point of that linearisation (solveCut), not the optimum
  //    over its region. With trips the full set is ordered by the work left, w_t = s_t a_t − x_t, which the trips move
  //    (a tier the trips serve can drop below one they don't), so a full set need not be a cut of σ's order. In both
  //    cases the best of the cuts and of the local search below is kept: a consistent split, not a proven global
  //    optimum. (On the hand cases, trips against Discover with Bard T0, it is the optimum of a grid over every split.)
  //  - Otherwise (several Bard tracks: the θ order moves with the split, up to 2^11 classifications), the local search:
  //    solve, read the classification (and μ) off scrollQueue at the split returned, and solve again with it, until
  //    the planned chests are the queue's at that split (to 1e-9 of the largest scroll rate): the split is then
  //    consistent (the queue's answer is unique, and a split's chests meet the rows of its own classification only as
  //    the queue's). Starts from the last plan's classification (the first: every tier full). Then descend: from a
  //    split on a boundary between cuts of the w_t order (= θ_t without trips), the neighbouring cuts are tried while
  //    one shortens the finish. A local optimum over the cuts, not a proven global one.
  //    A classification seen before with no match (a cycle: the optimum sits on a kink between them; with r > 0, the
  //    same μ to 9 significant digits, scrolls.queueKey) or QUEUE_ITERS solves without one: the last split's
  //    classification is solved once more with its validity rows, which is consistent when it solves (r = 0; with
  //    r > 0, to the linearisation of μ). Failing that, the last split is kept with the queue's chests
  //    (converged: false).
  // Each classification keeps its own warm basis. The trip tracks are tracks of the LP like any other (cost 1 per hour,
  // sorted after the skill and combat ids, so in a tie the spare hours go to the others: allocate.js's canonical
  // split), and the Task 7f relaxation (relax) counts their steps in its steps pool.
  const QUEUE_ITERS = 12;
  function queueSolve(cand, need, lr, aux, spec, mat) {
    const rates = lr && lr.rates;
    const sigOf = c => spec.tiers.map(t => (c.full.has(t) ? 'F' : 'L')).join('') + (c.validity ? 'v' : '');
    let cls = lastCls && lastCls.tiers === spec.tiers.join(',') ? { full: lastCls.full, lambda: lastCls.lambda } : { full: new Set(spec.tiers), lambda: Infinity };
    const seen = new Set();
    let last = null, lastQ = null, prev = null;
    const run = c => {
      const sig = sigOf(c);
      const a = allocate(cand, need, bases.get(sig), rates, { ...(mat || {}), cols: { ...aux.cols, ...(mat && mat.cols) }, rows: { ...(mat && mat.rows), ...queueRows(spec, c) } });
      if (a.basis) { if (bases.size > 64) bases.clear(); bases.set(sig, a.basis); }
      // (opts.firstSplit: the classification each programme was solved with, for the probe pass below)
      if (lpLog && !lpLog.probe && a.prices) lpLog.clsOf.set(a.prices, c);
      return a;
    };
    const check = a => {
      const { a: sc, q } = queueAt(spec, a.shares);
      // to 1e-9 of the largest scroll rate (and 1e-12 chests per hour at least: no scroll made, round-off only)
      const tol = Math.max(1e-9 * Math.max(...sc), 1e-12);
      let ok = true;
      for (const t of TIERS) if (!(Math.abs((a.production[chestCol(t)] || 0) - q.c[t]) <= tol)) { ok = false; break; }
      return { q, ok };
    };
    const next = q => ({ full: new Set(spec.tiers.filter(t => q.full[t])), lambda: q.lambda });
    // The probe pass (opts.firstSplit) records the split's own programme with the probe tracks in it: the rows of the
    // classification the split was solved with (its validity rows too), not a search of its own (with the probes'
    // Bard tracks the search takes another path and would record the classification without them).
    if (lpLog && lpLog.probe && lpRes && lpRes.prices) {
      const c0 = lpLog.clsOf.get(lpRes.prices);
      if (c0) { const a = run(c0); return { ...a, queue: check(a).q, converged: true }; }
    }
    // From a consistent split, the classifications whose regions touch it. The queue's full set is an upper set of the
    // tiers made by θ_t = s_t a_t (full when θ_t > Bλ), so a classification is a cut in the tiers grouped by equal θ
    // (a tier not made at the split is never full). Inside a region the rows are the queue's exactly (r = 0), so a split
    // off every boundary is a local optimum. A split on a boundary (a group at θ = Bλ fits either side) touches the
    // regions of each cut that fits it: each is solved with the rows that keep it (validity, so its split is
    // consistent), and the best that shortens the finish is taken, until none does (a local optimum over the cuts: the
    // queue makes the problem non-convex).
    const fullSig = f => spec.tiers.map(t => (f.has(t) ? 'F' : 'L')).join('');
    const descend = (res, from) => {
      for (let step = 0; step < 2 * TIERS.length; step++) {
        const { a: sc, D, x, q } = queueAt(spec, res.shares);
        // θ_t = w_t = (s_t a_t − x_t)⁺, the tier's work left to the passive steps (scrollQueue)
        const made = spec.tiers.filter(t => sc[t] > 0), th = t => Math.max(0, scrollSteps(t) * sc[t] - x[t]);
        made.sort((x, y) => th(x) - th(y));
        const groups = [];
        for (const t of made) {
          const g = groups[groups.length - 1];
          if (g && th(t) - th(g[0]) <= 1e-9 * th(t)) g.push(t); else groups.push([t]);
        }
        // λ = ∞ with the steps just enough (D = Σ w_t, r = 0): every λ ≥ max θ / B solves the queue there, so the
        // split also sits on the top group's boundary (Bλ = its θ)
        const S = made.reduce((x, t) => x + th(t), 0);
        let Bl = spec.B * q.lambda;
        if (Bl === Infinity && groups.length && !(spec.r > 0) && D <= S * (1 + 1e-9)) Bl = th(groups[groups.length - 1][0]);
        const le = g => th(g[0]) <= Bl * (1 + 1e-9), ge = g => th(g[0]) >= Bl * (1 - 1e-9);
        const cuts = [];
        for (let c = 0; c <= groups.length; c++) if (groups.slice(0, c).every(le) && groups.slice(c).every(ge)) cuts.push(c);
        if (cuts.length < 2) break;
        let best = null, bestSig = null;
        for (const c of cuts) {
          const full = new Set(groups.slice(c).flat()), sig = fullSig(full);
          if (sig === from) continue;
          const b = run({ full, lambda: q.lambda, validity: true });
          if (b.error || b.infeasible || !(b.finish < (best || res).finish * (1 - 1e-9))) continue;
          const k = check(b);
          if (k.ok) { best = { ...b, queue: k.q, converged: true }; bestSig = sig; }
        }
        if (!best) break;
        res = best; from = bestSig;
      }
      lastCls = { tiers: spec.tiers.join(','), ...next(res.queue) };
      return res;
    };
    // the Task 7f relaxation (the LP may send steps to any tier; passive steps at their most, every tier full): a split to
    // start from when a classification has none (its rows can't all be met: e.g. with r > 0, full tiers that would
    // need more scrolls than Bard makes), and the last resort
    let relaxed = null;
    const relax = () => {
      if (relaxed) return relaxed;
      const pools = { [STEPS_POOL]: { ...spec.steps } };
      if (spec.r > 0) for (const id of spec.tracks) pools[STEPS_POOL][id] = (pools[STEPS_POOL][id] || 0) + spec.r * spec.B * spec.tiers.length;
      if (spec.trips) for (const t of spec.tiers) pools[STEPS_POOL][spec.trips[t]] = 1 / spec.tau;
      if (spec.potTrips) for (const t of spec.tiers) pools[STEPS_POOL][spec.potTrips[t]] = 1 / spec.potTau;
      const cols = {};
      for (const t of spec.tiers) {
        pools[scrollPool(t)] = {};
        for (const id in spec.scrolls) if (spec.scrolls[id][t] > 0) pools[scrollPool(t)][id] = spec.scrolls[id][t];
        cols[chestCol(t)] = { ...aux.cols[chestCol(t)], uses: { [scrollPool(t)]: 1, [STEPS_POOL]: scrollSteps(t) } };
      }
      relaxed = allocate(cand, need, bases.get('relaxed'), rates, mat ? { cols: { ...cols, ...mat.cols }, pools: { ...pools, ...mat.pools }, stock: mat.stock, ...(mat.rows ? { rows: mat.rows } : {}) } : { cols, pools });
      if (relaxed.basis) bases.set('relaxed', relaxed.basis);
      return relaxed;
    };
    const give = (res, q) => { lastCls = { tiers: spec.tiers.join(','), ...next(q) }; return { ...res, queue: q, converged: false }; };
    // One classification solved with the rows that keep it (validity), as a consistent split or null. With r > 0 the
    // arrival-limited tiers' passive steps are linearised at λ (μ): λ is iterated (a secant step on Λ(λ) − λ, Λ the queue's λ at
    // the split returned) until the split is the queue's, at most QUEUE_ITERS solves.
    const solveCut = full => {
      let lam = Infinity, pv = null;
      for (let it = 0; it < (spec.r > 0 ? QUEUE_ITERS : 1); it++) {
        const b = run({ full, lambda: lam, validity: true });
        if (b.infeasible) return b;
        if (b.error) return null;
        const k = check(b);
        if (k.ok) return { ...b, queue: k.q, converged: true };
        if (!(spec.r > 0)) return null;
        const out = k.q.lambda;
        let l = out;
        if (pv && out < Infinity && lam < Infinity) {
          const g1 = out - lam, g0 = pv.out - pv.in;
          if (g1 !== g0) { const s = lam - g1 * (lam - pv.in) / (g1 - g0); if (s > spec.r && s < Infinity) l = s; }
        }
        if (l === lam) return null;
        pv = { in: lam, out }; lam = l;
      }
      return null;
    };
    // The iteration (the local search): from cls, solve, re-classify, until consistent, then descend.
    const iterate = () => {
      for (let it = 0; it < QUEUE_ITERS; it++) {
        const a = run(cls);
        if (a.infeasible) return a; // a requirement nothing supplies: the caller drops it
        if (a.error) {
          if (relaxed) break;
          const b = relax();
          if (b.error || b.infeasible) break;
          cls = next(queueAt(spec, b.shares).q);
          prev = null;
          continue;
        }
        const { q, ok } = check(a);
        if (ok) return descend({ ...a, queue: q, converged: true }, fullSig(cls.full));
        seen.add(queueKey(spec, cls));
        const nx = next(q);
        // with r > 0, the same classification again: λ is a fixed point λ = Λ(λ₀) of the linearisation, which
        // converges only linearly; a secant step on Λ(λ) − λ (from the last two solves) speeds it up
        if (spec.r > 0 && prev && fullSig(nx.full) === fullSig(cls.full) && prev.sig === fullSig(cls.full)) {
          const g1 = q.lambda - cls.lambda, g0 = prev.out - prev.in;
          const l = g1 !== g0 ? cls.lambda - g1 * (cls.lambda - prev.in) / (g1 - g0) : q.lambda;
          if (l > spec.r && l < Infinity) nx.lambda = l;
        }
        prev = { sig: fullSig(cls.full), in: cls.lambda, out: q.lambda };
        last = a; lastQ = q;
        cls = nx;
        // a cycle: a classification (and, with r > 0, λ to 9 significant digits: scrolls.queueKey) seen before
        if (seen.has(queueKey(spec, cls))) break;
      }
      if (last) {
        const a = run({ ...next(lastQ), validity: true });
        if (!a.error && !a.infeasible) {
          const { q, ok } = check(a);
          if (ok) return descend({ ...a, queue: q, converged: true }, fullSig(next(lastQ).full));
        }
        return give(last, lastQ);
      }
      const a = relax();
      return a.error || a.infeasible ? a : give(a, queueAt(spec, a.shares).q);
    };
    // the cuts, when there is one Bard track (opts.queueLocal: the local search alone); see the header
    let cut = null;
    const bards = Object.keys(spec.scrolls).filter(id => cand[id] && cand[id].known);
    if (bards.length === 1 && !opts.queueLocal) {
      const sg = spec.scrolls[bards[0]], th = t => scrollSteps(t) * sg[t];
      const made = spec.tiers.filter(t => sg[t] > 0).sort((x, y) => th(x) - th(y) || x - y);
      const groups = [];
      for (const t of made) {
        const g = groups[groups.length - 1];
        if (g && th(t) - th(g[0]) <= 1e-9 * th(t)) g.push(t); else groups.push([t]);
      }
      for (let c = 0; c <= groups.length; c++) {
        const b = solveCut(new Set(groups.slice(c).flat()));
        if (!b) continue;
        if (b.infeasible) return b; // a requirement nothing supplies (the same for every cut): the caller drops it
        if (!cut || b.finish < cut.finish * (1 - 1e-12)) cut = b;
      }
      if (cut && !(spec.r > 0) && !spec.trips) { lastCls = { tiers: spec.tiers.join(','), ...next(cut.queue) }; return cut; }
    }
    const res = iterate();
    if (cut && (res.error || res.infeasible || !res.converged || cut.finish < res.finish * (1 - 1e-12))) {
      lastCls = { tiers: spec.tiers.join(','), ...next(cut.queue) };
      return cut;
    }
    return res;
  }

  // The split's candidates less the skilling tier tracks (Ruling AC) that are strictly dominated by another tier of the
  // same skill in every row of this LP (Task 7g2; exact). A row is a requirement still needed (need > 0: a goal skill's
  // XP, Luck XP, gold, a log entry's Λ); a requirement already met is satisfied by every h ≥ 0, so it cannot bind. Tier
  // A is dropped when some tier B of its skill has B_r > A_r in every row r where A_r > 0 (so B_r ≥ A_r everywhere,
  // strictly wherever B_r > 0). Then every optimal split gives A no hours: in a feasible split, A's h_A hours can be
  // replaced by h_A · max_r (A_r / B_r) < h_A hours of B, which meets every row as well and costs less. So the optimal
  // face (and the canonical lex-max point on it, allocate.js) is the same without A, and so are the finish and the
  // shares; only the round-off of a different final basis can differ. A dominated by B and B by C drops both (C stays:
  // strict dominance has no cycles but between tracks that give nothing, which get no hours either way).
  // Material pools (Task 7i, `mat`: the LP's rows Σ h (made − used) ≥ −stock) are rows too, where more is better: a
  // gathering tier's raws count as a row like any other (B must make more of them than A wherever A makes some). A track
  // that draws on a pool (a real-input processing tier) dominates nothing: with B drawing nothing, B's rows are ≥ 0 ≥ A's
  // wherever A makes nothing, and the argument above holds; a track that draws could take raws its rival never needed.
  // So a Scrap tier can drop a real-input tier (and a lower Scrap tier), never the other way round.
  // The chest queue's rows (Task 7h, `spec` when the LP has them; scrolls.queueRows) are equalities with signed
  // coefficients, where more scrolls or steps is not better (a scroll made must be finished or fill a slot), so the
  // tracks that make scrolls or steps (Bard and Discover tiers) are never pruned there. With passive steps (r > 0) every track
  // has the same coefficient −r B |F| per hour in the steps row: A's hours can then be replaced only by as many hours
  // of B (fewer would take passive steps, and so chests, away), which keeps the finish but not the argument above, so
  // the canonical split could differ in a tie. Nothing is pruned then (Task 7h fix 1): exact by construction.
  // The trip tracks (Task 7h2) are added after this (no skill's tier): with r = 0 a pruned tier has no coefficient in
  // the queue rows, so the argument above holds with them (pruned == unpruned on every track with time, tested).
  function undominated(act, need, lr, spec, mat) {
    if (opts.noPrune || (lpLog && lpLog.probe) || (spec && spec.r > 0)) return act;
    const bySkill = new Map();
    for (const id in act) {
      const t = act[id];
      if (spec && (spec.scrolls[id] || spec.steps[id])) continue;
      if (t.src && t.src.stampOf) continue; // a stamp track is capped at a task a day: it dominates nothing
      if (t.src && t.src.discovery) continue; // its extra reroll credits are not a row here: it is never pruned, dominates nothing
      if (t.known && t.src && t.src.kind === 'skill') { const g = bySkill.get(t.src.skill); if (g) g.push(id); else bySkill.set(t.src.skill, [id]); }
    }
    let multi = false;
    for (const ids of bySkill.values()) if (ids.length > 1) { multi = true; break; }
    if (!multi) return act;
    const logNeed = lr ? lr.need : {}, logRates = lr ? lr.rates : {};
    // each track's pool coefficients (sparse), and the tracks that draw on a pool (a negative coefficient), which
    // dominate nothing: see the header (Task 7i)
    const poolsOf = new Map(), draws = new Set();
    if (mat) for (const pl in mat.pools) for (const id in mat.pools[pl]) {
      const v = mat.pools[pl][id];
      let e = poolsOf.get(id); if (!e) poolsOf.set(id, e = []);
      e.push(pl, v);
      if (v < 0) draws.add(id);
    }
    // (a general row of `mat` (the food rows, food.js) is a pool here: a positive coefficient is something made, a
    // negative one a draw; its key is 'row\0<id>', which is no pool's)
    const ROW = 'row\0';
    if (mat && mat.rows) for (const k in mat.rows) for (const id in mat.rows[k].tracks || {}) {
      const v = mat.rows[k].tracks[id];
      if (!v) continue;
      let e = poolsOf.get(id); if (!e) poolsOf.set(id, e = []);
      e.push(ROW + k, v);
      if (v < 0) draws.add(id);
    }
    const poolCoef = (id, pl) => (pl.startsWith(ROW) ? (mat.rows[pl.slice(ROW.length)].tracks || {})[id] : mat.pools[pl][id]) || 0;
    // a track's nonzero rows: kinds (0 XP, 1 Luck, 2 gold, 3 log entry, 4 a material pool's raws made: of the pools in
    // `live`, or all), keys and values
    const rowsOf = (id, live) => {
      const t = act[id], kind = [], key = [], val = [];
      const put = (k, name, x) => { if (x > 0) { kind.push(k); key.push(name); val.push(x); } };
      for (const k in t.xp) if (need.xp[k] > 0) put(0, k, t.xp[k]);
      if (need.luck > 0) put(1, null, t.luckXp);
      if (need.gold > 0) put(2, null, t.gold);
      const lrow = logRates[id];
      if (lrow) for (const k in lrow) if (logNeed[k] > 0) put(3, k, lrow[k]);
      const pe = poolsOf.get(id);
      if (pe) for (let q = 0; q < pe.length; q += 2) if (!live || live.has(pe[q])) put(4, pe[q], pe[q + 1]);
      return { kind, key, val };
    };
    const valueOf = (id, kind, key) => {
      const v = kind === 0 ? act[id].xp[key] : kind === 1 ? act[id].luckXp : kind === 2 ? act[id].gold : kind === 3 ? logRates[id] && logRates[id][key] : poolCoef(id, key);
      return v > 0 ? v : 0;
    };
    // Two passes (Task 7i): first every track that makes no raws a pool row could hold (its rows don't depend on which
    // pools are rows), then, over the pools a surviving track still draws on, the ones that do (gathering tiers). A pool
    // whose every drawer is dominated has no drawer in any optimal split, so its row can't bind there and leaving it out
    // is exact; then the gathering tiers that only fed it can be dominated too. Which dominating tier is tried first
    // changes nothing (any one is enough): the last first (the tracks come in ascending tier order, and the top tier
    // usually dominates the rest).
    const makes = new Set();
    for (const [id, pe] of poolsOf) for (let q = 1; q < pe.length; q += 2) if (pe[q] > 0) { makes.add(id); break; }
    let out = null;
    const pass = (second, live) => {
      for (const ids of bySkill.values()) {
        if (ids.length < 2) continue;
        for (let i = 0; i < ids.length; i++) {
          if (makes.has(ids[i]) !== second) continue;
          const A = rowsOf(ids[i], live), n = A.kind.length;
          let dom = false;
          for (let j = ids.length - 1; j >= 0; j--) {
            if (j === i || draws.has(ids[j])) continue;
            let all = true;
            for (let r = 0; r < n; r++) if (!(valueOf(ids[j], A.kind[r], A.key[r]) > A.val[r])) { all = false; break; }
            if (all) { dom = true; break; }
          }
          if (dom) { if (!out) out = { ...act }; delete out[ids[i]]; }
        }
      }
    };
    pass(false, null);
    if (makes.size) {
      const live = new Set();
      for (const id of draws) if (!out || out[id]) { const pe = poolsOf.get(id); for (let q = 0; q < pe.length; q += 2) if (pe[q + 1] < 0) live.add(pe[q]); }
      // a pool a craft column draws on (Task FA part 2) is a row too
      if (mat.cols) for (const j in mat.cols) for (const pl in mat.cols[j].uses || {}) live.add(pl);
      // (and every general row: a column of its own draws on it)
      if (mat.rows) for (const k in mat.rows) live.add(ROW + k);
      pass(true, live);
    }
    return out || act;
  }

  // Material flow (Task 7i, Ruling AF; rates.js PROCESS_PAIRS): the LP's pools, { pools: { pool: { trackId: made − used
  // per hour } }, stock: { pool: units held } }, over every pool a known track of `act` draws on (src.uses), or null when
  // none does. The stock is the bank's now (st.stock): the right-hand side of the pool's row, Σ h (made − used) ≥ −stock.
  function materialAux(act) {
    let pools = null;
    for (const id in act) {
      const t = act[id];
      if (!t.known || !t.src || !t.src.uses) continue;
      for (const pl in t.src.uses) { pools || (pools = {}); (pools[pl] || (pools[pl] = {}))[id] = -t.src.uses[pl]; }
    }
    if (!pools) return null;
    for (const id in act) {
      const t = act[id];
      if (!t.known || !t.src || !t.src.makes) continue;
      for (const pl in t.src.makes) if (pools[pl]) pools[pl][id] = (pools[pl][id] || 0) + t.src.makes[pl];
    }
    // gold (Barter, barter.js): the gold held is the pool and the tracks that pay gold make it; while donating, the
    // donation is a column drawing on it (the gold split: plan, DONATE_COL)
    if (pools[GOLD_POOL]) for (const id in act) { const t = act[id]; if (t.known && t.gold > 0) pools[GOLD_POOL][id] = (pools[GOLD_POOL][id] || 0) + t.gold; }
    const stock = {};
    for (const pl in pools) stock[pl] = st.stock[pl] > 0 ? st.stock[pl] : 0;
    return { pools, stock };
  }
  // the gold pool mirrors the gold kept (none while donating)
  const barterGold = !!(ctx.measured && ctx.measured.barterStalls && Object.keys(ctx.measured.barterStalls).length);
  const syncGold = () => { if (barterGold) st.stock[GOLD_POOL] = Math.max(0, st.gold || 0); };
  // The gold split (Barter thread, 7 Dec 2026): while donating, gold has two uses, Alms (donated) and Barter (spent on
  // a stall's items). With a candidate track drawing on the gold pool, the LP gets a donation column DONATE_COL: 1 gold
  // from the pool for (1 + Alms XP bonus) Alms XP and the Λ that Alms XP rolls (logNeeds' extra); the tracks' gold
  // goes to the pool (materialAux) and Alms is an XP row, so each coin is priced against its other use. Otherwise
  // (no gold use among the candidates) every coin earned is donated, as before. donateRate: the split's gold donated
  // per hour (the column's production), or null: all the gold earned.
  const goldSplitFor = act => { if (!donating || !barterGold) return false; for (const id in act) { const t = act[id]; if (t && t.known && t.src && t.src.uses && t.src.uses[GOLD_POOL] > 0) return true; } return false; };
  const donateTrack = () => ({ [DONATE_COL]: { known: true, hours: 1, xp: {}, luckXp: 0, gold: 1, drops: [], src: { kind: 'donate' } } });
  // A single track can have all the time (a farm, a train, the backstop, the lucky stamp) only when every pool it draws
  // on has stock: alone it makes none of its own raws. It runs until the stock is gone (a stock event), and the next
  // pick is another track (its Scrap variant).
  const fed = t => { if (!t.src || !t.src.uses) return true; for (const pl in t.src.uses) if (!(st.stock[pl] > 0)) return false; return true; };

  // pre: the tracks at this state, when the caller has them already (autoPick, the same step)
  // The structure the split was chosen for (Task S1 d): the known tracks and what each one is (a combat track's
  // monster, a Delve's dungeon; a skill's tier is in its id), so a tier, a Slay gate or a safe fight opening, or the
  // best monster of a style changing, is a new key.
  // Also each skill's tier with the most XP per hour (per variant: real input, Scrap): a level moves the tiers'
  // success chances, and a split kept on a tier another has overtaken would be a worse plan than the one it was.
  function structKey(act) {
    let k = '', top = null;
    for (const id in act) {
      const t = act[id];
      if (!t.known) continue;
      const src = t.src;
      k += id + (src ? '=' + (src.taskId || src.raidId || '') : '') + ';';
      if (src && src.kind === 'skill') {
        const g = src.skill + (src.uses ? ':in' : ''), x = t.xp[src.skill] || 0, e = (top || (top = {}))[g];
        if (!e || x > e.x) top[g] = { x, id };
      }
    }
    if (top) for (const g in top) k += g + '>' + top[g].id + ';';
    return k;
  }
  // the queue's classification at a split: the tiers made, and which of them are full (scrolls.scrollQueue)
  const queueSig = (spec, q) => (spec ? spec.tiers.join(',') + '|' + spec.tiers.map(t => (q.full[t] ? 'F' : 'L')).join('') + (spec.trips ? '|trips' + (spec.tripPotion ? ':' + spec.tripPotion.potion + (spec.tripPotion.brewed ? '+brew' : '') : '') : '') : '');
  // a kept split must not draw on an empty pool: the LP held every pool at ≥ 0 for the rates it saw, and a level can
  // speed a processing track past what feeds it. (A pool with stock is drawn down to its stock-out event, as ever.)
  function poolsHold(act, sh) {
    let net = null, use = null;
    for (const id in sh) {
      const sv = sh[id], t = act[id];
      if (!(sv > 0) || !t || !t.known || !t.src) continue;
      if (t.src.makes) for (const pl in t.src.makes) (net || (net = {}))[pl] = (net[pl] || 0) + sv * t.src.makes[pl];
      if (t.src.uses) for (const pl in t.src.uses) { (net || (net = {}))[pl] = (net[pl] || 0) - sv * t.src.uses[pl]; (use || (use = {}))[pl] = (use[pl] || 0) + sv * t.src.uses[pl]; }
    }
    // (with the crafts for XP alone the held split would make at these rates: xpcHeld)
    const xh = xpcRate ? xpcHeld(xpcArrival(act, sh)) : null;
    if (xh) for (const j in xh) { const u = xpcRate[j].col.uses; for (const pl in u) { (net || (net = {}))[pl] = (net[pl] || 0) - xh[j] * u[pl]; (use || (use = {}))[pl] = (use[pl] || 0) + xh[j] * u[pl]; } }
    if (use) for (const pl in use) if (net[pl] < -1e-9 * use[pl] && !(st.stock[pl] > 0)) return false;
    return true;
  }
  // The units per hour the split's tracks make of each pool the crafts for XP alone draw on (before any use).
  function xpcArrival(act, sh) {
    const arr = {};
    for (const j in xpcRate) for (const pl in xpcRate[j].col.uses) arr[pl] = 0;
    for (const id in sh) {
      const sv = sh[id], t = act[id];
      if (!(sv > 0) || !t || !t.known || !t.src || !t.src.makes) continue;
      for (const pl in t.src.makes) if (pl in arr) arr[pl] += sv * t.src.makes[pl];
    }
    return arr;
  }
  // The crafts per hour of each XP column under the held split at the rates now (XP_CRAFT_NOTE): a craft takes no
  // time, so a column's crafts follow its materials; with the split held and its tracks faster at the new levels,
  // the column takes the same part of what the tracks make as when the split was chosen (xpcArr): its rate then,
  // times the least growth among the pools the tracks were making. (A column fed by the bank alone keeps its rate.)
  function xpcHeld(arr) {
    const out = {};
    for (const j in xpcRate) {
      let f = Infinity;
      for (const pl in xpcRate[j].col.uses) if (xpcArr && xpcArr[pl] > 0) f = Math.min(f, (arr[pl] || 0) / xpcArr[pl]);
      out[j] = xpcRate[j].perHour * (f === Infinity ? 1 : f);
    }
    return out;
  }
  let planKey = null, planGoals = -1, planQueue = '';
  // the last LP's programme (its candidates, log rows, chest and material rows), for valuing quest lamps (questLamps)
  let lpEval = null;
  // the last LP split's result (opts.firstSplit reads its prices), and what that plan read of the split before it
  let lpRes = null, lpBefore = null;
  // plan(pre): choose the split for the state now (pre: the rates, when the caller has them). plan(null, true) (Task
  // S1 d): the event was a level and nothing else, so the split is kept when the structure it was chosen for stands
  // (the same tracks, goals, queue classification, pools fed); every rate under it is recomputed at the new levels.
  function plan(pre, keep) {
    // opts.coarse (the fast forecast): between its fresh plans the last plan's tracks stand as they were worked out
    // (COARSE_NOTE), so a step costs neither the rates nor a solve
    const hold = !!(coarseHold && staleActive && !pre);
    if (!hold) tracks = pre || rates();
    // (rates.js still lists a 'quests' track as unmodelled; simulate runs the quests itself when there is quest data)
    for (const id in tracks) { const t = tracks[id]; if (!t.known && String(t.missing).startsWith('unmodelled:') && !(id === 'quests' && questsPriced)) info(t.missing); }
    if (donating) almsBonus = xpBonusAt(st, p, m, 'alms');
    // the tracks the time can go to: the fight tracks of the gated monster rares still missing (Ruling Z; the split's
    // candidates too, Ruling AA) and of the farm's target
    const left = gateLeft();
    if (hold) active = staleActive;
    else {
      panelCmpOk = !quest && !farm && !train;
      active = withPanels(withDiscovery(withWalkPotions(withTravel(withFights(tracks, farm ? [...left, farm.target] : left)))));
      // (the credits held were rolled just now: nothing is solved on tracks from before the roll)
      if (panelRolled) { panelRolled = false; xpcAgain = true; return true; }
      if (coarse && !pre) { staleActive = active; nextFresh = st.t + Math.max(coarse.minHours, coarse.grow * st.t); info(COARSE_NOTE); }
    }
    const key = structKey(active), spec = chestSpec(active, st, true);
    if (quest) active = withQuestSeg(active);
    keep = !!keep && !panelCmp && !quest && !farm && !train && key === planKey && goalDone.size === planGoals && poolsHold(active, lastShares)
      && queueSig(spec, spec && queueAt(spec, lastShares).q) === planQueue;
    // (a held plan the state has left (a goal met, a pool empty, the chest queue moved, an entry the split served now
    // owned) is solved again on the tracks as they stand: the split moves on, the rates wait for the next fresh plan)
    simulateStats[keep ? 'kept' : 'plans']++;
    if (!keep) { items = dailyItems(); infeasible.clear(); splitKeys = EMPTY; }
    const stamped = !!(QC && dailyItems().stamp);
    if (keep && stamped) active = withStamps(active);
    chestRate = {};
    let planned = null, converged = null, lpFinish = null;
    if (!keep) { donateRate = null; eatRate = null; xpcRate = null; }
    if (keep) shares = lastShares;
    else if (quest) shares = { [quest.segs[quest.i].id]: 1 };
    else if (farm) {
      // levels can move the best fight or activity: farm on whichever track drops the target now
      const ft = farmTrack(active, farm.target);
      if (!ft) { block('farm ' + farm.target + ': no known track drops it any more'); farmEntry({ end: true }); farm = null; return plan(tracks); }
      if (ft.id !== farm.track || ft.wait !== !!farm.wait) { farm.track = ft.id; farm.wait = ft.wait; farmEntry({ track: ft.id }); }
      shares = ft.shares || { [farm.track]: 1 };
    }
    else if (train) {
      const pick = trainPick(tracks, train);
      if (!pick) { block('train ' + train.target + ': no known track trains it any more'); endTrain(); return plan(tracks); }
      if (pick.id !== train.track) { train.track = pick.id; push('detour', { id: train.id, kind: 'train', target: train.target, level: train.level, track: pick.id }); }
      shares = pick.shares || { [train.track]: 1 };
    }
    else {
      if (stamped) active = withStamps(active);
      const need = { xp: {}, luck: 0, gold: 0 };
      for (const s in goals) {
        const left = goals[s] - st.skills[s].xp;
        if (s === 'luck') need.luck = left;
        else if (s === 'alms') need.gold = left / (1 + almsBonus) - st.gold;
        else need.xp[s] = left;
      }
      // the gated log entries still missing that some candidate track drops: requirements on their Λ (Ruling AA)
      // and the chests the split makes from Bard's scrolls and the steps (Task 7h: the queue's, queueSolve)
      const split = goldSplitFor(active);
      if (split && goals.alms != null) { need.gold = 0; need.xp.alms = goals.alms - st.skills.alms.xp; }
      const ln = logNeeds(active, left, split ? donateTrack() : null);
      const { aux, lr } = chestAux(spec, left, ln);
      if (lr) { need.log = lr.need; splitKeys = lr.covered; }
      // an infeasible requirement is a row no track or column supplies: dropping it leaves every track's nonzero rows,
      // and so the pruning, as they were
      // the material pools the candidates draw on, at the stock now (Task 7i)
      // (with the trip tracks when they walk on a movement potion: their draw on its pools)
      const mat0 = materialAux(aux && spec.potTrips ? withTrips(active, spec) : active);
      // the crafts the split makes the materials for (Task FA part 2): their columns, rows and requirements
      const cr = craftCols(active, left);
      if (cr) { need.log = { ...(need.log || {}), ...cr.need }; splitKeys = new Set([...splitKeys, ...cr.covered]); }
      let mat = foodMat(cr ? cr.mat(mat0) : mat0, active);
      if (split && mat && mat.pools && mat.pools[GOLD_POOL]) {
        const col = { xp: capped.has('alms') ? {} : { alms: 1 + almsBonus }, uses: { [GOLD_POOL]: 1 } };
        const cl = ln && ln.cols && ln.cols[DONATE_COL];
        if (cl) col.log = { ...cl };
        mat = { ...mat, cols: { ...(mat.cols || {}), [DONATE_COL]: col } };
      }
      // the trip tracks (Task 7h2) join after the pruning (they are no skill's tier), when the chests serve something
      const cand0 = undominated(active, need, lr, aux ? spec : null, mat);
      const cand = aux && spec.trips ? withTrips(cand0, spec) : cand0;
      const solve = () => {
        if (aux) return queueSolve(cand, need, lr, aux, spec, mat);
        const r = allocate(cand, need, bases.get(''), lr && lr.rates, mat || undefined);
        if (r.basis) bases.set('', r.basis);
        return r;
      };
      let a = solve();
      lpEval = { cand, lr, aux, spec, mat, log: need.log, split };
      // a stock too small for what only it can feed (allocate.js stockShort; every real-input tier has its Scrap twin,
      // so this is not expected here)
      const why = (r, name) => (r.foodShort ? [name + ': there is not enough food to eat for the fights that give it, and nothing makes more'] : r.stockShort ? [name + ': the stock of ' + r.stockShort.join(', ') + ' is too small and nothing makes more'] : explain(name));
      // (the ray names the requirements it prices, not every one that cannot be met: each round drops those it names
      // and solves again, until the rest can be met or a round drops nothing)
      for (let round = 0; a.infeasible && round < 64; round++) {
        let dropped = 0;
        for (const name of a.infeasible) {
          infeasible.set(name, why(a, name));
          // (a log row only unfed tracks give, allocate.js liveTracks: left unserved, as an entry no candidate drops is)
          if (name === 'luck') { if (need.luck > 0) dropped++; need.luck = 0; }
          else if (name === 'gold') { if (need.gold > 0) dropped++; need.gold = 0; }
          else if (need.log && name in need.log) { delete need.log[name]; if (lr && lr.need) delete lr.need[name]; dropped++; }
          else if (name in need.xp) { delete need.xp[name]; dropped++; }
        }
        if (!dropped) break;
        a = solve();
      }
      // the bank's materials cover everything asked for with crafts alone (no hour is needed: the programme has no
      // positive finish): those crafts are made now and the split is chosen again
      if (a.error && String(a.error).startsWith('no positive finish') && xpcCols && xpCraftInstant(need.xp)) { xpcAgain = true; return true; }
      // Barter credits held or rolled (withPanels): this was one of the programmes. The held one is solved first,
      // then the rolled one on the same state; a rolled one that cannot be met while its windows buy with pooled gold
      // is solved again with windows that only sell. The shortest is the plan; a tie keeps the windows that buy over
      // the ones that only sell, and rolling over holding (a programme that had to drop a requirement, or cannot be
      // solved, is no plan: it counts as endless).
      if (!hold && panelNow && panelCmpOk) {
        const f = !a.error && !a.infeasible && !infeasible.size && a.finish != null ? a.finish : Infinity;
        const buys = panelMode === 'roll' && barterGold && panelNow.v.gold < 0;
        if (panelCmp) {
          const was = panelCmp.stage, F = panelCmp.f;
          F[was] = f;
          const next = was === 'hold' ? 'roll' : was === 'roll' && f === Infinity && buys ? 'sell' : null;
          if (next) { panelCmp.stage = next; return plan(tracks, false); }
          let mode = 'roll';
          if (F.sell != null && F.sell < (F.roll != null ? F.roll : Infinity)) mode = 'sell';
          if (F.hold != null && F.hold < (F[mode] != null ? F[mode] : Infinity) * (1 - 1e-9)) mode = 'hold';
          panelPick = { key: panelCmp.key, mode, f: F };
          panelCmp = null;
          // (another mode than the one just solved is solved again as the plan; rolled with credits in hand: they
          // are rolled first)
          if (mode !== was || (mode !== 'hold' && st.barterCredits >= 10)) return plan(tracks, false);
        } else if (buys && f === Infinity && !(panelPick && panelPick.f && panelPick.f.sell != null)) {
          panelCmp = { key: st.skills.barter.level + '|' + goalDone.size, stage: 'sell', f: { ...(panelPick && panelPick.f), roll: Infinity } };
          panelPick = null;
          return plan(tracks, false);
        }
      }
      if (a.error) { block('error: ' + a.error); return false; }
      if (a.infeasible) { for (const n of a.infeasible) infeasible.set(n, why(a, n)); shares = {}; }
      else {
        shares = a.shares;
        lpFinish = a.finish; lpRes = a; lpBefore = { shares: lastShares, prices: lastPrices, lp: lastLp, active: lastActive };
        donateRate = split ? (a.production && a.production[DONATE_COL]) || 0 : null;
        eatRate = null;
        if (FOOD_ON && a.production) for (const j in a.production) if (j.startsWith('eat:') && a.production[j] > 0) (eatRate || (eatRate = {}))[j.slice(4)] = a.production[j];
        xpcRate = null; lpFinishNow = a.finish;
        if (a.production && xpcCols) for (const j in a.production) if (j.startsWith(XPC) && a.production[j] > 0 && xpcCols[j]) (xpcRate || (xpcRate = {}))[j] = { perHour: a.production[j], col: xpcCols[j] };
        // (the first split's report keeps the account as it stands: its crafts are in the programme)
        if (xpcRate && !lpLog && xpCraftNow()) xpcLumped = true;
        if (!quest) { lastPrices = a.poolPrices || null; lastLp = a.prices ? { prices: a.prices, finish: a.finish } : null; }
        if (a.taskQueue) { lpQueue = a.taskQueue; lpQueue.finish = a.finish; }
        if (a.queue) { planned = a.production; converged = a.converged; }
      }
    }
    // the reroll credits the split earns and spends per hour (taskQueue.js): an LP split's are the queue's; a farm's,
    // train's or quest's single track rerolls nothing and earns its skilling tasks' credits
    if (QC && !keep) {
      if (lpQueue) creditRate = lpQueue.creditsEarnedPerHour - lpQueue.rerollCreditsPerHour;
      else {
        const sp = queueSpec(active);
        creditRate = 0;
        for (const id in shares) if (sp.typeOf[id]) creditRate += shares[id] * sp.rowsPerHour[id] * creditPerTask(sp, id);
      }
      lpQueue = null;
    }
    if (!quest) { lastShares = shares; lastActive = active; } // a quest's segment is not where the work is (scroll trips, quest walks)
    // the chests this split makes: the queue's at it (Task 7h), whatever made the split (the LP, a farm or a train)
    let queueNow = null;
    if (spec) {
      const { q } = queueAt(spec, shares);
      queueNow = q;
      for (const t of TIERS) if (q.c[t] > 0) chestRate[t] = q.c[t];
    }
    if (!keep) { planKey = key; planGoals = goalDone.size; planQueue = queueSig(spec, queueNow); }
    xpRate = {}; goldRate = 0; matRate = {}; matUse = {}; skillTaskRate = {};
    let usesRaw = false, usesBrew = false, failDefault = false;
    const recipes = ctx.measured && ctx.measured.recipes;
    const tripOf = {};
    if (spec && spec.potTrips) for (const t of spec.tiers) tripOf[spec.potTrips[t]] = potTripOf(spec, t);
    for (const id in shares) {
      const s = shares[id], t = active[id] || tripOf[id];
      if (!(s > 0) || !t || !t.known) continue;
      // raws and products per hour under the split (Task 7i)
      if (t.src && t.src.makes) for (const pl in t.src.makes) matRate[pl] = (matRate[pl] || 0) + s * t.src.makes[pl];
      if (t.src && t.src.uses) {
        if (t.src.skill === 'brew') usesBrew = true;
        if (t.src.inputDefault) failDefault = true;
        if (t.src.activityId && !(recipes && recipes[t.src.skill + ':' + t.src.activityId])) info(stockNote(t.src.skill, t.src.activityId));
        usesRaw = true;
        for (const pl in t.src.uses) { matRate[pl] = (matRate[pl] || 0) - s * t.src.uses[pl]; matUse[pl] = (matUse[pl] || 0) + s * t.src.uses[pl]; poolsUsed.add(pl); }
      }
      // forced drains (teleport charges on task walks): they run the stock down but are no choice for the LP
      if (t.src && t.src.drain) for (const pl in t.src.drain) { matRate[pl] = (matRate[pl] || 0) - s * t.src.drain[pl]; matUse[pl] = (matUse[pl] || 0) + s * t.src.drain[pl]; }
      for (const k in t.xp) if (st.skills[k]) xpRate[k] = (xpRate[k] || 0) + s * t.xp[k];
      // skill credits: a task of a skill adds to its pool (Slay: slay tasks, SKILL_POOL_NOTE), a Discovery potion one more
      if (t.src) {
        const pool = t.src.kind === 'skill' && t.src.tasksPerHour > 0 ? t.src.skill : t.src.kind === 'fight' && t.src.slayTasksPerHour > 0 ? 'slay' : null;
        if (pool) skillTaskRate[pool] = (skillTaskRate[pool] || 0) + s * (pool === 'slay' ? t.src.slayTasksPerHour : t.src.tasksPerHour) * (SKILL_CREDITS.PER_TASK + ((t.src.discovery && t.src.discovery.bonus) || 0));
      }
      if (hasLuck && t.luckXp > 0) xpRate.luck = (xpRate.luck || 0) + s * t.luckXp;
      goldRate += s * (t.gold || 0);
    }
    // the crafts for XP alone (craftCols' XP columns): their materials drawn and their XP paid, at the split's rate
    // (a fresh split records what its tracks make of the columns' pools; a held one scales by it: xpcHeld)
    if (xpcRate && !keep) xpcArr = xpcArrival(active, shares);
    const xpcNow = xpcRate && keep ? xpcHeld(xpcArrival(active, shares)) : null;
    if (xpcRate) for (const j in xpcRate) {
      const { col } = xpcRate[j], perHour = xpcNow ? xpcNow[j] : xpcRate[j].perHour;
      for (const pl in col.uses) { matRate[pl] = (matRate[pl] || 0) - perHour * col.uses[pl]; matUse[pl] = (matUse[pl] || 0) + perHour * col.uses[pl]; poolsUsed.add(pl); }
      for (const k in col.xp) if (st.skills[k] && !capped.has(k)) xpRate[k] = (xpRate[k] || 0) + perHour * col.xp[k];
      info(XP_CRAFT_NOTE); info(CRAFT_XP_BONUS_NOTE);
    }
    // the food the split eats (FOOD_ON: the eat columns' units per hour)
    if (eatRate) for (const pl in eatRate) { matRate[pl] = (matRate[pl] || 0) - eatRate[pl]; matUse[pl] = (matUse[pl] || 0) + eatRate[pl]; poolsUsed.add(pl); }
    // Barter panels (barter.js, odds by UNIFORM_NOTE): each Barter task pays 2 reroll credits, 10 roll a panel; each
    // panel sells spare bank items on its sell rows (panelSellValue) for gold and pays its XP when its charges run out
    panelRate = null;
    panelRate = panelValue(shares, active); // (its XP, gold and units are in the tracks: withPanels)
    // banking: the panel XP the split counts arrives with the burst, not now
    if (panelBank) for (const id in shares) { const t = active[id]; if (shares[id] > 0 && t && t.panelBankXp > 0 && xpRate.barter) xpRate.barter = Math.max(0, xpRate.barter - shares[id] * t.panelBankXp); }

    // the gold held (the pool Barter draws on): what the gold-paying tracks earn, less what is donated
    donGold = !donating ? 0 : donateRate === null ? goldRate : donateRate;
    goldPooled = barterGold && (matUse[GOLD_POOL] > 0 || (donating && donateRate !== null));
    if (goldPooled) matRate[GOLD_POOL] = (matRate[GOLD_POOL] || 0) + goldRate - donGold;
    else if (donating && barterGold && st.gold - reserveGold > 0) {
      // no gold use in this split: the gold held is donated now, as at the start
      const g = st.gold - reserveGold;
      push('donate', { gold: g, xp: gainLump('alms', g * (1 + almsBonus)) });
      st.gold = reserveGold; syncGold();
    }
    if (usesRaw) {
      if (failDefault) info(FAILED_INPUT_NOTE);
      info(PRODUCT_NOTE);
      if (usesBrew) info(POOLED_NOTE);
    }
    // chests opened pay Discover XP (scrolls.chestCompletionXP), while Discover is under the cap
    if (st.skills.discover && !capped.has('discover')) for (const t in chestRate) xpRate.discover = (xpRate.discover || 0) + chestRate[t] * chestCompletionXP(+t);
    if (opts.onSplit) opts.onSplit(st.t, shares, Object.fromEntries(Object.entries(chestRate).map(([t, v]) => [chestCol(+t), v])),
      { planned, converged, queue: spec ? { tracks: active, B: spec.B, r: spec.r, tau: spec.tau, ...(spec.potTrips ? { potTau: spec.potTau, potion: spec.tripPotion } : {}) } : null, finish: lpFinish, tracks: active, ...(keep ? { kept: true } : {}) });
    almsXpRate = donating && !capped.has('alms') ? donGold * (1 + almsBonus) : 0;
    if (almsXpRate > 0) xpRate.alms = (xpRate.alms || 0) + almsXpRate;
    // donated gold is Alms XP, and rolls as any (Ruling X)
    // (the gold still rolls with Alms at the cap, Ruling AT; rollRate: the XP per hour the actions pay, by skill)
    rollRate = {};
    drops = dropRates(st, p, m, shares, active, { notes: dropNotes, almsPerGold: donating && goldRate > 0 && donateRate === null ? 1 + almsBonus : 0, ...(donateRate > 0 ? { almsXp: donateRate * (1 + almsBonus) } : {}), chests: chestRate, xp: rollRate });
    for (const d of drops) if (d.group) groupOf(d).keys = d.keys;
    // unpriced log sections matter only when the log is a goal, and then they already block from the start
    for (const n of dropNotes) if (!isUnpriced(n)) info(n);
    dirty = hard = false;
    return true;
  }

  // --- policy and dailies ---
  // { id, wait } for the known track that drops `target` fastest (ties: the first id in sorted order), or null; a
  // monster rare's own fight track (Ruling Z) is a candidate too. A key the Thank You claims roll (Alms XP's) that no
  // track drops is waited for on the first known track (claimRolled): wait is true then, and the farm's timeline
  // entries carry wait: true (the time is spent there only to let the claims come; the track itself drops nothing).
  function farmTrack(tr, target) {
    tr = withFights(tr, [target]);
    let best = null, bestRate = 0;
    const opt = { almsPerGold: almsPerGold() };
    for (const id of Object.keys(tr).sort()) {
      if (!tr[id].known || !fed(tr[id])) continue;
      const hit = soloDrops(id, tr, opt.almsPerGold).find(x => x.key === target || (x.group && x.keys.includes(target)));
      if (hit && hit.perHour > bestRate) { best = id; bestRate = hit.perHour; }
    }
    if (best) {
      // a processing skill's track: the chain's split instead (Ruling AM), over the target's own row (Ruling AO), or
      // the single best track when no chain track drops the target
      const src = tr[best].src, ch = src && src.kind === 'skill' && PROCESS_PAIRS[src.skill] ? chainSplit(tr, src.skill, 0, target, opt.almsPerGold) : null;
      return ch ? { id: ch.id, shares: ch.shares, wait: false } : { id: best, wait: false };
    }
    const first = claimRolled(target) ? Object.keys(tr).sort().find(id => tr[id].known && fed(tr[id])) : null;
    return first ? { id: first, wait: true } : null;
  }
  // Ruling AM (Task 7i fix 1, M2): a train or farm detour on a processing skill s with a gathering pair gives its time to
  // the LP over s's tier tracks (real input and Scrap) and its gathering skill's, at the stock now (materialAux): so a
  // chain that feeds the real input (Mine + Smith) is kept, which no single track can be. A train's requirement is s's
  // XP (`need`). A farm (Ruling AO, Task 7i fix 2, N1) passes its `target` instead: its requirement is the target's log
  // row (Λ to its crossing, as logNeeds and autoPick count it, with each chain track's rate of it full time, soloDrops
  // at almsPerGold `apg`), so the chain drops the target as fast as the chain can; null when no chain track drops it
  // (the caller keeps its single best track). The target's row replaces the XP to the next level that fix 1 used, not
  // added to it: with both, the XP row binds near a level-up and moves time to a tier that does not roll the target
  // (the N1 fixture ends at 8.05 h instead of 7.01 h). { id, shares } (id: the one track with time, or 'chain:<s>' when
  // several have), or null (s not paired, nothing needed, or no split).
  function chainSplit(tr, s, need, target, apg) {
    const g = PROCESS_PAIRS[s];
    if (!g || (target == null && !(need > 0))) return null;
    const sub = {};
    for (const id in tr) if (tr[id].known && (isSkillTrackOf(id, s) || isSkillTrackOf(id, g))) sub[id] = tr[id];
    const req = target == null ? { xp: { [s]: need } } : {};
    let lr;
    if (target != null) {
      lr = {};
      let row = null, rowNeed = 0;
      for (const id of Object.keys(sub).sort()) {
        const d = soloDrops(id, tr, apg).find(x => x.key === target || (x.group && x.keys.includes(target)));
        if (!d || !(d.perHour > 0) || d.perHour === Infinity) continue;
        if (row == null) {
          row = d.key;
          if (d.group) {
            // the target is the j-th missing item of its group (counting from the group's next), as autoPick
            const gr = groups[d.key] || { lam: 0, n: 0 };
            let j = 0;
            for (const k of d.keys) if (!got.has(k)) { j++; if (k === target) break; }
            rowNeed = hitsFor(gr.n + j) - gr.lam;
          } else rowNeed = thrOf(d.key) - (lam[d.key] || 0);
        }
        if (d.key === row) lr[id] = { [row]: d.perHour };
      }
      if (row == null) return null;
      req.log = { [row]: rowNeed };
    }
    const bk = (target != null ? 'farm:' : 'chain:') + s;
    // a farm's or train's chain is a short stretch of the game: it rerolls on what its tasks and claims earn, not on
    // the credits held (those are the whole remaining game's, spent by the whole-game split)
    const a = allocate(sub, req, bases.get(bk), lr, materialAux(sub) || undefined, QC ? { queueNoStock: true } : undefined);
    if (a.basis) bases.set(bk, a.basis);
    if (a.error || a.infeasible || !(a.finish > 0)) return null;
    const on = Object.keys(a.shares).filter(id => a.shares[id] > 0);
    return on.length ? { id: on.length === 1 ? on[0] : 'chain:' + s, shares: a.shares } : null;
  }
  // a train's time: the chain's split for a paired processing skill (to the train's level, its goal or the cap,
  // whichever ends it first: trainDone), else the one best track (trainTrack). { id, shares? } or null.
  function trainPick(tr, t) {
    if (PROCESS_PAIRS[t.target] && !capped.has(t.target)) {
      const L = Math.min(t.level, capCount(t.target));
      let T = tbl[L] != null ? tbl[L] : XP_CAP;
      if (goals[t.target] != null) T = Math.min(T, goals[t.target]);
      const ch = chainSplit(tr, t.target, Math.min(T, XP_CAP) - st.skills[t.target].xp);
      if (ch) return ch;
    }
    const id = trainTrack(tr, t.target);
    return id ? { id } : null;
  }
  // Alms XP per gold earned at this state (dropRates' almsPerGold): donated gold, while Alms is under the cap
  // (at the cap too: the XP still rolls, Ruling AT)
  const almsPerGold = () => (donating ? 1 + xpBonusAt(st, p, m, 'alms') : 0);
  // the Alms XP of one Thank You claim at this state (0 with no Alms skill), and whether the claims roll key k
  const claimNow = () => (st.skills.alms ? claimXp(donating ? xpBonusAt(st, p, m, 'alms') : 0) : 0);
  const claimRolled = k => almsDiv.has(k) && claimNow() > 0;
  // XP per hour in `skill` that track t gives (Alms: its gold, donated)
  const skillRate = (t, skill) => (skill === 'luck' ? (hasLuck ? t.luckXp : 0) : skill === 'alms' ? t.gold : t.xp && t.xp[skill]) || 0;
  // the known track with the most XP per hour in `skill` (ties: the first id in sorted order), or null
  function trainTrack(tr, skill) {
    let best = null, bestRate = 0;
    for (const id of Object.keys(tr).sort()) {
      if (!tr[id].known || !fed(tr[id])) continue;
      const r = skillRate(tr[id], skill);
      if (r > bestRate) { best = id; bestRate = r; }
    }
    return best;
  }
  // a timeline entry for the running farm detour (the auto-farm's carry auto: true)
  // (a wait on the claims, farmTrack, wait: true)
  const farmEntry = extra => push('detour', { id: farm.id, kind: 'farm', target: farm.target, ...extra, ...(farm.auto ? { auto: true } : {}), ...(farm.wait ? { wait: true } : {}) });
  // The backstop auto-farm's next entry among `left` (the gated entries still missing, none of them served by the split:
  // in practice entries certain at once and the claims-only ones), or null when no known track drops any:
  // the fewest expected hours to its ownership event at the current rates, on its best track (the most drops of it per
  // hour; ties: the first id in sorted order, as farmTrack). A single item needs Λ = thrOf; the j-th missing item of a
  // missing-only group (counting from the group's next) needs the group's Λ to reach n + j hits; an entry
  // certain once its track has time (instant) needs none. Ties between entries: the first key in sorted order.
  // A monster rare is offered on its own fight track too (Ruling Z). Returns { key, id, hours, wait, tracks } (tracks: the
  // regular tracks at this state, for plan to reuse; wait: a claims-only key, waited for on its track) or null.
  function autoPick(left) {
    const base = rates(), tr = withFights(base, left), best = new Map();
    // a key the claims roll: the hours to its crossing with the claims' jumps too (crossAt)
    const L = claimNow();
    const hoursTo = (key, perHour, need) => {
      if (perHour === Infinity) return 0;
      const div = L > 0 ? almsDiv.get(key) : 0;
      return div ? crossAt(Math.max(0, need), perHour, L / div).d : Math.max(0, need) / perHour;
    };
    const offer = (key, id, perHour, need) => {
      const b = best.get(key), hours = hoursTo(key, perHour, need);
      if (!b || hours < b.hours) best.set(key, { id, perHour, hours });
    };
    const opt = { almsPerGold: almsPerGold() };
    for (const id of Object.keys(tr).sort()) {
      if (!tr[id].known || !fed(tr[id])) continue;
      for (const d of soloDrops(id, tr, opt.almsPerGold)) {
        if (!(d.perHour > 0)) continue;
        if (d.instant) offer(d.key, id, Infinity, 0);
        else if (d.group) {
          const g = groups[d.key] || { lam: 0, n: 0 };
          let j = 0;
          for (const k of d.keys) if (!got.has(k)) offer(k, id, d.perHour, hitsFor(g.n + ++j) - g.lam);
        } else offer(d.key, id, d.perHour, thrOf(d.key) - (lam[d.key] || 0));
      }
    }
    // a key no track drops that the claims roll: waited for on the first known track
    const first = Object.keys(tr).sort().find(id => tr[id].known && fed(tr[id]));
    if (L > 0 && first) for (const key of left) if (!best.has(key) && almsDiv.has(key)) best.set(key, { id: first, perHour: 0, hours: hoursTo(key, 0, thrOf(key) - (lam[key] || 0)) });
    let pick = null;
    for (const key of left) { const b = best.get(key); if (b && (!pick || b.hours < pick.hours)) pick = { key, id: b.id, hours: b.hours, wait: b.perHour === 0, tracks: base }; }
    return pick;
  }
  // a detour coming due ends the running one
  function replaceActive() {
    if (farm) { farmEntry({ end: true, replaced: true }); farm = null; }
    if (train) endTrain({ replaced: true });
  }
  function startTrain(d) {
    const s = d.target, entry = extra => push('detour', { id: d.id, kind: 'train', target: s, level: d.level, ...extra });
    if (!st.skills[s]) { block('train ' + s + ': not a skill on the account'); entry({ skipped: true }); return; }
    if (!Number.isInteger(d.level)) { block('train ' + s + ': level ' + d.level + ' is not a whole number'); entry({ skipped: true }); return; }
    if (s === 'alms' && !donating) { block('train alms: Alms XP comes from donated gold, donated only when Alms is a goal or the log is required'); entry({ skipped: true }); return; }
    const tr = { id: d.id, target: s, level: d.level, track: null };
    if (trainDone(tr)) { entry({ skipped: true }); return; }
    const best = trainPick(rates(), tr);
    if (!best) { block('train ' + s + ': no known track trains it'); entry({ skipped: true }); return; }
    replaceActive();
    train = { ...tr, track: best.id };
    entry({ track: best.id });
  }
  function applyDue() {
    while (phaseIdx < phases.length && phases[phaseIdx].at <= st.t + EPS) {
      if (sharedBase !== null && sharedCost({ ...baseLevers, ...phases[phaseIdx].levers }) > sharedPool() + 1e-9) {
        if (!phaseWait) push('leversWait', { levers: phases[phaseIdx].levers, cost: sharedCost({ ...baseLevers, ...phases[phaseIdx].levers }), credits: sharedPool() });
        phaseWait = true;
        break;
      }
      phaseWait = false;
      rctx = phases[phaseIdx].ctx;
      push('levers', { levers: phases[phaseIdx].levers });
      phaseIdx++; dirty = hard = true;
    }
    while (detourIdx < detours.length && detours[detourIdx].at <= st.t + EPS) {
      const d = detours[detourIdx++];
      dirty = hard = true;
      if (d.kind === 'quest') { questDetour(d); continue; }
      if (d.kind === 'train') { startTrain(d); continue; }
      if (d.kind !== 'farm') { block('detour ' + d.id + ': unknown kind ' + d.kind); continue; }
      if (st.own[d.target] >= 0.5) { push('detour', { id: d.id, kind: 'farm', target: d.target, skipped: true }); continue; }
      const best = farmTrack(rates(), d.target);
      if (!best) { block('farm ' + d.target + ': no known track drops it'); push('detour', { id: d.id, kind: 'farm', target: d.target, skipped: true }); continue; }
      replaceActive();
      farm = { id: d.id, target: d.target, track: best.id, ...(best.wait ? { wait: true } : {}) };
      farmEntry({ track: best.id });
    }
  }
  // --- quests (quests.js) ---
  // the running segment's track among the split's candidates: the walk (Vigor XP, no drops) or a monster's own fight
  // (the delve and fortify tracks are there already)
  function withQuestSeg(act) {
    const g = quest.segs[quest.i];
    if (g.id === QUEST_WALK) return { ...act, [QUEST_WALK]: walkTrack(g.px, g.hours) };
    if (g.id.startsWith('fight:') && !act[g.id]) return { ...act, [g.id]: fightTrack(st, p, m, rctx, g.id.slice(6)) };
    return act;
  }
  // where the work is, for a quest's walk (as tripTau's work nodes): where the last split's tracks with time work, else
  // the player's node now, else where any known track works
  function questWork(act) {
    const work = ids => { const out = []; for (const id of ids) { const n = nodesOf(act[id]); if (n) out.push(...n); } return out; };
    const onMap = W => W.some(id => m.nodesById && m.nodesById[id]);
    let W = lastShares ? work(Object.keys(lastShares).filter(id => lastShares[id] > 0 && act[id]).sort()) : [];
    if (!onMap(W) && p.currentNodeId) W = [p.currentNodeId];
    if (!onMap(W)) W = work(Object.keys(act).sort());
    return W;
  }
  let questEnvMemo = null;
  function questEnv() {
    if (questEnvMemo && questEnvMemo.t === st.t && questEnvMemo.rev === st.ownRev) return questEnvMemo.env;
    const tr = rates();
    const env = {
      work: questWork(tr),
      speed: m.valuation ? m.valuation.moveSpeed(toPlayer(st, p)) : 0,
      track: id => (id.startsWith('fight:') ? fightTrack(st, p, m, rctx, id.slice(6)) : tr[id]),
    };
    questEnvMemo = { t: st.t, rev: st.ownRev, env };
    return env;
  }
  // quest q's segments now, or null with the reason recorded (questWhy)
  function questPlan(q) {
    const miss = questMissing(m, q, st, QS.done);
    if (miss.length) { questWhy.set(q.id, 'quest ' + q.id + ': needs ' + miss.join(', ')); return null; }
    if (!(q.id in QS.step) && Object.keys(QS.step).length >= MAX_ACTIVE_QUESTS) { questWhy.set(q.id, 'quest ' + q.id + ': ' + MAX_ACTIVE_QUESTS + ' quests already begun can\'t be finished'); return null; }
    const from = QS.step[q.id] || 0;
    if (from >= q.steps.length) return { segs: [], hours: 0, px: 0 };
    const r = questSegments(m, q, from, questEnv());
    if (r.missing) { questWhy.set(q.id, r.missing); return null; }
    return r;
  }
  // movement potions on the quest's walk (movePotions.js): each unit walked on the option that saves the most time net of
  // its pools' prices in the last split, while the stock lasts; the stock is used when the walk starts
  function potionOnWalk(r) {
    const g = r.segs[0];
    if (!g || g.id !== QUEST_WALK || !(g.px > 0) || !m.valuation) return null;
    const w = potionWalk({ px: g.px, ...walkPotionEnv(toPlayer(st, p)) });
    if (!w || !w.stretches.length) return null;
    info(WALK_PRICE_NOTE);
    for (const pl in w.uses) st.stock[pl] = Math.max(0, (st.stock[pl] || 0) - w.uses[pl]);
    r.hours += w.hours - g.hours;
    r.segs[0] = { ...g, hours: w.hours, potions: w.stretches };
    return w;
  }
  function questStart(q, r, detour) {
    if (!(q.id in QS.step)) QS.step[q.id] = 0;
    const pw = potionOnWalk(r);
    if (pw) push('potions', { quest: q.id, uses: pw.uses, stretches: pw.stretches });
    push('questStart', { id: q.id, ...(detour ? { detour } : {}), from: QS.step[q.id], hours: r.hours, px: r.px, segs: r.segs.map(g => g.id) });
    info(QUEST_NOTES.passing);
    for (const g of r.segs) { if (g.id.startsWith('fight:')) info(QUEST_NOTES.kill); else if (g.id !== QUEST_WALK) info(QUEST_NOTES.raidWalk); }
    if (!r.segs.length) { questDone(q); return; }
    quest = { id: q.id, segs: r.segs, i: 0, end: st.t + r.segs[0].hours };
    dirty = hard = true;
  }
  // the next quest that can be done now: those begun first, then the game data's order
  function questNext() {
    const order = [...m.quests.filter(q => q.id in QS.step), ...m.quests.filter(q => !(q.id in QS.step))];
    for (const q of order) {
      if (QS.done.has(q.id)) continue;
      if (questHeld(q.id)) { questWhy.set(q.id, 'quest ' + q.id + ': held by the plan until ' + questAt[q.id] + ' h'); continue; }
      const r = questPlan(q);
      if (r) { questStart(q, r); if (quest) return; }
    }
  }
  function questDetour(d) {
    const q = m.quests.find(x => x.id === d.target), entry = extra => push('detour', { id: d.id, kind: 'quest', target: d.target, ...extra });
    if (!q) { block('quest ' + d.target + ': no such quest'); entry({ skipped: true }); return; }
    if (QS.done.has(q.id) || (quest && quest.id === q.id)) { entry({ skipped: true }); return; }
    if (quest) { block('quest ' + d.target + ': another quest is running'); entry({ skipped: true }); return; }
    const r = questPlan(q);
    if (!r) { block(questWhy.get(q.id)); entry({ skipped: true }); return; }
    entry({});
    questStart(q, r, d.id);
  }
  // the running segment is over: the next one, or the quest is done
  function questSegDone() {
    const g = quest.segs[quest.i];
    if (g.id !== QUEST_WALK) QS.step[quest.id]++; // a kill or raid step done (the walk's visits are in the walk)
    quest.i++;
    dirty = hard = true;
    if (quest.i < quest.segs.length) { quest.end = st.t + quest.segs[quest.i].hours; return; }
    const q = m.quests.find(x => x.id === quest.id);
    quest = null;
    questDone(q);
  }
  // quest XP: up to the cap, toward the goals; it rolls nothing (Ruling K: quest rewards don't roll)
  function gainQuestXp(s, x) {
    if (!(x > 0) || !st.skills[s]) return 0;
    const g = Math.min(x, XP_CAP - st.skills[s].xp);
    if (!(g > 0)) return 0;
    st.skills[s].xp += g;
    if (rec && certain[s] === undefined && trueGoals[s] != null && st.skills[s].xp >= trueGoals[s] * (1 - 1e-12)) certain[s] = st.t;
    return g;
  }
  // A quest's reward items: treasure chests are opened at once (their (t + 1) × 250 Discover XP, rolling as any XP, and
  // their loot's Λ: scrolls.chestYield per chest, the first chest of the tier an entry at Λ = 1 per chest); materials
  // go to their pool's stock (rates.poolOfItems: the recorded recipes; movement potions and Jars of Sweat their own
  // pools, rates.potionPool / JAR_POOL). Returns { chests, stock, left: the item ids
  // not modelled }.
  let questPools = null;
  // lamps received and not used yet (used after the next LP plan: questLamps); the quest being paid (for the timeline)
  const pendingLamps = [], heldLamps = [];
  let heldAt = -1; // goals met when the held lamps were last tried
  let questNow = null;
  // The XP a batch of lamps gives: a lamp xpMultiplier × the chosen skill's level (client: "N × skill level XP to chosen
  // skill"), a massive lamp also allSkillBonus × level to every other skill (the client does not say whose level:
  // the lower of that skill's and the chosen one's is taken, which is the smaller reading); a combat lamp xpFlat. Any
  // skill but Luck takes a lamp, a combat lamp one of COMBAT_LAMP_SKILLS (client lamp picker).
  function lampXp(L, s) {
    const lv = k => (st.skills[k] ? st.skills[k].level : 1), out = {};
    if (L.it.consumableType === 'combat_lamp') { out[s] = L.n * (L.it.xpFlat || 0); return out; }
    out[s] = L.n * (L.it.xpMultiplier || 0) * lv(s);
    if (L.it.allSkillBonus) for (const k in st.skills) if (k !== s) out[k] = L.n * L.it.allSkillBonus * Math.min(lv(k), lv(s));
    return out;
  }
  // The LP's finish with the needs now less `dx` XP (the last LP's programme: lpEval). Warm bases and the queue
  // classification are kept as they were, so this changes nothing the run does next.
  function lpFinishLess(dx) { return lpFinishWith(null, dx); }
  // the same with candidate tracks replaced by `repl` ({ id: track }, those in the programme)
  function lpFinishWith(repl, dx = {}) {
    const E0 = lpEval;
    if (!E0) return null;
    let E = E0;
    if (repl) { const cand = { ...E0.cand }; let n = 0; for (const id in repl) if (cand[id]) { cand[id] = repl[id]; n++; } if (!n) return null; E = { ...E0, cand }; }
    const need = { xp: {}, luck: 0, gold: 0 };
    for (const s in goals) {
      const left = goals[s] - st.skills[s].xp - Math.min(dx[s] || 0, XP_CAP - st.skills[s].xp);
      if (s === 'luck') need.luck = left;
      else if (s === 'alms') { if (E.split) need.xp.alms = left; else need.gold = left / (1 + almsBonus) - st.gold; }
      else need.xp[s] = left;
    }
    if (E.log) need.log = E.log;
    const savedCls = lastCls, savedBases = new Map(bases);
    let a;
    try {
      // a requirement no candidate supplies is dropped, as the plan drops it (its row stays infeasible either way)
      for (let k = 0; k < 4; k++) {
        a = E.aux ? queueSolve(E.cand, need, E.lr, E.aux, E.spec, E.mat) : allocate(E.cand, need, undefined, E.lr && E.lr.rates, E.mat || undefined);
        if (!a || !a.infeasible || !a.infeasible.length || (a.stockShort && a.stockShort.length)) break;
        for (const n of a.infeasible) { if (n === 'gold') need.gold = 0; else if (n === 'luck') need.luck = 0; else { delete need.xp[n]; if (need.log) { need.log = { ...need.log }; delete need.log[n]; } } }
      }
    }
    finally { lastCls = savedCls; bases.clear(); for (const [k, v] of savedBases) bases.set(k, v); }
    return a && !a.error && !a.infeasible && a.finish != null ? a.finish : null;
  }
  // Use the lamps received: each batch on the skill whose XP shortens the LP's finish the most (ties: the first skill
  // in sorted order); when none shortens it (the XP comes anyway with what the plan does for other needs) it is kept and
  // tried again each time a goal is met. Lamp XP rolls nothing
  // (Ruling K).
  function questLamps() {
    const COMBAT = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge'];
    while (pendingLamps.length) {
      const L = pendingLamps.shift();
      const cands = (L.it.consumableType === 'combat_lamp' ? COMBAT : Object.keys(st.skills).sort()).filter(s => s !== 'luck' && st.skills[s]);
      const base = lpFinishLess({});
      let best = null;
      if (base != null) for (const s of cands) {
        const f = lpFinishLess(lampXp(L, s));
        if (f != null && f < base - 1e-9 && (!best || f < best.f)) best = { s, f };
      }
      if (!best) { heldLamps.push(L); push('lamp', { item: L.itemId, n: L.n, kept: true }); continue; }
      const dx = lampXp(L, best.s), gained = {};
      for (const k in dx) { const g = gainQuestXp(k, dx[k]); if (g > 0) gained[k] = g; }
      push('lamp', { item: L.itemId, n: L.n, skill: best.s, xp: gained, hoursSaved: base - best.f });
      dirty = hard = true;
    }
    settle();
  }
  const questLeftItems = new Set(); // reward items not valued yet: one note at the end
  function questItems(list) {
    const out = { chests: null, stock: null, left: [] };
    for (const { itemId, quantity: n } of list) {
      const c = /^treasure_chest_t(\d+)$/.exec(itemId);
      if (c && n > 0) {
        const t = +c[1], L = chestLogOf(m), y = chestYield(L, t, e => ownedEntry(st, e) || e.keys.some(k => got.has(k)), st.chestBonus || 0);
        (out.chests || (out.chests = {}))[t] = ((out.chests && out.chests[t]) || 0) + n;
        if (st.skills.discover) gainLump('discover', n * chestCompletionXP(t), true);
        for (const e of y.singles) {
          if (got.has(e.key)) continue;
          lam[e.key] = (lam[e.key] || 0) + e.perUnit * n;
          if (rec && !recSkip.has(e.key)) rec.add(rec.source(e.key), e.perUnit * n, true);
        }
        for (const d of y.groups) {
          const g = groupOf(d);
          g.lam += d.perUnit * n;
          if (rec) {
            let q = recGroups.get(d.key);
            if (!q) recGroups.set(d.key, q = { src: rec.source(d.key), keys: d.keys.slice() });
            rec.add(q.src, d.perUnit * n, true);
          }
        }
        continue;
      }
      const it = m.items && m.items[itemId];
      if (it && (it.consumableType === 'lamp' || it.consumableType === 'combat_lamp') && n > 0) { pendingLamps.push({ itemId, n, it, quest: questNow }); continue; }
      if (itemId === 'scrap_coins') { info(QUEST_NOTES.scrapCoins); continue; }
      // teleport crystals: their charges (chargesPerUse each, 5 in items.json) go to the tier's charge pool
      // ('teleport:t<k>', the walking model's; spent on task walks, not on quest legs: the client fires a charge on
      // "your next task" only)
      if (it && it.consumableType === 'teleport' && it.teleportTier > 0 && n > 0) {
        const pl = 'teleport:t' + it.teleportTier, c = n * (it.chargesPerUse || 0);
        if (c > 0) { st.stock[pl] = (st.stock[pl] || 0) + c; (out.stock || (out.stock = {}))[pl] = ((out.stock && out.stock[pl]) || 0) + c; }
        continue;
      }
      if (!questPools) questPools = poolOfItems(ctx);
      // potions and Jars of Sweat have their own pools (rates.potionPoolOf: a spirit potion its Brew tier's product
      // pool; the walk, Fortress and fight potion tracks draw on them)
      const pl = potionKind(itemId) ? potionPoolOf(itemId, ctx) : itemId === 'jar_of_sweat' ? JAR_POOL : questPools[itemId];
      if (pl && n > 0) { st.stock[pl] = (st.stock[pl] || 0) + n; (out.stock || (out.stock = {}))[pl] = ((out.stock && out.stock[pl]) || 0) + n; continue; }
      out.left.push(itemId);
    }
    return out;
  }
  // the rewards are claimed at once: XP (with the Alms quest bonus), gold, unlocks, the log entries
  function questDone(q) {
    QS.step[q.id] = q.steps.length;
    delete QS.step[q.id];
    QS.done.add(q.id);
    questWhy.delete(q.id);
    questNow = q.id;
    const rw = questRewards(q, st.skills.alms ? st.skills.alms.level : 0), xp = {};
    for (const s in rw.xp) { const g = gainQuestXp(s, rw.xp[s]); if (g > 0) xp[s] = g; }
    if (Object.keys(rw.xp).length) info(QUEST_NOTES.bonus);
    const items = questItems(rw.items);
    for (const id of items.left) questLeftItems.add(id);
    if (QC) st.rerollCredits += rw.rerollCredits || 0;
    const detail = { id: q.id, xp, gold: rw.gold, rerollCredits: rw.rerollCredits, ...(items.chests ? { chests: items.chests } : {}), ...(items.stock ? { stock: items.stock } : {}) };
    if (rw.gold > 0) {
      if (donating) detail.donatedXp = gainLump('alms', rw.gold * (1 + xpBonusAt(st, p, m, 'alms')));
      else st.gold += rw.gold;
    }
    push('questDone', detail);
    logEntry('quest', questKey(q.id));
    for (const id of rw.unlocks) {
      const k = unlockKey(m, id);
      if (!k) { info('unmodelled: quest unlock ' + id + ' (no unlock bucket in the game data)'); continue; }
      if (st.own[k] >= 0.5) continue;
      st.own[k] = 1; got.add(k); delete lam[k]; st.ownRev++;
      logEntry('own', k);
    }
    if (QS.done.size >= m.quests.length && !(st.own[QUEST_CAPE_KEY] >= 0.5)) {
      st.own[QUEST_CAPE_KEY] = 1; st.ownRev++;
      push('own', { key: QUEST_CAPE_KEY });
    }
    dirty = hard = true;
    settle();
  }

  let nextDay = 24;
  function daily() {
    const it = dailyItems(), detail = {};
    // with the task queue (QC) the split runs the stamped tasks itself (withStamps): nothing lands here
    if (it.stamp && hasLuck && !QC) {
      const tr = tracks || rates();
      let best = null;
      for (const id of Object.keys(tr).sort()) if (tr[id].known && fed(tr[id]) && tr[id].luckXp > 0 && (!best || tr[id].luckXp > tr[best].luckXp)) best = id; // ties: the first id
      const x = best && tr[best].src ? tr[best].src.taskLuckXp : null;
      if (best && x > 0) { detail.luckyStamp = { track: best, luckXp: gainLump('luck', x) }; dirty = hard = true; }
      else if (best) info('unmodelled: lucky stamp on ' + best + ' (no default task size)');
    }
    // with the task queue the seal and the writ save queue rows in the split (taskQueue dailyCols); they pay nothing here
    if (it.seal && !QC) info('unmodelled: bounty seal');
    if (it.writ && !QC) info("unmodelled: master's writ");
    st.daily = { luckyStamp: it.stamp, bountySeal: it.seal, mastersWrit: it.writ };
    push('daily', detail);
  }

  // the Thank You reward: claim j (from 0) at thanksAt(j)
  const THANKS_H = R.THANKS_REWARD_COOLDOWN_MS / 3600e3;
  const thanksIn = ctx.thanksInHours;
  const thanks0 = typeof thanksIn === 'number' && isFinite(thanksIn) ? Math.max(0, thanksIn) : THANKS_H;
  const thanksAt = j => thanks0 + j * THANKS_H;
  let thanksIdx = 0;
  const eachClaim = !!opts.thanksEachClaim;
  // the Alms XP one claim gives at Alms XP bonus b (no cap; the cap is a threshold)
  const almsDonating = () => donating;
  const claimXp = b => R.THANKS_REWARD_ALMS_XP + (almsDonating() ? R.THANKS_REWARD_GOLD * (1 + b) : 0);
  // The first time (from now) at which Alms XP gained, r·τ + L·(claims in [0, τ]), reaches `need`, with claims at
  // c_1 = thanksAt(thanksIdx) − now, c_k = c_1 + (k − 1)·12. It is reached at τ iff for some k ≥ 0, τ ≥ c_k (c_0 = 0)
  // and τ ≥ τ_k = (need − kL)/r (no wait once kL ≥ need), so the crossing is min_k max(c_k, τ_k): c_k rises and τ_k
  // falls in k, so the minimum lies where they cross, k* = (need/r − c_1 + 12)/(12 + L/r), or at K = ⌈need/L⌉.
  // Returns { d, at }: `at` is the claim's absolute time when the crossing is that claim, else null.
  function crossAt(need, r, L) {
    const K = Math.ceil(need / L);
    const ck = k => (k === 0 ? 0 : thanksAt(thanksIdx + k - 1) - st.t);
    let best = { d: Math.max(0, ck(K)), at: thanksAt(thanksIdx + K - 1) };
    if (!(r > 0)) return best;
    const ks = (need / r - ck(1) + THANKS_H) / (THANKS_H + L / r);
    for (const k of [0, Math.floor(ks), Math.ceil(ks), K - 1]) {
      if (!(k >= 0 && k < K)) continue;
      const c = ck(k), tk = (need - k * L) / r;
      if (Math.max(c, tk) < best.d) best = tk >= c ? { d: tk, at: null } : { d: Math.max(0, c), at: thanksAt(thanksIdx + k - 1) };
    }
    return best;
  }
  // every claim due by t1, as one timeline entry; bBefore is the Alms XP bonus over the stretch (before the advance)
  function claimThanks(t1, bBefore) {
    const donate = almsDonating();
    const detail = { claims: 0, from: thanksAt(thanksIdx), almsXp: 0, gold: 0, rerollCredits: 0 };
    if (donate) detail.donatedXp = 0;
    let last = detail.from;
    for (let c; (c = thanksAt(thanksIdx)) <= t1 + EPS; thanksIdx++) {
      last = c;
      detail.claims++;
      detail.gold += R.THANKS_REWARD_GOLD;
      detail.rerollCredits += R.THANKS_REWARD_REROLL_CREDITS;
      if (QC) st.rerollCredits += R.THANKS_REWARD_REROLL_CREDITS;
      // the bonus at the claim, before its own XP moves any level: the stretch's, or the state's at a claim on t1
      const b = !donate ? 0 : c < t1 - EPS ? bBefore : xpBonusAt(st, p, m, 'alms');
      if (st.skills.alms) detail.almsXp += gainLump('alms', R.THANKS_REWARD_ALMS_XP);
      if (donate) detail.donatedXp += gainLump('alms', R.THANKS_REWARD_GOLD * (1 + b));
      else st.gold += R.THANKS_REWARD_GOLD;
    }
    timeline.push({ t: last, kind: 'thanks', detail });
  }

  // opts.firstSplit ("First split" above): the run's result at its first LP split
  // The split's panel inputs for the Automator (firstSplit's `panel`): panelPer's, with each item's need raised to
  // what this split itself draws down of its pool over its hours (the panel was priced before the split was known).
  function panelOut() {
    const o = panelNow.opt, info = {};
    for (const id in o.info) {
      const x = o.info[id], pl = o.poolOf[id], use = pl ? Math.max(0, -(matRate[pl] || 0) * lpRes.finish) : 0;
      info[id] = use > 0 ? { ...x, need: Math.max(x.need || 0, (x.craftNeed || 0) + use) } : x;
    }
    return { ...o, info, bank: panelBank ? { level: panelBank.Lb, xp: panelBank.xp, goal: goals.barter } : null, sellOnly: panelMode === 'sell',
      // the programmes solved for the choice ({ mode, hold, roll, sell }: each one's finish, those that were solved)
      pick: panelPick && panelPick.f ? { mode: panelPick.mode, ...panelPick.f } : null };
  }
  function firstSplit() {
    const real = lpLog.calls.get(lpRes.prices) || null;
    const out = {
      t: st.t, before: timeline.map(e => ({ kind: e.kind, ...(e.detail && e.detail.key ? { key: e.detail.key } : {}), ...(e.kind === 'barterPanels' ? { panels: e.detail } : {}) })),
      finish: lpRes.finish, prices: lpRes.prices, shares: lpRes.shares,
      // the requirements nothing could meet (dropped from the programme: plan)
      infeasible: [...infeasible.keys()],
      // the later credit's hours in that programme (allocate.js withLater), when one was set
      later: (real && real.raw.later) || null,
      lp: real && { tracks: real.tracks, need: real.need, logRates: real.logRates, aux: real.aux, production: real.raw.production || {} },
      // the stock the split was given (the gold held too, whatever it donates once it has planned)
      probes: null, stock: { ...st.stock, ...(real && real.aux && real.aux.stock) }, rerollCredits: st.rerollCredits, almsPerGold: donating ? 1 + almsBonus : 0, queue: null,
      // lever planning (opts.planLevers): the settings the split plays with their share of the queue's rows, the
      // account's own setting and what the pools can pay
      // the Barter panel's inputs at the split's prices (panelPer; null when the split had no prices for it: without
      // ctx.panelPrices), and the level the credits are banked for (BANK_NOTE), for the Automator's panel as rolled
      panel: panelNow && panelNow.opt && panelNow.opt.priced ? panelOut() : null,
      // what the split draws down of each pool over its hours (used less made, where that is positive), for the
      // next solve's panels (ctx.panelPrices.need)
      need: Object.fromEntries(Object.keys(matRate).filter(pl => matRate[pl] < 0).map(pl => [pl, -matRate[pl] * lpRes.finish])),
      // what the split leaves of each pool after its hours when its panels trade none of it (the stock it was given
      // and its net make or use, the panels' units taken back out): the stock the stage after starts from
      // (stages.js stagePrices), so that what a panel sells is weighed against what the stage after would pay
      left: (() => {
        const out = {}, pp = (panelRate && panelRate.pools) || {};
        for (const pl of new Set([...Object.keys(st.stock), ...Object.keys(matRate)])) {
          if (pl === GOLD_POOL) continue;
          const v = (st.stock[pl] || 0) + ((matRate[pl] || 0) - (pp[pl] || 0)) * lpRes.finish;
          if (v > 1e-9) out[pl] = v;
        }
        return out;
      })(),
      levers: LV && LV.last ? { current: settingOf(QC.weights || {}), settings: LV.last.settings.filter(x => x.share > 1e-9).map(x => ({ setting: x.setting, share: x.share })), budget: leverBudgetNow(), ...(LV.gain ? { finishNow: LV.gain.now, finishSolve: LV.gain.solve } : {}) } : null,
    };
    // (the spec of the programme that was solved: its fight tracks are in it)
    if (QC) { const q = queueSpec(real ? real.tracks : tracks); out.queue = { typeOf: q.typeOf, rowsPerHour: q.rowsPerHour, p: q.p, q: q.q, deadSkill: q.deadSkill, combat: [...q.combat], w: (lpLog.queueOf.get(lpRes.prices) || {}).w || null }; }
    const extra = real && typeof opts.firstSplit.tracks === 'function' ? opts.firstSplit.tracks(st, p, m, rctx) : null;
    if (extra) {
      lpLog.probe = []; lpLog.canned = real.raw;
      // as the split's own plan found them (the scroll trips' τ reads the last shares, the walk potions the last prices)
      // (and the Barter panels the split before's prices, the task walks its tasks)
      lastShares = lpBefore.shares; lastPrices = lpBefore.prices; lastLp = lpBefore.lp; lastActive = lpBefore.active;
      try { if (plan({ ...tracks, ...applyCaps(extra) })) out.probes = lpLog.probe; else out.probeError = blocking[blocking.length - 1] || 'the probe pass did not plan'; }
      catch (e) { out.probeError = String((e && e.message) || e); }
      lpLog.probe = null;
    }
    return { finishHours: null, partialFinishHours: null, timeline, unknown, blocking, excluded: [], steps, firstSplit: out };
  }

  // --- start: donate the gold you hold when Alms is a goal ---
  // the gold the held gem weapons' scraps cost is kept back (SCRAP_RESERVE_NOTE): later income is donated as it comes
  const scrapReserve = Math.min(st.gold, scraps.reduce((a, x) => a + x.cost, 0));
  if (scrapReserve > 0) info(SCRAP_RESERVE_NOTE);
  reserveGold = scrapReserve;
  // (not with opts.firstSplit: the split is the account's as it stands, its gold held; the gold requirement already
  // counts the gold held as given)
  if (!lpLog && donating && !barterGold && st.gold - scrapReserve > 0) {
    const b = m.skilling.xpBonus(toPlayer(st, p), 'alms'), g = st.gold - scrapReserve;
    push('donate', { gold: g, xp: gainLump('alms', g * (1 + b)) });
    st.gold = scrapReserve;
  }
  {
    const it = dailyItems();
    if (it.seal) info('unmodelled: bounty seal');
    if (it.writ) info("unmodelled: master's writ");
  }
  settle();

  let steps = 0, finishHours = null, reached = null;
  // a plan that handed back before solving (xpcAgain): the state it moved is settled and the split chosen again
  const planAgain = () => { if (!xpcAgain) return false; xpcAgain = false; settle(); dirty = hard = true; return true; };
  for (;;) {
    applyDue();
    syncGold();
    // (opts.firstSplit: no quest is started first, the split is the state's now)
    if (!quest && questAuto && dirty && !lpLog) questNext();
    // the skill goals are met: done once every gated log entry is owned (and no quest is running)
    const done = allMet(), left = done ? gateLeft() : null;
    if (done && !left.length && !quest) { finishHours = reached = st.t; break; }
    if (coarse) coarseHold = !!staleActive && !!lastShares && st.t < nextFresh;
    if (dirty && !plan(null, coarse ? coarseHold && !coarseSolve : !hard && !opts.replanAlways)) break;
    coarseSolve = false;
    if (planAgain()) continue;
    if (lpLog) return lpRes && lpRes.finish > 0 ? firstSplit() : { finishHours: null, partialFinishHours: null, timeline, unknown, blocking, excluded: [], steps };
    // the split's crafts for XP alone that the bank covered were made in plan (xpCraftNow): when their XP made a
    // level or met a goal, the split is chosen again for that state
    if (xpcLumped) { xpcLumped = false; settle(); if (dirty) continue; }
    if (heldLamps.length && goalDone.size !== heldAt) { heldAt = goalDone.size; pendingLamps.push(...heldLamps.splice(0)); }
    if (pendingLamps.length && lpEval) { heldAt = goalDone.size; questLamps(); if (dirty && !plan(null, false)) break; if (planAgain()) continue; }
    if (done) {
      // the split serves the entries a candidate track drops (Ruling AA); when it serves none of those left, the
      // backstop auto-farm takes the next one (a policy detour still running goes on first; the backstop picks again
      // when it ends)
      if (!farm && !train && !left.some(k => splitKeys.has(k))) {
        const pick = autoPick(left);
        if (!pick) { unreached = left; finishHours = reached = st.t; break; }
        farm = { id: 'auto:' + pick.key, target: pick.key, track: pick.id, auto: true, ...(pick.wait ? { wait: true } : {}) };
        farmEntry({ track: pick.id });
        if (!plan(pick.tracks)) break;
        if (planAgain()) continue;
      }
    }
    if (steps >= maxSteps) { block('error: step limit (' + maxSteps + ') reached at ' + st.t.toFixed(1) + ' h'); break; }

    // earliest event
    let dt = Infinity, hit = null;
    const consider = (d, h) => { if (d < dt) { dt = Math.max(0, d); hit = h; } };
    const nextT = {}; // each moving skill's next XP threshold
    // Alms XP per Thank You claim in this stretch (no claim in it moves an Alms level, so the bonus is the stretch's)
    // (almsMoves: the Alms total can still move; at the cap the claims' XP still rolls, Ruling AT)
    const almsMoves = !!st.skills.alms && !capped.has('alms'), almsRolls = !!st.skills.alms;
    const bNow = almsDonating() ? xpBonusAt(st, p, m, 'alms') : 0;
    const perClaim = !eachClaim && almsRolls ? claimXp(bNow) : 0;
    let claimsOnly = null; // Alms moved by claims alone: an event only if something else moves or Alms is all that's left
    for (const s of skills) {
      const r = xpRate[s] > 0 ? xpRate[s] : 0, L = s === 'alms' ? perClaim : 0;
      if (!(r > 0) && !(L > 0)) continue;
      const v = st.skills[s];
      let T = Infinity;
      if (v.level < capCount(s) && tbl[v.level + 1] != null) T = tbl[v.level + 1];
      if (!capes[s].skill) T = Math.min(T, SKILL_CAPE_XP);
      if (!capes[s].trim) T = Math.min(T, EXT.has(s) ? TRIM_EXT_XP : TRIM_XP);
      if (goals[s] != null && !goalDone.has(s)) T = Math.min(T, goals[s]);
      T = Math.min(T, XP_CAP);
      nextT[s] = T;
      if (!(T > v.xp)) continue;
      if (!(L > 0)) { consider((T - v.xp) / r, { s, T }); continue; }
      const c = crossAt(T - v.xp, r, L);
      if (r > 0) consider(c.d, { s, T, claims: true, at: c.at });
      else claimsOnly = { d: c.d, h: { s, T, claims: true, at: c.at } };
    }
    // The Thank You claims roll Alms XP's keys (Ruling X): perClaim / div more Λ at each claim, so such a key's
    // crossing is crossAt's (hit.rolled: its Λ is settled once the claims are rolled, after the drops)
    const dropKeys = new Set();
    for (const d of drops) {
      if (!(d.perHour > 0)) continue;
      if (d.instant) consider(0, { key: d.key });
      else if (d.group) { const g = groupOf(d); if (nextOf(g)) consider((hitsFor(g.n + 1) - g.lam) / d.perHour, { key: d.key }); }
      else if (!(st.own[d.key] >= 0.5)) {
        dropKeys.add(d.key);
        const div = perClaim > 0 ? almsDiv.get(d.key) : 0;
        const left = thrOf(d.key) - (lam[d.key] || 0);
        if (!div) consider(left / d.perHour, { key: d.key });
        else { const c = crossAt(left, d.perHour, perClaim / div); consider(c.d, { key: d.key, rolled: true, at: c.at }); }
      }
    }
    // a key the claims alone roll (the Alms pets with no gold donated): the earliest, an event as the claims alone are
    let claimKey = null;
    if (perClaim > 0) {
      for (const [k, div] of almsDiv) {
        if (got.has(k) || dropKeys.has(k)) continue;
        const c = crossAt(thrOf(k) - (lam[k] || 0), 0, perClaim / div);
        if (!claimKey || c.d < claimKey.d) claimKey = { d: c.d, h: { key: k, rolled: true, at: c.at } };
      }
    }
    // a pool the split draws down runs out (Task 7i): the LP keeps it ≥ 0 up to its own finish, but a stretch can run
    // past that (a farm or a train on a fed track, or a split kept to its next event); the split is then re-solved
    // without the stock. A net draw within round-off of 0 (the LP's pool row binding at 0 stock) is not a draw.
    for (const pl in matRate) if (matRate[pl] < -1e-9 * (matUse[pl] || 0) && st.stock[pl] > 0) consider(st.stock[pl] / -matRate[pl], { stock: pl });
    // a pool the Barter panels sell from is down to the 1 a sell keeps: the panels are priced again (panelValue)
    // banking: the burst falls when the banked panels' XP covers what Barter still needs
    if (panelRate && panelRate.bank && panelBank) {
      const per = panelBank.xp / 10, rem = goals.barter - st.skills.barter.xp - st.barterCredits * per, gain = (xpRate.barter || 0) + panelRate.credits * per;
      if (rem <= 0) consider(0, { burst: true }); else if (gain > 0) consider(rem / gain, { burst: true });
    }
    if (panelRate) for (const id in panelRate.gear) if (!gearGot[id]) consider(Math.max(0, (ONE - (gearHaz[id] || 0)) / panelRate.gear[id]), { gearBuy: id });
    if (panelRate) for (const pl in panelRate.pools) { const net = -(matRate[pl] || 0); if (panelRate.pools[pl] < 0 && net > 0 && st.stock[pl] > 1) consider((st.stock[pl] - 1) / net, { panel: pl }); }
    // the bank reaching an open craft's materials (Task FA part 2): it is made then (settle)
    for (const c of crafts) {
      const w = openCraft(c);
      if (!w) continue;
      let d = 0;
      for (const pl in w.pools) {
        const lack = w.pools[pl] - avail(pl);
        if (lack <= 0) continue;
        if (!(matRate[pl] > 0)) { d = Infinity; break; }
        d = Math.max(d, lack / matRate[pl]);
      }
      // d 0: the materials are there (with scraps) but the craft was not made (the scraps' gold is short): no event
      if (d > 0 && d < Infinity) consider(d, { craft: c.key, pools: w.pools });
    }
    const dailyEvent = items.stamp || items.seal || items.writ;
    if (dailyEvent) consider(nextDay - st.t, { day: true });
    if (phaseIdx < phases.length && !phaseWait) consider(phases[phaseIdx].at - st.t, { policy: true });
    if (detourIdx < detours.length) consider(detours[detourIdx].at - st.t, { policy: true });
    if (quest) consider(quest.end - st.t, { quest: true });
    // a quest the plan holds comes free: an event, so it can start then
    else if (questAuto) for (const id in questAt) if (questHeld(id) && !QS.done.has(id)) consider(questAt[id] - st.t, { questFree: id });
    // Thank You claims that move Alms: an event while anything else moves; alone, only while Alms is the one open goal
    // (then it is all that still moves; with another goal stuck the finish is null)
    const almsAlone = goals.alms != null && almsMoves && Object.keys(goals).every(s => s === 'alms' ? !goalDone.has(s) : goalDone.has(s));
    // a farm waiting on the claims (a key only they roll): they are what moves
    const waiting = !!farm && almsRolls && almsDiv.has(farm.target);
    if (claimsOnly && (dt < Infinity || almsAlone || waiting)) consider(claimsOnly.d, claimsOnly.h);
    if (claimKey && (dt < Infinity || almsAlone || waiting)) consider(claimKey.d, claimKey.h);
    // the reference: every claim its own event
    if (eachClaim && (dt < Infinity || almsAlone || waiting)) consider(thanksAt(thanksIdx) - st.t, { thanks: true, at: thanksAt(thanksIdx) });
    if (dt === Infinity) {
      for (const [name, reasons] of infeasible) if (!goalDone.has(name === 'gold' ? 'alms' : name)) reasons.forEach(block);
      if (blocking.every(b => excluded.includes(b))) block('stuck: no track makes progress on ' + Object.keys(goals).filter(s => !goalDone.has(s)).join(', '));
      break;
    }

    // advance (closed form); an event on a Thank You claim is at that claim's time exactly
    const t1 = hit.at != null ? hit.at : st.t + dt;
    dt = t1 - st.t;
    // with no daily item owned a reset does nothing, so it is not a timeline entry
    if (!dailyEvent && nextDay <= t1 + EPS) nextDay += 24 * Math.floor((t1 + EPS - nextDay) / 24 + 1);
    if (rec) recFlush();
    const t0 = st.t;
    st.t = t1;
    if (QC) st.rerollCredits = Math.max(0, st.rerollCredits + creditRate * dt);
    for (const k in skillTaskRate) st.skillCredits[k] = (st.skillCredits[k] || 0) + skillTaskRate[k] * dt;
    for (const s of skills) {
      if (xpRate[s] > 0) {
        const x0 = st.skills[s].xp, x1 = Math.min(XP_CAP, x0 + xpRate[s] * dt);
        st.skills[s].xp = x1;
        if (rec && certain[s] === undefined && trueGoals[s] != null && x1 >= trueGoals[s] * (1 - 1e-12)) certain[s] = Math.min(t1, t0 + Math.max(0, trueGoals[s] - x0) / xpRate[s]);
      }
      // the exposure of the XP-rolled entries is the XP the actions pay, at the cap too (Ruling AT)
      if (rec && rollRate[s] > 0) { rec.add(recX[s], rollRate[s] * dt); rec.add(recAny, rollRate[s] * dt); }
    }
    // the claims due by t1 (their Alms XP is in the hit when they cross a threshold); their rolls wait for the drops
    pendRoll = {};
    if (thanksAt(thanksIdx) <= t1 + EPS) claimThanks(t1, bNow);
    if (hit.s && !hit.claims) st.skills[hit.s].xp = Math.max(st.skills[hit.s].xp, hit.T);
    // skills that reach a threshold at the same time as the hit one (the split often finishes goals together) land on
    // it, not a rounding error below it (goals are met within 1e-12; levels and capes then agree with them); so does
    // Alms when the claims take it there
    for (const s in nextT) { const v = st.skills[s]; if (v.xp < nextT[s] && v.xp >= nextT[s] * (1 - 1e-12)) v.xp = nextT[s]; }
    if (!donating && !goldPooled) st.gold += goldRate * dt;
    if (panelRate) for (const id in panelRate.gear) gearHaz[id] = (gearHaz[id] || 0) + panelRate.gear[id] * dt;
    if (panelRate && panelRate.bank) st.barterCredits += panelRate.credits * dt;
    if (panelRate) { panelTot.panels += panelRate.panels * dt; panelTot.xp += (capped.has('barter') ? 0 : panelRate.xp) * dt; panelTot.gold += panelRate.gold * dt; }
    // the stock moves at the split's net rates; a pool that runs out lands on 0 (and anything within round-off of it:
    // stockAfter, which reports a real overdraw)
    for (const pl in matRate) {
      const { value, overdrawn } = stockAfter(st.stock[pl] || 0, matRate[pl], matUse[pl] || 0, dt);
      st.stock[pl] = hit.stock === pl && !overdrawn ? 0 : value;
      if (overdrawn) block(overdrawText(pl));
    }
    if (goldPooled) st.gold = st.stock[GOLD_POOL] || 0;
    if (hit.stock) { push('stock', { pool: hit.stock, empty: true }); dirty = hard = true; }
    if (hit.panel) dirty = true;
    if (hit.burst && panelBank) { panelBank = null; panelPick = { key: st.skills.barter.level + '|' + goalDone.size, mode: 'roll' }; burstPanels(); dirty = hard = true; }
    if (hit.gearBuy && gearOn && !gearGot[hit.gearBuy]) { gearGot[hit.gearBuy] = 1; p = gearPlayer(p0, m.items, STYLE_MAP, gearGot, ammoIds).player; push('gear', { items: [hit.gearBuy], barter: true }); dirty = hard = true; }
    const questDue = !!hit.quest;
    if (hit.questFree) dirty = true;
    // a craft's materials reached: each pool within round-off of its need lands on it
    if (hit.craft) for (const pl in hit.pools) { const q = hit.pools[pl]; if (st.stock[pl] < q && st.stock[pl] >= q * (1 - 1e-9)) st.stock[pl] = q; }
    for (const d of drops) {
      if (d.instant) {
        // certain once the track has time (dt is 0 while one is pending): owned now
        if (!(st.own[d.key] >= 0.5)) { lam[d.key] = Math.max(lam[d.key] || 0, thrOf(d.key)); if (rec) { recInstant.add(d.key); tCertain = Math.max(tCertain, t1); } }
        continue;
      }
      if (d.group) {
        const g = groupOf(d);
        if (rec) {
          let q = recGroups.get(d.key);
          if (!q) recGroups.set(d.key, q = { src: rec.source(d.key), keys: d.keys.slice() });
          rec.add(q.src, d.perHour * dt);
        }
        g.lam += d.perHour * dt;
        if (hit.key === d.key) g.lam = Math.max(g.lam, hitsFor(g.n + 1));
        continue;
      }
      if (st.own[d.key] >= 0.5) continue;
      lam[d.key] = (lam[d.key] || 0) + d.perHour * dt;
      if (hit.key === d.key && !hit.rolled) lam[d.key] = Math.max(lam[d.key], thrOf(d.key));
      if (rec && !recSkip.has(d.key)) {
        rec.add(rec.source(d.key), d.perHour * dt);
        const sib = recSib.get(d.key);
        if (sib) for (const [i, f] of sib) rec.add(i, d.perHour * dt * f);
      }
    }
    if (rec) rec.close(t0, t1);
    // the claims' rolls; a crossing the claims take part in lands on its threshold once they are in
    const rolls = pendRoll;
    pendRoll = null;
    for (const s in rolls) roll(s, rolls[s]);
    if (hit.rolled && !got.has(hit.key)) lam[hit.key] = Math.max(lam[hit.key] || 0, thrOf(hit.key));
    steps++;
    if (dailyEvent && nextDay <= st.t + EPS) { st.t = nextDay; daily(); st.t = t1; nextDay += 24; }
    if (questDue) questSegDone();
    settle();
  }

  // the Fortress log, priced entry by entry: what the best run at the final state still can't reach is unpriced
  let fortressNotes = [];
  if (logRequired && fortressPriced) {
    fortressNotes = fortressUnreached(m, st, rates().fortify);
    for (const n of fortressNotes) { if (!excluded.includes(n)) excluded.push(n); block(n); }
  }
  // gated entries no known track drops once everything else is done: unpriced at the final state, so they block and
  // are excluded like the unpriced sections (partialFinishHours is the finish of the rest). A Fortress entry is named
  // by its requirement above (fortressUnreached), or here when that names nothing. Coupling with
  // drops.fortressUnreached: both read the fortify track at this same final state (the auto-farm gave up here), and
  // an entry dropRates gives no rate on that run (a band with no hits per run, a Banner or Ledger the run doesn't
  // reach) is exactly one fortressUnreached names; so once it names anything, every unreached Fortress key is skipped
  // (pinned in sim-fortress.test.js). A change to either rule must keep the two in step.
  if (unreached.length) {
    const fk = fortressPriced ? fortressKeys(m) : new Set();
    for (const k of unreached) {
      if (fk.has(k) && fortressNotes.length) continue;
      // a monster rare whose own fight is unknown (a Slay level too low, no safe fight) says why
      const mon = rareMonster.get(k), ft = mon ? fightTrack(st, p, m, rctx, mon) : null;
      const cw = craftKeys.has(k) ? crafts.find(c => c.key === k) : null;
      const n = cw ? 'log ' + k + ': craft ' + (openCraft(cw) ? 'its materials are never made' : 'needs ' + cw.ways.map(w => w.skill + ' ' + w.level + (w.trimmedCape ? ' and the trimmed cape' : '') + (w.alms ? ' and Alms ' + w.alms : '') + (w.blueprints ? ' and whetstone blueprint' + (w.blueprints > 1 ? 's 1-' + w.blueprints : ' 1') + ' (a dungeon rare)' : '')).join(' or '))
        : 'log ' + k + ': no known track drops it' + (ft && !ft.known ? ' (' + ft.missing + ')' : '');
      if (!excluded.includes(n)) excluded.push(n);
      block(n);
    }
  }
  if (questLeftItems.size) info(QUEST_NOTES.items + ': ' + [...questLeftItems].sort().join(', '));
  // quests left that the run could not do: named with the reason, unpriced like a log entry no track drops
  if (questAuto) for (const q of m.quests) {
    if (QS.done.has(q.id)) continue;
    const n = (questWhy.get(q.id) || 'quest ' + q.id + ': not done');
    if (!excluded.includes(n)) excluded.push(n);
    block(n);
  }
  // goals still open for a reason the model can't price
  if (finishHours === null) for (const [name, reasons] of infeasible) if (!goalDone.has(name === 'gold' ? 'alms' : name)) reasons.forEach(block);
  if (blocking.length) finishHours = null;
  // everything priced is done, and only unpriced log sections stand in the way
  const partialFinishHours = reached !== null && blocking.every(b => excluded.includes(b)) ? reached : null;
  if (partialFinishHours !== null) push('finish', finishHours === null ? { partial: true } : {});
  // The expected finish of the plan held to its end and then farmed out (the header's "Two finishes"): of the gated
  // entries the plan owned by its end, with the XP goals as asked and the entries certain at once as its certain
  // requirements.
  let expected = null;
  if (rec) {
    recFlush();
    const sets = [], singles = [], groupKey = new Map(), chainKey = new Set();
    for (const [gk, q] of recGroups) for (const k of q.keys) groupKey.set(k, gk);
    for (const c of recChains) for (const k of c.keys) chainKey.add(k);
    const xdiv = new Map();
    for (const s in xpKeys.bySkill) for (const e of xpKeys.bySkill[s]) xdiv.set(e.key, [recX[s], e.div, s]);
    for (const e of xpKeys.any) xdiv.set(e.key, [recAny, e.div, null]);
    // The farms past the plan's end (the header): farmOf maps a source to its exposure per hour while its unit is
    // farmed. The farm state stF is the end state's levels, capes and certain entries with NONE of the plan's chance
    // entries: their unlock effects are off and their log count is out (ownLogged), so no farm is priced with the
    // effect of the entry it is waiting for, and dropRates and chestYield list them as missing. The tracks are that
    // state's known ones that draw on no material pool (a farm can last any time, and alone a track that uses raws
    // makes none), each with all the time; a monster rare's own fight is among them.
    const farmOf = new Map(), un = { ...st.own };
    for (const k of gate) if (got.has(k)) un[k] = 0;
    const stF = { ...st, own: un, ownRev: undefined, logCount: st.logCount - ownLogged };
    const stUn = own => ({ ...stF, own });
    const all = { ...applyCaps(trackRates(stF, p, m, rctx)) }, mons = [...new Set(gate.map(k => rareMonster.get(k)).filter(Boolean))];
    if (mons.length) { const ft = fightTracks(stF, p, m, rctx, mons); for (const id of mons) if (!all['fight:' + id]) all['fight:' + id] = applyCaps({ t: ft[id] }).t; }
    const tr = {};
    for (const id of Object.keys(all).sort()) if (all[id].known && !(all[id].src && all[id].src.uses)) tr[id] = all[id];
    const bF = donating ? xpBonusAt(stF, p, m, 'alms') : 0, apg = donating ? 1 + bF : 0;
    const best = new Map(); // entry or group key -> { perHour, id }: its fastest track
    for (const id in tr) for (const d of dropRates(stF, p, m, { [id]: 1 }, tr, { almsPerGold: apg })) {
      if (d.instant || !(d.perHour > 0)) continue;
      const b = best.get(d.key);
      if (!b || d.perHour > b.perHour) best.set(d.key, { perHour: d.perHour, id });
    }
    // chests of tier t per hour on tier t's farm: the split the LP finds over those tracks (and the trips) for
    // tier-t chests alone, with the chests the queue gives at that split (scrollQueue: what the split really makes,
    // whether or not the LP's search found the best one)
    const cFarm = {}, spec = chestSpec(tr, stF), CL = chestLogOf(m);
    if (spec) {
      const cand = spec.trips ? withTrips(tr, spec) : tr, ROW = 'farm:chest';
      bases.clear(); lastCls = null;
      queueNoStock++;
      for (const t of spec.tiers) {
        const cols = {};
        for (const j of spec.tiers) cols[chestCol(j)] = { xp: {}, log: j === t ? { [ROW]: 1 } : {} };
        const need = { xp: {}, luck: 0, gold: 0, log: { [ROW]: 1 } };
        const a = queueSolve(cand, need, { need: need.log, rates: {}, covered: new Set() }, { cols }, spec, null);
        const c = !a.error && !a.infeasible && a.shares ? queueAt(spec, a.shares).q.c[t] : 0;
        if (c > 0) cFarm[t] = c;
      }
      queueNoStock--;
    }
    // Λ per hour of entry or group `key` while farmed, with ownership `own`: its fastest track, or its best tier's chests
    const rateOf = (key, own) => {
      let v = own === un && best.has(key) ? best.get(key).perHour : 0;
      const owned = e => ownedEntry({ own }, e);
      for (const t in cFarm) {
        const y = chestYield(CL, +t, owned, st.chestBonus || 0);
        for (const e of y.singles) if (e.key === key) v = Math.max(v, cFarm[t] * e.perUnit);
        for (const g of y.groups) if (g.key === key) v = Math.max(v, cFarm[t] * g.perUnit);
      }
      return v;
    };
    let entries = 0, left = 0;
    const hits = new Map();
    for (const k of gate) {
      if (!got.has(k)) { left++; continue; }
      entries++;
      if (recInstant.has(k) || chainKey.has(k)) continue;
      const x = xdiv.get(k), f = famOf.get(k), gk = groupKey.get(k);
      if (x) {
        sets.push([x[0], [1 / x[1]]]);
        if (!farmOf.has(x[0])) {
          // XP per hour of the skill (of all skills) on its fastest track; Alms with no gold to donate: the claims
          const b = best.get(k), L = x[2] === 'alms' && st.skills.alms ? claimXp(bF) : 0;
          farmOf.set(x[0], b ? b.perHour * x[1] : L > 0 ? { every: THANKS_H, size: L } : 0);
        }
      }
      else if (gk) hits.set(gk, (hits.get(gk) || 0) + 1);
      else if (f) { const i = rec.source(f.last); sets.push([i, [f.ps[f.keys.indexOf(k)] / f.ps[f.ps.length - 1]]]); if (!farmOf.has(i)) farmOf.set(i, rateOf(f.last, un)); }
      else { const i = rec.source(k); singles.push(i); farmOf.set(i, rateOf(k, un)); }
    }
    for (const gk of hits.keys()) farmOf.set(recGroups.get(gk).src, rateOf(gk, un));
    // a staged family counts when the plan owned its last stage (its stages land in order). Stage k is farmed with
    // the stages before it owned: on stage 0's fastest track (a family's stages roll in a fixed proportion on every
    // track: taskDrops.js), or on its best tier's chests
    const chains = [];
    for (const c of recChains) {
      if (!got.has(c.keys[c.keys.length - 1])) continue;
      chains.push(c.id);
      const b0 = best.get(c.keys[0]), own = { ...un };
      c.keys.forEach((k, j) => {
        let v = rateOf(k, j ? own : un);
        if (j && b0) { const d = dropRates(stUn(own), p, m, { [b0.id]: 1 }, tr, { almsPerGold: apg }).find(x => x.key === k); if (d && d.perHour > v) v = d.perHour; }
        farmOf.set(rec.source(k), v);
        own[k] = 1;
      });
    }
    const T = st.t;
    let tDet = Math.min(T, tCertain);
    for (const s in trueGoals) if (certain[s] !== undefined) tDet = Math.max(tDet, Math.min(T, certain[s]));
    const e = rec.expected({ sets, singles, groups: [...hits].map(([gk, n]) => [recGroups.get(gk).src, n]), chains, T, tDet, farm: i => farmOf.get(i) || 0 });
    const goalsOpen = Object.keys(trueGoals).filter(s => certain[s] === undefined).length;
    expected = { rowHours: T, hours: e.hours, lo: e.lo, hi: e.hi, err: e.err, bodyErr: e.bodyErr, tailErr: e.tailErr, body: e.body, tail: e.tail, pAllByEnd: e.pAllByEnd, certainHours: tDet, entries, left, goalsOpen };
  } else if (!median && opts.expected !== false && reached !== null) expected = { rowHours: reached, hours: reached, lo: reached, hi: reached, err: 0, bodyErr: 0, tailErr: 0, body: reached, tail: 0, pAllByEnd: 1, certainHours: reached, entries: 0, left: 0, goalsOpen: 0 };
  const expectedFinishHours = expected && finishHours !== null ? expected.hours : null;
  const expectedPartialFinishHours = expected && partialFinishHours !== null ? expected.hours : null;
  return { finishHours, partialFinishHours, expectedFinishHours, expectedPartialFinishHours, expected, timeline, unknown, blocking, excluded, steps, gold: st.gold, stock: st.stock, poolsUsed: [...poolsUsed].sort(), credits: { shared: sharedBase !== null ? sharedPool() : null, skills: st.skillCredits }, ...(panelTot.panels > 0 ? { barterPanels: panelTot } : {}), ...(QC ? { taskQueue: { rerollCredits: st.rerollCredits, last: lastQueue, creditRate, shares: lastShares } } : {}) };
}
