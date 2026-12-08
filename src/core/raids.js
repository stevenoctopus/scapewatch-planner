// Raids (Dungeons): run time, Delve XP, drops and collection-log items per run, from raids.json and the game's rules.
// The plan's dungeon tracks no longer come from run() below: they are sampled from the swing-by-swing engine
// (core/dungeon.js; sim/rates.js dungeonTracks), which a recorded run replays through. run() is an estimate (all
// damage shared evenly, a wipe when it adds up past the HP) still read by the older panels (app/logCost.js,
// app/raidRates.js, app/leverPlanner.js); its wave gap and boss escort differ from what that run showed
// (dungeon.js waveGap, raidWaves).
//
// Rules used (raids.json comment + Constants):
//  - 5-player party (clones fill empty seats); play order: waves, corrupted wave, boss wave; 30 s lobby countdown
//    (RAID_START_COUNTDOWN_SEC). Between waves the next wave respawns after the party's mob respawn time (client lobby
//    label, RaidPanel._syncPartyLabel): max(RAID_WAVE_RESPAWN_MIN 3, RAID_WAVE_RESPAWN_BASE 10 − Σ members'
//    respawnReduction) s, "clones count as you, +RAID_CLONE_RESPAWN_PENALTY 1s each" ("Clones share your respawn
//    perks": each clone carries your reduction, so you + 4 clones take 5 × yours). The members' respawnReduction is
//    sent by the server; it is taken here as your overworld respawn perks (combat.respawnReduction: the Alms tiers and
//    the Ancient and Chaos slates), an assumption (RESPAWN_NOTE).
//  - Milestones (raids.json dropTable.milestone; the client's own labels, RaidPanel._fmtMilestoneReq): a glyph for a
//    clear under thresholdMs ("< 2:30"; kind 'time'), a tablet at `threshold` KC (kind 'kc', raidStats[id].kc, the
//    dungeon's finished runs). Feeble 2:30 / 100, Dire 2:45 / 250, Savage 3:00 / 500, Fell 3:15 / 1,000, Ancient
//    3:30 / 3,000. The run clock starts when the run starts, after the lobby countdown: the Fortress, the one raid the
//    account has a recorded time for, logged wave 16 at 423.071 s = its 120 s first-wave delay + 15 × 20 s waves + the
//    fight, with no 30 s countdown in it. So a run's clear time (clearSeconds) is its seconds less the countdown.
//  - Corrupted mobs: stats ×1.25 (outer) / ×1.5 (centre); boss = tier's BOSS_LIFE_MULT × the mob's HP (5× Feeble … 7.5× Ancient).
//  - Rares: one roll per completed run, every rare in the dungeon at RAID_RARE_ONE_IN (100/200/400/800/1600).
//  - Commons: up to maxQuantity scaled by your damage share (estimate: 1/5 of the party's damage → 20%).
//  - Delve XP: damage dealt × tier multiplier (0.5 … 1.5) + completion XP (100 … 500).
// Estimates: party damage = 5 × your own damage per second; you must be able to fight every mob safely.

export const RARE_ONE_IN = { feeble: 100, dire: 200, savage: 400, fell: 800, ancient: 1600 };
/** The chance per finished run of rare `r` (a dropTable.rare entry) of the tiered dungeon `raidId`. */
export const raidRareChance = (raidId, r) => 1 / (RARE_ONE_IN[raidId] || (r && r.oneInChance) || 100);
export const DELVE_MULT = { feeble: 0.5, dire: 0.75, savage: 1, fell: 1.25, ancient: 1.5 };
export const DELVE_DONE = { feeble: 100, dire: 200, savage: 300, fell: 400, ancient: 500 };
const BOSS_MULT = { feeble: 5, dire: 5.625, savage: 6.25, fell: 6.875, ancient: 7.5 };
const PARTY = 5;
/** Client Constants: the lobby countdown and the dungeons' wave respawn rule. */
export const RAID = Object.freeze({ START_COUNTDOWN_SEC: 30, WAVE_RESPAWN_BASE: 10, WAVE_RESPAWN_MIN: 3, CLONE_RESPAWN_PENALTY: 1 });
/** The respawn reduction the server sends for each party member is not in the client: taken as your overworld perks. */
export const RESPAWN_NOTE = 'unmodelled: a dungeon party member\'s respawnReduction is server-sent; taken as your overworld respawn perks (Alms tiers, Ancient and Chaos slates)';
/** Seconds between two waves of a run by you + `clones` clones, each member with respawn reduction `red` s. */
export const waveGapSeconds = (red, clones = PARTY - 1) => Math.max(RAID.WAVE_RESPAWN_MIN, RAID.WAVE_RESPAWN_BASE - (clones + 1) * (red || 0)) + clones * RAID.CLONE_RESPAWN_PENALTY;

export function createRaidModel({ raids, combat, mobTypes }) {
  const list = (raids && raids.raids) || [];

  function mobFight(p, mobTypeId) {
    if (!combat.encById[mobTypeId] && mobTypes[mobTypeId]) combat.encById[mobTypeId] = { taskId: mobTypeId, name: mobTypeId, mobs: [{ mobType: mobTypeId }] };
    return combat.bestFight(p, mobTypeId) || null;
  }

  /** One run of a tiered dungeon: { available, safe, seconds (lobby countdown included), clearSeconds (the run clock),
   *  waveGap, delveXp, rares: [{itemId,p}], commons, milestones, blockers } */
  function run(p, raid) {
    const slay = (p.skills && p.skills.slay && p.skills.slay.level) || 1;
    const delve = (p.skills && p.skills.delve && p.skills.delve.level) || 1;
    const out = { id: raid.id, name: raid.name, available: slay >= (raid.slayLevelRequired || 1) && delve >= (raid.delveLevelRequired || 1), needDelve: raid.delveLevelRequired || 0, needSlay: raid.slayLevelRequired || 0, safe: true, seconds: 0, delveXp: 0, damage: 0, blockers: [] };
    if (!raid.waves || !raid.waves.length || !RARE_ONE_IN[raid.id]) return null; // chaos / fortress: endless modes
    const waves = [...raid.waves.map(w => ({ w, kind: 'normal' })), { w: raid.corruptedWave || [], kind: 'corrupted' }, { w: raid.bossWave || [], kind: 'boss' }];
    // p.raidRespawnReduction: the reduction worked out by the caller (sim/rates.js, from the state); else your perks
    const red = p.raidRespawnReduction != null ? p.raidRespawnReduction : (combat.respawnReduction ? combat.respawnReduction(p) : 0);
    out.waveGap = waveGapSeconds(red);
    let secs = RAID.START_COUNTDOWN_SEC + out.waveGap * (waves.length - 1);
    let hpTotal = 0;
    // Survival: every wave's monsters attack the party while it clears them, and HP doesn't come back during a run
    // (clones carry no food). Each member takes about (monsters' damage per second × time to clear) ÷ 5. Once that
    // adds up past your HP the party wipes — your Feeble run on 6 Dec wiped on wave 4 of 7 exactly like this.
    let cumDmg = 0, hpMax = 0;
    out.wipeWave = null;
    let waveNo = 0;
    for (const { w, kind } of waves) {
      waveNo++;
      let waveHp = 0, dps = 0, n = 0, mobDps = 0;
      w.forEach((id, slot) => {
        const mob = mobTypes[id];
        const f = mobFight(p, id);
        let hp = ((mob && mob.life) || 10) * 2;
        if (kind === 'corrupted' || (kind === 'boss' && slot !== 2)) hp *= slot === 2 ? 1.5 : 1.25;
        if (kind === 'boss' && slot === 2 && !mob) hp *= BOSS_MULT[raid.id];
        waveHp += hp;
        // in a 5-player raid the damage is shared, so only fights you'd lose outright (not burst risk) block it
        if (!f) {
          let raw = null;
          for (const lid of Object.keys(p.equipmentLoadouts || {})) {
            const x = combat.fight(p, id, { loadoutId: lid });
            if (x && isFinite(x.ttk) && x.risk !== 'damage' && x.risk !== 'food' && (!raw || x.player.dps > raw.player.dps)) raw = x;
          }
          if (!raw) { out.safe = false; if (out.blockers.length < 3) out.blockers.push(id); return; }
          dps += raw.player.dps; n++; return;
        }
        dps += f.player.dps; n++;
        // corrupted mobs hit ×1.25 (×1.5 in the centre); the boss itself isn't corrupted but swings three times per
        // attack and the first swing always crits (counted as 3.5 swings)
        mobDps += (f.mob.dps || 0) * (kind === 'boss' && slot === 2 ? 3.5 : kind === 'corrupted' || kind === 'boss' ? (slot === 2 ? 1.5 : 1.25) : 1);
        hpMax = Math.max(hpMax, f.playerHP || 0);
      });
      const partyDps = n ? PARTY * dps / n : 0;
      const t = partyDps > 0 ? waveHp / partyDps : 600;
      secs += t;
      hpTotal += waveHp;
      cumDmg += mobDps * t / PARTY;
      if (out.wipeWave == null && hpMax > 0 && cumDmg > hpMax * 0.9) out.wipeWave = waveNo;
    }
    out.waveCount = waves.length;
    out.damageTaken = cumDmg;
    if (out.wipeWave != null) { out.safe = false; out.blockers.push('party wipes around wave ' + out.wipeWave + ' of ' + waves.length + ' (~' + Math.round(cumDmg) + ' damage each vs ' + hpMax + ' HP)'); }
    out.seconds = secs;
    out.clearSeconds = secs - RAID.START_COUNTDOWN_SEC;
    out.damage = hpTotal / PARTY;
    out.delveXp = out.damage * DELVE_MULT[raid.id] + DELVE_DONE[raid.id];
    const dt = raid.dropTable || {};
    out.rares = (dt.rare || []).map(r => ({ itemId: r.itemId, p: raidRareChance(raid.id, r) }));
    out.commons = (dt.common || []).map(c => ({ itemId: c.itemId, qty: (c.maxQuantity || 1) * 0.2 }));
    out.milestones = dt.milestone || [];
    return out;
  }

  function runs(p) { return list.map(r => run(p, r)).filter(Boolean); }

  /** Expected runs to collect every item in ps (independent chances per run, any order). */
  function runsToCollect(ps) {
    if (!ps.length) return 0;
    const tMax = 12 / Math.min(...ps);
    const n = 400;
    let e = 0;
    for (let i = 0; i < n; i++) { const t = (i + 0.5) * tMax / n; e += (1 - ps.reduce((a, q) => a * (1 - Math.exp(-q * t)), 1)) * tMax / n; }
    return e;
  }

  return { runs, run, runsToCollect, list };
}

// ---- The Chaos Dungeon's special drops, as the Atlas raids calculator has them ----------------------------------------
// Source: scapewatchatlas.com/drops, Raids, Chaos Dungeon (read 8 Dec 2026; the owner: "atlas dungeon calculator is
// most likely correct"). Its words: "the base rate of 0.00476% per kill is from a developer comment, and the ramp
// (× waves into the band, capped at 64) is assumed to match the Fortress; the real roller is server-side. Each wave is
// 5 kills and every kill rolls each unlocked band. Bands start where the Fortress bands do." "Materials roll at the
// band rate ÷ 5. A component hit is one of three at random. This page treats the God Gem and the God components as
// separate rolls". The client agrees on what it shows: one roll per kill, the band starts, CHAOS_RAID_MATERIAL_RATE_DIV
// 5, Chaos components from wave 101, the God Gem and God components from wave 121, Extender and Reducer never drop.
// Pools: T1..T5 and Chaos T6, the 18 specials of that tier; Chaos T7, the C-tier tool of the 10 combat skills and
// Delve (11). A dead player earns no specials (client; the Atlas death page).
export const CHAOS_DUNGEON = Object.freeze({
  BASE_PER_KILL: 0.00004762,
  KILLS_PER_WAVE: 5,
  RAMP_CAP: 64,
  MATERIAL_DIV: 5,
  BAND_START: Object.freeze({ t1: 1, t2: 21, t3: 41, t4: 61, t5: 81, c: 101, c7: 121 }),
  /** Materials: each its own roll per kill at its band's rate ÷ MATERIAL_DIV, from the band's first wave. */
  MATERIAL_BAND: Object.freeze({ chaosComponent: 'c', godGem: 'c7', godComponent: 'c7' }),
  NOTE: 'unmodelled: the Chaos Dungeon\'s special odds are the Atlas calculator\'s (base rate from a developer comment, the ramp taken to match the Fortress; the server\'s roller is not public)',
});
/** The chance one kill on wave `wave` drops a special of band `band` ('t1'..'t5', 'c', 'c7'): 0 before the band opens. */
export function chaosBandKillChance(wave, band) {
  const start = CHAOS_DUNGEON.BAND_START[band];
  if (!start || !(wave >= start)) return 0;
  return CHAOS_DUNGEON.BASE_PER_KILL * Math.min(wave - start + 1, CHAOS_DUNGEON.RAMP_CAP);
}
/** The chance one kill on wave `wave` drops material `kind` ('chaosComponent' | 'godGem' | 'godComponent'). */
export function chaosMaterialKillChance(wave, kind) {
  const band = CHAOS_DUNGEON.MATERIAL_BAND[kind];
  return band ? chaosBandKillChance(wave, band) / CHAOS_DUNGEON.MATERIAL_DIV : 0;
}
/** Expected specials of band `band` from a run that clears waves 1..endWave (every kill of every wave rolls it). */
export function chaosBandRunDrops(endWave, band) {
  let s = 0;
  for (let w = 1; w <= endWave; w++) s += chaosBandKillChance(w, band);
  return s * CHAOS_DUNGEON.KILLS_PER_WAVE;
}
