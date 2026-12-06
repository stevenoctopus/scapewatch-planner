// Standalone bundle (dist/sim.js) for running the whole-game simulation outside the userscript, e.g. from the
// browser console on play.scapewatch.com: SWSim.run(snapshot) → roadmap.
import { createModel, loadModel } from '../core/model.js';
import { simulate } from './simulate.js';

async function gameScriptData(keys) {
  const html = await fetch('/').then(r => r.text());
  const src = /src="([^"]*game\.[^"]+\.js)"/.exec(html)[1];
  const text = await fetch(src).then(r => r.text());
  const out = {};
  for (const key of keys) {
    let i = text.indexOf(key + ':{'), open = '{', close = '}';
    if (i < 0) { i = text.indexOf(key + ':['); open = '['; close = ']'; }
    if (i < 0) continue;
    let j = i + key.length + 1, d = 0;
    for (; j < text.length; j++) { const c = text[j]; if (c === open) d++; else if (c === close) { d--; if (d === 0) { j++; break; } } }
    const s = text.slice(i + key.length + 1, j);
    if (/^[\s\w{}[\]:,."'\-+!]*$/.test(s)) out[key] = (new Function('return ' + s))();
  }
  return out;
}

async function run(snapshot, opts = {}) {
  const fetchJson = u => fetch(u).then(r => r.json());
  const m = await loadModel(fetchJson);
  m.skilling.setActivitiesData(snapshot.activitiesData);
  const gd = await gameScriptData(['EQUIPMENT_RECIPES', 'FINISHING_RECIPES']);
  return simulate({ model: m, player: snapshot.player, activitiesData: snapshot.activitiesData, recipes: gd.EQUIPMENT_RECIPES || {}, finishing: gd.FINISHING_RECIPES || [], opts });
}

window.SWSim = { createModel, loadModel, simulate, run };
