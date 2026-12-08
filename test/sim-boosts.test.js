// Boost values at today's state (src/core/sim/boosts.js): which unlock drops are valued, the exact chance a task's
// kills drop one, the worth from two finishes, and the term a slay task's worth gets (optionValue.optionWorth).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boostCandidates, withEffect, killChance, dropChance, boostEntry, boostTable, boostWorths } from '../src/core/sim/boosts.js';
import { optionWorth, nowPrices, nowFinish } from '../src/core/sim/optionValue.js';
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
const snapOf = () => ({ prices: { xp: {}, log: {}, pool: {}, row: {} }, time: {}, stock: {}, rent: {}, walk: null,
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

test('a boost\'s worth is the difference of two finishes, its kills the expected hours to the first drop', () => {
  const s = snapOf(), c = boostCandidates(m, { unlocks: {}, collections: {} }, s);
  const e = boostEntry(c[0], 1000, 900, s.mobs.slime);
  assert.equal(e.worth, 100);
  close(e.hoursToGet, 0.005 * 500);
  close(e.perHour, 100 / 2.5);
  // corrupted kills roll more loot: fewer kills
  const z = boostEntry(c[1], 1000, 990, s.mobs.zombie);
  close(z.hoursToGet, 0.01 / killChance(100, 1.5));
  // an effect that does not shorten the finish is worth nothing, never less
  assert.equal(boostEntry(c[0], 1000, 1000.5, s.mobs.slime).worth, 0);
  assert.equal(boostEntry(c[0], 1000, null, s.mobs.slime).worth, 0);
});

test('boostWorths solves the account once and once per candidate with its effect on', async () => {
  const s = snapOf(), p = { unlocks: {}, collections: {} }, seen = [];
  const finish = q => { const t = (q.unlocks.tools || {}); seen.push(Object.keys(t).join('+') || 'base'); return 1000 - (t.lantern ? 400 : 0) - (t.rod ? 3 : 0); };
  let pauses = 0;
  const r = await boostWorths(m, p, s, finish, { pause: async () => { pauses++; } });
  assert.deepEqual(seen, ['base', 'lantern', 'rod']);
  assert.equal(pauses, 2);
  assert.equal(r.base, 1000);
  assert.deepEqual(r.list.map(x => [x.itemId, x.worth]), [['lantern', 400], ['rod', 3]]);
  const t = boostTable(r.list);
  assert.deepEqual(t.list.map(x => x.itemId), ['lantern', 'rod']); // 160 per hour against 3 / 0.67
  assert.deepEqual(Object.keys(t.byMob), ['slime', 'zombie']);
  // no candidate: no solve at all
  seen.length = 0;
  assert.deepEqual(await boostWorths(m, { unlocks: { tools: { lantern: true, rod: true } } }, s, finish), { base: null, list: [] });
  assert.deepEqual(seen, []);
  assert.match((await boostWorths(m, p, s, () => null)).error, /no finish/);
});

test('a slay task\'s worth gains the chance its kills drop the boost times the boost\'s worth', () => {
  const s = snapOf(), p = { unlocks: {}, collections: {} };
  const o = { kind: 'slay', task: { taskId: 'slime', killTarget: 60, killCount: 10 } };
  const w0 = optionWorth(m, p, {}, o, s);
  close(w0.hours, 50 * 0.005);
  assert.equal(w0.worth, 0);
  s.boosts = boostTable([boostEntry(boostCandidates(m, p, s)[0], 1000, 600, s.mobs.slime)]);
  const w1 = optionWorth(m, p, {}, o, s);
  close(w1.worth, dropChance(50, 500, 1) * 400);
  close(w1.net, w1.worth - w0.hours);
  assert.equal(w1.parts[0].label, 'Boost lantern');
  // another monster's task is untouched
  assert.equal(optionWorth(m, p, {}, { kind: 'slay', task: { taskId: 'zombie', killTarget: 20 } }, s).worth, 0);
});

test('the Plan tab lists the boosts best per hour first, and says so while there is nothing to list', () => {
  assert.equal(boostsHtml(null), '');
  assert.match(boostsHtml({ busy: true, list: [] }), /Working out/);
  assert.match(boostsHtml({ at: new Date(), list: [], valued: 0 }), /No monster you can fight now drops a boost/);
  assert.match(boostsHtml({ at: new Date(), list: [], valued: 3 }), /would shorten the finish/);
  assert.match(boostsHtml({ error: 'x', list: [] }), /Could not be worked out: x/);
  const h = boostsHtml({ at: new Date(), valued: 1, list: [{ name: '[T1] Lantern', itemId: 'lantern', taskId: 'rage_slime', oneIn: 500, worth: 491944, hoursToGet: 2.45, perHour: 200677 }] });
  assert.match(h, /<td>\[T1\] Lantern<\/td><td>rage slime<\/td><td class="r">1 in 500<\/td><td class="r">492k h<\/td><td class="r">2\.5 h<\/td><td class="r chg">201k<\/td>/);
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
  const e = boostEntry(c, snap.finish, nowFinish(rm, withEffect(p, c), ctx), snap.mobs[c.taskId]);
  assert.ok(e.worth > 0 && e.hoursToGet > 0 && e.perHour > 1, JSON.stringify(e));
  snap.boosts = boostTable([e]);
  const w = optionWorth(rm, p, ctx, { kind: 'slay', task: { taskId: c.taskId, killTarget: snap.mobs[c.taskId].range.max } }, snap);
  assert.ok(w.net > 0 && w.terms['boost:enchanted_lantern_t1'] > 0);
});
