import { STYLE_MAP } from './combat.js';
import { R, shardEffects, globeBonuses, unlockCount, ownsUnlock, luckChanceFor } from './rules.js';
// Values task options in "hours of progress": how many hours of your best training each option is worth,
// minus the hours it takes. A task that matches your best rate scores ~0; a slow or useless one goes negative.
// Walking is costed separately by the route optimizer, in seconds, at your movement speed.

const XP_MAX = 50e6;           // level 99
const XP_MAX_EXT = 400e6;      // level 120 skills
const XP_TRIM = 100e6;         // trimmed cape (non-extended skills)
const EXT_SKILLS = ['slay', 'delve', 'fortify', 'luck', 'alms'];

export function createValuation({ skilling, combat, encounters, xpTable, items, combatCurve }) {
  const hCache = new Map();
  let cache = { key: null, rates: null };

  const lvl = (p, s) => (p.skills && p.skills[s] && p.skills[s].level) || 1;
  const xpOf = (p, s) => (p.skills && p.skills[s] && p.skills[s].xp) || 0;
  // Goal: every skill to 99 (50M XP). Pass goal { skill: xp } to aim elsewhere (e.g. 120 for extended skills).
  // Goal. 'log' (default): the whole collection log, which includes every trimmed cape — 100M XP in each skill, and
  // level 120 (400M XP) in Slay, Delve, Fortify, Luck and Alms (game: trimmedCapeEarned). '99': level 99 only.
  let goalMode = 'log';
  const targetXp = s => (goalMode === '99' ? XP_MAX : EXT_SKILLS.includes(s) ? XP_MAX_EXT : XP_TRIM);
  const setGoalMode = g => { if (g && g !== goalMode) { goalMode = g; hCache.clear(); cache = { key: null, rates: null }; } };
  const xpLeft = (p, s, goal) => Math.max(0, (goal && goal[s] != null ? goal[s] : targetXp(s)) - xpOf(p, s));

  /**
   * The move bonus b in the game's totalMovementSpeed = base × (1 + b): telescopes + Fortress banners/ledgers + swift
   * beacons + compasses + Fortify talents + collection log + shards/slates + globes + quest cape. Movement potions are
   * left out (they're temporary). The Fortress walks at its own base (10 steps/s, 9 for a clone) × (1 + b) too.
   */
  function moveBonus(p) {
    const it = id => (items && items[id]) || {};
    let b = 0;
    for (let t = 0; t <= 10; t++) {
      if (ownsUnlock(p, 'relics', 'telescope_t' + t)) b += R.TELESCOPE_MOVE_SPEED_BONUS_PER;
      if (ownsUnlock(p, 'relics', 'shiny_telescope_t' + t)) b += R.TELESCOPE_SHINY_MOVE_SPEED_BONUS_PER;
    }
    for (const bucket of ['banners', 'ledgers']) for (const id of Object.keys((p.unlocks && p.unlocks[bucket]) || {})) if (p.unlocks[bucket][id]) b += ((it(id).tier || 0) + 1) * R.GAUNTLET_MILESTONE_MOVE_PER_TIER;
    for (const id of Object.keys((p.unlocks && p.unlocks.beacons) || {})) if (p.unlocks.beacons[id] && /^beacon_swift_/.test(id)) b += ((it(id).tier || 0) + 1) * R.SWIFT_BEACON_MOVE_PER_TIER;
    b += unlockCount(p, 'compasses') * R.COMPASS_MOVE_SPEED_BONUS_PER;
    b += ((skilling.talents(p).moveSpeedPct) || 0) / 100;
    b += (p.collectionsTotal > 0 ? (p.collectionsCount || 0) / p.collectionsTotal : 0) * R.COLLECTOR_MAX_MOVE_SPEED;
    b += shardEffects(p).move + globeBonuses(p).moveSpeedPct / 100;
    if (ownsUnlock(p, 'questCape', 'quest_cape')) b += R.QUEST_CAPE_MOVE_SPEED_PCT / 100;
    return b;
  }

  /** Movement speed in px/s, as the game works it out (totalMovementSpeed): the Vigor base × (1 + moveBonus). */
  function moveSpeed(p) {
    const v = lvl(p, 'vigor');
    const base = 10 + (v + 1) * (0.1 + 0.0005 * v);
    return base * (1 + moveBonus(p));
  }

  /** Best XP/hour you can currently get in each skill (skilling: best unlocked activity; combat: best safe fight). */
  const altRates = new WeakMap();
  function bestRates(p, activitiesData) {
    const key = JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level])) + '|' + !!activitiesData;
    if (cache.key === key && cache.u === p.unlocks) return cache.rates;
    const alt = p.unlocks && altRates.get(p.unlocks);
    if (alt && alt.key === key) return alt.rates;
    const rates = {};
    if (activitiesData) for (const [skill, sd] of Object.entries(activitiesData)) {
      for (const a of sd.activities || []) {
        if ((a.level || 1) > lvl(p, skill)) continue;
        const dur = skilling.durationFor(p, skill, a.level || 1);
        const succ = skilling.successChance(p, skill, a.level || 1);
        const xph = (succ * a.successXP) * (1 + skilling.xpBonus(p, skill)) * 3600 / dur;
        if (!(rates[skill] >= xph)) rates[skill] = xph;
      }
    }
    if (combat) for (const e of encounters || []) {
      const f = combat.bestFight(p, e.taskId);
      if (!f) continue;
      for (const [s, x] of Object.entries(f.xpPerKill)) {
        const xph = x * f.killsPerHour;
        if (!(rates[s] >= xph)) rates[s] = xph;
      }
    }
    if (cache.u && cache.u !== p.unlocks && p.unlocks && altRates) altRates.set(p.unlocks, { key, rates }); // "what if I had this unlock" copies
    else cache = { key, rates, u: p.unlocks };
    return rates;
  }

  function xpHours(p, rates, xpBySkill, goal) {
    let h = 0;
    for (const [s, x] of Object.entries(xpBySkill)) {
      if (!x || !rates[s]) continue;
      h += Math.min(x, xpLeft(p, s, goal)) / rates[s];
    }
    return h;
  }

  const ALMS_TIERS = { ammo: [10, 20, 45, 70, 85], arrow: [5, 15, 40, 65, 80], food: [10, 35, 45, 55, 80] };
  // Savers: Alms Path tiers plus Enchanted Feathers (arrows, +10% each), Shards (missiles, +10%) and Sweets (food, +5%).
  const saver = (p, kind) => ALMS_TIERS[kind].filter(l => lvl(p, 'alms') >= l).length * (kind === 'food' ? 0.02 : 0.05)
    + (kind === 'arrow' ? unlockCount(p, 'feathers') * R.FEATHER_SAVE : kind === 'ammo' ? unlockCount(p, 'shards') * R.SHARD_SAVE : unlockCount(p, 'sweets') * R.SWEET_SAVE);

  /**
   * Value of one task option, in hours: everything it gives minus everything it uses, minus the time it takes.
   * o: { activitiesData, econ (economy context), goldPerHour, hoursLeft, yieldOf(skill, act), recipe(skill, act),
   *      have(itemId), creditHours, logHours, goal }
   * Returns { hours, spend, xp, parts: [{ label, hours }], ... } or null when it can't be valued.
   */
  function optionValue(p, opt, o = {}) {
    const rates = { ...bestRates(p, o.activitiesData) };
    if (o.goldPerHour) rates.alms = o.goldPerHour * (1 + skilling.xpBonus(p, 'alms'));
    const E = o.econ;
    const t = opt.task || {};
    const parts = [];
    const add = (label, h) => { if (h && isFinite(h)) parts.push({ label, hours: h }); };
    const credits = (o.creditHours || 0) * 2; // +1 reroll credit and +1 skill credit per finished task
    let xp = {}, spend = 0, extra = {};
    if (opt.kind === 'slay') {
      if (!combat || !combat.encById[t.taskId]) return null;
      const f = combat.bestFight(p, t.taskId);
      if (!f) return { hours: -1e3, unsafe: true, parts: [{ label: 'No safe loadout', hours: -1e3 }] };
      const kills = Math.max(0, (t.killTarget || t.quantity || 0) - (t.killCount || 0));
      // Food: a slay task you can't finish without dying is worse than useless (you die, respawn far away and walk back).
      if (kills > (f.maxKills ?? Infinity)) return { hours: -50, unsafe: true, noFood: true, parts: [{ label: 'Not enough food: you would die after ~' + f.maxKills + ' of ' + kills + ' kills', hours: -50 }] };
      const mult = t.lucky ? 2 : 1;
      // Lucky slay task: 2x Slay XP and 2x XP in your training focus, and Luck gets XP equal to both doubled amounts
      // (changelog v0.9.0: "Lucky slay tasks now grant Luck XP equal to both the doubled chosen-skill XP per hit and the
      // doubled slay XP per kill"; slay tooltip: "2x slay XP, 2x combat XP for your training focus, +Luck XP equal to
      // both").
      const sm = STYLE_MAP[f.style] || {};
      const focus = f.xpToggle === 'accuracy' ? sm.acc : sm.str;
      for (const [sk, x] of Object.entries(f.xpPerKill)) xp[sk] = x * kills * (t.lucky && (sk === 'slay' || sk === focus) ? 2 : 1);
      if (t.lucky) xp.luck = (xp.luck || 0) + 2 * ((f.xpPerKill.slay || 0) + (f.xpPerKill[focus] || 0)) * kills;
      spend = kills * f.secPerKill / 3600;
      const enc = combat.encById[t.taskId];
      if (E) {
        let loot = 0;
        // corrupted kills roll the loot 2 more times; Coin Purses add 1% each to mob gold
        const lootMult = mult * (1 + 2 * (f.corrupt || 0));
        const purse = 1 + unlockCount(p, 'coinPurses') * R.COIN_PURSE_GOLD_BONUS_PER;
        for (const d of economyLoot(enc)) loot += E.gain(d.itemId, d.perKill * kills * lootMult * (d.itemId === 'gold' ? purse : 1), d.rare ? kills * lootMult / mult / d.oneIn : 1, d.rare ? t.taskId : '-');
        add('Drops', loot);
        const food = combat.foods(p)[0];
        const eaten = f.foodPerKill * kills * (1 - saver(p, 'food'));
        if (food && eaten > 0) add('Food eaten (' + Math.round(eaten) + ' ' + food.itemId + ')', -eaten * E.value(food.itemId));
        // Potions: each attack uses one charge of the potion for your combat style; each hit taken uses one charge of a
        // defensive potion. A potion holds 100 charges (tier 0-3), 50 (4-7) or 25 (8-10), +20% per Alms potion tier
        // (levels 20/40/65/95/105/115, max +120%). Each potion is worth what it took to brew.
        if (!p.combatPotionUse || p.combatPotionUse.combat !== false) {
          const family = { melee: 'melee', range: 'ranged', magic: 'magic' }[String(f.loadoutId || '').split('_')[0]];
          const eff = 1 + Math.min(1.2, [20, 40, 65, 95, 105, 115].filter(l => lvl(p, 'alms') >= l).length * 0.2);
          const charges = id => { const t = (/_t(\d+)$/.exec(id) || [])[1] | 0; return (t <= 3 ? 100 : t <= 7 ? 50 : 25) * eff; };
          const attacks = f.ttk / Math.max(0.5, f.player.interval) * kills;
          const hitsTaken = f.ttk / Math.max(0.5, f.mob.interval) * (f.mob.hitChance || 0) * kills;
          let cost = 0, n = 0;
          for (const [slot, list] of Object.entries(p.activePotions || {})) {
            const doses = slot === 'defensive' ? hitsTaken : slot === family ? attacks : 0;
            for (const x of [].concat(list || [])) if (x && x.potionId && doses) { const used = doses / charges(x.potionId); cost += used * E.value(x.potionId); n += used; }
          }
          if (n) add('Potions used (~' + n.toFixed(1) + ')', -cost);
        }
        const lo = (p.equipmentLoadouts || {})[f.loadoutId] || {};
        if (lo.ammo) {
          const shots = f.ttk / Math.max(0.5, f.player.interval) * kills;
          const kind = /arrow/.test(lo.ammo) ? 'arrow' : 'ammo';
          const used = shots * (1 - saver(p, kind));
          add('Ammo used (' + Math.round(used) + ')', -used * E.value(lo.ammo));
        }
      }
      extra = { food: f.foodPerKill * kills, loadout: f.loadoutId, kills };
    } else {
      if (!t.skill) return null;
      const have = o.have || (() => Infinity);
      const rec = (o.recipe && o.recipe(t.skill, t.activityId)) || {};
      const input = t.input || rec.input;
      const r = skilling.taskRates(p, t, { haveInputs: input && input !== 'scrap_loot' ? have(input) : Infinity });
      if (r.xp == null || !isFinite(r.seconds)) return null;
      xp = { [t.skill]: r.xp };
      // tips.json: "XP from a Lucky task also grants Luck XP"; changelog v0.8.7: each action floats "both the skill XP
      // and the mirrored Luck XP". Luck gets the task's full (doubled) XP.
      if (t.lucky) xp.luck = r.xp;
      spend = r.seconds / 3600;
      const remaining = Math.max(0, (t.quantity || 0) - (t.progress || 0));
      if (E) {
        const mult = t.lucky ? 2 : 1;
        const y = o.yieldOf && o.yieldOf(t.skill, t.activityId);
        let got = 0;
        if (y && y.n >= 20) {
          // learned yields come from tasks done with real inputs; actions done on Scrap (no input left) make scrap
          // items, not the real product, so the product part shrinks with the scrap share
          const real = input && input !== 'scrap_loot' ? (1 - (r.scrapShare || 0)) : 1;
          for (const [id, q] of Object.entries(y.items)) if (id !== 'gold' && !/^scrap_/.test(id)) got += E.gain(id, q / y.n * r.actions * mult * real);
        } else {
          const out = t.output || rec.output || (t.type === 'gathering' || !input ? t.activityId : null);
          if (out && out !== 'scrap_loot') got += E.gain(out, remaining * (1 - r.scrapShare) * mult);
        }
        add('Items made', got);
        if (o.taskGold) { const g = o.taskGold({ ...t, quantity: remaining }); if (g > 0) add('Gold paid (~' + Math.round(g) + ')', E.gain('gold', g)); }
        if (input === 'gold') {
          // Barter spends gold each action (learned from results, else ~ the tier's item value).
          const gpa = y && y.n >= 10 && y.goldConsumed ? y.goldConsumed / y.n : Math.round(3 * Math.pow(1.8, t.tier || 0));
          const spent = gpa * r.actions;
          add('Gold spent (~' + Math.round(spent) + ')', -spent * E.value('gold'));
        } else if (input && input !== 'scrap_loot') {
          const used = Math.min(have(input), r.actions);
          if (used > 0) add('Inputs used (' + Math.round(used) + ' ' + input + ')', -used * E.value(input));
        }
      }
      // Discover: every chest it makes rolls ceil((tier+1)/2) times for that chest tier's log drops (1 in 100 + 50 ×
      // tier each; even tiers also hold 2 specials) and for the D1 / D2 tools (1 in 300 − 20 × tier, 1 in 1,500 −
      // 100 × tier). Each empty slot is worth what it would take to farm later.
      if (E && t.skill === 'discover' && o.logCost) {
        const tier = t.tier || 0, col = p.collections || {};
        const n = k => Object.values(col[k] || {}).filter(Boolean).length;
        const rolls = remaining * (r.success != null ? r.success : 1) * Math.ceil((tier + 1) / 2) * (t.lucky ? 2 : 1);
        const miss = Math.max(0, 4 + (tier % 2 === 0 ? 2 : 0) - n('chest_t' + tier));
        let v = miss * (1 - Math.pow(1 - 1 / (100 + 50 * tier), rolls)) * o.logCost('chest', 'chest_t' + tier);
        if (n('chest_d1') < 31) v += (1 - Math.pow(1 - 1 / (300 - 20 * tier), rolls)) * o.logCost('d1', 'chest_d1');
        if (n('chest_d2') < 31) v += (1 - Math.pow(1 - 1 / (1500 - 100 * tier), rolls)) * o.logCost('d2', 'chest_d2');
        add('Chest log slots and D tools (chance)', v);
      }
      // Plunder: each successful action can drop that tier's Thief's Gauntlets (1 in 500 at T0, 1 in 1,000 × tier):
      // hand-slot gear with attack and strength for every style, and a collection-log entry. Counted until you own it.
      if (E && t.skill === 'plunder') {
        const tier = t.tier || 0, gid = 'thiefs_gauntlets_t' + tier;
        const done = !!(p.collections && p.collections.plunder_gauntlets && p.collections.plunder_gauntlets[gid]);
        if (!done && items && items[gid]) {
          const ch = 1 - Math.pow(1 - 1 / (tier === 0 ? 500 : 1000 * tier), r.actions * (r.success != null ? r.success : 1) * (t.lucky ? 2 : 1));
          add("Thief's Gauntlets chance (" + (ch * 100).toFixed(1) + '%)', E.gain(gid, ch, ch, 'plunder_gauntlets'));
        }
      }
      // Plunder: each failed action hits you for tier+1 HP, which auto-eat pays back with food.
      if (E && t.skill === 'plunder' && combat) {
        const food = combat.foods(p)[0];
        const dmg = r.actions * (1 - r.success) * ((t.tier || 0) + 1);
        if (food && dmg > 0) add('Food eaten (~' + Math.round(dmg / food.heal) + ' ' + food.itemId + ')', -(dmg / food.heal) * (1 - saver(p, 'food')) * E.value(food.itemId));
      }
      // Pet chance (xp / 10M per action) — a pet adds XP in that skill for the rest of the way.
      const pet = p.pets && p.pets[t.skill];
      if (!(pet && pet.normal >= 1) && o.hoursLeft && o.hoursLeft[t.skill]) add('Pet chance', (r.xp / 1e7) * 0.0025 * o.hoursLeft[t.skill]);
      // Lucky tool chance (xp / 1M per action); a tool adds about 0.5–2.5% XP in this skill (estimate: 1%).
      if (o.hoursLeft && o.hoursLeft[t.skill]) add('Tool drop chance (estimate)', (r.xp / 1e6) * 0.01 * o.hoursLeft[t.skill]);
      extra = { scrapShare: r.scrapShare };
    }
    add('XP', xpHours(p, rates, xp, o.goal));
    add('Time', -spend);
    add('Credits', credits);
    const hours = parts.reduce((s, x) => s + x.hours, 0);
    return { hours, spend, xp, parts, credits, ...extra };
  }

  function economyLoot(enc) {
    const out = [];
    const tbl = enc.lootTable || [];
    const tot = tbl.reduce((s, e) => s + (e.weight || 0), 0);
    for (const e of tbl) {
      if (!e.itemId || !tot) continue;
      const q = Array.isArray(e.quantity) ? (e.quantity[0] + e.quantity[1]) / 2 : (e.quantity || 1);
      out.push({ itemId: e.itemId, perKill: (e.weight / tot) * q, oneIn: tot / e.weight });
    }
    for (const d of enc.rareDrops || []) if (d.oneInChance) out.push({ itemId: d.itemId, perKill: (d.quantity || 1) / d.oneInChance, oneIn: d.oneInChance, rare: true });
    return out;
  }

  /** Best skilling activity at a given level: { activity, xpPerHour, seconds } (activities unlocked by then, action time at that level), or null. */
  function bestActivityAtLevel(p, skill, sd, L, bonus) {
    const pl = { ...p, skills: { ...p.skills, [skill]: { ...(p.skills && p.skills[skill]), level: L } } };
    let best = null;
    for (const a of sd.activities || []) {
      if ((a.level || 1) > L) continue;
      const seconds = skilling.durationFor(pl, skill, a.level || 1);
      const xph = skilling.successChance(pl, skill, a.level || 1) * a.successXP * (1 + bonus) * 3600 / seconds;
      if (xph > (best ? best.xpPerHour : 0)) best = { activity: a, xpPerHour: xph, seconds };
    }
    return best;
  }
  const rateAtLevel = (p, skill, sd, L, bonus) => { const b = bestActivityAtLevel(p, skill, sd, L, bonus); return b ? b.xpPerHour : 0; };
  /** The best activity at level L for a skill: { activity, xpPerHour, seconds }, or null when none is unlocked. */
  function bestActivityAt(p, skill, L, activitiesData) {
    const sd = activitiesData && activitiesData[skill];
    return sd ? bestActivityAtLevel(p, skill, sd, L, skilling.xpBonus(p, skill)) : null;
  }

  /** Hours to take one skilling skill from `xp` to max (rates improve as levels unlock activities / faster actions). */
  function skillHoursFrom(p, skill, xp, activitiesData) {
    const tbl = xpTable && xpTable.xpForLevel;
    const sd = activitiesData && activitiesData[skill];
    if (!tbl || !sd) return null;
    const end = targetXp(skill);
    const maxL = EXT_SKILLS.includes(skill) ? 120 : 99;
    let L = 1; while (L < maxL && tbl[L + 1] != null && tbl[L + 1] <= xp) L++;
    const bonus = skilling.xpBonus(p, skill);
    let hrs = 0, x = xp;
    for (; L < maxL && x < end; L++) {
      const next = Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end);
      const r = rateAtLevel(p, skill, sd, L, bonus);
      if (!r) return Infinity;
      if (next > x) hrs += (next - x) / r;
      x = Math.max(x, next);
    }
    if (x < end) { const r = rateAtLevel(p, skill, sd, maxL, bonus); if (!r) return Infinity; hrs += (end - x) / r; } // XP past the last level
    return hrs;
  }
  /** XP per hour at a given level of a skilling skill (best activity then). */
  function rateAt(p, skill, L, activitiesData) {
    const sd = activitiesData && activitiesData[skill];
    return sd ? rateAtLevel(p, skill, sd, L, skilling.xpBonus(p, skill)) : 0;
  }

  /**
   * XP per hour a skill will train at once `frac` (0..1) of its remaining hours have passed (rates rise as you level).
   */
  function rateAfter(p, s, activitiesData, frac) {
    const tbl = xpTable && xpTable.xpForLevel;
    const now = bestRates(p, activitiesData)[s] || 0;
    if (!tbl || !(frac > 0)) return now;
    const maxL = EXT_SKILLS.includes(s) ? 120 : 99;
    const end = targetXp(s);
    const sd = activitiesData && activitiesData[s];
    const steps = []; // [hours, rate]
    let x = xpOf(p, s);
    if (sd) {
      const bonus = skilling.xpBonus(p, s);
      for (let L = lvl(p, s); x < end; L++) {
        const next = L < maxL ? Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end) : end;
        const r = rateAtLevel(p, s, sd, Math.min(L, maxL), bonus);
        if (!r) break;
        if (next > x) steps.push([(next - x) / r, r]);
        x = Math.max(x, next);
        if (L >= maxL) break;
      }
    } else {
      const cv = combatCurve && combatCurve.rates(p);
      const arr = cv && cv.rate[s];
      if (!arr) return now;
      for (let i = 0; i < cv.bands.length && x < end; i++) {
        const hi = i + 1 < cv.bands.length && cv.bands[i + 1] <= maxL ? Math.min(end, tbl[cv.bands[i + 1]] || end) : end;
        if (!(hi > x)) continue;
        const r = Math.max(arr[i] || 0, steps.length ? 0 : now);
        if (r > 0) steps.push([(hi - x) / r, r]);
        x = hi;
      }
    }
    const total = steps.reduce((a, st) => a + st[0], 0);
    let acc = 0;
    for (const [h, r] of steps) { acc += h; if (acc >= frac * total) return Math.max(r, now); }
    return steps.length ? Math.max(steps[steps.length - 1][1], now) : now;
  }

  /**
   * Hours left to max each skill. With the XP table, rates improve as you level (new activities, faster actions);
   * without it, the current best rate is used for all remaining XP.
   * overhead: { skill: factor } — task time incl. walking and banking ÷ pure action time (default 1).
   */
  // today's levels, bank and gear with the end state's unlocks, pets, capes, trees and collector bonus
  let ceMemo = { pE: null, p: null, lv: null, val: null };
  function combatEnd(p, pE) {
    const lv = JSON.stringify(Object.values(p.skills || {}).map(v => v.level));
    if (ceMemo.pE === pE && ceMemo.p === p && ceMemo.lv === lv) return ceMemo.val;
    const val = { ...p, unlocks: pE.unlocks, pets: pE.pets, capes: pE.capes, raidTrees: pE.raidTrees, collectionsCount: pE.collectionsCount, collectionsTotal: pE.collectionsTotal };
    ceMemo = { pE, p, lv, val };
    return val;
  }
  function hoursToMax(p, activitiesData, goal, overhead, goldPerHour, guesses) {
    const qx = (guesses && guesses.questXp) || {};
    const key = (combatCurve && combatCurve.ready() ? 'c' : '') + (guesses && guesses.endPlayer ? 'E' : '') + (p.collectionsCount || 0) + JSON.stringify(qx) + JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level, Math.round((v.xp || 0) / 5000)])) + JSON.stringify(overhead ? Object.values(overhead).map(x => Math.round(x * 100)) : 0) + !!activitiesData + !!xpTable + (goldPerHour || 0) + JSON.stringify(guesses ? [Math.round(guesses.delveXpPerHourGuess || 0), Math.round(guesses.fortifyXpPerHour || 0), guesses.fortifyXpPerHourGuess, guesses.fortifyMeasured, guesses.variant, guesses.luck] : 0);
    if (hCache.has(key)) return hCache.get(key);
    const rates = bestRates(p, activitiesData);
    const tbl = xpTable && xpTable.xpForLevel;
    let h = 0; const per = {}, unknown = [];
    for (const s of Object.keys(p.skills || {})) {
      // XP still to come from quest rewards doesn't have to be trained
      const left = Math.max(0, xpLeft(p, s, goal) - (goal ? 0 : (qx[s] || 0)));
      if (!left) { per[s] = 0; continue; }
      const oh = (overhead && overhead[s]) || 1;
      const sd = activitiesData && activitiesData[s];
      if (tbl && sd) {
        const bonus = skilling.xpBonus(p, s);
        const max = EXT_SKILLS.includes(s) ? 120 : 99;
        let xp = xpOf(p, s), hrs = 0;
        const xp0 = xp, end = xp + left;
        // Speed sources (tools, pets, capes, Ledgers, Beacons, the Fortify tree, the collector bonus…) arrive over the
        // game. With the log complete you own all of them (pE), so the rate moves from today's to that one in step
        // with this skill's progress.
        const pE = guesses && guesses.endPlayer;
        const bonusE = pE ? skilling.xpBonus(pE, s) : bonus;
        const at = (L, x0, x1) => {
          const r0 = rateAtLevel(p, s, sd, L, bonus);
          if (!pE || !r0) return r0;
          const rE = rateAtLevel(pE, s, sd, L, bonusE);
          const f = Math.max(0, Math.min(1, ((x0 + x1) / 2 - xp0) / Math.max(1, end - xp0)));
          return rE > r0 ? r0 + f * (rE - r0) : r0;
        };
        for (let L = lvl(p, s); L < max && xp < end; L++) {
          const next = Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end);
          const r = at(L, xp, next);
          if (!r) { hrs = Infinity; break; }
          if (next > xp) hrs += (next - xp) / r;
          xp = Math.max(xp, next);
        }
        if (isFinite(hrs) && xp < end) {
          // XP past the last level, in a few steps so the rising rate is followed
          const Lm = Math.max(lvl(p, s), max), N = 8, step = (end - xp) / N;
          for (let i = 0; i < N && isFinite(hrs); i++) { const r = at(Lm, xp + i * step, xp + (i + 1) * step) || at(99, xp + i * step, xp + (i + 1) * step); hrs = r ? hrs + step / r : Infinity; }
        }
        per[s] = hrs * oh;
      } else {
        // Combat skills and Slay: rates rise with levels, gear tiers and stronger monsters (combatCurve). The band you
        // are in uses your real rate today when there is one.
        const cv = combatCurve && combatCurve.rates(p);
        const arr0 = cv && cv.rate[s];
        // same for combat: crit and XP sources, respawn cuts and tree nodes you'll own by the end
        const cvE = cv && guesses && guesses.endPlayer ? combatCurve.rates(combatEnd(p, guesses.endPlayer)) : null;
        const arrE = cvE && cvE.rate[s];
        const arr = arr0 && arrE ? arr0.map((r0, i) => { const f = i / Math.max(1, arr0.length - 1); return arrE[i] > r0 ? r0 + f * (arrE[i] - r0) : r0; }) : arr0;
        if (arr && tbl) {
          const xp0 = xpOf(p, s), end = xp0 + left;
          const L0 = lvl(p, s);
          let hrs = 0;
          for (let i = 0; i < cv.bands.length; i++) {
            const lo = Math.max(xp0, tbl[cv.bands[i]] || 0), hi = Math.min(end, i + 1 < cv.bands.length ? (tbl[cv.bands[i + 1]] != null ? tbl[cv.bands[i + 1]] : end) : end);
            const hiX = i + 1 < cv.bands.length && cv.bands[i + 1] > (EXT_SKILLS.includes(s) ? 120 : 99) ? end : hi;
            if (!(hiX > lo)) continue;
            const inBand = L0 >= cv.bands[i] && (i + 1 >= cv.bands.length || L0 < cv.bands[i + 1]);
            const r = Math.max(arr[i] || 0, inBand ? (rates[s] || 0) : 0);
            hrs += r > 0 ? (hiX - lo) / r : Infinity;
            if (hiX >= end) break;
          }
          per[s] = hrs * oh;
        } else per[s] = rates[s] ? left / rates[s] * oh : Infinity;
      }
      // Raid skills only level inside raids / the Fortress: estimated rates until measured.
      if (s === 'delve' && guesses && !(rates.delve > 0)) per[s] = left / guesses.delveXpPerHourGuess;
      // Fortify: from your measured Fortress runs. The game files don't hold the Fortress's action speed, so until
      // the planner has seen a run the hours are left out (and listed as unknown) rather than guessed.
      if (s === 'fortify' && guesses && !(rates.fortify > 0)) {
        if (guesses.fortifyXpPerHour > 0) per[s] = left / guesses.fortifyXpPerHour;
        else { per[s] = 0; unknown.push('fortify'); }
      }
      if (s === 'alms') per[s] = goldPerHour ? left / (goldPerHour * (1 + skilling.xpBonus(p, 'alms'))) : Infinity;
      if (isFinite(per[s]) && s !== 'alms' && s !== 'luck') h += per[s]; // Alms and Luck fill in parallel (below)
    }
    // Luck: no tasks of its own. A lucky task (chance c) pays Luck XP equal to that task's own XP, which is doubled
    // (tips.json "2x XP ... XP from a Lucky task also grants Luck XP"), and takes about a normal task's time (changelog
    // v0.9.87: no double speed), so Luck rises at 2c × the XP per hour of whatever you're training; collection-log
    // entries (10 × Luck level each) and quest rewards add to it. It levels alongside everything else, so the finish
    // is the later of the two.
    if (p.skills && p.skills.luck) {
      const lv = guesses && guesses.luck;
      const c = lv && lv.chance != null ? lv.chance : luckChanceFor(p, 3, false);
      // XP per hour over the rest of the game: all the XP still to train ÷ the hours it takes (rates rise as you level)
      let xpAll = 0;
      for (const s2 of Object.keys(p.skills)) if (s2 !== 'luck' && s2 !== 'alms' && isFinite(per[s2]) && per[s2] > 0) xpAll += xpLeft(p, s2, goal);
      const avg = h > 0 ? xpAll / h : 0;
      const left = Math.max(0, xpLeft(p, 'luck', goal) - (goal ? 0 : (qx.luck || 0) + ((lv && lv.logXp) || 0)));
      const luckRate = R.LUCK_TASK_XP_MULT * c * avg;
      per.luck = left <= 0 ? 0 : (luckRate > 0 ? left / luckRate : Infinity);
    }
    const val = { total: Math.max(h, isFinite(per.luck) ? per.luck : 0), skillsTotal: h, per, unknown };
    hCache.set(key, val);
    if (hCache.size > 12) hCache.delete(hCache.keys().next().value);
    return val;
  }

  /** Count of an item in bank + inventory. */
  function have(p, itemId) {
    let n = 0;
    const add = list => { if (Array.isArray(list)) for (const x of list) { if (x && x.itemId === itemId) n += x.qty || x.quantity || 0; } else if (list && typeof list === 'object' && list[itemId]) n += typeof list[itemId] === 'number' ? list[itemId] : (list[itemId].qty || 0); };
    add(p.bank); add(p.inventory);
    return n;
  }
  // The log is per source: each monster, chest tier, dungeon… has its own entry for an item (a Feeble Gem from one
  // slime doesn't tick the Feeble Gem of another). With a source key, only that source's entry counts.
  const collectedOf = p => (id, source) => (source ? !!(p.collections && p.collections[source] && p.collections[source][id]) : Object.values(p.collections || {}).some(c => c && c[id]));

  return { moveSpeed, moveBonus, bestRates, optionValue, hoursToMax, xpLeft, have, collectedOf, skillHoursFrom, rateAt, bestActivityAt, rateAfter, targetXp, setGoalMode, goalMode: () => goalMode };
}
