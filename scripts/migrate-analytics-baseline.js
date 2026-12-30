// One-time: copy lifetime counters into baseline_counters (see docs/analytics-design.md).
// Refuses to run twice. Run with the bot stopped.
const { db, decode } = require('../src/utils/db');
const existing = db.prepare('SELECT COUNT(*) AS n FROM baseline_counters').get().n;
if (existing > 0) { console.error(`baseline_counters already holds ${existing} rows. Aborting.`); process.exit(1); }
const asOf = new Date().toISOString();
const rows = db.prepare('SELECT key, guild_id, user_id, value FROM entries').all();
const ins = db.prepare('INSERT INTO baseline_counters (guild_id, user_id, metric, value, as_of) VALUES (?, ?, ?, ?, ?)');
let n = 0;
db.exec('BEGIN');
try {
  for (const r of rows) {
    let metric = null;
    if (r.key === 'msg' || r.key === `msg_${r.guild_id}`) metric = 'messages';
    else if (r.key === 'voice' || r.key === `voice_${r.guild_id}`) metric = 'voice_ms';
    else if (r.key === 'music' || r.key === `music_${r.guild_id}`) metric = 'music_ms';
    else if (r.key === 'invites_count' || r.key === `invites_count_${r.guild_id}`) metric = 'invites';
    if (!metric) continue;
    ins.run(r.guild_id, r.user_id, metric, Number(decode(r.value)) || 0, asOf);
    n++;
  }
  db.exec('COMMIT');
} catch (err) { db.exec('ROLLBACK'); throw err; }
console.log(`Baseline migrated: ${n} counters as of ${asOf}`);
