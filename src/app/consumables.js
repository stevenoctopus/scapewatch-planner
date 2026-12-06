// Consumables that should never sit in the bank:
//  - Teleport crystals: each gives 5 teleport charges; a charge fires on its own when your next task is far away
//    (T1 over 15,000 px → a random bank, T2 over 12,000 → nearest bank, T3 over 10,000 → the destination itself),
//    highest tier first. Charges only help once consumed, so all crystals are consumed.
//  - Combat XP lamps: flat XP to Strike/Heft/Sight/Draw/Focus/Surge → used at once on the one with most hours left.
//  - Skill XP lamps: XP = multiplier × the chosen skill's level, so they're kept until a skill is high (cfg.lampLevel,
//    default 90) and then used on the skill where that XP saves the most hours (never past 99).

const COMBAT_LAMP_SKILLS = ['strike', 'heft', 'sight', 'draw', 'focus', 'surge'];

export function createConsumables({ conn, cfg, planner, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const bankOf = p => (p.bank || []).filter(b => b && (b.qty || 0) > 0);

  function plan(m) {
    const p = S.player;
    if (!p) return [];
    const ctx = planner.valueContext(m);
    const lvl = s => (p.skills[s] && p.skills[s].level) || 1;
    const left = s => Math.max(0, 50e6 - ((p.skills[s] && p.skills[s].xp) || 0));
    const hl = (ctx && ctx.o.hoursLeft) || {};
    const out = [];
    for (const b of bankOf(p)) {
      const it = m.items[b.itemId];
      if (!it || it.type !== 'consumable') continue;
      if (it.consumableType === 'teleport') out.push({ kind: 'crystal', id: b.itemId, qty: b.qty, text: 'Consume ' + b.qty + '× ' + (it.name || b.itemId) + ' (+' + b.qty * (it.chargesPerUse || 5) + ' teleport charges)' });
      if (it.consumableType === 'combat_lamp') {
        const sk = COMBAT_LAMP_SKILLS.filter(s => left(s) >= (it.xpFlat || 0)).sort((a, c) => (hl[c] || 0) - (hl[a] || 0))[0];
        if (sk) out.push({ kind: 'lamp', id: b.itemId, skill: sk, qty: b.qty, text: 'Use ' + b.qty + '× ' + (it.name || b.itemId) + ' on ' + sk });
      }
      if (it.consumableType === 'lamp' && ctx) {
        let best = null;
        for (const [sk, r] of Object.entries(ctx.rates || {})) {
          if (!r || sk === 'alms' || !p.skills[sk] || lvl(sk) < (cfg.lampLevel || 90)) continue;
          const xp = (it.xpMultiplier || 0) * lvl(sk);
          if (xp > left(sk)) continue;
          const h = xp / r;
          if (!best || h > best.h) best = { sk, h };
        }
        if (best) out.push({ kind: 'lamp', id: b.itemId, skill: best.sk, qty: 1, text: 'Use ' + (it.name || b.itemId) + ' on ' + best.sk + ' (level ' + lvl(best.sk) + ')' });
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

  return { plan, apply };
}
