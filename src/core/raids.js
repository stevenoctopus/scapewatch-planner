// Raids (Dungeons): run time, Delve XP, drops and collection-log items per run, from raids.json and the game's rules.
//
// Rules used (raids.json comment + Constants):
//  - 5-player party (clones fill empty seats); play order: waves, corrupted wave, boss wave; 10 s between waves, 30 s countdown.
//  - Corrupted mobs: stats ×1.25 (outer) / ×1.5 (centre); boss = tier's BOSS_LIFE_MULT × the mob's HP (5× Feeble … 7.5× Ancient).
//  - Rares: one roll per completed run, every rare in the dungeon at RAID_RARE_ONE_IN (100/200/400/800/1600).
//  - Commons: up to maxQuantity scaled by your damage share (estimate: 1/5 of the party's damage → 20%).
//  - Delve XP: damage dealt × tier multiplier (0.5 … 1.5) + completion XP (100 … 500).
//  - Milestones: glyph for finishing under a time, tablet after a kill count of runs.
// Estimates: party damage = 5 × your own damage per second; you must be able to fight every mob safely.

const RARE_ONE_IN = { feeble: 100, dire: 200, savage: 400, fell: 800, ancient: 1600 };
const DELVE_MULT = { feeble: 0.5, dire: 0.75, savage: 1, fell: 1.25, ancient: 1.5 };
const DELVE_DONE = { feeble: 100, dire: 200, savage: 300, fell: 400, ancient: 500 };
const BOSS_MULT = { feeble: 5, dire: 5.625, savage: 6.25, fell: 6.875, ancient: 7.5 };
const PARTY = 5;

export function createRaidModel({ raids, combat, mobTypes }) {
  const list = (raids && raids.raids) || [];

  function mobFight(p, mobTypeId) {
    if (!combat.encById[mobTypeId] && mobTypes[mobTypeId]) combat.encById[mobTypeId] = { taskId: mobTypeId, name: mobTypeId, mobs: [{ mobType: mobTypeId }] };
    return combat.bestFight(p, mobTypeId) || null;
  }

  /** One run of a tiered dungeon: { available, safe, seconds, delveXp, rares: [{itemId,p}], commons, milestones, blockers } */
  function run(p, raid) {
    const slay = (p.skills && p.skills.slay && p.skills.slay.level) || 1;
    const delve = (p.skills && p.skills.delve && p.skills.delve.level) || 1;
    const out = { id: raid.id, name: raid.name, available: slay >= (raid.slayLevelRequired || 1) && delve >= (raid.delveLevelRequired || 1), needDelve: raid.delveLevelRequired || 0, needSlay: raid.slayLevelRequired || 0, safe: true, seconds: 0, delveXp: 0, damage: 0, blockers: [] };
    if (!raid.waves || !raid.waves.length || !RARE_ONE_IN[raid.id]) return null; // chaos / fortress: endless modes
    const waves = [...raid.waves.map(w => ({ w, kind: 'normal' })), { w: raid.corruptedWave || [], kind: 'corrupted' }, { w: raid.bossWave || [], kind: 'boss' }];
    let secs = 30 + 10 * (waves.length - 1);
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
    out.damage = hpTotal / PARTY;
    out.delveXp = out.damage * DELVE_MULT[raid.id] + DELVE_DONE[raid.id];
    const dt = raid.dropTable || {};
    out.rares = (dt.rare || []).map(r => ({ itemId: r.itemId, p: 1 / (RARE_ONE_IN[raid.id] || r.oneInChance || 100) }));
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

// Fortress (skilling raid) Fortify XP per hour — estimate from the game's constants:
// each deposit action gives 1 + 0.36 × wave XP (25% on a fail), finishing gives waves² XP; waves come every 20 s
// after a 120 s start. Unknowns (estimates): ~4 s per deposit, and the wave you reach ≈ 20 + the average level of
// the Fortress role skills (fish/cook, mine/smith, forage/craft, invoke/imbue, farm/brew).
export function fortifyRateEstimate(p) {
  const roles = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew'];
  const avg = roles.reduce((a, s) => a + ((p.skills && p.skills[s] && p.skills[s].level) || 1), 0) / roles.length;
  const W = 20 + avg;
  const T = 120 + 20 * W;                    // seconds per run
  const actions = T / 4;
  const xpActions = actions * (1 + 0.36 * W / 2) * (0.75 + 0.25 * 0.25);
  return (xpActions + W * W) / (T / 3600);
}
