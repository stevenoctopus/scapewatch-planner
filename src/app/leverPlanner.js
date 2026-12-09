// Suggests all point settings (shared pool: skills, Quests, Luck; each skill's pool: activities, quantities, locations)
// and applies them at a human pace, using the same messages as the game's weights screen.

import { oldStepOff } from './oldSteps.js';
import { planSkillLevers, planSkillInternals, leverMoves } from '../core/points.js';
import { questStatus, questRewardsLeft } from './questManager.js';
import { luckExtra, luckUnlockCount, collectionLuckXp } from '../core/rules.js';
import { raidRates } from './raidRates.js';
import { endPlayer } from '../core/endState.js';
import { endGoals } from './collectionLog.js';

export function createLeverPlanner({ conn, cfg, getModel, status, knowledge, planner }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  let busy = false, travelCache = null, travelModel = null, memo = { key: null, val: null };

  function travelFn(m, cs) {
    if (travelModel !== m) { travelCache = new Map(); travelModel = m; }
    const all = [];
    for (const list of Object.values(cs.nodesData || {})) for (const n of list) all.push(n.id);
    const sample = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 60)) === 0);
    return id => {
      if (travelCache.has(id)) return travelCache.get(id);
      let s = 0, n = 0;
      for (const o of sample) { if (o === id) continue; const d = (m.travel || m.dist)(id, o); if (isFinite(d)) { s += d; n++; } }
      const v = n ? s / n : 0;
      travelCache.set(id, v);
      return v;
    };
  }

  function questInfo(m, p, cs, ctx) {
    const qs = S.quests || {};
    const active = qs.active || {}, done = new Set(qs.completed || []);
    const lv = s => (p.skills && p.skills[s] && p.skills[s].level) || 1;
    let remainingSteps = 0;
    for (const q of m.quests || []) {
      if (done.has(q.id)) continue;
      const st = questStatus(q, p, qs, m);
      // active quests count only while their remaining steps are doable (a kill/raid step above your Slay blocks it)
      if (active[q.id]) { if (st.doableNow) remainingSteps += q.steps.length - (active[q.id].currentStep || 0); continue; }
      if (st.canStart && st.doableNow) remainingSteps += q.steps.length;
    }
    const th = (cs.taskHistory || []).map(t => t.timestamp).filter(Boolean).sort((a, b) => a - b);
    const span = th.length > 5 ? (th[th.length - 1] - th[0]) / 3.6e6 : 0;
    const tasksPerHour = span > 1 ? Math.min(10, (th.length - 1) / span) : 2;
    const rows = (S.taskQueue || []).filter(sl => sl && sl.options && sl.options.length);
    const skillOptionsPerRow = rows.length ? rows.reduce((s, sl) => s + sl.options.filter(o => o && o.kind === 'skill').length, 0) / rows.length : 2;
    // What finishing quests sooner is worth: XP, items and credits are the same whenever they arrive, but unlocks
    // (quest tools, charms, an extra queue row, …) save time from the moment you have them. So each hour a quest
    // finishes earlier saves (its unlocks' hours ÷ hours left in the game); quests it opens up count at half.
    let unlockValue = cfg.questValue;
    if (ctx && ctx.econ && remainingSteps > 0) {
      const total = Object.values(ctx.o.hoursLeft || {}).filter(x => isFinite(x) && x > 0).reduce((a, b) => a + b, 0) || 1;
      const uh = (q, depth) => {
        let h = 0;
        for (const id of (q.rewards && q.rewards.unlocks) || []) h += ctx.econ.value(id) || 0;
        if (depth < 2) for (const q2 of m.quests || []) if (!done.has(q2.id) && (q2.questRequirements || []).includes(q.id)) h += 0.5 * uh(q2, depth + 1);
        return h;
      };
      let sum = 0;
      for (const q of m.quests || []) {
        if (done.has(q.id)) continue;
        const st = questStatus(q, p, qs, m);
        const steps = active[q.id] ? (st.doableNow ? q.steps.length - (active[q.id].currentStep || 0) : 0) : (st.canStart && st.doableNow ? q.steps.length : 0);
        if (steps > 0) sum += (uh(q, 0) / total) * steps;
      }
      unlockValue = sum / remainingSteps;
    }
    return { remainingSteps, tasksPerHour, skillOptionsPerRow, unlockValue };
  }

  function suggest(m, force) {
    const cs = S.customState, p = S.player;
    if (!cs || !cs.weights || !cs.weights.skills || !p || !p.skills || !m) return null;
    const ad = m.skilling.getActivitiesData();
    if (!ad) return null;
    const key = JSON.stringify([knowledge && Math.round((knowledge.goldPerHour() || 0) / 50), knowledge && knowledge.taskGoldSamples(), cfg.goldPerHourGuess, (S.taskQueue || []).length, cs.weights, cs.totalSkillCredits, cs.individualSkillCredits, { levels: Object.values(p.skills).map(s => s.level) }, cfg.leverLocks, cfg.innerLocks, cfg.questValue, S.quests]);
    // Recompute when settings, points, credits or locks change; level-ups only refresh it once a minute.
    const struct = key.replace(/"levels":\[[^\]]*\]/, '');
    if (!force && memo.val && (memo.key === key || (memo.struct === struct && Date.now() - (memo.at || 0) < 60000))) return memo.val;

    const speed = m.valuation.moveSpeed(p);
    const invSize = 28 + 4 * Object.values((p.unlocks && p.unlocks.satchels) || {}).filter(Boolean).length;
    const travel = travelFn(m, cs);
    const inner = {}, overhead = {};
    const ctx = planner.valueContext(m);
    const qi = 'quests' in cs.weights.skills ? questInfo(m, p, cs, ctx) : null;
    // Hours every finished task is worth on top of its own XP: +1 reroll and +1 skill credit, and one more queue
    // row that may hold a quest step.
    const perTaskHours = 2 * ((ctx && ctx.o.creditHours) || 0) + (qi && qi.remainingSteps ? (qi.unlockValue || 0) / (qi.tasksPerHour || 2) : 0);
    for (const [skill, sd] of Object.entries(ad)) {
      if (cfg.leverLocks[skill + ':inner']) continue;
      const bonus = m.skilling.xpBonus(p, skill);
      const r = planSkillInternals({
        sd, acts: (cs.weights.activities || {})[skill] || {}, nodeW: (cs.weights.nodes || {})[skill] || {},
        nodes: (cs.nodesData || {})[skill] || [], rate: a => itemAwareRate(m, p, ctx, skill, sd, a, bonus),
        travel, speed, invSize, free: (cs.individualSkillCredits || {})[skill] || 0, locked: (cfg.innerLocks || {})[skill] || {},
        perTaskXp: perTaskHours * ((ctx && ctx.rates && ctx.rates[skill]) || 0),
        nodeFree: id => { const n = m.nodesById && m.nodesById[id]; const b = n && S.diary && S.diary[n.nearestBankId]; return (b && b.tier) || 0; },
      });
      if (!r) continue;
      inner[skill] = r;
      overhead[skill] = r.plan.overhead;
    }
    // Slay: the master's monsters are rolled by their own weight/quantity levers (Slay's own credits).
    // Each monster is scored by everything a kill gives (XP, drops, new collection-log items, minus food, ammo,
    // potions) per second of fighting; monsters you can't fight safely get as little weight as possible.
    const slayPlan = ctx && !cfg.leverLocks['slay:inner'] ? planSlay(m, p, cs, ctx, perTaskHours) : null;
    if (slayPlan) inner.slay = slayPlan;
    const T = m.valuation.targetXp;
    const gold = planner.goldModel(m, p, ad);
    const raid = raidSummary(m, p, ctx);
    const qr = questRewardsLeft(m, S.quests);
    // Delve and Fortify: 400M XP each, nearly all of it earned late, so the hours use the end-game dungeon and
    // Fortress rates (projected gear and levels; corrected by your own Fortress runs once there is one)
    const rr = raidRates(m, p, knowledge);
    const guesses = { ...cfg, delveXpPerHourGuess: Math.max(raid.bestDelvePerHour || 0, rr.delveEnd || 0) || cfg.delveXpPerHourGuess, fortifyXpPerHour: rr.fortifyEnd || 0, fortifyMeasured: !!(rr.cal && rr.cal.measured), endPlayer: endPlayer(m, p), questXp: qr.xp };
    const h0 = m.valuation.hoursToMax(p, ad, null, overhead, gold.goldPerHour, guesses);
    const h = { total: h0.total, per: { ...h0.per } };
    const current = cs.weights.skills;
    const quests = qi;
    // Gold per hour while doing each gold skill's tasks: gold per action (learned, else estimate) × actions per hour,
    // with that skill's walking overhead.
    const goldPerHour = planner.goldRatesBySkill(m, p, ad, overhead);
    const almsLeft = Math.max(0, T('alms') - ((p.skills.alms && p.skills.alms.xp) || 0) - (qr.xp.alms || 0) - qr.gold) / (1 + m.skilling.xpBonus(p, 'alms'));
    // Luck: what's left after quest rewards and the collection log (10 × Luck level per entry), and the XP per hour
    // of training over the rest of the game (lucky tasks pay Luck XP equal to their own doubled XP: planSkillLevers
    // counts 2 × chance × this rate)
    const lvLuck = (p.skills.luck && p.skills.luck.level) || 1;
    const logLeft = Math.max(0, (p.collectionsTotal || 0) - (p.collectionsCount || 0));
    const luckLeft = Math.max(0, T('luck') - ((p.skills.luck && p.skills.luck.xp) || 0) - (qr.xp.luck || 0) - logLeft * collectionLuckXp((lvLuck + 110) / 2));
    // play time those hours take: combat skills train in parallel (same kills), everything else adds up
    const hp0 = s2 => (isFinite(h0.per[s2]) ? h0.per[s2] : 0);
    const st0 = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge'];
    const cmb0 = Math.max(st0.reduce((a, s2) => a + hp0(s2), 0), hp0('life'), hp0('slay'), hp0('spirit'), hp0('dodge') + hp0('defend'));
    const skillsT = Math.max(1, cmb0 + Object.entries(h0.per).filter(([sk]) => ![...st0, 'life', 'slay', 'spirit', 'dodge', 'defend', 'luck', 'alms'].includes(sk)).reduce((a, [, v]) => a + (isFinite(v) ? v : 0), 0));
    let xpAll = 0;
    for (const s2 of Object.keys(p.skills)) if (s2 !== 'luck' && s2 !== 'alms' && isFinite(h0.per[s2]) && h0.per[s2] > 0) xpAll += Math.max(0, T(s2) - ((p.skills[s2] && p.skills[s2].xp) || 0));
    // end-game Luck training: the fastest skilling skill at 99 on the finished account, with both of its lucky tools (+1%)
    let endRate = 0;
    for (const s2 of Object.keys(ad || {})) { const r2 = m.valuation.rateAt(endPlayer(m, p), s2, 99, ad) || 0; if (r2 > endRate) endRate = r2; }
    const luckIn = p.skills.luck ? { left: luckLeft, xpPerHour: xpAll / skillsT, gameHours: skillsT, extra: luckExtra(p, null, m.items), inCap: luckUnlockCount(p) * 0.0005, endExtra: 0.002 + 22 * 0.0005 + 0.01, endRate } : null;
    const goldIn = { left: almsLeft, perHour: goldPerHour, base: cfg.otherGoldPerHour, skillShare: cfg.skillTimeShare, gameHours: skillsT, endRate: planner.goldEndRate(m, p, ad) };
    const plan = planSkillLevers({
      gold: goldIn,
      current, hoursLeft: h.per, free: cs.totalSkillCredits || 0, locked: cfg.leverLocks || {}, quests,
      luckLevel: (p.skills.luck && p.skills.luck.level) || 1,
      luck: luckIn,
    });
    // Hours outside the shared pool's reach (combat, Slay, raid skills…); Alms is already inside the plan via gold skills.
    // Combat skills train together (each kill: chosen style skill, Life, Defend/Dodge, Slay, Spirit), so they are
    // not simply added: the time is the longest of the parallel tracks.
    const hp = s2 => (isFinite(h0.per[s2]) ? h0.per[s2] : 0);
    const styleSkills = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge'];
    const combatHours = Math.max(styleSkills.reduce((a, s2) => a + hp(s2), 0), hp('life'), hp('slay'), hp('spirit'), hp('dodge') + hp('defend'));
    const log = collectionLogHours(m, p, ctx);
    const combatAndLog = Math.max(combatHours, log.killHours); // log farming kills also train combat
    const otherOutside = Object.entries(h0.per).filter(([sk, v]) => !(sk in current) && sk !== 'alms' && sk !== 'luck' && isFinite(v) && ![...styleSkills, 'life', 'slay', 'spirit', 'dodge', 'defend', 'delve'].includes(sk)).reduce((a, [, v]) => a + v, 0);
    const raidTrack = Math.max(hp('delve'), raid.logHours); // raid runs for the log also give Delve XP
    // Skill pets (chance per action = XP / 10M): odds you'll have each one by 99, and the expected extra time
    // at your best rate for the ones you won't. (Lucky tools at XP / 1M are near-certain by 99.)
    let petHours = 0, petsMissing = 0;
    for (const [sk, sd] of Object.entries(ad)) {
      const pet = p.pets && p.pets[sk];
      if (pet && pet.normal >= 1) continue;
      petsMissing++;
      const left = m.valuation.xpLeft(p, sk);
      const rate = (ctx && ctx.rates && ctx.rates[sk]) || 0;
      if (rate > 0) petHours += Math.exp(-left / 1e7) * 1e7 / rate;
      void sd;
    }
    // luck-based log sections (pets, chests, gauntlets…): never chased early, farmed at the end for whatever is missing
    let endLog = { rows: [], hours: 0 };
    try { endLog = endGoals(m, p, ctx, rr, knowledge); } catch (e) { /* estimate only */ }
    void petHours;
    const outside = otherOutside + combatAndLog + raidTrack + endLog.hours;
    // Alms fills in parallel from task gold: everything is done when the slower of the two finishes.
    const almsH = isFinite(gold.almsHours) ? gold.almsHours : 0;
    const innerMoves = Object.entries(inner).flatMap(([skill, r]) => r.moves.map(mv => ({ ...mv, skill })));
    memo = { key, struct, at: Date.now(), val: { perTaskHours, ...plan, current, hours: h.per, gold, log, raid, combatHours, petHours, petsMissing, endLog, raidRates: rr, unknown: h0.unknown || [], delveHours: hp('delve'), totalHours: h.total, totalNow: Math.max(outside + plan.now.skillHours + plan.now.questHours, plan.now.almsHours, plan.now.luckHours || 0), totalPlan: Math.max(outside + plan.plan.skillHours + plan.plan.questHours, plan.plan.almsHours, plan.plan.luckHours || 0), goldPerHourBySkill: goldPerHour, moves: leverMoves(current, plan.target), inner, innerMoves, quests } };
    return memo.val;
  }

  // An activity's worth per unit of progress = its XP plus what it makes minus what it uses (at their current value,
  // which includes demand from your gear and brewing goals), all in this skill's XP so the own-point planner can
  // weigh activities by everything they give.
  function itemAwareRate(m, p, ctx, skill, sd, a, bonus) {
    const r = m.skilling.activityRate(p, skill, a, bonus);
    if (!r || !ctx || !ctx.econ || !(ctx.rates && ctx.rates[skill])) return r;
    const rec = (knowledge && knowledge.recipe(skill, a.id)) || {};
    const out = rec.output || (sd.type === 'gathering' ? a.id : null);
    let hours = 0;
    if (out && out !== 'scrap_loot') hours += ctx.econ.value(out);
    if (rec.input && rec.input !== 'scrap_loot' && rec.input !== 'gold') hours -= ctx.econ.value(rec.input);
    return { ...r, xpPerProgress: Math.max(r.xpPerProgress * 0.05, r.xpPerProgress + hours * ctx.rates[skill]) };
  }

  function planSlay(m, p, cs, ctx, perTaskHours = 0) {
    const sd0 = cs.slayData;
    const master = p.queueMaster || 'tier1';
    const ids = (sd0 && sd0.tierEncounters && sd0.tierEncounters[master]) || [];
    if (!ids.length || !m.combat) return null;
    const slayLv = (p.skills.slay && p.skills.slay.level) || 1;
    const acts = [];
    for (const id of ids) {
      const e = m.combat.encById[id];
      if (!e || (e.slayRequired || 1) > slayLv) continue;
      acts.push({ id, level: 1, baseQty: (sd0 && sd0.baseQuantity) || 40, successXP: 1 });
    }
    if (!acts.length) return null;
    const perKill = {};
    for (const a of acts) {
      let v = null;
      try { v = m.valuation.optionValue(p, { kind: 'slay', task: { taskId: a.id, killTarget: 100, killCount: 0 } }, ctx.o); } catch (e) { v = null; }
      const f = m.combat.bestFight(p, a.id);
      if (!v || v.unsafe || !f) { perKill[a.id] = { secPerProgress: 60, xpPerProgress: 1e-6 }; continue; }
      const gross = v.parts.filter(x => x.label !== 'Time' && x.label !== 'Credits').reduce((s2, x) => s2 + x.hours, 0) / 100;
      perKill[a.id] = { secPerProgress: f.secPerKill, xpPerProgress: Math.max(1e-6, gross * 3600) };
    }
    return planSkillInternals({
      sd: { type: 'gathering', activities: acts }, acts: (cs.weights.activities || {}).slay || {}, nodeW: {}, nodes: [],
      rate: a => perKill[a.id], travel: () => 0, speed: 10, free: (cs.individualSkillCredits || {}).slay || 0, locked: (cfg.innerLocks || {}).slay || {},
      perTaskXp: perTaskHours * 3600,
    });
  }

  // Expected kills to collect every missing item a monster drops (they can come in any order), then hours at
  // your best safe fight. Each item is counted at the monster where it's quickest. Monsters you can't fight
  // safely yet are listed separately.
  function collectionLogHours(m, p, ctx) {
    const out = { killHours: 0, items: 0, blocked: 0, top: [] };
    if (!m.combat || !ctx) return out;
    const have = ctx.o.collectedOf || (() => false);
    const best = {};
    const fights = {};
    for (const e of m.encounters) {
      const f = m.combat.bestFight(p, e.taskId);
      fights[e.taskId] = f;
      // The log has one entry per monster per rare drop (common loot isn't in it), so every monster's own list
      // has to be finished — the same item from another monster doesn't count.
      if (e.isSlay === false) continue;
      for (const d of (e.rareDrops || []).filter(x => x.oneInChance)) {
        if (have(d.itemId, e.taskId)) continue;
        best[e.taskId + '|' + d.itemId] = { enc: e.taskId, p: 1 / d.oneInChance };
      }
    }
    const byEnc = {};
    for (const [id, b] of Object.entries(best)) (byEnc[b.enc] = byEnc[b.enc] || []).push(b.p);
    for (const [enc, ps] of Object.entries(byEnc)) {
      out.items += ps.length;
      const f = fights[enc];
      if (!f) { out.blocked += ps.length; continue; }
      // E[kills to get all] = ∫ (1 − Π(1 − e^{−p t})) dt
      const tMax = 12 / Math.min(...ps);
      const n = 400;
      let kills = 0;
      for (let i = 0; i < n; i++) { const t = (i + 0.5) * tMax / n; kills += (1 - ps.reduce((a, q) => a * (1 - Math.exp(-q * t)), 1)) * tMax / n; }
      const hrs = kills * f.secPerKill / 3600;
      out.killHours += hrs;
      out.top.push({ enc, items: ps.length, kills: Math.round(kills), hours: hrs });
    }
    out.top.sort((a, b) => b.hours - a.hours);
    out.top = out.top.slice(0, 5);
    return out;
  }

  // Raids: per dungeon you can enter, run time, Delve XP/h, value per hour, and hours to collect its log items.
  function raidSummary(m, p, ctx) {
    const out = { list: [], bestDelvePerHour: 0, logHours: 0, logItems: 0, blockedItems: 0, best: null };
    if (!m.raids || !m.raids.list.length) return out;
    const have = (ctx && ctx.o.collectedOf) || (() => false);
    const E = ctx && ctx.econ;
    for (const r of m.raids.runs(p)) {
      const hrs = r.seconds / 3600;
      const missing = r.rares.filter(x => !have(x.itemId, 'raid_' + r.id));
      const ms = (r.milestones || []).filter(x => !have(x.itemId));
      const kcRuns = Math.max(0, ...ms.filter(x => x.kind === 'kc').map(x => x.threshold || 0));
      const runsNeeded = Math.max(m.raids.runsToCollect(missing.map(x => x.p)), kcRuns);
      let value = 0;
      if (E) {
        for (const c of r.commons) value += E.gain(c.itemId, c.qty);
        for (const x of r.rares) value += E.gain(x.itemId, x.p, x.p, 'raid_' + r.id);
      }
      const delveRate = ctx && ctx.rates && ctx.rates.delve;
      // a real wipe overrides the maths until your combat levels are 5+ higher in total than they were then
      const last = knowledge && knowledge.raidResult && knowledge.raidResult(r.id);
      if (last && last.result === 'wipe' && knowledge.combatSum() < (last.combat || 0) + 5) {
        r.safe = false;
        r.blockers = ['you wiped on wave ' + (last.wave || '?') + (last.of ? ' of ' + last.of : '') + ' (train combat/Life ~' + ((last.combat || 0) + 5 - knowledge.combatSum()) + ' more levels first)'].concat(r.blockers || []);
      }
      const row = { id: r.id, name: r.name, available: r.available, safe: r.safe, minutes: r.seconds / 60, delvePerHour: r.delveXp / hrs,
        valuePerHour: value / hrs, logItems: missing.length + ms.length, logHours: runsNeeded * hrs, blockers: r.blockers };
      out.list.push(row);
      if (r.available && r.safe) {
        out.bestDelvePerHour = Math.max(out.bestDelvePerHour, row.delvePerHour);
        out.logHours += row.logHours;
        if (!out.best || row.delvePerHour > out.best.delvePerHour) out.best = row;
      } else out.blockedItems += row.logItems;
      out.logItems += row.logItems;
      void delveRate;
    }
    return out;
  }

  async function apply(m) {
    if (oldStepOff(status)) return 0; // the old Points table: off (app/oldSteps.js); the plan's own points are app/solvePoints.js
    if (busy) return;
    const sg = suggest(m, true);
    if (!sg || (!sg.moves.length && !sg.innerMoves.length)) { status('Points already match the plan.'); return; }
    busy = true;
    try {
      let n = 0;
      for (const mv of sg.moves) {
        await pace(); n++;
        status('Setting ' + mv.skillId + ' ' + mv.from + ' → ' + mv.to + '…');
        conn.send('set_skill_lever', { skillId: mv.skillId, newValue: mv.to });
      }
      for (const mv of sg.innerMoves) {
        await pace(); n++;
        status('Setting ' + mv.skill + ' ' + mv.id + (mv.leverType ? ' ' + mv.leverType : '') + ' ' + mv.from + ' → ' + mv.to + '…');
        if (mv.type === 'node') conn.send('set_node_lever', { skillId: mv.skill, nodeId: mv.id, newValue: mv.to });
        else conn.send('set_activity_lever', { skillId: mv.skill, activityId: mv.id, leverType: mv.leverType, newValue: mv.to });
      }
      await sleep(600);
      await conn.refreshCustomState().catch(() => {});
      memo.key = null;
      const after = suggest(m, true);
      const left = after ? after.moves.length + after.innerMoves.length : 0;
      status(left ? n + ' changes sent; ' + left + ' still differ from the plan (the game may have refused some — not enough credits?).' : 'Points updated (' + n + ' changes).', !!left);
      cfg.lastLeverApply = Date.now(); cfg.save();
    } finally { busy = false; }
  }

  return { suggest, apply, isBusy: () => busy, _test: { collectionLogHours, planSlay } };
}
