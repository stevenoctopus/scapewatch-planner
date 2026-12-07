// Things the game doesn't publish but shows while you play, learned and kept in this browser:
//  - recipes: what each activity takes in and gives out (from task options and action results)
//  - yields: items per action for each activity (incl. gold from Plunder / Bard)
//  - gold income per hour of play (for valuing gold as Alms XP)
//  - food and ammo used per kill
//  - Treasure Scroll step completions (travel vs Discover) and held-scroll hours per tier (scrollSteps)
//  - Barter panel rolls: each panel's equipment rows (barterPanels)
//  - processing inputs used per action, successes and fails apart (inputUse)

import { bardGoldChance } from '../core/sim/scrolls.js';

const KEY = 'swPlanner.knowledge.v1';

// Gold comes from Plunder and Bard actions (and monster drops / quests), not from finishing tasks.
// Plunder, from the game's changelog (v0.7.7 ×5, then v0.7.12 halved): common gold per successful action
// Tier 0 (Highwaymen) 2.5–12.5, Tier 10 (Syndicate Bosses) 77.5–212.5; rare jackpots 250 (T0) to 4,000 (T10).
// Tiers in between are interpolated geometrically. Jackpot chance isn't published (estimate 1 in 200).
// Bard rolls gold 195 times in 297 + one per scroll tier 0..min(10, tier + 1) (client; scrolls.js bardGoldChance); its amounts aren't published, so the Plunder table is used for those rolls.
// All of this is scaled to the gold you actually receive once measured.
export const PLUNDER_GOLD = { t0: 7.5, t10: 145, jackpotT0: 250, jackpotT10: 4000, jackpotOneIn: 200 };
const geo = (a, b, t) => a * Math.pow(b / a, Math.max(0, Math.min(10, t)) / 10);
export function goldPerSuccess(skill, tier = 0) {
  if (skill !== 'plunder' && skill !== 'bard') return 0;
  const g = geo(PLUNDER_GOLD.t0, PLUNDER_GOLD.t10, tier) + geo(PLUNDER_GOLD.jackpotT0, PLUNDER_GOLD.jackpotT10, tier) / PLUNDER_GOLD.jackpotOneIn;
  return skill === 'bard' ? g * bardGoldChance(tier) : g;
}
// which skills pay gold (the values are only flags; the share per tier is bardGoldChance in goldPerSuccess)
export const GOLD_PER_ACTION_EST = { plunder: 1, bard: 1 };
export function estimateTaskGold(t) {
  if (!t || !GOLD_PER_ACTION_EST[t.skill]) return 0;
  return (t.quantity || 0) * goldPerSuccess(t.skill, t.tier || 0) * (t.lucky ? 2 : 1);
}

// moveBonus (optional): p → the move bonus b (valuation.moveBonus), recorded with the Fortress lobby so the simulator
// can scale the lobby's walking speed to a later state exactly; null while the model isn't loaded.
// isEquipment (optional): itemId → true / false (an item with an equipment slot), or null while the item data isn't
// loaded: which Barter panel rows are kept. now (optional): the clock for the scroll and Barter records (tests).

/** A step completed within this long of a Discover action (before or after it) is the action's. */
export const DISCOVER_STEP_WINDOW_MS = 3000;
const MAX_SCROLL_STEPS = 1000, MAX_BARTER_PANELS = 500;

export function createKnowledge({ win, conn, moveBonus, isEquipment, now = () => Date.now() }) {
  let k = { recipes: {}, yields: {}, gold: { hours: 0, gained: 0 }, taskGold: { n: 0, actual: 0, est: 0, tasks: [] }, combat: { kills: 0, eats: 0 } };
  try { Object.assign(k, JSON.parse(win.localStorage.getItem(KEY) || '{}')); } catch (e) { /* fresh */ }
  // v0.36.5: row/option rates used to include the per-task credit value, which fed back on itself; start them over
  if (!k.ratesV2) { k.rows = { seen: {}, list: [] }; k.opts = { seen: {}, skill: [], slay: [] }; k.ratesV2 = 1; }
  if (!k.taskGold) k.taskGold = { n: 0, actual: 0, est: 0, tasks: [] };
  // v2 gold tracking (net change + known spending); older numbers double-counted gold moving between bag and bank
  if (!k.goldV2) { k.gold = { hours: 0, gained: 0 }; k.goldV2 = true; }
  if (!k.kills) k.kills = {}; // taskId → { n, secs, eats }
  let dirty = false, lastT = null, lastGold = null, current = null;
  let taskTrack = null; // { key, task, goldStart, gained }
  let spent = 0, lastClear = null, fightTask = null;
  const save = () => { if (!dirty) return; dirty = false; try { win.localStorage.setItem(KEY, JSON.stringify(k)); } catch (e) { /* ignore */ } };
  win.setInterval(save, 15000);

  const S = conn.state;
  // Raid results: how far each dungeon got, so a dungeon that wiped you stays "not safe" until you're clearly stronger.
  if (!k.raids) k.raids = {};
  let raidDiff = null, raidWave = null;
  const combatSum = () => ['life', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'].reduce((a, s2) => a + ((S.player.skills && S.player.skills[s2] && S.player.skills[s2].level) || 1), 0);
  conn.onMessage((type, d) => {
    if (type === 'raid_state' && d && d.lobby) raidDiff = d.lobby.difficulty || raidDiff;
    if (type === 'raid_contrib_update' && d) raidWave = { wave: (d.waveIndex || 0) + 1, of: d.waveCount || null };
    if (type === 'raid_instance_ended' && raidDiff) {
      k.raids[raidDiff] = { result: (d && d.reason) || 'done', wave: raidWave && raidWave.wave, of: raidWave && raidWave.of, combat: combatSum(), at: Date.now() };
      dirty = true; raidWave = null;
    }
  });
  // Fortress and Chaos Dungeon runs: what the server reports (depth, time, deposits, live rare odds). The client
  // doesn't hold these rules, so real runs replace the planner's estimates.
  //  fortress.lobby: your and a clone's steps/sec and bag slots (raid_state, sent whenever the lobby changes), with
  //  your move bonus and satchel count at that moment (moveBonus, satchels), so later states can be scaled from it
  //  fortress.odds: { band: { pct, capped } } highest seen; fortress.curve: { band: { wavesIntoBand: chance } }
  //  fortress.runs: { waves, sec, team, mine, size, reason, xp (Fortify XP gained), trips: { role: [s per bag] } }
  if (!k.fortress) k.fortress = { runs: [], odds: {} };
  if (!k.fortress.curve) k.fortress.curve = {};
  if (!k.chaos) k.chaos = { runs: [], odds: {} };
  let fort = null;
  const BANDS = ['t1', 't2', 't3', 't4', 't5', 'c', 'c7'], BAND_START = [1, 21, 41, 61, 81, 101, 121];
  const FORT_SKILLS = ['fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew'];
  const noteOdds = (store, list) => {
    for (const o of [].concat(list || [])) {
      if (!o || !o.tier || typeof o.pct !== 'number' || !o.active) continue;
      const cur = store[o.tier];
      // keep the highest rate seen per band, and whether the game marked it as maxed
      if (!cur || o.pct > cur.pct || (o.capped && !cur.capped)) { store[o.tier] = { pct: o.pct, capped: !!o.capped, mat: typeof o.matPct === 'number' ? o.matPct : undefined }; dirty = true; }
    }
  };
  // the odds shown while wave w is up: the chance for clearing it, by waves into each band
  const noteCurve = (w, list) => {
    for (const o of [].concat(list || [])) {
      const b = BANDS.indexOf(o && o.tier);
      if (b < 0 || !o.active || typeof o.pct !== 'number' || !(w >= BAND_START[b])) continue;
      const into = w - BAND_START[b] + 1, c = k.fortress.curve[o.tier] || (k.fortress.curve[o.tier] = {});
      if (c[into] == null) { c[into] = o.pct / 100; dirty = true; }
    }
  };
  const fortXp = () => (S.player.skills && S.player.skills.fortify && S.player.skills.fortify.xp) || 0;
  conn.onMessage((type, d) => {
    if (!d) return;
    if (type === 'raid_state' && d.lobby && d.lobby.kind === 'gauntlet' && Array.isArray(d.lobby.members)) {
      const me = d.lobby.members.find(x => x && x.isHost && typeof x.playerId === 'number') || d.lobby.members.find(x => x && typeof x.playerId === 'number');
      const cl = d.lobby.members.find(x => x && String(x.playerId).indexOf('clone:') === 0);
      const lb = { you: me && me.move && me.move.steps, clone: cl && cl.move && cl.move.steps, bag: me && me.bagSlots, at: Date.now() };
      let mb = null;
      try { mb = moveBonus ? moveBonus(S.player) : null; } catch (e) { mb = null; }
      if (typeof mb === 'number' && isFinite(mb)) { lb.moveBonus = mb; lb.satchels = Object.values((S.player.unlocks && S.player.unlocks.satchels) || {}).filter(Boolean).length; }
      const old = k.fortress.lobby;
      if (lb.you && (!old || old.you !== lb.you || (lb.clone && old.clone !== lb.clone) || old.bag !== lb.bag
        || (lb.moveBonus != null && (old.moveBonus !== lb.moveBonus || old.satchels !== lb.satchels)))) {
        const rec = { ...(old || {}), ...Object.fromEntries(Object.entries(lb).filter(([, v]) => v != null)) };
        // a move bonus from an earlier lobby doesn't describe this one: drop it when it couldn't be worked out now
        if (lb.moveBonus == null) { delete rec.moveBonus; delete rec.satchels; }
        k.fortress.lobby = rec; dirty = true;
      }
    }
    if (type === 'gauntlet_start') {
      // the previous run's end payment can arrive just after this; take the baseline once it has
      const f1 = fort = { at: Date.now(), team: 0, wave: 0, xp0: null, xpAt: null, last: {}, trips: {} };
      win.setTimeout(() => { f1.xp0 = f1.xpAt = fortXp(); }, 5000);
    }
    if (type === 'gauntlet_update') {
      if (!fort) fort = { at: Date.now(), team: 0, wave: 0, xp0: fortXp(), xpAt: fortXp(), last: {}, trips: {} };
      if (Array.isArray(d.players)) {
        let sum = 0;
        for (const pl of d.players) {
          const v = (pl && pl.totalDeposited) || 0;
          sum += v;
          // one trip = deposit to deposit, per player (you and clones walk at different speeds)
          const id = String(pl && pl.playerId), prev = fort.last[id];
          if (prev && v > prev.v) {
            const key = (pl.isClone ? 'clone:' : 'you:') + pl.role;
            if (prev.at) (fort.trips[key] || (fort.trips[key] = [])).push(Math.round((Date.now() - prev.at) / 100) / 10);
            fort.last[id] = { v, at: Date.now() };
          } else if (!prev) fort.last[id] = { v, at: Date.now() - 0 };
          if (pl && typeof pl.playerId === 'number') fort.mine = v;
        }
        if (sum > fort.team) fort.team = sum;
        fort.size = d.players.length;
      }
      if (typeof d.wavesSurvived === 'number') fort.wave = Math.max(fort.wave, d.wavesSurvived);
      if (typeof d.waveNumber === 'number') fort.waveNow = d.waveNumber;
      if (typeof d.waveNumber === 'number' && d.waveNumber > 0) noteCurve(d.waveNumber, d.rareOdds);
      noteOdds(k.fortress.odds, d.rareOdds);
    }
    // your actions per bag (successes and fails, weighted by max(1, wave) when each happened), and the Fortify XP
    // each deposit paid (read a moment later), to re-check the XP formula: xp = (S + ¼F) + 0.36·(Σw + ¼Σw on fails)
    if (type === 'action_result' && fort && d && FORT_SKILLS.includes(d.skill)) {
      const b = fort.bag || (fort.bag = { s: 0, f: 0, sw: 0, fw: 0 });
      const w = Math.max(1, fort.waveNow || 0); // the game counts the waiting time before wave 1 as wave 1
      if (d.success) { b.s++; b.sw += w; } else { b.f++; b.fw += w; }
    }
    if (type === 'gauntlet_deposit' && fort && typeof d.amount === 'number') {
      const wave = fort.waveNow || 0, amount = d.amount, stat = d.stat, bag = fort.bag || null;
      fort.bag = { s: 0, f: 0, sw: 0, fw: 0 };
      const f0 = fort;
      win.setTimeout(() => {
        const now = fortXp(), prev = f0.xpAt;
        const xs = k.fortress.xp || (k.fortress.xp = []);
        if (prev != null && now >= prev) { xs.push({ wave, amount, stat, xp: Math.round((now - prev) * 10) / 10, bag }); if (xs.length > 300) xs.shift(); dirty = true; }
        f0.xpAt = now;
      }, 2000);
    }
    if (type === 'gauntlet_wave_clear' && fort && typeof d.wavesSurvived === 'number') fort.wave = Math.max(fort.wave, d.wavesSurvived);
    if (type === 'gauntlet_ended') {
      const waves = typeof d.wavesSurvived === 'number' ? d.wavesSurvived : (fort && fort.wave) || 0;
      const sec = typeof d.timeMs === 'number' && d.timeMs > 0 ? d.timeMs / 1000 : fort ? (Date.now() - fort.at) / 1000 : 0;
      if (sec > 60 && d.reason !== 'shutdown') {
        const f = fort || {};
        const me = Array.isArray(d.players) ? d.players.find(x => x && typeof x.playerId === 'number') : null;
        const team = Array.isArray(d.players) ? d.players.reduce((a, x) => a + ((x && x.totalDeposited) || 0), 0) : f.team || 0;
        const run = { waves, sec: Math.round(sec), team: Math.round(team), mine: Math.round(me ? me.totalDeposited || 0 : f.mine || 0), size: f.size || 5, reason: d.reason || null, at: Date.now(), trips: f.trips || {} };
        // Fortify XP is paid per deposit and at the end; read it a moment later, once the game has sent it
        const xp0 = f.xp0;
        k.fortress.runs.push(run);
        if (k.fortress.runs.length > 20) k.fortress.runs.shift();
        dirty = true;
        const f0 = f;
        win.setTimeout(() => {
          const now = fortXp();
          if (xp0 != null) run.xp = Math.max(0, now - xp0);
          // what came after your last deposit: the end-of-run payment (deepest wave² per the client's text)
          if (f0.xpAt != null && now >= f0.xpAt) run.endXp = Math.round((now - f0.xpAt) * 10) / 10;
          dirty = true;
        }, 4000);
      }
      fort = null;
    }
    if (type === 'raid_contrib_update' && raidDiff === 'chaos') noteOdds(k.chaos.odds, d.rareOdds);
    if (type === 'chaos_run_complete') {
      k.chaos.runs.push({ wave: d.bestWave || d.wave || d.wavesCleared || (raidWave && raidWave.wave) || 0, sec: Math.round((d.timeMs || 0) / 1000), combat: combatSum(), at: Date.now() });
      if (k.chaos.runs.length > 20) k.chaos.runs.shift();
      dirty = true;
    }
  });
  // Treasure Scroll steps. Each step completion: { at, tier, via: 'discover' | 'travel' }. A step completed within
  // DISCOVER_STEP_WINDOW_MS of a Discover action is that action's (the client: "Each action can complete a random step
  // on one of your treasure scrolls"), anything else came from passing the step's node while travelling. Per tier:
  // travel and Discover completions, and the hours scrolls of that tier were held (with a step left), so a travel
  // completion rate per held scroll-hour can be worked out. Gaps over a minute between messages (offline, tab
  // asleep) add no held time, and a fresh login re-reads the scrolls without counting what changed meanwhile.
  if (!k.scrolls) k.scrolls = { tiers: {}, steps: [] };
  let scrollSnap = null, scrollT = null, lastDiscoverAt = -Infinity;
  const pendingSteps = [];
  const tierRec = t => k.scrolls.tiers[t] || (k.scrolls.tiers[t] = { travel: 0, discover: 0, heldHours: 0 });
  const snapOf = sd => (sd ? { tier: sd.tier || 0, done: (sd.steps || []).filter(x => x && x.completed).length, total: (sd.steps || []).length } : null);
  const snapAll = sc => { const o = {}; for (const id in sc || {}) { const v = snapOf(sc[id]); if (v) o[id] = v; } return o; };
  function scrollClock() {
    const t = now();
    if (scrollT != null && scrollSnap) {
      const dt = Math.min(60000, t - scrollT);
      if (dt > 0) for (const v of Object.values(scrollSnap)) if (v.done < v.total) { tierRec(v.tier).heldHours += dt / 3.6e6; dirty = true; }
    }
    scrollT = t;
  }
  function recordStep(tier, via, at) {
    const r = tierRec(tier);
    r[via]++;
    k.scrolls.steps.push({ at, tier, via });
    if (k.scrolls.steps.length > MAX_SCROLL_STEPS) k.scrolls.steps.shift();
    dirty = true;
  }
  // pending steps (no Discover action yet) older than the window came from travel
  function settleSteps() {
    const t = now();
    while (pendingSteps.length && t - pendingSteps[0].at > DISCOVER_STEP_WINDOW_MS) { const x = pendingSteps.shift(); recordStep(x.tier, 'travel', x.at); }
  }
  function stepDone(tier) {
    const t = now();
    if (t - lastDiscoverAt <= DISCOVER_STEP_WINDOW_MS) recordStep(tier, 'discover', t);
    else { pendingSteps.push({ tier, at: t }); win.setTimeout(settleSteps, DISCOVER_STEP_WINDOW_MS + 50); }
  }
  function discoverAction() {
    const t = now();
    lastDiscoverAt = t;
    while (pendingSteps.length) { const x = pendingSteps.shift(); recordStep(x.tier, t - x.at <= DISCOVER_STEP_WINDOW_MS ? 'discover' : 'travel', x.at); }
  }
  function scrollChanged(id, sd) {
    const prev = scrollSnap[id], cur = snapOf(sd);
    if (prev && cur) for (let i = prev.done; i < cur.done; i++) stepDone(cur.tier);
    if (cur) scrollSnap[id] = cur; else delete scrollSnap[id];
  }
  // action_result carries no skill (the client reads only currentHP, spiritPoints, progress, success, itemId): the
  // skill is the latest action_start's, else the current task's.
  let actionSkill = null;
  const isDiscover = (type, d) => (type === 'action_result' && (actionSkill || (S.currentTask && S.currentTask.skill)) === 'discover')
    || (type === 'action' && Array.isArray(d.results) && d.results.some(r => r && r.skill === 'discover'));

  // Barter panels: every new panel (a change of its rows' items, sides or prices; a trade only uses charges) with the
  // Barter level and time, and its equipment rows (itemId, buy/sell, price); slots = unlocked rows with an item. Rows
  // whose item isn't known yet (item data not loaded) are kept too, marked equip: null. `all` keeps every unlocked row
  // as the server sent it (slot index, its type from BARTER_PANEL_SLOT_TYPES, item, side, price, baseValue, modifier,
  // charmed), `lv` the levels that set the pool (core/sim/barter.js POOLS), `notes` the Trader's Notes owned and
  // `charges` the charges left when first seen. A Trader's Charm flip (the same items, one row now charmed with a new
  // side and price) is not a new panel: the row of the last record gets flip: { side, price, modifier }.
  if (!k.barter) k.barter = { panels: [], sig: null };
  const SLOT_TYPES = ['resource', 'resource', 'resource', 'equipment', 'equipment', 'equipment'];
  const POOL_SKILLS = ['barter', 'fish', 'cook', 'mine', 'smith', 'forage', 'craft', 'invoke', 'imbue', 'farm', 'brew'];
  function notePanel(bp) {
    if (!bp || !Array.isArray(bp.slots)) return;
    const rows = bp.slots.filter(x => x && x.unlocked && x.itemId);
    const sig = JSON.stringify(rows.map(x => [x.itemId, !!x.xpOnBuy, x.price]));
    if (sig === k.barter.sig) return;
    const items = JSON.stringify(bp.slots.map(x => (x && x.unlocked && x.itemId) || null));
    const last = k.barter.panels[k.barter.panels.length - 1];
    if (last && last.all && k.barter.items === items && rows.some(x => x.charmed)) {
      // a charm flip: the uncharmed rows as recorded, the charmed one changed
      const bySlot = new Map(last.all.map(r => [r.slot, r]));
      const same = bp.slots.every((x, i) => !x || !x.unlocked || !x.itemId || x.charmed || (bySlot.get(i) && bySlot.get(i).side === (x.xpOnBuy ? 'buy' : 'sell') && bySlot.get(i).price === x.price));
      if (same) {
        bp.slots.forEach((x, i) => {
          const r = bySlot.get(i);
          if (x && x.charmed && r && !r.flip) { r.charmed = true; r.flip = { side: x.xpOnBuy ? 'buy' : 'sell', price: x.price, modifier: x.modifier }; }
        });
        k.barter.sig = sig;
        dirty = true;
        return;
      }
    }
    k.barter.sig = sig;
    k.barter.items = items;
    const kept = [], all = [];
    bp.slots.forEach((x, i) => {
      if (!x || !x.unlocked || !x.itemId) return;
      all.push({ slot: i, type: x.type || SLOT_TYPES[i] || null, itemId: x.itemId, side: x.xpOnBuy ? 'buy' : 'sell', price: x.price, baseValue: x.baseValue, modifier: x.modifier, ...(x.charmed ? { charmed: true } : {}) });
    });
    for (const x of rows) {
      let eq = null;
      try { eq = isEquipment ? isEquipment(x.itemId) : null; } catch (e) { eq = null; }
      if (eq === false) continue;
      const row = { itemId: x.itemId, side: x.xpOnBuy ? 'buy' : 'sell', price: x.price };
      if (eq !== true) row.equip = null;
      kept.push(row);
    }
    const sk = (S.player && S.player.skills) || {};
    const level = (sk.barter && sk.barter.level) || null;
    const lv = {};
    for (const s of POOL_SKILLS) if (sk[s] && sk[s].level) lv[s] = sk[s].level;
    const nt = S.player && S.player.unlocks && S.player.unlocks.notes;
    const notes = nt ? Object.values(nt).filter(Boolean).length : 0;
    k.barter.panels.push({ at: now(), level, slots: rows.length, rows: kept, all, lv, notes, charges: typeof bp.remainingQty === 'number' ? bp.remainingQty : null });
    if (k.barter.panels.length > MAX_BARTER_PANELS) k.barter.panels.shift();
    dirty = true;
  }

  conn.onMessage((type, d) => {
    d = d || {};
    if (type === 'game_init') {
      scrollSnap = snapAll(S.scrolls || d.scrolls); scrollT = now(); pendingSteps.length = 0;
      if (S.player && S.player.barterPanel) notePanel(S.player.barterPanel);
      return;
    }
    if (type === 'action_start' && d.skill) actionSkill = d.skill;
    if (scrollSnap) {
      scrollClock();
      settleSteps();
      if (isDiscover(type, d)) discoverAction();
      if (type === 'scroll_drop' || type === 'scroll_update') scrollChanged(d.scrollId, d.scrollData);
      if (type === 'scroll_complete') {
        // the last step makes the scroll a chest: whatever it still had left was done now
        const prev = scrollSnap[d.scrollId];
        if (prev) for (let i = prev.done; i < prev.total; i++) stepDone(prev.tier);
        delete scrollSnap[d.scrollId];
      }
      if (type === 'state_update' && d.scrolls) {
        for (const id of Object.keys(d.scrolls)) scrollChanged(id, d.scrolls[id]);
        for (const id of Object.keys(scrollSnap)) if (!d.scrolls[id]) delete scrollSnap[id];
      }
    }
    if (type === 'barter_panel_update' || type === 'barter_result') notePanel(d.barterPanel || (d.slots ? d : null));
  });

  // Processing inputs used per action (Task 7i fix 1, Ruling AL: does a failed action use its input?). A bank_update's
  // bankDelta is { slot: { itemId, qty } } with qty the slot's new count (game/connection.js writes it over the slot),
  // so the inputs used are the drop in the bank's count of the current task's input (queue_update / currentTask carry
  // input and output), summed over its slots; the drops after an action result, up to the next one, are that action's
  // (its success or fail). Per 'skill:tier': { s, f: actions, us, uf: inputs used }. Left out: a task with no input or
  // with Scrap ('scrap_loot') as its input, an action taken with none of the input in the bank (it runs on Scrap), a
  // result of another skill, and a message with both a success and a fail (which one used what is unknown). A deposit
  // (the count rising) is not a use. Only 'action' messages count (the export has them; 'action_result' carries no
  // skill and may repeat them). The pending action keeps its own input item and count (Task 7i fix 2, N3): a
  // queue_update to a task with another input, arriving between the action and its bank_update, does not move or lose
  // that action's use; the new task's actions count from their own result on.
  if (!k.inputUse) k.inputUse = {};
  let inputItem = null, inputHeld = 0, inputPending = null;
  const inputCount = id => {
    let n = 0;
    for (const x of S.player.bank || []) if (x && x.itemId === id) n += x.qty || x.count || 0;
    return n;
  };
  const inputTask = () => {
    const t = S.currentTask;
    return t && t.skill && t.type === 'processing' && t.input && t.input !== 'scrap_loot' ? t : null;
  };
  function inputSync() {
    const t = inputTask(), id = t ? t.input : null;
    inputItem = id;
    inputHeld = id ? inputCount(id) : 0;
  }
  conn.onMessage((type, d) => {
    if (type === 'game_init') inputPending = null; // a new session: its bank is not a use
    if (type === 'game_init' || type === 'queue_update' || (type === 'state_update' && d && d.currentTask !== undefined)) { inputSync(); return; }
    if (type === 'bank_update') {
      if (inputItem) inputHeld = inputCount(inputItem);
      const pd = inputPending;
      if (!pd) return;
      const now = inputCount(pd.item), used = pd.held - now;
      pd.held = now;
      if (used > 0) { const r = (k.inputUse || {})[pd.key]; if (!r) return; if (pd.ok) r.us += used; else r.uf += used; dirty = true; }
      return;
    }
    if (type !== 'action' || !d || !Array.isArray(d.results)) return;
    inputSync();
    inputPending = null;
    const t = inputTask(), rs = d.results.filter(x => x && x.skill);
    if (!t || !rs.length || !(inputHeld > 0) || rs.some(x => x.skill !== t.skill)) return;
    const ok = !!rs[0].success;
    if (rs.some(x => !!x.success !== ok)) return;
    const key = t.skill + ':' + (t.tier || 0), iu = k.inputUse || (k.inputUse = {}), r = iu[key] || (iu[key] = { s: 0, f: 0, us: 0, uf: 0 });
    if (ok) r.s += rs.length; else r.f += rs.length;
    inputPending = { key, ok, item: t.input, held: inputHeld };
    dirty = true;
  });

  const goldNow = () => {
    let n = 0;
    const add = list => { if (Array.isArray(list)) for (const x of list) if (x && x.itemId === 'gold') n += x.qty || x.count || 0; };
    add(S.player.bank); add(S.player.inventory);
    return n;
  };

  function learnTask(t) {
    if (!t || !t.skill || !t.activityId) return;
    const id = t.skill + ':' + t.activityId;
    const r = k.recipes[id] || (k.recipes[id] = {});
    let ch = false;
    if (t.input && r.input !== t.input) { r.input = t.input; ch = true; }
    if (t.output && r.output !== t.output) { r.output = t.output; ch = true; }
    if (t.type && r.type !== t.type) { r.type = t.type; ch = true; }
    if (ch) dirty = true;
  }

  function learnQueue() {
    for (const sl of S.taskQueue || []) for (const o of (sl && sl.options) || []) if (o && o.kind === 'skill') learnTask(o.task);
    if (S.currentTask) { learnTask(S.currentTask); current = S.currentTask; }
  }

  // Gold paid out over a task (per-action gold + completion reward), compared with an estimate from the task's
  // size and tier, so the estimate can be scaled to what the game really pays.
  const taskKey = t => t ? [t.skill, t.activityId, t.nodeId, t.quantity].join(':') : null;
  function trackTask() {
    const t = S.currentTask && S.currentTask.skill ? S.currentTask : null;
    const key = taskKey(t);
    if (taskTrack && taskTrack.key !== key) {
      // previous task ended (finished or swapped); count it only if it ran to completion
      const done = taskTrack.task && taskTrack.lastProgress >= (taskTrack.task.quantity || Infinity) - 1;
      const est0 = estimateTaskGold(taskTrack && taskTrack.task);
      if (done && taskTrack.gained >= 0 && est0 > 0) {
        const est = est0;
        const tg = k.taskGold;
        tg.n++; tg.actual += taskTrack.gained; tg.est += est;
        tg.tasks.push({ skill: taskTrack.task.skill, tier: taskTrack.task.tier, quantity: taskTrack.task.quantity, lucky: !!taskTrack.task.lucky, gold: taskTrack.gained, est });
        if (tg.tasks.length > 200) tg.tasks.shift();
        dirty = true;
      }
      taskTrack = null;
    }
    if (!taskTrack && t) taskTrack = { key, task: { ...t }, goldStart: goldNow(), gained: 0, lastProgress: t.progress || 0 };
    if (taskTrack && t) taskTrack.lastProgress = Math.max(taskTrack.lastProgress, t.progress || 0);
  }

  function tick() {
    const now = Date.now();
    if (lastT != null) {
      const dt = Math.min(60000, now - lastT); // ignore long gaps (offline / tab asleep)
      k.gold.hours += dt / 3.6e6; dirty = true;
    }
    lastT = now;
    const g = goldNow();
    // Income = net change in gold (bag + bank) plus gold you spent (Barter, donations); moving gold between bag and
    // bank nets out.
    if (lastGold != null && g !== lastGold) { const inc = g - lastGold + spent; spent = 0; if (inc > 0) { k.gold.gained += inc; if (taskTrack) taskTrack.gained += inc; } dirty = true; }
    else if (lastGold != null) spent = 0;
    lastGold = g;
  }

  function goldScale() {
    const tg = k.taskGold;
    if (tg.n < 3 || tg.est <= 0) return 1;
    // blend toward the measured ratio as samples grow
    const w = Math.min(1, tg.n / 20);
    return (1 - w) + w * (tg.actual / tg.est);
  }

  conn.onMessage((type, d) => {
    if (type === 'action' && d) {
      const act = d.start && d.start.activityId ? d.start.skill + ':' + d.start.activityId : (current ? current.skill + ':' + current.activityId : null);
      for (const r of d.results || []) {
        if (!r || !r.skill) continue;
        const id = (current && current.skill === r.skill ? r.skill + ':' + current.activityId : act);
        if (!id) continue;
        const y = k.yields[id] || (k.yields[id] = { n: 0, items: {} });
        y.n++;
        // per action, success and fail apart (sim/firsts.js SKILL_YIELDS: the first gold, Jar of Sweat and Jar of Dirt
        // are priced from the share of actions that give one): nS successful actions; hits / hitsS the actions (all,
        // successful) that gave the item, counted once per action
        if (r.success) y.nS = (y.nS || 0) + 1;
        const got = new Set();
        if (r.itemId) got.add(r.itemId);
        if (r.gold > 0 || r.goldGained > 0) got.add('gold');
        for (const it of got) {
          (y.hits || (y.hits = {}))[it] = (y.hits[it] || 0) + 1;
          if (r.success) (y.hitsS || (y.hitsS = {}))[it] = (y.hitsS[it] || 0) + 1;
        }
        if (r.itemId) y.items[r.itemId] = (y.items[r.itemId] || 0) + (r.itemQty || r.qty || r.amount || 1);
        if (r.gold) y.items.gold = (y.items.gold || 0) + r.gold;
        if (r.goldGained) y.items.gold = (y.items.gold || 0) + r.goldGained;
        if (r.goldConsumed) { y.goldConsumed = (y.goldConsumed || 0) + r.goldConsumed; spent += r.goldConsumed; }
        dirty = true;
      }
    }
    if (type === 'alms_donate_result' || type === 'alms_donated') { const a = (d && (d.amount || d.goldSpent)) || 0; spent += a; }
    if (type === 'combat_start') { fightTask = (d && d.encounterTaskId) || null; lastClear = Date.now(); }
    if (type === 'combat_ended') { fightTask = null; lastClear = null; }
    if (type === 'combat_encounter_clear') {
      k.combat.kills++; dirty = true;
      const now = Date.now(), id = (d && d.encounterTaskId) || fightTask;
      if (id && lastClear) { const s2 = (now - lastClear) / 1000; if (s2 > 0.5 && s2 < 600) { const e = k.kills[id] || (k.kills[id] = { n: 0, secs: 0, eats: 0 }); e.n++; e.secs += s2; } }
      lastClear = now;
    }
    if (type === 'combat_eat') { k.combat.eats++; dirty = true; const id = fightTask; if (id && k.kills[id]) k.kills[id].eats++; }
    if (type === 'game_init') { lastT = null; lastGold = null; }
    if (type === 'action' || type === 'state_update' || type === 'bank_update' || type === 'combat_encounter_clear') tick();
    if (type === 'action' || type === 'state_update' || type === 'game_init') trackTask();
    if (type === 'queue_update' || type === 'game_init' || (type === 'state_update' && (d.taskQueue || d.currentTask))) learnQueue();
  });

  return {
    data: () => k,
    recipe: (skill, activityId) => k.recipes[skill + ':' + activityId] || null,
    yieldOf: (skill, activityId) => k.yields[skill + ':' + activityId] || null,
    /** Measured gold income per hour of play, or null until there is about an hour of data. */
    goldPerHour: () => (k.gold.hours >= 1 ? k.gold.gained / k.gold.hours : null),
    goldHours: () => k.gold.hours,
    /** Gold a skilling task pays (whole task), scaled by what finished tasks really paid. */
    taskGold: t => estimateTaskGold(t) * goldScale(),
    goldScale,
    taskGoldSamples: () => k.taskGold.n,
    /** Best-option value rate (hours gained per hour of task) of each new row seen, for the reroll threshold. */
    noteRow: (sig, rate) => {
      const r = k.rows || (k.rows = { seen: {}, list: [] });
      if (r.seen[sig] || !isFinite(rate)) return;
      r.seen[sig] = 1; r.list.push(rate);
      if (r.list.length > 300) { r.list.shift(); }
      const keys = Object.keys(r.seen); if (keys.length > 600) for (const x of keys.slice(0, 300)) delete r.seen[x];
      dirty = true;
    },
    /** Value rate of each option of each new row, by kind ('skill' / 'slay'), for choosing the task lane. */
    noteOption: (sig, kind, rate) => {
      const o = k.opts || (k.opts = { seen: {}, skill: [], slay: [] });
      if (!o[kind] || o.seen[sig] || !isFinite(rate)) return;
      o.seen[sig] = 1; o[kind].push(rate);
      if (o[kind].length > 300) o[kind].shift();
      const keys = Object.keys(o.seen); if (keys.length > 1200) for (const x of keys.slice(0, 600)) delete o.seen[x];
      dirty = true;
    },
    optionRates: kind => ((k.opts && k.opts[kind]) || []).slice(),
    killStats: () => k.kills || {},
    /** Last run of a dungeon: { result: 'wipe'|..., wave, of, combat (sum of combat levels then), at } */
    raidResult: id => (k.raids && k.raids[id]) || null,
    combatSum,
    /** Fortress runs: { runs: [{ waves, sec, team, mine, size, xp, trips }], odds: { band: { pct, capped } }, curve: { band: { into: chance } }, lobby: { you, clone, bag, moveBonus, satchels } } */
    fortress: () => k.fortress || { runs: [], odds: {}, curve: {} },
    chaos: () => k.chaos || { runs: [], odds: {} },
    rowRates: () => ((k.rows && k.rows.list) || []).slice(),
    /**
     * Treasure Scroll step completions per tier: { [tier]: { travelPerHeldHour, discoverSteps, n, heldHours } }
     * (travelPerHeldHour: travel completions per hour of holding one scroll of that tier; null with no held time).
     */
    scrollSteps: () => {
      const out = {};
      for (const [t, r] of Object.entries(k.scrolls.tiers)) out[t] = { travelPerHeldHour: r.heldHours > 0 ? r.travel / r.heldHours : null, discoverSteps: r.discover, n: r.travel + r.discover, heldHours: r.heldHours };
      return out;
    },
    /**
     * Barter panels seen: [{ at, level, slots, rows: [{ itemId, side: 'buy' | 'sell', price, equip?: null }], all?:
     * [{ slot, type, itemId, side, price, baseValue, modifier, charmed?, flip? }], lv?, notes?, charges? }] (all, lv,
     * notes and charges on records made since they were added).
     */
    barterPanels: () => k.barter.panels.map(x => ({ ...x, rows: x.rows.map(r => ({ ...r })), ...(x.all ? { all: x.all.map(r => ({ ...r, ...(r.flip ? { flip: { ...r.flip } } : {}) })) } : {}), ...(x.lv ? { lv: { ...x.lv } } : {}) })),
    /**
     * Processing inputs used per action by 'skill:tier' (Ruling AL): { perSuccess, perFail (inputs per action of the
     * class, null with none recorded), n, nSuccess, nFail (actions recorded) }. sim/rates.js uses a class once it has
     * MIN_INPUT_ACTIONS (50) actions.
     */
    inputUse: () => {
      const out = {};
      for (const [key, r] of Object.entries(k.inputUse || {})) out[key] = { perSuccess: r.s > 0 ? r.us / r.s : null, perFail: r.f > 0 ? r.uf / r.f : null, n: r.s + r.f, nSuccess: r.s, nFail: r.f };
      return out;
    },
    reset: () => { k = { recipes: k.recipes, raids: k.raids, fortress: k.fortress, chaos: k.chaos, scrolls: k.scrolls, barter: k.barter, yields: {}, gold: { hours: 0, gained: 0 }, combat: { kills: 0, eats: 0 } }; dirty = true; save(); },
  };
}
