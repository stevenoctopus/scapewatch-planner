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
