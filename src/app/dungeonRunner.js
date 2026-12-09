// Dungeon runner: plays the dungeon runs the solve of today's state plans (the snapshot's `raids`: sim/optionValue.js
// raidsOf, from sim/rates.js dungeonTracks), the way the plan counts them: you and four clones, all five in the
// plan's gear set, every food switched off and combat potions off, run after run from one closed lobby, until the
// account has the Delve XP the plan's hours make (untilXp). Then it leaves and puts the gear, the food and the
// potion switch back as they were.
//
// The game's own messages (the ones the Raids window sends):
//   raid_get_state {} · raid_create_lobby { difficulty } · raid_set_open { visibility: 'closed', open: false } ·
//   raid_add_clone {} · raid_set_loadout { loadoutStyle } · raid_set_clone_loadout { slotId, loadoutStyle } ·
//   raid_start {} · raid_leave {}; equip_item / unequip_item { loadoutStyle, slot, itemId? } ·
//   set_food_eligibility { itemId, enabled } · set_combat_potion_use { raid } (the potions panel's raid switch; the
//   solo one is { combat }).
//
// Seen on the owner's account (the recorded run and the two-run check of 8 Dec 2026; observations, not rules):
//  - the lobby opens with you alone, open to all; raid_start is answered by a raid_state with status 'in-raid' at
//    once, with no countdown;
//  - a wipe comes as combat_ended { reason: 'wipe', raid: true }, a state_update with the Delve XP,
//    raid_instance_ended { reason: 'wipe' } and then a raid_state back in 'lobby' with all five members, all in the
//    same instant (most messages come inside 'batch' packets, which the connection unpacks);
//  - a second raid_start from the same lobby starts the next run;
//  - a clone set to a loadout wears your gear of that loadout (same weapon, same attack interval), and the lobby
//    takes a loadout change between two runs;
//  - with the raid potion switch off a melee potion in effect lost no attack in a melee run (1,413 before and
//    after); with it on, the potion in effect lost one attack per swing of the host;
//  - with no ammunition worn the swings report ammoQty 0 and the run goes on.
//  - raid_leave is answered by raid_left {} (no raid_state follows it).
// Not seen yet, and handled either way: a run that finishes (raid_run_complete), and a refusal of the next start
// (every run then gets a lobby of its own: `refused`). stats() keeps what the runs paid next to what the plan
// expects.
//
// The game's client opens its Raids window after every run that ends and closes it at a fight's start only once per
// lobby, so the runner asks the page to close it at every run's start (ui.closeRaidMenu).
//
// Raids stop the task queue, so overnight mode pauses while the runner is on (app/autoMode.js).

const SLOT_ORDER = ['mainhand', 'offhand', 'ammo', 'head', 'cape', 'neck', 'body', 'hands', 'belt', 'ring1', 'legs', 'ring2', 'special'];
const slotsOf = set => [...new Set([...SLOT_ORDER.filter(s => s in set), ...Object.keys(set)])];
const setSig = set => slotsOf(set || {}).filter(s => set[s]).sort().map(s => s + '=' + set[s]).join('|');

/** The set's items the account does not hold (bank or any loadout): [itemId]. */
export function missingItems(p, set) {
  const have = new Set();
  for (const b of (p && p.bank) || []) if (b && (b.qty || b.count) > 0) have.add(b.itemId);
  for (const lo of Object.values((p && p.equipmentLoadouts) || {})) for (const id of Object.values(lo || {})) if (id) have.add(id);
  return [...new Set(Object.values(set || {}).filter(id => id && !have.has(id)))];
}

/**
 * The game loadout the set goes on: of the account's loadouts of the set's family (the plan's loadout id is
 * '<family>_g<n>'), the one that takes the fewest changes (ties: the first by id). -> { lid, changes: [{ slot, from,
 * to }] } (mainhand first), or null when the account has no loadout of that family.
 */
export function loadoutFor(p, loadoutId, set) {
  const fam = String(loadoutId || '').split('_')[0];
  const lids = Object.keys((p && p.equipmentLoadouts) || {}).filter(l => new RegExp('^' + fam + '_\\d+$').test(l)).sort();
  let best = null;
  for (const lid of lids) {
    const cur = p.equipmentLoadouts[lid] || {}, changes = [];
    for (const slot of [...new Set([...slotsOf(set), ...slotsOf(cur)])]) {
      const from = cur[slot] || null, to = set[slot] || null;
      if (from !== to) changes.push({ slot, from, to });
    }
    if (!best || changes.length < best.changes.length) best = { lid, changes };
  }
  return best;
}

export function createDungeonRunner({ win, conn, cfg, sim, getModel, status = () => {}, ui = null, onChange = null, gap = 400, pace = null, watchdogMs = 10000, pokeMs = 1500, retryMs = 10 * 60 * 1000, waitMs = 1 }) {
  const S = conn.state;
  const log = [];
  const note = msg => { log.unshift(new Date().toLocaleTimeString() + ' ' + msg); log.length = Math.min(log.length, 30); if (onChange) onChange(); };
  const sleep = ms => new Promise(r => win.setTimeout(r, ms));
  // gear and food switches at the Automator's pace, as its other changes; the lobby's messages a short gap apart
  const paced = pace || (() => sleep(1000 * (Math.min(cfg.paceMin || 1, cfg.paceMax || 2) + Math.random() * Math.abs((cfg.paceMax || 2) - (cfg.paceMin || 1)))));
  const send = (type, data) => conn.send(type, data || {});
  const wait = (test, ms, msg) => new Promise((res, rej) => {
    const t0 = Date.now();
    const tick = () => { if (test()) return res(); if (Date.now() - t0 > ms) return rej(new Error(msg)); win.setTimeout(tick, Math.min(200, Math.max(1, gap))); };
    tick();
  });
  const delveXp = () => (S.player && S.player.skills && S.player.skills.delve && S.player.skills.delve.xp) || 0;
  const isClone = x => !!x && (x.isClone || String(x.playerId).indexOf('clone:') === 0);

  // phase: null (off) | 'setup' | 'running' | 'between' (a run ended, the next is asked for) | 'ending'
  let lobby = null, seen = 0, ses = null, phase = null, last = null, timer = null;
  // after a session that failed (the game did not answer, another lobby), no new one is started for a while
  let cool = null;
  const doneFns = [];

  function planned() {
    const s = sim && sim();
    const np = s && s.getNowPrices ? s.getNowPrices() : null;
    return (np && np.snap && np.snap.raids) || null;
  }

  /**
   * The planned dungeon to run now: the first of the snapshot's whose Delve XP is not reached. -> { entry, lo } |
   * { entry, blocked: why it can't run } | null (nothing planned, or all done).
   */
  function want() {
    const raids = planned(), p = S.player;
    if (!raids || !p) return null;
    for (const e of raids) {
      if (!(delveXp() < e.untilXp)) continue;
      if (cool && Date.now() < cool.until) return { entry: e, blocked: 'the last try failed (' + cool.why + '); trying again at ' + new Date(cool.until).toLocaleTimeString() };
      if (!e.set || !e.set.mainhand) return { entry: e, blocked: 'the plan names no gear set for it' };
      const miss = missingItems(p, e.set);
      if (miss.length) return { entry: e, blocked: 'its gear set needs ' + miss.join(', ') + ', which you do not hold yet' };
      const lo = loadoutFor(p, e.loadoutId, e.set);
      if (!lo) return { entry: e, blocked: 'you have no ' + String(e.loadoutId).split('_')[0] + ' loadout to wear its gear set on' };
      // a set that fires: the ammunition an average run uses is in the bank before a run starts
      const short = ammoShort(e);
      if (short) return { entry: e, blocked: short };
      return { entry: e, lo };
    }
    return null;
  }

  // A planned run that fires ammunition (entry.ammo: all five use yours, the plan's count) needs what an average
  // run uses in the bank: why it can't start, or null. (Run out mid-run and the game goes on without it, at the
  // halved scores: a weaker run than the plan counted, so the next one waits for the stack.)
  function ammoShort(e) {
    if (!e || !e.ammo || !e.ammo.id) return null;
    const need = Math.ceil(e.ammo.perRun || 0), held = bankQty(e.ammo.id);
    return held >= need ? null : 'a run uses about ' + need + ' ' + e.ammo.id + ' and you hold ' + held + (e.ammo.made ? ' (the plan makes them as it goes: craft more first)' : '');
  }
  const bankQty = id => ((S.player && S.player.bank) || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);

  // the session goes on while the solve still plans this dungeon in this gear set, its XP is not reached and, for a
  // set that fires, the bank still holds a run's ammunition
  function keepGoing() {
    if (!ses || ses.stopping) return false;
    const e = (planned() || []).find(x => x.id === ses.entry.id);
    return !!e && setSig(e.set) === ses.sig && delveXp() < e.untilXp && !ammoShort(e);
  }

  function beginRun() {
    if (timer) { win.clearTimeout(timer); timer = null; }
    const now = Date.now(), xp = delveXp();
    if (ses.lastEnd != null) ses.gaps.push((now - ses.lastEnd) / 1000);
    ses.run = { t0: now, xp0: xp };
    if (ses.firstRunAt == null) ses.firstRunAt = now;
    phase = 'running';
    note('Run ' + (ses.runs.length + 1) + ' started');
    // the game opens its Raids window after every run that ends and closes it only at a lobby's first fight: close
    // it at every run's start (the page does it: ui/gameUi.js)
    if (ui && ui.closeRaidMenu) { try { ui.closeRaidMenu(); } catch (e) { /* the page's problem */ } }
  }
  function endRun(reason) {
    const now = Date.now(), r = ses.run;
    ses.run = null; ses.lastEnd = now;
    // (the XP of the last hit can come a message later: the session's total is read when it ends)
    ses.runs.push({ seconds: (now - r.t0) / 1000, reason, xp: delveXp() - r.xp0 });
    note('Run ' + ses.runs.length + ' ended (' + reason + ', ' + Math.round(delveXp() - r.xp0) + ' Delve XP in ' + Math.round((now - r.t0) / 1000) + ' s)');
  }

  // a run ended and the next is wanted: ask for it as soon as the lobby is back
  function kick() {
    if (phase !== 'between' || !lobby) return;
    // (the lobby as it was during the run says 'in-raid' until the game's next raid_state: only a state that came
    // after the run's end can say it started over on its own, as the Fortress does)
    if (lobby.status === 'in-raid') { if (seen > ses.endSeen) beginRun(); return; }
    if (lobby.status === 'lobby' && !ses.asked) { ses.asked = true; try { send('raid_start'); } catch (e) { /* the watchdog ends it */ } }
  }
  function between() {
    phase = 'between'; ses.asked = false; ses.endSeen = seen;
    // (no state after the end: ask for it)
    const at = seen;
    win.setTimeout(() => { if (phase === 'between' && ses && !ses.asked && seen === at) { try { send('raid_get_state'); } catch (e) { /* the watchdog ends it */ } } }, pokeMs);
    if (timer) win.clearTimeout(timer);
    timer = win.setTimeout(() => { timer = null; if (phase === 'between') refused('the game did not start the next run'); }, watchdogMs);
    if (ses.fresh) return again();
    if (!lobby) return again();
    kick();
  }
  // The next run did not start from the lobby of the last one: from now on every run gets a lobby of its own (it
  // costs the seconds of setting the party up, which stats() shows as the time between two runs). When that
  // fails too, the session ends.
  function refused(why) {
    if (ses.fresh) return finish(why, true);
    ses.fresh = true;
    note('No next run from the same lobby (' + why + '): a new lobby for every run from now on');
    again();
  }
  // the lobby is gone: set the party up again (the gear and the switches are still as the session set them)
  function again() {
    phase = 'setup';
    if (timer) { win.clearTimeout(timer); timer = null; }
    (async () => {
      // (the lobby as the game has it now: the copy from during the run still says 'in-raid')
      const before = seen;
      send('raid_get_state');
      await wait(() => seen !== before, 3000 * waitMs, '').catch(() => {});
      if (lobby && lobby.status !== 'in-raid') { send('raid_leave'); await wait(() => !lobby, 8000 * waitMs, 'The game did not close the lobby.'); await sleep(gap); }
      await party();
    })().catch(e => finish('could not set the party up again: ' + (e.message || e), true));
  }

  conn.onMessage((type, d) => {
    if (type === 'raid_state') { lobby = d && d.lobby ? d.lobby : null; seen++; }
    if (type === 'raid_left' || type === 'raid_lobby_left') lobby = null;
    if (!ses || phase === 'ending' || phase === 'setup' || phase === null) return;
    if (type === 'raid_instance_ended' || type === 'raid_run_complete') {
      if (phase !== 'running') return; // (a finished run may send both: the first one counts)
      endRun(type === 'raid_run_complete' ? 'finished' : (d && d.reason) || 'ended');
      if (keepGoing()) between(); else finish(ses.stopping ? 'stopped by you' : 'the plan\'s Delve XP is reached, or the plan moved on');
      return;
    }
    if (type === 'raid_state') return kick();
    // the game's own refusal (the Raids window shows it as a message)
    if (type === 'raid_error' && phase === 'between' && ses.asked) return refused((d && (d.message || d.error)) || 'the game refused');
    if ((type === 'raid_left' || type === 'raid_lobby_left') && (phase === 'running' || phase === 'between')) {
      if (phase === 'running') endRun('the lobby closed');
      if (keepGoing()) again(); else finish('the lobby closed');
    }
  });

  // foods off, combat potions off, the gear set on: each change remembered, to be put back
  async function prepare() {
    const m = await getModel(), p = S.player, u = ses.undo;
    for (const f of (m.combat && m.combat.foods ? m.combat.foods(p) : [])) {
      await paced();
      send('set_food_eligibility', { itemId: f.itemId, enabled: false });
      (p.disabledFoods || (p.disabledFoods = {}))[f.itemId] = true;
      u.foods.push(f.itemId);
    }
    // (the raid's own switch: the client's combatPotionUse is { combat, raid }, each sent alone)
    if (!(p.combatPotionUse && p.combatPotionUse.raid === false)) {
      await paced();
      send('set_combat_potion_use', { raid: false });
      p.combatPotionUse = { ...(p.combatPotionUse || {}), raid: false };
      u.potions = true;
    }
    for (const c of ses.lo.changes) { await paced(); wear(ses.lo.lid, c.slot, c.to); u.gear.push({ slot: c.slot, to: c.from }); }
  }
  function wear(lid, slot, itemId) {
    if (itemId) send('equip_item', { loadoutStyle: lid, slot, itemId }); else send('unequip_item', { loadoutStyle: lid, slot });
    const lo = S.player.equipmentLoadouts[lid] || (S.player.equipmentLoadouts[lid] = {});
    lo[slot] = itemId || null;
  }
  async function restore() {
    const p = S.player, u = ses.undo;
    for (const c of u.gear) { await paced(); wear(ses.lo.lid, c.slot, c.to); }
    for (const id of u.foods) { await paced(); send('set_food_eligibility', { itemId: id, enabled: true }); if (p.disabledFoods) delete p.disabledFoods[id]; }
    if (u.potions) { await paced(); send('set_combat_potion_use', { raid: true }); p.combatPotionUse = { ...(p.combatPotionUse || {}), raid: true }; }
    ses.undo = { foods: [], potions: false, gear: [] };
  }

  // a closed lobby of this dungeon with you and four clones, all on the loadout, started
  async function party() {
    const raidId = ses.entry.raidId, lid = ses.lo.lid;
    const before = seen;
    send('raid_get_state');
    await wait(() => seen !== before, 3000 * waitMs, '').catch(() => {}); // (no answer: carry on as with no lobby)
    if (lobby && lobby.kind !== 'dungeon') throw new Error('You are in another raid lobby; leave it first.');
    if (lobby && lobby.difficulty !== raidId) { send('raid_leave'); await wait(() => !lobby, 8000 * waitMs, 'The game did not close the other dungeon lobby.'); }
    if (!lobby) {
      send('raid_create_lobby', { difficulty: raidId });
      await wait(() => lobby && lobby.kind === 'dungeon', 8000 * waitMs, 'The game did not open a dungeon lobby.');
    }
    if (lobby.status !== 'in-raid') {
      if (lobby.visibility !== 'closed' || lobby.open) {
        await sleep(gap);
        send('raid_set_open', { visibility: 'closed', open: false });
        await wait(() => lobby && lobby.visibility === 'closed', 5000 * waitMs, 'The game did not close the lobby to others.');
      }
      while (lobby.members.length < 5) {
        const n = lobby.members.length;
        await sleep(gap);
        send('raid_add_clone');
        await wait(() => lobby && lobby.members.length > n, 5000 * waitMs, 'The game did not add a clone.');
      }
      for (const x of lobby.members.slice()) {
        if (x.loadoutStyle === lid) continue;
        await sleep(gap);
        if (isClone(x)) send('raid_set_clone_loadout', { slotId: x.playerId, loadoutStyle: lid }); else send('raid_set_loadout', { loadoutStyle: lid });
      }
      await wait(() => lobby && lobby.members.every(x => x.loadoutStyle === lid), 5000 * waitMs, 'The game did not set the party\'s loadout.');
      await sleep(gap);
      send('raid_start');
      await wait(() => lobby && lobby.status === 'in-raid', 8000 * waitMs, 'The game did not start the run.');
    }
    if (ses && phase === 'setup') beginRun();
  }

  /** Start a session on want()'s answer (nothing is sent when it is blocked or empty). */
  async function start(w) {
    if (ses || !w || !w.entry) return;
    if (w.blocked) { status('Dungeon runs wait: ' + w.blocked + '.'); return; }
    ses = { entry: w.entry, sig: setSig(w.entry.set), lo: w.lo, undo: { foods: [], potions: false, gear: [] }, runs: [], gaps: [], run: null, firstRunAt: null, lastEnd: null, asked: false, fresh: false, stopping: false, t0: Date.now(), xp0: delveXp() };
    phase = 'setup';
    status('Dungeon runs: setting up the party…');
    note('Session: ' + w.entry.raidId + ' dungeon on ' + w.lo.lid + ', to ' + Math.round(w.entry.untilXp) + ' Delve XP (now ' + Math.round(ses.xp0) + '; the plan expects ' + Math.round(w.entry.xpPerHour) + ' an hour)');
    try { await prepare(); await party(); status('Dungeon runs on.'); }
    catch (e) { await finish('could not start: ' + (e.message || e), true); }
  }

  async function finish(why, failed = false) {
    if (!ses || phase === 'ending') return;
    cool = failed ? { until: Date.now() + retryMs, why } : null;
    const midRun = phase === 'running';
    phase = 'ending';
    if (timer) { win.clearTimeout(timer); timer = null; }
    if (midRun && ses.run) endRun('left');
    try { if (lobby || midRun) send('raid_leave'); } catch (e) { /* not connected */ }
    try { await restore(); } catch (e) { note('Could not put everything back: ' + (e.message || e) + ' (the next full update sets food and gear again)'); }
    last = summary();
    note('Stopped: ' + why + (last.runs ? ' — ' + last.runs + ' run(s), ' + Math.round(last.xp) + ' Delve XP, ' + Math.round(last.xpPerHour) + ' an hour against the plan\'s ' + Math.round(last.planned) : ''));
    status('Dungeon runs stopped: ' + why + '.');
    ses = null; phase = null;
    for (const fn of doneFns) { try { fn(last); } catch (e) { /* a listener's problem */ } }
  }

  // what the session's runs paid: the measured Delve XP per hour next to the plan's
  function summary() {
    if (!ses) return last;
    const wall = (Date.now() - ses.t0) / 1000, fight = ses.runs.reduce((a, r) => a + r.seconds, 0), xp = delveXp() - ses.xp0;
    // the hours the runs took: from the first run's start (the set-up is once a session, not part of a run's rate)
    const span = ses.firstRunAt != null ? (Date.now() - ses.firstRunAt) / 1000 : 0;
    return {
      raidId: ses.entry.raidId, lid: ses.lo.lid, runs: ses.runs.length, wipes: ses.runs.filter(r => r.reason === 'wipe').length, finished: ses.runs.filter(r => r.reason === 'finished').length,
      seconds: fight, wall, xp, xpPerHour: span > 0 ? xp / span * 3600 : 0, planned: ses.entry.xpPerHour, untilXp: ses.entry.untilXp,
      gap: ses.gaps.length ? ses.gaps.reduce((a, b) => a + b, 0) / ses.gaps.length : null,
    };
  }

  return {
    want, start,
    /** Forget the wait after a failed session (the Plan tab's button). */
    retry() { cool = null; },
    /** Stop: when the run in progress ends (now false), or at once. */
    stop(now) { if (!ses) return; ses.stopping = true; if (now || phase === 'between') finish('stopped by you'); else note('Leaving when this run ends'); },
    isActive: () => !!ses,
    /** The session's figures so far, or the last session's: { raidId, lid, runs, wipes, finished, seconds, wall, xp, xpPerHour, planned, untilXp, gap } | null. */
    stats: summary,
    log: () => log.slice(),
    onDone(fn) { doneFns.push(fn); },
  };
}
