// The game's own rules, read out of the game's script and run as they are.
//
// The game's bundle starts with the modules its server and client share:
//   Constants        every published number (MAX_LEVEL, PET_XP_DIVISOR, …) and formula (successRate, luckChance, …)
//   CombatMath       hit chance, max hit, damage reduction, attack interval, crits
//   EffectiveLevel   combat effective levels from pets, capes, tools, potions and talents
//   RaidTreeEffects  what a set of Delve / Fortify talent nodes adds up to
//   SpecialEffects   gear specials and passives
// and then holds the client's state object: the player's skills, unlocks, pets, capes and bank, with the methods the
// game's own panels and tooltips call to show action time, success chance, double gather, XP bonus, combat stats and
// walking distance (actionDurationFor, successChanceFor, doubleGatherOrSaveFor, getSkillXpBonus, …).
//
// The solver does not copy any of this. It loads those modules and calls them, and it fills a copy of the client
// state with a hypothetical account and asks it. So a rate the client can show ("this account plus that tool") is
// exactly what the game shows for it, and no formula can be transcribed wrongly. Rules the client does not hold
// (the server's) are in register.js, each with its source and status.
//
// The bundle is never in this repository (it is the game's). The app reads it from the page; tests and scripts read
// it from the folder in SW_GAME_DATA. fingerprints.json records a short hash of every rule of the build the solver
// was last checked against, so a new build shows exactly which rules moved (scripts/rules-check.mjs).

// Where Constants starts: its first key, which no other object in the bundle has. The name before it is the bundle's
// (minified) name for Constants, which the other modules use.
const CONSTANTS_AT = /([A-Za-z_$][\w$]*)=\{RELEASE_DATE_ISO:/;
// The caches the game declares in the same statement just before the Constants object (`const c=new WeakMap,y={…`):
// some rules keep their working in them, so a loaded copy needs its own.
const CACHES_BEFORE = /\bconst ((?:[A-Za-z_$][\w$]*=new WeakMap,)+)$/;
// Where the client state object starts, by its first keys.
const CLIENT_AT = /([A-Za-z_$][\w$]*)=\{connected:!1,initialized:!1/;
// Where the Unlocks and Collections panel object starts, by its first keys. It holds the game's own list of what is
// in each Collections section and its own count of how many of them an account owns.
const PANEL_AT = /([A-Za-z_$][\w$]*)=\{_container:null,_built:!1,_perksWrap:null/;
// Where the Task Weights screen's object starts, by its first keys. It holds the game's own working of what the
// screen shows: the Lucky chance of a rolled task, the count of Luck unlocks, the almanacs' lever multiplier, the
// Quests share.
const WEIGHTS_AT = /([A-Za-z_$][\w$]*)=\{element:null,currentView:"total",currentSkillId:null/;
// The slay masters' table of the queue panel: each tier's id, mob name prefix, Slay levels and master.
const TIERS_AT = /_TIERS:(?=\[\{id:"tier1",prefix:)/;
// The craft panel's table of whetstones: the blueprint level each one needs.
const WHETSTONES_AT = /_WHETSTONE_BP_LEVEL:(?=\{[a-z_]+whetstone:\d)/;
// How every shared module ends: it hands itself to the page (or to Node).
const MODULE_TAIL = '(typeof window!="undefined"?window:typeof globalThis!="undefined"?globalThis:this)';
const MODULE_HEAD = '(function(e){';
// The shared modules the solver uses, by the name each registers under.
const MODULES = ['CombatMath', 'RaidTreeEffects', 'EffectiveLevel', 'SpecialEffects'];

// Words no rules module has a use for. A module that mentions one is refused instead of being run.
const FORBIDDEN = /\b(globalThis|self|eval|Function|import|require|process|constructor|__proto__|prototype|fetch|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB|postMessage)\b/;
// The harmless idioms the game's modules do use, taken out before the check: the Node branch of each module (never
// taken here: `module` is undefined), and the one prototype call.
const IDIOMS = [
  /typeof module!="undefined"&&module\.exports\?[\w$]+=require\("[.\/\w-]+"\):/g,
  /if\(typeof module!="undefined"&&module\.exports\)try\{[\w$]+=require\("[.\/\w-]+"\)\}catch\([\w$]+\)\{[\w$]+=null\}else /g,
  /Object\.prototype\.hasOwnProperty\.call/g,
];
// Page names the client state object mentions in methods the solver never calls. All are undefined inside the copy
// (`window` is the modules object), so calling such a method throws instead of doing anything.
const SHADOWED = ['document', 'localStorage', 'sessionStorage', 'fetch', 'XMLHttpRequest', 'WebSocket', 'navigator', 'location', 'console', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'Image', 'Audio', 'alert', 'module', 'require', 'globalThis', 'self'];
// For the client state object the page names above are expected; these are not.
const CLIENT_FORBIDDEN = /\b(globalThis|self|eval|Function|import|require|process|constructor|__proto__)\b/;
// The same for the panel object, whose texts say "process skills": `process` is shadowed instead.
const PANEL_FORBIDDEN = /\b(globalThis|self|eval|Function|import|require|constructor|__proto__)\b/;
// Rules every part of the solver relies on; a Constants without them is not the rules module.
const REQUIRED = ['MAX_LEVEL', 'XP_HARD_CAP', 'SUCCESS_BASE', 'MIN_ACTION_DURATION', 'PET_XP_DIVISOR', 'successRate', 'luckChance', 'actionDurationFinal', 'chestDToolOneIn'];

/** The source text that starts at `text[open]` (a `{`, `[` or `(`) and runs to its matching close, skipping strings. */
function balanced(text, open) {
  const up = text[open], down = up === '{' ? '}' : up === '[' ? ']' : ')';
  let quote = null, d = 0, i = open;
  for (; i < text.length; i++) {
    const c = text[i];
    if (quote) { if (c === '\\') i++; else if (c === quote) quote = null; continue; }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === up) d++;
    else if (c === down) { d--; if (d === 0) break; }
  }
  if (i >= text.length) throw new Error('game rules: a module in the game script does not close');
  return text.slice(open, i + 1);
}

function refuse(src, what, forbidden) {
  let s = src;
  for (const re of IDIOMS) s = s.replace(re, '');
  const m = forbidden.exec(s);
  if (m) throw new Error('game rules: ' + what + ' mentions "' + m[1] + '", which a rules module has no use for');
}

/** The source text of the game's Constants object literal inside the bundle `text`, and the bundle's name for it. */
export function constantsSource(text) {
  const m = CONSTANTS_AT.exec(text);
  if (!m) throw new Error('game rules: the Constants module was not found in the game script');
  const before = CACHES_BEFORE.exec(text.slice(Math.max(0, m.index - 200), m.index));
  const caches = before ? before[1].split(',').filter(Boolean).map(c => c.split('=')[0]) : [];
  return { name: m[1], src: balanced(text, m.index + m[1].length + 1), caches };
}

/**
 * The game's Constants object from the bundle `text`, frozen. Its functions are the game's own code, so
 * G.successRate(level, reqLevel, sources) is exactly what the game computes.
 */
export function loadGameRules(text) {
  const { src, caches } = constantsSource(text);
  refuse(src, 'the Constants module', FORBIDDEN);
  const G = new Function('Math', 'Date', 'window', 'document', ...caches, 'return (' + src + ')')(Math, Date, undefined, undefined, ...caches.map(() => new WeakMap()));
  const gone = REQUIRED.filter(k => G[k] === undefined);
  if (gone.length) throw new Error('game rules: the Constants module lacks ' + gone.join(', '));
  return Object.freeze(G);
}

/** The source text of the client state object literal inside the bundle `text`. */
export function clientSource(text) {
  const at = CLIENT_AT.exec(text);
  if (!at) throw new Error('game rules: the client state object was not found in the game script');
  return balanced(text, at.index + at[1].length + 1);
}

/** The source text of the Unlocks and Collections panel object literal inside the bundle `text`. */
export function panelSource(text) {
  const at = PANEL_AT.exec(text);
  if (!at) throw new Error('game rules: the Collections panel object was not found in the game script');
  return balanced(text, at.index + at[1].length + 1);
}

// The working of the Task Weights screen the solver uses. The object also draws the screen (hundreds of methods,
// with text patterns the simple reader above cannot step over), so only these methods are taken, each as written.
const WEIGHTS_METHODS = ['_getLuckUnlockCount', '_calcLuckChance', '_isRelicEnabled', '_getOwnedTelescopeCount', '_getSkillLever',
  '_getActivityLever', '_getNodeLever', '_leverMult', '_activityLeverMult', '_slayLeverMult', '_getQuestSextantBonus', '_hasViableQuestSteps', '_calcSkillPercentages', '_calcQuestDisplayPct'];

/** An object literal holding the Task Weights screen's working methods (WEIGHTS_METHODS), cut from the bundle `text`. */
export function weightsSource(text) {
  const at = WEIGHTS_AT.exec(text);
  if (!at) throw new Error('game rules: the Task Weights object was not found in the game script');
  const parts = WEIGHTS_METHODS.map(name => {
    const head = text.indexOf(name + ':function(', at.index);
    if (head < 0) throw new Error('game rules: the Task Weights object has no ' + name);
    const body = text.indexOf('{', head);
    return text.slice(head, body) + balanced(text, body);
  });
  return '{weights:null,slayData:null,' + parts.join(',') + '}';
}

// What a food heals, as the item tooltips work it out: the flat bonus (Life pets and capes, max capes, all-skills
// pets, talents, to the game's cap) and the Chef's Spice multiplier. The object they sit in draws tooltips, so only
// these methods are taken, each as written.
const TOOLTIP_METHODS = ['_computeHealBonus', '_computeFoodHealMult', '_computePotionEfficiency', '_eatCooldownSeconds'];

/** An object literal holding the item tooltips' working methods (TOOLTIP_METHODS), cut from the bundle `text`. */
export function tooltipsSource(text) {
  const parts = TOOLTIP_METHODS.map(name => {
    // the first in the script is the working one; a later object of the HUD only passes the call on to it
    const head = text.indexOf(name + ':function(');
    if (head < 0) throw new Error('game rules: the item tooltips have no ' + name);
    const body = text.indexOf('{', head), src = text.slice(head, body) + balanced(text, body);
    if (!/\breturn\b/.test(src) || /\._compute\w+\(\)/.test(src)) throw new Error('game rules: ' + name + ' is not the working method');
    return src;
  });
  return '{' + parts.join(',') + '}';
}

/** The shared modules of MODULES found in the bundle `text`: { name: source of its `(function(e){…})` }. */
export function moduleSources(text) {
  const out = {};
  let from = 0;
  for (;;) {
    const tail = text.indexOf(MODULE_TAIL, from);
    if (tail < 0) break;
    from = tail + MODULE_TAIL.length;
    const reg = /e\.([A-Za-z_]\w*)=[\w$]+\)\}\)$/.exec(text.slice(Math.max(0, tail - 80), tail));
    if (!reg || !MODULES.includes(reg[1]) || out[reg[1]]) continue;
    // the module is the `(function(e){…})` that ends right at the tail: try each head before it, nearest first
    for (let head = text.lastIndexOf(MODULE_HEAD, tail); head >= 0; head = text.lastIndexOf(MODULE_HEAD, head - 1)) {
      const src = balanced(text, head);
      if (head + src.length === tail) { out[reg[1]] = src; break; }
      if (head + src.length > tail) continue; // a head inside a string or a nested function of a larger module
      break; // closed before the tail: an earlier, separate module
    }
  }
  return out;
}

/**
 * The game's rules and client model from the bundle `text`: { G, modules, newClient, newPanel }.
 *  - G: the Constants object (loadGameRules).
 *  - modules: { CombatMath, RaidTreeEffects, EffectiveLevel, SpecialEffects }, the game's own shared modules.
 *  - newClient(): a fresh copy of the game's client state object with the game's empty defaults, bound to G and the
 *    modules. Set its fields (skills, unlocks, pets, capes, itemsData, raidTrees, …) and call its reading methods.
 *  - newPanel(client): a copy of the game's Unlocks and Collections panel object reading that client copy. Only its
 *    listing and counting methods are of use here (_computeSectionStats, _getChestDrops, _getRaidRares, …); the ones
 *    that draw need a page and throw.
 *  - newWeights(client): a copy of the game's Task Weights screen object reading that client copy. Set its `weights`
 *    ({ skills: { skill: lever }, activities, nodes }) and call its working (_calcLuckChance, _getLuckUnlockCount,
 *    _activityLeverMult, _getQuestSextantBonus, …); the methods that draw need a page and throw.
 *  - newTooltips(client): the item tooltips' working methods reading that client copy: _computeHealBonus() (the flat
 *    heal bonus of a food), _computeFoodHealMult() (the Chef's Spice multiplier), _computePotionEfficiency(),
 *    _eatCooldownSeconds() (the wait between two bites of auto-eat).
 *  - rollWith(uniform): from now on the shared modules' rolls (Math.random inside them) take their numbers from
 *    uniform(), numbers in [0, 1); rollWith(null) gives them back to Math.random. Returns the source it takes the
 *    place of (null for Math.random), so that a borrower can put it back.
 *  - slayTiers: the queue panel's table of slay masters, [{ id, prefix, levelMin, levelMax, master }] (null when the
 *    script has none).
 *  - whetstones: the craft panel's table { whetstone item id: the blueprint level it needs } (null when the script
 *    has none). A whetstone that is not in it needs no blueprint.
 * `data.raidTrees` is the game's raid-trees.json (the talent trees); without it talents count for nothing.
 */
export function loadGame(text, data = {}) { // { G, modules, newClient, newPanel, newWeights }
  const G = loadGameRules(text);
  const { name } = constantsSource(text);
  const page = {}; // what the modules see as `window`
  if (data.raidTrees) page.RAID_TREES_DATA = data.raidTrees;
  const srcs = moduleSources(text);
  // The shared modules roll with Math.random (CombatMath.resolveAttack). They are given a Math of their own whose
  // random can be pointed at a simulation's source of numbers, so the game's own roll code runs on those.
  let source = null;
  const rolling = Object.create(Math, { random: { value: () => (source ? source() : Math.random()) } });
  // rollNow(): a number from that same source, for rolls the game leaves to its server and the simulator plays itself
  Object.defineProperty(page, 'rollNow', { value: () => rolling.random() });
  for (const m of MODULES) {
    if (!srcs[m]) throw new Error('game rules: the ' + m + ' module was not found in the game script');
    refuse(srcs[m], 'the ' + m + ' module', FORBIDDEN);
    new Function(name, 'Math', 'module', 'require', 'window', 'document', 'return ' + srcs[m])(G, rolling)(page);
    if (!page[m]) throw new Error('game rules: the ' + m + ' module did not load');
  }
  const client = clientSource(text);
  refuse(client, 'the client state object', CLIENT_FORBIDDEN);
  // On the game's page the shared modules are globals, and the client names them bare as well as through `window`.
  const shared = MODULES.map(m => page[m]);
  const make = new Function(name, 'window', ...MODULES, ...SHADOWED, 'return (' + client + ')');
  const panel = panelSource(text);
  refuse(panel, 'the Collections panel object', PANEL_FORBIDDEN);
  const makePanel = new Function(name, CLIENT_AT.exec(text)[1], 'window', ...MODULES, ...SHADOWED, 'process', 'return (' + panel + ')');
  // the slay masters' table, where the script has one
  const tiersAt = TIERS_AT.exec(text);
  let slayTiers = null;
  if (tiersAt) {
    const src = balanced(text, tiersAt.index + tiersAt[0].length);
    refuse(src, 'the slay masters\' table', FORBIDDEN);
    slayTiers = Object.freeze(new Function(name, 'return ' + src)(G).map(t => Object.freeze(t)));
  }
  // the whetstones' blueprint levels, where the script has them
  const whetAt = WHETSTONES_AT.exec(text);
  let whetstones = null;
  if (whetAt) {
    const src = balanced(text, whetAt.index + whetAt[0].length);
    refuse(src, 'the whetstones\' table', FORBIDDEN);
    whetstones = Object.freeze(new Function('return ' + src)());
  }
  // the Task Weights object is looked for when first asked for: a script without it still gives the rest
  let makeWeights = null;
  const weightsMaker = () => {
    if (makeWeights) return makeWeights;
    const weights = weightsSource(text);
    refuse(weights, 'the Task Weights object', PANEL_FORBIDDEN);
    return makeWeights = new Function(name, CLIENT_AT.exec(text)[1], 'window', ...MODULES, ...SHADOWED, 'process', 'return (' + weights + ')');
  };
  let makeTooltips = null;
  const tooltipsMaker = () => {
    if (makeTooltips) return makeTooltips;
    const tips = tooltipsSource(text);
    refuse(tips, 'the item tooltips', PANEL_FORBIDDEN);
    return makeTooltips = new Function(name, CLIENT_AT.exec(text)[1], 'window', ...MODULES, ...SHADOWED, 'process', 'return (' + tips + ')');
  };
  return { G, modules: page, newClient: () => make(G, page, ...shared), newPanel: client => makePanel(G, client, page, ...shared),
    newTooltips: client => tooltipsMaker()(G, client, page, ...shared),
    newWeights: client => weightsMaker()(G, client, page, ...shared), slayTiers, whetstones, rollWith(uniform) { const was = source; source = uniform || null; return was; } };
}

