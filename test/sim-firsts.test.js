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
import { CREATE_TOTAL } from '../src/core/sim/firsts.js';
import { realAccount, realDataMissing } from './real-account.js';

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
  assert.deepEqual(F.unpriced.map(e => e.id).sort(), ['gold', 'life_soup_t0']);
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
