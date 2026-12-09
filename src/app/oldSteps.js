// The old tool's steps are switched off (Steven, 8 Dec 2026: "stop the automator from doing anything not in line
// with the new plan ... keep it around for reference, as the main thread still needs to port the functionality, but
// disable it"). A step is in line with the new plan when what it does is read off the solve of today's state (the
// snapshot of app/simApp.js): the queue's picks and rerolls at the plan's prices, the plan's weight points, talents,
// dungeon runs, crafts for XP, ammunition, potion finishing, gear pieces and Barter panel trades. Everything that
// decides by the old tool's own estimates sends nothing while OLD_STEPS_OFF is true, from automatic mode and from
// its button alike; its code and its advice on the tabs stay, as the reference for the port. Each step comes back
// by being ported to the snapshot, not by flipping this flag.
export const OLD_STEPS_OFF = true;

/** The steps that are off: [name, what it did]. Shown on the Auto tab and in the log. */
export const OLD_STEPS = Object.freeze([
  ['Quests', 'claiming and starting quests by the old score'],
  ['Treasure chests', 'opening chests as they arrive (the plan opens them under a Potion of Discovery)'],
  ['Teleport crystals and XP lamps', 'using them by the old rules'],
  ['Daily tools', 'Lucky Stamp, Bounty Seal and Master\'s Writ by the old values'],
  ['Alms', 'donating gold and claiming Alms Path rewards'],
  ['Drinking potions', 'drinking combat potions and filling the old potion slots'],
  ['Food and potion settings', 'auto-eat food and the combat potion switch'],
  ['Gem upgrades', 'crafting gem upgrades and scrapping outgrown ones'],
  ['Old crafts', 'gear and XP crafts chosen without the plan'],
  ['Points table', 'weight points by the old Points table (the plan\'s own points still apply)'],
  ['Task lane and Slay master', 'switching the lane and the master'],
  ['Combat setup', 'equipping gear and saving loadouts'],
  ['Queue by distance', 'picks and order by walking distance when the plan has no prices'],
  ['Barter panel by the old estimate', 'trades without the plan\'s panel prices'],
]);

export const OFF_STATUS = 'Switched off: this step still runs on the old tool\'s logic. It comes back once it is ported to the new plan.';

/** For a step's apply(): true (and the status line says why) when the old steps are off. */
export function oldStepOff(status) {
  if (!OLD_STEPS_OFF) return false;
  if (status) status(OFF_STATUS);
  return true;
}
