// Talent points in the simulator (src/solver/sim/talents.js and play.js): what the account can allocate, under the
// game's own checks (its RaidTreeEffects module: a point a level of the tree's skill, a node's level, the node
// before it).
import test from 'node:test';
import assert from 'node:assert/strict';
import { newSim } from '../src/solver/sim/play.js';
import { talentState, allocateTalent } from '../src/solver/sim/talents.js';
import { fortressOdds } from '../src/solver/sim/fortress.js';
import { gameSim } from '../src/solver/sim/game.js';
import { game, logData, logMissing } from './solver/game.js';

import { seq, G, SKILLS, client, scripted } from './solver/fights.js';

// a tree of four nodes after the starter: a, b after a, c after the starter at level 3, d after b
const NODES = [{ id: 'f1', requires: ['f0'] }, { id: 'f2', requires: ['f1'] }, { id: 'f3', requires: ['f0'], requiresLevel: 3 }, { id: 'f4', requires: ['f2'] }];
const trees = { // the checks as the game's module makes them
  getTree: tree => (tree === 'fortify' ? { starter: { id: 'f0' }, nodes: NODES } : null),
  pointsAvailable: level => Math.max(0, level || 1),
  pointsSpent: held => (held && held.length) || 0,
  validateAllocate(tree, id, held, level) {
    const node = NODES.find(n => n.id === id);
    if (!node || tree !== 'fortify') return { ok: false, reason: 'unknown_node' };
    if (held.includes(id)) return { ok: false, reason: 'already_allocated' };
    if (node.requiresLevel && (level || 1) < node.requiresLevel) return { ok: false, reason: 'level_required' };
    if (held.length >= Math.max(0, level || 1)) return { ok: false, reason: 'no_points' };
    return node.requires.every(r => r === 'f0' || held.includes(r)) ? { ok: true } : { ok: false, reason: 'prereq' };
  },
};

test('what can be allocated: a point a level, less those spent; the nodes the game\'s own check lets through', () => {
  const d = { raidTrees: { fortify: { allocated: [] } } };
  assert.deepEqual(talentState(trees, d, 1, 'fortify'), { have: 1, spent: 0, open: ['f1'] });
  assert.deepEqual(talentState(trees, d, 3, 'fortify'), { have: 3, spent: 0, open: ['f1', 'f3'] });
  d.raidTrees.fortify.allocated = ['f1'];
  assert.deepEqual(talentState(trees, d, 1, 'fortify'), { have: 1, spent: 1, open: [] }); // no point left
  assert.deepEqual(talentState(trees, d, 2, 'fortify'), { have: 2, spent: 1, open: ['f2'] });
  // an account whose client copy has no trees yet has spent nothing
  assert.deepEqual(talentState(trees, {}, 1, 'fortify'), { have: 1, spent: 0, open: ['f1'] });
});

test('allocating a node adds it to the tree; what the game refuses throws with the game\'s reason', () => {
  const d = {};
  allocateTalent(trees, d, 2, 'fortify', 'f1');
  assert.deepEqual(d.raidTrees.fortify.allocated, ['f1']);
  assert.throws(() => allocateTalent(trees, d, 2, 'fortify', 'f4'), /talent f4 cannot be allocated \(prereq\)/);
  allocateTalent(trees, d, 2, 'fortify', 'f2');
  assert.throws(() => allocateTalent(trees, d, 2, 'fortify', 'f4'), /no_points/);
  assert.deepEqual(d.raidTrees.fortify.allocated, ['f1', 'f2']);
});

test('in play: the points are the level of the tree\'s skill, and a node allocated counts from the next action on', () => {
  // the client copy's action time reads the tree, as the game's does: a second less with f1
  const d = client({ actionDurationFor() { return (this.raidTrees && this.raidTrees.fortify.allocated.includes('f1')) ? 4 : 5; } });
  const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20 };
  const sim = newSim({ G, d, skills: [...SKILLS, 'fortify'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map([['fish/raw_crab', crab]]), entries: [], uniform: seq(0.5),
    modules: { ...scripted([], []), RaidTreeEffects: trees } });
  assert.deepEqual(sim.talents('fortify'), { have: 1, spent: 0, open: ['f1'] });
  assert.equal(sim.act('fish/raw_crab').seconds, 5);
  sim.talent('fortify', 'f1');
  assert.deepEqual(sim.talents('fortify'), { have: 1, spent: 1, open: [] });
  assert.equal(sim.act('fish/raw_crab').seconds, 4);
  assert.throws(() => sim.talent('fortify', 'f2'), /no_points/);
});

test('on the real game: a new account has one point in each tree and six nodes open in each; a node needs the one before it', { skip: logMissing() || false }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 1 });
  for (const tree of ['fortify', 'delve']) {
    const t = sim.talents(tree);
    assert.deepEqual([t.have, t.spent, t.open.length], [1, 0, 6], tree);
  }
  const before = sim.d._getTalentEffects().moveSpeedPct, first = sim.talents('fortify').open[0];
  sim.talent('fortify', first);
  assert.ok(sim.d._getTalentEffects().moveSpeedPct > before); // the first ring of the Fortify tree is movement speed
  assert.deepEqual(sim.talents('fortify').open, []);
  assert.throws(() => sim.talent('fortify', first), /already_allocated/);
});

test('what the simulator keeps of the client copy\'s figures is dropped when told the copy was changed from outside (touch)', () => {
  const d = client({ actionDurationFor() { return (this.raidTrees && this.raidTrees.fortify.allocated.includes('f1')) ? 4 : 5; } });
  const crab = { skill: 'fish', id: 'raw_crab', tier: 0, level: 1, kind: 'gathering', xp: 20 };
  const sim = newSim({ G, d, skills: [...SKILLS, 'fortify'], xpTable: { 1: 0, 2: 30, 3: 100, 4: 300, 5: 900 }, activities: new Map([['fish/raw_crab', crab]]), entries: [], uniform: seq(0.5),
    modules: { ...scripted([], []), RaidTreeEffects: trees } });
  assert.equal(sim.act('fish/raw_crab').seconds, 5);
  d.raidTrees = { fortify: { allocated: ['f1'] } }; // as a plan does that tries a step on the account
  sim.touch();
  assert.equal(sim.act('fish/raw_crab').seconds, 4);
});

test('on the real game: Fortress odds count what the client copy holds when they are asked, also what was changed from outside: the Fortify XP talents', { skip: logMissing() || false }, () => {
  const g = game(), sim = gameSim(g, logData(), { seed: 1 }), R = g.modules.RaidTreeEffects;
  const party = { you: 'fish', clones: ['fish', 'fish', 'forage', 'invoke'] };
  const before = fortressOdds(sim, party, { runs: 3, seed: 2 });
  const insight = R.getTree('fortify').nodes.filter(n => n.effect === 'fortifyXpPct' && !n.requiresLevel);
  sim.d.raidTrees = { ...sim.d.raidTrees, fortify: { allocated: insight.map(n => n.id) } };
  const after = fortressOdds(sim, party, { runs: 3, seed: 2 });
  // the same runs, their action XP up by the nodes' sum (the XP of waves survived is no action's)
  assert.equal(after.seconds, before.seconds);
  const pct = insight.reduce((t, n) => t + n.value, 0);
  assert.ok(pct >= 5 && after.xp > before.xp * (1 + pct / 100 * 0.5) && after.xp <= before.xp * (1 + pct / 100) + 1e-6, before.xp + ' then ' + after.xp);
});
