// Task FA: first-action collection log entries (firsts.js). A successful action of an activity logs that activity's
// item; the Chaos and God raws roll per successful T10 action of their source; tiers with several activities get a
// track per activity whose entry you lack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState } from '../src/core/sim/state.js';
import { trackRates, altTrackId } from '../src/core/sim/rates.js';
import { dropRates, pricedLogKeys, parallelFamilies, unpricedLogSections, UNPRICED, firstsLogOf } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';
import { CREATE_TOTAL, skillYieldRates } from '../src/core/sim/firsts.js';
import { realAccount, realDataMissing } from './real-account.js';
import { join } from 'node:path';

const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(b)), (msg || '') + ' ' + a + ' vs ' + b);
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const G = id => 'log:skilling_gather:' + id;

// Fish tiers 0 and 10, Cook tier 0, Farm with two tier-0 herbs and Brew with their two unf potions: the items as the
// game data has them (type, skill, tier).
const items = {
  raw_shrimp: { type: 'raw', skill: 'fish', tier: 0 }, raw_whale: { type: 'raw', skill: 'fish', tier: 10 },
  shrimp: { type: 'processed', skill: 'cook', tier: 0 },
  sturdy_whale_ribs: { type: 'misc', tier: 11 }, god_whale_tongue: { type: 'raw', skill: 'fish', tier: 12 },
  skirmish_root: { type: 'raw', skill: 'farm', tier: 0 }, hawk_seed: { type: 'raw', skill: 'farm', tier: 0 },
  unf_skirmish_potion: { type: 'potion_unfinished', skill: 'brew' }, unf_hawk_potion: { type: 'potion_unfinished', skill: 'brew' },
  life_soup_t0: { type: 'processed', skill: 'brew', tier: 0 }, gold: { type: 'currency', tier: 0 },
};
const ad = {
  fish: { type: 'gathering', activities: [{ id: 'raw_shrimp', tier: 0, level: 1, successXP: 8 }, { id: 'raw_whale', tier: 10, level: 99, successXP: 286 }] },
  cook: { type: 'processing', activities: [{ id: 'shrimp', tier: 0, level: 1, successXP: 9 }] },
  farm: { type: 'gathering', activities: [{ id: 'skirmish_root', tier: 0, level: 1, successXP: 12 }, { id: 'hawk_seed', tier: 0, level: 1, successXP: 10 }] },
  brew: { type: 'processing', activities: [{ id: 'unf_skirmish_potion', tier: 0, level: 1, successXP: 10 }, { id: 'unf_hawk_potion', tier: 0, level: 1, successXP: 10 }] },
};
const model = () => createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: ad });
const o = { normal: 1, shiny: 1 };
const player = (skills, collections = {}) => ({ pets: { ...Object.fromEntries(Object.keys(skills).map(s => [s, o])), allSkills: o }, capes: {}, unlocks: {}, collections,
  skills: Object.fromEntries(Object.entries(skills).map(([s, l]) => [s, { xp: X(l) }])) });

test('firstsLog: the client\'s groups from the item data, the Chaos/God raws by source, and what stays unpriced', () => {
  const m = model(), F = firstsLogOf(m);
  assert.deepEqual(Object.keys(F.acts.fish).sort(), ['raw_shrimp', 'raw_whale']);
  assert.deepEqual(Object.keys(F.acts.cook), ['shrimp']);
  assert.deepEqual(Object.keys(F.acts.farm).sort(), ['hawk_seed', 'skirmish_root']);
  assert.deepEqual(Object.keys(F.acts.brew).sort(), ['unf_hawk_potion', 'unf_skirmish_potion']);
  assert.equal(F.acts.fish.raw_shrimp.keys[0], G('raw_shrimp'));
  // god_whale_tongue is a raw of tier 12: not in the raw row (tier ≤ 10) but a god raw
  assert.deepEqual(F.god.map(g => [g.id, g.source, g.oneIn]).sort(), [['god_whale_tongue', 'raw_whale', 5000], ['sturdy_whale_ribs', 'raw_whale', 2500]]);
  assert.deepEqual(F.unpriced.map(e => e.id).sort(), ['life_soup_t0']);
  // the first gold: measured (SKILL_YIELDS), Plunder's
  assert.deepEqual(F.yields.map(e => [e.id, e.skill]), [['gold', 'plunder']]);
  assert.deepEqual(parallelFamilies(m, ['fish']).filter(f => f.id.startsWith('god:')).map(f => [f.id, f.members.map(e => e.key)]),
    [['god:fish:raw_whale', [G('sturdy_whale_ribs'), G('god_whale_tongue')]]]);
});

test('dropRates: a track logs its activity\'s item at its successful actions per hour (a lucky one once), real input only', () => {
  const m = model(), p = player({ fish: 99, cook: 50, farm: 1, brew: 1 }), st = initState(p, m);
  const tr = trackRates(st, p, m, { ad, levers: {}, measured: {} });
  const fish0 = tr['skill:fish:t0'], fish10 = tr['skill:fish:t10'];
  assert.ok(fish0.src.successActionsPerHour > 0 && fish0.src.successActionsPerHour < fish0.src.successPerHour, 'lucky actions counted once');
  const by = (shares, s = st) => new Map(dropRates(s, p, m, shares, tr).map(d => [d.key, d.perHour]));
  near(by({ 'skill:fish:t0': 0.25 }).get(G('raw_shrimp')), 0.25 * fish0.src.successActionsPerHour);
  const d10 = by({ 'skill:fish:t10': 1 });
  near(d10.get(G('raw_whale')), fish10.src.successActionsPerHour);
  near(d10.get(G('sturdy_whale_ribs')), fish10.src.successPerHour / 2500);
  near(d10.get(G('god_whale_tongue')), fish10.src.successPerHour / 5000);
  assert.ok(!by({ 'skill:fish:t0': 1 }).has(G('sturdy_whale_ribs')), 'only the source activity rolls the god raws');
  near(by({ 'skill:cook:t0': 1 }).get(G('shrimp')), tr['skill:cook:t0'].src.successActionsPerHour);
  assert.ok(!by({ 'skill:cook:t0:scrap': 1 }).has(G('shrimp')), 'a Scrap action makes nothing');
  // owned: not rolled
  const st2 = initState(player({ fish: 99, cook: 50, farm: 1, brew: 1 }, { skilling_gather: { raw_shrimp: 1 } }), m);
  assert.ok(!by({ 'skill:fish:t0': 1 }, st2).has(G('raw_shrimp')));
});

test('alternate activity tracks: one per other activity of a tier whose entry you lack, gone once it is owned', () => {
  const m = model();
  for (const nocache of [false, true]) {
    const p = player({ farm: 1, brew: 1 }), st = initState(p, m);
    const tr = trackRates(st, p, m, { ad, levers: {}, measured: {} }, nocache ? { nocache } : undefined);
    // skirmish_root pays more XP: it is the tier's track; hawk_seed is the alternate
    assert.equal(tr['skill:farm:t0'].src.activityId, 'skirmish_root');
    const alt = tr[altTrackId('farm', 0, 'hawk_seed')];
    assert.ok(alt && alt.known && alt.src.alt && alt.src.activityId === 'hawk_seed', 'farm alternate');
    assert.ok(alt.xp.farm < tr['skill:farm:t0'].xp.farm);
    assert.ok(alt.src.makes['raw:farm:t0'] > 0, 'its raws go to the tier\'s pool');
    assert.ok(tr[altTrackId('brew', 0, 'unf_hawk_potion')] || tr[altTrackId('brew', 0, 'unf_skirmish_potion')], 'brew alternate');
    assert.ok(!Object.keys(tr).some(id => id.includes(':act:') && id.endsWith(':scrap')), 'no Scrap variant of an alternate');
    near(new Map(dropRates(st, p, m, { [altTrackId('farm', 0, 'hawk_seed')]: 1 }, tr).map(d => [d.key, d.perHour])).get(G('hawk_seed')), alt.src.successActionsPerHour);
    const p2 = player({ farm: 1, brew: 1 }, { skilling_gather: { hawk_seed: 1 } }), st2 = initState(p2, m);
    const tr2 = trackRates(st2, p2, m, { ad, levers: {}, measured: {} }, nocache ? { nocache } : undefined);
    assert.ok(!tr2[altTrackId('farm', 0, 'hawk_seed')], 'owned: no alternate');
  }
});

test('skillYieldRates: the first gold / jars from the measured share of actions, pooled per skill, with a 95% interval', () => {
  const r = skillYieldRates({
    'vigor:jumping_jacks': { n: 100, items: { jar_of_sweat: 4 } }, 'vigor:squats': { n: 94, items: { jar_of_sweat: 10 } },
    'plunder:highwaymen': { n: 20, items: { gold: 9 } }, // under MIN_YIELD_ACTIONS: not used
    'discover:trails': { n: 50, nS: 40, items: { jar_of_dirt: 7 }, hits: { jar_of_dirt: 5 }, hitsS: { jar_of_dirt: 5 } },
  });
  assert.deepEqual(Object.keys(r).sort(), ['discover', 'vigor']);
  assert.equal(r.vigor.k, 14); assert.equal(r.vigor.n, 194);
  assert.ok(r.vigor.ci[0] < r.vigor.p && r.vigor.p < r.vigor.ci[1]);
  assert.ok(Math.abs(r.vigor.ci[0] - 0.0435) < 0.001 && Math.abs(r.vigor.ci[1] - 0.1174) < 0.001, JSON.stringify(r.vigor.ci));
  // the success split when recorded: actions with a jar, not jars
  assert.equal(r.discover.k, 5); assert.equal(r.discover.pS, 5 / 40); assert.equal(r.discover.pF, 0);
  // a track of the skill gives the entry at its actions per hour × the chance (rates.js src.yieldPerHour)
  const m = model(), F = firstsLogOf(m), e = F.yields.find(x => x.id === 'gold');
  const st = initState({ ...player({ fish: 1 }) }, m);
  const tr = { 'skill:plunder:t0': { known: true, xp: {}, src: { kind: 'skill', skill: 'plunder', tier: 0, yieldPerHour: { gold: 123 } } } };
  const d = dropRates(st, {}, m, { 'skill:plunder:t0': 0.5 }, tr).find(x => x.key === e.keys[0]);
  assert.ok(d && Math.abs(d.perHour - 61.5) < 1e-9, JSON.stringify(d));
});

test('pricedLogKeys and unpricedLogSections: the task firsts are priced, the modal crafts and jars keep the section open', () => {
  const m = model(), p = { ...player({ fish: 1 }), collectionsTotal: 2368, collectionsCount: 0 }, st = initState(p, m);
  const keys = pricedLogKeys(m, st);
  for (const id of ['raw_shrimp', 'raw_whale', 'shrimp', 'skirmish_root', 'hawk_seed', 'unf_skirmish_potion', 'unf_hawk_potion', 'sturdy_whale_ribs', 'god_whale_tongue']) assert.ok(keys.includes(G(id)), id);
  for (const id of ['gold', 'life_soup_t0']) assert.ok(!keys.includes(G(id)), id + ' is not priced');
  assert.ok(unpricedLogSections(m, st).includes(UNPRICED.firsts));
  // every unpriced one owned and the Creating section full: closed
  const create = Object.fromEntries(Array.from({ length: CREATE_TOTAL }, (_, i) => ['item' + i, 1]));
  const st2 = initState({ ...p, collections: { skilling_gather: { gold: 1, life_soup_t0: 1 }, skilling_create: create } }, m);
  assert.ok(!unpricedLogSections(m, st2).includes(UNPRICED.firsts));
});

test('simulate: a first-action entry is owned at its expected arrival, 1 / (successful actions per hour) of its track\'s time', () => {
  // only the Fish tier-0 entry is missing; log required; a cook level of 1 so its own track can't be used
  const m = model();
  const own = { skilling_gather: { raw_whale: 1, shrimp: 1, skirmish_root: 1, hawk_seed: 1, unf_skirmish_potion: 1, unf_hawk_potion: 1, sturdy_whale_ribs: 1, god_whale_tongue: 1 } };
  const p = { ...player({ fish: 1 }, own) };
  const st = initState(p, m);
  const tr = trackRates(st, p, m, { ad, levers: {}, measured: {} });
  const r = simulate(m, p, { detours: [], levers: [] }, { ad, levers: {}, measured: {}, log: true, goals: {} });
  const e = r.timeline.find(x => x.kind === 'own' && x.detail.key === G('raw_shrimp'));
  assert.ok(e, JSON.stringify(r.blocking));
  near(e.t, 1 / tr['skill:fish:t0'].src.successActionsPerHour, 'arrival');
});

test('real account: every task first is priced, and its missing ones arrive in a short run', { skip: realDataMissing() || false }, () => {
  const { m, p, ctx } = realAccount(), st = initState(p, m);
  const F = firstsLogOf(m);
  // the client's counts: 44 raws (4 × 11), 44 processed, 18 herbs, 18 brewed, 8 Chaos/God raws
  const n = Object.values(F.acts).reduce((a, x) => a + Object.keys(x).length, 0);
  assert.equal(n, 124);
  assert.equal(F.god.length, 8);
  // every priced activity is one of the game's activities of that skill
  for (const s in F.acts) for (const id in F.acts[s]) assert.ok((ctx.ad[s].activities || []).some(a => a.id === id), s + ' ' + id);
  const keys = new Set(pricedLogKeys(m, st));
  for (const s in F.acts) for (const e of Object.values(F.acts[s])) assert.equal(keys.has(e.keys[0]), !(st.own[e.keys[0]] >= 0.5), e.id);
});

// --- Task FA part 2: crafted entries ---
import { createEntries } from '../src/core/sim/firsts.js';
import { scrapGemsOf } from '../src/core/sim/craftLog.js';
import { craftLog } from '../src/core/sim/craftLog.js';
import { logKeyOf } from '../src/core/sim/drops.js';
import { recipeBookFrom } from '../src/core/gameScript.js';
import { gunzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { GAME_DATA_DIR } from './real-account.js';

const C = id => 'log:skilling_create:' + id;
// Mine and Smith tier 0, copper gear and a gem upgrade, as the game data shapes them
const sItems = {
  copper_ore: { type: 'raw', skill: 'mine', tier: 0 }, copper_bar: { type: 'processed', skill: 'smith', tier: 0 },
  copper_helmet: { type: 'equipment', tier: 0 }, copper_dagger: { type: 'equipment', tier: 0 }, copper_whetstone: { type: 'equipment', tier: 0 },
  feeble_copper_dagger: { type: 'equipment', tier: 10 }, copper_platebody: { type: 'equipment', tier: 0 },
};
const sBook = {
  equipment: {
    copper_helmet: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 8 }], xpPerCraft: 16 },
    copper_platebody: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 4000 }], xpPerCraft: 32 },
    copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 20 },
    copper_whetstone: { skill: 'smith', materials: [{ itemId: 'copper_bar', qty: 10 }], xpPerCraft: 0 },
    feeble_copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'feeble_gem', qty: 1 }], xpPerCraft: 0 },
  },
  finishing: [], whetstoneBp: { copper_whetstone: 1 }, blueprintAlms: [15, 35, 55, 70, 85],
};
const sAd = {
  mine: { type: 'gathering', activities: [{ id: 'copper_ore', tier: 0, level: 1, successXP: 8 }] },
  smith: { type: 'processing', activities: [{ id: 'copper_bar', tier: 0, level: 1, successXP: 9 }] },
};
const sModel = () => createModel({ nodes: [], paths: [], encounters: [], items: sItems, xpTable, activitiesData: sAd });

test('createEntries: the client\'s Creating rows from the recipe book (kinds, gem upgrades at tier 10 only, brew rows)', () => {
  const ids = createEntries(sItems, sBook.equipment);
  // copper tier-0 pieces of the kinds (helmet, platebody, whetstone, dagger); the gem dagger is tier 10 and its word is feeble
  assert.deepEqual(ids, ['copper_helmet', 'copper_platebody', 'copper_whetstone', 'copper_dagger', 'feeble_copper_dagger']);
});

test('craftLog: a way whose every material is a pool is priced; a gem upgrade is not', () => {
  const m = sModel(), L = craftLog(m, sBook, { ad: sAd, measured: {} }, logKeyOf);
  assert.deepEqual(L.priced.map(c => c.id), ['copper_helmet', 'copper_platebody', 'copper_whetstone', 'copper_dagger']);
  assert.deepEqual(L.priced[0].ways[0], { skill: 'smith', pools: { 'made:smith:t0': 8 }, xp: { smith: 16 }, level: 1, trimmedCape: false, alms: 0, blueprints: 0, kind: 'equipment' });
  assert.equal(L.priced[2].ways[0].alms, 15);
  assert.equal(L.priced[2].ways[0].blueprints, 1);
  assert.deepEqual(L.unpriced.map(c => c.id), ['feeble_copper_dagger']);
});

test('simulate: a craft is made the moment its gates are met and the bank holds its materials, paying its XP', () => {
  const m = sModel();
  const recipes = { 'smith:copper_bar': { input: 'copper_ore', output: 'copper_bar' }, 'mine:copper_ore': { output: 'copper_ore' } };
  const owned = { skilling_create: { copper_platebody: 1, copper_dagger: 1, feeble_copper_dagger: 1 }, skilling_gather: { copper_ore: 1, copper_bar: 1 } };
  const base = { ...player({ mine: 1, smith: 1, alms: 1 }, owned), bank: [{ itemId: 'copper_bar', qty: 8 }] };
  const ctx = { ad: sAd, levers: {}, measured: { recipes }, log: true, goals: {}, recipeBook: sBook };
  const r = simulate(m, base, { detours: [], levers: [] }, ctx);
  // the helmet at once from the bank (8 bars), with its 16 Smith XP; the whetstone waits for Alms 15 and its blueprint
  const h = r.timeline.find(x => x.kind === 'own' && x.detail.key === C('copper_helmet'));
  assert.ok(h && h.t === 0, JSON.stringify(h));
  assert.ok(r.blocking.some(b => b.startsWith('log ' + C('copper_whetstone') + ': craft needs smith 1 and Alms 15 and whetstone blueprint 1 (a dungeon rare)')), JSON.stringify(r.blocking));
  // with no bars, the split makes them: owned when the stock reaches 8 (bars made = smith's successful actions)
  const r2 = simulate(m, { ...base, bank: [], collections: { ...owned, skilling_create: { ...owned.skilling_create, copper_whetstone: 1 } } }, { detours: [], levers: [] }, ctx);
  const h2 = r2.timeline.find(x => x.kind === 'own' && x.detail.key === C('copper_helmet'));
  assert.ok(h2 && h2.t > 0, JSON.stringify(r2.blocking));
  assert.equal(r2.partialFinishHours, h2.t, JSON.stringify(r2.blocking));
  assert.ok(Math.abs(r2.stock['made:smith:t0']) < 1e-6, 'the bars made are the 8 used: ' + r2.stock['made:smith:t0']);
});

test('simulate: a whetstone is crafted only with its blueprint owned, whatever the Alms level (Steven, 8 Dec 2026: blueprints are dungeon drops)', () => {
  const m = sModel();
  const recipes = { 'smith:copper_bar': { input: 'copper_ore', output: 'copper_bar' }, 'mine:copper_ore': { output: 'copper_ore' } };
  const owned = { skilling_create: { copper_platebody: 1, copper_dagger: 1, copper_helmet: 1, feeble_copper_dagger: 1 }, skilling_gather: { copper_ore: 1, copper_bar: 1 } };
  const base = { ...player({ mine: 1, smith: 1, alms: 20 }, owned), bank: [{ itemId: 'copper_bar', qty: 10 }] };
  const ctx = { ad: sAd, levers: {}, measured: { recipes }, log: true, goals: {}, recipeBook: sBook };
  const made = r => r.timeline.find(x => x.kind === 'own' && x.detail.key === C('copper_whetstone'));
  // Alms 20 is past the blueprint's Alms level (15), the bars are in the bank, and still nothing is crafted
  const r = simulate(m, base, { detours: [], levers: [] }, ctx);
  assert.equal(made(r), undefined);
  assert.ok(r.blocking.some(b => b.includes('whetstone blueprint 1 (a dungeon rare)')), JSON.stringify(r.blocking));
  // with the blueprint it is made at once
  const r2 = simulate(m, { ...base, unlocks: { blueprints: { whetstone_blueprint_1: true } } }, { detours: [], levers: [] }, ctx);
  assert.ok(made(r2) && made(r2).t === 0, JSON.stringify(r2.blocking));
});

test('simulate: a gear upgrade draws the piece it upgrades (piece pool), made by that piece\'s craft or held in a loadout', () => {
  const m = sModel();
  // the upgrade's second material a pool here (bars), so the piece is what gates it
  const book = { ...sBook, equipment: { ...sBook.equipment, feeble_copper_dagger: { skill: 'smith', materials: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'copper_bar', qty: 2 }], xpPerCraft: 0 } } };
  const recipes = { 'smith:copper_bar': { input: 'copper_ore', output: 'copper_bar' }, 'mine:copper_ore': { output: 'copper_ore' } };
  const ctx = { ad: sAd, levers: {}, measured: { recipes }, log: true, goals: {}, recipeBook: book };
  const L = craftLog(m, book, ctx, logKeyOf);
  const fd = L.priced.find(c => c.id === 'feeble_copper_dagger');
  assert.deepEqual(fd && fd.ways[0].pools, { 'piece:copper_dagger': 1, 'made:smith:t0': 2 });
  assert.deepEqual(L.priced.find(c => c.id === 'copper_dagger').ways[0].makes, { 'piece:copper_dagger': 1 });
  const owned = { skilling_create: { copper_platebody: 1, copper_whetstone: 1, copper_helmet: 1 }, skilling_gather: { copper_ore: 1, copper_bar: 1 } };
  // the gem upgrade is tier 10: Smith 99
  const base = { ...player({ mine: 1, smith: 99, alms: 1 }, owned), bank: [{ itemId: 'copper_bar', qty: 12 }] };
  const r = simulate(m, base, { detours: [], levers: [] }, ctx);
  const at = k => { const e = r.timeline.find(x => x.kind === 'own' && x.detail.key === C(k)); return e && e.t; };
  // the dagger from 10 bars, then at once its upgrade from the dagger and 2 bars
  assert.equal(at('copper_dagger'), 0);
  assert.equal(at('feeble_copper_dagger'), 0);
  assert.equal(r.stock['piece:copper_dagger'], 0);
  // a logged dagger worn in a loadout is the piece: only the upgrade is made, from 2 bars
  const worn = { ...base, bank: [{ itemId: 'copper_bar', qty: 2 }], equipmentLoadouts: { melee_1: { mainhand: 'copper_dagger' } }, collections: { ...owned, skilling_create: { ...owned.skilling_create, copper_dagger: 1 } } };
  const r2 = simulate(m, worn, { detours: [], levers: [] }, ctx);
  assert.equal(r2.timeline.find(x => x.kind === 'own' && x.detail.key === C('feeble_copper_dagger')).t, 0);
  // logged but not held: the upgrade has no piece (re-crafting a logged piece is not modelled)
  const r3 = simulate(m, { ...worn, equipmentLoadouts: {} }, { detours: [], levers: [] }, ctx);
  assert.ok(!r3.timeline.some(x => x.kind === 'own' && x.detail.key === C('feeble_copper_dagger')));
});

test('simulate: a held gem weapon is scrapped for its gems only when an upgrade needs them, paying the scrap\'s gold', () => {
  const items = { ...sItems, feeble_gem: { type: 'gem', tier: 0 }, copper_mace: { type: 'equipment', tier: 0 }, feeble_copper_mace: { type: 'equipment', tier: 0, gemTier: 1 } };
  const m = createModel({ nodes: [], paths: [], encounters: [], items, xpTable, activitiesData: sAd });
  const book = { ...sBook, equipment: { ...sBook.equipment, feeble_copper_mace: { skill: 'smith', materials: [{ itemId: 'copper_mace', qty: 1 }, { itemId: 'feeble_gem', qty: 1 }], xpPerCraft: 0 } } };
  assert.deepEqual(scrapGemsOf(book, items, 'feeble_copper_mace'), { gems: { feeble_gem: 1 }, cost: 100 });
  const recipes = { 'smith:copper_bar': { input: 'copper_ore', output: 'copper_bar' }, 'mine:copper_ore': { output: 'copper_ore' } };
  const ctx = { ad: sAd, levers: {}, measured: { recipes }, log: true, goals: {}, recipeBook: book };
  const owned = { skilling_create: { copper_platebody: 1, copper_whetstone: 1, copper_helmet: 1, copper_dagger: 1 }, skilling_gather: { copper_ore: 1, copper_bar: 1 } };
  const base = { ...player({ mine: 1, smith: 99, alms: 1 }, owned), bank: [{ itemId: 'copper_dagger', qty: 1 }, { itemId: 'feeble_copper_mace', qty: 1 }], gold: 150 };
  const r = simulate(m, base, { detours: [], levers: [] }, ctx);
  const sc = r.timeline.filter(x => x.kind === 'scrap');
  assert.equal(sc.length, 1);
  assert.deepEqual(sc[0].detail, { id: 'feeble_copper_mace', gems: { 'item:feeble_gem': 1 }, gold: 100, for: C('feeble_copper_dagger') });
  assert.equal(r.timeline.find(x => x.kind === 'own' && x.detail.key === C('feeble_copper_dagger')).t, 0);
  // too little gold for the scrap: not made from it
  const r2 = simulate(m, { ...base, gold: 50 }, { detours: [], levers: [] }, ctx);
  assert.ok(!r2.timeline.some(x => x.kind === 'scrap'));
});

const GAME = join(GAME_DATA_DIR, 'game.js.gz');
test('real game script: the Creating section is the catalog\'s 427 entries, and 401 crafts are priced (movement potions from the jar pool, gem upgrades from fight gems)', { skip: realDataMissing() || (existsSync(GAME) ? false : 'no game.js.gz') }, () => {
  const { m, ctx } = realAccount();
  const book = recipeBookFrom(gunzipSync(readFileSync(GAME)).toString('utf8'));
  assert.equal(createEntries(m.items, book.equipment).length, CREATE_TOTAL);
  const L = craftLog(m, book, ctx, logKeyOf);
  assert.equal(L.priced.length + L.unpriced.length, CREATE_TOTAL + 17);
  assert.equal(L.priced.length, 401);
  // a gem upgrade: the piece it upgrades and the gem; the God gem (Chaos Dungeon only) is no pool
  assert.deepEqual(L.priced.find(c => c.id === 'feeble_starfallen_dagger').ways[0].pools, { 'piece:starfallen_dagger': 1, 'item:feeble_gem': 1 });
  assert.ok(L.unpriced.some(c => c.id === 'god_starfallen_dagger'));
  const swift = L.priced.find(c => c.id === 'swift_potion');
  assert.deepEqual(swift && swift.ways[0].pools, { 'made:brew:t3': 1, 'item:jar_of_sweat': 1 });
  assert.deepEqual(swift.ways[0].xp, { brew: 46 });
});

// --- the jars at their published chance (firsts.jarChance; Steven: published figures before the account's counts) ---
import { jarChance, JAR_SKILLS, JAR_PUBLISHED_NOTE } from '../src/core/sim/firsts.js';
import { itemPool } from '../src/core/sim/rates.js';

test('jars: a Vigor or Discover track makes its jar at (tier + 1) in 20 per successful action, whatever was recorded', () => {
  assert.equal(jarChance(0), 0.05); assert.equal(jarChance(5), 0.3); assert.equal(jarChance(10), 0.55);
  const items2 = { ...items, jar_of_sweat: { type: 'misc', tier: 0 }, jar_of_dirt: { type: 'misc', tier: 0 } };
  const ad2 = {
    ...ad,
    vigor: { type: 'gathering', activities: [{ id: 'jumping_jacks', tier: 0, level: 1, successXP: 8 }, { id: 'burpees', tier: 5, level: 50, successXP: 60 }] },
    discover: { type: 'gathering', activities: [{ id: 'rocks', tier: 0, level: 1, successXP: 8 }] },
  };
  const m = createModel({ nodes: [], paths: [], encounters: [], items: items2, xpTable, activitiesData: ad2 });
  const p = { ...player({ vigor: 60, discover: 5 }), collectionsTotal: 2368, collectionsCount: 0 }, st = initState(p, m);
  // a recorded chance far from the published one changes nothing for the jars
  for (const measured of [{}, { skillYields: { vigor: { itemId: 'jar_of_sweat', n: 100, k: 90, p: 0.9, ci: [0.8, 0.95] } } }]) {
    const tr = trackRates(st, p, m, { ad: ad2, levers: {}, measured });
    for (const [id, skill, tier] of [['skill:vigor:t5', 'vigor', 5], ['skill:vigor:t0', 'vigor', 0], ['skill:discover:t0', 'discover', 0]]) {
      const t = tr[id];
      assert.ok(t && t.known, id);
      const want = t.src.successPerHour * (tier + 1) / 20;
      near(t.src.makes[itemPool(JAR_SKILLS[skill])], want, id + ' makes');
      near(t.src.yieldPerHour[JAR_SKILLS[skill]], want, id + ' first jar');
    }
  }
  // the first jar entries are priced with nothing recorded, and the run says where the chance is from
  const r = simulate(m, p, {}, { ad: ad2, levers: {}, measured: {}, goals: { vigor: X(61) }, log: true }, { maxSteps: 3 });
  assert.ok(r.unknown.includes(JAR_PUBLISHED_NOTE));
});
