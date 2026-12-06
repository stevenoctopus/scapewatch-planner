// Scapewatch Planner whole-game simulation v0.20.0
(() => {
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
    LUCK_TASK_XP_MULT: 2
  };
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
      return (p.bank || []).filter((b) => b && b.qty > 0 && itemsById[b.itemId] && itemsById[b.itemId].healHP && !disabled[b.itemId]).map((b) => ({ itemId: b.itemId, heal: itemsById[b.itemId].healHP, qty: b.qty })).sort((x, y) => y.heal - x.heal);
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
        critChance: Math.min(1, (C.CRIT_BASE_CHANCE_PCT + C.CRIT_CHANCE_PER_SOURCE_PCT * crit) / 100 + (tal.critChancePct || 0) / 100 + collector * C.COLLECTOR_MAX_CRIT_CHANCE_PCT / 100),
        critMultPct: C.CRIT_BASE_DAMAGE_MULT_PCT + C.CRIT_DAMAGE_PER_SOURCE_PCT * crit + (tal.critDamagePct || 0) + collector * C.COLLECTOR_MAX_CRIT_DAMAGE_PCT,
        maxHitBonus: tal.maxHit || 0,
        minHitBonus: tal.minHit || 0,
        ammoPenalty: !hasAmmo
      };
      const mobStyle = STYLE_MAP[mob.attackStyle] || STYLE_MAP.slash;
      const mobDefVsPlayer = { dodgeLevel: mob.dodge, dodgeBonus: 0, defendLevel: mob.defend, defendBonus: 0, equipDef: mob[sm.defBonus] || 0, spiritMod: 1 };
      const pSwing = swing(player, mobDefVsPlayer);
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
      const mSwing = swing(mobAtt, playerDef);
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
      addXp("spirit", mob.spiritXPOnKill || 0);
      addXp("slay", mob.slayXPOnKill || 0);
      const secPerKill = (ttk + respawn) * killFactor;
      const food = foods(p);
      const avgHeal = food.length ? food[0].heal : 0;
      const foodPerKill = avgHeal > 0 ? dmgPerKill / avgHeal : 0;
      const totalFood = food.reduce((s, f) => s + f.qty, 0);
      const eatHps = avgHeal / C.FOOD_AUTO_EAT_COOLDOWN_S;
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
        safe,
        risk,
        hasAmmo
      };
    }
    const fightCache = /* @__PURE__ */ new Map();
    const fightKey = (p) => JSON.stringify([
      Object.entries(p.skills || {}).map(([k, v]) => v.level),
      p.equipmentLoadouts,
      p.activePotions && Object.keys(p.activePotions).map((k) => (p.activePotions[k] || []).map((x) => x && x.potionId)),
      p.combatPotionUse,
      p.disabledFoods,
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

  // src/core/valuation.js
  var XP_MAX = 5e7;
  var EXT_SKILLS = ["slay", "delve", "fortify", "luck", "alms"];
  function createValuation({ skilling, combat, encounters, xpTable }) {
    const hCache = /* @__PURE__ */ new Map();
    let cache = { key: null, rates: null };
    const lvl = (p, s) => p.skills && p.skills[s] && p.skills[s].level || 1;
    const xpOf = (p, s) => p.skills && p.skills[s] && p.skills[s].xp || 0;
    const xpLeft = (p, s, goal) => Math.max(0, (goal && goal[s] != null ? goal[s] : XP_MAX) - xpOf(p, s));
    function moveSpeed(p) {
      const v = lvl(p, "vigor");
      return 10 + (v + 1) * (0.1 + 5e-4 * v);
    }
    function bestRates(p, activitiesData) {
      const key = JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level])) + "|" + !!activitiesData;
      if (cache.key === key) return cache.rates;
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
      cache = { key, rates };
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
    const saver = (p, kind) => ALMS_TIERS[kind].filter((l) => lvl(p, "alms") >= l).length * (kind === "food" ? 0.02 : 0.05);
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
        const mult = t.lucky ? 2 : 1;
        for (const [sk, x] of Object.entries(f.xpPerKill)) xp[sk] = x * kills * mult;
        spend = kills * f.secPerKill / 3600;
        const enc = combat.encById[t.taskId];
        if (E) {
          let loot = 0;
          for (const d of economyLoot(enc)) loot += E.gain(d.itemId, d.perKill * kills * mult, d.rare ? kills / d.oneIn : 1);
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
    function hoursToMax(p, activitiesData, goal, overhead, goldPerHour, guesses) {
      const key = JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level, Math.round((v.xp || 0) / 5e3)])) + JSON.stringify(overhead ? Object.values(overhead).map((x) => Math.round(x * 100)) : 0) + !!activitiesData + !!xpTable + (goldPerHour || 0) + JSON.stringify(guesses ? [guesses.delveXpPerHourGuess, guesses.fortifyXpPerHourGuess] : 0);
      if (hCache.has(key)) return hCache.get(key);
      const rates = bestRates(p, activitiesData);
      const tbl = xpTable && xpTable.xpForLevel;
      let h = 0;
      const per = {};
      for (const s of Object.keys(p.skills || {})) {
        const left = xpLeft(p, s, goal);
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
        if (s === "fortify" && guesses && !(rates.fortify > 0)) per[s] = left / guesses.fortifyXpPerHourGuess;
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
    return { moveSpeed, bestRates, optionValue, hoursToMax, xpLeft, have, collectedOf };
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
      const COMBAT2 = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
      function lampValue(itemId, it) {
        const combat = /combat/.test(itemId);
        let worst = Infinity;
        for (const [sk, r] of Object.entries(ctx.rates || {})) {
          if (!r || COMBAT2.includes(sk) !== combat || sk === "alms") continue;
          const xp = ctx.p.skills && ctx.p.skills[sk] && ctx.p.skills[sk].xp;
          if (xp >= 5e7) continue;
          if (r < worst) worst = r;
        }
        return isFinite(worst) ? it.xpFlat / worst : 0;
      }
      const TOOL = [5e-3, 0.01, 0.015, 0.02, 0.025], CTOOL = [0.01, 0.02, 0.03, 0.04, 0.05], MEDAL = [25e-4, 5e-3, 75e-4, 0.01, 0.0125];
      const COMBAT_SKILLS2 = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
      function unlockValue(it) {
        const tier = Math.max(0, Math.min(4, it.tier || 0));
        const all = ctx.totalHoursLeft || 0, hl = ctx.hoursLeft || {};
        if (it.unlockType === "tool") {
          if (it.unlockSkill === "all_skills") return TOOL[tier] * all;
          const tbl = COMBAT_SKILLS2.includes(it.unlockSkill) || it.unlockSkill === "fortify" ? CTOOL : TOOL;
          return tbl[tier] * (isFinite(hl[it.unlockSkill]) ? hl[it.unlockSkill] : 0);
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
        else if (it && it.xpFlat) v = lampValue(itemId, it);
        else if (GEM_XP[itemId]) v = lampValue(itemId + "_combat", { xpFlat: GEM_XP[itemId] });
        else {
          v = useValue(itemId);
          const pm = /^(.*)_potion_t(\d+)$/.exec(itemId);
          if (pm && items["unf_" + pm[1] + "_potion"]) v = Math.max(v, useValue("unf_" + pm[1] + "_potion") + (ctx.goldPerHour ? 0 : 0) + 1e-3 * (+pm[2] + 1));
          if (it && it.type === "unlock" && !owned(itemId)) v = Math.max(v, unlockValue(it));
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
    function run2(p, raid) {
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
            out.safe = false;
            if (out.blockers.length < 3) out.blockers.push(id);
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
      return list.map((r) => run2(p, r)).filter(Boolean);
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
    return { runs, run: run2, runsToCollect, list };
  }

  // src/core/model.js
  function createModel({ nodes, paths, encounters, mobTypes, quests, items, raidTrees, activitiesData, xpTable, raids }) {
    const geo2 = createGeo(nodes, paths);
    const tasks = createTaskModel(geo2, encounters, quests);
    const skilling = createSkillingModel({ items: items || {}, raidTrees: raidTrees || {}, nodesById: geo2.nodesById, activitiesData: activitiesData || null });
    const combat = createCombatModel({ items: items || {}, mobTypes: mobTypes || {}, encounters, skilling });
    const valuation = createValuation({ skilling, combat, encounters, xpTable });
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
      optimize: (start, slots, currentPick) => optimize(geo2.dist, start, slots, currentPick),
      routeCost: (start, slots, order, pick) => routeCost(geo2.dist, start, slots, order, pick)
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

  // src/app/knowledge.js
  var PLUNDER_GOLD = { t0: 7.5, t10: 145, jackpotT0: 250, jackpotT10: 4e3, jackpotOneIn: 200 };
  var geo = (a, b, t) => a * Math.pow(b / a, Math.max(0, Math.min(10, t)) / 10);
  function goldPerSuccess(skill, tier = 0) {
    if (skill !== "plunder" && skill !== "bard") return 0;
    const g = geo(PLUNDER_GOLD.t0, PLUNDER_GOLD.t10, tier) + geo(PLUNDER_GOLD.jackpotT0, PLUNDER_GOLD.jackpotT10, tier) / PLUNDER_GOLD.jackpotOneIn;
    return skill === "bard" ? g * 195 / 297 : g;
  }
  var GOLD_PER_ACTION_EST = { plunder: 1, bard: 195 / 297 };

  // src/core/points.js
  var LUCK = { base: 5e-3, perLever: 2e-3, perLevel: 1e-4, max: 0.05 };
  var luckChance = (lever, luckLevel = 1) => Math.min(LUCK.max, LUCK.base + LUCK.perLever * lever + LUCK.perLevel * luckLevel + (luckLevel >= 99 ? 1e-4 : 0));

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

  // src/sim/simulate.js
  var MAX = 5e7;
  var COMBAT = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend", "slay"];
  var STYLE = { melee: ["strike", "heft"], range: ["sight", "draw"], magic: ["focus", "surge"] };
  var FAMILY_SKILL = { smith: "melee", craft: "range", imbue: "magic" };
  var TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  var ALMS_PERKS = [10, 15, 20, 25, 35, 40, 45, 50, 55, 65, 70, 75, 80, 85, 95];
  async function simulate({ model: m, player, activitiesData: ad, recipes = {}, finishing = [], opts = {} }) {
    const seg = opts.segmentHours || 25;
    const maxHours = opts.maxHours || 3e5;
    const overhead = opts.overhead || 1.3;
    const fortifyRate = opts.fortifyXpPerHour || 3e3;
    const questStepsPerHour = opts.questStepsPerHour || 0.6;
    const xpT = m.xpTable.xpForLevel;
    const lvOf = (xp) => {
      let l = 1;
      while (xpT[l + 1] != null && xp >= xpT[l + 1] && l < 120) l++;
      return l;
    };
    const p = JSON.parse(JSON.stringify(player));
    const skills = p.skills;
    const allSkills = Object.keys(skills);
    const done = (s) => (skills[s].xp || 0) >= MAX;
    const setLv = () => {
      for (const s of allSkills) skills[s].level = Math.min(99, lvOf(skills[s].xp || 0));
    };
    const addXp = (s, x) => {
      if (!skills[s] || !(x > 0)) return;
      skills[s].xp = Math.min(MAX, (skills[s].xp || 0) + x);
    };
    const completed = new Set(p.quests && p.quests.completed || []);
    let stepsLeft = 0;
    const qXp = {};
    for (const q of m.quests || []) {
      if (completed.has(q.id)) continue;
      stepsLeft += q.steps.length;
      for (const [s, x] of Object.entries(q.rewards && q.rewards.xp || {})) qXp[s] = (qXp[s] || 0) + x;
    }
    const stepsTotal = stepsLeft;
    const byFam = { melee: [], range: [], magic: [] };
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      const fam = FAMILY_SKILL[r.skill];
      if (!it || !it.slot || !fam || it.gemTier || r.requiresTrimmedCape) continue;
      if ((r.materials || []).some((x) => /_gem$/.test(x.itemId))) continue;
      byFam[fam].push({ id, tier: it.tier || 0 });
    }
    const craftTier = (s) => {
      const L = skills[s].level || 1;
      let t2 = 0;
      for (let i = 0; i < TIER_LEVELS.length; i++) if (L >= TIER_LEVELS[i]) t2 = i;
      return t2;
    };
    const gp = createGearPlanner({ items: m.items, combat: m.combat });
    let gearKey = null;
    function skillRate(s) {
      const sd = ad[s];
      if (!sd) return { xph: 0, gph: 0 };
      let best = { xph: 0, gph: 0 };
      const bonus = m.skilling.xpBonus(p, s);
      for (const a of sd.activities || []) {
        const r = m.skilling.activityRate(p, s, a, bonus);
        if (!r) continue;
        const perH = 3600 / (r.secPerProgress * overhead);
        const xph = r.xpPerProgress * perH;
        if (xph > best.xph) best = { xph, gph: goldPerSuccess(s, a.tier || 0) * perH };
      }
      const luck = 1 + luckChance(opts.luckLever || 3, skills.luck ? skills.luck.level : 1);
      return { xph: best.xph * luck, gph: best.gph * luck };
    }
    function setGear() {
      const tiers = { melee: craftTier("smith"), range: craftTier("craft"), magic: craftTier("imbue") };
      const slayLv = skills.slay ? skills.slay.level : 1;
      const key = JSON.stringify([tiers, Math.floor(slayLv / 10), Math.floor((skills.brew ? skills.brew.level : 1) / 10)]);
      if (key === gearKey) return null;
      gearKey = key;
      const bank = [];
      for (const [fam, list] of Object.entries(byFam)) {
        const t2 = tiers[fam];
        for (const x of list) if (x.tier === t2 || x.tier === t2 - 1 && !list.some((y) => y.tier === t2)) bank.push({ itemId: x.id, qty: m.items[x.id].ammoType ? 1e7 : 1 });
      }
      for (const b of player.bank || []) if (b && m.items[b.itemId] && m.items[b.itemId].healHP) bank.push({ itemId: b.itemId, qty: 1e6 });
      p.bank = bank;
      const brew = skills.brew ? skills.brew.level : 1;
      const act = {};
      for (const r of finishing) {
        if (!["melee", "ranged", "magic", "defensive"].includes(r.style) || brew < (TIER_LEVELS[r.tier] || 1)) continue;
        if (!act[r.style] || r.tier > act[r.style].tier) act[r.style] = { tier: r.tier, potionId: r.resultId };
      }
      p.activePotions = Object.fromEntries(Object.entries(act).map(([k, v]) => [k, [{ potionId: v.potionId }]]));
      p.combatPotionUse = { combat: true };
      const targets = availableMobs().slice(-6).map((e) => ({ taskId: e.taskId, w: 1 }));
      p.equipmentLoadouts = { melee_1: {}, range_1: {}, magic_1: {} };
      const weightOf = (s) => done(s) ? 0 : 1 / 1e3;
      const g = gp.plan(p, targets, weightOf, { hpCost: 1e-5, taskKills: 60 });
      for (const [lid, b] of Object.entries(g.loadouts)) p.equipmentLoadouts[lid] = b.set;
      return { tiers, potions: Object.fromEntries(Object.entries(act).map(([k, v]) => [k, v.tier])) };
    }
    function availableMobs() {
      const slayLv = skills.slay ? skills.slay.level : 1;
      return (m.encounters || []).filter((e) => e.isSlay !== false && (e.slayRequired || 1) <= slayLv).sort((a, b) => (a.slayRequired || 1) - (b.slayRequired || 1));
    }
    const cache = /* @__PURE__ */ new Map();
    const bucket = () => JSON.stringify([gearKey, ...COMBAT.map((s) => Math.floor((skills[s] ? skills[s].level : 1) / 5))]);
    function cached(name, fn) {
      const k = name + "|" + bucket();
      if (!cache.has(k)) {
        cache.set(k, fn());
        if (cache.size > 5e3) cache.clear();
      }
      return cache.get(k);
    }
    const combatFor = (styleSkill) => cached("c:" + styleSkill, () => combatForRaw(styleSkill));
    function combatForRaw(styleSkill) {
      const fam = Object.keys(STYLE).find((f) => STYLE[f].includes(styleSkill));
      const lid = fam ? fam + "_1" : null;
      let best = null;
      const mobs = availableMobs().slice(-10);
      for (const e of mobs) {
        for (const l of lid ? [lid] : Object.keys(p.equipmentLoadouts)) {
          for (const xpToggle of ["strength", "accuracy"]) {
            const f = m.combat.fight(p, e.taskId, { loadoutId: l, xpToggle, usePotions: true });
            if (!f || !f.safe || !isFinite(f.secPerKill)) continue;
            const xp = f.xpPerKill;
            const v = styleSkill ? xp[styleSkill] || 0 : Object.entries(xp).reduce((a, [s, x]) => a + (done(s) ? 0 : x), 0);
            const perH = 3600 / f.secPerKill;
            if (!best || v * perH > best.score) best = { score: v * perH, perH, xp, taskId: e.taskId, enc: e };
          }
        }
      }
      return best;
    }
    function goldPerKill(enc) {
      const tbl = enc && enc.lootTable || [];
      const tot = tbl.reduce((a, e) => a + (e.weight || 0), 0);
      const g = tbl.find((e) => e.itemId === "gold");
      if (!g || !tot) return 0;
      const q = Array.isArray(g.quantity) ? (g.quantity[0] + g.quantity[1]) / 2 : g.quantity || 1;
      return g.weight / tot * q;
    }
    const delveRate = () => cached("delve", delveRateRaw);
    function delveRateRaw() {
      let best = null;
      if (!m.raids) return null;
      for (const r of m.raids.runs(p)) {
        if (!r.available || !r.safe) continue;
        const xph = r.delveXp / (r.seconds / 3600);
        if (!best || xph > best.xph) best = { xph, id: r.id, name: r.name, minutes: r.seconds / 60 };
      }
      return best;
    }
    const events = [];
    const phases = [];
    let t = 0, lastPhase = { t: 0, hours: {} };
    const seen = /* @__PURE__ */ new Set();
    const note = (key, text) => {
      if (!seen.has(key)) {
        seen.add(key);
        events.push({ hour: Math.round(t), text });
      }
    };
    setLv();
    let segs = 0;
    const prof = {};
    const timed = (k, fn) => {
      const a = Date.now();
      const r = fn();
      prof[k] = (prof[k] || 0) + Date.now() - a;
      return r;
    };
    while (t < maxHours) {
      if (++segs % 5 === 0) {
        if (opts.onProgress) opts.onProgress({ hour: Math.round(t), segs, prof });
        await new Promise((r) => setTimeout(r, 0));
      }
      setLv();
      const g = timed("gear", setGear);
      if (g) {
        for (const [fam, tier] of Object.entries(g.tiers)) note("gear:" + fam + ":" + tier, `Craft tier ${tier} ${fam} gear (Smith/Craft/Imbue level ${TIER_LEVELS[tier]})`);
        for (const [style, tier] of Object.entries(g.potions)) note("pot:" + style + ":" + tier, `Use tier ${tier} ${style} potions (Brew ${TIER_LEVELS[tier]})`);
      }
      const tracks = {};
      for (const s of Object.keys(ad)) {
        if (done(s) || COMBAT.includes(s)) continue;
        const r = timed("skill", () => skillRate(s));
        if (r.xph > 0) tracks[s] = { kind: "skill", ...r, hours: (MAX - skills[s].xp) / r.xph };
      }
      const styleTr = {};
      for (const s of ["strike", "heft", "sight", "draw", "focus", "surge"]) {
        if (done(s)) continue;
        const f = timed("combat", () => combatFor(s));
        if (f && f.xp[s] > 0) styleTr[s] = { f, hours: (MAX - skills[s].xp) / (f.xp[s] * f.perH) };
      }
      const anyFight = timed("combat", () => combatFor(null));
      const sideHours = ["life", "spirit", "dodge", "defend", "slay"].filter((s) => !done(s)).map((s) => {
        const x = anyFight && anyFight.xp[s] ? anyFight.xp[s] * anyFight.perH : 0;
        return x > 0 ? (MAX - skills[s].xp) / x : 0;
      });
      const styleSum = Object.values(styleTr).reduce((a, x) => a + x.hours, 0);
      const combatHours = Math.max(styleSum, ...sideHours, 0);
      if (combatHours > 0) tracks.combat = { kind: "combat", hours: combatHours };
      const dr = !done("delve") ? timed("delve", delveRate) : null;
      if (dr) {
        tracks.delve = { kind: "delve", xph: dr.xph, hours: (MAX - skills.delve.xp) / dr.xph };
        note("raid:" + dr.id, `Start ${dr.name} runs (~${dr.minutes.toFixed(1)} min, ${Math.round(dr.xph)} Delve XP/h)`);
      }
      if (skills.fortify && !done("fortify")) tracks.fortify = { kind: "fortify", xph: fortifyRate, hours: (MAX - skills.fortify.xp) / fortifyRate };
      const totalH = Object.values(tracks).reduce((a, x) => a + x.hours, 0);
      const almsLeft = MAX - (skills.alms.xp || 0);
      if (!totalH && almsLeft <= 0) break;
      const dt = Math.min(seg, Math.max(1, totalH || seg));
      let gold = 0;
      for (const [k, tr] of Object.entries(tracks)) {
        const h = totalH ? dt * tr.hours / totalH : 0;
        lastPhase.hours[k] = (lastPhase.hours[k] || 0) + h;
        if (tr.kind === "skill") {
          addXp(k, tr.xph * h);
          gold += tr.gph * h;
        } else if (tr.kind === "delve" || tr.kind === "fortify") addXp(k, tr.xph * h);
        else if (tr.kind === "combat") {
          const parts = Object.values(styleTr).length ? Object.entries(styleTr) : [[null, { f: anyFight, hours: 1 }]];
          const sum = parts.reduce((a, [, x]) => a + x.hours, 0) || 1;
          for (const [, x] of parts) {
            if (!x.f) continue;
            const hh = h * x.hours / sum, kills = x.f.perH * hh;
            for (const [s, v] of Object.entries(x.f.xp)) addXp(s, v * kills);
            gold += goldPerKill(x.f.enc) * kills;
          }
        }
      }
      if (stepsLeft > 0) {
        const steps = Math.min(stepsLeft, questStepsPerHour * dt);
        for (const [s, x] of Object.entries(qXp)) addXp(s, x * steps / stepsTotal);
        stepsLeft -= steps;
        if (stepsLeft <= 0) note("quests", "All quests done");
      }
      if (gold > 0 && skills.alms) addXp("alms", gold * (1 + m.skilling.xpBonus(p, "alms")));
      t += dt;
      setLv();
      for (const s of allSkills) if (done(s)) note("99:" + s, `${s} 99`);
      if (skills.alms) {
        for (const l of ALMS_PERKS) if (lvOf(skills.alms.xp) >= l) note("alms:" + l, `Alms ${l} perk`);
      }
      if (skills.slay) {
        for (const r of m.raids && m.raids.list || []) if (r.slayLevelRequired && skills.slay.level >= r.slayLevelRequired) note("raidopen:" + r.id, `${r.name} opens (Slay ${r.slayLevelRequired})`);
      }
      if (t - lastPhase.t >= (opts.phaseHours || 2e3)) {
        phases.push(summ(lastPhase, t));
        lastPhase = { t, hours: {} };
      }
      const left = allSkills.filter((s) => !done(s) && s !== "luck");
      if (!left.length) break;
      if (!totalH && almsLeft > 0) {
        const r = skillRate("plunder");
        if (!(r.gph > 0)) break;
        const h = almsLeft / (r.gph * (1 + m.skilling.xpBonus(p, "alms")));
        lastPhase.hours.plunder = (lastPhase.hours.plunder || 0) + h;
        addXp("alms", almsLeft);
        t += h;
        note("99:alms", "alms 99 (Plunder for gold at the end)");
        break;
      }
    }
    phases.push(summ(lastPhase, t));
    setLv();
    return {
      prof,
      hours: Math.round(t),
      events,
      phases,
      finalLevels: Object.fromEntries(allSkills.map((s) => [s, skills[s].level])),
      unfinished: allSkills.filter((s) => !done(s)),
      questsDone: stepsLeft <= 0
    };
    function summ(ph, tEnd) {
      const tot = Object.values(ph.hours).reduce((a, b) => a + b, 0) || 1;
      const share = Object.entries(ph.hours).sort((a, b) => b[1] - a[1]).map(([k, h]) => [k, Math.round(100 * h / tot)]);
      return { from: Math.round(ph.t), to: Math.round(tEnd), share, levels: Object.fromEntries(allSkills.map((s) => [s, lvOf(skills[s].xp || 0)])) };
    }
  }

  // src/sim/entry.js
  async function gameScriptData(keys) {
    const html = await fetch("/").then((r) => r.text());
    const src = /src="([^"]*game\.[^"]+\.js)"/.exec(html)[1];
    const text = await fetch(src).then((r) => r.text());
    const out = {};
    for (const key of keys) {
      let i = text.indexOf(key + ":{"), open = "{", close = "}";
      if (i < 0) {
        i = text.indexOf(key + ":[");
        open = "[";
        close = "]";
      }
      if (i < 0) continue;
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
      const s = text.slice(i + key.length + 1, j);
      if (/^[\s\w{}[\]:,."'\-+!]*$/.test(s)) out[key] = new Function("return " + s)();
    }
    return out;
  }
  async function run(snapshot, opts = {}) {
    const fetchJson = (u) => fetch(u).then((r) => r.json());
    const m = await loadModel(fetchJson);
    m.skilling.setActivitiesData(snapshot.activitiesData);
    const gd = await gameScriptData(["EQUIPMENT_RECIPES", "FINISHING_RECIPES"]);
    return simulate({ model: m, player: snapshot.player, activitiesData: snapshot.activitiesData, recipes: gd.EQUIPMENT_RECIPES || {}, finishing: gd.FINISHING_RECIPES || [], opts });
  }
  window.SWSim = { createModel, loadModel, simulate, run };
})();
