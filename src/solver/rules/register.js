// Rules the game's client does not hold: the server decides them. Everything the client does hold is read from the
// game's own modules (gameRules.js) and is not repeated here.
//
// Each rule says what is claimed, where the claim comes from, and how far it can be trusted:
//   published  the game says so itself: a wiki page, a patch note or tooltip in the client, or a client constant the
//              server applies
//   measured   read from the live game and it matched the stated formula on every reading taken (how many is said)
//   steven     the account owner's statement; not checkable in the client
//   assumed    a stated assumption, used because nothing better exists
//   unknown    open. `bound` is the value that makes the game fastest (the lower bound uses it, so the bound stays
//              valid whichever way the rule turns out); `plan` is the cautious value the route uses.
// `resolve` says how an assumed or unknown rule gets settled. No rule here may be set from one account's export data.

export const STATUSES = ['published', 'measured', 'steven', 'assumed', 'unknown'];

export const REGISTER = [
  // --- XP, pets, lucky tools ---
  { id: 'pet.gainCap', status: 'published',
    rule: 'A skill pet roll counts at most PET_BATCH_CAP (1,000) XP of one XP gain: chance = min(xp, 1000) / PET_XP_DIVISOR.',
    source: 'Client constant PET_BATCH_CAP, defined but not used by the client; Atlas systems/pets (Constants.js:1130-1152).' },
  { id: 'pet.allSkillsGainCap', status: 'unknown', bound: 'no cap', plan: 'capped at 1,000 XP per gain',
    rule: 'Whether the 1,000 XP cap per gain also applies to the All Skills Pet rolls.',
    source: 'Atlas systems/pets: "decided server-side".', resolve: 'Ask the developer.' },
  { id: 'luckyTool.gainCap', status: 'unknown', bound: 'no cap', plan: 'capped at 1,000 XP per gain',
    rule: 'Whether the 1,000 XP cap per gain applies to lucky tool and Lucky Lantern rolls.',
    source: 'Not stated by the wiki or the Atlas; the client only holds the divisors.', resolve: 'Ask the developer.' },
  { id: 'pet.kindSplit', status: 'assumed',
    rule: 'A pet hit is shiny with chance PET_SHINY_CHANCE and normal otherwise; a hit of a kind already owned gives nothing. So the normal pet arrives at 0.8 and the shiny at 0.2 of the pet rate.',
    source: "The client's own Collections estimate (_renderPets: divisor/(1-shiny) to the normal pet, divisor/shiny to the shiny).",
    resolve: 'Wiki pets-capes guide or the developer: what a duplicate hit gives.' },
  { id: 'xp.gainPastCap', status: 'steven',
    rule: 'A skill at XP_HARD_CAP (500M) still counts as gaining XP on every action, so its pet and lucky tools keep rolling.',
    source: 'Steven, 2026-12-07.' },
  { id: 'xp.bonusCap', status: 'unknown', bound: 'no cap', plan: 'capped at +75% per skill',
    rule: 'A patch note says every XP boost is capped at +75% per skill. The client adds all bonuses with no cap.',
    source: 'Client patch note; client getSkillXpBonus.', resolve: 'Compare a live XP drop with the uncapped formula once bonuses pass 75%.' },

  // --- Lucky tasks and Luck ---
  { id: 'lucky.perOption', status: 'published',
    rule: 'Every rolled task (each option of a row) rolls Lucky on its own. The row a death adds can never be Lucky.',
    source: 'Wiki guides/task-queue.' },
  { id: 'lucky.effect', status: 'published',
    rule: 'A Lucky task gives 2x XP, 2x rewards and no failed actions, at normal action speed.',
    source: 'Client patch note: "Lucky tasks no longer run at double speed. They still give 2x XP, 2x rewards and no failed actions".' },
  { id: 'lucky.progress', status: 'unknown', bound: 'one per action (twice the XP per task)', plan: 'one per action',
    rule: 'Whether a Lucky action counts one or two toward the task. One means a Lucky task pays twice a normal task\'s XP; two means it pays the same XP in half the time.',
    source: 'Steven (2026-12-07): same number of actions as a normal task. Atlas systems/actions: "resolves two actions per cooldown".',
    resolve: 'Watch one Lucky task in the live game: progress per action.' },
  { id: 'lucky.mirror', status: 'published',
    rule: 'XP earned on a Lucky task is also paid 1:1 as Luck XP. A Lucky slay task mirrors both the doubled combat-skill XP per hit and the doubled Slay XP per kill.',
    source: 'Client patch notes; wiki guides/task-queue.' },
  { id: 'lucky.mirrorPastCap', status: 'steven',
    rule: 'Lucky XP still mirrors into Luck when the task\'s skill is at XP_HARD_CAP (500M).',
    source: 'Steven, 2026-12-09.' },
  { id: 'lucky.xpOrder', status: 'unknown', bound: '2 x (1 + bonuses)', plan: '1 + bonuses + 1',
    rule: 'Whether the Lucky 2x multiplies the XP after bonuses or adds +100% to the bonus sum.',
    source: 'Atlas systems/xp: "decided on the server".', resolve: 'Read one Lucky XP drop in the live game against both formulas.' },

  // --- Task queue ---
  { id: 'queue.rollOdds', status: 'assumed',
    rule: 'The server rolls each stage of a task (skill, activity, node, mob) with the weights the client shows: 10 x 1.25^lever over the candidates.',
    source: 'Client Constants.effectiveWeight and the Skill Customize odds display; the roll itself is the server\'s.',
    resolve: 'Ask the developer; one account cannot sample enough rolls to prove it.' },
  { id: 'queue.rollRetries', status: 'unknown', bound: 'no effect', plan: 'no effect',
    rule: 'The server retries a queue roll up to QUEUE_ROLL_MAX_RETRIES (20) times; what makes a roll invalid is not published.',
    source: 'Client constant; Atlas systems/task-roll.', resolve: 'Ask the developer.' },
  { id: 'queue.fourthOption', status: 'published',
    rule: 'With the Fourth Option unlock, a new row has a FOURTH_OPTION_CHANCE (20%) chance of a fourth option, of the kind the lane toggle is on.',
    source: 'Wiki guides/task-queue; client constant.' },
  { id: 'queue.quantityRoll', status: 'unknown', bound: 'whichever spread over the range finishes fastest', plan: 'uniform over the range',
    rule: 'How a task\'s quantity is spread between quantityRange().min and .max.',
    source: 'Atlas systems/task-quantity: "server-side".', resolve: 'Ask the developer.' },
  { id: 'queue.credits', status: 'published',
    rule: 'A completed skilling task pays REROLL_CREDIT_PER_TASK_COMPLETE reroll credits; a combat task pays none.',
    source: 'Client tooltip and changelog v0.9.92.' },

  // --- First-action log entries ---
  { id: 'log.firstAction', status: 'published',
    rule: 'A gathering, processing or creating entry is stamped only by doing its activity or craft. Chest loot, Bard\'s misc raws, mob and raid drops and Barter never stamp it.',
    source: 'Wiki guides/unlocks.' },
  { id: 'log.luckyRawRolls', status: 'assumed',
    rule: 'A doubled gather (double gather, or a Lucky action) rolls the Chaos and God raw chances once per item gathered.',
    source: 'Wiki gives those rates per item gathered; not stated outright.', resolve: 'Ask the developer.' },

  // --- Slay ---
  { id: 'slay.corruptionRolls', status: 'published',
    rule: 'The kill that corrupts a mob pays its own loot roll and the corrupted re-kill pays two (three in all); on a Chaos master task every kill\'s loot rolls double.',
    source: 'Atlas systems/corruption and systems/mob-drops (developer notes).' },
  { id: 'slay.corruptionSlates', status: 'unknown', bound: 'slates inside the Chaos master doubling', plan: 'slates outside it',
    rule: 'Whether the slates\' +1% corruption each is doubled on a Chaos master task along with base, idols and talents.',
    source: 'Client constant CHAOS_CORRUPTION_MULT, applied by the server; Atlas systems/corruption.', resolve: 'Ask the developer.' },
  { id: 'slay.noRegen', status: 'steven',
    rule: 'HP does not regenerate between slay tasks.', source: 'Steven, 2026-12-08.' },

  // --- Raids ---
  { id: 'fortress.rareCurve', status: 'measured',
    rule: 'Each cleared Fortress wave rolls each unlocked band at GAUNTLET_RARE_DROP_BASE x waves into the band (wave - band start + 1).',
    source: 'Live HUD readings 2026-12-07: band T1, waves 1 to 10, every reading matched.' },
  { id: 'fortress.rareCap', status: 'assumed',
    rule: 'The band rate stops rising GAUNTLET_RARE_CAP_L (64) waves into the band, and each later band counts from its own start.',
    source: 'Client constant and the game\'s "(rate maxed)" text; Atlas systems/fortress-rares (inferred).',
    resolve: 'Read the HUD rate in a second band (T2 at wave 27 should read 7 x base) and past 64 waves into a band.' },
  { id: 'fortress.rarePick', status: 'unknown', bound: 'a hit always gives an unowned item of the band', plan: 'a hit gives a uniformly random item of the band, owned or not',
    rule: 'How a band hit picks which of the band\'s items it gives.',
    source: 'Not published.', resolve: 'Ask the developer; watch what a hit gives once several band items are owned.' },
  { id: 'chaos.specialCurve', status: 'assumed',
    rule: 'Chaos Dungeon specials roll per kill at 0.00004762 per mob (five mobs a wave) x waves into the band, capped 64 waves in, each 20-wave band on its own ramp; components and the God Gem roll at 1 / CHAOS_RAID_MATERIAL_RATE_DIV of the band rate.',
    source: 'Wiki guides/dungeons (per kill, rising with depth, 1/5 for materials); Atlas systems/chaos-dungeon (developer note for the base); a Steam guide for the ramp and cap.',
    resolve: 'Record the raid panel\'s live rate during real Chaos runs.' },
  { id: 'chaos.waves', status: 'unknown', bound: 'not usable for a bound yet', plan: 'not planned until recorded',
    rule: 'The mobs of each Chaos Dungeon wave.', source: 'Generated by the server.', resolve: 'Record real Chaos runs.' },
  { id: 'raid.clonesShareSupplies', status: 'measured',
    rule: 'Clones eat the host\'s food and spend the host\'s potion charges.',
    source: 'One recorded Feeble dungeon run, 2026-12-08; patch note "share your supplies". Steven had said they do not.' },
  { id: 'raid.party', status: 'steven',
    rule: 'Raids are run solo with clones, never with other players.', source: 'Steven, 2026-12-09.' },

  // --- Gold and Barter ---
  { id: 'bard.gold', status: 'unknown', bound: 'not usable for a bound yet', plan: '0 gold',
    rule: 'How much gold a Bard gold roll pays.', source: 'Not on the wiki or in the client.', resolve: 'Wiki or changelog; else ask the developer.' },
  { id: 'barter.panelOdds', status: 'assumed',
    rule: 'A Barter panel row is equally likely to be any resource or equipment item of the available tiers, with its price uniform in the published range.',
    source: 'Steven\'s decision, 2026-12-07: one player can never sample enough.', resolve: 'Ask the developer.' },

  // --- Quests and scrolls ---
  { id: 'quest.killStep', status: 'steven', rule: 'A quest kill step needs one kill.', source: 'Steven, 2026-12-07.' },
  { id: 'quest.visitStep', status: 'unknown', bound: 'done on arrival', plan: 'done when a task there completes',
    rule: 'Whether a quest visit step completes on arriving at the node or on finishing a task there.',
    source: 'Atlas systems/quests: "decided server-side".', resolve: 'Watch one visit step in the live game.' },
  { id: 'scroll.overLimit', status: 'unknown', bound: 'the scroll is kept', plan: 'the scroll is lost',
    rule: 'What happens to a treasure scroll rolled while that tier\'s bank limit is full.',
    source: 'Atlas systems/treasure-scrolls: "decided server-side".', resolve: 'Watch a Bard task with a full tier.' },
];

/** The rule with this id; throws on an id that is not registered, so a typo cannot pass as a rule. */
export function registered(id) {
  const r = REGISTER.find(x => x.id === id);
  if (!r) throw new Error('rules register: no rule "' + id + '"');
  return r;
}

/** Why the register is malformed, or [] when it is sound. */
export function registerFaults() {
  const out = [], seen = new Set();
  for (const r of REGISTER) {
    if (!r.id || seen.has(r.id)) out.push('duplicate or missing id: ' + r.id);
    seen.add(r.id);
    if (!STATUSES.includes(r.status)) out.push(r.id + ': status "' + r.status + '"');
    if (!r.rule || !r.source) out.push(r.id + ': needs a rule and a source');
    if (r.status === 'unknown' && !(r.bound && r.plan && r.resolve)) out.push(r.id + ': an unknown rule needs bound, plan and resolve');
    if (r.status === 'assumed' && !r.resolve) out.push(r.id + ': an assumed rule needs resolve');
  }
  return out;
}
