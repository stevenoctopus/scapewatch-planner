// Plain data objects read out of the game's own script (the bundle the page loads), for the constants that are only
// there and not in /shared/data: EQUIPMENT_RECIPES, FINISHING_RECIPES and the like. Only literal data is accepted (no
// calls or functions), and it is evaluated as a JS object literal, since the bundle writes it that way.

/** The value of `key:{…}` or `key:[…]` in the game script `text`, or null when it is missing or not plain data. */
export function grabObject(text, key) {
  let i = text.indexOf(key + ':{'), open = '{', close = '}';
  if (i < 0) { i = text.indexOf(key + ':['); open = '['; close = ']'; }
  if (i < 0) return null;
  let j = i + key.length + 1, d = 0;
  for (; j < text.length; j++) { const c = text[j]; if (c === open) d++; else if (c === close) { d--; if (d === 0) { j++; break; } } }
  const src = text.slice(i + key.length + 1, j);
  if (!/^[\s\w{}[\]:,."'\-+!]*$/.test(src)) return null; // plain data only (no calls / functions)
  if (/\b(function|=>|new|this|window|document)\b/.test(src)) return null;
  return (new Function('return ' + src))();
}

/** The crafting book from the game script: { equipment: EQUIPMENT_RECIPES, finishing: FINISHING_RECIPES, whetstoneBp: _WHETSTONE_BP_LEVEL }. */
export function recipeBookFrom(text) {
  return {
    equipment: grabObject(text, 'EQUIPMENT_RECIPES') || {},
    finishing: grabObject(text, 'FINISHING_RECIPES') || [],
    whetstoneBp: grabObject(text, '_WHETSTONE_BP_LEVEL') || {},
    blueprintAlms: grabObject(text, 'BLUEPRINT_ALMS_REQUIREMENTS') || null,
  };
}
