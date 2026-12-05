// Watches the game's own WebSocket (read-only) and sends the game's normal requests (write).
// Must be installed before the game opens its socket, hence @run-at document-start.

const SKIP_SAMPLE = /chat|friend|clan|peer|player_(moved|state|joined|left|gone|appearance)|players_initial|other_|pvp|whisper|mod_|population|online|rich_presence/i;

export function createConnection(win) {
  const state = {
    ws: null, initialized: false, clientBuild: null,
    currentTask: null, slayTask: null, taskQueue: null, quests: null, scrolls: {},
    customState: null, version: 0,
  };
  const listeners = new Set();
  const waiters = new Set();
  const samples = {}; // latest example of each message type (debug / export)

  function emit(type) {
    state.version++;
    for (const w of [...waiters]) { try { if (w.test()) { waiters.delete(w); w.resolve(); } } catch (e) { /* ignore */ } }
    for (const fn of listeners) { try { fn(type); } catch (e) { console.warn('[Planner]', e); } }
  }

  function handle(type, d) {
    d = d || {};
    switch (type) {
      case 'game_init':
        state.currentTask = d.currentTask || null; state.taskQueue = d.taskQueue || null; state.slayTask = d.slayTask || null;
        state.quests = d.quests || { active: {}, completed: [] }; state.scrolls = d.scrolls || {};
        state.clientBuild = d.clientBuild || null; state.initialized = true; break;
      case 'state_update':
        if (d.currentTask !== undefined) state.currentTask = d.currentTask;
        if (d.currentTaskProgress !== undefined && state.currentTask) state.currentTask.progress = d.currentTaskProgress;
        if (d.taskQueue !== undefined) state.taskQueue = d.taskQueue;
        if (d.quests) state.quests = d.quests;
        if (d.scrolls) state.scrolls = d.scrolls;
        break;
      case 'queue_update':
        state.currentTask = d.currentTask;
        if (d.taskQueue) state.taskQueue = d.taskQueue;
        if (d.slayActive !== undefined) { state.slayTask = state.slayTask || {}; state.slayTask.active = d.slayActive; }
        break;
      case 'slay_state': state.slayTask = d; break;
      case 'quest_begun': if (state.quests) state.quests.active[d.questId] = { currentStep: 0, status: 'active' }; break;
      case 'quest_step_complete': if (state.quests && state.quests.active[d.questId]) state.quests.active[d.questId].currentStep = d.stepIndex + 1; break;
      case 'quest_reward_claimed': if (state.quests) delete state.quests.active[d.questId]; break;
      case 'scroll_drop': case 'scroll_update': state.scrolls[d.scrollId] = d.scrollData; break;
      case 'scroll_complete': delete state.scrolls[d.scrollId]; break;
      case 'custom_state': state.customState = d; break;
      default: return;
    }
    emit(type);
  }

  function remember(type, data) {
    if (SKIP_SAMPLE.test(type)) return;
    if (type === 'game_init') { samples[type] = data; return; }
    try { const s = JSON.stringify(data); if (s && s.length <= 60000) samples[type] = data; } catch (e) { /* ignore */ }
  }

  function onPacket(m) {
    if (!m || !m.type) return;
    if (m.type === 'batch') { for (const x of m.data || []) onPacket(x); return; }
    try { remember(m.type, m.data); } catch (e) { /* ignore */ }
    handle(m.type, m.data);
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
    state, samples, send, waitFor, refreshCustomState,
    onChange: fn => { listeners.add(fn); return () => listeners.delete(fn); },
    _handle: handle,
  };
}
