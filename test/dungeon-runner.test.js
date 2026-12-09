// The dungeon runner (app/dungeonRunner.js) against a stand-in for the game: the messages it sends to set a party
// up, run after run, and put everything back. The stand-in answers as the recorded run of 8 Dec 2026 did (a lobby
// opens with you alone and open; a wipe ends the run with raid_instance_ended and the lobby back in 'lobby').
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDungeonRunner, missingItems, loadoutFor } from '../src/app/dungeonRunner.js';
import { closeRaidMenu } from '../src/ui/gameUi.js';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const SET = { mainhand: 'oak_wand', ammo: 'air_missile', head: 'cloth_hat', body: null };

function game(over = {}) {
  const ls = [], sent = [];
  let lobby = null, clones = 0;
  const player = {
    skills: { delve: { xp: 100, level: 1 } },
    bank: [{ itemId: 'perch', qty: 30 }, { itemId: 'trout', qty: 5 }, { itemId: 'cloth_hat', qty: 1 }, { itemId: 'air_missile', qty: 900 }],
    disabledFoods: { trout: true },
    combatPotionUse: { combat: false, raid: true },
    equipmentLoadouts: { magic_1: { mainhand: 'oak_wand', ammo: 'air_missile', head: null, body: 'robe' }, magic_2: { mainhand: 'ash_wand', head: 'cloth_hat' }, melee_1: { mainhand: 'iron_sword' } },
    ...over,
  };
  const emit = (type, d) => { for (const fn of ls.slice()) fn(type, d); };
  const state = () => emit('raid_state', { lobby: lobby ? JSON.parse(JSON.stringify(lobby)) : null });
  const conn = {
    state: { initialized: true, player },
    onMessage(fn) { ls.push(fn); return () => {}; },
    send(type, d) {
      sent.push([type, d]);
      if (type === 'raid_get_state') state();
      if (type === 'raid_create_lobby') { lobby = { kind: 'dungeon', difficulty: d.difficulty, status: 'lobby', open: true, visibility: 'open', members: [{ playerId: 31921, isHost: true, loadoutStyle: 'melee_1' }] }; state(); }
      if (type === 'raid_set_open') { lobby.open = d.open; lobby.visibility = d.visibility; state(); }
      if (type === 'raid_add_clone') { lobby.members.push({ playerId: 'clone:' + (++clones), isClone: true, loadoutStyle: 'melee_1' }); state(); }
      if (type === 'raid_set_loadout') { lobby.members[0].loadoutStyle = d.loadoutStyle; state(); }
      if (type === 'raid_set_clone_loadout') { lobby.members.find(x => x.playerId === d.slotId).loadoutStyle = d.loadoutStyle; state(); }
      if (type === 'raid_start' && !api.deaf) {
        if (api.once && lobby.used) { if (api.once === 'error') emit('raid_error', { message: 'Lobby already used' }); return; }
        lobby.status = 'in-raid'; lobby.used = true; state();
      }
      if (type === 'raid_leave') { lobby = null; emit('raid_left', {}); state(); }
    },
  };
  // a run ends in a wipe that paid `xp` Delve XP
  const wipe = xp => { player.skills.delve.xp += xp; lobby.status = 'lobby'; emit('combat_ended', { reason: 'wipe', raid: true }); emit('raid_instance_ended', { reason: 'wipe' }); state(); };
  // a wipe after which the game is already in the next run / sends no lobby state
  const restart = xp => { player.skills.delve.xp += xp; emit('raid_instance_ended', { reason: 'wipe' }); state(); };
  const quietWipe = xp => { player.skills.delve.xp += xp; lobby.status = 'lobby'; emit('raid_instance_ended', { reason: 'wipe' }); };
  // the game drops the lobby without a word about the run
  const drop = () => { lobby = null; clones = 0; emit('raid_left', {}); state(); };
  const api = { conn, sent, player, wipe, restart, quietWipe, drop, deaf: false, once: false, lobby: () => lobby, types: () => sent.map(x => x[0]) };
  return api;
}
const entry = (over = {}) => ({ id: 'delve:feeble', raidId: 'feeble', loadoutId: 'magic_g1', set: SET, hours: 1, xpPerHour: 3000, attemptsPerHour: 36, clearChance: 0, untilXp: 400, ...over });
const model = { combat: { foods: p => (p.bank || []).filter(b => ['perch', 'trout'].includes(b.itemId) && !(p.disabledFoods || {})[b.itemId]).map(b => ({ itemId: b.itemId })) } };
function runner(g, raids, opts = {}) {
  const snap = { raids };
  const r = createDungeonRunner({ win: globalThis, conn: g.conn, cfg: {}, sim: () => ({ getNowPrices: () => (snap.raids ? { snap } : null) }), getModel: async () => model, status: () => {}, gap: 1, pace: () => Promise.resolve(), watchdogMs: 200, pokeMs: 20, waitMs: 0.02, ...opts });
  return { r, snap };
}

test('missingItems / loadoutFor: the set must be owned; it goes on the family\'s loadout with the fewest changes', () => {
  const g = game();
  assert.deepEqual(missingItems(g.player, SET), []);
  assert.deepEqual(missingItems(g.player, { ...SET, neck: 'amulet' }), ['amulet']);
  const lo = loadoutFor(g.player, 'magic_g1', SET);
  assert.equal(lo.lid, 'magic_1');
  assert.deepEqual(lo.changes, [{ slot: 'head', from: null, to: 'cloth_hat' }, { slot: 'body', from: 'robe', to: null }]);
  // a loadout that already wears the set: nothing to change
  assert.deepEqual(loadoutFor({ equipmentLoadouts: { magic_3: { ...SET } } }, 'magic_g1', SET), { lid: 'magic_3', changes: [] });
  // no loadout of the family to put it on
  assert.equal(loadoutFor({ equipmentLoadouts: { melee_1: { mainhand: 'x' } } }, 'magic_g1', SET), null);
});

test('want: the first planned dungeon still short of its Delve XP, or why it can\'t run', () => {
  const g = game();
  const { r, snap } = runner(g, [entry({ untilXp: 50 }), entry({ id: 'delve:feeble:clear', untilXp: 500 })]);
  assert.equal(r.want().entry.id, 'delve:feeble:clear');
  snap.raids = [entry({ set: { ...SET, neck: 'amulet' } })];
  assert.match(r.want().blocked, /amulet/);
  snap.raids = [entry({ untilXp: 100 })];
  assert.equal(r.want(), null);
  snap.raids = null;
  assert.equal(r.want(), null);
});

test('a session: foods and potions off, the set on, a closed lobby of five on the set, run after run to the XP, then everything back', async () => {
  const g = game();
  const { r } = runner(g, [entry()]);
  let done = 0;
  r.onDone(() => { done++; });
  await r.start(r.want());
  assert.equal(r.isActive(), true);
  // before the lobby: the food that was on is switched off, potions off, the two gear changes on magic_1
  const pre = g.sent.slice(0, g.types().indexOf('raid_get_state'));
  assert.deepEqual(pre, [
    ['set_food_eligibility', { itemId: 'perch', enabled: false }],
    ['set_combat_potion_use', { raid: false }],
    ['equip_item', { loadoutStyle: 'magic_1', slot: 'head', itemId: 'cloth_hat' }],
    ['unequip_item', { loadoutStyle: 'magic_1', slot: 'body' }],
  ]);
  assert.deepEqual(g.player.disabledFoods, { trout: true, perch: true });
  assert.deepEqual(g.player.combatPotionUse, { combat: false, raid: false }); // (the solo switch is left alone)
  assert.equal(g.player.equipmentLoadouts.magic_1.head, 'cloth_hat');
  // the lobby: created for the dungeon, closed, four clones, all five on the loadout, started
  const lob = g.sent.slice(g.types().indexOf('raid_create_lobby'));
  assert.deepEqual(lob[0], ['raid_create_lobby', { difficulty: 'feeble' }]);
  assert.deepEqual(lob[1], ['raid_set_open', { visibility: 'closed', open: false }]);
  assert.equal(g.types().filter(t => t === 'raid_add_clone').length, 4);
  assert.deepEqual(g.sent.find(x => x[0] === 'raid_set_loadout'), ['raid_set_loadout', { loadoutStyle: 'magic_1' }]);
  assert.deepEqual(g.sent.filter(x => x[0] === 'raid_set_clone_loadout').map(x => x[1].slotId), ['clone:1', 'clone:2', 'clone:3', 'clone:4']);
  assert.equal(g.types().filter(t => t === 'raid_start').length, 1);
  assert.equal(g.lobby().status, 'in-raid');
  // a wipe short of the XP: the next run starts at once from the same lobby
  await sleep(20);
  g.wipe(120);
  await sleep(10);
  assert.equal(g.types().filter(t => t === 'raid_start').length, 2);
  assert.equal(g.types().filter(t => t === 'raid_create_lobby').length, 1);
  assert.equal(r.isActive(), true);
  // the wipe that reaches the XP (100 + 120 + 190 ≥ 400): leave, and put the gear, the food and the potions back
  await sleep(20);
  g.wipe(190);
  await sleep(40);
  assert.equal(r.isActive(), false);
  assert.equal(done, 1);
  assert.equal(g.types().filter(t => t === 'raid_start').length, 2);
  const post = g.sent.slice(g.types().lastIndexOf('raid_leave'));
  assert.deepEqual(post, [
    ['raid_leave', {}],
    ['unequip_item', { loadoutStyle: 'magic_1', slot: 'head' }],
    ['equip_item', { loadoutStyle: 'magic_1', slot: 'body', itemId: 'robe' }],
    ['set_food_eligibility', { itemId: 'perch', enabled: true }],
    ['set_combat_potion_use', { raid: true }],
  ]);
  assert.deepEqual(g.player.disabledFoods, { trout: true });
  assert.equal(g.player.combatPotionUse.raid, true);
  assert.deepEqual(g.player.equipmentLoadouts.magic_1, { mainhand: 'oak_wand', ammo: 'air_missile', head: null, body: 'robe' });
  // what was seen: two runs, both wipes, their Delve XP and the plan's rate next to the measured one
  const s = r.stats();
  assert.equal(s.runs, 2); assert.equal(s.wipes, 2); assert.equal(s.xp, 310); assert.equal(s.planned, 3000);
  assert.ok(s.seconds > 0 && s.xpPerHour > 0);
});

test('a set that fires: a run starts only with an average run\'s ammunition in the bank, and the session ends when it runs short', async () => {
  const g = game(); // (900 air missiles held)
  const ammo = { id: 'air_missile', made: false, perRun: 120.4 };
  const { r, snap } = runner(g, [entry({ id: 'delve:feeble:ammo:air_missile', ammo: { ...ammo, perRun: 900.5 } })]);
  assert.match(r.want().blocked, /about 901 air_missile and you hold 900/);
  snap.raids = [entry({ id: 'delve:feeble:ammo:air_missile:make', ammo: { ...ammo, made: true, perRun: 2000 } })];
  assert.match(r.want().blocked, /craft more first/);
  snap.raids = [entry({ id: 'delve:feeble:ammo:air_missile', ammo })];
  assert.equal(r.want().blocked, undefined);
  await r.start(r.want());
  assert.equal(r.isActive(), true);
  g.player.bank.find(b => b.itemId === 'air_missile').qty = 100; // (the run used them up)
  g.wipe(10);
  await sleep(40);
  assert.equal(r.isActive(), false);
  assert.equal(g.types().filter(t => t === 'raid_start').length, 1);
  assert.match(r.want().blocked, /about 121 air_missile and you hold 100/);
});

test('the solve drops the dungeon, or plans another gear set: the session ends after the run in progress', async () => {
  const g = game();
  const { r, snap } = runner(g, [entry()]);
  await r.start(r.want());
  snap.raids = [entry({ set: { ...SET, head: null } })]; // (a new best set)
  g.wipe(10);
  await sleep(40);
  assert.equal(r.isActive(), false);
  assert.equal(g.types().filter(t => t === 'raid_start').length, 1);
  assert.equal(g.types().includes('raid_leave'), true);
});

test('stop: when this run ends, or now; a set that is not owned does not start', async () => {
  const g = game();
  const { r } = runner(g, [entry()]);
  await r.start(r.want());
  r.stop(false);
  assert.equal(r.isActive(), true);
  g.wipe(10);
  await sleep(40);
  assert.equal(r.isActive(), false);
  // now: leaves mid-run
  const g2 = game();
  const b = runner(g2, [entry()]);
  await b.r.start(b.r.want());
  b.r.stop(true);
  await sleep(40);
  assert.equal(b.r.isActive(), false);
  assert.equal(g2.lobby(), null);
  assert.equal(g2.player.combatPotionUse.raid, true);
  // blocked: nothing is sent
  const g3 = game();
  const c = runner(g3, [entry({ set: { ...SET, neck: 'amulet' } })]);
  await c.r.start(c.r.want());
  assert.equal(c.r.isActive(), false);
  assert.deepEqual(g3.sent, []);
});

test('the game starts the next run on its own (as the Fortress does): no raid_start is sent for it', async () => {
  const g = game();
  const { r } = runner(g, [entry()]);
  await r.start(r.want());
  g.restart(10);
  await sleep(40);
  assert.equal(r.isActive(), true);
  assert.equal(g.types().filter(t => t === 'raid_start').length, 1);
  assert.equal(r.stats().runs, 1);
  // and a wipe with no lobby state after it: the runner asks for the state, then for the run
  g.quietWipe(10);
  await sleep(80);
  assert.equal(g.types().filter(t => t === 'raid_start').length, 2);
  assert.equal(g.lobby().status, 'in-raid');
});

test('the lobby is gone (the game dropped it): the party is set up again and the runs go on', async () => {
  const g = game();
  const { r } = runner(g, [entry()]);
  await r.start(r.want());
  g.drop();
  await sleep(60);
  assert.equal(r.isActive(), true);
  assert.equal(g.types().filter(t => t === 'raid_create_lobby').length, 2);
  assert.equal(g.lobby().status, 'in-raid');
  assert.equal(g.lobby().members.length, 5);
  // the food, the potions and the gear were not sent twice
  assert.equal(g.types().filter(t => t === 'set_food_eligibility').length, 1);
  assert.equal(g.types().filter(t => t === 'equip_item').length, 1);
});

test('the game does not start the next run from the same lobby: a new lobby for every run from then on', async () => {
  const g = game();
  const { r } = runner(g, [entry()]);
  await r.start(r.want());
  g.once = true; // a lobby starts one run only
  g.wipe(10);
  await sleep(400); // (the wait for the run, then the new lobby)
  assert.equal(r.isActive(), true);
  assert.equal(g.types().filter(t => t === 'raid_create_lobby').length, 2);
  assert.equal(g.lobby().status, 'in-raid');
  assert.match(r.log().join('\n'), /a new lobby for every run from now on/);
  // the next wipe: no raid_start is tried on the old lobby, the new one comes at once
  const starts = g.types().filter(t => t === 'raid_start').length;
  g.wipe(10);
  await sleep(120);
  assert.equal(g.types().filter(t => t === 'raid_create_lobby').length, 3);
  assert.equal(g.types().filter(t => t === 'raid_start').length, starts + 1);
  assert.equal(r.stats().runs, 2);
  // the food, the potions and the gear were set once
  assert.equal(g.types().filter(t => t === 'set_food_eligibility').length, 1);
});

test('the game refuses the next run with its own message: the new lobby comes without the wait', async () => {
  const g = game();
  const { r } = runner(g, [entry()], { watchdogMs: 60000 });
  await r.start(r.want());
  g.once = 'error';
  g.wipe(10);
  await sleep(150);
  assert.equal(g.types().filter(t => t === 'raid_create_lobby').length, 2);
  assert.equal(g.lobby().status, 'in-raid');
  assert.match(r.log().join('\n'), /No next run from the same lobby \(Lobby already used\)/);
});

test('the game starts no run at all any more: the session ends and everything is put back', async () => {
  const g = game();
  const { r } = runner(g, [entry()]);
  await r.start(r.want());
  g.deaf = true; // raid_start is no longer answered
  g.wipe(10);
  await sleep(700);
  assert.equal(r.isActive(), false);
  assert.equal(g.player.combatPotionUse.raid, true);
  assert.deepEqual(g.player.disabledFoods, { trout: true });
  assert.match(r.log()[0], /could not set the party up again: The game did not start the run/);
});

// --- automatic mode and the Plan tab ---------------------------------------------------------------------------------
import { createAutoMode } from '../src/app/autoMode.js';
import { dungeonHtml } from '../src/ui/panel.js';

function autoWith(dungeon, cfg) {
  const win = { setInterval: () => 1, clearInterval: () => {} };
  const planner = { isRunning: () => false, filledSlots: () => [], buildPlan: () => ({ same: true }), execute: async () => {} };
  const levers = { isBusy: () => true, suggest: () => null };
  return createAutoMode({ win, conn: { state: { initialized: true }, onMessage: () => {} }, cfg, planner, levers, dungeon, getModel: async () => ({ slotSig: () => '' }), status: () => {} });
}

test('automatic mode: starts the planned runs after its update, waits while they run, and not when switched off or blocked', async () => {
  const calls = [];
  let active = false, w = { entry: { raidId: 'feeble', untilXp: 400 }, lo: { lid: 'magic_1', changes: [] } };
  const dungeon = { isActive: () => active, want: () => w, start: async x => { calls.push(x); active = true; } };
  const cfg = { autoRun: true, mode: 'value', locks: {} };
  const auto = autoWith(dungeon, cfg);
  await sleep(30); // (sync() ran the first tick)
  assert.equal(calls.length, 1);
  assert.equal(calls[0], w);
  assert.match(auto.log().join('\n'), /Dungeon runs: feeble, to 400 Delve XP/);
  // while the session is on, a tick does nothing
  await auto.tick();
  assert.equal(calls.length, 1);
  // ended, but blocked, or switched off: not started
  active = false; w = { entry: w.entry, blocked: 'its gear set needs amulet' };
  await auto.tick();
  assert.equal(calls.length, 1);
  w = { entry: w.entry, lo: { lid: 'magic_1', changes: [] } }; cfg.autoDungeon = false;
  await auto.tick();
  assert.equal(calls.length, 1);
  cfg.autoDungeon = true;
  await auto.tick();
  assert.equal(calls.length, 2);
});

test('dungeonHtml: the plan\'s runs, the runner\'s state and its figures in plain words', () => {
  assert.equal(dungeonHtml({}), '');
  const raids = [entry({ hours: 1.2, untilXp: 4100 })];
  const lo = { lid: 'magic_1', changes: [{ slot: 'head', from: null, to: 'cloth_hat' }] };
  const idle = dungeonHtml({ raids, want: { entry: raids[0], lo }, auto: true, autoOn: false });
  assert.match(idle, /about 1\.2 hours of the feeble dungeon, to 4,100 Delve XP: about 43 runs with four clones at 3,000 Delve XP an hour, every one a wipe/);
  assert.match(idle, /on magic_1 \(1 piece to change\)/);
  assert.doesNotMatch(idle, /fire your/);
  assert.match(dungeonHtml({ raids: [entry({ ammo: { id: 'air_missile', made: true, perRun: 108.2 } })] }), /a wipe pays the XP of your hits and costs nothing\)\. The five fire your air missile, about 109 a run \(made as it goes\)\./);
  assert.match(idle, /data-k="autoDungeon" checked/);
  assert.match(idle, /automatic mode is off/);
  assert.match(idle, /dg-start/);
  const blocked = dungeonHtml({ raids, want: { entry: raids[0], blocked: 'its gear set needs amulet, which you do not hold yet' }, auto: true, autoOn: true });
  assert.match(blocked, /Waiting:<\/b> its gear set needs amulet/);
  assert.doesNotMatch(blocked, /dg-start|dg-retry/);
  assert.match(dungeonHtml({ raids, want: { entry: raids[0], blocked: 'the last try failed (x); trying again at 3:00' }, auto: true }), /dg-retry/);
  const on = dungeonHtml({ raids, on: true, stats: { lid: 'magic_1', runs: 3, wipes: 3, finished: 0, xp: 290, xpPerHour: 3450, planned: 3000, gap: 0.6 } });
  assert.match(on, /Running<\/b> on magic_1: 3 runs done, 290 Delve XP, 3,450 an hour against the plan's 3,000/);
  assert.match(on, /dg-stop"/); assert.match(on, /dg-stopnow/);
  assert.doesNotMatch(on, /dg-start/);
  const after = dungeonHtml({ raids: [], stats: { lid: 'magic_1', runs: 3, wipes: 2, finished: 1, xp: 290, xpPerHour: 3450, planned: 3000, gap: 0.6 }, auto: true, autoOn: true });
  assert.match(after, /Last session: 3 runs \(2 wiped, 1 finished\), 290 Delve XP, 3,450 an hour against the plan's 3,000; 0\.6 s between two runs/);
});

test('a failed session is not tried again at once: want() says why and when, until retry()', async () => {
  const g = game();
  const { r } = runner(g, [entry()]);
  await r.start(r.want());
  g.deaf = true;
  g.wipe(10);
  await sleep(700);
  assert.equal(r.isActive(), false);
  assert.match(r.want().blocked, /the last try failed \(could not set the party up again: The game did not start the run\.\); trying again at /);
  r.retry();
  assert.ok(r.want().lo);
});

test('the game\'s Raids window is closed at every run\'s start, and only when it is the tab that shows', async () => {
  const g = game();
  let closes = 0;
  const { r } = runner(g, [entry()], { ui: { closeRaidMenu: () => { closes++; } } });
  await r.start(r.want());
  assert.equal(closes, 1); // run 1
  g.wipe(120);
  await sleep(30);
  assert.equal(closes, 2); // run 2, from the same lobby (the game reopened its window at the wipe)
  g.wipe(200); // the XP is reached: no third run, nothing more to close
  await sleep(30);
  assert.equal(r.isActive(), false);
  assert.equal(closes, 2);

  // the page's part: the × of the window that shows the Raids tab
  let clicks = 0;
  const page = (active, display) => {
    const win = { style: { display }, querySelector: s => (s === '.modal-close' ? { click: () => { clicks++; } } : null) };
    const tab = { classList: { contains: c => c === 'active' && active }, closest: s => (s === '.modal-overlay' ? win : null) };
    return { getElementById: id => (id === 'tab-raid' ? tab : null) };
  };
  assert.equal(closeRaidMenu(page(true, 'flex')), true);
  assert.equal(clicks, 1);
  assert.equal(closeRaidMenu(page(false, 'flex')), false); // the bank or another tab is the player's window
  assert.equal(closeRaidMenu(page(true, 'none')), false);  // already closed
  assert.equal(closeRaidMenu({ getElementById: () => null }), false);
  assert.equal(clicks, 1);
});
