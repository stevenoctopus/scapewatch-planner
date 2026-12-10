// Wearing gear in the simulator: the loadouts of the client copy (d.equipmentLoadouts[loadout][slot] = item id).
//
// The game's rules (the client's own equip code): an item goes on its own slot; a mainhand weapon only on a loadout
// of its family (Constants canEquipOnLoadout); no level is asked. Worn gear stays among the items held: the client
// counts worn ammo in the bank.
// What the server refuses is not published. The simulator takes the cautious side of two open rules:
//   gear.twoHanded  a two-handed weapon leaves no room for an offhand item
//   gear.copies     every loadout that wears an item needs a copy of its own (ammo, a stack, is shared)
import { PLAN } from './readings.js';

const slotsOf = (d, loadout) => (d.equipmentLoadouts[loadout] ||= {});
const check = (G, loadout) => { if (!G.LOADOUT_DEFS[loadout]) throw new Error('gear: no loadout ' + loadout); };

/**
 * Put item `itemId` on `loadout` of client copy `d`; held(itemId) is how many the account has.
 * Returns { slot, was (the item it replaced, or null), off (other slots it emptied) }; throws when it cannot be worn.
 */
export function wear(d, G, held, loadout, itemId, readings = PLAN) {
  check(G, loadout);
  const item = d.itemsData[itemId];
  if (!item || !G.EQUIPMENT_SLOTS.includes(item.slot)) throw new Error('gear: ' + itemId + ' is not worn');
  if (!(held(itemId) > 0)) throw new Error('gear: no ' + itemId + ' held');
  if (!G.canEquipOnLoadout(item, loadout)) throw new Error('gear: ' + itemId + ' does not go on ' + loadout);
  if (readings['gear.copies'] === 'each' && !item.stackable) {
    const elsewhere = Object.entries(d.equipmentLoadouts).filter(([id, slots]) => id !== loadout && slots[item.slot] === itemId).length;
    if (held(itemId) <= elsewhere) throw new Error('gear: ' + held(itemId) + ' ' + itemId + ' held and ' + elsewhere + ' worn elsewhere');
  }
  const slots = d.equipmentLoadouts[loadout] || {}, off = [];
  const main = slots.mainhand && d.itemsData[slots.mainhand];
  if (readings['gear.twoHanded']) {
    if (item.slot === 'offhand' && main && main.twoHanded) throw new Error('gear: ' + slots.mainhand + ' is two-handed, so ' + itemId + ' cannot be worn beside it');
    if (item.slot === 'mainhand' && item.twoHanded && slots.offhand) off.push('offhand');
  }
  const worn = slotsOf(d, loadout), was = worn[item.slot] || null;
  for (const slot of off) delete worn[slot];
  worn[item.slot] = itemId;
  return { slot: item.slot, was, off };
}

/**
 * Whether item `itemId` suits `loadout` better than what its slot wears now: it adds more to the accuracy and the
 * strength of the style the loadout's weapon fights in (the game's COMBAT_STYLE_MAP: accBonus, strBonus). For gear
 * that comes by luck (a mob's amulet, cape or ring) and is put on when it does. Never a weapon, ammunition or a
 * special: those change how the account fights, which more or less of two numbers does not settle; nor a piece
 * that adds defence alone. A rule of thumb, not the best choice of gear: the two numbers are added up as they are.
 */
export function suits(d, G, loadout, itemId) {
  const item = d.itemsData[itemId], worn = (d.equipmentLoadouts || {})[loadout] || {};
  if (!item || !G.EQUIPMENT_SLOTS.includes(item.slot) || ['mainhand', 'ammo', 'special'].includes(item.slot)) return false;
  const weapon = worn.mainhand && d.itemsData[worn.mainhand], style = weapon && G.COMBAT_STYLE_MAP[weapon.attackStyle];
  if (!style) return false;
  const adds = it => (it ? (it[style.accBonus] || 0) + (it[style.strBonus] || 0) : 0);
  return adds(item) > Math.max(0, adds(worn[item.slot] && d.itemsData[worn[item.slot]]));
}

/** Empty `slot` of `loadout`. Returns the item that was on it, or null. */
export function takeOff(d, G, loadout, slot) {
  check(G, loadout);
  if (!G.EQUIPMENT_SLOTS.includes(slot)) throw new Error('gear: no slot ' + slot);
  const worn = d.equipmentLoadouts[loadout], was = worn && worn[slot] || null;
  if (was) delete worn[slot];
  return was;
}

/**
 * After items left the account: empty every slot whose item is no longer covered by what is held (with one copy
 * per loadout that wears it, where rule gear.copies is read so). The first loadouts in the game's order keep
 * theirs. Returns the loadouts that lost an item.
 */
export function shed(d, G, held, readings = PLAN) {
  const worn = new Map(), lost = [];
  for (const loadout of Object.keys(G.LOADOUT_DEFS)) {
    const slots = d.equipmentLoadouts[loadout];
    for (const [slot, itemId] of Object.entries(slots || {})) {
      const item = d.itemsData[itemId], each = readings['gear.copies'] === 'each' && !(item && item.stackable);
      const before = worn.get(itemId) || 0;
      if (held(itemId) > (each ? before : 0)) { worn.set(itemId, before + 1); continue; }
      delete slots[slot];
      if (!lost.includes(loadout)) lost.push(loadout);
    }
  }
  return lost;
}
