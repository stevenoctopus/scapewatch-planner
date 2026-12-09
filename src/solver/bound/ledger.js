// The XP ledger: for every skill, every way the game pays XP in it, and whether all of them are in the bound's model.
//
// A skill is `closed` only when each source is a column of the model (model.js) or a gift (best.js gifts). Only then
// may its XP needs (capes, pets, lucky tools) hold the floor up. An open skill lists what is `missing`; the needs on
// its XP are left out of the floor until that is modelled. Sources were read from the Atlas (systems pages, game
// data of 2026-10-25) and checked against the current client's constants on 2026-12-09.

const gift = ['quest rewards (a gift, at the full Alms bonus and the best XP bonus)', 'lamps (a gift: quests and the Alms path)'];
const gather = { closed: true, rules: ['activity.xp', 'xp.slates', 'xp.lamps', 'lucky.effect'],
  sources: ['actions of its activities, at the best-ever XP bonus, double gather included', 'Lucky tasks (2x)', ...gift] };
const materials = 'whose materials come from drops, chests, Barter and quests that are not counted as items yet';
const damage = ['gems (flat XP to one of the six attack skills; gem drops are not counted as items yet)'];
const combat = { closed: false, sources: ['0.5 XP per point of damage dealt while it is the chosen skill', 'gems', 'combat lamps (a gift)', ...gift], missing: damage };
// Life, Dodge and Defend: only damage pays them (gems and combat lamps go to the six attack skills, by their own
// tooltips), and damage takes fight time at the top damage rate.
const fought = (...own) => ({ closed: true, rules: ['combat.xpPerDamage', 'combat.firstAttack', 'combat.damageRoll', 'combat.serverBonuses', 'combat.specials', 'combat.luckyShares', 'pvp.ignored', 'xp.slates', 'xp.lamps', 'xp.bonusScope'],
  sources: [...own, 'damage: a mob\'s HP for each kill on a slay task, and fight time at the top damage rate on a task or off it; every share doubled as if on a Lucky task', ...gift, 'raids pay none (Atlas systems/delve)'] });

export const XP_LEDGER = {
  fish: gather, mine: gather, forage: gather, invoke: gather, farm: gather, plunder: gather,
  bard: { closed: false, sources: [...gather.sources, 'finishing a Potion of Discovery (half its Brew XP)'],
    missing: ['Bard XP from finishing a Potion of Discovery: instant, limited by Jars of Dirt and Barding Notes, which are not counted as items yet'] },
  vigor: { closed: true, rules: [...gather.rules, 'vigor.walkXp', 'xp.bonusScope'],
    sources: [...gather.sources, '1 XP per 500 px walked: every hour of play counts as walked at top speed as well'] },
  cook: { closed: false, sources: ['actions', 'Lucky tasks', 'soups finished in the Brew panel', 'Globe of Skills auto-process', ...gift],
    missing: ['Cook XP from finishing soups: instant, ' + materials, 'Globe of Skills auto-process: half the processing XP on items gathered'] },
  smith: { closed: false, sources: ['actions', 'Lucky tasks', 'crafting recipes', 'Globe of Skills auto-process', ...gift],
    missing: ['crafting XP per recipe: instant, ' + materials, 'Globe of Skills auto-process'] },
  craft: { closed: false, sources: ['actions', 'Lucky tasks', 'crafting recipes', 'Globe of Skills auto-process', ...gift],
    missing: ['crafting XP per recipe: instant, ' + materials, 'Globe of Skills auto-process'] },
  imbue: { closed: false, sources: ['actions', 'Lucky tasks', 'crafting recipes', 'Globe of Skills auto-process', ...gift],
    missing: ['crafting XP per recipe: instant, ' + materials, 'Globe of Skills auto-process'] },
  brew: { closed: false, sources: ['actions', 'Lucky tasks', 'finishing potions and soups', 'Globe of Skills auto-process', ...gift],
    missing: ['finishing XP: instant, ' + materials, 'Globe of Skills auto-process'] },
  barter: { closed: true, rules: [...gather.rules, 'barter.panel', 'barter.firstPanel', 'xp.bonusScope'],
    sources: ['actions', 'Lucky tasks (2x)', 'the Barter panel: paid when its last charge is spent; each roll costs credits that only Barter and slay tasks pay (charges and gold are not counted, which only lowers the floor)', ...gift] },
  discover: { closed: false, sources: ['actions', 'Lucky tasks', 'opening chests ((tier + 1) x 250)', 'finishing a Potion of Discovery', ...gift],
    missing: ['Discover XP from finishing a Potion of Discovery: instant, limited by Jars of Dirt and Barding Notes, which are not counted as items yet'] },
  strike: combat, heft: combat, sight: combat, draw: combat, focus: combat, surge: combat,
  life: fought('0.2 XP per point of damage dealt in a fight', 'its starting XP (level 10)'),
  dodge: fought('0.2 XP per point of damage dealt while an accuracy skill is the chosen one'),
  defend: fought('0.2 XP per point of damage dealt while a strength skill is the chosen one'),
  spirit: { closed: true, rules: ['spirit.killXp', 'spirit.luckyXp', 'spirit.offTask', 'slay.respawn', 'slay.corruptionRolls', 'xp.slates', 'xp.lamps'],
    sources: ['kills on slay tasks: a flat amount per mob (mobs.json), 5x on a corrupted re-kill, doubled on a Lucky task', 'kills off a slay task: every mob once at the start and once more every best respawn, in every hour of play', ...gift, 'raids pay none (Atlas systems/delve)'] },
  slay: { closed: true, rules: ['slay.respawn', 'slay.corruptionRolls', 'slay.luckyLoot', 'xp.slates', 'xp.lamps'],
    sources: ['kills on slay tasks: a flat amount per mob (mobs.json), 5x on a corrupted re-kill', 'Lucky slay tasks (2x)', ...gift, 'raids pay none (Atlas systems/delve)'] },
  luck: { closed: false, sources: ['the XP of every Lucky task, mirrored 1:1', '10 x Luck level per new log entry (a gift)', ...gift],
    missing: ['Lucky slay tasks mirror the combat XP of the fight: nothing proven limits how much damage can be dealt on Lucky tasks yet (rule combat.luckyShares)'] },
  alms: { closed: false, sources: ['1 XP per gold donated', 'the thank-you reward', ...gift], missing: ['gold: its sources are not counted yet'] },
  delve: { closed: false, sources: ['damage dealt in raids x the tier multiplier', 'a flat amount per completed run', ...gift],
    missing: ['damage in raids has no proven top rate: specials that deal a share of a mob\'s max HP or spirit (Ambush, Execute, Soul Siphon) have no ceiling in the Chaos Dungeon, whose mobs the server makes and keeps strengthening (rule chaos.waves)'] },
  fortify: { closed: false, sources: ['every Fortress action: 1 + 0.36 x wave', 'waves survived squared at the end of a run', ...gift],
    missing: ['XP per action grows with the wave number, and no highest wave is established'] },
};
