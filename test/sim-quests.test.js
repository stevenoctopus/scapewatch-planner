import { test } from 'node:test';
import assert from 'node:assert/strict';
import { questXpBonus, questMissing, questLegs, questWalkPx, questSegments, questRewards, questStateOf, unlockKey, walkTrack, QUEST_WALK } from '../src/core/sim/quests.js';
import { realAccount, realDataMissing } from './real-account.js';
import { simulate } from '../src/core/sim/simulate.js';

// a line map: node x at position x; d = |x − y|
const at = { a: 0, b: 100, w1: 1000, w2: 1200, bank: 500, mob: 300, raid: 700 };
const m = {
  nodesById: Object.fromEntries(Object.keys(at).map(k => [k, { id: k }])),
  dist: (x, y) => Math.abs(at[x] - at[y]),
  encounters: [{ taskId: 'rat', nodeId: 'mob' }],
  raids: { list: [{ id: 'feeble', nodeId: 'raid' }, { id: 'gauntlet', nodeId: 'raid' }] },
  items: { charm: { unlockType: 'barter_charm' }, glyph1: { unlockType: 'glyph' } },
};
const q = {
  id: 'q1', levelRequirements: { fish: 10 }, questRequirements: ['q0'], unlockRequirements: ['glyph1'],
  steps: [{ type: 'visit', nodeId: 'a' }, { type: 'kill', mobId: 'rat' }, { type: 'visit', nodeId: 'b' }, { type: 'raid', raidId: 'feeble' }],
  rewards: { xp: { fish: 1000, alms: 200 }, items: [{ itemId: 'gold', quantity: 50 }, { itemId: 'large_lamp', quantity: 1 }], unlocks: ['charm'], rerollCredits: 20 },
};

test('Alms quest XP bonus: +25% at Alms 25, 50, 75 and 100', () => {
  assert.deepEqual([1, 24, 25, 49, 50, 75, 99, 100, 120].map(questXpBonus), [0, 0, 0.25, 0.25, 0.5, 0.75, 0.75, 1, 1]);
});

test('requirements: levels, earlier quests, owned unlock items', () => {
  const st = { skills: { fish: { level: 9 } }, own: {} };
  assert.deepEqual(questMissing(m, q, st, new Set()), ['fish 10', 'quest q0', 'glyph1']);
  st.skills.fish.level = 10; st.own['glyphs:glyph1'] = 1;
  assert.deepEqual(questMissing(m, q, st, new Set(['q0'])), []);
  const tot = { ...q, levelRequirements: {}, questRequirements: [], unlockRequirements: [], totalLevelRequirement: 21, questCountRequirement: 2 };
  assert.deepEqual(questMissing(m, tot, { skills: { fish: { level: 10 }, mine: { level: 10 } }, own: {} }, new Set(['x'])), ['total level 21', '2 quests done']);
});

test('walk: E_a d(a, n1) + the legs + E_b d(nk, b) − E d(a, b), work nodes uniform', () => {
  // work {w1, w2}: E d(w, a) = 1100, legs a→mob→b→raid = 300 + 200 + 600, E d(raid, w) = 400, E d(w, w') = 100
  assert.equal(questWalkPx(m, ['a', 'mob', 'b', 'raid'], ['w1', 'w2']), 1100 + 1100 + 400 - 100);
  assert.equal(questWalkPx(m, ['a'], []), null);
  assert.deepEqual(questLegs(m, q, 2).map(l => l.node), ['b', 'raid']);
});

test('segments: the walk, then one kill and one dungeon run, from the step reached', () => {
  const tracks = { 'fight:rat': { known: true, src: { killsPerHour: 120 } }, 'delve:feeble': { known: true, src: { runsPerHour: 4 } } };
  const env = { work: ['w1', 'w2'], speed: 10, track: id => tracks[id] };
  const r = questSegments(m, q, 0, env);
  assert.deepEqual(r.segs.map(s => s.id), [QUEST_WALK, 'fight:rat', 'delve:feeble']);
  assert.equal(r.px, 2500);
  assert.ok(Math.abs(r.hours - (2500 / 10 / 3600 + 1 / 120 + 1 / 4)) < 1e-12);
  // from step 2: b → raid only
  assert.deepEqual(questSegments(m, q, 2, env).segs.map(s => s.id), [QUEST_WALK, 'delve:feeble']);
  // a kill with no safe fight can't be done now
  const bad = questSegments(m, q, 0, { ...env, track: id => (id === 'fight:rat' ? { known: false, missing: 'fight:rat: no safe fight with your gear' } : tracks[id]) });
  assert.match(bad.missing, /kill rat \(fight:rat: no safe fight/);
  // the Fortress: a run that reaches the wave, its seconds
  const fq = { id: 'f', steps: [{ type: 'raid', raidId: 'gauntlet', wave: 20 }] };
  const ft = w => ({ fortify: { known: true, src: { kind: 'fortress', waves: w, seconds: 1800 } } });
  assert.equal(questSegments(m, fq, 0, { ...env, track: id => ft(25)[id] }).segs[1].hours, 0.5);
  assert.match(questSegments(m, fq, 0, { ...env, track: id => ft(19)[id] }).missing, /reaches 19/);
});

test('rewards: XP with the Alms bonus, gold, other items, unlocks; walking pays Vigor XP', () => {
  const r = questRewards(q, 50);
  assert.deepEqual(r.xp, { fish: 1500, alms: 300 });
  assert.equal(r.gold, 50);
  assert.deepEqual(r.items, [{ itemId: 'large_lamp', quantity: 1 }]);
  assert.deepEqual(r.unlocks, ['charm']);
  assert.equal(unlockKey(m, 'charm'), 'barterCharms:charm');
  assert.equal(walkTrack(1000, 0.5).xp.vigor, 4);
  const qs = questStateOf({ quests: [{ id: 'q0' }, { id: 'q1' }] }, { quests: { completed: ['q0', 'zz'], active: { q1: { currentStep: 2 } } } });
  assert.deepEqual([...qs.done], ['q0']);
  assert.deepEqual(qs.step, { q1: 2 });
});

const why = realDataMissing();
// (the plain run, made once: the second test holds the first quest it starts)
let plainRun = null;
const plain = () => { if (!plainRun) { const { m: M, p, ctx } = realAccount(); plainRun = { M, p, ctx, r: simulate(M, p, {}, ctx, { maxSteps: 40 }) }; } return plainRun; };
test('real account: quests run, pay and count in the log', { skip: why || false }, () => {
  const { p, r } = plain();
  const starts = r.timeline.filter(e => e.kind === 'questStart'), dones = r.timeline.filter(e => e.kind === 'questDone');
  assert.ok(starts.length >= 2 && dones.length >= 2);
  // the quests already begun go first (export of 7 Dec 2026: two were active; export of 8 Dec, 4:59 PM UTC: none)
  const begun = Object.keys((p.quests && p.quests.active) || {});
  if (begun.length) assert.ok(begun.includes(starts[0].detail.id), starts[0].detail.id + ' is not one of ' + begun.join(', '));
  for (const d of dones) {
    const s = starts.find(x => x.detail.id === d.detail.id);
    assert.ok(Math.abs(d.t - s.t - s.detail.hours) < 1e-9, d.detail.id);
    assert.ok(r.timeline.some(e => e.kind === 'quest' && e.detail.key === 'quest:' + d.detail.id));
  }
  assert.ok(!r.blocking.some(b => /quest time not in the game data/.test(b)));
});

test('real account: policy.questAt holds a quest until its time, then it runs at the first chance', { skip: why || false }, () => {
  const { M, p, ctx, r: r0 } = plain();
  // the first quest the plain run starts (before hour 5), held until hour 5
  const first = r0.timeline.find(e => e.kind === 'questStart');
  assert.ok(first && first.t < 5, 'the plain run starts a quest before hour 5');
  const id = first.detail.id;
  const r = simulate(M, p, { questAt: { [id]: 5 } }, ctx, { maxSteps: 40 });
  const s = r.timeline.find(e => e.kind === 'questStart' && e.detail.id === id);
  assert.ok(s, 'started');
  assert.ok(s.t >= 5 - 1e-9 && s.t < 5 + 3, String(s.t));
});
