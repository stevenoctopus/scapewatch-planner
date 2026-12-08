import { collectionLogStatus } from '../app/collectionLog.js';
import { talentSig } from '../app/talentSig.js';
import { groupBlocking, describeStep } from '../app/simApp.js';
// The planner panel's contents. Runs in the background worker: it builds the HTML and handles the clicks; the page
// side (ui/shell.js) only shows it, so the game never waits on the planner's maths.

const fmt = v => Math.round(v).toLocaleString();
const esc = s => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

/**
 * The Task Weights points the solve of today's state plays (core/sim/levers.js through the live prices' snapshot:
 * { current, settings: [{ setting, share }], budget }): the changes from the account's own points. Read-only.
 */
export function leverPlanHtml(lv, { stale = false, busy = false, auto = false, autoOn = false, paused = false } = {}) {
  if (!lv || !lv.settings || !lv.settings.length) return '';
  const main = lv.settings.slice().sort((a, b) => b.share - a.share)[0], cur = lv.current || { skills: {}, acts: {} }, to = main.setting;
  const name = id => String(id).replace(/_/g, ' ');
  const rows = [];
  for (const k of [...new Set([...Object.keys(cur.skills || {}), ...Object.keys(to.skills || {})])].sort()) {
    const a = (cur.skills || {})[k] || 0, b = (to.skills || {})[k] || 0;
    if (a !== b) rows.push([name(k), 'skill', a, b]);
  }
  for (const sk of [...new Set([...Object.keys(cur.acts || {}), ...Object.keys(to.acts || {})])].sort()) {
    const ca = (cur.acts || {})[sk] || {}, ta = (to.acts || {})[sk] || {};
    for (const id of [...new Set([...Object.keys(ca), ...Object.keys(ta)])].sort()) {
      const a = ca[id] || 0, b = ta[id] || 0;
      if (a !== b) rows.push([name(id), sk === 'slay' ? 'monster' : name(sk) + ' task', a, b]);
    }
  }
  let h = '<div class="sec">Weight points by today\'s solve <span class="help">(new)</span></div>';
  // the switch for automatic mode (app/autoMode.js): shown with or without changes
  const sw = paused
    ? '<div class="help"><b>Automatic mode does not set these for now.</b> The solve behind them is being reworked, so they are not applied on their own. The button still applies them if you want them.</div>'
    : '<label class="blk"><input type="checkbox" data-k="solvePoints" ' + (auto ? 'checked' : '') + '>Keep these applied in automatic mode' + (auto && autoOn ? ' (on now)' : '') + '</label>' +
    '<div class="help">With this on, automatic mode sets these weight points after every solve and leaves the Points table below alone, so Quests, Luck, quantity and location points stay as they are until you press that table\'s Apply.</div>';
  if (!rows.length) return h + '<div class="help">Your weight points already match what the solve of today\'s state would set.</div>' + sw;
  h += '<table class="lv"><tr><th>Point</th><th>Kind</th><th class="r">Now</th><th class="r">Solve</th></tr>' +
    rows.map(r => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td class="r">${r[2]}</td><td class="r chg">${r[3]}</td></tr>`).join('') + '</table>';
  h += '<div class="help">Skill, task and monster weight points only, paid from the skill credits you hold now. Quantity, location, Quests and Luck points stay as they are. Found by a local search, so it is a good setting, not a proven best. Levers you locked in the Points table stay as they are.' +
    (lv.settings.length > 1 ? ' The solve mixes ' + lv.settings.length + ' settings; this is the one it plays on ' + Math.round(main.share * 100) + '% of the rows.' : '') +
    (lv.settings.length === 1 && lv.finishNow > 0 && lv.finishSolve > 0 && lv.finishSolve < lv.finishNow ? ' In the solve these points finish ' + (100 * (1 - lv.finishSolve / lv.finishNow)).toFixed(2) + '%' + ' sooner than your points now.' : '') + '</div>';
  h += '<div class="btns"><button class="go sl-apply" ' + (stale || busy ? 'disabled' : '') + '>' + (busy ? 'Setting weight points…' : stale ? 'Your points changed; solving again…' : 'Apply ' + rows.length + ' weight point' + (rows.length === 1 ? '' : 's')) + '</button></div>';
  return h + sw;
}

/**
 * The Plan tab's stage (sim/stages.js; the snapshot's `stage`: { levels, hours, left, next }): what today's solve
 * plans to and what it leaves for later. `later` (optional; sim/stages.js stageLater, from the boosts pass): what
 * leaving Luck XP and gold out can cost. Read-only.
 */
export function stageHtml(st, later = null) {
  if (!st || !(st.hours > 0)) return '';
  const hrs = v => (v >= 100 ? fmt(Math.round(v)) : v.toFixed(1)) + ' hours';
  const name = id => String(id).replace(/_/g, ' ');
  let h = '<div class="sec">Today\'s stage</div><div class="help">The solve plans every skill to its next tier: about ' + hrs(st.hours) + ' at today\'s rates. Each tier makes a skill faster, so after that it solves again at the new rates' +
    (st.next && st.next.hours > 0 ? ' (the stage after is about ' + hrs(st.next.hours) + (st.next.master ? ', on slay master ' + esc(st.next.master.name) + ', the best one open by then' : '') + ')' : '') + '.</div>';
  h += '<div class="help">Luck XP, gold for Alms and collection log entries are left for later stages, when the account makes them far faster. They count for nothing in today\'s values, so the solve no longer chases Luck XP at today\'s rate.' + (later ? '' : ' Their late-game cost is not priced yet.') + '</div>';
  if (later) {
    // (stages.js stageLater: the stage solved again with Luck XP and gold at up to their highest possible late price)
    const per = v => fmt(Math.round(1 / v)), parts = [], it = later.luck && later.gold ? 'them' : 'it';
    if (later.luck) parts.push('an hour for every ' + per(later.luck.price) + ' Luck XP');
    if (later.gold) parts.push('an hour for every ' + per(later.gold.price) + ' gold');
    h += '<div class="help">Checked: the stage was solved again with ' + (later.luck && later.gold ? 'Luck XP and gold' : later.luck ? 'Luck XP' : 'gold') + ' worth anything up to the most ' + (it === 'them' ? 'they' : 'it') + ' can be worth late in the game (' + parts.join(', ') + ': the best rates with every skill at 99 and what you have today). ' +
      (later.moved > 0 ? 'The plan would differ in ' + (later.moved * 100 < 0.1 ? 'under 0.1' : (later.moved * 100).toFixed(1)) + '% of its hours, and leaving ' + it + ' out costs at most ' + hrs(later.cost) + ' of this stage.' : 'The plan comes out the same at every such price, so leaving ' + it + ' out costs nothing today.') +
      ' The log entries\' late-game cost is not priced yet.</div>';
  }
  // the gear the stage makes (stages.js stageGear; optionValue nowPrices: st.gear { open, made, now })
  const g = st.gear;
  if (g && g.made && g.made.length) {
    const list = ids => esc(ids.slice(0, 8).map(name).join(', ')) + (ids.length > 8 ? ' and ' + (ids.length - 8) + ' more' : '');
    h += '<div class="help">Gear: this stage also makes the ' + (g.made.length === 1 ? 'piece' : g.made.length + ' pieces') + ' your crafting levels open (' + list(g.made) + '). Their materials are in the stage\'s hours, and the stage after fights in them.' +
      (g.now && g.now.length ? ' <b>You can craft ' + list(g.now) + ' right now</b> from the bank, and the plan already fights with ' + (g.now.length === 1 ? 'it' : 'them') + '.' : '') + '</div>';
  }
  if (st.left && st.left.length) h += '<div class="help">Nothing trains ' + esc(st.left.map(name).join(', ')) + ' today, so ' + (st.left.length === 1 ? 'it stays' : 'they stay') + ' out of this stage.</div>';
  return h;
}

/**
 * The Plan tab's boosts (app/simApp.js getBoosts; sim/boosts.js): the unlock drops still missing of the monsters you
 * can fight, by what a drop now saves. Read-only.
 */
export function boostsHtml(b) {
  if (!b) return '';
  let h = '<div class="sec">Missing boosts</div>';
  if (b.error) return h + '<div class="help">Could not be worked out: ' + esc(b.error) + '</div>';
  if (!b.at) return h + '<div class="help">Working out what each missing boost is worth…</div>';
  if (!b.list.length) return h + '<div class="help">' + (b.valued ? 'No missing boost of a monster you can fight now would shorten the solve.' : 'No monster you can fight now drops a boost you are missing.') + '</div>';
  const big = v => (v >= 1e6 ? (v / 1e6).toFixed(2) + 'M' : v >= 1e4 ? Math.round(v / 1e3) + 'k' : fmt(v));
  // hours as hours, minutes or seconds, whichever reads best
  const span = v => (v >= 100 ? big(v) + ' h' : v >= 1 ? v.toFixed(1) + ' h' : v >= 1 / 60 ? Math.round(v * 60) + ' min' : Math.round(v * 3600) + ' s');
  const name = id => String(id).replace(/_/g, ' ');
  const st = Math.max(1, ...b.list.map(x => x.stages || 1));
  h += '<table class="lv"><tr><th>Boost</th><th>From</th><th class="r" title="The game\'s published drop rate per loot roll">Odds</th><th class="r" title="Hours of the solve its effect saves if it is on from now">Worth</th><th class="r" title="What each day of play without it loses">Lost per day</th><th class="r" title="Expected hours of play until it drops anyway, at the solve\'s own mix of tasks">Drops in</th><th class="r" title="What a drop right now saves: the loss until it would have dropped anyway. This is what a task\'s worth counts.">A drop now saves</th></tr>' +
    b.list.map(x => `<tr><td>${esc(x.name || name(x.itemId))}</td><td>${esc(name(x.taskId))}</td><td class="r">1 in ${fmt(x.oneIn)}</td><td class="r">${big(x.worth)} h</td><td class="r">${span((x.lossPerHour || 0) * 24)}</td><td class="r">${x.hoursUntil != null ? span(x.hoursUntil) : 'never'}</td><td class="r chg">${span(x.dropWorth || 0)}</td></tr>`).join('') + '</table>';
  h += '<div class="help">Each boost is solved exactly: the hours of ' + (st > 1 ? 'today\'s stage and the ' + (st === 2 ? 'one' : st - 1) + ' after it' : 'today\'s solve') + ' with its effect on, against the hours without it, at your points as they are.' + (st > 1 ? ' What it saves after those stages is not counted, so the worth is a floor.' : '') + ' A boost you are missing is not lost, it drops later, so a drop now saves only the loss until then. A slay task\'s worth counts the chance its kills drop the boost times that saving, and every task is charged the loss of its hours without the boosts. Only drops of monsters you can fight now are listed; pets, lucky tools, capes and quest or chest unlocks are not valued yet, and the weight points do not chase a boost yet.' + (b.busy ? ' Updating…' : '') + '</div>';
  return h;
}

/** The whole-game plan block of the Plan tab (app/simApp.js getPlan / status): read-only, no settings. */
export function simPlanHtml(plan, st, m, manual = false) {
  let h = '<div class="sec">Whole-game plan</div>';
  // manual (v0.45.4): the search runs only when asked; it slows the rest of the planner while it runs
  if (manual) {
    const running = st === 'searching';
    h += '<div class="btns">' + (running ? '<button class="sim-stop">Stop the search</button>' : '<button class="sim-go">' + (plan ? 'Search again' : 'Work out the whole-game plan') + '</button>') + '</div>';
    if (running || !plan) h += '<div class="help">' + (running ? 'Searching… task prices can lag until this finishes or you stop it.' : 'Plays the whole game out, which can take tens of minutes. Picks don\'t need it, so it only runs when you ask.') + '</div>';
    if (!plan) return st && !['searching', 'done', 'idle', 'stopped'].includes(st) ? h + '<div class="help">' + esc(st) + '</div>' : h;
  }
  if (!plan) return h + '<div class="help">' + esc(st === 'searching' || st === 'done' ? 'Working out the whole-game plan…' : st) + '</div>';
  const day = d => d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const ago = plan.at ? Math.max(0, (Date.now() - plan.at.getTime()) / 3.6e6) : 0;
  const when = t => (t < 48 ? t.toFixed(1) + ' h' : (t / 24).toFixed(1) + ' d');
  if (st && !['searching', 'done', 'idle', 'stopped'].includes(st)) h += '<div class="help">' + esc(st) + '</div>';
  h += '<div class="help">';
  if (plan.finishAt) h += 'Finish: <b>' + esc(day(plan.finishAt)) + '</b> (' + esc(when(plan.finishHours)) + ' of 24/7 play)';
  else {
    h += '<b>Not solvable yet</b>';
    if (plan.partialAt) h += ' · everything priced done by <b>' + esc(day(plan.partialAt)) + '</b> (' + esc(when(plan.partialFinishHours)) + ')';
  }
  h += ' <span class="help">(' + (st === 'searching' ? 'still searching, ' : st === 'stopped' ? 'search stopped, ' : '') + fmt(plan.tried) + ' plans tried)</span>';
  const groups = groupBlocking(plan.blocking);
  if (groups.length) h += '<br>What stands in the way:<br>' + groups.map(g => '<span title="' + esc(g.items.join('\n')) + '">• ' + esc(g.text) + '</span>').join('<br>');
  const info = plan.unknown.filter(u => !plan.blocking.includes(u));
  if (info.length) h += '<br><span title="' + esc(info.join('\n')) + '">Left out of the model (hover for the list): ' + info.length + ' item' + (info.length === 1 ? '' : 's') + '</span>';
  if (plan.next.length) h += '<br>Next steps:<br>' + plan.next.map(e => esc((e.t - ago <= 0 ? 'now' : 'in ' + when(e.t - ago)) + ': ' + describeStep(e, m))).join('<br>');
  return h + '</div>';
}

export function createPanel({ ui, win, conn, cfg, planner, levers, supplies, gear, questMgr, crafting, talents, alms, auto, fortress, slayLane, consumables, sim, solvePoints = null, getModel, peekModel, version, onExport, telemetry }) {
  const S = conn.state;
  let renderTimer = null, mounted = false;
  let lastPlan = null, statusMsg = '', statusErr = false;

  function status(msg, err) {
    statusMsg = msg; statusErr = !!err;
    ui.status(msg, statusErr);
  }

  // Game state changes many times a second while walking; redraw at most every 1.5 s (Plan tab every 10 s).
  let lastRender = 0;
  function scheduleRender() {
    if (renderTimer) return;
    const gap = (cfg.tab === 'plan' ? 10000 : 1500) - (Date.now() - lastRender);
    renderTimer = setTimeout(() => { renderTimer = null; render(); }, Math.max(250, gap));
  }

  function setPlan(plan) { lastPlan = plan; render(true); }

  function planHtml(plan) {
    if (!plan) return '';
    if (plan.error) return esc(plan.error);
    // the food of the slay tasks picked (routePlanner buildPlan: plan.food): said when they use any, or when rows held
    // to slay tasks need more than is held
    const fd = plan.food;
    const foodTxt = !fd || !(fd.used > 0 || fd.short > 0) ? '' : '<br><span class="help">' + (fd.short > 0
      ? '<b>Not enough food:</b> the slay tasks this queue is held to need about ' + Math.round(fd.used) + ' HP of healing and you hold ' + Math.round(fd.budget) + '. No other slay task is added.'
      : 'Food: the slay tasks picked need about ' + Math.round(fd.used) + ' of the ' + Math.round(fd.budget) + ' HP of healing you hold. Slay tasks are picked only while their food fits together.') + '</span>';
    const orderTxt = '<br><span class="help">Planned order: ' + plan.order.map(i => esc(plan.rows[i].opts[plan.pick[i]].name)).join(' → ') + '</span>';
    if (plan.mode === 'value') {
      const min = px => (px / plan.speed / 60).toFixed(1) + ' min';
      const h = v => (v >= 0 ? '+' : '') + v.toFixed(2) + ' h';
      // the rows on the old estimate under plan prices: their own total, never added to the plan's
      const est = plan.valueHoursEstimate != null ? ' <span class="help">(rows on the old estimate, apart: ' + h(plan.valueHoursEstimateNow) + ' → ' + h(plan.valueHoursEstimate) + ')</span>' : '';
      const later = plan.pricesLater ? ' <b>These are the prices of a later state</b>' + (plan.pricesLater.t > 0 ? ', ' + plan.pricesLater.t.toFixed(2) + ' h ahead' : '') +
        (plan.pricesLater.before.length ? ': the simulator first does what the bank already allows (' + esc(plan.pricesLater.before.slice(0, 4).map(e => e.kind + (e.key ? ' ' + e.key : '')).join(', ')) + (plan.pricesLater.before.length > 4 ? ', …' : '') + ')' : '') + '.' : '';
      const err = sim && sim.nowError ? sim.nowError() : null;
      const src = plan.source === 'plan'
        ? 'Picks by the prices of the solve of today\'s state' + (plan.pricesAt ? ' of ' + new Date(plan.pricesAt).toLocaleTimeString() : '') + ' (experimental: they do not yet include future speed-ups): the hours each task saves the rest of the game at today\'s rates (what it gives at those prices, minus the hours it takes).' + later +
          (plan.pricedByEstimate ? ' ' + plan.pricedByEstimate + ' option' + (plan.pricedByEstimate === 1 ? '' : 's') + ' the plan can\'t price ' + (plan.pricedByEstimate === 1 ? 'keeps' : 'keep') + ' the old estimate.' : '') +
          (cfg.allowRerolls ? (cfg.planRerolls ? ' Rerolls by the plan\'s prices too.' : ' Rerolls by the old rule.') : '')
        : 'Picks by the old estimate: hours of your best training each task is worth, minus the hours it takes.' +
          (plan.planOff ? ' Plan prices are on but not used: ' + esc(plan.planOff + (err ? ' (' + err + ')' : '')) + '.' : '') +
          (plan.planShown ? ' Each option\'s tooltip also shows its value at the prices of the solve of today\'s state' + (plan.pricesAt ? ' of ' + new Date(plan.pricesAt).toLocaleTimeString() : '') + ' (experimental, not used).' + later : '');
      return 'Walking <b>' + min(plan.walkNow) + '</b> → <b>' + min(plan.walk) + '</b> · task value <b>' + h(plan.valueHoursNow) + '</b> → <b>' + h(plan.valueHours) + '</b>' + est +
        (plan.teleports || plan.teleportsNow ? '<br>Teleport charges used: <b>' + plan.teleportsNow + '</b> → <b>' + plan.teleports + '</b> <span class="help">(a charge is priced at ' + min(plan.chargeWorth) + ' of walking, what it saves on an average far trip, so only longer trips are worth one)</span>' : '') +
        '<br><span class="help">' + src + '</span>' + foodTxt + orderTxt;
    }
    const fb = plan.valueFallback ? '<span class="help">Value mode needs skill data from the game (arrives a few seconds after login) — used distance for now.</span><br>' : '';
    const gain = plan.currentCost - plan.cost;
    return fb + 'Route now <b>' + fmt(plan.currentCost) + '</b> → best <b>' + fmt(plan.cost) + '</b>' +
      (gain > 0.5 ? ' (−' + fmt(gain) + ')' : gain < -0.5 ? ' (+' + fmt(-gain) + ' to respect your locks)' : '') +
      orderTxt;
  }

  function valueTip(v) {
    if (v.unsafe) return v.noFood && v.parts && v.parts[0] ? v.parts[0].label + '.' : 'No loadout can do this safely with your current gear and food.';
    const sign = x => (x >= 0 ? '+' : '') + x.toFixed(3) + ' h';
    // a part that is a note (hours 0, note: true) is a line of its own, without a figure
    const partLines = parts => (parts || []).slice().sort((x, y) => Math.abs(y.hours) - Math.abs(x.hours)).map(x => (x.note ? x.label : sign(x.hours) + '  ' + x.label));
    const EXP = 'experimental: without future speed-ups';
    const src = v.plan ? 'By the plan\'s prices (' + EXP + (v.variant ? '; ' + v.variant + ' input' : '') + '):' : v.fallback ? 'By the old estimate (' + v.fallback + '):' : '';
    const xp = Object.entries(v.xp || {}).map(([s, x]) => s + ' ' + fmt(x)).join(', ');
    let tip = (src ? src + '\n' : '') + (v.plan ? 'Hours of the plan saved:\n' : 'Value in hours of progress:\n') + partLines(v.parts).join('\n') + (v.notes && v.notes.length ? '\n(' + v.notes.join('; ') + ')' : '') + (xp ? '\nXP: ' + xp : '') + (v.scrapShare ? '\nNot enough inputs: ' + Math.round(v.scrapShare * 100) + '% done with Scrap at half XP.' : '') + (v.loadout ? '\nBest loadout: ' + v.loadout : '');
    // under plan prices: the net with the one-sided terms when the pick goes without them, and the old estimate beside it
    if (v.plan && v.oneSided && v.oneSided.length) tip += '\nWith the one-sided prices: ' + sign(v.net) + '; the pick goes by ' + sign(v.hours) + ' without them.';
    if (v.plan && v.estimate != null) tip += '\nOld estimate: ' + sign(v.estimate);
    // under the old estimate: the plan's value beside it (used for nothing)
    const pn = v.planNet;
    if (pn) tip += '\n\nAt the prices of the solve of today\'s state (' + EXP + '; not used for the pick):\n' + (pn.unpriced ? 'not priced: ' + pn.unpriced
      : sign(pn.net) + (pn.variant ? ' (' + pn.variant + ' input)' : '') + (pn.oneSided && pn.oneSided.length ? ', ' + sign(pn.firm) + ' without the one-sided prices' : '') + (pn.goldUnknown ? ' (on the gold held now; the pending Alms donation is not known)' : '') + '\n' + partLines(pn.parts).join('\n') + (pn.notes && pn.notes.length ? '\n(' + pn.notes.join('; ') + ')' : ''));
    return tip;
  }

  // Each skill's own points (activity weight, task size, location weight, Slay monsters), listed in full.
  function ownPointsHtml(m, sg) {
    const ad = m.skilling.getActivitiesData() || {};
    const actName = (sk, id) => { const a = ((ad[sk] && ad[sk].activities) || []).find(x => x.id === id); return a ? a.name : (m.encById[id] ? m.encById[id].name : id); };
    const nodeName = id => (m.nodesById[id] && m.nodesById[id].name) || id;
    const sign = v => (v > 0 ? '+' + v : String(v));
    const skills = Object.keys(sg.inner || {}).sort((a, b) => (sg.inner[b].moves.length - sg.inner[a].moves.length) || a.localeCompare(b));
    if (!skills.length) return '<div class="help">Own points: waiting for game data.</div>';
    const n = sg.innerMoves.length;
    let h = `<div class="sec">Points inside each skill <span class="help">(${n} change${n === 1 ? '' : 's'} planned)</span></div>`;
    for (const sk of skills) {
      const r = sg.inner[sk];
      const head = `<b>${esc(sk)}</b> <span class="help">${fmt(r.now.xpPerHour)} → ${fmt(r.plan.xpPerHour)} ${sk === 'slay' ? 'value' : 'XP-equivalent'}/h incl. walking and items · credits ${fmt(r.used)}/${fmt(r.budget)}</span>`;
      if (!r.moves.length) { h += `<div class="own">${head} <span class="help">— already best</span></div>`; continue; }
      const lines = r.moves.map(mv => mv.type === 'node'
        ? 'Location ' + esc(nodeName(mv.id)) + ': ' + sign(mv.from) + ' → <b>' + sign(mv.to) + '</b>'
        : esc(actName(sk, mv.id)) + ' ' + (mv.leverType === 'quantity' ? 'task size' : 'weight') + ': ' + sign(mv.from) + ' → <b>' + sign(mv.to) + '</b>');
      h += `<details class="own" open><summary>${head}</summary><div class="help">${lines.join('<br>')}</div></details>`;
    }
    return h;
  }

  // Heavy plan pieces are worked out one at a time in the background (each in its own short task), so the game
  // keeps running smoothly; the panel shows the last result and refreshes when a new one is ready.
  const lazyCache = {};
  let lazyQueue = [], lazyBusy = false;
  // Sections that depend on the bank are recomputed as soon as the bank changes (crafts, finishes, drinks, new items).
  const bankSig = () => { const p = S.player; return p ? (p.bank || []).reduce((a, b) => a + (b ? (b.qty || 0) : 0), 0) + ':' + (p.bank || []).length : ''; };
  const BANK_LAZY = { craft: 1, xpcraft: 1, reserve: 1, goals: 1, xpfin: 1, potions: 1 };
  function lazy(name, fn, maxAgeMs = 30000) {
    const c = lazyCache[name] || (lazyCache[name] = { val: undefined, at: 0, queued: false, sig: null });
    const sig = BANK_LAZY[name] ? bankSig() : name === 'talents' ? talentSig(S) : null;
    if (!c.queued && (Date.now() - c.at > maxAgeMs || (sig !== null && sig !== c.sig && (name === 'talents' || Date.now() - c.at > 10000)))) {
      c.queued = true; c.sig = sig;
      lazyQueue.push(() => { try { c.val = fn(); } catch (e) { c.val = null; } c.at = Date.now(); c.queued = false; });
      if (!lazyBusy) runLazy();
    }
    return c.val;
  }
  function runLazy() {
    lazyBusy = true;
    const job = lazyQueue.shift();
    if (!job) { lazyBusy = false; if (cfg.tab === 'plan') render(true); return; }
    setTimeout(() => { job(); runLazy(); }, 30);
  }
  function lazyReset() { for (const k of Object.keys(lazyCache)) lazyCache[k].at = 0; }

  // (no block at all when the app never runs the whole-game search: sim.noSearch)
  function wholeGameHtml(m) { return sim && !sim.noSearch ? simPlanHtml(sim.getPlan(), sim.status(), m, !!sim.manual) : ''; }

  function planTabHtml(m) {
    if (!m || !levers) return '<div class="help">Loading…</div>';
    const sg = lazy('levers', () => levers.suggest(m));
    let h = wholeGameHtml(m);
    const np = sim && sim.getNowPrices ? sim.getNowPrices() : null;
    const bo = sim && sim.getBoosts ? sim.getBoosts() : null;
    h += stageHtml(np && np.snap && np.snap.stage, bo && bo.later);
    h += boostsHtml(bo);
    const lvNow = np && np.snap && np.snap.levers;
    h += leverPlanHtml(lvNow, { stale: !!(lvNow && solvePoints && solvePoints.plan().stale), busy: !!(solvePoints && solvePoints.isBusy()), auto: cfg.solvePoints !== false, autoOn: !!cfg.autoRun, paused: !!(solvePoints && solvePoints.paused) });
    if (!sg) h += '<div class="help">' + (S.customState ? 'Working out the plan…' : 'Waiting for your point settings from the game (arrives a few seconds after login).') + '</div>';
    else {
      const rows = Object.keys(sg.current).map(k => {
        const cur = sg.current[k] || 0, tgt = sg.target[k], hrs = sg.hours[k];
        const inn = sg.inner[k];
        const innTxt = inn ? `${fmt(inn.now.xpPerHour)}→${fmt(inn.plan.xpPerHour)}${inn.moves.length ? ' <span class="chg">(' + inn.moves.length + ')</span>' : ''}` : '';
        const innTip = inn ? 'XP per hour of this skill\'s tasks incl. walking and banking, now → with its own points planned.' + (inn.moves.length ? '\n' + inn.moves.map(mv => (mv.type === 'node' ? 'Location ' : '') + mv.id + (mv.leverType ? ' ' + mv.leverType : '') + ': ' + mv.from + ' → ' + mv.to).join('\n') : '') : '';
        return `<tr><td>${esc(k)}</td><td class="r">${hrs != null && isFinite(hrs) ? fmt(hrs) + ' h' : '—'}</td><td class="r">${cur}</td><td class="r ${cur !== tgt ? 'chg' : ''}">${tgt}</td>
          <td class="r" title="${esc(innTip)}">${innTxt}</td>
          <td><input type="checkbox" data-lvlock="${esc(k)}" ${cfg.leverLocks[k] ? 'checked' : ''} title="Keep this skill's lever as it is"></td>
          <td>${inn ? `<input type="checkbox" data-lvlock="${esc(k)}:inner" ${cfg.leverLocks[k + ':inner'] ? 'checked' : ''} title="Keep this skill's own points (activities, quantities, locations) as they are">` : ''}</td></tr>`;
      }).join('');
      const nChanges = sg.moves.length + sg.innerMoves.length;
      const q = sg.quests;
      h += `<div class="sec">Points <span class="help">(shared credits ${fmt(sg.used)} / ${fmt(sg.budget)})</span></div>
        <div class="help">Estimated hours to your goal — collection log: 100M XP per skill, level 120 in Slay/Delve/Fortify/Luck/Alms; or level 99 (incl. combat, Slay, raids, Alms): <b>${fmt(sg.totalNow)}</b> now → <b>${fmt(sg.totalPlan)}</b> with these points${(sg.unknown || []).length ? ' <b>plus ' + sg.unknown.join(', ') + '</b> (not in the game files; measured from your first run)' : ''}. Rates rise over the game towards the finished account's speed (every tool, pet, cape, Ledger, Beacon, the full trees and collector bonus).
        Alms (1 XP per gold donated) fills from the gold your tasks bring in — mostly Plunder and Bard (${Object.entries(sg.goldPerHourBySkill || {}).map(([k, v]) => k + ' ~' + fmt(v) + ' gold/h while doing it').join(', ')}${sg.gold.samples ? ', checked on ' + sg.gold.samples + ' tasks' : ', estimated until measured'}).
        Gold income ${fmt(sg.now.goldPerHour)} → ${fmt(sg.plan.goldPerHour)} gold/h on average while training everything else; what Alms still needs after that is farmed at the end at about ${fmt(sg.gold.endGoldPerHour)} gold/h (top-tier Plunder at 99); Alms ${fmt(sg.now.almsHours)} → <b>${fmt(sg.plan.almsHours)} h</b> vs other skills ${fmt(sg.now.skillHours)} → ${fmt(sg.plan.skillHours)} h.
        Collection log from monster drops: ${fmt(sg.log.items)} missing items, about <b>${fmt(sg.log.killHours)} h</b> of kills for the ones you can fight safely now (${fmt(sg.log.blocked)} need stronger gear/levels)${sg.log.top.length ? ' — longest: ' + sg.log.top.map(x => x.enc + ' ' + fmt(x.hours) + ' h').join(', ') : ''}; combat training ${fmt(sg.combatHours)} h runs alongside it.
        Raids: Delve ${fmt(sg.delveHours)} h${sg.raid.bestDelvePerHour ? ', now ' + fmt(sg.raid.bestDelvePerHour) + ' XP/h (' + sg.raid.best.name + ')' : ' (no dungeon you can run safely yet)'}${sg.raidRates && sg.raidRates.delveEnd ? ', end-game about ' + fmt(sg.raidRates.delveEnd) + ' XP/h' + (sg.raidRates.delveEndRun ? ' (' + sg.raidRates.delveEndRun + ', with the gear and levels you will have)' : '') : ''}.
        Fortress: ${sg.raidRates && sg.raidRates.fortNow ? 'a run now (you on ' + sg.raidRates.fortNow.xp.role + ', clones on ' + (sg.raidRates.fortNow.xp.clones || []).join('/') + ') reaches about wave ' + sg.raidRates.fortNow.xp.waves + ' in ' + Math.round(sg.raidRates.fortNow.xp.seconds / 60) + ' min' + (sg.raidRates.fortifyNow ? ' for ' + fmt(sg.raidRates.fortifyNow) + ' Fortify XP/h' : '') + '; with the role skills at 99 about wave ' + sg.raidRates.fortEnd.xp.waves + ' for ' + fmt(sg.raidRates.fortifyEnd) + ' XP/h' : 'not counted yet — open the Fortress party once (or let the Fortress runner set it up) so the planner knows your walking speed and bag size'}.
        Dungeon log items ${fmt(sg.raid.logItems)} (${fmt(sg.raid.logHours)} h of runs for open ones, ${fmt(sg.raid.blockedItems)} locked).
        Skill pets: ${sg.petsMissing} missing; most arrive by 99 (chance per action = XP ÷ 10M), the expected leftover is ${fmt(sg.petHours)} h.
        Lucky task chance ${(sg.now.luck * 100).toFixed(2)}% → ${(sg.plan.luck * 100).toFixed(2)}%.${q && q.remainingSteps ? ` Quest steps per hour ${sg.now.stepsPerHour.toFixed(2)} → ${sg.plan.stepsPerHour.toFixed(2)} (${fmt(q.remainingSteps)} steps you can do now).` : ''}</div>
        <table class="lv"><tr><th>Skill</th><th class="r" title="Hours to the goal XP at your best rates as you level, incl. walking">Left</th><th class="r">Now</th><th class="r">Plan</th><th class="r" title="XP/h of this skill's tasks; hover for its own point changes">Own pts</th><th title="Lock skill lever">🔒</th><th title="Lock this skill's own points">🔒own</th></tr>${rows}</table>
        ${ownPointsHtml(m, sg)}
        <div class="help">Bigger tasks walk less per XP, but every finished task is also worth about ${(sg.perTaskHours || 0).toFixed(3)} h on its own (credits, another queue row that may hold a quest step), so sizes are balanced, not maxed.</div>
        <div class="help">Shared credits go where they save the most hours: the skill mix (skills with more hours left come up more), Luck (more double-XP lucky tasks) and Quests (quest steps come up more, so quest XP, lamps and unlocks arrive sooner). Each skill's own credits go to the activities, task sizes and locations with the best XP per hour after walking. Lowering a lever refunds its credits.</div>
        <div class="pace" title="How many hours of play one hour of earlier quest completion is worth (quest XP, lamps and unlocks arriving sooner). This is an estimate; raise it to favour quests.">Quest value <input type="number" step="0.05" min="0" data-n="questValue" value="${cfg.questValue}"> h per h sooner</div>
        <div class="btns"><button class="go lv-apply" ${nChanges ? '' : 'disabled'}>${nChanges ? 'Apply ' + nChanges + ' change' + (nChanges === 1 ? '' : 's') : 'Points match the plan'}</button></div>`;
    }
    // Whole-plan estimate: points (above) plus the time your gear goals and potion plan save on combat.
    if (sg) {
      const gl0 = (crafting && crafting.goals ? lazy('goals', () => crafting.goals(m), 60000) : null) || [];
      const pp0 = supplies && supplies.potionPlan ? lazy('potions', () => supplies.potionPlan(m), 60000) : null;
      const gearSave = gl0.reduce((a, g) => a + Math.max(0, g.gain - g.cost), 0);
      const potSave = pp0 ? Object.values(pp0.slots).reduce((a, x) => a + Math.max(0, x.net) * pp0.combatLeft, 0) : 0;
      h += `<div class="sec">Finishing estimate</div><div class="help">Goal (${cfg.goal === '99' ? 'level 99' : 'collection log XP'}): <b>${fmt(sg.totalNow)} h</b> as you are now → <b>${fmt(Math.max(0, sg.totalPlan - gearSave - potSave))} h</b> with this plan (points ${fmt(sg.totalNow - sg.totalPlan)} h, gear goals ${fmt(gearSave)} h, potions ${fmt(potSave)} h saved).</div>`;
    }
    const rp = planner.rerollPolicy ? lazy('reroll', () => planner.rerollPolicy(m)) : null;
    const cl = lazy('clog', () => collectionLogStatus(m, S.player, S.quests), 60000);
    if (cl) {
      h += `<div class="sec">Collection log <span class="help">(${fmt(cl.gameCount != null ? cl.gameCount : cl.have)} / ${fmt(cl.gameTotal || cl.sum)}${cl.gameTotal && cl.gameTotal !== cl.sum ? ' — the game now counts ' + cl.gameTotal + ', this list ' + cl.sum + ': the game was updated' : ''})</span></div>`;
      const sgE = lazy('levers', () => levers.suggest(m));
      if (sgE && sgE.endLog && sgE.endLog.rows.length) h += '<div class="help"><b>Left for the end</b> (luck-based; upgrades come first, these are not chased early) — about ' + fmt(sgE.endLog.hours) + ' extra hours: ' + sgE.endLog.rows.map(r => '<span title="' + esc(r.note) + '">' + esc(r.label) + ' ' + (r.hours == null ? '?' : fmt(r.hours) + ' h') + '</span>').join('; ') + '.</div>';
      h += '<details class="own"><summary class="help">What it takes: ' + cl.rows.length + ' sections</summary><table class="lv">' + cl.rows.map(r => `<tr><td title="${esc(r.note)}">${esc(r.label)}</td><td class="r ${r.have >= r.total ? '' : 'chg'}">${r.have}/${r.total}</td></tr>`).join('') + '</table></details>';
    }
    if (rp) h += `<div class="sec">Rerolls</div><div class="help">${fmt(rp.creditsNow ?? rp.credits)} credits now + ${fmt(rp.questCredits || 0)} still to come from quests. You earn 1 per finished task and 10 per free reward, and a reroll costs 5, so about ${Math.round(rp.share * 100)}% of rows can be rerolled for the rest of the game (~${fmt(rp.tasksLeft)} tasks, incl. your banked credits). Run rerolls only rows in your worst ${Math.round(rp.share * 100)}%${rp.threshold != null ? ' (best option under ' + rp.threshold.toFixed(2) + ' h per task-hour; typical ' + rp.mean.toFixed(2) + '). A credit is worth ~' + (rp.creditHours || 0).toFixed(3) + ' h.' : ' — it needs 8 rows of history in Value mode first (' + rp.samples + ' so far).'}</div>`;
    const al = alms ? lazy('alms', () => alms.advise(m), 15000) : null;
    if (al) {
      h += `<div class="sec">Alms</div><div class="help">Donate spare gold as soon as you have it: Alms levels unlock perks, and Alms rises alongside everything else. Keeping ${fmt(al.reserve)} gold back (death cost ${fmt(al.death)}${al.barter ? ', Barter tasks in your queue ' + fmt(al.barter) : ''}). You have ${fmt(al.bankGold)} in the bank → <b>donate ${fmt(al.donate)}</b> (Alms ${al.levelNow} → ${al.levelAfter}).${al.next ? ' Next perk at Alms ' + al.next[0] + ': ' + esc(al.next[1]) + ' (' + fmt(al.goldToNext) + ' gold).' : ''}${al.claim.length ? ' Alms Path rewards to claim: levels ' + al.claim.join(', ') + '.' : ''}</div>`;
      const nA = (al.donate >= (cfg.almsMinDonation || 100) ? 1 : 0) + (al.claim.length ? 1 : 0);
      h += `<div class="btns"><button class="go al-apply" ${nA ? '' : 'disabled'}>${nA ? 'Donate / claim' : 'Nothing to donate yet'}</button></div>`;
    }
    const qa = questMgr ? lazy('quests', () => questMgr.advise(m)) : null;
    if (qa) {
      h += `<div class="sec">Quests <span class="help">(${qa.activeCount}/5 active)</span></div><div class="help">Quests are ranked by their rewards (XP at your best rates, items, unlocks, reroll credits) per step, since each step takes a task. ${qa.claim.length ? '<b>Ready to claim:</b> ' + qa.claim.map(c => esc(c.name)).join(', ') + '. ' : ''}${qa.start.length ? '<b>Start next:</b> ' + qa.start.map(c => esc(c.name) + ' (' + c.steps + ' steps, ' + c.hours.toFixed(1) + ' h' + (c.unlocks.length ? ', unlocks ' + esc(c.unlocks.join(', ')) : '') + ')').join('; ') + '.' : qa.activeCount >= 5 ? 'All 5 slots are in use.' : 'No other quests you can start yet.'}${qa.waiting && qa.waiting.length ? '<br><b>Waiting for a higher Alms quest bonus</b> (a finished quest can\'t be held, it blocks a slot, so these aren\'t started yet): ' + qa.waiting.slice(0, 6).map(w => esc(w.name) + ' (' + esc(w.why) + ')').join('; ') + '.' : ''}</div>`;
      const nQ = qa.claim.length + qa.start.length;
      h += `<div class="btns"><button class="go q-apply" ${nQ ? '' : 'disabled'}>${nQ ? 'Claim / start ' + nQ + ' quest' + (nQ === 1 ? '' : 's') : 'Quests are set'}</button></div>`;
    }
    const gs = gear ? lazy('gear', () => gear.suggest(m), 60000) : null;
    if (gs) {
      const nm = id => (id ? esc((m.items[id] && m.items[id].name) || id) : 'empty');
      const cons = consumables ? lazy('cons', () => ({ use: consumables.plan(m), keep: consumables.held() }), 60000) : null;
      if (cons && (cons.use.length || cons.keep.length)) h += '<div class="sec">Crystals &amp; lamps</div><div class="help">' + cons.use.map(x => esc(x.text)).concat(cons.keep.map(x => esc(x.text))).join('<br>') + '</div>';
      const sl = slayLane ? lazy('slaylane', () => slayLane.suggest(m), 60000) : null;
      if (sl) {
        h += '<div class="sec">Task lane &amp; Slay master</div><div class="help">Lane: <b>' + esc(sl.curLane) + '</b>' + (sl.lane !== sl.curLane ? ' → <span class="chg">' + esc(sl.lane) + '</span>' : ' (best)') + ' — ' + esc(sl.laneNote) + '.<br>Master: <b>' + esc(sl.curMaster) + '</b>' + (sl.master !== sl.curMaster ? ' → <span class="chg">' + esc(sl.master) + '</span>' : ' (best)') + (sl.masters.length ? ' — ' + sl.masters.map(x => esc(x.name) + ' ' + fmt(x.value) + ' (' + x.safe + '/' + x.total + ' safe)').join(', ') : '') + '. Changed automatically with skill points (auto mode).</div>';
      }
      h += '<div class="sec">Combat setup</div><div class="help">Gear is chosen from what you own for the monsters your Slay master gives you, by training value per second (XP into skills weighted by how long each still has to go; unsafe fights count as zero). Then each monster gets its best loadout and XP toggle.</div>';
      const byL = {};
      for (const c of gs.changes) (byL[c.lid] = byL[c.lid] || []).push(c);
      for (const [lid, cs2] of Object.entries(byL)) h += `<details class="own"><summary><b>${esc(lid)}</b> <span class="help">${cs2.length} slot change${cs2.length === 1 ? '' : 's'}</span></summary><div class="help">${cs2.map(c => esc(c.slot) + ': ' + nm(c.from) + ' → <b>' + nm(c.to) + '</b>').join('<br>')}</div></details>`;
      if (gs.autoChanges.length) h += `<details class="own"><summary><b>Auto loadouts</b> <span class="help">${gs.autoChanges.length} monster${gs.autoChanges.length === 1 ? '' : 's'}</span></summary><div class="help">${gs.autoChanges.map(a => esc((m.combat.encById[a.taskId] && m.combat.encById[a.taskId].name) || a.taskId) + ': ' + esc((a.from.loadoutStyle || '—') + ' / ' + (a.from.xpToggle || '—')) + ' → <b>' + esc(a.to.loadoutStyle + ' / ' + a.to.xpToggle) + '</b> (' + a.to.secPerKill.toFixed(1) + ' s/kill)').join('<br>')}</div></details>`;
      const nG = gs.changes.length + gs.autoChanges.length;
      h += `<div class="btns"><button class="go gear-apply" ${nG ? '' : 'disabled'}>${nG ? 'Apply ' + nG + ' combat change' + (nG === 1 ? '' : 's') : 'Combat setup matches the plan'}</button></div>`;
    }
    const gl = (crafting && crafting.goals ? lazy('goals', () => crafting.goals(m), 60000) : null) || [];
    if (gl.length) {
      const nm2 = id => esc((m.items[id] && m.items[id].name) || id);
      h += '<div class="sec">Gear goals</div><div class="help">Upgrades worth working toward (faster combat training for the rest of the way vs material value). Their missing materials are valued up, so tasks that make them score higher until you have enough:<br>' +
        gl.map(g => '<b>' + nm2(g.id) + '</b> (+' + (g.gain - g.cost).toFixed(1) + ' h): need ' + g.missing.map(x => x.need + '× ' + nm2(x.itemId)).join(', ')).join('<br>') + '</div>';
    }
    const ta = talents ? lazy('talents', () => talents.advise(m), 60000) : null;
    if (ta) {
      h += '<div class="sec">Delve &amp; Fortify talents</div><div class="help">Points = the skill\'s level. Each node is valued in hours saved (XP % × hours left in what it boosts; combat nodes by how much faster your training gets with your planned gear). Undoing a node costs 3 reroll credits, so a re-spec is only suggested when the better tree is worth more than the credits.</div>';
      let nT = 0;
      for (const t of ['delve', 'fortify']) {
        const r = ta[t];
        if (!r) continue;
        nT += r.refunds.length + r.allocations.length;
        const nm = id => { const n = r.nodesById[id]; return n ? esc((n.cluster || n.effect) + ' +' + n.value + (n.skill ? ' ' + n.skill : '')) : esc(id); };
        h += `<div class="help"><b>${t}</b>: ${r.spent}/${r.points} points, worth ~${r.valueNow.toFixed(0)} h → ${r.value.toFixed(0)} h planned.` +
          (r.allocations.length ? ' Add: ' + r.allocations.map(nm).join(', ') + '.' : '') +
          (r.refunds.length ? ' Undo (' + (r.refunds.length * 3) + ' credits, gains ' + r.respecGain.toFixed(0) + ' h): ' + r.refunds.map(nm).join(', ') + '.' : (r.freshValue > r.keepValue ? ' (A full re-spec would gain ' + (r.freshValue - r.keepValue).toFixed(0) + ' h but costs more than it is worth.)' : '')) + '</div>';
      }
      h += `<div class="btns"><button class="go ta-apply" ${nT ? '' : 'disabled'}>${nT ? 'Apply ' + nT + ' talent change' + (nT === 1 ? '' : 's') : 'Talents match the plan'}</button></div>`;
    }
    const cr = crafting ? lazy('craft', () => crafting.advise(m), 60000) : null;
    h += '<div class="sec">Crafting &amp; gem upgrades</div>';
    if (!cr) h += '<div class="help">Reading the game\'s recipes…</div>';
    else if (!cr.length) h += '<div class="help">Nothing worth crafting with what you have right now. Gem upgrades and new gear are suggested when the faster training (or XP / log item) is worth more than the materials — gems count at the combat XP you would get from using them instead.</div>';
    else {
      const nm = id => esc((m.items[id] && m.items[id].name) || id);
      h += '<div class="help">' + cr.map(c => '<b>' + nm(c.id) + '</b> from ' + c.materials.map(x => x.qty + '× ' + nm(x.itemId)).join(' + ') + ' — gains ' + c.gain.toFixed(1) + ' h' + (c.faster ? ' (' + (c.faster * 100).toFixed(1) + '% faster combat training)' : '') + ' vs materials ' + c.cost.toFixed(1) + ' h').join('<br>') + '</div>';
      h += `<div class="btns"><button class="go cr-apply">Craft ${cr.length} item${cr.length === 1 ? '' : 's'}</button></div>`;
    }
    const rv = crafting && crafting.reservations ? lazy('reserve', () => crafting.reservations(m), 60000) : null;
    if (rv) {
      const nm = id => esc((m.items[id] && m.items[id].name) || id);
      const have = id => [].concat(S.player.bank || [], S.player.inventory || []).filter(b => b && b.itemId === id).reduce((a, b) => a + (b.qty || 0), 0);
      const rows = Object.entries(rv.units).filter(([id]) => id !== 'gold' && have(id) > 0).sort((a, b) => b[1] - a[1]).slice(0, 10);
      if (rows.length) h += '<div class="help"><b>Materials kept for later</b> (not used for XP crafts or finishes): ' + rows.map(([id, n]) => nm(id) + ' ' + fmt(Math.min(n, have(id))) + '/' + fmt(n) + ' (' + Object.keys(rv.why[id]).join(', ') + ')').join('; ') + '.</div>';
    }
    const scr = crafting && crafting.scrapPlan ? lazy('scrap', () => crafting.scrapPlan(m), 60000) : null;
    if (scr && scr.length) {
      h += '<div class="help">Gems to take back: ' + scr.map(x => esc(x.name) + (x.swapTo ? ' → its gem goes into ' + esc(x.swapName) : ' (outgrown)') + ' for ' + fmt(x.gold) + ' gold').join('; ') + '.</div>';
      h += `<div class="btns"><button class="go scr-apply">Scrap ${scr.length} for ${scr.length === 1 ? 'its gem' : 'their gems'}</button></div>`;
    }
    const xc = crafting && crafting.xpCrafts ? lazy('xpcraft', () => crafting.xpCrafts(m), 60000) : null;
    if (xc && xc.length) {
      const nm = id => esc((m.items[id] && m.items[id].name) || id);
      h += '<div class="help"><b>Spare materials to craft for XP</b> (the XP is worth more than the materials; goal materials kept): ' + xc.map(c => c.count + '× ' + nm(c.id) + ' (' + fmt(c.xp) + ' ' + esc(c.skill) + ' XP)').join(', ') + '.</div>';
      h += '<div class="btns"><button class="go crx-apply">Craft spares for XP</button></div>';
    }
    const pp = supplies && supplies.potionPlan ? lazy('potions', () => supplies.potionPlan(m), 60000) : null;
    if (pp) {
      const sl = Object.values(pp.slots);
      h += '<div class="sec">Potion plan</div><div class="help">' + (sl.length ? sl.map(x => '<b>' + esc(x.slot) + '</b>: ' + esc(x.recipe.resultId) + ' (+' + (x.recipe.tier + 1) * 2 + ' acc/str) — net ' + x.net.toFixed(3) + ' h per combat hour, ' + x.potsPerHour.toFixed(2) + ' potions/h; need ' + fmt(x.need) + ' for the rest of the game (brewing goal), have ' + fmt(x.have) + '; finishes enough for the next ' + (cfg.potionStockHours || 20) + ' h of fighting at a time').join('<br>') : 'Potions don\'t pay for themselves on your current fights.') + '</div>';
      const xf = supplies.xpFinishes ? lazy('xpfin', () => supplies.xpFinishes(m), 60000) || [] : [];
      if (xf.length) h += '<div class="help">Spare unfinished potions worth finishing for Brew XP (instant; XP beats the ore and bar they use): ' + xf.map(x => x.count + '× ' + esc(x.recipe.resultId) + ' (' + fmt(x.xp) + ' XP)').join(', ') + '.</div>';
      if (sl.length || xf.length) h += '<div class="btns"><button class="go pot-apply">Finish / drink potions</button></div>';
    }
    const su = supplies ? lazy('supplies', () => supplies.advise(m), 60000) : null;
    if (su) {
      h += '<div class="sec">Food &amp; potions</div><div class="help">';
      if (su.potions) h += 'Potions on ' + esc(su.potions.taskId) + ': ' + su.potions.secOn.toFixed(1) + ' s/kill with, ' + su.potions.secOff.toFixed(1) + ' s without' + (su.potions.safeOff ? '' : ' (not safe without)') + '. Extra progress ' + su.potions.gain.toFixed(3) + ' h/h vs potion cost ' + su.potions.cost.toFixed(3) + ' h/h → <b>' + (su.potions.want ? 'use them' : "don't use them") + '</b>.<br>';
      if (su.foods.length) h += 'Food, cheapest per HP first: ' + su.foods.map(f => esc(f.itemId) + ' ×' + fmt(f.qty) + (f.enabled ? '' : ' (off)')).join(', ') + '.';
      h += '</div>';
      h += `<div class="btns"><button class="go su-apply" ${su.changes.length ? '' : 'disabled'} title="${esc(su.changes.map(c => c.text).join('\n'))}">${su.changes.length ? 'Apply ' + su.changes.length + ' food/potion change' + (su.changes.length === 1 ? '' : 's') : 'Food & potions match the plan'}</button></div>`;
    }
    h += `<div class="sec">Overnight mode</div>
      <label class="blk"><input type="checkbox" data-auto="autoRun" ${cfg.autoRun ? 'checked' : ''}>Run everything automatically</label>
      <div class="help">Keeps the queue planned (with rerolls) and, after every finished task, level-up or loot gain, updates everything else: quests, free reward and chests, crystals and lamps, daily tools, Barter panel, Alms, potions, crafting, points, food settings, talents, task lane and gear.</div>`;
    if (fortress) h += fortressHtml(m);
    const lg = auto ? auto.log() : [];
    if (lg.length) h += '<div class="help log">' + lg.slice(0, 12).map(esc).join('<br>') + '</div>';
    h += priorities(m);
    return h;
  }

  // Fortress runner: party, clones, roles, the run and its role switches, stopping at the goal.
  function fortressHtml(m) {
    const on = fortress.isActive();
    const k = cfg.fortGoalKind;
    const items = Object.entries((m && m.items) || {}).filter(([id, it]) => it && (it.gauntletRareTier || /^gauntlet_(banner|ledger)_/.test(id)))
      .map(([id, it]) => `<option value="${esc(id)}" ${cfg.fortGoalItem === id ? 'selected' : ''}>${esc(it.name || id)}</option>`).join('');
    const lg = fortress.log();
    return `<div class="sec">Fortress</div>
      <div class="help">Sets up the party (you + 4 clones), starts the Fortress, moves you to the role that keeps the army alive longest each time you deposit, and stops at the goal. Raids stop the task queue, so overnight mode waits while this runs.</div>
      <div class="pace">Goal <select data-s="fortGoalKind" ${on ? 'disabled' : ''}>
        <option value="level" ${k === 'level' ? 'selected' : ''}>Fortify level</option><option value="item" ${k === 'item' ? 'selected' : ''}>Fortress log entry</option><option value="runs" ${k === 'runs' ? 'selected' : ''}>Number of runs</option></select>
        ${k === 'level' ? `<input type="number" min="2" max="120" step="1" data-n="fortGoalLevel" value="${cfg.fortGoalLevel}" ${on ? 'disabled' : ''}>` : ''}
        ${k === 'item' ? `<select data-s="fortGoalItem" ${on ? 'disabled' : ''}><option value="">—</option>${items}</select>` : ''}
        ${k === 'runs' ? `<input type="number" min="1" step="1" data-n="fortGoalRuns" value="${cfg.fortGoalRuns}" ${on ? 'disabled' : ''}>` : ''}</div>
      <div class="btns">${on ? `<button class="fo-stop">Leave when this run ends</button> <button class="fo-stopnow">Stop now</button>` : '<button class="go fo-start">Run the Fortress</button>'}</div>
      ${on ? '<div class="help">Running until ' + esc(fortress.describe(fortress.goal())) + ' — ' + fortress.runsDone() + ' run(s) done.</div>' : ''}
      ${lg.length ? '<div class="help log">' + lg.slice(0, 8).map(esc).join('<br>') + '</div>' : ''}`;
  }

  function priorities(m) {
    const p = S.player || {}, lv = s => (p.skills && p.skills[s] && p.skills[s].level) || 1;
    const tips = [];
    const qa = S.quests && S.quests.active ? Object.keys(S.quests.active).length : 0;
    if (qa < 5) tips.push('Start more quests (' + qa + '/5 active): quest steps only show up in tasks for quests you have started.');
    const sg2 = lazy('levers', () => levers.suggest(m));
    if (sg2 && sg2.raid && sg2.raid.list.length) {
      for (const r of sg2.raid.list) {
        if (!r.available) continue;
        tips.push(r.name + ': ' + (r.safe
          ? 'open and safe with your gear — about ' + r.minutes.toFixed(1) + ' min a run, ' + fmt(r.delvePerHour) + ' Delve XP/h, ' + r.logItems + ' log items left (~' + fmt(r.logHours) + ' h of runs). Delve only levels in raids, so start running it now; it is in the plan.'
          : 'open, but not safe yet: ' + r.blockers.map(b => (/ /.test(b) ? b : b.replace(/_/g, ' ') + ' would beat you')).join('; ') + '. Train combat / Life and upgrade gear first.'));
      }
      const next = sg2.raid.list.find(r => !r.available);
      if (next) tips.push('Next dungeon: ' + next.name + ' (needs higher Slay).');
    }
    if (lv('slay') >= 20 || lv('delve') >= 20) tips.push('Chaos raids are open (Slay/Delve 20): endless waves with milestone tablets/glyphs every 20 waves.');
    if (!tips.length) return '';
    return '<div class="sec">Suggestions</div><div class="help">' + tips.map(esc).join('<br>') + '</div>';
  }

  function updateNoticeHtml() {
    if (!S.clientBuild) return '';
    if (!cfg.lastClientBuild) { cfg.lastClientBuild = S.clientBuild; cfg.save(); return ''; }
    if (cfg.lastClientBuild === S.clientBuild) return '';
    return `<div class="notice">The game was updated (build ${esc(String(S.clientBuild).split(':')[0])}). Route maths uses the game's own map data, so it should still be right — if anything looks off, report it. <button class="sm ack">OK</button></div>`;
  }

  function dataHtml() {
    if (!telemetry) return '';
    const s = telemetry.summary();
    const parts = [`Recorded: ${s.counts.actions.toLocaleString()} actions · ${s.counts.results.toLocaleString()} results · ${s.counts.rows.toLocaleString()} new rows`];
    if (s.duration) parts.push(`Action time prediction: avg error ${s.duration.avgErr} (max ${s.duration.maxErr}, ${s.duration.n} checked)`);
    if (s.success) parts.push(`Success chance: predicted ${s.success.predicted} · actual ${s.success.actual} (${s.success.n})`);
    if (s.xp) parts.push(`XP per success: predicted ${s.xp.predicted} · actual ${s.xp.actual} (${s.xp.n})`);
    if (s.kill) parts.push(`Seconds per kill (incl. respawn): predicted ${s.kill.predicted} · actual ${s.kill.actual} (${s.kill.n})`);
    if (!s.duration && conn.state.initialized) parts.push('Prediction checks start with your next skilling action.');
    return '<div class="help data" title="Stored in this browser only. Used to check the planner\'s maths against your game.">' + parts.map(esc).join('<br>') + '</div>';
  }

  function refreshData() {
    if (mounted) ui.data(dataHtml());
  }

  async function render(force) {
    if (!mounted || (cfg.collapsed && !force)) return;
    lastRender = Date.now();
    let m = peekModel();
    if (!m && S.initialized) { try { m = await getModel(); } catch (e) { /* data not ready */ } }

    let rowsHtml = '';
    let viewPlan = lastPlan && lastPlan.error ? lastPlan : null;
    if (!S.initialized) rowsHtml = '<div class="help">Waiting for game data… If this stays, reload the page (the script must load before the game connects).</div>';
    else if (!m) rowsHtml = '<div class="help">Loading map data…</div>';
    else {
      const rows = planner.analyse(m);
      if (cfg.mode === 'value') planner.valueOptions(m, rows);
      const planFor = lastPlan && !lastPlan.error && lastPlan.rows.length === rows.length && lastPlan.rows.every((r, i) => r.sig === rows[i].sig) ? lastPlan : null;
      if (planFor) viewPlan = planFor;
      const headOpt = planner.headOption();
      const head = headOpt ? planner.describeOption(m, headOpt) : null;
      if (head) rowsHtml += `<div class="row head"><div class="rh">Now</div><div class="chip sel"><span class="n">${esc(head.name)}<small>${esc(head.nodeName)}</small></span></div></div>`;
      if (!rows.length) rowsHtml += '<div class="help">Your queue is empty.</div>';
      rows.forEach((r, i) => {
        const allowedKeys = new Set(r.allowed.map(o => o.key));
        const after = r.preds.length ? ' <span class="tag q" title="Quest/scroll step order">after row ' + r.preds.map(p => p + 2).join(', ') + '</span>' : '';
        rowsHtml += `<div class="row"><div class="rh"><button class="pin ${r.pinned ? 'on' : ''}" data-pin="${esc(r.sig)}" title="Keep this row in its current position">📌</button>Row ${i + 2}${after}</div><div class="chips">`;
        r.opts.forEach(o => {
          const planned = planFor && planFor.pick[i] === o.k;
          const tags = [];
          if (r.userKey === o.key) tags.push('<span class="tag u">🔒</span>');
          const lockedNote = o.auto && !r.userKey
            ? '\nLocked: ' + r.chainNotes.join(', ') + (r.preds.length ? ' (kept after row ' + r.preds.map(p => p + 2).join(', ') + ')' : '')
            : '\nNot locked: an earlier step is not in your queue';
          if (o.quests.length) tags.push(`<span class="tag q" title="${esc(o.quests.map(q => q.questName + ' step ' + (q.step + 1) + '/' + q.total).join('\n') + lockedNote)}">${o.auto && !r.userKey ? '🔒 ' : ''}Quest</span>`);
          if (o.scrolls.length) tags.push(`<span class="tag s" title="${esc(o.scrolls.map(q => 'T' + q.tier + ' Treasure Scroll step ' + (q.step + 1) + '/' + q.total).join('\n') + lockedNote)}">${o.auto && !r.userKey ? '🔒 ' : ''}Scroll</span>`);
          if (o.slay) tags.push('<span class="tag">Slay</span>');
          if (o.value) tags.push(`<span class="tag v" title="${esc(valueTip(o.value))}">${o.value.hours >= 0 ? '+' : ''}${o.value.hours.toFixed(2)}h</span>`);
          rowsHtml += `<div class="chip ${o.selected ? 'sel' : ''} ${planned ? 'plan' : ''} ${allowedKeys.has(o.key) ? '' : 'off'}" data-sig="${esc(r.sig)}" data-key="${esc(o.key)}" title="Click to lock this option (click again to unlock)">
            <span class="n">${o.selected ? '● ' : ''}${esc(o.name)}<small>${esc(o.nodeName)}</small></span>${tags.join('')}</div>`;
        });
        rowsHtml += '</div></div>';
      });
    }

    const running = planner.isRunning();
    const tab = cfg.tab || 'queue';
    const tabs = `<div class="tabs">${[['queue', 'Queue'], ['plan', 'Plan'], ['data', 'Data']].map(([k, n]) => `<button class="tab ${tab === k ? 'on' : ''}" data-tab="${k}">${n}</button>`).join('')}</div>`;
    let body = '';
    if (tab === 'queue') body = `
      <div class="set">
        <label><input type="checkbox" data-k="allowSlay" ${cfg.allowSlay ? 'checked' : ''}>Allow slay tasks</label>
        <label title="Lock the quest step you are on, plus later steps when every earlier step is also in your queue (kept in step order)"><input type="checkbox" data-k="lockQuests" ${cfg.lockQuests ? 'checked' : ''}>Lock quest steps</label>
        <label title="Distance: shortest walk. Value: also weighs how much XP / progress each option gives vs. the time it takes.">Pick by <select data-s="mode"><option value="distance" ${cfg.mode !== 'value' ? 'selected' : ''}>Distance</option><option value="value" ${cfg.mode === 'value' ? 'selected' : ''}>Value</option></select></label>
        <label title="Collection log: every trimmed cape too — 100M XP per skill, level 120 (400M XP) in Slay, Delve, Fortify, Luck and Alms. Level 99: stop at 50M XP per skill.">Goal <select data-s="goal"><option value="log" ${cfg.goal !== '99' ? 'selected' : ''}>Collection log</option><option value="99" ${cfg.goal === '99' ? 'selected' : ''}>Level 99</option></select></label>
        <label title="Same as quests, for treasure scroll steps"><input type="checkbox" data-k="lockScrolls" ${cfg.lockScrolls ? 'checked' : ''}>Lock treasure scrolls</label>
        <label title="In Value mode, Run rerolls rows whose best option is worth much less than your other rows (keeps ${cfg.rerollReserve} credits; never rows with locks, pins or quest/scroll steps)"><input type="checkbox" data-k="allowRerolls" ${cfg.allowRerolls ? 'checked' : ''}>Reroll weak rows</label>
        <label title="Experimental. In Value mode, pick each row's option by the values of the solve of today's stage instead of the old estimate: the XP toward each skill's next tier, at today's rates, plus what a missing boost saves over the next stages when a task's kills can drop it. Luck XP, gold for Alms and log entries count for nothing in these values yet. Off: the old estimate picks, and each option's tooltip shows the solve's value beside it."><input type="checkbox" data-k="planPrices" ${cfg.planPrices ? 'checked' : ''}>Pick by today's solve (experimental)</label>
        <label title="Experimental, only with 'Pick by today's solve' and 'Reroll weak rows': decide rerolls by the solve's values too (a reroll's expected best option against its credits at the solve's price of a credit). The same values, so the same caveat. Credits spent do not come back. Off: the old reroll rule."><input type="checkbox" data-k="planRerolls" ${cfg.planRerolls ? 'checked' : ''} ${cfg.planPrices ? '' : 'disabled'}>Reroll by today's solve (experimental)</label>
        <div class="pace">Pause between changes <input type="number" step="0.1" min="0" data-n="paceMin" value="${cfg.paceMin}">–<input type="number" step="0.1" min="0" data-n="paceMax" value="${cfg.paceMax}"> s</div>
      </div>` + rowsHtml + `
      <div class="btns"><button class="chk" ${running ? 'disabled' : ''} title="Work out the best route without changing anything">Check</button><button class="go run">${running ? 'Stop' : 'Run'}</button><button class="sm clr" title="Remove all your locks and pins">Clear locks</button></div>
      <div class="st ${statusErr ? 'err' : ''}">${esc(statusMsg)}</div><div class="plan">${planHtml(viewPlan)}</div>
      <div class="help">● = picked now · green = planned · click an option to 🔒 it · 📌 keeps a row in place · faded = not allowed by your settings</div>`;
    else if (tab === 'plan') body = planTabHtml(m) + `<div class="st ${statusErr ? 'err' : ''}">${esc(statusMsg)}</div>`;
    else body = dataHtml() + `<div class="btns"><button class="sm exp" title="Save a snapshot of what the game sends (for troubleshooting)">Export my data</button></div><div class="st ${statusErr ? 'err' : ''}">${esc(statusMsg)}</div>`;
    ui.html(updateNoticeHtml() + tabs + body, tab === 'plan');
    lastModel = m;
  }

  // Clicks and changes from the page (ev: { type, cls, data, value, checked, inputType }).
  let lastModel = null;
  function handleUi(ev) {
    const m = lastModel;
    const d = ev.data || {};
    const has = c => (ev.cls || []).includes(c);
    const rerender = () => { cfg.save(); lastPlan = null; render(); };
    const done = () => { lazyReset(); render(true); };
    const fail = e => status(e.message || String(e), true);
    const go = apply => { planner.execute(apply, setPlan).finally(() => render()); render(); };
    if (ev.type === 'change') {
      if (d.lvlock) { if (ev.checked) cfg.leverLocks[d.lvlock] = true; else delete cfg.leverLocks[d.lvlock]; if (sim && sim.requestNow) sim.requestNow(); return rerender(); } // the solve holds locked levers
      if (d.auto) { cfg[d.auto] = ev.checked; cfg.save(); auto.sync(); return render(true); }
      if (d.k) { cfg[d.k] = ev.checked; if ((d.k === 'planPrices' || d.k === 'planRerolls') && auto && auto.markDirty) auto.markDirty('plan prices setting'); return rerender(); }
      if (d.s) { cfg[d.s] = ev.value; return rerender(); }
      if (d.n) { const v = parseFloat(ev.value); if (!isNaN(v) && v >= 0) cfg[d.n] = v; cfg.save(); if (d.n === 'questValue') render(true); return; }
      return;
    }
    if (d.tab) { cfg.tab = d.tab; cfg.save(); return render(true); }
    if (d.key && d.sig) { if (cfg.locks[d.sig] === d.key) delete cfg.locks[d.sig]; else cfg.locks[d.sig] = d.key; return rerender(); }
    if (d.pin) { if (cfg.pins[d.pin]) delete cfg.pins[d.pin]; else cfg.pins[d.pin] = true; return rerender(); }
    if (has('chk')) return go(false);
    if (has('run')) return go(true);
    if (has('clr')) { cfg.locks = {}; cfg.pins = {}; return rerender(); }
    if (has('exp')) return onExport().catch(fail);
    if (has('ack')) { cfg.lastClientBuild = S.clientBuild; cfg.save(); return render(); }
    if (has('fo-start') && fortress) {
      const g = cfg.fortGoalKind === 'item' ? { kind: 'item', itemId: cfg.fortGoalItem } : cfg.fortGoalKind === 'runs' ? { kind: 'runs', n: Math.max(1, Math.round(cfg.fortGoalRuns)) } : { kind: 'level', skill: 'fortify', level: Math.round(cfg.fortGoalLevel) };
      if (g.kind === 'item' && !g.itemId) return status('Pick a Fortress log entry first.', true);
      return fortress.start(g).finally(() => render(true));
    }
    if (has('sim-go') && sim) { sim.solveNow().finally(() => render(true)); return render(true); }
    if (has('sim-stop') && sim) { sim.cancel(); return render(true); }
    if (has('fo-stop') && fortress) { fortress.stop(false); return render(true); }
    if (has('fo-stopnow') && fortress) { fortress.stop(true); return render(true); }
    if (!m) return;
    const acts = {
      'al-apply': () => alms.apply(m), 'pot-apply': () => supplies.applyPotions(m).then(() => supplies.applyXpFinishes(m)),
      'ta-apply': () => talents.apply(m), 'crx-apply': () => crafting.applyXpCrafts(m), 'cr-apply': () => crafting.apply(m), 'scr-apply': () => crafting.applyScrap(m),
      'q-apply': () => questMgr.apply(m), 'gear-apply': () => gear.apply(m), 'su-apply': () => supplies.apply(m), 'lv-apply': () => levers.apply(m), 'sl-apply': () => solvePoints.apply(),
    };
    for (const [c, fn] of Object.entries(acts)) if (has(c)) return fn().catch(fail).finally(done);
  }

  /** The page's panel settings changed (collapse, position). */
  function setShell(patch) {
    Object.assign(cfg, patch); cfg.save();
    if (patch.collapsed === false) render(true);
  }

  function mount() { mounted = true; render(true); }

  return { mount, render, scheduleRender, status, refreshData, handleUi, setShell };
}
