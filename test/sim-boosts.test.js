// Boost values at today's state (src/core/sim/boosts.js): which unlock drops are valued, the exact chance a task's
// kills drop one, the worth from two finishes, what a drop now saves (the loss until it would drop anyway), and the
// terms a task's worth gets (optionValue.optionWorth).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boostCandidates, withEffect, killChance, dropChance, boostEntry, boostTable, boostWorths } from '../src/core/sim/boosts.js';
import { optionWorth, nowPrices, nowBoosted, BOOST_LATER } from '../src/core/sim/optionValue.js';
import { boostsHtml } from '../src/ui/panel.js';
import { realAccount, realDataMissing } from './real-account.js';

const close = (a, b, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), a + ' vs ' + b);
const items = {
  lantern: { name: 'Lantern', type: 'unlock', unlockType: 'tool', unlockSkill: 'all_skills' },
  rod: { name: 'Rod', type: 'unlock', unlockType: 'tool', unlockSkill: 'fish' },
  gem: { name: 'Gem', type: 'material' },
};
const m = {
  items,
  encounters: [
    { taskId: 'slime', rareDrops: [{ itemId: 'lantern', oneInChance: 500 }, { itemId: 'gem', oneInChance: 50 }] },
    { taskId: 'zombie', rareDrops: [{ itemId: 'rod', oneInChance: 100 }] },
    { taskId: 'lich', rareDrops: [{ itemId: 'lantern', oneInChance: 1000 }] },       // no fight in the solve
    { taskId: 'boss', isSlay: false, rareDrops: [{ itemId: 'rod', oneInChance: 10 }] }, // no log entries
  ],
};
const fig = hoursPerUnit => ({ hoursPerUnit, hour: {}, task: {}, uses: {}, pools: { hour: {}, task: {} } });
// (rolls: the solve fights slimes 10% of the time at 200 kills an hour, zombies 20% at 100 kills with 1.5 rolls each)
const snapOf = () => ({ prices: { xp: {}, log: {}, pool: {}, row: {} }, time: {}, stock: {}, rent: {}, walk: null, rolls: { slime: 20, zombie: 30 },
  mobs: { slime: { chance: 0.01, range: { min: 20, max: 60 }, rollsPerKill: 1, n: fig(0.005), l: fig(0.005) }, zombie: { chance: 0.01, range: { min: 20, max: 60 }, rollsPerKill: 1.5, n: fig(0.01), l: fig(0.01) }, boss: { chance: 0, range: { min: 1, max: 1 }, rollsPerKill: 1, n: fig(1) } } });

test('candidates: the unlock drops of the monsters the solve fights, entry and unlock both missing', () => {
  const p = { unlocks: {}, collections: {} };
  assert.deepEqual(boostCandidates(m, p, snapOf()).map(c => [c.key, c.oneIn, c.bucket, c.name]), [['log:slime:lantern', 500, 'tools', 'Lantern'], ['log:zombie:rod', 100, 'tools', 'Rod']]);
  // owned either way: not a candidate (the entry carries the unlock; an unlock held has no effect left to gain)
  assert.deepEqual(boostCandidates(m, { unlocks: { tools: { rod: true } }, collections: { slime: { lantern: 1 } } }, snapOf()), []);
  assert.deepEqual(boostCandidates(m, p, { mobs: {} }), []);
});

test('withEffect turns the unlock on, leaves the log entry missing and the account untouched', () => {
  const p = { unlocks: { tools: { other: true } }, collections: { slime: { gem: 1 } }, skills: {} };
  const q = withEffect(p, { bucket: 'tools', itemId: 'lantern', taskId: 'slime' });
  assert.deepEqual(q.unlocks.tools, { other: true, lantern: true });
  assert.deepEqual(q.collections, { slime: { gem: 1 } });
  assert.deepEqual(p.unlocks.tools, { other: true });
});

test('the drop chance is the game\'s: 1 in N per loot roll, 3 rolls on the corrupted share of the kills', () => {
  close(killChance(500, 1), 1 / 500);
  close(killChance(500, 3), 1 - Math.pow(499 / 500, 3));
  close(killChance(100, 1.5), 1 - (0.75 * 0.99 + 0.25 * Math.pow(0.99, 3)));
  close(dropChance(63, 500, 1), 1 - Math.pow(499 / 500, 63));
  assert.equal(dropChance(0, 500, 1), 0);
  // never more than the expected number of drops
  assert.ok(dropChance(63, 500, 1) < 63 / 500);
});

test('a boost\'s worth is the difference of two finishes; a drop now saves the loss until it would drop anyway', () => {
  const s = snapOf(), c = boostCandidates(m, { unlocks: {}, collections: {} }, s);
  const e = boostEntry(c[0], 1000, { finish: 900 }, s);
  assert.equal(e.worth, 100);
  close(e.hoursToGet, 0.005 * 500);
  close(e.lossPerHour, 0.1);            // W / F
  close(e.hazard, 20 / 500);            // loot rolls per hour ÷ N
  close(e.hoursUntil, 25);
  close(e.dropWorth, 0.1 * 25);         // ρ / λ
  // corrupted kills roll more loot: fewer kills
  const z = boostEntry(c[1], 1000, { finish: 990 }, s);
  close(z.hoursToGet, 0.01 / killChance(100, 1.5));
  close(z.dropWorth, (10 / 1000) / (30 / 100));
  // never more than the worth itself, and the worth when the plan never fights the monster
  close(boostEntry(c[0], 1000, { finish: 999.9 }, { ...s, rolls: { slime: 1e-9 } }).dropWorth, 0.1, 1e-9);
  const never = boostEntry(c[0], 1000, { finish: 900 }, { ...s, rolls: {} });
  assert.equal(never.hoursUntil, null); assert.equal(never.dropWorth, 100);
  // an effect that does not shorten the finish is worth nothing, never less
  assert.equal(boostEntry(c[0], 1000, { finish: 1000.5 }, s).worth, 0);
  assert.equal(boostEntry(c[0], 1000, null, s).worth, 0);
});

test('over a chain of stages the worth adds up, and a drop now saves each stage\'s loss while it is still missing', () => {
  const s = snapOf(), c = boostCandidates(m, { unlocks: {}, collections: {} }, s);
  // stage 1: 100 h, never fights the slime; stage 2: 200 h at 20 loot rolls an hour (λ = 20 / 500)
  const base = { finish: 100, rolls: {}, stages: [{ hours: 100, rolls: {} }, { hours: 200, rolls: { slime: 20 } }] };
  const boosted = { finish: 99, stages: [{ hours: 99 }, { hours: 190 }] };
  const e = boostEntry(c[0], base, boosted, s);
  assert.equal(e.stages, 2);
  close(e.worth, 1 + 10);
  close(e.lossPerHour, 1 / 100);         // today's stage
  assert.equal(e.hazard, 0);
  close(e.hoursUntil, 100 + 500 / 20);   // the stage that first fights it, then 1 / λ there
  const lam = 20 / 500;
  close(e.dropWorth, 1 + (10 / 200) * (1 - Math.exp(-lam * 200)) / lam);
  // a stage that fights it first leaves less of the later stages' loss to save
  const early = boostEntry(c[0], { ...base, stages: [{ hours: 100, rolls: { slime: 20 } }, { hours: 200, rolls: {} }] }, boosted, s);
  close(early.dropWorth, (1 / 100) * (1 - Math.exp(-lam * 100)) / lam + Math.exp(-lam * 100) * 10);
  assert.ok(early.dropWorth < e.dropWorth);
  // only the stages both solves have are compared
  assert.equal(boostEntry(c[0], base, { finish: 99, stages: [{ hours: 99 }] }, s).worth, 1);
});

test('boostWorths solves the account once and once per candidate with its effect on', async () => {
  const s = snapOf(), p = { unlocks: {}, collections: {} }, seen = [];
  const solve = q => { const t = (q.unlocks.tools || {}); seen.push(Object.keys(t).join('+') || 'base'); return { finish: 1000 - (t.lantern ? 400 : 0) - (t.rod ? 3 : 0), rolls: { slime: 40, zombie: 30 } }; };
  let pauses = 0;
  const r = await boostWorths(m, p, s, solve, { pause: async () => { pauses++; } });
  assert.deepEqual(seen, ['base', 'lantern', 'rod']);
  assert.equal(pauses, 2);
  assert.equal(r.base, 1000);
  assert.deepEqual(r.list.map(x => [x.itemId, x.worth]), [['lantern', 400], ['rod', 3]]);
  // the hazard is the base solve's own (made at the same points as the boosted solves), not the snapshot's
  close(r.list[0].hazard, 40 / 500);
  const t = boostTable(r.list);
  assert.deepEqual(t.list.map(x => x.itemId), ['lantern', 'rod']); // by what a drop now saves: 5 h against 0.01 h
  assert.deepEqual(Object.keys(t.byMob), ['slime', 'zombie']);
  close(t.lossPerHour, 0.4 + 0.003);
  // no candidate: no solve at all
  seen.length = 0;
  assert.deepEqual(await boostWorths(m, { unlocks: { tools: { lantern: true, rod: true } } }, s, solve), { base: null, list: [] });
  assert.deepEqual(seen, []);
  assert.match((await boostWorths(m, p, s, () => null)).error, /no finish/);
});

test('a task\'s worth gains the chance its kills drop the boost times what the drop saves, and loses its hours\' loss', () => {
  const s = snapOf(), p = { unlocks: {}, collections: {} };
  const o = { kind: 'slay', task: { taskId: 'slime', killTarget: 60, killCount: 10 } };
  const w0 = optionWorth(m, p, {}, o, s);
  close(w0.hours, 50 * 0.005);
  assert.equal(w0.worth, 0);
  const e = boostEntry(boostCandidates(m, p, s)[0], 1000, { finish: 600 }, s);
  s.boosts = boostTable([e]);
  close(e.dropWorth, 0.4 / (20 / 500)); // 10 h
  const w1 = optionWorth(m, p, {}, o, s);
  close(w1.terms['boost:lantern'], dropChance(50, 500, 1) * 10);
  close(w1.terms[BOOST_LATER], -0.25 * 0.4);
  close(w1.net, dropChance(50, 500, 1) * 10 - 0.25 * 0.4 - 0.25);
  assert.equal(w1.parts[0].label, 'Boost lantern');
  assert.ok(w1.parts.some(x => x.label === 'Hours without the missing boosts'));
  // another monster's task has no drop term, only its hours' loss
  const z = optionWorth(m, p, {}, { kind: 'slay', task: { taskId: 'zombie', killTarget: 20 } }, s);
  assert.equal(z.terms['boost:lantern'], undefined);
  close(z.worth, -0.2 * 0.4);
});

test('the Plan tab lists the boosts with what a drop now saves, and says so while there is nothing to list', () => {
  assert.equal(boostsHtml(null), '');
  assert.match(boostsHtml({ busy: true, list: [] }), /Working out/);
  assert.match(boostsHtml({ at: new Date(), list: [], valued: 0 }), /No monster you can fight now drops a boost/);
  assert.match(boostsHtml({ at: new Date(), list: [], valued: 3 }), /would shorten the solve/);
  assert.match(boostsHtml({ error: 'x', list: [] }), /Could not be worked out: x/);
  const h = boostsHtml({ at: new Date(), valued: 1, list: [{ name: '[T1] Lantern', itemId: 'lantern', taskId: 'rage_slime', oneIn: 500, worth: 491944, lossPerHour: 0.0935, hoursUntil: 78.3, dropWorth: 7.32 }, { name: 'Rod', itemId: 'rod', taskId: 'zombie', oneIn: 100, worth: 5332, lossPerHour: 0.001, hoursUntil: null, dropWorth: 0.0066 }] });
  assert.match(h, /<td>\[T1\] Lantern<\/td><td>rage slime<\/td><td class="r">1 in 500<\/td><td class="r">492k h<\/td><td class="r">2\.2 h<\/td><td class="r">78\.3 h<\/td><td class="r chg">7\.3 h<\/td>/);
  assert.match(h, /<td>Rod<\/td><td>zombie<\/td><td class="r">1 in 100<\/td><td class="r">5,332 h<\/td><td class="r">1 min<\/td><td class="r">never<\/td><td class="r chg">24 s<\/td>/);
});

// Steven's account (not in the repository: skipped without it), with its T1 Enchanted Lantern taken away: the
// lantern's effect shortens the finish, and a Feeble Rage Slime task is worth far more than its time with the boost
// counted.
test('real account without its T1 lantern: the lantern is a boost worth going for', { skip: realDataMissing() || false }, () => {
  const { m: rm, p: rp, ctx } = realAccount();
  const p = JSON.parse(JSON.stringify(rp));
  if (!(p.unlocks.tools && p.unlocks.tools.enchanted_lantern_t1)) return; // (an export from before the lantern)
  delete p.unlocks.tools.enchanted_lantern_t1; delete p.collections.feeble_rage_slime.enchanted_lantern_t1;
  const snap = nowPrices(rm, p, ctx);
  const c = boostCandidates(rm, p, snap).find(x => x.itemId === 'enchanted_lantern_t1');
  assert.ok(c, 'the lantern is a candidate');
  const e = boostEntry(c, snap.finish, nowBoosted(rm, withEffect(p, c), ctx), snap);
  assert.ok(e.worth > 0 && e.hoursToGet > 0 && e.hazard > 0, JSON.stringify(e));
  // a drop now saves the loss until it would drop anyway: far less than its worth, more than nothing
  assert.ok(e.dropWorth > 0 && e.dropWorth < e.worth / 100 && Math.abs(e.dropWorth - e.lossPerHour * e.hoursUntil) < 1e-9, JSON.stringify(e));
  snap.boosts = boostTable([e]);
  const o = { kind: 'slay', task: { taskId: c.taskId, killTarget: snap.mobs[c.taskId].range.max } };
  const w = optionWorth(rm, p, ctx, o, snap), w0 = optionWorth(rm, p, ctx, o, { ...snap, boosts: null });
  assert.ok(w.terms['boost:enchanted_lantern_t1'] > 0 && w.terms[BOOST_LATER] < 0);
  assert.ok(w.net > w0.net, w.net + ' vs ' + w0.net);
});
