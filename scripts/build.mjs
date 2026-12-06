// Bundles src/ into one Tampermonkey userscript: dist/scapewatch-planner.user.js (+ .meta.js for update checks).
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
const us = pkg.userscript;
const base = `https://raw.githubusercontent.com/${us.repo}/${us.branch}/dist/scapewatch-planner`;

const header = [
  '// ==UserScript==',
  `// @name         ${us.name}`,
  `// @namespace    ${us.namespace}`,
  `// @version      ${pkg.version}`,
  `// @description  ${pkg.description}`,
  ...us.match.map(m => `// @match        ${m}`),
  '// @run-at       document-start',
  '// @grant        none',
  `// @homepageURL  https://github.com/${us.repo}`,
  `// @updateURL    ${base}.meta.js`,
  `// @downloadURL  ${base}.user.js`,
  '// ==/UserScript==',
  '',
].join('\n');

const workerBuild = await build({
  entryPoints: ['src/worker/entry.js'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  write: false,
  legalComments: 'none',
  define: { __VERSION__: JSON.stringify(pkg.version) },
});
const workerCode = workerBuild.outputFiles[0].text;

const result = await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  write: false,
  legalComments: 'none',
  define: { __VERSION__: JSON.stringify(pkg.version), __WORKER_CODE__: JSON.stringify(workerCode) },
});

mkdirSync('dist', { recursive: true });
writeFileSync('dist/scapewatch-planner.user.js', header + '\n' + result.outputFiles[0].text);
writeFileSync('dist/scapewatch-planner.meta.js', header);
console.log(`Built v${pkg.version} → dist/scapewatch-planner.user.js`);

const sim = await build({ entryPoints: ['src/sim/entry.js'], bundle: true, format: 'iife', target: 'es2020', write: false, legalComments: 'none', define: { __VERSION__: JSON.stringify(pkg.version) } });
writeFileSync('dist/sim.js', '// Scapewatch Planner whole-game simulation v' + pkg.version + '\n' + sim.outputFiles[0].text);
console.log('Built dist/sim.js');
