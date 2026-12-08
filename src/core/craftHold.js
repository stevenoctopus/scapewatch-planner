// Holding materials inside a level (the owner, 8 Dec 2026: save materials, craft and sell at the Barter menu).
// A craft takes no time and every rate reads the level, not the XP inside it. So a craft for XP alone made when the
// materials held reach the next level pays exactly what the same craft made earlier pays, and until then the
// materials can still be crafted for a Barter panel's sell row (the same craft XP, plus the sale).
// So crafts for XP alone are made only as far as they reach a level; crafts that are wanted for themselves (a new
// log entry, ammunition) are not held.

/**
 * The crafts to make now. crafts: [{ skill, count, xp (of all `count`), hold? }] in the order to make them (hold:
 * false = wanted for itself, never held); skills: { skill: { level, xp } }; xpForLevel: { level: total XP }.
 * Per skill the held crafts are cut to the fewest, in order, that reach the highest level all of them together
 * reach (none when they reach no level; all of them when the table has no next level to compare with).
 * -> [{ ...craft, count, xp }] (entries with nothing to make are left out; the order kept).
 */
export function craftsToMake(crafts, skills, xpForLevel) {
  const bySkill = {};
  for (const c of crafts) if (c.hold !== false && c.count > 0 && c.xp > 0) bySkill[c.skill] = (bySkill[c.skill] || 0) + c.xp;
  // per skill: the XP to make (to the highest level the held crafts reach), or Infinity when levels are unknown
  const budget = {};
  for (const sk in bySkill) {
    const s = (skills && skills[sk]) || {}, level = s.level || 1, xp = s.xp || 0;
    if (!xpForLevel || xpForLevel[level + 1] == null || typeof s.xp !== 'number') { budget[sk] = Infinity; continue; }
    let L = level;
    while (xpForLevel[L + 1] != null && xpForLevel[L + 1] - xp <= bySkill[sk]) L++;
    budget[sk] = L > level ? xpForLevel[L] - xp : 0;
  }
  const out = [];
  for (const c of crafts) {
    if (!(c.count > 0)) continue;
    if (c.hold === false || !(c.xp > 0)) { out.push(c); continue; }
    const left = budget[c.skill];
    if (!(left > 0)) continue;
    const each = c.xp / c.count, n = Math.min(c.count, Math.ceil(left / each - 1e-9));
    budget[c.skill] = left === Infinity ? Infinity : left - n * each;
    out.push(n === c.count ? c : { ...c, count: n, xp: n * each });
  }
  return out;
}

/**
 * The plan's crafts for XP alone that the bank covers now (the Automator's crafting step with the plan's prices on).
 * planned: the solve's xpCrafts [{ id, skill, crafts (in all over the split's hours), uses: { pool: units a craft },
 * xp: { skill: XP a craft } }]; recipeOf(id, skill) -> the game's open recipe { materials: [{ itemId, qty }],
 * xpPerCraft } or null; avail(itemId) -> units free to use now; take(itemId, units): told what is used; prices: the
 * solve's { xp: { skill: hours an XP }, pool: { pool: hours a unit } }.
 * A craft is instant, so the ones the bank covers can be made at any time: each recipe is made as often as the
 * split makes it in all, as far as the materials go (whole crafts). `each` is what a craft is worth at the plan's
 * prices: its XP less its materials (0 when the materials' price is that XP).
 * -> [{ id, skill, count, xp, materials, each }] in the plan's order.
 */
export function plannedCrafts(planned, recipeOf, avail, take, prices = {}) {
  const out = [];
  for (const c of planned || []) {
    const r = recipeOf(c.id, c.skill);
    if (!r || !(r.xpPerCraft > 0) || !r.materials || !r.materials.length) continue;
    const n = Math.min(Math.floor(c.crafts + 1e-9), ...r.materials.map(x => Math.floor(avail(x.itemId) / (x.qty || 1))));
    if (!(n > 0)) continue;
    for (const x of r.materials) take(x.itemId, n * (x.qty || 1));
    let each = 0;
    for (const k in c.xp || {}) each += c.xp[k] * ((prices.xp && prices.xp[k]) || 0);
    for (const pl in c.uses || {}) each -= c.uses[pl] * ((prices.pool && prices.pool[pl]) || 0);
    out.push({ id: c.id, skill: c.skill, count: n, xp: n * r.xpPerCraft, materials: r.materials, each });
  }
  return out;
}

/**
 * The ammunition the plan makes as it goes, as crafts the bank covers now (the Automator's crafting step with the
 * plan's prices on). made: the solve's ammoMade [{ id, pieces (in all over the split's hours) }]; recipeOf(id) -> the
 * game's open recipe { skill, materials: [{ itemId, qty }], xpPerCraft } or null; batchOf(id): the pieces one craft
 * makes; avail / take as plannedCrafts.
 * A craft makes a whole batch, so the plan's pieces are rounded up to whole crafts, and as many are made as the
 * materials go. They are made to be fired (hold: false: never kept back inside a level).
 * -> [{ id, skill, count, xp, materials, hold: false }] in the plan's order.
 */
export function plannedAmmo(made, recipeOf, batchOf, avail, take) {
  const out = [];
  for (const a of made || []) {
    const r = recipeOf(a.id), batch = batchOf(a.id) || 1;
    if (!r || !r.materials || !r.materials.length || !(a.pieces > 0)) continue;
    const n = Math.min(Math.ceil(a.pieces / batch - 1e-9), ...r.materials.map(x => Math.floor(avail(x.itemId) / (x.qty || 1))));
    if (!(n > 0)) continue;
    for (const x of r.materials) take(x.itemId, n * (x.qty || 1));
    out.push({ id: a.id, skill: r.skill, count: n, xp: n * (r.xpPerCraft || 0), materials: r.materials, hold: false });
  }
  return out;
}

/**
 * The plan's potion finishes the bank covers now (the Automator's potion steps with the plan's prices on).
 * list: [{ id: the potion, count: whole finishes wanted }]; recipesOf(id) -> the game's open finishing recipes that
 * make it [{ unfPotionId, rawId, procId, resultId, xp }] (one potion can have several: a Life Soup is finished from
 * any unfinished potion); avail / take as plannedCrafts. A finish is instant, so each potion is finished as often
 * as asked, as far as the ingredients go, recipe by recipe in the order given.
 * -> [{ recipe, count, xp }].
 */
export function plannedFinishes(list, recipesOf, avail, take) {
  const out = [];
  for (const c of list || []) {
    let want = Math.floor((c.count || 0) + 1e-9);
    for (const r of recipesOf(c.id) || []) {
      if (!(want > 0)) break;
      const parts = [r.unfPotionId, r.rawId, r.procId].filter(Boolean);
      if (!parts.length) continue;
      const n = Math.min(want, ...parts.map(id => Math.floor(avail(id))));
      if (!(n > 0)) continue;
      for (const id of parts) take(id, n);
      want -= n;
      out.push({ recipe: r, count: n, xp: n * (r.xp || 0) });
    }
  }
  return out;
}

/**
 * The plan's gear pieces the bank can make now (the Automator's gear step with the plan's prices on).
 * now: the pieces the solve made at once from the bank at its stage's start (snapshot stage.gear.now, in the solve's
 * order: stages.js); recipeOf(id) -> the game's open recipe { skill, materials: [{ itemId, qty }] } or null;
 * owned(id): the account holds one; avail / take as plannedCrafts. One of each piece not owned, while the materials
 * go (a piece earlier in the list takes its materials first, as in the solve).
 * -> [{ id, skill, materials }].
 */
export function plannedGear(now, recipeOf, owned, avail, take) {
  const out = [];
  for (const id of now || []) {
    const r = recipeOf(id);
    if (!r || !r.materials || !r.materials.length || owned(id)) continue;
    if (!r.materials.every(x => avail(x.itemId) >= (x.qty || 1))) continue;
    for (const x of r.materials) take(x.itemId, x.qty || 1);
    out.push({ id, skill: r.skill || (r.skills && r.skills[0]) || null, materials: r.materials });
  }
  return out;
}
