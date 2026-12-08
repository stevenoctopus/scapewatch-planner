// Combat and spirit potions on the fight tracks (rates.js fightPotionTracks): the plain tracks drink nothing; each
// family's tracks get variants with the potions the account holds or can finish, drawing on the potions' pools at
// (your attacks per hour | spirit charges per hour) ÷ the potion's efficiency-scaled duration.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { initState, toPlayer } from '../src/core/sim/state.js';
import { trackRates, potionPool, potionPoolOf, materialStock, madePool, rawPool, fightPotionChoices, potionFightTrack, ammoSaver } from '../src/core/sim/rates.js';
import { potionDuration } from '../src/core/sim/potions.js';
import { realisticAccount } from './realistic-account.js';

const rel = (a, b) => Math.abs(a - b) / Math.max(1e-300, Math.abs(b));

function account(bank = [], extra = {}) {
  const { m, p: p0, ctx } = realisticAccount();
  const p = { ...p0, bank: [...p0.bank, ...bank], activePotions: {}, ...extra };
  return { m, p, ctx };
}
// the best safe magic fight with potions `potions` in effect and toggle tg (combatFights' rule: the highest score),
// firing ammunition `ammo` (null: none, the plain tracks' fight)
function bestMagic(m, pp, tg, potions, ammo = null) {
  let best = null;
  for (const e of m.encounters) for (const f of m.combat.fightOptions(pp, e.taskId, () => 1, potions, true)) {
    if (f.xpToggle !== tg || !(f.killsPerHour > 0) || !/^magic/.test(f.loadoutId) || (f.ammoId || null) !== ammo) continue;
    if (!best || f.score > best.f.score) best = { f, id: e.taskId };
  }
  return best;
}

test('plain fight tracks drink nothing, whatever the export\'s active potions', () => {
  const { m, p, ctx } = account([], { activePotions: { magic: [{ potionId: 'cosmic_potion_t10', attacksRemaining: 1e6 }] } });
  const st = initState(p, m), pp = toPlayer(st, p);
  st.stock = materialStock(p, ctx, m.items); // as simulate.js starts it
  const r = trackRates(st, p, m, ctx);
  const plain = bestMagic(m, pp, 'strength', {});
  assert.equal(r['combat:magic:strength'].src.taskId, plain.id);
  assert.equal(r['combat:magic:strength'].src.killsPerHour, plain.f.killsPerHour);
  // the active queue is stock: 1e6 attacks ÷ 25 per T10 potion (Alms 1: no Potion Efficiency)
  const alms = (pp.skills.alms && pp.skills.alms.level) || 1;
  assert.ok(rel(st.stock[potionPool('cosmic_potion_t10')], 1e6 / potionDuration('cosmic_potion_t10', alms)) < 1e-12);
});

test('a banked combat potion gives a variant track drawing attacks ÷ duration potions per hour', () => {
  const { m, p, ctx } = account([{ itemId: 'mystic_potion_t2', qty: 50 }, { itemId: 'mystic_potion_t1', qty: 50 }]);
  const st = initState(p, m), pp = toPlayer(st, p);
  st.stock = materialStock(p, ctx, m.items);
  assert.equal(st.stock[potionPool('mystic_potion_t2')], 50);
  const r = trackRates(st, p, m, ctx), fresh = trackRates(st, p, m, ctx, { nocache: true });
  const id = 'combat:magic:strength:pot:magic=mystic_potion_t2';
  const t = r[id];
  assert.ok(t && t.known, Object.keys(r).filter(k => k.startsWith('combat:')).join(' '));
  // the highest tier held only
  assert.equal(Object.keys(r).some(k => k.includes('mystic_potion_t1')), false);
  const b = bestMagic(m, pp, 'strength', { magic: 'mystic_potion_t2' });
  assert.equal(t.src.taskId, b.id);
  assert.equal(t.src.killsPerHour, b.f.killsPerHour);
  assert.ok(t.src.killsPerHour > r['combat:magic:strength'].src.killsPerHour);
  const alms = (pp.skills.alms && pp.skills.alms.level) || 1;
  assert.ok(rel(t.src.uses[potionPool('mystic_potion_t2')], b.f.attacksPerKill * b.f.killsPerHour / potionDuration('mystic_potion_t2', alms)) < 1e-12);
  assert.deepEqual(t.src.potions, { magic: { potion: 'mystic_potion_t2', brewed: false, perHour: t.src.potions.magic.perHour } });
  assert.ok(Math.abs(t.src.potions.magic.perHour - t.src.uses[Object.keys(t.src.uses)[0]]) < 1e-9); // (a held potion: one of its pool per potion)
  // the held missiles' track has the potion variant too: both supplies drawn, each per attack
  const ammo = p.equipmentLoadouts.magic_1.ammo, ta = r['combat:magic:strength:ammo:' + ammo + ':pot:magic=mystic_potion_t2'], ba = bestMagic(m, pp, 'strength', { magic: 'mystic_potion_t2' }, ammo);
  assert.ok(ta && ta.known && st.stock['item:' + ammo] > 0);
  assert.equal(ta.src.killsPerHour, ba.f.killsPerHour);
  assert.ok(rel(ta.src.uses['item:' + ammo], ba.f.attacksPerKill * ba.f.killsPerHour * (1 - ammoSaver(pp, 'missile'))) < 1e-12);
  assert.ok(rel(ta.src.uses[potionPool('mystic_potion_t2')], ba.f.attacksPerKill * ba.f.killsPerHour / potionDuration('mystic_potion_t2', alms)) < 1e-12);
  // a melee potion is no use to the magic tracks; cached and uncached agree
  assert.deepEqual(Object.keys(r).filter(k => k.includes(':pot:')).sort(), Object.keys(fresh).filter(k => k.includes(':pot:')).sort());
  assert.ok(rel(fresh[id].src.uses[potionPool('mystic_potion_t2')], t.src.uses[potionPool('mystic_potion_t2')]) < 1e-12);
});

test('a potion finished as it goes draws its recipe\'s pools and pays the finish XP', () => {
  const { m, p, ctx: c0 } = account();
  const ad = { ...c0.ad };
  ad.brew = { ...ad.brew, activities: [...ad.brew.activities, { id: 'unf_mystic_potion', tier: 0 }] };
  ad.invoke = { ...ad.invoke, activities: [...ad.invoke.activities, { id: 'dim_essence', tier: 0 }] };
  ad.imbue = { ...ad.imbue, activities: [...ad.imbue.activities, { id: 'charged_dim_essence', tier: 0 }] };
  const ctx = { ...c0, ad, recipeBook: { finishing: [{ unfPotionId: 'unf_mystic_potion', rawId: 'dim_essence', procId: 'charged_dim_essence', resultId: 'mystic_potion_t0', style: 'magic', tier: 0, xp: 16 }] } };
  const st = initState(p, m);
  st.stock = { ...st.stock, [madePool('brew', 0)]: 10, [rawPool('invoke', 0)]: 10, [madePool('imbue', 0)]: 10 };
  const choices = fightPotionChoices(st, ctx, m.items, 1, new Set());
  assert.deepEqual(choices.magic, [{ potion: 'mystic_potion_t0', brewed: true, per: { [madePool('brew', 0)]: 1, [rawPool('invoke', 0)]: 1, [madePool('imbue', 0)]: 1 }, xp: { brew: 16 } }]);
  const r = trackRates(st, p, m, ctx);
  const t = r['combat:magic:strength:pot:magic=mystic_potion_t0+brew'];
  assert.ok(t && t.known);
  const n = t.src.uses[madePool('brew', 0)];
  assert.ok(n > 0);
  assert.equal(t.src.uses[rawPool('invoke', 0)], n);
  assert.ok(rel(t.xp.brew, 16 * n) < 1e-12);
});

test('spirit potions: held in their Brew tier\'s product pool; a variant only where Spirit runs short', () => {
  const { m, p, ctx } = account([{ itemId: 'calm_potion', qty: 30 }]);
  const ad = { ...ctx.ad, brew: { ...ctx.ad.brew, activities: [...ctx.ad.brew.activities, { id: 'calm_potion', tier: 2 }] } };
  const c2 = { ...ctx, ad };
  assert.equal(potionPoolOf('calm_potion', c2), madePool('brew', 2));
  assert.equal(potionPoolOf('calm_potion', {}), potionPool('calm_potion'));
  assert.equal(materialStock(p, c2, m.items)[madePool('brew', 2)], 30);
  // Spirit 12 at Focus and Surge 30: attacks drain more than kills restore
  const xpTable = JSON.parse(readFileSync(new URL('./xp-table.json', import.meta.url)));
  const lv = l => ({ level: l, xp: xpTable.xpForLevel[l] });
  const q = { ...p, maxSpirit: 12, spiritPoints: 12, skills: { ...p.skills, focus: lv(30), surge: lv(30) } };
  const st = initState(q, m), pp = toPlayer(st, q);
  st.stock = materialStock(q, c2, m.items);
  const r = trackRates(st, q, m, c2);
  let seen = 0;
  for (const tg of ['accuracy', 'strength']) {
    const t = r['combat:magic:' + tg + ':pot:spirit=calm_potion'];
    const b = bestMagic(m, pp, tg, { spirit: 'calm_potion' });
    if (!t) continue; // no better than the plain fight: left out
    seen++;
    const alms = (pp.skills.alms && pp.skills.alms.level) || 1;
    assert.equal(t.src.taskId, b.id);
    assert.ok(b.f.spiritChargesPerKill > 0);
    assert.ok(rel(t.src.uses[madePool('brew', 2)], b.f.killsPerHour * b.f.spiritChargesPerKill / potionDuration('calm_potion', alms)) < 1e-12);
  }
  assert.ok(seen > 0, 'a spirit variant');
});

test('a defend potion runs down with the monster\'s attacks on you (Steven: "being attacked uses defend potion charges")', () => {
  const { m, p } = account();
  const pp = toPlayer(initState(p, m), p);
  const b = bestMagic(m, pp, 'strength', { defensive: 'shell_potion_t2' });
  // the monster's attacks per kill: time to kill ÷ its attack interval
  assert.ok(b.f.mobAttacksPerKill > 0 && rel(b.f.mobAttacksPerKill, b.f.ttk / Math.max(0.5, b.f.mob.interval)) < 1e-12);
  const pl = potionPool('shell_potion_t2'), set = { opts: { defensive: { potion: 'shell_potion_t2', brewed: false, per: { [pl]: 1 }, xp: {} } } };
  const t = potionFightTrack(b.f, b.id, 0, m, set, 1);
  assert.ok(rel(t.src.uses[pl], b.f.mobAttacksPerKill * b.f.killsPerHour / potionDuration('shell_potion_t2', 1)) < 1e-12);
  // a style potion still runs down with your own attacks
  const mset = { opts: { magic: { potion: 'mystic_potion_t2', brewed: false, per: { [potionPool('mystic_potion_t2')]: 1 }, xp: {} } } };
  const tm = potionFightTrack(b.f, b.id, 0, m, mset, 1);
  assert.ok(rel(tm.src.uses[potionPool('mystic_potion_t2')], b.f.attacksPerKill * b.f.killsPerHour / potionDuration('mystic_potion_t2', 1)) < 1e-12);
});
