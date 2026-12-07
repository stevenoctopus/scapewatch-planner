# Whole-game simulator, plan search and prices (stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A whole-game simulator in `src/core/sim/` that steps the live account to a finished collection log, a search
over detours that minimises the simulated finish, and per-unit prices from the best plan. They're shown read-only in
the Plan tab. No picker uses them yet.

**Architecture:** Event-driven, deterministic. Rates come from the existing model (`skilling`, `combat`, `raids`,
`rules`, `valuation.rateAt`), held constant between events. Time inside a stretch is split by a small allocation
solver that minimises the latest finish over all goals. Chance drops are tracked as ownership probability. An item
counts as owned once that probability reaches 0.5, which is also an event. The search mutates a list of detours.
Prices are finite differences of the finish time.

**Tech Stack:** Plain ES modules, `node --test`, esbuild via `scripts/build.mjs`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-06-fastest-route-optimizer-design.md`

**Later stages (separate plans, each after this one ships):** 2. pickers use prices, guesses removed, Distance mode
removed (spec §4, §5, §7). 3. "Needs measuring" steps and plan-versus-actual checks (spec §8 "Checking it"). 4. Panel
redesign (spec §8 "Panel redesign").

## Global Constraints

- No default guesses: every number comes from game data, a client formula, or a measurement passed in `ctx.measured`. A track with no source returns `{ known: false, missing: '<what to measure>' }`, never a number.
- Objective: expected finish in calendar hours, and the account plays 24/7 (calendar time = play time).
- Daily items (lucky stamp, bounty seal ×2, master's writ) are a fixed supply added at each daily reset (every 24 h of sim time).
- Raids and the Fortress are modelled as you plus 4 clones, and clones carry no food (as in `core/raids.js`).
- Goal: 100M XP per skill, and 400M XP (level 120) for `slay`, `delve`, `fortify`, `luck` and `alms` (`valuation.targetXp`). Hard cap 500M XP per skill.
- Nothing under `src/core/` may touch `window`, `document` or `fetch`.
- Version: bump `package.json` to `0.43.0` in the last task.

## Review Focus

1. A skill already at or past its goal: the simulation must not stop allocating it, because past-goal XP still feeds Luck (pinned in Task 3).
2. A required track with an unknown rate (Fortify with no measured run): the result is `finishHours: null` with `unknown: ['fortify: …']`, and never `Infinity` shown as a date (pinned in Task 4).
3. A brand-new account (every skill level 1, no gear): the simulation must still terminate and stay under the step limit (pinned in Task 4).
4. The Luck XP per lucky task: the plan pins Luck XP = the task's normal XP, as `valuation.optionValue` counts it (`xp.luck = r.xp / 2`). If telemetry disagrees, this constant is the one to change (pinned in Task 2).
5. A game update adds a skill that the XP table or the goal list doesn't know: it gets skipped with an `unknown` entry and doesn't crash (pinned in Task 2).

---

### Task 1: Simulation state

**Files:**
- Create: `src/core/sim/state.js`
- Test: `test/sim-state.test.js`

**Interfaces:**
- Produces:
  - `initState(p: Player, m: Model) -> SimState` where `SimState = { t: 0, skills: {[s]: {xp, level}}, own: {[key]: prob}, gold, logCount, logTotal, daily: {luckyStamp, bountySeal, mastersWrit}, done: Set<string> }`. `own` keys are `'<bucket>:<itemId>'` for unlocks, `'pet:<skill>'`, `'shiny:<skill>'` and `'log:<source>:<itemId>'`. Everything the player already owns is set to 1.
  - `toPlayer(st: SimState, p: Player) -> Player`: a copy of `p` with the skills, levels and gold from `st`, and every `own` entry with prob ≥ 0.5 written back into `unlocks`, `pets`, `capes`, `collections` and `collectionsCount`. Capes come from XP (50M cape, 100M trim, 400M trim for the five extended skills).
  - `levelFor(xp: number, xpTable) -> number` (cap 120).

- [ ] **Step 1: Write the failing tests**

```js
test('initState copies XP and marks owned things as certain', () => {
  const st = initState(fx.player, m);
  assert.equal(st.skills.brew.xp, 5091);
  assert.equal(st.own['relics:novice_lucky_protractor'], 1);
  assert.equal(st.logCount, 73);
});
test('toPlayer writes capes from XP and owns items at ≥ 0.5', () => {
  const st = initState(fx.player, m);
  st.skills.brew.xp = 100e6; st.skills.luck.xp = 100e6;
  st.own['tools:brew_tool_t1'] = 0.5; st.own['tools:brew_tool_t2'] = 0.49;
  const p = toPlayer(st, fx.player);
  assert.deepEqual(p.capes.brew, { skillCape: true, trimmedCape: true });
  assert.deepEqual(p.capes.luck, { skillCape: true, trimmedCape: false }); // luck trims at 400M
  assert.equal(p.unlocks.tools.brew_tool_t1, true);
  assert.equal(p.unlocks.tools.brew_tool_t2, undefined);
  assert.equal(p.skills.brew.level, 99);
});
test('levelFor caps at 120', () => assert.equal(levelFor(499e6, xpTable), 120));
```

- [ ] **Step 2: Run and confirm they fail.** Run `node --test test/sim-state.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement `initState`, `toPlayer`, `levelFor` in `src/core/sim/state.js`.**
- [ ] **Step 4: Run and confirm they pass.** Run `node --test test/sim-state.test.js`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): simulation state`

### Task 2: Track rates

**Files:**
- Create: `src/core/sim/rates.js`
- Test: `test/sim-rates.test.js`

**Interfaces:**
- Consumes: `toPlayer` (Task 1); `m.valuation.rateAt(p, skill, L, ad)`, `m.combat.bestFight(p, taskId)`, `m.raids.runs(p)`, `luckChanceFor(p, lever, slay, skill, items)` from `core/rules.js`.
- Produces: `trackRates(st, p, m, ctx) -> { [trackId]: Track }`, where
  `Track = { known: true, hours: 1, xp: {[skill]: perHour}, luckXp: perHour, gold: perHour, drops: [{key, perHour}] } | { known: false, missing: string }`.
  Track ids: `'skill:<s>'` for each rollable skilling skill, `'combat:<style>'`, `'delve:<raid>'`, `'fortify'`, `'quests'`.
  `ctx = { ad, levers, measured: { goldPerAction: {[skill:tier]: n}, fortify?: {xpPerHour, secondsPerRun}, chaos?: {...} } }`.

The lucky-task maths is pinned from `docs/mechanics.md` and `valuation.optionValue`. With chance `c`, normal XP per
task `X` and normal task time `τ`, a lucky task takes `τ/2` with no fails and gives `2X` skill XP plus `X` Luck XP.
So:

```
skillXpPerHour = (X/τ)(1 + c) / (1 − c/2)
luckXpPerHour  = (X/τ)  c     / (1 − c/2)
```

For slay, `c` uses the slay cap of 3% and no lever (`luckChanceFor(p, lever, true)`). Gold per hour comes only from
`ctx.measured.goldPerAction`. A gold skill with no measurement gives `gold: 0` and adds `missing` to `ctx.unknownGold`,
so it doesn't use a default. Fortify with no `ctx.measured.fortify` is `{ known: false, missing: 'fortify: record one Fortress run' }`.

- [ ] **Step 1: Write the failing tests**

```js
test('skilling track uses rateAt and the lucky formula', () => {
  const t = trackRates(st, p, m, ctx)['skill:brew'];
  const base = m.valuation.rateAt(p, 'brew', p.skills.brew.level, ctx.ad);
  const c = luckChanceFor(p, ctx.levers.luck || 0, false, 'brew', m.items);
  assert.ok(Math.abs(t.xp.brew - base * (1 + c) / (1 - c / 2)) < 1e-6);
  assert.ok(Math.abs(t.luckXp - base * c / (1 - c / 2)) < 1e-6);
});
test('fortify without a measured run is unknown, not a number', () => {
  assert.deepEqual(trackRates(st, p, m, { ...ctx, measured: {} }).fortify, { known: false, missing: 'fortify: record one Fortress run' });
});
test('a skill missing from activities data is reported, not thrown', () => {
  const r = trackRates({ ...st, skills: { ...st.skills, newskill: { xp: 0, level: 1 } } }, p, m, ctx);
  assert.equal(r['skill:newskill'].known, false);
});
```

- [ ] **Step 2: Run and confirm they fail.** Run `node --test test/sim-rates.test.js`. Expected: FAIL.
- [ ] **Step 3: Implement `trackRates` in `src/core/sim/rates.js`.** Cache by `(trackId, level band, owned-unlock signature)`, because the same rates repeat across thousands of steps.
- [ ] **Step 4: Run and confirm they pass.** Expected: PASS.
- [ ] **Step 5: Commit** `feat(sim): per-track rates from game data and measurements`

### Task 3: Time allocation within a stretch

**Files:**
- Create: `src/core/sim/allocate.js`
- Test: `test/sim-allocate.test.js`

**Interfaces:**
- Produces: `allocate(tracks: {[id]: Track}, need: {xp: {[skill]: n}, luck: n, gold: n}) -> { shares: {[id]: 0..1}, finish: hours }`.

It minimises `T` subject to: the shares sum to 1; for each skill, `T · Σ share·xp[skill] ≥ need.xp[skill]`;
`T · Σ share·luckXp ≥ need.luck`; and `T · Σ share·gold ≥ need.gold`. The algorithm the tests don't fix: give each
skill its own track's time first (`need/xpRate`), then cover the Luck and gold shortfalls with the best one or two
tracks by `luckXp` or `gold` per hour. Try every pair of tracks and keep the smallest `T`. Tracks are allowed to
overshoot a skill's goal.

- [ ] **Step 1: Write the failing tests**

```js
test('independent skills: finish is the sum of hours, shares in proportion', () => {
  const r = allocate({ a: tr({ a: 10 }), b: tr({ b: 10 }) }, { xp: { a: 100, b: 300 }, luck: 0, gold: 0 });
  assert.equal(r.finish, 40); assert.equal(r.shares.a, 0.25);
});
test('luck shortfall is covered by the best luck track, even past its goal', () => {
  const r = allocate({ a: tr({ a: 10 }, 1), b: tr({ b: 10 }, 3) }, { xp: { a: 0, b: 0 }, luck: 30, gold: 0 });
  assert.equal(r.finish, 10); assert.equal(r.shares.b, 1);
});
test('unknown tracks are ignored', () => {
  const r = allocate({ a: tr({ a: 10 }), f: { known: false, missing: 'x' } }, { xp: { a: 10 }, luck: 0, gold: 0 });
  assert.equal(r.finish, 1);
});
```

- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement `allocate`.**
- [ ] **Step 4: Run and confirm they pass.**
- [ ] **Step 5: Commit** `feat(sim): time split that minimises the latest finish`

### Task 4: Event-driven simulation

**Files:**
- Create: `src/core/sim/drops.js`, `src/core/sim/simulate.js`
- Test: `test/sim-simulate.test.js`

**Interfaces:**
- Consumes: Tasks 1–3.
- Produces:
  - `dropRates(st, p, m, shares, tracks) -> [{key, perHour}]`. Pets: XP ÷ 10M per action, shiny 1 in 5. Lucky tools: XP ÷ 1M (lantern ÷ 10M). Monster rares: `1/oneInChance` per kill. Chests and dungeon rares follow `docs/mechanics.md`. It uses only data that already exists, and Fortress and Chaos rares without measurements are skipped and listed as unknown.
  - `simulate(m, p, policy, ctx, opts = {maxSteps: 20000}) -> { finishHours: number|null, timeline: [{t, kind, detail}], unknown: string[], steps }`.
  - `Policy = { detours: [{ id, kind: 'quest'|'farm', target, at: hours }], levers: [{ at: hours, levers }] }`.

Loop: compute the rates, split the time with the allocation, then advance to the earliest of these events: a skill
reaching its next level, a daily reset (`t % 24`), a detour coming due, a lever change, or an item's ownership
probability reaching 0.5 (`P = 1 − e^{−Λ}`). Between events everything is closed form. Each new log entry adds
`10 × Luck level` Luck XP and raises the collector share. The run ends when every goal is met. A required unknown
track gives `finishHours: null`.

- [ ] **Step 1: Write the failing tests**

```js
test('one skilling skill, constant chance: matches hoursToMax within 0.5%', () => { … assert.ok(Math.abs(r.finishHours - h) / h < 0.005); });
test('luck binds: finish equals luck need ÷ luck rate when the other skills finish first', () => { … });
test('unknown fortify rate gives finishHours null and names it', () => {
  const r = simulate(m, p, { detours: [], levers: [] }, { ...ctx, measured: {} });
  assert.equal(r.finishHours, null); assert.ok(r.unknown.some(u => u.startsWith('fortify')));
});
test('level-1 account terminates under maxSteps', () => { const r = simulate(m, fresh, emptyPolicy, ctxAllMeasured); assert.ok(r.steps < 20000); });
test('daily items arrive every 24 h', () => { … count timeline kind === 'daily' over 72 h === 3 });
```

- [ ] **Step 2: Run and confirm they fail.**
- [ ] **Step 3: Implement `dropRates` and `simulate`.**
- [ ] **Step 4: Run and confirm they pass,** and that one full simulation of the fixture account takes under 50 ms (log `steps` and the time).
- [ ] **Step 5: Commit** `feat(sim): event-driven whole-game simulation`

### Task 5: Plan search

**Files:**
- Create: `src/core/sim/optimize.js`
- Test: `test/sim-optimize.test.js`

**Interfaces:**
- Consumes: `simulate` (Task 4).
- Produces: `searchPlan(m, p, ctx, { seed, budgetMs, start: Policy }) -> { policy, result, tried }`. It's resumable: `searchPlan.step(state) -> state` runs one batch of candidates, so the worker can slice the work.

Moves: shift one detour earlier or later (±1 event), add a detour for a quest that unlocks something or for farming a
missing drop, drop a detour, and change one lever by ±1 at one phase. It keeps a move when the finish improves and
restarts from the best plan with a seeded RNG. Candidates whose `finishHours` is null are never chosen over a known
plan.

- [ ] **Step 1: Write the failing tests**

```js
test('never worse than the starting policy', () => { const r = searchPlan(m, p, ctx, { seed: 1, budgetMs: 200, start }); assert.ok(r.result.finishHours <= simulate(m, p, start, ctx).finishHours); });
test('moves a lucky-tool farm detour earlier when luck binds', () => { … assert.ok(r.policy.detours.find(d => d.target === 'tools:fish_lucky').at < start.detours[0].at); });
test('same seed, same plan', () => { assert.deepEqual(searchPlan(..., { seed: 7 }).policy, searchPlan(..., { seed: 7 }).policy); });
```

- [ ] **Step 2: Run and confirm they fail.** **Step 3: Implement.** **Step 4: Run and confirm they pass.** **Step 5: Commit** `feat(sim): plan search over detours and levers`

### Task 6: Prices

**Files:**
- Create: `src/core/sim/prices.js`
- Test: `test/sim-prices.test.js`

**Interfaces:**
- Consumes: `simulate`, the best `policy` (Task 5).
- Produces: `prices(m, p, policy, ctx, keys: string[]) -> {[key]: hoursSavedPerUnit}` for keys `'xp:<skill>'` (Δ 1% of the remaining need, at least 10k), `'log'` (Δ 1 entry), `'gold'` (Δ 10k), `'item:<id>'` (owned) and `'credit'` (Δ 10). The value is `(T0 − T1) / Δ` with the same policy, each perturbed run warm-started from the base run's state at `t = 0`.

- [ ] **Step 1: Write the failing tests**

```js
test('XP in a skill far ahead of schedule is worth ~0 while luck binds', () => assert.ok(px['xp:brew'] < 1e-7));
test('a log entry is worth at least its collector share', () => assert.ok(px.log > 0));
test('prices are null when the base finish is unknown', () => assert.equal(prices(m, p, pol, { ...ctx, measured: {} }, ['log']).log, null));
```

- [ ] **Steps 2–5:** run and confirm they fail, implement, run and confirm they pass, then commit `feat(sim): prices from the best plan`.

### Task 7: Run it in the worker and show it read-only

**Files:**
- Modify: `src/worker/main.js` (create the solver after the model loads, and re-plan on level-up, new unlock, log entry or measurement)
- Create: `src/app/simApp.js` (the slicing loop: `searchPlan.step` in `setTimeout(…, 0)` chunks of at most 30 ms each, plus a `getPlan()` that returns the last `{finishAt: Date, next: timeline.slice(0, 10), unknown}`)
- Modify: `src/ui/panel.js` (Plan tab: one "Whole-game plan" block with the finish date, the next 10 steps and unknowns. It's read-only and there are no new settings.)
- Modify: `package.json` (version `0.43.0`), then rebuild `dist/`
- Test: `test/sim-app.test.js`

**Interfaces:**
- Consumes: `searchPlan`, `prices`.
- Produces: `createSimApp({ conn, getModel, knowledge }) -> { getPlan(), getPrices(), onChange(fn) }`. Stage 2 builds on `getPrices()`.

- [ ] **Step 1: Write the failing test.** `getPlan()` returns `null` before the first solve, and after `await app.solveNow()` on the fixture it returns a `finishAt` that's a `Date`, or `unknown.length > 0`.
- [ ] **Step 2: Run and confirm it fails.** **Step 3: Implement.** **Step 4:** `npm run check` passes (all tests plus the build).
- [ ] **Step 5: Commit** `feat: whole-game plan in the Plan tab (v0.43.0)`
