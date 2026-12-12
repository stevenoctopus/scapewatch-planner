// The lower bound's model of the game: the relaxed economy (economy.js) built from the log's entries and the
// best-ever figures.
//
// Columns are counted in ACTIONS, not hours: one cooldown of a skilling activity, or one clear of a slay mob (the
// kill plus its respawn). Each costs the shortest time the game allows for it, and makes the most the game can ever
// give for it (best.js). Counting actions keeps every limit honest at once: XP, items, rolls and finished tasks are
// all "at most so much per action", whatever account does the action.
//
//   do:<skill>/<activity>      a normal action           lucky:<skill>/<activity>   a cooldown of a Lucky task
//   kill:<mob>                 a clear on a slay task     luckykill:<mob>            the same on a Lucky slay task
//                              (the kill, a corrupted re-kill when it happens, and the wait for the respawn)
//   fight                      an hour of hitting a mob, on a task or off it, at the top damage rate
//   train:<skill>              a point of damage paid out as XP with that attack skill chosen (no time; a plan: of the damage dealt in the skill's style, `style:<family>`)
//   run:<raid>                 one run of a tiered dungeon (the waits between its waves)
//   run:<raid>@<waves>         one run of an endless raid that lasts until that wave arrives
//                              (run:<raid> for an endless raid too: one run at an account's own figures, a plan)
//   more:<raid>                one more wave of such a run, past the wave from which every wave is the same
//   open:t<tier>               a finished treasure scroll opened as its chest (no time: see below)
//   panel                      one Barter panel rolled and used up (no time: paid for with the credits tasks pay)
//   idle                       an hour of nothing (so that what accrues with time, like the daily stamp, costs time)
// Every column that takes time also makes what can go on beside it: Vigor XP from walking at top speed, and the
// Spirit XP of fights off a slay task (see below).
//
// What holds the Lucky columns back is the Lucky slot. A finished task brings a new row of offers, each Lucky with
// at most the best chance; rerolls bring more offers and cost credits, which tasks, quests and the thank-you reward
// pay. So Lucky tasks <= f x tasks + what time and gifts add, with f = chance x offers per finished task. A Lucky
// task lasts at most the largest task size and a Lucky cooldown is two of its actions (rule lucky.progress, measured),
// so one Lucky cooldown uses at least 2 x (1 - f) / largest size of a slot.
//
// Level gates: an activity that needs level L can only be done once XP(L) is reached, and that XP can only come
// from activities below L or from gifts. One row per skill and gate level says so. It holds for every route that
// finishes the log, because the log needs every skill's cape.
//
// Endless raids (the Fortress, the Chaos Dungeon): wave w of a run cannot arrive before a known time, so a run that
// sees `waves` waves costs at least that time. It counts as reaching every milestone wave up to there, and for a
// rare that rolls once a wave it makes the sum of that wave-by-wave chance: the expected number of hits is the
// expected sum of the chances of the waves played, however the player chooses when to leave a run. Past the wave
// where the chances stop changing, each further wave is one `more` column. Nothing here says how deep a run can
// get: no limit is the reading that favours the player.
//
// Treasure scrolls are rolled by the activities whose loot table has a scroll row (the Bard songs). Finishing a
// scroll means walking past its steps, and nothing proves a least time for that, so a rolled scroll counts as a
// finished one, at no cost: it stamps the chest's first-action entry and is one chest. Opening it makes the chest's
// loot rolls and pays the chest's XP. Chests handed out by quests and the Alms path are loot rolls for free, and
// stamp nothing (their XP is part of the gifts).
//
// A quest is a walk past its steps, and where things are is not part of this model: an action here has no place,
// so nothing proves that the walk costs time that was not spent anyway. A quest therefore costs no time of its own
// (as its XP, lamps and chests are gifts). What is kept is what its steps ask for that the model does count: the
// skill levels it needs, a dungeon cleared, a Fortress wave held.
//
// Resources that are not closed (ledger below, and every unit that has no column yet) make the needs on them drop
// out; lowerBound() reports which entries the floor covers and which it had to leave out, and why.
import { solveEconomy } from './economy.js';

const HOUR = 3600;
/** The hazard counted for a sure roll: more than any threshold of luck that is drawn (sampled.js cuts them here). */
export const SURE = 40;

/** The resource a unit of world.js is counted in; a task unit is one resource per kind of task. */
export function unitResources(u) {
  switch (u.of) {
    case 'action': return ['action:' + u.skill + '/' + (u.activity !== undefined ? u.activity : 't' + u.tier)];
    case 'gathered': return ['gathered:' + u.item];
    case 'craft': return ['craft:' + u.item];
    case 'finish': return ['finish:' + u.item];
    case 'lootRoll': return ['lootRoll:' + u.encounter];
    case 'chestRoll': return ['chestRoll:t' + u.tier];
    case 'scroll': return ['scroll:t' + u.tier];
    case 'task': return u.kinds.map(k => 'task:' + k + (u.tier !== undefined ? '/t' + u.tier : ''));
    case 'run': return ['run:' + u.raid];
    case 'reach': return ['reach:' + u.raid + '/' + u.wave];
    case 'deposits': return ['deposits:' + u.raid + '/' + u.least];
    case 'wave': return ['wave:' + u.raid + '/' + u.band];
    case 'kill': return ['kill:' + u.raid + '/' + u.band];
    case 'quest': return ['quest:' + u.quest];
    case 'xp': return ['xp:' + u.skill];
    default: throw new Error('bound: unit of ' + u.of);
  }
}

/**
 * The chance of a way at the reading that favours the player (so the bound stays a bound). A way on a curve has no
 * fixed chance: its unit is counted in expected hits of the curve, of which the way gets its factor.
 */
export const wayChance = w => (w.chance === null ? (w.factor !== undefined ? w.factor : 1) : Math.max(w.best !== undefined ? w.best : w.chance || 0, w.then ? w.then.chance : 0))
  * (w.share !== undefined ? w.share : 1);

/** What a way is counted in: a feat of a run is its own unit (a wave reached, deposits in one run). */
export const wayUnit = w => w.feat && w.feat.deposits !== undefined ? { of: 'deposits', raid: w.from.raid, least: w.feat.deposits }
  : w.feat && w.feat.wave !== undefined ? { of: 'reach', raid: w.from.raid, wave: w.feat.wave } : w.from;

/**
 * input: { entries: [{ id, need }], counted?: { entry id: units already done toward its count } (an account under way; gifts.luckySlots: the Lucky tasks waiting in its queue), toward?: { entry id: the expected count plans made before have rolled toward it } (a chain of plans, policy/chain.js: off what the entry asks), activities: [{ skill, id, tier, level, xp, kind, loot: [{ itemId | resource, weight }] }],
 *          chests: [{ tier, rolls, xp?: { skill, amount } }], kept?: { chest tier: item (a plan: a finished scroll kept as the unopened chest) }, steps?: { of: { tier: steps of a scroll }, walk?: seconds, by?: { 'skill/activity': chance } } (a plan: a rolled scroll is finished by its steps), encounters: [{ taskId,
 *          level, slayXp, spiritXp?, hp? }], crafts?: [{ id, skill, xp, uses: [{ itemId, qty }] }], drops?: { mob: { item: chance a loot roll } }, scraps?: [{ id, gold, gems: { item: n } }], stock?: { item: held }, raids: [{ id, waves }], endless: [{ id, firstWaveSeconds, waveSeconds, reach: [wave], bands?: [id],
 *          chance?(band, wave), steadyFrom?, missing?: { unit kind: why it has no column },
 *          own?: { seconds, hits: { band: n }, kills?: { band: n }, reach: { wave: share of runs }, deposits: { least: share of runs }, xp: { skill: amount }, hp?, as?, alone? } (a plan: one run at an account's own figures), or several such, each `as` a name }],
 *          quests?: [{ id, levels?: { skill: level }, runs?: [raid id], reach?: [{ raid, wave }], gold? (its reward's: counted with input.gold only) }],
 *          best (best.js bestEver; best.walkXpPerHour and best.damage: { perSecond, fight?: false, trains: [{ id, family?, xp: { skill: XP per point of damage } }] } are optional), gifts (best.js gifts), xpForLevel(level), rules: { luckyXp,
 *          optionsPerRow, rerollCost, creditsPerTask: { skilling, slay }, slotsPerDay, optionRollsPerDay, reKillRolls,
 *          reKillXp, chaosTaskRolls, reducer, extender, panel?: { skill, xp, cost, creditsPerTask, creditsPerSlayTask } }, xpLedger: { skill: { closed, sources?, missing? } } }
 * Returns the economy { resources, columns, needs } and entryNeeds: Map(entry id → [need id]).
 */
export function boundModel(input) {
  const { entries, activities, encounters, best, gifts, xpForLevel, rules, xpLedger } = input;
  const resources = {}, columns = [], needs = [], entryNeeds = new Map();
  const declare = (id, def) => { if (!resources[id]) resources[id] = def; return id; };
  const xpDef = skill => {
    const l = xpLedger[skill] || { closed: false, missing: ['XP sources of ' + skill + ' are not listed yet'] };
    return { closed: !!l.closed, free: (gifts.xp || {})[skill] || 0, sources: l.sources || [], missing: l.missing || [] };
  };
  const xp = skill => declare('xp:' + skill, xpDef(skill));
  const unlisted = Object.keys(gifts.xp || {}).concat(activities.map(a => a.skill), ['slay']).filter(s => !(xpLedger[s] || {}).closed);
  declare('xp:any', { closed: false, missing: ['XP of every skill, of which these are not closed: ' + [...new Set(unlisted)].join(', ')] });
  const countable = id => declare(id, { closed: true });

  // ---- level gates: per skill, the levels its activities need, up to the XP the log asks of that skill ----
  const asked = new Map();
  for (const e of entries) for (const a of e.need.at || []) asked.set(a.skill, Math.max(asked.get(a.skill) || 0, a.xp !== undefined ? a.xp : xpForLevel(a.level)));
  const gateLevels = new Map();
  const addGate = (skill, level) => { if (level > 1 && xpForLevel(level) <= (asked.get(skill) || 0)) (gateLevels.get(skill) || gateLevels.set(skill, new Set()).get(skill)).add(level); };
  for (const a of activities) addGate(a.skill, a.level);
  for (const m of encounters) addGate('slay', m.level);
  const below = (skill, level) => declare('xp:' + skill + '<' + level, { ...xpDef(skill) });
  for (const [skill, levels] of gateLevels) for (const level of levels) {
    needs.push({ id: 'gate:' + skill + '<' + level, terms: [[below(skill, level), 1]], atLeast: xpForLevel(level) });
  }
  // The server rounds no XP amount: it carries the fraction (rule xp.rounding, measured), so amounts stay as they are.
  const whole = x => x;
  const xpMakes = (skill, level, amount, into = {}) => {
    into[xp(skill)] = (into[xp(skill)] || 0) + amount;
    into['xp:any'] = (into['xp:any'] || 0) + amount;
    for (const l of gateLevels.get(skill) || []) if (level < l) into[below(skill, l)] = (into[below(skill, l)] || 0) + amount;
    return into;
  };
  // the walk of `tasks` tasks that are each `perTask` seconds from where the account stands: its seconds and what they pay
  const walkOf = (perTask, tasks) => {
    const seconds = (perTask || 0) * tasks;
    return { seconds, makes: seconds > 0 && best.walkXp ? xpMakes('vigor', 1, seconds * best.walkXp) : {} };
  };

  // ---- Lucky slots ----
  const chance = Math.max(best.slay.lucky || 0, ...Object.values(best.skilling).map(b => b.lucky || 0));
  const offersPerTask = kind => rules.optionsPerRow * (1 + rules.creditsPerTask[kind] / rules.rerollCost);
  const f = kind => chance * offersPerTask(kind);
  const slotsPerHour = (rules.slotsPerDay + chance * rules.optionRollsPerDay) / 24;
  // What comes by the day is counted by the game's own clock: play that starts just before a day turns has two
  // days' worth in its first minutes, so a stretch of t days holds at most t + 2 days' worth. Those two are at hand.
  // (A plan says itself what of the daily tools is at hand, rules.slotsAtHand: the tools ready today.)
  const slot = declare('slot:lucky', { closed: true, free: chance * rules.optionsPerRow * (gifts.rerollCredits || 0) / rules.rerollCost + (rules.slotsAtHand !== undefined ? rules.slotsAtHand : 2 * 24 * slotsPerHour) + (gifts.luckySlots || 0),
    sources: ['offers of finished tasks', 'rerolls paid by task, quest and thank-you credits', 'the daily Lucky Stamp and Bounty Seal'] });
  const luck = xp('luck');

  // ---- the queue (a plan: input.queue = { rows: the rows at hand, ways: [{ id, offers: { key: share }, part? }] the
  // ways a new row (or, with `part`, one part of a row of the `lanes`) can be rolled (lane, master, lever setting),
  // each with the chance that a row of it has an option of the key, rerolls: [{ id, cost, offers }] what a reroll's new options are, credits: { held, perTask: { skilling, slay },
  // perHour }, lanes, within (see below) }; the floor says nothing of it). A task done is an option of its row and uses the row up; a finished
  // task brings one new row. Counted as amounts, not row by row: of all the tasks of a key (an activity
  // 'skill/activity', a mob 'mob:<id>', a skill 'skill:<id>', a kind 'kind:skilling' | 'kind:slay', and 'any')
  // no more can be done than rows offered one. A key no way names is not held back. That is on the side of too
  // few hours: it lets a row serve one key's tasks and another's by their shares, as if no row had both.
  const queue = input.queue || null, queueKeys = new Set(['any']);
  if (queue) for (const w of [...(queue.ways || []), ...(queue.rerolls || []), ...(queue.within || [])]) for (const key of Object.keys(w.offers)) queueKeys.add(key);
  const rowRes = queue && declare('row', { closed: true, free: queue.rows || 0, sources: ['the rows at hand', 'a new row for every task finished'] });
  const rerollRes = queue && declare('credit:reroll', { closed: true, free: (queue.credits && queue.credits.held) || 0, sources: ['credits held', 'finished tasks', 'the thank-you reward'] });
  if (queue) {
    // (the rows of single activities and mobs seldom hold anything up, and may be left out of a solve until an
    // answer breaks them: economy.js `active`; a skill's row and the row of all tasks are always there)
    for (const key of queueKeys) declare('queue:' + key, { closed: true, lazy: !key.startsWith('opt:') && (key.includes('/') || key.startsWith('mob:')), sources: ['the options of the rows rolled', 'the options of rerolls'] });
    const offers = (w, row) => Object.fromEntries([...queueKeys].map(key => ['queue:' + key, key === 'any' ? row : w.offers[key] || 0]).filter(([, n]) => n > 0));
    // a row in parts (queue.lanes: [{ id, parts: [part ids] }]): a row of the lane has one of each part, and a way
    // with `part` is a way to roll that part alone (the skilling options by their levers, the mob options by the
    // master and theirs), so the settings of one part do not multiply those of another
    const partRes = new Map();
    for (const lane of queue.lanes || []) {
      for (const part of lane.parts) if (!partRes.has(part)) partRes.set(part, declare('part:' + part, { closed: true, sources: ['the rows rolled on a lane with the part'] }));
      columns.push({ id: 'lane:' + lane.id, hours: 0, uses: { [rowRes]: 1 }, makes: { 'queue:any': 1, ...Object.fromEntries(lane.parts.map(part => [partRes.get(part), 1])) } });
    }
    for (const w of queue.ways || []) {
      if (w.part !== undefined && !partRes.has(w.part)) throw new Error('boundModel: the queue has no lane with the part ' + w.part + ' of the way ' + w.id);
      columns.push({ id: 'row:' + w.id, hours: 0, uses: { [w.part !== undefined ? partRes.get(w.part) : rowRes]: 1 }, makes: offers(w, w.part !== undefined ? 0 : 1) });
    }
    for (const w of queue.rerolls || []) columns.push({ id: 'reroll:' + w.id, hours: 0, uses: { [rerollRes]: w.cost }, makes: offers(w, 0) });
    // options within a part (queue.within: [{ id, of, offers }]): a way or a reroll can offer a kind of option as
    // a key of its own (`of`: say the options that are a task of one skill), and each such option is rolled one
    // of these ways (the skill's activity levers as they are, or set for one activity), with the chances `offers`
    for (const w of queue.within || []) {
      if (!queueKeys.has(w.of)) throw new Error('boundModel: no way of the queue offers ' + w.of + ', which ' + w.id + ' is rolled within');
      columns.push({ id: 'within:' + w.id, hours: 0, uses: { ['queue:' + w.of]: 1 }, makes: offers(w, 0) });
    }
  }
  // the Master's Writ: one a day where it is owned (rules.writsPerDay), the one ready today at hand
  // (rules.writsAtHand); every column makes the day's share of it by its time (set where the columns are done)
  const writ = queue && ((rules.writsPerDay || 0) > 0 || (rules.writsAtHand || 0) > 0) ? declare('slot:writ', { closed: true, free: rules.writsAtHand || 0, sources: ['the Master\'s Writ of each day'] }) : null;
  // what `tasks` tasks of these keys take of the queue and bring to it, written into a column's makes and uses
  const queued = (col, keys, kind) => {
    if (!queue) return col;
    const per = col.task.per, credit = (queue.credits && queue.credits.perTask && queue.credits.perTask[kind]) || 0;
    col.makes[rowRes] = per; col.task.makes[rowRes] = 1;
    if (credit) { col.makes[rerollRes] = per * credit; col.task.makes[rerollRes] = credit; }
    col.uses = { ...(col.uses || {}) };
    for (const key of [...keys, 'any']) if (queueKeys.has(key)) col.uses['queue:' + key] = per;
    return col;
  };

  // ---- gold (a plan: input.gold = { makes: { 'skill/activity': gold an item rolled there pays on average },
  // costs: { 'skill/activity': { action, lucky, items: { item id: share } } } (a stall: the gold one action and one
  // Lucky cooldown take when paid for, and what a success buys), xp: Alms XP a gold given away, held, perHour }). Gold given
  // to Alms is XP at once (rule alms.donate). The floor says nothing of gold: Bard's amounts are published nowhere.
  // (the gold of the quests still to do is at hand with them: a quest costs no time of its own in this model, and the
  // levels and runs it asks are needs of the plan)
  const gold = input.gold ? declare('gold', { closed: true, free: (input.gold.held || 0) + (input.quests || []).reduce((t, q) => t + (q.gold || 0), 0),
    sources: ['the gold rows of the activities', 'gold held', 'the gold of the quests still to do'] }) : null;
  if (gold) columns.push({ id: 'donate', hours: 0, uses: { [gold]: 1 }, makes: xpMakes('alms', 1, input.gold.xp) });
  // ---- the Barter panel: tasks pay credits, a panel roll costs credits, and a panel used up pays its XP ----
  const panel = rules.panel, credit = panel && declare('credit:panel', { closed: true, free: gifts.panelCredits || 0, sources: ['finished tasks of the panel\'s skill', 'finished slay tasks'] });
  // (`ways`, where the plan counts what things take and keeps gold: the ways a panel is used up by its trades, each
  // { id, traded (the share of panels sold out, which pay the panel's XP), gold, uses: { item: n }, xp: { skill: XP
  // of what is crafted to be sold }, paid?: the gold of what it buys, makes?: { item: n } what it buys }, all the
  // means of one panel. Without them a panel pays its XP for nothing.)
  const trades = panel && panel.ways && gold && best.inputs ? panel.ways : null;
  if (panel && !trades) columns.push({ id: 'panel', hours: 0, uses: { [credit]: panel.cost }, makes: xpMakes(panel.skill, 1, panel.xp) });

  // ---- HP, where the rates are an account's own (a plan, never the floor: the floor asks no HP of a fight) ----
  // best.mobs: { taskId: { seconds, taken } } the mean fight and HP lost of one kill; best.food: { 'skill/activity':
  // { heal } } what one item an activity makes heals; best.hp: the HP at hand (the account's own and its food's);
  // best.raids: { raidId: { seconds, hp } } the mean time and HP eaten of one clear of a tiered dungeon
  const hp = (best.mobs || best.food || best.raids) ? declare('hp', { closed: true, free: best.hp || 0, sources: ['the HP at hand', 'food made'] }) : null;
  // the HP an account has back for nothing (a plan, best.rest: the HP a skilling action that works gives back, rule
  // combat.spirit): what the lean way of a fight leaves a slay task short of full HP by (a way's `rest`, a kill) is
  // had back by that many such actions, and no food is owed for it. A slay task is entered at the HP the account
  // has then: what came back since the last one is HP its food need not heal, and a way's `rest` is the most a task
  // can take of it (a task entered at full HP). A skilling task gives back no more than the max HP (best.restMost),
  // and so does a dungeon try, which ends by a wipe (below). Counted over the whole plan: the order of its tasks is
  // the route's to see to
  const rest = hp && best.rest > 0 && Object.values(best.mobs || {}).some(m => (m.ways || []).some(w => w.rest > 0))
    ? declare('rest', { closed: true, sources: ['skilling actions that work'] }) : null;

  // an item as a thing at hand. The floor asks only food for its raw, and counts it on the raw gathered. A plan
  // that counts what processing takes (best.inputs) keeps every item as a thing of its own, `item:<id>`: gathered
  // or made by processing, there without play when it is held (input.stock: { item: n }), and used up by
  // processing and by recipes. What is held is no gathering done: `gathered:` stays the count the log asks.
  const itemRes = id => (best.inputs ? declare('item:' + id, { closed: true, free: (input.stock || {})[id] || 0 }) : countable('gathered:' + id));

  // the food a fight or a run ate (own.food: { food id: bites }, a plan that plays each on a named food): that food,
  // bite by bite, whatever a bite gave back; an item at hand in a plan that counts what things take, else `food:<id>`,
  // made by the activity that makes the food. Without it the HP lost is asked of the HP at hand and of any food made
  for (const w of trades || []) {
    const uses = { [credit]: panel.cost }, makes = xpMakes(panel.skill, 1, panel.xp * w.traded, { [gold]: w.gold });
    for (const [id, n] of Object.entries(w.uses || {})) uses[itemRes(id)] = n;
    // (a way that buys: `paid`, the gold of its buys, and `makes`: { item: n }, what they bring)
    if (w.paid > 0) uses[gold] = w.paid;
    for (const [id, n] of Object.entries(w.makes || {})) makes[itemRes(id)] = (makes[itemRes(id)] || 0) + n;
    for (const [skill, n] of Object.entries(w.xp || {})) xpMakes(skill, 1, n, makes);
    columns.push({ id: 'panel:' + w.id, hours: 0, uses, makes });
  }

  const foodRes = id => (best.inputs ? itemRes(id) : declare('food:' + id, { closed: true, free: (best.foodHeld || {})[id] || 0, sources: ['the food at hand', 'the food made'] }));
  const eaten = (own, times = 1) => Object.fromEntries(Object.entries(own.food).map(([id, n]) => [foodRes(id), n * times]));

  // ---- the steps of a scroll (input.steps: { of: { tier: steps of a scroll }, walk?: seconds of a walk that does
  // one, by?: { 'skill/activity': the chance a successful action does one } }, a plan; the floor is told nothing:
  // there a rolled scroll is a chest, its steps take no time). With steps a scroll row makes a rolled scroll
  // (`rolled:tN`), and `finish:tN` makes the finished one of it and its steps. A step is counted by the highest
  // scroll tier it can be of (`step:tK`, good for any tier below as well): rules scroll.step, scroll.discover ----
  const steps = input.steps || null, topStep = steps ? Math.max(0, ...(input.chests || []).map(c => c.tier)) : 0;
  const rolled = res => (steps && /^scroll:t\d+$/.test(res) ? 'rolled:t' + res.slice(8) : res);
  const stepRes = tier => declare('step:t' + Math.min(tier, topStep), { closed: true, sources: ['a walk to the step\'s spot', 'the rolls of Discover actions'] });

  // ---- skilling ----
  for (const a of activities) {
    // the skill's best-ever figures, or the activity's own where they are given (a plan at an account's own rates:
    // `yield` is then the share of normal actions that succeed and `failXp` what the failed ones pay per action;
    // the floor leaves both out, which counts every action as a success)
    const b = (best.activity && best.activity[a.skill + '/' + a.id]) || best.skilling[a.skill];
    if (!b) throw new Error('bound: no best-ever figures for ' + a.skill);
    if (!(a.xp > 0)) throw new Error('bound: no XP per action for ' + a.skill + '/' + a.id);
    const size = b.size || best.taskSize[a.kind]; // (an activity's own task size: a plan's quantity lever)
    if (!size) throw new Error('bound: no task size for kind ' + a.kind + ' (' + a.skill + '/' + a.id + ')');
    const hours = b.seconds / HOUR, got = b.yield === undefined ? 1 : b.yield;
    // the walk to a task and its bank trips (b.walk, seconds a task; a plan at an account's own rates, the floor
    // counts none): every unit of a column carries the share of the tasks it ends, and the seconds walked pay
    // Vigor XP (best.walkXp, XP a second). `walk`: that part of a column ({ seconds, makes }), for who values one
    // task by its own walk (policy/value.js)
    const walked = tasks => walkOf(b.walk, tasks);
    const weight = (a.loot || []).reduce((t, r) => t + r.weight, 0);
    const pays = gold && input.gold.makes && input.gold.makes[a.skill + '/' + a.id], stall = gold && input.gold.costs && input.gold.costs[a.skill + '/' + a.id];
    // `scrap`: the action runs on scraps (rule process.scraps): its XP divided, the task moved on, nothing made
    // (`S`, `walk`: the size and the walk of the tasks these actions end, where they are not the activity's own: a written task)
    const make = (times, lucky, scrap = false, S = size.min, walk = b.walk) => {
      const items = (1 + b.double) * (lucky ? 1 : got), xpAction = (whole(a.xp * (1 + b.xpBonus)) * items + (lucky ? 0 : b.failXp || 0)) / (scrap ? b.scrapDivisor : 1);
      // (a Lucky cooldown is `times` actions, each at the Lucky XP: rule lucky.progress, measured)
      const m = xpMakes(a.skill, a.level, xpAction * (lucky ? rules.luckyXp * times : 1));
      if (lucky) m[luck] = (m[luck] || 0) + xpAction * rules.luckyXp * times, m['xp:any'] += xpAction * rules.luckyXp * times;
      // (what an action rolls of itself, it rolls when it succeeds: rules activity.loot, plunder.gauntlets, almanac.roll)
      if (!scrap) m[countable('action:' + a.skill + '/' + a.id)] = times * (lucky ? 1 : got);
      if (!scrap) m[countable('action:' + a.skill + '/t' + a.tier)] = times * (lucky ? 1 : got);
      for (const r of scrap ? [] : a.loot || []) if (r.resource || r.itemId) {
        const k = countable(r.resource ? rolled(r.resource) : 'gathered:' + r.itemId), n = times * items * r.weight / weight; m[k] = (m[k] || 0) + n;
        if (best.inputs && r.itemId) { const thing = itemRes(r.itemId); m[thing] = (m[thing] || 0) + n; }
      }
      // (a cooldown that worked rolls once for a step of a scroll, a Lucky one once too: rule scroll.discoverRoll as planned)
      const stepBy = steps && steps.by && steps.by[a.skill + '/' + a.id];
      if (stepBy && !scrap) m[stepRes(a.tier + 1)] = (lucky ? 1 : times * got) * stepBy;
      const tasks = times * items / S, way = walkOf(walk, tasks);
      // (the HP its actions that work give back, and no more than the max HP a task: an account that is full has none back)
      if (rest && !scrap) { m[rest] = Math.min(times * (lucky ? 1 : got) * best.rest, tasks * (best.restMost || Infinity)); }
      m[countable('task:skilling')] = tasks; m[countable('task:skilling/t' + a.tier)] = tasks;
      m[slot] = slotsPerHour * (hours + way.seconds / HOUR) + (lucky ? 0 : f('skilling') * tasks);
      for (const [res, n] of Object.entries(way.makes)) m[res] = (m[res] || 0) + n;
      if (panel && a.skill === panel.skill) m[credit] = tasks * panel.creditsPerTask;
      if (food && !scrap) m[hp] = food.heal * times * items;
      if (food && !scrap && !best.inputs) m[foodRes(a.id)] = times * items;
      if (best.inputs && a.input && !scrap) m[itemRes(a.id)] = (m[itemRes(a.id)] || 0) + times * items;
      if (pays && !scrap) m[gold] = (m[gold] || 0) + times * items * pays;
      if (stall && best.inputs && !scrap) for (const [id, share] of Object.entries(stall.items || {})) m[itemRes(id)] = (m[itemRes(id)] || 0) + times * items * share;
      return m;
    };
    // food: every item made heals, and takes one of its raw, which has to be gathered. In a plan that counts what
    // processing takes (best.inputs; the floor does not), every processing action takes one of its input, whether
    // it succeeds or fails (rule process.failInput), less the share the material save keeps (b.save), and what it
    // makes is a thing at hand, for the recipes that use it
    const food = hp && best.food && best.food[a.skill + '/' + a.id];
    const taken = (times, lucky) => (best.inputs || b.save !== undefined ? times * (1 - (b.save || 0)) : times * (1 + b.double) * (lucky ? 1 : got));
    const eats = (times, lucky) => (stall ? { [gold]: lucky ? stall.lucky : stall.action } : (food || best.inputs) && a.input ? { [itemRes(a.input)]: taken(times, lucky) } : {});
    // `task`: what of the column comes by the finished task ({ per: tasks in one unit of the column, makes: what one
    // task brings }), so that who values one whole task (policy/value.js) can tell it from its actions
    const byTask = (times, lucky, S = size.min) => {
      const makes = { 'task:skilling': 1, ['task:skilling/t' + a.tier]: 1, [slot]: lucky ? 0 : f('skilling') };
      if (panel && a.skill === panel.skill) makes[credit] = panel.creditsPerTask;
      return { per: times * (1 + b.double) * (lucky ? 1 : got) / S, makes };
    };
    const blind = stall && stall.unknown; // (a stall whose wares are not known: on scrap coins only)
    // (a column's time with the walk of its tasks)
    const keys = [a.skill + '/' + a.id, 'skill:' + a.skill, 'kind:skilling'];
    const first = columns.length; // (this activity's columns begin here)
    const timed = (col, w = walked(col.task.per)) => queued(w.seconds > 0 ? { ...col, hours: col.hours + w.seconds / HOUR, walk: w } : col, keys, 'skilling');
    if (!blind) columns.push(timed({ id: 'do:' + a.skill + '/' + a.id, hours, makes: make(1, false), uses: eats(1, false), task: byTask(1, false) }));
    // without an input at hand the action runs on scraps (a plan that counts inputs; a Lucky task on scraps is left out)
    if (best.inputs && a.input || stall) {
      if (!(b.scrapDivisor > 0)) throw new Error('bound: no scrap divisor for ' + a.skill + '/' + a.id);
      columns.push(timed({ id: 'scrap:' + a.skill + '/' + a.id, hours, makes: make(1, false, true), task: byTask(1, false) }));
    }
    // a Lucky cooldown: two actions that cannot fail, each at twice the XP and each counting toward its task, so
    // it takes two actions' share of the task's slot
    if (!blind) columns.push(timed({ id: 'lucky:' + a.skill + '/' + a.id, hours, makes: make(2, true), uses: { [slot]: 2 * Math.max(0, 1 - f('skilling')) / size.max, ...eats(2, true) }, task: byTask(2, true) }));
    // the Master's Writ (b.written: [{ size, walk }], the sizes it can be written at, each with its walk to the place
    // chosen; a plan with the queue and a writ of the day): the task on a row is replaced by one of this
    // activity. Its actions are the activity's own; the task takes a row as any task does but no option of its
    // activity, takes a writ, is of the writ's size, and is never Lucky (rule queue.writ as the plan reads it)
    if (writ && !blind) (b.written || []).forEach((w, i) => {
      const task = byTask(1, false, w.size), way = walkOf(w.walk, task.per);
      const col = queued({ id: 'write:' + a.skill + '/' + a.id + (i ? '~' + i : ''), hours: hours + way.seconds / HOUR, makes: make(1, false, false, w.size, w.walk), uses: eats(1, false), task, ...(way.seconds > 0 ? { walk: way } : {}) }, [], 'skilling');
      col.uses[writ] = task.per;
      columns.push(col);
    });
    // tasks rolled small (b.small: { size, walk }, a plan's quantity lever down): the actions of the columns above
    // end tasks of the size they have; with the lever down the same actions end more tasks. `small:` is one task
    // more: `room:` holds how many there can be (a task of S actions is S / small.size small ones; a Lucky task
    // stays as it is), its time is what the small tasks' walks take beyond the walks already in the actions' time,
    // and it brings what a finished task brings. With the queue a small task is an option of its own
    // ('skill/activity@small'), rolled under a setting that has the lever down: the task more takes the small
    // options of all the small tasks it stands for and gives back the options the actions took for them; with
    // the queue and no such setting there is none.
    const key = keys[0];
    if (b.small && b.small.size < size.min && (!queue || queueKeys.has(key + '@small'))) {
      const S0 = size.min, S1 = b.small.size, room = declare('room:' + key, { closed: true, lazy: true });
      for (const c of columns.slice(first)) if (!c.id.startsWith('lucky:')) c.makes[room] = c.task.per * (S0 / S1 - 1);
      const w = walkOf(Math.max(0, ((b.small.walk || 0) * S0 - (b.walk || 0) * S1) / (S0 - S1)), 1), task = { per: 1, makes: byTask(1, false).makes };
      const more = queued({ id: 'small:' + key, hours: w.seconds / HOUR, makes: { ...task.makes }, uses: { [room]: 1 }, task, ...(w.seconds > 0 ? { walk: w } : {}) }, keys.slice(1), 'skilling');
      more.makes[slot] = (more.makes[slot] || 0) + slotsPerHour * w.seconds / HOUR;
      for (const [res, n] of Object.entries(w.makes)) more.makes[res] = (more.makes[res] || 0) + n;
      if (queue) { more.uses['queue:' + key + '@small'] = S0 / (S0 - S1); if (queueKeys.has(key)) more.makes['queue:' + key] = S1 / (S0 - S1); }
      columns.push(more);
    }
  }

  // ---- recipes a plan asks for (input.crafts: [{ id, skill, xp, made?, uses: [{ itemId, qty }] }]): no time (rule
  // craft.instant), the materials, one item made and the recipe's XP ----
  for (const c of input.crafts || []) {
    const uses = {};
    // (gold a recipe asks for is the plan's gold, where it keeps one)
    for (const u of c.uses) { const res = u.itemId === 'gold' && gold ? gold : itemRes(u.itemId); uses[res] = (uses[res] || 0) + u.qty; }
    // (the item made is a thing at hand too, `made` of them where a recipe makes a batch: another recipe may ask for it)
    // (`unit`: the recipe is a first craft or finish the log asks for, 'craft' or 'finish': the craft makes the entry's unit)
    columns.push({ id: 'craft:' + c.id, hours: 0, uses, makes: { ...xpMakes(c.skill, 1, c.xp), [countable('crafted:' + c.id)]: 1, ...(c.unit ? { [countable(c.unit + ':' + c.id)]: 1 } : {}), ...(best.inputs ? { [itemRes(c.id)]: c.made || 1 } : {}) } });
  }

  // ---- slay: one clear = the kill, the corrupted re-kill when it happens, and the respawn ----
  countable('task:slay');
  const s = best.slay, slaySize = best.taskSize.slay;
  // The mob of a new task is already there, so only the kills after a task's first wait for a respawn. A task is at
  // least the smallest size, and with the Reducer a kill can count twice: at least minKills kills per task.
  const minKills = Math.ceil(slaySize.min / (rules.reducer > 0 ? 2 : 1));
  // A plan (rules.worn): the Reducer and the Extender are what the account wears (one slot holds either), so every
  // kill counts 1 + reducer or 1 - extender on average, a Lucky one too, and each task's first kill has no wait.
  // The floor has the best Reducer on the tasks it counts and the best Extender on a Lucky task's kills.
  const worn = !!rules.worn, counts = (1 + rules.reducer) * (worn ? 1 - rules.extender : 1);
  // Damage is dealt only while a mob stands in front of the player, at no more than the top damage rate (rule
  // combat.firstAttack: the wait for a respawn stores up no attack). So a kill adds the time its mob's HP takes at
  // that rate to the wait, and a point of damage, wherever it is dealt, takes its share of a second.
  const earned = best.earned === true ? { kills: true, delve: true } : best.earned || {}; // (a plan: { kills, delve }, each where the account has a source of its own)
  const dmg = best.damage, damage = dmg && declare('damage', { closed: true, sources: ['kills on a slay task: the mob\'s HP', 'fight time at the top damage rate'] });
  const styleOf = family => declare('style:' + family, { closed: true, sources: ['the damage of kills fought in that style'] });
  // (a plan that counts what things take: the potions an account drinks in its fights, `potions` { item: how many
  // of it a kill, a clear or a try uses up } on its own figures, are things to have or to make)
  // (and the arrows or missiles a kill of a style that shoots uses up, `ammo` { item: how many a kill })
  const drunk = (own, times = 1) => (best.inputs && own && (own.potions || own.ammo) ? Object.fromEntries(Object.entries({ ...own.potions, ...own.ammo }).map(([id, n]) => [itemRes(id), n * times])) : {});
  for (const m of encounters) {
    // an account's own odds against this mob, where given: the fight's mean time and the HP it costs (the re-kill of a corrupted mob too)
    // (`both`: the floor's way stays beside its own, as `kill:<id>@far`; `best.earned`, a plan: a mob with no odds
    // of its own pays its loot rolls and nothing else: XP, damage, gold and tasks the account earns on what it beats)
    const figures = hp && best.mobs && best.mobs[m.taskId];
    for (const own of figures ? (figures.both ? [figures, null] : [figures]) : [null]) {
    const far = figures && !own ? '@far' : '', bare = !own && !!earned.kills;
    // (a fight that can be fed several ways, own.ways: [{ seconds, food, potions }], with own.seconds the quickest
    // way's: the kill uses a `meal:<mob>`, and a meal is had any of the ways, `feed:<mob>:<i>`: that way's food and
    // potions, and the seconds it is slower. The plan chooses the way, and can mix them: each task is fed one way)
    // A way that is the quickest and uses nothing is the only one worth having: the kill then asks no meal.
    // (a way fought in a style of its own, `family`: the damage of its kills is that family's, `style:<family>`, a
    // point for each point of damage, which a training column of the family asks beside the damage: the damage of a
    // dagger's kills pays no Sight XP. Ways of several families are each worth having, so none of them is `free`:
    // each meal then carries the damage of its family, so there are as many meals as kills and no more (the meal's
    // balance is `exact`): meals no kill ate would pay a style its damage out of the kills of another. Ways of one
    // family pay it by the kill itself)
    const fedWays = own && own.ways ? own.ways.map((w, i) => ({ w, i })).filter(({ w }) => (!w.lean || rest)) : [];
    const feeds = fedWays.length > 1 ? fedWays.map(({ w, i }) => ({ i, more: Math.max(0, w.seconds - own.seconds) / HOUR, uses: { ...eaten(w), ...drunk(w), ...(w.lean && w.rest > 0 ? { [rest]: w.rest } : {}) }, family: w.family })) : null;
    const mixed = !!feeds && new Set(feeds.map(w => w.family)).size > 1;
    const free = !!feeds && !mixed && feeds.some(w => !(w.more > 0) && !Object.keys(w.uses).length), fedBy = feeds && !free ? feeds : null;
    const fed = !!fedBy && mixed;
    const meal = fedBy ? declare('meal:' + m.taskId, { closed: true, ...(fed ? { exact: true } : {}), sources: ['the ways its fight is fed'] }) : null;
    const c = s.corruption || 0, fight = own ? own.seconds * (1 + c) : dmg ? (m.hp || 0) / dmg.perSecond : 0;
    const lost = !own || free ? {} : fedBy ? { [meal]: 1 + c } : { ...(own.food ? eaten(own, 1 + c) : { [hp]: own.taken * (1 + c) }), ...drunk(own, 1 + c) };
    const styled = family => (family && fight && damage ? styleOf(family) : null);
    if (fedBy) for (const w of fedBy) columns.push({ id: 'feed:' + m.taskId + ':' + w.i, hours: w.more, makes: { [meal]: 1, [slot]: slotsPerHour * w.more, ...(fed && styled(w.family) ? { [styled(w.family)]: m.hp / (1 + c) } : {}) }, uses: w.uses });
    // (fought one way, or its ways all of one family: the kill's damage is that family's)
    const family = own && !fed ? own.family || (feeds && feeds[0].family) : null;
    const tasks = (1 + c) * counts / slaySize.min;
    // (the walk to the mob, own.walk seconds a task: a kill carries the share of the task it is)
    const walk = walkOf(own && own.walk, tasks);
    const hours = (s.respawnSeconds * (worn ? Math.max(0, 1 - tasks) : 1 - 1 / minKills) + fight + walk.seconds) / HOUR;
    if (bare) { // its rolls at the floor's time, and no task of the queue: no row turned, no credit, no Lucky slot, no task counted
      columns.push({ id: 'kill:' + m.taskId + far, hours, makes: { [countable('lootRoll:' + m.taskId)]: (1 + rules.reKillRolls * c) * rules.chaosTaskRolls, [slot]: slotsPerHour * hours } });
      continue;
    }
    const make = lucky => {
      const amount = whole(m.slayXp * (1 + (s.xpBonus || 0))) * (1 + rules.reKillXp * c) * (lucky ? rules.luckyXp : 1);
      const out = xpMakes('slay', m.level, amount);
      if (lucky) out[luck] = amount, out['xp:any'] += amount;
      out[countable('lootRoll:' + m.taskId)] = (1 + rules.reKillRolls * c) * rules.chaosTaskRolls;
      if (gold && !far && input.gold.kills && input.gold.kills[m.taskId]) out[gold] = out['lootRoll:' + m.taskId] * input.gold.kills[m.taskId]; // (a plan: the gold row of its loot table)
      out['task:slay'] = tasks;
      if (fight && damage) out[damage] = m.hp;
      if (styled(family)) out[styled(family)] = m.hp;
      if (panel) out[credit] = tasks * panel.creditsPerSlayTask;
      // Spirit XP is flat per kill. Whether a Lucky task doubles it like Slay XP is not published (rule
      // spirit.luckyXp), so the bound doubles it.
      if (m.spiritXp) xpMakes('spirit', 1, whole(m.spiritXp * (1 + (s.spiritXpBonus || 0))) * (1 + rules.reKillXp * c) * (lucky ? rules.luckyXp : 1), out);
      out[slot] = slotsPerHour * hours + (lucky ? 0 : f('slay') * tasks);
      for (const [res, n] of Object.entries(walk.makes)) out[res] = (out[res] || 0) + n;
      return out;
    };
    const byTask = lucky => {
      const makes = { 'task:slay': 1, [slot]: lucky ? 0 : f('slay') };
      if (panel) makes[credit] = panel.creditsPerSlayTask;
      return { per: tasks, makes };
    };
    const part = walk.seconds > 0 ? { walk } : {};
    const keys = ['mob:' + m.taskId, 'kind:slay'];
    const kill = queued({ id: 'kill:' + m.taskId + far, hours, makes: make(false), uses: lost, task: byTask(false), ...part }, keys, 'slay');
    columns.push(kill);
    columns.push(queued({ id: 'luckykill:' + m.taskId + far, hours, makes: make(true), uses: { [slot]: Math.max(0, 1 - f('slay')) * (worn ? (1 + c) * counts : 1 - rules.extender) / slaySize.max, ...lost }, task: byTask(true), ...part }, keys, 'slay'));
    // rolled small (a plan: the mob's `small`: { size, walk }, its quantity lever down): the kills stay as they are,
    // at the size they have; `small:mob:<id>` is one task more for the same kills, as many as `room:mob:<id>` holds
    // (S / small.size - 1 for every task of S kills; a Lucky task stays as it is). Its time is its walk, less the
    // wait for the mob that a task's first kill does not have (the kills' own time counts that wait by the task of
    // S kills), and no less than nothing. With the queue it is an option of its own ('mob:<id>@small').
    const key = keys[0];
    if (own && own.small && own.small.size < slaySize.min && (!queue || queueKeys.has(key + '@small'))) {
      const S0 = slaySize.min, S1 = own.small.size, room = declare('room:' + key, { closed: true, lazy: true });
      const fewKills = Math.ceil(S1 / (rules.reducer > 0 ? 2 : 1)), each = tasks * (S0 / S1 - 1); // the tasks more for each kill
      kill.makes[room] = each;
      const w = walkOf(Math.max(0, ((own.small.walk || 0) * S0 - (own.walk || 0) * S1) / (S0 - S1)), 1);
      const waits = worn ? s.respawnSeconds : s.respawnSeconds * (1 / fewKills - 1 / minKills) / each; // the waits a task more saves
      const seconds = Math.max(0, w.seconds - waits), task = { per: 1, makes: byTask(false).makes };
      const more = queued({ id: 'small:' + key, hours: seconds / HOUR, makes: { ...task.makes }, uses: { [room]: 1 }, task, ...(w.seconds > 0 ? { walk: w } : {}) }, keys.slice(1), 'slay');
      more.makes[slot] = (more.makes[slot] || 0) + slotsPerHour * seconds / HOUR;
      for (const [res, n] of Object.entries(w.makes)) more.makes[res] = (more.makes[res] || 0) + n;
      if (queue) { more.uses['queue:' + key + '@small'] = S0 / (S0 - S1); if (queueKeys.has(key)) more.makes['queue:' + key] = S1 / (S0 - S1); }
      columns.push(more);
    }
    }
  }
  // ---- what a plan's kills leave as items (input.drops: { mob: { item: chance a loot roll } }: the rare drops its
  // recipes ask for, a gem) and a gem weapon at hand scrapped for its gems (input.scraps: [{ id, gold, gems: { item:
  // n } }]: no time, the weapon and the gold) ----
  if (best.inputs) {
    for (const [mob, drops] of Object.entries(input.drops || {})) for (const c of columns) {
      const rolls = c.makes && c.makes['lootRoll:' + mob];
      if (rolls > 0) for (const [item, chance] of Object.entries(drops)) c.makes[itemRes(item)] = (c.makes[itemRes(item)] || 0) + rolls * chance;
    }
    for (const sc of input.scraps || []) {
      const makes = {};
      for (const [item, n] of Object.entries(sc.gems)) makes[itemRes(item)] = n;
      columns.push({ id: 'scrapgem:' + sc.id, hours: 0, uses: { [itemRes(sc.id)]: 1, ...(gold && sc.gold > 0 ? { [gold]: sc.gold } : {}) }, makes });
    }
  }

  // ---- tiered dungeons: a run is at least the wait before each wave after the first ----
  // (a plan at an account's own rates: the mean time of a clear, failed tries and all, and the HP it eats)
  for (const r of input.raids || []) {
    // (Delve XP, in a plan: what the account's own clears pay, `own.delve`; for a dungeon it does not clear yet the
    // most a clear can pay, best.raidXp, or with `best.earned` nothing; the floor says nothing of it. `both`: the
    // floor's way stays beside its own, as `run:<id>@far`)
    const figures = best.raids && best.raids[r.id];
    // (a dungeon cleared several ways, figures.ways: [{ seconds, food, delve, potions }], the one picked first: a
    // run column each, `run:<id>` and `run:<id>~<i>`, and the plan chooses)
    const cleared = figures && figures.ways && figures.ways.length > 1 ? figures.ways : null;
    for (const [i, own] of (figures ? [...(cleared || [figures]), ...(figures.both ? [null] : [])] : [null]).entries()) {
      const hours = (own ? own.seconds : (r.waves - 1) * best.raidWaveSeconds) / HOUR;
      const makes = { [countable('run:' + r.id)]: 1, [slot]: slotsPerHour * hours }, delve = own ? own.delve : earned.delve ? 0 : best.raidXp && best.raidXp[r.id];
      if (delve > 0) xpMakes('delve', 1, delve, makes);
      if (rest && best.restMost > 0) makes[rest] = best.restMost; // (a run leaves its host at full HP: raid.instance)
      const uses = { ...(own && own.food ? eaten(own) : own && own.hp ? { [hp]: own.hp } : {}), ...drunk(own) };
      columns.push({ id: 'run:' + r.id + (figures && !own ? '@far' : own && i > 0 ? '~' + i : ''), hours, makes, ...(Object.keys(uses).length ? { uses } : {}) });
    }
  }
  // (a plan: a dungeon the account enters and does not clear, best.raidTries { raidId: { seconds, hp, delve } }: a
  // try is a run to the wipe at its mean time, with the Delve XP of the damage dealt on the way and the HP eaten;
  // it is no run of the dungeon and rolls nothing)
  // (tried more ways than one, `ways`, the first its own figures: on its food and with no food at all, which uses
  // nothing; a column each, `try:<id>` and `try:<id>~bare`, and the plan chooses)
  for (const [id, tried] of Object.entries(best.raidTries || {})) {
    for (const [i, own] of (tried.ways && tried.ways.length > 1 ? tried.ways : [tried]).entries()) {
      const hours = own.seconds / HOUR, makes = { [slot]: slotsPerHour * hours };
      if (own.delve > 0) xpMakes('delve', 1, own.delve, makes);
      // (a try ends by a wipe, and after a wipe the host is at full HP whatever it had before the run: rule raid.wipe,
      // measured. So a try gives back up to the max HP, like skilling actions that work: the HP its slay tasks'
      // food need not heal)
      if (rest && best.restMost > 0) makes[rest] = best.restMost;
      const uses = { ...(own.food && Object.keys(own.food).length ? eaten(own) : own.hp > 0 && hp ? { [hp]: own.hp } : {}), ...drunk(own) };
      columns.push({ id: 'try:' + id + (own.bare ? '~bare' : i > 0 ? '~' + i : ''), hours, makes, ...(Object.keys(uses).length ? { uses } : {}) });
    }
  }
  // ---- endless raids: a run that sees `waves` waves lasts at least until the last of them arrives ----
  const topChance = new Map(); // a resource counted in expected hits of a curve → the most one roll of it can be
  for (const r of input.endless || []) {
    // (a plan at an account's own figures, `own`: one run as it goes for that account: its mean time, the hits it
    // expects of each band, the share of runs that clear a wave or bring in that many deposits, and its XP. What
    // of waves and deposits its runs reach is made by them alone; what they do not reach stays at the floor's
    // figures below, or, with `own.alone`, cannot be had. A band is had the cheaper way of the two, its own runs
    // or the floor's: a band asks many hits, a run that barely reaches it rolls few, and a plan must not grow
    // on the day an account reaches a band.)
    // (`own` can be several kinds of run, each `as` a name of its own: a Chaos Dungeon run reset at one wave or
    // another, or played out; the plan takes the mix. `kills`: the hits it expects of a band that rolls by the kill;
    // `hp`: the HP its food heals.)
    const owns = [].concat(r.own || []), reached = new Set();
    for (const own of owns) {
      const hours = own.seconds / HOUR, makes = { [slot]: slotsPerHour * hours };
      const put = (res, n) => { if (n > 0) { makes[countable(res)] = n; reached.add(res); } };
      for (const [b, n] of Object.entries(own.hits || {})) put('wave:' + r.id + '/' + b, n);
      for (const [b, n] of Object.entries(own.kills || {})) put('kill:' + r.id + '/' + b, n);
      for (const [w, n] of Object.entries(own.reach || {})) put('reach:' + r.id + '/' + w, n);
      for (const [least, n] of Object.entries(own.deposits || {})) put('deposits:' + r.id + '/' + least, n);
      for (const [skill, amount] of Object.entries(own.xp || {})) xpMakes(skill, 1, amount, makes);
      if (rest && best.restMost > 0) makes[rest] = best.restMost; // (a run leaves its host at full HP: raid.instance)
      const uses = { ...(own.food ? eaten(own) : own.hp > 0 && hp ? { [hp]: own.hp } : {}), ...drunk(own) };
      columns.push({ id: 'run:' + r.id + (own.as !== undefined ? '~' + own.as : ''), hours, makes, ...(Object.keys(uses).length ? { uses } : {}) });
    }
    if (owns.some(own => own.alone)) continue;
    // (`unit`: what a band's hits are counted in, 'wave' or 'kill'; `perWave`: the rolls of a band a wave holds,
    // five kills in the Chaos Dungeon; `sole`: the bands an account's own runs are held to, which the floor's
    // columns here do not make: a band is theirs once nearly every run of theirs plays in it)
    const sole = new Set(r.sole || []), unitOf = b => (r.unit || 'wave') + ':' + r.id + '/' + b, per = r.perWave || 1;
    const bands = (r.bands || []).filter(b => !sole.has(b)), steady = (r.bands || []).length ? Math.max(r.steadyFrom, ...r.reach) : 0;
    for (const b of bands) for (const later of [1, 2, 10, 100, 1000, 100000]) {
      if (r.chance(b, steady + later) !== r.chance(b, steady)) throw new Error('bound: the chance of ' + r.id + '/' + b + ' is not steady from wave ' + steady);
    }
    const lengths = bands.length ? Array.from({ length: steady }, (_, i) => i + 1) : r.reach;
    const hits = Object.fromEntries(bands.map(b => [b, 0]));
    let seen = 0;
    for (const waves of lengths) {
      const hours = (r.firstWaveSeconds + (waves - 1) * r.waveSeconds) / HOUR, makes = { [slot]: slotsPerHour * hours };
      for (const w of r.reach) if (w <= waves && !reached.has('reach:' + r.id + '/' + w)) makes[countable('reach:' + r.id + '/' + w)] = 1;
      for (; seen < waves; seen++) for (const b of bands) {
        const c = r.chance(b, seen + 1), res = unitOf(b);
        hits[b] += per * c;
        topChance.set(res, Math.max(topChance.get(res) || 0, c, r.chance(b, steady)));
      }
      for (const b of bands) if (hits[b] > 0) makes[countable(unitOf(b))] = hits[b];
      // (a run leaves its host at full HP: raid.instance. Not one reset at once, which takes no time: a run started and
      // ended to heal is the quirk the plan leaves to the Automator, rule raid.heal)
      if (rest && best.restMost > 0 && hours > 0) makes[rest] = best.restMost;
      columns.push({ id: 'run:' + r.id + '@' + waves, hours, makes });
    }
    if (bands.length) {
      const hours = r.waveSeconds / HOUR, makes = { [slot]: slotsPerHour * hours };
      for (const b of bands) makes[countable(unitOf(b))] = per * r.chance(b, steady);
      columns.push({ id: 'more:' + r.id, hours, makes });
    }
  }
  // ---- chests: a finished scroll is a chest, and opening it is its loot rolls; gift chests are rolls for free ----
  for (const c of input.chests || []) {
    const scroll = declare('scroll:t' + c.tier, { closed: true, sources: ['the scroll rows of the activities that roll scrolls'] });
    const roll = declare('chestRoll:t' + c.tier, { closed: true, free: ((gifts.chests || {})[c.tier] || 0) * c.rolls,
      sources: ['chests of finished scrolls', 'chests handed out by quests and the Alms path'] });
    const makes = c.xp ? xpMakes(c.xp.skill, 1, c.xp.amount) : {};
    makes[roll] = c.rolls;
    columns.push({ id: 'open:t' + c.tier, hours: 0, uses: { [scroll]: 1 }, makes });
    // (a plan whose recipes ask for the chest itself, input.kept: { tier: item }: it is kept and not opened)
    if (steps) columns.push({ id: 'finish:t' + c.tier, hours: 0, uses: { [countable('rolled:t' + c.tier)]: 1, ...(steps.of[c.tier] > 0 ? { [stepRes(c.tier)]: steps.of[c.tier] } : {}) }, makes: { [scroll]: 1 } });
    const kept = best.inputs && (input.kept || {})[c.tier];
    if (kept) columns.push({ id: 'keep:' + kept, hours: 0, uses: { [scroll]: 1 }, makes: { [itemRes(kept)]: 1 } });
  }
  if (steps) {
    // a step good for a tier is good for the tier below; a walk of its own does a step of any tier
    for (let k = topStep; k > 0; k--) columns.push({ id: 'steps:t' + k, hours: 0, uses: { [stepRes(k)]: 1 }, makes: { [stepRes(k - 1)]: 1 } });
    if (steps.walk > 0) columns.push({ id: 'step', hours: steps.walk / HOUR, makes: { [stepRes(topStep)]: 1, [slot]: slotsPerHour * steps.walk / HOUR, ...walkOf(steps.walk, 1).makes } });
  }
  columns.push({ id: 'idle', hours: 1, makes: { [slot]: slotsPerHour } });
  // ---- fights: an hour of nothing but hitting, on a slay task or off it, and what a point of damage pays ----
  if (dmg) {
    // (an account's own damage, a plan: `fight` false, the kills of the mobs it beats are all the damage there is)
    if (dmg.fight !== false) columns.push({ id: 'fight', hours: 1, makes: { [damage]: HOUR * dmg.perSecond, [slot]: slotsPerHour } }); // damage XP is the damage's shares: no strike is rounded (xp.rounding)
    for (const t of dmg.trains) {
      const makes = {};
      for (const [skill, amount] of Object.entries(t.xp)) xpMakes(skill, 1, amount, makes);
      // (`family`, a plan: the skill of a style the account fights in takes the damage dealt in that style alone)
      columns.push({ id: 'train:' + t.id, hours: 0, uses: { [damage]: 1, ...(t.family ? { [styleOf(t.family)]: 1 } : {}) }, makes });
    }
  }
  // ---- reroll credits that come by the clock (a plan: the thank-you reward) ----
  if (queue && queue.credits && queue.credits.perHour) for (const c of columns) if (c.hours > 0) c.makes[rerollRes] = (c.makes[rerollRes] || 0) + c.hours * queue.credits.perHour;
  // ---- walking: every hour of play can be walked at top speed as well, and walking pays Vigor XP ----
  if (best.walkXpPerHour) for (const c of columns) if (c.hours > 0) xpMakes('vigor', 1, c.hours * best.walkXpPerHour, c.makes);
  // ---- fights off a slay task: they pay the mob's Spirit XP too, and nothing proves a least time for such a kill.
  // What is sure: every mob is there at the start, and none comes back faster than the best respawn. So each mob
  // counts as killed once for free and once more every respawn, in every hour of play, beside what the hour holds.
  // A plan at an account's own rates leaves them out (best.offTask false): it has no time of its own for such a fight.
  const offTask = best.offTask === false ? 0 : encounters.reduce((t, m) => t + whole((m.spiritXp || 0) * (1 + (s.spiritXpBonus || 0))), 0);
  if (offTask) {
    for (const c of columns) if (c.hours > 0) xpMakes('spirit', 1, c.hours * HOUR / s.respawnSeconds * offTask, c.makes);
    resources[xp('spirit')].free += offTask;
  }

  // ---- what gathering and a raid's kills leave by the way, for the recipes of a plan (input.leaves: { resource: {
  // item: how many of it one of the resource leaves } }: a Chaos ore by the Starfallen ore gathered, a Chaos blade
  // by the hit of its band): every column that makes the resource makes the item with it ----
  if (best.inputs) for (const [res, items] of Object.entries(input.leaves || {})) for (const c of columns) {
    const n = c.makes && c.makes[res];
    if (n > 0) for (const [item, per] of Object.entries(items)) c.makes[itemRes(item)] = (c.makes[itemRes(item)] || 0) + n * per;
  }

  // ---- the entries' needs ----
  const byId = new Map(entries.map(e => [e.id, e]));
  const why = u => ((input.endless || []).find(r => r.id === u.raid) || {}).missing || {};
  const made = u => unitResources(u).map(id => declare(id, { closed: false, missing: [why(u)[u.of] || 'nothing in the model makes this yet'] }));
  const unit = w => {
    const u = wayUnit(w);
    return u.of === 'xp' ? [xp(u.skill)] : made(u);
  };
  // ---- quests: no time of their own, but the levels, cleared dungeons and waves their steps ask for ----
  for (const q of input.quests || []) {
    const id = declare('quest:' + q.id, { closed: true, free: 1, sources: ['its steps, which cost no time of their own in this model'] });
    for (const [skill, level] of Object.entries(q.levels || {})) if (level > 1) needs.push({ id: id + '#' + skill, terms: [[xp(skill), 1]], atLeast: xpForLevel(level) });
    for (const raid of q.runs || []) needs.push({ id: id + '#run:' + raid, terms: made({ of: 'run', raid }).map(res => [res, 1]), atLeast: 1 });
    for (const r of q.reach || []) needs.push({ id: id + '#reach:' + r.raid + '/' + r.wave, terms: made({ of: 'reach', ...r }).map(res => [res, 1]), atLeast: 1 });
  }
  const termsOf = ways => ways.flatMap(w => unit(w).map(res => [res, wayChance(w)]));
  const pools = new Map();
  // ---- luck, for the sampled bound (sampled.js). A roll that can give several things is read as a row of checks,
  // the rarest thing first and each next one only when those before it failed. That is the same roll whether the
  // game rolls its things together or one by one, and it makes the checks of different things independent coins.
  // The hazard of a check is -ln(1 - its chance); a thing is had once its checks have used up a threshold of luck.
  // Not drawn: needs that are no matter of luck, and ways counted in XP (a gain's chance grows with its size, and
  // no largest gain is established for every such roll); those stay in the mean form, which holds beside any draw.
  const drawable = w => wayUnit(w).of !== 'xp' && (w.chance !== null || unit(w).every(res => topChance.has(res)));
  const perRoll = (w, res) => wayChance(w) * (w.chance === null ? topChance.get(res) : 1);
  const outcomes = new Map(); // resource → [{ owner, p }]
  const outcome = (owner, ways) => { for (const w of ways) if (drawable(w)) for (const res of unit(w)) (outcomes.get(res) || outcomes.set(res, []).get(res)).push({ owner, p: perRoll(w, res) }); };
  const pooled = new Set(); // a pool is one thing a roll can give, whichever member a hit turns out to be
  for (const e of entries) if (e.need.ways) {
    const pool = e.need.ways.find(w => w.pool);
    if (!pool) outcome(e.id, e.need.ways);
    else if (!pooled.has(pool.pool.id)) { pooled.add(pool.pool.id); outcome('pool:' + pool.pool.id, e.need.ways); }
  }
  const hazards = new Map(); // resource → owner → hazard of one roll's check
  for (const [res, list] of outcomes) {
    let before = 0;
    const of = new Map();
    for (const o of list.sort((a, b) => a.p - b.p || (a.owner < b.owner ? -1 : 1))) {
      const q = before < 1 ? o.p / (1 - before) : 1;
      of.set(o.owner, Math.max(of.get(o.owner) || 0, q >= 1 ? SURE : Math.min(SURE, -Math.log(1 - q))));
      before += o.p;
    }
    hazards.set(res, of);
  }
  // hazard per unit of the resource: a roll for a fixed chance, an expected hit of the curve otherwise
  const hazardTerms = (owner, ways) => ways.flatMap(w => unit(w).map(res => [res, hazards.get(res).get(owner) * wayChance(w) / perRoll(w, res)]));
  const rollHazard = (owner, w) => Math.max(...unit(w).map(res => hazards.get(res).get(owner)));
  // what the plans made before this one have rolled toward a thing (input.toward, in expected things: a chance's
  // rolls by the chance, a count's units as they are; 'pool:<id>': the hits toward a pool's next new member): off
  // what is asked, as it would be within one plan. The mean course, not what luck leaves: such a plan is an estimate
  // (policy/chain.js)
  const before = id => (input.toward || {})[id] || 0;
  for (const e of entries) {
    const ids = [], add = n => { needs.push(n); ids.push(n.id); };
    // a thing won at a chance per XP gained: the XP the account already has was gained without it and rolls no more
    // (it is at hand in the XP's row, so the need is raised by it); XP still to be given does roll
    const gone = w => (wayUnit(w).of === 'xp' ? (gifts.heldXp || {})[wayUnit(w).skill] || 0 : 0);
    if (e.need.at) {
      for (const a of e.need.at) add({ id: e.id + (e.need.at.length > 1 ? '#' + a.skill : ''), terms: [[xp(a.skill), 1]], atLeast: a.xp !== undefined ? a.xp : xpForLevel(a.level) });
    } else {
      const ways = e.need.ways;
      for (const w of ways) if (w.pool) (pools.get(w.pool.id) || pools.set(w.pool.id, { members: new Set(), ways }).get(w.pool.id)).members.add(e.id);
      const one = ways.length === 1 ? ways[0] : null;
      const chain = one && one.after ? one.after.map(id => byId.get(id)) : [];
      const sameUnit = x => x && x.need.ways && x.need.ways.length === 1 && JSON.stringify(x.need.ways[0].from) === JSON.stringify(one.from);
      const rolls = links => ({ terms: unit(one).map(res => [res, 1]), parts: links.map(x => ({ key: x.id, hazard: rollHazard(x.id, x.need.ways[0]) })) });
      if (one && one.count) add({ id: e.id, terms: unit(one).map(res => [res, 1]), atLeast: Math.max(0, one.count - ((input.counted || {})[e.id] || 0) - before(e.id)) });
      else if (chain.length && chain.every(sameUnit)) {
        // links owned in turn, each from the same kind of roll: the rolls of every link add up
        const links = [e, ...chain], n = links.reduce((t, x) => t + Math.max(0, 1 - before(x.id)) / wayChance(x.need.ways[0]), 0);
        add({ id: e.id, terms: unit(one).map(res => [res, 1]), atLeast: n + gone(one), ...(links.every(x => drawable(x.need.ways[0]) && x.need.ways[0].chance !== null && !x.need.ways[0].pool) ? { draw: rolls(links) } : {}) });
      } else {
        const draw = ways.some(w => w.pool) ? { drop: true } // the pool's own row is the one drawn
          : !ways.every(drawable) ? null
          : one && one.chance !== null ? rolls([e]) : { terms: hazardTerms(e.id, ways), keys: [e.id] };
        const pool = ways.find(w => w.pool);
        add({ id: e.id, terms: termsOf(ways), atLeast: Math.max(0, 1 - before(pool ? 'pool:' + pool.pool.id : e.id)) + ways.reduce((t, w) => t + wayChance(w) * gone(w), 0), ...(draw ? { draw } : {}) });
      }
    }
    entryNeeds.set(e.id, ids);
  }
  // a pool gives one member that is not owned yet per hit: as many hits as members.
  // (A plan says how each pool picks, input.pools: { id: { weights: { member: weight } of ALL its members, owned:
  // [member], any?: a hit can land on an owned member too, next?: what is asked is the next new member, whichever
  // it turns out to be } }, and the need is the hits it takes on average to own the members asked for: all that
  // are left, or the few a plan of some entries alone names, which come when luck has it among the others.)
  const poolHits = (id, p) => {
    const rule = (input.pools || {})[id];
    if (!rule) return p.members.size;
    const w = rule.weights, has = new Set(rule.owned || []), left = Object.keys(w).filter(m => !has.has(m)), asked = [...p.members];
    const sum = ids => ids.reduce((t, m) => t + w[m], 0), total = sum(Object.keys(w));
    if (rule.next) return rule.any ? total / sum(left) : 1;
    if (!rule.any && (asked.length === left.length || asked.length > 16)) return left.length; // all that are left (or nearly: no more than that)
    // (a hit on any member, the members asked for all of one weight: each new one of the k comes at k, k - 1, ... times that weight's share)
    if (rule.any && asked.every(m => w[m] === w[asked[0]])) return asked.reduce((t, _, i) => t + total / (w[asked[0]] * (i + 1)), 0);
    if (asked.length > 20) throw new Error('bound: pool ' + id + ' has too many members to count the hits of');
    // the last of the members asked for: by inclusion and exclusion over the first of each subset of them
    let hits = 0;
    for (let mask = 1; mask < 1 << asked.length; mask++) {
      const part = asked.filter((_, i) => mask & (1 << i)), ws = sum(part), odd = part.length % 2 === 1;
      const first = rule.any ? total / ws : 1 + left.filter(m => !part.includes(m)).reduce((t, m) => t + w[m] / (w[m] + ws), 0);
      hits += odd ? first : -first;
    }
    return hits;
  };
  for (const [id, p] of pools) {
    const draw = p.ways.every(drawable) ? { draw: { terms: hazardTerms('pool:' + id, p.ways), keys: Array.from({ length: p.members.size }, (_, i) => 'pool:' + id + '#' + (i + 1)) } } : {};
    needs.push({ id: 'pool:' + id, terms: termsOf(p.ways), atLeast: Math.max(0, poolHits(id, p) - before('pool:' + id)), ...draw });
  }
  // what comes by the clock in a plan that counts gold (input.gold.perHour: { gold, xp: Alms XP }): with every
  // hour played, whatever is played
  const clock = gold && input.gold.perHour;
  if (clock) for (const c of columns) if (c.hours > 0) {
    c.makes = { ...c.makes };
    if (clock.gold) c.makes[gold] = (c.makes[gold] || 0) + clock.gold * c.hours;
    if (clock.xp) for (const [k, v] of Object.entries(xpMakes('alms', 1, clock.xp * c.hours))) c.makes[k] = (c.makes[k] || 0) + v;
  }
  // (the writ comes by the day, whatever the time is spent on: every column makes the day's share by its hours)
  if (writ && rules.writsPerDay > 0) for (const c of columns) if (c.hours > 0) { c.makes = { ...c.makes }; c.makes[writ] = (c.makes[writ] || 0) + rules.writsPerDay / 24 * c.hours; }
  return { resources, columns, needs, entryNeeds };
}

/**
 * The floor on the hours to a full log that this model proves, and what it rests on:
 * { hours, entries: { covered: [id], omitted: [{ id, open: [resource] }] }, open: Map(resource → why it is open),
 *   rules: [id] the registered rules the covered entries' needs name,
 *   holds: [{ need, hours, resource?, amount?, ids? }] the needs that hold the floor up, largest first (a need on
 *   one resource stands for all `ids` that need less of it), x: Map(column → amount), model }.
 * `active`: economy.js solveEconomy's (the queue's keys are the rows that may be left out).
 */
export function lowerBound(input, { active = null, warm = null } = {}) {
  const model = boundModel(input);
  const r = solveEconomy(model, { active, warm });
  const left = new Map(r.omitted.map(o => [o.id, o.open]));
  const covered = [], omitted = [];
  for (const e of input.entries) {
    const open = [...new Set(model.entryNeeds.get(e.id).flatMap(id => left.get(id) || []))];
    if (open.length) omitted.push({ id: e.id, open }); else covered.push(e.id);
  }
  const open = new Map(Object.entries(model.resources).filter(([, d]) => !d.closed).map(([id, d]) => [id, d.missing || []]));
  const holds = [...r.price].filter(([, h]) => h > 1e-9).map(([need, hours]) => ({ need, hours, ...(r.merged.get(need) || {}) })).sort((a, b) => b.hours - a.hours);
  const own = new Set(covered), rules = new Set();
  for (const e of input.entries) if (own.has(e.id)) for (const id of [...(e.need.rules || []), ...(e.need.ways || []).flatMap(w => w.rules || [])]) rules.add(id);
  return { hours: r.hours, value: r.value, entries: { covered, omitted }, open, holds, rules: [...rules].sort(), x: r.x, model, rows: r.rows, columns: r.columns, rowPrices: r.rowPrices || new Map(), solves: r.solves };
}
