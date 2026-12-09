// A short hash of every rule in a game script, to tell one build's rules from another's without keeping any of the
// game's text. fingerprints.json holds the hashes of the build the solver was last checked against; rulesChanged()
// names what differs in another build, so only those rules need re-reading.
import { loadGameRules, constantsSource, moduleSources, clientSource } from './gameRules.js';

// cyrb53: a 53-bit string hash (public domain, by bryc). Collisions do not matter here beyond missing a change, and
// 2^-53 per rule is far below any other source of error.
function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The fingerprints of the bundle `text`: { constants, rules: { NAME: hash }, modules: { Name: hash }, client }.
 * A rule's hash is of its value as JSON, or of its function's text.
 */
export function fingerprints(text) {
  const G = loadGameRules(text), rules = {};
  for (const k of Object.keys(G)) rules[k] = hash(typeof G[k] === 'function' ? G[k].toString() : JSON.stringify(G[k]));
  const modules = {};
  for (const [k, v] of Object.entries(moduleSources(text))) modules[k] = hash(v);
  return { constants: hash(constantsSource(text).src), rules, modules, client: hash(clientSource(text)) };
}

/** What differs between the recorded fingerprints `was` and another build's `now`: a list of lines, [] when none. */
export function rulesChanged(was, now) {
  const out = [];
  const diff = (label, a, b) => {
    for (const k of Object.keys(a)) if (!(k in b)) out.push(label + ' removed: ' + k); else if (a[k] !== b[k]) out.push(label + ' changed: ' + k);
    for (const k of Object.keys(b)) if (!(k in a)) out.push(label + ' added: ' + k);
  };
  diff('rule', was.rules || {}, now.rules || {});
  diff('module', was.modules || {}, now.modules || {});
  if (was.client !== now.client) out.push('client state object changed');
  return out;
}
