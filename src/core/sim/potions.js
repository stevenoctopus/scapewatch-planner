// Every potion of the game, from its rules (rules.js, copied from the game's Constants) and recipes (FINISHING_RECIPES
// and the Brew activities): what it does, how long it lasts, how it stacks and how it is made. The sim's uses of them
// (movement on walks: movePotions.js; combat and spirit potions in fights: combat.js through rates.js; discovery on
// tasks) all read durations from here, so Potion Efficiency is applied in one place.
//
// Kinds (Constants; activePotions[<queue>] in the player state, [0] the one in effect, the rest queued behind it):
//  - movement (queue 'movement'): +speedMultiplier move bonus while it has charges; 1 charge per map unit walked.
//  - combat (queues 'melee' / 'ranged' / 'magic' / 'defensive'): +2 (tier + 1) effective levels to the style's two
//    skills (COMBAT_POTION_BOOSTS); a style's potion and the defensive one count together. Lasts
//    combatPotionAttacks(tier) attacks (100 at T0–3, 50 at T4–7, 25 at T8–10). Used in combat only when the player's
//    combatPotionUse.combat is on (raids: combatPotionUse.raid).
//  - spirit (queue 'spirit'): 10 charges; a charge restores max(restoreFlat, ⌊maxSpirit × restoreMultiplier⌋) Spirit,
//    used when Spirit drops below 10% in combat.
//  - discovery (queue 'discovery'): for `charges` tasks, +1 to task-completion rewards and +chestBonusRolls chest rolls.
//  - teleport crystals (queue 'teleport') are not potions here: walking.js / geo.js.
// Duration of every kind: ⌊base × potionEfficiency(Alms level)⌋ (the tooltips' "charges / attacks / tasks duration").
//
// What the client does not say (the server runs it), flagged where used:
//  - POTION_ATTACK_NOTE: which attacks spend a combat potion's charges. Steven (7 Dec 2026): a style potion is spent by
//    attacks of its style (your own: the fight's loadout is one style), a defend potion by the monster's attacks on you
//    ("being attacked"); read as every attack, hit or miss.
//  - SPIRIT_POTION_NOTE: when exactly a spirit charge fires (below 10% of max Spirit, checked after each Spirit change).
//  - POTION_EFFICIENCY_NOTE: Potion Efficiency is applied at the Alms level when the potion is drunk.

import { R } from '../rules.js';

export const POTION_ATTACK_NOTE = 'unknown: whether a monster\'s missed attack spends a defend potion charge (Steven: being attacked spends them; read as every attack) and that style potions count only your own attacks of their style (Steven; server-side)';
export const SPIRIT_POTION_NOTE = 'unknown: exactly when a spirit potion charge fires (server-side; tooltip: below 10% Spirit in combat)';
export const POTION_EFFICIENCY_NOTE = 'unmodelled: Potion Efficiency counted at the Alms level when the potion is used (the server applies it when one is drunk)';

/** Potion Efficiency at Alms level `alms` (client _computePotionEfficiency): 1 + min(Σ reached tiers' bonus, max). */
export function potionEfficiency(alms) {
  let t = 0;
  for (const x of R.POTION_EFFICIENCY_TIERS) if ((alms || 1) >= x.almsLevel) t += x.bonus;
  return 1 + Math.min(t, R.POTION_EFFICIENCY_MAX_BONUS);
}

/** The kind of potion `id`: 'movement' | 'combat' | 'spirit' | 'discovery', or null. */
export function potionKind(id) {
  if (R.MOVEMENT_POTION_LOOKUP[id]) return 'movement';
  if (R.COMBAT_POTION_BOOSTS[id]) return 'combat';
  if (R.SPIRIT_POTION_LOOKUP[id]) return 'spirit';
  if (R.DISCOVERY_POTION_LOOKUP[id]) return 'discovery';
  return null;
}

/** The base duration of potion `id` before Potion Efficiency (steps, attacks, charges or tasks), or 0. */
export function baseDuration(id) {
  switch (potionKind(id)) {
    case 'movement': return R.MOVEMENT_POTION_LOOKUP[id].duration;
    case 'combat': return R.combatPotionAttacks(R.COMBAT_POTION_BOOSTS[id].tier);
    case 'spirit': return R.SPIRIT_POTION_CHARGES[id];
    case 'discovery': return R.DISCOVERY_POTION_LOOKUP[id].charges;
    default: return 0;
  }
}

/** What one potion `id` lasts when drunk at Alms level `alms`: ⌊base × potionEfficiency(alms)⌋ (the tooltip's figure). */
export const potionDuration = (id, alms) => Math.floor(baseDuration(id) * potionEfficiency(alms));

/** The Alms level of player p (1 when missing). */
export const almsOf = p => (p && p.skills && p.skills.alms && p.skills.alms.level) || 1;

/** The style queue a combat potion goes in ('melee' | 'ranged' | 'magic' | 'defensive'), or null. */
export const combatPotionStyle = id => (R.COMBAT_POTION_BOOSTS[id] ? R.COMBAT_POTION_BOOSTS[id].style : null);

/** The combat potion ids of one style queue, by tier. */
export function combatPotionsOf(style) {
  return Object.keys(R.COMBAT_POTION_BOOSTS).filter(id => R.COMBAT_POTION_BOOSTS[id].style === style).sort((a, b) => R.COMBAT_POTION_BOOSTS[a].tier - R.COMBAT_POTION_BOOSTS[b].tier);
}

/** Spirit one charge of spirit potion `id` restores at max Spirit `maxSpirit` (Constants.spiritPotionRestore). */
export function spiritRestore(id, maxSpirit) {
  const S = R.SPIRIT_POTION_LOOKUP[id];
  return S ? R.spiritPotionRestore(S.restoreMultiplier, maxSpirit || 0, S.restoreFlat) : 0;
}

/**
 * How potion `id` is made, from the recipe book (crafting.js: book.finishing = FINISHING_RECIPES) and the Brew
 * activities (ctx.ad.brew.activities): [{ kind: 'finish', uses: [{ itemId, qty }], level, xp: { skill: n } }] for a
 * finish (instant: Steven; the server does it) or [{ kind: 'activity', activityId, tier, level }] for a spirit potion,
 * which the Brew activity of the same id makes directly (its tier's product).
 */
export function potionRecipes(id, book, ad) {
  const out = [];
  for (const f of (book && book.finishing) || []) {
    if (f.resultId !== id) continue;
    const uses = [{ itemId: f.unfPotionId, qty: 1 }, { itemId: f.rawId, qty: f.rawCount || 1 }];
    if (f.procId) uses.push({ itemId: f.procId, qty: 1 });
    const xp = { brew: f.xp || 0 };
    if (f.cookXP) xp.cook = f.cookXP;
    if (f.bardXP) xp.bard = f.bardXP;
    if (f.discoverXP) xp.discover = f.discoverXP;
    out.push({ kind: 'finish', uses, level: R.TIER_LEVELS[f.tier] || 1, xp });
  }
  const a = ((ad && ad.brew && ad.brew.activities) || []).find(x => x.id === id);
  if (a) out.push({ kind: 'activity', activityId: a.id, tier: a.tier || 0, level: R.TIER_LEVELS[a.tier || 0] || 1 });
  return out;
}
