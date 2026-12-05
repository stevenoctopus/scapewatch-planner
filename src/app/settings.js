// Settings and locks, saved in this browser only.

const KEY = 'swPlanner.v1';
const LEGACY_KEY = 'swRouteOpt.v1';

export const DEFAULTS = {
  allowSlay: true, lockQuests: true, lockScrolls: true,
  mode: 'distance', logHours: 1,
  leverLocks: {}, innerLocks: {}, questValue: 0.1, goldPerHourGuess: 300, horizonHours: 100, creditHours: 0.01, autoRun: false, autoLevers: false, lastLeverApply: 0, tab: 'queue',
  paceMin: 0.4, paceMax: 1.2,
  locks: {}, pins: {},
  collapsed: false, x: 16, y: 120,
  lastClientBuild: null,
};

export function loadSettings(storage) {
  let saved = {};
  try { saved = JSON.parse(storage.getItem(KEY) || storage.getItem(LEGACY_KEY) || '{}') || {}; } catch (e) { saved = {}; }
  const cfg = Object.assign({}, DEFAULTS, saved);
  cfg.locks = cfg.locks || {}; cfg.pins = cfg.pins || {}; cfg.leverLocks = cfg.leverLocks || {}; cfg.innerLocks = cfg.innerLocks || {};
  cfg.save = () => {
    const { save, ...plain } = cfg; // eslint-disable-line no-unused-vars
    try { storage.setItem(KEY, JSON.stringify(plain)); } catch (e) { /* ignore */ }
  };
  return cfg;
}
