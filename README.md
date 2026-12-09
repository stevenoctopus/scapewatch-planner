# Scapewatch Planner

A Tampermonkey userscript for [Scapewatch: Idle MMO](https://play.scapewatch.com) that adds a planner panel to the game page.

**What acts today (v0.51.33).** The tool only does what the new plan says (the solve of today's state): the queue's picks and rerolls at the plan's prices, the free reward, Barter panel trades, the plan's potions, crafts, ammunition and gear pieces, its weight points, talents and dungeon runs. Every step that still decides by the old tool's own estimates is switched off, from automatic mode and from its button, until it is ported to the plan: quests, treasure chests, teleport crystals and XP lamps, daily tools, Alms, drinking potions the plan does not make, food and potion settings, gem upgrades, the old Points table, the task lane and Slay master, combat setup, and the queue by distance. Their code and their advice on the tabs stay as the reference for the port (`src/app/oldSteps.js`). The list below describes those steps as they were.

Current features:

- **Route optimizer.** Picks the best option in every task-queue row and the order of the rows for the shortest walk. Distances use the game's own path network, so they match the game's numbers exactly.
- **Locks.** Click an option to lock it. A 📌 keeps a row where it is. Quest and treasure-scroll steps are locked automatically, and kept in step order when the earlier steps are also in your queue.
- **Paced changes.** Changes are applied one at a time with a short random pause. Each change waits for the game to confirm it.
- **Value mode** (Queue tab → Pick by: Value). Each option gets a value in hours: the XP it gives, measured in hours of your best current training for that skill, minus the time the task takes. Walking time is added at your movement speed. Slay options use a combat model (hit chance, max hit, attack speed, armour, food, safety) and the best of your loadouts. Processing tasks without enough inputs are valued with Scrap at half XP.
- **Points** (Plan tab). Plans every lever. Shared credits go to the skill mix, Luck and Quests, whichever saves the most estimated hours to the goal (collection log by default: 100M XP per skill, level 120 in Slay/Delve/Fortify/Luck/Alms; or level 99). Each skill's own credits go to activities, task sizes and locations with the best XP per hour after walking and banking. Hours left use the game's XP table, so rates improve as you level. Any lever can be locked; changes are applied at the paced speed.
- **Overnight mode** (Plan tab). Re-plans the queue whenever it changes and keeps skill points on plan, with a short log.
- **Prediction checks** (Data tab). Records action times, success, XP and kill times in this browser and compares them with the planner's maths.

- **Item economy.** Task values include every item: what a task makes (fish, bars, monster loot, rare drops, gold), what it uses (inputs, food eaten, ammo fired), XP lamps, pet chance, task credits and Vigor XP from walking. Gold is valued as Alms XP (1 per gold donated) at your measured gold income; processing inputs by the Scrap XP they save; food by its raw ingredient; extra stock beyond ~100 h of use counts for less. Recipes, items per action and gold income are learned while you play and saved in this browser.
- **Estimates where the game gives no numbers yet** (all adjustable in settings, replaced by measured values as you play): gold income, which skills make the gold, Delve/Fortify XP per hour, potion use per kill, gear-upgrade value, unlock value, lucky-tool value, sell price of items with no other use.
- **Rerolls** (Value mode). Run rerolls rows whose best option is worth much less than your other rows, keeping a credit reserve; never rows with locks, pins or quest/scroll steps.

- **Raids and the collection log.** Dungeon run time, Delve XP per hour, drops and log items per run from the game's raid data; monster-drop log hours; skill pets; all included in the total time and in Plan-tab suggestions for when to start raiding.

- **Food & potions** (Plan tab). Checks whether combat potions pay for themselves (faster kills vs. potions used) and which foods auto-eat should use (cheapest per HP first), and applies the settings.
- **Combat setup** (Plan tab). Builds the best gear set from what you own around each weapon for your melee/range/magic loadouts, scored against the monsters your Slay master gives you (training value per second, food cost of damage taken, unsafe fights count zero), then sets each monster's auto-loadout and XP toggle (accuracy/strength kept level with each other).
- **Quests** (Plan tab). Claims finished quests and fills your 5 quest slots with the quests worth the most per step (XP at your best rates, items, unlocks, reroll credits). Gems are valued by the combat XP they give.
- **Crafting & gem upgrades** (Plan tab). Reads the game's 733 equipment recipes (new gear and Feeble→Dire→… gem upgrades) and suggests crafts where faster combat training for the rest of the way, crafting XP and a new log item are worth more than the materials (gems count at the combat XP you'd get from using them).
- **Potion plan**. From the game's finishing recipes, picks the potion tier per combat style and for defence with the best net value (faster training minus making cost), makes enough for all remaining combat (finishing and drinking them), and raises the value of their materials.
- **Finishing estimate**. Hours to the goal XP, now vs with the whole plan (points, gear goals, potions).
- **Alms** (Plan tab). Donates spare gold as soon as you have it (keeping a reserve for the death cost and Barter tasks in your queue), shows the next Alms perk, and claims Alms Path rewards.

- **Fortress** (Plan tab). Models a run wave by wave from the game's rules and live measurements (bag trips at a tenth of the normal action time, walking at your and the clones' speed, rounded hits, rare odds by waves into each band). The runner sets up the party (you + 4 clones), starts the run, moves you to the role that keeps the army alive longest each time you deposit, and stops at your goal (a Fortify level, a Fortress log entry or a number of runs). Overnight mode waits while it runs, since raids stop the task queue.

Still to come: Chaos raids are estimated, not modelled wave by wave; the Fortify XP formula is being fitted from recorded deposits.

## Install

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension. In Chrome, also turn on **Allow User Scripts** in the extension's details.
2. Open the [install link](https://raw.githubusercontent.com/stevenoctopus/scapewatch-planner/main/dist/scapewatch-planner.user.js). Tampermonkey shows an install page.
3. Play at https://play.scapewatch.com. The script doesn't run in the Steam app.

Tampermonkey checks this repository for new versions and updates the script automatically. To update right away, use **Check for userscript updates** in its menu, then reload the game.

## How it works

- `src/game/connection.js`: reads the game's WebSocket messages and sends the game's normal requests (`task_queue_select`, `task_queue_reorder`).
- `src/core/`: map distances, task helpers, the optimizer (exact for up to 13 rows), game rules, skilling and combat models, task valuation and the skill-point planner. This code has no browser dependencies and is unit-tested.
- `src/app/`: settings, route planning, skill points, overnight mode, telemetry, data export.
- `src/ui/`: the panel.

Static game data (map, monsters, quests) is fetched live from the game's own `/shared/data/*.json`, so new content needs no update. The panel also shows a notice when the game client is updated.

## Develop

```
npm install
npm test        # the fast tests (seconds): our code on small hand-made inputs
npm run test:slow  # also the heavy checks and the ones that read an exported account (minutes; not for every change)
npm run build   # → dist/scapewatch-planner.user.js (+ .meta.js for update checks)
```

Raise `version` in `package.json` before building a release. Tampermonkey only updates when the version goes up.
