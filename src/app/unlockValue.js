// What an unlock you don't own yet is worth, in hours saved over the rest of the game. Every unlock has a real
// effect in the game; each is valued through the part of the model it changes:
//  - XP %, action time, success, double-gather/material-save, combat (crit, hits, respawn, spirit, food safety):
//    hours to max with it vs without it (the same model the plan uses).
//  - Movement speed: the share of play spent walking, sped up.
//  - Gold (Coin Purses): Alms hours from gold, sped up.
//  - Food (Spices, Sweets) and ammo (Feathers, Shards): the food/ammo you'll still use × what it costs to make.
//  - Task choice (Fourth Option, queue row/insert, Lucky Stamp, Bounty Seal, Master's Writ, Luck/Quest relics):
//    the gain from a better pick per task, from the spread of your own queue rows.
//  - Bag (Satchels) and Globes' auto-bank/auto-process: fewer bank trips / processing done for you.

import { R, unlockCount } from '../core/rules.js';

export const UNLOCK_BUCKETS = {
  tool: 'tools', feather: 'feathers', shard: 'shards', sweet: 'sweets', blueprint: 'blueprints', conduit: 'conduits',
  medallion: 'medallions', compass: 'compasses', relic: 'relics', glyph: 'glyphs', tablet: 'tablets', banner: 'banners',
  ledger: 'ledgers', beacon: 'beacons', satchel: 'satchels', spice: 'spices', notes: 'notes', corruption: 'corruptions',
  hotsauce: 'hotsauces', coin_purse: 'coinPurses', looters_sack: 'lootersSacks', barter_charm: 'barterCharms',
  queue_row: 'queueRows', queue_insert: 'queueInserts', lucky_stamp: 'luckyStamps', bounty_seal: 'bountySeals',
  masters_writ: 'mastersWrits', fourth_option: 'fourthOptions', globe: 'globes', quest_cape: 'questCape',
  almanac: 'almanacs', ancient_shard: 'ancientShards', ancient_slate: 'ancientShards', chaos_shard: 'chaosShards',
  chaos_slate: 'chaosShards',
};
const COMBAT = ['life', 'spirit', 'strike', 'heft', 'sight', 'draw', 'focus', 'surge', 'dodge', 'defend'];

/** E[best of n options] from the best-of-3 rates of your rows (options assumed alike): sorted ascending. */
function bestOfN(sorted, n) {
  const N = sorted.length;
  if (!N) return 0;
  let e = 0, prev = 0;
  for (let i = 1; i <= N; i++) { const c = Math.pow(i / N, n / 3); e += sorted[i - 1] * (c - prev); prev = c; }
  return e;
}

export function createUnlockValuer({ cfg, knowledge }) {
  const memo = new Map();

  /** ctx: { m, p, ad, V, hm, g, guesses, econ, tasksLeft, taskHours } (from the value context). */
  // Each value takes ~0.2 s to work out (hours to max twice), so it's done in the background, a few at a time; until
  // then the previous value (or null → the old estimate) is used.
  const queue = new Map();
  let busy = false;
  const last = new Map();
  function pump() {
    if (busy) return;
    const next = queue.entries().next();
    if (next.done) return;
    const [key, job] = next.value;
    queue.delete(key);
    busy = true;
    setTimeout(() => { try { const v = compute(job.ctx, job.id, key); last.set(job.id, v); } catch (e) { /* skip */ } busy = false; pump(); }, 50);
  }
  function hours(ctx, id) {
    const { m, p } = ctx;
    const it = m.items[id];
    const bucket = it && UNLOCK_BUCKETS[it.unlockType];
    if (!bucket) return null;
    if (p.unlocks && p.unlocks[bucket] && p.unlocks[bucket][id]) return 0;
    const key = id + '|' + Object.values(p.skills || {}).map(s => Math.floor((s.level || 1) / 5)).join('') + '|' + Object.values(p.unlocks || {}).reduce((a, b) => a + Object.keys(b || {}).length, 0);
    if (memo.has(key)) return memo.get(key);
    if (!queue.has(key)) { queue.set(key, { ctx, id }); pump(); }
    return last.has(id) ? last.get(id) : null;
  }
  function compute(ctx, id, key) {
    const { m, p, V, hm } = ctx;
    const it = m.items[id];
    const bucket = UNLOCK_BUCKETS[it.unlockType];
    const p2 = { ...p, unlocks: { ...(p.unlocks || {}), [bucket]: { ...((p.unlocks && p.unlocks[bucket]) || {}), [id]: true } } };
    const total = hm.total || 0;
    const per = hm.per || {};
    const combatH = Math.max(['strike', 'heft', 'sight', 'draw', 'focus', 'surge'].reduce((a, s) => a + (per[s] || 0), 0), per.life || 0, per.slay || 0);
    const walk = cfg.walkShare != null ? cfg.walkShare : 0.25;
    const type = it.unlockType;
    let h = 0;

    // 1. rates: XP, action time, success, double/save, combat
    try {
      const h1 = V.hoursToMax(p2, ctx.ad, null, null, ctx.g.goldPerHour, { ...ctx.guesses, variant: id }).total;
      if (isFinite(h1)) h += Math.max(0, total - h1);
    } catch (e) { /* model not ready */ }
    // 2. movement speed
    const s0 = V.moveSpeed(p), s1 = V.moveSpeed(p2);
    if (s1 > s0) h += total * walk * (1 - s0 / s1);
    // 3. gold
    if (type === 'coin_purse') {
      const n = unlockCount(p, 'coinPurses');
      const share = 1 - (1 + R.COIN_PURSE_GOLD_BONUS_PER * n) / (1 + R.COIN_PURSE_GOLD_BONUS_PER * (n + 1));
      h += (ctx.g.almsHours || 0) * share * (ctx.g.weight != null ? ctx.g.weight : 1);
    }
    // 4. food and ammo
    if (type === 'spice' || type === 'sweet') {
      const fh = ctx.foodHours || 0;
      if (type === 'spice') { const n = unlockCount(p, 'spices'); h += fh * (1 - (1 + R.SPICE_FOOD_HEAL_BONUS * n) / (1 + R.SPICE_FOOD_HEAL_BONUS * (n + 1))); }
      else h += fh * R.SWEET_SAVE;
    }
    if (type === 'feather') h += (ctx.ammoHours && ctx.ammoHours.arrow || 0) * R.FEATHER_SAVE;
    if (type === 'shard') h += (ctx.ammoHours && ctx.ammoHours.missile || 0) * R.SHARD_SAVE;
    // 5. task choice
    const rates = ((knowledge && knowledge.rowRates()) || []).filter(isFinite).sort((a, b) => a - b);
    if (rates.length >= 10) {
      const e3 = bestOfN(rates, 3), e4 = bestOfN(rates, 4), top = rates[Math.floor(rates.length * 0.95)];
      const tasks = ctx.tasksLeft || 0, th = ctx.taskHours || cfg.typicalTaskHours || 0.4, days = total / 24;
      if (type === 'fourth_option') h += tasks * R.FOURTH_OPTION_CHANCE * (e4 - e3) * th;
      if (type === 'queue_row') h += tasks * (bestOfN(rates, 3 * 6 / 5) - e3) * th; // 6 rows to arrange instead of 5
      if (type === 'queue_insert') h += tasks * (bestOfN(rates, 3.3) - e3) * th; // new rows enter where you choose
      if (type === 'lucky_stamp') h += days * e3 * th; // one task a day at 2x XP and rewards
      if (type === 'bounty_seal') h += days * th * walk; // one task a day doubled: the walk and bank trips of a task saved
      if (type === 'masters_writ') h += days * Math.max(0, top - e3) * th; // one task a day replaced by the best you can pick
      if (type === 'relic') {
        const kind = it.relicKind;
        if (kind === 'lucky_protractor' && !/^adept_/.test(id || it.id || '')) h += tasks * 0.001 * e3 * th; // +0.1% Luck task chance (novice and expert only)
        if (kind === 'questing_sextant') h += tasks * 0.025 * (cfg.questValue || 0.1) * th; // +2.5% quest-task chance
      }
    }
    // 6. bag, globes' auto-bank / auto-process, almanacs, barter
    if (type === 'satchel') { const inv = 28 + 4 * unlockCount(p, 'satchels'); h += total * walk * 0.5 * (1 - inv / (inv + 4)); }
    if (type === 'globe') {
      const g = R.GLOBE_OF_SKILLS[id] || {};
      h += total * walk * 0.5 * (g.autoBankPct || 0) / 100;
      const proc = ['cook', 'smith', 'craft', 'imbue', 'brew'].reduce((a, s) => a + (per[s] || 0), 0);
      h += proc * (g.autoProcessPct || 0) / 100 * R.GLOBE_AUTO_PROCESS_XP_SHARE;
    }
    if (type === 'almanac') h += (per[it.almanacSkill] || 0) * 0.05; // stronger activity-weight levers (estimate)
    if (type === 'notes' || type === 'barter_charm') h += (per.barter || 0) * R.TRADER_NOTES_MARGIN_BONUS;
    if (type === 'looters_sack') h += (per.discover || 0) * 0.02 * R.LOOTERS_SACK_CHEST_QTY_PER * 10; // chest loot +10%
    memo.set(key, h);
    if (memo.size > 600) memo.delete(memo.keys().next().value);
    return h;
  }

  return { hours, bestOfN };
}
