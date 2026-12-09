// Replays: recorded play held against the simulator's own numbers.
//
// The planner's export records every skilling action of one account with its start time, its length and its place
// (recorded.actions), and kills, deaths and raid events (recorded.results). That is one account's play: it proves no
// rule, but a rule read wrongly shows up as walks that do not fit. Here: the walks between tasks. The time between
// the end of the last action at one place and the start of the first at the next is a walk along the game's route,
// when nothing else went on in between; it is held against the route's length at the speeds the account can have
// had then. A pause in a task is held the same way against the way to the nearest bank and back (rule bank.trips),
// and the actions before it are counted, to see what filled the bag.

/**
 * The walks in recorded `actions` ([{ t (ms, the action's start), duration (s), nodeId }], in order): one for every
 * two actions in a row at different places, unless one of `others` ([{ t }]: kills, deaths, raid events) falls
 * between them. Returns [{ from, to, at (ms, when the walk began), seconds }].
 */
export function walkGaps(actions, others = []) {
  const out = [], marks = others.map(o => o.t).sort((a, b) => a - b);
  let m = 0;
  for (let i = 1; i < actions.length; i++) {
    const a = actions[i - 1], b = actions[i];
    while (m < marks.length && marks[m] <= a.t) m++;
    if (a.nodeId === b.nodeId || (m < marks.length && marks[m] <= b.t)) continue;
    const at = a.t + a.duration * 1000;
    out.push({ from: a.nodeId, to: b.nodeId, at, seconds: (b.t - at) / 1000 });
  }
  return out;
}

/**
 * The level of `skill` over time, as far as the recorded actions tell: at(ms) → { low, high }. An action of the
 * skill carries its level; between two of them the level lies between theirs, before the first between 1 and its
 * level, after the last between its level and `now` (the level at the export).
 */
export function levelsOverTime(actions, skill, { now }) {
  const known = actions.filter(a => a.skill === skill).map(a => [a.t, a.level]);
  return ms => {
    let low = 1, high = now;
    for (const [t, level] of known) {
      if (t === ms) return { low: level, high: level };
      if (t < ms) low = level; else { high = level; break; }
    }
    return { low, high: Math.max(low, high) };
  };
}

/**
 * speedAt for replayWalks, from what is known of the account: movementSpeed(level) is the game's, levelAt(ms) →
 * { low, high } the Vigor level of then (levelsOverTime), `boost` the levels its pets, capes and tools add now and
 * `bonus` the sum of its move bonuses now. Both were gained on the way, so the slowest speed counts neither.
 */
export const speedBracket = (movementSpeed, levelAt, { boost = 0, bonus = 0 } = {}) => ms => {
  const { low, high } = levelAt(ms);
  return { low: movementSpeed(low), high: movementSpeed(high + boost) * (1 + bonus) };
};

/**
 * Hold each walk of `gaps` against its route: distance(from, to) in px (null where there is no route),
 * speedAt(ms) → { low, high } px a second (the slowest and the fastest the account can have walked then), slack:
 * seconds a walk may be off (the game's ticks). A walk `fits` when its time lies between the route at the fastest
 * and at the slowest speed; `faster` points at a movement potion or a teleport, `slower` at something else going
 * on. Returns { walks: [{ ...gap, pixels, fastest, slowest, verdict }], counts, ratio: { median, low, high } } with
 * ratio the fitting walks' measured time over the time at the middle speed.
 */
export function replayWalks(gaps, { distance, speedAt, slack = 1 }) {
  const walks = [], counts = {}, ratios = [];
  for (const gap of gaps) {
    const pixels = distance(gap.from, gap.to);
    let walk;
    if (!(pixels > 0)) walk = { ...gap, pixels: null, fastest: null, slowest: null, verdict: 'no route' };
    else {
      const { low, high } = speedAt(gap.at), fastest = pixels / high, slowest = pixels / low;
      const verdict = gap.seconds < fastest - slack ? 'faster' : gap.seconds > slowest + slack ? 'slower' : 'fits';
      walk = { ...gap, pixels, fastest, slowest, verdict };
      if (verdict === 'fits') ratios.push(gap.seconds / (pixels / ((low + high) / 2)));
    }
    walks.push(walk);
    counts[walk.verdict] = (counts[walk.verdict] || 0) + 1;
  }
  ratios.sort((a, b) => a - b);
  const n = ratios.length, median = n ? (ratios[Math.floor((n - 1) / 2)] + ratios[Math.floor(n / 2)]) / 2 : null;
  return { walks, counts, ratio: { median, low: n ? ratios[0] : null, high: n ? ratios[n - 1] : null } };
}

/**
 * How long recorded actions took against the length the game's own sums gave them (`duration`): one for every two
 * actions in a row at the same place and of the same activity. Returns [{ skill, predicted (s), off (s, the time to
 * the next action less `predicted`) }]; a bank trip or a wait shows as a large `off`.
 */
export function actionLengths(actions) {
  const out = [];
  for (let i = 1; i < actions.length; i++) {
    const a = actions[i - 1], b = actions[i];
    if (a.nodeId === b.nodeId && a.activityId === b.activityId && a.skill === b.skill) out.push({ skill: a.skill, predicted: a.duration, off: (b.t - a.t) / 1000 - a.duration });
  }
  return out;
}

/**
 * The pauses in recorded `actions`: two actions in a row at the same place with more than `least` seconds between
 * the end of the one and the start of the other, and none of `others` in between. In the shape of walkGaps, from
 * the place to itself, so replayWalks can hold each against the way to the bank and back; `index` is the action
 * before the pause.
 */
export function pauses(actions, others = [], { least = 2 } = {}) {
  const out = [], marks = others.map(o => o.t).sort((a, b) => a - b);
  let m = 0;
  for (let i = 1; i < actions.length; i++) {
    const a = actions[i - 1], b = actions[i];
    while (m < marks.length && marks[m] <= a.t) m++;
    if (a.nodeId !== b.nodeId || (m < marks.length && marks[m] <= b.t)) continue;
    const at = a.t + a.duration * 1000, seconds = (b.t - at) / 1000;
    if (seconds > least) out.push({ from: a.nodeId, to: b.nodeId, at, seconds, index: i - 1 });
  }
  return out;
}

/**
 * What went before each bank trip: `trips` are the indexes of the actions after which the account went to the
 * bank (in order). Counted from where the bag was last empty, the arrival at the place or the trip before:
 * [{ index, skill, activityId, nodeId, actions, successes, unknown }]. An action's outcome is the recorded result
 * of its skill within `slack` seconds of its end (`results`: [{ t (ms), skill, success }]; entries with a `kind`
 * are fights); `unknown` counts the actions with no result found.
 */
export function beforeTrips(actions, results, trips, { slack = 1.5 } = {}) {
  const outcomes = results.filter(r => !r.kind), out = [], wanted = new Set(trips);
  let r = 0, count = { actions: 0, successes: 0, unknown: 0 };
  for (let i = 0; i < actions.length; i++) {
    const a = actions[i], end = a.t + a.duration * 1000;
    if (i > 0 && actions[i - 1].nodeId !== a.nodeId) count = { actions: 0, successes: 0, unknown: 0 };
    while (r < outcomes.length && outcomes[r].t < end - slack * 1000) r++;
    const found = r < outcomes.length && outcomes[r].t <= end + slack * 1000 && outcomes[r].skill === a.skill ? outcomes[r++] : null;
    count.actions++;
    if (!found) count.unknown++; else if (found.success) count.successes++;
    if (wanted.has(i)) { out.push({ index: i, skill: a.skill, activityId: a.activityId, nodeId: a.nodeId, ...count }); count = { actions: 0, successes: 0, unknown: 0 }; }
  }
  return out;
}

/**
 * Which rounding explains the XP a server paid. `gains`: one skill's gains in a row with none missing,
 * [{ amount (the XP the game's sums give, unrounded), paid (the whole XP the server added) }]. Returns how many
 * gains each reading explains: { gains, carry, down, nearest, up }. `carry`: the amount is added unrounded, the
 * whole part is paid and the fraction is kept for the next gain. The fraction the first gain met is not known, so
 * every start that explains the run so far is kept; a gain no start explains is not counted and the count goes on
 * from what that gain shows.
 */
export function roundingFits(gains) {
  const out = { gains: gains.length, carry: 0, down: 0, nearest: 0, up: 0 }, eps = 1e-9;
  let low = 0, high = 1; // the fraction held before the gain lies in [low, high)
  for (const { amount, paid } of gains) {
    const whole = Math.floor(amount + eps), part = Math.max(0, amount - whole);
    if (paid === whole) out.down++;
    if (paid === Math.round(amount)) out.nearest++;
    if (paid === Math.ceil(amount - eps)) out.up++;
    if (paid !== whole && paid !== whole + 1) { low = 0; high = 1; continue; }
    const over = paid === whole + 1, from = over ? 1 - part : 0, to = over ? 1 : 1 - part;
    let a = Math.max(low, from), b = Math.min(high, to);
    if (a < b - eps || (part < eps && !over)) out.carry++; else { a = from; b = to; }
    low = Math.max(0, a + part - (over ? 1 : 0)); high = Math.min(1, b + part - (over ? 1 : 0));
  }
  return out;
}
