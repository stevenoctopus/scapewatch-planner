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
this repository: `SW_WIKI_DATA/activities.json` (default `/mnt/project-files/data/wiki`).

    node scripts/log-check.mjs    # builds the log; prints how entries are earned and which rest on unsettled rules

### When the game updates

`collectionLog` throws if the game's sections, counts or rates no longer agree with the list, naming the section.
Update `total.json` with the new `collectionsTotal` once the list agrees with the game's counter again, and re-read
the wiki's activity tables if activities changed.
