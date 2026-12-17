// Normalize entries keys: strip guild/user IDs embedded in legacy keys
// (msg_<guildId>, voice_session_<guildId>_<userId>, note_<guildId>_<name>)
// down to the domain name; guild_id/user_id columns already carry the IDs.
// Column values are authoritative. Four orphaned counter rows whose embedded
// guild disagreed with the guild_id column collide with canonical rows and
// are merged by summing (they were never counted in any total).
// Usage: node scripts/normalize-entry-keys.js [--apply]   (default dry-run)
// Run with the bot stopped when applying.
const crypto = require('crypto');
const { db, decode, encode } = require('../src/utils/db');

const apply = process.argv.includes('--apply');

function canonicalKey(key) {
  let m;
  if ((m = /^(msg|voice|music|invites_count|badwords|warn|mute)_\d{15,}$/.exec(key))) return m[1];
  if ((m = /^(voice_session|autorole_session)_\d{15,}_\d{15,}$/.exec(key))) return m[1];
  if (/^note_\d{15,}_.+$/.test(key)) return 'note';
  return key;
}

function stateHash(rows) {
  return crypto.createHash('sha256')
    .update(rows.map(r => [r.key, r.guild_id, r.user_id, r.value].join('|')).sort().join('\n'))
    .digest('hex');
}

const rows = db.prepare('SELECT id, key, guild_id, user_id, value FROM entries ORDER BY id').all();
const target = new Map();
let changed = 0;
const merges = [];
for (const r of rows) {
  const key = canonicalKey(r.key);
  if (key !== r.key) changed++;
  const id = [key, r.guild_id, r.user_id].join('|');
  if (target.has(id)) {
    const existing = target.get(id);
    const sum = (Number(decode(existing.value)) || 0) + (Number(decode(r.value)) || 0);
    merges.push({ into: existing, from: r, sum });
    existing.value = encode(sum);
  } else {
    target.set(id, { ...r, key });
  }
}
const targetRows = [...target.values()];
console.log(`Rows: ${rows.length} -> ${targetRows.length}; keys rewritten: ${changed}; merges: ${merges.length}`);
for (const m of merges) {
  console.log(`  merge ${m.from.key} (guild ${m.from.guild_id}, user ${m.from.user_id}, value ${m.from.value}) into row ${m.into.id} => ${m.sum}`);
}
console.log(`Target state hash: ${stateHash(targetRows)}`);

if (!apply) {
  console.log('Dry run only. Re-run with --apply (bot stopped) to migrate.');
  process.exit(0);
}

db.exec('BEGIN');
try {
  const upd = db.prepare('UPDATE entries SET key = ?, value = ? WHERE id = ?');
  const del = db.prepare('DELETE FROM entries WHERE id = ?');
  for (const m of merges) del.run(m.from.id);
  for (const r of targetRows) upd.run(r.key, r.value, r.id);
  const after = db.prepare('SELECT key, guild_id, user_id, value FROM entries').all();
  const hash = stateHash(after);
  if (after.length !== targetRows.length || hash !== stateHash(targetRows)) {
    throw new Error(`Verification failed: count ${after.length}, hash ${hash}`);
  }
  db.exec('COMMIT');
  console.log(`Applied. Verified: ${after.length} rows, hash ${hash}`);
} catch (err) {
  db.exec('ROLLBACK');
  console.error('Migration failed, rolled back:', err.message);
  process.exit(1);
}
