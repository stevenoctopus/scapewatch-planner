// "Export my data": a debugging snapshot of what the game sends (personal/social fields removed).

const PRIVATE_KEYS = /token|email|password|session|auth|ip$|^ip|friends|muted|blocked|otherPlayers|chat|clan(Members|Chat)|steamId|discord/i;

function scrub(v, depth) {
  if (!v || typeof v !== 'object' || depth > 2 || Array.isArray(v)) return v;
  const out = {};
  for (const k of Object.keys(v)) if (!PRIVATE_KEYS.test(k)) out[k] = scrub(v[k], depth + 1);
  return out;
}

export async function exportData({ conn, version, status, doc, telemetry, knowledge }) {
  status('Collecting your data…');
  let custom = null;
  try { custom = await conn.refreshCustomState(); } catch (e) { /* export without it */ }
  const S = conn.state;
  const out = {
    exportedAt: new Date().toISOString(),
    script: 'scapewatch-planner ' + version,
    gameInit: scrub(conn.samples.game_init, 0),
    customState: custom,
    latest: { currentTask: S.currentTask, taskQueue: S.taskQueue, slayTask: S.slayTask, quests: S.quests, scrolls: S.scrolls },
    messageExamples: Object.fromEntries(Object.entries(conn.samples).filter(([k]) => k !== 'game_init')),
    predictionCheck: telemetry ? telemetry.summary() : null,
    knowledge: knowledge ? knowledge.data() : null,
    recorded: telemetry ? await telemetry.exportAll().catch(() => null) : null,
  };
  const blob = new Blob([JSON.stringify(out)], { type: 'application/json' });
  const a = doc.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'scapewatch-data-' + new Date().toISOString().slice(0, 10) + '.json';
  doc.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  status('Saved ' + a.download + (custom ? '.' : ' (point settings were not included).'));
}
