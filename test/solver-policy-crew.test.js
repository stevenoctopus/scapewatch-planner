import test from 'node:test';
import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { hostCrew, memberCrew } from '../src/solver/policy/crew.js';
import { logMissing } from './solver/game.js';

const skip = logMissing() || false;

test('a crew exchanges what each member found, batch by batch: the host hears every member and every member hears all', () => {
  assert.equal(memberCrew(), null); // (the main thread is no member)
  const crew = hostCrew(3, new URL('./solver/crew-member.mjs', import.meta.url), [], { first: 7 });
  try {
    assert.deepEqual([crew.n, crew.k], [4, 0]);
    for (let b = 0; b < 3; b++) {
      const all = crew.exchange('batch ' + b, [{ j: 0, from: 0, b }]);
      assert.deepEqual(all.map(r => r.from).sort(), [0, 1, 2, 3]);
      assert.ok(all.every(r => r.b === b && (r.from === 0 || r.first === 7)));
    }
  } finally { crew.close(); }
});

test('a member that stands at another place of the build stops it', () => {
  process.env.WRONG = '1';
  const crew = hostCrew(1, new URL('./solver/crew-member.mjs', import.meta.url), [], { first: 0 });
  try {
    crew.exchange('batch 0', []);
    assert.throws(() => crew.exchange('batch 1', []), /another place of the build/);
  } finally { crew.close(); delete process.env.WRONG; }
});

test('real game: a build with a crew is the build alone: the same steps in the same order, their gains, rates and hours the same to seven digits', { skip }, () => {
  const run = cores => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./solver/crew-build.mjs', import.meta.url))], { env: { ...process.env, CORES: String(cores) }, encoding: 'utf8', maxBuffer: 1 << 26 }));
  const alone = run(1), three = run(3);
  assert.ok(alone.steps.length > 1, JSON.stringify(alone));
  // (the same steps; the figures to the solver's own exactness and no further: a plan solved after other plans starts
  // from where they ended, and comes to the same answer by other pivots. Measured 2026-12-12: 5442008.499729 hours
  // alone against 5442008.499747 with three, the twelfth digit of a plan of ten million hours, and so the ninth of a gain, which is what two such plans differ by; two builds alone that measure in another order
  // differ the same way)
  const near = (a, b) => assert.ok(Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b)), a + ' against ' + b);
  assert.deepEqual(three.steps.map(s => s[0]), alone.steps.map(s => s[0]));
  three.steps.forEach((s, i) => { for (const k of [1, 2, 3]) near(s[k], alone.steps[i][k]); });
  near(three.hours, alone.hours);
  assert.deepEqual(alone.by, [null]); // (alone: no member is named)
  assert.ok(three.by.length > 1, 'more than one member measured: ' + JSON.stringify(three.by));
});
