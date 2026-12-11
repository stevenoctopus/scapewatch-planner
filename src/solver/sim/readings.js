// How the simulator reads each open rule it leans on: the plan's side (register.js `plan`), as a value.
//
// The lower bound takes every open rule the way that favours the player. A route must not count on that, so the
// simulator takes the cautious side, and this is the one place where those sides are written as values. Each key is
// a registered rule that is still open (unknown or assumed); once a rule is settled its key must leave this list
// (planFaults says so) and the simulator follows the settled rule instead.

export const PLAN = {
  'lucky.xpOrder': 'add',    // Lucky adds +100% to the bonus sum ('mult': doubles the XP after bonuses)
  'xp.bonusCap': 0.75,       // the most XP bonus a skill can have (null: no cap)
  'activity.failLoot': false, // a failed action rolls no loot
  'double.loot': 'own draw', // the extra item of a double gather is drawn on its own
  'lucky.lastInput': 'skipped', // a Lucky processing cooldown with one input left resolves once
  'combat.spirit': 'spent first', // an attack spends its spirit before it is resolved
  'combat.mob': { spirit: true, tie: 'mob', round: 'up' }, // a mob never runs out of spirit, attacks first on a tie, corrupted stats round up
  'combat.overkill': false,  // a blow pays XP for the HP it removed only
  'combat.serverBonuses': 0, // what only the server adds to the player's levels in a fight is left out
  'combat.luckyShares': 'chosen', // a Lucky slay task doubles the trained skill's share only ('all': every share)
  'spirit.luckyXp': false,   // a Lucky slay task does not double Spirit XP
  'slay.corruptionSlates': 'outside', // the slates' corruption chance is not doubled on a Chaos master task
  'slay.corruptedReKill': { counts: false, wait: true }, // the corrupted mob comes after a respawn wait; its re-kill does not count toward the task
  'craft.xp': { bonus: false }, // a recipe pays its bare xpPerCraft, as one gain per request
  'gear.twoHanded': true,    // a two-handed weapon leaves no room for an offhand item
  'gear.copies': 'each',     // every loadout that wears an item needs its own copy
  'gear.swap': true,         // a gear or loadout change before a fight triples the wait for its first attack
  'ammo.use': 'attack',      // one arrow or missile per attack, hit or miss; nothing is equipped in place of ammo that ran out
  'spirit.potion': 'after',  // a spirit charge fires after the attack or hit that left spirit low is resolved, one per event
  'potion.efficiency': 'drunk', // Potion Efficiency counts at the Alms level when the potion is drunk
  'bank.trips': 'bag',       // a full bag is walked to the nearest bank and back; loot fills it too
  'bank.barterBag': 2,       // at a stall two slots of the bag hold no bought item: a trip after every 26 buys
  'teleport.delay': 6,       // seconds a teleport takes before the account stands at the bank or the task
  'teleport.random': 'equal', // a Faulty Crystal lands at any bank of the map with the same chance
  'raid.targets': 'random',  // each attack in a raid picks one of those still standing on the other side, all alike
  'raid.boss': 'spread',     // a boss's swings go to different members while there are enough; the first can miss
  'raid.clones': 'host',     // a clone is the host as it stands at the start, on the host's food, ammo and potions
  'raid.respawnCut': 'alms', // only the Alms tiers cut the gap between waves
  'raid.completionXp': 'alive', // the flat Delve XP of a clear is paid to a host still standing, with no XP bonus
  'raid.commons': 1,         // how many of its common a cleared run gives a host still standing
  'raid.death': { revive: 1, gold: false }, // a member out of HP is back for the next wave with 1 HP ('full': all of it); a death in a raid costs no gold (raid.instance; true: each time the host runs out it pays a death's gold)
  'chaos.specialPick': 'any', // a Chaos Dungeon band hit gives any special of the band's tier, owned or not
  'chaos.death': 'out', // in the Chaos Dungeon a member out of HP is out for the rest of the run ('back': back for the next wave, as in a tiered dungeon)
  'fortress.walk': { stretch: 1.03 }, // Fortress paths are 3% longer than the straight lines between its spots
  'fortress.rarePick': 'any', // a Fortress band hit gives any item of the band, owned or not
  'fortress.rewards': { clones: 'scaled', commons: 1 }, // each clone takes its penalty off the host's share; one of a section's common
  'craft.save': 0,           // the chance a craft keeps its materials
  'plunder.gold': { common: 'middle', between: 'recorded' }, // ESTIMATES (Steven 2026-12-10 and 2026-12-11): a gold roll is spread evenly over its range (its middle, rounded down); tiers 1 to 3 pay the ranges recorded on one account (the rule's `recorded`), tiers 4 to 9 a straight line from tier 3 to the published tier 10; the jackpot spread evenly over the tiers from the first to the last
  'barter.stall': { failSpends: true, carried: 'scrap', unpriced: 'scrap' }, // a failed stall action spends its gold; a task that has spent the gold it carries goes on with scrap coins; so does an action whose item has no published value
  'barter.stallItems': 'even', // a stall sells the raws and processed items of its skills up to one tier above it, all alike
  'queue.writ': { lucky: false, discovered: 'stood at' }, // a written task is never Lucky; a place is discovered once the account has stood at it
  'barter.panelOdds': 'even', // a panel row holds any item its type can hold, buys or sells, at any modifier of its range, all alike
  'barter.panelPrice': { buy: 'up', sell: 'down', gearShare: 0.75 }, // a buy rounds up, a sale down; a piece of equipment is valued at 0.75 of its recipe's materials (gearShare: rule barter.panelGear, Steven's ruling)
  'quest.visitStep': 'task', // a quest's visit step is done by a finished task at its node, or by its bank ('arrival': by standing there)
  'quest.raidStep': 'cleared', // a quest's Fortress step asks for its wave cleared; a dungeon step for a completed run
  'lamp.use': 'own level',   // lamps of one request all pay at the level before it; the Massive Lamp pays each other skill by its own level
  'bard.gold': 0,            // the gold of a Bard gold row
  'diary.steps': 'task',     // a diary step is done by a finished task of its activity or mob ('action': by the first action or kill; 'never')
  'chest.gear': 'nothing',   // a chest roll on a gear row or the wrap's row gives nothing ('piece': the gear piece)
  'scroll.overLimit': 'lost', // a scroll rolled while its tier is full is lost ('kept': held over the limit)
};

/** What is wrong with PLAN against the register's rules: a key that is no open rule there. */
export function planFaults(register, plan = PLAN) {
  const byId = new Map(register.map(r => [r.id, r]));
  const faults = [];
  for (const id of Object.keys(plan)) {
    const r = byId.get(id);
    if (!r) faults.push(id + ' is not a registered rule');
    else if (r.status !== 'unknown' && r.status !== 'assumed') faults.push(id + ' is settled (' + r.status + '): follow the rule');
  }
  return faults;
}
