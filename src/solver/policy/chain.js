// A chain of steps costed one after the other, for chains too long for one programme (order.js: 17 steps are
// already a programme of a thousand rows).
//
// Each step is costed alone: the least hours that win it for the account as it then is, at its own rates with only
// what it has reached (plan.js planInput's `now`, what processing takes counted). Then the account moves on: the
// step is behind it (the entry owned, the level reached, the item worn), and the XP the step's answer pays is
// added, with the levels that XP gives and the lever credits those levels and the answer's tasks bring. The next step is costed there. Last comes the plan of all the rest.
//
// An ESTIMATE like order.js, rougher in one way and finer in another. Rougher: one programme may share work
// between its phases (food made in one for the next, a level's XP paid by a later milestone's kills), a chain may
// not, and it leaves out the items a step makes beyond what it asks: each is on the side of too many hours. What a
// step's answer rolls by the way is carried on (byway.js: the first of an action, a relic by its tasks, a pet by
// its XP, a mob's drops by its kills; an entry is the account's own once the rolls of the chain reach one expected
// thing, the mean course: on the side of too few hours). Finer: the levels the XP of a step gives count for every step after it and
// for the rest, where order.js knows only the levels that are steps themselves.
//
// The damage of a step's kills pays XP whether the step asks for it or not: what the step's answer leaves unpaid
// is paid to the skill the account's XP toggle is on (sim.train), as the simulator would.
import { boundModel } from '../bound/model.js';
import { solveEconomy, worth } from '../bound/economy.js';
import { orElse, faulted } from '../lp/lp.js';
import { withOwned } from '../entries/index.js';
import { gatesOf as unitGates } from '../entries/world.js';
import { questXpBonus } from '../sim/quests.js';
import { crafting, finishing } from '../sim/craft.js';
import { potionOf } from '../sim/potions.js';
import { wear, suits } from '../sim/gear.js';
import { allocateTalent } from '../sim/talents.js';
import { PLAN } from '../sim/readings.js';
import { byTheWay } from './byway.js';
import { planInput, planRows, planWarm, grownCredits, tasksByKey, taskWorths, planDefaults, farHours, drinkAlways } from './plan.js';

/**
 * The member luck gives next of pool `id` to the account of `sim`: one of those it does not own, by weight (a hit
 * on an owned one, where the pool's pick allows that, is no new member), or null when none is left. The same
 * account with the same `luck` (a number) is given the same member, whatever was looked at in between.
 */
export function poolDraw(sim, id, { luck = 1 } = {}) {
  const left = [], owned = [];
  for (const e of sim.log.entries) {
    const w = (e.need.ways || []).find(x => x.pool && x.pool.id === id);
    if (w) (sim.book.owned.has(e.id) ? owned : left).push({ id: e.id, weight: w.pool.weight });
  }
  if (!left.length) return null;
  // a number in [0, 1) from the luck, the pool and what is owned of it
  let h = 2166136261;
  for (const c of luck + '|' + id + '|' + owned.map(m => m.id).sort().join(',')) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 15), h | 1); h ^= h + Math.imul(h ^ (h >>> 7), h | 61);
  let at = (((h ^ (h >>> 14)) >>> 0) + 0.5) / 4294967296 * left.reduce((t, m) => t + m.weight, 0);
  for (const m of left) { at -= m.weight; if (at < 0) return m.id; }
  return left[left.length - 1].id;
}

/** The resources an entry can be won by (bound/model.js unitResources). */
const ROLLED = /^(?:action|gathered|craft|finish|lootRoll|chestRoll|scroll|task|run|reach|deposits|wave|kill|xp):/;
const kindOf = step => (typeof step === 'string' ? 'entry' : step.craft !== undefined ? 'craft' : step.pool !== undefined ? 'pool' : step.talent !== undefined ? 'talent' : step.wear !== undefined ? 'wear' : step.drink !== undefined ? 'drink' : 'level');
/** The items of a craft step: one item or, for a set made as one step, several. */
export const craftsOf = step => [].concat(step.craft);
/**
 * The loadout the gear of a craft or wear step is worn on: the one the step names (`on`), else the account's own,
 * or for a weapon that does not go there the first loadout of its family (a bow on range_1).
 */
export const loadoutOf = (game, sim, step) => {
  if (step.on) return step.on;
  const items = (step.wear !== undefined ? [step.wear] : craftsOf(step)).map(id => sim.d.itemsData && sim.d.itemsData[id]).filter(Boolean);
  const weapon = items.find(it => it.slot === 'mainhand' && !game.G.canEquipOnLoadout(it, sim.loadout));
  return weapon ? game.G.weaponHomeLoadout(weapon) : sim.loadout;
};
const nameOf = step => ({ entry: () => step, craft: () => craftsOf(step).join(' + '), pool: () => 'pool ' + step.pool, talent: () => 'talent ' + step.talent, wear: () => 'wear ' + step.wear, drink: () => 'drink ' + step.drink + (step.needed ? ' as needed' : step.raidsOnly ? ' in raids' : ''), level: () => step.skill + ' ' + step.level })[kindOf(step)]();

/**
 * steps: [step, …] as in order.js: a log entry's id, { skill, level } or { craft: item id } (or { craft: [item ids] }:
 * a set made as one step, so that its pieces share the tasks and the rows they wait for; all are worn after it, on the
 * loadout the step names with `on` (loadoutOf: gear of another style, { craft: [bow, arrows], on: 'range_1' })), { talent: node id,
 * tree: 'delve' | 'fortify' } (a talent point spent: no hours), { wear: item id } (gear the account owns by a log
 * entry, put on the loadout it fights with: no hours; a special won in the Chaos Dungeon or from a chest, which
 * no rule of thumb chooses, so whoever builds the chain measures it), and { pool: id }: the
 * next new member of that pool, whichever luck gives (poolDraw with `luck`; the step is returned with `got`, the
 * member; a member cannot be chosen: asked for by name, as an entry, it costs the hits until luck has it, and the
 * members that come before it are not counted as won); or a function
 * (i, done) → the step to take as number i, or null to end the chain: it is asked with the account moved on by the
 * steps before (`done`, as returned), so it can choose by the account as it then is (build.js). `refused`
 * (i, step, error): a step of a function that cannot be had is told there and the function is asked again for the
 * same place (without it, and for a list, the chain throws). `memo`: a Map the chain keeps each step's cost in,
 * by all the steps before it, and takes it from where it is there: for chains planned from the same account with
 * the same `had`, luck and readings that begin alike (a builder's candidates behind one gate); the rest is planned
 * each time.
 * `had`: what the account has had as its own before the chain (plan.js planInput's `had`, hadReach). The chain
 * carries it on: what the plan of each step beat and cleared is had by the steps after it and by the rest, so a
 * mob or dungeon at the edge of the account's strength does not fall out of its plans by the chance of a dry run.
 * A function is told it as its third argument.
 * Returns { hours, steps: [{ step, hours, xp: { skill: XP the step's answer pays }, tasks: { skill: tasks its answer
 * finishes }, took?: { item: what its answer took from the bank }, won?: [entry id] (what the step wins by the way:
 * byway.js; an entry at a level it reaches and the entries of the quests done with it are among them), quests?:
 * [quest id] (the quests done by the way with the step), questXp?: { skill: the XP they pay } }], begun?: { won,
 * quests, questXp } (what the account has at once, before the first step: the quests it can do as it is), rest (the hours of the plan
 * of what is left once every step is behind the account; not solved and 0 with `rest` false) }. `grown`: the rest
 * with the lever credits its own tasks earn (plan.js grownCredits; `restToday` is then the rest with the pools of
 * its first day all the way: the two ends between which the rest lies). `restFar`: the hours of the rest that are
 * still at the floor's figures, not the account's own (plan.js farHours). The account of `sim` is left as it was.
 * While a step is behind the account, `sim.toward` holds the rolls of the chain toward what is not won yet
 * (Map(entry id → expected count); held.js heldOf hands it to every plan of that account: a chain planned from
 * there goes on from it). A step in a list whose entry the steps before won by the way is a step of no hours.
 */
export function chainPlan(game, data, sim, steps, { readings = PLAN, rest: wanted = true, luck = 1, reach = null, had = null, grown = false, probe = false, refused = null, memo = null, settle = null } = {}) {
  const { G } = game, d = sim.d, skills = sim.account.skills, world = sim.log.world, byId = new Map(sim.log.entries.map(e => [e.id, e]));
  const top = Math.max(...Object.keys(data.xpTable).map(Number));
  const levelAt = (skill, xp, from) => { const max = Math.min(G.maxLevelFor(skill), top); let level = from; while (level < max && xp + 1e-6 >= data.xpTable[level + 1]) level++; return level; };
  const kind = kindOf, onOf = step => loadoutOf(game, sim, step);
  const out = [];
  let rest = 0, today, far;
  // the step behind the account while `fn` runs, with the XP its answer paid (all put back afterwards)
  // (the log's first craft or finish of an item: its entry)
  const firstOf = new Map();
  for (const e of sim.log.entries) for (const w of e.need.ways || []) if (w.from.of === 'craft' || w.from.of === 'finish') firstOf.set(w.from.item, e);
  const rollsOf = (made, toward, spent) => byTheWay(sim.log.entries, sim.book.owned, made, toward, { counted: id => sim.book.counted(id), readings, spent,
    draw: (id, has) => poolDraw({ log: sim.log, book: { owned: has } }, id, { luck }) });
  // the hits a pool's next new member takes as the account is (one, or more where a hit can land on an owned member)
  const hitsOf = id => {
    const w = (byId.get(id).need.ways || []).find(x => x.pool);
    if (!w) return null;
    if (!(w.open && readings[w.open] === 'any')) return { ['pool:' + w.pool.id]: 1 };
    let total = 0, left = 0;
    for (const e of sim.log.entries) for (const x of e.need.ways || []) if (x.pool && x.pool.id === w.pool.id) { total += x.pool.weight; if (!sim.book.owned.has(e.id)) left += x.pool.weight; }
    return { ['pool:' + w.pool.id]: total / left };
  };
  const dropOf = id => (byId.get(id).need.ways || []).some(w => w.from.of === 'lootRoll') && world.items[id.split('/').at(-1)] ? id.split('/').at(-1) : null;
  const byWay = new Set(); // the entries the steps behind the account won by the way
  // quests: a quest costs no time of its own in a plan (bound/model.js), so it is done by the way as soon as the
  // game lets it begin (its levels, total level, earlier quests, count of quests done and unlocks) and its steps
  // can be had: a mob to kill is one the plans so far beat, a dungeon one they clear or ran, a Fortress wave one
  // their runs reached. Its entry and unlocks are owned, its XP paid at the Alms tiers' bonus of the moment (no
  // other bonus: sim/quests.js), its gold put in the bank. Not handed out: its other items (lamps, chests,
  // materials) and its reroll credits, which a step of a chain is not given either
  const questEntries = new Map(), questUnits = new Set();
  for (const e of sim.log.entries) for (const w of e.need.ways || []) if (w.from.of === 'quest') (questEntries.get(w.from.quest) || questEntries.set(w.from.quest, []).get(w.from.quest)).push(e.id);
  for (const q of world.quests.values()) for (const st of q.steps || []) if (st.type === 'raid') questUnits.add(st.wave !== undefined ? 'reach:' + st.raidId + '/' + st.wave : 'run:' + st.raidId);
  const unitHad = res => ((sim.toward && sim.toward.get('unit:' + res)) || 0) >= 1 - 1e-9;
  const questReady = (q, got) => {
    const gates = unitGates(world, { of: 'quest', quest: q.id }), done = d.quests.completed;
    for (const [skill, n] of Object.entries(gates.levels)) if (!skills[skill] || skills[skill].level < n) return false;
    if (gates.totalLevel && Object.values(skills).reduce((t, x) => t + x.level, 0) < gates.totalLevel) return false;
    if ((gates.quests || []).some(id => !done.includes(id)) || (gates.questCount && done.length < gates.questCount)) return false;
    if (gates.unlocks && G.unmetQuestUnlockRequirements(q, d.unlocks, d.itemsData).length) return false;
    return (q.steps || []).every(st => st.type === 'visit' || (st.type === 'kill' ? !!got.mobs[st.mobId]
      : st.type === 'raid' && (st.wave !== undefined ? unitHad('reach:' + st.raidId + '/' + st.wave) : !!got.raids[st.raidId] || unitHad('run:' + st.raidId))));
  };
  const behind = (step, xp, fn, tasks = {}, took = {}, crafted = [], made = {}, record = null, got = { mobs: {}, raids: {} }) => {
    const was = Object.fromEntries(Object.keys(skills).map(skill => [skill, { ...skills[skill] }]));
    // the bank: what the step's answer took from it is gone, and a mob's drop won is in it (one of the item)
    const bank = new Map();
    const move = (item, n) => { if (!bank.has(item)) bank.set(item, sim.items.get(item)); const now = Math.max(0, (sim.items.get(item) || 0) + n); if (now > 0) sim.items.set(item, now); else sim.items.delete(item); };
    for (const [item, n] of Object.entries(took)) move(item, -n);
    const pools = sim.skillCredits, held = pools ? { shared: pools.shared, own: { ...pools.own } } : null;
    let spent = {}; // (the hit of a pool that paid for the step's own member)
    // what the step wins beside itself: the log's first craft of what it crafted or finished, what its answer rolled
    // by the way (byway.js), and the entries at a level its XP reaches. Owned while `fn` runs, a drop in the bank
    // and, where it is gear that suits the loadout better than what its slot wears, put on (gear.js suits)
    const has = id => sim.book.owned.has(id), all = [], questsDone = new Set(), questXp = {};
    // `ids` owned while the rest runs; then, as the account is with them, the quests that can be done now and the
    // entries at a level its XP reaches, which are owned in their turn (a quest's XP and unlocks can open the next)
    const settle = ids => {
      const inner = () => {
        const more = [], ready = planDefaults.quests ? [...world.quests.values()].filter(q => !d.quests.completed.includes(q.id) && !questsDone.has(q.id) && questReady(q, got)) : [];
        if (ready.length) {
          const bonus = questXpBonus(G, skills.alms ? skills.alms.level : 1);
          let levels = 0;
          for (const q of ready) {
            questsDone.add(q.id);
            for (const [skill, base] of Object.entries(q.rewards.xp || {})) {
              const sk = skills[skill], from = sk.level, amount = base * (1 + bonus);
              sk.xp = Math.min(G.XP_HARD_CAP, sk.xp + amount); sk.level = levelAt(skill, sk.xp, sk.level); levels += sk.level - from;
              questXp[skill] = (questXp[skill] || 0) + amount;
            }
            for (const r of q.rewards.items || []) if (r.itemId === 'gold') move('gold', r.quantity);
            const mine = (questEntries.get(q.id) || []).filter(id => !has(id) && !more.includes(id));
            if (!mine.includes('quests/' + q.id)) throw new Error('chain: quest ' + q.id + ' has no entry of its own to be done by');
            more.push(...mine);
          }
          if (pools) pools.shared += levels * (G.TOTAL_CREDIT_PER_LEVEL_UP || 0);
        }
        const reached = a => (a.xp !== undefined ? skills[a.skill].xp + 1e-6 >= a.xp : skills[a.skill].level >= a.level);
        for (const e of sim.log.entries) if (e.need.at && !has(e.id) && e.need.at.every(reached)) more.push(e.id);
        if (more.length) return settle(more);
        if (record && all.length) record.won = all;
        if (record && questsDone.size) { record.quests = [...questsDone]; record.questXp = questXp; }
        return fn();
      };
      for (const id of ids) { sim.book.owned.add(id); byWay.add(id); all.push(id); }
      try { return ids.length ? withOwned(d, ids.map(id => byId.get(id)), G.SHARD_SETS, inner) : inner(); }
      finally { for (const id of ids) { sim.book.owned.delete(id); byWay.delete(id); } }
    };
    const own = () => {
      const firsts = crafted.map(item => firstOf.get(item)).filter(e => e && !has(e.id)).map(e => e.id);
      for (const id of firsts) sim.book.owned.add(id); // (owned before the rolls are counted: no roll wins them again)
      const before = sim.toward, rolls = rollsOf(made, before || new Map(), spent);
      for (const id of firsts) sim.book.owned.delete(id);
      // (the runs and waves a quest's steps ask for, as the chain's answers made them)
      for (const res of questUnits) { const n = (made[res] || 0) + ((before && before.get('unit:' + res)) || 0); if (n > 0) rolls.toward.set('unit:' + res, n); }
      const worn = d.equipmentLoadouts;
      sim.toward = rolls.toward;
      try {
        for (const id of rolls.won) {
          const item = dropOf(id);
          if (!item) continue;
          move(item, 1);
          if (suits(d, G, sim.loadout, item)) { if (d.equipmentLoadouts === worn) d.equipmentLoadouts = structuredClone(worn); wear(d, G, () => 1, sim.loadout, item, readings); }
        }
        return settle([...firsts, ...rolls.won]);
      } finally {
        d.equipmentLoadouts = worn;
        if (before === undefined) delete sim.toward; else sim.toward = before;
      }
    };
    const gained = () => {
      let levels = 0;
      for (const [skill, amount] of Object.entries(xp)) { const s = skills[skill], from = s.level; s.xp = Math.min(G.XP_HARD_CAP, s.xp + amount); s.level = levelAt(skill, s.xp, s.level); levels += s.level - from; }
      // the lever credits the step brings (sim/levers.js): the shared pool's by the level, a skill's own by its finished tasks
      if (pools) {
        pools.shared += levels * (G.TOTAL_CREDIT_PER_LEVEL_UP || 0);
        for (const [skill, n] of Object.entries(tasks)) if (skill in pools.own) pools.own[skill] += n * (G.INDIVIDUAL_CREDIT_PER_TASK_COMPLETE || 0);
      }
      return own();
    };
    try {
      // (an entry the steps before won by the way is behind the account already)
      if ((kind(step) === 'entry' || kind(step) === 'pool') && !sim.book.owned.has(kind(step) === 'pool' ? step.got : step)) {
        const id = kind(step) === 'pool' ? step.got : step;
        spent = hitsOf(id) || {};
        sim.book.owned.add(id);
        // (a mob's drop that is gear and suits the loadout better than what its slot wears is put on: gear.js suits)
        const item = dropOf(id), worn = d.equipmentLoadouts;
        if (item) move(item, 1);
        try {
          if (item && suits(d, G, sim.loadout, item)) { d.equipmentLoadouts = structuredClone(worn); wear(d, G, () => 1, sim.loadout, item, readings); }
          return withOwned(d, byId.get(id), G.SHARD_SETS, gained);
        } finally { sim.book.owned.delete(id); d.equipmentLoadouts = worn; }
      }
      if (kind(step) === 'talent') {
        const trees = d.raidTrees;
        try { allocateTalent(game.modules.RaidTreeEffects, d, skills[step.tree] ? skills[step.tree].level : 1, step.tree, step.talent); return gained(); } finally { d.raidTrees = trees; }
      }
      if (kind(step) === 'drink') {
        // (the potion is in effect in its queue from here on, and the plans price its charges: plan.js drinkAlways)
        const drinks = sim.drinks, potions = d.activePotions, use = d.combatPotionUse, needed = sim.drinksNeeded;
        try { drinkAlways(game, sim, step.drink, { raidsOnly: !!step.raidsOnly, needed: !!step.needed }); return gained(); }
        finally { if (drinks === undefined) delete sim.drinks; else sim.drinks = drinks; d.activePotions = potions; if (use === undefined) delete d.combatPotionUse; else d.combatPotionUse = use; if (needed === undefined) delete sim.drinksNeeded; else sim.drinksNeeded = needed; if (sim.touch) sim.touch(); }
      }
      if (kind(step) === 'craft' || kind(step) === 'wear') {
        const worn = d.equipmentLoadouts;
        try { d.equipmentLoadouts = structuredClone(worn); for (const item of kind(step) === 'wear' ? [step.wear] : craftsOf(step)) wear(d, G, () => 1, onOf(step), item, readings); return gained(); } finally { d.equipmentLoadouts = worn; }
      }
      return gained();
    } finally {
      for (const [skill, s] of Object.entries(was)) Object.assign(skills[skill], s);
      if (pools) { pools.shared = held.shared; pools.own = held.own; }
      for (const [item, n] of bank) if (n === undefined) sim.items.delete(item); else sim.items.set(item, n);
    }
  };
  // (`got`: what the account has had as its own so far, plan.js planInput's `had`: what was given and what the plans of the steps before beat and cleared)
  // (`memo`: Map(the steps so far → what the last of them costs), for chains planned from the same account that
  // begin alike: the same steps behind the same account cost the same)
  const go = (i, got, key = '') => {
    let step, taken, full, at;
    for (;;) {
      step = Array.isArray(steps) ? steps[i] : steps(i, out, got);
      if (step === undefined || step === null) {
        if (!wanted) return;
        const solved = (credits, nodes = null) => { const { rates, input } = planInput(game, data, sim, { readings, inputs: true, reach, had: got, credits, nodes }), model = boundModel(input), r = solveEconomy(model, { active: planRows(game), warm: planWarm(game) });
          far = farHours(model.columns, r.x, rates).hours; return { model, r }; };
        const first = solved(null);
        rest = first.r.hours;
        // (`grown`: again with the lever credits the rest's own tasks earn, at the middle of their growth: plan.js grownCredits)
        if (grown) { today = rest; rest = solved(grownCredits(game, first.model.columns, first.r.x), planDefaults.nodes ? { tasks: tasksByKey(first.model.columns, first.r.x), worth: taskWorths(first.model.columns, worth(first.model, first.r.rowPrices)) } : null).r.hours; }
        return;
      }
      // (a pool's step: the member luck gives the account as it now is)
      taken = kind(step) === 'pool' && !step.got ? { ...step, got: poolDraw(sim, step.pool, { luck }) } : step;
      // (`probe`: a level step is taken as reached, at no hours and without its plan: chainCan)
      // (`refused`: a step of a function that cannot be had is told, and the function is asked again for this place)
      at = key + '|' + JSON.stringify(taken);
      if (memo && memo.has(at)) { full = memo.get(at); break; }
      // (an entry the steps before it won by the way: a step of no hours)
      if (kind(taken) === 'entry' && byWay.has(taken)) { full = { hours: 0, xp: {}, tasks: {} }; break; }
      try {
        // (`settle` (i, step, make): whoever plans the chain may take the step's answer from elsewhere than `make`: build.js, a crew)
        // (`later`: what the step's answers of the same hours are chosen by, the worth of what they make to the plan of
        // the account as it is before the step: laterOf. Found once for the chains that begin alike, `memo`)
        const lp = !['talent', 'wear'].includes(kind(taken)) && !(probe && kind(taken) === 'level');
        // (kept beside the steps' costs, on the memo itself: `memo.later`, by the steps before)
        const laters = memo ? memo.later || (memo.later = new Map()) : null;
        const later = !lp ? null : laters && laters.has(key) ? laters.get(key) : laterOf(game, data, sim, { readings, reach, had: got });
        if (lp && laters) laters.set(key, later);
        const make = () => (probe && kind(taken) === 'level' ? { hours: 0, xp: { [taken.skill]: Math.max(0, data.xpTable[taken.level] - skills[taken.skill].xp) }, tasks: {} } : stepPlan(game, data, sim, taken, { readings, had: got, later }));
        full = settle ? settle(i, taken, make) : make();
        if (memo && !(probe && kind(taken) === 'level')) memo.set(at, { hours: full.hours, xp: full.xp, tasks: full.tasks, took: full.took, crafted: full.crafted, made: full.made, rates: full.rates ? { mobs: full.rates.mobs, raids: full.rates.raids, chaosSole: full.rates.chaosSole } : null });
        break;
      } catch (e) { if (e.fault || !refused || Array.isArray(steps)) throw e; refused(i, step, e); }
    }
    const cost = { hours: full.hours, xp: full.xp, tasks: full.tasks, ...(full.took && Object.keys(full.took).length ? { took: full.took } : {}) }, r = full.rates;
    const next = r ? { mobs: { ...got.mobs, ...r.mobs }, raids: { ...got.raids, ...r.raids }, bands: [...new Set([...got.bands, ...(r.chaosSole || [])])] } : got;
    const record = { step, ...(taken !== step ? { got: taken.got } : {}), ...cost };
    out.push(record);
    behind(taken, cost.xp, () => go(i + 1, next, at), cost.tasks, cost.took, full.crafted, full.made, record, next);
  };
  // (before the first step: what the account can have at once, as behind a step: the quests it can do now)
  const begun = {}, got0 = had || { mobs: {}, raids: {}, bands: [] };
  behind({ skill: null, level: 0 }, {}, () => go(0, got0), {}, {}, [], {}, begun, got0);
  return { hours: out.reduce((t, s) => t + s.hours, 0) + rest, steps: out, rest, ...(begun.won ? { begun } : {}), ...(far !== undefined ? { restFar: far } : {}), ...(today !== undefined ? { restToday: today } : {}) };
}

/**
 * What a thing done is worth later, for a step's choice among its answers of the same hours (stepPlan's `later`):
 * column → the hours by which what it makes and uses, once more, lowers the plan of the account of `sim` as it is
 * (economy.js worth, at that plan's prices; what that plan does not count is worth nothing). The prices are a
 * first measure, at the account's rates of now, and are used only among answers as cheap as each other. Null where
 * the account has no plan.
 */
export function laterOf(game, data, sim, { readings = PLAN, reach = null, had = null } = {}) {
  return orElse(() => {
    const { input } = planInput(game, data, sim, { readings, inputs: true, reach, had });
    const model = boundModel(input), r = solveEconomy(model, { active: planRows(game), warm: planWarm(game) });
    if (r.status !== 'optimal') return null;
    const w = worth(model, r.rowPrices), part = o => Object.fromEntries(Object.entries(o || {}).filter(([res]) => model.resources[res]));
    return c => w({ makes: part(c.makes), uses: part(c.uses) });
  }, () => null);
}

/**
 * Whether a chain of steps can be had at all, found quickly: its level steps are taken as reached without their
 * plans (and without the XP their answers pay to other skills), every other step is tried as the account then is.
 * False where chainPlan would throw at such a step; a level step that cannot be had is not seen here. For a
 * builder that looks again and again at candidates behind long gates of levels (build.js).
 */
export function chainCan(game, data, sim, steps, { readings = PLAN, luck = 1, had = null, memo = null } = {}) {
  return orElse(() => { chainPlan(game, data, sim, steps, { readings, luck, had, rest: false, probe: true, memo }); return true; }, () => false);
}

/**
 * One step alone for the account of `sim` as it is: { hours (the least that win it at its own rates, with only
 * what it has reached), xp: { skill: XP the answer pays } }. Throws where the step cannot be had as the account is.
 */
export function stepCost(game, data, sim, step, opts = {}) {
  const { hours, xp, tasks, took } = stepPlan(game, data, sim, step, opts);
  return { hours, xp, tasks, ...(took && Object.keys(took).length ? { took } : {}) };
}

/**
 * stepCost's answer in full, for whoever plays the step: { hours, xp, made ({ resource: what the answer makes of the
 * units entries are won by, with the XP as the step pays it }: for byway.js), model (the step's programme: bound/model.js),
 * rates (plan.js currentRates), x (Map column id → amount), worth({ makes, uses }) (the hours of the step that so
 * much, made or used now, is worth at the answer's prices), whole (the hours in `hours` beyond the answer's: the
 * rest of the walk to the next whole number of tasks) }; model, rates, x and worth are null for a talent.
 * `spent` false (whoever plays the step now): with the rows, the reroll credits and the Lucky slots the account has
 * at hand, which a step of a chain is not given (it would have them anew at every step). `credit`: the hours a
 * reroll credit is worth later (the plan of the rest's price), counted as time of every reroll, so that the step
 * rerolls only where that pays; `hours` then holds those hours too. `later` (laterOf): a step has often several
 * answers of the same hours that pay other XP by the way; with it the answer is the one of them worth most to the
 * rest (Steven, 12 December 2026: "take the tied answer worth most to the rest"). Without it, whichever the solver
 * stands on.
 */
export function stepPlan(game, data, sim, step, { readings = PLAN, luck = 1, spent = true, credit = 0, had = null, later = null } = {}) {
  const d = sim.d, skills = sim.account.skills, world = sim.log.world;
  const kind = kindOf, name = nameOf, onOf = step => loadoutOf(game, sim, step);
  {
    // a pool's step is costed as the entry of the member it gives (`got`, or luck's), asked for as the next new member
    const pooled = kind(step) === 'pool', label = name(step);
    if (pooled) {
      const got = step.got || poolDraw(sim, step.pool, { luck });
      if (!got) throw new Error('chain: ' + label + ' has nothing left to give');
      step = got;
    }
    const k = kind(step);
    // a talent point is spent at once: no hours, but the game's own check must let the node through as the account is
    if (k === 'talent') {
      const level = skills[step.tree] ? skills[step.tree].level : 1, held = (d.raidTrees && d.raidTrees[step.tree] && d.raidTrees[step.tree].allocated) || [];
      const check = game.modules.RaidTreeEffects.validateAllocate(step.tree, step.talent, held, level);
      if (!check.ok) throw new Error('chain: ' + label + ' cannot be allocated when its step comes (' + check.reason + ')');
      return { hours: 0, whole: 0, xp: {}, tasks: {}, made: {}, model: null, rates: null, x: null, worth: null };
    }
    // gear put on: no hours, but the account must own it by now (an entry that gives the item, or the item held)
    if (k === 'wear') {
      const item = d.itemsData && d.itemsData[step.wear], loadout = (d.equipmentLoadouts || {})[onOf(step)] || {};
      if (!item || !game.G.EQUIPMENT_SLOTS.includes(item.slot)) throw new Error('chain: ' + label + ': no gear');
      if (!(sim.items.get(step.wear) > 0) && !sim.log.entries.some(e => e.id.endsWith('/' + step.wear) && sim.book.owned.has(e.id))) throw new Error('chain: ' + label + ': not owned when its step comes');
      if (loadout[item.slot] === step.wear) throw new Error('chain: ' + label + ': worn already');
      const worn = d.equipmentLoadouts;
      try { d.equipmentLoadouts = structuredClone(worn); wear(d, game.G, () => 1, onOf(step), step.wear, readings); }
      catch (e) { throw new Error('chain: ' + label + ': ' + e.message.replace(/^gear: /, '')); } finally { d.equipmentLoadouts = worn; }
      return { hours: 0, whole: 0, xp: {}, tasks: {}, made: {}, model: null, rates: null, x: null, worth: null };
    }
    if (k === 'level') {
      if (!skills[step.skill] || !(data.xpTable[step.level] >= 0)) throw new Error('chain: no level ' + name(step));
      if (step.level <= skills[step.skill].level) throw new Error('chain: ' + name(step) + ' is reached already');
    } else if (k === 'drink') {
      const p = potionOf(game.G, step.drink);
      if (!p || p.field !== 'attacksRemaining') throw new Error('chain: ' + label + ': no combat potion');
      if ((sim.drinks || {})[p.queue] === step.drink && !!step.needed === !!sim.drinksNeeded && !!(step.raidsOnly || step.needed) === !!(d.combatPotionUse && d.combatPotionUse.combat === false)) throw new Error('chain: ' + label + ': drunk already');
      try { finishing(world, d, () => Infinity, step.drink); } catch (e) { throw new Error('chain: ' + e.message.replace(/^finish: /, '') + ' when its step comes'); }
    } else if (k === 'craft') {
      for (const item of craftsOf(step)) {
        if (!world.recipes[item]) throw new Error('chain: no recipe makes ' + item);
        // (what is made is worn behind the step: a weapon that does not go on the loadout named cannot be had so)
        const it = d.itemsData && d.itemsData[item];
        if (it && game.G.EQUIPMENT_SLOTS.includes(it.slot) && !game.G.canEquipOnLoadout(it, onOf(step))) throw new Error('chain: ' + item + ' does not go on ' + onOf(step));
        try { crafting(world, d, () => Infinity, item, { readings }); } catch (e) { throw new Error('chain: ' + e.message.replace(/^craft: /, '') + ' when its step comes'); }
      }
    } else {
      if (!sim.log.entries.some(e => e.id === step)) throw new Error('chain: no entry ' + step);
      if (sim.book.owned.has(step)) throw new Error('chain: ' + step + ' is owned already');
    }
    // the step alone, as the account is now: only what it has reached, and no other need
    // (a quest's reward: with the levels its quest asks, which are needs of the model; the quest's steps cost no time in it)
    // (a potion to drink: the first of it is made now, as a recipe is)
    const made = k === 'craft' ? craftsOf(step) : k === 'drink' ? [step.drink] : [];
    const quests = k === 'entry' ? (sim.log.entries.find(e => e.id === step).need.ways || []).filter(w => w.from.of === 'quest').map(w => w.from.quest) : [];
    const { input, rates } = planInput(game, data, sim, { readings, inputs: true, now: true, only: k === 'entry' ? [step] : [], crafts: made, quests, next: pooled, fortress: k === 'level' && step.skill === 'fortify', spent, had });
    const model = boundModel(input);
    // (a reroll credit at its price: the hours it is worth later are added to a reroll's time)
    if (credit > 0) for (const c of model.columns) if (c.id.startsWith('reroll:')) c.hours += ((c.uses || {})['credit:reroll'] || 0) * credit;
    const needs = k === 'entry' ? model.needs
      : k === 'level' ? [{ id: 'level:' + step.skill + ':' + step.level, terms: [['xp:' + step.skill, 1]], atLeast: data.xpTable[step.level] }]
        : made.map(item => ({ id: 'craft:' + item, terms: [['crafted:' + item, 1]], atLeast: 1 }));
    let r;
    const economy = { resources: model.resources, columns: model.columns, needs };
    // (the rows left out at first are this solve's own, not the ones other plans came to need: a step's answer is often
    // one of several of the same hours that pay other XP by the way, and which one the solver stands on at the end is
    // then not a matter of what was solved before it. Measured 2026-12-12: with the rows kept from solve to solve a
    // crew's build and the build alone took the same steps at the same hours and differed by 72 hours in the rest)
    // (`later`: of the answers of the same hours, the one worth most to the rest: economy.js `tie`)
    try { r = solveEconomy(economy, { active: new Set(), tie: later }); }
    catch (e) { throw faulted(new Error('chain: ' + label + ' cannot be had as the account is when its step comes (' + e.message + ')'), e); }
    if (r.status !== 'optimal' || (r.omitted && r.omitted.length)) throw new Error('chain: ' + label + ' cannot be had as the account is when its step comes');
    const columns = new Map(model.columns.map(c => [c.id, c])), xp = {};
    for (const [id, n] of r.x) for (const skill of Object.keys(skills)) { const made = (columns.get(id).makes || {})['xp:' + skill]; if (made) xp[skill] = (xp[skill] || 0) + n * made; }
    // damage the answer left unpaid: through the `train:` column of the skill the XP toggle is on (plan.js lists accuracy first)
    const trains = model.columns.filter(c => c.id.startsWith('train:')), train = trains[sim.train === 'acc' ? 0 : 1];
    if (train) {
      const [damage] = Object.keys(train.uses);
      let left = 0;
      for (const [id, n] of r.x) { const c = columns.get(id); left += n * (((c.makes || {})[damage] || 0) - ((c.uses || {})[damage] || 0)); }
      if (left > 0) for (const skill of Object.keys(skills)) { const made = train.makes['xp:' + skill]; if (made) xp[skill] = (xp[skill] || 0) + left * made; }
    }
    // whole tasks: the answer plays parts of tasks (ten ore of a task of sixty) and its columns carry that part of
    // the walk; play walks to a task whole. So the tasks of the answer, all its activities and mobs together, are
    // walked to for the next whole number of tasks, the rest at the mean walk of the answer's tasks, and those
    // seconds pay their Vigor XP (the rest of such a task's actions is work done early, not counted here)
    let tasks = 0, walked = 0;
    const done = {}; // the tasks of the answer by skill (a fight's: Slay), for the lever credits they bring
    for (const [id, n] of r.x) {
      const c = columns.get(id);
      if (c.walk && c.task && n > 1e-9) { tasks += n * c.task.per; walked += n * c.walk.seconds; }
      const m = c.task && n > 1e-9 && /^(?:(?:do|lucky|scrap|small|write):([^/]+)\/|(lucky)?kill:|small:mob:)/.exec(id);
      if (m) { const skill = m[1] || 'slay'; done[skill] = (done[skill] || 0) + n * c.task.per; }
    }
    const whole = tasks > 1e-6 ? (Math.ceil(tasks - 1e-9) - tasks) * walked / tasks : 0; // (the solver's tie-breaking pushes are no task)
    if (whole > 0 && rates.walkXp) xp.vigor = (xp.vigor || 0) + whole * rates.walkXp;
    for (const skill of Object.keys(xp)) if (!(xp[skill] > 1e-6)) delete xp[skill]; // the solver's tie-breaking pushes are no XP
    // what the answer takes from the bank: of each thing at hand, what its columns use beyond what they make
    const took = {};
    for (const [res, { free }] of Object.entries(model.resources)) {
      if (!(free > 0) || !res.startsWith('item:')) continue;
      let net = 0;
      for (const [id, n] of r.x) { const c = columns.get(id); net += n * (((c.uses || {})[res] || 0) - ((c.makes || {})[res] || 0)); }
      if (net > 1e-6) took[res.slice(5)] = Math.min(free, Math.ceil(net - 1e-6)); // (whole things: a part of one taken is the thing gone)
    }
    // (and the gold: what the answer gives away or pays beyond what it makes)
    if (model.resources.gold && model.resources.gold.free > 0) {
      let net = 0;
      for (const [id, n] of r.x) { const c = columns.get(id); net += n * (((c.uses || {}).gold || 0) - ((c.makes || {}).gold || 0)); }
      if (net > 1e-6) took.gold = Math.min(model.resources.gold.free, net);
    }
    // a level's step leaves the account at that level at least (the XP at hand counted toward it)
    if (k === 'level') xp[step.skill] = Math.max(xp[step.skill] || 0, data.xpTable[step.level] - skills[step.skill].xp);
    // what the answer crafts or finishes at least once: the log's first craft of each is had with the step
    const crafted = [];
    for (const [id, n] of r.x) if (id.startsWith('craft:') && n >= 1 - 1e-6) crafted.push(id.slice(6));
    // what the answer rolls by the way (byway.js): the units it makes that entries are won by, and the XP it pays
    const rolls = {};
    for (const [id, n] of r.x) if (n > 1e-9) for (const [res, v] of Object.entries(columns.get(id).makes || {})) if (ROLLED.test(res)) rolls[res] = (rolls[res] || 0) + n * v;
    {
      let more = 0;
      for (const skill of Object.keys(skills)) { more += (xp[skill] || 0) - (rolls['xp:' + skill] || 0); if (xp[skill]) rolls['xp:' + skill] = xp[skill]; else delete rolls['xp:' + skill]; }
      if (rolls['xp:any'] !== undefined) rolls['xp:any'] = Math.max(0, rolls['xp:any'] + more);
    }
    return { hours: r.hours + whole / 3600, whole: whole / 3600, xp, tasks: done, took, crafted, made: rolls, model: economy, rates, x: r.x, worth: worth(economy, r.rowPrices) };
  }
}
