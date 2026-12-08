// The default run (npm test) is the fast one: our own code on small hand-made inputs. Tests that solve an account or
// simulate a whole game are kept out of it and run with `npm run test:slow` (SW_SLOW=1), as are the tests that read
// the exported account and the game's own files (real-account.js realDataMissing), and the files named *.slow.js.
// Give a slow test the `slow` options: test('…', slow, () => { … }).
export const SLOW = !!process.env.SW_SLOW;
export const SLOW_REASON = 'slow: runs with npm run test:slow';
export const slow = SLOW ? {} : { skip: SLOW_REASON };
