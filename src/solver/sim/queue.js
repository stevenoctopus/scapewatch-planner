// The task queue in the simulator: what the game rolls into a row, what a reroll does, and the credits.
//
// Rules (the game's Constants; Atlas systems/task-roll, task-quantity, task-queue, reroll-credits; register.js):
//   A row holds QUEUE_OPTIONS_PER_SLOT options: two of the kind the lane toggle is on and one of the other kind, the
//   odd one first. With the Fourth Option a new row has a FOURTH_OPTION_CHANCE of one more of the lane's kind.
//   A skilling option is rolled in stages, each by weight effectiveWeight(lever) = 10 x 1.25^lever (queue.rollOdds):
//   a rollable skill, an activity of it at the skill's level (an almanac multiplies its lever), a node that offers
//   the activity. A slay option is a mob of the chosen master's tier that the account may fight (the Chaos master:
//   every mob, each lever pip counted CHAOS_LEVER_MULT times).
//   The size is a whole number between half and one and a half of the adjusted base: the kind's default, plus its
//   bonus per QUANTITY_MILESTONE_INTERVAL total levels, plus 10 per pip of the quantity lever (queue.quantityRoll:
//   uniform). Every option rolls Lucky on its own (lucky.perOption).
//   A reroll keeps the picked option and rolls two new ones of the lane's kind, for the lane's price in credits.
//   Credits are earned by finished tasks (play.js runTask; rule queue.credits).
//   While an active quest waits for a visit the roll can serve, a skilling option is a Quests task at the share the
//   Task Weights window shows: the Quests lever's weight among the rollable skills', plus the points of the Questing
//   Sextants and telescopes, 100% at most. What the server then rolls is not published (queue.questShare): the plan
//   takes the shown share as the chance and every task the account can do at such a step's nodes as alike.
// Not here yet: the daily tools, skips, the NEW TASKS bar.

/**
 * G: the game's Constants. activities: Map 'skill/activity' → { skill, id, level, kind, nodes } (entries/world.js).
 * encounters: mobs.json's. slayTiers: the game's masters' table (rules/gameRules.js). rollable: the rollable skills.
 * level(skill), totalLevel(), owns(itemId): the account. luckyChance(skill, slay): the Lucky chance of one rolled
 * task (the game's own _calcLuckChance). weights(): the lever settings { skills, activities, nodes }.
 * almanacMult(skill): the game's _activityLeverMult. uniform(): numbers in [0, 1). purse: who holds the reroll
 * credits, as { credits } (the simulation; by default the queue's own). questSteps(): the visit steps the roll can
 * serve, [{ quest, nodes: [node ids] }] (quests.js viableSteps). questBonus(): the Quests points of the account's
 * tools as a fraction (the game's _getQuestSextantBonus).
 */
export function newQueue({ G, activities, encounters, slayTiers, rollable, level, totalLevel, owns, luckyChance, weights, almanacMult, uniform, purse = { credits: G.STARTING_REROLL_CREDITS }, questSteps = () => [], questBonus = () => 0 }) {
  const bySkill = new Map();
  for (const [key, a] of activities) (bySkill.get(a.skill) || bySkill.set(a.skill, []).get(a.skill)).push({ key, a });
  const leverOf = (skill, id) => { const w = weights().activities; return (w && w[skill] && w[skill][id]) || {}; };
  const weigh = (list, lever) => {
    const ws = list.map(x => G.effectiveWeight(lever(x))), total = ws.reduce((t, w) => t + w, 0);
    return list.map((x, i) => [x, ws[i] / total]);
  };
  /** One of `shares` ([[x, probability]]); no draw when there is only one. */
  const pick = shares => {
    if (shares.length === 1) return shares[0][0];
    let at = uniform();
    for (const [x, p] of shares) { at -= p; if (at < 0) return x; }
    return shares[shares.length - 1][0];
  };
  const stages = () => {
    const w = weights();
    const open = rollable.map(skill => ({ skill, acts: (bySkill.get(skill) || []).filter(x => x.a.level <= level(skill)) })).filter(s => s.acts.length);
    return {
      weight: open.reduce((t, s) => t + G.effectiveWeight((w.skills && w.skills[s.skill]) || 0), 0), // of all the skills on offer
      skills: weigh(open, s => (w.skills && w.skills[s.skill]) || 0),
      acts: s => weigh(s.acts, x => (leverOf(s.skill, x.a.id).weight || 0) * almanacMult(s.skill)),
      nodes: x => weigh(x.a.nodes, n => (w.nodes && w.nodes[x.a.skill] && w.nodes[x.a.skill][n]) || 0),
    };
  };
  const pool = master => {
    const tier = slayTiers.find(t => t.id === master);
    if (!tier) throw new Error('queue: no slay master ' + master);
    if (level('slay') < tier.levelMin) throw new Error('queue: master ' + master + ' needs Slay ' + tier.levelMin);
    const chaos = tier.prefix === 'Chaos', prefix = tier.prefix.toLowerCase() + '_';
    const mobs = encounters.filter(e => e.isSlay && (chaos || e.taskId.startsWith(prefix)) && (e.slayRequired || 1) <= level('slay')
      && !G.encounterRequirementFailure(e, Object.fromEntries(Object.keys(e.skillRequired || {}).map(s => [s, level(s)])), totalLevel()));
    return weigh(mobs, e => (leverOf('slay', e.taskId).weight || 0) * (chaos ? G.CHAOS_LEVER_MULT : 1));
  };
  const sizeRange = key => {
    const mob = key.startsWith('mob:'), act = mob ? null : activities.get(key);
    const hundreds = Math.floor(totalLevel() / G.QUANTITY_MILESTONE_INTERVAL);
    const base = mob ? G.DEFAULT_SLAY_QUANTITY + hundreds * G.QUANTITY_BONUS_SLAY
      : act.kind === 'gathering' ? G.DEFAULT_GATHER_QUANTITY + hundreds * G.QUANTITY_BONUS_GATHER : G.DEFAULT_PROCESS_QUANTITY + hundreds * G.QUANTITY_BONUS_PROCESS;
    const lever = mob ? leverOf('slay', key.slice(4)).quantity : leverOf(act.skill, act.id).quantity;
    return G.quantityRange(G.adjustedBaseQuantity(base, lever || 0));
  };
  const size = key => { const r = sizeRange(key); return r.min + Math.floor(uniform() * (r.max - r.min + 1)); };
  const isLucky = chance => chance > 0 && uniform() < chance;
  // the tasks a Quests roll can be: what the account can do at the nodes of the steps on offer
  const questTasks = () => {
    const out = [];
    for (const step of questSteps()) for (const node of step.nodes) for (const [key, a] of activities) {
      if (a.nodes.includes(node) && rollable.includes(a.skill) && a.level <= level(a.skill)) out.push({ quest: step.quest, key, a, node });
    }
    return out;
  };
  const questShareOf = (st, tasks) => {
    if (!tasks.length) return 0;
    const w = weights(), mine = G.effectiveWeight((w.skills && w.skills.quests) || 0);
    return Math.min(1, mine / (st.weight + mine) + questBonus());
  };
  const rollSkilling = () => {
    const st = stages(), tasks = questTasks(), share = questShareOf(st, tasks);
    if (share > 0 && uniform() < share) {
      const t = tasks.length === 1 ? tasks[0] : tasks[Math.min(tasks.length - 1, Math.floor(uniform() * tasks.length))];
      return { kind: 'skilling', skill: t.a.skill, activity: t.key, node: t.node, quantity: size(t.key), lucky: isLucky(luckyChance(t.a.skill, false)), quest: t.quest };
    }
    const s = pick(st.skills), x = pick(st.acts(s)), node = pick(st.nodes(x));
    return { kind: 'skilling', skill: s.skill, activity: x.key, node, quantity: size(x.key), lucky: isLucky(luckyChance(s.skill, false)) };
  };
  const rollSlay = master => {
    const e = pick(pool(master));
    return { kind: 'slay', taskId: e.taskId, master, quantity: size('mob:' + e.taskId), lucky: isLucky(luckyChance(null, true)) };
  };
  const roll = (kind, master) => (kind === 'slay' ? rollSlay(master) : rollSkilling());
  const queue = {
    get credits() { return purse.credits; },
    set credits(n) { purse.credits = n; },
    rowCount() {
      const byLevel = Math.floor(Math.min(totalLevel(), G.TASK_QUEUE_LEVEL_CAP) / G.TASK_QUEUE_LEVEL_STEP);
      return Math.min(G.TASK_QUEUE_SLOTS, G.TASK_QUEUE_BASE_SLOTS + byLevel + (owns('auditors_docket') ? 1 : 0));
    },
    sizeRange, rollSkilling, rollSlay,
    /** The chance of each skilling task an option can be: Map 'skill/activity@node' → probability. */
    skillingOdds() {
      const st = stages(), odds = new Map(), tasks = questTasks(), share = questShareOf(st, tasks);
      for (const [s, ps] of st.skills) for (const [x, pa] of st.acts(s)) for (const [n, pn] of st.nodes(x)) odds.set(x.key + '@' + n, (1 - share) * ps * pa * pn);
      for (const t of tasks) odds.set(t.key + '@' + t.node, (odds.get(t.key + '@' + t.node) || 0) + share / tasks.length);
      return odds;
    },
    /** The chance that a skilling option is a Quests task now. */
    questShare() { return questShareOf(stages(), questTasks()); },
    /** The chance of each mob a slay option of this master can be: Map taskId → probability. */
    slayOdds(master) { return new Map(pool(master).map(([e, p]) => [e.taskId, p])); },
    /** A freshly rolled row on `lane` ('skills' or 'slay'): { options, picked }. */
    newRow(lane, master) {
      const mine = lane === 'slay' ? 'slay' : 'skilling', other = lane === 'slay' ? 'skilling' : 'slay';
      const options = [roll(other, master)];
      for (let i = 1; i < G.QUEUE_OPTIONS_PER_SLOT; i++) options.push(roll(mine, master));
      if (owns('fourth_option') && uniform() < G.FOURTH_OPTION_CHANCE) options.push(roll(mine, master));
      return { options, picked: 0 };
    },
    /** Keep the row's picked option and roll two new ones of the lane's kind. */
    reroll(row, lane, master) {
      const cost = lane === 'slay' ? G.SLAY_REROLL_COST : G.REROLL_COST, mine = lane === 'slay' ? 'slay' : 'skilling';
      if (queue.credits < cost) throw new Error('queue: a reroll costs ' + cost + ' credits, ' + queue.credits + ' held');
      queue.credits -= cost;
      row.options = [row.options[row.picked], roll(mine, master), roll(mine, master)];
      row.picked = 0;
      return row;
    },
  };
  return queue;
}
