// Drop model for the simulator: the expected number per hour of each chance item the current time split produces.
// Ownership then follows P = 1 − e^{−Λ}, Λ = Σ perHour × hours (simulate.js). Every rate comes from the game's rules
// (docs/mechanics.md, the collection-log catalog's rate column) or the game data in the model; nothing is assumed:
//  - Pets: chance per action = XP gained ÷ 10M, 1 pet drop in 5 shiny (÷ 50M); all-skills pet: XP in any skill
//    ÷ 100M (shiny ÷ 500M). The chance is linear in XP, so per hour it is XP per hour ÷ 10M, whatever the action size.
//  - Lucky tools (items with unlockType 'tool' and lucky, not shiny): skill XP ÷ 1M per action; the Enchanted Lantern
//    (unlockSkill 'all_skills') XP in any skill ÷ 10M, its shiny ÷ 50M. Shiny skill lucky tools have no rate in the
//    rules, so they are an unpriced log section (UNPRICED.shinyTools).
//  - Monster rares: 1 / oneInChance per loot roll; a corrupted kill rolls the loot 2 more times (rollsPerKill).
//  - Dungeon rares: one roll per finished run for every rare in the dungeon at the raid model's chance.
//  - Plunder: Thief's Gauntlets of the task's tier, 1 in 500 (T0) or 1 in 1,000 × tier per successful action.
//  - Discover chests (one per successful action, ceil((tier + 1) / 2) loot rolls each): D1 / D2 tools at
//    1 in (300 − 20 × tier) / (1,500 − 100 × tier) per roll, a hit giving a random D tool you don't own.
// Only XP from training actions rolls (ruling K): XP lumps (log-entry Luck XP, the lucky stamp, donated gold) don't.
// Past the 500M XP cap a skill gains nothing, so its XP rolls nothing, and its lucky tasks are taken to pay no Luck XP
// (ruling L). Log sections the model can't price are listed by unpricedLogSections (ruling J).

/** Hard XP cap per skill (docs/mechanics.md). */
export const XP_CAP = 500e6;

/**
 * Collection-log sections the model can't price, each naming what would price it (ruling J). The same strings go in
 * dropRates' notes, simulate's `blocking` and its `excluded`.
 */
export const UNPRICED = Object.freeze({
  chest: 'chest drops: add the chest loot table (items per chest tier) to the game data',
  fortress: 'fortress rares: record the rare odds from a Fortress run',
  chaos: 'chaos dungeon drops: record the odds from a Chaos run',
  shinyTools: 'shiny skill lucky tools: record their drop rate (not in docs/mechanics.md)',
  almanacs: 'almanacs: add what triggers an almanac roll to the game rules',
  relics: 'relics and telescopes: model task completions (they drop per finished task)',
  quests: 'quests and quest unlocks: record quest times (not in the game data)',
  firsts: 'first gather/process/create entries: model one action of every activity',
});
const UNPRICED_SET = new Set(Object.values(UNPRICED));
export const isUnpriced = note => UNPRICED_SET.has(note);

/**
 * The unpriced log sections that still hold entries you lack. Shiny skill lucky tools are checked item by item; the
 * other sections can't be told apart in the model, so they count as open while the log is incomplete.
 */
export function unpricedLogSections(m, st) {
  const out = [];
  const shiny = Object.entries(m.items || {}).some(([id, it]) => it && it.unlockType === 'tool' && it.lucky && it.shiny
    && it.unlockSkill !== 'all_skills' && !(st.own['tools:' + id] >= 0.5));
  if (shiny) out.push(UNPRICED.shinyTools);
  if (!(st.logTotal > 0 && st.logCount >= st.logTotal)) {
    for (const k of ['chest', 'fortress', 'chaos', 'almanacs', 'relics', 'quests', 'firsts']) out.push(UNPRICED[k]);
  }
  return out;
}

/** The skill whose lucky tasks a track's Luck XP comes from: the skilling skill, or Slay for fights. */
export const taskSkill = t => (t && t.src ? (t.src.kind === 'skill' ? t.src.skill : t.src.kind === 'fight' ? 'slay' : null) : null);

const LOG_PETS = 1e7, SHINY_PETS = 5e7, ALL_PET = 1e8, ALL_SHINY = 5e8;
const TOOL = 1e6, LANTERN = 1e7, LANTERN_SHINY = 5e7;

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
    else if (bySkill[it.unlockSkill] && !it.shiny) bySkill[it.unlockSkill].push({ key: 'tools:' + id, div: TOOL });
  }
  byM.set(sig, out = { bySkill, any });
  return out;
}

const D_ONE_IN = { 1: t => 300 - 20 * t, 2: t => 1500 - 100 * t };

/**
 * dropRates(st, p, m, shares, tracks, opts) -> [{ key, perHour, log }]
 * Expected drops per hour of everything not yet owned (own < 0.5) under the time split `shares`. `log` marks a
 * collection-log entry. Only skills in st.skills and under the 500M cap count, as in simulate. opts.notes: an array
 * that collects what the model can't price (deduplicated).
 */
export function dropRates(st, p, m, shares, tracks, opts = {}) {
  const notes = opts.notes || [];
  const note = s => { if (!notes.includes(s)) notes.push(s); };
  const owned = k => st.own[k] >= 0.5;
  const acc = new Map();
  const add = (key, v) => { if (v > 0 && !owned(key)) acc.set(key, (acc.get(key) || 0) + v); };

  // XP per hour by skill under this split (Luck from lucky tasks included), skills under the cap only.
  const live = k => st.skills[k] && st.skills[k].xp < XP_CAP;
  const capped = k => st.skills[k] && st.skills[k].xp >= XP_CAP;
  const xp = {};
  let total = 0;
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    for (const k in t.xp) { const v = s * t.xp[k]; if (v > 0 && live(k)) { xp[k] = (xp[k] || 0) + v; total += v; } }
    const ts = taskSkill(t);
    if (t.luckXp > 0 && live('luck') && !(ts && capped(ts))) { xp.luck = (xp.luck || 0) + s * t.luckXp; total += s * t.luckXp; }
  }

  const keys = xpChanceKeys(m, Object.keys(st.skills));
  for (const s in keys.bySkill) if (xp[s] > 0) for (const e of keys.bySkill[s]) add(e.key, xp[s] / e.div);
  if (total > 0) for (const e of keys.any) add(e.key, total / e.div);

  const encs = m.combat && m.combat.encById;
  for (const id in shares) {
    const s = shares[id], t = tracks[id];
    if (!(s > 0) || !t || !t.known) continue;
    const src = t.src;
    if (id === 'fortify') note(UNPRICED.fortress);
    if (!src) continue;
    if (src.kind === 'fight') {
      const enc = (encs && encs[src.taskId]) || (m.encounters || []).find(e => e.taskId === src.taskId);
      for (const d of (enc && enc.rareDrops) || []) {
        if (d.oneInChance > 0) add('log:' + src.taskId + ':' + d.itemId, s * src.killsPerHour * src.rollsPerKill / d.oneInChance);
      }
    } else if (src.kind === 'raid') {
      if (src.raidId === 'chaos' || src.raidId === 'gauntlet') { note(UNPRICED.chaos); continue; }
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
      note(UNPRICED.chest);
    }
  }
  const out = [];
  for (const [key, perHour] of acc) out.push({ key, perHour, log: true });
  return out;
}
