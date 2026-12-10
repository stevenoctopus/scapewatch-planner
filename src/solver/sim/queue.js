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
//   A reroll keeps the picked option and rolls the others again in the lane's kind, for the lane's price in credits;
//   the row keeps its size. Credits are earned by finished tasks (play.js runTask; rule queue.credits).
//   The row a death adds holds skilling tasks only, none of them Lucky (death.cost).
//   The daily tools (queue.dailyTools) work on the picked task of a queued row, each once a day of the game's clock
//   (a new one at 00:00 UTC), one tool a task: the Lucky Stamp makes a task that is not Lucky Lucky, the Bounty Seal
//   doubles its quantity, the Master's Writ puts a chosen skilling task in its place: an activity at the account's
//   level, at a discovered place that has it, sized by a quantity lever chosen for the writ alone (queue.writ).
//   While an active quest waits for a visit the roll can serve, a skilling option is a Quests task at the share the
//   Task Weights window shows: the Quests lever's weight among the rollable skills', plus the points of the Questing
//   Sextants and telescopes, 100% at most. What the server then rolls is not published (queue.questShare): the plan
//   takes the shown share as the chance and every task the account can do at such a step's nodes as alike.
//   The rows (queue.rows): the queue holds rowCount() rows, top first. When the task being done ends, the top row's
//   picked task is next and a freshly rolled row enters just above the NEW TASKS bar, which sits at the bottom until
//   the Surveyor's Mark lets it be set; rows below the bar stay where they are. Rows can be dragged, an option picked
//   in any row. The lane toggle and the master steer only the rows rolled after they are set; a death puts the
//   toggle back on Skilling and adds the death's row.
//   A queue under way: the server's login message holds the task being done and the rows as the game keeps them
//   (taskQueue: [{ options: [{ kind: 'skill' | 'slay', task }], selectedIndex }]); taskFrom and rowsFrom turn them
//   into this queue's tasks and rows, and take() starts the queue from them.
// Not here: skips and what a death costs (play.js), and which row, option, lane and bar to choose (whoever plays).
import { registered } from '../rules/register.js';

/**
 * A task as the server sends it, as this queue holds tasks: an option of a row ({ kind: 'skill' | 'slay', task }) or
 * a task by itself (the one being done). A task partly done is what is left of it, with `done` what is done.
 */
export function taskFrom(option) {
  const t = option.task || option, slay = option.task ? option.kind === 'slay' : t.taskId !== undefined && t.activityId === undefined;
  const done = (slay ? t.killCount : t.progress) || 0, whole = slay ? t.killTarget : t.quantity;
  const out = slay ? { kind: 'slay', taskId: t.taskId, master: t.tierId, quantity: whole - done, lucky: !!t.lucky }
    : { kind: 'skilling', skill: t.skill, activity: t.skill + '/' + t.activityId, node: t.nodeId, quantity: whole - done, lucky: !!t.lucky };
  for (const mark of ['stamped', 'bounty', 'written']) if (t[mark]) out[mark] = true;
  if (done) out.done = done;
  return out;
}

/** The rows of a queue as the server sends them (taskQueue), as this queue holds rows: [{ options, picked }]. */
export function rowsFrom(taskQueue) {
  return (taskQueue || []).filter(r => r && r.options).map(r => ({ options: r.options.map(taskFrom), picked: r.selectedIndex || 0 }));
}

/**
 * G: the game's Constants. activities: Map 'skill/activity' → { skill, id, level, kind, nodes } (entries/world.js).
 * encounters: mobs.json's. slayTiers: the game's masters' table (rules/gameRules.js). rollable: the rollable skills.
 * level(skill), totalLevel(), owns(itemId): the account. luckyChance(skill, slay): the Lucky chance of one rolled
 * task (the game's own _calcLuckChance). weights(): the lever settings { skills, activities, nodes }.
 * almanacMult(skill): the game's _activityLeverMult. uniform(): numbers in [0, 1). purse: who holds the reroll
 * credits, as { credits } (the simulation; by default the queue's own). questSteps(): the visit steps the roll can
 * serve, [{ quest, nodes: [node ids] }] (quests.js viableSteps). questBonus(): the Quests points of the account's
 * tools as a fraction (the game's _getQuestSextantBonus). now(): the game's clock in ms since 00:00 UTC of some day.
 * discovered(node): whether the place is discovered. daily: who holds the day each tool was last used, as the game's
 * client does ({ luckyStampDay, bountySealDay, mastersWritDay }).
 */
export function newQueue({ G, activities, encounters, slayTiers, rollable, level, totalLevel, owns, luckyChance, weights, almanacMult, uniform, purse = { credits: G.STARTING_REROLL_CREDITS }, questSteps = () => [], questBonus = () => 0, now = () => 0, discovered = () => true, daily = {} }) {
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
  const sizeRange = (key, written) => {
    const mob = key.startsWith('mob:'), act = mob ? null : activities.get(key);
    const hundreds = Math.floor(totalLevel() / G.QUANTITY_MILESTONE_INTERVAL);
    const base = mob ? G.DEFAULT_SLAY_QUANTITY + hundreds * G.QUANTITY_BONUS_SLAY
      : act.kind === 'gathering' ? G.DEFAULT_GATHER_QUANTITY + hundreds * G.QUANTITY_BONUS_GATHER : G.DEFAULT_PROCESS_QUANTITY + hundreds * G.QUANTITY_BONUS_PROCESS;
    const lever = written !== undefined ? written : mob ? leverOf('slay', key.slice(4)).quantity : leverOf(act.skill, act.id).quantity;
    return G.quantityRange(G.adjustedBaseQuantity(base, lever || 0));
  };
  const size = (key, written) => { const r = sizeRange(key, written); return r.min + Math.floor(uniform() * (r.max - r.min + 1)); };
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
  // the daily tools: the unlock that gives each, and where the day of its last use is kept
  const TOOLS = { stamp: { item: 'lucky_stamp', name: 'Lucky Stamp', day: 'luckyStampDay' }, seal: { item: 'bounty_seal', name: 'Bounty Seal', day: 'bountySealDay' },
    writ: { item: 'masters_writ', name: 'Master\'s Writ', day: 'mastersWritDay' } };
  const today = () => G.luckyStampDay(now());
  const ready = tool => owns(TOOLS[tool].item) && daily[TOOLS[tool].day] !== today();
  const hasTool = task => !!(task.stamped || task.bounty || task.written);
  /** The picked task of a row, once `tool` may be used on it; throws when it may not. */
  const toolTask = (tool, row) => {
    const t = TOOLS[tool], task = row.options[row.picked];
    if (!owns(t.item)) throw new Error('queue: the ' + t.name + ' is not owned');
    if (daily[t.day] === today()) throw new Error('queue: today\'s ' + t.name + ' is used; a new one comes at 00:00 UTC');
    if (hasTool(task)) throw new Error('queue: one daily tool per task');
    return task;
  };
  const used = tool => { daily[TOOLS[tool].day] = today(); };
  const minInsert = registered('queue.rows').value.minInsert;
  let barAt = null; // where the NEW TASKS bar was set (null: never moved)
  const rowAt = i => { const r = queue.rows[i]; if (!r) throw new Error('queue: no row ' + i); return r; };
  const queue = {
    get credits() { return purse.credits; },
    set credits(n) { purse.credits = n; },
    rowCount() {
      const byLevel = Math.floor(Math.min(totalLevel(), G.TASK_QUEUE_LEVEL_CAP) / G.TASK_QUEUE_LEVEL_STEP);
      return Math.min(G.TASK_QUEUE_SLOTS, G.TASK_QUEUE_BASE_SLOTS + byLevel + (owns('auditors_docket') ? 1 : 0));
    },
    sizeRange, rollSkilling, rollSlay,
    rows: [], // the queued rows, top first: { options, picked }
    lane: 'skills', // the lane toggle: 'skills' or 'slay'
    master: slayTiers[0].id, // the slay master whose mobs the queue rolls
    /** How many rows sit above the NEW TASKS bar: new rows enter there. The bottom without the Surveyor's Mark. */
    get bar() {
      const n = queue.rows.length;
      return owns('surveyors_mark') && barAt !== null ? Math.min(Math.max(minInsert, barAt), n) : n;
    },
    /** Set the NEW TASKS bar under `above` rows (the Surveyor's Mark). */
    setBar(above) {
      if (!owns('surveyors_mark')) throw new Error("queue: the Surveyor's Mark is not owned");
      const n = queue.rows.length;
      if (!Number.isInteger(above) || above < minInsert || above > n) throw new Error('queue: the bar sits between row ' + minInsert + ' and row ' + n);
      barAt = above;
    },
    /** Flip the lane toggle: rows rolled from now on are of this lane. */
    setLane(lane) {
      if (lane !== 'skills' && lane !== 'slay') throw new Error('queue: no lane ' + lane);
      queue.lane = lane;
    },
    /** Choose the slay master: one the Slay level reaches. */
    setMaster(master) {
      pool(master);
      queue.master = master;
    },
    /**
     * Start from a queue under way: its rows ([{ options, picked }], top first), the lane toggle, the master and
     * how many rows sit above the NEW TASKS bar. Throws on what the game could not hold: more rows than the
     * account has, a task that is no activity at its node or no slay mob, a pick outside its row.
     */
    take({ rows, lane, master, bar } = {}) {
      if (lane !== undefined) queue.setLane(lane);
      if (master !== undefined) queue.setMaster(master);
      if (rows.length > queue.rowCount()) throw new Error('queue: ' + rows.length + ' rows, the account has ' + queue.rowCount());
      rows.forEach((r, i) => {
        if (!Number.isInteger(r.picked) || r.picked < 0 || r.picked >= r.options.length) throw new Error('queue: row ' + i + ' has no option ' + r.picked);
        for (const o of r.options) {
          if (o.kind === 'slay') { if (!encounters.some(e => e.isSlay && e.taskId === o.taskId)) throw new Error('queue: no mob ' + o.taskId); continue; }
          const a = activities.get(o.activity);
          if (!a) throw new Error('queue: no activity ' + o.activity);
          if (!a.nodes.includes(o.node)) throw new Error('queue: ' + o.activity + ' is not at ' + o.node);
        }
      });
      queue.rows = rows.map(r => ({ options: r.options.map(o => ({ ...o })), picked: r.picked }));
      if (bar !== undefined && bar !== null) barAt = bar;
    },
    /** Roll rows until the queue is full; each enters just above the bar (queue.rowGain). Returns how many came. */
    fill() {
      let came = 0;
      while (queue.rows.length < queue.rowCount()) { queue.rows.splice(queue.bar, 0, queue.newRow(queue.lane, queue.master)); came++; }
      return came;
    },
    /** Pick option `option` of row `row` (indexes from the top, from the left). */
    pick(row, option) {
      const r = rowAt(row);
      if (!Number.isInteger(option) || option < 0 || option >= r.options.length) throw new Error('queue: row ' + row + ' has no option ' + option);
      r.picked = option;
    },
    /** Drag row `from` to place `to`. */
    move(from, to) {
      const r = rowAt(from);
      rowAt(to);
      queue.rows.splice(from, 1);
      queue.rows.splice(to, 0, r);
    },
    /**
     * The task being done has ended (finished, skipped, or died on: `death`): the top row's picked task is next
     * and is returned; the rows above the bar move up and a new row enters just above the bar. After a death the
     * toggle is back on Skilling and the new row is the death's.
     */
    advance({ death = false } = {}) {
      const top = rowAt(0), at = queue.bar - 1;
      queue.rows.shift();
      if (death) queue.lane = 'skills';
      queue.rows.splice(at, 0, death ? queue.deathRow() : queue.newRow(queue.lane, queue.master));
      return top.options[top.picked];
    },
    /** The chance of each skilling task an option can be: Map 'skill/activity@node' → probability. */
    skillingOdds() {
      const st = stages(), odds = new Map(), tasks = questTasks(), share = questShareOf(st, tasks);
      for (const [s, ps] of st.skills) for (const [x, pa] of st.acts(s)) for (const [n, pn] of st.nodes(x)) odds.set(x.key + '@' + n, (1 - share) * ps * pa * pn);
      for (const t of tasks) odds.set(t.key + '@' + t.node, (odds.get(t.key + '@' + t.node) || 0) + share / tasks.length);
      return odds;
    },
    /**
     * The weights a skilling roll goes by, levers and almanacs in: { skills: [[skill, weight]] for every rollable
     * skill with activities, positions: { skill: its lever's position }, activities: Map skill → [{ key, level,
     * weight, position, mult }] for every activity of it (the weight lever's position and how many times a pip of
     * it counts: the almanac) }, whatever the account's levels (the roll itself takes only the activities at the
     * skill's level: stages()).
     */
    rollWeights() {
      const w = weights(), skills = rollable.filter(skill => (bySkill.get(skill) || []).length);
      const lever = (skill, x) => { const position = leverOf(skill, x.a.id).weight || 0, mult = almanacMult(skill); return { key: x.key, level: x.a.level, weight: G.effectiveWeight(position * mult), position, mult }; };
      return { skills: skills.map(skill => [skill, G.effectiveWeight((w.skills && w.skills[skill]) || 0)]),
        positions: Object.fromEntries(skills.map(skill => [skill, (w.skills && w.skills[skill]) || 0])),
        activities: new Map(skills.map(skill => [skill, bySkill.get(skill).map(x => lever(skill, x))])) };
    },
    /** The weights a slay roll of `master` goes by: [{ taskId, level (the Slay level the mob asks), weight, position, mult }] for every mob of the master, whatever the account's level. */
    mobWeights(master) {
      const tier = slayTiers.find(t => t.id === master);
      if (!tier) throw new Error('queue: no slay master ' + master);
      const chaos = tier.prefix === 'Chaos', prefix = tier.prefix.toLowerCase() + '_';
      return encounters.filter(e => e.isSlay && (chaos || e.taskId.startsWith(prefix)))
        .map(e => { const position = leverOf('slay', e.taskId).weight || 0, mult = chaos ? G.CHAOS_LEVER_MULT : 1; return { taskId: e.taskId, level: e.slayRequired || 1, weight: G.effectiveWeight(position * mult), position, mult }; });
    },
    /** Where a task of activity `key` is rolled: Map node → probability, by the node levers (an activity not reached yet too). */
    nodeOdds(key) {
      const a = activities.get(key);
      if (!a) throw new Error('queue: no activity ' + key);
      return new Map(stages().nodes({ a }));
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
    /** The row a death adds: skilling tasks only, none of them Lucky (a new row like any other for the Fourth Option). */
    deathRow() {
      const options = [];
      for (let i = 0; i < G.QUEUE_OPTIONS_PER_SLOT; i++) options.push({ ...rollSkilling(), lucky: false });
      if (owns('fourth_option') && uniform() < G.FOURTH_OPTION_CHANCE) options.push({ ...rollSkilling(), lucky: false });
      return { options, picked: 0 };
    },
    /** What a reroll costs in credits on `lane`. */
    rerollCost(lane) { return lane === 'slay' ? G.SLAY_REROLL_COST : G.REROLL_COST; },
    /** Keep the row's picked option and roll its others again, of the lane's kind. */
    reroll(row, lane, master) {
      const cost = queue.rerollCost(lane), mine = lane === 'slay' ? 'slay' : 'skilling';
      if (queue.credits < cost) throw new Error('queue: a reroll costs ' + cost + ' credits, ' + queue.credits + ' held');
      queue.credits -= cost;
      const options = [row.options[row.picked]];
      while (options.length < row.options.length) options.push(roll(mine, master));
      row.options = options;
      row.picked = 0;
      return row;
    },
    /** The chance that a new row has one more option of its lane's kind (the Fourth Option, where it is owned). */
    get extraOption() { return owns('fourth_option') ? G.FOURTH_OPTION_CHANCE : 0; },
    /** The daily tools the account owns, of 'stamp', 'seal' and 'writ'. */
    toolsOwned() { return Object.keys(TOOLS).filter(tool => owns(TOOLS[tool].item)); },
    /** The daily tools ready now: owned and not used today. */
    toolsReady() { return Object.keys(TOOLS).filter(ready); },
    /** The daily tools the row's picked task can take now, of 'stamp', 'seal' and 'writ'. */
    tools(row) {
      const task = row.options[row.picked];
      if (hasTool(task)) return [];
      return ['stamp', 'seal', 'writ'].filter(tool => ready(tool) && !(tool === 'stamp' && task.lucky));
    },
    /** The Lucky Stamp: the row's picked task becomes Lucky. */
    stamp(row) {
      const task = toolTask('stamp', row);
      if (task.lucky) throw new Error('queue: the task is already Lucky');
      task.lucky = true; task.stamped = true;
      used('stamp');
      return row;
    },
    /** The Bounty Seal: the row's picked task is doubled, its quantity or its kills. */
    seal(row) {
      const task = toolTask('seal', row);
      task.quantity *= G.BOUNTY_SEAL_MULT; task.bounty = true;
      used('seal');
      return row;
    },
    /** What the Master's Writ can write now: [{ skill, activity, nodes }], the discovered places of each activity at the account's level. */
    writable() {
      const out = [];
      for (const skill of rollable) for (const x of bySkill.get(skill) || []) {
        if (x.a.level <= level(skill)) out.push({ skill, activity: x.key, nodes: x.a.nodes.filter(n => discovered(n)) });
      }
      return out;
    },
    /**
     * The Master's Writ: the row's picked task is replaced by `activity` at `node`, sized by the quantity lever
     * given (the highest unless lowered), which is the writ's own and costs nothing.
     */
    write(row, { activity, node, lever = G.LEVER_MAX }) {
      toolTask('writ', row);
      const a = activities.get(activity);
      if (!a || !rollable.includes(a.skill)) throw new Error('queue: no activity ' + activity + ' to write');
      if (a.level > level(a.skill)) throw new Error('queue: ' + activity + ' needs ' + a.skill + ' level ' + a.level);
      if (!a.nodes.includes(node)) throw new Error('queue: ' + activity + ' is not at ' + node);
      if (!discovered(node)) throw new Error('queue: ' + node + ' is not discovered');
      const low = a.kind === 'processing' ? G.PROCESSING_LEVER_MIN : G.LEVER_MIN;
      if (!Number.isInteger(lever) || lever < low || lever > G.LEVER_MAX) throw new Error('queue: the writ\'s quantity lever moves between ' + low + ' and ' + G.LEVER_MAX);
      row.options[row.picked] = { kind: 'skilling', skill: a.skill, activity, node, quantity: size(activity, lever), lucky: false, written: true };
      used('writ');
      return row;
    },
  };
  return queue;
}
