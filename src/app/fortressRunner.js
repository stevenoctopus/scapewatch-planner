// Fortress runner: sets up the party, runs the Fortress and stops at your goal, through the game's own messages
// (the same ones the Raids window sends; captured from the client 7 Dec 2026):
//   raid_create_lobby {kind:'gauntlet'} · raid_add_clone {} · raid_set_role {role} · raid_set_clone_role {slotId, role}
//   raid_start {} · gauntlet_switch_role {role} (mid-run) · raid_leave_at_end {} · raid_leave {}
// Rules it relies on (measured): a lost run starts over on its own until the host leaves; switching role mid-run moves
// only you (the clone stays), and what you carry is deposited first, so switches happen right after you deposit.
// Raids stop the task queue, so overnight mode pauses while the runner is on.

import { FORTRESS, waveHealth } from '../core/fortress.js';
import { fortressCal } from './raidRates.js';

const ROLES = Object.keys(FORTRESS.ROLES);

/** Has the player got this collection entry / unlock (any bucket)? */
export function ownsEntry(p, id) {
  for (const b of Object.values((p && p.unlocks) || {})) if (b && b[id]) return true;
  for (const c of Object.values((p && p.collections) || {})) if (c && c[id]) return true;
  return false;
}

/** Is the goal reached? goal: { kind: 'level', skill, level } | { kind: 'item', itemId } | { kind: 'runs', n } */
export function goalMet(goal, p, runsDone) {
  if (!goal) return false;
  if (goal.kind === 'level') return ((p.skills && p.skills[goal.skill || 'fortify'] && p.skills[goal.skill || 'fortify'].level) || 1) >= goal.level;
  if (goal.kind === 'item') return !!goal.itemId && ownsEntry(p, goal.itemId);
  if (goal.kind === 'runs') return runsDone >= (goal.n || 1);
  return false;
}

/**
 * Roles for a run: you in `you`, the clones in `clones` (four roles, repeats allowed; default: the other four).
 * members: the lobby's members. → messages to send ([type, data]), moving as few clones as possible.
 */
export function roleMessages(members, you, clones) {
  const out = [];
  const me = members.find(x => x && typeof x.playerId === 'number');
  if (me && me.role !== you) out.push(['raid_set_role', { role: you }]);
  const want = (clones || ROLES.filter(r => r !== you)).slice();
  const cl = members.filter(x => x && String(x.playerId).indexOf('clone:') === 0);
  const wrong = [];
  for (const c of cl) { const i = want.indexOf(c.role); if (i >= 0) want.splice(i, 1); else wrong.push(c); }
  for (const c of wrong) { const r = want.shift(); if (r) out.push(['raid_set_clone_role', { slotId: c.playerId, role: r }]); }
  return out;
}

/**
 * A live snapshot for the model, from the last gauntlet_update and what the runner has tracked.
 * u: gauntlet_update data; tr: { startedAt, waves: { [n]: { lanes } }, lastDep: { [playerId]: ms } }; now: ms
 */
export function snapshot(m, p, cal, u, tr, now) {
  const t = (now - tr.startedAt) / 1000;
  const wave = u.waveNumber || 0;
  const stack = [];
  const n = u.stackCount || 0;
  for (let w = wave - n + 1; w <= wave; w++) {
    if (w < 1) continue;
    const info = tr.waves[w] || {};
    const hp = w === wave - n + 1 && u.enemy && typeof u.enemy.health === 'number' ? u.enemy.health : waveHealth(w);
    stack.push({ w, hp, lanes: info.lanes });
  }
  const me = (u.players || []).find(x => x && typeof x.playerId === 'number');
  const clones = (u.players || []).filter(x => x && x !== me).map(c => {
    const trip = m.fortress.member(p, c.role, cal, true).trip;
    const last = tr.lastDep[String(c.playerId)];
    return { role: c.role, nextDeposit: (last != null ? (last - tr.startedAt) / 1000 : 0) + trip };
  });
  return {
    t, wave, nextWave: t + (typeof u.nextWaveInSec === 'number' ? u.nextWaveInSec : 20), stack,
    stats: { ...u.armyStats }, hp: u.armyHealth, youRole: me ? me.role : 'farm', clones,
  };
}

export function createFortressRunner({ win, conn, cfg, knowledge, getModel, status, onChange }) {
  const log = [];
  // every note is a visible change (run started/ended, switch, stop): redraw the panel so it never shows stale state
  const note = msg => { log.unshift(new Date().toLocaleTimeString() + ' ' + msg); log.length = Math.min(log.length, 30); if (onChange) onChange(); };
  let active = false, goal = null, runsDone = 0, lobby = null, tr = null, leaving = false, busy = false;
  const S = conn.state;

  const send = (type, data) => conn.send(type, data || {});
  // polls: the lobby is updated by this module's own listener, after the connection's waiters have run
  const wait = (test, ms, msg) => new Promise((res, rej) => {
    const t0 = Date.now();
    const tick = () => { if (test()) return res(); if (Date.now() - t0 > ms) return rej(new Error(msg)); win.setTimeout(tick, 200); };
    tick();
  });

  conn.onMessage((type, d) => {
    if (type === 'raid_state') lobby = d && d.lobby ? d.lobby : null;
    if (type === 'raid_left' || type === 'raid_lobby_left') lobby = null;
    if (!active) return;
    if (type === 'gauntlet_start') { tr = { startedAt: Date.now(), waves: {}, lastDep: {}, deposited: {} }; note('Run ' + (runsDone + 1) + ' started'); }
    if (type === 'gauntlet_wave_start' && tr && d && d.enemy) tr.waves[d.waveNumber] = { lanes: { melee: d.enemy.melee, range: d.enemy.range, magic: d.enemy.magic } };
    if (type === 'gauntlet_update' && tr && d) onUpdate(d).catch(e => note('Role check failed: ' + (e.message || e)));
    if (type === 'gauntlet_ended' && d) {
      runsDone++;
      note('Run ' + runsDone + ' ended at wave ' + (d.wavesSurvived || 0) + ' (' + (d.reason || 'end') + ')');
      tr = null;
      // the run starts over on its own; give the game a moment to send levels/loot, then decide
      win.setTimeout(() => {
        if (!active) return;
        if (goalMet(goal, S.player, runsDone)) return finish('goal reached', true);
        repick().catch(e => note('Party check failed: ' + (e.message || e)));
      }, 3000);
    }
    if (['level_up', 'collection_unlocked', 'unlocks_update'].includes(type) && goalMet(goal, S.player, runsDone) && !leaving) {
      // reached mid-run: let this run finish (it still banks its rewards and completion XP), then leave
      leaving = true; try { send('raid_leave_at_end'); note('Goal reached — leaving when this run ends'); } catch (e) { /* retry at the end */ }
    }
  });

  async function onUpdate(u) {
    if (busy || !Array.isArray(u.players)) return;
    const me = u.players.find(x => x && typeof x.playerId === 'number');
    let justDeposited = false;
    for (const pl of u.players) {
      const id = String(pl.playerId), v = pl.totalDeposited || 0;
      if ((tr.deposited[id] || 0) < v) { tr.lastDep[id] = Date.now(); if (pl === me) justDeposited = true; }
      tr.deposited[id] = v;
    }
    // you're at base with an empty bag: the moment a switch costs nothing
    if (!justDeposited || !me || leaving) return;
    busy = true;
    try {
      const m = await getModel();
      const cal = fortressCal(m, S.player, knowledge);
      if (!cal.measured) return;
      const snap = snapshot(m, S.player, cal, u, tr, Date.now());
      const r = m.fortress.bestNextRole(S.player, cal, snap);
      if (r && r !== me.role) { send('gauntlet_switch_role', { role: r }); note('Switched to ' + r + ' at wave ' + snap.wave); }
    } finally { busy = false; }
  }

  // The best mix shifts as you level. The next run has already started on its own by now (seconds in), and only your
  // own role can change mid-run, so a better mix means ending that run and setting the party up again.
  async function repick() {
    const m = await getModel();
    const cal = fortressCal(m, S.player, knowledge);
    if (!cal.measured || !lobby || !Array.isArray(lobby.members)) return;
    const party = wanted(m, cal);
    if (!party) return;
    const msgs = roleMessages(lobby.members.map(x => ({ ...x, role: x.runRole || x.role })), party.role, party.clones);
    if (!msgs.filter(([t]) => t === 'raid_set_clone_role').length) return; // your own role is handled per deposit
    note('Better party now (' + party.role + ' + ' + party.clones.join('/') + ', about wave ' + party.waves + '): restarting');
    send('raid_leave');
    await wait(() => !lobby, 8000, 'The game did not end the run.');
    await setUp();
  }

  function wanted(m, cal) {
    const b = m.fortress.best(S.player, cal);
    const isLedger = goal && goal.kind === 'item' && /^gauntlet_ledger_/.test(goal.itemId || '');
    return isLedger ? b.deposits : b.xp;
  }

  async function setUp() {
    const m = await getModel();
    const before = lobby;
    send('raid_get_state');
    await wait(() => lobby !== before, 3000, '').catch(() => {}); // no lobby → no answer change; carry on
    if (lobby && lobby.kind !== 'gauntlet') throw new Error('You are in another raid lobby; leave it first.');
    if (!lobby) {
      send('raid_create_lobby', { kind: 'gauntlet' });
      await wait(() => lobby && lobby.kind === 'gauntlet', 8000, 'The game did not open a Fortress lobby.');
    }
    if (lobby.status === 'in-raid') return; // already running: just take over
    while (lobby.members.length < 5) {
      const n = lobby.members.length;
      send('raid_add_clone');
      await wait(() => lobby && lobby.members.length > n, 5000, 'The game did not add a clone.');
    }
    // your starting role: the one that survives deepest (Fortify XP and Banners grow with depth); a Ledger goal
    // starts where you deposit the most
    const cal = fortressCal(m, S.player, knowledge);
    const party = cal.measured ? wanted(m, cal) : null;
    const you = party ? party.role : 'farm';
    for (const [type, data] of roleMessages(lobby.members, you, party ? party.clones : null)) {
      send(type, data);
      await new Promise(res => win.setTimeout(res, 400));
    }
    note('Party set: you on ' + you + ', clones on ' + (party ? party.clones.join(', ') : 'the other four') + (party ? ' (model: about wave ' + party.waves + ')' : ''));
    send('raid_start');
    await wait(() => lobby && lobby.status === 'in-raid', 8000, 'The game did not start the run (every member needs a role).');
  }

  async function start(g) {
    if (active) return;
    goal = g; runsDone = 0; leaving = false; active = true;
    if (goalMet(goal, S.player, 0)) { active = false; status('That goal is already reached.'); return; }
    status('Fortress: setting up the party…');
    try { await setUp(); status('Fortress running until: ' + describe(goal)); note('Started; goal: ' + describe(goal)); }
    catch (e) { active = false; note('Could not start: ' + (e.message || e)); status(e.message || String(e), true); }
  }

  function finish(why, now) {
    if (!active) return;
    active = false;
    try { send(now ? 'raid_leave' : 'raid_leave_at_end'); } catch (e) { /* not connected */ }
    note('Stopped: ' + why);
    status('Fortress stopped: ' + why);
  }

  function describe(g) {
    if (!g) return '—';
    if (g.kind === 'level') return (g.skill || 'fortify') + ' level ' + g.level;
    if (g.kind === 'item') return g.itemId;
    if (g.kind === 'runs') return g.n + ' run' + (g.n === 1 ? '' : 's');
    return '?';
  }

  return {
    start, stop: now => finish('stopped by you', !!now),
    isActive: () => active, goal: () => goal, runsDone: () => runsDone, log: () => log.slice(), describe,
  };
}
