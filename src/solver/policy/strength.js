// What it takes to beat a mob: the fight levels (and the Slay level to be sent to it) as steps of an order of
// milestones (order.js).
//
// Fights pay their XP by the damage dealt (sim/fight.js combatXp): to the skill trained (the accuracy or the
// strength skill of the style fought with), to Life, and to Dodge beside an accuracy skill or Defend beside a
// strength skill. So the levels an account can have are a matter of how much damage it has dealt and how it split
// the training; the least damage after which it lives through the mob's fights (plan.js fightOf: the kills of a
// slay task, with the food its levels reach eaten) is what the mob asks of it.
// An ESTIMATE for the order search: the odds are sampled (seeded: the same account gives the same answer), damage
// stands in for the time of the fights that deal it (the order's plan counts that time at the account's own
// rates), a few splits are tried, and the XP is taken at today's XP bonus without a Lucky task's doubling.
import { combatXp, fightSheet, raidOdds, raidRuns } from '../sim/fight.js';
import { wear } from '../sim/gear.js';
import { xpBonus } from '../sim/xp.js';
import { PLAN } from '../sim/readings.js';
import { keeping } from '../sim/kept.js';
import { registered } from '../rules/register.js';
import { fightOf, masterLevel, raidFood, raidFoods, fortressOf, withoutRaidPotions, BEATEN, CLEARS } from './plan.js';

const SPLITS = [0.5, 0.25, 0.75, 0, 1];

// The least damage after which `beats()` holds for the account of `sim` (wearing `wearing`), over a few splits of
// the training: { damage, split, levels } (damage 0, split null where it holds as the account is), or null when
// no more than `most` damage does it. style(): the skills of the style fought with, asked in what is worn.
function leastDamage(game, data, sim, { wearing, most, within, splits, readings, style: styleOf, beats }) {
  const { G } = game, d = sim.d, skills = sim.account.skills;
  const levelOf = (skill, xp) => { let l = skills[skill].level; while (data.xpTable[l + 1] !== undefined && data.xpTable[l + 1] <= xp + 1e-6) l++; return l; };
  const worn = d.equipmentLoadouts;
  // (the trials change levels and nothing else: the game's sums over what the account owns, its combat bonus and the
  // tools and XP bonus behind the making time of its food, are asked once for each skill: sim/kept.js)
  return keeping(d, () => {
  try {
    if (wearing) { d.equipmentLoadouts = structuredClone(worn); for (const id of [].concat(wearing)) wear(d, G, () => 1, sim.loadout, id, readings); }
    const style = styleOf();
    // (a skill's XP bonus is the same in every trial: each reads it from the account as it is and puts the account back)
    const bonuses = new Map(), bonus = skill => { if (!bonuses.has(skill)) bonuses.set(skill, xpBonus(d, G, skill, readings)); return bonuses.get(skill); };
    // whether it holds once `damage` has been dealt, `split` of it trained on the accuracy skill
    // (asked once for each set of levels: two amounts of damage that bring the same levels are the same account,
    // and past the top level every amount is)
    const asked = new Map();
    const trial = (damage, split) => {
      const gain = {}, was = {}, levels = {};
      for (const [train, share] of [['acc', split], ['str', 1 - split]]) {
        if (!(share > 0)) continue;
        for (const [skill, xp] of Object.entries(combatXp(G, damage * share, { skills: style, train, bonus, readings }))) gain[skill] = (gain[skill] || 0) + xp;
      }
      try {
        for (const [skill, xp] of Object.entries(gain)) {
          was[skill] = { level: skills[skill].level, xp: skills[skill].xp };
          const level = levelOf(skill, skills[skill].xp + xp);
          if (level > skills[skill].level) levels[skill] = level;
          skills[skill].xp += xp; skills[skill].level = level;
        }
        const key = JSON.stringify(Object.entries(levels).sort());
        if (!asked.has(key)) asked.set(key, beats());
        return { ok: asked.get(key), levels };
      } finally { for (const [skill, w] of Object.entries(was)) Object.assign(skills[skill], w); }
    };
    if (trial(0, 0.5).ok) return { damage: 0, split: null, levels: {} };
    let best = null;
    for (const split of splits) {
      // double the damage until it holds (no further than the best split so far), then halve the gap
      const cap = best ? best.damage : most;
      let lo = 0, hi = Math.min(500, cap), at = trial(hi, split);
      while (!at.ok && hi < cap) { lo = hi; hi = Math.min(cap, hi * 2); at = trial(hi, split); }
      if (!at.ok) continue;
      while (hi - lo > within * hi) {
        const mid = (lo + hi) / 2, t = trial(mid, split);
        if (t.ok) { hi = mid; at = t; } else lo = mid;
      }
      if (!best || hi < best.damage) best = { damage: hi, split, levels: at.levels };
    }
    return best;
  } finally { d.equipmentLoadouts = worn; }
  });
}

/**
 * What the account of `sim` needs to beat the mob of slay task `taskId` with what it wears (or wearing `wearing`,
 * an item id, on the loadout it fights with). Returns { damage (the least found, 0 when it beats the mob as it
 * is), split (the share of the damage trained on the accuracy skill; null for no damage), levels: { skill: level }
 * (the levels that damage brings, where above the account's), steps: [{ skill, level }] (those, and the Slay level
 * the mob and its master ask where the account is below it) }, or null when no more than `most` damage does it.
 * The least damage is found to within `within` (a share of it). The account is left as it was.
 */
export function strengthFor(game, data, sim, taskId, { wearing = null, most = 5e6, within = 0.05, splits = SPLITS, readings = PLAN } = {}) {
  const skills = sim.account.skills, e = data.encounters.find(x => x.taskId === taskId);
  if (!e) throw new Error('strength: no slay task ' + taskId);
  const best = leastDamage(game, data, sim, { wearing, most, within, splits, readings, style: () => fightOf(game, data, sim, e, { readings }).skills, beats: () => fightOf(game, data, sim, e, { readings }).killed >= BEATEN });
  const slay = Math.max(e.slayRequired || 1, masterLevel(game, e));
  const gate = Number.isFinite(slay) && slay > skills.slay.level ? [{ skill: 'slay', level: slay }] : [];
  return best && { ...best, steps: [...Object.entries(best.levels).map(([skill, level]) => ({ skill, level })), ...gate] };
}

// What a dungeon asks: leastDamage for `beats`, the trials played as if the account had the Slay and Delve levels
// the raid asks, which are steps where it is below them.
function raidNeed(game, data, sim, raid, beats, { wearing, most, within, splits, readings }) {
  const skills = sim.account.skills;
  const asks = [['slay', raid.slayLevelRequired || 1], ['delve', raid.delveLevelRequired || 1]].filter(([skill, level]) => level > skills[skill].level);
  const was = asks.map(([skill]) => ({ ...skills[skill] }));
  let best;
  try {
    for (const [skill, level] of asks) Object.assign(skills[skill], { level, xp: data.xpTable[level] });
    const mob = Object.values(data.mobTypes)[0];
    best = leastDamage(game, data, sim, { wearing, most, within, splits, readings, beats,
      style: () => fightSheet(sim.d, game.G, game.modules, mob, { loadout: sim.loadout, held: id => sim.items.get(id) || 0, readings }).skills });
  } finally { asks.forEach(([skill], i) => Object.assign(skills[skill], was[i])); }
  return best && { ...best, steps: [...Object.entries(best.levels).map(([skill, level]) => ({ skill, level })), ...asks.map(([skill, level]) => ({ skill, level }))] };
}

/**
 * The share of its dry runs a dungeon's gate asks the account to clear. A rule of thumb: a plan counts a dungeon
 * as the account's own from one clear in its twenty runs, but what stands behind a dungeon is run again and again
 * (a Tablet is a hundred clears and more, a rare one drop in many), and at one clear in twenty every clear costs
 * twenty runs with their food; and the account a chain brings up a gate's rungs is a little other than the one
 * the gate was tried on (training Strike pays Dodge too), so that one clear in twenty is there or not by luck.
 */
export const CLEARED = 0.5;

/**
 * What the account of `sim` needs to clear tiered dungeon `raidId` with what it wears (or wearing `wearing`): the
 * same reading as strengthFor, by the plan's own dry runs of a dungeon (plan.js raidsOf: `runs` of them, on the
 * food that heals most of those worth carrying, raidFoods, and no other): at least `share` (CLEARED) of them
 * cleared. steps: the levels the damage brings, and the Slay and Delve levels the dungeon asks where the account
 * is below them (the trials are played as if it had them). Null when no more than `most` damage does it. The
 * account is left as it was.
 */
export function clearFor(game, data, sim, raidId, { wearing = null, most = 5e6, within = 0.05, splits = SPLITS, readings = PLAN, runs = 20, share = CLEARED } = {}) {
  const raid = (data.raids || []).find(r => r.id === raidId && !r.endless && r.bossWave);
  if (!raid) throw new Error('strength: no tiered dungeon ' + raidId);
  const beats = () => { const food = raidFoods(game, sim, readings)[0]; return raidOdds(game, sim, raidId, { runs, stock: food ? { [food.id]: 1000 } : null, only: true }).cleared >= share; };
  return raidNeed(game, data, sim, raid, beats, { wearing, most, within, splits, readings });
}

/**
 * What the account of `sim` needs to have Chaos Dungeon band `band` ('t1' … 'c7') as its own, by the plan's own
 * measure (plan.js planInput: nearly all, CLEARS, of its dry runs clear the wave before the band opens; the same
 * runs as plan.js chaosOf, each to its wipe: stopped earlier, the runs after the first would roll otherwise). The first band opens with the dungeon: no damage. steps as
 * clearFor's (Slay 20 and Delve 20); the Tablet that opens the dungeon is not read here. Null when no more than
 * `most` damage does it. The account is left as it was.
 */
export function bandFor(game, data, sim, band, { wearing = null, most = 5e6, within = 0.05, splits = SPLITS, readings = PLAN, runs = 10 } = {}) {
  const raid = (data.raids || []).find(r => r.endless && r.kind !== 'skilling'), start = raid && registered('chaos.specialCurve').value.start[band];
  if (!start) throw new Error('strength: no Chaos Dungeon band ' + band);
  const food = raidFood(game, sim), before = start - 1;
  // (potions drunk as needed are for the tiered dungeons: plan.js chaosOf plays without them)
  const play = () => raidRuns(game, sim, raid.id, { runs, stock: food ? { [food]: 100000 } : null }).filter(r => r.clears.length >= before).length >= CLEARS * runs;
  const beats = () => before < 1 || (sim.drinksNeeded ? withoutRaidPotions(sim, play) : play());
  return raidNeed(game, data, sim, raid, beats, { wearing, most, within, splits, readings });
}

/** The skills whose levels deepen a Fortress run: the gathering and the processing skill of each role, and Vigor. */
export const fortressSkills = (game, sim) => [...new Set([...Object.values(game.G.GAUNTLET_ROLES || {}).flatMap(r => [r.gatherSkill, r.processSkill]), 'vigor'])].filter(s => sim.account.skills[s]);

/** What a way of a Fortress entry asks of a run: { wave } (a Banner), { deposits } (a Ledger), { band } (a rare of that band), or null. */
export const fortressTarget = way => (way.from.of === 'wave' && way.from.band ? { band: way.from.band }
  : way.from.of === 'run' && way.feat && way.feat.wave !== undefined ? { wave: way.feat.wave }
  : way.from.of === 'run' && way.feat && way.feat.deposits !== undefined ? { deposits: way.feat.deposits } : null);

/** Whether a Fortress run (sim/fortress.js fortressOdds' runs) does what `target` asks: (run) => boolean. */
export function fortressDoes(game, target) {
  const G = game.G, min = G.GAUNTLET_LOOT_MIN_CONTRIB || 0, start = target.band !== undefined ? (G.GAUNTLET_RARE_TIER_START || {})[target.band] : null;
  if (target.band !== undefined && !start) throw new Error('strength: no Fortress band ' + target.band);
  return r => (target.wave !== undefined ? r.waves >= target.wave : target.deposits !== undefined ? r.deposits >= target.deposits : r.clears.some(c => c.wave >= start && c.share > min));
}

/**
 * What the account of `sim` needs for its Fortress runs to reach `target`: { wave } (a run sees that wave out: a
 * Banner), { deposits } (the host brings in that much in a run: a Ledger) or { band } (a run clears a wave of that
 * band of rares with the host over the game's least share of the deposits). The plan's own measure: one of the
 * `runs` dry runs of its own party (plan.js fortressOf) does. What deepens a run by training is the tier and the
 * pace of the five roles (the gathering and the processing skill of each) and Vigor, which walks the bags: the
 * answer is the least common level of those eleven skills, { level, steps: [{ skill, level }] for the ones below
 * it } (level 0 and no steps where a run reaches it as the account is), or null where their top levels do not
 * reach it (what the account owns deepens runs further: Fortress rares, pets, capes, talents). An ESTIMATE as
 * fortressOf's runs are; one common level is tried, not every mix of levels. The account is left as it was.
 */
export function fortressFor(game, data, sim, target, { runs = 20 } = {}) {
  const G = game.G, skills = sim.account.skills, does = fortressDoes(game, target);
  const reached = () => { const f = fortressOf(game, data, sim, { runs }); return !!f && f.odds.runs.some(does); };
  if (reached()) return { level: 0, steps: [] };
  const train = fortressSkills(game, sim);
  const was = train.map(s => ({ ...skills[s] })), top = Math.max(...train.map(s => G.maxLevelFor(s)));
  const stepsAt = level => train.map((skill, i) => ({ skill, level: Math.min(level, G.maxLevelFor(skill)), from: was[i].level })).filter(s => s.level > s.from).map(({ skill, level }) => ({ skill, level }));
  const at = level => { for (const s of stepsAt(level)) Object.assign(skills[s.skill], { level: s.level, xp: data.xpTable[s.level] }); if (sim.touch) sim.touch(); try { return reached(); } finally { train.forEach((s, i) => Object.assign(skills[s], was[i])); if (sim.touch) sim.touch(); } };
  let lo = Math.min(...was.map(w => w.level)), hi = top;
  if (hi <= lo || !at(hi)) return null;
  while (hi - lo > 1) { const mid = Math.floor((lo + hi) / 2); if (at(mid)) hi = mid; else lo = mid; }
  return { level: hi, steps: stepsAt(hi) };
}
