// Free rewards: the 12-hour "Thank You" reward (gold, reroll credits, Alms XP) and treasure chests (Discover XP and
// loot rolls). Both are always worth taking, so they're claimed/opened as soon as they're available.

import { OLD_STEPS_OFF } from './oldSteps.js';

const MAX_CHESTS_PER_OPEN = 50; // game constant

export function createRewards({ conn, cfg, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
  // thanks_status: { eligible, secondsUntilNext } — sent by the game at login and after a claim
  let thanks = { eligible: false, readyAt: null };
  // the game may have sent its status before this started: use the latest one it sent
  const first = conn.samples && conn.samples.thanks_status;
  if (first) thanks = { eligible: !!first.eligible, readyAt: first.eligible ? Date.now() : Date.now() + (first.secondsUntilNext || 0) * 1000 };
  let lastTry = 0;
  const log = [];
  conn.onMessage((type, d) => {
    if (type === 'thanks_status' && d) thanks = { eligible: !!d.eligible, readyAt: d.eligible ? Date.now() : Date.now() + (d.secondsUntilNext || 0) * 1000 };
    if (type === 'thanks_reward' && d) { thanks = { eligible: false, readyAt: Date.now() + 12 * 3600e3 }; log.unshift({ t: Date.now(), kind: 'thanks', gold: d.gold || 0, credits: d.rerollCredits || 0, almsXp: d.almsXp || 0 }); }
    if (type === 'chest_opened' && d) log.unshift({ t: Date.now(), kind: 'chest', tier: d.tier, xp: d.discoverXP || 0 });
    if (log.length > 30) log.length = 30;
  });

  const chests = () => [].concat((S.player && S.player.bank) || []).filter(b => b && /^treasure_chest_t\d+$/.test(b.itemId) && (b.qty || 0) > 0);

  function status_() {
    const ready = thanks.eligible || (thanks.readyAt != null && Date.now() >= thanks.readyAt);
    return { thanksReady: ready, thanksIn: thanks.readyAt && !ready ? (thanks.readyAt - Date.now()) / 3600e3 : 0, chests: chests().map(b => ({ id: b.itemId, qty: b.qty })), log: log.slice() };
  }

  async function apply() {
    let n = 0;
    const st = status_();
    // Thank You reward: claim when the game says it's ready (or its timer has run out; tried at most every 10 minutes)
    if (st.thanksReady && Date.now() - lastTry > 10 * 60e3) {
      lastTry = Date.now();
      await pace(); status('Claiming the Thank You reward…');
      let got = null;
      const off = conn.onMessage(type => { if (type === 'thanks_reward' || type === 'thanks_status') got = type; });
      conn.send('thanks_claim', {});
      try { await conn.waitFor(() => got, 8000, 'no answer'); } catch (e) { /* not ready yet */ } finally { if (typeof off === 'function') off(); }
      if (got === 'thanks_reward') n++;
      else if (!got) thanks = { eligible: false, readyAt: Date.now() + 3600e3 }; // no answer: try again in an hour
    }
    // Treasure chests: open all, 50 at a time (the game's limit). Off (app/oldSteps.js): the plan opens its chests
    // under a Potion of Discovery (taskQueue.js CHEST_BONUS_NOTE), which this step does not look at.
    for (const b of OLD_STEPS_OFF ? [] : chests()) {
      let left = b.qty;
      while (left > 0) {
        const q = Math.min(MAX_CHESTS_PER_OPEN, left);
        await pace(); status('Opening ' + q + '× ' + b.itemId + '…');
        let got = false;
        const off = conn.onMessage(type => { if (type === 'chest_opened') got = true; });
        conn.send('open_chest', q > 1 ? { chestItemId: b.itemId, quantity: q } : { chestItemId: b.itemId });
        try { await conn.waitFor(() => got, 8000, 'no answer'); } catch (e) { left = 0; break; } finally { if (typeof off === 'function') off(); }
        left -= q; n++;
        await sleep(1500); // let the bank update arrive
      }
    }
    return n;
  }

  return { status: status_, apply };
}
