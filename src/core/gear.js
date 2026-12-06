// Gear setups and per-monster auto-loadouts.
//
// For each combat family (melee / range / magic) it builds, around every weapon you own, the best set from your
// bank (items are shared between loadouts in this game, so each loadout may use any owned item). Sets are scored
// against the monsters your Slay master gives you (weighted by how often they come up), by the training value of a
// kill per second: XP into each skill weighted by how long that skill still has to go; unsafe fights count 0.
// The best distinct sets fill the family's loadout slots, then each monster gets its best loadout + XP toggle.

const SLOTS = ['head', 'cape', 'neck', 'ammo', 'mainhand', 'body', 'offhand', 'hands', 'belt', 'ring1', 'legs', 'ring2', 'special'];
const FAMILIES = { melee: ['stab', 'slash', 'crush'], range: ['range', 'crossbow'], magic: ['magic', 'wand'] };
const AMMO = { range: 'arrow', crossbow: 'arrow', magic: 'missile', wand: 'missile' };
const famOfStyle = s => Object.keys(FAMILIES).find(f => FAMILIES[f].includes(s)) || null;

export function createGearPlanner({ items, combat }) {
  function owned(p, extra) {
    const ids = new Set(extra || []);
    for (const b of p.bank || []) if (b && b.qty > 0 && items[b.itemId] && items[b.itemId].slot) ids.add(b.itemId);
    for (const lo of Object.values(p.equipmentLoadouts || {})) for (const id of Object.values(lo || {})) if (id && items[id]) ids.add(id);
    return [...ids];
  }
  const fitsSlot = (it, slot) => it.slot === slot || (/^ring/.test(slot) && it.slot === 'ring');

  /** score(p, set, loadoutId, targets[{taskId, w}], weightOf) → training value per second over the targets */
  // hpCost: value of 1 HP of damage taken (the food it costs to heal); also breaks ties in favour of armour.
  let hpCost = 1e-7, itemValue = () => 0, taskKills = 60;
  // Ammo: a loadout that fires ammo only counts if you hold enough for a whole task, and each shot costs the ammo's
  // value (what it takes to craft).
  const ammoOk = (p, ammoId, f) => {
    if (!ammoId || !f.hasAmmo) return false;
    const shots = f.ttk / Math.max(0.5, f.player.interval) * taskKills;
    return qtyOf(p, ammoId) >= shots;
  };
  const ammoCostPerKill = (ammoId, f) => (ammoId ? itemValue(ammoId) * f.ttk / Math.max(0.5, f.player.interval) : 0);
  function score(p, set, lid, targets, weightOf) {
    const p2 = { ...p, equipmentLoadouts: { ...p.equipmentLoadouts, [lid]: set } };
    let s = 0, any = false;
    for (const t of targets) {
      let best = -Infinity;
      for (const xpToggle of ['strength', 'accuracy']) {
        let f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle });
        if (!f || !f.safe || !isFinite(f.secPerKill)) continue;
        let ammo = needsAmmo(set) ? set.ammo : null;
        if (ammo && !ammoOk(p, ammo, f)) { f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle, noAmmo: true }); ammo = null; if (!f || !f.safe) continue; }
        const v = (Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * weightOf(sk), 0) - hpCost * f.dmgPerKill - ammoCostPerKill(ammo, f)) / f.secPerKill;
        if (v > best) best = v;
      }
      if (best > -Infinity) { s += t.w * best; any = true; }
    }
    // weapons are compared with each other, so a set can be best even when food costs more than its XP is worth
    return any ? s : -Infinity;
  }

  /** Best set for one weapon in a given loadout id (coordinate ascent over the other slots). */
  function buildSet(p, lid, weapon, pool, targets, weightOf) {
    const w = items[weapon];
    // start from the loadout that already holds this weapon (if any), so equal options keep what you have
    const home = Object.values(p.equipmentLoadouts || {}).find(lo => lo && lo.mainhand === weapon) || {};
    const set = Object.fromEntries(SLOTS.map(s => [s, home[s] || null]));
    set.mainhand = weapon;
    const ammoType = AMMO[w.attackStyle];
    const cand = slot => [null, ...pool.filter(id => {
      const it = items[id];
      if (!fitsSlot(it, slot)) return false;
      if (slot === 'ammo') return ammoType && it.ammoType === ammoType;
      if (slot === 'offhand' && w.twoHanded) return false;
      return slot !== 'mainhand';
    })];
    // start from the strongest item per slot by a quick stat sum, then improve slot by slot
    for (let pass = 0; pass < 2; pass++) {
      for (const slot of SLOTS) {
        if (slot === 'mainhand') continue;
        let bestId = set[slot], bestS = score(p, set, lid, targets, weightOf);
        for (const id of cand(slot)) {
          if (id === set[slot]) continue;
          if (slot === 'ring2' && id && id === set.ring1 && !(qtyOf(p, id) > 1)) continue;
          const sc = score(p, { ...set, [slot]: id }, lid, targets, weightOf);
          if (sc > bestS + 1e-12) { bestS = sc; bestId = id; }
        }
        set[slot] = bestId;
      }
    }
    return { set, score: score(p, set, lid, targets, weightOf) };
  }
  const needsAmmo = set => { const w = set && items[set.mainhand]; return !!(w && AMMO[w.attackStyle]); };
  const qtyOf = (p, id) => (p.bank || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || 0), 0);

  /**
   * targets: [{ taskId, w }] monsters you'll fight and how often; weightOf(skill) → value of 1 XP (e.g. 1 / XP per hour).
   * Returns { loadouts: { lid: { set, score, weapon } }, changes: [{ lid, slot, from, to }], auto: { taskId: { loadoutStyle, xpToggle } }, autoChanges }
   */
  function plan(p, targets, weightOf, opts = {}) {
    hpCost = opts.hpCost || 1e-7;
    itemValue = opts.itemValue || (() => 0);
    taskKills = opts.taskKills || 60;
    const pool = owned(p, opts.extra);
    const loadouts = {};
    for (const fam of Object.keys(FAMILIES)) {
      const lids = Object.keys(p.equipmentLoadouts || {}).filter(l => l.startsWith(fam + '_')).sort();
      if (!lids.length) continue;
      const weapons = pool.filter(id => items[id].slot === 'mainhand' && famOfStyle(items[id].attackStyle) === fam);
      if (!weapons.length) continue;
      const built = weapons.map(wid => ({ weapon: wid, ...buildSet(p, lids[0], wid, pool, targets, weightOf) }))
        .filter(b => b.score > -Infinity).sort((a, b) => b.score - a.score);
      // keep a loadout where it already holds a weapon we chose, fill the rest in score order
      const used = new Set();
      for (const lid of lids) {
        const cur = p.equipmentLoadouts[lid] && p.equipmentLoadouts[lid].mainhand;
        const b = built.find(x => x.weapon === cur && !used.has(x.weapon));
        if (b) { loadouts[lid] = b; used.add(b.weapon); }
      }
      for (const lid of lids) {
        if (loadouts[lid]) continue;
        const b = built.find(x => !used.has(x.weapon));
        if (!b) break;
        loadouts[lid] = b; used.add(b.weapon);
      }
    }
    const changes = [];
    for (const [lid, b] of Object.entries(loadouts)) {
      const cur = (p.equipmentLoadouts || {})[lid] || {};
      for (const slot of SLOTS) if ((cur[slot] || null) !== (b.set[slot] || null)) changes.push({ lid, slot, from: cur[slot] || null, to: b.set[slot] || null });
    }
    // Per-monster auto-loadout with the planned sets.
    const p2 = { ...p, equipmentLoadouts: { ...p.equipmentLoadouts } };
    for (const [lid, b] of Object.entries(loadouts)) p2.equipmentLoadouts[lid] = b.set;
    const auto = {}, autoChanges = [];
    let total = 0;
    for (const t of targets) {
      let best = null;
      for (const lid of Object.keys(p2.equipmentLoadouts).filter(l => /^(melee|range|magic)_/.test(l) && p2.equipmentLoadouts[l] && p2.equipmentLoadouts[l].mainhand)) {
        for (const xpToggle of ['strength', 'accuracy']) {
          let f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle });
          const set = p2.equipmentLoadouts[lid];
          if (!f || !f.safe) continue;
          let ammo = needsAmmo(set) ? set.ammo : null;
          if (ammo && !ammoOk(p, ammo, f)) { f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle, noAmmo: true }); ammo = null; if (!f || !f.safe) continue; }
          const v = (Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * weightOf(sk), 0) - hpCost * f.dmgPerKill - ammoCostPerKill(ammo, f)) / f.secPerKill;
          if (!best || v > best.v) best = { v, loadoutStyle: lid, xpToggle, secPerKill: f.secPerKill };
        }
      }
      if (!best) continue;
      total += t.w * best.v;
      auto[t.taskId] = best;
      const cur = (p.autoLoadouts || {})[t.taskId] || {};
      if (cur.loadoutStyle !== best.loadoutStyle || cur.xpToggle !== best.xpToggle) autoChanges.push({ taskId: t.taskId, from: cur, to: best });
    }
    const wsum = targets.reduce((a, t) => a + t.w, 0) || 1;
    return { loadouts, changes, auto, autoChanges, valuePerSec: total / wsum };
  }

  return { plan };
}
