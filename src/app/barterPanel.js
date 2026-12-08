// Barter panel (Barter 10+): up to 6 rows, each either a buy row (xpOnBuy) or a sell row, at a price = item value ×
// a modifier (buy 90–150%, sell 50–110%). The panel has Barter level × 5 charges; when they're all used it pays
// Barter level × (10 + 10 per Trader's Notes) Barter XP, and a new panel costs 10 barter reroll credits (2 per Barter
// task, +1 per slay task with Barter's Penny) — those credits have no other use, so a used-up panel is always rerolled.
// Charges go to the trades worth most first (gold vs the item's value to you, incl. what goals and later uses need);
// the rest are spent on the cheapest trades only while the panel XP is worth more than they lose.
// A sell row of a piece that can be crafted now is supplied by crafting it then (the owner, 8 Dec 2026: save
// materials, craft and sell at the Barter menu; a craft is instant): each crafted unit is worth its price in gold
// less what the craft costs (its materials at their value less its XP). The row keeps one piece in the bank, so
// one more is crafted when the bank holds none.

export function createBarterPanel({ conn, cfg, planner, status, crafting = null }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const bankQty = (p, id) => (p.bank || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || 0), 0);

  function plan(m) {
    const p = S.player;
    const bp = p && p.barterPanel;
    const ctx = planner.valueContext(m);
    if (!bp || !bp.slots || !ctx) return null;
    const lvl = (p.skills.barter && p.skills.barter.level) || 1;
    if (lvl < 10) return null;
    const charges = Math.max(0, bp.remainingQty | 0);
    const gold = ctx.econ.value('gold') || 0;
    const notes = Object.values((p.unlocks && p.unlocks.notes) || {}).filter(Boolean).length;
    const panelXp = lvl * (10 + 10 * notes);
    const xpHours = ctx.rates.barter ? panelXp / ctx.rates.barter : 0;
    const trades = [];
    bp.slots.forEach((s, i) => {
      if (!s || !s.unlocked || !s.itemId || !(s.price > 0)) return;
      const v = ctx.econ.value(s.itemId) || 0;
      if (s.xpOnBuy) trades.push({ i, side: 'buy', itemId: s.itemId, per: v - s.price * gold, max: Math.floor(bankQty(p, 'gold') / s.price), price: s.price });
      else {
        const held = bankQty(p, s.itemId);
        trades.push({ i, side: 'sell', itemId: s.itemId, per: s.price * gold - v, max: Math.max(0, held - 1), price: s.price });
        // crafted to sell: the crafts the materials cover, less the one the bank keeps when it holds none
        const cr = crafting && crafting.craftable ? crafting.craftable(m, s.itemId) : null;
        const keep = held >= 1 ? 0 : 1;
        if (cr && cr.max - keep > 0) trades.push({ i, side: 'sell', itemId: s.itemId, per: s.price * gold - cr.cost, max: cr.max - keep, price: s.price, craft: cr, keep });
      }
    });
    trades.sort((a, b) => b.per - a.per);
    let left = charges;
    const out = [];
    for (const t of trades.filter(x => x.per > 0)) {
      const q = Math.min(left, t.max);
      if (q > 0) { out.push({ ...t, qty: q }); left -= q; }
    }
    // finishing the panel pays its XP: fill the remaining charges with the cheapest trades if that costs less
    if (left > 0) {
      const fill = [];
      let need = left, loss = 0;
      for (const t of trades.filter(x => x.per <= 0)) {
        const q = Math.min(need, t.max);
        if (q > 0) { fill.push({ ...t, qty: q }); need -= q; loss += -t.per * q; }
        if (need <= 0) break;
      }
      if (need <= 0 && loss < xpHours) { out.push(...fill); left = 0; }
    }
    // the piece a crafted sale keeps is one more craft: a crafted trade whose sales don't cover it is left out
    // (its charges go unused: the next update plans the panel again)
    for (let k = out.length - 1; k >= 0; k--) { const t = out[k]; if (t.craft && t.keep && t.qty * t.per - t.craft.cost < 0 && !(left === 0 && xpHours > 0)) out.splice(k, 1); }
    const reroll = charges <= 0 && (p.barterRerollCredits || 0) >= 10;
    return { charges, trades: out, reroll, panelXp, xpHours };
  }

  async function apply(m) {
    const pl = plan(m);
    if (!pl) return 0;
    let n = 0;
    if (pl.reroll) { await pace(); status('Rerolling the barter panel…'); conn.send('barter_reroll', {}); await sleep(1500); return 1; }
    for (const t of pl.trades) {
      await pace();
      if (t.craft) {
        // craft what the sale needs (and the one the bank keeps), then sell what the bank can spare
        const want = t.qty + t.keep;
        if (!(await crafting.craftFor(m, t.craft, want, 'to sell at the barter panel'))) continue;
        await sleep(800);
        t.qty = Math.min(t.qty, Math.max(0, bankQty(S.player, t.itemId) - 1));
        if (!(t.qty > 0)) continue;
      }
      status((t.side === 'buy' ? 'Buying ' : 'Selling ') + t.qty + '× ' + t.itemId + ' at the barter panel…');
      let got = null;
      const off = conn.onMessage(type => { if (type === 'barter_result' || type === 'barter_rejected') got = type; });
      conn.send(t.side === 'buy' ? 'barter_buy' : 'barter_sell', { slotIndex: t.i, quantity: t.qty });
      try { await conn.waitFor(() => got, 8000, 'no answer'); } catch (e) { /* move on */ } finally { if (typeof off === 'function') off(); }
      if (got === 'barter_rejected') break;
      n++;
      await sleep(1000);
    }
    return n;
  }

  return { plan, apply };
}
