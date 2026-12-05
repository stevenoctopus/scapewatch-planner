# Scapewatch Planner

A Tampermonkey userscript for [Scapewatch: Idle MMO](https://play.scapewatch.com) that adds a planner panel to the game page.

Current features:

- **Route optimizer.** Picks the best option in every task-queue row and the order of the rows for the shortest walk. Distances use the game's own path network, so they match the game's numbers exactly.
- **Locks.** Click an option to lock it. A 📌 keeps a row where it is. Quest and treasure-scroll steps are locked automatically, and kept in step order when the earlier steps are also in your queue.
- **Paced changes.** Changes are applied one at a time with a short random pause. Each change waits for the game to confirm it.

The full planner (task values, points, unlocks, raids/Fortress timing, overnight mode) is still being built.

## Install

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension. In Chrome, also turn on **Allow User Scripts** in the extension's details.
2. Open the [install link](https://raw.githubusercontent.com/stevenoctopus/scapewatch-planner/main/dist/scapewatch-planner.user.js). Tampermonkey shows an install page.
3. Play at https://play.scapewatch.com. The script doesn't run in the Steam app.

Tampermonkey checks this repository for new versions and updates the script automatically. To update right away, use **Check for userscript updates** in its menu, then reload the game.

## How it works

- `src/game/connection.js`: reads the game's WebSocket messages and sends the game's normal requests (`task_queue_select`, `task_queue_reorder`).
- `src/core/`: map distances, task helpers and the optimizer (exact for up to 13 rows). This code has no browser dependencies and is unit-tested.
- `src/app/`: settings, route planning and applying changes, data export.
- `src/ui/`: the panel.

Static game data (map, monsters, quests) is fetched live from the game's own `/shared/data/*.json`, so new content needs no update. The panel also shows a notice when the game client is updated.

## Develop

```
npm install
npm test        # unit tests
npm run build   # → dist/scapewatch-planner.user.js (+ .meta.js for update checks)
```

Raise `version` in `package.json` before building a release. Tampermonkey only updates when the version goes up.
