// The phase programme (src/solver/policy/phases.js): play split into phases by unlocks, each phase at its own
// rates, as one economy. Hand-made economies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { phased } from '../src/solver/policy/phases.js';
import { solveEconomy } from '../src/solver/bound/economy.js';

const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' is not ' + b);
const resources = { xp: { closed: true }, tool: { closed: true }, ore: { closed: true } };
const needs = [{ id: 'cape', terms: [['xp', 1]], atLeast: 100 }, { id: 'tool', terms: [['tool', 1]], atLeast: 1 }];
// without the tool an hour of mining pays 10 XP, with it 20; the tool is a quest of 2 hours that pays 10 XP too
const quest = { id: 'quest', hours: 2, makes: { tool: 1, xp: 10 } };
const slow = [{ id: 'mine', hours: 1, makes: { xp: 10 } }, quest], fast = [{ id: 'mine', hours: 1, makes: { xp: 20 } }, quest];

test('one phase is the economy itself', () => {
  const one = phased({ resources, needs }, [{ columns: slow }]);
  assert.deepEqual(one, { resources, columns: slow, needs });
  near(solveEconomy(one).hours, 2 + 90 / 10);
});

test('two phases: what is due in the first is made at the first\'s rates, the rest at the second\'s, and what the first made counts', () => {
  const r = solveEconomy(phased({ resources, needs }, [{ columns: slow, due: ['tool'] }, { columns: fast }]));
  // the quest in phase one (2 h, and its 10 XP count toward the cape), then 90 XP at 20 an hour
  near(r.hours, 2 + 90 / 20);
  near(r.x.get('quest@p0'), 1);
  near(r.x.get('mine'), 4.5);
  assert.equal(r.x.get('mine@p0'), undefined);
  // what is due in a phase cannot wait for a later one: with no quest in the first phase the tool cannot be had in time
  assert.throws(() => solveEconomy(phased({ resources, needs }, [{ columns: [slow[0]], due: ['tool'] }, { columns: fast }])), /programme is|no column/);
});

test('a milestone that costs more than it saves makes the total longer than leaving it for later', () => {
  // a tool that takes 30 hours and only doubles 90 XP of mining: first, 30 + 4.5; whenever, 9 + 30 at the slow rate
  const dear = { id: 'quest', hours: 30, makes: { tool: 1, xp: 10 } };
  const first = solveEconomy(phased({ resources, needs }, [{ columns: [slow[0], dear], due: ['tool'] }, { columns: [fast[0], dear] }])).hours;
  near(first, 30 + 90 / 20);
  // and with a cape of 1,000 XP it pays: 30 + 990 / 20 against 30 + 990 / 10
  const big = [{ ...needs[0], atLeast: 1000 }, needs[1]];
  near(solveEconomy(phased({ resources, needs: big }, [{ columns: [slow[0], dear], due: ['tool'] }, { columns: [fast[0], dear] }])).hours, 30 + 990 / 20);
  near(solveEconomy(phased({ resources, needs: big }, [{ columns: [slow[0], dear] }])).hours, 30 + 990 / 10);
});

test('a thing is used no sooner than it is made: what a later phase makes is not there in an earlier one; what is free is there from the start', () => {
  const dig = { id: 'dig', hours: 1, makes: { ore: 1 } }, smelt = { id: 'smelt', hours: 0, uses: { ore: 1 }, makes: { xp: 50 } };
  const cape = [needs[0]];
  // dug in the first phase, smelted in the second: 2 ore, 2 hours
  near(solveEconomy(phased({ resources, needs: cape }, [{ columns: [dig] }, { columns: [smelt] }])).hours, 2);
  // smelting first and digging afterwards is no way to play
  assert.throws(() => solveEconomy(phased({ resources, needs: cape }, [{ columns: [smelt] }, { columns: [dig] }])), /programme is|no column/);
  // ore at hand is there in the first phase already
  const stocked = { ...resources, ore: { closed: true, free: 2 } };
  near(solveEconomy(phased({ resources: stocked, needs: cape }, [{ columns: [smelt] }, { columns: [dig] }])).hours, 0);
  // and it is there once: 2 ore at hand are 100 XP, whichever phase smelts them
  near(solveEconomy(phased({ resources: stocked, needs: [{ ...needs[0], atLeast: 200 }] }, [{ columns: [smelt, dig] }, { columns: [smelt, dig] }])).hours, 2);
});

test('three phases: each due need by the end of its own phase, at that phase\'s rates', () => {
  const res = { ...resources, pet: { closed: true } };
  const hunt = { id: 'hunt', hours: 3, makes: { pet: 1 } };
  const all = [...needs, { id: 'pet', terms: [['pet', 1]], atLeast: 1 }];
  const faster = [{ id: 'mine', hours: 1, makes: { xp: 40 } }, quest, hunt];
  const r = solveEconomy(phased({ resources: res, needs: all }, [{ columns: [...slow, { ...hunt, hours: 5 }], due: ['tool'] }, { columns: [...fast, hunt], due: ['pet'] }, { columns: faster }]));
  // quest (2 h, 10 XP), the hunt in the second phase (3 h there, 5 in the first), then 90 XP at 40 an hour
  near(r.hours, 2 + 3 + 90 / 40);
  near(r.x.get('hunt@p1'), 1);
});

test('a thing has a row of its own in a phase only where that phase can run short of it: something of the phase uses it, or a need on it is due there', () => {
  const dig = { id: 'dig', hours: 1, makes: { ore: 1, xp: 1 } }, smelt = { id: 'smelt', hours: 0, uses: { ore: 1 }, makes: { xp: 50 } };
  const eco = phased({ resources, needs }, [{ columns: [dig] }, { columns: [dig, smelt], due: ['tool'] }, { columns: [dig, smelt, quest] }, { columns: [fast[0]] }]);
  // phase 0 uses nothing and nothing is due in it; phase 1 uses ore and the tool is due in it; phase 2 uses ore
  assert.deepEqual(Object.keys(eco.resources).sort(), ['ore', 'ore@p1', 'ore@p2', 'tool', 'tool@p1', 'xp'].sort());
  // a column makes and uses a thing in the rows that are there, from its own phase on
  const col = id => eco.columns.find(c => c.id === id);
  assert.deepEqual(col('dig@p0').makes, { 'ore@p1': 1, 'ore@p2': 1, ore: 1, xp: 1 });
  assert.deepEqual([col('smelt@p1').uses, col('smelt@p2').uses], [{ 'ore@p1': 1, 'ore@p2': 1, ore: 1 }, { 'ore@p2': 1, ore: 1 }]);
  assert.deepEqual(col('dig@p2').makes, { 'ore@p2': 1, ore: 1, xp: 1 });
  // and the answers are those of every row kept: the tool cannot be had in its phase (no quest there)
  assert.throws(() => solveEconomy(eco), /programme is|no column/);
  const ok = phased({ resources, needs: [needs[0]] }, [{ columns: [dig] }, { columns: [smelt] }, { columns: [dig] }]);
  near(solveEconomy(ok).hours, 100 / 51); // each ore dug is 1 XP and, smelted in the second phase, 50 more
  // smelting first finds no ore: the ore dug afterwards is only its own XP
  near(solveEconomy(phased({ resources, needs: [needs[0]] }, [{ columns: [smelt] }, { columns: [dig] }])).hours, 100);
});
