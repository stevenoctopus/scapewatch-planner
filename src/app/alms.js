// Alms: donate spare gold (1 gold = 1 Alms XP, plus your Alms XP bonus) as soon as you have it, because Alms levels
// unlock perks (food/ammo savers, potion efficiency, faster respawn, XP tiers with Luck, quest XP, blueprints) and
// Alms is a parallel track to everything else. Keeps a reserve for things that need gold: dying (10 gold per total
// level), Barter tasks in your queue (they spend gold each action; without it they use Scrap at half XP), and any
// gold your crafting goals need. Also claims Alms Path rewards (every 5 levels).

import { oldStepOff } from './oldSteps.js';

const PERKS = [
  [10, 'Food Saver +2%, Missile Saver +5%'], [15, 'Whetstone blueprint 1, Arrow Saver +5%'], [20, 'Potion efficiency +20%, Missile Saver +5%'],
  [25, '+5% XP (with Luck 25), quest XP +25%'], [35, 'Food Saver +2%, blueprint 2'], [40, 'Potion efficiency +20%, Arrow Saver +5%'],
  [45, 'Food/Missile Saver'], [50, '+XP tier (with Luck 50), quest XP +25%'], [55, 'Food Saver, blueprint 3'], [65, 'Potion efficiency, Arrow Saver'],
  [70, 'Blueprint 4, Missile Saver'], [75, '+XP tier (with Luck 75), quest XP +25%'], [80, 'Food/Arrow Saver'], [85, 'Blueprint 5, Missile Saver'],
  [95, 'Potion efficiency'], [100, 'quest XP +25%'],
];

export function createAlms({ conn, cfg, planner, knowledge, status }) {
  const S = conn.state;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const pace = () => sleep(1000 * (Math.min(cfg.paceMin, cfg.paceMax) + Math.random() * Math.abs(cfg.paceMax - cfg.paceMin)));

  function advise(m) {
    const p = S.player;
    if (!p || !p.skills || !m.xpTable) return null;
    const bankGold = (p.bank || []).filter(b => b && b.itemId === 'gold').reduce((a, b) => a + (b.qty || 0), 0);
    const totalLevel = Object.values(p.skills).reduce((a, s) => a + (s.level || 1), 0);
    const death = 10 * totalLevel;
    let barter = 0;
    for (const sl of S.taskQueue || []) for (const o of (sl && sl.options) || []) {
      const t = o && o.task;
      if (!t || t.skill !== 'barter') continue;
      const y = knowledge && knowledge.yieldOf('barter', t.activityId);
      const gpa = y && y.n >= 10 && y.goldConsumed ? y.goldConsumed / y.n : Math.round(3 * Math.pow(1.8, t.tier || 0));
      barter = Math.max(barter, gpa * (t.quantity || 0) * 1.3); // the biggest barter task you might pick, plus failures
    }
    const reserve = Math.ceil(death + barter + (cfg.almsExtraReserve || 0));
    const donate = Math.max(0, bankGold - reserve);
    const alms = p.skills.alms || { xp: 0, level: 1 };
    const ctx = planner.valueContext(m);
    const bonus = ctx ? 0 : 0;
    const mult = 1 + (m.skilling.xpBonus(p, 'alms') || 0) + bonus;
    const xpAfter = (alms.xp || 0) + donate * mult;
    let lvlAfter = alms.level || 1;
    while (m.xpTable.xpForLevel[lvlAfter + 1] != null && xpAfter >= m.xpTable.xpForLevel[lvlAfter + 1]) lvlAfter++;
    const next = PERKS.find(([l]) => l > (alms.level || 1));
    const goldToNext = next ? Math.max(0, Math.ceil((m.xpTable.xpForLevel[next[0]] - (alms.xp || 0)) / mult)) : 0;
    const claimed = (p.collections && p.collections.alms_rewards) || {};
    const claim = [];
    for (let l = 5; l <= Math.min(lvlAfter, 120); l += 5) if (!claimed['lv' + l]) claim.push(l);
    return { bankGold, reserve, death, barter: Math.round(barter), donate, levelNow: alms.level || 1, levelAfter: lvlAfter, next, goldToNext, claim, mult };
  }

  async function apply(m) {
    if (oldStepOff(status)) return 0; // the old tool's logic: off until ported (app/oldSteps.js)
    const a = advise(m);
    if (!a) return 0;
    let n = 0;
    if (a.donate >= (cfg.almsMinDonation || 100)) { await pace(); status('Donating ' + a.donate.toLocaleString() + ' gold to Alms…'); conn.send('alms_donate', { amount: a.donate }); n++; await sleep(1200); }
    const after = advise(m) || a;
    const levels = after.claim.filter(l => l <= ((S.player.skills.alms && S.player.skills.alms.level) || 1));
    if (levels.length) { await pace(); status('Claiming Alms Path rewards (levels ' + levels.join(', ') + ')…'); conn.send('alms_claim', { levels }); n++; }
    return n;
  }

  return { advise, apply };
}
