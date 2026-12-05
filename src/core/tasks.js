// Task-queue helpers: where an option takes place, stable identities, quest / treasure scroll matching.
// Task options look like { kind: 'skill'|'slay', task: {...} } exactly as the game sends them.

export function createTaskModel(geo, encounters, questsData) {
  const encById = {};
  for (const e of encounters || []) encById[e.taskId] = e;
  const quests = questsData || [];

  function nodeOfOption(opt) {
    if (!opt || !opt.task) return null;
    if (opt.kind === 'slay') { const e = encById[opt.task.taskId]; return (e && e.nodeId) || null; }
    return opt.task.nodeId || null;
  }

  /** Same identity the game uses for its queue signature. */
  function optKey(opt) {
    const t = (opt && opt.task) || {};
    return (opt && opt.kind) + ':' + (t.taskId || t.activityId || '') + ':' + (t.nodeId || '');
  }
  function slotSig(slot) { return ((slot && slot.options) || []).map(optKey).join(','); }

  /** Remaining quest steps (current and later) this option would satisfy — mirrors the game's tooltip logic. */
  function questStepsFor(opt, questState) {
    const out = [];
    if (!questState || !questState.active) return out;
    const node = nodeOfOption(opt);
    const bank = node ? geo.nearestBank(node) : null;
    const mobId = opt.kind === 'slay' ? opt.task.taskId : null;
    for (const qid in questState.active) {
      const q = quests.find(x => x.id === qid);
      if (!q) continue;
      const cur = questState.active[qid].currentStep || 0;
      for (let h = cur; h < q.steps.length; h++) {
        const m = q.steps[h];
        const visit = m.type === 'visit' && node && (m.nodeId === node || m.nodeId === bank);
        const kill = m.type === 'kill' && mobId && m.mobId === mobId;
        if (visit || kill) out.push({ questId: qid, questName: q.name || qid, step: h, total: q.steps.length, current: h === cur });
      }
    }
    return out;
  }

  /** Remaining (incomplete) treasure scroll steps this option would satisfy. */
  function scrollStepsFor(opt, scrolls) {
    const out = [];
    const node = nodeOfOption(opt);
    if (!node || !scrolls) return out;
    const bank = geo.nearestBank(node);
    for (const id in scrolls) {
      const sc = scrolls[id];
      const steps = (sc && sc.steps) || [];
      steps.forEach((st, h) => {
        if (!st.completed && (st.targetNodeId === node || st.targetNodeId === bank)) out.push({ scrollId: id, tier: sc.tier, step: h, total: steps.length });
      });
    }
    return out;
  }

  /** Ordered remaining steps of every active quest / treasure scroll. */
  function chainsFor(questState, scrolls, useQuests, useScrolls) {
    const out = [];
    if (useQuests && questState && questState.active) {
      for (const qid in questState.active) {
        const q = quests.find(x => x.id === qid);
        if (!q) continue;
        const cur = questState.active[qid].currentStep || 0;
        const steps = [];
        for (let h = cur; h < q.steps.length; h++) steps.push(h);
        if (steps.length) out.push({ kind: 'quest', id: qid, label: q.name || qid, total: q.steps.length, steps });
      }
    }
    if (useScrolls && scrolls) {
      for (const id in scrolls) {
        const sc = scrolls[id];
        const steps = [];
        ((sc && sc.steps) || []).forEach((st, h) => { if (!st.completed) steps.push(h); });
        if (steps.length) out.push({ kind: 'scroll', id, label: 'T' + (sc.tier || 0) + ' Treasure Scroll', total: (sc.steps || []).length, steps });
      }
    }
    return out;
  }

  return { encById, nodeOfOption, optKey, slotSig, questStepsFor, scrollStepsFor, chainsFor };
}
