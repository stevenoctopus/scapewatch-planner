// Playing a simulation with a policy: the loop around the task queue.
//
// How the game moves (rule queue.rows; sim/queue.js): a task is always being done. When it ends, by its last
// action, a skip or a death, the top row's picked task starts at once and a new row comes in. So a choice on the
// rows is always made while a task goes on: here the policy is asked as each task starts, with the queue full and
// the new row in sight, and what it sets then stands when that task ends. A policy that could choose after seeing
// how the task ended would know more than a player can; this loop gives it no such look.
// The policy plays through the simulation's own moves (sim/play.js, sim/queue.js): picks, drags, rerolls, the
// lane, the master, the bar, the daily tools, levers, and all that is done beside the queue.

/**
 * Play `sim` (sim/game.js gameSim, or any simulation with a `queue` and a `task`) with `policy`:
 * { choose(sim) }, asked once to start when no task is being done, then as each task starts (sim.task is the task
 * being done). Ends when the log is full, after `tasks` tasks, once `seconds` have been played (looked at between
 * tasks), or when until(sim) holds. The task that would be next stays on sim.task, so play can go on.
 * Returns { tasks, seconds, deaths, full, steps: [{ at (the clock as the task started), task, seconds, died, entries }] }.
 */
export function play(sim, policy, { tasks = Infinity, seconds = Infinity, until = null } = {}) {
  const out = { tasks: 0, seconds: 0, deaths: 0, full: false, steps: [] }, queue = sim.queue, start = sim.clock;
  const over = () => (out.full = sim.book.left === 0) || out.tasks >= tasks || sim.clock - start >= seconds || !!(until && until(sim));
  while (!over()) {
    queue.fill();
    if (!sim.task) { policy.choose(sim); sim.task = queue.advance(); queue.fill(); }
    policy.choose(sim);
    const task = sim.task, at = sim.clock, r = sim.runTask(task);
    out.steps.push({ at, task, seconds: sim.clock - at, died: !!r.died, entries: r.entries });
    out.tasks++;
    if (r.died) out.deaths++;
    sim.task = queue.advance({ death: !!r.died });
  }
  out.seconds = sim.clock - start;
  return out;
}

/** The plain policy: in every row the first task of the kind the lane toggle is on. No reroll, no lever, no tool. */
export function firstOfLane() {
  return {
    choose(sim) {
      const kind = sim.queue.lane === 'slay' ? 'slay' : 'skilling';
      sim.queue.rows.forEach((row, i) => { const at = row.options.findIndex(o => o.kind === kind); if (at >= 0) sim.queue.pick(i, at); });
    },
  };
}
