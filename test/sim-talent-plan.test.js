// Talents by the plan's own solve (src/core/sim/talentPlan.js), on a made-up tree and a made-up solve.
import test from 'node:test';
import assert from 'node:assert/strict';
import { talentPlan, talentUnits, withTree, effectKey, SAMPLING_SIGMAS } from '../src/core/sim/talentPlan.js';

const node = (id, effect, value, requires = ['s'], more = {}) => ({ id, effect, value, requires, ...more });
const m = { raidTrees: {
  fortify: { starter: { id: 's' }, nodes: [
    node('x1', 'fortifyXpPct', 1), node('x2', 'fortifyXpPct', 1), node('k1', 'skillingXpPct', 1), node('k2', 'skillingXpPct', 2, ['k1']),
    node('g1', 'globalXpPct', 1), node('m1', 'moveSpeedPct', 1),
  ] },
  delve: { starter: { id: 's' }, nodes: [node('d1', 'effLevel', 1, ['s'], { skill: 'heft' }), node('d2', 'effLevel', 1, ['s'], { skill: 'life' })] },
} };
const byId = {};
for (const t in m.raidTrees) for (const n of m.raidTrees[t].nodes) byId[n.id] = n;
// hours each unit of an effect saves in the made-up solve (additive)
const W = { fortifyXpPct: 0.01, skillingXpPct: 0.5, globalXpPct: 1.5, moveSpeedPct: 0.5, 'effLevel:heft': 0.2, 'effLevel:life': 0 };
const sumOf = q => { let s = 0; for (const t in q.raidTrees) for (const id of q.raidTrees[t].allocated || []) s += W[effectKey(byId[id])] * byId[id].value; return s; };
const account = (fortify, fl, delve = ['d2'], dl = 1) => ({ skills: { fortify: { level: fl }, delve: { level: dl } }, raidTrees: { fortify: { allocated: fortify }, delve: { allocated: delve } } });

test('talentUnits: one solve per effect, the hours a unit saves; an effect all held is measured by taking one off', async () => {
  const p = account(['x1', 'x2'], 2);
  let n = 0;
  const u = await talentUnits(m, p, 'fortify', 100 - sumOf(p), q => { n++; return 100 - sumOf(q); });
  assert.equal(n, 4);
  for (const k of ['fortifyXpPct', 'skillingXpPct', 'globalXpPct', 'moveSpeedPct']) assert.ok(Math.abs(u[k] - W[k]) < 1e-12, k);
  assert.deepEqual(withTree(p, 'fortify', ['g1']).raidTrees.fortify.allocated, ['g1']);
  assert.deepEqual(p.raidTrees.fortify.allocated, ['x1', 'x2']);
});

test('nothing to place and no re-spec due: the tree is left alone and only the account itself is solved', async () => {
  const r = await talentPlan(m, account(['x1', 'x2'], 2, ['d2'], 1), q => 100 - sumOf(q), { creditHours: 0 });
  assert.equal(r.solves, 1);
  for (const t of ['fortify', 'delve']) { assert.equal(r.trees[t].units, null); assert.deepEqual(r.trees[t].refunds, []); assert.deepEqual(r.trees[t].allocations, []); }
});

test('new points go on top of what is held, to the effect the solve values most; no refund when no re-spec is due', async () => {
  const r = await talentPlan(m, account(['x1', 'x2'], 3), q => 100 - sumOf(q), { creditHours: 0 });
  const f = r.trees.fortify;
  assert.deepEqual(f.refunds, []);
  assert.deepEqual(f.allocations, ['g1']);
  assert.equal(f.respec, false);
  assert.equal(f.weighed, false);
  assert.ok(Math.abs(f.keepHours - (100 - 0.02 - 1.5)) < 1e-9);
});

test('a re-spec due: made when the solved gain beats its refunds at the credit price, and only for the swaps that do', async () => {
  const solve = q => 100 - sumOf(q);
  // held: two Fortify XP nodes (0.01 h each). Free credits: both swapped for the best two.
  const free = (await talentPlan(m, account(['x1', 'x2'], 2), solve, { creditHours: 0, respec: { fortify: true } })).trees.fortify;
  assert.equal(free.respec, true);
  assert.deepEqual(free.refunds.slice().sort(), ['x1', 'x2']);
  assert.equal(free.credits, 6);
  assert.ok(Math.abs(free.gain - (1.5 + 0.5 - 0.02)) < 1e-9);
  // a credit worth 1 h: a swap must gain more than 3 h; none does, so nothing is refunded and nothing is weighed
  const dear = (await talentPlan(m, account(['x1', 'x2'], 2), solve, { creditHours: 1, respec: { fortify: true } })).trees.fortify;
  assert.equal(dear.respec, false);
  assert.deepEqual(dear.refunds, []);
  // a credit worth 0.4 h (1.2 h a refund): global XP for a Fortify XP node gains 1.49 (taken), the next gains 0.49 (not)
  const mid = (await talentPlan(m, account(['x1', 'x2'], 2), solve, { creditHours: 0.4, respec: { fortify: true } })).trees.fortify;
  assert.equal(mid.respec, true);
  assert.equal(mid.refunds.length, 1);
  assert.deepEqual(mid.allocations, ['g1']);
  assert.ok(Math.abs(mid.cost - 1.2) < 1e-12);
});

test('the decision is the two solves\', not the units\': a re-spec the units like but the solve does not is not made', async () => {
  // the solve pays global XP only for the first node tried alone (units see 1.5), but nothing once it replaces a held node
  const solve = q => { const a = q.raidTrees.fortify.allocated; return 100 - (a.includes('g1') && a.includes('x1') && a.includes('x2') ? 1.5 : 0) - 0.01 * a.filter(id => id[0] === 'x').length; };
  const r = (await talentPlan(m, account(['x1', 'x2'], 2), solve, { creditHours: 0, respec: { fortify: true } })).trees.fortify;
  assert.equal(r.weighed, true);
  assert.equal(r.respec, false);
  assert.deepEqual(r.refunds, []);
  assert.ok(r.gain <= 0);
});

test('sampled solves: a re-spec counts only when its gain is above 3 standard errors of the difference of two finishes', async () => {
  // the free re-spec gains 1.98 h; each finish carries a sampling error (hours)
  const withErr = se => q => ({ finish: 100 - sumOf(q), sampling: se });
  const sure = (await talentPlan(m, account(['x1', 'x2'], 2), withErr(0.1), { creditHours: 0, respec: { fortify: true } })).trees.fortify;
  assert.equal(sure.respec, true);
  assert.ok(Math.abs(sure.noise - SAMPLING_SIGMAS * 0.1) < 1e-12);
  const inNoise = (await talentPlan(m, account(['x1', 'x2'], 2), withErr(0.5), { creditHours: 0, respec: { fortify: true } })).trees.fortify;
  assert.equal(inNoise.weighed, true);
  assert.equal(inNoise.respec, false); // 1.98 h against 3 × √2 × 0.5 = 2.12 h
  assert.deepEqual(inNoise.refunds, []);
  assert.ok(Math.abs(inNoise.gain - 1.98) < 1e-9);
  // the free points still go on top
  const grown = (await talentPlan(m, account(['x1'], 2), withErr(0.5), { creditHours: 0 })).trees.fortify;
  assert.deepEqual(grown.allocations, ['g1']);
});

test('no finish: an error, no plan', async () => {
  assert.ok((await talentPlan(m, account([], 2), () => null)).error);
});
