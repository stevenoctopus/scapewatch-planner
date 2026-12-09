// The simulator on the real game (src/solver/sim/game.js). Skips where the game's files are missing.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

const skip = logMissing() || false;

test('a fresh account: five rows, 200 credits, the game\'s own Lucky chance, and every rollable skill on offer', { skip }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 3 });
  assert.equal(sim.queue.rowCount(), 5);
  assert.equal(sim.credits, g.G.STARTING_REROLL_CREDITS);
  const odds = sim.queue.skillingOdds();
  const skills = new Set([...odds.keys()].map(k => k.split('/')[0]));
  assert.equal(skills.size, 15);
  assert.ok(Math.abs([...odds.values()].reduce((a, b) => a + b, 0) - 1) < 1e-9);
  // each skill has the same share while no lever is set
  const fish = [...odds].filter(([k]) => k.startsWith('fish/')).reduce((t, [, p]) => t + p, 0);
  assert.ok(Math.abs(fish - 1 / 15) < 1e-9);
  // only the Feeble master, and only mobs of Slay level 1
  assert.throws(() => sim.queue.slayOdds('tier2'), /Slay 30/);
  for (const id of sim.queue.slayOdds('tier1').keys()) assert.ok(logData().encounters.find(e => e.taskId === id).slayRequired <= 1, id);
  // a base task is 30 to 90 actions (total level 39: Life starts at 10)
  assert.equal(sim.d.getTotalLevel(), 39);
  assert.deepEqual(sim.queue.sizeRange('fish/raw_shrimp'), { min: 30, max: 90 });
});

test('playing the queue\'s skilling tasks as they come: time passes, levels come, credits add up', { skip }, () => {
  const sim = gameSim(game(), logData(), { seed: 11 });
  let tasks = 0, lucky = 0;
  while (tasks < 60) {
    const row = sim.queue.newRow('skills', 'tier1');
    const task = row.options.find(o => o.kind === 'skilling');
    const r = sim.runTask(task);
    assert.ok(r.progress >= task.quantity);
    tasks++; lucky += task.lucky ? 1 : 0;
  }
  assert.equal(sim.credits, 200 + 60);
  // the actions' own time, and on top of it the walks to the tasks and the bank trips
  const acting = sim.clock - sim.walked.seconds;
  assert.ok(acting > 60 * 30 * 9 && acting < 60 * 90 * 10 / 0.6, 'seconds ' + acting);
  assert.ok(sim.walked.seconds > 0 && sim.walked.pixels > 60 * 100, 'walked ' + sim.walked.pixels + ' px');
  assert.ok(sim.d.getTotalLevel() > 39);
  assert.ok(sim.book.owned.size >= 5, 'entries ' + sim.book.owned.size);
  assert.equal(sim.account.entries, sim.book.owned.size);
  assert.equal(sim.d.collectionsCount, sim.book.owned.size);
});
