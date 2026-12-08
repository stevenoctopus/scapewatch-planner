// Per-track rates for the simulator: what one hour on each track gives, from game data, client formulas and
// measurements only. A track with no source is { known: false, missing: '<what to measure>' }, never a guess.
//
// Track = { known: true, hours: 1, xp: {[skill]: perHour}, luckXp, gold, drops: [{key, perHour}] }
//       | { known: false, missing }
// Ids: 'skill:<s>:t<tier>' (rollable skilling skills, one per activity tier the account can do now: Ruling AC, Task
// 7g2; 'skill:<s>' only for an unknown track when the skill has no tier at all; a processing skill paired with a
// gathering skill also has 'skill:<s>:t<tier>:scrap', its Scrap variant: Task 7i, PROCESS_PAIRS below), 'combat:<melee|range|magic>:<accuracy|
// strength>', 'delve:<raid>', 'fortify', 'quests'; on demand (fightTrack), 'fight:<taskId>' for one monster.
//
// Skilling tiers (Ruling AC): in the game a task can be of any activity your level allows, so each tier is a track of
// its own (skillBases), with that tier's activity's figures below and its tier-matched drops (drops.js: telescopes,
// almanacs, Thief's Gauntlets, Bard's scroll tiers 0..min(10, tier + 1), Discover's steps at its successful actions).
// The split picks among them; the best tier is one of them (no separate best-activity track).
//
// Combat (combat.js fight): a fight pays XP to the chosen skill of the style family's XP toggle (accuracy: strike /
// sight / focus; strength: heft / draw / surge), plus Life, plus the secondary (accuracy: Dodge; strength: Defend),
// plus Spirit and Slay. So there is one track per family and toggle, 'combat:<family>:<toggle>': the best safe fight
// for that family with that toggle (over the family's loadouts and the monsters your Slay level allows; score = total
// XP per hour), and the split can train either skill of a family and either secondary.
//
// Lucky tasks (docs/mechanics.md, valuation.optionValue; tips.json: "Every rolled task has a small chance to be Lucky:
// 2x XP, 2x rewards, and no failed actions. XP from a Lucky task also grants Luck XP."), with chance c:
//  - skilling: the game's own task figures, skilling.taskRates, for a normal and a lucky task of the tier's activity at
//    the default size (gather 60, process 40, Discover 40: taskSize; 1 for a skill with no default: every figure is
//    linear in the size, so the rates don't depend on it). A lucky action never fails, makes the progress of a successful normal action
//    (Ruling V, changelog v0.9.87: "Lucky tasks no longer run at double speed") and pays 2× XP and 2× rewards. Luck
//    gets the lucky task's full (doubled) XP (changelog v0.8.7: each action floats "both the skill XP and the mirrored
//    Luck XP"). With τ_n, X_n, A_n (seconds, XP, actions of a normal task), τ_l, X_l, A_l (a lucky one) and success
//    chance s:
//      skill XP/h = ((1−c) X_n + c X_l) / ((1−c) τ_n + c τ_l)       (× 3600 s/h, as every rate below)
//      Luck XP/h  = c X_l / ((1−c) τ_n + c τ_l)                      (optionValue: xp.luck = r.xp of the lucky task)
//      successful actions/h = ((1−c) s A_n + c · 2 A_l) / ((1−c) τ_n + c τ_l)   (a lucky action's rewards count twice)
//      gold/h = gold per successful action × that: the published figure of the tier (plunderGoldPerSuccess; Bard's
//      amount is not published and counts as 0), the same at every success chance.
//    A normal task's XP includes the fails' XP (max(1, ⌊XP/10⌋) each), as taskRates counts it.
//  - slay (combat): c is the slay chance (3% cap, no lever). As optionValue counts it (Ruling F), a lucky slay task takes
//    the same kills, doubles the Slay XP and the XP of the trained skill, and gives Luck both doubled amounts
//    (changelog v0.9.0: "Lucky slay tasks now grant Luck XP equal to both the doubled chosen-skill XP per hit and the
//    doubled slay XP per kill"). A kill can't fail, so a lucky slay task takes the same time and only the XP doubles
//    (skill XP × (1 + c), Luck XP 2c (Slay + trained XP) per hour). Its 2× rewards are the loot quantities
//    (optionValue: lootMult); the rare-drop odds per kill are not doubled there (chance ÷ mult), so the log's drop
//    rolls per kill are the same on a lucky slay task.
// Drops are left to the drop model (drops.js `dropRates`), so `drops` is empty here. Known tracks carry a `src` with
// what the drop model and the daily lucky stamp need:
//  - skill:  { kind: 'skill', skill, tier, successPerHour (successful actions, a lucky action counted twice), taskLuckXp,
//    tasksPerHour (tasks completed per hour, normal and lucky mixed: 3600 / ((1−c) τ_n + c τ_l); null with no default
//    task size) }
//    plus successActionsPerHour (a lucky action counted once; the first-action log entries, firsts.js), alt: true on an
//    alternate activity's track (Task FA), for Bard, scrollsPerHour [Treasure Scrolls of tier 0..10 per hour] and, for
//    Discover, stepsPerHour (scroll steps completed per hour; scrolls.js); and the material
//    flow (Task 7i, PROCESS_PAIRS): uses { pool: units per hour } on a real-input processing tier, makes { pool: units
//    per hour } on it and on a paired gathering tier, scrap: true on a Scrap variant; activityId: the tier's activity
//    (the recipe note; the nodes it works at, simulate.js's scroll trips)
//  - combat, fight: { kind: 'fight', taskId, killsPerHour, rollsPerKill (corrupted kills roll the loot 2 more times),
//    slayTasksPerHour (kills per hour ÷ the slay task size 40), taskLuckXp }
//  - delve:  { kind: 'raid', raidId, loadoutId, runsPerHour (finished runs), attemptsPerHour, clearChance, clearTimes,
//             sampled, rares: [{ itemId, p }], se } (dungeonTracks)
//  - fortify: { kind: 'fortress', runsPerHour, seconds, waves, clears, deposits, rareShare, banners, ledgers, role,
//    clones, rare } — the best party's run (fortress.js), rare = the recorded odds (cal.rare). See fortifyTrack.
// taskLuckXp is the Luck XP of one lucky task of the default size (gather 60, process 40, slay 40 kills;
// docs/mechanics.md; Discover 40): its full doubled XP (skilling: X_l; slay: 2 × 40 × (Slay + trained XP per kill)),
// or null when the skill has no default size.

import { toPlayer, levelFor, totalLevel, unlockKeyOf } from './state.js';
import { luckChanceFor, R, unlockCount } from '../rules.js';
import { STYLE_MAP, COMBAT_SKILLS, RESPAWN_REDUCTION_ALMS } from '../combat.js';
import { RARE_ONE_IN, DELVE_MULT, DELVE_DONE, raidRareChance } from '../raids.js';
import { dungeonPlan, dungeonStatsKept, RUN_OVERHEAD, DUNGEON_NOTES } from '../dungeon.js';
import { FORTRESS, ROLE_SKILLS } from '../fortress.js';
import { TIERS, scrollChance, scrollStepChance, bardNotesChance } from './scrolls.js';
import { firstsLogOf, ownedEntry } from './drops.js';
import { firstOf, SKILL_YIELDS, JAR_SKILLS, jarChance, JAR_PUBLISHED_NOTE } from './firsts.js';
import { activityNodes, bagKind, bagSlots, taskWalkPx, walkVigorXp, WALK_NOTES } from './walking.js';
import { baseTaskQuantity, taskQuantity } from './taskQueue.js';
import { potionDuration, potionEfficiency, almsOf, potionKind, potionRecipes, combatPotionsOf, POTION_ATTACK_NOTE, SPIRIT_POTION_NOTE, POTION_EFFICIENCY_NOTE } from './potions.js';
import { stallGoldPerItem, NOTES as BARTER_NOTES } from './barter.js';
import { plunderFailDamage } from './food.js';
import { craftWays, craftPools } from './crafting.js';

// Skills trained by something other than a skilling task: combat (fights), Slay (slay tasks), Luck (lucky tasks and
// log entries), Alms (gold donated), Delve (dungeons), Fortify (the Fortress).
const NOT_SKILLING = new Set([...COMBAT_SKILLS, 'slay', 'luck', 'alms', 'delve', 'fortify']);
// Skills whose actions pay gold (Plunder, and Bard on some rolls).
const GOLD_SKILLS = new Set(['plunder', 'bard']);
// Gold of a successful action, from what the game publishes and never from recordings (Steven, 7 Dec 2026: "ALWAYS use
// the game's published rates"; the recorder's old "gold per action" counted each gold drop as 1 gold):
//  - Plunder: the game wiki's loot table (scapewatch.com/wiki/activities/plunder/<activity>.html and
//    wiki/items/gold.html, read 7 Dec 2026), the same weights at every tier: Gold 50 (the common roll, "49.5%") and
//    Gold 1 (the jackpot, "1.0%") of 101 per successful action. Amounts, from the client's changelog (v0.7.7 "Common
//    gold drops scale 5x (e.g. Highwaymen 1-5 to 5-25, Syndicate Bosses 31-85 to 155-425)", "Rare jackpot gold drops
//    scale 5x (e.g. Highwaymen 100 to 500, Syndicate Bosses 1600 to 8000)", then "Plunder coin payouts halved across
//    all 11 tiers - both common gold rolls and rare jackpots"): common T0 2.5–12.5 and T10 77.5–212.5, jackpot T0 250
//    and T10 4,000. A range pays its mean (PLUNDER_MEAN_NOTE). Tiers 1–9 are not published: a straight line by tier
//    between the two ends (Steven's choice, 7 Dec 2026; the first figures, 1–5 and 31–85, are 1 + 3t to 5 + 8t at
//    both ends): PLUNDER_TIER_NOTE on a tier between.
//  - Bard: a gold roll's chance is the client's (scrolls.bardGoldChance), but what a roll pays is published nowhere
//    (wiki, client, changelog): 0, a lower bound (BARD_GOLD_NOTE).
// Coin Purses add 1% each (purseOf), and a lucky action's rewards count twice (successPerHour).
export const PLUNDER_GOLD = Object.freeze({ weight: 101, common: 50, jackpot: 1, commonT0: 7.5, commonT10: 145, jackpotT0: 250, jackpotT10: 4000 });
export const PLUNDER_TIER_NOTE = "unmodelled: Plunder's gold amounts are published for T0 and T10 only; the tiers between are a straight line by tier";
export const PLUNDER_MEAN_NOTE = "unmodelled: a Plunder gold roll pays the middle of its published range (how the server spreads it is not published)";
export const BARD_NOTES_NOTE = 'a lower bound: Bard actions give Barding Notes at the published weights (misc 30 of the table, notes 4 of the misc 14.5), counted as one note a drop with every misc entry in the roll; which misc entries a tier has and how many notes a drop gives are not published';
export const BARD_GOLD_NOTE = "unmodelled: what a Bard gold roll pays is not published; Bard gold counts as 0 (a lower bound)";
/** Mean gold of a successful Plunder action of tier `t` (0–10), before Coin Purses. */
export function plunderGoldPerSuccess(t) {
  const G = PLUNDER_GOLD, x = Math.max(0, Math.min(10, t || 0)) / 10;
  const common = G.commonT0 + (G.commonT10 - G.commonT0) * x, jackpot = G.jackpotT0 + (G.jackpotT10 - G.jackpotT0) * x;
  return (G.common * common + G.jackpot * jackpot) / G.weight;
}
const FAMILY = { strike: 'melee', sight: 'range', focus: 'magic' };
const FAMILIES = ['melee', 'range', 'magic'];

const unknown = missing => ({ known: false, missing });
const known = (xp, luckXp = 0, gold = 0, src) => (src ? { known: true, hours: 1, xp, luckXp, gold, drops: [], src } : { known: true, hours: 1, xp, luckXp, gold, drops: [] });
// Default task sizes (docs/mechanics.md "Task rolls"): gather 60, process 40, slay 40 kills.
const TASK_QTY = { gather: 60, process: 40, slay: 40 };

// The default task size of a skilling skill (docs/mechanics.md "Task rolls"): gather 60, process 40, or null when the
// rules give it none. Discover is a 'processing' skill in the game's skills.json, so its tasks have the client's
// DEFAULT_PROCESS_QUANTITY, 40 (Task 7g2); it is not in R.PROCESS_SKILLS, which also drives the material-save chance
// (skilling.doubleOrSave), so only its task size is taken from the category here.
const PROCESS_CATEGORY = new Set([...R.PROCESS_SKILLS, 'discover']);
export const taskSize = skill => (R.GATHER_SKILLS.includes(skill) ? TASK_QTY.gather : PROCESS_CATEGORY.has(skill) ? TASK_QTY.process : null);

// The game's task size (taskQueue.js; client rules DEFAULT_*_QUANTITY + QUANTITY_BONUS_* per QUANTITY_MILESTONE_INTERVAL
// total levels, adjustedBaseQuantity with the quantity lever, quantityRange ½..1½): the mean size of a task of skill
// `skill` (activity `activityId`) or, with skill 'slay', of a slay task on monster `activityId`, at total level `total`
// with the Task Weights quantity levers `weights` (customState.weights; absent: lever 0). Steven, 7 Dec 2026: sizes
// grow with total level. A skilling tier's figures are those of a task of this size (skillBasesAt: with walking, the
// bank trips per task depend on it); a fight's are linear in it, so sizedTrack scales its per-task figures (slay tasks
// per hour, a slay task's Luck XP) from the default 40. The size is the range's mean (taskQueue.QUANTITY_NOTE).
export function gameTaskSize(skill, activityId, total, weights) {
  const r = gameTaskRange(skill, activityId, total, weights);
  return r ? r.mean : null;
}
/** gameTaskSize's whole roll: taskQuantity's { base, min, max, mean }, or null. */
export function gameTaskRange(skill, activityId, total, weights) {
  const kind = skill === 'slay' ? 'slay' : R.GATHER_SKILLS.includes(skill) ? 'gather' : PROCESS_CATEGORY.has(skill) ? 'process' : null;
  if (!kind) return null;
  const aw = weights && weights.activities && weights.activities[skill];
  const lever = (aw && aw[activityId] && aw[activityId].quantity) || 0;
  return taskQuantity(baseTaskQuantity(kind, total), lever);
}
const taskWeightsOf = ctx => ctx.taskWeights || (ctx.taskQueue && ctx.taskQueue.weights) || null;
// sizedTrack: the track with its per-task figures at the game's size, one object per (track, size) so callers that
// memoise by track object keep working
const sizedMemo = new WeakMap();
function sizedTrack(t, total, weights) {
  const src = t && t.known && t.src;
  if (!src) return t;
  let skill, id, def, fields;
  if (src.kind === 'fight') { skill = 'slay'; id = src.taskId; def = TASK_QTY.slay; fields = ['slayTasksPerHour', 'taskLuckXp']; }
  else return t;
  const size = def ? gameTaskSize(skill, id, total, weights) : null;
  if (!size || size === def) return t;
  let byT = sizedMemo.get(t);
  if (!byT) sizedMemo.set(t, byT = new Map());
  let out = byT.get(size);
  if (!out) {
    const s2 = { ...src, taskSize: size };
    for (const f of fields) if (typeof src[f] === 'number') s2[f] = f === 'taskLuckXp' ? src[f] * size / def : src[f] * def / size;
    if (src.stamp) s2.stamp = sizedTrack(src.stamp, total, weights);
    out = { ...t, src: s2 };
    byT.set(size, out);
  }
  return out;
}
function sizedTracks(tracks, st, p, ctx) {
  const total = totalLevel(st, p), w = taskWeightsOf(ctx);
  for (const id in tracks) tracks[id] = sizedTrack(tracks[id], total, w);
  return tracks;
}

// Material flow (Task 7i, Ruling AF). The game pairs each processing skill with the gathering skill whose raws it uses
// (client SKILLING_GATHER_PAIRS fish→cook, mine→smith, forage→craft, invoke→imbue; SKILLING_FARM_PAIRS farm raw→brew
// unf potion), tier for tier. A processing action with no raw in the bank runs on Scrap: half XP, no product
// (docs/mechanics.md "Scrap", skilling.taskRates' scrapShare). So each processing tier is two tracks:
//  - 'skill:<s>:t<k>' (real input): the tier's figures as before, plus src.uses = { rawPool(g, k): raws per hour } and
//    src.makes = { madePool(s, k): products per hour }. Raws per hour = every action per hour (a lucky action once) ×
//    (1 − material save): a failed action uses its input too (Ruling AL: the default reading, the client does not say;
//    noted, FAILED_INPUT_NOTE, while src.inputDefault). Measured inputs per action (ctx.measured.inputUse['<s>:<k>'] =
//    { perSuccess, perFail, nSuccess, nFail }, app/knowledge.js inputUse) replace the default per class (successes,
//    fails) once it has MIN_INPUT_ACTIONS actions: raws per hour = successes × perSuccess + fails × perFail.
//    Products per hour = successful actions, a lucky action twice (Ruling V: 2x rewards), which is src.successPerHour.
//    src.activityId is the tier's activity (for the recipe note).
//  - 'skill:<s>:t<k>:scrap': skilling.taskRates with no input (haveInputs 0): half XP on every action, so half the
//    skill XP, Luck XP and lucky-task Luck XP (and so half the pet and lucky-tool rolls, which drops.js reads off the
//    XP); the same actions and tasks; src.scrap true; no uses, no makes.
// A gathering tier of a paired skill gets src.makes = { rawPool(g, k): successful actions (a lucky action twice) × (1 +
// double gather) per hour } (skilling's progress per action). Raws are pooled per (gathering skill, tier): the
// simulator has one activity per tier (skillBases), and the pairing is tier for tier, so a tier's raws are one pool
// whatever the activity (Brew's tiers with two herbs pool them: POOLED_NOTE). Products are pooled the same way per
// (processing skill, tier). The bank stock of each pool (materialStock) is read through the recorded recipes
// (ctx.measured.recipes, app/knowledge.js: 'skill:activityId' → { input, output }); a tier with no recipe recorded
// starts from 0 (stockNote, a note per such activity that gets time). The split's LP holds every pool a track draws on (allocate.js aux.pools / aux.stock), and
// simulate.js carries the stock.
export const PROCESS_PAIRS = Object.freeze({ cook: 'fish', smith: 'mine', craft: 'forage', imbue: 'invoke', brew: 'farm' });
const GATHER_PAIRS = Object.fromEntries(Object.entries(PROCESS_PAIRS).map(([p, g]) => [g, p]));
/** The pool of gathering skill g's tier-t raws: 'raw:<g>:t<t>'. */
export const rawPool = (g, t) => 'raw:' + g + ':t' + t;
/** The pool of processing skill s's tier-t products: 'made:<s>:t<t>'. */
export const madePool = (s, t) => 'made:' + s + ':t' + t;
/** Fewest recorded actions of a class (successes, fails) of a processing tier before its measured inputs per action are used. */
export const MIN_INPUT_ACTIONS = 50;
export const FAILED_INPUT_NOTE = 'unmodelled: a failed processing action is taken to use its input (the default reading: the client does not say) until the inputs used per action are measured';
export const POOLED_NOTE = 'unmodelled: the raws of one gathering tier are one pool (one activity per tier; Brew tiers with two herbs share them)';
/** The note for a real-input processing activity with no recorded recipe (its bank stock can't be read): M3. */
export const stockNote = (skill, activityId) => 'unmodelled: no recorded recipe for ' + skill + ' ' + activityId + ': its raws and products in the bank count as 0';
export const PRODUCT_NOTE = 'unmodelled: processed products are counted, not used (food eaten in fights, crafting)';

/**
 * The bank's materials by pool, { pool: qty }: each bank item recorded as the input or output of an activity
 * (ctx.measured.recipes, 'skill:activityId' → { input, output }) of a paired skill goes to that activity's tier's pool
 * (a processing input to its gathering skill's raw pool, a processing output to its product pool, a gathering output
 * to its raw pool). 'scrap_loot' is Scrap, never a raw. The bank is p.bank ([{ itemId, qty }], or count for qty).
 * With `items` (m.items), banked fight materials (gems: isFightMaterial) and arrows and missiles (isAmmo) go to their
 * 'item:<id>' pool too, and so does
 * banked food to the pool it is eaten from (foodPools: a cooked fish to its Cook tier's, a Life Soup to its own).
 */
export function materialStock(p, ctx, items) {
  const out = {};
  if (!p || !Array.isArray(p.bank)) return out;
  const poolOf = { ...movementPoolsOf(ctx), ...poolOfItems(ctx) };
  for (const b of p.bank) {
    const pool = b && (poolOf[b.itemId] || (potionKind(b.itemId) ? potionPoolOf(b.itemId, ctx) : null) || (isFightMaterial(items, b.itemId) || DISCOVERY_INPUTS.has(b.itemId) || isAmmo(items, b.itemId) ? itemPool(b.itemId) : null) || foodPoolOf(items, ctx, poolOf, b.itemId)), q = b && (b.qty || b.count);
    if (pool && q > 0) out[pool] = (out[pool] || 0) + q;
  }
  // the combat, spirit and discovery potions being drunk (and queued behind them): their attacks / charges / tasks
  // left, as a share of a potion (POTION_QUEUE_NOTE: the field the export holds is read whatever its name)
  for (const q of ['melee', 'ranged', 'magic', 'defensive', 'spirit', 'discovery']) {
    const list = p.activePotions && p.activePotions[q];
    for (const x of Array.isArray(list) ? list : []) {
      const id = x && x.potionId, left = x && queueLeft(x), d = id && potionDuration(id, almsOf(p));
      if (id && left > 0 && d > 0 && potionKind(id)) { const pl = potionPoolOf(id, ctx); out[pl] = (out[pl] || 0) + left / d; }
    }
  }
  // the movement potion being drunk (and any queued): its charges left, as a share of a potion (one lasts
  // potionDuration(id, Alms) charges: Potion Efficiency at the player's Alms level now)
  // teleport crystals (items.json consumableType 'teleport'): chargesPerUse each in the bank, plus the charges left
  // active (activePotions.teleport [{ tier, chargesRemaining }]), per tier in 'teleport:t<k>' (walking.js)
  for (const b of p.bank) {
    const it = b && items && items[b.itemId], q = b && (b.qty || b.count);
    if (it && it.consumableType === 'teleport' && it.teleportTier > 0 && q > 0) out['teleport:t' + it.teleportTier] = (out['teleport:t' + it.teleportTier] || 0) + q * (it.chargesPerUse || 0);
  }
  const tp = p.activePotions && p.activePotions.teleport;
  for (const x of Array.isArray(tp) ? tp : []) if (x && x.tier > 0 && x.chargesRemaining > 0) out['teleport:t' + x.tier] = (out['teleport:t' + x.tier] || 0) + x.chargesRemaining;
  const mv = p.activePotions && p.activePotions.movement;
  for (const x of Array.isArray(mv) ? mv : []) {
    const P = x && R.MOVEMENT_POTION_LOOKUP[x.potionId], y = x && x.yardsRemaining;
    if (P && y > 0) out[potionPool(x.potionId)] = (out[potionPool(x.potionId)] || 0) + y / potionDuration(x.potionId, almsOf(p));
  }
  return out;
}

// Movement potions (R.MOVEMENT_POTION_LOOKUP, R.MOVEMENT_POTION_FINISH). Finished potions are pool 'potion:<id>' (bank
// stock and the active potion's charges left only: the sim makes none ahead of use), Jars of Sweat 'item:jar_of_sweat'
// (bank stock, and fights on monsters whose loot table has them: fightItemsOf; Vigor's rate is unknown, JAR_RATE_NOTE), and an (Unf) potion is its Brew tier's product pool (made:brew:t<k>, a tier with
// that one activity: T3 Swift, T6 Fleet, T9 Haste, so the pool is that item alone).
/** The pool of finished movement potion `id`: 'potion:<id>'. */
export const potionPool = id => 'potion:' + id;
// What is left of a potion in an activePotions queue: attacksRemaining (combat, seen in the export), yardsRemaining
// (movement), or the first other '…Remaining' number (spirit and discovery queues: their field is not in the export).
export const POTION_QUEUE_NOTE = 'unknown: the field a spirit / discovery potion queue keeps its charges in (none in the export yet); read as any "…Remaining" number';
function queueLeft(x) {
  if (x.attacksRemaining > 0) return x.attacksRemaining;
  if (x.yardsRemaining > 0) return x.yardsRemaining;
  for (const k of Object.keys(x)) if (/Remaining$/.test(k) && x[k] > 0) return x[k];
  return 0;
}
/**
 * The pool potion `id` is held in: a spirit potion (made directly by the Brew activity of its id) its Brew tier's
 * product pool, madePool('brew', tier), when ctx.ad has that activity; every other potion 'potion:<id>'.
 */
export function potionPoolOf(id, ctx) {
  if (potionKind(id) === 'spirit') {
    const a = ((ctx && ctx.ad && ctx.ad.brew && ctx.ad.brew.activities) || []).find(x => x.id === id);
    if (a) return madePool('brew', a.tier || 0);
  }
  return potionPool(id);
}
/**
 * The pool of every activity's output of a paired skill, { itemId: pool } (from ctx.ad: an activity's id is the item
 * it makes): a gathering output its raw pool, a processing output its product pool. The pools a potion finish draws on.
 */
export function activityPoolsOf(ctx) {
  const out = {}, ad = (ctx && ctx.ad) || {};
  for (const skill of Object.keys(ad).sort()) {
    const P = PROCESS_PAIRS[skill] ? s => madePool(skill, s) : GATHER_PAIRS[skill] ? s => rawPool(skill, s) : null;
    if (P) for (const a of ad[skill].activities || []) if (a && a.id && !out[a.id]) out[a.id] = P(a.tier || 0);
  }
  return out;
}
/** The pool of a fight material (Jar of Sweat, a gem): 'item:<itemId>'. */
export const itemPool = id => 'item:' + id;
export const JAR_POOL = itemPool('jar_of_sweat');
// Gold for Barter (barter.js): a real Barter action pays for the item it buys from the gold you hold. The pool is the
// gold held (st.gold); simulate.js keeps it, and the gold earned by the tracks that pay gold feeds it while gold is
// kept, not donated.
export const GOLD_POOL = itemPool('gold');
/**
 * What a measured Barter stall puts in the material pools per item bought: { pool: share } (a raw of a gathering skill
 * to its tier's raw pool, a product of a processing skill to its tier's product pool, by the item's own skill and
 * tier in m.items; anything else is left out).
 */
export function stallPools(items, shares) {
  const out = {};
  for (const [id, q] of Object.entries(shares || {})) {
    const it = items && items[id];
    if (!it || typeof it.tier !== 'number') continue;
    let pl = null;
    if (it.type === 'raw' && GATHER_PAIRS[it.skill]) pl = rawPool(it.skill, it.tier);
    else if (it.type === 'processed' && PROCESS_PAIRS[it.skill]) pl = madePool(it.skill, it.tier);
    if (pl) out[pl] = (out[pl] || 0) + q;
  }
  return out;
}
export const JAR_RATE_NOTE = JAR_PUBLISHED_NOTE; // (kept under its old name: the jars' rate is the published one now)
/** { itemId: pool } for the movement potions, Jars of Sweat and (Unf) movement potions (their Brew tier from ctx.ad). */
export function movementPoolsOf(ctx) {
  const out = { jar_of_sweat: JAR_POOL };
  const acts = (ctx && ctx.ad && ctx.ad.brew && ctx.ad.brew.activities) || [];
  for (const id of Object.keys(R.MOVEMENT_POTION_FINISH)) {
    out[id] = potionPool(id);
    const a = acts.find(x => x.id === R.MOVEMENT_POTION_FINISH[id].unf);
    if (a) out[a.id] = madePool('brew', a.tier || 0);
  }
  return out;
}

/**
 * Which material pool each item recorded as the input or output of an activity of a paired skill belongs to,
 * { itemId: pool } (materialStock's reading of ctx.measured.recipes; crafting.js maps recipe materials with it).
 */
export function poolOfItems(ctx) {
  const recipes = ctx && ctx.measured && ctx.measured.recipes, ad = (ctx && ctx.ad) || {};
  const poolOf = {};
  if (!recipes) return poolOf;
  for (const key of Object.keys(recipes).sort()) {
    const r = recipes[key], i = key.indexOf(':'), skill = key.slice(0, i), act = key.slice(i + 1);
    const a = r && ad[skill] && (ad[skill].activities || []).find(x => x.id === act);
    if (!a) continue;
    const t = a.tier || 0;
    if (PROCESS_PAIRS[skill]) {
      if (r.input && r.input !== 'scrap_loot') poolOf[r.input] = rawPool(PROCESS_PAIRS[skill], t);
      if (r.output) poolOf[r.output] = madePool(skill, t);
    } else if (GATHER_PAIRS[skill] && r.output) poolOf[r.output] = rawPool(skill, t);
  }
  return poolOf;
}

// Food (food.js): an item with healHP (items.json). A cooked fish is its Cook tier's product, 'made:cook:t<k>': by
// the recorded recipe, else by the game's own data (the Cook activity of the same id, ctx.ad.cook.activities, and the
// item's skill 'cook': the two recorded recipes, shrimp and perch, both make the item their activity is named for).
// Any other food no recipe makes (Life Soups from chests, Plunder and Bard) is its own 'item:<id>' pool. A food a
// recipe puts in another skill's product pool (shared with that tier's other products) is left out: the plan then
// eats less than the bank holds, never more.
function foodPoolOf(items, ctx, poolOf, id) {
  const it = items && items[id];
  if (!it || !(it.healHP > 0)) return null;
  if (poolOf[id]) return poolOf[id].startsWith('made:cook:') ? poolOf[id] : null;
  const a = it.skill === 'cook' && ctx && ctx.ad && ctx.ad.cook && (ctx.ad.cook.activities || []).find(x => x.id === id);
  return a ? madePool('cook', a.tier || 0) : itemPool(id);
}
/**
 * The pools that hold something to eat: [{ pool, healHP }] in pool order, over every item with healHP the player has
 * not switched off in the game's food list (p.disabledFoods, { itemId: true }). Two foods in one pool count at the
 * smaller heal.
 */
export function foodPools(p, ctx, items) {
  const poolOf = poolOfItems(ctx), off = (p && p.disabledFoods) || {}, by = {};
  for (const id of Object.keys(items || {}).sort()) {
    if (off[id]) continue;
    const pool = foodPoolOf(items, ctx, poolOf, id);
    if (pool) by[pool] = by[pool] == null ? items[id].healHP : Math.min(by[pool], items[id].healHP);
  }
  return Object.keys(by).sort().map(pool => ({ pool, healHP: by[pool] }));
}

/** The track id of skill s at activity tier t (Ruling AC): 'skill:<s>:t<t>'. */
export const skillTrackId = (s, t) => 'skill:' + s + ':t' + t;
/**
 * The track id of an alternate activity of skill s's tier t (Task FA, firsts.js): 'skill:<s>:t<t>:act:<activityId>', a
 * tier's other activity whose first-action log entry you lack.
 */
export const altTrackId = (s, t, activityId) => skillTrackId(s, t) + ':act:' + activityId;
/** Whether track `id` is a skilling track of skill s: a tier track, or the 'skill:<s>' a skill with no tier track gets. */
export const isSkillTrackOf = (id, s) => id.startsWith('skill:') && id.startsWith(s, 6) && (id.length === 6 + s.length || id.charCodeAt(6 + s.length) === 58); // 58 ':'

// The parts of a skill's tier tracks that don't depend on the lucky-task chance (Ruling AC, Task 7g2): one per activity
// tier the account can do now (unlocked at its level, success chance > 0), in ascending tier order:
// [{ tier, a, qty, succ, n, l }] (n, l: skilling.taskRates of a normal and a lucky task of activity a at the default
// size), or { track } when the skill has no tier at all (one unknown track 'skill:<s>'). A tier whose task figures
// don't come out (no XP, no finite time) is { tier, track: unknown }. Within a tier the activity is the one
// valuation.bestActivityAt's rule picks among that tier's activities: the most XP per hour at your level (success
// chance × success XP × (1 + XP bonus) per second of action; ties: the first in the data); activities without a tier
// are tier 0.
function skillBases(m, pp, skill, ctx) {
  if (!(ctx.ad && ctx.ad[skill])) return { track: unknown(skill + ': no activity data') };
  let total = 0;
  for (const s in pp.skills || {}) total += pp.skills[s].level || 0;
  return pursed(skillBasesAt(m, m.skilling.skillKit(pp, skill), m.skilling.collector(pp), skill, ctx, total), skill, purseOf(pp));
}
// the Coin Purse multiplier of the player the bases are for, on a gold skill's bases (tierTrack reads b.purse)
function pursed(bases, skill, purse) {
  if (GOLD_SKILLS.has(skill) && Array.isArray(bases)) for (const b of bases) b.purse = purse;
  return bases;
}
// skillBases from the skill's kit (skilling.skillKit: what the rate functions read from the player but the collector
// share) at collector share `share`: the cached path keeps the kit while only the log count moves (Task S1).
// A task's size (gameTaskSize): the game's mean size at total level `total` with the activity's quantity lever (the
// figures are those of a task of that size; with walking, bank trips depend on it, so it is not a rescale).
function skillBasesAt(m, k, share, skill, ctx, total = 0, sizeMult = 1) {
  const sd = ctx.ad && ctx.ad[skill];
  if (!sd) return { track: unknown(skill + ': no activity data') };
  const S = m.skilling, L = k.lv;
  const bonus = S.kitXpBonus(k, share);
  const byTier = new Map(), all = new Map();
  for (const a of sd.activities || []) {
    const req = a.level || 1;
    if (req > L) continue;
    const seconds = S.kitDuration(k, share, req), succ = S.kitSuccess(k, share, req);
    if (!(succ > 0)) continue;
    const xph = succ * a.successXP * (1 + bonus) * 3600 / seconds;
    if (!(xph > 0)) continue;
    const t = a.tier || 0, b = byTier.get(t);
    if (!b || xph > b.xph) byTier.set(t, { a, xph });
    (all.get(t) || all.set(t, []).get(t)).push(a);
  }
  if (!byTier.size) return { track: unknown(skill + ': no activity unlocked at level ' + L) };
  const def = taskSize(skill), w = taskWeightsOf(ctx), out = [];
  const F = firstsLogOf(m);
  const base = (t, a, alt) => {
    const req = a.level || 1;
    const range = def ? gameTaskRange(skill, a.id, total, w) : null, qty = range ? range.mean * sizeMult : null; // sizeMult: taskProbes only
    const task = { skill, activityId: a.id, quantity: qty || 1 }, opt = { req, successXP: a.successXP };
    const n = S.taskRatesKit(k, share, bonus, task, opt), l = S.taskRatesKit(k, share, bonus, { ...task, lucky: true }, opt);
    if (!(n.xp > 0) || !(l.xp > 0) || !(n.seconds > 0) || !(l.seconds > 0) || !isFinite(n.seconds) || !isFinite(l.seconds)) return alt ? null : { tier: t, track: unknown(skill + ': no task figures for ' + a.id) };
    const b = { tier: t, a, qty, range, succ: n.success, n, l, lv: L, alt };
    // Barter (barter.js): the measured item mix of the activity's stall prices its gold per item at this level
    if (skill === 'barter') {
      const mix = ctx.measured && ctx.measured.barterStalls && ctx.measured.barterStalls[a.id];
      const g = mix ? stallGoldPerItem(mix, m.items, L) : null;
      b.stall = g ? { mix, gold: g, pools: stallPools(m.items, Object.fromEntries(Object.entries(mix.mix).map(([id, r]) => [id, r.p]))) } : null;
    }
    return b;
  };
  for (const t of [...byTier.keys()].sort((x, y) => x - y)) {
    const best = byTier.get(t).a;
    out.push(base(t, best, false));
    // the tier's other activities with a first-action log entry (Task FA): an alternate track each (trackRates drops
    // the ones whose entry is owned)
    // with the task queue (ctx.queueAll, taskQueue.js) every other activity of the tier too: the queue rolls activities,
    // not tiers, so a row can offer only a tier's lesser activity and the split must be able to run it
    for (const a of all.get(t)) if (a !== best && (ctx.queueAll || firstOf(F, skill, a.id))) { const b = base(t, a, true); if (b) out.push(b); }
  }
  return out;
}

// A skill's tier tracks, { [skillTrackId(skill, tier)]: track } in ascending tier order (or { 'skill:<s>': unknown }
// when it has no tier). Each tier's track is the old best-activity track's formulas applied to that tier's activity.
function skillTracks(m, pp, skill, ctx, notes, bases = skillBases(m, pp, skill, ctx)) {
  return skillTracksOf(skill, ctx, notes, bases, bases.track ? 0 : luckChanceFor(pp, (ctx.levers && ctx.levers.luck) || 0, false, skill, m.items), walkEnv(m, pp, ctx, skill));
}
// skillTracks from the bases, the skill's lucky-task chance c and the walking env (walkEnv; null: no walking).
function skillTracksOf(skill, ctx, notes, bases, c, walk = null) {
  if (bases.track) return { ['skill:' + skill]: bases.track };
  const out = {};
  for (const b of bases) {
    if (b.alt) { out[altTrackId(skill, b.tier, b.a.id)] = tierTrack(skill, ctx, notes, b, c, walk); continue; }
    const t = b.track || tierTrack(skill, ctx, notes, b, c, walk);
    // Barter with no measured stall: what its actions buy (and so the gold they spend) is the server's; the real-gold
    // track is unknown and Barter runs on Scrap coins (barter.js)
    out[skillTrackId(skill, b.tier)] = skill === 'barter' && !b.track && !b.stall ? unknown(BARTER_NOTES.stallMix(b.a.id)) : t;
    // the Scrap variant makes and uses nothing that takes a bag slot: its own walk (no bank trips)
    if (!b.track && (PROCESS_PAIRS[skill] || skill === 'barter')) {
      out[skillTrackId(skill, b.tier) + ':scrap'] = walk ? scrapTrack(tierTrack(skill, ctx, [], b, c, walk, true)) : scrapTrack(t);
      if (skill === 'barter') notes.push(BARTER_NOTES.scrapAlmanac);
    }
  }
  return out;
}

// Walking on skilling tasks (walking.js): what a tier track needs to cost a task's walk. { m, v: move speed (px/s,
// valuation.moveSpeed: Vigor and the move bonus), B: bag slots (28 + 4 per satchel), levers: the skill's node levers
// (ctx.nodeLevers[skill]) }, or null when the model has no map or speed (no walking: the old rates).
export function walkEnv(m, pp, ctx, skill) {
  if (!m || !m.nodesById || typeof m.dist !== 'function' || !m.valuation || !pp) return null;
  if (!hasNodes(m.nodesById) || (ctx && ctx.noWalk)) return null; // a model with no map (tests), or ctx.noWalk: no walking
  const v = m.valuation.moveSpeed(pp);
  if (!(v > 0)) return null;
  return { m, v, B: bagSlots(unlockCount(pp, 'satchels')), levers: (ctx && ctx.nodeLevers && ctx.nodeLevers[skill]) || null };
}
const hasNodes = by => { for (const k in by) { void k; return true; } return false; };
// The walk of a tier's normal and lucky task (map units), or null with no walking or no default task size.
function tierWalk(skill, b, walk, scrap, notes) {
  if (!walk || !b.qty) return null;
  const nodes = activityNodes(walk.m, b.a.id, walk.levers);
  if (!nodes.length) { notes.push(WALK_NOTES.unknownNode); return null; }
  const kind = bagKind(skill, scrap);
  // the size is rolled over the whole range (taskQuantity: uniform, QUANTITY_NOTE): the trips are averaged over it
  const base = { m: walk.m, nodes, kind, q: b.qty, qRange: b.range ? [b.range.min, b.range.max] : null, B: walk.B };
  const wn = taskWalkPx({ ...base, s: b.succ, itemsPerProgress: 1 });
  const wl = taskWalkPx({ ...base, s: 1, itemsPerProgress: kind === 'gather' ? 2 : 1 });
  notes.push(WALK_NOTES.order, WALK_NOTES.nodeOdds, WALK_NOTES.teleport);
  if (kind === 'loot') notes.push(WALK_NOTES.loot);
  if (kind === 'gather' || kind === 'process') notes.push(WALK_NOTES.lucky, WALK_NOTES.sameNode);
  if (kind === 'process') notes.push(WALK_NOTES.save);
  return { n: wn.travel + wn.bank, l: wl.travel + wl.bank, tripsN: wn.trips, tripsL: wl.trips, travel: wn.travel };
}

// The Scrap variant of a real-input processing tier track t (Task 7i): skilling.taskRates with no input scales every
// action's XP by 1 / SCRAP_XP_DIVISOR and changes nothing else (time, success, actions, tasks), so the skill XP, the
// Luck XP and the lucky task's Luck XP are t's divided by it (the same numbers taskRates gives: a division by 2 is
// exact), and the rest is t's. It uses and makes nothing.
function scrapTrack(t) {
  const d = R.SCRAP_XP_DIVISOR, xp = {};
  for (const k in t.xp) xp[k] = k === t.src.skill ? t.xp[k] / d : t.xp[k]; // the walk's Vigor XP is not halved
  const { uses, makes, inputDefault, stall, ...src } = t.src;
  void uses; void makes; void inputDefault; void stall;
  const stamp = src.stamp ? scrapTrack(src.stamp) : null;
  return known(xp, t.luckXp / d, t.gold, { ...src, taskLuckXp: src.taskLuckXp == null ? null : src.taskLuckXp / d, ...(stamp ? { stamp } : {}), scrap: true });
}

// src.stamp: the same tier with every task lucky (c = 1): what the Lucky Stamp's tasks run at (simulate withStamps)
function tierTrack(skill, ctx, notes, b, c, walk = null, scrap = false, stampable = true) {
  const { tier, qty, succ, n, l } = b;
  // tasks per hour, normal and lucky mixed; a task's time is its actions' and its walk's (walking.js: the walk to it
  // and its mid-task bank trips, at the move speed)
  const w = tierWalk(skill, b, walk, scrap, notes);
  const walkSec = w ? (1 - c) * w.n / walk.v + c * w.l / walk.v : 0;
  const perH = 3600 / ((1 - c) * n.seconds + c * l.seconds + walkSec);
  const successPerHour = ((1 - c) * succ * n.actions + c * 2 * l.actions) * perH;
  const successActionsPerHour = ((1 - c) * succ * n.actions + c * l.actions) * perH; // a lucky action counted once
  let gold = 0;
  if (skill === 'plunder') {
    gold = plunderGoldPerSuccess(tier) * (b.purse || 1) * successPerHour;
    notes.push(PLUNDER_MEAN_NOTE);
    if (tier > 0 && tier < 10) notes.push(PLUNDER_TIER_NOTE);
  } else if (skill === 'bard') notes.push(BARD_GOLD_NOTE);
  // tasks completed per hour (Task 7g: relics and telescopes roll per task), at the default size; null when the skill has
  // no default size (a 1-action task is not the game's task)
  const src = { kind: 'skill', skill, tier, successPerHour, taskLuckXp: qty ? l.xp : null, tasksPerHour: qty ? perH : null, taskSize: qty || null, activityId: b.a.id };
  src.successActionsPerHour = successActionsPerHour;
  // Plunder's failed actions deal plunderFailDamage(tier) each (food.js; a lucky action is a success)
  if (skill === 'plunder') src.failDamagePerHour = (1 - c) * (1 - succ) * n.actions * perH * plunderFailDamage(tier);
  // the first gold / Jar of Sweat / Jar of Dirt (firsts.js SKILL_YIELDS): actions per hour that give one, at the measured
  // chance (ctx.measured.skillYields, firsts.skillYieldRates): per successful and failed action apart where recorded,
  // else per action (a lucky action counted once)
  const sy = SKILL_YIELDS[skill] && ctx.measured && ctx.measured.skillYields && ctx.measured.skillYields[skill];
  if (sy) {
    const failPerHour = (1 - c) * (1 - succ) * n.actions * perH;
    src.yieldPerHour = { [sy.itemId]: sy.pS != null ? successActionsPerHour * sy.pS + failPerHour * sy.pF : (successActionsPerHour + failPerHour) * sy.p };
  }
  // Vigor's Jars of Sweat and Discover's Jars of Dirt at the published chance (firsts.jarChance): per successful
  // action, a lucky one twice (its 2x rewards, as Bard's scrolls). They go to the item's pool (the movement potions'
  // and the Potions of Discovery's raw) and price the first jar's log entry.
  const jar = JAR_SKILLS[skill] ? successPerHour * jarChance(tier) : 0;
  if (jar > 0) { src.yieldPerHour = { [JAR_SKILLS[skill]]: jar }; src.yieldPublished = true; notes.push(JAR_PUBLISHED_NOTE); }
  if (b.alt) src.alt = true;
  // material flow (Task 7i; see PROCESS_PAIRS)
  if (PROCESS_PAIRS[skill]) {
    // inputs per action (Ruling AL): measured per class once it has MIN_INPUT_ACTIONS actions, else 1 − save (a failed
    // action uses its input too: the default reading, FAILED_INPUT_NOTE); a lucky action is a success, counted once
    const failActionsPerHour = (1 - c) * (1 - succ) * n.actions * perH;
    const mu = ctx.measured && ctx.measured.inputUse && ctx.measured.inputUse[skill + ':' + tier];
    const okS = !!mu && mu.nSuccess >= MIN_INPUT_ACTIONS && mu.perSuccess >= 0, okF = !!mu && mu.nFail >= MIN_INPUT_ACTIONS && mu.perFail >= 0;
    const dflt = 1 - n.doubleOrSave;
    src.uses = { [rawPool(PROCESS_PAIRS[skill], tier)]: successActionsPerHour * (okS ? mu.perSuccess : dflt) + failActionsPerHour * (okF ? mu.perFail : dflt) };
    src.makes = { [madePool(skill, tier)]: successPerHour };
    src.inputDefault = !(okS && okF);
  } else if (GATHER_PAIRS[skill]) src.makes = { [rawPool(skill, tier)]: successPerHour * (1 + n.doubleOrSave) };
  else if (skill === 'barter' && b.stall && !scrap) {
    // a real Barter action buys one item per success, a lucky one two (2x rewards), each at barterCost(value, level):
    // gold per hour = items per hour × the measured mix's gold per item; the items go to their material pools
    src.uses = { [GOLD_POOL]: successPerHour * b.stall.gold.mean };
    const mk = {};
    for (const pl in b.stall.pools) mk[pl] = successPerHour * b.stall.pools[pl];
    if (Object.keys(mk).length) src.makes = mk;
    src.stall = { activityId: b.a.id, goldPerItem: b.stall.gold };
    notes.push(BARTER_NOTES.stallMeasured(b.a.id, b.stall.mix, b.stall.gold), BARTER_NOTES.luckyCost, BARTER_NOTES.stallLog);
  }
  if (jar > 0) src.makes = { ...(src.makes || {}), [itemPool(JAR_SKILLS[skill])]: jar };
  // Barding Notes (scrolls.js bardNotesChance): Bard's loot rolls them per successful action (a lucky action twice),
  // at least one note a drop (BARD_NOTES_NOTE): a supply of the Potion of Discovery's input next to the bank's
  if (skill === 'bard' && !scrap) {
    src.makes = { ...(src.makes || {}), [itemPool('barding_notes')]: successPerHour * bardNotesChance(tier) };
    notes.push(BARD_NOTES_NOTE);
  }
  // Treasure Scrolls (scrolls.js): Bard loot rolls a scroll of tier j at scrollChance(tier, j) per successful action (a
  // lucky action twice: "2x rewards"); Discover completes a step at scrollStepChance(Discover level) per successful
  // action. A lucky Discover action rolls it once: a step is not loot, and the client says nothing of doubling it.
  if (skill === 'bard') src.scrollsPerHour = TIERS.map(j => successPerHour * scrollChance(tier, j));
  else if (skill === 'discover') {
    src.stepsPerHour = src.successActionsPerHour * scrollStepChance(b.lv); // b.lv: the skill's own level, Discover's here
  }
  const xp = { [skill]: ((1 - c) * n.xp + c * l.xp) * perH };
  if (w) {
    // src.walk: map units walked per hour and the share of the time spent walking (movement potions read it); the
    // walk pays Vigor XP (walking.walkVigorXp), added after the Scrap divisor (scrapTrack divides the skill's XP only)
    const px = ((1 - c) * w.n + c * w.l) * perH;
    // travelPx: the walk to the task (the same for a normal and a lucky one; simulate.js withTravel replaces it with the
    // walk from the queue's previous task), v: the speed it was costed at
    src.walk = { pxPerHour: px, share: walkSec * perH / 3600, tripsPerTask: (1 - c) * w.tripsN + c * w.tripsL, travelPx: w.travel, v: walk.v };
    if (px > 0) xp.vigor = (xp.vigor || 0) + walkVigorXp(px);
  }
  if (qty && stampable) src.stamp = tierTrack(skill, ctx, [], b, 1, walk, scrap, false);
  return known(xp, c * l.xp * perH, gold, src);
}

// Monsters your Slay level allows.
const slayOk = (e, slay) => e.isSlay !== false && (e.slayRequired || 1) <= slay;

/** The skill a fight's XP toggle trains in each style family (combat.js fight: accuracy → sm.acc, strength → sm.str). */
export const COMBAT_TOGGLES = ['accuracy', 'strength'];
export const FAMILY_SKILLS = Object.freeze({
  melee: { accuracy: 'strike', strength: 'heft' }, range: { accuracy: 'sight', strength: 'draw' }, magic: { accuracy: 'focus', strength: 'surge' },
});
/** The secondary skill of each toggle (combat.js fight: accuracy → Dodge, strength → Defend). */
export const SECONDARY = Object.freeze({ accuracy: 'dodge', strength: 'defend' });
/** The skills track `id` ('combat:<family>:<toggle>') pays XP to, known or not; null for any other id. */
export function combatTrackSkills(id) {
  const [kind, fam, tg] = String(id).split(':');
  if (kind !== 'combat' || !FAMILY_SKILLS[fam] || !SECONDARY[tg]) return null;
  return [FAMILY_SKILLS[fam][tg], 'life', SECONDARY[tg], 'spirit', 'slay'];
}
// The first fight with the highest score (bestFightRaw's rule): combat.bestFight(p, id, () => 1) from its options.
function bestOf(opts) {
  let best = null;
  for (const f of opts) if (!best || f.score > best.score) best = f;
  return best;
}

/**
 * The monsters the task queue can hand out as slay tasks (QC: ctx.taskQueue { slayData, master }): the pool of the
 * slay master chosen (game.js: slayData.tierEncounters[master]; the Chaos master's pool is every tier's), as
 * { key (the master), has(taskId) }. null without a queue or its slay data: then any monster can be fought.
 */
export function queuePool(QC) {
  const sd = QC && QC.slayData;
  if (!sd || !sd.tierEncounters) return null;
  const master = QC.master || 'tier1', cfg = (sd.tierConfig || {})[master] || {};
  const ids = cfg.isChaos ? [...new Set(Object.values(sd.tierEncounters).flat())] : (sd.tierEncounters[master] || []);
  const set = new Set(ids);
  return { key: master, ids, chaos: !!cfg.isChaos, has: id => set.has(id) };
}

/**
 * Best safe fight per style family and XP toggle over the monsters your Slay level allows (score = total XP per hour;
 * ties: the first monster, then the first option, in combat.fightOptions order), and per ammunition fired: `best` is
 * keyed '<family>:<toggle>' for the fights that fire none and '<family>:<toggle>:ammo:<itemId>' for those that fire
 * that arrow or missile (fightKey). `slay` is the Slay level;
 * optsOf(taskId) gives a monster's fight options (combat.fightOptions with weight 1), or, with firstTied, those of the
 * loadouts no other beats everywhere (fightBoard). pool (queuePool; null: every monster): only the monsters the task
 * queue hands out, since a combat track is fought as slay tasks (a best monster outside the pool would never come).
 */
const fightKey = (fam, f) => fam + ':' + f.xpToggle + (f.ammoId ? ':ammo:' + f.ammoId : '');
function combatFights(m, slay, optsOf, firstTied, pool = null) {
  const best = {}, bestId = {};
  for (const e of m.encounters || []) {
    if (!slayOk(e, slay) || (pool && !pool.has(e.taskId))) continue;
    for (const f of optsOf(e.taskId)) {
      if (!(f.killsPerHour > 0)) continue;
      const fam = FAMILY[(STYLE_MAP[f.style] || {}).acc];
      if (!fam) continue;
      const k = fightKey(fam, f);
      if (!best[k] || f.score > best[k].score) { best[k] = f; bestId[k] = e.taskId; }
    }
  }
  // optsOf left out the loadouts another one beats everywhere (fightBoard): one of those is the pick only when it ties
  if (firstTied) for (const k in best) {
    const f = best[k];
    best[k] = firstTied(bestId[k], f, o => o.killsPerHour > 0 && o.xpToggle === f.xpToggle && fightKey(FAMILY[(STYLE_MAP[o.style] || {}).acc], o) === k && o.score === f.score);
  }
  return { best, bestId };
}

/**
 * A known track from fight f against taskId, with lucky slay tasks at slay luck chance c (Ruling F): the Slay XP and
 * the chosen skill's XP × (1 + c), Luck XP 2c (Slay + chosen XP) per kill.
 */
function fightTrackOf(f, taskId, c, m, stampable = true, purse = 1) {
  const sm = STYLE_MAP[f.style];
  const focus = f.xpToggle === 'accuracy' ? sm.acc : sm.str;
  const xp = {};
  for (const [s, x] of Object.entries(f.xpPerKill)) xp[s] = x * f.killsPerHour * (s === 'slay' || s === focus ? 1 + c : 1);
  const luckXp = c * R.LUCK_TASK_XP_MULT * ((f.xpPerKill.slay || 0) + (f.xpPerKill[focus] || 0)) * f.killsPerHour;
  // the gold of the monster's loot table (lootGoldPerRoll), per loot roll, with the Coin Purses' bonus
  const gold = f.killsPerHour * (1 + 2 * (f.corrupt || 0)) * lootGoldPerRoll(m, taskId) * purse;
  return known(xp, luckXp, gold, {
    kind: 'fight', taskId, killsPerHour: f.killsPerHour, score: f.score, rollsPerKill: 1 + 2 * (f.corrupt || 0),
    // the food rows (food.js): the monster's mean damage per kill and the player's max HP
    dmgPerKill: f.dmgPerKill, playerHP: f.playerHP,
    slayTasksPerHour: f.killsPerHour / TASK_QTY.slay, // a lucky slay task takes the same kills
    taskLuckXp: TASK_QTY.slay * R.LUCK_TASK_XP_MULT * ((f.xpPerKill.slay || 0) + (f.xpPerKill[focus] || 0)),
    // the Lucky Stamp on a slay task ("2x slay XP, 2x combat XP for your training focus, +Luck XP equal to both"): the
    // same fight with every slay task lucky (simulate withStamps)
    ...(stampable ? { stamp: fightTrackOf(f, taskId, 1, m, false, purse) } : {}),
    ...fightItemsOf(m, taskId, f.killsPerHour * (1 + 2 * (f.corrupt || 0))),
  });
}
// A monster's gold (mobs.json lootTable: { itemId: 'gold', weight, quantity: n or [lo, hi] }): per loot roll, the gold
// rows' weight share of the table × their quantity (a range's mean, as fightItemsOf reads every quantity). Coin Purses
// add COIN_PURSE_GOLD_BONUS_PER each ("+1% gold each from plunder, bard, chests, barter, raids & mob drops", client
// perk row): purseOf. A lucky slay task's loot is not doubled here (JAR_LUCKY_NOTE's reading: a lower bound), and how
// the server rounds the purse bonus on a small drop is not in the client (PURSE_ROUND_NOTE).
export const PURSE_ROUND_NOTE = "unmodelled: the Coin Purse bonus is taken on the mean gold (the server's rounding of a single drop is not in the client)";
const lootGoldMemo = new WeakMap();
export function lootGoldPerRoll(m, taskId) {
  const e = m && encounterOf(m, taskId);
  if (!e) return 0;
  let g = lootGoldMemo.get(e);
  if (g === undefined) {
    let W = 0, sum = 0;
    for (const x of e.lootTable || []) { W += x.weight || 0; if (x.itemId === 'gold' && x.weight > 0) sum += x.weight * (Array.isArray(x.quantity) ? (x.quantity[0] + x.quantity[1]) / 2 : (x.quantity || 1)); }
    lootGoldMemo.set(e, g = W > 0 ? sum / W : 0);
  }
  return g;
}
/** The gold multiplier of the Coin Purses player `pp` owns: 1 + COIN_PURSE_GOLD_BONUS_PER each. */
export function purseOf(pp) {
  let n = 0;
  const b = (pp && pp.unlocks && pp.unlocks.coinPurses) || {};
  for (const id in b) if (b[id]) n++;
  return 1 + R.COIN_PURSE_GOLD_BONUS_PER * n;
}
// Fight materials (Task FA part 3): Jars of Sweat and gems, pools 'item:<itemId>' (itemPool), and the monster's other
// loot that has a material pool (below). From a monster's loot
// table (mobs.json: weight w of the table's total W, times the entry's quantity, its mean for a range): w / W per loot
// roll; from its rare drops: quantity / oneInChance per loot roll (drops.js's reading). Rolls per hour = kills ×
// rollsPerKill. A lucky slay task's 2× loot is not counted (JAR_LUCKY_NOTE): a lower bound.
export const JAR_LUCKY_NOTE = 'unmodelled: Jars of Sweat and gems from a lucky slay task\'s doubled loot (fights supply the base rate)';
/** Whether item `id` is a fight material: the Jar of Sweat or a gem (items[id].type 'gem'). */
export const isFightMaterial = (items, id) => id === 'jar_of_sweat' || !!(items && items[id] && items[id].type === 'gem');
function fightItemsOf(m, taskId, rollsPerHour) {
  const e = m && encounterOf(m, taskId), items = (m && m.items) || {};
  if (!e || !(rollsPerHour > 0)) return {};
  const tbl = e.lootTable || [], per = {};
  let W = 0;
  for (const x of tbl) W += x.weight || 0;
  const qty = x => (Array.isArray(x.quantity) ? (x.quantity[0] + x.quantity[1]) / 2 : (x.quantity || 1));
  if (W > 0) for (const x of tbl) if (x.weight > 0 && isFightMaterial(items, x.itemId)) per[x.itemId] = (per[x.itemId] || 0) + x.weight * qty(x) / W;
  for (const d of e.rareDrops || []) if (d.oneInChance > 0 && isFightMaterial(items, d.itemId)) per[d.itemId] = (per[d.itemId] || 0) + qty(d) / d.oneInChance;
  const makes = {};
  for (const id of Object.keys(per).sort()) makes[itemPool(id)] = rollsPerHour * per[id];
  // Loot that is a raw of a gathering skill or a product of a processing skill (ore, essence, cloth, bars…) goes to
  // its tier's material pool, as a stall's items do (stallPools: the item's own skill and tier in m.items), at the
  // same reading of the loot table and the rares. The split can then process it, or sell it on the Barter panel when
  // a sell row for it comes up (simulate.js panelPer: limited by the rows shown, the charges and the Barter credits).
  const mats = {};
  if (W > 0) for (const x of tbl) if (x.weight > 0 && x.itemId && x.itemId !== 'gold' && !isFightMaterial(items, x.itemId)) mats[x.itemId] = (mats[x.itemId] || 0) + x.weight * qty(x) / W;
  for (const d of e.rareDrops || []) if (d.oneInChance > 0 && d.itemId && !isFightMaterial(items, d.itemId)) mats[d.itemId] = (mats[d.itemId] || 0) + qty(d) / d.oneInChance;
  const pooled = stallPools(items, mats);
  for (const pl of Object.keys(pooled).sort()) makes[pl] = (makes[pl] || 0) + rollsPerHour * pooled[pl];
  return Object.keys(makes).length ? { makes } : {};
}
/** The monsters (slay tasks) whose loot or rare drops hold fight material `id`, in m.encounters order. */
export function fightMaterialSources(m, id) {
  const out = [];
  for (const e of (m && m.encounters) || []) {
    if (e.isSlay === false) continue;
    if ((e.lootTable || []).some(x => x.itemId === id && x.weight > 0) || (e.rareDrops || []).some(d => d.itemId === id && d.oneInChance > 0)) out.push(e.taskId);
  }
  return out;
}

// Potions in fights. The plain fight tracks fight with no potion (NO_POTIONS: whether the player drinks is the plan's
// choice, not the export's activePotions or combatPotionUse toggle, which the planner sets). Each family's two tracks
// get potion variants 'combat:<fam>:<toggle>:pot:<sig>': the best safe fight of the family with those potions in
// effect (combat.js opts.potions; it may be another monster than the plain track's, as a defensive potion can make one
// safe), drawing on the potions' pools at
//  - the family's style potion: your attacks per hour (attacksPerKill × kills per hour) ÷ potionDuration(id, Alms)
//    potions per hour; a defend potion: the monster's attacks on you (mobAttacksPerKill) instead (POTION_ATTACK_NOTE);
//  - a spirit potion: spiritChargesPerKill × kills per hour ÷ potionDuration(id, Alms).
// A potion is either banked (its pool, potionPoolOf) or finished as it goes (instant: Steven) from its recipe's
// ingredients' pools (FINISHING_RECIPES: (Unf) potion + raw + processed item), paying the finish's XP. The split's LP
// weighs every variant against the plain track and the potions' other uses. The options per queue (FIGHT_POTION_CHOICE_NOTE):
// the highest-tier potion with stock, and the highest tier Brew can finish whose ingredients have stock or a track
// making them; spirit potions: the highest tier with stock or made by a Brew track. Variants: each option alone, and the
// queues' first options together and their last options together.
export const NO_POTIONS = Object.freeze({});
export const FIGHT_POTION_CHOICE_NOTE = 'unmodelled: fights weigh only the highest-tier held and the highest-tier brewable potion per queue, alone or all queues together (not every tier or mix)';
export const FIGHT_POTION_NOTES = [FIGHT_POTION_CHOICE_NOTE, POTION_ATTACK_NOTE, SPIRIT_POTION_NOTE, POTION_EFFICIENCY_NOTE, 'unmodelled: farm detours (fight:<monster>) fight with no potion'];
const FAMILY_QUEUE = { melee: 'melee', range: 'ranged', magic: 'magic' };
const SPIRIT_IDS = Object.keys(R.SPIRIT_POTION_LOOKUP).sort((a, b) => R.SPIRIT_POTION_LOOKUP[b].tier - R.SPIRIT_POTION_LOOKUP[a].tier);
/**
 * The potion options per queue at state st: { queue: [{ potion, brewed, per: { pool: units per potion }, xp: { skill:
 * XP per potion } }] }. makers: the pools some track makes; brewLevel: the Brew level.
 */
export function fightPotionChoices(st, ctx, items, brewLevel, makers) {
  const stock = st.stock || {}, pools = activityPoolsOf(ctx), book = ctx.recipeBook, out = {};
  const has = pl => stock[pl] > 0 || makers.has(pl);
  for (const q of ['melee', 'ranged', 'magic', 'defensive']) {
    const ids = combatPotionsOf(q).reverse(), L = [];
    const held = ids.find(id => stock[potionPool(id)] > 0);
    if (held) L.push({ potion: held, brewed: false, per: { [potionPool(held)]: 1 }, xp: {} });
    for (const id of ids) {
      const r = potionRecipes(id, book, null).find(x => x.kind === 'finish' && x.level <= brewLevel);
      if (!r) continue;
      const per = {};
      let ok = true;
      for (const u of r.uses) {
        const pl = pools[u.itemId] || (isFightMaterial(items, u.itemId) ? itemPool(u.itemId) : null);
        if (!pl || !has(pl)) { ok = false; break; }
        per[pl] = (per[pl] || 0) + u.qty;
      }
      if (ok) { L.push({ potion: id, brewed: true, per, xp: r.xp }); break; }
    }
    if (L.length) out[q] = L;
  }
  for (const id of SPIRIT_IDS) {
    const pl = potionPoolOf(id, ctx);
    if (has(pl)) { out.spirit = [{ potion: id, brewed: false, per: { [pl]: 1 }, xp: {} }]; break; }
  }
  return out;
}
// The potion sets to try for family fam: each option alone, then the queues' first options together and their last
// together (when two or more queues have one): [{ potions: { queue: id }, sig, opts: { queue: option } }].
function potionSets(fam, choices) {
  const qs = [FAMILY_QUEUE[fam], 'defensive', 'spirit'].filter(q => choices[q]), sets = [], seen = new Set();
  const add = opts => {
    const potions = {}, parts = [];
    for (const q of qs) if (opts[q]) { potions[q] = opts[q].potion; parts.push(q + '=' + opts[q].potion + (opts[q].brewed ? '+brew' : '')); }
    const sig = parts.join(',');
    if (parts.length && !seen.has(sig)) { seen.add(sig); sets.push({ potions, sig, opts }); }
  };
  for (const q of qs) for (const o of choices[q]) add({ [q]: o });
  if (qs.length > 1) {
    add(Object.fromEntries(qs.map(q => [q, choices[q][0]])));
    add(Object.fromEntries(qs.map(q => [q, choices[q][choices[q].length - 1]])));
  }
  return sets;
}
/**
 * A fight track with potions: fightTrackOf's, plus the potions' draw on their pools and their finishes' XP per hour;
 * null when one of the potions is never used (Spirit doesn't run short: the set without it is the same fight).
 */
export function potionFightTrack(f, taskId, c, m, set, alms, purse = 1) {
  const t = fightTrackOf(f, taskId, c, m, true, purse);
  const uses = {}, xp = { ...t.xp }, potions = {};
  for (const q in set.opts) {
    const o = set.opts[q], d = potionDuration(o.potion, alms);
    const per = q === 'spirit' ? f.spiritChargesPerKill : q === 'defensive' ? f.mobAttacksPerKill : f.attacksPerKill;
    const n = per > 0 && isFinite(per) && d > 0 ? per * f.killsPerHour / d : 0;
    if (!(n > 0)) return null;
    for (const pl in o.per) uses[pl] = (uses[pl] || 0) + o.per[pl] * n;
    for (const s in o.xp) xp[s] = (xp[s] || 0) + o.xp[s] * n;
    // (perHour: the potions an hour of the track drinks)
    potions[q] = { potion: o.potion, brewed: o.brewed, perHour: n };
  }
  return { ...t, xp, src: { ...t.src, uses, potions } };
}
/**
 * The potion variants of the combat tracks: { id: track } for every family and toggle whose plain track is known and
 * each potion set (potionSets) whose fight beats the plain one (a different monster, or more kills or a higher score
 * per hour; otherwise the potions only cost). fightsWith(set, fam) → combatFights' { best, bestId } for that family
 * with those potions in effect. With `ammo` (fightAmmoChoices) every ammunition variant of the plain tracks gets its
 * potion variants too ('combat:<fam>:<toggle>:ammo:<id>[:make]:pot:<sig>').
 */
function fightPotionTracks(plain, choices, c, m, alms, fightsWith, purse = 1, ammo = NO_AMMO) {
  const out = {};
  const ammoIds = Object.keys(ammo).sort();
  for (const fam of FAMILIES) {
    for (const set of potionSets(fam, choices)) {
      const { best, bestId } = fightsWith(set, fam);
      for (const tg of COMBAT_TOGGLES) {
        // the fight that fires nothing, then each ammunition's, each way of supplying it (combatTracks' variants)
        const one = (k, baseId, a, o) => {
          const f = best[k], base = plain[baseId];
          if (!f) return;
          if (base && base.known && base.src.taskId === bestId[k] && f.killsPerHour <= base.src.killsPerHour && f.score <= base.src.score) return;
          let t = potionFightTrack(f, bestId[k], c, m, set, alms, purse);
          if (t && o) t = ammoFightTrack(t, f, a, o);
          if (t) out[baseId + ':pot:' + set.sig] = t;
        };
        one(fam + ':' + tg, 'combat:' + fam + ':' + tg, null, null);
        for (const a of ammoIds) { const k = fam + ':' + tg + ':ammo:' + a; for (const o of ammo[a]) one(k, ammoTrackId(k, o), a, o); }
      }
    }
  }
  return out;
}
// Potions of Discovery (rules.js DISCOVERY_POTION_LOOKUP): banked ('potion:<id>') or finished as they go from Barding
// Notes + a Jar of Dirt ('item:barding_notes', 'item:jar_of_dirt': bank stock only, DISCOVERY_INPUT_NOTE).
export const DISCOVERY_INPUTS = new Set(['barding_notes', 'jar_of_dirt']);
export const DISCOVERY_INPUT_NOTE = 'Barding Notes for Potions of Discovery come from the bank and from Bard actions at the published weights (a lower bound: BARD_NOTES_NOTE); Jars of Dirt come from Discover actions at the published chance';
/**
 * The Potion of Discovery options at state st: [{ potion, brewed, per: { pool: units per potion }, xp: { skill: XP per
 * potion } }]: the highest tier held, and the highest tier Brew can finish (FINISHING_RECIPES, level TIER_LEVELS[tier])
 * whose inputs have stock or a maker.
 */
export function discoveryChoices(st, ctx, brewLevel, makers = new Set()) {
  const stock = st.stock || {}, out = [], has = pl => stock[pl] > 0 || makers.has(pl);
  const ids = Object.keys(R.DISCOVERY_POTION_LOOKUP).sort((a, b) => R.DISCOVERY_POTION_LOOKUP[b].tier - R.DISCOVERY_POTION_LOOKUP[a].tier);
  const held = ids.find(id => stock[potionPool(id)] > 0);
  if (held) out.push({ potion: held, brewed: false, per: { [potionPool(held)]: 1 }, xp: {} });
  for (const id of ids) {
    const r = potionRecipes(id, ctx && ctx.recipeBook, null).find(x => x.kind === 'finish' && x.level <= brewLevel);
    if (!r) continue;
    const per = {};
    if (!r.uses.every(u => { const pl = itemPool(u.itemId); per[pl] = (per[pl] || 0) + u.qty; return has(pl); })) continue;
    out.push({ potion: id, brewed: true, per, xp: r.xp });
    break;
  }
  return out;
}
/**
 * A task track's variant on Potion of Discovery option `o` (discoveryChoices): every task it completes drinks a charge
 * (tasks per hour ÷ potionDuration(potion, Alms) potions per hour) and gets DISCOVERY_TASK_BONUS more of the per-task
 * rewards (src.discovery: the queue's reroll credits, taskQueue.js; the task automater and telescope rolls, drops.js).
 * null for a track that completes no tasks, or one already on a potion.
 */
export function discoveryTrack(t, o, alms) {
  const src = t && t.known && t.src;
  if (!src || src.discovery || src.stampOf) return null;
  const tasks = src.kind === 'skill' ? src.tasksPerHour : src.kind === 'fight' ? src.slayTasksPerHour : 0, d = potionDuration(o.potion, alms);
  if (!(tasks > 0) || !(d > 0)) return null;
  const n = tasks / d, uses = { ...(src.uses || {}) }, xp = { ...t.xp };
  for (const pl in o.per) uses[pl] = (uses[pl] || 0) + o.per[pl] * n;
  for (const k in o.xp) xp[k] = (xp[k] || 0) + o.xp[k] * n;
  return { ...t, xp, src: { ...src, uses, discovery: { potion: o.potion, brewed: o.brewed, bonus: R.DISCOVERY_TASK_BONUS, perHour: n } } };
}
/** The id of track id's variant on a Potion of Discovery: '<id>:disc:<potion>' (':brew' when finished as it goes). */
export const discoveryId = (id, o) => id + ':disc:' + o.potion + (o.brewed ? ':brew' : '');
/** The pools tracks make (src.makes > 0). */
export function makersOf(tracks) {
  const out = new Set();
  for (const id in tracks) { const t = tracks[id]; if (t.known && t.src && t.src.makes) for (const pl in t.src.makes) if (t.src.makes[pl] > 0) out.add(pl); }
  return out;
}

// Ammunition in fights. An attack with a ranged or magic weapon fires one arrow or missile, used up unless the Arrow
// or Missile Saver spares it (ammoSaver: the Alms Path's perk rows; the client's AMMO_SAVE_BASE_CHANCE is 0, so
// that is all the saving there is; seen on the owner's account, 8 Dec 2026, Alms 31 and no Enchanted Shard, so a
// Missile Saver of 10%: 157 of 172 swings of a party took a missile, 155 expected); a ranged or magic set that
// wears none fights at the game's penalty. So the plan supplies ammunition as it does potions: the plain tracks 'combat:<fam>:<toggle>' fire
// none, and per ammunition the plan can supply (fightAmmoChoices) there is
//  - 'combat:<fam>:<toggle>:ammo:<id>': the best fight of the gear sets that fire it (sim/gear.js builds a kind of
//    set per ammunition), drawing on the held stack (pool 'item:<id>') at attacks per hour;
//  - 'combat:<fam>:<toggle>:ammo:<id>:make': the same fight with the ammunition made as it goes (a craft is instant
//    and made from the bank, crafting.js): 1 / batch of the recipe's material per attack from its material pool
//    (a missile: its tier's Charged Essence, 12 a craft to T4, 8 to T8, 4 above; an arrow: its tier's strips or
//    thread, 15 / 10 / 5), paying the craft's XP (base XP: crafting.CRAFT_XP_BONUS_NOTE).
// The split's LP weighs them against the fight without ammunition and the material's other uses. Whetstones are
// equipment, not used up (items.json: not stackable). A craft makes a whole batch: the last batch's leftover is at
// most batch − 1 pieces per kind (AMMO_BATCH_NOTE).
export const AMMO_USE_NOTE = 'published: an attack uses one arrow or missile unless the Arrow or Missile Saver spares it (Alms Path: +5% at five Alms levels, +10% per Enchanted Feather or Shard, 75% at most); the plan counts the expected use per attack';
export const AMMO_BATCH_NOTE = 'ammunition made as it goes is counted by the piece (a craft makes a whole batch: at most one batch less one piece per kind is made beyond what the fights use)';
export const AMMO_FARM_NOTE = 'unmodelled: a farm detour on one monster (all the time on its fight) and a quest\'s kills fire no ammunition; the split\'s own monster fights can';
export const AMMO_NOTES = [AMMO_USE_NOTE, AMMO_BATCH_NOTE, AMMO_FARM_NOTE, 'unknown: whether XP bonuses apply to crafting XP (the base XP of the ammunition crafts is counted)'];
/**
 * Arrow Saver and Missile Saver (game.js ARROW_SAVER_ALMS_TIERS, MISSILE_SAVER_ALMS_TIERS, FEATHER_SAVER_ITEMS,
 * SHARD_SAVER_ITEMS; the Alms Path's perk rows read "levels +5%, items +10%, max 75%").
 */
export const AMMO_SAVER = Object.freeze({
  arrow: Object.freeze({ levels: Object.freeze([5, 15, 40, 65, 80]), bucket: 'feathers', perItem: R.FEATHER_SAVE }),
  missile: Object.freeze({ levels: Object.freeze([10, 20, 45, 70, 85]), bucket: 'shards', perItem: R.SHARD_SAVE }),
  PER_LEVEL: 0.05, MAX: 0.75,
});
/** The chance an attack of player p does not use its ammunition up; type: 'arrow' | 'missile' (items[id].ammoType). */
export function ammoSaver(p, type) {
  const k = AMMO_SAVER[type];
  if (!k) return 0;
  const alms = (p && p.skills && p.skills.alms && p.skills.alms.level) || 1;
  return Math.min(AMMO_SAVER.MAX, k.levels.filter(l => alms >= l).length * AMMO_SAVER.PER_LEVEL + unlockCount(p || {}, k.bucket) * k.perItem);
}
/** Whether item `id` is ammunition that is used up: an arrow or a missile (items[id].ammoType). */
export const isAmmo = (items, id) => !!(items && items[id] && items[id].slot === 'ammo' && items[id].ammoType);
// The arrows and missiles with a recipe the plan can follow, per (recipe book, items): [{ id, skill, level, pool
// (the one material's pool), qty (of it per craft), batch, xp }] — a way with one material that has a pool and no
// gate but its skill's level (every arrow and missile of items.json: one Charged Essence, strips or thread).
const ammoWaysMemo = new WeakMap();
function ammoWays(ctx, items) {
  const book = ctx && ctx.recipeBook;
  if (!book || !items) return NO_AMMO_WAYS;
  let byItems = ammoWaysMemo.get(book); if (!byItems) ammoWaysMemo.set(book, byItems = new WeakMap());
  let e = byItems.get(items);
  const recipes = ctx.measured && ctx.measured.recipes, ad = ctx.ad;
  if (e && e.recipes === recipes && e.ad === ad) return e.ways;
  const poolOf = craftPools(ctx, items).poolOf, ways = [];
  for (const id of Object.keys(items).sort()) {
    if (!isAmmo(items, id)) continue;
    for (const w of craftWays(book, items, id)) {
      if (w.kind !== 'equipment' || w.uses.length !== 1 || w.trimmedCape || w.blueprints || w.alms || !(w.makes > 0)) continue;
      const pool = poolOf[w.uses[0].itemId];
      if (pool) ways.push({ id, skill: w.skill, level: w.level, pool, qty: w.uses[0].qty || 1, batch: w.makes, xp: w.xp || 0 });
    }
  }
  byItems.set(items, e = { recipes, ad, ways });
  return ways;
}
const NO_AMMO_WAYS = [];
/**
 * The ammunition the plan can supply at state st: { itemId: [{ made, use (pieces per attack: 1 − saver), per: { pool:
 * units per attack }, xp: { skill: XP per attack } }] } — held (its stack: pool 'item:<id>' has stock) and / or made as it goes (the first way whose
 * skill level is reached and whose material has stock or a track making it). An attack uses 1 − saver of a piece
 * in expectation (ammoSaver of the player at the state, playerOf(): asked for only when there is a choice).
 * levelOf(skill) gives the level; makers: the pools some track makes. Without stock (ctx.noStock is the caller's:
 * st.stock is then empty) only the made options are there.
 */
export function fightAmmoChoices(st, ctx, items, levelOf, makers, playerOf) {
  const stock = st.stock || {}, out = {};
  const has = pl => stock[pl] > 0 || makers.has(pl);
  let pl = null;
  const use = id => 1 - ammoSaver(pl || (pl = playerOf()), items[id].ammoType);
  for (const id in items) if (isAmmo(items, id) && stock[itemPool(id)] > 0) out[id] = [{ made: false, use: use(id), per: { [itemPool(id)]: use(id) }, xp: {} }];
  for (const w of ammoWays(ctx, items)) {
    if (levelOf(w.skill) < w.level || !has(w.pool) || (out[w.id] && out[w.id].some(o => o.made))) continue;
    const u = use(w.id);
    (out[w.id] || (out[w.id] = [])).push({ made: true, use: u, per: { [w.pool]: u * w.qty / w.batch }, xp: w.xp > 0 ? { [w.skill]: u * w.xp / w.batch } : {} });
  }
  return out;
}
/**
 * The ammunition gear sets are built for at state st (sim/gear.js gearLoadouts' ammoIds): what is held (`held`: the
 * item ids, the caller's; a stack that runs out stays listed, so the sets do not change with it) and what a way's
 * skill level allows making. Sorted.
 */
export function planAmmoIds(st, ctx, items, held = []) {
  const out = new Set(held);
  for (const w of ammoWays(ctx, items)) if (((st.skills[w.skill] && st.skills[w.skill].level) || 1) >= w.level) out.add(w.id);
  return [...out].sort();
}
/**
 * Fight track t (of fight f) firing ammunition `id` supplied as option o (fightAmmoChoices): its draw and XP per hour.
 * src.ammo: { id, made, perHour: the attacks an hour that fire it, use: the pieces an attack uses (1 − saver) }.
 */
function ammoFightTrack(t, f, id, o) {
  const n = f.attacksPerKill > 0 && isFinite(f.attacksPerKill) ? f.attacksPerKill * f.killsPerHour : 0;
  if (!(n > 0)) return null;
  const add = x => {
    const uses = { ...(x.src.uses || {}) }, xp = { ...x.xp };
    for (const pl in o.per) uses[pl] = (uses[pl] || 0) + o.per[pl] * n;
    for (const s in o.xp) xp[s] = (xp[s] || 0) + o.xp[s] * n;
    return { ...x, xp, src: { ...x.src, uses, ammo: { id, made: o.made, perHour: n, use: o.use } } };
  };
  const out = add(t);
  // (the stamped tasks are the same kills: the same attacks)
  if (out.src.stamp && out.src.stamp.known && out.src.stamp.src) out.src.stamp = add(out.src.stamp);
  return out;
}
/** The id of a combat track's ammunition variant: key '<fam>:<toggle>:ammo:<id>' (fightKey), option o. */
const ammoTrackId = (key, o) => 'combat:' + key + (o.made ? ':make' : '');

/**
 * Combat tracks from the best fights per family and toggle, with lucky slay tasks (c: the slay luck chance): the plain
 * ones (no ammunition fired) and, per ammunition in `ammo` (fightAmmoChoices) and way of supplying it, the best fight
 * that fires it.
 */
function combatTracks(c, { best, bestId }, m, purse = 1, ammo = NO_AMMO) {
  const out = {};
  for (const fam of FAMILIES) {
    for (const tg of COMBAT_TOGGLES) {
      const id = 'combat:' + fam + ':' + tg, f = best[fam + ':' + tg];
      out[id] = f ? fightTrackOf(f, bestId[fam + ':' + tg], c, m, true, purse) : unknown(id + ': no safe fight at your Slay level and gear');
      for (const a of Object.keys(ammo).sort()) {
        const k = fam + ':' + tg + ':ammo:' + a, fa = best[k];
        if (!fa) continue;
        for (const o of ammo[a]) { const t = ammoFightTrack(fightTrackOf(fa, bestId[k], c, m, true, purse), fa, a, o); if (t) out[ammoTrackId(k, o)] = t; }
      }
    }
  }
  return out;
}
const NO_AMMO = Object.freeze({});

/**
 * The fight track for one monster, 'fight:<taskId>' (Ruling Z: a farm detour on a monster rare fights that monster):
 * of its safe fights (every loadout and toggle) the one with the most kills per hour (ties: the higher total XP per
 * hour, then the first; the fights that fire no ammunition, AMMO_FARM_NOTE), on slay tasks (corruption, lucky slay) as
 * the combat tracks. Unknown when the monster isn't
 * a slay task, your Slay level (`slay`) is below its requirement, or no fight is safe. optsOf and firstTied as
 * combatFights'; luckOf() gives the slay luck chance.
 */
function monsterTrack(m, slay, taskId, optsOf, firstTied, luckOf, purse = 1, ammoId = null, ammoOpt = null) {
  const id = 'fight:' + taskId, e = encounterOf(m, taskId);
  if (!e) return unknown(id + ': no such monster');
  if (e.isSlay === false) return unknown(id + ': not a slay task');
  if (!slayOk(e, slay)) return unknown(id + ': needs Slay ' + (e.slayRequired || 1));
  let f = null;
  // (the fights that fire no ammunition, AMMO_FARM_NOTE; or, for a task probe, those that fire ammoId, supplied as
  // ammoOpt: fightAmmoChoices')
  const fires = o => (o.ammoId || null) === ammoId;
  for (const o of optsOf(taskId)) if (fires(o) && o.killsPerHour > 0 && (!f || o.killsPerHour > f.killsPerHour || (o.killsPerHour === f.killsPerHour && o.score > f.score))) f = o;
  if (!f) return unknown(id + ': no safe fight with your gear');
  if (firstTied) { const g = f; f = firstTied(taskId, g, o => fires(o) && o.killsPerHour > 0 && o.killsPerHour === g.killsPerHour && o.score === g.score); }
  const t = fightTrackOf(f, taskId, luckOf(), m, true, purse);
  return ammoId ? ammoFightTrack(t, f, ammoId, ammoOpt) || unknown(id + ': no attacks') : t;
}
// The first encounter with a task id (m.encounters.find), by a map per encounters array.
const encIndex = new WeakMap();
function encounterOf(m, taskId) {
  const list = m.encounters || NO_ENC;
  let ix = encIndex.get(list);
  if (!ix || ix.n !== list.length) { ix = { n: list.length, by: new Map() }; for (const e of list) if (!ix.by.has(e.taskId)) ix.by.set(e.taskId, e); encIndex.set(list, ix); }
  return ix.by.get(taskId);
}
const NO_ENC = [];

/** Your respawn perks at state `st` (combat.respawnReduction's: the Alms tiers and the Ancient and Chaos slates). */
function raidRespawnReduction(st, alms) {
  let r = 0;
  for (const l of RESPAWN_REDUCTION_ALMS) if (alms >= l) r++;
  if (st.own['ancientShards:ancient_slate'] >= 0.5) r++;
  if (st.own['chaosShards:chaos_slate'] >= 0.5) r++;
  return r;
}

/**
 * Dungeon runs back to back, you and four clones, played swing by swing (core/dungeon.js). A run that wipes is a run
 * all the same: it pays the Delve XP of the host's hits and costs nothing (dungeon.js "seen"), so a party that cannot
 * clear still trains Delve; rares, the tablet's count and the quests' clears come with the runs that finish, the
 * glyph with the ones that finish in time. A run pays Delve XP only (seen: no other skill moved), so two loadouts
 * differ only in Delve XP per hour and finished runs per hour: per open tiered dungeon the tracks are
 *   'delve:<raid>'        the loadout with the most Delve XP per hour, and
 *   'delve:<raid>:clear'  the one with the most finished runs per hour, when that is another loadout.
 * and, per kind of ammunition the plan can supply (`ammo`: fightAmmoChoices) whose best firing set beats those,
 *   'delve:<raid>:ammo:<id>[:make]' and 'delve:<raid>:clear:ammo:<id>[:make]' (held, or made as it goes), which
 *   draw on the ammunition by the party's swings (src.uses, src.ammo { id, made, perHour, perRun, use }; DUNGEON_AMMO_NOTE).
 * The runs are made with no potion in effect and every food switched off; on the plain tracks no ammunition is worn
 * (DUNGEON_PLAN_NOTE: src.set has no ammo, and a ranged or magic set fights at the game's penalty for that), from full HP and no
 * Spirit (DUNGEON_NOTES.between). Their figures are sampled (DUNGEON_NOTES.sampled), in three passes (DUNGEON_RUNS):
 * `pilot` seeded runs of every loadout; `short` more of the `keep` best by each of the two measures; then `final`
 * fresh runs of the one best by each, which are the figures the track carries (fresh, so picking the best of many
 * does not flatter them) with their standard errors (src.se). The loadout picked is the best of sampled means:
 * another may be better by about the second pass's standard error (DUNGEON_PICK_NOTE).
 *  pl: the player at the state; loadoutIds: the loadouts to try; lv: { slay, delve }; rr: the host's respawn
 *  reduction (null: combat.respawnReduction(pl)); N: the passes' sizes (DUNGEON_RUNS; a test's own in ctx.dungeonRuns or
 *  on the model, m.dungeonRuns).
 * src: { kind: 'raid', raidId, loadoutId, set ({ slot: itemId }: the loadout's gear, for the Automator), runsPerHour (finished runs), attemptsPerHour, clearChance, seconds (mean,
 *        of the fight), clearTimes: [the sampled finished runs' seconds, ascending], sampled (runs behind the
 *        figures), swingsPerHour (the party's: DUNGEON_PLAN_NOTE), rares: [{ itemId, p }], se: { xpPerHour, clearChance } }
 */
export const DUNGEON_RUNS = Object.freeze({ pilot: 30, keep: 6, short: 250, final: 2000, seed: 1 });
export const DUNGEON_PLAN_NOTE = 'unmodelled: dungeon runs are planned with no potion in effect, every food switched off (a wipe costs nothing, so food buys only longer runs: the food variants are not offered yet) and, on the plain dungeon tracks, no ammunition worn (a ranged or magic set is then planned at the game\'s halved scores; the sets that fire ammunition the plan can supply have tracks of their own when they pay more: DUNGEON_AMMO_NOTE)';
export const DUNGEON_AMMO_NOTE = 'seen once (one Feeble Dungeon run with a magic set, 8 Dec 2026): every swing of the five uses one of your ammunition, less the saver; a dungeon set that fires is planned to draw on your stack, or on what makes it, by the whole party\'s swings';
export const DUNGEON_PICK_NOTE = 'a dungeon\'s loadout is the best of sampled means over your gear sets (' + DUNGEON_RUNS.pilot + ' runs each, then ' + DUNGEON_RUNS.short + ' of the best ' + DUNGEON_RUNS.keep + '): another set may be better by about that pass\'s standard error, a few percent of the Delve XP per hour at most';
function dungeonTracks(m, pl, loadoutIds, lv, rr = null, N = DUNGEON_RUNS, ammo = null) {
  const out = {};
  if (!m.raids || !m.combat || !m.combat.duel) return out;
  for (const raid of m.raids.list || []) {
    if (!raid.waves || !raid.waves.length || !RARE_ONE_IN[raid.id]) continue; // chaos / fortress: endless modes
    if ((lv.slay || 1) < (raid.slayLevelRequired || 1) || (lv.delve || 1) < (raid.delveLevelRequired || 1)) continue;
    // XP: the tier's multiplier on the host's damage and its completion XP, both with the XP bonus on Delve (pets,
    // capes, medallions, the talents' Delve and all-XP shares: skilling.xpBonus)
    const bonus = 1 + (m.skilling && m.skilling.xpBonus ? m.skilling.xpBonus(pl, 'delve') : 0);
    const mult = DELVE_MULT[raid.id] * bonus, done = DELVE_DONE[raid.id] * bonus, vs = [];
    const stats = (v, runs, seed) => {
      const s = dungeonStatsKept(v.plan, { runs, seed, overhead: RUN_OVERHEAD });
      v.s = s; v.per = 3600 / (s.seconds + RUN_OVERHEAD); v.xp = s.xpPerHour + done * s.clearChance * v.per; v.clears = s.clearChance * v.per;
    };
    // (no ammunition worn: two sets that differ only in the ammunition slot are the same run)
    const bare = new Set();
    for (const lo of loadoutIds) {
      const set = (pl.equipmentLoadouts || {})[lo];
      if (set) { const sig = Object.keys(set).filter(k => k !== 'ammo' && set[k]).sort().map(k => k + '=' + set[k]).join('|'); if (bare.has(sig)) continue; bare.add(sig); }
      const plan = dungeonPlan(m.combat, m.mobTypes || {}, pl, raid, { loadoutId: lo, spirit: 0, reduction: rr, potions: NO_POTIONS, noAmmo: true, xpMult: mult });
      if (!plan) continue;
      const v = { lo, plan };
      stats(v, N.pilot, N.seed);
      vs.push(v);
    }
    if (!vs.length) continue;
    // the best `keep` by each measure (ties: the earlier loadout), sampled again; then the best of each, afresh
    const best = (list, f, n) => list.slice().sort((a, b) => f(b) - f(a) || vs.indexOf(a) - vs.indexOf(b)).slice(0, n);
    const byXp = v => v.xp, byClears = v => v.clears;
    const short = new Set([...best(vs, byXp, N.keep), ...best(vs.filter(v => v.clears > 0), byClears, N.keep)]);
    for (const v of short) stats(v, N.short, N.seed + 1);
    const top = best([...short], byXp, 1)[0], clr = best([...short].filter(v => v.clears > 0), byClears, 1)[0] || null;
    const rares = ((raid.dropTable && raid.dropTable.rare) || []).map(r => ({ itemId: r.itemId, p: raidRareChance(raid.id, r) }));
    // (o: the ammunition's supply, fightAmmoChoices' option, for a set that fires: its draw and craft XP per swing)
    const put = (id, v, o = null) => {
      if (!v.final) { stats(v, N.final, N.seed + 2); v.final = true; }
      const s = v.s, swings = s.swings * v.per, xp = { delve: v.xp }, uses = {};
      if (o) { for (const pool in o.per) uses[pool] = o.per[pool] * swings; for (const sk in o.xp) xp[sk] = (xp[sk] || 0) + o.xp[sk] * swings; }
      out[id] = known(xp, 0, 0, {
        kind: 'raid', raidId: raid.id, loadoutId: v.lo, set: { ...((pl.equipmentLoadouts || {})[v.lo] || {}), ammo: o ? v.ammoId : null }, runsPerHour: v.clears, attemptsPerHour: v.per, clearChance: s.clearChance, seconds: s.seconds,
        clearTimes: s.clearTimes, sampled: s.runs, swingsPerHour: swings, rares,
        se: { xpPerHour: Math.hypot(s.se.xpPerHour, done * s.se.clearChance * v.per), clearChance: s.se.clearChance },
        // (ammo: the swings an hour and a run that fire it, and the pieces a swing uses: 1 − the saver)
        ...(o ? { uses, ammo: { id: v.ammoId, made: o.made, perHour: swings, perRun: s.swings, use: 1 - ammoSaver(pl, m.items[v.ammoId].ammoType) } } : {}),
      });
    };
    put('delve:' + raid.id, top);
    if (clr && clr !== top) put('delve:' + raid.id + ':clear', clr);
    // The sets that fire ammunition the plan can supply (`ammo`: fightAmmoChoices; DUNGEON_AMMO_NOTE): every swing
    // of the five fires one of yours, less the saver (seen in one run), so a firing set draws on the stack or on
    // its material by the party's swings. Sampled as the sets above (the same passes and seeds); a kind gets a
    // track only when its best set pays more Delve XP an hour than the best set without ammunition, or finishes
    // more runs an hour ('…:clear'): a set that does neither costs ammunition for nothing.
    if (ammo && Object.keys(ammo).length) {
      const fired = [], seen = new Set();
      for (const lo of loadoutIds) {
        const set = (pl.equipmentLoadouts || {})[lo], a = set && set.ammo;
        if (!a || !ammo[a]) continue;
        const sig = Object.keys(set).filter(k => set[k]).sort().map(k => k + '=' + set[k]).join('|');
        if (seen.has(sig)) continue;
        seen.add(sig);
        const plan = dungeonPlan(m.combat, m.mobTypes || {}, pl, raid, { loadoutId: lo, spirit: 0, reduction: rr, potions: NO_POTIONS, planAmmo: true, xpMult: mult });
        if (!plan || plan.ammoId !== a) continue; // (its style takes no such ammunition: the run is the bare one)
        const v = { lo, plan, ammoId: a };
        stats(v, N.pilot, N.seed);
        fired.push(v);
      }
      const ord = (list, f, n) => list.slice().sort((x, y) => f(y) - f(x) || fired.indexOf(x) - fired.indexOf(y)).slice(0, n);
      const again = new Set([...ord(fired, byXp, N.keep), ...ord(fired.filter(v => v.clears > 0), byClears, N.keep)]);
      for (const v of again) stats(v, N.short, N.seed + 1);
      for (const a of Object.keys(ammo).sort()) {
        const mine = [...again].filter(v => v.ammoId === a);
        const tA = ord(mine, byXp, 1)[0], cA = ord(mine.filter(v => v.clears > 0), byClears, 1)[0] || null;
        const more = tA && tA.xp > top.xp, moreClears = cA && cA.clears > (clr ? clr.clears : 0);
        for (const o of ammo[a]) {
          const tail = ':ammo:' + a + (o.made ? ':make' : '');
          if (more) put('delve:' + raid.id + tail, tA, o);
          if (moreClears && !(more && cA === tA)) put('delve:' + raid.id + ':clear' + tail, cA, o);
        }
      }
    }
  }
  return out;
}

// Fresh fight options (combat.fightOptions, weight 1) of player p, memoised per monster.
function freshOptions(m, p, potions = NO_POTIONS) {
  const memo = new Map();
  return id => {
    if (!memo.has(id)) memo.set(id, m.combat.fightOptions(p, id, () => 1, potions, true));
    return memo.get(id);
  };
}

// Cache, per track: the same rates repeat across thousands of steps, and most events (a level in one skill, a pet)
// change only a few tracks. Each track is cached under a key of the state it reads, worked out from the code it calls;
// anything not provably unread is in the key. Expensive parts that don't depend on the lucky-task chance (best
// activity) have their own entries, so a Luck level only redoes the cheap luck arithmetic. The cache is
// per (model, base player, activity data): the base player's gear, bank, potions, raid trees, relic toggles and its
// skills, pets, capes and unlocks missing from the state are fixed within one. Keys (see stateParts for the pieces):
//  - skill base (skillBases: every tier's bases, the activities your level allows → skilling.durationFor /
//    successChance / doubleOrSave / xpBonus / taskRates, normal and lucky): levels of the skill and of Vigor (flatReduction); the Alms×Luck XP perk tiers reached (xpBonus;
//    the only place skilling reads the Luck and Alms levels); the skill's cape tier; owned pets and tools of the skill
//    and of allSkills; every other owned unlock (ownerOf); the collector share (logCount / logTotal).
//  - skill tracks (skillTracks, all tiers of the skill in one entry): the base key plus the Luck level, Luck cape tier, Luck pets and tools (luckChanceFor:
//    luckUnlockCount), the Luck lever and, for gold skills, the measured gold per action.
//  - fights (Task S1; fightBoard → combat.fightSetup, one per combat loadout): keyed per style family on what a fight
//    of that family reads from the player other than the collector share (stateParts' `fam`): the levels of the
//    family's two skills, of Vigor, Dodge, Defend and Life (fight never reads the Spirit or Slay level); the respawn
//    tier (how many of the Alms levels 30/60/90/120 are reached: the only use of the Alms level besides the perk); the
//    Alms×Luck perk tiers; the cape tiers of the combat skills, Delve, Slay and Vigor; the owned pets and
//    single-skill tools of those skills, the all-skills pets and every other owned unlock except log entries. So a
//    Magic level leaves the Melee setups alone, and so does a pet of a skilling skill. The collector share is not in
//    the key: a setup holds everything else, and a monster's options at a share are worked out from it (kept for the
//    last share and kill factor asked for: slotOf). Loadouts another one beats on every monster are not fought
//    (loadoutPlan).
//  - combat tracks (one slot): the fight keys of the kept loadouts, the collector shares, combat's kill factor, how
//    many monsters your Slay level allows, and the slay luck chance (slayLuck: the Luck level, cape and pets, the
//    all-skills pets, Slay's tools and every shared owned key).
//  - fight:<taskId> (fightTrack; a slot per monster): the same without the Slay gate, plus whether your Slay level
//    allows the monster.
//  - delve (raids.run → bestFight / fight on the raid's mobs; one slot): the same without the Slay gate, plus the Slay
//    and Delve levels (availability).
//  - fortify (fortifyTrack → fortress.bestParty → run / member → skilling.durationFor / successChance / doubleOrSave
//    for the ten role skills, at the tier both skills of a role reach): per role skill its level, cape tier and owned
//    pets and tools (as the skill base key); Vigor (flatReduction), the Alms×Luck perk tiers, the collector share,
//    allSkills pets and tools and every other owned unlock (baseCommon: beacons, Banners and Ledgers feed duration,
//    success and double/save); the Fortify XP bonus (skilling.xpBonus(pp, 'fortify'): Fortify's cape tier, pets and
//    tools, plus pieces already in the key); the walking speed and bag (fortressCalFor: Vigor, in the key, and valuation.moveBonus, which reads
//    telescopes, Banners, Ledgers, swift beacons, compasses, shards, slates, globes and the quest cape, all owned
//    unlocks in `shared`, the collector share `log`, and talents from the base player; the satchel count is in
//    `shared`); the cal's identity (steps, bag, rare odds, moveBonus and satchels at the lobby; fixed for a run). The
//    Fortify level is not in the key: nothing on this path reads it (member reads the role skills' levels; the XP per
//    action is 1 + 0.36 × wave, whatever the level). With the measured.fortify override or no measured cal the track
//    reads only ctx and is built each call.
//  - quests reads nothing and is built each call.
const caches = new WeakMap();
const NO_AD = {};
const capeTier = xp => (xp >= 400e6 ? 3 : xp >= 100e6 ? 2 : xp >= 50e6 ? 1 : 0);
const MAX_ENTRIES = 100000;
// The skills whose pets, capes and single-skill tools a fight reads (combat.js combatBonus, critSources, the XP bonus
// of the skills a kill pays): the combat skills, Delve, Slay, Vigor and the all-skills pet.
const FIGHT_OWNERS = COMBAT_SKILLS.concat(['delve', 'slay', 'vigor', 'allSkills']);
// Charms and lanterns count toward the lucky chance of every skill by name (rules.luckUnlockCount).
const LUCK_TOOL = /^(lucky_charm|enchanted_lantern)/;
function cacheFor(m, p, ad) {
  let byP = caches.get(m); if (!byP) caches.set(m, byP = new WeakMap());
  let byAd = byP.get(p); if (!byAd) byP.set(p, byAd = new WeakMap());
  let c = byAd.get(ad || NO_AD); if (!c) byAd.set(ad || NO_AD, c = new Map());
  return c;
}
// The one skill an owned key belongs to, when only that skill's tracks read it: a pet or shiny pet, or a tool tied to
// one skill (skilling.ownedTools / rules.luckyToolBonus read tools of the track's own skill or 'all_skills'). Anything
// else (all-skills tools, charms, lanterns, keys of unknown items) belongs to every track.
const ownerMemo = new WeakMap();
function ownerOf(key, items) {
  let mp = ownerMemo.get(items); if (!mp) ownerMemo.set(items, mp = new Map());
  let o = mp.get(key);
  if (o !== undefined) return o;
  o = null;
  const i = key.indexOf(':'), kind = key.slice(0, i), rest = key.slice(i + 1);
  if (kind === 'pet' || kind === 'shiny') o = rest;
  else if (kind === 'tools' && !LUCK_TOOL.test(rest)) {
    const it = items[rest];
    if (it && it.unlockType === 'tool' && it.unlockSkill && it.unlockSkill !== 'all_skills') o = it.unlockSkill;
  }
  mp.set(key, o);
  return o;
}
// What skillTracks reads from ctx: the Luck lever and the measurements (memoised per ctx, which is fixed).
const ctxParts = new WeakMap();
function ctxPart(ctx) {
  let c = ctxParts.get(ctx);
  if (!c) {
    const iu = ctx.measured && ctx.measured.inputUse;
    const exact = (k, v) => (typeof v === 'number' ? 'n' + String(v) : v);
    ctxParts.set(ctx, c = {
      luck: String((ctx.levers && ctx.levers.luck) || 0),
      input: iu ? JSON.stringify(Object.keys(iu).sort().map(k => [k, iu[k]]), exact) : '',
      barter: JSON.stringify((ctx.measured && ctx.measured.barterStalls) || null, exact),
      walk: ctx.noWalk ? 'x' : '',
      // the node levers of each skill (walking.js node odds), sorted
      nodes: ctx.nodeLevers ? Object.fromEntries(Object.keys(ctx.nodeLevers).map(s => [s, JSON.stringify(Object.entries(ctx.nodeLevers[s] || {}).filter(([, v]) => v).sort(), exact)])) : {},
    });
  }
  return c;
}

// levelFor(xp, xpTable) is L exactly when xp >= every xpForLevel[2..L] and (L = 120, or xpForLevel[L + 1] is missing,
// or xp < xpForLevel[L + 1]). Those bounds per L, and the last level seen per skill as a first guess.
const MAX_LEVEL = 120;
const levelMemo = new WeakMap();
function fastLevel(xp, xpTable, skill) {
  let lm = levelMemo.get(xpTable);
  if (!lm) {
    const t = xpTable.xpForLevel || {};
    const lo = [-Infinity, -Infinity], hi = [];
    for (let L = 2; L <= MAX_LEVEL; L++) lo[L] = t[L] === undefined ? NaN : Math.max(lo[L - 1], t[L]);
    for (let L = 1; L <= MAX_LEVEL; L++) hi[L] = L < MAX_LEVEL && t[L + 1] !== undefined ? t[L + 1] : Infinity;
    levelMemo.set(xpTable, lm = { lo, hi, last: new Map() });
  }
  const L = lm.last.get(skill);
  if (L !== undefined && xp >= lm.lo[L] && xp < lm.hi[L]) return L;
  const l = levelFor(xp, xpTable);
  lm.last.set(skill, l);
  return l;
}

/**
 * The pieces of the cache keys for state `st`: levels and cape tiers as toPlayer makes them (skills missing from the
 * state keep the base player's), owned keys (at >= 0.5, log entries left out: they count only through logCount) split
 * by owner (ownParts), the log count, the Alms×Luck perk tiers reached and the fight keys per style family. Long
 * pieces are interned to short ids (`ids`, one map per cache), so the keys stay short.
 */
function stateParts(st, p, m, ids) {
  const lv = {}, cape = {};
  for (const s of Object.keys(p.skills || {})) lv[s] = (p.skills[s] && p.skills[s].level) || 1;
  for (const s of Object.keys(st.skills)) {
    const v = st.skills[s];
    lv[s] = st.xpTable ? fastLevel(v.xp, st.xpTable, s) : v.level;
    cape[s] = capeTier(v.xp);
  }
  const { shared, per, purse } = ownParts(st, m, ids);
  const luck = lv.luck || 1, alms = lv.alms || 1;
  let perk = '';
  R.ALMS_LUCK_PERK_XP_TIERS.forEach((t, i) => { if (luck >= t.level && alms >= t.level) perk += i + '.'; });
  // the fight keys (see the cache notes): what combat.fightSetup reads, per style family
  let fcapes = '', fown = String(shared), respawn = 0;
  for (const s of FIGHT_OWNERS) { fcapes += cape[s] === undefined ? '-' : cape[s]; fown += '.' + (per[s] === undefined ? '' : per[s]); }
  for (const l of RESPAWN_REDUCTION_ALMS) if (alms >= l) respawn++;
  const common = '|' + lv.vigor + ',' + lv.spirit + ',' + lv.dodge + ',' + lv.defend + ',' + lv.life + '|' + respawn + '|' + perk + '|' + fcapes + '|' + fown;
  const fam = {};
  for (const F of FAMILIES) fam[F] = lv[FAMILY_SKILLS[F].accuracy] + ',' + lv[FAMILY_SKILLS[F].strength] + common;
  return { lv, cape, shared, per, purse, log: st.logCount + '/' + st.logTotal, perk, fam };
}
// The owned keys of a state (at >= 0.5, log entries left out) by owner, interned: { shared, per: { owner: id } }.
// simulate.js counts every change of the owned set in st.ownRev (it adds a key as its ownership reaches 0.5, in
// settle), so the pieces are kept per state and interned-id map while that count stands; a state without the count (a
// test's) is read afresh each call.
const ownMemo = new WeakMap();
function ownParts(st, m, ids) {
  const rev = st.ownRev;
  let byIds = rev === undefined ? undefined : ownMemo.get(st);
  let e = byIds && byIds.get(ids);
  if (e && e.rev === rev && e.own === st.own) return e;
  const id = str => { let i = ids.get(str); if (i === undefined) ids.set(str, i = ids.size); return i; };
  const shared = [], perList = {};
  let purses = 0;
  const items = m.items || NO_AD;
  for (let k of Object.keys(st.own)) {
    if (!(st.own[k] >= 0.5)) continue;
    if (k.startsWith('log:')) {
      // a log key that carries an unlock (a monster's enchanted tool: state.unlockKeyOf) counts as that unlock
      k = unlockKeyOf(k, m.items);
      if (k === null || st.own[k] >= 0.5) continue;
    }
    if (k.startsWith('coinPurses:')) purses++;
    const o = ownerOf(k, items);
    if (o === null) shared.push(k); else (perList[o] || (perList[o] = [])).push(k);
  }
  const per = {};
  for (const o in perList) per[o] = id(perList[o].sort().join(','));
  e = { rev, own: st.own, shared: id(shared.sort().join(',')), per, purse: 1 + R.COIN_PURSE_GOLD_BONUS_PER * purses };
  if (rev !== undefined) { if (!byIds) ownMemo.set(st, byIds = new Map()); byIds.set(ids, e); }
  return e;
}
// The interned-piece map of a cache, kept on the cache under a key no track key can take.
const IDS = '\0ids';
function idsOf(cache) { let ids = cache.get(IDS); if (!ids) cache.set(IDS, ids = new Map()); return ids; }

/**
 * skilling.xpBonus(toPlayer(st, p), skill): its parts (skilling.xpBonusParts) cached under what they read that the
 * state can change (the Alms×Luck perk tiers, its only use of the Luck and Alms levels; the skill's cape tier; pets and
 * tools of the skill and of allSkills; every other owned unlock), with the collector term added at the state's share.
 */
export function xpBonusAt(st, p, m, skill) {
  const cache = cacheFor(m, p, null);
  if (cache.size > MAX_ENTRIES) cache.clear();
  const { cape, shared, per, perk } = stateParts(st, p, m, idsOf(cache));
  const own = s => (per[s] === undefined ? '' : per[s]);
  const key = 'xpParts|' + skill + '|' + perk + '|' + cape[skill] + '|' + own(skill) + '|' + own('allSkills') + '|' + shared;
  let v = cache.get(key);
  if (v === undefined) cache.set(key, v = m.skilling.xpBonusParts(toPlayer(st, p, true), skill));
  return m.skilling.xpBonusFrom(v, st.logTotal > 0 ? Math.max(0, Math.min(1, (st.logCount || 0) / st.logTotal)) : 0);
}

// The Fortress. ctx.fortressCal is what app/raidRates.js fortressCal(m, p, knowledge) returns (lobby steps and bag,
// recorded rare odds, XP bonus; `measured` once the lobby has been seen); the worker passes it in, so core/sim needs
// nothing from app/. ctx.measured.fortify.xpPerHour is a test-only override (synthetic models with no Fortress run to
// make): when given it is the track's XP rate, with no run behind it, so the Fortress log stays unpriced.
export const FORTIFY_MISSING = 'fortify: open the Fortress lobby once';
const fortifyOverride = ctx => { const fm = ctx.measured && ctx.measured.fortify; return fm && fm.xpPerHour > 0 ? fm.xpPerHour : 0; };
/** Whether the fortify track comes from the Fortress run model (and the Fortress log is priced entry by entry). */
export const fortressModelled = (m, ctx) => !fortifyOverride(ctx || {}) && !!(ctx && ctx.fortressCal && ctx.fortressCal.measured && m.fortress);
const num = x => typeof x === 'number' && isFinite(x);
/**
 * The cal for player pp: steps and bag as pp would see them. Steps/s are the game's totalMovementSpeed for pp
 * (valuation.moveSpeed: Vigor base 10 + (v + 1)(0.1 + 0.0005 v), × (1 + move bonus)), a clone's
 * GAUNTLET_CLONE_MOVE_MULT (0.9) of that (client constants; the lobby's move.steps match it: Vigor 19 and a 0.75 %
 * bonus give 12.28 → "12.3", a clone 11.05 → "11.1"). Movement potions are not counted. The bag is the game's
 * INVENTORY_SLOTS (28) + SATCHEL_SLOTS_PER (4) per satchel owned (the satchel reads "+4 carried inventory slots
 * (overworld + Fortress)"; seven satchels, the Fortress rares T1…C7, so 28 to 56); the lobby's bagSlots match it.
 */
export const INVENTORY_SLOTS = 28, SATCHEL_SLOTS_PER = 4;
export const CLONE_MOVE_MULT = 0.9;
export function fortressCalFor(m, pp, cal, xpBonus, potion) {
  const out = { ...cal, xpBonus };
  const you = m.valuation.moveSpeed(pp);
  out.steps = { you, clone: you * CLONE_MOVE_MULT };
  if (potion) {
    // a movement potion: you walk at totalMovementSpeed with its potionMult; clones don't get it (FORTRESS_POTION_CLONE_NOTE)
    out.steps = { you: m.valuation.moveSpeed(pp, potion.mult), clone: you * CLONE_MOVE_MULT };
    out.potion = { drainFromWave: potion.drainFromWave, clones: false };
  } else delete out.potion;
  out.bag = INVENTORY_SLOTS + SATCHEL_SLOTS_PER * unlockCount(pp, 'satchels');
  return out;
}
/** @deprecated no longer emitted: walking speed is worked out from the game's rules (fortressCalFor). */
export const FORTRESS_STEPS_NOTE = 'unmodelled: Fortress walking speed fixed at the lobby value';
/** @deprecated no longer emitted: the bag is worked out from the game's rules (fortressCalFor). */
export const FORTRESS_BAG_NOTE = 'unmodelled: Fortress bag fixed at the lobby value';
/** Informational notes on the cal: none since walking speed and bag follow the game's rules (kept for callers). */
export function fortressCalNotes() { return []; }
/**
 * The fortify track: the best party's run for player pp (fortress.bestParty(pp, cal, 'waves'), which is
 * fortress.best(pp, cal).xp) with the cal's XP bonus being pp's own Fortify XP bonus (fortressCal reads
 * skilling.xpBonus(p, 'fortify') for the player it is given), and its steps and bag pp's own (fortressCalFor). Only
 * Fortify XP is paid; raids roll no lucky tasks and pay no gold. src keeps the run for drops.js. xpBonus is
 * skilling.xpBonus(pp, 'fortify').
 */
function fortifyTrack(m, pp, ctx, xpBonus) {
  const over = fortifyOverride(ctx);
  if (over) return known({ fortify: over });
  if (!fortressModelled(m, ctx)) return unknown(FORTIFY_MISSING);
  const cal = ctx.fortressCal;
  const r = m.fortress.bestParty(pp, fortressCalFor(m, pp, cal, xpBonus), 'waves');
  if (!r || !(r.seconds > 0) || !(r.xpPerHour > 0)) return unknown('fortify: the Fortress model found no run');
  return known({ fortify: r.xpPerHour }, 0, 0, {
    kind: 'fortress', runsPerHour: 3600 / r.seconds, seconds: r.seconds, waves: r.waves, clears: r.clears.slice(),
    deposits: r.deposits, rareShare: r.rareShare, banners: r.banners, ledgers: r.ledgers, role: r.role, clones: r.clones,
    rare: cal.rare || null,
  });
}
// Fortress runs with a movement potion (R.MOVEMENT_POTION_LOOKUP): your walking is faster for the whole run (a potion
// is kept active: one is drunk when the last runs out) and uses one charge per step walked from the drain start on
// (fortress.js run: potionCharges). Two tracks per potion, both the fortify track's run with the potion (the same
// src, so the same Fortress drops):
//  - 'fortify:potion:<id>': uses finished potions (potion:<id>: the bank's and the active one's charges left);
//  - 'fortify:brew:<id>': finishes them as it goes (instant, Steven 7 Dec 2026): uses (Unf) potions (made:brew:t<k>)
//    and Jars of Sweat (item:jar_of_sweat) one each per potion and pays the finish's Brew XP (base: whether XP bonuses
//    apply to it is not known, crafting.js CRAFT_XP_BONUS_NOTE), at Brew level ≥ TIER_LEVELS[tier] only.
// potions per hour = charges per run ÷ the potion's duration × runs per hour. The LP picks among them and the plain
// run, so a potion is used only when what it costs to make (the Farm, Brew and Jar time behind the pools) is repaid.
export const FORTRESS_POTION_DRAIN_NOTE = 'unproven: a movement potion drains from wave ' + R.GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE + ' of a Fortress run on (GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE, a server rule the client never reads)';
export const FORTRESS_POTION_CLONE_NOTE = 'per Steven (not in the client): clones do not get your movement potion';
export const FORTRESS_POTION_LEFTOVER_NOTE = 'unmodelled: movement potion charges left when a run ends drain on overworld walking; the model spends them on later runs';
export const POTION_FINISH_XP_NOTE = 'unknown: whether XP bonuses apply to the Brew XP of finishing a potion (base XP counted)';
export const potionTrackId = (id, brew) => 'fortify:' + (brew ? 'brew' : 'potion') + ':' + id;
/** Whether track id is a Fortress run (the plain one or one with a movement potion). */
export const isFortifyTrack = id => id === 'fortify' || id.startsWith('fortify:');
function fortifyPotionTrack(m, pp, ctx, xpBonus, id, brew, unfPool) {
  const P = R.MOVEMENT_POTION_LOOKUP[id], F = R.MOVEMENT_POTION_FINISH[id];
  const drain = ctx.fortressPotion && ctx.fortressPotion.drainFromWave != null ? ctx.fortressPotion.drainFromWave : R.GAUNTLET_MOVE_POTION_DRAIN_FROM_WAVE;
  const r = m.fortress.bestParty(pp, fortressCalFor(m, pp, ctx.fortressCal, xpBonus, { mult: P.speedMultiplier, drainFromWave: drain }), 'waves');
  if (!r || !(r.seconds > 0) || !(r.xpPerHour > 0)) return unknown('fortify: the Fortress model found no run');
  const runsPerHour = 3600 / r.seconds, potionsPerHour = r.potionCharges / potionDuration(id, almsOf(pp)) * runsPerHour;
  const xp = { fortify: r.xpPerHour };
  if (brew) xp.brew = potionsPerHour * F.xp;
  return known(xp, 0, 0, {
    kind: 'fortress', runsPerHour, seconds: r.seconds, waves: r.waves, clears: r.clears.slice(),
    deposits: r.deposits, rareShare: r.rareShare, banners: r.banners, ledgers: r.ledgers, role: r.role, clones: r.clones,
    rare: ctx.fortressCal.rare || null, potion: id, potionBrewed: !!brew, potionsPerHour, potionCharges: r.potionCharges,
    uses: brew ? { [unfPool]: potionsPerHour, [JAR_POOL]: potionsPerHour } : { [potionPool(id)]: potionsPerHour },
  });
}
/**
 * The potion tracks worth building at state st: a banked one when its pool has stock; a brew one when Brew can finish
 * it (level TIER_LEVELS[tier]) and its (Unf) potion has a pool (the LP drops it when nothing supplies the (Unf) pool or
 * the jars): [{ id, potion, brew, unfPool }].
 */
function potionTracksAt(st, ctx, brewLevel) {
  const out = [], stock = st.stock || {}, pools = movementPoolsOf(ctx);
  for (const id of Object.keys(R.MOVEMENT_POTION_LOOKUP)) {
    if (stock[potionPool(id)] > 0) out.push({ id: potionTrackId(id, false), potion: id, brew: false });
    const F = R.MOVEMENT_POTION_FINISH[id], unfPool = pools[F.unf];
    if (unfPool && brewLevel >= R.TIER_LEVELS[F.tier]) out.push({ id: potionTrackId(id, true), potion: id, brew: true, unfPool });
  }
  return out;
}

// The cal's identity in cache keys (ctx is fixed for a run, but a lever phase makes a new ctx with the same cal).
const calIds = new WeakMap();
const calId = cal => { let i = calIds.get(cal); if (i === undefined) calIds.set(cal, i = calIds.n = (calIds.n || 0) + 1); return i; };

// The combat loadouts of base player p as combat.fightOptions tries them, and which of them need fighting at all
// (Task S1). Loadout j beats loadout i everywhere when combat.loadoutProfile says so (same style, speed and ammunition,
// every bonus ≥: then on every monster, at every state, j's fight is listed whenever i's is, with kills per hour and
// score ≥ i's, toggle for toggle; proof at loadoutProfile). i is left out (`keep` holds the rest) when some j beats it
// and either i does not beat j back or j comes first (of loadouts with equal bonuses the first stays). Every loadout
// left out is beaten by one that is kept. The picks (combatFights, monsterTrack, bestOf) take the first option with
// the highest score (or kills per hour, then score), so a loadout left out is the pick only when it comes before a kept
// one that beats it and ties with it exactly: `ties[j]` lists those for kept j (fightBoard's firstTied looks only
// there). The loadouts and the bank are the base player's, fixed for a cache.
const planMemo = new WeakMap();
function loadoutPlan(m, p) {
  let byP = planMemo.get(m.combat); if (!byP) planMemo.set(m.combat, byP = new WeakMap());
  let plan = byP.get(p);
  if (plan) return plan;
  const ids = m.combat.loadoutIds(p), prof = ids.map(id => m.combat.loadoutProfile(p, id)), n = ids.length;
  const ge = (a, b) => a.style === b.style && a.speed === b.speed && a.ammo === b.ammo && a.acc >= b.acc && a.str >= b.str && a.def.every((v, k) => v >= b.def[k]) && a.fx.every((v, k) => v >= b.fx[k]);
  const out = new Array(n).fill(false);
  for (let i = 0; i < n; i++) for (let j = 0; j < n && !out[i]; j++) if (j !== i && ge(prof[j], prof[i]) && (!ge(prof[i], prof[j]) || j < i)) out[i] = true;
  const keep = [], ties = ids.map(() => []), index = new Map();
  let anyTies = false;
  for (let i = 0; i < n; i++) {
    index.set(ids[i], i);
    if (out[i]) continue;
    keep.push(i);
    for (let b = 0; b < i; b++) if (out[b] && ge(prof[i], prof[b])) { ties[i].push(b); anyTies = true; }
  }
  // Ammunition is the plan's supply (fightAmmoChoices): a kept loadout that fires is also fought with its ammunition
  // slot empty (combat.fightSetup 'both'), once per set of other items: `both[i]` for the first kept loadout with
  // those items, unless a kept loadout wears them with the slot empty already. (A loadout left out is beaten by a
  // kept one with the same ammunition, whose bonuses without it are then ≥ too, so its bare fight is covered.)
  const both = ids.map(() => false), bareSig = i => { const set = (p.equipmentLoadouts || {})[ids[i]] || {}; return Object.keys(set).filter(k => k !== 'ammo' && set[k]).sort().map(k => k + '=' + set[k]).join('|'); };
  const seenBare = new Set();
  for (const i of keep) if (!prof[i].ammo) seenBare.add(bareSig(i));
  for (const i of keep) if (prof[i].ammo) { const sg = bareSig(i); if (!seenBare.has(sg)) { seenBare.add(sg); both[i] = true; } }
  byP.set(p, plan = { ids, keep, ties, anyTies, index, both });
  return plan;
}

// The fights at one state, for the cached tracks (Task S1). A loadout's fights are combat.fightSetup's: everything a
// fight reads from the player but the collector share is worked out once per fight key of its style family (stateParts'
// `fam`: its two skills' levels, Vigor, Spirit (max Spirit), Dodge, Defend, Life, the respawn tier, the XP perk tiers, and the capes and
// owned keys fights read), so a Magic level leaves the Melee setups alone and a log entry leaves them all; the collector
// share enters at the end (setup.options), and that part is redone when the log count moves. Only the loadouts no
// other beats everywhere are fought (loadoutPlan); firstTied puts back the one case where a loadout left out is the
// pick. Returns { optsOf(taskId): the kept loadouts' options in fightOptions order, firstTied(taskId, f, eq): f or the
// option that comes before it in fightOptions order among those of the loadouts left out for which eq holds (eq: "ties
// with the pick"), fightOf(pl, taskId): combat.bestFight(p, id, () => 1) }.
function fightBoard(m, p, st, get, parts, player, pot = null) {
  const C = m.combat, plan = loadoutPlan(m, p);
  // pot (a potion variant, fightPotionTracks): { potions, sig, fam }: the potions in effect and only the loadouts of
  // style family `fam`; without it every kept loadout fights with no potion
  const potions = pot ? pot.potions : NO_POTIONS, psig = pot ? '|p:' + pot.sig : '';
  const total = st.logTotal, count = st.logCount || 0;
  const share = total > 0 ? count / total : 0, xpShare = total > 0 ? Math.max(0, Math.min(1, count / total)) : 0; // combat.js fight; skilling.collector
  const kf = C.getKillFactor ? C.getKillFactor() : 1;
  const famOf = new Map();
  const setup = i => get('fset|' + i + '|' + (famOf.get(i) || famKeyOf(i)) + psig, () => C.fightSetup(player(), plan.ids[i], potions, plan.both[i] ? 'both' : true));
  // a loadout's family is its style's (fixed for the loadout): read off a setup under the three keys together
  const famKeyOf = i => {
    const st0 = get('fstyle|' + i, () => C.loadoutProfile(p, plan.ids[i]).style);
    const k = parts.fam[FAMILY[(STYLE_MAP[st0] || {}).acc]] || parts.fam.melee + '/' + parts.fam.range + '/' + parts.fam.magic;
    famOf.set(i, k);
    return k;
  };
  const memo = get('fmemo' + psig, () => new Map()); // per monster: the options at the last (setups, shares, kill factor) asked for
  const famIs = i => !pot || FAMILY[(STYLE_MAP[get('fstyle|' + i, () => C.loadoutProfile(p, plan.ids[i]).style)] || {}).acc] === pot.fam;
  const keep = pot ? plan.keep.filter(famIs) : plan.keep;
  const sig = keep.map(i => famOf.get(i) || famKeyOf(i)).join('/') + '|' + share + '|' + xpShare + '|' + kf + psig;
  const optsOf = id => {
    let e = memo.get(id);
    if (!e || e.sig !== sig) {
      let out = [];
      for (const i of keep) { const o = setup(i).options(id, share, xpShare); for (let q = 0; q < o.length; q++) out.push(o[q]); }
      // numbers that are not finite (broken game data) follow no order: fight every loadout then, as fightOptions does
      if (plan.keep.length < plan.ids.length && out.some(o => !Number.isFinite(o.score) || !Number.isFinite(o.killsPerHour))) {
        out = [];
        for (let i = 0; i < plan.ids.length; i++) if (famIs(i)) for (const o of setup(i).options(id, share, xpShare)) out.push(o);
      }
      memo.set(id, e = { sig, out, best: undefined });
    }
    return e.out;
  };
  const ord = o => 2 * plan.index.get(o.loadoutId) + (o.xpToggle === 'strength' ? 0 : 1);
  const firstTied = !plan.anyTies ? null : (id, f, eq) => {
    let best = f, bo = ord(f);
    for (const o of optsOf(id)) {
      if (!eq(o)) continue;
      for (const b of plan.ties[plan.index.get(o.loadoutId)]) if (2 * b < bo) for (const x of setup(b).options(id, share, xpShare)) if (eq(x) && ord(x) < bo) { best = x; bo = ord(x); }
    }
    return best;
  };
  const fightOf = (pl, id) => {
    const o = optsOf(id), e = memo.get(id);
    if (e.best === undefined) {
      let f = bestOf(o);
      if (f && firstTied) { const g = f; f = firstTied(id, g, x => x.score === g.score); }
      e.best = f;
    }
    return e.best;
  };
  return { optsOf, firstTied, fightOf, sig, loadoutIds: keep.map(i => plan.ids[i]) };
}
// The slay luck chance (rules.luckChanceFor with slay), cached under what it reads: the Luck level, cape and pets, the
// all-skills pets, Slay's own tools and every shared owned key (charms, lanterns, protractors, telescopes).
function slayLuck(m, get, parts, player) {
  const { lv, cape, per, shared } = parts, own = s => (per[s] === undefined ? '' : per[s]);
  return () => get('luckc|slay|' + lv.luck + '|' + cape.luck + '|' + own('luck') + '|' + own('allSkills') + '|' + own('slay') + '|' + shared, () => luckChanceFor(player(), 0, true, 'slay', m.items));
}
// The one value kept under `name`: remade when `key` is not the one it was made with. For what moves with the log
// count (every fight and track does, through the collector share): the cache then holds the last state's, not every
// state's.
const slotOf = cache => (name, key, make) => {
  let e = cache.get(name);
  if (!e || e.key !== key) cache.set(name, e = { key, v: make() });
  return e.v;
};

/**
 * The track 'fight:<taskId>' at state `st` (monsterTrack): the fight against that one monster, for a farm detour whose
 * target is its rare (simulate.js builds it on demand). Cached as trackRates' tracks (same cache); opts.nocache works
 * it out afresh. Read-only, as every track.
 */
export function fightTrack(st, p, m, ctx, taskId, opts) {
  return fightTracks(st, p, m, ctx, [taskId], opts)[taskId];
}

// The ammunition ways at a state, as [ammoId, option, tag] with tag ':ammo:<id>' or ':ammo:<id>:make'; tracks: the
// state's tracks (the pools they make decide what can be made as it goes).
function ammoWaysAt(st, ctx, items, levelOf, tracks, playerOf) {
  const ammo = fightAmmoChoices(st, ctx, items, levelOf, makersOf(tracks), playerOf), out = [];
  for (const a of Object.keys(ammo).sort()) for (const o of ammo[a]) out.push([a, o, ':ammo:' + a + (o.made ? ':make' : '')]);
  return out;
}
/**
 * fightTrack for several monsters at one state: { [taskId]: track }. The state's key pieces (stateParts) and the fight
 * key are worked out once for the batch, so the auto-farm's per-pick offer of every monster rare's track costs one
 * stateParts, not one per monster; each track is the same object fightTrack returns. opts.ammo: also the monster's
 * fight with each ammunition the plan can supply, each way (fightAmmoChoices over the pools the state's tracks make),
 * under '<taskId>:ammo:<itemId>' and '<taskId>:ammo:<itemId>:make' (the split's 'fight:<taskId>:ammo:…' tracks).
 */
export function fightTracks(st, p, m, ctx, taskIds, opts) {
  const out = {};
  if (opts && opts.nocache) {
    const pp = toPlayer(st, p), optsOf = freshOptions(m, pp), slay = (pp.skills.slay && pp.skills.slay.level) || 1;
    const luck = () => luckChanceFor(pp, 0, true, 'slay', m.items);
    const ways = opts.ammo ? ammoWaysAt(st, ctx, m.items, s => (pp.skills[s] && pp.skills[s].level) || 1, trackRates(st, p, m, ctx, { nocache: true }), () => pp) : [];
    for (const taskId of taskIds) {
      out[taskId] = monsterTrack(m, slay, taskId, optsOf, null, luck, purseOf(pp));
      for (const [a, o, tag] of ways) { const t = monsterTrack(m, slay, taskId, optsOf, null, luck, purseOf(pp), a, o); if (t.known) out[taskId + tag] = t; }
    }
    return sizedTracks(out, st, p, ctx);
  }
  const cache = cacheFor(m, p, ctx.ad);
  if (cache.size > MAX_ENTRIES) cache.clear();
  const get = (key, make) => { let v = cache.get(key); if (v === undefined) cache.set(key, v = make()); return v; };
  const slot = slotOf(cache);
  let pp = null;
  const player = () => pp || (pp = toPlayer(st, p, true));
  const parts = stateParts(st, p, m, idsOf(cache));
  const board = fightBoard(m, p, st, get, parts, player), luckOf = slayLuck(m, get, parts, player);
  const slay = parts.lv.slay || 1;
  const ways = opts && opts.ammo ? ammoWaysAt(st, ctx, m.items, s => parts.lv[s] || 1, trackRates(st, p, m, ctx), player) : [];
  for (const taskId of taskIds) {
    const e = encounterOf(m, taskId);
    const ok = e ? (slayOk(e, slay) ? 1 : 0) : -1;
    out[taskId] = slot('ft|' + taskId, ok + '|' + luckOf() + '|' + board.sig + '|' + parts.purse, () => monsterTrack(m, slay, taskId, board.optsOf, board.firstTied, luckOf, parts.purse));
    for (const [a, o, tag] of ways) {
      const t = slot('ft|' + taskId + tag, ok + '|' + luckOf() + '|' + board.sig + '|' + parts.purse + '|' + JSON.stringify(o), () => monsterTrack(m, slay, taskId, board.optsOf, board.firstTied, luckOf, parts.purse, a, o));
      if (t.known) out[taskId + tag] = t;
    }
  }
  return sizedTracks(out, st, p, ctx);
}

/**
 * Rates for every track at state `st`. `p` is the base player (gear, bank, loadouts); `st` supplies levels and
 * ownership. ctx = { ad, levers: { luck }, fortressCal?, measured: { fortify?: { xpPerHour }, … } }
 * (measured.fortify: test-only override, see fortifyTrack).
 * What the tracks take as given (the notes) is listed in ctx.unknownGold. Tracks are shared between calls:
 * treat them as read-only. opts.nocache (tests) works every track out afresh and leaves the cache alone.
 */
export function trackRates(st, p, m, ctx = {}, opts) {
  let pp = null;
  const player = () => pp || (pp = toPlayer(st, p, true));
  const tracks = {}, notes = [];
  if (opts && opts.nocache) {
    for (const s of Object.keys(st.skills)) if (!NOT_SKILLING.has(s)) Object.assign(tracks, skillTracks(m, player(), s, ctx, notes));
    const optsOf = freshOptions(m, player()), slay = (player().skills.slay && player().skills.slay.level) || 1;
    const pool = queuePool(ctx.taskQueue);
    const ammo = fightAmmoChoices(st, ctx, m.items, s => (player().skills[s] && player().skills[s].level) || 1, makersOf(tracks), player);
    if (Object.keys(ammo).length) notes.push(...AMMO_NOTES);
    const c = luckChanceFor(player(), 0, true, 'slay', m.items), plain = combatTracks(c, combatFights(m, slay, optsOf, null, pool), m, purseOf(player()), ammo);
    Object.assign(tracks, plain, dungeonTracks(m, player(), m.combat.loadoutIds ? m.combat.loadoutIds(player()) : [], { slay, delve: (player().skills.delve && player().skills.delve.level) || 1 }, null, ctx.dungeonRuns || m.dungeonRuns || DUNGEON_RUNS, ammo));
    if (m.raids && m.raids.list && m.raids.list.length) notes.push(DUNGEON_PLAN_NOTE, DUNGEON_PICK_NOTE, DUNGEON_NOTES.sampled, DUNGEON_NOTES.between, DUNGEON_NOTES.overhead, DUNGEON_NOTES.xpDrops);
    if (Object.keys(tracks).some(id => tracks[id].src && tracks[id].src.kind === 'raid' && tracks[id].src.ammo)) notes.push(DUNGEON_AMMO_NOTE);
    const choices = fightPotionChoices(st, ctx, m.items, (player().skills.brew && player().skills.brew.level) || 1, makersOf(tracks));
    const famOpts = (set, fam) => { const o = freshOptions(m, player(), set.potions); return id => o(id).filter(f => FAMILY[(STYLE_MAP[f.style] || {}).acc] === fam); };
    const pots = fightPotionTracks(plain, choices, c, m, almsOf(player()), (set, fam) => combatFights(m, slay, famOpts(set, fam), null, pool), purseOf(player()), ammo);
    Object.assign(tracks, pots);
    if (Object.keys(pots).length) notes.push(...FIGHT_POTION_NOTES);
    tracks.fortify = fortressModelled(m, ctx) ? fortifyTrack(m, player(), ctx, m.skilling.xpBonus(player(), 'fortify')) : fortifyTrack(m, null, ctx, 0);
    if (fortressModelled(m, ctx)) for (const v of potionTracksAt(st, ctx, (player().skills.brew && player().skills.brew.level) || 1)) tracks[v.id] = fortifyPotionTrack(m, player(), ctx, m.skilling.xpBonus(player(), 'fortify'), v.potion, v.brew, v.unfPool);
  } else {
    const cache = cacheFor(m, p, ctx.ad);
    if (cache.size > MAX_ENTRIES) cache.clear();
    const get = (key, make) => { let v = cache.get(key); if (v === undefined) cache.set(key, v = make()); return v; };
    const slot = slotOf(cache);
    const parts = stateParts(st, p, m, idsOf(cache));
    const { lv, cape, shared, per, log, perk } = parts;
    const own = s => (per[s] === undefined ? '' : per[s]);
    const cp = ctxPart(ctx);
    // skilling: the kit under what it reads but the collector share, the lucky-task chance under what it reads, and
    // the skill's tier tracks in one slot (they move with the log count)
    const kitCommon = [lv.vigor, perk, own('allSkills'), shared].join('|');
    const baseCommon = kitCommon + '|' + log;
    const luckCommon = [lv.luck, cape.luck, own('luck'), cp.luck, own('allSkills'), shared].join('|');
    // the task sizes (gameTaskSize) read the total level's milestone and the skill's quantity levers
    const totalLv = totalLevel(st, p), tw = taskWeightsOf(ctx);
    const sizeKey = sk => Math.floor(totalLv / 100) + (tw && tw.activities && tw.activities[sk] ? ':' + JSON.stringify(tw.activities[sk]) : '');
    const xpShare = st.logTotal > 0 ? Math.max(0, Math.min(1, (st.logCount || 0) / st.logTotal)) : 0; // skilling.collector
    for (const s of Object.keys(st.skills)) {
      if (NOT_SKILLING.has(s)) continue;
      const kitKey = 'kit:' + s + '|' + lv[s] + '|' + cape[s] + '|' + own(s) + '|' + kitCommon;
      // the walk (walkEnv) reads the move speed (Vigor, in kitCommon; the move bonus: owned unlocks in `shared`, the
      // collector share xpShare, talents of the base player), the satchels (in `shared`) and the skill's node levers
      const hit = slot('skill|' + s, luckCommon + '|' + (PROCESS_PAIRS[s] ? cp.input : '') + (s === 'barter' ? cp.barter : '') + '|' + kitKey + '|' + xpShare + '|' + cp.walk + (cp.nodes[s] || '') + (ctx.queueAll ? '|Q' : '') + '|' + sizeKey(s), () => {
        const n = [];
        if (!(ctx.ad && ctx.ad[s])) return { tracks: skillTracksOf(s, ctx, n, { track: unknown(s + ': no activity data') }, 0), notes: n };
        const bases = pursed(skillBasesAt(m, get(kitKey, () => m.skilling.skillKit(player(), s)), xpShare, s, ctx, totalLv), s, parts.purse);
        const c = bases.track ? 0 : get('luckc|' + s + '|' + own(s) + '|' + luckCommon, () => luckChanceFor(player(), (ctx.levers && ctx.levers.luck) || 0, false, s, m.items));
        return { tracks: skillTracksOf(s, ctx, n, bases, c, bases.track ? null : walkEnv(m, player(), ctx, s)), notes: n };
      });
      Object.assign(tracks, hit.tracks);
      for (const x of hit.notes) notes.push(x);
    }
    const board = fightBoard(m, p, st, get, parts, player), luckOf = slayLuck(m, get, parts, player);
    const slay = lv.slay || 1;
    // (the monsters to choose from: those the Slay level allows of the queue's pool; the master names the pool)
    const pool = queuePool(ctx.taskQueue);
    let gate = 0;
    for (const e of m.encounters || []) if (slayOk(e, slay) && (!pool || pool.has(e.taskId))) gate++;
    if (pool) gate += '@' + pool.key;
    // the ammunition the plan can supply (fightAmmoChoices): held stacks and the kinds a track's product makes
    const ammo = fightAmmoChoices(st, ctx, m.items, s => lv[s] || 1, makersOf(tracks), player), asig = JSON.stringify(ammo);
    if (asig.length > 2) notes.push(...AMMO_NOTES);
    const plain = slot('combat', gate + '|' + luckOf() + '|' + board.sig + '|' + parts.purse + '|' + asig, () => combatTracks(luckOf(), combatFights(m, slay, board.optsOf, board.firstTied, pool), m, parts.purse, ammo));
    Object.assign(tracks, plain);
    // potion variants (fightPotionTracks): keyed on the plain key, the potion choices and Potion Efficiency
    const choices = fightPotionChoices(st, ctx, m.items, lv.brew || 1, makersOf(tracks));
    const csig = JSON.stringify(choices), eff = potionEfficiency(lv.alms || 1);
    const pots = slot('combat|pot', gate + '|' + luckOf() + '|' + board.sig + '|' + parts.purse + '|' + csig + '|' + eff + '|' + asig, () => fightPotionTracks(plain, choices, luckOf(), m, lv.alms || 1, (set, fam) => {
      const b = fightBoard(m, p, st, get, parts, player, { potions: set.potions, sig: set.sig, fam });
      return combatFights(m, slay, b.optsOf, b.firstTied, pool);
    }, parts.purse, ammo));
    Object.assign(tracks, pots);
    if (Object.keys(pots).length) notes.push(...FIGHT_POTION_NOTES);
    // The dungeons (dungeonTracks): the runs of the state's player with each loadout the board keeps, no potion in
    // effect. The key is the fights' (board.sig: what a duel reads, as a fight does), the Slay and Delve levels (which
    // dungeons are open), the respawn perks (the gap between waves) and what the XP bonus on Delve reads (as a
    // skill's: its cape and pets, and baseCommon).
    // opts.noDelve: the caller reads the fight tracks only (simulate.js gearWorth), so the dungeons are left out
    if (m.raids && m.raids.list && m.raids.list.length && !(opts && opts.noDelve)) {
      const rr = raidRespawnReduction(st, lv.alms || 1);
      const N = ctx.dungeonRuns || m.dungeonRuns || DUNGEON_RUNS;
      Object.assign(tracks, slot('delve', slay + '|' + lv.delve + '|' + rr + '|' + board.sig + '|' + cape.delve + '.' + own('delve') + '|' + baseCommon + (N === DUNGEON_RUNS ? '' : '|' + JSON.stringify(N)) + '|' + asig, () => dungeonTracks(m, player(), board.loadoutIds, { slay, delve: lv.delve || 1 }, rr, N, ammo)));
      notes.push(DUNGEON_PLAN_NOTE, DUNGEON_PICK_NOTE, DUNGEON_NOTES.sampled, DUNGEON_NOTES.between, DUNGEON_NOTES.overhead, DUNGEON_NOTES.xpDrops);
      if (Object.keys(tracks).some(id => tracks[id].src && tracks[id].src.kind === 'raid' && tracks[id].src.ammo)) notes.push(DUNGEON_AMMO_NOTE);
    }
    if (fortressModelled(m, ctx)) {
      const roles = ROLE_SKILLS.map(s => lv[s] + '.' + cape[s] + '.' + own(s)).join(',');
      const fortKey = 'fortify|' + calId(ctx.fortressCal) + '|' + roles + '|' + cape.fortify + '.' + own('fortify') + '|' + baseCommon;
      tracks.fortify = get(fortKey, () => fortifyTrack(m, player(), ctx, m.skilling.xpBonus(player(), 'fortify')));
      const fp = ctx.fortressPotion && ctx.fortressPotion.drainFromWave != null ? ctx.fortressPotion.drainFromWave : '';
      // a potion run also reads the Alms level, through Potion Efficiency (potions per run)
      for (const v of potionTracksAt(st, ctx, lv.brew || 1)) tracks[v.id] = get(fortKey + '|' + v.id + '|' + fp + '|' + (v.brew ? v.unfPool : '') + '|e' + potionEfficiency(lv.alms || 1), () => fortifyPotionTrack(m, player(), ctx, m.skilling.xpBonus(player(), 'fortify'), v.potion, v.brew, v.unfPool));
    } else tracks.fortify = fortifyTrack(m, null, ctx, 0);
  }
  // an alternate activity track (Task FA) is there for its first-action entry only: gone once that is owned
  const F = firstsLogOf(m);
  for (const id in tracks) {
    const src = tracks[id].src;
    if (src && src.alt && !ctx.queueAll) { const e = firstOf(F, src.skill, src.activityId); if (!e || ownedEntry(st, e)) delete tracks[id]; }
  }
  // movement potions in the Fortress: what the model takes as given there
  for (const id in tracks) if (id.startsWith('fortify:')) { notes.push(FORTRESS_POTION_DRAIN_NOTE, FORTRESS_POTION_CLONE_NOTE, FORTRESS_POTION_LEFTOVER_NOTE, JAR_RATE_NOTE, JAR_LUCKY_NOTE, POTION_FINISH_XP_NOTE); break; }
  // Quests pay fixed XP and items, but how long a quest takes isn't in the game data.
  tracks.quests = unknown('unmodelled: quests track');
  if (notes.length) {
    const u = ctx.unknownGold || (ctx.unknownGold = []);
    for (const n of notes) if (!u.includes(n)) u.push(n);
  }
  return sizedTracks(tracks, st, p, ctx);
}

// Probe tracks for pricing one task (Task LP; optionValue.js): the same activity or fight as a track of the split, but
// one kind of task only, so that a rolled task's own figures can be read off the simulator's rate code:
//  - every unlocked activity of every skilling skill (all of a tier's activities, as ctx.queueAll lists them) and every
//    monster the Slay level allows (monsterTrack: its fight with the most kills per hour, as the fight tracks), with
//    no ammunition and with each ammunition the plan can supply (ids: the task id + '~ammo:<id>[:make]');
//  - all tasks normal (lucky chance 0) or all lucky (chance 1), not the average: a rolled task is one or the other;
//  - no walking (walk null): a rolled task's walk is its own node's (optionValue.js costs it with walking.js);
//  - at the task size of the track (mult 1: the game's mean size; a fight: the default 40 kills) and at twice it (mult
//    2). A probe's per-hour figures are A + ρ K: A what an hour of its actions gives (the size cancels: skilling.
//    taskRatesKit's seconds, XP and actions are proportional to the quantity), K what completing one task gives (the
//    per-task rolls, the reroll credit) and ρ its tasks per hour, ∝ 1 / size. The two sizes separate A and K exactly.
// Each is tierTrack / scrapTrack / monsterTrack's own track with src.probe = { lucky, mult, size, chance (the lucky
// chance the split's track of it carries), succ, range } and no stamp twin. Ids: probeId.
// TIME_PROBE is an hour that does nothing (no XP, no drops, no task): its column is what the split's programme gives
// every hour whatever it is spent on (the queue's daily-tool caps, the Thank You credits), so a task's walking hours,
// which the probes leave out, can be given the same.
export const probeId = (kind, a, b, lucky, mult, scrap) => 'probe:' + kind + ':' + a + ':' + b + ':' + (lucky ? 'l' : 'n') + mult + (scrap ? ':scrap' : '');
export const PROBE_MULTS = Object.freeze([1, 2]);
export const TIME_PROBE = 'probe:time';
export function taskProbes(st, p, m, ctx = {}) {
  const out = { [TIME_PROBE]: { known: true, hours: 1, xp: {}, luckXp: 0, gold: 0, drops: [], src: { kind: 'time' } } };
  const pp = toPlayer(st, p, true), total = totalLevel(st, p), share = m.skilling.collector(pp);
  const all = { ...ctx, queueAll: true };
  for (const s of Object.keys(st.skills)) {
    if (NOT_SKILLING.has(s) || !(ctx.ad && ctx.ad[s])) continue;
    const kit = m.skilling.skillKit(pp, s);
    const chance = luckChanceFor(pp, (ctx.levers && ctx.levers.luck) || 0, false, s, m.items);
    for (const mult of PROBE_MULTS) {
      const bases = pursed(skillBasesAt(m, kit, share, s, all, total, mult), s, purseOf(pp));
      if (bases.track) break;
      for (const b of bases) {
        if (b.track || !b.qty) continue;
        for (const lucky of [0, 1]) {
          const t = tierTrack(s, ctx, [], b, lucky, null, false, false);
          t.src.probe = { lucky: !!lucky, mult, size: b.qty, chance, succ: b.succ, range: b.range ? { min: b.range.min, max: b.range.max } : null };
          // Barter with no measured stall has no real-gold track (skillTracksOf): its Scrap variant only
          if (!(s === 'barter' && !b.stall)) out[probeId('skill', s, b.a.id, lucky, mult, false)] = t;
          if (PROCESS_PAIRS[s] || s === 'barter') out[probeId('skill', s, b.a.id, lucky, mult, true)] = scrapTrack(t);
        }
      }
    }
  }
  const cache = cacheFor(m, p, ctx.ad);
  const get = (key, make) => { let v = cache.get(key); if (v === undefined) cache.set(key, v = make()); return v; };
  let ppc = null;
  const player = () => ppc || (ppc = toPlayer(st, p, true));
  const parts = stateParts(st, p, m, idsOf(cache));
  const board = fightBoard(m, p, st, get, parts, player), chance = slayLuck(m, get, parts, player)();
  const slay = parts.lv.slay || 1;
  // A slay task is fought as the split fights: with no ammunition, or with each kind the plan can supply, each way
  // (the split's own choices: fightAmmoChoices over the pools its tracks make). optionValue.js prices each and takes,
  // per monster, the way that nets the most.
  const ammo = fightAmmoChoices(st, ctx, m.items, s => parts.lv[s] || 1, makersOf(trackRates(st, p, m, ctx)), player);
  const ways = [[null, null, '']];
  for (const a of Object.keys(ammo).sort()) for (const o of ammo[a]) ways.push([a, o, '~ammo:' + a + (o.made ? ':make' : '')]);
  for (const e of m.encounters || []) {
    if (!e.taskId || !slayOk(e, slay)) continue;
    const range = gameTaskRange('slay', e.taskId, total, taskWeightsOf(ctx));
    for (const [a, o, tag] of ways) for (const lucky of [0, 1]) {
      const t = monsterTrack(m, slay, e.taskId, board.optsOf, board.firstTied, () => lucky, parts.purse, a, o);
      if (!t.known) continue;
      for (const mult of PROBE_MULTS) {
        // the per-task figures at `mult` times the default size, as sizedTrack scales them
        const { stamp, ...src } = t.src;
        void stamp;
        out[probeId('fight', 'slay', e.taskId + tag, lucky, mult, false)] = { ...t, src: { ...src, slayTasksPerHour: src.slayTasksPerHour / mult, taskLuckXp: src.taskLuckXp * mult, taskSize: TASK_QTY.slay * mult, probe: { lucky: !!lucky, mult, size: TASK_QTY.slay * mult, chance, range: range ? { min: range.min, max: range.max } : null } } };
      }
    }
  }
  return out;
}
