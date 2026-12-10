// The client copy's sums kept while nothing they hang on changes (src/solver/sim/kept.js): hand-made client copies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { keeping } from '../src/solver/sim/kept.js';

const client = () => {
  const asked = [];
  return { asked, skills: { luck: { level: 1 }, alms: { level: 1 }, fish: { level: 1 } }, tools: 2,
    _getToolDurationSources(skill) { asked.push('sources ' + skill); return this.tools + (skill === 'fish' ? 1 : 0); },
    getSkillXpBonus(skill) { asked.push('xp ' + skill); return (this.skills.luck.level >= 50 && this.skills.alms.level >= 50 ? 0.1 : 0) + (skill === 'fish' ? 0.05 : 0); },
    other(a, b) { asked.push('other'); return a + b; } };
};

test('while kept, a sum of the client copy is asked of the game once for each skill, and the game\'s own functions are back afterwards', () => {
  const d = client(), own = d._getToolDurationSources;
  const out = keeping(d, () => [d._getToolDurationSources('fish'), d._getToolDurationSources('fish'), d._getToolDurationSources('mine'), d._getToolDurationSources('fish'), d.other(1, 2)]);
  assert.deepEqual(out, [3, 3, 2, 3, 3]);
  assert.deepEqual(d.asked, ['sources fish', 'sources mine', 'other']);
  assert.equal(d._getToolDurationSources, own);
  assert.equal(Object.keys(d).includes('__kept'), false);
  // afterwards every call is the game's again
  d.tools = 5;
  assert.equal(d._getToolDurationSources('fish'), 6);
});

test('the XP bonus hangs on the Luck and Alms levels (the perk tiers): kept apart for each pair of them', () => {
  const d = client();
  keeping(d, () => {
    assert.equal(d.getSkillXpBonus('fish'), 0.05);
    d.skills.alms.level = 50; d.skills.luck.level = 50; // (an activity of a level not reached is rated at its level)
    assert.ok(Math.abs(d.getSkillXpBonus('fish') - 0.15) < 1e-12);
    d.skills.alms.level = 1; d.skills.luck.level = 1;
    assert.equal(d.getSkillXpBonus('fish'), 0.05);
    assert.equal(d.getSkillXpBonus('fish'), 0.05);
  });
  assert.deepEqual(d.asked, ['xp fish', 'xp fish']);
});

test('kept within kept is one keeping; what is thrown inside leaves the game\'s functions back as well; a client copy without a function is left alone', () => {
  const d = client(), own = d.getSkillXpBonus;
  keeping(d, () => { d.getSkillXpBonus('fish'); keeping(d, () => d.getSkillXpBonus('fish')); d.getSkillXpBonus('fish'); assert.notEqual(d.getSkillXpBonus, own); });
  assert.deepEqual(d.asked, ['xp fish']);
  assert.throws(() => keeping(d, () => { throw new Error('inside'); }), /inside/);
  assert.equal(d.getSkillXpBonus, own);
  assert.equal(keeping({ skills: {} }, () => 7), 7);
  // only the names asked for
  const e = client();
  keeping(e, () => { e.getSkillXpBonus('fish'); e.getSkillXpBonus('fish'); e._getToolDurationSources('fish'); e._getToolDurationSources('fish'); }, ['_getToolDurationSources']);
  assert.deepEqual(e.asked, ['xp fish', 'xp fish', 'sources fish']);
});
