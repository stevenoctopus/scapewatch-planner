// The sampled bound (src/solver/bound/sampled.js): each chance entry gets its own luck, drawn before play starts, and
// the floor is the mean over draws of the floor for that luck. Hand-made games only; the real game is run by
// scripts/bound.mjs --samples N.
import test from 'node:test';
import assert from 'node:assert/strict';
import { boundModel, lowerBound } from '../src/solver/bound/model.js';
import { SURE, drawNeeds, sampledBound, seeded, provenFloor } from '../src/solver/bound/sampled.js';
import { solveEconomy } from '../src/solver/bound/economy.js';

const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const base = (over = {}) => ({
  activities: [], encounters: [], entries: [],
  best: { skilling: { mine: { seconds: 2, success: 1, double: 0, xpBonus: 0, lucky: 0 } }, slay: { lucky: 0, xpBonus: 0, respawnSeconds: 2, corruption: 0 }, raidWaveSeconds: 3,
    taskSize: { gathering: { min: 10, max: 30 }, processing: { min: 10, max: 30 }, slay: { min: 10, max: 30 } } },
  gifts: { xp: {}, rerollCredits: 0 },
  xpForLevel: l => ({ 1: 0, 50: 100000 })[l],
  rules: { luckyXp: 2, optionsPerRow: 3, rerollCost: 5, creditsPerTask: { skilling: 0, slay: 0 }, slotsPerDay: 0, optionRollsPerDay: 0,
    reKillRolls: 2, reKillXp: 5, chaosTaskRolls: 1, reducer: 0, extender: 0 },
  xpLedger: { mine: { closed: true }, slay: { closed: true } },
  ...over,
});
const slime = { taskId: 'slime', level: 1, slayXp: 4 };
const drop = (name, chance) => ({ id: 'feeble/slime/' + name, need: { ways: [{ from: { of: 'lootRoll', encounter: 'slime' }, chance }] } });
const hz = p => -Math.log(1 - p);
const seq = (...us) => { let i = 0; return () => us[i++ % us.length]; };
const need = (model, id) => model.needs.find(n => n.id === id);

test('one drop: its rolls are a geometric draw, the number of rolls until a threshold of luck is used up', () => {
  const m = boundModel(base({ encounters: [slime], entries: [drop('gem', 1 / 500)] }));
  assert.deepEqual(need(m, 'feeble/slime/gem').draw, { terms: [['lootRoll:slime', 1]], parts: [{ key: 'feeble/slime/gem', hazard: hz(1 / 500) }] });
  // a uniform draw of 0.5 is the median: 347 rolls at 1 in 500
  const [n] = drawNeeds(m.needs, seq(0.5));
  assert.deepEqual([n.id, n.terms, n.atLeast], ['feeble/slime/gem', [['lootRoll:slime', 1]], 347]);
  // the mean form is untouched
  assert.deepEqual([need(m, 'feeble/slime/gem').terms, need(m, 'feeble/slime/gem').atLeast], [[['lootRoll:slime', 1 / 500]], 1]);
});

test('drops of one roll: the rarer is checked first, the next only when that fails, so their draws are independent whatever the roll does', () => {
  const m = boundModel(base({ encounters: [slime], entries: [drop('ring', 1 / 100), drop('gem', 1 / 500)] }));
  near(need(m, 'feeble/slime/gem').draw.parts[0].hazard, hz(1 / 500));
  near(need(m, 'feeble/slime/ring').draw.parts[0].hazard, hz(0.01 / (1 - 0.002)));
});

test('a sure thing takes one roll, whatever the draw', () => {
  const first = { id: 'skilling_gather/mine/copper_ore', need: { ways: [{ from: { of: 'action', skill: 'mine', activity: 'copper' }, chance: 1 }] } };
  const copper = { skill: 'mine', id: 'copper', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: null };
  const m = boundModel(base({ activities: [copper], entries: [first] }));
  assert.equal(need(m, first.id).draw.parts[0].hazard, SURE);
  for (const u of [1e-30, 0.5, 0.999999]) assert.equal(drawNeeds(m.needs, seq(u)).find(n => n.id === first.id).atLeast, 1);
});

test('a chain of relics: each link has its own draw, and a later link waits for the earlier ones\' rolls too', () => {
  const relic = (id, chance, after) => ({ id, need: { ways: [{ from: { of: 'task', kinds: ['slay'] }, chance, ...(after ? { after } : {}) }] } });
  const m = boundModel(base({ encounters: [slime], entries: [relic('novice', 1 / 100), relic('adept', 1 / 500, ['novice'])] }));
  const drawn = drawNeeds(m.needs, seq(0.5, 0.25));
  // the two are rolls of the same kind, so the rarer is checked first: novice is 1 in 100 of what is left
  const n1 = Math.ceil(-Math.log(0.5) / hz(0.01 / 0.998)), n2 = Math.ceil(-Math.log(0.25) / hz(1 / 500));
  assert.equal(drawn.find(n => n.id === 'novice').atLeast, n1);
  assert.equal(drawn.find(n => n.id === 'adept').atLeast, n1 + n2);
});

test('an entry with several ways, and a pool: luck is counted in hazard, each way at its own', () => {
  const copper = { skill: 'mine', id: 'copper', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: null };
  const tin = { skill: 'mine', id: 'tin', tier: 0, level: 1, xp: 10, kind: 'gathering', loot: null };
  const way = (activity, chance, pool) => ({ from: { of: 'action', skill: 'mine', activity }, chance, ...(pool ? { pool: { id: 'almanacs', weight: 1 } } : {}) });
  const gem = { id: 'gem', need: { ways: [way('copper', 0.01), way('tin', 0.02)] } };
  const m = boundModel(base({ activities: [copper, tin], entries: [gem] }));
  assert.deepEqual(need(m, 'gem').draw, { terms: [['action:mine/copper', hz(0.01)], ['action:mine/tin', hz(0.02)]], keys: ['gem'] });
  // A roll uses up no more luck than the threshold has left, so the row holds with the hazards and the threshold
  // both cut at any level. One row per level of hazard among the ways, each divided by its level:
  // at 0.02: copper x 0.5 + tin x 1 >= E / hz(0.02); at 0.01: copper + tin >= 1 (E is over hz(0.01) here)
  const E = -Math.log(0.5), rows = drawNeeds(m.needs, seq(0.5)).filter(n => n.id.startsWith('gem'));
  assert.deepEqual(rows.map(n => n.id), ['gem', 'gem~1']);
  near(rows[0].terms[0][1], hz(0.01) / hz(0.02)); near(rows[0].terms[1][1], 1); near(rows[0].atLeast, E / hz(0.02));
  assert.deepEqual([rows[1].terms.map(t => t[1]), rows[1].atLeast], [[1, 1], 1]);
  // a sure way beside a rare one: one roll of something is needed; the level of the sure way would say next to
  // nothing (a 40th of a roll) in numbers a solver handles badly, so it is left out
  const first = { id: 'first', need: { ways: [way('copper', 1), way('tin', 0.01)] } };
  const f = boundModel(base({ activities: [copper, tin], entries: [first] }));
  const sure = drawNeeds(f.needs, seq(0.5)).filter(n => n.id.startsWith('first'));
  assert.deepEqual(sure.map(n => [n.id, n.terms.map(t => t[1]), n.atLeast]), [['first~1', [1, 1], 1]]);
  // a pool of three: three hits, each its own draw; the members' own rows say less and are not drawn
  const members = ['a', 'b', 'c'].map(id => ({ id, need: { ways: [way('copper', 0.01, true)] } }));
  const p = boundModel(base({ activities: [copper, tin], entries: members }));
  assert.deepEqual(need(p, 'pool:almanacs').draw, { terms: [['action:mine/copper', hz(0.01)]], keys: ['pool:almanacs#1', 'pool:almanacs#2', 'pool:almanacs#3'] });
  const drawn = drawNeeds(p.needs, seq(0.5));
  assert.deepEqual(drawn.map(n => n.id), ['pool:almanacs']);
  near(drawn[0].terms[0][1], 1);
  near(drawn[0].atLeast, 3 * -Math.log(0.5) / hz(0.01));
});

test('what is not a matter of luck, and XP needs, stay as they are', () => {
  const cape = { id: 'capes/slay/trimmed', need: { at: [{ skill: 'slay', xp: 10000 }] } };
  const pet = { id: 'pets/slay/shiny', need: { ways: [{ from: { of: 'xp', skill: 'slay' }, chance: 2e-8 }] } };
  const tablet = { id: 'tablet', need: { ways: [{ from: { of: 'run', raid: 'feeble' }, count: 100, chance: 1 }] } };
  const m = boundModel(base({ encounters: [slime], raids: [{ id: 'feeble', waves: 7 }], entries: [cape, pet, tablet] }));
  for (const n of m.needs) assert.equal(n.draw, undefined, n.id);
  assert.deepEqual(drawNeeds(m.needs, seq(0.5)), m.needs);
});

test('the sampled floor: two drops of one mob take the wait for the later of them', () => {
  const input = base({ encounters: [slime], entries: [drop('ring', 0.01), drop('gem', 0.01)] });
  // the mean form asks for 100 kills. Drawn: the later of two geometric waits, at 0.01 and at 0.01 of what is left
  const q1 = 0.01, q2 = 0.01 / 0.99, kills = 1 / q1 + 1 / q2 - 1 / (1 - (1 - q1) * (1 - q2));
  near(lowerBound(input).hours, 100 * 1.8 / 3600);
  const r = sampledBound(input, { samples: 4000, seed: 7 });
  assert.equal(r.samples, 4000);
  near(r.wald, 100 * 1.8 / 3600);
  assert.ok(Math.abs(r.mean - kills * 1.8 / 3600) < 4 * r.se, r.mean + ' against ' + kills * 1.8 / 3600 + ' (se ' + r.se + ')');
  assert.ok(r.se > 0 && r.se < 0.03 * r.mean, 'se ' + r.se); // the later of two waits spreads about 0.75 of its mean; 4,000 draws
  // the same seed gives the same draws
  assert.equal(sampledBound(input, { samples: 50, seed: 7 }).mean, sampledBound(input, { samples: 50, seed: 7 }).mean);
  // the floor is the better of the two proven numbers
  assert.equal(r.hours, Math.max(r.wald, r.mean));
});

test('competing clocks: the sampled floor is under the true wait, whether one roll gives its drops together or one at most', () => {
  // two drops at 0.2 and 0.3 a kill. The true mean kills until both are had, worked out exactly:
  const p1 = 0.2, p2 = 0.3;
  const independent = 1 / p1 + 1 / p2 - 1 / (1 - (1 - p1) * (1 - p2)); // each rolled on its own every kill
  const exclusive = 1 / p1 + 1 / p2 - 1 / (p1 + p2);                    // a kill gives one of them at most
  // and by playing it out, to check the two formulas themselves
  const rnd = seeded(99);
  const play = both => { let a = false, b = false, n = 0; while (!(a && b)) { n++; const u = rnd(), v = both ? rnd() : u; if (u < p1) a = true; if (both ? v < p2 : (u >= p1 && u < p1 + p2)) b = true; } return n; };
  const mean = both => { let t = 0; for (let i = 0; i < 40000; i++) t += play(both); return t / 40000; };
  assert.ok(Math.abs(mean(true) - independent) < 0.1 && Math.abs(mean(false) - exclusive) < 0.1);
  // the sampled floor reads the roll as checks in turn (0.2, then 0.3 of the 0.8 left): 5.67 kills, under both
  const input = base({ encounters: [slime], entries: [drop('ring', p2), drop('gem', p1)] });
  const r = sampledBound(input, { samples: 4000, seed: 3 });
  const kills = r.mean * 3600 / 1.8, se = r.se * 3600 / 1.8;
  const q2 = p2 / (1 - p1), checks = 1 / p1 + 1 / q2 - 1 / (1 - (1 - p1) * (1 - q2));
  assert.ok(Math.abs(kills - checks) < 4 * se, kills + ' against ' + checks);
  assert.ok(kills + 4 * se < independent && kills + 4 * se < exclusive, kills + ' kills against ' + independent + ' and ' + exclusive);
  // and above the mean form, which only asks for the rarer drop's 5 kills
  assert.ok(kills - 4 * se > 5);
});

test('a draw the solver gives up on still counts, at what earlier row prices prove for it', () => {
  const input = base({ encounters: [slime], entries: [drop('gem', 1 / 500), drop('shard', 1 / 500)] });
  const all = sampledBound(input, { samples: 50, seed: 3 });
  assert.equal(all.priced, 0);
  let calls = 0;
  const flaky = (solve) => (model, opts) => { if (!opts && ++calls % 5 === 0) throw new Error('lp: the simplex did not finish'); return solve(model, opts); };
  const some = sampledBound(input, { samples: 50, seed: 3, wrap: flaky });
  assert.equal(some.priced, 10);
  assert.ok(some.mean <= all.mean + 1e-9 && some.mean > 0.9 * all.mean, some.mean + ' against ' + all.mean);
  // any other failure is not swallowed
  assert.throws(() => sampledBound(input, { samples: 5, wrap: () => () => { throw new Error('economy: broken'); } }), /broken/);
});

test('a draw that is priced counts at the best floor any of the price sets at hand proves', () => {
  const input = base({ encounters: [slime], entries: [drop('gem', 1 / 500), drop('shard', 1 / 500)] });
  const model = boundModel(input), solved = solveEconomy(model);
  const nothing = new Map([...solved.rowPrices.keys()].map(k => [k, 0]));
  assert.equal(solveEconomy(model, { prices: nothing }).hours, 0);
  const best = provenFloor(model, [nothing, solved.rowPrices, nothing]);
  assert.ok(Math.abs(best - solved.hours) < 1e-9 && best > 0, best + ' against ' + solved.hours);
});
