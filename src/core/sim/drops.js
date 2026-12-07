// Drop model for the simulator: the expected number per hour of each chance item the current time split produces.
// Ownership then follows P = 1 − e^{−Λ}, Λ = Σ perHour × hours (simulate.js). Every rate comes from the game's rules
// (docs/mechanics.md, the collection-log catalog's rate column) or the game data in the model; nothing is assumed:
//  - Pets: chance per action = XP gained ÷ 10M, 1 pet drop in 5 shiny (÷ 50M); all-skills pet: XP in any skill
//    ÷ 100M (shiny ÷ 500M). The chance is linear in XP, so per hour it is XP per hour ÷ 10M, whatever the action size.
//  - Lucky tools (items with unlockType 'tool' and lucky): skill XP ÷ 1M per action, shiny 1 in 5 of those (÷ 5M);
//    the Enchanted Lantern (unlockSkill 'all_skills') XP in any skill ÷ 10M (shiny ÷ 50M).
//  - Monster rares: 1 / oneInChance per loot roll; a corrupted kill rolls the loot 2 more times (rollsPerKill).
//  - Dungeon rares: one roll per finished run for every rare in the dungeon at the raid model's chance.
//  - Plunder: Thief's Gauntlets of the task's tier, 1 in 500 (T0) or 1 in 1,000 × tier per successful action.
//  - Discover chests (one per successful action, ceil((tier + 1) / 2) loot rolls each): D1 / D2 tools at
//    1 in (300 − 20 × tier) / (1,500 − 100 × tier) per roll, a hit giving a random D tool you don't own.
// Not modelled (listed in opts.notes): chest-tier drops (the chest loot table is not in the model's game data),
// Fortress and Chaos Dungeon rares (server-side odds, need a measured run), task-completion relics and telescopes,
// Barter almanacs.

const LOG_PETS = 1e7, SHINY_PETS = 5e7, ALL_PET = 1e8, ALL_SHINY = 5e8;
const TOOL = 1e6, TOOL_SHINY = 5e6, LANTERN = 1e7, LANTERN_SHINY = 5e7;

/**
 * Keys whose chance scales with XP gained: { bySkill: {[skill]: [{key, div}]}, any: [{key, div}] }. A gain of x XP in
 * skill s adds x / div to Λ of every bySkill[s] entry and of every `any` entry. Memoised per model and skill list.
 */
const xpKeyMemo = new WeakMap();
export function xpChanceKeys(m, skills) {
  let byM = xpKeyMemo.get(m); if (!byM) xpKeyMemo.set(m, byM = new Map());
  const sig = skills.join(',');
  let out = byM.get(sig);
  if (out) return out;
  const bySkill = {}, any = [{ key: 'pet:allSkills', div: ALL_PET }, { key: 'shiny:allSkills', div: ALL_SHINY }];
  for (const s of skills) bySkill[s] = [{ key: 'pet:' + s, div: LOG_PETS }, { key: 'shiny:' + s, div: SHINY_PETS }];
  for (const [id, it] of Object.entries(m.items || {})) {
    if (!it || it.unlockType !== 'tool' || !it.lucky) continue;
    if (it.unlockSkill === 'all_skills') any.push({ key: 'tools:' + id, div: it.shiny ? LANTERN_SHINY : LANTERN });
    else if (bySkill[it.unlockSkill]) bySkill[it.unlockSkill].push({ key: 'tools:' + id, div: it.shiny ? TOOL_SHINY : TOOL });
  }
  byM.set(sig, out = { bySkill, any });
  return out;
}

const D_ONE_IN = { 1: t => 300 - 20 * t, 2: t => 1500 - 100 * t };

/**
 * dropRates(st, p, m, shares, tracks, opts) -> [{ key, perHour, log }]
 * Expected drops per hour of everything not yet owned (own < 0.5) under the time split `shares`. `log` marks a
 * collection-log entry. opts.extraXp: {[skill]: perHour} of XP gained outside the tracks (Alms from donated gold);
 * opts.notes: an array that collects what the model can't price (deduplicated).
 */
export function dropRates(st, p, m, shares, tracks, opts = {}) {
  const notes = opts.notes || [];
  const note = s => { if (!notes.includes(s)) notes.push(s); };
  const owned = k => st.own[k] >= 0.5;
  const acc = new Map();
  const add = (key, v) => { if (v > 0 && !owned(key)) acc.set(key, (acc.get(key) || 0) + v); };

  // XP per hour by skill under this split (Luck from lucky tasks included).
  const xp = {};
  let total = 0;
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    for (const k in t.xp) { const v = s * t.xp[k]; if (v > 0) { xp[k] = (xp[k] || 0) + v; total += v; } }
    if (t.luckXp > 0 && st.skills.luck) { xp.luck = (xp.luck || 0) + s * t.luckXp; total += s * t.luckXp; }
  }
  for (const k in opts.extraXp || {}) { const v = opts.extraXp[k]; if (v > 0) { xp[k] = (xp[k] || 0) + v; total += v; } }

  const keys = xpChanceKeys(m, Object.keys(st.skills));
  for (const s in keys.bySkill) if (xp[s] > 0) for (const e of keys.bySkill[s]) add(e.key, xp[s] / e.div);
  if (total > 0) for (const e of keys.any) add(e.key, total / e.div);

  const encs = m.combat && m.combat.encById;
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    const src = t.src;
    if (id === 'fortify') note('fortress rares: record the rare odds from a Fortress run');
    if (!src) continue;
    if (src.kind === 'fight') {
      const enc = (encs && encs[src.taskId]) || (m.encounters || []).find(e => e.taskId === src.taskId);
      for (const d of (enc && enc.rareDrops) || []) {
        if (d.oneInChance > 0) add('log:' + src.taskId + ':' + d.itemId, s * src.killsPerHour * src.rollsPerKill / d.oneInChance);
      }
    } else if (src.kind === 'raid') {
      if (src.raidId === 'chaos' || src.raidId === 'gauntlet') { note('chaos dungeon drops: record the odds from a Chaos run'); continue; }
      for (const r of src.rares || []) add('log:raid_' + src.raidId + ':' + r.itemId, s * src.runsPerHour * r.p);
    } else if (src.kind === 'skill' && src.skill === 'plunder') {
      const gid = 'thiefs_gauntlets_t' + src.tier;
      if (m.items && m.items[gid]) add('log:plunder_gauntlets:' + gid, s * src.successPerHour / (src.tier === 0 ? 500 : 1000 * src.tier));
    } else if (src.kind === 'skill' && src.skill === 'discover') {
      const rolls = s * src.successPerHour * Math.ceil((src.tier + 1) / 2);
      for (const d of [1, 2]) {
        const free = Object.keys(m.items || {}).filter(k => { const it = m.items[k]; return it && it.unlockType === 'tool' && it.dtool && (it.dtool === 2 ? 2 : 1) === d && !owned('tools:' + k); });
        for (const k of free) add('tools:' + k, rolls / D_ONE_IN[d](src.tier) / free.length);
      }
      note('unmodelled: treasure chest tier drops (chest loot table not in the game data)');
    } else if (src.kind === 'skill' && src.skill === 'barter') note('unmodelled: barter almanacs');
  }
  const out = [];
  for (const [key, perHour] of acc) out.push({ key, perHour, log: true });
  return out;
}
