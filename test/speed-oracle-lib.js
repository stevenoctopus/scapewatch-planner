// Task S1 (Ruling AQ): the oracle of the speed pass. Everything here is worked out twice, once by the parent commit
// (663cc9a, before the speed pass; scripts/gen-speed-golden.mjs writes test/speed-golden.json from it) and once by the
// code under test (test/sim-speed-oracle.test.js), by the same functions below on whichever modules they are given:
//  - fights: combat.fight / fightOptions over a grid of players, loadouts and options (hashed: bit for bit);
//  - rates: trackRates and fightTracks over a seeded walk of simulation-like states on the stand-in account with
//    mixed loadouts (hashed: bit for bit), and the skilling model's own functions at every 10th of them;
//  - runs: a digest of whole simulate runs (finish, steps, and the time of every level, goal, cape and log entry) on
//    the realistic fixture and the stand-in (compared to 1e-9 relative).
// Not a test file itself.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { standInAccount, SK } from './standin-account.js';

const R = f => JSON.parse(readFileSync(new URL(f, import.meta.url)));
const num = (k, v) => (typeof v === 'number' && !Number.isFinite(v) ? String(v) : v);
export const hash = x => createHash('sha256').update(JSON.stringify(x, num)).digest('hex').slice(0, 20);
const lcg = seed => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x80000000; };

// A fight's attacksPerKill, spiritChargesPerKill and potions (the potions in effect: combat potions' charges, spirit
// potions) came after the golden: left out of the comparison (every number the parent had is still compared).
const POTION_FIELDS = new Set(['attacksPerKill', 'mobAttacksPerKill', 'spiritChargesPerKill', 'potions']);
const noPotionFields = x => JSON.parse(JSON.stringify(x, (k, v) => (POTION_FIELDS.has(k) ? undefined : num(k, v))));
/** combat.fight and fightOptions over a grid: [{ name, hash }], and one fight in full as a readable sample. */
export function fightGrid(M) {
  const fx = R('./fixture-combat.json');
  const items = { ...fx.items,
    test_club: { slot: 'mainhand', crushAttack: 12, meleeStrength: 10, attackSpeed: 3, attackStyle: 'crush' },
    test_bow: { slot: 'mainhand', rangeAttack: 12, rangeStrength: 8, attackSpeed: 3, attackStyle: 'range' }, test_arrow: { slot: 'ammo', ammoType: 'arrow', rangeStrength: 1 },
    strike_tool: { unlockType: 'tool', unlockSkill: 'strike', tier: 1 }, surge_ctool: { unlockType: 'tool', unlockSkill: 'surge', ctool: true },
    lantern: { unlockType: 'tool', unlockSkill: 'all_skills', tier: 1 }, slay_tool: { unlockType: 'tool', unlockSkill: 'slay', tier: 0 },
    glyph_t1: { tier: 1 }, tablet_t0: { tier: 0 }, medallion_t2: { unlockType: 'medallion', tier: 2 }, mystic_potion_t0: { tier: 0 }, shell_potion_t0: { tier: 0 } };
  const raidTrees = { delve: { nodes: [{ id: 'd1', effect: 'effLevel', skill: 'surge', value: 2 }, { id: 'd2', effect: 'critChancePct', value: 1.5 }, { id: 'd3', effect: 'combatXpPct', value: 3 }, { id: 'd4', effect: 'maxHit', value: 1 }] }, fortify: { nodes: [{ id: 'f1', effect: 'globalXpPct', value: 2 }] } };
  const skilling = M.createSkillingModel({ items, raidTrees, nodesById: {} });
  const combat = M.createCombatModel({ items, mobTypes: fx.mobTypes, encounters: fx.encounters, skilling });
  const { ammo, mainhand, ...armour } = fx.player.equipmentLoadouts.magic_1;
  const base = { ...fx.player, equipmentLoadouts: { ...fx.player.equipmentLoadouts, melee_1: { ...armour, mainhand: 'test_club' }, range_1: { ...armour, mainhand: 'test_bow', ammo: 'test_arrow' }, magic_2: { mainhand, ammo } },
    bank: [...fx.player.bank, { itemId: 'test_arrow', qty: 30 }] };
  const lv = (o) => ({ ...base.skills, ...Object.fromEntries(Object.entries(o).map(([s, l]) => [s, { level: l }])) });
  const players = {
    base,
    strong: { ...base, skills: lv({ focus: 60, surge: 55, life: 70, dodge: 40, defend: 45, vigor: 30, strike: 50, heft: 50, sight: 40, draw: 42, alms: 95, luck: 80 }) },
    spirit: { ...base, maxSpirit: 20, skills: lv({ focus: 30, surge: 30, life: 40, dodge: 30, defend: 30 }) },
    spiritLow: { ...base, maxSpirit: 4, unlocks: { ...base.unlocks, conduits: { c1: true } }, skills: lv({ focus: 20, surge: 20, life: 30 }) },
    noSpirit: { ...base, spiritPoints: 0 },
    owned: { ...base, raidTrees: { delve: { allocated: ['d1', 'd2', 'd3', 'd4'] }, fortify: { allocated: ['f1'] } },
      pets: { ...base.pets, surge: { normal: 1, shiny: 1 }, allSkills: { normal: 1, shiny: 0 }, spirit: { normal: 1, shiny: 0 }, delve: { normal: 1, shiny: 0 } },
      capes: { ...base.capes, focus: { skillCape: true, trimmedCape: true }, maxCape: true, life: { skillCape: true }, slay: { skillCape: true } },
      unlocks: { ...base.unlocks, tools: { strike_tool: true, surge_ctool: true, lantern: true, slay_tool: true }, glyphs: { glyph_t1: true }, tablets: { tablet_t0: true }, medallions: { medallion_t2: true },
        ancientShards: { ancient_shard_1: true, ancient_slate: true }, chaosShards: { chaos_slate: true }, globes: { globe_of_skills_t1: true }, spices: { s1: true }, hotsauces: { h1: true, h2: true }, corruptions: { idol_a: true }, conduits: { c1: true, c2: true },
        relics: { telescope_t0: true, shiny_telescope_t3: true }, banners: { banner_t1: true }, beacons: { beacon_haste_t1: true } },
      skills: lv({ focus: 45, surge: 45, life: 50, dodge: 35, defend: 35, alms: 60, luck: 60 }) },
    noPotions: { ...base, combatPotionUse: { combat: false } },
    full: { ...base, collectionsCount: base.collectionsTotal },
    none: { ...base, collectionsCount: 0 },
    noFood: { ...base, bank: base.bank.filter(b => b.itemId === 'dim_missile') },
  };
  const out = [];
  let sample = null;
  for (const [name, p] of Object.entries(players)) {
    const res = [];
    for (const id of ['feeble_acid_slime', 'feeble_golem']) {
      res.push(combat.fight(p, id), combat.fightOptions(p, id), combat.fightOptions(p, id, s => (s === 'slay' ? 2 : s === 'life' ? 0.5 : 1)), combat.respawnTime(p), combat.respawnTime(p, false));
      for (const loadoutId of ['magic_1', 'magic_2', 'melee_1', 'range_1', 'nope']) for (const xpToggle of ['accuracy', 'strength']) {
        res.push(combat.fight(p, id, { loadoutId, xpToggle }), combat.fight(p, id, { loadoutId, xpToggle, noAmmo: true, onTask: false }), combat.fight(p, id, { loadoutId, xpToggle, usePotions: name !== 'base' }));
      }
    }
    for (const s of ['focus', 'surge', 'strike', 'life', 'vigor', 'dodge']) res.push(combat.combatBonus(p, s));
    res.push(combat.critSources(p));
    for (const s of ['surge', 'life', 'slay', 'spirit', 'fish', 'delve', 'fortify']) res.push(skilling.xpBonus(p, s));
    if (name === 'owned') sample = combat.fight(p, 'feeble_acid_slime', { loadoutId: 'magic_1', xpToggle: 'accuracy' });
    out.push({ name, hash: hash(noPotionFields(res)) });
  }
  return { grid: out, sample: noPotionFields(JSON.parse(JSON.stringify(sample, num))) };
}

const tool = (unlockSkill, extra = {}) => ({ unlockType: 'tool', unlockSkill, tier: 0, ...extra });
const WALK_ITEMS = {
  fish_rod_t0: tool('fish'), fish_lucky: tool('fish', { lucky: true }), cook_pan_t1: tool('cook', { tier: 1 }), vigor_boots_t2: tool('vigor', { tier: 2 }),
  plunder_lucky: tool('plunder', { lucky: true, shiny: true }), mine_ctool: tool('mine', { ctool: true }), lantern_t1: tool('all_skills', { tier: 1 }),
  lucky_charm_t1: tool('luck'), enchanted_lantern_lucky: tool('all_skills', { lucky: true }), focus_wand_t1: tool('focus', { tier: 1 }), surge_ctool: tool('surge', { ctool: true }),
  life_tool_t0: tool('life'), slay_tool_t0: tool('slay'), delve_tool_t0: tool('delve'), spirit_tool_t0: tool('spirit'), dodge_tool_t2: tool('dodge', { tier: 2 }), strike_sword_t1: tool('strike', { tier: 1 }),
  medallion_t2: { unlockType: 'medallion', tier: 2 }, compass_a: { unlockType: 'compass' }, banner_t1: { tier: 1 }, ledger_t2: { tier: 2 }, beacon_haste_t1: { tier: 1 }, glyph_t1: { tier: 1 }, tablet_t0: { tier: 0 },
  test_club: { slot: 'mainhand', crushAttack: 12, meleeStrength: 10, attackSpeed: 3, attackStyle: 'crush' }, test_sword: { slot: 'mainhand', slashAttack: 14, meleeStrength: 9, attackSpeed: 3, attackStyle: 'slash' },
  test_bow: { slot: 'mainhand', rangeAttack: 12, rangeStrength: 8, attackSpeed: 3, attackStyle: 'range' }, test_arrow: { slot: 'ammo', ammoType: 'arrow', rangeStrength: 1 },
};
const WALK_OWN = [
  ...Object.keys(WALK_ITEMS).filter(k => WALK_ITEMS[k].unlockType === 'tool').map(k => 'tools:' + k),
  'medallions:medallion_t2', 'compasses:compass_a', 'banners:banner_t1', 'ledgers:ledger_t2', 'beacons:beacon_haste_t1', 'beacons:beacon_sure_t0',
  'glyphs:glyph_t1', 'tablets:tablet_t0', 'relics:telescope_t0', 'relics:shiny_telescope_t3', 'relics:novice_lucky_protractor', 'ancientShards:ancient_shard_1',
  'ancientShards:ancient_slate', 'chaosShards:chaos_slate', 'spices:spice_a', 'hotsauces:hot_a', 'corruptions:idol_a', 'conduits:conduit_a', 'globes:globe_of_skills_t1',
  'coinPurses:c1', 'log:mon03:x', 'log:raid_feeble:x',
  ...['fish', 'cook', 'vigor', 'luck', 'allSkills', 'focus', 'surge', 'spirit', 'life', 'slay', 'delve', 'dodge', 'defend', 'alms', 'strike'].flatMap(s => ['pet:' + s, 'shiny:' + s]),
];
/**
 * The walk's account: the stand-in (24 monsters, mixed magic loadouts) with melee and range loadouts added (some
 * beaten by others), tools, a dungeon gate and Spirit that can run out. { m, p, ctx, xpTable }.
 */
export function walkAccount(M) {
  const A = standInAccount({ monsters: 24, loadouts: 6, mixed: true, createModel: M.createModel });
  Object.assign(A.m.items, WALK_ITEMS);
  const { ammo, mainhand, ...armour } = R('./fixture-combat.json').player.equipmentLoadouts.magic_1;
  const { head, ...noHat } = armour;
  A.p = { ...A.p, maxSpirit: 30,
    equipmentLoadouts: { melee_1: { ...noHat, mainhand: 'test_club' }, ...A.p.equipmentLoadouts, range_1: { ...armour, mainhand: 'test_bow', ammo: 'test_arrow' }, melee_2: { ...armour, mainhand: 'test_club' },
      melee_3: { ...armour, mainhand: 'test_sword' }, range_2: { ...noHat, mainhand: 'test_bow', ammo: 'test_arrow' }, melee_4: { ...armour, mainhand: 'test_club' } },
    bank: [...A.p.bank, { itemId: 'test_arrow', qty: 400 }] };
  A.m.raids.list[0].delveLevelRequired = 12;
  return A;
}
/**
 * The seeded walk: `steps` states, each one change from the last (a level or a few in one skill, an owned key on or
 * off, the log count up, now and then the kill factor), calling visit(st, i) at each. The same states for any M.
 */
export function walk(M, A, steps, visit) {
  const rnd = lcg(4242), pick = a => a[Math.floor(rnd() * a.length)];
  const st = M.initState(A.p, A.m);
  st.logTotal = 2368; st.logCount = 40;
  const skills = Object.keys(A.p.skills), lvXp = l => A.xpTable.xpForLevel[l];
  for (let i = 0; i < steps; i++) {
    const r = rnd();
    if (r < 0.5) {
      const s = r < 0.25 ? pick(['focus', 'surge', 'life', 'dodge', 'defend', 'vigor', 'slay', 'alms', 'luck', 'delve', 'strike', 'heft', 'sight', 'draw']) : pick(skills);
      const v = st.skills[s], L = M.levelFor(v.xp, A.xpTable);
      const xp = rnd() < 0.05 ? pick([50e6, 100e6, 400e6]) : (lvXp(Math.min(120, L + 1 + Math.floor(rnd() * (rnd() < 0.3 ? 12 : 2)))) || v.xp) + Math.floor(rnd() * 50);
      st.skills[s] = { xp: Math.max(v.xp, xp), level: v.level };
    } else if (r < 0.7) { const k = pick(WALK_OWN); st.own[k] = st.own[k] >= 0.5 ? (rnd() < 0.5 ? 0.3 : 0) : pick([0.5, 1, 0.7]); }
    else if (r < 0.97) st.logCount = Math.min(st.logTotal, st.logCount + 1 + Math.floor(rnd() * (rnd() < 0.1 ? 60 : 3)));
    else A.m.combat.setKillFactor(pick([1, 1.1, 0.9]));
    visit(st, i);
  }
  A.m.combat.setKillFactor(1);
}
/** The rates of one state, hashed by part: every track of trackRates (in its order) and the fight track of every monster. */
export function ratesHash(M, A, st, opts) {
  const ctx = { ...A.ctx, unknownGold: undefined };
  const tr = parentShape(M.trackRates(st, A.p, A.m, ctx, opts));
  const ft = noStamp(M.fightTracks(st, A.p, A.m, ctx, A.encounters.map(e => e.taskId), opts));
  return hash([Object.keys(tr), tr, ft, ctx.unknownGold]);
}
// The tracks as the parent commit shaped them: Task FA (first-action log entries) added src.successActionsPerHour to
// every skilling track (the parent had it on Discover's only) and alternate activity tracks (src.alt; the stand-in's
// items have no first-action entries, so it has none). Every other field is compared as it was.
// src.stamp (the Lucky Stamp's per-task gain, taskQueue dailyCols) came after the golden: left out of the hash
function noStamp(tr) {
  const out = {};
  for (const [id, t] of Object.entries(tr)) {
    if (t && t.src && 'stamp' in t.src) { const { stamp, ...src } = t.src; void stamp; out[id] = { ...t, src }; } else out[id] = t;
  }
  return out;
}
function parentShape(tr0) {
  const out = {}, tr = noStamp(tr0);
  for (const [id, t] of Object.entries(tr)) {
    if (t.src && t.src.alt) continue;
    if (t.src && t.src.kind === 'skill' && t.src.skill !== 'discover' && 'successActionsPerHour' in t.src) {
      const { successActionsPerHour, ...src } = t.src;
      void successActionsPerHour;
      out[id] = { ...t, src };
    } else out[id] = t;
  }
  return out;
}
export const WALK_STEPS = 400;
export function ratesWalk(M) {
  const A = walkAccount(M), out = [];
  walk(M, A, WALK_STEPS, st => out.push(ratesHash(M, A, st, { nocache: true })));
  return out;
}

/** The skilling model's own functions (every skilling skill, several level requirements) at every 10th walk state, hashed. */
export function skillGrid(M) {
  const A = walkAccount(M), S = A.m.skilling, out = [];
  walk(M, A, WALK_STEPS, (st, i) => {
    if (i % 10) return;
    const p = M.toPlayer(st, A.p), res = [];
    for (const s of SK) {
      res.push(S.xpBonus(p, s), S.doubleOrSave(p, s));
      for (const req of [1, 10, 40, 90]) {
        const task = { skill: s, activityId: s + '0', quantity: 40, type: 'processing' }, o = { req, successXP: 37 };
        res.push(S.durationFor(p, s, req), S.successChance(p, s, req), S.doubleOrSave(p, s, req), S.taskRates(p, task, o), S.taskRates(p, { ...task, lucky: true, progress: 7 }, o), S.taskRates(p, task, { ...o, haveInputs: 13 }),
          S.activityRate(p, s, { level: req, successXP: 37 }));
      }
    }
    out.push(hash(res));
  });
  return out;
}

/** The whole-run cases: name -> () => [m, p, policy, ctx]. */
export function runCases(M, realisticAccount) {
  const cat = R('../docs/collection-log/collection-log-catalog.json');
  const items = {};
  for (const e of cat.entries) {
    const s = e.section, id = e.item_id;
    if (/^chest_t\d+$/.test(s)) items[id] = /^coin_purse/.test(id) ? { unlockType: 'coin_purse' } : /^looters_sack/.test(id) ? { unlockType: 'looters_sack' } : /^enchanted_compass/.test(id) ? { unlockType: 'compass' } : {};
    else if (s === 'chest_d1' || s === 'chest_d2') items[id] = { unlockType: 'tool', unlockSkill: 'none', dtool: s === 'chest_d1' ? 1 : 2 };
    else if (s === 'skilling_gather' && /^(scroll_t|treasure_chest_t|barding_notes)/.test(id)) items[id] = {};
  }
  const real = (chest, mk) => () => { const A = realisticAccount(chest ? { extraItems: items } : {}); const X99 = A.xpTable.xpForLevel[99]; return [A.m, A.p, {}, mk(A.ctx, { ...Object.fromEntries(SK.map(s => [s, X99])), luck: X99 })]; };
  const stand = o => () => { const A = standInAccount({ ...o, createModel: M.createModel }); return [A.m, A.p, {}, { ...A.ctx }]; };
  return {
    // the audit's bench1 cases on the realistic fixture
    'realistic: 15 skills + Luck to 99, log': real(false, (c, goals) => ({ ...c, goals, log: true })),
    'realistic: the same with chest items': real(true, (c, goals) => ({ ...c, goals, log: true })),
    'realistic: the same with trips at 1,000 map units': real(true, (c, goals) => ({ ...c, goals, log: true, scrollTrip: { px: 1000 } })),
    'realistic: default goals, chest items': real(true, c => ({ ...c })),
    // the stand-in (74 monsters, 819 rares), default goals
    'stand-in: 1 loadout': stand({}),
    'stand-in: 12 mixed loadouts': stand({ loadouts: 12, mixed: true }),
  };
}
/** A run's digest: what must not move (to round-off) under the speed pass. */
export function digest(r) {
  const d = { steps: r.steps, finishHours: r.finishHours, partialFinishHours: r.partialFinishHours, lastT: r.timeline.length ? r.timeline[r.timeline.length - 1].t : null,
    blocking: [...r.blocking].sort(), gold: r.gold, kinds: {}, goal: {}, cape: {}, cap: {}, own: {}, level: {}, stock: [] };
  for (const e of r.timeline) {
    d.kinds[e.kind] = (d.kinds[e.kind] || 0) + 1;
    const x = e.detail || {};
    if (e.kind === 'goal') d.goal[x.skill] = e.t;
    else if (e.kind === 'cap') d.cap[x.skill] = e.t;
    else if (e.kind === 'cape' || e.kind === 'own') d[e.kind][x.key] = e.t;
    else if (e.kind === 'level') (d.level[x.skill] || (d.level[x.skill] = [])).push(e.t);
    else if (e.kind === 'stock') d.stock.push([x.pool, e.t]);
  }
  return d;
}
/** Where two digests differ by more than `rel` (relative; times under 1e-6 h absolute 1e-12): a list of texts, empty when they agree. */
export function digestDiff(got, want, rel = 1e-9, path = '', out = []) {
  if (out.length > 12) return out;
  if (typeof want === 'number' && typeof got === 'number') {
    if (!(Math.abs(got - want) <= rel * Math.max(Math.abs(want), Math.abs(got)) + 1e-12)) out.push(path + ': ' + got + ' vs ' + want);
  } else if (want && typeof want === 'object' && got && typeof got === 'object') {
    const ka = Object.keys(got), kb = Object.keys(want);
    for (const k of kb) if (!(k in got)) out.push(path + '.' + k + ': missing');
    for (const k of ka) if (!(k in want)) out.push(path + '.' + k + ': extra');
    for (const k of kb) if (k in got) digestDiff(got[k], want[k], rel, path + '.' + k, out);
  } else if (got !== want) out.push(path + ': ' + JSON.stringify(got) + ' vs ' + JSON.stringify(want));
  return out;
}
