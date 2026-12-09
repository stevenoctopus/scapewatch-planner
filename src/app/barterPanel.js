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
//
// With the plan's prices on (planner.livePricer(): the solve of today's state), the panel as rolled is solved by the
// plan's own panel model (sim/barter.js seenPanel) with the inputs that solve priced its panels with (its `panel`:
// what a unit of each item is worth to the stage, what the stage still needs, what can be crafted and at what cost,
// the Barter XP's price), on the bank as it is now:
// - a sale's gold counts at the plan's price for gold (nothing in a stage that leaves Alms for later), a buy's gold
//   at the most a gold can be worth later (stages.js laterBounds), so a trade made is worth making at any price of
//   gold in between. Until that bound is known no buy is made.
// - the plan holds the reroll credits for the Barter goal's last level when the programme that holds them is the
//   shorter one (BANK_NOTE): then a used-up panel is not rerolled, until that level is reached or the held windows'
//   XP covers what Barter still needs.
// - a window with charges left and no trade worth making is dropped for a new one when the plan rolls its credits
//   (OPEN_DROP_NOTE), once per window.
// - before that solve has priced its panels (its first pass) nothing is traded.
// Without the plan's prices the old estimate below stands.

import { OLD_STEPS_OFF, OFF_STATUS } from './oldSteps.js';
import { seenPanel, panelXp, panelOpen } from '../core/sim/barter.js';

export function createBarterPanel({ conn, cfg, planner, status, crafting = null }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  const bankQty = (p, id) => (p.bank || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || 0), 0);

  // the window as rolled and used so far (its rows and charges left)
  const winSig = bp => JSON.stringify([bp.remainingQty | 0, (bp.slots || []).map(s => (s && s.itemId ? [s.itemId, s.price, !!s.xpOnBuy] : null))]);
  let dropTried = null;
  // The panel at the plan's prices (see the header): the same shape as plan()'s answer, with source 'plan'.
  function planAtPrices(m, pr) {
    const p = S.player, bp = p && p.barterPanel, pn = pr.snap.panel;
    if (!bp || !bp.slots) return null;
    const lvl = (p.skills.barter && p.skills.barter.level) || 1;
    if (!panelOpen(lvl)) return null;
    const charges = Math.max(0, bp.remainingQty | 0);
    const xp = panelXp(lvl, pn ? pn.xpN : 0);
    if (!pn) return { charges, trades: [], reroll: false, panelXp: xp, source: 'plan', wait: 'the solve has not priced its panels yet' };
    let stock = null;
    try { stock = pr.stock ? pr.stock() : null; } catch (e) { stock = null; }
    const info = {};
    for (const id in pn.info) {
      const x = pn.info[id], held = bankQty(p, id);
      // (a priced unit is one the stage uses up: every unit held is needed)
      info[id] = { held, need: x.price > 0 ? Math.max(x.need || 0, held) : x.need || 0, price: x.price || 0 };
      // crafted to sell: only with the crafting step, and a recipe the game has for it now
      const rc = x.craft && crafting && crafting.recipeOf ? crafting.recipeOf(m, id) : null;
      if (rc) info[id].craft = { cost: x.craft.cost, pools: x.craft.pools, keep: held >= 1 ? 0 : 1, recipe: rc };
    }
    const mats = {};
    for (const pl in pn.mats) mats[pl] = Math.max(0, stock && pl in stock ? stock[pl] : pn.mats[pl]);
    // a gear piece the plan would wear, unless the bank has one by now
    const gear = {};
    for (const id in pn.gear || {}) if (!(bankQty(p, id) >= 1)) gear[id] = pn.gear[id];
    // a buy's gold: at the most a gold can be worth later; not known yet: no buy
    let lt;
    try { lt = pr.later ? pr.later() : undefined; } catch (e) { lt = undefined; }
    const bound = lt && typeof lt.gold === 'number' ? lt.gold : null;
    const rows = bp.slots.map(s => {
      if (!s || !s.unlocked || !s.itemId || !(s.price > 0)) return null;
      // (no buy row before the late price of gold is known, and none when the plan's windows only sell: SELL_ONLY_NOTE)
      if (s.xpOnBuy && (bound === null || pn.sellOnly)) return null;
      return { id: s.itemId, side: s.xpOnBuy ? 'buy' : 'sell', price: s.price };
    });
    const r = seenPanel({ rows, charges, xp, xpP: pn.xpP || 0, info, mats, gear, goldP: pn.goldP || 0, goldBuyP: Math.max(pn.goldP || 0, bound || 0), gold: bankQty(p, 'gold') });
    const trades = r.trades.map(t => ({ i: t.row, side: t.side, itemId: t.id, price: t.price, qty: t.qty, ...(t.crafted > 0 ? { craft: info[t.id].craft.recipe, crafted: t.crafted, keep: t.keep } : {}) }));
    // held (BANK_NOTE) until the level is reached or the held windows' XP covers what Barter still needs (bank.xp a
    // window, bank.goal the Barter XP of the goal: the plan's own burst)
    const credits = p.barterRerollCredits || 0, bxp = (p.skills.barter && p.skills.barter.xp) || 0;
    const covered = !!(pn.bank && pn.bank.xp > 0 && pn.bank.goal > 0 && Math.floor(credits / 10) * pn.bank.xp >= pn.bank.goal - bxp);
    const banking = !!(pn.bank && lvl < pn.bank.level && !covered);
    // charges left and no trade worth making at the plan's prices: the window is dropped for a new one, as the plan
    // counts it (barter.js OPEN_DROP_NOTE), unless a buy still waits for a price (the credits have no other use).
    // A window the game kept after a drop was asked for is not asked for again (dropTried).
    const stuck = charges > 0 && !trades.length && bound !== null && winSig(bp) !== dropTried;
    const reroll = (charges <= 0 || stuck) && credits >= 10 && !banking;
    return { charges, trades, reroll, ...(stuck && reroll ? { drop: true } : {}), panelXp: xp, source: 'plan', worth: r.worth, finish: r.finish, banking, ...(bound === null ? { wait: 'buys wait for the late-game price of gold' } : {}) };
  }

  function plan(m) {
    const p = S.player;
    const bp = p && p.barterPanel;
    const pr = planner.livePricer ? planner.livePricer() : null;
    if (pr) return planAtPrices(m, pr);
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
    // without the plan's panel prices the trades are the old estimate's: off (app/oldSteps.js)
    if (OLD_STEPS_OFF && pl.source !== 'plan') { status(OFF_STATUS); return 0; }
    let n = 0;
    if (pl.reroll) { await pace(); status(pl.drop ? 'Dropping a barter panel with no trade left…' : 'Rerolling the barter panel…'); if (pl.drop) dropTried = winSig(S.player.barterPanel); conn.send('barter_reroll', {}); await sleep(1500); return 1; }
    for (const t of pl.trades) {
      await pace();
      if (t.craft) {
        // craft what the sale needs (and the one the bank keeps), then sell what the bank can spare
        // (the plan's trade may sell held units too: crafted is the part to craft; the old estimate crafts them all)
        const want = (t.crafted != null ? t.crafted : t.qty) + t.keep;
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
