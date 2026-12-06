// Forward simulation of the whole game under the planner's policy, in time steps ("segments").
//
// Each segment it re-plans from the current levels, the same way the live planner does:
//  - skilling: each skill's best activity at its level (action time, success, XP), walking overhead, lucky tasks;
//  - combat: best gear you can craft at your Smith/Craft/Imbue tiers, best potion tier your Brew allows, the best
//    monster your Slay level unlocks, and the accuracy/strength choice that trains what is furthest behind;
//  - Delve: the best dungeon you can enter and survive; Fortify: estimated rate;
//  - gold: Plunder/Bard (by tier) and monster drops, all donated to Alms (plus your Alms XP bonus);
//  - quests: steps come up at the planner's quest rate and pay their XP rewards (incl. Alms) as they complete;
//  - time is split across tracks in proportion to the hours each still needs (so everything finishes together),
//    which is what the point planner aims for.
// It records milestones (gear and potion tiers, dungeons, Alms perks, each 99) and the time split per phase.

import { goldPerSuccess } from '../app/knowledge.js';
import { luckChance } from '../core/points.js';
import { fortifyRateEstimate } from '../core/raids.js';


const MAX = 50e6;
const COMBAT = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend', 'slay'];
const STYLE = { melee: ['strike', 'heft'], range: ['sight', 'draw'], magic: ['focus', 'surge'] };
const FAMILY_SKILL = { smith: 'melee', craft: 'range', imbue: 'magic' };
const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
const ALMS_PERKS = [10, 15, 20, 25, 35, 40, 45, 50, 55, 65, 70, 75, 80, 85, 95];

export async function simulate({ model: m, player, activitiesData: ad, recipes = {}, finishing = [], opts = {} }) {
  const seg = opts.segmentHours || 25;
  const maxHours = opts.maxHours || 300000;
  const overhead = opts.overhead || 1.3;           // walking + banking on top of action time
  const questStepsPerHour = opts.questStepsPerHour || 0.6;
  const xpT = m.xpTable.xpForLevel;
  const lvOf = xp => { let l = 1; while (xpT[l + 1] != null && xp >= xpT[l + 1] && l < 120) l++; return l; };

  // ---- state
  const p = JSON.parse(JSON.stringify(player));
  const skills = p.skills;
  const allSkills = Object.keys(skills);
  const done = s => (skills[s].xp || 0) >= MAX;
  const setLv = () => { for (const s of allSkills) skills[s].level = Math.min(99, lvOf(skills[s].xp || 0)); };
  const addXp = (s, x) => { if (!skills[s] || !(x > 0)) return; skills[s].xp = Math.min(MAX, (skills[s].xp || 0) + x); };

  // quests: up to 5 at a time, only ones your levels and earlier quests allow; XP paid when a quest completes
  const completed = new Set((p.quests && p.quests.completed) || []);
  const qProgress = {};
  const questsLeft = () => (m.quests || []).filter(q => !completed.has(q.id));
  const questOk = q => Object.entries(q.levelRequirements || {}).every(([s, l]) => (skills[s] ? skills[s].level : 1) >= l)
    && (q.questRequirements || []).every(id => completed.has(id))
    && (!q.totalLevelRequirement || Object.values(skills).reduce((a, x) => a + (x.level || 1), 0) >= q.totalLevelRequirement)
    && (!q.questCountRequirement || completed.size >= q.questCountRequirement)
    && !(q.unlockRequirements || []).length && !(q.steps || []).some(st => st.type === 'raid');
  let stepsLeft = questsLeft().reduce((a, q) => a + q.steps.length, 0);

  // equipment by family and tier from the recipes (what you could craft)
  const byFam = { melee: [], range: [], magic: [] };
  for (const [id, r] of Object.entries(recipes)) {
    const it = m.items[id];
    const fam = FAMILY_SKILL[r.skill];
    if (!it || !it.slot || !fam || it.gemTier || r.requiresTrimmedCape) continue;
    if ((r.materials || []).some(x => /_gem$/.test(x.itemId))) continue;
    byFam[fam].push({ id, tier: it.tier || 0 });
  }
  const craftTier = s => { const L = skills[s].level || 1; let t = 0; for (let i = 0; i < TIER_LEVELS.length; i++) if (L >= TIER_LEVELS[i]) t = i; return t; };


  let gearKey = null;

  // ---- helpers
  const luckC = () => luckChance(opts.luckLever || 3, skills.luck ? skills.luck.level : 1);
  function skillRate(s) {
    const sd = ad[s];
    if (!sd) return { xph: 0, gph: 0 };
    let best = { xph: 0, gph: 0 };
    const bonus = m.skilling.xpBonus(p, s);
    for (const a of sd.activities || []) {
      const r = m.skilling.activityRate(p, s, a, bonus);
      if (!r) continue;
      const perH = 3600 / (r.secPerProgress * overhead);
      const xph = r.xpPerProgress * perH;
      if (xph > best.xph) best = { xph, gph: goldPerSuccess(s, a.tier || 0) * perH };
    }
    const luck = 1 + luckChance(opts.luckLever || 3, skills.luck ? skills.luck.level : 1);
    return { xph: best.xph * luck, gph: best.gph * luck };
  }

  function setGear() {
    const tiers = { melee: craftTier('smith'), range: craftTier('craft'), magic: craftTier('imbue') };
    const slayLv = skills.slay ? skills.slay.level : 1;
    const key = JSON.stringify([tiers, Math.floor(slayLv / 10), Math.floor((skills.brew ? skills.brew.level : 1) / 10)]);
    if (key === gearKey) return null;
    gearKey = key;
    // own the best-tier pieces of each family (and plenty of matching ammo)
    const bank = [];
    for (const [fam, list] of Object.entries(byFam)) {
      const t = tiers[fam];
      for (const x of list) if (x.tier === t || (x.tier === t - 1 && !list.some(y => y.tier === t))) bank.push({ itemId: x.id, qty: m.items[x.id].ammoType ? 1e7 : 1 });
    }
    for (const b of player.bank || []) if (b && m.items[b.itemId] && (m.items[b.itemId].healHP)) bank.push({ itemId: b.itemId, qty: 1e6 });
    p.bank = bank;
    // potions: best tier per style your Brew level allows
    const brew = skills.brew ? skills.brew.level : 1;
    const act = {};
    for (const r of finishing) {
      if (!['melee', 'ranged', 'magic', 'defensive'].includes(r.style) || brew < (TIER_LEVELS[r.tier] || 1)) continue;
      if (!act[r.style] || r.tier > act[r.style].tier) act[r.style] = { tier: r.tier, potionId: r.resultId };
    }
    p.activePotions = Object.fromEntries(Object.entries(act).map(([k, v]) => [k, [{ potionId: v.potionId }]]));
    p.combatPotionUse = { combat: true };
    // loadouts: per family, the highest-tier piece for every slot you can craft, best weapon by attack + strength
    const AMMO = { range: 'arrow', crossbow: 'arrow', magic: 'missile', wand: 'missile' };
    const ATK = { melee: ['stabAttack', 'slashAttack', 'crushAttack', 'meleeStrength'], range: ['rangeAttack', 'rangeStrength'], magic: ['magicAttack', 'magicStrength'] };
    p.equipmentLoadouts = {};
    for (const fam of ['melee', 'range', 'magic']) {
      const items = bank.map(b => b.itemId).filter(id => byFam[fam].some(x => x.id === id));
      const score = id => ATK[fam].reduce((a, k) => a + (m.items[id][k] || 0), 0) * 3 + ['stabDefense', 'slashDefense', 'crushDefense', 'rangeDefense', 'magicDefense'].reduce((a, k) => a + (m.items[id][k] || 0), 0);
      const weapons = items.filter(id => m.items[id].slot === 'mainhand' && m.items[id].attackStyle).sort((x, y) => score(y) - score(x));
      if (!weapons.length) continue;
      const w = m.items[weapons[0]];
      const set = { mainhand: weapons[0] };
      for (const slot of ['head', 'cape', 'neck', 'body', 'offhand', 'hands', 'belt', 'ring1', 'legs', 'ring2', 'special']) {
        if (slot === 'offhand' && w.twoHanded) continue;
        const c = items.filter(id => m.items[id].slot === slot || (/^ring/.test(slot) && m.items[id].slot === 'ring')).sort((x, y) => score(y) - score(x));
        if (c.length) set[slot] = c[0];
      }
      const ammoType = AMMO[w.attackStyle];
      if (ammoType) { const am = items.filter(id => m.items[id].ammoType === ammoType).sort((x, y) => score(y) - score(x)); if (am.length) set.ammo = am[0]; }
      p.equipmentLoadouts[fam + '_1'] = set;
    }
    return { tiers, potions: Object.fromEntries(Object.entries(act).map(([k, v]) => [k, v.tier])) };
  }

  function availableMobs() {
    const slayLv = skills.slay ? skills.slay.level : 1;
    return (m.encounters || []).filter(e => e.isSlay !== false && (e.slayRequired || 1) <= slayLv).sort((a, b) => (a.slayRequired || 1) - (b.slayRequired || 1));
  }

  // Combat and raid choices only change meaningfully every few levels, so they are cached per 5-level bucket.
  const cache = new Map();
  const bucket = () => JSON.stringify([gearKey, ...COMBAT.map(s => Math.floor((skills[s] ? skills[s].level : 1) / 5))]);
  function cached(name, fn) {
    const k = name + '|' + bucket();
    if (!cache.has(k)) { cache.set(k, fn()); if (cache.size > 5000) cache.clear(); }
    return cache.get(k);
  }
  const combatFor = styleSkill => cached('c:' + styleSkill, () => combatForRaw(styleSkill));
  // best fight to train a given style skill (or anything, if none given)
  function combatForRaw(styleSkill) {
    const fam = Object.keys(STYLE).find(f => STYLE[f].includes(styleSkill));
    const lid = fam ? fam + '_1' : null;
    let best = null;
    const mobs = availableMobs().slice(-10);
    for (const e of mobs) {
      for (const l of lid ? [lid] : Object.keys(p.equipmentLoadouts)) {
        for (const xpToggle of ['strength', 'accuracy']) {
          const f = m.combat.fight(p, e.taskId, { loadoutId: l, xpToggle, usePotions: true });
          if (!f || !f.safe || !isFinite(f.secPerKill)) continue;
          const xp = f.xpPerKill;
          const v = styleSkill ? (xp[styleSkill] || 0) : Object.entries(xp).reduce((a, [s, x]) => a + (done(s) ? 0 : x), 0);
          const perH = 3600 / f.secPerKill;
          if (!best || v * perH > best.score) best = { score: v * perH, perH, xp, taskId: e.taskId, enc: e };
        }
      }
    }
    return best;
  }

  function goldPerKill(enc) {
    const tbl = (enc && enc.lootTable) || [];
    const tot = tbl.reduce((a, e) => a + (e.weight || 0), 0);
    const g = tbl.find(e => e.itemId === 'gold');
    if (!g || !tot) return 0;
    const q = Array.isArray(g.quantity) ? (g.quantity[0] + g.quantity[1]) / 2 : (g.quantity || 1);
    return g.weight / tot * q;
  }

  const delveRate = () => cached('delve', delveRateRaw);
  function delveRateRaw() {
    let best = null;
    if (!m.raids) return null;
    for (const r of m.raids.runs(p)) {
      if (!r.available || !r.safe) continue;
      const xph = r.delveXp / (r.seconds / 3600);
      if (!best || xph > best.xph) best = { xph, id: r.id, name: r.name, minutes: r.seconds / 60 };
    }
    return best;
  }

  // ---- run
  const events = [];
  const phases = [];
  let t = 0, lastPhase = { t: 0, hours: {} };
  const seen = new Set();
  const note = (key, text) => { if (!seen.has(key)) { seen.add(key); events.push({ hour: Math.round(t), text }); } };
  setLv();

  let segs = 0;
  const prof = {};
  const timed = (k, fn) => { const a = Date.now(); const r = fn(); prof[k] = (prof[k] || 0) + Date.now() - a; return r; };
  while (t < maxHours) {
    if (++segs % 5 === 0) { if (opts.onProgress) opts.onProgress({ hour: Math.round(t), segs, prof }); await new Promise(r => setTimeout(r, 0)); }
    setLv();
    const g = timed('gear', setGear);
    if (g) {
      for (const [fam, tier] of Object.entries(g.tiers)) note('gear:' + fam + ':' + tier, `Craft tier ${tier} ${fam} gear (Smith/Craft/Imbue level ${TIER_LEVELS[tier]})`);
      for (const [style, tier] of Object.entries(g.potions)) note('pot:' + style + ':' + tier, `Use tier ${tier} ${style} potions (Brew ${TIER_LEVELS[tier]})`);
    }
    // per-track rates and hours left
    const tracks = {};
    for (const s of Object.keys(ad)) {
      if (done(s) || COMBAT.includes(s)) continue;
      const r = timed('skill', () => skillRate(s));
      if (r.xph > 0) tracks[s] = { kind: 'skill', ...r, hours: (MAX - skills[s].xp) / r.xph };
    }
    // combat: one track per style skill + the parallel skills
    const styleTr = {};
    for (const s of ['strike', 'heft', 'sight', 'draw', 'focus', 'surge']) {
      if (done(s)) continue;
      const f = timed('combat', () => combatFor(s));
      if (f && f.xp[s] > 0) styleTr[s] = { f, hours: (MAX - skills[s].xp) / (f.xp[s] * f.perH) };
    }
    const anyFight = timed('combat', () => combatFor(null));
    const sideHours = ['life', 'spirit', 'dodge', 'defend', 'slay'].filter(s => !done(s)).map(s => {
      const x = anyFight && anyFight.xp[s] ? anyFight.xp[s] * anyFight.perH : 0;
      return x > 0 ? (MAX - skills[s].xp) / x : 0;
    });
    const styleSum = Object.values(styleTr).reduce((a, x) => a + x.hours, 0);
    const combatHours = Math.max(styleSum, ...sideHours, 0);
    if (combatHours > 0) tracks.combat = { kind: 'combat', hours: combatHours };
    const dr = !done('delve') ? timed('delve', delveRate) : null;
    if (dr) { tracks.delve = { kind: 'delve', xph: dr.xph, hours: (MAX - skills.delve.xp) / dr.xph }; note('raid:' + dr.id, `Start ${dr.name} runs (~${dr.minutes.toFixed(1)} min, ${Math.round(dr.xph)} Delve XP/h)`); }
    const fr = opts.fortifyXpPerHour || fortifyRateEstimate(p);
    if (skills.fortify && !done('fortify')) tracks.fortify = { kind: 'fortify', xph: fr, hours: (MAX - skills.fortify.xp) / fr };

    const totalH = Object.values(tracks).reduce((a, x) => a + x.hours, 0);
    const almsLeft = MAX - (skills.alms.xp || 0);
    if (!totalH && almsLeft <= 0 && (!skills.luck || done('luck'))) break;

    // play one segment
    const dt = Math.min(seg, Math.max(1, totalH || seg));
    let gold = 0;
    for (const [k, tr] of Object.entries(tracks)) {
      const h = totalH ? dt * tr.hours / totalH : 0;
      lastPhase.hours[k] = (lastPhase.hours[k] || 0) + h;
      if (tr.kind === 'skill') { addXp(k, tr.xph * h); gold += tr.gph * h; if (skills.luck) addXp('luck', tr.xph * h * luckC() / (1 + luckC())); }
      else if (tr.kind === 'delve' || tr.kind === 'fortify') addXp(k, tr.xph * h);
      else if (tr.kind === 'combat') {
        // split combat time over the style skills by hours left; side skills come along
        const parts = Object.values(styleTr).length ? Object.entries(styleTr) : [[null, { f: anyFight, hours: 1 }]];
        const sum = parts.reduce((a, [, x]) => a + x.hours, 0) || 1;
        for (const [, x] of parts) {
          if (!x.f) continue;
          const hh = h * x.hours / sum, kills = x.f.perH * hh;
          for (const [s, v] of Object.entries(x.f.xp)) addXp(s, v * kills);
          // lucky slay tasks: Luck XP equal to the Slay XP and the focus skill's XP (≈ half of a kill's XP), up to 3%
          if (skills.luck) addXp('luck', Math.min(0.03, luckC()) * 0.5 * Object.values(x.f.xp).reduce((a2, b2) => a2 + b2, 0) * kills);
          gold += goldPerKill(x.f.enc) * kills;
        }
      }
    }
    // quests
    {
      let budget = questStepsPerHour * dt;
      const active = questsLeft().filter(questOk).sort((a, b) => (qProgress[b.id] || 0) - (qProgress[a.id] || 0) || a.steps.length - b.steps.length).slice(0, 5);
      for (const q of active) {
        if (budget <= 0) break;
        const need = q.steps.length - (qProgress[q.id] || 0);
        const use = Math.min(need, budget / Math.max(1, active.length) * active.length);
        qProgress[q.id] = (qProgress[q.id] || 0) + Math.min(need, use);
        budget -= Math.min(need, use);
        if (qProgress[q.id] >= q.steps.length - 1e-9) {
          completed.add(q.id);
          for (const [sk, x] of Object.entries((q.rewards && q.rewards.xp) || {})) addXp(sk, x);
          for (const it of (q.rewards && q.rewards.items) || []) if (it.itemId === 'gold') gold += it.quantity || 0; // donated to Alms
          if ((q.rewards && q.rewards.unlocks || []).length) note('qu:' + q.id, `Quest ${q.name} done → ${q.rewards.unlocks.join(', ')}`);
        }
      }
      stepsLeft = questsLeft().reduce((a, q) => a + q.steps.length - (qProgress[q.id] || 0), 0);
      if (stepsLeft <= 0) note('quests', 'All quests done');
    }
    // gold → Alms
    if (gold > 0 && skills.alms) addXp('alms', gold * (1 + m.skilling.xpBonus(p, 'alms')));
    t += dt;

    setLv();
    for (const s of allSkills) if (done(s)) note('99:' + s, `${s} 99`);
    if (skills.alms) for (const l of ALMS_PERKS) if (lvOf(skills.alms.xp) >= l) note('alms:' + l, `Alms ${l} perk`);
    if (skills.slay) for (const r of (m.raids && m.raids.list) || []) if (r.slayLevelRequired && skills.slay.level >= r.slayLevelRequired) note('raidopen:' + r.id, `${r.name} opens (Slay ${r.slayLevelRequired})`);
    // phase summary every ~10% of the way (based on levels)
    if (t - lastPhase.t >= (opts.phaseHours || 2000)) { phases.push(summ(lastPhase, t)); lastPhase = { t, hours: {} }; }

    const left = allSkills.filter(s => !done(s) && s !== 'luck' && s !== 'alms');
    if (!left.length) {
      // Only Alms and/or Luck left: Plunder for gold (Alms) — its tasks also roll lucky (Luck); if Alms is done,
      // train whatever skill has the most XP per hour for lucky tasks. Both fill at the same time.
      let hA = 0, hL = 0, s0 = 'plunder';
      const aLeft = skills.alms ? Math.max(0, MAX - (skills.alms.xp || 0)) : 0;
      if (aLeft > 0) {
        const r = skillRate('plunder');
        if (r.gph > 0) hA = aLeft / (r.gph * (1 + m.skilling.xpBonus(p, 'alms'))); else hA = Infinity;
      }
      if (skills.luck && !done('luck')) {
        let best = 0;
        if (aLeft > 0) best = skillRate('plunder').xph;
        else for (const s of Object.keys(ad || {})) { const r = skillRate(s); if (r.xph > best) { best = r.xph; s0 = s; } }
        const lr = best * luckC() / (1 + luckC());
        hL = lr > 0 ? (MAX - (skills.luck.xp || 0)) / lr : Infinity;
      }
      const h = Math.max(hA, hL);
      if (isFinite(h) && h > 0) {
        lastPhase.hours[s0] = (lastPhase.hours[s0] || 0) + h; t += h;
        if (aLeft > 0) { addXp('alms', aLeft); note('99:alms', 'alms 99 (Plunder for gold at the end)'); }
        if (skills.luck && !done('luck')) { addXp('luck', MAX - (skills.luck.xp || 0)); note('99:luck', 'luck 99 (from lucky tasks at the end)'); }
      }
      break;
    }
  }
  phases.push(summ(lastPhase, t));
  setLv();
  return {
    prof, hours: Math.round(t), events, phases,
    finalLevels: Object.fromEntries(allSkills.map(s => [s, skills[s].level])),
    unfinished: allSkills.filter(s => !done(s)),
    questsDone: stepsLeft <= 0,
  };

  function summ(ph, tEnd) {
    const tot = Object.values(ph.hours).reduce((a, b) => a + b, 0) || 1;
    const share = Object.entries(ph.hours).sort((a, b) => b[1] - a[1]).map(([k, h]) => [k, Math.round(100 * h / tot)]);
    return { from: Math.round(ph.t), to: Math.round(tEnd), share, levels: Object.fromEntries(allSkills.map(s => [s, lvOf(skills[s].xp || 0)])) };
  }
}
