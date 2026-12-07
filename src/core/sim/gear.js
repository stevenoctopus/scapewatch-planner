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
 * is within the sums of the fronts). Ranged and magic loadouts are built twice: firing ammunition of the weapon's type
 * (then the ammo's owned count is a fourth coordinate, since a loadout without enough for a whole task fights as if it
 * had none: combat.fightSetup) and with none (combat's ammo penalty). Melee loadouts may hold a whetstone.
 */
export function gearLoadouts(items, owned, STYLE_MAP) {
  const famOf = s => (STYLE_MAP[s] ? FAMILY_OF_STR[STYLE_MAP[s].strBonus] || null : null);
  const ids = Object.keys(owned).filter(id => items[id] && items[id].slot).sort();
  const bySlot = {};
  for (const id of ids) (bySlot[items[id].slot] = bySlot[items[id].slot] || []).push(id);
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
    const modes = sm.ammo ? ['ammo', 'none'] : ['melee'];
    for (const mode of modes) {
      const ammoIds = mode === 'ammo' ? (bySlot.ammo || []).filter(a => items[a].ammoType === sm.ammo)
        : mode === 'melee' ? (bySlot.ammo || []).filter(a => items[a].meleeOnly) : [];
      if (mode === 'ammo' && !ammoIds.length) continue;
      const slots = ['mainhand', 'ammo', ...SLOTS.filter(s => s !== 'mainhand' && s !== 'ammo' && !(s === 'offhand' && wi.twoHanded))];
      for (const dk of DEF_KEYS) {
        // Without ammunition a loadout fights with combat's ammo penalty. Adding an owned ammo of the weapon's type
        // whose (acc, str, def_k) are all ≥ 0 gives a set at least as good either way: with enough of it, no penalty
        // and the bonuses ≥; with too little, the same penalty and the bonuses ≥ (combat.fightSetup falls back to
        // fighting without ammo). And that set is matched or beaten by an 'ammo' set (≥ bonuses, passives, count). So
        // the 'none' sets are built only when no such ammo is owned.
        if (mode === 'none' && (bySlot.ammo || []).some(a => items[a].ammoType === sm.ammo && (items[a][sm.accBonus] || 0) >= 0 && (items[a][sm.strBonus] || 0) >= 0 && (items[a][dk] || 0) >= 0)) continue;
        // coordinates: acc, str, def_k (summed), the passives some owned item has (the largest counts), and when
        // firing the ammo's count (the one ammo item's)
        const nFx = fxKeys.length, qi = 3 + nFx;
        const vec = (id, s) => {
          const v = [0, 0, 0];
          const it = id && items[id];
          if (it) { v[0] = it[sm.accBonus] || 0; v[1] = it[sm.strBonus] || 0; v[2] = it[dk] || 0; }
          for (const [e, k, base] of fxKeys) v.push(it ? fxOf(it, e, k, base) : base);
          if (mode === 'ammo') v.push(s === 'ammo' ? (id ? owned[id] : 0) : Infinity);
          return v;
        };
        const add = (a, b) => a.map((x, i) => (i < 3 ? x + b[i] : i < qi ? Math.max(x, b[i]) : Math.min(x, b[i])));
        let pts = [{ v: vec(null, ''), set: {} }];
        if (mode === 'ammo') pts[0].v[qi] = Infinity;
        for (const s of slots) {
          const pool = s === 'mainhand' ? weapons : s === 'ammo' ? ammoIds : bySlot[s] || [];
          const cands = front(pool.map(id => ({ v: vec(id, s), set: id }))).map(x => x.set);
          // the weapon and (when firing) the ammunition must be there; every other slot may stay empty
          if (!(s === 'mainhand' || (s === 'ammo' && mode === 'ammo'))) cands.unshift(null);
          if (!cands.length) { pts = []; break; }
          const next = [];
          for (const pt of pts) for (const id of cands) next.push({ v: add(pt.v, vec(id, s)), set: { ...pt.set, [s]: id } });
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
 * added to the bank (so ammunition counts are the owned ones). Non-combat loadouts (pvp_) are kept.
 */
export function gearPlayer(p, items, STYLE_MAP, extra) {
  const owned = ownedEquipment(p, items, extra);
  const { loadouts, perFamily } = gearLoadouts(items, owned, STYLE_MAP);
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
