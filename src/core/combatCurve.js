// How fast combat trains later in the game. Combat XP per hour today says little about the 100M+ XP still to go:
// levels, gear tiers and stronger monsters all raise it. This projects the rates at each level band:
//   at band L every combat skill and Slay is at least L, you wear the best plain gear craftable at that level
//   (tier unlocked at Smith/Craft/Imbue L — the planner levels those alongside), you have food, and you fight the
//   best monster your Slay level allows that is safe. Gem upgrades, specials and potions above what you have now
//   are left out, so this is on the careful side.
// rates(p) → { bands: [levels], rate: { skill: [XP per hour in each band] } }

const BANDS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 110, 120];
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const FAMILY_SKILL = { smith: 'melee', craft: 'range', imbue: 'magic' };
const COMBAT = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];
const ATK = { melee: ['stabAttack', 'slashAttack', 'crushAttack', 'meleeStrength'], range: ['rangeAttack', 'rangeStrength'], magic: ['magicAttack', 'magicStrength'] };
const DEF = ['stabDefense', 'slashDefense', 'crushDefense', 'rangeDefense', 'magicDefense'];
const AMMO = { range: 'arrow', crossbow: 'arrow', magic: 'missile', wand: 'missile' };

export function createCombatCurve({ items, combat, encounters }) {
  let byFam = null, memo = new Map();

  function setRecipes(recipes) {
    if (byFam || !recipes) return;
    const f = { melee: [], range: [], magic: [] };
    for (const [id, r] of Object.entries(recipes)) {
      const it = items[id], fam = FAMILY_SKILL[r.skill];
      if (!it || !it.slot || !fam || it.gemTier || r.requiresTrimmedCape || (it.tier || 0) > 10) continue;
      if ((r.materials || []).some(x => /_gem$/.test(x.itemId) || (items[x.itemId] && items[x.itemId].slot))) continue;
      f[fam].push({ id, tier: it.tier || 0 });
    }
    byFam = f; memo.clear();
  }

  function projected(p, L) {
    const tier = TIER_LEVELS.reduce((t, lv, i) => (L >= lv ? i : t), 0);
    const skills = { ...p.skills };
    for (const s of COMBAT) skills[s] = { ...(skills[s] || {}), level: Math.max((skills[s] && skills[s].level) || 1, Math.min(99, L)) };
    skills.slay = { ...(skills.slay || {}), level: Math.max((skills.slay && skills.slay.level) || 1, L) };
    skills.delve = { ...(skills.delve || {}), level: Math.max((skills.delve && skills.delve.level) || 1, L) };
    const bank = (p.bank || []).filter(b => b && items[b.itemId] && !items[b.itemId].healHP && !items[b.itemId].ammoType);
    const sets = {};
    for (const fam of ['melee', 'range', 'magic']) {
      // per slot (and ammo type): the highest tier you could craft by then
      const bestTier = {};
      const slotKey = id => items[id].slot + '|' + (items[id].ammoType || '') + '|' + (items[id].attackStyle || '');
      for (const x of byFam[fam]) if (x.tier <= tier) bestTier[slotKey(x.id)] = Math.max(bestTier[slotKey(x.id)] ?? -1, x.tier);
      const ids = byFam[fam].filter(x => x.tier === bestTier[slotKey(x.id)]).map(x => x.id);
      const score = id => ATK[fam].reduce((a, k) => a + (items[id][k] || 0), 0) * 3 + DEF.reduce((a, k) => a + (items[id][k] || 0), 0);
      const weapons = ids.filter(id => items[id].slot === 'mainhand' && items[id].attackStyle).sort((x, y) => score(y) - score(x));
      // keep what you wear now if it's better than the plain tier (gem upgrades, drops)
      const cur = Object.values(p.equipmentLoadouts || {}).filter(lo => lo && lo.mainhand && items[lo.mainhand] && ATK[fam].some(k => (items[lo.mainhand][k] || 0) > 0) && ids.length);
      if (!weapons.length) continue;
      const w = items[weapons[0]];
      const set = { mainhand: weapons[0] };
      for (const slot of ['head', 'cape', 'neck', 'body', 'offhand', 'hands', 'belt', 'ring1', 'legs', 'ring2', 'special']) {
        if (slot === 'offhand' && w.twoHanded) continue;
        const c = ids.filter(id => items[id].slot === slot || (/^ring/.test(slot) && items[id].slot === 'ring')).sort((x, y) => score(y) - score(x));
        let pick = c[0] || null;
        // an owned piece of another kind (amulets, capes, specials, rings from drops) stays on
        if (!pick) for (const lo of cur) if (lo[slot]) { pick = lo[slot]; break; }
        if (pick) set[slot] = pick;
      }
      const at = AMMO[w.attackStyle];
      if (at) { const am = ids.filter(id => items[id].ammoType === at).sort((x, y) => score(y) - score(x)); if (am[0]) { set.ammo = am[0]; bank.push({ itemId: am[0], qty: 1e7 }); } }
      sets[fam + '_1'] = set;
    }
    // food: the best food of this tier or lower, plenty of it
    let food = null;
    for (const [id, it] of Object.entries(items)) if (it && it.healHP && (it.tier || 0) <= tier && it.type !== 'potion' && (!food || it.healHP > items[food].healHP)) food = id;
    if (food) bank.push({ itemId: food, qty: 1e6 });
    return { ...p, skills, bank, equipmentLoadouts: sets, autoLoadouts: {}, disabledFoods: {}, spiritPoints: 1, maxSpirit: 0 };
  }

  function rates(p) {
    if (!byFam || !p || !p.skills) return null;
    const key = JSON.stringify([COMBAT.map(s => Math.floor(((p.skills[s] && p.skills[s].level) || 1) / 5)), Math.floor(((p.skills.slay && p.skills.slay.level) || 1) / 5), Object.values(p.unlocks || {}).reduce((a, b) => a + Object.keys(b || {}).length, 0), combat.getKillFactor()]);
    if (memo.has(key)) return memo.get(key);
    const out = { bands: BANDS, rate: {} };
    BANDS.forEach((L, bi) => {
      const pp = projected(p, L);
      const slay = pp.skills.slay.level;
      const mobs = (encounters || []).filter(e => e.isSlay !== false && (e.slayRequired || 1) <= slay).sort((a, b) => (a.slayRequired || 1) - (b.slayRequired || 1)).slice(-12);
      for (const e of mobs) for (const lid of Object.keys(pp.equipmentLoadouts)) for (const xpToggle of ['strength', 'accuracy']) {
        let f = null;
        try { f = combat.fight(pp, e.taskId, { loadoutId: lid, xpToggle, usePotions: true }); } catch (er) { f = null; }
        if (!f || !f.safe || !isFinite(f.secPerKill) || !(f.secPerKill > 0)) continue;
        for (const [s, x] of Object.entries(f.xpPerKill)) {
          const r = x * 3600 / f.secPerKill;
          const arr = out.rate[s] || (out.rate[s] = BANDS.map(() => 0));
          if (r > arr[bi]) arr[bi] = r;
        }
      }
    });
    // a band where nothing is safe yet trains at the band below's speed
    for (const arr of Object.values(out.rate)) for (let i = 1; i < arr.length; i++) if (arr[i] < arr[i - 1]) arr[i] = arr[i - 1];
    memo.set(key, out);
    if (memo.size > 4) memo.delete(memo.keys().next().value);
    return out;
  }

  return { setRecipes, rates, projected: (p, L) => (byFam ? projected(p, L) : null), ready: () => !!byFam, BANDS };
}
