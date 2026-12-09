// How the simulator reads each open rule it leans on: the plan's side (register.js `plan`), as a value.
//
// The lower bound takes every open rule the way that favours the player. A route must not count on that, so the
// simulator takes the cautious side, and this is the one place where those sides are written as values. Each key is
// a registered rule that is still open (unknown or assumed); once a rule is settled its key must leave this list
// (planFaults says so) and the simulator follows the settled rule instead.

export const PLAN = {
  'lucky.progress': 2,       // counts toward the task per Lucky cooldown (before double gathers)
  'lucky.xpOrder': 'add',    // Lucky adds +100% to the bonus sum ('mult': doubles the XP after bonuses)
  'xp.bonusCap': 0.75,       // the most XP bonus a skill can have (null: no cap)
  'activity.failLoot': false, // a failed action rolls no loot
  'double.loot': 'own draw', // the extra item of a double gather is drawn on its own
  'lucky.lastInput': 'skipped', // a Lucky processing cooldown with one input left resolves once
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
