// Gear upgrades for the simulator: the combat loadouts the simulated account can wear, from everything it owns.
//
// What a fight reads from a loadout (combat.js loadoutStats / playerCtx / loadoutProfile) is the weapon (its resolved
// style and attack speed), the ammunition (the item and whether it counts), the sum of the style's attack bonus
// (acc), the sum of the family's strength bonus (str) and the sum of the defence bonus against the monster's attack
// style (one of five). combat.loadoutProfile proves that a loadout with the same style, speed and ammunition and acc,
// str and every defence ≥ another's is at least as good against every monster at every state; so against a monster
// that attacks with style k, among loadouts with the same weapon and ammunition the best one is on the Pareto front
// of (acc, str, def_k). The sets built here are, per family, weapon, ammunition and defence style k, every set of
// owned items on that front (one set per point: equal points fight the same); the simulator's board then fights only
// the ones no other beats everywhere (rates.loadoutPlan). So the best fight over these loadouts is the best fight over
// every way of wearing the owned items (with the fight model of combat.js: what it leaves out, item passives and
// specials among them, gear.js can't add; GEAR_EFFECTS_NOTE). Item passives that combat.js applies (penetration and
// the others of combat.itemPassives) are coordinates too, combined by the largest, as the game does.
//
// Equipping (client: Constants.canEquipOnLoadout, the equipment panel): an item goes in the slot it names (a ring in
// ring1 or ring2); only a mainhand weapon is tied to a loadout family (its style's). No level is needed to wear
// anything. A two-handed weapon leaves the offhand empty (the planner's gear module and combat model keep this; the
// client code doesn't show it). Every item names one slot (rings are ring1 or ring2 items). Ammunition: a ranged or magic weapon fires
// the ammo of its type (arrow / missile, items' ammoType); melee loadouts may hold a whetstone (meleeOnly ammo).
// Every set is built per loadout from the shared bank (items aren't consumed by wearing them in several loadouts).
//
// The loadouts are the simulator's own (ids '<family>_g<n>'): the game has 6 loadouts per family and an auto-loadout
// per monster, and the planner equips between tasks, so a set is worn only against the monsters it is best for
// (GEAR_EQUIP_NOTE).

const SLOTS = ['head', 'cape', 'neck', 'ammo', 'mainhand', 'body', 'offhand', 'hands', 'belt', 'ring1', 'legs', 'ring2', 'special'];
const FAMILY_OF_STR = { meleeStrength: 'melee', rangeStrength: 'range', magicStrength: 'magic' };
const DEF_KEYS = ['stabDefense', 'slashDefense', 'crushDefense', 'rangeDefense', 'magicDefense'];
export const GAME_LOADOUTS_PER_FAMILY = 6;
// The passives combat.itemPassives reads: [effect, param, value when absent]. Each helps its wearer as it grows
// (combat.loadoutProfile), and a loadout's value is the largest its items have.
const FX_PARAMS = [['penetration', 'pct', 0], ['crit_chance_damage', 'pct', 0], ['crit_floor', 'floorPct', 0], ['post_reduction', 'reduction', 0], ['defend_reduction_mult', 'mult', 1], ['crit_taken_reduction', 'reduction', 0]];
// item it's param k of effect e (its special or a passive; the largest), or `base` when it has none
function fxOf(it, e, k, base) {
  let v = null;
  for (const sp of [it.special, ...(it.passives || [])]) {
    if (!sp || sp.effect !== e) continue;
    if (k === null) return 0;
    const x = sp.params && sp.params[k];
    if (typeof x === 'number' && (v === null || x > v)) v = x;
  }
  return v === null ? base : v;
}

export const GEAR_EFFECTS_NOTE = 'unmodelled: triggered item specials (special-slot effects, resurrect: the server\'s combat loop) and the items\' dodge and vampiricHeal stats (the client never reads them)';
export const GEAR_EQUIP_NOTE = 'assumed: the best owned set is worn against each monster (the planner re-equips between tasks; the game has ' + GAME_LOADOUTS_PER_FAMILY + ' loadouts per family and one default loadout for dungeons, which the dungeon model does not apply)';

/** The owned equipment, { itemId: qty }: the bank's and every loadout's items, plus `extra` ({ itemId: qty }). */
export function ownedEquipment(p, items, extra) {
  const out = {};
  for (const b of p.bank || []) if (b && items[b.itemId] && items[b.itemId].slot && (b.qty || b.count) > 0) out[b.itemId] = (out[b.itemId] || 0) + (b.qty || b.count);
  for (const [lid, lo] of Object.entries(p.equipmentLoadouts || {})) {
    if (!lo) continue;
    // an item worn in a loadout is held (the bank shows it apart); count it once per item whatever the loadouts
    for (const id of Object.values(lo)) if (id && items[id] && items[id].slot && !(out[id] > 0)) out[id] = 1;
  }
  for (const [id, q] of Object.entries(extra || {})) if (items[id] && items[id].slot && q > 0) out[id] = Math.max(out[id] || 0, 0) + q;
  return out;
}

// Pareto front of points [{ v: [n numbers], set }]: keeps one point per distinct vector, dropping any another one is
// ≥ in every coordinate. Ties in all coordinates keep the first (after a stable sort, by input order).
function front(points) {
  const n = points.length ? points[0].v.length : 0;
  points.sort((x, y) => { for (let i = 0; i < n; i++) if (y.v[i] !== x.v[i]) return y.v[i] - x.v[i]; return 0; });
  const out = [];
  for (const pt of points) {
    let dom = false;
    for (const q of out) {
      let ge = true;
      for (let i = 0; i < n; i++) if (q.v[i] < pt.v[i]) { ge = false; break; }
      if (ge) { dom = true; break; }
    }
    if (!dom) out.push(pt);
  }
  return out;
}

/**
 * The loadouts worth fighting with, from owned equipment `owned` ({ itemId: qty }): { loadouts: { id: set },
 * perFamily: { family: count } }. STYLE_MAP is combat.js's.
 *
 * Weapons are grouped by what a fight reads from them besides their bonuses: style, attack speed and whether they are
 * two-handed (which empties the offhand). Within a group, and for a defence style k, every slot (the weapon's
 * included) adds its item's (acc, str, def_k) to the loadout's, so the front is built slot by slot (the front of a sum
 * is within the sums of the fronts). Ammunition is the plan's supply (sim/rates.js: a fight uses one per attack from
 * its pool, and a set that wears none fights at combat's penalty), so it is not a slot to optimise but a kind of set:
 * a ranged or magic weapon group is built once per ammunition of its type in `ammoIds` (the kinds the plan can
 * supply: held or makeable; default: the owned ones), each with that item in the slot, or once with the slot empty
 * when there is no such kind. Which of them is worth its ammunition, and whether to fire at all, is the split's
 * choice. Melee loadouts may hold a whetstone (not used up).
 */
export function gearLoadouts(items, owned, STYLE_MAP, ammoIds = null) {
  const famOf = s => (STYLE_MAP[s] ? FAMILY_OF_STR[STYLE_MAP[s].strBonus] || null : null);
  const ids = Object.keys(owned).filter(id => items[id] && items[id].slot).sort();
  const bySlot = {};
  for (const id of ids) (bySlot[items[id].slot] = bySlot[items[id].slot] || []).push(id);
  const fired = (ammoIds ? [...new Set(ammoIds)].filter(a => items[a] && items[a].ammoType) : (bySlot.ammo || []).filter(a => items[a].ammoType)).sort();
  // the passive effects (combat.itemPassives) some owned item has: [effect, param, value when absent]
  const fxKeys = FX_PARAMS.filter(([e]) => ids.some(id => fxOf(items[id], e, null, null) !== null));
  const groups = new Map();
  for (const w of bySlot.mainhand || []) {
    const wi = items[w];
    if (!famOf(wi.attackStyle)) continue;
    const g = wi.attackStyle + '|' + wi.attackSpeed + '|' + !!wi.twoHanded;
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(w);
  }
  const loadouts = {}, perFamily = {}, seen = new Set();
  for (const [, weapons] of [...groups].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    const wi = items[weapons[0]], fam = famOf(wi.attackStyle), sm = STYLE_MAP[wi.attackStyle];
    // a mode is the ammunition slot's candidates: none, one fired kind, or (melee) the owned whetstones or none
    // (the sets with no ammunition are the fired kinds' sets with the slot empty: the other slots' front does not move
    // with a fixed item in one slot. The board fights each firing set both ways, rates.js fightBoard; so sets with an
    // empty slot are built only when there is no kind to fire.)
    const kinds = sm.ammo ? fired.filter(a => items[a].ammoType === sm.ammo) : [];
    const modes = sm.ammo ? (kinds.length ? kinds.map(a => [a]) : [[null]]) : [[null, ...(bySlot.ammo || []).filter(a => items[a].meleeOnly)]];
    for (const ammoCands of modes) {
      const slots = ['mainhand', 'ammo', ...SLOTS.filter(s => s !== 'mainhand' && s !== 'ammo' && !(s === 'offhand' && wi.twoHanded))];
      for (const dk of DEF_KEYS) {
        // coordinates: acc, str, def_k (summed) and the passives some owned item has (the largest counts)
        const vec = id => {
          const v = [0, 0, 0];
          const it = id && items[id];
          if (it) { v[0] = it[sm.accBonus] || 0; v[1] = it[sm.strBonus] || 0; v[2] = it[dk] || 0; }
          for (const [e, k, base] of fxKeys) v.push(it ? fxOf(it, e, k, base) : base);
          return v;
        };
        const add = (a, b) => a.map((x, i) => (i < 3 ? x + b[i] : Math.max(x, b[i])));
        let pts = [{ v: vec(null), set: {} }];
        for (const s of slots) {
          let cands;
          if (s === 'ammo') cands = ammoCands.length > 1 ? [null, ...front(ammoCands.filter(Boolean).map(id => ({ v: vec(id), set: id }))).map(x => x.set)] : ammoCands;
          else {
            cands = front((s === 'mainhand' ? weapons : bySlot[s] || []).map(id => ({ v: vec(id), set: id }))).map(x => x.set);
            // the weapon must be there; every other slot may stay empty
            if (s !== 'mainhand') cands.unshift(null);
          }
          if (!cands.length) { pts = []; break; }
          const next = [];
          for (const pt of pts) for (const id of cands) next.push({ v: add(pt.v, vec(id)), set: { ...pt.set, [s]: id } });
          pts = front(next);
        }
        for (const pt of pts) {
          const set = Object.fromEntries(SLOTS.map(s => [s, pt.set[s] || null]));
          const sig = SLOTS.map(s => set[s] || '').join('|');
          if (seen.has(sig)) continue;
          seen.add(sig);
          perFamily[fam] = (perFamily[fam] || 0) + 1;
          loadouts[fam + '_g' + perFamily[fam]] = set;
        }
      }
    }
  }
  return { loadouts, perFamily };
}

/**
 * The base player with the gear: p with its combat loadouts replaced by gearLoadouts' sets and `extra` equipment
 * added to the bank. Non-combat loadouts (pvp_) are kept. ammoIds: gearLoadouts' (the ammunition the plan can supply).
 */
export function gearPlayer(p, items, STYLE_MAP, extra, ammoIds = null) {
  const owned = ownedEquipment(p, items, extra);
  const { loadouts, perFamily } = gearLoadouts(items, owned, STYLE_MAP, ammoIds);
  const keep = Object.fromEntries(Object.entries(p.equipmentLoadouts || {}).filter(([id]) => !/^(melee|range|magic)_/.test(id)));
  const bank = (p.bank || []).map(b => (b ? { ...b } : b));
  for (const [id, q] of Object.entries(extra || {})) {
    if (!(q > 0)) continue;
    const b = bank.find(x => x && x.itemId === id);
    if (b) b.qty = (b.qty || b.count || 0) + q; else bank.push({ itemId: id, qty: q });
  }
  // the account's auto-loadouts name its own loadouts, which are gone: fights pick among the new ones
  return { player: { ...p, bank, equipmentLoadouts: { ...keep, ...loadouts }, autoLoadouts: {}, equippedLoadout: Object.keys(loadouts)[0] || p.equippedLoadout }, perFamily };
}
