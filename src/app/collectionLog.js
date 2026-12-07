// What the collection log is made of (2,368 entries, counted from the game's own section code, build bb1d2538), and
// how many of each you have. Totals for sections built from game tables are fixed numbers from that scan; the
// game's own collectionsTotal is shown next to the sum so a game update that changes them is visible.
import { fortressOwned } from './raidRates.js';
import { endPlayer } from '../core/endState.js';

const FIXED = {
  skilling_gather: ['Gathering and processing', 175], skilling_create: ['Creating (every craftable, incl. Chaos/God gear)', 427],
  task_completion_unlocks: ['Task-completion relics and telescopes', 43], alms_rewards: ['Alms Path rewards', 24],
  quest_unlocks: ['Quest unlocks', 41], barter_almanacs: ['Barter almanacs', 4], plunder_gauntlets: ["Plunder: Thief's Gauntlets T0–T10", 11],
  raid_chaos: ['Chaos Dungeon (specials, tools, materials, milestones)', 140], raid_gauntlet: ['The Fortress (rares and milestones)', 90],
};
const TIERS = ['feeble', 'dire', 'savage', 'fell', 'ancient', 'chaos'];

export function collectionLogStatus(m, p, questState) {
  const col = p.collections || {};
  const n = k => Object.values(col[k] || {}).filter(Boolean).length;
  const rows = [];
  const add = (label, have, total, note) => rows.push({ label, have: Math.min(have, total), total, note: note || '' });
  // capes and pets come from XP
  const skills = Object.keys(p.skills || {});
  const capes = p.capes || {}, pets = p.pets || {};
  add('Skill capes (level 99) + max cape', skills.filter(s => capes[s] && capes[s].skillCape).length + (capes.maxCape ? 1 : 0), 31, '50M XP each');
  add('Trimmed capes + trimmed max cape', skills.filter(s => capes[s] && capes[s].trimmedCape).length + (capes.trimmedMaxCape ? 1 : 0), 31, '100M XP each; level 120 (400M XP) for Slay, Delve, Fortify, Luck, Alms');
  add('Pets', skills.filter(s => pets[s] && pets[s].normal >= 1).length + (pets.allSkills && pets.allSkills.normal >= 1 ? 1 : 0), 31, 'chance per action = XP ÷ 10M; all-skills pet XP ÷ 100M');
  add('Shiny pets', skills.filter(s => pets[s] && pets[s].shiny >= 1).length + (pets.allSkills && pets.allSkills.shiny >= 1 ? 1 : 0), 31, '1 in 5 pet drops; all-skills shiny XP ÷ 500M');
  const tools = (p.unlocks && p.unlocks.tools) || {};
  add('Lucky tools', Object.keys(tools).filter(k => tools[k] && /_lucky$/.test(k) && !/_shiny_lucky$/.test(k)).length, 31, 'chance per action = XP ÷ 1M (lantern ÷ 10M)');
  add('Shiny lucky tools', Object.keys(tools).filter(k => tools[k] && /_shiny_lucky$/.test(k)).length, 31, 'lantern XP ÷ 50M');
  add('Quests', ((questState && questState.completed) || []).length, (m.quests || []).length);
  for (const w of TIERS) {
    let have = 0, total = 0;
    for (const e of m.encounters || []) {
      if (e.isSlay === false || !(e.rareDrops || []).length || e.taskId.indexOf(w + '_') !== 0) continue;
      total += e.rareDrops.length;
      for (const d of e.rareDrops) if (col[e.taskId] && col[e.taskId][d.itemId]) have++;
    }
    add(w[0].toUpperCase() + w.slice(1) + ' monsters (each monster\'s own rare drops)', have, total, w === 'chaos' ? 'needs Slay 100+' : '');
  }
  for (const r of (m.raids && m.raids.list) || []) {
    const dt = r.dropTable || {};
    const total = (dt.rare || []).length + (dt.milestone || []).length;
    if (FIXED['raid_' + r.id] || !total) continue;
    add(r.name || r.id, n('raid_' + r.id), total, '1 roll per finished run');
  }
  let chestHave = 0;
  for (let t = 0; t <= 10; t++) chestHave += n('chest_t' + t);
  add('Treasure chest drops T0–T10', chestHave, 56, '1 in 100 + 50 × tier per loot roll each');
  add('Chest D1 / D2 tools', n('chest_d1') + n('chest_d2'), 62, 'D1 1 in 300→100, D2 1 in 1,500→500 per loot roll (better from higher chests)');
  for (const [k, [label, total]] of Object.entries(FIXED)) add(label, n(k), total);
  const sum = rows.reduce((a, r) => a + r.total, 0), have = rows.reduce((a, r) => a + r.have, 0);
  return { rows, sum, have, gameTotal: p.collectionsTotal || null, gameCount: p.collectionsCount || null };
}

/**
 * Luck-based sections, as extra hours beyond the XP goals. None of these is chased early: upgrades come first, most of
 * these arrive on the way to 100M XP, and what's still missing is farmed at the end, when every action is fastest.
 * Each row: { label, hours (expected extra, at end-game speed), note }.
 */
export function endGoals(m, p, ctx, rr, knowledge) {
  const rows = [];
  if (!ctx) return { rows, hours: 0 };
  const col = p.collections || {};
  const ad = ctx.ad || {};
  const T = m.valuation.targetXp;
  const xpOf = s => (p.skills[s] && p.skills[s].xp) || 0;
  const at99 = s => ({ ...p, skills: { ...p.skills, [s]: { ...(p.skills[s] || {}), level: 99 } } });
  // farmed at the very end, on the (nearly) finished account
  const pe = endPlayer(m, p);
  const endRate = s => (ad[s] ? m.valuation.rateAt(pe, s, 99, ad) : m.valuation.rateAfter(p, s, ad, 1)) || ctx.rates[s] || 0;
  const collect = ps => (ps.length && m.raids && m.raids.runsToCollect ? m.raids.runsToCollect(ps) : 0);

  // Shiny pets (1 in 5 pet drops → one per 50M XP on average) and pets (one per 10M XP)
  let petH = 0, missing = 0;
  for (const s of Object.keys(p.skills || {})) {
    const pet = (p.pets && p.pets[s]) || {};
    const left = Math.max(0, T(s) - xpOf(s)), r = endRate(s);
    if (!(r > 0)) continue;
    if (!(pet.shiny >= 1)) { petH += Math.exp(-left / 5e7) * 5e7 / r; missing++; }
    else if (!(pet.normal >= 1)) petH += Math.exp(-left / 1e7) * 1e7 / r;
  }
  rows.push({ label: 'Pets and shiny pets still missing at the XP goal', hours: petH, note: missing + ' shiny pets to go; each has about a 1 in ' + Math.round(Math.exp(1e8 / 5e7)) + ' chance of not showing by 100M XP' });

  // Chests: loot rolls needed per tier vs the chests Discover makes on the way
  const disc = (ad.discover && ad.discover.activities) || [];
  const tbl = (m.xpTable && m.xpTable.xpForLevel) || {};
  const TL = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  let chestH = 0, rollsAll = 0;
  for (let t = 0; t <= 10; t++) {
    const have = Object.values(col['chest_t' + t] || {}).filter(Boolean).length;
    const ps = [1, 1, 1, 1].map(() => 1 / (100 + 50 * t)).concat(t % 2 === 0 ? [1, 1].map(() => 1 / (300 - 20 * t)) : []);
    const need = collect(ps.slice(0, Math.max(0, ps.length - have)));
    const rollsPer = Math.ceil((t + 1) / 2);
    const a = disc.find(x => (x.tier || 0) === t);
    const r = a && m.skilling.activityRate(at99('discover'), 'discover', a);
    if (!r) continue;
    // chests made while this tier is your best Discover activity (from now on)
    const lo = Math.max(xpOf('discover'), tbl[TL[t]] || 0), hi = t < 10 ? (tbl[TL[t + 1]] || 0) : T('discover');
    const natural = Math.max(0, hi - lo) / Math.max(1, r.xpPerProgress);
    const extra = Math.max(0, need / rollsPer - natural);
    rollsAll += (natural + extra) * rollsPer;
    chestH += extra * r.secPerProgress / 3600;
  }
  // D1/D2 tools: 31 each, a random unowned one per hit; best odds from T10 chests (1 in 100 / 1 in 500 per roll)
  const dHave = k => Object.values(col[k] || {}).filter(Boolean).length;
  const dRolls = (31 - dHave('chest_d1')) * 100 + (31 - dHave('chest_d2')) * 500;
  const a10 = disc.find(x => (x.tier || 0) === 10), r10 = a10 && m.skilling.activityRate(at99('discover'), 'discover', a10);
  const dExtra = r10 ? Math.max(0, dRolls - rollsAll) / 6 * r10.secPerProgress / 3600 : 0;
  rows.push({ label: 'Treasure chest drops and D1/D2 tools', hours: chestH + dExtra, note: 'extra low-tier Discover tasks for the chest tiers you out-level before their drops are done' });

  // Thief's Gauntlets: successful Plunder actions at each tier (1 in 500 at T0, 1 in 1,000 × tier)
  const pl = (ad.plunder && ad.plunder.activities) || [];
  let gH = 0;
  for (let t = 0; t <= 10; t++) {
    if (col.plunder_gauntlets && col.plunder_gauntlets['thiefs_gauntlets_t' + t]) continue;
    const a = pl.find(x => (x.tier || 0) === t);
    const r = a && m.skilling.activityRate(at99('plunder'), 'plunder', a);
    if (!r) continue;
    const need = t === 0 ? 500 : 1000 * t;
    const lo = Math.max(xpOf('plunder'), tbl[TL[t]] || 0), hi = t < 10 ? (tbl[TL[t + 1]] || 0) : T('plunder');
    const natural = Math.max(0, hi - lo) / Math.max(1, r.xpPerProgress);
    gH += Math.max(0, need - natural) * r.secPerProgress / 3600;
  }
  rows.push({ label: "Thief's Gauntlets T0–T10", hours: gH, note: 'hand-slot gear from Plunder; each Plunder task counts its chance, this is only the extra Plunder for tiers still missing at the end' });
  rows.push({ label: 'Lucky tools, relics, telescopes, almanacs', hours: 0, note: 'expected on the way: tools at XP ÷ 1M per action, relics 1 in 100–1,000 per finished task, almanacs from Barter (1 in 1,000–5,000 at tier 10)' });
  // The Fortress: Banners (team depth), Ledgers (your deposits in one run) and each band's rares, one roll per
  // cleared wave. Fortify needs 400M XP anyway, so these come from the same runs; only what's out of reach counts.
  if (rr && rr.fortEnd && m.fortress) {
    const owned = fortressOwned(m, p);
    const r = rr.fortEnd.xp;
    const lr = m.fortress.logRuns(r, owned, rr.cal && rr.cal.rare, owned.sizes);
    const fortifyRuns = rr.fortifyEnd > 0 ? Math.max(0, m.valuation.targetXp('fortify') - xpOf('fortify')) / rr.fortifyEnd * 3600 / r.seconds : 0;
    const extraRuns = Math.max(0, (isFinite(lr.runs) ? lr.runs : 0) - fortifyRuns);
    const ledgersOut = Math.max(0, owned.ledgersTotal - Math.max(owned.ledgers, rr.fortEnd.deposits.ledgers));
    rows.push({ label: 'Fortress Banners, Ledgers and rares', hours: extraRuns * r.seconds / 3600,
      note: 'from the game\'s rules and your lobby (walking speed, bag). End-game run (you + 4 clones, role skills 99): about wave ' + r.waves + ' in ' + Math.round(r.seconds / 60) + ' min; ' + Math.round(isFinite(lr.runs) ? lr.runs : 0) + ' runs for the rares vs ' + Math.round(fortifyRuns) + ' runs for Fortify 120'
        + (lr.blocked || ledgersOut ? '; ' + (lr.blocked + ledgersOut) + ' entries are past that depth and need a stronger army (more action-speed and success sources, or real teammates)' : '')
        + '; rare odds: 0.0238% × waves into the band up to 64 waves' + (rr.cal && rr.cal.rare ? ' (checked against the odds your runs showed)' : '') + ', a band hit split evenly over its items until measured'
        + (rr.fortifyEnd > 0 ? '' : '; the Fortify XP formula is not fitted yet, so the runs Fortify 120 needs anyway are not offset') });
  } else rows.push({ label: 'Fortress Banners, Ledgers and rares', hours: null, note: 'not counted yet: the planner needs your walking speed and bag size from the Fortress lobby (open the Fortress party once, or let the Fortress runner set it up).' });
  // Chaos Dungeon: tablets and glyphs per 20-wave section, specials and tools by depth. The waves are built on the
  // server and the drop rates are only shown live in a run, so this stays open until the planner has seen one.
  const ck = knowledge && knowledge.chaos ? knowledge.chaos() : null;
  const cbest = ck && ck.runs && ck.runs.length ? Math.max(...ck.runs.map(x => x.wave || 0)) : 0;
  rows.push({ label: 'Chaos Dungeon (specials, tools, tablets, glyphs)', hours: null,
    note: cbest ? 'your deepest run so far: wave ' + cbest + '; drop rates recorded for ' + Object.keys(ck.odds || {}).length + ' of 7 bands' : 'not counted yet: needs Slay 20 and Delve 20. The game files hold its tablets (reach waves 20…140) and glyphs (reach them within 4:00, 8:40, 13:20, 18:00, 22:40, 27:36, 32:48) but not how its waves are built or its drop rates; both are recorded from your first run' });
  return { rows, hours: rows.reduce((a, r) => a + (r.hours || 0), 0) };
}
