// Task 7d: combat tracks per style family AND XP toggle (D1), and on-demand fight tracks for monster rares (D2,
// Ruling Z). A fight pays XP to the toggle's chosen skill (accuracy: strike / sight / focus; strength: heft / draw /
// surge), Life, the secondary (accuracy: Dodge; strength: Defend), Spirit and Slay (combat.js fight).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, fightTrack, materialStock, ammoSaver } from '../src/core/sim/rates.js';
import { dropRates, pricedLogKeys } from '../src/core/sim/drops.js';
import { simulate } from '../src/core/sim/simulate.js';
import { luckChanceFor } from '../src/core/rules.js';
import { realisticAccount } from './realistic-account.js';

const cfx = JSON.parse(readFileSync(new URL('./fixture-combat.json', import.meta.url)));
const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
const X = l => xpTable.xpForLevel[l];
const rel = (a, b) => Math.abs(a - b) / Math.abs(b);
const empty = { detours: [], levers: [] };

// the realistic account with a melee and a range loadout next to its magic one
function threeStyles() {
  const extraItems = {
    test_club: { slot: 'mainhand', crushAttack: 12, meleeStrength: 10, attackSpeed: 3, attackStyle: 'crush' },
    test_bow: { slot: 'mainhand', rangeAttack: 12, rangeStrength: 8, attackSpeed: 3, attackStyle: 'range' }, test_arrow: { slot: 'ammo', ammoType: 'arrow', rangeStrength: 1 },
  };
  const { m, p: p0, ctx } = realisticAccount({ extraItems });
  const { ammo, mainhand, ...armour } = p0.equipmentLoadouts.magic_1;
  const p = { ...p0, equipmentLoadouts: { ...p0.equipmentLoadouts, melee_1: { ...armour, mainhand: 'test_club' }, range_1: { ...armour, mainhand: 'test_bow', ammo: 'test_arrow' } }, bank: [...p0.bank, { itemId: 'test_arrow', qty: 50000 }] };
  return { m, p, ctx };
}
const CHOSEN = { melee: { accuracy: 'strike', strength: 'heft' }, range: { accuracy: 'sight', strength: 'draw' }, magic: { accuracy: 'focus', strength: 'surge' } };
const LOADOUT = { melee: 'melee_1', range: 'range_1', magic: 'magic_1' };

test('six combat tracks, one per style family and XP toggle, each paying its chosen skill and secondary', () => {
  const { m, p, ctx } = threeStyles();
  const st = initState(p, m), pp = toPlayer(st, p);
  // (no stock in the state: no ammunition to supply, so only the plain tracks, which fire none)
  const r = trackRates(st, p, m, ctx);
  const ids = Object.keys(r).filter(k => k.startsWith('combat:'));
  assert.deepEqual(ids, ['combat:melee:accuracy', 'combat:melee:strength', 'combat:range:accuracy', 'combat:range:strength', 'combat:magic:accuracy', 'combat:magic:strength']);
  const c = luckChanceFor(pp, 0, true, 'slay', m.items);
  for (const fam of ['melee', 'range', 'magic']) {
    for (const tg of ['accuracy', 'strength']) {
      const t = r['combat:' + fam + ':' + tg], chosen = CHOSEN[fam][tg], secondary = tg === 'accuracy' ? 'dodge' : 'defend';
      assert.equal(t.known, true, fam + ' ' + tg + ' ' + t.missing);
      assert.deepEqual(Object.keys(t.xp).sort(), [chosen, 'life', secondary, 'spirit', 'slay'].sort(), fam + ' ' + tg);
      // the best fight for this family and toggle over the monsters Slay 10 allows: that monster's fight with this
      // loadout and toggle, the highest total XP per hour
      let best = null;
      for (const e of m.encounters) {
        const f = m.combat.fight(pp, e.taskId, { loadoutId: LOADOUT[fam], xpToggle: tg, potions: {}, noAmmo: true }); // the plain track drinks nothing and fires nothing
        if (!f || !f.safe) continue;
        const score = Object.values(f.xpPerKill).reduce((a, v) => a + v, 0) * f.killsPerHour;
        if (!best || score > best.score) best = { f, score, id: e.taskId };
      }
      assert.equal(t.src.taskId, best.id);
      const f = best.f;
      assert.ok(rel(t.src.killsPerHour, f.killsPerHour) < 1e-12);
      for (const [s, x] of Object.entries(f.xpPerKill)) assert.ok(rel(t.xp[s], x * f.killsPerHour * (s === 'slay' || s === chosen ? 1 + c : 1)) < 1e-12, s);
      assert.ok(rel(t.luckXp, c * 2 * (f.xpPerKill.slay + f.xpPerKill[chosen]) * f.killsPerHour) < 1e-12);
    }
  }
  // the uncached path agrees
  assert.deepStrictEqual(trackRates(st, p, m, { ...ctx }, { nocache: true }), r);
});

test('ammoSaver: 5% per Alms level of the row reached, 10% per Enchanted Feather or Shard, 75% at most', () => {
  const at = (alms, unlocks) => ({ skills: { alms: { level: alms } }, unlocks });
  assert.equal(ammoSaver(at(4), 'arrow'), 0);
  assert.equal(ammoSaver(at(5), 'arrow'), 0.05);
  assert.equal(ammoSaver(at(9), 'missile'), 0);
  assert.equal(ammoSaver(at(31), 'missile'), 0.1); // levels 10 and 20
  assert.equal(ammoSaver(at(31), 'arrow'), 0.1); // levels 5 and 15
  assert.ok(Math.abs(ammoSaver(at(85), 'missile') - 0.25) < 1e-15 && Math.abs(ammoSaver(at(80), 'arrow') - 0.25) < 1e-15);
  // the items of the other row do not count; five of the row's own and every level is the cap
  const five = n => Object.fromEntries([1, 2, 3, 4, 5].map(i => [n + '_' + i, true]));
  assert.ok(Math.abs(ammoSaver(at(1, { feathers: { enchanted_feather_1: true }, shards: five('enchanted_shard') }), 'arrow') - 0.1) < 1e-15);
  assert.ok(Math.abs(ammoSaver(at(1, { shards: five('enchanted_shard') }), 'missile') - 0.5) < 1e-15);
  assert.equal(ammoSaver(at(120, { shards: five('enchanted_shard') }), 'missile'), 0.75);
  assert.equal(ammoSaver(at(120), 'whetstone'), 0);
  assert.equal(ammoSaver(null, 'arrow'), 0);
});

for (const [name, alms, unlocks] of [['no saver', 1, {}], ['Alms 31 and an Enchanted Shard', 31, { shards: { enchanted_shard_1: true } }]]) test('held ammunition (' + name + '): a track per kind that fires it, drawing on its stack per attack less the saver; the plain track fires none', () => {
  const T = threeStyles(), m = T.m, ctx = T.ctx;
  const p = { ...T.p, skills: { ...T.p.skills, alms: { level: alms, xp: X(alms) || 0 } }, unlocks: { ...(T.p.unlocks || {}), ...unlocks } };
  const st = { ...initState(p, m), stock: materialStock(p, ctx, m.items) }, pp = toPlayer(st, p);
  assert.equal(st.stock['item:test_arrow'], 50000);
  const r = trackRates(st, p, m, ctx);
  const c = luckChanceFor(pp, 0, true, 'slay', m.items);
  const save = { range: alms >= 15 ? 0.1 : 0, magic: alms >= 20 ? 0.2 : 0 };
  assert.deepEqual([ammoSaver(pp, 'arrow'), ammoSaver(pp, 'missile')].map(v => +v.toFixed(12)), [save.range, save.magic]);
  for (const [fam, ammo] of [['range', 'test_arrow'], ['magic', p.equipmentLoadouts.magic_1.ammo]]) {
    for (const tg of ['accuracy', 'strength']) {
      const t = r['combat:' + fam + ':' + tg + ':ammo:' + ammo], plain = r['combat:' + fam + ':' + tg], chosen = CHOSEN[fam][tg];
      assert.equal(t.known, true, fam + ' ' + tg);
      let best = null;
      for (const e of m.encounters) {
        const f = m.combat.fight(pp, e.taskId, { loadoutId: LOADOUT[fam], xpToggle: tg, potions: {} });
        if (!f || !f.safe) continue;
        const score = Object.values(f.xpPerKill).reduce((a, v) => a + v, 0) * f.killsPerHour;
        if (!best || score > best.score) best = { f, score, id: e.taskId };
      }
      const f = best.f;
      assert.equal(f.ammoId, ammo);
      assert.equal(t.src.taskId, best.id);
      assert.ok(rel(t.src.killsPerHour, f.killsPerHour) < 1e-12);
      assert.ok(rel(t.xp[chosen], f.xpPerKill[chosen] * f.killsPerHour * (1 + c)) < 1e-12);
      // one arrow or missile per attack unless the saver spares it, from the held stack
      assert.deepEqual(Object.keys(t.src.uses), ['item:' + ammo]);
      assert.ok(rel(t.src.uses['item:' + ammo], f.attacksPerKill * f.killsPerHour * (1 - save[fam])) < 1e-12);
      assert.ok(rel(t.src.ammo.perHour, f.attacksPerKill * f.killsPerHour) < 1e-12);
      assert.deepEqual(t.src.ammo, { id: ammo, made: false, perHour: t.src.ammo.perHour, use: 1 - save[fam] });
      // the plain track is the fight with the slot empty: slower, and it draws on nothing
      assert.ok(plain.known && plain.src.score < t.src.score && !plain.src.uses);
    }
  }
  assert.deepStrictEqual(trackRates(st, p, m, { ...ctx }, { nocache: true }), r);
});

test('the split can train both skills of a family: a goal on Strike and one on Heft both finish', () => {
  const { m, p, ctx } = threeStyles();
  const goals = { strike: X(p.skills.strike.level + 5), heft: X(p.skills.heft.level + 5), dodge: X(p.skills.dodge.level + 3), defend: X(p.skills.defend.level + 3) };
  const r = simulate(m, p, empty, { ...ctx, goals });
  assert.ok(r.finishHours > 0, JSON.stringify(r.blocking));
  for (const s of Object.keys(goals)) assert.ok(r.timeline.some(e => e.kind === 'goal' && e.detail.skill === s), s);
});

// The combat fixture plus a big slime: twice the slime's life, so more XP per hour (both toggles' best fight) but
// fewer kills per hour. The slime's rare then drops on no combat track, only on 'fight:feeble_acid_slime'.
const A = 'feeble_acid_slime';
function bigSlime(slayRequired) {
  const slime = cfx.mobTypes[A];
  const mobTypes = { ...cfx.mobTypes, big_slime: { ...slime, life: slime.life * 2 } };
  const encounters = [...cfx.encounters.map(e => (e.taskId === A && slayRequired ? { ...e, slayRequired } : e)), { ...cfx.encounters[0], taskId: 'big_slime', name: 'Big slime', mobs: [{ mobType: 'big_slime' }], rareDrops: [] }];
  const m = createModel({ nodes: [], paths: [], encounters, mobTypes, items: cfx.items, xpTable });
  // (Surge 12: the big slime is then the best fight with no ammunition too, which is what the plain tracks fight)
  const skills = Object.fromEntries(Object.entries({ ...cfx.player.skills, slay: { level: 10 }, surge: { level: 12 } }).map(([s, v]) => [s, { level: v.level, xp: X(v.level) || 0 }]));
  const pets = Object.fromEntries([...Object.keys(skills), 'allSkills'].map(s => [s, { normal: 1, shiny: 1 }]));
  // (no missiles held: these tests are about which monster is fought, not about ammunition)
  const p = { ...cfx.player, skills, pets, bank: cfx.player.bank.filter(b => b.itemId !== 'dim_missile') };
  return { m, p, ctx: { ad: {}, levers: {}, measured: {} } };
}
const GEM = 'log:' + A + ':feeble_gem';

test("fight:<taskId>: the monster's fight with the most kills per hour, from any loadout and toggle", () => {
  const { m, p, ctx } = bigSlime();
  const st = initState(p, m), pp = toPlayer(st, p);
  const r = trackRates(st, p, m, ctx);
  for (const tg of ['accuracy', 'strength']) assert.equal(r['combat:magic:' + tg].src.taskId, 'big_slime');
  const t = fightTrack(st, p, m, ctx, A);
  assert.equal(t.known, true);
  const opts = m.combat.fightOptions(pp, A, undefined, {}, true).filter(f => !f.ammoId); // no potion, no ammunition: farm detours fight plain
  const most = Math.max(...opts.map(f => f.killsPerHour));
  assert.equal(t.src.kind, 'fight');
  assert.equal(t.src.taskId, A);
  assert.equal(t.src.killsPerHour, most);
  assert.equal(t.src.rollsPerKill, 1 + 2 * opts[0].corrupt);
  assert.ok(most > r['combat:magic:strength'].src.killsPerHour);
  // the same object from the cache, equal to a fresh one
  assert.equal(fightTrack(st, p, m, ctx, A), t);
  assert.deepStrictEqual(fightTrack(st, p, m, ctx, A, { nocache: true }), t);
  // the gem: on that track only
  for (const id of Object.keys(r)) if (r[id].known) assert.ok(!dropRates(st, p, m, { [id]: 1 }, r).some(d => d.key === GEM), id);
  const d = dropRates(st, p, m, { ['fight:' + A]: 1 }, { ['fight:' + A]: t }).find(x => x.key === GEM);
  assert.ok(rel(d.perHour, most * t.src.rollsPerKill / 500) < 1e-12);
  // Slay gate, and monsters that aren't slay tasks
  const g = bigSlime(20);
  assert.deepEqual(fightTrack(initState(g.p, g.m), g.p, g.m, g.ctx, A), { known: false, missing: 'fight:' + A + ': needs Slay 20' });
  assert.equal(fightTrack(st, p, m, ctx, 'nope').known, false);
});

// Task 7e (Ruling AA; this was the 7d auto-farm test): the fight track is a candidate of the time split, so the rare
// is a requirement served next to the XP goal from t = 0, not farmed after it.
test("a monster rare no family's best fight drops gets a share of the split on 'fight:<taskId>', owned at Λ = 1 (its expected arrival)", () => {
  const { m, p, ctx } = bigSlime();
  assert.deepEqual(pricedLogKeys(m, initState(p, m)), [GEM]);
  const goals = { surge: X(20) }; // enough Surge XP that the fight alone doesn't cover it
  const splits = [];
  // other tracks that fight the slime (a family's best fight once Spirit drains: max Spirit = the Spirit level) roll its
  // rare too, at their own kills per hour
  const others = [];
  const r = simulate(m, p, empty, { ...ctx, goals, log: true }, { onSplit: (t, sh, pr, inf) => {
    splits.push([t, sh]);
    let o = 0;
    for (const k in sh) { const s = inf.tracks[k] && inf.tracks[k].src; if (k !== 'fight:' + A && sh[k] > 0 && s && s.taskId === A) o += sh[k] * s.killsPerHour * s.rollsPerKill / 500; }
    others.push(o);
  } });
  assert.ok(!r.blocking.some(b => b.startsWith('log ')), JSON.stringify(r.blocking));
  assert.ok(!r.timeline.some(e => e.kind === 'detour'), 'no auto-farm');
  // the first split shares the time between the slime's fight and an XP track
  const [t0, sh0] = splits[0];
  assert.equal(t0, 0);
  assert.ok(sh0['fight:' + A] > 0 && Object.keys(sh0).some(id => id !== 'fight:' + A && sh0[id] > 0), JSON.stringify(sh0));
  const own = r.timeline.find(e => e.kind === 'own' && e.detail.key === GEM);
  assert.ok(own && r.partialFinishHours === own.t);
  // the reference: Λ = Σ over the splits (share of the fight × its drops per hour at that split's levels × hours) reaches
  // 1 (the rare's expected arrival, Ruling AR; ln 2 before) at the own time; the levels move at the timeline's level events, each one a new split
  const lv = Object.fromEntries(Object.entries(p.skills).map(([s, v]) => [s, v.level]));
  const levels = r.timeline.filter(e => e.kind === 'level');
  const rate = () => {
    const q = { ...p, skills: Object.fromEntries(Object.entries(lv).map(([s, l]) => [s, { level: l, xp: X(l) || 0 }])) };
    const tr = fightTrack(initState(q, m), q, m, ctx, A, { nocache: true });
    return tr.src.killsPerHour * tr.src.rollsPerKill / 500;
  };
  let lam = 0, li = 0;
  splits.forEach(([t, sh], i) => {
    if (t >= own.t) return;
    while (li < levels.length && levels[li].t <= t) { lv[levels[li].detail.skill] = levels[li].detail.level; li++; }
    const t1 = Math.min(i + 1 < splits.length ? splits[i + 1][0] : Infinity, own.t);
    lam += ((sh['fight:' + A] || 0) * rate() + others[i]) * (t1 - t);
  });
  assert.ok(Math.abs(lam - 1) < 1e-9, lam + ' vs 1');
});

test('a monster rare above your Slay level: unreachable with the reason; a train detour on Slay reaches it', () => {
  const { m, p, ctx } = bigSlime(12);
  const goals = { surge: X(14) };
  const r = simulate(m, p, empty, { ...ctx, goals, log: true });
  const n = 'log ' + GEM + ': no known track drops it (fight:' + A + ': needs Slay 12)';
  assert.ok(r.blocking.includes(n) && r.excluded.includes(n), JSON.stringify(r.blocking));
  assert.ok(r.partialFinishHours > 0);
  const pol = { detours: [{ id: 't', kind: 'train', target: 'slay', level: 12, at: 0 }], levers: [] };
  const r2 = simulate(m, p, pol, { ...ctx, goals, log: true });
  assert.ok(!r2.blocking.some(b => b.startsWith('log ')), JSON.stringify(r2.blocking));
  assert.ok(r2.timeline.some(e => e.kind === 'own' && e.detail.key === GEM));
  assert.equal(r2.partialFinishHours, r2.timeline.find(e => e.kind === 'own' && e.detail.key === GEM).t);
});
