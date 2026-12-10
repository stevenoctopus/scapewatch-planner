// Watches the game's own WebSocket (read-only) and sends the game's normal requests (write).
// Must be installed before the game opens its socket, hence @run-at document-start.

const PLAYER_FIELDS = ['skills', 'bank', 'inventory', 'unlocks', 'pets', 'capes', 'raidTrees', 'collections', 'collectionsCount', 'collectionsTotal',
  'equipmentLoadouts', 'equippedLoadout', 'activePotions', 'autoEatSettings', 'disabledFoods', 'combatPotionUse', 'relicToggles', 'priorityToolOrder',
  'rerollCredits', 'stats', 'autoLoadouts', 'autoLoadoutEnabled', 'spiritPoints', 'quests', 'queueLane', 'queueMaster', 'queueSlots', 'dropCounts', 'position', 'currentNodeId', 'maxSpirit', 'maxHP', 'activePet', 'pets', 'luckyStampDay', 'bountySealDay', 'mastersWritDay', 'queueInsertAt', 'barterPanel', 'barterRerollCredits', 'chestRolls', 'raidLoadout', 'skipLocked'];

const SKIP_SAMPLE = /chat|friend|clan|peer|player_(moved|state|joined|left|gone|appearance)|players_initial|other_|pvp|whisper|mod_|population|online|rich_presence/i;

export function createConnection(win) {
  const state = {
    ws: null, initialized: false, clientBuild: null,
    currentTask: null, slayTask: null, taskQueue: null, quests: null, scrolls: {},
    customState: null, version: 0,
    player: {}, // levels, unlocks, pets, capes, trees, collection counts, bank, inventory
  };
  const rawListeners = new Set();
  const listeners = new Set();
  const waiters = new Set();
  const samples = {}; // latest example of each message type (debug / export)
  // every message since the login that carried the collection log's count: each names an entry won after the login
  // message was sent (that message keeps the login's count), so an export can say which entries those are
  const logMessages = [];

  function emit(type) {
    state.version++;
    for (const w of [...waiters]) { try { if (w.test()) { waiters.delete(w); w.resolve(); } } catch (e) { /* ignore */ } }
    for (const fn of listeners) { try { fn(type); } catch (e) { console.warn('[Planner]', e); } }
  }

  function applyPlayerDelta(d) {
    const p = state.player;
    if (d.skills) p.skills = d.skills;
    if (d.skillsDelta) {
      p.skills = p.skills || {};
      for (const k in d.skillsDelta) {
        const cur = p.skills[k] || (p.skills[k] = { xp: 0, level: 1 });
        if (d.skillsDelta[k].xp !== undefined) cur.xp = d.skillsDelta[k].xp;
        if (d.skillsDelta[k].level !== undefined) cur.level = d.skillsDelta[k].level;
      }
    }
    for (const k of ['unlocks', 'collections', 'collectionsCount', 'collectionsTotal', 'inventory', 'pets', 'capes', 'raidTrees', 'activePotions']) if (d[k] !== undefined) p[k] = d[k];
    if (d.inventoryDelta && p.inventory) for (const i in d.inventoryDelta) p.inventory[parseInt(i, 10)] = d.inventoryDelta[i];
  }

  function handle(type, d) {
    d = d || {};
    // Any reply carrying the talent trees (allocate/refund answers, whatever their type) keeps our copy current.
    // Only a real tree payload (delve and/or fortify) counts; trees present replace ours, the others are kept.
    const rt = d.raidTrees;
    const treesSeen = !!(rt && typeof rt === 'object' && (rt.delve || rt.fortify));
    if (treesSeen) {
      const cur = state.player.raidTrees || {};
      state.player.raidTrees = { ...cur, ...(rt.delve ? { delve: rt.delve } : {}), ...(rt.fortify ? { fortify: rt.fortify } : {}) };
    }
    switch (type) {
      case 'game_init':
        state.currentTask = d.currentTask || null; state.taskQueue = d.taskQueue || null; state.slayTask = d.slayTask || null;
        state.quests = d.quests || { active: {}, completed: [] }; state.scrolls = d.scrolls || {};
        state.clientBuild = d.clientBuild || null; state.initialized = true;
        for (const k of PLAYER_FIELDS) if (d[k] !== undefined && k !== 'raidTrees') state.player[k] = d[k];
        break;
      case 'state_update':
        if (d.currentTask !== undefined) state.currentTask = d.currentTask;
        if (d.currentTaskProgress !== undefined && state.currentTask) state.currentTask.progress = d.currentTaskProgress;
        if (d.taskQueue !== undefined) state.taskQueue = d.taskQueue;
        if (d.quests) state.quests = d.quests;
        if (d.scrolls) state.scrolls = d.scrolls;
        applyPlayerDelta(d);
        break;
      case 'queue_update':
        state.currentTask = d.currentTask;
        if (d.taskQueue) state.taskQueue = d.taskQueue;
        if (d.slayActive !== undefined) { state.slayTask = state.slayTask || {}; state.slayTask.active = d.slayActive; }
        break;
      case 'slay_state': state.slayTask = d; break;
      case 'quest_begun': if (state.quests) state.quests.active[d.questId] = { currentStep: 0, status: 'active' }; break;
      case 'quest_step_complete': if (state.quests && state.quests.active[d.questId]) state.quests.active[d.questId].currentStep = d.stepIndex + 1; break;
      case 'quest_reward_claimed':
        // as the game does: out of the active list and into the completed one (else it looks startable again)
        if (state.quests) {
          delete state.quests.active[d.questId];
          if (!Array.isArray(state.quests.completed)) state.quests.completed = [];
          if (!state.quests.completed.includes(d.questId)) state.quests.completed.push(d.questId);
          if (d.rerollCredits && state.player) state.player.rerollCredits = (state.player.rerollCredits || 0) + d.rerollCredits;
        }
        break;
      case 'scroll_drop': case 'scroll_update': state.scrolls[d.scrollId] = d.scrollData; break;
      case 'scroll_complete': delete state.scrolls[d.scrollId]; break;
      case 'custom_state': state.customState = d; break;
      case 'bank_update':
        if (d.bank) state.player.bank = d.bank;
        if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
        break;
      case 'crystal_result':
      case 'combat_potion_expired':
      case 'drink_result':
      case 'potion_expired':
        if (d.activePotions) state.player.activePotions = d.activePotions;
        break;
      case 'finish_result':
      case 'finish_all_result':
        if (d.bank) state.player.bank = d.bank;
        if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
        break;
      case 'craft_result':
        if (d.bank) state.player.bank = d.bank;
        if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
        if (d.inventory) state.player.inventory = d.inventory;
        break;
      case 'diary_init': {
        const by = {};
        for (const x of (d && d.diaries) || []) by[x.bankId] = { tier: x.tier || 0, completed: x.completed, total: x.total, steps: x.steps || [], done: new Set(x.completedKeys || []) };
        state.diary = by;
        break;
      }
      case 'diary_step':
        if (state.diary && d.bankId && state.diary[d.bankId]) { const b = state.diary[d.bankId]; if (d.key) b.done.add(d.key); if (typeof d.tier === 'number') b.tier = d.tier; if (typeof d.completed === 'number') b.completed = d.completed; }
        break;
      case 'barter_panel_update':
      case 'barter_result':
        if (d.barterPanel) state.player.barterPanel = d.barterPanel;
        else if (d.slots) state.player.barterPanel = d;
        if (d.bank) state.player.bank = d.bank;
        if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
        if (d.barterRerollCredits !== undefined) state.player.barterRerollCredits = d.barterRerollCredits;
        break;
      case 'credit_update':
        if (d.rerollCredits !== undefined) state.player.rerollCredits = d.rerollCredits;
        if (d.barterRerollCredits !== undefined) state.player.barterRerollCredits = d.barterRerollCredits;
        break;
      case 'unlocks_update':
        if (d.unlocks) state.player.unlocks = d.unlocks;
        break;
      case 'collection_unlocked':
        if (d.count !== undefined) state.player.collectionsCount = d.count;
        if (d.total !== undefined) state.player.collectionsTotal = d.total;
        if (d.taskId && d.slotKey) {
          const c = state.player.collections || (state.player.collections = {});
          (c[d.taskId] || (c[d.taskId] = {}))[d.slotKey] = true;
        }
        break;
      default: if (!treesSeen) return;
    }
    emit(type);
  }

  function remember(type, data) {
    if (SKIP_SAMPLE.test(type)) return;
    if (type === 'game_init') { samples[type] = data; logMessages.length = 0; return; }
    try {
      const s = JSON.stringify(data);
      if (!s || s.length > 60000) return;
      samples[type] = data;
      if (data && typeof data.count === 'number' && typeof data.total === 'number') logMessages.push({ type, t: Date.now(), data });
    } catch (e) { /* ignore */ }
  }

  function onPacket(m) {
    if (!m || !m.type) return;
    if (m.type === 'batch') { for (const x of m.data || []) onPacket(x); return; }
    try { remember(m.type, m.data); } catch (e) { /* ignore */ }
    handle(m.type, m.data);
    for (const fn of rawListeners) { try { fn(m.type, m.data || {}); } catch (e) { console.warn('[Planner]', e); } }
  }

  const NativeWS = win.WebSocket;
  class HookedWS extends NativeWS {
    constructor(url, protocols) {
      super(url, protocols);
      try {
        if (String(url).indexOf(win.location.host) !== -1) {
          state.ws = this;
          this.addEventListener('message', ev => {
            if (typeof ev.data !== 'string') return;
            let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
            try { onPacket(m); } catch (e) { console.warn('[Planner]', e); }
          });
        }
      } catch (e) { /* never break the game */ }
    }
  }
  win.WebSocket = HookedWS;

  function send(type, data) {
    if (!state.ws || state.ws.readyState !== NativeWS.OPEN) throw new Error('Not connected to the game server.');
    state.ws.send(JSON.stringify({ type, data }));
  }

  function waitFor(test, ms, message) {
    return new Promise((resolve, reject) => {
      if (test()) return resolve();
      const w = { test, resolve };
      waiters.add(w);
      setTimeout(() => { if (waiters.delete(w)) reject(new Error(message || 'The game did not confirm the change.')); }, ms);
    });
  }

  /** Ask the game for point settings / activity data (same request the weights screen sends). */
  async function refreshCustomState(ms = 4000) {
    const before = state.customState;
    send('get_custom_state', {});
    await waitFor(() => state.customState && state.customState !== before, ms, 'The game did not send point settings.');
    return state.customState;
  }

  return {
    state, samples, logMessages, send, waitFor, refreshCustomState,
    /** Tell listeners the state was changed locally (e.g. an optimistic edit). */
    notify: () => emit('local'),
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    /** Every game message (after the planner's own state is updated). fn(type, data) */
    onMessage: fn => { rawListeners.add(fn); return () => rawListeners.delete(fn); },
    _handle: handle,
  };
}
