// What the collection log is made of (2,368 entries, counted from the game's own section code, build bb1d2538), and
// how many of each you have. Totals for sections built from game tables are fixed numbers from that scan; the
// game's own collectionsTotal is shown next to the sum so a game update that changes them is visible.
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
