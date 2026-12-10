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
import { combatXp, fightSheet, raidOdds } from '../sim/fight.js';
import { wear } from '../sim/gear.js';
import { xpBonus } from '../sim/xp.js';
import { PLAN } from '../sim/readings.js';
import { keeping } from '../sim/kept.js';
import { fightOf, masterLevel, raidFood, BEATEN } from './plan.js';

const SPLITS = [0.5, 0.25, 0.75, 0, 1];

// The least damage after which `beats()` holds for the account of `sim` (wearing `wearing`), over a few splits of
// the training: { damage, split, levels } (damage 0, split null where it holds as the account is), or null when
// no more than `most` damage does it. style(): the skills of the style fought with, asked in what is worn.
function leastDamage(game, data, sim, { wearing, most, within, splits, readings, style: styleOf, beats }) {
  const { G } = game, d = sim.d, skills = sim.account.skills;
  const levelOf = (skill, xp) => { let l = skills[skill].level; while (data.xpTable[l + 1] !== undefined && data.xpTable[l + 1] <= xp + 1e-6) l++; return l; };
  const worn = d.equipmentLoadouts;
  // (the trials change levels and nothing else: the combat bonus of what the account owns is asked once for each skill)
  return keeping(d, () => {
  try {
    if (wearing) { d.equipmentLoadouts = structuredClone(worn); for (const id of [].concat(wearing)) wear(d, G, () => 1, sim.loadout, id, readings); }
    const style = styleOf();
    // (a skill's XP bonus is the same in every trial: each reads it from the account as it is and puts the account back)
    const bonuses = new Map(), bonus = skill => { if (!bonuses.has(skill)) bonuses.set(skill, xpBonus(d, G, skill, readings)); return bonuses.get(skill); };
    // whether it holds once `damage` has been dealt, `split` of it trained on the accuracy skill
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
        return { ok: beats(), levels };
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
  }, ['getCombatBonus']);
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

/**
 * What the account of `sim` needs to clear tiered dungeon `raidId` with what it wears (or wearing `wearing`): the
 * same reading as strengthFor, for the plan's own measure of a dungeon that is the account's (plan.js raidsOf: one
 * clear in its `runs` dry runs, on the best food its levels reach). steps: the levels the damage brings, and the
 * Slay and Delve levels the dungeon asks where the account is below them (the trials are played as if it had
 * them). Null when no more than `most` damage does it. The account is left as it was.
 */
export function clearFor(game, data, sim, raidId, { wearing = null, most = 5e6, within = 0.05, splits = SPLITS, readings = PLAN, runs = 20 } = {}) {
  const skills = sim.account.skills, raid = (data.raids || []).find(r => r.id === raidId && !r.endless && r.bossWave);
  if (!raid) throw new Error('strength: no tiered dungeon ' + raidId);
  const asks = [['slay', raid.slayLevelRequired || 1], ['delve', raid.delveLevelRequired || 1]].filter(([skill, level]) => level > skills[skill].level);
  const was = asks.map(([skill]) => ({ ...skills[skill] })), food = raidFood(game, sim);
  let best;
  try {
    for (const [skill, level] of asks) Object.assign(skills[skill], { level, xp: data.xpTable[level] });
    const mob = Object.values(data.mobTypes)[0];
    best = leastDamage(game, data, sim, { wearing, most, within, splits, readings,
      style: () => fightSheet(sim.d, game.G, game.modules, mob, { loadout: sim.loadout, held: id => sim.items.get(id) || 0, readings }).skills,
      beats: () => raidOdds(game, sim, raidId, { runs, stock: food ? { [food]: 1000 } : null }).cleared > 0 });
  } finally { asks.forEach(([skill], i) => Object.assign(skills[skill], was[i])); }
  return best && { ...best, steps: [...Object.entries(best.levels).map(([skill, level]) => ({ skill, level })), ...asks.map(([skill, level]) => ({ skill, level }))] };
}
