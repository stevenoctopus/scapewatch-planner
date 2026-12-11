// The solver's linear programme solver (src/solver/lp): hand-made programmes with known answers, and the check that
// turns row prices into a proven lower bound.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { solveLP, checkBound, orElse, faulted } from '../src/solver/lp/lp.js';

const near = (a, b, eps = 1e-7) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const row = (coefs, op, b) => ({ a: coefs.map((v, j) => [j, v]).filter(([, v]) => v !== 0), op, b });

test('one skill, one activity: the hours are the need over the rate', () => {
  // 100M XP at 250k XP an hour
  const r = solveLP({ cost: [1], rows: [row([250000], '>=', 100e6)] });
  assert.equal(r.status, 'optimal');
  near(r.value, 400); near(r.x[0], 400); near(r.bound, 400);
  near(r.y[0], 1 / 250000); // an XP point is worth 1/250,000 of an hour
});

test('two needs, one activity serving both: only the slower need costs time', () => {
  // a mob gives 40k Slay XP and 0.02 hazard on a drop per hour; needs: 1M XP (25 h) and hazard 1 (50 h)
  const r = solveLP({ cost: [1], rows: [row([40000], '>=', 1e6), row([0.02], '>=', 1)] });
  near(r.value, 50);
  near(r.y[0], 0); near(r.y[1], 50);
});

test('the classic diet programme and its prices', () => {
  // minimise 2x + 3y s.t. x + 2y >= 8, 3x + y >= 9, x, y >= 0. Optimum at (2, 3): 13. Prices 7/5 and 1/5.
  const r = solveLP({ cost: [2, 3], rows: [row([1, 2], '>=', 8), row([3, 1], '>=', 9)] });
  near(r.value, 13); near(r.x[0], 2); near(r.x[1], 3);
  near(r.y[0], 7 / 5); near(r.y[1], 1 / 5);
  near(r.bound, 13);
});

test('a material balance: a free conversion is limited by what the time activity makes', () => {
  // columns: hours mining (10 ore an hour), crafts (instant, uses 2 ore, gives 5 XP). Need 100 XP.
  // 20 crafts, 40 ore, 4 hours.
  const r = solveLP({ cost: [1, 0], rows: [row([10, -2], '>=', 0), row([0, 5], '>=', 100)] });
  near(r.value, 4); near(r.x[1], 20);
  near(r.bound, 4);
});

test('<= and = rows, and a cap that binds', () => {
  // two ways to earn: a fast one capped at 3 hours and a slow one. Need 100 at rates 20 and 5; x0 <= 3.
  const r = solveLP({ cost: [1, 1], rows: [row([20, 5], '>=', 100), row([1, 0], '<=', 3)] });
  near(r.value, 3 + 40 / 5); near(r.x[0], 3); near(r.x[1], 8);
  assert.ok(r.y[1] <= 0, 'the cap\'s price is negative: one more capped hour saves time');
  near(r.bound, 11);
  const e = solveLP({ cost: [1, 2], rows: [row([1, 1], '=', 10), row([1, 0], '<=', 4)] });
  near(e.value, 4 + 2 * 6);
});

test('badly scaled rows (a chance of 2e-8 per XP beside a need of 4e8 XP) still solve exactly', () => {
  // XP rate 3e5 an hour: the shiny pet needs hazard 1 at 2e-8 per XP (50M XP), the cape needs 4e8 XP
  const r = solveLP({ cost: [1], rows: [row([3e5 * 2e-8], '>=', 1), row([3e5], '>=', 4e8)] });
  near(r.value, 4e8 / 3e5);
  near(r.bound, 4e8 / 3e5);
});

test('degenerate and redundant rows do not cycle', () => {
  const rows = [row([1, 1, 1], '>=', 1), row([1, 1, 1], '>=', 1), row([1, 0, 0], '>=', 0), row([0, 1, 0], '>=', 0), row([1, 1, 0], '>=', 1), row([2, 2, 2], '>=', 2)];
  const r = solveLP({ cost: [1, 1, 1], rows });
  near(r.value, 1);
});

test('an impossible programme is infeasible, a free ride is unbounded', () => {
  assert.equal(solveLP({ cost: [1], rows: [row([1], '<=', 2), row([1], '>=', 3)] }).status, 'infeasible');
  assert.equal(solveLP({ cost: [-1], rows: [row([1], '>=', 1)] }).status, 'unbounded');
  // a need nothing supplies
  assert.equal(solveLP({ cost: [1], rows: [row([0], '>=', 1)] }).status, 'infeasible');
});

test('checkBound proves a bound from any valid prices and refuses to overstate from invalid ones', () => {
  const p = { cost: [2, 3], rows: [row([1, 2], '>=', 8), row([3, 1], '>=', 9)] };
  near(checkBound(p, [7 / 5, 1 / 5]).bound, 13);        // the exact prices prove the optimum
  near(checkBound(p, [1, 0]).bound, 8);                 // weaker prices prove less, still validly
  assert.equal(checkBound(p, [-5, 0]).bound, 0);        // a wrong-signed price is dropped
  // prices that overcharge a column are scaled down until they fit: (2, 0) prices column 1 at 4 > 3
  const scaled = checkBound(p, [2, 0]);
  near(scaled.bound, 2 * 8 * 0.75); assert.ok(scaled.excess > 0);
  assert.ok(scaled.bound <= 13);
  // with upper limits the overrun is charged instead: x1 <= 10 costs (4 - 3) * 10
  near(checkBound({ ...p, upper: [10, 10] }, [2, 0]).bound, 16 - 10);
  // a zero-cost column (an instant conversion: 2 of what column 1 makes into 5 of what is needed) cannot be scaled
  // to fit. Its overrun is moved onto the price of what it uses, which the column that makes that then has to fit.
  const free = { cost: [1, 0], rows: [row([10, -2], '>=', 0), row([0, 5], '>=', 100)] };
  near(checkBound(free, [0.1, 0.04]).bound, 4);         // the exact prices: 20 conversions, 4 units of time
  const off = checkBound(free, [0.1, 0.04 * (1 + 1e-12)]); // the rounding a solver leaves behind
  near(off.bound, 4, 1e-9); assert.ok(off.bound <= 4);
  for (const j of [0, 1]) assert.ok(free.rows.reduce((t, r, i) => t + off.y[i] * (r.a.find(([k]) => k === j) || [j, 0])[1], 0) <= free.cost[j] + 1e-15, 'column ' + j + ' fits the returned prices');
  const wild = checkBound(free, [0, 1]);                // even from wild prices the result is a bound that holds
  assert.ok(wild.bound <= 4 + 1e-12 && wild.bound > 0 && wild.excess === 5);
  // a zero-cost column that uses nothing has no such price to take its overrun: nothing is proven
  assert.equal(checkBound({ cost: [1, 0], rows: [row([1, 5], '>=', 100)] }, [1]).bound, -Infinity);
});

test('random programmes: the proven bound never exceeds the value, and equals it at the optimum', () => {
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 200; k++) {
    const n = 2 + Math.floor(rnd() * 5), m = 1 + Math.floor(rnd() * 6);
    const cost = Array.from({ length: n }, () => 0.5 + rnd() * 3);
    const rows = Array.from({ length: m }, () => row(Array.from({ length: n }, () => (rnd() < 0.3 ? 0 : rnd() * 10 ** Math.floor(rnd() * 6 - 3))), '>=', rnd() * 10 ** Math.floor(rnd() * 6)));
    const r = solveLP({ cost, rows });
    if (r.status !== 'optimal') { assert.ok(rows.some(q => q.a.length === 0), 'only an empty row can be infeasible here'); continue; }
    for (const s of r.slack) assert.ok(s >= -1e-6 * Math.max(1, ...rows.map(q => q.b)), 'x must be feasible');
    assert.ok(r.bound <= r.value * (1 + 1e-9) + 1e-9, 'bound ' + r.bound + ' above value ' + r.value);
    near(r.bound, r.value, 1e-6);
  }
});

test('the working table is built again from the programme\'s own numbers as the solve goes: after every pivot it gives the same answers', () => {
  // `every`: the pivots between two rebuilds (a rebuild throws away the round-off the pivots have piled up)
  const diet = { cost: [2, 3], rows: [row([1, 2], '>=', 8), row([3, 1], '>=', 9)] };
  const r = solveLP(diet, { every: 1 });
  near(r.value, 13); near(r.x[0], 2); near(r.x[1], 3); near(r.y[0], 7 / 5); near(r.y[1], 1 / 5);
  assert.ok(r.rebuilt >= 1, r.rebuilt + ' rebuilds');
  const mixed = { cost: [1, 2, 0], rows: [row([1, 1, 0], '>=', 4), row([1, 0, 0], '<=', 3), row([0, 1, -1], '=', 0), row([0, 0, 1], '<=', 5)] };
  near(solveLP(mixed, { every: 1 }).value, solveLP(mixed).value);
  assert.equal(solveLP({ cost: [1], rows: [row([1], '<=', 2), row([1], '>=', 3)] }, { every: 1 }).status, 'infeasible');
  assert.equal(solveLP({ cost: [-1], rows: [row([1], '>=', 1)] }, { every: 1 }).status, 'unbounded');
  let seed = 4242;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 100; k++) {
    const n = 2 + Math.floor(rnd() * 6), m = 1 + Math.floor(rnd() * 7);
    const cost = Array.from({ length: n }, () => 0.5 + rnd() * 3);
    const rows = Array.from({ length: m }, () => row(Array.from({ length: n }, () => (rnd() < 0.3 ? 0 : rnd() * 10 ** Math.floor(rnd() * 6 - 3))), '>=', rnd() * 10 ** Math.floor(rnd() * 6)));
    const plain = solveLP({ cost, rows }), often = solveLP({ cost, rows }, { every: 1 + (k % 3) });
    assert.equal(often.status, plain.status);
    if (plain.status === 'optimal') { near(often.value, plain.value, 1e-6); near(often.bound, often.value, 1e-6); }
  }
});

test('rows that ask for nothing and that no column can help are not what makes a programme impossible, however many they are', () => {
  // minimise x0 with x0 >= 1, and 300 rows -x_k >= 0 (a thing only used, never made: x_k stays 0)
  const n = 301, rows = [{ a: [[0, 1]], op: '>=', b: 1 }];
  for (let k = 1; k < n; k++) rows.push({ a: [[k, -1]], op: '>=', b: 0 });
  const r = solveLP({ cost: Array.from({ length: n }, (_, j) => (j === 0 ? 1 : 0)), rows });
  assert.equal(r.status, 'optimal');
  assert.ok(Math.abs(r.value - 1) < 1e-6, r.value);
  for (let k = 1; k < n; k++) assert.ok(Math.abs(r.x[k]) < 1e-6);
  // a row that asks for something no column makes is still impossible
  assert.equal(solveLP({ cost: [1, 0], rows: [{ a: [[0, 1]], op: '>=', b: 1 }, { a: [[1, -1]], op: '>=', b: 1e-3 }] }).status, 'infeasible');
});

test('a solve can begin from a basis given (`warm`, the `basis` of a solve before): the same answer, in fewer pivots; a basis that does not fit falls back to the solve from nothing', () => {
  // the diet programme: its own basis is the answer at once
  const diet = { cost: [2, 3], rows: [row([1, 2], '>=', 8), row([3, 1], '>=', 9)] };
  const cold = solveLP(diet);
  assert.ok(cold.pivots > 0 && cold.basis.length === 2);
  const again = solveLP(diet, { warm: cold.basis });
  near(again.value, 13); near(again.bound, 13); near(again.y[0], 7 / 5);
  assert.equal(again.pivots, 0);
  assert.equal(again.warmed, true);
  // the needs a little larger: the same columns carry the answer (x + 2y >= 9, 3x + y >= 10: (2.2, 3.4), 14.6)
  const more = { cost: [2, 3], rows: [row([1, 2], '>=', 9), row([3, 1], '>=', 10)] };
  const moved = solveLP(more, { warm: cold.basis });
  near(moved.value, 14.6); near(moved.x[0], 2.2); near(moved.x[1], 3.4);
  assert.equal(moved.pivots, 0);
  // the costs changed so that another corner is best: the solve goes on from the basis given (x alone: 9 x at cost 1)
  const cheap = { cost: [1, 30], rows: [row([1, 2], '>=', 9), row([3, 1], '>=', 10)] };
  const on = solveLP(cheap, { warm: cold.basis });
  near(on.value, solveLP(cheap).value); near(on.value, 9);
  assert.equal(on.warmed, true);
  // a basis whose corner is not feasible for the new programme (x + 2y = 8 with 3x + y = 30 has y below 0): the
  // solve mends it (what stands below nothing is first let be so, at a cost, and driven out) and goes on from there:
  // the same answer as from nothing (x = 10: 20)
  const far = { cost: [2, 3], rows: [row([1, 2], '>=', 8), row([3, 1], '>=', 30)] };
  const mended = solveLP(far, { warm: cold.basis });
  assert.equal(mended.warmed, true);
  near(mended.value, 20); near(mended.bound, 20); near(mended.x[0], 10); near(mended.x[1], 0);
  assert.ok(mended.basis.every(j => j >= 0 && j < 2 + 2 * 2), mended.basis.join());
  // a programme nothing satisfies stays so from a basis given (x <= 1 against x >= 2)
  assert.equal(solveLP({ cost: [1, 1], rows: [row([1, 0], '<=', 1), row([1, 0], '>=', 2)] }, { warm: cold.basis }).status, 'infeasible');
  // an equality row and a row whose stand-in is in the basis given, far from the new corner (x + y = 10, x - y >= 4, x <= 8: (8, 2) at cost 2x + 3y = 22)
  const eq = { cost: [2, 3], rows: [row([1, 1], '=', 10), row([1, -1], '>=', 4), row([1, 0], '<=', 8)] };
  const coldEq = solveLP(eq);
  near(coldEq.value, 22);
  for (const basis of [[1, 0, 3], [0, 4, 1], [7, 1, 0], [1, 6, 0], [3, 4, 5]]) { const r = solveLP(eq, { warm: basis }); near(r.value, 22, 1e-6); near(r.bound, 22, 1e-6); assert.ok(r.basis.every(j => j < 2 + 2 * 3)); }
  // a column that is not there: from nothing
  for (const bad of [[0, 99], [-1, 1], [0.5, 1]]) { const r = solveLP(diet, { warm: bad }); assert.equal(r.warmed, false); near(r.value, 13); }
});

test('a basis given that is no basis here is mended, not thrown away: of columns that hang on one another only those that do not are kept, and every row left without a column stands on its own unit column; so for a list too short or too long, and the solve goes on from there', () => {
  // three needs: x + 2y >= 8, 3x + y >= 9 ((2, 3) at 2x + 3y = 13) and z >= 5 at 4 each: 33
  // (columns 0 to 2, the surplus of row i is 3 + i, its unit column 6 + i)
  const three = { cost: [2, 3, 4], rows: [row([1, 2, 0], '>=', 8), row([3, 1, 0], '>=', 9), row([0, 0, 1], '>=', 5)] };
  near(solveLP(three).value, 33);
  // a row came in since (too short), one went (too long), a column twice, the surplus and the unit column of one row
  for (const basis of [[0, 1], [0], [0, 1, 2, 3], [0, 0, 1], [0, 3, 6], [3, 6, 4, 7, 5, 8]]) {
    const r = solveLP(three, { warm: basis });
    assert.equal(r.warmed, true, basis.join());
    near(r.value, 33); near(r.bound, 33);
    assert.ok(r.basis.length === 3 && new Set(r.basis).size === 3 && r.basis.every(j => j >= 0 && j < 3 + 2 * 3), r.basis.join());
  }
  // what the two share is where it begins: from the answer's own columns less one, the row left over on its unit column, a pivot or two
  assert.ok(solveLP(three, { warm: [0, 1] }).pivots <= 2);
  // two columns that are one another's multiple (the second is twice the first, at more than twice its cost)
  const twice = { cost: [2, 5, 3], rows: [row([1, 2, 1], '>=', 8), row([3, 6, 1], '>=', 9)] };
  const cold = solveLP(twice), r = solveLP(twice, { warm: [0, 1] });
  assert.equal(r.warmed, true);
  near(r.value, cold.value); near(r.bound, cold.bound);
});

test('random programmes changed a little: begun from the answer before, the solve gives the value of the solve from nothing', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  let warmed = 0, fewer = 0, all = 0;
  for (let k = 0; k < 60; k++) {
    const n = 4 + Math.floor(rnd() * 8), m = 3 + Math.floor(rnd() * 6);
    const cost = Array.from({ length: n }, () => 1 + Math.floor(rnd() * 9));
    const rows = Array.from({ length: m }, () => row(Array.from({ length: n }, () => (rnd() < 0.6 ? 1 + Math.floor(rnd() * 9) : 0)), '>=', 10 + Math.floor(rnd() * 90))).filter(r => r.a.length);
    const base = solveLP({ cost, rows });
    if (base.status !== 'optimal') continue;
    // every number moved by up to 5%
    const bent = { cost: cost.map(c => c * (0.95 + 0.1 * rnd())), rows: rows.map(r => ({ a: r.a.map(([j, v]) => [j, v * (0.95 + 0.1 * rnd())]), op: r.op, b: r.b * (0.95 + 0.1 * rnd()) })) };
    const cold = solveLP(bent), warm = solveLP(bent, { warm: base.basis });
    assert.equal(warm.status, cold.status);
    near(warm.value, cold.value, 1e-6); near(warm.bound, cold.bound, 1e-6);
    all++; if (warm.warmed) warmed++; if (warm.pivots < cold.pivots) fewer++;
  }
  // (such a basis is used whether its corner is still feasible or not, and from most the solve is shorter)
  assert.ok(all >= 40 && warmed >= 0.95 * all && fewer >= 0.6 * all, [all, warmed, fewer].join());
});

// A programme of a real plan (numbers only: 708 rows, 1,848 columns), kept with the project's data and not in this
// repository: the solve from nothing lost its accuracy on it. The test skips where the file is missing.
const LOST = join(process.env.SW_SOLVER_DATA || '/mnt/project-files/data/solver', 'lp-lost-accuracy-1.json');
test('real plan: a programme whose solve lost its accuracy (a row a hair below nothing, lower with every pivot) comes through with its proof, and is no longer taken up again: such a row is settled for good where it is first seen', { skip: existsSync(LOST) ? false : 'no ' + LOST }, () => {
  const problem = JSON.parse(readFileSync(LOST, 'utf8'));
  const r = solveLP(problem);
  assert.equal(r.status, 'optimal');
  // (`again`: how often a solve that lost its accuracy was taken up again from the corner it reached. This one
  // needed it once before rows were settled (lp.js settle); the way back stays for what may still lose it)
  assert.equal(r.again, 0);
  // the answer is allowed (every row kept) and proven: no feasible x costs less than `bound`
  assert.ok(r.slack.every((s, i) => { const { op, b } = problem.rows[i], tol = 1e-6 * (1 + Math.abs(b)); return op === '>=' ? s >= -tol : op === '<=' ? s <= tol : Math.abs(s) <= tol; }));
  near(r.bound, r.value, 1e-6);
  // a solve that never loses it is taken up no time
  assert.equal(solveLP({ cost: [2, 3], rows: [row([1, 2], '>=', 8), row([3, 1], '>=', 9)] }).again, 0);
});

test('an answer that is none ("cannot be had") is told from a fault of the solver (orElse): the first has a value to stand for it, the second is thrown on, through an error made of it too (faulted)', () => {
  assert.equal(orElse(() => 7, () => Infinity), 7);
  assert.equal(orElse(() => { throw new Error('chain: cannot be had'); }, e => e.message.length), 20);
  const fault = Object.assign(new Error('lp: the simplex lost its accuracy'), { fault: true });
  assert.throws(() => orElse(() => { throw fault; }, () => Infinity), /lost its accuracy/);
  // an error made of another carries what the other was
  assert.throws(() => orElse(() => { throw faulted(new Error('chain: x cannot be had (' + fault.message + ')'), fault); }, () => Infinity), /chain: x cannot be had/);
  assert.equal(orElse(() => { throw faulted(new Error('chain: y'), new Error('economy: the programme is infeasible')); }, () => Infinity), Infinity);
  // a fault that carries the programme it came from hands it on (to look into it where the search stopped)
  const kept = { cost: [1], rows: [] };
  assert.equal(faulted(new Error('chain: z'), Object.assign(new Error('economy: the answer is not proven'), { fault: true, programme: kept })).programme, kept);
  assert.equal(faulted(new Error('chain: z'), fault).programme, undefined);
});

test('prices a hair off on columns that take no time and feed one another (a buy and a sale of the same thing) are mended on a row no such column feeds: the proof stays where it was', () => {
  // gold 1,000 is owed. An hour of work makes 1 gold; an hour of tasks 2 credits. A buy takes 10 credits and 90
  // gold for 100 things, a sale 10 credits and 100 things for 110 gold: 20 gold a round of 20 credits (10 hours),
  // so 2 gold an hour by trade: 50 rounds, 500 hours. Gold, a credit and a thing are each worth half an hour.
  //             work task buy   sale
  const problem = { cost: [1, 1, 0, 0], rows: [
    row([1, 0, -90, 110], '>=', 1000), // gold
    row([0, 2, -10, -10], '>=', 0),    // credits
    row([0, 0, 100, -100], '>=', 0),   // things
  ] };
  const r = solveLP(problem);
  near(r.value, 500); near(r.bound, 500);
  assert.deepEqual(r.y.map(v => Math.round(v * 1e6) / 1e6), [0.5, 0.5, 0.5]);
  // the price of a thing a hair too high: the buy is worth a hair more than nothing
  const y = [...r.y]; y[2] += 1e-13;
  const proof = checkBound(problem, y);
  assert.ok(proof.bound > 500 * (1 - 1e-9) && proof.bound <= 500 * (1 + 1e-9), 'bound ' + proof.bound);
});

// (a programme of a real plan with panel ways that buy and sell the same things, kept with the project's data)
const RING = join(process.env.SW_SOLVER_DATA || '/mnt/project-files/data/solver', 'lp-proof-ring-1.json');
test('real plan: with ways that buy and sell the same things (zero-cost columns in a ring), the prices of the answer still prove it: the bound is the value, from a basis given and from nothing', { skip: existsSync(RING) ? false : 'no ' + RING }, () => {
  const kept = JSON.parse(readFileSync(RING, 'utf8')), problem = { cost: kept.cost, rows: kept.rows };
  const warm = solveLP(problem, { warm: kept.warm });
  assert.equal(warm.status, 'optimal');
  near(warm.bound, warm.value, 1e-8); // (the bound was 27% of the value: an overrun of 1e-15 passed round the ring a thousand times)
});

test('a coefficient that is round-off (1e-15 beside ones of the order of 1) does not set the scale of its row or column: the answer is that of the programme without it, and proven', () => {
  // (each was found by trial: with the row scaled by its smallest entry, a price of the order of the costs was
  // "zero" in the scaled table, and the solve stopped at a corner that is not the cheapest)
  const cases = [
    // 20 hours for nothing: column 1 alone gives the 10 asked, for free
    { cost: [2, 0, 2], rows: [{ a: [[1, 1]], op: '>=', b: 10 }, { a: [[1, 1], [2, -1], [0, -1e-15]], op: '>=', b: 0 }, { a: [[0, 1], [1, 1], [2, 1]], op: '>=', b: 0 }], value: 0 },
    { cost: [3, 2, 0], rows: [{ a: [[0, 1]], op: '>=', b: 10 }, { a: [[1, 2], [2, 1], [0, -1e-15]], op: '>=', b: 0 }], value: 30 },
    { cost: [2, 3, 1, 2, 3], rows: [{ a: [[0, 1], [4, 1]], op: '>=', b: 10 }, { a: [[1, 2], [2, 2], [0, -1e-15]], op: '>=', b: 0 }], value: 20 },
    { cost: [3, 1, 3, 3], rows: [{ a: [[1, 1]], op: '>=', b: 10 }, { a: [[0, -1], [2, 2], [3, 2], [1, 1e-15]], op: '>=', b: 0 }], value: 10 },
  ];
  for (const c of cases) {
    const r = solveLP({ cost: c.cost, rows: c.rows });
    assert.equal(r.status, 'optimal');
    near(r.value, c.value, 1e-6);
    assert.ok(r.bound <= r.value + 1e-9 && r.bound > c.value - 1e-6, 'bound ' + r.bound + ' for ' + c.value);
  }
});

// (a step's programme of a real plan, kept with the project's data: one panel way sold 1.6e-15 tin ore a panel)
const TINY = join(process.env.SW_SOLVER_DATA || '/mnt/project-files/data/solver', 'lp-tiny-coefficient-1.json');
test('real plan: a way that trades next to nothing of a thing (a coefficient of 1e-15) leaves the answer the cheapest and proven', { skip: existsSync(TINY) ? false : 'no ' + TINY }, () => {
  const kept = JSON.parse(readFileSync(TINY, 'utf8')), r = solveLP({ cost: kept.cost, rows: kept.rows });
  assert.equal(r.status, 'optimal');
  near(r.bound, r.value, 1e-8); // (the bound was 94.4% of the value: a price of -0.0028 h on the tin ore row was "zero" in the scaled table)
});

// (a step's programme of a real plan, 772 rows by 1,515 columns, kept with the project's data)
const BANNED = join(process.env.SW_SOLVER_DATA || '/mnt/project-files/data/solver', 'lp-banned-column-1.json');
test('real plan: a corner with a row a hair below nothing (let pass as zero) does not keep a column out that the answer needs: the answer is the cheapest and proven', { skip: existsSync(BANNED) ? false : 'no ' + BANNED }, () => {
  const kept = JSON.parse(readFileSync(BANNED, 'utf8')), r = solveLP({ cost: kept.cost, rows: kept.rows });
  assert.equal(r.status, 'optimal');
  // (the answer cost 0.5208 h and its prices proved 0.3459: the surplus of the Starfallen ore row was worth
  // entering, but entered on a row that stood at -8e-9, counted as zero, it came out at -5.3e-8, beyond what a
  // rebuilt table lets pass, and was left out for the rest of the solve)
  near(r.bound, r.value, 1e-7);
});

// (a step's programme of a real plan, 747 rows by 1,312 columns, kept with the project's data)
const TIE = join(process.env.SW_SOLVER_DATA || '/mnt/project-files/data/solver', 'lp-close-tie-1.json');
test('real plan: of two rows that stop a column all but together, the one taken leaves the other no further below nothing than a tie allows, however large the column: the answer is the cheapest and proven', { skip: existsSync(TIE) ? false : 'no ' + TIE }, () => {
  const kept = JSON.parse(readFileSync(TIE, 'utf8')), r = solveLP({ cost: kept.cost, rows: kept.rows });
  assert.equal(r.status, 'optimal');
  // (the answer cost 0.4857 h and its prices proved 0.3815: a column with entries of 1.5e7 and 2.2e7 on two rows
  // that stopped it 1.6e-14 apart left on the row with the larger entry, as a tie within 1e-12, and the other row
  // came out at -2.5e-7, beyond what a rebuilt table lets pass; six columns in turn were left out for that)
  near(r.bound, r.value, 1e-7);
});
