<!-- The design document "ScapeWatch collection log: fastest-route plan", as it stood on 2026-12-11 (exported from
     the Claude Doc it lives in; the doc itself is the copy that is edited). Approved for building on 2026-12-09.
     What was built since, and where it departs from this text, is in README.md and HANDOVER.md beside it. -->

# ScapeWatch collection log: fastest-route plan

Dec 9, 2026 · @Steven

## Summary

The tool will minimise the expected time to own all 2,368 collection log entries, and it will prove how close it is by computing a lower bound that no strategy can beat. "Solved" here means a published plan plus a certified gap: plan time minus lower bound, with the gap shrinking as the model improves. Exact optimality (as in checkers) is out of reach because the game is random and its state is enormous, so the honest target is a gap we can prove and then drive down.

The design has four layers, built in this order:

1. **Rule model.** Every rate and requirement comes from the game's own rule code, which the solver loads from the game files and runs (built 9 Dec). Rules that only the server applies sit in a register, each with its source and a status: published, measured, stated by Steven, assumed, or unknown.
2. **Lower bound.** A linear program over hours spent per activity, using the best rates the account could ever have, plus sampled "luck draws" for every chance entry. Its answer is a time no route can beat on that draw.
3. **Policy.** The same program, re-solved from the live state after every drop, level or unlock. Its dual prices give the value of every log entry, XP point, gold coin and reroll credit in hours, and the task-queue picker uses those prices to choose options, rerolls and lanes.
4. **Proof.** A whole-game simulation of the policy against the exact rules gives the plan's expected time. The gap to the lower bound, with confidence intervals, is the certificate.

The old planner's two faults are designed out. No skill is levelled on a fixed schedule: levels are only a means, bought when the program says they pay. Every log entry has value through the requirement it fills and through the Collector bonus. Supplies (ammo, food, potions, crafting inputs) are resources with their own production and use, never assumed on hand.

Three choices were Steven's, settled on 9 Dec: the objective (mean finish time), solo play with clones only, and the gap that counts as "solved".

Raids are modelled solo with clones only, never with other players. On the gap, Steven asked for a recommendation: no fixed number until the first real gap is measured, because part of any gap is slack in the bound, not waste in the route. The working rule is to keep tightening the largest cause first and to call the route solved when the gap is under 5% of the remaining hours, for the whole game and for the early route separately, and no single known cause is worth more than 1%. The 5% is revisited once step 4 of the build gives the first measured gap.

## Objective

The objective (Steven, 9 Dec) is the expected (mean) number of in-game hours until the log is full, starting from the account's current state. Let T be that completion time under a policy π, which maps every game state to the next choice (pick, reroll, lane, lever, raid, craft, potion). The tool searches for

```latex
\pi^* = \arg\min_{\pi} \; \mathbb{E}_{\pi}[\,T\,], \qquad T = \min\{t : \text{all } N \text{ entries owned at } t\}
```

with N = the game's `collectionsTotal` (2,368 on build bb1d2538, 6 Dec 2026). Holiday pets show in the log but don't count toward that total, so they are left out.

- **Why the mean.** Expected time adds up over activities, so the lower bound in the proof section can be computed exactly as a linear program. A percentile (say P90) is safer against bad luck but has no such bound, so its gap could only be estimated.
- **Entries soonest.** Each entry raises the Collector bonus by 1/N of its maximum (+10% XP, −1 s action, +10% success and so on at 100%), and pays 10 × Luck level Luck XP. Those effects are in the rate model, so the mean-time objective already pulls cheap entries early when they pay back. No separate "entries per hour" score is needed, and adding one would change the goal.
- **Time.** Game time only: the tool is assumed present to make every pick (Steven, 7 Dec), and the game's own speeds (action time, walking, wave clocks) set the hours. Offline/sleep mode is out of scope unless Steven wants it modelled.
- **Scope of the game.** One fixed game build. When a patch changes rules or adds entries, the rule model is re-read and the plan re-solved; the old certificate no longer applies.

## What every log entry requires

The 2,368 entries fall into five requirement families: XP thresholds, guaranteed one-off actions, fixed 1-in-N drops, XP-scaled drops, and server-side drops. The existing catalog (`collection-log/collection-log-catalog.csv`, built from the live client on 6 Dec) stays the entry list. Checked against the Atlas on 9 Dec, 767 of its 819 mob-drop rates match the Atlas tables exactly, none conflict, and the other 52 (shards, Chaos gems and tools, Spirit Conduits) are named differently but match the Atlas rules. One correction: pet odds use at most 1,000 XP per XP gain (`PET_BATCH_CAP`, defined in the current game.js and published by the Atlas), which the catalog leaves out. Whether lucky-tool odds use the same cap is not published anywhere, so it is listed as unknown.

| Family | Sections (entries) | What gets it | Rule | Status |
| --- | --- | --- | --- | --- |
| XP thresholds | Capes (62) | Skill XP; Alms XP = gold donated | Cape at 50M XP; trimmed at 100M, or level 120 (400M) for Slay, Delve, Fortify, Luck, Alms; Max capes need every cape | Confirmed (`TRIMMED_CAPE_XP`) |
| Guaranteed one-offs | Gathering and processing (156 of 175), Creating (427), Quests (200), Quest unlocks (41), Alms Path (24), dungeon and Fortress milestones (42) | Doing the activity, craft or quest once; reaching an Alms level, wave, clear time or kill count | Level gates from map nodes; 460 crafting levels inferred from item tier (`TIER_LEVELS`); god-tier items need the trimmed cape and 1M gold each | Confirmed, except inferred crafting levels |
| Fixed 1-in-N drops | Slay mobs (819), tiered dungeons (80), chests T0–T10 (56), D1/D2 tools (62), relics and telescopes (43), Plunder gauntlets (11), almanacs (4), Chaos/God raws (19) | Kills (per loot roll), finished runs, chest loot rolls, completed tasks, successful actions | Per-entry 1/N from mobs.json, `RAID_RARE_ONE_IN` (100–1,600), chest formulas 1/(100+50T) and 1/(300−20T), automater chains 1/100 → 1/500 → 1/1,000 | Confirmed |
| XP-scaled drops | Pets (62), Lucky tools (62) | Every XP gain | Pet: min(XP, 1,000)/10M per gain, 1 in 5 hits shiny; all-skills pet 1/100M and 1/500M per XP; lucky tool XP/1M, lantern 1/10M and 1/50M | Confirmed; 1,000 cap on the all-skills pet unknown |
| Server-side drops | Chaos Dungeon specials, tools, materials (126); Fortress rares (76) | Chaos kills per wave band; Fortress cleared waves | Base 2.381e-4 per wave; ramp with waves into band, likely capped at 64 waves | Inferred; must be measured |

Three structural facts shape the route more than any single drop:

- **Total XP is fixed and large.** Trimmed capes need 25 × 100M + 5 × 400M = 4.5 billion XP, and Alms 120 alone means donating 400M gold. Per skill, XP stops counting at 500M (`XP_HARD_CAP`).
- **Luck 120 is one of the largest requirements, and how large depends on queue picks.** Luck XP comes only from new entries (at most 2,368 × 1,200 ≈ 2.8M) and from Lucky tasks, which mirror their own XP into Luck 1:1. A Lucky task pays 2× XP for the same number of actions, so if a share f of completed tasks is Lucky, 2f/(1+f) of task XP lands in Luck. Every option in a row rolls Lucky on its own (wiki, task-queue guide), so f is a choice. At the top skilling chance q = 7.4% (5% cap plus 22 telescopes at 0.05%, three Protractor variants at 0.1%, two lucky tools at 0.5%), taking tasks blind gives f = q and 400M Luck XP needs about 2.9 billion task XP. Always taking a Lucky skilling option when a row has one (2 skilling options, 3 in the 20% of rows with a fourth) gives f ≈ 15.5% and about 1.5 billion. For scale, the 15 rollable skills' trimmed capes need 1.5 billion. Both figures are at the final chance; the chance starts at 0.5%, so early Luck XP is far slower. Rerolls and the daily Lucky Stamp raise f further at a credit cost. Steven confirms Lucky XP still mirrors once a skill is at 500M (9 Dec). The client code doesn't show this rule (the server grants it), so it is marked as Steven's fact. It means Luck can be trained on whichever skills are fastest, even after they cap.
- **Many rates rise with progress.** Collector, tools, pets, beacons, telescopes, Fortress milestones, slates and talents all speed actions or add rolls. Timing these unlocks is most of the route; the next sections treat them as investments with a time cost and a payback.

A fourth fact comes from the crafting recipes in game.js: some entries consume rare drops, so one drop is not enough. The Creating entries together use 14 God Gems (Chaos Dungeon, wave 121 on), 28 Chaos Gems (1/5,000 per Chaos mob loot roll), 15 Ancient Gems, and 6 God and 6 Chaos bars, 4 weaves and 4 charged essences of each (each from one God or Chaos raw at 1/5,000 or 1/2,500 per T10 gather, plus 1M gold and 1,000 T10 processed items). The 17 God-tier recipes need the trimmed cape of their own skill (Smith, Craft or Imbue), so those three capes gate log entries directly.

## Game model

The rule model does not copy formulas. The game ships its rules as shared code (766 constants and formulas, the combat and raid-tree maths, and the client's own rate functions for action time, success, doubles, XP bonus, gear stats and walking). The solver loads that code from the game files and runs it on any hypothetical account, so a client-side rate is exactly what the game would show. Rules that only the server applies (pet and Lucky rolls, queue odds, raid drops) can't be loaded, so they sit in a register with a source and a status each, and anything not published stays marked unknown. A fingerprint of every rule is stored, so after a game update one command lists which rules changed. Both the lower bound and the simulator use this one model, so a rule can't differ between the bound and the plan. Sources, in order: the game files in `data/game-data/` (current build), the Atlas for how to read them (its data is from 25 Oct, so every Atlas formula is re-checked against the current game.js before use), then the official wiki. Export files are only used to read Steven's current state, never as evidence for a rule.

| Module | What it computes | Main rules (source) |
| --- | --- | --- |
| Actions | Seconds per action, success, double gather, material save, XP per action | Time = max(2.0, 10 − 0.01·(level−1) − cuts); success 70% + levels over + sources, overflow −0.05 s per 1%; double 1% per source to 85%; save 0.5% to 55%; XP = floor(base·2^(tier/2)), fail 10% (Atlas: action-speed, success-chance, xp) |
| Bonuses | Action sources and XP % from everything owned | Capes/pets, tools, Fortress Ledgers and Banners, beacons, telescopes, Collector (owned/N), slates, Fortify and Delve talents, Luck+Alms perks; XP bonuses add, applied once |
| Task queue | What can be done next and at what cost | Rows 5–12; 3 options (4th at 20%); lever weights 1.25^lever; quantities 50–150% of base; reroll 5/10 credits; credits +1 per skilling task, +20 per quest, +10 per 12 h thank-you; Lucky chance formula (Atlas: task-roll, task-queue, lucky-tasks) |
| Levers and credits | Lever positions and their cost | Total pool 200 + total level; per-skill 10 + 1 per task; cost 25(2^L−1) and 5(2^L−1); refunds exact; almanacs multiply Farm/Brew activity pips; diary tiers free node pips |
| Movement and banking | Walk time between nodes, bank trips | Steps/s with Vigor and move bonuses; bag 28 + 4 per satchel; teleport crystals; potions charged per pixel (walking.md, potions.md) |
| Combat and slay | Kill time, deaths, food and ammo use, loot rolls | mobs.json stats; respawn max(2, 8 − Alms tiers − slates); 1% corruption (+idols, Delve tree, slates; ×2 on Varyndra) giving 3 rolls, 6 on Chaos tasks |
| Raids | Dungeon runs, Chaos waves, Fortress waves | Wave gap max(3, 10 − Σ reductions) + clone penalty; Fortress 10× action speed, Fortify XP (1 + 0.36·wave), wave² bonus, deposit round(2·1.35^T); dungeon Delve XP per damage 0.5–1.75 |
| Supplies | Every consumable as a stock with production and use | Food, ammo, runes/missiles, potions, crafting inputs, gold; Brew/Smith/Craft/Imbue crafting is instant (Steven) |
| Log and drops | Which entries a step can stamp, and each drop's hazard per roll | Section rules above; first-action stamps only from the activity (wiki: unlocks) |

Each rule's status feeds straight into the proof: a bound built on an assumed or unknown rule is labelled as conditional on that rule, and the unknowns list says how to settle it.

## How the route is chosen

The route comes from one optimisation, solved from the current state and re-solved at every event. It decides hours per activity, the order of unlocks, and the stock of every supply; the queue picker then follows it.

**The planning program.** Variables are hours xₐ spent on each activity a (a skilling activity at a node, a slay task on a mob, a dungeon or Fortress run plan, a Chaos run to a wave, crafting a recipe, walking a scroll step, donating gold). Each activity has a rate vector rₐ: XP per hour per skill, gold, items made and used, loot rolls per drop table, task completions, reroll credits. The program is

```latex
\min \sum_a x_a \quad \text{s.t.} \quad \sum_a x_a\, r_{a,k} \ge \text{need}_k \;\; \forall k, \qquad x_a \ge 0
```

where k runs over XP thresholds, gold, supply balances (made ≥ used), and one hazard row per chance entry (next section).

**Rate-changing unlocks.** Rates depend on what is owned, so the program is split into phases separated by unlock events (a level, a tool, a pet, a beacon, a slate, a lever change). Within a phase rates are fixed. The order of those unlocks is the heart of the route and has its own section below. This replaces the old lockstep tiers: a skill goes up only when the levels it unlocks pay back their hours.

**Chance drops.** A chance entry isn't a fixed amount of work. The plan uses its expected required rolls when choosing, and re-solves the moment it drops (that hazard row disappears and its activity may lose all value). Once-per-mob drops, "random unowned" pickers (D1/D2 tools, almanacs, Extender/Reducer) and fall-backs (telescope shiny to normal) are modelled exactly as their rules say.

**Supplies.** Food, ammo, potions and crafting inputs are stock rows: produced by an activity, used by another, with the time order enforced across phases. Nothing is assumed on hand, and a potion is used only when the program finds its hours saved exceed the hours to brew it.

**From plan to clicks.** The program's dual prices give the value, in hours, of one more unit of every row: an XP point in each skill, a gold coin, a loot roll on each table, a reroll credit, a supply. A queue option's value is the sum of its outputs at those prices minus its hours, including walking. The picker takes the best option per row, orders rows by value and distance, rerolls when the expected gain beats the reroll's credit price, and switches lane or master the same way. Levers are bought when their change in expected option value beats their credit cost.

**Re-planning speed.** The phase program for the live state is a linear program of a few thousand variables; the target is under a second, to be measured on the first prototype. The branch-and-bound over unlock orders runs in the background and only replaces the live plan when it finds a better one, so the app never waits on it.

## Milestones and how their order is searched

The game files define about 1,300 milestones that change rates, far too many to try every order, so the search uses their structure and the certificate measures what the search may have missed. A milestone is anything that changes what the account can do or how fast: counted from items.json, raid-trees.json, quests.json and `TIER_LEVELS` on 9 Dec.

| Class | Count | How it is reached | Can it be scheduled? |
| --- | --- | --- | --- |
| Activity tier gates | 150 (15 rollable skills × 10 gates at levels 10, 20 … 90, 99) | Skill XP | Yes |
| Slay masters and raid entry | 5 masters (Slay 30, 50, 70, 75, 90), 5 dungeons, Chaos Dungeon | Slay and Delve XP | Yes |
| Run milestones | 38 (12 glyphs, 12 tablets, 7 Banners, 7 Ledgers) | A wave, clear time, kill count or deposit total | Yes, once the run is winnable |
| Capes | 62 | 50M / 100M XP or level 120 | Yes |
| Talent nodes | 240 (Delve 120, Fortify 120) | One point per level; refund costs 3 reroll credits | Yes, and reversible |
| Quests | 200; rewards include permanent unlocks (queue row, fourth option, daily tools, globes) | Visit and kill steps | Yes |
| Random boosts | 599 (341 tools, 62 pets, 43 relics and telescopes, 35 beacons, 33 compasses, purses and sacks, 35 other Fortress rares, 25 dungeon rares, 18 shards, 4 almanacs, 3 conduits) | A drop roll | No: only chased |
| Gear | 934 equipment items | Crafting and drops | Crafted: yes; dropped: no |

**Value of a milestone.** A milestone is worth the hours it removes from the rest of the route: the remaining-time program solved without it, minus the same program solved with it. One solve also gives a first estimate for all milestones at once, from the program's sensitivity to each rate (dual price × hours on the affected activities). This is the piece the old planner lacked: its values didn't count future speed-ups.

**Scheduled milestones.** Gates come in chains (tier 3 after tier 2, Dire dungeon after Slay and Delve 30), so an order is an interleaving of roughly 50 chains. The search starts from the order ranked by payback (hours saved per hour spent), then improves it by moving and swapping milestones while the phase program's total falls, and uses branch-and-bound on the few large gates (masters, dungeons, the Fortress, tier 10) where the lower bound can rule branches out.

**Random boosts.** A drop can't be put at a position in the order. The plan treats each as arriving after its expected number of rolls, chases it when its value times its chance per hour beats the hours diverted, and re-solves the moment it actually drops. Rolls that come free with other work (a tool from a mob already on task) count at no cost.

**What is and isn't proven.** The search does not prove the order optimal; with 1,300 milestones nothing can. The certificate does the proving: whatever the search missed is inside the gap. The gap is reported in hours as well as percent, and separately for the early route (for example, hours to every skilling tool owned and all skills 99). Trimmed capes and Luck 120 need billions of XP at near-final rates, so a small percent gap on the whole game could still hide many wasted hours early on.

## What the tool shows: a route guide and a progress chart

The solver's output is written as a guide a player could follow by hand, generated automatically and rewritten whenever the account's luck runs ahead or behind. It has two views, modelled on two OSRS guides Steven named (9 Dec): the BRUHsailer ironman guide and Ladlor's chart.

- **Route guide (BRUHsailer style).** Chapters, each ending at a major unlock (e.g. "Feeble tools and the Rage Slime lantern", "Slay 30 and Dire dungeon", "First Fortress Banners"), split into numbered steps. Each step says what to do and when to stop, keyed on a condition rather than a clock: "Slay tasks on Feeble Goblins until you own both Enchanted tools", "Train Bard to 40". Each step also lists the expected hours and the state you should be in at the end (levels, gold, key items, log count), like BRUHsailer's Detailed Steps sheet.
- **Progress chart (Ladlor style).** Every boost and log entry that changes the route, in the order the solver gets them, as a grid of icons with tick boxes. Ticks come from the account's live state, so the chart shows what is done, what is next, and what is out of order.
- **Re-routing.** A lucky early drop ticks a later box and the guide drops the steps that chased it. A dry streak makes the guide add or extend steps. Each re-route keeps the steps already done and rewrites only the steps ahead.
- **Step order comes from the solver.** Chapters and steps are the phases of the planning program and the unlock order found by the branch-and-bound. They are never hand-written, so the guide is exactly the route the certificate is about.

The milestone order is how the game is solved, not a checklist for the player (Steven, 9 Dec). The solver searches over orders of rate-changing milestones, and solves the activity mix between them exactly. Whether the app also displays the route as a guide or chart is a later UI choice.

## Proving optimality

The certificate is a pair of numbers with confidence intervals: a lower bound L that no policy can beat, and the plan's expected time U from simulation. The gap U − L is published with every plan. If the gap is 3%, no route in the game can be more than 3% faster than ours, under the rules as modelled.

**Turning luck into a linear constraint.** For a chance entry i, each roll on source s hits with probability p. Give each roll a hazard h = −ln(1 − p). Draw one number Eᵢ from an Exp(1) distribution per entry; the entry drops on the first roll where the running hazard reaches Eᵢ. This reproduces the exact drop odds, and it means: on that luck draw, every policy must collect at least Eᵢ hazard on entry i before it is owned. Hazard is collected at a fixed rate per hour of each activity, so the condition is linear in the hours xₐ. An entry that needs k hits (a line of 31 D1 tools, 4 almanacs from 2 lines) uses a Gamma(k) draw instead. Pets and lucky tools use their per-XP-gain hazard, with the 4:1 normal-to-shiny split for pets and the 1,000 XP cap where it is confirmed (pets yes, lucky tools unknown). Rolls that award one item out of a list (a Fortress band, a dungeon common) need the competing-clocks form of the same construction; the first prototype checks it against brute-force simulation on small cases before the bound is trusted.

**The bound.** For one luck draw ω, solve the planning program with three relaxations, each of which can only make it faster:

- every rate at its best-ever value (all speed unlocks owned from hour 0, levels at max, Collector at 100%);
- free choice of activity (no task queue, no rerolls, no credits), with one exception: Lucky tasks stay capped by what the queue can roll (rows completed × the chance a row holds a Lucky option at the top Lucky chance, plus rerolls paid from the most credits the rules allow, plus one Lucky Stamp a day), because free choice would otherwise make every task Lucky and the bound on Luck 120 worthless;
- no walking or banking beyond the minimum the rules force.

Call its optimum L(ω). Any real route on that draw takes at least L(ω) hours, so

```latex
\mathbb{E}[T_\pi] \;\ge\; \mathbb{E}_\omega[L(\omega)] \;\ge\; L(\mathbb{E}[\omega]) \qquad \text{for every policy } \pi
```

The right-hand step holds because the program's optimum is convex in its right-hand side. The tool reports the middle term, averaged over a few thousand draws with a one-sided 99% confidence bound; the right-hand term is a one-solve sanity check.

**The plan's time.** The policy plays the whole game thousands of times in the simulator, with the full rules: queue rolls, rerolls, walking, deaths, supplies, every drop. Its mean completion time U comes with a 99% confidence interval. This is the only expensive computation, so it runs as a test tool, not on every re-plan.

**Shrinking the gap.** The report splits the gap by cause, by re-solving the bound with one relaxation removed at a time: unlock ramp, queue limits, walking. The largest part is tightened first, either by a better policy or by a tighter but still valid bound (for example, gating each rate by the earliest hour its unlock could possibly exist). Server-side rates enter the bound with their assumed formula, and the certificate says it is conditional on them until they are measured.

## Unknowns and how to resolve them

Fourteen open rules affect the plan, and three more were settled on 9 Dec (Lucky XP still mirrors into Luck at 500M; the Chaos Dungeon needs Slay 20, Delve 20 and the Feeble Dungeon Tablet; Bard loot follows the wiki's tables). The first three rows come first because they touch the most entries or the Luck 120 requirement. Each stays labelled in the model until settled. "Game code" means reading the current game.js; "live reading" means a thread reading the game in Steven's browser without disturbing the Automator.

| Unknown | Affects | How to resolve |
| --- | --- | --- |
| Does a capped skill still "gain" XP for pets and lucky tools? (Lucky XP still mirrors past 500M: Steven, 9 Dec) | Luck 120 (likely binding), late pets | Game code for the XP grant path; if server-side, ask the developer or test on a capped skill later |
| Fortress rare curve: base × min(waves into band, 64)? How a band hit picks its item | 76 entries, beacons, satchels, idols | Live reading of the HUD rate at two more waves in different bands |
| Chaos Dungeon wave lineups and special ramp | 126 entries, 5 Mastery Trial quests | Record real Chaos runs once the account can survive them; until then the plan carries the Atlas/Steam shape as an assumption |
| Lucky XP doubling before or after bonuses | Every Lucky task, Luck XP | Live reading of one Lucky task's XP per action against the formula |
| All Skills Pet: 1,000 XP cap per gain or not | 2 entries | Checked 9 Dec: the client defines `PET_BATCH_CAP` but never uses it, so the server applies it. Bound without the cap, plan with it, until the developer confirms |
| Task quantity distribution inside 50–150% | Task length, credit income | Server-side; the bound doesn't need it, the policy uses the mean, which is exact if the roll is symmetric |
| Queue roll validity (server retries up to 20 times) | Option odds | Live reading of many rolls is observation, not proof; ask the developer for the rule |
| Trimmed cape for god-tier crafting: which skill's | God-tier Creating entries | Settled 9 Dec from game.js: the trimmed cape of the recipe's own skill ("God-tier crafting needs the trimmed cape of that skill") |
| Bard gold per roll | Gold income for Alms 400M and 1M-gold recipes | Wiki and changelog; if still unpublished, the plan uses Plunder and other published gold only |
| Barter panel item odds and Trader's Charm effects | Barter gear and resources | Steven's decision stands: equal odds per item, labelled as an assumption |
| Corruption: slates inside the Varyndra doubling or not | Loot rolls on Chaos tasks | Checked 9 Dec: `CHAOS_CORRUPTION_MULT` is only defined in the client, the server applies it. Bound with the larger value, plan with the smaller |
| Atlas data is from 25 Oct; the game build is 6 Dec | Any Atlas formula | Diff each formula used against the current game.js before relying on it |
| Lucky task progress: does a Lucky action count one or two toward the task? (Steven: same number of actions as a normal task. Atlas: "resolves two actions per cooldown") | XP per Lucky task, so the route to Luck 120 | Added 9 Dec. Live reading of one Lucky task's progress per action |
| Lucky tools and Lucky Lantern: 1,000 XP cap per gain or not | Lucky tool entries | Added 9 Dec. Not stated by the wiki or the Atlas. Bound without the cap, plan with it, until the developer confirms |
| Does a raw that drops from the tier below (1 in 100, wiki tables) tick its own first-action entry? | 40 gathering entries, by a small amount | Added 9 Dec. Watch the log when a lower activity yields the next raw; plan assumes it does not |
|  |  |  |

Only game files, the wiki and dev notes settle a rule. A measurement from Steven's account is used to check a formula, never to set one.

## Build order

Nothing is coded until Steven approves this plan. After that, each step ends with a test that has to pass before the next starts, and one thread works on the code at a time.

1. **Rule model.** Done 9 Dec: the solver runs the game's own rule code, keeps server-side rules in a register with source and status, and fingerprints every rule to show what a game update changed. Test: the loaded rules reproduce the wiki's and Atlas's worked examples (e.g. level 50 base action 9.51 s, full Collector 8.5 s with 90% success, Luck chance 4.21% at Luck 30).
2. **Entry requirements.** Done 9 Dec: the entry list comes from the game's own Collections code and is proved against the game's own counter (2,368 entries, 37 sections), and each entry has its sources, gates and chance per roll: 820 certain on the first go, 1,098 at a fixed chance per roll, 124 rolled per XP gained, 86 level or XP thresholds, 38 raid milestones, and 202 raid drops on the unpublished ramps. Test: entry count equals the game's `collectionsTotal`, and every entry has at least one activity that can produce it.
3. **Bound, first form.** First stage done 9 Dec. The bound is a linear programme over actions at best-ever rates, with level gates and the limit on Lucky tasks; the hand cases (one skill, one mob, Lucky cap, relic chain, pools) match. Floor so far: **311.7 hours** for the 1,659 of 2,368 entries whose sources are all counted so far (six gathering skills, Slay, monster drops, task relics, first actions, Plunder gauntlets, tiered dungeon runs, Fortress and Chaos Dungeon waves, Fortress rares, treasure scrolls and chests, quests, and the XP of Vigor, Spirit, Barter, Life, Dodge and Defend). The number is proven but far below a real finish: it charges every action at a finished account's speed from the first hour, and it still leaves out crafting, Chaos Dungeon specials, Fortress deposits, gold, and the XP of the six attack skills, Delve and Luck, each listed with what is missing. Every rule the game does not publish is read in the player's favour or not leaned on, except four the floor depends on: the Fortress rare rate tops out at 64 times its base, seasonal events are left out, the wait for a respawn stores up no attack (read from the client's combat view, to be timed live), and PvP is left out of the route. `node scripts/bound.mjs` prints the floor, what holds it up and what is left out.
4. **Bound, sampled form.** E\[L(ω)\] over luck draws, with the competing-clocks check against brute-force simulation. Done 9 Dec. Every drop gets a threshold of luck drawn before play starts, a roll uses it up, and the floor is the mean over draws of the floor for that luck; a roll that can give several things is read as checks in turn, rarest first, so the draws are independent whatever the roll does. On a small played-out game the sampled floor sits under the true wait and above the mean form. Real game: 360.7 hours, the mean of 400 draws (standard error 0.9), against 311.7 in the mean form. Both are lower than first reported (371.5 and 328) for three reasons: the Slay bonus the server may add to combat levels is counted in full; quest XP is counted with the best XP bonus until one quest reward read live shows whether that bonus applies; and XP is counted unrounded, because the server's own messages show that it carries each gain's fraction instead of rounding. Against that, a kill on a slay task is now counted at one loot roll (two on a Chaos master task) instead of two and four, because the server's own loot roll counters on one account show no second roll; that raised the two figures from 350.7 and 307.4. Most of the gain is the dungeon rares, where a run rolls 16 of them at the same odds. Pets and lucky tools, which roll on XP, are not drawn yet.
5. **Simulator.** The full rules as an event simulator, sharing the rule model. Old repo code is reused only where it matches the rule model (game-data readers, the verified walking and Fortress formulas). Test: recorded real actions (walks, a Feeble run) replay within their measured times.
6. **Policy.** Phase program, dual prices, queue picker, rerolls, lanes, levers; then the background branch-and-bound over unlock orders. Test: the policy never does worse in simulation than a simple baseline, and re-plans in under a second.
7. **Certificate.** Simulated mean U, bound L, gap and its split by cause, all with 99% intervals.
8. **App.** The Plan tab shows what to do now, each queue option's value, and the current certificate. The long simulation stays a test tool.

## Sources

- [Scapewatch Atlas systems map](https://scapewatchatlas.com/systems/) (game data read 25 Oct 2026; pages on actions, XP, pets, tools, task queue, drops, raids, quests), read 9 Dec 2026
- [Atlas drop odds](https://scapewatchatlas.com/drops/), used for the mob-rate cross-check
- [Official wiki](https://www.scapewatch.com/wiki/), via project notes from 8 Dec 2026
- Game client files in the project's `data/game-data/` (game.js constants `PET_BATCH_CAP`, `TRIMMED_CAPE_XP`, `XP_HARD_CAP`, `LUCK_TASK_XP_MULT`)
- Collection log catalog in the project's `collection-log/` (build bb1d2538, 6 Dec 2026)
