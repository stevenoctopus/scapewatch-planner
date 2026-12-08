// The weight points of the solve of today's state, applied in the game (src/app/solvePoints.js) and by automatic
// mode (src/app/autoMode.js), with the player's locks held by the solve (src/app/simApp.js lockSpec).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { solvePointMoves, mainSetting, createSolvePoints } from '../src/app/solvePoints.js';
import { createAutoMode } from '../src/app/autoMode.js';
import { lockSpec } from '../src/app/simApp.js';
import { settingOf } from '../src/core/sim/levers.js';
import { leverPlanHtml } from '../src/ui/panel.js';

const weights = () => ({
  skills: { fish: 2, mine: 0, cook: -1, quests: 1, luck: 3 },
  activities: { fish: { trout: { weight: 0, quantity: 2 }, eel: { weight: 3, quantity: 0 } }, slay: { rat: { weight: 0, quantity: 0 }, bat: { weight: 1, quantity: 0 } } },
  nodes: { fish: { pond: 1 } },
});
const target = { skills: { fish: 0, mine: 2, cook: -1 }, acts: { fish: { trout: 2, eel: 0, pike: 1 }, slay: { rat: 2, bat: 1 } } };
const lvOf = (w, t = target) => ({ current: settingOf(w), settings: [{ setting: { skills: { fish: 5 }, acts: {} }, share: 0.2 }, { setting: t, share: 0.8 }], budget: { total: 0, individual: {} } });

test('the setting applied is the one the solve plays on the most rows', () => {
  assert.equal(mainSetting(lvOf(weights())).share, 0.8);
  assert.equal(mainSetting(null), null);
  assert.equal(mainSetting({ settings: [] }), null);
});

test('moves: only the points that differ, lowerings first by refund, monsters under slay, no entry no move', () => {
  const w = weights(), r = solvePointMoves(lvOf(w), w);
  assert.equal(r.stale, false);
  assert.deepEqual(r.moves, [
    { kind: 'skill', skillId: 'fish', from: 2, to: 0 },   // refunds 75
    { kind: 'skill', skillId: 'mine', from: 0, to: 2 },   // costs 75
    { kind: 'activity', skill: 'fish', id: 'eel', from: 3, to: 0 },   // refunds 35
    { kind: 'activity', skill: 'fish', id: 'trout', from: 0, to: 2 }, // costs 15
    { kind: 'activity', skill: 'slay', id: 'rat', from: 0, to: 2 },
  ]);
  assert.equal(r.skipped, 1); // pike: the game's weights map has no entry for it
  // quests, luck, quantities and nodes are never in a move
  assert.ok(!r.moves.some(x => x.skillId === 'quests' || x.skillId === 'luck'));
});

test('stale: the account\'s points moved since the solve, so nothing is sent', () => {
  const w = weights(), lv = lvOf(w);
  w.skills.mine = 1;
  assert.deepEqual(solvePointMoves(lv, w), { moves: [], skipped: 0, stale: true, share: 0.8 });
  // a quantity, node, Quests or Luck change is not a weight point: not stale
  const w2 = weights(), lv2 = lvOf(w2);
  w2.skills.luck = 4; w2.activities.fish.trout.quantity = -1; w2.nodes.fish.pond = 3;
  assert.equal(solvePointMoves(lv2, w2).stale, false);
  assert.deepEqual(solvePointMoves(null, w2), { moves: [], skipped: 0, stale: false, share: 0 });
});

function rig({ solvePoints = true, nowOn = true, autoReady = true } = {}) {
  const w = weights(), sent = [], said = [];
  const conn = {
    state: { customState: { weights: w }, initialized: true },
    send: (type, body) => {
      sent.push([type, body]);
      if (type === 'set_skill_lever') w.skills[body.skillId] = body.newValue;
      if (type === 'set_activity_lever') w.activities[body.skillId][body.activityId][body.leverType] = body.newValue;
    },
    refreshCustomState: async () => {},
    onMessage: () => {},
  };
  let asked = 0, lv = lvOf(w);
  const sim = { getNowPrices: () => ({ snap: { levers: lv } }), requestNow: () => { asked++; }, nowOn: () => nowOn };
  const cfg = { paceMin: 0, paceMax: 0, solvePoints, save() {} };
  const sp = createSolvePoints({ conn, cfg, sim: () => sim, status: (msg, err) => said.push([msg, !!err]), sleep: async () => {}, ...(autoReady == null ? {} : { autoReady }) });
  return { w, sent, said, conn, cfg, sp, sim, asked: () => asked, setLv: x => { lv = x; } };
}

test('apply sends the game\'s own lever messages in order, then asks for a new solve', async () => {
  const r = rig();
  assert.equal(await r.sp.apply(), 5);
  assert.deepEqual(r.sent, [
    ['set_skill_lever', { skillId: 'fish', newValue: 0 }],
    ['set_skill_lever', { skillId: 'mine', newValue: 2 }],
    ['set_activity_lever', { skillId: 'fish', activityId: 'eel', leverType: 'weight', newValue: 0 }],
    ['set_activity_lever', { skillId: 'fish', activityId: 'trout', leverType: 'weight', newValue: 2 }],
    ['set_activity_lever', { skillId: 'slay', activityId: 'rat', leverType: 'weight', newValue: 2 }],
  ]);
  assert.deepEqual(r.said[r.said.length - 1], ['Weight points set by the solve (5 changes).', false]);
  assert.equal(r.asked(), 1);
  // the quantity beside a weight is untouched
  assert.equal(r.w.activities.fish.trout.quantity, 2);
  // the solve is now stale (it started from the old points): a second press sends nothing
  assert.equal(await r.sp.apply(), 0);
  assert.equal(r.sent.length, 5);
  assert.match(r.said[r.said.length - 1][0], /changed since the solve/);
});

test('apply reports the points the game refused', async () => {
  const r = rig();
  const send = r.conn.send;
  r.conn.send = (type, body) => { if (body.skillId === 'mine') return; send(type, body); };
  assert.equal(await r.sp.apply(), 5);
  assert.deepEqual(r.said[r.said.length - 1], ['5 weight points sent; 1 did not take (the game refused them).', true]);
});

test('active only with the setting on and the solve running', () => {
  assert.equal(rig().sp.active(), true);
  assert.equal(rig({ solvePoints: false }).sp.active(), false);
  assert.equal(rig({ nowOn: false }).sp.active(), false);
});

test('with automatic use paused the button still applies and automatic mode does not; it is not paused by default', async () => {
  const r = rig({ autoReady: false });
  assert.equal(r.sp.paused, true);
  assert.equal(r.sp.active(), false);
  assert.ok(await r.sp.apply() > 0);
  const d = rig({ autoReady: null });
  assert.equal(d.sp.paused, false);
  assert.equal(d.sp.active(), true);
});

function autoRig(r) {
  const calls = [];
  const levers = { isBusy: () => false, suggest: () => { calls.push('old suggest'); return { moves: [{ skillId: 'fish', from: 2, to: 1 }], innerMoves: [] }; }, apply: async () => { calls.push('old apply'); } };
  const planner = { isRunning: () => false, filledSlots: () => [], buildPlan: () => ({ same: true }), execute: async () => {} };
  // (switched on after it is made, so the test drives every tick itself)
  const cfg = Object.assign(r.cfg, { autoRun: false, locks: {}, mode: 'value' });
  const win = { setInterval: () => 1, clearInterval: () => {} };
  const auto = createAutoMode({ win, conn: r.conn, cfg, planner, levers, solvePoints: r.sp, getModel: async () => ({ slotSig: () => '' }), status: () => {} });
  cfg.autoRun = true;
  return { auto, calls };
}

test('automatic mode sets the solve\'s weight points and leaves the Points table\'s plan alone', async () => {
  const r = rig(), a = autoRig(r);
  await a.auto.tick(); await a.auto.tick();
  assert.equal(r.sent.length, 5);
  assert.deepEqual(a.calls, []);
  assert.ok(a.auto.log().some(x => /Weight points by the solve: fish 2→0, mine 0→2, eel 3→0, trout 0→2, rat 0→2/.test(x)), a.auto.log().join('\n'));
  // a new solve between two full updates is applied at the next tick
  r.setLv(lvOf(r.w, { skills: { fish: 1, mine: 2, cook: -1 }, acts: {} }));
  await a.auto.tick();
  assert.equal(r.sent.length, 5);
  a.auto.solved();
  await a.auto.tick();
  assert.deepEqual(r.sent[5], ['set_skill_lever', { skillId: 'fish', newValue: 1 }]);
});

test('automatic mode keeps the Points table\'s plan when the setting is off or no solve runs', async () => {
  for (const o of [{ solvePoints: false }, { nowOn: false }]) {
    const r = rig(o), a = autoRig(r);
    await a.auto.tick(); await a.auto.tick();
    assert.equal(r.sent.length, 0);
    assert.deepEqual(a.calls, ['old suggest', 'old apply']);
  }
});

test('lockSpec: the Points table\'s locks as the lever search reads them', () => {
  assert.equal(lockSpec(null), null);
  assert.equal(lockSpec({ leverLocks: {}, innerLocks: {} }), null);
  assert.deepEqual(lockSpec({ leverLocks: { fish: true, 'mine:inner': true, cook: false }, innerLocks: { fish: { 'a:trout:weight': true, 'a:trout:quantity': true } } }),
    { skills: { fish: true }, inner: { mine: true }, acts: { fish: { trout: true } } });
});

test('the Plan tab offers the button, says when the solve is stale, and shows the automatic switch', () => {
  const w = weights(), lv = { ...lvOf(w), settings: [{ setting: target, share: 1 }], finishNow: 200, finishSolve: 190 };
  const h = leverPlanHtml(lv, { auto: true, autoOn: true });
  assert.match(h, /<button class="go sl-apply" >Apply 6 weight points<\/button>/);
  assert.match(h, /finish 5\.00% sooner/);
  assert.match(h, /data-k="solvePoints" checked>Keep these applied in automatic mode \(on now\)/);
  assert.match(leverPlanHtml(lv, { stale: true }), /sl-apply" disabled>Your points changed; solving again…/);
  assert.match(leverPlanHtml(lv, { busy: true }), /sl-apply" disabled>Setting weight points…/);
  assert.match(leverPlanHtml({ current: settingOf(w), settings: [{ setting: settingOf(w), share: 1 }] }, { auto: false }), /already match[\s\S]*data-k="solvePoints" >/);
});
