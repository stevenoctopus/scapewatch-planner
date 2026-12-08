import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gatherTrips, processTrips, activityNodes, expectedTravel, expectedTravelTeleport, walkPotionTrack, retravelTrack, taskMixNodes, taskWalkPx, batchOrderTravel, pairTravel, nodeTour, firingTier, encounterNodes, bagSlots, bagKind, walkVigorXp, NODE_LEVER_BASE } from '../src/core/sim/walking.js';
import { trackRates, skillTrackId, gameTaskRange, materialStock } from '../src/core/sim/rates.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { luckChanceFor } from '../src/core/rules.js';
import { realisticAccount, syntheticMap } from './realistic-account.js';
import { createModel } from '../src/core/model.js';
import { simulate } from '../src/core/sim/simulate.js';
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
import { realAccount, realDataMissing, EXPORT_FILE } from './real-account.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);

test('gathering: ceil(items / bag) − 1 mid-task trips (the last bagful goes on the walk to the next task)', () => {
  assert.equal(gatherTrips(28, 28), 0);
  assert.equal(gatherTrips(29, 28), 1);
  assert.equal(gatherTrips(56, 28), 1);
  assert.equal(gatherTrips(60, 28), 2);
  assert.equal(gatherTrips(120, 32), 3);
  assert.equal(gatherTrips(0, 28), 0);
});

test('processing: expected trips E[ceil(A / B)] − 1 for A negative binomial, against a direct sum over its pmf', () => {
  // P(A = n) = C(n−1, q−1) s^q (1−s)^(n−q), n ≥ q
  const direct = (q, s, B) => {
    let e = 0, lc = 0; // log C(n−1, q−1) at n = q: 0
    for (let n = q; n < q / s * 40 + 200; n++) {
      if (n > q) lc += Math.log(n - 1) - Math.log(n - q);
      e += Math.exp(lc + q * Math.log(s) + (n - q) * Math.log(1 - s)) * (Math.ceil(n / B) - 1);
    }
    return e;
  };
  for (const [q, s, B] of [[40, 0.75, 28], [40, 0.5, 28], [27, 0.9, 32], [100, 0.3, 56], [5, 0.2, 28], [56, 0.999, 28]]) near(processTrips(q, s, B), direct(q, s, B), 1e-9, q + ',' + s + ',' + B);
  assert.equal(processTrips(40, 1, 28), 1); // never fails: 40 actions
  assert.equal(processTrips(28, 1, 28), 0);
});

test('bag: 28 + 4 per satchel; which skills fill it', () => {
  assert.equal(bagSlots(0), 28);
  assert.equal(bagSlots(7), 56);
  assert.equal(bagKind('fish'), 'gather');
  assert.equal(bagKind('cook'), 'process');
  assert.equal(bagKind('cook', true), null); // Scrap: nothing in the bag
  assert.equal(bagKind('barter'), 'loot');
  assert.equal(bagKind('discover'), null);
  assert.equal(bagKind('vigor'), null);
  assert.equal(walkVigorXp(1000), 2);
});

test('node odds ∝ 1.25^lever among the nodes with the activity; travel and trips on the synthetic map', () => {
  const { m } = realisticAccount({ map: true });
  const ns = activityNodes(m, 'fish0', { fish0_n0: 2 });
  assert.deepEqual(ns.map(n => n.id), ['fish0_n0', 'fish0_n1']);
  near(ns[0].p, Math.pow(NODE_LEVER_BASE, 2) / (Math.pow(NODE_LEVER_BASE, 2) + 1), 1e-12);
  // the two nodes are near different banks: the walk is node → bank → bank path → bank → node
  const d = m.dist('fish0_n0', 'fish0_n1');
  const bi = id => Number(m.nodesById[id].nearestBankId.slice(4));
  near(d, ns[0].bankPx + ns[1].bankPx + 3000 * Math.abs(bi('fish0_n0') - bi('fish0_n1')), 1e-12, 'dist');
  near(expectedTravel(m, ns, ns), 2 * ns[0].p * ns[1].p * d, 1e-12, 'travel');
  const w = taskWalkPx({ m, nodes: ns, kind: 'gather', q: 60, B: 28, itemsPerProgress: 1 });
  assert.equal(w.trips, 2);
  near(w.bank, 2 * 2 * (ns[0].p * ns[0].bankPx + ns[1].p * ns[1].bankPx), 1e-12, 'bank');
});

test('skill track: the task time gains its walk at the move speed, the walk pays Vigor XP; ctx.noWalk gives the old rates', () => {
  const { m, p, ctx } = realisticAccount({ map: true });
  const st = initState(p, m), pp = toPlayer(st, p);
  const got = trackRates(st, p, m, { ...ctx }, { nocache: true }), old = trackRates(st, p, m, { ...ctx, noWalk: true }, { nocache: true });
  const v = m.valuation.moveSpeed(pp);
  for (const s of ['fish', 'cook', 'plunder']) {
    const id = skillTrackId(s, 0), t = got[id], o = old[id];
    const c = luckChanceFor(pp, ctx.levers.luck, false, s, m.items);
    // the old rate's task time, back from tasks per hour; the walk's from src.walk
    const T = 3600 / o.src.tasksPerHour, W = t.src.walk.pxPerHour / t.src.tasksPerHour / v;
    near(t.src.tasksPerHour, 3600 / (T + W), 1e-12, s + ' tasks per hour');
    near(t.xp[s], o.xp[s] * T / (T + W), 1e-12, s + ' XP');
    near(t.luckXp, o.luckXp * T / (T + W), 1e-12, s + ' Luck XP');
    near(t.src.successPerHour, o.src.successPerHour * T / (T + W), 1e-12, s + ' successes');
    near(t.xp.vigor, t.src.walk.pxPerHour / 500, 1e-12, s + ' Vigor XP');
    near(t.src.walk.share, W / (T + W), 1e-12, s + ' walk share');
    // the walk per task: travel from another task of the track, plus the bank trips (normal and lucky mixed)
    const ns = activityNodes(m, t.src.activityId, null), bankPx = ns.reduce((a, n) => a + n.p * n.bankPx, 0);
    near(W * v, expectedTravel(m, ns, ns) + t.src.walk.tripsPerTask * 2 * bankPx, 1e-9, s + ' walk px');
    assert.ok(c > 0);
    assert.equal(old[id].src.walk, undefined);
  }
  // fishing q items in a 28 bag, q the game's roll (rates.gameTaskRange: uniform over min..max): gatherTrips(q) a
  // normal task, gatherTrips(2q) a lucky one (2 items per item of progress), averaged over the roll
  const c = luckChanceFor(pp, ctx.levers.luck, false, 'fish', m.items);
  const R0 = gameTaskRange('fish', got['skill:fish:t0'].src.activityId, Object.values(st.skills).reduce((a, v) => a + v.level, 0), null);
  assert.equal(R0.mean, got['skill:fish:t0'].src.taskSize);
  let tn = 0, tl = 0;
  for (let q = R0.min; q <= R0.max; q++) { tn += gatherTrips(q, 28); tl += gatherTrips(2 * q, 28); }
  const nq = R0.max - R0.min + 1;
  near(got['skill:fish:t0'].src.walk.tripsPerTask, (1 - c) * tn / nq + c * tl / nq, 1e-12);
  // Scrap processing fills no bag: no bank trips, the same travel
  assert.equal(got['skill:cook:t0:scrap'].src.walk.tripsPerTask, 0);
  assert.equal(got['skill:plunder:t0'].src.walk.tripsPerTask, 0); // loot: unknown, none counted (noted)
  assert.ok(ctx.unknownGold === undefined || true);
});

test('satchels make the bag bigger and the trips fewer; a node lever moves the odds', () => {
  const { m, p, ctx } = realisticAccount({ map: true });
  const st = initState(p, m);
  const a = trackRates(st, p, m, { ...ctx }, { nocache: true })['skill:fish:t0'];
  st.own['satchels:s1'] = 1; st.own['satchels:s2'] = 1; st.own['satchels:s3'] = 1; st.own['satchels:s4'] = 1; st.own['satchels:s5'] = 1; st.own['satchels:s6'] = 1; st.own['satchels:s7'] = 1;
  const b = trackRates(st, p, m, { ...ctx }, { nocache: true })['skill:fish:t0'];
  // a bigger bag: fewer trips per task (the size roll and the lucky chance aside)
  assert.ok(b.src.walk.tripsPerTask < a.src.walk.tripsPerTask, 'bag 56 ' + b.src.walk.tripsPerTask + ' vs 28 ' + a.src.walk.tripsPerTask);
  assert.ok(b.src.walk.pxPerHour / b.src.tasksPerHour < a.src.walk.pxPerHour / a.src.tasksPerHour);
  // a node lever: the odds move toward the node it raises
  const ns0 = activityNodes(m, 'fish0', null), ns1 = activityNodes(m, 'fish0', { fish0_n1: 4 });
  assert.ok(ns1[1].p > ns0[1].p);
  const c2 = trackRates(st, p, m, { ...ctx, nodeLevers: { fish: { fish0_n1: 4 } } }, { nocache: true })['skill:fish:t0'];
  assert.notEqual(c2.src.walk.pxPerHour, b.src.walk.pxPerHour);
});

// The rules against the owner's recorded actions (export of 7 Dec 2026): mid-task bank trips take 2 × the node's
// bank distance at the move speed, and they come after 28 items (gathering) or 28 actions (processing).
test('recorded actions: bank-trip gaps are 2 × bank distance ÷ speed, every 28 items or actions', t => {
  const why = realDataMissing();
  if (why) { t.skip(why); return; }
  const { m } = realAccount();
  const ex = JSON.parse(readFileSync(EXPORT_FILE, 'utf8'));
  const A = ex.recorded.actions.slice().sort((a, b) => a.t - b.t), Rs = ex.recorded.results.slice().sort((a, b) => a.t - b.t);
  const resAt = a => { const end = a.t + a.duration * 1000; return Rs.find(r => Math.abs(r.t - end) < 1500); };
  // a segment between two bank trips of one task (the first of a task can start with items already in the bag)
  let checked = 0, ok = 0, trips = 0, prev = null;
  const odd = [];
  let seg = [], afterTrip = false;
  for (const a of A) {
    const same = prev && prev.nodeId === a.nodeId && prev.activityId === a.activityId;
    const gap = same ? (a.t - prev.t) / 1000 - prev.duration : null;
    if (same && gap > 8) {
      const n = m.nodesById[a.nodeId], kind = bagKind(a.skill);
      const v = 2 * n.nearestBankDistance / gap;
      // a bank trip: the account walked at 11.7 to 12.3 px/s over the recording (Vigor 15 to 19, a 0.75% move
      // bonus); any other long gap is a pause (offline, a world move) and starts the count afresh
      const trip = v > 11.5 && v < 12.4;
      if (trip && (kind === 'gather' || kind === 'process')) {
        if (afterTrip) {
          // 28 items: a success makes 1, a double gather 2 (the recorded results don't hold the item count, so a
          // bagful can be 27 successes and one double, or 26 and two)
          const k = kind === 'process' ? seg.length : seg.filter(x => { const r = resAt(x); return r && r.success; }).length;
          if (kind === 'process' ? k === 28 : k >= 26 && k <= 28) ok++; else odd.push(a.skill + ' ' + a.nodeId + ' ' + k);
          checked++;
        }
        trips++;
      }
      seg = []; afterTrip = trip;
    } else if (!same) { seg = []; afterTrip = false; }
    seg.push(a); prev = a;
  }
  // export of 7 Dec: 63 trips, 23 between two trips, 21 of them exactly a bagful. The other two came sooner (14
  // and 24 successes; the export of 8 Dec, 4:59 PM UTC, has the same two and one of 26 successes, a bagful with
  // two double gathers): a task that ends at a node and a next one there keep the bag (WALK_NOTES.sameNode), and
  // the recording has no task boundaries to split them; a result can also go unrecorded. None came later.
  assert.ok(trips >= 40 && checked >= 15, 'trips ' + trips + ', checked between two: ' + checked);
  assert.ok(ok >= 0.9 * checked, ok + ' of ' + checked + ' bagfuls: ' + odd.join(', '));
  for (const x of odd) assert.ok(Number(x.split(' ').pop()) < 28, 'more than a bagful: ' + x);
});

test('teleports: a trip past the tier threshold lands at a random bank, the nearest bank or the destination', () => {
  // three banks on a line at 0, 13,000 and 20,000; a node 200 above each
  const X = [0, 13000, 20000];
  const nodes = X.flatMap((x, i) => [
    { id: 'b' + i, type: 'bank', position: { x, y: 0 }, activities: [] },
    { id: 'n' + i, type: 'activity', position: { x, y: 200 }, activities: ['a'], nearestBankId: 'b' + i, nearestBankDistance: 200, nearestBankPath: [{ x, y: 200 }, { x, y: 0 }] },
  ]);
  const bankPaths = { 'b0:b1': [{ x: 0, y: 0 }, { x: 13000, y: 0 }], 'b0:b2': [{ x: 0, y: 0 }, { x: 20000, y: 0 }], 'b1:b2': [{ x: 13000, y: 0 }, { x: 20000, y: 0 }] };
  const m = createModel({ nodes, paths: { bankPaths }, encounters: [], items: {}, xpTable });
  const one = id => [{ id, p: 1, bankPx: 200 }];
  assert.equal(m.dist('n0', 'n1'), 13400);
  assert.deepEqual(expectedTravelTeleport(m, one('n0'), one('n1'), 1), { px: 13400, charges: 0, teleports: 0 }); // under 15,000: walk
  assert.deepEqual(expectedTravelTeleport(m, one('n0'), one('n1'), 2), { px: 200, charges: 1, teleports: 1 }); // to n1's bank
  assert.deepEqual(expectedTravelTeleport(m, one('n0'), one('n1'), 3), { px: 0, charges: 1, teleports: 1 });
  // T1 past 15,000: a random bank, uniform (noted), then the walk from it
  const t1 = expectedTravelTeleport(m, one('n0'), one('n2'), 1);
  near(t1.px, (m.dist('b0', 'n2') + m.dist('b1', 'n2') + m.dist('b2', 'n2')) / 3, 1e-12, 'T1: mean over banks');
  assert.equal(t1.charges, 1);
  // a node distribution: only the far pairs spend charges
  const both = [{ id: 'n1', p: 0.5, bankPx: 200 }, { id: 'n2', p: 0.5, bankPx: 200 }];
  const t3 = expectedTravelTeleport(m, one('n0'), both, 3);
  near(t3.charges, 1, 1e-12);
  const t2 = expectedTravelTeleport(m, both, both, 2); // n1↔n2: 7,400, walked both ways
  near(t2.px, 0.5 * 7400, 1e-12);
  assert.equal(t2.charges, 0);
});

test('movement potion variant: every per-hour figure × 1 / ((1 − w) + w v0 / v), the potion drawn per map unit', () => {
  const t = { known: true, hours: 1, xp: { fish: 1000, vigor: 20 }, luckXp: 10, gold: 5, drops: [],
    src: { kind: 'skill', skill: 'fish', tier: 0, successPerHour: 100, successActionsPerHour: 90, tasksPerHour: 2, taskLuckXp: 50, makes: { 'raw:fish:t0': 100 }, walk: { pxPerHour: 10000, share: 0.4, tripsPerTask: 2 } } };
  const pot = { potion: 'haste_potion', brewed: false, pools: ['potion:haste_potion'], v: 15, duration: 1500 };
  const v = walkPotionTrack(t, 10, pot), k = 1 / (0.6 + 0.4 * 10 / 15);
  near(v.xp.fish, 1000 * k, 1e-12); near(v.xp.vigor, 20 * k, 1e-12); near(v.luckXp, 10 * k, 1e-12); near(v.gold, 5 * k, 1e-12);
  near(v.src.tasksPerHour, 2 * k, 1e-12); near(v.src.successPerHour, 100 * k, 1e-12); near(v.src.makes['raw:fish:t0'], 100 * k, 1e-12);
  assert.equal(v.src.taskLuckXp, 50); // per task
  near(v.src.walk.pxPerHour, 10000 * k, 1e-12);
  near(v.src.uses['potion:haste_potion'], 10000 * k / 1500, 1e-12);
  // the time per task: actions 0.6 / 2 h, walk 0.4 / 2 h × 10 / 15
  near(1 / v.src.tasksPerHour, 0.3 + 0.2 * 10 / 15, 1e-12);
  near(v.src.walk.share, (0.2 * 10 / 15) / (0.3 + 0.2 * 10 / 15), 1e-12);
  assert.deepEqual(v.src.potionWalk, { potion: 'haste_potion', brewed: false });
  assert.equal(walkPotionTrack({ ...t, src: { ...t.src, walk: undefined } }, 10, pot), null);
});

test('simulate: skilling tracks get a variant on a held movement potion, the stock is spent, the goal comes sooner', () => {
  const { m, p, ctx, xpTable: xt } = realisticAccount({ map: true });
  const goals = { fish: xt.xpForLevel[40] };
  const c = { ...ctx, goals };
  const withPots = { ...p, bank: [...(p.bank || []), { itemId: 'haste_potion', qty: 40 }] };
  const splits = [];
  const r = simulate(m, withPots, {}, c, { onSplit: (t, sh) => splits.push(sh) });
  const r0 = simulate(m, withPots, {}, c, { noWalkPotions: true });
  const ids = new Set(splits.flatMap(sh => Object.keys(sh).filter(id => sh[id] > 0)));
  assert.ok([...ids].some(id => /^skill:fish:t\d+:walk:haste_potion$/.test(id)), [...ids].join(','));
  assert.ok((r.stock['potion:haste_potion'] || 0) < 40 - 1e-6, 'potions used');
  assert.ok(r.partialFinishHours < r0.partialFinishHours, r.partialFinishHours + ' vs ' + r0.partialFinishHours);
});

test('retravelTrack: a new walk to each task rescales the track by T / (T + Δ) and pays its own Vigor XP', () => {
  const stamp = { known: true, xp: { fish: 3000 }, luckXp: 3000, gold: 0, drops: [], src: { kind: 'skill', skill: 'fish', tasksPerHour: 1.5, walk: { pxPerHour: 1500 * 1.5, share: 0.1, tripsPerTask: 0, travelPx: 1000, v: 10 } } };
  const t = { known: true, xp: { fish: 1000, vigor: 50 }, luckXp: 10, gold: 0, drops: [],
    src: { kind: 'skill', skill: 'fish', tasksPerHour: 1, successPerHour: 60, yieldPerHour: { jar_of_dirt: 2 }, scrollsPerHour: [1, 2], makes: { 'raw:fish:t0': 60 }, taskLuckXp: 7, stamp,
      walk: { pxPerHour: 3000, share: 3000 / 10 / 3600, tripsPerTask: 1, travelPx: 1000, v: 10 } } };
  // the walk to the task goes from 1,000 to 4,600 map units: +360 s on a 3,600 s task
  const u = retravelTrack(t, 4600, 10), k = 3600 / 3960;
  near(u.src.tasksPerHour, k, 1e-12); near(u.xp.fish, 1000 * k, 1e-12); near(u.src.successPerHour, 60 * k, 1e-12);
  near(u.src.yieldPerHour.jar_of_dirt, 2 * k, 1e-12); near(u.src.scrollsPerHour[1], 2 * k, 1e-12); near(u.src.makes['raw:fish:t0'], 60 * k, 1e-12);
  assert.equal(u.src.taskLuckXp, 7);
  // walked per task: 3,000 − 1,000 + 4,600 = 6,600; its Vigor XP replaces the old walk's (50 − 3000/500 is the skill's own)
  near(u.src.walk.pxPerHour, 6600 * k, 1e-12);
  near(u.xp.vigor, (50 - 6) * k + 6600 * k / 500, 1e-12);
  near(u.src.walk.share, (6600 / 10) / 3960, 1e-12);
  assert.equal(u.src.walk.travelPx, 4600);
  // the stamp's tasks walk the same
  near(u.src.stamp.src.tasksPerHour, 1 / (1 / 1.5 + 360 / 3600), 1e-12);
  // a fight with no walk gets one at the speed given
  const f = { known: true, xp: { slay: 100 }, luckXp: 0, gold: 0, drops: [], src: { kind: 'fight', taskId: 'x', killsPerHour: 40, slayTasksPerHour: 1, rollsPerKill: 1 } };
  const g = retravelTrack(f, 3600 * 5, 5);
  near(g.src.slayTasksPerHour, 0.5, 1e-12); near(g.src.killsPerHour, 20, 1e-12); assert.equal(g.src.rollsPerKill, 1);
  near(g.xp.vigor, 18000 * 0.5 / 500, 1e-12);
});

test('taskMixNodes: the previous task\'s node is a draw from the split\'s tasks, weighted by tasks per hour', () => {
  const tr = { a: { known: true, src: { kind: 'skill', tasksPerHour: 2 } }, b: { known: true, src: { kind: 'fight', slayTasksPerHour: 1 } } };
  const nodes = t => (t === tr.a ? [{ id: 'x', p: 0.5, bankPx: 1 }, { id: 'y', p: 0.5, bankPx: 2 }] : [{ id: 'y', p: 1, bankPx: 2 }]);
  // shares 0.5 / 0.5: a does 1 task an hour of the split, b 0.5
  const mix = taskMixNodes({ a: 0.5, b: 0.5 }, tr, nodes);
  assert.deepEqual(mix.map(x => x.id), ['x', 'y']);
  near(mix[0].p, 0.5 / 1.5, 1e-12); near(mix[1].p, 1 / 1.5, 1e-12);
});

test('simulate: after the first split every task walks the batched tour order of the last split\'s task mix', () => {
  const { m, p, ctx, xpTable: xt } = realisticAccount({ map: true });
  const c = { ...ctx, goals: { fish: xt.xpForLevel[35], cook: xt.xpForLevel[35] } };
  const splits = [];
  simulate(m, p, {}, c, { maxSteps: 6, onSplit: (t, sh, pr, info) => splits.push({ sh, tracks: info.tracks }) });
  assert.ok(splits.length >= 2);
  const nodesOf = t => (t.src.kind === 'skill' ? (t.src.walk ? activityNodes(m, t.src.activityId, null) : []) : t.src.kind === 'fight' ? encounterNodes(m, t.src.taskId) : []);
  let checked = 0;
  for (let i = 1; i < splits.length; i++) {
    const prev = taskMixNodes(splits[i - 1].sh, splits[i - 1].tracks, nodesOf);
    const T = splits[i].tracks, all = new Set(prev.map(x => x.id));
    for (const id in T) if (T[id].known && T[id].src && !/:walk:/.test(id)) for (const n of nodesOf(T[id])) all.add(n.id);
    const ids = [...all].sort();
    for (const id of Object.keys(splits[i].sh).filter(id => splits[i].sh[id] > 0 && T[id].src.kind === 'skill' && T[id].src.queueOrder)) {
      const t = T[id], ns = nodesOf(t), q = t.src.queueOrder;
      const ord = batchOrderTravel(m, prev, q.H, pairTravel(m, 0), px => px, nodeTour(m, ids), ids, q);
      let want = 0;
      for (const b of ns) want += b.p * ord.at.get(b.id)[0];
      near(t.src.walk.travelPx, want, 1e-9, 'split ' + i + ' ' + id);
      // never more walk a task than the rolled order (H = 1 is one of the policies chosen from)
      const rolled = batchOrderTravel(m, prev, 1, pairTravel(m, 0), px => px, nodeTour(m, ids), ids, { H: 1, zigzag: false });
      assert.ok(ord.px <= rolled.px + 1e-9, ord.px + ' vs ' + rolled.px);
      checked++;
    }
  }
  assert.ok(checked >= 2, 'tracks checked: ' + checked);
});

test('batchOrderTravel: the walk per task and into each node match the policy simulated (asymmetric walks, a node outside the mix)', () => {
  const X = { a: 0, b: 3, c: 4, d: 9, e: 15, f: 6 };
  const m = { dist: (u, v) => (u === v ? 0 : Math.abs(X[u] - X[v]) + (u < v ? 0.5 : 0)), nodesById: {} };
  const mix = [{ id: 'a', p: 0.1 }, { id: 'b', p: 0.3 }, { id: 'c', p: 0.2 }, { id: 'd', p: 0.25 }, { id: 'e', p: 0.15 }];
  const tour = ['a', 'b', 'c', 'f', 'd', 'e'], pos = Object.fromEntries(tour.map((x, i) => [x, i]));
  const pair = (u, v) => [m.dist(u, v), m.dist(u, v) > 5 ? 1 : 0];
  // exact enumeration of the batches: every H-tuple of draws, in tour order (reversed on backwards batches)
  const tuples = H => { let out = [[[], 1]]; for (let k = 0; k < H; k++) out = out.flatMap(([t, w]) => mix.map(x => [[...t, x.id], w * x.p])); return out; };
  for (const H of [1, 2, 3]) for (const zigzag of [false, true]) {
    const r = batchOrderTravel(m, mix, 3, pair, px => px, tour, ['f'], { H, zigzag });
    const T = tuples(H).map(([t, w]) => [t.slice().sort((u, v) => pos[u] - pos[v]), w]);
    // stationary: the batch before is independent; its last node is the asc batch's last (or, zigzag, the other direction's)
    let px = 0, ch = 0, inD = 0, wD = 0, inF = 0;
    const dirs = zigzag ? [false, true] : [false];
    for (const back of dirs) for (const [b, w] of T) for (const [b0, w0] of T) {
      const prevDir = zigzag ? !back : back, last = prevDir ? b0[0] : b0[b0.length - 1];
      const seq = back ? b.slice().reverse() : b;
      let pr = last;
      for (const x of seq) { const c = pair(pr, x); px += w * w0 * c[0] / dirs.length / H; ch += w * w0 * c[1] / dirs.length / H; if (x === 'd') { inD += w * w0 * c[0]; wD += w * w0; } pr = x; }
    }
    near(r.px, px, 1e-9, 'px H' + H + zigzag); near(r.charges, ch, 1e-9, 'charges H' + H + zigzag);
    near(r.at.get('d')[0], inD / wD, 1e-9, 'into d H' + H + zigzag);
    // f outside the mix: one row of the batch is f, the other H − 1 are draws
    let wf = 0;
    for (const back of dirs) for (const [o, w] of tuples(H - 1)) for (const [b0, w0] of T) {
      const prevDir = zigzag ? !back : back, last = prevDir ? b0[0] : b0[b0.length - 1];
      let seq = [...o, 'f'].sort((u, v) => pos[u] - pos[v]);
      if (back) seq = seq.reverse();
      const k = seq.indexOf('f');
      inF += w * w0 * pair(k ? seq[k - 1] : last, 'f')[0]; wf += w * w0;
    }
    near(r.at.get('f')[0], inF / wf, 1e-9, 'into f H' + H + zigzag);
  }
});

test('simulate: teleport charges in stock fire on far task walks (forced, as in the client) and run down', () => {
  // the synthetic map's banks are 3,000 apart: stretch it so walks between its ends pass 10,000
  const { m: m0, p, ctx, xpTable: xt } = realisticAccount({ map: true });
  const mp = syntheticMap(ctx.ad);
  for (const n of mp.nodes) { n.position = { x: n.position.x * 4, y: n.position.y }; if (n.nearestBankPath) n.nearestBankPath = n.nearestBankPath.map(q => ({ x: q.x * 4, y: q.y })); }
  for (const k in mp.paths.bankPaths) mp.paths.bankPaths[k] = mp.paths.bankPaths[k].map(q => ({ x: q.x * 4, y: q.y }));
  const m = createModel({ nodes: mp.nodes, paths: mp.paths, encounters: m0.encounters, mobTypes: m0.mobTypes, items: m0.items, xpTable: xt, raids: { raids: m0.raids.list }, activitiesData: ctx.ad });
  const c = { ...ctx, goals: { fish: xt.xpForLevel[35], cook: xt.xpForLevel[35], mine: xt.xpForLevel[35] } };
  const pt = { ...p, activePotions: { teleport: [{ tier: 3, chargesRemaining: 30 }] } };
  const r = simulate(m, pt, {}, c);
  assert.ok((r.stock['teleport:t3'] || 0) < 30 - 1e-6, 'charges spent: ' + r.stock['teleport:t3']);
  const r0 = simulate(m, p, {}, c);
  assert.ok(r.partialFinishHours < r0.partialFinishHours, r.partialFinishHours + ' vs ' + r0.partialFinishHours);
});

test('stock: crystals in the bank and active charges go to their tier\'s charge pool', () => {
  const items = { stable_crystal: { consumableType: 'teleport', teleportTier: 2, chargesPerUse: 5 } };
  const s = materialStock({ bank: [{ itemId: 'stable_crystal', qty: 3 }], activePotions: { teleport: [{ tier: 2, chargesRemaining: 44 }, { tier: 1, chargesRemaining: 75 }] } }, {}, items);
  assert.equal(s['teleport:t2'], 59);
  assert.equal(s['teleport:t1'], 75);
});

test('firingTier: the highest held tier fires, on a walk past its threshold', () => {
  const all = new Set([1, 2, 3]);
  assert.equal(firingTier(9000, all), 0);
  assert.equal(firingTier(11000, all), 3);
  assert.equal(firingTier(13000, all), 3);
  assert.equal(firingTier(16000, all), 3);
  assert.equal(firingTier(16000, new Set([2, 3])), 3);
  assert.equal(firingTier(16000, new Set([1, 2])), 2);
  assert.equal(firingTier(13000, new Set([1])), 0);
  assert.equal(firingTier(11000, new Set([1, 2])), 0);
  assert.equal(firingTier(13000, new Set([1, 2])), 2);
});
