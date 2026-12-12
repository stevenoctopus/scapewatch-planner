// Slay fights in the simulator: the two sides of a fight as the game's own attack code is asked for them, and one
// mob's life played attack by attack.
//
// What the game publishes: the attack itself. CombatMath.computeAttack gives the hit chance, max hit, crits and
// attack interval from the two sides' levels and gear, and CombatMath.resolveAttack rolls one attack (rule
// combat.damageRoll); the simulator calls both and the rolls come from its own source (gameRules.js rollWith).
// The player's side is put together the way the game's own dashboard does it (its kill-time estimate), plus the
// gear's passives through the game's SpecialEffects module.
//
// What runs on the server and is read the cautious way (readings.js):
//   the fight's clocks: each side attacks once per interval of its own, the first a full interval after the mob
//     appears (combat.firstAttack, combat.mob); on the same moment the mob's attack comes first;
//   the mob's side: its skills and bonuses of its own attack style, its Vigor on its interval, its crits by its
//     Slay level (the published constants), its spirit never used up (combat.mob);
//   spirit: an attack spends SPIRIT_DRAIN_PER_ATTACK first and has the modifier only if some is left; a damaging
//     hit taken spends SPIRIT_DRAIN_PER_HIT_TAKEN (combat.spirit);
//   what only the server adds to the player's levels (the Slay bonus, spirit sources) is left out
//     (combat.serverBonuses);
//   a blow counts, for XP, for the HP it removed (combat.overkill); no XP share of a hit is rounded, the server
//     carries the fraction (xp.rounding).
//   auto-eat takes its bite only while a mob stands, after the mob's attack when both fall on the same moment
//     (food.autoEat; the rest of the food rules are in food.js).

import { PLAN } from './readings.js';
import { pickFood } from './food.js';
import { keeping } from './kept.js';

/**
 * One life of a mob, from the moment it appears until it or the player is out of HP.
 * player: { interval, strike(spirit, target), maxHp? }, mob: { interval, hp, strike(spirit) }: strike gives the final
 * damage of one attack (0 for a miss), told whether the PLAYER has spirit. The player's is also told its target
 * ({ hp, maxHp } of the mob) and may write on it `heal` (HP the player gets back, up to maxHp) and `next` (the share
 * of an interval to its next attack). state: { hp, spirit }, changed in place.
 * player.first: seconds to the player's first attack where that is not one interval (after a gear swap).
 * spiritLow(state): called after every event that spent spirit, once the event is resolved (spirit potions).
 * food: auto-eat, or nothing: { clock (the simulation's clock when the mob appears), cooldown (seconds between
 * bites), wants(state) (HP is at or below the eating threshold), take(state) (eat one food: the HP it gave, 0 when
 * nothing fits) }; state.biteReady is the clock time from which the next bite may be taken.
 * player.rise: { hpPct } of a resurrect worn: once in the fight a killing blow leaves that share of maxHp.
 * player.venge: { seconds, healPct } of a Vengeance worn: a blow that would kill is survived at 1 HP and that share
 * of maxHp, and the mob takes the blow's damage (a hit of the player's); then not again before `seconds` have passed
 * on the clock (`clock`: the simulation's clock when the mob appears; state.vengeReady: the clock time from which
 * it serves again).
 * What a strike may also write on its target: `delay` (the share of the mob's interval its next attack comes later),
 * `sunder` (the share of dodge and defence the mob loses, once: kept on target.foe.sundered). target.foe: this mob's
 * own marks, for the strikes of its life.
 * Returns { seconds, hits (the damage each player attack counted for), taken, attacks: { player, mob }, bites,
 * killed, died, risen? }.
 */
export function mobLife({ G, player, mob, state, readings = PLAN, food = null, spiritLow = null, clock = food ? food.clock : 0 }) {
  const out = { seconds: 0, hits: [], taken: 0, attacks: { player: 0, mob: 0 }, bites: 0, killed: false, died: false };
  const overkill = readings['combat.overkill'];
  let hp = mob.hp, nextPlayer = player.first !== undefined ? player.first : player.interval, nextMob = mob.interval;
  const marks = {}; // what specials leave on this mob
  // auto-eat: the next bite, in seconds of this life (the cooldown is kept on the simulation's clock)
  const ready = () => Math.max(0, (state.biteReady || 0) - food.clock);
  const biteWhen = now => (food && food.wants(state) ? Math.max(now, ready()) : Infinity);
  let nextBite = biteWhen(0);
  for (;;) {
    if (nextMob <= nextPlayer && nextMob <= nextBite) {
      out.seconds = nextMob; nextMob += mob.interval; out.attacks.mob++;
      const damage = mob.strike(state.spirit > 0);
      if (damage > 0) {
        state.spirit = Math.max(0, state.spirit - G.SPIRIT_DRAIN_PER_HIT_TAKEN);
        // Vengeance: a blow that would kill is survived at 1 HP and its heal, and the mob takes the blow
        if (damage >= state.hp && player.venge && clock + out.seconds >= (state.vengeReady || 0)) {
          state.vengeReady = clock + out.seconds + player.venge.seconds;
          out.taken += state.hp - 1;
          state.hp = Math.min(player.maxHp ?? Infinity, 1 + Math.floor((player.venge.healPct || 0) * (player.maxHp || 0)));
          out.hits.push(overkill ? damage : Math.min(damage, hp));
          hp -= damage;
          if (hp <= 0) { out.killed = true; return out; }
          if (spiritLow) spiritLow(state);
          nextBite = biteWhen(out.seconds);
          continue;
        }
        out.taken += damage;
        state.hp = Math.max(0, state.hp - damage);
        // a resurrect (the Nomad and Strider Wraps): the first killing blow of the fight leaves a share of max HP
        if (state.hp <= 0 && player.rise && !out.risen && player.maxHp > 0) { out.risen = true; state.hp = Math.max(1, Math.floor(player.rise.hpPct * player.maxHp)); }
        if (state.hp <= 0) { out.died = true; return out; }
        if (spiritLow) spiritLow(state);
        nextBite = biteWhen(out.seconds);
      }
      continue;
    }
    if (nextBite <= nextPlayer) {
      out.seconds = nextBite;
      if (food.take(state) > 0) {
        out.bites++;
        state.biteReady = food.clock + nextBite + food.cooldown;
        nextBite = biteWhen(nextBite);
      } else nextBite = Infinity; // nothing fit to eat until more HP is lost
      continue;
    }
    out.seconds = nextPlayer; out.attacks.player++;
    state.spirit = Math.max(0, state.spirit - G.SPIRIT_DRAIN_PER_ATTACK);
    const target = { hp, maxHp: mob.hp, foe: marks, others: 0 }, damage = player.strike(state.spirit > 0, target);
    nextPlayer += player.interval * (target.next ?? 1);
    if (target.delay > 0) nextMob += mob.interval * target.delay; // Pinning Bolt
    if (target.sunder > 0 && marks.sundered === undefined) marks.sundered = target.sunder; // Sunder
    if (target.heal > 0) { // what the strike gave back (a special)
      state.hp = Math.min(player.maxHp ?? Infinity, state.hp + target.heal);
      nextBite = biteWhen(out.seconds);
    }
    out.hits.push(overkill ? damage : Math.min(damage, hp));
    hp -= damage;
    if (spiritLow) spiritLow(state);
    if (hp <= 0) { out.killed = true; return out; }
  }
}

/**
 * The odds of a fight by many lives of the mob: an ESTIMATE for whoever plans (the simulation itself plays every
 * fight roll by roll). `sheet`: fightSheet()'s result. Each life is rolled from a source of this function's own
 * (`seed`); the game's rolls go back to whoever had them. No potion is bought for a life. Every strike, the
 * player's or the mob's, is rolled on luck of its own, made from the seed, the life's number, the side and the
 * strike's number: two states of an account meet the same luck strike by strike, however many rolls a strike
 * takes, so what they differ by is told far more closely than either's own figures (with one luck for all the
 * lives a level more of Strike, worth under 1% of a kill, came out 3% up or down; now 0.4 to 0.7%).
 * Without `food` each life starts at full HP and nothing is eaten. With `food` ({ foods: [{ id, heal }] (as much of
 * each as is asked), cooldown (seconds between bites), threshold (the share of max HP at or below which auto-eat
 * bites), maxWaste (food.js pickFood) }) the lives follow one another as the kills of a slay task do: HP is carried
 * from one life to the next (it does not come back between kills) and auto-eat bites while a mob stands; a death
 * starts the next life at full HP. Spirit starts full in every life either way.
 * Returns { seconds (mean of a life, to the kill or the death), taken (mean HP lost in a life), dealt (mean damage
 * dealt), eaten (mean HP food gave back in a life), bites ({ food id: the mean bites of it in a life }), short (the HP the last life
 * ended below full, by the life: food still owed for what was lost), killed (the share of lives the mob lost), attacks ({ player,
 * mob }: the mean attacks of a life on either side, hits or not), worst (the hardest blow the mob landed), hardest (the most HP one life cost), lives }.
 * `tasks` (with `food`): [the kills of a slay task, ...]: the lives are those tasks' kills, one task after the
 * other, each entered at full HP: the HP a task ends below full is not owed in food (`short` is 0) and is told as
 * `rest`, by the life: what the account gets back for nothing before its next task (a successful skilling action
 * gives 1 HP, rule combat.spirit).
 */
export function fightOdds(game, sheet, { lives = 200, seed = 1, readings = PLAN, food = null, tasks = null, untilDeath = false } = {}) {
  if (tasks && !food) throw new Error('fight: tasks are told with food');
  if (tasks) lives = tasks.reduce((t, n) => t + n, 0);
  const ends = new Set(); let rest = 0, worst = 0, hardest = 0;
  if (tasks) { let at = 0; for (const n of tasks) ends.add(at += n); }
  let a = seed >>> 0;
  const own = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296; };
  const was = game.rollWith(own), out = { seconds: 0, taken: 0, dealt: 0, eaten: 0, bites: {}, killed: 0, attacks: { player: 0, mob: 0 }, lives };
  const fresh = () => ({ hp: sheet.maxHp, spirit: sheet.maxSpirit });
  const larder = food ? food.foods.map(f => ({ ...f, held: Infinity })) : [];
  let state = fresh(), clock = 0;
  try {
    for (let i = 0; i < lives; i++) {
      if (!food) state = fresh(); else state.spirit = sheet.maxSpirit;
      const eat = food && {
        clock, cooldown: food.cooldown, wants: s => s.hp <= food.threshold * sheet.maxHp + 1e-9,
        take(s) {
          const id = pickFood(larder, sheet.maxHp - s.hp, food.maxWaste);
          if (id === null) return 0;
          const before = s.hp;
          s.hp = Math.min(sheet.maxHp, s.hp + larder.find(f => f.id === id).heal);
          out.eaten += s.hp - before; out.bites[id] = (out.bites[id] || 0) + 1;
          return s.hp - before;
        },
      };
      // each strike on luck of its own: the source starts anew from the seed, the life, the side and the strike's number
      let mine = 0, theirs = 0;
      const anew = (side, k) => { a = (Math.imul(seed >>> 0, 0x9E3779B1) ^ Math.imul(i + 1, 0x85EBCA6B) ^ Math.imul(side * 1000003 + k + 1, 0xC2B2AE35)) >>> 0; };
      const player = { ...sheet.player, strike: (...args) => { anew(1, mine++); return sheet.player.strike(...args); } };
      const mob = { ...sheet.mob, strike: (...args) => { anew(2, theirs++); const blow = sheet.mob.strike(...args); if (blow > worst) worst = blow; return blow; } };
      const life = mobLife({ G: game.G, player, mob, state, readings, food: eat || null });
      out.attacks.player += life.attacks.player; out.attacks.mob += life.attacks.mob;
      if (life.taken > hardest) hardest = life.taken;
      out.seconds += life.seconds; out.taken += life.taken; out.dealt += life.hits.reduce((t, h) => t + h, 0); out.killed += life.killed ? 1 : 0;
      clock += life.seconds;
      // (untilDeath: the caller asks only whether the account lives through them all; the lives end at the first
      // death, and what is returned is `stopped`, its sums those of the lives played over all the lives asked)
      if (life.died && untilDeath) { out.stopped = true; break; }
      if (life.died) state = fresh();
      if (ends.has(i + 1)) { rest += sheet.maxHp - state.hp; state.hp = sheet.maxHp; }
    }
  } finally { game.rollWith(was); }
  for (const k of ['seconds', 'taken', 'dealt', 'eaten', 'killed']) out[k] /= lives;
  out.attacks.player /= lives; out.attacks.mob /= lives;
  for (const id of Object.keys(out.bites)) out.bites[id] /= lives;
  out.short = food && !tasks ? (sheet.maxHp - state.hp) / lives : 0;
  out.worst = worst; out.hardest = hardest; out.lives = lives;
  if (tasks) out.rest = rest / lives;
  return out;
}

/**
 * The XP of one blow of `damage`: { skill: XP }. skills: { acc, str } of the style fought with; train: 'acc' or
 * 'str', the XP toggle; bonus(skill): the skill's XP bonus; lucky: on a Lucky slay task.
 */
export function combatXp(G, damage, { skills, train, bonus, lucky = false, readings = PLAN }) {
  const chosen = skills[train], second = train === 'acc' ? 'dodge' : 'defend';
  const luck = lucky ? G.LUCK_TASK_XP_MULT - 1 : 0;
  const share = (skill, mult, doubled) => {
    const b = bonus(skill);
    if (!doubled) return mult * damage * (1 + b);
    return readings['lucky.xpOrder'] === 'mult' ? mult * damage * (1 + b) * (1 + luck) : mult * damage * (1 + b + luck);
  };
  const all = lucky && readings['combat.luckyShares'] === 'all';
  return {
    [chosen]: share(chosen, G.COMBAT_XP_CHOSEN_MULTIPLIER, lucky),
    life: share('life', G.COMBAT_XP_LIFE_MULTIPLIER, all),
    [second]: share(second, G.COMBAT_XP_SECONDARY_MULTIPLIER, all),
  };
}

/**
 * The two sides of a fight between the account on the client copy `d` and `mob` (a mobs.json stat block).
 * loadout: the equipment loadout fought with. held(itemId): how many of an item the account has (for ammo).
 * corrupted: the stat multiplier of a corrupted mob (rule slay.corruptedStats), or nothing. potionUse: the potion
 * switch that counts, 'combat' or 'raid'.
 * Returns { player: { interval, strike(spirit, target), maxHp, rise, venge }, mob: { interval, hp, swings, strike(spirit, { crit, taunted }) }, skills: { acc, str },
 * potionStyle (the potion queue of the style fought with), ammo
 * (the ammo item an attack uses, or null), maxHp, maxSpirit, rise (the resurrect worn: { hpPct, allyHealPct }, or
 * null), aim (the target its special always strikes, as the special names it, or null), venge (the Vengeance worn:
 * { seconds (its cooldown), healPct }, or null) }. `spirit` is whether the player has spirit left.
 * A strike's target, where the caller knows it: { hp, maxHp, others (how many other enemies stand), foe (the mob's own
 * marks for the fight: `sundered`, `spirit`), memo (what the member keeps from attack to attack) }.
 * The sheet holds the account as it is when it is built: build a new one after a level or an unlock is gained.
 */
export function fightSheet(d, G, modules, mob, { loadout, held = () => 0, corrupted = 0, potionUse = 'combat', readings = PLAN } = {}) {
  const { CombatMath, SpecialEffects } = modules;
  const stats = d.computeLoadoutStats(loadout);
  const style = G.resolveCombatStyle(stats.attackStyle, loadout), map = G.COMBAT_STYLE_MAP[style];
  if (!map) throw new Error('fight: no combat style ' + style);
  const worn = d.equipmentLoadouts && d.equipmentLoadouts[loadout] || null;
  const level = skill => (d.skills[skill] ? d.skills[skill].level : 1);
  // combat potions count unless the player has switched them off for this kind of fight (`potionUse`: 'combat' or 'raid')
  const potions = d.combatPotionUse && d.combatPotionUse[potionUse] === false ? {} : d.getPotionBoosts(), talents = d.getTalentCombat();
  const ammoItem = worn && worn.ammo && d.itemsData && d.itemsData[worn.ammo] && d.itemsData[worn.ammo].ammoType === map.ammoType ? worn.ammo : null;
  const usesAmmo = !!map.ammoType;
  const extra = readings['combat.serverBonuses'] || 0; // spirit sources only the server counts
  // the mob, with a corrupted one's stats raised
  const grown = x => (corrupted ? Math.ceil((x || 0) * corrupted - 1e-9) : x || 0);
  const mobSpirit = !!readings['combat.mob'].spirit;
  const own = G.COMBAT_STYLE_MAP[mob.attackStyle];
  if (!own) throw new Error('fight: no combat style ' + mob.attackStyle + ' for a mob');

  // the account's side is read once: a sheet is the account as it is now (only spirit and the ammo held move
  // within a fight), so a level or an unlock gained calls for a new sheet
  const attack = {
    spiritCapePetBonus: extra, usesAmmo,
    maxHitBonus: talents.maxHitBonus || 0, minHitBonus: talents.minHitBonus || 0, weaponSpeed: stats.attackSpeed,
    acc: { level: level(map.accSkill), equipBonus: stats[map.accBonus] || 0, potion: potions[map.accSkill] || 0, cape: d.getCombatBonus(map.accSkill) },
    str: { level: level(map.strSkill), equipBonus: stats[map.strBonus] || 0, potion: potions[map.strSkill] || 0, cape: d.getCombatBonus(map.strSkill) },
    vigor: { level: level('vigor'), bonuses: d.getCombatBonus('vigor') },
    crit: { sources: d.getCritSources(), chanceBonus: talents.critChanceBonus || 0, damageMultBonus: talents.critDamageMultBonus || 0 },
    ...SpecialEffects.attackerPassives(worn, d.itemsData),
  };
  const attacker = spirit => ({ ...attack, spirit, hasAmmo: !usesAmmo || (!!ammoItem && held(ammoItem) > 0) });
  const wholeDefence = { spirit: mobSpirit, dodge: { level: grown(mob.dodge), equipBonus: grown(mob[map.defBonus]) }, defend: { level: grown(mob.defend) } };
  const mobAttack = {
    spirit: mobSpirit, usesAmmo: false, hasAmmo: true, weaponSpeed: mob.attackSpeed,
    acc: { level: grown(mob[own.accSkill]), equipBonus: grown(mob[own.accBonus]) },
    str: { level: grown(mob[own.strSkill]), equipBonus: grown(mob[own.strBonus]) },
    vigor: { level: grown(mob.vigor) },
    crit: { sources: 0, chanceBonus: G.mobCritChance(mob.slayLevel) - G.critChance(0), damageMultBonus: (G.mobCritDamageMult(mob.slayLevel) - G.critDamageMult(0)) / 100 },
  };
  const sureCrit = { ...mobAttack, crit: { ...mobAttack.crit, chanceBonus: mobAttack.crit.chanceBonus + 1 } };
  const defence = {
    spiritCapePetBonus: extra,
    dodge: { level: level('dodge'), equipBonus: stats[own.defBonus] || 0, potion: potions.dodge || 0, cape: d.getCombatBonus('dodge') },
    defend: { level: level('defend'), potion: potions.defend || 0, cape: d.getCombatBonus('defend') },
    ...SpecialEffects.defenderPassives(worn, d.itemsData),
  };
  const defender = spirit => ({ ...defence, spirit });
  // (an attack drawn by a Taunt meets that much more dodge and defence: levels and gear alike, as this reads it)
  const taunted = (spirit, by) => { const x = defender(spirit), up = v => Math.floor((v || 0) * (1 + by));
    return { ...x, dodge: { ...x.dodge, level: up(x.dodge.level), equipBonus: up(x.dodge.equipBonus) }, defend: { ...x.defend, level: up(x.defend.level) } }; };
  // The special worn (rule combat.specials: the server runs them; here each is played as its published text and
  // numbers say, an estimate). The game decides which one counts for the weapon and style (getTriggered).
  const triggered = trigger => (SpecialEffects.getTriggered
    ? SpecialEffects.getTriggered(worn || {}, d.itemsData, { trigger, weaponStyle: style, weaponId: (worn && worn.mainhand) || '' }).map(x => x.special).filter(x => x && x.params) : []);
  const onAttack = triggered('onAttack'), onHit = triggered('onHit'), onDefend = triggered('onDefend'), onCrit = triggered('onCrit');
  const one = (list, ...effects) => list.find(x => effects.includes(x.effect));
  const again = one(onHit, 'extra_strike', 'double_shot'), ambush = one(onHit, 'full_hp_strike'), execute = one(onHit, 'execute'), pierce = one(onHit, 'pct_hp_damage'), cleave = one(onHit, 'cleave');
  const force = one(onAttack, 'force_hit'), scent = one(onAttack, 'missing_hp_crit'), momentum = one(onAttack, 'momentum'), bulwark = one(onDefend, 'damage_reduction');
  const taunt = one(onCrit, 'taunt'), sunder = one(onCrit, 'sunder'), pin = one(onHit, 'pin'), steady = one(onAttack, 'steady_aim'), arc = one(onHit, 'arc'), siphon = one(onHit, 'soul_siphon');
  const lethal = one(triggered('onLethal'), 'vengeance');
  const venge = lethal ? { seconds: (lethal.params.cooldownMs || 0) / 1000, healPct: lethal.params.healPct || 0 } : null;
  // the enemy a special always strikes ("always strike the lowest-health enemy"), and the resurrect worn
  const aim = [...onAttack, ...onHit, ...onCrit].map(x => x.params.targeting).find(Boolean) || null;
  const risen = SpecialEffects.getPassive ? SpecialEffects.getPassive(worn || {}, d.itemsData, 'resurrect') : null;
  const rise = risen && risen.params && risen.params.hpPct > 0 ? { hpPct: risen.params.hpPct, allyHealPct: risen.params.allyHealPct || 0 } : null;
  if (bulwark) defence.postReduction = Math.max(defence.postReduction || 0, bulwark.params.reduction || 0); // after the normal reduction: the game's own postReduction
  const roll = modules.rollNow || Math.random, landed = blow => (blow.outcome ? blow.outcome !== 'miss' : blow.finalDamage > 0);
  const kept = { attacks: 0 }; // what a member keeps from attack to attack (a party's member brings its own: target.memo)
  const maxHp = d.getEffectiveMaxHP();
  // One attack of the player. target: { hp, maxHp } of the mob struck, where the caller knows it; what the attack does
  // besides its damage is written on it: heal (HP the attacker gets back), splash (damage every OTHER enemy takes),
  // next (the share of an interval to the attacker's next attack), taunt, delay (the share of its interval the mob's
  // next attack comes later), sunder (the share of dodge and defence every enemy standing loses, once), arcs (damage
  // to one more enemy each).
  // a mob that carries a Sunder's mark defends with that share less dodge, defence and defensive gear (what is left is
  // rounded up, as a mob's stats are)
  const less = (x, by) => Math.ceil((x || 0) * (1 - by) - 1e-9);
  const sundered = by => ({ ...wholeDefence, dodge: { level: less(wholeDefence.dodge.level, by), equipBonus: less(wholeDefence.dodge.equipBonus, by) }, defend: { level: less(wholeDefence.defend.level, by) } });
  const strike = (spirit, target) => {
    const a = attacker(spirit);
    const memo = (target && target.memo) || kept;
    const marks = target && target.foe, mobDefence = marks && marks.sundered > 0 ? sundered(marks.sundered) : wholeDefence;
    if (force && (memo.attacks = (memo.attacks || 0) + 1) % force.params.every === 0) a._forceHit = true; // Sure Strike: the game's own switch
    if (scent && target && target.maxHp > 0) { // Bloodscent: by the share of its HP the target has lost
      const lost = Math.max(0, 1 - target.hp / target.maxHp);
      a.crit = { ...a.crit, chanceBonus: a.crit.chanceBonus + (scent.params.critChancePerMissing || 0) * lost, damageMultBonus: a.crit.damageMultBonus + (scent.params.critDmgPerMissing || 0) * lost };
    }
    const first = CombatMath.resolveAttack(a, mobDefence);
    let blow = first, damage = first.finalDamage;
    if (steady) { // Steady Aim: each hit in a row on one target adds its share to the next, up to its stacks
      const row = memo.steady || (memo.steady = { foe: marks, stacks: 0 });
      if (row.foe !== marks) { row.foe = marks; row.stacks = steady.params.persistHalf ? Math.floor(row.stacks / 2) : 0; } // another target
      if (landed(first)) {
        damage = Math.floor(damage * (1 + (steady.params.dmgPerStack || 0) * row.stacks));
        row.stacks = Math.min(steady.params.maxStacks || 0, row.stacks + 1);
      } else row.stacks = 0;
    }
    // Dual Wield, Double Shot: `chance` to strike again for `dmgMult` of a strike's damage; the extra strike rolls to
    // hit like any other and can strike again `chain` times
    for (let extra = 0; again && landed(blow) && extra <= (again.params.chain || 0) && roll() < again.params.chance; extra++) {
      blow = CombatMath.resolveAttack(attacker(spirit), mobDefence);
      damage += Math.floor(blow.finalDamage * (again.params.dmgMult ?? 1));
    }
    if (target && landed(first) && damage > 0) {
      if (pierce) { // Piercing Shot: a share of the target's max HP more, up to a multiple of the max hit
        const cap = pierce.params.capMaxHit !== undefined && first.maxHit !== undefined ? pierce.params.capMaxHit * first.maxHit : Infinity;
        damage += Math.min(Math.floor((pierce.params.dmgPct || 0) * target.maxHp), cap);
      }
      if (ambush && target.hp >= target.maxHp) { // Ambush: the first hit to damage an enemy at full HP
        damage += Math.floor((ambush.params.dmgPct || 0) * target.maxHp);
        target.heal = Math.floor((ambush.params.healPct || 0) * maxHp);
      }
      if (cleave && roll() < cleave.params.chance) { // Cleave, Nova: every enemy takes a share of the damage
        target.splash = Math.floor((cleave.params.splash || 0) * damage);
        if (cleave.params.primaryToo) damage += target.splash;
      }
      if (taunt && first.crit) { // Taunt: a crit strikes every other enemy for a share and draws their next attacks
        target.splash = Math.floor((taunt.params.aoe || 0) * damage);
        target.taunt = true;
      }
      if (siphon && marks) { // Soul Siphon: a share of the spirit the mob has left is drained and dealt as damage
        const has = marks.spirit !== undefined ? marks.spirit : grown(mob.spirit), drained = Math.floor((siphon.params.spiritPct || 0) * has);
        marks.spirit = has - drained;
        damage += Math.floor((siphon.params.dmgMult ?? 1) * drained);
      }
      if (arc && target.others > 0) { // Arc: on its chance another enemy takes a share of the cast, and so on down its chain
        const arcs = [];
        for (let n = 0; n <= (arc.params.chain || 0) && roll() < arc.params.chance; n++) arcs.push(Math.floor((arc.params.dmgMult ?? 1) * damage));
        if (arcs.length) target.arcs = arcs;
      }
      if (sunder && first.crit) { // Sunder: a crit is split evenly over every enemy standing, and each is marked
        const each = Math.floor(damage / (1 + (target.others || 0)));
        if (target.others > 0) { damage = each; target.splash = each; }
        target.sunder = sunder.params.defReduction || 0;
      }
      // Execute: a hit that leaves the enemy under the share of its HP finishes it
      if (execute && target.hp - damage < execute.params.hpThreshold * target.maxHp) damage = Math.max(damage, target.hp);
    }
    if (momentum && target) target.next = 1 - ((landed(first) ? momentum.params.hitReduction : momentum.params.missReduction) || 0); // Momentum
    if (pin && target && landed(first)) target.delay = (first.crit ? pin.params.delayCrit : pin.params.delayHit) || 0; // Pinning Bolt
    return damage;
  };
  // `key`: everything the two sides and their strikes are made of, as text: the figures read from the account and
  // the mob above, the specials worn with their numbers, and whether there is ammo to shoot. Two sheets with one
  // key fight alike blow for blow on the same luck, whatever else the two accounts differ by (a Fish level, an
  // entry of the log that no fight reads). A part that is no plain figure would be lost from the text: refused.
  const plain = (k, v) => { if (typeof v === 'function') throw new Error('fight: a sheet part that is no figure (' + k + ')'); return v === undefined ? null : v; };
  const key = JSON.stringify([style, attack, defence, wholeDefence, mobAttack, talents.attackSpeedPct || 0, usesAmmo, ammoItem, !usesAmmo || (!!ammoItem && held(ammoItem) > 0),
    [again, ambush, execute, pierce, cleave, force, scent, momentum, bulwark, taunt, sunder, pin, steady, arc, siphon, lethal], aim, rise,
    maxHp, d.getEffectiveMaxSpirit(), grown(mob.life), grown(mob.spirit), mob.bossSwings || 1, G.LIFE_HP_MULT, corrupted || 0], plain);
  return {
    key,
    player: {
      interval: CombatMath.computeAttack(attacker(true), wholeDefence).attackInterval * (1 - (talents.attackSpeedPct || 0) / 100),
      strike, maxHp, rise, venge,
    },
    mob: {
      interval: CombatMath.computeAttack(mobAttack).attackInterval,
      hp: grown(mob.life) * G.LIFE_HP_MULT,
      // crit: the swing is a crit whenever it hits (a boss's first swing)
      strike: (spirit, { crit = false, taunted: drawn = false } = {}) => CombatMath.resolveAttack(crit ? sureCrit : mobAttack, drawn && taunt ? taunted(spirit, taunt.params.dodgeDefend || 0) : defender(spirit)).finalDamage,
      swings: mob.bossSwings || 1,
    },
    skills: { acc: map.accSkill, str: map.strSkill }, potionStyle: map.potionStyle,
    ammo: usesAmmo ? ammoItem : null, rise, aim, venge,
    maxHp: d.getEffectiveMaxHP(), maxSpirit: d.getEffectiveMaxSpirit(),
  };
}

/**
 * The dry runs behind raidOdds, one by one: `runs` runs of the raid (sim.raid's results, each with `used`), the
 * account left as it was. `until`: the wave a Chaos Dungeon run is reset at; `from`: the number of the first run
 * (0 unless told: the runs after the ones another call played). Each run is played on luck of its own,
 * made from `seed` and the run's number, and the waves of a Chaos Dungeon run on another luck made the same way:
 * run i meets the same waves whatever the party is and however the runs before it went. Two states of an account
 * are so compared on the same waves (most of what one run differs from another by is its waves: on an account
 * tried with Dual Wield worn and not, what the two differed by in the seconds to wave 10 moved a seventh as much
 * from run to run as on one luck for all the runs). Each state's own figures are as far from the truth as before.
 * Every run starts fresh (play.js raid's `fresh`): the host at full HP and with no spirit, whatever the account
 * stands at. These are the runs of a plan, one after another of their kind: the HP a run ends short by is owed
 * in food before the next (`short`), and nothing gives spirit back between runs. (The HP an account stands at
 * says nothing of that: in a chain, whose steps are planned and not played, it is the HP of the account the
 * chain began with, 20 of 140 HP at level 70, and every run began by eating five members up from it.)
 */
export function raidRuns(game, sim, raidId, { runs = 20, seed = 1, stock = null, only = false, until = Infinity, from = 0 } = {}) {
  if (sim.touch) sim.touch(); // whoever asks may have changed the account from outside the simulator
  const luck = (i, k) => {
    let a = (Math.imul(seed >>> 0, 0x9E3779B1) ^ Math.imul(i + 1, 0x85EBCA6B) ^ Math.imul(k + 1, 0xC2B2AE35)) >>> 0;
    return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296; };
  };
  const was = game.rollWith(luck(0, 0)), out = [];
  try {
    // (a dry run pays and rolls nothing, so what the account owns stands through all of them: the game's sum of
    // the combat bonus, asked for every sheet of every member, is asked once for each skill: kept.js)
    const play = () => { for (let i = from; i < from + runs; i++) { const own = luck(i, 0); game.rollWith(own); out.push(sim.raid(raidId, { dry: { uniform: own, waves: luck(i, 1), stock, only, fresh: true }, until })); } };
    if (sim.d) keeping(sim.d, play, ['getCombatBonus']); else play();
  } finally { game.rollWith(was); }
  return out;
}

/**
 * The odds of a dungeon run for the account of `sim` as it stands (its levels, gear, food, ammo and potions): an
 * ESTIMATE for whoever plans, by `runs` dry runs (play.js raid with `dry`: nothing of them is paid, used up or
 * kept) rolled from a source of this function's own (`seed`); the game's rolls and the simulation's luck go back
 * to whoever had them. Each run starts from what the account holds, so food eaten in one run is there again in the
 * next, and fresh (raidRuns): at full HP and with no spirit. Returns { cleared (the share of runs cleared), wiped, seconds (mean of a run, cleared or not), died (the
 * host's deaths a run), bites (food eaten a run, by the whole party), short (the HP the host ends a run below full), share (the host's mean share of the damage),
 * xp (the Delve XP a run pays on average, cleared or not),
 * used ({ item: mean count a run uses up: food, ammo }), spent ({ potion queue: mean charges a run spends }), times (the seconds of each run that cleared, shortest
 * first), runs }. `stock`: { item: count } put at hand for these runs
 * alone (the odds with food the account does not hold yet); `only`: that stock is all the food of the runs, the
 * food the account holds left out. Throws what the run throws (a dungeon the account
 * cannot enter).
 */
export function raidOdds(game, sim, raidId, { runs = 20, seed = 1, stock = null, only = false } = {}) {
  const out = { cleared: 0, wiped: 0, seconds: 0, died: 0, bites: 0, share: 0, xp: 0, short: 0, used: {}, spent: {}, times: [], runs };
  for (const r of raidRuns(game, sim, raidId, { runs, seed, stock, only })) {
    for (const [id, n] of Object.entries(r.used)) out.used[id] = (out.used[id] || 0) + n / runs;
    for (const [queue, n] of Object.entries(r.spent || {})) out.spent[queue] = (out.spent[queue] || 0) + n / runs;
    if (r.completed) out.times.push(r.seconds);
    out.cleared += r.completed ? 1 : 0; out.wiped += r.wiped ? 1 : 0; out.seconds += r.seconds; out.died += r.died; out.bites += r.bites; out.share += r.share; out.xp += r.xp; out.short += r.short || 0;
  }
  for (const k of ['cleared', 'wiped', 'seconds', 'died', 'bites', 'share', 'xp', 'short']) out[k] /= runs;
  out.times.sort((x, y) => x - y);
  return out;
}
