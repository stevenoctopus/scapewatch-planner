// A member of a crew that measures nothing: for each batch it answers with its number and the batch's. For
// test/solver-policy-crew.test.js. WRONG=1: it stands at another place of the build from the second batch on.
import { memberCrew } from '../../src/solver/policy/crew.js';
const member = memberCrew();
for (let b = 0; b < 3; b++) member.exchange(process.env.WRONG === '1' && b === 1 ? 'elsewhere' : 'batch ' + b, [{ j: member.k, from: member.k, b, first: member.data.first }]);
