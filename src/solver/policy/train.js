// The attack skill trained. A fight pays its XP by the damage dealt, most of it to the skill the XP toggle is on:
// the accuracy or the strength skill of the style fought with (sim/fight.js combatXp). The plan pays every point of
// damage out through one of two columns, `train:<skill>`, so what it would train is read off its answer.

/**
 * `policy` with the XP toggle seen to first, at each choice: sim.train is put on the skill of the style fought with
 * ('acc' or 'str') that the plan for now (planOf(sim): x, the Map of its columns' amounts; rates.fights, whose `skills`
 * name the style's two) pays more of its damage to; where the plan names what is due now (`due`: resources, an
 * order's first phase) and one of the two skills' XP is, that one. A plan that pays no damage out leaves the toggle
 * as it is.
 */
export function trained(policy, { planOf }) {
  return {
    choose(sim) {
      const plan = planOf(sim), style = Object.values(plan.rates.fights || {}).map(f => f.skills).find(Boolean);
      if (style) {
        const paid = side => (plan.x && plan.x.get('train:' + style[side])) || 0;
        // (what this phase of an order is due comes first: XP the plan pays now as well could be paid at any time)
        const due = side => paid(side) > 0 && (plan.due || []).includes('xp:' + style[side]);
        if (due('acc') !== due('str')) sim.train = due('acc') ? 'acc' : 'str';
        else if (paid('acc') > 0 || paid('str') > 0) sim.train = paid('acc') > paid('str') ? 'acc' : 'str';
      }
      policy.choose(sim);
    },
  };
}
