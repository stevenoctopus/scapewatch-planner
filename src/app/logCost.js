// What an empty collection-log slot is worth when a task gives a free roll at it: the hours it would take to farm
// that slot on purpose later. A roll at a 1-in-5,000 drop from a slow monster is worth far more than a roll at
// something a few minutes of farming would fill, so tasks with rolls at expensive slots get pulled forward.
// Every new entry also adds its share of the collector bonus for the rest of the game (base): that is what gets
// cheap slots filled early, including the ones you fill for certain (first craft, first gather).
//
// createLogCost(m, p, { ad, rates, base, raidRates }) → (itemId, source) → hours

import { rareChance } from '../core/fortress.js';

const CAP = 100; // no single slot is valued above this many hours

export function createLogCost(m, p, { ad, base = 1, raidRates = null } = {}) {
  const cache = new Map();
  const act = (skill, tier) => {
    const a = ((ad && ad[skill] && ad[skill].activities) || []).find(x => (x.tier || 0) === tier);
    if (!a) return null;
    // at the level you'll farm it: 99, or now if you're already past the activity
    const pl = { ...p, skills: { ...p.skills, [skill]: { ...(p.skills[skill] || {}), level: Math.max(99, (p.skills[skill] && p.skills[skill].level) || 1) } } };
    try { return m.skilling.activityRate(pl, skill, a); } catch (e) { return null; }
  };

  function cost(itemId, source) {
    if (!source) return 0;
    // a monster's own rare drop: kills needed × time per kill
    const enc = m.combat && m.combat.encById && m.combat.encById[source];
    if (enc) {
      const d = (enc.rareDrops || []).find(x => x.itemId === itemId && x.oneInChance);
      if (!d) return 0;
      let f = null;
      try { f = m.combat.bestFight(p, source); } catch (e) { f = null; }
      const sec = f && isFinite(f.secPerKill) && f.secPerKill > 0 ? f.secPerKill : 30;
      return d.oneInChance * sec / 3600;
    }
    if (source === 'plunder_gauntlets') {
      const t = +((/_t(\d+)$/.exec(itemId) || [])[1] || 0);
      const r = act('plunder', t);
      return r ? (t === 0 ? 500 : 1000 * t) * r.secPerProgress / 3600 : 0;
    }
    // Chest drops (chest_t<t>) and the D1/D2 chest tools (chest_d1, chest_d2) stay unpriced here: chests come from
    // Treasure Scrolls (Bard drops, Discover steps), so their cost is a joint Bard + Discover production with a split of
    // time over both skills (and their pools), which an entry-by-entry cost with a single activity can't express. The
    // simulator prices them (src/core/sim/scrolls.js rates, the chest columns of its LP; docs/mechanics.md). Flat bonus only.
    if (/^chest_(t\d+|d1|d2)$/.test(source)) return 0;
    const mt = /^raid_(feeble|dire|savage|fell|ancient)$/.exec(source);
    if (mt && m.raids) {
      const oneIn = { feeble: 100, dire: 200, savage: 400, fell: 800, ancient: 1600 }[mt[1]];
      let secs = 600;
      try { const r = m.raids.runs(p).find(x => x.id === mt[1]); if (r && r.safe && r.seconds > 0) secs = r.seconds; } catch (e) { /* estimate */ }
      return oneIn * secs / 3600;
    }
    if (source === 'raid_gauntlet' && raidRates && raidRates.fortEnd) {
      // a Fortress rare: one band's drop, at the end-game run's chance per run
      const r = raidRates.fortEnd.xp;
      const it = m.items[itemId];
      const band = it && it.gauntletRareTier ? ['t1', 't2', 't3', 't4', 't5', 'c', 'c7'].indexOf(it.gauntletRareTier) : -1;
      if (band < 0) return 0;
      if (r.rareShare != null && r.rareShare <= 0.05) return CAP; // under 5% of the deposits: no rolls for you
      // a hit rolls only among the band's items you're missing, so this item's share of each hit is 1 / missing
      const own = id => { for (const b of Object.values(p.unlocks || {})) if (b && b[id]) return true; for (const c of Object.values(p.collections || {})) if (c && c[id]) return true; return false; };
      const size = Object.entries(m.items).filter(([id, x]) => x && x.gauntletRareTier === it.gauntletRareTier && !own(id)).length || 1;
      let perRun = 0;
      for (const w of r.clears) perRun += rareChance(w, band, raidRates.cal && raidRates.cal.rare) / size;
      return perRun > 0 ? r.seconds / 3600 / perRun : CAP;
    }
    return 0;
  }

  return (itemId, source) => {
    const key = itemId + '|' + (source || '');
    let v = cache.get(key);
    if (v === undefined) {
      let c = 0;
      try { c = cost(itemId, source); } catch (e) { c = 0; }
      // a slot with a known farming cost is worth that cost; anything else keeps the flat new-entry bonus
      // every new entry brings its share of the collector bonus; one you'd otherwise have to farm also saves that farming
      v = base + (isFinite(c) && c > 0 ? Math.min(CAP, c) : 0);
      cache.set(key, v);
    }
    return v;
  };
}
