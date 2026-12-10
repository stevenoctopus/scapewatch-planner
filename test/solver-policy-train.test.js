// The attack skill trained (src/solver/policy/train.js): the XP toggle follows the plan for now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { trained } from '../src/solver/policy/train.js';
import { fighting, account } from './solver/handPlan.js';

test('the XP toggle follows the plan: on the skill of the style the plan for now pays more of its damage to, before the task is chosen', () => {
  const plan = fighting();
  plan.rates.fights.slime.skills = { acc: 'strike', str: 'heft' };
  const sim = account({ train: 'str' }), seen = [];
  const policy = trained({ choose: s => seen.push(s.train) }, { planOf: () => plan });
  plan.x = new Map([['train:strike', 300], ['train:heft', 100], ['kill:slime', 40]]);
  policy.choose(sim);
  assert.deepEqual([sim.train, seen], ['acc', ['acc']]);
  plan.x = new Map([['train:heft', 100]]);
  policy.choose(sim);
  assert.equal(sim.train, 'str');
  // a plan that pays no damage out leaves the toggle where it is, and so does an account that fights nothing
  sim.train = 'acc'; plan.x = new Map([['kill:slime', 40]]);
  policy.choose(sim);
  assert.equal(sim.train, 'acc');
  plan.x = new Map([['train:heft', 100]]); plan.rates.fights = {};
  policy.choose(sim);
  assert.equal(sim.train, 'acc');
  assert.equal(seen.length, 4);
});

test('the XP toggle goes first to what is due now: a level the order asks in this phase (plan.due) before XP the plan happens to pay now as well', () => {
  const plan = fighting();
  plan.rates.fights.slime.skills = { acc: 'strike', str: 'heft' };
  const sim = account({ train: 'str' });
  const policy = trained({ choose: () => {} }, { planOf: () => plan });
  // the plan pays far more to Heft, but Strike XP is what this phase is due: the rest can be paid at any time
  plan.x = new Map([['train:strike', 300], ['train:heft', 100000]]);
  plan.due = ['xp:strike'];
  policy.choose(sim);
  assert.equal(sim.train, 'acc');
  // both due, or none of the two: by what the plan pays more to, as before
  plan.due = ['xp:strike', 'xp:heft'];
  policy.choose(sim);
  assert.equal(sim.train, 'str');
  plan.due = ['xp:fish']; plan.x = new Map([['train:strike', 300], ['train:heft', 100]]);
  policy.choose(sim);
  assert.equal(sim.train, 'acc');
  // a skill due that the plan pays nothing to does not move the toggle
  plan.due = ['xp:strike']; plan.x = new Map([['train:heft', 100]]);
  policy.choose(sim);
  assert.equal(sim.train, 'str');
});
