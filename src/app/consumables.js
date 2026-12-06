// Consumables that should never sit in the bank:
//  - Teleport crystals: each gives 5 teleport charges; a charge fires on its own when your next task is far away
//    (T1 over 15,000 px → a random bank, T2 over 12,000 → nearest bank, T3 over 10,000 → the destination itself),
//    highest tier first. Charges only help once consumed, so all crystals are consumed.
//  - Combat XP lamps: flat XP to Strike/Heft/Sight/Draw/Focus/Surge → used at once on the one with most hours left.
//  - Skill XP lamps: XP = multiplier × the chosen skill's level. Used now only when that saves more hours than keeping
//    it for a later level would (later XP is bigger, but later XP per hour is higher too).

const COMBAT_LAMP_SKILLS = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge'];

export function createConsumables({ conn, cfg, planner, status }) {
  let hold = [];
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const bankOf = p => (p.bank || []).filter(b => b && (b.qty || 0) > 0);

  function plan(m) {
    // (hold: lamps kept for later, with why)
    const p = S.player;
    if (!p) return [];
    const ctx = planner.valueContext(m);
    const lvl = s => (p.skills[s] && p.skills[s].level) || 1;
    const left = s => Math.max(0, 50e6 - ((p.skills[s] && p.skills[s].xp) || 0));
    const hl = (ctx && ctx.o.hoursLeft) || {};
    const out = [];
    hold = [];
    for (const b of bankOf(p)) {
      const it = m.items[b.itemId];
      if (!it || it.type !== 'consumable') continue;
      if (it.consumableType === 'teleport') out.push({ kind: 'crystal', id: b.itemId, qty: b.qty, text: 'Consume ' + b.qty + '× ' + (it.name || b.itemId) + ' (+' + b.qty * (it.chargesPerUse || 5) + ' teleport charges)' });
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
          if (xp >= 50e6) continue;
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
    return out;
  }

  async function apply(m) {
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
