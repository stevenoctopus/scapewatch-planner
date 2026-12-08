// Smoke test on Steven's real account and the real game data (test/real-account.js). The data isn't in the repository,
// so every test here skips when it is missing (CI). With it, the account is checked against the export, and the
// simulator runs on it: SW_REAL_STEPS steps by default (40; a whole run takes far longer than a test suite should), the
// whole run with SW_REAL_FULL=1. The finish, step count and time are reported as test diagnostics.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realAccount, realDataMissing } from './real-account.js';
import { simulate } from '../src/core/sim/simulate.js';
import { fortressCalFor } from '../src/core/sim/rates.js';

const missing = realDataMissing();
let memo = null;
const account = () => memo || (memo = realAccount());

test('real account: the model and the account come from the game data and the export', { skip: missing || false }, () => {
  const { m, p, ctx, xpTable, files, exported } = account();
  const gi = exported.gameInit;
  // the model holds every encounter, mob type, quest, node and item of the files
  assert.equal(m.encounters.length, files.mobs.encounters.length);
  assert.equal(Object.keys(m.mobTypes).length, Object.keys(files.mobs.mobTypes).length);
  assert.equal(m.quests.length, files.quests.quests.length);
  assert.equal(Object.keys(m.items).length, Object.keys(files.items.items).length);
  assert.equal(Object.keys(m.nodesById).length, files.nodes.nodes.length);
  assert.ok(xpTable && xpTable.xpForLevel, 'xp-table.json has xpForLevel');
  assert.equal(m.skilling.getActivitiesData(), exported.customState.activitiesData);
  // the account is the export's game_init
  assert.deepEqual(p.skills, gi.skills);
  assert.deepEqual(p.equipmentLoadouts, gi.equipmentLoadouts);
  assert.deepEqual(p.unlocks, gi.unlocks);
  assert.equal(p.collectionsCount, gi.collectionsCount);
  let gold = 0;
  for (const list of [gi.bank, gi.inventory]) for (const x of list || []) if (x && x.itemId === 'gold') gold += x.qty || x.count || 0;
  assert.equal(p.gold, gold);
  // the context is the export's custom state and knowledge
  assert.equal(ctx.ad, exported.customState.activitiesData);
  assert.deepEqual(ctx.levers, exported.customState.weights.skills);
  assert.ok(ctx.measured && !ctx.measured.goldPerAction, 'no recorded gold: gold comes from published figures');
  // the Fortress walking speed and bag worked out from the game's rules shows as the lobby did (one decimal)
  const lobby = exported.knowledge && exported.knowledge.fortress && exported.knowledge.fortress.lobby;
  // The account is the export's game_init (the page's load); the lobby is the last one seen, which can be hours
  // later: Vigor may have levelled in between (export of 8 Dec 2026, 4:59 PM UTC: Vigor 21 at the load, the lobby of
  // 4:03 PM shows 12.8 and 11.5, the rules' speed at Vigor 22; at 21 they give 12.7). So the lobby must be the rules'
  // speed at the account's Vigor level or one of the next two.
  if (lobby && lobby.you) {
    const r1 = x => Math.round(x * 10) / 10, v = p.skills.vigor;
    const cals = [0, 1, 2].map(up => fortressCalFor(m, { ...p, skills: { ...p.skills, vigor: { ...v, level: v.level + up } } }, ctx.fortressCal, 0));
    const hit = cals.find(cal => r1(cal.steps.you) === lobby.you && r1(cal.steps.clone) === lobby.clone);
    assert.ok(hit, 'lobby ' + lobby.you + ' / ' + lobby.clone + ', rules ' + cals.map(c => r1(c.steps.you) + ' / ' + r1(c.steps.clone)).join(', '));
    if (lobby.bag) assert.equal(hit.bag, lobby.bag);
  }
});

test('real account: simulate runs and reports its finish, steps and time', { skip: missing || false }, t => {
  const { m, p, ctx } = account();
  const full = process.env.SW_REAL_FULL === '1';
  const maxSteps = full ? undefined : Number(process.env.SW_REAL_STEPS) || 40;
  const t0 = performance.now();
  const r = simulate(m, p, {}, ctx, maxSteps ? { maxSteps } : {});
  const ms = performance.now() - t0;
  assert.ok(r.steps > 0);
  if (maxSteps) assert.ok(r.steps <= maxSteps);
  // the timeline runs forward in time
  for (let i = 1; i < r.timeline.length; i++) assert.ok(r.timeline[i].t >= r.timeline[i - 1].t, 'timeline in order at ' + i);
  // a finish is a time, or null with a reason
  if (r.finishHours == null) assert.ok(r.blocking.length > 0, 'no finish without a blocking reason');
  else assert.ok(r.finishHours > 0);
  const lastT = r.timeline.length ? r.timeline[r.timeline.length - 1].t : 0;
  t.diagnostic(`${full ? 'full run' : maxSteps + '-step run'}: ${r.steps} steps in ${(ms / 1000).toFixed(1)} s (${(ms / r.steps).toFixed(0)} ms/step), sim time reached ${lastT.toFixed(1)} h`);
  t.diagnostic(`finishHours ${r.finishHours}, partialFinishHours ${r.partialFinishHours}, expectedFinishHours ${r.expectedFinishHours}`);
  t.diagnostic('blocking: ' + r.blocking.join(' | '));
});
