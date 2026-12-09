// Ammo in the simulator: arrows for the ranged styles, missiles for the magic ones (Constants COMBAT_STYLE_MAP).
//
// The game's rules: an attack of a style that uses ammo, made without it, has its attack and strength scores halved
// (the game's own attack code does that, from `hasAmmo`); the Arrow Saver and Missile Saver keep an arrow or a
// missile at 5% per Alms tier reached and 10% per Enchanted Feather or Enchanted Shard owned (rule ammo.saver).
// The server takes the ammo: when exactly is not published (rule ammo.use). The simulator takes one per attack, hit
// or miss, rolls the saver for each, and equips nothing in place of ammo that has run out.

const SAVERS = {
  arrow: { tiers: 'ARROW_SAVER_ALMS_TIERS', items: 'FEATHER_SAVER_ITEMS', bucket: 'feathers' },
  missile: { tiers: 'MISSILE_SAVER_ALMS_TIERS', items: 'SHARD_SAVER_ITEMS', bucket: 'shards' },
};

/** The chance that an attack keeps its ammo of `ammoType`. perItem: what each saver item adds (rule ammo.saver). */
export function ammoSaver(d, G, ammoType, perItem) {
  const saver = SAVERS[ammoType];
  if (!saver) throw new Error('ammo: no saver known for ' + ammoType);
  const alms = d.skills.alms ? d.skills.alms.level : 1, owned = d.unlocks && d.unlocks[saver.bucket] || {};
  return G[saver.tiers].filter(t => alms >= t.almsLevel).reduce((t, x) => t + x.bonus, 0) + G[saver.items].filter(id => owned[id]).length * perItem;
}
