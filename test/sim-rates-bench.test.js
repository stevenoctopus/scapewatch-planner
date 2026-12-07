import { test } from 'node:test';
import assert from 'node:assert/strict';
import { realisticAccount } from './realistic-account.js';
import { initState, levelFor } from '../src/core/sim/state.js';
import { trackRates } from '../src/core/sim/rates.js';
import { simulate } from '../src/core/sim/simulate.js';

// Speed of the per-track rates cache on the realistic synthetic account. Timing bounds stay loose (no flaky numbers):
// over a simulation-like run of states, the cache must beat working every track out afresh.
test('bench: per-track cache beats uncached rates over 900 simulation-like states', t => {
  const { m, p, ctx, xpTable } = realisticAccount();
  let seed = 99;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };
  const skills = Object.keys(p.skills);
  // one level in one skill per step (as simulate's level events), now and then a pet or a log entry
  const run = (pl, opts) => {
    const st = initState(pl, m);
    st.logTotal = 500;
    let s0 = 1;
    const t0 = performance.now();
    for (let i = 0; i < 900; i++) {
      const r = rnd();
      if (r < 0.9) { const s = skills[Math.floor(rnd() * skills.length)]; const v = st.skills[s]; st.skills[s] = { xp: xpTable.xpForLevel[Math.min(120, levelFor(v.xp, xpTable) + 1)] || v.xp, level: v.level }; }
      else if (r < 0.95) st.own['pet:' + skills[Math.floor(rnd() * skills.length)]] = 1;
      else st.logCount = s0++;
      trackRates(st, pl, m, ctx, opts);
    }
    return performance.now() - t0;
  };
  run({ ...p }, { nocache: true }); // JIT warm-up
  // best of two each (a new base player each time, so the cache starts empty)
  const best = opts => Math.min(...[0, 1].map(() => { seed = 99; return run({ ...p }, opts); }));
  const fresh = best({ nocache: true }), cached = best(undefined);
  t.diagnostic(`900 states: uncached ${fresh.toFixed(0)} ms, per-track cache (cold) ${cached.toFixed(0)} ms`);
  assert.ok(cached < fresh, cached + ' ms vs ' + fresh + ' ms');
});

test('bench: one simulation of the realistic account, cache cold and warm', t => {
  const { m, p, ctx } = realisticAccount();
  const time = pl => { const t0 = performance.now(); const r = simulate(m, pl, { detours: [], levers: [] }, ctx); return [performance.now() - t0, r]; };
  time({ ...p }); // JIT warm-up
  const [cold, r1] = time({ ...p });
  const pw = { ...p }; time(pw);
  const [warm, r2] = time(pw);
  t.diagnostic(`simulate: cold cache ${cold.toFixed(0)} ms, warm cache ${warm.toFixed(0)} ms, ${r1.steps} steps`);
  assert.deepStrictEqual(r2, r1);
});
