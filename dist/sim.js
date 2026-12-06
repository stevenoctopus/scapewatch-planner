// Scapewatch Planner whole-game simulation v0.41.0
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
    function travelTier(a, b, tier) {
      const d = dist(a, b);
      if (!tier || d <= TELE_THRESHOLD[tier]) return d;
      if (tier === 3) return 0;
      if (tier === 2) return Math.min(d, bankToNode(b));
      return randomBankTo(b);
    }
    let chargeFactor = 1;
    const worth = {};
    function chargeWorth(tier) {
      if (worth[tier] != null) return worth[tier];
      const ids = nodesList.filter((n2) => n2.type !== "bank").map((n2) => n2.id);
      const step = Math.max(1, Math.floor(ids.length / 150));
      const sample = ids.filter((_, i) => i % step === 0);
      let sum = 0, n = 0;
      for (const x of sample) for (const y of sample) {
        if (x === y) continue;
        const d = dist(x, y);
        if (d <= TELE_THRESHOLD[tier]) continue;
        sum += d - travelTier(x, y, tier);
        n++;
      }
      worth[tier] = n ? Math.max(0, sum / n) : TELE_THRESHOLD[tier];
      return worth[tier];
    }
    function travel(a, b) {
      const d = dist(a, b);
      if (!teleTier || d <= TELE_THRESHOLD[teleTier]) return d;
      return travelTier(a, b, teleTier) + chargeFactor * chargeWorth(teleTier);
    }
    function setTeleport(list, factor) {
      teleTier = 0;
      if (factor != null && isFinite(factor)) chargeFactor = factor;
      const tierOf = { faulty_crystal: 1, stable_crystal: 2, perfect_crystal: 3 };
      for (const x of [].concat(list || [])) {
        if (!x) continue;
        const t = x.tier || tierOf[x.potionId] || tierOf[x.crystalId] || 0;
        const left = x.chargesRemaining != null ? x.chargesRemaining : x.charges != null ? x.charges : x.attacksRemaining != null ? x.attacksRemaining : 1;
        if (left > 0) teleTier = Math.max(teleTier, t);
      }
      return teleTier;
    }
    return { nodesById, waypoints, dist, nearestBank, travel, travelTier, chargeWorth, setTeleport, teleportTier: () => teleTier, TELE_THRESHOLD };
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
    const K2 = Math.max(...slots.map((s) => s.allowed.length));
    const size = (1 << n) * n * K2;
    const dp = new Float64Array(size).fill(Infinity);
    const par = new Int32Array(size).fill(-1);
    const idx = (mask, s, k) => (mask * n + s) * K2 + k;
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
      const k = j % K2, s = Math.floor(j / K2) % n;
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
  function luckUnlockCount(p) {
    const t = p.unlocks && p.unlocks.tools || {};
    let n = 0;
    for (const base of ["lucky_charm", "enchanted_lantern"]) {
      for (let i = 1; i <= 5; i++) if (t[base + "_t" + i]) n++;
      for (const v of ["_d1", "_d2", "_q1"]) if (t[base + v]) n++;
      for (const v of ["_lucky", "_shiny_lucky"]) if (t[base + v]) n += 2;
    }
    for (const k of ["luck", "allSkills"]) {
      const pet = p.pets && p.pets[k];
      if (pet) {
        if (pet.normal >= 1) n++;
        if (pet.shiny >= 1) n++;
      }
    }
    const c = p.capes || {};
    if (c.luck) {
      if (c.luck.skillCape) n++;
      if (c.luck.trimmedCape) n++;
    }
    if (c.maxCape) n++;
    if (c.trimmedMaxCape) n++;
    return n;
  }
  var NO_TOOL_LUCK = ["luck", "all_skills", "life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
  function luckyToolBonus(p, skill, items) {
    if (!skill || !items || NO_TOOL_LUCK.includes(skill)) return 0;
    const t = p.unlocks && p.unlocks.tools || {};
    let b = 0;
    for (const id of Object.keys(t)) {
      const it = t[id] && items[id];
      if (it && it.unlockType === "tool" && it.lucky && it.unlockSkill === skill) b += 5e-3;
    }
    return b;
  }
  function luckChanceFor(p, lever, slay, skill, items) {
    const L = p.skills && p.skills.luck && p.skills.luck.level || 1;
    let c = 5e-3 + (slay ? 0 : lever || 0) * 2e-3 + luckUnlockCount(p) * 5e-4 + L * 1e-4 + (L >= 99 ? 1e-4 : 0);
    c = Math.max(0, Math.min(slay ? 0.03 : 0.05, c));
    return c + luckExtra(p, slay ? "slay" : skill, items);
  }
  function luckExtra(p, skill, items) {
    let c = 0;
    const toggles = p.relicToggles || {};
    if (toggles.lucky_protractor !== false) {
      for (const v of ["novice", "expert"]) if (ownsUnlock(p, "relics", v + "_lucky_protractor")) c += 1e-3;
    }
    for (let t = 0; t <= 10; t++) {
      if (ownsUnlock(p, "relics", "telescope_t" + t)) c += 5e-4;
      if (ownsUnlock(p, "relics", "shiny_telescope_t" + t)) c += 5e-4;
    }
    return c + luckyToolBonus(p, skill, items);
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
      const sp = p.pets && p.pets.spirit || {}, sc = p.capes && p.capes.spirit || {}, ap = p.pets && p.pets.allSkills || {};
      const spiritSources = (sp.normal >= 1 ? 1 : 0) + (sp.shiny >= 1 ? 1 : 0) + (sc.skillCape ? 1 : 0) + (sc.trimmedCape ? 1 : 0) + (p.capes && p.capes.maxCape ? 1 : 0) + (p.capes && p.capes.trimmedMaxCape ? 1 : 0) + (ap.normal >= 1 ? 1 : 0) + (ap.shiny >= 1 ? 1 : 0);
      const spiritMod = p.spiritPoints == null || p.spiritPoints > 0 ? 1 + Math.min(0.4, 0.1 + 0.025 * spiritSources) : 1;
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
      const safe = noBurst && sustainable;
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
        fed,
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
      p.pets && p.pets.spirit,
      p.capes && p.capes.spirit,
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
    function run2(p, raid) {
      const slay = p.skills && p.skills.slay && p.skills.slay.level || 1;
      const delve = p.skills && p.skills.delve && p.skills.delve.level || 1;
      const out = { id: raid.id, name: raid.name, available: slay >= (raid.slayLevelRequired || 1) && delve >= (raid.delveLevelRequired || 1), needDelve: raid.delveLevelRequired || 0, needSlay: raid.slayLevelRequired || 0, safe: true, seconds: 0, delveXp: 0, damage: 0, blockers: [] };
      if (!raid.waves || !raid.waves.length || !RARE_ONE_IN[raid.id]) return null;
      const waves = [...raid.waves.map((w) => ({ w, kind: "normal" })), { w: raid.corruptedWave || [], kind: "corrupted" }, { w: raid.bossWave || [], kind: "boss" }];
      let secs = 30 + 10 * (waves.length - 1);
      let hpTotal = 0;
      let cumDmg = 0, hpMax = 0;
      out.wipeWave = null;
      let waveNo = 0;
      for (const { w, kind } of waves) {
        waveNo++;
        let waveHp = 0, dps = 0, n = 0, mobDps = 0;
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
          mobDps += (f.mob.dps || 0) * (kind === "boss" && slot === 2 ? 3.5 : kind === "corrupted" || kind === "boss" ? slot === 2 ? 1.5 : 1.25 : 1);
          hpMax = Math.max(hpMax, f.playerHP || 0);
        });
        const partyDps = n ? PARTY * dps / n : 0;
        const t = partyDps > 0 ? waveHp / partyDps : 600;
        secs += t;
        hpTotal += waveHp;
        cumDmg += mobDps * t / PARTY;
        if (out.wipeWave == null && hpMax > 0 && cumDmg > hpMax * 0.9) out.wipeWave = waveNo;
      }
      out.waveCount = waves.length;
      out.damageTaken = cumDmg;
      if (out.wipeWave != null) {
        out.safe = false;
        out.blockers.push("party wipes around wave " + out.wipeWave + " of " + waves.length + " (~" + Math.round(cumDmg) + " damage each vs " + hpMax + " HP)");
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
  function fortifyRateEstimate(p) {
    const roles = ["fish", "cook", "mine", "smith", "forage", "craft", "invoke", "imbue", "farm", "brew"];
    const avg = roles.reduce((a, s) => a + (p.skills && p.skills[s] && p.skills[s].level || 1), 0) / roles.length;
    const W = 20 + avg;
    const T = 120 + 20 * W;
    const actions = T / 4;
    const xpActions = actions * (1 + 0.36 * W / 2) * (0.75 + 0.25 * 0.25);
    return (xpActions + W * W) / (T / 3600);
  }

  // src/core/valuation.js
  var XP_MAX = 5e7;
  var XP_MAX_EXT = 4e8;
  var XP_TRIM = 1e8;
  var EXT_SKILLS = ["slay", "delve", "fortify", "luck", "alms"];
  function createValuation({ skilling, combat, encounters, xpTable, items, combatCurve }) {
    const hCache = /* @__PURE__ */ new Map();
    let cache = { key: null, rates: null };
    const lvl = (p, s) => p.skills && p.skills[s] && p.skills[s].level || 1;
    const xpOf = (p, s) => p.skills && p.skills[s] && p.skills[s].xp || 0;
    let goalMode = "log";
    const targetXp = (s) => goalMode === "99" ? XP_MAX : EXT_SKILLS.includes(s) ? XP_MAX_EXT : XP_TRIM;
    const setGoalMode = (g) => {
      if (g && g !== goalMode) {
        goalMode = g;
        hCache.clear();
        cache = { key: null, rates: null };
      }
    };
    const xpLeft = (p, s, goal) => Math.max(0, (goal && goal[s] != null ? goal[s] : targetXp(s)) - xpOf(p, s));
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
        const sm = STYLE_MAP[f.style] || {};
        const focus = f.xpToggle === "accuracy" ? sm.acc : sm.str;
        for (const [sk, x] of Object.entries(f.xpPerKill)) xp[sk] = x * kills * (t.lucky && (sk === "slay" || sk === focus) ? 2 : 1);
        if (t.lucky) xp.luck = (xp.luck || 0) + ((f.xpPerKill.slay || 0) + (f.xpPerKill[focus] || 0)) * kills;
        spend = kills * f.secPerKill / 3600;
        const enc = combat.encById[t.taskId];
        if (E) {
          let loot = 0;
          const lootMult = mult * (1 + 2 * (f.corrupt || 0));
          const purse = 1 + unlockCount(p, "coinPurses") * R.COIN_PURSE_GOLD_BONUS_PER;
          for (const d of economyLoot(enc)) loot += E.gain(d.itemId, d.perKill * kills * lootMult * (d.itemId === "gold" ? purse : 1), d.rare ? kills * lootMult / mult / d.oneIn : 1, d.rare ? t.taskId : "-");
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
        if (t.lucky) xp.luck = r.xp / 2;
        spend = r.seconds / 3600;
        const remaining = Math.max(0, (t.quantity || 0) - (t.progress || 0));
        if (E) {
          const mult = t.lucky ? 2 : 1;
          const y = o.yieldOf && o.yieldOf(t.skill, t.activityId);
          let got = 0;
          if (y && y.n >= 20) {
            const real = input && input !== "scrap_loot" ? 1 - (r.scrapShare || 0) : 1;
            for (const [id, q] of Object.entries(y.items)) if (id !== "gold" && !/^scrap_/.test(id)) got += E.gain(id, q / y.n * r.actions * mult * real);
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
        if (E && t.skill === "discover" && o.logCost) {
          const tier = t.tier || 0, col = p.collections || {};
          const n = (k) => Object.values(col[k] || {}).filter(Boolean).length;
          const rolls = remaining * (r.success != null ? r.success : 1) * Math.ceil((tier + 1) / 2) * (t.lucky ? 2 : 1);
          const miss = Math.max(0, 4 + (tier % 2 === 0 ? 2 : 0) - n("chest_t" + tier));
          let v = miss * (1 - Math.pow(1 - 1 / (100 + 50 * tier), rolls)) * o.logCost("chest", "chest_t" + tier);
          if (n("chest_d1") < 31) v += (1 - Math.pow(1 - 1 / (300 - 20 * tier), rolls)) * o.logCost("d1", "chest_d1");
          if (n("chest_d2") < 31) v += (1 - Math.pow(1 - 1 / (1500 - 100 * tier), rolls)) * o.logCost("d2", "chest_d2");
          add("Chest log slots and D tools (chance)", v);
        }
        if (E && t.skill === "plunder") {
          const tier = t.tier || 0, gid = "thiefs_gauntlets_t" + tier;
          const done = !!(p.collections && p.collections.plunder_gauntlets && p.collections.plunder_gauntlets[gid]);
          if (!done && items && items[gid]) {
            const ch = 1 - Math.pow(1 - 1 / (tier === 0 ? 500 : 1e3 * tier), r.actions * (r.success != null ? r.success : 1) * (t.lucky ? 2 : 1));
            add("Thief's Gauntlets chance (" + (ch * 100).toFixed(1) + "%)", E.gain(gid, ch, ch, "plunder_gauntlets"));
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
      return { hours, spend, xp, parts, credits, ...extra };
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
      const end = targetXp(skill);
      const maxL = EXT_SKILLS.includes(skill) ? 120 : 99;
      let L = 1;
      while (L < maxL && tbl[L + 1] != null && tbl[L + 1] <= xp) L++;
      const bonus = skilling.xpBonus(p, skill);
      let hrs = 0, x = xp;
      for (; L < maxL && x < end; L++) {
        const next = Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end);
        const r = rateAtLevel(p, skill, sd, L, bonus);
        if (!r) return Infinity;
        if (next > x) hrs += (next - x) / r;
        x = Math.max(x, next);
      }
      if (x < end) {
        const r = rateAtLevel(p, skill, sd, maxL, bonus);
        if (!r) return Infinity;
        hrs += (end - x) / r;
      }
      return hrs;
    }
    function rateAt(p, skill, L, activitiesData) {
      const sd = activitiesData && activitiesData[skill];
      return sd ? rateAtLevel(p, skill, sd, L, skilling.xpBonus(p, skill)) : 0;
    }
    function rateAfter(p, s, activitiesData, frac) {
      const tbl = xpTable && xpTable.xpForLevel;
      const now = bestRates(p, activitiesData)[s] || 0;
      if (!tbl || !(frac > 0)) return now;
      const maxL = EXT_SKILLS.includes(s) ? 120 : 99;
      const end = targetXp(s);
      const sd = activitiesData && activitiesData[s];
      const steps = [];
      let x = xpOf(p, s);
      if (sd) {
        const bonus = skilling.xpBonus(p, s);
        for (let L = lvl(p, s); x < end; L++) {
          const next = L < maxL ? Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end) : end;
          const r = rateAtLevel(p, s, sd, Math.min(L, maxL), bonus);
          if (!r) break;
          if (next > x) steps.push([(next - x) / r, r]);
          x = Math.max(x, next);
          if (L >= maxL) break;
        }
      } else {
        const cv = combatCurve && combatCurve.rates(p);
        const arr = cv && cv.rate[s];
        if (!arr) return now;
        for (let i = 0; i < cv.bands.length && x < end; i++) {
          const hi = i + 1 < cv.bands.length && cv.bands[i + 1] <= maxL ? Math.min(end, tbl[cv.bands[i + 1]] || end) : end;
          if (!(hi > x)) continue;
          const r = Math.max(arr[i] || 0, steps.length ? 0 : now);
          if (r > 0) steps.push([(hi - x) / r, r]);
          x = hi;
        }
      }
      const total = steps.reduce((a, st) => a + st[0], 0);
      let acc = 0;
      for (const [h, r] of steps) {
        acc += h;
        if (acc >= frac * total) return Math.max(r, now);
      }
      return steps.length ? Math.max(steps[steps.length - 1][1], now) : now;
    }
    let ceMemo = { pE: null, p: null, lv: null, val: null };
    function combatEnd(p, pE) {
      const lv = JSON.stringify(Object.values(p.skills || {}).map((v) => v.level));
      if (ceMemo.pE === pE && ceMemo.p === p && ceMemo.lv === lv) return ceMemo.val;
      const val = { ...p, unlocks: pE.unlocks, pets: pE.pets, capes: pE.capes, raidTrees: pE.raidTrees, collectionsCount: pE.collectionsCount, collectionsTotal: pE.collectionsTotal };
      ceMemo = { pE, p, lv, val };
      return val;
    }
    function hoursToMax(p, activitiesData, goal, overhead, goldPerHour, guesses) {
      const qx = guesses && guesses.questXp || {};
      const key = (combatCurve && combatCurve.ready() ? "c" : "") + (guesses && guesses.endPlayer ? "E" : "") + (p.collectionsCount || 0) + JSON.stringify(qx) + JSON.stringify(Object.entries(p.skills || {}).map(([s, v]) => [s, v.level, Math.round((v.xp || 0) / 5e3)])) + JSON.stringify(overhead ? Object.values(overhead).map((x) => Math.round(x * 100)) : 0) + !!activitiesData + !!xpTable + (goldPerHour || 0) + JSON.stringify(guesses ? [Math.round(guesses.delveXpPerHourGuess || 0), Math.round(guesses.fortifyXpPerHour || 0), guesses.fortifyXpPerHourGuess, guesses.fortifyMeasured, guesses.variant, guesses.luck] : 0);
      if (hCache.has(key)) return hCache.get(key);
      const rates = bestRates(p, activitiesData);
      const tbl = xpTable && xpTable.xpForLevel;
      let h = 0;
      const per = {}, unknown = [];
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
          const xp0 = xp, end = xp + left;
          const pE = guesses && guesses.endPlayer;
          const bonusE = pE ? skilling.xpBonus(pE, s) : bonus;
          const at = (L, x0, x1) => {
            const r0 = rateAtLevel(p, s, sd, L, bonus);
            if (!pE || !r0) return r0;
            const rE = rateAtLevel(pE, s, sd, L, bonusE);
            const f = Math.max(0, Math.min(1, ((x0 + x1) / 2 - xp0) / Math.max(1, end - xp0)));
            return rE > r0 ? r0 + f * (rE - r0) : r0;
          };
          for (let L = lvl(p, s); L < max && xp < end; L++) {
            const next = Math.min(end, tbl[L + 1] != null ? tbl[L + 1] : end);
            const r = at(L, xp, next);
            if (!r) {
              hrs = Infinity;
              break;
            }
            if (next > xp) hrs += (next - xp) / r;
            xp = Math.max(xp, next);
          }
          if (isFinite(hrs) && xp < end) {
            const Lm = Math.max(lvl(p, s), max), N = 8, step = (end - xp) / N;
            for (let i = 0; i < N && isFinite(hrs); i++) {
              const r = at(Lm, xp + i * step, xp + (i + 1) * step) || at(99, xp + i * step, xp + (i + 1) * step);
              hrs = r ? hrs + step / r : Infinity;
            }
          }
          per[s] = hrs * oh;
        } else {
          const cv = combatCurve && combatCurve.rates(p);
          const arr0 = cv && cv.rate[s];
          const cvE = cv && guesses && guesses.endPlayer ? combatCurve.rates(combatEnd(p, guesses.endPlayer)) : null;
          const arrE = cvE && cvE.rate[s];
          const arr = arr0 && arrE ? arr0.map((r0, i) => {
            const f = i / Math.max(1, arr0.length - 1);
            return arrE[i] > r0 ? r0 + f * (arrE[i] - r0) : r0;
          }) : arr0;
          if (arr && tbl) {
            const xp0 = xpOf(p, s), end = xp0 + left;
            const L0 = lvl(p, s);
            let hrs = 0;
            for (let i = 0; i < cv.bands.length; i++) {
              const lo = Math.max(xp0, tbl[cv.bands[i]] || 0), hi = Math.min(end, i + 1 < cv.bands.length ? tbl[cv.bands[i + 1]] != null ? tbl[cv.bands[i + 1]] : end : end);
              const hiX = i + 1 < cv.bands.length && cv.bands[i + 1] > (EXT_SKILLS.includes(s) ? 120 : 99) ? end : hi;
              if (!(hiX > lo)) continue;
              const inBand = L0 >= cv.bands[i] && (i + 1 >= cv.bands.length || L0 < cv.bands[i + 1]);
              const r = Math.max(arr[i] || 0, inBand ? rates[s] || 0 : 0);
              hrs += r > 0 ? (hiX - lo) / r : Infinity;
              if (hiX >= end) break;
            }
            per[s] = hrs * oh;
          } else per[s] = rates[s] ? left / rates[s] * oh : Infinity;
        }
        if (s === "delve" && guesses && !(rates.delve > 0)) per[s] = left / guesses.delveXpPerHourGuess;
        if (s === "fortify" && guesses && !(rates.fortify > 0)) {
          if (guesses.fortifyXpPerHour > 0) per[s] = left / guesses.fortifyXpPerHour;
          else if (guesses.fortifyMeasured === false) {
            per[s] = 0;
            unknown.push("fortify");
          } else per[s] = left / fortifyRateEstimate(p);
        }
        if (s === "alms") per[s] = goldPerHour ? left / (goldPerHour * (1 + skilling.xpBonus(p, "alms"))) : Infinity;
        if (isFinite(per[s]) && s !== "alms" && s !== "luck") h += per[s];
      }
      if (p.skills && p.skills.luck) {
        const lv = guesses && guesses.luck;
        const c = lv && lv.chance != null ? lv.chance : luckChanceFor(p, 3, false);
        let xpAll = 0;
        for (const s2 of Object.keys(p.skills)) if (s2 !== "luck" && s2 !== "alms" && isFinite(per[s2]) && per[s2] > 0) xpAll += xpLeft(p, s2, goal);
        const avg = h > 0 ? xpAll / h : 0;
        const left = Math.max(0, xpLeft(p, "luck", goal) - (goal ? 0 : (qx.luck || 0) + (lv && lv.logXp || 0)));
        per.luck = left <= 0 ? 0 : c * avg > 0 ? left / (c * avg) : Infinity;
      }
      const val = { total: Math.max(h, isFinite(per.luck) ? per.luck : 0), skillsTotal: h, per, unknown };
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
    const collectedOf = (p) => (id, source) => source ? !!(p.collections && p.collections[source] && p.collections[source][id]) : Object.values(p.collections || {}).some((c) => c && c[id]);
    return { moveSpeed, bestRates, optionValue, hoursToMax, xpLeft, have, collectedOf, skillHoursFrom, rateAt, rateAfter, targetXp, setGoalMode, goalMode: () => goalMode };
  }

  // src/core/combatCurve.js
  var BANDS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99, 110, 120];
  var TIER_LEVELS = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  var FAMILY_SKILL = { smith: "melee", craft: "range", imbue: "magic" };
  var COMBAT = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
  var ATK = { melee: ["stabAttack", "slashAttack", "crushAttack", "meleeStrength"], range: ["rangeAttack", "rangeStrength"], magic: ["magicAttack", "magicStrength"] };
  var DEF = ["stabDefense", "slashDefense", "crushDefense", "rangeDefense", "magicDefense"];
  var AMMO = { range: "arrow", crossbow: "arrow", magic: "missile", wand: "missile" };
  function createCombatCurve({ items, combat, encounters }) {
    let byFam = null, memo = /* @__PURE__ */ new Map();
    function setRecipes(recipes) {
      if (byFam || !recipes) return;
      const f = { melee: [], range: [], magic: [] };
      for (const [id, r] of Object.entries(recipes)) {
        const it = items[id], fam = FAMILY_SKILL[r.skill];
        if (!it || !it.slot || !fam || it.gemTier || r.requiresTrimmedCape || (it.tier || 0) > 10) continue;
        if ((r.materials || []).some((x) => /_gem$/.test(x.itemId) || items[x.itemId] && items[x.itemId].slot)) continue;
        f[fam].push({ id, tier: it.tier || 0 });
      }
      byFam = f;
      memo.clear();
    }
    function projected(p, L) {
      const tier = TIER_LEVELS.reduce((t, lv, i) => L >= lv ? i : t, 0);
      const skills = { ...p.skills };
      for (const s of COMBAT) skills[s] = { ...skills[s] || {}, level: Math.max(skills[s] && skills[s].level || 1, Math.min(99, L)) };
      skills.slay = { ...skills.slay || {}, level: Math.max(skills.slay && skills.slay.level || 1, L) };
      skills.delve = { ...skills.delve || {}, level: Math.max(skills.delve && skills.delve.level || 1, L) };
      const bank = (p.bank || []).filter((b) => b && items[b.itemId] && !items[b.itemId].healHP && !items[b.itemId].ammoType);
      const sets = {};
      for (const fam of ["melee", "range", "magic"]) {
        const bestTier = {};
        const slotKey = (id) => items[id].slot + "|" + (items[id].ammoType || "") + "|" + (items[id].attackStyle || "");
        for (const x of byFam[fam]) if (x.tier <= tier) bestTier[slotKey(x.id)] = Math.max(bestTier[slotKey(x.id)] ?? -1, x.tier);
        const ids = byFam[fam].filter((x) => x.tier === bestTier[slotKey(x.id)]).map((x) => x.id);
        const score = (id) => ATK[fam].reduce((a, k) => a + (items[id][k] || 0), 0) * 3 + DEF.reduce((a, k) => a + (items[id][k] || 0), 0);
        const weapons = ids.filter((id) => items[id].slot === "mainhand" && items[id].attackStyle).sort((x, y) => score(y) - score(x));
        const cur = Object.values(p.equipmentLoadouts || {}).filter((lo) => lo && lo.mainhand && items[lo.mainhand] && ATK[fam].some((k) => (items[lo.mainhand][k] || 0) > 0) && ids.length);
        if (!weapons.length) continue;
        const w = items[weapons[0]];
        const set = { mainhand: weapons[0] };
        for (const slot of ["head", "cape", "neck", "body", "offhand", "hands", "belt", "ring1", "legs", "ring2", "special"]) {
          if (slot === "offhand" && w.twoHanded) continue;
          const c = ids.filter((id) => items[id].slot === slot || /^ring/.test(slot) && items[id].slot === "ring").sort((x, y) => score(y) - score(x));
          let pick = c[0] || null;
          if (!pick) {
            for (const lo of cur) if (lo[slot]) {
              pick = lo[slot];
              break;
            }
          }
          if (pick) set[slot] = pick;
        }
        const at = AMMO[w.attackStyle];
        if (at) {
          const am = ids.filter((id) => items[id].ammoType === at).sort((x, y) => score(y) - score(x));
          if (am[0]) {
            set.ammo = am[0];
            bank.push({ itemId: am[0], qty: 1e7 });
          }
        }
        sets[fam + "_1"] = set;
      }
      let food = null;
      for (const [id, it] of Object.entries(items)) if (it && it.healHP && (it.tier || 0) <= tier && it.type !== "potion" && (!food || it.healHP > items[food].healHP)) food = id;
      if (food) bank.push({ itemId: food, qty: 1e6 });
      return { ...p, skills, bank, equipmentLoadouts: sets, autoLoadouts: {}, disabledFoods: {}, spiritPoints: 1, maxSpirit: 0 };
    }
    function rates(p) {
      if (!byFam || !p || !p.skills) return null;
      const key = JSON.stringify([COMBAT.map((s) => Math.floor((p.skills[s] && p.skills[s].level || 1) / 5)), Math.floor((p.skills.slay && p.skills.slay.level || 1) / 5), Object.values(p.unlocks || {}).reduce((a, b) => a + Object.keys(b || {}).length, 0), combat.getKillFactor()]);
      if (memo.has(key)) return memo.get(key);
      const out = { bands: BANDS, rate: {} };
      BANDS.forEach((L, bi) => {
        const pp = projected(p, L);
        const slay = pp.skills.slay.level;
        const mobs = (encounters || []).filter((e) => e.isSlay !== false && (e.slayRequired || 1) <= slay).sort((a, b) => (a.slayRequired || 1) - (b.slayRequired || 1)).slice(-12);
        for (const e of mobs) for (const lid of Object.keys(pp.equipmentLoadouts)) for (const xpToggle of ["strength", "accuracy"]) {
          let f = null;
          try {
            f = combat.fight(pp, e.taskId, { loadoutId: lid, xpToggle, usePotions: true });
          } catch (er) {
            f = null;
          }
          if (!f || !f.safe || !isFinite(f.secPerKill) || !(f.secPerKill > 0)) continue;
          for (const [s, x] of Object.entries(f.xpPerKill)) {
            const r = x * 3600 / f.secPerKill;
            const arr = out.rate[s] || (out.rate[s] = BANDS.map(() => 0));
            if (r > arr[bi]) arr[bi] = r;
          }
        }
      });
      for (const arr of Object.values(out.rate)) for (let i = 1; i < arr.length; i++) if (arr[i] < arr[i - 1]) arr[i] = arr[i - 1];
      memo.set(key, out);
      if (memo.size > 4) memo.delete(memo.keys().next().value);
      return out;
    }
    return { setRecipes, rates, projected: (p, L) => byFam ? projected(p, L) : null, ready: () => !!byFam, BANDS };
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
      const COMBAT3 = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend"];
      function lampValue(itemId, it) {
        const combat = /combat/.test(itemId);
        let worst = Infinity;
        for (const [sk, r] of Object.entries(ctx.rates || {})) {
          if (!r || COMBAT3.includes(sk) !== combat || sk === "alms") continue;
          const xp2 = ctx.p.skills && ctx.p.skills[sk] && ctx.p.skills[sk].xp;
          if (xp2 >= (ctx.targetXp ? ctx.targetXp(sk) : 5e7)) continue;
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
      function gain(itemId, qty, firstChance = 1, source) {
        let v = qty * value(itemId);
        if (ctx.logHours && ctx.collected && source !== "-" && itemId && itemId !== "gold" && !ctx.collected(itemId, source) && items[itemId]) v += Math.min(1, firstChance) * (typeof ctx.logHours === "function" ? ctx.logHours(itemId, source) : ctx.logHours);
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

  // src/core/fortress.js
  var ROLES = { fish: ["fish", "cook", "health"], mine: ["mine", "smith", "melee"], forage: ["forage", "craft", "range"], invoke: ["invoke", "imbue", "magic"], farm: ["farm", "brew", "defense"] };
  var TIER_LEVELS2 = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  var LEDGERS = [800, 2850, 6050, 17e3, 31750, 53250, 85e3];
  var BANNERS = [20, 40, 60, 80, 100, 120, 140];
  var BAND_START = [1, 21, 41, 61, 81, 101, 121];
  var K = 600;
  var SHIELD_W = 1.5;
  var ROUND = 1.5;
  var FIRST = 120;
  var EVERY = 20;
  var STACK_CAP = 3;
  var section = (w) => w >= 1 ? Math.floor(w / 20) : 0;
  function waveHealth(w) {
    const s = section(w);
    const sec = Math.pow(1.55, Math.min(5, s)) * Math.pow(1.06, Math.max(0, s - 5));
    const g = w <= 100 ? Math.pow(1.039, w) : Math.pow(1.039, 100) * Math.pow(1.022, w - 100);
    return Math.round(32 * w * g * sec);
  }
  var waveAttack = (w) => Math.round(w * Math.pow(1.06, w));
  var waveDefense = (w) => Math.round(1.5 * w);
  var depositValue = (tier) => Math.round(2 * Math.pow(1.35, tier || 0));
  function rareChance(w, band, measured) {
    if (w < BAND_START[band]) return 0;
    return measured && measured[band] != null ? measured[band] : 0;
  }
  function createFortressModel({ skilling }) {
    const lvl = (p, s) => p.skills && p.skills[s] && p.skills[s].level || 1;
    const tierAt = (L) => TIER_LEVELS2.reduce((t, lv, i) => L >= lv ? i : t, 0);
    function member(p, role, cal, clone) {
      const [g, pr, stat] = ROLES[role];
      const tier = Math.min(tierAt(lvl(p, g)), tierAt(lvl(p, pr)));
      const req = TIER_LEVELS2[tier];
      const f = cal.actionFactor;
      const dg = skilling.durationFor(p, g, req) * f, dp = skilling.durationFor(p, pr, req) * f;
      const sg = Math.max(0.05, skilling.successChance(p, g, req)), sp = Math.max(0.05, skilling.successChance(p, pr, req));
      const walk = 0;
      void clone;
      const perItem = dg / sg + dp / sp;
      const items = (1 - walk) / perItem;
      const actions = (1 - walk) * (1 / sg + 1 / sp) / perItem;
      const okShare = 2 / (1 / sg + 1 / sp);
      return { role, stat, tier, points: items * depositValue(tier), actions, okShare };
    }
    function run2(p, role, cal) {
      if (!cal || !(cal.actionFactor > 0)) return null;
      const roles = Object.keys(ROLES);
      const team = roles.map((r) => member(p, r, cal, r !== role));
      const me = team.find((x) => x.role === role);
      const rate = { health: 0, melee: 0, range: 0, magic: 0, defense: 0 };
      for (const x of team) rate[x.stat] += x.points;
      const st = { health: 10, melee: 10, range: 10, magic: 10, defense: 10 };
      let hp = 10, t = 0, next = FIRST, w = 0, cleared = 0, xp = 0, mine = 0, reason = "time";
      const stack = [];
      const clears = [];
      const bonus = 1 + (skilling.xpBonus ? skilling.xpBonus(p, "fortify") : 0);
      const MAX_T = 4 * 3600;
      while (t < MAX_T) {
        for (const k of Object.keys(rate)) st[k] += rate[k] * ROUND;
        hp += rate.health * ROUND;
        mine += me.points * ROUND;
        xp += me.actions * ROUND * (1 + 0.36 * Math.max(1, w)) * (me.okShare + (1 - me.okShare) * 0.25);
        t += ROUND;
        if (t >= next) {
          if (stack.length >= STACK_CAP) {
            reason = "overrun";
            break;
          }
          w++;
          stack.push({ w, hp: waveHealth(w) });
          next += EVERY;
        }
        if (!stack.length) continue;
        const front = stack[0];
        front.hp -= (st.melee + st.range + st.magic) * (1 - waveDefense(front.w) / (waveDefense(front.w) + K));
        let dmg = 0;
        for (const x of stack) {
          const a = waveAttack(x.w) / 3;
          for (const lane of ["melee", "range", "magic"]) {
            const sh = st.defense * SHIELD_W + st[lane];
            dmg += a * (1 - sh / (sh + K));
          }
        }
        hp -= dmg;
        if (front.hp <= 0) {
          stack.shift();
          cleared = front.w;
          clears.push(front.w);
        }
        if (hp <= 0) {
          reason = "health";
          break;
        }
      }
      xp = (xp + cleared * cleared) * bonus;
      return {
        role,
        waves: cleared,
        seconds: t,
        xp,
        xpPerHour: xp / (t / 3600),
        deposits: mine,
        reason,
        clears,
        banners: BANNERS.filter((b) => cleared >= b).length,
        ledgers: LEDGERS.filter((l) => mine >= l).length,
        team
      };
    }
    function best(p, cal) {
      let top = null, dep = null;
      if (!cal || !(cal.actionFactor > 0)) return null;
      for (const r of Object.keys(ROLES)) {
        const x = run2(p, r, cal);
        if (!top || x.xpPerHour > top.xpPerHour) top = x;
        if (!dep || x.deposits > dep.deposits) dep = x;
      }
      return { xp: top, deposits: dep };
    }
    function logRuns(r, owned, measured) {
      const out = { runs: 0, blocked: 0, perBand: [] };
      for (let b = 0; b < BAND_START.length; b++) {
        const have = owned && owned.rares && owned.rares[b] || 0;
        const need = Math.max(0, 6 - have);
        if (!need) {
          out.perBand.push(0);
          continue;
        }
        let perRun = 0;
        for (const w of r.clears) perRun += rareChance(w, b, measured);
        if (!(perRun > 0)) {
          out.blocked += need;
          out.perBand.push(Infinity);
          continue;
        }
        let hits = 0;
        for (let i = have; i < 6; i++) hits += 6 / (6 - i);
        out.perBand.push(hits / perRun);
        out.runs = Math.max(out.runs, hits / perRun);
      }
      out.blocked += Math.max(0, BANNERS.length - Math.max(r.banners, owned && owned.banners || 0));
      return out;
    }
    return { run: run2, best, member, logRuns };
  }

  // src/core/model.js
  function createModel({ nodes, paths, encounters, mobTypes, quests, items, raidTrees, activitiesData, xpTable, raids }) {
    const geo2 = createGeo(nodes, paths);
    const tasks = createTaskModel(geo2, encounters, quests);
    const skilling = createSkillingModel({ items: items || {}, raidTrees: raidTrees || {}, nodesById: geo2.nodesById, activitiesData: activitiesData || null });
    const combat = createCombatModel({ items: items || {}, mobTypes: mobTypes || {}, encounters, skilling });
    const combatCurve = createCombatCurve({ items: items || {}, combat, encounters });
    const valuation = createValuation({ skilling, combat, encounters, xpTable, items, combatCurve });
    const economy = createEconomy({ items: items || {}, skilling });
    const raidModel = createRaidModel({ raids, combat, mobTypes: mobTypes || {} });
    return {
      ...geo2,
      valuation,
      combatCurve,
      economy,
      raids: raidModel,
      fortress: createFortressModel({ skilling }),
      raidTrees: raidTrees || {},
      xpTable: xpTable || null,
      ...tasks,
      skilling,
      combat,
      items: items || {},
      encounters: encounters || [],
      quests: quests || [],
      optimize: (start, slots, currentPick) => optimize(geo2.travel, start, slots, currentPick),
      routeCost: (start, slots, order, pick) => routeCost(geo2.travel, start, slots, order, pick)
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

  // src/sim/simulate.js
  var MAX = 5e7;
  var COMBAT2 = ["life", "spirit", "strike", "heft", "sight", "draw", "focus", "surge", "dodge", "defend", "slay"];
  var STYLE = { melee: ["strike", "heft"], range: ["sight", "draw"], magic: ["focus", "surge"] };
  var FAMILY_SKILL2 = { smith: "melee", craft: "range", imbue: "magic" };
  var TIER_LEVELS3 = [1, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99];
  var ALMS_PERKS = [10, 15, 20, 25, 35, 40, 45, 50, 55, 65, 70, 75, 80, 85, 95];
  async function simulate({ model: m, player, activitiesData: ad, recipes = {}, finishing = [], opts = {} }) {
    const seg = opts.segmentHours || 25;
    const maxHours = opts.maxHours || 3e5;
    const overhead = opts.overhead || 1.3;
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
    const qProgress = {};
    const questsLeft = () => (m.quests || []).filter((q) => !completed.has(q.id));
    const questOk = (q) => Object.entries(q.levelRequirements || {}).every(([s, l]) => (skills[s] ? skills[s].level : 1) >= l) && (q.questRequirements || []).every((id) => completed.has(id)) && (!q.totalLevelRequirement || Object.values(skills).reduce((a, x) => a + (x.level || 1), 0) >= q.totalLevelRequirement) && (!q.questCountRequirement || completed.size >= q.questCountRequirement) && !(q.unlockRequirements || []).length && !(q.steps || []).some((st) => st.type === "raid");
    let stepsLeft = questsLeft().reduce((a, q) => a + q.steps.length, 0);
    const byFam = { melee: [], range: [], magic: [] };
    for (const [id, r] of Object.entries(recipes)) {
      const it = m.items[id];
      const fam = FAMILY_SKILL2[r.skill];
      if (!it || !it.slot || !fam || it.gemTier || r.requiresTrimmedCape) continue;
      if ((r.materials || []).some((x) => /_gem$/.test(x.itemId))) continue;
      byFam[fam].push({ id, tier: it.tier || 0 });
    }
    const craftTier = (s) => {
      const L = skills[s].level || 1;
      let t2 = 0;
      for (let i = 0; i < TIER_LEVELS3.length; i++) if (L >= TIER_LEVELS3[i]) t2 = i;
      return t2;
    };
    let gearKey = null;
    const luckC = () => luckChance(opts.luckLever || 3, skills.luck ? skills.luck.level : 1);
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
        if (!["melee", "ranged", "magic", "defensive"].includes(r.style) || brew < (TIER_LEVELS3[r.tier] || 1)) continue;
        if (!act[r.style] || r.tier > act[r.style].tier) act[r.style] = { tier: r.tier, potionId: r.resultId };
      }
      p.activePotions = Object.fromEntries(Object.entries(act).map(([k, v]) => [k, [{ potionId: v.potionId }]]));
      p.combatPotionUse = { combat: true };
      const AMMO2 = { range: "arrow", crossbow: "arrow", magic: "missile", wand: "missile" };
      const ATK2 = { melee: ["stabAttack", "slashAttack", "crushAttack", "meleeStrength"], range: ["rangeAttack", "rangeStrength"], magic: ["magicAttack", "magicStrength"] };
      p.equipmentLoadouts = {};
      for (const fam of ["melee", "range", "magic"]) {
        const items = bank.map((b) => b.itemId).filter((id) => byFam[fam].some((x) => x.id === id));
        const score = (id) => ATK2[fam].reduce((a, k) => a + (m.items[id][k] || 0), 0) * 3 + ["stabDefense", "slashDefense", "crushDefense", "rangeDefense", "magicDefense"].reduce((a, k) => a + (m.items[id][k] || 0), 0);
        const weapons = items.filter((id) => m.items[id].slot === "mainhand" && m.items[id].attackStyle).sort((x, y) => score(y) - score(x));
        if (!weapons.length) continue;
        const w = m.items[weapons[0]];
        const set = { mainhand: weapons[0] };
        for (const slot of ["head", "cape", "neck", "body", "offhand", "hands", "belt", "ring1", "legs", "ring2", "special"]) {
          if (slot === "offhand" && w.twoHanded) continue;
          const c = items.filter((id) => m.items[id].slot === slot || /^ring/.test(slot) && m.items[id].slot === "ring").sort((x, y) => score(y) - score(x));
          if (c.length) set[slot] = c[0];
        }
        const ammoType = AMMO2[w.attackStyle];
        if (ammoType) {
          const am = items.filter((id) => m.items[id].ammoType === ammoType).sort((x, y) => score(y) - score(x));
          if (am.length) set.ammo = am[0];
        }
        p.equipmentLoadouts[fam + "_1"] = set;
      }
      return { tiers, potions: Object.fromEntries(Object.entries(act).map(([k, v]) => [k, v.tier])) };
    }
    function availableMobs() {
      const slayLv = skills.slay ? skills.slay.level : 1;
      return (m.encounters || []).filter((e) => e.isSlay !== false && (e.slayRequired || 1) <= slayLv).sort((a, b) => (a.slayRequired || 1) - (b.slayRequired || 1));
    }
    const cache = /* @__PURE__ */ new Map();
    const bucket = () => JSON.stringify([gearKey, ...COMBAT2.map((s) => Math.floor((skills[s] ? skills[s].level : 1) / 5))]);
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
        for (const [fam, tier] of Object.entries(g.tiers)) note("gear:" + fam + ":" + tier, `Craft tier ${tier} ${fam} gear (Smith/Craft/Imbue level ${TIER_LEVELS3[tier]})`);
        for (const [style, tier] of Object.entries(g.potions)) note("pot:" + style + ":" + tier, `Use tier ${tier} ${style} potions (Brew ${TIER_LEVELS3[tier]})`);
      }
      const tracks = {};
      for (const s of Object.keys(ad)) {
        if (done(s) || COMBAT2.includes(s)) continue;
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
      const fr = opts.fortifyXpPerHour || fortifyRateEstimate(p);
      if (skills.fortify && !done("fortify")) tracks.fortify = { kind: "fortify", xph: fr, hours: (MAX - skills.fortify.xp) / fr };
      const totalH = Object.values(tracks).reduce((a, x) => a + x.hours, 0);
      const almsLeft = MAX - (skills.alms.xp || 0);
      if (!totalH && almsLeft <= 0 && (!skills.luck || done("luck"))) break;
      const dt = Math.min(seg, Math.max(1, totalH || seg));
      let gold = 0;
      for (const [k, tr] of Object.entries(tracks)) {
        const h = totalH ? dt * tr.hours / totalH : 0;
        lastPhase.hours[k] = (lastPhase.hours[k] || 0) + h;
        if (tr.kind === "skill") {
          addXp(k, tr.xph * h);
          gold += tr.gph * h;
          if (skills.luck) addXp("luck", tr.xph * h * luckC() / (1 + luckC()));
        } else if (tr.kind === "delve" || tr.kind === "fortify") addXp(k, tr.xph * h);
        else if (tr.kind === "combat") {
          const parts = Object.values(styleTr).length ? Object.entries(styleTr) : [[null, { f: anyFight, hours: 1 }]];
          const sum = parts.reduce((a, [, x]) => a + x.hours, 0) || 1;
          for (const [, x] of parts) {
            if (!x.f) continue;
            const hh = h * x.hours / sum, kills = x.f.perH * hh;
            for (const [s, v] of Object.entries(x.f.xp)) addXp(s, v * kills);
            if (skills.luck) addXp("luck", Math.min(0.03, luckC()) * 0.5 * Object.values(x.f.xp).reduce((a2, b2) => a2 + b2, 0) * kills);
            gold += goldPerKill(x.f.enc) * kills;
          }
        }
      }
      {
        let budget = questStepsPerHour * dt;
        const active = questsLeft().filter(questOk).sort((a, b) => (qProgress[b.id] || 0) - (qProgress[a.id] || 0) || a.steps.length - b.steps.length).slice(0, 5);
        for (const q of active) {
          if (budget <= 0) break;
          const need = q.steps.length - (qProgress[q.id] || 0);
          const use = Math.min(need, budget / Math.max(1, active.length) * active.length);
          qProgress[q.id] = (qProgress[q.id] || 0) + Math.min(need, use);
          budget -= Math.min(need, use);
          if (qProgress[q.id] >= q.steps.length - 1e-9) {
            completed.add(q.id);
            for (const [sk, x] of Object.entries(q.rewards && q.rewards.xp || {})) addXp(sk, x);
            for (const it of q.rewards && q.rewards.items || []) if (it.itemId === "gold") gold += it.quantity || 0;
            if ((q.rewards && q.rewards.unlocks || []).length) note("qu:" + q.id, `Quest ${q.name} done \u2192 ${q.rewards.unlocks.join(", ")}`);
          }
        }
        stepsLeft = questsLeft().reduce((a, q) => a + q.steps.length - (qProgress[q.id] || 0), 0);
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
      const left = allSkills.filter((s) => !done(s) && s !== "luck" && s !== "alms");
      if (!left.length) {
        let hA = 0, hL = 0, s0 = "plunder";
        const aLeft = skills.alms ? Math.max(0, MAX - (skills.alms.xp || 0)) : 0;
        if (aLeft > 0) {
          const r = skillRate("plunder");
          if (r.gph > 0) hA = aLeft / (r.gph * (1 + m.skilling.xpBonus(p, "alms")));
          else hA = Infinity;
        }
        if (skills.luck && !done("luck")) {
          let best = 0;
          if (aLeft > 0) best = skillRate("plunder").xph;
          else for (const s of Object.keys(ad || {})) {
            const r = skillRate(s);
            if (r.xph > best) {
              best = r.xph;
              s0 = s;
            }
          }
          const lr = best * luckC() / (1 + luckC());
          hL = lr > 0 ? (MAX - (skills.luck.xp || 0)) / lr : Infinity;
        }
        const h = Math.max(hA, hL);
        if (isFinite(h) && h > 0) {
          lastPhase.hours[s0] = (lastPhase.hours[s0] || 0) + h;
          t += h;
          if (aLeft > 0) {
            addXp("alms", aLeft);
            note("99:alms", "alms 99 (Plunder for gold at the end)");
          }
          if (skills.luck && !done("luck")) {
            addXp("luck", MAX - (skills.luck.xp || 0));
            note("99:luck", "luck 99 (from lucky tasks at the end)");
          }
        }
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
