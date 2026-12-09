// Consumables that should never sit in the bank:
//  - Teleport crystals: each gives 5 teleport charges; a charge fires on its own when your next task is far away
//    (T1 over 15,000 px → a random bank, T2 over 12,000 → nearest bank, T3 over 10,000 → the destination itself),
//    highest tier first. Charges only help once consumed, so all crystals are consumed.
//  - Combat XP lamps: flat XP to Strike/Heft/Sight/Draw/Focus/Surge → used at once on the one with most hours left.
//  - Skill XP lamps: XP = multiplier × the chosen skill's level. Used now only when that saves more hours than keeping
//    it for a later level would (later XP is bigger, but later XP per hour is higher too).

import { oldStepOff } from './oldSteps.js';

const COMBAT_LAMP_SKILLS = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge'];

export function createConsumables({ conn, cfg, planner, status }) {
  const S = conn.state;
  let hold = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const bankOf = p => (p.bank || []).filter(b => b && (b.qty || 0) > 0);

  function plan(m) {
    // (hold: lamps kept for later, with why)
    const p = S.player;
    if (!p) return [];
    const ctx = planner.valueContext(m);
    const lvl = s => (p.skills[s] && p.skills[s].level) || 1;
    const left = s => Math.max(0, m.valuation.targetXp(s) - ((p.skills[s] && p.skills[s].xp) || 0));
    const hl = (ctx && ctx.o.hoursLeft) || {};
    const out = [];
    const crystals = [];
    hold = [];
    for (const b of bankOf(p)) {
      const it = m.items[b.itemId];
      if (!it || it.type !== 'consumable') continue;
      if (it.consumableType === 'teleport') crystals.push({ id: b.itemId, qty: b.qty, tier: it.teleportTier || 1, name: it.name || b.itemId, charges: it.chargesPerUse || 5 });
      if (it.consumableType === 'combat_lamp' && ctx) {
        // Flat XP saves (XP ÷ XP per hour), and combat rates only go up as you level, so a combat lamp is worth the
        // most right now, on the combat skill where an hour earns the least XP.
        const sk = COMBAT_LAMP_SKILLS.filter(s => left(s) >= (it.xpFlat || 0) && ctx.rates[s] > 0).sort((a, c) => ctx.rates[a] - ctx.rates[c])[0];
        if (sk) out.push({ kind: 'lamp', id: b.itemId, skill: sk, qty: b.qty, text: 'Use ' + b.qty + '× ' + (it.name || b.itemId) + ' on ' + sk + ' (' + ((it.xpFlat || 0) / ctx.rates[sk]).toFixed(1) + ' h each)' });
      }
      if (it.consumableType === 'lamp' && ctx) {
        // Skill lamps give multiplier × the skill's level. Using one now saves the hours that XP would take from here
        // (incl. reaching new activities sooner); saving it saves (multiplier × a later level) at that level's XP per
        // hour. Each is compared for every skill, and the lamp is used now only where now is worth the most.
        const mult = it.xpMultiplier || 0;
        let bestNow = null, bestLater = 0;
        for (const sk of Object.keys(ctx.ad || {})) {
          if (!p.skills[sk] || sk === 'alms') continue;
          const xp = (p.skills[sk].xp) || 0, L = lvl(sk);
          if (xp >= m.valuation.targetXp(sk)) continue;
          const gain = mult * L;
          if (gain > left(sk)) continue;
          const h0 = m.valuation.skillHoursFrom(p, sk, xp, ctx.ad), h1 = m.valuation.skillHoursFrom(p, sk, xp + gain, ctx.ad);
          const now = (isFinite(h0) && isFinite(h1)) ? h0 - h1 : 0;
          if (!bestNow || now > bestNow.h) bestNow = { sk, h: now, L };
          for (let L2 = Math.max(L + 1, 10); L2 <= 98; L2 += 4) {
            const r = m.valuation.rateAt(p, sk, L2, ctx.ad);
            if (r > 0) bestLater = Math.max(bestLater, mult * L2 / r);
          }
        }
        if (bestNow && bestNow.h > 0 && bestNow.h >= bestLater) out.push({ kind: 'lamp', id: b.itemId, skill: bestNow.sk, qty: 1, text: 'Use ' + (it.name || b.itemId) + ' on ' + bestNow.sk + ' (saves ' + bestNow.h.toFixed(1) + ' h now vs ' + bestLater.toFixed(1) + ' h at best later)' });
        else if (bestNow) hold.push({ id: b.itemId, qty: b.qty, now: bestNow, later: bestLater, text: 'Keep ' + b.qty + '× ' + (it.name || b.itemId) + ': ' + bestLater.toFixed(1) + ' h at a later level vs ' + Math.max(0, bestNow.h).toFixed(1) + ' h now' });
      }
    }
    // Teleport crystals are finite (Alms Path rewards), and once a crystal is turned into charges the game spends them
    // by itself on every far trip. So they stay in the bank until your planned tasks include far trips worth it:
    // with no charges left, one crystal is used when the trips coming up in your queue (after the planner has
    // rerolled/picked against long walks) would each save at least cfg.teleportMinMinutes (default 3) of walking.
    // Higher tiers save more (T3 goes straight there, T2 to the nearest bank, T1 to a random bank — often no help).
    const tele = (p.activePotions && p.activePotions.teleport) || [];
    const chargesLeft = [].concat(tele).reduce((a, x) => a + ((x && (x.chargesRemaining != null ? x.chargesRemaining : x.charges)) || 0), 0);
    if (crystals.length && !chargesLeft && m.travelTier && ctx) {
      const nodes = [];
      const cur = S.currentTask && S.currentTask.task ? m.nodeOfOption(S.currentTask) : (p.currentNodeId || null);
      if (cur) nodes.push(cur);
      for (const sl of planner.filledSlots()) { const o = (sl.options || [])[sl.selectedIndex || 0]; const n = o && m.nodeOfOption(o); if (n) nodes.push(n); }
      const speed = ctx.speed || 12;
      const minPx = (cfg.teleportMinMinutes != null ? cfg.teleportMinMinutes : 3) * 60 * speed;
      let pick = null;
      for (const c of crystals.slice().sort((a, b2) => b2.tier - a.tier)) {
        const saves = [];
        for (let i = 1; i < nodes.length; i++) { const d = m.dist(nodes[i - 1], nodes[i]); const s2 = d - m.travelTier(nodes[i - 1], nodes[i], c.tier); if (s2 > 0) saves.push(s2); }
        const good = saves.filter(x => x >= minPx);
        if (good.length && (!pick || good.length > pick.good)) pick = { c, good: good.length, avg: good.reduce((a, x) => a + x, 0) / good.length };
      }
      if (pick) out.push({ kind: 'crystal', id: pick.c.id, qty: 1, text: 'Use 1× ' + pick.c.name + ' (+' + pick.c.charges + ' charges): ' + pick.good + ' far trip(s) coming up save ~' + (pick.avg / speed / 60).toFixed(1) + ' min each' });
      else hold.push({ text: 'Keep ' + crystals.map(c => c.qty + '× ' + c.name).join(', ') + ': no far trip in your planned queue is worth a charge' });
    } else if (crystals.length) hold.push({ text: 'Keep ' + crystals.map(c => c.qty + '× ' + c.name).join(', ') + ' (' + chargesLeft + ' charges still active)' });
    return out;
  }

  async function apply(m) {
    if (oldStepOff(status)) return 0; // the old tool's logic: off until ported (app/oldSteps.js)
    let n = 0;
    for (const x of plan(m)) {
      await pace(); status(x.text + '…');
      let got = null;
      const want = x.kind === 'crystal' ? ['crystal_result'] : ['lamp_result', 'lamp_rejected'];
      const off = conn.onMessage(type => { if (want.includes(type)) got = type; });
      if (x.kind === 'crystal') conn.send('use_teleport_crystal', x.qty > 1 ? { crystalId: x.id, quantity: x.qty } : { crystalId: x.id });
      else conn.send('use_lamp', { lampId: x.id, skillId: x.skill, quantity: x.qty });
      try { await conn.waitFor(() => got, 8000, 'no answer'); } catch (e) { /* move on */ } finally { if (typeof off === 'function') off(); }
      if (got && got !== 'lamp_rejected') n++;
      await sleep(1200);
    }
    return n;
  }

  return { plan, apply, held: () => hold.slice() };
}
