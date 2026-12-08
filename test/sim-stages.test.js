// Stages (src/core/sim/stages.js): what the solve of today's state plans to. Unit tests on a made-up XP table, and
// the real account when its data is there (test/real-account.js; skipped otherwise).
import test from 'node:test';
import assert from 'node:assert/strict';
import { nextTier, stageOf, stageEnd, stageChain, chainFinish, STAGE_LATER } from '../src/core/sim/stages.js';
import { allocateStats } from '../src/core/sim/allocate.js';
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
});

const missing = realDataMissing();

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
  // nothing in the stage needs Luck XP, gold or a log entry
  assert.ok(!(snap.prices.luck > 0));
  assert.ok(!(snap.prices.gold > 0));
  assert.equal(Object.values(snap.prices.log || {}).filter(v => v > 0).length, 0);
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
  assert.ok(Math.abs(b.hours - snap.stage.next.hours) <= 1e-9 * b.hours);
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
