// Regenerates test/realistic-searched-policy.json: runs searchPlan with seed 1 to convergence on the realistic account
// (test/realistic-account.js) with the goals of sim-prices.test.js's `cR` (the 15 skilling skills and Luck to 99), and
// writes the converged plan and its finish. It takes ~40 minutes on a 4-core box. Rerun it when a change to simulate,
// allocate or optimize moves the replay test in test/sim-prices.test.js.
//
//   node scripts/regen-searched-policy.mjs [budgetSeconds] [outPath]
//
// budgetSeconds (default: none, run to convergence) is for a quick smoke run; a run that stops early is written with
// "done": false. outPath defaults to test/realistic-searched-policy.json.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { searchPlan } from '../src/core/sim/optimize.js';
import { realisticAccount, SK } from '../test/realistic-account.js';

const budgetS = process.argv[2] ? Number(process.argv[2]) : Infinity;
const out = process.argv[3] || fileURLToPath(new URL('../test/realistic-searched-policy.json', import.meta.url));

const R = realisticAccount();
const X99 = R.xpTable.xpForLevel[99];
// must match cR in test/sim-prices.test.js
const cR = { ...R.ctx, goals: { ...Object.fromEntries(SK.map(s => [s, X99])), luck: X99 } };

const seed = 1;
const state = searchPlan.init(R.m, R.p, cR, { seed });
const t0 = performance.now();
let lastLog = t0;
while (!state.done && performance.now() - t0 < budgetS * 1000) {
  searchPlan.step(state);
  if (performance.now() - lastLog > 30000) {
    lastLog = performance.now();
    console.error(`${((lastLog - t0) / 1000).toFixed(0)} s, ${state.tried} tried, best ${state.best.result.finishHours} h`);
  }
}
const secs = (performance.now() - t0) / 1000;

// stable key order, so a rerun that finds the same plan writes the same file
const sorted = v => Array.isArray(v) ? v.map(sorted)
  : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map(k => [k, sorted(v[k])])) : v;
const doc = {
  note: 'Written by scripts/regen-searched-policy.mjs: searchPlan(m, p, cR, { seed: 1 }) on test/realistic-account.js ' +
    'with goals = the 15 skilling skills and Luck to 99 (sim-prices.test.js cR), run to convergence (~2400 s). ' +
    'Rerun that script if simulate/allocate/optimize change.',
  seed,
  tried: state.tried,
  done: state.done,
  finishHours: state.best.result.finishHours,
  policy: sorted(state.best.policy),
};
writeFileSync(out, JSON.stringify(doc, null, 1) + '\n');
console.error(`${state.done ? 'converged' : 'stopped'} after ${secs.toFixed(0)} s, ${state.tried} tried: ${doc.finishHours} h → ${out}`);
