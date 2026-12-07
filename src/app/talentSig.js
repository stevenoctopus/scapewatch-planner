// Signature of everything the talents advice depends on (same inputs as talentApp.advise's memo key).
// The panel's lazy cache compares this to know when to recompute; reuse it in any future panel.
export function talentSig(S) {
  const p = S && S.player;
  if (!p) return '';
  return JSON.stringify([p.raidTrees, p.skills && p.skills.delve && p.skills.delve.level, p.skills && p.skills.fortify && p.skills.fortify.level,
    (S.customState && S.customState.rerollCredits) || p.rerollCredits || 0]);
}
