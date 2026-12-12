// Each test told as it ends.
//
// The solver's tests keep the processor busy from start to end, and node's test runner writes its report between
// them only when it is left a moment to: a file of long tests says nothing until its last test is over. Loaded
// before a test file (node --import ./test/solver/progress.mjs --test ...), this writes a line for each test as it
// ends, at once: to the file SW_TEST_LOG names, or to the error stream. The runner's own report is as it was.
//   12:31:07 ok    82.9s  solver-policy-plan.test.js  the name of the test
import { afterEach } from 'node:test';
import { appendFileSync, writeSync } from 'node:fs';
import { basename } from 'node:path';

const to = process.env.SW_TEST_LOG || null;
let last = Date.now();
const say = line => { try { if (to) appendFileSync(to, line + '\n'); else writeSync(2, line + '\n'); } catch { /* a report that cannot be written stops no test */ } };
afterEach(t => {
  const now = Date.now(), took = ((now - last) / 1000).toFixed(1) + 's';
  last = now;
  const file = basename(t.filePath || process.argv[1] || '');
  say(new Date(now).toTimeString().slice(0, 8) + ' ' + (t.passed === false ? 'FAIL' : 'ok  ') + ' ' + took.padStart(8) + '  ' + file + '  ' + String(t.name).slice(0, 110));
});
