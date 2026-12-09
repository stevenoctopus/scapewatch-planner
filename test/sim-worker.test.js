// The solve worker's `now` message (worker/simWorker.js; review M7): the plan's prices at the state sent, computed by
// core/sim/optionValue.js nowPrices on the worker's own model. The worker's globals (self, fetch) are stood in for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { nowPrices } from '../src/core/sim/optionValue.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const ad = { fish: { type: 'gathering', activities: TL.map((level, tier) => ({ id: 'fish' + tier, tier, level, successXP: Math.round(10 * Math.pow(2, tier / 2)) })) } };
// the game's data files as the worker fetches them (core/model.js loadModel): an empty world and the XP table
const FILES = { 'nodes.json': { nodes: [] }, 'paths.json': { bankPaths: {} }, 'mobs.json': { encounters: [], mobTypes: {} }, 'quests.json': { quests: [] }, 'items.json': { items: {} }, 'raid-trees.json': {}, 'xp-table.json': xpTable };

const out = [];
let waiters = [], serve = true, fetched = [];
globalThis.self = { postMessage: x => { out.push(x); for (const w of waiters.splice(0)) w(); } };
globalThis.fetch = async url => {
  const name = String(url).split('/').pop();
  fetched.push(String(url));
  if (!serve || !(name in FILES)) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(FILES[name])) };
};
await import('../src/worker/simWorker.js');
const send = d => self.onmessage({ data: d });
const reply = nid => new Promise(res => { const chk = () => { const r = out.find(x => x.t === 'now' && x.nid === nid); if (r) res(r); else waiters.push(chk); }; chk(); });

const p = { pets: {}, capes: {}, unlocks: {}, collectionsCount: 73, collectionsTotal: 2368, skills: { fish: { xp: xpTable.xpForLevel[45] + 10 } } };
const ctx = { ad, levers: {}, measured: { goldPerAction: {} }, goals: { fish: xpTable.xpForLevel[46] } };

test('now: the game data can\'t be loaded: the request is answered with the error, by its id', async () => {
  serve = false;
  send({ t: 'init', origin: 'https://game.example' });
  send({ t: 'now', nid: 7, p, ctx });
  const r = await reply(7);
  assert.equal(r.val, undefined);
  assert.match(r.error, /Could not load \/shared\/data\/.*\(404\)/);
  assert.ok(fetched.every(u => u.startsWith('https://game.example/shared/data/')));
});

test('now: the prices of the state sent, as nowPrices gives them on the same data; no policy is applied', async () => {
  serve = true; // (a failed load is not kept: the next request loads again)
  send({ t: 'now', nid: 8, p, ctx, modelState: { killFactor: 1 }, policy: { levers: [{ at: 0, levers: { luck: 5 } }] } });
  const r = await reply(8);
  assert.equal(r.error, undefined);
  const m = createModel({ nodes: [], paths: { bankPaths: {} }, encounters: [], mobTypes: {}, quests: [], items: {}, raidTrees: {}, xpTable, raids: null, activitiesData: ad });
  const direct = nowPrices(m, p, ctx);
  assert.equal(direct.error, undefined);
  assert.ok(r.val.finish > 0 && r.val.prices.xp.fish > 0);
  assert.equal(r.val.t, 0);
  assert.deepEqual(JSON.parse(JSON.stringify(r.val)), JSON.parse(JSON.stringify(direct)));
  // the solve says which part it is on before it answers (the bar at the top of the panel): goals of the caller's
  // own are no stage, so the part is the whole plan
  const i8 = out.findIndex(x => x.t === 'now' && x.nid === 8), pg = out.findIndex(x => x.t === 'progress' && x.nid === 8);
  assert.ok(pg >= 0 && pg < i8);
  assert.deepEqual([out[pg].phase, out[pg].solves], ['plan', 0]);
  // a state with nothing left to plan: the reason comes back as the value's error, not as a thrown one
  send({ t: 'now', nid: 9, p, ctx: { ...ctx, goals: { fish: 1 } } });
  const none = await reply(9);
  assert.equal(none.error, undefined);
  assert.match(none.val.error, /no split/);
  // each request gets its own answer
  assert.deepEqual(out.filter(x => x.t === 'now').map(x => x.nid), [7, 8, 9]);
});

// The `boosts` message (sim/boosts.js boostWorths on the worker's model): answered by its id; a world with no monster
// has nothing to value, so no solve is made.
test('boosts: answered by its id; nothing to value where no monster drops an unlock', async () => {
  serve = true;
  send({ t: 'boosts', bid: 4, p, ctx, snap: { mobs: {} } });
  const r = await new Promise(res => { const chk = () => { const x = out.find(y => y.t === 'boosts' && y.bid === 4); if (x) res(x); else waiters.push(chk); }; chk(); });
  assert.equal(r.error, undefined);
  // (the late-game bounds and their check are no longer part of this answer: the `bounds` message below)
  assert.deepEqual(r.val, { base: null, list: [] });
});

// The `talents` message (sim/talentPlan.js talentPlan on the worker's model): answered by its id with the finish of
// the state sent; a world with no talent trees has nothing to decide.
test('talents: answered by its id, the base finish the solve\'s own; no tree, nothing decided', async () => {
  serve = true;
  send({ t: 'talents', tid: 3, p, ctx, creditHours: 0, respec: { delve: true, fortify: true } });
  const r = await new Promise(res => { const chk = () => { const x = out.find(y => y.t === 'talents' && y.tid === 3); if (x) res(x); else waiters.push(chk); }; chk(); });
  assert.equal(r.error, undefined);
  const m = createModel({ nodes: [], paths: { bankPaths: {} }, encounters: [], mobTypes: {}, quests: [], items: {}, raidTrees: {}, xpTable, raids: null, activitiesData: ad });
  assert.equal(r.val.base, nowPrices(m, p, ctx).finish);
  assert.deepEqual(r.val.trees, {});
  assert.equal(r.val.solves, 1);
});

// The late-game bounds (stages.js laterBounds, stageLater) have a message of their own, `bounds`, so that the engine
// can ask them of another worker (app/simEngine.js bounds): one calculation that cannot be interrupted, which on the
// solve's worker held up every solve requested meanwhile (seen live, 8 Dec 2026). The `boosts` answer no longer
// carries them, with or without goals of the user's own.
const within = (find, ms = 2000) => new Promise((res, rej) => {
  const t = setTimeout(() => rej(new Error('no answer within ' + ms + ' ms')), ms);
  const chk = () => { const x = find(); if (x) { clearTimeout(t); res(x); } else waiters.push(chk); };
  chk();
});
const ctxStage = { ad, levers: {}, measured: { goldPerAction: {} } }; // (no goals of the user's own: the solve is a stage)

test('boosts: the late-game bounds are not worked out with the boosts (the solve\'s worker stays free for a solve)', async () => {
  serve = true;
  send({ t: 'boosts', bid: 11, p, ctx: ctxStage, snap: { mobs: {} } });
  const r = await within(() => out.find(y => y.t === 'boosts' && y.bid === 11));
  assert.equal(r.error, undefined);
  assert.deepEqual(Object.keys(r.val).sort(), ['base', 'list']);
});

test('bounds: answered by its id with { bounds, later }; with goals of the user\'s own there is nothing to bound', async () => {
  serve = true;
  send({ t: 'bounds', gid: 5, p, ctx: ctxStage });
  const r = await within(() => out.find(y => y.t === 'bounds' && y.gid === 5));
  assert.equal(r.error, undefined);
  assert.deepEqual(Object.keys(r.val).sort(), ['bounds', 'later']);
  // (the values are stages.js's own, tested in sim-stages.test.js: here only that they are its answer's shape)
  assert.ok(r.val.bounds === null || (typeof r.val.bounds === 'object' && 'gold' in r.val.bounds && 'luck' in r.val.bounds), JSON.stringify(r.val.bounds));
  send({ t: 'bounds', gid: 6, p, ctx });
  const g = await within(() => out.find(y => y.t === 'bounds' && y.gid === 6));
  assert.deepEqual(g.val, { bounds: null, later: null });
});
