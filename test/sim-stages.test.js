// Stages (src/core/sim/stages.js): what the solve of today's state plans to. Unit tests on a made-up XP table, and
// the real account when its data is there (test/real-account.js; skipped otherwise).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextTier, stageOf, stageEnd, stageChain, chainFinish, laterBounds, stageLater, madeOf, STAGE_LATER } from '../src/core/sim/stages.js';
import { allocateStats, withLater } from '../src/core/sim/allocate.js';
import { simulate } from '../src/core/sim/simulate.js';
import { GOLD_POOL } from '../src/core/sim/rates.js';
import { nowPrices, nowBoosted } from '../src/core/sim/optionValue.js';
import { stageHtml } from '../src/ui/panel.js';
import { realAccount, realDataMissing } from './real-account.js';

const X = {}; for (let L = 1; L <= 120; L++) X[L] = (L - 1) * 1000;
const m0 = { xpTable: { xpForLevel: X } };
const sk = (level, xp = X[level]) => ({ level, xp });

test('nextTier: the next of the game\'s tier levels, none from 99', () => {
  assert.equal(nextTier(1), 10);
  assert.equal(nextTier(9), 10);
  assert.equal(nextTier(10), 20);
  assert.equal(nextTier(29), 30);
  assert.equal(nextTier(90), 99);
  assert.equal(nextTier(98), 99);
  assert.equal(nextTier(99), null);
  assert.equal(nextTier(120), null);
});

test('stageOf: each skill to its next tier\'s XP; Luck and Alms are never staged; none when every skill is at 99', () => {
  const p = { skills: { cook: sk(13), mine: sk(29, 28500), slay: sk(99), luck: sk(16), alms: sk(29), draw: sk(1, 0) } };
  const st = stageOf(m0, p);
  assert.deepEqual(st.levels, { cook: 20, draw: 10, mine: 30 });
  assert.deepEqual(st.goals, { cook: X[20], draw: X[10], mine: X[30] });
  for (const s of STAGE_LATER) assert.ok(!(s in st.goals));
  assert.equal(stageOf(m0, { skills: { cook: sk(99), slay: sk(120), luck: sk(5) } }), null);
  assert.equal(stageOf({}, p), null);
});

test('stageEnd: the stage\'s skills at their tiers, the ones nothing trains left as they are, the account untouched', () => {
  const p = { gold: 5, skills: { cook: sk(13), delve: sk(1, 0), luck: sk(16) } };
  const st = stageOf(m0, p), q = stageEnd(p, st, ['delve']);
  assert.deepEqual(q.skills.cook, { level: 20, xp: X[20] });
  assert.deepEqual(q.skills.delve, { level: 1, xp: 0 });
  assert.deepEqual(q.skills.luck, sk(16));
  assert.equal(q.gold, 5);
  assert.deepEqual(p.skills.cook, sk(13));
  // the stage after it starts one tier further
  assert.deepEqual(stageOf(m0, q).levels, { cook: 30, delve: 10 });
});

test('stageHtml: the stage\'s hours, the stage after, what is left for later and what nothing trains', () => {
  assert.equal(stageHtml(null), '');
  const h = stageHtml({ levels: { cook: 20 }, hours: 97.24, left: ['delve'], next: { hours: 255.3 } });
  assert.match(h, /about 97\.2 hours at today's rates/);
  assert.match(h, /the stage after is about 255 hours/);
  assert.match(h, /Luck XP, gold for Alms and collection log entries are left for later stages/);
  assert.match(h, /Nothing trains delve today, so it stays out of this stage/);
  assert.doesNotMatch(h, /slay master/);
  // the stage after on another slay master: said
  assert.match(stageHtml({ levels: { cook: 20 }, hours: 97.24, left: [], next: { hours: 255.3, master: { id: 'tier2', name: 'Seraphine' } } }), /the stage after is about 255 hours, on slay master Seraphine, the best one open by then\)/);
});

test('stageHtml: what leaving Luck XP and gold out can cost, when the check has been made', () => {
  const st = { levels: { cook: 20 }, hours: 97.24, left: [], next: null };
  assert.match(stageHtml(st), /Their late-game cost is not priced yet/);
  const same = stageHtml(st, { luck: { price: 1 / 3205, perHour: 77 }, gold: { price: 1 / 32946, perHour: 302 }, moved: 0, cost: 0 });
  assert.match(same, /an hour for every 3,205 Luck XP, an hour for every 32,946 gold/);
  assert.match(same, /The plan comes out the same at every such price, so leaving them out costs nothing today/);
  assert.match(same, /The log entries' late-game cost is not priced yet/);
  assert.doesNotMatch(same, /Their late-game cost is not priced yet/);
  const moved = stageHtml(st, { luck: { price: 1 / 3205, perHour: 77 }, gold: null, moved: 0.0312, cost: 1.26 });
  assert.match(moved, /solved again with Luck XP worth anything up to the most it can be worth/);
  assert.match(moved, /The plan would differ in 3\.1% of its hours, and leaving it out costs at most 1\.3 hours of this stage/);
});

const missing = realDataMissing();

test('real account: Luck XP and gold at any late-game price up to their bound leave today\'s stage as it is', { skip: missing || false }, () => {
  const { m, p, ctx } = realAccount();
  const b = laterBounds(m, p, ctx);
  // the bounds: the best rates with every skill at 99, far above today's
  assert.ok(b.luckPerHour > 1000 && b.goldPerHour > 10000, JSON.stringify(b));
  const r = stageLater(m, p, ctx, b);
  assert.equal(r.moved, 0);
  assert.equal(r.cost, 0);
  assert.ok(r.luck.perHour > 0 && r.luck.perHour * b.luck < 0.05, 'the stage\'s Luck XP is worth under 5% of its hours at most');
  assert.ok(r.gold.perHour * b.gold < 0.05, 'and its gold');
  // madeOf's bookkeeping against the programme's own: with both credited, the hours the credit's two tracks are
  // spared are the Luck XP made and the gold left (the gold held included) at their prices
  const stage = stageOf(m, p);
  const fs = withLater({ luck: b.luck, gold: b.gold, goldPool: GOLD_POOL }, () => simulate(m, p, {}, { ...ctx, goals: stage.goals, log: false }, { expected: false, firstSplit: {} }).firstSplit);
  const md = madeOf(fs), held = (fs.lp.aux.stock || {})[GOLD_POOL] || 0;
  const near = (a, e, msg) => assert.ok(Math.abs(a - e) <= 1e-6 * Math.max(1, Math.abs(e)), msg + ': ' + a + ' vs ' + e);
  near(b.luck * md.luck * fs.finish, fs.later.size - fs.later.luckHours, 'Luck XP made');
  near(b.gold * (held + md.gold * fs.finish), fs.later.size - fs.later.goldHours, 'gold left');
  assert.equal(stageLater(m, p, ctx, { luck: null, gold: null }), null);
});

test('real account: the staged solve plans to the next tiers and no longer prices Luck XP', { skip: missing || false }, () => {
  const { m, p, ctx } = realAccount();
  const snap = nowPrices(m, p, ctx, { staged: true });
  assert.equal(snap.error, undefined);
  const st = snap.stage;
  assert.ok(st && st.hours === snap.finish);
  // every staged skill below 99 is in the stage, at its next tier
  for (const s in p.skills) {
    if (STAGE_LATER.includes(s)) { assert.ok(!(s in st.levels)); continue; }
    assert.equal(st.levels[s], nextTier(p.skills[s].level));
  }
  // an early account reaches its next tiers in weeks of play, not the millions of hours of every goal at today's rates
  assert.ok(snap.finish > 1 && snap.finish < 5000, 'stage hours ' + snap.finish);
  // nothing in the stage needs Luck XP or gold, and the only log entries it needs are the gear pieces it makes
  assert.ok(!(snap.prices.luck > 0));
  assert.ok(!(snap.prices.gold > 0));
  const gearKeys = stageGear(m, p, ctx).map(g => g.key);
  for (const k in snap.prices.log || {}) if (snap.prices.log[k] > 0) assert.ok(gearKeys.includes(k), k + ' is a gear piece of the stage');
  // the skills it trains have a price; a skill nothing trains is listed and has none
  const priced = Object.keys(snap.prices.xp).filter(s => snap.prices.xp[s] > 0);
  assert.ok(priced.length >= 10);
  for (const s of st.left) assert.ok(!(snap.prices.xp[s] > 0));
  // the stage after starts from this stage's tiers
  assert.ok(st.next && st.next.hours > 0);
  for (const s in st.next.levels) if (!st.left.includes(s)) assert.equal(st.next.levels[s], nextTier(st.levels[s] || p.skills[s].level));
  // the boosts' base solve is the same stage
  const b = nowBoosted(m, p, ctx, { staged: true });
  assert.ok(Math.abs(b.finish - snap.finish) <= 1e-9 * snap.finish);
  // unstaged, the same account is the whole goal at today's rates
  const whole = nowPrices(m, p, ctx);
  assert.equal(whole.stage, undefined);
  assert.ok(whole.finish > 100 * snap.finish);
});

test('real account: a chain of stages starts at today\'s stage and each stage starts from the one before', { skip: missing || false }, async () => {
  const { m, p, ctx } = realAccount();
  allocateStats.careful = 0;
  let pauses = 0;
  const c = await stageChain(m, p, ctx, { max: 2, pause: async () => { pauses++; } });
  assert.equal(c.stages.length, 2);
  assert.equal(pauses, 2);
  assert.equal(c.complete, false);
  assert.match(c.stopped, /more than 2 stages/);
  const [a, b] = c.stages;
  const snap = nowPrices(m, p, ctx, { staged: true });
  assert.ok(Math.abs(a.hours - snap.finish) <= 1e-9 * snap.finish);
  assert.deepEqual(a.rolls, snap.rolls);
  // (the snapshot's stage after starts from what today's stage leaves, the chain's from no stock: never slower)
  assert.ok(snap.stage.next.hours <= b.hours * (1 + 1e-9));
  assert.ok(Math.abs(c.hours - (a.hours + b.hours)) <= 1e-9 * c.hours);
  for (const s in b.levels) if (!a.left.includes(s)) assert.equal(b.levels[s], nextTier(a.levels[s] || p.skills[s].level));
  // as boosts.js reads it
  const f = await chainFinish(m, p, ctx, 2);
  assert.equal(f.finish, a.hours);
  assert.deepEqual(f.stages.map(x => x.hours), [a.hours, b.hours]);
  // (today's state needs no careful second solve)
  assert.equal(allocateStats.careful, 0);
});

test('stageChain: an account with no stage is complete with none', async () => {
  const c = await stageChain(m0, { skills: { cook: sk(99), luck: sk(3) } }, {});
  assert.deepEqual(c, { stages: [], hours: 0, complete: true, stopped: null });
  assert.equal(await chainFinish(m0, { skills: { cook: sk(99) } }, {}, 3), null);
});

// --- the slay master of a stage ----------------------------------------------------------------------------------------
import { mastersOf, solveStage } from '../src/core/sim/stages.js';
import { queuePool, trackRates } from '../src/core/sim/rates.js';
import { initState } from '../src/core/sim/state.js';

const slayData = {
  tierConfig: { tier1: { levelMin: 1 }, tier2: { levelMin: 30 }, tier3: { levelMin: 50 }, tier6: { levelMin: 75, isChaos: true }, tier5: { levelMin: 90 } },
  tierEncounters: { tier1: ['a', 'b'], tier2: ['c'], tier3: ['d'], tier6: ['x'], tier5: ['e'] },
};

test('mastersOf: the master in use first, then each one the Slay level has opened, never Chaos', () => {
  const ctx = k => ({ taskQueue: { slayData, master: k } });
  const at = L => ({ skills: { slay: sk(L) } });
  assert.deepEqual(mastersOf(ctx('tier1'), at(13)), ['tier1']);
  assert.deepEqual(mastersOf(ctx('tier1'), at(29)), ['tier1']);
  assert.deepEqual(mastersOf(ctx('tier1'), at(30)), ['tier1', 'tier2']);
  assert.deepEqual(mastersOf(ctx('tier2'), at(55)), ['tier2', 'tier1', 'tier3']);
  assert.deepEqual(mastersOf(ctx('tier1'), at(99)), ['tier1', 'tier2', 'tier3', 'tier5']);
  // the one in use stays in, whatever it is; no queue or no slay data: none to choose
  assert.deepEqual(mastersOf(ctx('tier6'), at(80)), ['tier6', 'tier1', 'tier2', 'tier3']);
  assert.deepEqual(mastersOf({ taskQueue: null }, at(80)), []);
  assert.deepEqual(mastersOf({ taskQueue: { weights: {} } }, at(80)), []);
});

test('queuePool: the monsters of the master chosen; Chaos hands out every tier\'s; none without slay data', () => {
  const p1 = queuePool({ slayData, master: 'tier2' });
  assert.equal(p1.key, 'tier2'); assert.deepEqual(p1.ids, ['c']); assert.ok(p1.has('c') && !p1.has('a')); assert.equal(p1.chaos, false);
  const ch = queuePool({ slayData, master: 'tier6' });
  assert.deepEqual([...ch.ids].sort(), ['a', 'b', 'c', 'd', 'e', 'x']); assert.equal(ch.chaos, true);
  assert.deepEqual(queuePool({ slayData }).ids, ['a', 'b']); // no master named: the first
  assert.equal(queuePool(null), null); assert.equal(queuePool({ weights: {} }), null);
});

// every staged skill of the real account at level L at least
const lifted = (p, xp, L) => ({ ...p, skills: Object.fromEntries(Object.entries(p.skills).map(([s, v]) => [s, STAGE_LATER.includes(s) || v.xp >= xp[L] ? v : { ...v, level: L, xp: xp[L] }])) });

test('real account: the combat tracks are fights of the slay master\'s own monsters, at any level', { skip: missing || false }, () => {
  const { m, p, ctx, xpTable } = realAccount();
  const sd = ctx.taskQueue.slayData;
  for (const L of [50, 90]) {
    const q = lifted(p, xpTable.xpForLevel, L);
    const famOf = c => { const out = trackRates(initState(q, m), q, m, c), tr = out.tracks || out; return Object.keys(tr).filter(id => /^combat:[a-z]+:[a-z]+$/.test(id) && tr[id].known).map(id => tr[id].src.taskId); };
    for (const k of ['tier1', 'tier2']) {
      const ids = famOf({ ...ctx, taskQueue: { ...ctx.taskQueue, master: k } });
      assert.ok(ids.length > 0, 'L' + L + ' ' + k + ': combat is trained');
      for (const id of ids) assert.ok(sd.tierEncounters[k].includes(id), 'L' + L + ' ' + k + ': ' + id + ' is one of the master\'s monsters');
    }
    // without a queue any monster the Slay level allows can be the best fight (here: monsters past tier 1's for most
    // tracks; the plain tracks fire no ammunition, and a bow without arrows can do best on one of tier 1's)
    const free = famOf({ ...ctx, taskQueue: null });
    assert.ok(free.length > 0 && free.some(id => !sd.tierEncounters.tier1.includes(id)));
  }
});

test('real account: with combat at 50 on the first master, the stage trains combat on that master\'s monsters', { skip: missing || false }, () => {
  // (the best fights overall are then the second master's monsters, which the first master's queue never hands out:
  // tracks on those were thrown away by the queue and every combat skill was left untrained)
  const { m, p, ctx, xpTable } = realAccount();
  const fighting = ['slay', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'life', 'defend', 'dodge', 'spirit'].filter(s => p.skills[s]);
  const q = { ...p, skills: { ...p.skills, ...Object.fromEntries(fighting.map(s => [s, { ...p.skills[s], level: 50, xp: xpTable.xpForLevel[50] }])) } };
  const stage = stageOf(m, q);
  const fs = simulate(m, q, {}, stageCtx(m, q, ctx, stage), { expected: false, firstSplit: {} }).firstSplit;
  assert.ok(fs && fs.finish > 0);
  for (const s of fighting) assert.ok(!fs.infeasible.includes(s), s + ' is trained');
  const mobs = Object.values(fs.lp.tracks).filter(t => t.known && t.src && t.src.kind === 'fight').map(t => t.src.taskId);
  assert.ok(mobs.length > 0);
  for (const id of mobs) assert.ok(ctx.taskQueue.slayData.tierEncounters.tier1.includes(id), id + ' is one of the first master\'s monsters');
  const r = solveStage(m, q, ctx);
  assert.ok(Math.abs(r.hours - fs.finish) <= 1e-9 * fs.finish);
  assert.deepEqual(r.left.filter(s => fighting.includes(s)), []);
});

test('real account: a later stage is solved on each slay master open and takes the best; today\'s stays on the account\'s', { skip: missing || false }, () => {
  const { m, p, ctx, xpTable } = realAccount();
  assert.equal(ctx.taskQueue.master, 'tier1');
  const q = lifted(p, xpTable.xpForLevel, 30);
  const own = solveStage(m, q, ctx);
  assert.equal(own.master, 'tier1');
  assert.deepEqual(own.masters.map(x => x.id), ['tier1']);
  const r = solveStage(m, q, ctx, { later: true });
  assert.deepEqual(r.masters.map(x => x.id), ['tier1', 'tier2']);
  const [t1, t2] = r.masters;
  // (as a later stage it starts without the bank's stock. The two differ by a few percent at most; which is shorter
  // is not fixed by a rule. Measured 8 Dec 2026: 390.57 h with the stock against 390.41 h without before the crafts
  // for XP alone, and 491.76 h with it against 497.07 h without once the bank's materials are XP waiting.)
  assert.ok(Math.abs(own.hours - t1.hours) <= 0.03 * t1.hours, own.hours + ' vs ' + t1.hours);
  // the fewest skills left wins, then the least hours
  const want = t2.left < t1.left || (t2.left === t1.left && t2.hours < t1.hours) ? 'tier2' : 'tier1';
  assert.equal(r.master, want);
  assert.equal(r.hours, r.masters.find(x => x.id === want).hours);
  // Which master wins depends on the export, so only the rule above is asserted. Measured 8 Dec 2026: on the morning
  // export no monster of the second master could be fought safely at level 30 (12 skills left against 1); on the
  // 16:59 export both leave 1 skill and the first master is faster (545 h against 1,051 h). The first stays in both.
  assert.equal(r.master, 'tier1');
});

// --- the gear a stage makes ------------------------------------------------------------------------------------------
import { stageGear, stageCtx, gearMade, stagePrices } from '../src/core/sim/stages.js';

test('stageEnd: the gear the stage made is in the bank and logged; nothing else of the account moves', () => {
  const p = { skills: { cook: sk(13) }, bank: [{ itemId: 'tin_bar', qty: 5 }], collections: { skilling_create: { copper_axe: 1 } } };
  const stage = { goals: { cook: X[20] }, levels: { cook: 20 }, gear: [{ id: 'tin_shield', key: 'log:skilling_create:tin_shield' }] };
  const q = stageEnd(p, stage);
  assert.deepEqual(q.bank, [{ itemId: 'tin_bar', qty: 5 }, { itemId: 'tin_shield', qty: 1 }]);
  assert.deepEqual(q.collections, { skilling_create: { copper_axe: 1, tin_shield: 1 } });
  assert.deepEqual(p.bank, [{ itemId: 'tin_bar', qty: 5 }]);
  assert.deepEqual(p.collections, { skilling_create: { copper_axe: 1 } });
  // handed in (today's stage: optionValue.nowPrices), and a piece already held is not added twice
  const q2 = stageEnd({ ...p, bank: [{ itemId: 'tin_shield', qty: 1 }] }, { goals: stage.goals, levels: stage.levels }, [], stage.gear);
  assert.deepEqual(q2.bank, [{ itemId: 'tin_shield', qty: 1 }]);
  assert.equal(q2.collections.skilling_create.tin_shield, 1);
  // none made: the account's own bank and log objects
  const q3 = stageEnd(p, { goals: stage.goals, levels: stage.levels });
  assert.equal(q3.bank, p.bank); assert.equal(q3.collections, p.collections);
});

test('gearMade: the pieces made at once and the ones the programme makes at least one of by its end', () => {
  const gear = ['a', 'b', 'c', 'd'].map(id => ({ id, key: 'log:x:' + id }));
  const fs = { finish: 50, before: [{ kind: 'own', key: 'log:x:a' }, { kind: 'gear' }], lp: { production: { 'craft:log:x:b': 0.02, 'craft:log:x:c': 0.5, 'craft:log:x:d': 0.0199 } } };
  assert.deepEqual(gearMade(fs, gear).map(g => g.id), ['a', 'b', 'c']);
  assert.deepEqual(gearMade(null, gear), []); assert.deepEqual(gearMade(fs, []), []);
});

test('stageHtml: the gear the stage makes, and what can be crafted right now', () => {
  const st = { levels: { cook: 20 }, hours: 94.1, left: [], next: null, gear: { open: ['tin_shield', 'tin_gloves'], made: ['tin_shield', 'tin_gloves'], now: ['tin_shield'] } };
  const h = stageHtml(st);
  assert.match(h, /Gear: this stage also makes the 2 pieces your crafting levels open \(tin shield, tin gloves\)/);
  assert.match(h, /You can craft tin shield right now<\/b> from the bank, and the plan already fights with it/);
  assert.doesNotMatch(stageHtml({ ...st, gear: { open: ['tin_shield'], made: ['tin_shield'], now: [] } }), /right now/);
  assert.doesNotMatch(stageHtml({ ...st, gear: { open: ['tin_shield'], made: [], now: [] } }), /Gear:/);
});

test('real account: today\'s stage makes the gear its levels open, and the stage after holds it', { skip: missing || false }, () => {
  const { m, p, ctx } = realAccount();
  const gear = stageGear(m, p, ctx);
  assert.ok(gear.length > 0);
  for (const g of gear) { assert.ok(m.items[g.id].slot, g.id + ' is equipment'); assert.equal(g.key.slice(-g.id.length), g.id); }
  const stage = stageOf(m, p);
  const sc = stageCtx(m, p, ctx, stage);
  assert.deepEqual(sc.craftOnly, gear.map(g => g.id)); assert.equal(sc.log, false); assert.equal(sc.noStock, undefined);
  assert.equal(stageCtx(m, p, ctx, stage, { later: true }).noStock, true);
  // only those pieces are crafts of the programme, and each has a column or was made at once
  const fs = simulate(m, p, {}, sc, { expected: false, firstSplit: {} }).firstSplit;
  const cols = Object.keys(fs.lp.aux.cols || {}).filter(k => k.startsWith('craft:')).map(k => k.slice(6));
  const atOnce = fs.before.filter(b => b.kind === 'own').map(b => b.key);
  for (const k of [...cols, ...atOnce]) assert.ok(gear.some(g => g.key === k), k + ' is one of the stage\'s pieces');
  const made = gearMade(fs, gear);
  assert.deepEqual(made.map(g => g.key).sort(), [...new Set([...cols, ...atOnce])].sort());
  // the snapshot the Plan tab reads says the same, and the stage after starts with the pieces and without the bank's stock
  const snap = nowPrices(m, p, ctx, { staged: true });
  assert.ok(Math.abs(snap.finish - fs.finish) <= 1e-9 * fs.finish);
  assert.deepEqual(snap.stage.gear.open, gear.map(g => g.id));
  assert.deepEqual(snap.stage.gear.made, made.map(g => g.id));
  assert.deepEqual(snap.stage.gear.now, gear.filter(g => atOnce.includes(g.key)).map(g => g.id));
  const q = stageEnd(p, { ...stage, gear: made }, snap.stage.left);
  const after = stageGear(m, q, ctx);
  for (const g of made) assert.ok(!after.some(x => x.id === g.id), g.id + ' is not made twice');
  // (the snapshot's stage after starts from what today's split leaves; the chain's stages from no stock)
  const nx = stagePrices(m, p, ctx, stage, snap.stage.left, made, fs.left);
  assert.ok(Math.abs(nx.hours - snap.stage.next.hours) <= 1e-9 * nx.hours);
  assert.ok(nx.hours <= stagePrices(m, p, ctx, stage, snap.stage.left, made).hours * (1 + 1e-9));
  const later = simulate(m, q, {}, stageCtx(m, q, ctx, stageOf(m, q), { later: true }), { expected: false, firstSplit: {} }).firstSplit;
  for (const pl in later.stock) if (/^(raw|made|potion):/.test(pl)) assert.ok(!(later.stock[pl] > 0), pl + ': the bank\'s stock is not counted after today\'s stage');
  // The gear list is a requirement (one of each piece): it cannot shorten the stage that makes it, and it costs
  // next to nothing, because its crafts are crafts the split would make for their XP anyway (crafts for XP alone:
  // any open recipe, with or without the list). Measured 8 Dec 2026: 90.9865 h with the list, 90.9861 h without.
  const plain = simulate(m, p, {}, { ...ctx, goals: stage.goals, log: false }, { expected: false, firstSplit: {} }).firstSplit;
  assert.ok(fs.finish >= plain.finish * (1 - 1e-9) && fs.finish - plain.finish < 1e-3 * plain.finish, fs.finish + ' vs ' + plain.finish);
});
