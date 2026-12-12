// The plan at an account's own rates: the floor's programme (bound/model.js) with the rates the account has today
// in place of the best the game ever allows, and with what is left to do from where it stands (held.js).
//
// It is an ESTIMATE for the policy to steer by, never a proof: a policy is judged by the simulator against the
// floor, so what it steers by may be rough. What is rough here, on purpose:
//   - rates stay as they are today for all the play to come (the next levels, tools and boosts are not foreseen:
//     that is the work of the order of milestones); an activity not reached yet is taken as on the day it is
//     reached;
//   - a task is the middle of the size the queue rolls now;
//   - nothing that is still to come as a gift is counted: no quest's XP, lamp or chest, nothing of the Alms path
//     (the floor counts them all at hand, which would lift every skill past its first tiers for free);
//   - every task is walked to (walksOf): the mean route from where a task the game rolls for the account now would
//     be to where the task is rolled, at the account's speed now, and its trips to the bank; the seconds walked pay
//     Vigor XP. A picker that takes the nearer of its offers walks less, one that must wait for an activity to be
//     offered no less; no teleport, no movement potion. The runs of a dungeon and of the Fortress are not walked to.
//     With `walk` false (and where the simulator has no map) no walk is counted, and walking pays Vigor XP for the
//     share of the time walked so far (half, before an hour is played);
//   - a kill on its slay task pays the loot rolls the simulator plays under its readings and the master in use (the
//     floor counts the most any reading and master give);
//   - no fight off a slay task is counted (the floor counts every mob as killed at each respawn beside whatever an
//     hour holds, since nothing proves a least time for such a kill; a plan has no time of its own for them, and
//     counted so they would pay Spirit XP, and with it XP toward the entries of all skills, to every action);
//   - a fight with a mob the account can be sent to and beats is at its own odds (sim/fight.js fightOdds: the mean
//     time of a kill and the HP it costs; HP is what is at hand and what food made gives); a tiered dungeon it can
//     enter and clears is at its own odds too (sim/fight.js raidOdds: the mean time of a clear, failed tries and
//     all, the HP its food heals, and for a Glyph the share of its clears that are fast enough; the ammo and the
//     potion charges of a run are not priced); the Fortress is at the runs of its own party (fortressOf), for
//     what those runs reach; the mobs it cannot beat or reach yet, the dungeons it cannot enter or never clears,
//     what its Fortress runs do not reach and the Barter panel are still at the floor's best-ever figures
//     (`optimistic` names them); the Chaos Dungeon is at the runs of its own party too (chaosOf: a kind of run
//     for each wave it can be reset at), on waves that are an estimate (rule chaos.waves): a band nearly all its
//     runs play in is had by them alone, a band it does not reach so is at the floor's figure;
//   - Luck XP is counted from Lucky tasks alone, at the account's own Lucky chance (the trimmed Luck cape asks
//     400M of it), without the combat XP a Lucky slay task mirrors;
//   - a pool of drops is counted as the simulator plays it (the hits it takes to own the members asked for);
//   - the XP of the processing skills, Bard and Discover is counted from their actions alone (the floor leaves
//     those skills open because crafting and finishing pay XP too; here they are closed so that their work has a
//     price), and the XP of the six attack skills from the damage of fights alone (the floor leaves them open
//     because gems pay it too): the HP of the mobs it kills, paid at its own XP bonuses as on a task that is not
//     Lucky; to either skill of the style it fights with where the play is held to what the account has now
//     (`only`, `now`), to any attack skill in the plan of everything (it is taken to fight as well in another
//     style). Only an account that beats no mob keeps the floor's damage (an hour of hitting at the top rate,
//     every share doubled as on a Lucky task).
// Its row prices say what a thing made is worth in hours of this plan (economy.js worth): work that the plan needs
// is worth its own time, work below what the account could do is worth less.
import { bestEver } from '../bound/best.js';
import { gameBoundInput } from '../bound/game.js';
import { lowerBound } from '../bound/model.js';
import { XP_LEDGER } from '../bound/ledger.js';
import { worth } from '../bound/economy.js';
import { skillingRates } from '../sim/skilling.js';
import { xpBonus } from '../sim/xp.js';
import { respawnSeconds, corruptionChance } from '../sim/slay.js';
import { walkSpeed, bagSlots } from '../sim/walk.js';
import { fightSheet, fightOdds, raidOdds, raidRuns, combatXp } from '../sim/fight.js';
import { fortressOdds } from '../sim/fortress.js';
import { keeping } from '../sim/kept.js';
import { potionOf } from '../sim/potions.js';
import { ammoSaver } from '../sim/ammo.js';
import { fortressBandChance } from '../entries/index.js';
import { chaosBandChance } from '../sim/chaos.js';
import { PLAN } from '../sim/readings.js';
import { registered } from '../rules/register.js';
import { foodSaver } from '../sim/food.js';
import { heldOf } from './held.js';
import { crafting, scrapping, finishing } from '../sim/craft.js';
import { gatesOf as worldGates } from '../entries/world.js';
import { plunderGold, withPurses, coinPurses, almsXp } from '../sim/gold.js';
import { panelSales, panelTrades, panelItems, panelTierCap, PANEL_POOLS } from '../sim/barter.js';
import { leverCost, leverRange } from '../sim/levers.js';

const bests = new WeakMap(); // game → its best-ever figures (they do not change while the game's files do not)
const bestOf = (game, data) => bests.get(game) || bests.set(game, bestEver(game, data)).get(game);

/** The skills whose XP the floor leaves open only because instant crafting or finishing pays it too. */
const BY_ACTIONS = ['cook', 'smith', 'craft', 'imbue', 'brew', 'discover', 'bard'];
/** The fighting skills the floor leaves open because gems pay their XP too: the skills a style's damage can be paid to. */
const attackSkills = G => [...new Set(Object.values(G.COMBAT_STYLE_MAP || {}).flatMap(m => [m.accSkill, m.strSkill]))];

/**
 * The rates of activity `a` for the account of `sim` today: { seconds, double, xpBonus, yield, failXp, lucky, input,
 * scrapDivisor }. An activity above the account's level: its rates on the day it is reached.
 */
export function activityRates(game, sim, a, readings = PLAN) {
  const { G } = game, d = sim.d, at = d.skills[a.skill], was = at.level;
  let r;
  try { if (was < a.level) at.level = a.level; r = skillingRates(d, G, a, readings); } finally { at.level = was; }
  return { seconds: r.seconds, double: r.double, xpBonus: r.xp.success / a.xp - 1, yield: r.success, failXp: (1 - r.success) * r.xp.fail,
    lucky: sim.weights._calcLuckChance(null, a.skill, false), input: a.input || null, scrapDivisor: r.scrapDivisor, ...(a.input ? { save: r.save } : {}) };
}

/**
 * The pixels a task is walked for: the mean route from where the account stands (`from`: Map node → probability) to
 * where the task is rolled (`to`: Map node → probability; `distance(a, b)` the route between two places), and at
 * each such place a trip to the bank and back (`bankTrip(node)` pixels) each time the bag (`bag` slots) fills before
 * the task's end, the mean over the sizes the task can have (`slots`: the slots each fills, every one as likely).
 */
export function taskWalk({ from, to, distance, bankTrip, slots, bag }) {
  const trips = slots.reduce((t, n) => t + Math.max(0, Math.ceil(n / bag - 1e-9) - 1), 0) / slots.length;
  let px = 0;
  for (const [n, pn] of to) {
    let route = 0;
    for (const [f, pf] of from) if (f !== n) route += pf * distance(f, n);
    px += pn * (route + (trips > 0 ? trips * bankTrip(n) : 0));
  }
  return px;
}

/**
 * What a plan counts where its caller does not say: `queue`, whether a task done has to be an option of its row
 * (queueOf), `levers`, whether the levers can be set anew for every row (false: all as they are set now), and
 * `order`, whether the nearest of the rows is taken next (nearestShare; false: the tasks in the order they come). `nodes`, whether a plan with the credits its own tasks earn sets the node levers too (nodeFocus). `small`, whether tasks can be rolled small (smallLevers). A plan with the queue takes three to four times as long to solve; a test or a comparison that is not
 * about the queue can turn it off here for all the plans made after. `quests`, whether a chain does the quests its
 * account can do by the way (chain.js; false: no quest is done but as the step of its own entry).
 */
export const planDefaults = { queue: true, levers: true, order: true, nodes: true, small: true, firsts: true, trades: true, quests: true };

// the queue rows found to hold a plan up, kept by the game (economy.js solveEconomy's `active`)
const rowsKept = new WeakMap();
/**
 * The queue's keys whose rows a plan of `game` is solved with: those that an answer broke before (few of some
 * hundreds hold anything up, and the same ones from plan to plan). Every plan and step of a chain passes it to
 * its solve, which adds to it; the answers are those of the whole programmes.
 */
export const planRows = game => rowsKept.get(game) || rowsKept.set(game, new Set()).get(game);

// the answer of the last plan of all that is left, kept by the game (economy.js solveEconomy's `warm`)
const warmKept = new WeakMap();
/**
 * Where a plan of all that is left to an account of `game` begins its solve: the answer of the last such plan
 * (of this account or of one a step further), kept from solve to solve. Plans that differ by a step share most
 * of their answer, so the next one is a few pivots from the last; the answers are those of solves from nothing.
 */
export const planWarm = game => warmKept.get(game) || warmKept.set(game, {}).get(game);

/**
 * The chance that one option of a row is a thing, from the weights its roll goes by (sim/queue.js rollWeights:
 * { skills: [[skill, weight]], activities: Map skill → [{ key, level, weight }] }, and `mobs`: [{ taskId, level,
 * weight }] of one master) and the account's levels (`level(skill)`): Map of 'skill:<id>' → the skill's share of
 * the rolls, 'skill/activity' → the activity's (the skill's share by the activity's among the activities at the
 * skill's level), 'mob:<id>' → the mob's among the master's mobs at the Slay level. One not reached yet is taken as
 * on the day it is reached: among those at its own level.
 */
export function optionShares({ skills = [], activities = new Map(), mobs = [] }, level) {
  const out = new Map(), total = skills.reduce((t, [, w]) => t + w, 0);
  const among = (list, x, at) => { const top = Math.max(x.level, at); return x.weight / list.reduce((t, y) => t + (y.level <= top ? y.weight : 0), 0); };
  for (const [skill, w] of skills) {
    const acts = activities.get(skill) || [];
    out.set('skill:' + skill, w / total);
    for (const a of acts) out.set(a.key, w / total * among(acts, a, level(skill)));
  }
  for (const m of mobs) out.set('mob:' + m.taskId, among(mobs, m, level('slay')));
  return out;
}

const FOCUSED = new WeakMap(); // game → Map(the levers, the member, the credits → leverFocus's setting): queueOf

/** The chance that a row with `n` options of a thing's kind has the thing (each option is it at chance `p`), with one more such option at chance `extra`. */
export const rowChance = (p, n, extra = 0) => 1 - (1 - p) ** n * (1 - extra * p);

/**
 * Levers set for one thing of a roll: `positions` (Map id → lever position now) of all the things the roll chooses
 * among, `target` the one wanted, `budget` the credits of their pool not spent, `cost(position)` what a lever at a
 * position has cost, `weight(position)` its weight in the roll, `min` and `max` the ends of a lever. What the
 * levers cost now is given back (lowering a lever gives its credits back), and from all at 0 the next pip is, each
 * time, the one that adds most to the target's share of the roll for a credit: the target's up or another's down,
 * while one can be paid. Returns Map id → position. A rule of thumb, not the best setting proven: any setting it
 * names can be paid, so a plan by it can be played.
 */
export function leverFocus({ positions, target, budget, cost, weight, min, max }) {
  if (!positions.has(target)) throw new Error('leverFocus: ' + target + ' is not among the levers');
  const at = new Map([...positions.keys()].map(id => [id, 0]));
  let left = budget;
  for (const n of positions.values()) left += cost(n);
  // (a lever's weight at a position is asked for again with every pip tried: each is asked of `weight` once)
  const weights = new Map(), weigh = n => { let w = weights.get(n); if (w === undefined) weights.set(n, w = weight(n)); return w; };
  const share = () => { let total = 0; for (const n of at.values()) total += weigh(n); return weigh(at.get(target)) / total; };
  for (;;) {
    const now = share();
    let best = null;
    for (const [id, n] of at) {
      const to = id === target ? n + 1 : n - 1;
      if (to < min || to > max) continue;
      const price = cost(to) - cost(n);
      if (price > left + 1e-9) continue;
      at.set(id, to);
      const rate = (share() - now) / price;
      at.set(id, n);
      if (!best || rate > best.rate * (1 + 1e-12)) best = { id, to, price, rate };
    }
    if (!best) return at;
    at.set(best.id, best.to);
    left -= best.price;
  }
}

/**
 * The queue of the account of `sim` for a plan (bound/model.js input.queue), for the activities and mobs of
 * `input`: the rows and reroll credits at hand (none with `spent`: a step of a chain would have them anew at every
 * step), the credits a finished task and an hour bring, and what a new row offers. A row is in two parts, each
 * rolled a way of its own (lanes): its skilling options (two on the Skilling lane, one on the Slay lane) and its
 * mobs (one and two) of a slay master (with `now`: the masters the account can use today), one more option of
 * the lane's kind at the Fourth Option's chance; a reroll is two new options of the lane's kind for the lane's price.
 * A way of the skilling options offers, for each skill, the chance that the row has a task of the skill (key
 * 'skill:<id>', which holds the skill's tasks) and the options of the skill it brings on average ('opt:<id>');
 * a way of the mobs offers its master's mob options ('opt:mob:<master>'). Each such option is then rolled within
 * its skill or master (within): by the activity or mob weights, which give each activity or mob its share.
 *
 * Levers (`levers`; without: all as they are set now): the levers can be moved before every roll, and lowering one
 * gives its credits back, so each row can be rolled under a setting of its own. The skilling options have a way
 * with the skill levers as set and one for each skill of the plan with the skill levers set for it (leverFocus,
 * within the shared pool's credits and what the skill levers hold now; Quests and Luck stay). The options of a
 * skill are rolled with its activity weight levers as set, or set for one activity of the plan (leverFocus within
 * the skill's own pool and what those levers hold now), and a master's mob options likewise from the Slay pool.
 * The pools are today's, and `credits` ({ shared, own: { skill } }) more where the caller says so: they grow by the
 * level and the finished task. An activity or mob not reached yet is rolled as on the day it is reached: among
 * those at its own level.
 * On the side of too few hours: the options are counted on average, as if no row had the same activity twice or
 * two wanted ones (the row of all tasks and the skills' rows hold that back in part). Left out: the Quests share
 * of a roll, the death's row, a row of four options at a reroll, the quantity and node levers.
 */
function queueOf(game, sim, input, { spent, now, levers = true, credits = null, small = null, reserved = null }) {
  const G = game.G, q = sim.queue;
  if (!q.rollWeights) return null;
  const level = skill => (sim.account.skills[skill] ? sim.account.skills[skill].level : 1);
  const roll = q.rollWeights(), fourth = q.extraOption || 0, more = credits || {}, had = levers && sim.skillCredits && roll.positions ? sim.skillCredits : null;
  const pools = had && { shared: had.shared + (more.shared || 0), own: Object.fromEntries(Object.keys(had.own).map(skill => [skill, had.own[skill] + ((more.own || {})[skill] || 0)])) };
  const [low, high] = leverRange(G, 'weight'), weightOf = n => G.effectiveWeight(n), within = [];
  // (the levers set for one member of a roll hang on the positions, the credits and the member alone: the plans of
  // one account state ask the same settings again and again, so each is worked out once for a game)
  const focused = FOCUSED.get(game) || FOCUSED.set(game, new Map()).get(game);
  const focus = (positions, target, budget, mult) => {
    const key = target + '|' + budget + '|' + mult + '|' + [...positions].map(([id, n]) => id + ':' + n).join();
    let to = focused.get(key);
    if (!to) { if (focused.size >= 50000) focused.clear(); focused.set(key, to = leverFocus({ positions, target, budget, cost: n => leverCost(G, 'weight', n), weight: n => G.effectiveWeight(n * mult), min: low, max: high })); }
    return to;
  };
  // The ways the options of one roll (`list`: a skill's activities or a master's mobs, each { level, weight,
  // position, mult }) are rolled within it, for the members of the plan (`wanted`): as the levers are, and set
  // for each wanted member with the `credits` of its pool. `of`: the key of the options; `at`: the account's level.
  const rolledWithin = (id, of, list, idOf, keyOf, at, credits, wanted) => {
    const among = x => { const top = Math.max(x.level, at); return list.filter(y => y.level <= top); };
    const set = {};
    for (const x of wanted) set[keyOf(x)] = x.weight / among(x).reduce((t, y) => t + y.weight, 0);
    within.push({ id, of, offers: set });
    if (!pools) return;
    for (const x of wanted) {
      const group = among(x);
      if (group.length < 2) continue;
      const positions = new Map(group.map(y => [idOf(y), y.position]));
      const to = focus(positions, idOf(x), credits || 0, x.mult);
      if (![...to].some(([member, n]) => n !== positions.get(member))) continue;
      const pips = y => G.effectiveWeight(to.get(idOf(y)) * y.mult), total = group.reduce((t, y) => t + pips(y), 0), offers = {};
      for (const y of group) if (wanted.includes(y)) offers[keyOf(y)] = pips(y) / total;
      within.push({ id: id + ':' + idOf(x), of, offers });
    }
    // rolled small (`small`: { key: the quantity lever's position }): a setting with the member's quantity lever
    // down and the weight levers set for it from the credits that leaves; its option of the member is the small
    // task ('key@small'), the other members' are as they are
    for (const x of wanted) {
      const lever = small && small[keyOf(x)];
      if (!(lever < 0)) continue;
      const group = among(x), positions = new Map(group.map(y => [idOf(y), y.position]));
      const left = Math.max(0, (credits || 0) - ((reserved && reserved[x.key && x.key.split('/')[0]]) || 0) - leverCost(G, 'quantity', lever));
      const to = group.length < 2 ? positions : focus(positions, idOf(x), left, x.mult);
      const pips = y => G.effectiveWeight(to.get(idOf(y)) * y.mult), total = group.reduce((t, y) => t + pips(y), 0), offers = {};
      for (const y of group) if (wanted.includes(y)) offers[keyOf(y) + (y === x ? '@small' : '')] = pips(y) / total;
      within.push({ id: id + ':' + idOf(x) + ':small', of, offers });
    }
  };
  const inPlan = new Set(input.activities.map(a => a.skill + '/' + a.id)), skillsOf = [...new Set(input.activities.map(a => a.skill))].filter(skill => roll.activities.has(skill));
  for (const skill of skillsOf) { const acts = roll.activities.get(skill); rolledWithin(skill, 'opt:' + skill, acts, y => y.key.slice(skill.length + 1), y => y.key, level(skill), pools && pools.own[skill], acts.filter(y => inPlan.has(y.key))); }
  // what `n` skilling options (one more at chance `extra`) offer, rolled by the skill weights `weights` ([[skill, weight]])
  const skilling = (weights, n, extra) => {
    const total = weights.reduce((t, [, w]) => t + w, 0), share = new Map(weights.map(([skill, w]) => [skill, w / total])), out = {};
    for (const skill of skillsOf) { out['skill:' + skill] = rowChance(share.get(skill) || 0, n, extra); out['opt:' + skill] = (n + extra) * (share.get(skill) || 0); }
    return out;
  };
  const settings = [{ id: '', weights: roll.skills }]; // the settings of the skill levers: as they are, and for each skill of the plan
  if (pools) {
    const positions = new Map(roll.skills.map(([skill]) => [skill, roll.positions[skill] || 0])), [lo, hi] = leverRange(G, 'skill');
    for (const skill of skillsOf) {
      const to = leverFocus({ positions, target: skill, budget: pools.shared || 0, cost: n => leverCost(G, 'skill', n), weight: weightOf, min: lo, max: hi });
      if ([...to].some(([id, n]) => n !== positions.get(id))) settings.push({ id: ':' + skill, weights: [...to].map(([id, n]) => [id, weightOf(n)]) });
    }
  }
  const mobsOf = new Set(input.encounters.map(m => m.taskId)), none = Object.fromEntries([...mobsOf].map(id => ['mob:' + id, 0])); // (every mob of the plan is a key, offered or not)
  const lanes = [{ id: 'skills', parts: ['skilling:skills', 'mob:skills'] }, { id: 'slay', parts: ['skilling:slay', 'mob:slay'] }], ways = [], rerolls = [];
  for (const s of settings) {
    ways.push({ id: 'skills' + s.id, part: 'skilling:skills', offers: skilling(s.weights, 2, fourth) }, { id: 'slay' + s.id, part: 'skilling:slay', offers: skilling(s.weights, 1, 0) });
    rerolls.push({ id: 'skills' + s.id, cost: G.REROLL_COST, offers: { ...skilling(s.weights, 2, 0), ...none } });
  }
  for (const tier of game.slayTiers || []) {
    if (now && level('slay') < tier.levelMin) continue;
    const list = q.mobWeights(tier.id), of = 'opt:mob:' + tier.id;
    rolledWithin('mob@' + tier.id, of, list, y => y.taskId, y => 'mob:' + y.taskId, level('slay'), pools && pools.own.slay, list.filter(y => mobsOf.has(y.taskId)));
    ways.push({ id: 'skills@' + tier.id, part: 'mob:skills', offers: { [of]: 1 } }, { id: 'slay@' + tier.id, part: 'mob:slay', offers: { [of]: 2 + fourth } });
    rerolls.push({ id: 'slay@' + tier.id, cost: G.SLAY_REROLL_COST, offers: { [of]: 2 } });
  }
  return { rows: spent ? 0 : q.rowCount(), lanes, ways, rerolls, within,
    credits: { held: spent ? 0 : sim.credits || 0, perTask: { ...input.rules.creditsPerTask }, perHour: G.THANKS_REWARD_REROLL_CREDITS / (G.THANKS_REWARD_COOLDOWN_MS / 3600000) } };
}

/**
 * The nearest of the rows next: the share of the mean route between two tasks that is walked a task when the
 * account, with `rows` tasks waiting (one of each row), always takes the nearest to where it stands, and a new one
 * comes for the one taken. from: Map place → the chance that a task is there (each new task by it, whatever went
 * before); distance(a, b): the route. Every task that comes is done sooner or later, so the tasks done are those
 * that come; only their order is chosen. Measured by playing that rule for `steps` tasks (after a tenth as many
 * to settle) with numbers that are the same from call to call: an ESTIMATE of that rule's mean, good to about a
 * part in a hundred, and the rule itself a simple one (a better order may walk less). 1 with one row or one place.
 */
export function nearestShare({ from, distance, rows, steps = 200000 }) {
  const places = [...from].filter(([, p]) => p > 0), n = places.length, k = Math.max(1, Math.floor(rows));
  if (n < 2 || k < 2) return 1;
  const total = places.reduce((t, [, p]) => t + p, 0), cum = new Float64Array(n), D = new Float64Array(n * n);
  let run = 0, mean = 0;
  places.forEach(([, p], i) => { cum[i] = run += p / total; });
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { const px = i === j ? 0 : distance(places[i][0], places[j][0]); D[i * n + j] = px; mean += places[i][1] * places[j][1] * px / (total * total); }
  if (!(mean > 0)) return 1;
  let seed = 0x9e3779b9; // (a fixed walk of numbers: Mulberry32)
  const uniform = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const draw = () => { const u = uniform(); let lo = 0, hi = n - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] > u) hi = mid; else lo = mid + 1; } return lo; };
  const waiting = Int32Array.from({ length: k }, draw), settle = Math.ceil(steps / 10);
  let at = draw(), walked = 0;
  for (let i = 0; i < steps + settle; i++) {
    let next = 0;
    for (let j = 1; j < k; j++) if (D[at * n + waiting[j]] < D[at * n + waiting[next]]) next = j;
    if (i >= settle) walked += D[at * n + waiting[next]];
    at = waiting[next]; waiting[next] = draw();
  }
  return walked / steps / mean;
}

/**
 * Node levers set for the walks of some activities of one skill: `activities` ([{ tasks, nodes: [ids] }]: a task
 * of one is rolled at one of its places by the levers' weights), `route(id, activity)` the walk of one of its
 * tasks at a place (the way there, and its own trips to the bank from there), `budget` the
 * credits there are for it, `cost(id, position)` what a place's lever at a position has cost (a node lever is free
 * up to its bank's diary tier), `weight(position)` its weight in the roll, `min` and `max` the ends of a lever.
 * From all at 0 the next pip is, each time, the one that saves most route for a credit (a pip that costs nothing
 * first), a place's lever up or down, while one saves anything and can be paid. Returns Map id → position. A rule
 * of thumb like leverFocus, not the best setting proven: any setting it names can be paid.
 */
export function nodeFocus({ activities, route, budget, cost, weight, min, max }) {
  const levers = new Map();
  for (const a of activities) for (const n of a.nodes) levers.set(n, { min, max, cost: at => cost(n, at) });
  const walked = at => { let all = 0; for (const a of activities) { let w = 0, px = 0; for (const n of a.nodes) { const x = weight(at.get(n)); w += x; px += x * route(n, a); } all += a.tasks * px / w; } return all; };
  return pipFocus({ levers, budget, walked });
}

/**
 * Levers set pip by pip for what they save: `levers` (Map id → { min, max, cost(position): what the lever at a
 * position has cost }), `budget` the credits there are, `walked(at)` what is to be made small, of the positions
 * (Map id → position). From all at 0 the next pip is, each time, the one that saves most for a credit (a pip that
 * costs nothing or gives credits back first, the one of them that saves most), one lever one pip up or down
 * within its ends, while a pip saves anything and can be paid. Returns Map id → position. A rule of thumb, not
 * the best setting proven: any setting it names can be paid.
 */
export function pipFocus({ levers, budget, walked }) {
  const at = new Map([...levers.keys()].map(id => [id, 0]));
  let left = budget;
  for (;;) {
    const now = walked(at);
    let best = null;
    for (const [id, lever] of levers) for (const to of [at.get(id) + 1, at.get(id) - 1]) {
      if (to < lever.min || to > lever.max) continue;
      const n = at.get(id), price = lever.cost(to) - lever.cost(n);
      if (price > left + 1e-9) continue;
      at.set(id, to);
      const saved = now - walked(at);
      at.set(id, n);
      if (!(saved > 1e-12 * Math.abs(now))) continue;
      const rate = price > 1e-12 ? saved / price : Infinity;
      if (!best || rate > best.rate * (1 + 1e-12) || (rate === best.rate && saved > best.saved * (1 + 1e-12))) best = { id, to, price, rate, saved };
    }
    if (!best) return at;
    at.set(best.id, best.to);
    left -= best.price;
  }
}

// the routes of a game's map, kept by the game (they hang on its paths alone), and the shares of nearestShare by the rows and the places
const routes = new WeakMap(), orders = new WeakMap();
/**
 * The walk of every task of the account of `sim`, in seconds a task: { activity: { 'skill/activity': seconds },
 * mobs: { taskId: seconds } }, or null where the simulator has no map. The account is taken to stand where a
 * skilling task the game rolls for it now would be (the queue's own odds, levers and all): it has just ended a
 * task, and nothing is said of how well it picks by place. A task is rolled at its activity's nodes by the node
 * levers; it is walked at the account's speed now, with no potion and no teleport; the bag is banked each time it
 * fills before the end (by the item, or by the cooldown where an input is carried), for each size as likely.
 */
function walksOf(game, sim, rates, fights, { order = true, nodes: asked = null, small = null } = {}) {
  const d = sim.d;
  if (!d.nodesData || !d.pathsData || !sim.queue.nodeOdds) return null;
  const kept = routes.get(game) || routes.set(game, new Map()).get(game);
  const distance = (a, b) => { const k = a + '>' + b; let px = kept.get(k); if (px === undefined) kept.set(k, px = d.getPathDistance(a, b)); return px; };
  const nodes = new Map(d.nodesData.map(n => [n.id, n])), bankTrip = n => { const at = nodes.get(n); return at && at.type !== 'bank' ? 2 * (at.nearestBankDistance || 0) : 0; };
  const from = new Map();
  for (const [k, p] of sim.queue.skillingOdds()) { const n = k.slice(k.indexOf('@') + 1); from.set(n, (from.get(n) || 0) + p); }
  const speed = rates.walk.pixelsPerSecond, toHere = new Map(); // node → the mean route to it
  const mean = n => { let px = toHere.get(n); if (px === undefined) toHere.set(n, px = taskWalk({ from, to: new Map([[n, 1]]), distance, bankTrip, slots: [0], bag: 1 })); return px; };
  // levers for the walks (`nodes`: { tasks: { 'skill/activity': tasks of a plan }, credits: { skill: the credits
  // there are for it }, worth?: { 'skill/activity': hours a task is worth beyond its actions } }): each skill's
  // node levers and the quantity levers of its activities with tasks, set pip by pip for what is walked (pipFocus),
  // from all at 0 with what they hold now given back. A bigger task is fewer walks an action (and more trips to
  // the bank within it); a task worth more than its walk is not made bigger, and none is made smaller here. The
  // tasks are then rolled by the node levers, where the account stands too
  let set = null, sizes = null, oddsOf = key => sim.queue.nodeOdds(key);
  // (the nearest of the rows next: nearestShare of the places tasks are rolled at, kept by the game)
  const shareOf = () => {
    if (!order || !sim.queue.rowCount) return 1;
    const seen = orders.get(game) || orders.set(game, new Map()).get(game), rows = sim.queue.rowCount(), k = rows + '|' + [...from].map(([n, p]) => n + ':' + p.toPrecision(6)).join();
    let share = seen.get(k);
    if (share === undefined) seen.set(k, share = nearestShare({ from, distance, rows }));
    return share;
  };
  // (the trips to the bank within a task of an activity: one each time the bag fills before the end, each size as
  // likely; `lever`: with its quantity lever there, not as it is set)
  const tripsOf = (key, lever) => {
    const r = rates.activity[key], range = sim.queue.sizeRange(key, lever), slots = [];
    for (let q = range.min; q <= range.max; q++) slots.push(r.input ? q / (r.yield * (1 + r.double)) : q);
    return slots.reduce((t, n) => t + Math.max(0, Math.ceil(n / rates.bag - 1e-9) - 1), 0) / slots.length;
  };
  const middle = (key, lever) => { const r = sim.queue.sizeRange(key, lever); return (r.min + r.max) / 2; };
  if (asked) {
    const G = game.G, [low, high] = leverRange(G, 'node'), floor = id => (sim.nodeFloor ? sim.nodeFloor(id) : 0), held = sim.levers || {}, bySkill = new Map(), weight = n => G.effectiveWeight(n);
    set = new Map(); sizes = new Map();
    const before = shareOf(); // (the way to a place by the share as it is before the levers move)
    for (const [key, a] of sim.log.world.activities) {
      if (!(a.nodes && a.nodes.length && asked.tasks[key] > 0)) continue;
      const top = leverRange(G, 'quantity', { processing: a.kind === 'processing' })[1], by = [];
      for (let q = 0; q <= top; q++) by.push({ size: middle(key, q), trips: tripsOf(key, q) });
      (bySkill.get(a.skill) || bySkill.set(a.skill, []).get(a.skill)).push({ key, a, by, top, actions: asked.tasks[key] * middle(key), worth: ((asked.worth && asked.worth[key]) || 0) * 3600 * speed });
    }
    for (const [skill, acts] of bySkill) {
      const levers = new Map(), was = (held.activities && held.activities[skill]) || {};
      let budget = (asked.credits && asked.credits[skill]) || 0;
      for (const x of acts) {
        for (const n of x.a.nodes) levers.set(n, { min: low, max: high, cost: at => leverCost(G, 'node', at, floor(n)) });
        levers.set('quantity:' + x.key, { min: 0, max: x.top, cost: at => leverCost(G, 'quantity', at) });
        budget += leverCost(G, 'quantity', (was[x.a.id] && was[x.a.id].quantity) || 0);
      }
      for (const [id, n] of Object.entries((held.nodes && held.nodes[skill]) || {})) budget += leverCost(G, 'node', n, floor(id));
      // (what the skill's tasks walk, less what the tasks themselves are worth, in pixels at the account's speed)
      const walked = at => {
        let all = 0;
        for (const x of acts) {
          const q = x.by[at.get('quantity:' + x.key)];
          let w = 0, px = 0;
          for (const n of x.a.nodes) { const y = weight(at.get(n)); w += y; px += y * (before * mean(n) + q.trips * bankTrip(n)); }
          all += x.actions / q.size * (px / w - x.worth);
        }
        return all;
      };
      const at = pipFocus({ levers, budget, walked });
      set.set(skill, new Map([...at].filter(([id]) => !id.startsWith('quantity:'))));
      for (const x of acts) sizes.set(x.key, at.get('quantity:' + x.key));
    }
    oddsOf = key => {
      const a = sim.log.world.activities.get(key), at = set.get(a.skill);
      if (!at) return sim.queue.nodeOdds(key);
      const ws = a.nodes.map(n => G.effectiveWeight(at.get(n) || 0)), total = ws.reduce((t, w) => t + w, 0);
      return new Map(a.nodes.map((n, i) => [n, ws[i] / total]));
    };
    const byKey = new Map();
    for (const [k, p] of sim.queue.skillingOdds()) { const key = k.slice(0, k.indexOf('@')); byKey.set(key, (byKey.get(key) || 0) + p); }
    from.clear(); toHere.clear();
    for (const [key, p] of byKey) for (const [n, pn] of oddsOf(key)) from.set(n, (from.get(n) || 0) + p * pn);
  }
  // the nearest of the rows next (nearestShare): the routes, not the trips to the bank, are shorter by its share
  const share = shareOf();
  const out = { activity: {}, mobs: {}, order: share, nodes: set, quantity: sizes, size: {}, small: {}, smallMobs: {}, written: {} };
  // the Master's Writ, where it is owned: an activity the account has the level for can be written at a place of
  // it that is discovered (sim/queue.js writable; rule queue.writ as the plan reads it: a place the account has
  // stood at), sized by the writ's own quantity lever. A place not stood at yet is no dearer: the account walks
  // there when a task is done, writes the task of a queued row for where it stands, and plays it with no way left
  // to go, which is the walk a task written for that place has anyhow. So every place of the activity counts.
  // `written`: { key: [{ lever, size, walk }] } with the lever at its top and at its bottom, each a task of the
  // middle of that lever's sizes, at the place with the shortest way: the mean route there from where tasks leave
  // the account (not shortened by the choice among rows: the row is given) and that size's trips to the bank
  if (sim.queue.toolsOwned && sim.queue.toolsOwned().includes('writ')) {
    const G = game.G;
    for (const w of sim.queue.writable()) {
      const a = sim.log.world.activities.get(w.activity);
      if (!(a.nodes && a.nodes.length) || !rates.activity[w.activity]) continue;
      out.written[w.activity] = [G.LEVER_MAX, a.kind === 'processing' ? G.PROCESSING_LEVER_MIN : G.LEVER_MIN].map(lever => {
        const trips = tripsOf(w.activity, lever);
        return { lever, size: middle(w.activity, lever), walk: Math.min(...a.nodes.map(n => mean(n) + trips * bankTrip(n))) / speed };
      });
    }
  }
  for (const [key, a] of sim.log.world.activities) {
    if (!a.nodes || !a.nodes.length) continue;
    const lever = sizes && sizes.has(key) ? sizes.get(key) : undefined, trips = tripsOf(key, lever);
    if (lever !== undefined) out.size[key] = middle(key, lever);
    let px = 0;
    for (const [n, pn] of oddsOf(key)) px += pn * (share * mean(n) + trips * bankTrip(n));
    out.activity[key] = px / speed;
    // (rolled small, `small`: { key: the quantity lever's position }: the task's size there and its walk, with the trips of that size)
    if (small && small[key] < 0) {
      const few = tripsOf(key, small[key]);
      let way = 0;
      for (const [n, pn] of oddsOf(key)) way += pn * (share * mean(n) + few * bankTrip(n));
      out.small[key] = { size: middle(key, small[key]), walk: way / speed };
    }
  }
  for (const [id, o] of Object.entries(fights)) {
    if (!o.node) continue;
    out.mobs[id] = share * mean(o.node) / speed;
    // (a mob's task rolled small: fewer kills, the same walk)
    if (small && small['mob:' + id] < 0) out.smallMobs[id] = { size: middle('mob:' + id, small['mob:' + id]), walk: out.mobs[id] };
  }
  // a step of a scroll walked for its own sake: the route from where the account's tasks leave it to the step's
  // spot, a skill node of the map, every one as likely (rule scroll.targets as planned). A step passed on the way
  // to a task is not counted: the plan is too long by those
  const spots = d.nodesData.filter(n => n.type === 'skill');
  out.step = spots.length ? spots.reduce((t, n) => t + mean(n.id), 0) / spots.length / speed : 0;
  return out;
}

/**
 * The share of lives an account has to win against a mob for the mob to count as beaten: all of them. Steven,
 * 2026-12-11: "we don't ever want to die"; "Dying has a real cost"; asked whether a mob counts as beaten only if the
 * character never dies to it in the lives played: "Never dies". (It was 0.95 until then, with no price for a death.)
 */
export const BEATEN = 1;
/** The share of a dungeon's dry runs that have to clear a wave for the account to count as reaching it (a wipe costs nothing: raid.wipe). */
export const CLEARS = 0.95;

const healOf = (game, d) => { const tips = game.newTooltips(d), bonus = tips._computeHealBonus(), mult = tips._computeFoodHealMult(); return item => Math.floor((item.healHP + bonus) * mult + 1e-9); };

/** The HP the account of `sim` has at hand: its own now, and what the food it holds heals. */
export function hpAtHand(game, sim) {
  const d = sim.d, heal = healOf(game, d);
  let hp = sim.vitals ? sim.vitals.hp : 0;
  for (const [id, held] of sim.items) { const item = held > 0 && d.itemsData && d.itemsData[id]; if (item && item.healHP > 0) hp += held * heal(item); }
  return hp;
}

/** The HP to have at hand for a fight that costs `lost` HP on average: a quarter more, for the luck of the blows and the corrupted mob a kill can bring back. */
export const hpAsked = lost => 1.25 * lost;

/**
 * The food auto-eat is given in the odds of a fight: every food the account's levels reach (the activity that makes
 * it, and one that makes its raw), as much of each as a fight asks, bitten by the account's own auto-eat settings.
 * What it holds now is not looked at: the plan prices the food a fight takes, and who sends the account to a fight
 * sees to the food at hand (value.js). Each food with `seconds`: what the account's own activities take today to
 * make one of it (the cooking by the item made, and the raw it takes from the quickest activity that gives it);
 * `saver`: the share of bites that use up no food (rule food.saver).
 */
export function fightFood(game, sim, readings = PLAN) {
  const d = sim.d, heal = healOf(game, d), acts = [...sim.log.world.activities.values()];
  const reached = a => a.level <= (sim.account.skills[a.skill] ? sim.account.skills[a.skill].level : 1);
  const rate = new Map(), rateOf = a => rate.get(a) || rate.set(a, activityRates(game, sim, a, readings)).get(a);
  const perItem = (a, item) => {
    const r = rateOf(a), row = (a.loot || []).find(x => x.itemId === item), total = (a.loot || []).reduce((t, x) => t + x.weight, 0);
    return r.seconds / ((1 + r.double) * r.yield * (row ? row.weight / total : 1));
  };
  const givers = a => acts.filter(b => reached(b) && (b.id === a.input || (b.loot || []).some(r => r.itemId === a.input)));
  const seconds = a => {
    const r = rateOf(a), made = (1 + r.double) * r.yield;
    return r.seconds / made + (a.input ? (1 - (r.save || 0)) / made * Math.min(...givers(a).map(b => perItem(b, a.input))) : 0);
  };
  const foods = acts.filter(a => d.itemsData && d.itemsData[a.id] && d.itemsData[a.id].healHP > 0 && reached(a) && (!a.input || givers(a).length))
    .map(a => ({ id: a.id, heal: heal(d.itemsData[a.id]), seconds: seconds(a) }));
  // (`settings`: the auto-eat settings a fight can be played at: the account's own and the game's, which the tool
  // can set before a fight; of all the settings the game takes, the right food at the game's own wastes next to
  // nothing, so no more are tried)
  const own = { threshold: sim.autoEat.hpThreshold, maxWaste: sim.autoEat.maxWaste }, G = game.G;
  const games = { threshold: G.FOOD_AUTO_EAT_HP_THRESHOLD, maxWaste: G.FOOD_AUTO_EAT_MAX_WASTE_FRACTION };
  const settings = games.threshold === undefined || (games.threshold === own.threshold && games.maxWaste === own.maxWaste) ? [own] : [own, games];
  return { foods, cooldown: game.newTooltips(d)._eatCooldownSeconds(), ...own, settings, saver: foodSaver(d, G, registered('food.saver').value.perSweet) };
}

/**
 * Of the ways a fight can be fed (`options`: [{ killed, cost }]), the one to take: the cheapest of those that beat
 * the mob (BEATEN), the first of two alike; when none beats it, the one that wins most. Returns its index.
 */
export function pickFight(options) {
  let best = 0;
  for (let i = 1; i < options.length; i++) {
    const o = options[i], b = options[best], wins = o.killed >= BEATEN, won = b.killed >= BEATEN;
    if (wins !== won ? wins : wins ? o.cost < b.cost - 1e-12 : o.killed > b.killed + 1e-12) best = i;
  }
  return best;
}

/**
 * The odds of the account of `sim`, as it is geared now, against every mob it can be sent to (its Slay level reaches
 * the mob and the mob's master): { taskId: { seconds, taken, dealt, eaten, killed, lives (sim/fight.js fightOdds),
 * node, skills ({ acc, str }: the two skills the style fought with can pay its damage to) } }. The lives are played
 * as the kills of a slay task: one after the other, with HP carried on and the food its levels reach eaten by
 * auto-eat (fightFood); `killed` is the share of them the account did not die in.
 */
export function fightsOf(game, data, sim, readings = PLAN) {
  const d = sim.d, slayLevel = d.skills.slay ? d.skills.slay.level : 1, fights = {}, food = fightFood(game, sim, readings);
  for (const e of data.encounters) {
    if (!e.isSlay || (e.slayRequired || 1) > slayLevel) continue;
    if (masterLevel(game, e) > slayLevel) continue;
    fights[e.taskId] = fightOf(game, data, sim, e, { food, readings });
  }
  return fights;
}

/**
 * The loadouts the account of `sim` fights with: its own (sim.loadout) first, then for every other family (melee,
 * range, magic: the game's LOADOUT_FAMILY_MAP) the first loadout that holds a weapon of the family:
 * [{ family, loadout }]. The game remembers a loadout for each mob, so a task can be fought with any of them, and a
 * kill pays the attack skills of the family it was fought in alone.
 */
export function styleLoadouts(game, sim) {
  const G = game.G, d = sim.d, worn = d.equipmentLoadouts || {}, out = [{ family: G.loadoutFamily(sim.loadout) || 'melee', loadout: sim.loadout }];
  for (const [family, f] of Object.entries(G.LOADOUT_FAMILY_MAP)) {
    if (family === 'pvp' || out.some(x => x.family === family)) continue;
    const loadout = f.loadouts.find(l => { const w = worn[l] && worn[l].mainhand; return !!w && !!d.itemsData[w] && G.weaponFamily(d.itemsData[w]) === family; });
    if (loadout) out.push({ family, loadout });
  }
  return out;
}

/** fn() with the account of `sim` on loadout `loadout`, put back on its own after. */
export function withLoadout(sim, loadout, fn) {
  const own = sim.loadout;
  if (loadout === own) return fn();
  sim.loadout = loadout;
  if (sim.touch) sim.touch();
  try { return fn(); } finally { sim.loadout = own; if (sim.touch) sim.touch(); }
}

/**
 * The account of `sim` drinks combat potion `potionId` in its fights from now on (sim.drinks: { queue: potion }; a
 * plan's setting, not a potion drunk): the potion is in effect in its queue without end, so the dry fights and
 * runs are played with it, and a plan that counts what things take prices every attack it lasts (currentRates'
 * `potions`) and makes the potion at the Brew panel. One potion a queue: the style's and the defensive one.
 * raidsOnly: the game's own switch, potions in dungeons alone. needed (sim.drinksNeeded): in dungeons alone, and
 * in a tiered dungeon only where the plan finds the clears with them cheaper than the clears without (raidsOf
 * plays each dungeon both ways, raidOptions: the tool flips the game's switch before a run); none in the Chaos
 * Dungeon.
 */
export function drinkAlways(game, sim, potionId, { raidsOnly = false, needed = false } = {}) {
  const p = potionOf(game.G, potionId);
  if (!p || p.field !== 'attacksRemaining') throw new Error('plan: ' + potionId + ' is no combat potion');
  sim.drinks = { ...(sim.drinks || {}), [p.queue]: potionId };
  sim.d.activePotions = { ...(sim.d.activePotions || {}), [p.queue]: [{ potionId, attacksRemaining: 1e12 }] };
  // (the game's own switch, for every combat potion at once: in the fights of slay tasks too, or in raids alone)
  sim.d.combatPotionUse = { combat: !(raidsOnly || needed), raid: true };
  if (needed) sim.drinksNeeded = true; else delete sim.drinksNeeded;
  if (sim.touch) sim.touch();
}

/** fn() with the potions of the account of `sim` left out of its dungeon runs (the game's switch off), put back after. */
export function withoutRaidPotions(sim, fn) {
  const d = sim.d, use = d.combatPotionUse;
  d.combatPotionUse = { ...(use || {}), raid: false };
  if (sim.touch) sim.touch();
  try { return fn(); } finally { if (use === undefined) delete d.combatPotionUse; else d.combatPotionUse = use; if (sim.touch) sim.touch(); }
}

/**
 * What of each potion the account of `sim` drinks (sim.drinks) the charges `spent` ({ queue: charges }) are, `over`
 * taken as the share they are spread over: { potions: { item: n } }, or {} with none. A potion lasts its attacks by
 * the Potion Efficiency of now.
 */
export function potionsOf(game, sim, spent, over = 1) {
  const drinks = sim.drinks || {}, out = {};
  let efficiency = null;
  for (const [queue, n] of Object.entries(spent || {})) {
    if (!drinks[queue] || !(n > 0)) continue;
    if (efficiency === null) efficiency = game.newTooltips(sim.d)._computePotionEfficiency();
    out[drinks[queue]] = n / over / Math.floor(potionOf(game.G, drinks[queue]).lasts * efficiency + 1e-9);
  }
  return Object.keys(out).length ? { potions: out } : {};
}

/** The Slay level of the master whose tasks the mob of encounter `e` is on (Infinity when no master has it). */
export const masterLevel = (game, e) => { const tier = (game.slayTiers || []).find(t => e.taskId.startsWith(t.prefix.toLowerCase() + '_')); return tier ? tier.levelMin : Infinity; };

// What was played for an account is kept by the state it was played in (a stamp of all it hangs on), for the last
// KEPT states of a sim: a builder tries a step, puts the account back and tries the next, and the account put
// back is a state it has been in.
const KEPT = 64;
const keptAt = (kept, sim, stamp, make) => {
  const states = kept.get(sim) || kept.set(sim, new Map()).get(sim);
  let at = states.get(stamp);
  if (at === undefined) at = make(); else states.delete(stamp);
  states.set(stamp, at); // (the state asked last is the last to go)
  if (states.size > KEPT) states.delete(states.keys().next().value);
  return at;
};
// The figures of the fights played, by the sheet they were played on: sheet key → Map(way → fightOdds' figures).
// The SHEETS asked last are kept.
const SHEETS = 20000, sheetsKept = new Map();
const sheetStore = key => {
  let at = sheetsKept.get(key);
  if (at === undefined) at = new Map(); else sheetsKept.delete(key);
  sheetsKept.set(key, at);
  if (sheetsKept.size > SHEETS) sheetsKept.delete(sheetsKept.keys().next().value);
  return at;
};
/**
 * The ways the fight against the mob of encounter `e` can be fed: all the foods of `food` in the bag at the
 * account's own auto-eat setting (auto-eat picks among them), and, where the foods are priced (fightFood's
 * `seconds`), each food worth carrying alone (the one cheapest to make per HP and every one that heals more) at
 * each setting of `food.settings`. Each: fightOdds' figures, `carried` (the food
 * ids), `eat` ({ threshold, maxWaste }), `fed` ({ food id: the bites of a life that use up a food; the HP the lives
 * ended short by is owed with them, in the food cheapest per HP }), `cost` (the seconds of a kill with the making
 * of its food: an estimate to choose by, the plan prices the food itself), and for a style that shoots `shots`
 * ({ item: the ammo its loadout wears, each: what an attack uses up of it }; the fight is played with it at hand).
 */
export function fightOptions(game, data, sim, e, { food = fightFood(game, sim), readings = PLAN } = {}) {
  // (the ammo the loadout wears is at hand: the plan makes it as it is used up, `shots`)
  const wornAmmo = ((sim.d.equipmentLoadouts || {})[sim.loadout] || {}).ammo || null;
  const sheet = fightSheet(sim.d, game.G, game.modules, data.mobTypes[e.mobs[0].mobType], { loadout: sim.loadout, held: id => sim.items.get(id) || (id === wornAmmo ? 1 : 0), readings });
  // (an attack takes one, less what the Arrow or Missile Saver keeps: rules ammo.use, ammo.saver)
  const shots = sheet.ammo ? { item: sheet.ammo, each: 1 - ammoSaver(sim.d, game.G, sim.d.itemsData[sheet.ammo].ammoType, registered('ammo.saver').value.perItem) } : null;
  const priced = food.foods.length > 1 && food.foods.every(f => f.seconds !== undefined);
  const own = { threshold: food.threshold, maxWaste: food.maxWaste }, perHp = f => (f.seconds || 0) / f.heal;
  // (alone: the food cheapest to make per HP and every food that heals more; one that heals less is dearer and bites smaller)
  const least = priced ? food.foods.reduce((a, b) => (perHp(b) < perHp(a) - 1e-12 ? b : a)) : null, alone = priced ? food.foods.filter(f => f.heal >= least.heal) : [];
  // (the odds are kept while the account fights as it did: what its food takes to make moves the choice, not the fight)
  // (kept by the sheet itself, fight.js `key`: an account that differs by what no fight reads, a skilling level or an
  // entry tried, fights as it did. Until 2026-12-12 they were kept by the whole account, and every entry a builder
  // tried had every mob fought anew: seven tenths of a route build's time)
  const store = sheetStore(sheet.key + (readings === PLAN ? '' : JSON.stringify(readings)));
  const shaped = (o, foods, eat, fed, more = {}) => {
    const making = Object.entries(fed).reduce((t, [id, n]) => t + n * (foods.find(f => f.id === id).seconds || 0), 0);
    return { ...o, carried: foods.map(f => f.id), eat, fed, cost: o.killed > 0 ? (o.seconds + making) / o.killed : Infinity, node: e.nodeId, skills: sheet.skills, potionStyle: sheet.potionStyle, ...(shots ? { shots } : {}), ...more };
  };
  const keeps = 1 - (food.saver || 0), full = sheet.maxHp, at = p => ({ threshold: p / 100, maxWaste: own.maxWaste });
  // (the lives of a fight fed `foods` at the setting `eat`, HP carried from life to life; `fed`: the bites that use
  // up a food, with the HP the lives ended short by owed in the food cheapest per HP)
  // (`quick`: asked only whether the account lives through them: the lives end at the first death, and such an
  // answer is kept apart, never read as the fight's figures. One with no death is whole, and kept as such)
  const lived = (key, quick, odds) => {
    if (store.has(key)) return store.get(key);
    if (!quick) return store.set(key, odds(false)).get(key);
    if (store.has(key + '|quick')) return store.get(key + '|quick');
    const o = odds(true);
    store.set(o.stopped ? key + '|quick' : key, o);
    return o;
  };
  const fedBy = (foods, eat, quick = false) => {
    const key = [e.taskId, foods.map(f => f.id + ':' + f.heal).join(','), eat.threshold, eat.maxWaste, food.cooldown].join('|');
    const o = lived(key, quick, untilDeath => fightOdds(game, sheet, { lives: FIGHT_LIVES, readings, untilDeath, food: { ...food, ...eat, foods } }));
    const fed = Object.fromEntries(Object.entries(o.bites).map(([id, n]) => [id, n * keeps]));
    const top = foods.length ? foods.reduce((x, y) => (perHp(y) < perHp(x) ? y : x)) : null;
    if (o.short > 0 && top) fed[top.id] = (fed[top.id] || 0) + o.short / top.heal * keeps;
    return { o, fed, top };
  };
  // (the same fight as slay tasks of the sizes the queue rolls, LATE_SIZES of its range, each entered at full HP:
  // what a task can end below full by, `rest`)
  const range = sim.queue && sim.queue.sizeRange ? sim.queue.sizeRange('mob:' + e.taskId) : null;
  const pair = range ? LATE_SIZES.map(q => Math.round(range.min + q * (range.max - range.min))) : null;
  const tasks = pair ? Array(Math.max(1, Math.round(FIGHT_LIVES / (pair[0] + pair[1])))).fill(pair).flat() : null;
  const asTasks = (foods, p, quick = false) => {
    const key = [e.taskId, 'tasks', tasks.join(','), foods.map(f => f.id + ':' + f.heal).join(','), p, own.maxWaste, food.cooldown].join('|');
    return lived(key, quick, untilDeath => fightOdds(game, sheet, { tasks, readings, untilDeath, food: { ...food, ...at(p), foods } }));
  };
  // FED AS LATE AS IS SAFE, ALWAYS (Steven, 11 December: "auto-eat when we would die but don't over eat. This
  // should be the eating method ALWAYS"; "the lowest safe HP amount. My assumption is that is the monster's max hit
  // vs the character + 1. However, there may be special effects to where you want to eat higher from auto eat
  // timing or extra damage"; "we don't ever want to die"). The setting of a food: the lowest whole percent the
  // game takes (from LATE_LEAST) that is no lower than the hardest blow the mob landed in the lives played (HP above
  // the hardest blow is alive after one) and at which the account never dies in them, HP carried from life to life
  // and task by task. A mob whose blows come faster than bites, or a food that heals less than the blows between two
  // bites, needs a higher setting and gets it. Looked for from the least up by fives (from the hardest blow where
  // that is higher), then by ones under the first safe one. Null where no setting is safe.
  const late = foods => {
    let worst = 0;
    const safe = p => {
      const o = fedBy(foods, at(p), true).o;
      worst = Math.max(worst, o.worst);
      if (o.killed < 1 || p / 100 * full < worst - 1e-9) return false;
      if (!tasks) return true;
      const t = asTasks(foods, p, true);
      worst = Math.max(worst, t.worst);
      return t.killed === 1 && p / 100 * full >= worst - 1e-9;
    };
    let p = LATE_LEAST, from = p;
    while (!safe(p)) {
      if (p >= 100) return null;
      from = p; p = Math.min(100, Math.max(p + 5, Math.ceil(worst / full * 100 - 1e-9)));
    }
    for (let q = from + 1; q < p; q++) if (safe(q)) return q;
    return p;
  };
  // The ways: each food set at its own late setting (at the account's own setting where none is safe: the mob is
  // then beaten or not by the share of lives it loses, BEATEN). And each once more as the HP comes back for nothing
  // (`lean`): a slay task is entered at the HP the account has, and what skilling gave back since the last one is
  // HP its food need not heal: 1 HP a skilling action that works (rule combat.spirit), up to what a task entered at
  // full HP ends below full by (`rest`, by the life, told by the tasks). Its time and food are those of the same
  // lives, less the food that heals `rest`: the plan asks that many such actions of itself, and mixes the two ways
  // where its skilling gives back less.
  const sets = food.foods.length ? [...new Map([food.foods, ...alone.map(f => [f])].map(set => [set.map(f => f.id).join(), set])).values()] : [[]];
  const out = [], leans = [];
  for (const foods of sets) {
    const p = foods.length ? late(foods) : null, eat = p === null ? own : at(p), { o, fed, top } = fedBy(foods, eat);
    out.push(shaped(o, foods, eat, fed));
    if (p === null || !tasks) continue;
    // (no more had back than the food of these lives heals)
    const rest = Math.min(asTasks(foods, p).rest, keeps > 0 ? (fed[top.id] || 0) * top.heal / keeps : 0);
    if (rest > 0) leans.push(shaped(o, foods, eat, { ...fed, [top.id]: Math.max(0, fed[top.id] - rest / top.heal * keeps) }, { lean: true, rest, restTask: rest * tasks.reduce((t, n) => t + n, 0) / tasks.length }));
  }
  // (no dungeon run is started to heal or to cut the wait for the next mob: rule raid.heal, the Automator's own gain)
  return [...out, ...leans];
}
/**
 * The most HP one skilling task, or one dungeon run, can give back that a slay task's food need not heal: no more
 * than a slay task leaves the account below full HP (HP given at full HP is lost: Steven, 2026-12-11, "We can't
 * overheal"), so the most any mob's lean way leaves by the task (`restTask`), and never more than the max HP.
 * Whatever is done between two slay tasks gives back no more than the first of them left missing.
 */
const restMost = (full, mobs) => Math.min(full, Math.max(0, ...Object.values(mobs).flatMap(m => [m, ...(m.ways || [])]).map(w => w.restTask || 0)));
/**
 * The lives a fight's figures are told by. A hundred, as it was until 2026-12-11, told a Feeble Mushroom's food 10%
 * and its time 3% too high on the luck of seed 1 (six seeds of a hundred lives: 1.32 to 1.49 bites a kill; 2,000
 * lives: 1.32 to 1.36; the simulator's own 600 kills: 1.32 to 1.36), and every mob's the same way, as they meet
 * the same luck strike by strike. A thousand is within 1% of three thousand; the rates of an account take 10 s for
 * 3 s. The tasks that tell the HP a task leaves missing are as many kills (pairs of LATE_SIZES).
 */
const FIGHT_LIVES = 1000;
const LATE_SIZES = [0.25, 0.75], LATE_LEAST = 5; // (the game's setting goes from 5% to 100%: rule food.autoEat)

/**
 * fightsOf's odds against the mob of one encounter `e`, whether or not the account can be sent to it; food:
 * fightFood's. The fight is fed the way that makes a kill cheapest while the mob is still beaten (fightOptions,
 * pickFight): the tool puts that food in the bag before the task.
 */
export function fightOf(game, data, sim, e, { food = fightFood(game, sim), readings = PLAN } = {}) {
  // (the lean way is never the one picked: who asks for a fight's figures asks for the fight fed in full)
  const options = fightOptions(game, data, sim, e, { food, readings }), pick = options[pickFight(options.filter(o => !o.lean))];
  // (`ways`: every way of feeding it that beats the mob, the one picked first: the plan chooses among them)
  return { ...pick, ways: [pick, ...options.filter(o => o !== pick && o.killed >= BEATEN)] };
}

/** The food a dungeon's dry runs are played on: the best one the account's levels reach (its item id), or null. */
export function raidFood(game, sim) {
  const d = sim.d, heal = healOf(game, d), level = skill => (sim.account.skills[skill] ? sim.account.skills[skill].level : 1);
  let food = null;
  for (const a of sim.log.world.activities.values()) {
    const item = d.itemsData && d.itemsData[a.id];
    if (item && item.healHP > 0 && a.level <= level(a.skill) && (!food || heal(item) > heal(d.itemsData[food]))) food = a.id;
  }
  return food;
}

const raidsKept = new WeakMap(); // sim → Map(stamp and runs → odds): the dry runs are played once for each state they hang on

/**
 * The odds of the account of `sim`, as it stands, in every tiered dungeon it can enter: { raidId: fight.js raidOdds }
 * by `runs` dry runs each. The runs are played on what the account holds and on a stock of the best food its
 * levels reach (the plan prices the HP a clear eats, so a clear must not fail for the food the account has not
 * made yet). Kept while nothing they hang on changes: levels, gear, potions, the kinds of food and ammo held, and
 * what the account owns (unlocks, pets, capes, the number of log entries).
 */
const BARE_RUNS = 1000;
export function raidsOf(game, data, sim, { runs = 20 } = {}) {
  const d = sim.d, level = skill => sim.account.skills[skill] ? sim.account.skills[skill].level : 1;
  const foods = raidFoods(game, sim), eats = raidEats(game, sim);
  const held = [...sim.items].filter(([id, n]) => n > 0 && d.itemsData && d.itemsData[id] && (d.itemsData[id].healHP > 0 || d.itemsData[id].ammoType)).map(([id]) => id).sort();
  const stamp = JSON.stringify([sim.loadout, d.equipmentLoadouts && d.equipmentLoadouts[sim.loadout], Object.keys(sim.account.skills).map(level), foods.map(f => [f.id, f.heal, f.seconds]), [sim.autoEat.hpThreshold, sim.autoEat.maxWaste], held, [d.activePotions || null, d.combatPotionUse || null, !!sim.drinksNeeded],
    d.collectionsCount || 0, d.unlocks || null, d.pets || null, d.capes || null]);
  return keptAt(raidsKept, sim, runs + '|' + stamp, () => {
  const odds = {};
  for (const r of data.raids || []) {
    if (r.endless || !r.bossWave || (r.slayLevelRequired || 1) > level('slay') || (r.delveLevelRequired || 1) > level('delve')) continue;
    // the cheapest clear: of the foods worth carrying at the game's auto-eat setting first, then of that food
    // (the one that heals most where none clears) at the other settings the tool can set; where nothing clears,
    // the best food's runs at the game's setting
    const cheaper = (best, o) => (o.cleared > 0 && o.cost < best.cost - 1e-12 ? o : best);
    // (with no food at all too, where there is a food to try on: runs that clear so are a way like the others)
    const none = () => raidOptions(game, data, sim, r.id, { runs, foods: [], eats: eats.slice(0, 1) });
    const nones = foods.length ? none() : [];
    const tried = [...raidOptions(game, data, sim, r.id, { runs, foods, eats: eats.slice(0, 1) }), ...nones.filter(o => o.cleared > 0)], first = tried.reduce(cheaper);
    if (first.food) tried.push(...raidOptions(game, data, sim, r.id, { runs, foods: foods.filter(f => f.id === first.food), eats: eats.slice(1) }));
    const pick = tried.reduce(cheaper, first);
    // (`ways`: every way tried that clears, the one picked first: the plan chooses among them)
    // (`bare`: the runs with no food at all and no potion, where there is a food to try on and none of them clears:
    // a try that uses nothing. A run that ends costs the host nothing, rules raid.wipe and raid.instance)
    // (told by many more runs than the others, BARE_RUNS: such a try is short, a tenth of a fed one's time, and
    // where it is the plan's Delve XP the plan's hours are its XP a second. By twenty runs that came out a tenth
    // off, and a Feeble gem on the weapon looked like a loss: 1.158 XP a second against 1.189 before it in the
    // Dire Dungeon at all skills 30, where a thousand runs tell 1.085 against 1.078)
    const few = foods.length ? (sim.drinksNeeded ? withoutRaidPotions(sim, none)[0] : nones[0]) : null;
    const many = () => raidOptions(game, data, sim, r.id, { runs: BARE_RUNS, foods: [], eats: eats.slice(0, 1) });
    const bare = few && few.cleared === 0 && few.xp > 0 ? { ...(sim.drinksNeeded ? withoutRaidPotions(sim, many)[0] : many()[0]), cleared: 0 } : few;
    odds[r.id] = { ...(pick.cleared > 0 ? { ...pick, ways: [pick, ...tried.filter(o => o !== pick && o.cleared > 0)] } : pick), ...(bare && bare.cleared === 0 && bare.xp > 0 ? { bare } : {}) };
  }
  return odds;
  });
}

/**
 * The foods worth carrying into a dungeon, of those the account's levels reach (fightFood's, each with its heal and
 * the seconds its making takes): the one cheapest to make per HP and every one that heals more, the one that heals
 * most first. A food that heals less than the cheapest per HP is left out: it is dearer and bites smaller.
 */
export function raidFoods(game, sim, readings = PLAN) {
  const foods = fightFood(game, sim, readings).foods;
  if (!foods.length) return [];
  const perHp = f => f.seconds / f.heal, cheapest = foods.reduce((a, b) => (perHp(b) < perHp(a) - 1e-12 ? b : a));
  return foods.filter(f => f.heal >= cheapest.heal).sort((a, b) => b.heal - a.heal);
}

/**
 * The auto-eat settings a dungeon run can be played at: the game's own first, the account's own where it is
 * another, and two that eat later (at half and at three tenths of max HP). The tool sets one before a run. Eating
 * later uses the HP the clones start a run with, which no food pays for (rule raid.clones as planned: a clone
 * starts as the host stands); the host's own missing HP at the end is owed (raidOptions' `fed`).
 */
export function raidEats(game, sim) {
  const G = game.G, own = { threshold: sim.autoEat.hpThreshold, maxWaste: sim.autoEat.maxWaste };
  const games = G.FOOD_AUTO_EAT_HP_THRESHOLD === undefined ? own : { threshold: G.FOOD_AUTO_EAT_HP_THRESHOLD, maxWaste: G.FOOD_AUTO_EAT_MAX_WASTE_FRACTION };
  const out = [];
  for (const e of [games, own, { threshold: 0.5, maxWaste: games.maxWaste }, { threshold: 0.3, maxWaste: games.maxWaste }]) if (!out.some(x => x.threshold === e.threshold && x.maxWaste === e.maxWaste)) out.push(e);
  return out;
}

/**
 * The dry runs of tiered dungeon `raidId` on a stock of each food of `foods` (raidFoods) and no other food at each auto-eat setting
 * of `eats` (the game's own alone unless given: raidEats): [fight.js raidOdds' figures with `food` (its id, null
 * with none), `eat` ({ threshold, maxWaste }), `fed` ({ item: what a run uses up of the food, with the HP the host
 * ended short by owed in it: eaten before the next run, less the Food Saver's free bites }) and `cost`: the
 * seconds of a clear with the making of what its runs were fed, failed runs and all (Infinity where no run
 * clears)]. Potions as needed (drinkAlways' `needed`): the runs without them where one of those clears, and the
 * runs with them beside them (a way each: one clear in twenty without is no reason to go without, and a dungeon
 * cleared every time without can still be quicker and cheaper in food with them; `cost` leaves the potions'
 * making out, the plan prices them by `spent`). The account's own setting is left as it was.
 */
export function raidOptions(game, data, sim, raidId, { runs = 20, foods = raidFoods(game, sim), eats = raidEats(game, sim).slice(0, 1) } = {}) {
  const play = food => raidOdds(game, sim, raidId, { runs, stock: food ? { [food.id]: 1000 } : null, only: true });
  const own = sim.autoEat, saver = foodSaver(sim.d, game.G, registered('food.saver').value.perSweet), out = [];
  try {
    for (const eat of eats) {
      sim.autoEat = { ...own, hpThreshold: eat.threshold, maxWaste: eat.maxWaste };
      for (const food of foods.length ? foods : [null]) {
        const dry = sim.drinksNeeded ? withoutRaidPotions(sim, () => play(food)) : null;
        for (const o of dry && dry.cleared > 0 ? [dry, play(food)] : [play(food)]) {
          const fed = Object.fromEntries(Object.entries(o.used).filter(([item]) => sim.d.itemsData[item].healHP > 0));
          // (nothing is owed for the HP the host ends short by: a dungeon's HP is its own, and when a run ends the
          // host's HP is what it was before it, rule raid.instance)
          const making = food ? (fed[food.id] || 0) * food.seconds : 0;
          out.push({ ...o, food: food ? food.id : null, eat, fed, cost: o.cleared > 0 ? (o.seconds + making) / o.cleared : Infinity });
        }
      }
    }
  } finally { sim.autoEat = own; }
  return out;
}

const fortsKept = new WeakMap(); // sim → { parties: Map(the roles' tiers → party), odds: Map(stamp → result) }
const SWAP_SHARES = [0.15, 0.3, 0.5, 0.7, 0.85]; // the shares of a run's time at which the host's change of role is tried (fortressOf)
const partiesFound = new WeakMap(); // game → Map(an account's stamp, tiers and things held → the party its search found)

/**
 * The Fortress runs of the account of `sim` as it stands: { party: { you, clones }, odds (sim/fortress.js
 * fortressOdds by `runs` dry runs), tiers } for the party that pays the most Fortify XP a second (the Fortress
 * cape's 400M XP is by far the most the log asks of the Fortress), or null where it cannot enter or no role is
 * open to it. The party is looked for once for each set of tiers the roles are played at, on the account that
 * first shows them: from one member of every open role, every party one member's role away, or with the host's
 * role and a clone's exchanged, is played three times on the same luck, the best taken while it pays more than
 * half a percent more, and so on until none does; then the host's change of role during a run is looked for. That
 * party is then played wherever the roles stand at those tiers, and the runs of an account are kept: the same
 * account has the same runs again, whatever was looked at in between (the fall of a chain is the difference of
 * two such figures). A rule of thumb: nothing proves that no other party is better, and one party serves every
 * Fortress entry (a Ledger might want another host role than a Banner).
 */
export function fortressOf(game, data, sim, { runs = 20 } = {}) {
  const G = game.G, d = sim.d, raid = (data.raids || []).find(r => r.endless && r.kind === 'skilling');
  const level = skill => (sim.account.skills[skill] ? sim.account.skills[skill].level : 1);
  if (!raid || !sim.fortress || (raid.slayLevelRequired || 1) > level('slay')) return null;
  const tiers = sim.fortressRoles(), roles = Object.keys(tiers);
  if (!roles.length) return null;
  // what its runs hang on: the levels of the roles' skills, of Vigor (walking) and of Fortify, and what the account wears, has taken and owns
  const skills = [...new Set([...Object.values(G.GAUNTLET_ROLES).flatMap(r => [r.gatherSkill, r.processSkill]), 'vigor', 'fortify'])];
  const stamp = JSON.stringify([runs, skills.map(level), d.equipmentLoadouts || null, d.activePotions || null, d.collectionsCount || 0, d.unlocks || null, d.pets || null, d.capes || null, d.raidTrees || null]);
  const kept = fortsKept.get(sim) || fortsKept.set(sim, { parties: new Map(), odds: new Map() }).get(sim);
  if (kept.odds.has(stamp)) return kept.odds.get(stamp);
  const key = JSON.stringify(tiers);
  // (the search is the same play on the same luck for every account that is the same in what the runs hang on and
  // in what it holds, so its party is looked up where one such account has been searched before)
  const found = partiesFound.get(game) || partiesFound.set(game, new Map()).get(game), twin = key + stamp + JSON.stringify([...sim.items].sort());
  if (!kept.parties.has(key) && found.has(twin)) kept.parties.set(key, found.get(twin));
  if (!kept.parties.has(key)) {
    const size = 5, score = party => { const o = fortressOdds(sim, { you: party[0], clones: party.slice(1) }, { runs: 3, seed: 7 }); return o.xp / o.seconds; };
    let party = Array.from({ length: size }, (_, i) => roles[i % roles.length]);
    for (let at = score(party); ;) {
      let best = null;
      const tried = next => { const s = score(next); if (s > (best ? best.s : at * 1.005)) best = { party: next, s }; }; // (by more than the luck of three runs is likely to give)
      for (let i = 0; i < size; i++) for (const role of roles) {
        if (role === party[i]) continue;
        const next = party.slice(); next[i] = role;
        tried(next);
      }
      // (and the host's role exchanged with a clone's: the same roles, another member's own actions. Only the
      // host's actions pay Fortify XP, and no change of one member's role leads from one such party to the other)
      for (const role of new Set(party.slice(1))) {
        if (role === party[0]) continue;
        const next = party.slice(); next[party.indexOf(role, 1)] = party[0]; next[0] = role;
        tried(next);
      }
      if (!best) break;
      party = best.party; at = best.s;
    }
    // the host's change of role (rule fortress.swap; the clones keep theirs): one role, then another from a share
    // of the run's time on, each such pair played six times on the same luck against the party as it is; the best
    // is kept where it pays more than half a percent more. The change takes hold at a turn-in (sim.fortress swaps)
    const fixed = fortressOdds(sim, { you: party[0], clones: party.slice(1) }, { runs: 6, seed: 7 });
    let swap = null, top = fixed.xp / fixed.seconds * 1.005;
    for (const from of roles) for (const to of roles) {
      if (to === from) continue;
      for (const share of SWAP_SHARES) {
        const o = fortressOdds(sim, { you: from, clones: party.slice(1), swaps: [{ at: share * fixed.seconds, to }] }, { runs: 6, seed: 7 });
        if (o.xp / o.seconds > top) { top = o.xp / o.seconds; swap = { from, to, share }; }
      }
    }
    if (swap) party = Object.assign(party.slice(), { swap });
    kept.parties.set(key, party); found.set(twin, party);
  }
  const party = kept.parties.get(key), out = { tiers, party: { you: party[0], clones: party.slice(1) } };
  out.odds = fortressOdds(sim, out.party, { runs });
  // (the change is due at its share of the mean time of this account's own runs without it, and is played only
  // where these runs say it pays: an account of the same tiers and other levels may do better without)
  if (party.swap) {
    const swaps = [{ at: party.swap.share * out.odds.seconds, to: party.swap.to }], odds = fortressOdds(sim, { you: party.swap.from, clones: out.party.clones, swaps }, { runs });
    if (odds.xp / odds.seconds > out.odds.xp / out.odds.seconds) {
      // (`fixed`: the party of one role each and its runs, which the change is measured against)
      Object.assign(out, { fixed: { you: party[0], odds: out.odds }, party: { you: party.swap.from, clones: out.party.clones, swaps }, swap: party.swap, odds });
    }
  }
  if (kept.odds.size >= 2000) kept.odds.delete(kept.odds.keys().next().value); // (played again, an account's runs are the same)
  kept.odds.set(stamp, out);
  return out;
}

/**
 * What one Fortress run of fortressOf's party makes, for the model (bound/model.js `own`): its mean seconds; of
 * each band the hits its cleared waves expect on the ramp the simulator rolls by (entries fortressBandChance),
 * counted only where the host held over the game's least share of the deposits when the wave fell (the model has
 * a band the cheaper way of these runs and the floor's, so a band that a run in twenty rolls once does not stand
 * for the whole of it at that pace, and reaching a band never makes a plan longer); the share of
 * runs that cleared each wave of `reach` and brought in each of the host deposits of `least`; its mean Fortify XP.
 */
export function fortressFigures(game, f, { bands, reach, least }) {
  const G = game.G, runs = f.odds.runs, n = runs.length, min = G.GAUNTLET_LOOT_MIN_CONTRIB || 0;
  const share = test => runs.filter(test).length / n;
  return { seconds: f.odds.seconds,
    hits: Object.fromEntries(bands.map(b => [b, runs.reduce((t, r) => t + r.clears.reduce((u, c) => u + (c.share > min ? fortressBandChance(G, b, c.wave) : 0), 0), 0) / n])),
    reach: Object.fromEntries(reach.map(w => [w, share(r => r.waves >= w)])),
    deposits: Object.fromEntries(least.map(x => [x, share(r => r.deposits >= x)])),
    xp: { fortify: f.odds.xp } };
}

const chaosKept = new WeakMap(); // sim → Map(stamp → result)
// The Chaos Dungeon runs that are stopped early (chaosOf): [the wave, how many runs in all reach it]. A plan resets
// most of its runs at wave 10 or 20, the waves a run is through soonest, and ten runs tell little of them (what a
// run to wave 10 takes with its food was off by an eighth from one ten to the next): so more runs are played that far only.
const CHAOS_EARLY = [[10, 200], [20, 60]];

/**
 * The Chaos Dungeon runs of the account of `sim` as it stands: { raid, runs: [each dry run played to the wipe:
 * play.js raid's result with `clears`, `fell` and `eaten`, the HP its food healed] }, or null where it cannot
 * enter (the raid's levels, the Tablet that opens it: sim.chaosKey). An ESTIMATE twice over: the runs are dry
 * runs on luck of their own, and the waves are made as rule chaos.waves is read. The party is the host on the
 * loadout it fights with and its clones on theirs (sim.clones). `ways`: [{ food, runs }], the runs on a stock of
 * each food worth carrying (raidFoods: the cheapest to make per HP and every one that heals more) and no other, the
 * one that heals most first, with `early`: more runs of the same kind stopped at a wave (`until`; CHAOS_EARLY);
 * `runs` and `food` are the first way's. The plan chooses among the ways: the food that
 * heals most can be one the account all but cannot make (cooked at its Cook level from a raw thing it has only as
 * a rare row of another catch), and runs held to it would wait for that. With no food reached, one way on what
 * the account holds. Kept for each state of what the runs hang on: levels, every loadout, potions, the foods
 * played on, the kinds of food and ammo held, and what the account owns.
 */
export function chaosOf(game, data, sim, { runs = 10, early = CHAOS_EARLY } = {}) {
  const d = sim.d, raid = (data.raids || []).find(r => r.endless && r.kind !== 'skilling');
  const level = skill => (sim.account.skills[skill] ? sim.account.skills[skill].level : 1);
  if (!raid || (raid.slayLevelRequired || 1) > level('slay') || (raid.delveLevelRequired || 1) > level('delve')) return null;
  if (sim.chaosKey && !sim.book.owned.has(sim.chaosKey)) return null;
  const heal = healOf(game, d), foods = raidFoods(game, sim);
  const held = [...sim.items].filter(([id, n]) => n > 0 && d.itemsData && d.itemsData[id] && (d.itemsData[id].healHP > 0 || d.itemsData[id].ammoType)).map(([id]) => id).sort();
  const stamp = JSON.stringify([runs, early, [sim.autoEat.hpThreshold, sim.autoEat.maxWaste], sim.loadout, sim.clones || null, d.equipmentLoadouts || null, Object.keys(sim.account.skills).map(level), foods.map(f => [f.id, f.heal]), held, [d.activePotions || null, d.combatPotionUse || null, !!sim.drinksNeeded],
    d.collectionsCount || 0, d.unlocks || null, d.pets || null, d.capes || null, d.raidTrees || null]);
  const kept = chaosKept.get(sim) || chaosKept.set(sim, new Map()).get(sim);
  if (kept.has(stamp)) return kept.get(stamp);
  // (potions as needed, drinkAlways' `needed`, are for the tiered dungeons: none here)
  // (the runs stopped early: run numbers after the ones played out, the deepest stop first, each with its `until`)
  const stops = [...early].sort((a, b) => b[0] - a[0]);
  const play = food => () => {
    const fed = food ? { stock: { [food]: 100000 }, only: true } : {}, out = { food, runs: raidRuns(game, sim, raid.id, { runs, ...fed }), early: [] };
    let from = runs;
    for (const [until, reach] of stops) if (reach > from) { out.early.push(...raidRuns(game, sim, raid.id, { runs: reach - from, from, until, ...fed }).map(r => ({ ...r, until }))); from = reach; }
    return out;
  };
  const ways = (foods.length ? foods.map(f => f.id) : [null]).map(food => (sim.drinksNeeded ? withoutRaidPotions(sim, play(food)) : play(food)()));
  for (const w of ways) for (const r of [...w.runs, ...w.early]) r.eaten = Object.entries(r.used).reduce((t, [item, n]) => t + (d.itemsData[item].healHP > 0 ? n * heal(d.itemsData[item]) : 0), 0);
  const out = { raid: raid.id, food: ways[0].food, runs: ways[0].runs, ways };
  if (kept.size >= 2000) kept.delete(kept.keys().next().value);
  kept.set(stamp, out);
  return out;
}

/**
 * What the Chaos Dungeon runs of chaosOf make for the model (bound/model.js: several kinds of `own` run): a kind
 * for each wave a run can be reset at (every `every` waves up to the deepest one a run cleared; a run wiped before
 * that wave is over when it is wiped) and one played to the wipe, `as` the wave or 'wipe'. Each: its mean seconds;
 * `kills`: of each band the hits its kills expect, `chance(band, wave)` a kill the host stood for, the kills of the
 * wave it fell in too; `reach`: the share of runs that cleared each wave of `reach`, and under 'wave<ms' the share
 * that cleared a wave of `timed` in under its time; its mean Delve XP; `hp`: the HP its food healed, a run's by the
 * bites taken so far; `food`: of the food the runs were played on (c.food), what they used up, the same way.
 * `c.early`: runs stopped at a wave (`until`), which count with the others for every kind reset by that wave.
 * `short`: the HP the host is short of full when a run of the kind ends (none where it is down: it comes back full).
 */
export function chaosFigures(c, { bands, chance, reach = [], timed = [], every = 10 }) {
  const deep = Math.max(0, ...c.runs.map(r => r.clears.length));
  const kinds = [];
  for (let w = every; w <= deep; w += every) kinds.push(w);
  kinds.push('wipe');
  return kinds.map(as => {
    // (the runs stopped early, c.early, are more runs of the kinds reset by the wave they were stopped at)
    const runs = as === 'wipe' || !c.early ? c.runs : [...c.runs, ...c.early.filter(r => r.until >= as)], n = runs.length;
    const mean = of => runs.reduce((t, r) => t + of(r), 0) / n;
    // a run of this kind ends with the clear of wave `as`, or where it was wiped
    const end = r => (as !== 'wipe' && r.clears.length >= as ? r.clears[as - 1] : null);
    const at = r => end(r) || { seconds: r.seconds, xp: r.xp, bites: r.bites, spent: r.spent, short: r.short };
    const queues = [...new Set(runs.flatMap(r => Object.keys(at(r).spent || {})))];
    const waves = r => (end(r) ? r.clears.slice(0, as) : r.fell ? [...r.clears, r.fell] : r.clears);
    const cleared = (r, w) => (end(r) ? Math.min(as, r.clears.length) : r.clears.length) >= w;
    return { as, seconds: mean(r => at(r).seconds),
      kills: Object.fromEntries(bands.map(b => [b, mean(r => waves(r).reduce((t, x) => t + x.kills * chance(b, x.wave), 0))])),
      reach: { ...Object.fromEntries(reach.map(w => [w, mean(r => +cleared(r, w))])),
        ...Object.fromEntries(timed.map(t => [t.wave + '<' + t.underMs, mean(r => +(cleared(r, t.wave) && r.clears[t.wave - 1].seconds * 1000 < t.underMs))])) },
      xp: { delve: mean(r => at(r).xp) },
      hp: mean(r => (r.bites > 0 ? (r.eaten || 0) * at(r).bites / r.bites : 0)), short: mean(r => at(r).short || 0),
      ...(c.food ? { food: { [c.food]: mean(r => (r.bites > 0 ? ((r.used || {})[c.food] || 0) * at(r).bites / r.bites : 0)) } } : {}),
      spent: Object.fromEntries(queues.map(q => [q, mean(r => (at(r).spent || {})[q] || 0)])) };
  });
}

const waysKept = new WeakMap(); // game → Map(what a panel's rows hang on → the ways)
/**
 * The ways the account of `sim` uses a Barter panel up by its trades today, each the means of one panel (sim/barter.js
 * panelSales, an estimate by rules barter.panelOdds and barter.panelPrice as they are read): 'sell', all the
 * charges to the sell row with the highest price a unit, and 'sell:resource', the same among the resource rows
 * alone (nothing crafted to be sold; left out where no equipment row is open). Each: { id, traded (the share of
 * panels with such a row: only those are sold out and pay the panel's XP), gold (with the Coin Purses), uses:
 * { item: units } (what is sold; a piece of equipment as the materials of its recipe: it is crafted to be sold,
 * which takes no time, rule craft.instant), xp: { skill: the bare XP of those crafts } }. An account that owns
 * Trader's Charm flips a row of every panel where that promises anything (panelTrades `charm`), in every way.
 * Not in it: the one piece of a kind that a sale leaves.
 */
/** Whether the account owns Trader's Charm (a quest's reward): once a panel, one row to its other side. */
const traderCharm = d => !!(d.unlocks && d.unlocks.barterCharms && d.unlocks.barterCharms.traders_charm);
function panelWays(game, sim, readings, kinds = true) {
  const { G } = game, d = sim.d, world = sim.log.world, levelOf = skill => (sim.account.skills[skill] ? sim.account.skills[skill].level : 1);
  const notes = Object.values((d.unlocks && d.unlocks.notes) || {}).filter(Boolean).length, purses = coinPurses(d);
  const charm = traderCharm(d);
  const key = JSON.stringify([levelOf('barter'), PANEL_POOLS.map(p => panelTierCap(Math.min(...p.caps.map(levelOf)))), notes, purses, charm, readings === PLAN ? 0 : readings]);
  const states = waysKept.get(game) || waysKept.set(game, new Map()).get(game);
  const kept = states.get(key) || states.set(key, new Map()).get(key);
  // what is sold as the plan has it: a piece of equipment as the materials of its recipe and the craft's bare XP
  const given = sold => {
    const uses = {}, xp = {};
    let crafted = false;
    for (const [item, n] of Object.entries(sold)) {
      const recipe = world.items[item].type === 'equipment' ? world.recipes[item] : null;
      if (!recipe) { uses[item] = (uses[item] || 0) + n; continue; }
      crafted = true;
      for (const m of recipe.materials) uses[m.itemId] = (uses[m.itemId] || 0) + n * m.qty;
      xp[recipe.skill] = (xp[recipe.skill] || 0) + n * recipe.xpPerCraft;
    }
    return { uses, xp, crafted };
  };
  if (!kept.has('sell')) {
    const ways = [];
    for (const [id, rows] of [['sell', 'any'], ['sell:resource', 'resource']]) {
      // (with Trader's Charm the same rule by panelTrades, gold alone counted: the row flipped is the one whose
      // other side promises the highest price)
      const flipped = charm ? panelTrades({ G, world, levelOf, notes, readings, gold: 1, give: () => 0, take: () => null, rows, charm }) : null;
      const sales = flipped ? { traded: flipped.traded, gold: flipped.earned, sold: flipped.sold } : panelSales({ G, world, levelOf, notes, readings, rows });
      if (!(sales.traded > 0)) continue;
      const { uses, xp, crafted } = given(sales.sold);
      if (id === 'sell:resource' && ways.length && !ways[0].crafted) continue; // (no equipment row yet: the same way twice)
      ways.push({ id, traded: sales.traded, gold: withPurses(d, G, sales.gold), uses, xp, crafted });
    }
    for (const w of ways) delete w.crafted;
    kept.set('sell', ways);
  }
  const ways = [...kept.get('sell')];
  if (kinds === 'sell') return ways;
  // the ways by the prices of plans before (panelPriced): each at this account's panel
  for (const p of pricesKept.get(game) || []) {
    if (!kept.has(p.id)) {
      const t = panelTrades({ G, world, levelOf, notes, readings, gold: p.gold, earn: p.earn, give: id => p.give[id], take: id => p.take[id], least: p.least, charm });
      const { uses, xp } = given(t.sold);
      kept.set(p.id, t.traded > 0 ? { id: 'by:' + p.id, traded: t.traded, gold: withPurses(d, G, t.earned), paid: t.paid, uses, makes: t.bought, xp } : null);
    }
    if (kept.get(p.id)) ways.push(kept.get(p.id));
  }
  return ways;
}

// the prices panels are traded by (panelPriced), kept by the game: [{ id, gold, earn, least, give: { item: hours },
// take: { item: hours }, used }], at most PRICED of them (the one longest out of a plan's answer goes first)
const pricesKept = new WeakMap();
const PRICED = 24;
let pricedClock = 0;
/**
 * A way more of trading panels, by the prices of `plan` (a solved plan of the account of `sim`: planOf's result, or
 * { x, model, worth, rates }): all charges to the row worth the most a unit (sim/barter.js panelTrades), where
 *   a coin is worth what gold is in the plan (a coin earned, with the Coin Purses' share);
 *   a unit sold costs what the item is worth there, and where the plan makes none of it and holds none to spare,
 *     the least any way of making it would cost at the plan's prices (its price there says nothing then); a piece
 *     of equipment, crafted to be sold, its materials less the worth of the craft's XP;
 *   a unit bought is worth what the item is in the plan;
 *   a panel is traded also at a loss a unit that the XP of a panel used up makes good.
 * Where that way is worth more than `gain` hours a panel at those prices (beyond the credits it takes), its prices
 * are kept for the game (every plan after has the way, at its own account's panel: currentRates) and the way's id
 * is returned; null where no such way is worth it, the plan has no panel that trades, or `plan` is none of all
 * that is left. The ways before stay: a plan mixes them, and any mix can be played (each panel by one way).
 */
export function panelPriced(game, sim, plan, { readings = PLAN, gain = 1e-3, steady = 0.8 } = {}) {
  const panel = plan.rates && plan.rates.panel, res = plan.model.resources, credit = 'credit:panel';
  if (!panel || !panel.ways || !res.gold || !res[credit] || !plan.model.columns.some(c => c.id.startsWith('panel:'))) return null;
  const { G } = game, d = sim.d, world = sim.log.world, w = plan.worth, levelOf = skill => (sim.account.skills[skill] ? sim.account.skills[skill].level : 1);
  const list = pricesKept.get(game) || pricesKept.set(game, []).get(game);
  for (const p of list) if (plan.x.get('panel:by:' + p.id) > 0) p.used = ++pricedClock;
  const made = r => (res[r] ? w({ makes: { [r]: 1 } }) : 0);
  // what the answer leaves of each thing, and the least a unit more would cost by any column that makes it
  const left = new Map(), least = new Map();
  for (const [r, def] of Object.entries(res)) left.set(r, def.free || 0);
  for (const c of plan.model.columns) {
    const n = plan.x.get(c.id) || 0;
    if (n > 0) { for (const [r, q] of Object.entries(c.makes || {})) left.set(r, left.get(r) + n * q); for (const [r, q] of Object.entries(c.uses || {})) left.set(r, left.get(r) - n * q); }
    const short = c.hours - w(c);
    for (const [r, q] of Object.entries(c.makes || {})) if (q > 0 && r.startsWith('item:')) least.set(r, Math.min(least.has(r) ? least.get(r) : Infinity, short / q));
  }
  const costOf = id => {
    const r = 'item:' + id;
    if (!res[r]) return null;
    if (left.get(r) > 1e-6) return made(r); // (some to spare)
    return least.has(r) ? made(r) + Math.max(0, least.get(r)) : null;
  };
  const gold = made('gold'), earn = gold * (1 + G.COIN_PURSE_GOLD_BONUS_PER * coinPurses(d));
  const xpWorth = (skill, n) => n * (made('xp:' + skill) + made('xp:any'));
  const items = panelItems(world, levelOf), give = {}, take = {};
  for (const id of [...items.resource, ...items.equipment]) {
    const recipe = world.items[id].type === 'equipment' ? world.recipes[id] : null;
    const cost = recipe ? recipe.materials.reduce((t, m) => { const c = costOf(m.itemId); return t === null || c === null ? null : t + m.qty * c; }, 0) : costOf(id);
    if (cost !== null) give[id] = recipe ? cost - xpWorth(recipe.skill, recipe.xpPerCraft) : cost;
    if (made('item:' + id) > 0) take[id] = made('item:' + id);
  }
  const notes = Object.values((d.unlocks && d.unlocks.notes) || {}).filter(Boolean).length, charges = G.barterPanelCharges(levelOf('barter')), used = xpWorth(panel.skill, panel.xp);
  const own = { gold, earn, give, take, least: charges > 0 ? -used / charges : 0 };
  // the prices a way is made by: first the plan's own drawn towards the prices of the way before (`steady`: a
  // plan's prices jump from round to round, and ways made by each in turn come to rest slowly), then its own alone
  const mix = (x, y) => (x === undefined ? y : y === undefined ? x : steady * x + (1 - steady) * y);
  const maps = (x, y) => Object.fromEntries([...new Set([...Object.keys(x), ...Object.keys(y)])].map(k => [k, mix(x[k], y[k])]));
  const centre = list.centre;
  const tries = centre && steady > 0 ? [{ gold: mix(centre.gold, gold), earn: mix(centre.earn, earn), least: mix(centre.least, own.least), give: maps(centre.give, give), take: maps(centre.take, take) }, own] : [own];
  for (const prices of tries) {
    list.centre = prices;
    const t = panelTrades({ G, world, levelOf, notes, readings, gold: prices.gold, earn: prices.earn, give: id => prices.give[id], take: id => prices.take[id], least: prices.least, charm: traderCharm(d) });
    if (!(t.traded > 0)) continue;
    // what the way is worth at the plan's own prices, beyond the credits it takes
    let value = withPurses(d, G, t.earned) * gold - t.paid * gold + t.traded * used - panel.cost * made(credit);
    for (const [id, n] of Object.entries(t.sold)) value -= n * (give[id] !== undefined ? give[id] : prices.give[id]);
    for (const [id, n] of Object.entries(t.bought)) value += n * (take[id] || 0);
    if (!(value > gain)) continue;
    const id = String(list.reduce((top, p) => Math.max(top, +p.id), 0) + 1);
    list.push({ id, ...prices, used: ++pricedClock });
    if (list.length > PRICED) list.splice(list.indexOf(list.reduce((old, p) => (p.used < old.used ? p : old))), 1);
    return 'by:' + id;
  }
  return null;
}

/**
 * `once` (a solve of a plan of all that is left: it gives { hours, x, model, worth, rates }), and again for every
 * way of trading panels its prices add (panelPriced), until none is added, two more in a row bring less than a
 * hundred-thousandth of the hours, or ROUNDS are made: the last answer. (The ways come to rest slowly: measured at
 * all 99, 45,698 h by the highest price, 44,270 after 15 rounds, 44,216 after 50 and no less after. A plan asked
 * for again goes on from the ways kept.)
 */
const ROUNDS = 40;
export function panelRounds(game, sim, once, { readings = PLAN } = {}) {
  let r = once();
  for (let i = 0, idle = 0; i < ROUNDS && idle < 2; i++) {
    if (!panelPriced(game, sim, r, { readings })) break;
    const next = once();
    idle = next.hours < r.hours * (1 - 1e-5) ? 0 : idle + 1;
    r = next;
  }
  return r;
}

/**
 * The rates of the account of `sim` (sim/game.js gameSim) today, in the shape of best.js bestEver, with `activity`:
 * { 'skill/activity': { seconds, double, xpBonus, yield, failXp, lucky, input, scrapDivisor } } for every activity and
 * `bag` (its slots), `fights` and `mobs`, `food` and `hp`, `raidOdds` (raidsOf) and `raids`: { raidId: { seconds, hp,
 * times } } for the dungeons it clears. `optimistic` names the parts still at the best-ever figures. An activity and
 * a mob it beats have `walk`, the seconds a task of it is walked for (walksOf), and `walkXp` is the Vigor XP of a
 * second walked, unless `walk` is false or the simulator has no map.
 */
export function currentRates(game, data, sim, readings = PLAN, { walk = true, order = planDefaults.order, nodes = null, small = null, trades = planDefaults.trades } = {}) {
  const { G, modules } = game, d = sim.d, best = bestOf(game, data);
  const activity = {}, skilling = {};
  // (the game's sums over what the account owns are asked once for each skill while all the activities are read: sim/kept.js)
  keeping(d, () => {
    for (const [key, a] of sim.log.world.activities) {
      const was = d.skills[a.skill].level;
      activity[key] = activityRates(game, sim, a, readings);
      if (!skilling[a.skill] || (a.level <= was && a.level >= skilling[a.skill].level)) skilling[a.skill] = { ...activity[key], level: a.level };
    }
  });
  const middle = key => { const r = sim.queue.sizeRange(key), m = (r.min + r.max) / 2; return { min: m, max: m }; };
  const first = kind => [...sim.log.world.activities].find(([, a]) => a.kind === kind)[0];
  const taskSize = { gathering: middle(first('gathering')), processing: middle(first('processing')), slay: middle('mob:' + data.encounters.find(e => e.isSlay).taskId) };
  const bonus = skill => xpBonus(d, G, skill, readings);
  const slay = { ...best.slay, lucky: sim.weights._calcLuckChance(null, null, true), xpBonus: bonus('slay'), spiritXpBonus: bonus('spirit'),
    respawnSeconds: respawnSeconds(d, G, true), corruption: corruptionChance(d, G, false, readings) };
  // fights: the odds against every mob the account can be sent to now; the ones it beats go into the plan at their
  // own time and HP, the others (and the mobs not reached yet) stay at the floor's figures
  // (the potions it drinks, sim.drinks: what of each the charges spent are, a potion lasting its attacks by the
  // Potion Efficiency of now; the style's potion is spent by the account's attacks, the defensive one by the mob's:
  // rule potion.drain as the simulator reads it)
  // (none in the fights of slay tasks where the game's switch has them off there)
  const drunk = (spent, over = 1) => potionsOf(game, sim, spent, over), inFights = !(d.combatPotionUse && d.combatPotionUse.combat === false);
  const fights = fightsOf(game, data, sim, readings), mobs = {};
  // (a mob it beats: the kill at the time, the food and the auto-eat setting of the way picked; `ways`, where it is
  // beaten more ways than one: each way's time, food and potions a kill, for the plan to choose among, and the
  // kill's own time then the quickest way's)
  // (the loadouts it fights with, styleLoadouts: its own, whose fights `fights` are, and one for each other style it
  // holds a weapon of. A mob is beaten by any of them; a way of its fight has the `family` it is fought in, and the
  // way picked first is its own loadout's where that beats the mob. `ammo`: what a kill uses up of the loadout's
  // arrows or missiles)
  const styles = styleLoadouts(game, sim).map((s, i) => ({ ...s, fights: i ? withLoadout(sim, s.loadout, () => fightsOf(game, data, sim, readings)) : fights }));
  for (const s of styles) s.skills = Object.values(s.fights).map(f => f.skills).find(Boolean) || null;
  const wayOf = (o, family) => ({ seconds: o.seconds / o.killed, food: Object.fromEntries(Object.entries(o.fed).map(([item, n]) => [item, n / o.killed])), eat: o.eat, carried: o.carried, family, ...(o.lean ? { lean: true, rest: o.rest / o.killed, restTask: o.restTask } : {}),
    ...(o.shots ? { ammo: { [o.shots.item]: o.attacks.player * o.shots.each / o.killed } } : {}), ...(inFights ? drunk({ [o.potionStyle]: o.attacks.player, defensive: o.attacks.mob }, o.killed) : {}) });
  for (const id of new Set(styles.flatMap(s => Object.keys(s.fights)))) {
    const sides = styles.map(s => [s.family, s.fights[id]]).filter(([, o]) => o && o.killed >= BEATEN);
    if (!sides.length) continue;
    const [family, o] = sides[0], all = sides.flatMap(([f, x]) => ((x.ways || []).length ? x.ways : [x]).map(w => wayOf(w, f)));
    mobs[id] = { ...wayOf(o, family), taken: o.taken / o.killed, ...(all.length > 1 ? { seconds: Math.min(...all.map(w => w.seconds)), ways: all } : {}) };
  }
  // food: what one item an activity makes heals now, and the HP at hand (the account's own and its food's)
  const heal = healOf(game, d), food = {};
  for (const [key, a] of sim.log.world.activities) { const item = d.itemsData && d.itemsData[a.id]; if (item && item.healHP > 0) food[key] = { heal: heal(item) }; }
  const hp = hpAtHand(game, sim), foodHeld = {};
  for (const [id, held] of sim.items) if (held > 0 && d.itemsData && d.itemsData[id] && d.itemsData[id].healHP > 0) foodHeld[id] = held;
  // dungeons: the odds of every tiered dungeon the account can enter; the ones it clears go into the plan at the mean
  // time of a clear (failed tries and all), the HP its food heals and the times of its clears; the others (and the
  // ones not entered yet, the Fortress and the Chaos Dungeon) stay at the floor's figures
  // A dungeon it enters and never clears: a try, a run to the wipe at its mean time, with the Delve XP of the damage
  // dealt on the way (rule raid.wipeXp: a wipe keeps it) and the HP eaten
  const dungeons = raidsOf(game, data, sim), raids = {}, raidTries = {};
  for (const [id, o] of Object.entries(dungeons)) {
    const eaten = Object.entries(o.used).reduce((t, [item, n]) => t + (d.itemsData[item].healHP > 0 ? n * heal(d.itemsData[item]) : 0), 0);
    // (the food its runs ate, item by item: what the model asks of a clear or a try)
    const ate = over => Object.fromEntries(Object.entries(o.fed).map(([item, n]) => [item, n / over]));
    // (`ways`, where it is cleared more ways than one: each way's time, food, Delve XP and potions a clear)
    const clearOf = w => ({ seconds: w.seconds / w.cleared, food: Object.fromEntries(Object.entries(w.fed).map(([item, n]) => [item, n / w.cleared])), eat: w.eat, delve: w.xp / w.cleared, ...drunk(w.spent || {}, w.cleared) });
    if (o.cleared > 0) raids[id] = { seconds: o.seconds / o.cleared, hp: eaten / o.cleared, food: ate(o.cleared), eat: o.eat, times: o.times, delve: o.xp / o.cleared, ...drunk(o.spent || {}, o.cleared), ...((o.ways || []).length > 1 ? { ways: o.ways.map(clearOf) } : {}) };
    // (a try with no food, raidsOf's `bare`: its time and Delve XP, and nothing used; beside
    // the try on food as a way of its own, `ways`, and beside the clears of a dungeon cleared on food)
    const bare = o.bare ? { seconds: o.bare.seconds, hp: 0, food: {}, eat: o.bare.eat, delve: o.bare.xp, bare: true } : null;
    const tryOn = o.cleared > 0 || !(o.xp > 0) ? null : { seconds: o.seconds, hp: eaten, food: ate(1), eat: o.eat, delve: o.xp, ...drunk(o.spent || {}) };
    if (tryOn) raidTries[id] = bare ? { ...tryOn, ways: [tryOn, bare] } : tryOn;
    else if (bare) raidTries[id] = bare;
  }
  // Delve XP of a dungeon the account does not clear yet: the most a clear can pay, every mob's HP dealt by the host
  // at the dungeon's rate and the account's XP bonus, and the clear's XP (what is out of reach is counted at its best)
  const raidXp = {};
  if (sim.raidHp) for (const r of data.raids || []) if (!r.endless && r.bossWave) raidXp[r.id] = sim.raidHp(r.id) * (G.RAID_DELVE_XP_TIER_MULT[r.id] || 0) * (1 + bonus('delve')) + (G.RAID_DELVE_COMPLETION_XP[r.id] || 0);
  const speed = walkSpeed(d, G, modules), pixelsPerSecond = speed.base * (1 + speed.bonus);
  const walked = sim.clock >= 3600 ? sim.walked.seconds / sim.clock : 0.5;
  const rates = { ...best, rest: G.PASSIVE_HP_REGEN || 0, restMost: restMost(d.getEffectiveMaxHP(), mobs), skilling, activity, taskSize, styles: styles.map(x => ({ family: x.family, loadout: x.loadout, skills: x.skills })), slaySize: sim.queue.sizeRange('mob:' + data.encounters.find(e => e.isSlay).taskId), slay, xpBonus: bonus, bag: bagSlots(d, G), fights, mobs, food, hp, foodHeld, raidOdds: dungeons, raids, raidTries, raidXp,
    walk: { ...best.walk, bonus: speed.bonus, pixelsPerSecond }, walkXpPerHour: walked * pixelsPerSecond * 3600 / G.VIGOR_XP_PER_PIXELS * (1 + bonus('vigor')),
    offTask: false, optimistic: ['combat', 'raids'] };
  // the Barter panel as the account has it today: none below the level that opens it, then the XP of a panel
  // used up at today's Barter level with the Trader's Notes owned and the talent (the game's barterPanelXp), no
  // XP bonus on it (rule xp.bonusScope as the plan reads it), credits by the Barter task, and by the slay task
  // with the Penny. The floor's is the best there can be: the top level, every Notes, the best XP bonus, a Potion
  // of Discovery on every task, the Penny. `ways` (`trades`): how a panel is used up by its trades (panelWays;
  // bound/model.js has them in a plan that counts what things take and keeps gold: without, a panel pays its XP
  // for nothing).
  {
    const barter = d.skills.barter ? d.skills.barter.level : 1, opens = (G.BARTER_PANEL_UNLOCK_LEVELS || [1])[0];
    const steps = Object.values((d.unlocks && d.unlocks.notes) || {}).filter(Boolean).length + ((d._getTalentEffects ? d._getTalentEffects() : {}).barterPanelXp || 0);
    const penny = !!(d.unlocks && d.unlocks.barterCharms && d.unlocks.barterCharms.barters_penny);
    rates.panel = best.panel && barter >= opens && G.barterPanelXp ? { skill: 'barter', steps, xp: G.barterPanelXp(barter, steps), cost: G.BARTER_REROLL_COST,
      creditsPerTask: G.BARTER_REROLL_CREDIT_PER_BARTER_TASK + G.BARTER_REROLL_CREDIT_PER_TASK, creditsPerSlayTask: penny ? G.BARTER_PENNY_SLAY_CREDIT : 0 } : null;
    if (rates.panel && trades && sim.log.world && sim.log.world.items) { const ways = panelWays(game, sim, readings, trades); if (ways.length) rates.panel.ways = ways; }
  }
  // the walk to each task and its bank trips (walksOf), and the Vigor XP of a second walked, in place of the XP
  // by the hour for the share of the time walked so far
  const walks = walk ? walksOf(game, sim, rates, fights, { order, nodes, small }) : null;
  if (walks) {
    for (const [key, seconds] of Object.entries(walks.activity)) activity[key].walk = seconds;
    for (const id of Object.keys(mobs)) if (walks.mobs[id] !== undefined) mobs[id].walk = walks.mobs[id];
    rates.walkXp = pixelsPerSecond / G.VIGOR_XP_PER_PIXELS * (1 + bonus('vigor')); rates.walkXpPerHour = 0;
    rates.walkOrder = walks.order; rates.walkStep = walks.step;
    for (const [key, x] of Object.entries(walks.small)) activity[key] = { ...activity[key], small: x };
    for (const [key, x] of Object.entries(walks.written)) activity[key] = { ...activity[key], written: x };
    for (const [id, x] of Object.entries(walks.smallMobs)) if (mobs[id]) mobs[id].small = x;
    if (walks.nodes) {
      rates.nodeLevers = walks.nodes; rates.quantityLevers = walks.quantity;
      // (a task of an activity whose quantity lever a plan moves is the middle of the sizes rolled there)
      for (const [key, size] of Object.entries(walks.size)) if (size !== (taskSize[sim.log.world.activities.get(key).kind] || {}).min || walks.quantity.get(key)) activity[key] = { ...activity[key], size: { min: size, max: size } };
    }
  }
  return rates;
}

/**
 * The plan of what is left to the account of `sim`, at its own rates. `grown`: solved a second time with the lever
 * credits its own tasks earn (grownCredits; the result has `today`, the hours with today's pools, and `credits`).
 * (The rest as before:) the plan of what is left to the account of `sim`, at its own rates. Returns lowerBound()'s result (hours, entries
 * covered and left out, x, model) with `rates` and `worth({ makes, uses })`: what things made and used are worth in
 * hours of this plan. `only`: the entry ids to plan for and no others: the hours are then what it takes to get
 * those entries now, at today's rates and levels: by the activities reached, the mobs beaten and the dungeons
 * cleared today alone (no other dungeon, Fortress run, Barter panel or training of the attack skills, which the
 * plan does not have at the account's own rates yet); it throws when they cannot be had
 * that way. `inputs`: as in planInput (what processing takes is counted). `walk` false: no walk to a task is counted.
 */
export function planOf(game, data, sim, { readings = PLAN, only = null, inputs = false, firsts = planDefaults.firsts, reach = null, had = null, walk = true, queue = planDefaults.queue, levers = planDefaults.levers, grown = false, credits = null, order = planDefaults.order, nodes = planDefaults.nodes, small = planDefaults.small, trades = planDefaults.trades } = {}) {
  const once = (more, tasks) => {
    const { rates, input } = planInput(game, data, sim, { readings, only, inputs, firsts, reach, had, walk, queue, levers, credits: more, order, nodes: tasks, small, trades });
    const r = lowerBound(input, { active: planRows(game), warm: only ? null : planWarm(game) });
    if (only) for (const id of only) if (!r.entries.covered.includes(id)) throw new Error('plan: ' + id + ' cannot be had as the account is now');
    return { ...r, rates, worth: worth(r.model, r.rowPrices) };
  };
  // (`trades` true: panels are traded by the plan's own prices too, a way added for each until none is worth more)
  const solve = (more, tasks = null) => (trades === true && inputs && !only ? panelRounds(game, sim, () => once(more, tasks), { readings }) : once(more, tasks));
  const first = solve(credits);
  if (!grown || !queue || !levers) return first;
  const more = grownCredits(game, first.model.columns, first.x, credits);
  return { ...solve(more, nodes ? { tasks: tasksByKey(first.model.columns, first.x), worth: taskWorths(first.model.columns, first.worth) } : null), today: first.hours, credits: more };
}

/** The skilling tasks an answer finishes, by activity: { 'skill/activity': tasks }, from the columns of its model and its amounts `x`. */
export function tasksByKey(columns, x) {
  const done = {};
  for (const c of columns) {
    const n = x.get(c.id) || 0, m = c.task && n > 1e-9 && /^(?:do|lucky|scrap):(.+)$/.exec(c.id);
    if (m) done[m[1]] = (done[m[1]] || 0) + n * c.task.per;
  }
  return done;
}

/**
 * How far down each activity's quantity lever can be had: { 'skill/activity': position below where it is }, the
 * lowest its skill's own pool pays (today's, and `credits.own` more, less what is `reserved` of it for other
 * levers, with what the lever holds now given back). A task rolled there is small: a plan that wants tasks, not
 * actions, takes it (model.js `small:`), under a setting of its own (queueOf).
 */
export function smallLevers(game, sim, credits = null, reserved = null) {
  const G = game.G, out = {}, own = (sim.skillCredits && sim.skillCredits.own) || {}, held = (sim.levers && sim.levers.activities) || {};
  const middle = (key, q) => { const r = sim.queue.sizeRange(key, q); return (r.min + r.max) / 2; };
  // the lowest position the pool pays, and from there up while the tasks are no bigger (a base cannot go below
  // the game's least: pips beyond that would cost credits for nothing)
  const lowest = (key, skill, id, low) => {
    const was = (held[skill] && held[skill][id] && held[skill][id].quantity) || 0;
    const pool = own[skill] + ((credits && credits.own && credits.own[skill]) || 0) - ((reserved && reserved[skill]) || 0) + leverCost(G, 'quantity', was);
    for (let q = low; q < was; q++) {
      if (leverCost(G, 'quantity', q) > pool + 1e-9) continue;
      while (q + 1 < was && middle(key, q + 1) === middle(key, q)) q++;
      if (middle(key, q) < middle(key, was)) out[key] = q;
      break;
    }
  };
  for (const [key, a] of sim.log.world.activities) if (own[a.skill] !== undefined) lowest(key, a.skill, a.id, leverRange(G, 'quantity', { processing: a.kind === 'processing' })[0]);
  // a mob's tasks likewise, from the Slay pool
  if (own.slay !== undefined && sim.queue.mobWeights) for (const tier of game.slayTiers || []) for (const m of sim.queue.mobWeights(tier.id)) lowest('mob:' + m.taskId, 'slay', m.taskId, leverRange(G, 'quantity')[0]);
  return out;
}

/**
 * What one finished task of each activity is worth beyond its actions, in hours of a plan: { 'skill/activity':
 * hours }, by the plan's prices (`worth`, economy.js) of what a task brings (the row, the credits, the Lucky slot,
 * the tasks an entry counts) less the options of the queue it takes. Below 0 where tasks are held up by the queue.
 */
export function taskWorths(columns, worth) {
  const out = {};
  for (const c of columns) {
    const m = c.task && c.task.per > 0 && /^do:(.+)$/.exec(c.id);
    if (!m) continue;
    const uses = {};
    for (const [res, n] of Object.entries(c.uses || {})) if (res.startsWith('queue:')) uses[res] = n / c.task.per;
    out[m[1]] = worth({ makes: c.task.makes, uses });
  }
  return out;
}

/**
 * The credits there are for each skill's node levers: { skill: credits }. A skill's own pool pays its activities'
 * weight levers and its node levers; a plan sets the weight levers for one activity or another, roll by roll
 * (queueOf), so the node levers get what no such setting can use: the pool (today's, and `credits.own` more) less
 * all the skill's weight levers at an end. Any node setting within it can be paid beside any weight setting. On
 * the side of too many hours: a pip of a node lever can be worth more than the last pips of the weight levers.
 */
export function nodeCredits(game, sim, credits = null) {
  const G = game.G, out = {}, count = {}, [low, high] = leverRange(G, 'weight'), end = Math.max(leverCost(G, 'weight', low), leverCost(G, 'weight', high));
  for (const a of sim.log.world.activities.values()) count[a.skill] = (count[a.skill] || 0) + 1;
  for (const [skill, n] of Object.entries((sim.skillCredits && sim.skillCredits.own) || {})) out[skill] = count[skill] ? Math.max(0, n + ((credits && credits.own && credits.own[skill]) || 0) - count[skill] * end) : 0;
  return out;
}

/**
 * What of an answer is still at the floor's figures, not the account's own: { hours, by: { column id: hours } },
 * from the columns of its model, its amounts `x` and the rates it was made from. The kills of mobs the account
 * does not beat (their loot rolls at the floor's time; `@far` beside its own where a reach holds them), the runs
 * of dungeons it does not clear, the Fortress waves its own runs do not reach, an hour of hitting at the top
 * damage rate. A total is the account's own doing but for these hours, which are too few by an unknown factor.
 */
export function farHours(columns, x, rates) {
  const tiered = new Set([...Object.keys(rates.raidXp || {}), ...Object.keys(rates.raids || {})]), by = {};
  for (const c of columns) {
    const n = x.get(c.id) || 0;
    if (!(n > 1e-9) || !(c.hours > 0)) continue;
    const kill = /^(?:lucky)?kill:([^@]+)(@far)?$/.exec(c.id), run = /^run:([^@]+)(?:@(.+))?$/.exec(c.id);
    const far = kill ? !!kill[2] || !(rates.mobs || {})[kill[1]]
      : run ? (tiered.has(run[1]) ? !!run[2] || !(rates.raids || {})[run[1]] : run[2] !== undefined)
        : /^more:/.test(c.id) || c.id === 'fight';
    if (far) by[c.id] = n * c.hours;
  }
  return { hours: Object.values(by).reduce((t, h) => t + h, 0), by };
}

/** The tasks an answer finishes, by skill (a fight's: Slay): { skill: tasks }, from the columns of its model and its amounts `x`. */
export function tasksBySkill(columns, x) {
  const done = {};
  for (const c of columns) {
    const n = x.get(c.id) || 0, m = c.task && n > 1e-9 && /^(?:(?:do|lucky|scrap|small|write):([^/]+)\/|(lucky)?kill:|small:mob:)/.exec(c.id);
    if (m) { const skill = m[1] || 'slay'; done[skill] = (done[skill] || 0) + n * c.task.per; }
  }
  return done;
}

/**
 * The lever credits a plan's own tasks earn, at the middle of their growth: half a finished task's credit for
 * every task of a skill in the answer, on top of `credits`. A skill's own pool grows by the finished task, so over
 * a long grind it is, on average, today's and half of what the grind adds (where the tasks come evenly); the
 * shared pool grows by the level, which is a chain's to count. What more credits bend falls off, so the mean pool
 * gives a little more than the pools of each day would: on the side of too few hours, where today's pools all
 * the way are on the side of too many.
 */
export function grownCredits(game, columns, x, credits = null) {
  const per = (game.G.INDIVIDUAL_CREDIT_PER_TASK_COMPLETE || 0) / 2, own = { ...((credits && credits.own) || {}) };
  for (const [skill, n] of Object.entries(tasksBySkill(columns, x))) own[skill] = (own[skill] || 0) + n * per;
  return { shared: (credits && credits.shared) || 0, own };
}

/**
 * Gold as the simulator pays and takes it (sim/gold.js, sim/barter.js), for the model (bound/model.js input.gold):
 * `makes`, what an item rolled at an activity pays on average: its gold rows by their weights, Plunder's at the
 * amounts of rule plunder.gold as read (the lighter of two gold rows is the jackpot), Bard's as bard.gold is read,
 * each with the Coin Purses' share; `costs`, what one action at a stall takes when it is paid for: the price at
 * the account's Barter level of what the stall sells, each ware alike (rule barter.stallItems), failed or not as
 * barter.stall is read, two for a Lucky cooldown, and what a success buys; a stall whose wares or their prices
 * nobody knows is `unknown`; `xp`, the Alms XP of one gold given away at the account's XP bonus; `held`, the gold in the bank;
 * `perHour`, the gold and the Alms XP of the thank-you reward.
 */
function goldOf(game, data, sim, rates, readings) {
  const G = game.G, d = sim.d, out = { makes: {}, costs: {}, xp: almsXp(G, 1, xpBonus(d, G, 'alms', readings)), held: sim.items.get('gold') || 0 };
  // the thank-you reward, taken whenever it is ready (the route's player is always there): its gold and its Alms
  // XP by the hour (no XP bonus on it: nothing says there is one)
  const thanks = G.THANKS_REWARD_COOLDOWN_MS / 3600000;
  out.perHour = { gold: G.THANKS_REWARD_GOLD / thanks, xp: G.THANKS_REWARD_ALMS_XP / thanks };
  const level = sim.account.skills.barter.level, how = readings['barter.stall'];
  for (const [key, a] of sim.log.world.activities) {
    const loot = a.loot || [], total = loot.reduce((t, r) => t + r.weight, 0), rows = loot.filter(r => r.itemId === 'gold'), top = Math.max(0, ...rows.map(r => r.weight));
    let per = 0;
    for (const r of rows) {
      const gold = a.skill === 'plunder' ? plunderGold(a.tier, r.weight < top ? 'jackpot' : 'common', readings) : readings['bard.gold'];
      if (gold > 0) per += r.weight / total * withPurses(d, G, gold);
    }
    if (per > 0) out.makes[key] = per;
    if (a.skill !== 'barter') continue;
    // (the farm stalls sell unfinished potions, which have no published value: their price is not known either)
    if (!a.buys || a.buys.some(b => !(d.itemsData[b.itemId].value > 0))) { out.costs[key] = { unknown: true }; continue; }
    const price = a.buys.reduce((t, b) => t + G.barterCost(d.itemsData[b.itemId].value, level), 0) / a.buys.length, r = rates.activity[key];
    out.costs[key] = { action: how.failSpends ? price : price * (r.yield === undefined ? 1 : r.yield), lucky: 2 * price, items: Object.fromEntries(a.buys.map(b => [b.itemId, 1 / a.buys.length])) };
  }
  // a mob's loot roll: the gold row of its loot table, each amount of its range alike, with the Coin Purses' share.
  // Only of a mob fought at the account's own odds: one not beaten yet is killed at the floor's time in a plan,
  // and at that time its gold would be the cheapest of all, which no fight of the account's own bears out
  out.kills = {};
  for (const e of data.encounters) {
    if (!rates.mobs[e.taskId]) continue;
    const table = e.lootTable || [], total = table.reduce((t, r) => t + r.weight, 0);
    let per = 0;
    for (const r of table.filter(r => r.itemId === 'gold')) {
      const [low, high] = Array.isArray(r.quantity) ? r.quantity : [r.quantity || 1, r.quantity || 1];
      for (let q = low; q <= high; q++) per += r.weight / total * withPurses(d, G, q) / (high - low + 1);
    }
    if (per > 0) out.kills[e.taskId] = per;
  }
  return out;
}

/**
 * What planOf() solves: { rates (currentRates), input (the model's input, bound/model.js boundModel) }. `only` as in
 * planOf. `now`: every entry stays, but the play is held to what the account has as it is now, as with `only`
 * (the activities reached, the mobs beaten, the dungeons cleared; nothing at the floor's best-ever figures): the
 * columns of a phase that comes before the account has grown (order.js). `inputs`: the plan counts what processing
 * takes (an action takes its input, or runs on scraps at a share of its XP; what the account holds is at hand) and
 * can make the recipes of `crafts` (item ids) that its levels allow now. `quests`: with `only`, the quests (ids) that
 * stay in the model, with the levels and runs they ask (none otherwise): for an entry that is a quest's reward.
 * `next`: with `only`, an entry of a pool stands for the next new member of its pool, whichever luck gives.
 * `walk` false: no walk to a task is counted. `spent`: what is there only once (Lucky slots, the rows and reroll
 * credits at hand) is not handed out. `queue` false: the plan plays any task at any time (no queue: queueOf); `levers` false: the queue with every lever as it is set now.
 * `fortress`: with `only`, the Fortress is played whatever the entries ask (chain.js: a Fortify level as a step).
 * `reach`: { mobs: [task ids], raids: [ids] }: only these are at the account's own figures alone; another mob it
 * beats or dungeon it clears keeps the floor's way beside its own (`both`), as if it were not reached yet for its
 * rolls and runs. For comparing two accounts of which one has reached more: what an account cannot do yet is at
 * the floor's time, far better than its own will be on the day it can, so its plan grows on that day by hours
 * that were not counted before (build.js); the XP it earns there on its own is the gain that shows.
 * `had`: { mobs: { task id: figures }, raids: { id: figures }, bands: [ids] } (hadReach of a plan of the same account
 * earlier on): what it beat or cleared then is its own still, at those figures where today's dry runs do not give
 * it; a band stays its own while a run of today plays in it. An ESTIMATE on the side of the account at its best.
 */
export function planInput(game, data, sim, { readings = PLAN, only = null, now = false, inputs = false, firsts = planDefaults.firsts, crafts = [], quests = null, next = false, reach = null, had = null, fortress = false, walk = true, spent = false, queue = planDefaults.queue, levers = planDefaults.levers, credits = null, order = planDefaults.order, nodes = null, small = planDefaults.small, trades = planDefaults.trades } = {}) {
  // (`nodes`: { tasks: { 'skill/activity': tasks }, worth? }, of a plan solved before: the node and quantity levers are set for the walks of those tasks, with the credits the weight levers leave)
  // (`small`: tasks can be rolled small, each activity's with its quantity lever as far down as its skill's own pool pays beside what the node and quantity levers of `nodes` are given)
  // (only in a plan of some entries alone, `only`: a step that wants tasks. In the plan of all that is left tasks come with the grind, small ones gain a two-thousandth, and the solve takes three times as long)
  const reserved = nodes && queue && levers ? nodeCredits(game, sim, credits) : null, down = small && queue && levers && walk && only ? smallLevers(game, sim, credits, reserved) : null;
  let rates = currentRates(game, data, sim, readings, { walk, order, nodes: reserved ? { ...nodes, credits: reserved } : null, small: down, trades });
  // `had`: what the account once beat or cleared stays its own, at the figures it had then where its dry runs do
  // not give it today (a mob is beaten by 19 of 20 dry fights, a dungeon cleared by one run of 20: an account at
  // the edge falls out by chance after a step that has nothing to do with its fights, and a plan with no dungeon
  // of its own is back at the floor's figures, hundreds of thousands of hours shorter for nothing). An account only
  // grows along a chain and keeps what it wore, so what it could do it still can.
  if (had) { const raids = { ...had.raids, ...rates.raids }; rates = { ...rates, mobs: { ...had.mobs, ...rates.mobs }, raids, raidTries: Object.fromEntries(Object.entries(rates.raidTries).map(([id, t]) => [id, !raids[id] ? t : t.bare ? t : (t.ways || []).find(w => w.bare)]).filter(([, t]) => t)) }; }
  if (reach) { const held = (all, ids) => Object.fromEntries(Object.entries(all).map(([id, own]) => [id, ids.includes(id) ? own : { ...own, both: true }])); rates = { ...rates, mobs: held(rates.mobs, reach.mobs), raids: held(rates.raids, reach.raids) }; }
  // XP is earned on what the account does itself: where it beats a mob, or clears a dungeon, of its own (one held
  // out by `reach` does not count), what it does not beat or clear pays its rolls and runs and no XP or damage.
  // Where it has none of its own, the floor's figures are all there is, and they keep their XP.
  const alone = all => Object.values(all).some(own => !own.both);
  // the Chaos Dungeon: the runs of the account's own party (chaosOf). With `only` it is played only for an entry
  // that asks for it.
  const chaosRaid = (data.raids || []).find(r => r.endless && r.kind !== 'skilling'), ofChaos = w => !!chaosRaid && !!w.from && w.from.raid === chaosRaid.id;
  // (or for a recipe that asks, itself or through a material, for what its kills leave: a Chaos blade)
  const asksChaos = () => {
    const given = new Set(sim.log.entries.filter(e => (e.need.ways || []).some(w => ofChaos(w) && w.from.of === 'kill' && !w.pool)).map(e => e.itemId)), seen = new Set();
    const walk = id => { if (seen.has(id)) return false; seen.add(id); const r = sim.log.world.recipes[id]; return given.has(id) || (!!r && (r.materials || []).some(m => walk(m.itemId))); };
    return [...crafts, ...Object.values(sim.drinks || {})].some(walk);
  };
  const c = chaosRaid && (!only || sim.log.entries.some(e => only.includes(e.id) && (e.need.ways || []).some(ofChaos)) || asksChaos()) ? chaosOf(game, data, sim) : null;
  // (a dungeon it enters and does not clear is a source of Delve XP too, by its tries: currentRates' raidTries; held
  // to a reach, only the tries of a dungeon the reach names count, and the others change nothing: the floor's runs
  // keep their XP beside them; a dungeon the reach had by its tries and the account now clears is a source still,
  // by its clears)
  const tried = [...Object.keys(rates.raidTries), ...Object.keys(rates.raids)].some(id => !reach || (reach.tries || []).includes(id));
  rates = { ...rates, earned: { kills: alone(rates.mobs), delve: alone(rates.raids) || tried || (!!c && (!reach || reach.raids.includes(chaosRaid.id))) } };
  const ledger = { ...XP_LEDGER };
  for (const skill of BY_ACTIONS) ledger[skill] = { closed: true, sources: ['actions of its activities', 'the recipes of a plan that counts what things take: the first crafts and finishes the log asks for, at the bare XP of a craft'] };
  for (const skill of attackSkills(game.G)) ledger[skill] = { closed: true, sources: ['the damage of fights (gems are not planned yet)'] };
  // Luck: the XP of Lucky tasks, mirrored (the floor leaves it open because the combat XP of a Lucky slay task is
  // mirrored too and has no proven top; a plan leaves that part out, which is on the side of too many hours)
  ledger.luck = { closed: true, sources: ['the XP of Lucky skilling tasks and the Slay XP of Lucky slay tasks, mirrored (the mirrored combat XP of a Lucky slay task is not planned yet)'] };
  // the loot rolls of a kill on its task as the simulator plays them: rule slay.taskLoot, doubled under the Chaos master
  const master = (game.slayTiers || []).find(t => t.id === sim.queue.master), chaos = !!master && master.prefix === 'Chaos';
  const taskRolls = registered('slay.taskLoot').value.rolls * (chaos ? registered('slay.corruptionRolls').value.chaosTaskRolls : 1);
  ledger.delve = { closed: true, sources: ['the account\'s own dungeon clears: the host\'s damage by the dungeon\'s rate, and the clear\'s XP', 'a dungeon not cleared yet: the most a clear can pay', 'the Chaos Dungeon runs of the account\'s own party, on waves that are an estimate (rule chaos.waves)'] };
  ledger.alms = { closed: true, sources: ['gold given to Alms', 'the thank-you reward, the gold of the quests and of the mobs\' loot the Barter panel\'s sales (a chest\'s few coins are not planned)'] };
  const input = gameBoundInput(game, data, { log: sim.log, held: heldOf(sim), best: rates, ledger, future: false, taskRolls });
  input.gold = goldOf(game, data, sim, rates, readings);
  // the steps of a scroll (a plan that counts walking; model.js input.steps): a scroll of tier T has scrollSteps(T)
  // (rule scroll.step), each done by a walk of its own (walksOf's `step`) or by a Discover action that works, at
  // scrollStepChance of the account's Discover level now, for scrolls up to a tier above the activity (rule
  // scroll.discover). How many scrolls a tier holds (scroll.overLimit) is not counted: the tool finishes them as they come
  if (rates.walkStep !== undefined) {
    const chance = game.G.scrollStepChance(sim.account.skills.discover ? sim.account.skills.discover.level : 1);
    input.steps = { of: Object.fromEntries(input.chests.map(c => [c.tier, game.G.scrollSteps(c.tier)])), walk: rates.walkStep,
      by: Object.fromEntries(input.activities.filter(a => a.skill === 'discover').map(a => [a.skill + '/' + a.id, chance])) };
  }
  // Lucky slots as the account has them (the floor hands every account both tools and two days of them): a slot a
  // day for the Lucky Stamp and for the Bounty Seal it owns, the ones ready today at hand; a written task is never
  // Lucky (queue.writ as the plan reads it), so the writ is no offer; the thank-you reward's credits are offers by
  // the day. `spent`: what is there only once (the tools ready today, the reroll credits held, the Lucky tasks
  // waiting in the queue) is not handed out: a step of a chain, which would have it anew at every step.
  if (sim.queue.toolsOwned) {
    const slots = tools => tools.filter(t => t === 'stamp' || t === 'seal').length, daily = registered('queue.dailyTools').value;
    const writ = readings['queue.writ'] && readings['queue.writ'].lucky ? daily.optionRolls : 0;
    // (the writ itself: one written task a day where it is owned, today's at hand unless `spent`; model.js `write:`)
    input.rules = { ...input.rules, slotsPerDay: slots(sim.queue.toolsOwned()), slotsAtHand: spent ? 0 : slots(sim.queue.toolsReady()),
      optionRollsPerDay: input.rules.optionRollsPerDay - daily.optionRolls + (sim.queue.toolsOwned().includes('writ') ? writ : 0),
      writsPerDay: sim.queue.toolsOwned().includes('writ') ? 1 : 0, writsAtHand: !spent && sim.queue.toolsReady().includes('writ') ? 1 : 0 };
  }
  if (spent) input.gifts = { ...input.gifts, rerollCredits: 0, luckySlots: 0 };
  // the Reducer and the Extender as the account wears them on the loadout it fights with (the floor has the best
  // of each, whoever owns one; bound/model.js rules.worn)
  {
    const d = sim.d, worn = game.modules && game.modules.SpecialEffects ? game.modules.SpecialEffects.getEquippedSpecials(d.equipmentLoadouts && d.equipmentLoadouts[sim.loadout], d.itemsData || {}) : [];
    const chance = (effect, param) => worn.reduce((t, { special }) => (special.effect === effect ? Math.max(t, special.params[param] || 0) : t), 0);
    input.rules = { ...input.rules, reducer: chance('slay_double', 'doubleChance'), extender: chance('slay_skip', 'skipChance'), worn: true };
  }
  // reroll credits by the finished task as the account earns them: no Potion of Discovery is planned (the floor counts its credit on every task)
  input.rules = { ...input.rules, creditsPerTask: { skilling: game.G.REROLL_CREDIT_PER_TASK_COMPLETE, slay: 0 } };
  // the entries asked for alone, as the account is now: no other entry, no quest's levels and runs (the quests an
  // entry needs are not followed here), only the activities it has reached and the mobs it can be sent to and beats
  if (only) { input.entries = input.entries.filter(e => only.includes(e.id)); input.quests = quests ? input.quests.filter(q => quests.includes(q.id)) : []; }
  // pools as the simulator plays them (sim/logbook.js): a hit gives a member not owned yet, by weight, or, where the
  // pool's pick is read as 'any', any member, owned ones too. `next`: the entries of `only` stand for the next new
  // member of their pools, whichever luck gives (a pool's member cannot be chosen)
  input.pools = {};
  for (const e of sim.log.entries) for (const w of e.need.ways || []) {
    if (!w.pool) continue;
    const p = input.pools[w.pool.id] || (input.pools[w.pool.id] = { weights: {}, owned: [], any: !!w.open && readings[w.open] === 'any', next: !!next });
    if (p.weights[e.id] === undefined) { p.weights[e.id] = w.pool.weight; if (sim.book.owned.has(e.id)) p.owned.push(e.id); }
  }
  // the Fortress: a run of the account's own party at its own figures (fortressOf), for what such runs reach; what
  // they do not reach stays at the floor's figures. With `only` it is played only for an entry that asks for it,
  // or where `fortress` says so (a Fortify level as a step: its XP comes from nowhere else).
  const fort = input.endless.find(r => r.bands && r.unit !== 'kill'), touches = w => w.from.raid === (fort && fort.id) || (w.from.of === 'xp' && w.from.skill === 'fortify');
  if (fort && (!only || fortress || input.entries.some(e => (e.need.ways || []).some(touches)))) {
    const f = fortressOf(game, data, sim);
    if (f) {
      const least = [...new Set(sim.log.entries.flatMap(e => (e.need.ways || []).filter(w => w.from.raid === fort.id && w.feat && w.feat.deposits !== undefined).map(w => w.feat.deposits)))];
      fort.own = fortressFigures(game, f, { bands: fort.bands, reach: fort.reach, least });
      rates.fortress = f;
      input.xpLedger = { ...input.xpLedger, fortify: { closed: true, sources: ['the Fortress runs of the account\'s own party'] } };
    }
  }
  // the Chaos Dungeon: a kind of run for each wave it can be reset at (chaosFigures). A band is the account's own
  // (`sole`: had by its own runs alone, at their pace) where nearly all its runs (CLEARS) clear
  // the wave before the band opens; a band it does not reach so is had the cheaper way of its runs and the
  // floor's, and a wave no run reaches stays at the floor's figure. `reach` (the builder's measure) holds the
  // bands to the ones the plan before had as its own (heldReach): the day a band becomes the account's own, its
  // whole cost at the account's pace comes into the plan, which is no loss of the step that got it there.
  const cd = c && input.endless.find(r => r.id === c.raid);
  if (cd) {
    const starts = registered('chaos.specialCurve').value.start, played = c.runs.length;
    // (a band it once had as its own, `had`, stays so while any run of today still plays in it)
    const plays = b => c.runs.filter(r => r.clears.length >= starts[b] - 1).length, once = (had && had.bands) || [];
    cd.sole = Object.keys(starts).filter(b => (plays(b) >= CLEARS * played || (plays(b) > 0 && once.includes(b))) && (!reach || (reach.bands || []).includes(b)));
    const curve = registered('chaos.specialCurve').value, timedWave = w => ofChaos(w) && !!w.feat && w.feat.wave !== undefined && w.feat.underMs !== undefined;
    const glyphs = sim.log.entries.flatMap(e => (e.need.ways || []).filter(timedWave).map(w => ({ wave: w.feat.wave, underMs: w.feat.underMs })));
    // (a kind for each food the runs were played on, chaosOf's `ways`: the first way's by its wave alone, the others' with `#food`)
    // (a run owes nothing for the HP the host ends short by: a dungeon's HP is its own, rule raid.instance)
    const owed = () => ({});
    cd.own = c.ways.flatMap((w, i) => chaosFigures({ food: w.food, runs: w.runs, early: w.early }, { bands: Object.keys(curve.start), chance: chaosBandChance, reach: cd.reach, timed: glyphs })
      .map(o => ({ ...o, ...owed(o, w.food), as: i ? o.as + '#' + w.food : o.as, ...potionsOf(game, sim, o.spent) })));
    rates.chaos = c; rates.chaosSole = cd.sole;
    // a Glyph of a wave: the share of runs that clear the wave in time, a feat of its own ('wave<ms'); with no
    // run in time the wave's own figure stays (with `only` the entry cannot be had now)
    const share = w => Math.max(...cd.own.map(o => o.reach[w.feat.wave + '<' + w.feat.underMs] || 0));
    input.entries = input.entries.flatMap(e => {
      if (!e.need.ways || !e.need.ways.some(timedWave)) return [e];
      const ways = e.need.ways.flatMap(w => !timedWave(w) ? [w] : share(w) > 0 ? [{ ...w, feat: { wave: w.feat.wave + '<' + w.feat.underMs } }] : only ? [] : [w]);
      return ways.length ? [{ ...e, need: { ...e.need, ways } }] : [];
    });
  }
  if (only || now) {
    input.activities = input.activities.filter(a => a.level <= sim.account.skills[a.skill].level);
    input.encounters = input.encounters.filter(m => rates.mobs[m.taskId]);
    // and nothing that is still at the floor's best-ever figures (`optimistic`): no dungeon it does not clear, no Fortress run, no fight time at the top damage rate,
    // and no Barter panel but the one used up by its trades (`ways`: the account's own, where the plan counts what things take; else a panel would pay its XP for nothing)
    input.raids = input.raids.filter(r => rates.raids[r.id]); input.endless = input.endless.filter(r => r.own).map(r => ({ ...r, own: Array.isArray(r.own) ? r.own.map(o => ({ ...o, alone: true })) : { ...r.own, alone: true } })); input.rules = { ...input.rules, panel: inputs && input.rules.panel && input.rules.panel.ways ? input.rules.panel : null };
    // damage is what the kills of the mobs it beats deal (no hour of hitting at the top rate), and a point of it
    // pays what the simulator pays on a task that is not Lucky, to either skill of the style it fights with
    // (each style it has a loadout of: the damage of that style's ways, model.js `style:<family>`)
    const trains = (rates.styles || []).filter(x => x.skills).flatMap(x => ['acc', 'str'].map(train => ({ id: x.skills[train], family: x.family, xp: combatXp(game.G, 1, { skills: x.skills, train, bonus: rates.xpBonus, readings }) })));
    input.best = { ...input.best, damage: trains.length ? { fight: false, trains } : null };
  } else if (rates.earned.kills) {
    // the plan of everything, of an account that beats a mob: its damage is what its kills deal too (no hour of
    // hitting at the top rate), each share as the simulator pays it on a task that is not Lucky. It is taken to
    // fight as well in a style it has no loadout of as in the ones it has: the attack skills of such a style can be
    // paid by any damage (an approximation); the skills of a style it has a loadout of (rates.styles) take the
    // damage dealt in that style alone (`family`)
    // (`reach`: held to the styles of the plan before, a style newly had is still paid as it was)
    const fought = new Map((rates.styles || []).filter(x => x.skills && (!reach || !reach.styles || reach.styles.includes(x.family))).flatMap(x => [[x.skills.acc, x.family], [x.skills.str, x.family]]));
    const trains = Object.values(game.G.COMBAT_STYLE_MAP).flatMap(m => { const skills = { acc: m.accSkill, str: m.strSkill };
      return ['acc', 'str'].map(train => ({ id: skills[train], ...(fought.has(skills[train]) ? { family: fought.get(skills[train]) } : {}), xp: combatXp(game.G, 1, { skills, train, bonus: rates.xpBonus, readings }) })); });
    input.best = { ...input.best, damage: { ...input.best.damage, fight: false, trains: [...new Map(trains.map(t => [t.id, t])).values()] } };
  }
  // inputs: every processing action takes its input (or runs on scraps), what is held is at hand, and the recipes
  // of `crafts` (item ids) the account's levels allow now can be made of what is at hand (sim/craft.js crafting)
  if (inputs) {
    input.best = { ...input.best, inputs: true };
    input.stock = Object.fromEntries(sim.items);
    // (the gear worn is at hand: a chain wears what its steps made without banking it, and a recipe may ask for it)
    const world = sim.log.world;
    for (const id of Object.values((sim.d.equipmentLoadouts || {})[sim.loadout] || {})) if (typeof id === 'string' && world.items[id] && !(input.stock[id] > 0)) input.stock[id] = 1;
    // a recipe asked for brings the recipes of its own materials (a gem weapon's base weapon), as far as the levels allow
    const recipes = new Map();
    // (`later`: a recipe the account's levels, cape or blueprints do not allow yet is taken as it stands in the
    // game's files, bare XP: a first craft of the log is made on the day it can be, and what it waits for is the
    // log's too)
    const add = (id, later = false) => {
      if (recipes.has(id)) return;
      let made;
      try { made = crafting(world, sim.d, () => Infinity, id, { readings }); }
      catch (e) {
        // (a potion is finished at the Brew panel: sim/craft.js finishing, its Brew XP as the panel pays it)
        try { const f = finishing(world, sim.d, () => Infinity, id); made = { skill: 'brew', xp: f.xp.brew, made: f.made, uses: f.uses }; }
        catch (e2) {
          if (!later) return;
          if (world.recipes[id]) {
            const r = world.recipes[id], gates = worldGates(world, { of: 'craft', item: id });
            made = { skill: r.skill, xp: r.xpPerCraft || 0, made: world.items[id].batchSize || 1, uses: (gates.usesBySkill ? gates.usesBySkill[r.skill] : gates.uses).map(u => ({ itemId: u.itemId, qty: u.qty })) };
          } else if (world.finishing.has(id)) {
            const row = world.finishing.get(id)[0];
            made = { skill: 'brew', xp: row.xp, made: 1, uses: [row.unfPotionId, row.rawId, row.procId].filter(Boolean).map(itemId => ({ itemId, qty: 1 })) };
          } else return;
        }
      }
      recipes.set(id, { id, skill: made.skill, xp: made.xp, made: made.made, uses: made.uses.map(u => ({ itemId: u.itemId, qty: u.qty })) });
      for (const u of made.uses) if (world.recipes[u.itemId]) add(u.itemId, later);
    };
    crafts.forEach(id => add(id));
    Object.values(sim.drinks || {}).forEach(id => add(id)); // the potions it drinks in its fights are made as they are used up
    for (const m of Object.values(rates.mobs)) for (const w of m.ways || [m]) for (const id of Object.keys(w.ammo || {})) add(id); // and so are the arrows and missiles its fights use up
    // The first crafts and finishes the log asks for (`firsts`; in a plan of all that is left): each is a recipe
    // of the plan whose craft makes the entry's own unit (model.js), so the plan makes it once of its materials.
    // One whose materials the plan has no source of (not gathered, processed, sold at a stall, dropped, left by
    // the way, made or held) stays as it was, left out, and is told in rates.unpriced
    const unpriced = [];
    if (firsts && !only && !now) {
      const asks = sim.log.entries.filter(e => !sim.book.owned.has(e.id)).flatMap(e => (e.need.ways || []).filter(w => w.from.of === 'craft' || w.from.of === 'finish').slice(0, 1).map(w => ({ entry: e.id, unit: w.from.of, item: w.from.item })));
      for (const f of asks) add(f.item, true);
      const sources = new Set(['gold', ...Object.keys(input.stock).filter(id => input.stock[id] > 0)]);
      for (const a of input.activities) { if (a.input) sources.add(a.id); for (const r of a.loot || []) if (r.itemId) sources.add(r.itemId); }
      for (const stall of Object.values((input.gold && input.gold.costs) || {})) for (const id of Object.keys(stall.items || {})) sources.add(id);
      for (const e of sim.log.entries) for (const w of e.need.ways || []) if (w.from && (w.from.of === 'lootRoll' || w.from.of === 'gathered' || (w.from.of === 'kill' && w.from.band && !w.pool))) sources.add(e.itemId);
      // (and what the log's own rolls leave: a thing of an action's table, of a chest roll, a chest of a finished scroll)
      for (const e of sim.log.entries) for (const w of e.need.ways || []) if (w.from && !w.pool && ((w.from.of === 'action' && w.chance > 0) || w.from.of === 'chestRoll' || w.from.of === 'scroll')) sources.add(e.itemId);
      const known = new Map(), sourced = id => {
        if (sources.has(id)) return true;
        if (known.has(id)) return known.get(id);
        known.set(id, false); // (a recipe that asks for itself has no source)
        const ok = recipes.has(id) && recipes.get(id).uses.every(u => sourced(u.itemId));
        known.set(id, ok);
        return ok;
      };
      for (const f of asks) {
        const r = recipes.get(f.item);
        if (r && r.uses.every(u => sourced(u.itemId))) r.unit = f.unit; else unpriced.push(f.entry);
      }
      for (const [id, r] of [...recipes]) if (!r.uses.every(u => sourced(u.itemId))) recipes.delete(id);
    }
    rates = { ...rates, unpriced };
    input.crafts = [...recipes.values()];
    if (input.crafts.length) {
      // what the recipes ask for that a mob drops (a gem): each loot roll of that mob leaves it at its chance
      const asked = new Set(input.crafts.flatMap(c => c.uses.map(u => u.itemId)));
      input.drops = {};
      for (const e of sim.log.entries) for (const w of e.need.ways || []) if (w.from && w.from.of === 'lootRoll' && asked.has(e.itemId)) (input.drops[w.from.encounter] ||= {})[e.itemId] = w.chance;
      // and what gathering or a raid's kills leave by the way (model.js `leaves`): a Chaos or God raw, by the item
      // gathered at its chance (rule raw.godChaos); a Chaos Dungeon component, by the hit of its band (its share of
      // the fifth of the band's rate: rule chaos.specialCurve)
      // a thing the log has by a roll of an action that no loot row of the plan's activities gives as an item
      // (Barding Notes, at its share of Bard's misc row as the plan reads it: rule bard.misc; a Thief's Gauntlets by
      // the Plunder action of its tier), by the action at its chance; the Wayfarer's Wrap, by the chest roll of its
      // tier (rule chest.rolls); and a chest, by a finished scroll that is kept and not opened (input.kept: { tier:
      // item }, model.js `keep`; rule scroll.chest)
      input.leaves = {}; input.kept = {};
      const looted = new Set(input.activities.flatMap(a => (a.loot || []).map(r => r.itemId).filter(Boolean)));
      for (const e of sim.log.entries) for (const w of e.need.ways || []) {
        if (!w.from || !asked.has(e.itemId)) continue;
        if (w.from.of === 'gathered') (input.leaves['gathered:' + w.from.item] ||= {})[e.itemId] = w.chance;
        else if (w.from.of === 'kill' && w.from.band && !w.pool) (input.leaves['kill:' + w.from.raid + '/' + w.from.band] ||= {})[e.itemId] = (w.factor || 1) * (w.share || 1);
        else if (w.from.of === 'action' && w.chance > 0 && !w.pool && !looted.has(e.itemId)) (input.leaves['action:' + w.from.skill + '/' + (w.from.activity !== undefined ? w.from.activity : 't' + w.from.tier)] ||= {})[e.itemId] = w.chance;
        else if (w.from.of === 'chestRoll' && !w.pool) (input.leaves['chestRoll:t' + w.from.tier] ||= {})[e.itemId] = w.chance;
        else if (w.from.of === 'scroll') input.kept[w.from.tier] = e.itemId;
      }
      // a gem weapon at hand gives its gems back when scrapped, for its gold (rule gem.scrap)
      // (and one a first craft of the plan makes: its gems go on to the next weapon)
      input.scraps = [...new Set([...Object.keys(input.stock).filter(id => input.stock[id] > 0), ...input.crafts.filter(c => firsts && !only && !now).map(c => c.id)])].filter(id => world.items[id] && world.items[id].gemTier).flatMap(id => {
        try { const back = scrapping(world, () => Infinity, id); return [{ id, gold: back.gold, gems: back.gems }]; } catch (e) { return []; }
      });
    }
  }
  // a Glyph asks a clear under a time: in a dungeon the account clears, the share of its clears that are that fast
  // (none of them: the floor's figure stays, one clear, and with `only` the entry cannot be had now)
  const fast = w => { const t = rates.raids[w.from.raid].times; return t.filter(s => s * 1000 < w.feat.underMs).length / t.length; };
  const timed = w => w.from && w.from.of === 'run' && rates.raids[w.from.raid] && w.feat && w.feat.underMs !== undefined;
  input.entries = input.entries.flatMap(e => {
    if (!e.need.ways || !e.need.ways.some(timed)) return [e];
    const ways = e.need.ways.flatMap(w => !timed(w) ? [w] : fast(w) > 0 ? [{ ...w, chance: w.chance * fast(w) }] : only ? [] : [w]);
    return ways.length ? [{ ...e, need: { ...e.need, ways } }] : [];
  });
  // the queue: a task done is an option of its row (queueOf), for the activities and mobs this plan plays
  const rowsOf = queue ? queueOf(game, sim, input, { spent, now: !!(only || now), levers, credits, small: down, reserved }) : null;
  if (rowsOf) input.queue = rowsOf;
  return { rates, input };
}

/**
 * What a plan played of its own, for holding a later plan to it (planInput's `reach`, the builder's measure): the
 * mobs it beats, the dungeons it clears and, where it played it, the Chaos Dungeon with the bands it had as its own.
 */
/**
 * What a plan had as the account's own, with its figures, for a later plan of the same account further on
 * (planInput's `had`): the mobs it beat, the dungeons it cleared, the Chaos Dungeon bands that were its own.
 */
export const hadReach = plan => {
  const own = all => Object.fromEntries(Object.entries(all).map(([id, { both, ...figures }]) => [id, figures]));
  return { mobs: own(plan.rates.mobs), raids: own(plan.rates.raids), bands: plan.rates.chaosSole || [] };
};

export const heldReach = plan => ({ mobs: Object.keys(plan.rates.mobs), raids: [...Object.keys(plan.rates.raids), ...(plan.rates.chaos ? [plan.rates.chaos.raid] : [])], bands: plan.rates.chaosSole || [], tries: Object.keys(plan.rates.raidTries || {}), styles: (plan.rates.styles || []).map(x => x.family) });

/**
 * A plan kept until it is stale: `solve(sim)` (for the real game: sim => planOf(game, data, sim)) runs again only
 * when an activity is newly reached, `every` tasks have been done since the last solve, or `stamp(sim)` (a string of
 * the caller's: what else the plan hangs on) has changed. Returns sim => plan, with
 * `failed`: how many solves threw and left the last plan standing.
 */
export function planner(solve, { every = 5, stamp = null } = {}) {
  let plan = null, reached = '', tasks = 0;
  const look = sim => {
    const open = {}, done = Object.values(sim.tasksDone).reduce((t, n) => t + n, 0);
    for (const a of sim.log.world.activities.values()) if (a.level <= sim.account.skills[a.skill].level) open[a.skill] = (open[a.skill] || 0) + 1;
    const now = JSON.stringify(open) + (stamp ? stamp(sim) : '');
    if (!plan || now !== reached || done - tasks >= every) {
      // a solve that fails (the simplex does not finish on every programme yet) leaves the last plan standing:
      // the plan is an estimate to steer by, and it is tried again when the next task is done
      try { plan = solve(sim); } catch (e) { if (!plan) throw e; look.failed++; }
      reached = now; tasks = done;
    }
    return plan;
  };
  look.failed = 0;
  return look;
}
