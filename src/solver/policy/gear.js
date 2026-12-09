// The first weapon as a goal. An unarmed account wins its fights only by eating through them (a new one takes
// minutes and a dozen shrimp a slime), so every slay milestone is far behind a weapon. The goal is the weapon it
// can make now that beats the most of the mobs it can be sent to; what the weapon is made of is worth a share of the
// goal's value until enough of it is held, and the policy makes and wears the weapon the moment it can (a craft
// takes no time: rule craft.instant).
// An ESTIMATE and a first step: one weapon, by the odds of fights (plan.js fightsOf); armour, later weapons and
// the loadout to fight with are not chosen yet (as steps of an order they are order.js's { craft }).
import { crafting } from '../sim/craft.js';
import { wear } from '../sim/gear.js';
import { PLAN } from '../sim/readings.js';
import { fightsOf, BEATEN, hpAsked } from './plan.js';

/**
 * The weapon goal of the account of `sim`: null when the loadout it fights with has a weapon in the main hand
 * already or no weapon it can make now beats a mob; else { item, uses: [{ itemId, qty }] (the recipe's materials),
 * beats: [taskId] }. Of the main-hand recipes its levels allow, made only of things its activities make, the one that
 * beats the most mobs it can be sent to,
 * then the one of the fewest materials, then the quickest kills. The account is left wearing what it wore.
 */
export function weaponGoal(game, data, sim, rates, { readings = PLAN } = {}) {
  const { G } = game, d = sim.d, world = sim.log.world;
  if (((d.equipmentLoadouts || {})[sim.loadout] || {}).mainhand) return null;
  let best = null;
  for (const id of Object.keys(world.recipes)) {
    const item = d.itemsData[id];
    if (!item || item.slot !== 'mainhand' || !G.canEquipOnLoadout(item, sim.loadout)) continue;
    let made;
    try { made = crafting(world, d, () => Infinity, id, { readings }); } catch (e) { continue; } // not at these levels
    // only of things an activity the account has reached makes (no drop, no weapon to make first)
    const reached = u => [...world.activities.values()].some(a => a.id === u.itemId && a.level <= d.skills[a.skill].level);
    if (!made.uses.every(reached)) continue;
    const worn = d.equipmentLoadouts;
    let fights;
    try {
      d.equipmentLoadouts = structuredClone(worn);
      wear(d, G, () => 1, sim.loadout, id, readings);
      fights = fightsOf(game, data, sim, readings);
    } finally { d.equipmentLoadouts = worn; }
    const beats = Object.keys(fights).filter(t => fights[t].killed >= BEATEN);
    if (!beats.length) continue;
    const c = { item: id, uses: made.uses.map(u => ({ itemId: u.itemId, qty: u.qty })), beats,
      materials: made.uses.reduce((t, u) => t + u.qty, 0), seconds: beats.reduce((t, b) => t + fights[b].seconds, 0) / beats.length };
    if (!best || c.beats.length > best.beats.length || (c.beats.length === best.beats.length && (c.materials < best.materials || (c.materials === best.materials && c.seconds < best.seconds)))) best = c;
  }
  return best && { item: best.item, uses: best.uses, beats: best.beats };
}

/**
 * What the inputs of `goal` are worth while they are missing, the goal being worth `value` hours: [{ resource,
 * perUnit, upTo }] for a task's worth (value.js). Each material still missing is worth its share of the value; it
 * counts on the whole actions of the activity that makes it (`action:<activity>`), and for as many as have no raw
 * held yet on the raw gathered (`gathered:<raw>`). activities: the world's; held(itemId): how many are held.
 */
export function goalBonus(goal, value, { activities, held }) {
  const out = [];
  for (const u of goal.uses) {
    const missing = u.qty - held(u.itemId), perUnit = value / u.qty;
    if (!(missing > 0)) continue;
    const maker = [...activities].find(([, a]) => a.id === u.itemId);
    if (!maker) continue;
    const [key, a] = maker;
    out.push({ resource: (a.input ? 'action:' : 'gathered:') + (a.input ? key : a.id), perUnit, upTo: missing });
    if (a.input && missing - held(a.input) > 0) out.push({ resource: 'gathered:' + a.input, perUnit, upTo: missing - held(a.input) });
  }
  return out;
}

/**
 * `policy` with gear and the lane seen to first, at each choice: the goal's weapon (goalOf(sim): weaponGoal's result
 * or null) is made and worn as soon as its materials are held; the lane toggle is on slay while the account beats a
 * mob and has the HP at hand for the largest task of the mob that costs it the most, with its margin
 * (planOf(sim).rates: mobs, hp, slaySize; plan.js hpAsked), on skills otherwise. `made` counts the weapons made.
 */
export function geared(policy, { goalOf, planOf }) {
  const out = {
    made: 0,
    choose(sim) {
      const goal = goalOf(sim);
      if (goal && goal.uses.every(u => (sim.items.get(u.itemId) || 0) >= u.qty)) { sim.craft(goal.item); sim.equip(sim.loadout, goal.item); out.made++; }
      // any slay task the lane can roll has to be one the account lives through: the largest, of the mob that costs the most HP
      const r = planOf(sim).rates, beaten = Object.values(r.mobs || {}), most = Math.max(0, ...beaten.map(m => m.taken));
      const lane = beaten.length && hpAsked(r.slaySize.max * most) <= r.hp + 1e-9 ? 'slay' : 'skills';
      if (sim.queue.lane !== lane) sim.queue.setLane(lane);
      policy.choose(sim);
    },
  };
  return out;
}
