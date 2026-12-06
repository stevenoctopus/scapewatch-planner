// Task lane and Slay master.
//  - Lane: new rows (and rerolls) roll either 2 skilling + 1 slay option ("skills") or 2 slay + 1 skilling ("slay").
//    The lane whose rows are worth more is picked: expected best option of a row under each mix, drawn from the value
//    rates of the skilling and slay options you've actually been offered.
//  - Master: decides which tier of monsters slay options roll (Valthor feeble, Seraphine dire 30+, Draven savage 50+,
//    Morwenna fell 70+, Varyndra chaos 75+, Azrathel ancient 90+). The master whose monsters you can fight safely
//    and that give the most (XP weighted by how long each skill still has to go, per hour of fighting) is picked.

const MASTERS = [
  { id: 'tier1', name: 'Valthor', word: 'feeble', levelMin: 1 },
  { id: 'tier2', name: 'Seraphine', word: 'dire', levelMin: 30 },
  { id: 'tier3', name: 'Draven', word: 'savage', levelMin: 50 },
  { id: 'tier4', name: 'Morwenna', word: 'fell', levelMin: 70 },
  { id: 'tier6', name: 'Varyndra', word: 'chaos', levelMin: 75 },
  { id: 'tier5', name: 'Azrathel', word: 'ancient', levelMin: 90 },
];

function expectedBest(skill, slay, nSkill, nSlay, draws = 3000) {
  if (!skill.length && !slay.length) return null;
  let sum = 0;
  for (let i = 0; i < draws; i++) {
    let best = -Infinity;
    for (let j = 0; j < nSkill && skill.length; j++) best = Math.max(best, skill[(Math.random() * skill.length) | 0]);
    for (let j = 0; j < nSlay && slay.length; j++) best = Math.max(best, slay[(Math.random() * slay.length) | 0]);
    sum += best;
  }
  return sum / draws;
}

export function createSlayLane({ conn, cfg, planner, knowledge, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));

  function masterValues(m, p, ctx) {
    const slay = (p.skills.slay && p.skills.slay.level) || 1;
    const w = sk => (ctx.rates[sk] ? 1 / ctx.rates[sk] : 0);
    const out = [];
    for (const ms of MASTERS) {
      if (slay < ms.levelMin) continue;
      const vals = [];
      for (const e of m.encounters || []) {
        if (e.isSlay === false || e.taskId.split('_')[0] !== ms.word || (e.slayRequired || 1) > slay) continue;
        let f = null;
        try { f = m.combat.bestFight(p, e.taskId); } catch (er) { f = null; }
        if (!f || !f.safe || !(f.secPerKill > 0)) { vals.push(0); continue; }
        vals.push(Object.entries(f.xpPerKill).reduce((a, [sk, x]) => a + x * w(sk), 0) * 3600 / f.secPerKill);
      }
      if (!vals.length) continue;
      vals.sort((a, b) => b - a);
      // slay levers favour the better monsters, so the top half counts most
      const top = vals.slice(0, Math.max(1, Math.ceil(vals.length / 2)));
      out.push({ ...ms, value: top.reduce((a, b) => a + b, 0) / top.length, safe: vals.filter(v => v > 0).length, total: vals.length });
    }
    return out;
  }

  function suggest(m) {
    const p = S.player;
    const ctx = planner.valueContext(m);
    if (!p || !ctx) return null;
    const curLane = p.queueLane || 'skills', curMaster = p.queueMaster || 'tier1';
    // lane
    const sk = knowledge ? knowledge.optionRates('skill') : [], sl = knowledge ? knowledge.optionRates('slay') : [];
    let lane = curLane, laneNote = 'needs ~15 rows of each kind first (' + sk.length + ' skilling / ' + sl.length + ' slay options seen)';
    if (sk.length >= 15 && sl.length >= 15) {
      const eSkills = expectedBest(sk, sl, 2, 1), eSlay = expectedBest(sk, sl, 1, 2);
      const better = eSlay > eSkills ? 'slay' : 'skills';
      const gap = Math.abs(eSlay - eSkills) / Math.max(1e-6, Math.abs(eSkills));
      if (better !== curLane && gap > 0.03) lane = better;
      laneNote = 'best option of a row: 2 skilling + 1 slay → ' + eSkills.toFixed(3) + ', 1 skilling + 2 slay → ' + eSlay.toFixed(3) + ' h per task-hour';
    }
    // master
    const mv = masterValues(m, p, ctx);
    const cur = mv.find(x => x.id === curMaster);
    const best = mv.slice().sort((a, b) => b.value - a.value)[0];
    const master = best && (!cur || best.value > cur.value * 1.05) ? best.id : curMaster;
    return { lane, curLane, laneNote, master, curMaster, masters: mv };
  }

  async function apply(m) {
    const sg = suggest(m);
    if (!sg) return 0;
    let n = 0;
    if (sg.lane !== sg.curLane) { await pace(); status('Task lane → ' + sg.lane + '…'); conn.send('task_queue_set_lane', { lane: sg.lane }); S.player.queueLane = sg.lane; n++; }
    if (sg.master !== sg.curMaster) { await pace(); status('Slay master → ' + sg.master + '…'); conn.send('task_queue_set_master', { masterId: sg.master }); S.player.queueMaster = sg.master; n++; }
    return n;
  }

  return { suggest, apply };
}
