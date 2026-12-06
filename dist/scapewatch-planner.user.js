// ==UserScript==
// @name         Scapewatch Planner
// @namespace    scapewatch-planner
// @version      0.35.0
// @description  Route optimizer and progress planner for Scapewatch: Idle MMO (Tampermonkey userscript).
// @match        https://play.scapewatch.com/*
// @run-at       document-start
// @grant        none
// @homepageURL  https://github.com/stevenoctopus/scapewatch-planner
// @updateURL    https://raw.githubusercontent.com/stevenoctopus/scapewatch-planner/main/dist/scapewatch-planner.meta.js
// @downloadURL  https://raw.githubusercontent.com/stevenoctopus/scapewatch-planner/main/dist/scapewatch-planner.user.js
// ==/UserScript==

(() => {
  // src/game/connection.js
  var PLAYER_FIELDS = [
    "skills",
    "bank",
    "inventory",
    "unlocks",
    "pets",
    "capes",
    "raidTrees",
    "collections",
    "collectionsCount",
    "collectionsTotal",
    "equipmentLoadouts",
    "equippedLoadout",
    "activePotions",
    "autoEatSettings",
    "disabledFoods",
    "combatPotionUse",
    "relicToggles",
    "priorityToolOrder",
    "rerollCredits",
    "stats",
    "autoLoadouts",
    "autoLoadoutEnabled",
    "spiritPoints",
    "quests",
    "queueLane",
    "queueMaster",
    "queueSlots",
    "dropCounts",
    "position",
    "currentNodeId",
    "maxSpirit",
    "maxHP",
    "activePet",
    "pets",
    "luckyStampDay",
    "bountySealDay",
    "mastersWritDay",
    "queueInsertAt",
    "barterPanel",
    "barterRerollCredits",
    "chestRolls",
    "raidLoadout",
    "skipLocked"
  ];
  var SKIP_SAMPLE = /chat|friend|clan|peer|player_(moved|state|joined|left|gone|appearance)|players_initial|other_|pvp|whisper|mod_|population|online|rich_presence/i;
  function createConnection(win) {
    const state = {
      ws: null,
      initialized: false,
      clientBuild: null,
      currentTask: null,
      slayTask: null,
      taskQueue: null,
      quests: null,
      scrolls: {},
      customState: null,
      version: 0,
      player: {}
      // levels, unlocks, pets, capes, trees, collection counts, bank, inventory
    };
    const rawListeners = /* @__PURE__ */ new Set();
    const listeners = /* @__PURE__ */ new Set();
    const waiters = /* @__PURE__ */ new Set();
    const samples = {};
    function emit(type) {
      state.version++;
      for (const w of [...waiters]) {
        try {
          if (w.test()) {
            waiters.delete(w);
            w.resolve();
          }
        } catch (e) {
        }
      }
      for (const fn of listeners) {
        try {
          fn(type);
        } catch (e) {
          console.warn("[Planner]", e);
        }
      }
    }
    function applyPlayerDelta(d) {
      const p = state.player;
      if (d.skills) p.skills = d.skills;
      if (d.skillsDelta) {
        p.skills = p.skills || {};
        for (const k in d.skillsDelta) {
          const cur = p.skills[k] || (p.skills[k] = { xp: 0, level: 1 });
          if (d.skillsDelta[k].xp !== void 0) cur.xp = d.skillsDelta[k].xp;
          if (d.skillsDelta[k].level !== void 0) cur.level = d.skillsDelta[k].level;
        }
      }
      for (const k of ["unlocks", "collections", "collectionsCount", "collectionsTotal", "inventory", "pets", "capes", "raidTrees", "activePotions"]) if (d[k] !== void 0) p[k] = d[k];
      if (d.inventoryDelta && p.inventory) for (const i in d.inventoryDelta) p.inventory[parseInt(i, 10)] = d.inventoryDelta[i];
    }
    function handle(type, d) {
      d = d || {};
      switch (type) {
        case "game_init":
          state.currentTask = d.currentTask || null;
          state.taskQueue = d.taskQueue || null;
          state.slayTask = d.slayTask || null;
          state.quests = d.quests || { active: {}, completed: [] };
          state.scrolls = d.scrolls || {};
          state.clientBuild = d.clientBuild || null;
          state.initialized = true;
          for (const k of PLAYER_FIELDS) if (d[k] !== void 0) state.player[k] = d[k];
          break;
        case "state_update":
          if (d.currentTask !== void 0) state.currentTask = d.currentTask;
          if (d.currentTaskProgress !== void 0 && state.currentTask) state.currentTask.progress = d.currentTaskProgress;
          if (d.taskQueue !== void 0) state.taskQueue = d.taskQueue;
          if (d.quests) state.quests = d.quests;
          if (d.scrolls) state.scrolls = d.scrolls;
          applyPlayerDelta(d);
          break;
        case "queue_update":
          state.currentTask = d.currentTask;
          if (d.taskQueue) state.taskQueue = d.taskQueue;
          if (d.slayActive !== void 0) {
            state.slayTask = state.slayTask || {};
            state.slayTask.active = d.slayActive;
          }
          break;
        case "slay_state":
          state.slayTask = d;
          break;
        case "quest_begun":
          if (state.quests) state.quests.active[d.questId] = { currentStep: 0, status: "active" };
          break;
        case "quest_step_complete":
          if (state.quests && state.quests.active[d.questId]) state.quests.active[d.questId].currentStep = d.stepIndex + 1;
          break;
        case "quest_reward_claimed":
          if (state.quests) delete state.quests.active[d.questId];
          break;
        case "scroll_drop":
        case "scroll_update":
          state.scrolls[d.scrollId] = d.scrollData;
          break;
        case "scroll_complete":
          delete state.scrolls[d.scrollId];
          break;
        case "custom_state":
          state.customState = d;
          break;
        case "bank_update":
          if (d.bank) state.player.bank = d.bank;
          if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
          break;
        case "crystal_result":
        case "combat_potion_expired":
        case "drink_result":
        case "potion_expired":
          if (d.activePotions) state.player.activePotions = d.activePotions;
          break;
        case "finish_result":
        case "finish_all_result":
          if (d.bank) state.player.bank = d.bank;
          if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
          break;
        case "craft_result":
          if (d.bank) state.player.bank = d.bank;
          if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
          if (d.inventory) state.player.inventory = d.inventory;
          break;
        case "diary_init": {
          const by = {};
          for (const x of d && d.diaries || []) by[x.bankId] = { tier: x.tier || 0, completed: x.completed, total: x.total, steps: x.steps || [], done: new Set(x.completedKeys || []) };
          state.diary = by;
          break;
        }
        case "diary_step":
          if (state.diary && d.bankId && state.diary[d.bankId]) {
            const b = state.diary[d.bankId];
            if (d.key) b.done.add(d.key);
            if (typeof d.tier === "number") b.tier = d.tier;
            if (typeof d.completed === "number") b.completed = d.completed;
          }
          break;
        case "barter_panel_update":
        case "barter_result":
          if (d.barterPanel) state.player.barterPanel = d.barterPanel;
          else if (d.slots) state.player.barterPanel = d;
          if (d.bank) state.player.bank = d.bank;
          if (d.bankDelta && state.player.bank) for (const i in d.bankDelta) state.player.bank[parseInt(i, 10)] = d.bankDelta[i];
          if (d.barterRerollCredits !== void 0) state.player.barterRerollCredits = d.barterRerollCredits;
          break;
        case "credit_update":
          if (d.rerollCredits !== void 0) state.player.rerollCredits = d.rerollCredits;
          if (d.barterRerollCredits !== void 0) state.player.barterRerollCredits = d.barterRerollCredits;
          break;
        case "unlocks_update":
          if (d.unlocks) state.player.unlocks = d.unlocks;
          break;
        case "collection_unlocked":
          if (d.count !== void 0) state.player.collectionsCount = d.count;
          if (d.total !== void 0) state.player.collectionsTotal = d.total;
          if (d.taskId && d.slotKey) {
            const c = state.player.collections || (state.player.collections = {});
            (c[d.taskId] || (c[d.taskId] = {}))[d.slotKey] = true;
          }
          break;
        default:
          return;
      }
      emit(type);
    }
    function remember(type, data) {
      if (SKIP_SAMPLE.test(type)) return;
      if (type === "game_init") {
        samples[type] = data;
        return;
      }
      try {
        const s = JSON.stringify(data);
        if (s && s.length <= 6e4) samples[type] = data;
      } catch (e) {
      }
    }
    function onPacket(m) {
      if (!m || !m.type) return;
      if (m.type === "batch") {
        for (const x of m.data || []) onPacket(x);
        return;
      }
      try {
        remember(m.type, m.data);
      } catch (e) {
      }
      handle(m.type, m.data);
      for (const fn of rawListeners) {
        try {
          fn(m.type, m.data || {});
        } catch (e) {
          console.warn("[Planner]", e);
        }
      }
    }
    const NativeWS = win.WebSocket;
    class HookedWS extends NativeWS {
      constructor(url, protocols) {
        super(url, protocols);
        try {
          if (String(url).indexOf(win.location.host) !== -1) {
            state.ws = this;
            this.addEventListener("message", (ev) => {
              if (typeof ev.data !== "string") return;
              let m;
              try {
                m = JSON.parse(ev.data);
              } catch (e) {
                return;
              }
              try {
                onPacket(m);
              } catch (e) {
                console.warn("[Planner]", e);
              }
            });
          }
        } catch (e) {
        }
      }
    }
    win.WebSocket = HookedWS;
    function send(type, data) {
      if (!state.ws || state.ws.readyState !== NativeWS.OPEN) throw new Error("Not connected to the game server.");
      state.ws.send(JSON.stringify({ type, data }));
    }
    function waitFor(test, ms, message) {
      return new Promise((resolve, reject) => {
        if (test()) return resolve();
        const w = { test, resolve };
        waiters.add(w);
        setTimeout(() => {
          if (waiters.delete(w)) reject(new Error(message || "The game did not confirm the change."));
        }, ms);
      });
    }
    async function refreshCustomState(ms = 4e3) {
      const before = state.customState;
      send("get_custom_state", {});
      await waitFor(() => state.customState && state.customState !== before, ms, "The game did not send point settings.");
      return state.customState;
    }
    return {
      state,
      samples,
      send,
      waitFor,
      refreshCustomState,
      onChange: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
      /** Every game message (after the planner's own state is updated). fn(type, data) */
      onMessage: (fn) => {
        rawListeners.add(fn);
        return () => rawListeners.delete(fn);
      },
      _handle: handle
    };
  }

  // src/core/geo.js
  function createGeo(nodesList, pathsData) {
    const nodesById = {};
    for (const n of nodesList) nodesById[n.id] = n;
    const bankPaths = pathsData && pathsData.bankPaths || {};
    const cache = /* @__PURE__ */ new Map();
    function waypoints(fromId, toId) {
      const n = nodesById[fromId], i = nodesById[toId];
      if (!n || !i) return null;
      if (n.id === i.id) return [{ x: n.position.x, y: n.position.y }];
      const r = [];
      if (n.type !== "bank" && n.nearestBankPath) for (const p of n.nearestBankPath) r.push(p);
      else r.push(n.position);
      const a = n.type === "bank" ? n.id : n.nearestBankId;
      const b = i.type === "bank" ? i.id : i.nearestBankId;
      if (a !== b) {
        let u = bankPaths[a + ":" + b], rev = false;
        if (!u) {
          u = bankPaths[b + ":" + a];
          rev = true;
        }
        if (u) {
          if (rev) for (let m = u.length - 2; m >= 0; m--) r.push(u[m]);
          else for (let p = 1; p < u.length; p++) r.push(u[p]);
        }
      }
      if (i.type !== "bank" && i.nearestBankPath) for (let f = i.nearestBankPath.length - 2; f >= 0; f--) r.push(i.nearestBankPath[f]);
      return r;
    }
    function dist(a, b) {
      if (!a || !b || a === b) return 0;
      const k = a + "|" + b;
      let v = cache.get(k);
      if (v !== void 0) return v;
      const w = waypoints(a, b);
      v = 0;
      if (w) for (let s = 1; s < w.length; s++) v += Math.hypot(w[s].x - w[s - 1].x, w[s].y - w[s - 1].y);
      cache.set(k, v);
      return v;
    }
    function nearestBank(nodeId) {
      const n = nodesById[nodeId];
      return n && n.nearestBankId && n.nearestBankId !== nodeId ? n.nearestBankId : null;
    }
    const TELE_THRESHOLD = { 1: 15e3, 2: 12e3, 3: 1e4 };
    let teleTier = 0;
    const banks = nodesList.filter((n) => n.type === "bank").map((n) => n.id);
    const avgFromBanks = /* @__PURE__ */ new Map();
    function bankToNode(b) {
      const n = nodesById[b];
      if (!n) return 0;
      return n.type === "bank" ? 0 : n.nearestBankDistance != null ? n.nearestBankDistance : dist(n.nearestBankId, b);
    }
    function randomBankTo(b) {
      if (avgFromBanks.has(b)) return avgFromBanks.get(b);
      let s = 0;
      for (const k of banks) s += dist(k, b);
      const v = banks.length ? s / banks.length : 0;
      avgFromBanks.set(b, v);
      return v;
    }
    function travel(a, b) {
      const d = dist(a, b);
      if (!teleTier || d <= TELE_THRESHOLD[teleTier]) return d;
      if (teleTier === 3) return 0;
      if (teleTier === 2) return Math.min(d, bankToNode(b));
      return Math.min(d, randomBankTo(b));
    }
    function setTeleport(list) {
      teleTier = 0;
      const tierOf = { faulty_crystal: 1, stable_crystal: 2, perfect_crystal: 3 };
      for (const x of [].concat(list || [])) {
        if (!x) continue;
        const t = x.tier || tierOf[x.potionId] || tierOf[x.crystalId] || 0;
        const left = x.charges != null ? x.charges : x.attacksRemaining != null ? x.attacksRemaining : 1;
        if (left > 0) teleTier = Math.max(teleTier, t);
      }
      return teleTier;
    }
    return { nodesById, waypoints, dist, nearestBank, travel, setTeleport, teleportTier: () => teleTier };
  }

  // src/core/tasks.js
  function createTaskModel(geo2, encounters, questsData) {
    const encById = {};
    for (const e of encounters || []) encById[e.taskId] = e;
    const quests = questsData || [];
    function nodeOfOption(opt) {
      if (!opt || !opt.task) return null;
      if (opt.kind === "slay") {
        const e = encById[opt.task.taskId];
        return e && e.nodeId || null;
      }
      return opt.task.nodeId || null;
    }
    function optKey(opt) {
      const t = opt && opt.task || {};
      return (opt && opt.kind) + ":" + (t.taskId || t.activityId || "") + ":" + (t.nodeId || "");
    }
    function slotSig(slot) {
      return (slot && slot.options || []).map(optKey).join(",");
    }
    function questStepsFor(opt, questState) {
      const out = [];
      if (!questState || !questState.active) return out;
      const node = nodeOfOption(opt);
      const bank = node ? geo2.nearestBank(node) : null;
      const mobId = opt.kind === "slay" ? opt.task.taskId : null;
      for (const qid in questState.active) {
        const q = quests.find((x) => x.id === qid);
        if (!q) continue;
        const cur = questState.active[qid].currentStep || 0;
        for (let h = cur; h < q.steps.length; h++) {
          const m = q.steps[h];
          const visit = m.type === "visit" && node && (m.nodeId === node || m.nodeId === bank);
          const kill = m.type === "kill" && mobId && m.mobId === mobId;
          if (visit || kill) out.push({ questId: qid, questName: q.name || qid, step: h, total: q.steps.length, current: h === cur });
        }
      }
      return out;
    }
    function scrollStepsFor(opt, scrolls) {
      const out = [];
      const node = nodeOfOption(opt);
      if (!node || !scrolls) return out;
      const bank = geo2.nearestBank(node);
      for (const id in scrolls) {
        const sc = scrolls[id];
        const steps = sc && sc.steps || [];
        steps.forEach((st, h) => {
          if (!st.completed && (st.targetNodeId === node || st.targetNodeId === bank)) out.push({ scrollId: id, tier: sc.tier, step: h, total: steps.length });
        });
      }
      return out;
    }
    function chainsFor(questState, scrolls, useQuests, useScrolls) {
      const out = [];
      if (useQuests && questState && questState.active) {
        for (const qid in questState.active) {
          const q = quests.find((x) => x.id === qid);
          if (!q) continue;
          const cur = questState.active[qid].currentStep || 0;
          const steps = [];
          for (let h = cur; h < q.steps.length; h++) steps.push(h);
          if (steps.length) out.push({ kind: "quest", id: qid, label: q.name || qid, total: q.steps.length, steps });
        }
      }
      if (useScrolls && scrolls) {
        for (const id in scrolls) {
          const sc = scrolls[id];
          const steps = [];
          (sc && sc.steps || []).forEach((st, h) => {
            if (!st.completed) steps.push(h);
          });
          if (steps.length) out.push({ kind: "scroll", id, label: "T" + (sc.tier || 0) + " Treasure Scroll", total: (sc.steps || []).length, steps });
        }
      }
      return out;
    }
    return { encById, nodeOfOption, optKey, slotSig, questStepsFor, scrollStepsFor, chainsFor };
  }

  // src/core/routeOptimizer.js
  var EXACT_LIMIT = 13;
  function routeCost(cost, startNode, slots, order, pick) {
    let c = 0, prev = startNode;
    for (const s of order) {
      const a = slots[s].allowed.find((x) => x.optIndex === pick[s]);
      const nd = a ? a.node : null;
      c += cost(prev, nd) + (a && a.extra || 0);
      prev = nd;
    }
    return c;
  }
  function optimize(cost, startNode, slots, currentPick) {
    const n = slots.length;
    if (n === 0) return { cost: 0, order: [], pick: {} };
    const CHANGE_EPS = 1e-3;
    const optCost = (s, a) => (a.extra || 0) + (currentPick && currentPick[s] !== a.optIndex ? CHANGE_EPS : 0);
    const predMask = slots.map((s) => (s.preds || []).reduce((m, p) => m | 1 << p, 0));
    const pinAt = new Array(n).fill(-1);
    slots.forEach((s, i) => {
      if (s.pinnedAt != null) pinAt[s.pinnedAt] = i;
    });
    if (n > EXACT_LIMIT) return localSearch(cost, startNode, slots, currentPick, pinAt, predMask);
    const K = Math.max(...slots.map((s) => s.allowed.length));
    const size = (1 << n) * n * K;
    const dp = new Float64Array(size).fill(Infinity);
    const par = new Int32Array(size).fill(-1);
    const idx = (mask, s, k) => (mask * n + s) * K + k;
    const popc = (m) => {
      let c = 0;
      while (m) {
        m &= m - 1;
        c++;
      }
      return c;
    };
    const canPlace = (s, mask) => {
      const pos = popc(mask);
      if (pinAt[pos] !== -1 && pinAt[pos] !== s) return false;
      if (slots[s].pinnedAt != null && slots[s].pinnedAt !== pos) return false;
      return (predMask[s] & mask) === predMask[s];
    };
    for (let s = 0; s < n; s++) {
      if (!canPlace(s, 0)) continue;
      slots[s].allowed.forEach((a, k) => {
        dp[idx(1 << s, s, k)] = cost(startNode, a.node) + optCost(s, a);
      });
    }
    for (let mask = 1; mask < 1 << n; mask++) {
      for (let s = 0; s < n; s++) {
        if (!(mask & 1 << s)) continue;
        for (let k = 0; k < slots[s].allowed.length; k++) {
          const cur = dp[idx(mask, s, k)];
          if (cur === Infinity) continue;
          const from = slots[s].allowed[k].node;
          for (let t = 0; t < n; t++) {
            if (mask & 1 << t || !canPlace(t, mask)) continue;
            const nm = mask | 1 << t;
            slots[t].allowed.forEach((a, k2) => {
              const v = cur + cost(from, a.node) + optCost(t, a);
              const j = idx(nm, t, k2);
              if (v < dp[j]) {
                dp[j] = v;
                par[j] = idx(mask, s, k);
              }
            });
          }
        }
      }
    }
    const full = (1 << n) - 1;
    let best = Infinity, bj = -1;
    for (let s = 0; s < n; s++) for (let k = 0; k < slots[s].allowed.length; k++) {
      const v = dp[idx(full, s, k)];
      if (v < best) {
        best = v;
        bj = idx(full, s, k);
      }
    }
    if (bj < 0) return null;
    const order = [], pick = {};
    for (let j = bj; j >= 0; j = par[j]) {
      const k = j % K, s = Math.floor(j / K) % n;
      order.unshift(s);
      pick[s] = slots[s].allowed[k].optIndex;
    }
    return { cost: routeCost(cost, startNode, slots, order, pick), order, pick };
  }
  function valid(order, pinAt, predMask) {
    let mask = 0;
    for (let p = 0; p < order.length; p++) {
      const s = order[p];
      if (pinAt[p] !== -1 && pinAt[p] !== s) return false;
      if ((predMask[s] & mask) !== predMask[s]) return false;
      mask |= 1 << s;
    }
    return true;
  }
  function seedOrder(slots, pinAt, predMask) {
    const n = slots.length, out = [];
    let mask = 0;
    for (let p = 0; p < n; p++) {
      let pick = pinAt[p];
      if (pick === -1) pick = [...Array(n).keys()].find((s) => !(mask & 1 << s) && slots[s].pinnedAt == null && (predMask[s] & mask) === predMask[s]);
      if (pick === void 0 || pick === -1) return null;
      out.push(pick);
      mask |= 1 << pick;
    }
    return out;
  }
  function localSearch(cost, startNode, slots, currentPick, pinAt, predMask) {
    const n = slots.length;
    const seed = seedOrder(slots, pinAt, predMask);
    if (!seed) return null;
    let best = null;
    for (let restart = 0; restart < 60; restart++) {
      let order = seed.slice();
      if (restart > 0) {
        for (let i = n - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [order[i], order[j]] = [order[j], order[i]];
        }
        if (!valid(order, pinAt, predMask)) order = seed.slice();
      }
      const pick = {};
      slots.forEach((s, i) => {
        pick[i] = (s.allowed.find((a) => a.optIndex === (currentPick || {})[i]) || s.allowed[0]).optIndex;
      });
      let c = routeCost(cost, startNode, slots, order, pick), improved = true;
      while (improved) {
        improved = false;
        for (const s of [...order]) {
          if (slots[s].pinnedAt != null) continue;
          const base = order.filter((x) => x !== s);
          for (let p = 0; p <= base.length; p++) {
            const cand = [...base.slice(0, p), s, ...base.slice(p)];
            if (!valid(cand, pinAt, predMask)) continue;
            for (const a of slots[s].allowed) {
              const pk = { ...pick, [s]: a.optIndex };
              const v = routeCost(cost, startNode, slots, cand, pk);
              if (v < c - 1e-6) {
                c = v;
                order = cand;
                pick[s] = a.optIndex;
                improved = true;
              }
            }
          }
        }
      }
      if (!best || c < best.cost) best = { cost: c, order: [...order], pick: { ...pick } };
    }
    return best;
  }

  // src/core/rules.js
  var R = {
    MAX_LEVEL: 99,
    XP_AT_MAX_LEVEL: 5e7,
    EXTENDED_MAX_LEVEL: 120,
    EXTENDED_LEVEL_SKILLS: ["slay", "delve", "fortify", "luck", "alms"],
    TIER_LEVELS: [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 99, 99],
    SUCCESS_BASE: 70,
    SUCCESS_PER_LEVEL_OVER: 1,
    SUCCESS_PER_SOURCE: 1,
    SUCCESS_OVERFLOW_SPEED_PER_PCT: 0.05,
    DURATION_REDUCTION_PER_SOURCE: 0.1,
    MAX_DURATION_REDUCTION_SOURCES: 8,
    TOOL_DURATION_REDUCTIONS: [0.1, 0.1, 0.2, 0.3, 0.4],
    CHAOS_TOOL_DURATION_REDUCTION: 0.6,
    MIN_ACTION_DURATION: 2,
    VIGOR_ACTION_REDUCTION_PER_LEVEL: 5e-3,
    DOUBLE_GATHER_PER_SOURCE: 0.01,
    MAX_DOUBLE_GATHER: 0.85,
    MATERIAL_SAVE_PER_SOURCE: 5e-3,
    MAX_MATERIAL_SAVE: 0.55,
    DURATION_OVERFLOW_DOUBLE_PER_SEC: 0.03,
    DURATION_OVERFLOW_SAVE_PER_SEC: 0.015,
    COLLECTOR_MAX_XP: 0.1,
    COLLECTOR_MAX_MOVE_SPEED: 0.1,
    COLLECTOR_MAX_ACTION_SEC: 1,
    COLLECTOR_MAX_SUCCESS_PCT: 10,
    COLLECTOR_MAX_DOUBLE_GATHER: 0.1,
    COLLECTOR_MAX_MATERIAL_SAVE: 0.1,
    TOOL_TIER_BONUSES: [5e-3, 0.01, 0.015, 0.02, 0.025],
    COMBAT_TOOL_TIER_BONUSES: [0.01, 0.02, 0.03, 0.04, 0.05],
    LANTERN_XP_BONUSES: [5e-3, 0.01, 0.015, 0.02, 0.025],
    COMBAT_TOOL_SKILLS: ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"],
    DOUBLED_TOOL_SKILLS: ["fortify"],
    MEDALLION_XP_BONUSES: [25e-4, 5e-3, 75e-4, 0.01, 0.0125],
    CAPE_PET_XP_BASE: 25e-4,
    CAPE_PET_XP_UPGRADED: 5e-3,
    ALMS_LUCK_PERK_XP_TIERS: [{ level: 25, bonus: 0.01 }, { level: 50, bonus: 0.02 }, { level: 75, bonus: 0.03 }, { level: 100, bonus: 0.04 }, { level: 120, bonus: 0.05 }],
    MILESTONE_COMBAT_XP_PER_TIER: 25e-4,
    COMPASS_ALL_XP_BONUS_PER: 25e-4,
    TELESCOPE_XP_BONUS_PER: 25e-4,
    TELESCOPE_SHINY_XP_BONUS_PER: 5e-3,
    GAUNTLET_MILESTONE_XP_PER_TIER: 25e-4,
    GAUNTLET_MILESTONE_DURATION_REDUCTION: 0.1,
    BEACON_XP_BONUS: 25e-4,
    HASTE_BEACON_DURATION_PER_TIER: 0.05,
    GATHER_SKILLS: ["fish", "mine", "forage", "invoke", "farm", "plunder", "bard", "vigor"],
    PROCESS_SKILLS: ["cook", "smith", "craft", "imbue", "brew", "barter"],
    SCRAP_XP_DIVISOR: 2,
    LUCK_TASK_XP_MULT: 2,
    // unlock effects (game Constants / unlock tooltips)
    SHARD_SETS: [
      { bucket: "ancientShards", prefix: "ancient_shard_", slate: "ancient_slate" },
      { bucket: "chaosShards", prefix: "chaos_shard_", slate: "chaos_slate" }
    ],
    SHARD_MOVE_SPEED_PER: 0.01,
    SHARD_COMBAT_XP_PER: 0.01,
    SLATE: { moveSpeed: 0.05, allXP: 0.05, combatXP: 0.05, slayXP: 0.05, respawnReduction: 1, corruptionChance: 0.01, critChancePct: 1, critDamagePct: 2 },
    COMPASS_MOVE_SPEED_BONUS_PER: 5e-3,
    TELESCOPE_MOVE_SPEED_BONUS_PER: 5e-3,
    TELESCOPE_SHINY_MOVE_SPEED_BONUS_PER: 0.01,
    GAUNTLET_MILESTONE_MOVE_PER_TIER: 25e-4,
    SWIFT_BEACON_MOVE_PER_TIER: 5e-3,
    QUEST_CAPE_MOVE_SPEED_PCT: 10,
    GLOBE_OF_SKILLS: { globe_of_skills_t1: { moveSpeedPct: 5, autoProcessPct: 5, autoBankPct: 5, minHit: 1, maxHit: 0, critDamagePct: 5 }, globe_of_skills_t2: { moveSpeedPct: 10, autoProcessPct: 10, autoBankPct: 10, minHit: 0, maxHit: 1, critDamagePct: 10 } },
    GLOBE_AUTO_PROCESS_XP_SHARE: 0.5,
    COIN_PURSE_GOLD_BONUS_PER: 0.01,
    LOOTERS_SACK_CHEST_QTY_PER: 0.1,
    SPICE_FOOD_HEAL_BONUS: 0.2,
    HOT_SAUCE_EAT_COOLDOWN_REDUCTION_S: 0.25,
    FEATHER_SAVE: 0.1,
    SHARD_SAVE: 0.1,
    SWEET_SAVE: 0.05,
    SLAY_CORRUPTION_CHANCE: 0.01,
    CORRUPTORS_IDOL_CHANCE_PER: 0.01,
    CORRUPTED_EXTRA_LOOT_ROLLS: 2,
    FOURTH_OPTION_CHANCE: 0.2,
    BOUNTY_SEAL_MULT: 2,
    ALMANAC_LEVER_MULT_PER: 1,
    TRADER_NOTES_MARGIN_BONUS: 0.02
  };
  var countIn = (p, bucket, test) => Object.keys(p.unlocks && p.unlocks[bucket] || {}).filter((k) => p.unlocks[bucket][k] && (!test || test(k))).length;
  var ownsUnlock = (p, bucket, id) => !!(p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);
  var unlockCount = countIn;
  function shardEffects(p) {
    const e = { move: 0, combatXP: 0, allXP: 0, slayXP: 0, respawn: 0, corruption: 0, critChance: 0, critDamage: 0 };
    for (const set of R.SHARD_SETS) {
      const n = countIn(p, set.bucket, (k) => k.indexOf(set.prefix) === 0);
      e.move += n * R.SHARD_MOVE_SPEED_PER;
      e.combatXP += n * R.SHARD_COMBAT_XP_PER;
      if (ownsUnlock(p, set.bucket, set.slate)) {
        e.move += R.SLATE.moveSpeed;
        e.allXP += R.SLATE.allXP;
        e.combatXP += R.SLATE.combatXP;
        e.slayXP += R.SLATE.slayXP;
        e.respawn += R.SLATE.respawnReduction;
        e.corruption += R.SLATE.corruptionChance;
        e.critChance += R.SLATE.critChancePct;
        e.critDamage += R.SLATE.critDamagePct;
      }
    }
    return e;
  }
  function globeBonuses(p) {
    const e = { moveSpeedPct: 0, autoProcessPct: 0, autoBankPct: 0, minHit: 0, maxHit: 0, critDamagePct: 0 };
    for (const [id, g] of Object.entries(R.GLOBE_OF_SKILLS)) if (ownsUnlock(p, "globes", id)) for (const k in e) e[k] += g[k] || 0;
    return e;
  }
  var corruptionChance = (p) => R.SLAY_CORRUPTION_CHANCE + countIn(p, "corruptions") * R.CORRUPTORS_IDOL_CHANCE_PER + shardEffects(p).corruption;
  var actionDuration = (level) => 10 - (level - 1) * 0.01;
  var vigorActionReduction = (vigor) => ((vigor || 0) + 1) * R.VIGOR_ACTION_REDUCTION_PER_LEVEL;
  function successRate(level, req, sources) {
    const over = Math.max(0, (level || 1) - (req || 1));
    return Math.min(100, R.SUCCESS_BASE + over * R.SUCCESS_PER_LEVEL_OVER + (sources || 0) * R.SUCCESS_PER_SOURCE);
  }
  function successSpeedReduction(level, req, sources) {
    const over = Math.max(0, (level || 1) - (req || 1));
    const raw = R.SUCCESS_BASE + over * R.SUCCESS_PER_LEVEL_OVER + (sources || 0) * R.SUCCESS_PER_SOURCE;
    return Math.max(0, raw - 100) * R.SUCCESS_OVERFLOW_SPEED_PER_PCT;
  }
  function actionDurationFinal(base, sources, toolRed, flat) {
    return Math.max(R.MIN_ACTION_DURATION, base - sources * R.DURATION_REDUCTION_PER_SOURCE - (toolRed || 0) - (flat || 0));
  }
  function durationOverflowExcess(base, sources, toolRed, flat) {
    const total = sources * R.DURATION_REDUCTION_PER_SOURCE + (toolRed || 0) + (flat || 0);
    return Math.max(0, total - Math.max(0, base - R.MIN_ACTION_DURATION));
  }
  function toolDurationReduction(item) {
    if (!item) return 0;
    if (item.ctool) return R.CHAOS_TOOL_DURATION_REDUCTION;
    if (item.dtool === 2 || item.lucky && item.shiny) return R.TOOL_DURATION_REDUCTIONS[1];
    if (item.dtool || item.lucky || item.qtool) return R.TOOL_DURATION_REDUCTIONS[0];
    return R.TOOL_DURATION_REDUCTIONS[item.tier] || 0;
  }
  function toolXPTable(skill) {
    if (skill === "all_skills") return R.LANTERN_XP_BONUSES;
    if (R.COMBAT_TOOL_SKILLS.includes(skill) || R.DOUBLED_TOOL_SKILLS.includes(skill)) return R.COMBAT_TOOL_TIER_BONUSES;
    return R.TOOL_TIER_BONUSES;
  }
  function toolXPBonus(item) {
    if (!item) return 0;
    const t = toolXPTable(item.unlockSkill);
    if (item.ctool) return Math.round((t[t.length - 1] + (t[1] - t[0])) * 1e4) / 1e4;
    if (item.dtool === 2 || item.lucky && item.shiny) return t[1];
    if (item.dtool || item.lucky || item.qtool) return t[0];
    return t[item.tier] || 0;
  }

  // src/core/skilling.js
  function createSkillingModel({ items, raidTrees, nodesById, activitiesData }) {
    const itemsById = items || {};
    const toolItems = Object.entries(itemsById).filter(([, it]) => it && it.unlockType === "tool");
    const treeNodes = {};
    for (const tree of ["delve", "fortify"]) for (const n of raidTrees && raidTrees[tree] && raidTrees[tree].nodes || []) treeNodes[n.id] = n;
    const level = (p, s) => p.skills && p.skills[s] && p.skills[s].level || 1;
    const collector = (p) => p.collectionsTotal > 0 ? Math.max(0, Math.min(1, (p.collectionsCount || 0) / p.collectionsTotal)) : 0;
    const owned = (bucket, id, p) => !!(p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);
    const countBucket = (p, bucket, prefix) => Object.keys(p.unlocks && p.unlocks[bucket] || {}).filter((k) => p.unlocks[bucket][k] && (!prefix || k.indexOf(prefix) === 0)).length;
    function talents(p) {
      const e = {
        effLevel: {},
        globalXpPct: 0,
        skillingXpPct: 0,
        combatXpPct: 0,
        slayXpPct: 0,
        delveXpPct: 0,
        fortifyXpPct: 0,
        successPct: 0,
        saveMaterialPct: 0,
        doubleGatherPct: 0,
        actionTimeSec: 0,
        moveSpeedPct: 0
      };
      for (const tree of ["delve", "fortify"]) {
        for (const id of p.raidTrees && p.raidTrees[tree] && p.raidTrees[tree].allocated || []) {
          const n = treeNodes[id];
          if (!n) continue;
          if (n.effect === "effLevel") {
            if (n.skill) e.effLevel[n.skill] = (e.effLevel[n.skill] || 0) + (n.value || 0);
          } else e[n.effect] = (e[n.effect] || 0) + (n.value || 0);
        }
      }
      return e;
    }
    function petCapeSources(p, skill) {
      let t = 0;
      const pet = p.pets && p.pets[skill], cape = p.capes && p.capes[skill], all = p.pets && p.pets.allSkills;
      if (pet) {
        if (pet.normal >= 1) t++;
        if (pet.shiny >= 1) t++;
      }
      if (cape) {
        if (cape.skillCape) t++;
        if (cape.trimmedCape) t++;
      }
      if (all) {
        if (all.normal >= 1) t++;
        if (all.shiny >= 1) t++;
      }
      if (p.capes && p.capes.maxCape) t++;
      if (p.capes && p.capes.trimmedMaxCape) t++;
      return t;
    }
    function ownedTools(p, skill) {
      return toolItems.filter(([id, it]) => (it.unlockSkill === skill || it.unlockSkill === "all_skills") && owned("tools", id, p)).map(([, it]) => it);
    }
    function milestoneCount(p) {
      return countBucket(p, "banners") + countBucket(p, "ledgers");
    }
    function flatReduction(p) {
      let haste = 0;
      for (const id of Object.keys(p.unlocks && p.unlocks.beacons || {})) {
        if (p.unlocks.beacons[id] && id.indexOf("beacon_haste_") === 0) haste += ((itemsById[id] && itemsById[id].tier || 0) + 1) * R.HASTE_BEACON_DURATION_PER_TIER;
      }
      return countBucket(p, "ledgers") * R.GAUNTLET_MILESTONE_DURATION_REDUCTION + haste + collector(p) * R.COLLECTOR_MAX_ACTION_SEC + vigorActionReduction(level(p, "vigor")) + (talents(p).actionTimeSec || 0);
    }
    function successSources(p, skill) {
      return petCapeSources(p, skill) + ownedTools(p, skill).length + milestoneCount(p) + countBucket(p, "beacons", "beacon_sure_") + collector(p) * R.COLLECTOR_MAX_SUCCESS_PCT + (talents(p).successPct || 0);
    }
    function durationFor(p, skill, req) {
      const lv = level(p, skill);
      const base = actionDuration(lv, req);
      const src = Math.min(petCapeSources(p, skill), R.MAX_DURATION_REDUCTION_SOURCES);
      const tool = ownedTools(p, skill).reduce((s, it) => s + toolDurationReduction(it), 0);
      return actionDurationFinal(base, src, tool, flatReduction(p) + successSpeedReduction(lv, req, successSources(p, skill)));
    }
    function successChance(p, skill, req) {
      return successRate(level(p, skill), req, successSources(p, skill)) / 100;
    }
    function doubleOrSave(p, skill, req) {
      const gather = R.GATHER_SKILLS.includes(skill), proc = R.PROCESS_SKILLS.includes(skill);
      if (!gather && !proc) return 0;
      const t = talents(p), col = collector(p);
      const src = petCapeSources(p, skill) + ownedTools(p, skill).length + milestoneCount(p);
      let v = gather ? Math.min(R.MAX_DOUBLE_GATHER, (src + countBucket(p, "beacons", "beacon_bounty_")) * R.DOUBLE_GATHER_PER_SOURCE + (t.doubleGatherPct || 0) / 100 + col * R.COLLECTOR_MAX_DOUBLE_GATHER) : Math.min(R.MAX_MATERIAL_SAVE, (src + countBucket(p, "beacons", "beacon_thrift_")) * R.MATERIAL_SAVE_PER_SOURCE + (t.saveMaterialPct || 0) / 100 + col * R.COLLECTOR_MAX_MATERIAL_SAVE);
      if (v <= 0 || req == null) return v;
      const lv = level(p, skill);
      const excess = durationOverflowExcess(
        actionDuration(lv, req),
        Math.min(petCapeSources(p, skill), R.MAX_DURATION_REDUCTION_SOURCES),
        ownedTools(p, skill).reduce((s, it) => s + toolDurationReduction(it), 0),
        flatReduction(p) + successSpeedReduction(lv, req, successSources(p, skill))
      );
      v += excess * (gather ? R.DURATION_OVERFLOW_DOUBLE_PER_SEC : R.DURATION_OVERFLOW_SAVE_PER_SEC);
      return Math.min(gather ? R.MAX_DOUBLE_GATHER : R.MAX_MATERIAL_SAVE, v);
    }
    const medalItems = Object.entries(itemsById).filter(([, it]) => it && (it.unlockType === "medallion" || it.unlockType === "compass"));
    const EMPTY = {};
    const bonusCache = /* @__PURE__ */ new WeakMap();
    function xpBonus(p, skill) {
      const u = p.unlocks || EMPTY;
      let mp = bonusCache.get(u);
      if (!mp) {
        mp = /* @__PURE__ */ new Map();
        bonusCache.set(u, mp);
      }
      const key = skill + "|" + level(p, "luck") + "|" + level(p, "alms") + "|" + (p.collectionsCount || 0) + "|" + JSON.stringify([p.pets && p.pets[skill], p.capes && p.capes[skill], p.pets && p.pets.allSkills, p.capes && p.capes.maxCape, p.capes && p.capes.trimmedMaxCape]);
      let v = mp.get(key);
      if (v === void 0) {
        v = xpBonusRaw(p, skill);
        mp.set(key, v);
      }
      return v;
    }
    function xpBonusRaw(p, skill) {
      let a = 0;
      for (const it of ownedTools(p, skill)) a += toolXPBonus(it);
      const pet = p.pets && p.pets[skill], cape = p.capes && p.capes[skill], all = p.pets && p.pets.allSkills;
      if (pet) {
        if (pet.normal >= 1) a += R.CAPE_PET_XP_BASE;
        if (pet.shiny >= 1) a += R.CAPE_PET_XP_UPGRADED;
      }
      if (cape) {
        if (cape.skillCape) a += R.CAPE_PET_XP_BASE;
        if (cape.trimmedCape) a += R.CAPE_PET_XP_UPGRADED;
      }
      if (all) {
        if (all.normal >= 1) a += R.CAPE_PET_XP_BASE;
        if (all.shiny >= 1) a += R.CAPE_PET_XP_UPGRADED;
      }
      if (p.capes && p.capes.maxCape) a += R.CAPE_PET_XP_BASE;
      if (p.capes && p.capes.trimmedMaxCape) a += R.CAPE_PET_XP_UPGRADED;
      const luck = level(p, "luck"), alms = level(p, "alms");
      for (const t2 of R.ALMS_LUCK_PERK_XP_TIERS) if (luck >= t2.level && alms >= t2.level) a += t2.bonus;
      for (const [id, it] of medalItems) {
        if (it.unlockType === "medallion" && owned("medallions", id, p)) a += R.MEDALLION_XP_BONUSES[it.tier] || 0;
        else if (it.unlockType === "compass" && owned("compasses", id, p)) a += R.COMPASS_ALL_XP_BONUS_PER;
      }
      for (let t2 = 0; t2 <= 10; t2++) {
        if (owned("relics", "telescope_t" + t2, p)) a += R.TELESCOPE_XP_BONUS_PER;
        if (owned("relics", "shiny_telescope_t" + t2, p)) a += R.TELESCOPE_SHINY_XP_BONUS_PER;
      }
      for (const bucket of ["banners", "ledgers"]) for (const id of Object.keys(p.unlocks && p.unlocks[bucket] || {})) {
        if (p.unlocks[bucket][id]) a += ((itemsById[id] && itemsById[id].tier || 0) + 1) * R.GAUNTLET_MILESTONE_XP_PER_TIER;
      }
      a += countBucket(p, "beacons") * R.BEACON_XP_BONUS;
      a += collector(p) * R.COLLECTOR_MAX_XP;
      const combat = R.COMBAT_TOOL_SKILLS.includes(skill);
      if (combat) for (const bucket of ["glyphs", "tablets"]) for (const id of Object.keys(p.unlocks && p.unlocks[bucket] || {})) {
        if (p.unlocks[bucket][id]) a += ((itemsById[id] && itemsById[id].tier || 0) + 1) * R.MILESTONE_COMBAT_XP_PER_TIER;
      }
      const sh = shardEffects(p);
      a += sh.allXP + (combat ? sh.combatXP : 0) + (skill === "slay" ? sh.slayXP : 0);
      const t = talents(p);
      let pct = t.globalXpPct || 0;
      pct += combat ? t.combatXpPct || 0 : skill === "slay" ? t.slayXpPct || 0 : skill === "delve" ? t.delveXpPct || 0 : skill === "fortify" ? t.fortifyXpPct || 0 : t.skillingXpPct || 0;
      return a + pct / 100;
    }
    function levelRequired(nodeId, activityId) {
      const n = nodesById && nodesById[nodeId];
      const a = n && (n.activities || []).find((x) => x.activityId === activityId);
      return a ? a.levelRequired || 1 : null;
    }
    function baseXp(skill, activityId) {
      const s = activitiesData && activitiesData[skill];
      const a = s && (s.activities || []).find((x) => x.id === activityId);
      return a ? a.successXP : null;
    }
    function taskRates(p, task, { haveInputs = Infinity } = {}) {
      const skill = task.skill;
      const req = levelRequired(task.nodeId, task.activityId) || 1;
      const dur = durationFor(p, skill, req);
      const succ = task.lucky ? 1 : successChance(p, skill, req);
      const dbl = doubleOrSave(p, skill, req);
      const gather = R.GATHER_SKILLS.includes(skill);
      const progressPerAction = task.lucky ? gather ? 2 * (1 + dbl) : 2 : gather ? succ * (1 + dbl) : succ;
      const remaining = Math.max(0, (task.quantity || 0) - (task.progress || 0));
      const actions = progressPerAction > 0 ? remaining / progressPerAction : Infinity;
      const bxp = baseXp(skill, task.activityId);
      const mult = (1 + xpBonus(p, skill)) * (task.lucky ? R.LUCK_TASK_XP_MULT : 1);
      let xpPerAction = bxp == null ? null : (succ * bxp + (1 - succ) * Math.max(1, Math.floor(bxp * 0.1))) * mult;
      let scrapShare = 0;
      if (!gather && task.type === "processing" && remaining > 0 && isFinite(haveInputs)) scrapShare = Math.max(0, Math.min(1, (remaining - haveInputs) / remaining));
      if (xpPerAction != null && scrapShare > 0) xpPerAction *= 1 - scrapShare + scrapShare / R.SCRAP_XP_DIVISOR;
      return {
        skill,
        req,
        duration: dur,
        success: succ,
        doubleOrSave: dbl,
        progressPerAction,
        actions,
        seconds: actions * dur,
        xpPerAction,
        xp: xpPerAction == null ? null : xpPerAction * actions,
        xpPerHour: xpPerAction == null ? null : xpPerAction * 3600 / dur,
        scrapShare
      };
    }
    function activityRate(p, skill, a, bonusCache2) {
      if ((a.level || 1) > level(p, skill)) return null;
      const req = a.level || 1;
      const dur = durationFor(p, skill, req), succ = successChance(p, skill, req), dbl = doubleOrSave(p, skill, req);
      const gather = R.GATHER_SKILLS.includes(skill);
      const prog = gather ? succ * (1 + dbl) : succ;
      const bonus = bonusCache2 != null ? bonusCache2 : xpBonus(p, skill);
      const xpa = (succ * a.successXP + (1 - succ) * Math.max(1, Math.floor(a.successXP * 0.1))) * (1 + bonus);
      return prog > 0 ? { secPerProgress: dur / prog, xpPerProgress: xpa / prog } : null;
    }
    return { activityRate, talents, durationFor, successChance, doubleOrSave, xpBonus, levelRequired, baseXp, taskRates, collector, setActivitiesData: (a) => {
      activitiesData = a;
    }, getActivitiesData: () => activitiesData };
  }

  // src/core/combat.js
  var C = {
    SKILL_MULT: 2,
    HIT_BASELINE: 0.6,
    HIT_SLOPE: 3e-3,
    HIT_FLOOR: 0.1,
    HIT_CEILING: 1,
    OVERFLOW_CAP: 0.5,
    MAX_HIT_BASE: 2,
    MAX_HIT_DIVISOR: 5,
    REDUCTION_DIVISOR: 10,
    REDUCTION_CAP: 0.75,
    LIFE_HP_MULT: 2,
    SPIRIT_BASE_MODIFIER: 1.1,
    VIGOR_SLOPE: 25e-4,
    VIGOR_REDUCTION_CAP: 0.5,
    CRIT_BASE_CHANCE_PCT: 5,
    CRIT_BASE_DAMAGE_MULT_PCT: 120,
    CRIT_CHANCE_PER_SOURCE_PCT: 0.2,
    CRIT_DAMAGE_PER_SOURCE_PCT: 0.25,
    MOB_CRIT_CHANCE_PER_SLAY_LEVEL: 0.2,
    MOB_CRIT_DAMAGE_PER_SLAY_LEVEL: 0.25,
    COMBAT_XP_CHOSEN_MULTIPLIER: 0.5,
    COMBAT_XP_LIFE_MULTIPLIER: 0.2,
    COMBAT_XP_SECONDARY_MULTIPLIER: 0.2,
    COMBAT_BASE_RESPAWN_TIME: 8,
    COMBAT_OFF_SLAY_RESPAWN_MULT: 2,
    MIN_RESPAWN: 2,
    RESPAWN_REDUCTION_ALMS: [30, 60, 90, 120],
    UNARMED_SPEED: 10,
    UNARMED_STYLE: "crush",
    COLLECTOR_MAX_CRIT_CHANCE_PCT: 10,
    COLLECTOR_MAX_CRIT_DAMAGE_PCT: 10,
    FOOD_AUTO_EAT_COOLDOWN_S: 5
  };
  var STYLE_MAP = {
    stab: { acc: "strike", str: "heft", accBonus: "stabAttack", defBonus: "stabDefense", strBonus: "meleeStrength", potion: "melee" },
    slash: { acc: "strike", str: "heft", accBonus: "slashAttack", defBonus: "slashDefense", strBonus: "meleeStrength", potion: "melee" },
    crush: { acc: "strike", str: "heft", accBonus: "crushAttack", defBonus: "crushDefense", strBonus: "meleeStrength", potion: "melee" },
    range: { acc: "sight", str: "draw", accBonus: "rangeAttack", defBonus: "rangeDefense", strBonus: "rangeStrength", potion: "ranged", ammo: "arrow" },
    magic: { acc: "focus", str: "surge", accBonus: "magicAttack", defBonus: "magicDefense", strBonus: "magicStrength", potion: "magic", ammo: "missile" },
    crossbow: { acc: "sight", str: "draw", accBonus: "rangeAttack", defBonus: "stabDefense", strBonus: "rangeStrength", potion: "ranged", ammo: "arrow" },
    wand: { acc: "focus", str: "surge", accBonus: "magicAttack", defBonus: "slashDefense", strBonus: "magicStrength", potion: "magic", ammo: "missile" }
  };
  var FAMILY_DEFAULT_STYLE = { melee: "crush", range: "range", magic: "magic" };
  var STAT_KEYS = ["stabAttack", "slashAttack", "crushAttack", "rangeAttack", "magicAttack", "stabDefense", "slashDefense", "crushDefense", "rangeDefense", "magicDefense", "meleeStrength", "rangeStrength", "magicStrength"];
  var SLOTS = ["head", "cape", "neck", "ammo", "mainhand", "body", "offhand", "hands", "belt", "ring1", "legs", "ring2", "special"];
  var COMBAT_SKILLS = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
  var buildScore = (level, equip, bonuses, spiritMod) => Math.floor(C.SKILL_MULT * ((level || 0) + (bonuses || 0)) * spiritMod) + (equip || 0);
  var maxHitFromScore = (s) => C.MAX_HIT_BASE + Math.floor((s || 0) / C.MAX_HIT_DIVISOR);
  var reductionFromScore = (s) => Math.min(C.REDUCTION_CAP, Math.floor(s / C.REDUCTION_DIVISOR) / 100);
  var finalDamage = (d, red) => Math.max(1, Math.ceil(d * (1 - red)));
  var critDamage = (dmg, multPct) => Math.max(dmg + 1, Math.floor(dmg * multPct / 100));
  function swing(a, d) {
    let A = buildScore(a.accLevel, a.equipAcc, a.accBonus, a.spiritMod);
    let S = buildScore(a.strLevel, a.equipStr, a.strBonus, a.spiritMod);
    if (a.ammoPenalty) {
      A = Math.floor(A / 2);
      S = Math.floor(S / 2);
    }
    const D = buildScore(d.dodgeLevel, d.equipDef, d.dodgeBonus, d.spiritMod);
    const Sd = buildScore(d.defendLevel, d.equipDef, d.defendBonus, d.spiritMod);
    const maxHit = maxHitFromScore(S) + (a.maxHitBonus || 0);
    const red = reductionFromScore(Sd);
    const raw = C.HIT_BASELINE + C.HIT_SLOPE * (A - D);
    const hit = Math.max(C.HIT_FLOOR, Math.min(C.HIT_CEILING, raw));
    const overflow = Math.max(0, Math.min(C.OVERFLOW_CAP, raw - 1));
    let minHit = Math.max(1, Math.floor(overflow * maxHit));
    if (a.minHitBonus) minHit = Math.min(maxHit, minHit + a.minHitBonus);
    let sum = 0, sumCrit = 0;
    const n = Math.max(1, maxHit - minHit + 1);
    for (let k = minHit; k <= maxHit; k++) {
      sum += finalDamage(k, red);
      sumCrit += finalDamage(critDamage(k, a.critMultPct), red);
    }
    const avgHit = sum / n, avgCrit = sumCrit / n;
    const avgLand = (1 - a.critChance) * avgHit + a.critChance * avgCrit;
    const interval = a.speed * (1 - Math.min(C.VIGOR_REDUCTION_CAP, ((a.vigorScore || 0) + 1) * C.VIGOR_SLOPE)) * (1 - (a.swiftPct || 0) / 100);
    return { A, D, maxHit, minHit, hitChance: hit, reduction: red, avgPerLand: avgLand, interval, dps: avgLand * hit / interval };
  }
  function createCombatModel({ items, mobTypes, encounters, skilling }) {
    const itemsById = items || {};
    const encById = {};
    for (const e of encounters || []) encById[e.taskId] = e;
    const toolItems = Object.entries(itemsById).filter(([, it]) => it && it.unlockType === "tool");
    const lvl = (p, s) => p.skills && p.skills[s] && p.skills[s].level || (s === "life" ? 10 : 1);
    const owned = (p, bucket, id) => !!(p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]);
    const cbCache = /* @__PURE__ */ new WeakMap(), csCache = /* @__PURE__ */ new WeakMap(), EMPTY_U = {};
    function combatBonus(p, skill) {
      const u = p.unlocks || EMPTY_U;
      let mp = cbCache.get(u);
      if (!mp) {
        mp = /* @__PURE__ */ new Map();
        cbCache.set(u, mp);
      }
      const key = skill + "|" + JSON.stringify([p.pets, p.capes, p.raidTrees]);
      let v = mp.get(key);
      if (v === void 0) {
        v = combatBonusRaw(p, skill);
        mp.set(key, v);
      }
      return v;
    }
    function combatBonusRaw(p, skill) {
      let t = 0;
      const add = (pet, cape) => {
        if (pet) {
          if (pet.normal >= 1) t++;
          if (pet.shiny >= 1) t++;
        }
        if (cape) {
          if (cape.skillCape) t++;
          if (cape.trimmedCape) t++;
        }
      };
      add(p.pets && p.pets[skill], p.capes && p.capes[skill]);
      add(p.pets && p.pets.allSkills, null);
      if (p.capes && p.capes.maxCape) t++;
      if (p.capes && p.capes.trimmedMaxCape) t++;
      add(p.pets && p.pets.delve, p.capes && p.capes.delve);
      for (const [id, it] of toolItems) if ((it.unlockSkill === skill || it.unlockSkill === "all_skills") && owned(p, "tools", id)) t += it.ctool ? 2 : 1;
      const tal = skilling ? skilling.talents(p) : null;
      if (tal && tal.effLevel && tal.effLevel[skill]) t += tal.effLevel[skill];
      return t;
    }
    function critSources(p) {
      const u = p.unlocks || EMPTY_U;
      let mp = csCache.get(u);
      if (!mp) {
        mp = /* @__PURE__ */ new Map();
        csCache.set(u, mp);
      }
      const key = JSON.stringify([p.pets, p.capes]);
      let v = mp.get(key);
      if (v === void 0) {
        v = critSourcesRaw(p);
        mp.set(key, v);
      }
      return v;
    }
    function critSourcesRaw(p) {
      const skills = COMBAT_SKILLS.concat(["delve"]);
      const toolSkills = COMBAT_SKILLS.concat(["delve", "slay", "vigor"]);
      let f = 0;
      for (const s of skills) {
        const pet = p.pets && p.pets[s], cape = p.capes && p.capes[s];
        if (pet) {
          if (pet.normal >= 1) f++;
          if (pet.shiny >= 1) f++;
        }
        if (cape) {
          if (cape.skillCape) f++;
          if (cape.trimmedCape) f++;
        }
      }
      const all = p.pets && p.pets.allSkills;
      if (all) {
        if (all.normal >= 1) f++;
        if (all.shiny >= 1) f++;
      }
      if (p.capes && p.capes.maxCape) f++;
      if (p.capes && p.capes.trimmedMaxCape) f++;
      for (const [id, it] of toolItems) if (owned(p, "tools", id) && (it.unlockSkill === "all_skills" || toolSkills.includes(it.unlockSkill))) f += it.ctool ? 2 : 1;
      for (const b of ["glyphs", "tablets"]) for (const k of Object.keys(p.unlocks && p.unlocks[b] || {})) if (p.unlocks[b][k]) f++;
      return f;
    }
    function loadoutStats(p, loadoutId) {
      const t = { attackSpeed: C.UNARMED_SPEED, attackStyle: C.UNARMED_STYLE, ammo: null };
      for (const k of STAT_KEYS) t[k] = 0;
      const lo = p.equipmentLoadouts && p.equipmentLoadouts[loadoutId];
      if (!lo) return t;
      for (const slot of SLOTS) {
        const id = lo[slot];
        const it = id && itemsById[id];
        if (!it) continue;
        for (const k of STAT_KEYS) if (it[k]) t[k] += it[k];
        if (slot === "mainhand") {
          if (it.attackSpeed != null) t.attackSpeed = it.attackSpeed;
          if (it.attackStyle) t.attackStyle = it.attackStyle;
        }
        if (slot === "ammo") t.ammo = id;
      }
      return t;
    }
    function resolveStyle(weaponStyle, loadoutId) {
      const fam = /^melee/.test(loadoutId) ? "melee" : /^range/.test(loadoutId) ? "range" : /^magic/.test(loadoutId) ? "magic" : null;
      const famOf = (s) => STYLE_MAP[s] ? STYLE_MAP[s].strBonus === "rangeStrength" ? "range" : STYLE_MAP[s].strBonus === "magicStrength" ? "magic" : "melee" : null;
      if (fam) return weaponStyle && famOf(weaponStyle) === fam ? weaponStyle : FAMILY_DEFAULT_STYLE[fam];
      return STYLE_MAP[weaponStyle] ? weaponStyle : C.UNARMED_STYLE;
    }
    function potionBoosts(p, usePotions) {
      const out = {};
      if (!usePotions || !p.activePotions) return out;
      const map = { melee: ["strike", "heft"], ranged: ["sight", "draw"], magic: ["focus", "surge"], defensive: ["dodge", "defend"] };
      for (const style in map) {
        const list = p.activePotions[style];
        if (!list || !list.length) continue;
        const tier = itemsById[list[0].potionId] && itemsById[list[0].potionId].tier || 0;
        const boost = 2 * (tier + 1);
        out[map[style][0]] = (out[map[style][0]] || 0) + boost;
        out[map[style][1]] = (out[map[style][1]] || 0) + boost;
      }
      return out;
    }
    function bankQty(p, id) {
      const b = (p.bank || []).find((x) => x && x.itemId === id);
      return b ? b.qty || 0 : 0;
    }
    function respawnTime(p, onTask = true) {
      const alms = lvl(p, "alms");
      let red = C.RESPAWN_REDUCTION_ALMS.filter((l) => alms >= l).length;
      if (owned(p, "ancientShards", "ancient_slate")) red++;
      if (owned(p, "chaosShards", "chaos_slate")) red++;
      return Math.max(C.MIN_RESPAWN, C.COMBAT_BASE_RESPAWN_TIME - red) * (onTask ? 1 : C.COMBAT_OFF_SLAY_RESPAWN_MULT);
    }
    function foods(p) {
      const disabled = p.disabledFoods || {};
      return (p.bank || []).filter((b) => b && b.qty > 0 && itemsById[b.itemId] && itemsById[b.itemId].healHP && !disabled[b.itemId]).map((b) => ({ itemId: b.itemId, heal: itemsById[b.itemId].healHP * (1 + unlockCount(p, "spices") * R.SPICE_FOOD_HEAL_BONUS), qty: b.qty })).sort((x, y) => y.heal - x.heal);
    }
    function fight(p, taskId, opts = {}) {
      const enc = encById[taskId];
      const mobTypeId = enc && enc.mobs && enc.mobs[0] && enc.mobs[0].mobType;
      const mob = mobTypes && mobTypes[mobTypeId];
      if (!mob) return null;
      const auto = p.autoLoadouts && p.autoLoadouts[taskId] || {};
      const loadoutId = opts.loadoutId || auto.loadoutStyle || p.equippedLoadout || "melee_1";
      const xpToggle = opts.xpToggle || auto.xpToggle || "strength";
      const usePotions = opts.usePotions != null ? opts.usePotions : !(p.combatPotionUse && p.combatPotionUse.combat === false);
      const ls = loadoutStats(p, loadoutId);
      const style = resolveStyle(ls.attackStyle, loadoutId);
      const sm = STYLE_MAP[style];
      const pot = potionBoosts(p, usePotions);
      const tal = skilling ? skilling.talents(p) : {};
      const collector = p.collectionsTotal > 0 ? (p.collectionsCount || 0) / p.collectionsTotal : 0;
      const crit = critSources(p);
      const sh = shardEffects(p), gl = globeBonuses(p);
      const hasAmmo = !opts.noAmmo && (!sm.ammo || ls.ammo && itemsById[ls.ammo] && itemsById[ls.ammo].ammoType === sm.ammo && bankQty(p, ls.ammo) > 0);
      const spiritMod = p.spiritPoints == null || p.spiritPoints > 0 ? C.SPIRIT_BASE_MODIFIER : 1;
      const player = {
        accLevel: lvl(p, sm.acc),
        accBonus: combatBonus(p, sm.acc) + (pot[sm.acc] || 0),
        strLevel: lvl(p, sm.str),
        strBonus: combatBonus(p, sm.str) + (pot[sm.str] || 0),
        equipAcc: ls[sm.accBonus] || 0,
        equipStr: ls[sm.strBonus] || 0,
        spiritMod,
        speed: ls.attackSpeed,
        vigorScore: lvl(p, "vigor") + combatBonus(p, "vigor"),
        swiftPct: tal.attackSpeedPct || 0,
        critChance: Math.min(1, (C.CRIT_BASE_CHANCE_PCT + C.CRIT_CHANCE_PER_SOURCE_PCT * crit + sh.critChance) / 100 + (tal.critChancePct || 0) / 100 + collector * C.COLLECTOR_MAX_CRIT_CHANCE_PCT / 100),
        critMultPct: C.CRIT_BASE_DAMAGE_MULT_PCT + C.CRIT_DAMAGE_PER_SOURCE_PCT * crit + (tal.critDamagePct || 0) + collector * C.COLLECTOR_MAX_CRIT_DAMAGE_PCT + sh.critDamage + gl.critDamagePct,
        maxHitBonus: (tal.maxHit || 0) + gl.maxHit,
        minHitBonus: (tal.minHit || 0) + gl.minHit,
        ammoPenalty: !hasAmmo
      };
      const mobStyle = STYLE_MAP[mob.attackStyle] || STYLE_MAP.slash;
      const mobDefVsPlayer = { dodgeLevel: mob.dodge, dodgeBonus: 0, defendLevel: mob.defend, defendBonus: 0, equipDef: mob[sm.defBonus] || 0, spiritMod: 1 };
      let pSwing = swing(player, mobDefVsPlayer);
      const mobAtt = {
        accLevel: mob[mobStyle.acc],
        accBonus: 0,
        strLevel: mob[mobStyle.str],
        strBonus: 0,
        equipAcc: mob[mobStyle.accBonus] || 0,
        equipStr: mob[mobStyle.strBonus] || 0,
        spiritMod: 1,
        speed: mob.attackSpeed || 4,
        vigorScore: mob.vigor || 0,
        swiftPct: 0,
        critChance: Math.min(1, (C.CRIT_BASE_CHANCE_PCT + C.MOB_CRIT_CHANCE_PER_SLAY_LEVEL * (mob.slayLevel || 0)) / 100),
        critMultPct: C.CRIT_BASE_DAMAGE_MULT_PCT + C.MOB_CRIT_DAMAGE_PER_SLAY_LEVEL * (mob.slayLevel || 0)
      };
      const playerDef = {
        dodgeLevel: lvl(p, "dodge"),
        dodgeBonus: combatBonus(p, "dodge") + (pot.dodge || 0),
        defendLevel: lvl(p, "defend"),
        defendBonus: combatBonus(p, "defend") + (pot.defend || 0),
        equipDef: ls[mobStyle.defBonus] || 0,
        spiritMod
      };
      let mSwing = swing(mobAtt, playerDef);
      if (spiritMod > 1 && p.maxSpirit > 0 && isFinite(pSwing.dps) && pSwing.dps > 0) {
        const ttk0 = (mob.life || 1) * C.LIFE_HP_MULT / pSwing.dps;
        const drain = 2 * ttk0 / Math.max(0.5, pSwing.interval) + ttk0 / Math.max(0.5, mSwing.interval) * (mSwing.hitChance || 0);
        const nc = unlockCount(p, "conduits");
        const regen = Math.max(3 + 3 * nc, (0.1 + 0.1 * nc) * p.maxSpirit);
        const frac = drain > 0 ? Math.min(1, regen / drain) : 1;
        if (frac < 1) {
          const mod = 1 + (spiritMod - 1) * frac;
          pSwing = swing({ ...player, spiritMod: mod }, mobDefVsPlayer);
          mSwing = swing(mobAtt, { ...playerDef, spiritMod: mod });
        }
      }
      const mobHP = (mob.life || 1) * C.LIFE_HP_MULT;
      const playerHP = C.LIFE_HP_MULT * (lvl(p, "life") + combatBonus(p, "life"));
      const ttk = pSwing.dps > 0 ? mobHP / pSwing.dps : Infinity;
      const respawn = respawnTime(p, opts.onTask !== false);
      const dmgPerKill = mSwing.dps * ttk;
      const secondary = xpToggle === "accuracy" ? "dodge" : "defend";
      const chosen = xpToggle === "accuracy" ? sm.acc : sm.str;
      const bonus = (s) => 1 + (skilling ? skilling.xpBonus(p, s) : 0);
      const xpPerKill = {};
      const addXp = (s, v) => {
        if (v) xpPerKill[s] = (xpPerKill[s] || 0) + v * bonus(s);
      };
      addXp(chosen, Math.round(C.COMBAT_XP_CHOSEN_MULTIPLIER * mobHP));
      addXp("life", Math.round(C.COMBAT_XP_LIFE_MULTIPLIER * mobHP));
      addXp(secondary, Math.round(C.COMBAT_XP_SECONDARY_MULTIPLIER * mobHP));
      const corrupt = opts.onTask !== false ? corruptionChance(p) : 0;
      addXp("spirit", (mob.spiritXPOnKill || 0) * (1 + corrupt));
      addXp("slay", (mob.slayXPOnKill || 0) * (1 + corrupt));
      const secPerKill = (ttk + respawn) * killFactor;
      const food = foods(p);
      const avgHeal = food.length ? food[0].heal : 0;
      const foodPerKill = avgHeal > 0 ? dmgPerKill / avgHeal : 0;
      const totalFood = food.reduce((s, f) => s + f.qty, 0);
      const totalHeal = food.reduce((s, f) => s + f.qty * f.heal, 0);
      const maxKills = dmgPerKill > 0 ? Math.floor((playerHP * 0.9 + totalHeal) / dmgPerKill) : Infinity;
      const eatHps = avgHeal / Math.max(1, C.FOOD_AUTO_EAT_COOLDOWN_S - unlockCount(p, "hotsauces") * R.HOT_SAUCE_EAT_COOLDOWN_REDUCTION_S);
      const noBurst = mSwing.hitChance === 0 || mSwing.maxHit * 2 < playerHP;
      const sustainable = dmgPerKill < playerHP * 0.7 || avgHeal > 0 && mSwing.dps < eatHps;
      const fed = foodPerKill === 0 || totalFood >= foodPerKill * 10;
      const safe = noBurst && sustainable && fed;
      const risk = !noBurst ? "burst" : !sustainable ? "damage" : !fed ? "food" : null;
      return {
        taskId,
        mobTypeId,
        name: enc.name,
        loadoutId,
        style,
        xpToggle,
        player: pSwing,
        mob: mSwing,
        mobHP,
        playerHP,
        ttk,
        respawn,
        secPerKill,
        killsPerHour: isFinite(secPerKill) ? 3600 / secPerKill : 0,
        xpPerKill,
        dmgPerKill,
        foodPerKill,
        totalFood,
        totalHeal,
        maxKills,
        safe,
        risk,
        hasAmmo,
        corrupt
      };
    }
    const fightCache = /* @__PURE__ */ new Map();
    const fightKey = (p) => JSON.stringify([
      Object.entries(p.skills || {}).map(([k, v]) => v.level),
      p.equipmentLoadouts,
      p.activePotions && Object.keys(p.activePotions).map((k) => (p.activePotions[k] || []).map((x) => x && x.potionId)),
      p.combatPotionUse,
      p.disabledFoods,
      p.unlocks,
      (p.bank || []).filter((b) => b && itemsById[b.itemId] && itemsById[b.itemId].healHP).map((b) => [b.itemId, Math.round(Math.log2(1 + (b.qty || 0)))]),
      p.spiritPoints > 0,
      p.collectionsCount,
      p.raidTrees
    ]);
    let cacheKey = null, cacheAt = 0;
    let killFactor = 1;
    function setKillFactor(f) {
      if (isFinite(f) && f > 0.7 && f < 1.5 && Math.abs(f - killFactor) > 5e-3) {
        killFactor = f;
        fightCache.clear();
      }
    }
    function bestFight(p, taskId, weightOf) {
      const now = Date.now();
      if (!weightOf) {
        if (now - cacheAt > 5e3) {
          const k = fightKey(p);
          if (k !== cacheKey) {
            fightCache.clear();
            cacheKey = k;
          }
          cacheAt = now;
        }
        if (fightCache.has(taskId)) return fightCache.get(taskId);
        const r = bestFightRaw(p, taskId);
        fightCache.set(taskId, r);
        return r;
      }
      return bestFightRaw(p, taskId, weightOf);
    }
    function bestFightRaw(p, taskId, weightOf) {
      let best = null;
      const ids = Object.keys(p.equipmentLoadouts || {}).filter((id) => /^(melee|range|magic)_/.test(id) && p.equipmentLoadouts[id] && p.equipmentLoadouts[id].mainhand);
      for (const id of ids.length ? ids : [p.equippedLoadout || "melee_1"]) {
        for (const xpToggle of ["strength", "accuracy"]) {
          let f = fight(p, taskId, { loadoutId: id, xpToggle });
          if (!f || !f.safe || !isFinite(f.ttk)) continue;
          const lsA = loadoutStats(p, id);
          if (STYLE_MAP[f.style] && STYLE_MAP[f.style].ammo && f.hasAmmo && bankQty(p, lsA.ammo) < f.ttk / Math.max(0.5, f.player.interval) * 60) {
            const f2 = fight(p, taskId, { loadoutId: id, xpToggle, noAmmo: true });
            if (!f2 || !f2.safe || !isFinite(f2.ttk)) continue;
            f = f2;
          }
          const score = Object.entries(f.xpPerKill).reduce((s, [sk, v]) => s + v * (weightOf ? weightOf(sk) : 1), 0) * f.killsPerHour;
          if (!best || score > best.score) best = { ...f, score };
        }
      }
      return best;
    }
    return { setKillFactor, getKillFactor: () => killFactor, fight, bestFight, combatBonus, critSources, loadoutStats, respawnTime, foods, encById };
  }

  // src/core/raids.js
  var RARE_ONE_IN = { feeble: 100, dire: 200, savage: 400, fell: 800, ancient: 1600 };
  var DELVE_MULT = { feeble: 0.5, dire: 0.75, savage: 1, fell: 1.25, ancient: 1.5 };
  var DELVE_DONE = { feeble: 100, dire: 200, savage: 300, fell: 400, ancient: 500 };
  var BOSS_MULT = { feeble: 5, dire: 5.625, savage: 6.25, fell: 6.875, ancient: 7.5 };
  var PARTY = 5;
  function createRaidModel({ raids, combat, mobTypes }) {
    const list = raids && raids.raids || [];
    function mobFight(p, mobTypeId) {
      if (!combat.encById[mobTypeId] && mobTypes[mobTypeId]) combat.encById[mobTypeId] = { taskId: mobTypeId, name: mobTypeId, mobs: [{ mobType: mobTypeId }] };
      return combat.bestFight(p, mobTypeId) || null;
    }
    function run(p, raid) {
      const slay = p.skills && p.skills.slay && p.skills.slay.level || 1;
      const out = { id: raid.id, name: raid.name, available: slay >= (raid.slayLevelRequired || 1), safe: true, seconds: 0, delveXp: 0, damage: 0, blockers: [] };
      if (!raid.waves || !raid.waves.length || !RARE_ONE_IN[raid.id]) return null;
      const waves = [...raid.waves.map((w) => ({ w, kind: "normal" })), { w: raid.corruptedWave || [], kind: "corrupted" }, { w: raid.bossWave || [], kind: "boss" }];
      let secs = 30 + 10 * (waves.length - 1);
      let hpTotal = 0;
      for (const { w, kind } of waves) {
        let waveHp = 0, dps = 0, n = 0;
        w.forEach((id, slot) => {
          const mob = mobTypes[id];
          const f = mobFight(p, id);
          let hp = (mob && mob.life || 10) * 2;
          if (kind === "corrupted" || kind === "boss" && slot !== 2) hp *= slot === 2 ? 1.5 : 1.25;
          if (kind === "boss" && slot === 2 && !mob) hp *= BOSS_MULT[raid.id];
          waveHp += hp;
          if (!f) {
            let raw = null;
            for (const lid of Object.keys(p.equipmentLoadouts || {})) {
              const x = combat.fight(p, id, { loadoutId: lid });
              if (x && isFinite(x.ttk) && x.risk !== "damage" && x.risk !== "food" && (!raw || x.player.dps > raw.player.dps)) raw = x;
            }
            if (!raw) {
              out.safe = false;
              if (out.blockers.length < 3) out.blockers.push(id);
              return;
            }
            dps += raw.player.dps;
            n++;
            return;
          }
          dps += f.player.dps;
          n++;
        });
        const partyDps = n ? PARTY * dps / n : 0;
        secs += partyDps > 0 ? waveHp / partyDps : 600;
        hpTotal += waveHp;
      }
      out.seconds = secs;
      out.damage = hpTotal / PARTY;
      out.delveXp = out.damage * DELVE_MULT[raid.id] + DELVE_DONE[raid.id];
      const dt = raid.dropTable || {};
      out.rares = (dt.rare || []).map((r) => ({ itemId: r.itemId, p: 1 / (RARE_ONE_IN[raid.id] || r.oneInChance || 100) }));
      out.commons = (dt.common || []).map((c) => ({ itemId: c.itemId, qty: (c.maxQuantity || 1) * 0.2 }));
      out.milestones = dt.milestone || [];
      return out;
    }
    function runs(p) {
      return list.map((r) => run(p, r)).filter(Boolean);
    }
    function runsToCollect(ps) {
      if (!ps.length) return 0;
      const tMax = 12 / Math.min(...ps);
      const n = 400;
      let e = 0;
      for (let i = 0; i < n; i++) {
        const t = (i + 0.5) * tMax / n;
        e += (1 - ps.reduce((a, q) => a * (1 - Math.exp(-q * t)), 1)) * tMax / n;
      }
      return e;
    }
    return { runs, run, runsToCollect, list };
  }
  function fortifyRateEstimate(p) {
    const roles = ["fish", "cook", "mine", "smith", "forage", "craft", "invoke", "imbue", "farm", "brew"];
    const avg = roles.reduce((a, s) => a + (p.skills && p.skills[s] && p.skills[s].level || 1), 0) / roles.length;
    const W2 = 20 + avg;
    const T = 120 + 20 * W2;
    const actions = T / 4;
    const xpActions = actions * (1 + 0.36 * W2 / 2) * (0.75 + 0.25 * 0.25);
    return (xpActions + W2 * W2) / (T / 3600);
  }

  // src/core/valuation.js
  var XP_MAX = 5e7;
  var EXT_SKILLS = ["slay", "delve", "fortify", "luck", "alms"];
  function createValuation({ skilling, combat, encounters, xpTable, items }) {
    const hCache = /* @__PURE__ */ new Map();
    let cache = { key: null, rates: null };
    const lvl = (p, s) => p.skills && p.skills[s] && p.skills[s].level || 1;
    const xpOf = (p, s) => p.skills && p.skills[s] && p.skills[s].xp || 0;
    const xpLeft = (p, s, goal) => Math.max(0, (goal && goal[s] != null ? goal[s] : XP_MAX) - xpOf(p, s));
    function moveSpeed(p) {
      const v = lvl(p, "vigor");
      const base = 10 + (v + 1) * (0.1 + 5e-4 * v);
      const it = (id) => items && items[id] || {};
      let b = 0;
      for (let t = 0; t <= 10; t++) {
        if (ownsUnlock(p, "relics", "telescope_t" + t)) b += R.TELESCOPE_MOVE_SPEED_BONUS_PER;
        if (ownsUnlock(p, "relics", "shiny_telescope_t" + t)) b += R.TELESCOPE_SHINY_MOVE_SPEED_BONUS_PER;
      }
      for (const bucket of ["banners", "ledgers"]) for (const id of Object.keys(p.unlocks && p.unlocks[bucket] || {})) if (p.unlocks[bucket][id]) b += ((it(id).tier || 0) + 1) * R.GAUNTLET_MILESTONE_MOVE_PER_TIER;
      for (const id of Object.keys(p.unlocks && p.unlocks.beacons || {})) if (p.unlocks.beacons[id] && /^beacon_swift_/.test(id)) b += ((it(id).tier || 0) + 1) * R.SWIFT_BEACON_MOVE_PER_TIER;
      b += unlockCount(p, "compasses") * R.COMPASS_MOVE_SPEED_BONUS_PER;
      b += (skilling.talents(p).moveSpeedPct || 0) / 100;
      b += (p.collectionsTotal > 0 ? (p.collectionsCount || 0) / p.collectionsTotal : 0) * R.COLLECTOR_MAX_MOVE_SPEED;
      b += shardEffects(p).move + globeBonuses(p).moveSpeedPct / 100;
      if (ownsUnlock(p, "questCape", "quest_cape")) b += R.QUEST_CAPE_MOVE_SPEED_PCT / 100;
      return base * (1 + b);
    }
    const altRates = /* @__PURE__ */ new WeakMap();
    function bestRates(p, activitiesData) {
      const key = JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level])) + "|" + !!activitiesData;
      if (cache.key === key && cache.u === p.unlocks) return cache.rates;
      const alt = p.unlocks && altRates.get(p.unlocks);
      if (alt && alt.key === key) return alt.rates;
      const rates = {};
      if (activitiesData) for (const [skill, sd] of Object.entries(activitiesData)) {
        for (const a of sd.activities || []) {
          if ((a.level || 1) > lvl(p, skill)) continue;
          const dur = skilling.durationFor(p, skill, a.level || 1);
          const succ = skilling.successChance(p, skill, a.level || 1);
          const xph = succ * a.successXP * (1 + skilling.xpBonus(p, skill)) * 3600 / dur;
          if (!(rates[skill] >= xph)) rates[skill] = xph;
        }
      }
      if (combat) for (const e of encounters || []) {
        const f = combat.bestFight(p, e.taskId);
        if (!f) continue;
        for (const [s, x] of Object.entries(f.xpPerKill)) {
          const xph = x * f.killsPerHour;
          if (!(rates[s] >= xph)) rates[s] = xph;
        }
      }
      if (cache.u && cache.u !== p.unlocks && p.unlocks && altRates) altRates.set(p.unlocks, { key, rates });
      else cache = { key, rates, u: p.unlocks };
      return rates;
    }
    function xpHours(p, rates, xpBySkill, goal) {
      let h = 0;
      for (const [s, x] of Object.entries(xpBySkill)) {
        if (!x || !rates[s]) continue;
        h += Math.min(x, xpLeft(p, s, goal)) / rates[s];
      }
      return h;
    }
    const ALMS_TIERS = { ammo: [10, 20, 45, 70, 85], arrow: [5, 15, 40, 65, 80], food: [10, 35, 45, 55, 80] };
    const saver = (p, kind) => ALMS_TIERS[kind].filter((l) => lvl(p, "alms") >= l).length * (kind === "food" ? 0.02 : 0.05) + (kind === "arrow" ? unlockCount(p, "feathers") * R.FEATHER_SAVE : kind === "ammo" ? unlockCount(p, "shards") * R.SHARD_SAVE : unlockCount(p, "sweets") * R.SWEET_SAVE);
    function optionValue(p, opt, o = {}) {
      const rates = { ...bestRates(p, o.activitiesData) };
      if (o.goldPerHour) rates.alms = o.goldPerHour * (1 + skilling.xpBonus(p, "alms"));
      const E = o.econ;
      const t = opt.task || {};
      const parts = [];
      const add = (label, h) => {
        if (h && isFinite(h)) parts.push({ label, hours: h });
      };
      const credits = (o.creditHours || 0) * 2;
      let xp = {}, spend = 0, extra = {};
      if (opt.kind === "slay") {
        if (!combat || !combat.encById[t.taskId]) return null;
        const f = combat.bestFight(p, t.taskId);
        if (!f) return { hours: -1e3, unsafe: true, parts: [{ label: "No safe loadout", hours: -1e3 }] };
        const kills = Math.max(0, (t.killTarget || t.quantity || 0) - (t.killCount || 0));
        if (kills > (f.maxKills ?? Infinity)) return { hours: -50, unsafe: true, noFood: true, parts: [{ label: "Not enough food: you would die after ~" + f.maxKills + " of " + kills + " kills", hours: -50 }] };
        const mult = t.lucky ? 2 : 1;
        for (const [sk, x] of Object.entries(f.xpPerKill)) xp[sk] = x * kills * mult;
        spend = kills * f.secPerKill / 3600;
        const enc = combat.encById[t.taskId];
        if (E) {
          let loot = 0;
          const lootMult = mult * (1 + 2 * (f.corrupt || 0));
          const purse = 1 + unlockCount(p, "coinPurses") * R.COIN_PURSE_GOLD_BONUS_PER;
          for (const d of economyLoot(enc)) loot += E.gain(d.itemId, d.perKill * kills * lootMult * (d.itemId === "gold" ? purse : 1), d.rare ? kills / d.oneIn : 1);
          add("Drops", loot);
          const food = combat.foods(p)[0];
          const eaten = f.foodPerKill * kills * (1 - saver(p, "food"));
          if (food && eaten > 0) add("Food eaten (" + Math.round(eaten) + " " + food.itemId + ")", -eaten * E.value(food.itemId));
          if (!p.combatPotionUse || p.combatPotionUse.combat !== false) {
            const family = { melee: "melee", range: "ranged", magic: "magic" }[String(f.loadoutId || "").split("_")[0]];
            const eff = 1 + Math.min(1.2, [20, 40, 65, 95, 105, 115].filter((l) => lvl(p, "alms") >= l).length * 0.2);
            const charges = (id) => {
              const t2 = (/_t(\d+)$/.exec(id) || [])[1] | 0;
              return (t2 <= 3 ? 100 : t2 <= 7 ? 50 : 25) * eff;
            };
            const attacks = f.ttk / Math.max(0.5, f.player.interval) * kills;
            const hitsTaken = f.ttk / Math.max(0.5, f.mob.interval) * (f.mob.hitChance || 0) * kills;
            let cost = 0, n = 0;
            for (const [slot, list] of Object.entries(p.activePotions || {})) {
              const doses = slot === "defensive" ? hitsTaken : slot === family ? attacks : 0;
              for (const x of [].concat(list || [])) if (x && x.potionId && doses) {
                const used = doses / charges(x.potionId);
                cost += used * E.value(x.potionId);
                n += used;
              }
            }
            if (n) add("Potions used (~" + n.toFixed(1) + ")", -cost);
          }
          const lo = (p.equipmentLoadouts || {})[f.loadoutId] || {};
          if (lo.ammo) {
            const shots = f.ttk / Math.max(0.5, f.player.interval) * kills;
            const kind = /arrow/.test(lo.ammo) ? "arrow" : "ammo";
            const used = shots * (1 - saver(p, kind));
            add("Ammo used (" + Math.round(used) + ")", -used * E.value(lo.ammo));
          }
        }
        extra = { food: f.foodPerKill * kills, loadout: f.loadoutId, kills };
      } else {
        if (!t.skill) return null;
        const have2 = o.have || (() => Infinity);
        const rec = o.recipe && o.recipe(t.skill, t.activityId) || {};
        const input = t.input || rec.input;
        const r = skilling.taskRates(p, t, { haveInputs: input && input !== "scrap_loot" ? have2(input) : Infinity });
        if (r.xp == null || !isFinite(r.seconds)) return null;
        xp = { [t.skill]: r.xp };
        spend = r.seconds / 3600;
        const remaining = Math.max(0, (t.quantity || 0) - (t.progress || 0));
        if (E) {
          const mult = t.lucky ? 2 : 1;
          const y = o.yieldOf && o.yieldOf(t.skill, t.activityId);
          let got = 0;
          if (y && y.n >= 20) {
            for (const [id, q] of Object.entries(y.items)) if (id !== "gold") got += E.gain(id, q / y.n * r.actions * mult);
          } else {
            const out = t.output || rec.output || (t.type === "gathering" || !input ? t.activityId : null);
            if (out && out !== "scrap_loot") got += E.gain(out, remaining * (1 - r.scrapShare) * mult);
          }
          add("Items made", got);
          if (o.taskGold) {
            const g = o.taskGold({ ...t, quantity: remaining });
            if (g > 0) add("Gold paid (~" + Math.round(g) + ")", E.gain("gold", g));
          }
          if (input === "gold") {
            const gpa = y && y.n >= 10 && y.goldConsumed ? y.goldConsumed / y.n : Math.round(3 * Math.pow(1.8, t.tier || 0));
            const spent = gpa * r.actions;
            add("Gold spent (~" + Math.round(spent) + ")", -spent * E.value("gold"));
          } else if (input && input !== "scrap_loot") {
            const used = Math.min(have2(input), r.actions);
            if (used > 0) add("Inputs used (" + Math.round(used) + " " + input + ")", -used * E.value(input));
          }
        }
        if (E && t.skill === "plunder" && combat) {
          const food = combat.foods(p)[0];
          const dmg = r.actions * (1 - r.success) * ((t.tier || 0) + 1);
          if (food && dmg > 0) add("Food eaten (~" + Math.round(dmg / food.heal) + " " + food.itemId + ")", -(dmg / food.heal) * (1 - saver(p, "food")) * E.value(food.itemId));
        }
        const pet = p.pets && p.pets[t.skill];
        if (!(pet && pet.normal >= 1) && o.hoursLeft && o.hoursLeft[t.skill]) add("Pet chance", r.xp / 1e7 * 25e-4 * o.hoursLeft[t.skill]);
        if (o.hoursLeft && o.hoursLeft[t.skill]) add("Tool drop chance (estimate)", r.xp / 1e6 * 0.01 * o.hoursLeft[t.skill]);
        extra = { scrapShare: r.scrapShare };
      }
      add("XP", xpHours(p, rates, xp, o.goal));
      add("Time", -spend);
      add("Credits", credits);
      const hours = parts.reduce((s, x) => s + x.hours, 0);
      return { hours, spend, xp, parts, ...extra };
    }
    function economyLoot(enc) {
      const out = [];
      const tbl = enc.lootTable || [];
      const tot = tbl.reduce((s, e) => s + (e.weight || 0), 0);
      for (const e of tbl) {
        if (!e.itemId || !tot) continue;
        const q = Array.isArray(e.quantity) ? (e.quantity[0] + e.quantity[1]) / 2 : e.quantity || 1;
        out.push({ itemId: e.itemId, perKill: e.weight / tot * q, oneIn: tot / e.weight });
      }
      for (const d of enc.rareDrops || []) if (d.oneInChance) out.push({ itemId: d.itemId, perKill: (d.quantity || 1) / d.oneInChance, oneIn: d.oneInChance, rare: true });
      return out;
    }
    function rateAtLevel(p, skill, sd, L, bonus) {
      const pl = { ...p, skills: { ...p.skills, [skill]: { ...p.skills && p.skills[skill], level: L } } };
      let best = 0;
      for (const a of sd.activities || []) {
        if ((a.level || 1) > L) continue;
        const xph = skilling.successChance(pl, skill, a.level || 1) * a.successXP * (1 + bonus) * 3600 / skilling.durationFor(pl, skill, a.level || 1);
        if (xph > best) best = xph;
      }
      return best;
    }
    function skillHoursFrom(p, skill, xp, activitiesData) {
      const tbl = xpTable && xpTable.xpForLevel;
      const sd = activitiesData && activitiesData[skill];
      if (!tbl || !sd) return null;
      const end = XP_MAX;
      let L = 1;
      while (L < 99 && tbl[L + 1] != null && tbl[L + 1] <= xp) L++;
      const bonus = skilling.xpBonus(p, skill);
      let hrs = 0, x = xp;
      for (; L < 99 && x < end; L++) {
        const next = Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end);
        const r = rateAtLevel(p, skill, sd, L, bonus);
        if (!r) return Infinity;
        if (next > x) hrs += (next - x) / r;
        x = Math.max(x, next);
      }
      return hrs;
    }
    function rateAt(p, skill, L, activitiesData) {
      const sd = activitiesData && activitiesData[skill];
      return sd ? rateAtLevel(p, skill, sd, L, skilling.xpBonus(p, skill)) : 0;
    }
    function hoursToMax(p, activitiesData, goal, overhead, goldPerHour, guesses) {
      const qx = guesses && guesses.questXp || {};
      const key = JSON.stringify(qx) + JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level, Math.round((v.xp || 0) / 5e3)])) + JSON.stringify(overhead ? Object.values(overhead).map((x) => Math.round(x * 100)) : 0) + !!activitiesData + !!xpTable + (goldPerHour || 0) + JSON.stringify(guesses ? [guesses.delveXpPerHourGuess, guesses.fortifyXpPerHourGuess, guesses.variant] : 0);
      if (hCache.has(key)) return hCache.get(key);
      const rates = bestRates(p, activitiesData);
      const tbl = xpTable && xpTable.xpForLevel;
      let h = 0;
      const per = {};
      for (const s of Object.keys(p.skills || {})) {
        const left = Math.max(0, xpLeft(p, s, goal) - (goal ? 0 : qx[s] || 0));
        if (!left) {
          per[s] = 0;
          continue;
        }
        const oh = overhead && overhead[s] || 1;
        const sd = activitiesData && activitiesData[s];
        if (tbl && sd) {
          const bonus = skilling.xpBonus(p, s);
          const max = EXT_SKILLS.includes(s) ? 120 : 99;
          let xp = xpOf(p, s), hrs = 0;
          const end = xp + left;
          for (let L = lvl(p, s); L < max && xp < end; L++) {
            const next = Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end);
            const r = rateAtLevel(p, s, sd, L, bonus);
            if (!r) {
              hrs = Infinity;
              break;
            }
            if (next > xp) hrs += (next - xp) / r;
            xp = Math.max(xp, next);
          }
          per[s] = hrs * oh;
        } else per[s] = rates[s] ? left / rates[s] * oh : Infinity;
        if (s === "delve" && guesses && !(rates.delve > 0)) per[s] = left / guesses.delveXpPerHourGuess;
        if (s === "fortify" && guesses && !(rates.fortify > 0)) per[s] = left / fortifyRateEstimate(p);
        if (s === "alms") per[s] = goldPerHour ? left / (goldPerHour * (1 + skilling.xpBonus(p, "alms"))) : Infinity;
        if (isFinite(per[s]) && s !== "alms") h += per[s];
      }
      const val = { total: h, per };
      hCache.set(key, val);
      if (hCache.size > 12) hCache.delete(hCache.keys().next().value);
      return val;
    }
    function have(p, itemId) {
      let n = 0;
      const add = (list) => {
        if (Array.isArray(list)) for (const x of list) {
          if (x && x.itemId === itemId) n += x.qty || x.quantity || 0;
        }
        else if (list && typeof list === "object" && list[itemId]) n += typeof list[itemId] === "number" ? list[itemId] : list[itemId].qty || 0;
      };
      add(p.bank);
      add(p.inventory);
      return n;
    }
    const collectedOf = (p) => (id) => Object.values(p.collections || {}).some((c) => c && c[id]);
    return { moveSpeed, bestRates, optionValue, hoursToMax, xpLeft, have, collectedOf, skillHoursFrom, rateAt };
  }

  // src/core/economy.js
  var SCRAP_DIVISOR = 2;
  var GEM_XP = { feeble_gem: 1e3, dire_gem: 1e4, savage_gem: 25e3, fell_gem: 5e4, ancient_gem: 1e5, chaos_gem: 2e5 };
  function createEconomy({ items, skilling }) {
    items = items || {};
    function context(ctx) {
      const consumers = {};
      const producers = {};
      if (ctx.ad) for (const [skill, sd] of Object.entries(ctx.ad)) {
        if (sd.type !== "processing") continue;
        for (const a of sd.activities || []) {
          const r = ctx.recipe && ctx.recipe(skill, a.id);
          if (!r || !r.input || r.input === "scrap_loot") continue;
          (consumers[r.input] = consumers[r.input] || []).push({ skill, a, sd });
          const out = r.output || a.id;
          (producers[out] = producers[out] || []).push({ skill, a, input: r.input });
        }
      }
      const cache = {};
      const owned = (id) => {
        const u = ctx.p.unlocks || {};
        return Object.values(u).some((b) => b && typeof b === "object" && b[id]);
      };
      const lvl = (s) => ctx.p.skills && ctx.p.skills[s] && ctx.p.skills[s].level || 1;
      function useValue(itemId, depth = 0) {
        let best = 0;
        for (const c of consumers[itemId] || []) {
          if ((c.a.level || 1) > lvl(c.skill) + 10) continue;
          if (!ctx.rates[c.skill]) continue;
          const r = skilling.activityRate(ctx.p, c.skill, { ...c.a, level: Math.min(c.a.level || 1, lvl(c.skill)) });
          if (!r) continue;
          const saved = r.xpPerProgress * (1 - 1 / SCRAP_DIVISOR) / ctx.rates[c.skill];
          if (saved > best) best = saved;
        }
        const it = items[itemId];
        if (it && it.healHP && depth < 2) for (const pr of producers[itemId] || []) best = Math.max(best, useValue(pr.input, depth + 1));
        if (best > 0 && ctx.horizonHours && ctx.have) {
          const need = demandPerHour(itemId) * ctx.horizonHours;
          const have = ctx.have(itemId);
          if (need > 0 && have >= need) best *= Math.max(0.05, need / (have + 1));
        }
        return best;
      }
      function demandPerHour(itemId) {
        const n = Object.keys(ctx.ad || {}).length || 16;
        let d = 0;
        for (const c of consumers[itemId] || []) {
          if ((c.a.level || 1) > lvl(c.skill)) continue;
          const r = skilling.activityRate(ctx.p, c.skill, c.a);
          if (!r) continue;
          const unlocked = (c.sd.activities || []).filter((a) => (a.level || 1) <= lvl(c.skill)).length || 1;
          d += 1 / n * (1 / unlocked) * 3600 / r.secPerProgress;
        }
        return d;
      }
      const COMBAT = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
      function lampValue(itemId, it) {
        const combat = /combat/.test(itemId);
        let worst = Infinity;
        for (const [sk, r] of Object.entries(ctx.rates || {})) {
          if (!r || COMBAT.includes(sk) !== combat || sk === "alms") continue;
          const xp2 = ctx.p.skills && ctx.p.skills[sk] && ctx.p.skills[sk].xp;
          if (xp2 >= 5e7) continue;
          if (r < worst) worst = r;
        }
        const xp = it.xpFlat || (it.xpMultiplier ? it.xpMultiplier * 95 + (it.allSkillBonus || 0) * 95 * 10 : 0);
        return isFinite(worst) ? xp / worst : 0;
      }
      const TOOL = [5e-3, 0.01, 0.015, 0.02, 0.025], CTOOL = [0.01, 0.02, 0.03, 0.04, 0.05], MEDAL = [25e-4, 5e-3, 75e-4, 0.01, 0.0125];
      const COMBAT_SKILLS2 = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
      function unlockValue(it, itemId) {
        if (ctx.unlockHours && itemId) {
          const v = ctx.unlockHours(itemId);
          if (v != null) return v;
        }
        const tier = Math.max(0, Math.min(4, it.tier || 0));
        const all = ctx.totalHoursLeft || 0, hl = ctx.hoursLeft || {};
        if (it.unlockType === "tool") {
          if (it.unlockSkill === "all_skills") return TOOL[tier] * all;
          const sk = it.unlockSkill;
          const combatSk = COMBAT_SKILLS2.includes(sk);
          const speed = (x) => (1 + toolXPBonus(x)) / (1 - (combatSk ? 0 : toolDurationReduction(x)));
          let have = 1;
          for (const [oid, o] of Object.entries(items)) if (o && o.unlockType === "tool" && o.unlockSkill === sk && owned(oid)) have = Math.max(have, speed(o));
          const gain2 = speed(it) / have;
          const h = isFinite(hl[sk]) && hl[sk] > 0 ? hl[sk] : 0;
          return gain2 > 1 ? h * (1 - 1 / gain2) : 0;
        }
        if (it.unlockType === "medallion") return MEDAL[tier] * all;
        if (it.unlockType === "compass") return 25e-4 * all;
        return (ctx.unlockShare || 5e-4) * all;
      }
      function value(itemId) {
        const b = baseValue(itemId);
        const goals = ctx.goals;
        if (!goals) return b;
        const have = (id) => ctx.have ? ctx.have(id) : 0;
        let v = b;
        const g = goals[itemId];
        if (g && have(itemId) < g.need) v = Math.max(v, g.unit);
        for (const [out, list] of Object.entries(producers)) {
          const go = goals[out];
          if (!go || have(out) >= go.need) continue;
          if (list.some((pr) => pr.input === itemId)) v = Math.max(v, go.unit);
        }
        return v;
      }
      function baseValue(itemId) {
        if (!itemId) return 0;
        if (itemId in cache) return cache[itemId];
        let v = 0;
        const it = items[itemId];
        const goldH = ctx.almsDone || !ctx.goldPerHour ? 0 : 1 / ctx.goldPerHour;
        if (itemId === "gold") v = goldH;
        else if (it && (it.xpFlat || it.xpMultiplier)) v = lampValue(itemId, it);
        else if (GEM_XP[itemId]) v = lampValue(itemId + "_combat", { xpFlat: GEM_XP[itemId] });
        else {
          v = useValue(itemId);
          const pm = /^(.*)_potion_t(\d+)$/.exec(itemId);
          if (pm && items["unf_" + pm[1] + "_potion"]) v = Math.max(v, useValue("unf_" + pm[1] + "_potion") + (ctx.goldPerHour ? 0 : 0) + 1e-3 * (+pm[2] + 1));
          if (it && it.type === "unlock" && !owned(itemId)) v = Math.max(v, unlockValue(it, itemId));
          else if (it && it.type === "equipment" && ctx.gearUpgrade) v = Math.max(v, ctx.gearUpgrade(itemId) || 0);
          if (it && it.slot && ctx.craftCost) {
            const c = ctx.craftCost(itemId);
            if (c > 0) v = Math.max(v, c);
          }
          if (it && it.value) v = Math.max(v, it.value * (ctx.sellFactor != null ? ctx.sellFactor : 0.5) * goldH);
        }
        cache[itemId] = v;
        return v;
      }
      function gain(itemId, qty, firstChance = 1) {
        let v = qty * value(itemId);
        if (ctx.logHours && ctx.collected && itemId && itemId !== "gold" && !ctx.collected(itemId) && items[itemId]) v += Math.min(1, firstChance) * ctx.logHours;
        return v;
      }
      return { value, baseValue, gain, useValue, demandPerHour, consumers, producers };
    }
    function lootPerKill(enc) {
      const out = [];
      if (!enc) return out;
      const tbl = enc.lootTable || [];
      const tot = tbl.reduce((s, e) => s + (e.weight || 0), 0);
      for (const e of tbl) {
        if (!e.itemId || !tot) continue;
        const q = Array.isArray(e.quantity) ? (e.quantity[0] + e.quantity[1]) / 2 : e.quantity || 1;
        out.push({ itemId: e.itemId, perKill: e.weight / tot * q, oneIn: tot / e.weight });
      }
      for (const r of enc.rareDrops || []) if (r.oneInChance) out.push({ itemId: r.itemId, perKill: (r.quantity || 1) / r.oneInChance, oneIn: r.oneInChance, rare: true });
      return out;
    }
    return { context, lootPerKill };
  }

  // src/core/model.js
  function createModel({ nodes, paths, encounters, mobTypes, quests, items, raidTrees, activitiesData, xpTable, raids }) {
    const geo2 = createGeo(nodes, paths);
    const tasks = createTaskModel(geo2, encounters, quests);
    const skilling = createSkillingModel({ items: items || {}, raidTrees: raidTrees || {}, nodesById: geo2.nodesById, activitiesData: activitiesData || null });
    const combat = createCombatModel({ items: items || {}, mobTypes: mobTypes || {}, encounters, skilling });
    const valuation = createValuation({ skilling, combat, encounters, xpTable, items });
    const economy = createEconomy({ items: items || {}, skilling });
    const raidModel = createRaidModel({ raids, combat, mobTypes: mobTypes || {} });
    return {
      ...geo2,
      valuation,
      economy,
      raids: raidModel,
      raidTrees: raidTrees || {},
      xpTable: xpTable || null,
      ...tasks,
      skilling,
      combat,
      items: items || {},
      encounters: encounters || [],
      quests: quests || [],
      optimize: (start2, slots, currentPick) => optimize(geo2.travel, start2, slots, currentPick),
      routeCost: (start2, slots, order, pick) => routeCost(geo2.travel, start2, slots, order, pick)
    };
  }
  async function loadModel(fetchJson) {
    const [nodes, paths, mobs, quests, items, raidTrees] = await Promise.all([
      fetchJson("/shared/data/nodes.json"),
      fetchJson("/shared/data/paths.json"),
      fetchJson("/shared/data/mobs.json"),
      fetchJson("/shared/data/quests.json"),
      fetchJson("/shared/data/items.json"),
      fetchJson("/shared/data/raid-trees.json")
    ]);
    const xpTable = await fetchJson("/shared/data/xp-table.json").catch(() => null);
    const raids = await fetchJson("/shared/data/raids.json").catch(() => null);
    return createModel({
      nodes: nodes.nodes || nodes,
      paths,
      encounters: mobs.encounters || [],
      mobTypes: mobs.mobTypes || {},
      quests: quests.quests || [],
      items: items.items || items,
      raidTrees,
      xpTable,
      raids
    });
  }

  // src/app/settings.js
  var KEY = "swPlanner.v1";
  var LEGACY_KEY = "swRouteOpt.v1";
  var DEFAULTS = {
    allowSlay: true,
    lockQuests: true,
    lockScrolls: true,
    mode: "distance",
    logHours: 1,
    leverLocks: {},
    innerLocks: {},
    questValue: 0.1,
    goldPerHourGuess: 1e3,
    horizonHours: 100,
    creditHours: 0.01,
    unlockShare: 5e-4,
    gearUpgradeHours: 1,
    sellFactor: 0.5,
    delveXpPerHourGuess: 3e3,
    fortifyXpPerHourGuess: 3e3,
    otherGoldPerHour: 20,
    foodReserveHp: 2e3,
    combatHoursGuess: 5e3,
    potionHorizonHours: 20,
    potionStockHours: 20,
    skillTimeShare: 0.8,
    allowRerolls: true,
    typicalTaskHours: 0.4,
    maxRerolls: 3,
    rerollReserve: 50,
    autoRun: false,
    autoLevers: false,
    autoQuests: false,
    autoAlms: false,
    autoRewards: true,
    almsMinDonation: 100,
    almsExtraReserve: 0,
    lastLeverApply: 0,
    tab: "queue",
    paceMin: 0.4,
    paceMax: 1.2,
    locks: {},
    pins: {},
    collapsed: false,
    x: 16,
    y: 120,
    lastClientBuild: null
  };
  function loadSettings(storage) {
    let saved = {};
    try {
      saved = JSON.parse(storage.getItem(KEY) || storage.getItem(LEGACY_KEY) || "{}") || {};
    } catch (e) {
      saved = {};
    }
    if (saved.unlockShare === 2e-3) delete saved.unlockShare;
    const cfg = Object.assign({}, DEFAULTS, saved);
    cfg.locks = cfg.locks || {};
    cfg.pins = cfg.pins || {};
    cfg.leverLocks = cfg.leverLocks || {};
    cfg.innerLocks = cfg.innerLocks || {};
    cfg.save = () => {
      const { save, ...plain } = cfg;
      try {
        storage.setItem(KEY, JSON.stringify(plain));
      } catch (e) {
      }
    };
    return cfg;
  }

  // src/app/knowledge.js
  var KEY2 = "swPlanner.knowledge.v1";
  var PLUNDER_GOLD = { t0: 7.5, t10: 145, jackpotT0: 250, jackpotT10: 4e3, jackpotOneIn: 200 };
  var geo = (a, b, t) => a * Math.pow(b / a, Math.max(0, Math.min(10, t)) / 10);
  function goldPerSuccess(skill, tier = 0) {
    if (skill !== "plunder" && skill !== "bard") return 0;
    const g = geo(PLUNDER_GOLD.t0, PLUNDER_GOLD.t10, tier) + geo(PLUNDER_GOLD.jackpotT0, PLUNDER_GOLD.jackpotT10, tier) / PLUNDER_GOLD.jackpotOneIn;
    return skill === "bard" ? g * 195 / 297 : g;
  }
  var GOLD_PER_ACTION_EST = { plunder: 1, bard: 195 / 297 };
  function estimateTaskGold(t) {
    if (!t || !GOLD_PER_ACTION_EST[t.skill]) return 0;
    return (t.quantity || 0) * goldPerSuccess(t.skill, t.tier || 0) * (t.lucky ? 2 : 1);
  }
  function createKnowledge({ win, conn }) {
    let k = { recipes: {}, yields: {}, gold: { hours: 0, gained: 0 }, taskGold: { n: 0, actual: 0, est: 0, tasks: [] }, combat: { kills: 0, eats: 0 } };
    try {
      Object.assign(k, JSON.parse(win.localStorage.getItem(KEY2) || "{}"));
    } catch (e) {
    }
    if (!k.taskGold) k.taskGold = { n: 0, actual: 0, est: 0, tasks: [] };
    if (!k.goldV2) {
      k.gold = { hours: 0, gained: 0 };
      k.goldV2 = true;
    }
    if (!k.kills) k.kills = {};
    let dirty = false, lastT = null, lastGold = null, current = null;
    let taskTrack = null;
    let spent = 0, lastClear = null, fightTask = null;
    const save = () => {
      if (!dirty) return;
      dirty = false;
      try {
        win.localStorage.setItem(KEY2, JSON.stringify(k));
      } catch (e) {
      }
    };
    win.setInterval(save, 15e3);
    const S = conn.state;
    const goldNow = () => {
      let n = 0;
      const add = (list) => {
        if (Array.isArray(list)) {
          for (const x of list) if (x && x.itemId === "gold") n += x.qty || x.count || 0;
        }
      };
      add(S.player.bank);
      add(S.player.inventory);
      return n;
    };
    function learnTask(t) {
      if (!t || !t.skill || !t.activityId) return;
      const id = t.skill + ":" + t.activityId;
      const r = k.recipes[id] || (k.recipes[id] = {});
      let ch = false;
      if (t.input && r.input !== t.input) {
        r.input = t.input;
        ch = true;
      }
      if (t.output && r.output !== t.output) {
        r.output = t.output;
        ch = true;
      }
      if (t.type && r.type !== t.type) {
        r.type = t.type;
        ch = true;
      }
      if (ch) dirty = true;
    }
    function learnQueue() {
      for (const sl of S.taskQueue || []) for (const o of sl && sl.options || []) if (o && o.kind === "skill") learnTask(o.task);
      if (S.currentTask) {
        learnTask(S.currentTask);
        current = S.currentTask;
      }
    }
    const taskKey = (t) => t ? [t.skill, t.activityId, t.nodeId, t.quantity].join(":") : null;
    function trackTask() {
      const t = S.currentTask && S.currentTask.skill ? S.currentTask : null;
      const key = taskKey(t);
      if (taskTrack && taskTrack.key !== key) {
        const done = taskTrack.task && taskTrack.lastProgress >= (taskTrack.task.quantity || Infinity) - 1;
        const est0 = estimateTaskGold(taskTrack && taskTrack.task);
        if (done && taskTrack.gained >= 0 && est0 > 0) {
          const est = est0;
          const tg = k.taskGold;
          tg.n++;
          tg.actual += taskTrack.gained;
          tg.est += est;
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
        const dt = Math.min(6e4, now - lastT);
        k.gold.hours += dt / 36e5;
        dirty = true;
      }
      lastT = now;
      const g = goldNow();
      if (lastGold != null && g !== lastGold) {
        const inc = g - lastGold + spent;
        spent = 0;
        if (inc > 0) {
          k.gold.gained += inc;
          if (taskTrack) taskTrack.gained += inc;
        }
        dirty = true;
      } else if (lastGold != null) spent = 0;
      lastGold = g;
    }
    function goldScale() {
      const tg = k.taskGold;
      if (tg.n < 3 || tg.est <= 0) return 1;
      const w = Math.min(1, tg.n / 20);
      return 1 - w + w * (tg.actual / tg.est);
    }
    conn.onMessage((type, d) => {
      if (type === "action" && d) {
        const act = d.start && d.start.activityId ? d.start.skill + ":" + d.start.activityId : current ? current.skill + ":" + current.activityId : null;
        for (const r of d.results || []) {
          if (!r || !r.skill) continue;
          const id = current && current.skill === r.skill ? r.skill + ":" + current.activityId : act;
          if (!id) continue;
          const y = k.yields[id] || (k.yields[id] = { n: 0, items: {} });
          y.n++;
          if (r.itemId) y.items[r.itemId] = (y.items[r.itemId] || 0) + (r.itemQty || r.qty || r.amount || 1);
          if (r.gold) y.items.gold = (y.items.gold || 0) + r.gold;
          if (r.goldGained) y.items.gold = (y.items.gold || 0) + r.goldGained;
          if (r.goldConsumed) {
            y.goldConsumed = (y.goldConsumed || 0) + r.goldConsumed;
            spent += r.goldConsumed;
          }
          dirty = true;
        }
      }
      if (type === "alms_donate_result" || type === "alms_donated") {
        const a = d && (d.amount || d.goldSpent) || 0;
        spent += a;
      }
      if (type === "combat_start") {
        fightTask = d && d.encounterTaskId || null;
        lastClear = Date.now();
      }
      if (type === "combat_ended") {
        fightTask = null;
        lastClear = null;
      }
      if (type === "combat_encounter_clear") {
        k.combat.kills++;
        dirty = true;
        const now = Date.now(), id = d && d.encounterTaskId || fightTask;
        if (id && lastClear) {
          const s2 = (now - lastClear) / 1e3;
          if (s2 > 0.5 && s2 < 600) {
            const e = k.kills[id] || (k.kills[id] = { n: 0, secs: 0, eats: 0 });
            e.n++;
            e.secs += s2;
          }
        }
        lastClear = now;
      }
      if (type === "combat_eat") {
        k.combat.eats++;
        dirty = true;
        const id = fightTask;
        if (id && k.kills[id]) k.kills[id].eats++;
      }
      if (type === "game_init") {
        lastT = null;
        lastGold = null;
      }
      if (type === "action" || type === "state_update" || type === "bank_update" || type === "combat_encounter_clear") tick();
      if (type === "action" || type === "state_update" || type === "game_init") trackTask();
      if (type === "queue_update" || type === "game_init" || type === "state_update" && (d.taskQueue || d.currentTask)) learnQueue();
    });
    return {
      data: () => k,
      recipe: (skill, activityId) => k.recipes[skill + ":" + activityId] || null,
      yieldOf: (skill, activityId) => k.yields[skill + ":" + activityId] || null,
      /** Measured gold income per hour of play, or null until there is about an hour of data. */
      goldPerHour: () => k.gold.hours >= 1 ? k.gold.gained / k.gold.hours : null,
      goldHours: () => k.gold.hours,
      /** Gold a skilling task pays (whole task), scaled by what finished tasks really paid. */
      taskGold: (t) => estimateTaskGold(t) * goldScale(),
      goldScale,
      taskGoldSamples: () => k.taskGold.n,
      /** Best-option value rate (hours gained per hour of task) of each new row seen, for the reroll threshold. */
      noteRow: (sig, rate) => {
        const r = k.rows || (k.rows = { seen: {}, list: [] });
        if (r.seen[sig] || !isFinite(rate)) return;
        r.seen[sig] = 1;
        r.list.push(rate);
        if (r.list.length > 300) {
          r.list.shift();
        }
        const keys = Object.keys(r.seen);
        if (keys.length > 600) for (const x of keys.slice(0, 300)) delete r.seen[x];
        dirty = true;
      },
      /** Value rate of each option of each new row, by kind ('skill' / 'slay'), for choosing the task lane. */
      noteOption: (sig, kind, rate) => {
        const o = k.opts || (k.opts = { seen: {}, skill: [], slay: [] });
        if (!o[kind] || o.seen[sig] || !isFinite(rate)) return;
        o.seen[sig] = 1;
        o[kind].push(rate);
        if (o[kind].length > 300) o[kind].shift();
        const keys = Object.keys(o.seen);
        if (keys.length > 1200) for (const x of keys.slice(0, 600)) delete o.seen[x];
        dirty = true;
      },
      optionRates: (kind) => (k.opts && k.opts[kind] || []).slice(),
      killStats: () => k.kills || {},
      rowRates: () => (k.rows && k.rows.list || []).slice(),
      reset: () => {
        k = { recipes: k.recipes, yields: {}, gold: { hours: 0, gained: 0 }, combat: { kills: 0, eats: 0 } };
        dirty = true;
        save();
      }
    };
  }

  // src/app/questManager.js
  var MAX_ACTIVE = 5;
  function questStatus(q, p, questState, m) {
    const lv = (s) => p.skills && p.skills[s] && p.skills[s].level || 1;
    const done = new Set(questState && questState.completed || []);
    const missing = [];
    for (const [s, l] of Object.entries(q.levelRequirements || {})) if (lv(s) < l) missing.push(s + " " + l);
    for (const id of q.questRequirements || []) if (!done.has(id)) missing.push("quest " + id);
    if (q.totalLevelRequirement) {
      const tot = Object.values(p.skills || {}).reduce((a, v) => a + (v.level || 1), 0);
      if (tot < q.totalLevelRequirement) missing.push("total level " + q.totalLevelRequirement);
    }
    if (q.questCountRequirement && done.size < q.questCountRequirement) missing.push(q.questCountRequirement + " quests done");
    const owned = (id) => Object.values(p.unlocks || {}).some((b) => b && typeof b === "object" && b[id]);
    for (const id of q.unlockRequirements || []) if (!owned(id)) missing.push(id);
    const blocked = [];
    const slay = lv("slay");
    for (const st of q.steps || []) {
      if (st.type === "kill") {
        const e = m && m.combat && m.combat.encById[st.mobId];
        const req = e ? e.slayRequired || 1 : Infinity;
        if (slay < req) blocked.push("kill " + st.mobId + " (Slay " + (isFinite(req) ? req : "?") + ")");
      }
      if (st.type === "raid") {
        const r = m && m.raids && m.raids.list.find((x) => x.id === st.raidId);
        if (!r || slay < (r.slayLevelRequired || 1)) blocked.push("raid " + st.raidId);
      }
    }
    return { canStart: !missing.length, missing, doableNow: !blocked.length, blocked };
  }
  var qrMemo = { key: null, val: null };
  function questRewardsLeft(m, questState) {
    const done = new Set(questState && questState.completed || []);
    const key = (m.quests || []).length + ":" + done.size;
    if (qrMemo.key === key && qrMemo.m === m) return qrMemo.val;
    const out = { xp: {}, gold: 0, credits: 0, items: {}, quests: 0 };
    for (const q of m.quests || []) {
      if (done.has(q.id)) continue;
      const rw = q.rewards || {};
      out.quests++;
      for (const [sk, x] of Object.entries(rw.xp || {})) out.xp[sk] = (out.xp[sk] || 0) + x;
      for (const it of rw.items || []) {
        if (it.itemId === "gold") out.gold += it.quantity || 0;
        else out.items[it.itemId] = (out.items[it.itemId] || 0) + (it.quantity || 1);
      }
      out.credits += rw.rerollCredits || 0;
    }
    qrMemo = { key, m, val: out };
    return out;
  }
  function createQuestManager({ conn, cfg, planner, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    function rewardHours(m, ctx, q) {
      const p = S.player, rw = q.rewards || {};
      let h = 0;
      const almsBonus = 1 + Math.min(1, [25, 50, 75, 100].filter((l) => (p.skills.alms && p.skills.alms.level || 1) >= l).length * 0.25);
      for (const [sk, xp] of Object.entries(rw.xp || {})) {
        const left = m.valuation.xpLeft(p, sk);
        const r = ctx.rates[sk];
        if (r > 0) h += Math.min(xp * almsBonus, left) / r;
      }
      for (const it of rw.items || []) h += ctx.econ.gain(it.itemId, it.quantity || 1);
      for (const id of rw.unlocks || []) h += m.items[id] ? ctx.econ.value(id) || 0.5 : 0.5;
      h += (rw.rerollCredits || 0) * (ctx.o.creditHours || 0);
      return h;
    }
    function advise(m) {
      const qs = S.quests || {}, p = S.player;
      const ctx = planner.valueContext(m);
      if (!ctx || !m.quests || !p || !p.skills) return null;
      const active = qs.active || {}, done = new Set(qs.completed || []);
      const claim = [];
      for (const [id, st] of Object.entries(active)) {
        const q = m.quests.find((x) => x.id === id);
        if (q && (st.currentStep || 0) >= q.steps.length && !st.rewardClaimed) claim.push({ id, name: q.name });
      }
      const open = MAX_ACTIVE - Object.keys(active).length + claim.length;
      const candidates = [];
      for (const q of m.quests) {
        if (done.has(q.id) || active[q.id]) continue;
        const st = questStatus(q, p, qs, m);
        if (!st.canStart || !st.doableNow) continue;
        const hrs = rewardHours(m, ctx, q);
        candidates.push({ id: q.id, name: q.name, steps: q.steps.length, hours: hrs, perStep: hrs / Math.max(1, q.steps.length), unlocks: q.rewards && q.rewards.unlocks || [] });
      }
      candidates.sort((a, b) => b.perStep - a.perStep);
      return { claim, start: candidates.slice(0, Math.max(0, open)), candidates: candidates.slice(0, 10), activeCount: Object.keys(active).length };
    }
    async function apply(m) {
      const a = advise(m);
      if (!a) return 0;
      let n = 0;
      for (const c of a.claim) {
        await pace();
        status("Claiming quest " + c.name + "\u2026");
        conn.send("quest_claim_reward", { questId: c.id });
        n++;
      }
      for (const c of a.start) {
        await pace();
        status("Starting quest " + c.name + "\u2026");
        conn.send("quest_begin", { questId: c.id });
        n++;
      }
      if (n) status("Quests: " + a.claim.length + " claimed, " + a.start.length + " started.");
      return n;
    }
    return { advise, apply };
  }

  // src/app/unlockValue.js
  var UNLOCK_BUCKETS = {
    tool: "tools",
    feather: "feathers",
    shard: "shards",
    sweet: "sweets",
    blueprint: "blueprints",
    conduit: "conduits",
    medallion: "medallions",
    compass: "compasses",
    relic: "relics",
    glyph: "glyphs",
    tablet: "tablets",
    banner: "banners",
    ledger: "ledgers",
    beacon: "beacons",
    satchel: "satchels",
    spice: "spices",
    notes: "notes",
    corruption: "corruptions",
    hotsauce: "hotsauces",
    coin_purse: "coinPurses",
    looters_sack: "lootersSacks",
    barter_charm: "barterCharms",
    queue_row: "queueRows",
    queue_insert: "queueInserts",
    lucky_stamp: "luckyStamps",
    bounty_seal: "bountySeals",
    masters_writ: "mastersWrits",
    fourth_option: "fourthOptions",
    globe: "globes",
    quest_cape: "questCape",
    almanac: "almanacs",
    ancient_shard: "ancientShards",
    ancient_slate: "ancientShards",
    chaos_shard: "chaosShards",
    chaos_slate: "chaosShards"
  };
  function bestOfN(sorted, n) {
    const N = sorted.length;
    if (!N) return 0;
    let e = 0, prev = 0;
    for (let i = 1; i <= N; i++) {
      const c = Math.pow(i / N, n / 3);
      e += sorted[i - 1] * (c - prev);
      prev = c;
    }
    return e;
  }
  function createUnlockValuer({ cfg, knowledge }) {
    const memo = /* @__PURE__ */ new Map();
    const queue = /* @__PURE__ */ new Map();
    let busy = false;
    const last = /* @__PURE__ */ new Map();
    function pump() {
      if (busy) return;
      const next = queue.entries().next();
      if (next.done) return;
      const [key, job] = next.value;
      queue.delete(key);
      busy = true;
      setTimeout(() => {
        try {
          const v = compute(job.ctx, job.id, key);
          last.set(job.id, v);
        } catch (e) {
        }
        busy = false;
        pump();
      }, 50);
    }
    function hours(ctx, id) {
      const { m, p } = ctx;
      const it = m.items[id];
      const bucket = it && UNLOCK_BUCKETS[it.unlockType];
      if (!bucket) return null;
      if (p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]) return 0;
      const key = id + "|" + Object.values(p.skills || {}).map((s) => Math.floor((s.level || 1) / 5)).join("") + "|" + Object.values(p.unlocks || {}).reduce((a, b) => a + Object.keys(b || {}).length, 0);
      if (memo.has(key)) return memo.get(key);
      if (!queue.has(key)) {
        queue.set(key, { ctx, id });
        pump();
      }
      return last.has(id) ? last.get(id) : null;
    }
    function compute(ctx, id, key) {
      const { m, p, V, hm } = ctx;
      const it = m.items[id];
      const bucket = UNLOCK_BUCKETS[it.unlockType];
      const p2 = { ...p, unlocks: { ...p.unlocks || {}, [bucket]: { ...p.unlocks && p.unlocks[bucket] || {}, [id]: true } } };
      const total = hm.total || 0;
      const per = hm.per || {};
      const combatH = Math.max(["strike", "heft", "sight", "draw", "focus", "surge"].reduce((a, s) => a + (per[s] || 0), 0), per.life || 0, per.slay || 0);
      const walk = cfg.walkShare != null ? cfg.walkShare : 0.25;
      const type = it.unlockType;
      let h = 0;
      try {
        const h1 = V.hoursToMax(p2, ctx.ad, null, null, ctx.g.goldPerHour, { ...ctx.guesses, variant: id }).total;
        if (isFinite(h1)) h += Math.max(0, total - h1);
      } catch (e) {
      }
      const s0 = V.moveSpeed(p), s1 = V.moveSpeed(p2);
      if (s1 > s0) h += total * walk * (1 - s0 / s1);
      if (type === "coin_purse") {
        const n = unlockCount(p, "coinPurses");
        const share = 1 - (1 + R.COIN_PURSE_GOLD_BONUS_PER * n) / (1 + R.COIN_PURSE_GOLD_BONUS_PER * (n + 1));
        h += (ctx.g.almsHours || 0) * share * (ctx.g.weight != null ? ctx.g.weight : 1);
      }
      if (type === "spice" || type === "sweet") {
        const fh = ctx.foodHours || 0;
        if (type === "spice") {
          const n = unlockCount(p, "spices");
          h += fh * (1 - (1 + R.SPICE_FOOD_HEAL_BONUS * n) / (1 + R.SPICE_FOOD_HEAL_BONUS * (n + 1)));
        } else h += fh * R.SWEET_SAVE;
      }
      if (type === "feather") h += (ctx.ammoHours && ctx.ammoHours.arrow || 0) * R.FEATHER_SAVE;
      if (type === "shard") h += (ctx.ammoHours && ctx.ammoHours.missile || 0) * R.SHARD_SAVE;
      const rates = (knowledge && knowledge.rowRates() || []).filter(isFinite).sort((a, b) => a - b);
      if (rates.length >= 10) {
        const e3 = bestOfN(rates, 3), e4 = bestOfN(rates, 4), top = rates[Math.floor(rates.length * 0.95)];
        const tasks = ctx.tasksLeft || 0, th = ctx.taskHours || cfg.typicalTaskHours || 0.4, days = total / 24;
        if (type === "fourth_option") h += tasks * R.FOURTH_OPTION_CHANCE * (e4 - e3) * th;
        if (type === "queue_row") h += tasks * (bestOfN(rates, 3 * 6 / 5) - e3) * th;
        if (type === "queue_insert") h += tasks * (bestOfN(rates, 3.3) - e3) * th;
        if (type === "lucky_stamp") h += days * e3 * th;
        if (type === "bounty_seal") h += days * th * walk;
        if (type === "masters_writ") h += days * Math.max(0, top - e3) * th;
        if (type === "relic") {
          const kind = it.relicKind;
          if (kind === "lucky_protractor") h += tasks * 1e-3 * e3 * th;
          if (kind === "questing_sextant") h += tasks * 0.025 * (cfg.questValue || 0.1) * th;
        }
      }
      if (type === "satchel") {
        const inv = 28 + 4 * unlockCount(p, "satchels");
        h += total * walk * 0.5 * (1 - inv / (inv + 4));
      }
      if (type === "globe") {
        const g = R.GLOBE_OF_SKILLS[id] || {};
        h += total * walk * 0.5 * (g.autoBankPct || 0) / 100;
        const proc = ["cook", "smith", "craft", "imbue", "brew"].reduce((a, s) => a + (per[s] || 0), 0);
        h += proc * (g.autoProcessPct || 0) / 100 * R.GLOBE_AUTO_PROCESS_XP_SHARE;
      }
      if (type === "almanac") h += (per[it.almanacSkill] || 0) * 0.05;
      if (type === "notes" || type === "barter_charm") h += (per.barter || 0) * R.TRADER_NOTES_MARGIN_BONUS;
      if (type === "looters_sack") h += (per.discover || 0) * 0.02 * R.LOOTERS_SACK_CHEST_QTY_PER * 10;
      memo.set(key, h);
      if (memo.size > 600) memo.delete(memo.keys().next().value);
      return h;
    }
    return { hours, bestOfN };
  }

  // src/app/routePlanner.js
  function createRoutePlanner({ conn, cfg, getModel, status, knowledge }) {
    const unlockValuer = createUnlockValuer({ cfg, knowledge });
    const S = conn.state;
    function headOption() {
      if (S.currentTask) return { kind: "skill", task: S.currentTask };
      if (S.slayTask && S.slayTask.active) return { kind: "slay", task: S.slayTask.active };
      return null;
    }
    function headNode(m) {
      if (S.currentTask && S.currentTask.nodeId) return S.currentTask.nodeId;
      const h = headOption();
      return h ? m.nodeOfOption(h) : null;
    }
    function headKey() {
      const t = S.currentTask, a = S.slayTask && S.slayTask.active;
      return JSON.stringify([t && t.activityId + t.nodeId, a && a.taskId]);
    }
    function filledSlots() {
      const q = S.taskQueue || [];
      const out = [];
      for (const sl of q) {
        if (!sl || !sl.options || !sl.options.length || !sl.options.some((o) => o && o.task)) break;
        out.push(sl);
      }
      return out;
    }
    function describeOption(m, opt) {
      const t = opt.task || {};
      const node = m.nodeOfOption(opt);
      const nodeName = node && m.nodesById[node] ? m.nodesById[node].name : node || "?";
      let name;
      if (opt.kind === "slay") {
        const e = m.encById[t.taskId];
        name = "Kill " + (t.killTarget || t.quantity || "") + " " + (e && e.name || t.mobName || t.taskId || "mob");
      } else if (t.skill) {
        name = t.skill.charAt(0).toUpperCase() + t.skill.slice(1) + " " + (t.quantity || "") + " " + (t.activityName || t.activityId || "");
      } else name = t.activityName || t.activityId || "?";
      if (t.tier !== void 0 && t.tier !== null) name = "[T" + t.tier + "] " + name;
      return { name: name.replace(/\s+/g, " ").trim(), nodeName, node };
    }
    function analyse(m) {
      if (m.setTeleport) m.setTeleport(S.player && S.player.activePotions && S.player.activePotions.teleport);
      const rows = filledSlots().map((sl, i) => {
        const sig = m.slotSig(sl);
        const opts = sl.options.map((o, k) => ({
          k,
          opt: o,
          key: m.optKey(o),
          ...describeOption(m, o),
          quests: m.questStepsFor(o, S.quests),
          scrolls: m.scrollStepsFor(o, S.scrolls),
          auto: false,
          slay: o.kind === "slay",
          selected: (sl.selectedIndex || 0) === k
        }));
        const user = opts.find((o) => o.key === cfg.locks[sig]);
        return { index: i, sig, opts, user, chainOpts: null, chainNotes: [], preds: [], pinned: !!cfg.pins[sig] };
      });
      const head = headOption();
      const matches = (o, chain, step) => chain.kind === "quest" ? m.questStepsFor(o, S.quests).some((q) => q.questId === chain.id && q.step === step) : m.scrollStepsFor(o, S.scrolls).some((q) => q.scrollId === chain.id && q.step === step);
      for (const chain of m.chainsFor(S.quests, S.scrolls, cfg.lockQuests, cfg.lockScrolls)) {
        let prev = -1;
        const used = /* @__PURE__ */ new Set();
        for (let si = 0; si < chain.steps.length; si++) {
          const step = chain.steps[si];
          if (si === 0 && head && matches(head, chain, step)) continue;
          let pickRow = -1, pickOpts = null;
          for (const r2 of rows) {
            if (used.has(r2.index)) continue;
            let cand = r2.opts.filter((o) => matches(o.opt, chain, step));
            if (r2.user) cand = cand.filter((o) => o.key === r2.user.key);
            if (r2.chainOpts) cand = cand.filter((o) => r2.chainOpts.some((x) => x.k === o.k));
            if (!cand.length) continue;
            if (pickRow < 0 || cand.some((o) => o.selected) && !pickOpts.some((o) => o.selected)) {
              pickRow = r2.index;
              pickOpts = cand;
            }
          }
          if (pickRow < 0) break;
          const r = rows[pickRow];
          used.add(pickRow);
          r.chainOpts = pickOpts;
          r.chainNotes.push(chain.label + " step " + (step + 1) + "/" + chain.total);
          if (prev >= 0 && r.preds.indexOf(prev) === -1) r.preds.push(prev);
          prev = pickRow;
        }
      }
      for (const r of rows) {
        let allowed;
        if (r.user) allowed = [r.user];
        else if (r.chainOpts) {
          allowed = r.chainOpts;
          allowed.forEach((o) => {
            o.auto = true;
          });
        } else {
          allowed = cfg.allowSlay ? r.opts : r.opts.filter((o) => !o.slay);
          if (!allowed.length) allowed = r.opts.filter((o) => o.selected);
        }
        allowed = allowed.filter((o) => o.node);
        if (!allowed.length) allowed = r.opts.filter((o) => o.selected);
        if (!allowed.length) allowed = [r.opts[0]];
        r.allowed = allowed;
        r.userKey = r.user ? r.user.key : null;
      }
      return rows;
    }
    function goldRatesBySkill(m, p, ad, overhead = {}) {
      const goldPerHour = {};
      const xpT = m.xpTable && m.xpTable.xpForLevel;
      const gpaAt = (sk, a) => {
        const y = knowledge && knowledge.yieldOf(sk, a.id);
        return y && y.n >= 20 && y.items.gold ? y.items.gold / y.n : estimateTaskGold({ skill: sk, tier: a.tier || 0, quantity: 1 }) * (knowledge ? knowledge.goldScale() : 1);
      };
      const atLevel = (sk, sd, L) => {
        const pl = { ...p, skills: { ...p.skills, [sk]: { ...p.skills[sk] || {}, level: L } } };
        let best = null;
        for (const a of sd.activities || []) {
          if ((a.level || 1) > L) continue;
          const r = m.skilling.activityRate(pl, sk, a);
          if (!r) continue;
          const oh = overhead[sk] || 1;
          const gph = gpaAt(sk, a) * 3600 / (r.secPerProgress * oh);
          if (!best || gph > best.gph) best = { gph, xph: r.xpPerProgress * 3600 / (r.secPerProgress * oh) };
        }
        return best;
      };
      for (const sk of Object.keys(GOLD_PER_ACTION_EST)) {
        const sd = ad[sk];
        if (!sd) continue;
        const L0 = p.skills[sk] && p.skills[sk].level || 1;
        let hrs = 0, gold = 0;
        if (xpT) {
          let xp = p.skills[sk] && p.skills[sk].xp || 0;
          for (let L = L0; L < 99; L++) {
            const b = atLevel(sk, sd, L);
            if (!b || !b.xph) break;
            const next = xpT[L + 1];
            if (next == null || next <= xp) {
              continue;
            }
            const h = (next - xp) / b.xph;
            hrs += h;
            gold += h * b.gph;
            xp = next;
          }
        }
        const now = atLevel(sk, sd, L0);
        goldPerHour[sk] = hrs > 0 ? gold / hrs : now ? now.gph : 0;
      }
      return goldPerHour;
    }
    let goldMemo = { key: null, val: null, at: 0 };
    function goldModel(m, p, ad) {
      const gk = JSON.stringify([Object.values(p.skills || {}).map((v) => v.level), S.customState && S.customState.weights && S.customState.weights.skills, knowledge && knowledge.goldScale(), knowledge && Math.round(knowledge.goldPerHour() || 0)]);
      if (goldMemo.key === gk && Date.now() - goldMemo.at < 6e4) return goldMemo.val;
      goldMemo = { key: gk, val: goldModelRaw(m, p, ad), at: Date.now() };
      return goldMemo.val;
    }
    function goldModelRaw(m, p, ad) {
      const V = m.valuation;
      const by = goldRatesBySkill(m, p, ad);
      const w = S.customState && S.customState.weights && S.customState.weights.skills || {};
      const keys = Object.keys(w).filter((k) => k !== "luck");
      const z = keys.reduce((a, k) => a + Math.pow(1.25, w[k] || 0), 0) || 1;
      let perHour = cfg.otherGoldPerHour;
      for (const [k, g] of Object.entries(by)) perHour += cfg.skillTimeShare * (k in w ? Math.pow(1.25, w[k] || 0) / z : 1 / 16) * g;
      const measured = knowledge && knowledge.goldPerHour();
      const almsXp = p.skills.alms && p.skills.alms.xp || 0;
      const qr = questRewardsLeft(m, S.quests);
      const almsHours = Math.max(0, 5e7 - almsXp - (qr.xp.alms || 0) - qr.gold) / (perHour * (1 + m.skilling.xpBonus(p, "alms")));
      const rest = V.hoursToMax(p, ad, null, null, null, { ...cfg, questXp: qr.xp }).total;
      const weight = almsHours >= rest ? 1 : Math.pow(almsHours / Math.max(rest, 1), 2);
      return {
        goldPerHour: perHour,
        measuredNow: measured || null,
        bySkill: by,
        measured: !!measured,
        almsHours,
        restHours: rest,
        weight,
        goldValuePerHour: weight > 0 ? perHour / weight : 0,
        finishHours: Math.max(rest, almsHours),
        scale: knowledge ? knowledge.goldScale() : 1,
        samples: knowledge ? knowledge.taskGoldSamples() : 0
      };
    }
    let ctxMemo = { at: 0, val: null, key: null };
    let goalValues = null;
    function setGoals(g) {
      goalValues = g;
      ctxMemo.val = null;
    }
    let craftCostFn = null;
    function setCraftCost(fn) {
      craftCostFn = fn;
      ctxMemo.val = null;
    }
    function valueContext(m) {
      const ck = JSON.stringify([cfg.logHours, cfg.horizonHours, cfg.mode, (S.player && S.player.bank || []).length]);
      if (ctxMemo.val && ctxMemo.key === ck && Date.now() - ctxMemo.at < 15e3) return ctxMemo.val;
      const v = valueContextRaw(m);
      ctxMemo = { at: Date.now(), val: v, key: ck };
      return v;
    }
    function valueContextRaw(m) {
      const V = m.valuation, p = S.player;
      if (!V || !p || !p.skills) return null;
      const ad = m.skilling.getActivitiesData();
      if (!ad) return null;
      const g = goldModel(m, p, ad);
      const goldPerHour = g.goldValuePerHour;
      const rates = { ...V.bestRates(p, ad), alms: goldPerHour };
      const recipe = knowledge ? knowledge.recipe : () => null;
      const have = (id) => V.have(p, id);
      const collected = V.collectedOf(p);
      const almsDone = (p.skills.alms && p.skills.alms.xp || 0) >= 5e7;
      const guesses = { ...cfg, questXp: questRewardsLeft(m, S.quests).xp };
      const hm = V.hoursToMax(p, ad, null, null, g.goldPerHour, guesses);
      const hoursLeft = hm.per;
      const bestTier = {};
      for (const lo of Object.values(p.equipmentLoadouts || {})) for (const [slot, id] of Object.entries(lo || {})) {
        const it = m.items[id];
        if (it) bestTier[slot] = Math.max(bestTier[slot] || 0, it.tier || 0);
      }
      const gearUpgrade = (id) => {
        const it = m.items[id];
        if (!it || !it.slot) return 0;
        const d = (it.tier || 0) - (bestTier[it.slot] || 0);
        return d > 0 ? d * cfg.gearUpgradeHours : 0;
      };
      const per = hm.per || {};
      const combatH = Math.max(["strike", "heft", "sight", "draw", "focus", "surge"].reduce((a, s2) => a + (per[s2] || 0), 0), per.life || 0, per.slay || 0);
      let ref = null;
      const st = S.slayTask || {};
      const refId = st.active && st.active.taskId || ((st.queue || []).map((r) => (r.options || [])[r.selectedIndex || 0]).find((o) => o && o.taskId) || {}).taskId;
      try {
        ref = refId ? m.combat.bestFight(p, refId) : null;
      } catch (e) {
        ref = null;
      }
      const unlockCtx = { m, p, ad, V, hm, g, guesses, foodHours: 0, ammoHours: {}, tasksLeft: 0, taskHours: cfg.typicalTaskHours };
      const unlockHours = (id) => unlockValuer.hours(unlockCtx, id);
      const econ = m.economy.context({
        p,
        ad,
        rates,
        goldPerHour,
        have,
        collected,
        logHours: cfg.logHours,
        recipe,
        horizonHours: hm.total || cfg.horizonHours,
        almsDone,
        goals: goalValues,
        craftCost: craftCostFn,
        totalHoursLeft: hm.total,
        hoursLeft: hm.per,
        unlockShare: cfg.unlockShare,
        gearUpgrade,
        sellFactor: cfg.sellFactor,
        unlockHours
      });
      unlockCtx.econ = econ;
      if (ref && isFinite(ref.secPerKill)) {
        const food = m.combat.foods(p)[0];
        const heal = food && food.heal || 6;
        const foodId = food && food.itemId || "shrimp";
        unlockCtx.foodHours = combatH * (ref.dmgPerKill / heal) * (3600 / ref.secPerKill) * Math.max(1e-3, econ.baseValue(foodId) || 20 / 3600);
        const shots = combatH / 3 * 3600 / Math.max(0.5, ref.player && ref.player.interval || 2.4);
        unlockCtx.ammoHours = { arrow: shots * Math.max(5e-4, econ.baseValue("leather_arrow") || 0), missile: shots * Math.max(5e-4, econ.baseValue("dim_missile") || 0) };
      }
      const rp = rerollPolicy(m, hm.total);
      unlockCtx.tasksLeft = rp.tasksLeft;
      return {
        p,
        ad,
        econ,
        rates,
        speed: V.moveSpeed(p),
        goldMeasured: !!(knowledge && knowledge.goldPerHour()),
        gold: g,
        o: { activitiesData: ad, econ, goldPerHour, hoursLeft, taskGold: knowledge ? knowledge.taskGold : null, yieldOf: knowledge ? knowledge.yieldOf : null, recipe, have, creditHours: rerollPolicy(m, hm.total).creditHours ?? cfg.creditHours, logHours: cfg.logHours, collectedOf: collected }
      };
    }
    function valueOptions(m, rows) {
      const c = valueContext(m);
      if (!c) return false;
      const vigorRate = c.rates.vigor;
      const vigorBack = vigorRate ? Math.min(0.9, 3600 / 500 * c.speed / vigorRate) : 0;
      const perHour = 3600 * c.speed / (1 - vigorBack);
      for (const r of rows) {
        for (const opt of r.opts) {
          let v = null;
          try {
            v = m.valuation.optionValue(c.p, opt.opt, c.o);
          } catch (e) {
            v = null;
          }
          opt.value = v;
          opt.extra = v ? -v.hours * perHour : 0;
        }
        const rate = (o) => o.value && o.value.spend > 0 ? o.value.hours / o.value.spend : -Infinity;
        r.bestRate = Math.max(...(r.allowed || r.opts).map(rate));
        if (knowledge && isFinite(r.bestRate)) knowledge.noteRow(r.sig, r.bestRate);
        if (knowledge && knowledge.noteOption) r.opts.forEach((o, i) => {
          const k2 = o.opt && o.opt.kind;
          if (k2 === "skill" || k2 === "slay") knowledge.noteOption(r.sig + ":" + i, k2, rate(o));
        });
      }
      return { speed: c.speed / (1 - vigorBack), vigorBack };
    }
    function buildPlan(m) {
      const rows = analyse(m);
      const start2 = headNode(m);
      const val = cfg.mode === "value" ? valueOptions(m, rows) : false;
      const ex = (o) => val ? o.extra || 0 : 0;
      const slots = rows.map((r, i) => ({
        allowed: r.allowed.map((o) => ({ optIndex: o.k, node: o.node, extra: ex(o) })),
        pinnedAt: r.pinned ? i : null,
        preds: r.preds.slice()
      }));
      const curPick = {};
      rows.forEach((r, i) => {
        const s = r.opts.find((o) => o.selected);
        curPick[i] = s ? s.k : 0;
      });
      const curSlots = rows.map((r) => ({ allowed: r.opts.map((o) => ({ optIndex: o.k, node: o.node, extra: ex(o) })) }));
      const currentCost = m.routeCost(start2, curSlots, rows.map((r, i) => i), curPick);
      const res = m.optimize(start2, slots, curPick);
      if (!res) return { rows, error: "No valid order fits your locks, pins and quest order." };
      const placed = /* @__PURE__ */ new Set();
      const currentValid = rows.every((r, i) => {
        const ok = r.allowed.some((o) => o.k === curPick[i]) && slots[i].preds.every((p) => placed.has(p));
        placed.add(i);
        return ok;
      });
      const same = res.order.every((s, i) => s === i) && res.order.every((s) => res.pick[s] === curPick[s]);
      const plain = rows.map((r) => ({ allowed: r.opts.map((o) => ({ optIndex: o.k, node: o.node })) }));
      const walk = m.routeCost(start2, plain, res.order, res.pick), walkNow = m.routeCost(start2, plain, rows.map((r, i) => i), curPick);
      const hours = (pk) => val ? rows.reduce((h, r, i) => {
        const op = r.opts.find((x) => x.k === pk[i]);
        return h + (op && op.value && op.value.hours || 0);
      }, 0) : null;
      return {
        rows,
        start: start2,
        currentCost,
        currentValid,
        same,
        cost: res.cost,
        order: res.order,
        pick: res.pick,
        headKey: headKey(),
        mode: val ? "value" : "distance",
        walk,
        walkNow,
        speed: val ? val.speed : null,
        valueHours: hours(res.pick),
        valueHoursNow: hours(curPick),
        valueFallback: cfg.mode === "value" && !val
      };
    }
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    const run = { active: false, stop: false };
    async function applyPlan(m, plan) {
      const targetSigs = plan.order.map((i) => plan.rows[i].sig);
      const wantKey = {};
      plan.order.forEach((i) => {
        wantKey[plan.rows[i].sig] = plan.rows[i].opts[plan.pick[i]].key;
      });
      const sigSet = targetSigs.slice().sort().join("|");
      const guard = () => {
        if (run.stop) throw new Error("Stopped.");
        if (headKey() !== plan.headKey) throw new Error("CHANGED");
        const now = filledSlots().map((s) => m.slotSig(s));
        if (now.slice().sort().join("|") !== sigSet) throw new Error("CHANGED");
        return now;
      };
      let steps = 0;
      for (const sig of targetSigs) {
        const now = guard();
        const idx = now.indexOf(sig);
        const sl = S.taskQueue[idx];
        const k = sl.options.findIndex((o) => m.optKey(o) === wantKey[sig]);
        if (k < 0 || (sl.selectedIndex || 0) === k) continue;
        await pace();
        guard();
        status("Selecting option " + (k + 1) + " on row " + (idx + 2) + "\u2026");
        conn.send("task_queue_select", { slotIndex: idx, optionIndex: k });
        await conn.waitFor(() => {
          const q = S.taskQueue || [];
          return q[idx] && m.slotSig(q[idx]) === sig && (q[idx].selectedIndex || 0) === k;
        }, 5e3);
        steps++;
      }
      for (let p = 0; p < targetSigs.length; p++) {
        const now = guard();
        let cur = -1;
        for (let i = p; i < now.length; i++) if (now[i] === targetSigs[p]) {
          cur = i;
          break;
        }
        if (cur < 0 || cur === p) continue;
        await pace();
        guard();
        status("Moving row " + (cur + 2) + " to row " + (p + 2) + "\u2026");
        const queueSig = (S.taskQueue || []).map((s) => m.slotSig(s));
        conn.send("task_queue_reorder", { fromSlot: cur, toSlot: p, queueSig });
        await conn.waitFor(() => filledSlots().map((s) => m.slotSig(s))[p] === targetSigs[p], 5e3);
        steps++;
      }
      return steps;
    }
    function rerollPolicy(m, finishHours) {
      const creditsNow = S.customState && S.customState.rerollCredits || S.player.rerollCredits || 0;
      const questCredits = questRewardsLeft(m, S.quests).credits;
      const credits = creditsNow + questCredits;
      if (finishHours == null) {
        const ad = m.skilling.getActivitiesData();
        finishHours = ad ? goldModel(m, S.player, ad).finishHours : 2e4;
      }
      const th = (S.customState && S.customState.taskHistory || []).map((t) => t.timestamp).filter(Boolean).sort((a, b) => a - b);
      const span = th.length > 5 ? (th[th.length - 1] - th[0]) / 36e5 : 0;
      const tph = span > 1 ? Math.min(10, (th.length - 1) / span) : 2;
      const tasksLeft = Math.max(1e3, tph * (finishHours || 2e4));
      const share = Math.min(0.5, 1 / 5 + Math.max(0, credits - cfg.rerollReserve) / 5 / tasksLeft);
      const rates = knowledge ? knowledge.rowRates() : [];
      const sorted = rates.slice().sort((a, b) => a - b);
      const q = sorted.length >= 30 ? sorted[Math.floor(share * (sorted.length - 1))] : null;
      const mean = sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : null;
      let creditHours = null;
      if (q != null) {
        const low = sorted.slice(0, Math.max(1, Math.floor(share * sorted.length)));
        const lowMean = low.reduce((a, b) => a + b, 0) / low.length;
        creditHours = Math.max(0, (mean - lowMean) * cfg.typicalTaskHours) / 5;
      }
      return { credits, creditsNow, questCredits, share, threshold: q, mean, samples: sorted.length, tasksLeft, creditHours };
    }
    function rerollCandidates(m, rows) {
      if (cfg.mode !== "value" || !cfg.allowRerolls) return [];
      if (!valueOptions(m, rows)) return [];
      const best = rows.map((r) => r.bestRate);
      const pol = rerollPolicy(m);
      if (pol.threshold == null) return [];
      const out = [];
      rows.forEach((r, i) => {
        if (r.user || r.pinned || r.chainOpts || r.opts.some((o) => o.quests.length || o.scrolls.length)) return;
        if (best[i] < pol.threshold) out.push({ index: i, best: best[i], typical: pol.mean });
      });
      out.sort((a, b) => a.best - b.best);
      const allowedN = Math.max(0, Math.min(cfg.maxRerolls, Math.floor((pol.creditsNow - cfg.rerollReserve) / 5)));
      return out.slice(0, allowedN);
    }
    async function doRerolls(m) {
      const rows = analyse(m);
      const cands = rerollCandidates(m, rows);
      let n = 0;
      for (const c of cands) {
        if (run.stop) break;
        const sig = rows[c.index].sig;
        const idx = filledSlots().map((sl) => m.slotSig(sl)).indexOf(sig);
        if (idx < 0) continue;
        await pace();
        status("Rerolling row " + (idx + 2) + " (best option worth " + c.best.toFixed(2) + " h per hour, typical row " + c.typical.toFixed(2) + ")\u2026");
        conn.send("task_queue_reroll", { slotIndex: idx });
        try {
          await conn.waitFor(() => {
            const q = S.taskQueue || [];
            return q[idx] && m.slotSig(q[idx]) !== sig;
          }, 5e3);
          n++;
        } catch (e) {
          break;
        }
      }
      return n;
    }
    async function execute(doApply, onPlan) {
      if (run.active) {
        run.stop = true;
        return;
      }
      run.active = true;
      run.stop = false;
      try {
        if (!S.initialized) throw new Error("No game data yet. Reload the game page with the script enabled.");
        const m = await getModel();
        let rerolled = 0;
        if (doApply) rerolled = await doRerolls(m);
        else {
          const rc = rerollCandidates(m, analyse(m));
          if (rc.length) status("Would reroll row " + rc.map((c) => c.index + 2).join(", ") + ".");
        }
        for (let tries = 0; ; tries++) {
          const plan = buildPlan(m);
          onPlan(plan);
          if (plan.error) throw new Error(plan.error);
          if (!doApply) {
            const rc = rerollCandidates(m, analyse(m));
            status("Check only: nothing was changed." + (rc.length ? " Run would reroll row " + rc.map((c) => c.index + 2).join(", ") + "." : ""));
            break;
          }
          if (plan.same || plan.currentValid && plan.cost >= plan.currentCost - 0.5) {
            status(plan.mode === "value" ? "Already the best picks and order." : "Already the best route (" + Math.round(plan.currentCost).toLocaleString() + ").");
            break;
          }
          try {
            const n = await applyPlan(m, plan);
            await sleep(400);
            status("Done: " + (rerolled ? rerolled + " reroll" + (rerolled === 1 ? "" : "s") + ", " : "") + n + " change" + (n === 1 ? "" : "s") + ". " + (plan.mode === "value" ? "Walk " + (plan.walkNow / plan.speed / 60).toFixed(1) + " \u2192 " + (plan.walk / plan.speed / 60).toFixed(1) + " min, value " + plan.valueHoursNow.toFixed(2) + " \u2192 " + plan.valueHours.toFixed(2) + " h." : "Route " + Math.round(plan.currentCost).toLocaleString() + " \u2192 " + Math.round(plan.cost).toLocaleString() + "."));
            break;
          } catch (e) {
            if (e.message === "CHANGED" && tries < 2) {
              status("Your queue changed; planning again\u2026");
              await sleep(800);
              continue;
            }
            throw e.message === "CHANGED" ? new Error("Your queue kept changing; stopped. Press Run again.") : e;
          }
        }
      } catch (e) {
        status(e.message || String(e), true);
      } finally {
        run.active = false;
        run.stop = false;
      }
    }
    return { analyse, valueOptions, valueContext, setGoals, setCraftCost, goldModel, rerollPolicy, goldRatesBySkill, rerollCandidates, buildPlan, execute, describeOption, filledSlots, headOption, isRunning: () => run.active };
  }

  // src/core/points.js
  var LEVER_MIN = -5;
  var LEVER_MAX = 5;
  var PROCESSING_LEVER_MIN = -3;
  var leverCost = (p) => 25 * (Math.pow(2, Math.abs(p)) - 1);
  var innerCost = (p) => 5 * (Math.pow(2, Math.abs(p)) - 1);
  var W = (p) => Math.pow(1.25, p);
  var LUCK = { base: 5e-3, perLever: 2e-3, perLevel: 1e-4, max: 0.05 };
  var luckChance = (lever, luckLevel = 1) => Math.min(LUCK.max, LUCK.base + LUCK.perLever * lever + LUCK.perLevel * luckLevel + (luckLevel >= 99 ? 1e-4 : 0));
  function planSkillLevers({ current, hoursLeft, free, locked = {}, quests = null, luckLevel = 1, mismatchWeight = 0.5, gold = null }) {
    const keys = Object.keys(current);
    const budget = keys.reduce((s, k) => s + leverCost(current[k] || 0), 0) + (free || 0);
    const isSkill = (k) => k !== "quests" && k !== "luck";
    const tunableSkill = (k) => isSkill(k) && !locked[k] && k in hoursLeft && isFinite(hoursLeft[k]);
    const skillKeys = keys.filter((k) => isSkill(k) && k in hoursLeft && isFinite(hoursLeft[k]));
    const tune = keys.filter((k) => !locked[k] && (tunableSkill(k) || k === "luck" || k === "quests" && quests && quests.remainingSteps > 0));
    const Htot = skillKeys.reduce((s, k) => s + Math.max(0, hoursLeft[k]), 0);
    const want = {};
    for (const k of skillKeys) want[k] = Htot > 0 ? Math.max(0, hoursLeft[k]) / Htot : 0;
    const parts = (t) => {
      const zs = skillKeys.reduce((s, k) => s + W(t[k] || 0), 0);
      let chi = 0;
      for (const k of skillKeys) {
        const sh = W(t[k] || 0) / zs;
        chi += (sh - want[k]) * (sh - want[k]) / Math.max(want[k], 0.01);
      }
      const c = luckChance(t.luck || 0, luckLevel);
      const skillHours = Htot * (1 + mismatchWeight * chi) / (1 + c);
      let questHours = 0, qShare = 0, stepsPerHour = 0;
      if (quests && quests.remainingSteps > 0 && "quests" in t) {
        const zAll = keys.filter(isSkill).reduce((s, k) => s + W(t[k] || 0), 0) + W(t.quests);
        qShare = W(t.quests) / zAll;
        stepsPerHour = (quests.tasksPerHour || 2) * (1 - Math.pow(1 - qShare, quests.skillOptionsPerRow || 2));
        questHours = (quests.unlockValue || 0) * quests.remainingSteps / Math.max(stepsPerHour, 1e-6);
      }
      let almsHours = 0, goldPerHour = 0;
      if (gold && gold.left > 0) {
        const zr = keys.filter(isSkill).reduce((s2, k) => s2 + W(t[k] || 0), 0);
        for (const [k, g] of Object.entries(gold.perHour || {})) if (k in t) goldPerHour += (gold.skillShare || 0.8) * W(t[k] || 0) / zr * g;
        goldPerHour += gold.base || 0;
        almsHours = goldPerHour > 0 ? gold.left / goldPerHour : Infinity;
      }
      const finish = Math.max(skillHours + questHours, almsHours);
      return { J: finish + 0.01 * Math.min(skillHours + questHours, almsHours), skillHours, questHours, almsHours, goldPerHour, luck: c, qShare, stepsPerHour, chi };
    };
    const spent = (t) => keys.reduce((s, k) => s + leverCost(t[k] || 0), 0);
    const target = { ...current };
    if ("quests" in target && !locked.quests && !(quests && quests.remainingSteps > 0 && (quests.unlockValue ?? 1) > 0)) target.quests = 0;
    let cur = parts(target);
    for (let iter = 0; iter < 400; iter++) {
      let best = null;
      const base = spent(target);
      for (const k of tune) for (const d of [1, -1]) {
        const v = (target[k] || 0) + d;
        if (v < LEVER_MIN || v > LEVER_MAX) continue;
        const t2 = { ...target, [k]: v };
        const c = spent(t2);
        if (c > budget) continue;
        const r = parts(t2);
        const gain = cur.J - r.J;
        if (gain <= 1e-9) continue;
        const dc = c - base;
        const score = dc <= 0 ? Infinity : gain / dc;
        if (!best || score > best.score || score === best.score && gain > best.gain) best = { k, v, r, score, gain };
      }
      if (!best) break;
      target[best.k] = best.v;
      cur = best.r;
    }
    return { target, budget, used: spent(target), want, now: parts(current), plan: cur };
  }
  function planSkillInternals({ sd, acts = {}, nodeW = {}, nodes = [], rate, travel, speed, invSize = 28, free = 0, locked = {}, perTaskXp = 0, nodeFree = () => 0 }) {
    const nodeCost = (id, v2) => {
      const a = Math.abs(v2 || 0), f = Math.min(a, Math.max(0, nodeFree(id) || 0));
      return innerCost(a) - innerCost(f);
    };
    const processing = sd.type === "processing";
    const min = processing ? PROCESSING_LEVER_MIN : LEVER_MIN;
    const eligible = (sd.activities || []).map((a) => ({ a, r: rate(a) })).filter((x) => x.r);
    if (!eligible.length) return null;
    const nodesFor = {};
    for (const x of eligible) nodesFor[x.a.id] = nodes.filter((n) => (n.activities || []).includes(x.a.id));
    const levers = [];
    for (const x of eligible) {
      levers.push({ key: "a:" + x.a.id + ":weight", type: "activity", id: x.a.id, leverType: "weight", cur: acts[x.a.id] && acts[x.a.id].weight || 0 });
      levers.push({ key: "a:" + x.a.id + ":quantity", type: "activity", id: x.a.id, leverType: "quantity", cur: acts[x.a.id] && acts[x.a.id].quantity || 0 });
    }
    const usedNodes = /* @__PURE__ */ new Set();
    for (const x of eligible) for (const n of nodesFor[x.a.id]) usedNodes.add(n.id);
    for (const id of usedNodes) levers.push({ key: "n:" + id, type: "node", id, cur: nodeW[id] || 0 });
    const otherCost = Object.entries(acts).filter(([id]) => !eligible.some((x) => x.a.id === id)).reduce((s, [, v2]) => s + innerCost(v2.weight || 0) + innerCost(v2.quantity || 0), 0) + Object.entries(nodeW).filter(([id]) => !usedNodes.has(id)).reduce((s, [id, v2]) => s + nodeCost(id, v2 || 0), 0);
    const lcost = (l, v2) => l.type === "node" ? nodeCost(l.id, v2) : innerCost(v2);
    const budget = levers.reduce((s, l) => s + lcost(l, l.cur), 0) + otherCost + free;
    const nodeById = {};
    for (const n of nodes) nodeById[n.id] = n;
    const travelPx = {};
    for (const id of usedNodes) travelPx[id] = travel(id);
    const val = (v2) => {
      let zA = 0;
      for (const x of eligible) zA += W(v2["a:" + x.a.id + ":weight"]);
      let ET = 0, EX = 0, EA = 0;
      for (const x of eligible) {
        const pa = W(v2["a:" + x.a.id + ":weight"]) / zA;
        const q = Math.max(10, (x.a.baseQty || sd.baseQuantity || 50) + 10 * v2["a:" + x.a.id + ":quantity"]);
        const ns = nodesFor[x.a.id];
        let walk = 0;
        if (ns.length) {
          let zN = 0;
          for (const n of ns) zN += W(v2["n:" + n.id]);
          for (const n of ns) walk += W(v2["n:" + n.id]) / zN * (travelPx[n.id] + 2 * (n.nearestBankDistance || 0) * Math.ceil(q / invSize)) / speed;
        }
        const act = q * x.r.secPerProgress;
        ET += pa * (act + walk);
        EA += pa * act;
        EX += pa * (q * x.r.xpPerProgress + perTaskXp);
      }
      return { secPerXp: ET / EX, overhead: EA > 0 ? ET / EA : 1, xpPerHour: 3600 * EX / ET };
    };
    const spent = (v2) => levers.reduce((s, l) => s + lcost(l, v2[l.key]), 0) + otherCost;
    const v = {};
    for (const l of levers) v[l.key] = l.cur;
    const now = val(v);
    let cur = now;
    for (let iter = 0; iter < 300; iter++) {
      let best = null;
      const base = spent(v);
      for (const l of levers) {
        if (locked[l.key]) continue;
        for (const d of [1, -1]) {
          const nv = v[l.key] + d;
          if (nv > LEVER_MAX || nv < (l.leverType === "quantity" ? LEVER_MIN : min)) continue;
          const v2 = { ...v, [l.key]: nv };
          const c = spent(v2);
          if (c > budget) continue;
          const r = val(v2);
          const gain = cur.secPerXp - r.secPerXp;
          if (gain <= 1e-12) continue;
          const dc = c - base;
          const score = dc <= 0 ? Infinity : gain / dc;
          if (!best || score > best.score) best = { key: l.key, nv, r, score };
        }
      }
      if (!best) break;
      v[best.key] = best.nv;
      cur = best.r;
    }
    const moves = levers.filter((l) => v[l.key] !== l.cur).map((l) => ({ ...l, from: l.cur, to: v[l.key] })).sort((a, b) => innerCost(b.from) - innerCost(b.to) - (innerCost(a.from) - innerCost(a.to)));
    return { now, plan: cur, moves, budget, used: spent(v), target: v };
  }
  function leverMoves(current, target) {
    const moves = Object.keys(target).filter((k) => (current[k] || 0) !== target[k]).map((k) => ({ skillId: k, from: current[k] || 0, to: target[k] }));
    return moves.sort((a, b) => leverCost(b.from) - leverCost(b.to) - (leverCost(a.from) - leverCost(a.to)));
  }

  // src/app/leverPlanner.js
  function createLeverPlanner({ conn, cfg, getModel, status, knowledge, planner }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    let busy = false, travelCache = null, travelModel = null, memo = { key: null, val: null };
    function travelFn(m, cs) {
      if (travelModel !== m) {
        travelCache = /* @__PURE__ */ new Map();
        travelModel = m;
      }
      const all = [];
      for (const list of Object.values(cs.nodesData || {})) for (const n of list) all.push(n.id);
      const sample = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / 60)) === 0);
      return (id) => {
        if (travelCache.has(id)) return travelCache.get(id);
        let s = 0, n = 0;
        for (const o of sample) {
          if (o === id) continue;
          const d = (m.travel || m.dist)(id, o);
          if (isFinite(d)) {
            s += d;
            n++;
          }
        }
        const v = n ? s / n : 0;
        travelCache.set(id, v);
        return v;
      };
    }
    function questInfo(m, p, cs, ctx) {
      const qs = S.quests || {};
      const active = qs.active || {}, done = new Set(qs.completed || []);
      const lv = (s) => p.skills && p.skills[s] && p.skills[s].level || 1;
      let remainingSteps = 0;
      for (const q of m.quests || []) {
        if (done.has(q.id)) continue;
        const st = questStatus(q, p, qs, m);
        if (active[q.id]) {
          if (st.doableNow) remainingSteps += q.steps.length - (active[q.id].currentStep || 0);
          continue;
        }
        if (st.canStart && st.doableNow) remainingSteps += q.steps.length;
      }
      const th = (cs.taskHistory || []).map((t) => t.timestamp).filter(Boolean).sort((a, b) => a - b);
      const span = th.length > 5 ? (th[th.length - 1] - th[0]) / 36e5 : 0;
      const tasksPerHour = span > 1 ? Math.min(10, (th.length - 1) / span) : 2;
      const rows = (S.taskQueue || []).filter((sl) => sl && sl.options && sl.options.length);
      const skillOptionsPerRow = rows.length ? rows.reduce((s, sl) => s + sl.options.filter((o) => o && o.kind === "skill").length, 0) / rows.length : 2;
      let unlockValue = cfg.questValue;
      if (ctx && ctx.econ && remainingSteps > 0) {
        const total = Object.values(ctx.o.hoursLeft || {}).filter((x) => isFinite(x) && x > 0).reduce((a, b) => a + b, 0) || 1;
        const uh = (q, depth) => {
          let h = 0;
          for (const id of q.rewards && q.rewards.unlocks || []) h += ctx.econ.value(id) || 0;
          if (depth < 2) {
            for (const q2 of m.quests || []) if (!done.has(q2.id) && (q2.questRequirements || []).includes(q.id)) h += 0.5 * uh(q2, depth + 1);
          }
          return h;
        };
        let sum = 0;
        for (const q of m.quests || []) {
          if (done.has(q.id)) continue;
          const st = questStatus(q, p, qs, m);
          const steps = active[q.id] ? st.doableNow ? q.steps.length - (active[q.id].currentStep || 0) : 0 : st.canStart && st.doableNow ? q.steps.length : 0;
          if (steps > 0) sum += uh(q, 0) / total * steps;
        }
        unlockValue = sum / remainingSteps;
      }
      return { remainingSteps, tasksPerHour, skillOptionsPerRow, unlockValue };
    }
    function suggest(m, force) {
      const cs = S.customState, p = S.player;
      if (!cs || !cs.weights || !cs.weights.skills || !p || !p.skills || !m) return null;
      const ad = m.skilling.getActivitiesData();
      if (!ad) return null;
      const key = JSON.stringify([knowledge && Math.round((knowledge.goldPerHour() || 0) / 50), knowledge && knowledge.taskGoldSamples(), cfg.goldPerHourGuess, (S.taskQueue || []).length, cs.weights, cs.totalSkillCredits, cs.individualSkillCredits, { levels: Object.values(p.skills).map((s) => s.level) }, cfg.leverLocks, cfg.innerLocks, cfg.questValue, S.quests]);
      const struct = key.replace(/"levels":\[[^\]]*\]/, "");
      if (!force && memo.val && (memo.key === key || memo.struct === struct && Date.now() - (memo.at || 0) < 6e4)) return memo.val;
      const speed = m.valuation.moveSpeed(p);
      const invSize = 28 + 4 * Object.values(p.unlocks && p.unlocks.satchels || {}).filter(Boolean).length;
      const travel = travelFn(m, cs);
      const inner = {}, overhead = {};
      const ctx = planner.valueContext(m);
      const qi = "quests" in cs.weights.skills ? questInfo(m, p, cs, ctx) : null;
      const perTaskHours = 2 * (ctx && ctx.o.creditHours || 0) + (qi && qi.remainingSteps ? (qi.unlockValue || 0) / (qi.tasksPerHour || 2) : 0);
      for (const [skill, sd] of Object.entries(ad)) {
        if (cfg.leverLocks[skill + ":inner"]) continue;
        const bonus = m.skilling.xpBonus(p, skill);
        const r = planSkillInternals({
          sd,
          acts: (cs.weights.activities || {})[skill] || {},
          nodeW: (cs.weights.nodes || {})[skill] || {},
          nodes: (cs.nodesData || {})[skill] || [],
          rate: (a) => itemAwareRate(m, p, ctx, skill, sd, a, bonus),
          travel,
          speed,
          invSize,
          free: (cs.individualSkillCredits || {})[skill] || 0,
          locked: (cfg.innerLocks || {})[skill] || {},
          perTaskXp: perTaskHours * (ctx && ctx.rates && ctx.rates[skill] || 0),
          nodeFree: (id) => {
            const n = m.nodesById && m.nodesById[id];
            const b = n && S.diary && S.diary[n.nearestBankId];
            return b && b.tier || 0;
          }
        });
        if (!r) continue;
        inner[skill] = r;
        overhead[skill] = r.plan.overhead;
      }
      const slayPlan = ctx && !cfg.leverLocks["slay:inner"] ? planSlay(m, p, cs, ctx, perTaskHours) : null;
      if (slayPlan) inner.slay = slayPlan;
      const gold = planner.goldModel(m, p, ad);
      const raid = raidSummary(m, p, ctx);
      const qr = questRewardsLeft(m, S.quests);
      const guesses = { ...cfg, delveXpPerHourGuess: raid.bestDelvePerHour || cfg.delveXpPerHourGuess, questXp: qr.xp };
      const h0 = m.valuation.hoursToMax(p, ad, null, overhead, gold.goldPerHour, guesses);
      const h = { total: h0.total, per: { ...h0.per } };
      const current = cs.weights.skills;
      const quests = qi;
      const goldPerHour = planner.goldRatesBySkill(m, p, ad, overhead);
      const almsLeft = Math.max(0, 5e7 - (p.skills.alms && p.skills.alms.xp || 0) - (qr.xp.alms || 0) - qr.gold) / (1 + m.skilling.xpBonus(p, "alms"));
      const goldIn = { left: almsLeft, perHour: goldPerHour, base: cfg.otherGoldPerHour, skillShare: cfg.skillTimeShare };
      const plan = planSkillLevers({
        gold: goldIn,
        current,
        hoursLeft: h.per,
        free: cs.totalSkillCredits || 0,
        locked: cfg.leverLocks || {},
        quests,
        luckLevel: p.skills.luck && p.skills.luck.level || 1
      });
      const hp = (s2) => isFinite(h0.per[s2]) ? h0.per[s2] : 0;
      const styleSkills = ["strike", "heft", "sight", "draw", "focus", "surge"];
      const combatHours = Math.max(styleSkills.reduce((a, s2) => a + hp(s2), 0), hp("life"), hp("slay"), hp("spirit"), hp("dodge") + hp("defend"));
      const log = collectionLogHours(m, p, ctx);
      const combatAndLog = Math.max(combatHours, log.killHours);
      const otherOutside = Object.entries(h0.per).filter(([sk, v]) => !(sk in current) && sk !== "alms" && isFinite(v) && ![...styleSkills, "life", "slay", "spirit", "dodge", "defend", "delve"].includes(sk)).reduce((a, [, v]) => a + v, 0);
      const raidTrack = Math.max(hp("delve"), raid.logHours);
      let petHours = 0, petsMissing = 0;
      for (const [sk, sd] of Object.entries(ad)) {
        const pet = p.pets && p.pets[sk];
        if (pet && pet.normal >= 1) continue;
        petsMissing++;
        const left = m.valuation.xpLeft(p, sk);
        const rate = ctx && ctx.rates && ctx.rates[sk] || 0;
        if (rate > 0) petHours += Math.exp(-left / 1e7) * 1e7 / rate;
        void sd;
      }
      const outside = otherOutside + combatAndLog + raidTrack + petHours;
      const almsH = isFinite(gold.almsHours) ? gold.almsHours : 0;
      const innerMoves = Object.entries(inner).flatMap(([skill, r]) => r.moves.map((mv) => ({ ...mv, skill })));
      memo = { key, struct, at: Date.now(), val: { perTaskHours, ...plan, current, hours: h.per, gold, log, raid, combatHours, petHours, petsMissing, delveHours: hp("delve"), totalHours: h.total, totalNow: Math.max(outside + plan.now.skillHours + plan.now.questHours, plan.now.almsHours), totalPlan: Math.max(outside + plan.plan.skillHours + plan.plan.questHours, plan.plan.almsHours), goldPerHourBySkill: goldPerHour, moves: leverMoves(current, plan.target), inner, innerMoves, quests } };
      return memo.val;
    }
    function itemAwareRate(m, p, ctx, skill, sd, a, bonus) {
      const r = m.skilling.activityRate(p, skill, a, bonus);
      if (!r || !ctx || !ctx.econ || !(ctx.rates && ctx.rates[skill])) return r;
      const rec = knowledge && knowledge.recipe(skill, a.id) || {};
      const out = rec.output || (sd.type === "gathering" ? a.id : null);
      let hours = 0;
      if (out && out !== "scrap_loot") hours += ctx.econ.value(out);
      if (rec.input && rec.input !== "scrap_loot" && rec.input !== "gold") hours -= ctx.econ.value(rec.input);
      return { ...r, xpPerProgress: Math.max(r.xpPerProgress * 0.05, r.xpPerProgress + hours * ctx.rates[skill]) };
    }
    function planSlay(m, p, cs, ctx, perTaskHours = 0) {
      const sd0 = cs.slayData;
      const master = p.queueMaster || "tier1";
      const ids = sd0 && sd0.tierEncounters && sd0.tierEncounters[master] || [];
      if (!ids.length || !m.combat) return null;
      const slayLv = p.skills.slay && p.skills.slay.level || 1;
      const acts = [];
      for (const id of ids) {
        const e = m.combat.encById[id];
        if (!e || (e.slayRequired || 1) > slayLv) continue;
        acts.push({ id, level: 1, baseQty: sd0 && sd0.baseQuantity || 40, successXP: 1 });
      }
      if (!acts.length) return null;
      const perKill = {};
      for (const a of acts) {
        let v = null;
        try {
          v = m.valuation.optionValue(p, { kind: "slay", task: { taskId: a.id, killTarget: 100, killCount: 0 } }, ctx.o);
        } catch (e) {
          v = null;
        }
        const f = m.combat.bestFight(p, a.id);
        if (!v || v.unsafe || !f) {
          perKill[a.id] = { secPerProgress: 60, xpPerProgress: 1e-6 };
          continue;
        }
        const gross = v.parts.filter((x) => x.label !== "Time" && x.label !== "Credits").reduce((s2, x) => s2 + x.hours, 0) / 100;
        perKill[a.id] = { secPerProgress: f.secPerKill, xpPerProgress: Math.max(1e-6, gross * 3600) };
      }
      return planSkillInternals({
        sd: { type: "gathering", activities: acts },
        acts: (cs.weights.activities || {}).slay || {},
        nodeW: {},
        nodes: [],
        rate: (a) => perKill[a.id],
        travel: () => 0,
        speed: 10,
        free: (cs.individualSkillCredits || {}).slay || 0,
        locked: (cfg.innerLocks || {}).slay || {},
        perTaskXp: perTaskHours * 3600
      });
    }
    function collectionLogHours(m, p, ctx) {
      const out = { killHours: 0, items: 0, blocked: 0, top: [] };
      if (!m.combat || !ctx) return out;
      const have = ctx.o.collectedOf || (() => false);
      const best = {};
      const fights = {};
      for (const e of m.encounters) {
        const f = m.combat.bestFight(p, e.taskId);
        fights[e.taskId] = f;
        const tbl = e.lootTable || [], tot = tbl.reduce((a, x) => a + (x.weight || 0), 0);
        const drops = tbl.filter((x) => x.itemId && tot).map((x) => ({ itemId: x.itemId, p: x.weight / tot })).concat((e.rareDrops || []).filter((x) => x.oneInChance).map((x) => ({ itemId: x.itemId, p: 1 / x.oneInChance })));
        for (const d of drops) {
          if (have(d.itemId)) continue;
          const cost = f ? f.secPerKill / d.p : Infinity;
          if (!best[d.itemId] || cost < best[d.itemId].cost) best[d.itemId] = { enc: e.taskId, p: d.p, cost };
        }
      }
      const byEnc = {};
      for (const [id, b] of Object.entries(best)) (byEnc[b.enc] = byEnc[b.enc] || []).push(b.p);
      for (const [enc, ps] of Object.entries(byEnc)) {
        out.items += ps.length;
        const f = fights[enc];
        if (!f) {
          out.blocked += ps.length;
          continue;
        }
        const tMax = 12 / Math.min(...ps);
        const n = 400;
        let kills = 0;
        for (let i = 0; i < n; i++) {
          const t = (i + 0.5) * tMax / n;
          kills += (1 - ps.reduce((a, q) => a * (1 - Math.exp(-q * t)), 1)) * tMax / n;
        }
        const hrs = kills * f.secPerKill / 3600;
        out.killHours += hrs;
        out.top.push({ enc, items: ps.length, kills: Math.round(kills), hours: hrs });
      }
      out.top.sort((a, b) => b.hours - a.hours);
      out.top = out.top.slice(0, 5);
      return out;
    }
    function raidSummary(m, p, ctx) {
      const out = { list: [], bestDelvePerHour: 0, logHours: 0, logItems: 0, blockedItems: 0, best: null };
      if (!m.raids || !m.raids.list.length) return out;
      const have = ctx && ctx.o.collectedOf || (() => false);
      const E = ctx && ctx.econ;
      for (const r of m.raids.runs(p)) {
        const hrs = r.seconds / 3600;
        const missing = r.rares.filter((x) => !have(x.itemId));
        const ms = (r.milestones || []).filter((x) => !have(x.itemId));
        const kcRuns = Math.max(0, ...ms.filter((x) => x.kind === "kc").map((x) => x.threshold || 0));
        const runsNeeded = Math.max(m.raids.runsToCollect(missing.map((x) => x.p)), kcRuns);
        let value = 0;
        if (E) {
          for (const c of r.commons) value += E.gain(c.itemId, c.qty);
          for (const x of r.rares) value += E.gain(x.itemId, x.p, x.p);
        }
        const delveRate = ctx && ctx.rates && ctx.rates.delve;
        const row = {
          id: r.id,
          name: r.name,
          available: r.available,
          safe: r.safe,
          minutes: r.seconds / 60,
          delvePerHour: r.delveXp / hrs,
          valuePerHour: value / hrs,
          logItems: missing.length + ms.length,
          logHours: runsNeeded * hrs,
          blockers: r.blockers
        };
        out.list.push(row);
        if (r.available && r.safe) {
          out.bestDelvePerHour = Math.max(out.bestDelvePerHour, row.delvePerHour);
          out.logHours += row.logHours;
          if (!out.best || row.delvePerHour > out.best.delvePerHour) out.best = row;
        } else out.blockedItems += row.logItems;
        out.logItems += row.logItems;
        void delveRate;
      }
      return out;
    }
    async function apply(m) {
      if (busy) return;
      const sg = suggest(m, true);
      if (!sg || !sg.moves.length && !sg.innerMoves.length) {
        status("Points already match the plan.");
        return;
      }
      busy = true;
      try {
        let n = 0;
        for (const mv of sg.moves) {
          await pace();
          n++;
          status("Setting " + mv.skillId + " " + mv.from + " \u2192 " + mv.to + "\u2026");
          conn.send("set_skill_lever", { skillId: mv.skillId, newValue: mv.to });
        }
        for (const mv of sg.innerMoves) {
          await pace();
          n++;
          status("Setting " + mv.skill + " " + mv.id + (mv.leverType ? " " + mv.leverType : "") + " " + mv.from + " \u2192 " + mv.to + "\u2026");
          if (mv.type === "node") conn.send("set_node_lever", { skillId: mv.skill, nodeId: mv.id, newValue: mv.to });
          else conn.send("set_activity_lever", { skillId: mv.skill, activityId: mv.id, leverType: mv.leverType, newValue: mv.to });
        }
        await sleep(600);
        await conn.refreshCustomState().catch(() => {
        });
        memo.key = null;
        const after = suggest(m, true);
        const left = after ? after.moves.length + after.innerMoves.length : 0;
        status(left ? n + " changes sent; " + left + " still differ from the plan (the game may have refused some \u2014 not enough credits?)." : "Points updated (" + n + " changes).", !!left);
        cfg.lastLeverApply = Date.now();
        cfg.save();
      } finally {
        busy = false;
      }
    }
    return { suggest, apply, isBusy: () => busy, _test: { collectionLogHours, planSlay } };
  }

  // src/app/autoMode.js
  function createAutoMode({ win, conn, cfg, planner, levers, supplies, crafting, rewards, consumables, slayLane, dailyTools, barterPanel, gear, questMgr, talents, alms, getModel, status }) {
    const log = [];
    let timer = null, lastSig = null, running = false, lastPotions = 0;
    const note = (msg) => {
      log.unshift((/* @__PURE__ */ new Date()).toLocaleTimeString() + " " + msg);
      log.length = Math.min(log.length, 40);
    };
    async function tick() {
      if (running || !conn.state.initialized || planner.isRunning()) return;
      running = true;
      try {
        const m = await getModel();
        if (cfg.autoRun) {
          const sig = JSON.stringify(planner.filledSlots().map((s) => m.slotSig(s))) + "|" + JSON.stringify(cfg.locks) + cfg.mode;
          if (sig !== lastSig) {
            const plan = planner.buildPlan(m);
            if (!plan.error && !plan.same) {
              await planner.execute(true, () => {
              });
              note("Queue re-planned" + (plan.mode === "value" ? " (value " + plan.valueHours.toFixed(2) + " h)" : " (route " + Math.round(plan.cost) + ")"));
            }
            lastSig = JSON.stringify(planner.filledSlots().map((s) => m.slotSig(s))) + "|" + JSON.stringify(cfg.locks) + cfg.mode;
          }
        }
        if (cfg.autoQuests && questMgr && !planner.isRunning()) {
          const n = await questMgr.apply(m);
          if (n) note("Quests: " + n + " claimed/started");
        }
        if (cfg.autoRewards !== false && rewards && !planner.isRunning()) {
          const n = await rewards.apply();
          if (n) note("Free rewards: Thank You reward / treasure chests (" + n + ")");
        }
        if (cfg.autoAlms && barterPanel && !planner.isRunning()) {
          const n = await barterPanel.apply(m);
          if (n) note("Barter panel: " + n + " trade(s)/reroll");
        }
        if (cfg.autoRun && dailyTools && !planner.isRunning()) {
          const n = await dailyTools.apply(m);
          if (n) note("Daily tools used (" + n + ")");
        }
        if (cfg.autoRewards !== false && consumables && !planner.isRunning()) {
          const n = await consumables.apply(m);
          if (n) note("Consumables: teleport crystals / XP lamps (" + n + ")");
        }
        if (cfg.autoAlms && alms && !planner.isRunning()) {
          const n = await alms.apply(m);
          if (n) note("Alms: donated / claimed");
        }
        if (cfg.autoLevers && supplies && !planner.isRunning() && Date.now() - lastPotions > 5 * 60 * 1e3) {
          lastPotions = Date.now();
          const k = await supplies.applyPotions(m);
          if (k) note("Potions: " + k + " finish/drink action(s)");
          const x = await supplies.applyXpFinishes(m);
          if (x) note("Finished spare potions for Brew XP");
          if (crafting && crafting.applyScrap) {
            const sc = await crafting.applyScrap(m);
            if (sc) note("Scrapped " + sc + " outgrown gem upgrade(s) for their gems");
          }
          if (crafting && crafting.applyXpCrafts) {
            const c = await crafting.applyXpCrafts(m);
            if (c) note("Crafted spare materials for XP (" + c + " recipe" + (c === 1 ? "" : "s") + ")");
          }
        }
        if (cfg.autoLevers && Date.now() - (cfg.lastLeverApply || 0) > 30 * 60 * 1e3 && !levers.isBusy()) {
          const sg = levers.suggest(m);
          if (sg && (sg.moves.length || sg.innerMoves.length)) {
            await levers.apply(m);
            note("Points: " + sg.moves.map((x) => x.skillId + " " + x.from + "\u2192" + x.to).join(", ") + (sg.innerMoves.length ? " + " + sg.innerMoves.length + " own-point changes" : ""));
          }
          if (supplies) {
            const n = await supplies.apply(m);
            if (n) note("Food/potion settings: " + n + " change(s)");
          }
          if (talents) {
            const n = await talents.apply(m);
            if (n) note("Talents: " + n + " change(s)");
          }
          if (slayLane) {
            const n = await slayLane.apply(m);
            if (n) note("Task lane / Slay master changed");
          }
          if (gear && !planner.isRunning()) {
            const n = await gear.apply(m);
            if (n) note("Combat setup: " + n + " change(s)");
          } else {
            cfg.lastLeverApply = Date.now();
            cfg.save();
          }
        }
      } catch (e) {
        note("Error: " + (e.message || e));
        status(e.message || String(e), true);
      } finally {
        running = false;
      }
    }
    function sync() {
      const on = cfg.autoRun || cfg.autoLevers || cfg.autoQuests || cfg.autoAlms || cfg.autoRewards;
      if (on && !timer) {
        timer = win.setInterval(tick, 2e4);
        note("Auto mode on");
        tick();
      }
      if (!on && timer) {
        win.clearInterval(timer);
        timer = null;
        note("Auto mode off");
      }
    }
    sync();
    return { sync, log: () => log.slice(), tick };
  }

  // src/app/supplies.js
  function createSupplies({ conn, cfg, planner, levers, crafting, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    function advise(m) {
      const ctx = planner.valueContext(m);
      const p = S.player;
      if (!ctx || !p || !m.combat) return null;
      const out = { potions: null, foods: [], changes: [] };
      const taskId = referenceMonster(m, p);
      const best = taskId && m.combat.bestFight(p, taskId);
      if (best) {
        const on = m.combat.fight(p, taskId, { loadoutId: best.loadoutId, xpToggle: best.xpToggle, usePotions: true });
        const off = m.combat.fight(p, taskId, { loadoutId: best.loadoutId, xpToggle: best.xpToggle, usePotions: false });
        if (on && off) {
          const valOn = m.valuation.optionValue({ ...p, combatPotionUse: { ...p.combatPotionUse || {}, combat: true } }, { kind: "slay", task: { taskId, killTarget: 100, killCount: 0 } }, ctx.o);
          const perHour = (f, v) => (v ? v.parts.filter((x) => x.label === "XP").reduce((a, x) => a + x.hours, 0) : 0) / (100 * f.secPerKill / 3600);
          const xpOn = perHour(on, valOn);
          const xpOff = xpOn * (on.secPerKill / off.secPerKill);
          const potCost = valOn ? -valOn.parts.filter((x) => /^Potions/.test(x.label)).reduce((a, x) => a + x.hours, 0) / (100 * on.secPerKill / 3600) : 0;
          const worth = xpOn - potCost > xpOff && on.safe;
          const want = worth || !off.safe && on.safe;
          out.potions = { taskId, secOn: on.secPerKill, secOff: off.secPerKill, safeOff: off.safe, gain: xpOn - xpOff, cost: potCost, want };
          const cur = !(p.combatPotionUse && p.combatPotionUse.combat === false);
          if (cur !== want) out.changes.push({ type: "potion", enabled: want, text: (want ? "Turn combat potions on" : "Turn combat potions off") + " (kills " + on.secPerKill.toFixed(1) + " s with vs " + off.secPerKill.toFixed(1) + " s without" + (!off.safe ? "; unsafe without" : "") + ")" });
        }
      }
      const disabled = p.disabledFoods || {};
      const foods = (p.bank || []).filter((b) => b && b.qty > 0 && m.items[b.itemId] && m.items[b.itemId].healHP).map((b) => ({ itemId: b.itemId, qty: b.qty, heal: m.items[b.itemId].healHP, perHp: ctx.econ.value(b.itemId) / m.items[b.itemId].healHP, enabled: !disabled[b.itemId] })).sort((a, b) => a.perHp - b.perHp);
      out.foods = foods;
      if (foods.length > 1) {
        const cheap = foods[0];
        const cheapEnough = foods.filter((f) => f.perHp <= cheap.perHp * 2 + 1e-9).reduce((a, f) => a + f.qty * f.heal, 0);
        for (const f of foods) {
          const want = f.perHp <= cheap.perHp * 2 + 1e-9 || cheapEnough < cfg.foodReserveHp;
          if (want !== f.enabled) out.changes.push({ type: "food", itemId: f.itemId, enabled: want, text: (want ? "Allow " : "Stop auto-eating ") + f.itemId + (want ? "" : " (worth more as an ingredient / gold than as food)") });
        }
      }
      return out;
    }
    async function apply(m) {
      const a = advise(m);
      if (!a || !a.changes.length) {
        status("Food and potion settings already match the plan.");
        return 0;
      }
      for (const c of a.changes) {
        await pace();
        status(c.text + "\u2026");
        if (c.type === "potion") conn.send("set_combat_potion_use", { combat: c.enabled });
        else conn.send("set_food_eligibility", { itemId: c.itemId, enabled: c.enabled });
        if (c.type === "potion") {
          S.player.combatPotionUse = { ...S.player.combatPotionUse || {}, combat: c.enabled };
        } else {
          const d = S.player.disabledFoods || (S.player.disabledFoods = {});
          if (c.enabled) delete d[c.itemId];
          else d[c.itemId] = true;
        }
      }
      status("Food and potion settings updated (" + a.changes.length + ").");
      return a.changes.length;
    }
    const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 99, 99];
    const charges = (t) => t <= 3 ? 100 : t <= 7 ? 50 : 25;
    function referenceMonster(m, p) {
      const st = S.slayTask || {};
      if (st.active && st.active.taskId && m.combat.encById[st.active.taskId]) return st.active.taskId;
      const count = {};
      for (const row of st.queue || []) {
        const o = (row.options || [])[row.selectedIndex != null ? row.selectedIndex : 0];
        if (o && o.taskId && m.combat.encById[o.taskId]) count[o.taskId] = (count[o.taskId] || 0) + 1;
      }
      const top = Object.entries(count).sort((a, b) => b[1] - a[1])[0];
      if (top) return top[0];
      const auto = Object.keys(p.autoLoadouts || {}).find((id) => m.combat.encById[id]);
      if (auto) return auto;
      const slay = p.skills.slay && p.skills.slay.level || 1;
      const e = (m.encounters || []).filter((x) => (x.slayRequired || 1) <= slay && m.combat.bestFight(p, x.taskId)).pop();
      return e ? e.taskId : null;
    }
    function potionPlan(m) {
      const fin = crafting && crafting.finishingRecipes();
      const ctx = planner.valueContext(m);
      const p = S.player;
      if (!fin || !ctx || !p || !m.combat) return null;
      const taskId = referenceMonster(m, p);
      const best = taskId && m.combat.bestFight(p, taskId);
      if (!best) return null;
      const family = { melee: "melee", range: "ranged", magic: "magic" }[String(best.loadoutId || "").split("_")[0]];
      const brewLv = p.skills.brew && p.skills.brew.level || 1;
      const brewRate = ctx.rates.brew || 0;
      const lv = levers && levers.suggest(m);
      const combatLeft = lv && Math.max(lv.combatHours || 0, lv.log && lv.log.killHours || 0) || cfg.combatHoursGuess;
      const weight = (sk) => ctx.rates[sk] ? 1 / ctx.rates[sk] : 0;
      const valuePerHour = (pp) => {
        const f = m.combat.fight(pp, taskId, { loadoutId: best.loadoutId, xpToggle: best.xpToggle, usePotions: true });
        if (!f || !f.safe) return { v: 0, f };
        return { v: Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * weight(sk), 0) * 3600 / f.secPerKill, f };
      };
      const without = { ...p, activePotions: {} };
      const base = valuePerHour(without);
      const out = {};
      for (const slot of [family, "defensive"]) {
        if (!slot) continue;
        let pick = null;
        for (const r of fin.filter((x) => x.style === slot)) {
          if (brewLv < (TIER_LEVELS[r.tier] || 1)) continue;
          const pp = { ...p, activePotions: { [slot]: [{ potionId: r.resultId }] } };
          const w = valuePerHour(pp);
          if (!w.f || !w.f.safe) continue;
          const gain = w.v - base.v;
          const use = slot === "defensive" ? 3600 / Math.max(0.5, w.f.mob.interval) * (w.f.mob.hitChance || 0) * (w.f.ttk / w.f.secPerKill) : 3600 / Math.max(0.5, w.f.player.interval) * (w.f.ttk / w.f.secPerKill);
          const potsPerHour = use / charges(r.tier);
          const make = ctx.econ.baseValue(r.unfPotionId) + (r.rawId ? ctx.econ.baseValue(r.rawId) : 0) + (r.procId ? ctx.econ.baseValue(r.procId) : 0) - (brewRate ? (r.xp || 0) / brewRate : 0);
          const net = gain - potsPerHour * Math.max(0, make);
          if (!pick || net > pick.net) pick = { slot, recipe: r, gain, potsPerHour, costEach: make, net, need: Math.ceil(potsPerHour * combatLeft), have: ctx.o.have(r.resultId) };
        }
        if (pick && pick.net > 0) out[slot] = pick;
      }
      return { taskId, family, combatLeft, slots: out };
    }
    function potionGoals(m) {
      const pl = potionPlan(m);
      const map = {};
      if (!pl) return map;
      for (const x of Object.values(pl.slots)) {
        const unit = x.potsPerHour > 0 ? x.gain / x.potsPerHour : 0;
        if (!(unit > 0)) continue;
        const add = (id, u) => {
          if (!id) return;
          const e = map[id] || (map[id] = { need: 0, unit: 0 });
          e.need += x.need;
          e.unit = Math.max(e.unit, u);
        };
        add(x.recipe.resultId, unit);
        add(x.recipe.unfPotionId, unit * 0.6);
        add(x.recipe.rawId, unit * 0.2);
        add(x.recipe.procId, unit * 0.2);
      }
      return map;
    }
    async function applyPotions(m) {
      const pl = potionPlan(m);
      const p = S.player;
      if (!p) return 0;
      const have = (id) => (p.bank || []).filter((b) => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);
      const adjust = (id, d) => {
        const b = (p.bank || []).find((e) => e && e.itemId === id);
        if (b) b.qty = Math.max(0, (b.qty || 0) + d);
        else if (d > 0) (p.bank || (p.bank = [])).push({ itemId: id, qty: d });
      };
      let n = 0;
      for (const x of Object.values(pl && pl.slots || {})) {
        const r = x.recipe;
        const stock = Math.ceil(x.potsPerHour * (cfg.potionStockHours || 20));
        const can = Math.min(have(r.unfPotionId), r.rawId ? have(r.rawId) : Infinity, r.procId ? have(r.procId) : Infinity, Math.max(0, stock - have(r.resultId)), 200);
        if (can > 0) {
          await pace();
          status("Finishing " + can + "\xD7 " + r.resultId + "\u2026");
          let reply = null;
          const off = conn.onMessage((type, d) => {
            if (type === "finish_result" || type === "finish_all_result") reply = d || {};
          });
          conn.send("potion_finish", { unfPotionId: r.unfPotionId, rawId: r.rawId, procId: r.procId, resultId: r.resultId, count: can });
          try {
            await conn.waitFor(() => reply, 8e3, "no answer");
          } catch (e) {
          } finally {
            if (typeof off === "function") off();
          }
          if (!(reply && (reply.bank || reply.bankDelta))) {
            adjust(r.unfPotionId, -can);
            if (r.rawId) adjust(r.rawId, -can);
            if (r.procId) adjust(r.procId, -can);
            adjust(r.resultId, can);
          }
          n++;
        }
      }
      const fin = crafting && crafting.finishingRecipes() || [];
      const styleOf = {};
      for (const f of fin) if (/^(melee|ranged|magic|defensive)$/.test(f.style)) styleOf[f.resultId] = f.style;
      for (const b of [].concat(p.bank || [])) {
        if (!b || !styleOf[b.itemId] || !((b.qty || 0) > 0)) continue;
        const q = b.qty;
        await pace();
        status("Drinking " + q + "\xD7 " + b.itemId + "\u2026");
        let res = null;
        const off = conn.onMessage((type, d) => {
          if (type === "drink_result") res = d || {};
        });
        conn.send("drink_potion", { potionId: b.itemId, quantity: q });
        try {
          await conn.waitFor(() => res, 8e3, "no answer");
        } catch (e) {
          status("The game did not confirm drinking " + b.itemId + ".", true);
        } finally {
          if (typeof off === "function") off();
        }
        if (!(res && (res.bank || res.bankDelta))) adjust(b.itemId, -q);
        n++;
      }
      return n;
    }
    function xpFinishes(m) {
      const fin = crafting && crafting.finishingRecipes();
      const ctx = planner.valueContext(m);
      const p = S.player;
      if (!fin || !ctx || !p) return [];
      const brewLv = p.skills.brew && p.skills.brew.level || 1;
      const rate = ctx.rates.brew;
      if (!rate || (p.skills.brew && p.skills.brew.xp || 0) >= 5e7) return [];
      const have = (id) => (p.bank || []).filter((b) => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);
      const pl = potionPlan(m);
      const rs = crafting && crafting.reservations ? crafting.reservations(m) : null;
      const reserved = {};
      if (pl) for (const x of Object.values(pl.slots)) reserved[x.recipe.unfPotionId] = (reserved[x.recipe.unfPotionId] || 0) + Math.ceil(x.potsPerHour * (cfg.potionStockHours || 20));
      const out = [];
      for (const r of fin) {
        if (!r.unfPotionId || brewLv < (TIER_LEVELS[r.tier] || 1) || !(r.xp > 0)) continue;
        const spare = have(r.unfPotionId) - (reserved[r.unfPotionId] || 0);
        if (spare <= 0) continue;
        const cost = (r.rawId ? ctx.econ.baseValue(r.rawId) : 0) + (r.procId ? ctx.econ.baseValue(r.procId) : 0);
        const gain = r.xp / rate;
        if (gain <= cost) continue;
        const free = (id) => have(id) - (rs && rs.units[id] || 0) + (rs && rs.why[id] && rs.why[id].potions || 0);
        const n = Math.min(spare, r.rawId ? free(r.rawId) : Infinity, r.procId ? free(r.procId) : Infinity, 500);
        if (n > 0) out.push({ recipe: r, count: n, xp: n * r.xp, gainEach: gain, costEach: cost });
      }
      out.sort((a, b) => b.gainEach - b.costEach - (a.gainEach - a.costEach));
      const used = /* @__PURE__ */ new Set();
      return out.filter((x) => used.has(x.recipe.unfPotionId) ? false : used.add(x.recipe.unfPotionId));
    }
    async function applyXpFinishes(m) {
      let n = 0;
      for (const x of xpFinishes(m)) {
        const r = x.recipe;
        await pace();
        status("Finishing " + x.count + "\xD7 " + r.resultId + " for Brew XP\u2026");
        let reply = null;
        const off = conn.onMessage((type, d) => {
          if (type === "finish_result" || type === "finish_all_result") reply = d || {};
        });
        conn.send("potion_finish", { unfPotionId: r.unfPotionId, rawId: r.rawId, procId: r.procId, resultId: r.resultId, count: x.count });
        try {
          await conn.waitFor(() => reply, 8e3, "no answer");
        } catch (e) {
        } finally {
          if (typeof off === "function") off();
        }
        n++;
      }
      return n;
    }
    function foodGoals(m) {
      const p = S.player;
      const ctx = planner.valueContext(m);
      if (!p || !ctx) return {};
      const taskId = referenceMonster(m, p);
      const f = taskId && m.combat.bestFight(p, taskId);
      if (!f || !(f.dmgPerKill > 0)) return {};
      const ad = ctx.ad || {};
      const lvl = (s) => p.skills[s] && p.skills[s].level || 1;
      let best = null;
      for (const a of ad.cook && ad.cook.activities || []) {
        const it = m.items[a.id];
        if (!it || !it.healHP || (a.level || 1) > lvl("cook")) continue;
        const fishA = (ad.fish && ad.fish.activities || []).find((x) => x.id === "raw_" + a.id);
        if (!fishA || (fishA.level || 1) > lvl("fish")) continue;
        if (!best || it.healHP > best.heal) best = { id: a.id, raw: fishA.id, heal: it.healHP, cookA: a, fishA };
      }
      if (!best) return {};
      const rc = m.skilling.activityRate(p, "cook", best.cookA), rf = m.skilling.activityRate(p, "fish", best.fishA);
      const make = ((rc ? rc.secPerProgress : 10) + (rf ? rf.secPerProgress : 10)) / 3600;
      const foodPerHour = f.dmgPerKill * (3600 / f.secPerKill) / best.heal;
      const need = Math.ceil(foodPerHour * (cfg.foodStockHours || 10));
      const healHave = m.combat.foods(p).reduce((a, x) => a + x.qty * x.heal, 0);
      if (healHave >= need * best.heal) return {};
      return { [best.id]: { need, unit: make * 2 }, [best.raw]: { need, unit: make } };
    }
    return { advise, apply, potionGoals, foodGoals, potionPlan, applyPotions, xpFinishes, applyXpFinishes };
  }

  // src/core/gear.js
  var SLOTS2 = ["head", "cape", "neck", "ammo", "mainhand", "body", "offhand", "hands", "belt", "ring1", "legs", "ring2", "special"];
  var FAMILIES = { melee: ["stab", "slash", "crush"], range: ["range", "crossbow"], magic: ["magic", "wand"] };
  var AMMO = { range: "arrow", crossbow: "arrow", magic: "missile", wand: "missile" };
  var famOfStyle = (s) => Object.keys(FAMILIES).find((f) => FAMILIES[f].includes(s)) || null;
  function createGearPlanner({ items, combat }) {
    function owned(p, extra) {
      const ids = new Set(extra || []);
      for (const b of p.bank || []) if (b && b.qty > 0 && items[b.itemId] && items[b.itemId].slot) ids.add(b.itemId);
      for (const lo of Object.values(p.equipmentLoadouts || {})) for (const id of Object.values(lo || {})) if (id && items[id]) ids.add(id);
      return [...ids];
    }
    const fitsSlot = (it, slot) => it.slot === slot || /^ring/.test(slot) && it.slot === "ring";
    let hpCost = 1e-7, itemValue = () => 0, taskKills = 60;
    const ammoOk = (p, ammoId, f) => {
      if (!ammoId || !f.hasAmmo) return false;
      const shots = f.ttk / Math.max(0.5, f.player.interval) * taskKills;
      return qtyOf(p, ammoId) >= shots;
    };
    const ammoCostPerKill = (ammoId, f) => ammoId ? itemValue(ammoId) * f.ttk / Math.max(0.5, f.player.interval) : 0;
    function score(p, set, lid, targets, weightOf) {
      const p2 = { ...p, equipmentLoadouts: { ...p.equipmentLoadouts, [lid]: set } };
      let s = 0;
      for (const t of targets) {
        let best = 0;
        for (const xpToggle of ["strength", "accuracy"]) {
          let f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle });
          if (!f || !f.safe || !isFinite(f.secPerKill)) continue;
          let ammo = needsAmmo(set) ? set.ammo : null;
          if (ammo && !ammoOk(p, ammo, f)) {
            f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle, noAmmo: true });
            ammo = null;
            if (!f || !f.safe) continue;
          }
          const v = (Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * weightOf(sk), 0) - hpCost * f.dmgPerKill - ammoCostPerKill(ammo, f)) / f.secPerKill;
          if (v > best) best = v;
        }
        s += t.w * best;
      }
      return s;
    }
    function buildSet(p, lid, weapon, pool, targets, weightOf) {
      const w = items[weapon];
      const home = Object.values(p.equipmentLoadouts || {}).find((lo) => lo && lo.mainhand === weapon) || {};
      const set = Object.fromEntries(SLOTS2.map((s) => [s, home[s] || null]));
      set.mainhand = weapon;
      const ammoType = AMMO[w.attackStyle];
      const cand = (slot) => [null, ...pool.filter((id) => {
        const it = items[id];
        if (!fitsSlot(it, slot)) return false;
        if (slot === "ammo") return ammoType && it.ammoType === ammoType;
        if (slot === "offhand" && w.twoHanded) return false;
        return slot !== "mainhand";
      })];
      for (let pass = 0; pass < 2; pass++) {
        for (const slot of SLOTS2) {
          if (slot === "mainhand") continue;
          let bestId = set[slot], bestS = score(p, set, lid, targets, weightOf);
          for (const id of cand(slot)) {
            if (id === set[slot]) continue;
            if (slot === "ring2" && id && id === set.ring1 && !(qtyOf(p, id) > 1)) continue;
            const sc = score(p, { ...set, [slot]: id }, lid, targets, weightOf);
            if (sc > bestS + 1e-12) {
              bestS = sc;
              bestId = id;
            }
          }
          set[slot] = bestId;
        }
      }
      return { set, score: score(p, set, lid, targets, weightOf) };
    }
    const needsAmmo = (set) => {
      const w = set && items[set.mainhand];
      return !!(w && AMMO[w.attackStyle]);
    };
    const qtyOf = (p, id) => (p.bank || []).filter((b) => b && b.itemId === id).reduce((a, b) => a + (b.qty || 0), 0);
    function plan(p, targets, weightOf, opts = {}) {
      hpCost = opts.hpCost || 1e-7;
      itemValue = opts.itemValue || (() => 0);
      taskKills = opts.taskKills || 60;
      const pool = owned(p, opts.extra);
      const loadouts = {};
      for (const fam of Object.keys(FAMILIES)) {
        const lids = Object.keys(p.equipmentLoadouts || {}).filter((l) => l.startsWith(fam + "_")).sort();
        if (!lids.length) continue;
        const weapons = pool.filter((id) => items[id].slot === "mainhand" && famOfStyle(items[id].attackStyle) === fam);
        if (!weapons.length) continue;
        const built = weapons.map((wid) => ({ weapon: wid, ...buildSet(p, lids[0], wid, pool, targets, weightOf) })).filter((b) => b.score > 0).sort((a, b) => b.score - a.score);
        const used = /* @__PURE__ */ new Set();
        for (const lid of lids) {
          const cur = p.equipmentLoadouts[lid] && p.equipmentLoadouts[lid].mainhand;
          const b = built.find((x) => x.weapon === cur && !used.has(x.weapon));
          if (b) {
            loadouts[lid] = b;
            used.add(b.weapon);
          }
        }
        for (const lid of lids) {
          if (loadouts[lid]) continue;
          const b = built.find((x) => !used.has(x.weapon));
          if (!b) break;
          loadouts[lid] = b;
          used.add(b.weapon);
        }
      }
      const changes = [];
      for (const [lid, b] of Object.entries(loadouts)) {
        const cur = (p.equipmentLoadouts || {})[lid] || {};
        for (const slot of SLOTS2) if ((cur[slot] || null) !== (b.set[slot] || null)) changes.push({ lid, slot, from: cur[slot] || null, to: b.set[slot] || null });
      }
      const p2 = { ...p, equipmentLoadouts: { ...p.equipmentLoadouts } };
      for (const [lid, b] of Object.entries(loadouts)) p2.equipmentLoadouts[lid] = b.set;
      const auto = {}, autoChanges = [];
      let total = 0;
      for (const t of targets) {
        let best = null;
        for (const lid of Object.keys(p2.equipmentLoadouts).filter((l) => /^(melee|range|magic)_/.test(l) && p2.equipmentLoadouts[l] && p2.equipmentLoadouts[l].mainhand)) {
          for (const xpToggle of ["strength", "accuracy"]) {
            let f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle });
            const set = p2.equipmentLoadouts[lid];
            if (!f || !f.safe) continue;
            let ammo = needsAmmo(set) ? set.ammo : null;
            if (ammo && !ammoOk(p, ammo, f)) {
              f = combat.fight(p2, t.taskId, { loadoutId: lid, xpToggle, noAmmo: true });
              ammo = null;
              if (!f || !f.safe) continue;
            }
            const v = (Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * weightOf(sk), 0) - hpCost * f.dmgPerKill - ammoCostPerKill(ammo, f)) / f.secPerKill;
            if (!best || v > best.v) best = { v, loadoutStyle: lid, xpToggle, secPerKill: f.secPerKill };
          }
        }
        if (!best) continue;
        total += t.w * best.v;
        auto[t.taskId] = best;
        const cur = (p.autoLoadouts || {})[t.taskId] || {};
        if (cur.loadoutStyle !== best.loadoutStyle || cur.xpToggle !== best.xpToggle) autoChanges.push({ taskId: t.taskId, from: cur, to: best });
      }
      const wsum = targets.reduce((a, t) => a + t.w, 0) || 1;
      return { loadouts, changes, auto, autoChanges, valuePerSec: total / wsum };
    }
    return { plan };
  }

  // src/app/gearApp.js
  function createGearApp({ conn, cfg, planner, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    let gp = null, gpModel = null, memo = { key: null, val: null }, lastWeightOf = null, lastHpCost = 1e-7, lastOpts = {};
    function targets(m) {
      const p = S.player, cs = S.customState || {};
      const tiers = cs.slayData && cs.slayData.tierEncounters || {};
      const ids = tiers[p.queueMaster || "tier1"] || Object.keys(p.autoLoadouts || {});
      const slay = p.skills.slay && p.skills.slay.level || 1;
      const lev = cs.weights && cs.weights.activities && cs.weights.activities.slay || {};
      return ids.filter((id) => m.combat.encById[id] && (m.combat.encById[id].slayRequired || 1) <= slay).map((id) => ({ taskId: id, w: Math.pow(1.25, lev[id] && lev[id].weight || 0) }));
    }
    function suggest(m, force) {
      const p = S.player;
      if (!p || !p.equipmentLoadouts || !m || !m.combat) return null;
      const ctx = planner.valueContext(m);
      if (!ctx) return null;
      const key = JSON.stringify([p.equipmentLoadouts, p.autoLoadouts, (p.bank || []).filter((b) => b && m.items[b.itemId] && m.items[b.itemId].slot).map((b) => b.itemId), Object.values(p.skills).map((s) => s.level), p.queueMaster, S.customState && S.customState.weights && S.customState.weights.activities && S.customState.weights.activities.slay]);
      if (!force && memo.key === key) return memo.val;
      if (gpModel !== m) {
        gp = createGearPlanner({ items: m.items, combat: m.combat });
        gpModel = m;
      }
      const rates = ctx.rates || {};
      const PAIR = { strike: "heft", heft: "strike", sight: "draw", draw: "sight", focus: "surge", surge: "focus", dodge: "defend", defend: "dodge" };
      const lv = (sk) => p.skills[sk] && p.skills[sk].level || 1;
      const weightOf = (sk) => {
        const xp = p.skills[sk] && p.skills[sk].xp || 0;
        if (xp >= 5e7 || !rates[sk]) return 0;
        const tilt = PAIR[sk] ? Math.max(0.5, Math.min(2, 1 + (lv(PAIR[sk]) - lv(sk)) / 10)) : 1;
        return tilt / rates[sk];
      };
      const t = targets(m);
      const food = m.combat.foods(p)[0];
      const hpCost = food && ctx.econ ? Math.max(1e-7, ctx.econ.value(food.itemId) / food.heal) : 1e-7;
      lastHpCost = hpCost;
      const taskKills = Math.round((S.customState && S.customState.slayData && S.customState.slayData.baseQuantity || 46) * 1.5);
      lastOpts = { hpCost, itemValue: (id) => ctx.econ.value(id), taskKills };
      const val = t.length ? { ...gp.plan(p, t, weightOf, lastOpts), targets: t, autoEnabled: p.autoLoadoutEnabled !== false } : null;
      memo = { key, val };
      return val;
    }
    async function apply(m) {
      const g = suggest(m, true);
      if (!g) return 0;
      let n = 0;
      const order = g.changes.slice().sort((a, b) => (a.slot === "mainhand" ? -1 : 0) - (b.slot === "mainhand" ? -1 : 0));
      for (const c of order) {
        await pace();
        n++;
        status("Gear: " + c.lid + " " + c.slot + " \u2192 " + (c.to || "empty") + "\u2026");
        if (c.to) conn.send("equip_item", { loadoutStyle: c.lid, slot: c.slot, itemId: c.to });
        else conn.send("unequip_item", { loadoutStyle: c.lid, slot: c.slot });
        const lo = S.player.equipmentLoadouts[c.lid] || (S.player.equipmentLoadouts[c.lid] = {});
        lo[c.slot] = c.to;
      }
      if (g.autoChanges.length && !g.autoEnabled) {
        await pace();
        conn.send("toggle_auto_loadout", {});
        S.player.autoLoadoutEnabled = true;
        n++;
      }
      for (const a of g.autoChanges) {
        await pace();
        n++;
        status("Auto loadout: " + a.taskId + " \u2192 " + a.to.loadoutStyle + " / " + a.to.xpToggle + "\u2026");
        conn.send("save_auto_loadout", { mobTaskId: a.taskId, loadoutStyle: a.to.loadoutStyle, xpToggle: a.to.xpToggle });
        (S.player.autoLoadouts || (S.player.autoLoadouts = {}))[a.taskId] = { loadoutStyle: a.to.loadoutStyle, xpToggle: a.to.xpToggle };
      }
      memo.key = null;
      status(n ? "Combat setup updated (" + n + " changes)." : "Combat setup already matches the plan.");
      return n;
    }
    function planWith(m, extra) {
      const p = S.player, ctx = planner.valueContext(m);
      if (!gp || !ctx) return null;
      if (!lastWeightOf) suggest(m);
      const t = targets(m);
      if (!t.length || !lastWeightOf) return null;
      const pp = { ...p, bank: [...p.bank || [], ...extra.map((id) => ({ itemId: id, qty: 1 }))] };
      return gp.plan(pp, t, lastWeightOf, { ...lastOpts, extra });
    }
    function valueWith(m, pOverride) {
      const g = suggest(m);
      if (!g || !lastWeightOf) return null;
      const p2 = { ...pOverride, equipmentLoadouts: { ...pOverride.equipmentLoadouts } };
      for (const [lid, b] of Object.entries(g.loadouts)) p2.equipmentLoadouts[lid] = b.set;
      let tot = 0, ws = 0;
      for (const t of g.targets) {
        const a = g.auto[t.taskId];
        ws += t.w;
        if (!a) continue;
        const f = m.combat.fight(p2, t.taskId, { loadoutId: a.loadoutStyle, xpToggle: a.xpToggle });
        if (!f || !f.safe) continue;
        tot += t.w * (Object.entries(f.xpPerKill).reduce((x, [sk, v]) => x + v * lastWeightOf(sk), 0) - lastHpCost * f.dmgPerKill) / f.secPerKill;
      }
      return ws ? tot / ws : null;
    }
    return { suggest, apply, planWith, valueWith };
  }

  // src/app/crafting.js
  function createCrafting({ win, conn, cfg, planner, gear, levers, supplies, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    let recipes = null, loading = null, memo = { key: null, val: null }, goalMemo = { key: null, val: [] };
    let finishing = null;
    function grabObject(text, key) {
      let i = text.indexOf(key + ":{"), open = "{", close = "}";
      if (i < 0) {
        i = text.indexOf(key + ":[");
        open = "[";
        close = "]";
      }
      if (i < 0) return null;
      let j = i + key.length + 1, d = 0;
      for (; j < text.length; j++) {
        const c = text[j];
        if (c === open) d++;
        else if (c === close) {
          d--;
          if (d === 0) {
            j++;
            break;
          }
        }
      }
      const src = text.slice(i + key.length + 1, j);
      if (!/^[\s\w{}[\]:,."'\-+!]*$/.test(src)) return null;
      if (/\b(function|=>|new|this|window|document)\b/.test(src)) return null;
      return new Function("return " + src)();
    }
    function load() {
      if (recipes || loading) return loading;
      loading = (async () => {
        const html = await win.fetch("/", { credentials: "same-origin" }).then((r) => r.text());
        const m = /src="([^"]*game\.[^"]+\.js)"/.exec(html);
        if (!m) throw new Error("game script not found");
        const cacheKey = "swPlanner.recipes." + m[1];
        try {
          const c = win.localStorage.getItem(cacheKey);
          if (c) {
            const o = JSON.parse(c);
            if (o && o.equipment) {
              recipes = o.equipment;
              finishing = o.finishing || [];
              return recipes;
            }
          }
        } catch (e) {
        }
        const text = await win.fetch(m[1]).then((r) => r.text());
        recipes = grabObject(text, "EQUIPMENT_RECIPES") || {};
        finishing = grabObject(text, "FINISHING_RECIPES") || [];
        try {
          for (const k of Object.keys(win.localStorage)) if (k.startsWith("swPlanner.recipes.")) win.localStorage.removeItem(k);
          win.localStorage.setItem(cacheKey, JSON.stringify({ equipment: recipes, finishing }));
        } catch (e) {
        }
        return recipes;
      })().catch((e) => {
        loading = null;
        throw e;
      });
      return loading;
    }
    const TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 99, 99];
    const WHET_BP = { copper_whetstone: 1, tin_whetstone: 1, iron_whetstone: 2, aluminum_whetstone: 2, mithril_whetstone: 3, titanium_whetstone: 3, platinum_whetstone: 4, iridium_whetstone: 4, tungsten_whetstone: 5, obsidian_whetstone: 5, starfallen_whetstone: 5 };
    const BP_ALMS = [15, 35, 55, 70, 85];
    function whetOk(p, id) {
      const n = WHET_BP[id];
      if (!n && !/whetstone/.test(id)) return true;
      if (!n) return false;
      const bp = p.unlocks && p.unlocks.blueprints || {};
      const alms = p.skills.alms && p.skills.alms.level || 1;
      if (alms < BP_ALMS[n - 1]) return false;
      for (let i = 1; i <= n; i++) if (!bp["whetstone_blueprint_" + i]) return false;
      return true;
    }
    function levelOk(p, r, it, id) {
      if (id && !whetOk(p, id)) return false;
      const tier = it && it.tier || 0;
      const need = TIER_LEVELS[Math.min(12, tier)] || 1;
      const skills = r.skills || (r.skill ? [r.skill] : []);
      return skills.every((sk) => (p.skills[sk] && p.skills[sk].level || 1) >= need) && (tier < 12 || skills.every((sk) => p.capes && p.capes[sk] && p.capes[sk].trimmedCape));
    }
    const has = (p, id) => qty(p, id) + bagQty(p, id) > 0 || [p.raidLoadout].concat(Object.values(p.equipmentLoadouts || {})).some((lo) => lo && Object.values(lo).includes(id));
    let upgradesOf = null;
    const ownedAny = (p, id, depth = 0) => {
      if (has(p, id)) return true;
      if (!recipes || depth > 6) return false;
      if (!upgradesOf) {
        upgradesOf = {};
        for (const [uid, r] of Object.entries(recipes)) for (const x of r.materials || []) if (recipes[x.itemId]) (upgradesOf[x.itemId] = upgradesOf[x.itemId] || []).push(uid);
      }
      return (upgradesOf[id] || []).some((u) => ownedAny(p, u, depth + 1));
    };
    const isUpgrade = (m, r) => (r.materials || []).some((x) => m.items[x.itemId] && m.items[x.itemId].slot);
    const qty = (p, id) => (p.bank || []).filter((b) => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);
    const bagQty = (p, id) => (p.inventory || []).filter((b) => b && b.itemId === id).reduce((a, b) => a + (b.qty || b.count || 0), 0);
    function advise(m) {
      if (!recipes) {
        load().catch(() => {
        });
        return null;
      }
      const p = S.player;
      const ctx = planner.valueContext(m);
      const g = gear && gear.suggest(m);
      if (!p || !ctx || !g) return null;
      const key = JSON.stringify([(p.bank || []).map((b) => b && [b.itemId, b.qty]), Object.values(p.skills).map((s) => s.level)]);
      if (memo.key === key) return memo.val;
      const lv = levers && levers.suggest(m);
      const combatHours = lv && lv.combatHours || cfg.combatHoursGuess;
      const base = g.valuePerSec || 0;
      const out = [];
      let checkedA = 0;
      for (const [id, r] of Object.entries(recipes)) {
        const it = m.items[id];
        if (!it || !r.materials || r.requiresTrimmedCape) continue;
        if (!levelOk(p, r, it, id)) continue;
        if (ownedAny(p, id)) continue;
        if (!r.materials.every((x) => qty(p, x.itemId) >= (x.qty || 1))) continue;
        let cost = 0;
        for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0);
        let gain = 0, faster = 0;
        if (it.slot && promising(m, p, id) && ++checkedA <= 12) {
          const withIt = gear.planWith(m, [id]);
          if (withIt && base > 0 && withIt.valuePerSec > base) {
            faster = 1 - base / withIt.valuePerSec;
            gain += faster * combatHours;
          }
        }
        const sk = r.skill || r.skills && r.skills[0];
        if (r.xpPerCraft && sk && ctx.rates[sk]) gain += r.xpPerCraft / ctx.rates[sk];
        if (!isUpgrade(m, r) && !ctx.o.collectedOf(id)) gain += cfg.logHours || 0;
        if (gain > cost) out.push({ id, name: it.name || id, skill: sk, gain, cost, faster, materials: r.materials });
      }
      out.sort((a, b) => b.gain - b.cost - (a.gain - a.cost));
      memo = { key, val: out.slice(0, 8) };
      return memo.val;
    }
    const FAM_STATS = { melee: ["stabAttack", "slashAttack", "crushAttack", "meleeStrength"], range: ["rangeAttack", "rangeStrength"], magic: ["magicAttack", "magicStrength"] };
    const DEF = ["stabDefense", "slashDefense", "crushDefense", "rangeDefense", "magicDefense"];
    function promising(m, p, id) {
      const it = m.items[id];
      const sum = (x) => Object.values(FAM_STATS).reduce((best, ks) => Math.max(best, ks.reduce((a, k) => a + (x[k] || 0), 0)), 0) + DEF.reduce((a, k) => a + (x[k] || 0), 0) * 0.3;
      let bestOwned = -Infinity;
      for (const b of p.bank || []) {
        const o = b && m.items[b.itemId];
        if (o && o.slot === it.slot && b.qty > 0) bestOwned = Math.max(bestOwned, sum(o));
      }
      for (const lo of Object.values(p.equipmentLoadouts || {})) {
        const o = lo && m.items[lo[it.slot]];
        if (o) bestOwned = Math.max(bestOwned, sum(o));
      }
      return sum(it) > bestOwned;
    }
    function goals(m) {
      if (!recipes) return [];
      const p = S.player;
      const gk = p && JSON.stringify([(p.bank || []).map((b) => b && b.itemId + ":" + b.qty), Object.values(p.skills || {}).map((s) => s.level), p.equipmentLoadouts]);
      if (gk && goalMemo.key === gk) return goalMemo.val;
      const res = goalsRaw(m);
      goalMemo = { key: gk, val: res };
      return res;
    }
    function goalsRaw(m) {
      const p = S.player;
      const ctx = planner.valueContext(m);
      const g = gear && gear.suggest(m);
      if (!p || !ctx || !g || !g.valuePerSec) return [];
      const lv = levers && levers.suggest(m);
      const combatHours = lv && lv.combatHours || cfg.combatHoursGuess;
      const out = [];
      const slots = {};
      let checked = 0;
      for (const [id, r] of Object.entries(recipes)) {
        const it = m.items[id];
        if (!it || !it.slot || !r.materials || r.requiresTrimmedCape || ownedAny(p, id)) continue;
        if (!levelOk(p, r, it, id)) continue;
        const baseItem = r.materials.find((x) => m.items[x.itemId] && m.items[x.itemId].slot);
        if (baseItem && qty(p, baseItem.itemId) < 1 && !Object.values(p.equipmentLoadouts || {}).some((lo) => lo && Object.values(lo).includes(baseItem.itemId))) continue;
        const missing = r.materials.filter((x) => qty(p, x.itemId) < (x.qty || 1)).map((x) => ({ itemId: x.itemId, need: (x.qty || 1) - qty(p, x.itemId), total: x.qty || 1 }));
        if (!missing.length) continue;
        if (missing.some((x) => x.itemId.endsWith("_gem") && !/^(feeble|dire)_gem$/.test(x.itemId))) continue;
        if (!promising(m, p, id)) continue;
        if (++checked > 12) break;
        const w = gear.planWith(m, [id]);
        if (!w || !(w.valuePerSec > g.valuePerSec)) continue;
        const gain = (1 - g.valuePerSec / w.valuePerSec) * combatHours;
        let cost = 0;
        for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0);
        if (gain <= cost) continue;
        out.push({ id, name: it.name || id, slot: it.slot, gain, cost, missing });
      }
      out.sort((a, b) => b.gain - b.cost - (a.gain - a.cost));
      return out.filter((o) => slots[o.slot] ? false : slots[o.slot] = true).slice(0, 6);
    }
    function goalValues(m) {
      const gs = goals(m);
      const map = {};
      for (const gl of gs) {
        const units = gl.missing.reduce((a, x) => a + x.need, 0) || 1;
        const unit = (gl.gain - gl.cost) / units;
        for (const x of gl.missing) {
          const e = map[x.itemId] || (map[x.itemId] = { need: 0, unit: 0 });
          e.need += x.total;
          e.unit = Math.max(e.unit, unit);
        }
      }
      return { goals: gs, map };
    }
    async function apply(m, ids) {
      let n = 0;
      const skip = /* @__PURE__ */ new Set();
      for (let round = 0; round < 20; round++) {
        memo.key = null;
        const c = (advise(m) || []).find((x) => (!ids || ids.includes(x.id)) && !skip.has(x.id) && x.materials.every((y) => qty(S.player, y.itemId) >= (y.qty || 1)));
        if (!c) break;
        await pace();
        status("Crafting " + c.name + "\u2026");
        let reply = null;
        const off = conn.onMessage((type, d) => {
          if (type === "craft_result" || type === "craft_rejected") reply = { type, d };
        });
        conn.send("craft_equipment", { itemId: c.id, quantity: 1, skill: c.skill });
        try {
          await conn.waitFor(() => reply, 1e4, "no answer");
        } catch (e) {
        } finally {
          if (typeof off === "function") off();
        }
        if (reply && reply.type === "craft_rejected") {
          status("The game refused to craft " + c.name + ": " + (reply.d && reply.d.reason || "no reason given") + ".", true);
          skip.add(c.id);
          continue;
        }
        if (!reply) {
          await sleep(1500);
          if (qty(S.player, c.id) < 1) {
            skip.add(c.id);
            continue;
          }
        } else if (!(reply.d && (reply.d.bank || reply.d.bankDelta))) {
          const bank = S.player.bank || (S.player.bank = []);
          for (const x of c.materials) {
            const b = bank.find((e) => e && e.itemId === x.itemId);
            if (b) b.qty = Math.max(0, (b.qty || 0) - (x.qty || 1));
          }
          const have = bank.find((e) => e && e.itemId === c.id);
          if (have) have.qty = (have.qty || 0) + 1;
          else bank.push({ itemId: c.id, qty: 1 });
        }
        skip.add(c.id);
        goalMemo.key = null;
        resMemo.key = null;
        n++;
        await sleep(800);
      }
      memo.key = null;
      if (n) status("Crafted " + n + " item" + (n === 1 ? "" : "s") + ".");
      return n;
    }
    let costDepth = 0;
    function craftCost(m, id) {
      const r = recipes && recipes[id];
      const it = m.items[id];
      if (!r || !r.materials || costDepth > 2) return 0;
      const ctx = planner.valueContext(m);
      if (!ctx) return 0;
      costDepth++;
      try {
        return r.materials.reduce((a, x) => a + (x.qty || 1) * (ctx.econ.baseValue(x.itemId) || 0), 0) / (it && it.batchSize || 1);
      } finally {
        costDepth--;
      }
    }
    let resMemo = { key: null, at: 0, val: null };
    function reservations(m) {
      if (!recipes) return null;
      const p = S.player;
      const ctx = planner.valueContext(m);
      if (!p || !ctx) return null;
      const key = JSON.stringify([(p.bank || []).length, Object.values(p.skills || {}).map((s) => s.level)]);
      if (resMemo.key === key && Date.now() - resMemo.at < 6e4) return resMemo.val;
      const units = {}, why = {};
      const add = (id, n, src) => {
        n = Math.ceil(n);
        if (!id || id === "gold" || !(n > 0)) return;
        units[id] = (units[id] || 0) + n;
        const w = why[id] || (why[id] = {});
        w[src] = (w[src] || 0) + n;
      };
      const plainMat = (id) => {
        const mi = m.items[id];
        return mi && !mi.slot;
      };
      for (const [id, e] of Object.entries(goalValues(m).map || {})) add(id, e.need, "gear goals");
      for (const c of advise(m) || []) for (const x of c.materials) add(x.itemId, x.qty || 1, "planned crafts");
      for (const [id, r] of Object.entries(recipes)) {
        const it = m.items[id];
        if (!it || isUpgrade(m, r) || ctx.o.collectedOf(id) || ownedAny(p, id) || levelOk(p, r, it, id)) continue;
        const mats = [].concat(r.materials || [], r.materialsBySkill && r.materialsBySkill[r.skill] || []);
        for (const x of mats) if (plainMat(x.itemId)) add(x.itemId, x.qty || 1, "collection log");
      }
      const pl = supplies && supplies.potionPlan && supplies.potionPlan(m);
      if (pl && finishing && finishing.length) {
        const xpT = m.xpTable && m.xpTable.xpForLevel || {};
        const xpAt = (lv) => xpT[lv] || 0;
        const brew = p.skills.brew || {};
        const xpNow = brew.xp || 0, xpEnd = xpAt(99) || 5e7;
        const span = Math.max(1, xpEnd - xpNow);
        const bad = ctx.ad && ctx.ad.brew && ctx.ad.brew.activities || [];
        let unfPerHour = 0;
        for (const a of bad) {
          if ((a.level || 1) > (brew.level || 1)) continue;
          const r = m.skilling.activityRate(p, "brew", a);
          if (r && r.secPerProgress) unfPerHour = Math.max(unfPerHour, 3600 / r.secPerProgress);
        }
        const unfTypes = 5;
        const brewHours = ctx.o.hoursLeft && ctx.o.hoursLeft.brew || 0;
        const charges = (t) => t <= 3 ? 100 : t <= 7 ? 50 : 25;
        const lines = [];
        for (const x of Object.values(pl.slots)) {
          if (x.recipe.style === "defensive") lines.push({ x, style: "defensive", share: 1 });
          else for (const st of ["melee", "ranged", "magic"]) lines.push({ x, style: st, share: 1 / 3 });
        }
        for (const { x, style, share } of lines) {
          const line = finishing.filter((f) => f.style === style && f.tier <= 10).sort((a, b) => a.tier - b.tier);
          for (let i = 0; i < line.length; i++) {
            const f = line[i];
            const lo = TIER_LEVELS[f.tier] || 1, hi = i + 1 < line.length ? TIER_LEVELS[line[i + 1].tier] : 100;
            let window2;
            if ((brew.level || 1) >= 99) window2 = i === line.length - 1 ? 1 : 0;
            else window2 = Math.max(0, Math.min(hi >= 100 ? xpEnd : xpAt(hi), xpEnd) - Math.max(xpAt(lo), xpNow)) / span;
            if (!(window2 > 0)) continue;
            const pots = x.potsPerHour * charges(x.recipe.tier) / charges(f.tier);
            const unfCap = ctx.o.have(f.unfPotionId) + brewHours * unfPerHour / unfTypes * window2;
            const need = Math.min(pots * pl.combatLeft * share * window2, unfCap) - ctx.o.have(f.resultId);
            add(f.rawId, need, "potions");
            add(f.procId, need, "potions");
          }
        }
      }
      {
        const xpT = m.xpTable && m.xpTable.xpForLevel || {};
        const xpAt = (lv) => xpT[lv] || 0;
        const finIn = {};
        for (const f of finishing || []) if (f.procId && f.rawId) finIn[f.procId] = f.rawId;
        for (const [sk, sd] of Object.entries(ctx.ad || {})) {
          if (!sd || sd.type !== "processing") continue;
          const acts = sd.activities || [];
          const xpNow = p.skills[sk] && p.skills[sk].xp || 0, xpEnd = xpAt(99) || 5e7;
          if (xpNow >= xpEnd) continue;
          const levels = [...new Set(acts.map((a) => a.level || 1))].sort((a, b) => a - b);
          for (const a of acts) {
            const rec = ctx.o.recipe && ctx.o.recipe(sk, a.id);
            const input = rec && rec.input || finIn[a.id] || (m.items["raw_" + a.id] ? "raw_" + a.id : null);
            if (!input || input === "scrap_loot" || input === "gold") continue;
            const lo = a.level || 1, nx = levels.find((l) => l > lo);
            const band = Math.max(0, Math.min(nx ? xpAt(nx) : xpEnd, xpEnd) - Math.max(xpAt(lo), xpNow));
            if (!(band > 0)) continue;
            const same = acts.filter((x) => (x.level || 1) === lo).length || 1;
            const r = m.skilling.activityRate(p, sk, { ...a, level: Math.min(lo, p.skills[sk] && p.skills[sk].level || 1) });
            const xpEach = r && r.xpPerProgress || a.successXP;
            if (!(xpEach > 0)) continue;
            add(input, band / same / xpEach, "tasks that use it");
          }
        }
      }
      resMemo = { key, at: Date.now(), val: { units, why } };
      return resMemo.val;
    }
    function xpCrafts(m) {
      if (!recipes) {
        load().catch(() => {
        });
        return null;
      }
      const p = S.player;
      const ctx = planner.valueContext(m);
      if (!p || !ctx) return null;
      const rs = reservations(m) || { units: {} };
      const left = {};
      const avail = (id) => id in left ? left[id] : left[id] = qty(p, id) - (rs.units[id] || 0);
      const out = [];
      for (const [id, r] of Object.entries(recipes)) {
        const it = m.items[id];
        if (!it || !r.materials || r.materialsBySkill || r.requiresTrimmedCape || !r.skill) continue;
        if (ctx.o.collectedOf(id) || ownedAny(p, id) || !levelOk(p, r, it, id)) continue;
        if (r.materials.some((x) => {
          const mi = m.items[x.itemId];
          return !mi || mi.slot || /_gem$/.test(x.itemId);
        })) continue;
        if (!r.materials.every((x) => avail(x.itemId) >= (x.qty || 1))) continue;
        for (const x of r.materials) left[x.itemId] -= x.qty || 1;
        out.push({ id, name: it.name || id, skill: r.skill, count: 1, xp: r.xpPerCraft || 0, materials: r.materials, net: 0, log: true });
      }
      const cands = [];
      for (const [id, r] of Object.entries(recipes)) {
        const it = m.items[id];
        const sk = r.skill;
        if (!it || !(r.xpPerCraft > 0) || !r.materials || r.materialsBySkill || r.requiresTrimmedCape || !sk) continue;
        if ((p.skills[sk] && p.skills[sk].level || 1) >= 99 || !ctx.rates[sk]) continue;
        if (!levelOk(p, r, it, id)) continue;
        if (r.materials.some((x) => {
          const mi = m.items[x.itemId];
          return !mi || mi.slot || /_gem$/.test(x.itemId);
        })) continue;
        let cost = 0;
        for (const x of r.materials) cost += (x.qty || 1) * (ctx.econ.value(x.itemId) || 0);
        const units = r.materials.reduce((a, x) => a + (x.qty || 1), 0);
        const ammo = (it.batchSize || 1) > 1 || it.slot === "ammo";
        const outVal = ammo ? (it.batchSize || 1) * (ctx.econ.baseValue(id) || 0) : 0;
        const gain = r.xpPerCraft / ctx.rates[sk] + outVal;
        if (gain <= cost) continue;
        cands.push({ id, r, sk, ammo, gain, cost, per: (gain - cost) / units });
      }
      cands.sort((a, b) => b.ammo - a.ammo || b.per - a.per || b.r.xpPerCraft - a.r.xpPerCraft);
      for (const c of cands) {
        const n = Math.min(1e3, ...c.r.materials.map((x) => Math.floor(avail(x.itemId) / (x.qty || 1))));
        if (!(n > 0) || n * c.r.materials.reduce((a, x) => a + (x.qty || 1), 0) < 10) continue;
        for (const x of c.r.materials) left[x.itemId] -= n * (x.qty || 1);
        out.push({ id: c.id, name: m.items[c.id].name || c.id, skill: c.sk, count: n, xp: n * c.r.xpPerCraft, materials: c.r.materials, net: n * (c.gain - c.cost) });
      }
      return out;
    }
    async function applyXpCrafts(m) {
      let n = 0;
      const skip = /* @__PURE__ */ new Set();
      for (let round = 0; round < 30; round++) {
        resMemo.key = null;
        const c = (xpCrafts(m) || []).find((x) => !skip.has(x.id) && x.materials.every((y) => qty(S.player, y.itemId) >= x.count * (y.qty || 1)));
        if (!c) break;
        skip.add(c.id);
        await pace();
        status("Crafting " + c.count + "\xD7 " + c.name + " for " + c.skill + " XP\u2026");
        let reply = null;
        const off = conn.onMessage((type, d) => {
          if (type === "craft_result" || type === "craft_rejected") reply = { type, d };
        });
        conn.send("craft_equipment", { itemId: c.id, quantity: c.count, skill: c.skill });
        try {
          await conn.waitFor(() => reply, 15e3, "no answer");
        } catch (e) {
        } finally {
          if (typeof off === "function") off();
        }
        if (reply && reply.type === "craft_rejected") {
          status("The game refused to craft " + c.name + ": " + (reply.d && reply.d.reason || "no reason given") + ".", true);
          continue;
        }
        if (reply && !(reply.d && (reply.d.bank || reply.d.bankDelta))) {
          const bank = S.player.bank || (S.player.bank = []);
          for (const x of c.materials) {
            const b = bank.find((e) => e && e.itemId === x.itemId);
            if (b) b.qty = Math.max(0, (b.qty || 0) - c.count * (x.qty || 1));
          }
          const made = c.count * (m.items[c.id] && m.items[c.id].batchSize || 1);
          const have = bank.find((e) => e && e.itemId === c.id);
          if (have) have.qty = (have.qty || 0) + made;
          else bank.push({ itemId: c.id, qty: made });
        }
        memo.key = null;
        goalMemo.key = null;
        n++;
        await sleep(800);
      }
      resMemo.key = null;
      return n;
    }
    const GEM_ORDER = ["feeble_gem", "dire_gem", "savage_gem", "fell_gem", "ancient_gem"];
    const SCRAP_COST = [0, 100, 250, 500, 1e3, 5e3];
    function scrapPlan(m) {
      if (!recipes) return [];
      const p = S.player;
      const ctx = planner.valueContext(m);
      if (!p || !ctx) return [];
      const equipped = new Set([].concat(...Object.values(p.equipmentLoadouts || {}).map((lo) => Object.values(lo || {})), p.raidLoadout ? Object.values(p.raidLoadout) : []));
      const statSum = (it) => ["stabAttack", "slashAttack", "crushAttack", "rangeAttack", "magicAttack", "meleeStrength", "rangeStrength", "magicStrength"].reduce((a, k) => a + (it[k] || 0), 0);
      const out = [];
      for (const b of p.bank || []) {
        if (!b || !(b.qty > 0) || equipped.has(b.itemId)) continue;
        const r = recipes[b.itemId], it = m.items[b.itemId];
        if (!r || !it || !it.slot || !isUpgrade(m, r)) continue;
        const gems = (r.materials || []).filter((x) => GEM_ORDER.includes(x.itemId));
        if (!gems.length) continue;
        const mine = statSum(it);
        const better = [].concat(p.bank || [], [...equipped].map((id) => ({ itemId: id, qty: 1 }))).some((x) => x && x.itemId !== b.itemId && m.items[x.itemId] && m.items[x.itemId].slot === it.slot && statSum(m.items[x.itemId]) > mine * 1.15);
        if (!better) continue;
        const tiers = gems.length;
        const gold = SCRAP_COST[Math.min(SCRAP_COST.length - 1, tiers)];
        const gain = gems.reduce((a, x) => a + (x.qty || 1) * (ctx.econ.value(x.itemId) || 0), 0);
        const cost = gold * (ctx.econ.value("gold") || 0) + (ctx.econ.baseValue(b.itemId) || 0);
        if (gain > cost && qty(p, "gold") >= gold) out.push({ id: b.itemId, name: it.name || b.itemId, gold, gems: gems.map((x) => x.itemId), gain, cost });
      }
      return out.sort((a, c) => c.gain - c.cost - (a.gain - a.cost));
    }
    async function applyScrap(m) {
      let n = 0;
      for (const x of scrapPlan(m)) {
        await pace();
        status("Scrapping " + x.name + " for its gems (" + x.gold + " gold)\u2026");
        let got = null;
        const off = conn.onMessage((type) => {
          if (type === "scrap_gems_result" || type === "scrap_gems_failed") got = type;
        });
        conn.send("scrap_gems", { itemId: x.id });
        try {
          await conn.waitFor(() => got, 8e3, "no answer");
        } catch (e) {
        } finally {
          if (typeof off === "function") off();
        }
        if (got === "scrap_gems_result") n++;
        else break;
        await sleep(1200);
      }
      return n;
    }
    return { craftCost, advise, apply, xpCrafts, applyXpCrafts, reservations, scrapPlan, applyScrap, load, goals, goalValues, finishingRecipes: () => recipes ? finishing : (load().catch(() => {
    }), null) };
  }

  // src/app/rewards.js
  var MAX_CHESTS_PER_OPEN = 50;
  function createRewards({ conn, cfg, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    let thanks = { eligible: false, readyAt: null };
    const first = conn.samples && conn.samples.thanks_status;
    if (first) thanks = { eligible: !!first.eligible, readyAt: first.eligible ? Date.now() : Date.now() + (first.secondsUntilNext || 0) * 1e3 };
    let lastTry = 0;
    const log = [];
    conn.onMessage((type, d) => {
      if (type === "thanks_status" && d) thanks = { eligible: !!d.eligible, readyAt: d.eligible ? Date.now() : Date.now() + (d.secondsUntilNext || 0) * 1e3 };
      if (type === "thanks_reward" && d) {
        thanks = { eligible: false, readyAt: Date.now() + 12 * 36e5 };
        log.unshift({ t: Date.now(), kind: "thanks", gold: d.gold || 0, credits: d.rerollCredits || 0, almsXp: d.almsXp || 0 });
      }
      if (type === "chest_opened" && d) log.unshift({ t: Date.now(), kind: "chest", tier: d.tier, xp: d.discoverXP || 0 });
      if (log.length > 30) log.length = 30;
    });
    const chests = () => [].concat(S.player && S.player.bank || []).filter((b) => b && /^treasure_chest_t\d+$/.test(b.itemId) && (b.qty || 0) > 0);
    function status_() {
      const ready = thanks.eligible || thanks.readyAt != null && Date.now() >= thanks.readyAt;
      return { thanksReady: ready, thanksIn: thanks.readyAt && !ready ? (thanks.readyAt - Date.now()) / 36e5 : 0, chests: chests().map((b) => ({ id: b.itemId, qty: b.qty })), log: log.slice() };
    }
    async function apply() {
      let n = 0;
      const st = status_();
      if (st.thanksReady && Date.now() - lastTry > 10 * 6e4) {
        lastTry = Date.now();
        await pace();
        status("Claiming the Thank You reward\u2026");
        let got = null;
        const off = conn.onMessage((type) => {
          if (type === "thanks_reward" || type === "thanks_status") got = type;
        });
        conn.send("thanks_claim", {});
        try {
          await conn.waitFor(() => got, 8e3, "no answer");
        } catch (e) {
        } finally {
          if (typeof off === "function") off();
        }
        if (got === "thanks_reward") n++;
        else if (!got) thanks = { eligible: false, readyAt: Date.now() + 36e5 };
      }
      for (const b of chests()) {
        let left = b.qty;
        while (left > 0) {
          const q = Math.min(MAX_CHESTS_PER_OPEN, left);
          await pace();
          status("Opening " + q + "\xD7 " + b.itemId + "\u2026");
          let got = false;
          const off = conn.onMessage((type) => {
            if (type === "chest_opened") got = true;
          });
          conn.send("open_chest", q > 1 ? { chestItemId: b.itemId, quantity: q } : { chestItemId: b.itemId });
          try {
            await conn.waitFor(() => got, 8e3, "no answer");
          } catch (e) {
            left = 0;
            break;
          } finally {
            if (typeof off === "function") off();
          }
          left -= q;
          n++;
          await sleep(1500);
        }
      }
      return n;
    }
    return { status: status_, apply };
  }

  // src/app/consumables.js
  var COMBAT_LAMP_SKILLS = ["strike", "heft", "sight", "draw", "focus", "surge"];
  function createConsumables({ conn, cfg, planner, status }) {
    let hold = [];
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    const bankOf = (p) => (p.bank || []).filter((b) => b && (b.qty || 0) > 0);
    function plan(m) {
      const p = S.player;
      if (!p) return [];
      const ctx = planner.valueContext(m);
      const lvl = (s) => p.skills[s] && p.skills[s].level || 1;
      const left = (s) => Math.max(0, 5e7 - (p.skills[s] && p.skills[s].xp || 0));
      const hl = ctx && ctx.o.hoursLeft || {};
      const out = [];
      hold = [];
      for (const b of bankOf(p)) {
        const it = m.items[b.itemId];
        if (!it || it.type !== "consumable") continue;
        if (it.consumableType === "teleport") out.push({ kind: "crystal", id: b.itemId, qty: b.qty, text: "Consume " + b.qty + "\xD7 " + (it.name || b.itemId) + " (+" + b.qty * (it.chargesPerUse || 5) + " teleport charges)" });
        if (it.consumableType === "combat_lamp" && ctx) {
          const sk = COMBAT_LAMP_SKILLS.filter((s) => left(s) >= (it.xpFlat || 0) && ctx.rates[s] > 0).sort((a, c) => ctx.rates[a] - ctx.rates[c])[0];
          if (sk) out.push({ kind: "lamp", id: b.itemId, skill: sk, qty: b.qty, text: "Use " + b.qty + "\xD7 " + (it.name || b.itemId) + " on " + sk + " (" + ((it.xpFlat || 0) / ctx.rates[sk]).toFixed(1) + " h each)" });
        }
        if (it.consumableType === "lamp" && ctx) {
          const mult = it.xpMultiplier || 0;
          let bestNow = null, bestLater = 0;
          for (const sk of Object.keys(ctx.ad || {})) {
            if (!p.skills[sk] || sk === "alms") continue;
            const xp = p.skills[sk].xp || 0, L = lvl(sk);
            if (xp >= 5e7) continue;
            const gain = mult * L;
            if (gain > left(sk)) continue;
            const h0 = m.valuation.skillHoursFrom(p, sk, xp, ctx.ad), h1 = m.valuation.skillHoursFrom(p, sk, xp + gain, ctx.ad);
            const now = isFinite(h0) && isFinite(h1) ? h0 - h1 : 0;
            if (!bestNow || now > bestNow.h) bestNow = { sk, h: now, L };
            for (let L2 = Math.max(L + 1, 10); L2 <= 98; L2 += 4) {
              const r = m.valuation.rateAt(p, sk, L2, ctx.ad);
              if (r > 0) bestLater = Math.max(bestLater, mult * L2 / r);
            }
          }
          if (bestNow && bestNow.h > 0 && bestNow.h >= bestLater) out.push({ kind: "lamp", id: b.itemId, skill: bestNow.sk, qty: 1, text: "Use " + (it.name || b.itemId) + " on " + bestNow.sk + " (saves " + bestNow.h.toFixed(1) + " h now vs " + bestLater.toFixed(1) + " h at best later)" });
          else if (bestNow) hold.push({ id: b.itemId, qty: b.qty, now: bestNow, later: bestLater, text: "Keep " + b.qty + "\xD7 " + (it.name || b.itemId) + ": " + bestLater.toFixed(1) + " h at a later level vs " + Math.max(0, bestNow.h).toFixed(1) + " h now" });
        }
      }
      return out;
    }
    async function apply(m) {
      let n = 0;
      for (const x of plan(m)) {
        await pace();
        status(x.text + "\u2026");
        let got = null;
        const want = x.kind === "crystal" ? ["crystal_result"] : ["lamp_result", "lamp_rejected"];
        const off = conn.onMessage((type) => {
          if (want.includes(type)) got = type;
        });
        if (x.kind === "crystal") conn.send("use_teleport_crystal", x.qty > 1 ? { crystalId: x.id, quantity: x.qty } : { crystalId: x.id });
        else conn.send("use_lamp", { lampId: x.id, skillId: x.skill, quantity: x.qty });
        try {
          await conn.waitFor(() => got, 8e3, "no answer");
        } catch (e) {
        } finally {
          if (typeof off === "function") off();
        }
        if (got && got !== "lamp_rejected") n++;
        await sleep(1200);
      }
      return n;
    }
    return { plan, apply, held: () => hold.slice() };
  }

  // src/app/slayLane.js
  var MASTERS = [
    { id: "tier1", name: "Valthor", word: "feeble", levelMin: 1 },
    { id: "tier2", name: "Seraphine", word: "dire", levelMin: 30 },
    { id: "tier3", name: "Draven", word: "savage", levelMin: 50 },
    { id: "tier4", name: "Morwenna", word: "fell", levelMin: 70 },
    { id: "tier6", name: "Varyndra", word: "chaos", levelMin: 75 },
    { id: "tier5", name: "Azrathel", word: "ancient", levelMin: 90 }
  ];
  function expectedBest(skill, slay, nSkill, nSlay, draws = 3e3) {
    if (!skill.length && !slay.length) return null;
    let sum = 0;
    for (let i = 0; i < draws; i++) {
      let best = -Infinity;
      for (let j = 0; j < nSkill && skill.length; j++) best = Math.max(best, skill[Math.random() * skill.length | 0]);
      for (let j = 0; j < nSlay && slay.length; j++) best = Math.max(best, slay[Math.random() * slay.length | 0]);
      sum += best;
    }
    return sum / draws;
  }
  function createSlayLane({ conn, cfg, planner, knowledge, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    function masterValues(m, p, ctx) {
      const slay = p.skills.slay && p.skills.slay.level || 1;
      const w = (sk) => ctx.rates[sk] ? 1 / ctx.rates[sk] : 0;
      const out = [];
      for (const ms of MASTERS) {
        if (slay < ms.levelMin) continue;
        const vals = [];
        for (const e of m.encounters || []) {
          if (e.isSlay === false || e.taskId.split("_")[0] !== ms.word || (e.slayRequired || 1) > slay) continue;
          let f = null;
          try {
            f = m.combat.bestFight(p, e.taskId);
          } catch (er) {
            f = null;
          }
          if (!f || !f.safe || !(f.secPerKill > 0)) {
            vals.push(0);
            continue;
          }
          vals.push(Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * w(sk), 0) * 3600 / f.secPerKill);
        }
        if (!vals.length) continue;
        vals.sort((a, b) => b - a);
        const top = vals.slice(0, Math.max(1, Math.ceil(vals.length / 2)));
        out.push({ ...ms, value: top.reduce((a, b) => a + b, 0) / top.length, safe: vals.filter((v) => v > 0).length, total: vals.length });
      }
      return out;
    }
    function suggest(m) {
      const p = S.player;
      const ctx = planner.valueContext(m);
      if (!p || !ctx) return null;
      const curLane = p.queueLane || "skills", curMaster = p.queueMaster || "tier1";
      const sk = knowledge ? knowledge.optionRates("skill") : [], sl = knowledge ? knowledge.optionRates("slay") : [];
      let lane = curLane, laneNote = "needs ~15 rows of each kind first (" + sk.length + " skilling / " + sl.length + " slay options seen)";
      if (sk.length >= 15 && sl.length >= 15) {
        const eSkills = expectedBest(sk, sl, 2, 1), eSlay = expectedBest(sk, sl, 1, 2);
        const better = eSlay > eSkills ? "slay" : "skills";
        const gap = Math.abs(eSlay - eSkills) / Math.max(1e-6, Math.abs(eSkills));
        if (better !== curLane && gap > 0.03) lane = better;
        laneNote = "best option of a row: 2 skilling + 1 slay \u2192 " + eSkills.toFixed(3) + ", 1 skilling + 2 slay \u2192 " + eSlay.toFixed(3) + " h per task-hour";
      }
      const mv = masterValues(m, p, ctx);
      const cur = mv.find((x) => x.id === curMaster);
      const best = mv.slice().sort((a, b) => b.value - a.value)[0];
      const master = best && (!cur || best.value > cur.value * 1.05) ? best.id : curMaster;
      return { lane, curLane, laneNote, master, curMaster, masters: mv };
    }
    async function apply(m) {
      const sg = suggest(m);
      if (!sg) return 0;
      let n = 0;
      if (sg.lane !== sg.curLane) {
        await pace();
        status("Task lane \u2192 " + sg.lane + "\u2026");
        conn.send("task_queue_set_lane", { lane: sg.lane });
        S.player.queueLane = sg.lane;
        n++;
      }
      if (sg.master !== sg.curMaster) {
        await pace();
        status("Slay master \u2192 " + sg.master + "\u2026");
        conn.send("task_queue_set_master", { masterId: sg.master });
        S.player.queueMaster = sg.master;
        n++;
      }
      return n;
    }
    return { suggest, apply };
  }

  // src/app/dailyTools.js
  var DAY_MS = 864e5;
  function createDailyTools({ conn, cfg, planner, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    const owns = (p, bucket) => Object.values(p.unlocks && p.unlocks[bucket] || {}).some(Boolean);
    const today = () => Math.floor(Date.now() / DAY_MS);
    const ready = (p, bucket, dayKey) => owns(p, bucket) && p[dayKey] !== today();
    function rows(m) {
      const c = planner.valueContext(m);
      const p = S.player;
      if (!c || !p) return [];
      return (S.taskQueue || []).map((row, i) => {
        const sel = (row.options || [])[row.selectedIndex || 0];
        const t = sel && sel.task || {};
        let v = null;
        try {
          v = sel ? m.valuation.optionValue(c.p, sel, c.o) : null;
        } catch (e) {
          v = null;
        }
        return { i, sel, sig: m.slotSig(row), used: !!(t.stamped || t.bounty || t.written), lucky: !!t.lucky, v, rate: v && v.spend > 0 ? v.hours / v.spend : -Infinity };
      }).filter((r) => r.sel && r.v && !r.v.unsafe);
    }
    function plan(m) {
      const p = S.player;
      if (!p) return [];
      const rs = rows(m).filter((r) => !r.used);
      const out = [];
      const taken = /* @__PURE__ */ new Set();
      if (ready(p, "luckyStamps", "luckyStampDay")) {
        const r = rs.filter((x) => !x.lucky).sort((a, b) => b.v.hours + b.v.spend - (a.v.hours + a.v.spend))[0];
        if (r) {
          taken.add(r.i);
          out.push({ tool: "stamp", row: r, text: "Lucky Stamp on row " + (r.i + 1) + " (+" + (r.v.hours + r.v.spend).toFixed(2) + " h)" });
        }
      }
      if (ready(p, "bountySeals", "bountySealDay")) {
        const r = rs.filter((x) => !taken.has(x.i) && x.v.hours > 0).sort((a, b) => b.rate - a.rate)[0];
        if (r) {
          taken.add(r.i);
          out.push({ tool: "seal", row: r, text: "Bounty Seal on row " + (r.i + 1) + " (+" + r.v.hours.toFixed(2) + " h)" });
        }
      }
      if (ready(p, "mastersWrits", "mastersWritDay")) {
        const r = rs.filter((x) => !taken.has(x.i)).sort((a, b) => a.rate - b.rate)[0];
        if (r) out.push({ tool: "writ", row: r, text: "Master's Writ replaces row " + (r.i + 1) + " with the best activity on offer" });
      }
      return out;
    }
    async function writMenu() {
      let menu = null;
      const off = conn.onMessage((type, d) => {
        if (type === "writ_menu") menu = d || {};
      });
      conn.send("task_queue_writ_menu", {});
      try {
        await conn.waitFor(() => menu, 8e3, "no menu");
      } catch (e) {
        menu = null;
      } finally {
        if (typeof off === "function") off();
      }
      return menu;
    }
    function bestWrit(m, menu) {
      const c = planner.valueContext(m);
      if (!c || !menu) return null;
      let best = null;
      for (const sk of menu.skills || []) for (const a of sk.activities || []) for (const nodeId of a.nodes || []) {
        const qty = Math.round((/^(cook|smith|craft|imbue|brew|barter|discover)$/.test(sk.skill) ? 40 : 60) * Math.pow(1.25, 5));
        const opt = { kind: "skill", task: { skill: sk.skill, activityId: a.id, nodeId, tier: a.tier, quantity: qty } };
        let v = null;
        try {
          v = m.valuation.optionValue(c.p, opt, c.o);
        } catch (e) {
          v = null;
        }
        const rate = v && v.spend > 0 ? v.hours / v.spend : -Infinity;
        if (!best || rate > best.rate) best = { skill: sk.skill, activityId: a.id, nodeId, rate };
      }
      return best;
    }
    async function apply(m) {
      let n = 0;
      for (const x of plan(m)) {
        const sigs = (S.taskQueue || []).map((r) => m.slotSig(r));
        const idx = sigs.indexOf(x.row.sig);
        if (idx < 0) continue;
        await pace();
        if (x.tool === "stamp") {
          status("Lucky Stamp on row " + (idx + 1) + "\u2026");
          conn.send("task_queue_lucky_stamp", { slotIndex: idx, queueSig: x.row.sig });
          S.player.luckyStampDay = today();
          n++;
        }
        if (x.tool === "seal") {
          status("Bounty Seal on row " + (idx + 1) + "\u2026");
          conn.send("task_queue_bounty_seal", { slotIndex: idx, queueSig: x.row.sig });
          S.player.bountySealDay = today();
          n++;
        }
        if (x.tool === "writ") {
          const menu = await writMenu();
          const b = bestWrit(m, menu);
          if (!b || !(b.rate > x.row.rate)) {
            S.player.mastersWritDay = today();
            continue;
          }
          status("Master's Writ: " + b.skill + " " + b.activityId + " at " + b.nodeId + "\u2026");
          conn.send("task_queue_masters_writ", { slotIndex: idx, queueSig: x.row.sig, skill: b.skill, activityId: b.activityId, nodeId: b.nodeId, qtyLever: 5 });
          S.player.mastersWritDay = today();
          n++;
        }
        await sleep(1500);
      }
      return n;
    }
    return { plan, apply };
  }

  // src/app/barterPanel.js
  function createBarterPanel({ conn, cfg, planner, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    const bankQty = (p, id) => (p.bank || []).filter((b) => b && b.itemId === id).reduce((a, b) => a + (b.qty || 0), 0);
    function plan(m) {
      const p = S.player;
      const bp = p && p.barterPanel;
      const ctx = planner.valueContext(m);
      if (!bp || !bp.slots || !ctx) return null;
      const lvl = p.skills.barter && p.skills.barter.level || 1;
      if (lvl < 10) return null;
      const charges = Math.max(0, bp.remainingQty | 0);
      const gold = ctx.econ.value("gold") || 0;
      const notes = Object.values(p.unlocks && p.unlocks.notes || {}).filter(Boolean).length;
      const panelXp = lvl * (10 + 10 * notes);
      const xpHours = ctx.rates.barter ? panelXp / ctx.rates.barter : 0;
      const trades = [];
      bp.slots.forEach((s, i) => {
        if (!s || !s.unlocked || !s.itemId || !(s.price > 0)) return;
        const v = ctx.econ.value(s.itemId) || 0;
        if (s.xpOnBuy) trades.push({ i, side: "buy", itemId: s.itemId, per: v - s.price * gold, max: Math.floor(bankQty(p, "gold") / s.price), price: s.price });
        else trades.push({ i, side: "sell", itemId: s.itemId, per: s.price * gold - v, max: Math.max(0, bankQty(p, s.itemId) - 1), price: s.price });
      });
      trades.sort((a, b) => b.per - a.per);
      let left = charges;
      const out = [];
      for (const t of trades.filter((x) => x.per > 0)) {
        const q = Math.min(left, t.max);
        if (q > 0) {
          out.push({ ...t, qty: q });
          left -= q;
        }
      }
      if (left > 0) {
        const fill = [];
        let need = left, loss = 0;
        for (const t of trades.filter((x) => x.per <= 0)) {
          const q = Math.min(need, t.max);
          if (q > 0) {
            fill.push({ ...t, qty: q });
            need -= q;
            loss += -t.per * q;
          }
          if (need <= 0) break;
        }
        if (need <= 0 && loss < xpHours) {
          out.push(...fill);
          left = 0;
        }
      }
      const reroll = charges <= 0 && (p.barterRerollCredits || 0) >= 10;
      return { charges, trades: out, reroll, panelXp, xpHours };
    }
    async function apply(m) {
      const pl = plan(m);
      if (!pl) return 0;
      let n = 0;
      if (pl.reroll) {
        await pace();
        status("Rerolling the barter panel\u2026");
        conn.send("barter_reroll", {});
        await sleep(1500);
        return 1;
      }
      for (const t of pl.trades) {
        await pace();
        status((t.side === "buy" ? "Buying " : "Selling ") + t.qty + "\xD7 " + t.itemId + " at the barter panel\u2026");
        let got = null;
        const off = conn.onMessage((type) => {
          if (type === "barter_result" || type === "barter_rejected") got = type;
        });
        conn.send(t.side === "buy" ? "barter_buy" : "barter_sell", { slotIndex: t.i, quantity: t.qty });
        try {
          await conn.waitFor(() => got, 8e3, "no answer");
        } catch (e) {
        } finally {
          if (typeof off === "function") off();
        }
        if (got === "barter_rejected") break;
        n++;
        await sleep(1e3);
      }
      return n;
    }
    return { plan, apply };
  }

  // src/core/talents.js
  var REFUND_CREDITS = 3;
  function planTree({ tree, allocated = [], level = 1, nodeValue, creditHours = 0 }) {
    if (!tree || !tree.nodes) return null;
    const byId = {};
    for (const n of tree.nodes) byId[n.id] = n;
    const starter = tree.starter && tree.starter.id;
    const points = Math.max(0, level || 1);
    const val = {};
    const v = (id) => id in val ? val[id] : val[id] = Math.max(0, nodeValue(byId[id]) || 0);
    const can = (n, have) => (!n.requiresLevel || level >= n.requiresLevel) && (n.requires || []).every((r) => r === starter || have.has(r));
    function grow(start2) {
      const have = new Set(start2);
      while (have.size < points) {
        let best = null;
        for (const n of tree.nodes) {
          if (have.has(n.id) || n.id === starter) continue;
          if (n.requiresLevel && level < n.requiresLevel) continue;
          const path = [];
          const need = (id) => {
            if (id === starter || have.has(id) || path.includes(id)) return true;
            const x = byId[id];
            if (!x || x.requiresLevel && level < x.requiresLevel) return false;
            for (const r of x.requires || []) if (!need(r)) return false;
            path.push(id);
            return true;
          };
          if (!need(n.id)) continue;
          if (have.size + path.length > points) continue;
          const gain = path.reduce((a, id) => a + v(id), 0);
          const score = gain / path.length;
          if (!best || score > best.score) best = { path, score, gain };
        }
        if (!best || best.gain <= 0) break;
        for (const id of best.path) have.add(id);
      }
      return have;
    }
    const total = (set) => [...set].reduce((a, id) => a + v(id), 0);
    const cur = new Set(allocated.filter((id) => byId[id]));
    const keep = grow(cur);
    const fresh = grow(/* @__PURE__ */ new Set());
    const refunds = [...cur].filter((id) => !fresh.has(id));
    const respecGain = total(fresh) - total(keep);
    const respecCost = refunds.length * REFUND_CREDITS * creditHours;
    const respec = refunds.length > 0 && respecGain > respecCost;
    const target = respec ? fresh : keep;
    const refundOrder = [];
    if (respec) {
      const left = new Set(cur);
      let progress2 = true;
      const toGo = new Set(refunds);
      while (toGo.size && progress2) {
        progress2 = false;
        for (const id of [...toGo]) {
          const dependents = [...left].some((o) => o !== id && (byId[o].requires || []).includes(id));
          if (!dependents) {
            refundOrder.push(id);
            toGo.delete(id);
            left.delete(id);
            progress2 = true;
          }
        }
      }
    }
    const base = new Set(respec ? [...cur].filter((id) => fresh.has(id)) : cur);
    const allocOrder = [];
    const todo = new Set([...target].filter((id) => !base.has(id)));
    let progress = true;
    while (todo.size && progress) {
      progress = false;
      for (const id of [...todo]) if (can(byId[id], base)) {
        allocOrder.push(id);
        base.add(id);
        todo.delete(id);
        progress = true;
      }
    }
    return {
      points,
      spent: cur.size,
      value: total(target),
      valueNow: total(cur),
      keepValue: total(keep),
      freshValue: total(fresh),
      respec,
      respecGain,
      respecCost,
      refunds: refundOrder,
      allocations: allocOrder,
      values: val
    };
  }

  // src/app/talentApp.js
  function createTalentApp({ conn, cfg, levers, gear, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    let memo = { key: null, val: null };
    function advise(m) {
      const p = S.player;
      const sg = levers && levers.suggest(m);
      if (!p || !sg || !m.raidTrees) return null;
      const key = JSON.stringify([p.raidTrees, p.skills.delve, p.skills.fortify, Math.round(sg.totalPlan), S.customState && S.customState.rerollCredits]);
      if (memo.key === key) return memo.val;
      const H = sg.hours || {};
      const fin = (x) => isFinite(x) ? x : 0;
      const leverSkills = Object.keys(sg.current || {}).filter((k) => k !== "quests" && k !== "luck");
      const skillH = leverSkills.reduce((a, k) => a + fin(H[k]), 0);
      const all = fin(sg.totalPlan);
      const combatH = fin(sg.combatHours);
      const base = gear ? gear.valueWith(m, p) : null;
      const combatFrac = (node) => {
        if (!base) return 0;
        const tree = node.tree;
        const alloc = (p.raidTrees && p.raidTrees[tree] && p.raidTrees[tree].allocated || []).concat([node.id]);
        const p2 = { ...p, raidTrees: { ...p.raidTrees || {}, [tree]: { ...(p.raidTrees || {})[tree] || {}, allocated: alloc } } };
        const w = gear.valueWith(m, p2);
        return w && w > base ? 1 - base / w : 0;
      };
      const nodeValue = (n) => {
        const v = n.value || 0;
        switch (n.effect) {
          case "globalXpPct":
            return v / 100 * all;
          case "skillingXpPct":
            return v / 100 * skillH;
          case "combatXpPct":
            return v / 100 * combatH;
          case "slayXpPct":
            return v / 100 * fin(H.slay);
          case "delveXpPct":
            return v / 100 * fin(H.delve);
          case "fortifyXpPct":
            return v / 100 * fin(H.fortify);
          case "moveSpeedPct":
            return v / 100 * 0.25 * skillH;
          case "successPct":
            return v / 100 * 0.5 * skillH;
          case "doubleGatherPct":
            return v / 100 * 0.5 * skillH;
          case "saveMaterialPct":
            return v / 100 * 0.15 * skillH;
          case "actionTimeSec":
            return v / 8 * skillH;
          case "foodHeal":
            return v * 0.5;
          case "barterPanelXp":
            return v * 0.5;
          case "corruptChancePct":
            return v / 100 * 4 * fin(H.slay);
          default:
            return combatFrac(n) * combatH;
        }
      };
      const creditHours = sg && sg.perTaskHours ? sg.perTaskHours / 2 : 0.01;
      const out = {};
      for (const t of ["delve", "fortify"]) {
        const tree = m.raidTrees[t];
        if (!tree) continue;
        const level = p.skills[t] && p.skills[t].level || 1;
        out[t] = planTree({ tree, allocated: p.raidTrees && p.raidTrees[t] && p.raidTrees[t].allocated || [], level, nodeValue, creditHours });
        out[t].nodesById = Object.fromEntries(tree.nodes.map((n) => [n.id, n]));
      }
      out.credits = S.customState && S.customState.rerollCredits || p.rerollCredits || 0;
      memo = { key, val: out };
      return out;
    }
    async function apply(m) {
      const a = advise(m);
      if (!a) return 0;
      let n = 0;
      for (const t of ["delve", "fortify"]) {
        const r = a[t];
        if (!r) continue;
        for (const id of r.refunds) {
          if (a.credits - n * 3 < 3 + (cfg.rerollReserve || 0)) break;
          await pace();
          status("Refunding " + t + " talent " + id + "\u2026");
          conn.send("refund_talent", { tree: t, nodeId: id });
          n++;
        }
        for (const id of r.allocations) {
          await pace();
          status("Allocating " + t + " talent " + id + "\u2026");
          conn.send("allocate_talent", { tree: t, nodeId: id });
          n++;
        }
      }
      memo.key = null;
      if (n) status("Talents updated (" + n + " changes).");
      return n;
    }
    return { advise, apply };
  }

  // src/app/alms.js
  var PERKS = [
    [10, "Food Saver +2%, Missile Saver +5%"],
    [15, "Whetstone blueprint 1, Arrow Saver +5%"],
    [20, "Potion efficiency +20%, Missile Saver +5%"],
    [25, "+5% XP (with Luck 25), quest XP +25%"],
    [35, "Food Saver +2%, blueprint 2"],
    [40, "Potion efficiency +20%, Arrow Saver +5%"],
    [45, "Food/Missile Saver"],
    [50, "+XP tier (with Luck 50), quest XP +25%"],
    [55, "Food Saver, blueprint 3"],
    [65, "Potion efficiency, Arrow Saver"],
    [70, "Blueprint 4, Missile Saver"],
    [75, "+XP tier (with Luck 75), quest XP +25%"],
    [80, "Food/Arrow Saver"],
    [85, "Blueprint 5, Missile Saver"],
    [95, "Potion efficiency"],
    [100, "quest XP +25%"]
  ];
  function createAlms({ conn, cfg, planner, knowledge, status }) {
    const S = conn.state;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const pace = () => sleep(1e3 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));
    function advise(m) {
      const p = S.player;
      if (!p || !p.skills || !m.xpTable) return null;
      const bankGold = (p.bank || []).filter((b) => b && b.itemId === "gold").reduce((a, b) => a + (b.qty || 0), 0);
      const totalLevel = Object.values(p.skills).reduce((a, s) => a + (s.level || 1), 0);
      const death = 10 * totalLevel;
      let barter = 0;
      for (const sl of S.taskQueue || []) for (const o of sl && sl.options || []) {
        const t = o && o.task;
        if (!t || t.skill !== "barter") continue;
        const y = knowledge && knowledge.yieldOf("barter", t.activityId);
        const gpa = y && y.n >= 10 && y.goldConsumed ? y.goldConsumed / y.n : Math.round(3 * Math.pow(1.8, t.tier || 0));
        barter = Math.max(barter, gpa * (t.quantity || 0) * 1.3);
      }
      const reserve = Math.ceil(death + barter + (cfg.almsExtraReserve || 0));
      const donate = Math.max(0, bankGold - reserve);
      const alms = p.skills.alms || { xp: 0, level: 1 };
      const ctx = planner.valueContext(m);
      const bonus = ctx ? 0 : 0;
      const mult = 1 + (m.skilling.xpBonus(p, "alms") || 0) + bonus;
      const xpAfter = (alms.xp || 0) + donate * mult;
      let lvlAfter = alms.level || 1;
      while (m.xpTable.xpForLevel[lvlAfter + 1] != null && xpAfter >= m.xpTable.xpForLevel[lvlAfter + 1]) lvlAfter++;
      const next = PERKS.find(([l]) => l > (alms.level || 1));
      const goldToNext = next ? Math.max(0, Math.ceil((m.xpTable.xpForLevel[next[0]] - (alms.xp || 0)) / mult)) : 0;
      const claimed = p.collections && p.collections.alms_rewards || {};
      const claim = [];
      for (let l = 5; l <= Math.min(lvlAfter, 120); l += 5) if (!claimed["lv" + l]) claim.push(l);
      return { bankGold, reserve, death, barter: Math.round(barter), donate, levelNow: alms.level || 1, levelAfter: lvlAfter, next, goldToNext, claim, mult };
    }
    async function apply(m) {
      const a = advise(m);
      if (!a) return 0;
      let n = 0;
      if (a.donate >= (cfg.almsMinDonation || 100)) {
        await pace();
        status("Donating " + a.donate.toLocaleString() + " gold to Alms\u2026");
        conn.send("alms_donate", { amount: a.donate });
        n++;
        await sleep(1200);
      }
      const after = advise(m) || a;
      const levels = after.claim.filter((l) => l <= (S.player.skills.alms && S.player.skills.alms.level || 1));
      if (levels.length) {
        await pace();
        status("Claiming Alms Path rewards (levels " + levels.join(", ") + ")\u2026");
        conn.send("alms_claim", { levels });
        n++;
      }
      return n;
    }
    return { advise, apply };
  }

  // src/app/exportData.js
  var PRIVATE_KEYS = /token|email|password|session|auth|ip$|^ip|friends|muted|blocked|otherPlayers|chat|clan(Members|Chat)|steamId|discord/i;
  function scrub(v, depth) {
    if (!v || typeof v !== "object" || depth > 2 || Array.isArray(v)) return v;
    const out = {};
    for (const k of Object.keys(v)) if (!PRIVATE_KEYS.test(k)) out[k] = scrub(v[k], depth + 1);
    return out;
  }
  async function exportData({ conn, version, status, doc, telemetry, knowledge }) {
    status("Collecting your data\u2026");
    let custom = null;
    try {
      custom = await conn.refreshCustomState();
    } catch (e) {
    }
    const S = conn.state;
    const out = {
      exportedAt: (/* @__PURE__ */ new Date()).toISOString(),
      script: "scapewatch-planner " + version,
      gameInit: scrub(conn.samples.game_init, 0),
      customState: custom,
      latest: { currentTask: S.currentTask, taskQueue: S.taskQueue, slayTask: S.slayTask, quests: S.quests, scrolls: S.scrolls },
      messageExamples: Object.fromEntries(Object.entries(conn.samples).filter(([k]) => k !== "game_init")),
      predictionCheck: telemetry ? telemetry.summary() : null,
      knowledge: knowledge ? knowledge.data() : null,
      recorded: telemetry ? await telemetry.exportAll().catch(() => null) : null
    };
    const blob = new Blob([JSON.stringify(out)], { type: "application/json" });
    const a = doc.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "scapewatch-data-" + (/* @__PURE__ */ new Date()).toISOString().slice(0, 10) + ".json";
    doc.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5e3);
    status("Saved " + a.download + (custom ? "." : " (point settings were not included)."));
  }

  // src/ui/styles.js
  var CSS = `
:host{all:initial}
.p{position:fixed;z-index:2147483000;width:360px;max-height:80vh;display:flex;flex-direction:column;background:#1d1a14ee;color:#eadfc8;
   border:1px solid #8a6d2f;border-radius:8px;font:12px/1.35 system-ui,Segoe UI,sans-serif;box-shadow:0 6px 24px #000a}
.h{display:flex;align-items:center;gap:6px;padding:6px 8px;background:#2b2418;border-bottom:1px solid #5b4720;cursor:move;border-radius:8px 8px 0 0;user-select:none}
.h b{flex:1;color:#f3c55b;font-size:13px}
.h small{color:#8f8166;font-weight:400}
.h button{all:unset;cursor:pointer;padding:0 6px;color:#f3c55b;font-size:14px}
.b{overflow:auto;padding:8px;display:flex;flex-direction:column;gap:8px}
.notice{background:#4a3a12;border:1px solid #a07a20;border-radius:5px;padding:5px 7px;color:#ffe3a3}
.set{display:grid;grid-template-columns:1fr 1fr;gap:3px 8px}
.set label{display:flex;gap:5px;align-items:center;cursor:pointer}
.pace{display:flex;gap:6px;align-items:center;grid-column:1/3}
.pace input{width:44px;background:#0006;color:#eadfc8;border:1px solid #5b4720;border-radius:4px;padding:1px 3px}
.row{border:1px solid #3d3220;border-radius:6px;padding:4px;background:#0003}
.row.head{opacity:.8}
.rh{display:flex;align-items:center;gap:6px;margin-bottom:3px;color:#bfae8a}
.pin{all:unset;cursor:pointer;opacity:.35}.pin.on{opacity:1}
.chips{display:flex;flex-direction:column;gap:2px}
.chip{display:flex;gap:6px;align-items:center;padding:3px 5px;border-radius:4px;cursor:pointer;border:1px solid transparent}
.chip:hover{background:#ffffff10}
.chip.sel{border-color:#6f5a2c}
.chip.plan{background:#3a5a2a55;border-color:#79b04f}
.chip.off{opacity:.38}
.chip .n{flex:1;min-width:0}
.chip .n small{display:block;color:#a99a7c}
.tag{font-size:10px;padding:0 4px;border-radius:3px;background:#5b4720;color:#ffe3a3;white-space:nowrap}
.tag.q{background:#6b5310}.tag.s{background:#365a6e}.tag.u{background:#7a3b1d}.tag.v{background:#2f4d2a;color:#cfeec4}
.tabs{display:flex;gap:4px;margin-bottom:6px}.tab{flex:1;background:#2a251c;border:1px solid #6d5a33;color:#eadfc8;border-radius:4px;padding:3px;cursor:pointer;font:inherit}.tab.on{background:#5b4720;color:#ffe3a3}
.own{margin:2px 0}.own summary{cursor:pointer}
.p.wide{width:460px}
.sec{font-weight:600;margin:8px 0 4px;color:#ffe3a3}.blk{display:block;margin:2px 0}.log{max-height:120px;overflow:auto}
table.lv{width:100%;border-collapse:collapse}table.lv td,table.lv th{padding:1px 4px;border-bottom:1px solid #3a3122;text-align:left}table.lv .r{text-align:right}table.lv .chg{color:#9fe08f;font-weight:700}
select{background:#2a251c;color:#eadfc8;border:1px solid #6d5a33;border-radius:3px;font:inherit}
.btns{display:flex;gap:6px}
.btns button{flex:1;cursor:pointer;padding:6px;border-radius:5px;border:1px solid #8a6d2f;background:#3b2f19;color:#f3c55b;font-weight:600}
.btns button.go{background:#56401a}
.btns button.sm{flex:0 0 auto;font-weight:400;color:#bfae8a}
.st{min-height:16px;color:#cfe3a8}.st.err{color:#ff9d7a}
.plan{color:#bfae8a}
.help{color:#8f8166;font-size:11px}
`;

  // src/ui/panel.js
  var fmt = (v) => Math.round(v).toLocaleString();
  var esc = (s) => String(s).replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  function createPanel({ doc, win, conn, cfg, planner, levers, supplies, gear, questMgr, crafting, talents, alms, auto, slayLane, consumables, getModel, peekModel, version, onExport, telemetry }) {
    const S = conn.state;
    let host = null, root = null, renderTimer = null;
    let lastPlan = null, statusMsg = "", statusErr = false;
    function status(msg, err) {
      statusMsg = msg;
      statusErr = !!err;
      const el = root && root.querySelector(".st");
      if (el) {
        el.textContent = msg;
        el.classList.toggle("err", statusErr);
      }
    }
    let lastRender = 0;
    function scheduleRender() {
      if (renderTimer) return;
      const gap = (cfg.tab === "plan" ? 1e4 : 1500) - (Date.now() - lastRender);
      renderTimer = setTimeout(() => {
        renderTimer = null;
        render();
      }, Math.max(250, gap));
    }
    function setPlan(plan) {
      lastPlan = plan;
      render(true);
    }
    function planHtml(plan) {
      if (!plan) return "";
      if (plan.error) return esc(plan.error);
      const orderTxt = '<br><span class="help">Planned order: ' + plan.order.map((i) => esc(plan.rows[i].opts[plan.pick[i]].name)).join(" \u2192 ") + "</span>";
      if (plan.mode === "value") {
        const min = (px) => (px / plan.speed / 60).toFixed(1) + " min";
        const h = (v) => (v >= 0 ? "+" : "") + v.toFixed(2) + " h";
        return "Walking <b>" + min(plan.walkNow) + "</b> \u2192 <b>" + min(plan.walk) + "</b> \xB7 task value <b>" + h(plan.valueHoursNow) + "</b> \u2192 <b>" + h(plan.valueHours) + '</b><br><span class="help">Value = hours of your best training each task is worth, minus the hours it takes.</span>' + orderTxt;
      }
      const fb = plan.valueFallback ? '<span class="help">Value mode needs skill data from the game (arrives a few seconds after login) \u2014 used distance for now.</span><br>' : "";
      const gain = plan.currentCost - plan.cost;
      return fb + "Route now <b>" + fmt(plan.currentCost) + "</b> \u2192 best <b>" + fmt(plan.cost) + "</b>" + (gain > 0.5 ? " (\u2212" + fmt(gain) + ")" : gain < -0.5 ? " (+" + fmt(-gain) + " to respect your locks)" : "") + orderTxt;
    }
    function valueTip(v) {
      if (v.unsafe) return "No loadout can do this safely with your current gear and food.";
      const lines = (v.parts || []).slice().sort((x, y) => Math.abs(y.hours) - Math.abs(x.hours)).map((x) => (x.hours >= 0 ? "+" : "") + x.hours.toFixed(3) + " h  " + x.label);
      const xp = Object.entries(v.xp || {}).map(([s, x]) => s + " " + fmt(x)).join(", ");
      return "Value in hours of progress:\n" + lines.join("\n") + (xp ? "\nXP: " + xp : "") + (v.scrapShare ? "\nNot enough inputs: " + Math.round(v.scrapShare * 100) + "% done with Scrap at half XP." : "") + (v.loadout ? "\nBest loadout: " + v.loadout : "");
    }
    function ownPointsHtml(m, sg) {
      const ad = m.skilling.getActivitiesData() || {};
      const actName = (sk, id) => {
        const a = (ad[sk] && ad[sk].activities || []).find((x) => x.id === id);
        return a ? a.name : m.encById[id] ? m.encById[id].name : id;
      };
      const nodeName = (id) => m.nodesById[id] && m.nodesById[id].name || id;
      const sign = (v) => v > 0 ? "+" + v : String(v);
      const skills = Object.keys(sg.inner || {}).sort((a, b) => sg.inner[b].moves.length - sg.inner[a].moves.length || a.localeCompare(b));
      if (!skills.length) return '<div class="help">Own points: waiting for game data.</div>';
      const n = sg.innerMoves.length;
      let h = `<div class="sec">Points inside each skill <span class="help">(${n} change${n === 1 ? "" : "s"} planned)</span></div>`;
      for (const sk of skills) {
        const r = sg.inner[sk];
        const head = `<b>${esc(sk)}</b> <span class="help">${fmt(r.now.xpPerHour)} \u2192 ${fmt(r.plan.xpPerHour)} ${sk === "slay" ? "value" : "XP-equivalent"}/h incl. walking and items \xB7 credits ${fmt(r.used)}/${fmt(r.budget)}</span>`;
        if (!r.moves.length) {
          h += `<div class="own">${head} <span class="help">\u2014 already best</span></div>`;
          continue;
        }
        const lines = r.moves.map((mv) => mv.type === "node" ? "Location " + esc(nodeName(mv.id)) + ": " + sign(mv.from) + " \u2192 <b>" + sign(mv.to) + "</b>" : esc(actName(sk, mv.id)) + " " + (mv.leverType === "quantity" ? "task size" : "weight") + ": " + sign(mv.from) + " \u2192 <b>" + sign(mv.to) + "</b>");
        h += `<details class="own" open><summary>${head}</summary><div class="help">${lines.join("<br>")}</div></details>`;
      }
      return h;
    }
    const lazyCache = {};
    let lazyQueue = [], lazyBusy = false;
    const bankSig = () => {
      const p = S.player;
      return p ? (p.bank || []).reduce((a, b) => a + (b ? b.qty || 0 : 0), 0) + ":" + (p.bank || []).length : "";
    };
    const BANK_LAZY = { craft: 1, xpcraft: 1, reserve: 1, goals: 1, xpfin: 1, potions: 1 };
    function lazy(name, fn, maxAgeMs = 3e4) {
      const c = lazyCache[name] || (lazyCache[name] = { val: void 0, at: 0, queued: false, sig: null });
      const sig = BANK_LAZY[name] ? bankSig() : null;
      if (!c.queued && (Date.now() - c.at > maxAgeMs || sig !== null && sig !== c.sig && Date.now() - c.at > 1e4)) {
        c.queued = true;
        c.sig = sig;
        lazyQueue.push(() => {
          try {
            c.val = fn();
          } catch (e) {
            c.val = null;
          }
          c.at = Date.now();
          c.queued = false;
        });
        if (!lazyBusy) runLazy();
      }
      return c.val;
    }
    function runLazy() {
      lazyBusy = true;
      const job = lazyQueue.shift();
      if (!job) {
        lazyBusy = false;
        if (cfg.tab === "plan") render(true);
        return;
      }
      win.setTimeout(() => {
        job();
        runLazy();
      }, 30);
    }
    function lazyReset() {
      for (const k of Object.keys(lazyCache)) lazyCache[k].at = 0;
    }
    function planTabHtml(m) {
      if (!m || !levers) return '<div class="help">Loading\u2026</div>';
      const sg = lazy("levers", () => levers.suggest(m));
      let h = "";
      if (!sg) h += '<div class="help">' + (S.customState ? "Working out the plan\u2026" : "Waiting for your point settings from the game (arrives a few seconds after login).") + "</div>";
      else {
        const rows = Object.keys(sg.current).map((k) => {
          const cur = sg.current[k] || 0, tgt = sg.target[k], hrs = sg.hours[k];
          const inn = sg.inner[k];
          const innTxt = inn ? `${fmt(inn.now.xpPerHour)}\u2192${fmt(inn.plan.xpPerHour)}${inn.moves.length ? ' <span class="chg">(' + inn.moves.length + ")</span>" : ""}` : "";
          const innTip = inn ? "XP per hour of this skill's tasks incl. walking and banking, now \u2192 with its own points planned." + (inn.moves.length ? "\n" + inn.moves.map((mv) => (mv.type === "node" ? "Location " : "") + mv.id + (mv.leverType ? " " + mv.leverType : "") + ": " + mv.from + " \u2192 " + mv.to).join("\n") : "") : "";
          return `<tr><td>${esc(k)}</td><td class="r">${hrs != null && isFinite(hrs) ? fmt(hrs) + " h" : "\u2014"}</td><td class="r">${cur}</td><td class="r ${cur !== tgt ? "chg" : ""}">${tgt}</td>
          <td class="r" title="${esc(innTip)}">${innTxt}</td>
          <td><input type="checkbox" data-lvlock="${esc(k)}" ${cfg.leverLocks[k] ? "checked" : ""} title="Keep this skill's lever as it is"></td>
          <td>${inn ? `<input type="checkbox" data-lvlock="${esc(k)}:inner" ${cfg.leverLocks[k + ":inner"] ? "checked" : ""} title="Keep this skill's own points (activities, quantities, locations) as they are">` : ""}</td></tr>`;
        }).join("");
        const nChanges = sg.moves.length + sg.innerMoves.length;
        const q = sg.quests;
        h += `<div class="sec">Points <span class="help">(shared credits ${fmt(sg.used)} / ${fmt(sg.budget)})</span></div>
        <div class="help">Estimated hours to get every skill to 99 (incl. combat, Slay, raids, Alms): <b>${fmt(sg.totalNow)}</b> now \u2192 <b>${fmt(sg.totalPlan)}</b> with these points.
        Alms (1 XP per gold donated) fills from the gold your tasks bring in \u2014 mostly Plunder and Bard (${Object.entries(sg.goldPerHourBySkill || {}).map(([k, v]) => k + " ~" + fmt(v) + " gold/h while doing it").join(", ")}${sg.gold.samples ? ", checked on " + sg.gold.samples + " tasks" : ", estimated until measured"}).
        Gold income ${fmt(sg.now.goldPerHour)} \u2192 ${fmt(sg.plan.goldPerHour)} gold/h; Alms ${fmt(sg.now.almsHours)} \u2192 <b>${fmt(sg.plan.almsHours)} h</b> vs other skills ${fmt(sg.now.skillHours)} \u2192 ${fmt(sg.plan.skillHours)} h.
        Collection log from monster drops: ${fmt(sg.log.items)} missing items, about <b>${fmt(sg.log.killHours)} h</b> of kills for the ones you can fight safely now (${fmt(sg.log.blocked)} need stronger gear/levels)${sg.log.top.length ? " \u2014 longest: " + sg.log.top.map((x) => x.enc + " " + fmt(x.hours) + " h").join(", ") : ""}; combat training ${fmt(sg.combatHours)} h runs alongside it.
        Raids: Delve ${fmt(sg.delveHours)} h${sg.raid.bestDelvePerHour ? " at " + fmt(sg.raid.bestDelvePerHour) + " XP/h (" + sg.raid.best.name + ")" : " (estimated \u2014 no dungeon you can run safely yet)"}; dungeon log items ${fmt(sg.raid.logItems)} (${fmt(sg.raid.logHours)} h of runs for open ones, ${fmt(sg.raid.blockedItems)} locked).
        Skill pets: ${sg.petsMissing} missing; most arrive by 99 (chance per action = XP \xF7 10M), the expected leftover is ${fmt(sg.petHours)} h.
        Lucky task chance ${(sg.now.luck * 100).toFixed(2)}% \u2192 ${(sg.plan.luck * 100).toFixed(2)}%.${q && q.remainingSteps ? ` Quest steps per hour ${sg.now.stepsPerHour.toFixed(2)} \u2192 ${sg.plan.stepsPerHour.toFixed(2)} (${fmt(q.remainingSteps)} steps you can do now).` : ""}</div>
        <table class="lv"><tr><th>Skill</th><th class="r" title="Hours to 99 at your best rates as you level, incl. walking">Left</th><th class="r">Now</th><th class="r">Plan</th><th class="r" title="XP/h of this skill's tasks; hover for its own point changes">Own pts</th><th title="Lock skill lever">\u{1F512}</th><th title="Lock this skill's own points">\u{1F512}own</th></tr>${rows}</table>
        ${ownPointsHtml(m, sg)}
        <div class="help">Bigger tasks walk less per XP, but every finished task is also worth about ${(sg.perTaskHours || 0).toFixed(3)} h on its own (credits, another queue row that may hold a quest step), so sizes are balanced, not maxed.</div>
        <div class="help">Shared credits go where they save the most hours: the skill mix (skills with more hours left come up more), Luck (more double-XP lucky tasks) and Quests (quest steps come up more, so quest XP, lamps and unlocks arrive sooner). Each skill's own credits go to the activities, task sizes and locations with the best XP per hour after walking. Lowering a lever refunds its credits.</div>
        <div class="pace" title="How many hours of play one hour of earlier quest completion is worth (quest XP, lamps and unlocks arriving sooner). This is an estimate; raise it to favour quests.">Quest value <input type="number" step="0.05" min="0" data-n="questValue" value="${cfg.questValue}"> h per h sooner</div>
        <div class="btns"><button class="go lv-apply" ${nChanges ? "" : "disabled"}>${nChanges ? "Apply " + nChanges + " change" + (nChanges === 1 ? "" : "s") : "Points match the plan"}</button></div>`;
      }
      if (sg) {
        const gl0 = (crafting && crafting.goals ? lazy("goals", () => crafting.goals(m), 6e4) : null) || [];
        const pp0 = supplies && supplies.potionPlan ? lazy("potions", () => supplies.potionPlan(m), 6e4) : null;
        const gearSave = gl0.reduce((a, g) => a + Math.max(0, g.gain - g.cost), 0);
        const potSave = pp0 ? Object.values(pp0.slots).reduce((a, x) => a + Math.max(0, x.net) * pp0.combatLeft, 0) : 0;
        h += `<div class="sec">Finishing estimate</div><div class="help">Everything to 99 + collection log: <b>${fmt(sg.totalNow)} h</b> as you are now \u2192 <b>${fmt(Math.max(0, sg.totalPlan - gearSave - potSave))} h</b> with this plan (points ${fmt(sg.totalNow - sg.totalPlan)} h, gear goals ${fmt(gearSave)} h, potions ${fmt(potSave)} h saved).</div>`;
      }
      const rp = planner.rerollPolicy ? lazy("reroll", () => planner.rerollPolicy(m)) : null;
      if (rp) h += `<div class="sec">Rerolls</div><div class="help">${fmt(rp.creditsNow ?? rp.credits)} credits now + ${fmt(rp.questCredits || 0)} still to come from quests. You earn 1 per finished task and a reroll costs 5, so about ${Math.round(rp.share * 100)}% of rows can be rerolled for the rest of the game (~${fmt(rp.tasksLeft)} tasks, incl. your banked credits). Run rerolls only rows in your worst ${Math.round(rp.share * 100)}%${rp.threshold != null ? " (best option under " + rp.threshold.toFixed(2) + " h per task-hour; typical " + rp.mean.toFixed(2) + "). A credit is worth ~" + (rp.creditHours || 0).toFixed(3) + " h." : " \u2014 it needs about 30 rows of history in Value mode first (" + rp.samples + " so far)."}</div>`;
      const al = alms ? lazy("alms", () => alms.advise(m), 15e3) : null;
      if (al) {
        h += `<div class="sec">Alms</div><div class="help">Donate spare gold as soon as you have it: Alms levels unlock perks, and Alms rises alongside everything else. Keeping ${fmt(al.reserve)} gold back (death cost ${fmt(al.death)}${al.barter ? ", Barter tasks in your queue " + fmt(al.barter) : ""}). You have ${fmt(al.bankGold)} in the bank \u2192 <b>donate ${fmt(al.donate)}</b> (Alms ${al.levelNow} \u2192 ${al.levelAfter}).${al.next ? " Next perk at Alms " + al.next[0] + ": " + esc(al.next[1]) + " (" + fmt(al.goldToNext) + " gold)." : ""}${al.claim.length ? " Alms Path rewards to claim: levels " + al.claim.join(", ") + "." : ""}</div>`;
        const nA = (al.donate >= (cfg.almsMinDonation || 100) ? 1 : 0) + (al.claim.length ? 1 : 0);
        h += `<div class="btns"><button class="go al-apply" ${nA ? "" : "disabled"}>${nA ? "Donate / claim" : "Nothing to donate yet"}</button></div>`;
      }
      const qa = questMgr ? lazy("quests", () => questMgr.advise(m)) : null;
      if (qa) {
        h += `<div class="sec">Quests <span class="help">(${qa.activeCount}/5 active)</span></div><div class="help">Quests are ranked by their rewards (XP at your best rates, items, unlocks, reroll credits) per step, since each step takes a task. ${qa.claim.length ? "<b>Ready to claim:</b> " + qa.claim.map((c) => esc(c.name)).join(", ") + ". " : ""}${qa.start.length ? "<b>Start next:</b> " + qa.start.map((c) => esc(c.name) + " (" + c.steps + " steps, " + c.hours.toFixed(1) + " h" + (c.unlocks.length ? ", unlocks " + esc(c.unlocks.join(", ")) : "") + ")").join("; ") + "." : qa.activeCount >= 5 ? "All 5 slots are in use." : "No other quests you can start yet."}</div>`;
        const nQ = qa.claim.length + qa.start.length;
        h += `<div class="btns"><button class="go q-apply" ${nQ ? "" : "disabled"}>${nQ ? "Claim / start " + nQ + " quest" + (nQ === 1 ? "" : "s") : "Quests are set"}</button></div>`;
      }
      const gs = gear ? lazy("gear", () => gear.suggest(m), 6e4) : null;
      if (gs) {
        const nm = (id) => id ? esc(m.items[id] && m.items[id].name || id) : "empty";
        const cons = consumables ? lazy("cons", () => ({ use: consumables.plan(m), keep: consumables.held() }), 6e4) : null;
        if (cons && (cons.use.length || cons.keep.length)) h += '<div class="sec">Crystals &amp; lamps</div><div class="help">' + cons.use.map((x) => esc(x.text)).concat(cons.keep.map((x) => esc(x.text))).join("<br>") + "</div>";
        const sl = slayLane ? lazy("slaylane", () => slayLane.suggest(m), 6e4) : null;
        if (sl) {
          h += '<div class="sec">Task lane &amp; Slay master</div><div class="help">Lane: <b>' + esc(sl.curLane) + "</b>" + (sl.lane !== sl.curLane ? ' \u2192 <span class="chg">' + esc(sl.lane) + "</span>" : " (best)") + " \u2014 " + esc(sl.laneNote) + ".<br>Master: <b>" + esc(sl.curMaster) + "</b>" + (sl.master !== sl.curMaster ? ' \u2192 <span class="chg">' + esc(sl.master) + "</span>" : " (best)") + (sl.masters.length ? " \u2014 " + sl.masters.map((x) => esc(x.name) + " " + fmt(x.value) + " (" + x.safe + "/" + x.total + " safe)").join(", ") : "") + ". Changed automatically with skill points (auto mode).</div>";
        }
        h += '<div class="sec">Combat setup</div><div class="help">Gear is chosen from what you own for the monsters your Slay master gives you, by training value per second (XP into skills weighted by how long each still has to go; unsafe fights count as zero). Then each monster gets its best loadout and XP toggle.</div>';
        const byL = {};
        for (const c of gs.changes) (byL[c.lid] = byL[c.lid] || []).push(c);
        for (const [lid, cs2] of Object.entries(byL)) h += `<details class="own"><summary><b>${esc(lid)}</b> <span class="help">${cs2.length} slot change${cs2.length === 1 ? "" : "s"}</span></summary><div class="help">${cs2.map((c) => esc(c.slot) + ": " + nm(c.from) + " \u2192 <b>" + nm(c.to) + "</b>").join("<br>")}</div></details>`;
        if (gs.autoChanges.length) h += `<details class="own"><summary><b>Auto loadouts</b> <span class="help">${gs.autoChanges.length} monster${gs.autoChanges.length === 1 ? "" : "s"}</span></summary><div class="help">${gs.autoChanges.map((a) => esc(m.combat.encById[a.taskId] && m.combat.encById[a.taskId].name || a.taskId) + ": " + esc((a.from.loadoutStyle || "\u2014") + " / " + (a.from.xpToggle || "\u2014")) + " \u2192 <b>" + esc(a.to.loadoutStyle + " / " + a.to.xpToggle) + "</b> (" + a.to.secPerKill.toFixed(1) + " s/kill)").join("<br>")}</div></details>`;
        const nG = gs.changes.length + gs.autoChanges.length;
        h += `<div class="btns"><button class="go gear-apply" ${nG ? "" : "disabled"}>${nG ? "Apply " + nG + " combat change" + (nG === 1 ? "" : "s") : "Combat setup matches the plan"}</button></div>`;
      }
      const gl = (crafting && crafting.goals ? lazy("goals", () => crafting.goals(m), 6e4) : null) || [];
      if (gl.length) {
        const nm2 = (id) => esc(m.items[id] && m.items[id].name || id);
        h += '<div class="sec">Gear goals</div><div class="help">Upgrades worth working toward (faster combat training for the rest of the way vs material value). Their missing materials are valued up, so tasks that make them score higher until you have enough:<br>' + gl.map((g) => "<b>" + nm2(g.id) + "</b> (+" + (g.gain - g.cost).toFixed(1) + " h): need " + g.missing.map((x) => x.need + "\xD7 " + nm2(x.itemId)).join(", ")).join("<br>") + "</div>";
      }
      const ta = talents ? lazy("talents", () => talents.advise(m), 6e4) : null;
      if (ta) {
        h += `<div class="sec">Delve &amp; Fortify talents</div><div class="help">Points = the skill's level. Each node is valued in hours saved (XP % \xD7 hours left in what it boosts; combat nodes by how much faster your training gets with your planned gear). Undoing a node costs 3 reroll credits, so a re-spec is only suggested when the better tree is worth more than the credits.</div>`;
        let nT = 0;
        for (const t of ["delve", "fortify"]) {
          const r = ta[t];
          if (!r) continue;
          nT += r.refunds.length + r.allocations.length;
          const nm = (id) => {
            const n = r.nodesById[id];
            return n ? esc((n.cluster || n.effect) + " +" + n.value + (n.skill ? " " + n.skill : "")) : esc(id);
          };
          h += `<div class="help"><b>${t}</b>: ${r.spent}/${r.points} points, worth ~${r.valueNow.toFixed(0)} h \u2192 ${r.value.toFixed(0)} h planned.` + (r.allocations.length ? " Add: " + r.allocations.map(nm).join(", ") + "." : "") + (r.refunds.length ? " Undo (" + r.refunds.length * 3 + " credits, gains " + r.respecGain.toFixed(0) + " h): " + r.refunds.map(nm).join(", ") + "." : r.freshValue > r.keepValue ? " (A full re-spec would gain " + (r.freshValue - r.keepValue).toFixed(0) + " h but costs more than it is worth.)" : "") + "</div>";
        }
        h += `<div class="btns"><button class="go ta-apply" ${nT ? "" : "disabled"}>${nT ? "Apply " + nT + " talent change" + (nT === 1 ? "" : "s") : "Talents match the plan"}</button></div>`;
      }
      const cr = crafting ? lazy("craft", () => crafting.advise(m), 6e4) : null;
      h += '<div class="sec">Crafting &amp; gem upgrades</div>';
      if (!cr) h += `<div class="help">Reading the game's recipes\u2026</div>`;
      else if (!cr.length) h += '<div class="help">Nothing worth crafting with what you have right now. Gem upgrades and new gear are suggested when the faster training (or XP / log item) is worth more than the materials \u2014 gems count at the combat XP you would get from using them instead.</div>';
      else {
        const nm = (id) => esc(m.items[id] && m.items[id].name || id);
        h += '<div class="help">' + cr.map((c) => "<b>" + nm(c.id) + "</b> from " + c.materials.map((x) => x.qty + "\xD7 " + nm(x.itemId)).join(" + ") + " \u2014 gains " + c.gain.toFixed(1) + " h" + (c.faster ? " (" + (c.faster * 100).toFixed(1) + "% faster combat training)" : "") + " vs materials " + c.cost.toFixed(1) + " h").join("<br>") + "</div>";
        h += `<div class="btns"><button class="go cr-apply">Craft ${cr.length} item${cr.length === 1 ? "" : "s"}</button></div>`;
      }
      const rv = crafting && crafting.reservations ? lazy("reserve", () => crafting.reservations(m), 6e4) : null;
      if (rv) {
        const nm = (id) => esc(m.items[id] && m.items[id].name || id);
        const have = (id) => [].concat(S.player.bank || [], S.player.inventory || []).filter((b) => b && b.itemId === id).reduce((a, b) => a + (b.qty || 0), 0);
        const rows = Object.entries(rv.units).filter(([id]) => id !== "gold" && have(id) > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
        if (rows.length) h += '<div class="help"><b>Materials kept for later</b> (not used for XP crafts or finishes): ' + rows.map(([id, n]) => nm(id) + " " + fmt(Math.min(n, have(id))) + "/" + fmt(n) + " (" + Object.keys(rv.why[id]).join(", ") + ")").join("; ") + ".</div>";
      }
      const xc = crafting && crafting.xpCrafts ? lazy("xpcraft", () => crafting.xpCrafts(m), 6e4) : null;
      if (xc && xc.length) {
        const nm = (id) => esc(m.items[id] && m.items[id].name || id);
        h += '<div class="help"><b>Spare materials to craft for XP</b> (the XP is worth more than the materials; goal materials kept): ' + xc.map((c) => c.count + "\xD7 " + nm(c.id) + " (" + fmt(c.xp) + " " + esc(c.skill) + " XP)").join(", ") + ".</div>";
        h += '<div class="btns"><button class="go crx-apply">Craft spares for XP</button></div>';
      }
      const pp = supplies && supplies.potionPlan ? lazy("potions", () => supplies.potionPlan(m), 6e4) : null;
      if (pp) {
        const sl = Object.values(pp.slots);
        h += '<div class="sec">Potion plan</div><div class="help">' + (sl.length ? sl.map((x) => "<b>" + esc(x.slot) + "</b>: " + esc(x.recipe.resultId) + " (+" + (x.recipe.tier + 1) * 2 + " acc/str) \u2014 net " + x.net.toFixed(3) + " h per combat hour, " + x.potsPerHour.toFixed(2) + " potions/h; need " + fmt(x.need) + " for the rest of the game (brewing goal), have " + fmt(x.have) + "; finishes enough for the next " + (cfg.potionStockHours || 20) + " h of fighting at a time").join("<br>") : "Potions don't pay for themselves on your current fights.") + "</div>";
        const xf = supplies.xpFinishes ? lazy("xpfin", () => supplies.xpFinishes(m), 6e4) || [] : [];
        if (xf.length) h += '<div class="help">Spare unfinished potions worth finishing for Brew XP (instant; XP beats the ore and bar they use): ' + xf.map((x) => x.count + "\xD7 " + esc(x.recipe.resultId) + " (" + fmt(x.xp) + " XP)").join(", ") + ".</div>";
        if (sl.length || xf.length) h += '<div class="btns"><button class="go pot-apply">Finish / drink potions</button></div>';
      }
      const su = supplies ? lazy("supplies", () => supplies.advise(m), 6e4) : null;
      if (su) {
        h += '<div class="sec">Food &amp; potions</div><div class="help">';
        if (su.potions) h += "Potions on " + esc(su.potions.taskId) + ": " + su.potions.secOn.toFixed(1) + " s/kill with, " + su.potions.secOff.toFixed(1) + " s without" + (su.potions.safeOff ? "" : " (not safe without)") + ". Extra progress " + su.potions.gain.toFixed(3) + " h/h vs potion cost " + su.potions.cost.toFixed(3) + " h/h \u2192 <b>" + (su.potions.want ? "use them" : "don't use them") + "</b>.<br>";
        if (su.foods.length) h += "Food, cheapest per HP first: " + su.foods.map((f) => esc(f.itemId) + " \xD7" + fmt(f.qty) + (f.enabled ? "" : " (off)")).join(", ") + ".";
        h += "</div>";
        h += `<div class="btns"><button class="go su-apply" ${su.changes.length ? "" : "disabled"} title="${esc(su.changes.map((c) => c.text).join("\n"))}">${su.changes.length ? "Apply " + su.changes.length + " food/potion change" + (su.changes.length === 1 ? "" : "s") : "Food & potions match the plan"}</button></div>`;
      }
      h += `<div class="sec">Overnight mode</div>
      <label class="blk"><input type="checkbox" data-auto="autoRun" ${cfg.autoRun ? "checked" : ""}>Re-plan the queue automatically when it changes</label>
      <label class="blk"><input type="checkbox" data-auto="autoAlms" ${cfg.autoAlms ? "checked" : ""}>Donate spare gold to Alms and claim Alms Path rewards</label>
      <label class="blk"><input type="checkbox" data-auto="autoRewards" ${cfg.autoRewards !== false ? "checked" : ""}>Claim the 12-hour Thank You reward, open treasure chests, consume teleport crystals and use XP lamps (skill lamps wait for level 90+)</label>
      <label class="blk"><input type="checkbox" data-auto="autoQuests" ${cfg.autoQuests ? "checked" : ""}>Claim finished quests and start the best new ones</label>
      <label class="blk"><input type="checkbox" data-auto="autoLevers" ${cfg.autoLevers ? "checked" : ""}>Keep points, gear, auto-loadouts and food/potion settings on plan (checks every 30 min)</label>`;
      const lg = auto ? auto.log() : [];
      if (lg.length) h += '<div class="help log">' + lg.slice(0, 12).map(esc).join("<br>") + "</div>";
      h += priorities(m);
      return h;
    }
    function priorities(m) {
      const p = S.player || {}, lv = (s) => p.skills && p.skills[s] && p.skills[s].level || 1;
      const tips = [];
      const qa = S.quests && S.quests.active ? Object.keys(S.quests.active).length : 0;
      if (qa < 5) tips.push("Start more quests (" + qa + "/5 active): quest steps only show up in tasks for quests you have started.");
      const sg2 = lazy("levers", () => levers.suggest(m));
      if (sg2 && sg2.raid && sg2.raid.list.length) {
        for (const r of sg2.raid.list) {
          if (!r.available) continue;
          tips.push(r.name + ": " + (r.safe ? "open and safe with your gear \u2014 about " + r.minutes.toFixed(1) + " min a run, " + fmt(r.delvePerHour) + " Delve XP/h, " + r.logItems + " log items left (~" + fmt(r.logHours) + " h of runs). Delve only levels in raids, so start running it now; it is in the plan." : "open, but not safe yet (" + r.blockers.join(", ") + " would beat you). Train combat / upgrade gear first."));
        }
        const next = sg2.raid.list.find((r) => !r.available);
        if (next) tips.push("Next dungeon: " + next.name + " (needs higher Slay).");
      }
      if (lv("slay") >= 20 || lv("delve") >= 20) tips.push("Chaos raids are open (Slay/Delve 20): endless waves with milestone tablets/glyphs every 20 waves.");
      if (!tips.length) return "";
      return '<div class="sec">Suggestions</div><div class="help">' + tips.map(esc).join("<br>") + "</div>";
    }
    function updateNoticeHtml() {
      if (!S.clientBuild) return "";
      if (!cfg.lastClientBuild) {
        cfg.lastClientBuild = S.clientBuild;
        cfg.save();
        return "";
      }
      if (cfg.lastClientBuild === S.clientBuild) return "";
      return `<div class="notice">The game was updated (build ${esc(String(S.clientBuild).split(":")[0])}). Route maths uses the game's own map data, so it should still be right \u2014 if anything looks off, report it. <button class="sm ack">OK</button></div>`;
    }
    function dataHtml() {
      if (!telemetry) return "";
      const s = telemetry.summary();
      const parts = [`Recorded: ${s.counts.actions.toLocaleString()} actions \xB7 ${s.counts.results.toLocaleString()} results \xB7 ${s.counts.rows.toLocaleString()} new rows`];
      if (s.duration) parts.push(`Action time prediction: avg error ${s.duration.avgErr} (max ${s.duration.maxErr}, ${s.duration.n} checked)`);
      if (s.success) parts.push(`Success chance: predicted ${s.success.predicted} \xB7 actual ${s.success.actual} (${s.success.n})`);
      if (s.xp) parts.push(`XP per success: predicted ${s.xp.predicted} \xB7 actual ${s.xp.actual} (${s.xp.n})`);
      if (s.kill) parts.push(`Seconds per kill (incl. respawn): predicted ${s.kill.predicted} \xB7 actual ${s.kill.actual} (${s.kill.n})`);
      if (!s.duration && conn.state.initialized) parts.push("Prediction checks start with your next skilling action.");
      return `<div class="help data" title="Stored in this browser only. Used to check the planner's maths against your game.">` + parts.map(esc).join("<br>") + "</div>";
    }
    function refreshData() {
      const el = root && root.querySelector(".data");
      if (el) el.outerHTML = dataHtml();
    }
    async function render(force) {
      if (!root || cfg.collapsed && !force) return;
      const b = root.querySelector(".b");
      if (root.activeElement && root.activeElement.type === "number") return;
      lastRender = Date.now();
      let m = peekModel();
      if (!m && S.initialized) {
        try {
          m = await getModel();
        } catch (e) {
        }
      }
      let rowsHtml = "";
      let viewPlan = lastPlan && lastPlan.error ? lastPlan : null;
      if (!S.initialized) rowsHtml = '<div class="help">Waiting for game data\u2026 If this stays, reload the page (the script must load before the game connects).</div>';
      else if (!m) rowsHtml = '<div class="help">Loading map data\u2026</div>';
      else {
        const rows = planner.analyse(m);
        if (cfg.mode === "value") planner.valueOptions(m, rows);
        const planFor = lastPlan && !lastPlan.error && lastPlan.rows.length === rows.length && lastPlan.rows.every((r, i) => r.sig === rows[i].sig) ? lastPlan : null;
        if (planFor) viewPlan = planFor;
        const headOpt = planner.headOption();
        const head = headOpt ? planner.describeOption(m, headOpt) : null;
        if (head) rowsHtml += `<div class="row head"><div class="rh">Now</div><div class="chip sel"><span class="n">${esc(head.name)}<small>${esc(head.nodeName)}</small></span></div></div>`;
        if (!rows.length) rowsHtml += '<div class="help">Your queue is empty.</div>';
        rows.forEach((r, i) => {
          const allowedKeys = new Set(r.allowed.map((o) => o.key));
          const after = r.preds.length ? ' <span class="tag q" title="Quest/scroll step order">after row ' + r.preds.map((p) => p + 2).join(", ") + "</span>" : "";
          rowsHtml += `<div class="row"><div class="rh"><button class="pin ${r.pinned ? "on" : ""}" data-pin="${esc(r.sig)}" title="Keep this row in its current position">\u{1F4CC}</button>Row ${i + 2}${after}</div><div class="chips">`;
          r.opts.forEach((o) => {
            const planned = planFor && planFor.pick[i] === o.k;
            const tags = [];
            if (r.userKey === o.key) tags.push('<span class="tag u">\u{1F512}</span>');
            const lockedNote = o.auto && !r.userKey ? "\nLocked: " + r.chainNotes.join(", ") + (r.preds.length ? " (kept after row " + r.preds.map((p) => p + 2).join(", ") + ")" : "") : "\nNot locked: an earlier step is not in your queue";
            if (o.quests.length) tags.push(`<span class="tag q" title="${esc(o.quests.map((q) => q.questName + " step " + (q.step + 1) + "/" + q.total).join("\n") + lockedNote)}">${o.auto && !r.userKey ? "\u{1F512} " : ""}Quest</span>`);
            if (o.scrolls.length) tags.push(`<span class="tag s" title="${esc(o.scrolls.map((q) => "T" + q.tier + " Treasure Scroll step " + (q.step + 1) + "/" + q.total).join("\n") + lockedNote)}">${o.auto && !r.userKey ? "\u{1F512} " : ""}Scroll</span>`);
            if (o.slay) tags.push('<span class="tag">Slay</span>');
            if (o.value) tags.push(`<span class="tag v" title="${esc(valueTip(o.value))}">${o.value.hours >= 0 ? "+" : ""}${o.value.hours.toFixed(2)}h</span>`);
            rowsHtml += `<div class="chip ${o.selected ? "sel" : ""} ${planned ? "plan" : ""} ${allowedKeys.has(o.key) ? "" : "off"}" data-sig="${esc(r.sig)}" data-key="${esc(o.key)}" title="Click to lock this option (click again to unlock)">
            <span class="n">${o.selected ? "\u25CF " : ""}${esc(o.name)}<small>${esc(o.nodeName)}</small></span>${tags.join("")}</div>`;
          });
          rowsHtml += "</div></div>";
        });
      }
      const running = planner.isRunning();
      const tab = cfg.tab || "queue";
      const tabs = `<div class="tabs">${[["queue", "Queue"], ["plan", "Plan"], ["data", "Data"]].map(([k, n]) => `<button class="tab ${tab === k ? "on" : ""}" data-tab="${k}">${n}</button>`).join("")}</div>`;
      let body = "";
      if (tab === "queue") body = `
      <div class="set">
        <label><input type="checkbox" data-k="allowSlay" ${cfg.allowSlay ? "checked" : ""}>Allow slay tasks</label>
        <label title="Lock the quest step you are on, plus later steps when every earlier step is also in your queue (kept in step order)"><input type="checkbox" data-k="lockQuests" ${cfg.lockQuests ? "checked" : ""}>Lock quest steps</label>
        <label title="Distance: shortest walk. Value: also weighs how much XP / progress each option gives vs. the time it takes.">Pick by <select data-s="mode"><option value="distance" ${cfg.mode !== "value" ? "selected" : ""}>Distance</option><option value="value" ${cfg.mode === "value" ? "selected" : ""}>Value</option></select></label>
        <label title="Same as quests, for treasure scroll steps"><input type="checkbox" data-k="lockScrolls" ${cfg.lockScrolls ? "checked" : ""}>Lock treasure scrolls</label>
        <label title="In Value mode, Run rerolls rows whose best option is worth much less than your other rows (keeps ${cfg.rerollReserve} credits; never rows with locks, pins or quest/scroll steps)"><input type="checkbox" data-k="allowRerolls" ${cfg.allowRerolls ? "checked" : ""}>Reroll weak rows</label>
        <div class="pace">Pause between changes <input type="number" step="0.1" min="0" data-n="paceMin" value="${cfg.paceMin}">\u2013<input type="number" step="0.1" min="0" data-n="paceMax" value="${cfg.paceMax}"> s</div>
      </div>` + rowsHtml + `
      <div class="btns"><button class="chk" ${running ? "disabled" : ""} title="Work out the best route without changing anything">Check</button><button class="go run">${running ? "Stop" : "Run"}</button><button class="sm clr" title="Remove all your locks and pins">Clear locks</button></div>
      <div class="st ${statusErr ? "err" : ""}">${esc(statusMsg)}</div><div class="plan">${planHtml(viewPlan)}</div>
      <div class="help">\u25CF = picked now \xB7 green = planned \xB7 click an option to \u{1F512} it \xB7 \u{1F4CC} keeps a row in place \xB7 faded = not allowed by your settings</div>`;
      else if (tab === "plan") body = planTabHtml(m) + `<div class="st ${statusErr ? "err" : ""}">${esc(statusMsg)}</div>`;
      else body = dataHtml() + `<div class="btns"><button class="sm exp" title="Save a snapshot of what the game sends (for troubleshooting)">Export my data</button></div><div class="st ${statusErr ? "err" : ""}">${esc(statusMsg)}</div>`;
      b.innerHTML = updateNoticeHtml() + tabs + body;
      const pEl = root.querySelector(".p");
      if (pEl) pEl.classList.toggle("wide", tab === "plan");
      b.querySelectorAll("[data-tab]").forEach((el) => el.addEventListener("click", () => {
        cfg.tab = el.dataset.tab;
        cfg.save();
        render(true);
      }));
      const rerender = () => {
        cfg.save();
        lastPlan = null;
        render();
      };
      b.querySelectorAll("input[type=checkbox]").forEach((el) => el.addEventListener("change", () => {
        cfg[el.dataset.k] = el.checked;
        rerender();
      }));
      b.querySelectorAll("select[data-s]").forEach((el) => el.addEventListener("change", () => {
        cfg[el.dataset.s] = el.value;
        rerender();
      }));
      b.querySelectorAll("input[type=number]").forEach((el) => el.addEventListener("change", () => {
        const v = parseFloat(el.value);
        if (!isNaN(v) && v >= 0) cfg[el.dataset.n] = v;
        cfg.save();
        if (el.dataset.n === "questValue") render(true);
      }));
      b.querySelectorAll(".chip[data-key]").forEach((el) => el.addEventListener("click", () => {
        const { sig, key } = el.dataset;
        if (cfg.locks[sig] === key) delete cfg.locks[sig];
        else cfg.locks[sig] = key;
        rerender();
      }));
      b.querySelectorAll("[data-pin]").forEach((el) => el.addEventListener("click", () => {
        const sig = el.dataset.pin;
        if (cfg.pins[sig]) delete cfg.pins[sig];
        else cfg.pins[sig] = true;
        rerender();
      }));
      const done = () => {
        lazyReset();
        render(true);
      };
      const go = (apply) => {
        planner.execute(apply, setPlan).finally(() => render());
        render();
      };
      const on = (sel, fn) => {
        const el = b.querySelector(sel);
        if (el) el.addEventListener("click", fn);
      };
      on(".chk", () => go(false));
      on(".run", () => go(true));
      on(".clr", () => {
        cfg.locks = {};
        cfg.pins = {};
        rerender();
      });
      on(".exp", () => onExport().catch((e) => status(e.message || String(e), true)));
      on(".al-apply", () => {
        if (m) alms.apply(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".pot-apply", () => {
        if (m) supplies.applyPotions(m).then(() => supplies.applyXpFinishes(m)).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".ta-apply", () => {
        if (m) talents.apply(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".crx-apply", () => {
        if (m) crafting.applyXpCrafts(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".cr-apply", () => {
        if (m) crafting.apply(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".q-apply", () => {
        if (m) questMgr.apply(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".gear-apply", () => {
        if (m) gear.apply(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".su-apply", () => {
        if (m) supplies.apply(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      on(".lv-apply", () => {
        if (m) levers.apply(m).catch((e) => status(e.message || String(e), true)).finally(done);
      });
      b.querySelectorAll("[data-lvlock]").forEach((el) => el.addEventListener("change", () => {
        const k = el.dataset.lvlock;
        if (el.checked) cfg.leverLocks[k] = true;
        else delete cfg.leverLocks[k];
        rerender();
      }));
      b.querySelectorAll("[data-auto]").forEach((el) => el.addEventListener("change", () => {
        cfg[el.dataset.auto] = el.checked;
        cfg.save();
        auto.sync();
        render(true);
      }));
      const ack = b.querySelector(".ack");
      if (ack) ack.addEventListener("click", () => {
        cfg.lastClientBuild = S.clientBuild;
        cfg.save();
        render();
      });
    }
    function mount() {
      if (host) return;
      host = doc.createElement("div");
      host.id = "sw-planner";
      root = host.attachShadow({ mode: "open" });
      root.innerHTML = `<style>${CSS}</style><div class="p"><div class="h"><b>Scapewatch Planner <small>v${esc(version)}</small></b><button class="col" title="Collapse">${cfg.collapsed ? "\u25B8" : "\u25BE"}</button></div><div class="b"></div></div>`;
      doc.documentElement.appendChild(host);
      const p = root.querySelector(".p");
      p.style.left = cfg.x + "px";
      p.style.top = cfg.y + "px";
      root.querySelector(".b").style.display = cfg.collapsed ? "none" : "";
      root.querySelector(".col").addEventListener("click", (e) => {
        e.stopPropagation();
        cfg.collapsed = !cfg.collapsed;
        cfg.save();
        root.querySelector(".b").style.display = cfg.collapsed ? "none" : "";
        e.currentTarget.textContent = cfg.collapsed ? "\u25B8" : "\u25BE";
        if (!cfg.collapsed) render();
      });
      const h = root.querySelector(".h");
      h.addEventListener("pointerdown", (e) => {
        if (e.target.closest("button")) return;
        const sx = e.clientX - p.offsetLeft, sy = e.clientY - p.offsetTop;
        const mv = (ev) => {
          cfg.x = Math.max(0, ev.clientX - sx);
          cfg.y = Math.max(0, ev.clientY - sy);
          p.style.left = cfg.x + "px";
          p.style.top = cfg.y + "px";
        };
        const up = () => {
          win.removeEventListener("pointermove", mv);
          win.removeEventListener("pointerup", up);
          cfg.save();
        };
        win.addEventListener("pointermove", mv);
        win.addEventListener("pointerup", up);
      });
      for (const ev of ["keydown", "keyup", "wheel", "pointerdown", "mousedown", "click"]) p.addEventListener(ev, (e) => e.stopPropagation());
      render();
    }
    return { mount, render, scheduleRender, status, refreshData };
  }

  // src/app/store.js
  var DB_NAME = "swPlanner";
  var DB_VERSION = 1;
  var STORES = ["actions", "results", "rows", "weights"];
  function openStore(idb) {
    let dbp = null;
    const db = () => dbp || (dbp = new Promise((resolve, reject) => {
      const req = idb.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        for (const s of STORES) if (!req.result.objectStoreNames.contains(s)) req.result.createObjectStore(s, { autoIncrement: true });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));
    const tx = async (store, mode, fn) => {
      const d = await db();
      return new Promise((resolve, reject) => {
        const t = d.transaction(store, mode);
        const s = t.objectStore(store);
        const out = fn(s);
        t.oncomplete = () => resolve(out && out.result !== void 0 ? out.result : out);
        t.onerror = () => reject(t.error);
      });
    };
    return {
      add: (store, rec) => tx(store, "readwrite", (s) => s.add(rec)),
      put: (store, rec, key) => tx(store, "readwrite", (s) => s.put(rec, key)),
      count: (store) => tx(store, "readonly", (s) => s.count()),
      all: (store) => tx(store, "readonly", (s) => s.getAll()),
      clear: (store) => tx(store, "readwrite", (s) => s.clear())
    };
  }

  // src/app/telemetry.js
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }
  function createTelemetry({ conn, store, getModel, peekModel }) {
    const S = conn.state;
    const stats = {
      actions: 0,
      results: 0,
      rows: 0,
      // prediction checks (this session + loaded history)
      durN: 0,
      durAbsErr: 0,
      durMaxErr: 0,
      durMisses: [],
      succN: 0,
      succPred: 0,
      succActual: 0,
      xpN: 0,
      xpPred: 0,
      xpActual: 0,
      kills: 0,
      killN: 0,
      killPredSum: 0,
      killActualSum: 0,
      eats: 0,
      deaths: 0
    };
    let fightStart = null;
    let lastClear = null;
    let pendingPrediction = null;
    let prevSigs = null;
    let weightsKey = null;
    function playerSnapshot() {
      return S.player || {};
    }
    function predictFor(skill, activityId) {
      const m = peekModel();
      const t = S.currentTask;
      if (!m || !m.skilling || !t || t.skill !== skill || t.activityId !== activityId) return null;
      const p = playerSnapshot();
      const req = m.skilling.levelRequired(t.nodeId, activityId) || 1;
      return {
        duration: m.skilling.durationFor(p, skill, req),
        success: t.lucky ? 1 : m.skilling.successChance(p, skill, req),
        xpBase: m.skilling.baseXp(skill, activityId),
        xpMult: 1 + m.skilling.xpBonus(p, skill),
        lucky: !!t.lucky,
        level: p.skills && p.skills[skill] && p.skills[skill].level || 1
      };
    }
    function noteDuration(start2) {
      if (!start2 || !start2.skill || !(start2.duration > 0)) return;
      const pred = predictFor(start2.skill, start2.activityId);
      pendingPrediction = pred ? { skill: start2.skill, activityId: start2.activityId, ...pred } : null;
      const rec = { t: Date.now(), skill: start2.skill, activityId: start2.activityId, nodeId: S.currentTask && S.currentTask.nodeId, duration: start2.duration, predicted: pred ? pred.duration : null, level: pred ? pred.level : null };
      stats.actions++;
      if (pred) {
        const err = Math.abs(pred.duration - start2.duration) / start2.duration;
        stats.durN++;
        stats.durAbsErr += err;
        stats.durMaxErr = Math.max(stats.durMaxErr, err);
        if (err > 5e-3 && stats.durMisses.length < 20) stats.durMisses.push(rec);
      }
      store.add("actions", rec).catch(() => {
      });
    }
    function noteResults(results) {
      for (const r of results || []) {
        if (!r || !r.skill) continue;
        const pred = pendingPrediction && pendingPrediction.skill === r.skill ? pendingPrediction : null;
        const rec = { t: Date.now(), skill: r.skill, activityName: r.activityName, success: !!r.success, xp: r.xp, predSuccess: pred ? pred.success : null };
        stats.results++;
        if (pred) {
          stats.succN++;
          stats.succPred += pred.success;
          stats.succActual += r.success ? 1 : 0;
          if (r.success && pred.xpBase != null && typeof r.xp === "number") {
            const predXp = pred.xpBase * pred.xpMult * (pred.lucky ? 2 : 1);
            stats.xpN++;
            stats.xpPred += predXp;
            stats.xpActual += r.xp;
            rec.predXp = predXp;
          }
        }
        store.add("results", rec).catch(() => {
        });
      }
    }
    function noteRows() {
      const q = S.taskQueue;
      const m = peekModel();
      if (!q || !m) return;
      const sigs = q.filter((sl) => sl && sl.options && sl.options.length).map((sl) => m.slotSig(sl));
      if (prevSigs) {
        const before = new Set(prevSigs);
        q.forEach((sl, i) => {
          if (!sl || !sl.options || !sl.options.length) return;
          const sig = m.slotSig(sl);
          if (before.has(sig)) return;
          stats.rows++;
          store.add("rows", {
            t: Date.now(),
            slot: i,
            lane: S.player.queueLane,
            master: S.player.queueMaster,
            weightsKey,
            options: sl.options.map((o) => {
              const t = o.task || {};
              return o.kind === "slay" ? { kind: "slay", taskId: t.taskId, killTarget: t.killTarget, lucky: !!t.lucky } : { kind: o.kind, skill: t.skill, activityId: t.activityId, tier: t.tier, nodeId: t.nodeId, quantity: t.quantity, lucky: !!t.lucky };
            })
          }).catch(() => {
          });
        });
      }
      prevSigs = sigs;
    }
    function noteWeights(cs) {
      if (!cs || !cs.weights) return;
      const s = JSON.stringify(cs.weights);
      const k = hash(s);
      if (k === weightsKey) return;
      weightsKey = k;
      store.put("weights", { t: Date.now(), weights: cs.weights }, k).catch(() => {
      });
    }
    function noteCombatStart(d) {
      const m = peekModel();
      const taskId = d.encounterTaskId;
      let predicted = null;
      try {
        if (m && m.combat && taskId) {
          const f = m.combat.fight(S.player || {}, taskId, { loadoutId: d.loadoutStyle, xpToggle: d.xpToggle });
          if (f) predicted = f.secPerKill;
        }
      } catch (e) {
      }
      fightStart = { t: Date.now(), taskId, predicted };
      lastClear = Date.now();
    }
    function noteEncounterClear(d) {
      const now = Date.now();
      stats.kills++;
      if (fightStart && lastClear && fightStart.predicted && (!d.encounterTaskId || d.encounterTaskId === fightStart.taskId)) {
        const actual = (now - lastClear) / 1e3;
        if (actual > 0.5 && actual < 600) {
          stats.killN++;
          stats.killPredSum += fightStart.predicted;
          stats.killActualSum += actual;
        }
        store.add("results", { t: now, kind: "kill", taskId: fightStart.taskId, seconds: actual, predicted: fightStart.predicted }).catch(() => {
        });
      }
      lastClear = now;
    }
    conn.onMessage((type, d) => {
      if (type === "combat_start") noteCombatStart(d);
      else if (type === "combat_encounter_clear") noteEncounterClear(d);
      else if (type === "combat_eat") {
        stats.eats++;
      } else if (type === "combat_player_died") {
        stats.deaths++;
        store.add("results", { t: Date.now(), kind: "death", taskId: fightStart && fightStart.taskId }).catch(() => {
        });
      } else if (type === "combat_ended") {
        fightStart = null;
        lastClear = null;
      }
      if (type === "action") {
        noteResults(d.results);
        if (d.start) noteDuration(d.start);
      } else if (type === "action_start") noteDuration(d);
      else if (type === "action_result") noteResults([d]);
      else if (type === "queue_update" || type === "state_update" && d.taskQueue) noteRows();
      else if (type === "custom_state") {
        noteWeights(d);
        const m = peekModel();
        if (m && m.skilling && d.activitiesData) m.skilling.setActivitiesData(d.activitiesData);
      } else if (type === "game_init") {
        prevSigs = null;
        getModel().then(() => noteRows()).catch(() => {
        });
      }
    });
    async function loadCounts() {
      try {
        stats.actions = await store.count("actions");
        stats.results = await store.count("results");
        stats.rows = await store.count("rows");
      } catch (e) {
      }
    }
    function summary() {
      const pct = (v) => (v * 100).toFixed(v < 0.01 ? 2 : 1) + "%";
      return {
        counts: { actions: stats.actions, results: stats.results, rows: stats.rows },
        duration: stats.durN ? { n: stats.durN, avgErr: pct(stats.durAbsErr / stats.durN), maxErr: pct(stats.durMaxErr), misses: stats.durMisses } : null,
        success: stats.succN ? { n: stats.succN, predicted: pct(stats.succPred / stats.succN), actual: pct(stats.succActual / stats.succN) } : null,
        xp: stats.xpN ? { n: stats.xpN, predicted: (stats.xpPred / stats.xpN).toFixed(2), actual: (stats.xpActual / stats.xpN).toFixed(2) } : null,
        kill: stats.killN ? { n: stats.killN, predicted: (stats.killPredSum / stats.killN).toFixed(1), actual: (stats.killActualSum / stats.killN).toFixed(1) } : null,
        combat: { kills: stats.kills, eats: stats.eats, deaths: stats.deaths }
      };
    }
    async function exportAll() {
      const [actions, results, rows, weights] = await Promise.all(["actions", "results", "rows", "weights"].map((s) => store.all(s).catch(() => [])));
      return { actions, results, rows, weights };
    }
    return { loadCounts, summary, exportAll };
  }

  // src/main.js
  var VERSION = true ? "0.35.0" : "dev";
  (function start(win, doc) {
    const conn = createConnection(win);
    const cfg = loadSettings(win.localStorage);
    let model = null, modelPromise = null;
    const fetchJson = (u) => win.fetch(u, { credentials: "same-origin" }).then((r) => {
      if (!r.ok) throw new Error("Could not load " + u + " (" + r.status + ")");
      return r.json();
    });
    const getModel = () => {
      if (model) return Promise.resolve(model);
      if (!modelPromise) modelPromise = loadModel(fetchJson).then((m) => {
        model = m;
        const cs = conn.state.customState;
        if (cs && cs.activitiesData) m.skilling.setActivitiesData(cs.activitiesData);
        return m;
      }).catch((e) => {
        modelPromise = null;
        throw e;
      });
      return modelPromise;
    };
    let panel = null;
    const status = (msg, err) => panel && panel.status(msg, err);
    const store = openStore(win.indexedDB);
    const telemetry = createTelemetry({ conn, store, getModel, peekModel: () => model });
    telemetry.loadCounts();
    const knowledge = createKnowledge({ win, conn });
    const planner = createRoutePlanner({ conn, cfg, getModel, status, knowledge });
    const levers = createLeverPlanner({ conn, cfg, getModel, status, knowledge, planner });
    const levers0 = { suggest: (m) => levers.suggest(m) };
    let craftingRef = null;
    const supplies = createSupplies({ conn, cfg, planner, levers: levers0, crafting: { finishingRecipes: () => craftingRef ? craftingRef.finishingRecipes() : null, reservations: (mm) => craftingRef ? craftingRef.reservations(mm) : null }, status });
    const gear = createGearApp({ conn, cfg, planner, status });
    const questMgr = createQuestManager({ conn, cfg, planner, status });
    const crafting = createCrafting({ win, conn, cfg, planner, gear, levers, supplies, status });
    craftingRef = crafting;
    planner.setCraftCost((id) => model ? crafting.craftCost(model, id) : 0);
    const talents = createTalentApp({ conn, cfg, levers, gear, status });
    const alms = createAlms({ conn, cfg, planner, knowledge, status });
    const rewards = createRewards({ conn, cfg, status });
    const consumables = createConsumables({ conn, cfg, planner, status });
    const slayLane = createSlayLane({ conn, cfg, planner, knowledge, status });
    const dailyTools = createDailyTools({ conn, cfg, planner, status });
    const barterPanel = createBarterPanel({ conn, cfg, planner, status });
    const auto = createAutoMode({ win, conn, cfg, planner, levers, supplies, crafting, rewards, consumables, slayLane, dailyTools, barterPanel, gear, questMgr, talents, alms, getModel, status });
    panel = createPanel({
      doc,
      win,
      conn,
      cfg,
      planner,
      levers,
      supplies,
      gear,
      questMgr,
      crafting,
      talents,
      alms,
      auto,
      slayLane,
      consumables,
      getModel,
      peekModel: () => model,
      version: VERSION,
      telemetry,
      onExport: () => exportData({ conn, version: VERSION, status, doc, telemetry, knowledge })
    });
    let customTimer = null;
    const refreshCustom = () => {
      conn.refreshCustomState().catch(() => {
      });
    };
    conn.onMessage((type) => {
      if (type !== "game_init") return;
      getModel().catch(() => {
      });
      win.setTimeout(refreshCustom, 3e3);
      if (!customTimer) customTimer = win.setInterval(refreshCustom, 15 * 60 * 1e3);
    });
    conn.onChange(() => panel.scheduleRender());
    conn.onMessage((type) => {
      if (type === "action" || type === "action_start" || type === "action_result") win.setTimeout(() => panel.refreshData(), 0);
    });
    win.setInterval(() => {
      if (!conn.state.initialized || !model) return;
      try {
        const craft = crafting.goalValues(model).map || {};
        const brew = { ...supplies.potionGoals(model) || {} };
        for (const [k, v] of Object.entries(supplies.foodGoals(model) || {})) brew[k] = brew[k] ? { need: brew[k].need + v.need, unit: Math.max(brew[k].unit, v.unit) } : v;
        const map = { ...craft };
        for (const [k, v] of Object.entries(brew)) map[k] = map[k] ? { need: map[k].need + v.need, unit: Math.max(map[k].unit, v.unit) } : v;
        planner.setGoals(Object.keys(map).length ? map : null);
      } catch (e) {
      }
    }, 6e4);
    win.setInterval(() => {
      if (!model || !conn.state.initialized || !conn.state.player.skills) return;
      const ks = knowledge.killStats();
      let a = 0, b = 0;
      const f0 = model.combat.getKillFactor();
      for (const [id, e] of Object.entries(ks)) {
        if (e.n < 20 || !model.combat.encById[id]) continue;
        const f = model.combat.bestFight(conn.state.player, id);
        if (!f) continue;
        a += e.secs;
        b += e.n * f.secPerKill / f0;
      }
      if (b > 0) model.combat.setKillFactor(a / b);
    }, 12e4);
    win.setInterval(() => {
      if (!conn.state.initialized || !model) return;
      const live = new Set(planner.filledSlots().map((s) => model.slotSig(s)));
      if (!live.size) return;
      let dirty = false;
      for (const k of Object.keys(cfg.locks)) if (!live.has(k)) {
        delete cfg.locks[k];
        dirty = true;
      }
      for (const k of Object.keys(cfg.pins)) if (!live.has(k)) {
        delete cfg.pins[k];
        dirty = true;
      }
      if (dirty) cfg.save();
    }, 3e4);
    win.__swPlanner = { version: VERSION, state: conn.state, settings: cfg, plan: () => getModel().then(planner.buildPlan), telemetry, knowledge, levers, planner, supplies, gear, crafting, talents, model: () => model };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", () => panel.mount());
    else panel.mount();
  })(window, document);
})();
