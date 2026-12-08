// Settings and locks, saved in this browser only.

const KEY = 'swPlanner.v1';
const LEGACY_KEY = 'swRouteOpt.v1';

export const DEFAULTS = {
  allowSlay: true, lockQuests: true, lockScrolls: true,
  mode: 'distance', logHours: 1, goal: 'log',
  leverLocks: {}, innerLocks: {}, questValue: 0.1, goldPerHourGuess: 1000, horizonHours: 100, creditHours: 0.01,
  unlockShare: 0.0005, gearUpgradeHours: 1, sellFactor: 0.5, delveXpPerHourGuess: 3000, fortifyXpPerHourGuess: 3000,
  otherGoldPerHour: 20, foodReserveHp: 2000, combatHoursGuess: 5000, potionHorizonHours: 20, potionStockHours: 20, skillTimeShare: 0.8, allowRerolls: true, typicalTaskHours: 0.4, maxRerolls: 3, rerollReserve: 50, autoRun: false, autoLevers: false, autoQuests: false, autoAlms: false, autoRewards: true, almsMinDonation: 100, almsExtraReserve: 0, lastLeverApply: 0, tab: 'queue',
  paceMin: 0.4, paceMax: 1.2,
  // experimental (app/routePlanner.js): value mode picks the queue's options by the whole-game plan's prices when it
  // has them (planPrices), and decides rerolls by them too (planRerolls, only with planPrices). Off: the old estimate
  // picks and rerolls; the plan's worth of each option is still shown in its tooltip.
  planPrices: false, planRerolls: false,
  // automatic mode sets the weight points of the solve of today's state (app/solvePoints.js) and leaves the Points
  // table's plan alone (Steven, 8 Dec 2026: lever planning applied by a button or continuously in automatic mode)
  solvePoints: true,
  locks: {}, pins: {},
  collapsed: false, x: 16, y: 120,
  lastClientBuild: null,
  fortGoalKind: 'level', fortGoalLevel: 10, fortGoalItem: '', fortGoalRuns: 1,
};

export function loadSettings(storage) {
  let saved = {};
  try { saved = JSON.parse(storage.getItem(KEY) || storage.getItem(LEGACY_KEY) || '{}') || {}; } catch (e) { saved = {}; }
  if (saved.unlockShare === 0.002) delete saved.unlockShare; // old default
  const cfg = Object.assign({}, DEFAULTS, saved);
  cfg.locks = cfg.locks || {}; cfg.pins = cfg.pins || {}; cfg.leverLocks = cfg.leverLocks || {}; cfg.innerLocks = cfg.innerLocks || {};
  cfg.save = () => {
    const { save, ...plain } = cfg; // eslint-disable-line no-unused-vars
    try { storage.setItem(KEY, JSON.stringify(plain)); } catch (e) { /* ignore */ }
  };
  return cfg;
}
