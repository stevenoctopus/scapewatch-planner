// The old tool's steps are switched off (app/oldSteps.js): automatic mode does not call them, and their own apply()
// sends nothing, so a button cannot run them either. What follows the plan still runs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OLD_STEPS_OFF, OLD_STEPS, OFF_STATUS } from '../src/app/oldSteps.js';
import { createAutoMode } from '../src/app/autoMode.js';
import { createAlms } from '../src/app/alms.js';
import { createConsumables } from '../src/app/consumables.js';
import { createDailyTools } from '../src/app/dailyTools.js';
import { createSlayLane } from '../src/app/slayLane.js';
import { createGearApp } from '../src/app/gearApp.js';
import { createQuestManager } from '../src/app/questManager.js';
import { createLeverPlanner } from '../src/app/leverPlanner.js';
import { createRewards } from '../src/app/rewards.js';
import { createRoutePlanner } from '../src/app/routePlanner.js';
import { createModel } from '../src/core/model.js';
import { DEFAULTS } from '../src/app/settings.js';

test('the switch is on and names what is off', () => {
  assert.equal(OLD_STEPS_OFF, true);
  assert.ok(OLD_STEPS.length >= 10 && OLD_STEPS.every(([n, w]) => n && w));
});

test('automatic mode runs the plan\'s steps and none of the old ones', async () => {
  const calls = [];
  const mk = (name, extra = {}) => ({ apply: async () => { calls.push(name); return 1; }, ...extra });
  const conn = { state: { initialized: true }, onMessage: () => {} };
  const cfg = { autoRun: false, locks: {}, mode: 'value' };
  const planner = { isRunning: () => false, filledSlots: () => [], buildPlan: () => ({ same: true, mode: 'value' }), execute: async () => { calls.push('queue'); } };
  const auto = createAutoMode({
    win: { setInterval: () => 1, clearInterval: () => {} }, conn, cfg, planner,
    levers: { isBusy: () => false, suggest: () => { calls.push('old points suggest'); return { moves: [{ skillId: 'fish', from: 0, to: 1 }], innerMoves: [] }; }, apply: async () => { calls.push('old points'); } },
    solvePoints: { active: () => false, isBusy: () => false, plan: () => ({ moves: [] }), apply: async () => 0 },
    supplies: { apply: async () => { calls.push('food settings'); return 1; }, applyPotions: async () => { calls.push('plan potions'); return 1; }, applyXpFinishes: async () => { calls.push('plan finishes'); return 1; } },
    crafting: { apply: async () => { calls.push('plan gear'); return 1; }, applyScrap: async () => { calls.push('scrap'); return 1; }, applyXpCrafts: async () => { calls.push('plan crafts'); return 1; } },
    rewards: mk('free reward'), consumables: mk('consumables'), slayLane: mk('lane'), dailyTools: mk('daily tools'), barterPanel: mk('barter panel'),
    gear: mk('combat setup'), questMgr: mk('quests'), talents: mk('talents', { unconfirmed: 0 }), alms: mk('alms'), fortress: { isActive: () => false },
    getModel: async () => ({ slotSig: () => '' }), status: () => {},
  });
  cfg.autoRun = true;
  await auto.tick();
  assert.deepEqual(calls, ['free reward', 'barter panel', 'plan potions', 'plan finishes', 'plan gear', 'plan crafts', 'talents']);
});

test('automatic mode leaves the queue alone when the plan has no prices for it', async () => {
  const calls = [];
  const conn = { state: { initialized: true }, onMessage: () => {} };
  const cfg = { autoRun: false, locks: {}, mode: 'value' };
  let plan = { mode: 'distance', planOff: 'no solve of today\'s state yet' };
  const planner = { isRunning: () => false, filledSlots: () => [], buildPlan: () => plan, execute: async () => { calls.push('queue'); } };
  const auto = createAutoMode({ win: { setInterval: () => 1, clearInterval: () => {} }, conn, cfg, planner, levers: { isBusy: () => false, suggest: () => null }, getModel: async () => ({ slotSig: () => '' }), status: () => {} });
  cfg.autoRun = true;
  await auto.tick();
  assert.deepEqual(calls, []);
  plan = { mode: 'value', valueHours: 1 };
  auto.markDirty();
  await auto.tick();
  assert.deepEqual(calls, ['queue']);
});

test('an old step\'s own apply sends nothing and says it is switched off', async () => {
  const mods = { alms: createAlms, consumables: createConsumables, dailyTools: createDailyTools, slayLane: createSlayLane, gear: createGearApp, quests: createQuestManager, points: createLeverPlanner };
  for (const [name, make] of Object.entries(mods)) {
    const sent = [], said = [];
    const conn = { state: { initialized: true, player: { skills: {}, bank: [] }, customState: {}, taskQueue: [] }, send: (t, d) => sent.push([t, d]), onMessage: () => () => {}, samples: {} };
    const mod = make({ conn, cfg: { paceMin: 0, paceMax: 0, save() {} }, planner: {}, knowledge: null, getModel: async () => ({}), status: s => said.push(s) });
    assert.equal(await mod.apply({}), 0, name);
    assert.deepEqual(sent, [], name);
    assert.deepEqual(said, [OFF_STATUS], name);
  }
});

test('the free reward is still claimed, and no treasure chest is opened', async () => {
  const sent = [];
  const conn = {
    state: { player: { bank: [{ itemId: 'treasure_chest_t1', qty: 3 }] } }, samples: { thanks_status: { eligible: true } },
    send: (t, d) => { sent.push(t); if (t === 'thanks_claim') conn._msg('thanks_reward', {}); }, onMessage: fn => { conn._msg = fn; return () => {}; },
    waitFor: async f => { if (!f()) throw new Error('no answer'); },
  };
  const rw = createRewards({ conn, cfg: { paceMin: 0, paceMax: 0 }, status: () => {} });
  await rw.apply();
  assert.deepEqual(sent, ['thanks_claim']);
});

test('Run on the queue sends nothing without the plan\'s prices, whatever the Queue tab\'s mode', async () => {
  const P = x => ({ x, y: 0 });
  const nodes = [{ id: 'b0', type: 'bank', position: P(0) }, { id: 'b1', type: 'bank', position: P(1000) },
    { id: 'a', type: 'skill', position: P(50), nearestBankId: 'b0', nearestBankPath: [P(50), P(0)] }, { id: 'b', type: 'skill', position: P(1050), nearestBankId: 'b1', nearestBankPath: [P(1050), P(1000)] }];
  const model = createModel({ nodes, paths: { bankPaths: { 'b0:b1': [P(0), P(1000)] } }, encounters: [], quests: [] });
  const opt = n => ({ kind: 'skill', task: { skill: 'forage', quantity: 1, activityName: n, activityId: 'act_' + n, nodeId: n } });
  for (const mode of ['distance', 'value']) {
    const sent = [], said = [];
    // the picked options walk a → b → a; the shorter route (by distance) would change a pick
    const state = { initialized: true, currentTask: opt('a').task, slayTask: null, scrolls: {}, quests: { active: {}, completed: [] }, taskQueue: [{ options: [opt('b'), opt('a')], selectedIndex: 0 }, { options: [opt('a'), opt('b')], selectedIndex: 0 }] };
    const planner = createRoutePlanner({ conn: { state, send: (t, d) => sent.push([t, d]) }, cfg: { ...DEFAULTS, locks: {}, pins: {}, mode, save() {} }, getModel: async () => model, status: s => said.push(s) });
    let plan = null;
    await planner.execute(true, p => { plan = p; });
    assert.equal(plan.mode, 'distance', mode);
    assert.deepEqual(sent, [], mode);
    assert.match(said[said.length - 1], /Queue left as it is: no solve of today's state yet\./, mode);
  }
});
