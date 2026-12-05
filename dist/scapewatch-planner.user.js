// ==UserScript==
// @name         Scapewatch Planner
// @namespace    scapewatch-planner
// @version      0.4.0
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
      version: 0
    };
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
          break;
        case "state_update":
          if (d.currentTask !== void 0) state.currentTask = d.currentTask;
          if (d.currentTaskProgress !== void 0 && state.currentTask) state.currentTask.progress = d.currentTaskProgress;
          if (d.taskQueue !== void 0) state.taskQueue = d.taskQueue;
          if (d.quests) state.quests = d.quests;
          if (d.scrolls) state.scrolls = d.scrolls;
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
    return { nodesById, waypoints, dist, nearestBank };
  }

  // src/core/tasks.js
  function createTaskModel(geo, encounters, questsData) {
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
      const bank = node ? geo.nearestBank(node) : null;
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
      const bank = geo.nearestBank(node);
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
      c += cost(prev, nd);
      prev = nd;
    }
    return c;
  }
  function optimize(cost, startNode, slots, currentPick) {
    const n = slots.length;
    if (n === 0) return { cost: 0, order: [], pick: {} };
    const CHANGE_EPS = 1e-3;
    const optCost = (s, a) => currentPick && currentPick[s] !== a.optIndex ? CHANGE_EPS : 0;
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

  // src/core/model.js
  function createModel({ nodes, paths, encounters, quests }) {
    const geo = createGeo(nodes, paths);
    const tasks = createTaskModel(geo, encounters, quests);
    return {
      ...geo,
      ...tasks,
      optimize: (start2, slots, currentPick) => optimize(geo.dist, start2, slots, currentPick),
      routeCost: (start2, slots, order, pick) => routeCost(geo.dist, start2, slots, order, pick)
    };
  }
  async function loadModel(fetchJson) {
    const [nodes, paths, mobs, quests] = await Promise.all([
      fetchJson("/shared/data/nodes.json"),
      fetchJson("/shared/data/paths.json"),
      fetchJson("/shared/data/mobs.json"),
      fetchJson("/shared/data/quests.json")
    ]);
    return createModel({
      nodes: nodes.nodes || nodes,
      paths,
      encounters: mobs.encounters || [],
      quests: quests.quests || []
    });
  }

  // src/app/settings.js
  var KEY = "swPlanner.v1";
  var LEGACY_KEY = "swRouteOpt.v1";
  var DEFAULTS = {
    allowSlay: true,
    lockQuests: true,
    lockScrolls: true,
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
    const cfg = Object.assign({}, DEFAULTS, saved);
    cfg.locks = cfg.locks || {};
    cfg.pins = cfg.pins || {};
    cfg.save = () => {
      const { save, ...plain } = cfg;
      try {
        storage.setItem(KEY, JSON.stringify(plain));
      } catch (e) {
      }
    };
    return cfg;
  }

  // src/app/routePlanner.js
  function createRoutePlanner({ conn, cfg, getModel, status }) {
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
    function buildPlan(m) {
      const rows = analyse(m);
      const start2 = headNode(m);
      const slots = rows.map((r, i) => ({
        allowed: r.allowed.map((o) => ({ optIndex: o.k, node: o.node })),
        pinnedAt: r.pinned ? i : null,
        preds: r.preds.slice()
      }));
      const curPick = {};
      rows.forEach((r, i) => {
        const s = r.opts.find((o) => o.selected);
        curPick[i] = s ? s.k : 0;
      });
      const curSlots = rows.map((r) => ({ allowed: r.opts.map((o) => ({ optIndex: o.k, node: o.node })) }));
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
      return { rows, start: start2, currentCost, currentValid, same, cost: res.cost, order: res.order, pick: res.pick, headKey: headKey() };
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
        for (let tries = 0; ; tries++) {
          const plan = buildPlan(m);
          onPlan(plan);
          if (plan.error) throw new Error(plan.error);
          if (!doApply) {
            status("Check only: nothing was changed.");
            break;
          }
          if (plan.same || plan.currentValid && plan.cost >= plan.currentCost - 0.5) {
            status("Already the best route (" + Math.round(plan.currentCost).toLocaleString() + ").");
            break;
          }
          try {
            const n = await applyPlan(m, plan);
            await sleep(400);
            status("Done: " + n + " change" + (n === 1 ? "" : "s") + ". Route " + Math.round(plan.currentCost).toLocaleString() + " \u2192 " + Math.round(plan.cost).toLocaleString() + ".");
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
    return { analyse, buildPlan, execute, describeOption, filledSlots, headOption, isRunning: () => run.active };
  }

  // src/app/exportData.js
  var PRIVATE_KEYS = /token|email|password|session|auth|ip$|^ip|friends|muted|blocked|otherPlayers|chat|clan(Members|Chat)|steamId|discord/i;
  function scrub(v, depth) {
    if (!v || typeof v !== "object" || depth > 2 || Array.isArray(v)) return v;
    const out = {};
    for (const k of Object.keys(v)) if (!PRIVATE_KEYS.test(k)) out[k] = scrub(v[k], depth + 1);
    return out;
  }
  async function exportData({ conn, version, status, doc }) {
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
      messageExamples: Object.fromEntries(Object.entries(conn.samples).filter(([k]) => k !== "game_init"))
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
.tag.q{background:#6b5310}.tag.s{background:#365a6e}.tag.u{background:#7a3b1d}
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
  function createPanel({ doc, win, conn, cfg, planner, getModel, peekModel, version, onExport }) {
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
    function scheduleRender() {
      if (renderTimer) return;
      renderTimer = setTimeout(() => {
        renderTimer = null;
        render();
      }, 250);
    }
    function setPlan(plan) {
      lastPlan = plan;
      render(true);
    }
    function planHtml(plan) {
      if (!plan) return "";
      if (plan.error) return esc(plan.error);
      const gain = plan.currentCost - plan.cost;
      return "Route now <b>" + fmt(plan.currentCost) + "</b> \u2192 best <b>" + fmt(plan.cost) + "</b>" + (gain > 0.5 ? " (\u2212" + fmt(gain) + ")" : gain < -0.5 ? " (+" + fmt(-gain) + " to respect your locks)" : "") + '<br><span class="help">Planned order: ' + plan.order.map((i) => esc(plan.rows[i].opts[plan.pick[i]].name)).join(" \u2192 ") + "</span>";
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
    async function render(force) {
      if (!root || cfg.collapsed && !force) return;
      const b = root.querySelector(".b");
      if (root.activeElement && root.activeElement.type === "number") return;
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
            rowsHtml += `<div class="chip ${o.selected ? "sel" : ""} ${planned ? "plan" : ""} ${allowedKeys.has(o.key) ? "" : "off"}" data-sig="${esc(r.sig)}" data-key="${esc(o.key)}" title="Click to lock this option (click again to unlock)">
            <span class="n">${o.selected ? "\u25CF " : ""}${esc(o.name)}<small>${esc(o.nodeName)}</small></span>${tags.join("")}</div>`;
          });
          rowsHtml += "</div></div>";
        });
      }
      const running = planner.isRunning();
      b.innerHTML = updateNoticeHtml() + `
      <div class="set">
        <label><input type="checkbox" data-k="allowSlay" ${cfg.allowSlay ? "checked" : ""}>Allow slay tasks</label>
        <label title="Lock the quest step you are on, plus later steps when every earlier step is also in your queue (kept in step order)"><input type="checkbox" data-k="lockQuests" ${cfg.lockQuests ? "checked" : ""}>Lock quest steps</label>
        <label title="Same as quests, for treasure scroll steps"><input type="checkbox" data-k="lockScrolls" ${cfg.lockScrolls ? "checked" : ""}>Lock treasure scrolls</label>
        <div class="pace">Pause between changes <input type="number" step="0.1" min="0" data-n="paceMin" value="${cfg.paceMin}">\u2013<input type="number" step="0.1" min="0" data-n="paceMax" value="${cfg.paceMax}"> s</div>
      </div>` + rowsHtml + `
      <div class="btns"><button class="chk" ${running ? "disabled" : ""} title="Work out the best route without changing anything">Check</button><button class="go run">${running ? "Stop" : "Run"}</button><button class="sm clr" title="Remove all your locks and pins">Clear locks</button></div>
      <div class="btns"><button class="sm exp" title="Save a snapshot of what the game sends (for troubleshooting)">Export my data</button></div>
      <div class="st ${statusErr ? "err" : ""}">${esc(statusMsg)}</div><div class="plan">${planHtml(viewPlan)}</div>
      <div class="help">\u25CF = picked now \xB7 green = planned \xB7 click an option to \u{1F512} it \xB7 \u{1F4CC} keeps a row in place \xB7 faded = not allowed by your settings</div>`;
      const rerender = () => {
        cfg.save();
        lastPlan = null;
        render();
      };
      b.querySelectorAll("input[type=checkbox]").forEach((el) => el.addEventListener("change", () => {
        cfg[el.dataset.k] = el.checked;
        rerender();
      }));
      b.querySelectorAll("input[type=number]").forEach((el) => el.addEventListener("change", () => {
        const v = parseFloat(el.value);
        if (!isNaN(v) && v >= 0) cfg[el.dataset.n] = v;
        cfg.save();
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
      const go = (apply) => {
        planner.execute(apply, setPlan).finally(() => render());
        render();
      };
      b.querySelector(".chk").addEventListener("click", () => go(false));
      b.querySelector(".run").addEventListener("click", () => go(true));
      b.querySelector(".clr").addEventListener("click", () => {
        cfg.locks = {};
        cfg.pins = {};
        rerender();
      });
      b.querySelector(".exp").addEventListener("click", () => onExport().catch((e) => status(e.message || String(e), true)));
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
    return { mount, render, scheduleRender, status };
  }

  // src/main.js
  var VERSION = true ? "0.4.0" : "dev";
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
      if (!modelPromise) modelPromise = loadModel(fetchJson).then((m) => model = m).catch((e) => {
        modelPromise = null;
        throw e;
      });
      return modelPromise;
    };
    let panel = null;
    const status = (msg, err) => panel && panel.status(msg, err);
    const planner = createRoutePlanner({ conn, cfg, getModel, status });
    panel = createPanel({
      doc,
      win,
      conn,
      cfg,
      planner,
      getModel,
      peekModel: () => model,
      version: VERSION,
      onExport: () => exportData({ conn, version: VERSION, status, doc })
    });
    conn.onChange(() => panel.scheduleRender());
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
    win.__swPlanner = { version: VERSION, state: conn.state, settings: cfg, plan: () => getModel().then(planner.buildPlan) };
    if (doc.readyState === "loading") doc.addEventListener("DOMContentLoaded", () => panel.mount());
    else panel.mount();
  })(window, document);
})();
