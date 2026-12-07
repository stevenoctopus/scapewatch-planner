// Movement potions in the Fortress: the run walks at totalMovementSpeed with the potion's potionMult (you only; clones
// don't get it), uses one charge per step walked from the drain start on, and the planner weighs potion runs (banked
// potions, or brewed as it goes from (Unf) potions and Jars of Sweat) against the plain run in the LP.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, fightTrack, fortressCalFor, materialStock, potionPool, JAR_POOL, potionTrackId, CLONE_MOVE_MULT } from '../src/core/sim/rates.js';
import { simulate } from '../src/core/sim/simulate.js';
import { potionDrainStart, FORTRESS } from '../src/core/fortress.js';
import { grabObject } from '../src/core/gameScript.js';
import { R } from '../src/core/rules.js';

const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);
const ROLE = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew'];
const m = createModel({ nodes: [], paths: [], encounters: [], items: {}, xpTable, activitiesData: {} });
const cal = { steps: { you: 10, clone: 9 }, bag: 28, rare: null, xpBonus: 0, xpCheck: null, measured: true };
const player = (L, extra = {}) => ({
  pets: {}, capes: {}, unlocks: {}, collectionsCount: 0, collectionsTotal: 0, bank: [],
  skills: { ...Object.fromEntries(ROLE.map(s => [s, { xp: X(L) }])), fortify: { xp: 0 } }, ...extra,
});
const ctxF = { ad: {}, levers: {}, measured: {}, fortressCal: cal };

test('the potion constants are the game script\'s (when the game files are here)', t => {
  const f = (process.env.SW_GAME_DATA || '/mnt/project-files/data/game-data') + '/game.js.gz';
  if (!existsSync(f)) return t.skip('no game script');
  const js = gunzipSync(readFileSync(f)).toString('utf8');
  assert.deepEqual(grabObject(js, 'MOVEMENT_POTION_LOOKUP'), R.MOVEMENT_POTION_LOOKUP);
  assert.ok(js.includes('GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE:' + R.GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE + ','));
  const fin = grabObject(js, 'FINISHING_RECIPES');
  for (const id of Object.keys(R.MOVEMENT_POTION_FINISH)) {
    const r = fin.find(x => x.resultId === id), F = R.MOVEMENT_POTION_FINISH[id];
    assert.deepEqual([r.unfPotionId, r.rawId, r.procId, r.tier, r.xp, r.rawCount || 1], [F.unf, F.raw, null, F.tier, F.xp, 1], id);
  }
});

test('drain start: wave w lands at 120 + 20 (w − 1) s; 0 drains from the start', () => {
  assert.equal(potionDrainStart(6), 220);
  assert.equal(potionDrainStart(1), 120);
  assert.equal(potionDrainStart(0), 0);
  assert.equal(potionDrainStart(undefined), 0);
});

test('with a potion you walk at totalMovementSpeed with potionMult; clones keep their speed', () => {
  const p = player(10), pp = toPlayer(initState(p, m), p);
  const base = 10 + 2 * (0.1 + 0.0005);
  const c0 = fortressCalFor(m, pp, cal, 0), c1 = fortressCalFor(m, pp, cal, 0, { mult: 0.3, drainFromWave: 6 });
  assert.ok(rel(c1.steps.you, base * 1.3) < 1e-12);
  assert.equal(c1.steps.clone, c0.steps.clone);
  assert.ok(rel(c0.steps.clone, base * CLONE_MOVE_MULT) < 1e-12);
  assert.deepEqual(c1.potion, { drainFromWave: 6, clones: false });
  assert.equal(c0.potion, undefined);
});

// Your steps walked in [from, upto] of a run, integrated on a fine grid from the trip shape alone (you never switch role).
function walkedByGrid(x, end, from) {
  const segs = [[0, x.g0], [x.g0 + x.gT, x.p0], [x.p0 + x.pT, x.trip]];
  const speed = [FORTRESS.SPOT_STEPS / x.g0, FORTRESS.PROCESS_STEPS / (x.p0 - x.g0 - x.gT), FORTRESS.SPOT_STEPS / (x.trip - x.p0 - x.pT)];
  const dt = 1e-3;
  let n = 0;
  for (let t = from + dt / 2; t < end; t += dt) {
    const r = t % x.trip;
    for (let k = 0; k < 3; k++) if (r >= segs[k][0] && r < segs[k][1]) n += speed[k] * dt;
  }
  return n;
}

test('charges used in a run: your steps walked from the drain start on, none of the clones\'', () => {
  for (const L of [10, 30]) {
    const p = player(L), pp = toPlayer(initState(p, m), p);
    for (const drain of [0, 6]) {
      const c = fortressCalFor(m, pp, cal, 0, { mult: 0.15, drainFromWave: drain });
      const r = m.fortress.run(pp, 'fish', c);
      const want = walkedByGrid(r.members[0], r.seconds, potionDrainStart(drain));
      assert.ok(Math.abs(r.potionCharges - want) < 0.05, L + '/' + drain + ': ' + r.potionCharges + ' vs ' + want);
    }
    // no potion: no charges field, and the run is byte for byte the old one
    const r0 = m.fortress.run(pp, 'fish', fortressCalFor(m, pp, cal, 0));
    assert.equal('potionCharges' in r0, false);
  }
});

test('fortify potion tracks: built only with stock, using potions at charges ÷ duration per run', () => {
  const p = player(30);
  const st0 = initState(p, m);
  st0.stock = materialStock(p, ctxF);
  const t0 = trackRates(st0, p, m, ctxF);
  assert.deepEqual(Object.keys(t0).filter(id => id.startsWith('fortify:')), []);
  const pb = { ...p, bank: [{ itemId: 'swift_potion', qty: 3 }] };
  const st = initState(pb, m);
  st.stock = materialStock(pb, ctxF);
  assert.deepEqual(st.stock, { [potionPool('swift_potion')]: 3 });
  const tr = trackRates(st, pb, m, ctxF), id = potionTrackId('swift_potion', false), t = tr[id];
  assert.equal(t.known, true);
  const pp = toPlayer(st, pb);
  const best = m.fortress.bestParty(pp, fortressCalFor(m, pp, cal, m.skilling.xpBonus(pp, 'fortify'), { mult: 0.15, drainFromWave: 6 }), 'waves');
  assert.equal(t.xp.fortify, best.xpPerHour);
  assert.ok(t.xp.fortify >= tr.fortify.xp.fortify, 'a faster walk never makes the best run worse');
  assert.equal(t.src.kind, 'fortress');
  assert.equal(t.src.uses[potionPool('swift_potion')], best.potionCharges / 5000 * 3600 / best.seconds);
  assert.deepStrictEqual(trackRates(st, pb, m, ctxF, { nocache: true })[id], t);
});

test('the active potion counts as its charges left; brew tracks need Brew at the tier, jars and the (Unf) pool', () => {
  const ad = { brew: { activities: [{ id: 'unf_swift_potion', tier: 3 }, { id: 'unf_fleet_potion', tier: 6 }] } };
  const ctx = { ...ctxF, ad };
  const p = player(30, { bank: [{ itemId: 'jar_of_sweat', qty: 10 }, { itemId: 'unf_swift_potion', qty: 4 }], activePotions: { movement: [{ potionId: 'fleet_potion', yardsRemaining: 750 }] } });
  const stock = materialStock(p, ctx);
  assert.deepEqual(stock, { [JAR_POOL]: 10, 'made:brew:t3': 4, [potionPool('fleet_potion')]: 0.25 });
  const st = initState(p, m);
  st.stock = stock;
  const ids = Object.keys(trackRates(st, p, m, ctx)).filter(id => id.startsWith('fortify:')).sort();
  // Brew 30: Swift can be finished, Fleet (Brew 60) can't; the active Fleet potion can be used
  assert.deepEqual(ids, [potionTrackId('swift_potion', true), potionTrackId('fleet_potion', false)]);
  const t = trackRates(st, p, m, ctx)[potionTrackId('swift_potion', true)];
  const u = t.src.potionsPerHour;
  assert.deepEqual(t.src.uses, { 'made:brew:t3': u, [JAR_POOL]: u });
  assert.ok(rel(t.xp.brew, 46 * u) < 1e-12);
});

test('the planner uses banked potions only when they shorten the run, and spends no more than it holds', () => {
  const p = player(30);
  const goal = 40000;
  const r0 = simulate(m, p, {}, { ...ctxF, goals: { fortify: goal } });
  const pb = { ...p, bank: [{ itemId: 'haste_potion', qty: 2 }] };
  const r1 = simulate(m, pb, {}, { ...ctxF, goals: { fortify: goal } });
  assert.ok(r0.finishHours > 0 && r1.finishHours > 0);
  assert.ok(r1.finishHours <= r0.finishHours + 1e-12, r1.finishHours + ' vs ' + r0.finishHours);
  assert.ok(!(r1.stock[potionPool('haste_potion')] < -1e-9));
});

// --- overworld walks (movePotions.js) and Jars of Sweat from fights ---
import { potionWalk } from '../src/core/sim/movePotions.js';
import { realAccount, realDataMissing } from './real-account.js';

const speed = b => 10 * (1 + 0.1 + b); // a player with a 10 % move bonus

test('walk: no potions held, or prices above the saving: walked at the plain speed', () => {
  assert.deepEqual(potionWalk({ px: 1000, speed, stock: {} }), { hours: 1000 / 11 / 3600, uses: {}, stretches: [] });
  // Swift saves (1/11 − 1/12.5)/3600 h per unit; a price above 5,000 × that keeps it in the bank
  const save = (1 / 11 - 1 / 12.5) / 3600;
  const r = potionWalk({ px: 1000, speed, stock: { [potionPool('swift_potion')]: 1 }, prices: { [potionPool('swift_potion')]: save * 5000 * 1.001 } });
  assert.deepEqual(r.uses, {});
  const r2 = potionWalk({ px: 1000, speed, stock: { [potionPool('swift_potion')]: 1 }, prices: { [potionPool('swift_potion')]: save * 5000 * 0.999 } });
  assert.ok(rel(r2.uses[potionPool('swift_potion')], 1000 / 5000) < 1e-12);
  assert.ok(rel(r2.hours, 1000 / 12.5 / 3600) < 1e-12);
});

test('walk: the best net saving first, stock-limited, the rest at the next option and then plain', () => {
  // free potions: Haste (most saving) for its 1 × 1,500 units, then Fleet's 0.5 × 3,000, then plain
  const stock = { [potionPool('haste_potion')]: 1, [potionPool('fleet_potion')]: 0.5 };
  const r = potionWalk({ px: 4000, speed, stock });
  assert.deepEqual(r.stretches, [{ potion: 'haste_potion', brewed: false, px: 1500 }, { potion: 'fleet_potion', brewed: false, px: 1500 }]);
  assert.ok(rel(r.hours, (1500 / 16 + 1500 / 14 + 1000 / 11) / 3600) < 1e-12);
  assert.deepEqual(r.uses, { [potionPool('haste_potion')]: 1, [potionPool('fleet_potion')]: 0.5 });
});

test('walk: potions finished on the way share the jars; Brew must reach the tier', () => {
  const unfPool = { swift_potion: 'made:brew:t3', fleet_potion: 'made:brew:t6' };
  const stock = { 'made:brew:t3': 5, 'made:brew:t6': 5, [JAR_POOL]: 1 };
  const r = potionWalk({ px: 10000, speed, stock, brewLevel: 60, unfPool });
  // one jar: one Fleet (3,000 units), then nothing left to finish a Swift
  assert.deepEqual(r.stretches, [{ potion: 'fleet_potion', brewed: true, px: 3000 }]);
  assert.deepEqual(r.uses, { 'made:brew:t6': 1, [JAR_POOL]: 1 });
  const low = potionWalk({ px: 10000, speed, stock, brewLevel: 59, unfPool });
  assert.deepEqual(low.stretches, [{ potion: 'swift_potion', brewed: true, px: 5000 }]);
});

test('real account: a fight on a Feeble slime makes the jar pool at kills × rolls / 52', { skip: realDataMissing() || false }, () => {
  const { m: M, p, ctx } = realAccount();
  const st = initState(p, M);
  const t = fightTrack(st, p, M, ctx, 'feeble_acid_slime');
  assert.equal(t.known, true, t.missing);
  assert.ok(rel(t.src.makes[JAR_POOL], t.src.killsPerHour * t.src.rollsPerKill / 52) < 1e-12);
  // a monster with no jar in its loot makes none
  const other = M.encounters.find(e => e.isSlay !== false && !(e.lootTable || []).some(x => x.itemId === 'jar_of_sweat'));
  const o = fightTrack(st, p, M, ctx, other.taskId);
  assert.ok(!o.src || !o.src.makes || !o.src.makes[JAR_POOL]);
  // gems too (Task FA part 3): the Feeble slime's rare feeble gem, 1 / 500 per loot roll
  assert.ok(rel(t.src.makes['item:feeble_gem'], t.src.killsPerHour * t.src.rollsPerKill / 500) < 1e-12);
});

test('real account: a quest walk uses banked Haste potions (none are worth anything else here)', { skip: realDataMissing() || false }, () => {
  const { m: M, p, ctx } = realAccount();
  const pb = { ...p, bank: [...p.bank, { itemId: 'haste_potion', qty: 20 }] };
  const r = simulate(M, pb, {}, ctx, { maxSteps: 40 });
  const ev = r.timeline.filter(e => e.kind === 'potions');
  assert.ok(ev.length >= 1, 'a walk used potions');
  const s = r.timeline.find(e => e.kind === 'questStart' && e.detail.id === ev[0].detail.quest);
  assert.ok(s && s.t === ev[0].t);
  assert.ok(ev[0].detail.uses[potionPool('haste_potion')] > 0);
});
