// Gear upgrades (src/core/sim/gear.js, simulate.js): the loadouts built from owned gear hold a best set for every
// monster, and gear gained during a run is worn from then on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModel } from '../src/core/model.js';
import { STYLE_MAP } from '../src/core/combat.js';
import { gearLoadouts, gearPlayer, ownedEquipment } from '../src/core/sim/gear.js';
import { initState } from '../src/core/sim/state.js';
import { fightTrack } from '../src/core/sim/rates.js';
import { simulate } from '../src/core/sim/simulate.js';

const R = f => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const DEF = ['stabDefense', 'slashDefense', 'crushDefense', 'rangeDefense', 'magicDefense'];

// a seeded generator (mulberry32), so the random gear is the same on every run
function rng(seed) { return () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

function randomGear(seed) {
  const r = rng(seed), n = k => Math.floor(r() * k), items = {}, owned = {};
  const stats = () => { const o = {}; for (const k of ['stabAttack', 'slashAttack', 'rangeAttack', 'magicAttack', 'meleeStrength', 'rangeStrength', 'magicStrength', ...DEF]) if (r() < 0.6) o[k] = n(12) - 2; return o; };
  const add = (id, it, q = 1) => { items[id] = { type: 'equipment', ...it }; owned[id] = q; };
  // weapons: two stab speeds, a two-handed slash, a bow and a staff
  add('w_stab_a', { slot: 'mainhand', attackStyle: 'stab', attackSpeed: 2.4, ...stats() });
  add('w_stab_b', { slot: 'mainhand', attackStyle: 'stab', attackSpeed: 2.4, ...stats() });
  add('w_stab_c', { slot: 'mainhand', attackStyle: 'stab', attackSpeed: 3, ...stats() });
  add('w_slash', { slot: 'mainhand', attackStyle: 'slash', attackSpeed: 3, twoHanded: true, ...stats() });
  add('w_bow', { slot: 'mainhand', attackStyle: 'range', attackSpeed: 3, ...stats() });
  add('w_staff', { slot: 'mainhand', attackStyle: 'magic', attackSpeed: 3, ...stats() });
  add('arrow_a', { slot: 'ammo', ammoType: 'arrow', ...stats() }, 50);
  add('arrow_b', { slot: 'ammo', ammoType: 'arrow', ...stats() }, 5000);
  add('missile', { slot: 'ammo', ammoType: 'missile', ...stats() }, 100);
  add('whet', { slot: 'ammo', meleeOnly: true, ...stats() });
  for (const s of ['head', 'body', 'offhand', 'ring1']) for (let i = 0; i < 3; i++) add(s + i, { slot: s, ...stats() });
  return { items, owned };
}

// every way to wear the owned items (a weapon, then each slot empty or one of its items; ammo as gearLoadouts allows)
function* allSets(items, owned) {
  const ids = Object.keys(owned), of = s => ids.filter(id => items[id].slot === s);
  for (const w of of('mainhand')) {
    const sm = STYLE_MAP[items[w].attackStyle];
    const ammo = [null, ...of('ammo').filter(a => (sm.ammo ? items[a].ammoType === sm.ammo : items[a].meleeOnly))];
    const slots = ['head', 'body', 'ring1', ...(items[w].twoHanded ? [] : ['offhand'])];
    const rec = function* (i, set) {
      if (i === slots.length) { yield set; return; }
      for (const id of [null, ...of(slots[i])]) yield* rec(i + 1, { ...set, [slots[i]]: id });
    };
    for (const a of ammo) yield* rec(0, { mainhand: w, ammo: a });
  }
}
// combat.loadoutProfile's numbers for a set, against defence style dk, plus the ammunition it fires ('' none; null: melee)
function profile(items, owned, set, dk) {
  const w = items[set.mainhand], sm = STYLE_MAP[w.attackStyle];
  const sum = k => Object.values(set).reduce((a, id) => a + ((id && items[id][k]) || 0), 0);
  return { style: w.attackStyle, speed: w.attackSpeed, ammo: sm.ammo ? set.ammo || '' : null, v: [sum(sm.accBonus), sum(sm.strBonus), sum(dk)],
    bare: [sm.accBonus, sm.strBonus, dk].map(k => sum(k) - ((sm.ammo && set.ammo && items[set.ammo][k]) || 0)) };
}

test('gearLoadouts: every way to wear the owned gear is matched or beaten by a built set (same weapon kind)', () => {
  for (let seed = 1; seed <= 6; seed++) {
    const { items, owned } = randomGear(seed);
    const built = Object.values(gearLoadouts(items, owned, STYLE_MAP).loadouts);
    for (const dk of DEF) {
      const bp = built.map(s => profile(items, owned, s, dk));
      for (const set of allSets(items, owned)) {
        const a = profile(items, owned, set, dk);
        const ok = bp.some(b => b.style === a.style && b.speed === a.speed && !!items[set.mainhand].twoHanded === !!items[built[bp.indexOf(b)].mainhand].twoHanded
          && (a.ammo === '' ? b.bare : b.v).every((x, i) => x >= a.v[i])
          // ammunition is the plan's supply: a set is matched by one that fires the same kind; a set with the slot
          // empty by one with it empty or by any firing set fought with its slot empty (rates.js fightBoard), whose
          // other items must then match it alone
          && (a.ammo ? b.ammo === a.ammo : true));
        assert.ok(ok, 'seed ' + seed + ' ' + dk + ': no built set at least as good as ' + JSON.stringify(set));
      }
    }
  }
});

test('gearLoadouts: sets follow the slot rules (two-handed: no offhand; ammo of the weapon\'s type; whetstones in melee)', () => {
  const { items, owned } = randomGear(7);
  for (const set of Object.values(gearLoadouts(items, owned, STYLE_MAP).loadouts)) {
    const w = items[set.mainhand], sm = STYLE_MAP[w.attackStyle];
    if (w.twoHanded) assert.equal(set.offhand, null);
    if (set.ammo) assert.ok(sm.ammo ? items[set.ammo].ammoType === sm.ammo : items[set.ammo].meleeOnly);
    for (const [s, id] of Object.entries(set)) if (id) assert.equal(items[id].slot, s);
  }
});

// A monster the fixture's magic set can't fight safely (no food; it hits often for little, so a kill costs more HP
// than the safety margin) and a robe that makes it safe (its defence makes the monster miss).
function deadly() {
  const f = R('./fixture-combat.json'), xpTable = R('./xp-table.json');
  const mob = { ...f.mobTypes.feeble_acid_slime, slayLevel: 1, life: 40, heft: 1, meleeStrength: 0, strike: 40, slashAttack: 100, attackSpeed: 1 };
  const items = { ...f.items, warded_robe: { type: 'equipment', slot: 'body', slashDefense: 4000, stabDefense: 4000, crushDefense: 4000 } };
  const encounters = [
    { taskId: 'brute', name: 'Brute', nodeId: 'brute', mobs: [{ mobType: 'brute' }], rareDrops: [], lootTable: [] },
    { taskId: 'slime', name: 'Slime', nodeId: 'slime', mobs: [{ mobType: 'slime' }], rareDrops: [{ itemId: 'warded_robe', oneInChance: 5 }], lootTable: [] },
  ];
  const m = createModel({ nodes: [], paths: [], encounters, mobTypes: { brute: mob, slime: f.mobTypes.feeble_acid_slime }, items, xpTable });
  const bank = f.player.bank.filter(b => !(items[b.itemId] && items[b.itemId].healHP));
  // the fixture's levels, with the XP they take (the simulator reads levels off XP)
  const skills = Object.fromEntries(Object.entries(f.player.skills).map(([s, v]) => [s, { level: v.level, xp: xpTable.xpForLevel[v.level] || 0 }]));
  return { m, p: { ...f.player, skills, bank, collectionsTotal: 10, collectionsCount: 0 }, xpTable };
}

test('gear gained makes an unsafe monster fightable (fightTrack on the base player with the gear)', () => {
  const { m, p } = deadly();
  const st = initState(p, m);
  const before = fightTrack(st, gearPlayer(p, m.items, STYLE_MAP, {}).player, m, {}, 'brute');
  assert.equal(before.known, false);
  const after = fightTrack(st, gearPlayer(p, m.items, STYLE_MAP, { warded_robe: 1 }).player, m, {}, 'brute');
  assert.equal(after.known, true);
  assert.ok(after.src.killsPerHour > 0);
});

test('ownedEquipment counts the bank, the loadouts once, and the gear gained', () => {
  const { m, p } = deadly();
  const o = ownedEquipment(p, m.items, { warded_robe: 1 });
  assert.equal(o.warded_robe, 1);
  assert.equal(o.dim_staff >= 1, true);
  assert.equal(o.shrimp, undefined);
});

test('simulate: a gear drop owned in the run is worn from then on (a gear event, then the monster it unlocks is fought)', () => {
  const { m, p } = deadly();
  const goals = { slay: 1e9 }; // anything that keeps the run going while the log fills
  const r = simulate(m, p, {}, { goals, log: true }, { maxSteps: 400 });
  const own = r.timeline.find(e => e.kind === 'own' && e.detail.key.endsWith(':warded_robe'));
  const gear = r.timeline.find(e => e.kind === 'gear');
  assert.ok(own, 'the robe is dropped');
  assert.ok(gear, 'a gear event');
  assert.deepEqual(gear.detail.items, ['warded_robe']);
  assert.equal(gear.t, own.t);
  assert.ok(!r.blocking.some(b => /brute.*no safe fight/.test(b)), 'the brute is no longer blocked: ' + r.blocking.join(' | '));
  const off = simulate(m, p, {}, { goals, log: true }, { maxSteps: 400, noGear: true });
  assert.ok(!off.timeline.some(e => e.kind === 'gear'));
});

test('gearLoadouts: a ranged or magic weapon gets sets per ammunition the plan can supply (owned or named), or sets with none when there is no kind', () => {
  const { items, owned } = randomGear(3);
  const kinds = l => [...new Set(Object.values(l.loadouts).filter(s => STYLE_MAP[items[s.mainhand].attackStyle].ammo).map(s => items[s.mainhand].attackStyle + ':' + (s.ammo || '')))].sort();
  assert.deepEqual(kinds(gearLoadouts(items, owned, STYLE_MAP)), ['magic:missile', 'range:arrow_a', 'range:arrow_b']);
  // ammunition that can be made but is not held (named), and held ammunition left out (not named)
  items.missile2 = { type: 'equipment', slot: 'ammo', ammoType: 'missile', magicStrength: 9 };
  assert.deepEqual(kinds(gearLoadouts(items, owned, STYLE_MAP, ['missile2', 'arrow_b'])), ['magic:missile2', 'range:arrow_b']);
  // no kind to fire: the sets with the slot empty
  assert.deepEqual(kinds(gearLoadouts(items, owned, STYLE_MAP, [])), ['magic:', 'range:']);
});
