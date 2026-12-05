import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createModel } from '../src/core/model.js';
import { createRoutePlanner } from '../src/app/routePlanner.js';
import { DEFAULTS } from '../src/app/settings.js';

// A small straight-line world: banks b0..b3 at x = 0, 1000, 2000, 3000; skill nodes next to them.
const P = x => ({ x, y: 0 });
const banks = [0, 1, 2, 3].map(i => ({ id: 'b' + i, type: 'bank', position: P(i * 1000) }));
const node = (id, b, x) => ({ id, type: 'skill', position: P(x), nearestBankId: 'b' + b, nearestBankPath: [P(x), P(b * 1000)] });
const nodes = [...banks, node('a', 0, 50), node('b', 1, 1050), node('c', 2, 2050), node('d', 3, 3050), node('e', 0, 60), node('f', 3, 3060), node('g', 2, 2060)];
const bankPaths = {};
for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) bankPaths['b' + i + ':b' + j] = [P(i * 1000), P(j * 1000)];
const quests = [
  { id: 'q1', name: 'Quest One', steps: [{ type: 'visit', nodeId: 'a' }, { type: 'visit', nodeId: 'd' }, { type: 'visit', nodeId: 'b' }] },
  { id: 'q2', name: 'Gap Quest', steps: [{ type: 'visit', nodeId: 'g' }, { type: 'visit', nodeId: 'f' }] },
];
const model = createModel({ nodes, paths: { bankPaths }, encounters: [], quests });

const opt = n => ({ kind: 'skill', task: { skill: 'forage', quantity: 1, activityName: n, activityId: 'act_' + n, nodeId: n } });
const slot = (...ns) => ({ options: ns.map(opt), selectedIndex: 0 });

function makePlanner(stateOverrides, cfgOverrides = {}) {
  const state = { initialized: true, currentTask: opt('a').task, slayTask: null, scrolls: {}, ...stateOverrides };
  const cfg = { ...DEFAULTS, locks: {}, pins: {}, ...cfgOverrides, save() {} };
  return createRoutePlanner({ conn: { state }, cfg, getModel: async () => model, status() {} });
}

test('quest chain: later steps lock only when earlier ones are covered, and keep step order', () => {
  const planner = makePlanner({
    taskQueue: [slot('c', 'b'), slot('e', 'd'), slot('f', 'c'), slot('c', 'e')],
    quests: { active: { q1: { currentStep: 0 }, q2: { currentStep: 0 } }, completed: [] },
    scrolls: { s1: { tier: 2, steps: [{ targetNodeId: 'e', completed: true }, { targetNodeId: 'g', completed: false }, { targetNodeId: 'c', completed: false }] } },
  });
  const plan = planner.buildPlan(model);
  const rows = plan.rows;
  // q1 step 1 is the current task; step 2 'd' locks row 3; step 3 'b' locks row 2 and must come after row 3.
  assert.deepEqual(rows[1].allowed.map(o => o.node), ['d']);
  assert.deepEqual(rows[0].allowed.map(o => o.node), ['b']);
  assert.deepEqual(rows[0].preds, [1]);
  // q2 step 1 ('g') and scroll step 2 ('g') are missing → nothing after them is locked.
  assert.equal(rows[2].allowed.length, 2);
  assert.equal(rows[3].allowed.length, 2);
  assert.ok(plan.order.indexOf(1) < plan.order.indexOf(0));
});

test('user lock and slay setting are respected', () => {
  const slayOpt = { kind: 'slay', task: { taskId: 'nope', killTarget: 5 } };
  const planner = makePlanner({
    taskQueue: [{ options: [opt('d'), opt('b')], selectedIndex: 1 }, { options: [slayOpt, opt('c')], selectedIndex: 0 }],
    quests: { active: {}, completed: [] },
  }, { allowSlay: false });
  const m = model;
  const sig0 = m.slotSig(planner.filledSlots()[0]);
  const plannerLocked = makePlanner({
    taskQueue: [{ options: [opt('d'), opt('b')], selectedIndex: 1 }, { options: [slayOpt, opt('c')], selectedIndex: 0 }],
    quests: { active: {}, completed: [] },
  }, { allowSlay: false, locks: { [sig0]: m.optKey(opt('d')) } });
  const plan = plannerLocked.buildPlan(m);
  assert.equal(plan.pick[0], 0); // locked to 'd' even though 'b' is closer
  assert.equal(plan.pick[1], 1); // slay option not allowed
  assert.equal(planner.buildPlan(m).pick[0], 1); // without the lock it keeps the closer 'b'
});
